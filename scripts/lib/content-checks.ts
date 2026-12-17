/**
 * Pure content checks shared by `scripts/check-content.ts` and the unit tests.
 * Receives already-loaded JSON; never touches the filesystem.
 */
import {
  lesson as lessonSchema,
  manifest as manifestSchema,
  skillsFile as skillsFileSchema,
  type Lesson,
  type Manifest,
  type Skill,
} from '../../src/content/schema.ts';

export type FindingLevel = 'error' | 'warn';

export interface Finding {
  level: FindingLevel;
  file: string;
  message: string;
}

export interface LoadedFile {
  /** Path shown in the report (relative to the repository root). */
  path: string;
  data: unknown;
}

export interface ContentCheckInput {
  manifest: LoadedFile | null;
  skillFiles: readonly LoadedFile[];
  lessonFiles: readonly LoadedFile[];
}

export interface ContentCheckResult {
  errors: Finding[];
  warnings: Finding[];
  manifest: Manifest | null;
  skills: Skill[];
  lessons: Lesson[];
}

const SHELL_PROFILES = ['linux-bash', 'macos-zsh', 'windows-pwsh', 'windows-cmd'] as const;
const DESKTOP_PROFILES = ['macos', 'windows11', 'gnome', 'kde'] as const;
const SKILL_ID = /^(terminal|keyboard|trackpad|infra|soc|python|sql)\.[a-z0-9-]+\.[a-z0-9-]+$/;
export const MIN_REVIEW_SCENARIOS = 3;

