import { describe, expect, it } from 'vitest';
import { createSession, lastResult, query, runSql } from './exec.ts';
import type { Relation, Stage, Value } from './types.ts';

const rows = (r: Relation): Value[][] => r.rows.map((x) => [...x.values]);
const cols = (r: Relation): string[] => r.columns.map((c) => c.name);
const stagesOf = (sql: string): Stage[] => {
  const out = runSql(createSession(), sql);
  expect(out.error, sql).toBeNull();
  return [...(out.statements.at(-1)?.stages ?? [])];
};
const chips = (sql: string) => stagesOf(sql).map((s) => `${s.kind}:${String(s.count)}`);

describe('SELECT basics', () => {
  it('selects columns, keeps every row and names columns as written', () => {
    const r = query('SELECT hostname, os FROM devices');
    expect(cols(r)).toEqual(['hostname', 'os']);
    expect(r.rows).toHaveLength(15);
    expect(rows(r)[0]).toEqual(['lab-ws-01', 'Windows 11']);
  });

  it('expands * and t.* in table order', () => {
    expect(cols(query('SELECT * FROM teams'))).toEqual(['id', 'name']);
    expect(cols(query('SELECT u.*, t.name FROM users u JOIN teams t ON t.id = u.team_id'))).toEqual(['id', 'username', 'team_id', 'active', 'name']);
  });

  it('renames with AS and with a bare alias', () => {
    expect(cols(query('SELECT hostname AS machine, os system FROM devices'))).toEqual(['machine', 'system']);
  });

  it('computes expressions: integer vs real division, ||, functions', () => {
    const r = query("SELECT 7 / 2, 7 / 2.0, 7 % 3, 'a' || 'b', UPPER('x'), LOWER('Y'), LENGTH('abc'), ROUND(2.567, 2), ROUND(2.5), ABS(-4), 1 / 0");
    expect(rows(r)[0]).toEqual([3, 3.5, 1, 'ab', 'X', 'y', 3, 2.57, 3, 4, null]);
  });

  it('SELECT without FROM returns one row', () => {
    expect(rows(query('SELECT 1 + 1 AS two'))).toEqual([[2]]);
  });

  it('DISTINCT keeps one row per value, NULL included', () => {
    const r = query('SELECT DISTINCT os FROM devices ORDER BY os');
    expect(rows(r)).toEqual([[null], ['Ubuntu 24.04'], ['Windows 11'], ['Windows Server 2022'], ['macOS 15']]);
  });

  it('CASE with and without a base expression', () => {
    const r = query("SELECT id, CASE WHEN minutes IS NULL THEN 'none' WHEN minutes > 100 THEN 'long' ELSE 'short' END, CASE priority WHEN 'critical' THEN 1 ELSE 0 END FROM tickets WHERE id IN (5, 15, 26)");
    expect(rows(r)).toEqual([
      [5, 'long', 0],
      [15, 'long', 1],
      [26, 'none', 0],
    ]);
  });
});

describe('WHERE', () => {
  it('compares text exactly and numbers numerically (numeric text compares as a number)', () => {
    expect(query("SELECT id FROM tickets WHERE priority = 'critical'").rows).toHaveLength(7);
    expect(query("SELECT id FROM tickets WHERE priority = 'Critical'").rows).toHaveLength(0);
    expect(rows(query("SELECT id FROM tickets WHERE id = '7'"))).toEqual([[7]]);
  });

  it('IN, NOT IN, BETWEEN (inclusive) and LIKE (case-insensitive, % and _)', () => {
    expect(query("SELECT id FROM tickets WHERE status IN ('open', 'pending')").rows).toHaveLength(17);
    expect(query("SELECT id FROM tickets WHERE status NOT IN ('open', 'pending')").rows).toHaveLength(23);
    expect(rows(query("SELECT id FROM tickets WHERE opened BETWEEN '2025-03-03' AND '2025-03-12'"))).toEqual([[16], [17], [18], [19]]);
    expect(query("SELECT id FROM tickets WHERE opened NOT BETWEEN '2025-01-01' AND '2025-05-31'").rows).toHaveLength(3);
    expect(query("SELECT hostname FROM devices WHERE hostname LIKE 'LAB-LT%'").rows).toHaveLength(5);
    expect(rows(query("SELECT hostname FROM devices WHERE hostname LIKE 'lab-ws-0_' AND hostname NOT LIKE '%1'"))).toEqual([['lab-ws-02'], ['lab-ws-03'], ['lab-ws-04'], ['lab-ws-05'], ['lab-ws-06']]);
  });

  it('AND binds tighter than OR', () => {
    expect(query("SELECT id FROM tickets WHERE status = 'open' OR status = 'pending' AND priority = 'high'").rows).toHaveLength(13);
    expect(query("SELECT id FROM tickets WHERE (status = 'open' OR status = 'pending') AND priority = 'high'").rows).toHaveLength(2);
  });

  it('records kept and dropped rows with per-part verdicts', () => {
    const w = stagesOf("SELECT id FROM tickets WHERE priority = 'high' AND minutes > 60").find((s) => s.kind === 'where');
    expect(w?.kind).toBe('where');
    if (w?.kind !== 'where') return;
    expect(w.input.rows).toHaveLength(40);
    expect(w.count).toBe(4);
    expect(w.joiner).toBe('AND');
    expect(w.parts.map((p) => p.text)).toEqual(["priority = 'high'", 'minutes > 60']);
    const t33 = w.input.rows.findIndex((r) => r.tag === '33');
    expect(w.verdicts[t33]).toBeNull();
    expect(w.parts[1]?.values[t33]).toBeNull();
  });
});

