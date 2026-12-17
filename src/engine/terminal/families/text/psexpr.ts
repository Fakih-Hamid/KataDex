/**
 * PowerShell values and a bounded expression evaluator for script blocks (`{ $_.Status -eq 'failed' }`,
 * `{ ($_ -split '\s+')[0] }`, `{ [int]$_.Size }`) and the simplified Where-Object syntax.
 *
 * Covered: `$_` / `$PSItem`, `$true` `$false` `$null`, numbers with KB/MB/GB/TB suffixes, '…' and "…"
 * strings (double quotes expand `$_` and `$( … )` only, as PowerShell does: "$_.Name" expands `$_` and
 * keeps `.Name` literally), member access, the methods ToUpper ToLower Trim TrimStart TrimEnd Split
 * Substring Replace Contains StartsWith EndsWith IndexOf ToString, indexing `[0]` `[-1]`, casts [int]
 * [long] [double] [decimal] [string] [bool], the operators -eq -ne -gt -ge -lt -le -like -notlike
 * -match -notmatch -contains -notcontains -in -notin -replace -split -join -and -or -not ! + - * / %
 * and their case-sensitive c- forms, and arrays with `,`. Comparisons follow PowerShell: the right
 * operand is converted to the type of the left one (so '19.90' -gt 100 compares text).
 * Nothing is evaluated as JavaScript.
 */
import type { PsObject, PsValue } from '../../pwsh-objects.ts';

export type V = null | boolean | number | string | V[] | Rich;

export interface Rich {
  readonly kind: 'rich';
  readonly typeName: string;
  readonly props: Readonly<Record<string, V>>;
  /** Property order as created. */
  readonly order: readonly string[];
}

export function rich(typeName: string, props: Record<string, V>, order?: readonly string[]): Rich {
  return { kind: 'rich', typeName, props, order: order ?? Object.keys(props) };
}

export function isRich(v: V): v is Rich {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && (v as Rich).kind === 'rich';
}

// ───────────────────────────── DateTime (simulated clock, en-US culture) ─────────────────────────────

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A System.DateTime value. `Iso` (`YYYY-MM-DD HH:mm:ss`) compares and sorts like the LastWriteTime strings. */
export function psDate(iso: string): Rich {
  return rich('System.DateTime', { Iso: iso }, ['Iso']);
}

export function isDate(v: V): boolean {
  return isRich(v) && v.typeName === 'System.DateTime';
}

interface DateParts {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

function partsOf(iso: string): DateParts {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(iso);
  return { y: Number(m?.[1] ?? 2025), mo: Number(m?.[2] ?? 1), d: Number(m?.[3] ?? 1), h: Number(m?.[4] ?? 0), mi: Number(m?.[5] ?? 0), s: Number(m?.[6] ?? 0) };
}

function utc(p: DateParts): Date {
  return new Date(Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s));
}

