/**
 * Mission evaluator. Holds the model answer; the Mission object never does.
 * Grades the conclusion against the evidence in scope and the relevance of the
 * attached records. Never rewards more findings.
 */
import type { GradeResult } from '../shared/types.ts';
import type { EvidenceItem } from './types.ts';
import type { Conclusion, Mission, MissionAnswer } from './missions.ts';
import { daysBetween, formatLongDate } from './time.ts';

export type MissionMisconception =
  | 'backup-equals-restore'
  | 'exceeded-evidence'
  | 'wrong-machine-report'
  | 'more-findings-not-better'
  | 'expired-report-accepted'
  | 'failed-test-ignored'
  | 'scope-ignored'
  | 'overlooked-report';

export interface ModelAnswer {
  conclusion: Conclusion;
  /** Records that decide the conclusion; at least one must be attached. */
  decisiveEvidence: readonly string[];
  /** Records that support the handover without deciding it. */
  supportingEvidence: readonly string[];
  /** Records in scope that bear on the question (decisive + supporting). */
  relevantEvidence: readonly string[];
  /** Records present but not bearing on the question (distractors). */
  irrelevantEvidence: readonly string[];
  /** Records that only locate the guest. Neutral. */
  contextualEvidence: readonly string[];
  /** Model handover, English, about four sentences. */
  handover: string;
  limitation: string;
  nextAction: string;
}

export interface GradeDetails {
  relevantEvidence: readonly string[];
  irrelevantEvidence: readonly string[];
  missing: readonly string[];
  misconception?: MissionMisconception;
  /** Per attached ID: why it is or is not relevant. */
  notes: Readonly<Record<string, string>>;
}

export interface MissionGrade extends GradeResult {
  details: GradeDetails;
}

interface Classified {
  inPeriodSuccess: EvidenceItem[];
  inPeriodFailed: EvidenceItem[];
  expiredReports: EvidenceItem[];
  otherMachineReports: EvidenceItem[];
  backups: EvidenceItem[];
  snapshots: EvidenceItem[];
  statements: EvidenceItem[];
  scopeStatements: EvidenceItem[];
  inventories: EvidenceItem[];
}

function classify(mission: Mission): Classified {
  const { guestId, assessmentDate, periodDays, serviceId } = mission.scope;
  const about = (e: EvidenceItem): boolean => e.subjectIds.includes(guestId) || e.subjectIds.includes(serviceId);
  const c: Classified = { inPeriodSuccess: [], inPeriodFailed: [], expiredReports: [], otherMachineReports: [], backups: [], snapshots: [], statements: [], scopeStatements: [], inventories: [] };
  for (const e of mission.evidence) {
    switch (e.kind) {
      case 'restore-report': {
        if (!about(e)) {
          c.otherMachineReports.push(e);
          break;
        }
        const age = daysBetween(e.date, assessmentDate);
        if (age < 0 || age > periodDays) c.expiredReports.push(e);
        else if (e.outcome === 'failed') c.inPeriodFailed.push(e);
        else c.inPeriodSuccess.push(e);
        break;
      }
      case 'backup-job':
        if (about(e)) c.backups.push(e);
        break;
      case 'snapshot':
        if (about(e)) c.snapshots.push(e);
        break;
      case 'register-statement':
        c.statements.push(e);
        break;
      case 'scope-statement':
        if (about(e)) c.scopeStatements.push(e);
        break;
      case 'inventory':
        c.inventories.push(e);
        break;
      default:
        break;
    }
  }
  return c;
}

const ids = (items: readonly EvidenceItem[]): string[] => items.map((e) => e.id);