describe('ORDER BY and LIMIT', () => {
  it('sorts ascending by default, NULL first; DESC puts NULL last; ties keep table order', () => {
    expect(rows(query('SELECT minutes FROM tickets ORDER BY minutes LIMIT 2'))).toEqual([[null], [null]]);
    expect(rows(query('SELECT minutes FROM tickets ORDER BY minutes DESC LIMIT 3'))).toEqual([[240], [210], [180]]);
    expect(rows(query('SELECT assignee_id FROM tickets ORDER BY assignee_id DESC')).at(-1)).toEqual([null]);
  });

  it('orders by several keys, by alias and by position', () => {
    expect(rows(query("SELECT os, hostname FROM devices WHERE os = 'Windows 11' ORDER BY os, hostname")).map((r) => r[1])).toEqual(['lab-lt-03', 'lab-ws-01', 'lab-ws-02', 'lab-ws-03', 'lab-ws-05', 'lab-ws-06']);
    expect(rows(query('SELECT hostname AS h FROM devices ORDER BY h DESC LIMIT 1'))).toEqual([['lab-ws-06']]);
    expect(rows(query('SELECT id, minutes FROM tickets ORDER BY 2 DESC LIMIT 1'))).toEqual([[17, 240]]);
  });

  it('can order by a column that is not selected', () => {
    expect(rows(query('SELECT hostname FROM devices ORDER BY purchased LIMIT 1'))).toEqual([['lab-prn-01']]);
  });

  it('LIMIT with OFFSET, and the LIMIT offset, count form', () => {
    expect(rows(query('SELECT id FROM tickets ORDER BY id LIMIT 2 OFFSET 3'))).toEqual([[4], [5]]);
    expect(rows(query('SELECT id FROM tickets ORDER BY id LIMIT 3, 2'))).toEqual([[4], [5]]);
  });
});

