/**
 * Helpers shared by the tools family (git, package managers, docker, archives, backups): file-system
 * change events, path display per dialect, "command not found" in each shell's wording, privilege
 * detection for `sudo apt`, and small formatting helpers. Pure functions over `Run`.
 */
import type { Run } from '../../exec.ts';
import { NO_PATHS, dashFreeArgs, type CommandDef } from '../../profiles/profile.ts';
import type { CommandKind, Vfs, VfsNode } from '../../types.ts';
import { formatPath, lookup, mkdirRecursive, putFile, removeNode, segmentsOf, walkTree } from '../../vfs.ts';

export interface FsChange {
  created?: string[];
  removed?: string[];
  modified?: string[];
}

/** One `fs-changed` event with the non-empty lists (nothing when nothing changed). */
export function emitFs(run: Run, change: FsChange): void {
  const created = change.created ?? [];
  const removed = change.removed ?? [];
  const modified = change.modified ?? [];
  if (created.length + removed.length + modified.length === 0) return;
  run.emit({ type: 'fs-changed', created, ...(removed.length > 0 ? { removed } : {}), ...(modified.length > 0 ? { modified } : {}) });
}

/** Snapshot of every file and folder under a path (absolute path → content, `null` for folders). */
export function snapshot(vfs: Vfs, absRoot: string): Map<string, string | null> {
  const out = new Map<string, string | null>();
  if (!lookup(vfs, absRoot)) return out;
  for (const { path, node } of walkTree(vfs, absRoot)) out.set(path, node.kind === 'file' ? node.content : node.kind === 'dir' ? null : `link:${node.target}`);
  return out;
}

/** Emit the difference between two snapshots of the same subtree as one `fs-changed`. */
export function emitSnapshotDiff(run: Run, before: Map<string, string | null>, after: Map<string, string | null>): void {
  const created: string[] = [];
  const removed: string[] = [];
  const modified: string[] = [];
  for (const [p, v] of after) {
    if (!before.has(p)) created.push(p);
    else if (before.get(p) !== v) modified.push(p);
  }
  for (const p of before.keys()) if (!after.has(p)) removed.push(p);
  emitFs(run, { created, removed, modified });
}

/** `bash: X: command not found`, `zsh: command not found: X`, cmd and PowerShell wording. */
export function commandNotFound(run: Run, name: string): void {
  switch (run.dialect) {
    case 'bash':
      run.err(`bash: ${name}: command not found\n`);
      run.status = 127;
      break;
    case 'zsh':
      run.err(`zsh: command not found: ${name}\n`);
      run.status = 127;
      break;
    case 'cmd':
      run.err(`'${name}' is not recognized as an internal or external command,\noperable program or batch file.\n`);
      run.status = 9009;
      break;
    case 'pwsh':
      run.err(
        `${name}: The term '${name}' is not recognized as a name of a cmdlet, function, script file, or executable program.\n` +
          'Check the spelling of the name, or if a path was included, verify that the path is correct and try again.\n',
      );
      run.status = 1;
      break;
  }
  run.error('command-not-found', `${name}: command not found`);
}

/**
 * True when the command runs with root rights: inside `sudo` (the system family's sudo switches the
 * identity to root, uid 0, for the rest of the line and restores it after), with SUDO_USER set for the
 * child, or in an elevated Windows console.
 */
export function isPrivileged(run: Run): boolean {
  if (run.commandEnv['SUDO_USER'] !== undefined) return true;
  const id = run.world.identity;
  return id.user === 'root' || id.uid === 0 || (run.windows && id.elevated);
}

/** Absolute path in the forward-slash form git prints on every system (`C:/Users/user/app`). */
export function gitPath(run: Run, abs: string): string {
  return run.windows ? abs.replace(/\\/g, '/') : abs;
}

/** Path as typed-style display relative to the current folder, with the dialect's separator. */
export function relFromCwd(run: Run, abs: string): string {
  const style = run.vfs.style;
  const cwd = segmentsOf(run.cwd, style);
  const target = segmentsOf(abs, style);
  const eq = (a: string | undefined, b: string | undefined) => (run.vfs.caseSensitive ? a === b : a?.toLowerCase() === b?.toLowerCase());
  let i = 0;
  while (i < cwd.length && i < target.length && eq(cwd[i], target[i])) i += 1;
  const parts = [...cwd.slice(i).map(() => '..'), ...target.slice(i)];
  if (parts.length === 0) return '.';
  return parts.join(style === 'windows' ? '\\' : '/');
}

