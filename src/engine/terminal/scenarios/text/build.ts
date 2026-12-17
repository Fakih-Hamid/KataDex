/**
 * Authoring helpers for the text family's goal scenarios: one builder (`goal`) that fills hints for every
 * profile, reference solutions per dialect and the common confusion, plus short constructors for the
 * family's custom checks (`text.*`, registered in families/text.ts). Fixture: text-lab.
 */
import type { ShellProfileId } from '../../../shared/types.ts';
import { ALL_PROFILES, dialects, type CommonConfusion, type Dialects, type GoalCheck, type GoalTrap, type GoalView, type HintTriple, type Hints, type MisconceptionRule, type MisconceptionWhen, type Scenario, type Solution } from '../types.ts';

export const P: readonly ShellProfileId[] = ['linux-bash', 'macos-zsh'];
export const B: readonly ShellProfileId[] = ['linux-bash'];
export const Z: readonly ShellProfileId[] = ['macos-zsh'];
export const C: readonly ShellProfileId[] = ['windows-cmd'];
export const W: readonly ShellProfileId[] = ['windows-pwsh'];
export const WIN: readonly ShellProfileId[] = ['windows-cmd', 'windows-pwsh'];
export const ALL = ALL_PROFILES;

export interface TextGoal {
  /** `term-<module>-<slug>-<variant>`; the module is read from the id. */
  readonly id: string;
  /** Skill id without the `terminal.` prefix (`read.head`). */
  readonly skill: string;
  readonly goal: string;
  readonly checks: readonly GoalCheck[];
  readonly mis?: readonly MisconceptionRule[];
  readonly traps?: readonly GoalTrap[];
  readonly concept: string;
  readonly partial: string | Dialects<string>;
  readonly worked: Dialects<string>;
  readonly solution: Partial<Dialects<readonly string[]>> & { readonly bash?: readonly string[] };
  readonly profiles?: readonly ShellProfileId[];
  readonly confusion?: CommonConfusion;
  readonly view?: GoalView;
  readonly viewPath?: string;
  readonly chain?: 'auto' | 'reset';
  /** Fixture and start folder (default: text-lab, the home folder). */
  readonly fixture?: string;
  readonly start?: string;
}

export function goal(g: TextGoal): Scenario {
  const profiles = g.profiles ?? ALL_PROFILES;
  const partial = typeof g.partial === 'string' ? dialects({ bash: g.partial, cmd: g.partial, pwsh: g.partial }) : dialects(g.partial);
  const worked = dialects(g.worked);
  const hints = {} as Record<ShellProfileId, HintTriple>;
  for (const p of ALL_PROFILES) hints[p] = [g.concept, partial[p], worked[p]];
  const sol: Record<ShellProfileId, readonly string[] | undefined> = {
    'linux-bash': g.solution.bash,
    'macos-zsh': g.solution.zsh ?? g.solution.bash,
    'windows-cmd': g.solution.cmd,
    'windows-pwsh': g.solution.pwsh,
  };
  const solution: Solution = Object.fromEntries(profiles.map((p) => [p, sol[p] ?? []]));
  const first = g.mis?.[0];
  const confusion = g.confusion ?? (first ? { code: first.code, text: first.text } : undefined);
  const moduleId = /^term-(\d{2})-/.exec(g.id)?.[1] ?? '04';
  return {
    id: g.id,
    kind: 'goal',
    skillId: `terminal.${g.skill}`,
    moduleId,
    profiles,
    fixtureId: g.fixture ?? 'text-lab',
    startCwd: g.start ?? '~',
    goal: g.goal,
    hints: hints as Hints,
    solution,
    checks: g.checks,
    view: g.view ?? 'file',
    ...(g.viewPath ? { viewPath: g.viewPath } : {}),
    chain: g.chain ?? 'reset',
    ...(g.mis ? { misconceptions: g.mis } : {}),
    ...(g.traps ? { traps: g.traps } : {}),
    ...(confusion ? { commonConfusion: confusion } : {}),
  };
}

/** `powershell -NoProfile -Command "…"` as typed in cmd.exe. */
export function ps(line: string): string {
  return `powershell -NoProfile -Command "${line}"`;
}

// ───────────────────────────── Checks ─────────────────────────────

const custom = (check: string, label: string, params: Record<string, unknown>, only?: readonly ShellProfileId[]): GoalCheck => ({ kind: 'custom', check: `text.${check}`, params, label, ...(only ? { only } : {}) });

