/**
 * Recursive-descent parser for the teaching subset of Python 3. Syntax errors use CPython 3.12's
 * wording for the common beginner mistakes (missing colon, `=` in a condition, missing comma,
 * unclosed bracket, missing indented block). Anything outside the subset raises a `LabStop`
 * ("not in this lab") instead of crashing.
 */
import type { Expr, FPart, Gen, Handler, Module, Param, Stmt } from './ast';
import { LabStop, PyError } from './errors';
import { decodeEscapes, tokenize, type Token } from './lexer';

export const KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except',
  'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try',
  'while', 'with', 'yield',
]);

const AUG_OPS = new Set(['+=', '-=', '*=', '/=', '//=', '%=', '**=', '&=', '|=', '^=', '<<=', '>>=']);
const CMP_OPS = new Set(['<', '>', '==', '>=', '<=', '!=']);

function syntaxError(msg: string, line: number): PyError {
  return new PyError('SyntaxError', msg, line);
}

class Parser {
  private i = 0;
  private loopDepth = 0;
  private funcDepth = 0;
  constructor(private readonly toks: readonly Token[]) {}

  peek(o = 0): Token {
    const t = this.toks[this.i + o] ?? this.toks[this.toks.length - 1]!;
    if (t.kind === 'error' && o === 0) throw t.error!;
    return t;
  }
  next(): Token {
    const t = this.peek();
    this.i++;
    return t;
  }
  isOp(v: string, o = 0): boolean {
    const t = this.toks[this.i + o];
    return t !== undefined && t.kind === 'op' && t.value === v;
  }
  isKw(v: string, o = 0): boolean {
    const t = this.toks[this.i + o];
    return t !== undefined && t.kind === 'name' && t.value === v;
  }
  kind(o = 0): string {
    return this.toks[this.i + o]?.kind ?? 'eof';
  }
  invalid(t: Token = this.peek()): PyError {
    return syntaxError('invalid syntax', t.line);
  }
  expectOp(v: string): Token {
    if (!this.isOp(v)) throw this.invalid();
    return this.next();
  }
  startsExpr(o = 0): boolean {
    const t = this.toks[this.i + o];
    if (!t) return false;
    if (t.kind === 'int' || t.kind === 'float' || t.kind === 'str') return true;
    if (t.kind === 'name') return !KEYWORDS.has(t.value) || ['True', 'False', 'None', 'not', 'lambda'].includes(t.value);
    if (t.kind === 'op') return ['(', '[', '{', '-', '+', '~'].includes(t.value);
    return false;
  }

  // ---------------------------------------------------------------- statements

  module(): Module {
    const body: Stmt[] = [];
    while (this.peek().kind !== 'eof') {
      if (this.peek().kind === 'newline') {
        this.next();
        continue;
      }
      body.push(...this.statement());
    }
    return { body };
  }

  statement(): Stmt[] {
    const t = this.peek();
    if (t.kind === 'indent') throw new PyError('IndentationError', 'unexpected indent', t.line);
    if (t.kind === 'dedent') throw this.invalid(t);
    if (t.kind === 'op' && t.value === '@') throw new LabStop('unsupported', 'decorators (@…)', t.line);
    if (t.kind === 'name') {
      switch (t.value) {
        case 'if':
          return [this.ifStmt('if')];
        case 'while':
          return [this.whileStmt()];
        case 'for':
          return [this.forStmt()];
        case 'def':
          return [this.defStmt()];
        case 'try':
          return [this.tryStmt()];
        case 'class':
          return [this.classStmt()];
        case 'with':
          throw new LabStop('unsupported', 'with blocks', t.line);
        case 'async':
        case 'await':
          throw new LabStop('unsupported', 'async code', t.line);
        case 'elif':
        case 'else':
        case 'except':
        case 'finally':
          throw this.invalid(t);
        default:
          break;
      }
    }
    return this.simpleLine();
  }

  simpleLine(): Stmt[] {
    const out: Stmt[] = [this.small()];
    while (this.isOp(';')) {
      this.next();
      if (this.kind() === 'newline' || this.kind() === 'eof') break;
      out.push(this.small());
    }
    const t = this.peek();
    if (t.kind === 'newline') {
      this.next();
      return out;
    }
    if (t.kind === 'eof') return out;
    const last = out[out.length - 1];
    if (last?.t === 'expr' && last.e.t === 'name' && last.e.id === 'print' && this.startsExpr()) {
      throw syntaxError("Missing parentheses in call to 'print'. Did you mean print(...)?", last.line);
    }
    throw this.invalid(t);
  }

