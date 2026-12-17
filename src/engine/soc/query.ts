/**
 * Query operations over the records of one case.
 * Visual controls (chips, selects, buttons) and the small textual syntax both produce `QueryOp`s;
 * `applyOps` folds them into a `QueryState`; `runQuery` evaluates the state. Same engine, same results.
 *
 * Textual syntax (read-only, case-insensitive values, quotes allowed):
 *
 *   query     := [ where ] ( '|' op )*
 *   where     := clause ( 'and' clause )*
 *   clause    := field '=' value
 *              | field '!=' value
 *              | field 'in' '(' value ( ',' value )* ')'
 *              | timefield 'between' iso 'and' iso
 *   field     := source | asset | folder | action | category | actor | result | change_ref
 *              | event_id | alert_id | row_id | status
 *   timefield := event_time | ingested_utc | time          (time = the active clock)
 *   op        := 'count' 'distinct' ( field | 'change' )
 *              | 'group' 'by' field
 *              | 'sort' 'by' ( field | event_time | ingested_utc | time ) [ asc | desc ]
 *              | 'compare' row_id row_id
 *              | 'clock' ( event | ingestion )
 *              | 'display' ( original | utc )
 *              | 'clear'
 *
 *   Example: asset = FILE-01 and folder = Archive | count distinct event_id
 */
import type { Case, ChangeRecord, Clock, ClockDisplay, ReceivedRecord } from './types.ts';
import { changeKey, coverage, distinctChanges } from './changes.ts';
import { ambiguousIdentities, clockValue, formatClock, inWindow, missingTimestamps, sortByClock, toUtc } from './time.ts';

export type FilterField =
  | 'source'
  | 'asset'
  | 'folder'
  | 'action'
  | 'category'
  | 'actor'
  | 'result'
  | 'changeRef'
  | 'eventId'
  | 'alertId'
  | 'rowId'
  | 'status';

export const FILTER_FIELDS: readonly FilterField[] = [
  'source',
  'asset',
  'folder',
  'action',
  'category',
  'actor',
  'result',
  'changeRef',
  'eventId',
  'alertId',
  'rowId',
  'status',
];

/** Textual field names ↔ record fields. */
const TEXT_FIELD: Readonly<Record<string, FilterField>> = {
  source: 'source',
  asset: 'asset',
  folder: 'folder',
  action: 'action',
  category: 'category',
  actor: 'actor',
  result: 'result',
  change_ref: 'changeRef',
  event_id: 'eventId',
  alert_id: 'alertId',
  row_id: 'rowId',
  status: 'status',
};
const FIELD_TEXT: Readonly<Record<FilterField, string>> = {
  source: 'source',
  asset: 'asset',
  folder: 'folder',
  action: 'action',
  category: 'category',
  actor: 'actor',
  result: 'result',
  changeRef: 'change_ref',
  eventId: 'event_id',
  alertId: 'alert_id',
  rowId: 'row_id',
  status: 'status',
};

/** Record status as seen through the register: coverage of its change, or `conflict` when copies disagree. */
export type RecordStatus = 'covered' | 'uncovered' | 'register-unavailable' | 'conflict';

export type SortField = FilterField | 'time';
export type CountField = FilterField | 'change';

export interface TimeWindowFilter {
  from: string;
  to: string;
  clock: Clock;
}

export interface FilterTerm {
  values: readonly string[];
  negate: boolean;
}

export interface QueryState {
  /** OR within a field, AND across fields. */
  filters: Partial<Record<FilterField, FilterTerm>>;
  timeWindow?: TimeWindowFilter;
  /** Active clock for `time` sorting and for the time facet. */
  clock: Clock;
  display: ClockDisplay;
  sort?: { field: SortField; clock: Clock; direction: 'asc' | 'desc' };
  group?: FilterField;
  countDistinct?: CountField;
  compare?: readonly [string, string];
}

