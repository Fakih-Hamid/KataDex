/**
 * Errors of the Python teaching interpreter.
 *
 * `PyError` is a Python exception (NameError, TypeError…) raised by the learner's program; its
 * message matches the last traceback line CPython 3.12 prints. `LabStop` is not Python: the lab
 * stopped the program (step budget, a value too large, a feature outside the teaching subset).
 */

/** Exception class hierarchy (child → parent) for the classes the lab knows. */
export const EXCEPTION_PARENT: Readonly<Record<string, string | null>> = {
  BaseException: null,
  Exception: 'BaseException',
  ArithmeticError: 'Exception',
  ZeroDivisionError: 'ArithmeticError',
  OverflowError: 'ArithmeticError',
  LookupError: 'Exception',
  IndexError: 'LookupError',
  KeyError: 'LookupError',
  NameError: 'Exception',
  UnboundLocalError: 'NameError',
  TypeError: 'Exception',
  ValueError: 'Exception',
  AttributeError: 'Exception',
  ImportError: 'Exception',
  ModuleNotFoundError: 'ImportError',
  AssertionError: 'Exception',
  RuntimeError: 'Exception',
  RecursionError: 'RuntimeError',
  NotImplementedError: 'RuntimeError',
  StopIteration: 'Exception',
  SyntaxError: 'Exception',
  IndentationError: 'SyntaxError',
  KeyboardInterrupt: 'BaseException',
};

export function isExceptionClass(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(EXCEPTION_PARENT, name);
}

/** True when `cls` is `base` or one of its subclasses. `extra` holds the program's own exception classes. */
export function exceptionMatches(cls: string, base: string, extra?: ReadonlyMap<string, string>): boolean {
  let c: string | null | undefined = cls;
  while (c !== null && c !== undefined) {
    if (c === base) return true;
    c = extra?.get(c) ?? EXCEPTION_PARENT[c];
  }
  return false;
}

/** A Python exception raised inside the learner's program. */
export class PyError extends Error {
  /** Line where it was raised (1-based); 0 when unknown yet (set by the interpreter). */
  line: number;
  /** Extra text CPython's traceback printer appends ("Did you mean: 'print'?"). */
  suggestion = '';
  /** For NameError / AttributeError: the missing name (used for suggestions). */
  missingName: string | undefined;
  /** Call stack at the raise point, outermost first (filled by the interpreter). */
  frames: { name: string; line: number }[] = [];
  /** The exception value's arguments as display strings (str(e)). */
  readonly pyType: string;
  readonly pyMessage: string;
  constructor(pyType: string, pyMessage: string, line = 0) {
    super(`${pyType}: ${pyMessage}`);
    this.pyType = pyType;
    this.pyMessage = pyMessage;
    this.line = line;
  }
  /** The traceback's last line, exactly as CPython prints it. */
  lastLine(): string {
    const msg = this.pyMessage === '' ? this.pyType : `${this.pyType}: ${this.pyMessage}`;
    return msg + this.suggestion;
  }
}

export type LabStopKind = 'steps' | 'work' | 'size' | 'unsupported' | 'input' | 'recursion';

/** The lab stopped the program; not a Python exception. */
export class LabStop extends Error {
  readonly kind: LabStopKind;
  /** For `unsupported`: what is not in the lab (e.g. "with blocks", "the os module"). */
  readonly what: string;
  line: number;
  constructor(kind: LabStopKind, what = '', line = 0) {
    super(`lab stop: ${kind} ${what}`);
    this.kind = kind;
    this.what = what;
    this.line = line;
  }
}

// ---- "Did you mean" suggestions: a port of CPython 3.12 traceback._compute_suggestion_error ----

const MOVE_COST = 2;
const CASE_COST = 1;
const MAX_STRING_SIZE = 40;
const MAX_CANDIDATE_ITEMS = 750;

function substitutionCost(a: string, b: string): number {
  if (a === b) return 0;
  if (a.toLowerCase() === b.toLowerCase()) return CASE_COST;
  return MOVE_COST;
}

export function levenshtein(a0: string, b0: string, maxCost: number): number {
  if (a0 === b0) return 0;
  let a = a0;
  let b = b0;
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  a = a.slice(pre);
  b = b.slice(pre);
  let post = 0;
  while (post < a.length && post < b.length && a[a.length - 1 - post] === b[b.length - 1 - post]) post++;
  a = a.slice(0, a.length - post);
  b = b.slice(0, b.length - post);
  if (a.length === 0 || b.length === 0) return MOVE_COST * (a.length + b.length);
  if (a.length > MAX_STRING_SIZE || b.length > MAX_STRING_SIZE) return maxCost + 1;
  if (b.length < a.length) [a, b] = [b, a];
  if ((b.length - a.length) * MOVE_COST > maxCost) return maxCost + 1;
  const row: number[] = [];
  for (let i = 1; i <= a.length; i++) row.push(i * MOVE_COST);
  let result = 0;
  for (let bi = 0; bi < b.length; bi++) {
    const bch = b[bi] ?? '';
    let distance = bi * MOVE_COST;
    result = distance;
    let minimum = Number.MAX_SAFE_INTEGER;
    for (let i = 0; i < a.length; i++) {
      const substitute = distance + substitutionCost(bch, a[i] ?? '');
      distance = row[i] ?? 0;
      const insertDelete = Math.min(result, distance) + MOVE_COST;
      result = Math.min(insertDelete, substitute);
      row[i] = result;
      if (result < minimum) minimum = result;
    }
    if (minimum > maxCost) return maxCost + 1;
  }
  return result;
}

/** The closest candidate CPython would suggest, or null. */
export function suggest(wrong: string, candidates: readonly string[]): string | null {
  if (candidates.length > MAX_CANDIDATE_ITEMS) return null;
  let best: string | null = null;
  let bestDistance = Number.MAX_SAFE_INTEGER;
  for (const c of candidates) {
    if (c === wrong) continue;
    let max = Math.floor(((c.length + wrong.length + 3) * MOVE_COST) / 6);
    max = Math.min(max, bestDistance - 1);
    const d = levenshtein(wrong, c, max);
    if (d > max) continue;
    if (best === null || d < bestDistance) {
      best = c;
      bestDistance = d;
    }
  }
  return best;
}
