/**
 * Grading by results, never by the text the learner typed: a query is right when its result set matches the
 * target produced by the engine (order-sensitive only when the challenge asks for an order), a change is right
 * when the data afterwards matches, and a prediction is right when it matches what the engine computes.
 */
import type { AttemptOutcome } from '../shared/types.ts';
import { createSession, lastResult, query, runSql } from './exec.ts';
import type { ChallengeInstance, PredictOption } from './katas.ts';
import type { Database, Relation, RunOutput, SqlSession, Stage, StageKind, Value } from './types.ts';
import { BASE_DB } from './dataset.ts';
import { formatValue, rowKey } from './values.ts';

export interface SqlGrade {
  readonly correct: boolean;
  readonly outcome: AttemptOutcome;
  readonly explanation: string;
  readonly misconception?: string;
}

export interface ResultDiff {
  readonly ok: boolean;
  readonly code: string | null;
  readonly message: string;
}

export interface CompareOptions {
  readonly ordered?: boolean;
  /** Result column names whose sequence must match when ordered (ties may come in any order). */
  readonly orderKeys?: readonly string[];
  /** Column names the result must carry (case-insensitive), e.g. an alias. */
  readonly columns?: readonly string[];
}

function normKey(values: readonly Value[]): string {
  return rowKey(values.map((v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v)));
}

