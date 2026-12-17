/**
 * The format-spec mini-language (f-strings, str.format, format()) and exact float rounding.
 * Rounding is computed on the exact binary value with round-half-even, like CPython, so
 * f"{2.675:.2f}" is '2.67' and f"{0.125:.2f}" is '0.12'.
 */
import { PyError } from './errors';
import { floatRepr } from './values';

/** The exact value of a finite double as num / den (den a power of two). */
export function exactFraction(x: number): { num: bigint; den: bigint } {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const hi = view.getUint32(0);
  const lo = view.getUint32(4);
  const neg = hi >>> 31 === 1;
  const exp = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e: number;
  if (exp === 0) e = -1074;
  else {
    mant |= 1n << 52n;
    e = exp - 1075;
  }
  let num = mant;
  let den = 1n;
  if (e >= 0) num <<= BigInt(e);
  else den <<= BigInt(-e);
  return { num: neg ? -num : num, den };
}

/** num / den rounded half-to-even (num, den > 0). */
function divRound(num: bigint, den: bigint): bigint {
  let q = num / den;
  const r2 = (num % den) * 2n;
  if (r2 > den || (r2 === den && q % 2n === 1n)) q += 1n;
  return q;
}

const pow10 = (n: number): bigint => 10n ** BigInt(n);

/** Fixed-point text with `digits` decimals (digits ≥ 0), exact and half-even. */
export function toFixedExact(x: number, digits: number): string {
  const { num, den } = exactFraction(x);
  const neg = num < 0n || Object.is(x, -0);
  const q = divRound((num < 0n ? -num : num) * pow10(digits), den);
  const s = q.toString().padStart(digits + 1, '0');
  const intPart = s.slice(0, s.length - digits);
  const frac = s.slice(s.length - digits);
  return `${neg ? '-' : ''}${intPart}${digits > 0 ? `.${frac}` : ''}`;
}

/** Python's round(x, n) for floats (n may be negative). */
export function roundFloat(x: number, n: number): number {
  if (!Number.isFinite(x) || x === 0) return x;
  if (n >= 0) {
    if (n > 330) return x;
    return Number(toFixedExact(x, n));
  }
  const { num, den } = exactFraction(x);
  const neg = num < 0n;
  const q = divRound(neg ? -num : num, den * pow10(-n)) * pow10(-n);
  const r = Number(q);
  return neg ? -r : r;
}

/** Python's round(x) for floats: nearest int, ties to even. */
export function roundToInt(x: number): bigint {
  const { num, den } = exactFraction(x);
  const neg = num < 0n;
  const q = divRound(neg ? -num : num, den);
  return neg ? -q : q;
}

/** Significant digits: `p + 1` digits and the decimal exponent, rounded half-even. */
function sciDigits(x: number, p: number): { digits: string; exp: number } {
  const { num: n0, den } = exactFraction(Math.abs(x));
  let e = Math.floor(Math.log10(Math.abs(x)));
  for (let guard = 0; guard < 4; guard++) {
    const shift = p - e;
    const q = shift >= 0 ? divRound(n0 * pow10(shift), den) : divRound(n0, den * pow10(-shift));
    if (q >= pow10(p + 1)) e++;
    else if (q < pow10(p)) e--;
    else return { digits: q.toString(), exp: e };
  }
  const shift = p - e;
  const q = shift >= 0 ? divRound(n0 * pow10(shift), den) : divRound(n0, den * pow10(-shift));
  return { digits: q.toString().slice(0, p + 1), exp: e };
}

function expText(exp: number): string {
  const a = Math.abs(exp);
  return `e${exp < 0 ? '-' : '+'}${a < 10 ? `0${String(a)}` : String(a)}`;
}

function formatE(x: number, p: number, alt: boolean): string {
  if (x === 0) return `${p > 0 ? `0.${'0'.repeat(p)}` : alt ? '0.' : '0'}e+00`;
  const { digits, exp } = sciDigits(x, p);
  const mant = p > 0 ? `${digits[0] ?? ''}.${digits.slice(1)}` : alt ? `${digits}.` : digits;
  return `${mant}${expText(exp)}`;
}

function formatG(x: number, prec: number, alt: boolean, noneType: boolean): string {
  const p = prec === 0 ? 1 : prec;
  if (x === 0) return noneType ? '0.0' : alt ? `0.${'0'.repeat(p - 1)}` : '0';
  const { exp } = sciDigits(x, p - 1);
  let out: string;
  if (exp >= -4 && exp < p) {
    out = toFixedExact(Math.abs(x), p - 1 - exp);
    if (!alt && out.includes('.')) out = out.replace(/0+$/, '').replace(/\.$/, '');
    if (noneType && !out.includes('.')) out += '.0';
  } else {
    out = formatE(Math.abs(x), p - 1, alt);
    if (!alt) out = out.replace(/\.?0+e/, 'e');
  }
  return out;
}

interface Spec {
  fill: string;
  align: string | null;
  sign: string;
  signGiven: boolean;
  alt: boolean;
  zero: boolean;
  width: number;
  grouping: string;
  precision: number | null;
  type: string;
}

