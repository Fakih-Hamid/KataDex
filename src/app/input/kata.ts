/**
 * Katas for the keyboard and trackpad tracks: an ordered set of challenges. A module with a lesson
 * keeps the lesson's scenes (and its prediction as a quick-fire challenge); every other skill of the
 * module adds one slot. A slot lists its variants; each round ("Again") picks the next one.
 * Pure data: no React, no clock, no randomness.
 */
import { allLessons, allSkills } from '@/content/catalog';
import { modulesByTrack, skillsForModule } from '@/content/manifest';
import type { Lesson, Skill } from '@/content/schema';
import { findScenario, isWorldScenario, scenariosForSkill } from '@/engine/input';
import type { DesktopProfileId } from '@/engine/shared/types';

export type InputTrack = 'keyboard' | 'trackpad';

export interface PredictChoice {
  readonly id: string;
  readonly label: string;
  readonly correct: boolean;
  readonly feedback: string;
}

export type Challenge =
  | { readonly kind: 'scene'; readonly skillId: string; readonly variants: readonly string[]; readonly guided: boolean }
  | { readonly kind: 'predict'; readonly skillId: string; readonly question: string; readonly choices: readonly PredictChoice[] };

export interface Kata {
  readonly id: string;
  readonly track: InputTrack;
  readonly moduleId: string;
  readonly title: string;
  readonly challenges: readonly Challenge[];
}

/** Variants of a slot playable on the profile; falls back to all variants when none is. */
function playable(ids: readonly string[], profile: DesktopProfileId): string[] {
  const ok = ids.filter((id) => findScenario(id)?.profiles.includes(profile) === true);
  return ok;
}

function sceneIdsForSkill(skillId: string, profile: DesktopProfileId): string[] {
  const all = scenariosForSkill(skillId);
  // World scenes first (they cover every desktop profile), legacy scenes after.
  const ordered = [...all.filter((s) => isWorldScenario(s)), ...all.filter((s) => !isWorldScenario(s))];
  return playable(ordered.map((s) => s.id), profile);
}

function answerText(skill: Skill, profile: DesktopProfileId): string | undefined {
  const a = skill.answers.find((x) => x.profile === profile && x.unsupported === undefined);
  return a?.answer;
}

/** A quick-fire question built only from the content's own answers (no new claims). */
export function quickFire(skill: Skill, others: readonly Skill[], profile: DesktopProfileId): Challenge | null {
  const right = answerText(skill, profile);
  if (right === undefined) return null;
  const wrong: string[] = [];
  for (const o of others) {
    const a = answerText(o, profile);
    if (a !== undefined && a !== right && !wrong.includes(a)) wrong.push(a);
    if (wrong.length === 2) break;
  }
  if (wrong.length < 2) return null;
  const choices: PredictChoice[] = [
    { id: 'right', label: right, correct: true, feedback: skill.answers.find((x) => x.profile === profile)?.effect ?? '' },
    ...wrong.map((label, i) => ({ id: `w${String(i)}`, label, correct: false, feedback: others.find((o) => answerText(o, profile) === label)?.title ?? '' })),
  ];
  // Deterministic order that does not always put the right answer first.
  const shift = skill.id.length % choices.length;
  const rotated = [...choices.slice(shift), ...choices.slice(0, shift)];
  return { kind: 'predict', skillId: skill.id, question: skill.title, choices: rotated };
}

function lessonChallenges(l: Lesson, profile: DesktopProfileId): Challenge[] {
  const out: Challenge[] = [];
  let predict: Challenge | null = null;
  const primary = l.skillIds[0] ?? '';
  for (const step of l.steps) {
    if (step.kind === 'act') {
      const v = playable([step.scenarioId], profile);
      if (v.length > 0) out.push({ kind: 'scene', skillId: findScenario(step.scenarioId)?.skillId ?? primary, variants: v, guided: true });
    } else if (step.kind === 'independent') {
      const ids = playable(step.scenarioIds, profile);
      // Two slots; their variants rotate on "Again".
      const half = Math.ceil(ids.length / 2);
      for (const group of [ids.slice(0, half), ids.slice(half)]) {
        if (group.length > 0) out.push({ kind: 'scene', skillId: findScenario(group[0] ?? '')?.skillId ?? primary, variants: group, guided: false });
      }
    } else if (step.kind === 'predict') {
      predict = { kind: 'predict', skillId: primary, question: step.question, choices: step.choices.map((c) => ({ id: c.id, label: c.label, correct: c.correct, feedback: c.feedback })) };
    }
  }
  // The prediction comes right after the first scene: the hero opens the kata.
  if (predict !== null) out.splice(Math.min(1, out.length), 0, predict);
  return out;
}

