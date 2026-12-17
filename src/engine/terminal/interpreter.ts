/**
 * Interpreter: runs a parsed command list against a `Run` context.
 *
 * - Lists: `&&` runs the next pipeline only after success, `||` only after failure, `;` always; cmd.exe's
 *   `&` always; a trailing `&` (POSIX, PowerShell) starts a background job.
 * - Pipelines: each stage's stdout feeds the next stage's stdin. bash and cmd run every stage of a
 *   multi-stage pipeline in a subshell (a `cd` there does not stick); zsh and PowerShell run the last
 *   stage in the current shell. The status is the last stage's.
 * - Redirections are opened left to right before the command runs: `>` truncates at once (so
 *   `sort f > f` empties f, as in a real shell), `2>&1` copies the current stdout target, `/dev/null`,
 *   `nul` and `$null` discard. Files are written when the command finishes.
 * - Expansion happens per simple command (`expand.ts`); cmd.exe `%NAME%` was expanded over the line.
 * - Every simple command emits a `command` event with its canonical name, argv and status.
 */
import { editorMayWrite, writesAsAdmin } from './editor.ts';
import { NeedInput, NULL_SINK, TERMINAL_ERR, type Run, type Sink } from './exec.ts';
import { expandToString, expandWords, type ExpandContext } from './expand.ts';
import { jobLine } from './families/core.ts';
import { languageHooks } from './hooks.ts';
import { isKnownUnsimulated } from './families/known.ts';
import { expandPercentVars, parseScript, plainWord } from './parser.ts';
import type { PosixFlavor } from './profiles/posix.ts';
import type { ProfileDef } from './profiles/profile.ts';
import type { CommandList, PathResolvedEvent, Pipeline, Redirect, SimpleCommand, WordToken } from './types.ts';
import { lookup, parentPath, putFile } from './vfs.ts';
import { getVar as envGet } from './world/env.ts';
import { addJob, spawnProcess } from './world/procs.ts';

export { NeedInput };

interface OpenFile {
  readonly sink: Sink;
  readonly path: string;
  readonly existed: boolean;
}

const POSIX_FLAVOR = (run: Run): PosixFlavor =>
  run.dialect === 'zsh'
    ? { shell: 'zsh', userland: 'bsd', width: 80, externalPath: (n) => `/usr/bin/${n}` }
    : { shell: 'bash', userland: 'gnu', width: 80, externalPath: (n) => `/usr/bin/${n}` };

function expandContext(run: Run): ExpandContext {
  return { dialect: run.dialect, vfs: run.vfs, cwd: run.cwd, getVar: (name) => run.getVar(name), value: (name) => run.psValues.get(name) };
}

/** Status the shell reports for a syntax error. */
export function syntaxStatus(run: Run): number {
  return run.dialect === 'bash' ? 2 : run.dialect === 'cmd' ? 255 : 1;
}

/** Run one submitted line (already known not to be blank). */
export function runLine(run: Run, def: ProfileDef, line: string): void {
  if (languageHooks()?.statement(run, def, line)) return;
  runLineCore(run, def, line);
}

/** Run a line with the core parser only (the language layer calls this for the plain commands it contains). */
export function runLineCore(run: Run, def: ProfileDef, line: string): void {
  let text = line;
  if (run.dialect === 'cmd') {
    const expanded = expandPercentVars(line, (name) => {
      const upper = name.toUpperCase();
      if (upper === 'CD' || upper === 'ERRORLEVEL' || upper === 'DATE' || upper === 'TIME') return run.getVar(name);
      return envGet(run.env, name, true)?.value;
    });
    if ('unsupported' in expanded) {
      run.events.push({ type: 'unsupported', reason: expanded.unsupported, span: expanded.span });
      return;
    }
    for (const e of expanded.expanded) run.emit({ type: 'expansion', kind: 'variable', source: `%${e.name}%`, result: [e.value] });
    text = expanded.line;
  }
  const parsed = parseScript(text, def.lex);
  if (parsed.kind === 'empty') return;
  if (parsed.kind === 'unsupported') {
    run.events.push({ type: 'unsupported', reason: parsed.reason, span: parsed.span });
    return;
  }
  if (parsed.kind === 'syntax-error') {
    run.err(parsed.message);
    run.error('syntax-error', parsed.message.trimEnd());
    run.status = syntaxStatus(run);
    return;
  }
  runList(run, def, parsed.list);
}

