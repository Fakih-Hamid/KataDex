/**
 * awk for bash (Ubuntu's default awk, mawk 1.3.4) and zsh (macOS awk, the one true awk). A bounded
 * interpreter for the classic one-liners: patterns (expressions, /regex/, BEGIN, END), actions with
 * print, printf, assignments (= += -= *= /= %= ++ --), if/else, while, for, for-in, next, exit,
 * associative arrays, fields ($0, $1, $NF, NF, NR, FNR, FS, OFS, FILENAME), string/number semantics,
 * and the built-ins length, substr, index, split, toupper, tolower, int, sprintf, sub, gsub.
 * The program is parsed into a tree and evaluated; nothing is ever run as JavaScript. Loops are bounded.
 */
import type { Run } from '../../exec.ts';
import type { CommandDef } from '../../profiles/profile.ts';
import type { WordToken } from '../../types.ts';
import { formatNumberG, keyboardNotice, linesOf, reportReadError, translateRegex, type PosixFlavor } from './shared.ts';

// ───────────────────────────── Values ─────────────────────────────

type Val = { readonly k: 'num'; readonly n: number } | { readonly k: 'str'; readonly s: string } | { readonly k: 'strnum'; readonly s: string };

const NUM = (n: number): Val => ({ k: 'num', n });
const STR = (s: string): Val => ({ k: 'str', s });
const STRNUM = (s: string): Val => ({ k: 'strnum', s });
const EMPTY = STRNUM('');

function looksNumeric(s: string): boolean {
  return /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?\s*$/.test(s);
}

function toNum(v: Val): number {
  if (v.k === 'num') return v.n;
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(v.s);
  return m ? Number(m[1]) : 0;
}

function toStr(v: Val): string {
  return v.k === 'num' ? formatNumberG(v.n) : v.s;
}

function truthy(v: Val): boolean {
  if (v.k === 'num') return v.n !== 0;
  if (v.k === 'strnum' && looksNumeric(v.s)) return toNum(v) !== 0;
  return v.s !== '';
}

function isNumberish(v: Val): boolean {
  return v.k === 'num' || (v.k === 'strnum' && looksNumeric(v.s)) || (v.k === 'strnum' && v.s === '');
}

function compare(a: Val, b: Val): number {
  if (isNumberish(a) && isNumberish(b)) return toNum(a) - toNum(b);
  const x = toStr(a);
  const y = toStr(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

// ───────────────────────────── Lexer ─────────────────────────────

type Tok = { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 're'; v: string } | { t: 'name'; v: string } | { t: 'func'; v: string } | { t: 'op'; v: string } | { t: 'nl' } | { t: 'eof' };

const KEYWORDS = new Set(['BEGIN', 'END', 'print', 'printf', 'if', 'else', 'while', 'for', 'in', 'next', 'exit', 'delete', 'do', 'getline', 'function', 'return', 'break', 'continue']);
const BUILTINS = new Set(['length', 'substr', 'index', 'split', 'toupper', 'tolower', 'int', 'sprintf', 'sub', 'gsub', 'match', 'sqrt', 'log', 'exp', 'sin', 'cos', 'rand', 'srand', 'system', 'close']);

class AwkSyntax extends Error {
  constructor(readonly near: string) {
    super(near);
  }
}

class AwkUnsupported extends Error {}

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const regexAllowed = () => {
    const last = out[out.length - 1];
    if (!last) return true;
    if (last.t === 'num' || last.t === 'str' || last.t === 're' || last.t === 'name') return false;
    if (last.t === 'op' && (last.v === ')' || last.v === ']' || last.v === '$' || last.v === '++' || last.v === '--')) return false;
    if (last.t === 'func') return false;
    return true;
  };
  while (i < src.length) {
    const c = src[i] ?? '';
    if (c === ' ' || c === '\t' || c === '\r') {
      i += 1;
      continue;
    }
    if (c === '\\' && src[i + 1] === '\n') {
      i += 2;
      continue;
    }
    if (c === '\n') {
      out.push({ t: 'nl' });
      i += 1;
      continue;
    }
    if (c === '#') {
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }
    if (/\d/.test(c) || (c === '.' && /\d/.test(src[i + 1] ?? ''))) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
      const text = m?.[0] ?? c;
      out.push({ t: 'num', v: Number(text) });
      i += text.length;
      continue;
    }
    if (c === '"') {
      let s = '';
      i += 1;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\' && i + 1 < src.length) {
          const d = src[i + 1] ?? '';
          s += ({ n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"', '/': '/' } as Record<string, string>)[d] ?? `\\${d}`;
          i += 2;
          continue;
        }
        s += src[i];
        i += 1;
      }
      if (i >= src.length) throw new AwkSyntax('"');
      i += 1;
      out.push({ t: 'str', v: s });
      continue;
    }
    if (c === '/' && regexAllowed()) {
      let s = '';
      i += 1;
      while (i < src.length && src[i] !== '/') {
        if (src[i] === '\\' && src[i + 1] === '/') {
          s += '/';
          i += 2;
          continue;
        }
        if (src[i] === '\n') throw new AwkSyntax('/');
        s += src[i];
        i += 1;
      }
      if (i >= src.length) throw new AwkSyntax('/');
      i += 1;
      out.push({ t: 're', v: s });
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_]\w*/.exec(src.slice(i));
      const word = m?.[0] ?? c;
      i += word.length;
      if (BUILTINS.has(word) || (src[i] === '(' && !KEYWORDS.has(word))) out.push({ t: 'func', v: word });
      else out.push({ t: 'name', v: word });
      continue;
    }
    const three = src.slice(i, i + 3);
    const two = src.slice(i, i + 2);
    if (['**=', '...'].includes(three)) {
      out.push({ t: 'op', v: three === '**=' ? '^=' : three });
      i += 3;
      continue;
    }
    if (['&&', '||', '==', '!=', '<=', '>=', '++', '--', '+=', '-=', '*=', '/=', '%=', '^=', '!~', '>>', '**'].includes(two)) {
      out.push({ t: 'op', v: two === '**' ? '^' : two });
      i += 2;
      continue;
    }
    if ('{}()[];,+-*/%^!><|?:~$='.includes(c)) {
      out.push({ t: 'op', v: c });
      i += 1;
      continue;
    }
    throw new AwkSyntax(c);
  }
  out.push({ t: 'eof' });
  return out;
}

