/**
 * jq 1.7 basics for bash and zsh (installed on the lab machines): the identity `.`, field access
 * `.a.b`, `.["a"]`, optional `?`, array iteration `.[]`, indexing `.[0]`, slices `.[1:3]`, pipes `|`,
 * the comma operator, comparisons and `and` / `or` / `not`, literals, `select(…)`, `length`, `keys`,
 * `map(…)`, `has(…)`, `first`, `last`, `add`, `tostring`, `tonumber`, `ascii_downcase`, `ascii_upcase`,
 * object construction `{a: .b}` and array construction `[…]`. Options -r, -c, -n, -e, -s.
 * Output: pretty-printed with two spaces, as jq prints to a terminal (colours off).
 */
import type { CommandDef } from '../../profiles/profile.ts';
import { keyboardNotice, reportReadError, type PosixFlavor } from './shared.ts';

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

type Node =
  | { n: 'identity' }
  | { n: 'recurse' }
  | { n: 'field'; of: Node; name: string; opt: boolean }
  | { n: 'index'; of: Node; index: Node; opt: boolean }
  | { n: 'slice'; of: Node; from: Node | null; to: Node | null }
  | { n: 'iter'; of: Node; opt: boolean }
  | { n: 'pipe'; a: Node; b: Node }
  | { n: 'comma'; a: Node; b: Node }
  | { n: 'lit'; v: Json }
  | { n: 'bin'; op: string; a: Node; b: Node }
  | { n: 'neg'; a: Node }
  | { n: 'call'; name: string; args: Node[] }
  | { n: 'array'; of: Node | null }
  | { n: 'object'; entries: { key: Node; value: Node }[] }
  | { n: 'alt'; a: Node; b: Node };

export class JqError extends Error {}
class JqSyntax extends Error {}

type T = { t: 'op'; v: string } | { t: 'str'; v: string } | { t: 'num'; v: number } | { t: 'ident'; v: string } | { t: 'field'; v: string } | { t: 'eof' };

function lex(src: string): T[] {
  const out: T[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i] ?? '';
    if (/\s/.test(c)) {
      i += 1;
      continue;
    }
    if (c === '"') {
      let s = '';
      i += 1;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\') {
          const d = src[i + 1] ?? '';
          s += ({ n: '\n', t: '\t', '"': '"', '\\': '\\', '/': '/' } as Record<string, string>)[d] ?? d;
          i += 2;
          continue;
        }
        s += src[i];
        i += 1;
      }
      if (i >= src.length) throw new JqSyntax('unterminated string');
      i += 1;
      out.push({ t: 'str', v: s });
      continue;
    }
    if (/\d/.test(c)) {
      const m = /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(src.slice(i));
      out.push({ t: 'num', v: Number(m?.[0]) });
      i += m?.[0].length ?? 1;
      continue;
    }
    if (c === '.' && /[A-Za-z_]/.test(src[i + 1] ?? '')) {
      const m = /^[A-Za-z_][\w]*/.exec(src.slice(i + 1));
      out.push({ t: 'field', v: m?.[0] ?? '' });
      i += 1 + (m?.[0].length ?? 0);
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      const m = /^\$?[A-Za-z_][\w]*/.exec(src.slice(i));
      out.push({ t: 'ident', v: m?.[0] ?? c });
      i += m?.[0].length ?? 1;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '//', '..', '|='].includes(two)) {
      out.push({ t: 'op', v: two });
      i += 2;
      continue;
    }
    if ('.[]()|,:<>+-*/%{}?'.includes(c)) {
      out.push({ t: 'op', v: c });
      i += 1;
      continue;
    }
    throw new JqSyntax(`unexpected character '${c}'`);
  }
  out.push({ t: 'eof' });
  return out;
}

