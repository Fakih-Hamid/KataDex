/**
 * The small standard library of the Python lab: `math`, `random`, `string`, `collections` and
 * `itertools`, implemented here (never by the host). Everything stays deterministic: `random` draws
 * from the seeded generator of rng.ts, so the same program always prints the same numbers (they are
 * not CPython's Mersenne Twister numbers). Modules that touch the clock, files, the network or the
 * process (time, os, sys…) are known but not provided.
 */
import { LabStop, PyError, suggest } from './errors';
import type { Interp } from './interp';
import { makeRng } from './rng';
import { FALSE, NONE, bool, float, int, str, type DictEntry, type Value } from './values';

const PUNCTUATION = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~';

/** Public names of each module the lab provides. */
export const MODULES: Readonly<Record<string, readonly string[]>> = {
  math: [
    'acos', 'asin', 'atan', 'atan2', 'ceil', 'comb', 'cos', 'degrees', 'dist', 'e', 'exp', 'fabs', 'factorial', 'floor', 'fsum', 'gcd', 'hypot', 'inf',
    'isclose', 'isfinite', 'isinf', 'isnan', 'isqrt', 'lcm', 'log', 'log10', 'log2', 'nan', 'perm', 'pi', 'pow', 'prod', 'radians', 'sin', 'sqrt',
    'tan', 'tau', 'trunc',
  ],
  random: ['choice', 'choices', 'randint', 'random', 'randrange', 'sample', 'seed', 'shuffle', 'uniform'],
  string: ['ascii_letters', 'ascii_lowercase', 'ascii_uppercase', 'capwords', 'digits', 'hexdigits', 'octdigits', 'punctuation', 'whitespace'],
  collections: ['Counter', 'defaultdict', 'deque'],
  itertools: ['accumulate', 'chain', 'combinations', 'combinations_with_replacement', 'islice', 'pairwise', 'permutations', 'product'],
};

/** Real standard-library modules the lab deliberately leaves out (I/O, clock, process, or not built yet). */
const NOT_PROVIDED = new Set([
  'abc', 'array', 'asyncio', 'bisect', 'copy', 'csv', 'dataclasses', 'datetime', 'decimal', 'enum', 'fractions', 'functools', 'glob', 'hashlib', 'heapq',
  'http', 'io', 'json', 'logging', 'operator', 'os', 'pathlib', 'pickle', 'pprint', 'queue', 're', 'secrets', 'shutil', 'socket', 'sqlite3',
  'statistics', 'subprocess', 'sys', 'tempfile', 'threading', 'time', 'tkinter', 'turtle', 'typing', 'unittest', 'urllib', 'uuid',
]);

/** The module value for `import name`, or the error CPython (or the lab) would give. */
export function importModule(name: string): Value {
  if (Object.prototype.hasOwnProperty.call(MODULES, name)) return { k: 'module', name };
  const top = name.split('.')[0] ?? name;
  if (NOT_PROVIDED.has(top)) throw new LabStop('unsupported', `the ${top} module`);
  if (Object.prototype.hasOwnProperty.call(MODULES, top)) throw new PyError('ModuleNotFoundError', `No module named '${name}'; '${top}' is not a package`);
  throw new PyError('ModuleNotFoundError', `No module named '${name}'`);
}

/** `module.name`. */
export function moduleAttr(mod: string, name: string): Value {
  const names = MODULES[mod] ?? [];
  if (!names.includes(name)) {
    const err = new PyError('AttributeError', `module '${mod}' has no attribute '${name}'`);
    err.missingName = name;
    const sug = suggest(name, [...names]);
    if (sug !== null) err.suggestion = `. Did you mean: '${sug}'?`;
    throw err;
  }
  if (mod === 'math') {
    if (name === 'pi') return float(Math.PI);
    if (name === 'e') return float(Math.E);
    if (name === 'tau') return float(2 * Math.PI);
    if (name === 'inf') return float(Infinity);
    if (name === 'nan') return float(NaN);
  }
  if (mod === 'string') {
    const lower = 'abcdefghijklmnopqrstuvwxyz';
    const upper = lower.toUpperCase();
    const consts: Record<string, string> = {
      ascii_lowercase: lower,
      ascii_uppercase: upper,
      ascii_letters: lower + upper,
      digits: '0123456789',
      hexdigits: '0123456789abcdefABCDEF',
      octdigits: '01234567',
      punctuation: PUNCTUATION,
      whitespace: ' \t\n\r\x0b\x0c',
    };
    const c = consts[name];
    if (c !== undefined) return str(c);
  }
  if (mod === 'collections') return { k: 'type', name };
  return { k: 'builtin', name: `${mod}.${name}` };
}

