/**
 * Katas: ordered sets of challenges played in one live terminal session.
 *
 * Building rules
 * - Lesson kata (a terminal lesson JSON exists for the module): steps are read in order.
 *   `problem` → context line shown above the first challenge; `decode` → the token chip (answerRef)
 *   of the next challenge; `predict` → a quick-fire challenge answered in the strip, played on the
 *   scenario of the next `act`; `act` and `independent` → one `do` challenge per scenario id;
 *   `explain` → the "Why?" card of the latest challenge (or the next one when none precedes it);
 *   `compare` → enables the "Other shells" chip on every challenge.
 * - Module kata (no lesson for the module): the module's scenarios grouped by skill, in the order the
 *   skills first appear; one variant per skill among those available on the profile, chosen by the
 *   seed (`variants[seed % n]`). "Again (new variants)" rebuilds with `seed + 1`.
 * - In a lesson kata the seed also rotates each `do` challenge among the variants of its skill.
 *
 * Chaining rule (applied by the player when a challenge starts)
 *   The live session is kept when `scenario.chain !== 'reset'` AND the scenario's fixture is the
 *   fixture of the current session AND the canonical working directory equals the scenario's start
 *   directory (`homeRelative(profile, scenario.startCwd)`). Otherwise the challenge starts on a fresh
 *   session (`startScenario`) and the strip shows the one-line notice "Fresh terminal for this
 *   challenge." Each challenge is evaluated on the events since it began, with `before` = the state
 *   at its start.
 */
import { lessonsOfTrack } from '@/content/catalog';
import { moduleById } from '@/content/manifest';
import type { Lesson } from '@/content/schema';
import { getScenario, scenariosForModule, scenariosForSkill, type Scenario, type ShellProfileId } from '@/engine/terminal';

export interface PredictChoice {
  readonly id: string;
  readonly label: string;
  readonly correct: boolean;
  readonly feedback: string;
}

export interface KataChallenge {
  /** Unique within the kata. */
  readonly key: string;
  /** Scenario that provides the session (fixture, start folder) and, for `do`, the goal. */
  readonly scenarioId: string;
  /** One-line task shown in the strip. */
  readonly text: string;
  readonly kind: 'do' | 'predict';
  /** Skill whose reference answer feeds the token chip, the Why card and the Other shells chip. */
  readonly answerRef?: string;
  /** The lesson decoded this command for the challenge: the token chip opens by itself. */
  readonly decoded?: boolean;
  readonly predict?: { readonly question: string; readonly choices: readonly PredictChoice[] };
  /** Context line shown above the task (the lesson's problem). */
  readonly context?: string;
  /** Lesson explanation for the Why card. */
  readonly why?: { readonly title: string; readonly text: string };
  /** Show the "Other shells" chip. */
  readonly compare?: boolean;
}

export interface Kata {
  readonly id: string;
  readonly title: string;
  readonly moduleId: string;
  readonly source: 'lesson' | 'module';
  readonly profile: ShellProfileId;
  readonly seed: number;
  readonly challenges: readonly KataChallenge[];
}

/** First sentence(s) up to ~20 words: the strip stays one line. */
export function oneLine(text: string): string {
  const sentences = text.split(/(?<=[.!?])\s+/);
  let out = '';
  for (const s of sentences) {
    const next = out ? `${out} ${s}` : s;
    if (out && next.split(/\s+/).length > 20) break;
    out = next;
  }
  return out;
}

function variantFor(scenario: Scenario, profile: ShellProfileId, seed: number): Scenario {
  const variants = scenariosForSkill(scenario.skillId, profile);
  if (variants.length === 0 || seed === 0) return scenario;
  const i = Math.max(0, variants.findIndex((s) => s.id === scenario.id));
  return variants[(i + seed) % variants.length] ?? scenario;
}

