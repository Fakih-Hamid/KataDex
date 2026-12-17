/**
 * Scenarios of the shell family — owner: shell-family engineer.
 * Skills: help.*, session.exit, history.*, names.*, find.*, env.*, script.* (modules 01, 03, 06, 07, 09, 21, 22).
 * Fixtures: shell-project (home with dotfiles, logs of several ages, big files, links, ~/bin), shell-scripts
 * and shell-policy (a scripts folder; LocalMachine policy RemoteSigned or Restricted).
 */
import type { Scenario } from './types.ts';
import { ENV_SCENARIOS } from './shell/env.ts';
import { FIND_SCENARIOS } from './shell/find.ts';
import { HELP_SCENARIOS } from './shell/help.ts';
import { NAMES_SCENARIOS } from './shell/names.ts';
import { SCRIPT_SCENARIOS } from './shell/script.ts';

export const SHELL_SCENARIOS: readonly Scenario[] = [...HELP_SCENARIOS, ...NAMES_SCENARIOS, ...FIND_SCENARIOS, ...ENV_SCENARIOS, ...SCRIPT_SCENARIOS];