export function absJoin(vfs: Vfs, base: string, rel: string): string {
  return formatPath([...segmentsOf(base, vfs.style), ...rel.split(/[\\/]+/).filter((s) => s !== '' && s !== '.')], vfs.style);
}

/** `1,145` style thousands separators (apt, rsync). */
export function thousands(n: number): string {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Total byte size of the files under a node. */
export function nodeBytes(node: VfsNode): number {
  if (node.kind === 'file') return new TextEncoder().encode(node.content).length;
  if (node.kind === 'dir') return node.children.reduce((s, c) => s + nodeBytes(c), 0);
  return 0;
}

export function def(name: string, kind: CommandKind, omitted: readonly string[], run: CommandDef['run'], paths = false, aliases?: readonly string[]): CommandDef {
  return { meta: { name, kind, verification: 'partial-simulation', omitted, ...(aliases ? { aliases } : {}) }, pathArgs: paths ? dashFreeArgs : NO_PATHS, run };
}

/** Day-of-week and month names for git and robocopy dates (fixture dates only; no clock is read). */
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const LONG_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;

function parts(date: string): { y: number; m: number; d: number; dow: number } {
  const [y = 2025, m = 1, d = 1] = date.split('-').map(Number);
  // Sakamoto's day-of-week algorithm: pure arithmetic on the fixture date.
  const t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
  const yy = m < 3 ? y - 1 : y;
  const dow = (yy + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) + (t[m - 1] ?? 0) + d) % 7;
  return { y, m, d, dow };
}

/** `Sun Jun 15 09:00:00 2025 +0000` (git's default date format) from `YYYY-MM-DD HH:mm:ss`. */
export function gitDate(stamp: string): string {
  const [date = '', time = '00:00:00'] = stamp.split(' ');
  const p = parts(date);
  return `${DAYS[p.dow]} ${MONTHS[p.m - 1]} ${p.d} ${time.length === 5 ? `${time}:00` : time} ${p.y} +0000`;
}

/** `Sunday, June 15, 2025 9:00:00 AM` (robocopy's Started/Ended lines, en-US). */
export function longDate(date: string, time: string): string {
  const p = parts(date);
  const [h = 0, mi = 0, s = 0] = time.split(':').map(Number);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${LONG_DAYS[p.dow]}, ${LONG_MONTHS[p.m - 1]} ${p.d}, ${p.y} ${h12}:${String(mi).padStart(2, '0')}:${String(s).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Create a folder and its parents; returns the folders created (empty when it already existed). */
export function mkdirs(run: Run, abs: string): string[] {
  const r = mkdirRecursive(run.vfs, abs);
  if ('error' in r) return [];
  run.vfs = r.vfs;
  return r.created;
}

/** Write a text file, creating parent folders. Returns 'created', 'modified' or undefined on failure. */
export function writeText(run: Run, abs: string, content: string): 'created' | 'modified' | undefined {
  const existed = lookup(run.vfs, abs)?.node.kind === 'file';
  mkdirs(run, formatPath(segmentsOf(abs, run.vfs.style).slice(0, -1), run.vfs.style));
  const w = putFile(run.vfs, abs, content, { now: run.now });
  if (!w.ok) return undefined;
  run.vfs = w.vfs;
  return existed ? 'modified' : 'created';
}

/** Remove a file or a whole folder; returns the removed paths (deepest last). */
export function removeTree(run: Run, abs: string): string[] {
  if (!lookup(run.vfs, abs)) return [];
  const paths = [...snapshot(run.vfs, abs).keys()];
  const r = removeNode(run.vfs, abs);
  if (!r.ok) return [];
  run.vfs = r.vfs;
  return paths;
}

export function readText(run: Run, abs: string): string | undefined {
  const n = lookup(run.vfs, abs)?.node;
  return n?.kind === 'file' ? n.content : undefined;
}

/** Split option clusters the GNU way (`-czf` → -c -z -f), keeping long options and operands. */
export function parentOf(run: Run, abs: string): string {
  return formatPath(segmentsOf(abs, run.vfs.style).slice(0, -1), run.vfs.style);
}
