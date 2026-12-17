/**
 * Late-bound links between the core and the modules that register into it. They break module-load
 * cycles: the profiles import the family registry, the families need the profiles (ssh runs the remote
 * linux-bash, cmd.exe starts PowerShell), and the interpreter runs control flow with the shell family's
 * script runner. Every link is registered when its module is evaluated, long before a command runs.
 * No module here imports a family or a profile.
 */
import type { Run } from './exec.ts';
import type { CommandDef, ProfileDef } from './profiles/profile.ts';
import type { ShellProfileId, WordToken } from './types.ts';

let profileLookup: ((id: ShellProfileId) => ProfileDef) | null = null;

/** Called once by `profiles/index.ts`. */
export function registerProfiles(lookup: (id: ShellProfileId) => ProfileDef): void {
  profileLookup = lookup;
}

/** A profile by id. Only valid while commands run (the registry is complete by then). */
export function profileById(id: ShellProfileId): ProfileDef {
  if (!profileLookup) throw new Error('Profiles are not registered yet: profileById is only available while commands run.');
  return profileLookup(id);
}

/** Language runners the shell family provides to the interpreter. */
export interface LanguageHooks {
  /**
   * Called before a typed line is parsed. Runs the line and returns true when it is a language
   * statement the core parser does not cover: control flow at the prompt (`for … do … done`,
   * `foreach (…) { … }`, `for %I in (…) do …`), PowerShell expressions and assignments.
   */
  readonly statement: (run: Run, def: ProfileDef, line: string) => boolean;
  /** PowerShell: call a function defined at the prompt. */
  readonly pwshFunction: (run: Run, def: ProfileDef, body: string, args: readonly WordToken[]) => void;
  /**
   * A command name no profile table knows: a script file the learner made (`./deploy.sh`,
   * `.\deploy.ps1`, `deploy` for deploy.cmd in cmd.exe). Returns the runner, or undefined.
   */
  readonly scriptFile?: (run: Run, name: string) => CommandDef | undefined;
}

let hooks: LanguageHooks | null = null;

/** Called once by the shell family. */
export function registerLanguageHooks(h: LanguageHooks): void {
  hooks = h;
}

export function languageHooks(): LanguageHooks | null {
  return hooks;
}
