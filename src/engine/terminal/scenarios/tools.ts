/**
 * Scenarios of the tools family — owner: tools-family engineer.
 * Skills: git.*, pkg.*, docker.*, archive.*, backup.* — one file per area under `scenarios/tools/`.
 * Each scenario id is wired into terminal-tools.json (reviewScenarios and the answers' tryScene).
 */
import type { Scenario } from './types.ts';
import { ARCHIVE_SCENARIOS } from './tools/archive.ts';
import { DOCKER_SCENARIOS } from './tools/docker.ts';
import { GIT_SCENARIOS } from './tools/git.ts';
import { PKG_SCENARIOS } from './tools/pkg.ts';

export const TOOLS_SCENARIOS: readonly Scenario[] = [...GIT_SCENARIOS, ...PKG_SCENARIOS, ...DOCKER_SCENARIOS, ...ARCHIVE_SCENARIOS];
