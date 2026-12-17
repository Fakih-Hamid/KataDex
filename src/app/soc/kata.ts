/**
 * SOC katas: one per curriculum module that has playable skills, in curriculum order. A kata plays each skill of
 * the module once on one evidence set, then once more on the next set (two passes). The drills of one pass share
 * their evidence set, so the console stays put and the challenges chain. "Again (new variants)" shifts the sets.
 * Pure data: no React, no clock, no randomness.
 */
import { allSkills } from '@/content/catalog';
import { modulesByTrack, skillsForModule } from '@/content/manifest';
import { drillsForModule, type Drill } from '@/engine/soc';

export interface SocKataChallenge {
  readonly skillId: string;
  /** Drill ids of this skill in this module (variants a, b, c). */
  readonly variants: readonly string[];
  /** 0 = first pass, 1 = second pass (next variant). */
  readonly pass: number;
}

export interface SocKata {
  /** Module id, e.g. `S02`. */
  readonly id: string;
  readonly title: string;
  /** Skills practised in this kata (in play order). */
  readonly skills: readonly string[];
  readonly challenges: readonly SocKataChallenge[];
}

/** Skill ids of a module's drills, in the order they first appear in the data. */
function skillOrder(drills: readonly Drill[]): string[] {
  const out: string[] = [];
  for (const d of drills) if (!out.includes(d.skillId)) out.push(d.skillId);
  return out;
}

export function buildKata(moduleId: string): SocKata | null {
  const mod = modulesByTrack('soc').find((m) => m.id === moduleId);
  if (mod === undefined) return null;
  const known = new Set(skillsForModule(mod.id, allSkills).map((s) => s.id));
  const drills = drillsForModule(mod.id).filter((d) => known.has(d.skillId));
  const skills = skillOrder(drills);
  if (skills.length === 0) return null;
  const slots = skills.map((skillId) => ({ skillId, variants: drills.filter((d) => d.skillId === skillId).map((d) => d.id) }));
  const passes = Math.min(2, Math.max(...slots.map((s) => s.variants.length)));
  const challenges: SocKataChallenge[] = [];
  for (let pass = 0; pass < passes; pass++) for (const s of slots) challenges.push({ ...s, pass });
  return { id: mod.id, title: mod.title, skills, challenges };
}

/** Every SOC kata, in curriculum order (only modules with playable skills). */
export function katasFor(): readonly SocKata[] {
  return modulesByTrack('soc')
    .map((m) => buildKata(m.id))
    .filter((k): k is SocKata => k !== null);
}

/** A kata by module id, case-insensitive (`S02`, `s02`). */
export function findKata(id: string | undefined): SocKata | null {
  if (id === undefined || id === '') return null;
  return katasFor().find((k) => k.id.toLowerCase() === id.toLowerCase()) ?? null;
}

/** The drill a challenge plays in a given round. */
export function drillFor(c: SocKataChallenge, round: number): string {
  const n = c.variants.length;
  return c.variants[(round + c.pass) % n] ?? c.variants[0] ?? '';
}