describe('aggregates and GROUP BY', () => {
  it('COUNT(*), COUNT(col), COUNT(DISTINCT col), SUM, AVG, MIN, MAX follow the NULL rules', () => {
    expect(rows(query('SELECT COUNT(*), COUNT(minutes), COUNT(DISTINCT status), SUM(minutes), MIN(minutes), MAX(minutes) FROM tickets'))).toEqual([[40, 27, 3, 1650, 5, 240]]);
    expect(rows(query("SELECT AVG(minutes) FROM tickets WHERE priority = 'critical'"))).toEqual([[150]]);
    expect(rows(query("SELECT COUNT(*), SUM(minutes), AVG(minutes), MAX(minutes) FROM tickets WHERE status = 'nope'"))).toEqual([[0, null, null, null]]);
  });

  it('groups in key order with NULL as its own group', () => {
    expect(rows(query('SELECT status, COUNT(*) FROM tickets GROUP BY status'))).toEqual([
      ['closed', 23],
      ['open', 13],
      ['pending', 4],
    ]);
    expect(rows(query('SELECT os, COUNT(*) FROM devices GROUP BY os'))[0]).toEqual([null, 2]);
  });

  it('HAVING filters groups; GROUP BY accepts an alias or a position', () => {
    expect(rows(query('SELECT priority, COUNT(*) AS n FROM tickets GROUP BY priority HAVING COUNT(*) >= 10'))).toEqual([
      ['low', 13],
      ['medium', 12],
    ]);
    expect(rows(query('SELECT priority AS p, COUNT(*) FROM tickets GROUP BY p HAVING p = \'high\''))).toEqual([['high', 8]]);
    expect(rows(query('SELECT status, COUNT(*) FROM tickets GROUP BY 1 ORDER BY 2 DESC LIMIT 1'))).toEqual([['closed', 23]]);
  });

  it('records groups with their members and aggregates', () => {
    const g = stagesOf('SELECT status, COUNT(*) AS n FROM tickets GROUP BY status').find((s) => s.kind === 'group');
    if (g?.kind !== 'group') throw new Error('no group stage');
    expect(g.keys).toEqual(['status']);
    expect(g.groups.map((x) => x.label)).toEqual(["status = 'closed'", "status = 'open'", "status = 'pending'"]);
    expect(g.groups[2]?.members.map((i) => g.input.rows[i]?.tag)).toEqual(['20', '23', '30', '37']);
    expect(g.groups[2]?.aggregates).toEqual([{ label: 'n', value: 4 }]);
  });

  it('an aggregate without GROUP BY makes one group of all rows', () => {
    expect(chips('SELECT COUNT(*) FROM tickets')).toEqual(['from:40', 'group:1', 'select:1']);
  });
});

describe('JOIN', () => {
  it('INNER JOIN keeps matching pairs only', () => {
    expect(query('SELECT d.hostname, u.username FROM devices d JOIN users u ON u.id = d.owner_id').rows).toHaveLength(10);
    expect(query('SELECT t.id FROM tickets t INNER JOIN users u ON u.id = t.assignee_id').rows).toHaveLength(33);
    expect(query('SELECT t.id FROM tickets t JOIN devices d ON d.id = t.device_id').rows).toHaveLength(31);
  });

  it('LEFT JOIN keeps unmatched left rows padded with NULL', () => {
    const r = query('SELECT d.hostname, u.username FROM devices d LEFT JOIN users u ON u.id = d.owner_id');
    expect(r.rows).toHaveLength(15);
    expect(rows(r).filter((x) => x[1] === null).map((x) => x[0])).toEqual(['lab-ws-05', 'lab-srv-01', 'lab-srv-02', 'lab-srv-03', 'lab-prn-01']);
    expect(query('SELECT t.name, u.username FROM teams t LEFT JOIN users u ON u.team_id = t.id').rows).toHaveLength(12);
  });

  it('records the join with pairs, unmatched rows and side widths', () => {
    const j = stagesOf('SELECT d.hostname, u.username FROM devices d LEFT JOIN users u ON u.id = d.owner_id').find((s) => s.kind === 'join');
    if (j?.kind !== 'join') throw new Error('no join stage');
    expect(j.joinType).toBe('left');
    expect(j.leftWidth).toBe(5);
    expect(j.matched.filter((m) => !m)).toHaveLength(5);
    const pad = j.out.rows[j.matched.indexOf(false)];
    expect(pad?.tag).toBe('5+∅');
    expect(pad?.values.slice(5)).toEqual([null, null, null, null]);
  });

  it('cross join (comma or JOIN without ON) multiplies rows', () => {
    expect(query('SELECT * FROM devices, users').rows).toHaveLength(180);
    expect(query('SELECT * FROM teams JOIN users').rows).toHaveLength(60);
  });

  it('anti-join: LEFT JOIN … WHERE right.id IS NULL', () => {
    expect(rows(query('SELECT u.username FROM users u LEFT JOIN devices d ON d.owner_id = u.id WHERE d.id IS NULL'))).toEqual([['user08'], ['user12']]);
  });

  it('RIGHT JOIN keeps every row of the right table: the mirror of LEFT JOIN', () => {
    const sorted = (r: Relation) => rows(r).map((x) => JSON.stringify(x)).sort();
    const right = query('SELECT u.username, d.hostname FROM devices d RIGHT OUTER JOIN users u ON d.owner_id = u.id');
    expect(sorted(right)).toEqual(sorted(query('SELECT u.username, d.hostname FROM users u LEFT JOIN devices d ON d.owner_id = u.id')));
    expect(rows(query('SELECT u.username FROM devices d RIGHT JOIN users u ON d.owner_id = u.id WHERE d.id IS NULL'))).toEqual([['user08'], ['user12']]);
    const j = stagesOf('SELECT * FROM devices d RIGHT JOIN users u ON d.owner_id = u.id').find((s) => s.kind === 'join');
    if (j?.kind !== 'join') throw new Error('no join stage');
    expect(j.joinType).toBe('right');
    const pads = j.out.rows.filter((_, i) => j.matched[i] === false);
    expect(pads).toHaveLength(2);
    for (const p of pads) {
      expect(p.tag.startsWith('∅+')).toBe(true);
      expect(p.values.slice(0, j.leftWidth).every((v) => v === null)).toBe(true);
    }
  });

  it('FULL JOIN = INNER JOIN + unmatched left rows + unmatched right rows', () => {
    const inner = query('SELECT * FROM devices d JOIN users u ON d.owner_id = u.id').rows.length;
    const leftOnly = query('SELECT * FROM devices d LEFT JOIN users u ON d.owner_id = u.id WHERE u.id IS NULL').rows.length;
    const full = query('SELECT d.hostname, u.username FROM devices d FULL OUTER JOIN users u ON d.owner_id = u.id');
    expect(leftOnly).toBeGreaterThan(0);
    expect(full.rows).toHaveLength(inner + leftOnly + 2);
    expect(rows(full).filter((r) => r[0] === null)).toEqual([[null, 'user08'], [null, 'user12']]);
  });

  it('three tables', () => {
    const r = query("SELECT t.id, d.hostname, u.username FROM tickets t JOIN devices d ON d.id = t.device_id LEFT JOIN users u ON u.id = d.owner_id WHERE t.priority = 'critical' ORDER BY t.id");
    expect(rows(r)).toEqual([
      [9, 'lab-srv-02', null],
      [12, 'lab-srv-01', null],
      [15, 'lab-lt-04', 'user05'],
      [17, 'lab-srv-03', null],
      [29, 'lab-lt-04', 'user05'],
      [32, 'lab-srv-02', null],
      [38, 'lab-ws-06', 'user11'],
    ]);
  });
});