function isoOf(d: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`;
}

/** ISO form of a date value or of a date-like string (ISO or en-US `M/d/yyyy h:mm:ss tt`). */
export function dateIso(v: V): string | null {
  if (isDate(v)) return String((v as Rich).props['Iso'] ?? '');
  if (typeof v !== 'string') return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return isoOf(utc(partsOf(v)));
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$/i.exec(v.trim());
  if (!us) return null;
  let h = Number(us[4] ?? 0);
  if (us[7]) h = (h % 12) + (us[7].toUpperCase() === 'PM' ? 12 : 0);
  return isoOf(utc({ y: Number(us[3]), mo: Number(us[1]), d: Number(us[2]), h, mi: Number(us[5] ?? 0), s: Number(us[6] ?? 0) }));
}

function hour12(h: number): { h: number; tt: string } {
  return { h: h % 12 === 0 ? 12 : h % 12, tt: h < 12 ? 'AM' : 'PM' };
}

/** DateTime.ToString() in en-US: `6/15/2025 9:00:00 AM`. */
export function dateShort(iso: string): string {
  const p = partsOf(iso);
  const { h, tt } = hour12(p.h);
  return `${p.mo}/${p.d}/${p.y} ${h}:${String(p.mi).padStart(2, '0')}:${String(p.s).padStart(2, '0')} ${tt}`;
}

/** The default view of a DateTime at the console: `Sunday, June 15, 2025 9:00:00 AM`. */
export function dateLong(iso: string): string {
  const p = partsOf(iso);
  const { h, tt } = hour12(p.h);
  return `${DAYS[utc(p).getUTCDay()] ?? ''}, ${MONTHS[p.mo - 1] ?? ''} ${p.d}, ${p.y} ${h}:${String(p.mi).padStart(2, '0')}:${String(p.s).padStart(2, '0')} ${tt}`;
}

/** .NET custom date format strings (the common specifiers). */
export function dateFormat(iso: string, fmt: string): string {
  const p = partsOf(iso);
  const { h, tt } = hour12(p.h);
  const two = (n: number) => String(n).padStart(2, '0');
  if (fmt === 'd') return `${p.mo}/${p.d}/${p.y}`;
  if (fmt === 'D') return dateLong(iso).replace(/ \d+:\d{2}:\d{2} [AP]M$/, '');
  if (fmt === 's') return iso.replace(' ', 'T');
  if (fmt === 'o' || fmt === 'O') return `${iso.replace(' ', 'T')}.0000000`;
  if (fmt === 'g') return `${p.mo}/${p.d}/${p.y} ${h}:${two(p.mi)} ${tt}`;
  if (fmt === 'G') return dateShort(iso);
  if (fmt === 't') return `${h}:${two(p.mi)} ${tt}`;
  if (fmt === 'T') return `${h}:${two(p.mi)}:${two(p.s)} ${tt}`;
  return fmt.replace(/yyyy|yy|MMMM|MMM|MM|M|dddd|ddd|dd|d|HH|H|hh|h|mm|m|ss|s|tt|fff|ff|f/g, (t) => {
    switch (t) {
      case 'yyyy': return String(p.y);
      case 'yy': return two(p.y % 100);
      case 'MMMM': return MONTHS[p.mo - 1] ?? '';
      case 'MMM': return (MONTHS[p.mo - 1] ?? '').slice(0, 3);
      case 'MM': return two(p.mo);
      case 'M': return String(p.mo);
      case 'dddd': return DAYS[utc(p).getUTCDay()] ?? '';
      case 'ddd': return (DAYS[utc(p).getUTCDay()] ?? '').slice(0, 3);
      case 'dd': return two(p.d);
      case 'd': return String(p.d);
      case 'HH': return two(p.h);
      case 'H': return String(p.h);
      case 'hh': return two(h);
      case 'h': return String(h);
      case 'mm': return two(p.mi);
      case 'm': return String(p.mi);
      case 'ss': return two(p.s);
      case 's': return String(p.s);
      case 'tt': return tt;
      default: return '0'.repeat(t.length);
    }
  });
}

function dateMember(iso: string, lower: string): V {
  const p = partsOf(iso);
  switch (lower) {
    case 'year': return p.y;
    case 'month': return p.mo;
    case 'day': return p.d;
    case 'hour': return p.h;
    case 'minute': return p.mi;
    case 'second': return p.s;
    case 'millisecond': return 0;
    case 'dayofweek': return DAYS[utc(p).getUTCDay()] ?? '';
    case 'dayofyear': return Math.round((utc(p).getTime() - Date.UTC(p.y, 0, 1)) / 86_400_000) + 1;
    case 'date': return psDate(`${iso.slice(0, 10)} 00:00:00`);
    case 'datetime': return dateLong(iso);
    case 'kind': return 'Local';
    default: return null;
  }
}

function dateMethod(iso: string, name: string, args: V[]): V {
  const n = toNumber(args[0] ?? 0) ?? 0;
  const shift = (ms: number) => psDate(isoOf(new Date(utc(partsOf(iso)).getTime() + ms)));
  switch (name) {
    case 'adddays': return shift(n * 86_400_000);
    case 'addhours': return shift(n * 3_600_000);
    case 'addminutes': return shift(n * 60_000);
    case 'addseconds': return shift(n * 1000);
    case 'addmonths':
    case 'addyears': {
      const p = partsOf(iso);
      const months = name === 'addmonths' ? n : n * 12;
      const d = new Date(Date.UTC(p.y, p.mo - 1 + months, 1, p.h, p.mi, p.s));
      const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      d.setUTCDate(Math.min(p.d, last));
      return psDate(isoOf(d));
    }
    case 'tostring': return args[0] === undefined ? dateShort(iso) : dateFormat(iso, asText(args[0]));
    case 'toshortdatestring': return dateFormat(iso, 'd');
    case 'tolongdatestring': return dateFormat(iso, 'D');
    case 'toshorttimestring': return dateFormat(iso, 't');
    case 'tolongtimestring': return dateFormat(iso, 'T');
    default: throw new PsUnsupported(`The method .${name}() of a DateTime is not simulated.`);
  }
}

// ───────────────────────────── Conversion to and from pipeline objects ─────────────────────────────

const RICH = new WeakMap<PsObject, V>();

/** Display form of a value inside a table cell or a list. */
export function display(v: V): string {
  if (v === null) return '';
  if (isRich(v) && v.typeName.endsWith('SemanticVersion')) return `${display(v.props['Major'] ?? 0)}.${display(v.props['Minor'] ?? 0)}.${display(v.props['Patch'] ?? 0)}`;
  if (isDate(v)) return dateShort(String((v as Rich).props['Iso'] ?? ''));
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'number') return formatNumber(v);
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return `{${v.map((x) => (isRich(x) ? `@{${x.order.map((k) => `${k}=${display(x.props[k] ?? null)}`).join('; ')}}` : display(x))).join(', ')}}`;
  return `@{${v.order.map((k) => `${k}=${display(v.props[k] ?? null)}`).join('; ')}}`;
}

/** ToString() as the host prints a value on its own line. */
export function asText(v: V): string {
  if (isRich(v)) return display(v);
  if (Array.isArray(v)) return v.map(asText).join(' ');
  return display(v);
}

export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return n > 0 ? '∞' : n < 0 ? '-∞' : 'NaN';
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  // .NET prints a double in its shortest round-trip form, in E notation from 1E-05 down and from 1E+15 up.
  const exp = Math.floor(Math.log10(Math.abs(n)));
  if (exp < -4 || exp >= 15) {
    const [mant = '', e = '0'] = n.toExponential().split('e');
    const k = Number(e);
    return `${mant}E${k < 0 ? '-' : '+'}${String(Math.abs(k)).padStart(2, '0')}`;
  }
  return String(n);
}

export function typeNameOf(v: V): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return 'System.Boolean';
  if (typeof v === 'number') return Number.isInteger(v) ? (Math.abs(v) > 2147483647 ? 'System.Int64' : 'System.Int32') : 'System.Double';
  if (typeof v === 'string') return 'System.String';
  if (Array.isArray(v)) return 'System.Object[]';
  return v.typeName;
}

/** A value as a pipeline object (arrays must be enumerated by the caller). */
export function toPs(v: V): PsObject {
  let obj: PsObject;
  if (isRich(v)) {
    const props: Record<string, PsValue> = {};
    const extra: Record<string, PsValue> = {};
    for (const k of Object.keys(v.props)) {
      const p = v.props[k] ?? null;
      (v.order.includes(k) ? props : extra)[k] = p === null || typeof p === 'string' || typeof p === 'number' || typeof p === 'boolean' ? p : display(p);
    }
    obj = { typeName: v.typeName, props, ...(Object.keys(extra).length > 0 ? { extra } : {}) };
  } else if (Array.isArray(v)) obj = { typeName: 'System.Object[]', props: { Count: v.length }, text: asText(v) };
  else if (typeof v === 'string') obj = { typeName: 'System.String', props: { Length: v.length }, text: v };
  else obj = { typeName: typeNameOf(v), props: {}, text: display(v) };
  RICH.set(obj, v);
  return obj;
}

/** Recover the rich value of a pipeline object (objects from other families become rich objects). */
export function fromPs(o: PsObject): V {
  const known = RICH.get(o);
  if (known !== undefined) return known;
  if (o.typeName === 'System.String') return o.text ?? '';
  if (o.text !== undefined && /^System\.(Int32|Int64|Double|Decimal)$/.test(o.typeName)) return Number(o.text);
  if (o.text !== undefined && o.typeName === 'System.Boolean') return o.text === 'True';
  if (o.text !== undefined && Object.keys(o.props).length <= 1 && o.typeName === 'System.Object[]') return o.text;
  return rich(o.typeName, { ...o.props, ...(o.extra ?? {}) } as Record<string, V>, Object.keys(o.props));
}

/** Flatten a value into pipeline items (arrays are enumerated, $null is dropped). */
export function enumerate(v: V): V[] {
  if (v === null) return [];
  return Array.isArray(v) ? v : [v];
}

// ───────────────────────────── Coercion and comparison ─────────────────────────────

export function toNumber(v: V): number | null {
  if (v === null) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') {
    const t = v.trim();
    if (t === '') return 0;
    const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(kb|mb|gb|tb|pb)?$/i.exec(t);
    if (m) return Number(m[1]) * suffix(m[2]);
    if (/^0x[0-9a-f]+$/i.test(t)) return parseInt(t, 16);
    return null;
  }
  return null;
}

function suffix(s: string | undefined): number {
  switch ((s ?? '').toLowerCase()) {
    case 'kb':
      return 1024;
    case 'mb':
      return 1024 ** 2;
    case 'gb':
      return 1024 ** 3;
    case 'tb':
      return 1024 ** 4;
    case 'pb':
      return 1024 ** 5;
    default:
      return 1;
  }
}

export class PsRuntimeError extends Error {}

/** Compare a and b the PowerShell way: b is converted to a's type. Returns <0, 0, >0. */
export function psCompare(a: V, b: V, caseSensitive = false): number {
  if (a === null && b === null) return 0;
  if (isDate(a) || isDate(b)) {
    // Dates compare by time; a date-like string on the other side is converted (LastWriteTime strings are ISO).
    const ia = dateIso(a);
    const ib = dateIso(b);
    if (ia !== null && ib !== null) return ia < ib ? -1 : ia > ib ? 1 : 0;
  }
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a === 'number') {
    const nb = toNumber(Array.isArray(b) ? null : b);
    if (nb === null) throw new PsRuntimeError(`Cannot convert value "${display(b)}" to type "System.Int32". Error: "The input string '${display(b)}' was not in a correct format."`);
    return a - nb;
  }
  if (typeof a === 'boolean') {
    const bb = typeof b === 'boolean' ? b : typeof b === 'string' ? b !== '' : toNumber(b) !== 0;
    return Number(a) - Number(bb);
  }
  const sa = asText(a);
  const sb = asText(b);
  return cultureCompare(sa, sb, caseSensitive);
}

/** en-US culture order (case-insensitive first; lower-case before upper-case on ties). */
export function cultureCompare(a: string, b: string, caseSensitive = false): number {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  if (la !== lb) return la < lb ? -1 : 1;
  if (!caseSensitive) return 0;
  return a === b ? 0 : a > b ? -1 : 1;
}

function equals(a: V, b: V, cs: boolean): boolean {
  if (typeof a === 'string' && typeof b === 'string') return cs ? a === b : a.toLowerCase() === b.toLowerCase();
  try {
    return psCompare(a, b, cs) === 0;
  } catch {
    return false;
  }
}

export function wildcardRegex(pattern: string, caseSensitive: boolean): RegExp {
  let out = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i] ?? '';
    if (c === '*') out += '.*';
    else if (c === '?') out += '.';
    else if (c === '[') {
      const close = pattern.indexOf(']', i + 1);
      if (close === -1) out += '\\[';
      else {
        out += `[${pattern.slice(i + 1, close).replace(/\\/g, '\\\\')}]`;
        i = close;
      }
    } else if (c === '`' && i + 1 < pattern.length) {
      out += (pattern[i + 1] ?? '').replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
      i += 1;
    } else out += c.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  }
  return new RegExp(`^${out}$`, caseSensitive ? 's' : 'is');
}

