/**
 * Loads and validates all content at startup. Content files are small JSON files;
 * Vite bundles them. Validation runs once; failures throw with the file name so a broken
 * content change is caught in dev and in tests.
 */
import { lesson as lessonSchema, skillsFile as skillsFileSchema, type Lesson, type Skill } from './schema';
import type { TrackId } from '@/engine/shared/types';

const skillModules = import.meta.glob('./skills/*.json', { eager: true, import: 'default' }) as Record<string, unknown>;
const lessonModules = import.meta.glob('./lessons/*.json', { eager: true, import: 'default' }) as Record<string, unknown>;

function parseSkills(): Skill[] {
  const out: Skill[] = [];
  for (const [file, data] of Object.entries(skillModules).sort(([a], [b]) => a.localeCompare(b))) {
    const parsed = skillsFileSchema.safeParse(data);
    if (!parsed.success) throw new Error(`Invalid skills file ${file}: ${parsed.error.message}`);
    out.push(...parsed.data.skills);
  }
  return out;
}

function parseLessons(): Lesson[] {
  const out: Lesson[] = [];
  for (const [file, data] of Object.entries(lessonModules).sort(([a], [b]) => a.localeCompare(b))) {
    const parsed = lessonSchema.safeParse(data);
    if (!parsed.success) throw new Error(`Invalid lesson file ${file}: ${parsed.error.message}`);
    out.push(parsed.data);
  }
  return out;
}

export const allSkills: readonly Skill[] = parseSkills();
export const allLessons: readonly Lesson[] = parseLessons();

const skillIndex = new Map(allSkills.map((s) => [s.id, s]));
const lessonIndex = new Map(allLessons.map((l) => [l.id, l]));

export function skillById(id: string): Skill | undefined {
  return skillIndex.get(id);
}
export function lessonById(id: string): Lesson | undefined {
  return lessonIndex.get(id);
}
export function skillsOfTrack(track: TrackId): Skill[] {
  return allSkills.filter((s) => s.track === track);
}
export function lessonsOfTrack(track: TrackId): Lesson[] {
  return allLessons.filter((l) => l.track === track);
}
export function lessonsForSkill(skillId: string): Lesson[] {
  return allLessons.filter((l) => l.skillIds.includes(skillId));
}
/** The curated "basics" collection: fundamentals, in content order. */
export function basics(track?: TrackId): Skill[] {
  return allSkills.filter((s) => s.fundamental && (!track || s.track === track));
}