  block(what: string, headerLine: number): Stmt[] {
    if (!this.isOp(':')) throw syntaxError("expected ':'", this.peek().line);
    this.next();
    if (this.kind() !== 'newline') return this.simpleLine();
    this.next();
    const t = this.peek();
    if (t.kind !== 'indent') {
      const line = t.kind === 'eof' ? headerLine + 1 : t.line;
      throw new PyError('IndentationError', `expected an indented block after ${what} on line ${String(headerLine)}`, line);
    }
    this.next();
    const body: Stmt[] = [];
    while (this.kind() !== 'dedent' && this.kind() !== 'eof') body.push(...this.statement());
    if (this.kind() === 'dedent') this.next();
    return body;
  }

  headerTest(): Expr {
    const e = this.test();
    if (this.isOp('=')) throw syntaxError("invalid syntax. Maybe you meant '==' or ':=' instead of '='?", this.peek().line);
    return e;
  }

  ifStmt(kw: 'if' | 'elif'): Stmt {
    const line = this.next().line;
    const test = this.headerTest();
    const body = this.block(`'${kw}' statement`, line);
    let orelse: Stmt[] = [];
    if (this.isKw('elif')) orelse = [this.ifStmt('elif')];
    else if (this.isKw('else')) {
      const el = this.next().line;
      orelse = this.block("'else' statement", el);
    }
    return { t: 'if', line, test, body, orelse, elif: kw === 'elif' };
  }

  loopBody(what: string, line: number): Stmt[] {
    this.loopDepth++;
    try {
      return this.block(what, line);
    } finally {
      this.loopDepth--;
    }
  }

  elseBlock(): Stmt[] {
    if (!this.isKw('else')) return [];
    const el = this.next().line;
    return this.block("'else' statement", el);
  }

  whileStmt(): Stmt {
    const line = this.next().line;
    const test = this.headerTest();
    const body = this.loopBody("'while' statement", line);
    return { t: 'while', line, test, body, orelse: this.elseBlock() };
  }

  forStmt(): Stmt {
    const line = this.next().line;
    const target = this.targetList();
    this.validateTarget(target, 'for');
    if (!this.isKw('in')) throw this.invalid();
    this.next();
    const iter = this.testList();
    const body = this.loopBody("'for' statement", line);
    return { t: 'for', line, target, iter, body, orelse: this.elseBlock() };
  }

  defStmt(): Stmt {
    const line = this.next().line;
    const nameTok = this.next();
    if (nameTok.kind !== 'name' || KEYWORDS.has(nameTok.value)) throw this.invalid(nameTok);
    if (!this.isOp('(')) throw syntaxError("expected '('", this.peek().line);
    this.next();
    const params = this.params(')');
    this.expectOp(')');
    if (this.isOp('->')) {
      this.next();
      this.test();
    }
    const savedLoop = this.loopDepth;
    this.loopDepth = 0;
    this.funcDepth++;
    let body: Stmt[];
    try {
      body = this.block('function definition', line);
    } finally {
      this.funcDepth--;
      this.loopDepth = savedLoop;
    }
    const endLine = lastLine(body, line);
    return { t: 'def', line, name: nameTok.value, params, body, endLine };
  }

  classStmt(): Stmt {
    const line = this.next().line;
    const nameTok = this.next();
    if (nameTok.kind !== 'name' || KEYWORDS.has(nameTok.value)) throw this.invalid(nameTok);
    const bases: Expr[] = [];
    if (this.isOp('(')) {
      this.next();
      while (!this.isOp(')')) {
        const t = this.peek();
        if (t.kind === 'name' && this.isOp('=', 1)) throw new LabStop('unsupported', 'class keywords (metaclass=…)', t.line);
        if (!this.startsExpr()) throw this.invalid();
        bases.push(this.test());
        if (this.isOp(',')) this.next();
        else if (!this.isOp(')')) throw this.invalid();
      }
      this.expectOp(')');
    }
    const savedLoop = this.loopDepth;
    const savedFunc = this.funcDepth;
    this.loopDepth = 0;
    this.funcDepth = 0;
    let body: Stmt[];
    try {
      body = this.block('class definition', line);
    } finally {
      this.loopDepth = savedLoop;
      this.funcDepth = savedFunc;
    }
    return { t: 'class', line, name: nameTok.value, bases, body };
  }

  ident(): string {
    const n = this.next();
    if (n.kind !== 'name' || KEYWORDS.has(n.value)) throw this.invalid(n);
    return n.value;
  }

