/**
 * What a command name resolves to, without importing the profile modules (they import the family
 * registry, which imports this family: a static import from here would run them too early). The
 * profiles' own commands are listed here; family commands come from the registry at run time.
 */
import type { Run } from '../../exec.ts';
import type { CommandDef } from '../../profiles/profile.ts';
import { familyCmd, familyPosix, familyPwsh } from '../index.ts';
import { posixFlavor } from './shared.ts';

/** PowerShell aliases of the profile itself (families add theirs through the registry). */
const PWSH_PROFILE_ALIASES: Readonly<Record<string, string>> = {
  cd: 'Set-Location',
  chdir: 'Set-Location',
  sl: 'Set-Location',
  pwd: 'Get-Location',
  gl: 'Get-Location',
  ls: 'Get-ChildItem',
  dir: 'Get-ChildItem',
  gci: 'Get-ChildItem',
  cat: 'Get-Content',
  type: 'Get-Content',
  gc: 'Get-Content',
  sls: 'Select-String',
  cls: 'Clear-Host',
  clear: 'Clear-Host',
  echo: 'Write-Output',
  write: 'Write-Output',
  help: 'Get-Help',
  man: 'Get-Help',
  gcm: 'Get-Command',
  gal: 'Get-Alias',
  h: 'Get-History',
  history: 'Get-History',
  ghy: 'Get-History',
};

/** Cmdlets the PowerShell profile defines itself. */
const PWSH_PROFILE_CMDLETS = ['Get-Location', 'Set-Location', 'Get-ChildItem', 'Get-Content', 'Select-String', 'Clear-Host', 'Write-Output', 'Get-Help', 'Get-Command', 'Get-Alias', 'Get-History'];

/** Builtins of the POSIX profiles (the shell's own commands, not files on PATH). */
const BASH_BUILTINS = ['cd', 'pwd', 'echo', 'printf', 'read', 'type', 'alias', 'unalias', 'export', 'unset', 'set', 'source', '.', 'history', 'help', 'command', 'exit', 'logout', 'jobs', 'fg', 'bg', 'kill', 'wait', 'true', 'false', ':', 'umask', 'eval', 'exec', 'shift', 'return', 'local', 'declare', 'readonly', 'trap', 'hash', 'builtin', 'pushd', 'popd', 'dirs', 'disown', 'let', 'shopt', 'test', '[', 'times', 'ulimit', 'getopts', 'enable', 'caller', 'compgen', 'complete', 'mapfile', 'suspend'];
const ZSH_EXTRA_BUILTINS = ['whence', 'where', 'which', 'print', 'setopt', 'unsetopt', 'autoload', 'rehash', 'bindkey', 'typeset', 'integer', 'float', 'functions', 'r', 'fc'];

export function pwshAliases(): Readonly<Record<string, string>> {
  return { ...PWSH_PROFILE_ALIASES, ...familyPwsh().aliases };
}

/** Canonical cmdlet name for a name or built-in alias (user aliases excluded), if PowerShell has it. */
export function pwshCanonical(name: string): string | undefined {
  const lower = name.toLowerCase();
  const target = pwshAliases()[lower] ?? name;
  const t = target.toLowerCase();
  const fam = familyPwsh().cmdlets[t];
  if (fam && fam.meta.kind !== 'external' && fam.meta.kind !== 'alias') return fam.meta.name;
  return PWSH_PROFILE_CMDLETS.find((c) => c.toLowerCase() === t);
}

/** The command definition a POSIX shell has for a name (families), if any. */
function posixFamilyDef(run: Run, name: string): CommandDef | undefined {
  return familyPosix(posixFlavor(run))[name];
}

/** Kind of a POSIX command name: a builtin of the shell, a simulated program, or unknown. */
export function posixKind(run: Run, name: string): 'builtin' | 'external' | undefined {
  const fam = posixFamilyDef(run, name);
  if (fam) return fam.meta.kind === 'builtin' ? 'builtin' : 'external';
  if (BASH_BUILTINS.includes(name) || (run.dialect === 'zsh' && ZSH_EXTRA_BUILTINS.includes(name))) return 'builtin';
  return undefined;
}

/** cmd.exe internal commands (built into cmd.exe, no file on disk). */
const CMD_INTERNAL = ['assoc', 'break', 'call', 'cd', 'chdir', 'cls', 'color', 'copy', 'date', 'del', 'dir', 'echo', 'endlocal', 'erase', 'exit', 'for', 'ftype', 'goto', 'if', 'md', 'mkdir', 'mklink', 'move', 'path', 'pause', 'popd', 'prompt', 'pushd', 'rd', 'rem', 'ren', 'rename', 'rmdir', 'set', 'setlocal', 'shift', 'start', 'time', 'title', 'type', 'ver', 'verify', 'vol'];

export function cmdIsInternal(name: string): boolean {
  if (CMD_INTERNAL.includes(name.toLowerCase())) return true;
  return familyCmd()[name.toLowerCase()]?.meta.kind === 'internal';
}
