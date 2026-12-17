/**
 * Runtime values of the teaching interpreter.
 *
 * Immutable scalars (None, bool, int, float, str) are plain values and are drawn inline, like
 * Python Tutor does. Mutable or compound objects (list, tuple, dict, functions, classes and their
 * instances) live on a heap
 * with a numeric id, so two names that refer to one list visibly share it.
 *
 * Limits (documented for learners in the lab notes): ints are exact (BigInt) up to ~4300 digits;
 * strings and lists stop at 100 000 items; floats are IEEE doubles like CPython's.
 */
import type { Expr, Param, Stmt } from './ast';

export type Value =
  | { readonly k: 'none' }
  | { readonly k: 'bool'; readonly v: boolean }
  | { readonly k: 'int'; readonly v: bigint }
  | { readonly k: 'float'; readonly v: number }
  | { readonly k: 'str'; readonly v: string }
  | { readonly k: 'ref'; readonly id: number }
  | { readonly k: 'builtin'; readonly name: string }
  | { readonly k: 'type'; readonly name: string }
  | { readonly k: 'method'; readonly self: Value; readonly name: string }
  | { readonly k: 'exc'; readonly cls: string; readonly args: readonly Value[] }
  | { readonly k: 'view'; readonly kind: 'keys' | 'values' | 'items'; readonly dict: number }
  | { readonly k: 'iter'; readonly kind: string; readonly items: readonly Value[]; pos: number }
  /** An imported module (math, random…). */
  | { readonly k: 'module'; readonly name: string }
  /** A method of a user class bound to its instance (`d.speak`). */
  | { readonly k: 'bound'; readonly self: Value; readonly fn: Value }
  /** `super()`: attribute lookup starts after class `cls` (a heap id). */
  | { readonly k: 'super'; readonly cls: number; readonly self: Value };

export interface DictEntry {
  key: Value;
  value: Value;
}

/** A scope: names → values. Functions record which names are local (static analysis). */
export interface Scope {
  readonly kind: 'module' | 'function' | 'comp' | 'class';
  readonly vars: Map<string, Value>;
  readonly locals: ReadonlySet<string>;
  readonly globalDecl: ReadonlySet<string>;
  readonly parent: Scope | null;
}

export type HeapObj =
  /** `kind: 'deque'` for collections.deque (a list with extra methods). */
  | { type: 'list'; items: Value[]; kind?: 'deque' | undefined }
  | { type: 'tuple'; items: Value[] }
  /** `kind` for the dict subclasses of collections; `factory` is defaultdict's default_factory. */
  | { type: 'dict'; map: Map<string, DictEntry>; kind?: 'Counter' | 'defaultdict' | undefined; factory?: Value | undefined }
  | { type: 'range'; start: bigint; stop: bigint; step: bigint }
  /** A class defined by the program. `base` is the heap id of its parent class (single inheritance). */
  | { type: 'class'; name: string; base: number | null; attrs: Map<string, Value> }
  /** An instance of a program class: `cls` is the class's heap id. */
  | { type: 'instance'; cls: number; attrs: Map<string, Value> }
  | {
      type: 'function';
      name: string;
      /** `Dog.speak` for a method (set when its class is created). */
      qualname?: string | undefined;
      /** Heap id of the class whose body defined it (for `super()`). */
      owner?: number | undefined;
      params: readonly Param[];
      defaults: readonly (Value | undefined)[];
      body: readonly Stmt[] | null;
      expr: Expr | null;
      closure: Scope;
      locals: ReadonlySet<string>;
      globalDecl: ReadonlySet<string>;
      line: number;
    };

export const NONE: Value = { k: 'none' };
export const TRUE: Value = { k: 'bool', v: true };
export const FALSE: Value = { k: 'bool', v: false };
export const int = (v: bigint | number): Value => ({ k: 'int', v: typeof v === 'bigint' ? v : BigInt(v) });
export const float = (v: number): Value => ({ k: 'float', v });
export const str = (v: string): Value => ({ k: 'str', v });
export const bool = (v: boolean): Value => (v ? TRUE : FALSE);

