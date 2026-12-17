/**
 * The journey: every kata of every track in one ordered path, like levels in a game.
 * A stage is done when each skill it practises has been demonstrated on the learner's profile
 * (derived from review records: nothing new is stored). "Next" is the first stage not done.
 */
import { skillsOfTrack } from '@/content/catalog';
import type { DesktopProfileId, ShellProfileId, TrackId } from '@/engine/shared/types';
import { getScenario } from '@/engine/terminal';
import type { ReviewRecord } from '@/engine/review/types';
import { katasFor as inputKatas } from '../input/kata';
import { katasFor as terminalKatas } from '../terminal/kata';
import { katasFor as socKatas } from '../soc/kata';
import { katasFor as infraKatas } from '../infra/kata';
import { katasFor as pythonKatas } from '../code/python/kata';
import { katasFor as sqlKatas } from '../code/sql/kata';
import type { Route } from '../router';

export type WorldId = 'terminal' | 'keyboard' | 'trackpad' | 'python' | 'sql' | 'infra' | 'soc';

export interface Stage {
  readonly id: string;
  readonly world: WorldId;
  readonly title: string;
  readonly route: Route;
  /** Skills practised here, with the profile they are practised on. */
  readonly skills: readonly string[];
  readonly profile: string;
}

export interface World {
  readonly id: WorldId;
  readonly dest: 'terminal' | 'input' | 'code' | 'infra' | 'soc';
  readonly stages: readonly Stage[];
}

export interface JourneyPrefs {
  readonly shellProfile: ShellProfileId;
  readonly desktopProfile: DesktopProfileId;
}

const unique = (xs: readonly string[]) => [...new Set(xs)];

/** Beginner-first order for the terminal world: move, read, handle files, then everything else by module. */
const TERMINAL_START = ['02', '04', '05', '06', '03', '01'];
function terminalRank(moduleId: string): number {
  const i = TERMINAL_START.indexOf(moduleId);
  return i >= 0 ? i : TERMINAL_START.length;
}

export function buildJourney(prefs: JourneyPrefs): World[] {
  const shell = prefs.shellProfile;
  const desk = prefs.desktopProfile;
  const term = [...terminalKatas(shell)]
    .sort((a, b) => terminalRank(a.moduleId) - terminalRank(b.moduleId) || a.moduleId.localeCompare(b.moduleId) || a.id.localeCompare(b.id))
    .map<Stage>((k) => ({
      id: `terminal:${k.id}`,
      world: 'terminal',
      title: k.title,
      route: { kind: 'terminal', profile: shell, lessonId: k.id },
      skills: unique(k.challenges.filter((c) => c.kind === 'do').map((c) => getScenario(c.scenarioId)?.skillId ?? c.answerRef ?? '').filter(Boolean)),
      profile: shell,
    }));
  const input = (track: 'keyboard' | 'trackpad'): Stage[] =>
    inputKatas(track, desk).map((k) => ({
      id: `${track}:${k.id}`,
      world: track,
      title: k.title,
      route: { kind: 'input', device: track, profile: desk, lessonId: k.id },
      skills: unique(k.challenges.filter((c) => c.kind === 'scene').map((c) => c.skillId)),
      profile: desk,
    }));
  const lab = (track: 'infra' | 'soc'): Stage => ({
    id: `${track}:lab`,
    world: track,
    title: track === 'infra' ? 'Infrastructure lab' : 'SOC case',
    route: track === 'infra' ? { kind: 'infra' } : { kind: 'soc' },
    skills: skillsOfTrack(track as TrackId).map((s) => s.id),
    profile: track,
  });
  const codeStages = (lang: 'python' | 'sql'): Stage[] =>
    (lang === 'python' ? pythonKatas() : sqlKatas()).map((k) => ({
      id: `${lang}:${k.id}`,
      world: lang,
      title: k.title,
      route: { kind: 'code', lang, kata: k.id },
      skills: [...k.skills],
      profile: lang,
    }));
  const infraStages = (): Stage[] => {
    const katas = infraKatas();
    if (katas.length === 0) return [lab('infra')];
    return katas.map((k) => ({ id: `infra:${k.id}`, world: 'infra', title: k.title, route: { kind: 'infra', kata: k.id }, skills: [...k.skills], profile: 'infra' }));
  };
  const socStages = (): Stage[] => {
    const katas = socKatas();
    if (katas.length === 0) return [lab('soc')];
    return katas.map((k) => ({ id: `soc:${k.id}`, world: 'soc', title: k.title, route: { kind: 'soc', kata: k.id }, skills: [...k.skills], profile: 'soc' }));
  };
  return [
    { id: 'terminal', dest: 'terminal', stages: term },
    { id: 'keyboard', dest: 'input', stages: input('keyboard') },
    { id: 'trackpad', dest: 'input', stages: input('trackpad') },
    { id: 'python', dest: 'code', stages: codeStages('python') },
    { id: 'sql', dest: 'code', stages: codeStages('sql') },
    { id: 'infra', dest: 'infra', stages: infraStages() },
    { id: 'soc', dest: 'soc', stages: socStages() },
  ];
}

/** Skills shown at least once without failing on that profile (guided counts: it was done). */
function practised(records: readonly ReviewRecord[]): Set<string> {
  const done = new Set<string>();
  for (const r of records) {
    if (r.lastOutcome === 'success' || r.lastOutcome === 'assisted' || r.state === 'demonstrated' || r.state === 'retained' || r.independentSuccesses > 0) {
      done.add(`${r.skillId}|${r.profile}`);
    }
  }
  return done;
}

export type StageStatus = 'done' | 'next' | 'open';

export interface JourneyView {
  readonly worlds: readonly World[];
  readonly status: ReadonlyMap<string, StageStatus>;
  readonly next: Stage | undefined;
  readonly doneCount: number;
  readonly total: number;
}

/** Lab worlds (code, infra, soc) records carry a non-shell profile id; accept any profile for those worlds. */
function stageDone(stage: Stage, done: Set<string>, anyProfile: Set<string>): boolean {
  if (stage.skills.length === 0) return false;
  const lab = stage.world !== 'terminal' && stage.world !== 'keyboard' && stage.world !== 'trackpad';
  return stage.skills.every((s) => (lab ? anyProfile.has(s) : done.has(`${s}|${stage.profile}`)));
}

export function viewJourney(worlds: readonly World[], records: readonly ReviewRecord[]): JourneyView {
  const done = practised(records);
  const anyProfile = new Set([...done].map((k) => k.split('|')[0] ?? ''));
  const status = new Map<string, StageStatus>();
  let next: Stage | undefined;
  let doneCount = 0;
  let total = 0;
  for (const w of worlds) {
    for (const s of w.stages) {
      total += 1;
      if (stageDone(s, done, anyProfile)) {
        status.set(s.id, 'done');
        doneCount += 1;
      } else if (next === undefined) {
        next = s;
        status.set(s.id, 'next');
      } else status.set(s.id, 'open');
    }
  }
  return { worlds, status, next, doneCount, total };
}

/** The stage after `stageId` in journey order (crosses worlds), for "Continue" at the end of a kata. */
export function stageAfter(worlds: readonly World[], stageId: string): Stage | undefined {
  const all = worlds.flatMap((w) => w.stages);
  const i = all.findIndex((s) => s.id === stageId);
  return i >= 0 ? all[i + 1] : undefined;
}
