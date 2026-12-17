/**
 * Case evaluator. The key lives here, isolated from the learner view: `evaluatorKey(caseId)`.
 * `Case` objects never contain expected answers.
 *
 * Grading is structural: selections, counts, orders, ids, codes. Prose is never graded; the handover
 * carries a visible rubric and a model note that the UI may reveal after submission or on explicit request.
 */
import type { GradeResult, SkillId } from '../shared/types.ts';
import type { Case } from './types.ts';
import { changeKey } from './changes.ts';

export type Activity = 'discover' | 'investigate' | 'decide' | 'handover';

export type Decision = 'close-case' | 'verify-with-owner' | 'declare-data-loss' | 'flag-for-review';
export const DECISIONS: readonly Decision[] = ['close-case', 'verify-with-owner', 'declare-data-loss', 'flag-for-review'];

export type MisconceptionCode =
  | 'alerts-equal-incidents'
  | 'copies-counted-as-events'
  | 'inferred-file-access'
  | 'closed-without-owner-check'
  | 'exceeded-evidence'
  | 'collapsed-conflicting-payloads'
  | 'wrong-clock'
  | 'host-named-as-guest';

export const MISCONCEPTION_CODES: readonly MisconceptionCode[] = [
  'alerts-equal-incidents',
  'copies-counted-as-events',
  'inferred-file-access',
  'closed-without-owner-check',
  'exceeded-evidence',
  'collapsed-conflicting-payloads',
  'wrong-clock',
  'host-named-as-guest',
];

export type Confidence = 'low' | 'medium' | 'high';
export type ImpactCode = 'none-established' | 'file-access-suspected' | 'file-access-established' | 'data-loss-established';
export type NextAction = 'verify-with-owner' | 'close' | 'escalate' | 'collect-more-records' | 'flag-for-review';
export type ResponsePriority = 'routine' | 'before-next-shift' | 'immediate';

export interface DiscoverAnswer {
  hostId: string;
  explanationChoice: string;
}

export interface InvestigateAnswer {
  distinctChangeCount: number;
  /** Change keys (`files:E41`) or event ids (`E41`) ordered on the event clock. */
  orderedKeys: readonly string[];
  /** Optional: row ids ordered on the ingestion clock. */
  ingestionOrder?: readonly string[];
  /** Row ids and register ids attached as evidence. */
  attached: readonly string[];
  /** Change keys the learner flagged as conflicting. */
  flaggedConflicts?: readonly string[];
}

export interface DecideAnswer {
  decision: Decision;
  /** Folder the decision is about; `null` when the decision covers the whole case. */
  folder: string | null;
  supportingRecordId: string;
  /** One of `Case.limitationOptions[].id`. */
  limitation: string;
}

export interface HandoverAnswer {
  facts: readonly string[];
  confidence: Confidence;
  contraryEvidence: string;
  impact: ImpactCode;
  missingData: readonly string[];
  nextAction: NextAction;
  linkedEvidence: readonly string[];
  /** Kept separate from confidence and from supplied severity; never graded. */
  responsePriority?: ResponsePriority;
  businessImpact?: string;
}

export interface CaseSubmission {
  discover?: DiscoverAnswer;
  investigate?: InvestigateAnswer;
  decide?: DecideAnswer;
  handover?: HandoverAnswer;
}

export interface GradeContext {
  /** Set by the UI when a hint, the model answer or a reference lookup happened during the activity. */
  assisted?: boolean;
}

export interface GradeCheck {
  id: string;
  ok: boolean;
  note: string;
}

export interface SocGradeResult extends GradeResult {
  activity: Activity;
  misconception?: MisconceptionCode;
  checks: readonly GradeCheck[];
  relatedSkillIds: readonly SkillId[];
}

export interface RubricItem {
  id: string;
  criterion: string;
  hint: string;
}

