/** Value semantics, SQLite-flavoured: NULL < numbers < text when sorting; three-valued logic for tests. */
import type { Truth, Value } from './types.ts';

/** Numeric value of a text the way SQLite reads a leading number ('12abc' → 12, 'abc' → 0). */
export function toNumber(v: Value): number | null {
  if (v === null) return null;
  if (typeof v === 'number') return v;
  const m = /^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?/.exec(v);
  return m ? Number(m[0]) : 0;
}

/** Truth value of a value used as a condition. */
export function truth(v: Value): Truth {
  if (v === null) return null;
  const n = toNumber(v);
  return n !== null && n !== 0 ? 1 : 0;
}

export function fromBool(b: boolean): Truth {
  return b ? 1 : 0;
}

function typeRank(v: Value): number {
  if (v === null) return 0;
  return typeof v === 'number' ? 1 : 2;
}

/** Total order used by ORDER BY, MIN/MAX, DISTINCT and grouping: NULL first, then numbers, then text. */
export function compareValues(a: Value, b: Value): number {
  const ra = typeRank(a);
  const rb = typeRank(b);
  if (ra !== rb) return ra - rb;
  if (a === null || b === null) return 0;
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0;
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

const NUMERIC_TEXT = /^\s*-?\d+(\.\d+)?\s*$/;

/** SQL comparison: NULL on either side gives NULL (unknown). */
export function compareSql(op: string, a: Value, b: Value): Truth {
  if (a === null || b === null) return null;
  // Simplified column affinity: a number compared with numeric text compares as numbers ('7' = 7).
  if (typeof a === 'number' && typeof b === 'string' && NUMERIC_TEXT.test(b)) b = Number(b);
  else if (typeof b === 'number' && typeof a === 'string' && NUMERIC_TEXT.test(a)) a = Number(a);
  const c = compareValues(a, b);
  switch (op) {
    case '=':
      return fromBool(c === 0);
    case '<>':
      return fromBool(c !== 0);
    case '<':
      return fromBool(c < 0);
    case '<=':
      return fromBool(c <= 0);
    case '>':
      return fromBool(c > 0);
    case '>=':
      return fromBool(c >= 0);
    default:
      return null;
  }
}

export function and3(a: Truth, b: Truth): Truth {
  if (a === 0 || b === 0) return 0;
  if (a === null || b === null) return null;
  return 1;
}

export function or3(a: Truth, b: Truth): Truth {
  if (a === 1 || b === 1) return 1;
  if (a === null || b === null) return null;
  return 0;
}

export function not3(a: Truth): Truth {
  return a === null ? null : a === 1 ? 0 : 1;
}

/** LIKE with % and _, case-insensitive for ASCII letters (SQLite's default). Iterative, no RegExp. */
export function likeMatch(text: string, pattern: string): boolean {
  const s = text.toLowerCase();
  const p = pattern.toLowerCase();
  let si = 0;
  let pi = 0;
  let starP = -1;
  let starS = 0;
  while (si < s.length) {
    const pc = p[pi];
    if (pc !== undefined && pc !== '%' && (pc === '_' || pc === s[si])) {
      si++;
      pi++;
    } else if (pc === '%') {
      starP = pi++;
      starS = si;
    } else if (starP >= 0) {
      pi = starP + 1;
      si = ++starS;
    } else return false;
  }
  while (p[pi] === '%') pi++;
  return pi === p.length;
}

/** Text form of a value as the result grid shows it. */
export function formatValue(v: Value): string {
  if (v === null) return 'NULL';
  if (typeof v === 'number') {
    if (Number.isInteger(v)) return String(v);
    return String(Number(v.toPrecision(12)));
  }
  return v;
}

/** SQL literal form of a value (for labels such as `status = 'open'`). */
export function literal(v: Value): string {
  if (v === null) return 'NULL';
  if (typeof v === 'number') return formatValue(v);
  return `'${v.replace(/'/g, "''")}'`;
}

/** Stable key of a list of values, NULL-aware (for DISTINCT and GROUP BY). */
export function rowKey(values: readonly Value[]): string {
  return values.map((v) => (v === null ? 'N' : typeof v === 'number' ? `n${String(v)}` : `s${v}`)).join('\u0001');
}

export function valuesEqual(a: Value, b: Value): boolean {
  if (a === null || b === null) return a === b;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  return a === b;
}
