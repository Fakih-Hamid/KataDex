/**
 * Types of the SQL teaching engine. Pure data: the engine never runs a real database, never uses eval,
 * and never touches the network. Values follow SQLite: INTEGER/REAL numbers, TEXT strings, NULL.
 * Booleans are 1 / 0 / NULL (three-valued logic).
 */

export type Value = number | string | null;

/** Three-valued truth: TRUE, FALSE or UNKNOWN (NULL). */
export type Truth = 1 | 0 | null;

export interface ColumnDef {
  readonly name: string;
  readonly type: 'INTEGER' | 'TEXT';
  readonly pk?: boolean;
  readonly notNull?: boolean;
  /** Foreign key: this column references `table.column`. */
  readonly ref?: { readonly table: string; readonly column: string };
}

export interface TableDef {
  readonly name: string;
  readonly columns: readonly ColumnDef[];
}

export interface TableData {
  readonly def: TableDef;
  /** Rows in insertion order; values follow `def.columns`. */
  readonly rows: readonly (readonly Value[])[];
}

/** A database is a set of tables keyed by lower-case name. Treated as immutable. */
export type Database = ReadonlyMap<string, TableData>;

/** A column of an intermediate relation: its name and the table alias it comes from (null for computed ones). */
export interface RelColumn {
  readonly name: string;
  readonly table: string | null;
}

/** A row of an intermediate relation. `tag` names the source rows, e.g. `7` or `7+3` after a join. */
export interface RelRow {
  readonly tag: string;
  readonly values: readonly Value[];
}

export interface Relation {
  readonly columns: readonly RelColumn[];
  readonly rows: readonly RelRow[];
}

export type StageKind = 'with' | 'from' | 'join' | 'where' | 'group' | 'having' | 'select' | 'distinct' | 'compound' | 'order' | 'limit' | 'subquery' | 'write' | 'tx';

/** One verdict of a WHERE/HAVING condition part for one row. */
export interface ConditionPart {
  readonly text: string;
  readonly values: readonly Truth[];
}

export type Stage =
  | { readonly kind: 'with'; readonly name: string; readonly count: number; readonly out: Relation }
  | { readonly kind: 'from'; readonly table: string; readonly alias: string; readonly count: number; readonly out: Relation }
  | {
      readonly kind: 'join';
      readonly joinType: 'inner' | 'left' | 'right' | 'full' | 'cross';
      readonly table: string;
      readonly alias: string;
      readonly on: string | null;
      readonly count: number;
      /** Number of columns that come from the left side (the rest come from the joined table). */
      readonly leftWidth: number;
      /**
       * Per output row: did it find a partner? false = an outer join padded the other side with NULL (the right
       * side for LEFT/FULL, the left side for RIGHT/FULL; RIGHT-padded rows come last).
       */
      readonly matched: readonly boolean[];
      readonly leftCount: number;
      readonly rightCount: number;
      readonly out: Relation;
    }
  | {
      readonly kind: 'where';
      readonly cond: string;
      readonly count: number;
      readonly input: Relation;
      readonly verdicts: readonly Truth[];
      /** Top-level parts of an AND / OR chain, evaluated per row (empty when the condition is a single test). */
      readonly parts: readonly ConditionPart[];
      readonly joiner: 'AND' | 'OR' | null;
    }
  | {
      readonly kind: 'group';
      readonly keys: readonly string[];
      readonly count: number;
      readonly input: Relation;
      readonly groups: readonly GroupInfo[];
    }
  | { readonly kind: 'having'; readonly cond: string; readonly count: number; readonly groups: readonly GroupInfo[]; readonly verdicts: readonly Truth[] }
  | { readonly kind: 'select'; readonly count: number; readonly out: Relation }
  | { readonly kind: 'distinct'; readonly count: number; readonly input: Relation; readonly kept: readonly boolean[] }
  | {
      readonly kind: 'compound';
      /** The operator as written: UNION, UNION ALL, INTERSECT or EXCEPT. */
      readonly op: 'UNION' | 'UNION ALL' | 'INTERSECT' | 'EXCEPT';
      readonly count: number;
      /** The left result followed by the right query's rows. */
      readonly input: Relation;
      /** How many rows of `input` come from the left side. */
      readonly leftCount: number;
      /** Per input row: is it in the combined result? */
      readonly kept: readonly boolean[];
    }
  | { readonly kind: 'order'; readonly keys: readonly string[]; readonly count: number; readonly out: Relation; readonly keyColumns: readonly number[] }
  | { readonly kind: 'limit'; readonly count: number; readonly input: Relation; readonly start: number; readonly end: number }
  | { readonly kind: 'subquery'; readonly text: string; readonly count: number; readonly out: Relation; readonly runs: number; readonly correlated: boolean }
  | {
      readonly kind: 'write';
      readonly op: 'insert' | 'update' | 'delete';
      readonly table: string;
      readonly count: number;
      readonly columns: readonly string[];
      readonly diff: readonly DiffRow[];
      /** UPDATE or DELETE without WHERE: every row of the table was touched. */
      readonly noWhere: boolean;
      readonly tableSize: number;
    }
  | { readonly kind: 'tx'; readonly action: 'begin' | 'commit' | 'rollback'; readonly count: number; readonly restored: number };

