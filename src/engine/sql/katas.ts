/**
 * SQL katas Q01–Q08: chained challenges per module. Each challenge has three seeded variants (a, b, c) that change
 * the literal targets, never the base data. Kinds:
 *  - query / fix: write (or repair) a query; graded by comparing result sets with the engine's target.
 *  - change / rollback: change data (INSERT/UPDATE/DELETE, transactions); graded on the data afterwards.
 *  - predict / choice: predict a stage's row count, a value, or a behaviour; the pipeline then shows why.
 * Traps are known wrong answers: when the learner's result equals a trap's result, the grader names it.
 * Pure data and pure functions: no clock, no randomness.
 */
import type { StageKind } from './types.ts';

export type Params = Readonly<Record<string, string>>;

export interface Trap {
  readonly sql: string;
  readonly code: string;
  readonly message: string;
}

export interface PredictOption {
  readonly id: string;
  readonly label: string;
  readonly correct: boolean;
  readonly why: string;
  readonly code?: string;
}

export type ChallengeKind = 'query' | 'fix' | 'change' | 'rollback' | 'predict' | 'choice';

interface ChallengeDef {
  readonly id: string;
  readonly kind: ChallengeKind;
  readonly skillId: string;
  readonly goal: string;
  /** Success line (after ✓). */
  readonly win: string;
  /** "Why?" pop-in. */
  readonly why: string;
  readonly hints: readonly [string, string, string];
  /** Editor text; for predict/choice, the query shown (read-only). */
  readonly starter: string;
  readonly solution?: string;
  readonly ordered?: boolean;
  readonly orderKeys?: readonly string[];
  readonly columns?: readonly string[];
  /** Query/change traps, or prediction distractors. */
  readonly traps?: readonly Trap[];
  readonly check?: string;
  readonly tx?: 'committed';
  readonly stage?: StageKind | 'result';
  readonly ask?: 'rows' | 'value';
  readonly options?: readonly { readonly id: string; readonly label: string; readonly why: string; readonly code: string }[];
  readonly answerParam?: string;
  readonly variants: readonly Params[];
}

export interface ChallengeInstance {
  readonly scenarioId: string;
  readonly challengeId: string;
  readonly moduleId: string;
  readonly variant: number;
  readonly kind: ChallengeKind;
  readonly skillId: string;
  readonly goal: string;
  readonly win: string;
  readonly why: string;
  readonly hints: readonly [string, string, string];
  readonly starter: string;
  readonly solution: string | null;
  readonly ordered?: boolean;
  readonly orderKeys?: readonly string[];
  readonly columns?: readonly string[];
  readonly traps: readonly Trap[];
  readonly check?: string;
  readonly tx?: 'committed';
  readonly stage?: StageKind | 'result';
  readonly ask?: 'rows' | 'value';
  readonly options?: readonly PredictOption[];
}

const STATE_CHECK = 'SELECT * FROM tickets ORDER BY id';

// ------------------------------------------------------------------ Q01 Select columns
const Q01: readonly ChallengeDef[] = [
  {
    id: 'sql-q01-star',
    kind: 'query',
    skillId: 'sql.select.star',
    goal: 'Show every column of the {table} table.',
    starter: 'SELECT ',
    solution: 'SELECT * FROM {table}',
    traps: [{ sql: 'SELECT id FROM {table}', code: 'one-column-only', message: 'Only one column: * brings every column.' }],
    hints: ['Name the table after FROM.', '* means "every column".', 'SELECT * FROM {table}'],
    win: '* expanded to every column, in table order.',
    why: 'SELECT * is great to explore a table. In saved queries, name the columns: the result then stays the same if the table grows.',
    variants: [{ table: 'teams' }, { table: 'devices' }, { table: 'users' }],
  },
  {
    id: 'sql-q01-columns',
    kind: 'query',
    skillId: 'sql.select.columns',
    goal: 'List only {cols} from {table}.',
    starter: 'SELECT \nFROM {table}',
    solution: 'SELECT {cols} FROM {table}',
    traps: [{ sql: 'SELECT * FROM {table}', code: 'select-star', message: 'That is every column: list just {cols}.' }],
    hints: ['Columns go between SELECT and FROM.', 'Separate them with commas, none before FROM.', 'SELECT {cols} FROM {table}'],
    win: 'Only the columns you named, in your order.',
    why: 'SELECT chooses columns and keeps every row. Choosing rows is the job of WHERE.',
    variants: [
      { table: 'devices', cols: 'hostname, os' },
      { table: 'users', cols: 'username, active' },
      { table: 'tickets', cols: 'subject, priority' },
    ],
  },
  {
    id: 'sql-q01-rows',
    kind: 'predict',
    skillId: 'sql.select.columns',
    goal: 'How many rows does this query return?',
    starter: 'SELECT {col}\nFROM {table}',
    stage: 'select',
    ask: 'rows',
    traps: [
      { sql: 'SELECT DISTINCT {col} FROM {table}', code: 'select-dedupes', message: 'That is the number of different values: SELECT keeps duplicates.' },
      { sql: 'SELECT 1', code: 'one-value', message: 'One value per row, not one in total.' },
    ],
    hints: ['SELECT picks columns, not rows.', 'No WHERE: every row of {table} stays.', 'Count the rows of {table}.'],
    win: 'One output row per row of {table}, duplicates included.',
    why: 'Picking a column never removes rows. DISTINCT keeps each value once.',
    variants: [
      { table: 'devices', col: 'os' },
      { table: 'tickets', col: 'priority' },
      { table: 'users', col: 'team_id' },
    ],
  },
  {
    id: 'sql-q01-alias',
    kind: 'query',
    skillId: 'sql.select.alias',
    goal: 'List {col} from {table}, in a column named {alias}.',
    starter: 'SELECT {col}\nFROM {table}',
    solution: 'SELECT {col} AS {alias} FROM {table}',
    columns: ['{alias}'],
    traps: [{ sql: 'SELECT {col} FROM {table}', code: 'missing-alias', message: 'Right data, but the column is still called {col}: add AS {alias}.' }],
    hints: ['Rename with AS right after the column.', 'The new name needs no quotes.', 'SELECT {col} AS {alias} FROM {table}'],
    win: 'AS renamed the column; the data did not change.',
    why: 'An alias renames a result column (and ORDER BY can use it). It does not change the table.',
    variants: [
      { table: 'devices', col: 'hostname', alias: 'machine' },
      { table: 'users', col: 'username', alias: 'login' },
      { table: 'teams', col: 'name', alias: 'team' },
    ],
  },
  {
    id: 'sql-q01-expr',
    kind: 'query',
    skillId: 'sql.select.expressions',
    goal: '{goal}',
    starter: '{starter}',
    solution: '{solution}',
    traps: [{ sql: '{trap}', code: '{code}', message: '{message}' }],
    hints: ['{h1}', '{h2}', '{solution}'],
    win: 'A computed column: the table itself is unchanged.',
    why: 'SELECT can compute: arithmetic, || to join text, functions such as UPPER. Two integers divide as integers (7 / 2 = 3).',
    variants: [
      {
        goal: 'Show each ticket id with its minutes in hours, as hours.',
        starter: 'SELECT id, \nFROM tickets',
        solution: 'SELECT id, minutes / 60.0 AS hours FROM tickets',
        trap: 'SELECT id, minutes / 60 AS hours FROM tickets',
        code: 'integer-division',
        message: 'minutes / 60 divides two integers and drops the fraction: use 60.0.',
        h1: 'Divide minutes by 60.',
        h2: 'Write 60.0 so the division keeps decimals, then AS hours.',
      },
      {
        goal: 'Show each hostname with its OS in brackets: lab-ws-01 (Windows 11).',
        starter: 'SELECT \nFROM devices',
        solution: "SELECT hostname || ' (' || os || ')' FROM devices",
        trap: "SELECT hostname + ' (' + os + ')' FROM devices",
        code: 'plus-for-text',
        message: '+ adds numbers; text is joined with ||.',
        h1: 'Join text pieces with ||.',
        h2: "The pieces: hostname, ' (', os, ')'.",
      },
      {
        goal: 'Show each username in capitals, in a column named shout.',
        starter: 'SELECT \nFROM users',
        solution: 'SELECT UPPER(username) AS shout FROM users',
        trap: 'SELECT username AS shout FROM users',
        code: 'missing-function',
        message: 'Still lower case: wrap the column in UPPER(…).',
        h1: 'UPPER(text) gives capitals.',
        h2: 'Then rename with AS shout.',
      },
    ],
  },
  {
    id: 'sql-q01-fix',
    kind: 'fix',
    skillId: 'sql.select.columns',
    goal: 'Fix the query so it lists {cols} from {table}.',
    starter: '{broken}',
    solution: 'SELECT {cols} FROM {table}',
    hints: ['Read the error: it names the spot.', 'Look at the word in quotes, or just before it.', 'SELECT {cols} FROM {table}'],
    win: 'Fixed: the error pointed at the spot.',
    why: 'SQLite reports the token where it got lost (near "…"): the mistake sits at that token or just before it.',
    variants: [
      { table: 'devices', cols: 'hostname, os', broken: 'SELECT hostname, os,\nFROM devices' },
      { table: 'devices', cols: 'hostname, purchased', broken: 'SELECT hostname, purchased\nFROM device' },
      { table: 'users', cols: 'username, active', broken: 'SELEC username, active\nFROM users' },
    ],
  },
];

