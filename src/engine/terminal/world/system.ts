/**
 * Disk and system figures. Filesystem usage for a mount flagged `includeVfs` adds the byte size of the
 * session's files under that mount, so creating or deleting a large file changes `df` like it would.
 */
import type { Vfs, VfsNode } from '../types.ts';
import { fileSize, isWithin, lookup } from '../vfs.ts';
import type { Filesystem, OsInfo, SystemSlice } from './types.ts';

/** Total byte size of files under `absPath` (links not followed). */
export function treeBytes(vfs: Vfs, absPath: string): number {
  const found = lookup(vfs, absPath);
  if (!found) return 0;
  const sum = (n: VfsNode): number => (n.kind === 'file' ? fileSize(n) : n.kind === 'dir' ? n.children.reduce((a, c) => a + sum(c), 0) : 0);
  return sum(found.node);
}

/** Disk usage in KiB as `du` counts it: every file rounded up to 4 KiB blocks, folders 4 KiB each. */
export function duKb(vfs: Vfs, absPath: string): number {
  const found = lookup(vfs, absPath);
  if (!found) return 0;
  const sum = (n: VfsNode): number =>
    n.kind === 'file' ? Math.max(4, Math.ceil(fileSize(n) / 4096) * 4) * (fileSize(n) === 0 ? 0 : 1) : n.kind === 'dir' ? 4 + n.children.reduce((a, c) => a + sum(c), 0) : 0;
  return sum(found.node);
}

export interface FsUsage {
  readonly fs: Filesystem;
  readonly sizeKb: number;
  readonly usedKb: number;
  readonly availKb: number;
  /** Rounded up, as df prints Use%. */
  readonly usePercent: number;
}

/** Usage of every filesystem, VFS-aware where flagged. */
export function filesystemUsage(system: SystemSlice, vfs: Vfs): FsUsage[] {
  return system.filesystems.map((fs) => {
    const extra = fs.includeVfs && lookup(vfs, fs.mount) ? Math.ceil(treeBytes(vfs, fs.mount) / 1024) : 0;
    const usedKb = Math.min(fs.sizeKb, fs.usedKb + extra);
    const availKb = fs.sizeKb - usedKb;
    return { fs, sizeKb: fs.sizeKb, usedKb, availKb, usePercent: fs.sizeKb === 0 ? 0 : Math.ceil((usedKb * 100) / fs.sizeKb) };
  });
}

/** The filesystem holding `absPath` (longest matching mount point). */
export function filesystemFor(system: SystemSlice, vfs: Vfs, absPath: string): Filesystem | undefined {
  let best: Filesystem | undefined;
  for (const fs of system.filesystems) {
    if (vfs.style === 'windows' ? absPath.toUpperCase().startsWith((fs.drive ?? fs.mount).toUpperCase()) : isWithin(vfs, absPath, fs.mount)) {
      if (!best || fs.mount.length > best.mount.length) best = fs;
    }
  }
  return best;
}

/** `1.5G`-style sizes as `df -h` / `du -h` / `free -h` print them (powers of 1024, one decimal under 10). */
export function humanSize(kb: number, unitSuffix: 'df' | 'free' = 'df'): string {
  const units = unitSuffix === 'free' ? ['Ki', 'Mi', 'Gi', 'Ti'] : ['K', 'M', 'G', 'T'];
  let value = kb;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  const text = value < 10 && i > 0 ? (Math.ceil(value * 10) / 10).toFixed(1) : String(Math.ceil(value));
  return `${text}${units[i]}`;
}

/** Uptime between boot and now in days, hours, minutes (fictional clock). */
export function uptime(system: SystemSlice): { days: number; hours: number; minutes: number } {
  const toMinutes = (d: { date: string; time: string }) => {
    const [y = 0, m = 1, day = 1] = d.date.split('-').map(Number);
    const [hh = 0, mm = 0] = d.time.split(':').map(Number);
    return Date.UTC(y, m - 1, day, hh, mm) / 60000;
  };
  const total = Math.max(0, Math.round(toMinutes(system.now) - toMinutes(system.bootTime)));
  return { days: Math.floor(total / 1440), hours: Math.floor((total % 1440) / 60), minutes: total % 60 };
}

export function osFor(system: SystemSlice, family: 'linux' | 'macos' | 'windows'): OsInfo {
  return system.os[family];
}

// ───────────────────────────── Extensions (system family) ─────────────────────────────
// Optional fields a fixture may add under `world.system` (the slice merge is shallow, so extra keys are
// kept). They live here rather than in `types.ts` so the shared type stays untouched; read them through
// `systemExtras`.

/** A file a running process keeps open: deleting it does not free its blocks until the process ends. */
export interface HeldOpenFile {
  /** Absolute or home-relative path (`~/logs/app.log`). */
  readonly path: string;
  readonly pid: number;
}

