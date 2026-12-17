/**
 * Helpers shared by the system family's dialects: who is running the command (sudo / elevation),
 * fixed formatting helpers (columns, dates), the profile's view of the process table and the
 * filesystem usage that counts declared big files and deleted-but-open files.
 */
import type { Run } from '../../exec.ts';
import type { PosixFlavor } from '../../profiles/posix.ts';
import { NO_PATHS, type CommandDef } from '../../profiles/profile.ts';
import type { CommandKind, WordToken } from '../../types.ts';
import { filesystemUsageFull, type FsUsage } from '../../world/system.ts';
import type { Process } from '../../world/types.ts';

export type Flavor = PosixFlavor;

export function def(name: string, kind: CommandKind, run: CommandDef['run'], omitted: readonly string[] = [], extra: Partial<Pick<CommandDef, 'pathArgs'>> & { aliases?: readonly string[] } = {}): CommandDef {
  return {
    meta: { name, kind, verification: 'partial-simulation', omitted, ...(extra.aliases ? { aliases: extra.aliases } : {}) },
    pathArgs: extra.pathArgs ?? NO_PATHS,
    run,
  };
}

export const gnu = (f: Flavor) => f.userland === 'gnu';

/** The account the shell belongs to (not the effective user under sudo). */
export function loginUser(run: Run): string {
  return run.localProfile.startsWith('windows') ? 'user' : 'user';
}

/** True while a command runs with root privileges (under sudo). */
export function isRoot(run: Run): boolean {
  return run.world.identity.user === 'root';
}

/** Windows: the console runs elevated (Run as administrator). */
export function isElevated(run: Run): boolean {
  return run.world.identity.elevated;
}

/** Windows: the account is an administrator (UAC split token), so elevation only needs a Yes. */
export function isAdminAccount(run: Run): boolean {
  return run.world.identity.sudoAllowed || run.world.identity.groups.includes('Administrators');
}

/** Default owner and group of files (POSIX), by profile. */
export function defaultOwner(run: Run): { owner: string; group: string } {
  return run.localProfile === 'macos-zsh' ? { owner: 'user', group: 'staff' } : { owner: 'user', group: 'user' };
}

export function fail(run: Run, code: Parameters<Run['error']>[0], text: string, status = 1): void {
  run.err(text.endsWith('\n') ? text : `${text}\n`);
  run.error(code, text.trim().split('\n')[0] ?? text);
  run.status = status;
}

/** Left/right padding helpers for fixed-width tables. */
export const padL = (s: string | number, n: number) => String(s).padStart(n);
export const padR = (s: string | number, n: number) => String(s).padEnd(n);

/** Render rows with column widths computed from the content; `right` marks right-aligned columns. */
export function columns(rows: readonly (readonly string[])[], right: readonly boolean[], sep = ' '): string[] {
  const widths: number[] = [];
  for (const r of rows) r.forEach((c, i) => (widths[i] = Math.max(widths[i] ?? 0, c.length)));
  return rows.map((r) => r.map((c, i) => (i === r.length - 1 && !right[i] ? c : right[i] ? c.padStart(widths[i] ?? 0) : c.padEnd(widths[i] ?? 0))).join(sep).trimEnd());
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function parseStamp(stamp: string): { y: number; m: number; d: number; hh: number; mm: number; ss: number } {
  const [date = '2025-06-15', time = '00:00:00'] = stamp.split(' ');
  const [y = 2025, m = 1, d = 1] = date.split('-').map(Number);
  const [hh = 0, mm = 0, ss = 0] = time.split(':').map(Number);
  return { y, m, d, hh, mm, ss };
}

/** Minutes since the epoch of a `YYYY-MM-DD HH:mm[:ss]` stamp (deterministic, UTC). */
export function stampMinutes(stamp: string): number {
  const p = parseStamp(stamp);
  return Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm, p.ss) / 60000;
}

export function stampSeconds(stamp: string): number {
  const p = parseStamp(stamp);
  return Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm, p.ss) / 1000;
}

export function weekday(stamp: string): string {
  const p = parseStamp(stamp);
  return DAYS[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()] ?? 'Sun';
}

export function monthName(m: number): string {
  return MONTHS[m - 1] ?? 'Jan';
}

/** `ls -l` date column: `Jun 15 09:00`. */
export function lsDate(mtime: string): string {
  const p = parseStamp(mtime.length === 16 ? `${mtime}:00` : mtime);
  return `${monthName(p.m)} ${String(p.d).padStart(2)} ${String(p.hh).padStart(2, '0')}:${String(p.mm).padStart(2, '0')}`;
}

export function nowStamp(run: Run): string {
  return `${run.world.system.now.date} ${run.world.system.now.time}`;
}