/** Qualified name for a type created by a module (`collections.Counter`), or the plain name. */
export function typeQualName(name: string): string {
  return MODULES.collections?.includes(name) ? `collections.${name}` : name;
}

// ---------------------------------------------------------------- helpers

function realArg(it: Interp, v: Value | undefined): number {
  if (v === undefined) throw new PyError('TypeError', 'function missing required argument');
  const n = it.num(v);
  if (!n) throw new PyError('TypeError', `must be real number, not ${it.tn(v)}`);
  return 'int' in n ? Number(n.int) : n.float;
}

function argCount(fname: string, args: readonly Value[], min: number, max = min): void {
  if (args.length >= min && args.length <= max) return;
  if (min === max) throw new PyError('TypeError', `${fname}() takes exactly ${min === 1 ? 'one argument' : `${String(min)} arguments`} (${String(args.length)} given)`);
  throw new PyError('TypeError', `${fname} expected at least ${String(min)} argument${min === 1 ? '' : 's'}, got ${String(args.length)}`);
}

function floatToInt(x: number): Value {
  if (Number.isNaN(x)) throw new PyError('ValueError', 'cannot convert float NaN to integer');
  if (!Number.isFinite(x)) throw new PyError('OverflowError', 'cannot convert float infinity to integer');
  return int(BigInt(x));
}

function domain(x: number): Value {
  if (Number.isNaN(x)) throw new PyError('ValueError', 'math domain error');
  return float(x);
}

function bigSqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = BigInt(Math.floor(Math.sqrt(Number(n))));
  while (x * x > n) x -= 1n;
  while ((x + 1n) * (x + 1n) <= n) x += 1n;
  return x;
}

