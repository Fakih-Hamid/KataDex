/**
 * script.* — running script files, their arguments, conditions, loops, strict mode and execution policy.
 *
 * The interpreter runs one line at a time and refuses control flow (if/for/while…) at the prompt. Scripts
 * need it, so this module holds a small runner per dialect, limited to the constructs the shell fixtures
 * use. Anything else stops the script with an honest `unsupported` notice naming the construct.
 *
 * bash/zsh scripts: shebang line, comments, `;`, `&&`/`||`, positional parameters ($0 $1…$9 ${1}
 * ${1:-default} $# "$@" $@ $*), `shift`, `if/elif/else/fi` (conditions are commands: `[ … ]`, `test`,
 * `[[ … ]]` treated like `[ … ]`, `grep -q`…), `for VAR in WORDS; do … done` (globs expanded), `set -e`,
 * `set -u`, `set -o pipefail` (and `set -euo pipefail`), `exit N`. A script runs in a child process:
 * `cd` and variables do not leak back; `source`/`.` runs in the current shell.
 * PowerShell scripts: `param()` (types string/int/switch, defaults, `[Parameter(Mandatory)]` prompts),
 * `$args`, `if/elseif/else`, `foreach ($x in …)`, `$ErrorActionPreference = 'Stop'`, `exit N`, `return`.
 * The execution policy decides whether a .ps1 file may run at all.
 * cmd.exe batch files: `@echo off`, `rem`/`::`, %0 %1…%9 %~1 %* %~dp0 %~nx0, %VAR%, `if [not] exist`,
 * `if [/i] [not] "a"=="b"`, `if errorlevel N`, `if %ERRORLEVEL% neq 0`, parenthesised blocks and `else`,
 * `for %%f in (set) do …`, `&&`, `||`, `&`, `exit /b N`, `goto :eof`, `setlocal`/`endlocal`.
 */
import { TERMINAL, type Run } from '../../exec.ts';
import { expandWords } from '../../expand.ts';
import { BASH_LEX, tokenize, ZSH_LEX } from '../../parser.ts';
import { NO_PATHS, type CommandDef } from '../../profiles/profile.ts';
import type { TerminalEvent, VfsNode, WordToken } from '../../types.ts';
import { baseName, joinPath, lookup, lookupNoFollow, mkdirRecursive, parentPath, putFile, sortNtfs, splitLines } from '../../vfs.ts';
import { FIXTURES } from '../../fixtures.ts';
import { bindParams } from '../args.ts';
import { emitFs } from '../files/shared.ts';
import { exitShell } from '../core.ts';
import { toPs } from '../text/psexpr.ts';
import { freshSession } from './env.ts';
import { posixPathHits, windowsPathHits } from './lookup.ts';
import { attributesOf, cmdWildcard, isExecutable, pwshWildcard } from './shared.ts';

function def(name: string, kind: CommandDef['meta']['kind'], run: CommandDef['run'], omitted: readonly string[] = [], aliases?: readonly string[]): CommandDef {
  return { meta: { name, kind, verification: 'partial-simulation', omitted, ...(aliases ? { aliases } : {}) }, pathArgs: NO_PATHS, run };
}

/** Script files of the shell fixtures; each gets a command entry (`./name`, `.\name`, `name.cmd`…). */
function fixtureScriptNames(): { posix: string[]; ps: string[]; batch: string[] } {
  const posix = new Set<string>();
  const ps = new Set<string>();
  const batch = new Set<string>();
  for (const f of Object.values(FIXTURES)) {
    if (!f.id.startsWith('shell-')) continue;
    for (const key of Object.keys(f.entries)) {
      const name = key.split('/').pop() ?? '';
      const mode = f.meta?.[key]?.mode;
      if (/\.sh$/.test(name) || (mode !== undefined && (mode & 0o111) !== 0)) posix.add(name);
      else if (/\.ps1$/i.test(name)) ps.add(name);
      else if (/\.(cmd|bat)$/i.test(name)) batch.add(name);
    }
  }
  return { posix: [...posix], ps: [...ps], batch: [...batch] };
}

export const POSIX_SCRIPTS = ['deploy.sh', 'backup.sh', 'greet.sh', 'check.sh', 'count.sh', 'check-config.sh', 'rotate.sh', 'tidy.sh', 'publish.sh', 'publish-strict.sh', 'hello', 'setup.sh', 'report.sh', 'build.sh', 'show-args.sh', 'list-logs.sh', 'needs-config.sh', 'fail.sh'] as const;
export const PS_SCRIPTS = ['report.ps1', 'deploy.ps1', 'greet.ps1', 'check.ps1', 'count.ps1', 'rotate.ps1', 'publish.ps1', 'publish-strict.ps1', 'tidy.ps1', 'show-args.ps1', 'list-logs.ps1', 'needs-config.ps1', 'backup.ps1', 'setup.ps1'] as const;
export const BATCH_SCRIPTS = ['build.cmd', 'deploy.cmd', 'greet.cmd', 'check.cmd', 'count.cmd', 'rotate.cmd', 'publish.cmd', 'publish-strict.cmd', 'tidy.cmd', 'show-args.cmd', 'list-logs.cmd', 'needs-config.cmd', 'backup.bat', 'setup.cmd', 'hello.cmd'] as const;

class ScriptStop {
  constructor(readonly status: number) {}
}

/** `set -e` at the prompt: a command failed, so the interactive shell itself exits. */
class ErrexitStop extends ScriptStop {}

/**
 * A program that keeps running (sleep 120, a server) holds the script at that line: the rest of the
 * file would run only after it ends, and simulated time does not pass. The script stops here and the
 * command that started the script turns the program into the foreground process or the background job.
 */
function stopIfHeld(run: Run): void {
  if (run.scriptDepth > 0 && run.longRunning !== null) throw new ScriptStop(0);
}

/** Text written to the terminal since an event index (stdout and stderr). */
function newEvents(run: Run, from: number): TerminalEvent[] {
  return run.events.slice(from);
}

/** Run `line` with stdout captured; returns the captured text. */
function capture(run: Run, line: string): string {
  const saved = run.stdout;
  const sink = run.newBuffer();
  run.stdout = sink;
  try {
    run.execute(line);
  } finally {
    run.stdout = saved;
  }
  return sink.kind === 'buffer' ? (run.buffers[sink.id] ?? '') : '';
}

/** Split on a separator character at the top level (outside quotes, parentheses and braces). */
function splitTop(text: string, isSep: (text: string, i: number) => number, quotes: { single: boolean; escape: string }): string[] {
  const out: string[] = [];
  let cur = '';
  let q: string | null = null;
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] ?? '';
    if (q === null && c === quotes.escape && i + 1 < text.length) {
      cur += c + (text[i + 1] ?? '');
      i += 1;
      continue;
    }
    if (q !== null) {
      cur += c;
      if (c === q) q = null;
      continue;
    }
    if (c === '"' || (c === "'" && quotes.single)) {
      q = c;
      cur += c;
      continue;
    }
    if (c === '(' || c === '{') depth += 1;
    if (c === ')' || c === '}') depth -= 1;
    const len = depth === 0 ? isSep(text, i) : 0;
    if (len > 0) {
      out.push(cur);
      cur = '';
      i += len - 1;
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out;
}

/** Split `a && b || c` into pieces with the operator that precedes each. */
function splitChain(text: string, quotes: { single: boolean; escape: string }, singleAmp: boolean): { op: '&&' | '||' | '&' | null; text: string }[] {
  const ops: ('&&' | '||' | '&')[] = [];
  const parts = splitTop(
    text,
    (t, i) => {
      const two = t.slice(i, i + 2);
      if (two === '&&' || two === '||') {
        ops.push(two);
        return 2;
      }
      if (singleAmp && t[i] === '&' && t[i - 1] !== '>' && t[i + 1] !== '>') {
        ops.push('&');
        return 1;
      }
      return 0;
    },
    quotes,
  );
  return parts.map((p, i) => ({ op: i === 0 ? null : (ops[i - 1] ?? null), text: p.trim() }));
}

// ═════════════════════════════ POSIX ═════════════════════════════

type PNode =
  | { readonly k: 'cmd'; readonly text: string; readonly line: number }
  | { readonly k: 'if'; readonly branches: readonly { cond: PNode[]; body: PNode[] }[]; readonly otherwise: PNode[] | null; readonly line: number }
  | { readonly k: 'for'; readonly v: string; readonly words: string; readonly body: PNode[]; readonly line: number }
  | { readonly k: 'while'; readonly until: boolean; readonly cond: PNode[]; readonly body: PNode[]; readonly line: number }
  | { readonly k: 'bad'; readonly what: string; readonly line: number };

interface Seg {
  readonly text: string;
  readonly line: number;
}

const POSIX_QUOTES = { single: true, escape: '\\' };

function stripComment(line: string): string {
  let q: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (q === null && c === '\\') {
      i += 1;
      continue;
    }
    if (q !== null) {
      if (c === q) q = null;
      continue;
    }
    if (c === '"' || c === "'") q = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1] ?? ''))) return line.slice(0, i);
  }
  return line;
}


function posixSegments(source: string): Seg[] {
  const segs: Seg[] = [];
  source.split('\n').forEach((raw, idx) => {
    if (idx === 0 && raw.startsWith('#!')) return;
    const line = stripComment(raw.replace(/\r$/, ''));
    for (const piece of splitTop(line, (t, i) => (t[i] === ';' && t[i + 1] !== ';' ? 1 : 0), POSIX_QUOTES)) {
      let text = piece.trim();
      // A keyword may share the segment with a command (`then echo hi`, `do gzip "$f"`).
      while (text !== '') {
        const m = /^(then|do|else)\s+(.*)$/.exec(text);
        if (m) {
          segs.push({ text: m[1] ?? '', line: idx + 1 });
          text = (m[2] ?? '').trim();
          continue;
        }
        segs.push({ text, line: idx + 1 });
        break;
      }
    }
  });
  return segs;
}

function firstWord(text: string): string {
  return /^\S+/.exec(text)?.[0] ?? '';
}

function parsePosix(segs: readonly Seg[]): PNode[] {
  let i = 0;
  const block = (stops: readonly string[]): PNode[] => {
    const out: PNode[] = [];
    while (i < segs.length) {
      const s = segs[i]!;
      const w = firstWord(s.text);
      if (stops.includes(w)) return out;
      if (w === 'if') {
        out.push(parseIf());
        continue;
      }
      if (w === 'for') {
        out.push(parseFor());
        continue;
      }
      if (w === 'while' || w === 'until') {
        out.push(parseWhile(w === 'until'));
        continue;
      }
      if (['case', 'select', 'function'].includes(w) || /^\w+\s*\(\)/.test(s.text)) {
        out.push({ k: 'bad', what: w === 'function' || /\(\)/.test(s.text) ? 'functions' : `${w} loops`, line: s.line });
        i = segs.length;
        return out;
      }
      if (['then', 'do', 'else', 'elif', 'fi', 'done', 'esac'].includes(w)) {
        out.push({ k: 'bad', what: `a stray '${w}'`, line: s.line });
        i = segs.length;
        return out;
      }
      out.push({ k: 'cmd', text: s.text, line: s.line });
      i += 1;
    }
    return out;
  };
  const parseIf = (): PNode => {
    const start = segs[i]!;
    const branches: { cond: PNode[]; body: PNode[] }[] = [];
    let otherwise: PNode[] | null = null;
    let condText = start.text.replace(/^if\s*/, '');
    i += 1;
    for (;;) {
      const cond: PNode[] = condText ? [{ k: 'cmd', text: condText, line: start.line }] : [];
      cond.push(...block(['then']));
      if (segs[i]?.text !== 'then') return { k: 'bad', what: "an if without 'then'", line: start.line };
      i += 1;
      const body = block(['elif', 'else', 'fi']);
      branches.push({ cond, body });
      const w = firstWord(segs[i]?.text ?? '');
      if (w === 'elif') {
        condText = (segs[i]?.text ?? '').replace(/^elif\s*/, '');
        i += 1;
        continue;
      }
      if (w === 'else') {
        i += 1;
        otherwise = block(['fi']);
      }
      if (firstWord(segs[i]?.text ?? '') !== 'fi') return { k: 'bad', what: "an if without 'fi'", line: start.line };
      i += 1;
      return { k: 'if', branches, otherwise, line: start.line };
    }
  };
  const parseFor = (): PNode => {
    const start = segs[i]!;
    const m = /^for\s+([A-Za-z_]\w*)(?:\s+in\s+(.*))?$/.exec(start.text);
    i += 1;
    if (!m) return { k: 'bad', what: 'this form of for (C-style loops)', line: start.line };
    if (segs[i]?.text !== 'do') return { k: 'bad', what: "a for without 'do'", line: start.line };
    i += 1;
    const body = block(['done']);
    if (firstWord(segs[i]?.text ?? '') !== 'done') return { k: 'bad', what: "a for without 'done'", line: start.line };
    if (segs[i]?.text !== 'done') return { k: 'bad', what: 'redirections and pipes after done', line: start.line };
    i += 1;
    return { k: 'for', v: m[1] ?? 'x', words: m[2] ?? '"$@"', body, line: start.line };
  };
  const parseWhile = (until: boolean): PNode => {
    const start = segs[i]!;
    const condText = start.text.replace(/^(while|until)\s*/, '');
    i += 1;
    const cond: PNode[] = condText ? [{ k: 'cmd', text: condText, line: start.line }] : [];
    cond.push(...block(['do']));
    if (segs[i]?.text !== 'do') return { k: 'bad', what: `a ${until ? 'until' : 'while'} without 'do'`, line: start.line };
    i += 1;
    const body = block(['done']);
    if (firstWord(segs[i]?.text ?? '') !== 'done') return { k: 'bad', what: `a ${until ? 'until' : 'while'} without 'done'`, line: start.line };
    if (segs[i]?.text !== 'done') return { k: 'bad', what: 'redirections and pipes after done', line: start.line };
    i += 1;
    return { k: 'while', until, cond, body, line: start.line };
  };
  return block([]);
}

