/**
 * SQL katas: one per curriculum module (Q01–Q08), in curriculum order. Each kata plays the module's chained
 * challenges; "Again (new variants)" moves to the next round, which picks the next variant of every challenge.
 * Pure data: no React, no clock, no randomness.
 */
import { modulesByTrack } from '@/content/manifest';
import { challengeIds, skillsOfModule } from '@/engine/sql';

export interface CodeKataInfo {
  readonly id: string;
  readonly title: string;
  readonly skills: readonly string[];
}

export function katasFor(): readonly CodeKataInfo[] {
  return modulesByTrack('sql')
    .filter((m) => challengeIds(m.id).length > 0)
    .map((m) => ({ id: m.id, title: m.title, skills: skillsOfModule(m.id) }));
}

/** A kata by module id, case-insensitive (`Q05`, `q05`). */
export function findKata(id: string | undefined): CodeKataInfo | null {
  if (id === undefined || id === '') return null;
  return katasFor().find((k) => k.id.toLowerCase() === id.toLowerCase()) ?? null;
}