export function lessonKata(lesson: Lesson, profile: ShellProfileId, seed = 0): Kata {
  const out: KataChallenge[] = [];
  let context: string | undefined;
  let decoded: string | undefined;
  let pendingWhy: { title: string; text: string } | undefined;
  const compare = lesson.steps.some((s) => s.kind === 'compare');
  const steps = lesson.steps;
  const nextActScenario = (from: number): string | undefined => {
    for (let i = from; i < steps.length; i += 1) {
      const s = steps[i]!;
      if (s.kind === 'act') return s.scenarioId;
      if (s.kind === 'independent') return s.scenarioIds[0];
    }
    return undefined;
  };
  const push = (c: Omit<KataChallenge, 'key'>) => {
    const withExtras: KataChallenge = {
      ...c,
      key: `${out.length}-${c.kind}-${c.scenarioId}`,
      ...(context && out.length === 0 ? { context } : {}),
      ...(pendingWhy ? { why: pendingWhy } : {}),
      ...(compare ? { compare: true } : {}),
    };
    pendingWhy = undefined;
    out.push(withExtras);
  };
  const doChallenge = (id: string) => {
    const base = getScenario(id);
    if (!base || !base.profiles.includes(profile)) return;
    const sc = variantFor(base, profile, seed);
    push({ scenarioId: sc.id, text: sc.goal, kind: 'do', answerRef: decoded ?? sc.skillId, ...(decoded ? { decoded: true } : {}) });
    decoded = undefined;
  };
  steps.forEach((step, i) => {
    switch (step.kind) {
      case 'problem':
        context = oneLine(step.text);
        break;
      case 'decode':
        decoded = step.answerRef;
        break;
      case 'predict': {
        const scenarioId = nextActScenario(i + 1);
        const sc = scenarioId ? getScenario(scenarioId) : undefined;
        if (!sc || !sc.profiles.includes(profile)) break;
        push({
          scenarioId: sc.id,
          text: step.question,
          kind: 'predict',
          ...(decoded ? { answerRef: decoded, decoded: true } : {}),
          predict: { question: step.question, choices: step.choices },
        });
        break;
      }
      case 'act':
        doChallenge(step.scenarioId);
        break;
      case 'independent':
        for (const id of step.scenarioIds) doChallenge(id);
        break;
      case 'explain': {
        const last = out[out.length - 1];
        if (last && !last.why) out[out.length - 1] = { ...last, why: { title: step.title, text: step.text } };
        else pendingWhy = { title: step.title, text: step.text };
        break;
      }
      case 'compare':
        break;
    }
  });
  return { id: lesson.id, title: lesson.title, moduleId: lesson.moduleId, source: 'lesson', profile, seed, challenges: out };
}

export function moduleKataId(moduleId: string): string {
  return `module-${moduleId}`;
}

export function moduleKata(moduleId: string, profile: ShellProfileId, seed = 0): Kata | null {
  const scenarios = scenariosForModule(moduleId).filter((s) => s.profiles.includes(profile));
  const skills: string[] = [];
  for (const s of scenarios) if (!skills.includes(s.skillId)) skills.push(s.skillId);
  const challenges: KataChallenge[] = [];
  for (const skill of skills) {
    const variants = scenarios.filter((s) => s.skillId === skill);
    const pick = variants[Math.abs(seed) % variants.length];
    if (!pick) continue;
    challenges.push({ key: `${challenges.length}-do-${pick.id}`, scenarioId: pick.id, text: pick.goal, kind: 'do', answerRef: skill, compare: true });
  }
  if (challenges.length === 0) return null;
  const title = moduleById(moduleId as never)?.title ?? `Module ${moduleId}`;
  return { id: moduleKataId(moduleId), title, moduleId, source: 'module', profile, seed, challenges };
}

/** Every kata playable on the profile: lessons first (in catalogue order), then modules without a lesson. */
export function katasFor(profile: ShellProfileId, seed = 0): Kata[] {
  const lessons = lessonsOfTrack('terminal').filter((l) => (l.profiles as readonly string[]).includes(profile));
  const katas: Kata[] = lessons.map((l) => lessonKata(l, profile, seed)).filter((k) => k.challenges.length > 0);
  const covered = new Set(lessons.map((l) => l.moduleId));
  const modules = new Set<string>();
  for (const s of scenariosForModuleIds()) if (!covered.has(s)) modules.add(s);
  for (const m of [...modules].sort()) {
    const k = moduleKata(m, profile, seed);
    if (k) katas.push(k);
  }
  return katas;
}

function scenariosForModuleIds(): string[] {
  const ids: string[] = [];
  for (let n = 1; n <= 30; n += 1) {
    const id = String(n).padStart(2, '0');
    if (scenariosForModule(id).length > 0) ids.push(id);
  }
  return ids;
}

/** Find a kata by id (lesson id or `module-NN`), rebuilt with a seed. */
export function kataById(id: string, profile: ShellProfileId, seed = 0): Kata | undefined {
  if (id.startsWith('module-')) return moduleKata(id.slice('module-'.length), profile, seed) ?? undefined;
  const lesson = lessonsOfTrack('terminal').find((l) => l.id === id);
  return lesson ? lessonKata(lesson, profile, seed) : undefined;
}

/** A one-challenge kata around a single scenario (Dex "Try", review). */
export function singleKata(scenario: Scenario, profile: ShellProfileId): Kata {
  return {
    id: `single-${scenario.id}`,
    title: scenario.goal,
    moduleId: scenario.moduleId,
    source: 'module',
    profile,
    seed: scenario.seed ?? 0,
    challenges: [{ key: `0-do-${scenario.id}`, scenarioId: scenario.id, text: scenario.goal, kind: 'do', answerRef: scenario.skillId, compare: true }],
  };
}
