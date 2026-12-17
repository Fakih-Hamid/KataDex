/**
 * Tree-walking interpreter for the teaching subset. Deterministic: no clock, no host randomness
 * (the `random` module draws from a seeded generator), no host access. It never evaluates learner
 * text as JavaScript; every construct is interpreted here.
 * A step budget stops infinite loops; size and work limits stop runaway values.
 */
import type { Expr, FPart, Gen, Param, Stmt } from './ast';
import { EXCEPTION_PARENT, LabStop, PyError, exceptionMatches, isExceptionClass, suggest } from './errors';
import { formatValue, roundFloat, roundToInt, type Formattable } from './format';
import { COUNTER_METHODS, DEQUE_METHODS, MODULES, callModule, collectionMethod, constructCollection, importModule, moduleAttr, mostCommon, typeQualName } from './modules';
import { makeRng, type Rng } from './rng';
import type { FrameSnap, HeapSnap, TraceEvent, TraceStep, ValueSnap } from './trace';
import { FALSE, NONE, TRUE, bool, float, floatRepr, hashKey, int, str, strRepr, typeName, type DictEntry, type HeapObj, type Scope, type Value } from './values';

export const MAX_STEPS = 20_000;
export const MAX_TRACE = 1_000;
const MAX_WORK = 1_000_000;
const MAX_LEN = 100_000;
const MAX_DEPTH = 200;
const MAX_INT_BITS = 100_000;

/** Builtin names in CPython's builtins order (used for "Did you mean" suggestions). */
export const BUILTIN_NAMES = [
  '__build_class__', '__import__', 'abs', 'all', 'any', 'ascii', 'bin', 'breakpoint', 'callable', 'chr', 'compile', 'delattr', 'dir', 'divmod',
  'eval', 'exec', 'format', 'getattr', 'globals', 'hasattr', 'hash', 'hex', 'id', 'input', 'isinstance', 'issubclass', 'iter', 'aiter', 'len',
  'locals', 'max', 'min', 'next', 'anext', 'oct', 'ord', 'pow', 'print', 'repr', 'round', 'setattr', 'sorted', 'sum', 'vars', 'None', 'Ellipsis',
  'NotImplemented', 'False', 'True', 'bool', 'memoryview', 'bytearray', 'bytes', 'classmethod', 'complex', 'dict', 'enumerate', 'filter',
  'float', 'frozenset', 'property', 'int', 'list', 'map', 'object', 'range', 'reversed', 'set', 'slice', 'staticmethod', 'str', 'super',
  'tuple', 'type', 'zip', ...Object.keys(EXCEPTION_PARENT), 'open', 'quit', 'exit', 'copyright', 'credits', 'license', 'help',
];

const SUPPORTED_BUILTINS = new Set([
  'abs', 'all', 'any', 'bin', 'callable', 'chr', 'divmod', 'format', 'hex', 'id', 'input', 'isinstance', 'iter', 'len', 'max', 'min', 'next',
  'oct', 'ord', 'pow', 'print', 'repr', 'round', 'sorted', 'sum', 'enumerate', 'filter', 'map', 'reversed', 'zip',
]);
const TYPE_NAMES = new Set(['int', 'float', 'str', 'bool', 'list', 'dict', 'tuple', 'range', 'type', 'object']);

const STR_METHODS = [
  'capitalize', 'casefold', 'center', 'count', 'encode', 'endswith', 'expandtabs', 'find', 'format', 'format_map', 'index', 'isalnum', 'isalpha',
  'isascii', 'isdecimal', 'isdigit', 'isidentifier', 'islower', 'isnumeric', 'isprintable', 'isspace', 'istitle', 'isupper', 'join', 'ljust',
  'lower', 'lstrip', 'maketrans', 'partition', 'removeprefix', 'removesuffix', 'replace', 'rfind', 'rindex', 'rjust', 'rpartition', 'rsplit',
  'rstrip', 'split', 'splitlines', 'startswith', 'strip', 'swapcase', 'title', 'translate', 'upper', 'zfill',
];
const LIST_METHODS = ['append', 'clear', 'copy', 'count', 'extend', 'index', 'insert', 'pop', 'remove', 'reverse', 'sort'];
const DICT_METHODS = ['clear', 'copy', 'fromkeys', 'get', 'items', 'keys', 'pop', 'popitem', 'setdefault', 'update', 'values'];
const TUPLE_METHODS = ['count', 'index'];
const INT_METHODS = ['as_integer_ratio', 'bit_count', 'bit_length', 'conjugate', 'denominator', 'from_bytes', 'imag', 'is_integer', 'numerator', 'real', 'to_bytes'];
const FLOAT_METHODS = ['as_integer_ratio', 'conjugate', 'fromhex', 'hex', 'imag', 'is_integer', 'real'];
const UNSUPPORTED_STR = new Set(['casefold', 'encode', 'expandtabs', 'format_map', 'maketrans', 'translate', 'isidentifier', 'isprintable']);

class BreakSig {}
class ContinueSig {}
class ReturnSig {
  constructor(readonly value: Value) {}
}
const BREAK = new BreakSig();
const CONTINUE = new ContinueSig();

type FunctionObj = Extract<HeapObj, { type: 'function' }>;
type ClassObj = Extract<HeapObj, { type: 'class' }>;

/** Binary operator → the dunder a class can define for it (`+` → `__add__`, reflected `__radd__`). */
const OP_DUNDER: Readonly<Record<string, string>> = {
  '+': 'add', '-': 'sub', '*': 'mul', '/': 'truediv', '//': 'floordiv', '%': 'mod', '**': 'pow', '@': 'matmul',
  '&': 'and', '|': 'or', '^': 'xor', '<<': 'lshift', '>>': 'rshift',
};

interface Frame {
  name: string;
  scope: Scope;
  line: number;
  ret?: Value;
  /** The function this frame runs (for `super()`). */
  fn?: FunctionObj;
}

interface Captured {
  frames: { name: string; line: number }[];
  snapshot: TraceStep | null;
  value: Value | null;
}

type Iter = () => Value | undefined;

export interface InterpOptions {
  trace: boolean;
  maxSteps: number;
  maxTrace: number;
}

const plural = (n: number, word: string) => `${String(n)} ${word}${n === 1 ? '' : 's'}`;

function listNames(names: readonly string[]): string {
  const q = names.map((n) => `'${n}'`);
  if (q.length <= 1) return q.join('');
  if (q.length === 2) return `${q[0] ?? ''} and ${q[1] ?? ''}`;
  return `${q.slice(0, -1).join(', ')}, and ${q[q.length - 1] ?? ''}`;
}

/** Names bound in a function body (assignment targets, for targets, defs, except-as, del). */
export function collectLocals(params: readonly Param[], body: readonly Stmt[]): { locals: Set<string>; globalDecl: Set<string> } {
  const locals = new Set(params.map((p) => p.name));
  const globalDecl = new Set<string>();
  const target = (e: Expr) => {
    if (e.t === 'name') locals.add(e.id);
    else if (e.t === 'tuple' || e.t === 'list') e.items.forEach(target);
  };
  const walk = (stmts: readonly Stmt[]) => {
    for (const s of stmts) {
      switch (s.t) {
        case 'assign':
          s.targets.forEach(target);
          break;
        case 'aug':
          target(s.target);
          break;
        case 'for':
          target(s.target);
          walk(s.body);
          walk(s.orelse);
          break;
        case 'while':
          walk(s.body);
          walk(s.orelse);
          break;
        case 'if':
          walk(s.body);
          walk(s.orelse);
          break;
        case 'def':
        case 'class':
          locals.add(s.name);
          break;
        case 'import':
          for (const n of s.names) locals.add(n.asname ?? n.module.split('.')[0] ?? n.module);
          break;
        case 'from':
          if (s.names === null) {
            for (const n of MODULES[s.module] ?? []) locals.add(n);
          } else for (const n of s.names) locals.add(n.asname ?? n.name);
          break;
        case 'try':
          walk(s.body);
          for (const h of s.handlers) {
            if (h.name !== null) locals.add(h.name);
            walk(h.body);
          }
          walk(s.orelse);
          walk(s.finalbody);
          break;
        case 'del':
          s.targets.forEach(target);
          break;
        case 'global':
          s.names.forEach((n) => globalDecl.add(n));
          break;
        default:
          break;
      }
    }
  };
  walk(body);
  for (const g of globalDecl) locals.delete(g);
  return { locals, globalDecl };
}

export class Interp {
  readonly heap = new Map<number, HeapObj>();
  private nextId = 1;
  out = '';
  steps = 0;
  private work = 0;
  readonly trace: TraceStep[] = [];
  truncated = false;
  readonly globals: Scope;
  private scope: Scope;
  readonly frames: Frame[] = [];
  private readonly captured = new WeakMap<PyError, Captured>();
  private handling: PyError[] = [];
  lastLine = 0;
  /** The `random` module's generator: seeded, so every run of a program draws the same numbers. */
  rng: Rng = makeRng('random', 0);
  /** Exception classes the program defined (child → parent). */
  readonly excParents = new Map<string, string>();
  /** Set after the run: user code called by repr() for the final variables adds no trace steps. */
  quiet = false;

  constructor(private readonly opts: InterpOptions) {
    this.globals = { kind: 'module', vars: new Map(), locals: new Set(), globalDecl: new Set(), parent: null };
    this.globals.vars.set('__name__', str('__main__'));
    this.scope = this.globals;
    this.frames.push({ name: '<module>', scope: this.globals, line: 1 });
  }

  // ------------------------------------------------------------------ heap & budget

  alloc(obj: HeapObj): Value {
    const id = this.nextId++;
    this.heap.set(id, obj);
    return { k: 'ref', id };
  }
  obj(v: Value): HeapObj | undefined {
    return v.k === 'ref' ? this.heap.get(v.id) : undefined;
  }
  newList(items: Value[]): Value {
    this.checkLen(items.length);
    return this.alloc({ type: 'list', items });
  }
  newTuple(items: Value[]): Value {
    this.checkLen(items.length);
    return this.alloc({ type: 'tuple', items });
  }
  newDict(entries: readonly [Value, Value][] = []): Value {
    const map = new Map<string, DictEntry>();
    for (const [k, v] of entries) this.dictSet(map, k, v);
    return this.alloc({ type: 'dict', map });
  }
  checkLen(n: number): void {
    if (n > MAX_LEN) throw new LabStop('size');
  }
  tick(n = 1): void {
    this.work += n;
    if (this.work > MAX_WORK) throw new LabStop('work');
  }
  private get frame(): Frame {
    return this.frames[this.frames.length - 1]!;
  }

  // ------------------------------------------------------------------ trace

  step(event: TraceEvent, line: number): void {
    this.steps++;
    this.lastLine = line;
    if (this.steps > this.opts.maxSteps) throw new LabStop('steps', '', line);
    if (!this.opts.trace || this.quiet) return;
    if (this.trace.length >= this.opts.maxTrace) {
      this.truncated = true;
      return;
    }
    this.trace.push(this.snapshot(event, line));
  }

  snap(v: Value): ValueSnap {
    switch (v.k) {
      case 'none':
        return { k: 'prim', type: 'NoneType', text: 'None' };
      case 'bool':
        return { k: 'prim', type: 'bool', text: v.v ? 'True' : 'False' };
      case 'int':
        return { k: 'prim', type: 'int', text: this.intText(v.v, false) };
      case 'float':
        return { k: 'prim', type: 'float', text: floatRepr(v.v) };
      case 'str':
        return { k: 'prim', type: 'str', text: strRepr(v.v.length > 200 ? `${v.v.slice(0, 200)}…` : v.v) };
      case 'ref':
        return { k: 'ref', id: v.id };
      default:
        return { k: 'other', type: typeName(v, this.heap), text: this.repr(v) };
    }
  }

  snapshot(event: TraceEvent, line: number): TraceStep {
    const order: number[] = [];
    const seen = new Set<number>();
    const visit = (v: Value) => {
      if (v.k === 'method' || v.k === 'bound' || v.k === 'super') visit(v.self);
      if (v.k !== 'ref' || seen.has(v.id)) return;
      seen.add(v.id);
      order.push(v.id);
      const o = this.heap.get(v.id);
      if (o?.type === 'list' || o?.type === 'tuple') o.items.forEach(visit);
      else if (o?.type === 'dict') for (const e of o.map.values()) {
        visit(e.key);
        visit(e.value);
      }
      else if (o?.type === 'instance') {
        visit({ k: 'ref', id: o.cls });
        for (const x of o.attrs.values()) visit(x);
      } else if (o?.type === 'class') {
        if (o.base !== null) visit({ k: 'ref', id: o.base });
        // Methods are listed by name in the class box, not drawn as separate function objects.
        for (const x of o.attrs.values()) if (this.obj(x)?.type !== 'function') visit(x);
      }
    };
    const frames: FrameSnap[] = this.frames.map((f) => {
      const vars: { name: string; value: ValueSnap }[] = [];
      for (const [name, v] of f.scope.vars) {
        if (name.startsWith('__')) continue;
        vars.push({ name, value: this.snap(v) });
      }
      const fs: FrameSnap = f.ret !== undefined ? { name: f.name, line: f.line, vars, ret: this.snap(f.ret) } : { name: f.name, line: f.line, vars };
      return f.scope.kind === 'class' ? { ...fs, classBody: true } : fs;
    });
    for (const f of this.frames) {
      for (const [name, v] of f.scope.vars) if (!name.startsWith('__')) visit(v);
      if (f.ret !== undefined) visit(f.ret);
    }
    const heap: HeapSnap[] = [];
    for (const id of order) {
      const o = this.heap.get(id);
      if (!o) continue;
      switch (o.type) {
        case 'list':
        case 'tuple': {
          const items = o.items.slice(0, 200).map((x) => this.snap(x));
          heap.push(o.type === 'list' && o.kind !== undefined ? { id, type: o.type, items, kind: o.kind } : { id, type: o.type, items });
          break;
        }
        case 'dict': {
          const entries = [...o.map.values()].slice(0, 200).map((e) => ({ key: this.snap(e.key), value: this.snap(e.value) }));
          heap.push(o.kind !== undefined ? { id, type: 'dict', entries, kind: o.kind } : { id, type: 'dict', entries });
          break;
        }
        case 'class': {
          const attrs: { name: string; value: ValueSnap }[] = [];
          const methods: string[] = [];
          for (const [name, x] of o.attrs) {
            if (this.obj(x)?.type === 'function') methods.push(name);
            else if (!name.startsWith('__')) attrs.push({ name, value: this.snap(x) });
          }
          const base = o.base === null ? null : this.className(o.base);
          heap.push({ id, type: 'class', name: o.name, base, attrs, methods });
          break;
        }
        case 'instance':
          heap.push({ id, type: 'instance', cls: this.className(o.cls), attrs: [...o.attrs].slice(0, 200).map(([name, x]) => ({ name, value: this.snap(x) })) });
          break;
        case 'range':
          heap.push({ id, type: 'range', text: this.repr({ k: 'ref', id }) });
          break;
        case 'function':
          heap.push({ id, type: 'function', name: o.qualname ?? o.name, signature: `${o.name}(${o.params.map((p) => p.name + (p.default ? '=…' : '')).join(', ')})` });
          break;
      }
    }
    return { line, event, frames, heap, stdoutLen: this.out.length };
  }

