/**
 * Tokenizer for the teaching subset: indentation-aware (INDENT / DEDENT / NEWLINE), implicit line
 * joining inside brackets, comments, numbers, (f-)strings. A lexical error does not throw here: it
 * becomes an `error` token so the parser reports earlier syntax errors first, like CPython.
 */
import { LabStop, PyError } from './errors';

export type TokKind = 'name' | 'int' | 'float' | 'str' | 'op' | 'newline' | 'indent' | 'dedent' | 'eof' | 'error';

export interface Token {
  kind: TokKind;
  value: string;
  line: number;
  col: number;
  int?: bigint;
  float?: number;
  /** f-string: raw body between the quotes. */
  fbody?: string;
  raw?: boolean;
  error?: PyError | LabStop;
}

const OPS3 = ['**=', '//=', '>>=', '<<=', '...'];
const OPS2 = ['**', '//', '==', '!=', '<=', '>=', '->', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', ':=', '<<', '>>', '@='];
const OPS1 = '+-*/%()[]{},:.;=<>&|^~@';
const OPEN: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };
const CLOSE: Readonly<Record<string, string>> = { ')': '(', ']': '[', '}': '{' };

const ID_START = /[\p{L}\p{Nl}_]/u;
const ID_CONT = /[\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}]/u;

function syntax(msg: string, line: number): PyError {
  return new PyError('SyntaxError', msg, line);
}

/** Decode backslash escapes of a (non-raw) string literal body. */
export function decodeEscapes(body: string): string {
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body[i] ?? '';
    if (ch !== '\\' || i + 1 >= body.length) {
      out += ch;
      continue;
    }
    const n = body[i + 1] ?? '';
    i++;
    switch (n) {
      case 'n':
        out += '\n';
        break;
      case 't':
        out += '\t';
        break;
      case 'r':
        out += '\r';
        break;
      case '\\':
        out += '\\';
        break;
      case "'":
        out += "'";
        break;
      case '"':
        out += '"';
        break;
      case '0':
        out += '\0';
        break;
      case 'a':
        out += '\x07';
        break;
      case 'b':
        out += '\b';
        break;
      case 'f':
        out += '\f';
        break;
      case 'v':
        out += '\v';
        break;
      case '\n':
        break;
      case 'x': {
        const hex = body.slice(i + 1, i + 3);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 2;
        } else out += '\\x';
        break;
      }
      case 'u': {
        const hex = body.slice(i + 1, i + 5);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 4;
        } else out += '\\u';
        break;
      }
      default:
        out += `\\${n}`;
    }
  }
  return out;
}

