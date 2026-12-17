import { describe, expect, it } from 'vitest';
import {
  ABSENCE_DAYS,
  DEFAULT_INTERVALS,
  createRecord,
  dueItems,
  intervalForStep,
  planSession,
  recordAttempt,
  refresherAfterAbsence,
} from './scheduler.ts';
import type { PoolEntry, ReviewRecord } from './types.ts';
import { addDays, daysBetween, isDateOnly, seededShuffle } from './dates.ts';

const T0 = '2026-03-01';
const base = { skillId: 'terminal.nav.parent', profile: 'linux-bash', evidence: 'simulated' } as const;

function success(rec: ReviewRecord | null, today: string, variantId = 'v1'): ReviewRecord {
  return recordAttempt(rec, { ...base, outcome: 'success', assisted: false, variantId, today });
}

const pool: PoolEntry[] = [
  { skillId: 'terminal.nav.parent', profile: 'linux-bash', fundamental: true, track: 'terminal' },
  { skillId: 'terminal.nav.where', profile: 'linux-bash', fundamental: true, track: 'terminal' },
  { skillId: 'terminal.history.recall', profile: 'linux-bash', fundamental: true, track: 'terminal' },
  { skillId: 'terminal.list.one-per-line', profile: 'linux-bash', fundamental: false, track: 'terminal' },
  { skillId: 'keyboard.select.word-back', profile: 'macos', fundamental: true, track: 'keyboard' },
  { skillId: 'keyboard.vim.undo', profile: 'macos', fundamental: true, track: 'keyboard' },
  { skillId: 'trackpad.windows.overview', profile: 'windows11', fundamental: true, track: 'trackpad' },
  { skillId: 'trackpad.gestures.two-finger', profile: 'windows11', fundamental: false, track: 'trackpad' },
  { skillId: 'infra.locate.service-host', profile: 'infra-lab', fundamental: true, track: 'infra' },
  { skillId: 'soc.concept.event-alert-case', profile: 'soc-lab', fundamental: true, track: 'soc' },
  { skillId: 'soc.triage.first-choice', profile: 'soc-lab', fundamental: false, track: 'soc' },
];

describe('dates', () => {
  it('adds and diffs date-only strings without time zones', () => {
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(daysBetween('2026-03-01', '2026-05-30')).toBe(90);
    expect(isDateOnly('2026-02-30')).toBe(false);
    expect(isDateOnly('2026-02-28')).toBe(true);
  });
  it('seeded shuffle is deterministic', () => {
    expect(seededShuffle([1, 2, 3, 4, 5], 42)).toEqual(seededShuffle([1, 2, 3, 4, 5], 42));
    expect(seededShuffle([1, 2, 3, 4, 5], 42)).not.toEqual(seededShuffle([1, 2, 3, 4, 5], 7));
  });
});