  /** A dotted module name: `a` or `a.b.c`. */
  dotted(): string {
    let name = this.ident();
    while (this.isOp('.')) {
      this.next();
      name += `.${this.ident()}`;
    }
    return name;
  }

  importStmt(line: number): Stmt {
    this.next();
    const names: { module: string; asname: string | null }[] = [];
    for (;;) {
      const module = this.dotted();
      let asname: string | null = null;
      if (this.isKw('as')) {
        this.next();
        asname = this.ident();
      }
      names.push({ module, asname });
      if (!this.isOp(',')) break;
      this.next();
    }
    return { t: 'import', line, names };
  }

  fromStmt(line: number): Stmt {
    this.next();
    if (this.isOp('.') || this.isOp('...')) throw new LabStop('unsupported', 'relative imports', line);
    const module = this.dotted();
    if (!this.isKw('import')) throw this.invalid();
    this.next();
    if (this.isOp('*')) {
      this.next();
      return { t: 'from', line, module, names: null };
    }
    const paren = this.isOp('(');
    if (paren) this.next();
    const names: { name: string; asname: string | null }[] = [];
    for (;;) {
      const name = this.ident();
      let asname: string | null = null;
      if (this.isKw('as')) {
        this.next();
        asname = this.ident();
      }
      names.push({ name, asname });
      if (!this.isOp(',')) break;
      this.next();
      if (paren && this.isOp(')')) break;
      if (!paren && (this.kind() === 'newline' || this.kind() === 'eof')) throw syntaxError('trailing comma not allowed without surrounding parentheses', line);
    }
    if (paren) this.expectOp(')');
    return { t: 'from', line, module, names };
  }

  params(close: string): Param[] {
    const out: Param[] = [];
    let sawDefault = false;
    while (!this.isOp(close)) {
      const t = this.peek();
      if (this.isOp('*') || this.isOp('**') || this.isOp('/')) throw new LabStop('unsupported', 'starred parameters (*args, **kwargs)', t.line);
      if (t.kind !== 'name' || KEYWORDS.has(t.value)) throw this.invalid(t);
      this.next();
      if (close === ')' && this.isOp(':')) {
        this.next();
        this.test();
      }
      let def: Expr | null = null;
      if (this.isOp('=')) {
        this.next();
        def = this.test();
        sawDefault = true;
      } else if (sawDefault) throw syntaxError('parameter without a default follows parameter with a default', t.line);
      if (out.some((p) => p.name === t.value)) throw syntaxError(`duplicate argument '${t.value}' in function definition`, t.line);
      out.push({ name: t.value, default: def });
      if (this.isOp(',')) this.next();
      else if (!this.isOp(close)) throw this.invalid();
    }
    return out;
  }

  tryStmt(): Stmt {
    const line = this.next().line;
    const body = this.block("'try' statement", line);
    const handlers: Handler[] = [];
    while (this.isKw('except')) {
      const hl = this.next().line;
      let types: Expr | null = null;
      let name: string | null = null;
      if (!this.isOp(':')) {
        if (this.isOp('*')) throw new LabStop('unsupported', 'except*', hl);
        types = this.test();
        if (this.isOp(',')) throw syntaxError('multiple exception types must be parenthesized', hl);
        if (this.isKw('as')) {
          this.next();
          const n = this.next();
          if (n.kind !== 'name' || KEYWORDS.has(n.value)) throw this.invalid(n);
          name = n.value;
        }
      }
      handlers.push({ line: hl, types, name, body: this.block("'except' statement", hl) });
    }
    const orelse = handlers.length > 0 ? this.elseBlock() : [];
    let finalbody: Stmt[] = [];
    if (this.isKw('finally')) {
      const fl = this.next().line;
      finalbody = this.block("'finally' statement", fl);
    }
    if (handlers.length === 0 && finalbody.length === 0) throw syntaxError("expected 'except' or 'finally' block", this.peek().line);
    return { t: 'try', line, body, handlers, orelse, finalbody };
  }

