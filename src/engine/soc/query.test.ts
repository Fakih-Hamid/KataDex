import { describe, expect, it } from 'vitest';
import { SOC_01, SOC_01_D, SOC_FINAL_A } from './cases.ts';
import {
  SOC_CASE_FACETS,
  applyOps,
  compareRecords,
  facetValues,
  initialQueryState,
  parseQuery,
  runQuery,
  runTextQuery,
  summarize,
  type QueryOp,
} from './query.ts';

describe('visual and textual paths', () => {
  it('give identical results for the brief example', () => {
    const ops: QueryOp[] = [
      { type: 'filter', field: 'asset', values: ['FILE-01'] },
      { type: 'filter', field: 'folder', values: ['Archive'] },
      { type: 'countDistinct', field: 'eventId' },
    ];
    const visual = runQuery(SOC_01, applyOps(initialQueryState(), ops));
    const textual = runTextQuery(SOC_01, 'asset = FILE-01 and folder = Archive | count distinct event_id');
    expect(textual.ok).toBe(true);
    if (!textual.ok) return;
    expect(textual.result).toEqual(visual);
    expect(visual.rows.map((r) => r.rowId)).toEqual(['R3']);
    expect(visual.distinctCount).toEqual({ field: 'eventId', count: 1, values: ['E42'] });
  });
  it('count distinct change over the whole case is 2', () => {
    const t = runTextQuery(SOC_01, '| count distinct change');
    expect(t.ok && t.result.distinctCount?.count).toBe(2);
    const t2 = runTextQuery(SOC_01, 'asset = file-01 | count distinct change'); // case-insensitive
    expect(t2.ok && t2.result.rows).toHaveLength(3);
  });
  it('group by asset counts distinct changes per group', () => {
    const t = runTextQuery(SOC_01, '| group by folder');
    expect(t.ok && t.result.groups).toEqual([
      { key: 'Reports', rowIds: ['R1', 'R2'], distinctChanges: 1 },
      { key: 'Archive', rowIds: ['R3'], distinctChanges: 1 },
    ]);
  });
  it('sorts on both clocks', () => {
    const byEvent = runTextQuery(SOC_01, '| sort by event_time');
    expect(byEvent.ok && byEvent.result.rows.map((r) => r.rowId)).toEqual(['R1', 'R2', 'R3']);
    const byIngest = runTextQuery(SOC_01, '| sort by ingested_utc');
    expect(byIngest.ok && byIngest.result.rows.map((r) => r.rowId)).toEqual(['R1', 'R3', 'R2']);
    const desc = runTextQuery(SOC_01, '| clock ingestion | sort by time desc');
    expect(desc.ok && desc.result.rows.map((r) => r.rowId)).toEqual(['R2', 'R3', 'R1']);
    expect(desc.ok && desc.result.clock).toBe('ingestion');
    const visual = runQuery(SOC_01, applyOps(initialQueryState(), [{ type: 'clock', clock: 'ingestion' }, { type: 'sort', field: 'time', direction: 'desc' }]));
    expect(desc.ok && desc.result).toEqual(visual);
  });
  it('time window on either clock changes the conclusion', () => {
    const ev = runTextQuery(SOC_01, 'event_time between 2025-06-15T09:02:00Z and 2025-06-15T09:05:00Z | count distinct change');
    expect(ev.ok && ev.result.rows.map((r) => r.rowId)).toEqual(['R3']);
    const ing = runTextQuery(SOC_01, 'ingested_utc between 2025-06-15T09:02:00Z and 2025-06-15T09:05:00Z');
    expect(ing.ok && ing.result.rows.map((r) => r.rowId)).toEqual(['R3']);
    const wide = runTextQuery(SOC_01, 'event_time between 2025-06-15T08:00:00Z and 2025-06-15T10:00:00Z | count distinct change');
    expect(wide.ok && wide.result.distinctCount?.count).toBe(2);
    const visual = runQuery(SOC_01, applyOps(initialQueryState(), [{ type: 'timeWindow', from: '2025-06-15T09:02:00Z', to: '2025-06-15T09:05:00Z', clock: 'ingestion' }]));
    expect(ing.ok && ing.result).toEqual(visual);
  });
  it('supports !=, in (...) and quoted values', () => {
    const t = runTextQuery(SOC_01, 'folder != Reports');
    expect(t.ok && t.result.rows.map((r) => r.rowId)).toEqual(['R3']);
    const t2 = runTextQuery(SOC_01, 'row_id in (R1, R3)');
    expect(t2.ok && t2.result.rows.map((r) => r.rowId)).toEqual(['R1', 'R3']);
    const t3 = runTextQuery(SOC_FINAL_A, 'actor = "Exports Operator" | count distinct change');
    expect(t3.ok && t3.result.distinctCount?.count).toBe(3);
    expect(t3.ok && t3.result.flags.ambiguousIdentities).toEqual(['F2', 'F4']);
  });
  it('status facet reflects coverage and conflicts', () => {
    const t = runTextQuery(SOC_01, 'status = uncovered');
    expect(t.ok && t.result.rows.map((r) => r.rowId)).toEqual(['R3']);
    const d = runTextQuery(SOC_01_D, 'status = conflict');
    expect(d.ok && d.result.rows.map((r) => r.rowId)).toEqual(['R1', 'R2']);
  });
  it('compare shows which row is earlier on each clock', () => {
    const t = runTextQuery(SOC_01, '| compare R2 R3');
    expect(t.ok && t.result.comparison?.earlierByEvent).toBe('R2');
    expect(t.ok && t.result.comparison?.earlierByIngestion).toBe('R3');
    const cmp = compareRecords(SOC_01.records[1]!, SOC_01.records[2]!, 'utc');
    expect(cmp.fields.find((f) => f.field === 'event_time')).toEqual({ field: 'event_time', a: '2025-06-15T09:00:00Z', b: '2025-06-15T09:03:00Z', same: false });
  });
  it('clear removes filters and operations but keeps the clock', () => {
    const t = runTextQuery(SOC_01, 'folder = Archive | clock ingestion | count distinct change | clear');
    expect(t.ok && t.result.rows).toHaveLength(3);
    expect(t.ok && t.result.distinctCount).toBeUndefined();
    expect(t.ok && t.result.clock).toBe('ingestion');
    expect(t.ok && t.result.filters).toEqual([]);
  });
  it('rejects malformed queries without throwing', () => {
    expect(parseQuery('asset FILE-01').ok).toBe(false);
    expect(parseQuery('bogus = 1').ok).toBe(false);
    expect(parseQuery('| count rows').ok).toBe(false);
    expect(parseQuery('folder = Archive or folder = Reports').ok).toBe(false);
    expect(parseQuery('').ok).toBe(true);
  });
});