// ───────────────────────────── Parser ─────────────────────────────

type Expr =
  | { e: 'num'; v: number }
  | { e: 'str'; v: string }
  | { e: 're'; re: RegExp }
  | { e: 'var'; name: string }
  | { e: 'field'; index: Expr }
  | { e: 'elem'; name: string; key: Expr[] }
  | { e: 'in'; key: Expr[]; name: string }
  | { e: 'assign'; op: string; target: Expr; value: Expr }
  | { e: 'cond'; c: Expr; a: Expr; b: Expr }
  | { e: 'bin'; op: string; a: Expr; b: Expr }
  | { e: 'match'; neg: boolean; a: Expr; re: Expr }
  | { e: 'not'; a: Expr }
  | { e: 'neg'; a: Expr }
  | { e: 'pos'; a: Expr }
  | { e: 'incr'; op: '++' | '--'; prefix: boolean; target: Expr }
  | { e: 'concat'; parts: Expr[] }
  | { e: 'call'; name: string; args: Expr[] }
  | { e: 'group'; a: Expr };

type Stmt =
  | { s: 'print'; args: Expr[] }
  | { s: 'printf'; args: Expr[] }
  | { s: 'expr'; x: Expr }
  | { s: 'if'; c: Expr; a: Stmt; b: Stmt | null }
  | { s: 'while'; c: Expr; body: Stmt }
  | { s: 'for'; init: Stmt | null; c: Expr | null; step: Stmt | null; body: Stmt }
  | { s: 'forin'; v: string; arr: string; body: Stmt }
  | { s: 'block'; body: Stmt[] }
  | { s: 'next' }
  | { s: 'exit'; code: Expr | null }
  | { s: 'delete'; name: string; key: Expr[] | null }
  | { s: 'break' }
  | { s: 'continue' };

interface Rule {
  kind: 'begin' | 'end' | 'main';
  pattern: Expr | null;
  action: Stmt[] | null;
}

class Parser {
  private p = 0;
  constructor(private readonly toks: Tok[]) {}
  private peek(o = 0): Tok {
    return this.toks[this.p + o] ?? { t: 'eof' };
  }
  private next(): Tok {
    const t = this.peek();
    this.p += 1;
    return t;
  }
  private isOp(v: string, o = 0): boolean {
    const t = this.peek(o);
    return t.t === 'op' && t.v === v;
  }
  private isName(v: string): boolean {
    const t = this.peek();
    return t.t === 'name' && t.v === v;
  }
  private near(): string {
    const t = this.peek();
    return t.t === 'eof' ? 'end of file' : t.t === 'nl' ? 'end of line' : t.t === 'num' ? String(t.v) : t.t === 'str' ? `"${t.v}"` : t.t === 're' ? `/${t.v}/` : t.v;
  }
  private expectOp(v: string): void {
    if (!this.isOp(v)) throw new AwkSyntax(this.near());
    this.p += 1;
  }
  private skipNl(): void {
    while (this.peek().t === 'nl') this.p += 1;
  }
  private skipTerm(): void {
    while (this.peek().t === 'nl' || this.isOp(';')) this.p += 1;
  }

  program(): Rule[] {
    const rules: Rule[] = [];
    this.skipTerm();
    while (this.peek().t !== 'eof') {
      if (this.isName('function')) throw new AwkUnsupported('awk user-defined functions are not simulated.');
      if (this.isName('BEGIN') || this.isName('END')) {
        const kind = (this.next() as { v: string }).v === 'BEGIN' ? 'begin' : 'end';
        this.skipNl();
        if (!this.isOp('{')) throw new AwkSyntax(this.near());
        rules.push({ kind, pattern: null, action: this.block() });
      } else if (this.isOp('{')) {
        rules.push({ kind: 'main', pattern: null, action: this.block() });
      } else {
        const pattern = this.expr(false);
        if (this.isOp(',')) throw new AwkUnsupported('awk range patterns (pat1, pat2) are not simulated.');
        const action = this.isOp('{') ? this.block() : null;
        rules.push({ kind: 'main', pattern, action });
      }
      this.skipTerm();
    }
    return rules;
  }

  private block(): Stmt[] {
    this.expectOp('{');
    const body: Stmt[] = [];
    this.skipTerm();
    while (!this.isOp('}')) {
      if (this.peek().t === 'eof') throw new AwkSyntax('end of file');
      body.push(this.stmt());
      this.skipTerm();
    }
    this.expectOp('}');
    return body;
  }

  private simpleOrBlock(): Stmt {
    this.skipNl();
    if (this.isOp('{')) return { s: 'block', body: this.block() };
    const st = this.stmt();
    if (this.isOp(';')) this.p += 1;
    return st;
  }