function runList(run: Run, def: ProfileDef, list: CommandList): void {
  let previousOp: CommandList['items'][number]['op'] = null;
  for (let i = 0; i < list.items.length; i += 1) {
    const item = list.items[i]!;
    if (previousOp === '&&' || previousOp === '||') {
      const ran = previousOp === '&&' ? run.status === 0 : run.status !== 0;
      run.emit({ type: 'chain', op: previousOp, ran, previousStatus: run.status });
      if (!ran) {
        previousOp = item.op;
        continue;
      }
    } else if (previousOp !== null && i > 0) {
      run.emit({ type: 'chain', op: previousOp, ran: true, previousStatus: run.status });
    }
    const background = item.op === '&' && run.dialect !== 'cmd';
    if (background) runBackground(run, def, item.pipeline, list.raw);
    else runPipeline(run, def, item.pipeline);
    // `$?` (POSIX, PowerShell) reads the status of the command before it, also inside one line; cmd.exe
    // expands %ERRORLEVEL% when it reads the whole line, so there it keeps the previous line's value.
    if (run.dialect !== 'cmd') run.previousStatus = run.status;
    if (run.closed) return;
    // A foreground program that keeps running holds the terminal: the rest of the line waits for it.
    if (run.world.procs.foreground !== null) {
      if (i < list.items.length - 1) run.note('The rest of the line would run after this program ends. Simulated time does not pass: press Ctrl+C to stop it.');
      return;
    }
    previousOp = item.op;
  }
}

function pipelineText(raw: string, p: Pipeline): string {
  return raw.slice(p.span.start, p.span.end).trim();
}

function runBackground(run: Run, def: ProfileDef, pipeline: Pipeline, raw: string): void {
  const command = pipelineText(raw, pipeline);
  const before = run.events.length;
  runPipeline(run, def, pipeline, { background: true });
  const long = run.longRunning;
  run.longRunning = null;
  const started = spawnProcess(run.world.procs, { name: long?.name ?? (pipeline.commands[0]?.name?.value ?? 'job'), command, user: run.world.identity.user, start: run.world.system.now.time.slice(0, 5), ...(long?.lockFile !== undefined ? { lockFile: long.lockFile } : {}), ...(long?.handlesTerm !== undefined ? { handlesTerm: long.handlesTerm } : {}) });
  let procs = started.procs;
  // `nohup cmd &`: the job ignores the hang-up sent when the terminal closes.
  const underNohup = (run.dialect === 'bash' || run.dialect === 'zsh') && pipeline.commands[0]?.name?.value === 'nohup';
  const added = addJob(procs, started.process.pid, command, long ? 'running' : 'done', underNohup);
  procs = added.procs;
  if (!long) procs = { ...procs, processes: procs.processes.filter((p) => p.pid !== started.process.pid) };
  run.world = { ...run.world, procs };
  const notice =
    run.dialect === 'pwsh'
      ? `\nId     Name            PSJobTypeName   State         HasMoreData     Location             Command\n--     ----            -------------   -----         -----------     --------             -------\n${String(added.job.id).padEnd(6)} ${`Job${added.job.id}`.padEnd(15)} ${'BackgroundJob'.padEnd(15)} ${(long ? 'Running' : 'Completed').padEnd(13)} ${'True'.padEnd(15)} ${'localhost'.padEnd(20)} ${command}\n\n`
      : `[${added.job.id}] ${started.process.pid}\n`;
  // The job number line is printed before anything the job writes.
  run.events.splice(before, 0, { type: 'output', stream: 'stdout', text: notice });
  run.emit({ type: 'job-started', id: added.job.id, pid: started.process.pid, command, background: true });
  run.status = 0;
}

/** Run one pipeline in the foreground (or as the body of a background job). */
export function runPipeline(run: Run, def: ProfileDef, pipeline: Pipeline, opts: PipelineOptions = {}): void {
  const stages = pipeline.commands;
  if (stages.length > 1) {
    run.emit({ type: 'pipeline', stages: stages.map((s) => s.name?.value ?? '') });
  }
  let input: { text: string | null; objects: Run['inputObjects'] } = opts.input ?? { text: run.forwardStdin, objects: null };
  run.forwardStdin = null;
  for (let i = 0; i < stages.length; i += 1) {
    const stage = stages[i]!;
    const last = i === stages.length - 1;
    const pipeOut = last ? (opts.capture ?? null) : run.newBuffer();
    const subshell = stages.length > 1 && (run.dialect === 'bash' || run.dialect === 'cmd' || (!last && run.dialect === 'zsh'));
    const saved = subshell ? { cwd: run.cwd, prevCwd: run.prevCwd, env: run.world.env } : null;
    if (pipeOut && pipeOut.kind === 'buffer') run.pipeTarget = pipeOut.id;
    runSimple(run, def, stage, { stdout: pipeOut, stdinText: input.text, stdinObjects: input.objects, background: opts.background ?? false });
    run.pipeTarget = null;
    if (saved) {
      run.cwd = saved.cwd;
      run.prevCwd = saved.prevCwd;
      run.world = { ...run.world, env: saved.env };
    }
    if (pipeOut && pipeOut.kind === 'buffer') {
      const objects = run.objectBuffers[pipeOut.id] ?? null;
      input = { text: run.buffers[pipeOut.id] ?? '', objects };
    }
    if (run.closed) return;
  }
}

