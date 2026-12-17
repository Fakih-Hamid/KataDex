/**
 * Recursive-descent / Pratt parser for the lab's SQL subset. Produces a small AST; every expression keeps its
 * source text so the pipeline can label stages with what the learner wrote. Anything outside the subset fails
 * with "not in this lab: …" instead of a confusing syntax error.
 */
import { SqlError, closest } from './errors.ts';
import { tokenize, type Token } from './lexer.ts';
import type { Value } from './types.ts';

export type Expr =
  | { readonly k: 'lit'; readonly v: Value; readonly text: string }
  | { readonly k: 'col'; readonly table: string | null; readonly name: string; readonly text: string; readonly quoted: boolean }
  | { readonly k: 'unary'; readonly op: '-' | '+' | 'NOT'; readonly e: Expr; readonly text: string }
  | { readonly k: 'bin'; readonly op: string; readonly l: Expr; readonly r: Expr; readonly text: string }
  | { readonly k: 'is'; readonly e: Expr; readonly not: boolean; readonly r: Expr; readonly text: string }
  | { readonly k: 'in'; readonly e: Expr; readonly not: boolean; readonly list: readonly Expr[]; readonly text: string }
  | { readonly k: 'insub'; readonly e: Expr; readonly not: boolean; readonly q: Select; readonly text: string }
  | { readonly k: 'between'; readonly e: Expr; readonly not: boolean; readonly lo: Expr; readonly hi: Expr; readonly text: string }
  | { readonly k: 'like'; readonly e: Expr; readonly not: boolean; readonly pat: Expr; readonly text: string }
  | { readonly k: 'case'; readonly base: Expr | null; readonly whens: readonly { when: Expr; then: Expr }[]; readonly else: Expr | null; readonly text: string }
  | { readonly k: 'fn'; readonly name: string; readonly args: readonly Expr[]; readonly distinct: boolean; readonly star: boolean; readonly text: string }
  | { readonly k: 'sub'; readonly q: Select; readonly text: string }
  | { readonly k: 'exists'; readonly not: boolean; readonly q: Select; readonly text: string };

export type SelectItem = { readonly kind: 'star'; readonly table: string | null; readonly text: string } | { readonly kind: 'expr'; readonly expr: Expr; readonly alias: string | null; readonly text: string };

export interface TableRef {
  readonly table: string;
  readonly alias: string | null;
}

export type JoinType = 'inner' | 'left' | 'right' | 'full' | 'cross';

export interface JoinClause extends TableRef {
  readonly type: JoinType;
  readonly on: Expr | null;
}

export interface Cte {
  readonly name: string;
  readonly columns: readonly string[] | null;
  readonly q: Select;
}

export interface Select {
  readonly with: readonly Cte[];
  readonly distinct: boolean;
  readonly items: readonly SelectItem[];
  readonly from: TableRef | null;
  readonly joins: readonly JoinClause[];
  readonly where: Expr | null;
  readonly groupBy: readonly Expr[];
  readonly having: Expr | null;
  readonly orderBy: readonly { readonly expr: Expr; readonly desc: boolean; readonly text: string }[];
  readonly limit: Expr | null;
  readonly offset: Expr | null;
  /**
   * Further SELECTs combined with this one, left to right (UNION / UNION ALL / INTERSECT / EXCEPT). When present,
   * `orderBy`, `limit` and `offset` apply to the combined result, and the fields above describe the first SELECT.
   */
  readonly compound: readonly CompoundArm[];
  readonly text: string;
}

export type CompoundOp = 'union' | 'intersect' | 'except';

export interface CompoundArm {
  readonly op: CompoundOp;
  /** UNION ALL keeps duplicates. */
  readonly all: boolean;
  /** A plain SELECT: no WITH, ORDER BY, LIMIT or further arms. */
  readonly q: Select;
}

type Core = Pick<Select, 'distinct' | 'items' | 'from' | 'joins' | 'where' | 'groupBy' | 'having'>;

export type Statement =
  | { readonly k: 'select'; readonly q: Select; readonly text: string }
  | { readonly k: 'insert'; readonly table: string; readonly columns: readonly string[] | null; readonly rows: readonly (readonly Expr[])[] | null; readonly select: Select | null; readonly text: string }
  | { readonly k: 'update'; readonly table: string; readonly sets: readonly { col: string; expr: Expr }[]; readonly where: Expr | null; readonly text: string }
  | { readonly k: 'delete'; readonly table: string; readonly where: Expr | null; readonly text: string }
  | { readonly k: 'begin' | 'commit' | 'rollback'; readonly text: string };