/** Python's repr of a float: shortest round-trip digits, exponent outside [1e-4, 1e16). */
export function floatRepr(n: number): string {
  if (Number.isNaN(n)) return 'nan';
  if (n === Infinity) return 'inf';
  if (n === -Infinity) return '-inf';
  if (n === 0) return Object.is(n, -0) ? '-0.0' : '0.0';
  const e = n.toExponential(); // shortest digits: "d.ddde+x"
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(e);
  if (!m) return String(n);
  const sign = m[1] ?? '';
  const digits = (m[2] ?? '') + (m[3] ?? '');
  const exp = Number(m[4]);
  if (exp >= 16 || exp < -4) {
    const mant = digits.length > 1 ? `${digits[0] ?? ''}.${digits.slice(1)}` : digits;
    const ex = Math.abs(exp) < 10 ? `0${String(Math.abs(exp))}` : String(Math.abs(exp));
    return `${sign}${mant}e${exp < 0 ? '-' : '+'}${ex}`;
  }
  if (exp >= 0) {
    const intPart = digits.length > exp + 1 ? digits.slice(0, exp + 1) : digits.padEnd(exp + 1, '0');
    const frac = digits.length > exp + 1 ? digits.slice(exp + 1) : '0';
    return `${sign}${intPart}.${frac}`;
  }
  return `${sign}0.${'0'.repeat(-exp - 1)}${digits}`;
}

/** Python's repr of a str: single quotes unless the text has ' and no ". */
export function strRepr(s: string): string {
  const quote = s.includes("'") && !s.includes('"') ? '"' : "'";
  let out = quote;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (ch === '\\') out += '\\\\';
    else if (ch === quote) out += `\\${quote}`;
    else if (ch === '\n') out += '\\n';
    else if (ch === '\t') out += '\\t';
    else if (ch === '\r') out += '\\r';
    else if (c < 0x20 || c === 0x7f) out += `\\x${c.toString(16).padStart(2, '0')}`;
    else out += ch;
  }
  return out + quote;
}

/** The Python type name of a value (as `type(x).__name__`). */
export function typeName(v: Value, heap: ReadonlyMap<number, HeapObj>): string {
  switch (v.k) {
    case 'none':
      return 'NoneType';
    case 'bool':
      return 'bool';
    case 'int':
      return 'int';
    case 'float':
      return 'float';
    case 'str':
      return 'str';
    case 'ref': {
      const o = heap.get(v.id);
      if (!o) return 'object';
      if (o.type === 'class') return 'type';
      if (o.type === 'instance') {
        const c = heap.get(o.cls);
        return c?.type === 'class' ? c.name : 'object';
      }
      if ((o.type === 'list' || o.type === 'dict') && o.kind !== undefined) return o.kind;
      return o.type;
    }
    case 'module':
      return 'module';
    case 'bound':
      return 'method';
    case 'super':
      return 'super';
    case 'builtin':
      return 'builtin_function_or_method';
    case 'method':
      return 'builtin_function_or_method';
    case 'type':
      return 'type';
    case 'exc':
      return v.cls;
    case 'view':
      return `dict_${v.kind}`;
    case 'iter':
      return v.kind;
  }
}

/** Hash key for dict lookups; null when the value is unhashable. 1, 1.0 and True share a key. */
export function hashKey(v: Value, heap: ReadonlyMap<number, HeapObj>): string | null {
  switch (v.k) {
    case 'none':
      return 'N';
    case 'bool':
      return v.v ? 'n:1' : 'n:0';
    case 'int':
      return `n:${v.v.toString()}`;
    case 'float':
      return Number.isInteger(v.v) && Math.abs(v.v) < 2 ** 63 ? `n:${BigInt(v.v).toString()}` : `f:${String(v.v)}`;
    case 'str':
      return `s:${v.v}`;
    case 'ref': {
      const o = heap.get(v.id);
      if (o?.type === 'tuple') {
        const parts: string[] = [];
        for (const it of o.items) {
          const h = hashKey(it, heap);
          if (h === null) return null;
          parts.push(h);
        }
        return `t:(${parts.join(',')})`;
      }
      if (o?.type === 'function' || o?.type === 'class' || o?.type === 'instance') return `o:${String(v.id)}`;
      if (o?.type === 'range') return `r:${String(v.id)}`;
      return null;
    }
    case 'builtin':
      return `b:${v.name}`;
    case 'type':
      return `y:${v.name}`;
    case 'module':
      return `m:${v.name}`;
    default:
      return null;
  }
}
