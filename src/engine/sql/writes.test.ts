import { describe, expect, it } from 'vitest';
import { BASE_DB } from './dataset.ts';
import { createSession, query, runSql } from './exec.ts';
import type { SqlSession, Stage } from './types.ts';

function run(session: SqlSession, sql: string) {
  const out = runSql(session, sql);
  expect(out.error, sql).toBeNull();
  return out;
}
const count = (s: SqlSession, table = 'tickets') => query(`SELECT COUNT(*) FROM ${table}`, s.db).rows[0]?.values[0];
const writeStage = (stages: readonly Stage[]) => stages.find((x) => x.kind === 'write');

describe('INSERT', () => {
  it('inserts with a column list; unlisted columns are NULL; the id is assigned', () => {
    const out = run(createSession(), "INSERT INTO tickets (opened, subject, priority, status) VALUES ('2025-06-10', 'Projector bulb', 'low', 'open')");
    expect(out.statements[0]?.affected).toBe(1);
    expect(query('SELECT * FROM tickets WHERE id = 41', out.session.db).rows[0]?.values).toEqual([41, '2025-06-10', 'Projector bulb', 'low', 'open', null, null, null]);
    const w = writeStage(out.statements[0]?.stages ?? []);
    expect(w?.kind === 'write' && w.op === 'insert' && w.diff[0]?.status === 'added').toBe(true);
  });

  it('inserts several rows and without a column list', () => {
    const out = run(createSession(), "INSERT INTO teams VALUES (6, 'Labs'), (7, 'Field')");
    expect(count(out.session, 'teams')).toBe(7);
  });

  it('applies column affinity to numeric text', () => {
    const out = run(createSession(), "INSERT INTO teams (id, name) VALUES ('8', 'Ops')");
    expect(query('SELECT id FROM teams WHERE name = \'Ops\'', out.session.db).rows[0]?.values[0]).toBe(8);
  });

  it.each([
    ["INSERT INTO tickets (subject, priority, status) VALUES ('x', 'low', 'open')", 'NOT NULL constraint failed: tickets.opened'],
    ["INSERT INTO teams (id, name) VALUES (1, 'Dup')", 'UNIQUE constraint failed: teams.id'],
    ["INSERT INTO users (username, team_id, active) VALUES ('user13', 9, 1)", 'FOREIGN KEY constraint failed'],
    ["INSERT INTO teams VALUES (6)", 'table teams has 2 columns but 1 values were supplied'],
    ["INSERT INTO teams (id, name) VALUES (6)", '1 values for 2 columns'],
    ["INSERT INTO teams (id, nme) VALUES (6, 'x')", 'table teams has no column named nme'],
  ])('%s fails: %s', (sql, message) => {
    const out = runSql(createSession(), sql);
    expect(out.error?.message).toBe(message);
    expect(out.session.db).toBe(BASE_DB);
  });
});

describe('UPDATE', () => {
  it('changes only the rows WHERE keeps and records old → new', () => {
    const out = run(createSession(), "UPDATE tickets SET status = 'closed', minutes = 15 WHERE id = 26");
    expect(out.statements[0]?.affected).toBe(1);
    const w = writeStage(out.statements[0]?.stages ?? []);
    if (w?.kind !== 'write') throw new Error('no write stage');
    expect(w.noWhere).toBe(false);
    expect(w.diff[0]?.before?.[4]).toBe('open');
    expect(w.diff[0]?.values[4]).toBe('closed');
    expect(out.statements[0]?.stages.some((s) => s.kind === 'where' && s.count === 1)).toBe(true);
  });

  it('without WHERE every row changes, and the stage says so', () => {
    const out = run(createSession(), "UPDATE tickets SET priority = 'low'");
    const w = writeStage(out.statements[0]?.stages ?? []);
    expect(w?.kind === 'write' && w.noWhere && w.count === 40).toBe(true);
  });

  it('SET expressions read the old row', () => {
    const out = run(createSession(), 'UPDATE tickets SET minutes = minutes * 2 WHERE id = 1');
    expect(query('SELECT minutes FROM tickets WHERE id = 1', out.session.db).rows[0]?.values[0]).toBe(20);
  });

  it('refuses a broken foreign key or a NULL in a required column', () => {
    expect(runSql(createSession(), 'UPDATE tickets SET assignee_id = 99 WHERE id = 1').error?.message).toBe('FOREIGN KEY constraint failed');
    expect(runSql(createSession(), 'UPDATE tickets SET status = NULL WHERE id = 1').error?.message).toBe('NOT NULL constraint failed: tickets.status');
  });
});

