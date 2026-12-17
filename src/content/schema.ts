/**
 * Zod schemas for every content file. Content is validated by `npm run check:content`
 * and by unit tests. Keep this file dependency-free apart from zod.
 */
import { z } from 'zod';

export const trackId = z.enum(['terminal', 'keyboard', 'trackpad', 'infra', 'soc', 'python', 'sql']);
export const shellProfileId = z.enum(['linux-bash', 'macos-zsh', 'windows-pwsh', 'windows-cmd']);
export const desktopProfileId = z.enum(['macos', 'windows11', 'gnome', 'kde']);
export const profileId = z.union([shellProfileId, desktopProfileId, z.literal('infra-lab'), z.literal('soc-lab'), z.literal('python-lab'), z.literal('sql-lab')]);
export const verificationStatus = z.enum(['simulated-verified', 'partial-simulation', 'demonstration', 'unverified']);
export const evidenceMode = z.enum(['observed', 'simulated', 'self-report']);

/** Public, URL-safe identifier: lowercase letters, digits, dots and dashes. */
export const publicId = z.string().regex(/^[a-z0-9][a-z0-9.-]*$/, 'public IDs are lowercase, digits, dots and dashes');

export const sourceRef = z.object({
  title: z.string().min(1),
  url: z.string().url(),
  claim: z.string().min(1),
  profiles: z.array(profileId).optional(),
});

/** Platform keys used in the terminal curriculum tables (U, B, Z, L, M, C, P, X). */
export const platformKey = z.enum(['U', 'B', 'Z', 'L', 'M', 'C', 'P', 'X']);

export const moduleStatus = z.enum(['planned', 'implemented', 'reference-checked', 'playable']);

/** One curriculum module (82 in total). */
export const manifestModule = z.object({
  id: z.string().regex(/^(\d{2}|[KGPQIS]\d{2})$/),
  track: trackId,
  /** Terminal level 1–6; device, infra and SOC modules use their sequence number. */
  group: z.string().min(1),
  title: z.string().min(1),
  /** The observable task the learner must be able to perform. */
  task: z.string().min(1),
  /** Terminal only: commands by platform key. */
  commands: z.record(platformKey, z.array(z.string().min(1))).optional(),
  /** Skills that implement this module. Empty while planned. */
  skillIds: z.array(publicId),
  /** Scenario IDs (engine-specific) that make the module playable. */
  scenarioIds: z.array(z.string()).default([]),
  /** Planned status is derived by the coverage report; this field records editorial intent. */
  notes: z.string().optional(),
});

export const manifest = z.object({
  version: z.number().int().positive(),
  modules: z.array(manifestModule).length(82),
});

/** A compact before/after visual for the reference answer. */
export const beforeAfter = z.object({
  kind: z.enum(['tree', 'text', 'desktop', 'rack', 'table']),
  before: z.string(),
  after: z.string(),
});

/** The answer for one profile, shown directly in search results. */
export const referenceAnswer = z.object({
  profile: profileId,
  /** The command, chord, gesture, console path or evidence distinction. Shown in monospace. */
  answer: z.string().min(1),
  /** How to read it: e.g. `Option + Shift + ←` → "Option-Shift-Left". */
  spoken: z.string().optional(),
  /** One sentence about the effect. */
  effect: z.string().min(1),
  beforeAfter: beforeAfter.optional(),
  /** Token-by-token explanation for commands and chords. */
  tokens: z.array(z.object({ token: z.string(), meaning: z.string() })).optional(),
  /** Expanded under "Why?". */
  why: z
    .object({
      idea: z.string(),
      origin: z.string().optional(),
      mistake: z.string().optional(),
    })
    .optional(),
  /** Which practice scene "Try it here" loads. */
  tryScene: z.object({ engine: trackId, scenarioId: z.string() }).optional(),
  /** Explicit absence: the feature does not exist on this profile. */
  unsupported: z.string().optional(),
  verification: verificationStatus,
  sources: z.array(sourceRef).default([]),
});

/** A skill: the unit that is searchable, pinnable, practised and scheduled. */
export const skill = z.object({
  id: publicId,
  track: trackId,
  moduleIds: z.array(z.string()).min(1),
  /** Learner-facing title in the UI language, e.g. "Go up one folder". */
  title: z.string().min(1),
  /** Formal term shown after the learner vocabulary, e.g. "Parent directory". */
  formalTerm: z.string().optional(),
  fundamental: z.boolean(),
  /** Intent index: natural phrasing in English and French, aliases, literal syntax. */
  intents: z.object({
    en: z.array(z.string()).min(1),
    fr: z.array(z.string()).default([]),
    syntax: z.array(z.string()).default([]),
    aliases: z.array(z.string()).default([]),
  }),
  /** A few words distinguishing this skill from a homonym, e.g. "parent folder, not history". */
  disambiguation: z.string().optional(),
  answers: z.array(referenceAnswer).min(1),
  /** Scenario IDs usable for independent review, per engine. At least three for playable skills. */
  reviewScenarios: z.array(z.object({ engine: trackId, scenarioId: z.string(), evidence: evidenceMode })).default([]),
  /** Related skills shown as "See also". */
  related: z.array(publicId).default([]),
});

export const skillsFile = z.object({
  track: trackId,
  skills: z.array(skill).min(1),
});

/** Lesson: the full teaching sequence (Learn). */
export const lessonStep = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('problem'), text: z.string() }),
  z.object({ kind: z.literal('decode'), answerRef: z.string(), text: z.string().optional() }),
  z.object({
    kind: z.literal('predict'),
    question: z.string(),
    choices: z.array(z.object({ id: z.string(), label: z.string(), correct: z.boolean(), feedback: z.string() })).min(2),
  }),
  z.object({ kind: z.literal('act'), scenarioId: z.string(), instruction: z.string() }),
  z.object({ kind: z.literal('explain'), title: z.string(), text: z.string(), sources: z.array(sourceRef).default([]) }),
  z.object({ kind: z.literal('independent'), scenarioIds: z.array(z.string()).min(1), instruction: z.string() }),
  z.object({ kind: z.literal('compare'), profiles: z.array(profileId).min(2), text: z.string() }),
]);

export const lesson = z.object({
  id: publicId,
  track: trackId,
  moduleId: z.string(),
  skillIds: z.array(publicId).min(1),
  title: z.string(),
  /** Profiles the lesson applies to; the UI offers a switch among them. */
  profiles: z.array(profileId).min(1),
  steps: z.array(lessonStep).min(3),
  sources: z.array(sourceRef).default([]),
});

export type Manifest = z.infer<typeof manifest>;
export type ManifestModule = z.infer<typeof manifestModule>;
export type Skill = z.infer<typeof skill>;
export type SkillsFile = z.infer<typeof skillsFile>;
export type ReferenceAnswer = z.infer<typeof referenceAnswer>;
export type Lesson = z.infer<typeof lesson>;
export type LessonStep = z.infer<typeof lessonStep>;
export type SourceRef = z.infer<typeof sourceRef>;
