/** Helpers shared by the files family's three dialects. Pure functions over `Run`. */
import type { Run } from '../../exec.ts';
import type { NodeMeta, VfsNode } from '../../types.ts';
import { baseName, cloneNode, isWithin, joinPath, lookup, lookupNoFollow, putNode, removeNode, sortCLocale, sortNtfs, walkTree } from '../../vfs.ts';

export interface FsChange {
  created?: string[];
  removed?: string[];
  modified?: string[];
  moved?: { from: string; to: string }[];
}

/** Emit one `fs-changed` event with only the non-empty lists (nothing when nothing changed). */
export function emitFs(run: Run, change: FsChange): void {
  const created = change.created ?? [];
  const removed = change.removed ?? [];
  const modified = change.modified ?? [];
  const moved = change.moved ?? [];
  if (created.length + removed.length + modified.length + moved.length === 0) return;
  run.emit({
    type: 'fs-changed',
    created,
    ...(removed.length > 0 ? { removed } : {}),
    ...(modified.length > 0 ? { modified } : {}),
    ...(moved.length > 0 ? { moved } : {}),
  });
}

/** Node at a path without following a final link (rm, mv, ln act on the link itself). */
export function entryAt(run: Run, absPath: string): VfsNode | undefined {
  return lookupNoFollow(run.vfs, absPath)?.node;
}

/** Node at a path following links (cp, cd, cat act on the target). */
export function targetAt(run: Run, absPath: string): VfsNode | undefined {
  return lookup(run.vfs, absPath)?.node;
}

export function isDirAt(run: Run, absPath: string): boolean {
  return targetAt(run, absPath)?.kind === 'dir';
}

/** Copy a node (deep) to `destAbs`, replacing what is there. New copies get the current time. */
export function copyNode(run: Run, node: VfsNode, destAbs: string, opts: { preserve?: boolean } = {}): boolean {
  const now = run.now;
  const copy = cloneNode(node, {
    meta: (n): NodeMeta | undefined => (opts.preserve ? n.meta : { ...(n.meta ?? {}), mtime: now, ...(n.meta?.owner !== undefined ? { owner: run.world.identity.user } : {}) }),
  });
  const result = putNode(run.vfs, destAbs, copy);
  if (!result.ok) return false;
  run.vfs = result.vfs;
  return true;
}

/** Move (rename) the entry at `fromAbs` to `toAbs`, replacing what is there. */
export function moveNode(run: Run, fromAbs: string, toAbs: string): boolean {
  const entry = lookupNoFollow(run.vfs, fromAbs);
  if (!entry) return false;
  const removed = removeNode(run.vfs, entry.canonicalPath);
  if (!removed.ok) return false;
  const put = putNode(removed.vfs, toAbs, entry.node);
  if (!put.ok) return false;
  run.vfs = put.vfs;
  return true;
}

export function removeEntry(run: Run, absPath: string): boolean {
  const result = removeNode(run.vfs, absPath);
  if (!result.ok) return false;
  run.vfs = result.vfs;
  return true;
}

/** True when `inner` is the same as or below `outer` (copying/moving a folder into itself). */
export function within(run: Run, inner: string, outer: string): boolean {
  return isWithin(run.vfs, inner, outer);
}

export function nameOf(run: Run, absPath: string): string {
  return baseName(absPath, run.vfs.style);
}

export function childPath(run: Run, dirAbs: string, name: string): string {
  return joinPath(dirAbs, name, run.vfs.style);
}

/** Every entry under a folder, deepest first (removal order), as canonical paths. */
export function descendantsDeepestFirst(run: Run, absPath: string): { path: string; node: VfsNode }[] {
  return walkTree(run.vfs, absPath).slice(1).reverse();
}

/** Count of files (not folders) in a subtree. */
export function fileCount(node: VfsNode): number {
  if (node.kind !== 'dir') return 1;
  return node.children.reduce((n, c) => n + fileCount(c), 0);
}

/** Children names in the profile's listing order. */
export function sortedNames(run: Run, names: readonly string[]): string[] {
  return run.vfs.style === 'windows' ? sortNtfs(names) : sortCLocale(names);
}

/** Wildcard (`*`, `?`, `[ab]`) match of one name, case-insensitive on Windows. */
export function wildcardRegex(pattern: string, caseInsensitive: boolean): RegExp {
  let re = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i] ?? '';
    if (c === '*') re += '.*';
    else if (c === '?') re += '.';
    else if (c === '[') {
      const close = pattern.indexOf(']', i + 1);
      if (close === -1) re += '\\[';
      else {
        re += `[${pattern.slice(i + 1, close).replace(/\\/g, '\\\\')}]`;
        i = close;
      }
    } else re += c.replace(/[\\^$.+(){}|/-]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, caseInsensitive ? 'i' : '');
}

export function hasWildcard(text: string): boolean {
  return /[*?[]/.test(text);
}

/** Expand a Windows wildcard path (`logs\*.log`) against the VFS: matches in the last segment only. */
export function expandWindowsWildcard(run: Run, typed: string, extraChars = ''): string[] | undefined {
  const sep = Math.max(typed.lastIndexOf('\\'), typed.lastIndexOf('/'));
  const dirPart = sep === -1 ? '' : typed.slice(0, sep + 1);
  const namePart = sep === -1 ? typed : typed.slice(sep + 1);
  if (!hasWildcard(namePart) && !(extraChars && [...extraChars].some((c) => namePart.includes(c)))) return undefined;
  const dirAbs = dirPart === '' ? run.cwd : run.resolve(dirPart);
  if (dirAbs === undefined) return [];
  const dir = targetAt(run, dirAbs);
  if (!dir || dir.kind !== 'dir') return [];
  const re = wildcardRegex(namePart, true);
  return sortedNames(run, dir.children.map((c) => c.name).filter((n) => re.test(n))).map((n) => childPath(run, run.canonical(dirAbs), n));
}

/** Canonical path of the entry itself (a final link is not followed). */
export function entryPath(run: Run, absPath: string): string {
  return lookupNoFollow(run.vfs, absPath)?.canonicalPath ?? absPath;
}