  /** The stack and a snapshot at the raise point (first time an error passes a statement). */
  capture(e: PyError): Captured {
    let c = this.captured.get(e);
    if (!c) {
      if (e.line === 0) e.line = this.frame.line;
      c = { frames: this.frames.map((f) => ({ name: f.name, line: f.line })), snapshot: this.opts.trace ? this.snapshot('exception', e.line) : null, value: null };
      e.frames = c.frames;
      this.captured.set(e, c);
    }
    return c;
  }
  capturedOf(e: PyError): Captured | undefined {
    return this.captured.get(e);
  }

  // ------------------------------------------------------------------ statements

  execBlock(stmts: readonly Stmt[]): void {
    for (const s of stmts) this.exec(s);
  }

  exec(s: Stmt): void {
    this.frame.line = s.line;
    this.step('line', s.line);
    try {
      this.execInner(s);
    } catch (e) {
      if (e instanceof PyError) this.capture(e);
      else if (e instanceof LabStop && e.line === 0) e.line = s.line;
      throw e;
    }
  }

  private execInner(s: Stmt): void {
    switch (s.t) {
      case 'expr':
        this.evalExpr(s.e);
        return;
      case 'assign': {
        const v = this.evalExpr(s.value);
        for (const t of s.targets) this.assign(t, v);
        return;
      }
      case 'aug':
        this.augAssign(s.target, s.op, s.value);
        return;
      case 'if':
        if (this.truthy(this.evalExpr(s.test))) this.execBlock(s.body);
        else if (s.orelse.length === 1 && s.orelse[0]?.t === 'if' && s.orelse[0].elif) this.exec(s.orelse[0]);
        else this.execBlock(s.orelse);
        return;
      case 'while': {
        let first = true;
        for (;;) {
          if (!first) {
            this.frame.line = s.line;
            this.step('line', s.line);
          }
          first = false;
          if (!this.truthy(this.evalExpr(s.test))) break;
          try {
            this.execBlock(s.body);
          } catch (e) {
            if (e === BREAK) return;
            if (e !== CONTINUE) throw e;
          }
        }
        this.execBlock(s.orelse);
        return;
      }
      case 'for': {
        const next = this.iter(this.evalExpr(s.iter));
        for (;;) {
          const item = next();
          if (item === undefined) break;
          this.assign(s.target, item);
          try {
            this.execBlock(s.body);
          } catch (e) {
            if (e === BREAK) return;
            if (e !== CONTINUE) throw e;
          }
          this.frame.line = s.line;
          this.step('line', s.line);
        }
        this.execBlock(s.orelse);
        return;
      }
      case 'break':
        throw BREAK;
      case 'continue':
        throw CONTINUE;
      case 'pass':
      case 'global':
        return;
      case 'return':
        throw new ReturnSig(s.value ? this.evalExpr(s.value) : NONE);
      case 'def': {
        const defaults = s.params.map((p) => (p.default ? this.evalExpr(p.default) : undefined));
        const { locals, globalDecl } = collectLocals(s.params, s.body);
        const fn = this.alloc({ type: 'function', name: s.name, params: s.params, defaults, body: s.body, expr: null, closure: this.closureScope(), locals, globalDecl, line: s.line });
        this.setName(s.name, fn);
        return;
      }
      case 'class':
        this.execClass(s);
        return;
      case 'import':
        for (const n of s.names) {
          const mod = importModule(n.module);
          // `import a.b` binds `a`; only one-level modules exist here, so the name is the module.
          this.setName(n.asname ?? n.module, mod);
        }
        return;
      case 'from': {
        const mod = importModule(s.module);
        const modName = mod.k === 'module' ? mod.name : s.module;
        const names = s.names ?? (MODULES[modName] ?? []).map((name) => ({ name, asname: null }));
        for (const n of names) {
          let v: Value;
          try {
            v = moduleAttr(modName, n.name);
          } catch (e) {
            if (e instanceof PyError && e.pyType === 'AttributeError') throw new PyError('ImportError', `cannot import name '${n.name}' from '${modName}' (unknown location)`);
            throw e;
          }
          this.setName(n.asname ?? n.name, v);
        }
        return;
      }
      case 'try':
        this.execTry(s);
        return;
      case 'raise':
        this.execRaise(s.exc);
        return;
      case 'del':
        for (const t of s.targets) this.del(t);
        return;
      case 'assert':
        if (!this.truthy(this.evalExpr(s.test))) {
          const err = new PyError('AssertionError', s.msg ? this.toStr(this.evalExpr(s.msg)) : '');
          if (s.msg) this.setExcValue(err, { k: 'exc', cls: 'AssertionError', args: [this.evalExpr(s.msg)] });
          throw err;
        }
        return;
    }
  }

  private setExcValue(err: PyError, v: Value): void {
    const c = this.capture(err);
    c.value = v;
  }

  excValueOf(err: PyError): Value {
    const c = this.captured.get(err);
    if (c?.value) return c.value;
    return { k: 'exc', cls: err.pyType, args: err.pyMessage === '' ? [] : [str(err.pyMessage)] };
  }

  private execTry(s: Extract<Stmt, { t: 'try' }>): void {
    try {
      let raised = false;
      try {
        this.execBlock(s.body);
      } catch (e) {
        if (!(e instanceof PyError)) throw e;
        raised = true;
        const h = s.handlers.find((hd) => this.handlerMatches(hd.types, e.pyType));
        if (!h) throw e;
        this.frame.line = h.line;
        this.step('line', h.line);
        if (h.name !== null) this.setName(h.name, this.excValueOf(e));
        this.handling.push(e);
        try {
          this.execBlock(h.body);
        } finally {
          this.handling.pop();
          if (h.name !== null) this.scope.vars.delete(h.name);
        }
      }
      if (!raised) this.execBlock(s.orelse);
    } finally {
      if (s.finalbody.length > 0) this.execBlock(s.finalbody);
    }
  }

  private handlerMatches(types: Expr | null, cls: string): boolean {
    if (types === null) return true;
    const tv = this.evalExpr(types);
    const check = (v: Value): boolean => {
      if (v.k === 'type' && this.isExc(v.name)) return this.excMatches(cls, v.name);
      throw new PyError('TypeError', 'catching classes that do not inherit from BaseException is not allowed');
    };
    const o = this.obj(tv);
    if (o?.type === 'tuple') return o.items.some(check);
    return check(tv);
  }

  private execRaise(exc: Expr | null): void {
    if (exc === null) {
      const cur = this.handling[this.handling.length - 1];
      if (!cur) throw new PyError('RuntimeError', 'No active exception to reraise');
      throw cur;
    }
    const v = this.evalExpr(exc);
    let ev: Value;
    if (v.k === 'type' && this.isExc(v.name)) ev = { k: 'exc', cls: v.name, args: [] };
    else if (v.k === 'exc') ev = v;
    else throw new PyError('TypeError', 'exceptions must derive from BaseException');
    if (ev.k !== 'exc') return;
    const msg = ev.cls === 'KeyError' && ev.args.length === 1 ? this.repr(ev.args[0]!) : this.excStr(ev);
    const err = new PyError(ev.cls, msg);
    this.setExcValue(err, ev);
    throw err;
  }

  excStr(v: Extract<Value, { k: 'exc' }>): string {
    if (v.args.length === 0) return '';
    if (v.args.length === 1) return v.cls === 'KeyError' ? this.repr(v.args[0]!) : this.toStr(v.args[0]!);
    return `(${v.args.map((a) => this.repr(a)).join(', ')})`;
  }

  // ------------------------------------------------------------------ classes

  isExc(name: string): boolean {
    return isExceptionClass(name) || this.excParents.has(name);
  }
  excMatches(cls: string, base: string): boolean {
    return exceptionMatches(cls, base, this.excParents);
  }

  /** Functions defined in a class body close over the enclosing scope, not over the class body. */
  private closureScope(): Scope {
    return this.scope.kind === 'class' ? (this.scope.parent ?? this.globals) : this.scope;
  }

  private execClass(s: Extract<Stmt, { t: 'class' }>): void {
    if (s.bases.length > 1) throw new LabStop('unsupported', 'multiple inheritance');
    const baseV = s.bases[0] ? this.evalExpr(s.bases[0]) : null;
    let base: number | null = null;
    let excBase: string | null = null;
    if (baseV !== null) {
      if (baseV.k === 'ref' && this.heap.get(baseV.id)?.type === 'class') base = baseV.id;
      else if (baseV.k === 'type' && this.isExc(baseV.name)) excBase = baseV.name;
      else if (baseV.k === 'type' && baseV.name === 'object') base = null;
      else if (baseV.k === 'type') throw new LabStop('unsupported', `subclassing built-in types like ${baseV.name}`);
      else throw new PyError('TypeError', `bases must be types, not ${this.tn(baseV)}`);
    }
    if (this.frames.length > MAX_DEPTH) throw new PyError('RecursionError', 'maximum recursion depth exceeded');
    const firstId = this.nextId;
    const saved = this.scope;
    const scope: Scope = { kind: 'class', vars: new Map(), locals: new Set(), globalDecl: new Set(), parent: saved };
    this.frames.push({ name: s.name, scope, line: s.line });
    this.scope = scope;
    try {
      this.execBlock(s.body);
    } finally {
      this.frames.pop();
      this.scope = saved;
    }
    if (excBase !== null) {
      for (const v of scope.vars.values()) if (this.obj(v)?.type === 'function') throw new LabStop('unsupported', 'methods on exception classes');
      this.excParents.set(s.name, excBase);
      this.setName(s.name, { k: 'type', name: s.name });
      return;
    }
    const cls = this.alloc({ type: 'class', name: s.name, base, attrs: scope.vars });
    for (const v of scope.vars.values()) {
      if (v.k !== 'ref' || v.id < firstId) continue;
      const f = this.heap.get(v.id);
      if (f?.type === 'function' && f.owner === undefined && cls.k === 'ref') {
        f.owner = cls.id;
        f.qualname = `${s.name}.${f.name}`;
      }
    }
    this.setName(s.name, cls);
  }

  className(id: number): string {
    const c = this.heap.get(id);
    return c?.type === 'class' ? c.name : 'object';
  }

  /** `name` on class `start` or one of its parents. */
  classLookup(start: number | null, name: string): Value | undefined {
    let id = start;
    for (let guard = 0; id !== null && guard < 1000; guard++) {
      const c = this.heap.get(id);
      if (c?.type !== 'class') return undefined;
      const v = c.attrs.get(name);
      if (v !== undefined) return v;
      id = c.base;
    }
    return undefined;
  }

  /** Every attribute name visible on a class (for "Did you mean" suggestions). */
  private classNames(start: number | null): string[] {
    const out: string[] = [];
    let id = start;
    for (let guard = 0; id !== null && guard < 1000; guard++) {
      const c = this.heap.get(id);
      if (c?.type !== 'class') break;
      out.push(...c.attrs.keys());
      id = c.base;
    }
    return out;
  }

  isSubclass(id: number, base: number): boolean {
    let c: number | null = id;
    for (let guard = 0; c !== null && guard < 1000; guard++) {
      if (c === base) return true;
      const o = this.heap.get(c);
      c = o?.type === 'class' ? o.base : null;
    }
    return false;
  }

  private bindIfFunction(f: Value, self: Value): Value {
    return this.obj(f)?.type === 'function' ? { k: 'bound', self, fn: f } : f;
  }

  /** The special method `name` of an instance's class, bound to it; null when the class has none. */
  private dunder(v: Value, name: string): Value | null {
    if (v.k !== 'ref') return null;
    const o = this.heap.get(v.id);
    if (o?.type !== 'instance') return null;
    const f = this.classLookup(o.cls, name);
    return f === undefined ? null : this.bindIfFunction(f, v);
  }

  private callDunder(v: Value, name: string, args: Value[]): Value | null {
    const m = this.dunder(v, name);
    return m === null ? null : this.call(m, args, new Map());
  }

  private instantiate(id: number, c: ClassObj, args: Value[], kwargs: Map<string, Value>): Value {
    const inst = this.alloc({ type: 'instance', cls: id, attrs: new Map() });
    const init = this.classLookup(id, '__init__');
    if (init === undefined) {
      if (args.length > 0 || kwargs.size > 0) throw new PyError('TypeError', `${c.name}() takes no arguments`);
      return inst;
    }
    const r = this.call(this.bindIfFunction(init, inst), args, kwargs);
    if (r.k !== 'none') throw new PyError('TypeError', `__init__() should return None, not '${this.tn(r)}'`);
    return inst;
  }

  private noAttr(o: Value, name: string, candidates: readonly string[]): never {
    const h = this.obj(o);
    const msg = h?.type === 'class' ? `type object '${h.name}' has no attribute '${name}'` : `'${this.tn(o)}' object has no attribute '${name}'`;
    const err = new PyError('AttributeError', msg);
    err.missingName = name;
    const sug = suggest(name, [...new Set(candidates)].sort());
    if (sug !== null) err.suggestion = `. Did you mean: '${sug}'?`;
    throw err;
  }

  /** Attributes of program classes, their instances and `super()`; undefined for other values. */
  private userAttr(o: Value, name: string): Value | undefined {
    if (o.k === 'super') {
      const c = this.heap.get(o.cls);
      const v = this.classLookup(c?.type === 'class' ? c.base : null, name);
      if (v !== undefined) return this.bindIfFunction(v, o.self);
      if (name === '__init__') return { k: 'builtin', name: 'object.__init__' };
      return this.noAttr(o, name, []);
    }
    if (o.k !== 'ref') return undefined;
    const h = this.heap.get(o.id);
    if (h?.type === 'instance') {
      const own = h.attrs.get(name);
      if (own !== undefined) return own;
      if (name === '__class__') return { k: 'ref', id: h.cls };
      if (name === '__dict__') return this.newDict([...h.attrs].map(([k, v]) => [str(k), v]));
      const v = this.classLookup(h.cls, name);
      if (v !== undefined) return this.bindIfFunction(v, o);
      return this.noAttr(o, name, [...h.attrs.keys(), ...this.classNames(h.cls)]);
    }
    if (h?.type === 'class') {
      if (name === '__name__') return str(h.name);
      const v = this.classLookup(o.id, name);
      if (v !== undefined) return v;
      return this.noAttr(o, name, this.classNames(o.id));
    }
    return undefined;
  }