/** The expected answer for a mission. Kept out of the Mission object on purpose. */
export function modelAnswer(mission: Mission): ModelAnswer {
  const c = classify(mission);
  const { guestId, periodDays } = mission.scope;
  const registerStatements = c.statements.filter((s) => s.nature === 'register-statement');
  const interviews = c.statements.filter((s) => s.nature === 'interview-statement');
  const backup = c.backups[0];
  const backupSentence = backup ? `The ${guestId} backup succeeded on ${formatLongDate(backup.date)}.` : `No backup job for ${guestId} is in the register.`;
  const otherReport = c.otherMachineReports[0];
  const otherSentence = otherReport ? `The restore report provided concerns ${otherReport.subjectIds.join(', ')}.` : '';
  const owner = mission.evidence.length > 0 ? 'the file services team' : 'the service owner';

  if (c.scopeStatements.length > 0 && c.inPeriodSuccess.length === 0 && c.inPeriodFailed.length === 0) {
    const scope = c.scopeStatements[0]!;
    return {
      conclusion: 'no-finding',
      decisiveEvidence: [scope.id],
      supportingEvidence: ids(registerStatements),
      relevantEvidence: [scope.id, ...ids(registerStatements)],
      irrelevantEvidence: ids([...c.otherMachineReports, ...c.snapshots, ...interviews]),
      contextualEvidence: ids(c.inventories),
      handover: `The scope statement dated ${formatLongDate(scope.date)} excludes ${guestId} from the restore-test criterion and names a redeploy procedure. The register holds no restore report for ${guestId}, which is consistent with that exclusion. Under this criterion I have no finding to report. I would ask the platform team for the last dated execution of the redeploy procedure, which the register does not contain.`,
      limitation: 'The redeploy procedure is documented but its execution is not evidenced in the register; this review does not assess whether the procedure works.',
      nextAction: 'Request the dated record of the last redeploy exercise from the platform team.',
    };
  }
  if (c.inPeriodFailed.length > 0 && c.inPeriodSuccess.length === 0) {
    const failed = c.inPeriodFailed[0]!;
    return {
      conclusion: 'restore-failed',
      decisiveEvidence: [failed.id],
      supportingEvidence: ids([...c.backups, ...registerStatements]),
      relevantEvidence: [failed.id, ...ids([...c.backups, ...registerStatements])],
      irrelevantEvidence: ids([...c.otherMachineReports, ...c.snapshots, ...interviews]),
      contextualEvidence: ids(c.inventories),
      handover: `${backupSentence} The restore test of ${guestId} dated ${formatLongDate(failed.date)} is documented as failed, and no later test is recorded. The criterion is therefore not met for the period: the one documented test did not succeed. I would ask ${owner} for the corrective action and a dated re-test.`,
      limitation: 'The register makes no claim of completeness; a later successful test could exist outside the supplied records.',
      nextAction: 'Request the corrective action record and a dated successful re-test.',
    };
  }
  if (c.inPeriodSuccess.length > 0) {
    const ok = c.inPeriodSuccess[0]!;
    return {
      conclusion: 'confirmed-tested',
      decisiveEvidence: [ok.id],
      supportingEvidence: ids(c.backups),
      relevantEvidence: [ok.id, ...ids(c.backups)],
      irrelevantEvidence: ids([...c.otherMachineReports, ...c.snapshots, ...interviews, ...registerStatements]),
      contextualEvidence: ids(c.inventories),
      handover: `${backupSentence} The restore report dated ${formatLongDate(ok.date)} concerns ${guestId}, falls within the ${periodDays}-day period and documents a successful test. The local criterion is met for the period. ${otherReport ? `The ${otherReport.subjectIds.join(', ')} report is not needed for this question.` : ''}`.trim(),
      limitation: 'One test on one date is evidenced; this says nothing about other periods or about the restore of other services.',
      nextAction: 'Note the next due date for a restore test and the owner responsible.',
    };
  }
  // No valid in-period report: cannot confirm (worked case and expired-report variant).
  const expired = c.expiredReports[0];
  const decisive = [...ids(c.otherMachineReports), ...ids(registerStatements), ...ids(c.expiredReports)];
  const expiredSentence = expired ? `The ${guestId} restore report dated ${formatLongDate(expired.date)} is older than ${periodDays} days and falls outside the period.` : '';
  return {
    conclusion: 'cannot-confirm',
    decisiveEvidence: decisive,
    supportingEvidence: ids(c.backups),
    relevantEvidence: [...decisive, ...ids(c.backups)],
    irrelevantEvidence: ids([...c.snapshots, ...interviews]),
    contextualEvidence: ids(c.inventories),
    handover: [backupSentence, otherSentence, expiredSentence, `I therefore cannot confirm that a ${guestId} restore was tested during the period.`, `I would request the dated report for ${guestId}.`].filter((s) => s.length > 0).join(' '),
    limitation: `The register makes no claim of completeness: a ${guestId} restore report could exist and not be recorded. I do not conclude that the restore failed or was never attempted.`,
    nextAction: `Request the dated restore report for ${guestId} from ${owner}.`,
  };
}

export interface GradeContext {
  assisted: boolean;
}

function explanationFor(code: MissionMisconception, mission: Mission, model: ModelAnswer): string {
  const g = mission.scope.guestId;
  switch (code) {
    case 'backup-equals-restore':
      return `A completed backup job (and a snapshot) shows that a copy or a disk state exists. Neither shows that data can be brought back. Only a documented restore test of ${g} answers the question.`;
    case 'wrong-machine-report':
      return `The restore report you relied on names another machine. A report about a different machine cannot satisfy the criterion for ${g}.`;
    case 'exceeded-evidence':
      return `The records do not show that the restore of ${g} failed or was never attempted; the register makes no claim of completeness. The evidence supports "${model.conclusion}" only.`;
    case 'expired-report-accepted':
      return `The ${g} restore report is dated outside the ${mission.scope.periodDays}-day period before ${formatLongDate(mission.scope.assessmentDate)}. It does not meet the local criterion.`;
    case 'failed-test-ignored':
      return `A restore test of ${g} is documented in the period, and its outcome is "failed". The criterion asks for a successful test.`;
    case 'scope-ignored':
      return `The scope statement excludes ${g} from this criterion. The right conclusion under the criterion is "no finding", with the limitation that the redeploy procedure's execution is not evidenced.`;
    case 'overlooked-report':
      return `A dated restore report for ${g} is in the register and falls within the period. "Cannot confirm" understates what the records show; read the report's subject, date and outcome.`;
    case 'more-findings-not-better':
      return 'You attached records that do not bear on the question. Relevance is the skill being practised: a longer evidence list is not a stronger conclusion.';
    default:
      return '';
  }
}

