/**
 * Execution context handed to command implementations. Collects events and the next state.
 *
 * Streams: `out()` / `err()` write to the command's current stdout / stderr *sink*: the terminal (an
 * `output` event), a buffer (a pipe or a file redirection, flushed by the interpreter) or the null device.
 * `stdin` holds piped or redirected input text (null = the keyboard, which commands must not wait on).
 * PowerShell cmdlets may emit objects with `outObjects()`; they travel through pipes as objects and are
 * formatted only when they reach the terminal or a file.
 *
 * Questions: `ask()` / `confirm()` print a question and read the next submitted line. The session
 * replays the whole line with the answers given so far (commands are deterministic), so no closure is
 * ever stored in state. Secret answers (passwords) are never kept: a placeholder is stored instead.
 */
import type { ShellProfileId } from '../shared/types.ts';
import type { Dialect } from './expand.ts';
import type { PsObject } from './pwsh-objects.ts';
import { formatObjects } from './pwsh-objects.ts';
import type { EditorState, ErrorCode, TerminalEvent, TerminalState, Vfs, VfsNode, WordToken } from './types.ts';
import { canonicalize, lookup, resolvePath, type FollowedLookup } from './vfs.ts';
import * as envOps from './world/env.ts';
import type { EnvSlice, World } from './world/types.ts';

/** A terminal sink remembers which stream it shows (`>&2` sends stdout text to the stderr stream). */
export type Sink = { readonly kind: 'terminal'; readonly stream?: 'stdout' | 'stderr' } | { readonly kind: 'buffer'; readonly id: number } | { readonly kind: 'null' };
export const TERMINAL: Sink = { kind: 'terminal', stream: 'stdout' };
export const TERMINAL_ERR: Sink = { kind: 'terminal', stream: 'stderr' };
export const NULL_SINK: Sink = { kind: 'null' };

/** Thrown by `ask()` when the line needs an answer that has not been typed yet. */
export class NeedInput {
  constructor(
    readonly text: string,
    readonly secret: boolean,
  ) {}
}

/** Placeholder stored instead of a secret answer. */
export const SECRET_PLACEHOLDER = '\u0000secret';

export interface LongRunning {
  readonly name: string;
  readonly command: string;
  readonly handlesTerm?: boolean;
  readonly lockFile?: string;
}

const DISPLAY_EVENTS = new Set<TerminalEvent['type']>(['listing', 'location-shown', 'file-read']);

export function dialectOf(profile: ShellProfileId): Dialect {
  return profile === 'linux-bash' ? 'bash' : profile === 'macos-zsh' ? 'zsh' : profile === 'windows-pwsh' ? 'pwsh' : 'cmd';
}

export class Run {
  readonly events: TerminalEvent[] = [];
  status = 0;
  cleared = false;
  vfs: Vfs;
  cwd: string;
  prevCwd: string | null;
  readonly history: readonly string[];
  readonly tildeExpansion: boolean;
  world: World;
  /** Profile whose dialect runs this line (linux-bash while connected to a remote host). */
  readonly profile: ShellProfileId;
  /** The learner's own profile. */
  readonly localProfile: ShellProfileId;
  readonly dialect: Dialect;
  /** Status of the previous command (for `$?` before this command sets its own). */
  previousStatus: number;
  /** Piped or redirected input text; null when reading from the keyboard. */
  stdin: string | null = null;
  /** PowerShell objects arriving through a pipe; null for text input or no input. */
  inputObjects: readonly PsObject[] | null = null;
  stdout: Sink = TERMINAL;
  stderr: Sink = TERMINAL_ERR;
  /** Buffers for pipes and file redirections, by id. */
  readonly buffers: string[] = [];
  readonly objectBuffers: (PsObject[] | null)[] = [];
  /** Answers to questions, consumed in order by `ask()`. */
  readonly answers: readonly string[];
  private answerIndex = 0;
  /** `NAME=value cmd`: variables visible to the current command only. */
  commandEnv: Readonly<Record<string, string>> = {};
  /** Set by a command that keeps running (sleep, tail -f, a server). */
  longRunning: LongRunning | null = null;
  /** Script files being run (nested): a long-running program inside one holds the script, which stops there. */
  scriptDepth = 0;
  /** Standard input handed to the first command of a line run with `execute(line, { stdin })`. */
  forwardStdin: string | null = null;
  /** A prompt line is being run under set -e/-u/-o pipefail (its commands must not be routed again). */
  inOptionLine = false;
  /** Re-entrant execution of a line with this context (set by the interpreter). */
  executor: ((run: Run, line: string) => void) | null = null;
  /** Session ended by `exit`. */
  closed = false;
  /** A text editor opened by this line (nano, notepad): it holds the terminal until it closes. */
  editor: EditorState | null = null;
  /**
   * PowerShell values of this line: evaluated `( … )` placeholders and loop variables (lower-case names).
   * `text` is the string form shown when the value is used as text.
   */
  readonly psValues = new Map<string, { readonly value: unknown; readonly text: string }>();