/** A kata stays short: at most this many challenges. Larger modules are split into parts. */
export const KATA_SIZE = 7;
const SKILLS_PER_PART = KATA_SIZE - 1;

/** Every kata of a module: the lesson part first (when the module has one), then parts of six skills + one quick-fire. */
export function buildModuleKatas(track: InputTrack, moduleId: string, profile: DesktopProfileId): Kata[] {
  const mod = modulesByTrack(track).find((m) => m.id === moduleId);
  if (mod === undefined) return [];
  const skills = skillsForModule(mod.id, allSkills).filter((s) => s.track === track);
  const lesson = allLessons.find((l) => l.moduleId === mod.id && l.track === track);
  const base: Challenge[] = lesson !== undefined ? lessonChallenges(lesson, profile) : [];
  const covered = new Set(base.flatMap((c) => (c.kind === 'scene' ? [c.skillId] : [])));
  const slots: { skill: Skill; ids: string[] }[] = [];
  for (const s of skills) {
    if (covered.has(s.id)) continue;
    const ids = sceneIdsForSkill(s.id, profile);
    if (ids.length > 0) slots.push({ skill: s, ids });
  }
  const parts: Challenge[][] = [];
  let i = 0;
  if (base.length > 0) {
    const room = Math.max(0, KATA_SIZE - base.length);
    parts.push([...base, ...slots.slice(0, room).map((x) => ({ kind: 'scene' as const, skillId: x.skill.id, variants: x.ids, guided: false }))]);
    i = room;
  }
  for (; i < slots.length; i += SKILLS_PER_PART) {
    const group = slots.slice(i, i + SKILLS_PER_PART);
    const part: Challenge[] = group.map((x, j) => ({ kind: 'scene' as const, skillId: x.skill.id, variants: x.ids, guided: j === 0 && parts.length === 0 }));
    // One quick-fire prediction after the third skill of the part.
    const third = group[2];
    if (third !== undefined) {
      const q = quickFire(third.skill, skills.filter((o) => o.id !== third.skill.id), profile);
      if (q !== null) part.splice(3, 0, q);
    }
    parts.push(part);
  }
  const title = lesson?.title ?? mod.title;
  const many = parts.length > 1;
  return parts.map((challenges, n) => ({
    id: n === 0 ? mod.id.toLowerCase() : `${mod.id.toLowerCase()}-${String(n + 1)}`,
    track,
    moduleId: mod.id,
    title: many ? `${title} · ${String(n + 1)}` : title,
    challenges,
  }));
}

/** The first kata of a module (kept for callers that think in modules). */
export function buildKata(track: InputTrack, moduleId: string, profile: DesktopProfileId): Kata | null {
  return buildModuleKatas(track, moduleId, profile)[0] ?? null;
}

export function katasFor(track: InputTrack, profile: DesktopProfileId): Kata[] {
  return modulesByTrack(track).flatMap((m) => buildModuleKatas(track, m.id, profile));
}

/** A kata by id ("k06", "k06-2"); null when the profile has nothing playable there. */
export function findKata(track: InputTrack, kataId: string, profile: DesktopProfileId): Kata | null {
  const moduleId = kataId.split('-')[0]?.toUpperCase() ?? '';
  return buildModuleKatas(track, moduleId, profile).find((k) => k.id === kataId.toLowerCase()) ?? null;
}

/** Kata id from a route parameter: a kata id ("k05", "k01-2"), a module id ("K05") or a lesson id. */
export function kataIdFromRoute(param: string | undefined, track: InputTrack): string {
  const fallback = track === 'keyboard' ? 'k01' : 'g01';
  if (param === undefined || param === '') return fallback;
  const lesson = allLessons.find((l) => l.id === param && l.track === track);
  if (lesson !== undefined) return lesson.moduleId.toLowerCase();
  const id = param.toLowerCase();
  const [mod, part] = id.split('-');
  const known = modulesByTrack(track).some((m) => m.id.toLowerCase() === mod);
  return known && (part === undefined || /^\d+$/.test(part)) ? id : fallback;
}

/** The scenario a scene challenge plays in a given round. */
export function variantFor(c: Extract<Challenge, { kind: 'scene' }>, round: number): string {
  return c.variants[round % c.variants.length] ?? c.variants[0] ?? '';
}