  small(): Stmt {
    const t = this.peek();
    const line = t.line;
    if (t.kind === 'name') {
      switch (t.value) {
        case 'pass':
          this.next();
          return { t: 'pass', line };
        case 'break':
          this.next();
          if (this.loopDepth === 0) throw syntaxError("'break' outside loop", line);
          return { t: 'break', line };
        case 'continue':
          this.next();
          if (this.loopDepth === 0) throw syntaxError("'continue' not properly in loop", line);
          return { t: 'continue', line };
        case 'return': {
          this.next();
          if (this.funcDepth === 0) throw syntaxError("'return' outside function", line);
          const value = this.startsExpr() ? this.testList() : null;
          return { t: 'return', line, value };
        }
        case 'raise': {
          this.next();
          const exc = this.startsExpr() ? this.test() : null;
          if (this.isKw('from')) throw new LabStop('unsupported', 'raise … from', line);
          return { t: 'raise', line, exc };
        }
        case 'global': {
          this.next();
          const names: string[] = [];
          for (;;) {
            const n = this.next();
            if (n.kind !== 'name' || KEYWORDS.has(n.value)) throw this.invalid(n);
            names.push(n.value);
            if (!this.isOp(',')) break;
            this.next();
          }
          return { t: 'global', line, names };
        }
        case 'nonlocal':
          throw new LabStop('unsupported', 'nonlocal', line);
        case 'import':
          return this.importStmt(line);
        case 'from':
          return this.fromStmt(line);
        case 'yield':
          throw new LabStop('unsupported', 'generators (yield)', line);
        case 'del': {
          this.next();
          const targets: Expr[] = [];
          for (;;) {
            const e = this.bitOr();
            this.validateTarget(e, 'del');
            targets.push(e);
            if (!this.isOp(',')) break;
            this.next();
          }
          return { t: 'del', line, targets };
        }
        case 'assert': {
          this.next();
          const test = this.test();
          let msg: Expr | null = null;
          if (this.isOp(',')) {
            this.next();
            msg = this.test();
          }
          return { t: 'assert', line, test, msg };
        }
        default:
          break;
      }
    }
    if (!this.startsExpr()) {
      if (this.isOp('*')) throw new LabStop('unsupported', 'starred assignment (*rest)', line);
      throw this.invalid();
    }
    const e = this.testList();
    if (this.isOp('=')) {
      const targets: Expr[] = [e];
      let value: Expr = e;
      while (this.isOp('=')) {
        this.next();
        if (!this.startsExpr()) throw this.invalid();
        value = this.testList();
        if (this.isOp('=')) targets.push(value);
      }
      for (const tg of targets) this.validateTarget(tg, 'assign');
      return { t: 'assign', line, targets, value };
    }
    const op = this.peek();
    if (op.kind === 'op' && AUG_OPS.has(op.value)) {
      this.validateTarget(e, 'aug');
      this.next();
      const value = this.testList();
      return { t: 'aug', line, target: e, op: op.value.slice(0, -1), value };
    }
    if (this.isOp(':') && (e.t === 'name' || e.t === 'sub' || e.t === 'attr')) {
      this.next();
      this.test();
      if (this.isOp('=')) {
        this.next();
        const value = this.testList();
        return { t: 'assign', line, targets: [e], value };
      }
      return { t: 'pass', line };
    }
    if (this.isOp(':=')) throw new LabStop('unsupported', 'the walrus operator (:=)', line);
    return { t: 'expr', line, e };
  }

  validateTarget(e: Expr, ctx: 'assign' | 'aug' | 'for' | 'del'): void {
    const hint = ctx === 'assign' ? " here. Maybe you meant '==' instead of '='?" : '';
    switch (e.t) {
      case 'name':
      case 'sub':
      case 'attr':
        return;
      case 'tuple':
      case 'list':
        if (ctx === 'aug') throw syntaxError(`'${e.t}' is an illegal expression for augmented assignment`, e.line);
        for (const it of e.items) this.validateTarget(it, ctx);
        return;
      case 'const':
        throw syntaxError(`cannot ${ctx === 'del' ? 'delete' : 'assign to'} ${e.v}`, e.line);
      case 'int':
      case 'float':
      case 'str':
      case 'fstr':
        if (ctx === 'aug') throw syntaxError("'literal' is an illegal expression for augmented assignment", e.line);
        throw syntaxError(`cannot ${ctx === 'del' ? 'delete' : 'assign to'} literal${hint}`, e.line);
      case 'call':
        if (ctx === 'aug') throw syntaxError("'function call' is an illegal expression for augmented assignment", e.line);
        throw syntaxError(`cannot ${ctx === 'del' ? 'delete' : 'assign to'} function call${hint}`, e.line);
      default:
        if (ctx === 'aug') throw syntaxError("'expression' is an illegal expression for augmented assignment", e.line);
        throw syntaxError(`cannot ${ctx === 'del' ? 'delete' : 'assign to'} expression${hint}`, e.line);
    }
  }

  // ---------------------------------------------------------------- expressions