export interface PipelineOptions {
  readonly background?: boolean;
  /** Input of the first stage (PowerShell: the values of an expression piped into a command). */
  readonly input?: { readonly text: string | null; readonly objects: Run['inputObjects'] };
  /** Buffer receiving the last stage's output, objects included (PowerShell `( … )` evaluation). */
  readonly capture?: Sink;
}

/** Body of a PowerShell function defined at the prompt (names are case-insensitive). */
function pwshFunction(run: Run, name: string): string | undefined {
  const fns = run.env.functions;
  if (!fns) return undefined;
  const key = Object.keys(fns).find((k) => k.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : fns[key];
}

interface StageIo {
  readonly stdout: Sink | null;
  readonly stdinText: string | null;
  readonly stdinObjects: Run['inputObjects'];
  readonly background: boolean;
}

/** PowerShell `$name = value` / `$env:NAME = value`, detected on the expanded-free tokens. */
function pwshAssignment(cmd: SimpleCommand): { name: string; value: readonly WordToken[] } | undefined {
  const name = cmd.name;
  if (!name || !name.parts || name.parts.length === 0) return undefined;
  const first = name.parts[0];
  if (!first || first.kind !== 'var') return undefined;
  if (name.parts.length === 1 && cmd.args[0]?.value === '=' && !cmd.args[0].quoted) return { name: first.name, value: cmd.args.slice(1) };
  const second = name.parts[1];
  if (name.parts.length >= 2 && second?.kind === 'text' && second.quote === 'none' && second.text.startsWith('=')) {
    const rest = second.text.slice(1);
    const parts = [...(rest !== '' ? [{ kind: 'text' as const, text: rest, quote: 'none' as const }] : []), ...name.parts.slice(2)];
    const valueTok: WordToken = { ...name, value: parts.map((p) => (p.kind === 'text' ? p.text : p.raw)).join(''), parts };
    return { name: first.name, value: parts.length > 0 ? [valueTok, ...cmd.args] : cmd.args };
  }
  if (name.parts.length === 1 && cmd.args.length === 0) return undefined;
  return undefined;
}

function pathEventsFor(run: Run, def: ProfileDef, nameTok: WordToken, args: readonly WordToken[]): PathResolvedEvent[] {
  const resolved = def.resolveCommand(nameTok, args);
  if (!resolved) return [];
  const out: PathResolvedEvent[] = [];
  for (const token of resolved.def.pathArgs(resolved.args)) {
    if (token.value === '' || (token.value === '-' && !token.quoted)) continue;
    const hit = run.find(token);
    if (!hit?.found) continue;
    out.push({ type: 'path-resolved', token: token.value, path: hit.found.canonicalPath, span: token.span });
  }
  return out;
}

function redirectError(run: Run, kind: 'missing' | 'is-dir' | 'not-found-input' | 'denied', typed: string, abs: string): void {
  let message: string;
  switch (run.dialect) {
    case 'bash':
      message = `bash: ${typed}: ${kind === 'is-dir' ? 'Is a directory' : kind === 'denied' ? 'Permission denied' : 'No such file or directory'}\n`;
      break;
    case 'zsh':
      message = kind === 'is-dir' ? `zsh: is a directory: ${typed}\n` : kind === 'denied' ? `zsh: permission denied: ${typed}\n` : `zsh: no such file or directory: ${typed}\n`;
      break;
    case 'cmd':
      message = kind === 'is-dir' || kind === 'denied' ? 'Access is denied.\n' : kind === 'not-found-input' ? 'The system cannot find the file specified.\n' : 'The system cannot find the path specified.\n';
      break;
    default:
      message = kind === 'is-dir' || kind === 'denied' ? `Out-File: Access to the path '${abs}' is denied.\n` : `Out-File: Could not find a part of the path '${abs}'.\n`;
  }
  run.err(message);
  run.error(kind === 'denied' ? 'permission-denied' : 'redirect-failed', message.trimEnd());
  run.status = 1;
}

function isNullDevice(run: Run, r: Redirect, target: string): boolean {
  if (run.dialect === 'bash' || run.dialect === 'zsh') return target === '/dev/null';
  if (run.dialect === 'pwsh' && r.target?.parts?.length === 1 && r.target.parts[0]?.kind === 'var' && r.target.parts[0].name.toLowerCase() === 'null') return true;
  return /^nul:?$/i.test(target);
}

/** Open the redirections of a command. Returns false (and reports) when one cannot be opened. */
function openRedirects(run: Run, cmd: SimpleCommand, files: OpenFile[], io: { stdout: Sink; stderr: Sink; stdin: string | null }): boolean {
  for (const r of cmd.redirects) {
    if (r.op === '>&') {
      const dup = r.dupFd ?? 1;
      // A duplication onto the terminal keeps the text visible as an error (`>&2`, `2>&1` at the prompt).
      const onto = (sink: Sink): Sink => (sink.kind === 'terminal' ? TERMINAL_ERR : sink);
      if (r.fd === 2 || r.fd === 'all') io.stderr = dup === 1 ? onto(io.stdout) : io.stderr;
      if (r.fd === 1 || r.fd === 'all') io.stdout = dup === 2 ? onto(io.stderr) : io.stdout;
      run.emit({ type: 'stream-redirected', stream: r.fd === 2 ? 'stderr' : r.fd === 1 ? 'stdout' : 'all', op: r.text, target: dup === 1 ? 'stdout' : 'stderr', mode: 'merge' });
      continue;
    }
    if (!r.target) continue;
    const target = expandToString(r.target, expandContext(run));
    if (r.op === '<') {
      if (isNullDevice(run, r, target)) {
        io.stdin = '';
        continue;
      }
      const abs = run.resolve(target);
      const found = abs === undefined ? undefined : lookup(run.vfs, abs);
      if (!found || abs === undefined) {
        redirectError(run, 'not-found-input', target, abs ?? target);
        return false;
      }
      if (found.node.kind !== 'file') {
        redirectError(run, 'is-dir', target, abs);
        return false;
      }
      io.stdin = found.node.content;
      run.emit({ type: 'stream-redirected', stream: 'stdin', op: r.text, target: found.canonicalPath, mode: 'read' });
      continue;
    }
    const stream = r.fd === 1 ? 'stdout' : r.fd === 2 ? 'stderr' : r.fd === 'all' ? 'all' : 'other';
    const append = r.op === '>>' || r.op === '&>>';
    if (isNullDevice(run, r, target)) {
      if (stream === 'stdout' || stream === 'all') io.stdout = NULL_SINK;
      if (stream === 'stderr' || stream === 'all') io.stderr = NULL_SINK;
      run.emit({ type: 'stream-redirected', stream, op: r.text, target: 'null-device', mode: 'discard' });
      continue;
    }
    const abs = run.resolve(target);
    if (abs === undefined) {
      redirectError(run, 'missing', target, target);
      return false;
    }
    const existing = lookup(run.vfs, abs);
    if (existing?.node.kind === 'dir') {
      redirectError(run, 'is-dir', target, existing.canonicalPath);
      return false;
    }
    const parent = lookup(run.vfs, parentPath(abs, run.vfs.style));
    if (!parent || parent.node.kind !== 'dir') {
      redirectError(run, 'missing', target, abs);
      return false;
    }
    // The shell opens the file with the shell's own rights: `sudo cmd > /etc/x` still fails.
    if (!editorMayWrite(run.vfs, existing?.canonicalPath ?? abs, writesAsAdmin(run))) {
      redirectError(run, 'denied', target, existing?.canonicalPath ?? abs);
      return false;
    }
    // Truncate (or create) now, as the shell does before the command starts.
    const opened = putFile(run.vfs, abs, '', { append: true, now: run.now });
    if (opened.ok) run.vfs = opened.vfs;
    if (!append && existing) {
      const truncated = putFile(run.vfs, abs, '', { now: run.now });
      if (truncated.ok) run.vfs = truncated.vfs;
    }
    const path = lookup(run.vfs, abs)?.canonicalPath ?? abs;
    const sink = run.newBuffer();
    files.push({ sink, path, existed: existing !== undefined });
    if (stream === 'stdout' || stream === 'all') io.stdout = sink;
    if (stream === 'stderr' || stream === 'all') io.stderr = sink;
    if (stream === 'other') io.stderr = io.stderr; // PowerShell streams 3–6: nothing is written to them here
    run.emit({ type: 'stream-redirected', stream, op: r.text, target: path, mode: append ? 'append' : 'truncate' });
  }
  // PowerShell merges streams, it does not copy descriptors: with 2>&1 the errors follow the success
  // stream wherever it finally goes (`cmd 2>&1 > file` puts both in the file).
  if (run.dialect === 'pwsh' && cmd.redirects.some((r) => r.op === '>&' && r.fd === 2 && (r.dupFd ?? 1) === 1) && io.stdout.kind !== 'terminal') io.stderr = io.stdout;
  return true;
}

function flushFiles(run: Run, files: readonly OpenFile[]): void {
  const created: string[] = [];
  const modified: string[] = [];
  for (const f of files) {
    if (f.sink.kind !== 'buffer') continue;
    const text = run.buffers[f.sink.id] ?? '';
    const result = putFile(run.vfs, f.path, text, { append: true, now: run.now });
    if (result.ok) run.vfs = result.vfs;
    if (!f.existed) {
      if (!created.includes(f.path)) created.push(f.path);
    } else if (!modified.includes(f.path)) modified.push(f.path);
  }
  if (created.length + modified.length > 0) run.emit({ type: 'fs-changed', created, ...(modified.length > 0 ? { modified } : {}) });
}

function runSimple(run: Run, def: ProfileDef, cmd: SimpleCommand, io: StageIo): void {
  run.status = 0;
  // PowerShell assignments.
  if (run.dialect === 'pwsh') {
    const asg = pwshAssignment(cmd);
    if (asg) {
      const ctx = expandContext(run);
      const value = asg.value.map((w) => expandToString(w, ctx)).join(' ');
      run.setVar(asg.name, value);
      return;
    }
    if (cmd.name && cmd.args.length === 0 && cmd.redirects.length === 0 && cmd.name.parts?.length === 1 && cmd.name.parts[0]?.kind === 'var') {
      // A bare `$name` prints the value.
      const value = run.getVar(cmd.name.parts[0].name);
      if (value !== undefined && value !== '') run.out(`${value}\n`);
      return;
    }
  }
  // POSIX assignments without a command: shell variables.
  const ctx = expandContext(run);
  if (!cmd.name) {
    for (const a of cmd.assignments) {
      const value = a.value ? expandToString(a.value, ctx) : '';
      const existing = envGet(run.env, a.name, false);
      run.setVar(a.name, value, { exported: existing?.exported ?? false });
    }
    if (cmd.redirects.length > 0) {
      if (run.dialect === 'zsh') {
        run.unsupported('A redirection without a command makes zsh run cat and wait for keyboard input (NULLCMD). Use `: > file` or touch instead.');
        return;
      }
      if (run.dialect === 'pwsh') {
        run.unsupported('A redirection without a command is not simulated in PowerShell. Use New-Item or Set-Content.');
        return;
      }
      const files: OpenFile[] = [];
      const ioState = { stdout: io.stdout ?? run.stdout, stderr: run.stderr, stdin: io.stdinText };
      if (openRedirects(run, cmd, files, ioState)) flushFiles(run, files);
    }
    return;
  }
  // Expansion of the command name and arguments.
  const expanded = expandWords([cmd.name, ...cmd.args], ctx);
  for (const e of expanded.events) run.emit(e);
  if (!expanded.ok) {
    run.err(expanded.message);
    run.error('glob-no-match', expanded.message.trimEnd());
    run.status = 1;
    return;
  }
  let words = [...expanded.words];
  // POSIX aliases: the first word is replaced by the alias text.
  const first = words[0];
  if (first && (run.dialect === 'bash' || run.dialect === 'zsh') && !cmd.name.quoted) {
    const alias = run.env.aliases[first.value];
    if (alias !== undefined) {
      const replacement = alias.split(/\s+/).filter((w) => w !== '').map((w) => plainWord(w, first.span));
      run.emit({ type: 'expansion', kind: 'alias', source: first.value, result: replacement.map((w) => w.value) });
      words = [...replacement, ...words.slice(1)];
    }
  }
  const nameTok = words[0];
  if (!nameTok) return; // e.g. an empty variable as the whole command
  const args = words.slice(1);

  // Prefix assignments: visible to this command only.
  const commandEnv: Record<string, string> = {};
  for (const a of cmd.assignments) {
    const value = a.value ? expandToString(a.value, ctx) : '';
    commandEnv[a.name] = value;
    run.emit({ type: 'env-changed', name: a.name, value, scope: 'command' });
  }

  // Redirections.
  const files: OpenFile[] = [];
  const ioState = { stdout: io.stdout ?? (io.background ? run.stdout : run.stdout), stderr: run.stderr, stdin: io.stdinText };
  if (!openRedirects(run, cmd, files, ioState)) {
    run.emit({ type: 'command', name: nameTok.value, invokedAs: nameTok.value, argv: args.map((a) => a.value), status: run.status });
    return;
  }

  for (const ev of pathEventsFor(run, def, nameTok, args)) run.emit(ev);
  const builtIn = def.resolveCommand(nameTok, args);
  const scriptDef = builtIn || cmd.name.quoted ? undefined : languageHooks()?.scriptFile?.(run, nameTok.value);
  const resolved = builtIn ?? (scriptDef ? { def: scriptDef, args, canonicalName: nameTok.value } : undefined);
  const savedOut = run.stdout;
  const savedErr = run.stderr;
  run.stdout = ioState.stdout;
  run.stderr = ioState.stderr;
  run.stdin = ioState.stdin;
  run.inputObjects = ioState.stdin === io.stdinText ? io.stdinObjects : null;
  run.commandEnv = commandEnv;
  run.status = 0;
  try {
    const fn = run.dialect === 'pwsh' && !cmd.name.quoted ? pwshFunction(run, nameTok.value) : undefined;
    if (fn !== undefined) languageHooks()?.pwshFunction(run, def, fn, args);
    else if (!resolved && isKnownUnsimulated(run.dialect, nameTok.value)) {
      run.unsupported(`${nameTok.value} is a real command on this system, but the simulator does not cover it yet.`, nameTok);
    } else if (!resolved) def.unknownCommand(nameTok.value, run);
    else resolved.def.run(resolved.args, run, nameTok.value);
  } finally {
    run.stdout = savedOut;
    run.stderr = savedErr;
    run.stdin = null;
    run.inputObjects = null;
    run.commandEnv = {};
  }
  flushFiles(run, files);
  const canonical = resolved?.canonicalName ?? nameTok.value;
  run.emit({ type: 'command', name: canonical, invokedAs: nameTok.value, argv: args.map((a) => a.value), status: run.status });
  if (run.dialect === 'pwsh' && resolved?.def.meta.kind === 'external') {
    run.setEnv({ ...run.env, lastExitCode: run.status });
  }
  // A program that keeps running in the foreground holds the terminal.
  if (run.longRunning && !io.background && run.scriptDepth === 0) {
    const long = run.longRunning;
    run.longRunning = null;
    const spawned = spawnProcess(run.world.procs, {
      name: long.name,
      command: long.command,
      user: run.world.identity.user,
      start: run.world.system.now.time.slice(0, 5),
      ...(long.lockFile !== undefined ? { lockFile: long.lockFile } : {}),
      ...(long.handlesTerm !== undefined ? { handlesTerm: long.handlesTerm } : {}),
    });
    run.world = { ...run.world, procs: { ...spawned.procs, foreground: spawned.process.pid } };
    run.note(
      run.dialect === 'bash' || run.dialect === 'zsh'
        ? `${long.command} is still running. Simulated time does not pass: press Ctrl+C to stop it or Ctrl+Z to suspend it.`
        : `${long.command} is still running. Simulated time does not pass: press Ctrl+C to stop it.`,
    );
  }
}

/** Completion lines for jobs that ended (`[1]+  Done   sleep 1`), printed before the next prompt. */
export function jobNotices(run: Run, startedThisLine: ReadonlySet<number>): string {
  if (run.dialect !== 'bash' && run.dialect !== 'zsh') return '';
  const flavor = POSIX_FLAVOR(run);
  const procs = run.world.procs;
  const finished = procs.jobs.filter((j) => !j.reported && !startedThisLine.has(j.pid) && (j.state === 'done' || j.state === 'terminated' || j.state === 'killed'));
  if (finished.length === 0) return '';
  const word = (s: string) => (s === 'done' ? 'Done' : s === 'terminated' ? 'Terminated' : 'Killed');
  const lines = finished.map((j) => jobLine(flavor, j, '+', word(j.state)));
  run.world = { ...run.world, procs: { ...procs, jobs: procs.jobs.filter((j) => !finished.includes(j)) } };
  return lines.join('\n') + '\n';
}