describe('subqueries and WITH', () => {
  it('IN (SELECT …), scalar subquery, EXISTS and correlated EXISTS', () => {
    expect(query("SELECT id FROM tickets WHERE device_id IN (SELECT id FROM devices WHERE os = 'macOS 15')").rows).toHaveLength(4);
    expect(query('SELECT id FROM tickets WHERE minutes > (SELECT AVG(minutes) FROM tickets)').rows).toHaveLength(9);
    expect(rows(query("SELECT u.username FROM users u WHERE EXISTS (SELECT 1 FROM tickets t WHERE t.assignee_id = u.id AND t.priority = 'critical')"))).toEqual([['user06'], ['user07'], ['user08'], ['user10']]);
    expect(rows(query('SELECT u.username FROM users u WHERE NOT EXISTS (SELECT 1 FROM devices d WHERE d.owner_id = u.id)'))).toEqual([['user08'], ['user12']]);
  });

  it('marks a subquery as correlated and counts its runs', () => {
    const s = stagesOf('SELECT u.username FROM users u WHERE EXISTS (SELECT 1 FROM tickets t WHERE t.assignee_id = u.id)').find((x) => x.kind === 'subquery');
    if (s?.kind !== 'subquery') throw new Error('no subquery stage');
    expect(s.correlated).toBe(true);
    expect(s.runs).toBe(12);
    const u = stagesOf('SELECT id FROM tickets WHERE minutes > (SELECT AVG(minutes) FROM tickets)').find((x) => x.kind === 'subquery');
    if (u?.kind !== 'subquery') throw new Error('no subquery stage');
    expect(u.correlated).toBe(false);
    expect(u.runs).toBe(1);
  });

  it('WITH names intermediate results, with optional column names, usable by later CTEs', () => {
    const r = query("WITH open_t AS (SELECT * FROM tickets WHERE status = 'open'), c(p, n) AS (SELECT priority, COUNT(*) FROM open_t GROUP BY priority) SELECT p, n FROM c WHERE n > 3");
    expect(rows(r)).toEqual([
      ['low', 4],
      ['medium', 4],
    ]);
    expect(chips("WITH o AS (SELECT * FROM tickets WHERE status = 'open') SELECT COUNT(*) FROM o")).toEqual(['with:13', 'from:13', 'group:1', 'select:1']);
  });

  it('pipeline chips follow the logical order', () => {
    expect(chips("SELECT d.os, COUNT(*) FROM tickets t JOIN devices d ON d.id = t.device_id WHERE t.status <> 'closed' GROUP BY d.os HAVING COUNT(*) > 1 ORDER BY 2 DESC LIMIT 2")).toEqual([
      'from:40',
      'join:31',
      'where:14',
      'group:4',
      'having:3',
      'select:3',
      'order:3',
      'limit:2',
    ]);
  });
});