/** .NET regex onto JavaScript (the compatible subset). */
export function dotnetRegex(pattern: string, caseSensitive: boolean, global = false): RegExp {
  if (/\(\?<[A-Za-z]|\(\?[imsx]+\)|\\[AzZG]|\\p\{/.test(pattern)) throw new PsUnsupported('Named groups, inline options and \\A \\z \\G \\p{…} in .NET regular expressions are not simulated.');
  try {
    return new RegExp(pattern, `${caseSensitive ? '' : 'i'}${global ? 'g' : ''}`);
  } catch {
    throw new PsRuntimeError(`The regular expression pattern ${pattern} is not valid.`);
  }
}

export class PsUnsupported extends Error {}

/** Apply a binary comparison operator (name without the dash, lower-case). */
export function applyOperator(op: string, a: V, b: V): V {
  const cs = op.startsWith('c') && op !== 'contains' && op !== 'contains';
  const base = op.replace(/^[ci](?=eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|in|notin|replace|split)/, '');
  // Array on the left: comparison operators filter.
  if (Array.isArray(a) && ['eq', 'ne', 'gt', 'ge', 'lt', 'le', 'like', 'notlike', 'match', 'notmatch'].includes(base)) {
    return a.filter((x) => applyOperator(op, x, b) === true);
  }
  switch (base) {
    case 'eq':
      return equals(a, b, cs);
    case 'ne':
      return !equals(a, b, cs);
    case 'gt':
      return psCompare(a, b, cs) > 0;
    case 'ge':
      return psCompare(a, b, cs) >= 0;
    case 'lt':
      return psCompare(a, b, cs) < 0;
    case 'le':
      return psCompare(a, b, cs) <= 0;
    case 'like':
      return wildcardRegex(asText(b), cs).test(asText(a));
    case 'notlike':
      return !wildcardRegex(asText(b), cs).test(asText(a));
    case 'match':
      return dotnetRegex(asText(b), cs).test(asText(a));
    case 'notmatch':
      return !dotnetRegex(asText(b), cs).test(asText(a));
    case 'contains':
      return enumerate(a).some((x) => equals(x, b, cs));
    case 'notcontains':
      return !enumerate(a).some((x) => equals(x, b, cs));
    case 'in':
      return enumerate(b).some((x) => equals(x, a, cs));
    case 'notin':
      return !enumerate(b).some((x) => equals(x, a, cs));
    case 'replace': {
      const [pat, rep] = Array.isArray(b) ? [b[0] ?? '', b[1] ?? ''] : [b, ''];
      const re = dotnetRegex(asText(pat), cs, true);
      const r = asText(rep).replace(/\$\$/g, '\u0000').replace(/\$(\d)/g, '$$$1').replace(/\u0000/g, '$$$$');
      const apply = (x: V) => asText(x).replace(re, r);
      return Array.isArray(a) ? a.map(apply) : apply(a);
    }
    case 'split': {
      const re = dotnetRegex(asText(Array.isArray(b) ? (b[0] ?? '') : b), cs);
      const g = new RegExp(re.source, `${re.flags}g`);
      const parts = (x: V) => asText(x).split(g);
      return Array.isArray(a) ? a.flatMap(parts) : parts(a);
    }
    case 'join':
      return enumerate(a).map(asText).join(asText(b));
    default:
      throw new PsUnsupported(`The operator -${op} is not simulated.`);
  }
}

// ───────────────────────────── Expression parser ─────────────────────────────

type Tok =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string; expand: boolean }
  | { t: 'var'; v: string }
  | { t: 'op'; v: string }
  | { t: 'dash'; v: string }
  | { t: 'type'; v: string }
  | { t: 'word'; v: string }
  | { t: 'eof' };

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const prevIsValue = () => {
    const p = out[out.length - 1];
    return !!p && (p.t === 'num' || p.t === 'str' || p.t === 'var' || p.t === 'word' || (p.t === 'op' && (p.v === ')' || p.v === ']')));
  };
  while (i < src.length) {
    const c = src[i] ?? '';
    if (/\s/.test(c)) {
      i += 1;
      continue;
    }
    if (c === '$') {
      if (src[i + 1] === '(') throw new PsUnsupported('Subexpressions $( ) inside a script block are not simulated.');
      const m = /^\$(?:\{([^}]+)\}|((?:env:)?[A-Za-z_][\w]*|_))/.exec(src.slice(i));
      if (!m) throw new PsUnsupported(`Unexpected character ${c} in the script block.`);
      out.push({ t: 'var', v: (m[1] ?? m[2] ?? '').toLowerCase() });
      i += m[0].length;
      continue;
    }
    if (c === "'") {
      let s = '';
      i += 1;
      while (i < src.length) {
        if (src[i] === "'" && src[i + 1] === "'") {
          s += "'";
          i += 2;
          continue;
        }
        if (src[i] === "'") break;
        s += src[i];
        i += 1;
      }
      i += 1;
      out.push({ t: 'str', v: s, expand: false });
      continue;
    }
    if (c === '"') {
      let s = '';
      i += 1;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '`' && i + 1 < src.length) {
          const d = src[i + 1] ?? '';
          s += ({ n: '\n', t: '\t' } as Record<string, string>)[d] ?? d;
          i += 2;
          continue;
        }
        s += src[i];
        i += 1;
      }
      i += 1;
      out.push({ t: 'str', v: s, expand: true });
      continue;
    }
    if (/\d/.test(c) || (c === '.' && /\d/.test(src[i + 1] ?? '') && !prevIsValue())) {
      const m = /^(?:0x[0-9a-f]+|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(kb|mb|gb|tb|pb)?/i.exec(src.slice(i));
      const text = m?.[0] ?? c;
      out.push({ t: 'num', v: toNumber(text) ?? 0 });
      i += text.length;
      continue;
    }
    if (c === '[' && !prevIsValue()) {
      const close = src.indexOf(']', i);
      const name = close === -1 ? '' : src.slice(i + 1, close).trim();
      if (/^[A-Za-z.]+(\[\])?$/.test(name)) {
        out.push({ t: 'type', v: name.toLowerCase() });
        i = close + 1;
        continue;
      }
    }
    if (c === '-' && /[A-Za-z]/.test(src[i + 1] ?? '')) {
      const m = /^-([A-Za-z]+)/.exec(src.slice(i));
      out.push({ t: 'dash', v: (m?.[1] ?? '').toLowerCase() });
      i += m?.[0].length ?? 1;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '&&', '||', '++', '--', '+=', '-=', '::', '..'].includes(two)) {
      if (two === '::') throw new PsUnsupported('Static .NET members ([Type]::Member) are not simulated.');
      if (two === '..') {
        out.push({ t: 'op', v: '..' });
        i += 2;
        continue;
      }
      throw new PsUnsupported(`The operator ${two} is not PowerShell syntax here; use -eq, -ne, -and, -or.`);
    }
    if ('()[],.+-*/%!;'.includes(c)) {
      out.push({ t: 'op', v: c });
      i += 1;
      continue;
    }
    if (c === '=') throw new PsUnsupported('Assignments inside a script block are not simulated.');
    if (c === '>' || c === '<') throw new PsRuntimeError(c === '>' ? 'redirect' : "The '<' operator is reserved for future use.");
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][\w-]*/.exec(src.slice(i));
      out.push({ t: 'word', v: m?.[0] ?? c });
      i += m?.[0].length ?? 1;
      continue;
    }
    throw new PsUnsupported(`Unexpected character ${c} in the script block.`);
  }
  out.push({ t: 'eof' });
  return out;
}

