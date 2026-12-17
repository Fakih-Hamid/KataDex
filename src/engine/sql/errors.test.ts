import { describe, expect, it } from 'vitest';
import { createSession, runSql } from './exec.ts';

function err(sql: string) {
  const out = runSql(createSession(), sql);
  if (out.error === null) throw new Error(`expected an error for: ${sql}`);
  return out.error;
}

describe('friendly errors (SQLite wording + one hint)', () => {
  it.each([
    ['SELECT * FROM ticket', 'no such table: ticket', 'no-table', /tickets/],
    ['SELECT hostnme FROM devices', 'no such column: hostnme', 'no-column', /hostname/],
    ['SELECT x.id FROM devices d', 'no such column: x.id', 'no-column', /alias/],
    ['SELECT id FROM tickets WHERE status = "open"', 'no such column: open', 'no-column', /single quotes/],
    ['SELECT id, hostname FROM devices d JOIN users u ON u.id = d.owner_id', 'ambiguous column name: id', 'ambiguous', /d\.id/],
    ['SELECT hostname, os, FROM devices', 'near "FROM": syntax error', 'syntax', /comma/],
    ['SELEC hostname FROM devices', 'near "SELEC": syntax error', 'syntax', /SELECT/],
    ['SELECT hostname FORM devices', 'near "devices": syntax error', 'syntax', null],
    ['SELECT id FROM tickets WHERE', 'incomplete input', 'incomplete', /missing/],
    ["SELECT 'open FROM tickets", 'unrecognized token: "\'open FROM tickets"', 'token', /quote/],
    ['SELECT status, subject, COUNT(*) FROM tickets GROUP BY status', 'column "subject" must appear in the GROUP BY clause or be used in an aggregate function', 'group-by', /GROUP BY/],
    ['SELECT hostname, COUNT(*) FROM devices', 'column "hostname" must appear in the GROUP BY clause or be used in an aggregate function', 'group-by', /drop hostname/],
    ['SELECT id FROM tickets WHERE COUNT(*) > 1', 'misuse of aggregate: COUNT()', 'misuse-aggregate', /HAVING/],
    ['SELECT COUNT(MAX(minutes)) FROM tickets', 'misuse of aggregate function MAX()', 'misuse-aggregate', null],
    ['SELECT FOO(id) FROM tickets', 'no such function: FOO', 'no-function', null],
    ['SELECT ROUND() FROM tickets', 'wrong number of arguments to function ROUND()', 'arity', null],
    ["SELECT id FROM tickets WHERE device_id IN (SELECT id, os FROM devices)", 'sub-select returns 2 columns - expected 1', 'subquery-columns', /one column/],
    ['SELECT hostname AS h FROM devices WHERE h > 1', 'no such column: h', 'no-column', /WHERE runs before SELECT/],
    ['SELECT id, subject FROM tickets UNION SELECT id FROM devices', 'SELECTs to the left and right of UNION do not have the same number of result columns', 'compound-columns', /2 on the left, 1 on the right/],
    ['SELECT id FROM tickets EXCEPT SELECT id, os FROM devices', 'SELECTs to the left and right of EXCEPT do not have the same number of result columns', 'compound-columns', /same number|as many/],
    ['SELECT id FROM tickets ORDER BY id UNION SELECT id FROM devices', 'ORDER BY clause should come after UNION not before', 'syntax', /very end/],
    ['SELECT id AS n FROM tickets UNION SELECT id FROM devices ORDER BY hostname', '1st ORDER BY term does not match any column in the result set', 'no-column', /n \(or its position/],
  ])('%s → %s', (sql, message, code, hint) => {
    const e = err(sql);
    expect(e.message).toBe(message);
    expect(e.code).toBe(code);
    if (hint !== null) expect(e.hint ?? '').toMatch(hint);
  });

  it.each([
    ['SELECT id FROM tickets INTERSECT ALL SELECT id FROM devices', 'not in this lab: INTERSECT ALL'],
    ['SELECT * FROM devices NATURAL JOIN users', 'not in this lab: NATURAL JOIN'],
    ['CREATE TABLE x (id INTEGER)', 'not in this lab: CREATE'],
    ['DROP TABLE tickets', 'not in this lab: DROP'],
    ['SELECT * FROM (SELECT 1)', 'not in this lab: a subquery in FROM'],
    ['WITH RECURSIVE x AS (SELECT 1) SELECT * FROM x', 'not in this lab: RECURSIVE'],
    ['SELECT * FROM devices d JOIN users u USING (id)', 'not in this lab: USING'],
  ])('%s is out of scope with a clear message', (sql, message) => {
    const e = err(sql);
    expect(e.code).toBe('unsupported');
    expect(e.message).toBe(message);
  });

  it('stops a runaway query with the step budget', () => {
    const e = err('SELECT COUNT(*) FROM tickets a, tickets b, tickets c, tickets d');
    expect(e.code).toBe('budget');
  });

  it('reports which statement failed and keeps the earlier ones applied', () => {
    const out = runSql(createSession(), "UPDATE tickets SET status = 'closed' WHERE id = 26; SELECT nope FROM tickets;");
    expect(out.error?.statement).toBe(1);
    expect(out.statements).toHaveLength(1);
    const after = runSql(out.session, 'SELECT status FROM tickets WHERE id = 26');
    expect(after.statements[0]?.result?.rows[0]?.values).toEqual(['closed']);
  });

  it('a syntax error later in the script still lets earlier statements run', () => {
    const out = runSql(createSession(), 'SELECT 1; SELEC 2;');
    expect(out.statements).toHaveLength(1);
    expect(out.error?.message).toBe('near "SELEC": syntax error');
    expect(out.error?.statement).toBe(1);
  });
});
