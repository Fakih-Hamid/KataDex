/** Tokenizer for the lab's SQL subset. Keywords and identifiers are case-insensitive. */
import { SqlError } from './errors.ts';

export type TokenType = 'kw' | 'id' | 'num' | 'str' | 'op' | 'semi' | 'eof';

export interface Token {
  readonly type: TokenType;
  /** Upper-case for keywords, the original text for identifiers, the decoded value for strings. */
  readonly value: string;
  /** Original source text of the token. */
  readonly raw: string;
  readonly start: number;
  readonly end: number;
  /** Identifier written between double quotes. */
  readonly quoted?: boolean;
}

export const KEYWORDS = new Set([
  'SELECT', 'DISTINCT', 'ALL', 'FROM', 'WHERE', 'GROUP', 'BY', 'HAVING', 'ORDER', 'ASC', 'DESC', 'LIMIT', 'OFFSET',
  'AS', 'JOIN', 'INNER', 'LEFT', 'OUTER', 'CROSS', 'ON', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'BETWEEN', 'LIKE',
  'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'EXISTS', 'WITH', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE',
  'BEGIN', 'COMMIT', 'ROLLBACK', 'TRANSACTION',
  // Recognised only to say "not in this lab".
  'RIGHT', 'FULL', 'UNION', 'INTERSECT', 'EXCEPT', 'CREATE', 'DROP', 'ALTER', 'TABLE', 'PRAGMA', 'RECURSIVE', 'OVER',
  'NATURAL', 'USING', 'REPLACE', 'TRUNCATE', 'GLOB', 'ESCAPE', 'SAVEPOINT', 'RELEASE', 'ATTACH', 'VACUUM', 'INDEX',
]);

const OPS = ['<>', '!=', '<=', '>=', '==', '||', '=', '<', '>', '+', '-', '*', '/', '%', '(', ')', ',', '.'];

function isIdStart(c: string): boolean {
  return /[A-Za-z_]/.test(c);
}
function isIdPart(c: string): boolean {
  return /[A-Za-z0-9_$]/.test(c);
}

export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i] ?? '';
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '-' && src[i + 1] === '-') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const close = src.indexOf('*/', i + 2);
      i = close < 0 ? n : close + 2;
      continue;
    }
    const start = i;
    if (c === "'") {
      let value = '';
      i++;
      for (;;) {
        if (i >= n) throw new SqlError('token', `unrecognized token: "${src.slice(start, Math.min(n, start + 20))}"`, 'A text value needs a closing single quote.');
        const ch = src[i] ?? '';
        if (ch === "'") {
          if (src[i + 1] === "'") {
            value += "'";
            i += 2;
            continue;
          }
          i++;
          break;
        }
        value += ch;
        i++;
      }
      out.push({ type: 'str', value, raw: src.slice(start, i), start, end: i });
      continue;
    }
    if (c === '"' || c === '`' || c === '[') {
      const close = c === '[' ? ']' : c;
      const endAt = src.indexOf(close, i + 1);
      if (endAt < 0) throw new SqlError('token', `unrecognized token: "${src.slice(start, Math.min(n, start + 20))}"`, 'A quoted name needs its closing quote.');
      const value = src.slice(i + 1, endAt);
      i = endAt + 1;
      out.push({ type: 'id', value, raw: src.slice(start, i), start, end: i, quoted: true });
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      while (i < n && /[0-9]/.test(src[i] ?? '')) i++;
      if (src[i] === '.') {
        i++;
        while (i < n && /[0-9]/.test(src[i] ?? '')) i++;
      }
      if (/[eE]/.test(src[i] ?? '') && /[-+0-9]/.test(src[i + 1] ?? '')) {
        i += 2;
        while (i < n && /[0-9]/.test(src[i] ?? '')) i++;
      }
      if (i < n && isIdStart(src[i] ?? '')) {
        while (i < n && isIdPart(src[i] ?? '')) i++;
        throw new SqlError('token', `unrecognized token: "${src.slice(start, i)}"`, null);
      }
      const raw = src.slice(start, i);
      out.push({ type: 'num', value: raw, raw, start, end: i });
      continue;
    }
    if (isIdStart(c)) {
      while (i < n && isIdPart(src[i] ?? '')) i++;
      const raw = src.slice(start, i);
      const up = raw.toUpperCase();
      if (KEYWORDS.has(up)) out.push({ type: 'kw', value: up, raw, start, end: i });
      else out.push({ type: 'id', value: raw, raw, start, end: i });
      continue;
    }
    if (c === ';') {
      out.push({ type: 'semi', value: ';', raw: ';', start, end: i + 1 });
      i++;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (op !== undefined) {
      out.push({ type: 'op', value: op === '==' ? '=' : op === '!=' ? '<>' : op, raw: op, start, end: i + op.length });
      i += op.length;
      continue;
    }
    throw new SqlError('token', `unrecognized token: "${c}"`, null);
  }
  out.push({ type: 'eof', value: '', raw: '', start: n, end: n });
  return out;
}
