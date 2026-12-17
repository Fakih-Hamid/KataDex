/**
 * Bounded pattern compiler shared by grep, Select-String and findstr.
 *
 * Supported subset: literal characters, `^` (start), `$` (end), `.` (any char), bracket expressions
 * `[abc]` `[^abc]` `[a-z]`, `*` (zero or more of the previous atom) and backslash-escaped metacharacters.
 * Anything else is reported as unsupported rather than silently approximated.
 */
export type PatternDialect = 'bre' | 'dotnet' | 'findstr' | 'literal';

export type CompiledPattern =
  | { readonly ok: true; readonly regex: RegExp }
  | { readonly ok: false; readonly reason: string };

const MAX_PATTERN_LENGTH = 200;

function escapeLiteral(ch: string): string {
  return /[\\^$.*+?()[\]{}|/-]/.test(ch) ? `\\${ch}` : ch;
}

function compileBracket(pattern: string, start: number): { body: string; end: number } | { error: string } {
  // pattern[start] === '['
  let i = start + 1;
  let negate = false;
  if (pattern[i] === '^') {
    negate = true;
    i += 1;
  }
  const items: string[] = [];
  let firstItem = true;
  while (i < pattern.length) {
    const c = pattern[i] ?? '';
    if (c === ']' && !firstItem) {
      const body = `[${negate ? '^' : ''}${items.join('')}]`;
      return { body, end: i + 1 };
    }
    firstItem = false;
    const next = pattern[i + 1];
    const after = pattern[i + 2];
    if (next === '-' && after !== undefined && after !== ']') {
      items.push(`${escapeLiteral(c)}-${escapeLiteral(after)}`);
      i += 3;
      continue;
    }
    items.push(escapeLiteral(c));
    i += 1;
  }
  return { error: 'Unterminated bracket expression [ ... ].' };
}

export function compilePattern(pattern: string, dialect: PatternDialect, ignoreCase: boolean): CompiledPattern {
  if (pattern.length > MAX_PATTERN_LENGTH) {
    return { ok: false, reason: `Patterns longer than ${MAX_PATTERN_LENGTH} characters are not simulated.` };
  }
  const flags = ignoreCase ? 'i' : '';
  if (dialect === 'literal') {
    return { ok: true, regex: new RegExp([...pattern].map(escapeLiteral).join(''), flags) };
  }
  if (dialect === 'findstr') {
    if (/[.*^$[\\]/.test(pattern)) {
      return {
        ok: false,
        reason:
          'findstr regular expressions (. * ^ $ [ ] \\) are not simulated; only literal strings are covered. ' +
          'Use /C:"text" for a literal string in a real console.',
      };
    }
    return { ok: true, regex: new RegExp([...pattern].map(escapeLiteral).join(''), flags) };
  }
  let out = '';
  let i = 0;
  let lastAtom = false;
  while (i < pattern.length) {
    const c = pattern[i] ?? '';
    if (c === '\\') {
      const next = pattern[i + 1];
      if (next === undefined) return { ok: false, reason: 'A trailing backslash is not a valid pattern.' };
      if (dialect === 'bre' && '(){}|+?'.includes(next)) {
        return { ok: false, reason: `The regex operator \\${next} is not simulated. Supported: literals ^ $ . [ ] *` };
      }
      if (dialect === 'dotnet' && /[A-Za-z0-9]/.test(next)) {
        return { ok: false, reason: `The regex escape \\${next} is not simulated. Supported: literals ^ $ . [ ] *` };
      }
      out += escapeLiteral(next);
      lastAtom = true;
      i += 2;
      continue;
    }
    if (c === '^' && i === 0) {
      out += '^';
      lastAtom = false;
      i += 1;
      continue;
    }
    if (c === '$' && i === pattern.length - 1) {
      out += '$';
      lastAtom = false;
      i += 1;
      continue;
    }
    if (c === '.') {
      out += '.';
      lastAtom = true;
      i += 1;
      continue;
    }
    if (c === '[') {
      const bracket = compileBracket(pattern, i);
      if ('error' in bracket) return { ok: false, reason: bracket.error };
      out += bracket.body;
      lastAtom = true;
      i = bracket.end;
      continue;
    }
    if (c === '*') {
      if (!lastAtom) {
        // BRE: a leading `*` is literal. .NET: quantifier without an atom is an error.
        if (dialect === 'dotnet') return { ok: false, reason: 'Quantifier * follows nothing.' };
        out += '\\*';
        lastAtom = true;
        i += 1;
        continue;
      }
      out += '*';
      lastAtom = false;
      i += 1;
      continue;
    }
    if (dialect === 'dotnet' && '+?(){}|'.includes(c)) {
      return { ok: false, reason: `The regex operator ${c} is not simulated. Supported: literals ^ $ . [ ] *` };
    }
    out += escapeLiteral(c);
    lastAtom = true;
    i += 1;
  }
  return { ok: true, regex: new RegExp(out, flags) };
}

/** Count non-overlapping occurrences of a compiled pattern in one line (bounded). */
export function countOccurrences(regex: RegExp, line: string): number {
  const global = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
  let count = 0;
  let m: RegExpExecArray | null;
  let guard = 0;
  while ((m = global.exec(line)) !== null && guard < 10_000) {
    count += 1;
    guard += 1;
    if (m[0] === '') global.lastIndex += 1;
  }
  return count;
}