function multiset(rel: Relation): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rel.rows) {
    const k = normKey(r.values);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

function sameMultiset(a: Relation, b: Relation): boolean {
  if (a.rows.length !== b.rows.length) return false;
  const ma = multiset(a);
  const mb = multiset(b);
  if (ma.size !== mb.size) return false;
  for (const [k, n] of ma) if (mb.get(k) !== n) return false;
  return true;
}

function plural(n: number, word: string): string {
  return `${String(n)} ${word}${n === 1 ? '' : 's'}`;
}

/** Reorder the columns of `rel` by a permutation (used to detect "same data, other column order"). */
function permute(rel: Relation, order: readonly number[]): Relation {
  return { columns: order.map((i) => rel.columns[i] ?? { name: '?', table: null }), rows: rel.rows.map((r) => ({ tag: r.tag, values: order.map((i) => r.values[i] ?? null) })) };
}

function permutations(n: number): number[][] {
  if (n > 5) return [];
  const out: number[][] = [];
  const rec = (prefix: number[], rest: number[]) => {
    if (rest.length === 0) out.push(prefix);
    rest.forEach((x, i) => rec([...prefix, x], [...rest.slice(0, i), ...rest.slice(i + 1)]));
  };
  rec([], Array.from({ length: n }, (_, i) => i));
  return out;
}

function keySequence(rel: Relation, keys: readonly string[]): string[] | null {
  const idx = keys.map((k) => rel.columns.findIndex((c) => c.name.toLowerCase() === k.toLowerCase()));
  if (idx.some((i) => i < 0)) return null;
  return rel.rows.map((r) => normKey(idx.map((i) => r.values[i] ?? null)));
}

/** Compare a learner result with the target. */
export function compareResults(got: Relation, want: Relation, opts: CompareOptions = {}): ResultDiff {
  const gc = got.columns.length;
  const wc = want.columns.length;
  if (gc !== wc) {
    return { ok: false, code: 'wrong-columns', message: `Your result has ${plural(gc, 'column')}; the target has ${String(wc)}: ${want.columns.map((c) => c.name).join(', ')}.` };
  }
  if (!sameMultiset(got, want)) {
    if (got.rows.length !== want.rows.length) return { ok: false, code: 'wrong-row-count', message: `Your result has ${plural(got.rows.length, 'row')}; the target has ${String(want.rows.length)}.` };
    const swapped = permutations(gc).some((p) => p.some((x, i) => x !== i) && sameMultiset(permute(got, p), want));
    if (swapped) return { ok: false, code: 'column-order', message: `Same data, but the columns are in another order: ${want.columns.map((c) => c.name).join(', ')}.` };
    return { ok: false, code: 'wrong-rows', message: 'Same number of rows, but some values differ from the target.' };
  }
  if (opts.ordered === true) {
    const keys = opts.orderKeys ?? [];
    const gs = keys.length > 0 ? keySequence(got, keys) : null;
    const ws = keys.length > 0 ? keySequence(want, keys) : null;
    const inOrder = gs !== null && ws !== null ? gs.every((k, i) => k === ws[i]) : got.rows.every((r, i) => normKey(r.values) === normKey(want.rows[i]?.values ?? []));
    if (!inOrder) return { ok: false, code: 'wrong-order', message: 'Right rows, but not in the requested order.' };
  }
  if (opts.columns !== undefined) {
    const missing = opts.columns.filter((n) => !got.columns.some((c) => c.name.toLowerCase() === n.toLowerCase()));
    if (missing.length > 0) return { ok: false, code: 'wrong-column-name', message: `Right data; now name the column ${missing.join(', ')} with AS.` };
  }
  return { ok: true, code: null, message: '' };
}

/** Exact equality, column names included (used to recognise a known trap). */
function identical(a: Relation, b: Relation, ordered: boolean): boolean {
  if (a.columns.length !== b.columns.length) return false;
  if (!a.columns.every((c, i) => c.name.toLowerCase() === (b.columns[i]?.name ?? '').toLowerCase())) return false;
  if (ordered) return a.rows.length === b.rows.length && a.rows.every((r, i) => normKey(r.values) === normKey(b.rows[i]?.values ?? []));
  return sameMultiset(a, b);
}

function graded(correct: boolean, assisted: boolean, explanation: string, misconception?: string): SqlGrade {
  const outcome: AttemptOutcome = correct ? (assisted ? 'assisted' : 'success') : 'missed';
  return misconception === undefined ? { correct, outcome, explanation } : { correct, outcome, explanation, misconception };
}

const targetCache = new Map<string, Relation>();

/** The target result of a query challenge (cached per solution text). */
export function targetOf(sql: string): Relation {
  let r = targetCache.get(sql);
  if (r === undefined) {
    r = query(sql);
    targetCache.set(sql, r);
  }
  return r;
}

/** The data a change challenge expects: the solution applied to the base data, read by the check query. */
export function expectedState(c: ChallengeInstance): Relation {
  const out = runSql(createSession(BASE_DB), c.solution ?? '');
  if (out.error !== null) throw new Error(`solution of ${c.scenarioId} fails: ${out.error.message}`);
  return query(c.check ?? 'SELECT 1', out.session.db);
}

/**
 * Grade one Run of a query/fix challenge. Returns null when the run gives nothing to grade
 * (an SQL error: the tool shows it, it is not a wrong answer).
 */
export function gradeQuery(c: ChallengeInstance, run: RunOutput, assisted: boolean): SqlGrade | null {
  if (run.error !== null) return null;
  const got = lastResult(run);
  if (got === null) return null;
  const want = targetOf(c.solution ?? '');
  const opts: CompareOptions = { ...(c.ordered === true ? { ordered: true } : {}), ...(c.orderKeys !== undefined ? { orderKeys: c.orderKeys } : {}), ...(c.columns !== undefined ? { columns: c.columns } : {}) };
  const diff = compareResults(got, want, opts);
  if (diff.ok) return graded(true, assisted, c.win);
  for (const t of c.traps) {
    let trap: Relation;
    try {
      trap = targetOf(t.sql);
    } catch {
      continue;
    }
    if (identical(got, trap, c.ordered === true)) return graded(false, assisted, t.message, t.code);
  }
  return graded(false, assisted, diff.message, diff.code ?? 'wrong-result');
}

function tableKey(db: Database): string {
  return [...db.values()].map((t) => `${t.def.name}:${t.rows.map((r) => normKey(r)).join('|')}`).join('#');
}

/** How many rows differ between two databases (added + removed + changed, by primary key). */
export function changedRows(before: Database, after: Database): number {
  let n = 0;
  for (const [name, t] of after) {
    const b = before.get(name);
    if (b === undefined) continue;
    const pk = t.def.columns.findIndex((c) => c.pk === true);
    const idx = new Map(b.rows.map((r) => [normKey([r[pk] ?? null]), normKey(r)]));
    const seen = new Set<string>();
    for (const r of t.rows) {
      const k = normKey([r[pk] ?? null]);
      seen.add(k);
      const old = idx.get(k);
      if (old === undefined || old !== normKey(r)) n++;
    }
    for (const k of idx.keys()) if (!seen.has(k)) n++;
  }
  return n;
}

export type ChangeVerdict = { readonly kind: 'grade'; readonly grade: SqlGrade } | { readonly kind: 'nudge'; readonly text: string } | { readonly kind: 'none' };

/** Grade the session after a Run of a change challenge (INSERT / UPDATE / DELETE, maybe in a transaction). */
export function gradeChange(c: ChallengeInstance, session: SqlSession, assisted: boolean): ChangeVerdict {
  const base = BASE_DB;
  if (session.snapshot !== null) return { kind: 'nudge', text: 'The transaction is still OPEN: COMMIT to keep the change, ROLLBACK to undo it.' };
  if (tableKey(session.db) === tableKey(base)) return { kind: 'none' };
  const got = query(c.check ?? 'SELECT 1', session.db);
  const want = expectedState(c);
  if (sameMultiset(got, want) && got.rows.length === want.rows.length) {
    if (c.tx === 'committed' && session.tx !== 'committed') return { kind: 'grade', grade: graded(false, assisted, 'Right data, but saved without a transaction: start with BEGIN, end with COMMIT.', 'no-transaction') };
    return { kind: 'grade', grade: graded(true, assisted, c.win) };
  }
  for (const t of c.traps) {
    const out = runSql(createSession(base), t.sql);
    if (out.error !== null) continue;
    if (tableKey(out.session.db) === tableKey(session.db)) return { kind: 'grade', grade: graded(false, assisted, t.message, t.code) };
  }
  const wantDb = runSql(createSession(base), c.solution ?? '').session.db;
  const mine = changedRows(base, session.db);
  const theirs = changedRows(base, wantDb);
  const msg = mine !== theirs ? `Your change touched ${plural(mine, 'row')}; the target touches ${String(theirs)}. Reset the data and try again.` : 'Same number of rows changed, but not the same values. Reset the data and try again.';
  return { kind: 'grade', grade: graded(false, assisted, msg, mine > theirs ? 'too-many-rows' : mine < theirs ? 'too-few-rows' : 'wrong-values') };
}

/** Grade a rollback challenge: a write happened inside a transaction, then ROLLBACK restored the data. */
export function gradeRollback(c: ChallengeInstance, session: SqlSession, assisted: boolean): ChangeVerdict {
  const same = tableKey(session.db) === tableKey(BASE_DB);
  if (session.tx === 'rolled-back' && session.lastRollbackRestored > 0 && same) return { kind: 'grade', grade: graded(true, assisted, c.win) };
  if (session.snapshot !== null) {
    return session.txChanges > 0 ? { kind: 'nudge', text: 'Changed, but the transaction is still OPEN. Undo it: run ROLLBACK;' } : { kind: 'none' };
  }
  if (!same) return { kind: 'grade', grade: graded(false, assisted, 'Without BEGIN the change was saved at once. Reset the data, then start with BEGIN.', 'autocommit-no-undo') };
  return { kind: 'none' };
}

/** The stage a prediction asks about: the last stage of that kind in the run (or the final result). */
export function stageCount(run: RunOutput, kind: StageKind | 'result'): number {
  if (kind !== 'result') {
    for (let i = run.statements.length - 1; i >= 0; i--) {
      const st = run.statements[i]?.stages ?? [];
      for (let j = st.length - 1; j >= 0; j--) {
        const s = st[j] as Stage;
        if (s.kind === kind) return s.count;
      }
    }
  }
  return lastResult(run)?.rows.length ?? 0;
}

function valueOf(run: RunOutput): Value {
  return lastResult(run)?.rows[0]?.values[0] ?? null;
}

/** Numeric options of a prediction: the engine's answer plus one option per misconception, deduplicated. */
export function predictOptions(c: ChallengeInstance): readonly PredictOption[] {
  if (c.options !== undefined) return c.options;
  // The answer reads the asked stage; a misconception's number is what its own query would show.
  const measure = (sql: string, atStage: boolean): string => {
    const run = runSql(createSession(BASE_DB), sql);
    if (run.error !== null) throw new Error(`prediction SQL fails in ${c.scenarioId}: ${run.error.message}`);
    if (c.ask === 'value') return formatValue(valueOf(run));
    const result = lastResult(run);
    return String(atStage || result === null ? stageCount(run, c.stage ?? 'result') : result.rows.length);
  };
  const right = measure(c.starter, true);
  const opts: PredictOption[] = [{ id: right, label: right, correct: true, why: c.win }];
  for (const d of c.traps) {
    const v = measure(d.sql, false);
    if (opts.some((o) => o.id === v)) continue;
    opts.push({ id: v, label: v, correct: false, why: d.message, code: d.code });
  }
  // Keep at least three choices: nearby counts, explained generically.
  const n = Number(right);
  for (const delta of [1, -1, 2]) {
    if (opts.length >= 3) break;
    const v = String(n + delta);
    if (n + delta < 0 || opts.some((o) => o.id === v)) continue;
    opts.push({ id: v, label: v, correct: false, why: 'Not quite: follow the rows stage by stage in the pipeline.', code: 'miscount' });
  }
  return [...opts].sort((a, b) => Number(a.id) - Number(b.id));
}

/** Grade a picked option of a prediction or a choice. */
export function gradePick(c: ChallengeInstance, optionId: string, assisted: boolean): SqlGrade {
  const opt = predictOptions(c).find((o) => o.id === optionId);
  if (opt === undefined) return graded(false, assisted, 'Pick one of the options.', 'no-option');
  return opt.correct ? graded(true, assisted, c.win) : graded(false, assisted, opt.why, opt.code ?? 'wrong-prediction');
}