type X =
  | { x: 'lit'; v: V }
  | { x: 'str'; v: string }
  | { x: 'var'; name: string }
  | { x: 'member'; of: X; name: string }
  | { x: 'method'; of: X; name: string; args: X[] }
  | { x: 'index'; of: X; index: X }
  | { x: 'cast'; type: string; of: X }
  | { x: 'bin'; op: string; a: X; b: X }
  | { x: 'unary'; op: string; a: X }
  | { x: 'array'; items: X[] }
  | { x: 'range'; a: X; b: X };

class Parser {
  private p = 0;
  constructor(private readonly ts: Tok[]) {}
  private peek(o = 0): Tok {
    return this.ts[this.p + o] ?? { t: 'eof' };
  }
  private isOp(v: string): boolean {
    const t = this.peek();
    return t.t === 'op' && t.v === v;
  }
  private isDash(...names: string[]): string | null {
    const t = this.peek();
    return t.t === 'dash' && names.includes(t.v) ? t.v : null;
  }
  atEnd(): boolean {
    return this.peek().t === 'eof';
  }
  statements(): X[] {
    const out: X[] = [];
    while (!this.atEnd()) {
      if (this.isOp(';')) {
        this.p += 1;
        continue;
      }
      const first = this.expr();
      if (this.isOp(',')) {
        // A comma list at the statement level is an array (`1, 2, 3`).
        const items = [first];
        while (this.isOp(',')) {
          this.p += 1;
          items.push(this.expr());
        }
        out.push({ x: 'array', items });
      } else out.push(first);
      if (!this.atEnd() && !this.isOp(';')) throw new PsUnsupported('Unexpected token in the script block.');
    }
    return out;
  }
  expr(): X {
    return this.logical();
  }
  private logical(): X {
    let a = this.comparison();
    for (;;) {
      const d = this.isDash('and', 'or', 'xor');
      if (!d) break;
      this.p += 1;
      a = { x: 'bin', op: d, a, b: this.comparison() };
    }
    return a;
  }
  private comparison(): X {
    let a = this.additive();
    const ops = ['eq', 'ne', 'gt', 'ge', 'lt', 'le', 'like', 'notlike', 'match', 'notmatch', 'contains', 'notcontains', 'in', 'notin', 'replace', 'split', 'join', 'is', 'isnot', 'as'];
    const all = [...ops, ...ops.map((o) => `c${o}`), ...ops.map((o) => `i${o}`)];
    for (;;) {
      const d = this.isDash(...all);
      if (!d) break;
      this.p += 1;
      if (d === 'is' || d === 'isnot' || d === 'as') throw new PsUnsupported(`The operator -${d} is not simulated.`);
      a = { x: 'bin', op: d, a, b: this.arrayLiteral() };
    }
    return a;
  }
  /** Right operand of -replace / -split may be a comma list. */
  private arrayLiteral(): X {
    const first = this.additive();
    if (!this.isOp(',')) return first;
    const items = [first];
    while (this.isOp(',')) {
      this.p += 1;
      items.push(this.additive());
    }
    return { x: 'array', items };
  }
  private additive(): X {
    let a = this.multiplicative();
    while (this.isOp('+') || this.isOp('-')) {
      const op = (this.peek() as { v: string }).v;
      this.p += 1;
      a = { x: 'bin', op, a, b: this.multiplicative() };
    }
    return a;
  }
  private multiplicative(): X {
    let a = this.rangeExpr();
    while (this.isOp('*') || this.isOp('/') || this.isOp('%')) {
      const op = (this.peek() as { v: string }).v;
      this.p += 1;
      a = { x: 'bin', op, a, b: this.rangeExpr() };
    }
    return a;
  }
  private rangeExpr(): X {
    const a = this.unary();
    if (this.isOp('..')) {
      this.p += 1;
      return { x: 'range', a, b: this.unary() };
    }
    return a;
  }
  private unary(): X {
    if (this.isOp('!') || this.isDash('not')) {
      this.p += 1;
      return { x: 'unary', op: 'not', a: this.unary() };
    }
    if (this.isOp('-')) {
      this.p += 1;
      return { x: 'unary', op: 'neg', a: this.unary() };
    }
    const sp = this.isDash('split', 'join');
    if (sp) {
      this.p += 1;
      return { x: 'unary', op: sp, a: this.unary() };
    }
    const t = this.peek();
    if (t.t === 'type') {
      this.p += 1;
      return { x: 'cast', type: t.v, of: this.unary() };
    }
    return this.postfix();
  }
  private postfix(): X {
    let a = this.primary();
    for (;;) {
      if (this.isOp('.')) {
        this.p += 1;
        const name = this.peek();
        if (name.t !== 'word') throw new PsUnsupported('Unexpected token after "." in the script block.');
        this.p += 1;
        if (this.isOp('(')) {
          this.p += 1;
          const args: X[] = [];
          while (!this.isOp(')')) {
            args.push(this.additive());
            if (this.isOp(',')) this.p += 1;
            else if (!this.isOp(')')) throw new PsUnsupported('Unexpected token in a method call.');
          }
          this.p += 1;
          a = { x: 'method', of: a, name: name.v.toLowerCase(), args };
        } else a = { x: 'member', of: a, name: name.v };
        continue;
      }
      if (this.isOp('[')) {
        this.p += 1;
        let index = this.expr();
        if (this.isOp(',')) {
          const items = [index];
          while (this.isOp(',')) {
            this.p += 1;
            items.push(this.expr());
          }
          index = { x: 'array', items };
        }
        if (!this.isOp(']')) throw new PsUnsupported('Unclosed [ in the script block.');
        this.p += 1;
        a = { x: 'index', of: a, index };
        continue;
      }
      break;
    }
    return a;
  }
  private primary(): X {
    const t = this.peek();
    this.p += 1;
    if (t.t === 'num') return { x: 'lit', v: t.v };
    if (t.t === 'str') return t.expand ? { x: 'str', v: t.v } : { x: 'lit', v: t.v };
    if (t.t === 'var') return { x: 'var', name: t.v };
    if (t.t === 'op' && t.v === '(') {
      const inner = this.expr();
      if (this.isOp(',')) {
        const items = [inner];
        while (this.isOp(',')) {
          this.p += 1;
          items.push(this.expr());
        }
        if (!this.isOp(')')) throw new PsUnsupported('Unclosed ( in the script block.');
        this.p += 1;
        return { x: 'array', items };
      }
      if (!this.isOp(')')) throw new PsUnsupported('Unclosed ( in the script block.');
      this.p += 1;
      return inner;
    }
    if (t.t === 'word') return { x: 'lit', v: t.v };
    this.p -= 1;
    throw new PsUnsupported('This script block uses syntax that is not simulated.');
  }
}