  constructor(state: TerminalState, tildeExpansion: boolean, opts: { profile?: ShellProfileId; answers?: readonly string[] } = {}) {
    this.vfs = state.vfs;
    this.cwd = state.cwd;
    this.prevCwd = state.prevCwd;
    this.history = state.history;
    this.tildeExpansion = tildeExpansion;
    this.world = state.world;
    this.localProfile = state.profile;
    this.profile = opts.profile ?? state.profile;
    this.dialect = dialectOf(this.profile);
    this.previousStatus = state.lastStatus;
    this.answers = opts.answers ?? [];
  }

  // ───────────── Streams ─────────────

  private write(sink: Sink, stream: 'stdout' | 'stderr', text: string): void {
    if (text === '') return;
    if (sink.kind === 'terminal') this.events.push({ type: 'output', stream: sink.stream ?? stream, text });
    else if (sink.kind === 'buffer') this.buffers[sink.id] = (this.buffers[sink.id] ?? '') + text;
  }

  out(text: string): void {
    this.write(this.stdout, 'stdout', text);
  }

  err(text: string): void {
    this.write(this.stderr, 'stderr', text);
  }

  /** True when stdout reaches the terminal (not a pipe, a file or the null device). */
  get stdoutIsTerminal(): boolean {
    return this.stdout.kind === 'terminal';
  }

  /** Allocate a buffer sink (pipes, redirections). */
  newBuffer(): Sink {
    this.buffers.push('');
    this.objectBuffers.push(null);
    return { kind: 'buffer', id: this.buffers.length - 1 };
  }

  /**
   * PowerShell: emit objects. Through a pipe they stay objects; at the terminal or in a file they are
   * formatted with `format` (or the default table/list view).
   */
  outObjects(objects: readonly PsObject[], format?: (objs: readonly PsObject[]) => string): void {
    if (this.stdout.kind === 'buffer' && this.objectBuffers[this.stdout.id] !== undefined && this.pipeTarget === this.stdout.id) {
      this.objectBuffers[this.stdout.id] = [...(this.objectBuffers[this.stdout.id] ?? []), ...objects];
      return;
    }
    this.out(format ? format(objects) : formatObjects(objects));
  }

  /** Buffer id of the pipe feeding the next stage (objects are only kept for pipes, not files). */
  pipeTarget: number | null = null;

  /** Input as lines (stdin text or the string form of piped objects). */
  inputLines(): string[] | null {
    if (this.inputObjects) return this.inputObjects.map((o) => o.text ?? Object.values(o.props).join(' '));
    if (this.stdin === null) return null;
    const lines = this.stdin.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    return lines;
  }

  error(code: ErrorCode, message: string): void {
    this.events.push({ type: 'error', code, message });
  }

  emit(event: TerminalEvent): void {
    // "Printed" events only count when the text actually reached the screen.
    if (DISPLAY_EVENTS.has(event.type) && this.stdout.kind !== 'terminal') return;
    this.events.push(event);
  }

  unsupported(reason: string, token?: WordToken): void {
    this.events.push(token ? { type: 'unsupported', reason, span: token.span } : { type: 'unsupported', reason });
  }

