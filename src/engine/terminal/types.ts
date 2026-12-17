/**
 * Types for the terminal engine: virtual filesystem, parser, profiles, session state and events.
 * Pure data. No DOM, no clocks, no randomness.
 */
import type { ShellProfileId, VerificationStatus } from '../shared/types.ts';
import type { World } from './world/types.ts';

export type { ShellProfileId, VerificationStatus };
export type { World };

/** Half-open character range [start, end) in the submitted line. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

// ───────────────────────────── Virtual filesystem ─────────────────────────────

/** One entry of a simplified Windows ACL (icacls level): principal, rights and inheritance flags. */
export interface AclEntry {
  /** e.g. `LAB\\user`, `BUILTIN\\Administrators`, `NT AUTHORITY\\SYSTEM`. */
  readonly principal: string;
  /** icacls simple rights: F (full), M (modify), RX (read & execute), R (read), W (write). */
  readonly rights: 'F' | 'M' | 'RX' | 'R' | 'W';
  /** Inheritance flags as icacls prints them, e.g. `(OI)(CI)`. Empty for none. */
  readonly inheritance?: string;
  /** True when the entry is inherited from the parent (`(I)`). */
  readonly inherited?: boolean;
  readonly deny?: boolean;
}

/**
 * Per-node metadata. Every field is optional: `statNode` (vfs.ts) fills documented defaults
 * (files 0644, folders 0755, owner `user`, the fixture timestamp, no attributes).
 */
export interface NodeMeta {
  /** POSIX permission bits, e.g. 0o755. */
  readonly mode?: number;
  readonly owner?: string;
  readonly group?: string;
  /** Last modification, `YYYY-MM-DD HH:mm` (fictional, fixed). */
  readonly mtime?: string;
  /** Windows attributes, letters from `RHSA` (read-only, hidden, system, archive). */
  readonly attributes?: string;
  readonly acl?: readonly AclEntry[];
  /**
   * Apparent size in bytes of a placeholder file (a video, a database dump): its content is a short
   * stand-in. Dropped as soon as the content is rewritten.
   */
  readonly size?: number;
}

export interface VfsFile {
  readonly kind: 'file';
  readonly name: string;
  readonly content: string;
  readonly meta?: NodeMeta;
}

export interface VfsDir {
  readonly kind: 'dir';
  readonly name: string;
  readonly children: readonly VfsNode[];
  readonly meta?: NodeMeta;
}

/** A symbolic link. `target` is stored exactly as given (relative or absolute). */
export interface VfsLink {
  readonly kind: 'link';
  readonly name: string;
  readonly target: string;
  /** Windows: `symlink` (mklink, mklink /d) or `junction` (mklink /j). POSIX links are `symlink`. */
  readonly linkType?: 'symlink' | 'junction';
  readonly meta?: NodeMeta;
}

export type VfsNode = VfsFile | VfsDir | VfsLink;

export type PathStyle = 'posix' | 'windows';

/** Deterministic timestamp applied to every fixture entry. */
export interface FixtureTimestamp {
  /** YYYY-MM-DD */
  readonly date: string;
  /** HH:mm, 24-hour */
  readonly time: string;
}

export interface Vfs {
  readonly root: VfsDir;
  readonly style: PathStyle;
  readonly caseSensitive: boolean;
  /** Absolute home path in the profile's own notation. */
  readonly home: string;
  readonly timestamp: FixtureTimestamp;
}

// ───────────────────────────── Parser ─────────────────────────────

export interface WordToken {
  readonly kind: 'word';
  /** Value after quote removal and escape processing. */
  readonly value: string;
  /** Exact source text. */
  readonly raw: string;
  readonly span: Span;
  /** True when any part of the word was quoted. */
  readonly quoted: boolean;
  /** True when the word starts with an unquoted `~` that the shell would expand. */
  readonly tilde: boolean;
  /**
   * Structure kept for expansion at execution time: literal text with its quoting, and variable
   * references. Absent on synthetic tokens and on words that need no expansion.
   */
  readonly parts?: readonly WordPart[];
  /** PowerShell: the word is a `{ ... }` script block (raw text in `value`, braces excluded). */
  readonly scriptBlock?: boolean;
  /**
   * PowerShell: the value of an evaluated expression argument (`(Get-Date).AddDays(-30)`, a loop variable).
   * `value` holds its string form; cmdlets that take objects read this instead.
   */
  readonly psValue?: unknown;
}

