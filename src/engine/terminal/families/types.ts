/**
 * A command family: the commands for one group of skills, in every dialect, plus optional goal checks
 * and question truths that its scenarios need. Families plug into the registry (`index.ts`) and never
 * edit the shared profile files. See docs/TERMINAL_FAMILIES.md.
 */
import type { CommandDef } from '../profiles/profile.ts';
import type { PosixFlavor } from '../profiles/posix.ts';
import type { TerminalEvent, TerminalState } from '../types.ts';

export type FamilyId = 'core' | 'files' | 'text' | 'shell' | 'system' | 'network' | 'tools';

export type CommandTable = Readonly<Record<string, CommandDef>>;

export interface PwshDialect {
  /** Cmdlets keyed by lower-case canonical name (`copy-item`). */
  readonly cmdlets: CommandTable;
  /** Alias (lower-case) → canonical cmdlet name, only aliases that exist on a clean PowerShell 7 on Windows. */
  readonly aliases?: Readonly<Record<string, string>>;
  /** Get-Help pages for the family's cmdlets, by canonical name. */
  readonly help?: Readonly<Record<string, { readonly synopsis: string; readonly syntax: string }>>;
  /** Module shown by Get-Command, by canonical name. */
  readonly modules?: Readonly<Record<string, string>>;
}

/** Everything a goal check or a question truth may read. */
export interface GoalContext {
  readonly state: TerminalState;
  /** Every event of the attempt, in order. */
  readonly events: readonly TerminalEvent[];
}

export type CustomCheck = (ctx: GoalContext, params: Readonly<Record<string, unknown>>) => boolean;
export type CustomTruth = (ctx: GoalContext, params: Readonly<Record<string, unknown>>) => string | number;

export interface CommandFamily {
  readonly id: FamilyId;
  /** Who maintains the family (a role, never a person's name). */
  readonly owner: string;
  /** Skill-id prefixes covered, e.g. `files.`. */
  readonly skills: readonly string[];
  /** bash and zsh: commands keyed by exact name (case-sensitive). */
  readonly posix?: (flavor: PosixFlavor) => CommandTable;
  readonly pwsh?: () => PwshDialect;
  /** cmd.exe: commands keyed by lower-case name. */
  readonly cmd?: () => CommandTable;
  /** Goal checks usable as `{ "kind": "custom", "check": "<family>.<name>" }`. */
  readonly checks?: Readonly<Record<string, CustomCheck>>;
  /** Question truths usable as `{ "kind": "custom", "truth": "<family>.<name>" }`. */
  readonly truths?: Readonly<Record<string, CustomTruth>>;
}