  setAttr(o: Value, name: string, v: Value): void {
    const h = this.obj(o);
    if (h?.type === 'instance' || h?.type === 'class') {
      h.attrs.set(name, v);
      return;
    }
    if (o.k === 'module') throw new LabStop('unsupported', 'changing a module');
    throw new PyError('AttributeError', `'${this.tn(o)}' object has no attribute '${name}'`);
  }

  /** `isinstance(v, t)` for one type `t`. */
  private isInstance(v: Value, t: Value): boolean {
    const tc = this.obj(t);
    const vo = this.obj(v);
    if (tc?.type === 'class' && t.k === 'ref') return vo?.type === 'instance' && this.isSubclass(vo.cls, t.id);
    if (t.k !== 'type') throw new PyError('TypeError', 'isinstance() arg 2 must be a type, a tuple of types, or a union');
    if (t.name === 'object') return true;
    if (vo?.type === 'instance' || vo?.type === 'class') return t.name === 'type' && vo.type === 'class';
    if (this.isExc(t.name) && v.k === 'exc') return this.excMatches(v.cls, t.name);
    const actual = this.tn(v);
    if (actual === t.name) return true;
    if (t.name === 'int' && actual === 'bool') return true;
    if (t.name === 'dict' && vo?.type === 'dict') return true;
    return false;
  }

  /** (key, value) pairs of a dict or of an iterable of pairs (dict(), dict.update, defaultdict). */
  pairs(src: Value): [Value, Value][] {
    const o = this.obj(src);
    if (o?.type === 'dict') return [...o.map.values()].map((e) => [e.key, e.value]);
    return this.toArray(src).map((pair, i) => {
      const kv = this.toArray(pair);
      if (kv.length !== 2) throw new PyError('ValueError', `dictionary update sequence element #${String(i)} has length ${String(kv.length)}; 2 is required`);
      return [kv[0]!, kv[1]!];
    });
  }

  isCallable(v: Value): boolean {
    if (v.k === 'builtin' || v.k === 'type' || v.k === 'method' || v.k === 'bound') return true;
    const o = this.obj(v);
    if (o?.type === 'function' || o?.type === 'class') return true;
    return o?.type === 'instance' && this.classLookup(o.cls, '__call__') !== undefined;
  }

  /** `<__main__.Dog object at 0x…>`; the address matches id(). */
  private defaultRepr(v: Value): string {
    const addr = v.k === 'ref' ? 4_300_000 + v.id * 16 : 0;
    return `<__main__.${this.tn(v)} object at 0x${addr.toString(16).padStart(12, '0')}>`;
  }

  // ------------------------------------------------------------------ names & assignment

  lookup(name: string): Value {
    let s: Scope | null = this.scope;
    while (s) {
      if (s.kind === 'module') {
        const v = s.vars.get(name);
        if (v !== undefined) return v;
        break;
      }
      if (s.kind === 'class') {
        const v = s.vars.get(name);
        if (v !== undefined) return v;
        s = s.parent;
        continue;
      }
      if (s.globalDecl.has(name)) {
        s = this.globals;
        continue;
      }
      if (s.locals.has(name)) {
        const v = s.vars.get(name);
        if (v !== undefined) return v;
        if (s.kind === 'function') throw new PyError('UnboundLocalError', `cannot access local variable '${name}' where it is not associated with a value`);
      }
      s = s.parent;
    }
    const b = this.builtin(name);
    if (b) return b;
    const err = new PyError('NameError', `name '${name}' is not defined`);
    err.missingName = name;
    const candidates = [...(this.scope.kind === 'module' ? [] : [...this.scope.vars.keys()]), ...this.globals.vars.keys(), ...BUILTIN_NAMES];
    const sug = suggest(name, candidates);
    if (sug !== null) err.suggestion = `. Did you mean: '${sug}'?`;
    throw err;
  }

  builtin(name: string): Value | null {
    if (name === 'None') return NONE;
    if (SUPPORTED_BUILTINS.has(name)) return { k: 'builtin', name };
    if (TYPE_NAMES.has(name) || isExceptionClass(name)) return { k: 'type', name };
    if (BUILTIN_NAMES.includes(name)) return { k: 'builtin', name };
    return null;
  }

  setName(name: string, v: Value): void {
    const s = this.scope;
    if (s.kind !== 'module' && s.globalDecl.has(name)) this.globals.vars.set(name, v);
    else s.vars.set(name, v);
  }

  assign(t: Expr, v: Value): void {
    switch (t.t) {
      case 'name':
        this.setName(t.id, v);
        return;
      case 'tuple':
      case 'list': {
        const items = this.toArray(v, true);
        if (items.length < t.items.length) throw new PyError('ValueError', `not enough values to unpack (expected ${String(t.items.length)}, got ${String(items.length)})`);
        if (items.length > t.items.length) throw new PyError('ValueError', `too many values to unpack (expected ${String(t.items.length)})`);
        t.items.forEach((it, i) => this.assign(it, items[i]!));
        return;
      }
      case 'sub':
        this.setItem(this.evalExpr(t.obj), t.index, v);
        return;
      case 'attr':
        this.setAttr(this.evalExpr(t.obj), t.name, v);
        return;
      default:
        throw new PyError('SyntaxError', 'cannot assign to expression');
    }
  }

  private augAssign(target: Expr, op: string, valueExpr: Expr): void {
    if (target.t === 'name') {
      const cur = this.lookup(target.id);
      const rhs = this.evalExpr(valueExpr);
      this.setName(target.id, this.inplace(op, cur, rhs));
      return;
    }
    if (target.t === 'sub') {
      const container = this.evalExpr(target.obj);
      const key = target.index.t === 'slice' ? null : this.evalExpr(target.index);
      const cur = key === null ? this.getSlice(container, target.index) : this.getItem(container, key);
      const rhs = this.evalExpr(valueExpr);
      const nv = this.inplace(op, cur, rhs);
      if (key === null) this.setItem(container, target.index, nv);
      else this.setItemValue(container, key, nv);
      return;
    }
    if (target.t === 'attr') {
      const o = this.evalExpr(target.obj);
      const cur = this.getAttr(o, target.name);
      const rhs = this.evalExpr(valueExpr);
      this.setAttr(o, target.name, this.inplace(op, cur, rhs));
    }
  }

  /** x op= y: lists extend / repeat in place (aliasing stays visible). */
  private inplace(op: string, cur: Value, rhs: Value): Value {
    const o = this.obj(cur);
    if (o?.type === 'list' && op === '+') {
      const add = this.toArray(rhs, false, true);
      this.checkLen(o.items.length + add.length);
      o.items.push(...add);
      return cur;
    }
    if (o?.type === 'list' && op === '*') {
      const n = this.repeatCount(rhs);
      const base = [...o.items];
      this.checkLen(base.length * Math.max(0, n));
      o.items.length = 0;
      for (let i = 0; i < n; i++) o.items.push(...base);
      return cur;
    }
    if (o?.type === 'dict' && op === '|') {
      throw new LabStop('unsupported', 'dict |= merge');
    }
    return this.binop(op, cur, rhs, true);
  }

  private del(t: Expr): void {
    if (t.t === 'name') {
      const s = this.scope.kind !== 'module' && this.scope.globalDecl.has(t.id) ? this.globals : this.scope;
      if (!s.vars.has(t.id)) {
        this.lookup(t.id);
        throw new PyError('NameError', `name '${t.id}' is not defined`);
      }
      s.vars.delete(t.id);
      return;
    }
    if (t.t === 'tuple' || t.t === 'list') {
      t.items.forEach((x) => this.del(x));
      return;
    }
    if (t.t === 'sub') {
      const c = this.evalExpr(t.obj);
      const o = this.obj(c);
      if (o?.type === 'list') {
        if (t.index.t === 'slice') {
          const idx = this.sliceIdx(o.items.length, t.index);
          const set = new Set(idx);
          o.items = o.items.filter((_, i) => !set.has(i));
          return;
        }
        const i = this.normIndex(this.evalExpr(t.index), o.items.length, 'list', 'list assignment index out of range');
        o.items.splice(i, 1);
        return;
      }
      if (o?.type === 'dict') {
        const k = this.evalExpr(t.index);
        const h = this.hash(k);
        if (!o.map.has(h)) this.keyError(k);
        o.map.delete(h);
        return;
      }
      throw new PyError('TypeError', `'${typeName(c, this.heap)}' object doesn't support item deletion`);
    }
    if (t.t === 'attr') {
      const o = this.evalExpr(t.obj);
      const h = this.obj(o);
      if ((h?.type === 'instance' || h?.type === 'class') && h.attrs.has(t.name)) {
        h.attrs.delete(t.name);
        return;
      }
      throw new PyError('AttributeError', h?.type === 'class' ? `type object '${h.name}' has no attribute '${t.name}'` : `'${this.tn(o)}' object has no attribute '${t.name}'`);
    }
    throw new LabStop('unsupported', 'del on this target');
  }

  // ------------------------------------------------------------------ expressions

  evalExpr(e: Expr): Value {
    switch (e.t) {
      case 'int':
        return { k: 'int', v: e.v };
      case 'float':
        return float(e.v);
      case 'str':
        return str(e.v);
      case 'fstr':
        return str(this.fstring(e.parts));
      case 'const':
        return e.v === 'None' ? NONE : e.v === 'True' ? TRUE : FALSE;
      case 'name':
        return this.lookup(e.id);
      case 'bin':
        return this.binop(e.op, this.evalExpr(e.l), this.evalExpr(e.r), false);
      case 'unary':
        return this.unary(e.op, this.evalExpr(e.e));
      case 'bool': {
        let v: Value = NONE;
        for (const x of e.values) {
          v = this.evalExpr(x);
          const t = this.truthy(v);
          if (e.op === 'and' ? !t : t) return v;
        }
        return v;
      }
      case 'cmp': {
        let left = this.evalExpr(e.left);
        for (let i = 0; i < e.ops.length; i++) {
          const right = this.evalExpr(e.rights[i]!);
          if (!this.compare(e.ops[i]!, left, right)) return FALSE;
          left = right;
        }
        return TRUE;
      }
      case 'call': {
        const fn = this.evalExpr(e.fn);
        const args: Value[] = [];
        for (const a of e.args) {
          if (a.t === 'star') args.push(...this.toArray(this.evalExpr(a.e)));
          else args.push(this.evalExpr(a));
        }
        const kwargs = new Map<string, Value>();
        for (const kw of e.kwargs) kwargs.set(kw.name, this.evalExpr(kw.value));
        return this.call(fn, args, kwargs);
      }
      case 'attr':
        return this.getAttr(this.evalExpr(e.obj), e.name);
      case 'sub': {
        const o = this.evalExpr(e.obj);
        if (e.index.t === 'slice') return this.getSlice(o, e.index);
        return this.getItem(o, this.evalExpr(e.index));
      }
      case 'slice':
        throw new LabStop('unsupported', 'slice objects');
      case 'star':
        throw new LabStop('unsupported', 'starred expressions (*x)');
      case 'list':
        return this.newList(e.items.map((x) => this.evalExpr(x)));
      case 'tuple':
        return this.newTuple(e.items.map((x) => this.evalExpr(x)));
      case 'dict': {
        const pairs: [Value, Value][] = [];
        e.keys.forEach((k, i) => pairs.push([this.evalExpr(k), this.evalExpr(e.values[i]!)]));
        return this.newDict(pairs);
      }
      case 'listcomp': {
        const out: Value[] = [];
        this.comprehension(e.gens, () => out.push(this.evalExpr(e.elt)));
        if (e.gen) return { k: 'iter', kind: 'generator', items: out, pos: 0 };
        return this.newList(out);
      }
      case 'dictcomp': {
        const pairs: [Value, Value][] = [];
        this.comprehension(e.gens, () => pairs.push([this.evalExpr(e.key), this.evalExpr(e.value)]));
        return this.newDict(pairs);
      }
      case 'ifexp':
        return this.truthy(this.evalExpr(e.test)) ? this.evalExpr(e.body) : this.evalExpr(e.orelse);
      case 'lambda': {
        const defaults = e.params.map((p) => (p.default ? this.evalExpr(p.default) : undefined));
        return this.alloc({
          type: 'function',
          name: '<lambda>',
          params: e.params,
          defaults,
          body: null,
          expr: e.body,
          closure: this.closureScope(),
          locals: new Set(e.params.map((p) => p.name)),
          globalDecl: new Set(),
          line: e.line,
        });
      }
    }
  }

  private comprehension(gens: readonly Gen[], emit: () => void): void {
    const names = new Set<string>();
    const collect = (t: Expr) => {
      if (t.t === 'name') names.add(t.id);
      else if (t.t === 'tuple' || t.t === 'list') t.items.forEach(collect);
    };
    gens.forEach((g) => collect(g.target));
    const first = gens[0];
    if (!first) return;
    const firstIter = this.iter(this.evalExpr(first.iter));
    const saved = this.scope;
    this.scope = { kind: 'comp', vars: new Map(), locals: names, globalDecl: new Set(), parent: saved };
    try {
      const loop = (gi: number, next: Iter) => {
        const g = gens[gi]!;
        for (;;) {
          const item = next();
          if (item === undefined) return;
          this.tick();
          this.assign(g.target, item);
          if (!g.ifs.every((c) => this.truthy(this.evalExpr(c)))) continue;
          if (gi + 1 < gens.length) loop(gi + 1, this.iter(this.evalExpr(gens[gi + 1]!.iter)));
          else emit();
        }
      };
      loop(0, firstIter);
    } finally {
      this.scope = saved;
    }
  }

  private fstring(parts: readonly FPart[]): string {
    let out = '';
    for (const p of parts) {
      if (typeof p === 'string') {
        out += p;
        continue;
      }
      const v = this.evalExpr(p.expr);
      if (p.debug !== null) out += p.debug;
      const spec = p.spec === null ? '' : this.fstring(p.spec);
      if (p.conv === 'r' || p.conv === 'a') out += formatValue({ k: 'str', v: this.repr(v) }, spec);
      else if (p.conv === 's') out += formatValue({ k: 'str', v: this.toStr(v) }, spec);
      else out += this.format(v, spec);
    }
    this.checkLen(out.length);
    return out;
  }

  format(v: Value, spec: string): string {
    return formatValue(this.formattable(v, spec), spec);
  }

  private formattable(v: Value, spec: string): Formattable {
    switch (v.k) {
      case 'str':
        return v;
      case 'int':
        return v;
      case 'float':
        return v;
      case 'bool':
        return spec === '' ? { k: 'other', tname: 'bool', text: v.v ? 'True' : 'False' } : { k: 'int', v: v.v ? 1n : 0n };
      default:
        return { k: 'other', tname: typeName(v, this.heap), text: this.toStr(v) };
    }
  }

  // ------------------------------------------------------------------ operators