interface PosixScript {
  readonly display: string;
  args: string[];
  errexit: boolean;
  nounset: boolean;
  pipefail: boolean;
  readonly bashStyle: boolean;
  /** Typed at the prompt: errors keep the shell's own prefix, there is no script line number. */
  readonly interactive?: boolean;
}

function sq(v: string): string {
  return `'${v.replace(/'/g, "'\\''")}'`;
}

function escUnquoted(v: string): string {
  return v.replace(/[;&|<>()$`"'\\]/g, (c) => `\\${c}`);
}

function escDq(v: string): string {
  return v.replace(/[\\"$`]/g, (c) => `\\${c}`);
}

/** Substitute positional parameters (and ${NAME:-default}); undefined + name when -u finds an unset one. */
function substPosix(run: Run, text: string, ctx: PosixScript): { text: string } | { unbound: string } {
  const fields = ctx.args.map(sq).join(' ');
  const t = text.replace(/"\$(?:@|\{@\})"/g, () => fields);
  let out = '';
  let q: string | null = null;
  for (let i = 0; i < t.length; i += 1) {
    const c = t[i] ?? '';
    if (q === "'") {
      out += c;
      if (c === "'") q = null;
      continue;
    }
    if (c === '\\' && i + 1 < t.length) {
      out += c + (t[i + 1] ?? '');
      i += 1;
      continue;
    }
    if (c === "'" && q === null) {
      q = "'";
      out += c;
      continue;
    }
    if (c === '"') {
      q = q === '"' ? null : '"';
      out += c;
      continue;
    }
    if (c !== '$') {
      out += c;
      continue;
    }
    const rest = t.slice(i + 1);
    const inDq = q === '"';
    const put = (v: string) => (inDq ? escDq(v) : escUnquoted(v));
    let m: RegExpExecArray | null;
    if ((m = /^\{(\d+|[A-Za-z_]\w*)(:?[-=?+])([^}]*)\}/.exec(rest))) {
      const name = m[1] ?? '';
      const isPos = /^\d+$/.test(name);
      const value = isPos ? (name === '0' ? ctx.display : ctx.args[Number(name) - 1]) : run.getVar(name);
      const op = m[2] ?? '';
      const empty = value === undefined || (op.startsWith(':') && value === '');
      let v: string;
      if (op.endsWith('-') || op.endsWith('=')) v = empty ? (m[3] ?? '') : (value ?? '');
      else if (op.endsWith('+')) v = empty ? '' : (m[3] ?? '');
      else {
        if (empty) return { unbound: `${name}: ${m[3] || 'parameter null or not set'}` };
        v = value ?? '';
      }
      out += put(v);
      i += m[0].length;
      continue;
    }
    if ((m = /^(?:\{(\d+)\}|(\d))/.exec(rest))) {
      const n = Number(m[1] ?? m[2]);
      if (n === 0) out += put(ctx.display);
      else {
        const v = ctx.args[n - 1];
        if (v === undefined && ctx.nounset) return { unbound: `$${n}` };
        out += put(v ?? '');
      }
      i += m[0].length;
      continue;
    }
    if (rest.startsWith('#')) {
      out += String(ctx.args.length);
      i += 1;
      continue;
    }
    if (rest.startsWith('@') || rest.startsWith('*') || rest.startsWith('{@}') || rest.startsWith('{*}')) {
      out += inDq ? escDq(ctx.args.join(' ')) : ctx.args.map(escUnquoted).join(' ');
      i += rest.startsWith('{') ? 3 : 1;
      continue;
    }
    if (ctx.nounset && (m = /^(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/.exec(rest))) {
      const name = m[1] ?? m[2] ?? '';
      if (run.getVar(name) === undefined) return { unbound: name };
    }
    out += c;
  }
  return { text: out };
}

/** Rewrite the shell's own error prefix (`bash: `) the way a script reports it (`./x.sh: line 3: `). */
function rewritePrefixes(run: Run, from: number, display: string, line: number): void {
  for (let i = from; i < run.events.length; i += 1) {
    const e = run.events[i];
    if (e?.type !== 'output' || e.stream !== 'stderr') continue;
    let text = e.text;
    const cnf = /^zsh: command not found: (.*)\n?$/.exec(text);
    if (cnf) text = `${display}: line ${line}: ${cnf[1] ?? ''}: command not found\n`;
    else text = text.replace(/^(bash|zsh): /, `${display}: line ${line}: `);
    if (text !== e.text) run.events[i] = { ...e, text };
  }
}

function lineStatusWithPipefail(run: Run, from: number, status: number): number {
  const commands = run.events.slice(from).filter((e): e is Extract<TerminalEvent, { type: 'command' }> => e.type === 'command');
  const failing = commands.filter((c) => c.status !== 0);
  return failing.length > 0 ? (failing[failing.length - 1]?.status ?? status) : status;
}

/** Run one simple statement (a chain of commands). Returns its status. */
function posixStatement(run: Run, node: Extract<PNode, { k: 'cmd' }>, ctx: PosixScript, inCondition: boolean): number {
  const pieces = splitChain(node.text, POSIX_QUOTES, false);
  let status = run.status;
  let lastRan = false;
  for (const [index, piece] of pieces.entries()) {
    const run_ = piece.op === null || (piece.op === '&&' ? status === 0 : status !== 0);
    lastRan = run_;
    if (!run_) continue;
    const sub = substPosix(run, piece.text, ctx);
    if ('unbound' in sub) {
      const name = sub.unbound.replace(/^\$/, '');
      if (ctx.interactive) run.err(run.dialect === 'bash' ? `bash: ${name}: unbound variable\n` : `zsh: ${name}: parameter not set\n`);
      else run.err(ctx.bashStyle ? `${ctx.display}: line ${node.line}: ${sub.unbound}: unbound variable\n` : `${ctx.display}:${node.line}: ${name}: parameter not set\n`);
      run.error('usage', `${ctx.display}: unbound variable ${sub.unbound}`);
      // An interactive shell does not exit on an expansion error (even with -e): the line stops, status 1.
      throw new ScriptStop(1);
    }
    const text = sub.text.replace(/^\[\[\s+(.*)\s+\]\]$/, '[ $1 ]');
    const word = firstWord(text);
    if (word === 'exit') {
      const code = Number(text.split(/\s+/)[1] ?? run.status);
      throw new ScriptStop(Number.isFinite(code) ? code & 255 : 2);
    }
    if (word === 'return') throw new ScriptStop(Number(text.split(/\s+/)[1] ?? run.status) || 0);
    if (word === 'set' && /^set\s+[-+]/.test(text) && !ctx.interactive) {
      posixSetOptions(text, ctx);
      status = 0;
      run.status = 0;
      continue;
    }
    if (word === 'shift') {
      const n = Number(text.split(/\s+/)[1] ?? '1');
      ctx.args = ctx.args.slice(Number.isFinite(n) ? n : 1);
      status = 0;
      continue;
    }
    const from = run.events.length;
    run.execute(text);
    if (!ctx.interactive) rewritePrefixes(run, from, ctx.display, node.line);
    stopIfHeld(run);
    status = ctx.pipefail ? lineStatusWithPipefail(run, from, run.status) : run.status;
    run.status = status;
    run.previousStatus = status;
    if (ctx.interactive && word === 'set') {
      // set -e/-u/-o pipefail typed in this line takes effect for the rest of it.
      const o = run.env.options ?? {};
      ctx.errexit = o.errexit ?? false;
      ctx.nounset = o.nounset ?? false;
      ctx.pipefail = o.pipefail ?? false;
    }
    if (index === pieces.length - 1) break;
  }
  if (!inCondition && ctx.errexit && status !== 0 && lastRan) throw ctx.interactive ? new ErrexitStop(status) : new ScriptStop(status);
  return status;
}

function posixSetOptions(text: string, ctx: PosixScript): void {
  const words = text.split(/\s+/).slice(1);
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i] ?? '';
    const on = w.startsWith('-');
    if (w === '-o' || w === '+o') {
      const opt = words[(i += 1)];
      if (opt === 'pipefail') ctx.pipefail = on;
      if (opt === 'errexit') ctx.errexit = on;
      if (opt === 'nounset') ctx.nounset = on;
      continue;
    }
    for (const ch of w.slice(1)) {
      if (ch === 'e') ctx.errexit = on;
      if (ch === 'u') ctx.nounset = on;
      if (ch === 'o') {
        const opt = words[(i += 1)];
        if (opt === 'pipefail') ctx.pipefail = on;
      }
    }
  }
}

function posixExpandWords(run: Run, text: string): string[] {
  const tk = tokenize(text, run.dialect === 'zsh' ? ZSH_LEX : BASH_LEX);
  if (tk.kind !== 'tokens') return [];
  const words = tk.tokens.filter((t): t is WordToken => t.kind === 'word');
  const r = expandWords(words, { dialect: run.dialect, vfs: run.vfs, cwd: run.cwd, getVar: (n) => run.getVar(n) });
  if (!r.ok) {
    run.err(`${r.message}\n`);
    return [];
  }
  return r.words.map((w) => w.value);
}

function posixBlock(run: Run, nodes: readonly PNode[], ctx: PosixScript, inCondition = false): number {
  let status = 0;
  for (const n of nodes) {
    if (n.k === 'bad') {
      run.unsupported(
        ctx.interactive
          ? `${n.what[0]?.toUpperCase() ?? ''}${n.what.slice(1)} typed at the prompt ${n.what.startsWith('a ') ? 'is' : 'are'} not simulated; if/elif/else, for … in … do, while/until … do … done and the commands of the lesson are.`
          : `${ctx.display}, line ${n.line}: ${n.what} are not simulated by the script runner; if/elif/else, for … in … do, while/until and the commands of the lesson are.`,
      );
      throw new ScriptStop(2);
    }
    if (n.k === 'while') {
      status = 0;
      let rounds = 0;
      for (;;) {
        const ok = posixBlock(run, n.cond, ctx, true) === 0;
        if (ok === n.until) break;
        rounds += 1;
        if (rounds > LOOP_LIMIT) {
          run.unsupported(`The loop was stopped after ${LOOP_LIMIT} rounds: a loop that does not end is not simulated (press Ctrl+C in a real shell).`);
          throw new ScriptStop(130);
        }
        const before = run.events.length;
        status = posixBlock(run, n.body, ctx, inCondition);
        // A step the simulator cannot run would leave the condition unchanged: stop at once.
        if (run.events.slice(before).some((e) => e.type === 'unsupported')) throw new ScriptStop(2);
      }
      run.status = status;
      continue;
    }
    if (n.k === 'cmd') status = posixStatement(run, n, ctx, inCondition);
    else if (n.k === 'if') {
      let done = false;
      status = 0;
      for (const b of n.branches) {
        if (posixBlock(run, b.cond, ctx, true) === 0) {
          status = posixBlock(run, b.body, ctx, inCondition);
          done = true;
          break;
        }
      }
      if (!done && n.otherwise) status = posixBlock(run, n.otherwise, ctx, inCondition);
      else if (!done) status = 0;
    } else {
      const sub = substPosix(run, n.words, ctx);
      if ('unbound' in sub) {
        run.err(`${ctx.display}: line ${n.line}: ${sub.unbound}: unbound variable\n`);
        throw new ScriptStop(1);
      }
      const items = posixExpandWords(run, sub.text);
      status = 0;
      for (const item of items) {
        run.setVar(n.v, item);
        status = posixBlock(run, n.body, ctx, inCondition);
      }
    }
    run.status = status;
  }
  return status;
}

const LOOP_LIMIT = 100;

/** Keywords that start a compound command typed at the prompt. */
export const POSIX_COMPOUND = /(^|;\s*)(for|if|while|until)(\s|$)/;

