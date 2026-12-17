/**
 * Case fixtures. All IDs, records, approvals and teams are invented for training.
 * The evaluator key is NOT here: see grade.ts → evaluatorKey(caseId).
 *
 * Infrastructure cross-link: guest FILE-01 lives on host HV-02 in the infrastructure inventory dated
 * 2025-06-15 (owned by the infra engine). The SOC case only references the asset id and the inventory date.
 */
import type {
  Alert,
  Case,
  ChangeRecord,
  DiscoverChoice,
  LimitationOption,
  ReceivedRecord,
  ServiceInventoryEntry,
  SourceEvent,
} from './types.ts';

export type {
  ActorLabel,
  Alert,
  AssetLink,
  Case,
  CaseDifficulty,
  ChangeRecord,
  Clock,
  ClockDisplay,
  CoverageDetail,
  CoverageStatus,
  DiscoverChoice,
  DistinctChange,
  LimitationOption,
  ReceivedRecord,
  ServiceInventoryEntry,
  Severity,
  SourceEvent,
} from './types.ts';

export const SOURCE_CONTRACT = 'source + event_id identifies a unique change in this case';

/** Fictional playbook for the reference case family (brief, SOC-01). */
export const SOC01_PLAYBOOK_RULES: readonly string[] = [
  'A matching change reference must also match asset, folder, action and time.',
  'Refer unmatched changes to the service owner for verification.',
  'Confirmed impact requires separate supporting evidence.',
  'Do not infer malicious intent from missing documentation.',
  'All actions are simulated decisions only.',
];

export const DISCOVER_CHOICES: readonly DiscoverChoice[] = [
  {
    id: 'guest-runs-on-host',
    label:
      'The alert names the guest: the virtual machine that runs the service. The host is the hypervisor that carries that guest, a separate object in the inventory.',
  },
  { id: 'host-is-the-guest', label: 'Host and guest are two names for the same machine.' },
  { id: 'alert-names-host', label: 'The alert names the host directly; the asset in the alert is the hypervisor.' },
  { id: 'unknown-placement', label: 'The inventory cannot tell where the service runs.' },
];

export const LIMITATION_OPTIONS: readonly LimitationOption[] = [
  { id: 'no-approval-for-folder', label: 'The register shows no approval matching this change.' },
  { id: 'outside-approval-window', label: 'The change happened outside the approved time window.' },
  { id: 'no-file-access-shown', label: 'No supplied record shows a file being opened or copied.' },
  { id: 'register-unavailable', label: 'The change register is unavailable; coverage cannot be established.' },
  { id: 'conflicting-copies', label: 'Two received copies of the same event disagree on their content.' },
  { id: 'none', label: 'No limitation.' },
];

/** Source events for SOC-01 as the fictional file service emitted them (one per change). */
export const SOC01_SOURCE_EVENTS: readonly SourceEvent[] = [
  {
    source: 'files',
    eventId: 'E41',
    asset: 'FILE-01',
    folder: 'Reports',
    action: 'read_access_added',
    eventTime: '2025-06-15T11:00:00+02:00',
    payloadHash: 'p-e41',
  },
  {
    source: 'files',
    eventId: 'E42',
    asset: 'FILE-01',
    folder: 'Archive',
    action: 'read_access_added',
    eventTime: '2025-06-15T09:03:00Z',
    payloadHash: 'p-e42',
  },
];

