/**
 * Scenario types and authoring helpers for the terminal track. IDs are stable:
 * `term-<module>-<slug>-<variant>`. Paths inside scenarios are home-relative (`~`, `~/Documents`,
 * `~/My notes`) or absolute POSIX/Windows paths, so one scenario serves every profile.
 */
import { SHELL_PROFILES, type ShellProfileId } from '../../shared/types.ts';
import type { GoalSpec } from './goal-types.ts';

export type * from './goal-types.ts';

export type HomePath = string;

export type ScenarioKind = 'reach-dir' | 'identify-path' | 'identify-entry' | 'count' | 'history-edit' | 'read-file' | 'goal';

/** [conceptual, partial, worked] */
export type HintTriple = readonly [string, string, string];
export type Hints = Readonly<Record<ShellProfileId, HintTriple>>;

/** A reference solution step: a line to submit, or a history key. */
export type SolutionStep = string | { readonly recall: 'up' | 'down' };
export type Solution = Partial<Record<ShellProfileId, readonly SolutionStep[]>>;

export interface CommonConfusion {
  /** Stable misconception code, e.g. `cd-dotdot-without-space`. */
  readonly code: string;
  readonly text: string;
}

export interface ScenarioBase {
  readonly id: string;
  readonly skillId: string;
  readonly moduleId: string;
  readonly profiles: readonly ShellProfileId[];
  readonly fixtureId: string;
  readonly startCwd: HomePath;
  /** English task statement shown to the learner. */
  readonly goal: string;
  readonly hints: Hints;
  /** Methods accepted as demonstrating the skill (documentation for the UI). */
  readonly acceptedMethods?: readonly string[];
  readonly commonConfusion?: CommonConfusion;
  /** Reference solution per profile, used by the solvability tests and the worked hint. */
  readonly solution: Solution;
  /** Deterministic seed when the scenario was generated from a template. */
  readonly seed?: number;
  /**
   * Kata chaining: `auto` (default) keeps the live session when the fixture matches and the shell is
   * already in `startCwd`; `reset` always starts from a fresh fixture (with a one-line notice).
   */
  readonly chain?: 'auto' | 'reset';
}

export type Scenario = ScenarioBase &
  (
    | { readonly kind: 'reach-dir'; readonly target: HomePath; readonly requireFailedAttemptFirst?: boolean }
    | { readonly kind: 'identify-path'; readonly choices: readonly HomePath[] }
    | {
        readonly kind: 'identify-entry';
        readonly dir: HomePath;
        readonly pick: 'first' | 'last' | 'only-file' | 'with-space';
        readonly question: string;
        readonly decoys: readonly string[];
      }
    | {
        readonly kind: 'count';
        readonly file: HomePath;
        readonly literal: string;
        readonly ignoreCase: boolean;
        readonly measure: 'matching-lines' | 'first-match-line';
        readonly question: string;
      }
    | { readonly kind: 'history-edit'; readonly target: HomePath }
    | { readonly kind: 'read-file'; readonly file: HomePath; readonly pick: 'first-line' | 'last-line'; readonly question: string }
    | ({ readonly kind: 'goal' } & GoalSpec)
  );

export type ScenarioOf<K extends ScenarioKind> = Extract<Scenario, { kind: K }>;

// ───────────────────────────── Authoring helpers ─────────────────────────────

export interface Family<T> {
  readonly posix: T;
  readonly cmd: T;
  readonly pwsh: T;
}

export function family<T>(f: Family<T>): Record<ShellProfileId, T> {
  return { 'linux-bash': f.posix, 'macos-zsh': f.posix, 'windows-cmd': f.cmd, 'windows-pwsh': f.pwsh };
}

export function hints(conceptual: string, partial: string | Family<string>, worked: Family<string>): Hints {
  const p = typeof partial === 'string' ? family({ posix: partial, cmd: partial, pwsh: partial }) : family(partial);
  const w = family(worked);
  const out = {} as Record<ShellProfileId, HintTriple>;
  for (const id of SHELL_PROFILES) out[id] = [conceptual, p[id], w[id]];
  return out;
}

export function solution(f: Family<readonly SolutionStep[]>): Solution {
  return family(f);
}


/** Per-profile values where bash and zsh may differ. */
export interface Dialects<T> {
  readonly bash: T;
  readonly zsh?: T;
  readonly cmd: T;
  readonly pwsh: T;
}

export function dialects<T>(d: Dialects<T>): Record<ShellProfileId, T> {
  return { 'linux-bash': d.bash, 'macos-zsh': d.zsh ?? d.bash, 'windows-cmd': d.cmd, 'windows-pwsh': d.pwsh };
}

export const ALL_PROFILES = SHELL_PROFILES;