describe('recordAttempt', () => {
  it('new learner: first independent success schedules tomorrow (step 0 → 1)', () => {
    const r = success(null, T0);
    expect(r.step).toBe(1);
    expect(r.due).toBe('2026-03-02');
    expect(r.last).toBe(T0);
    expect(r.lastOutcome).toBe('success');
    expect(r.state).toBe('introduced');
    expect(r.independentSuccesses).toBe(1);
  });
  it('successive successes on due dates follow 1, 3, 7, 14, 30, 60 and then repeat 60', () => {
    let r = success(null, T0, 'a');
    let day = r.due;
    const expected = DEFAULT_INTERVALS.slice(1).concat([60, 60]);
    for (const [i, interval] of expected.entries()) {
      r = success(r, day, `v${i}`);
      expect(daysBetween(day, r.due)).toBe(interval);
      day = r.due;
    }
    expect(intervalForStep(99)).toBe(60);
  });
  it('a success after the due date counts from the actual review date', () => {
    const r1 = success(null, T0, 'a');
    const late = addDays(r1.due, 10);
    const r2 = success(r1, late, 'b');
    expect(r2.step).toBe(2);
    expect(r2.due).toBe(addDays(late, 3));
  });
  it('same-day retry does not advance twice', () => {
    const r1 = success(null, T0, 'a');
    const r2 = success(r1, T0, 'b');
    expect(r2.step).toBe(1);
    expect(r2.due).toBe(r1.due);
    expect(r2.lastVariantId).toBe('b');
  });
  it('a success before the due date keeps the schedule', () => {
    let r = success(null, T0, 'a');
    r = success(r, r.due, 'b'); // step 2, due +3
    const early = addDays(r.last!, 1);
    const r3 = success(r, early, 'c');
    expect(r3.step).toBe(2);
    expect(r3.due).toBe(r.due);
  });
  it('missed attempt resets to step 0, schedules tomorrow and records the misconception', () => {
    let r = success(null, T0, 'a');
    r = success(r, r.due, 'b');
    const missed = recordAttempt(r, { outcome: 'missed', assisted: false, variantId: 'c', today: '2026-03-10', misconception: 'confused-parent-with-previous' });
    expect(missed.step).toBe(0);
    expect(missed.due).toBe('2026-03-11');
    expect(missed.lastOutcome).toBe('missed');
    expect(missed.misconception).toBe('confused-parent-with-previous');
    expect(missed.independentSuccesses).toBe(0);
  });
  it('assisted attempt resets and marks the record guided', () => {
    const r = recordAttempt(null, { ...base, outcome: 'success', assisted: true, variantId: 'a', today: T0 });
    expect(r.lastOutcome).toBe('assisted');
    expect(r.state).toBe('guided');
    expect(r.step).toBe(0);
    expect(r.due).toBe('2026-03-02');
  });
  it('a success on the same day as a miss does not advance, still due tomorrow', () => {
    const missed = recordAttempt(null, { ...base, outcome: 'missed', assisted: false, variantId: 'a', today: T0 });
    const retry = success(missed, T0, 'b');
    expect(retry.step).toBe(0);
    expect(retry.due).toBe('2026-03-02');
    expect(retry.lastOutcome).toBe('success');
  });
  it('demonstrated after two successes on different variants, not on the same variant', () => {
    let same = success(null, T0, 'a');
    same = success(same, same.due, 'a');
    expect(same.state).toBe('introduced');
    expect(same.independentSuccesses).toBe(1);

    let diff = success(null, T0, 'a');
    diff = success(diff, diff.due, 'b');
    expect(diff.state).toBe('demonstrated');
    expect(diff.demonstratedOn).toBe('2026-03-02');
  });
  it('retained only ≥ 7 days after demonstration on a fresh variant', () => {
    let r = success(null, T0, 'a');
    r = success(r, r.due, 'b'); // demonstrated 03-02
    const tooSoon = success(r, '2026-03-05', 'c');
    expect(tooSoon.state).toBe('demonstrated');
    const sameVariant = success(tooSoon, '2026-03-20', 'c');
    expect(sameVariant.state).toBe('demonstrated');
    const fresh = success(tooSoon, '2026-03-20', 'd');
    expect(fresh.state).toBe('retained');
  });
  it('achievements are preserved after a later miss', () => {
    let r = success(null, T0, 'a');
    r = success(r, r.due, 'b');
    const missed = recordAttempt(r, { outcome: 'missed', assisted: false, variantId: 'c', today: '2026-03-10' });
    expect(missed.state).toBe('demonstrated');
  });
  it('requires identity when creating a record', () => {
    expect(() => recordAttempt(null, { outcome: 'success', assisted: false, variantId: 'a', today: T0 })).toThrow();
  });
  it('local date moving backwards does not crash and never yields negative overdue', () => {
    const r = success(null, '2026-03-10', 'a'); // due 03-11
    const back = success(r, '2026-03-05', 'b'); // clock went back: before due → no advance
    expect(back.step).toBe(1);
    expect(dueItems([r], '2026-03-05')).toEqual([]);
    expect(dueItems([{ ...r, due: '2026-03-01' }], '2026-02-20')).toEqual([]);
    const due = dueItems([{ ...r, due: '2026-03-01' }], '2026-03-01');
    expect(due[0]?.overdueDays).toBe(0);
  });
});

