import { describe, expect, it } from 'vitest';
import { SOC_01, SOC_FINAL_A } from './cases.ts';
import type { ReceivedRecord } from './types.ts';
import {
  ambiguousIdentities,
  compareClock,
  formatClock,
  identityFlag,
  inWindow,
  missingTimestamps,
  parseIso,
  sortByClock,
  toUtc,
} from './time.ts';

describe('toUtc', () => {
  it('normalises a +02:00 offset', () => {
    expect(toUtc('2025-06-15T11:00:00+02:00')).toBe('2025-06-15T09:00:00Z');
  });
  it('keeps Z timestamps', () => {
    expect(toUtc('2025-06-15T09:03:00Z')).toBe('2025-06-15T09:03:00Z');
  });
  it('handles negative offsets and day rollover', () => {
    expect(toUtc('2025-06-15T07:40:00-05:00')).toBe('2025-06-15T12:40:00Z');
    expect(toUtc('2025-06-15T23:30:00-02:00')).toBe('2025-06-16T01:30:00Z');
  });
  it('returns null for missing or malformed values', () => {
    expect(toUtc(null)).toBeNull();
    expect(toUtc('')).toBeNull();
    expect(toUtc('2025-06-15 09:00')).toBeNull();
    expect(toUtc('2025-06-15T09:00:00')).toBeNull(); // no offset: ambiguous, refused
  });
  it('exposes the written offset', () => {
    expect(parseIso('2025-06-15T11:00:00+02:00')?.offsetText).toBe('+02:00');
    expect(parseIso('2025-06-15T11:00:00+02:00')?.offsetMinutes).toBe(120);
  });
});

describe('formatClock', () => {
  it('preserves the original string and converts on demand', () => {
    expect(formatClock('2025-06-15T11:00:00+02:00', { clock: 'original' })).toBe('2025-06-15T11:00:00+02:00');
    expect(formatClock('2025-06-15T11:00:00+02:00', { clock: 'utc' })).toBe('2025-06-15T09:00:00Z');
    expect(formatClock(null, { clock: 'utc' })).toBe('(missing timestamp)');
  });
});

describe('sortByClock', () => {
  it('E41 precedes E42 on the event clock while R2 follows R3 on the ingestion clock', () => {
    const byEvent = sortByClock(SOC_01.records, 'event').map((r) => r.rowId);
    expect(byEvent).toEqual(['R1', 'R2', 'R3']);
    const byIngestion = sortByClock(SOC_01.records, 'ingestion').map((r) => r.rowId);
    expect(byIngestion).toEqual(['R1', 'R3', 'R2']);
    const r2 = SOC_01.records[1]!;
    const r3 = SOC_01.records[2]!;
    expect(compareClock(r2, r3, 'event')).toBeLessThan(0);
    expect(compareClock(r2, r3, 'ingestion')).toBeGreaterThan(0);
  });
  it('orders across offsets in the mission case', () => {
    expect(sortByClock(SOC_FINAL_A.records, 'event').map((r) => r.rowId)).toEqual(['F1', 'F3', 'F2', 'F4']);
    expect(sortByClock(SOC_FINAL_A.records, 'ingestion').map((r) => r.rowId)).toEqual(['F1', 'F3', 'F2', 'F4']);
  });
  it('does not mutate and puts missing timestamps last', () => {
    const missing: ReceivedRecord = { ...SOC_01.records[0]!, rowId: 'RX', eventTime: null };
    const input = [missing, ...SOC_01.records];
    const sorted = sortByClock(input, 'event');
    expect(sorted.map((r) => r.rowId)).toEqual(['R1', 'R2', 'R3', 'RX']);
    expect(input[0]!.rowId).toBe('RX');
    expect(missingTimestamps(input)).toEqual(['RX']);
    expect(missingTimestamps(SOC_01.records)).toEqual([]);
  });
});

describe('identities and windows', () => {
  it('flags a display name without a user id as ambiguous', () => {
    expect(identityFlag(undefined)).toBe('none');
    expect(identityFlag({ displayName: 'Exports Operator' })).toBe('ambiguous');
    expect(identityFlag({ displayName: 'Exports Operator', userId: 'u-1042' })).toBe('resolved');
    expect(ambiguousIdentities(SOC_FINAL_A.records)).toEqual(['F2', 'F4']);
    expect(ambiguousIdentities(SOC_01.records)).toEqual([]);
  });
  it('inclusive window on UTC instants', () => {
    expect(inWindow('2025-06-15T11:00:00+02:00', '2025-06-15T08:55:00Z', '2025-06-15T09:15:00Z')).toBe(true);
    expect(inWindow('2025-06-15T09:15:00Z', '2025-06-15T08:55:00Z', '2025-06-15T09:15:00Z')).toBe(true);
    expect(inWindow('2025-06-15T09:16:00Z', '2025-06-15T08:55:00Z', '2025-06-15T09:15:00Z')).toBe(false);
    expect(inWindow(null, '2025-06-15T08:55:00Z', '2025-06-15T09:15:00Z')).toBe(false);
  });
});
