import { describe, expect, it } from 'vitest';
import { createSession, runSql } from './exec.ts';
import { gradeChange, gradePick, gradeQuery, gradeRollback, predictOptions } from './grade.ts';
import { SQL_MODULES, challengeAt, challengeIds, kataRound, listScenarioIds, scenarioById, variantCount } from './katas.ts';

const all = listScenarioIds().map((id) => {
  const c = scenarioById(id);
  if (c === null) throw new Error(id);
  return c;
});

describe('SQL katas: structure', () => {
  it('eight modules with 5–7 chained challenges, three variants each', () => {
    expect(SQL_MODULES).toEqual(['Q01', 'Q02', 'Q03', 'Q04', 'Q05', 'Q06', 'Q07', 'Q08']);
    for (const m of SQL_MODULES) {
      const ids = challengeIds(m);
      expect(ids.length, m).toBeGreaterThanOrEqual(5);
      expect(ids.length, m).toBeLessThanOrEqual(7);
      for (const id of ids) expect(variantCount(id), id).toBe(3);
    }
  });

  it('scenario ids start with sql, are unique and resolve', () => {
    const ids = listScenarioIds();
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id.startsWith('sql-')).toBe(true);
      expect(scenarioById(id)?.scenarioId).toBe(id);
    }
    expect(scenarioById('sql-q01-star-z')).toBeNull();
    expect(scenarioById('py-p01-x-a')).toBeNull();
  });

  it('goals are one short plain line (≤ 80 chars) with no unfilled template', () => {
    for (const c of all) {
      expect(c.goal.length, `${c.scenarioId}: ${c.goal}`).toBeLessThanOrEqual(80);
      expect(c.goal).not.toMatch(/\n|\{\w+\}/);
      for (const text of [c.win, c.why, ...c.hints, c.starter, c.solution ?? '', ...c.traps.map((t) => t.sql + t.message + t.code)]) expect(text, c.scenarioId).not.toMatch(/\{\w+\}/);
    }
  });

  it('Again (next round) gives new variants; the same round is deterministic', () => {
    for (const m of SQL_MODULES) {
      const r0 = kataRound(m, 0).map((c) => c.scenarioId);
      expect(kataRound(m, 0).map((c) => c.scenarioId)).toEqual(r0);
      const r1 = kataRound(m, 1).map((c) => c.scenarioId);
      r0.forEach((id, i) => expect(r1[i]).not.toBe(id));
    }
    expect(challengeAt('Q05', 0, 0)?.scenarioId).toBe('sql-q05-inner-a');
  });
});

describe('SQL katas: every variant is solvable and every known mistake is named', () => {
  for (const c of all) {
    it(`${c.scenarioId} (${c.kind})`, () => {
      if (c.kind === 'query' || c.kind === 'fix') {
        const good = gradeQuery(c, runSql(createSession(), c.solution ?? ''), false);
        expect(good?.correct, 'solution').toBe(true);
        expect(gradeQuery(c, runSql(createSession(), c.solution ?? ''), true)?.outcome).toBe('assisted');
        for (const t of c.traps) {
          const g = gradeQuery(c, runSql(createSession(), t.sql), false);
          expect(g?.correct, t.sql).toBe(false);
          expect(g?.misconception, t.sql).toBe(t.code);
          expect(g?.outcome).toBe('missed');
        }
        const other = gradeQuery(c, runSql(createSession(), 'SELECT 1 WHERE 0'), false);
        expect(other?.correct).toBe(false);
        expect(other?.misconception ?? '').not.toBe('');
        if (c.kind === 'fix') {
          const broken = runSql(createSession(), c.starter);
          expect(broken.error, 'a fix challenge starts broken').not.toBeNull();
          expect(gradeQuery(c, broken, false)).toBeNull();
        }
      } else if (c.kind === 'change') {
        const ok = gradeChange(c, runSql(createSession(), c.solution ?? '').session, false);
        expect(ok.kind === 'grade' && ok.grade.correct).toBe(true);
        for (const t of c.traps) {
          const v = gradeChange(c, runSql(createSession(), t.sql).session, false);
          expect(v.kind === 'grade' && !v.grade.correct && v.grade.misconception === t.code, t.sql).toBe(true);
        }
        // A preview (SELECT only) is never graded.
        expect(gradeChange(c, runSql(createSession(), 'SELECT * FROM tickets').session, false).kind).toBe('none');
      } else if (c.kind === 'rollback') {
        const started = runSql(createSession(), c.starter);
        expect(started.error).toBeNull();
        expect(gradeRollback(c, started.session, false).kind).toBe('nudge');
        const done = runSql(started.session, 'ROLLBACK;');
        const v = gradeRollback(c, done.session, false);
        expect(v.kind === 'grade' && v.grade.correct).toBe(true);
        // Without BEGIN the change cannot be undone: a named mistake.
        const stmt = c.starter.split(';')[1]?.trim() ?? '';
        const auto = gradeRollback(c, runSql(createSession(), stmt).session, false);
        expect(auto.kind === 'grade' && auto.grade.misconception === 'autocommit-no-undo').toBe(true);
      } else {
        const opts = predictOptions(c);
        expect(opts.length).toBeGreaterThanOrEqual(3);
        expect(new Set(opts.map((o) => o.id)).size).toBe(opts.length);
        const right = opts.filter((o) => o.correct);
        expect(right).toHaveLength(1);
        expect(gradePick(c, right[0]?.id ?? '', false).correct).toBe(true);
        const named = opts.filter((o) => !o.correct && o.code !== undefined && o.code !== 'miscount');
        expect(named.length, 'at least one wrong choice names a misconception').toBeGreaterThanOrEqual(1);
        for (const o of named) {
          const g = gradePick(c, o.id, false);
          expect(g.correct).toBe(false);
          expect(g.misconception).toBe(o.code);
        }
        expect(runSql(createSession(), c.starter).error).toBeNull();
      }
    });
  }
});