/** Visible rubric for the prose parts of the handover. The engine does not read the prose. */
export const HANDOVER_RUBRIC: readonly RubricItem[] = [
  { id: 'fact', criterion: 'Each fact names a record id and states only what that record shows.', hint: 'R3 shows read access added to Archive at 09:03 UTC.' },
  { id: 'count', criterion: 'Alerts, distinct changes and copies are counted separately.', hint: 'Three alerts, two changes, one duplicate copy.' },
  { id: 'coverage', criterion: 'Covered and uncovered changes are named with the approval that covers them.', hint: 'CH-7 covers Reports; nothing covers Archive.' },
  { id: 'plausible', criterion: 'A plausible explanation is marked as such, not as a fact.', hint: 'The Archive change may be part of the same planned work; the register does not say so.' },
  { id: 'unsupported', criterion: 'Claims the records cannot support are named as unsupported.', hint: 'No record shows a file being read.' },
  { id: 'request', criterion: 'The verification request names the owner and the question.', hint: 'Ask the file-services team whether Archive was in scope of CH-7.' },
  { id: 'clock', criterion: 'Times are given in UTC or with their offset, and the clock used is stated.', hint: 'E41 at 09:00 UTC (11:00+02:00 original).' },
];

export interface DecideExpectation {
  decision: Decision;
  /** `null` accepts any folder (the decision covers the case). */
  folder: string | null;
  supportingRecordIds: readonly string[];
  limitations: readonly string[];
  /** Shown when this expectation is an accepted alternative rather than the primary answer. */
  note?: string;
}

export interface EvaluatorKey {
  caseId: string;
  discover: { hostId: string; explanationChoice: string; explanation: string };
  investigate: {
    alertCount: number;
    recordCount: number;
    distinctChangeCount: number;
    eventOrder: readonly string[];
    ingestionOrder: readonly string[];
    /** One item from each group must be attached. */
    requiredAttachments: readonly (readonly string[])[];
    conflictKeys: readonly string[];
    coveredKeys: readonly string[];
    uncoveredKeys: readonly string[];
  };
  decide: {
    expected: DecideExpectation;
    alternatives: readonly DecideExpectation[];
    /** Why each non-expected decision is premature, excessive or beside the point. */
    explanations: Readonly<Partial<Record<Decision, string>>>;
  };
  handover: {
    modelNote: string;
    requiredLinks: readonly (readonly string[])[];
    acceptedNextActions: readonly NextAction[];
    acceptedImpact: readonly ImpactCode[];
  };
}

const SOC01_DECIDE_EXPLANATIONS: Readonly<Partial<Record<Decision, string>>> = {
  'close-case':
    'Closing is premature: CH-7 covers Reports only. The register has no approval for Archive, and the playbook refers an unmatched change to the service owner before closure.',
  'declare-data-loss':
    'Declaring data loss exceeds the evidence: no supplied record shows a file being opened or copied. Confirmed impact requires its own supporting record.',
  'flag-for-review':
    'The two copies of E41 agree on every field, so there is no conflicting payload to flag. The open point is the missing approval for Archive, which goes to the owner.',
};

