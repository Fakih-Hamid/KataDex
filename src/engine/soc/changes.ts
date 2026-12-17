/**
 * Distinct changes and approval coverage.
 * Source contract: (source, event_id) identifies a unique change. Copies with the same key are grouped,
 * but every copy is kept (`copies`) and disagreeing copies are flagged, never merged.
 */
import type { Case, ChangeRecord, CoverageDetail, CoverageStatus, DistinctChange, ReceivedRecord } from './types.ts';
import { inWindow, sortByClock, toEpochMs, toUtc } from './time.ts';

export function changeKey(record: Pick<ReceivedRecord, 'source' | 'eventId'>): string {
  return `${record.source}:${record.eventId}`;
}

/** Fields that must agree between copies of one change. */
const COMPARED_FIELDS = ['asset', 'folder', 'action', 'changeRef', 'eventTimeUtc', 'payloadHash'] as const;

function fieldValue(r: ReceivedRecord, field: (typeof COMPARED_FIELDS)[number]): string | null {
  switch (field) {
    case 'eventTimeUtc':
      return toUtc(r.eventTime);
    case 'payloadHash':
      return r.payloadHash ?? null;
    default:
      return r[field];
  }
}

/**
 * Group received copies by (source, event_id). Output is ordered by event time (UTC), missing times last,
 * ties by first appearance. Values come from the first copy; disagreements are listed in `conflict.fields`.
 */
export function distinctChanges(records: readonly ReceivedRecord[]): DistinctChange[] {
  const groups = new Map<string, ReceivedRecord[]>();
  for (const r of records) {
    const key = changeKey(r);
    const list = groups.get(key);
    if (list) list.push(r);
    else groups.set(key, [r]);
  }
  const changes: DistinctChange[] = [];
  for (const [key, copies] of groups) {
    const first = copies[0]!;
    const conflictFields = COMPARED_FIELDS.filter((f) => copies.some((c) => fieldValue(c, f) !== fieldValue(first, f)));
    const timed = copies.map((c) => toUtc(c.eventTime)).find((t): t is string => t !== null) ?? null;
    const change: DistinctChange = {
      key,
      source: first.source,
      eventId: first.eventId,
      eventTimeUtc: timed,
      copies: copies.map((c) => c.rowId),
      asset: first.asset,
      folder: first.folder,
      action: first.action,
      changeRef: first.changeRef,
    };
    changes.push(conflictFields.length > 0 ? { ...change, conflict: { fields: conflictFields } } : change);
  }
  return changes
    .map((c, index) => ({ c, index, epoch: toEpochMs(c.eventTimeUtc) }))
    .sort((a, b) => {
      if (a.epoch === null && b.epoch === null) return a.index - b.index;
      if (a.epoch === null) return 1;
      if (b.epoch === null) return -1;
      return a.epoch - b.epoch || a.index - b.index;
    })
    .map((x) => x.c);
}

/** Coverage with the reasons: which approval was considered and which playbook fields did not match. */
export function coverageDetail(change: DistinctChange, register: readonly ChangeRecord[] | null): CoverageDetail {
  if (register === null) return { status: 'register-unavailable', mismatches: ['register unavailable'] };
  const approvals = register.filter((c) => c.kind === 'approval');
  if (change.conflict) return { status: 'uncovered', mismatches: [`copies disagree on ${change.conflict.fields.join(', ')}`] };
  if (change.changeRef === null) return { status: 'uncovered', mismatches: ['record carries no change reference'] };
  let best: { id: string; mismatches: string[] } | null = null;
  for (const a of approvals) {
    const mismatches: string[] = [];
    if (a.changeRef !== change.changeRef) mismatches.push('change reference');
    if (a.asset !== change.asset) mismatches.push('asset');
    if (a.folder !== change.folder) mismatches.push('folder');
    if (a.action !== change.action) mismatches.push('action');
    const windowOk =
      a.windowStartUtc !== undefined &&
      a.windowEndUtc !== undefined &&
      change.eventTimeUtc !== null &&
      inWindow(change.eventTimeUtc, a.windowStartUtc, a.windowEndUtc);
    if (!windowOk) mismatches.push('time window');
    if (mismatches.length === 0) return { status: 'covered', matchedApprovalId: a.id, mismatches: [] };
    if (best === null || mismatches.length < best.mismatches.length) best = { id: a.id, mismatches };
  }
  if (best === null) return { status: 'uncovered', mismatches: ['no approval in register'] };
  return { status: 'uncovered', matchedApprovalId: best.id, mismatches: best.mismatches };
}

/**
 * Playbook rule: a matching change reference must also match asset, folder, action and time window.
 * A change whose copies disagree cannot be matched and is reported `uncovered` (its conflict is flagged separately).
 */
export function coverage(change: DistinctChange, register: readonly ChangeRecord[] | null): CoverageStatus {
  return coverageDetail(change, register).status;
}

export interface ChangeWithCoverage extends DistinctChange {
  coverage: CoverageDetail;
}

/** Derived, learner-visible facts of a case. Recomputed when a late record is appended. */
export interface CaseFacts {
  alertCount: number;
  recordCount: number;
  distinctChangeCount: number;
  changes: readonly ChangeWithCoverage[];
  /** Change keys ordered on the event clock. */
  eventOrder: readonly string[];
  /** Row ids ordered on the ingestion clock. */
  ingestionOrder: readonly string[];
  conflictingKeys: readonly string[];
  uncoveredKeys: readonly string[];
  registerAvailable: boolean;
}

export function caseFacts(c: Case): CaseFacts {
  const changes = distinctChanges(c.records).map((ch) => ({ ...ch, coverage: coverageDetail(ch, c.changeRegister) }));
  return {
    alertCount: c.alerts.length,
    recordCount: c.records.length,
    distinctChangeCount: changes.length,
    changes,
    eventOrder: changes.map((ch) => ch.key),
    ingestionOrder: sortByClock(c.records, 'ingestion').map((r) => r.rowId),
    conflictingKeys: changes.filter((ch) => ch.conflict).map((ch) => ch.key),
    uncoveredKeys: changes.filter((ch) => ch.coverage.status !== 'covered').map((ch) => ch.key),
    registerAvailable: c.changeRegister !== null,
  };
}