export type QueryOp =
  | { type: 'filter'; field: FilterField; values: readonly string[]; negate?: boolean }
  | { type: 'removeFilter'; field: FilterField }
  | { type: 'timeWindow'; from: string; to: string; clock: Clock }
  | { type: 'removeTimeWindow' }
  | { type: 'clock'; clock: Clock }
  | { type: 'display'; display: ClockDisplay }
  | { type: 'group'; by: FilterField }
  | { type: 'countDistinct'; field: CountField }
  | { type: 'sort'; field: SortField; clock?: Clock; direction?: 'asc' | 'desc' }
  | { type: 'compare'; rowIds: readonly [string, string] }
  | { type: 'clear' };

export function initialQueryState(): QueryState {
  return { filters: {}, clock: 'event', display: 'original' };
}

export function applyOp(state: QueryState, op: QueryOp): QueryState {
  switch (op.type) {
    case 'filter': {
      const filters = { ...state.filters, [op.field]: { values: [...op.values], negate: op.negate ?? false } };
      return { ...state, filters };
    }
    case 'removeFilter': {
      const filters = { ...state.filters };
      delete filters[op.field];
      return { ...state, filters };
    }
    case 'timeWindow':
      return { ...state, timeWindow: { from: op.from, to: op.to, clock: op.clock } };
    case 'removeTimeWindow': {
      const { timeWindow: _tw, ...rest } = state;
      return rest;
    }
    case 'clock':
      return { ...state, clock: op.clock };
    case 'display':
      return { ...state, display: op.display };
    case 'group':
      return { ...state, group: op.by };
    case 'countDistinct':
      return { ...state, countDistinct: op.field };
    case 'sort':
      return { ...state, sort: { field: op.field, clock: op.clock ?? state.clock, direction: op.direction ?? 'asc' } };
    case 'compare':
      return { ...state, compare: [op.rowIds[0], op.rowIds[1]] };
    case 'clear':
      /* Clears filters and operations; the chosen clock and display survive. */
      return { filters: {}, clock: state.clock, display: state.display };
    default:
      return state;
  }
}

export function applyOps(state: QueryState, ops: readonly QueryOp[]): QueryState {
  return ops.reduce(applyOp, state);
}

/** What `runQuery` needs; a `Case` satisfies it. */
export interface QueryDataset {
  records: readonly ReceivedRecord[];
  changeRegister: readonly ChangeRecord[] | null;
}

export interface FilterChip {
  /** `FilterField` or `timeWindow`. */
  id: string;
  label: string;
}

export interface QueryGroup {
  key: string;
  rowIds: readonly string[];
  distinctChanges: number;
}

export interface FieldComparison {
  field: string;
  a: string;
  b: string;
  same: boolean;
}

export interface RecordComparison {
  rowIds: readonly [string, string];
  fields: readonly FieldComparison[];
  /** Which row is earlier on each clock; `null` when a timestamp is missing. */
  earlierByEvent: string | null;
  earlierByIngestion: string | null;
}

export interface QueryResult {
  rows: readonly ReceivedRecord[];
  excluded: readonly ReceivedRecord[];
  clock: Clock;
  display: ClockDisplay;
  filters: readonly FilterChip[];
  groups?: readonly QueryGroup[];
  distinctCount?: { field: CountField; count: number; values: readonly string[] };
  comparison?: RecordComparison;
  flags: { missingTimestamps: readonly string[]; ambiguousIdentities: readonly string[] };
}

function statusMap(dataset: QueryDataset): Map<string, RecordStatus> {
  const map = new Map<string, RecordStatus>();
  for (const ch of distinctChanges(dataset.records)) {
    const status: RecordStatus = ch.conflict ? 'conflict' : coverage(ch, dataset.changeRegister);
    for (const rowId of ch.copies) map.set(rowId, status);
  }
  return map;
}

/** Value of a filterable field for one record, as a string (`''` when absent). */
export function recordField(r: ReceivedRecord, field: FilterField, statuses?: Map<string, RecordStatus>): string {
  switch (field) {
    case 'actor':
      return r.actor?.displayName ?? '';
    case 'changeRef':
      return r.changeRef ?? '';
    case 'status':
      return statuses?.get(r.rowId) ?? '';
    default:
      return r[field];
  }
}