/** The brief's CSV, verbatim values (row_id … change_ref). */
const SOC01_RECORDS: readonly ReceivedRecord[] = [
  {
    rowId: 'R1',
    alertId: 'A1',
    source: 'files',
    eventId: 'E41',
    asset: 'FILE-01',
    folder: 'Reports',
    action: 'read_access_added',
    eventTime: '2025-06-15T11:00:00+02:00',
    ingestedUtc: '2025-06-15T09:01:00Z',
    changeRef: 'CH-7',
    category: 'permission-change',
    result: 'success',
    payloadHash: 'p-e41',
  },
  {
    rowId: 'R2',
    alertId: 'A2',
    source: 'files',
    eventId: 'E41',
    asset: 'FILE-01',
    folder: 'Reports',
    action: 'read_access_added',
    eventTime: '2025-06-15T11:00:00+02:00',
    ingestedUtc: '2025-06-15T09:06:00Z',
    changeRef: 'CH-7',
    category: 'permission-change',
    result: 'success',
    payloadHash: 'p-e41',
  },
  {
    rowId: 'R3',
    alertId: 'A3',
    source: 'files',
    eventId: 'E42',
    asset: 'FILE-01',
    folder: 'Archive',
    action: 'read_access_added',
    eventTime: '2025-06-15T09:03:00Z',
    ingestedUtc: '2025-06-15T09:04:00Z',
    changeRef: 'CH-7',
    category: 'permission-change',
    result: 'success',
    payloadHash: 'p-e42',
  },
];

const SOC01_ALERTS: readonly Alert[] = [
  { alertId: 'A1', title: 'Share permission changed: FILE-01 \\ Reports', severity: 'medium', rowIds: ['R1'], asset: 'FILE-01' },
  { alertId: 'A2', title: 'Share permission changed: FILE-01 \\ Reports', severity: 'medium', rowIds: ['R2'], asset: 'FILE-01' },
  { alertId: 'A3', title: 'Possible unauthorised access to FILE-01 \\ Archive', severity: 'high', rowIds: ['R3'], asset: 'FILE-01' },
];

const C1: ChangeRecord = {
  id: 'C1',
  kind: 'approval',
  changeRef: 'CH-7',
  asset: 'FILE-01',
  folder: 'Reports',
  action: 'read_access_added',
  windowStartUtc: '2025-06-15T08:55:00Z',
  windowEndUtc: '2025-06-15T09:15:00Z',
  text: 'CH-7 approved: add read access on FILE-01 \\ Reports, window 08:55-09:15 UTC on 2025-06-15.',
};
const C2: ChangeRecord = {
  id: 'C2',
  kind: 'statement',
  changeRef: null,
  asset: 'FILE-01',
  folder: 'Archive',
  text: 'The supplied register contains no approval matching a change on FILE-01 \\ Archive on 2025-06-15.',
};
const C3: ChangeRecord = {
  id: 'C3',
  kind: 'owner',
  changeRef: null,
  asset: 'FILE-01',
  owner: 'file-services team',
  text: 'Service owner of FILE-01: the file-services team (fictional).',
};

const FILE01_INVENTORY: readonly ServiceInventoryEntry[] = [
  {
    assetId: 'FILE-01',
    role: 'Windows file service (shared folders Reports, Archive, Documents)',
    os: 'Windows Server',
    kind: 'guest',
    owner: 'file-services team',
    infraDate: '2025-06-15',
  },
];

export const SOC01_NOT_SHOWN: readonly string[] = [
  'No record shows a file being opened.',
  'No record shows a file being copied or transferred.',
  'No record identifies who received the added access.',
  'No record establishes intent; a missing approval is a documentation gap until the owner answers.',
];

const SOC01_DECISION_CRITERIA: readonly string[] = [
  'Count distinct changes by (source, event_id), not alerts and not received copies.',
  'Order changes on the event clock in UTC; use the ingestion clock only to explain arrival order.',
  'A change is covered only when an approval matches change reference, asset, folder, action and time window.',
  'An uncovered change is referred to the service owner; it is not closed and it is not an incident yet.',
  'Confirmed impact (file read, copy, loss) needs its own record. None is supplied here.',
  'Severity is supplied by the rule; your confidence, the business impact and the response priority are stated separately.',
];