/** Parse a script block body into statements. */
export function parseBlock(src: string): X[] {
  return new Parser(lex(src)).statements();
}

export type { X as PsExpr };

/** .NET alias and size properties the shared object models store under another name. */
const ALIAS_PROPERTIES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'System.Diagnostics.Process': { name: 'ProcessName', workingset: 'WS', workingset64: 'WS', pagedmemorysize64: 'PM', nonpagedsystemmemorysize64: 'NPM', processid: 'Id' },
  'System.ServiceProcess.ServiceController': { servicename: 'Name' },
};

function member(v: V, name: string): V {
  const lower = name.toLowerCase();
  if (isDate(v)) return dateMember(String((v as Rich).props['Iso'] ?? ''), lower);
  if (Array.isArray(v)) {
    if (lower === 'count' || lower === 'length') return v.length;
    // Member enumeration: $array.Prop.
    return v.map((x) => member(x, name)).filter((x) => x !== null);
  }
  if (typeof v === 'string') {
    if (lower === 'length') return v.length;
    return null;
  }
  if (isRich(v)) {
    const key = v.order.find((k) => k.toLowerCase() === lower) ?? Object.keys(v.props).find((k) => k.toLowerCase() === lower);
    if (key !== undefined) return v.props[key] ?? null;
    const alias = ALIAS_PROPERTIES[v.typeName]?.[lower];
    if (alias !== undefined && alias in v.props) return v.props[alias] ?? null;
    if (lower === 'count') return 1;
    return null;
  }
  if (lower === 'count') return v === null ? 0 : 1;
  return null;
}