  /** Comma-separated targets of a `for` (no `in` comparison). */
  targetList(): Expr {
    const line = this.peek().line;
    if (this.isOp('*')) throw new LabStop('unsupported', 'starred assignment (*rest)', line);
    const first = this.bitOr();
    if (!this.isOp(',')) return first;
    const items = [first];
    while (this.isOp(',')) {
      this.next();
      if (this.isKw('in') || this.isOp('=')) break;
      items.push(this.bitOr());
    }
    return { t: 'tuple', line, items, parens: false };
  }

  testList(): Expr {
    const line = this.peek().line;
    const first = this.test();
    if (!this.isOp(',')) return first;
    const items = [first];
    while (this.isOp(',')) {
      this.next();
      if (!this.startsExpr()) break;
      items.push(this.test());
    }
    return { t: 'tuple', line, items, parens: false };
  }

  test(): Expr {
    if (this.isKw('lambda')) return this.lambda();
    const line = this.peek().line;
    const e = this.orTest();
    if (!this.isKw('if')) return e;
    // A conditional expression, unless this `if` is a comprehension filter (handled by the caller).
    this.next();
    const cond = this.orTest();
    if (!this.isKw('else')) throw syntaxError("expected 'else' after 'if' expression", this.peek().line);
    this.next();
    const orelse = this.test();
    return { t: 'ifexp', line, test: cond, body: e, orelse };
  }

  lambda(): Expr {
    const line = this.next().line;
    const params = this.params(':');
    this.expectOp(':');
    const body = this.test();
    return { t: 'lambda', line, params, body };
  }

  orTest(): Expr {
    const line = this.peek().line;
    const first = this.andTest();
    if (!this.isKw('or')) return first;
    const values = [first];
    while (this.isKw('or')) {
      this.next();
      values.push(this.andTest());
    }
    return { t: 'bool', line, op: 'or', values };
  }

  andTest(): Expr {
    const line = this.peek().line;
    const first = this.notTest();
    if (!this.isKw('and')) return first;
    const values = [first];
    while (this.isKw('and')) {
      this.next();
      values.push(this.notTest());
    }
    return { t: 'bool', line, op: 'and', values };
  }

  notTest(): Expr {
    if (this.isKw('not')) {
      const line = this.next().line;
      return { t: 'unary', line, op: 'not', e: this.notTest() };
    }
    return this.comparison();
  }

  comparison(): Expr {
    const line = this.peek().line;
    const left = this.bitOr();
    const ops: string[] = [];
    const rights: Expr[] = [];
    for (;;) {
      const t = this.peek();
      let op: string | null = null;
      if (t.kind === 'op' && CMP_OPS.has(t.value)) {
        this.next();
        op = t.value;
      } else if (this.isKw('in')) {
        this.next();
        op = 'in';
      } else if (this.isKw('not') && this.isKw('in', 1)) {
        this.next();
        this.next();
        op = 'not in';
      } else if (this.isKw('is')) {
        this.next();
        if (this.isKw('not')) {
          this.next();
          op = 'is not';
        } else op = 'is';
      }
      if (op === null) break;
      ops.push(op);
      rights.push(this.bitOr());
    }
    return ops.length === 0 ? left : { t: 'cmp', line, left, ops, rights };
  }

  binary(next: () => Expr, ops: readonly string[]): Expr {
    let l = next();
    for (;;) {
      const t = this.peek();
      if (t.kind !== 'op' || !ops.includes(t.value)) return l;
      this.next();
      const r = next();
      l = { t: 'bin', line: t.line, op: t.value, l, r };
    }
  }

  bitOr(): Expr {
    return this.binary(() => this.bitXor(), ['|']);
  }
  bitXor(): Expr {
    return this.binary(() => this.bitAnd(), ['^']);
  }
  bitAnd(): Expr {
    return this.binary(() => this.shift(), ['&']);
  }
  shift(): Expr {
    return this.binary(() => this.arith(), ['<<', '>>']);
  }
  arith(): Expr {
    return this.binary(() => this.term(), ['+', '-']);
  }
  term(): Expr {
    return this.binary(() => this.factor(), ['*', '/', '//', '%', '@']);
  }

  factor(): Expr {
    const t = this.peek();
    if (t.kind === 'op' && (t.value === '-' || t.value === '+' || t.value === '~')) {
      this.next();
      const e = this.factor();
      return { t: 'unary', line: t.line, op: t.value, e };
    }
    return this.power();
  }

  power(): Expr {
    const base = this.primary();
    if (this.isOp('**')) {
      const t = this.next();
      return { t: 'bin', line: t.line, op: '**', l: base, r: this.factor() };
    }
    return base;
  }

