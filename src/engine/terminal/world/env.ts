/**
 * Environment slice: variables, aliases, persistence. Pure helpers.
 *
 * Persistence model (what survives a *new* session, see `newSessionEnv`):
 * - POSIX: a variable set with `NAME=value` or `export NAME=value` lives only in this shell. A line in the
 *   rc file (`~/.bashrc`, `~/.zshrc`) is replayed by every new interactive shell.
 * - cmd: `set NAME=value` lives only in this console; `setx NAME value` writes the user environment
 *   (registry) for *future* consoles and does not change the current one.
 * - PowerShell: `$env:NAME = 'v'` lives only in this session; `$PROFILE` lines are replayed; the user
 *   environment (`[Environment]::SetEnvironmentVariable(..., 'User')`, `setx`) is read by new sessions.
 */
import type { ShellProfileId } from '../types.ts';
import type { EnvSlice, ShellVar } from './types.ts';

export function isWindowsProfile(profile: ShellProfileId): boolean {
  return profile === 'windows-cmd' || profile === 'windows-pwsh';
}

const LINUX_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
const MACOS_PATH = '/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
const WINDOWS_PATH =
  'C:\\Windows\\system32;C:\\Windows;C:\\Windows\\System32\\Wbem;C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\;' +
  'C:\\Program Files\\PowerShell\\7\\;C:\\Program Files\\Git\\cmd;C:\\Users\\user\\AppData\\Local\\Microsoft\\WindowsApps';

function exported(values: Readonly<Record<string, string>>): Record<string, ShellVar> {
  const out: Record<string, ShellVar> = {};
  for (const [k, v] of Object.entries(values)) out[k] = { value: v, exported: true };
  return out;
}

/** Variables a fresh session of each profile starts with (before the rc file). */
export function baseVars(profile: ShellProfileId): Record<string, ShellVar> {
  switch (profile) {
    case 'linux-bash':
      return {
        ...exported({
          HOME: '/home/user',
          USER: 'user',
          LOGNAME: 'user',
          SHELL: '/bin/bash',
          PATH: LINUX_PATH,
          LANG: 'C',
          TERM: 'xterm-256color',
          EDITOR: 'nano',
        }),
        HOSTNAME: { value: 'lab', exported: false },
        PS1: { value: '$PWD$ ', exported: false },
      };
    case 'macos-zsh':
      return exported({
        HOME: '/Users/user',
        USER: 'user',
        LOGNAME: 'user',
        SHELL: '/bin/zsh',
        PATH: MACOS_PATH,
        LANG: 'C',
        TERM: 'xterm-256color',
        TMPDIR: '/var/folders/xx/example0000000000000000gn/T/',
      });
    case 'windows-cmd':
    case 'windows-pwsh':
      return exported({
        ALLUSERSPROFILE: 'C:\\ProgramData',
        APPDATA: 'C:\\Users\\user\\AppData\\Roaming',
        ComSpec: 'C:\\Windows\\system32\\cmd.exe',
        COMPUTERNAME: 'LAB',
        HOMEDRIVE: 'C:',
        HOMEPATH: '\\Users\\user',
        LOCALAPPDATA: 'C:\\Users\\user\\AppData\\Local',
        NUMBER_OF_PROCESSORS: '4',
        OS: 'Windows_NT',
        Path: WINDOWS_PATH,
        PATHEXT: '.COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC;.CPL',
        PROCESSOR_ARCHITECTURE: 'AMD64',
        ProgramFiles: 'C:\\Program Files',
        SystemDrive: 'C:',
        SystemRoot: 'C:\\Windows',
        TEMP: 'C:\\Users\\user\\AppData\\Local\\Temp',
        TMP: 'C:\\Users\\user\\AppData\\Local\\Temp',
        USERDOMAIN: 'LAB',
        USERNAME: 'user',
        USERPROFILE: 'C:\\Users\\user',
        windir: 'C:\\Windows',
      });
  }
}

/** Startup file read by a new interactive session, in the profile's notation. */
export function rcFileFor(profile: ShellProfileId): string | null {
  switch (profile) {
    case 'linux-bash':
      return '/home/user/.bashrc';
    case 'macos-zsh':
      return '/Users/user/.zshrc';
    case 'windows-pwsh':
      return 'C:\\Users\\user\\Documents\\PowerShell\\Microsoft.PowerShell_profile.ps1';
    case 'windows-cmd':
      return null;
  }
}

export function createEnv(profile: ShellProfileId, extra: Readonly<Record<string, string>> = {}): EnvSlice {
  const vars = baseVars(profile);
  for (const [k, v] of Object.entries(extra)) vars[k] = { value: v, exported: true };
  return { vars, psVars: {}, aliases: {}, userPersisted: {}, lastExitCode: null, rcFile: rcFileFor(profile) };
}