const SPEC_RE = /^(?:([\s\S])?([<>=^]))?([+\- ])?(z)?(#)?(0)?(\d+)?([,_])?(?:\.(\d+))?([bcdeEfFgGnosxX%])?$/;

function parseSpec(spec: string, tname: string): Spec {
  const m = SPEC_RE.exec(spec);
  if (!m) throw new PyError('ValueError', `Invalid format specifier '${spec}' for object of type '${tname}'`);
  return {
    fill: m[1] ?? ' ',
    align: m[2] ?? null,
    sign: m[3] ?? '-',
    signGiven: m[3] !== undefined,
    alt: m[5] !== undefined,
    zero: m[6] !== undefined,
    width: m[7] !== undefined ? Number(m[7]) : 0,
    grouping: m[8] ?? '',
    precision: m[9] !== undefined ? Number(m[9]) : null,
    type: m[10] ?? '',
  };
}

function group(intDigits: string, sep: string, every = 3): string {
  if (sep === '') return intDigits;
  let out = '';
  for (let i = 0; i < intDigits.length; i++) {
    if (i > 0 && (intDigits.length - i) % every === 0) out += sep;
    out += intDigits[i];
  }
  return out;
}

function pad(body: string, signText: string, s: Spec, defAlign: string): string {
  let fill = s.fill;
  let align = s.align ?? defAlign;
  if (s.zero && s.align === null) {
    fill = '0';
    align = '=';
  }
  const total = signText.length + body.length;
  const n = Math.max(0, s.width - total);
  if (n === 0) return signText + body;
  switch (align) {
    case '<':
      return signText + body + fill.repeat(n);
    case '^': {
      const left = Math.floor(n / 2);
      return fill.repeat(left) + signText + body + fill.repeat(n - left);
    }
    case '=':
      return signText + fill.repeat(n) + body;
    default:
      return fill.repeat(n) + signText + body;
  }
}

function signOf(neg: boolean, s: Spec): string {
  if (neg) return '-';
  if (s.sign === '+') return '+';
  if (s.sign === ' ') return ' ';
  return '';
}

export type Formattable =
  | { k: 'str'; v: string }
  | { k: 'int'; v: bigint }
  | { k: 'float'; v: number }
  | { k: 'other'; tname: string; text: string };

/** format(value, spec) for the lab's value kinds. */
export function formatValue(val: Formattable, spec: string): string {
  if (val.k === 'other') {
    if (spec === '') return val.text;
    throw new PyError('TypeError', `unsupported format string passed to ${val.tname}.__format__`);
  }
  if (spec === '') return val.k === 'str' ? val.v : val.k === 'int' ? val.v.toString() : floatRepr(val.v);
  const tname = val.k;
  const s = parseSpec(spec, tname);

  if (val.k === 'str') {
    if (s.type !== '' && s.type !== 's') throw new PyError('ValueError', `Unknown format code '${s.type}' for object of type 'str'`);
    if (s.signGiven) throw new PyError('ValueError', 'Sign not allowed in string format specifier');
    if (s.align === '=') throw new PyError('ValueError', "'=' alignment not allowed in string format specifier");
    if (s.grouping !== '') throw new PyError('ValueError', `Cannot specify '${s.grouping}' with 's'.`);
    const body = s.precision !== null ? [...val.v].slice(0, s.precision).join('') : val.v;
    return pad(body, '', { ...s, zero: s.zero && s.align === null ? false : s.zero }, '<');
  }

  if (val.k === 'int' && ['', 'd', 'n', 'b', 'o', 'x', 'X', 'c'].includes(s.type)) {
    if (s.precision !== null) throw new PyError('ValueError', 'Precision not allowed in integer format specifier');
    const neg = val.v < 0n;
    const abs = neg ? -val.v : val.v;
    let digits: string;
    let prefix = '';
    switch (s.type) {
      case 'b':
        digits = abs.toString(2);
        prefix = s.alt ? '0b' : '';
        break;
      case 'o':
        digits = abs.toString(8);
        prefix = s.alt ? '0o' : '';
        break;
      case 'x':
        digits = abs.toString(16);
        prefix = s.alt ? '0x' : '';
        break;
      case 'X':
        digits = abs.toString(16).toUpperCase();
        prefix = s.alt ? '0X' : '';
        break;
      case 'c':
        return pad(String.fromCodePoint(Number(abs)), '', s, '<');
      default:
        digits = group(abs.toString(), s.grouping);
    }
    if (s.grouping !== '' && ['b', 'o', 'x', 'X'].includes(s.type)) digits = group(digits, s.grouping, 4);
    return pad(digits, signOf(neg, s) + prefix, s, '>');
  }

  // Float formatting (ints with e/f/g/% are converted)
  if (val.k === 'float' && ['d', 'b', 'o', 'x', 'X', 'c'].includes(s.type)) throw new PyError('ValueError', `Unknown format code '${s.type}' for object of type 'float'`);
  const x = val.k === 'float' ? val.v : Number(val.v);
  const neg = x < 0 || Object.is(x, -0);
  const ax = Math.abs(x);
  let body: string;
  const upper = s.type === 'F' || s.type === 'E' || s.type === 'G';
  if (!Number.isFinite(ax)) {
    body = Number.isNaN(ax) ? 'nan' : 'inf';
    if (upper) body = body.toUpperCase();
    if (s.type === '%') body += '%';
  } else {
    switch (s.type) {
      case 'f':
      case 'F':
        body = toFixedExact(ax, s.precision ?? 6);
        if (s.alt && !body.includes('.')) body += '.';
        break;
      case 'e':
      case 'E':
        body = formatE(ax, s.precision ?? 6, s.alt);
        break;
      case 'g':
      case 'G':
      case 'n':
        body = formatG(ax, s.precision ?? 6, s.alt, false);
        break;
      case '%':
        body = `${toFixedExact(ax * 100, s.precision ?? 6)}%`;
        break;
      default:
        body = s.precision === null ? floatRepr(ax) : formatG(ax, s.precision, s.alt, true);
    }
    if (upper) body = body.toUpperCase();
    if (s.grouping !== '') {
      const m = /^(\d+)(.*)$/.exec(body);
      if (m) body = group(m[1] ?? '', s.grouping) + (m[2] ?? '');
    }
  }
  return pad(body, signOf(neg && !(Number.isNaN(x)), s), s, '>');
}