// ------------------------------------------------------------------ Q02 Filter rows
const Q02: readonly ChallengeDef[] = [
  {
    id: 'sql-q02-compare',
    kind: 'query',
    skillId: 'sql.where.compare',
    goal: "Keep the tickets with priority '{p}'.",
    starter: 'SELECT id, subject, priority\nFROM tickets\n',
    solution: "SELECT id, subject, priority FROM tickets WHERE priority = '{p}'",
    traps: [{ sql: "SELECT id, subject, priority FROM tickets WHERE priority = '{P}'", code: 'case-sensitive-text', message: "No rows: = on text is exact, '{P}' is not '{p}'." }],
    hints: ['Add a WHERE line under FROM.', 'Text values go in single quotes.', "WHERE priority = '{p}'"],
    win: 'WHERE kept only the rows where the test is TRUE.',
    why: 'WHERE tests every row and keeps those where the condition is TRUE. Text comparison with = is exact, case included.',
    variants: [
      { p: 'critical', P: 'Critical' },
      { p: 'high', P: 'High' },
      { p: 'low', P: 'LOW' },
    ],
  },
  {
    id: 'sql-q02-and-or',
    kind: 'predict',
    skillId: 'sql.where.and-or',
    goal: 'How many rows survive WHERE?',
    starter: "SELECT id, status, priority\nFROM tickets\nWHERE status = '{a}'\n   OR status = '{b}' AND priority = '{p}'",
    stage: 'where',
    ask: 'rows',
    traps: [
      { sql: "SELECT id FROM tickets WHERE (status = '{a}' OR status = '{b}') AND priority = '{p}'", code: 'and-or-precedence', message: "AND binds tighter than OR: this reads '{a}' OR ('{b}' AND '{p}')." },
      { sql: "SELECT id FROM tickets WHERE status = '{a}' OR status = '{b}'", code: 'and-ignored', message: "The AND still applies, but only to the '{b}' side." },
    ],
    hints: ['AND is evaluated before OR.', "Read it as: '{a}' OR ('{b}' AND '{p}').", "Count the '{a}' rows, then add the '{b}' rows that are also '{p}'."],
    win: 'AND binds tighter than OR: add parentheses to say what you mean.',
    why: 'Like × before +, AND is evaluated before OR. Write (a OR b) AND c when that is the intent.',
    variants: [
      { a: 'open', b: 'pending', p: 'high' },
      { a: 'pending', b: 'open', p: 'critical' },
      { a: 'open', b: 'closed', p: 'critical' },
    ],
  },
  {
    id: 'sql-q02-in',
    kind: 'query',
    skillId: 'sql.where.in',
    goal: "Keep tickets whose status is '{a}' or '{b}', with IN.",
    starter: 'SELECT id, subject, status\nFROM tickets\n',
    solution: "SELECT id, subject, status FROM tickets WHERE status IN ('{a}', '{b}')",
    traps: [{ sql: "SELECT id, subject, status FROM tickets WHERE status = '{a}' OR '{b}'", code: 'or-without-column', message: "OR needs a full test on each side: status IN ('{a}', '{b}')." }],
    hints: ['IN takes a list in parentheses.', 'Each value in single quotes, separated by commas.', "WHERE status IN ('{a}', '{b}')"],
    win: 'IN is a short way to write several = tests joined by OR.',
    why: "status IN ('a', 'b') means status = 'a' OR status = 'b'.",
    variants: [
      { a: 'open', b: 'pending' },
      { a: 'pending', b: 'closed' },
      { a: 'closed', b: 'open' },
    ],
  },
  {
    id: 'sql-q02-between',
    kind: 'query',
    skillId: 'sql.where.between',
    goal: 'Keep tickets opened from {lo} to {hi}, both days included.',
    starter: 'SELECT id, opened, subject\nFROM tickets\n',
    solution: "SELECT id, opened, subject FROM tickets WHERE opened BETWEEN '{lo}' AND '{hi}'",
    traps: [{ sql: "SELECT id, opened, subject FROM tickets WHERE opened > '{lo}' AND opened < '{hi}'", code: 'between-exclusive', message: '> and < leave out {lo} and {hi}: BETWEEN includes both ends.' }],
    hints: ['BETWEEN low AND high includes both ends.', 'Dates here are text like 2025-03-31, in single quotes.', "WHERE opened BETWEEN '{lo}' AND '{hi}'"],
    win: 'BETWEEN kept both end days.',
    why: 'x BETWEEN a AND b means x >= a AND x <= b. ISO dates (YYYY-MM-DD) sort correctly as text.',
    variants: [
      { lo: '2025-03-03', hi: '2025-03-31' },
      { lo: '2025-02-03', hi: '2025-02-24' },
      { lo: '2025-04-02', hi: '2025-04-28' },
    ],
  },
  {
    id: 'sql-q02-like',
    kind: 'query',
    skillId: 'sql.where.like',
    goal: '{goal}',
    starter: '{starter}',
    solution: '{solution}',
    traps: [{ sql: '{trap}', code: 'equals-for-pattern', message: '= compares the whole text. LIKE with % matches any rest.' }],
    hints: ['LIKE matches a pattern.', '% stands for "any text", _ for one character.', '{solution}'],
    win: 'LIKE matched the pattern (case does not matter for letters).',
    why: "LIKE 'lab-lt%' means: starts with lab-lt. '%vpn%' means: contains vpn anywhere.",
    variants: [
      { goal: "Keep devices whose hostname starts with 'lab-lt'.", starter: 'SELECT hostname, os\nFROM devices\n', solution: "SELECT hostname, os FROM devices WHERE hostname LIKE 'lab-lt%'", trap: "SELECT hostname, os FROM devices WHERE hostname = 'lab-lt'" },
      { goal: "Keep devices whose hostname starts with 'lab-srv'.", starter: 'SELECT hostname, os\nFROM devices\n', solution: "SELECT hostname, os FROM devices WHERE hostname LIKE 'lab-srv%'", trap: "SELECT hostname, os FROM devices WHERE hostname = 'lab-srv'" },
      { goal: "Keep tickets whose subject mentions 'printer'.", starter: 'SELECT id, subject\nFROM tickets\n', solution: "SELECT id, subject FROM tickets WHERE subject LIKE '%printer%'", trap: "SELECT id, subject FROM tickets WHERE subject = 'printer'" },
    ],
  },
  {
    id: 'sql-q02-fix-quotes',
    kind: 'fix',
    skillId: 'sql.where.compare',
    goal: "Fix: keep the tickets whose {col} is '{v}'.",
    starter: 'SELECT id, subject, {col}\nFROM tickets\nWHERE {col} = "{v}"',
    solution: "SELECT id, subject, {col} FROM tickets WHERE {col} = '{v}'",
    hints: ['Read the error: which "column" does it miss?', 'Double quotes name a column; text takes single quotes.', "WHERE {col} = '{v}'"],
    win: "Single quotes for text: '{v}'.",
    why: 'In standard SQL "x" is a name (a column), \'x\' is a text value. This lab follows the standard, like PostgreSQL.',
    variants: [
      { col: 'status', v: 'open' },
      { col: 'status', v: 'pending' },
      { col: 'priority', v: 'critical' },
    ],
  },
];