/** `for … do … done`, `if … fi`, `while … done` typed at the prompt: run in the current shell. */
export function runPosixAtPrompt(run: Run, line: string): void {
  const o = run.env.options ?? {};
  const ctx: PosixScript = { display: run.dialect, args: [], errexit: o.errexit ?? false, nounset: o.nounset ?? false, pipefail: o.pipefail ?? false, bashStyle: run.dialect === 'bash', interactive: true };
  let status = 0;
  const wasIn = run.inOptionLine;
  run.inOptionLine = true;
  try {
    status = posixBlock(run, parsePosix(posixSegments(line)), ctx);
  } catch (e) {
    if (!(e instanceof ScriptStop)) throw e;
    status = e.status;
    if (e instanceof ErrexitStop) {
      run.inOptionLine = wasIn;
      // set -e: the interactive shell exits when a command fails, which closes the terminal.
      exitShell(run, status);
      return;
    }
  } finally {
    run.inOptionLine = wasIn;
  }
  run.status = status;
}

/** A plain line typed while set -e, -u or -o pipefail is on goes through the same runner as scripts. */
export function promptOptionsActive(run: Run): boolean {
  const o = run.env.options;
  return !run.inOptionLine && run.scriptDepth === 0 && !!o && (o.errexit === true || o.nounset === true || o.pipefail === true);
}

/** Run a POSIX script file. `sourced`: in the current shell (no child process). */
export function runPosixScript(run: Run, abs: string, display: string, args: readonly string[], opts: { sourced: boolean; errexit?: boolean; nounset?: boolean }): number {
  run.scriptDepth += 1;
  try {
    return runPosixScriptBody(run, abs, display, args, opts);
  } finally {
    run.scriptDepth -= 1;
  }
}

function runPosixScriptBody(run: Run, abs: string, display: string, args: readonly string[], opts: { sourced: boolean; errexit?: boolean; nounset?: boolean }): number {
  const node = lookup(run.vfs, abs)?.node;
  if (node?.kind !== 'file') return 1;
  const shebang = /^#!\s*(\S+)(?:\s+(\S+))?/.exec(node.content);
  const interp = shebang ? (baseName(shebang[1] ?? '', 'posix') === 'env' ? (shebang[2] ?? '') : baseName(shebang[1] ?? '', 'posix')) : run.dialect;
  if (shebang && !opts.sourced && !['bash', 'sh', 'zsh', 'dash'].includes(interp)) {
    run.unsupported(`${display} starts with #!${shebang[1] ?? ''}${shebang[2] ? ` ${shebang[2]}` : ''}: only shell scripts (bash, sh, zsh) are run by the simulator.`);
    return 126;
  }
  const ctx: PosixScript = { display, args: [...args], errexit: opts.errexit ?? false, nounset: opts.nounset ?? false, pipefail: false, bashStyle: opts.sourced ? run.dialect === 'bash' : interp !== 'zsh' };
  const savedCwd = run.cwd;
  const savedPrev = run.prevCwd;
  const savedEnv = run.env;
  let status = 0;
  try {
    status = posixBlock(run, parsePosix(posixSegments(node.content)), ctx);
  } catch (e) {
    if (!(e instanceof ScriptStop)) throw e;
    status = e.status;
  }
  if (!opts.sourced) {
    run.cwd = savedCwd;
    run.prevCwd = savedPrev;
    run.setEnv({ ...savedEnv, lastExitCode: run.env.lastExitCode });
  }
  run.status = status;
  return status;
}

function posixScriptCommand(name: string): CommandDef {
  return def(name, 'external', (args, run, invokedAs) => {
    const zsh = run.dialect === 'zsh';
    const abs = run.resolve(invokedAs);
    const found = abs === undefined ? undefined : lookup(run.vfs, abs);
    if (!found) {
      run.err(zsh ? `zsh: no such file or directory: ${invokedAs}\n` : `bash: ${invokedAs}: No such file or directory\n`);
      run.error('no-such-path', `${invokedAs}: no such file`);
      run.status = 127;
      return;
    }
    if (found.node.kind === 'dir') {
      run.err(zsh ? `zsh: permission denied: ${invokedAs}\n` : `bash: ${invokedAs}: Is a directory\n`);
      run.error('permission-denied', `${invokedAs}: is a directory`);
      run.status = 126;
      return;
    }
    if (!isExecutable(found.node)) {
      run.err(zsh ? `zsh: permission denied: ${invokedAs}\n` : `bash: ${invokedAs}: Permission denied\n`);
      run.error('permission-denied', `${invokedAs}: not executable`);
      run.status = 126;
      return;
    }
    runPosixScript(run, found.physicalPath, invokedAs, args.map((a) => a.value), { sourced: false });
  }, ['scripts use only the constructs listed in the family notes; others stop with a notice']);
}

function shellInterpreter(shell: 'bash' | 'sh' | 'zsh'): CommandDef {
  return def(shell, 'external', (args, run) => {
    let i = 0;
    const opts: string[] = [];
    while (i < args.length && !args[i]!.quoted && /^[-+][a-zA-Z]+$/.test(args[i]!.value) && args[i]!.value !== '-c') opts.push(args[(i += 1) - 1]!.value);
    const first = args[i];
    if (!first) {
      run.unsupported(`A nested interactive ${shell} is not simulated. To reload your startup file use source, or replace this shell with exec ${shell}.`);
      return;
    }
    if (!first.quoted && first.value === '-c') {
      const code = args[i + 1]?.value ?? '';
      const savedCwd = run.cwd;
      const savedEnv = run.env;
      run.execute(code);
      run.cwd = savedCwd;
      run.setEnv(savedEnv);
      return;
    }
    if (opts.some((o) => /x/.test(o))) {
      run.unsupported(`${shell} -x (tracing each command) is not simulated.`);
      return;
    }
    const abs = run.resolve(first);
    const found = abs === undefined ? undefined : lookup(run.vfs, abs);
    if (!found || found.node.kind !== 'file') {
      const msg = found ? 'Is a directory' : 'No such file or directory';
      run.err(shell === 'zsh' ? `zsh: can't open input file: ${first.value}\n` : `${shell}: ${first.value}: ${msg}\n`);
      run.error('no-such-path', `${shell}: ${first.value}: not found`);
      run.status = 127;
      return;
    }
    const flags = opts.join('');
    runPosixScript(run, found.physicalPath, first.value, args.slice(i + 1).map((a) => a.value), { sourced: false, errexit: /^-\w*e/.test(flags), nounset: /^-\w*u/.test(flags) });
  }, ['nested interactive shells', '-x tracing', 'options other than -e and -u']);
}

function sourceCommand(name: 'source' | '.'): CommandDef {
  return def(name, 'builtin', (args, run) => {
    const zsh = run.dialect === 'zsh';
    const first = args[0];
    if (!first) {
      run.err(zsh ? `zsh: not enough arguments: ${name}\n` : `bash: ${name}: filename argument required\n${name}: usage: ${name} filename [arguments]\n`);
      run.status = 2;
      return;
    }
    const abs = run.resolve(first);
    const found = abs === undefined ? undefined : lookup(run.vfs, abs);
    if (!found || found.node.kind !== 'file') {
      run.err(zsh ? `${name}: no such file or directory: ${first.value}\n` : `bash: ${first.value}: No such file or directory\n`);
      run.error('no-such-path', `${name}: ${first.value}: not found`);
      run.status = 1;
      return;
    }
    runPosixScript(run, found.physicalPath, first.value, args.slice(1).map((a) => a.value), { sourced: true });
  }, ['startup files are read line by line with the script runner (same limits)']);
}

function execCommand(): CommandDef {
  return def('exec', 'builtin', (args, run) => {
    const words = args.map((a) => a.value).filter((w) => w !== '-l' && w !== '--login');
    const target = words[0];
    if (words.length === 1 && (target === run.dialect || target === `/bin/${run.dialect}` || target === `$SHELL`)) {
      freshSession(run, (rc) => runPosixScript(run, rc, rc, [], { sourced: true }));
      run.note(`exec ${target} replaced the shell with a fresh one: shell variables and aliases typed earlier are gone, and the startup file was read again.`);
      return;
    }
    run.unsupported(target === undefined ? 'exec without a command (redirecting the shell itself) is not simulated.' : `exec ${target}: only exec ${run.dialect} (a fresh shell that rereads its startup file) is simulated.`);
  }, ['exec with a program other than the current shell', 'exec redirections']);
}

// ───────────── test / [ ─────────────

function testCommand(name: 'test' | '['): CommandDef {
  return def(name, 'builtin', (args, run) => {
    const zsh = run.dialect === 'zsh';
    let words = args.map((a) => a.value);
    if (name === '[') {
      if (words[words.length - 1] !== ']') {
        run.err(zsh ? "zsh: ']' expected\n" : "bash: [: missing `]'\n");
        run.error('usage', '[: missing ]');
        run.status = 2;
        return;
      }
      words = words.slice(0, -1);
    }
    const r = evalTest(run, words);
    if (typeof r === 'string') {
      run.err(zsh ? `${name === '[' ? '[' : 'test'}: ${r}\n` : `bash: ${name}: ${r}\n`);
      run.error('usage', `${name}: ${r}`);
      run.status = 2;
      return;
    }
    run.status = r ? 0 : 1;
  }, ['-nt/-ot file comparisons, -o/-a with parentheses']);
}

function evalTest(run: Run, w: readonly string[]): boolean | string {
  if (w.length === 0) return false;
  const orAt = w.indexOf('-o');
  if (orAt > 0) {
    const l = evalTest(run, w.slice(0, orAt));
    const r = evalTest(run, w.slice(orAt + 1));
    return typeof l === 'string' ? l : typeof r === 'string' ? r : l || r;
  }
  const andAt = w.indexOf('-a', 1);
  if (andAt > 0 && w.length > 3) {
    const l = evalTest(run, w.slice(0, andAt));
    const r = evalTest(run, w.slice(andAt + 1));
    return typeof l === 'string' ? l : typeof r === 'string' ? r : l && r;
  }
  if (w[0] === '!') {
    const r = evalTest(run, w.slice(1));
    return typeof r === 'string' ? r : !r;
  }
  if (w.length === 1) return (w[0] ?? '') !== '';
  if (w.length === 2) {
    const [op = '', operand = ''] = w;
    if (op === '-z') return operand === '';
    if (op === '-n') return operand !== '';
    const abs = run.resolve(operand);
    const raw = abs === undefined ? undefined : lookupNoFollow(run.vfs, abs);
    const node: VfsNode | undefined = abs === undefined ? undefined : lookup(run.vfs, abs)?.node;
    switch (op) {
      case '-e':
        return node !== undefined;
      case '-f':
        return node?.kind === 'file';
      case '-d':
        return node?.kind === 'dir';
      case '-s':
        return node?.kind === 'file' && node.content !== '';
      case '-x':
        return node !== undefined && (node.kind === 'dir' || isExecutable(node));
      case '-r':
      case '-w':
        return node !== undefined;
      case '-L':
      case '-h':
        return raw?.node.kind === 'link';
      default:
        return `${op}: unary operator expected`;
    }
  }
  if (w.length === 3) {
    const [a = '', op = '', b = ''] = w;
    if (op === '=' || op === '==') return a === b;
    if (op === '!=') return a !== b;
    const nums = ['-eq', '-ne', '-lt', '-le', '-gt', '-ge'];
    if (nums.includes(op)) {
      if (!/^-?\d+$/.test(a)) return `${a}: integer expression expected`;
      if (!/^-?\d+$/.test(b)) return `${b}: integer expression expected`;
      const x = Number(a);
      const y = Number(b);
      return op === '-eq' ? x === y : op === '-ne' ? x !== y : op === '-lt' ? x < y : op === '-le' ? x <= y : op === '-gt' ? x > y : x >= y;
    }
    return `${op}: binary operator expected`;
  }
  return 'too many arguments';
}

// ═════════════════════════════ PowerShell ═════════════════════════════

const PS_QUOTES = { single: true, escape: '`' };

interface PsStmt {
  readonly text: string;
  readonly line: number;
}

/** Split a script into top-level statements (newlines and `;` outside quotes, parentheses and braces). */
function psStatements(source: string, firstLine = 1): PsStmt[] {
  const out: PsStmt[] = [];
  let cur = '';
  let curLine = firstLine;
  let line = firstLine;
  let q: string | null = null;
  let depth = 0;
  const text = source.replace(/<#[\s\S]*?#>/g, (m) => '\n'.repeat((m.match(/\n/g) ?? []).length)).replace(/\r/g, '');
  const flush = () => {
    if (cur.trim() !== '') out.push({ text: cur.trim(), line: curLine });
    cur = '';
  };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] ?? '';
    if (q !== null) {
      cur += c;
      if (c === '\n') line += 1;
      if (c === '`' && q === '"') {
        cur += text[i + 1] ?? '';
        i += 1;
      } else if (c === q) {
        if (text[i + 1] === q) {
          cur += q;
          i += 1;
        } else q = null;
      }
      continue;
    }
    if (c === '#' && (cur === '' || /\s/.test(cur[cur.length - 1] ?? ' '))) {
      while (i < text.length && text[i] !== '\n') i += 1;
      i -= 1;
      continue;
    }
    if (c === '`' && text[i + 1] === '\n') {
      cur += ' ';
      i += 1;
      line += 1;
      continue;
    }
    if (c === "'" || c === '"') {
      q = c;
      cur += c;
      continue;
    }
    if (c === '(' || c === '{') depth += 1;
    if (c === ')' || c === '}') depth -= 1;
    if (depth === 0 && (c === '\n' || c === ';')) {
      // A line that ends with a pipe or an operator continues on the next one.
      if (c === '\n' && /\|\s*$/.test(cur)) {
        cur += ' ';
        line += 1;
        continue;
      }
      flush();
      if (c === '\n') line += 1;
      curLine = line;
      continue;
    }
    if (c === '\n') line += 1;
    if (cur.trim() === '') curLine = line;
    cur += c;
  }
  flush();
  return out;
}