export type WordPart =
  /** `quote` records how the text was written: escaped characters count as `single` (literal). */
  | { readonly kind: 'text'; readonly text: string; readonly quote: 'none' | 'single' | 'double' }
  | { readonly kind: 'var'; readonly name: string; readonly quote: 'none' | 'double'; readonly raw: string };

export interface OpToken {
  readonly kind: 'op';
  readonly op: string;
  readonly span: Span;
}

export type Token = WordToken | OpToken;

export interface CommandAst {
  readonly name: WordToken;
  readonly args: readonly WordToken[];
  readonly raw: string;
}

export type RedirectOp =
  | '>'
  | '>>'
  | '<'
  /** fd duplication, e.g. `2>&1` (fd 2 → wherever fd 1 points) or `>&2`. */
  | '>&'
  /** bash `&>` / `&>>`, PowerShell `*>` / `*>>`: every stream. */
  | '&>'
  | '&>>';

export interface Redirect {
  /** Source stream: 1 stdout, 2 stderr, 0 stdin; 'all' for `&>` / `*>`; PowerShell 3–6 are kept as numbers. */
  readonly fd: number | 'all';
  readonly op: RedirectOp;
  /** File operand (null for an fd duplication). */
  readonly target: WordToken | null;
  /** For `>&`: the fd the source is duplicated onto. */
  readonly dupFd?: number;
  /** Exact source text, e.g. `2>>`. */
  readonly text: string;
  readonly span: Span;
}

export interface Assignment {
  readonly name: string;
  readonly value: WordToken | null;
  readonly span: Span;
}

/** One simple command: prefix assignments, a name with arguments, and its redirections. */
export interface SimpleCommand {
  readonly assignments: readonly Assignment[];
  /** Absent for a bare assignment line (`X=1`) or a redirection-only line (`> file`). */
  readonly name?: WordToken;
  readonly args: readonly WordToken[];
  readonly redirects: readonly Redirect[];
  /** Raw source text of the whole simple command. */
  readonly raw: string;
  /** cmd.exe: raw text after the command name up to the first redirection or operator (spaces kept). */
  readonly argText: string;
  readonly span: Span;
}

export interface Pipeline {
  readonly commands: readonly SimpleCommand[];
  readonly span: Span;
}

/** Operator that follows a pipeline in a list. `&` is background (POSIX, PowerShell) or a sequencer (cmd). */
export type ListOp = '&&' | '||' | ';' | '&';

export interface ListItem {
  readonly pipeline: Pipeline;
  /** Operator written after this pipeline, null for the last one. */
  readonly op: ListOp | null;
}

export interface CommandList {
  readonly items: readonly ListItem[];
  readonly raw: string;
}

export type ParseResult =
  | { readonly kind: 'empty' }
  /** Exactly one simple command with no redirection, assignment or operator (kept for compatibility). */
  | { readonly kind: 'command'; readonly command: CommandAst }
  /** Anything else the grammar covers: pipelines, chaining, redirections, assignments, background. */
  | { readonly kind: 'list'; readonly list: CommandList }
  /** The simulated shell itself would reject this line. */
  | { readonly kind: 'syntax-error'; readonly message: string; readonly span: Span }
  /** Valid shell syntax that the simulator does not cover yet. */
  | { readonly kind: 'unsupported'; readonly reason: string; readonly span: Span };