const KEYS: Readonly<Record<string, EvaluatorKey>> = {
  'soc-01': {
    caseId: 'soc-01',
    discover: {
      hostId: 'HV-02',
      explanationChoice: 'guest-runs-on-host',
      explanation:
        'FILE-01 is a guest (virtual machine) that runs the file service. The inventory of 2025-06-15 places it on host HV-02. The alert names the guest because the change happened on its shared folders; the host carries the guest and is a separate object.',
    },
    investigate: {
      alertCount: 3,
      recordCount: 3,
      distinctChangeCount: 2,
      eventOrder: ['files:E41', 'files:E42'],
      ingestionOrder: ['R1', 'R3', 'R2'],
      requiredAttachments: [['R1', 'R2'], ['R3'], ['C1'], ['C2']],
      conflictKeys: [],
      coveredKeys: ['files:E41'],
      uncoveredKeys: ['files:E42'],
    },
    decide: {
      expected: {
        decision: 'verify-with-owner',
        folder: 'Archive',
        supportingRecordIds: ['R3'],
        limitations: ['no-approval-for-folder', 'no-file-access-shown'],
      },
      alternatives: [
        {
          decision: 'verify-with-owner',
          folder: 'Archive',
          supportingRecordIds: ['C2'],
          limitations: ['no-approval-for-folder', 'no-file-access-shown'],
          note: 'The register statement C2 supports the verification request as well as R3 does; together they make the strongest case.',
        },
      ],
      explanations: SOC01_DECIDE_EXPLANATIONS,
    },
    handover: {
      modelNote:
        'Three alerts correspond to two changes on FILE-01. CH-7 covers Reports. The access added to Archive still has to be confirmed with the file-services team. The available records show no file being read.',
      requiredLinks: [['R1', 'R2'], ['R3'], ['C1'], ['C2']],
      acceptedNextActions: ['verify-with-owner'],
      acceptedImpact: ['none-established'],
    },
  },
  'soc-01-b': {
    caseId: 'soc-01-b',
    discover: {
      hostId: 'HV-02',
      explanationChoice: 'guest-runs-on-host',
      explanation: 'FILE-01 is the guest running the file service; the inventory of 2025-06-15 places it on host HV-02.',
    },
    investigate: {
      alertCount: 3,
      recordCount: 3,
      distinctChangeCount: 2,
      eventOrder: ['files:E41', 'files:E42'],
      ingestionOrder: ['R2', 'R1', 'R3'],
      requiredAttachments: [['R2', 'R3'], ['R1'], ['C1'], ['C4']],
      conflictKeys: [],
      coveredKeys: ['files:E41', 'files:E42'],
      uncoveredKeys: [],
    },
    decide: {
      expected: {
        decision: 'close-case',
        folder: null,
        supportingRecordIds: ['C1', 'C4'],
        limitations: ['no-file-access-shown', 'none'],
      },
      alternatives: [
        {
          decision: 'verify-with-owner',
          folder: null,
          supportingRecordIds: ['C1', 'C4', 'R1', 'R2', 'R3'],
          limitations: ['no-file-access-shown', 'none'],
          note: 'Defensible but not required: every change matches an approval on reference, asset, folder, action and window, so the playbook allows closure with the approvals as the stated reason.',
        },
      ],
      explanations: {
        'declare-data-loss': 'Declaring data loss exceeds the evidence: no record shows a file being opened or copied.',
        'flag-for-review': 'The copies of E41 agree on every field; there is nothing to flag. Both changes are covered: CH-7 for Reports, CH-8 for Archive.',
      },
    },
    handover: {
      modelNote:
        'Three alerts correspond to two changes on FILE-01. CH-7 covers Reports and CH-8 covers Archive, both inside their windows. The case is closed with the two approvals as the reason. The available records show no file being read.',
      requiredLinks: [['R2', 'R3'], ['R1'], ['C1'], ['C4']],
      acceptedNextActions: ['close'],
      acceptedImpact: ['none-established'],
    },
  },
  'soc-01-c': {
    caseId: 'soc-01-c',
    discover: {
      hostId: 'HV-02',
      explanationChoice: 'guest-runs-on-host',
      explanation: 'FILE-01 is the guest running the file service; the inventory of 2025-06-15 places it on host HV-02.',
    },
    investigate: {
      alertCount: 3,
      recordCount: 3,
      distinctChangeCount: 2,
      eventOrder: ['files:E41', 'files:E42'],
      ingestionOrder: ['R1', 'R3', 'R2'],
      requiredAttachments: [['R1', 'R2'], ['R3']],
      conflictKeys: [],
      coveredKeys: [],
      uncoveredKeys: ['files:E41', 'files:E42'],
    },
    decide: {
      expected: {
        decision: 'verify-with-owner',
        folder: null,
        supportingRecordIds: ['R1', 'R2', 'R3'],
        limitations: ['register-unavailable'],
      },
      alternatives: [],
      explanations: {
        'close-case':
          'Closing is premature: with the register unavailable, coverage cannot be established for either change. The change reference on the records is a claim, not an approval.',
        'declare-data-loss': 'Declaring data loss exceeds the evidence: no record shows a file being opened or copied.',
        'flag-for-review': 'The copies of E41 agree; nothing conflicts. The limitation is the unavailable register, which calls for owner verification of both changes.',
      },
    },
    handover: {
      modelNote:
        'Three alerts correspond to two changes on FILE-01 (Reports at 09:00 UTC, Archive at 09:03 UTC). The change register is unavailable, so neither change can be matched to an approval. Both go to the file-services team for confirmation. The available records show no file being read.',
      requiredLinks: [['R1', 'R2'], ['R3']],
      acceptedNextActions: ['verify-with-owner'],
      acceptedImpact: ['none-established'],
    },
  },
  'soc-01-d': {
    caseId: 'soc-01-d',
    discover: {
      hostId: 'HV-02',
      explanationChoice: 'guest-runs-on-host',
      explanation: 'FILE-01 is the guest running the file service; the inventory of 2025-06-15 places it on host HV-02.',
    },
    investigate: {
      alertCount: 3,
      recordCount: 3,
      distinctChangeCount: 2,
      eventOrder: ['files:E41', 'files:E42'],
      ingestionOrder: ['R1', 'R3', 'R2'],
      requiredAttachments: [['R1'], ['R2'], ['R3'], ['C1'], ['C2']],
      conflictKeys: ['files:E41'],
      coveredKeys: [],
      uncoveredKeys: ['files:E41', 'files:E42'],
    },
    decide: {
      expected: {
        decision: 'flag-for-review',
        folder: 'Reports',
        supportingRecordIds: ['R1', 'R2'],
        limitations: ['conflicting-copies'],
      },
      alternatives: [
        {
          decision: 'verify-with-owner',
          folder: 'Archive',
          supportingRecordIds: ['R3', 'C2'],
          limitations: ['no-approval-for-folder', 'conflicting-copies'],
          note: 'Defensible: Archive still needs the owner. The conflicting copies of E41 (read vs write access) must also be flagged for review in the handover; one event id cannot carry two different actions.',
        },
      ],
      explanations: {
        'close-case':
          'Closing is premature: the two copies of E41 disagree on the action (read vs write access), so CH-7 cannot be confirmed to cover that change, and Archive has no approval at all.',
        'declare-data-loss': 'Declaring data loss exceeds the evidence: no record shows a file being opened or copied.',
      },
    },
    handover: {
      modelNote:
        'Three alerts correspond to two change keys on FILE-01. The two copies of E41 disagree (R1 read access, R2 write access) and are flagged for review rather than merged. Archive (E42) has no approval and goes to the file-services team. No record shows a file being read.',
      requiredLinks: [['R1'], ['R2'], ['R3'], ['C1'], ['C2']],
      acceptedNextActions: ['flag-for-review', 'verify-with-owner'],
      acceptedImpact: ['none-established'],
    },
  },
  'soc-final-a': {
    caseId: 'soc-final-a',
    discover: {
      hostId: 'HV-01',
      explanationChoice: 'guest-runs-on-host',
      explanation: 'APP-02 is the guest running the export application; the inventory of 2025-06-15 places it on host HV-01.',
    },
    investigate: {
      alertCount: 4,
      recordCount: 4,
      distinctChangeCount: 3,
      eventOrder: ['app:E77', 'app:E79', 'app:E78'],
      ingestionOrder: ['F1', 'F3', 'F2', 'F4'],
      requiredAttachments: [['F1'], ['F3'], ['F2', 'F4'], ['K1'], ['K2']],
      conflictKeys: [],
      coveredKeys: ['app:E77', 'app:E79'],
      uncoveredKeys: ['app:E78'],
    },
    decide: {
      expected: {
        decision: 'verify-with-owner',
        folder: 'Exports',
        supportingRecordIds: ['F2', 'F4'],
        limitations: ['outside-approval-window', 'no-file-access-shown'],
      },
      alternatives: [
        {
          decision: 'verify-with-owner',
          folder: 'Exports',
          supportingRecordIds: ['K1'],
          limitations: ['outside-approval-window', 'no-file-access-shown'],
          note: 'K1 shows the approved window (12:30-13:00 UTC); E78 at 13:20 UTC falls outside it. Citing the approval makes the mismatch explicit.',
        },
      ],
      explanations: {
        'close-case':
          'Closing is premature: E78 carries CH-12 but happened at 13:20 UTC, outside the approved window 12:30-13:00. A matching reference alone does not cover a change.',
        'declare-data-loss': 'Declaring data loss exceeds the evidence: no record shows an export being downloaded or the share link being used.',
        'flag-for-review': 'F2 and F4 are two consistent copies of E78; nothing conflicts. The problem is the time window, which goes to the owner.',
      },
    },
    handover: {
      modelNote:
        'Four alerts correspond to three changes on APP-02. CH-12 covers E77 (Exports, 12:40 UTC) and CH-13 covers E79 (Uploads share link, 12:50 UTC). E78 (Exports, 13:20 UTC) carries CH-12 but falls outside its window and has to be confirmed with the application-services team. The actor on F2/F4 is a display name without a user id. No record shows an export being downloaded.',
      requiredLinks: [['F2', 'F4'], ['K1']],
      acceptedNextActions: ['verify-with-owner'],
      acceptedImpact: ['none-established'],
    },
  },
};

