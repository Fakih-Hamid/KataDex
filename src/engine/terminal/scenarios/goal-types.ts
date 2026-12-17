/**
 * The generic `goal` scenario: declarative checks over the final state and the trace, an optional
 * question whose answer is computed from world truth, misconception rules, and the side panel to show.
 * Evaluated by `goal.ts`; documented with a worked example in docs/TERMINAL_FAMILIES.md.
 *
 * Paths are home-relative (`~/backup/report.txt`) or absolute; they are translated per profile.
 */
import type { ShellProfileId } from '../../shared/types.ts';
import type { ErrorCode, JobState, TerminalEvent } from '../types.ts';

type P = string;

/** One condition of the goal. `label` is the checklist line (short, imperative-free: "report.txt in backup"). */
export type GoalCheck = (
  | { readonly kind: 'cwdIs'; readonly path: P }
  | { readonly kind: 'pathExists'; readonly path: P; readonly type?: 'file' | 'dir' | 'link' }
  | { readonly kind: 'pathAbsent'; readonly path: P }
  | { readonly kind: 'fileContains'; readonly path: P; readonly text: string }
  | { readonly kind: 'fileEquals'; readonly path: P; readonly text: string }
  /** The link at `path` resolves to `target`. */
  | { readonly kind: 'linkTargets'; readonly path: P; readonly target: P }
  /** Octal string such as `755`. */
  | { readonly kind: 'modeIs'; readonly path: P; readonly mode: string }
  | { readonly kind: 'ownerIs'; readonly path: P; readonly owner: string; readonly group?: string }
  /** `value` omitted: the variable must be set; `absent`: must be unset. */
  | { readonly kind: 'envVar'; readonly name: string; readonly value?: string; readonly absent?: boolean; readonly exported?: boolean }
  /** Survives a new session: in the rc file (`rc`) or the Windows user environment (`user`). */
  | { readonly kind: 'envPersisted'; readonly name: string; readonly value?: string; readonly where: 'rc' | 'user' }
  | { readonly kind: 'processAbsent'; readonly name: string }
  | { readonly kind: 'processRunning'; readonly name: string }
  | { readonly kind: 'serviceState'; readonly unit: string; readonly active?: string; readonly enabled?: string }
  | { readonly kind: 'jobState'; readonly command: string; readonly state: JobState | 'absent' }
  | { readonly kind: 'gitClean'; readonly repo: P }
  | { readonly kind: 'gitCommitContains'; readonly repo: P; readonly path: string; readonly message?: string }
  | { readonly kind: 'gitBranch'; readonly repo: P; readonly branch: string }
  | { readonly kind: 'remoteHasCommit'; readonly repo: P; readonly message?: string }
  | { readonly kind: 'packageInstalled'; readonly manager: string; readonly name: string; readonly installed?: boolean }
  | { readonly kind: 'containerState'; readonly name: string; readonly status: string }
  | { readonly kind: 'archiveContains'; readonly path: P; readonly entries: readonly string[] }
  /** A regular expression (source) matched against everything printed on the stream (default stdout). */
  | { readonly kind: 'outputMatches'; readonly pattern: string; readonly stream?: 'stdout' | 'stderr' }
  | { readonly kind: 'lastStatus'; readonly status: number | 'zero' | 'nonzero' }
  /** The local session was closed (`exit`, `logout`): the terminal shows "New terminal". */
  | { readonly kind: 'sessionClosed' }
  | { readonly kind: 'usedRedirection'; readonly op?: string; readonly stream?: 'stdout' | 'stderr' | 'all' | 'stdin' }
  | { readonly kind: 'usedPipe'; readonly stages?: readonly string[] }
  /** No command named `command` (canonical or as typed) ran with `flag` among its arguments. */
  | { readonly kind: 'notUsedFlag'; readonly command: string; readonly flag: string }
  /** A command with one of these names ran (canonical name or as typed, case-insensitive on Windows). */
  | { readonly kind: 'commandRan'; readonly name: string | readonly string[]; readonly status?: 'zero' | 'nonzero' }
  /** An event of this type was emitted (e.g. `question` for a confirmation prompt). */
  | { readonly kind: 'eventSeen'; readonly type: TerminalEvent['type'] }
  /** A family-registered check, `<family>.<name>` (see families/*.ts `checks`). */
  | { readonly kind: 'custom'; readonly check: string; readonly params?: Readonly<Record<string, unknown>> }
) & {
  /** Checklist line shown to the learner. */
  readonly label: string;
  /** Profiles the check applies to (default: every profile of the scenario). */
  readonly only?: readonly ShellProfileId[];
};