function eq(a: string, b: string): boolean {
  return a.localeCompare(b, 'en', { sensitivity: 'accent' }) === 0;
}

function matchesTerm(value: string, term: FilterTerm): boolean {
  const hit = term.values.some((v) => eq(v, value));
  return term.negate ? !hit : hit;
}

function chipFor(field: FilterField, term: FilterTerm): FilterChip {
  return { id: field, label: `${FIELD_TEXT[field]} ${term.negate ? '!=' : '='} ${term.values.join(', ')}` };
}

export function compareRecords(a: ReceivedRecord, b: ReceivedRecord, display: ClockDisplay = 'original'): RecordComparison {
  const pairs: Array<[string, string, string]> = [
    ['row_id', a.rowId, b.rowId],
    ['alert_id', a.alertId, b.alertId],
    ['source', a.source, b.source],
    ['event_id', a.eventId, b.eventId],
    ['asset', a.asset, b.asset],
    ['folder', a.folder, b.folder],
    ['action', a.action, b.action],
    ['event_time', formatClock(a.eventTime, { clock: display }), formatClock(b.eventTime, { clock: display })],
    ['event_time (UTC)', formatClock(a.eventTime, { clock: 'utc' }), formatClock(b.eventTime, { clock: 'utc' })],
    ['ingested_utc', a.ingestedUtc, b.ingestedUtc],
    ['change_ref', a.changeRef ?? '', b.changeRef ?? ''],
    ['result', a.result, b.result],
    ['actor', a.actor?.displayName ?? '', b.actor?.displayName ?? ''],
    ['payload_hash', a.payloadHash ?? '', b.payloadHash ?? ''],
  ];
  const earlier = (clock: Clock): string | null => {
    const ea = toUtc(clockValue(a, clock));
    const eb = toUtc(clockValue(b, clock));
    if (ea === null || eb === null) return null;
    if (ea === eb) return 'same';
    return ea < eb ? a.rowId : b.rowId;
  };
  return {
    rowIds: [a.rowId, b.rowId],
    fields: pairs.map(([field, x, y]) => ({ field, a: x, b: y, same: x === y })),
    earlierByEvent: earlier('event'),
    earlierByIngestion: earlier('ingestion'),
  };
}