export interface GroupInfo {
  /** Display label of the group key, e.g. `status = 'open'`. */
  readonly label: string;
  readonly key: readonly Value[];
  /** Indexes into the stage input rows. */
  readonly members: readonly number[];
  /** Aggregates of the SELECT list (and HAVING) computed for this group. */
  readonly aggregates: readonly { readonly label: string; readonly value: Value }[];
}

export interface DiffRow {
  readonly status: 'added' | 'changed' | 'deleted';
  readonly values: readonly Value[];
  /** For changed rows: the values before the change. */
  readonly before?: readonly Value[];
}

export type TxState = 'autocommit' | 'open' | 'committed' | 'rolled-back';

/** A lab session: the current data plus an open transaction's snapshot. Immutable. */
export interface SqlSession {
  readonly db: Database;
  /** Snapshot taken by BEGIN; null outside a transaction. */
  readonly snapshot: Database | null;
  /** Rows touched since BEGIN (for the badge and the rollback check). */
  readonly txChanges: number;
  /** Last transaction outcome, for the badge. */
  readonly tx: TxState;
  /** How many rows the last ROLLBACK restored (0 when none). */
  readonly lastRollbackRestored: number;
}

export type StatementKind = 'select' | 'insert' | 'update' | 'delete' | 'begin' | 'commit' | 'rollback';

export interface StatementOutcome {
  readonly kind: StatementKind;
  /** Source text of the statement. */
  readonly text: string;
  readonly stages: readonly Stage[];
  /** SELECT result. */
  readonly result: Relation | null;
  /** Rows inserted / changed / deleted. */
  readonly affected: number;
}

export interface SqlErrorInfo {
  readonly message: string;
  /** One friendly sentence that helps fixing it. */
  readonly hint: string | null;
  /** Stable code for grading and tests. */
  readonly code: SqlErrorCode;
  /** Index of the statement that failed. */
  readonly statement: number;
}

export type SqlErrorCode =
  | 'syntax'
  | 'incomplete'
  | 'token'
  | 'no-table'
  | 'no-column'
  | 'ambiguous'
  | 'no-function'
  | 'arity'
  | 'misuse-aggregate'
  | 'group-by'
  | 'subquery-columns'
  | 'compound-columns'
  | 'constraint'
  | 'transaction'
  | 'unsupported'
  | 'budget'
  | 'values';

export interface RunOutput {
  readonly session: SqlSession;
  readonly statements: readonly StatementOutcome[];
  readonly error: SqlErrorInfo | null;
}