  private stmt(): Stmt {
    const t = this.peek();
    if (this.isOp('{')) return { s: 'block', body: this.block() };
    if (t.t === 'name') {
      switch (t.v) {
        case 'print':
        case 'printf': {
          this.p += 1;
          const args: Expr[] = [];
          if (!this.endOfSimple()) {
            if (this.isOp('(') && this.parenList()) {
              args.push(...this.parenArgs());
            } else {
              args.push(this.expr(true));
              while (this.isOp(',')) {
                this.p += 1;
                this.skipNl();
                args.push(this.expr(true));
              }
            }
          }
          if (this.isOp('>') || this.isOp('>>') || this.isOp('|')) throw new AwkUnsupported('awk output redirection (print > "file", print | "cmd") is not simulated; redirect the whole awk command with the shell instead.');
          return t.v === 'print' ? { s: 'print', args } : { s: 'printf', args };
        }
        case 'if': {
          this.p += 1;
          this.expectOp('(');
          const c = this.expr(false);
          this.expectOp(')');
          const a = this.simpleOrBlock();
          this.skipTerm();
          let b: Stmt | null = null;
          if (this.isName('else')) {
            this.p += 1;
            b = this.simpleOrBlock();
          } else this.p = this.p; // keep position
          return { s: 'if', c, a, b };
        }
        case 'while': {
          this.p += 1;
          this.expectOp('(');
          const c = this.expr(false);
          this.expectOp(')');
          return { s: 'while', c, body: this.simpleOrBlock() };
        }
        case 'do':
          throw new AwkUnsupported('awk do … while loops are not simulated.');
        case 'for': {
          this.p += 1;
          this.expectOp('(');
          const a = this.peek();
          const b = this.peek(1);
          const c = this.peek(2);
          if (a.t === 'name' && b.t === 'name' && b.v === 'in' && c.t === 'name' && this.isOp(')', 3)) {
            this.p += 4;
            return { s: 'forin', v: a.v, arr: c.v, body: this.simpleOrBlock() };
          }
          const init = this.isOp(';') ? null : ({ s: 'expr', x: this.expr(false) } as Stmt);
          this.expectOp(';');
          this.skipNl();
          const cond = this.isOp(';') ? null : this.expr(false);
          this.expectOp(';');
          this.skipNl();
          const step = this.isOp(')') ? null : ({ s: 'expr', x: this.expr(false) } as Stmt);
          this.expectOp(')');
          return { s: 'for', init, c: cond, step, body: this.simpleOrBlock() };
        }
        case 'next':
          this.p += 1;
          return { s: 'next' };
        case 'break':
          this.p += 1;
          return { s: 'break' };
        case 'continue':
          this.p += 1;
          return { s: 'continue' };
        case 'exit': {
          this.p += 1;
          return { s: 'exit', code: this.endOfSimple() ? null : this.expr(false) };
        }
        case 'delete': {
          this.p += 1;
          const n = this.next();
          if (n.t !== 'name') throw new AwkSyntax(this.near());
          if (this.isOp('[')) {
            this.p += 1;
            const key = this.exprList();
            this.expectOp(']');
            return { s: 'delete', name: n.v, key };
          }
          return { s: 'delete', name: n.v, key: null };
        }
        case 'getline':
          throw new AwkUnsupported('awk getline is not simulated.');
        default:
          break;
      }
    }
    return { s: 'expr', x: this.expr(false) };
  }

  private endOfSimple(): boolean {
    const t = this.peek();
    return t.t === 'eof' || t.t === 'nl' || this.isOp(';') || this.isOp('}');
  }

  /** `print (a, b)`: a parenthesised list followed by the end of the statement. */
  private parenList(): boolean {
    let depth = 0;
    for (let k = this.p; k < this.toks.length; k += 1) {
      const t = this.toks[k]!;
      if (t.t === 'op' && (t.v === '(' || t.v === '[')) depth += 1;
      if (t.t === 'op' && (t.v === ')' || t.v === ']')) {
        depth -= 1;
        if (depth === 0) {
          const after = this.toks[k + 1];
          return !after || after.t === 'eof' || after.t === 'nl' || (after.t === 'op' && (after.v === ';' || after.v === '}' || after.v === '>' || after.v === '|'));
        }
      }
    }
    return false;
  }

  private parenArgs(): Expr[] {
    this.expectOp('(');
    const args = this.exprList();
    this.expectOp(')');
    return args;
  }

  private exprList(): Expr[] {
    const out = [this.expr(false)];
    while (this.isOp(',')) {
      this.p += 1;
      this.skipNl();
      out.push(this.expr(false));
    }
    return out;
  }

  expr(noGt: boolean): Expr {
    return this.ternary(noGt);
  }

  private ternary(noGt: boolean): Expr {
    const c = this.assignment(noGt);
    if (this.isOp('?')) {
      this.p += 1;
      this.skipNl();
      const a = this.ternary(noGt);
      this.skipNl();
      this.expectOp(':');
      this.skipNl();
      const b = this.ternary(noGt);
      return { e: 'cond', c, a, b };
    }
    return c;
  }

  private assignment(noGt: boolean): Expr {
    const left = this.or(noGt);
    const t = this.peek();
    if (t.t === 'op' && ['=', '+=', '-=', '*=', '/=', '%=', '^='].includes(t.v) && (left.e === 'var' || left.e === 'field' || left.e === 'elem')) {
      this.p += 1;
      this.skipNl();
      return { e: 'assign', op: t.v, target: left, value: this.ternary(noGt) };
    }
    return left;
  }

  private or(noGt: boolean): Expr {
    let a = this.and(noGt);
    while (this.isOp('||')) {
      this.p += 1;
      this.skipNl();
      a = { e: 'bin', op: '||', a, b: this.and(noGt) };
    }
    return a;
  }

  private and(noGt: boolean): Expr {
    let a = this.inExpr(noGt);
    while (this.isOp('&&')) {
      this.p += 1;
      this.skipNl();
      a = { e: 'bin', op: '&&', a, b: this.inExpr(noGt) };
    }
    return a;
  }