class P {
  private p = 0;
  constructor(private readonly ts: T[]) {}
  private peek(): T {
    return this.ts[this.p] ?? { t: 'eof' };
  }
  private isOp(v: string): boolean {
    const t = this.peek();
    return t.t === 'op' && t.v === v;
  }
  private isIdent(v: string): boolean {
    const t = this.peek();
    return t.t === 'ident' && t.v === v;
  }
  private expect(v: string): void {
    if (!this.isOp(v)) throw new JqSyntax(`syntax error, unexpected ${this.desc()}`);
    this.p += 1;
  }
  private desc(): string {
    const t = this.peek();
    return t.t === 'eof' ? 'end of file' : t.t === 'str' ? `"${t.v}"` : t.t === 'field' ? `.${t.v}` : String(t.v);
  }
  parse(): Node {
    const n = this.pipe();
    if (this.peek().t !== 'eof') throw new JqSyntax(`syntax error, unexpected ${this.desc()}, expecting end of file`);
    return n;
  }
  pipe(): Node {
    if (this.isIdent('def') || this.peek().t === 'ident' && (this.peek() as { v: string }).v.startsWith('$')) throw new JqError('unsupported:variables and def');
    let a = this.comma();
    while (this.isOp('|')) {
      this.p += 1;
      a = { n: 'pipe', a, b: this.comma() };
    }
    if (this.isIdent('as')) throw new JqError('unsupported:variables (… as $x)');
    return a;
  }
  private comma(): Node {
    let a = this.alt();
    while (this.isOp(',')) {
      this.p += 1;
      a = { n: 'comma', a, b: this.alt() };
    }
    return a;
  }
  private alt(): Node {
    let a = this.or();
    while (this.isOp('//')) {
      this.p += 1;
      a = { n: 'alt', a, b: this.or() };
    }
    return a;
  }
  private or(): Node {
    let a = this.and();
    while (this.isIdent('or')) {
      this.p += 1;
      a = { n: 'bin', op: 'or', a, b: this.and() };
    }
    return a;
  }
  private and(): Node {
    let a = this.cmp();
    while (this.isIdent('and')) {
      this.p += 1;
      a = { n: 'bin', op: 'and', a, b: this.cmp() };
    }
    return a;
  }
  private cmp(): Node {
    const a = this.add();
    const t = this.peek();
    if (t.t === 'op' && ['==', '!=', '<', '<=', '>', '>='].includes(t.v)) {
      this.p += 1;
      return { n: 'bin', op: t.v, a, b: this.add() };
    }
    return a;
  }
  private add(): Node {
    let a = this.mul();
    while (this.isOp('+') || this.isOp('-')) {
      const op = (this.peek() as { v: string }).v;
      this.p += 1;
      a = { n: 'bin', op, a, b: this.mul() };
    }
    return a;
  }
  private mul(): Node {
    let a = this.postfix();
    while (this.isOp('*') || this.isOp('/') || this.isOp('%')) {
      const op = (this.peek() as { v: string }).v;
      this.p += 1;
      a = { n: 'bin', op, a, b: this.postfix() };
    }
    return a;
  }
  private postfix(): Node {
    let a = this.primary();
    for (;;) {
      const t = this.peek();
      if (t.t === 'field') {
        this.p += 1;
        a = { n: 'field', of: a, name: t.v, opt: this.optional() };
        continue;
      }
      if (this.isOp('.') && this.ts[this.p + 1]?.t === 'str') {
        this.p += 1;
        const s = this.peek() as { v: string };
        this.p += 1;
        a = { n: 'field', of: a, name: s.v, opt: this.optional() };
        continue;
      }
      if (this.isOp('[') || (this.isOp('.') && this.ts[this.p + 1]?.t === 'op' && (this.ts[this.p + 1] as { v: string }).v === '[')) {
        if (this.isOp('.')) this.p += 1;
        a = this.bracket(a);
        continue;
      }
      break;
    }
    return a;
  }
  private optional(): boolean {
    if (this.isOp('?')) {
      this.p += 1;
      return true;
    }
    return false;
  }
  private bracket(of: Node): Node {
    this.expect('[');
    if (this.isOp(']')) {
      this.p += 1;
      return { n: 'iter', of, opt: this.optional() };
    }
    if (this.isOp(':')) {
      this.p += 1;
      const to = this.pipe();
      this.expect(']');
      return { n: 'slice', of, from: null, to };
    }
    const index = this.pipe();
    if (this.isOp(':')) {
      this.p += 1;
      const to = this.isOp(']') ? null : this.pipe();
      this.expect(']');
      return { n: 'slice', of, from: index, to };
    }
    this.expect(']');
    return { n: 'index', of, index, opt: this.optional() };
  }
  private primary(): Node {
    const t = this.peek();
    if (t.t === 'field') {
      this.p += 1;
      return { n: 'field', of: { n: 'identity' }, name: t.v, opt: this.optional() };
    }
    if (t.t === 'num') {
      this.p += 1;
      return { n: 'lit', v: t.v };
    }
    if (t.t === 'str') {
      this.p += 1;
      return { n: 'lit', v: t.v };
    }
    if (t.t === 'op') {
      if (t.v === '.') {
        this.p += 1;
        if (this.peek().t === 'str') {
          const s = this.peek() as { v: string };
          this.p += 1;
          return { n: 'field', of: { n: 'identity' }, name: s.v, opt: this.optional() };
        }
        if (this.isOp('[')) return this.bracket({ n: 'identity' });
        return { n: 'identity' };
      }
      if (t.v === '..') {
        this.p += 1;
        return { n: 'recurse' };
      }
      if (t.v === '(') {
        this.p += 1;
        const inner = this.pipe();
        this.expect(')');
        return inner;
      }
      if (t.v === '[') {
        this.p += 1;
        if (this.isOp(']')) {
          this.p += 1;
          return { n: 'array', of: null };
        }
        const inner = this.pipe();
        this.expect(']');
        return { n: 'array', of: inner };
      }
      if (t.v === '{') return this.object();
      if (t.v === '-') {
        this.p += 1;
        return { n: 'neg', a: this.postfix() };
      }
    }
    if (t.t === 'ident') {
      this.p += 1;
      if (t.v === 'true') return { n: 'lit', v: true };
      if (t.v === 'false') return { n: 'lit', v: false };
      if (t.v === 'null') return { n: 'lit', v: null };
      if (t.v === 'if' || t.v === 'reduce' || t.v === 'foreach' || t.v === 'try' || t.v.startsWith('$')) throw new JqError(`unsupported:${t.v}`);
      const args: Node[] = [];
      if (this.isOp('(')) {
        this.p += 1;
        args.push(this.pipe());
        while (this.isOp(';' as string)) {
          this.p += 1;
          args.push(this.pipe());
        }
        this.expect(')');
      }
      return { n: 'call', name: t.v, args };
    }
    throw new JqSyntax(`syntax error, unexpected ${this.desc()}`);
  }
  private object(): Node {
    this.expect('{');
    const entries: { key: Node; value: Node }[] = [];
    while (!this.isOp('}')) {
      const t = this.peek();
      let key: Node;
      if (t.t === 'ident') {
        this.p += 1;
        key = { n: 'lit', v: t.v };
      } else if (t.t === 'str') {
        this.p += 1;
        key = { n: 'lit', v: t.v };
      } else if (this.isOp('(')) {
        this.p += 1;
        key = this.pipe();
        this.expect(')');
      } else throw new JqSyntax(`syntax error, unexpected ${this.desc()}`);
      let value: Node;
      if (this.isOp(':')) {
        this.p += 1;
        value = this.alt();
      } else value = { n: 'field', of: { n: 'identity' }, name: key.n === 'lit' ? String(key.v) : '', opt: false };
      entries.push({ key, value });
      if (this.isOp(',')) this.p += 1;
      else if (!this.isOp('}')) throw new JqSyntax(`syntax error, unexpected ${this.desc()}`);
    }
    this.expect('}');
    return { n: 'object', entries };
  }
}

