/**
 * Scenarios of the text family: reading files (module 04), streams (08), diff (10), search (11), text
 * transforms (12, 13), objects (14), JSON (15) and CSV columns (27). At least three goal scenarios per
 * skill, each with a common confusion as a misconception and a replayed trap. Fixture: text-lab.
 * Authored in `scenarios/text/`.
 */
import type { Scenario } from './types.ts';
import { DATA_SCENARIOS } from './text/data.ts';
import { READ_SCENARIOS } from './text/read.ts';
import { SEARCH_SCENARIOS } from './text/search.ts';
import { STREAM_SCENARIOS } from './text/streams.ts';
import { TRANSFORM_SCENARIOS } from './text/transform.ts';

export const TEXT_SCENARIOS: readonly Scenario[] = [...READ_SCENARIOS, ...STREAM_SCENARIOS, ...TRANSFORM_SCENARIOS, ...SEARCH_SCENARIOS, ...DATA_SCENARIOS];