const STATEMENT_WORDS = ['SELECT', 'WITH', 'INSERT', 'UPDATE', 'DELETE', 'BEGIN', 'COMMIT', 'ROLLBACK', 'FROM', 'WHERE', 'GROUP', 'ORDER', 'HAVING', 'LIMIT', 'JOIN', 'VALUES', 'INTO', 'SET', 'DISTINCT', 'BETWEEN', 'LIKE'];

const UNSUPPORTED_HINT: Record<string, string> = {
  NATURAL: 'Write the condition yourself with JOIN … ON.',
  USING: 'Write the condition yourself: ON a.col = b.col.',
  INTERSECT: 'Only INTERSECT without ALL is part of this lab.',
  EXCEPT: 'Only EXCEPT without ALL is part of this lab.',
  CREATE: 'The lab tables are fixed: teams, users, devices, tickets.',
  DROP: 'The lab tables are fixed: teams, users, devices, tickets.',
  ALTER: 'The lab tables are fixed: teams, users, devices, tickets.',
  OVER: 'Window functions are not part of this lab.',
  RECURSIVE: 'Only plain (non-recursive) WITH is part of this lab.',
};

function unsupported(what: string): SqlError {
  return new SqlError('unsupported', `not in this lab: ${what}`, UNSUPPORTED_HINT[what.split(' ')[0] ?? ''] ?? null);
}

class Parser {
  private i = 0;
  private readonly src: string;
  private readonly toks: readonly Token[];
  constructor(src: string, toks: readonly Token[]) {
    this.src = src;
    this.toks = toks;
  }

  private peek(o = 0): Token {
    return this.toks[Math.min(this.i + o, this.toks.length - 1)] as Token;
  }
  private next(): Token {
    const t = this.peek();
    if (this.i < this.toks.length - 1) this.i++;
    return t;
  }
  private isKw(v: string, o = 0): boolean {
    const t = this.peek(o);
    return t.type === 'kw' && t.value === v;
  }
  private isOp(v: string, o = 0): boolean {
    const t = this.peek(o);
    return t.type === 'op' && t.value === v;
  }
  private eatKw(v: string): boolean {
    if (this.isKw(v)) {
      this.next();
      return true;
    }
    return false;
  }
  private eatOp(v: string): boolean {
    if (this.isOp(v)) {
      this.next();
      return true;
    }
    return false;
  }
  private textFrom(startIdx: number): string {
    const a = this.toks[startIdx];
    const b = this.toks[Math.max(startIdx, this.i - 1)];
    if (a === undefined || b === undefined) return '';
    return this.src.slice(a.start, b.end);
  }

  /** The SQLite-style syntax error for the current token, with a typo hint when one fits. */
  fail(): SqlError {
    const t = this.peek();
    if (t.type === 'eof' || t.type === 'semi') {
      if (t.type === 'eof') return new SqlError('incomplete', 'incomplete input', 'The statement stops too early: something is missing at the end.');
    }
    if (t.type === 'kw' && UNSUPPORTED_HINT[t.value] !== undefined) {
      return unsupported(t.value);
    }
    let hint: string | null = null;
    if (t.type === 'id') {
      const guess = closest(t.value, STATEMENT_WORDS);
      if (guess !== null && guess.toLowerCase() !== t.value.toLowerCase()) hint = `Did you mean ${guess}?`;
    }
    if (hint === null && t.type === 'kw' && t.value === 'FROM' && this.isOp(',', -1)) hint = 'Remove the comma before FROM.';
    if (hint === null && t.type === 'op' && t.value === ',' && this.isOp(',', -1)) hint = 'Two commas in a row: a column is missing.';
    return new SqlError('syntax', `near "${t.raw}": syntax error`, hint);
  }

  private expectKw(v: string): void {
    if (!this.eatKw(v)) throw this.fail();
  }
  private expectOp(v: string): void {
    if (!this.eatOp(v)) throw this.fail();
  }
  private ident(): string {
    const t = this.peek();
    if (t.type === 'id') {
      this.next();
      return t.value;
    }
    throw this.fail();
  }