// ------------------------------------------------------------------ Q03 Sort and limit
const Q03: readonly ChallengeDef[] = [
  {
    id: 'sql-q03-order',
    kind: 'query',
    skillId: 'sql.order.by',
    goal: '{goal}',
    starter: '{starter}',
    solution: '{solution}',
    ordered: true,
    orderKeys: ['{key}'],
    traps: [{ sql: '{trap}', code: 'asc-default', message: 'ORDER BY sorts ascending by default: add DESC.' }],
    hints: ['Add ORDER BY at the end.', 'DESC reverses the order.', '{solution}'],
    win: 'ORDER BY sorted the result; DESC put the largest first.',
    why: 'Without ORDER BY a database may return rows in any order. ASC is the default; DESC reverses it.',
    variants: [
      { goal: 'List devices by purchase date, newest first.', starter: 'SELECT hostname, purchased\nFROM devices\n', solution: 'SELECT hostname, purchased FROM devices ORDER BY purchased DESC', key: 'purchased', trap: 'SELECT hostname, purchased FROM devices ORDER BY purchased' },
      { goal: 'List tickets from the longest to the shortest (minutes).', starter: 'SELECT id, subject, minutes\nFROM tickets\n', solution: 'SELECT id, subject, minutes FROM tickets ORDER BY minutes DESC', key: 'minutes', trap: 'SELECT id, subject, minutes FROM tickets ORDER BY minutes' },
      { goal: 'List users by username, from Z to A.', starter: 'SELECT username, team_id\nFROM users\n', solution: 'SELECT username, team_id FROM users ORDER BY username DESC', key: 'username', trap: 'SELECT username, team_id FROM users ORDER BY username' },
    ],
  },
  {
    id: 'sql-q03-tiebreak',
    kind: 'query',
    skillId: 'sql.order.tiebreak',
    goal: 'Sort {table} by {k1}, then by {k2} within the same {k1}.',
    starter: 'SELECT {k1}, {k2}\nFROM {table}\n',
    solution: 'SELECT {k1}, {k2} FROM {table} ORDER BY {k1}, {k2}',
    ordered: true,
    orderKeys: ['{k1}', '{k2}'],
    traps: [{ sql: 'SELECT {k1}, {k2} FROM {table} ORDER BY {k1}', code: 'missing-tiebreak', message: 'Rows with the same {k1} come in any order: add , {k2}.' }],
    hints: ['ORDER BY takes several keys, separated by commas.', 'The second key only breaks ties of the first.', 'ORDER BY {k1}, {k2}'],
    win: 'The second key broke the ties of the first.',
    why: 'ORDER BY a, b sorts by a; rows with the same a are sorted by b. Without b their order is not guaranteed.',
    variants: [
      { table: 'devices', k1: 'os', k2: 'hostname' },
      { table: 'tickets', k1: 'status', k2: 'subject' },
      { table: 'tickets', k1: 'priority', k2: 'subject' },
    ],
  },
  {
    id: 'sql-q03-limit',
    kind: 'query',
    skillId: 'sql.order.limit',
    goal: '{goal}',
    starter: '{starter}',
    solution: '{solution}',
    ordered: true,
    orderKeys: ['{key}'],
    traps: [{ sql: '{trap}', code: 'limit-without-order', message: 'LIMIT alone keeps the first rows stored, not the top ones: ORDER BY first.' }],
    hints: ['Sort first with ORDER BY, then cut with LIMIT.', 'LIMIT n comes last.', '{solution}'],
    win: 'ORDER BY then LIMIT: a top-N list.',
    why: 'LIMIT runs after ORDER BY. Without ORDER BY, "the first 3 rows" means nothing in particular.',
    variants: [
      { goal: 'Show the 3 longest tickets (most minutes).', starter: 'SELECT id, subject, minutes\nFROM tickets\n', solution: 'SELECT id, subject, minutes FROM tickets ORDER BY minutes DESC LIMIT 3', key: 'minutes', trap: 'SELECT id, subject, minutes FROM tickets LIMIT 3' },
      { goal: 'Show the 2 oldest devices (purchase date).', starter: 'SELECT hostname, purchased\nFROM devices\n', solution: 'SELECT hostname, purchased FROM devices ORDER BY purchased LIMIT 2', key: 'purchased', trap: 'SELECT hostname, purchased FROM devices LIMIT 2' },
      { goal: 'Show the 5 most recently opened tickets.', starter: 'SELECT id, opened, subject\nFROM tickets\n', solution: 'SELECT id, opened, subject FROM tickets ORDER BY opened DESC LIMIT 5', key: 'opened', trap: 'SELECT id, opened, subject FROM tickets LIMIT 5' },
    ],
  },
  {
    id: 'sql-q03-nulls',
    kind: 'choice',
    skillId: 'sql.order.by',
    goal: 'Where do the NULL values land in this sort?',
    starter: 'SELECT {cols}\nFROM {table}\nORDER BY {key}{dir}',
    stage: 'order',
    answerParam: 'answer',
    options: [
      { id: 'first', label: 'At the top', why: 'SQLite treats NULL as the smallest value, so DESC puts it at the bottom.', code: 'null-order' },
      { id: 'last', label: 'At the bottom', why: 'SQLite treats NULL as the smallest value, so ascending order puts it at the top.', code: 'null-order' },
      { id: 'gone', label: 'Removed', why: 'ORDER BY never removes rows; only WHERE does.', code: 'order-removes' },
    ],
    hints: ['ORDER BY only reorders: no row disappears.', 'SQLite sorts NULL before any number or text.', 'Ascending: NULL first. DESC: NULL last.'],
    win: 'SQLite sorts NULL as the smallest value.',
    why: 'In SQLite NULL sorts first in ascending order. PostgreSQL does the opposite; NULLS FIRST / LAST makes it explicit there.',
    variants: [
      { table: 'tickets', cols: 'id, minutes', key: 'minutes', dir: '', answer: 'first' },
      { table: 'tickets', cols: 'id, assignee_id', key: 'assignee_id', dir: ' DESC', answer: 'last' },
      { table: 'devices', cols: 'hostname, os', key: 'os', dir: ' ASC', answer: 'first' },
    ],
  },
  {
    id: 'sql-q03-distinct',
    kind: 'query',
    skillId: 'sql.select.distinct',
    goal: 'List each {col} of {table} once.',
    starter: 'SELECT {col}\nFROM {table}',
    solution: 'SELECT DISTINCT {col} FROM {table}',
    traps: [{ sql: 'SELECT {col} FROM {table}', code: 'duplicates-kept', message: 'Duplicates stay: add DISTINCT right after SELECT.' }],
    hints: ['One keyword removes duplicate rows.', 'It goes right after SELECT.', 'SELECT DISTINCT {col} FROM {table}'],
    win: 'DISTINCT kept one row per different value (NULL included).',
    why: 'DISTINCT removes duplicate result rows. It applies to the whole row, not one column.',
    variants: [
      { table: 'devices', col: 'os' },
      { table: 'tickets', col: 'status' },
      { table: 'tickets', col: 'subject' },
    ],
  },
];