export function runQuery(dataset: QueryDataset, state: QueryState): QueryResult {
  const statuses = statusMap(dataset);
  const chips: FilterChip[] = [];
  const activeFilters = (Object.entries(state.filters) as Array<[FilterField, FilterTerm | undefined]>).filter(
    (entry): entry is [FilterField, FilterTerm] => entry[1] !== undefined && entry[1].values.length > 0,
  );
  for (const [field, term] of activeFilters) chips.push(chipFor(field, term));
  if (state.timeWindow) {
    chips.push({
      id: 'timeWindow',
      label: `${state.timeWindow.clock === 'event' ? 'event_time' : 'ingested_utc'} between ${state.timeWindow.from} and ${state.timeWindow.to}`,
    });
  }

  const keep = (r: ReceivedRecord): boolean => {
    for (const [field, term] of activeFilters) {
      if (!matchesTerm(recordField(r, field, statuses), term)) return false;
    }
    if (state.timeWindow) {
      if (!inWindow(clockValue(r, state.timeWindow.clock), state.timeWindow.from, state.timeWindow.to)) return false;
    }
    return true;
  };

  let rows: ReceivedRecord[] = [];
  const excluded: ReceivedRecord[] = [];
  for (const r of dataset.records) (keep(r) ? rows : excluded).push(r);

  if (state.sort) {
    const { field, clock, direction } = state.sort;
    if (field === 'time') {
      rows = sortByClock(rows, clock);
    } else {
      rows = rows
        .map((r, index) => ({ r, index, v: recordField(r, field, statuses) }))
        .sort((x, y) => x.v.localeCompare(y.v, 'en', { numeric: true }) || x.index - y.index)
        .map((x) => x.r);
    }
    if (direction === 'desc') rows.reverse();
  }

  const result: QueryResult = {
    rows,
    excluded,
    clock: state.clock,
    display: state.display,
    filters: chips,
    flags: { missingTimestamps: missingTimestamps(rows, state.clock), ambiguousIdentities: ambiguousIdentities(rows) },
  };

  if (state.group) {
    const groups = new Map<string, ReceivedRecord[]>();
    for (const r of rows) {
      const k = recordField(r, state.group, statuses);
      const list = groups.get(k);
      if (list) list.push(r);
      else groups.set(k, [r]);
    }
    result.groups = [...groups.entries()].map(([key, list]) => ({
      key,
      rowIds: list.map((r) => r.rowId),
      distinctChanges: new Set(list.map(changeKey)).size,
    }));
  }

  if (state.countDistinct) {
    const field = state.countDistinct;
    const values = new Set(rows.map((r) => (field === 'change' ? changeKey(r) : recordField(r, field, statuses))));
    result.distinctCount = { field, count: values.size, values: [...values] };
  }

  if (state.compare) {
    const [ia, ib] = state.compare;
    const a = dataset.records.find((r) => r.rowId === ia);
    const b = dataset.records.find((r) => r.rowId === ib);
    if (a && b) result.comparison = compareRecords(a, b, state.display);
  }

  return result;
}

export interface QuerySummary {
  rowsRemaining: number;
  excluded: number;
  clock: Clock;
  display: ClockDisplay;
  /** Chip labels of the active constraints. */
  filters: readonly string[];
  /** When nothing remains: how many rows each single constraint hides on its own. */
  relaxable: readonly { id: string; label: string; rowsIfRemoved: number }[];
}

/** A visible summary: how many rows remain, how many were excluded, which clock is in use. */
export function summarize(result: QueryResult, dataset?: QueryDataset, state?: QueryState): QuerySummary {
  const relaxable: { id: string; label: string; rowsIfRemoved: number }[] = [];
  if (result.rows.length === 0 && dataset && state) {
    for (const chip of result.filters) {
      const relaxed =
        chip.id === 'timeWindow'
          ? applyOp(state, { type: 'removeTimeWindow' })
          : applyOp(state, { type: 'removeFilter', field: chip.id as FilterField });
      relaxable.push({ id: chip.id, label: chip.label, rowsIfRemoved: runQuery(dataset, relaxed).rows.length });
    }
  }
  return {
    rowsRemaining: result.rows.length,
    excluded: result.excluded.length,
    clock: result.clock,
    display: result.display,
    filters: result.filters.map((f) => f.label),
    relaxable,
  };
}

/* ------------------------------------------------------------------------------------------------ */
/* Facets of the open case (brief: record source, event vs ingestion time, asset, category, status, time window). */

export type FacetId = 'source' | 'clock' | 'asset' | 'category' | 'status' | 'timeWindow';

export interface FacetDefinition {
  id: FacetId;
  label: string;
  kind: 'values' | 'clock' | 'range';
  /** Which filter field carries the selection (values facets). */
  field?: FilterField;
}

export const SOC_CASE_FACETS: readonly FacetDefinition[] = [
  { id: 'source', label: 'Record source', kind: 'values', field: 'source' },
  { id: 'clock', label: 'Event time vs ingestion time', kind: 'clock' },
  { id: 'asset', label: 'Asset', kind: 'values', field: 'asset' },
  { id: 'category', label: 'Event category', kind: 'values', field: 'category' },
  { id: 'status', label: 'Status (coverage)', kind: 'values', field: 'status' },
  { id: 'timeWindow', label: 'Time window', kind: 'range' },
];

export interface FacetValue {
  value: string;
  count: number;
}