export interface LinesSpec {
  readonly skip?: number;
  readonly head?: number;
  readonly tail?: number;
  readonly grep?: string;
  readonly invert?: boolean;
  readonly ignoreCase?: boolean;
  readonly sort?: { readonly field?: number; readonly numeric?: boolean; readonly desc?: boolean };
  readonly fields?: readonly number[];
  readonly sep?: string;
  readonly chars?: readonly [number, number];
  readonly replace?: readonly [string, string];
  readonly deleteDigits?: boolean;
  readonly upper?: boolean;
  readonly suffix?: boolean;
  readonly numbered?: boolean;
}

/** One line printed exactly the lines computed from `path` (see families/text.ts `printedLines`). */
export const lines = (path: string, spec: LinesSpec, label: string, only?: readonly ShellProfileId[]): GoalCheck => custom('printedLines', label, { path, ...spec }, only);
export const exact = (want: readonly string[], label: string, opts: { trim?: boolean; only?: readonly ShellProfileId[] } = {}): GoalCheck => custom('printedExactly', label, { lines: want, ...(opts.trim ? { trim: true } : {}) }, opts.only);
export const all = (want: readonly string[], label: string, without: readonly string[] = [], only?: readonly ShellProfileId[]): GoalCheck => custom('printedAll', label, { lines: want, without }, only);
export const num = (value: number | string, label: string, only?: readonly ShellProfileId[]): GoalCheck => custom('printedNumber', label, { value: String(value) }, only);
export const whole = (path: string): GoalCheck => custom('printedWholeFile', 'printed the whole file at once', { path });
export const paged = (label = 'read it in the pager', min = 1): GoalCheck => custom('pagedWithKeys', label, { min });
export const pagedTo = (text: string, label: string): GoalCheck => custom('pagedTo', label, { text });
export const pagerSearched = (pattern: string, label: string): GoalCheck => custom('pagerSearched', label, { pattern });
export const lacks = (path: string, text: string, label: string, only?: readonly ShellProfileId[]): GoalCheck => custom('fileLacks', label, { path, text }, only);
export const chained = (op: '&&' | '||' | ';', label: string): GoalCheck => custom('chainedWith', label, { op });
export const stderrClean = (label: string): GoalCheck => custom('stderrClean', label, {});
export const matches = (pattern: string, label: string, only?: readonly ShellProfileId[]): GoalCheck => ({ kind: 'outputMatches', pattern, label, ...(only ? { only } : {}) });
export const fileIs = (path: string, text: string, label: string, only?: readonly ShellProfileId[]): GoalCheck => ({ kind: 'fileEquals', path, text, label, ...(only ? { only } : {}) });
export const fileHas = (path: string, text: string, label: string, only?: readonly ShellProfileId[]): GoalCheck => ({ kind: 'fileContains', path, text, label, ...(only ? { only } : {}) });
export const exists = (path: string, label: string, type?: 'file' | 'dir'): GoalCheck => ({ kind: 'pathExists', path, label, ...(type ? { type } : {}) });
export const absent = (path: string, label: string): GoalCheck => ({ kind: 'pathAbsent', path, label });
export const ran = (name: string | readonly string[], label: string, only?: readonly ShellProfileId[]): GoalCheck => ({ kind: 'commandRan', name, label, ...(only ? { only } : {}) });
export const piped = (label = 'used a pipe |', only?: readonly ShellProfileId[]): GoalCheck => ({ kind: 'usedPipe', label, ...(only ? { only } : {}) });
export const redirected = (stream: 'stdout' | 'stderr' | 'all' | 'stdin', label: string, only?: readonly ShellProfileId[]): GoalCheck => ({ kind: 'usedRedirection', stream, label, ...(only ? { only } : {}) });

// ───────────────────────────── Misconceptions and traps ─────────────────────────────

export function m(code: string, text: string, when: MisconceptionWhen, only?: readonly ShellProfileId[], fatal?: boolean): MisconceptionRule {
  return { code, text, when, ...(only ? { only } : {}), ...(fatal ? { fatal: true } : {}) };
}

export function trap(profiles: readonly ShellProfileId[], steps: readonly string[], misconception: string): GoalTrap {
  return { profiles, steps, misconception };
}

export const cmdRan = (name: string, opts: { withFlag?: string; withoutFlag?: string } = {}): MisconceptionWhen => ({ commandRan: name, ...opts });
export const holds = (check: GoalCheck): MisconceptionWhen => ({ check });
