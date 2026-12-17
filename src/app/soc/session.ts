/**
 * In-memory session of one SOC case: filters, selection, pinned evidence, notebook forms and grades.
 * Nothing here is persisted (brief: case notes, filters, evidence selections and typed queries stay in session memory).
 */
import {
  appendRecord,
  changeKey,
  getCase,
  initialQueryState,
  type Activity,
  type Alert,
  type Case,
  type Clock,
  type Confidence,
  type Decision,
  type ImpactCode,
  type NextAction,
  type QueryState,
  type ReceivedRecord,
  type ResponsePriority,
  type SocGradeResult,
} from '@/engine/soc';

export type EvidenceView = 'table' | 'timeline';
export type NarrowTab = 'queue' | 'evidence' | 'notebook';

export interface DiscoverForm {
  hostId: string;
  explanationChoice: string;
}

export interface InvestigateForm {
  /** Kept as text so an empty field is possible. */
  count: string;
  orderedKeys: readonly string[];
  stateIngestion: boolean;
  ingestionOrder: readonly string[];
  flagged: readonly string[];
}

export interface DecideForm {
  decision: Decision;
  /** '' = whole case. */
  folder: string;
  support: string;
  limitation: string;
}

export interface HandoverForm {
  facts: readonly [string, string, string];
  confidence: Confidence;
  contrary: string;
  impact: ImpactCode;
  missing: string;
  nextAction: NextAction;
  priority: ResponsePriority;
  businessImpact: string;
}

export interface CaseSession {
  caseId: string;
  /** Set after a late record was appended; the facts are recomputed from it. */
  lateCase: Case | null;
  query: QueryState;
  queryText: string;
  queryError: string | null;
  windowFrom: string;
  windowTo: string;
  windowError: string | null;
  selectedAlertId: string | null;
  selectedRowId: string | null;
  compareWith: string | null;
  view: EvidenceView;
  timelineClock: Clock;
  narrowTab: NarrowTab;
  notebookOpen: boolean;
  activity: Activity;
  pinned: readonly string[];
  discover: DiscoverForm;
  investigate: InvestigateForm;
  decide: DecideForm;
  handover: HandoverForm;
  grades: Partial<Record<Activity, SocGradeResult>>;
  assisted: boolean;
  modelRevealed: boolean;
}

export const HOST_CANDIDATES: readonly string[] = ['HV-01', 'HV-02', 'NAS-01', 'VC-01', 'unknown'];

/** Change keys in order of first appearance in the dataset (not the answer order). */
export function keysInDatasetOrder(c: Case): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of c.records) {
    const k = changeKey(r);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

export function distinctFolders(c: Case): string[] {
  return [...new Set(c.records.map((r) => r.folder))];
}

export function registerIds(c: Case): string[] {
  return (c.changeRegister ?? []).map((e) => e.id);
}

export function emptyDecide(): DecideForm {
  return { decision: 'verify-with-owner', folder: '', support: '', limitation: '' };
}

export function createSession(caseId: string, activity: Activity = 'discover'): CaseSession {
  const c = getCase(caseId);
  const keys = c ? keysInDatasetOrder(c) : [];
  return {
    caseId,
    lateCase: null,
    query: initialQueryState(),
    queryText: '',
    queryError: null,
    windowFrom: '',
    windowTo: '',
    windowError: null,
    selectedAlertId: null,
    selectedRowId: null,
    compareWith: null,
    view: 'table',
    timelineClock: 'event',
    narrowTab: 'evidence',
    notebookOpen: true,
    activity,
    pinned: [],
    discover: { hostId: '', explanationChoice: '' },
    investigate: { count: '', orderedKeys: keys, stateIngestion: false, ingestionOrder: c ? c.records.map((r) => r.rowId) : [], flagged: [] },
    decide: emptyDecide(),
    handover: {
      facts: ['', '', ''],
      confidence: 'medium',
      contrary: '',
      impact: 'none-established',
      missing: '',
      nextAction: 'verify-with-owner',
      priority: 'routine',
      businessImpact: '',
    },
    grades: {},
    assisted: false,
    modelRevealed: false,
  };
}

/** The case as the learner currently sees it (original, or with the late record appended). */
export function liveCase(session: CaseSession): Case | undefined {
  return session.lateCase ?? getCase(session.caseId);
}

/**
 * Late record exercise for soc-01: a fourth received copy of E42 (Archive) ingested late, just before the
 * scenario clock. Same payload hash as R3, so the facts still show two distinct changes; E42 now has two copies.
 */
export const SOC01_LATE_RECORD: ReceivedRecord = {
  rowId: 'R4',
  alertId: 'A4',
  source: 'files',
  eventId: 'E42',
  asset: 'FILE-01',
  folder: 'Archive',
  action: 'read_access_added',
  eventTime: '2025-06-15T09:03:00Z',
  ingestedUtc: '2025-06-15T09:58:00Z',
  changeRef: 'CH-7',
  category: 'permission-change',
  result: 'success',
  payloadHash: 'p-e42',
};

export const SOC01_LATE_ALERT: Alert = {
  alertId: 'A4',
  title: 'Possible unauthorised access to FILE-01 \\ Archive (late copy)',
  severity: 'high',
  rowIds: ['R4'],
  asset: 'FILE-01',
};

export function hasLateRecord(caseId: string): boolean {
  return caseId === 'soc-01';
}

export function withLateRecord(session: CaseSession): CaseSession {
  const base = getCase(session.caseId);
  if (!base || !hasLateRecord(session.caseId) || session.lateCase) return session;
  const late = appendRecord(base, SOC01_LATE_RECORD, SOC01_LATE_ALERT);
  return {
    ...session,
    lateCase: late,
    investigate: { ...session.investigate, ingestionOrder: late.records.map((r) => r.rowId) },
  };
}

export function moveItem<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const next = [...list];
  const target = index + delta;
  if (index < 0 || index >= next.length || target < 0 || target >= next.length) return next;
  const a = next[index] as T;
  const b = next[target] as T;
  next[index] = b;
  next[target] = a;
  return next;
}

export function togglePinned(pinned: readonly string[], id: string): string[] {
  return pinned.includes(id) ? pinned.filter((p) => p !== id) : [...pinned, id];
}
