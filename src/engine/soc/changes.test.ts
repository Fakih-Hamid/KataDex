import { describe, expect, it } from 'vitest';
import { CASES, SOC_01, SOC_01_B, SOC_01_C, SOC_01_D, SOC_FINAL_A, appendRecord } from './cases.ts';
import { caseFacts, changeKey, coverage, coverageDetail, distinctChanges } from './changes.ts';
import type { Alert, ChangeRecord, ReceivedRecord } from './types.ts';

describe('distinctChanges', () => {
  it('counts 2 distinct changes for soc-01 and preserves the copies', () => {
    const changes = distinctChanges(SOC_01.records);
    expect(changes).toHaveLength(2);
    expect(changes.map((c) => c.key)).toEqual(['files:E41', 'files:E42']);
    expect(changes[0]!.copies).toEqual(['R1', 'R2']);
    expect(changes[1]!.copies).toEqual(['R3']);
    expect(changes[0]!.eventTimeUtc).toBe('2025-06-15T09:00:00Z');
    expect(changes[1]!.eventTimeUtc).toBe('2025-06-15T09:03:00Z');
    expect(changes[0]!.conflict).toBeUndefined();
  });
  it('orders by event time even when the dataset order differs (soc-01-b lists Archive first)', () => {
    const changes = distinctChanges(SOC_01_B.records);
    expect(changes.map((c) => c.key)).toEqual(['files:E41', 'files:E42']);
    expect(changes[0]!.copies).toEqual(['R2', 'R3']);
    expect(changes[1]!.copies).toEqual(['R1']);
  });
  it('flags conflicting payloads for the same key instead of merging them', () => {
    const changes = distinctChanges(SOC_01_D.records);
    expect(changes).toHaveLength(2);
    const e41 = changes.find((c) => c.key === 'files:E41')!;
    expect(e41.copies).toEqual(['R1', 'R2']);
    expect(e41.conflict?.fields).toEqual(['action', 'payloadHash']);
    expect(changes.find((c) => c.key === 'files:E42')!.conflict).toBeUndefined();
  });
  it('never collapses two records only because their times are close', () => {
    const changes = distinctChanges(SOC_FINAL_A.records);
    expect(changes.map((c) => c.key)).toEqual(['app:E77', 'app:E79', 'app:E78']);
    expect(changeKey(SOC_FINAL_A.records[1]!)).toBe('app:E78');
  });
});

describe('coverage', () => {
  it('CH-7 covers Reports and not Archive (same reference, different folder)', () => {
    const [e41, e42] = distinctChanges(SOC_01.records);
    expect(coverage(e41!, SOC_01.changeRegister)).toBe('covered');
    expect(coverageDetail(e41!, SOC_01.changeRegister).matchedApprovalId).toBe('C1');
    expect(coverage(e42!, SOC_01.changeRegister)).toBe('uncovered');
    expect(coverageDetail(e42!, SOC_01.changeRegister).mismatches).toEqual(['folder']);
  });
  it('returns register-unavailable when the register is missing', () => {
    for (const ch of distinctChanges(SOC_01_C.records)) expect(coverage(ch, SOC_01_C.changeRegister)).toBe('register-unavailable');
    expect(SOC_01_C.changeRegister).toBeNull();
  });
  it('an unrelated approval does not cover', () => {
    const unrelated: ChangeRecord[] = [
      {
        id: 'CX',
        kind: 'approval',
        changeRef: 'CH-99',
        asset: 'FILE-01',
        folder: 'Archive',
        action: 'read_access_added',
        windowStartUtc: '2025-06-15T09:00:00Z',
        windowEndUtc: '2025-06-15T09:10:00Z',
        text: 'CH-99 approved for Archive (different reference).',
      },
    ];
    const e42 = distinctChanges(SOC_01.records)[1]!;
    const detail = coverageDetail(e42, unrelated);
    expect(detail.status).toBe('uncovered');
    expect(detail.mismatches).toEqual(['change reference']);
  });
  it('a matching reference outside the time window is uncovered (soc-final-a E78)', () => {
    const e78 = distinctChanges(SOC_FINAL_A.records).find((c) => c.key === 'app:E78')!;
    const detail = coverageDetail(e78, SOC_FINAL_A.changeRegister);
    expect(detail.status).toBe('uncovered');
    expect(detail.matchedApprovalId).toBe('K1');
    expect(detail.mismatches).toEqual(['time window']);
  });
  it('CH-8 covers Archive in soc-01-b', () => {
    const facts = caseFacts(SOC_01_B);
    expect(facts.uncoveredKeys).toEqual([]);
    expect(facts.changes.map((c) => c.coverage.matchedApprovalId)).toEqual(['C1', 'C4']);
  });
});

