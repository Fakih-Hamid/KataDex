/**
 * Text normalisation for the intent index.
 *
 * Two forms exist side by side:
 * - `normalizeText` — accent-insensitive, lowercase, used for natural-language intents.
 * - `syntaxForm` — preserves case and punctuation so `cd ..`, `ls -1`, `Get-Location` and
 *   `Option + Shift + ←` are matched literally (whitespace around `+` is collapsed so that
 *   `Ctrl+Shift+Left` and `Ctrl + Shift + Left` are the same chord).
 *
 * Pure functions, no state.
 */

const APOSTROPHES = /[‘’‚‛′´`]/g;
const DOUBLE_QUOTES = /[“”„‟«»″]/g;
const COMBINING_MARKS = /[̀-ͯ]/g;
const WHITESPACE = /\s+/g;

/** Map typographic apostrophes and quotes to their ASCII counterparts. */
export function asciiQuotes(s: string): string {
  return s.replace(APOSTROPHES, "'").replace(DOUBLE_QUOTES, '"');
}

/** NFD, strip diacritics, lowercase, ASCII quotes, collapse whitespace. */
export function normalizeText(s: string): string {
  return asciiQuotes(s)
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .toLowerCase()
    .replace(WHITESPACE, ' ')
    .trim();
}

/** Literal syntax form: case and punctuation kept, whitespace collapsed, chords compacted. */
export function syntaxForm(s: string): string {
  return asciiQuotes(s)
    .normalize('NFC')
    .replace(WHITESPACE, ' ')
    .replace(/\s*\+\s*/g, '+')
    .trim();
}

/**
 * Does a token look like a literal piece of syntax (option, switch, `..`, chord, cmdlet,
 * arrow symbol)? Such tokens are kept whole by the tokenizer.
 */
export function isSyntaxToken(token: string): boolean {
  return (
    token === '..' ||
    token === '.' ||
    /^-{1,2}[a-z0-9]/i.test(token) ||
    /^\/[a-z0-9]/i.test(token) ||
    (token.includes('+') && token.length > 1) ||
    /^[A-Z][a-z]+-[A-Z]/.test(token) ||
    /[←→↑↓⌘⌥⇧⌃]/.test(token)
  );
}

/**
 * Tokenize natural language or syntax. Syntax-looking tokens (`..`, `-1`, `/N`,
 * `Ctrl+Shift+Left`, `Get-Location`) are kept intact; words are split on apostrophes,
 * hyphens and punctuation (`d'avant` → `d`, `avant`; `suis-je` → `suis`, `je`).
 */
export function tokenize(s: string): string[] {
  const out: string[] = [];
  for (const raw of asciiQuotes(s).replace(/\s*\+\s*/g, '+').split(/\s+/)) {
    if (raw.length === 0) continue;
    if (raw.startsWith('__') || isSyntaxToken(raw)) {
      // `__x` are canonical pseudo-tokens produced by the synonym folder; keep them whole.
      out.push(raw);
      continue;
    }
    for (const part of raw.split(/[^\p{L}\p{N}]+/u)) {
      if (part.length > 0) out.push(part);
    }
  }
  return out;
}

/**
 * Optimal string alignment distance (Damerau-Levenshtein with adjacent transpositions).
 * Small strings only; O(n·m).
 */
export function damerauLevenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const n = a.length;
  const m = b.length;
  if (n === 0) return m;
  if (m === 0) return n;
  const rows: number[][] = [];
  for (let i = 0; i <= n; i++) {
    const row = new Array<number>(m + 1).fill(0);
    row[0] = i;
    rows.push(row);
  }
  const first = rows[0]!;
  for (let j = 0; j <= m; j++) first[j] = j;
  for (let i = 1; i <= n; i++) {
    const row = rows[i]!;
    const prev = rows[i - 1]!;
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, rows[i - 2]![j - 2]! + 1);
      }
      row[j] = v;
    }
  }
  return rows[n]![m]!;
}

/** Edit-distance allowance by token length: 0 below 4 chars, 1 from 4, 2 from 8. */
export function fuzzyAllowance(length: number): number {
  if (length >= 8) return 2;
  if (length >= 4) return 1;
  return 0;
}

/** True when `candidate` is within the fuzzy allowance of `token`. */
export function fuzzyEquals(token: string, candidate: string): boolean {
  const allowance = fuzzyAllowance(token.length);
  if (allowance === 0) return token === candidate;
  if (Math.abs(token.length - candidate.length) > allowance) return false;
  return damerauLevenshtein(token, candidate) <= allowance;
}