describe('UNION, INTERSECT, EXCEPT', () => {
  it('UNION removes duplicates, UNION ALL keeps them; column names come from the first SELECT', () => {
    expect(query('SELECT os FROM devices UNION SELECT os FROM devices').rows).toHaveLength(query('SELECT DISTINCT os FROM devices').rows.length);
    expect(query('SELECT os FROM devices UNION ALL SELECT os FROM devices').rows).toHaveLength(30);
    const r = query('SELECT hostname AS name FROM devices UNION ALL SELECT username FROM users');
    expect(cols(r)).toEqual(['name']);
    expect(r.rows).toHaveLength(27);
  });

  it('a trailing ORDER BY / LIMIT applies to the combined result', () => {
    expect(rows(query('SELECT id FROM teams UNION SELECT id FROM users ORDER BY id DESC LIMIT 3'))).toEqual([[12], [11], [10]]);
    expect(rows(query("SELECT 'b' AS x UNION SELECT 'a' UNION SELECT 'c' ORDER BY 1"))).toEqual([['a'], ['b'], ['c']]);
    expect(rows(query("SELECT 2 AS n, 'x' UNION ALL SELECT 1, 'y' ORDER BY n LIMIT 1 OFFSET 1"))).toEqual([[2, 'x']]);
  });

  it('INTERSECT keeps rows found in both, EXCEPT those only on the left', () => {
    expect(query('SELECT owner_id FROM devices INTERSECT SELECT id FROM users').rows).toHaveLength(10);
    expect(rows(query('SELECT id FROM users EXCEPT SELECT owner_id FROM devices'))).toEqual([[8], [12]]);
  });

  it('operators chain left to right', () => {
    expect(rows(query('SELECT 1 UNION SELECT 2 EXCEPT SELECT 1'))).toEqual([[2]]);
    expect(rows(query('SELECT 1 EXCEPT SELECT 1 UNION SELECT 2'))).toEqual([[2]]);
  });

  it('works inside IN (…) and sees WITH names', () => {
    const ids = rows(query('SELECT id FROM users WHERE id IN (SELECT owner_id FROM devices UNION SELECT assignee_id FROM tickets) ORDER BY id')).map((r) => r[0]);
    expect(ids).toEqual(rows(query('SELECT id FROM users WHERE id IN (SELECT owner_id FROM devices) OR id IN (SELECT assignee_id FROM tickets) ORDER BY id')).map((r) => r[0]));
    expect(rows(query('WITH t AS (SELECT 1 AS v) SELECT v FROM t UNION ALL SELECT v + 1 FROM t'))).toEqual([[1], [2]]);
  });

  it('records each SELECT, then one stage per operator, then ORDER BY / LIMIT', () => {
    const teams = query('SELECT * FROM teams').rows.length;
    expect(chips('SELECT id FROM teams UNION SELECT id FROM users ORDER BY 1 LIMIT 5')).toEqual([`from:${String(teams)}`, `select:${String(teams)}`, 'from:12', 'select:12', 'compound:12', 'order:12', 'limit:5']);
    const st = stagesOf('SELECT id FROM teams UNION SELECT id FROM users').find((s) => s.kind === 'compound');
    if (st?.kind !== 'compound') throw new Error('no compound stage');
    expect(st.op).toBe('UNION');
    expect(st.leftCount).toBe(teams);
    expect(st.input.rows).toHaveLength(teams + 12);
    expect(st.kept.filter((k) => !k)).toHaveLength(teams);
  });
});

describe('runs and results', () => {
  it('runs several statements and returns the last SELECT result', () => {
    const out = runSql(createSession(), 'SELECT 1; SELECT 2 AS two;');
    expect(out.statements).toHaveLength(2);
    expect(rows(lastResult(out) as Relation)).toEqual([[2]]);
  });

  it('empty input and comments run nothing', () => {
    const out = runSql(createSession(), '  -- nothing here\n /* nor here */ ');
    expect(out.statements).toHaveLength(0);
    expect(out.error).toBeNull();
  });
});
