/**
 * Local review scheduler. Pure: `today` is always a parameter, randomness is seeded.
 *
 * Intervals: after successive independent successes on (or after) the due date the record moves
 * one step along `intervals` (1, 3, 7, 14, 30, 60 days by default; the last value repeats).
 * A first independent success schedules tomorrow. A missed or assisted attempt resets to step 0
 * and schedules tomorrow; the caller should offer a different case now. A voluntary retry on the
 * same day never advances twice. A reference lookup outside a challenge is not an attempt.
 *
 * States: introduced → guided (any assisted attempt) → demonstrated (N independent successes on
 * changed variants) → retained (an independent success on a fresh variant ≥ retentionMinDays later).
 * Achievements are never taken away by later misses.
 */
import type { AttemptOutcome, DateOnly, EvidenceMode, ProfileId, SkillId } from '../shared/types.ts';
import type {
  AttemptInput,
  DueItem,
  PlanOptions,
  PlannedItem,
  PlanReason,
  PoolEntry,
  Refresher,
  ReviewRecord,
  SchedulerConfig,
  SessionBudget,
} from './types.ts';
import { addDays, compareDates, daysBetween, seededShuffle } from './dates.ts';

export const DEFAULT_INTERVALS: readonly number[] = [1, 3, 7, 14, 30, 60];

export const DEFAULT_SCHEDULER_CONFIG: SchedulerConfig = {
  intervals: DEFAULT_INTERVALS,
  retentionMinDays: 7,
  successesForDemonstrated: 2,
};

/** Days without activity after which a short mixed refresher is offered. */
export const ABSENCE_DAYS = 30;

export const BUDGET_SIZES: Readonly<Record<SessionBudget, number>> = { one: 1, '5min': 5, '10min': 10 };

/** Which evidence mode to pick when several records exist for one (skill, profile). */
const EVIDENCE_PREFERENCE: Readonly<Record<EvidenceMode, number>> = { simulated: 0, observed: 1, 'self-report': 2 };

export function createRecord(skillId: SkillId, profile: ProfileId, evidence: EvidenceMode, today: DateOnly): ReviewRecord {
  return {
    skillId,
    profile,
    evidence,
    step: 0,
    due: today,
    last: null,
    lastOutcome: null,
    lastVariantId: null,
    misconception: null,
    state: 'introduced',
    independentSuccesses: 0,
    demonstratedOn: null,
  };
}

/** Interval (days) that follows reaching `step` (step ≥ 1). The last interval repeats forever. */
export function intervalForStep(step: number, intervals: readonly number[] = DEFAULT_INTERVALS): number {
  if (intervals.length === 0) return 1;
  const i = Math.min(Math.max(step, 1) - 1, intervals.length - 1);
  return intervals[i] ?? 1;
}

export function recordAttempt(
  record: ReviewRecord | null,
  attempt: AttemptInput,
  config: SchedulerConfig = DEFAULT_SCHEDULER_CONFIG,
): ReviewRecord {
  let base = record;
  if (!base) {
    if (!attempt.skillId || !attempt.profile || !attempt.evidence) {
      throw new Error('recordAttempt: skillId, profile and evidence are required when no record exists');
    }
    base = createRecord(attempt.skillId, attempt.profile, attempt.evidence, attempt.today);
  }
  const { today, variantId } = attempt;
  const assisted = attempt.assisted || attempt.outcome === 'assisted';
  const outcome: AttemptOutcome = assisted ? 'assisted' : attempt.outcome;

  if (outcome !== 'success') {
    return {
      ...base,
      step: 0,
      due: addDays(today, intervalForStep(1, config.intervals)),
      last: today,
      lastOutcome: outcome,
      lastVariantId: variantId,
      misconception: attempt.misconception ?? null,
      state: assisted && base.state === 'introduced' ? 'guided' : base.state,
      independentSuccesses: 0,
    };
  }

  // Independent success.
  const changedVariant = base.lastVariantId !== variantId;
  const sameDayRetry = base.last === today && base.lastOutcome === 'success';
  let { step, due } = base;
  if (!sameDayRetry && (base.last === null || compareDates(today, base.due) >= 0)) {
    step = base.step + 1;
    due = addDays(today, intervalForStep(step, config.intervals));
  }
  const independentSuccesses = changedVariant ? base.independentSuccesses + 1 : base.independentSuccesses;
  let { state, demonstratedOn } = base;
  if ((state === 'introduced' || state === 'guided') && independentSuccesses >= config.successesForDemonstrated) {
    state = 'demonstrated';
    demonstratedOn = today;
  } else if (
    state === 'demonstrated' &&
    demonstratedOn !== null &&
    changedVariant &&
    daysBetween(demonstratedOn, today) >= config.retentionMinDays
  ) {
    state = 'retained';
  }
  return {
    ...base,
    step,
    due,
    last: today,
    lastOutcome: 'success',
    lastVariantId: variantId,
    misconception: null,
    state,
    independentSuccesses,
    demonstratedOn,
  };
}