function cast(type: string, v: V): V {
  const base = type.replace(/^system\./, '');
  if (base.endsWith('[]')) return enumerate(v).map((x) => cast(base.slice(0, -2), x));
  switch (base) {
    case 'int':
    case 'int32':
    case 'long':
    case 'int64': {
      const n = toNumber(Array.isArray(v) ? null : v);
      if (n === null) throw new PsRuntimeError(`Cannot convert value "${asText(v)}" to type "System.${base.startsWith('l') || base === 'int64' ? 'Int64' : 'Int32'}". Error: "The input string '${asText(v)}' was not in a correct format."`);
      // .NET rounds half to even.
      const r = Math.round(n);
      return Math.abs(n % 1) === 0.5 ? (r % 2 === 0 ? r : r - 1) : r;
    }
    case 'double':
    case 'decimal':
    case 'float':
    case 'single': {
      const n = toNumber(Array.isArray(v) ? null : v);
      if (n === null) throw new PsRuntimeError(`Cannot convert value "${asText(v)}" to type "System.Double". Error: "The input string '${asText(v)}' was not in a correct format."`);
      return n;
    }
    case 'string':
      return asText(v);
    case 'bool':
    case 'boolean':
      return v === null ? false : typeof v === 'string' ? v !== '' : typeof v === 'number' ? v !== 0 : Array.isArray(v) ? v.length > 0 : true;
    case 'array':
    case 'object[]':
      return enumerate(v);
    default:
      throw new PsUnsupported(`The cast [${type}] is not simulated.`);
  }
}