  script(): Statement[] {
    const out: Statement[] = [];
    for (;;) {
      while (this.peek().type === 'semi') this.next();
      if (this.peek().type === 'eof') break;
      const start = this.i;
      const stmt = this.statement(start);
      out.push(stmt);
      const t = this.peek();
      if (t.type === 'semi') continue;
      if (t.type === 'eof') break;
      throw this.fail();
    }
    return out;
  }

  private statement(start: number): Statement {
    const t = this.peek();
    if (t.type === 'kw') {
      switch (t.value) {
        case 'SELECT':
        case 'WITH': {
          const q = this.select();
          return { k: 'select', q, text: this.textFrom(start) };
        }
        case 'INSERT':
          return this.insert(start);
        case 'UPDATE':
          return this.update(start);
        case 'DELETE':
          return this.del(start);
        case 'BEGIN':
          this.next();
          this.eatKw('TRANSACTION');
          return { k: 'begin', text: this.textFrom(start) };
        case 'COMMIT':
        case 'END':
          this.next();
          this.eatKw('TRANSACTION');
          return { k: 'commit', text: this.textFrom(start) };
        case 'ROLLBACK':
          this.next();
          this.eatKw('TRANSACTION');
          return { k: 'rollback', text: this.textFrom(start) };
        case 'CREATE':
        case 'DROP':
        case 'ALTER':
        case 'PRAGMA':
        case 'REPLACE':
        case 'TRUNCATE':
        case 'SAVEPOINT':
        case 'RELEASE':
        case 'ATTACH':
        case 'VACUUM':
          throw unsupported(t.value);
      }
    }
    throw this.fail();
  }

  select(): Select {
    const start = this.i;
    const ctes: Cte[] = [];
    if (this.eatKw('WITH')) {
      if (this.isKw('RECURSIVE')) throw unsupported('RECURSIVE');
      do {
        const name = this.ident();
        let columns: string[] | null = null;
        if (this.eatOp('(')) {
          columns = [this.ident()];
          while (this.eatOp(',')) columns.push(this.ident());
          this.expectOp(')');
        }
        this.expectKw('AS');
        this.expectOp('(');
        const q = this.select();
        this.expectOp(')');
        ctes.push({ name, columns, q });
      } while (this.eatOp(','));
    }
    const head = this.core();
    const compound: CompoundArm[] = [];
    for (;;) {
      const op = this.compoundOp();
      if (op === null) break;
      if (!this.isKw('SELECT')) throw this.fail();
      const s = this.i;
      const core = this.core();
      compound.push({ ...op, q: { with: [], ...core, orderBy: [], limit: null, offset: null, compound: [], text: this.textFrom(s) } });
    }
    const orderBy: { expr: Expr; desc: boolean; text: string }[] = [];
    if (this.isKw('ORDER')) {
      this.next();
      this.expectKw('BY');
      do {
        const s = this.i;
        const expr = this.expr();
        let desc = false;
        if (this.eatKw('DESC')) desc = true;
        else this.eatKw('ASC');
        orderBy.push({ expr, desc, text: this.textFrom(s) });
      } while (this.eatOp(','));
    }
    let limit: Expr | null = null;
    let offset: Expr | null = null;
    if (this.eatKw('LIMIT')) {
      limit = this.expr();
      if (this.eatKw('OFFSET')) offset = this.expr();
      else if (this.eatOp(',')) {
        offset = limit;
        limit = this.expr();
      }
    }
    for (const w of ['UNION', 'INTERSECT', 'EXCEPT']) {
      if (this.isKw(w) && (orderBy.length > 0 || limit !== null)) {
        throw new SqlError('syntax', `${orderBy.length > 0 ? 'ORDER BY' : 'LIMIT'} clause should come after ${w} not before`, `Write ORDER BY / LIMIT once, at the very end: they apply to the combined result.`);
      }
    }
    return { with: ctes, ...head, orderBy, limit, offset, compound, text: this.textFrom(start) };
  }

  /** UNION [ALL] / INTERSECT / EXCEPT, or null. */
  private compoundOp(): { op: CompoundOp; all: boolean } | null {
    if (this.eatKw('UNION')) return { op: 'union', all: this.eatKw('ALL') };
    for (const [w, op] of [['INTERSECT', 'intersect'], ['EXCEPT', 'except']] as const) {
      if (this.eatKw(w)) {
        if (this.isKw('ALL')) throw unsupported(`${w} ALL`);
        return { op, all: false };
      }
    }
    return null;
  }