function pairKey(skillId: SkillId, profile: ProfileId): string {
  return `${skillId}\u0000${profile}`;
}

function preferRecord(a: ReviewRecord, b: ReviewRecord): number {
  const e = EVIDENCE_PREFERENCE[a.evidence] - EVIDENCE_PREFERENCE[b.evidence];
  if (e !== 0) return e;
  return compareDates(a.due, b.due);
}

function groupByPair(records: readonly ReviewRecord[]): Map<string, ReviewRecord[]> {
  const groups = new Map<string, ReviewRecord[]>();
  for (const r of records) {
    const key = pairKey(r.skillId, r.profile);
    const list = groups.get(key);
    if (list) list.push(r);
    else groups.set(key, [r]);
  }
  return groups;
}

/** Overdue days, clamped at 0 so a clock that moved backwards never yields negative values. */
export function overdueDays(record: ReviewRecord, today: DateOnly): number {
  return Math.max(0, daysBetween(record.due, today));
}

export function isDue(record: ReviewRecord, today: DateOnly): boolean {
  return compareDates(record.due, today) <= 0;
}

/**
 * At most one due item per (skill, profile), whatever the number of missed intervals or evidence
 * modes. Sorted most overdue first, then by skill and profile id.
 */
export function dueItems(records: readonly ReviewRecord[], today: DateOnly): DueItem[] {
  const out: DueItem[] = [];
  for (const group of groupByPair(records).values()) {
    const due = group.filter((r) => isDue(r, today)).sort(preferRecord);
    const pick = due[0];
    if (!pick) continue;
    out.push({ skillId: pick.skillId, profile: pick.profile, evidence: pick.evidence, due: pick.due, overdueDays: overdueDays(pick, today), record: pick });
  }
  return out.sort((a, b) => b.overdueDays - a.overdueDays || cmp(a.skillId, b.skillId) || cmp(a.profile, b.profile));
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

interface Candidate {
  entry: PoolEntry;
  record: ReviewRecord | null;
  last: DateOnly | null;
  overdue: number; // -1 when not due
  missed: boolean;
  requested: boolean;
  avoided: boolean;
}

function toPlanned(c: Candidate, reason: PlanReason): PlannedItem {
  return {
    skillId: c.entry.skillId,
    profile: c.entry.profile,
    track: c.entry.track,
    fundamental: c.entry.fundamental,
    evidence: c.record?.evidence ?? 'simulated',
    reason,
    due: c.record?.due ?? null,
    avoidVariantId: c.record?.lastVariantId ?? null,
    hideAnswer: true,
  };
}

function byLastThenId(a: Candidate, b: Candidate): number {
  if (a.last === null && b.last !== null) return -1;
  if (a.last !== null && b.last === null) return 1;
  if (a.last !== null && b.last !== null && a.last !== b.last) return compareDates(a.last, b.last);
  return cmp(a.entry.skillId, b.entry.skillId) || cmp(a.entry.profile, b.entry.profile);
}

function buildCandidates(records: readonly ReviewRecord[], pool: readonly PoolEntry[], opts: PlanOptions): Candidate[] {
  const f = opts.filters ?? {};
  const groups = groupByPair(records);
  const requested = new Set(opts.requested ?? []);
  const avoid = new Set(opts.avoid ?? []);
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const entry of pool) {
    const key = pairKey(entry.skillId, entry.profile);
    if (seen.has(key)) continue;
    seen.add(key);
    if (f.tracks && !f.tracks.includes(entry.track)) continue;
    if (f.profiles && !f.profiles.includes(entry.profile)) continue;
    if (f.basicsOnly && !entry.fundamental) continue;
    if (f.pinned && !f.pinned.includes(entry.skillId)) continue;
    const group = (groups.get(key) ?? []).slice().sort(preferRecord);
    const dueOnes = group.filter((r) => isDue(r, opts.today));
    const record = dueOnes[0] ?? group[0] ?? null;
    const missed = group.some((r) => r.lastOutcome === 'missed' || r.lastOutcome === 'assisted');
    if (f.mistakesOnly && !missed) continue;
    let last: DateOnly | null = null;
    for (const r of group) if (r.last && (last === null || compareDates(r.last, last) > 0)) last = r.last;
    out.push({
      entry,
      record,
      last,
      overdue: record && isDue(record, opts.today) ? overdueDays(record, opts.today) : -1,
      missed,
      requested: requested.has(entry.skillId),
      avoided: avoid.has(entry.skillId) || last === opts.today,
    });
  }
  return out;
}