/** The evaluator key, isolated from the learner view. Throws for an unknown case id. */
export function evaluatorKey(caseId: string): EvaluatorKey {
  const key = KEYS[caseId];
  if (!key) throw new Error(`No evaluator key for case "${caseId}"`);
  return key;
}

export function hasEvaluatorKey(caseId: string): boolean {
  return caseId in KEYS;
}

/* ------------------------------------------------------------------------------------------------ */

const SKILLS = {
  discover: 'soc.concept.event-alert-case',
  investigate: 'soc.scope.distinct-changes',
  decide: 'soc.decide.verify-with-owner',
  handover: 'soc.handover.provisional',
} as const satisfies Record<Activity, SkillId>;

function same(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function outcomeOf(ok: boolean, ctx: GradeContext): GradeResult['outcome'] {
  if (!ok) return 'missed';
  return ctx.assisted ? 'assisted' : 'success';
}

function finish(
  activity: Activity,
  checks: GradeCheck[],
  explanation: string,
  ctx: GradeContext,
  misconception: MisconceptionCode | undefined,
  relatedSkillIds: SkillId[],
): SocGradeResult {
  const ok = checks.every((c) => c.ok);
  const result: SocGradeResult = {
    skillId: SKILLS[activity],
    activity,
    outcome: outcomeOf(ok, ctx),
    explanation,
    methodDemonstrated: ok,
    checks,
    relatedSkillIds,
  };
  if (misconception) result.misconception = misconception;
  return result;
}

/** Discover: which host carries the service, and why the host is not the guest named in the alert. */
export function gradeDiscover(c: Case, key: EvaluatorKey, answer: DiscoverAnswer, ctx: GradeContext = {}): SocGradeResult {
  const hostOk = same(answer.hostId, key.discover.hostId);
  const choiceOk = answer.explanationChoice === key.discover.explanationChoice;
  const namedGuestAsHost = c.assetLinks.some((l) => same(l.assetId, answer.hostId));
  const confusedChoice = answer.explanationChoice === 'host-is-the-guest' || answer.explanationChoice === 'alert-names-host';
  const checks: GradeCheck[] = [
    { id: 'host', ok: hostOk, note: hostOk ? `Host ${key.discover.hostId} identified.` : `The host is ${key.discover.hostId} in the inventory of ${c.assetLinks[0]?.infraDate ?? ''}.` },
    { id: 'explanation', ok: choiceOk, note: choiceOk ? 'Guest and host distinguished.' : key.discover.explanation },
  ];
  let misconception: MisconceptionCode | undefined;
  let explanation = key.discover.explanation;
  if (namedGuestAsHost || confusedChoice) {
    misconception = 'host-named-as-guest';
    explanation = `${c.assetLinks[0]?.assetId ?? 'The asset'} is the guest named in the alert, not the host. ${key.discover.explanation}`;
  } else if (hostOk && choiceOk) {
    explanation = `Correct. ${key.discover.explanation}`;
  }
  return finish('discover', checks, explanation, ctx, misconception, ['infra.locate.service-host']);
}

/** Accept `E41`, `files:E41` or a row id (mapped to its change key, but flagged). */
function normaliseKeys(c: Case, keys: readonly string[]): { keys: string[]; usedRowIds: boolean } {
  let usedRowIds = false;
  const out = keys.map((k) => {
    const trimmed = k.trim();
    const row = c.records.find((r) => same(r.rowId, trimmed));
    if (row) {
      usedRowIds = true;
      return changeKey(row);
    }
    if (trimmed.includes(':')) return trimmed;
    const rec = c.records.find((r) => same(r.eventId, trimmed));
    return rec ? changeKey(rec) : trimmed;
  });
  return { keys: out, usedRowIds };
}

function sameSequence(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  return sa.size === sb.size && [...sa].every((x) => sb.has(x));
}

/** Investigate: distinct changes, their order on the event clock, arrival order, attached evidence, conflicts. */
export function gradeInvestigate(c: Case, key: EvaluatorKey, answer: InvestigateAnswer, ctx: GradeContext = {}): SocGradeResult {
  const k = key.investigate;
  const checks: GradeCheck[] = [];
  let misconception: MisconceptionCode | undefined;
  const notes: string[] = [];

  // Count
  const countOk = answer.distinctChangeCount === k.distinctChangeCount;
  const { keys: ordered, usedRowIds } = normaliseKeys(c, answer.orderedKeys);
  if (countOk) {
    checks.push({ id: 'count', ok: true, note: `${k.distinctChangeCount} distinct changes by (source, event_id).` });
  } else if (usedRowIds || (answer.distinctChangeCount === k.recordCount && k.recordCount !== k.alertCount)) {
    misconception = 'copies-counted-as-events';
    checks.push({ id: 'count', ok: false, note: `${k.recordCount} rows are received copies; the same (source, event_id) pair appears more than once. Distinct changes: ${k.distinctChangeCount}.` });
  } else if (answer.distinctChangeCount === k.alertCount) {
    misconception = 'alerts-equal-incidents';
    checks.push({ id: 'count', ok: false, note: `${k.alertCount} alerts fired, but alerts are rules firing on received copies. Group by (source, event_id): ${k.distinctChangeCount} distinct changes.` });
  } else if (answer.distinctChangeCount < k.distinctChangeCount) {
    checks.push({ id: 'count', ok: false, note: `Fewer than the ${k.distinctChangeCount} distinct (source, event_id) pairs. Different event ids are different changes even when they look alike.` });
  } else {
    checks.push({ id: 'count', ok: false, note: `Expected ${k.distinctChangeCount} distinct changes. Declaring more changes than the records show earns nothing.` });
  }

  // Order on the event clock
  const orderOk = sameSequence(ordered, k.eventOrder);
  if (orderOk) {
    checks.push({ id: 'event-order', ok: true, note: `Order on the event clock: ${k.eventOrder.join(' → ')}.` });
  } else if (sameSet(ordered, k.eventOrder)) {
    misconception ??= 'wrong-clock';
    checks.push({ id: 'event-order', ok: false, note: `Right changes, wrong order. On the event clock in UTC: ${k.eventOrder.join(' → ')}. Original strings with different offsets or ingestion times do not order events.` });
  } else if (usedRowIds) {
    misconception ??= 'copies-counted-as-events';
    checks.push({ id: 'event-order', ok: false, note: 'Order changes (source, event_id), not received copies.' });
  } else {
    checks.push({ id: 'event-order', ok: false, note: `Expected ${k.eventOrder.join(' → ')} on the event clock.` });
  }

  // Optional ingestion order
  if (answer.ingestionOrder) {
    const ingOk = sameSequence(answer.ingestionOrder.map((x) => x.trim().toUpperCase()), k.ingestionOrder);
    if (!ingOk && !misconception) misconception = 'wrong-clock';
    checks.push({ id: 'ingestion-order', ok: ingOk, note: ingOk ? `Arrival order: ${k.ingestionOrder.join(' → ')}.` : `Arrival order on the ingestion clock is ${k.ingestionOrder.join(' → ')}; it differs from the event order.` });
  }

  // Attachments
  const attached = new Set(answer.attached.map((a) => a.trim().toUpperCase()));
  const missing = k.requiredAttachments.filter((group) => !group.some((id) => attached.has(id.toUpperCase())));
  checks.push({
    id: 'attachments',
    ok: missing.length === 0,
    note:
      missing.length === 0
        ? 'Every required piece of evidence is attached.'
        : `Missing evidence: ${missing.map((g) => g.join(' or ')).join('; ')}.`,
  });

  // Conflicts
  if (k.conflictKeys.length > 0) {
    const flagged = new Set(normaliseKeys(c, answer.flaggedConflicts ?? []).keys);
    const unflagged = k.conflictKeys.filter((ck) => !flagged.has(ck));
    if (unflagged.length > 0) misconception = 'collapsed-conflicting-payloads';
    checks.push({
      id: 'conflicts',
      ok: unflagged.length === 0,
      note:
        unflagged.length === 0
          ? 'Conflicting copies flagged, not merged.'
          : `Copies of ${unflagged.join(', ')} disagree on their content. The source contract says one key is one change, so disagreeing copies are flagged for review, never merged.`,
    });
  } else if (answer.flaggedConflicts && answer.flaggedConflicts.length > 0) {
    notes.push('No copies disagree in this case; the flag is not needed here.');
  }

  const ok = checks.every((ch) => ch.ok);
  const explanation = ok
    ? `${k.alertCount} alerts, ${k.distinctChangeCount} distinct changes, ordered ${k.eventOrder.join(' then ')} on the event clock; arrival order ${k.ingestionOrder.join(', ')}.${notes.length ? ' ' + notes.join(' ') : ''}`
    : checks.filter((ch) => !ch.ok).map((ch) => ch.note).join(' ');
  return finish('investigate', checks, explanation, ctx, misconception, ['soc.time.two-clocks', 'soc.evidence.attach']);
}

function matchesExpectation(answer: DecideAnswer, exp: DecideExpectation): { folder: boolean; support: boolean; limitation: boolean } {
  return {
    folder: exp.folder === null || (answer.folder !== null && same(answer.folder, exp.folder)),
    support: exp.supportingRecordIds.some((id) => same(id, answer.supportingRecordId)),
    limitation: exp.limitations.includes(answer.limitation),
  };
}

/** Decide: close, verify with the owner, declare data loss or flag for review; folder, support and limitation. */
export function gradeDecide(c: Case, key: EvaluatorKey, answer: DecideAnswer, ctx: GradeContext = {}): SocGradeResult {
  const k = key.decide;
  const candidates = [k.expected, ...k.alternatives].filter((e) => e.decision === answer.decision);
  const checks: GradeCheck[] = [];
  let misconception: MisconceptionCode | undefined;

  if (candidates.length === 0) {
    checks.push({ id: 'decision', ok: false, note: k.explanations[answer.decision] ?? `Expected: ${k.expected.decision}.` });
    if (answer.decision === 'close-case') misconception = 'closed-without-owner-check';
    else if (answer.decision === 'declare-data-loss') misconception = 'exceeded-evidence';
    return finish('decide', checks, checks[0]!.note, ctx, misconception, []);
  }

  // Pick the candidate that fits best (fewest mismatches).
  const scored = candidates.map((exp) => {
    const m = matchesExpectation(answer, exp);
    return { exp, m, score: Number(m.folder) + Number(m.support) + Number(m.limitation) };
  });
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0]!;
  const { exp, m } = best;
  checks.push({ id: 'decision', ok: true, note: `Decision: ${answer.decision}.` });
  checks.push({
    id: 'folder',
    ok: m.folder,
    note: m.folder
      ? exp.folder
        ? `Folder ${exp.folder}.`
        : 'The decision covers the whole case.'
      : `Right decision, wrong scope: ${answer.folder ?? 'no folder'} is not the change at stake. ${folderHint(key, answer.folder)}`,
  });
  checks.push({
    id: 'support',
    ok: m.support,
    note: m.support
      ? `Supported by ${answer.supportingRecordId}.`
      : `Right decision, wrong support: ${answer.supportingRecordId} does not show the change this decision is about. Use ${exp.supportingRecordIds.join(' or ')}.`,
  });
  const limitLabel = (id: string): string => c.limitationOptions.find((o) => o.id === id)?.label ?? id;
  checks.push({
    id: 'limitation',
    ok: m.limitation,
    note: m.limitation
      ? `Limitation stated: ${limitLabel(answer.limitation)}`
      : `Right decision, wrong limitation: "${limitLabel(answer.limitation)}" does not describe this case. Expected: ${exp.limitations.map(limitLabel).join(' / ')}`,
  });

  const ok = checks.every((ch) => ch.ok);
  let explanation: string;
  if (ok) {
    explanation = exp === k.expected ? `Correct. ${expectationSentence(exp, c)}` : `Accepted. ${exp.note ?? ''}`.trim();
  } else {
    explanation = `The decision is right but the reason is not. ${checks
      .filter((ch) => !ch.ok)
      .map((ch) => ch.note)
      .join(' ')}`;
  }
  return finish('decide', checks, explanation, ctx, misconception, ['soc.scope.distinct-changes']);
}