  note(text: string): void {
    this.events.push({ type: 'simulator-note', text });
  }

  // ───────────── Questions ─────────────

  /** Ask a question on the terminal and return the typed answer (throws `NeedInput` until it is typed). */
  ask(text: string, opts: { secret?: boolean } = {}): string {
    const secret = opts.secret ?? false;
    this.events.push({ type: 'question', text, secret });
    if (this.answerIndex < this.answers.length) {
      const answer = this.answers[this.answerIndex] ?? '';
      this.answerIndex += 1;
      this.events.push({ type: 'answered', accepted: true, secret });
      return answer;
    }
    this.events.pop();
    throw new NeedInput(text, secret);
  }

  /** Yes/no question: true for `y`/`yes` (case-insensitive), as rm/cp/mv/rd/del read them. */
  confirm(text: string, accept: (answer: string) => boolean = (a) => /^y(es)?$/i.test(a.trim())): boolean {
    const before = this.events.length;
    const answer = this.ask(text);
    const accepted = accept(answer);
    const last = this.events[this.events.length - 1];
    if (last && last.type === 'answered' && this.events.length > before) this.events[this.events.length - 1] = { ...last, accepted };
    return accepted;
  }

  // ───────────── Paths ─────────────

  /** Resolve a token to an absolute path; `undefined` when it names an unknown drive. */
  resolve(token: WordToken | string): string | undefined {
    const text = typeof token === 'string' ? token : token.value;
    const tilde = typeof token === 'string' ? this.tildeExpansion : this.tildeExpansion && token.tilde;
    const result = resolvePath(this.vfs, this.cwd, text, { tilde });
    return result.ok ? result.path : undefined;
  }

  lookupPath(absPath: string): FollowedLookup | undefined {
    return lookup(this.vfs, absPath);
  }

  /** Resolve and look up in one step. */
  find(token: WordToken | string): { path: string; found: FollowedLookup | undefined } | undefined {
    const path = this.resolve(token);
    if (path === undefined) return undefined;
    return { path, found: lookup(this.vfs, path) };
  }

  canonical(absPath: string): string {
    return canonicalize(this.vfs, absPath);
  }

  /** Move to `target` (already resolved and known to be a directory) and record the semantic event. */
  changeDirectory(target: string): void {
    const from = this.cwd;
    const canonicalTarget = this.canonical(target);
    this.prevCwd = this.cwd;
    this.cwd = target;
    this.events.push({ type: 'cwd-changed', from: this.canonical(from), to: canonicalTarget });
  }

  stay(attempted: string, reason: string): void {
    this.events.push({ type: 'cwd-unchanged', attempted, reason });
  }

  node(absPath: string): VfsNode | undefined {
    return lookup(this.vfs, absPath)?.node;
  }

  /** The simulation's "now" as `YYYY-MM-DD HH:mm` (new and modified files get this mtime). */
  get now(): string {
    return `${this.world.system.now.date} ${this.world.system.now.time.slice(0, 5)}`;
  }

  // ───────────── Environment ─────────────

  get windows(): boolean {
    return this.dialect === 'cmd' || this.dialect === 'pwsh';
  }

  get env(): EnvSlice {
    return this.world.env;
  }

  updateWorld(fn: (world: World) => World): void {
    this.world = fn(this.world);
  }

  setEnv(env: EnvSlice): void {
    this.world = { ...this.world, env };
  }

