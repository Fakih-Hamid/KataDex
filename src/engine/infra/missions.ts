/**
 * Audit missions (module I10/I12) and their transfer variants.
 *
 * The mission object is what the UI shows in independent mode: it never
 * contains the expected answer. The evaluator in grade.ts holds the model
 * answer; `modelAnswer(mission)` exposes it separately for guided mode.
 */
import type { DateOnly, SkillId } from '../shared/types.ts';
import type { EvidenceItem, Fixture, SourceTag } from './types.ts';
import { EVIDENCE_REGISTER, LAB_FIXTURE } from './fixture.ts';
import { addDays, formatLongDate } from './time.ts';

export type Conclusion = 'cannot-confirm' | 'confirmed-tested' | 'restore-failed' | 'never-attempted' | 'no-finding';

export const CONCLUSIONS: readonly Conclusion[] = ['cannot-confirm', 'confirmed-tested', 'restore-failed', 'never-attempted', 'no-finding'];

export const CONCLUSION_LABELS: Readonly<Record<Conclusion, string>> = {
  'cannot-confirm': 'I cannot confirm that a restore was tested in the period',
  'confirmed-tested': 'A successful restore test is documented for the period',
  'restore-failed': 'A documented restore test in the period failed',
  'never-attempted': 'A restore was never attempted',
  'no-finding': 'No finding: the criterion does not apply or raises no exception',
};

export type ViewId = 'rack' | 'network' | 'virtualisation' | 'services' | 'evidence' | 'console';

export interface ViewTarget {
  view: ViewId;
  /** Object or console to open. */
  id: string;
}

export interface GuidedStep {
  step: number;
  target: ViewTarget;
  instruction: string;
  reason: string;
  /** The field the learner must read in that view. */
  fieldToInterpret: string;
  likelyMistake?: string;
}

export interface EntryPoint {
  label: string;
  target: ViewTarget;
}

export interface MissionScope {
  serviceId: string;
  guestId: string;
  assessmentDate: DateOnly;
  periodDays: 90;
}

export interface Mission {
  id: string;
  moduleId: 'I10' | 'I12';
  skillIds: readonly SkillId[];
  title: string;
  /** Always visible in the UI. */
  question: string;
  scope: MissionScope;
  criterionLabel: 'Local exercise criterion';
  criterion: string;
  /** Evidence available to this mission. Variants add or replace items. */
  evidence: readonly EvidenceItem[];
  evidenceIds: readonly string[];
  guidedRoute: readonly GuidedStep[];
  entryPoints: readonly EntryPoint[];
  alternativeRoute: string;
  variantSeed: number;
  /** Learner-facing reminder, shown in every mode. */
  reminders: readonly string[];
}

export interface Worksheet {
  scope: string;
  criterion: string;
  evidence: string;
  observation: string;
  limitation: string;
  impact: string;
  nextVerification: string;
  owner: string;
}

export interface MissionAnswer {
  attachedEvidence: readonly string[];
  conclusion: Conclusion;
  /** Free text, self-reviewed against LIMITATION_RUBRIC. Never stored. */
  limitation?: string;
  nextAction?: string;
  worksheet?: Worksheet;
}

export interface RubricItem {
  id: string;
  text: string;
}

/** Self-check rubric for the limitation statement. The engine does not score free text. */
export const LIMITATION_RUBRIC: readonly RubricItem[] = [
  { id: 'names-not-examined', text: 'Names what was not examined (other periods, other services, records outside the register).' },
  { id: 'register-completeness', text: 'States that the register makes no claim of completeness, so absence of a record is not proof of absence of a test.' },
  { id: 'no-overreach', text: 'Does not claim that the restore failed or was never attempted.' },
  { id: 'scoped-review', text: 'Calls this a scoped review, not an audit opinion or a certification.' },
];

/** Self-check rubric for the 30-second oral or written handover. */
export const HANDOVER_RUBRIC: readonly RubricItem[] = [
  { id: 'service-and-date', text: 'Names the service and the dated records (what succeeded, when).' },
  { id: 'what-the-report-covers', text: 'Says which machine the restore report actually concerns.' },
  { id: 'conclusion-in-scope', text: 'States the conclusion within the evidence (cannot confirm / confirmed / failed / no finding).' },
  { id: 'next-action', text: 'Ends with one next action and who should provide it.' },
  { id: 'under-30-seconds', text: 'Fits in about four sentences.' },
];

const VARIANT_SOURCE = (at: DateOnly): SourceTag => ({ doc: 'exercise-variant', at });

export type VariantKind = 'worked' | 'in-period-success' | 'expired-report' | 'failed-test' | 'scope-excluded';

export const VARIANT_KINDS: readonly VariantKind[] = ['worked', 'in-period-success', 'expired-report', 'failed-test', 'scope-excluded'];

const VARIANT_SUFFIX: Readonly<Record<VariantKind, string>> = {
  worked: 'a',
  'in-period-success': 'b',
  'expired-report': 'c',
  'failed-test': 'd',
  'scope-excluded': 'e',
};