function baseCase(overrides: Partial<Case> & Pick<Case, 'id' | 'title' | 'question' | 'difficulty'>): Case {
  return {
    scenarioClockUtc: '2025-06-15T10:00:00Z',
    businessContext:
      'FILE-01 serves the shared folders of a small fictional company. The Reports share holds monthly figures; Archive holds closed projects. A planned change (CH-7) was scheduled for this morning. The review policy asks the SOC to confirm that recorded changes match approved work before the business day starts.',
    assetLinks: [{ assetId: 'FILE-01', infraDate: '2025-06-15' }],
    records: SOC01_RECORDS,
    alerts: SOC01_ALERTS,
    changeRegister: [C1, C2, C3],
    serviceInventory: FILE01_INVENTORY,
    playbook: { rules: SOC01_PLAYBOOK_RULES },
    decisionCriteria: SOC01_DECISION_CRITERIA,
    sourceContract: SOURCE_CONTRACT,
    notShown: SOC01_NOT_SHOWN,
    discoverChoices: DISCOVER_CHOICES,
    limitationOptions: LIMITATION_OPTIONS,
    ...overrides,
  };
}

/** SOC-01 · Three alerts on FILE-01. How many changes actually happened? */
export const SOC_01: Case = baseCase({
  id: 'soc-01',
  title: 'Three alerts on FILE-01',
  question: 'Three alerts on FILE-01. How many changes actually happened, and which one still needs verification?',
  difficulty: 'guided',
});

/** SOC-01-b · an extra valid approval covers Archive as well: both changes are covered. */
export const SOC_01_B: Case = baseCase({
  id: 'soc-01-b',
  variantOf: 'soc-01',
  title: 'Three alerts on FILE-01, two approvals',
  question: 'Three alerts on FILE-01. Does the register cover every recorded change?',
  difficulty: 'transfer',
  // Order varies on purpose: the Archive change is listed first here.
  records: [
    { ...SOC01_RECORDS[2]!, rowId: 'R1', alertId: 'A1', changeRef: 'CH-8' },
    { ...SOC01_RECORDS[0]!, rowId: 'R2', alertId: 'A2' },
    { ...SOC01_RECORDS[1]!, rowId: 'R3', alertId: 'A3' },
  ],
  alerts: [
    { alertId: 'A1', title: 'Possible unauthorised access to FILE-01 \\ Archive', severity: 'high', rowIds: ['R1'], asset: 'FILE-01' },
    { alertId: 'A2', title: 'Share permission changed: FILE-01 \\ Reports', severity: 'medium', rowIds: ['R2'], asset: 'FILE-01' },
    { alertId: 'A3', title: 'Share permission changed: FILE-01 \\ Reports', severity: 'medium', rowIds: ['R3'], asset: 'FILE-01' },
  ],
  changeRegister: [
    C1,
    {
      id: 'C4',
      kind: 'approval',
      changeRef: 'CH-8',
      asset: 'FILE-01',
      folder: 'Archive',
      action: 'read_access_added',
      windowStartUtc: '2025-06-15T09:00:00Z',
      windowEndUtc: '2025-06-15T09:10:00Z',
      text: 'CH-8 approved: add read access on FILE-01 \\ Archive, window 09:00-09:10 UTC on 2025-06-15.',
    },
    C3,
  ],
});

/** SOC-01-c · the change register is unavailable: coverage cannot be established from records alone. */
export const SOC_01_C: Case = baseCase({
  id: 'soc-01-c',
  variantOf: 'soc-01',
  title: 'Three alerts on FILE-01, register unavailable',
  question: 'Three alerts on FILE-01 and no change register. What can you conclude, and what cannot you conclude?',
  difficulty: 'transfer',
  changeRegister: null,
  businessContext:
    'FILE-01 serves the shared folders of a small fictional company. The change register service is down for maintenance this morning; the SOC cannot read approvals. The review policy still asks the SOC to confirm that recorded changes match approved work.',
});

