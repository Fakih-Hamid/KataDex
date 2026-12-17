/**
 * Session reducer: one submitted line → one ordered event trace and a new immutable state.
 *
 * Questions: when a command asks (rm -i, rd /s, Remove-Item -Confirm, sudo…), the session stores a
 * `pending` question and the next submitted line is the answer. The line is then re-executed from the
 * state it started on, with the answers so far (commands are deterministic), and only the events not yet
 * shown are returned. Secret answers are replaced by a placeholder and never echoed.
 *
 * Keyboard signals: `interrupt` (Ctrl+C) stops a foreground program or cancels a question; `suspend`
 * (Ctrl+Z, bash and zsh) stops a foreground program and makes it a job.
 */
import type { StepResult } from '../shared/types.ts';
import { editorCancel, editorSubmit } from './editor.ts';
import { NeedInput, Run, SECRET_PLACEHOLDER } from './exec.ts';
import { buildFixtureVfs, getFixture, homeRelative } from './fixtures.ts';
import { bangError, expandBang } from './history-expand.ts';
import { jobNotices, runLine } from './interpreter.ts';
import { parseScript } from './parser.ts';
import { getProfile } from './profiles/index.ts';
import type { ProfileDef } from './profiles/profile.ts';
import type { PathResolvedEvent, ShellProfileId, TerminalEvent, TerminalState, TranscriptLine, Vfs } from './types.ts';
import { canonicalize, lookup, updateNode, withMeta } from './vfs.ts';
import { umaskOf } from './world/system.ts';
import { createWorld } from './world/defaults.ts';
import { getVar as getEnvVar } from './world/env.ts';
import { addJob, findProcess, signalProcess } from './world/procs.ts';
import { isRemote, remotePrompt } from './world/remote.ts';
import type { World } from './world/types.ts';

export interface CreateSessionOptions {
  /** Starting directory: absolute in the profile's notation, or home-relative (`~/Documents`). */
  readonly cwd?: string;
}

export function createSession(profile: ShellProfileId, fixtureId: string, opts: CreateSessionOptions = {}): TerminalState {
  const fixture = getFixture(fixtureId);
  const vfs = buildFixtureVfs(profile, fixtureId);
  const requested = opts.cwd === undefined ? homeRelative(profile, '~/Documents') : opts.cwd.startsWith('~') ? homeRelative(profile, opts.cwd) : opts.cwd;
  const found = lookup(vfs, requested);
  if (!found || found.node.kind !== 'dir') throw new Error(`Start directory does not exist in fixture ${fixtureId}: ${requested}`);
  const def = getProfile(profile);
  const cwd = found.canonicalPath;
  return {
    profile,
    fixtureId,
    vfs,
    cwd,
    prevCwd: null,
    history: [],
    historyIndex: null,
    draft: '',
    transcript: [{ kind: 'prompt', text: def.prompt(cwd, vfs) }],
    lastStatus: 0,
    steps: 0,
    world: createWorld(profile, vfs, fixture.world ?? {}),
    pending: null,
    closed: false,
    editor: null,
  };
}

/** Profile whose dialect runs the next line: the remote host's bash while connected over ssh. */
export function activeProfile(state: TerminalState): ShellProfileId {
  return isRemote(state.world) ? 'linux-bash' : state.profile;
}

function activeDef(state: TerminalState): ProfileDef {
  return getProfile(activeProfile(state));
}

function promptOf(state: Pick<TerminalState, 'profile' | 'world' | 'cwd' | 'vfs'>): string {
  if (isRemote(state.world)) return remotePrompt(state.world, state.cwd, state.vfs.home);
  // An activated Python virtual environment prefixes the prompt with its folder name: `(.venv) `.
  const venv = getEnvVar(state.world.env, 'VIRTUAL_ENV', state.vfs.style === 'windows')?.value ?? '';
  const prefix = venv === '' ? '' : `(${venv.split(/[\\/]/).filter((p) => p !== '').pop() ?? venv}) `;
  return prefix + getProfile(state.profile).prompt(state.cwd, state.vfs);
}