/** Distinct values of a facet with their counts over the supplied rows (default: whole dataset). */
export function facetValues(dataset: QueryDataset, facet: FacetId, rows?: readonly ReceivedRecord[]): FacetValue[] {
  if (facet === 'clock') {
    return [
      { value: 'event', count: dataset.records.length },
      { value: 'ingestion', count: dataset.records.length },
    ];
  }
  if (facet === 'timeWindow') return [];
  const def = SOC_CASE_FACETS.find((f) => f.id === facet);
  const field = def?.field;
  if (!field) return [];
  const statuses = statusMap(dataset);
  const counts = new Map<string, number>();
  for (const r of rows ?? dataset.records) {
    const v = recordField(r, field, statuses);
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return [...counts.entries()].map(([value, count]) => ({ value, count }));
}

/* ------------------------------------------------------------------------------------------------ */
/* Textual syntax */

export const QUERY_SYNTAX_HELP: readonly string[] = [
  'field = value            keep rows whose field equals value (case-insensitive)',
  'field != value           exclude rows whose field equals value',
  'field in (a, b)          keep rows whose field is one of the listed values',
  'event_time between A and B      keep rows whose event time is inside [A, B] (ISO timestamps)',
  'ingested_utc between A and B    same on the ingestion clock; `time` uses the active clock',
  'and                      combine clauses (all must hold)',
  '| count distinct field   count distinct values; `count distinct change` counts (source, event_id) pairs',
  '| group by field         group the remaining rows',
  '| sort by field [desc]   sort rows; `sort by event_time` or `sort by ingested_utc` picks a clock',
  '| compare R2 R3          compare two rows field by field',
  '| clock ingestion        switch the active clock (event | ingestion)',
  '| display utc            show timestamps in UTC (original | utc)',
  '| clear                  remove every filter and operation',
  'Fields: source, asset, folder, action, category, actor, result, change_ref, event_id, alert_id, row_id, status',
];

export type ParseResult = { ok: true; ops: QueryOp[] } | { ok: false; error: string };

function tokenize(text: string): string[] {
  const tokens: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\|)|(\()|(\))|(,)|(!=)|(=)|([^\s|(),=]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const t = m[1] ?? m[2] ?? m[0];
    tokens.push(t);
  }
  return tokens;
}

const TIME_FIELDS: Readonly<Record<string, Clock | 'active'>> = { event_time: 'event', ingested_utc: 'ingestion', time: 'active' };