  primary(): Expr {
    let e = this.atom();
    for (;;) {
      if (this.isOp('(')) {
        const t = this.next();
        e = this.call(e, t.line);
      } else if (this.isOp('[')) {
        const t = this.next();
        const index = this.subscript();
        this.expectOp(']');
        e = { t: 'sub', line: t.line, obj: e, index };
      } else if (this.isOp('.')) {
        this.next();
        const n = this.next();
        if (n.kind !== 'name') throw this.invalid(n);
        e = { t: 'attr', line: n.line, obj: e, name: n.value };
      } else return e;
    }
  }

  missingComma(): never {
    throw syntaxError('invalid syntax. Perhaps you forgot a comma?', this.peek().line);
  }

  call(fn: Expr, line: number): Expr {
    const args: Expr[] = [];
    const kwargs: { name: string; value: Expr }[] = [];
    while (!this.isOp(')')) {
      if (this.isOp('**')) throw new LabStop('unsupported', 'keyword unpacking (**kwargs)', this.peek().line);
      const t = this.peek();
      if (this.isOp('*')) {
        this.next();
        if (kwargs.length > 0) throw new LabStop('unsupported', 'starred arguments after keywords', t.line);
        args.push({ t: 'star', line: t.line, e: this.test() });
        if (this.isOp(',')) {
          this.next();
          continue;
        }
        if (this.isOp(')')) break;
        throw this.invalid();
      }
      if (t.kind === 'name' && this.isOp('=', 1)) {
        if (KEYWORDS.has(t.value)) throw this.invalid(t);
        this.next();
        this.next();
        if (kwargs.some((k) => k.name === t.value)) throw syntaxError(`keyword argument repeated: ${t.value}`, t.line);
        kwargs.push({ name: t.value, value: this.test() });
      } else {
        if (!this.startsExpr()) throw this.invalid();
        const a = this.test();
        if (this.isKw('for')) {
          const gens = this.compFor();
          args.push({ t: 'listcomp', line: a.line, elt: a, gens, gen: true });
        } else {
          if (kwargs.length > 0) throw syntaxError('positional argument follows keyword argument', a.line);
          args.push(a);
        }
      }
      if (this.isOp(',')) {
        this.next();
        continue;
      }
      if (this.isOp(')')) break;
      if (this.startsExpr()) this.missingComma();
      throw this.invalid();
    }
    this.expectOp(')');
    return { t: 'call', line, fn, args, kwargs };
  }

  subscript(): Expr {
    const line = this.peek().line;
    const first = this.sliceItem();
    if (!this.isOp(',')) return first;
    const items = [first];
    while (this.isOp(',')) {
      this.next();
      if (this.isOp(']')) break;
      items.push(this.sliceItem());
    }
    return { t: 'tuple', line, items, parens: false };
  }

  sliceItem(): Expr {
    const line = this.peek().line;
    let lower: Expr | null = null;
    if (!this.isOp(':')) {
      lower = this.test();
      if (!this.isOp(':')) return lower;
    }
    this.next();
    let upper: Expr | null = null;
    let step: Expr | null = null;
    if (!this.isOp(':') && !this.isOp(']') && !this.isOp(',')) upper = this.test();
    if (this.isOp(':')) {
      this.next();
      if (!this.isOp(']') && !this.isOp(',')) step = this.test();
    }
    return { t: 'slice', line, lower, upper, step };
  }

  compFor(): Gen[] {
    const gens: Gen[] = [];
    while (this.isKw('for')) {
      this.next();
      const target = this.targetList();
      this.validateTarget(target, 'for');
      if (!this.isKw('in')) throw this.invalid();
      this.next();
      const iter = this.orTest();
      const ifs: Expr[] = [];
      while (this.isKw('if')) {
        this.next();
        ifs.push(this.orTest());
      }
      gens.push({ target, iter, ifs });
    }
    return gens;
  }

  atom(): Expr {
    const t = this.peek();
    const line = t.line;
    switch (t.kind) {
      case 'int':
        this.next();
        return { t: 'int', line, v: t.int ?? 0n };
      case 'float':
        this.next();
        return { t: 'float', line, v: t.float ?? 0 };
      case 'str':
        return this.strings();
      case 'name':
        if (t.value === 'True' || t.value === 'False' || t.value === 'None') {
          this.next();
          return { t: 'const', line, v: t.value };
        }
        if (t.value === 'yield') throw new LabStop('unsupported', 'generators (yield)', line);
        if (t.value === 'await') throw new LabStop('unsupported', 'async code', line);
        if (KEYWORDS.has(t.value)) throw this.invalid(t);
        this.next();
        return { t: 'name', line, id: t.value };
      case 'op':
        if (t.value === '(') return this.parens();
        if (t.value === '[') return this.listDisplay();
        if (t.value === '{') return this.dictDisplay();
        throw this.invalid(t);
      default:
        throw this.invalid(t);
    }
  }