// ------------------------------------------------------------------ Q04 Count and group
const Q04: readonly ChallengeDef[] = [
  {
    id: 'sql-q04-count',
    kind: 'query',
    skillId: 'sql.agg.count',
    goal: "How many tickets are '{s}'? Return one number.",
    starter: 'SELECT \nFROM tickets\n',
    solution: "SELECT COUNT(*) FROM tickets WHERE status = '{s}'",
    traps: [
      { sql: 'SELECT COUNT(*) FROM tickets', code: 'count-before-filter', message: 'That counts every ticket: add WHERE before counting.' },
      { sql: "SELECT * FROM tickets WHERE status = '{s}'", code: 'rows-not-count', message: 'Those are the rows: COUNT(*) turns them into one number.' },
    ],
    hints: ['COUNT(*) counts rows.', 'WHERE runs before COUNT.', "SELECT COUNT(*) FROM tickets WHERE status = '{s}'"],
    win: 'COUNT(*) counted the rows that WHERE kept.',
    why: 'WHERE filters first, then COUNT(*) folds the remaining rows into one number.',
    variants: [{ s: 'open' }, { s: 'pending' }, { s: 'closed' }],
  },
  {
    id: 'sql-q04-sum-avg',
    kind: 'query',
    skillId: 'sql.agg.sum-avg',
    goal: '{goal}',
    starter: 'SELECT \nFROM tickets\n',
    solution: '{solution}',
    traps: [{ sql: '{trap}', code: '{code}', message: '{message}' }],
    hints: ['SUM adds, AVG averages, MIN and MAX pick the extremes.', 'They all skip NULL values.', '{solution}'],
    win: 'The aggregate folded many rows into one value.',
    why: 'SUM, AVG, MIN and MAX ignore NULLs. AVG divides by the number of non-NULL values.',
    variants: [
      { goal: "Total minutes logged on 'high' tickets. One number.", solution: "SELECT SUM(minutes) FROM tickets WHERE priority = 'high'", trap: "SELECT COUNT(minutes) FROM tickets WHERE priority = 'high'", code: 'count-not-sum', message: 'COUNT counts values; SUM adds them up.' },
      { goal: "Average minutes of 'critical' tickets. One number.", solution: "SELECT AVG(minutes) FROM tickets WHERE priority = 'critical'", trap: "SELECT SUM(minutes) / COUNT(*) FROM tickets WHERE priority = 'critical'", code: 'avg-counts-nulls', message: 'COUNT(*) also counts tickets with no minutes; AVG skips NULLs.' },
      { goal: 'The longest ticket, in minutes. One number.', solution: 'SELECT MAX(minutes) FROM tickets', trap: 'SELECT MIN(minutes) FROM tickets', code: 'min-max', message: 'MIN gives the smallest; MAX gives the largest.' },
    ],
  },
  {
    id: 'sql-q04-group',
    kind: 'query',
    skillId: 'sql.group.by',
    goal: 'Count {table} per {col}.',
    starter: 'SELECT {col}, COUNT(*)\nFROM {table}\n',
    solution: 'SELECT {col}, COUNT(*) FROM {table} GROUP BY {col}',
    traps: [{ sql: 'SELECT COUNT(*) FROM {table}', code: 'no-group', message: 'One total for all rows: GROUP BY {col} gives one row per {col}.' }],
    hints: ['Run it once: read the error.', 'GROUP BY makes one group per value.', 'GROUP BY {col}'],
    win: 'One row per {col}, with its count.',
    why: 'GROUP BY folds the rows into one row per value; COUNT(*) then counts each group.',
    variants: [
      { table: 'tickets', col: 'status' },
      { table: 'tickets', col: 'priority' },
      { table: 'devices', col: 'os' },
    ],
  },
  {
    id: 'sql-q04-groups',
    kind: 'predict',
    skillId: 'sql.group.by',
    goal: 'How many groups does GROUP BY make?',
    starter: "SELECT {col}, COUNT(*)\nFROM tickets\nWHERE status = '{s}'\nGROUP BY {col}",
    stage: 'group',
    ask: 'rows',
    traps: [
      { sql: "SELECT {col} FROM tickets WHERE status = '{s}'", code: 'groups-are-rows', message: 'That is the rows kept by WHERE; GROUP BY folds them into one row per {col}.' },
      { sql: 'SELECT DISTINCT {col} FROM tickets', code: 'groups-before-where', message: 'WHERE runs first: only values left after it make groups.' },
    ],
    hints: ['WHERE runs before GROUP BY.', 'One group per different {col} among the rows WHERE kept.', 'NULL forms a group of its own.'],
    win: 'One group per different value left after WHERE.',
    why: 'Order: FROM → WHERE → GROUP BY. NULL values form one group together.',
    variants: [
      { col: 'assignee_id', s: 'open' },
      { col: 'priority', s: 'pending' },
      { col: 'device_id', s: 'open' },
    ],
  },
  {
    id: 'sql-q04-having',
    kind: 'query',
    skillId: 'sql.group.having',
    goal: '{goal}',
    starter: 'SELECT {col}, COUNT(*)\nFROM {table}\nGROUP BY {col}\n',
    solution: 'SELECT {col}, COUNT(*) FROM {table} GROUP BY {col} HAVING COUNT(*) {op} {n}',
    traps: [{ sql: 'SELECT {col}, COUNT(*) FROM {table} GROUP BY {col}', code: 'groups-not-filtered', message: 'Every group is still there: HAVING COUNT(*) … keeps only some.' }],
    hints: ['WHERE cannot see COUNT(*): it runs before grouping.', 'HAVING filters groups, after GROUP BY.', 'HAVING COUNT(*) {op} {n}'],
    win: 'HAVING filtered the groups after counting.',
    why: 'WHERE filters rows before grouping; HAVING filters groups after. Aggregates only exist after grouping.',
    variants: [
      { goal: 'Keep only the statuses with more than 5 tickets.', table: 'tickets', col: 'status', op: '>', n: '5' },
      { goal: 'Keep only the priorities with at least 10 tickets.', table: 'tickets', col: 'priority', op: '>=', n: '10' },
      { goal: 'Keep only the os values shared by at least 3 devices.', table: 'devices', col: 'os', op: '>=', n: '3' },
    ],
  },
  {
    id: 'sql-q04-fix',
    kind: 'fix',
    skillId: 'sql.group.by',
    goal: 'Fix: count {table} per {col}.',
    starter: 'SELECT {col}, {extra}, COUNT(*)\nFROM {table}\nGROUP BY {col}',
    solution: 'SELECT {col}, COUNT(*) FROM {table} GROUP BY {col}',
    hints: ['A group is one row: which {extra} would it show?', 'Keep only grouped columns and aggregates.', 'SELECT {col}, COUNT(*) FROM {table} GROUP BY {col}'],
    win: 'Only grouped columns and aggregates: every value is well defined.',
    why: 'In a grouped query each output row stands for many rows. A column that is neither grouped nor aggregated has no single value (SQLite would pick one silently; this lab stops you).',
    variants: [
      { table: 'tickets', col: 'status', extra: 'subject' },
      { table: 'devices', col: 'os', extra: 'hostname' },
      { table: 'tickets', col: 'priority', extra: 'opened' },
    ],
  },
];