/** Read a balanced `(…)` or `{…}` group starting at `text[start]`. */
function balanced(text: string, start: number): { inner: string; end: number } | null {
  const open = text[start];
  const close = open === '(' ? ')' : open === '{' ? '}' : null;
  if (!close) return null;
  let depth = 0;
  let q: string | null = null;
  for (let i = start; i < text.length; i += 1) {
    const c = text[i];
    if (q !== null) {
      if (c === q) q = null;
      continue;
    }
    if (c === "'" || c === '"') q = c;
    else if (c === open) depth += 1;
    else if (c === close) {
      depth -= 1;
      if (depth === 0) return { inner: text.slice(start + 1, i), end: i + 1 };
    }
  }
  return null;
}

interface PsParam {
  readonly name: string;
  readonly type: string;
  readonly mandatory: boolean;
  readonly def: string | undefined;
}

function parseParams(inner: string): PsParam[] {
  return splitTop(inner, (t, i) => (t[i] === ',' ? 1 : 0), PS_QUOTES)
    .map((p) => p.trim())
    .filter((p) => p !== '')
    .map((p) => {
      const mandatory = /\[Parameter\([^)]*Mandatory(\s*=\s*\$true)?[^)]*\)\]/i.test(p);
      const type = /\[(string|int|switch|bool|string\[\])\]/i.exec(p)?.[1]?.toLowerCase() ?? 'object';
      const m = /\$(\w+)\s*(?:=\s*(.+))?$/.exec(p);
      const raw = m?.[2]?.trim();
      const value = raw === undefined ? undefined : raw.replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1');
      return { name: m?.[1] ?? 'x', type, mandatory, def: value };
    });
}

interface PsCtx {
  readonly display: string;
  readonly path: string;
  readonly args: string[];
}

function psQuote(v: string): string {
  return `'${v.replace(/'/g, "''")}'`;
}

/** Replace `$args…` and loop-variable properties in a statement. */
function substPs(text: string, ctx: PsCtx, loop: Readonly<Record<string, Record<string, string>>>): string {
  let out = '';
  let q: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] ?? '';
    if (q === "'") {
      out += c;
      if (c === "'") q = null;
      continue;
    }
    if (c === "'" && q === null) {
      q = "'";
      out += c;
      continue;
    }
    if (c === '"') {
      q = q === '"' ? null : '"';
      out += c;
      continue;
    }
    const rest = text.slice(i);
    const inDq = q === '"';
    const put = (v: string) => (inDq ? v.replace(/[`"$]/g, (x) => `\`${x}`) : psQuote(v));
    let m: RegExpExecArray | null;
    if ((m = /^\$\(\$(\w+)\.(\w+)\)/.exec(rest)) && loop[(m[1] ?? '').toLowerCase()]) {
      out += put(loop[(m[1] ?? '').toLowerCase()]?.[(m[2] ?? '').toLowerCase()] ?? '');
      i += m[0].length - 1;
      continue;
    }
    if ((m = /^\$(\w+)(?:\.(\w+))?/.exec(rest)) && loop[(m[1] ?? '').toLowerCase()]) {
      const props = loop[(m[1] ?? '').toLowerCase()] ?? {};
      out += put(m[2] ? (props[m[2].toLowerCase()] ?? '') : (props['tostring'] ?? ''));
      i += m[0].length - 1;
      continue;
    }
    if ((m = /^\$\(\$args\[(\d+)\]\)|^\$args\[(\d+)\]/i.exec(rest))) {
      out += put(ctx.args[Number(m[1] ?? m[2])] ?? '');
      i += m[0].length - 1;
      continue;
    }
    if ((m = /^\$args\[(\d+)\]/i.exec(rest))) {
      out += put(ctx.args[Number(m[1])] ?? '');
      i += m[0].length - 1;
      continue;
    }
    if ((m = /^\$\(\$args\.Count\)|^\$args\.Count/i.exec(rest))) {
      out += String(ctx.args.length);
      i += m[0].length - 1;
      continue;
    }
    if (!inDq && /^@args\b/i.test(rest)) {
      out += ctx.args.map(psQuote).join(' ');
      i += 4;
      continue;
    }
    if (/^\$args\b/i.test(rest)) {
      out += inDq ? ctx.args.join(' ') : ctx.args.map(psQuote).join(' ');
      i += 4;
      continue;
    }
    if (/^\$PSScriptRoot\b/i.test(rest)) {
      out += put(parentPath(ctx.path, 'windows'));
      i += '$PSScriptRoot'.length - 1;
      continue;
    }
    out += c;
  }
  return out;
}

function psValue(run: Run, expr: string): string | number | boolean | null {
  const e = expr.trim();
  if (/^\$true$/i.test(e)) return true;
  if (/^\$false$/i.test(e)) return false;
  if (/^\$null$/i.test(e)) return null;
  if (/^-?\d+$/.test(e)) return Number(e);
  if (/^'.*'$/.test(e)) return e.slice(1, -1).replace(/''/g, "'");
  if (/^".*"$/.test(e)) return capture(run, `Write-Output ${e}`).replace(/\n$/, '');
  if (/^\$[\w:]+$/.test(e)) {
    const v = run.getVar(e.slice(1));
    return v === undefined ? null : /^-?\d+$/.test(v) ? Number(v) : v;
  }
  return capture(run, e.replace(/^\((.*)\)$/, '$1')).replace(/\n$/, '');
}

function truthy(v: string | number | boolean | null): boolean {
  if (v === null) return false;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  return v !== '' && v !== 'False';
}

function psCondition(run: Run, cond: string): boolean {
  const c = cond.trim();
  const orParts = splitTop(c, (t, i) => (/^-or\b/i.test(t.slice(i)) && /\s/.test(t[i - 1] ?? ' ') ? 3 : 0), PS_QUOTES);
  if (orParts.length > 1) return orParts.some((p) => psCondition(run, p));
  const andParts = splitTop(c, (t, i) => (/^-and\b/i.test(t.slice(i)) && /\s/.test(t[i - 1] ?? ' ') ? 4 : 0), PS_QUOTES);
  if (andParts.length > 1) return andParts.every((p) => psCondition(run, p));
  let m: RegExpExecArray | null;
  if ((m = /^(?:-not\s+|!\s*)(.*)$/i.exec(c))) return !psCondition(run, m[1] ?? '');
  if (/^\(.*\)$/.test(c) && balanced(c, 0)?.end === c.length) return psCondition(run, c.slice(1, -1));
  const cmp = splitTop(c, (t, i) => (/^-(c|i)?(eq|ne|gt|ge|lt|le|like|notlike)\b/i.test(t.slice(i)) && /\s/.test(t[i - 1] ?? ' ') ? (/^-\w+/.exec(t.slice(i))?.[0].length ?? 0) : 0), PS_QUOTES);
  if (cmp.length === 2) {
    const op = (/\s(-\w+)\s/.exec(c)?.[1] ?? '').toLowerCase().replace(/^-[ci]/, '-');
    const a = psValue(run, cmp[0] ?? '');
    const b = psValue(run, cmp[1] ?? '');
    const an = typeof a === 'number' ? a : Number(a);
    const bn = typeof b === 'number' ? b : Number(b);
    const numeric = typeof a === 'number' && !Number.isNaN(bn);
    const as = String(a ?? '').toLowerCase();
    const bs = String(b ?? '').toLowerCase();
    switch (op) {
      case '-eq':
        return numeric ? an === bn : a === null ? b === null || bs === '' : as === bs;
      case '-ne':
        return numeric ? an !== bn : as !== bs;
      case '-gt':
        return numeric ? an > bn : as > bs;
      case '-ge':
        return numeric ? an >= bn : as >= bs;
      case '-lt':
        return numeric ? an < bn : as < bs;
      case '-le':
        return numeric ? an <= bn : as <= bs;
      case '-like':
        return pwshWildcard(String(b ?? '')).test(String(a ?? ''));
      case '-notlike':
        return !pwshWildcard(String(b ?? '')).test(String(a ?? ''));
      default:
        return false;
    }
  }
  return truthy(psValue(run, c));
}

function psItemsOf(run: Run, expr: string): Record<string, string>[] {
  const e = expr.trim();
  if (/^(Get-ChildItem|gci|dir|ls)\b/i.test(e)) {
    const names = capture(run, `${e} -Name`).split('\n').filter((l) => l !== '');
    const base = listingBase(run, e);
    return names.map((rel) => {
      const full = joinPath(base, rel, 'windows');
      const name = baseName(full, 'windows');
      const dot = name.lastIndexOf('.');
      const node = lookup(run.vfs, full)?.node;
      return { tostring: full, fullname: full, name, basename: dot > 0 ? name.slice(0, dot) : name, extension: dot > 0 ? name.slice(dot) : '', length: node?.kind === 'file' ? String(node.content.length) : '' };
    });
  }
  const range = /^(\d+)\.\.(\d+)$/.exec(e);
  if (range) {
    const out: Record<string, string>[] = [];
    for (let n = Number(range[1]); n <= Number(range[2]); n += 1) out.push({ tostring: String(n) });
    return out;
  }
  return splitTop(e, (t, i) => (t[i] === ',' ? 1 : 0), PS_QUOTES).map((p) => ({ tostring: String(psValue(run, p) ?? '') }));
}

/** Folder whose children a Get-ChildItem expression lists (names from -Name are relative to it). */
function listingBase(run: Run, expr: string): string {
  const words = expr.trim().split(/\s+/).slice(1);
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i] ?? '';
    if (/^-(Path|LiteralPath)$/i.test(w)) return dirOf(run, words[i + 1] ?? '.');
    if (/^-(Filter|Include|Exclude|Depth|Attributes)$/i.test(w)) {
      i += 1;
      continue;
    }
    if (w.startsWith('-')) continue;
    return dirOf(run, w);
  }
  return run.cwd;
}