export function variantKindOf(seed: number): VariantKind {
  const idx = Math.abs(Math.trunc(seed)) % VARIANT_KINDS.length;
  return VARIANT_KINDS[idx] ?? 'worked';
}

const ASSESSMENT_DATE: DateOnly = '2025-06-15';
const PERIOD_DAYS = 90;

/** In-period report date: between 7 and 76 days before the assessment date. */
export function inPeriodReportDate(seed: number, assessment: DateOnly = ASSESSMENT_DATE): DateOnly {
  return addDays(assessment, -(7 + (Math.abs(Math.trunc(seed)) % 70)));
}

/** Expired report date: between 91 and 150 days before the assessment date. */
export function expiredReportDate(seed: number, assessment: DateOnly = ASSESSMENT_DATE): DateOnly {
  return addDays(assessment, -(91 + (Math.abs(Math.trunc(seed)) % 60)));
}

const SKILLS_I10: readonly SkillId[] = ['infra.evidence.backup-vs-restore', 'infra.evidence.scoped-conclusion'];

function criterionFor(serviceName: string): string {
  return `Local exercise criterion: one documented successful restore test of ${serviceName} within the preceding ${PERIOD_DAYS} days.`;
}

function guidedRouteFor(guestId: string, hostId: string): readonly GuidedStep[] {
  return [
    {
      step: 1,
      target: { view: 'rack', id: hostId },
      instruction: `Select ${hostId} in the rack.`,
      reason: `The June inventory places ${guestId} on ${hostId}; starting from the host shows which guests share it.`,
      fieldToInterpret: 'Hosted guests list in the inspector',
      likelyMistake: `Looking for ${guestId} as a rack device. It is a guest and has no unit of its own.`,
    },
    {
      step: 2,
      target: { view: 'virtualisation', id: hostId },
      instruction: `Open the guest list of ${hostId}.`,
      reason: 'The inventory date and running state are read here, not guessed from the faceplate.',
      fieldToInterpret: 'Inventory date and state column',
    },
    {
      step: 3,
      target: { view: 'virtualisation', id: guestId },
      instruction: `Select ${guestId}.`,
      reason: 'Selection carries over to Services and Evidence, so the records you open are about this guest.',
      fieldToInterpret: 'Guest ID, OS and services',
    },
    {
      step: 4,
      target: { view: 'evidence', id: guestId },
      instruction: 'Compare the backup record and the snapshot record.',
      reason: 'Both are dated and both concern this guest, but neither is a restore test.',
      fieldToInterpret: 'Record kind (backup job / snapshot) and outcome',
      likelyMistake: 'Reading "completed successfully" on a backup job as proof that a restore works.',
    },
    {
      step: 5,
      target: { view: 'evidence', id: 'restore-report' },
      instruction: 'Open the restore report and read the service and dates.',
      reason: 'A restore report only satisfies the criterion for the machine it names, within the period.',
      fieldToInterpret: 'Subject (machine), date, outcome',
      likelyMistake: 'Accepting a report about another machine.',
    },
  ];
}

function entryPointsFor(serviceId: string, guestId: string, hostId: string): readonly EntryPoint[] {
  return [
    { label: 'Start at the rack', target: { view: 'rack', id: hostId } },
    { label: 'Start at the service inventory', target: { view: 'services', id: serviceId } },
    { label: 'Start at the evidence register', target: { view: 'evidence', id: guestId } },
  ];
}

const REMINDERS: readonly string[] = [
  'This is a scoped review against a local exercise criterion, not an audit opinion or a certification.',
  'Attach the records that bear on the question. A longer list is not a stronger conclusion.',
  'An absent document is not proof that a control failed.',
];

function base(kind: VariantKind, seed: number, fixture: Fixture): Omit<Mission, 'evidence' | 'evidenceIds'> & { evidence: EvidenceItem[] } {
  const guestId = kind === 'scope-excluded' ? 'VC-01' : 'FILE-01';
  const service = fixture.services.find((s) => s.guestIds.includes(guestId));
  if (!service) throw new Error(`No service for ${guestId}`);
  const inv = fixture.inventories.find((i) => i.at === ASSESSMENT_DATE) ?? fixture.inventories[0];
  const hostId = inv?.placements.find((p) => p.guestId === guestId)?.hostId ?? 'HV-02';
  return {
    id: `infra-i10-restore-${VARIANT_SUFFIX[kind]}`,
    moduleId: 'I10',
    skillIds: SKILLS_I10,
    title: `Has the restore of ${guestId} been tested?`,
    question: `Has the restore of ${guestId} (${service.name}) been tested within the ${PERIOD_DAYS} days preceding ${formatLongDate(ASSESSMENT_DATE)}?`,
    scope: { serviceId: service.id, guestId, assessmentDate: ASSESSMENT_DATE, periodDays: PERIOD_DAYS },
    criterionLabel: 'Local exercise criterion',
    criterion: criterionFor(`${guestId} (${service.name})`),
    evidence: [],
    guidedRoute: guidedRouteFor(guestId, hostId),
    entryPoints: entryPointsFor(service.id, guestId, hostId),
    alternativeRoute: `Open the Services view, select ${service.name}, then follow "Evidence" in the inspector.`,
    variantSeed: seed,
    reminders: REMINDERS,
  };
}

