/**
 * Executor of the SQL teaching subset. A pure interpreter over immutable in-memory tables: no eval, no real
 * database, no clock, no randomness. SELECT runs in the logical order (WITH → FROM → JOIN → WHERE → GROUP BY →
 * HAVING → SELECT → DISTINCT → ORDER BY → LIMIT) and records each stage for the "How it ran" pipeline. A compound
 * SELECT (UNION / INTERSECT / EXCEPT) runs each SELECT in turn, combines them, then sorts and limits the whole.
 *
 * Stricter than SQLite on purpose (see the lab notes): a bare column outside GROUP BY is an error, double quotes
 * always name a column, WHERE cannot see SELECT aliases, and foreign keys are enforced.
 */
import { BASE_DB } from './dataset.ts';
import { SqlError, closest } from './errors.ts';
import { parseIncremental, type Expr, type Select, type Statement, type TableRef } from './parser.ts';
import type { Database, DiffRow, GroupInfo, RelColumn, Relation, RelRow, RunOutput, SqlErrorInfo, SqlSession, Stage, StatementOutcome, TableData, Truth, Value } from './types.ts';
import { and3, compareSql, compareValues, formatValue, fromBool, likeMatch, literal, not3, or3, rowKey, toNumber, truth } from './values.ts';

/** Work budget per run: every evaluated expression and every join pair costs one step. */
export const STEP_BUDGET = 200_000;
/** Largest intermediate relation the lab builds. */
export const MAX_ROWS = 5_000;