// ------------------------------------------------------------------ Q05 Join tables
const Q05: readonly ChallengeDef[] = [
  {
    id: 'sql-q05-inner',
    kind: 'query',
    skillId: 'sql.join.inner',
    goal: '{goal}',
    starter: '{starter}',
    solution: '{solution}',
    traps: [
      { sql: '{trap}', code: 'join-without-on', message: 'Without ON every row pairs with every row: add ON … = ….' },
      { sql: '{left}', code: 'left-keeps-unmatched', message: 'LEFT JOIN also keeps rows with no partner (padded with NULL): use a plain JOIN.' },
    ],
    hints: ['JOIN the other table under FROM.', 'ON says which rows belong together: the id = the foreign key.', '{solution}'],
    win: 'Each row paired with its partner through ON.',
    why: 'JOIN … ON a = b pairs the rows where the condition is TRUE. Rows with no partner are dropped by an INNER JOIN.',
    variants: [
      { goal: "List each device's hostname with its owner's username.", starter: 'SELECT d.hostname, u.username\nFROM devices d\n', solution: 'SELECT d.hostname, u.username FROM devices d JOIN users u ON u.id = d.owner_id', trap: 'SELECT d.hostname, u.username FROM devices d JOIN users u', left: 'SELECT d.hostname, u.username FROM devices d LEFT JOIN users u ON u.id = d.owner_id' },
      { goal: "List each user's username with their team name.", starter: 'SELECT u.username, t.name\nFROM users u\n', solution: 'SELECT u.username, t.name FROM users u JOIN teams t ON t.id = u.team_id', trap: 'SELECT u.username, t.name FROM users u JOIN teams t', left: 'SELECT u.username, t.name FROM users u LEFT JOIN teams t ON t.id = u.team_id' },
      { goal: 'List each ticket id with the hostname of its device.', starter: 'SELECT t.id, d.hostname\nFROM tickets t\n', solution: 'SELECT t.id, d.hostname FROM tickets t JOIN devices d ON d.id = t.device_id', trap: 'SELECT t.id, d.hostname FROM tickets t JOIN devices d', left: 'SELECT t.id, d.hostname FROM tickets t LEFT JOIN devices d ON d.id = t.device_id' },
    ],
  },
  {
    id: 'sql-q05-left-count',
    kind: 'predict',
    skillId: 'sql.join.left',
    goal: 'How many rows come out of the LEFT JOIN?',
    starter: 'SELECT {a}.{acol}, {b}.{bcol}\nFROM {at} {a}\nLEFT JOIN {bt} {b} ON {on}',
    stage: 'join',
    ask: 'rows',
    traps: [
      { sql: 'SELECT {a}.{acol} FROM {at} {a} JOIN {bt} {b} ON {on}', code: 'left-drops-unmatched', message: 'That is the INNER JOIN count: LEFT JOIN also keeps {at} rows with no partner.' },
      { sql: 'SELECT * FROM {bt}', code: 'counts-right-table', message: 'LEFT JOIN keeps every row of the left table, {at}.' },
    ],
    hints: ['LEFT JOIN keeps every row of the left table.', 'Rows with a partner: one row per pair. Rows without: one row padded with NULL.', 'Each {at} row here has at most one partner.'],
    win: 'LEFT JOIN kept every {at} row; the ones without a partner got NULLs.',
    why: 'LEFT JOIN = INNER JOIN + the left rows that found no partner, padded with NULL on the right side.',
    variants: [
      { at: 'devices', a: 'd', acol: 'hostname', bt: 'users', b: 'u', bcol: 'username', on: 'u.id = d.owner_id' },
      { at: 'users', a: 'u', acol: 'username', bt: 'teams', b: 't', bcol: 'name', on: 't.id = u.team_id' },
      { at: 'tickets', a: 't', acol: 'id', bt: 'users', b: 'u', bcol: 'username', on: 'u.id = t.assignee_id' },
    ],
  },
  {
    id: 'sql-q05-left',
    kind: 'query',
    skillId: 'sql.join.left',
    goal: '{goal}',
    starter: '{starter}',
    solution: '{solution}',
    traps: [{ sql: '{trap}', code: 'inner-drops-unmatched', message: 'Rows without a partner vanished: LEFT JOIN keeps them, padded with NULL.' }],
    hints: ['An INNER JOIN drops rows with no partner.', 'LEFT JOIN keeps every row of the table in FROM.', '{solution}'],
    win: 'Every row kept; missing partners show as NULL.',
    why: 'Use LEFT JOIN when the left table must stay complete, e.g. every device even without an owner.',
    variants: [
      { goal: 'List every device with its owner, even devices with no owner.', starter: 'SELECT d.hostname, u.username\nFROM devices d\n', solution: 'SELECT d.hostname, u.username FROM devices d LEFT JOIN users u ON u.id = d.owner_id', trap: 'SELECT d.hostname, u.username FROM devices d JOIN users u ON u.id = d.owner_id' },
      { goal: 'List every team with its members, even a team with none.', starter: 'SELECT t.name, u.username\nFROM teams t\n', solution: 'SELECT t.name, u.username FROM teams t LEFT JOIN users u ON u.team_id = t.id', trap: 'SELECT t.name, u.username FROM teams t JOIN users u ON u.team_id = t.id' },
      { goal: 'List every user with their device, even users with no device.', starter: 'SELECT u.username, d.hostname\nFROM users u\n', solution: 'SELECT u.username, d.hostname FROM users u LEFT JOIN devices d ON d.owner_id = u.id', trap: 'SELECT u.username, d.hostname FROM users u JOIN devices d ON d.owner_id = u.id' },
    ],
  },
  {
    id: 'sql-q05-unmatched',
    kind: 'query',
    skillId: 'sql.join.unmatched',
    goal: '{goal}',
    starter: '{starter}',
    solution: '{solution}',
    traps: [{ sql: '{trap}', code: 'inner-then-is-null', message: 'INNER JOIN already dropped them: keep LEFT JOIN, then WHERE … IS NULL.' }],
    hints: ['After a LEFT JOIN, a row with no partner has NULL on the right side.', 'Filter on the right table\'s id: IS NULL.', '{solution}'],
    win: 'LEFT JOIN + IS NULL found the rows without a partner.',
    why: 'This "anti-join" pattern finds what is missing: keep everything with LEFT JOIN, then keep only the rows padded with NULL.',
    variants: [
      { goal: 'Find the users who have no device, with this LEFT JOIN.', starter: 'SELECT u.username\nFROM users u\nLEFT JOIN devices d ON d.owner_id = u.id\n', solution: 'SELECT u.username FROM users u LEFT JOIN devices d ON d.owner_id = u.id WHERE d.id IS NULL', trap: 'SELECT u.username FROM users u JOIN devices d ON d.owner_id = u.id WHERE d.id IS NULL' },
      { goal: 'Find the teams that have no members, with this LEFT JOIN.', starter: 'SELECT t.name\nFROM teams t\nLEFT JOIN users u ON u.team_id = t.id\n', solution: 'SELECT t.name FROM teams t LEFT JOIN users u ON u.team_id = t.id WHERE u.id IS NULL', trap: 'SELECT t.name FROM teams t JOIN users u ON u.team_id = t.id WHERE u.id IS NULL' },
      { goal: 'Find the users never assigned a ticket, with this LEFT JOIN.', starter: 'SELECT u.username\nFROM users u\nLEFT JOIN tickets t ON t.assignee_id = u.id\n', solution: 'SELECT u.username FROM users u LEFT JOIN tickets t ON t.assignee_id = u.id WHERE t.id IS NULL', trap: 'SELECT u.username FROM users u JOIN tickets t ON t.assignee_id = u.id WHERE t.id IS NULL' },
    ],
  },
  {
    id: 'sql-q05-fix',
    kind: 'fix',
    skillId: 'sql.join.aliases',
    goal: 'Fix the query: show the {goal}.',
    starter: '{starter}',
    solution: '{solution}',
    traps: [{ sql: '{wrong}', code: 'wrong-table-id', message: 'That is the id of the other table: qualify id with the right alias.' }],
    hints: ['Both tables have a column called id.', 'Prefix it with the alias of the table you mean.', '{solution}'],
    win: 'Qualified: alias.column says which table you mean.',
    why: 'When two joined tables share a column name, write alias.column. Many teams qualify every column in a join.',
    variants: [
      { goal: 'device id, hostname and owner', starter: 'SELECT id, hostname, username\nFROM devices d\nJOIN users u ON u.id = d.owner_id', solution: 'SELECT d.id, hostname, username FROM devices d JOIN users u ON u.id = d.owner_id', wrong: 'SELECT u.id, hostname, username FROM devices d JOIN users u ON u.id = d.owner_id' },
      { goal: 'user id, username and team', starter: 'SELECT id, username, name\nFROM users u\nJOIN teams t ON t.id = u.team_id', solution: 'SELECT u.id, username, name FROM users u JOIN teams t ON t.id = u.team_id', wrong: 'SELECT t.id, username, name FROM users u JOIN teams t ON t.id = u.team_id' },
      { goal: 'ticket id, subject and hostname', starter: 'SELECT id, subject, hostname\nFROM tickets t\nJOIN devices d ON d.id = t.device_id', solution: 'SELECT t.id, subject, hostname FROM tickets t JOIN devices d ON d.id = t.device_id', wrong: 'SELECT d.id, subject, hostname FROM tickets t JOIN devices d ON d.id = t.device_id' },
    ],
  },
  {
    id: 'sql-q05-inner-count',
    kind: 'predict',
    skillId: 'sql.join.inner',
    goal: 'How many rows come out of this INNER JOIN?',
    starter: '{sql}',
    stage: 'join',
    ask: 'rows',
    traps: [
      { sql: '{d1}', code: 'inner-keeps-all', message: '{m1}' },
      { sql: '{d2}', code: 'counts-right-table', message: 'A JOIN makes one row per matching pair, not one per row of the other table.' },
    ],
    hints: ['An INNER JOIN keeps only rows that find a partner.', 'A NULL foreign key never equals anything.', 'Count the left rows whose foreign key is not NULL.'],
    win: 'Only the rows with a partner came out.',
    why: 'NULL = 5 is unknown, never TRUE: a row with a NULL foreign key has no partner and an INNER JOIN drops it.',
    variants: [
      { sql: 'SELECT t.id, u.username\nFROM tickets t\nJOIN users u ON u.id = t.assignee_id', d1: 'SELECT * FROM tickets', m1: 'Unassigned tickets have no partner: INNER JOIN drops them.', d2: 'SELECT * FROM users' },
      { sql: 'SELECT t.id, d.hostname\nFROM tickets t\nJOIN devices d ON d.id = t.device_id', d1: 'SELECT * FROM tickets', m1: 'Tickets with no device have no partner: INNER JOIN drops them.', d2: 'SELECT * FROM devices' },
      { sql: 'SELECT u.username, t.name\nFROM users u\nJOIN teams t ON t.id = u.team_id', d1: 'SELECT * FROM users', m1: 'user12 has no team: INNER JOIN drops that row.', d2: 'SELECT * FROM teams' },
    ],
  },
];