  truthy(v: Value): boolean {
    switch (v.k) {
      case 'none':
        return false;
      case 'bool':
        return v.v;
      case 'int':
        return v.v !== 0n;
      case 'float':
        return v.v !== 0;
      case 'str':
        return v.v.length > 0;
      case 'ref': {
        const o = this.heap.get(v.id);
        if (!o) return true;
        if (o.type === 'list' || o.type === 'tuple') return o.items.length > 0;
        if (o.type === 'dict') return o.map.size > 0;
        if (o.type === 'range') return this.rangeLen(o) > 0;
        if (o.type === 'instance') {
          const b = this.callDunder(v, '__bool__', []);
          if (b !== null) return this.truthy(b);
          const n = this.callDunder(v, '__len__', []);
          if (n !== null) return this.truthy(n);
        }
        return true;
      }
      case 'view': {
        const d = this.heap.get(v.dict);
        return d?.type === 'dict' ? d.map.size > 0 : false;
      }
      default:
        return true;
    }
  }

  tn(v: Value): string {
    return typeName(v, this.heap);
  }

  num(v: Value): { int: bigint } | { float: number } | null {
    if (v.k === 'int') return { int: v.v };
    if (v.k === 'bool') return { int: v.v ? 1n : 0n };
    if (v.k === 'float') return { float: v.v };
    return null;
  }

  private repeatCount(v: Value): number {
    if (v.k === 'int' || v.k === 'bool') {
      const n = v.k === 'bool' ? (v.v ? 1 : 0) : Number(v.v);
      return n < 0 ? 0 : n;
    }
    throw new PyError('TypeError', `can't multiply sequence by non-int of type '${this.tn(v)}'`);
  }

  private checkBits(x: bigint): Value {
    const bits = (x < 0n ? -x : x).toString(16).length * 4;
    if (bits > MAX_INT_BITS) throw new LabStop('size');
    return { k: 'int', v: x };
  }

  binop(op: string, a: Value, b: Value, inplace: boolean): Value {
    const na = this.num(a);
    const nb = this.num(b);
    if (na && nb) {
      if ('int' in na && 'int' in nb) {
        if (a.k === 'bool' && b.k === 'bool' && (op === '&' || op === '|' || op === '^')) {
          const x = a.v as boolean;
          const y = b.v as boolean;
          return bool(op === '&' ? x && y : op === '|' ? x || y : x !== y);
        }
        return this.intOp(op, na.int, nb.int);
      }
      const x = 'int' in na ? Number(na.int) : na.float;
      const y = 'int' in nb ? Number(nb.int) : nb.float;
      return this.floatOp(op, x, y, a, b);
    }
    const dn = OP_DUNDER[op];
    if (dn !== undefined && (a.k === 'ref' || b.k === 'ref')) {
      const r = (inplace ? this.callDunder(a, `__i${dn}__`, [b]) : null) ?? this.callDunder(a, `__${dn}__`, [b]) ?? this.callDunder(b, `__r${dn}__`, [a]);
      if (r !== null) return r;
    }
    const sym = inplace ? `${op}=` : op;
    const oa = this.obj(a);
    const ob = this.obj(b);
    if (op === '+') {
      if (a.k === 'str') {
        if (b.k === 'str') {
          this.checkLen(a.v.length + b.v.length);
          return str(a.v + b.v);
        }
        throw new PyError('TypeError', `can only concatenate str (not "${this.tn(b)}") to str`);
      }
      if (oa?.type === 'list') {
        if (ob?.type === 'list') return this.newList([...oa.items, ...ob.items]);
        throw new PyError('TypeError', `can only concatenate list (not "${this.tn(b)}") to list`);
      }
      if (oa?.type === 'tuple') {
        if (ob?.type === 'tuple') return this.newTuple([...oa.items, ...ob.items]);
        throw new PyError('TypeError', `can only concatenate tuple (not "${this.tn(b)}") to tuple`);
      }
    }
    if (op === '*') {
      const seqA = a.k === 'str' || oa?.type === 'list' || oa?.type === 'tuple';
      const seqB = b.k === 'str' || ob?.type === 'list' || ob?.type === 'tuple';
      if (seqA || seqB) {
        const [seq, n] = seqA ? [a, b] : [b, a];
        const count = this.repeatCount(n);
        const o = this.obj(seq);
        if (seq.k === 'str') {
          this.checkLen(seq.v.length * count);
          return str(seq.v.repeat(count));
        }
        if (o?.type === 'list' || o?.type === 'tuple') {
          this.checkLen(o.items.length * count);
          const items: Value[] = [];
          for (let i = 0; i < count; i++) items.push(...o.items);
          return o.type === 'list' ? this.newList(items) : this.newTuple(items);
        }
      }
    }
    if (op === '%' && a.k === 'str') throw new LabStop('unsupported', "printf-style formatting ('%s' % x): use an f-string");
    if (op === '|' && oa?.type === 'dict' && ob?.type === 'dict') {
      const out = new Map(oa.map);
      for (const [k, e] of ob.map) out.set(k, e);
      return this.alloc({ type: 'dict', map: out });
    }
    throw new PyError('TypeError', `unsupported operand type(s) for ${sym}: '${this.tn(a)}' and '${this.tn(b)}'`);
  }

  private intOp(op: string, x: bigint, y: bigint): Value {
    switch (op) {
      case '+':
        return this.checkBits(x + y);
      case '-':
        return this.checkBits(x - y);
      case '*':
        return this.checkBits(x * y);
      case '/':
        if (y === 0n) throw new PyError('ZeroDivisionError', 'division by zero');
        return float(Number(x) / Number(y));
      case '//': {
        if (y === 0n) throw new PyError('ZeroDivisionError', 'integer division or modulo by zero');
        let q = x / y;
        if (x % y !== 0n && (x < 0n) !== (y < 0n)) q -= 1n;
        return int(q);
      }
      case '%': {
        if (y === 0n) throw new PyError('ZeroDivisionError', 'integer modulo by zero');
        let r = x % y;
        if (r !== 0n && (r < 0n) !== (y < 0n)) r += y;
        return int(r);
      }
      case '**': {
        if (y < 0n) {
          if (x === 0n) throw new PyError('ZeroDivisionError', '0.0 cannot be raised to a negative power');
          return float(Number(x) ** Number(y));
        }
        const bits = BigInt((x < 0n ? -x : x).toString(2).length);
        if (x !== 0n && x !== 1n && x !== -1n && bits * y > BigInt(MAX_INT_BITS)) throw new LabStop('size');
        return int(x ** y);
      }
      case '&':
        return int(x & y);
      case '|':
        return int(x | y);
      case '^':
        return int(x ^ y);
      case '<<':
        if (y < 0n) throw new PyError('ValueError', 'negative shift count');
        if (y > BigInt(MAX_INT_BITS)) throw new LabStop('size');
        return this.checkBits(x << y);
      case '>>':
        if (y < 0n) throw new PyError('ValueError', 'negative shift count');
        return int(x >> y);
      default:
        throw new PyError('TypeError', `unsupported operand type(s) for ${op}: 'int' and 'int'`);
    }
  }

  private floatOp(op: string, x: number, y: number, a: Value, b: Value): Value {
    switch (op) {
      case '+':
        return float(x + y);
      case '-':
        return float(x - y);
      case '*':
        return float(x * y);
      case '/':
        if (y === 0) throw new PyError('ZeroDivisionError', 'float division by zero');
        return float(x / y);
      case '//':
        if (y === 0) throw new PyError('ZeroDivisionError', 'float floor division by zero');
        return float(Math.floor(x / y));
      case '%': {
        if (y === 0) throw new PyError('ZeroDivisionError', 'float modulo by zero');
        let r = x % y;
        if (r !== 0 && r < 0 !== y < 0) r += y;
        return float(r);
      }
      case '**': {
        if (x === 0 && y < 0) throw new PyError('ZeroDivisionError', '0.0 cannot be raised to a negative power');
        if (x < 0 && !Number.isInteger(y)) throw new LabStop('unsupported', 'complex numbers');
        const r = x ** y;
        if (!Number.isFinite(r) && Number.isFinite(x) && Number.isFinite(y)) throw new PyError('OverflowError', "(34, 'Numerical result out of range')");
        return float(r);
      }
      default:
        throw new PyError('TypeError', `unsupported operand type(s) for ${op}: '${this.tn(a)}' and '${this.tn(b)}'`);
    }
  }

  private unary(op: string, v: Value): Value {
    if (op === 'not') return bool(!this.truthy(v));
    const n = this.num(v);
    if (!n) throw new PyError('TypeError', `bad operand type for unary ${op}: '${this.tn(v)}'`);
    if ('int' in n) {
      if (op === '-') return int(-n.int);
      if (op === '+') return int(n.int);
      return int(~n.int);
    }
    if (op === '~') throw new PyError('TypeError', "bad operand type for unary ~: 'float'");
    return float(op === '-' ? -n.float : n.float);
  }

  eq(a: Value, b: Value): boolean {
    const na = this.num(a);
    const nb = this.num(b);
    if (na && nb) {
      if ('int' in na && 'int' in nb) return na.int === nb.int;
      const x = 'int' in na ? na.int : na.float;
      const y = 'int' in nb ? nb.int : nb.float;
      if (typeof x === 'bigint' && typeof y === 'number') return Number.isInteger(y) ? x === BigInt(y) : false;
      if (typeof x === 'number' && typeof y === 'bigint') return Number.isInteger(x) ? BigInt(x) === y : false;
      return x === y;
    }
    if (a.k === 'str' && b.k === 'str') return a.v === b.v;
    const custom = this.callDunder(a, '__eq__', [b]) ?? this.callDunder(b, '__eq__', [a]);
    if (custom !== null) return this.truthy(custom);
    if (a.k === 'none' || b.k === 'none') return a.k === b.k;
    if (a.k === 'module' && b.k === 'module') return a.name === b.name;
    if (a.k === 'ref' && b.k === 'ref') {
      if (a.id === b.id) return true;
      const oa = this.heap.get(a.id);
      const ob = this.heap.get(b.id);
      if (!oa || !ob || oa.type !== ob.type) return false;
      if ((oa.type === 'list' || oa.type === 'tuple') && (ob.type === 'list' || ob.type === 'tuple')) {
        if (oa.items.length !== ob.items.length) return false;
        this.tick(oa.items.length);
        return oa.items.every((x, i) => this.eq(x, ob.items[i]!));
      }
      if (oa.type === 'dict' && ob.type === 'dict') {
        if (oa.map.size !== ob.map.size) return false;
        for (const [k, e] of oa.map) {
          const o = ob.map.get(k);
          if (!o || !this.eq(e.value, o.value)) return false;
        }
        return true;
      }
      if (oa.type === 'range' && ob.type === 'range') return this.repr(a) === this.repr(b);
      return false;
    }
    if (a.k === 'type' && b.k === 'type') return a.name === b.name;
    if (a.k === 'builtin' && b.k === 'builtin') return a.name === b.name;
    if (a.k === 'view' && b.k === 'view') return a.kind === b.kind && a.dict === b.dict;
    return a === b;
  }

  is(a: Value, b: Value): boolean {
    if (a.k === 'ref' && b.k === 'ref') return a.id === b.id;
    if (a.k !== b.k) return false;
    switch (a.k) {
      case 'none':
        return true;
      case 'bool':
        return a.v === (b as typeof a).v;
      case 'int': {
        const y = (b as typeof a).v;
        return a.v === y && a.v >= -5n && a.v <= 256n;
      }
      case 'str':
        return a.v === (b as typeof a).v && /^[A-Za-z0-9_]*$/.test(a.v);
      case 'type':
      case 'builtin':
        return a.name === (b as typeof a).name;
      default:
        return a === b;
    }
  }

  lt(a: Value, b: Value, op: string): boolean {
    const na = this.num(a);
    const nb = this.num(b);
    if (na && nb) {
      const x = 'int' in na ? na.int : na.float;
      const y = 'int' in nb ? nb.int : nb.float;
      if (typeof x === 'bigint' && typeof y === 'bigint') return x < y;
      return Number(x) < Number(y);
    }
    if (a.k === 'str' && b.k === 'str') return a.v < b.v;
    const oa = this.obj(a);
    const ob = this.obj(b);
    if (oa && ob && oa.type === ob.type && (oa.type === 'list' || oa.type === 'tuple') && (ob.type === 'list' || ob.type === 'tuple')) {
      const n = Math.min(oa.items.length, ob.items.length);
      for (let i = 0; i < n; i++) {
        const x = oa.items[i]!;
        const y = ob.items[i]!;
        if (!this.eq(x, y)) return this.lt(x, y, op);
      }
      return oa.items.length < ob.items.length;
    }
    const custom = this.callDunder(a, '__lt__', [b]) ?? this.callDunder(b, '__gt__', [a]);
    if (custom !== null) return this.truthy(custom);
    throw new PyError('TypeError', `'${op}' not supported between instances of '${this.tn(a)}' and '${this.tn(b)}'`);
  }

  compare(op: string, a: Value, b: Value): boolean {
    switch (op) {
      case '==':
        return this.eq(a, b);
      case '!=':
        return !this.eq(a, b);
      case '<':
        return this.lt(a, b, '<');
      case '>':
        return this.lt(b, a, '>');
      case '<=':
        return this.eq(a, b) ? this.ltOrSame(a, b, '<=') : this.lt(a, b, '<=');
      case '>=':
        return this.eq(a, b) ? this.ltOrSame(b, a, '>=') : this.lt(b, a, '>=');
      case 'is':
        return this.is(a, b);
      case 'is not':
        return !this.is(a, b);
      case 'in':
        return this.contains(b, a);
      case 'not in':
        return !this.contains(b, a);
      default:
        throw new LabStop('unsupported', op);
    }
  }

  /** Equal values still need comparable types for <= (e.g. [] <= {} raises). */
  private ltOrSame(a: Value, b: Value, op: string): boolean {
    if (this.num(a) && this.num(b)) return true;
    if (a.k === 'str' && b.k === 'str') return true;
    const oa = this.obj(a);
    const ob = this.obj(b);
    if (oa && ob && oa.type === ob.type && (oa.type === 'list' || oa.type === 'tuple')) return true;
    this.lt(a, b, op);
    return true;
  }

