/**
 * Family: shell — owner: shell-family engineer.
 * Skills: help.*, session.*, history.*, names.*, find.*, env.*, script.* (getting help, the session itself,
 * history, command names and aliases, finding files, environment variables and persistence, scripts).
 *
 * bash/zsh: man (pager: q, /word), apropos/man -k, help (bash), type, whence (zsh), which, command -v,
 * history, !! !n !-n !prefix, find, realpath, readlink, printenv, env, set, alias, unalias, source/.,
 * exec bash|zsh, bash/sh/zsh FILE, test/[, ./script for the fixture scripts.
 * PowerShell: Get-Help, Update-Help, Get-Command, Get-History, Invoke-History (r), Get-ChildItem (-Recurse
 * -Filter -Force -File -Directory -Attributes -Depth -Include -Exclude -Name, Env:), Get-Item,
 * Resolve-Path, Test-Path, Write-Host, Set-Alias/New-Alias/Remove-Alias/Get-Alias, setx,
 * Get-/Set-ExecutionPolicy, dot-sourcing, .\script.ps1 and .\script.cmd.
 * cmd.exe: help, NAME /?, where, dir (/A /B /S), forfiles, setx, doskey (macros, /history), batch files.
 * The interpreter already provides variables, `NAME=value`, `export`, `unset`, `exit` (core family).
 * A few commands owned by other families (sudo, Where-Object, powershell/pwsh from cmd.exe) get a
 * minimal fallback here only while no other family defines them, so the registry never collides.
 * Module layout: see `shell/` (help, history, find, env, script, checks, lookup, shared).
 */
import { buildCmd, buildPosix, buildPwsh } from './shell/build.ts';
import { editorsPosix, editorsWindows } from './shell/editors.ts';
import { checks, truths } from './shell/checks.ts';
import './shell/lang.ts';
import { envCmd, envPosix, envPwsh } from './shell/env.ts';
import { fallbackWhereObject, findCmd, findPosix, findPwsh } from './shell/find.ts';
import { helpCmd, helpPosix, helpPwsh } from './shell/help.ts';
import { fallbackSudo, historyPosix, historyPwsh } from './shell/history.ts';
import { cmdPowershell, scriptCmd, scriptPosix, scriptPwsh } from './shell/script.ts';
import { definedElsewhere } from './shell/shared.ts';
import type { CommandFamily, CommandTable, PwshDialect } from './types.ts';
import type { PosixFlavor } from '../profiles/posix.ts';

function posix(flavor: PosixFlavor): CommandTable {
  const t = { ...helpPosix(flavor.shell), ...historyPosix(), ...findPosix(), ...envPosix(), ...scriptPosix(), ...buildPosix(), ...editorsPosix() };
  if (!definedElsewhere('posix', 'sudo')) t['sudo'] = fallbackSudo();
  return t;
}

function pwsh(): PwshDialect {
  const history = historyPwsh();
  const env = envPwsh();
  const cmdlets = {
    ...helpPwsh(),
    ...history.cmdlets,
    ...findPwsh(),
    ...env.cmdlets,
    ...scriptPwsh({ writeHost: !definedElsewhere('pwsh', 'write-host'), testPath: !definedElsewhere('pwsh', 'test-path') }),
    ...buildPwsh(),
    ...editorsWindows(),
  };
  if (!definedElsewhere('pwsh', 'where-object')) cmdlets['where-object'] = fallbackWhereObject();
  return {
    cmdlets,
    aliases: { ...history.aliases, ...env.aliases },
    help: {
      'Get-History': { synopsis: 'Gets a list of the commands entered during the current session.', syntax: 'Get-History [[-Id] <Int64[]>] [[-Count] <Int32>] [<CommonParameters>]' },
      'Invoke-History': { synopsis: 'Runs commands from the session history.', syntax: 'Invoke-History [[-Id] <String>] [<CommonParameters>]' },
      'Set-ExecutionPolicy': { synopsis: 'Sets the PowerShell execution policies for Windows computers.', syntax: 'Set-ExecutionPolicy [-ExecutionPolicy] <ExecutionPolicy> [[-Scope] <ExecutionPolicyScope>] [-Force] [<CommonParameters>]' },
      'Get-ExecutionPolicy': { synopsis: 'Gets the execution policies for the current session.', syntax: 'Get-ExecutionPolicy [[-Scope] <ExecutionPolicyScope>] [-List] [<CommonParameters>]' },
      'Resolve-Path': { synopsis: 'Resolves the wildcard characters in a path, and displays the path contents.', syntax: 'Resolve-Path [-Path] <String[]> [-Relative] [<CommonParameters>]' },
      'Set-Alias': { synopsis: 'Creates or changes an alias for a cmdlet or other command in the current PowerShell session.', syntax: 'Set-Alias [-Name] <String> [-Value] <String> [<CommonParameters>]' },
      'Test-Path': { synopsis: 'Determines whether all elements of a path exist.', syntax: 'Test-Path [-Path] <String[]> [-PathType <TestPathType>] [<CommonParameters>]' },
    },
    modules: {
      'Get-History': 'Microsoft.PowerShell.Core',
      'Invoke-History': 'Microsoft.PowerShell.Core',
      'Get-Help': 'Microsoft.PowerShell.Core',
      'Get-Command': 'Microsoft.PowerShell.Core',
      'Update-Help': 'Microsoft.PowerShell.Core',
      'Set-ExecutionPolicy': 'Microsoft.PowerShell.Security',
      'Get-ExecutionPolicy': 'Microsoft.PowerShell.Security',
      'Set-Alias': 'Microsoft.PowerShell.Utility',
      'New-Alias': 'Microsoft.PowerShell.Utility',
      'Get-Alias': 'Microsoft.PowerShell.Utility',
      'Remove-Alias': 'Microsoft.PowerShell.Utility',
    },
  };
}

function cmd(): CommandTable {
  const t = { ...helpCmd(), ...findCmd(), ...envCmd(), ...scriptCmd(), ...buildCmd(), ...editorsWindows() };
  for (const name of ['powershell', 'powershell.exe', 'pwsh', 'pwsh.exe']) if (!definedElsewhere('cmd', name)) t[name] = cmdPowershell(name);
  return t;
}

export const shellFamily: CommandFamily = {
  id: 'shell',
  owner: 'shell-family engineer',
  skills: ['help.', 'session.', 'history.', 'names.', 'find.', 'env.', 'script.'],
  posix,
  pwsh,
  cmd,
  checks,
  truths,
};
