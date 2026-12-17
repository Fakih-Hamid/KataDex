/**
 * Network family, cmd.exe on Windows 11: the same Windows programs as in PowerShell (ping, tracert,
 * ipconfig, netstat, route, nslookup, curl.exe, certutil, OpenSSH). `powershell -Command …` belongs to
 * the shell layer, not to this family.
 */
import type { CommandTable } from '../types.ts';
import { windowsPrograms } from './pwsh.ts';

export function networkCmd(): CommandTable {
  return windowsPrograms();
}