export interface LexRules {
  readonly singleQuotes: boolean;
  readonly doubleQuotes: boolean;
  /** Escape character outside quotes (and inside double quotes for the quote char itself). */
  readonly escapeChar: '\\' | '`' | '^' | null;
  readonly tilde: boolean;
  /** Variable syntax: `$NAME` for POSIX and PowerShell, `%NAME%` for cmd (expanded over the whole line first). */
  readonly variableSyntax: 'dollar' | 'percent';
  /** Characters the shell itself expands as wildcards when unquoted (POSIX only; cmdlets and cmd commands match their own). */
  readonly globChars: string;
  readonly unclosedQuote: 'continuation' | 'tolerate';
  /** Shell name used in syntax-error messages. */
  readonly shellName: 'bash' | 'zsh' | 'cmd' | 'pwsh';
}

// ───────────────────────────── Events ─────────────────────────────

export type ErrorCode =
  | 'command-not-found'
  | 'no-such-path'
  | 'not-a-directory'
  | 'is-a-directory'
  | 'already-exists'
  | 'too-many-arguments'
  | 'invalid-option'
  | 'unknown-parameter'
  | 'oldpwd-unset'
  | 'syntax-error'
  | 'no-match'
  | 'not-empty'
  | 'permission-denied'
  | 'same-file'
  | 'into-itself'
  | 'omitted-directory'
  | 'type-conflict'
  | 'no-such-process'
  | 'redirect-failed'
  | 'glob-no-match'
  | 'usage';

export interface SearchFileResult {
  readonly path: string;
  /** 1-based line numbers selected by the search (after inversion when `-v`). */
  readonly matchedLines: readonly number[];
  /** Number of occurrences of the pattern across the file (not lines). */
  readonly occurrences: number;
  readonly totalLines: number;
}