function gcd2(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

/** Bounded n! / k-products so a huge argument stops the run instead of freezing the tab. */
function product(it: Interp, from: bigint, to: bigint): bigint {
  if (to - from > 5000n) throw new LabStop('size');
  let acc = 1n;
  for (let i = from; i <= to; i++) acc *= i;
  it.tick(Number(to - from + 1n));
  return acc;
}

// ---------------------------------------------------------------- calls

/** Calls `mod.fn` (the builtin value's name is the dotted path). */
export function callModule(it: Interp, qname: string, args: Value[], kwargs: Map<string, Value>): Value {
  const dot = qname.indexOf('.');
  const mod = qname.slice(0, dot);
  const fn = qname.slice(dot + 1);
  switch (mod) {
    case 'math':
      return callMath(it, fn, args, kwargs);
    case 'random':
      return callRandom(it, fn, args, kwargs);
    case 'string': {
      // capwords
      const s = args[0];
      if (s?.k !== 'str') throw new PyError('TypeError', `capwords() argument 1 must be str, not ${s ? it.tn(s) : 'NoneType'}`);
      const sepV = args[1] ?? kwargs.get('sep') ?? NONE;
      const words = sepV.k === 'str' ? s.v.split(sepV.v) : s.v.trim().split(/\s+/).filter((w) => w !== '');
      const cap = (w: string) => (w.length === 0 ? w : (w[0] ?? '').toUpperCase() + w.slice(1).toLowerCase());
      return str(words.map(cap).join(sepV.k === 'str' ? sepV.v : ' '));
    }
    case 'itertools':
      return callItertools(it, fn, args, kwargs);
    default:
      throw new LabStop('unsupported', `${qname}()`);
  }
}

function callMath(it: Interp, fn: string, args: Value[], kwargs: Map<string, Value>): Value {
  const q = fn;
  const a0 = args[0];
  switch (fn) {
    case 'sqrt': {
      argCount(q, args, 1);
      const x = realArg(it, a0);
      if (x < 0) throw new PyError('ValueError', 'math domain error');
      return float(Math.sqrt(x));
    }
    case 'floor':
    case 'ceil':
    case 'trunc': {
      argCount(q, args, 1);
      const n = a0 ? it.num(a0) : null;
      if (!n) throw new PyError('TypeError', `must be real number, not ${a0 ? it.tn(a0) : 'NoneType'}`);
      if ('int' in n) return int(n.int);
      return floatToInt(fn === 'floor' ? Math.floor(n.float) : fn === 'ceil' ? Math.ceil(n.float) : Math.trunc(n.float));
    }
    case 'fabs':
      argCount(q, args, 1);
      return float(Math.abs(realArg(it, a0)));
    case 'pow': {
      argCount(q, args, 2);
      const x = realArg(it, a0);
      const y = realArg(it, args[1]);
      if (x === 0 && y < 0) throw new PyError('ValueError', 'math domain error');
      const r = x ** y;
      if (Number.isNaN(r) && !Number.isNaN(x) && !Number.isNaN(y)) throw new PyError('ValueError', 'math domain error');
      if (!Number.isFinite(r) && Number.isFinite(x) && Number.isFinite(y)) throw new PyError('OverflowError', 'math range error');
      return float(r);
    }
    case 'exp': {
      argCount(q, args, 1);
      const r = Math.exp(realArg(it, a0));
      if (!Number.isFinite(r) && Number.isFinite(realArg(it, a0))) throw new PyError('OverflowError', 'math range error');
      return float(r);
    }
    case 'log':
    case 'log2':
    case 'log10': {
      argCount(q, args, 1, fn === 'log' ? 2 : 1);
      const x = realArg(it, a0);
      if (x <= 0) throw new PyError('ValueError', 'math domain error');
      if (fn === 'log2') return float(Math.log2(x));
      if (fn === 'log10') return float(Math.log10(x));
      if (args[1] === undefined) return float(Math.log(x));
      const b = realArg(it, args[1]);
      if (b <= 0) throw new PyError('ValueError', 'math domain error');
      if (b === 1) throw new PyError('ZeroDivisionError', 'float division by zero');
      return float(Math.log(x) / Math.log(b));
    }
    case 'sin':
    case 'cos':
    case 'tan':
    case 'asin':
    case 'acos':
    case 'atan':
      argCount(q, args, 1);
      return domain(Math[fn](realArg(it, a0)));
    case 'atan2':
      argCount(q, args, 2);
      return float(Math.atan2(realArg(it, a0), realArg(it, args[1])));
    case 'degrees':
      argCount(q, args, 1);
      return float((realArg(it, a0) * 180) / Math.PI);
    case 'radians':
      argCount(q, args, 1);
      return float((realArg(it, a0) * Math.PI) / 180);
    case 'hypot':
      return float(Math.hypot(...args.map((a) => realArg(it, a))));
    case 'dist': {
      argCount(q, args, 2);
      const p = it.toArray(args[0]!).map((v) => realArg(it, v));
      const r = it.toArray(args[1]!).map((v) => realArg(it, v));
      if (p.length !== r.length) throw new PyError('ValueError', 'both points must have the same number of dimensions');
      return float(Math.hypot(...p.map((x, i) => x - (r[i] ?? 0))));
    }
    case 'isfinite':
      argCount(q, args, 1);
      return bool(Number.isFinite(realArg(it, a0)));
    case 'isinf': {
      argCount(q, args, 1);
      const x = realArg(it, a0);
      return bool(x === Infinity || x === -Infinity);
    }
    case 'isnan':
      argCount(q, args, 1);
      return bool(Number.isNaN(realArg(it, a0)));
    case 'isclose': {
      argCount(q, args, 2);
      const a = realArg(it, a0);
      const b = realArg(it, args[1]);
      const rel = kwargs.has('rel_tol') ? realArg(it, kwargs.get('rel_tol')) : 1e-9;
      const abs = kwargs.has('abs_tol') ? realArg(it, kwargs.get('abs_tol')) : 0;
      if (a === b) return bool(true);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return FALSE;
      const d = Math.abs(a - b);
      return bool(d <= Math.abs(rel * b) || d <= Math.abs(rel * a) || d <= abs);
    }
    case 'fsum': {
      argCount(q, args, 1);
      // Neumaier summation: exact enough to match CPython on teaching examples.
      let sum = 0;
      let c = 0;
      for (const v of it.toArray(a0!)) {
        const x = realArg(it, v);
        const t = sum + x;
        c += Math.abs(sum) >= Math.abs(x) ? sum - t + x : x - t + sum;
        sum = t;
      }
      return float(sum + c);
    }
    case 'prod': {
      argCount(q, args, 1);
      let acc = kwargs.get('start') ?? int(1);
      for (const v of it.toArray(a0!)) acc = it.binop('*', acc, v, false);
      return acc;
    }
    case 'gcd':
    case 'lcm': {
      let acc = fn === 'gcd' ? 0n : 1n;
      for (const a of args) {
        const n = it.toInt(a);
        if (fn === 'gcd') acc = gcd2(acc, n);
        else {
          if (acc === 0n || n === 0n) acc = 0n;
          else {
            const g = gcd2(acc, n);
            acc = (acc / g) * n;
            if (acc < 0n) acc = -acc;
          }
        }
      }
      return int(acc);
    }
    case 'isqrt': {
      argCount(q, args, 1);
      const n = it.toInt(a0!);
      if (n < 0n) throw new PyError('ValueError', 'isqrt() argument must be nonnegative');
      return int(bigSqrt(n));
    }
    case 'factorial': {
      argCount(q, args, 1);
      const n = it.toInt(a0!);
      if (n < 0n) throw new PyError('ValueError', 'factorial() not defined for negative values');
      return int(product(it, 1n, n));
    }
    case 'comb':
    case 'perm': {
      argCount(q, args, fn === 'perm' ? 1 : 2, 2);
      const n = it.toInt(a0!);
      const k = args[1] === undefined || args[1].k === 'none' ? n : it.toInt(args[1]);
      if (n < 0n) throw new PyError('ValueError', 'n must be a non-negative integer');
      if (k < 0n) throw new PyError('ValueError', 'k must be a non-negative integer');
      if (k > n) return int(0);
      const top = product(it, n - k + 1n, n);
      if (fn === 'perm') return int(top);
      return int(top / product(it, 1n, k));
    }
    default:
      throw new LabStop('unsupported', `math.${fn}()`);
  }
}

function callRandom(it: Interp, fn: string, args: Value[], kwargs: Map<string, Value>): Value {
  const rng = it.rng;
  const below = (n: number) => Math.floor(rng.next() * n);
  switch (fn) {
    case 'seed': {
      const v = args[0] ?? kwargs.get('a') ?? NONE;
      if (v.k === 'none') it.rng = makeRng('random', 0);
      else if (v.k === 'int' || v.k === 'bool') it.rng = makeRng('random', Number(BigInt.asUintN(31, v.k === 'int' ? v.v : v.v ? 1n : 0n)));
      else it.rng = makeRng(`random:${it.repr(v)}`, 0);
      return NONE;
    }
    case 'random':
      argCount('random', args, 0);
      return float(rng.next());
    case 'uniform': {
      argCount('uniform', args, 2);
      const a = realArg(it, args[0]);
      const b = realArg(it, args[1]);
      return float(a + (b - a) * rng.next());
    }
    case 'randint':
    case 'randrange': {
      let start: bigint;
      let stop: bigint;
      let step = 1n;
      if (fn === 'randint') {
        if (args.length !== 2) throw new PyError('TypeError', `Random.randint() missing ${String(2 - Math.min(2, args.length))} required positional argument${args.length === 1 ? '' : 's'}: ${args.length === 0 ? "'a' and 'b'" : "'b'"}`);
        start = it.toInt(args[0]!);
        stop = it.toInt(args[1]!) + 1n;
      } else {
        if (args.length === 0 || args.length > 3) throw new PyError('TypeError', `randrange expected at most 3 arguments, got ${String(args.length)}`);
        const nums = args.map((a) => it.toInt(a));
        [start, stop, step] = nums.length === 1 ? [0n, nums[0]!, 1n] : [nums[0]!, nums[1]!, nums[2] ?? 1n];
        if (step === 0n) throw new PyError('ValueError', 'zero step for randrange()');
      }
      const count = step > 0n ? (stop - start + step - 1n) / step : (start - stop - step - 1n) / -step;
      if (count <= 0n) {
        if (fn === 'randint') throw new PyError('ValueError', `empty range in randrange(${String(start)}, ${String(stop)})`);
        throw new PyError('ValueError', `empty range in randrange(${args.map((a) => it.repr(a)).join(', ')})`);
      }
      const pick = count > 2n ** 50n ? BigInt(Math.floor(rng.next() * Number(count))) : BigInt(below(Number(count)));
      return int(start + pick * step);
    }
    case 'choice': {
      argCount('choice', args, 1);
      const items = it.toArray(args[0]!);
      if (items.length === 0) throw new PyError('IndexError', 'Cannot choose from an empty sequence');
      return items[below(items.length)]!;
    }
    case 'choices': {
      const items = it.toArray(args[0] ?? NONE);
      const k = Number(it.toInt(kwargs.get('k') ?? int(1)));
      if (kwargs.has('weights') || kwargs.has('cum_weights')) throw new LabStop('unsupported', 'random.choices(weights=…)');
      if (items.length === 0 && k > 0) throw new PyError('IndexError', 'Cannot choose from an empty sequence');
      it.checkLen(k);
      const out: Value[] = [];
      for (let i = 0; i < k; i++) out.push(items[below(items.length)]!);
      return it.newList(out);
    }
    case 'shuffle': {
      argCount('shuffle', args, 1);
      const o = it.obj(args[0]!);
      if (o?.type !== 'list') throw new PyError('TypeError', `'${it.tn(args[0]!)}' object does not support item assignment`);
      for (let i = o.items.length - 1; i > 0; i--) {
        const j = below(i + 1);
        [o.items[i], o.items[j]] = [o.items[j]!, o.items[i]!];
      }
      it.tick(o.items.length);
      return NONE;
    }
    case 'sample': {
      const k = args[1] ?? kwargs.get('k');
      if (args[0] === undefined || k === undefined) throw new PyError('TypeError', "Random.sample() missing 1 required positional argument: 'k'");
      const items = it.toArray(args[0]);
      const n = Number(it.toInt(k));
      if (n < 0 || n > items.length) throw new PyError('ValueError', 'Sample larger than population or is negative');
      const pool = [...items];
      const out: Value[] = [];
      for (let i = 0; i < n; i++) out.push(pool.splice(below(pool.length), 1)[0]!);
      return it.newList(out);
    }
    default:
      throw new LabStop('unsupported', `random.${fn}()`);
  }
}

function iterOf(kind: string, items: Value[]): Value {
  return { k: 'iter', kind, items, pos: 0 };
}

function rArg(it: Interp, v: Value | undefined, n: number): number {
  if (v === undefined || v.k === 'none') return n;
  const r = Number(it.toInt(v));
  if (r < 0) throw new PyError('ValueError', 'r must be non-negative');
  return r;
}

function callItertools(it: Interp, fn: string, args: Value[], kwargs: Map<string, Value>): Value {
  const out: Value[] = [];
  const emit = (v: Value) => {
    out.push(v);
    it.tick();
    it.checkLen(out.length);
  };
  switch (fn) {
    case 'chain':
      for (const a of args) for (const x of it.toArray(a)) emit(x);
      return iterOf('chain', out);
    case 'accumulate': {
      const items = it.toArray(args[0] ?? NONE);
      const f = args[1] ?? kwargs.get('func') ?? NONE;
      const initial = kwargs.get('initial');
      let acc: Value | undefined = initial !== undefined && initial.k !== 'none' ? initial : undefined;
      if (acc !== undefined) emit(acc);
      for (const x of items) {
        acc = acc === undefined ? x : f.k === 'none' ? it.binop('+', acc, x, false) : it.call(f, [acc, x], new Map());
        emit(acc);
      }
      return iterOf('accumulate', out);
    }
    case 'pairwise': {
      const items = it.toArray(args[0] ?? NONE);
      for (let i = 0; i + 1 < items.length; i++) emit(it.newTuple([items[i]!, items[i + 1]!]));
      return iterOf('pairwise', out);
    }
    case 'islice': {
      if (args.length < 2 || args.length > 4) throw new PyError('TypeError', `islice expected at most 4 arguments, got ${String(args.length)}`);
      const items = it.toArray(args[0]!);
      const opt = (v: Value | undefined, d: number) => (v === undefined || v.k === 'none' ? d : Number(it.toInt(v)));
      const [start, stop, step] = args.length === 2 ? [0, opt(args[1], items.length), 1] : [opt(args[1], 0), opt(args[2], items.length), opt(args[3], 1)];
      if (start < 0 || stop < 0) throw new PyError('ValueError', 'Indices for islice() must be None or an integer: 0 <= x <= sys.maxsize.');
      if (step <= 0) throw new PyError('ValueError', 'Step for islice() must be a positive integer or None.');
      for (let i = start; i < Math.min(stop, items.length); i += step) emit(items[i]!);
      return iterOf('islice', out);
    }
    case 'product': {
      const repeat = Number(it.toInt(kwargs.get('repeat') ?? int(1)));
      const pools: Value[][] = [];
      const base = args.map((a) => it.toArray(a));
      for (let r = 0; r < repeat; r++) pools.push(...base);
      const total = pools.reduce((n, p) => n * p.length, 1);
      it.checkLen(total);
      const rec = (i: number, acc: Value[]) => {
        if (i === pools.length) return emit(it.newTuple([...acc]));
        for (const x of pools[i]!) rec(i + 1, [...acc, x]);
      };
      rec(0, []);
      return iterOf('product', out);
    }
    case 'permutations': {
      const items = it.toArray(args[0] ?? NONE);
      const r = rArg(it, args[1] ?? kwargs.get('r'), items.length);
      const used = new Array<boolean>(items.length).fill(false);
      const rec = (acc: Value[]) => {
        if (acc.length === r) return emit(it.newTuple([...acc]));
        items.forEach((x, i) => {
          if (used[i]) return;
          used[i] = true;
          rec([...acc, x]);
          used[i] = false;
        });
      };
      if (r <= items.length) rec([]);
      return iterOf('permutations', out);
    }
    case 'combinations':
    case 'combinations_with_replacement': {
      const items = it.toArray(args[0] ?? NONE);
      if (args[1] === undefined && !kwargs.has('r')) throw new PyError('TypeError', `${fn}() missing required argument 'r' (pos 2)`);
      const r = rArg(it, args[1] ?? kwargs.get('r'), items.length);
      const again = fn === 'combinations_with_replacement' ? 0 : 1;
      const rec = (from: number, acc: Value[]) => {
        if (acc.length === r) return emit(it.newTuple([...acc]));
        for (let i = from; i < items.length; i++) rec(i + again, [...acc, items[i]!]);
      };
      rec(0, []);
      return iterOf(fn, out);
    }
    default:
      throw new LabStop('unsupported', `itertools.${fn}()`);
  }
}

// ---------------------------------------------------------------- collections

/** `Counter(...)`, `defaultdict(...)`, `deque(...)`. */
export function constructCollection(it: Interp, name: string, args: Value[], kwargs: Map<string, Value>): Value {
  if (name === 'deque') {
    if (kwargs.has('maxlen') || args.length > 1) throw new LabStop('unsupported', 'deque(maxlen=…)');
    const v = it.newList(args[0] ? it.toArray(args[0]) : []);
    const o = it.obj(v);
    if (o?.type === 'list') o.kind = 'deque';
    return v;
  }
  if (name === 'defaultdict') {
    const factory = args[0] ?? NONE;
    if (factory.k !== 'none' && !it.isCallable(factory)) throw new PyError('TypeError', 'first argument must be callable or None');
    const map = new Map<string, DictEntry>();
    if (args[1]) for (const [k, v] of it.pairs(args[1])) it.dictSet(map, k, v);
    for (const [k, v] of kwargs) it.dictSet(map, str(k), v);
    return it.alloc({ type: 'dict', map, kind: 'defaultdict', factory });
  }
  // Counter
  const map = new Map<string, DictEntry>();
  const c = it.alloc({ type: 'dict', map, kind: 'Counter' });
  if (args.length > 1) throw new PyError('TypeError', `expected at most 1 argument, got ${String(args.length)}`);
  counterAdd(it, map, args[0], kwargs, 1);
  return c;
}

/** Counter.update / subtract: counts an iterable, or adds a mapping's counts. */
export function counterAdd(it: Interp, map: Map<string, DictEntry>, src: Value | undefined, kwargs: Map<string, Value>, sign: 1 | -1): void {
  const add = (k: Value, n: Value) => {
    const h = it.hash(k);
    const cur = map.get(h);
    const delta = sign === 1 ? n : it.binop('-', int(0), n, false);
    if (cur) cur.value = it.binop('+', cur.value, delta, false);
    else it.dictSet(map, k, delta);
  };
  if (src !== undefined) {
    const o = it.obj(src);
    if (o?.type === 'dict') for (const e of [...o.map.values()]) add(e.key, e.value);
    else for (const x of it.toArray(src)) add(x, int(1));
  }
  for (const [k, v] of kwargs) add(str(k), v);
}

/** Entries of a Counter, most common first (ties keep insertion order). */
export function mostCommon(it: Interp, map: Map<string, DictEntry>): DictEntry[] {
  const entries = [...map.values()];
  it.tick(entries.length);
  return entries.map((e, i) => ({ e, i })).sort((a, b) => (it.lt(b.e.value, a.e.value, '<') ? -1 : it.lt(a.e.value, b.e.value, '<') ? 1 : a.i - b.i)).map((x) => x.e);
}

export const COUNTER_METHODS = ['elements', 'most_common', 'subtract', 'total', 'update'];
export const DEQUE_METHODS = ['append', 'appendleft', 'clear', 'copy', 'count', 'extend', 'extendleft', 'index', 'insert', 'pop', 'popleft', 'remove', 'reverse', 'rotate'];

/** Methods only a Counter or a deque has (the rest are dict / list methods). Returns undefined to fall through. */
export function collectionMethod(it: Interp, self: Value, name: string, args: Value[], kwargs: Map<string, Value>): Value | undefined {
  const o = it.obj(self);
  if (o?.type === 'dict' && o.kind === 'Counter') {
    switch (name) {
      case 'most_common': {
        const n = args[0] === undefined || args[0].k === 'none' ? undefined : Number(it.toInt(args[0]));
        const sorted = mostCommon(it, o.map);
        return it.newList((n === undefined ? sorted : sorted.slice(0, Math.max(0, n))).map((e) => it.newTuple([e.key, e.value])));
      }
      case 'total': {
        let acc: Value = int(0);
        for (const e of o.map.values()) acc = it.binop('+', acc, e.value, false);
        return acc;
      }
      case 'elements': {
        const out: Value[] = [];
        for (const e of o.map.values()) {
          const n = e.value.k === 'int' ? Number(e.value.v) : 0;
          for (let i = 0; i < n; i++) out.push(e.key);
          it.checkLen(out.length);
        }
        return { k: 'iter', kind: 'chain', items: out, pos: 0 };
      }
      case 'update':
      case 'subtract':
        counterAdd(it, o.map, args[0], kwargs, name === 'update' ? 1 : -1);
        return NONE;
      default:
        return undefined;
    }
  }
  if (o?.type === 'list' && o.kind === 'deque') {
    switch (name) {
      case 'appendleft':
        if (args.length !== 1) throw new PyError('TypeError', `deque.appendleft() takes exactly one argument (${String(args.length)} given)`);
        o.items.unshift(args[0]!);
        it.checkLen(o.items.length);
        return NONE;
      case 'popleft':
        if (o.items.length === 0) throw new PyError('IndexError', 'pop from an empty deque');
        return o.items.shift()!;
      case 'pop':
        if (args.length > 0) throw new PyError('TypeError', `deque.pop() takes no arguments (${String(args.length)} given)`);
        if (o.items.length === 0) throw new PyError('IndexError', 'pop from an empty deque');
        return o.items.pop()!;
      case 'extendleft':
        for (const x of it.toArray(args[0] ?? NONE)) o.items.unshift(x);
        it.checkLen(o.items.length);
        return NONE;
      case 'rotate': {
        const n = o.items.length;
        if (n === 0) return NONE;
        let k = Number(it.toInt(args[0] ?? int(1))) % n;
        if (k < 0) k += n;
        o.items.unshift(...o.items.splice(n - k, k));
        return NONE;
      }
      case 'copy': {
        const v = it.newList([...o.items]);
        const c = it.obj(v);
        if (c?.type === 'list') c.kind = 'deque';
        return v;
      }
      default:
        return undefined;
    }
  }
  return undefined;
}
