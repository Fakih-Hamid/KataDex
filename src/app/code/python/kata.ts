/**
 * Python katas: one per curriculum module (P01–P08), in curriculum order. Each kata plays the module's chained
 * challenges; "Again (new variants)" moves to the next round, which reseeds every challenge.
 * Pure data: no React, no clock, no randomness.
 */
import { modulesByTrack } from '@/content/manifest';
import { skillsForPyModule, templatesForModule } from '@/engine/python';

export interface CodeKataInfo {
  readonly id: string;
  readonly title: string;
  readonly skills: readonly string[];
}

export function katasFor(): readonly CodeKataInfo[] {
  return modulesByTrack('python')
    .filter((m) => templatesForModule(m.id).length > 0)
    .map((m) => ({ id: m.id, title: m.title, skills: skillsForPyModule(m.id) }));
}

/** A kata by module id, case-insensitive (`P03`, `p03`). */
export function findKata(id: string | undefined): CodeKataInfo | null {
  if (id === undefined || id === '') return null;
  return katasFor().find((k) => k.id.toLowerCase() === id.toLowerCase()) ?? null;
}