/** Parse the documented syntax into operations. Never throws. */
export function parseQuery(text: string): ParseResult {
  const tokens = tokenize(text);
  const ops: QueryOp[] = [];
  let i = 0;
  const peek = (): string | undefined => tokens[i];
  const next = (): string | undefined => tokens[i++];
  const lower = (t: string | undefined): string => (t ?? '').toLowerCase();
  let activeClock: Clock = 'event';

  const fail = (error: string): ParseResult => ({ ok: false, error });

  // where part
  if (tokens.length > 0 && peek() !== '|') {
    for (;;) {
      const fieldTok = lower(next());
      if (!fieldTok) return fail('Expected a field name.');
      const timeClock = TIME_FIELDS[fieldTok];
      if (timeClock !== undefined) {
        if (lower(next()) !== 'between') return fail(`Expected "between" after ${fieldTok}.`);
        const from = next();
        if (lower(next()) !== 'and') return fail('Expected "and" between the two timestamps.');
        const to = next();
        if (!from || !to) return fail('A time window needs two timestamps.');
        ops.push({ type: 'timeWindow', from, to, clock: timeClock === 'active' ? activeClock : timeClock });
      } else {
        const field = TEXT_FIELD[fieldTok];
        if (!field) return fail(`Unknown field "${fieldTok}".`);
        const opTok = lower(next());
        if (opTok === '=' || opTok === '!=') {
          const value = next();
          if (value === undefined || value === '|' || value === 'and') return fail(`Expected a value after ${fieldTok} ${opTok}.`);
          ops.push({ type: 'filter', field, values: [value], negate: opTok === '!=' });
        } else if (opTok === 'in') {
          if (next() !== '(') return fail('Expected "(" after "in".');
          const values: string[] = [];
          for (;;) {
            const v = next();
            if (v === undefined) return fail('Unclosed list after "in".');
            if (v === ')') break;
            if (v === ',') continue;
            values.push(v);
          }
          if (values.length === 0) return fail('Empty list after "in".');
          ops.push({ type: 'filter', field, values });
        } else {
          return fail(`Expected =, != or in after ${fieldTok}.`);
        }
      }
      const sep = peek();
      if (sep === undefined || sep === '|') break;
      if (lower(sep) !== 'and') return fail(`Unexpected "${sep}"; use "and" between clauses or "|" before an operation.`);
      next();
    }
  }

  // pipe operations
  while (peek() !== undefined) {
    if (next() !== '|') return fail('Expected "|" before an operation.');
    const op = lower(next());
    switch (op) {
      case 'count': {
        if (lower(next()) !== 'distinct') return fail('Expected "count distinct <field>".');
        const f = lower(next());
        if (f === 'change') ops.push({ type: 'countDistinct', field: 'change' });
        else {
          const field = TEXT_FIELD[f];
          if (!field) return fail(`Unknown field "${f}" after "count distinct".`);
          ops.push({ type: 'countDistinct', field });
        }
        break;
      }
      case 'group': {
        if (lower(next()) !== 'by') return fail('Expected "group by <field>".');
        const f = lower(next());
        const field = TEXT_FIELD[f];
        if (!field) return fail(`Unknown field "${f}" after "group by".`);
        ops.push({ type: 'group', by: field });
        break;
      }
      case 'sort': {
        if (lower(next()) !== 'by') return fail('Expected "sort by <field>".');
        const f = lower(next());
        let direction: 'asc' | 'desc' = 'asc';
        if (lower(peek()) === 'asc' || lower(peek()) === 'desc') direction = lower(next()) as 'asc' | 'desc';
        const timeClock = TIME_FIELDS[f];
        if (timeClock !== undefined) {
          ops.push({ type: 'sort', field: 'time', clock: timeClock === 'active' ? activeClock : timeClock, direction });
        } else {
          const field = TEXT_FIELD[f];
          if (!field) return fail(`Unknown field "${f}" after "sort by".`);
          ops.push({ type: 'sort', field, direction });
        }
        break;
      }
      case 'compare': {
        const a = next();
        const b = next();
        if (!a || !b || a === '|' || b === '|') return fail('Expected "compare <row_id> <row_id>".');
        ops.push({ type: 'compare', rowIds: [a, b] });
        break;
      }
      case 'clock': {
        const c = lower(next());
        if (c !== 'event' && c !== 'ingestion') return fail('Expected "clock event" or "clock ingestion".');
        activeClock = c;
        ops.push({ type: 'clock', clock: c });
        break;
      }
      case 'display': {
        const d = lower(next());
        if (d !== 'original' && d !== 'utc') return fail('Expected "display original" or "display utc".');
        ops.push({ type: 'display', display: d });
        break;
      }
      case 'clear':
        ops.push({ type: 'clear' });
        break;
      default:
        return fail(`Unknown operation "${op}".`);
    }
  }
  return { ok: true, ops };
}

/** Parse and run a textual query against a case, starting from a given state (default: initial). */
export function runTextQuery(
  dataset: QueryDataset,
  text: string,
  base: QueryState = initialQueryState(),
): { ok: true; state: QueryState; result: QueryResult } | { ok: false; error: string } {
  const parsed = parseQuery(text);
  if (!parsed.ok) return parsed;
  const state = applyOps(base, parsed.ops);
  return { ok: true, state, result: runQuery(dataset, state) };
}

/** Case is a valid dataset; exported for callers that want the type relationship explicit. */
export function datasetOf(c: Case): QueryDataset {
  return { records: c.records, changeRegister: c.changeRegister };
}