// ------------------------------------------------------------------ Q06 Missing values
const Q06: readonly ChallengeDef[] = [
  {
    id: 'sql-q06-is-null',
    kind: 'query',
    skillId: 'sql.null.is-null',
    goal: '{goal}',
    starter: '{starter}',
    solution: '{solution}',
    traps: [{ sql: '{trap}', code: 'equals-null', message: '= NULL is never TRUE (it is unknown): write IS NULL.' }],
    hints: ['NULL means "unknown", not a value.', 'Test it with IS NULL, never = NULL.', '{solution}'],
    win: 'IS NULL found the missing values.',
    why: 'Any comparison with NULL (=, <>, <…) gives NULL, which WHERE treats as not TRUE. IS NULL and IS NOT NULL are the tests.',
    variants: [
      { goal: 'List the tickets that nobody is assigned to.', starter: 'SELECT id, subject, assignee_id\nFROM tickets\n', solution: 'SELECT id, subject, assignee_id FROM tickets WHERE assignee_id IS NULL', trap: 'SELECT id, subject, assignee_id FROM tickets WHERE assignee_id = NULL' },
      { goal: 'List the devices that have no owner.', starter: 'SELECT hostname, owner_id\nFROM devices\n', solution: 'SELECT hostname, owner_id FROM devices WHERE owner_id IS NULL', trap: 'SELECT hostname, owner_id FROM devices WHERE owner_id = NULL' },
      { goal: 'List the tickets with no minutes logged yet.', starter: 'SELECT id, subject, minutes\nFROM tickets\n', solution: 'SELECT id, subject, minutes FROM tickets WHERE minutes IS NULL', trap: 'SELECT id, subject, minutes FROM tickets WHERE minutes = NULL' },
    ],
  },
  {
    id: 'sql-q06-count-col',
    kind: 'predict',
    skillId: 'sql.null.count',
    goal: 'What number does COUNT({col}) return?',
    starter: 'SELECT COUNT({col})\nFROM tickets',
    stage: 'group',
    ask: 'value',
    traps: [
      { sql: 'SELECT COUNT(*) FROM tickets', code: 'count-col-counts-nulls', message: 'COUNT(*) counts rows; COUNT({col}) skips NULLs.' },
      { sql: 'SELECT COUNT(*) FROM tickets WHERE {col} IS NULL', code: 'counts-the-nulls', message: 'That is the number of NULLs, which COUNT({col}) skips.' },
    ],
    hints: ['There are 40 tickets.', 'COUNT(column) counts the values that are not NULL.', 'Subtract the tickets where {col} IS NULL from 40.'],
    win: 'COUNT({col}) skipped the NULLs.',
    why: 'COUNT(*) counts rows. COUNT(col) counts non-NULL values of col. COUNT(DISTINCT col) counts different non-NULL values.',
    variants: [{ col: 'assignee_id' }, { col: 'device_id' }, { col: 'minutes' }],
  },
  {
    id: 'sql-q06-count',
    kind: 'query',
    skillId: 'sql.null.count',
    goal: '{goal}',
    starter: 'SELECT \nFROM tickets',
    solution: 'SELECT COUNT({col}) FROM tickets',
    traps: [{ sql: 'SELECT COUNT(*) FROM tickets', code: 'count-star-counts-nulls', message: 'COUNT(*) counts every row; COUNT({col}) skips NULLs.' }],
    hints: ['COUNT(*) counts rows, NULL or not.', 'Put the column inside COUNT(…).', 'SELECT COUNT({col}) FROM tickets'],
    win: 'COUNT({col}) counted only the known values.',
    why: 'COUNT(col) is a quick "how many have a value". WHERE col IS NOT NULL + COUNT(*) gives the same number.',
    variants: [
      { goal: 'Count the tickets that have a device. Return one number.', col: 'device_id' },
      { goal: 'Count the tickets that have an assignee. Return one number.', col: 'assignee_id' },
      { goal: 'Count the tickets with minutes logged. Return one number.', col: 'minutes' },
    ],
  },
  {
    id: 'sql-q06-coalesce',
    kind: 'query',
    skillId: 'sql.null.coalesce',
    goal: '{goal}',
    starter: '{starter}',
    solution: '{solution}',
    traps: [{ sql: '{trap}', code: 'null-shown', message: 'NULL still shows: wrap the column in COALESCE(column, fallback).' }],
    hints: ['COALESCE returns its first argument that is not NULL.', 'COALESCE(column, fallback).', '{solution}'],
    win: 'COALESCE replaced NULL with the fallback, only in the result.',
    why: 'COALESCE(a, b, …) returns the first non-NULL argument. The table keeps its NULL; only the output changes.',
    variants: [
      { goal: "Show hostname and os, with 'unknown' where os is missing.", starter: 'SELECT hostname, os\nFROM devices', solution: "SELECT hostname, COALESCE(os, 'unknown') FROM devices", trap: 'SELECT hostname, os FROM devices' },
      { goal: 'Show ticket id and minutes, with 0 where minutes are missing.', starter: 'SELECT id, minutes\nFROM tickets', solution: 'SELECT id, COALESCE(minutes, 0) FROM tickets', trap: 'SELECT id, minutes FROM tickets' },
      { goal: 'Show username and team_id, with 0 where the team is missing.', starter: 'SELECT username, team_id\nFROM users', solution: 'SELECT username, COALESCE(team_id, 0) FROM users', trap: 'SELECT username, team_id FROM users' },
    ],
  },
  {
    id: 'sql-q06-not-equal',
    kind: 'predict',
    skillId: 'sql.null.three-valued',
    goal: 'How many rows survive WHERE?',
    starter: 'SELECT {cols}\nFROM {table}\nWHERE {col} <> {v}',
    stage: 'where',
    ask: 'rows',
    traps: [
      { sql: 'SELECT * FROM {table} WHERE {col} <> {v} OR {col} IS NULL', code: 'null-not-equal-true', message: 'NULL <> {v} is unknown, not TRUE: those rows are dropped.' },
      { sql: 'SELECT * FROM {table}', code: 'where-keeps-unknown', message: 'WHERE keeps only the rows where the test is TRUE.' },
    ],
    hints: ['Three outcomes: TRUE, FALSE, or NULL (unknown).', 'A NULL {col} makes the test NULL.', 'WHERE keeps only TRUE.'],
    win: 'Rows with a NULL {col} failed the test too.',
    why: 'SQL logic has three values. NULL <> x is NULL, and WHERE keeps only TRUE. Add OR col IS NULL to keep them.',
    variants: [
      { table: 'devices', cols: 'hostname, os', col: 'os', v: "'Windows 11'" },
      { table: 'devices', cols: 'hostname, os', col: 'os', v: "'Ubuntu 24.04'" },
      { table: 'tickets', cols: 'id, assignee_id', col: 'assignee_id', v: '1' },
    ],
  },
];

// ------------------------------------------------------------------ Q07 Change data safely
const Q07: readonly ChallengeDef[] = [
  {
    id: 'sql-q07-insert',
    kind: 'change',
    skillId: 'sql.write.insert',
    goal: "Add ticket 41 '{subject}': low, open, opened 2025-06-10.",
    starter: 'INSERT INTO tickets (id, opened, subject, priority, status)\nVALUES ',
    solution: "INSERT INTO tickets (id, opened, subject, priority, status) VALUES (41, '2025-06-10', '{subject}', 'low', 'open')",
    check: STATE_CHECK,
    hints: ['Values go in parentheses, in the order of the column list.', 'Text and dates in single quotes; numbers without.', "VALUES (41, '2025-06-10', '{subject}', 'low', 'open')"],
    win: 'One row added; the columns you left out are NULL.',
    why: 'INSERT INTO t (cols) VALUES (…) adds rows. Unlisted columns get NULL (or their default); NOT NULL columns must be given.',
    variants: [{ subject: 'Badge reader offline' }, { subject: 'Projector bulb' }, { subject: 'Docking station dead' }],
  },
  {
    id: 'sql-q07-update',
    kind: 'change',
    skillId: 'sql.write.update-where',
    goal: "Close ticket {id}: set its status to 'closed'.",
    starter: "UPDATE tickets\nSET status = 'closed'\n",
    solution: "UPDATE tickets SET status = 'closed' WHERE id = {id}",
    check: STATE_CHECK,
    traps: [{ sql: "UPDATE tickets SET status = 'closed'", code: 'update-without-where', message: 'Every ticket changed: add WHERE id = {id}. Reset the data, then try again.' }],
    hints: ['Without WHERE, UPDATE changes every row.', 'Preview first: SELECT * FROM tickets WHERE id = {id};', "UPDATE tickets SET status = 'closed' WHERE id = {id}"],
    win: 'Only ticket {id} changed.',
    why: 'UPDATE … SET … changes every row that matches WHERE; no WHERE means every row. Preview the WHERE with a SELECT first.',
    variants: [{ id: '26' }, { id: '29' }, { id: '33' }],
  },
  {
    id: 'sql-q07-predict-update',
    kind: 'predict',
    skillId: 'sql.write.update-where',
    goal: 'How many rows will this UPDATE change?',
    starter: 'UPDATE tickets\nSET assignee_id = {to}\nWHERE {cond}',
    stage: 'write',
    ask: 'rows',
    traps: [
      { sql: 'UPDATE tickets SET assignee_id = {to}', code: 'update-all', message: 'That would be every row: the WHERE limits the change.' },
      { sql: '{d2}', code: '{c2}', message: '{m2}' },
    ],
    hints: ['UPDATE changes exactly the rows WHERE keeps.', 'Preview it: SELECT COUNT(*) FROM tickets WHERE {cond}.', 'Count the tickets matching: {cond}.'],
    win: 'The WHERE decided exactly which rows changed.',
    why: 'Before an UPDATE or DELETE, run SELECT … WHERE with the same WHERE: it shows exactly the rows that will change.',
    variants: [
      { to: '2', cond: 'assignee_id IS NULL', d2: 'UPDATE tickets SET assignee_id = 2 WHERE assignee_id = NULL', c2: 'equals-null', m2: 'IS NULL matches the unassigned tickets; = NULL would match none.' },
      { to: '11', cond: "status = 'pending'", d2: "UPDATE tickets SET assignee_id = 11 WHERE status <> 'closed'", c2: 'pending-vs-open', m2: "Only 'pending' rows match, not every ticket still open." },
      { to: '7', cond: "priority = 'critical' AND status = 'open'", d2: "UPDATE tickets SET assignee_id = 7 WHERE priority = 'critical'", c2: 'and-narrows', m2: 'AND keeps only the rows where both tests are TRUE.' },
    ],
  },
  {
    id: 'sql-q07-rollback',
    kind: 'rollback',
    skillId: 'sql.write.transaction',
    goal: '{goal}',
    starter: 'BEGIN;\n{stmt};\nSELECT COUNT(*) FROM tickets{after};',
    hints: ['Run it as it is first and look at the diff.', 'BEGIN opened a transaction: nothing is saved yet.', 'Replace everything with ROLLBACK; and run it.'],
    win: 'ROLLBACK restored every row: nothing was saved.',
    why: 'BEGIN starts a transaction. Changes stay pending until COMMIT; ROLLBACK throws them away. Without BEGIN, each change is saved at once.',
    variants: [
      { goal: 'Run it: every ticket is deleted. Then undo it with ROLLBACK.', stmt: 'DELETE FROM tickets', after: '' },
      { goal: "Run it: every ticket turns 'low'. Then undo it with ROLLBACK.", stmt: "UPDATE tickets SET priority = 'low'", after: " WHERE priority = 'low'" },
      { goal: 'Run it: every ticket loses its assignee. Then undo with ROLLBACK.', stmt: 'UPDATE tickets SET assignee_id = NULL', after: ' WHERE assignee_id IS NULL' },
    ],
  },
  {
    id: 'sql-q07-delete',
    kind: 'change',
    skillId: 'sql.write.delete-where',
    goal: 'In a transaction, delete closed tickets opened before {date}; COMMIT.',
    starter: 'BEGIN;\n',
    solution: "BEGIN; DELETE FROM tickets WHERE status = 'closed' AND opened < '{date}'; COMMIT;",
    check: STATE_CHECK,
    tx: 'committed',
    traps: [{ sql: "DELETE FROM tickets WHERE opened < '{date}'", code: 'delete-missing-condition', message: "Tickets still open went too: add status = 'closed' with AND." }],
    hints: ["Preview: SELECT id FROM tickets WHERE status = 'closed' AND opened < '{date}';", 'Then DELETE FROM with the same WHERE, then COMMIT;', "DELETE FROM tickets WHERE status = 'closed' AND opened < '{date}'; COMMIT;"],
    win: 'Deleted exactly the rows the WHERE named, then saved with COMMIT.',
    why: 'DELETE removes every row WHERE keeps. Inside BEGIN … COMMIT you can check the result before saving, and ROLLBACK if it looks wrong.',
    variants: [{ date: '2025-03-25' }, { date: '2025-04-01' }, { date: '2025-05-01' }],
  },
  {
    id: 'sql-q07-tx-predict',
    kind: 'predict',
    skillId: 'sql.write.transaction',
    goal: 'What number does the last SELECT show?',
    starter: 'BEGIN;\nDELETE FROM tickets WHERE {cond};\n{end};\nSELECT COUNT(*) FROM tickets;',
    stage: 'tx',
    ask: 'value',
    traps: [{ sql: '{dsql}', code: '{dcode}', message: '{dmsg}' }],
    hints: ['There are 40 tickets before BEGIN.', 'COMMIT keeps the changes; ROLLBACK throws them away.', 'After {end}, count what is left.'],
    win: '{end} decided what stayed.',
    why: 'Between BEGIN and COMMIT/ROLLBACK, changes are pending. COMMIT saves them; ROLLBACK returns to the data as it was at BEGIN.',
    variants: [
      { cond: 'id = 1', end: 'ROLLBACK', dsql: 'DELETE FROM tickets WHERE id = 1; SELECT COUNT(*) FROM tickets', dcode: 'rollback-keeps-change', dmsg: 'ROLLBACK undid the DELETE: the ticket is back.' },
      { cond: "status = 'pending'", end: 'COMMIT', dsql: 'SELECT COUNT(*) FROM tickets', dcode: 'commit-undoes', dmsg: 'COMMIT keeps the change: those tickets are gone for good.' },
      { cond: "priority = 'low'", end: 'ROLLBACK', dsql: "DELETE FROM tickets WHERE priority = 'low'; SELECT COUNT(*) FROM tickets", dcode: 'rollback-keeps-change', dmsg: 'ROLLBACK restores every row deleted since BEGIN.' },
    ],
  },
];

