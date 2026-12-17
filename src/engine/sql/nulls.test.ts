import { describe, expect, it } from 'vitest';
import { query } from './exec.ts';
import { and3, compareSql, likeMatch, not3, or3, truth } from './values.ts';
import type { Truth } from './types.ts';

const T: Truth = 1;
const F: Truth = 0;
const N: Truth = null;
const one = (sql: string) => query(sql).rows[0]?.values[0] ?? null;

describe('three-valued logic', () => {
  it('AND truth table', () => {
    const table: [Truth, Truth, Truth][] = [
      [T, T, T],
      [T, F, F],
      [T, N, N],
      [F, F, F],
      [F, N, F],
      [N, N, N],
    ];
    for (const [a, b, want] of table) {
      expect(and3(a, b), `${String(a)} AND ${String(b)}`).toBe(want);
      expect(and3(b, a), `${String(b)} AND ${String(a)}`).toBe(want);
    }
  });

  it('OR truth table', () => {
    const table: [Truth, Truth, Truth][] = [
      [T, T, T],
      [T, F, T],
      [T, N, T],
      [F, F, F],
      [F, N, N],
      [N, N, N],
    ];
    for (const [a, b, want] of table) {
      expect(or3(a, b)).toBe(want);
      expect(or3(b, a)).toBe(want);
    }
  });

  it('NOT', () => {
    expect([not3(T), not3(F), not3(N)]).toEqual([F, T, N]);
  });

  it('the same truth tables hold in SQL', () => {
    expect(one('SELECT NULL AND 0')).toBe(0);
    expect(one('SELECT NULL AND 1')).toBeNull();
    expect(one('SELECT NULL OR 1')).toBe(1);
    expect(one('SELECT NULL OR 0')).toBeNull();
    expect(one('SELECT NOT NULL')).toBeNull();
  });

  it('every comparison with NULL is unknown; IS / IS NOT are never unknown', () => {
    for (const op of ['=', '<>', '<', '<=', '>', '>=']) {
      expect(compareSql(op, null, 1)).toBeNull();
      expect(compareSql(op, 'a', null)).toBeNull();
    }
    expect(one('SELECT NULL = NULL')).toBeNull();
    expect(one('SELECT NULL IS NULL')).toBe(1);
    expect(one('SELECT 1 IS NOT NULL')).toBe(1);
    expect(one('SELECT NULL IS 1')).toBe(0);
  });

  it('IN with NULL: found → TRUE, else NULL if the list has a NULL', () => {
    expect(one('SELECT 1 IN (1, NULL)')).toBe(1);
    expect(one('SELECT 2 IN (1, NULL)')).toBeNull();
    expect(one('SELECT 2 NOT IN (1, NULL)')).toBeNull();
    expect(one('SELECT NULL IN (1, 2)')).toBeNull();
    expect(one('SELECT 2 NOT IN (1, 3)')).toBe(1);
  });

  it('BETWEEN, LIKE and arithmetic with NULL', () => {
    expect(one('SELECT NULL BETWEEN 1 AND 3')).toBeNull();
    expect(one("SELECT NULL LIKE 'a%'")).toBeNull();
    expect(one('SELECT NULL + 1')).toBeNull();
    expect(one("SELECT 'a' || NULL")).toBeNull();
  });

  it('truth of values used as conditions', () => {
    expect([truth(null), truth(0), truth(2), truth('abc'), truth('1x')]).toEqual([null, 0, 1, 0, 1]);
  });
});

describe('NULL in real queries', () => {
  it('= NULL matches nothing; IS NULL matches the missing values', () => {
    expect(query('SELECT id FROM tickets WHERE assignee_id = NULL').rows).toHaveLength(0);
    expect(query('SELECT id FROM tickets WHERE assignee_id IS NULL').rows).toHaveLength(7);
    expect(query('SELECT id FROM tickets WHERE assignee_id IS NOT NULL').rows).toHaveLength(33);
  });

  it('<> drops the NULL rows too', () => {
    expect(query("SELECT hostname FROM devices WHERE os <> 'Windows 11'").rows).toHaveLength(7);
    expect(query("SELECT hostname FROM devices WHERE os <> 'Windows 11' OR os IS NULL").rows).toHaveLength(9);
  });

  it('COUNT(*) vs COUNT(col) vs COUNT(DISTINCT col)', () => {
    expect(query('SELECT COUNT(*), COUNT(assignee_id), COUNT(DISTINCT assignee_id) FROM tickets').rows[0]?.values).toEqual([40, 33, 11]);
  });

  it('COALESCE and IFNULL return the first non-NULL argument', () => {
    expect(one("SELECT COALESCE(NULL, NULL, 'x', 'y')")).toBe('x');
    expect(one('SELECT IFNULL(NULL, 0)')).toBe(0);
    expect(one('SELECT NULLIF(3, 3)')).toBeNull();
    expect(query("SELECT COALESCE(os, 'unknown') FROM devices WHERE os IS NULL").rows.map((r) => r.values[0])).toEqual(['unknown', 'unknown']);
  });

  it('NOT IN with a subquery that returns NULL keeps nothing; NOT EXISTS does not have the trap', () => {
    expect(query('SELECT username FROM users WHERE id NOT IN (SELECT assignee_id FROM tickets)').rows).toHaveLength(0);
    expect(query('SELECT username FROM users u WHERE NOT EXISTS (SELECT 1 FROM tickets t WHERE t.assignee_id = u.id)').rows.map((r) => r.values[0])).toEqual(['user12']);
  });
});

describe('NULL in UNION / INTERSECT / EXCEPT', () => {
  it('two NULLs count as the same row (unlike NULL = NULL)', () => {
    expect(query('SELECT NULL UNION SELECT NULL').rows).toHaveLength(1);
    expect(query('SELECT NULL UNION ALL SELECT NULL').rows).toHaveLength(2);
    expect(query('SELECT NULL INTERSECT SELECT NULL').rows).toHaveLength(1);
    expect(query('SELECT NULL EXCEPT SELECT NULL').rows).toHaveLength(0);
    expect(query('SELECT os FROM devices WHERE os IS NULL UNION SELECT os FROM devices WHERE os IS NULL').rows).toHaveLength(1);
  });

  it('EXCEPT with a NULL on the right has no NOT IN trap', () => {
    expect(query('SELECT username FROM users WHERE id NOT IN (SELECT assignee_id FROM tickets)').rows).toHaveLength(0);
    expect(query('SELECT id FROM users EXCEPT SELECT assignee_id FROM tickets').rows).toHaveLength(1);
  });
});

describe('LIKE matcher', () => {
  it('handles %, _ and case', () => {
    expect(likeMatch('lab-ws-01', 'lab-%')).toBe(true);
    expect(likeMatch('LAB-WS-01', 'lab-ws-0_')).toBe(true);
    expect(likeMatch('lab-ws-10', 'lab-ws-0_')).toBe(false);
    expect(likeMatch('Printer jam', '%printer%')).toBe(true);
    expect(likeMatch('abc', '%%%c')).toBe(true);
    expect(likeMatch('', '%')).toBe(true);
    expect(likeMatch('ab', 'a')).toBe(false);
  });
});
