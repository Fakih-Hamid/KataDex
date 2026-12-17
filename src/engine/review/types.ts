/**
 * Minimal local review records. One record per (skill, profile, evidence mode).
 * Only public IDs, date-only fields, an interval step, coarse outcomes and a misconception code.
 * Never queries, typed text, command history, traces or device identifiers.
 */
import type { AttemptOutcome, DateOnly, EvidenceMode, ProfileId, SkillId, TrackId } from '../shared/types.ts';

export type ReviewState = 'introduced' | 'guided' | 'demonstrated' | 'retained';

export interface ReviewRecord {
  skillId: SkillId;
  profile: ProfileId;
  evidence: EvidenceMode;
  /** Number of successive independent successes on due dates; 0 = not yet scheduled by success. */
  step: number;
  due: DateOnly;
  last: DateOnly | null;
  lastOutcome: AttemptOutcome | null;
  lastVariantId: string | null;
  misconception: string | null;
  state: ReviewState;
  /** Consecutive independent successes on changed variants (reset by a miss or an assisted attempt). */
  independentSuccesses: number;
  demonstratedOn: DateOnly | null;
}

export interface SchedulerConfig {
  /** Days after successive independent successes on due dates. The last value repeats forever. */
  intervals: readonly number[];
  /** Minimum days between demonstration and evidence of retention. */
  retentionMinDays: number;
  /** Independent successes on changed variants required for "demonstrated". */
  successesForDemonstrated: number;
}

export interface AttemptInput {
  outcome: AttemptOutcome;
  /** True when a hint, the model answer or a reference lookup happened inside the active challenge. */
  assisted: boolean;
  variantId: string;
  today: DateOnly;
  misconception?: string;
  /** Required when `record` is null; ignored (must match) otherwise. */
  skillId?: SkillId;
  profile?: ProfileId;
  evidence?: EvidenceMode;
}

export interface DueItem {
  skillId: SkillId;
  profile: ProfileId;
  evidence: EvidenceMode;
  due: DateOnly;
  /** Days past due, never negative (a clock moved backwards yields 0). */
  overdueDays: number;
  record: ReviewRecord;
}

export type SessionBudget = 'one' | '5min' | '10min';

export interface PoolEntry {
  skillId: SkillId;
  profile: ProfileId;
  fundamental: boolean;
  track: TrackId;
}

export interface SessionFilters {
  tracks?: readonly TrackId[];
  profiles?: readonly ProfileId[];
  basicsOnly?: boolean;
  /** "My essentials": restrict to these pinned skills. */
  pinned?: readonly SkillId[];
  /** "My mistakes": restrict to skills whose last attempt was missed or assisted. */
  mistakesOnly?: boolean;
}

export interface PlanOptions {
  budget: SessionBudget;
  filters?: SessionFilters;
  today: DateOnly;
  seed: number;
  /** Skills the learner explicitly asked to review again ("I want to see this again"). */
  requested?: readonly SkillId[];
  /** Skills just practised (e.g. the previous item); avoided when alternatives exist. */
  avoid?: readonly SkillId[];
}

export type PlanReason = 'requested' | 'missed' | 'overdue' | 'fundamental' | 'fresh';

export interface PlannedItem {
  skillId: SkillId;
  profile: ProfileId;
  track: TrackId;
  fundamental: boolean;
  evidence: EvidenceMode;
  reason: PlanReason;
  due: DateOnly | null;
  /** The variant used last time: the caller must pick a different one. */
  avoidVariantId: string | null;
  /** Always true in review: the answer stays hidden until the learner acts or asks. */
  hideAnswer: true;
}

export interface Refresher {
  /** Days since the last recorded activity. */
  daysAway: number;
  items: PlannedItem[];
}