  parens(): Expr {
    const line = this.next().line;
    if (this.isOp(')')) {
      this.next();
      return { t: 'tuple', line, items: [], parens: true };
    }
    if (this.isOp('*')) throw new LabStop('unsupported', 'starred expressions (*x)', line);
    if (this.isKw('yield')) throw new LabStop('unsupported', 'generators (yield)', line);
    const first = this.test();
    if (this.isKw('for')) {
      const gens = this.compFor();
      this.expectOp(')');
      return { t: 'listcomp', line, elt: first, gens, gen: true };
    }
    if (this.isOp(':=')) throw new LabStop('unsupported', 'the walrus operator (:=)', line);
    if (this.isOp(')')) {
      this.next();
      return first.t === 'tuple' ? { ...first, parens: true } : first;
    }
    if (!this.isOp(',')) {
      if (this.startsExpr()) this.missingComma();
      throw this.invalid();
    }
    const items = [first];
    while (this.isOp(',')) {
      this.next();
      if (this.isOp(')')) break;
      items.push(this.test());
      if (!this.isOp(',') && !this.isOp(')')) {
        if (this.startsExpr()) this.missingComma();
        throw this.invalid();
      }
    }
    this.expectOp(')');
    return { t: 'tuple', line, items, parens: true };
  }

  listDisplay(): Expr {
    const line = this.next().line;
    const items: Expr[] = [];
    if (this.isOp(']')) {
      this.next();
      return { t: 'list', line, items };
    }
    if (this.isOp('*')) throw new LabStop('unsupported', 'starred expressions (*x)', line);
    const first = this.test();
    if (this.isKw('for')) {
      const gens = this.compFor();
      this.expectOp(']');
      return { t: 'listcomp', line, elt: first, gens, gen: false };
    }
    items.push(first);
    for (;;) {
      if (this.isOp(']')) break;
      if (!this.isOp(',')) {
        if (this.startsExpr()) this.missingComma();
        throw this.invalid();
      }
      this.next();
      if (this.isOp(']')) break;
      items.push(this.test());
    }
    this.expectOp(']');
    return { t: 'list', line, items };
  }

  dictDisplay(): Expr {
    const line = this.next().line;
    const keys: Expr[] = [];
    const values: Expr[] = [];
    if (this.isOp('}')) {
      this.next();
      return { t: 'dict', line, keys, values };
    }
    if (this.isOp('**')) throw new LabStop('unsupported', 'dict unpacking (**d)', line);
    const k0 = this.test();
    if (!this.isOp(':')) throw new LabStop('unsupported', 'sets', line);
    this.next();
    const v0 = this.test();
    if (this.isKw('for')) {
      const gens = this.compFor();
      this.expectOp('}');
      return { t: 'dictcomp', line, key: k0, value: v0, gens };
    }
    keys.push(k0);
    values.push(v0);
    for (;;) {
      if (this.isOp('}')) break;
      if (!this.isOp(',')) {
        if (this.startsExpr()) this.missingComma();
        throw this.invalid();
      }
      this.next();
      if (this.isOp('}')) break;
      keys.push(this.test());
      if (!this.isOp(':')) throw syntaxError("':' expected after dictionary key", this.peek().line);
      this.next();
      values.push(this.test());
    }
    this.expectOp('}');
    return { t: 'dict', line, keys, values };
  }

  /** One or more adjacent string literals (implicit concatenation), f-strings included. */
  strings(): Expr {
    const line = this.peek().line;
    const parts: FPart[] = [];
    let anyF = false;
    while (this.kind() === 'str') {
      const t = this.next();
      if (t.fbody !== undefined) {
        anyF = true;
        parts.push(...parseFString(t.fbody, t.raw === true, t.line));
      } else parts.push(t.value);
    }
    if (!anyF) return { t: 'str', line, v: parts.join('') };
    const merged: FPart[] = [];
    for (const p of parts) {
      const last = merged[merged.length - 1];
      if (typeof p === 'string' && typeof last === 'string') merged[merged.length - 1] = last + p;
      else merged.push(p);
    }
    return { t: 'fstr', line, parts: merged };
  }

  /** Expression mode (f-string fields): a test list then the end. */
  exprOnly(): Expr {
    const e = this.testList();
    if (this.isOp('=')) throw this.invalid();
    while (this.kind() === 'newline') this.next();
    if (this.kind() !== 'eof') throw this.invalid();
    return e;
  }
}