/** Builds the mission for a seed. Seeds 0–4 give the five canonical variants a–e. */
export function missionFromSeed(seed: number, fixture: Fixture = LAB_FIXTURE): Mission {
  const kind = variantKindOf(seed);
  const m = base(kind, seed, fixture);
  const register = [...EVIDENCE_REGISTER];
  const evidence: EvidenceItem[] = [];

  switch (kind) {
    case 'worked':
      evidence.push(...register);
      break;
    case 'in-period-success': {
      const date = inPeriodReportDate(seed);
      evidence.push(
        ...register,
        {
          id: 'E06',
          kind: 'restore-report',
          nature: 'supplied-test-result',
          date,
          subjectIds: ['FILE-01'],
          title: `Restore report, ${formatLongDate(date)}`,
          detail: 'Successful restore test of FILE-01 to an isolated network; share contents verified by the file services team.',
          outcome: 'success',
          source: VARIANT_SOURCE(date),
        },
        {
          id: 'E07',
          kind: 'register-statement',
          nature: 'interview-statement',
          date: ASSESSMENT_DATE,
          subjectIds: ['SVC-FILES'],
          title: 'Interview statement (fictional)',
          detail: 'The file services team states that restores are tested quarterly. A statement is not a test record.',
          source: VARIANT_SOURCE(ASSESSMENT_DATE),
        },
      );
      break;
    }
    case 'expired-report': {
      const date = expiredReportDate(seed);
      evidence.push(...register, {
        id: 'E06',
        kind: 'restore-report',
        nature: 'supplied-test-result',
        date,
        subjectIds: ['FILE-01'],
        title: `Restore report, ${formatLongDate(date)}`,
        detail: 'Successful restore test of FILE-01. Check the date against the assessment period.',
        outcome: 'success',
        source: VARIANT_SOURCE(date),
      });
      break;
    }
    case 'failed-test': {
      const date = inPeriodReportDate(seed);
      evidence.push(...register, {
        id: 'E06',
        kind: 'restore-report',
        nature: 'supplied-test-result',
        date,
        subjectIds: ['FILE-01'],
        title: `Restore report, ${formatLongDate(date)}`,
        detail: 'Restore test of FILE-01 failed: the restored share was missing the Reports folder. No later test is recorded.',
        outcome: 'failed',
        source: VARIANT_SOURCE(date),
      });
      break;
    }
    case 'scope-excluded': {
      evidence.push(
        {
          id: 'E01',
          kind: 'inventory',
          nature: 'supplied-record',
          date: ASSESSMENT_DATE,
          subjectIds: ['VC-01', 'HV-02'],
          title: 'Inventory dated 15 June 2025',
          detail: 'Places VC-01 on HV-02. The guest is running at capture time.',
          source: { doc: 'inventory-2025-06-15', at: ASSESSMENT_DATE },
        },
        {
          id: 'E08',
          kind: 'scope-statement',
          nature: 'supplied-record',
          date: '2025-04-01',
          subjectIds: ['VC-01', 'SVC-MGMT'],
          title: 'Backup scope statement, 1 April 2025',
          detail: 'VC-01 is excluded from the restore-test criterion. Recovery is by the documented redeploy procedure RP-03. The procedure exists; its execution is not recorded in the register.',
          source: VARIANT_SOURCE('2025-04-01'),
        },
        {
          id: 'E04',
          kind: 'restore-report',
          nature: 'supplied-test-result',
          date: '2025-06-10',
          subjectIds: ['WEB-01'],
          title: 'Restore report, 10 June 2025',
          detail: 'Successful restore test. The report refers to WEB-01 only.',
          outcome: 'success',
          source: { doc: 'backup-register', at: ASSESSMENT_DATE },
        },
        {
          id: 'E05',
          kind: 'register-statement',
          nature: 'register-statement',
          date: ASSESSMENT_DATE,
          subjectIds: ['SVC-MGMT', 'VC-01'],
          title: 'Evidence register statement',
          detail: 'The register contains no restore report for VC-01 in the scoped period. It makes no claim that all tests have been recorded.',
          source: { doc: 'backup-register', at: ASSESSMENT_DATE },
        },
      );
      break;
    }
    default:
      evidence.push(...register);
  }

  return { ...m, evidence, evidenceIds: evidence.map((e) => e.id) };
}

/** The five canonical missions (seeds 0–4). */
export const MISSIONS: readonly Mission[] = VARIANT_KINDS.map((_, i) => missionFromSeed(i));

export const WORKED_MISSION: Mission = MISSIONS[0] ?? missionFromSeed(0);

export function missionById(id: string): Mission | undefined {
  return MISSIONS.find((m) => m.id === id);
}