describe('DELETE', () => {
  it('deletes the rows WHERE keeps', () => {
    const out = run(createSession(), "DELETE FROM tickets WHERE status = 'closed' AND opened < '2025-02-01'");
    expect(out.statements[0]?.affected).toBe(8);
    expect(count(out.session)).toBe(32);
  });

  it('refuses to delete a parent row that children still point to', () => {
    const out = runSql(createSession(), 'DELETE FROM devices WHERE id = 3');
    expect(out.error?.message).toBe('FOREIGN KEY constraint failed');
    expect(out.error?.hint).toMatch(/tickets/);
  });

  it('can delete a team with no members', () => {
    expect(count(run(createSession(), 'DELETE FROM teams WHERE id = 5').session, 'teams')).toBe(4);
  });
});

describe('transactions', () => {
  it('ROLLBACK restores everything changed since BEGIN (the DELETE-without-WHERE trap)', () => {
    let s = createSession();
    let out = run(s, 'BEGIN; DELETE FROM tickets; SELECT COUNT(*) FROM tickets;');
    s = out.session;
    expect(s.tx).toBe('open');
    expect(s.txChanges).toBe(40);
    expect(out.statements[2]?.result?.rows[0]?.values).toEqual([0]);
    const w = writeStage(out.statements[1]?.stages ?? []);
    expect(w?.kind === 'write' && w.noWhere && w.diff.every((d) => d.status === 'deleted')).toBe(true);
    out = run(s, 'ROLLBACK;');
    s = out.session;
    expect(s.tx).toBe('rolled-back');
    expect(s.lastRollbackRestored).toBe(40);
    expect(s.db).toBe(BASE_DB);
    expect(count(s)).toBe(40);
  });

  it('COMMIT keeps the changes', () => {
    const out = run(createSession(), 'BEGIN; DELETE FROM tickets WHERE id = 1; COMMIT;');
    expect(out.session.tx).toBe('committed');
    expect(out.session.snapshot).toBeNull();
    expect(count(out.session)).toBe(39);
  });

  it('writes outside a transaction are saved at once (autocommit)', () => {
    const out = run(createSession(), 'DELETE FROM tickets WHERE id = 1');
    expect(out.session.tx).toBe('autocommit');
    expect(runSql(out.session, 'ROLLBACK').error?.message).toBe('cannot rollback - no transaction is active');
  });

  it.each([
    ['BEGIN; BEGIN;', 'cannot start a transaction within a transaction'],
    ['COMMIT;', 'cannot commit - no transaction is active'],
    ['ROLLBACK;', 'cannot rollback - no transaction is active'],
  ])('%s → %s', (sql, message) => {
    expect(runSql(createSession(), sql).error?.message).toBe(message);
  });

  it('a failed statement inside a transaction leaves it open and the data unchanged', () => {
    const out = runSql(createSession(), 'BEGIN; DELETE FROM devices;');
    expect(out.error?.message).toBe('FOREIGN KEY constraint failed');
    expect(out.session.tx).toBe('open');
    expect(count(out.session, 'devices')).toBe(15);
  });

  it('never mutates the base data', () => {
    run(createSession(), "UPDATE tickets SET status = 'closed'; DELETE FROM tickets;");
    expect(query('SELECT COUNT(*) FROM tickets').rows[0]?.values[0]).toBe(40);
  });
});