export function renderPrompt(state: TerminalState): string {
  if (state.editor) return '';
  if (state.pending) return state.pending.text;
  return promptOf(state);
}

export function transcript(state: TerminalState): readonly TranscriptLine[] {
  return state.transcript;
}

/** Working directory with the display case stored in the tree (for tree highlighting). */
export function canonicalCwd(state: TerminalState): string {
  return canonicalize(state.vfs, state.cwd);
}

/** True while a foreground program holds the terminal (Ctrl+C / Ctrl+Z apply). */
export function isBusy(state: TerminalState): boolean {
  return state.world.procs.foreground !== null;
}

/** Stored history entries are already expanded; older raw `!` entries are expanded in order. */
function effectiveHistory(history: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of history) {
    const r = raw.includes('!') ? expandBang(raw, out) : { ok: true as const, line: raw };
    if (r.ok) out.push(r.line);
  }
  return out;
}

function outputLines(text: string, kind: 'stdout' | 'stderr'): TranscriptLine[] {
  const pieces = text.split('\n');
  if (pieces[pieces.length - 1] === '') pieces.pop();
  return pieces.map((p) => ({ kind, text: p }));
}

function pathEvents(state: TerminalState, line: string): PathResolvedEvent[] {
  const def = activeDef(state);
  const parsed = parseScript(line, def.lex);
  if (parsed.kind !== 'list') return [];
  const run = new Run(state, def.tildeExpansion, { profile: activeProfile(state) });
  const events: PathResolvedEvent[] = [];
  for (const item of parsed.list.items) {
    for (const cmd of item.pipeline.commands) {
      if (!cmd.name) continue;
      const resolved = def.resolveCommand(cmd.name, cmd.args);
      if (!resolved) continue;
      for (const token of resolved.def.pathArgs(resolved.args)) {
        if (token.value === '' || (token.value === '-' && !token.quoted)) continue;
        const hit = run.find(token);
        if (!hit?.found) continue;
        events.push({ type: 'path-resolved', token: token.value, path: hit.found.canonicalPath, span: token.span });
      }
    }
  }
  return events;
}

/**
 * Guided mode: which existing paths does a partially typed line name? Never changes state.
 * Only complete tokens that resolve to an existing node are returned.
 */
export function previewPaths(state: TerminalState, partialLine: string): readonly PathResolvedEvent[] {
  return pathEvents(state, partialLine);
}

interface Execution {
  /** State the line started from (with the line already in history). */
  readonly base: TerminalState;
  readonly line: string;
  readonly answers: readonly string[];
  /** Events already shown to the learner in earlier steps of this line. */
  readonly shownEvents: number;
  /** Re-run of a line after an answer: the events up to and including the answered question were shown. */
  readonly replay?: boolean;
  /** Transcript so far (including the prompt, the input and any earlier output of this line). */
  readonly lines: TranscriptLine[];
  /** Events emitted before execution (history-edit). */
  readonly leading: TerminalEvent[];
}