  /** One SELECT … FROM … WHERE … GROUP BY … HAVING …, without WITH, ORDER BY or LIMIT. */
  private core(): Core {
    this.expectKw('SELECT');
    let distinct = false;
    if (this.eatKw('DISTINCT')) distinct = true;
    else this.eatKw('ALL');
    const items: SelectItem[] = [];
    do items.push(this.selectItem());
    while (this.eatOp(','));

    let from: TableRef | null = null;
    const joins: JoinClause[] = [];
    if (this.eatKw('FROM')) {
      from = this.tableRef();
      for (;;) {
        if (this.eatOp(',')) {
          joins.push({ ...this.tableRef(), type: 'cross', on: null });
          continue;
        }
        let type: JoinType | null = null;
        if (this.isKw('JOIN')) type = 'inner';
        else if (this.isKw('INNER') && this.isKw('JOIN', 1)) {
          this.next();
          type = 'inner';
        } else if (this.isKw('LEFT') || this.isKw('RIGHT') || this.isKw('FULL')) {
          type = this.next().value.toLowerCase() as 'left' | 'right' | 'full';
          this.eatKw('OUTER');
        } else if (this.isKw('CROSS')) {
          this.next();
          type = 'cross';
        } else if (this.isKw('NATURAL')) throw unsupported('NATURAL JOIN');
        if (type === null) break;
        this.expectKw('JOIN');
        const ref = this.tableRef();
        let on: Expr | null = null;
        if (this.eatKw('ON')) on = this.expr();
        else if (this.isKw('USING')) throw unsupported('USING');
        joins.push({ ...ref, type: on === null && type === 'inner' ? 'cross' : type, on });
      }
    }
    const where = this.eatKw('WHERE') ? this.expr() : null;
    const groupBy: Expr[] = [];
    if (this.isKw('GROUP')) {
      this.next();
      this.expectKw('BY');
      do groupBy.push(this.expr());
      while (this.eatOp(','));
    }
    const having = this.eatKw('HAVING') ? this.expr() : null;
    return { distinct, items, from, joins, where, groupBy, having };
  }

  private tableRef(): TableRef {
    if (this.isOp('(')) throw new SqlError('unsupported', 'not in this lab: a subquery in FROM', 'Name it first with WITH name AS (SELECT …), then use FROM name.');
    const table = this.ident();
    let alias: string | null = null;
    if (this.eatKw('AS')) alias = this.ident();
    else if (this.peek().type === 'id') alias = this.ident();
    return { table, alias };
  }

  private selectItem(): SelectItem {
    const start = this.i;
    if (this.eatOp('*')) return { kind: 'star', table: null, text: '*' };
    if (this.peek().type === 'id' && this.isOp('.', 1) && this.isOp('*', 2)) {
      const table = this.ident();
      this.next();
      this.next();
      return { kind: 'star', table, text: this.textFrom(start) };
    }
    const expr = this.expr();
    const text = this.textFrom(start);
    let alias: string | null = null;
    if (this.eatKw('AS')) {
      const t = this.peek();
      if (t.type === 'id' || t.type === 'str') {
        this.next();
        alias = t.value;
      } else throw this.fail();
    } else if (this.peek().type === 'id') alias = this.ident();
    return { kind: 'expr', expr, alias, text };
  }

  private insert(start: number): Statement {
    this.expectKw('INSERT');
    if (this.isKw('OR')) throw unsupported('INSERT OR …');
    this.expectKw('INTO');
    const table = this.ident();
    let columns: string[] | null = null;
    if (this.eatOp('(')) {
      columns = [this.ident()];
      while (this.eatOp(',')) columns.push(this.ident());
      this.expectOp(')');
    }
    if (this.isKw('SELECT') || this.isKw('WITH')) {
      const select = this.select();
      return { k: 'insert', table, columns, rows: null, select, text: this.textFrom(start) };
    }
    this.expectKw('VALUES');
    const rows: Expr[][] = [];
    do {
      this.expectOp('(');
      const row = [this.expr()];
      while (this.eatOp(',')) row.push(this.expr());
      this.expectOp(')');
      rows.push(row);
    } while (this.eatOp(','));
    return { k: 'insert', table, columns, rows, select: null, text: this.textFrom(start) };
  }