export type TerminalEvent =
  | { readonly type: 'output'; readonly stream: 'stdout' | 'stderr'; readonly text: string }
  | { readonly type: 'cwd-changed'; readonly from: string; readonly to: string }
  | { readonly type: 'cwd-unchanged'; readonly attempted: string; readonly reason: string }
  | { readonly type: 'listing'; readonly dir: string; readonly entries: readonly string[] }
  | { readonly type: 'path-resolved'; readonly token: string; readonly path: string; readonly span: Span }
  /** Filesystem mutation. `created` is always present (possibly empty); the other lists only when non-empty. */
  | {
      readonly type: 'fs-changed';
      readonly created: readonly string[];
      readonly removed?: readonly string[];
      readonly modified?: readonly string[];
      readonly moved?: readonly { readonly from: string; readonly to: string }[];
    }
  | { readonly type: 'error'; readonly code: ErrorCode; readonly message: string }
  | { readonly type: 'unsupported'; readonly reason: string; readonly span?: Span }
  | { readonly type: 'cleared' }
  | { readonly type: 'exit'; readonly status: number }
  | { readonly type: 'prompt'; readonly text: string }
  /** A location command printed the working directory. */
  | { readonly type: 'location-shown'; readonly path: string }
  /** A file's content was printed in full. */
  | { readonly type: 'file-read'; readonly path: string; readonly lineCount: number }
  /** A text search ran: records kept per file. */
  | {
      readonly type: 'search';
      readonly pattern: string;
      readonly ignoreCase: boolean;
      readonly invert: boolean;
      readonly countOnly: boolean;
      readonly files: readonly SearchFileResult[];
    }
  /** bash/zsh history expansion (`!!`, `!n`, `!prefix`) rewrote the submitted line before it ran. */
  | { readonly type: 'history-expansion'; readonly typed: string; readonly expanded: string }
  /** The submitted line was a recalled history entry, edited before Enter. */
  | { readonly type: 'history-edit'; readonly original: string; readonly revised: string }
  // ── Shell language ──
  /** One simple command ran (after expansion). `name` is the canonical command, `argv` the expanded arguments. */
  | { readonly type: 'command'; readonly name: string; readonly invokedAs: string; readonly argv: readonly string[]; readonly status: number }
  /** A multi-stage pipeline started; stages are the canonical command names. */
  | { readonly type: 'pipeline'; readonly stages: readonly string[] }
  /** A redirection was applied. `target` is an absolute path, or `null-device` / `stdout` / `stderr`. */
  | {
      readonly type: 'stream-redirected';
      readonly stream: 'stdout' | 'stderr' | 'all' | 'stdin' | 'other';
      readonly op: string;
      readonly target: string;
      readonly mode: 'truncate' | 'append' | 'read' | 'merge' | 'discard';
    }
  /** A list operator decided whether the next pipeline ran. */
  | { readonly type: 'chain'; readonly op: ListOp; readonly ran: boolean; readonly previousStatus: number }
  /** A word was expanded by the shell before the command saw it. */
  | { readonly type: 'expansion'; readonly kind: 'variable' | 'glob' | 'tilde' | 'alias' | 'brace'; readonly source: string; readonly result: readonly string[] }
  /** A variable, alias or persisted setting changed. `value` null means removed. */
  | {
      readonly type: 'env-changed';
      readonly name: string;
      readonly value: string | null;
      readonly scope: 'shell' | 'exported' | 'command' | 'pwsh' | 'user' | 'alias';
    }
  /** A command asked a question on the terminal (confirmation, password). The answer is never stored. */
  | { readonly type: 'question'; readonly text: string; readonly secret: boolean }
  /** A confirmation was answered. */
  | { readonly type: 'answered'; readonly accepted: boolean; readonly secret: boolean }
  /** A simulator note that is not an unsupported construct (e.g. "any password is accepted here"). */
  | { readonly type: 'simulator-note'; readonly text: string }
  /** Node metadata changed (chmod, chown, attrib, icacls, touch). */
  | { readonly type: 'meta-changed'; readonly path: string; readonly field: 'mode' | 'owner' | 'group' | 'mtime' | 'attributes' | 'acl'; readonly value: string }
  // ── Processes and jobs ──
  | { readonly type: 'job-started'; readonly id: number; readonly pid: number; readonly command: string; readonly background: boolean }
  | { readonly type: 'job-changed'; readonly id: number; readonly pid: number; readonly state: JobState }
  | {
      readonly type: 'process-signal';
      readonly pid: number;
      readonly signal: string;
      readonly outcome: 'terminated' | 'killed' | 'stopped' | 'continued' | 'ignored' | 'no-such-process' | 'not-permitted';
    }
  /** A process handled SIGTERM and cleaned up after itself. */
  | { readonly type: 'cleanup'; readonly pid: number; readonly removed: readonly string[] }
  // ── World slices ──
  | { readonly type: 'service-changed'; readonly unit: string; readonly active: string; readonly enabled: string }
  | { readonly type: 'remote-session'; readonly host: string; readonly action: 'connected' | 'closed' | 'host-key-added' }
  | { readonly type: 'git-changed'; readonly repo: string; readonly action: string; readonly ref?: string }
  | { readonly type: 'package-changed'; readonly manager: string; readonly name: string; readonly action: 'installed' | 'removed' | 'upgraded' }
  | { readonly type: 'container-changed'; readonly name: string; readonly status: string }
  | { readonly type: 'privilege'; readonly action: 'sudo' | 'elevated' | 'dropped'; readonly user: string }
  /** The shell session ended (`exit` on the local machine). */
  | { readonly type: 'session-closed' }
  /** A text editor (nano, Notepad) opened, saved, failed to save or closed. */
  | {
      readonly type: 'editor';
      readonly editor: EditorKind;
      readonly action: 'opened' | 'saved' | 'save-failed' | 'closed';
      readonly path: string;
      readonly message?: string;
    };

export type TerminalEventOf<T extends TerminalEvent['type']> = Extract<TerminalEvent, { type: T }>;
export type PathResolvedEvent = TerminalEventOf<'path-resolved'>;

// ───────────────────────────── Session ─────────────────────────────

export interface TranscriptLine {
  readonly kind: 'prompt' | 'input' | 'stdout' | 'stderr';
  readonly text: string;
}

export type JobState = 'running' | 'stopped' | 'done' | 'terminated' | 'killed';