describe('SQL katas: the teachable traps work end to end', () => {
  it('Q07: UPDATE without WHERE is named, and DELETE without WHERE inside BEGIN is undone by ROLLBACK', () => {
    const upd = scenarioById('sql-q07-update-a');
    if (upd === null) throw new Error('missing');
    const v = gradeChange(upd, runSql(createSession(), upd.starter).session, false);
    expect(v.kind === 'grade' && v.grade.misconception === 'update-without-where').toBe(true);
    const rb = scenarioById('sql-q07-rollback-a');
    if (rb === null) throw new Error('missing');
    const s1 = runSql(createSession(), rb.starter);
    expect(s1.statements[2]?.result?.rows[0]?.values).toEqual([0]);
    const s2 = runSql(s1.session, 'ROLLBACK');
    expect(runSql(s2.session, 'SELECT COUNT(*) FROM tickets').statements[0]?.result?.rows[0]?.values).toEqual([40]);
  });

  it('Q07 delete: an open transaction is a nudge, not a grade; COMMIT completes it', () => {
    const c = scenarioById('sql-q07-delete-a');
    if (c === null) throw new Error('missing');
    const open = runSql(createSession(), "BEGIN; DELETE FROM tickets WHERE status = 'closed' AND opened < '2025-03-25';");
    expect(gradeChange(c, open.session, false).kind).toBe('nudge');
    const v = gradeChange(c, runSql(open.session, 'COMMIT').session, false);
    expect(v.kind === 'grade' && v.grade.correct).toBe(true);
    const noTx = gradeChange(c, runSql(createSession(), "DELETE FROM tickets WHERE status = 'closed' AND opened < '2025-03-25'").session, false);
    expect(noTx.kind === 'grade' && noTx.grade.misconception === 'no-transaction').toBe(true);
  });

  it('ordered challenges accept any order of ties but reject a wrong order', () => {
    const c = scenarioById('sql-q03-order-a');
    if (c === null) throw new Error('missing');
    // Ties on purchased (lab-srv-02 / lab-srv-03, lab-ws-01 / lab-ws-02) may come in either order.
    const tieSwap = 'SELECT hostname, purchased FROM devices ORDER BY purchased DESC, hostname DESC';
    expect(gradeQuery(c, runSql(createSession(), tieSwap), false)?.correct).toBe(true);
    expect(gradeQuery(c, runSql(createSession(), 'SELECT hostname, purchased FROM devices'), false)?.misconception).toBe('wrong-order');
  });

  it('results are compared, not text: an equivalent query is accepted', () => {
    const c = scenarioById('sql-q08-in-sub-a');
    if (c === null) throw new Error('missing');
    const join = "SELECT t.id, t.subject FROM tickets t JOIN devices d ON d.id = t.device_id WHERE d.os = 'macOS 15'";
    expect(gradeQuery(c, runSql(createSession(), join), false)?.correct).toBe(true);
  });

  it('the alias challenge asks for the column name', () => {
    const c = scenarioById('sql-q01-alias-a');
    if (c === null) throw new Error('missing');
    expect(gradeQuery(c, runSql(createSession(), 'SELECT hostname AS MACHINE FROM devices'), false)?.correct).toBe(true);
    expect(gradeQuery(c, runSql(createSession(), 'SELECT hostname AS host FROM devices'), false)?.misconception).toBe('wrong-column-name');
  });

  it('columns in another order are diagnosed', () => {
    const c = scenarioById('sql-q01-columns-a');
    if (c === null) throw new Error('missing');
    expect(gradeQuery(c, runSql(createSession(), 'SELECT os, hostname FROM devices'), false)?.misconception).toBe('column-order');
  });
});
