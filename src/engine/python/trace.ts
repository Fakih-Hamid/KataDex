/**
 * The execution trace: one entry per executed line (plus call / return / exception / end events).
 * The UI derives everything it draws (frames, objects, console, current line) from these entries.
 */

/** A value as drawn: scalars inline, compound objects by heap id. */
export type ValueSnap =
  | { readonly k: 'prim'; readonly type: 'int' | 'float' | 'str' | 'bool' | 'NoneType'; readonly text: string }
  | { readonly k: 'ref'; readonly id: number }
  | { readonly k: 'other'; readonly type: string; readonly text: string };

/** A named slot of a class or an instance. */
export interface AttrSnap {
  readonly name: string;
  readonly value: ValueSnap;
}

export type HeapSnap =
  /** `kind` names a collections type drawn as a list (`deque`). */
  | { readonly id: number; readonly type: 'list' | 'tuple'; readonly items: readonly ValueSnap[]; readonly kind?: string }
  /** `kind` names a collections type drawn as a dict (`Counter`, `defaultdict`). */
  | { readonly id: number; readonly type: 'dict'; readonly entries: readonly { readonly key: ValueSnap; readonly value: ValueSnap }[]; readonly kind?: string }
  | { readonly id: number; readonly type: 'range'; readonly text: string }
  | { readonly id: number; readonly type: 'function'; readonly name: string; readonly signature: string }
  /** A program class: its parent class name, class attributes (not methods) and method names. */
  | { readonly id: number; readonly type: 'class'; readonly name: string; readonly base: string | null; readonly attrs: readonly AttrSnap[]; readonly methods: readonly string[] }
  /** An instance: its class name and instance attributes. */
  | { readonly id: number; readonly type: 'instance'; readonly cls: string; readonly attrs: readonly AttrSnap[] };

export interface FrameSnap {
  /** `<module>` for the global frame, else the function name. */
  readonly name: string;
  /** Set while a class body runs (`name` is then the class name). */
  readonly classBody?: true;
  readonly line: number;
  readonly vars: readonly { readonly name: string; readonly value: ValueSnap }[];
  /** Set on the `return` event of this frame. */
  readonly ret?: ValueSnap;
}

export type TraceEvent = 'line' | 'call' | 'return' | 'exception' | 'end';

export interface TraceStep {
  /** 1-based line about to run (`line`), entered (`call`), returning, raising, or last run (`end`). */
  readonly line: number;
  readonly event: TraceEvent;
  /** Outermost (global) frame first. */
  readonly frames: readonly FrameSnap[];
  /** Objects reachable from the frames, in reachability order. Ids are display ids (#1, #2…). */
  readonly heap: readonly HeapSnap[];
  /** Length of stdout printed so far (slice the run's stdout). */
  readonly stdoutLen: number;
}

export interface ErrorInfo {
  /** Python exception class, e.g. `TypeError`. */
  readonly type: string;
  readonly message: string;
  /** The traceback's last line exactly as CPython 3.12 prints it. */
  readonly lastLine: string;
  /** The line that raised (1-based). */
  readonly line: number;
  /** Full traceback text (without carets). */
  readonly traceback: string;
  /** Call stack at the raise point, outermost first (empty for syntax errors). */
  readonly frames: readonly { readonly name: string; readonly line: number }[];
}

export interface StopInfo {
  readonly kind: 'steps' | 'work' | 'size' | 'unsupported' | 'input' | 'recursion';
  /** For `unsupported`: the feature outside the lab. */
  readonly what: string;
  readonly line: number;
}

export interface RunResult {
  /** No exception, no stop. */
  readonly ok: boolean;
  readonly stdout: string;
  readonly trace: readonly TraceStep[];
  /** Only the first steps were recorded (the program kept running to its end or budget). */
  readonly truncated: boolean;
  readonly error: ErrorInfo | null;
  readonly stop: StopInfo | null;
  /** repr() of every global name at the end (or when the program stopped). */
  readonly vars: Readonly<Record<string, string>>;
  /** Executed steps (lines), for the budget. */
  readonly steps: number;
}