function lastLine(body: readonly Stmt[], fallback: number): number {
  const last = body[body.length - 1];
  if (!last) return fallback;
  const nested = 'body' in last ? lastLine(last.body, last.line) : last.line;
  return Math.max(last.line, nested);
}

function fsyntax(msg: string, line: number): PyError {
  return syntaxError(`f-string: ${msg}`, line);
}

/** Splits an f-string body into literal text and replacement fields. */
export function parseFString(body: string, raw: boolean, line: number): FPart[] {
  const parts: FPart[] = [];
  let lit = '';
  const flush = () => {
    if (lit !== '') parts.push(raw ? lit : decodeEscapes(lit));
    lit = '';
  };
  let i = 0;
  while (i < body.length) {
    const ch = body[i] ?? '';
    if (ch === '{' && body[i + 1] === '{') {
      lit += '{';
      i += 2;
      continue;
    }
    if (ch === '}' && body[i + 1] === '}') {
      lit += '}';
      i += 2;
      continue;
    }
    if (ch === '}') throw fsyntax("single '}' is not allowed", line);
    if (ch !== '{') {
      lit += ch;
      i++;
      continue;
    }
    flush();
    const field = readField(body, i + 1, line);
    parts.push(field.part);
    i = field.end;
  }
  flush();
  return parts;
}

function readField(body: string, start: number, line: number): { part: FPart; end: number } {
  let depth = 0;
  let i = start;
  let quote: string | null = null;
  let exprEnd = -1;
  let debug = false;
  for (; i < body.length; i++) {
    const ch = body[i] ?? '';
    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if ((ch === ')' || ch === ']' || ch === '}') && depth > 0) depth--;
    else if (depth === 0) {
      const n = body[i + 1] ?? '';
      if (ch === '}' || ch === ':' || (ch === '!' && n !== '=')) {
        exprEnd = i;
        break;
      }
      if (ch === '=' && n !== '=' && !['=', '!', '<', '>'].includes(body[i - 1] ?? '')) {
        const after = body.slice(i + 1).trimStart()[0] ?? '';
        if (after === '}' || after === '!' || after === ':') {
          debug = true;
          exprEnd = i;
          break;
        }
      }
    }
  }
  if (exprEnd < 0) throw fsyntax("expecting '}'", line);
  const exprText = body.slice(start, exprEnd);
  if (exprText.trim() === '') throw fsyntax(`valid expression required before '${body[exprEnd] ?? '}'}'`, line);
  const expr = parseExpression(exprText, line);
  i = exprEnd;
  if (debug) {
    i++;
    while (body[i] === ' ') i++;
  }
  const debugText = debug ? body.slice(start, i) : null;
  let conv: 'r' | 's' | 'a' | null = null;
  if (body[i] === '!') {
    const c = body[i + 1] ?? '';
    if (c !== 'r' && c !== 's' && c !== 'a') throw fsyntax("invalid conversion character: expected 's', 'r', or 'a'", line);
    conv = c;
    i += 2;
  }
  let spec: FPart[] | null = null;
  if (body[i] === ':') {
    let d = 0;
    let j = i + 1;
    for (; j < body.length; j++) {
      const ch = body[j];
      if (ch === '{') d++;
      else if (ch === '}') {
        if (d === 0) break;
        d--;
      }
    }
    spec = parseFString(body.slice(i + 1, j), true, line);
    i = j;
  }
  if (body[i] !== '}') throw fsyntax("expecting '}'", line);
  return { part: { expr, conv: conv ?? (debug && spec === null ? 'r' : null), spec, debug: debugText }, end: i + 1 };
}

/** Parses one expression (used for f-string fields). Lines are shifted to `line`. */
export function parseExpression(text: string, line = 1): Expr {
  const toks = tokenize(`(${text.trim()})`).map((t) => ({ ...t, line: t.line + line - 1 }));
  for (const t of toks) if (t.error) t.error.line = t.line;
  const p = new Parser(toks);
  return p.exprOnly();
}

/** Parses a whole program. Throws PyError (SyntaxError / IndentationError) or LabStop. */
export function parse(src: string): Module {
  const toks = tokenize(src);
  try {
    return new Parser(toks).module();
  } catch (e) {
    // Like CPython, a tokenizer error anywhere in the file wins over a parser error.
    const lexical = toks.find((t) => t.kind === 'error')?.error;
    if (e instanceof PyError && lexical !== undefined && lexical !== e) throw lexical;
    throw e;
  }
}