/** Find the stored key for a name (case-insensitive on Windows). */
export function varKey(env: EnvSlice, name: string, caseInsensitive: boolean): string | undefined {
  if (name in env.vars) return name;
  if (!caseInsensitive) return undefined;
  const lower = name.toLowerCase();
  return Object.keys(env.vars).find((k) => k.toLowerCase() === lower);
}

export function getVar(env: EnvSlice, name: string, caseInsensitive: boolean): ShellVar | undefined {
  const key = varKey(env, name, caseInsensitive);
  return key === undefined ? undefined : env.vars[key];
}

/** Set a variable. `exported` undefined keeps the current flag (POSIX `NAME=value` on an exported name stays exported). */
export function setVar(env: EnvSlice, name: string, value: string, opts: { exported?: boolean; caseInsensitive: boolean }): EnvSlice {
  const key = varKey(env, name, opts.caseInsensitive) ?? name;
  const current = env.vars[key];
  const flag = opts.exported ?? current?.exported ?? false;
  return { ...env, vars: { ...env.vars, [key]: { value, exported: flag } } };
}

export function exportVar(env: EnvSlice, name: string, caseInsensitive: boolean): EnvSlice {
  const key = varKey(env, name, caseInsensitive);
  if (key === undefined) return { ...env, vars: { ...env.vars, [name]: { value: '', exported: true } } };
  const current = env.vars[key];
  return current ? { ...env, vars: { ...env.vars, [key]: { ...current, exported: true } } } : env;
}

export function unsetVar(env: EnvSlice, name: string, caseInsensitive: boolean): EnvSlice {
  const key = varKey(env, name, caseInsensitive);
  if (key === undefined) return env;
  const vars = { ...env.vars };
  delete vars[key];
  return { ...env, vars };
}

/** Environment passed to child processes: exported variables only. */
export function exportedVars(env: EnvSlice): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env.vars)) if (v.exported) out[k] = v.value;
  return out;
}

export function getPsVar(env: EnvSlice, name: string): string | undefined {
  const lower = name.toLowerCase();
  const key = Object.keys(env.psVars).find((k) => k.toLowerCase() === lower);
  return key === undefined ? undefined : env.psVars[key];
}

export function setPsVar(env: EnvSlice, name: string, value: string): EnvSlice {
  const lower = name.toLowerCase();
  const key = Object.keys(env.psVars).find((k) => k.toLowerCase() === lower) ?? name;
  return { ...env, psVars: { ...env.psVars, [key]: value } };
}

export function setAlias(env: EnvSlice, name: string, value: string): EnvSlice {
  return { ...env, aliases: { ...env.aliases, [name]: value } };
}

export function removeAlias(env: EnvSlice, name: string): EnvSlice {
  const aliases = { ...env.aliases };
  delete aliases[name];
  return { ...env, aliases };
}

/** Write the Windows user environment (setx). Does not touch the current session. */
export function persistUserVar(env: EnvSlice, name: string, value: string | null): EnvSlice {
  const userPersisted = { ...env.userPersisted };
  const key = Object.keys(userPersisted).find((k) => k.toLowerCase() === name.toLowerCase()) ?? name;
  if (value === null) delete userPersisted[key];
  else userPersisted[key] = value;
  return { ...env, userPersisted };
}

/**
 * The environment a *new* session would start with, before its rc file runs: base variables plus the
 * persisted user environment (Windows). The rc file is replayed by `startNewShell` (session.ts).
 */
export function newSessionEnv(profile: ShellProfileId, env: EnvSlice): EnvSlice {
  const fresh = createEnv(profile);
  let vars = fresh.vars;
  for (const [k, v] of Object.entries(env.userPersisted)) {
    if (k.toLowerCase() === 'path' && isWindowsProfile(profile)) {
      // A user Path is appended to the machine Path, as Windows composes them.
      const key = Object.keys(vars).find((x) => x.toLowerCase() === 'path') ?? 'Path';
      vars = { ...vars, [key]: { value: `${vars[key]?.value ?? ''};${v}`, exported: true } };
    } else vars = { ...vars, [k]: { value: v, exported: true } };
  }
  return { ...fresh, vars, userPersisted: env.userPersisted };
}

/** Split a PATH value into entries using the profile's separator. */
export function pathEntries(value: string, profile: ShellProfileId): string[] {
  return value.split(isWindowsProfile(profile) ? ';' : ':').filter((p) => p !== '');
}
