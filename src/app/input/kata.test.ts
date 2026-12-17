import { describe, expect, it } from 'vitest';
import { allSkills } from '@/content/catalog';
import { findScenario, scenariosForSkill } from '@/engine/input';
import { DESKTOP_PROFILES } from '@/engine/shared/types';
import { KATA_SIZE, findKata, kataIdFromRoute, katasFor, variantFor } from './kata';

describe('katas', () => {
  for (const track of ['keyboard', 'trackpad'] as const) {
    for (const profile of DESKTOP_PROFILES) {
      it(`${track} on ${profile}: short katas that reach every playable skill`, () => {
        const katas = katasFor(track, profile);
        expect(katas.length).toBeGreaterThan(0);
        expect(new Set(katas.map((k) => k.id)).size).toBe(katas.length);
        const reached = new Set<string>();
        for (const k of katas) {
          expect(k.challenges.length).toBeGreaterThan(0);
          expect(k.challenges.length).toBeLessThanOrEqual(KATA_SIZE);
          expect(findKata(track, k.id, profile)?.id).toBe(k.id);
          for (const c of k.challenges) {
            if (c.kind === 'predict') {
              expect(c.choices.filter((x) => x.correct)).toHaveLength(1);
              continue;
            }
            reached.add(c.skillId);
            // Every variant is playable on this profile; rounds rotate them.
            for (const id of c.variants) expect(findScenario(id)?.profiles).toContain(profile);
            expect(variantFor(c, 1)).toBe(c.variants[1 % c.variants.length]);
          }
        }
        const playable = allSkills.filter((s) => s.track === track && scenariosForSkill(s.id).some((x) => x.profiles.includes(profile)));
        expect(playable.filter((s) => !reached.has(s.id)).map((s) => s.id)).toEqual([]);
      });
    }
  }

  it('route ids: lesson ids map to their module, unknown ids fall back', () => {
    expect(kataIdFromRoute(undefined, 'keyboard')).toBe('k01');
    expect(kataIdFromRoute(undefined, 'trackpad')).toBe('g01');
    expect(kataIdFromRoute('K05', 'keyboard')).toBe('k05');
    expect(kataIdFromRoute('k01-2', 'keyboard')).toBe('k01-2');
    expect(kataIdFromRoute('keyboard-k02-select', 'keyboard')).toBe('k02');
    expect(kataIdFromRoute('nope', 'keyboard')).toBe('k01');
  });

  it('the K02 kata opens on the lesson scene, guided, with its prediction as a quick-fire', () => {
    const k = findKata('keyboard', 'k02', 'macos');
    expect(k?.title).toMatch(/Select a word, replace it, undo/);
    expect(k?.challenges[0]).toMatchObject({ kind: 'scene', guided: true });
    expect(k?.challenges[1]?.kind).toBe('predict');
  });
});