  private inExpr(noGt: boolean): Expr {
    const a = this.matchExpr(noGt);
    if (this.isName('in')) {
      this.p += 1;
      const n = this.next();
      if (n.t !== 'name') throw new AwkSyntax(this.near());
      return { e: 'in', key: [a], name: n.v };
    }
    return a;
  }

  private matchExpr(noGt: boolean): Expr {
    let a = this.relational(noGt);
    while (this.isOp('~') || this.isOp('!~')) {
      const neg = (this.next() as { v: string }).v === '!~';
      a = { e: 'match', neg, a, re: this.relational(noGt) };
    }
    return a;
  }

  private relational(noGt: boolean): Expr {
    const a = this.concat(noGt);
    const t = this.peek();
    if (t.t === 'op' && ['<', '<=', '==', '!=', '>=', ...(noGt ? [] : ['>'])].includes(t.v)) {
      this.p += 1;
      return { e: 'bin', op: t.v, a, b: this.concat(noGt) };
    }
    return a;
  }

  private startsOperand(): boolean {
    const t = this.peek();
    if (t.t === 'num' || t.t === 'str' || t.t === 're' || t.t === 'func') return true;
    if (t.t === 'name') return !KEYWORDS.has(t.v) || false;
    if (t.t === 'op') return ['$', '(', '!', '-', '+', '++', '--'].includes(t.v);
    return false;
  }

  private concat(noGt: boolean): Expr {
    const parts = [this.additive()];
    while (this.startsOperand() && !this.isName('in')) {
      // `a -1` is subtraction (handled by additive); a leading - or + here would be ambiguous: stop.
      if (this.isOp('-') || this.isOp('+') || this.isOp('!')) break;
      parts.push(this.additive());
    }
    void noGt;
    return parts.length === 1 ? parts[0]! : { e: 'concat', parts };
  }

  private additive(): Expr {
    let a = this.multiplicative();
    while (this.isOp('+') || this.isOp('-')) {
      const op = (this.next() as { v: string }).v;
      a = { e: 'bin', op, a, b: this.multiplicative() };
    }
    return a;
  }

  private multiplicative(): Expr {
    let a = this.unary();
    while (this.isOp('*') || this.isOp('/') || this.isOp('%')) {
      const op = (this.next() as { v: string }).v;
      a = { e: 'bin', op, a, b: this.unary() };
    }
    return a;
  }

  private unary(): Expr {
    if (this.isOp('!')) {
      this.p += 1;
      return { e: 'not', a: this.unary() };
    }
    if (this.isOp('-')) {
      this.p += 1;
      return { e: 'neg', a: this.unary() };
    }
    if (this.isOp('+')) {
      this.p += 1;
      return { e: 'pos', a: this.unary() };
    }
    return this.power();
  }

  private power(): Expr {
    const a = this.postfix();
    if (this.isOp('^')) {
      this.p += 1;
      return { e: 'bin', op: '^', a, b: this.unary() };
    }
    return a;
  }

  private postfix(): Expr {
    if (this.isOp('++') || this.isOp('--')) {
      const op = (this.next() as { v: string }).v as '++' | '--';
      return { e: 'incr', op, prefix: true, target: this.primary() };
    }
    const a = this.primary();
    if ((this.isOp('++') || this.isOp('--')) && (a.e === 'var' || a.e === 'field' || a.e === 'elem')) {
      const op = (this.next() as { v: string }).v as '++' | '--';
      return { e: 'incr', op, prefix: false, target: a };
    }
    return a;
  }

  private primary(): Expr {
    const t = this.next();
    if (t.t === 'num') return { e: 'num', v: t.v };
    if (t.t === 'str') return { e: 'str', v: t.v };
    if (t.t === 're') {
      const tr = translateRegex(t.v, 'ere');
      if (!tr.ok) throw new AwkUnsupported(`The regular expression /${t.v}/ is not simulated: ${tr.reason}`);
      return { e: 're', re: tr.regex };
    }
    if (t.t === 'op' && t.v === '$') return { e: 'field', index: this.postfixNoIncr() };
    if (t.t === 'op' && t.v === '(') {
      const first = this.expr(false);
      if (this.isOp(',')) {
        const keys = [first];
        while (this.isOp(',')) {
          this.p += 1;
          keys.push(this.expr(false));
        }
        this.expectOp(')');
        if (!this.isName('in')) throw new AwkSyntax(this.near());
        this.p += 1;
        const n = this.next();
        if (n.t !== 'name') throw new AwkSyntax(this.near());
        return { e: 'in', key: keys, name: n.v };
      }
      this.expectOp(')');
      return { e: 'group', a: first };
    }
    if (t.t === 'func') {
      const args: Expr[] = [];
      if (this.isOp('(')) {
        this.p += 1;
        if (!this.isOp(')')) args.push(...this.exprList());
        this.expectOp(')');
      }
      return { e: 'call', name: t.v, args };
    }
    if (t.t === 'name' && !KEYWORDS.has(t.v)) {
      if (this.isOp('[')) {
        this.p += 1;
        const key = this.exprList();
        this.expectOp(']');
        return { e: 'elem', name: t.v, key };
      }
      return { e: 'var', name: t.v };
    }
    this.p -= 1;
    throw new AwkSyntax(this.near());
  }

  private postfixNoIncr(): Expr {
    if (this.isOp('-')) {
      this.p += 1;
      return { e: 'neg', a: this.primary() };
    }
    return this.primary();
  }
}

// ───────────────────────────── Interpreter ─────────────────────────────

class NextRecord {}
class ExitProgram {
  constructor(readonly code: number) {}
}
class BreakLoop {}
class ContinueLoop {}

