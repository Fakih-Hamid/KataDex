import type { WorldScenario } from '../scenario.ts';
import { DESKTOP_SCENARIOS } from './desktop.ts';
import { EDITING_SCENARIOS } from './editing.ts';
import { APP_SCENARIOS } from './apps.ts';
import { CODE_SCENARIOS } from './code.ts';
import { DEVTOOLS_SCENARIOS } from './devtools.ts';
import { SERVER_SCENARIOS } from './server.ts';
import { TRACKPAD_WORLD_SCENARIOS } from './trackpad.ts';

export const WORLD_SCENARIOS: readonly WorldScenario[] = [
  ...EDITING_SCENARIOS,
  ...DESKTOP_SCENARIOS,
  ...APP_SCENARIOS,
  ...CODE_SCENARIOS,
  ...DEVTOOLS_SCENARIOS,
  ...SERVER_SCENARIOS,
  ...TRACKPAD_WORLD_SCENARIOS,
];
