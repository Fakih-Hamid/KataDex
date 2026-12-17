/**
 * Shared builder and check helpers for the shell family scenarios (help, session, history, names,
 * find, env, script). Every scenario is a `goal` with checks over the final state and the trace,
 * one misconception with a trap (a wrong attempt replayed by the solvability test), hints and
 * reference solutions per profile.
 */
import type { ShellProfileId } from '../../../shared/types.ts';
import { ALL_PROFILES, dialects, type Dialects, type GoalCheck, type GoalQuestion, type GoalTrap, type GoalView, type HintTriple, type Hints, type MisconceptionRule, type Scenario, type Solution } from '../types.ts';

export const BASH: readonly ShellProfileId[] = ['linux-bash'];
export const ZSH: readonly ShellProfileId[] = ['macos-zsh'];
export const POSIX: readonly ShellProfileId[] = ['linux-bash', 'macos-zsh'];
export const CMD: readonly ShellProfileId[] = ['windows-cmd'];
export const PWSH: readonly ShellProfileId[] = ['windows-pwsh'];
export const WINDOWS: readonly ShellProfileId[] = ['windows-cmd', 'windows-pwsh'];
export const NOT_CMD: readonly ShellProfileId[] = ['linux-bash', 'macos-zsh', 'windows-pwsh'];

/** Any password answers a simulated prompt: the simulator never checks or stores it. */
export const PW = 'practice';

export interface ShellGoal {
  readonly id: string;
  /** Skill id, with or without the `terminal.` prefix (e.g. `help.manual`). */
  readonly skill: string;
  readonly module: string;
  readonly fixture: 'shell-project' | 'shell-scripts' | 'shell-policy' | 'shell-media' | 'shell-varlog' | 'shell-build';
  readonly start?: string;
  readonly goal: string;
  readonly checks: readonly GoalCheck[];
  readonly question?: GoalQuestion;
  readonly misconceptions: readonly MisconceptionRule[];
  readonly traps: readonly GoalTrap[];
  readonly concept: string;
  readonly partial: string | Dialects<string>;
  readonly worked: Dialects<string>;
  readonly solution: Dialects<readonly string[]>;
  readonly profiles?: readonly ShellProfileId[];
  readonly confusion?: { readonly code: string; readonly text: string };
  readonly view?: GoalView;
  readonly viewPath?: string;
}

export function goal(g: ShellGoal): Scenario {
  const profiles = g.profiles ?? ALL_PROFILES;
  const partial = typeof g.partial === 'string' ? dialects({ bash: g.partial, cmd: g.partial, pwsh: g.partial }) : dialects(g.partial);
  const worked = dialects(g.worked);
  const hints = {} as Record<ShellProfileId, HintTriple>;
  for (const p of ALL_PROFILES) hints[p] = [g.concept, partial[p], worked[p]];
  const all = dialects(g.solution);
  const solution: Solution = Object.fromEntries(profiles.map((p) => [p, all[p]]));
  return {
    id: g.id,
    kind: 'goal',
    skillId: g.skill.startsWith('terminal.') ? g.skill : `terminal.${g.skill}`,
    moduleId: g.module,
    profiles,
    fixtureId: g.fixture,
    startCwd: g.start ?? '~',
    goal: g.goal,
    hints: hints as Hints,
    solution,
    checks: g.checks,
    chain: 'reset',
    ...(g.view ? { view: g.view } : {}),
    ...(g.viewPath ? { viewPath: g.viewPath } : {}),
    ...(g.question ? { question: g.question } : {}),
    misconceptions: g.misconceptions,
    traps: g.traps,
    ...(g.confusion ? { commonConfusion: g.confusion } : {}),
  };
}

const custom = (check: string, label: string, params: Record<string, unknown> = {}, only?: readonly ShellProfileId[]): GoalCheck => ({
  kind: 'custom',
  check: `shell.${check}`,
  params,
  label,
  ...(only ? { only } : {}),
});

/** Something printed (either stream) matches the regex. */
export const printed = (pattern: string, label: string, only?: readonly ShellProfileId[], i = false): GoalCheck => custom('printed', label, { pattern, ...(i ? { i: true } : {}) }, only);
/** Nothing printed matches the regex. */
export const notPrinted = (pattern: string, label: string, only?: readonly ShellProfileId[]): GoalCheck => custom('notPrinted', label, { pattern }, only);
export const closed: GoalCheck = { kind: 'sessionClosed', label: 'the session is closed' };
export const usedHistory: GoalCheck = custom('usedHistory', 'the line came from the history');
export const aliasDefined = (name: string, label: string, contains?: string, only?: readonly ShellProfileId[]): GoalCheck => custom('aliasDefined', label, { name, ...(contains ? { contains } : {}) }, only);
export const aliasAbsent = (name: string, label: string): GoalCheck => custom('aliasAbsent', label, { name });
export const pathHas = (dir: string, label: string, first = false): GoalCheck => custom('pathHas', label, { dir, ...(first ? { first: true } : {}) });
export const pathLost: GoalCheck = custom('pathLost', 'PATH lost its system folders');
export const rcMatches = (pattern: string, label: string, only?: readonly ShellProfileId[]): GoalCheck => custom('rcMatches', label, { pattern }, only);
export const policyIs = (allowed: readonly string[], label: string, scope?: string): GoalCheck => custom('policyIs', label, { allowed, ...(scope ? { scope } : {}) });
export const optionsSet = (names: readonly string[], label: string, only?: readonly ShellProfileId[]): GoalCheck => custom('optionsSet', label, { names }, only);
export const ranTimes = (name: readonly string[], min: number, label: string, only?: readonly ShellProfileId[]): GoalCheck => custom('ranTimes', label, { name, min }, only);
export const exists = (path: string, label: string, type?: 'file' | 'dir' | 'link'): GoalCheck => ({ kind: 'pathExists', path, label, ...(type ? { type } : {}) });
export const absent = (path: string, label: string): GoalCheck => ({ kind: 'pathAbsent', path, label });
export const choice = (text: string, truth: string, decoys: readonly string[]): GoalQuestion => ({ text, answer: { type: 'choice', truth: { kind: 'literal', value: truth }, decoys } });
export const customChoice = (text: string, truth: string, params: Record<string, unknown>, decoys: readonly string[]): GoalQuestion => ({ text, answer: { type: 'choice', truth: { kind: 'custom', truth: `shell.${truth}`, params }, decoys } });