export function gradeMission(mission: Mission, answer: MissionAnswer, context: GradeContext): MissionGrade {
  const model = modelAnswer(mission);
  const skillId = mission.skillIds[0] ?? 'infra.evidence.scoped-conclusion';
  const attached = [...new Set(answer.attachedEvidence)].filter((id) => mission.evidenceIds.includes(id));
  const relevant = attached.filter((id) => model.relevantEvidence.includes(id));
  const irrelevant = attached.filter((id) => model.irrelevantEvidence.includes(id));
  const missing = model.decisiveEvidence.filter((id) => !attached.includes(id));
  const decisiveAttached = model.decisiveEvidence.some((id) => attached.includes(id));
  const attachedEverything = mission.evidenceIds.length > 1 && mission.evidenceIds.every((id) => attached.includes(id));

  const notes: Record<string, string> = {};
  for (const id of attached) {
    const e = mission.evidence.find((x) => x.id === id);
    if (!e) continue;
    if (model.decisiveEvidence.includes(id)) notes[id] = 'Decides the conclusion.';
    else if (model.supportingEvidence.includes(id)) notes[id] = 'Supports the handover; does not decide it.';
    else if (model.contextualEvidence.includes(id)) notes[id] = 'Locates the guest only.';
    else notes[id] = e.kind === 'snapshot' ? 'Present, but a snapshot is not a restore test.' : e.nature === 'interview-statement' ? 'A statement, not a test record.' : 'Does not bear on the question.';
  }

  const c = classify(mission);
  let misconception: MissionMisconception | undefined;
  const chosen = answer.conclusion;

  if (chosen !== model.conclusion) {
    if (chosen === 'never-attempted' || (chosen === 'restore-failed' && c.inPeriodFailed.length === 0)) misconception = 'exceeded-evidence';
    else if (chosen === 'confirmed-tested') {
      if (c.inPeriodFailed.length > 0) misconception = 'failed-test-ignored';
      else if (attached.some((id) => ids(c.otherMachineReports).includes(id))) misconception = 'wrong-machine-report';
      else if (attached.some((id) => ids(c.expiredReports).includes(id))) misconception = 'expired-report-accepted';
      else misconception = 'backup-equals-restore';
    } else if (model.conclusion === 'no-finding') misconception = 'scope-ignored';
    else if (chosen === 'no-finding') misconception = 'exceeded-evidence';
    else if (chosen === 'cannot-confirm' && (model.conclusion === 'confirmed-tested' || model.conclusion === 'restore-failed')) misconception = 'overlooked-report';
  } else if (irrelevant.length >= 2 || attachedEverything) {
    misconception = 'more-findings-not-better';
  }

  const details: GradeDetails = { relevantEvidence: relevant, irrelevantEvidence: irrelevant, missing, notes };
  if (misconception) details.misconception = misconception;

  if (misconception) {
    const result: MissionGrade = { skillId, outcome: 'missed', explanation: explanationFor(misconception, mission, model), misconception, methodDemonstrated: false, details };
    return result;
  }
  if (!decisiveAttached) {
    return {
      skillId,
      outcome: 'missed',
      explanation: `The conclusion is right, but the attached evidence does not support it. Attach the record that decides it: ${model.decisiveEvidence.join(', ')}.`,
      methodDemonstrated: false,
      details,
    };
  }
  const outcome = context.assisted ? 'assisted' : 'success';
  const extras = irrelevant.length === 1 ? ` ${irrelevant[0]} was attached but does not bear on the question (${notes[irrelevant[0]!] ?? ''}).` : '';
  return {
    skillId,
    outcome,
    explanation: `Conclusion within the evidence: "${model.conclusion}". Decisive record(s) attached: ${model.decisiveEvidence.filter((id) => attached.includes(id)).join(', ')}.${extras}`,
    methodDemonstrated: true,
    details,
  };
}

/** Which rubric items a worksheet fills (presence only; free text is never scored). */
export function worksheetCompleteness(answer: MissionAnswer): { filled: readonly string[]; empty: readonly string[] } {
  const ws = answer.worksheet;
  const fields = ['scope', 'criterion', 'evidence', 'observation', 'limitation', 'impact', 'nextVerification', 'owner'] as const;
  if (!ws) return { filled: [], empty: [...fields] };
  const filled = fields.filter((f) => ws[f].trim().length > 0);
  const empty = fields.filter((f) => ws[f].trim().length === 0);
  return { filled, empty };
}