/** Interleave an ordered list so consecutive items come from different tracks when possible. */
function interleaveByTrack<T extends { track: string }>(items: readonly T[]): T[] {
  const queues = new Map<string, T[]>();
  for (const it of items) {
    const q = queues.get(it.track);
    if (q) q.push(it);
    else queues.set(it.track, [it]);
  }
  const out: T[] = [];
  while (out.length < items.length) {
    for (const q of queues.values()) {
      const next = q.shift();
      if (next) out.push(next);
    }
  }
  return out;
}

/**
 * Plan a short session. Order: explicitly requested and previously missed → overdue → least recently
 * practised fundamentals → the rest. One slot is reserved for a rotating fundamental when the budget
 * allows (≥ 2). Items practised today or listed in `avoid` go last when alternatives exist. When
 * nothing is due the session is a fresh seeded mix across tracks. Deterministic for a given seed.
 */
export function planSession(records: readonly ReviewRecord[], pool: readonly PoolEntry[], opts: PlanOptions): PlannedItem[] {
  const size = BUDGET_SIZES[opts.budget];
  const candidates = buildCandidates(records, pool, opts);
  if (candidates.length === 0) return [];

  const priority = candidates.filter((c) => c.requested || c.missed).sort((a, b) => {
    if (a.requested !== b.requested) return a.requested ? -1 : 1;
    return b.overdue - a.overdue || byLastThenId(a, b);
  });
  const inPriority = new Set(priority);
  const overdue = candidates.filter((c) => !inPriority.has(c) && c.overdue >= 0).sort((a, b) => b.overdue - a.overdue || byLastThenId(a, b));
  const inOverdue = new Set(overdue);
  const nothingDue = priority.length === 0 && overdue.length === 0;

  let ordered: Array<{ c: Candidate; reason: PlanReason }>;
  if (nothingDue) {
    const fresh = interleaveByTrack(seededShuffle(candidates, opts.seed).map((c) => ({ c, reason: 'fresh' as PlanReason, track: c.entry.track })));
    ordered = fresh.map(({ c, reason }) => ({ c, reason }));
  } else {
    const rest = candidates.filter((c) => !inPriority.has(c) && !inOverdue.has(c));
    const fundamentals = rest.filter((c) => c.entry.fundamental).sort(byLastThenId);
    const others = rest.filter((c) => !c.entry.fundamental).sort(byLastThenId);
    ordered = [
      ...priority.map((c) => ({ c, reason: (c.requested ? 'requested' : 'missed') as PlanReason })),
      ...overdue.map((c) => ({ c, reason: 'overdue' as PlanReason })),
      ...fundamentals.map((c) => ({ c, reason: 'fundamental' as PlanReason })),
      ...others.map((c) => ({ c, reason: 'fresh' as PlanReason })),
    ];
  }
  // Avoid immediate repeats when alternatives exist: avoided items sink to the end (stable).
  ordered = [...ordered.filter((o) => !o.c.avoided), ...ordered.filter((o) => o.c.avoided)];

  const picked = ordered.slice(0, size);

  // Reserve one slot for a rotating fundamental when there is room.
  if (size >= 2) {
    const fundamentals = candidates.filter((c) => c.entry.fundamental).sort(byLastThenId);
    const unavoided = fundamentals.filter((c) => !c.avoided);
    const rotation = unavoided.length > 0 ? unavoided : fundamentals;
    if (rotation.length > 0) {
      const pickIndex = Math.abs(opts.seed >>> 0) % rotation.length;
      const rotating = rotation[pickIndex]!;
      if (!picked.some((o) => o.c === rotating)) {
        if (picked.length < size) picked.push({ c: rotating, reason: 'fundamental' });
        else picked[size - 1] = { c: rotating, reason: 'fundamental' };
      }
    }
  }
  return picked.map(({ c, reason }) => toPlanned(c, reason));
}

/** Most recent activity date across records, or null when there is no history. */
export function lastActivity(records: readonly ReviewRecord[]): DateOnly | null {
  let last: DateOnly | null = null;
  for (const r of records) if (r.last && (last === null || compareDates(r.last, last) > 0)) last = r.last;
  return last;
}

/**
 * After ≥ ABSENCE_DAYS without activity, a short mixed refresher (≤ 5 items, interleaved by track).
 * Records are not modified: previous achievements are preserved. Returns null otherwise.
 */
export function refresherAfterAbsence(
  records: readonly ReviewRecord[],
  pool: readonly PoolEntry[],
  today: DateOnly,
  seed = 0,
  absenceDays = ABSENCE_DAYS,
): Refresher | null {
  const last = lastActivity(records);
  if (last === null) return null;
  const daysAway = daysBetween(last, today);
  if (daysAway < absenceDays) return null;
  const items = interleaveByTrack(planSession(records, pool, { budget: '5min', today, seed }));
  return { daysAway, items };
}