interface State {
  vars: Map<string, Val>;
  arrays: Map<string, Map<string, Val>>;
  fields: string[];
  record: string;
  out: string[];
  steps: number;
  notes: Set<string>;
}

function formatPrintf(fmt: string, args: Val[]): string {
  let k = 0;
  return fmt.replace(/%([-+ 0#]*)(\d+|\*)?(?:\.(\d+|\*))?([diouxXeEfgGcs%])/g, (_m, fl: string, w: string | undefined, prec: string | undefined, conv: string) => {
    if (conv === '%') return '%';
    let width = w === '*' ? toNum(args[k++] ?? EMPTY) : w !== undefined ? Number(w) : undefined;
    const precision = prec === '*' ? toNum(args[k++] ?? EMPTY) : prec !== undefined ? Number(prec) : undefined;
    const arg = args[k++] ?? EMPTY;
    let s: string;
    switch (conv) {
      case 'd':
      case 'i':
        s = String(Math.trunc(toNum(arg)));
        break;
      case 'o':
        s = Math.trunc(toNum(arg)).toString(8);
        break;
      case 'x':
        s = Math.trunc(toNum(arg)).toString(16);
        break;
      case 'X':
        s = Math.trunc(toNum(arg)).toString(16).toUpperCase();
        break;
      case 'u':
        s = String(Math.abs(Math.trunc(toNum(arg))));
        break;
      case 'f':
        s = toNum(arg).toFixed(precision ?? 6);
        break;
      case 'e':
      case 'E': {
        const e = toNum(arg).toExponential(precision ?? 6).replace(/e([+-])(\d)$/, 'e$10$2');
        s = conv === 'E' ? e.toUpperCase() : e;
        break;
      }
      case 'g':
      case 'G':
        s = formatNumberG(toNum(arg));
        break;
      case 'c': {
        const v = arg.k === 'num' ? String.fromCharCode(arg.n) : toStr(arg).slice(0, 1);
        s = v;
        break;
      }
      default: {
        s = toStr(arg);
        if (precision !== undefined) s = s.slice(0, precision);
      }
    }
    if (fl.includes('+') && /[dif]/.test(conv) && !s.startsWith('-')) s = `+${s}`;
    if (width !== undefined && width < 0) {
      width = -width;
      return s.padEnd(width);
    }
    if (width !== undefined) {
      if (fl.includes('-')) return s.padEnd(width);
      if (fl.includes('0') && /[diouxXfeEgG]/.test(conv)) return s.startsWith('-') ? `-${s.slice(1).padStart(width - 1, '0')}` : s.padStart(width, '0');
      return s.padStart(width);
    }
    return s;
  });
}

class Interp {
  constructor(
    private readonly st: State,
    private readonly fsRegex: () => { sep: RegExp | null; single: string | null },
  ) {}

  getVar(name: string): Val {
    return this.st.vars.get(name) ?? EMPTY;
  }

  private splitRecord(rec: string): string[] {
    const { sep, single } = this.fsRegex();
    if (single === ' ' || (sep === null && single === null)) return rec.split(/[ \t\n]+/).filter((f) => f !== '');
    if (rec === '') return [];
    if (single !== null) return rec.split(single);
    return rec.split(sep!);
  }

  setRecord(rec: string): void {
    this.st.record = rec;
    this.st.fields = this.splitRecord(rec);
    this.st.vars.set('NF', NUM(this.st.fields.length));
  }

  private field(i: number): Val {
    if (i === 0) return STRNUM(this.st.record);
    return STRNUM(this.st.fields[i - 1] ?? '');
  }

  private setField(i: number, v: string): void {
    if (i === 0) {
      this.setRecord(v);
      return;
    }
    while (this.st.fields.length < i) this.st.fields.push('');
    this.st.fields[i - 1] = v;
    this.st.vars.set('NF', NUM(this.st.fields.length));
    this.st.record = this.st.fields.join(toStr(this.getVar('OFS')));
  }

  private arr(name: string): Map<string, Val> {
    let a = this.st.arrays.get(name);
    if (!a) {
      a = new Map();
      this.st.arrays.set(name, a);
    }
    return a;
  }

  private key(keys: Expr[]): string {
    return keys.map((k) => toStr(this.eval(k))).join(toStr(this.getVar('SUBSEP')));
  }

  private tick(): void {
    this.st.steps += 1;
    if (this.st.steps > 200_000) throw new AwkUnsupported('This awk program runs too long for the simulator (loop bound reached).');
  }

  private assignTo(target: Expr, v: Val): void {
    if (target.e === 'var') {
      if (target.name === 'NF') {
        const n = Math.max(0, Math.trunc(toNum(v)));
        this.st.fields = this.st.fields.slice(0, n);
        while (this.st.fields.length < n) this.st.fields.push('');
        this.st.record = this.st.fields.join(toStr(this.getVar('OFS')));
      }
      this.st.vars.set(target.name, v);
    } else if (target.e === 'field') this.setField(Math.trunc(toNum(this.eval(target.index))), toStr(v));
    else if (target.e === 'elem') this.arr(target.name).set(this.key(target.key), v);
  }

  private regexOf(x: Expr): RegExp {
    if (x.e === 're') return x.re;
    const t = translateRegex(toStr(this.eval(x)), 'ere');
    if (!t.ok) throw new AwkUnsupported(`Dynamic regular expression not simulated: ${t.reason}`);
    return t.regex;
  }

  eval(x: Expr): Val {
    this.tick();
    switch (x.e) {
      case 'num':
        return NUM(x.v);
      case 'str':
        return STR(x.v);
      case 're':
        return NUM(x.re.test(this.st.record) ? 1 : 0);
      case 'group':
        return this.eval(x.a);
      case 'var':
        return this.getVar(x.name);
      case 'field':
        return this.field(Math.trunc(toNum(this.eval(x.index))));
      case 'elem': {
        const a = this.arr(x.name);
        const k = this.key(x.key);
        if (!a.has(k)) a.set(k, EMPTY);
        return a.get(k) ?? EMPTY;
      }
      case 'in':
        return NUM(this.arr(x.name).has(this.key(x.key)) ? 1 : 0);
      case 'assign': {
        let v = this.eval(x.value);
        if (x.op !== '=') {
          const cur = toNum(this.eval(x.target));
          const r = toNum(v);
          const n = x.op === '+=' ? cur + r : x.op === '-=' ? cur - r : x.op === '*=' ? cur * r : x.op === '/=' ? cur / r : x.op === '%=' ? cur % r : cur ** r;
          v = NUM(n);
        } else if (v.k === 'strnum' && x.value.e !== 'field' && x.value.e !== 'var' && x.value.e !== 'elem') v = STR(v.s);
        this.assignTo(x.target, v);
        return v;
      }
      case 'cond':
        return truthy(this.eval(x.c)) ? this.eval(x.a) : this.eval(x.b);
      case 'not':
        return NUM(truthy(this.eval(x.a)) ? 0 : 1);
      case 'neg':
        return NUM(-toNum(this.eval(x.a)));
      case 'pos':
        return NUM(toNum(this.eval(x.a)));
      case 'incr': {
        const cur = toNum(this.eval(x.target));
        const next = x.op === '++' ? cur + 1 : cur - 1;
        this.assignTo(x.target, NUM(next));
        return NUM(x.prefix ? next : cur);
      }
      case 'concat':
        return STR(x.parts.map((p) => toStr(this.eval(p))).join(''));
      case 'match': {
        const s = toStr(this.eval(x.a));
        const hit = this.regexOf(x.re).test(s);
        return NUM(hit !== x.neg ? 1 : 0);
      }
      case 'bin': {
        if (x.op === '&&') return NUM(truthy(this.eval(x.a)) && truthy(this.eval(x.b)) ? 1 : 0);
        if (x.op === '||') return NUM(truthy(this.eval(x.a)) || truthy(this.eval(x.b)) ? 1 : 0);
        const a = this.eval(x.a);
        const b = this.eval(x.b);
        switch (x.op) {
          case '+':
            return NUM(toNum(a) + toNum(b));
          case '-':
            return NUM(toNum(a) - toNum(b));
          case '*':
            return NUM(toNum(a) * toNum(b));
          case '/': {
            const d = toNum(b);
            if (d === 0) throw new AwkUnsupported('awk: division by zero');
            return NUM(toNum(a) / d);
          }
          case '%':
            return NUM(toNum(a) % toNum(b));
          case '^':
            return NUM(toNum(a) ** toNum(b));
          case '<':
            return NUM(compare(a, b) < 0 ? 1 : 0);
          case '<=':
            return NUM(compare(a, b) <= 0 ? 1 : 0);
          case '>':
            return NUM(compare(a, b) > 0 ? 1 : 0);
          case '>=':
            return NUM(compare(a, b) >= 0 ? 1 : 0);
          case '==':
            return NUM(compare(a, b) === 0 ? 1 : 0);
          case '!=':
            return NUM(compare(a, b) !== 0 ? 1 : 0);
          default:
            return EMPTY;
        }
      }
      case 'call':
        return this.call(x.name, x.args);
    }
  }

  private call(name: string, args: Expr[]): Val {
    const arg = (i: number) => (args[i] ? this.eval(args[i]!) : STRNUM(this.st.record));
    switch (name) {
      case 'length': {
        const a0 = args[0];
        if (a0 && a0.e === 'var' && this.st.arrays.has(a0.name)) return NUM(this.st.arrays.get(a0.name)?.size ?? 0);
        return NUM([...toStr(arg(0))].length);
      }
      case 'substr': {
        const s = toStr(arg(0));
        const start = Math.round(toNum(this.eval(args[1] ?? { e: 'num', v: 1 })));
        const len = args[2] ? Math.round(toNum(this.eval(args[2]))) : Infinity;
        const from = Math.max(1, start);
        const to = len === Infinity ? s.length + 1 : start + len;
        return STR(s.slice(from - 1, Math.max(from - 1, to - 1)));
      }
      case 'index': {
        const s = toStr(arg(0));
        const t = toStr(this.eval(args[1] ?? { e: 'str', v: '' }));
        return NUM(s.indexOf(t) + 1);
      }
      case 'split': {
        const s = toStr(arg(0));
        const target = args[1];
        if (!target || target.e !== 'var') throw new AwkSyntax('split');
        let parts: string[];
        if (args[2]) {
          const sepX = args[2];
          const sepS = sepX.e === 're' ? null : toStr(this.eval(sepX));
          parts = sepS === ' ' ? s.split(/[ \t\n]+/).filter((p) => p !== '') : sepS !== null && sepS.length === 1 ? s.split(sepS) : s.split(this.regexOf(sepX));
        } else parts = this.splitRecord(s);
        const a = new Map<string, Val>();
        parts.forEach((p, i) => a.set(String(i + 1), STRNUM(p)));
        this.st.arrays.set(target.name, a);
        return NUM(parts.length);
      }
      case 'toupper':
        return STR(toStr(arg(0)).toUpperCase());
      case 'tolower':
        return STR(toStr(arg(0)).toLowerCase());
      case 'int':
        return NUM(Math.trunc(toNum(arg(0))));
      case 'sqrt':
        return NUM(Math.sqrt(toNum(arg(0))));
      case 'sprintf':
        return STR(formatPrintf(toStr(arg(0)), args.slice(1).map((a) => this.eval(a))));
      case 'sub':
      case 'gsub': {
        const re = this.regexOf(args[0] ?? { e: 'str', v: '' });
        const repl = toStr(this.eval(args[1] ?? { e: 'str', v: '' }));
        const target = args[2] ?? ({ e: 'field', index: { e: 'num', v: 0 } } as Expr);
        const s = toStr(this.eval(target));
        let count = 0;
        const g = new RegExp(re.source, `${re.flags.replace('g', '')}g`);
        const out = s.replace(g, (m) => {
          if (name === 'sub' && count > 0) return m;
          count += 1;
          return repl.replace(/\\&|&/g, (r) => (r === '&' ? m : '&'));
        });
        if (count > 0) this.assignTo(target, STR(out));
        return NUM(count);
      }
      case 'match': {
        const s = toStr(arg(0));
        const m = this.regexOf(args[1] ?? { e: 'str', v: '' }).exec(s);
        this.st.vars.set('RSTART', NUM(m ? m.index + 1 : 0));
        this.st.vars.set('RLENGTH', NUM(m ? m[0].length : -1));
        return NUM(m ? m.index + 1 : 0);
      }
      default:
        throw new AwkUnsupported(`The awk function ${name}() is not simulated.`);
    }
  }

  exec(s: Stmt): void {
    this.tick();
    switch (s.s) {
      case 'print': {
        const ofs = toStr(this.getVar('OFS'));
        const ors = toStr(this.getVar('ORS'));
        const text = s.args.length === 0 ? this.st.record : s.args.map((a) => {
          const v = this.eval(a);
          return v.k === 'num' ? (Number.isInteger(v.n) ? String(v.n) : formatNumberG(v.n)) : v.s;
        }).join(ofs);
        this.st.out.push(text + ors);
        return;
      }
      case 'printf': {
        const [f, ...rest] = s.args;
        if (!f) return;
        this.st.out.push(formatPrintf(toStr(this.eval(f)), rest.map((a) => this.eval(a))));
        return;
      }
      case 'expr':
        this.eval(s.x);
        return;
      case 'block':
        for (const b of s.body) this.exec(b);
        return;
      case 'if':
        if (truthy(this.eval(s.c))) this.exec(s.a);
        else if (s.b) this.exec(s.b);
        return;
      case 'while':
        while (truthy(this.eval(s.c))) {
          try {
            this.exec(s.body);
          } catch (e) {
            if (e instanceof BreakLoop) break;
            if (e instanceof ContinueLoop) continue;
            throw e;
          }
        }
        return;
      case 'for':
        if (s.init) this.exec(s.init);
        while (s.c === null || truthy(this.eval(s.c))) {
          try {
            this.exec(s.body);
          } catch (e) {
            if (e instanceof BreakLoop) break;
            if (!(e instanceof ContinueLoop)) throw e;
          }
          if (s.step) this.exec(s.step);
        }
        return;
      case 'forin': {
        this.st.notes.add('awk visits array keys in an unspecified order (it differs between awk versions); the simulator uses the order in which keys were first seen.');
        for (const k of [...this.arr(s.arr).keys()]) {
          this.st.vars.set(s.v, STRNUM(k));
          try {
            this.exec(s.body);
          } catch (e) {
            if (e instanceof BreakLoop) break;
            if (!(e instanceof ContinueLoop)) throw e;
          }
        }
        return;
      }
      case 'next':
        throw new NextRecord();
      case 'exit':
        throw new ExitProgram(s.code ? Math.trunc(toNum(this.eval(s.code))) : 0);
      case 'delete':
        if (s.key === null) this.st.arrays.set(s.name, new Map());
        else this.arr(s.name).delete(this.key(s.key));
        return;
      case 'break':
        throw new BreakLoop();
      case 'continue':
        throw new ContinueLoop();
    }
  }
}

// ───────────────────────────── Command ─────────────────────────────

export function awkCommand(flavor: PosixFlavor): CommandDef {
  const gnu = flavor.userland === 'gnu';
  return {
    meta: {
      name: 'awk',
      kind: 'external',
      verification: 'partial-simulation',
      omitted: ['user-defined functions, getline, range patterns, output redirection inside the program', '-f program files', 'the order of for (k in a) loops (first-seen order here)', 'printf %c with multibyte characters'],
    },
    pathArgs: (args) => {
      const plain = args.filter((a) => a.quoted || !a.value.startsWith('-'));
      return plain.slice(1).filter((a) => !/^[A-Za-z_]\w*=/.test(a.value));
    },
    run(args, run) {
      let fs: string | null = null;
      const assigns: [string, string][] = [];
      let i = 0;
      for (; i < args.length; i += 1) {
        const a = args[i]!;
        const v = a.value;
        if (a.quoted || !v.startsWith('-') || v === '-') break;
        if (v === '--') {
          i += 1;
          break;
        }
        if (v === '-F' || v.startsWith('-F')) {
          fs = v === '-F' ? (args[++i]?.value ?? '') : v.slice(2);
          continue;
        }
        if (v === '-v' || v.startsWith('-v')) {
          const kv = v === '-v' ? (args[++i]?.value ?? '') : v.slice(2);
          const eq = kv.indexOf('=');
          if (eq > 0) assigns.push([kv.slice(0, eq), kv.slice(eq + 1)]);
          continue;
        }
        if (v === '-f') {
          run.unsupported('awk -f (program from a file) is not simulated; write the program on the command line.');
          return;
        }
        if (gnu) run.err(`awk: not an option: ${v}\n`);
        else run.err(`awk: unknown option ${v} ignored\n`);
        if (gnu) {
          run.status = 2;
          return;
        }
      }
      const progTok = args[i];
      if (!progTok) {
        run.err(gnu ? 'usage: awk [-F value] [-v var=value] [--] \'program text\' [file ...]\n' : 'usage: awk [-F fs][-v var=value][-safe][-version] [\'prog\' | -f progfile][file ...]\n');
        run.error('usage', 'awk: missing program');
        run.status = 2;
        return;
      }
      const operands: WordToken[] = args.slice(i + 1);
      let rules: Rule[];
      try {
        rules = new Parser(lex(progTok.value)).program();
      } catch (e) {
        if (e instanceof AwkUnsupported) {
          run.unsupported(e.message);
          return;
        }
        if (e instanceof AwkSyntax) {
          run.err(gnu ? `awk: line 1: syntax error at or near ${e.near}\n` : `awk: syntax error at source line 1\n context is\n\t${progTok.value.trim()}\nawk: bailing out at source line 1\n`);
          run.error('syntax-error', `awk: syntax error near ${e.near}`);
          run.status = 2;
          return;
        }
        throw e;
      }
      const st: State = { vars: new Map(), arrays: new Map(), fields: [], record: '', out: [], steps: 0, notes: new Set() };
      st.vars.set('FS', STR(fs === null ? ' ' : fs === 't' || fs === '\\t' ? '\t' : fs));
      st.vars.set('OFS', STR(' '));
      st.vars.set('ORS', STR('\n'));
      st.vars.set('SUBSEP', STR('\u001c'));
      st.vars.set('NR', NUM(0));
      st.vars.set('FNR', NUM(0));
      for (const [k, v] of assigns) st.vars.set(k, STRNUM(v));
      const fsInfo = (): { sep: RegExp | null; single: string | null } => {
        const f = toStr(st.vars.get('FS') ?? STR(' '));
        if (f === ' ') return { sep: null, single: ' ' };
        if (f.length === 1 && f !== '\\') return { sep: null, single: f };
        const t = translateRegex(f, 'ere');
        return t.ok ? { sep: t.regex, single: null } : { sep: null, single: f };
      };
      const interp = new Interp(st, fsInfo);
      const flush = () => {
        if (st.out.length > 0) run.out(st.out.join(''));
        st.out = [];
      };
      let exitCode: number | null = null;
      const runRules = (kind: 'begin' | 'end') => {
        for (const r of rules.filter((x) => x.kind === kind)) for (const s of r.action ?? []) interp.exec(s);
      };
      try {
        try {
          runRules('begin');
        } catch (e) {
          if (e instanceof ExitProgram) exitCode = e.code;
          else throw e;
        }
        const mains = rules.filter((r) => r.kind === 'main');
        const needsInput = mains.length > 0 || rules.some((r) => r.kind === 'end');
        if (exitCode === null && needsInput) {
          // Inputs: files and var=value operands, in order.
          const inputs: { name: string; text: string }[] = [];
          let failed = false;
          const fileOps = operands.filter((o) => !/^[A-Za-z_]\w*=/.test(o.value));
          if (fileOps.length === 0) {
            if (run.stdin === null) {
              keyboardNotice(run, 'awk');
              return;
            }
            inputs.push({ name: '', text: run.stdin });
          }
          for (const op of operands) {
            const m = /^([A-Za-z_]\w*)=(.*)$/.exec(op.value);
            if (m) {
              st.vars.set(m[1] ?? '', STRNUM(m[2] ?? ''));
              continue;
            }
            if (op.value === '-') {
              inputs.push({ name: '', text: run.stdin ?? '' });
              continue;
            }
            const hit = run.find(op);
            if (!hit || !hit.found || hit.found.node.kind !== 'file') {
              reportReadError(run, flavor, 'awk', op.value, hit?.found ? 'dir' : 'missing');
              failed = true;
              break;
            }
            inputs.push({ name: op.value, text: hit.found.node.content });
          }
          if (failed) {
            flush();
            run.status = 2;
            return;
          }
          outer: for (const input of inputs) {
            st.vars.set('FILENAME', STR(input.name));
            st.vars.set('FNR', NUM(0));
            for (const line of linesOf(input.text)) {
              st.vars.set('NR', NUM(toNum(st.vars.get('NR') ?? EMPTY) + 1));
              st.vars.set('FNR', NUM(toNum(st.vars.get('FNR') ?? EMPTY) + 1));
              interp.setRecord(line);
              try {
                for (const r of mains) {
                  const sel = r.pattern === null ? true : truthy(interp.eval(r.pattern));
                  if (!sel) continue;
                  if (r.action === null) st.out.push(`${st.record}${toStr(st.vars.get('ORS') ?? STR('\n'))}`);
                  else for (const s of r.action) interp.exec(s);
                }
              } catch (e) {
                if (e instanceof NextRecord) continue;
                if (e instanceof ExitProgram) {
                  exitCode = e.code;
                  break outer;
                }
                throw e;
              }
            }
          }
        }
        try {
          runRules('end');
        } catch (e) {
          if (e instanceof ExitProgram) exitCode = exitCode ?? e.code;
          else throw e;
        }
      } catch (e) {
        if (e instanceof AwkUnsupported) {
          flush();
          if (e.message.startsWith('awk: division by zero')) {
            run.err(gnu ? 'awk: division by zero\n' : 'awk: division by zero\n source line number 1\n');
            run.status = 2;
            return;
          }
          run.unsupported(e.message);
          return;
        }
        if (e instanceof BreakLoop || e instanceof ContinueLoop) {
          flush();
          run.err(gnu ? 'awk: line 1: break or continue outside a loop\n' : 'awk: break illegal outside of loops\n');
          run.status = 2;
          return;
        }
        throw e;
      }
      flush();
      for (const n of st.notes) run.note(n);
      run.status = exitCode ?? 0;
    },
  };
}

export type { Run };