describe('caseFacts and a late record', () => {
  it('derives counts and orders for soc-01', () => {
    const facts = caseFacts(SOC_01);
    expect(facts.alertCount).toBe(3);
    expect(facts.distinctChangeCount).toBe(2);
    expect(facts.eventOrder).toEqual(['files:E41', 'files:E42']);
    expect(facts.ingestionOrder).toEqual(['R1', 'R3', 'R2']);
    expect(facts.uncoveredKeys).toEqual(['files:E42']);
    expect(facts.conflictingKeys).toEqual([]);
  });
  it('a late third copy of E41 changes nothing; a late new event is re-evaluated', () => {
    const lateCopy: ReceivedRecord = { ...SOC_01.records[1]!, rowId: 'R4', alertId: 'A4', ingestedUtc: '2025-06-15T09:40:00Z' };
    const a4: Alert = { alertId: 'A4', title: 'Share permission changed: FILE-01 \\ Reports', severity: 'medium', rowIds: ['R4'], asset: 'FILE-01' };
    const withCopy = appendRecord(SOC_01, lateCopy, a4);
    expect(SOC_01.records).toHaveLength(3); // original untouched
    const f1 = caseFacts(withCopy);
    expect(f1.alertCount).toBe(4);
    expect(f1.distinctChangeCount).toBe(2);
    expect(f1.changes[0]!.copies).toEqual(['R1', 'R2', 'R4']);
    expect(f1.ingestionOrder).toEqual(['R1', 'R3', 'R2', 'R4']);

    const lateEvent: ReceivedRecord = {
      ...SOC_01.records[2]!,
      rowId: 'R5',
      alertId: 'A5',
      eventId: 'E43',
      folder: 'Documents',
      eventTime: '2025-06-15T10:30:00+02:00',
      ingestedUtc: '2025-06-15T09:45:00Z',
      changeRef: null,
      payloadHash: 'p-e43',
    };
    const f2 = caseFacts(appendRecord(withCopy, lateEvent));
    expect(f2.distinctChangeCount).toBe(3);
    // 08:30Z: the late record describes the earliest event.
    expect(f2.eventOrder).toEqual(['files:E43', 'files:E41', 'files:E42']);
    expect(f2.uncoveredKeys).toEqual(['files:E43', 'files:E42']);
    expect(f2.changes[0]!.coverage.mismatches).toEqual(['record carries no change reference']);
  });
  it('every case has consistent alert/row links', () => {
    for (const c of CASES) {
      const rowIds = new Set(c.records.map((r) => r.rowId));
      expect(rowIds.size).toBe(c.records.length);
      for (const a of c.alerts) for (const id of a.rowIds) expect(rowIds.has(id)).toBe(true);
      for (const r of c.records) expect(c.alerts.some((a) => a.alertId === r.alertId)).toBe(true);
    }
  });
});

describe('conflicts and cross-links', () => {
  it('a conflicting change is never reported as covered', async () => {
    const { coverageDetail: detail } = await import('./changes.ts');
    const e41 = distinctChanges(SOC_01_D.records).find((c) => c.key === 'files:E41')!;
    const d = detail(e41, SOC_01_D.changeRegister);
    expect(d.status).toBe('uncovered');
    expect(d.mismatches).toEqual(['copies disagree on action, payloadHash']);
  });
  it('selecting an event highlights its copies and alerts; an alert resolves to its rows', async () => {
    const { alertsOfEvent, recordsOfAlert } = await import('./cases.ts');
    expect(alertsOfEvent(SOC_01, 'files', 'E41').map((a) => a.alertId)).toEqual(['A1', 'A2']);
    expect(recordsOfAlert(SOC_01, 'A3').map((r) => r.rowId)).toEqual(['R3']);
    expect(SOC_01.assetLinks).toEqual([{ assetId: 'FILE-01', infraDate: '2025-06-15' }]);
    expect(SOC_FINAL_A.assetLinks).toEqual([{ assetId: 'APP-02', infraDate: '2025-06-15' }]);
  });
});