  contains(container: Value, item: Value): boolean {
    if (container.k === 'str') {
      if (item.k !== 'str') throw new PyError('TypeError', `'in <string>' requires string as left operand, not ${this.tn(item)}`);
      return container.v.includes(item.v);
    }
    const o = this.obj(container);
    if (o?.type === 'list' || o?.type === 'tuple') {
      this.tick(o.items.length);
      return o.items.some((x) => this.is(x, item) || this.eq(x, item));
    }
    if (o?.type === 'dict') return o.map.has(this.hash(item));
    if (o?.type === 'range') {
      const n = this.num(item);
      if (!n) return false;
      const x = 'int' in n ? n.int : Number.isInteger(n.float) ? BigInt(n.float) : null;
      if (x === null) return false;
      if (o.step > 0n ? x < o.start || x >= o.stop : x > o.start || x <= o.stop) return false;
      return (x - o.start) % o.step === 0n;
    }
    if (container.k === 'view') {
      const d = this.heap.get(container.dict);
      if (d?.type !== 'dict') return false;
      if (container.kind === 'keys') return d.map.has(this.hash(item));
      return this.toArray(container, false).some((x) => this.eq(x, item));
    }
    if (container.k === 'iter') {
      for (;;) {
        const x = container.items[container.pos];
        if (x === undefined) return false;
        container.pos++;
        if (this.eq(x, item)) return true;
      }
    }
    const custom = this.callDunder(container, '__contains__', [item]);
    if (custom !== null) return this.truthy(custom);
    if (this.dunder(container, '__iter__') !== null) return this.toArray(container).some((x) => this.eq(x, item));
    throw new PyError('TypeError', `argument of type '${this.tn(container)}' is not iterable`);
  }

  hash(v: Value): string {
    const h = hashKey(v, this.heap);
    if (h === null) throw new PyError('TypeError', `unhashable type: '${this.tn(v)}'`);
    return h;
  }

  dictSet(map: Map<string, DictEntry>, k: Value, v: Value): void {
    const h = this.hash(k);
    const cur = map.get(h);
    if (cur) cur.value = v;
    else {
      this.checkLen(map.size + 1);
      map.set(h, { key: k, value: v });
    }
  }

  keyError(k: Value): never {
    const err = new PyError('KeyError', this.repr(k));
    this.setExcValue(err, { k: 'exc', cls: 'KeyError', args: [k] });
    throw err;
  }

  // ------------------------------------------------------------------ indexing

  private intIndex(v: Value): bigint | null {
    if (v.k === 'int') return v.v;
    if (v.k === 'bool') return v.v ? 1n : 0n;
    return null;
  }

  private normIndex(idx: Value, len: number, kind: string, outOfRange: string): number {
    const i = this.intIndex(idx);
    if (i === null) {
      if (kind === 'str') throw new PyError('TypeError', `string indices must be integers, not '${this.tn(idx)}'`);
      throw new PyError('TypeError', `${kind} indices must be integers or slices, not ${this.tn(idx)}`);
    }
    let n = Number(i);
    if (n < 0) n += len;
    if (n < 0 || n >= len) throw new PyError('IndexError', outOfRange);
    return n;
  }

  getItem(o: Value, idx: Value): Value {
    if (o.k === 'str') {
      const chars = [...o.v];
      return str(chars[this.normIndex(idx, chars.length, 'str', 'string index out of range')]!);
    }
    const h = this.obj(o);
    if (h?.type === 'list') return h.items[this.normIndex(idx, h.items.length, 'list', 'list index out of range')]!;
    if (h?.type === 'tuple') return h.items[this.normIndex(idx, h.items.length, 'tuple', 'tuple index out of range')]!;
    if (h?.type === 'dict') {
      const e = h.map.get(this.hash(idx));
      if (!e) {
        // Counter counts a missing key as 0; defaultdict creates it with its factory.
        if (h.kind === 'Counter') return int(0);
        if (h.kind === 'defaultdict' && h.factory !== undefined && h.factory.k !== 'none') {
          const v = this.call(h.factory, [], new Map());
          this.dictSet(h.map, idx, v);
          return v;
        }
        this.keyError(idx);
      }
      return e.value;
    }
    const custom = this.callDunder(o, '__getitem__', [idx]);
    if (custom !== null) return custom;
    if (h?.type === 'range') {
      const len = this.rangeLen(h);
      const i = this.normIndex(idx, len, 'range', 'range object index out of range');
      return int(h.start + BigInt(i) * h.step);
    }
    if (o.k === 'type') throw new LabStop('unsupported', 'type parameters like list[int]');
    throw new PyError('TypeError', `'${this.tn(o)}' object is not subscriptable`);
  }

  private sliceBound(e: Expr | null): bigint | null {
    if (e === null) return null;
    const v = this.evalExpr(e);
    if (v.k === 'none') return null;
    const i = this.intIndex(v);
    if (i === null) throw new PyError('TypeError', 'slice indices must be integers or None or have an __index__ method');
    return i;
  }

  sliceIdx(len: number, s: Extract<Expr, { t: 'slice' }>): number[] {
    const stepB = this.sliceBound(s.step);
    const step = stepB === null ? 1 : Number(stepB);
    if (step === 0) throw new PyError('ValueError', 'slice step cannot be zero');
    const adj = (b: bigint | null, def: number): number => {
      if (b === null) return def;
      let x = Number(b);
      if (x < 0) {
        x += len;
        if (x < 0) x = step < 0 ? -1 : 0;
      } else if (x >= len) x = step < 0 ? len - 1 : len;
      return x;
    };
    const lo = adj(this.sliceBound(s.lower), step > 0 ? 0 : len - 1);
    const hi = adj(this.sliceBound(s.upper), step > 0 ? len : -1);
    const out: number[] = [];
    if (step > 0) for (let i = lo; i < hi; i += step) out.push(i);
    else for (let i = lo; i > hi; i += step) out.push(i);
    this.tick(out.length);
    return out;
  }

  getSlice(o: Value, s: Expr): Value {
    if (s.t !== 'slice') return this.getItem(o, this.evalExpr(s));
    if (o.k === 'str') {
      const chars = [...o.v];
      return str(this.sliceIdx(chars.length, s).map((i) => chars[i]!).join(''));
    }
    const h = this.obj(o);
    if (h?.type === 'list') return this.newList(this.sliceIdx(h.items.length, s).map((i) => h.items[i]!));
    if (h?.type === 'tuple') return this.newTuple(this.sliceIdx(h.items.length, s).map((i) => h.items[i]!));
    if (h?.type === 'range') {
      const all = this.toArray(o, false);
      return this.newList(this.sliceIdx(all.length, s).map((i) => all[i]!));
    }
    if (h?.type === 'dict') throw new PyError('TypeError', "unhashable type: 'slice'");
    throw new PyError('TypeError', `'${this.tn(o)}' object is not subscriptable`);
  }

  setItem(o: Value, index: Expr, v: Value): void {
    if (index.t === 'slice') {
      const h = this.obj(o);
      if (h?.type !== 'list') {
        if (o.k === 'str' || h?.type === 'tuple') throw new PyError('TypeError', `'${this.tn(o)}' object does not support item assignment`);
        throw new PyError('TypeError', `'${this.tn(o)}' object is not subscriptable`);
      }
      const items = this.toArray(v, false, true);
      const idx = this.sliceIdx(h.items.length, index);
      const stepB = index.step ? this.sliceBound(index.step) : null;
      if (stepB === null || stepB === 1n) {
        const lo = idx[0] ?? this.sliceStart(h.items.length, index);
        h.items.splice(lo, idx.length, ...items);
        this.checkLen(h.items.length);
        return;
      }
      if (items.length !== idx.length) throw new PyError('ValueError', `attempt to assign sequence of size ${String(items.length)} to extended slice of size ${String(idx.length)}`);
      idx.forEach((i, j) => (h.items[i] = items[j]!));
      return;
    }
    this.setItemValue(o, this.evalExpr(index), v);
  }

  private sliceStart(len: number, s: Extract<Expr, { t: 'slice' }>): number {
    const b = this.sliceBound(s.lower);
    if (b === null) return 0;
    let x = Number(b);
    if (x < 0) x = Math.max(0, x + len);
    return Math.min(x, len);
  }

  setItemValue(o: Value, key: Value, v: Value): void {
    const h = this.obj(o);
    if (h?.type === 'list') {
      h.items[this.normIndex(key, h.items.length, 'list', 'list assignment index out of range')] = v;
      return;
    }
    if (h?.type === 'dict') {
      this.dictSet(h.map, key, v);
      return;
    }
    if (this.callDunder(o, '__setitem__', [key, v]) !== null) return;
    if (o.k === 'str' || h?.type === 'tuple' || h?.type === 'range') throw new PyError('TypeError', `'${this.tn(o)}' object does not support item assignment`);
    throw new PyError('TypeError', `'${this.tn(o)}' object does not support item assignment`);
  }

  rangeLen(r: { start: bigint; stop: bigint; step: bigint }): number {
    const { start, stop, step } = r;
    if (step > 0n ? start >= stop : start <= stop) return 0;
    const n = step > 0n ? (stop - start + step - 1n) / step : (start - stop - step - 1n) / -step;
    return Number(n);
  }

  // ------------------------------------------------------------------ iteration

  iter(v: Value): Iter {
    if (v.k === 'str') {
      const chars = [...v.v];
      let i = 0;
      return () => {
        if (i >= chars.length) return undefined;
        this.tick();
        return str(chars[i++]!);
      };
    }
    const o = this.obj(v);
    if (o?.type === 'list' || o?.type === 'tuple') {
      let i = 0;
      return () => {
        if (i >= o.items.length) return undefined;
        this.tick();
        return o.items[i++];
      };
    }
    if (o?.type === 'dict') return this.dictIter(v.k === 'ref' ? v.id : 0, 'keys');
    if (o?.type === 'range') {
      let cur = o.start;
      return () => {
        if (o.step > 0n ? cur >= o.stop : cur <= o.stop) return undefined;
        this.tick();
        const x = cur;
        cur += o.step;
        return int(x);
      };
    }
    if (v.k === 'view') return this.dictIter(v.dict, v.kind);
    if (v.k === 'iter') {
      return () => {
        const x = v.items[v.pos];
        if (x === undefined) return undefined;
        this.tick();
        v.pos++;
        return x;
      };
    }
    if (o?.type === 'instance') {
      const r = this.callDunder(v, '__iter__', []);
      if (r !== null) {
        if (this.obj(r)?.type === 'instance') throw new LabStop('unsupported', 'iterator classes (__next__)');
        return this.iter(r);
      }
    }
    throw new PyError('TypeError', `'${this.tn(v)}' object is not iterable`);
  }

  private dictIter(id: number, kind: 'keys' | 'values' | 'items'): Iter {
    const o = this.heap.get(id);
    if (o?.type !== 'dict') return () => undefined;
    const keys = [...o.map.keys()];
    const size = o.map.size;
    let i = 0;
    return () => {
      if (o.map.size !== size) throw new PyError('RuntimeError', 'dictionary changed size during iteration');
      if (i >= keys.length) return undefined;
      this.tick();
      const e = o.map.get(keys[i++]!);
      if (!e) return undefined;
      if (kind === 'keys') return e.key;
      if (kind === 'values') return e.value;
      return this.newTuple([e.key, e.value]);
    };
  }

  /** Materializes an iterable. `unpack` uses the unpacking error message; `extend` the extend one. */
  toArray(v: Value, unpack = false, extend = false): Value[] {
    let next: Iter;
    try {
      next = this.iter(v);
    } catch (e) {
      if (e instanceof PyError && e.pyType === 'TypeError' && unpack) throw new PyError('TypeError', `cannot unpack non-iterable ${this.tn(v)} object`);
      if (e instanceof PyError && e.pyType === 'TypeError' && extend) throw new PyError('TypeError', `'${this.tn(v)}' object is not iterable`);
      throw e;
    }
    const out: Value[] = [];
    for (;;) {
      const x = next();
      if (x === undefined) return out;
      out.push(x);
      this.checkLen(out.length);
    }
  }

  // ------------------------------------------------------------------ str / repr

  intText(v: bigint, check = true): string {
    const s = v.toString();
    if (check && s.replace('-', '').length > 4300) throw new PyError('ValueError', 'Exceeds the limit (4300 digits) for integer string conversion; use sys.set_int_max_str_digits() to increase the limit');
    return s.length > 4300 ? `${s.slice(0, 40)}…` : s;
  }

  toStr(v: Value): string {
    if (v.k === 'str') return v.v;
    if (v.k === 'exc') return this.excStr(v);
    const custom = this.callDunder(v, '__str__', []);
    if (custom !== null) {
      if (custom.k !== 'str') throw new PyError('TypeError', `__str__ returned non-string (type ${this.tn(custom)})`);
      return custom.v;
    }
    return this.repr(v);
  }

  repr(v: Value, seen: Set<number> = new Set()): string {
    switch (v.k) {
      case 'none':
        return 'None';
      case 'bool':
        return v.v ? 'True' : 'False';
      case 'int':
        return this.intText(v.v);
      case 'float':
        return floatRepr(v.v);
      case 'str':
        return strRepr(v.v);
      case 'builtin':
        return `<built-in function ${v.name.slice(v.name.lastIndexOf('.') + 1)}>`;
      case 'type':
        return `<class '${this.excParents.has(v.name) ? `__main__.${v.name}` : typeQualName(v.name)}'>`;
      case 'module':
        return `<module '${v.name}' (built-in)>`;
      case 'bound': {
        const f = this.obj(v.fn);
        return `<bound method ${f?.type === 'function' ? (f.qualname ?? f.name) : '?'} of ${this.defaultRepr(v.self)}>`;
      }
      case 'super': {
        return `<super: <class '${this.className(v.cls)}'>, <${this.tn(v.self)} object>>`;
      }
      case 'method':
        return `<built-in method ${v.name} of ${this.tn(v.self)} object>`;
      case 'exc':
        return `${v.cls}(${v.args.map((a) => this.repr(a)).join(', ')})`;
      case 'view': {
        const items = this.toArray(v, false).map((x) => this.repr(x, seen));
        return `dict_${v.kind}([${items.join(', ')}])`;
      }
      case 'iter':
        return v.kind === 'generator' ? '<generator object <genexpr>>' : `<${v.kind} object>`;
      case 'ref': {
        const o = this.heap.get(v.id);
        if (!o) return '<?>';
        if (o.type === 'function') return `<function ${o.qualname ?? o.name}>`;
        if (o.type === 'range') return o.step === 1n ? `range(${String(o.start)}, ${String(o.stop)})` : `range(${String(o.start)}, ${String(o.stop)}, ${String(o.step)})`;
        if (o.type === 'class') return `<class '__main__.${o.name}'>`;
        if (o.type === 'instance') {
          const custom = this.callDunder(v, '__repr__', []);
          if (custom === null) return this.defaultRepr(v);
          if (custom.k !== 'str') throw new PyError('TypeError', `__repr__ returned non-string (type ${this.tn(custom)})`);
          return custom.v;
        }
        if (seen.has(v.id)) return o.type === 'list' ? '[...]' : o.type === 'dict' ? '{...}' : '(...)';
        seen.add(v.id);
        try {
          this.tick();
          if (o.type === 'list') {
            const body = `[${o.items.map((x) => this.repr(x, seen)).join(', ')}]`;
            return o.kind === 'deque' ? `deque(${body})` : body;
          }
          if (o.type === 'tuple') return o.items.length === 1 ? `(${this.repr(o.items[0]!, seen)},)` : `(${o.items.map((x) => this.repr(x, seen)).join(', ')})`;
          const entries = o.kind === 'Counter' ? mostCommon(this, o.map) : [...o.map.values()];
          const body = `{${entries.map((e) => `${this.repr(e.key, seen)}: ${this.repr(e.value, seen)}`).join(', ')}}`;
          if (o.kind === 'Counter') return o.map.size === 0 ? 'Counter()' : `Counter(${body})`;
          if (o.kind === 'defaultdict') return `defaultdict(${this.repr(o.factory ?? NONE, seen)}, ${body})`;
          return body;
        } finally {
          seen.delete(v.id);
        }
      }
    }
  }

