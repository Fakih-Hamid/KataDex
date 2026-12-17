import { allSkills } from '@/content/catalog';
import { buildIndex } from '@/engine/search/index';

/** Built once at startup from the bundled skills. No history, no remote calls. */
export const searchIndex = buildIndex(allSkills);