export function tokenize(src: string): Token[] {
  const s = src.replace(/\r\n?/g, '\n');
  const toks: Token[] = [];
  const indents = [0];
  const brackets: { ch: string; line: number; col: number }[] = [];
  let pos = 0;
  let line = 1;
  let lineStart = 0;
  let atLineStart = true;
  let lineHasTokens = false;

  const push = (kind: TokKind, value: string, col: number, extra: Partial<Token> = {}) => {
    toks.push({ kind, value, line, col, ...extra });
    if (kind !== 'indent' && kind !== 'dedent' && kind !== 'newline') lineHasTokens = true;
  };
  const fail = (err: PyError | LabStop, at = line) => {
    toks.push({ kind: 'error', value: '', line: at, col: pos - lineStart, error: err });
    return toks;
  };

  while (pos <= s.length) {
    if (atLineStart && brackets.length === 0) {
      let width = 0;
      let p = pos;
      for (;;) {
        const c = s[p];
        if (c === ' ') width++;
        else if (c === '\t') width = (Math.floor(width / 8) + 1) * 8;
        else if (c === '\f') width = 0;
        else break;
        p++;
      }
      const c = s[p];
      if (c === undefined) {
        pos = p;
        break;
      }
      if (c === '\n' || c === '#') {
        // Blank or comment-only line: no tokens, no indentation change.
        while (p < s.length && s[p] !== '\n') p++;
        pos = p + 1;
        line++;
        lineStart = pos;
        if (p >= s.length) break;
        continue;
      }
      pos = p;
      atLineStart = false;
      const top = indents[indents.length - 1] ?? 0;
      if (width > top) {
        indents.push(width);
        push('indent', '', 0);
      } else if (width < top) {
        while ((indents[indents.length - 1] ?? 0) > width) {
          indents.pop();
          push('dedent', '', 0);
        }
        if ((indents[indents.length - 1] ?? 0) !== width) return fail(new PyError('IndentationError', 'unindent does not match any outer indentation level', line));
      }
    }

    const c = s[pos];
    if (c === undefined) break;
    const col = pos - lineStart;

    if (c === ' ' || c === '\t' || c === '\f') {
      pos++;
      continue;
    }
    if (c === '#') {
      while (pos < s.length && s[pos] !== '\n') pos++;
      continue;
    }
    if (c === '\\' && s[pos + 1] === '\n') {
      pos += 2;
      line++;
      lineStart = pos;
      continue;
    }
    if (c === '\n') {
      if (brackets.length === 0 && lineHasTokens) {
        push('newline', '', col);
        lineHasTokens = false;
      }
      pos++;
      line++;
      lineStart = pos;
      atLineStart = brackets.length === 0;
      continue;
    }

    // Identifiers, keywords and prefixed strings
    if (ID_START.test(c)) {
      let p = pos + 1;
      while (p < s.length && ID_CONT.test(s[p] ?? '')) p++;
      const word = s.slice(pos, p);
      const q = s[p];
      if ((q === '"' || q === "'") && /^(r|u|f|b|rf|fr|br|rb)$/i.test(word)) {
        const prefix = word.toLowerCase();
        if (prefix.includes('b')) return fail(new LabStop('unsupported', 'bytes'));
        pos = p;
        const r = readString(prefix);
        if (r) return r;
        continue;
      }
      push('name', word, col);
      pos = p;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(s[pos + 1] ?? ''))) {
      const m = /^(?:0[xX][0-9a-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:[0-9][0-9_]*)?(?:\.[0-9_]*)?(?:[eE][+-]?[0-9_]+)?)/.exec(s.slice(pos));
      const text = m?.[0] ?? c;
      const after = s[pos + text.length] ?? '';
      if (after === 'j' || after === 'J') return fail(new LabStop('unsupported', 'complex numbers'));
      if (ID_START.test(after) || /[0-9]/.test(after)) return fail(syntax('invalid decimal literal', line));
      const clean = text.replace(/_/g, '');
      if (/^0[xXoObB]/.test(clean)) {
        push('int', text, col, { int: BigInt(clean.toLowerCase()) });
      } else if (/[.eE]/.test(clean)) {
        push('float', text, col, { float: Number(clean.startsWith('.') ? `0${clean}` : clean) });
      } else {
        if (/^0[0-9]*[1-9]/.test(clean)) return fail(syntax('leading zeros in decimal integer literals are not permitted; use an 0o prefix for octal integers', line));
        push('int', text, col, { int: BigInt(clean) });
      }
      pos += text.length;
      continue;
    }

    if (c === '"' || c === "'") {
      const r = readString('');
      if (r) return r;
      continue;
    }

    // Operators
    const three = s.slice(pos, pos + 3);
    const two = s.slice(pos, pos + 2);
    if (OPS3.includes(three)) {
      if (three === '...') return fail(new LabStop('unsupported', 'Ellipsis (...)'));
      push('op', three, col);
      pos += 3;
      continue;
    }
    if (OPS2.includes(two)) {
      push('op', two, col);
      pos += 2;
      continue;
    }
    if (OPS1.includes(c)) {
      if (OPEN[c] !== undefined) brackets.push({ ch: c, line, col });
      const opener = CLOSE[c];
      if (opener !== undefined) {
        const top = brackets[brackets.length - 1];
        if (!top) return fail(syntax(`unmatched '${c}'`, line));
        if (top.ch !== opener) {
          const where = top.line !== line ? ` on line ${String(top.line)}` : '';
          return fail(syntax(`closing parenthesis '${c}' does not match opening parenthesis '${top.ch}'${where}`, line));
        }
        brackets.pop();
      }
      push('op', c, col);
      pos++;
      continue;
    }
    const code = c.codePointAt(0) ?? 0;
    if (code > 127) {
      const ch = String.fromCodePoint(code);
      return fail(syntax(`invalid character '${ch}' (U+${code.toString(16).toUpperCase().padStart(4, '0')})`, line));
    }
    return fail(syntax('invalid syntax', line));
  }

  const open = brackets[brackets.length - 1];
  if (open) return fail(syntax(`'${open.ch}' was never closed`, open.line), open.line);
  if (lineHasTokens) push('newline', '', pos - lineStart);
  while (indents.length > 1) {
    indents.pop();
    push('dedent', '', 0);
  }
  push('eof', '', 0);
  return toks;

  /** Reads a string literal at `pos` (the opening quote). Returns the token list on error. */
  function readString(prefix: string): Token[] | null {
    const q = s[pos] ?? '"';
    const startLine = line;
    const col = pos - lineStart;
    const triple = s.slice(pos, pos + 3) === q.repeat(3);
    const raw = prefix.includes('r');
    const isF = prefix.includes('f');
    let p = pos + (triple ? 3 : 1);
    let body = '';
    for (;;) {
      const ch = s[p];
      if (ch === undefined) {
        if (triple) return fail(syntax(`unterminated triple-quoted string literal (detected at line ${String(line)})`, startLine), startLine);
        return fail(syntax(`unterminated string literal (detected at line ${String(line)})`, line));
      }
      if (ch === '\\') {
        const n = s[p + 1];
        if (n === '\n') {
          line++;
          lineStart = p + 2;
        }
        body += ch + (n ?? '');
        p += 2;
        continue;
      }
      if (!triple && ch === '\n') return fail(syntax(`unterminated string literal (detected at line ${String(line)})`, line));
      if (triple ? s.slice(p, p + 3) === q.repeat(3) : ch === q) {
        p += triple ? 3 : 1;
        break;
      }
      if (ch === '\n') {
        line++;
        lineStart = p + 1;
      }
      body += ch;
      p++;
    }
    pos = p;
    const tok: Token = { kind: 'str', value: isF ? '' : raw ? body : decodeEscapes(body), line: startLine, col, raw };
    if (isF) tok.fbody = body;
    toks.push(tok);
    lineHasTokens = true;
    return null;
  }
}