  // ------------------------------------------------------------------ attributes & calls

  getAttr(o: Value, name: string): Value {
    if (o.k === 'module') return moduleAttr(o.name, name);
    const user = this.userAttr(o, name);
    if (user !== undefined) return user;
    const tn = this.tn(o);
    const h = this.obj(o);
    if (name === '__name__') {
      if (o.k === 'type') return str(o.name);
      if (o.k === 'builtin') return str(o.name.slice(o.name.lastIndexOf('.') + 1));
      if (h?.type === 'function') return str(h.name);
    }
    if (h?.type === 'dict' && h.kind === 'defaultdict' && name === 'default_factory') return h.factory ?? NONE;
    let methods: readonly string[] | null = null;
    if (o.k === 'str') methods = STR_METHODS;
    else if (h?.type === 'list') methods = h.kind === 'deque' ? DEQUE_METHODS : LIST_METHODS;
    else if (h?.type === 'dict') methods = h.kind === 'Counter' ? [...DICT_METHODS, ...COUNTER_METHODS] : DICT_METHODS;
    else if (h?.type === 'tuple') methods = TUPLE_METHODS;
    else if (o.k === 'int' || o.k === 'bool') methods = INT_METHODS;
    else if (o.k === 'float') methods = FLOAT_METHODS;
    if (o.k === 'exc' && name === 'args') return this.newTuple([...o.args]);
    if (methods?.includes(name)) {
      if (o.k === 'int' || o.k === 'float' || o.k === 'bool') {
        if (name === 'is_integer' && o.k === 'float') return { k: 'method', self: o, name };
        throw new LabStop('unsupported', `${tn}.${name}`);
      }
      return { k: 'method', self: o, name };
    }
    if (o.k === 'type' || o.k === 'builtin' || h?.type === 'function') throw new LabStop('unsupported', `attributes of ${o.k === 'type' ? 'classes' : 'functions'}`);
    const err = new PyError('AttributeError', `'${tn}' object has no attribute '${name}'`);
    err.missingName = name;
    const sug = suggest(name, [...(methods ?? [])].sort());
    if (sug !== null) err.suggestion = `. Did you mean: '${sug}'?`;
    throw err;
  }

  call(fn: Value, args: Value[], kwargs: Map<string, Value>): Value {
    switch (fn.k) {
      case 'builtin':
        return this.callBuiltin(fn.name, args, kwargs);
      case 'type':
        return this.construct(fn.name, args, kwargs);
      case 'method':
        return this.callMethod(fn.self, fn.name, args, kwargs);
      case 'bound':
        return this.call(fn.fn, [fn.self, ...args], kwargs);
      case 'ref': {
        const o = this.heap.get(fn.id);
        if (o?.type === 'function') return this.callFunction(o, args, kwargs);
        if (o?.type === 'class') return this.instantiate(fn.id, o, args, kwargs);
        if (o?.type === 'instance') {
          const m = this.dunder(fn, '__call__');
          if (m !== null) return this.call(m, args, kwargs);
        }
        break;
      }
      default:
        break;
    }
    throw new PyError('TypeError', `'${this.tn(fn)}' object is not callable`);
  }

  callFunction(f: FunctionObj, args: Value[], kwargs: Map<string, Value>): Value {
    // Argument errors name the method as Class.method, like CPython; the frame keeps the plain name.
    const name = f.qualname ?? f.name;
    const n = f.params.length;
    const required = f.params.filter((p) => !p.default).length;
    if (args.length > n) {
      const takes = required === n ? plural(n, 'positional argument') : `from ${String(required)} to ${plural(n, 'positional argument')}`;
      throw new PyError('TypeError', `${name}() takes ${takes} but ${String(args.length)} ${args.length === 1 ? 'was' : 'were'} given`);
    }
    const vars = new Map<string, Value>();
    f.params.forEach((p, i) => {
      const a = args[i];
      if (a !== undefined) vars.set(p.name, a);
    });
    for (const [k, v] of kwargs) {
      if (!f.params.some((p) => p.name === k)) throw new PyError('TypeError', `${name}() got an unexpected keyword argument '${k}'`);
      if (vars.has(k)) throw new PyError('TypeError', `${name}() got multiple values for argument '${k}'`);
      vars.set(k, v);
    }
    const missing = f.params.filter((p, i) => !vars.has(p.name) && f.defaults[i] === undefined).map((p) => p.name);
    if (missing.length > 0) throw new PyError('TypeError', `${name}() missing ${String(missing.length)} required positional argument${missing.length === 1 ? '' : 's'}: ${listNames(missing)}`);
    // Bind in parameter order (defaults filled), so frames list parameters first.
    const ordered = new Map<string, Value>();
    f.params.forEach((p, i) => ordered.set(p.name, vars.get(p.name) ?? f.defaults[i] ?? NONE));
    const scope: Scope = { kind: 'function', vars: ordered, locals: f.locals, globalDecl: f.globalDecl, parent: f.closure };

    if (f.expr) {
      const saved = this.scope;
      this.scope = scope;
      try {
        return this.evalExpr(f.expr);
      } finally {
        this.scope = saved;
      }
    }
    if (this.frames.length > MAX_DEPTH) throw new PyError('RecursionError', 'maximum recursion depth exceeded');
    const frame: Frame = { name: f.name, scope, line: f.line, fn: f };
    const saved = this.scope;
    this.frames.push(frame);
    this.scope = scope;
    try {
      this.step('call', f.line);
      let ret: Value = NONE;
      try {
        this.execBlock(f.body ?? []);
      } catch (e) {
        if (e instanceof ReturnSig) ret = e.value;
        else throw e;
      }
      frame.ret = ret;
      this.step('return', frame.line);
      return ret;
    } finally {
      this.frames.pop();
      this.scope = saved;
    }
  }

  private callArg(args: Value[], i: number): Value {
    return args[i] ?? NONE;
  }

  /** Calls a key / predicate function on one value. */
  private apply(fn: Value, x: Value): Value {
    return this.call(fn, [x], new Map());
  }

  private exactlyOne(fname: string, args: Value[], kwargs: Map<string, Value>): Value {
    if (kwargs.size > 0) throw new PyError('TypeError', `${fname}() takes no keyword arguments`);
    if (args.length !== 1) throw new PyError('TypeError', `${fname}() takes exactly one argument (${String(args.length)} given)`);
    return args[0]!;
  }

  private noKw(fname: string, kwargs: Map<string, Value>, allowed: readonly string[] = []): void {
    for (const k of kwargs.keys()) if (!allowed.includes(k)) throw new PyError('TypeError', `${fname}() got an unexpected keyword argument '${k}'`);
  }

  toInt(v: Value, what = 'an integer'): bigint {
    const i = this.intIndex(v);
    if (i === null) throw new PyError('TypeError', `'${this.tn(v)}' object cannot be interpreted as ${what}`);
    return i;
  }

  private sortValues(items: Value[], key: Value | undefined, reverse: boolean): Value[] {
    const keyed = items.map((v, i) => ({ v, i, k: key && key.k !== 'none' ? this.apply(key, v) : v }));
    this.tick(items.length * Math.max(1, Math.ceil(Math.log2(items.length + 1))));
    keyed.sort((a, b) => {
      const [x, y] = reverse ? [b, a] : [a, b];
      if (this.lt(x.k, y.k, '<')) return -1;
      if (this.lt(y.k, x.k, '<')) return 1;
      return a.i - b.i;
    });
    return keyed.map((e) => e.v);
  }

  private minMax(fname: 'min' | 'max', args: Value[], kwargs: Map<string, Value>): Value {
    this.noKw(fname, kwargs, ['key', 'default']);
    if (args.length === 0) throw new PyError('TypeError', `${fname} expected at least 1 argument, got 0`);
    const items = args.length === 1 ? this.toArray(args[0]!) : args;
    const key = kwargs.get('key');
    if (items.length === 0) {
      const d = kwargs.get('default');
      if (d !== undefined && args.length === 1) return d;
      throw new PyError('ValueError', `${fname}() iterable argument is empty`);
    }
    let best = items[0]!;
    let bestK = key && key.k !== 'none' ? this.apply(key, best) : best;
    for (const x of items.slice(1)) {
      const k = key && key.k !== 'none' ? this.apply(key, x) : x;
      if (fname === 'min' ? this.lt(k, bestK, '<') : this.lt(bestK, k, '<')) {
        best = x;
        bestK = k;
      }
    }
    return best;
  }