const AGGREGATES = new Set(['COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'TOTAL', 'GROUP_CONCAT']);
const SCALARS: Record<string, readonly [number, number]> = {
  UPPER: [1, 1],
  LOWER: [1, 1],
  LENGTH: [1, 1],
  ROUND: [1, 2],
  ABS: [1, 1],
  COALESCE: [2, 99],
  IFNULL: [2, 2],
  NULLIF: [2, 2],
  SUBSTR: [2, 3],
  TRIM: [1, 1],
  MIN: [2, 99],
  MAX: [2, 99],
};

interface Frame {
  correlated: boolean;
}

interface Group {
  readonly rows: readonly (readonly Value[])[];
  readonly keyCanon: ReadonlyMap<string, number>;
  readonly keyVals: readonly Value[];
  readonly keyCols: ReadonlySet<number>;
  readonly hasGroupBy: boolean;
}

interface Env {
  readonly cols: readonly RelColumn[];
  readonly row: readonly Value[];
  readonly outer: Env | null;
  readonly frame: Frame;
  readonly group: Group | null;
}

interface SubRecord {
  kind: 'subquery';
  text: string;
  count: number;
  out: Relation;
  runs: number;
  correlated: boolean;
}

class Ctx {
  steps: number;
  depth = 0;
  stages: Stage[] = [];
  ctes = new Map<string, Relation>();
  readonly subCache = new Map<Expr, Relation>();
  readonly subRecords = new Map<Expr, SubRecord>();
  /** SELECT aliases of the query whose WHERE is being evaluated (for a friendlier "no such column"). */
  whereAliases: readonly string[] | null = null;
  readonly db: Database;
  constructor(db: Database, steps: number) {
    this.db = db;
    this.steps = steps;
  }
  tick(n = 1): void {
    this.steps += n;
    if (this.steps > STEP_BUDGET) throw new SqlError('budget', 'interrupted: this query does too much work for the lab', 'Add a join condition (ON …) or a WHERE so fewer rows are combined.');
  }
}

// ---------------------------------------------------------------- helpers

function hasAggregate(e: Expr): boolean {
  switch (e.k) {
    case 'fn':
      if (AGGREGATES.has(e.name) && !((e.name === 'MIN' || e.name === 'MAX') && e.args.length >= 2)) return true;
      return e.args.some(hasAggregate);
    case 'unary':
      return hasAggregate(e.e);
    case 'bin':
      return hasAggregate(e.l) || hasAggregate(e.r);
    case 'is':
      return hasAggregate(e.e) || hasAggregate(e.r);
    case 'in':
      return hasAggregate(e.e) || e.list.some(hasAggregate);
    case 'insub':
      return hasAggregate(e.e);
    case 'between':
      return hasAggregate(e.e) || hasAggregate(e.lo) || hasAggregate(e.hi);
    case 'like':
      return hasAggregate(e.e) || hasAggregate(e.pat);
    case 'case':
      return (e.base !== null && hasAggregate(e.base)) || e.whens.some((w) => hasAggregate(w.when) || hasAggregate(w.then)) || (e.else !== null && hasAggregate(e.else));
    default:
      return false;
  }
}

/** Does an expression produce a REAL (so `/` must not truncate)? Static approximation of SQLite's typing. */
function isReal(e: Expr): boolean {
  switch (e.k) {
    case 'lit':
      return typeof e.v === 'number' && /[.eE]/.test(e.text);
    case 'fn':
      return e.name === 'AVG' || e.name === 'ROUND' || e.name === 'TOTAL' || ((e.name === 'SUM' || e.name === 'ABS' || e.name === 'COALESCE' || e.name === 'MIN' || e.name === 'MAX' || e.name === 'IFNULL') && e.args.some(isReal));
    case 'unary':
      return isReal(e.e);
    case 'bin':
      return (e.op === '+' || e.op === '-' || e.op === '*' || e.op === '/') && (isReal(e.l) || isReal(e.r));
    case 'case':
      return e.whens.some((w) => isReal(w.then)) || (e.else !== null && isReal(e.else));
    default:
      return false;
  }
}

function matchCols(cols: readonly RelColumn[], table: string | null, name: string): number[] {
  const n = name.toLowerCase();
  const t = table?.toLowerCase() ?? null;
  const out: number[] = [];
  cols.forEach((c, i) => {
    if (c.name.toLowerCase() === n && (t === null || (c.table !== null && c.table.toLowerCase() === t))) out.push(i);
  });
  return out;
}

function canon(e: Expr, env: Env): string {
  switch (e.k) {
    case 'lit':
      return `L${rowKey([e.v])}`;
    case 'col': {
      const hits = matchCols(env.cols, e.table, e.name);
      return hits.length === 1 ? `#${String(hits[0])}` : `C${e.table?.toLowerCase() ?? ''}.${e.name.toLowerCase()}`;
    }
    case 'unary':
      return `U${e.op}(${canon(e.e, env)})`;
    case 'bin':
      return `B${e.op}(${canon(e.l, env)},${canon(e.r, env)})`;
    case 'is':
      return `I${e.not ? '!' : ''}(${canon(e.e, env)},${canon(e.r, env)})`;
    case 'in':
      return `N${e.not ? '!' : ''}(${canon(e.e, env)};${e.list.map((x) => canon(x, env)).join(',')})`;
    case 'between':
      return `W${e.not ? '!' : ''}(${canon(e.e, env)},${canon(e.lo, env)},${canon(e.hi, env)})`;
    case 'like':
      return `K${e.not ? '!' : ''}(${canon(e.e, env)},${canon(e.pat, env)})`;
    case 'case':
      return `E(${e.base ? canon(e.base, env) : ''};${e.whens.map((w) => `${canon(w.when, env)}:${canon(w.then, env)}`).join(';')};${e.else ? canon(e.else, env) : ''})`;
    case 'fn':
      return `F${e.name}${e.distinct ? 'D' : ''}${e.star ? '*' : ''}(${e.args.map((x) => canon(x, env)).join(',')})`;
    default:
      return `S${e.text.toLowerCase().replace(/\s+/g, ' ')}`;
  }
}

function colLabel(e: { table: string | null; name: string }): string {
  return e.table === null ? e.name : `${e.table}.${e.name}`;
}

function noColumn(ctx: Ctx, env: Env, e: Extract<Expr, { k: 'col' }>): SqlError {
  const label = colLabel(e);
  if (e.quoted) return new SqlError('no-column', `no such column: ${label}`, `Double quotes name a column. Write text in single quotes: '${e.name}'.`);
  if (ctx.whereAliases?.some((a) => a.toLowerCase() === e.name.toLowerCase())) return new SqlError('no-column', `no such column: ${label}`, `WHERE runs before SELECT, so it cannot see the alias ${e.name}. Repeat the expression instead.`);
  const known: string[] = [];
  for (let cur: Env | null = env; cur !== null; cur = cur.outer) for (const c of cur.cols) if (!known.includes(c.name)) known.push(c.name);
  if (e.table !== null) {
    const tables = new Set<string>();
    for (let cur: Env | null = env; cur !== null; cur = cur.outer) for (const c of cur.cols) if (c.table !== null) tables.add(c.table);
    if (![...tables].some((t) => t.toLowerCase() === e.table?.toLowerCase())) {
      const list = [...tables];
      return new SqlError('no-column', `no such column: ${label}`, list.length > 0 ? `"${e.table}" is not a table name or alias here. Use one of: ${list.join(', ')}.` : `"${e.table}" is not a table name or alias here.`);
    }
  }
  const guess = closest(e.name, known);
  return new SqlError('no-column', `no such column: ${label}`, guess !== null ? `Did you mean ${guess}?` : known.length > 0 ? `Columns here: ${known.slice(0, 8).join(', ')}.` : 'This query has no FROM, so there are no columns.');
}

function resolve(ctx: Ctx, env: Env, e: Extract<Expr, { k: 'col' }>): { env: Env; idx: number } {
  let cur: Env | null = env;
  const crossed: Frame[] = [];
  while (cur !== null) {
    const hits = matchCols(cur.cols, e.table, e.name);
    if (hits.length > 1) {
      const tables = hits.map((i) => cur?.cols[i]?.table ?? '?');
      throw new SqlError('ambiguous', `ambiguous column name: ${colLabel(e)}`, `Both ${tables.join(' and ')} have ${e.name}: write ${tables[0] ?? 't'}.${e.name}.`);
    }
    if (hits.length === 1) {
      for (const f of crossed) f.correlated = true;
      return { env: cur, idx: hits[0] ?? 0 };
    }
    if (cur.outer !== null && cur.outer.frame !== cur.frame) crossed.push(cur.frame);
    cur = cur.outer;
  }
  throw noColumn(ctx, env, e);
}

function groupByError(e: Extract<Expr, { k: 'col' }>, g: Group): SqlError {
  const name = colLabel(e);
  return new SqlError(
    'group-by',
    `column "${name}" must appear in the GROUP BY clause or be used in an aggregate function`,
    g.hasGroupBy ? `Each group is one row: add ${name} to GROUP BY, or summarise it, e.g. MAX(${name}).` : `COUNT, SUM… fold every row into one: drop ${name}, or add GROUP BY ${name}.`,
  );
}

function misuse(name: string, inside: boolean): SqlError {
  return inside
    ? new SqlError('misuse-aggregate', `misuse of aggregate function ${name}()`, 'An aggregate cannot sit inside another aggregate.')
    : new SqlError('misuse-aggregate', `misuse of aggregate: ${name}()`, 'Aggregates work on groups: filter them with HAVING, not WHERE.');
}

// ---------------------------------------------------------------- evaluation

function rowEnv(env: Env, row: readonly Value[]): Env {
  return { cols: env.cols, row, outer: env.outer, frame: env.frame, group: null };
}

function evaluate(ctx: Ctx, e: Expr, env: Env): Value {
  ctx.tick();
  const g = env.group;
  if (g !== null && e.k !== 'lit' && g.keyCanon.size > 0) {
    const k = g.keyCanon.get(canon(e, env));
    if (k !== undefined) return g.keyVals[k] ?? null;
  }
  switch (e.k) {
    case 'lit':
      return e.v;
    case 'col': {
      const r = resolve(ctx, env, e);
      if (r.env.group !== null && !r.env.group.keyCols.has(r.idx)) throw groupByError(e, r.env.group);
      return r.env.row[r.idx] ?? null;
    }
    case 'unary': {
      const v = evaluate(ctx, e.e, env);
      if (e.op === 'NOT') return not3(truth(v));
      const n = toNumber(v);
      if (n === null) return null;
      return e.op === '-' ? -n : n;
    }
    case 'bin':
      return evalBinary(ctx, e, env);
    case 'is': {
      const a = evaluate(ctx, e.e, env);
      const b = evaluate(ctx, e.r, env);
      const same = a === null || b === null ? a === b : compareSql('=', a, b) === 1;
      return fromBool(e.not ? !same : same);
    }
    case 'in': {
      const v = evaluate(ctx, e.e, env);
      const vals = e.list.map((x) => evaluate(ctx, x, env));
      const r = inList(v, vals);
      return e.not ? not3(r) : r;
    }
    case 'insub': {
      const rel = subquery(ctx, e, e.q, env);
      if (rel.columns.length !== 1) throw new SqlError('subquery-columns', `sub-select returns ${String(rel.columns.length)} columns - expected 1`, 'IN (SELECT …) compares with one column: keep only that column in the subquery.');
      const v = evaluate(ctx, e.e, env);
      const r = inList(
        v,
        rel.rows.map((x) => x.values[0] ?? null),
      );
      return e.not ? not3(r) : r;
    }
    case 'between': {
      const v = evaluate(ctx, e.e, env);
      const lo = evaluate(ctx, e.lo, env);
      const hi = evaluate(ctx, e.hi, env);
      const r = and3(compareSql('>=', v, lo), compareSql('<=', v, hi));
      return e.not ? not3(r) : r;
    }
    case 'like': {
      const v = evaluate(ctx, e.e, env);
      const p = evaluate(ctx, e.pat, env);
      if (v === null || p === null) return null;
      const r = fromBool(likeMatch(formatValue(v), formatValue(p)));
      return e.not ? not3(r) : r;
    }
    case 'case': {
      const base = e.base === null ? null : evaluate(ctx, e.base, env);
      for (const w of e.whens) {
        const wv = evaluate(ctx, w.when, env);
        const hit = e.base === null ? truth(wv) === 1 : compareSql('=', base, wv) === 1;
        if (hit) return evaluate(ctx, w.then, env);
      }
      return e.else === null ? null : evaluate(ctx, e.else, env);
    }
    case 'fn':
      return evalFunction(ctx, e, env);
    case 'sub': {
      const rel = subquery(ctx, e, e.q, env);
      if (rel.columns.length !== 1) throw new SqlError('subquery-columns', `sub-select returns ${String(rel.columns.length)} columns - expected 1`, 'A subquery used as one value must select one column.');
      return rel.rows[0]?.values[0] ?? null;
    }
    case 'exists': {
      const rel = subquery(ctx, e, e.q, env);
      const r = fromBool(rel.rows.length > 0);
      return e.not ? not3(r) : r;
    }
  }
}

function inList(v: Value, vals: readonly Value[]): Truth {
  if (vals.length === 0) return 0;
  if (v === null) return null;
  let unknown = false;
  for (const x of vals) {
    const c = compareSql('=', v, x);
    if (c === 1) return 1;
    if (c === null) unknown = true;
  }
  return unknown ? null : 0;
}

function evalBinary(ctx: Ctx, e: Extract<Expr, { k: 'bin' }>, env: Env): Value {
  if (e.op === 'AND') {
    const a = truth(evaluate(ctx, e.l, env));
    if (a === 0) return 0;
    return and3(a, truth(evaluate(ctx, e.r, env)));
  }
  if (e.op === 'OR') {
    const a = truth(evaluate(ctx, e.l, env));
    if (a === 1) return 1;
    return or3(a, truth(evaluate(ctx, e.r, env)));
  }
  const a = evaluate(ctx, e.l, env);
  const b = evaluate(ctx, e.r, env);
  switch (e.op) {
    case '=':
    case '<>':
    case '<':
    case '<=':
    case '>':
    case '>=':
      return compareSql(e.op, a, b);
    case '||':
      return a === null || b === null ? null : formatValue(a) + formatValue(b);
  }
  const x = toNumber(a);
  const y = toNumber(b);
  if (x === null || y === null) return null;
  switch (e.op) {
    case '+':
      return x + y;
    case '-':
      return x - y;
    case '*':
      return x * y;
    case '/':
      if (y === 0) return null;
      if (Number.isInteger(x) && Number.isInteger(y) && !isReal(e.l) && !isReal(e.r)) return Math.trunc(x / y);
      return x / y;
    case '%': {
      const yi = Math.trunc(y);
      if (yi === 0) return null;
      return Math.trunc(x) % yi;
    }
    default:
      return null;
  }
}

function evalFunction(ctx: Ctx, e: Extract<Expr, { k: 'fn' }>, env: Env): Value {
  const scalarMinMax = (e.name === 'MIN' || e.name === 'MAX') && e.args.length >= 2;
  if (AGGREGATES.has(e.name) && !scalarMinMax) {
    if (env.group === null) throw misuse(e.name, insideAggregate.has(ctx));
    return aggregate(ctx, e, env);
  }
  const arity = SCALARS[e.name];
  if (arity === undefined) {
    const guess = closest(e.name, [...Object.keys(SCALARS), ...AGGREGATES]);
    throw new SqlError('no-function', `no such function: ${e.name}`, guess !== null ? `Did you mean ${guess}()?` : 'This lab knows UPPER, LOWER, LENGTH, ROUND, ABS, COALESCE and the aggregates.');
  }
  if (e.star || e.distinct || e.args.length < arity[0] || e.args.length > arity[1]) throw new SqlError('arity', `wrong number of arguments to function ${e.name}()`, null);
  const args = e.args.map((a) => evaluate(ctx, a, env));
  const a0 = args[0] ?? null;
  switch (e.name) {
    case 'UPPER':
      return a0 === null ? null : formatValue(a0).toUpperCase();
    case 'LOWER':
      return a0 === null ? null : formatValue(a0).toLowerCase();
    case 'LENGTH':
      return a0 === null ? null : formatValue(a0).length;
    case 'TRIM':
      return a0 === null ? null : formatValue(a0).trim();
    case 'ABS': {
      const n = toNumber(a0);
      return n === null ? null : Math.abs(n);
    }
    case 'ROUND': {
      const n = toNumber(a0);
      if (n === null) return null;
      const digits = Math.max(0, Math.trunc(toNumber(args[1] ?? 0) ?? 0));
      const f = 10 ** digits;
      return (Math.sign(n) * Math.round(Math.abs(n) * f + 1e-9)) / f;
    }
    case 'COALESCE':
    case 'IFNULL':
      return args.find((v) => v !== null) ?? null;
    case 'NULLIF':
      return compareSql('=', a0, args[1] ?? null) === 1 ? null : a0;
    case 'SUBSTR': {
      if (a0 === null) return null;
      const s = formatValue(a0);
      const start = Math.trunc(toNumber(args[1] ?? 1) ?? 1);
      const from = start > 0 ? start - 1 : Math.max(0, s.length + start);
      const len = args.length > 2 ? Math.trunc(toNumber(args[2] ?? 0) ?? 0) : s.length;
      return s.slice(from, from + Math.max(0, len));
    }
    case 'MIN':
    case 'MAX': {
      if (args.some((v) => v === null)) return null;
      return args.reduce((m, v) => ((e.name === 'MIN' ? compareValues(v, m) < 0 : compareValues(v, m) > 0) ? v : m));
    }
    default:
      return null;
  }
}

/** Contexts currently evaluating an aggregate argument (nested aggregates are a misuse). */
const insideAggregate = new Set<Ctx>();

function aggregate(ctx: Ctx, e: Extract<Expr, { k: 'fn' }>, env: Env): Value {
  const g = env.group as Group;
  if (e.star) {
    if (e.name !== 'COUNT') throw new SqlError('syntax', `near "*": syntax error`, `Only COUNT(*) takes a star; write ${e.name}(column).`);
    return g.rows.length;
  }
  if (e.args.length !== 1) throw new SqlError('arity', `wrong number of arguments to function ${e.name}()`, null);
  const arg = e.args[0] as Expr;
  const vals: Value[] = [];
  insideAggregate.add(ctx);
  try {
    for (const row of g.rows) {
      const v = evaluate(ctx, arg, rowEnv(env, row));
      if (v !== null) vals.push(v);
    }
  } finally {
    insideAggregate.delete(ctx);
  }
  let list = vals;
  if (e.distinct) {
    const seen = new Set<string>();
    list = vals.filter((v) => {
      const k = rowKey([v]);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  switch (e.name) {
    case 'COUNT':
      return list.length;
    case 'SUM':
      return list.length === 0 ? null : list.reduce<number>((s, v) => s + (toNumber(v) ?? 0), 0);
    case 'TOTAL':
      return list.reduce<number>((s, v) => s + (toNumber(v) ?? 0), 0);
    case 'AVG':
      return list.length === 0 ? null : list.reduce<number>((s, v) => s + (toNumber(v) ?? 0), 0) / list.length;
    case 'MIN':
      return list.length === 0 ? null : list.reduce((m, v) => (compareValues(v, m) < 0 ? v : m));
    case 'MAX':
      return list.length === 0 ? null : list.reduce((m, v) => (compareValues(v, m) > 0 ? v : m));
    case 'GROUP_CONCAT':
      return list.length === 0 ? null : list.map(formatValue).join(',');
    default:
      return null;
  }
}

function subquery(ctx: Ctx, node: Expr, q: Select, env: Env): Relation {
  const cached = ctx.subCache.get(node);
  if (cached !== undefined) return cached;
  const frame: Frame = { correlated: false };
  ctx.depth++;
  let rel: Relation;
  try {
    rel = runSelect(ctx, q, env, frame, false);
  } finally {
    ctx.depth--;
  }
  if (!frame.correlated) ctx.subCache.set(node, rel);
  if (ctx.depth === 0) {
    const rec = ctx.subRecords.get(node);
    if (rec === undefined) {
      const r: SubRecord = { kind: 'subquery', text: q.text, count: rel.rows.length, out: rel, runs: 1, correlated: frame.correlated };
      ctx.subRecords.set(node, r);
      ctx.stages.push(r);
    } else rec.runs++;
  }
  return rel;
}

// ---------------------------------------------------------------- SELECT

function source(ctx: Ctx, ref: TableRef): Relation {
  const key = ref.table.toLowerCase();
  const alias = ref.alias ?? ref.table;
  const cte = ctx.ctes.get(key);
  if (cte !== undefined) return { columns: cte.columns.map((c) => ({ name: c.name, table: alias })), rows: cte.rows };
  const t = ctx.db.get(key);
  if (t === undefined) throw noTable(ctx, ref.table);
  const pk = t.def.columns.findIndex((c) => c.pk === true);
  return {
    columns: t.def.columns.map((c) => ({ name: c.name, table: alias })),
    rows: t.rows.map((r, i) => ({ tag: pk >= 0 ? formatValue(r[pk] ?? null) : String(i + 1), values: r })),
  };
}

function noTable(ctx: Ctx, name: string): SqlError {
  const known = [...ctx.db.keys(), ...ctx.ctes.keys()];
  const guess = closest(name, known);
  return new SqlError('no-table', `no such table: ${name}`, guess !== null ? `Did you mean ${guess}?` : `Tables: ${known.join(', ')}.`);
}

interface Item {
  readonly expr: Expr;
  readonly name: string;
  readonly alias: string | null;
}

function expandItems(q: Select, cols: readonly RelColumn[]): Item[] {
  const out: Item[] = [];
  for (const it of q.items) {
    if (it.kind === 'star') {
      const picked = cols.map((c, i) => ({ c, i })).filter(({ c }) => it.table === null || (c.table !== null && c.table.toLowerCase() === it.table.toLowerCase()));
      if (it.table !== null && picked.length === 0) throw new SqlError('no-table', `no such table: ${it.table}`, 'Use the alias given in FROM or JOIN before .*');
      if (it.table === null && cols.length === 0) throw new SqlError('syntax', 'no tables specified', 'SELECT * needs a FROM.');
      for (const { c } of picked) out.push({ expr: { k: 'col', table: c.table, name: c.name, text: c.name, quoted: false }, name: c.name, alias: null });
    } else {
      const e = it.expr;
      out.push({ expr: e, name: it.alias ?? (e.k === 'col' ? e.name : it.text), alias: it.alias });
    }
  }
  return out;
}

/** Replace bare names that are SELECT aliases (and not columns) by the aliased expression (HAVING, ORDER BY). */
function withAliases(e: Expr, items: readonly Item[], cols: readonly RelColumn[]): Expr {
  const rec = (x: Expr): Expr => {
    switch (x.k) {
      case 'col': {
        if (x.table !== null || matchCols(cols, null, x.name).length > 0) return x;
        const it = items.find((i) => i.alias !== null && i.alias.toLowerCase() === x.name.toLowerCase());
        return it !== undefined ? it.expr : x;
      }
      case 'unary':
        return { ...x, e: rec(x.e) };
      case 'bin':
        return { ...x, l: rec(x.l), r: rec(x.r) };
      case 'is':
        return { ...x, e: rec(x.e), r: rec(x.r) };
      case 'in':
        return { ...x, e: rec(x.e), list: x.list.map(rec) };
      case 'insub':
        return { ...x, e: rec(x.e) };
      case 'between':
        return { ...x, e: rec(x.e), lo: rec(x.lo), hi: rec(x.hi) };
      case 'like':
        return { ...x, e: rec(x.e), pat: rec(x.pat) };
      case 'case':
        return { ...x, base: x.base === null ? null : rec(x.base), whens: x.whens.map((w) => ({ when: rec(w.when), then: rec(w.then) })), else: x.else === null ? null : rec(x.else) };
      case 'fn':
        return { ...x, args: x.args.map(rec) };
      default:
        return x;
    }
  };
  return rec(e);
}

function splitParts(e: Expr): { parts: Expr[]; joiner: 'AND' | 'OR' | null } {
  if (e.k !== 'bin' || (e.op !== 'AND' && e.op !== 'OR')) return { parts: [e], joiner: null };
  const op = e.op;
  const parts: Expr[] = [];
  const walk = (x: Expr) => {
    if (x.k === 'bin' && x.op === op) {
      walk(x.l);
      walk(x.r);
    } else parts.push(x);
  };
  walk(e);
  return { parts, joiner: op };
}

function intOf(ctx: Ctx, e: Expr, env: Env, what: string): number {
  const v = evaluate(ctx, e, env);
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*-?\d+\s*$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n)) throw new SqlError('syntax', 'datatype mismatch', `${what} needs a whole number.`);
  return n;
}

interface OutRow {
  readonly tag: string;
  readonly values: readonly Value[];
  readonly env: Env;
}

function runSelect(ctx: Ctx, q: Select, outer: Env | null, frame: Frame, record: boolean): Relation {
  const push = (s: Stage) => {
    if (record) ctx.stages.push(s);
  };
  const savedCtes = ctx.ctes;
  ctx.ctes = new Map(savedCtes);
  try {
    for (const cte of q.with) {
      ctx.depth++;
      let rel: Relation;
      try {
        rel = runSelect(ctx, cte.q, null, { correlated: false }, false);
      } finally {
        ctx.depth--;
      }
      let cols: RelColumn[] = rel.columns.map((c) => ({ name: c.name, table: cte.name }));
      if (cte.columns !== null) {
        if (cte.columns.length !== cols.length) throw new SqlError('values', `table ${cte.name} has ${String(cols.length)} values for ${String(cte.columns.length)} columns`, null);
        cols = cte.columns.map((n) => ({ name: n, table: cte.name }));
      }
      const out: Relation = { columns: cols, rows: rel.rows };
      ctx.ctes.set(cte.name.toLowerCase(), out);
      push({ kind: 'with', name: cte.name, count: out.rows.length, out });
    }

    if (q.compound.length > 0) return runCompound(ctx, q, outer, frame, record);

    let rel: Relation;
    if (q.from !== null) {
      rel = source(ctx, q.from);
      push({ kind: 'from', table: q.from.table, alias: q.from.alias ?? q.from.table, count: rel.rows.length, out: rel });
    } else rel = { columns: [], rows: [{ tag: '1', values: [] }] };

    const envOf = (cols: readonly RelColumn[], row: readonly Value[]): Env => ({ cols, row, outer, frame, group: null });

    for (const j of q.joins) {
      const right = source(ctx, j);
      const cols = [...rel.columns, ...right.columns];
      const rows: RelRow[] = [];
      const matched: boolean[] = [];
      const tooMany = () => new SqlError('budget', 'interrupted: the join builds too many rows for the lab', 'Add ON … so each row pairs only with its partner.');
      const padLeft = j.type === 'left' || j.type === 'full';
      const padRight = j.type === 'right' || j.type === 'full';
      const rightHit = right.rows.map(() => false);
      for (const l of rel.rows) {
        let any = false;
        right.rows.forEach((r, ri) => {
          ctx.tick();
          const values = [...l.values, ...r.values];
          const ok = j.on === null ? 1 : truth(evaluate(ctx, j.on, envOf(cols, values)));
          if (ok === 1) {
            rows.push({ tag: `${l.tag}+${r.tag}`, values });
            matched.push(true);
            any = true;
            rightHit[ri] = true;
          }
        });
        if (!any && padLeft) {
          rows.push({ tag: `${l.tag}+∅`, values: [...l.values, ...right.columns.map(() => null)] });
          matched.push(false);
        }
        if (rows.length > MAX_ROWS) throw tooMany();
      }
      if (padRight) {
        // RIGHT / FULL: the right rows that found no partner, padded with NULL on the left side.
        right.rows.forEach((r, ri) => {
          if (rightHit[ri] === true) return;
          rows.push({ tag: `∅+${r.tag}`, values: [...rel.columns.map(() => null), ...r.values] });
          matched.push(false);
        });
        if (rows.length > MAX_ROWS) throw tooMany();
      }
      const out: Relation = { columns: cols, rows };
      push({ kind: 'join', joinType: j.type, table: j.table, alias: j.alias ?? j.table, on: j.on?.text ?? null, count: rows.length, leftWidth: rel.columns.length, matched, leftCount: rel.rows.length, rightCount: right.rows.length, out });
      rel = out;
    }

    if (q.where !== null) {
      const where = q.where;
      const input = rel;
      ctx.whereAliases = q.items.flatMap((i) => (i.kind === 'expr' && i.alias !== null ? [i.alias] : []));
      let verdicts: Truth[];
      try {
        verdicts = input.rows.map((r) => truth(evaluate(ctx, where, envOf(input.columns, r.values))));
      } finally {
        ctx.whereAliases = null;
      }
      const kept = input.rows.filter((_, i) => verdicts[i] === 1);
      if (record) {
        const { parts, joiner } = splitParts(where);
        const partVals = parts.length > 1 ? parts.map((p) => ({ text: p.text, values: input.rows.map((r) => truth(evaluate(ctx, p, envOf(input.columns, r.values)))) })) : [];
        push({ kind: 'where', cond: where.text, count: kept.length, input, verdicts, parts: partVals, joiner });
      }
      rel = { columns: input.columns, rows: kept };
    }

    const items = expandItems(q, rel.columns);
    const aggQuery = q.groupBy.length > 0 || q.having !== null || items.some((i) => hasAggregate(i.expr)) || q.orderBy.some((o) => hasAggregate(o.expr));
    let sources: OutRow[];
    const cur = rel;
    if (aggQuery) {
      const groupExprs = q.groupBy.map((g) => {
        if (g.k === 'lit' && typeof g.v === 'number') {
          const it = items[g.v - 1];
          if (it === undefined) throw new SqlError('syntax', `GROUP BY term out of range - should be between 1 and ${String(items.length)}`, null);
          return it.expr;
        }
        if (g.k === 'col' && g.table === null && matchCols(cur.columns, null, g.name).length === 0) {
          const it = items.find((i) => i.alias !== null && i.alias.toLowerCase() === g.name.toLowerCase());
          if (it !== undefined) return it.expr;
        }
        return g;
      });
      for (const g of groupExprs) if (hasAggregate(g)) throw new SqlError('misuse-aggregate', 'aggregate functions are not allowed in the GROUP BY clause', 'Group by a column; filter on COUNT(…) with HAVING.');
      const baseEnv = envOf(cur.columns, cur.columns.map(() => null));
      const byKey = new Map<string, { key: Value[]; members: number[] }>();
      cur.rows.forEach((r, i) => {
        const key = groupExprs.map((g) => evaluate(ctx, g, envOf(cur.columns, r.values)));
        const k = rowKey(key);
        const entry = byKey.get(k);
        if (entry === undefined) byKey.set(k, { key, members: [i] });
        else entry.members.push(i);
      });
      let groups = [...byKey.values()];
      if (groupExprs.length === 0) groups = [{ key: [], members: cur.rows.map((_, i) => i) }];
      else
        groups.sort((a, b) => {
          for (let i = 0; i < a.key.length; i++) {
            const c = compareValues(a.key[i] ?? null, b.key[i] ?? null);
            if (c !== 0) return c;
          }
          return 0;
        });
      const keyCanon = new Map<string, number>();
      groupExprs.forEach((g, i) => {
        const c = canon(g, baseEnv);
        if (!keyCanon.has(c)) keyCanon.set(c, i);
      });
      const keyCols = new Set<number>();
      for (const g of groupExprs) {
        if (g.k !== 'col') continue;
        const hits = matchCols(cur.columns, g.table, g.name);
        if (hits.length === 1) keyCols.add(hits[0] ?? -1);
      }
      const genv = (gr: { key: Value[]; members: number[] }): Env => ({
        cols: cur.columns,
        row: gr.members.length > 0 ? (cur.rows[gr.members[0] ?? 0]?.values ?? []) : cur.columns.map(() => null),
        outer,
        frame,
        group: { rows: gr.members.map((i) => cur.rows[i]?.values ?? []), keyCanon, keyVals: gr.key, keyCols, hasGroupBy: groupExprs.length > 0 },
      });
      const labelOf = (gr: { key: Value[] }): string => (groupExprs.length === 0 ? 'all rows' : groupExprs.map((g, i) => `${g.text} = ${literal(gr.key[i] ?? null)}`).join(', '));
      const aggItems = items.filter((i) => hasAggregate(i.expr));
      const infos = (list: { key: Value[]; members: number[] }[]): GroupInfo[] =>
        list.map((gr) => ({ label: labelOf(gr), key: gr.key, members: gr.members, aggregates: aggItems.map((i) => ({ label: i.alias ?? i.name, value: evaluate(ctx, i.expr, genv(gr)) })) }));
      if (record) push({ kind: 'group', keys: groupExprs.map((g) => g.text), count: groups.length, input: cur, groups: infos(groups) });
      if (q.having !== null) {
        const having = withAliases(q.having, items, cur.columns);
        const verdicts = groups.map((gr) => truth(evaluate(ctx, having, genv(gr))));
        if (record) push({ kind: 'having', cond: having.text, count: verdicts.filter((v) => v === 1).length, groups: infos(groups), verdicts });
        groups = groups.filter((_, i) => verdicts[i] === 1);
      }
      sources = groups.map((gr, i) => ({ tag: `G${String(i + 1)}`, values: [], env: genv(gr) }));
    } else {
      sources = cur.rows.map((r) => ({ tag: r.tag, values: r.values, env: envOf(cur.columns, r.values) }));
    }

    const outCols: RelColumn[] = items.map((i) => ({ name: i.name, table: null }));
    let out: OutRow[] = sources.map((s) => ({ tag: s.tag, values: items.map((i) => evaluate(ctx, i.expr, s.env)), env: s.env }));
    const relOf = (rows: readonly OutRow[]): Relation => ({ columns: outCols, rows: rows.map((r) => ({ tag: r.tag, values: r.values })) });
    if (record) push({ kind: 'select', count: out.length, out: relOf(out) });

    if (q.distinct) {
      const seen = new Set<string>();
      const kept = out.map((r) => {
        const k = rowKey(r.values);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      const input = out;
      out = out.filter((_, i) => kept[i]);
      if (record) push({ kind: 'distinct', count: out.length, input: relOf(input), kept });
    }

    if (q.orderBy.length > 0) {
      const keyColumns: number[] = [];
      const fns = q.orderBy.map((o): ((r: OutRow) => Value) => {
        const e = o.expr;
        if (e.k === 'lit' && typeof e.v === 'number') {
          const n = e.v;
          if (!Number.isInteger(n) || n < 1 || n > items.length) throw new SqlError('syntax', `ORDER BY term out of range - should be between 1 and ${String(items.length)}`, null);
          keyColumns.push(n - 1);
          return (r) => r.values[n - 1] ?? null;
        }
        if (e.k === 'col' && e.table === null) {
          const idx = items.findIndex((i) => i.alias !== null && i.alias.toLowerCase() === e.name.toLowerCase());
          if (idx >= 0) {
            keyColumns.push(idx);
            return (r) => r.values[idx] ?? null;
          }
        }
        const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ');
        const same = items.findIndex((i) => norm(i.expr.text) === norm(e.text) || (e.k === 'col' && i.expr.k === 'col' && i.expr.name.toLowerCase() === e.name.toLowerCase() && (e.table === null || i.expr.table?.toLowerCase() === e.table.toLowerCase())));
        if (same >= 0) keyColumns.push(same);
        const ex = withAliases(e, items, cur.columns);
        return (r) => evaluate(ctx, ex, r.env);
      });
      const keyed = out.map((r, i) => ({ r, i, k: fns.map((f) => f(r)) }));
      keyed.sort((a, b) => {
        for (let x = 0; x < fns.length; x++) {
          let c = compareValues(a.k[x] ?? null, b.k[x] ?? null);
          if (q.orderBy[x]?.desc === true) c = -c;
          if (c !== 0) return c;
        }
        return a.i - b.i;
      });
      out = keyed.map((x) => x.r);
      if (record) push({ kind: 'order', keys: q.orderBy.map((o) => o.text), count: out.length, out: relOf(out), keyColumns });
    }

    if (q.limit !== null) {
      const constEnv: Env = { cols: [], row: [], outer, frame, group: null };
      const lim = intOf(ctx, q.limit, constEnv, 'LIMIT');
      const off = q.offset !== null ? intOf(ctx, q.offset, constEnv, 'OFFSET') : 0;
      const start = Math.min(out.length, Math.max(0, off));
      const end = lim < 0 ? out.length : Math.min(out.length, start + lim);
      if (record) push({ kind: 'limit', count: end - start, input: relOf(out), start, end });
      out = out.slice(start, end);
    }

    return relOf(out);
  } finally {
    ctx.ctes = savedCtes;
  }
}

const ORDINALS = ['1st', '2nd', '3rd'];

/**
 * UNION / UNION ALL / INTERSECT / EXCEPT, left to right. Each SELECT runs on its own (its stages are recorded in
 * turn), then one stage per operator shows the rows it combined. UNION, INTERSECT and EXCEPT return distinct rows,
 * where NULL counts as equal to NULL. A trailing ORDER BY / LIMIT applies to the combined result; ORDER BY names a
 * result column (as named by the first SELECT) or its position. Column names come from the first SELECT.
 */
function runCompound(ctx: Ctx, q: Select, outer: Env | null, frame: Frame, record: boolean): Relation {
  const push = (s: Stage) => {
    if (record) ctx.stages.push(s);
  };
  const plain = (s: Select): Select => ({ ...s, with: [], orderBy: [], limit: null, offset: null, compound: [] });
  const first = runSelect(ctx, plain(q), outer, frame, record);
  const columns = first.columns;
  let rows: readonly RelRow[] = first.rows;
  for (const arm of q.compound) {
    const word = arm.op === 'union' ? (arm.all ? 'UNION ALL' : 'UNION') : arm.op === 'intersect' ? 'INTERSECT' : 'EXCEPT';
    const right = runSelect(ctx, arm.q, outer, frame, record);
    if (right.columns.length !== columns.length) {
      throw new SqlError(
        'compound-columns',
        `SELECTs to the left and right of ${word} do not have the same number of result columns`,
        `Both sides of ${word} must select as many columns: ${String(columns.length)} on the left, ${String(right.columns.length)} on the right.`,
      );
    }
    const input = [...rows, ...right.rows];
    ctx.tick(input.length);
    let kept: boolean[];
    if (word === 'UNION ALL') kept = input.map(() => true);
    else if (word === 'UNION') {
      const seen = new Set<string>();
      kept = input.map((r) => {
        const k = rowKey(r.values);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    } else {
      const inRight = new Set(right.rows.map((r) => rowKey(r.values)));
      const seen = new Set<string>();
      kept = input.map((r, i) => {
        if (i >= rows.length) return false;
        const k = rowKey(r.values);
        if (seen.has(k) || inRight.has(k) !== (word === 'INTERSECT')) return false;
        seen.add(k);
        return true;
      });
    }
    const out = input.filter((_, i) => kept[i]);
    if (out.length > MAX_ROWS) throw new SqlError('budget', `interrupted: ${word} builds too many rows for the lab`, 'Add a WHERE to each SELECT so fewer rows are combined.');
    push({ kind: 'compound', op: word, count: out.length, input: { columns, rows: input }, leftCount: rows.length, kept });
    rows = out;
  }

  if (q.orderBy.length > 0) {
    const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ');
    const keyColumns = q.orderBy.map((o, n) => {
      const e = o.expr;
      if (e.k === 'lit' && typeof e.v === 'number') {
        if (!Number.isInteger(e.v) || e.v < 1 || e.v > columns.length) throw new SqlError('syntax', `${ORDINALS[n] ?? `${String(n + 1)}th`} ORDER BY term out of range - should be between 1 and ${String(columns.length)}`, null);
        return e.v - 1;
      }
      const idx = columns.findIndex((c) => norm(c.name) === norm(e.text) || (e.k === 'col' && c.name.toLowerCase() === e.name.toLowerCase()));
      if (idx < 0) {
        throw new SqlError(
          'no-column',
          `${ORDINALS[n] ?? `${String(n + 1)}th`} ORDER BY term does not match any column in the result set`,
          `After ${q.compound[0]?.op.toUpperCase() ?? 'UNION'}, sort by a result column: ${columns.map((c) => c.name).join(', ')} (or its position, e.g. ORDER BY 1).`,
        );
      }
      return idx;
    });
    const keyed = rows.map((r, i) => ({ r, i }));
    keyed.sort((a, b) => {
      for (let x = 0; x < keyColumns.length; x++) {
        const col = keyColumns[x] ?? 0;
        let c = compareValues(a.r.values[col] ?? null, b.r.values[col] ?? null);
        if (q.orderBy[x]?.desc === true) c = -c;
        if (c !== 0) return c;
      }
      return a.i - b.i;
    });
    rows = keyed.map((x) => x.r);
    push({ kind: 'order', keys: q.orderBy.map((o) => o.text), count: rows.length, out: { columns, rows }, keyColumns });
  }

  if (q.limit !== null) {
    const constEnv: Env = { cols: [], row: [], outer, frame, group: null };
    const lim = intOf(ctx, q.limit, constEnv, 'LIMIT');
    const off = q.offset !== null ? intOf(ctx, q.offset, constEnv, 'OFFSET') : 0;
    const start = Math.min(rows.length, Math.max(0, off));
    const end = lim < 0 ? rows.length : Math.min(rows.length, start + lim);
    push({ kind: 'limit', count: end - start, input: { columns, rows }, start, end });
    rows = rows.slice(start, end);
  }
  return { columns, rows };
}

// ---------------------------------------------------------------- writes

function tableFor(ctx: Ctx, name: string): TableData {
  const t = ctx.db.get(name.toLowerCase());
  if (t === undefined) throw noTable(ctx, name);
  return t;
}

function coerce(type: 'INTEGER' | 'TEXT', v: Value): Value {
  if (v === null) return null;
  if (type === 'INTEGER' && typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return Number(v);
  if (type === 'TEXT' && typeof v === 'number') return formatValue(v);
  return v;
}

function checkRow(db: Database, t: TableData, row: readonly Value[]): void {
  t.def.columns.forEach((c, i) => {
    const v = row[i] ?? null;
    if (c.notNull === true && v === null) throw new SqlError('constraint', `NOT NULL constraint failed: ${t.def.name}.${c.name}`, `${c.name} is required: give it a value.`);
    if (c.ref !== undefined && v !== null) {
      const parent = db.get(c.ref.table);
      const pi = parent?.def.columns.findIndex((pc) => pc.name === c.ref?.column) ?? -1;
      const exists = parent?.rows.some((r) => compareSql('=', r[pi] ?? null, v) === 1) ?? false;
      if (!exists) throw new SqlError('constraint', 'FOREIGN KEY constraint failed', `${t.def.name}.${c.name} = ${literal(v)} points to no row in ${c.ref.table}.`);
    }
  });
}

function checkUniquePk(t: TableData, rows: readonly (readonly Value[])[]): void {
  const pk = t.def.columns.findIndex((c) => c.pk === true);
  if (pk < 0) return;
  const seen = new Set<string>();
  for (const r of rows) {
    const k = rowKey([r[pk] ?? null]);
    if (seen.has(k)) throw new SqlError('constraint', `UNIQUE constraint failed: ${t.def.name}.${t.def.columns[pk]?.name ?? 'id'}`, `Another row already has ${t.def.columns[pk]?.name ?? 'id'} = ${formatValue(r[pk] ?? null)}.`);
    seen.add(k);
  }
}

/** Parent-side foreign key check: no child row may point to a removed key. */
function checkChildren(db: Database, t: TableData, removedKeys: readonly Value[]): void {
  if (removedKeys.length === 0) return;
  for (const child of db.values()) {
    child.def.columns.forEach((c, ci) => {
      if (c.ref?.table !== t.def.name) return;
      const hit = child.rows.find((r) => removedKeys.some((k) => compareSql('=', r[ci] ?? null, k) === 1));
      if (hit !== undefined) throw new SqlError('constraint', 'FOREIGN KEY constraint failed', `Rows in ${child.def.name} still point to ${t.def.name} ${formatValue(hit[ci] ?? null)} (${child.def.name}.${c.name}): change or delete them first.`);
    });
  }
}

function withTable(db: Database, t: TableData, rows: readonly (readonly Value[])[]): Map<string, TableData> {
  const next = new Map(db);
  next.set(t.def.name, { def: t.def, rows });
  return next;
}

function tableEnv(t: TableData, row: readonly Value[]): Env {
  return { cols: t.def.columns.map((c) => ({ name: c.name, table: t.def.name })), row, outer: null, frame: { correlated: false }, group: null };
}

function whereStage(ctx: Ctx, t: TableData, where: Expr | null): { matches: boolean[]; stages: Stage[] } {
  const rel: Relation = { columns: t.def.columns.map((c) => ({ name: c.name, table: t.def.name })), rows: t.rows.map((r) => ({ tag: formatValue(r[0] ?? null), values: r })) };
  const stages: Stage[] = [{ kind: 'from', table: t.def.name, alias: t.def.name, count: rel.rows.length, out: rel }];
  if (where === null) return { matches: t.rows.map(() => true), stages };
  const verdicts = t.rows.map((r) => truth(evaluate(ctx, where, tableEnv(t, r))));
  const { parts, joiner } = splitParts(where);
  const partVals = parts.length > 1 ? parts.map((p) => ({ text: p.text, values: t.rows.map((r) => truth(evaluate(ctx, p, tableEnv(t, r)))) })) : [];
  stages.push(...ctx.stages.splice(0));
  stages.push({ kind: 'where', cond: where.text, count: verdicts.filter((v) => v === 1).length, input: rel, verdicts, parts: partVals, joiner });
  return { matches: verdicts.map((v) => v === 1), stages };
}

function execInsert(ctx: Ctx, s: Extract<Statement, { k: 'insert' }>): { db: Database; stages: Stage[]; affected: number } {
  const t = tableFor(ctx, s.table);
  const cols = t.def.columns;
  let targetIdx: number[];
  if (s.columns !== null) {
    targetIdx = s.columns.map((c) => {
      const i = cols.findIndex((d) => d.name.toLowerCase() === c.toLowerCase());
      if (i < 0) {
        const guess = closest(c, cols.map((d) => d.name));
        throw new SqlError('no-column', `table ${t.def.name} has no column named ${c}`, guess !== null ? `Did you mean ${guess}?` : `Columns: ${cols.map((d) => d.name).join(', ')}.`);
      }
      return i;
    });
  } else targetIdx = cols.map((_, i) => i);

  let rawRows: Value[][];
  const emptyEnv: Env = { cols: [], row: [], outer: null, frame: { correlated: false }, group: null };
  if (s.rows !== null) {
    rawRows = s.rows.map((r) => {
      if (r.length !== targetIdx.length) {
        if (s.columns === null) throw new SqlError('values', `table ${t.def.name} has ${String(cols.length)} columns but ${String(r.length)} values were supplied`, `List the columns you fill: INSERT INTO ${t.def.name} (col1, col2) VALUES (…).`);
        throw new SqlError('values', `${String(r.length)} values for ${String(targetIdx.length)} columns`, 'Give one value per listed column, in the same order.');
      }
      return r.map((e) => evaluate(ctx, e, emptyEnv));
    });
  } else {
    const rel = runSelect(ctx, s.select as Select, null, { correlated: false }, false);
    ctx.stages = [];
    if (rel.columns.length !== targetIdx.length) throw new SqlError('values', `${String(rel.columns.length)} values for ${String(targetIdx.length)} columns`, null);
    rawRows = rel.rows.map((r) => [...r.values]);
  }

  const pk = cols.findIndex((c) => c.pk === true);
  let rows = [...t.rows];
  const added: Value[][] = [];
  for (const raw of rawRows) {
    const row: Value[] = cols.map(() => null);
    targetIdx.forEach((ci, k) => {
      row[ci] = coerce(cols[ci]?.type ?? 'TEXT', raw[k] ?? null);
    });
    if (pk >= 0 && row[pk] === null) {
      const max = rows.reduce<number>((m, r) => Math.max(m, typeof r[pk] === 'number' ? (r[pk] as number) : 0), 0);
      row[pk] = max + 1;
    }
    rows = [...rows, row];
    added.push(row);
  }
  const tmp = { def: t.def, rows };
  checkUniquePk(tmp, rows);
  const db = withTable(ctx.db, t, rows);
  for (const r of added) checkRow(db, tmp, r);
  const diff: DiffRow[] = added.map((values) => ({ status: 'added', values }));
  return { db, affected: added.length, stages: [{ kind: 'write', op: 'insert', table: t.def.name, count: added.length, columns: cols.map((c) => c.name), diff, noWhere: false, tableSize: rows.length }] };
}

function execUpdate(ctx: Ctx, s: Extract<Statement, { k: 'update' }>): { db: Database; stages: Stage[]; affected: number } {
  const t = tableFor(ctx, s.table);
  const cols = t.def.columns;
  const sets = s.sets.map((x) => {
    const i = cols.findIndex((c) => c.name.toLowerCase() === x.col.toLowerCase());
    if (i < 0) {
      const guess = closest(x.col, cols.map((c) => c.name));
      throw new SqlError('no-column', `no such column: ${x.col}`, guess !== null ? `Did you mean ${guess}?` : null);
    }
    return { i, expr: x.expr };
  });
  const { matches, stages } = whereStage(ctx, t, s.where);
  const diff: DiffRow[] = [];
  const pk = cols.findIndex((c) => c.pk === true);
  const removedKeys: Value[] = [];
  const rows = t.rows.map((r, ri) => {
    if (!matches[ri]) return r;
    const env = tableEnv(t, r);
    const next = [...r];
    for (const x of sets) next[x.i] = coerce(cols[x.i]?.type ?? 'TEXT', evaluate(ctx, x.expr, env));
    diff.push({ status: 'changed', values: next, before: r });
    if (pk >= 0 && compareSql('=', r[pk] ?? null, next[pk] ?? null) !== 1) removedKeys.push(r[pk] ?? null);
    return next;
  });
  const tmp = { def: t.def, rows };
  checkUniquePk(tmp, rows);
  const db = withTable(ctx.db, t, rows);
  for (const d of diff) checkRow(db, tmp, d.values);
  checkChildren(db, tmp, removedKeys);
  stages.push({ kind: 'write', op: 'update', table: t.def.name, count: diff.length, columns: cols.map((c) => c.name), diff, noWhere: s.where === null, tableSize: rows.length });
  return { db, stages, affected: diff.length };
}

function execDelete(ctx: Ctx, s: Extract<Statement, { k: 'delete' }>): { db: Database; stages: Stage[]; affected: number } {
  const t = tableFor(ctx, s.table);
  const { matches, stages } = whereStage(ctx, t, s.where);
  const pk = t.def.columns.findIndex((c) => c.pk === true);
  const deleted = t.rows.filter((_, i) => matches[i]);
  const rows = t.rows.filter((_, i) => !matches[i]);
  const db = withTable(ctx.db, t, rows);
  if (pk >= 0) checkChildren(db, { def: t.def, rows }, deleted.map((r) => r[pk] ?? null));
  const diff: DiffRow[] = deleted.map((values) => ({ status: 'deleted', values }));
  stages.push({ kind: 'write', op: 'delete', table: t.def.name, count: deleted.length, columns: t.def.columns.map((c) => c.name), diff, noWhere: s.where === null, tableSize: rows.length });
  return { db, stages, affected: deleted.length };
}

// ---------------------------------------------------------------- sessions

export function createSession(db: Database = BASE_DB): SqlSession {
  return { db, snapshot: null, txChanges: 0, tx: 'autocommit', lastRollbackRestored: 0 };
}

function execStatement(ctx: Ctx, session: SqlSession, s: Statement): { session: SqlSession; outcome: StatementOutcome } {
  switch (s.k) {
    case 'select': {
      const rel = runSelect(ctx, s.q, null, { correlated: false }, true);
      return { session, outcome: { kind: 'select', text: s.text, stages: ctx.stages, result: rel, affected: 0 } };
    }
    case 'insert':
    case 'update':
    case 'delete': {
      const r = s.k === 'insert' ? execInsert(ctx, s) : s.k === 'update' ? execUpdate(ctx, s) : execDelete(ctx, s);
      const open = session.snapshot !== null;
      const next: SqlSession = { ...session, db: r.db, txChanges: open ? session.txChanges + r.affected : 0, tx: open ? 'open' : 'autocommit' };
      return { session: next, outcome: { kind: s.k, text: s.text, stages: r.stages, result: null, affected: r.affected } };
    }
    case 'begin': {
      if (session.snapshot !== null) throw new SqlError('transaction', 'cannot start a transaction within a transaction', 'A transaction is already OPEN: COMMIT or ROLLBACK first.');
      const next: SqlSession = { ...session, snapshot: session.db, txChanges: 0, tx: 'open', lastRollbackRestored: 0 };
      return { session: next, outcome: { kind: 'begin', text: s.text, stages: [{ kind: 'tx', action: 'begin', count: 0, restored: 0 }], result: null, affected: 0 } };
    }
    case 'commit': {
      if (session.snapshot === null) throw new SqlError('transaction', 'cannot commit - no transaction is active', 'Start one with BEGIN first; without it, each change is saved at once.');
      const next: SqlSession = { ...session, snapshot: null, tx: 'committed', lastRollbackRestored: 0 };
      return { session: next, outcome: { kind: 'commit', text: s.text, stages: [{ kind: 'tx', action: 'commit', count: session.txChanges, restored: 0 }], result: null, affected: 0 } };
    }
    case 'rollback': {
      if (session.snapshot === null) throw new SqlError('transaction', 'cannot rollback - no transaction is active', 'Only changes made after BEGIN can be rolled back.');
      const next: SqlSession = { db: session.snapshot, snapshot: null, txChanges: 0, tx: 'rolled-back', lastRollbackRestored: session.txChanges };
      return { session: next, outcome: { kind: 'rollback', text: s.text, stages: [{ kind: 'tx', action: 'rollback', count: session.txChanges, restored: session.txChanges }], result: null, affected: 0 } };
    }
  }
}

function errorInfo(e: SqlError, statement: number): SqlErrorInfo {
  return { message: e.message, hint: e.hint, code: e.code, statement };
}

/**
 * Run a script (one or more statements) on a session. Statements run in order; the first error stops the
 * script and earlier statements stay applied, as in the sqlite3 shell. Never throws for SQL problems.
 */
export function runSql(session: SqlSession, src: string): RunOutput {
  const { statements, error: parseError } = parseIncremental(src);
  const outcomes: StatementOutcome[] = [];
  let cur = session;
  let steps = 0;
  for (let i = 0; i < statements.length; i++) {
    const ctx = new Ctx(cur.db, steps);
    try {
      const r = execStatement(ctx, cur, statements[i] as Statement);
      cur = r.session;
      outcomes.push(r.outcome);
      steps = ctx.steps;
    } catch (e) {
      if (e instanceof SqlError) return { session: cur, statements: outcomes, error: errorInfo(e, i) };
      throw e;
    }
  }
  if (parseError !== null) return { session: cur, statements: outcomes, error: errorInfo(parseError, outcomes.length) };
  return { session: cur, statements: outcomes, error: null };
}

/** The last SELECT result of a run, if any. */
export function lastResult(out: RunOutput): Relation | null {
  for (let i = out.statements.length - 1; i >= 0; i--) {
    const r = out.statements[i]?.result;
    if (r !== null && r !== undefined) return r;
  }
  return null;
}

/** Convenience: run read-only SQL on a database and return the last SELECT result (throws on error). */
export function query(src: string, db: Database = BASE_DB): Relation {
  const out = runSql(createSession(db), src);
  if (out.error !== null) throw new Error(`${out.error.message} (in: ${src})`);
  const r = lastResult(out);
  if (r === null) throw new Error(`no SELECT in: ${src}`);
  return r;
}