function method(v: V, name: string, args: V[]): V {
  if (isDate(v)) return dateMethod(String((v as Rich).props['Iso'] ?? ''), name, args);
  if (Array.isArray(v) && !['count', 'contains'].includes(name)) return v.map((x) => method(x, name, args));
  const s = asText(v);
  const a0 = args[0] === undefined ? undefined : asText(args[0]);
  switch (name) {
    case 'toupper':
    case 'toupperinvariant':
      return s.toUpperCase();
    case 'tolower':
    case 'tolowerinvariant':
      return s.toLowerCase();
    case 'trim':
      return a0 === undefined ? s.trim() : s.replace(new RegExp(`^[${escapeClass(a0)}]+|[${escapeClass(a0)}]+$`, 'g'), '');
    case 'trimstart':
      return a0 === undefined ? s.trimStart() : s.replace(new RegExp(`^[${escapeClass(a0)}]+`), '');
    case 'trimend':
      return a0 === undefined ? s.trimEnd() : s.replace(new RegExp(`[${escapeClass(a0)}]+$`), '');
    case 'split':
      return a0 === undefined ? s.split(/\s/) : s.split(new RegExp(`[${escapeClass(a0)}]`));
    case 'substring': {
      const start = toNumber(args[0] ?? 0) ?? 0;
      const len = args[1] === undefined ? undefined : (toNumber(args[1]) ?? 0);
      if (start > s.length) throw new PsRuntimeError(`Exception calling "Substring" with "${args.length}" argument(s): "startIndex cannot be larger than length of string. (Parameter 'startIndex')"`);
      if (len !== undefined && start + len > s.length) throw new PsRuntimeError(`Exception calling "Substring" with "${args.length}" argument(s): "Index and length must refer to a location within the string. (Parameter 'length')"`);
      return len === undefined ? s.slice(start) : s.slice(start, start + len);
    }
    case 'replace':
      return s.split(a0 ?? '').join(args[1] === undefined ? '' : asText(args[1]));
    case 'contains':
      if (Array.isArray(v)) return v.some((x) => asText(x) === a0);
      return s.includes(a0 ?? '');
    case 'startswith':
      return s.startsWith(a0 ?? '');
    case 'endswith':
      return s.endsWith(a0 ?? '');
    case 'indexof':
      return s.indexOf(a0 ?? '');
    case 'tostring':
      return s;
    case 'padleft':
      return s.padStart(toNumber(args[0] ?? 0) ?? 0, args[1] === undefined ? ' ' : asText(args[1]));
    case 'padright':
      return s.padEnd(toNumber(args[0] ?? 0) ?? 0, args[1] === undefined ? ' ' : asText(args[1]));
    default:
      throw new PsUnsupported(`The method .${name}() is not simulated.`);
  }
}

function escapeClass(s: string): string {
  return s.replace(/[\\\]^-]/g, '\\$&');
}

/** Expand "…" strings: `$_` / `$PSItem` / `$true` and simple variables; `.Name` after `$_` stays literal. */
function expandString(s: string, ctx: EvalContext): string {
  return s.replace(/\$(?:\{([^}]+)\}|((?:env:)?[A-Za-z_]\w*))/gi, (m, braced: string | undefined, plain: string | undefined) => {
    const n = (braced ?? plain ?? '').toLowerCase();
    if (n === '_' || n === 'psitem') return asText(ctx.item);
    if (n === 'true' || n === 'false') return n === 'true' ? 'True' : 'False';
    if (n === 'null') return '';
    const held = ctx.value?.(n);
    if (held !== undefined) return stringForm(held);
    return ctx.getVar(n) ?? (m.startsWith('$') ? '' : m);
  });
}

