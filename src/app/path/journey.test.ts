import { describe, expect, it } from 'vitest';
import type { ReviewRecord } from '@/engine/review/types';
import { buildJourney, stageAfter, viewJourney } from './journey';

const prefs = { shellProfile: 'linux-bash', desktopProfile: 'macos' } as const;

function rec(skillId: string, profile: string): ReviewRecord {
  return {
    skillId, profile, evidence: 'observed', step: 1, due: '2026-12-20', last: '2026-12-15', lastOutcome: 'success',
    lastVariantId: null, misconception: null, state: 'demonstrated', independentSuccesses: 1, demonstratedOn: '2026-12-15',
  } as ReviewRecord;
}

describe('journey', () => {
  const worlds = buildJourney(prefs);

  it('lists seven worlds in path order, each with playable stages', () => {
    expect(worlds.map((w) => w.id)).toEqual(['terminal', 'keyboard', 'trackpad', 'python', 'sql', 'infra', 'soc']);
    for (const w of worlds) {
      expect(w.stages.length, w.id).toBeGreaterThan(0);
      for (const s of w.stages) expect(s.skills.length, s.id).toBeGreaterThan(0);
    }
    const ids = worlds.flatMap((w) => w.stages.map((s) => s.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('the terminal world starts with the beginner basics: moving between folders', () => {
    expect(worlds[0]!.stages[0]!.id).toBe('terminal:terminal-02-navigate');
    expect(worlds[0]!.stages.length).toBeGreaterThan(10);
  });

  it('a fresh learner starts at the very first stage', () => {
    const v = viewJourney(worlds, []);
    expect(v.next?.id).toBe(worlds[0]!.stages[0]!.id);
    expect(v.doneCount).toBe(0);
  });

  it('practising every skill of the first stage moves "next" to the second', () => {
    const first = worlds[0]!.stages[0]!;
    const v = viewJourney(worlds, first.skills.map((s) => rec(s, 'linux-bash')));
    expect(v.status.get(first.id)).toBe('done');
    expect(v.next?.id).toBe(worlds[0]!.stages[1]!.id);
  });

  it('progress on another profile does not count', () => {
    const first = worlds[0]!.stages[0]!;
    const v = viewJourney(worlds, first.skills.map((s) => rec(s, 'windows-cmd')));
    expect(v.status.get(first.id)).toBe('next');
  });

  it('the infra world has one level per module, opening its kata', () => {
    const infra = worlds.find((w) => w.id === 'infra')!;
    expect(infra.stages.length).toBe(12);
    expect(infra.stages[5]!.route).toEqual({ kind: 'infra', kata: 'I06' });
  });

  it('the SOC world has one level per module, opening its kata', () => {
    const soc = worlds.find((w) => w.id === 'soc')!;
    expect(soc.stages.length).toBe(12);
    expect(soc.stages[1]!.route).toEqual({ kind: 'soc', kata: 'S02' });
  });

  it('continue crosses from the last terminal stage into the keyboard world', () => {
    const last = worlds[0]!.stages.at(-1)!;
    expect(stageAfter(worlds, last.id)?.world).toBe('keyboard');
  });
});