  callBuiltin(name: string, args: Value[], kwargs: Map<string, Value>): Value {
    if (name === 'object.__init__') {
      if (args.length > 0) throw new PyError('TypeError', 'object.__init__() takes exactly one argument (the instance to initialize)');
      return NONE;
    }
    if (name.includes('.')) return callModule(this, name, args, kwargs);
    switch (name) {
      case 'super': {
        if (args.length === 2) {
          const c = args[0]!;
          if (c.k !== 'ref' || this.heap.get(c.id)?.type !== 'class') throw new PyError('TypeError', `super() argument 1 must be a type, not ${this.tn(c)}`);
          return { k: 'super', cls: c.id, self: args[1]! };
        }
        if (args.length !== 0) throw new PyError('TypeError', `super() expected 0 or 2 arguments, got ${String(args.length)}`);
        const f = this.frame.fn;
        const first = f?.params[0];
        const self = first ? this.frame.scope.vars.get(first.name) : undefined;
        if (f?.owner === undefined || self === undefined) throw new PyError('RuntimeError', 'super(): no arguments');
        return { k: 'super', cls: f.owner, self };
      }
      case 'issubclass': {
        if (args.length !== 2) throw new PyError('TypeError', `issubclass expected 2 arguments, got ${String(args.length)}`);
        const [c, b] = [args[0]!, args[1]!];
        const bases = this.obj(b)?.type === 'tuple' ? this.toArray(b) : [b];
        const cIsClass = c.k === 'ref' && this.heap.get(c.id)?.type === 'class';
        if (!cIsClass && c.k !== 'type') throw new PyError('TypeError', 'issubclass() arg 1 must be a class');
        return bool(
          bases.some((t) => {
            if (t.k === 'ref' && this.heap.get(t.id)?.type === 'class') return cIsClass && c.k === 'ref' && this.isSubclass(c.id, t.id);
            if (t.k !== 'type') throw new PyError('TypeError', 'issubclass() arg 2 must be a class, a tuple of classes, or a union');
            if (t.name === 'object') return true;
            if (c.k !== 'type') return false;
            if (this.isExc(t.name) && this.isExc(c.name)) return this.excMatches(c.name, t.name);
            return c.name === t.name || (t.name === 'int' && c.name === 'bool');
          }),
        );
      }
      case 'hasattr':
      case 'getattr': {
        const o = args[0];
        const n = args[1];
        if (o === undefined || n === undefined) throw new PyError('TypeError', `${name} expected ${name === 'hasattr' ? '2' : 'at least 2'} arguments, got ${String(args.length)}`);
        if (n.k !== 'str') throw new PyError('TypeError', `attribute name must be string, not '${this.tn(n)}'`);
        try {
          const v = this.getAttr(o, n.v);
          return name === 'hasattr' ? TRUE : v;
        } catch (e) {
          if (!(e instanceof PyError) || e.pyType !== 'AttributeError') throw e;
          if (name === 'hasattr') return FALSE;
          if (args[2] !== undefined) return args[2];
          throw e;
        }
      }
      case 'setattr': {
        if (args.length !== 3) throw new PyError('TypeError', `setattr expected 3 arguments, got ${String(args.length)}`);
        const n = args[1]!;
        if (n.k !== 'str') throw new PyError('TypeError', `attribute name must be string, not '${this.tn(n)}'`);
        this.setAttr(args[0]!, n.v, args[2]!);
        return NONE;
      }
      case 'print': {
        this.noKw('print', kwargs, ['sep', 'end', 'flush', 'file']);
        if (kwargs.has('file')) throw new LabStop('unsupported', 'print(file=…)');
        const sepV = kwargs.get('sep') ?? NONE;
        const endV = kwargs.get('end') ?? NONE;
        if (sepV.k !== 'none' && sepV.k !== 'str') throw new PyError('TypeError', `sep must be None or a string, not ${this.tn(sepV)}`);
        if (endV.k !== 'none' && endV.k !== 'str') throw new PyError('TypeError', `end must be None or a string, not ${this.tn(endV)}`);
        const sep = sepV.k === 'str' ? sepV.v : ' ';
        const end = endV.k === 'str' ? endV.v : '\n';
        this.out += args.map((a) => this.toStr(a)).join(sep) + end;
        if (this.out.length > MAX_LEN) throw new LabStop('size');
        return NONE;
      }
      case 'input':
        throw new LabStop('input');
      case 'len': {
        const v = this.exactlyOne('len', args, kwargs);
        if (v.k === 'str') return int([...v.v].length);
        const o = this.obj(v);
        if (o?.type === 'list' || o?.type === 'tuple') return int(o.items.length);
        if (o?.type === 'dict') return int(o.map.size);
        if (o?.type === 'range') return int(this.rangeLen(o));
        if (v.k === 'view') {
          const d = this.heap.get(v.dict);
          return int(d?.type === 'dict' ? d.map.size : 0);
        }
        const custom = this.callDunder(v, '__len__', []);
        if (custom !== null) {
          if (custom.k !== 'int' && custom.k !== 'bool') throw new PyError('TypeError', `'${this.tn(custom)}' object cannot be interpreted as an integer`);
          if (custom.k === 'int' && custom.v < 0n) throw new PyError('ValueError', '__len__() should return >= 0');
          return custom.k === 'bool' ? int(custom.v ? 1 : 0) : custom;
        }
        throw new PyError('TypeError', `object of type '${this.tn(v)}' has no len()`);
      }
      case 'repr':
        return str(this.repr(this.exactlyOne('repr', args, kwargs)));
      case 'abs': {
        const v = this.exactlyOne('abs', args, kwargs);
        const n = this.num(v);
        if (!n) throw new PyError('TypeError', `bad operand type for abs(): '${this.tn(v)}'`);
        return 'int' in n ? int(n.int < 0n ? -n.int : n.int) : float(Math.abs(n.float));
      }
      case 'round': {
        this.noKw('round', kwargs, ['ndigits']);
        const v = args[0];
        if (v === undefined) throw new PyError('TypeError', "round() missing required argument 'number' (pos 1)");
        const nd = args[1] ?? kwargs.get('ndigits') ?? NONE;
        const n = this.num(v);
        if (!n) throw new PyError('TypeError', `type ${this.tn(v)} doesn't define __round__ method`);
        if (nd.k === 'none') return 'int' in n ? int(n.int) : this.floatToIntChecked(n.float, true);
        const digits = Number(this.toInt(nd));
        if ('int' in n) {
          if (digits >= 0) return int(n.int);
          const p = 10n ** BigInt(-digits);
          const neg = n.int < 0n;
          const a = neg ? -n.int : n.int;
          let q = a / p;
          const r2 = (a % p) * 2n;
          if (r2 > p || (r2 === p && q % 2n === 1n)) q += 1n;
          return int((neg ? -q : q) * p);
        }
        return float(roundFloat(n.float, digits));
      }
      case 'sum': {
        this.noKw('sum', kwargs, ['start']);
        if (args.length === 0) throw new PyError('TypeError', 'sum() takes at least 1 positional argument (0 given)');
        let acc = args[1] ?? kwargs.get('start') ?? int(0);
        if (acc.k === 'str') throw new PyError('TypeError', "sum() can't sum strings [use ''.join(seq) instead]");
        for (const x of this.toArray(args[0]!)) acc = this.binop('+', acc, x, false);
        return acc;
      }
      case 'min':
      case 'max':
        return this.minMax(name, args, kwargs);
      case 'sorted': {
        this.noKw('sorted', kwargs, ['key', 'reverse']);
        if (args.length !== 1) throw new PyError('TypeError', `sorted expected 1 argument, got ${String(args.length)}`);
        const items = this.toArray(args[0]!);
        return this.newList(this.sortValues(items, kwargs.get('key'), this.truthy(kwargs.get('reverse') ?? FALSE)));
      }
      case 'enumerate': {
        this.noKw('enumerate', kwargs, ['start']);
        if (args.length === 0) throw new PyError('TypeError', "enumerate() missing required argument 'iterable' (pos 1)");
        let i = this.toInt(args[1] ?? kwargs.get('start') ?? int(0));
        const items = this.toArray(args[0]!).map((x) => this.newTuple([int(i++), x]));
        return { k: 'iter', kind: 'enumerate', items, pos: 0 };
      }
      case 'zip': {
        this.noKw('zip', kwargs, ['strict']);
        const lists = args.map((a) => this.toArray(a));
        const n = lists.length === 0 ? 0 : Math.min(...lists.map((l) => l.length));
        const items: Value[] = [];
        for (let i = 0; i < n; i++) items.push(this.newTuple(lists.map((l) => l[i]!)));
        return { k: 'iter', kind: 'zip', items, pos: 0 };
      }
      case 'reversed': {
        const v = this.exactlyOne('reversed', args, kwargs);
        const o = this.obj(v);
        if (v.k !== 'str' && o?.type !== 'list' && o?.type !== 'tuple' && o?.type !== 'range' && o?.type !== 'dict') throw new PyError('TypeError', `'${this.tn(v)}' object is not reversible`);
        return { k: 'iter', kind: o?.type === 'list' ? 'list_reverseiterator' : 'reversed', items: this.toArray(v).reverse(), pos: 0 };
      }
      case 'map': {
        if (args.length < 2) throw new PyError('TypeError', 'map() must have at least two arguments.');
        const fn = args[0]!;
        const lists = args.slice(1).map((a) => this.toArray(a));
        const n = Math.min(...lists.map((l) => l.length));
        const items: Value[] = [];
        for (let i = 0; i < n; i++) items.push(this.call(fn, lists.map((l) => l[i]!), new Map()));
        return { k: 'iter', kind: 'map', items, pos: 0 };
      }
      case 'filter': {
        if (args.length !== 2) throw new PyError('TypeError', `filter expected 2 arguments, got ${String(args.length)}`);
        const fn = args[0]!;
        const items = this.toArray(args[1]!).filter((x) => this.truthy(fn.k === 'none' ? x : this.apply(fn, x)));
        return { k: 'iter', kind: 'filter', items, pos: 0 };
      }
      case 'any':
        return bool(this.toArray(this.exactlyOne('any', args, kwargs)).some((x) => this.truthy(x)));
      case 'all':
        return bool(this.toArray(this.exactlyOne('all', args, kwargs)).every((x) => this.truthy(x)));
      case 'isinstance': {
        if (args.length !== 2) throw new PyError('TypeError', `isinstance expected 2 arguments, got ${String(args.length)}`);
        const [v, cls] = [args[0]!, args[1]!];
        const types = this.obj(cls)?.type === 'tuple' ? this.toArray(cls) : [cls];
        return bool(types.some((t) => this.isInstance(v, t)));
      }
      case 'id': {
        const v = this.exactlyOne('id', args, kwargs);
        return int(v.k === 'ref' ? 4_300_000 + v.id * 16 : 4_000_000 + this.repr(v).length);
      }
      case 'chr': {
        const n = Number(this.toInt(this.exactlyOne('chr', args, kwargs)));
        if (n < 0 || n > 0x10ffff) throw new PyError('ValueError', 'chr() arg not in range(0x110000)');
        return str(String.fromCodePoint(n));
      }
      case 'ord': {
        const v = this.exactlyOne('ord', args, kwargs);
        if (v.k !== 'str') throw new PyError('TypeError', `ord() expected string of length 1, but ${this.tn(v)} found`);
        const chars = [...v.v];
        if (chars.length !== 1) throw new PyError('TypeError', `ord() expected a character, but string of length ${String(chars.length)} found`);
        return int(chars[0]!.codePointAt(0) ?? 0);
      }
      case 'divmod':
        if (args.length !== 2) throw new PyError('TypeError', `divmod expected 2 arguments, got ${String(args.length)}`);
        return this.newTuple([this.binop('//', args[0]!, args[1]!, false), this.binop('%', args[0]!, args[1]!, false)]);
      case 'pow':
        if (args.length !== 2) throw new LabStop('unsupported', 'pow() with a modulus');
        return this.binop('**', args[0]!, args[1]!, false);
      case 'format':
        return str(this.format(this.callArg(args, 0), args[1]?.k === 'str' ? args[1].v : ''));
      case 'hex':
      case 'oct':
      case 'bin': {
        const n = this.toInt(this.exactlyOne(name, args, kwargs));
        const base = name === 'hex' ? 16 : name === 'oct' ? 8 : 2;
        const prefix = name === 'hex' ? '0x' : name === 'oct' ? '0o' : '0b';
        return str(`${n < 0n ? '-' : ''}${prefix}${(n < 0n ? -n : n).toString(base)}`);
      }
      case 'callable': {
        return bool(this.isCallable(this.exactlyOne('callable', args, kwargs)));
      }
      case 'iter':
        return { k: 'iter', kind: 'iterator', items: this.toArray(this.exactlyOne('iter', args, kwargs)), pos: 0 };
      case 'next': {
        const it = args[0];
        if (!it || it.k !== 'iter') throw new PyError('TypeError', `'${it ? this.tn(it) : 'NoneType'}' object is not an iterator`);
        const x = it.items[it.pos];
        if (x === undefined) {
          if (args[1] !== undefined) return args[1];
          throw new PyError('StopIteration', '');
        }
        it.pos++;
        return x;
      }
      default:
        throw new LabStop('unsupported', `${name}()`);
    }
  }

  private floatToIntChecked(x: number, round: boolean): Value {
    if (Number.isNaN(x)) throw new PyError('ValueError', 'cannot convert float NaN to integer');
    if (!Number.isFinite(x)) throw new PyError('OverflowError', 'cannot convert float infinity to integer');
    return int(round ? roundToInt(x) : BigInt(Math.trunc(x)));
  }

  construct(name: string, args: Value[], kwargs: Map<string, Value>): Value {
    if (this.isExc(name)) return { k: 'exc', cls: name, args: [...args] };
    switch (name) {
      case 'Counter':
      case 'defaultdict':
      case 'deque':
        return constructCollection(this, name, args, kwargs);
      case 'int': {
        this.noKw('int', kwargs, ['base']);
        const v = args[0];
        if (v === undefined) return int(0);
        const baseV = args[1] ?? kwargs.get('base');
        if (baseV !== undefined) {
          if (v.k !== 'str') throw new PyError('TypeError', "int() can't convert non-string with explicit base");
          const base = Number(this.toInt(baseV));
          const text = v.v.trim().replace(/_/g, '').toLowerCase();
          const digits = '0123456789abcdefghijklmnopqrstuvwxyz'.slice(0, base);
          const m = /^([+-]?)(.+)$/.exec(text);
          const body = (m?.[2] ?? '').replace(base === 16 ? /^0x/ : base === 2 ? /^0b/ : base === 8 ? /^0o/ : /^$/, '');
          if (!m || body === '' || [...body].some((c) => !digits.includes(c))) throw new PyError('ValueError', `invalid literal for int() with base ${String(base)}: ${strRepr(v.v)}`);
          let acc = 0n;
          for (const c of body) acc = acc * BigInt(base) + BigInt(digits.indexOf(c));
          return int(m[1] === '-' ? -acc : acc);
        }
        if (v.k === 'int') return v;
        if (v.k === 'bool') return int(v.v ? 1 : 0);
        if (v.k === 'float') return this.floatToIntChecked(v.v, false);
        if (v.k === 'str') {
          const t = v.v.trim();
          if (!/^[+-]?\d+(?:_\d+)*$/.test(t)) throw new PyError('ValueError', `invalid literal for int() with base 10: ${strRepr(v.v)}`);
          return int(BigInt(t.replace(/_/g, '')));
        }
        throw new PyError('TypeError', `int() argument must be a string, a bytes-like object or a real number, not '${this.tn(v)}'`);
      }
      case 'float': {
        const v = args[0];
        if (v === undefined) return float(0);
        if (v.k === 'float') return v;
        if (v.k === 'int') return float(Number(v.v));
        if (v.k === 'bool') return float(v.v ? 1 : 0);
        if (v.k === 'str') {
          const t = v.v.trim().toLowerCase();
          if (/^[+-]?(inf|infinity)$/.test(t)) return float(t.startsWith('-') ? -Infinity : Infinity);
          if (/^[+-]?nan$/.test(t)) return float(NaN);
          if (!/^[+-]?(?:\d+(?:_\d+)*(?:\.(?:\d+(?:_\d+)*)?)?|\.\d+(?:_\d+)*)(?:e[+-]?\d+(?:_\d+)*)?$/.test(t)) throw new PyError('ValueError', `could not convert string to float: ${strRepr(v.v)}`);
          return float(Number(t.replace(/_/g, '')));
        }
        throw new PyError('TypeError', `float() argument must be a string or a real number, not '${this.tn(v)}'`);
      }
      case 'str':
        if (args.length === 0) return str('');
        return str(this.toStr(args[0]!));
      case 'bool':
        return bool(args.length > 0 && this.truthy(args[0]!));
      case 'list':
        if (args.length > 1) throw new PyError('TypeError', `list expected at most 1 argument, got ${String(args.length)}`);
        return this.newList(args[0] ? this.toArray(args[0]) : []);
      case 'tuple':
        return this.newTuple(args[0] ? this.toArray(args[0]) : []);
      case 'dict': {
        const d = this.newDict();
        const o = this.obj(d);
        if (o?.type !== 'dict') return d;
        if (args[0]) {
          const src = this.obj(args[0]);
          if (src?.type === 'dict') for (const e of src.map.values()) this.dictSet(o.map, e.key, e.value);
          else
            for (const pair of this.toArray(args[0])) {
              const kv = this.toArray(pair);
              if (kv.length !== 2) throw new PyError('ValueError', `dictionary update sequence element #0 has length ${String(kv.length)}; 2 is required`);
              this.dictSet(o.map, kv[0]!, kv[1]!);
            }
        }
        for (const [k, v] of kwargs) this.dictSet(o.map, str(k), v);
        return d;
      }
      case 'range': {
        if (kwargs.size > 0) throw new PyError('TypeError', 'range() takes no keyword arguments');
        if (args.length === 0) throw new PyError('TypeError', 'range expected at least 1 argument, got 0');
        if (args.length > 3) throw new PyError('TypeError', `range expected at most 3 arguments, got ${String(args.length)}`);
        const nums = args.map((a) => this.toInt(a));
        const [start, stop, step] = nums.length === 1 ? [0n, nums[0]!, 1n] : [nums[0]!, nums[1]!, nums[2] ?? 1n];
        if (step === 0n) throw new PyError('ValueError', 'range() arg 3 must not be zero');
        return this.alloc({ type: 'range', start, stop, step });
      }
      case 'type':
        if (args.length === 1) {
          const o = this.obj(args[0]!);
          if (o?.type === 'instance') return { k: 'ref', id: o.cls };
          return { k: 'type', name: this.tn(args[0]!) };
        }
        throw new LabStop('unsupported', 'type() with three arguments');
      default:
        throw new LabStop('unsupported', `${name}()`);
    }
  }

  callMethod(self: Value, name: string, args: Value[], kwargs: Map<string, Value>): Value {
    if (self.k === 'str') return this.strMethod(self.v, name, args, kwargs);
    if (self.k === 'float' && name === 'is_integer') return bool(Number.isInteger(self.v));
    const o = this.obj(self);
    if ((o?.type === 'list' || o?.type === 'dict') && o.kind !== undefined) {
      const r = collectionMethod(this, self, name, args, kwargs);
      if (r !== undefined) return r;
    }
    if (o?.type === 'list') return this.listMethod(o, name, args, kwargs);
    if (o?.type === 'dict') return this.dictMethod(self, o, name, args, kwargs);
    if (o?.type === 'tuple') {
      if (name === 'count') return int(o.items.filter((x) => this.eq(x, this.exactlyOne('tuple.count', args, kwargs))).length);
      const v = this.exactlyOne('tuple.index', args, kwargs);
      const i = o.items.findIndex((x) => this.eq(x, v));
      if (i < 0) throw new PyError('ValueError', 'tuple.index(x): x not in tuple');
      return int(i);
    }
    throw new LabStop('unsupported', name);
  }

  private argStr(fname: string, v: Value | undefined, pos = 1): string {
    if (v === undefined) throw new PyError('TypeError', `${fname}() takes at least ${plural(pos, 'argument')} (0 given)`);
    if (v.k !== 'str') throw new PyError('TypeError', `must be str, not ${this.tn(v)}`);
    return v.v;
  }