  /**
   * Value of a variable reference as the dialect reads it: `HOME`, `?`, `$`, `!`, `PWD`, `OLDPWD`
   * (POSIX); `env:Path`, `HOME`, `PWD`, `?`, `LASTEXITCODE`, user variables (PowerShell); `CD`,
   * `ERRORLEVEL` (cmd). Undefined when unset.
   */
  getVar(name: string): string | undefined {
    if (this.dialect === 'pwsh') {
      const lower = name.toLowerCase();
      const held = this.psValues.get(lower);
      if (held) return held.text;
      if (lower.startsWith('env:')) return envOps.getVar(this.env, name.slice(4), true)?.value;
      switch (lower) {
        case '?':
          return this.previousStatus === 0 ? 'True' : 'False';
        case 'lastexitcode':
          return this.env.lastExitCode === null ? '' : String(this.env.lastExitCode);
        case 'home':
          return this.vfs.home;
        case 'pwd':
          return this.cwd;
        case 'profile':
          return this.env.rcFile ?? '';
        case 'null':
          return '';
        case 'true':
          return 'True';
        case 'false':
          return 'False';
        case '$':
        case '^':
        case '_':
          return '';
        case 'pid':
          return String(this.world.procs.shellPid);
        case 'pshome':
          return 'C:\\Program Files\\PowerShell\\7';
        default:
          return envOps.getPsVar(this.env, name.replace(/^(global|script|local|private):/i, ''));
      }
    }
    if (this.dialect === 'cmd') {
      const upper = name.toUpperCase();
      if (upper === 'CD') return this.cwd;
      if (upper === 'ERRORLEVEL') return String(this.previousStatus);
      if (upper === 'DATE') return 'Sun 06/15/2025';
      if (upper === 'TIME') return `${this.world.system.now.time}.00`;
      return envOps.getVar(this.env, name, true)?.value;
    }
    if (name in this.commandEnv) return this.commandEnv[name];
    switch (name) {
      case '?':
        return String(this.previousStatus);
      case '$':
        return String(this.world.procs.shellPid);
      case '!':
        return this.world.procs.lastBackgroundPid === null ? '' : String(this.world.procs.lastBackgroundPid);
      case '#':
        return '0';
      case '0':
        return this.dialect === 'bash' ? '-bash' : '-zsh';
      case '@':
      case '*':
      case '-':
        return '';
      case 'PWD':
        return this.cwd;
      case 'OLDPWD':
        return this.prevCwd ?? undefined;
      default:
        if (/^\d$/.test(name)) return '';
        return envOps.getVar(this.env, name, false)?.value;
    }
  }

  /** Set a shell variable (POSIX `NAME=value`, cmd `set`, PowerShell `$env:NAME =`) and record the event. */
  setVar(name: string, value: string, opts: { exported?: boolean } = {}): void {
    if (this.dialect === 'pwsh' && !/^env:/i.test(name)) {
      this.setEnv(envOps.setPsVar(this.env, name, value));
      this.events.push({ type: 'env-changed', name, value, scope: 'pwsh' });
      return;
    }
    const bare = name.replace(/^env:/i, '');
    const exported = this.windows ? true : opts.exported;
    this.setEnv(envOps.setVar(this.env, bare, value, { caseInsensitive: this.windows, ...(exported !== undefined ? { exported } : {}) }));
    const flag = envOps.getVar(this.env, bare, this.windows)?.exported ?? false;
    this.events.push({ type: 'env-changed', name: bare, value, scope: flag ? 'exported' : 'shell' });
  }

  unsetVar(name: string): void {
    const bare = name.replace(/^env:/i, '');
    this.setEnv(envOps.unsetVar(this.env, bare, this.windows));
    this.events.push({ type: 'env-changed', name: bare, value: null, scope: 'shell' });
  }

  /** Environment a child process would receive (exported variables plus `NAME=value` prefixes). */
  childEnv(): Record<string, string> {
    return { ...envOps.exportedVars(this.env), ...this.commandEnv };
  }

  // ───────────── Programs that keep running ─────────────

  /** Declare that this command does not return on its own (sleep 100, tail -f, a server). */
  keepRunning(spec: LongRunning): void {
    this.longRunning = spec;
  }

  /** Run another line in this context (scripts, loops implemented by families). */
  execute(line: string, opts: { stdin?: string | null } = {}): void {
    if (!this.executor) throw new Error('Run.execute is only available inside the interpreter');
    // `sudo tee FILE` and friends: the inner command reads what was piped into the outer one.
    this.forwardStdin = opts.stdin ?? null;
    try {
      this.executor(this, line);
    } finally {
      this.forwardStdin = null;
    }
  }
}