describe('dueItems', () => {
  it('return after 90 days: one due item per (skill, profile), preferring the simulated evidence', () => {
    const start = '2026-01-01';
    const records: ReviewRecord[] = [];
    for (const p of pool.slice(0, 4)) {
      for (const evidence of ['self-report', 'simulated', 'observed'] as const) {
        records.push(recordAttempt(null, { skillId: p.skillId, profile: p.profile, evidence, outcome: 'success', assisted: false, variantId: 'a', today: start }));
      }
    }
    const today = addDays(start, 90);
    const due = dueItems(records, today);
    expect(due).toHaveLength(4);
    for (const d of due) {
      expect(d.evidence).toBe('simulated');
      expect(d.overdueDays).toBe(89);
    }
    const refresher = refresherAfterAbsence(records, pool, today, 1);
    expect(refresher?.daysAway).toBe(90);
    expect(refresher?.items.length).toBeGreaterThan(0);
    expect(refresher?.items.length).toBeLessThanOrEqual(5);
    // Achievements untouched: the function is pure.
    expect(records.every((r) => r.step === 1)).toBe(true);
  });
  it('no refresher without history or after a short gap', () => {
    expect(refresherAfterAbsence([], pool, T0)).toBeNull();
    const r = success(null, T0);
    expect(refresherAfterAbsence([r], pool, addDays(T0, ABSENCE_DAYS - 1))).toBeNull();
    expect(refresherAfterAbsence([r], pool, addDays(T0, ABSENCE_DAYS))).not.toBeNull();
  });
});