// ------------------------------------------------------------------ Q08 Subqueries and CTEs
const Q08: readonly ChallengeDef[] = [
  {
    id: 'sql-q08-in-sub',
    kind: 'query',
    skillId: 'sql.subquery.in',
    goal: "List tickets on devices running '{os}', with IN (SELECT …).",
    starter: 'SELECT id, subject\nFROM tickets\nWHERE device_id IN (\n  SELECT \n)',
    solution: "SELECT id, subject FROM tickets WHERE device_id IN (SELECT id FROM devices WHERE os = '{os}')",
    traps: [{ sql: 'SELECT id, subject FROM tickets WHERE device_id IN (SELECT id FROM devices)', code: 'subquery-unfiltered', message: 'The subquery returns every device: filter it on os.' }],
    hints: ['The subquery returns a list of device ids.', "SELECT id FROM devices WHERE os = '{os}'", "{solution}"],
    win: 'The subquery ran first; its ids fed the IN list.',
    why: 'x IN (SELECT …) compares x with every value the subquery returns. Open the SUBQUERY stage to see that list.',
    variants: [{ os: 'macOS 15' }, { os: 'Ubuntu 24.04' }, { os: 'Windows Server 2022' }],
  },
  {
    id: 'sql-q08-scalar',
    kind: 'query',
    skillId: 'sql.subquery.scalar',
    goal: '{goal}',
    starter: '{starter}',
    solution: '{solution}',
    traps: [{ sql: '{trap}', code: '{code}', message: '{message}' }],
    hints: ['WHERE cannot use AVG or MAX directly.', 'Compute the value in a subquery: (SELECT … FROM …).', '{solution}'],
    win: 'The subquery returned one value; WHERE compared every row with it.',
    why: 'A subquery in parentheses that returns one row and one column can be used like a value.',
    variants: [
      { goal: 'List the tickets that took longer than the average ticket.', starter: 'SELECT id, subject, minutes\nFROM tickets\nWHERE minutes > ', solution: 'SELECT id, subject, minutes FROM tickets WHERE minutes > (SELECT AVG(minutes) FROM tickets)', trap: 'SELECT id, subject, minutes FROM tickets WHERE minutes > 100', code: 'guessed-average', message: 'A guessed number is not the average: let a subquery compute AVG(minutes).' },
      { goal: 'Find the longest ticket(s).', starter: 'SELECT id, subject, minutes\nFROM tickets\nWHERE minutes = ', solution: 'SELECT id, subject, minutes FROM tickets WHERE minutes = (SELECT MAX(minutes) FROM tickets)', trap: 'SELECT id, subject, minutes FROM tickets WHERE minutes = (SELECT MIN(minutes) FROM tickets)', code: 'min-max', message: 'MIN gives the shortest; MAX the longest.' },
      { goal: 'Find the most recently purchased device(s).', starter: 'SELECT hostname, purchased\nFROM devices\nWHERE purchased = ', solution: 'SELECT hostname, purchased FROM devices WHERE purchased = (SELECT MAX(purchased) FROM devices)', trap: 'SELECT hostname, purchased FROM devices WHERE purchased = (SELECT MIN(purchased) FROM devices)', code: 'min-max', message: 'MIN gives the oldest date; MAX the newest.' },
    ],
  },
  {
    id: 'sql-q08-with',
    kind: 'query',
    skillId: 'sql.cte.with',
    goal: '{goal}',
    starter: 'WITH {name} AS (\n  SELECT * FROM tickets WHERE {cond}\n)\nSELECT ',
    solution: 'WITH {name} AS (SELECT * FROM tickets WHERE {cond}) SELECT {col}, COUNT(*) FROM {name} GROUP BY {col}',
    traps: [{ sql: 'SELECT {col}, COUNT(*) FROM tickets GROUP BY {col}', code: 'cte-not-used', message: 'That counts all tickets: read FROM {name}, the filtered set.' }],
    hints: ['After WITH, {name} works like a table.', 'SELECT {col}, COUNT(*) FROM {name} …', '{solution}'],
    win: 'Step 1 named a result; step 2 read from it.',
    why: 'WITH name AS (…) names an intermediate result. Build a query in steps and check each step on its own (WITH stage).',
    variants: [
      { goal: 'Using the CTE open_t, count open tickets per priority.', name: 'open_t', cond: "status = 'open'", col: 'priority' },
      { goal: 'Using the CTE crit, count critical tickets per status.', name: 'crit', cond: "priority = 'critical'", col: 'status' },
      { goal: 'Using the CTE waiting, count pending tickets per priority.', name: 'waiting', cond: "status = 'pending'", col: 'priority' },
    ],
  },
  {
    id: 'sql-q08-not-in-null',
    kind: 'predict',
    skillId: 'sql.subquery.exists',
    goal: 'How many rows does this query return?',
    starter: 'SELECT {x}\nFROM {t}\nWHERE id NOT IN (SELECT {fk} FROM {s})',
    stage: 'where',
    ask: 'rows',
    traps: [
      { sql: 'SELECT {x} FROM {t} WHERE id NOT IN (SELECT {fk} FROM {s} WHERE {fk} IS NOT NULL)', code: 'not-in-null', message: 'The subquery also returns NULL, so NOT IN is never TRUE: 0 rows.' },
      { sql: 'SELECT * FROM {t}', code: 'not-in-keeps-all', message: 'NOT IN drops every id found in the subquery.' },
    ],
    hints: ['Open question: does the subquery return a NULL?', 'x NOT IN (1, 2, NULL) is NULL when x is 3: unknown, not TRUE.', 'One NULL in the list makes NOT IN keep nothing.'],
    win: 'A NULL in the list made NOT IN unknown for every row.',
    why: 'NOT IN with a subquery that can return NULL keeps nothing. NOT EXISTS (SELECT 1 … WHERE link) does not have this trap.',
    variants: [
      { t: 'users', x: 'username', fk: 'assignee_id', s: 'tickets' },
      { t: 'users', x: 'username', fk: 'owner_id', s: 'devices' },
      { t: 'teams', x: 'name', fk: 'team_id', s: 'users' },
    ],
  },
  {
    id: 'sql-q08-exists',
    kind: 'query',
    skillId: 'sql.subquery.exists',
    goal: '{goal}',
    starter: '{starter}',
    solution: '{solution}',
    traps: [{ sql: '{trap}', code: '{code}', message: '{message}' }],
    hints: ['The subquery must link to the outer row.', 'Inside, compare with the outer alias: … = u.id.', '{solution}'],
    win: 'EXISTS checked each row once: no duplicates.',
    why: 'EXISTS (SELECT 1 … WHERE inner.fk = outer.id) is TRUE when at least one partner exists. It runs once per outer row (correlated).',
    variants: [
      { goal: 'List users assigned at least one critical ticket, with EXISTS.', starter: 'SELECT u.username\nFROM users u\nWHERE EXISTS (\n  SELECT 1 FROM tickets t\n  WHERE \n)', solution: "SELECT u.username FROM users u WHERE EXISTS (SELECT 1 FROM tickets t WHERE t.assignee_id = u.id AND t.priority = 'critical')", trap: "SELECT u.username FROM users u JOIN tickets t ON t.assignee_id = u.id WHERE t.priority = 'critical'", code: 'join-duplicates', message: 'A JOIN repeats a user once per ticket; EXISTS keeps each user once.' },
      { goal: 'List the teams that have at least one member, with EXISTS.', starter: 'SELECT t.name\nFROM teams t\nWHERE EXISTS (\n  SELECT 1 FROM users u\n  WHERE \n)', solution: 'SELECT t.name FROM teams t WHERE EXISTS (SELECT 1 FROM users u WHERE u.team_id = t.id)', trap: 'SELECT t.name FROM teams t JOIN users u ON u.team_id = t.id', code: 'join-duplicates', message: 'A JOIN repeats a team once per member; EXISTS keeps each team once.' },
      { goal: 'List the users who own no device, with NOT EXISTS.', starter: 'SELECT u.username\nFROM users u\nWHERE NOT EXISTS (\n  SELECT 1 FROM devices d\n  WHERE \n)', solution: 'SELECT u.username FROM users u WHERE NOT EXISTS (SELECT 1 FROM devices d WHERE d.owner_id = u.id)', trap: 'SELECT u.username FROM users u WHERE NOT EXISTS (SELECT 1 FROM devices d)', code: 'uncorrelated-exists', message: 'Without a link to u.id the subquery is the same for every user.' },
    ],
  },
  {
    id: 'sql-q08-fix',
    kind: 'fix',
    skillId: 'sql.subquery.in',
    goal: 'Fix: list the tickets on {what}.',
    starter: '{starter}',
    solution: '{solution}',
    hints: ['Read the error first.', 'IN (SELECT …) needs exactly one column, a real table and closed parentheses.', '{solution}'],
    win: 'Fixed: one column, a real table, balanced parentheses.',
    why: 'A subquery is a full SELECT inside parentheses. For IN it must return exactly one column.',
    variants: [
      { what: 'macOS 15 devices', starter: "SELECT id, subject\nFROM tickets\nWHERE device_id IN (\n  SELECT id, hostname FROM devices WHERE os = 'macOS 15'\n)", solution: "SELECT id, subject FROM tickets WHERE device_id IN (SELECT id FROM devices WHERE os = 'macOS 15')" },
      { what: 'Ubuntu 24.04 devices', starter: "SELECT id, subject\nFROM tickets\nWHERE device_id IN (\n  SELECT id FROM device WHERE os = 'Ubuntu 24.04'\n)", solution: "SELECT id, subject FROM tickets WHERE device_id IN (SELECT id FROM devices WHERE os = 'Ubuntu 24.04')" },
      { what: 'devices of user05', starter: "SELECT id, subject\nFROM tickets\nWHERE device_id IN (\n  SELECT id FROM devices WHERE owner_id = 5\n", solution: 'SELECT id, subject FROM tickets WHERE device_id IN (SELECT id FROM devices WHERE owner_id = 5)' },
    ],
  },
];