describe('summarize', () => {
  it('counts rows remaining and excluded and names the clock and filters', () => {
    const state = applyOps(initialQueryState(), [{ type: 'filter', field: 'folder', values: ['Archive'] }]);
    const result = runQuery(SOC_01, state);
    const s = summarize(result, SOC_01, state);
    expect(s).toMatchObject({ rowsRemaining: 1, excluded: 2, clock: 'event', display: 'original', filters: ['folder = Archive'], relaxable: [] });
  });
  it('says which filter to relax when nothing remains', () => {
    const state = applyOps(initialQueryState(), [
      { type: 'filter', field: 'folder', values: ['Archive'] },
      { type: 'filter', field: 'eventId', values: ['E41'] },
    ]);
    const result = runQuery(SOC_01, state);
    const s = summarize(result, SOC_01, state);
    expect(s.rowsRemaining).toBe(0);
    expect(s.excluded).toBe(3);
    expect(s.relaxable).toEqual([
      { id: 'folder', label: 'folder = Archive', rowsIfRemoved: 2 },
      { id: 'eventId', label: 'event_id = E41', rowsIfRemoved: 1 },
    ]);
  });
  it('removing a filter restores the rows', () => {
    const state = applyOps(initialQueryState(), [{ type: 'filter', field: 'folder', values: ['Archive'] }, { type: 'removeFilter', field: 'folder' }]);
    expect(runQuery(SOC_01, state).rows).toHaveLength(3);
  });
});

describe('facets', () => {
  it('lists the six facets of the open case', () => {
    expect(SOC_CASE_FACETS.map((f) => f.id)).toEqual(['source', 'clock', 'asset', 'category', 'status', 'timeWindow']);
  });
  it('counts values', () => {
    expect(facetValues(SOC_01, 'status')).toEqual([
      { value: 'covered', count: 2 },
      { value: 'uncovered', count: 1 },
    ]);
    expect(facetValues(SOC_01, 'source')).toEqual([{ value: 'files', count: 3 }]);
    expect(facetValues(SOC_FINAL_A, 'category')).toEqual([
      { value: 'permission-change', count: 3 },
      { value: 'sharing-change', count: 1 },
    ]);
  });
});