/** The string a value becomes inside "…" or as a command argument (FileInfo: its full path). */
export function stringForm(v: V): string {
  if (isRich(v) && !isDate(v)) {
    const full = Object.keys(v.props).find((k) => k.toLowerCase() === 'fullname');
    if (full !== undefined) return asText(v.props[full] ?? null);
  }
  if (Array.isArray(v)) return v.map(stringForm).join(' ');
  return asText(v);
}

export interface EvalContext {
  readonly item: V;
  /** Other variables ($env:…, user variables) as text. */
  readonly getVar: (name: string) => string | undefined;
  /** Variables holding values (loop variables, evaluated sub-expressions), looked up first. Names are lower-case. */
  readonly value?: (name: string) => V | undefined;
}

export function evaluate(x: X, ctx: EvalContext): V {
  switch (x.x) {
    case 'lit':
      return x.v;
    case 'str':
      return expandString(x.v, ctx);
    case 'var': {
      if (x.name === '_' || x.name === 'psitem') return ctx.item;
      if (x.name === 'true') return true;
      if (x.name === 'false') return false;
      if (x.name === 'null') return null;
      const held = ctx.value?.(x.name);
      if (held !== undefined) return held;
      const text = ctx.getVar(x.name);
      if (text === undefined) return null;
      // Numbers stored as text come back as numbers ($n = 5; $n + 1).
      return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : text;
    }
    case 'member':
      return member(evaluate(x.of, ctx), x.name);
    case 'method':
      return method(evaluate(x.of, ctx), x.name, x.args.map((a) => evaluate(a, ctx)));
    case 'index': {
      const of = evaluate(x.of, ctx);
      const idx = evaluate(x.index, ctx);
      const list = typeof of === 'string' ? [...of] : enumerate(of);
      const pick = (i: V) => {
        const n = toNumber(i) ?? 0;
        return list[n < 0 ? list.length + n : n] ?? null;
      };
      return Array.isArray(idx) ? idx.map(pick) : pick(idx);
    }
    case 'cast':
      return cast(x.type, evaluate(x.of, ctx));
    case 'array':
      return x.items.map((i) => evaluate(i, ctx));
    case 'range': {
      const a = toNumber(evaluate(x.a, ctx)) ?? 0;
      const b = toNumber(evaluate(x.b, ctx)) ?? 0;
      const out: number[] = [];
      for (let k = a; a <= b ? k <= b : k >= b; k += a <= b ? 1 : -1) if (out.length < 10_000) out.push(k);
      return out;
    }
    case 'unary': {
      const a = evaluate(x.a, ctx);
      if (x.op === 'not') return !truthy(a);
      if (x.op === 'neg') return -(toNumber(Array.isArray(a) ? null : a) ?? 0);
      if (x.op === 'split') return asText(a).trim().split(/\s+/).filter((p) => p !== '');
      return enumerate(a).map(asText).join('');
    }
    case 'bin': {
      if (x.op === 'and') return truthy(evaluate(x.a, ctx)) && truthy(evaluate(x.b, ctx));
      if (x.op === 'or') return truthy(evaluate(x.a, ctx)) || truthy(evaluate(x.b, ctx));
      if (x.op === 'xor') return truthy(evaluate(x.a, ctx)) !== truthy(evaluate(x.b, ctx));
      const a = evaluate(x.a, ctx);
      const b = evaluate(x.b, ctx);
      if (['+', '-', '*', '/', '%'].includes(x.op)) return arith(x.op, a, b);
      return applyOperator(x.op, a, b);
    }
  }
}

function arith(op: string, a: V, b: V): V {
  if (op === '+' && typeof a === 'string') return a + asText(b);
  if (op === '+' && Array.isArray(a)) return [...a, ...enumerate(b)];
  if (op === '*' && typeof a === 'string') return a.repeat(Math.max(0, toNumber(b) ?? 0));
  const na = toNumber(Array.isArray(a) ? null : a);
  const nb = toNumber(Array.isArray(b) ? null : b);
  if (na === null || nb === null) throw new PsRuntimeError(`Cannot convert value "${asText(na === null ? a : b)}" to type "System.Int32". Error: "The input string '${asText(na === null ? a : b)}' was not in a correct format."`);
  switch (op) {
    case '+':
      return na + nb;
    case '-':
      return na - nb;
    case '*':
      return na * nb;
    case '/':
      if (nb === 0) throw new PsRuntimeError('Attempted to divide by zero.');
      return na / nb;
    default:
      return na % nb;
  }
}

export function truthy(v: V): boolean {
  if (v === null) return false;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') return v !== '';
  if (Array.isArray(v)) return v.length === 1 ? truthy(v[0] ?? null) : v.length > 0;
  return true;
}

/** Evaluate a script block's statements; every statement's value is output (enumerated). */
export function runBlock(stmts: readonly X[], ctx: EvalContext): V[] {
  const out: V[] = [];
  for (const s of stmts) out.push(...enumerate(evaluate(s, ctx)));
  return out;
}

/** Property value by name (case-insensitive) or null. */
export function propOf(v: V, name: string): V {
  return member(v, name);
}
