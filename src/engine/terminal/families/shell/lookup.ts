/**
 * How a name resolves to a command, per dialect: aliases, keywords, builtins, files found along PATH.
 * Used by type/whence/which/command -v (bash, zsh), Get-Command (PowerShell) and where (cmd.exe).
 *
 * Files on PATH are real VFS files when the fixture has them (`/usr/local/bin/python3`, a Windows
 * `python.exe` stub); simulated utilities that have no file in the fixture live at their usual place
 * (`/usr/bin/find`, `/bin/ls` on macOS, `C:\Windows\system32\find.exe`).
 */
import type { Run } from '../../exec.ts';
import { joinPath, lookup } from '../../vfs.ts';
import { posixKind } from './registry.ts';
import { isExecutable } from './shared.ts';

export const BASH_KEYWORDS = ['if', 'then', 'else', 'elif', 'fi', 'case', 'esac', 'for', 'select', 'while', 'until', 'do', 'done', 'in', 'function', 'time', '{', '}', '!', '[[', ']]', 'coproc'];
export const ZSH_RESERVED = ['do', 'done', 'esac', 'then', 'elif', 'else', 'fi', 'for', 'case', 'if', 'while', 'function', 'repeat', 'time', 'until', 'select', 'coproc', 'nocorrect', 'foreach', 'end', '!', '[[', '{', '}', 'declare', 'export', 'float', 'integer', 'local', 'readonly', 'typeset'];

/** Builtins that also exist as programs (`type -a echo` lists both). */
const ALSO_PROGRAM = new Set(['[', 'test', 'echo', 'pwd', 'true', 'false', 'kill', 'printf', 'time']);

/** Programs in macOS /bin (everything else simulated is in /usr/bin). */
const MAC_BIN = new Set(['ls', 'cat', 'mkdir', 'echo', 'pwd', 'cp', 'mv', 'rm', 'rmdir', 'ln', 'chmod', 'date', 'df', 'ps', 'kill', 'sleep', 'test', '[', 'sh', 'bash', 'zsh', 'csh', 'ksh', 'dash', 'tcsh', 'realpath', 'hostname', 'expr', 'sync', 'stty', 'launchctl', 'link', 'unlink', 'dd', 'chflags']);

/** Programs that exist on a clean Linux or macOS machine without a family simulating them. */
const UNIX_PROGRAMS = ['bash', 'sh', 'zsh', 'env', 'printenv', 'man', 'apropos', 'whatis', 'which', 'find', 'realpath', 'readlink', 'sudo', 'chmod', 'grep', 'sort', 'cat', 'ls', 'cp', 'mv', 'rm', 'mkdir', 'rmdir', 'ln', 'touch', 'head', 'tail', 'less', 'more', 'nano', 'vi', 'python3', 'ssh', 'curl', 'git', 'tar', 'gzip', 'ps', 'kill', 'df', 'du', 'date', 'sleep', 'uname', 'id', 'whoami', 'wc', 'tr', 'cut', 'uniq', 'sed', 'awk', 'xargs', 'tee', 'diff', 'test', '[', 'echo', 'pwd', 'true', 'false', 'printf', 'kill', 'time'];
const LINUX_ONLY = new Set(['apt', 'apt-get', 'dpkg', 'systemctl', 'journalctl', 'ip', 'ss', 'free', 'lsblk', 'dmesg', 'xdg-open']);
const MAC_ONLY = new Set(['open', 'brew', 'launchctl', 'sw_vers', 'vm_stat', 'pbcopy', 'pbpaste', 'say']);

/** Windows programs (System32 unless stated) that a clean Windows 11 has. */
export const WINDOWS_PROGRAMS: Readonly<Record<string, string>> = {
  // App execution aliases of the Microsoft Store Python (present on a fresh Windows 10/11 account).
  python: 'C:\\Users\\user\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe',
  python3: 'C:\\Users\\user\\AppData\\Local\\Microsoft\\WindowsApps\\python3.exe',
  find: 'C:\\Windows\\system32\\find.exe',
  findstr: 'C:\\Windows\\system32\\findstr.exe',
  where: 'C:\\Windows\\system32\\where.exe',
  help: 'C:\\Windows\\system32\\help.exe',
  forfiles: 'C:\\Windows\\system32\\forfiles.exe',
  setx: 'C:\\Windows\\system32\\setx.exe',
  doskey: 'C:\\Windows\\system32\\doskey.exe',
  sort: 'C:\\Windows\\system32\\sort.exe',
  more: 'C:\\Windows\\system32\\more.com',
  tree: 'C:\\Windows\\system32\\tree.com',
  whoami: 'C:\\Windows\\system32\\whoami.exe',
  tasklist: 'C:\\Windows\\system32\\tasklist.exe',
  taskkill: 'C:\\Windows\\system32\\taskkill.exe',
  ipconfig: 'C:\\Windows\\system32\\ipconfig.exe',
  ping: 'C:\\Windows\\system32\\PING.EXE',
  robocopy: 'C:\\Windows\\system32\\Robocopy.exe',
  xcopy: 'C:\\Windows\\system32\\xcopy.exe',
  notepad: 'C:\\Windows\\system32\\notepad.exe',
  runas: 'C:\\Windows\\system32\\runas.exe',
  icacls: 'C:\\Windows\\system32\\icacls.exe',
  attrib: 'C:\\Windows\\system32\\attrib.exe',
  curl: 'C:\\Windows\\system32\\curl.exe',
  tar: 'C:\\Windows\\system32\\tar.exe',
  cmd: 'C:\\Windows\\system32\\cmd.exe',
  powershell: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  pwsh: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
  git: 'C:\\Program Files\\Git\\cmd\\git.exe',
};