/** systemd-style relative age: `3 days ago`, `6h ago`, `12min ago`. */
export function ago(run: Run, stamp: string): string {
  const minutes = Math.max(0, Math.round(stampMinutes(nowStamp(run)) - stampMinutes(stamp)));
  if (minutes >= 2 * 1440) return `${Math.floor(minutes / 1440)} days ago`;
  if (minutes >= 1440) return `1 day ${Math.floor((minutes - 1440) / 60)}h ago`;
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}min ago`;
  return `${minutes}min ago`;
}

/** Live process check used by the deleted-but-open accounting. */
export function alive(run: Run): (pid: number) => boolean {
  return (pid) => run.world.procs.processes.some((p) => p.pid === pid);
}

export function fsUsage(run: Run): FsUsage[] {
  return filesystemUsageFull(run.world.system, run.vfs, alive(run));
}

/** Filesystems as this platform shows them: POSIX mounts or Windows drives. */
export function platformFilesystems(run: Run): FsUsage[] {
  return fsUsage(run).filter((u) => (run.windows ? u.fs.drive !== undefined : u.fs.drive === undefined));
}

/** Processes visible on this platform (POSIX shells see POSIX names, Windows sees images). */
export function procList(run: Run): Process[] {
  return [...run.world.procs.processes].sort((a, b) => a.pid - b.pid);
}

/** A deterministic, plausible CPU time (seconds) for a process: grows with its %CPU. */
export function cpuSeconds(p: Process): number {
  return Math.round((p.cpu * 6.3 + (p.pid % 7) * 0.11 + 0.02) * 100) / 100;
}

/** `0:02`-style (BSD ps) and `00:00:02` (GNU ps) process times. */
export function gnuTime(p: Process): string {
  const s = Math.floor(cpuSeconds(p));
  return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function shortTime(p: Process): string {
  const s = Math.floor(cpuSeconds(p));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Virtual size in KiB, derived from resident size (fictional but stable). */
export function vszKb(p: Process): number {
  return p.rssKb * 3 + 8192;
}

/** Join raw argument texts back into a command line (sudo, nohup, Start-Job). */
export function rawLine(args: readonly WordToken[]): string {
  return args.map((a) => a.raw).join(' ');
}

/** The current submitted line (the session stores it in history before running it). */
export function currentLine(run: Run): string {
  return run.history[run.history.length - 1] ?? '';
}

/** Split text on unquoted `|` (not `||`). */
export function pipelineSegments(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i] ?? '';
    if (quote) {
      if (c === quote) quote = null;
      cur += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      cur += c;
      continue;
    }
    if (c === '|' && line[i + 1] !== '|' && line[i - 1] !== '|') {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    if (c === ';' || (c === '&' && line[i + 1] === '&') || (c === '|' && line[i + 1] === '|')) {
      // A list operator ends the pipeline: keep only the pipeline that holds the command.
      out.push(cur.trim());
      out.push('\u0000');
      cur = '';
      if (c !== ';') i += 1;
      continue;
    }
    cur += c;
  }
  out.push(cur.trim());
  return out;
}

/** The other stages of the pipeline whose first word is `command` (they run at the same time). */
export function siblingStages(run: Run, command: string): string[] {
  const segments = pipelineSegments(currentLine(run));
  const groups: string[][] = [[]];
  for (const s of segments) {
    if (s === '\u0000') groups.push([]);
    else groups[groups.length - 1]?.push(s);
  }
  const group = groups.find((g) => g.length > 1 && g.some((s) => s.split(/\s+/)[0] === command));
  if (!group) return [];
  return group.filter((s) => s.split(/\s+/)[0] !== command);
}

/** Wildcard match (`*`, `?`) used by PowerShell -Name and cmd /fi filters. */
export function wildcard(pattern: string, caseInsensitive = true): RegExp {
  const re = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${re}$`, caseInsensitive ? 'i' : '');
}

export function hasWild(text: string): boolean {
  return /[*?]/.test(text);
}

/** Thousands separators (en-US). */
export function thousands(n: number): string {
  return Math.trunc(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** PowerShell `Format-List`-style block. */
export function psList(rows: readonly (readonly [string, string])[]): string {
  const width = Math.max(...rows.map(([k]) => k.length));
  return rows.map(([k, v]) => `${k.padEnd(width)} : ${v.split('\n').join(`\n${' '.repeat(width + 3)}`)}`.trimEnd()).join('\n');
}

/** A PowerShell table: header, dashes, rows; widths from content. */
export function psTable(headers: readonly string[], rows: readonly (readonly string[])[], right: readonly boolean[] = []): string {
  const all = [headers, ...rows];
  const widths = headers.map((_, i) => Math.max(...all.map((r) => (r[i] ?? '').length)));
  const line = (r: readonly string[]) => r.map((c, i) => (i === r.length - 1 && !right[i] ? c : right[i] ? c.padStart(widths[i] ?? 0) : c.padEnd(widths[i] ?? 0))).join(' ').trimEnd();
  const dashes = headers.map((h, i) => (right[i] ? '-'.repeat(h.length).padStart(widths[i] ?? 0) : '-'.repeat(h.length).padEnd(i === headers.length - 1 ? 0 : widths[i] ?? 0)));
  return `\n${line(headers)}\n${dashes.join(' ').trimEnd()}\n${rows.map(line).join('\n')}\n\n`;
}

/** en-US `6/15/2025 8:30:15 AM`. */
export function usDateTime(stamp: string): string {
  const p = parseStamp(stamp);
  const h = p.hh % 12 === 0 ? 12 : p.hh % 12;
  return `${p.m}/${p.d}/${p.y} ${h}:${String(p.mm).padStart(2, '0')}:${String(p.ss).padStart(2, '0')} ${p.hh >= 12 ? 'PM' : 'AM'}`;
}