function execute(x: Execution): StepResult<TerminalState, TerminalEvent> {
  const { base, line, answers } = x;
  const def = activeDef(base);
  const profile = activeProfile(base);
  const run = new Run(base, def.tildeExpansion, { profile, answers });
  run.executor = (r, l) => runLine(r, def, l);
  run.status = base.lastStatus;
  const jobsBefore = new Set(base.world.procs.jobs.map((j) => j.pid));
  let question: NeedInput | null = null;
  try {
    runLine(run, def, line);
  } catch (e) {
    if (!(e instanceof NeedInput)) throw e;
    question = e;
  }
  const allEvents = run.events;
  // On a replay, skip what was shown plus the question itself (also when the question came first).
  const skip = x.replay ? x.shownEvents + 1 : 0;
  const fresh = allEvents.slice(skip);
  const events: TerminalEvent[] = [...x.leading, ...fresh];
  let lines = x.lines;
  if (run.cleared) lines = [];
  else for (const ev of fresh) if (ev.type === 'output') lines.push(...outputLines(ev.text, ev.stream));

  if (question) {
    events.push({ type: 'question', text: question.text, secret: question.secret });
    lines.push({ kind: 'prompt', text: question.text });
    const state: TerminalState = {
      ...base,
      vfs: run.vfs,
      cwd: run.cwd,
      prevCwd: run.prevCwd,
      world: run.world,
      historyIndex: null,
      draft: '',
      transcript: lines,
      pending: { line, answers, text: question.text, secret: question.secret, base, shownEvents: allEvents.length },
    };
    return { state, events };
  }

  // A notice means nothing ran: the exit status of the previous command stays in force.
  if (run.events.some((ev) => ev.type === 'unsupported') && !run.events.some((ev) => ev.type === 'output')) {
    run.status = base.lastStatus;
  }
  const startedThisLine = new Set(run.world.procs.jobs.filter((j) => !jobsBefore.has(j.pid)).map((j) => j.pid));
  const notices = jobNotices(run, startedThisLine);
  if (notices !== '') {
    events.push({ type: 'output', stream: 'stdout', text: notices });
    lines.push(...outputLines(notices, 'stdout'));
  }
  const next: TerminalState = {
    ...base,
    vfs: applyUmask(run),
    cwd: run.cwd,
    prevCwd: run.prevCwd,
    world: tick(run.world),
    historyIndex: null,
    draft: '',
    transcript: lines,
    lastStatus: run.status,
    pending: null,
    closed: run.closed,
  };
  if (run.closed) {
    events.push({ type: 'exit', status: run.status });
    return { state: next, events };
  }
  if (run.editor) {
    // The editor holds the terminal: the prompt comes back when it closes.
    return { state: { ...next, editor: run.editor }, events };
  }
  if (next.world.procs.foreground !== null) {
    // A program holds the terminal: no prompt until it ends (Ctrl+C) or is suspended (Ctrl+Z).
    return { state: next, events };
  }
  return finishWithPrompt(next, events, lines, run.cleared, run.status);
}

/**
 * New files and folders get 666 / 777 minus the umask (POSIX). Nodes created with an explicit mode
 * (chmod, install, a copy that kept its mode) are left alone; the default umask 022 changes nothing.
 */
function applyUmask(run: Run): Vfs {
  if (run.vfs.style !== 'posix') return run.vfs;
  const mask = umaskOf(run.world.system);
  if (mask === 0o022) return run.vfs;
  let vfs = run.vfs;
  for (const ev of run.events) {
    if (ev.type !== 'fs-changed') continue;
    for (const path of ev.created) {
      const node = lookup(vfs, path)?.node;
      if (!node || node.meta?.mode !== undefined) continue;
      const r = updateNode(vfs, path, (n) => withMeta(n, { mode: (n.kind === 'dir' ? 0o777 : 0o666) & ~mask }));
      if (r.ok) vfs = r.vfs;
    }
  }
  return vfs;
}