function typeName(v: Json): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v === 'object' ? 'object' : typeof v;
}

function short(v: Json): string {
  const s = JSON.stringify(v);
  return s.length > 11 ? `${s.slice(0, 10)}...` : s;
}

function cmp(a: Json, b: Json): number {
  const order = ['null', 'boolean', 'number', 'string', 'array', 'object'];
  const ta = order.indexOf(typeName(a) === 'boolean' ? 'boolean' : typeName(a));
  const tb = order.indexOf(typeName(b) === 'boolean' ? 'boolean' : typeName(b));
  if (ta !== tb) return ta - tb;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  const sa = JSON.stringify(a);
  const sb = JSON.stringify(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function truthy(v: Json): boolean {
  return v !== null && v !== false;
}

function evalJq(node: Node, input: Json): Json[] {
  switch (node.n) {
    case 'identity':
      return [input];
    case 'recurse': {
      const out: Json[] = [];
      const walk = (v: Json) => {
        out.push(v);
        if (Array.isArray(v)) v.forEach(walk);
        else if (v !== null && typeof v === 'object') Object.values(v).forEach(walk);
      };
      walk(input);
      return out;
    }
    case 'lit':
      return [node.v];
    case 'field':
      return evalJq(node.of, input).flatMap((v) => {
        if (v === null) return [null];
        if (typeof v === 'object' && !Array.isArray(v)) return [v[node.name] ?? null];
        if (node.opt) return [];
        throw new JqError(`Cannot index ${typeName(v)} with "${node.name}"`);
      });
    case 'index':
      return evalJq(node.of, input).flatMap((v) =>
        evalJq(node.index, input).flatMap((k) => {
          if (v === null) return [null];
          if (Array.isArray(v) && typeof k === 'number') return [v[k < 0 ? v.length + k : k] ?? null];
          if (typeof v === 'object' && !Array.isArray(v) && typeof k === 'string') return [v[k] ?? null];
          if (node.opt) return [];
          throw new JqError(`Cannot index ${typeName(v)} with ${typeof k === 'string' ? `"${k}"` : typeName(k)}`);
        }),
      );
    case 'slice':
      return evalJq(node.of, input).map((v) => {
        if (v === null) return null;
        const from = node.from ? Number(evalJq(node.from, input)[0] ?? 0) : 0;
        const to = node.to ? Number(evalJq(node.to, input)[0] ?? 0) : undefined;
        if (Array.isArray(v)) return v.slice(from, to);
        if (typeof v === 'string') return v.slice(from, to);
        throw new JqError(`Cannot index ${typeName(v)} with object`);
      });
    case 'iter':
      return evalJq(node.of, input).flatMap((v) => {
        if (Array.isArray(v)) return v;
        if (v !== null && typeof v === 'object') return Object.values(v);
        if (node.opt) return [];
        throw new JqError(`Cannot iterate over ${typeName(v)}${v === null ? '' : ` (${short(v)})`}`);
      });
    case 'pipe':
      return evalJq(node.a, input).flatMap((v) => evalJq(node.b, v));
    case 'comma':
      return [...evalJq(node.a, input), ...evalJq(node.b, input)];
    case 'alt': {
      const a = (() => {
        try {
          return evalJq(node.a, input).filter(truthy);
        } catch {
          return [];
        }
      })();
      return a.length > 0 ? a : evalJq(node.b, input);
    }
    case 'neg':
      return evalJq(node.a, input).map((v) => {
        if (typeof v !== 'number') throw new JqError(`${typeName(v)} (${short(v)}) cannot be negated`);
        return -v;
      });
    case 'array':
      return [node.of ? evalJq(node.of, input) : []];
    case 'object': {
      let results: { [k: string]: Json }[] = [{}];
      for (const e of node.entries) {
        const keys = evalJq(e.key, input);
        const values = evalJq(e.value, input);
        const next: { [k: string]: Json }[] = [];
        for (const r of results) for (const k of keys) for (const v of values) {
          if (typeof k !== 'string') throw new JqError(`Object keys must be strings`);
          next.push({ ...r, [k]: v });
        }
        results = next;
      }
      return results;
    }
    case 'bin': {
      if (node.op === 'and' || node.op === 'or') {
        return evalJq(node.a, input).flatMap((a) => {
          if (node.op === 'and' && !truthy(a)) return [false];
          if (node.op === 'or' && truthy(a)) return [true];
          return evalJq(node.b, input).map((b) => truthy(b));
        });
      }
      const out: Json[] = [];
      for (const b of evalJq(node.b, input)) {
        for (const a of evalJq(node.a, input)) {
          switch (node.op) {
            case '==':
              out.push(cmp(a, b) === 0);
              break;
            case '!=':
              out.push(cmp(a, b) !== 0);
              break;
            case '<':
              out.push(cmp(a, b) < 0);
              break;
            case '<=':
              out.push(cmp(a, b) <= 0);
              break;
            case '>':
              out.push(cmp(a, b) > 0);
              break;
            case '>=':
              out.push(cmp(a, b) >= 0);
              break;
            case '+':
              if (a === null) out.push(b);
              else if (b === null) out.push(a);
              else if (typeof a === 'number' && typeof b === 'number') out.push(a + b);
              else if (typeof a === 'string' && typeof b === 'string') out.push(a + b);
              else if (Array.isArray(a) && Array.isArray(b)) out.push([...a, ...b]);
              else if (typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) out.push({ ...a, ...b });
              else throw new JqError(`${typeName(a)} (${short(a)}) and ${typeName(b)} (${short(b)}) cannot be added`);
              break;
            default: {
              if (typeof a !== 'number' || typeof b !== 'number') throw new JqError(`${typeName(a)} (${short(a)}) and ${typeName(b)} (${short(b)}) cannot be ${node.op === '-' ? 'subtracted' : node.op === '*' ? 'multiplied' : 'divided'}`);
              out.push(node.op === '-' ? a - b : node.op === '*' ? a * b : node.op === '/' ? a / b : a % b);
            }
          }
        }
      }
      return out;
    }
    case 'call':
      return call(node, input);
  }
}

function call(node: Extract<Node, { n: 'call' }>, input: Json): Json[] {
  const arg = node.args[0];
  switch (node.name) {
    case 'empty':
      return [];
    case 'not':
      return [!truthy(input)];
    case 'select':
      if (!arg) throw new JqError('select/0 is not defined');
      return evalJq(arg, input).filter(truthy).map(() => input);
    case 'length':
      if (input === null) return [0];
      if (typeof input === 'string' || Array.isArray(input)) return [input.length];
      if (typeof input === 'object') return [Object.keys(input).length];
      if (typeof input === 'number') return [Math.abs(input)];
      throw new JqError(`boolean (${input}) has no length`);
    case 'keys':
      if (Array.isArray(input)) return [input.map((_, i) => i)];
      if (input !== null && typeof input === 'object') return [Object.keys(input).sort()];
      throw new JqError(`${typeName(input)} (${short(input)}) has no keys`);
    case 'has':
      if (!arg) throw new JqError('has/0 is not defined');
      return evalJq(arg, input).map((k) => (input !== null && typeof input === 'object' ? (Array.isArray(input) ? typeof k === 'number' && k < input.length : typeof k === 'string' && k in input) : false));
    case 'map':
      if (!arg) throw new JqError('map/0 is not defined');
      if (!Array.isArray(input)) throw new JqError(`Cannot iterate over ${typeName(input)}`);
      return [input.flatMap((v) => evalJq(arg, v))];
    case 'first':
      return arg ? evalJq(arg, input).slice(0, 1) : Array.isArray(input) ? [input[0] ?? null] : [null];
    case 'last':
      return Array.isArray(input) ? [input[input.length - 1] ?? null] : [null];
    case 'add':
      if (!Array.isArray(input)) throw new JqError(`Cannot iterate over ${typeName(input)}`);
      return [input.reduce<Json>((acc, v) => (acc === null ? v : typeof acc === 'number' && typeof v === 'number' ? acc + v : typeof acc === 'string' && typeof v === 'string' ? acc + v : Array.isArray(acc) && Array.isArray(v) ? [...acc, ...v] : acc), null)];
    case 'tostring':
      return [typeof input === 'string' ? input : JSON.stringify(input)];
    case 'tonumber':
      if (typeof input === 'number') return [input];
      if (typeof input === 'string' && /^-?\d+(\.\d+)?$/.test(input.trim())) return [Number(input)];
      throw new JqError(`Cannot parse '${String(input)}' as JSON`);
    case 'ascii_downcase':
    case 'ascii_upcase':
      if (typeof input !== 'string') throw new JqError(`${node.name} input must be a string`);
      return [node.name === 'ascii_downcase' ? input.toLowerCase() : input.toUpperCase()];
    case 'type':
      return [typeName(input)];
    case 'sort':
      if (!Array.isArray(input)) throw new JqError(`${typeName(input)} (${short(input)}) cannot be sorted, as it is not an array`);
      return [[...input].sort(cmp)];
    case 'sort_by':
      if (!arg || !Array.isArray(input)) throw new JqError('sort_by requires an array');
      return [[...input].sort((a, b) => cmp(evalJq(arg, a)[0] ?? null, evalJq(arg, b)[0] ?? null))];
    case 'unique':
      if (!Array.isArray(input)) throw new JqError('unique requires an array');
      return [[...input].sort(cmp).filter((v, i, arr) => i === 0 || cmp(arr[i - 1] ?? null, v) !== 0)];
    case 'to_entries':
      if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new JqError(`${typeName(input)} has no keys`);
      return [Object.entries(input).map(([key, value]) => ({ key, value }))];
    case 'values':
      return input === null ? [] : [input];
    default:
      throw new JqError(`${node.name}/${node.args.length} is not defined`);
  }
}

/** jq's default pretty printer (2 spaces) or compact form. */
export function formatJson(v: Json, compact: boolean, indent = ''): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (compact) return JSON.stringify(v);
  const inner = `${indent}  `;
  if (Array.isArray(v)) {
    if (v.length === 0) return '[]';
    return `[\n${v.map((x) => `${inner}${formatJson(x, false, inner)}`).join(',\n')}\n${indent}]`;
  }
  const entries = Object.entries(v);
  if (entries.length === 0) return '{}';
  return `{\n${entries.map(([k, x]) => `${inner}${JSON.stringify(k)}: ${formatJson(x, false, inner)}`).join(',\n')}\n${indent}}`;
}

/** Parse a stream of JSON texts (jq accepts several values one after another). */
function parseStream(text: string): Json[] | { error: string; line: number } {
  const out: Json[] = [];
  let rest = text.trim();
  let guard = 0;
  while (rest !== '' && guard < 1000) {
    guard += 1;
    // Find the end of the first value by trying progressively longer prefixes at bracket balance points.
    let depth = 0;
    let inStr = false;
    let end = -1;
    for (let i = 0; i < rest.length; i += 1) {
      const c = rest[i];
      if (inStr) {
        if (c === '\\') i += 1;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === '{' || c === '[') depth += 1;
      else if (c === '}' || c === ']') {
        depth -= 1;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      } else if (depth === 0 && /\s/.test(c ?? '')) {
        end = i;
        break;
      }
    }
    if (end === -1) end = rest.length;
    const chunk = rest.slice(0, end);
    try {
      out.push(JSON.parse(chunk) as Json);
    } catch {
      const line = text.slice(0, text.indexOf(chunk) + chunk.length).split('\n').length;
      return { error: 'Unfinished JSON term', line };
    }
    rest = rest.slice(end).trim();
  }
  return out;
}

export function runJq(filter: string, inputs: Json[], opts: { raw?: boolean; compact?: boolean }): { out: string; error?: string; unsupported?: string; syntax?: string } {
  let ast: Node;
  try {
    ast = new P(lex(filter)).parse();
  } catch (e) {
    if (e instanceof JqError && e.message.startsWith('unsupported:')) return { out: '', unsupported: e.message.slice(12) };
    return { out: '', syntax: e instanceof Error ? e.message : String(e) };
  }
  let out = '';
  for (const input of inputs) {
    try {
      for (const v of evalJq(ast, input)) out += `${opts.raw && typeof v === 'string' ? v : formatJson(v, opts.compact ?? false)}\n`;
    } catch (e) {
      if (e instanceof JqError) {
        if (e.message.startsWith('unsupported:')) return { out, unsupported: e.message.slice(12) };
        return { out, error: e.message };
      }
      throw e;
    }
  }
  return { out };
}

export function jqCommand(flavor: PosixFlavor): CommandDef {
  return {
    meta: {
      name: 'jq',
      kind: 'external',
      verification: 'partial-simulation',
      omitted: ['variables ($x, as), def, if/then/else, reduce, try, path expressions and assignment operators', 'colour output', '--arg, --slurpfile, streaming'],
    },
    pathArgs: (args) => args.filter((a) => a.quoted || !a.value.startsWith('-')).slice(1),
    run(args, run) {
      let raw = false;
      let compact = false;
      let nullInput = false;
      let exitStatus = false;
      let slurp = false;
      const operands: typeof args[number][] = [];
      for (const a of args) {
        const v = a.value;
        if (!a.quoted && v.startsWith('-') && v.length > 1) {
          if (v === '--raw-output') raw = true;
          else if (v === '--compact-output') compact = true;
          else if (v === '--null-input') nullInput = true;
          else if (v === '--slurp') slurp = true;
          else if (v === '--exit-status') exitStatus = true;
          else if (v.startsWith('--')) {
            run.unsupported(`jq ${v} is not simulated. Supported: -r -c -n -s -e.`);
            return;
          } else {
            for (const c of v.slice(1)) {
              if (c === 'r') raw = true;
              else if (c === 'c') compact = true;
              else if (c === 'n') nullInput = true;
              else if (c === 's') slurp = true;
              else if (c === 'e') exitStatus = true;
              else if (c === 'M' || c === 'C') continue;
              else {
                run.err(`jq: Unknown option: ${v}\nUse jq --help for help with command-line options,\nor see the jq manpage, or online docs  at https://jqlang.github.io/jq\n`);
                run.error('invalid-option', `jq: unknown option ${v}`);
                run.status = 2;
                return;
              }
            }
          }
          continue;
        }
        operands.push(a);
      }
      const [filterTok, ...files] = operands;
      if (!filterTok) {
        run.err('Usage:\tjq [OPTIONS] FILTER [FILES...]\n\tjq [OPTIONS] --args FILTER [ARGUMENTS...]\n\tjq [OPTIONS] --jsonargs FILTER [JSON_VALUES...]\n\nUse jq --help for help with command-line options,\nor see the jq manpage, or online docs  at https://jqlang.github.io/jq\n');
        run.status = 2;
        return;
      }
      let texts: { name: string; text: string }[] = [];
      if (nullInput) texts = [];
      else if (files.length === 0) {
        if (run.stdin === null) {
          keyboardNotice(run, 'jq');
          return;
        }
        texts.push({ name: '<stdin>', text: run.stdin });
      } else {
        for (const f of files) {
          const hit = run.find(f);
          if (!hit || !hit.found || hit.found.node.kind !== 'file') {
            reportReadError(run, flavor, 'jq', f.value, hit?.found ? 'dir' : 'missing');
            run.status = 2;
            return;
          }
          texts.push({ name: f.value, text: hit.found.node.content });
        }
      }
      let inputs: Json[] = nullInput ? [null] : [];
      for (const t of texts) {
        const parsed = parseStream(t.text);
        if (!Array.isArray(parsed)) {
          run.err(`jq: error (at ${t.name}:${parsed.line}): Cannot parse JSON: ${parsed.error}\n`);
          run.status = 2;
          return;
        }
        inputs.push(...parsed);
      }
      if (slurp) inputs = [inputs];
      const result = runJq(filterTok.value, inputs, { raw, compact });
      if (result.unsupported) {
        run.unsupported(`jq ${result.unsupported} is not simulated. Covered: paths, .[], select, map, length, keys, comparisons, | and ,.`);
        return;
      }
      if (result.syntax) {
        run.err(`jq: error: ${result.syntax} at <top-level>, line 1:\n${filterTok.value}\njq: 1 compile error\n`);
        run.error('syntax-error', `jq: ${result.syntax}`);
        run.status = 3;
        return;
      }
      run.out(result.out);
      if (result.error) {
        const last = texts[texts.length - 1];
        run.err(`jq: error (at ${last ? `${last.name}:${linesOfCount(last.text)}` : '<unknown>'}): ${result.error}\n`);
        run.status = 5;
        return;
      }
      if (exitStatus) {
        const lastLine = result.out.trimEnd().split('\n').pop();
        run.status = result.out === '' ? 4 : lastLine === 'null' || lastLine === 'false' ? 1 : 0;
      }
    },
  };
}

function linesOfCount(text: string): number {
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}
