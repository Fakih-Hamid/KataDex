/**
 * Scenario registry of the terminal track: the practised fundamentals plus one file per command family
 * (`scenarios/<family>.ts`). Families add scenarios without editing this file's logic.
 */
import type { ShellProfileId } from '../shared/types.ts';
import { BASIC_SCENARIOS } from './scenarios/basics.ts';
import { FILES_SCENARIOS } from './scenarios/files.ts';
import { NETWORK_SCENARIOS } from './scenarios/network.ts';
import { SHELL_SCENARIOS } from './scenarios/shell.ts';
import { SYSTEM_SCENARIOS } from './scenarios/system.ts';
import { TEXT_SCENARIOS } from './scenarios/text.ts';
import { TOOLS_SCENARIOS } from './scenarios/tools.ts';
import { INFRA_SCENARIOS } from './scenarios/infra.ts';
import type { Scenario } from './scenarios/types.ts';

export type * from './scenarios/types.ts';
export { seededCountScenario } from './scenarios/basics.ts';
export { seededFilesScenario } from './scenarios/files.ts';

export const SCENARIOS: readonly Scenario[] = [
  ...BASIC_SCENARIOS,
  ...FILES_SCENARIOS,
  ...TEXT_SCENARIOS,
  ...SHELL_SCENARIOS,
  ...SYSTEM_SCENARIOS,
  ...NETWORK_SCENARIOS,
  ...TOOLS_SCENARIOS,
  ...INFRA_SCENARIOS,
];

const BY_ID: ReadonlyMap<string, Scenario> = new Map(SCENARIOS.map((s) => [s.id, s]));

export function getScenario(id: string): Scenario | undefined {
  return BY_ID.get(id);
}

export function scenariosForSkill(skillId: string, profile?: ShellProfileId): readonly Scenario[] {
  return SCENARIOS.filter((s) => s.skillId === skillId && (profile === undefined || s.profiles.includes(profile)));
}

export function scenariosForModule(moduleId: string): readonly Scenario[] {
  return SCENARIOS.filter((s) => s.moduleId === moduleId);
}

export const SCENARIO_IDS: readonly string[] = SCENARIOS.map((s) => s.id);