describe('planSession', () => {
  it('experienced visitor with no history gets a fresh mixed session within budget', () => {
    const plan = planSession([], pool, { budget: '5min', today: T0, seed: 3 });
    expect(plan).toHaveLength(5);
    expect(new Set(plan.map((p) => p.track)).size).toBeGreaterThan(1);
    expect(plan.every((p) => p.hideAnswer)).toBe(true);
    expect(plan.some((p) => p.fundamental)).toBe(true);
  });
  it('budgets map to 1 / 5 / 10 items, bounded by the pool', () => {
    expect(planSession([], pool, { budget: 'one', today: T0, seed: 1 })).toHaveLength(1);
    expect(planSession([], pool, { budget: '5min', today: T0, seed: 1 })).toHaveLength(5);
    expect(planSession([], pool, { budget: '10min', today: T0, seed: 1 })).toHaveLength(10);
    expect(planSession([], pool.slice(0, 2), { budget: '10min', today: T0, seed: 1 })).toHaveLength(2);
  });
  it('is deterministic for a seed and varies with it', () => {
    const a = planSession([], pool, { budget: '5min', today: T0, seed: 11 });
    const b = planSession([], pool, { budget: '5min', today: T0, seed: 11 });
    const c = planSession([], pool, { budget: '10min', today: T0, seed: 12 });
    expect(a).toEqual(b);
    expect(c.map((p) => p.skillId)).not.toEqual(planSession([], pool, { budget: '10min', today: T0, seed: 13 }).map((p) => p.skillId));
  });
  it('orders requested and missed, then overdue, then least recently practised fundamentals', () => {
    const records: ReviewRecord[] = [
      // missed yesterday → due today
      recordAttempt(null, { skillId: 'terminal.nav.where', profile: 'linux-bash', evidence: 'simulated', outcome: 'missed', assisted: false, variantId: 'a', today: '2026-02-28' }),
      // overdue by 20 days
      { ...success(null, '2026-02-01', 'a'), skillId: 'keyboard.vim.undo', profile: 'macos' },
      // practised today → due tomorrow, and an immediate repeat to avoid
      { ...success(null, T0, 'a'), skillId: 'soc.concept.event-alert-case', profile: 'soc-lab' },
    ];
    const plan = planSession(records, pool, { budget: '10min', today: T0, seed: 5, requested: ['infra.locate.service-host'] });
    expect(plan[0]).toMatchObject({ skillId: 'infra.locate.service-host', reason: 'requested' });
    expect(plan[1]).toMatchObject({ skillId: 'terminal.nav.where', reason: 'missed', avoidVariantId: 'a' });
    expect(plan[2]).toMatchObject({ skillId: 'keyboard.vim.undo', reason: 'overdue' });
    expect(plan[3]?.fundamental).toBe(true);
    expect(plan[3]?.reason).toBe('fundamental');
    // The item practised today sinks to the end or out of the budget (alternatives exist).
    expect(plan.slice(0, -1).some((p) => p.skillId === 'soc.concept.event-alert-case')).toBe(false);
  });
  it('reserves a slot for a rotating fundamental when there is room', () => {
    const nonFundamentalPool: PoolEntry[] = [
      ...pool.filter((p) => !p.fundamental),
      ...[1, 2, 3, 4].map((n) => ({ skillId: `terminal.extra.skill-${n}`, profile: 'linux-bash' as const, fundamental: false, track: 'terminal' as const })),
    ];
    const records = nonFundamentalPool.map((p) => ({ ...success(null, '2026-01-01', 'a'), skillId: p.skillId, profile: p.profile }));
    const withFundamentals = [...nonFundamentalPool, pool[0]!, pool[1]!];
    const plan = planSession(records, withFundamentals, { budget: '5min', today: T0, seed: 2 });
    expect(plan.filter((p) => p.reason === 'fundamental')).toHaveLength(1);
    const one = planSession(records, withFundamentals, { budget: 'one', today: T0, seed: 2 });
    expect(one).toHaveLength(1);
    expect(one[0]?.reason).toBe('overdue');
    // Rotation: a different seed can pick a different fundamental.
    const picks = new Set([2, 3, 4, 5].map((seed) => planSession(records, withFundamentals, { budget: '5min', today: T0, seed }).find((p) => p.reason === 'fundamental')?.skillId));
    expect(picks.size).toBe(2);
  });
  it('avoids immediate repeats when alternatives exist', () => {
    const practisedToday = { ...success(null, T0, 'a'), skillId: 'terminal.nav.parent' };
    const plan = planSession([practisedToday], pool, { budget: 'one', today: T0, seed: 1, avoid: ['terminal.nav.where'] });
    expect(plan[0]?.skillId).not.toBe('terminal.nav.parent');
    expect(plan[0]?.skillId).not.toBe('terminal.nav.where');
    // With a single candidate, the repeat is still offered rather than nothing.
    const only = planSession([practisedToday], pool.slice(0, 1), { budget: 'one', today: T0, seed: 1 });
    expect(only).toHaveLength(1);
  });
  it('no due items → a fresh mixed set, no forced waiting', () => {
    const records = pool.map((p) => ({ ...success(null, T0, 'a'), skillId: p.skillId, profile: p.profile }));
    const plan = planSession(records, pool, { budget: '5min', today: T0, seed: 9 });
    expect(plan).toHaveLength(5);
    expect(plan.every((p) => p.reason === 'fresh' || p.reason === 'fundamental')).toBe(true);
  });
  it('keeps the mix within filters', () => {
    const plan = planSession([], pool, { budget: '10min', today: T0, seed: 1, filters: { tracks: ['soc'], basicsOnly: true } });
    expect(plan.map((p) => p.skillId)).toEqual(['soc.concept.event-alert-case']);
    const pinned = planSession([], pool, { budget: '10min', today: T0, seed: 1, filters: { pinned: ['keyboard.vim.undo', 'infra.locate.service-host'] } });
    expect(pinned.map((p) => p.skillId).sort()).toEqual(['infra.locate.service-host', 'keyboard.vim.undo']);
    const missed = recordAttempt(null, { skillId: 'trackpad.gestures.two-finger', profile: 'windows11', evidence: 'simulated', outcome: 'missed', assisted: false, variantId: 'a', today: '2026-02-20' });
    const mistakes = planSession([missed], pool, { budget: '10min', today: T0, seed: 1, filters: { mistakesOnly: true } });
    expect(mistakes.map((p) => p.skillId)).toEqual(['trackpad.gestures.two-finger']);
    expect(planSession([], pool, { budget: '10min', today: T0, seed: 1, filters: { profiles: ['kde'] } })).toEqual([]);
  });
  it('createRecord starts due today, unscheduled by success', () => {
    const r = createRecord('terminal.nav.parent', 'linux-bash', 'simulated', T0);
    expect(r.step).toBe(0);
    expect(r.due).toBe(T0);
    expect(r.state).toBe('introduced');
  });
});
