/**
 * Authoring helper for the tools family's goal scenarios (git, packages, docker, archives, backups).
 * Same shape as the files pilot: one-line goal, checks on the final state, one-sentence misconceptions
 * with traps, three hints per profile and a reference solution per declared profile.
 */
import type { ShellProfileId } from '../../../shared/types.ts';
import { ALL_PROFILES, dialects, type Dialects, type GoalCheck, type GoalQuestion, type GoalTrap, type GoalView, type HintTriple, type Hints, type MisconceptionRule, type MisconceptionWhen, type Scenario, type Solution } from '../types.ts';

export const ALL: readonly ShellProfileId[] = ALL_PROFILES;
export const POSIX: readonly ShellProfileId[] = ['linux-bash', 'macos-zsh'];
export const LINUX: readonly ShellProfileId[] = ['linux-bash'];
export const MACOS: readonly ShellProfileId[] = ['macos-zsh'];
export const WINDOWS: readonly ShellProfileId[] = ['windows-cmd', 'windows-pwsh'];
export const CMD: readonly ShellProfileId[] = ['windows-cmd'];
export const PWSH: readonly ShellProfileId[] = ['windows-pwsh'];

export interface ToolsGoal {
  readonly id: string;
  /** Skill id without the `terminal.` prefix, e.g. `git.status`. */
  readonly skill: string;
  readonly module: '10' | '24' | '25' | '26';
  readonly fixture: string;
  readonly start?: string;
  readonly goal: string;
  readonly checks: readonly GoalCheck[];
  readonly question?: GoalQuestion;
  readonly misconceptions?: readonly MisconceptionRule[];
  readonly traps?: readonly GoalTrap[];
  readonly concept: string;
  readonly partial: string | Dialects<string>;
  readonly worked: string | Dialects<string>;
  readonly solution: readonly string[] | Dialects<readonly string[]>;
  readonly profiles?: readonly ShellProfileId[];
  readonly confusion?: { readonly code: string; readonly text: string };
  readonly view?: GoalView;
  readonly viewPath?: string;
  readonly chain?: 'auto' | 'reset';
}

function per<T>(v: T | Dialects<T>, isPlain: (x: unknown) => boolean): Record<ShellProfileId, T> {
  return isPlain(v) ? dialects({ bash: v as T, cmd: v as T, pwsh: v as T }) : dialects(v as Dialects<T>);
}

export function goal(g: ToolsGoal): Scenario {
  const profiles = g.profiles ?? ALL_PROFILES;
  const partial = per(g.partial, (x) => typeof x === 'string');
  const worked = per(g.worked, (x) => typeof x === 'string');
  const hints = {} as Record<ShellProfileId, HintTriple>;
  for (const p of ALL_PROFILES) hints[p] = [g.concept, partial[p], worked[p]];
  const all = per<readonly string[]>(g.solution, (x) => Array.isArray(x));
  const solution: Solution = Object.fromEntries(profiles.map((p) => [p, all[p]]));
  return {
    id: g.id,
    kind: 'goal',
    skillId: `terminal.${g.skill}`,
    moduleId: g.module,
    profiles,
    fixtureId: g.fixture,
    startCwd: g.start ?? '~',
    goal: g.goal,
    hints: hints as Hints,
    solution,
    checks: g.checks,
    view: g.view ?? 'tree',
    chain: g.chain ?? 'reset',
    ...(g.viewPath ? { viewPath: g.viewPath } : {}),
    ...(g.question ? { question: g.question } : {}),
    ...(g.misconceptions ? { misconceptions: g.misconceptions } : {}),
    ...(g.traps ? { traps: g.traps } : {}),
    ...(g.confusion ? { commonConfusion: g.confusion } : {}),
  };
}

/** A `tools.<name>` custom check. */
export function custom(name: string, params: Readonly<Record<string, unknown>>, label: string, only?: readonly ShellProfileId[]): GoalCheck {
  return { kind: 'custom', check: `tools.${name}`, params, label, ...(only ? { only } : {}) };
}

/** A program run (`{ program, sub, flag(s), notFlag, target, status }`) as a check. */
export function ran(params: Readonly<Record<string, unknown>>, label: string, only?: readonly ShellProfileId[]): GoalCheck {
  return custom('ranTool', params, label, only);
}

export function when(check: GoalCheck): MisconceptionWhen {
  return { check };
}

export function confusion(code: string, text: string, w: MisconceptionWhen, opts: { fatal?: boolean; only?: readonly ShellProfileId[] } = {}): MisconceptionRule {
  return { code, text, when: w, ...(opts.fatal ? { fatal: true } : {}), ...(opts.only ? { only: opts.only } : {}) };
}

export function trap(profiles: readonly ShellProfileId[], steps: readonly string[], misconception: string): GoalTrap {
  return { profiles, steps, misconception };
}

export const exists = (path: string, label: string, type?: 'file' | 'dir' | 'link', only?: readonly ShellProfileId[]): GoalCheck => ({ kind: 'pathExists', path, label, ...(type ? { type } : {}), ...(only ? { only } : {}) });
export const absent = (path: string, label: string, only?: readonly ShellProfileId[]): GoalCheck => ({ kind: 'pathAbsent', path, label, ...(only ? { only } : {}) });
export const contains = (path: string, text: string, label: string, only?: readonly ShellProfileId[]): GoalCheck => ({ kind: 'fileContains', path, text, label, ...(only ? { only } : {}) });

export function confusionText(code: string, text: string): { readonly code: string; readonly text: string } {
  return { code, text };
}