/** SOC-01-d · the two copies of E41 disagree: the pair (files, E41) must be flagged, never merged. */
export const SOC_01_D: Case = baseCase({
  id: 'soc-01-d',
  variantOf: 'soc-01',
  title: 'Three alerts on FILE-01, copies disagree',
  question: 'Three alerts on FILE-01. Two copies claim the same event id. Can they be grouped?',
  difficulty: 'transfer',
  records: [
    SOC01_RECORDS[0]!,
    { ...SOC01_RECORDS[1]!, action: 'write_access_added', payloadHash: 'p-e41-alt' },
    SOC01_RECORDS[2]!,
  ],
  alerts: [
    SOC01_ALERTS[0]!,
    { alertId: 'A2', title: 'Share permission changed (write): FILE-01 \\ Reports', severity: 'medium', rowIds: ['R2'], asset: 'FILE-01' },
    SOC01_ALERTS[2]!,
  ],
});

/**
 * SOC-FINAL-a · independent mission. Unseen placement (guest APP-02, host HV-01 in the inventory of 2025-06-15),
 * a -05:00 offset, four alerts, three distinct changes; the change that needs verification arrives in the middle
 * and carries a valid-looking change reference whose time window does not match.
 */
export const SOC_FINAL_A: Case = {
  id: 'soc-final-a',
  title: 'Four alerts on APP-02',
  question: 'Four alerts on APP-02 this afternoon. Which recorded changes are covered by approved work, and what goes to the next shift?',
  scenarioClockUtc: '2025-06-15T14:00:00Z',
  difficulty: 'mission',
  businessContext:
    'APP-02 is the fictional web application guest that publishes monthly exports to partners. Two approved changes (CH-12, CH-13) were planned over lunchtime. The next shift starts at 14:00 UTC and needs a handover before then.',
  assetLinks: [{ assetId: 'APP-02', infraDate: '2025-06-15' }],
  records: [
    {
      rowId: 'F1',
      alertId: 'B1',
      source: 'app',
      eventId: 'E77',
      asset: 'APP-02',
      folder: 'Exports',
      action: 'read_access_added',
      eventTime: '2025-06-15T07:40:00-05:00',
      ingestedUtc: '2025-06-15T12:41:00Z',
      changeRef: 'CH-12',
      category: 'permission-change',
      result: 'success',
      payloadHash: 'p-e77',
      actor: { displayName: 'Exports Operator', userId: 'u-1042' },
    },
    {
      rowId: 'F2',
      alertId: 'B2',
      source: 'app',
      eventId: 'E78',
      asset: 'APP-02',
      folder: 'Exports',
      action: 'read_access_added',
      eventTime: '2025-06-15T13:20:00Z',
      ingestedUtc: '2025-06-15T13:21:00Z',
      changeRef: 'CH-12',
      category: 'permission-change',
      result: 'success',
      payloadHash: 'p-e78',
      actor: { displayName: 'Exports Operator' },
    },
    {
      rowId: 'F3',
      alertId: 'B3',
      source: 'app',
      eventId: 'E79',
      asset: 'APP-02',
      folder: 'Uploads',
      action: 'share_link_created',
      eventTime: '2025-06-15T07:50:00-05:00',
      ingestedUtc: '2025-06-15T12:51:00Z',
      changeRef: 'CH-13',
      category: 'sharing-change',
      result: 'success',
      payloadHash: 'p-e79',
      actor: { displayName: 'Exports Operator', userId: 'u-1042' },
    },
    {
      rowId: 'F4',
      alertId: 'B4',
      source: 'app',
      eventId: 'E78',
      asset: 'APP-02',
      folder: 'Exports',
      action: 'read_access_added',
      eventTime: '2025-06-15T13:20:00Z',
      ingestedUtc: '2025-06-15T13:30:00Z',
      changeRef: 'CH-12',
      category: 'permission-change',
      result: 'success',
      payloadHash: 'p-e78',
      actor: { displayName: 'Exports Operator' },
    },
  ],
  alerts: [
    { alertId: 'B1', title: 'Permission changed: APP-02 Exports', severity: 'low', rowIds: ['F1'], asset: 'APP-02' },
    { alertId: 'B2', title: 'Permission changed: APP-02 Exports', severity: 'medium', rowIds: ['F2'], asset: 'APP-02' },
    { alertId: 'B3', title: 'External share link created on APP-02 Uploads', severity: 'high', rowIds: ['F3'], asset: 'APP-02' },
    { alertId: 'B4', title: 'Permission changed: APP-02 Exports', severity: 'medium', rowIds: ['F4'], asset: 'APP-02' },
  ],
  changeRegister: [
    {
      id: 'K1',
      kind: 'approval',
      changeRef: 'CH-12',
      asset: 'APP-02',
      folder: 'Exports',
      action: 'read_access_added',
      windowStartUtc: '2025-06-15T12:30:00Z',
      windowEndUtc: '2025-06-15T13:00:00Z',
      text: 'CH-12 approved: add read access on APP-02 Exports, window 12:30-13:00 UTC on 2025-06-15.',
    },
    {
      id: 'K2',
      kind: 'approval',
      changeRef: 'CH-13',
      asset: 'APP-02',
      folder: 'Uploads',
      action: 'share_link_created',
      windowStartUtc: '2025-06-15T12:45:00Z',
      windowEndUtc: '2025-06-15T13:00:00Z',
      text: 'CH-13 approved: create a partner share link on APP-02 Uploads, window 12:45-13:00 UTC on 2025-06-15.',
    },
    {
      id: 'K3',
      kind: 'statement',
      changeRef: null,
      asset: 'APP-02',
      text: 'The supplied register contains no other approval for APP-02 on 2025-06-15.',
    },
    {
      id: 'K4',
      kind: 'owner',
      changeRef: null,
      asset: 'APP-02',
      owner: 'application-services team',
      text: 'Service owner of APP-02: the application-services team (fictional).',
    },
  ],
  serviceInventory: [
    {
      assetId: 'APP-02',
      role: 'Web application publishing partner exports (folders Exports, Uploads)',
      os: 'Linux',
      kind: 'guest',
      owner: 'application-services team',
      infraDate: '2025-06-15',
    },
  ],
  playbook: { rules: SOC01_PLAYBOOK_RULES },
  decisionCriteria: [
    'Count distinct changes by (source, event_id).',
    'Order on the event clock in UTC; the -05:00 offset is part of the record, not an error.',
    'An approval covers a change only when reference, asset, folder, action and time window all match.',
    'A display name without a user id is an ambiguous identity: note it, never resolve it by guessing.',
    'The handover separates a fact, a plausible explanation, an unsupported claim and a verification request.',
  ],
  sourceContract: SOURCE_CONTRACT,
  notShown: [
    'No record shows an export file being downloaded.',
    'No record shows that the partner share link was used.',
    'No record resolves the display name "Exports Operator" on F2 and F4 to a user id.',
  ],
  discoverChoices: DISCOVER_CHOICES,
  limitationOptions: LIMITATION_OPTIONS,
};