export interface Resolution {
  readonly kind: 'alias' | 'keyword' | 'builtin' | 'file';
  /** Alias text, or the file path. */
  readonly detail: string;
}

function pathDirs(run: Run): string[] {
  const value = run.getVar(run.windows ? (run.dialect === 'pwsh' ? 'env:Path' : 'Path') : 'PATH') ?? '';
  return value.split(run.windows ? ';' : ':').filter((p) => p !== '');
}

/** Kind of a command name for the current POSIX shell, if it has one. */
export function registeredKind(run: Run, name: string): string | undefined {
  return posixKind(run, name);
}

/** Every file named `name` along PATH, in search order (POSIX). */
export function posixPathHits(run: Run, name: string): string[] {
  const hits: string[] = [];
  const mac = run.dialect === 'zsh';
  const kind = registeredKind(run, name);
  const simulated = kind === 'external' || ALSO_PROGRAM.has(name) || UNIX_PROGRAMS.includes(name) || (mac ? MAC_ONLY.has(name) : LINUX_ONLY.has(name));
  for (const dir of pathDirs(run)) {
    const abs = joinPath(dir, name, 'posix');
    const found = lookup(run.vfs, abs);
    if (found && isExecutable(found.node)) {
      if (!hits.includes(abs)) hits.push(abs);
      continue;
    }
    if (!simulated || found) continue;
    const home = mac ? (MAC_BIN.has(name) ? ['/bin'] : ['/usr/bin']) : ['/usr/bin', '/bin'];
    if (home.includes(dir) && !hits.includes(abs)) hits.push(abs);
  }
  return hits;
}

/** bash/zsh: every way `name` resolves, in the shell's order. */
export function posixResolutions(run: Run, name: string): Resolution[] {
  const out: Resolution[] = [];
  const alias = run.env.aliases[name];
  if (alias !== undefined) out.push({ kind: 'alias', detail: alias });
  const keywords = run.dialect === 'zsh' ? ZSH_RESERVED : BASH_KEYWORDS;
  if (keywords.includes(name)) out.push({ kind: 'keyword', detail: name });
  const kind = registeredKind(run, name);
  if (kind === 'builtin') out.push({ kind: 'builtin', detail: name });
  for (const hit of posixPathHits(run, name)) out.push({ kind: 'file', detail: hit });
  return out;
}

/** Programs Windows ships twice (a second copy in C:\Windows, found later on PATH). */
const WINDOWS_SECOND_COPIES: Readonly<Record<string, string>> = {
  notepad: 'C:\\Windows\\notepad.exe',
};

/** Windows: files matching `name` in the current folder (cmd only) and along PATH, with PATHEXT. */
export function windowsPathHits(run: Run, name: string, opts: { includeCwd: boolean }): string[] {
  const exts = (run.getVar(run.dialect === 'pwsh' ? 'env:PATHEXT' : 'PATHEXT') ?? '.COM;.EXE;.BAT;.CMD').split(';').filter((e) => e !== '');
  const hasExt = /\.[A-Za-z0-9]+$/.test(name);
  const candidates = hasExt ? [name] : exts.map((e) => `${name}${e.toLowerCase()}`);
  const dirs = [...(opts.includeCwd ? [run.cwd] : []), ...pathDirs(run)];
  const hits: string[] = [];
  const lower = name.toLowerCase().replace(/\.(exe|com|bat|cmd)$/, '');
  const known = WINDOWS_PROGRAMS[lower];
  const extra = WINDOWS_SECOND_COPIES[lower];
  for (const dir of dirs) {
    for (const cand of candidates) {
      const abs = joinPath(dir.replace(/\\$/, ''), cand, 'windows');
      const found = lookup(run.vfs, abs);
      if (found?.node.kind === 'file') {
        if (!hits.some((h) => h.toLowerCase() === found.canonicalPath.toLowerCase())) hits.push(found.canonicalPath);
      }
    }
    if (known && dir.replace(/\\$/, '').toLowerCase() === known.slice(0, known.lastIndexOf('\\')).toLowerCase()) {
      const ext = known.slice(known.lastIndexOf('.')).toLowerCase();
      if ((!hasExt || name.toLowerCase().endsWith(ext)) && !hits.some((h) => h.toLowerCase() === known.toLowerCase())) hits.push(known);
    }
    if (extra && dir.replace(/\\$/, '').toLowerCase() === extra.slice(0, extra.lastIndexOf('\\')).toLowerCase() && !hits.some((h) => h.toLowerCase() === extra.toLowerCase())) {
      if (!hasExt || name.toLowerCase().endsWith('.exe')) hits.push(extra);
    }
  }
  return hits;
}
