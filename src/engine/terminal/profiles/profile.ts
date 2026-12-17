/**
 * Contract implemented by each shell adapter.
 */
import type { Run } from '../exec.ts';
import type { CommandMeta, LexRules, ProfileMeta, Vfs, WordToken } from '../types.ts';

export interface CommandDef {
  readonly meta: CommandMeta;
  /** Execute the command. `invokedAs` is the name the learner typed (alias or canonical). */
  readonly run: (args: readonly WordToken[], run: Run, invokedAs: string) => void;
  /** Which arguments name paths, for guided highlighting. */
  readonly pathArgs: (args: readonly WordToken[]) => readonly WordToken[];
}

export interface ResolvedCommand {
  readonly def: CommandDef;
  readonly args: readonly WordToken[];
  readonly canonicalName: string;
}

export interface ProfileDef {
  readonly meta: ProfileMeta;
  readonly lex: LexRules;
  readonly tildeExpansion: boolean;
  /** cmd.exe prints an empty line before every prompt except after `cls`. */
  readonly blankLineBeforePrompt: boolean;
  readonly prompt: (cwd: string, vfs: Vfs) => string;
  readonly resolveCommand: (name: WordToken, args: readonly WordToken[]) => ResolvedCommand | undefined;
  readonly unknownCommand: (name: string, run: Run) => void;
}

/** Arguments that do not start with `-` (POSIX / PowerShell) are paths. */
export function dashFreeArgs(args: readonly WordToken[]): readonly WordToken[] {
  return args.filter((a) => a.quoted || !a.value.startsWith('-') || a.value === '-');
}

/** Arguments that do not start with `/` (cmd.exe). */
export function slashFreeArgs(args: readonly WordToken[]): readonly WordToken[] {
  return args.filter((a) => a.quoted || !a.value.startsWith('/'));
}

export const NO_PATHS = (): readonly WordToken[] => [];

export function metaList(defs: Readonly<Record<string, CommandDef>>): readonly CommandMeta[] {
  const seen = new Set<string>();
  const out: CommandMeta[] = [];
  for (const def of Object.values(defs)) {
    if (seen.has(def.meta.name)) continue;
    seen.add(def.meta.name);
    out.push(def.meta);
  }
  return out;
}
