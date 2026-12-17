import { describe, expect, it } from 'vitest';
import { getDrill, getEvidence } from '@/engine/soc';
import { drillFor, findKata, katasFor } from './kata';

describe('SOC katas', () => {
  it('every SOC module is a kata, in curriculum order', () => {
    expect(katasFor().map((k) => k.id)).toEqual(['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10', 'S11', 'S12']);
  });
  it('each kata practises at least two skills, two passes, playable drills with one-line goals', () => {
    for (const k of katasFor()) {
      expect(k.skills.length, k.id).toBeGreaterThanOrEqual(2);
      expect(k.challenges.length).toBe(k.skills.length * 2);
      for (let round = 0; round < 3; round++) {
        for (const c of k.challenges) {
          const d = getDrill(drillFor(c, round));
          expect(d, `${k.id} ${c.skillId}`).toBeDefined();
          expect(d!.skillId).toBe(c.skillId);
          expect(d!.moduleId).toBe(k.id);
          expect(d!.goal.length).toBeLessThanOrEqual(80);
          expect(getEvidence(d!.evidenceId)).toBeDefined();
        }
      }
    }
  });
  it('the new modules practise three skills each', () => {
    for (const id of ['S02', 'S05', 'S06', 'S07', 'S08']) expect(findKata(id)?.skills).toHaveLength(3);
  });
  it('a pass chains on one evidence set; "Again" shifts to new variants', () => {
    const k = findKata('s02')!;
    const first = k.challenges.filter((c) => c.pass === 0).map((c) => getDrill(drillFor(c, 0))!.evidenceId);
    expect(new Set(first).size).toBe(1);
    const again = k.challenges.map((c) => drillFor(c, 1));
    expect(again).not.toEqual(k.challenges.map((c) => drillFor(c, 0)));
  });
  it('unknown ids return null', () => {
    expect(findKata('S99')).toBeNull();
    expect(findKata(undefined)).toBeNull();
  });
});
