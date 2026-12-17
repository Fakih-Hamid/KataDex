/**
 * Helpers shared by the shell family's dialects: wildcard matching (find -name, PowerShell and cmd.exe
 * wildcards), file sizes and ages from the VFS, Windows-style item formatting, history expansion
 * (`!!`, `!n`, `!-n`, PowerShell `r`), nested runs in another dialect (cmd → PowerShell), and probes of
 * the other families' tables (a command another family owns is never redefined here).
 */
import type { Run } from '../../exec.ts';
import type { PosixFlavor } from '../../profiles/posix.ts';
import type { Vfs, VfsNode } from '../../types.ts';
import { fileSize, lookup, lookupNoFollow, nodeStat, utf8Length } from '../../vfs.ts';
import { systemFamily } from '../system.ts';
import { textFamily } from '../text.ts';
import { toolsFamily } from '../tools.ts';
import { networkFamily } from '../network.ts';
import { filesFamily } from '../files.ts';
import type { CommandFamily } from '../types.ts';

export type { PosixFlavor };

export function posixFlavor(run: Run): PosixFlavor {
  return run.dialect === 'zsh'
    ? { shell: 'zsh', userland: 'bsd', width: 80, externalPath: (n) => `/usr/bin/${n}` }
    : { shell: 'bash', userland: 'gnu', width: 80, externalPath: (n) => `/usr/bin/${n}` };
}

// ───────────────────────────── Probes of the other families ─────────────────────────────

const OTHERS: readonly CommandFamily[] = [filesFamily, textFamily, systemFamily, networkFamily, toolsFamily];
let probing = false;

/**
 * True when another family already defines `name` for the dialect. Used for the few commands the shell
 * family needs but another family owns (sudo, chmod, Where-Object, powershell from cmd.exe): the shell
 * family only provides a minimal fallback when nobody else does, so the registry never sees a collision.
 */
export function definedElsewhere(dialect: 'posix' | 'pwsh' | 'cmd', name: string): boolean {
  if (probing) return false;
  probing = true;
  try {
    const flavor: PosixFlavor = { shell: 'bash', userland: 'gnu', width: 80, externalPath: (n) => `/usr/bin/${n}` };
    return OTHERS.some((f) => {
      if (dialect === 'posix') return name in (f.posix?.(flavor) ?? {});
      if (dialect === 'cmd') return name in (f.cmd?.() ?? {});
      const p = f.pwsh?.();
      return name in (p?.cmdlets ?? {}) || name in (p?.aliases ?? {});
    });
  } finally {
    probing = false;
  }
}

// ───────────────────────────── Wildcards ─────────────────────────────

function escapeRe(c: string): string {
  return /[.*+?^${}()|[\]\\/]/.test(c) ? `\\${c}` : c;
}

/** fnmatch(3) as find -name uses it: `*`, `?`, `[a-z]`, `[!x]`, backslash escapes. Whole-name match. */
export function fnmatchRegex(pattern: string, ignoreCase = false): RegExp {
  let re = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i] ?? '';
    if (c === '\\' && i + 1 < pattern.length) {
      re += escapeRe(pattern[i + 1] ?? '');
      i += 1;
    } else if (c === '*') re += '.*';
    else if (c === '?') re += '.';
    else if (c === '[') {
      const close = pattern.indexOf(']', i + 2);
      if (close === -1) re += '\\[';
      else {
        let body = pattern.slice(i + 1, close);
        if (body.startsWith('!') || body.startsWith('^')) body = `^${body.slice(1)}`;
        re += `[${body.replace(/\\/g, '\\\\')}]`;
        i = close;
      }
    } else re += escapeRe(c);
  }
  return new RegExp(`^${re}$`, ignoreCase ? 'is' : 's');
}

/** PowerShell wildcard (`*`, `?`, `[a-c]`), always case-insensitive on Windows. */
export function pwshWildcard(pattern: string): RegExp {
  return fnmatchRegex(pattern, true);
}

/** cmd.exe wildcard: `*` and `?` only; a trailing `?` before the dot may also match nothing. */
export function cmdWildcard(pattern: string): RegExp {
  let re = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i] ?? '';
    if (c === '*') re += '.*';
    else if (c === '?') re += pattern[i + 1] === '.' || i === pattern.length - 1 ? '.?' : '.';
    else re += escapeRe(c);
  }
  // `*.*` also matches names without an extension.
  if (pattern === '*.*') return /^.*$/s;
  return new RegExp(`^${re}$`, 'is');
}

export function hasWildcard(text: string): boolean {
  return /[*?]/.test(text) || /\[.+\]/.test(text);
}

// ───────────────────────────── Sizes and times ─────────────────────────────

export function sizeOf(node: VfsNode): number {
  return node.kind === 'file' ? fileSize(node) : node.kind === 'link' ? utf8Length(node.target) : 4096;
}

/** `YYYY-MM-DD HH:mm` of a node (the fixture timestamp when it has no mtime). */
export function mtimeOf(vfs: Vfs, node: VfsNode): string {
  return node.meta?.mtime ?? `${vfs.timestamp.date} ${vfs.timestamp.time}`;
}

export function minutesOf(stamp: string): number {
  const [d = '1970-01-01', t = '00:00'] = stamp.split(' ');
  const [y = 1970, m = 1, day = 1] = d.split('-').map(Number);
  const [hh = 0, mm = 0] = t.split(':').map(Number);
  return Date.UTC(y, m - 1, day, hh, mm) / 60000;
}

/** Age in minutes at the simulation's clock. */
export function ageMinutes(run: Run, node: VfsNode): number {
  return minutesOf(run.now) - minutesOf(mtimeOf(run.vfs, node));
}