export const CASES: readonly Case[] = [SOC_01, SOC_01_B, SOC_01_C, SOC_01_D, SOC_FINAL_A];

export function getCase(caseId: string): Case | undefined {
  return CASES.find((c) => c.id === caseId);
}

export function listCaseIds(): string[] {
  return CASES.map((c) => c.id);
}

/**
 * A late record arrives: return a new Case with the record appended (and an alert if supplied).
 * The original case object is untouched; callers re-run distinctChanges / caseFacts on the result.
 */
export function appendRecord(c: Case, record: ReceivedRecord, alert?: Alert): Case {
  const alerts = alert ? [...c.alerts, alert] : c.alerts;
  return { ...c, records: [...c.records, record], alerts };
}

/** Rows belonging to an alert, in dataset order. */
export function recordsOfAlert(c: Case, alertId: string): ReceivedRecord[] {
  return c.records.filter((r) => r.alertId === alertId);
}

/** Alerts raised on any received copy of a source event (for "select an event → highlight its alerts"). */
export function alertsOfEvent(c: Case, source: string, eventId: string): Alert[] {
  const rowIds = new Set(c.records.filter((r) => r.source === source && r.eventId === eventId).map((r) => r.rowId));
  return c.alerts.filter((a) => a.rowIds.some((id) => rowIds.has(id)));
}
