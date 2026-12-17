/**
 * Infrastructure katas: one per curriculum module that has playable skills, in curriculum order.
 * Pure: the journey and the router read it; `InfraKata` plays it.
 */
import { KATA_LAYOUT, KATA_MODULES, buildKata, type InfraKata } from '@/engine/infra';
import { moduleById } from '@/content/manifest';

export interface InfraKataInfo {
  /** Curriculum module id, e.g. 'I06'. */
  readonly id: string;
  readonly title: string;
  readonly skills: readonly string[];
}

export function katasFor(): readonly InfraKataInfo[] {
  return KATA_MODULES.filter((id) => (KATA_LAYOUT[id]?.length ?? 0) > 0).map((id) => ({
    id,
    title: moduleById(id)?.title ?? id,
    skills: (KATA_LAYOUT[id] ?? []).map((s) => s.skillId),
  }));
}

export function kataInfo(id: string): InfraKataInfo | undefined {
  return katasFor().find((k) => k.id === id);
}

/** The kata of a module with a given seed ("Again" passes seed + 1). */
export function kataFor(id: string, seed = 0): InfraKata | null {
  return buildKata(id, seed);
}

export function kataHref(id: string): string {
  return `#/infra/kata/${id}`;
}