function folderHint(key: EvaluatorKey, folder: string | null): string {
  const k = key.investigate;
  if (folder === null) return `Name the folder of the uncovered change (${k.uncoveredKeys.join(', ')}).`;
  return `Covered changes: ${k.coveredKeys.join(', ') || 'none'}. Uncovered: ${k.uncoveredKeys.join(', ') || 'none'}.`;
}

function expectationSentence(exp: DecideExpectation, c: Case): string {
  const limit = exp.limitations[0] ? c.limitationOptions.find((o) => o.id === exp.limitations[0])?.label ?? '' : '';
  const scope = exp.folder ? ` for ${exp.folder}` : '';
  return `${exp.decision}${scope}, supported by ${exp.supportingRecordIds.join(' or ')}. ${limit}`.trim();
}

/** Hand over: structure and links are graded; prose is left to the visible rubric. */
export function gradeHandover(_c: Case, key: EvaluatorKey, answer: HandoverAnswer, ctx: GradeContext = {}): SocGradeResult {
  const k = key.handover;
  const checks: GradeCheck[] = [];
  let misconception: MisconceptionCode | undefined;

  const facts = answer.facts.filter((f) => f.trim().length > 0);
  checks.push({ id: 'facts', ok: facts.length >= 2, note: facts.length >= 2 ? `${facts.length} facts stated.` : 'State at least two facts, each tied to a record id (see rubric).' });
  checks.push({ id: 'confidence', ok: ['low', 'medium', 'high'].includes(answer.confidence), note: 'Confidence is your own assessment; it is separate from the supplied severity.' });
  checks.push({ id: 'contrary', ok: answer.contraryEvidence.trim().length > 0, note: answer.contraryEvidence.trim() ? 'Contrary evidence considered.' : 'Name contrary evidence, or state that you looked for it and found none.' });

  const impactOk = k.acceptedImpact.includes(answer.impact);
  if (!impactOk) {
    if (answer.impact === 'file-access-established') misconception = 'inferred-file-access';
    else if (answer.impact === 'data-loss-established') misconception = 'exceeded-evidence';
  }
  checks.push({
    id: 'impact',
    ok: impactOk,
    note: impactOk
      ? 'Impact stated within the evidence.'
      : answer.impact === 'file-access-suspected'
        ? 'A suspicion is not established impact; the handover states what is established (none) and lists the suspicion as a plausible explanation.'
        : 'No supplied record shows a file being read, copied or lost. Impact beyond the records is a claim, not a fact.',
  });

  const missing = answer.missingData.filter((m) => m.trim().length > 0);
  checks.push({ id: 'missing-data', ok: missing.length >= 1, note: missing.length >= 1 ? 'Missing data listed.' : 'List what is missing (owner confirmation, access records, identity resolution…).' });

  const nextOk = k.acceptedNextActions.includes(answer.nextAction);
  if (!nextOk) {
    if (answer.nextAction === 'close' && !k.acceptedNextActions.includes('close')) misconception ??= 'closed-without-owner-check';
    else if (answer.nextAction === 'escalate') misconception ??= 'exceeded-evidence';
  }
  checks.push({ id: 'next-action', ok: nextOk, note: nextOk ? `Next action: ${answer.nextAction}.` : `Expected next action: ${k.acceptedNextActions.join(' or ')}.` });

  const linked = new Set(answer.linkedEvidence.map((x) => x.trim().toUpperCase()));
  const missingLinks = k.requiredLinks.filter((g) => !g.some((id) => linked.has(id.toUpperCase())));
  checks.push({ id: 'links', ok: missingLinks.length === 0, note: missingLinks.length === 0 ? 'Evidence linked.' : `Link the evidence: ${missingLinks.map((g) => g.join(' or ')).join('; ')}.` });

  const ok = checks.every((ch) => ch.ok);
  const explanation = ok
    ? 'Structure and links are complete. Compare your prose with the rubric; the model note is available on request.'
    : checks.filter((ch) => !ch.ok).map((ch) => ch.note).join(' ');
  return finish('handover', checks, explanation, ctx, misconception, ['soc.evidence.attach']);
}