  private update(start: number): Statement {
    this.expectKw('UPDATE');
    if (this.isKw('OR')) throw unsupported('UPDATE OR …');
    const table = this.ident();
    this.expectKw('SET');
    const sets: { col: string; expr: Expr }[] = [];
    do {
      const col = this.ident();
      this.expectOp('=');
      sets.push({ col, expr: this.expr() });
    } while (this.eatOp(','));
    if (this.isKw('FROM')) throw unsupported('UPDATE … FROM');
    const where = this.eatKw('WHERE') ? this.expr() : null;
    return { k: 'update', table, sets, where, text: this.textFrom(start) };
  }

  private del(start: number): Statement {
    this.expectKw('DELETE');
    this.expectKw('FROM');
    const table = this.ident();
    const where = this.eatKw('WHERE') ? this.expr() : null;
    return { k: 'delete', table, where, text: this.textFrom(start) };
  }

  // ---- expressions (Pratt) ----

  expr(minPrec = 1): Expr {
    const start = this.i;
    let left = this.prefix();
    for (;;) {
      const t = this.peek();
      let prec = 0;
      let op = '';
      if (t.type === 'kw') {
        if (t.value === 'OR') [prec, op] = [1, 'OR'];
        else if (t.value === 'AND') [prec, op] = [2, 'AND'];
        else if (t.value === 'NOT' && (this.isKw('IN', 1) || this.isKw('LIKE', 1) || this.isKw('BETWEEN', 1))) [prec, op] = [4, 'NOT'];
        else if (t.value === 'IS' || t.value === 'IN' || t.value === 'LIKE' || t.value === 'BETWEEN') [prec, op] = [4, t.value];
        else if (t.value === 'GLOB') throw unsupported('GLOB');
      } else if (t.type === 'op') {
        if (t.value === '=' || t.value === '<>') [prec, op] = [4, t.value];
        else if (t.value === '<' || t.value === '<=' || t.value === '>' || t.value === '>=') [prec, op] = [5, t.value];
        else if (t.value === '+' || t.value === '-') [prec, op] = [6, t.value];
        else if (t.value === '*' || t.value === '/' || t.value === '%') [prec, op] = [7, t.value];
        else if (t.value === '||') [prec, op] = [8, '||'];
      }
      if (prec === 0 || prec < minPrec) break;
      this.next();
      let not = false;
      if (op === 'NOT') {
        not = true;
        op = this.next().value;
      }
      if (op === 'IS') {
        const isNot = this.eatKw('NOT');
        const r = this.expr(5);
        left = { k: 'is', e: left, not: isNot, r, text: this.textFrom(start) };
      } else if (op === 'IN') {
        this.expectOp('(');
        if (this.isKw('SELECT') || this.isKw('WITH')) {
          const q = this.select();
          this.expectOp(')');
          left = { k: 'insub', e: left, not, q, text: this.textFrom(start) };
        } else {
          const list: Expr[] = [];
          if (!this.isOp(')')) {
            list.push(this.expr());
            while (this.eatOp(',')) list.push(this.expr());
          }
          this.expectOp(')');
          left = { k: 'in', e: left, not, list, text: this.textFrom(start) };
        }
      } else if (op === 'LIKE') {
        const pat = this.expr(5);
        if (this.isKw('ESCAPE')) throw unsupported('ESCAPE');
        left = { k: 'like', e: left, not, pat, text: this.textFrom(start) };
      } else if (op === 'BETWEEN') {
        const lo = this.expr(5);
        this.expectKw('AND');
        const hi = this.expr(5);
        left = { k: 'between', e: left, not, lo, hi, text: this.textFrom(start) };
      } else {
        const r = this.expr(prec + 1);
        left = { k: 'bin', op, l: left, r, text: this.textFrom(start) };
      }
    }
    return left;
  }