/** The simulated clock moves one second per command that ran (deterministic: no real time is read). */
function tick(world: World): World {
  const { date, time } = world.system.now;
  const [y = 2025, mo = 1, d = 1] = date.split('-').map(Number);
  const [h = 0, mi = 0, se = 0] = time.split(':').map(Number);
  const t = new Date(Date.UTC(y, mo - 1, d, h, mi, se) + 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  const now = { date: `${t.getUTCFullYear()}-${two(t.getUTCMonth() + 1)}-${two(t.getUTCDate())}`, time: `${two(t.getUTCHours())}:${two(t.getUTCMinutes())}:${two(t.getUTCSeconds())}` };
  return { ...world, system: { ...world.system, now } };
}

function finishWithPrompt(next: TerminalState, events: TerminalEvent[], lines: TranscriptLine[], cleared: boolean, status: number): StepResult<TerminalState, TerminalEvent> {
  const nextPrompt = promptOf(next);
  const def = activeDef(next);
  if (def.blankLineBeforePrompt && !cleared) {
    events.push({ type: 'output', stream: 'stdout', text: '\n' });
    lines.push({ kind: 'stdout', text: '' });
  }
  events.push({ type: 'exit', status });
  events.push({ type: 'prompt', text: nextPrompt });
  lines.push({ kind: 'prompt', text: nextPrompt });
  return { state: { ...next, transcript: lines }, events };
}

export function submit(state: TerminalState, line: string): StepResult<TerminalState, TerminalEvent> {
  if (state.closed) {
    return { state, events: [{ type: 'simulator-note', text: 'This session has ended (exit). Reset the terminal to start a new one.' }] };
  }
  if (state.editor) {
    const step = editorSubmit(state.editor, state.vfs, `${state.world.system.now.date} ${state.world.system.now.time.slice(0, 5)}`, line);
    const next: TerminalState = { ...state, vfs: step.vfs, editor: step.editor, steps: state.steps + 1 };
    if (step.editor) return { state: next, events: step.events };
    const events = [...step.events];
    return finishWithPrompt({ ...next, lastStatus: 0, world: tick(next.world) }, events, [...state.transcript], false, 0);
  }
  if (state.pending) {
    const p = state.pending;
    const lines = [...state.transcript, { kind: 'input' as const, text: p.secret ? '' : line }];
    const stored = p.secret ? SECRET_PLACEHOLDER : line;
    const result = execute({ base: p.base, line: p.line, answers: [...p.answers, stored], shownEvents: p.shownEvents, replay: true, lines, leading: [] }); // the run's own `answered` event says whether it was accepted
    return { state: { ...result.state, steps: state.steps + 1 }, events: result.events };
  }
  if (isBusy(state)) {
    const lines = [...state.transcript, { kind: 'stdout' as const, text: line }];
    return {
      state: { ...state, transcript: lines, steps: state.steps + 1 },
      events: [{ type: 'simulator-note', text: 'A program is still running in the foreground and is not reading what you type. Press Ctrl+C to stop it.' }],
    };
  }
  const events: TerminalEvent[] = [];
  const lines: TranscriptLine[] = [...state.transcript];
  const lastLine = lines[lines.length - 1];
  if (!lastLine || lastLine.kind !== 'prompt') lines.push({ kind: 'prompt', text: promptOf(state) });
  lines.push({ kind: 'input', text: line });
  const isBlank = line.trim() === '';
  if (state.historyIndex !== null) {
    const original = state.history[state.historyIndex];
    if (original !== undefined && original !== line) events.push({ type: 'history-edit', original, revised: line });
  }
  // bash/zsh history expansion happens before parsing: the expanded line is echoed, stored and run.
  let runLine_ = line;
  const dialect = activeProfile(state) === 'linux-bash' ? 'bash' : activeProfile(state) === 'macos-zsh' ? 'zsh' : null;
  if (dialect && !isBlank && line.includes('!')) {
    const expanded = expandBang(line, effectiveHistory(state.history));
    if (!expanded.ok) {
      const message = bangError(dialect, expanded.event);
      events.push({ type: 'output', stream: 'stderr', text: message }, { type: 'error', code: 'no-such-path', message: message.trimEnd() });
      lines.push(...outputLines(message, 'stderr'));
      return finishWithPrompt({ ...state, steps: state.steps + 1, historyIndex: null, draft: '', transcript: lines, lastStatus: 1 }, events, lines, false, 1);
    }
    if (expanded.changed) {
      runLine_ = expanded.line;
      events.push({ type: 'history-expansion', typed: line, expanded: expanded.line }, { type: 'output', stream: 'stdout', text: `${expanded.line}\n` });
      lines.push({ kind: 'stdout', text: expanded.line });
    }
  }
  const history = isBlank ? state.history : [...state.history, runLine_];
  const base: TerminalState = { ...state, history, steps: state.steps + 1 };
  if (isBlank) return finishWithPrompt({ ...base, historyIndex: null, draft: '', transcript: lines }, events, lines, false, state.lastStatus);
  return execute({ base, line: runLine_, answers: [], shownEvents: 0, lines, leading: events });
}

/** Ctrl+C: stop the foreground program, cancel a question, or discard the line being typed. */
export function interrupt(state: TerminalState): StepResult<TerminalState, TerminalEvent> {
  if (state.closed) return { state, events: [] };
  if (state.editor) return { state: { ...state, editor: editorCancel(state.editor) }, events: [] };
  const posix = activeProfile(state) === 'linux-bash' || activeProfile(state) === 'macos-zsh';
  const status = posix ? 130 : activeProfile(state) === 'windows-cmd' ? 1 : state.lastStatus;
  const lines: TranscriptLine[] = [...state.transcript];
  const events: TerminalEvent[] = [];
  let next: TerminalState = { ...state, pending: null, historyIndex: null, draft: '' };
  const fg = state.world.procs.foreground;
  if (state.pending) {
    lines.push({ kind: 'input', text: '^C' });
  } else if (fg !== null) {
    lines.push({ kind: 'stdout', text: '^C' });
    const signalled = signalProcess(state.world.procs, state.vfs, fg, 'INT', state.world.identity.user);
    const procs = { ...signalled.procs, foreground: null, jobs: signalled.procs.jobs.filter((j) => j.pid !== fg) };
    events.push(...signalled.events);
    next = { ...next, vfs: signalled.vfs, world: { ...state.world, procs } };
  } else {
    const last = lines[lines.length - 1];
    if (last?.kind === 'prompt') lines.push({ kind: 'input', text: '^C' });
  }
  return finishWithPrompt({ ...next, lastStatus: status, transcript: lines }, events, lines, false, status);
}

/** Ctrl+Z (bash, zsh): stop the foreground program and keep it as a job. */
export function suspend(state: TerminalState): StepResult<TerminalState, TerminalEvent> {
  const fg = state.world.procs.foreground;
  if (fg === null || state.closed) return { state, events: [] };
  const profile = activeProfile(state);
  if (profile !== 'linux-bash' && profile !== 'macos-zsh') {
    return { state, events: [{ type: 'simulator-note', text: 'Ctrl+Z does not suspend programs in this shell. Press Ctrl+C to stop it.' }] };
  }
  const proc = findProcess(state.world.procs, fg);
  let procs = state.world.procs;
  let job = procs.jobs.find((j) => j.pid === fg);
  if (!job) {
    const added = addJob(procs, fg, proc?.command ?? 'job', 'stopped');
    procs = added.procs;
    job = added.job;
  }
  const signalled = signalProcess(procs, state.vfs, fg, 'TSTP', state.world.identity.user);
  procs = { ...signalled.procs, foreground: null };
  const text = profile === 'linux-bash' ? `\n[${job.id}]+  ${'Stopped'.padEnd(24)}${job.command}\n` : `\nzsh: suspended  ${job.command}\n`;
  const lines: TranscriptLine[] = [...state.transcript, { kind: 'stdout', text: '^Z' }, ...outputLines(text.slice(1), 'stdout')];
  const events: TerminalEvent[] = [...signalled.events, { type: 'output', stream: 'stdout', text }];
  return finishWithPrompt({ ...state, world: { ...state.world, procs }, lastStatus: 148, transcript: lines }, events, lines, false, 148);
}

export interface HistoryMove {
  readonly state: TerminalState;
  readonly line: string;
}

/** ↑: recall an older entry. The current draft is saved on the first press. */
export function historyUp(state: TerminalState, draft: string): HistoryMove {
  if (state.history.length === 0) return { state, line: draft };
  if (state.historyIndex === null) {
    const index = state.history.length - 1;
    return { state: { ...state, historyIndex: index, draft }, line: state.history[index] ?? draft };
  }
  const index = Math.max(0, state.historyIndex - 1);
  return { state: { ...state, historyIndex: index }, line: state.history[index] ?? draft };
}

/** ↓: move toward the draft; past the newest entry the saved draft is restored. */
export function historyDown(state: TerminalState): HistoryMove {
  if (state.historyIndex === null) return { state, line: state.draft };
  const index = state.historyIndex + 1;
  if (index >= state.history.length) {
    return { state: { ...state, historyIndex: null, draft: '' }, line: state.draft };
  }
  return { state: { ...state, historyIndex: index }, line: state.history[index] ?? '' };
}

/** Learning control outside the terminal: a fresh session with the same profile and fixture. */
export function resetSession(state: TerminalState, opts: CreateSessionOptions = {}): TerminalState {
  return createSession(state.profile, state.fixtureId, opts);
}