export interface CaseGrade {
  caseId: string;
  activities: Partial<Record<Activity, SocGradeResult>>;
  outcome: GradeResult['outcome'];
  misconceptions: readonly MisconceptionCode[];
}

/** Grade every submitted activity. Outcome is `missed` if any activity missed, else `assisted` if assisted, else `success`. */
export function gradeCase(c: Case, key: EvaluatorKey, submission: CaseSubmission, ctx: GradeContext = {}): CaseGrade {
  const activities: Partial<Record<Activity, SocGradeResult>> = {};
  if (submission.discover) activities.discover = gradeDiscover(c, key, submission.discover, ctx);
  if (submission.investigate) activities.investigate = gradeInvestigate(c, key, submission.investigate, ctx);
  if (submission.decide) activities.decide = gradeDecide(c, key, submission.decide, ctx);
  if (submission.handover) activities.handover = gradeHandover(c, key, submission.handover, ctx);
  const results = Object.values(activities);
  const misconceptions = results.map((r) => r.misconception).filter((m): m is MisconceptionCode => m !== undefined);
  const outcome: GradeResult['outcome'] = results.some((r) => r.outcome === 'missed')
    ? 'missed'
    : results.some((r) => r.outcome === 'assisted')
      ? 'assisted'
      : 'success';
  return { caseId: c.id, activities, outcome, misconceptions };
}