/** A question a command is waiting on (rm -i, rd /s, sudo password, ssh host key…). */
export interface PendingQuestion {
  /** The submitted line being executed; it is replayed with the answers so far (deterministic). */
  readonly line: string;
  /** Answers given so far. Secret answers are stored as a placeholder, never as typed. */
  readonly answers: readonly string[];
  readonly text: string;
  readonly secret: boolean;
  /** State before the line started (the replay base). */
  readonly base: TerminalState;
  /** How many events of the replay were already shown. */
  readonly shownEvents: number;
}

export interface TerminalState {
  readonly profile: ShellProfileId;
  readonly fixtureId: string;
  readonly vfs: Vfs;
  /** Working directory as the shell reports it (typed case on case-insensitive profiles). */
  readonly cwd: string;
  /** Previous working directory (`cd -`), null until the first change. */
  readonly prevCwd: string | null;
  readonly history: readonly string[];
  /** Index into `history` while recalling with ↑/↓; null when editing the draft. */
  readonly historyIndex: number | null;
  /** Draft saved when ↑ is first pressed; restored by ↓. */
  readonly draft: string;
  readonly transcript: readonly TranscriptLine[];
  readonly lastStatus: number;
  /** Number of submitted lines, including empty ones. */
  readonly steps: number;
  /** The simulated machine around the shell: environment, identity, processes, services, network, git… */
  readonly world: World;
  /** A command is waiting for an answer on the next line. */
  readonly pending: PendingQuestion | null;
  /** `exit` closed the local session. */
  readonly closed: boolean;
  /** A text editor holds the terminal (nano) or covers it (Notepad); null at the shell prompt. */
  readonly editor: EditorState | null;
}

export type EditorKind = 'nano' | 'notepad';

/**
 * An open text editor. Keys are modelled as lines when typed at the simulator's input (`^O`, `^X`,
 * `^S`, `^W`, answers to the editor's questions; any other line is added at the end of the text), and
 * the full-screen view edits `text` directly.
 */
export interface EditorState {
  readonly kind: EditorKind;
  /** Absolute path of the file ('' for a nano buffer opened without a name). */
  readonly path: string;
  /** Name as typed on the command line (shown in the title). */
  readonly name: string;
  /** Folder the editor was started in (relative names at nano's File Name to Write prompt). */
  readonly cwd: string;
  readonly text: string;
  /** Text as last read or written: the buffer is modified when `text` differs from it. */
  readonly saved: string;
  /** Started with root or administrator rights (sudo nano, Notepad from an elevated prompt). */
  readonly privileged: boolean;
  /** Question in progress: nano's file name and save-on-exit questions, Notepad's save-on-close. */
  readonly prompt: 'write-name' | 'save-modified' | 'close-unsaved' | null;
  /** Close the editor once the pending write succeeds (^X, then Y). */
  readonly exitAfterWrite: boolean;
  /** Status line (nano) or message box (Notepad); '' when none. */
  readonly message: string;
}

// ───────────────────────────── Profiles ─────────────────────────────

export type CommandKind = 'builtin' | 'external' | 'internal' | 'cmdlet' | 'alias';

export interface CommandMeta {
  readonly name: string;
  readonly kind: CommandKind;
  readonly verification: VerificationStatus;
  /** Behaviour deliberately left out of the simulation. */
  readonly omitted: readonly string[];
  readonly aliases?: readonly string[];
}

export interface ProfileMeta {
  readonly id: ShellProfileId;
  readonly os: string;
  readonly shell: string;
  readonly shellVersion: string;
  readonly terminalHost: string;
  readonly lineEditor: string;
  readonly locale: string;
  readonly encoding: string;
  readonly width: 80;
  readonly height: 24;
  readonly promptDefinition: string;
  readonly home: string;
  readonly caseRule: 'sensitive' | 'insensitive';
  readonly pathStyle: PathStyle;
  readonly commands: readonly CommandMeta[];
  /** Global omissions that apply to the whole profile. */
  readonly omitted: readonly string[];
}
