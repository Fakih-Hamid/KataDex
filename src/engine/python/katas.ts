/**
 * The Python lab's curriculum: challenge templates per module (P01–P08), seeded variants and the
 * scenario ids used by search "Try it" and review (`py-<template>-a|b|c`).
 */
import { VARIANT_LETTERS, buildChallenge, type Challenge, type ChallengeTemplate } from './challenge';
import { P01 } from './content/p01';
import { P02 } from './content/p02';
import { P03 } from './content/p03';
import { P04 } from './content/p04';
import { P05 } from './content/p05';
import { P06 } from './content/p06';
import { P07 } from './content/p07';
import { P08 } from './content/p08';

export const PY_MODULES = ['P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08'] as const;

export const PY_TEMPLATES: readonly ChallengeTemplate[] = [...P01, ...P02, ...P03, ...P04, ...P05, ...P06, ...P07, ...P08];

const byId = new Map(PY_TEMPLATES.map((t) => [t.id, t]));

export function templateById(id: string): ChallengeTemplate | undefined {
  return byId.get(id);
}

export function templatesForModule(moduleId: string): readonly ChallengeTemplate[] {
  return PY_TEMPLATES.filter((t) => t.module.toLowerCase() === moduleId.toLowerCase());
}

/** Skills of a module, in the order their first challenge appears. */
export function skillsForPyModule(moduleId: string): string[] {
  const out: string[] = [];
  for (const t of templatesForModule(moduleId)) if (!out.includes(t.skillId)) out.push(t.skillId);
  return out;
}

/** The first template of a skill: its "Try it" scene and review scenarios. */
export function primaryTemplate(skillId: string): ChallengeTemplate | undefined {
  return PY_TEMPLATES.find((t) => t.skillId === skillId);
}

export function scenarioId(templateId: string, variant: number): string {
  return `py-${templateId}-${VARIANT_LETTERS[variant % VARIANT_LETTERS.length] ?? 'a'}`;
}

/** Every scenario id the lab can play (three variants per template). */
export function listScenarioIds(): readonly string[] {
  return PY_TEMPLATES.flatMap((t) => VARIANT_LETTERS.map((_, i) => scenarioId(t.id, i)));
}

export function parseScenarioId(id: string): { template: ChallengeTemplate; seed: number } | null {
  const m = /^py-(.+)-([abc])$/.exec(id);
  if (!m) return null;
  const template = byId.get(m[1] ?? '');
  if (!template) return null;
  return { template, seed: VARIANT_LETTERS.indexOf((m[2] ?? 'a') as 'a') };
}

/** The challenge a scenario plays; `nonce` > 0 moves to further seeds ("Again"). */
export function challengeForScenario(id: string, nonce = 0): Challenge | null {
  const p = parseScenarioId(id);
  return p ? buildChallenge(p.template, p.seed + nonce * VARIANT_LETTERS.length) : null;
}

/** The challenges of one kata round: one per template, seeded by the round. */
export function kataChallenges(moduleId: string, round: number): Challenge[] {
  return templatesForModule(moduleId).map((t) => buildChallenge(t, round));
}
