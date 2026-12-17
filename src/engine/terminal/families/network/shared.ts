/**
 * Helpers shared by the network family's dialects: which OS a line runs on, name resolution as programs
 * see it (hosts file first), file writes with events, small formatting helpers and base64.
 */
import type { Run } from '../../exec.ts';
import type { NodeMeta, Vfs } from '../../types.ts';
import { joinPath, lookup, mkdirRecursive, parentPath, putFile, updateNode, withMeta } from '../../vfs.ts';
import { resolveHost, type Resolution } from '../../world/net.ts';

export type Os = 'linux' | 'macos' | 'windows';

/** The OS whose tools run this line (linux while connected to a server over ssh). */
export function osOf(run: Run): Os {
  return run.dialect === 'bash' ? 'linux' : run.dialect === 'zsh' ? 'macos' : 'windows';
}

export interface FsChange {
  created?: string[];
  modified?: string[];
  removed?: string[];
}

export function emitFs(run: Run, change: FsChange): void {
  const created = change.created ?? [];
  const modified = change.modified ?? [];
  const removed = change.removed ?? [];
  if (created.length + modified.length + removed.length === 0) return;
  run.emit({ type: 'fs-changed', created, ...(modified.length > 0 ? { modified } : {}), ...(removed.length > 0 ? { removed } : {}) });
}

export function readText(vfs: Vfs, abs: string): string | undefined {
  const n = lookup(vfs, abs)?.node;
  return n?.kind === 'file' ? n.content : undefined;
}

/** Write (or append to) a file in a VFS, creating missing parents. Returns the new VFS and what changed. */
export function writeInto(
  vfs: Vfs,
  abs: string,
  content: string,
  opts: { append?: boolean; now?: string; meta?: NodeMeta } = {},
): { vfs: Vfs; created: boolean; path: string } | undefined {
  const existed = lookup(vfs, abs) !== undefined;
  let next = vfs;
  const parent = parentPath(abs, vfs.style);
  if (!lookup(next, parent)) {
    const made = mkdirRecursive(next, parent);
    if ('error' in made) return undefined;
    next = made.vfs;
  }
  const put = putFile(next, abs, content, { ...(opts.append ? { append: true } : {}), ...(opts.now !== undefined ? { now: opts.now } : {}) });
  if (!put.ok) return undefined;
  next = put.vfs;
  if (opts.meta) {
    const meta = opts.meta;
    const upd = updateNode(next, abs, (n) => withMeta(n, meta));
    if (upd.ok) next = upd.vfs;
  }
  return { vfs: next, created: !existed, path: lookup(next, abs)?.canonicalPath ?? abs };
}

/** Write a file in the shell's own VFS and emit `fs-changed`. */
export function writeLocal(run: Run, abs: string, content: string, opts: { append?: boolean; meta?: NodeMeta } = {}): boolean {
  const r = writeInto(run.vfs, abs, content, { ...opts, now: run.now });
  if (!r) return false;
  run.vfs = r.vfs;
  emitFs(run, r.created ? { created: [r.path] } : { modified: [r.path] });
  return true;
}

export function join(run: Run, dir: string, name: string): string {
  return joinPath(dir, name, run.vfs.style);
}

/** `~/.ssh` of the machine the shell runs on. */
export function sshDir(run: Run): string {
  return join(run, run.vfs.home, '.ssh');
}

/** Name resolution as a program sees it: hosts file, then DNS, IPv4 literals unchanged. */
export function resolveName(run: Run, name: string): Resolution {
  return resolveHost(run.world.net, run.vfs, name);
}

/** IPv6 literal (documentation range or loopback). */
export function isIpv6(text: string): boolean {
  return /^[0-9a-f:]+$/i.test(text) && text.includes(':');
}

export function fixed(n: number, digits: number): string {
  return n.toFixed(digits);
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Base64 of a hex string's bytes, without padding (OpenSSH fingerprint form). */
export function hexToBase64(hex: string): string {
  const bytes = hex.match(/../g)?.map((b) => Number.parseInt(b, 16)) ?? [];
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]!;
    if (b !== undefined) out += B64[(n >> 6) & 63]!;
    if (c !== undefined) out += B64[n & 63]!;
  }
  return out;
}

export function hexBytes(hex: string): number[] {
  return hex.match(/../g)?.map((b) => Number.parseInt(b, 16)) ?? [];
}

/** Date header value at the simulation's clock: `Sun, 15 Jun 2025 09:00:00 GMT`. */
export function httpDate(run: Run): string {
  const { date, time } = run.world.system.now;
  const [y = 2025, m = 1, d = 1] = date.split('-').map(Number);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dow = days[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? 'Sun';
  return `${dow}, ${String(d).padStart(2, '0')} ${months[m - 1] ?? 'Jan'} ${y} ${time} GMT`;
}

/** `Sun Jun 15 09:00:00 UTC 2025` (date(1) / dig WHEN form). */
export function unixDate(run: Run, zone = 'UTC'): string {
  const { date, time } = run.world.system.now;
  const [y = 2025, m = 1, d = 1] = date.split('-').map(Number);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dow = days[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? 'Sun';
  return `${dow} ${months[m - 1] ?? 'Jan'} ${String(d).padStart(2, ' ')} ${time} ${zone} ${y}`;
}

/** Plain-text failure: message on stderr, semantic error, status. */
export function fail(run: Run, message: string, status: number, code: Parameters<Run['error']>[0] = 'usage'): void {
  run.err(message.endsWith('\n') ? message : `${message}\n`);
  run.error(code, message.trim().split('\n')[0] ?? message);
  run.status = status;
}

/** Ubuntu's command-not-found handler for a tool that is not installed by default. */
export function notInstalledUbuntu(run: Run, name: string, pkg: string): void {
  run.err(`Command '${name}' not found, but can be installed with:\nsudo apt install ${pkg}\n`);
  run.error('command-not-found', `${name}: not installed`);
  run.status = 127;
}

/** zsh's own "command not found" for a tool macOS does not ship. */
export function notOnMac(run: Run, name: string): void {
  run.err(`zsh: command not found: ${name}\n`);
  run.error('command-not-found', `zsh: command not found: ${name}`);
  run.status = 127;
}

/** Whether this line runs with root rights (sudo from the system family, or a root identity). */
export function privileged(run: Run): boolean {
  return run.world.identity.user === 'root' || run.world.identity.uid === 0 || run.events.some((e) => e.type === 'privilege' && (e.action === 'sudo' || e.action === 'elevated'));
}