function normalizeIntent(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function isValidUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function checkContent(input: ContentCheckInput): ContentCheckResult {
  const errors: Finding[] = [];
  const warnings: Finding[] = [];
  const error = (file: string, message: string) => errors.push({ level: 'error', file, message });
  const warn = (file: string, message: string) => warnings.push({ level: 'warn', file, message });

  // Manifest
  let manifest: Manifest | null = null;
  if (!input.manifest) {
    error('src/content/manifest/manifest.json', 'manifest is missing');
  } else {
    const parsed = manifestSchema.safeParse(input.manifest.data);
    if (parsed.success) manifest = parsed.data;
    else error(input.manifest.path, `manifest does not match the schema: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  }
  const moduleIds = new Map<string, Manifest['modules'][number]>();
  if (manifest) for (const m of manifest.modules) moduleIds.set(m.id, m);

  // Skills
  const skills: Skill[] = [];
  const skillFileOf = new Map<string, string>();
  if (input.skillFiles.length === 0) warn('src/content/skills', 'no skill files found yet (other tracks may still be in progress)');
  for (const file of input.skillFiles) {
    const parsed = skillsFileSchema.safeParse(file.data);
    if (!parsed.success) {
      error(file.path, `skills file does not match the schema: ${parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      continue;
    }
    for (const s of parsed.data.skills) {
      if (s.track !== parsed.data.track) error(file.path, `skill ${s.id} has track ${s.track} inside the ${parsed.data.track} file`);
      skills.push(s);
      skillFileOf.set(s.id, file.path);
    }
  }

  const ids = new Set<string>();
  for (const s of skills) {
    const file = skillFileOf.get(s.id) ?? 'src/content/skills';
    if (ids.has(s.id)) error(file, `duplicate skill id ${s.id}`);
    ids.add(s.id);
    if (!SKILL_ID.test(s.id)) error(file, `skill id ${s.id} is not of the form track.area.name`);
    else if (!s.id.startsWith(`${s.track}.`)) error(file, `skill id ${s.id} does not start with its track "${s.track}."`);
  }

  for (const s of skills) {
    const file = skillFileOf.get(s.id) ?? 'src/content/skills';
    if (manifest) {
      for (const mid of s.moduleIds) {
        const mod = moduleIds.get(mid);
        if (!mod) error(file, `skill ${s.id} references unknown module ${mid}`);
        else if (mod.track !== s.track) error(file, `skill ${s.id} (${s.track}) references module ${mid} of track ${mod.track}`);
      }
    }
    for (const rel of s.related) {
      if (!ids.has(rel)) error(file, `skill ${s.id} relates to unknown skill ${rel}`);
      if (rel === s.id) warn(file, `skill ${s.id} relates to itself`);
    }
    const n = s.reviewScenarios.length;
    if (n > 0 && n < MIN_REVIEW_SCENARIOS) error(file, `skill ${s.id} has ${n} review scenario(s); playable skills need at least ${MIN_REVIEW_SCENARIOS}`);
    if (n === 0) warn(file, `skill ${s.id} has no review scenarios yet (reference only, not playable)`);
    const scenarioIds = new Set<string>();
    for (const rs of s.reviewScenarios) {
      if (scenarioIds.has(rs.scenarioId)) error(file, `skill ${s.id} lists review scenario ${rs.scenarioId} twice`);
      scenarioIds.add(rs.scenarioId);
    }

    const answered = new Set<string>();
    for (const a of s.answers) {
      if (answered.has(a.profile)) warn(file, `skill ${s.id} has several answers for profile ${a.profile}; the first is shown by default`);
      answered.add(a.profile);
      if (a.verification !== 'unverified' && a.sources.length === 0) error(file, `skill ${s.id} answer for ${a.profile} is ${a.verification} but has no source`);
      for (const src of a.sources) if (!isValidUrl(src.url)) error(file, `skill ${s.id} answer for ${a.profile} has a broken source url "${src.url}"`);
      if (a.tryScene && a.tryScene.engine !== s.track) warn(file, `skill ${s.id} answer for ${a.profile} tries a scene on engine ${a.tryScene.engine}`);
    }
    const expected = s.track === 'terminal' ? SHELL_PROFILES : s.track === 'keyboard' || s.track === 'trackpad' ? DESKTOP_PROFILES : null;
    if (expected) {
      const missing = expected.filter((p) => !answered.has(p));
      if (missing.length > 0) warn(file, `skill ${s.id} has no answer or explicit "unsupported" for: ${missing.join(', ')}`);
    }
  }

  // Duplicate intents within a track
  const byTrack = new Map<string, Map<string, string>>();
  for (const s of skills) {
    const file = skillFileOf.get(s.id) ?? 'src/content/skills';
    const seen = byTrack.get(s.track) ?? new Map<string, string>();
    byTrack.set(s.track, seen);
    const all = [...s.intents.en, ...s.intents.fr, ...s.intents.syntax, ...s.intents.aliases];
    for (const intent of all) {
      const key = normalizeIntent(intent);
      const owner = seen.get(key);
      if (owner && owner !== s.id) warn(file, `intent "${intent}" appears in both ${owner} and ${s.id}; the search surfaces both — give each a disambiguation`);
      else seen.set(key, s.id);
    }
  }

  // Lessons
  const lessons: Lesson[] = [];
  const lessonIds = new Set<string>();
  for (const file of input.lessonFiles) {
    const parsed = lessonSchema.safeParse(file.data);
    if (!parsed.success) {
      error(file.path, `lesson does not match the schema: ${parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      continue;
    }
    const l = parsed.data;
    if (lessonIds.has(l.id)) error(file.path, `duplicate lesson id ${l.id}`);
    lessonIds.add(l.id);
    lessons.push(l);
    for (const sid of l.skillIds) if (!ids.has(sid)) error(file.path, `lesson ${l.id} references unknown skill ${sid}`);
    if (manifest && !moduleIds.has(l.moduleId)) error(file.path, `lesson ${l.id} references unknown module ${l.moduleId}`);
    for (const src of l.sources) if (!isValidUrl(src.url)) error(file.path, `lesson ${l.id} has a broken source url "${src.url}"`);
    for (const step of l.steps) {
      if (step.kind === 'explain') for (const src of step.sources) if (!isValidUrl(src.url)) error(file.path, `lesson ${l.id} step has a broken source url "${src.url}"`);
      if (step.kind === 'predict' && !step.choices.some((c) => c.correct)) error(file.path, `lesson ${l.id} has a prediction with no correct choice`);
    }
  }

  return { errors, warnings, manifest, skills, lessons };
}

export function formatReport(result: ContentCheckResult): string {
  const lines: string[] = [];
  for (const f of result.errors) lines.push(`ERROR ${f.file}: ${f.message}`);
  for (const f of result.warnings) lines.push(`warn  ${f.file}: ${f.message}`);
  lines.push(
    `content check: ${result.skills.length} skill(s), ${result.lessons.length} lesson(s), ${result.manifest ? result.manifest.modules.length : 0} module(s) — ${result.errors.length} error(s), ${result.warnings.length} warning(s)`,
  );
  return lines.join('\n');
}