const KATA_DEFS: Readonly<Record<string, readonly ChallengeDef[]>> = { Q01, Q02, Q03, Q04, Q05, Q06, Q07, Q08 };

export const SQL_MODULES: readonly string[] = ['Q01', 'Q02', 'Q03', 'Q04', 'Q05', 'Q06', 'Q07', 'Q08'];

const LETTERS = ['a', 'b', 'c', 'd', 'e'];

function fill(text: string, p: Params): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => p[k] ?? m);
}

/** Templates may reference params that themselves contain templates (e.g. a hint that is `{solution}`). */
function fill2(text: string, p: Params): string {
  return fill(fill(text, p), p);
}

function instantiate(def: ChallengeDef, moduleId: string, variant: number): ChallengeInstance {
  const n = def.variants.length;
  const v = ((variant % n) + n) % n;
  const raw = def.variants[v] ?? {};
  // `{solution}` in hints refers to the filled solution, whether it is a param or a field.
  const p: Params = def.solution !== undefined && raw['solution'] === undefined ? { ...raw, solution: fill2(def.solution, raw) } : raw;
  const f = (s: string) => fill2(s, p);
  const base = {
    scenarioId: `${def.id}-${LETTERS[v] ?? String(v)}`,
    challengeId: def.id,
    moduleId,
    variant: v,
    kind: def.kind,
    skillId: def.skillId,
    goal: f(def.goal),
    win: f(def.win),
    why: f(def.why),
    hints: [f(def.hints[0]), f(def.hints[1]), f(def.hints[2])] as const,
    starter: f(def.starter),
    solution: def.solution !== undefined ? f(def.solution) : null,
    traps: (def.traps ?? []).map((t) => ({ sql: f(t.sql), code: f(t.code), message: f(t.message) })),
  };
  const answer = def.answerParam !== undefined ? (p[def.answerParam] ?? '') : '';
  return {
    ...base,
    ...(def.ordered !== undefined ? { ordered: def.ordered } : {}),
    ...(def.orderKeys !== undefined ? { orderKeys: def.orderKeys.map(f) } : {}),
    ...(def.columns !== undefined ? { columns: def.columns.map(f) } : {}),
    ...(def.check !== undefined ? { check: f(def.check) } : {}),
    ...(def.tx !== undefined ? { tx: def.tx } : {}),
    ...(def.stage !== undefined ? { stage: def.stage } : {}),
    ...(def.ask !== undefined ? { ask: def.ask } : {}),
    ...(def.options !== undefined ? { options: def.options.map((o) => ({ id: o.id, label: f(o.label), correct: o.id === answer, why: o.id === answer ? f(def.win) : f(o.why), code: o.code })) } : {}),
  };
}

/** Challenge ids of a module, in play order. */
export function challengeIds(moduleId: string): readonly string[] {
  return (KATA_DEFS[moduleId] ?? []).map((d) => d.id);
}

/** Variants per challenge. */
export function variantCount(challengeId: string): number {
  for (const defs of Object.values(KATA_DEFS)) for (const d of defs) if (d.id === challengeId) return d.variants.length;
  return 0;
}

/** The challenge `index` of a module in a given round ("Again" = next round = new variants). */
export function challengeAt(moduleId: string, index: number, round: number): ChallengeInstance | null {
  const def = KATA_DEFS[moduleId]?.[index];
  if (def === undefined) return null;
  return instantiate(def, moduleId, round + index);
}

/** Every challenge of a module for one round. */
export function kataRound(moduleId: string, round: number): readonly ChallengeInstance[] {
  return (KATA_DEFS[moduleId] ?? []).map((d, i) => instantiate(d, moduleId, round + i));
}

/** A single scenario (challenge + variant), e.g. `sql-q05-left-b`. */
export function scenarioById(id: string): ChallengeInstance | null {
  const m = /^(sql-q(\d\d)-[a-z0-9-]+)-([a-e])$/.exec(id);
  if (m === null) return null;
  const moduleId = `Q${m[2] ?? ''}`;
  const def = (KATA_DEFS[moduleId] ?? []).find((d) => d.id === m[1]);
  if (def === undefined) return null;
  const v = LETTERS.indexOf(m[3] ?? 'a');
  if (v >= def.variants.length) return null;
  return instantiate(def, moduleId, v);
}

/** Every playable scenario id (challenge × variant), for content checks and search "Try it". */
export function listScenarioIds(): readonly string[] {
  const out: string[] = [];
  for (const mid of SQL_MODULES) for (const d of KATA_DEFS[mid] ?? []) d.variants.forEach((_, v) => out.push(`${d.id}-${LETTERS[v] ?? String(v)}`));
  return out;
}

/** Skill ids practised by a module's kata, in first-play order. */
export function skillsOfModule(moduleId: string): readonly string[] {
  const out: string[] = [];
  for (const d of KATA_DEFS[moduleId] ?? []) if (!out.includes(d.skillId)) out.push(d.skillId);
  return out;
}

/** Scenario ids of every challenge that practises a skill. */
export function scenariosOfSkill(skillId: string): readonly string[] {
  return listScenarioIds().filter((id) => scenarioById(id)?.skillId === skillId);
}