/** PowerShell's en-US DateTime text, e.g. `6/15/2025 9:00:00 AM`. */
export function pwshDateTime(stamp: string): string {
  const [d = '1970-01-01', t = '00:00'] = stamp.split(' ');
  const [y = 1970, m = 1, day = 1] = d.split('-').map(Number);
  const [hh = 0, mm = 0] = t.split(':').map(Number);
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${m}/${day}/${y} ${h12}:${String(mm).padStart(2, '0')}:00 ${hh < 12 ? 'AM' : 'PM'}`;
}

/** Parse the date forms a learner may compare with: `2025-05-16`, `5/16/2025`, `6/15/2025 9:00:00 AM`. */
export function parseDateText(text: string): number | undefined {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/.exec(text.trim());
  if (iso) return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), Number(iso[4] ?? 0), Number(iso[5] ?? 0)) / 60000;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?)?/i.exec(text.trim());
  if (us) {
    let h = Number(us[4] ?? 0);
    const pm = (us[6] ?? '').toUpperCase() === 'PM';
    if (us[6]) h = (h % 12) + (pm ? 12 : 0);
    return Date.UTC(Number(us[3]), Number(us[1]) - 1, Number(us[2]), h, Number(us[5] ?? 0)) / 60000;
  }
  return undefined;
}

/** PowerShell numeric literal with a multiplier suffix: `100MB`, `10KB`, `1GB`, `42`. */
export function parsePwshNumber(text: string): number | undefined {
  const m = /^(-?\d+(?:\.\d+)?)(KB|MB|GB|TB|PB)?$/i.exec(text.trim());
  if (!m) return undefined;
  const mult: Record<string, number> = { KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4, PB: 1024 ** 5 };
  return Number(m[1]) * (m[2] ? (mult[m[2].toUpperCase()] ?? 1) : 1);
}

/** Hidden in the profile's sense: a leading dot (POSIX) or the H attribute (Windows). */
export function isHidden(vfs: Vfs, node: VfsNode): boolean {
  return nodeStat(vfs, node, { owner: 'user', group: 'user' }).hidden;
}

export function attributesOf(node: VfsNode): string {
  return node.meta?.attributes ?? (node.kind === 'file' ? 'A' : '');
}

export function isExecutable(node: VfsNode): boolean {
  const mode = node.meta?.mode ?? (node.kind === 'dir' ? 0o755 : 0o644);
  return node.kind === 'file' && (mode & 0o111) !== 0;
}

// ───────────────────────────── Walking ─────────────────────────────

export interface WalkEntry {
  /** Path as printed (start operand joined with the relative part). */
  readonly shown: string;
  /** Absolute path. */
  readonly abs: string;
  /** The entry itself (a link is not followed). */
  readonly node: VfsNode;
  /** The followed node when the entry is a link that resolves. */
  readonly target: VfsNode | undefined;
  readonly depth: number;
}

/**
 * Depth-first walk as find does it: parents before children, children in directory order (byte order on
 * POSIX, NTFS order on Windows). Links are not descended into unless `follow`.
 */
export function walk(vfs: Vfs, abs: string, shown: string, opts: { follow?: boolean; sep: string; sort: (names: readonly string[]) => string[] }): WalkEntry[] {
  const out: WalkEntry[] = [];
  const startRaw = lookupNoFollow(vfs, abs);
  if (!startRaw) return out;
  const join = (a: string, b: string) => (a.endsWith(opts.sep) ? `${a}${b}` : `${a}${opts.sep}${b}`);
  const visit = (absPath: string, shownPath: string, depth: number, seen: Set<string>) => {
    const raw = lookupNoFollow(vfs, absPath);
    if (!raw) return;
    const followed = raw.node.kind === 'link' ? lookup(vfs, absPath)?.node : raw.node;
    const node = opts.follow && raw.node.kind === 'link' && followed ? followed : raw.node;
    out.push({ shown: shownPath, abs: absPath, node: opts.follow && followed ? followed : raw.node, target: followed, depth });
    const dir = node.kind === 'dir' ? node : undefined;
    if (!dir) return;
    const physical = lookup(vfs, absPath)?.physicalPath ?? absPath;
    if (seen.has(physical)) return;
    const nextSeen = new Set(seen).add(physical);
    const names = opts.sort(dir.children.map((c) => c.name));
    for (const name of names) visit(join(absPath, name), join(shownPath, name), depth + 1, nextSeen);
  };
  // The start point itself is followed when it is a link given on the command line (find -H default for operands is not followed; GNU/BSD find do not follow a link operand without -H/-L).
  visit(abs, shown, 0, new Set());
  return out;
}

// ───────────────────────────── History expansion ─────────────────────────────

// History expansion runs in the core (history-expand.ts), before the line is parsed.
export { expandBang, type BangResult } from '../../history-expand.ts';
import { expandBang } from '../../history-expand.ts';

/**
 * The history as the shell stores it: bash and zsh keep the expanded line, so `!!` entries are replaced
 * by what they ran; PowerShell keeps what `r`/`Invoke-History` ran. Failed expansions are dropped.
 */
export function effectiveHistory(history: readonly string[], dialect: Run['dialect']): string[] {
  const out: string[] = [];
  for (const raw of history) {
    if (dialect === 'bash' || dialect === 'zsh') {
      const r = expandBang(raw, out);
      if (r.ok) out.push(r.line);
      continue;
    }
    if (dialect === 'pwsh') {
      const m = /^\s*(?:r|ihy|invoke-history)(?:\s+(?:-id\s+)?(\d+))?\s*$/i.exec(raw);
      if (m) {
        const target = m[1] ? out[Number(m[1]) - 1] : out[out.length - 1];
        if (target !== undefined) out.push(target);
        continue;
      }
    }
    out.push(raw);
  }
  return out;
}