/** A unit (systemd) or Windows service that fails to start while a path is missing. */
export interface StartCondition {
  readonly unit: string;
  /** Absolute path in the profile's notation that must exist for the start to succeed. */
  readonly requiresPath: string;
  /** Journal / event-log message written when the start fails. */
  readonly message: string;
}

export interface SystemExtras {
  /** File-creation mask of the shell (POSIX), default 0o022. */
  readonly umask?: number;
  /** Size in KiB of large fixture files whose content is only a placeholder (path → KiB). */
  readonly bigFiles?: Readonly<Record<string, number>>;
  readonly heldOpen?: readonly HeldOpenFile[];
  readonly startConditions?: readonly StartCondition[];
}

export function systemExtras(system: SystemSlice): SystemExtras {
  return system as SystemSlice & SystemExtras;
}

export const DEFAULT_UMASK = 0o022;

export function umaskOf(system: SystemSlice): number {
  return systemExtras(system).umask ?? DEFAULT_UMASK;
}

export function withUmask(system: SystemSlice, umask: number): SystemSlice {
  const next: SystemSlice & SystemExtras = { ...system, umask: umask & 0o777 };
  return next;
}

/** Resolve a home-relative extras path (`~/x`) against the VFS home. */
export function extrasPath(vfs: Vfs, path: string): string {
  if (path === '~') return vfs.home;
  if (!path.startsWith('~')) return path;
  const rest = path.replace(/^~[\\/]?/, '');
  const sep = vfs.style === 'windows' ? '\\' : '/';
  return `${vfs.home}${sep}${rest.split(/[\\/]/).join(sep)}`;
}

/** KiB a file occupies: its declared big size, else its real content size (at least one 4 KiB block). */
export function fileKb(system: SystemSlice, vfs: Vfs, absPath: string, node: VfsNode): number {
  if (node.kind !== 'file') return 0;
  const big = bigFileKb(system, vfs, absPath);
  if (big !== undefined) return big;
  return fileSize(node) === 0 ? 0 : Math.max(4, Math.ceil(fileSize(node) / 4096) * 4);
}

function bigFileKb(system: SystemSlice, vfs: Vfs, absPath: string): number | undefined {
  const big = systemExtras(system).bigFiles ?? {};
  for (const [key, kb] of Object.entries(big)) {
    const p = extrasPath(vfs, key);
    if (vfs.caseSensitive ? p === absPath : p.toLowerCase() === absPath.toLowerCase()) return kb;
  }
  return undefined;
}

/** `du`-style usage of a path in KiB, counting declared big files at their declared size. */
export function usageKb(system: SystemSlice, vfs: Vfs, absPath: string): number {
  const found = lookup(vfs, absPath);
  if (!found) return 0;
  const sep = vfs.style === 'windows' ? '\\' : '/';
  const sum = (n: VfsNode, path: string): number => {
    if (n.kind === 'file') return fileKb(system, vfs, path, n);
    if (n.kind === 'dir') return 4 + n.children.reduce((a, c) => a + sum(c, path.endsWith(sep) ? `${path}${c.name}` : `${path}${sep}${c.name}`), 0);
    return 0;
  };
  return sum(found.node, found.canonicalPath);
}

/**
 * Blocks still allocated to deleted files that a live process keeps open (the `rm` of an open log
 * does not free space). `alive` tells whether a pid still runs.
 */
export function deletedButOpenKb(system: SystemSlice, vfs: Vfs, alive: (pid: number) => boolean): number {
  let total = 0;
  for (const h of systemExtras(system).heldOpen ?? []) {
    const p = extrasPath(vfs, h.path);
    if (lookup(vfs, p) || !alive(h.pid)) continue;
    total += bigFileKb(system, vfs, p) ?? 4;
  }
  return total;
}

/**
 * Usage of every filesystem counting declared big files and deleted-but-open files: what `df`,
 * `Get-PSDrive` and `fsutil` report.
 */
export function filesystemUsageFull(system: SystemSlice, vfs: Vfs, alive: (pid: number) => boolean): FsUsage[] {
  return system.filesystems.map((fs) => {
    const root = fs.includeVfs ? lookup(vfs, fs.mount) : undefined;
    const extra = root ? usageKb(system, vfs, root.canonicalPath) + deletedButOpenKb(system, vfs, alive) : 0;
    const usedKb = Math.min(fs.sizeKb, fs.usedKb + extra);
    const availKb = fs.sizeKb - usedKb;
    return { fs, sizeKb: fs.sizeKb, usedKb, availKb, usePercent: fs.sizeKb === 0 ? 0 : Math.ceil((usedKb * 100) / fs.sizeKb) };
  });
}

export function startConditionFor(system: SystemSlice, unit: string): StartCondition | undefined {
  const lower = unit.toLowerCase();
  return (systemExtras(system).startConditions ?? []).find((c) => c.unit.toLowerCase() === lower || `${c.unit.toLowerCase()}.service` === lower);
}