function dirOf(run: Run, text: string): string {
  const clean = text.replace(/^['"]|['"]$/g, '');
  const abs = run.resolve(clean) ?? run.cwd;
  return /[*?]/.test(baseName(abs, 'windows')) ? parentPath(abs, 'windows') : abs;
}

interface PsRunState {
  readonly ctx: PsCtx;
  loop: Record<string, Record<string, string>>;
}

function psBlock(run: Run, stmts: readonly PsStmt[], st: PsRunState): void {
  for (let i = 0; i < stmts.length; i += 1) {
    const s = stmts[i]!;
    const text = s.text;
    const kw = (/^[A-Za-z]+/.exec(text)?.[0] ?? '').toLowerCase();
    if (kw === 'if') {
      // Gather `elseif`/`else` parts that follow on their own lines.
      let whole = text;
      while (/^(elseif|else)\b/i.test(stmts[i + 1]?.text ?? '')) whole += ` ${stmts[(i += 1)]!.text}`;
      psIf(run, whole, s.line, st);
      continue;
    }
    if (kw === 'foreach') {
      const m = /^foreach\s*/i.exec(text);
      const head = balanced(text, m?.[0].length ?? 7);
      const body = head ? balanced(text, text.indexOf('{', head.end)) : null;
      const hm = head ? /^\s*\$(\w+)\s+in\s+([\s\S]+)$/i.exec(head.inner) : null;
      if (!head || !body || !hm) {
        psUnsupported(run, st, s.line, 'this form of foreach');
        return;
      }
      const items = psItemsOf(run, substPs(hm[2] ?? '', st.ctx, st.loop));
      for (const item of items) {
        st.loop = { ...st.loop, [(hm[1] ?? '').toLowerCase()]: item };
        psBlock(run, psStatements(body.inner, s.line), st);
      }
      continue;
    }
    if (['while', 'for', 'do', 'switch', 'function', 'filter', 'try', 'trap', 'class', 'begin', 'process', 'end', 'until'].includes(kw) && !/^\w+-/.test(text)) {
      psUnsupported(run, st, s.line, kw === 'function' ? 'functions' : `${kw} blocks`);
      return;
    }
    if (/^\[CmdletBinding\(.*\)\]$/i.test(text) || /^param\s*\(/i.test(text)) continue;
    const exit = /^exit(?:\s+(.+))?$/i.exec(text);
    if (exit) {
      const code = exit[1] === undefined ? 0 : Number(psValue(run, exit[1])) || 0;
      throw new ScriptStop(code);
    }
    if (/^return\b/i.test(text)) throw new ScriptStop(0);
    if (/^throw\b/i.test(text)) {
      const msg = String(psValue(run, text.replace(/^throw\s*/i, '') || "'ScriptHalted'") ?? '');
      run.err(`Exception: ${st.ctx.path}:${s.line}\nLine |\n${String(s.line).padStart(4)} |  ${text}\n     |  ${'~'.repeat(text.length)}\n     | ${msg}\n`);
      run.error('usage', `throw: ${msg}`);
      throw new ScriptStop(1);
    }
    const line = substPs(text, st.ctx, st.loop);
    const from = run.events.length;
    run.execute(line);
    stopIfHeld(run);
    const failed = newEvents(run, from).some((e) => e.type === 'error' || (e.type === 'output' && e.stream === 'stderr'));
    if (failed && /^stop$/i.test(run.getVar('ErrorActionPreference') ?? '')) throw new ScriptStop(1);
  }
}

function psUnsupported(run: Run, st: PsRunState, line: number, what: string): void {
  run.unsupported(`${st.ctx.display}, line ${line}: ${what} are not simulated by the script runner; param(), if/elseif/else, foreach and exit are.`);
  throw new ScriptStop(1);
}

function psIf(run: Run, text: string, line: number, st: PsRunState): void {
  let pos = /^if\s*/i.exec(text)?.[0].length ?? 2;
  for (;;) {
    const cond = balanced(text, pos);
    const bodyStart = cond ? text.indexOf('{', cond.end) : -1;
    const body = bodyStart >= 0 ? balanced(text, bodyStart) : null;
    if (!cond || !body) return psUnsupported(run, st, line, 'this form of if');
    if (psCondition(run, substPs(cond.inner, st.ctx, st.loop))) {
      psBlock(run, psStatements(body.inner, line), st);
      return;
    }
    const rest = text.slice(body.end).trim();
    if (rest === '') return;
    const elseif = /^elseif\s*/i.exec(rest);
    if (elseif) {
      text = rest;
      pos = elseif[0].length;
      continue;
    }
    const els = /^else\s*/i.exec(rest);
    if (els) {
      const b = balanced(rest, els[0].length);
      if (!b) return psUnsupported(run, st, line, 'this form of else');
      psBlock(run, psStatements(b.inner, line), st);
      return;
    }
    return psUnsupported(run, st, line, `'${rest.slice(0, 20)}' after an if block`);
  }
}

// ───────────── Execution policy ─────────────

const POLICIES = ['Unrestricted', 'RemoteSigned', 'AllSigned', 'Restricted', 'Default', 'Bypass', 'Undefined'];
const SCOPES = ['MachinePolicy', 'UserPolicy', 'Process', 'CurrentUser', 'LocalMachine'];
const PROCESS_POLICY_VAR = '__ExecutionPolicy_Process';
const MACHINE_CONFIG = 'C:\\Program Files\\PowerShell\\7\\powershell.config.json';

function userConfigPath(run: Run): string {
  return `${run.vfs.home}\\Documents\\PowerShell\\powershell.config.json`;
}

function readPolicyFile(run: Run, path: string): string {
  const node = lookup(run.vfs, path)?.node;
  if (node?.kind !== 'file') return 'Undefined';
  const m = /"Microsoft\.PowerShell:ExecutionPolicy"\s*:\s*"(\w+)"/.exec(node.content);
  return m?.[1] ?? 'Undefined';
}

export function policyAt(run: Run, scope: string): string {
  switch (scope) {
    case 'Process':
      return run.env.psVars[PROCESS_POLICY_VAR] ?? 'Undefined';
    case 'CurrentUser':
      return readPolicyFile(run, userConfigPath(run));
    case 'LocalMachine':
      return readPolicyFile(run, MACHINE_CONFIG);
    default:
      return 'Undefined';
  }
}

export function effectivePolicy(run: Run): string {
  for (const s of SCOPES) {
    const p = policyAt(run, s);
    if (p !== 'Undefined') return p;
  }
  return 'Restricted';
}

function canonicalName(list: readonly string[], value: string): string | undefined {
  return list.find((p) => p.toLowerCase() === value.toLowerCase());
}

function getExecutionPolicy(): CommandDef {
  return def('Get-ExecutionPolicy', 'cmdlet', (args, run) => {
    const bound = bindParams('Get-ExecutionPolicy', args, { named: ['Scope'], positional: ['Scope'], switches: ['List'] }, run);
    if (!bound.ok) return;
    if (bound.bound.switches.has('List')) {
      const rows = SCOPES.map((s) => `${s.padStart(13)} ${policyAt(run, s).padStart(15)}`);
      run.out(`\n${'Scope'.padStart(13)} ${'ExecutionPolicy'.padStart(15)}\n${'-----'.padStart(13)} ${'---------------'.padStart(15)}\n${rows.join('\n')}\n\n`);
      return;
    }
    const scopeTok = bound.bound.values['Scope'];
    if (scopeTok) {
      const scope = canonicalName(SCOPES, scopeTok.value);
      if (!scope) {
        run.err(`Get-ExecutionPolicy: Cannot bind parameter 'Scope'. Cannot convert value "${scopeTok.value}" to type "Microsoft.PowerShell.ExecutionPolicyScope". Error: "Unable to match the identifier name ${scopeTok.value} to a valid enumerator name. Specify one of the following enumerator names and try again:\n${SCOPES.join(', ')}"\n`);
        run.error('invalid-option', `Get-ExecutionPolicy: scope ${scopeTok.value}`);
        run.status = 1;
        return;
      }
      run.out(`${policyAt(run, scope)}\n`);
      return;
    }
    run.out(`${effectivePolicy(run)}\n`);
  }, ['Group Policy scopes (MachinePolicy, UserPolicy) are always Undefined here']);
}

function setExecutionPolicy(): CommandDef {
  return def('Set-ExecutionPolicy', 'cmdlet', (args, run) => {
    const bound = bindParams('Set-ExecutionPolicy', args, { named: ['ExecutionPolicy', 'Scope'], positional: ['ExecutionPolicy', 'Scope'], switches: ['Force', 'WhatIf', 'Confirm'] }, run);
    if (!bound.ok) return;
    const polTok = bound.bound.values['ExecutionPolicy'];
    if (!polTok) {
      run.err('Set-ExecutionPolicy: Cannot process command because of one or more missing mandatory parameters: ExecutionPolicy.\n');
      run.error('usage', 'Set-ExecutionPolicy: missing policy');
      run.status = 1;
      return;
    }
    const policy = canonicalName(POLICIES, polTok.value);
    if (!policy) {
      run.err(`Set-ExecutionPolicy: Cannot bind parameter 'ExecutionPolicy'. Cannot convert value "${polTok.value}" to type "Microsoft.PowerShell.ExecutionPolicy". Error: "Unable to match the identifier name ${polTok.value} to a valid enumerator name. Specify one of the following enumerator names and try again:\nUnrestricted, RemoteSigned, AllSigned, Restricted, Default, Bypass, Undefined"\n`);
      run.error('invalid-option', `Set-ExecutionPolicy: ${polTok.value}`);
      run.status = 1;
      return;
    }
    const scopeTok = bound.bound.values['Scope'];
    const scope = scopeTok ? canonicalName(SCOPES, scopeTok.value) : 'LocalMachine';
    if (!scope || scope === 'MachinePolicy' || scope === 'UserPolicy') {
      run.err(scope ? `Set-ExecutionPolicy: Cannot set execution policy. Execution policies at the MachinePolicy or UserPolicy scopes must be set through Group Policy.\n` : `Set-ExecutionPolicy: Cannot bind parameter 'Scope'. Cannot convert value "${scopeTok?.value ?? ''}" to type "Microsoft.PowerShell.ExecutionPolicyScope".\n`);
      run.error('invalid-option', 'Set-ExecutionPolicy: scope');
      run.status = 1;
      return;
    }
    const stored = policy === 'Default' ? 'Undefined' : policy;
    if (scope === 'Process') {
      run.setEnv({ ...run.env, psVars: { ...run.env.psVars, [PROCESS_POLICY_VAR]: stored } });
    } else {
      if (scope === 'LocalMachine' && !run.world.identity.elevated) {
        run.err(`Set-ExecutionPolicy: Access to the path '${MACHINE_CONFIG}' is denied.\nTo change the execution policy for the default (LocalMachine) scope, start PowerShell with the "Run as administrator" option. To change the execution policy for the current user, run "Set-ExecutionPolicy -Scope CurrentUser".\n`);
        run.error('permission-denied', 'Set-ExecutionPolicy: LocalMachine needs elevation');
        run.status = 1;
        return;
      }
      const path = scope === 'CurrentUser' ? userConfigPath(run) : MACHINE_CONFIG;
      const made = mkdirRecursive(run.vfs, parentPath(path, 'windows'));
      if ('error' in made) return;
      run.vfs = made.vfs;
      const existed = lookup(run.vfs, path) !== undefined;
      const written = putFile(run.vfs, path, `{"Microsoft.PowerShell:ExecutionPolicy":"${stored}"}\n`, { now: run.now });
      if (!written.ok) return;
      run.vfs = written.vfs;
      emitFs(run, existed ? { created: made.created, modified: [path] } : { created: [...made.created, path] });
    }
    run.emit({ type: 'env-changed', name: `ExecutionPolicy:${scope}`, value: stored, scope: 'pwsh' });
    const effective = effectivePolicy(run);
    if (effective !== stored && SCOPES.indexOf(scope) > SCOPES.findIndex((s) => policyAt(run, s) !== 'Undefined')) {
      run.err(`Set-ExecutionPolicy: PowerShell updated your execution policy successfully, but the setting is overridden by a policy defined at a more specific scope.  Due to the override, your shell will retain its current effective execution policy of ${effective}. Type "Get-ExecutionPolicy -List" to view your execution policy settings. For more information please see "Get-Help Set-ExecutionPolicy".\n`);
      run.status = 1;
    }
  }, ['Group Policy scopes', 'digital signatures (AllSigned only refuses unsigned files)', 'Zone.Identifier marks of downloaded files (every file counts as local)']);
}

/** Can a .ps1 file run under the current policy? Prints the error when not. */
function policyAllows(run: Run, invokedAs: string, abs: string): boolean {
  const p = effectivePolicy(run);
  if (p === 'Restricted') {
    run.err(`${invokedAs}: File ${run.canonical(abs)} cannot be loaded because running scripts is disabled on this system. For more information, see about_Execution_Policies at https:/go.microsoft.com/fwlink/?LinkID=135170.\n`);
    run.error('permission-denied', `${invokedAs}: execution policy Restricted`);
    run.status = 1;
    return false;
  }
  if (p === 'AllSigned') {
    run.err(`${invokedAs}: File ${run.canonical(abs)} cannot be loaded. The file ${run.canonical(abs)} is not digitally signed. You cannot run this script on the current system. For more information about running scripts and setting execution policy, see about_Execution_Policies at https://go.microsoft.com/fwlink/?LinkID=135170.\n`);
    run.error('permission-denied', `${invokedAs}: not signed`);
    run.status = 1;
    return false;
  }
  return true;
}

/** Bind the script's parameters; false when binding failed (message printed). */
function bindScriptParams(run: Run, invokedAs: string, params: readonly PsParam[], args: readonly WordToken[]): { args: string[]; values: Record<string, string> } | null {
  const values: Record<string, string> = {};
  const extra: string[] = [];
  const positional: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!;
    const m = !a.quoted ? /^-(\w+)(?::(.*))?$/.exec(a.value) : null;
    if (m && params.length > 0) {
      const hits = params.filter((p) => p.name.toLowerCase().startsWith((m[1] ?? '').toLowerCase()));
      const exact = params.find((p) => p.name.toLowerCase() === (m[1] ?? '').toLowerCase());
      const p = exact ?? (hits.length === 1 ? hits[0] : undefined);
      if (!p) {
        run.err(hits.length > 1 ? `${invokedAs}: Parameter cannot be processed because the parameter name '${m[1]}' is ambiguous. Possible matches include: ${hits.map((h) => `-${h.name}`).join(' ')}.\n` : `${invokedAs}: A parameter cannot be found that matches parameter name '${m[1]}'.\n`);
        run.error('unknown-parameter', `${invokedAs}: -${m[1]}`);
        run.status = 1;
        return null;
      }
      if (p.type === 'switch') {
        values[p.name] = m[2] === undefined ? 'True' : m[2];
        continue;
      }
      const v = m[2] ?? args[(i += 1)]?.value;
      if (v === undefined) {
        run.err(`${invokedAs}: Missing an argument for parameter '${p.name}'. Specify a parameter of type '${p.type === 'int' ? 'System.Int32' : 'System.String'}' and try again.\n`);
        run.error('usage', `${invokedAs}: missing argument for ${p.name}`);
        run.status = 1;
        return null;
      }
      values[p.name] = v;
      continue;
    }
    if (params.length === 0) extra.push(a.value);
    else positional.push(a.value);
  }
  const free = params.filter((p) => values[p.name] === undefined && p.type !== 'switch');
  for (const v of positional) {
    const p = free.shift();
    if (!p) {
      run.err(`${invokedAs}: A positional parameter cannot be found that accepts argument '${v}'.\n`);
      run.error('usage', `${invokedAs}: extra argument ${v}`);
      run.status = 1;
      return null;
    }
    values[p.name] = v;
  }
  const missing = params.filter((p) => p.mandatory && values[p.name] === undefined);
  if (missing.length > 0) {
    run.out(`cmdlet ${baseName(invokedAs.replace(/\//g, '\\'), 'windows')} at command pipeline position 1\nSupply values for the following parameters:\n`);
    for (const p of missing) {
      const answer = run.ask(`${p.name}: `);
      if (answer === '') {
        run.err(`${invokedAs}: Cannot bind argument to parameter '${p.name}' because it is an empty string.\n`);
        run.error('usage', `${invokedAs}: ${p.name} empty`);
        run.status = 1;
        return null;
      }
      values[p.name] = answer;
    }
  }
  for (const p of params) {
    const v = values[p.name];
    if (v !== undefined && p.type === 'int' && !/^-?\d+$/.test(v)) {
      run.err(`${invokedAs}: Cannot process argument transformation on parameter '${p.name}'. Cannot convert value "${v}" to type "System.Int32". Error: "The input string '${v}' was not in a correct format."\n`);
      run.error('usage', `${invokedAs}: ${p.name} not an int`);
      run.status = 1;
      return null;
    }
    if (v === undefined) values[p.name] = p.def ?? (p.type === 'switch' ? 'False' : p.type === 'int' ? '0' : '');
  }
  return { args: extra, values };
}

/** Run a PowerShell script. `dotSourced`: variables stay in the session. */
export function runPsScript(run: Run, abs: string, invokedAs: string, args: readonly WordToken[], opts: { dotSourced: boolean; skipPolicy?: boolean }): number {
  run.scriptDepth += 1;
  try {
    return runPsScriptBody(run, abs, invokedAs, args, opts);
  } finally {
    run.scriptDepth -= 1;
  }
}

function runPsScriptBody(run: Run, abs: string, invokedAs: string, args: readonly WordToken[], opts: { dotSourced: boolean; skipPolicy?: boolean }): number {
  const node = lookup(run.vfs, abs)?.node;
  if (node?.kind !== 'file') return 1;
  if (!opts.skipPolicy && !policyAllows(run, invokedAs, abs)) return 1;
  const stmts = psStatements(node.content);
  const paramStmt = stmts.find((s) => /^param\s*\(/i.test(s.text));
  const paramInner = paramStmt ? balanced(paramStmt.text, paramStmt.text.indexOf('(')) : null;
  const params = paramInner ? parseParams(paramInner.inner) : [];
  const bound = bindScriptParams(run, invokedAs, params, args);
  if (!bound) return 1;
  const savedPs = run.env.psVars;
  for (const [k, v] of Object.entries(bound.values)) run.setVar(k, v);
  const st: PsRunState = { ctx: { display: invokedAs, path: run.canonical(abs), args: bound.args }, loop: {} };
  let status = 0;
  let exitCode: number | null = null;
  try {
    psBlock(run, stmts, st);
    status = run.status;
  } catch (e) {
    if (!(e instanceof ScriptStop)) throw e;
    status = e.status;
    exitCode = e.status;
  }
  if (!opts.dotSourced) run.setEnv({ ...run.env, psVars: { ...savedPs, ...(run.env.psVars[PROCESS_POLICY_VAR] ? { [PROCESS_POLICY_VAR]: run.env.psVars[PROCESS_POLICY_VAR] ?? '' } : {}) } });
  if (exitCode !== null) run.setEnv({ ...run.env, lastExitCode: exitCode });
  run.status = status;
  return status;
}

function psScriptCommand(name: string): CommandDef {
  return def(name, 'external', (args, run, invokedAs) => {
    const abs = run.resolve(invokedAs);
    let found = abs === undefined ? undefined : lookup(run.vfs, abs);
    let path = abs;
    // `.\build` finds build.cmd or build.ps1 (PATHEXT and .ps1).
    if (!found && abs !== undefined && !/\.\w+$/.test(invokedAs)) {
      for (const ext of ['.ps1', '.cmd', '.bat', '.exe']) {
        const f = lookup(run.vfs, abs + ext);
        if (f) {
          found = f;
          path = abs + ext;
          break;
        }
      }
    }
    if (!found || path === undefined || found.node.kind !== 'file') {
      run.err(`${invokedAs}: The term '${invokedAs}' is not recognized as a name of a cmdlet, function, script file, or executable program.\nCheck the spelling of the name, or if a path was included, verify that the path is correct and try again.\n`);
      run.error('command-not-found', `${invokedAs}: not recognized`);
      run.status = 1;
      return;
    }
    if (/\.(cmd|bat)$/i.test(path)) {
      const status = runBatch(run, found.physicalPath, invokedAs, args.map((a) => (a.quoted ? `"${a.value}"` : a.value)), { viaPwsh: true });
      run.setEnv({ ...run.env, lastExitCode: status });
      run.status = status;
      return;
    }
    if (!/\.ps1$/i.test(path)) {
      run.unsupported(`${invokedAs} is not a script the simulator runs (.ps1, .cmd and .bat are).`);
      return;
    }
    runPsScript(run, found.physicalPath, invokedAs, args, { dotSourced: false });
  }, ['scripts use only the constructs listed in the family notes; others stop with a notice']);
}

function psBareScript(name: string): CommandDef {
  return def(name, 'external', (_args, run, invokedAs) => {
    const abs = run.resolve(invokedAs);
    const here = abs !== undefined && lookup(run.vfs, abs) !== undefined;
    run.err(`${invokedAs}: The term '${invokedAs}' is not recognized as a name of a cmdlet, function, script file, or executable program.\nCheck the spelling of the name, or if a path was included, verify that the path is correct and try again.\n`);
    if (here) run.err(`\nSuggestion [3,General]: The command "${invokedAs}" was not found, but does exist in the current location. PowerShell does not load commands from the current location by default. If you trust this command, instead type: ".\\${invokedAs}". See "get-help about_Command_Precedence" for more details.\n`);
    run.error('command-not-found', `${invokedAs}: not recognized (scripts need .\\)`);
    run.status = 1;
  });
}

function psDotSource(): CommandDef {
  return def('.', 'builtin', (args, run) => {
    const first = args[0];
    if (!first) {
      run.err("ParserError: Missing expression after '.'.\n");
      run.status = 1;
      return;
    }
    const abs = run.resolve(first);
    const found = abs === undefined ? undefined : lookup(run.vfs, abs);
    if (!found || found.node.kind !== 'file') {
      run.err(`.: The term '${first.value}' is not recognized as a name of a cmdlet, function, script file, or executable program.\nCheck the spelling of the name, or if a path was included, verify that the path is correct and try again.\n`);
      run.error('no-such-path', `.: ${first.value}`);
      run.status = 1;
      return;
    }
    runPsScript(run, found.physicalPath, first.value, args.slice(1), { dotSourced: true });
  }, ['dot-sourced scripts use the same runner limits']);
}

function testPath(): CommandDef {
  return def('Test-Path', 'cmdlet', (args, run) => {
    const bound = bindParams('Test-Path', args, { named: ['Path', 'LiteralPath', 'PathType'], positional: ['Path'], switches: ['IsValid'] }, run);
    if (!bound.ok) return;
    const tok = bound.bound.values['Path'] ?? bound.bound.values['LiteralPath'];
    if (!tok) {
      run.err("Test-Path: Cannot bind argument to parameter 'Path' because it is null.\n");
      run.status = 1;
      return;
    }
    if (/^env:\\?/i.test(tok.value)) {
      outBool(run, run.getVar(`env:${tok.value.replace(/^env:\\?/i, '')}`) !== undefined);
      return;
    }
    const abs = run.resolve(tok);
    const type = bound.bound.values['PathType']?.value.toLowerCase();
    let nodes: VfsNode[] = [];
    if (abs !== undefined && bound.bound.values['Path'] && /[*?]/.test(baseName(abs, 'windows'))) {
      const dir = lookup(run.vfs, parentPath(abs, 'windows'))?.node;
      const re = pwshWildcard(baseName(abs, 'windows'));
      if (dir?.kind === 'dir') nodes = dir.children.filter((c) => re.test(c.name));
    } else if (abs !== undefined) {
      const n = lookup(run.vfs, abs)?.node;
      if (n) nodes = [n];
    }
    const ok = nodes.some((n) => (type === 'leaf' ? n.kind === 'file' : type === 'container' ? n.kind === 'dir' : true));
    outBool(run, ok);
  }, ['-IsValid, -OlderThan, -NewerThan'], ['test-path']);
}

function writeHost(): CommandDef {
  return def('Write-Host', 'cmdlet', (args, run) => {
    const words: string[] = [];
    let newline = true;
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i]!;
      if (!a.quoted && /^-NoNewline$/i.test(a.value)) newline = false;
      else if (!a.quoted && /^-(ForegroundColor|BackgroundColor|Separator)$/i.test(a.value)) i += 1;
      else if (!a.quoted && /^-Object$/i.test(a.value)) continue;
      else words.push(a.value);
    }
    // Write-Host writes to the host (the screen), not to the output stream: pipes and > do not catch it.
    const saved = run.stdout;
    run.stdout = TERMINAL;
    run.out(words.join(' ') + (newline ? '\n' : ''));
    run.stdout = saved;
  }, ['colours (-ForegroundColor is accepted and ignored)']);
}

// ═════════════════════════════ cmd.exe batch files ═════════════════════════════

interface BatchCtx {
  readonly display: string;
  readonly path: string;
  readonly args: string[];
  echo: boolean;
  savedScope: { env: Run['env']; cwd: string } | null;
  readonly viaPwsh: boolean;
  /** Variables set by the file when it runs in a child cmd.exe (started from PowerShell). */
  readonly vars: Record<string, string>;
  /** Typed at the prompt: %VAR% was already expanded over the line, there are no arguments. */
  readonly interactive?: boolean;
}

interface BatchStmt {
  readonly text: string;
  readonly line: number;
}

const CMD_QUOTES = { single: false, escape: '^' };

/** Join physical lines into statements (a statement continues while parentheses are open). */
function batchStatements(source: string): BatchStmt[] {
  const out: BatchStmt[] = [];
  let cur = '';
  let start = 1;
  let depth = 0;
  source.replace(/\r/g, '').split('\n').forEach((raw, idx) => {
    const line = raw.trim();
    if (cur === '') start = idx + 1;
    if (cur === '' && (line === '' || /^(rem\b|::|@rem\b)/i.test(line))) return;
    let q = false;
    for (const c of line) {
      if (c === '"') q = !q;
      else if (!q && c === '(') depth += 1;
      else if (!q && c === ')') depth -= 1;
    }
    cur += (cur === '' ? '' : '\n') + line;
    if (depth <= 0) {
      out.push({ text: cur, line: start });
      cur = '';
      depth = 0;
    }
  });
  if (cur !== '') out.push({ text: cur, line: start });
  return out;
}

function stripQuotes(v: string): string {
  return v.replace(/^"(.*)"$/, '$1');
}

/** %0 %1…%9 %~1 %* %~dp0 %~nx0 %% and %VAR%. */
function substBatch(run: Run, text: string, ctx: BatchCtx): string {
  if (ctx.interactive) return text;
  return text.replace(/%(~[a-z]*)?([0-9*])|%%|%([^%\s]+)%/gi, (m, mods: string | undefined, digit: string | undefined, name: string | undefined) => {
    if (m === '%%') return '%';
    if (digit !== undefined) {
      if (digit === '*') return ctx.args.join(' ');
      const raw = digit === '0' ? ctx.display : (ctx.args[Number(digit) - 1] ?? '');
      if (!mods) return raw;
      return batchModifiers(run, mods.slice(1), digit === '0' ? ctx.path : stripQuotes(raw));
    }
    if (name !== undefined) {
      if (/^~/.test(name)) return m;
      const v = ctx.vars[name.toUpperCase()] ?? run.getVar(ctx.viaPwsh ? `env:${name}` : name);
      return v ?? '';
    }
    return m;
  });
}

function batchModifiers(run: Run, mods: string, value: string): string {
  if (mods === '') return stripQuotes(value);
  const abs = run.resolve(value) ?? value;
  const dir = parentPath(abs, 'windows');
  const name = baseName(abs, 'windows');
  const dot = name.lastIndexOf('.');
  let out = '';
  if (mods.includes('f')) return abs;
  if (mods.includes('d')) out += abs.slice(0, 2);
  if (mods.includes('p')) out += `${dir.slice(2)}${dir.endsWith('\\') ? '' : '\\'}`;
  if (mods.includes('n')) out += dot > 0 ? name.slice(0, dot) : name;
  if (mods.includes('x')) out += dot > 0 ? name.slice(dot) : '';
  return out;
}

function batchExec(run: Run, line: string, ctx: BatchCtx): void {
  if (!ctx.viaPwsh) {
    run.execute(line);
    stopIfHeld(run);
    return;
  }
  // Started from PowerShell, the file runs in a cmd.exe child process: its echo and set are simulated
  // here (variables stay inside that process); other commands are not.
  const m = /^(\w+)(?:\s+([\s\S]*))?$/.exec(line.trim());
  const name = (m?.[1] ?? '').toLowerCase();
  const rest = m?.[2] ?? '';
  if (name === 'echo') {
    run.out(rest === '' ? 'ECHO is on.\n' : `${rest}\n`);
    run.status = 0;
    return;
  }
  if (name === 'set' && rest.includes('=')) {
    const text = stripQuotes(rest.trim());
    const eq = text.indexOf('=');
    ctx.vars[text.slice(0, eq).toUpperCase()] = text.slice(eq + 1);
    run.status = 0;
    return;
  }
  run.unsupported(`${ctx.display}: started from PowerShell, a batch file runs in cmd.exe; only its echo, set, if, for and exit lines are simulated here. Run it from a cmd.exe profile instead.`);
  throw new ScriptStop(1);
}

function batchStatement(run: Run, raw: string, ctx: BatchCtx, loopVars: Readonly<Record<string, string>>): void {
  let text = raw.trim();
  if (text === '') return;
  let quiet = false;
  if (text.startsWith('@')) {
    quiet = true;
    text = text.slice(1).trim();
  }
  if (/^(rem\b|::)/i.test(text) || /^:\w/.test(text)) return;
  // Loop variables first (%%f → value), then arguments and %VAR%.
  text = text.replace(/%%(~[a-z]*)?([a-zA-Z])/g, (m, mods: string | undefined, v: string) => {
    const value = loopVars[v];
    if (value === undefined) return m;
    return mods ? batchModifiers(run, mods.slice(1), value) : value;
  });
  const lower = text.toLowerCase();
  if (/^echo\s+(off|on)$/.test(lower)) {
    ctx.echo = lower.endsWith('on');
    return;
  }
  if (lower === 'setlocal' || lower.startsWith('setlocal ')) {
    ctx.savedScope = { env: run.env, cwd: run.cwd };
    return;
  }
  if (lower === 'endlocal') {
    if (ctx.savedScope) {
      run.setEnv(ctx.savedScope.env);
      run.cwd = ctx.savedScope.cwd;
      ctx.savedScope = null;
    }
    return;
  }
  const iff = /^if\s+/i.exec(text);
  if (iff) {
    batchIf(run, text.slice(iff[0].length), ctx, loopVars);
    return;
  }
  const forr = /^for\s+%%?([a-zA-Z])\s+in\s*\(([^)]*)\)\s*do\s+([\s\S]+)$/i.exec(text);
  if (forr) {
    const items = batchForItems(run, substBatch(run, forr[2] ?? '', ctx));
    for (const item of items) batchBody(run, forr[3] ?? '', ctx, { ...loopVars, [forr[1] ?? 'f']: item });
    return;
  }
  const forf = /^for\s+\/f\s+(?:("[^"]*")\s+)?%%([a-zA-Z])\s+in\s*\(([\s\S]*?)\)\s*do\s+([\s\S]+)$/i.exec(text);
  if (forf) {
    batchForF(run, ctx, loopVars, forf[1] ?? '""', forf[2] ?? 'a', substBatch(run, forf[3] ?? '', ctx).trim(), forf[4] ?? '');
    return;
  }
  if (/^for\b/i.test(text)) {
    batchUnsupported(run, ctx, 'for /l, /r and /d loops');
    return;
  }
  if (/^goto\s+:?eof$/i.test(text)) throw new ScriptStop(run.status);
  if (/^(goto|call|shift)\b/i.test(text)) {
    batchUnsupported(run, ctx, `${firstWord(text).toLowerCase()} (labels and calls)`);
    return;
  }
  if (/^\(/.test(text)) {
    batchBody(run, text, ctx, loopVars);
    return;
  }
  const pieces = splitChain(text, CMD_QUOTES, true);
  let status = run.status;
  for (const piece of pieces) {
    const go = piece.op === null || piece.op === '&' || (piece.op === '&&' ? status === 0 : status !== 0);
    if (!go) continue;
    const t = substBatch(run, piece.text, ctx);
    const exit = /^exit(?:\s+\/b)?(?:\s+(-?\d+))?\s*$/i.exec(t);
    if (exit) {
      if (!/\/b/i.test(t)) {
        run.execute(t);
        throw new ScriptStop(Number(exit[1] ?? 0));
      }
      throw new ScriptStop(exit[1] === undefined ? run.status : Number(exit[1]));
    }
    if (ctx.echo && !quiet) run.out(`\n${run.cwd}>${t}\n`);
    if (/^echo\.$/i.test(t)) run.out('\n');
    else batchExec(run, t, ctx);
    status = run.status;
  }
}

function batchUnsupported(run: Run, ctx: BatchCtx, what: string): void {
  run.unsupported(
    ctx.interactive
      ? `${what[0]?.toUpperCase() ?? ''}${what.slice(1)} typed at the prompt are not simulated; for %I in (…) do and for /f "…" %a in (…) do are.`
      : `${ctx.display}: ${what} are not simulated by the batch runner; if, for %%f in (…), for /f, &&, || and exit /b are.`,
  );
  throw new ScriptStop(1);
}

/** Parse the option string of for /f ("tokens=1,3 delims=, skip=1 eol=; usebackq"). */
function forFOptions(raw: string): { tokens: number[]; rest: boolean; delims: string; skip: number; eol: string; usebackq: boolean } | string {
  const text = raw.replace(/^"|"$/g, '');
  let tokens = [1];
  let rest = false;
  let delims = ' \t';
  let skip = 0;
  let eol = ';';
  let usebackq = false;
  let i = 0;
  while (i < text.length) {
    const t = text.slice(i);
    let m: RegExpExecArray | null;
    if ((m = /^\s+/.exec(t))) {
      i += m[0].length;
      continue;
    }
    if ((m = /^tokens=([0-9,*-]+)/i.exec(t))) {
      tokens = [];
      for (const part of (m[1] ?? '').split(',')) {
        if (part === '*') {
          rest = true;
          continue;
        }
        const star = part.endsWith('*');
        const range = /^(\d+)(?:-(\d+))?\*?$/.exec(part);
        if (!range) return `tokens=${m[1] ?? ''}`;
        const from = Number(range[1]);
        const to = range[2] === undefined ? from : Number(range[2]);
        for (let k = from; k <= to; k += 1) tokens.push(k);
        if (star) rest = true;
      }
      tokens.sort((a, b) => a - b);
      i += m[0].length;
      continue;
    }
    if ((m = /^delims=/i.exec(t))) {
      // delims= runs to the end of the option string or to the next option after a space.
      const after = text.slice(i + m[0].length);
      const next = /\s+(tokens|skip|eol|usebackq)\b/i.exec(after);
      delims = next ? after.slice(0, next.index) : after;
      i += m[0].length + delims.length;
      continue;
    }
    if ((m = /^skip=(\d+)/i.exec(t))) {
      skip = Number(m[1]);
      i += m[0].length;
      continue;
    }
    if ((m = /^eol=(.)/i.exec(t))) {
      eol = m[1] ?? ';';
      i += m[0].length;
      continue;
    }
    if ((m = /^usebackq/i.exec(t))) {
      usebackq = true;
      i += m[0].length;
      continue;
    }
    return t.split(/\s/)[0] ?? t;
  }
  return { tokens, rest, delims, skip, eol, usebackq };
}

/** for /f: read lines from files, a string or a command's output, split them into tokens. */
function batchForF(run: Run, ctx: BatchCtx, loopVars: Readonly<Record<string, string>>, rawOptions: string, letter: string, source: string, body: string): void {
  const opts = forFOptions(rawOptions);
  if (typeof opts === 'string') {
    run.err(`${opts} was unexpected at this time.\n`);
    run.error('syntax-error', `for /f: bad option ${opts}`);
    run.status = 255;
    return;
  }
  let lines: string[] = [];
  const commandQuote = opts.usebackq ? '`' : "'";
  const stringQuote = opts.usebackq ? "'" : '"';
  if (source.startsWith(commandQuote) && source.endsWith(commandQuote) && source.length > 1) {
    const command = source.slice(1, -1).replace(/\^([|&<>])/g, '$1');
    lines = splitLines(capture(run, command));
  } else if (source.startsWith(stringQuote) && source.endsWith(stringQuote) && source.length > 1) {
    lines = [source.slice(1, -1)];
  } else {
    for (const name of source.match(/"[^"]*"|\S+/g) ?? []) {
      const abs = run.resolve(stripQuotes(name));
      const node = abs === undefined ? undefined : lookup(run.vfs, abs)?.node;
      if (node?.kind !== 'file') {
        run.err(`The system cannot find the file ${stripQuotes(name)}.\n`);
        run.error('no-such-path', `for /f: ${stripQuotes(name)}`);
        run.status = 1;
        return;
      }
      lines.push(...splitLines(node.content));
    }
  }
  const letters = (n: number) => String.fromCharCode(letter.charCodeAt(0) + n);
  let skipped = 0;
  for (const raw of lines) {
    const line = raw.replace(/\r$/, '');
    if (line === '') continue;
    if (skipped < opts.skip) {
      skipped += 1;
      continue;
    }
    if (opts.eol !== '' && line.startsWith(opts.eol)) continue;
    const vars: Record<string, string> = { ...loopVars };
    if (opts.delims === '') {
      if (!opts.tokens.includes(1)) continue;
      vars[letter] = line;
    } else {
      const fields: { text: string; start: number }[] = [];
      let k = 0;
      while (k < line.length) {
        while (k < line.length && opts.delims.includes(line[k] ?? '')) k += 1;
        if (k >= line.length) break;
        const start = k;
        while (k < line.length && !opts.delims.includes(line[k] ?? '')) k += 1;
        fields.push({ text: line.slice(start, k), start });
      }
      if (fields.length === 0) continue;
      let n = 0;
      let any = false;
      for (const t of opts.tokens) {
        const f = fields[t - 1];
        vars[letters(n)] = f?.text ?? '';
        if (f) any = true;
        n += 1;
      }
      if (opts.rest) {
        const last = opts.tokens[opts.tokens.length - 1] ?? 0;
        const f = fields[last];
        vars[letters(n)] = f ? line.slice(f.start) : '';
        if (f) any = true;
      }
      if (!any) continue;
    }
    batchBody(run, body, ctx, vars);
  }
}

/** Run a body: `( stmt \n stmt )` or a single statement. */
function batchBody(run: Run, body: string, ctx: BatchCtx, loopVars: Readonly<Record<string, string>>): void {
  const t = body.trim();
  if (t.startsWith('(')) {
    const b = balanced(t, 0);
    const inner = b ? b.inner : t.slice(1);
    for (const s of batchStatements(inner)) batchStatement(run, s.text, ctx, loopVars);
    return;
  }
  batchStatement(run, t, ctx, loopVars);
}

function batchForItems(run: Run, set: string): string[] {
  const out: string[] = [];
  for (const raw of set.split(/[\s,;]+/).filter((s) => s !== '')) {
    const item = stripQuotes(raw);
    if (!/[*?]/.test(item)) {
      out.push(item);
      continue;
    }
    const abs = run.resolve(item);
    if (abs === undefined) continue;
    const dir = lookup(run.vfs, parentPath(abs, 'windows'))?.node;
    const re = cmdWildcard(baseName(abs, 'windows'));
    const prefix = item.includes('\\') ? item.slice(0, item.lastIndexOf('\\') + 1) : '';
    if (dir?.kind === 'dir') for (const n of sortNtfs(dir.children.filter((c) => c.kind === 'file' && re.test(c.name) && !/[HS]/.test(attributesOf(c))).map((c) => c.name))) out.push(prefix + n);
  }
  return out;
}

function batchIf(run: Run, rest: string, ctx: BatchCtx, loopVars: Readonly<Record<string, string>>): void {
  let t = substBatch(run, rest, ctx).trim();
  let insensitive = false;
  let negate = false;
  if (/^\/i\s+/i.test(t)) {
    insensitive = true;
    t = t.replace(/^\/i\s+/i, '');
  }
  if (/^not\s+/i.test(t)) {
    negate = true;
    t = t.replace(/^not\s+/i, '');
  }
  let cond = false;
  let after = '';
  let m: RegExpExecArray | null;
  if ((m = /^exist\s+("[^"]*"|\S+)\s+([\s\S]+)$/i.exec(t))) {
    const abs = run.resolve(stripQuotes(m[1] ?? ''));
    cond = abs !== undefined && lookup(run.vfs, abs) !== undefined;
    after = m[2] ?? '';
  } else if ((m = /^errorlevel\s+(\d+)\s+([\s\S]+)$/i.exec(t))) {
    cond = run.status >= Number(m[1]);
    after = m[2] ?? '';
  } else if ((m = /^("[^"]*"|[^\s=]+)\s*==\s*("[^"]*"|[^\s=]+)\s+([\s\S]+)$/.exec(t))) {
    const a = m[1] ?? '';
    const b = m[2] ?? '';
    cond = insensitive ? a.toLowerCase() === b.toLowerCase() : a === b;
    after = m[3] ?? '';
  } else if ((m = /^("[^"]*"|\S+)\s+(equ|neq|lss|leq|gtr|geq)\s+("[^"]*"|\S+)\s+([\s\S]+)$/i.exec(t))) {
    const a = stripQuotes(m[1] ?? '');
    const b = stripQuotes(m[3] ?? '');
    const num = /^-?\d+$/.test(a) && /^-?\d+$/.test(b);
    const x: number | string = num ? Number(a) : insensitive ? a.toLowerCase() : a;
    const y: number | string = num ? Number(b) : insensitive ? b.toLowerCase() : b;
    const op = (m[2] ?? '').toLowerCase();
    cond = op === 'equ' ? x === y : op === 'neq' ? x !== y : op === 'lss' ? x < y : op === 'leq' ? x <= y : op === 'gtr' ? x > y : x >= y;
    after = m[4] ?? '';
  } else {
    batchUnsupported(run, ctx, `this if condition (${t.slice(0, 30)})`);
    return;
  }
  if (negate) cond = !cond;
  after = after.trim();
  let thenPart = after;
  let elsePart: string | null = null;
  if (after.startsWith('(')) {
    const b = balanced(after, 0);
    if (b) {
      thenPart = after.slice(0, b.end);
      const tail = after.slice(b.end).trim();
      const e = /^else\s+([\s\S]+)$/i.exec(tail);
      if (e) elsePart = e[1] ?? null;
    }
  }
  if (cond) batchBody(run, thenPart, ctx, loopVars);
  else if (elsePart !== null) batchBody(run, elsePart, ctx, loopVars);
}

/** `for %I in (…) do …` / `for /f … %a in (…) do …` typed at the prompt (single % loop variables). */
export function runCmdForAtPrompt(run: Run, line: string): void {
  const ctx: BatchCtx = { display: 'cmd', path: '', args: [], echo: true, savedScope: null, viaPwsh: false, vars: {}, interactive: true };
  // At the prompt the loop variable is written %I; inside the runner it is %%I as in a batch file.
  const text = line.replace(/%(?!%)(~[a-z]*)?([a-zA-Z])/g, '%%$1$2');
  run.status = 0;
  try {
    batchStatement(run, text, ctx, {});
  } catch (e) {
    if (!(e instanceof ScriptStop)) throw e;
    run.status = e.status;
  }
}

/** `if …` typed at the cmd.exe prompt: run with the batch runner (no loop variable to rewrite). */
export function runCmdIfAtPrompt(run: Run, line: string): void {
  const ctx: BatchCtx = { display: 'cmd', path: '', args: [], echo: false, savedScope: null, viaPwsh: false, vars: {}, interactive: true };
  run.status = 0;
  try {
    batchStatement(run, line, ctx, {});
  } catch (e) {
    if (!(e instanceof ScriptStop)) throw e;
    run.status = e.status;
  }
}

export function runBatch(run: Run, abs: string, invokedAs: string, args: readonly string[], opts: { viaPwsh: boolean }): number {
  run.scriptDepth += 1;
  try {
    return runBatchBody(run, abs, invokedAs, args, opts);
  } finally {
    run.scriptDepth -= 1;
  }
}

function runBatchBody(run: Run, abs: string, invokedAs: string, args: readonly string[], opts: { viaPwsh: boolean }): number {
  const node = lookup(run.vfs, abs)?.node;
  if (node?.kind !== 'file') return 1;
  const ctx: BatchCtx = { display: invokedAs, path: run.canonical(abs), args: [...args], echo: true, savedScope: null, viaPwsh: opts.viaPwsh, vars: {} };
  let status = 0;
  run.status = 0;
  try {
    for (const s of batchStatements(node.content)) batchStatement(run, s.text, ctx, {});
    status = run.status;
  } catch (e) {
    if (!(e instanceof ScriptStop)) throw e;
    status = e.status;
  }
  if (ctx.savedScope) {
    run.setEnv(ctx.savedScope.env);
    run.cwd = ctx.savedScope.cwd;
  }
  if (ctx.echo && !opts.viaPwsh) run.out('\n');
  run.status = status;
  return status;
}

function batchCommand(name: string): CommandDef {
  return def(name, 'external', (args, run, invokedAs) => {
    let abs = run.resolve(invokedAs);
    let found = abs === undefined ? undefined : lookup(run.vfs, abs);
    if (!found && abs !== undefined && !/\.\w+$/.test(invokedAs)) {
      for (const ext of ['.cmd', '.bat']) {
        const f = lookup(run.vfs, abs + ext);
        if (f) {
          found = f;
          abs = abs + ext;
          break;
        }
      }
    }
    if (!found || found.node.kind !== 'file') {
      run.err(`'${invokedAs}' is not recognized as an internal or external command,\noperable program or batch file.\n`);
      run.error('command-not-found', `${invokedAs}: not recognized`);
      run.status = 9009;
      return;
    }
    if (/\.ps1$/i.test(invokedAs)) {
      run.note(`cmd.exe opens ${invokedAs} with its associated program (Notepad by default): the script does not run. Use pwsh -File ${invokedAs} instead.`);
      return;
    }
    runBatch(run, found.physicalPath, invokedAs, args.map((a) => (a.quoted ? `"${a.value}"` : a.value)), { viaPwsh: false });
  }, ['batch files use only the constructs listed in the family notes; others stop with a notice']);
}

/** cmd.exe → `pwsh` / `powershell` (only when no other family defines them). */
export function cmdPowershell(name: string): CommandDef {
  return def(name, 'external', (_args, run, invokedAs) => {
    run.unsupported(`Starting ${invokedAs} from cmd.exe is not simulated: PowerShell commands run in the PowerShell profile of the terminal.`);
  }, ['the whole program: PowerShell runs in its own profile']);
}

// ───────────────────────────── Tables ─────────────────────────────

/** Programs the shell fixtures keep in a bin folder (`~/bin/hello`): runnable once that folder is on PATH. */
function fixtureBinPrograms(): { posix: string[]; windows: string[] } {
  const posix = new Set<string>();
  const windows = new Set<string>();
  for (const f of Object.values(FIXTURES)) {
    if (!f.id.startsWith('shell-')) continue;
    for (const key of Object.keys(f.entries)) {
      const parts = key.split('/');
      const name = parts.pop() ?? '';
      if (parts.pop() !== 'bin' || name === '') continue;
      if (/\.(cmd|bat)$/i.test(name)) windows.add(name.replace(/\.\w+$/, '').toLowerCase());
      else if (!name.includes('.')) posix.add(name);
    }
  }
  return { posix: [...posix], windows: [...windows] };
}

/** `hello`: a script found along PATH (not in the current folder: POSIX shells never look there). */
function posixPathProgram(name: string): CommandDef {
  return def(name, 'external', (args, run) => {
    const hit = posixPathHits(run, name).map((p) => ({ p, f: lookup(run.vfs, p) })).find((h) => h.f?.node.kind === 'file');
    if (!hit?.f) {
      run.err(run.dialect === 'zsh' ? `zsh: command not found: ${name}\n` : `bash: ${name}: command not found\n`);
      run.error('command-not-found', `${name}: not on PATH`);
      run.status = 127;
      return;
    }
    runPosixScript(run, hit.f.physicalPath, hit.p, args.map((a) => a.value), { sourced: false });
  }, ['found only along PATH, as the shell does']);
}

/** `hello` on Windows: hello.cmd in the current folder (cmd.exe only) or along PATH. */
function windowsPathProgram(name: string): CommandDef {
  return def(name, 'external', (args, run, invokedAs) => {
    const hit = windowsPathHits(run, invokedAs, { includeCwd: run.dialect === 'cmd' }).find((p) => /\.(cmd|bat)$/i.test(p) && lookup(run.vfs, p)?.node.kind === 'file');
    if (!hit) {
      if (run.dialect === 'cmd') {
        run.err(`'${invokedAs}' is not recognized as an internal or external command,\noperable program or batch file.\n`);
        run.status = 9009;
      } else {
        run.err(`${invokedAs}: The term '${invokedAs}' is not recognized as a name of a cmdlet, function, script file, or executable program.\nCheck the spelling of the name, or if a path was included, verify that the path is correct and try again.\n`);
        run.status = 1;
      }
      run.error('command-not-found', `${invokedAs}: not on PATH`);
      return;
    }
    const status = runBatch(run, hit, invokedAs, args.map((a) => (a.quoted ? `"${a.value}"` : a.value)), { viaPwsh: run.dialect === 'pwsh' });
    if (run.dialect === 'pwsh') {
      run.setEnv({ ...run.env, lastExitCode: status });
      run.status = status;
    }
  }, ['found in the current folder (cmd.exe) and along PATH with PATHEXT']);
}

/**
 * A script file that no command table lists (one the learner wrote with nano, Notepad or a
 * redirection): `./name` or a path in bash/zsh, `.\\name[.ps1|.cmd]` in PowerShell, `name[.cmd|.bat]`
 * or a path in cmd.exe (which also searches the current folder first).
 */
/** A [bool] on the success stream: `if (Test-Path x)` tests the value, not the text "False". */
function outBool(run: Run, value: boolean): void {
  run.outObjects([toPs(value)], () => `${value ? 'True' : 'False'}\n`);
}

export function scriptFileCommand(run: Run, name: string): CommandDef | undefined {
  const isFile = (p: string | undefined) => p !== undefined && lookup(run.vfs, p)?.node.kind === 'file';
  if (run.dialect === 'bash' || run.dialect === 'zsh') {
    if (!name.includes('/')) return undefined;
    return isFile(run.resolve(name)) ? posixScriptCommand(name) : undefined;
  }
  const abs = run.resolve(name);
  if (abs === undefined) return undefined;
  const hasExt = /\.\w+$/.test(name);
  if (run.dialect === 'pwsh') {
    if (!/[\\/]/.test(name)) return undefined;
    const exts = hasExt ? [''] : ['.ps1', '.cmd', '.bat'];
    return exts.some((e) => isFile(abs + e) && /\.(ps1|cmd|bat)$/i.test(abs + e)) ? psScriptCommand(name) : undefined;
  }
  const exts = hasExt ? [''] : ['.cmd', '.bat'];
  return exts.some((e) => isFile(abs + e) && /\.(cmd|bat)$/i.test(abs + e)) ? batchCommand(name) : undefined;
}

export function scriptPosix(): Record<string, CommandDef> {
  const t: Record<string, CommandDef> = {
    bash: shellInterpreter('bash'),
    sh: shellInterpreter('sh'),
    zsh: shellInterpreter('zsh'),
    source: sourceCommand('source'),
    '.': sourceCommand('.'),
    exec: execCommand(),
    test: testCommand('test'),
    '[': testCommand('['),
  };
  for (const n of new Set([...POSIX_SCRIPTS, ...fixtureScriptNames().posix])) t[`./${n}`] = posixScriptCommand(`./${n}`);
  for (const n of fixtureBinPrograms().posix) t[n] = t[n] ?? posixPathProgram(n);
  return t;
}

export function scriptPwsh(opts: { writeHost: boolean; testPath: boolean }): Record<string, CommandDef> {
  const t: Record<string, CommandDef> = {
    'get-executionpolicy': getExecutionPolicy(),
    'set-executionpolicy': setExecutionPolicy(),
    '.': psDotSource(),
  };
  if (opts.testPath) t['test-path'] = testPath();
  if (opts.writeHost) t['write-host'] = writeHost();
  const found = fixtureScriptNames();
  const psNames = [...new Set([...PS_SCRIPTS, ...found.ps])];
  const batchNames = [...new Set([...BATCH_SCRIPTS, ...found.batch])];
  for (const n of [...psNames, ...batchNames]) {
    for (const prefix of ['.\\', './']) {
      t[`${prefix}${n}`] = psScriptCommand(`${prefix}${n}`);
      const stem = n.replace(/\.\w+$/, '');
      if (!t[`${prefix}${stem}`]) t[`${prefix}${stem}`] = psScriptCommand(`${prefix}${stem}`);
    }
  }
  for (const n of psNames) t[n] = psBareScript(n);
  for (const n of fixtureBinPrograms().windows) {
    t[n] = t[n] ?? windowsPathProgram(n);
    t[`${n}.cmd`] = t[`${n}.cmd`] ?? windowsPathProgram(`${n}.cmd`);
  }
  return t;
}

export function scriptCmd(): Record<string, CommandDef> {
  const t: Record<string, CommandDef> = {};
  const found = fixtureScriptNames();
  for (const n of new Set([...BATCH_SCRIPTS, ...found.batch])) {
    const stem = n.replace(/\.\w+$/, '');
    t[n] = batchCommand(n);
    t[stem] = t[stem] ?? batchCommand(stem);
    t[`.\\${n}`] = batchCommand(`.\\${n}`);
  }
  for (const n of new Set([...PS_SCRIPTS, ...found.ps])) t[n] = batchCommand(n);
  for (const n of fixtureBinPrograms().windows) {
    t[n] = windowsPathProgram(n);
    t[`${n}.cmd`] = windowsPathProgram(`${n}.cmd`);
  }
  return t;
}

