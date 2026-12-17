import { describe, expect, it } from 'vitest';
import type { ReviewRecord } from '../review/types.ts';
import { diffSummaries, earnedBadges, levelFor, summarize, totalXp, trackProgress, type SkillMeta } from './gamification.ts';

const skills: SkillMeta[] = [
  { id: 'terminal.nav.parent', track: 'terminal', fundamental: true, profiles: ['linux-bash', 'macos-zsh', 'windows-pwsh', 'windows-cmd'] },
  { id: 'terminal.nav.list', track: 'terminal', fundamental: true, profiles: ['linux-bash'] },
  { id: 'keyboard.select.word-back', track: 'keyboard', fundamental: true, profiles: ['macos', 'windows11'] },
  { id: 'trackpad.windows.overview', track: 'trackpad', fundamental: true, profiles: ['macos'] },
  { id: 'infra.rack.read-unit', track: 'infra', fundamental: true, profiles: ['infra-lab'] },
  { id: 'soc.concept.event-alert-case', track: 'soc', fundamental: true, profiles: ['soc-lab'] },
];

function rec(skillId: string, profile: ReviewRecord['profile'], state: ReviewRecord['state'], step = 0): ReviewRecord {
  return { skillId, profile, evidence: 'simulated', step, due: '2025-06-16', last: '2025-06-15', lastOutcome: 'success', lastVariantId: 'v', misconception: null, state, independentSuccesses: 0, demonstratedOn: null };
}

describe('gamification', () => {
  it('derives XP from states and steps only', () => {
    expect(totalXp([])).toBe(0);
    expect(totalXp([rec('terminal.nav.parent', 'linux-bash', 'demonstrated', 2)])).toBe(25 + 8);
  });
  it('maps XP to levels with progress', () => {
    expect(levelFor(0)).toMatchObject({ level: 1, name: 'Curious', next: 40, progress: 0 });
    expect(levelFor(75)).toMatchObject({ level: 2, floor: 40, next: 110 });
    expect(levelFor(75).progress).toBeCloseTo(0.5);
    expect(levelFor(99999)).toMatchObject({ level: 10, next: null, progress: 1 });
  });
  it('counts distinct demonstrated skills per track with meaningful denominators', () => {
    const p = trackProgress([rec('terminal.nav.parent', 'linux-bash', 'demonstrated'), rec('terminal.nav.parent', 'macos-zsh', 'retained'), rec('terminal.nav.list', 'linux-bash', 'guided')], skills);
    const term = p.find((x) => x.track === 'terminal')!;
    expect(term).toMatchObject({ touched: 2, demonstrated: 1, retained: 1, total: 2, basicsDone: 1, basicsTotal: 2 });
  });
  it('awards badges from records only', () => {
    expect(earnedBadges([], skills)).toEqual([]);
    const one = earnedBadges([rec('terminal.nav.parent', 'linux-bash', 'demonstrated')], skills).map((b) => b.id);
    expect(one).toEqual(['first-success']);
    const shells = earnedBadges(
      ['linux-bash', 'macos-zsh', 'windows-pwsh', 'windows-cmd'].map((p) => rec('terminal.nav.parent', p as ReviewRecord['profile'], 'demonstrated')),
      skills,
    ).map((b) => b.id);
    expect(shells).toContain('four-shells');
    const allTracks = earnedBadges(
      [
        rec('terminal.nav.parent', 'linux-bash', 'demonstrated'),
        rec('terminal.nav.list', 'linux-bash', 'demonstrated'),
        rec('keyboard.select.word-back', 'macos', 'demonstrated'),
        rec('keyboard.select.word-back', 'windows11', 'retained'),
        rec('trackpad.windows.overview', 'macos', 'demonstrated'),
        rec('infra.rack.read-unit', 'infra-lab', 'demonstrated'),
        rec('soc.concept.event-alert-case', 'soc-lab', 'demonstrated'),
      ],
      skills,
    ).map((b) => b.id);
    expect(allTracks).toEqual(expect.arrayContaining(['all-tracks', 'basics-terminal', 'basics-keyboard', 'two-desktops', 'first-retained']));
  });
  it('diffs summaries for celebrations', () => {
    const before = summarize([], skills);
    const after = summarize([rec('terminal.nav.parent', 'linux-bash', 'demonstrated', 4)], skills);
    const d = diffSummaries(before, after);
    expect(d.xpGained).toBe(41);
    expect(d.newBadges.map((b) => b.id)).toEqual(['first-success']);
    expect(d.leveledUp).not.toBeNull();
  });
});