  private strMethod(s: string, name: string, args: Value[], kwargs: Map<string, Value>): Value {
    if (UNSUPPORTED_STR.has(name)) throw new LabStop('unsupported', `str.${name}()`);
    const a0 = args[0];
    switch (name) {
      case 'upper':
        return str(s.toUpperCase());
      case 'lower':
        return str(s.toLowerCase());
      case 'title':
        return str(s.toLowerCase().replace(/(^|[^A-Za-zÀ-ɏ])([a-zà-ɏ])/g, (_m, p: string, c: string) => p + c.toUpperCase()));
      case 'capitalize':
        return str(s.length === 0 ? s : (s[0] ?? '').toUpperCase() + s.slice(1).toLowerCase());
      case 'swapcase':
        return str([...s].map((c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join(''));
      case 'strip':
      case 'lstrip':
      case 'rstrip': {
        const chars = a0 === undefined || a0.k === 'none' ? null : this.argStr(`str.${name}`, a0);
        const isStrip = (c: string) => (chars === null ? /\s/.test(c) : chars.includes(c));
        let lo = 0;
        let hi = s.length;
        if (name !== 'rstrip') while (lo < hi && isStrip(s[lo] ?? '')) lo++;
        if (name !== 'lstrip') while (hi > lo && isStrip(s[hi - 1] ?? '')) hi--;
        return str(s.slice(lo, hi));
      }
      case 'split':
      case 'rsplit': {
        this.noKw(`str.${name}`, kwargs, ['sep', 'maxsplit']);
        const sepV = a0 ?? kwargs.get('sep') ?? NONE;
        const max = Number(this.toInt(args[1] ?? kwargs.get('maxsplit') ?? int(-1)));
        let parts: string[];
        if (sepV.k === 'none') {
          parts = s.trim().split(/\s+/).filter((p) => p !== '');
          if (max >= 0 && parts.length > max + 1) {
            if (name === 'split') {
              let rest = s.trimStart();
              const out: string[] = [];
              for (let i = 0; i < max; i++) {
                const m = /^(\S+)\s+/.exec(rest);
                if (!m) break;
                out.push(m[1] ?? '');
                rest = rest.slice(m[0].length);
              }
              parts = [...out, rest.trimEnd()];
            } else {
              let rest = s.trimEnd();
              const out: string[] = [];
              for (let i = 0; i < max; i++) {
                const m = /\s+(\S+)$/.exec(rest);
                if (!m) break;
                out.unshift(m[1] ?? '');
                rest = rest.slice(0, rest.length - m[0].length);
              }
              parts = [rest.trimStart(), ...out];
            }
          }
        } else {
          const sep = this.argStr(`str.${name}`, sepV);
          if (sep === '') throw new PyError('ValueError', 'empty separator');
          parts = s.split(sep);
          if (max >= 0 && parts.length > max + 1) {
            parts = name === 'split' ? [...parts.slice(0, max), parts.slice(max).join(sep)] : [parts.slice(0, parts.length - max).join(sep), ...parts.slice(parts.length - max)];
          }
        }
        return this.newList(parts.map(str));
      }
      case 'splitlines':
        return this.newList((s.endsWith('\n') ? s.slice(0, -1) : s).split(/\r?\n/).filter(() => s !== '').map(str));
      case 'join': {
        const items = this.toArray(this.exactlyOne('str.join', args, kwargs));
        const parts = items.map((x, i) => {
          if (x.k !== 'str') throw new PyError('TypeError', `sequence item ${String(i)}: expected str instance, ${this.tn(x)} found`);
          return x.v;
        });
        const out = parts.join(s);
        this.checkLen(out.length);
        return str(out);
      }
      case 'replace': {
        const old = this.argStr('str.replace', a0);
        const nw = this.argStr('str.replace', args[1], 2);
        const count = args[2] ? Number(this.toInt(args[2])) : -1;
        if (count < 0) {
          const out = old === '' ? [...s].join(nw).replace(/^/, nw) + nw : s.split(old).join(nw);
          this.checkLen(out.length);
          return str(out);
        }
        let out = s;
        let from = 0;
        for (let i = 0; i < count; i++) {
          const at = out.indexOf(old, from);
          if (at < 0) break;
          out = out.slice(0, at) + nw + out.slice(at + old.length);
          from = at + nw.length;
        }
        return str(out);
      }
      case 'startswith':
      case 'endswith': {
        if (a0 === undefined) throw new PyError('TypeError', `${name}() takes at least 1 argument (0 given)`);
        const opts = this.obj(a0)?.type === 'tuple' ? this.toArray(a0) : [a0];
        return bool(
          opts.some((p) => {
            if (p.k !== 'str') throw new PyError('TypeError', `${name} first arg must be str or a tuple of str, not ${this.tn(p)}`);
            return name === 'startswith' ? s.startsWith(p.v) : s.endsWith(p.v);
          }),
        );
      }
      case 'find':
      case 'index':
      case 'rfind':
      case 'rindex': {
        const sub = this.argStr(`str.${name}`, a0);
        const i = name.startsWith('r') ? s.lastIndexOf(sub) : s.indexOf(sub);
        if (i < 0 && name.endsWith('index')) throw new PyError('ValueError', 'substring not found');
        return int(i < 0 ? -1 : [...s.slice(0, i)].length);
      }
      case 'count': {
        const sub = this.argStr('str.count', a0);
        if (sub === '') return int([...s].length + 1);
        return int(s.split(sub).length - 1);
      }
      case 'isdigit':
      case 'isdecimal':
      case 'isnumeric':
        return bool(s.length > 0 && /^\d+$/.test(s));
      case 'isalpha':
        return bool(s.length > 0 && /^\p{L}+$/u.test(s));
      case 'isalnum':
        return bool(s.length > 0 && /^[\p{L}\d]+$/u.test(s));
      case 'isspace':
        return bool(s.length > 0 && /^\s+$/.test(s));
      case 'isupper':
        return bool(/\p{L}/u.test(s) && s === s.toUpperCase() && s !== s.toLowerCase());
      case 'islower':
        return bool(/\p{L}/u.test(s) && s === s.toLowerCase() && s !== s.toUpperCase());
      case 'istitle':
        return bool(/\p{L}/u.test(s) && this.strMethod(s, 'title', [], new Map()).k === 'str' && s === (this.strMethod(s, 'title', [], new Map()) as { v: string }).v);
      case 'isascii':
        return bool(/^[\x00-\x7f]*$/.test(s));
      case 'zfill': {
        const w = Number(this.toInt(this.exactlyOne('str.zfill', args, kwargs)));
        const sign = s.startsWith('-') || s.startsWith('+') ? (s[0] ?? '') : '';
        const body = sign ? s.slice(1) : s;
        return str(sign + body.padStart(Math.max(0, w - sign.length), '0'));
      }
      case 'center':
      case 'ljust':
      case 'rjust': {
        const w = Number(this.toInt(a0 ?? int(0)));
        const fill = args[1] ? this.argStr(`str.${name}`, args[1]) : ' ';
        if ([...fill].length !== 1) throw new PyError('TypeError', 'The fill character must be exactly one character long');
        const n = Math.max(0, w - [...s].length);
        if (name === 'ljust') return str(s + fill.repeat(n));
        if (name === 'rjust') return str(fill.repeat(n) + s);
        const left = Math.floor(n / 2) + (n % 2 === 1 && w % 2 === 1 ? 1 : 0);
        return str(fill.repeat(left) + s + fill.repeat(n - left));
      }
      case 'removeprefix': {
        const p = this.argStr('str.removeprefix', a0);
        return str(p !== '' && s.startsWith(p) ? s.slice(p.length) : s);
      }
      case 'removesuffix': {
        const p = this.argStr('str.removesuffix', a0);
        return str(p !== '' && s.endsWith(p) ? s.slice(0, s.length - p.length) : s);
      }
      case 'partition':
      case 'rpartition': {
        const sep = this.argStr(`str.${name}`, a0);
        if (sep === '') throw new PyError('ValueError', 'empty separator');
        const i = name === 'partition' ? s.indexOf(sep) : s.lastIndexOf(sep);
        if (i < 0) return this.newTuple(name === 'partition' ? [str(s), str(''), str('')] : [str(''), str(''), str(s)]);
        return this.newTuple([str(s.slice(0, i)), str(sep), str(s.slice(i + sep.length))]);
      }
      case 'format':
        return str(this.strFormat(s, args, kwargs));
      default:
        throw new LabStop('unsupported', `str.${name}()`);
    }
  }

  private strFormat(s: string, args: Value[], kwargs: Map<string, Value>): string {
    let out = '';
    let auto = 0;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i] ?? '';
      if (ch === '{' && s[i + 1] === '{') {
        out += '{';
        i++;
        continue;
      }
      if (ch === '}' && s[i + 1] === '}') {
        out += '}';
        i++;
        continue;
      }
      if (ch === '}') throw new PyError('ValueError', "Single '}' encountered in format string");
      if (ch !== '{') {
        out += ch;
        continue;
      }
      const end = s.indexOf('}', i);
      if (end < 0) throw new PyError('ValueError', "Single '{' encountered in format string");
      const field = s.slice(i + 1, end);
      i = end;
      const m = /^([^!:]*)(?:!([rsa]))?(?::(.*))?$/.exec(field);
      const ref = m?.[1] ?? '';
      let v: Value;
      if (ref === '') {
        v = args[auto++] ?? (() => {
          throw new PyError('IndexError', `Replacement index ${String(auto - 1)} out of range for positional args tuple`);
        })();
      } else if (/^\d+$/.test(ref)) {
        const a = args[Number(ref)];
        if (!a) throw new PyError('IndexError', `Replacement index ${ref} out of range for positional args tuple`);
        v = a;
      } else {
        const a = kwargs.get(ref);
        if (!a) {
          const err = new PyError('KeyError', strRepr(ref));
          throw err;
        }
        v = a;
      }
      const conv = m?.[2];
      const spec = m?.[3] ?? '';
      out += conv === 'r' || conv === 'a' ? formatValue({ k: 'str', v: this.repr(v) }, spec) : conv === 's' ? formatValue({ k: 'str', v: this.toStr(v) }, spec) : this.format(v, spec);
    }
    return out;
  }

  private listMethod(o: Extract<HeapObj, { type: 'list' }>, name: string, args: Value[], kwargs: Map<string, Value>): Value {
    const q = `list.${name}`;
    switch (name) {
      case 'append':
        o.items.push(this.exactlyOne(q, args, kwargs));
        this.checkLen(o.items.length);
        return NONE;
      case 'extend': {
        const add = this.toArray(this.exactlyOne(q, args, kwargs), false, true);
        o.items.push(...add);
        this.checkLen(o.items.length);
        return NONE;
      }
      case 'insert': {
        if (args.length !== 2) throw new PyError('TypeError', `insert expected 2 arguments, got ${String(args.length)}`);
        let i = Number(this.toInt(args[0]!));
        const n = o.items.length;
        if (i < 0) i = Math.max(0, i + n);
        o.items.splice(Math.min(i, n), 0, args[1]!);
        this.checkLen(o.items.length);
        return NONE;
      }
      case 'pop': {
        if (o.items.length === 0) throw new PyError('IndexError', 'pop from empty list');
        let i = args[0] ? Number(this.toInt(args[0])) : -1;
        if (i < 0) i += o.items.length;
        if (i < 0 || i >= o.items.length) throw new PyError('IndexError', 'pop index out of range');
        return o.items.splice(i, 1)[0]!;
      }
      case 'remove': {
        const v = this.exactlyOne(q, args, kwargs);
        const i = o.items.findIndex((x) => this.eq(x, v));
        if (i < 0) throw new PyError('ValueError', 'list.remove(x): x not in list');
        o.items.splice(i, 1);
        return NONE;
      }
      case 'index': {
        const v = args[0];
        if (v === undefined) throw new PyError('TypeError', 'index expected at least 1 argument, got 0');
        const i = o.items.findIndex((x) => this.eq(x, v));
        if (i < 0) throw new PyError('ValueError', `${this.repr(v)} is not in list`);
        return int(i);
      }
      case 'count': {
        const v = this.exactlyOne(q, args, kwargs);
        return int(o.items.filter((x) => this.eq(x, v)).length);
      }
      case 'sort': {
        if (args.length > 0) throw new PyError('TypeError', 'sort() takes no positional arguments');
        this.noKw('sort', kwargs, ['key', 'reverse']);
        o.items = this.sortValues([...o.items], kwargs.get('key'), this.truthy(kwargs.get('reverse') ?? FALSE));
        return NONE;
      }
      case 'reverse':
        o.items.reverse();
        return NONE;
      case 'clear':
        o.items.length = 0;
        return NONE;
      case 'copy':
        return this.newList([...o.items]);
      default:
        throw new LabStop('unsupported', `list.${name}()`);
    }
  }

  private dictMethod(self: Value, o: Extract<HeapObj, { type: 'dict' }>, name: string, args: Value[], kwargs: Map<string, Value>): Value {
    const id = self.k === 'ref' ? self.id : 0;
    switch (name) {
      case 'get': {
        if (args.length === 0 || args.length > 2) throw new PyError('TypeError', `get expected at least 1 argument, got ${String(args.length)}`);
        const e = o.map.get(this.hash(args[0]!));
        return e ? e.value : (args[1] ?? NONE);
      }
      case 'keys':
      case 'values':
      case 'items':
        return { k: 'view', kind: name, dict: id };
      case 'pop': {
        const k = args[0];
        if (k === undefined) throw new PyError('TypeError', 'pop expected at least 1 argument, got 0');
        const h = this.hash(k);
        const e = o.map.get(h);
        if (!e) {
          if (args[1] !== undefined) return args[1];
          this.keyError(k);
        }
        o.map.delete(h);
        return e.value;
      }
      case 'popitem': {
        const last = [...o.map.keys()].pop();
        if (last === undefined) {
          throw new PyError('KeyError', "'popitem(): dictionary is empty'");
        }
        const e = o.map.get(last)!;
        o.map.delete(last);
        return this.newTuple([e.key, e.value]);
      }
      case 'setdefault': {
        const k = args[0];
        if (k === undefined) throw new PyError('TypeError', 'setdefault expected at least 1 argument, got 0');
        const h = this.hash(k);
        const e = o.map.get(h);
        if (e) return e.value;
        const v = args[1] ?? NONE;
        this.dictSet(o.map, k, v);
        return v;
      }
      case 'update': {
        if (args[0]) {
          const src = this.obj(args[0]);
          if (src?.type === 'dict') for (const e of [...src.map.values()]) this.dictSet(o.map, e.key, e.value);
          else
            for (const pair of this.toArray(args[0])) {
              const kv = this.toArray(pair);
              if (kv.length !== 2) throw new PyError('ValueError', `dictionary update sequence element #0 has length ${String(kv.length)}; 2 is required`);
              this.dictSet(o.map, kv[0]!, kv[1]!);
            }
        }
        for (const [k, v] of kwargs) this.dictSet(o.map, str(k), v);
        return NONE;
      }
      case 'clear':
        o.map.clear();
        return NONE;
      case 'copy':
        return this.alloc({ ...o, map: new Map([...o.map].map(([k, e]) => [k, { ...e }])) });
      default:
        throw new LabStop('unsupported', `dict.${name}()`);
    }
  }
}