/** Where a question's answer comes from: always computed, never typed by the author as output. */
export type Truth =
  | { readonly kind: 'literal'; readonly value: string }
  | { readonly kind: 'fileLineCount'; readonly path: P }
  | { readonly kind: 'fileLine'; readonly path: P; readonly line: number | 'last' }
  | { readonly kind: 'childCount'; readonly path: P; readonly type?: 'file' | 'dir' }
  | { readonly kind: 'entryName'; readonly path: P; readonly pick: 'first' | 'last' }
  | { readonly kind: 'linkTarget'; readonly path: P }
  | { readonly kind: 'envValue'; readonly name: string }
  | { readonly kind: 'processPid'; readonly name: string }
  | { readonly kind: 'custom'; readonly truth: string; readonly params?: Readonly<Record<string, unknown>> };

export type AnswerSpec =
  | { readonly type: 'number'; readonly truth: Truth }
  | { readonly type: 'text'; readonly truth: Truth; readonly caseSensitive?: boolean }
  | { readonly type: 'path'; readonly truth: Truth }
  /** The truth plus decoys, shuffled deterministically by the scenario seed. */
  | { readonly type: 'choice'; readonly truth: Truth; readonly decoys: readonly string[] };

export interface GoalQuestion {
  readonly text: string;
  readonly answer: AnswerSpec;
  /** Compute the truth on the start state (default) or the final state. */
  readonly at?: 'start' | 'end';
}

/** Condition that reveals a misconception. */
export type MisconceptionWhen =
  | { readonly commandRan: string; readonly withFlag?: string; readonly withoutFlag?: string }
  | { readonly errorCode: ErrorCode }
  | { readonly eventSeen: TerminalEvent['type'] }
  /** The check holds (e.g. the original file is gone after a copy task). */
  | { readonly check: GoalCheck }
  | { readonly answer: string }
  | { readonly all: readonly MisconceptionWhen[] }
  | { readonly any: readonly MisconceptionWhen[] };

export interface MisconceptionRule {
  /** Stable code, e.g. `mv-overwrites-silently`. */
  readonly code: string;
  /** One sentence shown under the challenge strip. */
  readonly text: string;
  readonly when: MisconceptionWhen;
  /** The attempt cannot reach the goal any more (data lost): the UI offers a quiet reset. */
  readonly fatal?: boolean;
  readonly only?: readonly ShellProfileId[];
}

/** Side panel the exercise shows next to the terminal. */
export type GoalView = 'tree' | 'file' | 'processes' | 'services' | 'logs' | 'git' | 'network' | 'containers' | 'env';

/** A deliberately wrong attempt, replayed by the solvability test: it must miss the goal and trigger `misconception`. */
export interface GoalTrap {
  readonly profiles: readonly ShellProfileId[];
  readonly steps: readonly string[];
  readonly misconception: string;
}

export interface GoalSpec {
  readonly checks: readonly GoalCheck[];
  readonly question?: GoalQuestion;
  readonly misconceptions?: readonly MisconceptionRule[];
  readonly view?: GoalView;
  /** Path shown by the `file` view. */
  readonly viewPath?: P;
  readonly traps?: readonly GoalTrap[];
}
