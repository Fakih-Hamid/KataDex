import { describe, expect, it } from 'vitest';
import { createWorldScenarioState, gradeWorld, per, replay } from './scenario.ts';
import { WORLD_SCENARIOS } from './scenarios/index.ts';

const CTX = { assisted: false, evidence: 'simulated' } as const;

describe('every world scenario is solvable by its reference on every declared profile', () => {
  for (const s of WORLD_SCENARIOS) {
    for (const p of s.profiles) {
      it(`${s.id} on ${p}`, () => {
        const before = createWorldScenarioState(s, p);
        expect(s.goal(before, before, p), 'goal already met at start').toBe(false);
        const r = replay(before, per(s.reference, p), p);
        expect(r.failedAt, 'reference step without a binding').toBe(-1);
        const g = gradeWorld(s, before, r.world, r.trace, CTX, p);
        expect(g.outcome, g.explanation).toBe('success');
        const wrong = s.wrong !== undefined ? per(s.wrong, p) : undefined;
        if (wrong !== undefined) {
          const wr = replay(before, wrong.steps, p);
          const wg = gradeWorld(s, before, wr.world, wr.trace, CTX, p);
          expect(wg.outcome, `wrong method accepted: ${wg.explanation}`).toBe('missed');
          expect(wg.misconception).toBe(wrong.misconception);
        }
      });
    }
  }
});