  private prefix(): Expr {
    const start = this.i;
    const t = this.peek();
    if (t.type === 'kw') {
      if (t.value === 'NOT') {
        this.next();
        if (this.isKw('EXISTS')) {
          const ex = this.prefix();
          if (ex.k === 'exists') return { ...ex, not: true, text: this.textFrom(start) };
        }
        const e = this.expr(3);
        return { k: 'unary', op: 'NOT', e, text: this.textFrom(start) };
      }
      if (t.value === 'NULL') {
        this.next();
        return { k: 'lit', v: null, text: 'NULL' };
      }
      if (t.value === 'EXISTS') {
        this.next();
        this.expectOp('(');
        const q = this.select();
        this.expectOp(')');
        return { k: 'exists', not: false, q, text: this.textFrom(start) };
      }
      if (t.value === 'CASE') return this.caseExpr();
      throw this.fail();
    }
    if (t.type === 'op' && (t.value === '-' || t.value === '+')) {
      this.next();
      const e = this.expr(9);
      if (t.value === '-' && e.k === 'lit' && typeof e.v === 'number') return { k: 'lit', v: -e.v, text: this.textFrom(start) };
      return { k: 'unary', op: t.value, e, text: this.textFrom(start) };
    }
    if (t.type === 'num') {
      this.next();
      return { k: 'lit', v: Number(t.value), text: t.raw };
    }
    if (t.type === 'str') {
      this.next();
      return { k: 'lit', v: t.value, text: t.raw };
    }
    if (t.type === 'op' && t.value === '(') {
      this.next();
      if (this.isKw('SELECT') || this.isKw('WITH')) {
        const q = this.select();
        this.expectOp(')');
        return { k: 'sub', q, text: this.textFrom(start) };
      }
      const e = this.expr();
      this.expectOp(')');
      return { ...e, text: this.textFrom(start) } as Expr;
    }
    if (t.type === 'id') {
      this.next();
      if (this.isOp('(') && !t.quoted) {
        this.next();
        const name = t.value.toUpperCase();
        if (this.eatOp('*')) {
          this.expectOp(')');
          return { k: 'fn', name, args: [], distinct: false, star: true, text: this.textFrom(start) };
        }
        const distinct = this.eatKw('DISTINCT');
        const args: Expr[] = [];
        if (!this.isOp(')')) {
          args.push(this.expr());
          while (this.eatOp(',')) args.push(this.expr());
        }
        this.expectOp(')');
        if (this.isKw('OVER')) throw unsupported('OVER');
        return { k: 'fn', name, args, distinct, star: false, text: this.textFrom(start) };
      }
      if (this.isOp('.')) {
        this.next();
        const col = this.peek();
        if (col.type !== 'id') throw this.fail();
        this.next();
        return { k: 'col', table: t.value, name: col.value, text: this.textFrom(start), quoted: col.quoted === true };
      }
      return { k: 'col', table: null, name: t.value, text: t.raw, quoted: t.quoted === true };
    }
    throw this.fail();
  }

  private caseExpr(): Expr {
    const start = this.i;
    this.expectKw('CASE');
    const base = this.isKw('WHEN') ? null : this.expr();
    const whens: { when: Expr; then: Expr }[] = [];
    while (this.eatKw('WHEN')) {
      const when = this.expr();
      this.expectKw('THEN');
      whens.push({ when, then: this.expr() });
    }
    if (whens.length === 0) throw this.fail();
    const els = this.eatKw('ELSE') ? this.expr() : null;
    this.expectKw('END');
    return { k: 'case', base, whens, else: els, text: this.textFrom(start) };
  }
}

/** Parse a script of one or more statements separated by `;`. Throws SqlError. */
export function parseScript(src: string): Statement[] {
  const p = new Parser(src, tokenize(src));
  return p.script();
}

/**
 * Parse statement by statement so earlier statements can run before a later syntax error stops the script,
 * the way the sqlite3 shell does. Returns the statements parsed so far and the error, if any.
 */
export function parseIncremental(src: string): { statements: Statement[]; error: SqlError | null } {
  let toks: Token[];
  try {
    toks = tokenize(src);
  } catch (e) {
    if (e instanceof SqlError) return { statements: [], error: e };
    throw e;
  }
  // Split on top-level semicolons, then parse each piece on its own.
  const statements: Statement[] = [];
  let pieceStart = 0;
  for (let i = 0; i <= toks.length - 1; i++) {
    const t = toks[i] as Token;
    if (t.type !== 'semi' && t.type !== 'eof') continue;
    const piece = toks.slice(pieceStart, i);
    pieceStart = i + 1;
    if (piece.length === 0) continue;
    const eof: Token = { type: 'eof', value: '', raw: '', start: t.start, end: t.start };
    try {
      const p = new Parser(src, [...piece, eof]);
      statements.push(...p.script());
    } catch (e) {
      if (e instanceof SqlError) return { statements, error: e };
      throw e;
    }
  }
  return { statements, error: null };
}
