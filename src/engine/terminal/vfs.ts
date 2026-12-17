/**
 * Immutable virtual filesystem shared by the four shell profiles.
 *
 * Paths are plain strings in the profile's notation (`/home/user/Documents` or `C:\Users\user\Documents`).
 * Only one Windows drive exists (`C:`). Lookups follow the profile's case rule; display case is preserved.
 */
import type { FixtureTimestamp, NodeMeta, PathStyle, Vfs, VfsDir, VfsFile, VfsLink, VfsNode } from './types.ts';

export interface SplitPath {
  readonly absolute: boolean;
  readonly segments: readonly string[];
  /** Drive letter (upper case) when a Windows path names one. */
  readonly drive?: string;
}

const WINDOWS_SEP = /[\\/]+/;
const POSIX_SEP = /\/+/;

/** Split a raw path into segments without resolving `.` / `..`. */
export function splitPath(input: string, style: PathStyle): SplitPath {
  if (style === 'windows') {
    const driveMatch = /^([A-Za-z]):(.*)$/.exec(input);
    if (driveMatch) {
      const drive = (driveMatch[1] ?? '').toUpperCase();
      const rest = driveMatch[2] ?? '';
      if (rest === '' || /^[\\/]/.test(rest)) {
        return { absolute: true, drive, segments: rest.split(WINDOWS_SEP).filter((s) => s !== '') };
      }
      // `C:folder` is drive-relative: treated as relative to the current directory of that drive.
      return { absolute: false, drive, segments: rest.split(WINDOWS_SEP).filter((s) => s !== '') };
    }
    const absolute = /^[\\/]/.test(input);
    return { absolute, segments: input.split(WINDOWS_SEP).filter((s) => s !== '') };
  }
  const absolute = input.startsWith('/');
  return { absolute, segments: input.split(POSIX_SEP).filter((s) => s !== '') };
}

/** Format canonical segments as an absolute path. */
export function formatPath(segments: readonly string[], style: PathStyle): string {
  if (style === 'windows') return 'C:\\' + segments.join('\\');
  return '/' + segments.join('/');
}

/** Segments of an absolute path (already normalised). */
export function segmentsOf(absPath: string, style: PathStyle): readonly string[] {
  return splitPath(absPath, style).segments;
}

export interface ResolveOptions {
  /** Expand a leading `~` to the home directory. */
  readonly tilde?: boolean;
}

export type ResolveResult =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly reason: 'unknown-drive'; readonly drive: string };

/**
 * Resolve `input` against `cwd` into a normalised absolute path (no existence check).
 * Handles `.`, `..`, repeated separators, both Windows separators and the `C:` drive.
 */
export function resolvePath(vfs: Vfs, cwd: string, input: string, opts: ResolveOptions = {}): ResolveResult {
  let text = input;
  if (opts.tilde && (text === '~' || text.startsWith('~/') || (vfs.style === 'windows' && text.startsWith('~\\')))) {
    text = vfs.home + text.slice(1);
  }
  const split = splitPath(text, vfs.style);
  if (split.drive !== undefined && split.drive !== 'C') {
    return { ok: false, reason: 'unknown-drive', drive: split.drive };
  }
  const base = split.absolute ? [] : [...segmentsOf(cwd, vfs.style)];
  for (const seg of split.segments) {
    if (seg === '.') continue;
    if (seg === '..') {
      base.pop();
      continue;
    }
    base.push(seg);
  }
  return { ok: true, path: formatPath(base, vfs.style) };
}

function sameName(vfs: Vfs, a: string, b: string): boolean {
  return vfs.caseSensitive ? a === b : a.toLowerCase() === b.toLowerCase();
}

export interface LookupResult {
  readonly node: VfsNode;
  /** The path with the display case stored in the tree (logical: links keep their own name). */
  readonly canonicalPath: string;
  /** The path after following every symbolic link (equals `canonicalPath` when no link was crossed). */
  readonly physicalPath: string;
}

export interface LookupOptions {
  /** Follow a symbolic link in the last segment (default true). Intermediate links are always followed. */
  readonly follow?: boolean;
}

const MAX_LINK_DEPTH = 40;

function walkSegments(
  vfs: Vfs,
  segments: readonly string[],
  follow: boolean,
  depth: number,
): { node: VfsNode; canonical: string[]; physical: string[] } | undefined {
  let node: VfsNode = vfs.root;
  const canonical: string[] = [];
  let physical: string[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i] ?? '';
    if (node.kind !== 'dir') return undefined;
    const child: VfsNode | undefined = node.children.find((c) => sameName(vfs, c.name, seg));
    if (!child) return undefined;
    canonical.push(child.name);
    const last = i === segments.length - 1;
    if (child.kind === 'link' && (!last || follow)) {
      if (depth >= MAX_LINK_DEPTH) return undefined;
      const resolved = resolvePath(vfs, formatPath(physical, vfs.style), child.target);
      if (!resolved.ok) return undefined;
      const inner = walkSegments(vfs, segmentsOf(resolved.path, vfs.style), true, depth + 1);
      if (!inner) return undefined;
      node = inner.node;
      physical = inner.physical;
      continue;
    }
    physical = [...physical, child.name];
    node = child;
  }
  return { node, canonical, physical };
}

/** Result of a lookup that followed every link: the node is a file or a folder. */
export interface FollowedLookup extends LookupResult {
  readonly node: VfsFile | VfsDir;
}

/** Find the node at an absolute path, following the profile's case rule and symbolic links. */
export function lookup(vfs: Vfs, absPath: string, opts?: { readonly follow?: true }): FollowedLookup | undefined;
export function lookup(vfs: Vfs, absPath: string, opts: LookupOptions): LookupResult | undefined;
export function lookup(vfs: Vfs, absPath: string, opts: LookupOptions = {}): LookupResult | undefined {
  const found = walkSegments(vfs, segmentsOf(absPath, vfs.style), opts.follow !== false, 0);
  if (!found) return undefined;
  return { node: found.node, canonicalPath: formatPath(found.canonical, vfs.style), physicalPath: formatPath(found.physical, vfs.style) };
}

/** Like `lookup` but never follows a link in the last segment (`lstat`). */
export function lookupNoFollow(vfs: Vfs, absPath: string): LookupResult | undefined {
  return lookup(vfs, absPath, { follow: false });
}

/** True when the path ends in a symbolic link whose target does not exist. */
export function isDanglingLink(vfs: Vfs, absPath: string): boolean {
  const raw = lookupNoFollow(vfs, absPath);
  return raw?.node.kind === 'link' && lookup(vfs, absPath) === undefined;
}

/** Display-case path when it exists, otherwise the input unchanged. */
export function canonicalize(vfs: Vfs, absPath: string): string {
  return lookup(vfs, absPath)?.canonicalPath ?? absPath;
}

export function pathEquals(vfs: Vfs, a: string, b: string): boolean {
  const sa = segmentsOf(a, vfs.style);
  const sb = segmentsOf(b, vfs.style);
  return sa.length === sb.length && sa.every((seg, i) => sameName(vfs, seg, sb[i] ?? ''));
}

export function parentPath(absPath: string, style: PathStyle): string {
  const segments = [...segmentsOf(absPath, style)];
  segments.pop();
  return formatPath(segments, style);
}

export function baseName(absPath: string, style: PathStyle): string {
  const segments = segmentsOf(absPath, style);
  return segments[segments.length - 1] ?? '';
}

export function joinPath(absDir: string, name: string, style: PathStyle): string {
  return formatPath([...segmentsOf(absDir, style), name], style);
}

export function isRoot(absPath: string, style: PathStyle): boolean {
  return segmentsOf(absPath, style).length === 0;
}

/** Byte-order sort used by GNU/BSD `ls` under the C locale. */
export function sortCLocale(names: readonly string[]): string[] {
  return [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Case-insensitive alphabetical order, as NTFS directory enumeration returns it. */
export function sortNtfs(names: readonly string[]): string[] {
  return [...names].sort((a, b) => {
    const la = a.toLowerCase();
    const lb = b.toLowerCase();
    return la < lb ? -1 : la > lb ? 1 : a < b ? -1 : a > b ? 1 : 0;
  });
}

export function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Number of lines in a text file; a trailing newline does not add an empty line. */
export function splitLines(content: string): string[] {
  if (content === '') return [];
  const lines = content.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// ───────────────────────────── Mutation (returns a new tree) ─────────────────────────────

export type MutationError = 'exists' | 'no-parent' | 'parent-not-dir' | 'missing' | 'is-root';
export type MutationResult = { readonly ok: true; readonly vfs: Vfs } | { readonly ok: false; readonly error: MutationError };

function replaceChild(dir: VfsDir, name: string, vfs: Vfs, child: VfsNode): VfsDir {
  const exists = dir.children.some((c) => sameName(vfs, c.name, name));
  const children = exists ? dir.children.map((c) => (sameName(vfs, c.name, name) ? child : c)) : [...dir.children, child];
  return { ...dir, children };
}

/** Rebuild the tree along the physical path of `parentAbs`, applying `edit` to that directory. */
function editDir(vfs: Vfs, parentAbs: string, edit: (dir: VfsDir) => VfsDir): MutationResult {
  const parent = lookup(vfs, parentAbs);
  if (!parent) return { ok: false, error: 'no-parent' };
  if (parent.node.kind !== 'dir') return { ok: false, error: 'parent-not-dir' };
  const parentSegments = segmentsOf(parent.physicalPath, vfs.style);
  const rebuild = (dir: VfsDir, depth: number): VfsDir => {
    if (depth === parentSegments.length) return edit(dir);
    const seg = parentSegments[depth] ?? '';
    const child = dir.children.find((c) => sameName(vfs, c.name, seg));
    if (!child || child.kind !== 'dir') return dir;
    return replaceChild(dir, child.name, vfs, rebuild(child, depth + 1));
  };
  return { ok: true, vfs: { ...vfs, root: rebuild(vfs.root, 0) } };
}

function addNode(vfs: Vfs, absPath: string, make: (name: string) => VfsNode): MutationResult {
  const segments = segmentsOf(absPath, vfs.style);
  const leaf = segments[segments.length - 1];
  if (leaf === undefined) return { ok: false, error: 'exists' };
  const parent = lookup(vfs, parentPath(absPath, vfs.style));
  if (!parent) return { ok: false, error: 'no-parent' };
  if (parent.node.kind !== 'dir') return { ok: false, error: 'parent-not-dir' };
  if (parent.node.children.some((c) => sameName(vfs, c.name, leaf))) return { ok: false, error: 'exists' };
  return editDir(vfs, parentPath(absPath, vfs.style), (dir) => replaceChild(dir, leaf, vfs, make(leaf)));
}

export function mkdir(vfs: Vfs, absPath: string, meta?: NodeMeta): MutationResult {
  return addNode(vfs, absPath, (name) => (meta ? { kind: 'dir', name, children: [], meta } : { kind: 'dir', name, children: [] }));
}

export function writeFile(vfs: Vfs, absPath: string, content: string, metaIn?: NodeMeta): MutationResult {
  // New content: an apparent size declared for the old placeholder no longer applies.
  const meta = metaIn?.size !== undefined ? (({ size: _size, ...rest }) => rest)(metaIn) : metaIn;
  return addNode(vfs, absPath, (name) => (meta ? { kind: 'file', name, content, meta } : { kind: 'file', name, content }));
}

export function makeLink(vfs: Vfs, absPath: string, target: string, linkType?: VfsLink['linkType']): MutationResult {
  return addNode(vfs, absPath, (name) => (linkType ? { kind: 'link', name, target, linkType } : { kind: 'link', name, target }));
}

/**
 * Put `node` at `absPath` (renamed to the path's last segment), replacing whatever entry has that name.
 * The parent must exist. A link in the last segment is replaced, not followed.
 */
export function putNode(vfs: Vfs, absPath: string, node: VfsNode): MutationResult {
  const leaf = baseName(absPath, vfs.style);
  if (leaf === '') return { ok: false, error: 'is-root' };
  const named = { ...node, name: leaf } as VfsNode;
  return editDir(vfs, parentPath(absPath, vfs.style), (dir) => replaceChild(dir, leaf, vfs, named));
}

/** Remove the entry at `absPath` (a link is removed, not its target). */
export function removeNode(vfs: Vfs, absPath: string): MutationResult {
  const leaf = baseName(absPath, vfs.style);
  if (leaf === '') return { ok: false, error: 'is-root' };
  const existing = lookupNoFollow(vfs, absPath);
  if (!existing) return { ok: false, error: 'missing' };
  return editDir(vfs, parentPath(absPath, vfs.style), (dir) => ({ ...dir, children: dir.children.filter((c) => !sameName(vfs, c.name, leaf)) }));
}

/** Replace the node at `absPath` with `fn(node)` (no link following in the last segment). */
export function updateNode(vfs: Vfs, absPath: string, fn: (node: VfsNode) => VfsNode): MutationResult {
  const existing = lookupNoFollow(vfs, absPath);
  if (!existing) return { ok: false, error: 'missing' };
  if (isRoot(absPath, vfs.style)) {
    const next = fn(vfs.root);
    return next.kind === 'dir' ? { ok: true, vfs: { ...vfs, root: next } } : { ok: false, error: 'is-root' };
  }
  return putNode(vfs, existing.canonicalPath, fn(existing.node));
}

/** Merge metadata into a node. */
export function withMeta<T extends VfsNode>(node: T, meta: NodeMeta): T {
  return { ...node, meta: { ...(node.meta ?? {}), ...meta } };
}

/**
 * Create or overwrite a regular file (redirections, editors). Existing metadata is kept and `mtime`
 * becomes `now` when given. Fails when the path is a directory or the parent is missing.
 */
export function putFile(vfs: Vfs, absPath: string, content: string, opts: { append?: boolean; now?: string } = {}): MutationResult | { ok: false; error: 'is-dir' } {
  const existing = lookup(vfs, absPath);
  if (existing && existing.node.kind === 'dir') return { ok: false, error: 'is-dir' };
  if (existing && existing.node.kind === 'file') {
    const file = existing.node;
    const next: VfsFile = {
      ...file,
      content: opts.append ? file.content + content : content,
      ...(opts.now !== undefined ? { meta: { ...(file.meta ?? {}), mtime: opts.now } } : {}),
    };
    return putNode(vfs, existing.physicalPath, next);
  }
  return writeFile(vfs, absPath, content, opts.now !== undefined ? { mtime: opts.now } : undefined);
}

/** Deep copy of a subtree. `meta` replaces the metadata of every copied node when given (cp without -p). */
export function cloneNode(node: VfsNode, opts: { meta?: (node: VfsNode) => NodeMeta | undefined } = {}): VfsNode {
  const meta = opts.meta ? opts.meta(node) : node.meta;
  const base = { ...node } as VfsNode & { meta?: NodeMeta };
  delete (base as { meta?: NodeMeta }).meta;
  const withM = <T extends VfsNode>(n: T): T => (meta ? { ...n, meta } : n);
  if (node.kind === 'dir') return withM({ ...(base as VfsDir), children: node.children.map((c) => cloneNode(c, opts)) });
  return withM(base);
}

/** Every path under (and including) `absPath`, depth-first, parents before children. Links are not followed. */
export function walkTree(vfs: Vfs, absPath: string): { path: string; node: VfsNode }[] {
  const start = lookupNoFollow(vfs, absPath);
  if (!start) return [];
  const out: { path: string; node: VfsNode }[] = [];
  const visit = (node: VfsNode, path: string) => {
    out.push({ path, node });
    if (node.kind === 'dir') for (const c of node.children) visit(c, joinPath(path, c.name, vfs.style));
  };
  visit(start.node, start.canonicalPath);
  return out;
}

/** True when `inner` is `outer` or lies below it. */
export function isWithin(vfs: Vfs, inner: string, outer: string): boolean {
  const a = segmentsOf(inner, vfs.style);
  const b = segmentsOf(outer, vfs.style);
  return a.length >= b.length && b.every((seg, i) => sameName(vfs, seg, a[i] ?? ''));
}

/** Create every missing directory on the way (cmd `mkdir`, `mkdir -p`). Returns the paths created. */
export function mkdirRecursive(vfs: Vfs, absPath: string, meta?: NodeMeta): { vfs: Vfs; created: string[] } | { error: MutationError } {
  const segments = segmentsOf(absPath, vfs.style);
  let current = vfs;
  const created: string[] = [];
  for (let i = 1; i <= segments.length; i += 1) {
    const partial = formatPath(segments.slice(0, i), vfs.style);
    const found = lookup(current, partial);
    if (found) {
      if (found.node.kind !== 'dir') return { error: 'parent-not-dir' };
      continue;
    }
    if (lookupNoFollow(current, partial)) return { error: 'parent-not-dir' }; // dangling link in the way
    const result = mkdir(current, partial, meta);
    if (!result.ok) return { error: result.error };
    current = result.vfs;
    created.push(partial);
  }
  return { vfs: current, created };
}

// ───────────────────────────── Metadata ─────────────────────────────

export interface NodeStat {
  readonly kind: VfsNode['kind'];
  readonly name: string;
  /** Bytes: UTF-8 length for files, the target length for links, 4096 for folders (POSIX block). */
  readonly size: number;
  readonly mode: number;
  readonly owner: string;
  readonly group: string;
  /** `YYYY-MM-DD HH:mm`. */
  readonly mtime: string;
  readonly hidden: boolean;
  readonly attributes: string;
  readonly linkTarget: string | null;
  readonly executable: boolean;
  readonly nlink: number;
}

export interface StatDefaults {
  readonly owner: string;
  readonly group: string;
}

export function defaultMode(kind: VfsNode['kind']): number {
  return kind === 'dir' ? 0o755 : kind === 'link' ? 0o777 : 0o644;
}

/** Full metadata of a node with the documented defaults applied. */
export function nodeStat(vfs: Vfs, node: VfsNode, defaults: StatDefaults): NodeStat {
  const meta = node.meta ?? {};
  const mode = meta.mode ?? defaultMode(node.kind);
  const attributes = meta.attributes ?? (node.kind === 'file' ? 'A' : '');
  const hidden = vfs.style === 'windows' ? attributes.includes('H') : node.name.startsWith('.');
  return {
    kind: node.kind,
    name: node.name,
    size: node.kind === 'file' ? fileSize(node) : node.kind === 'link' ? utf8Length(node.target) : 4096,
    mode,
    owner: meta.owner ?? defaults.owner,
    group: meta.group ?? defaults.group,
    mtime: meta.mtime ?? `${vfs.timestamp.date} ${vfs.timestamp.time}`,
    hidden,
    attributes,
    linkTarget: node.kind === 'link' ? node.target : null,
    executable: node.kind !== 'link' && (mode & 0o111) !== 0,
    nlink: node.kind === 'dir' ? 2 + node.children.filter((c) => c.kind === 'dir').length : 1,
  };
}

/** `lstat`-style metadata of the entry at `absPath`, or undefined when it does not exist. */
export function statPath(vfs: Vfs, absPath: string, defaults: StatDefaults, opts: LookupOptions = {}): NodeStat | undefined {
  const found = lookup(vfs, absPath, opts);
  return found ? nodeStat(vfs, found.node, defaults) : undefined;
}

/** `rwxr-xr-x` from mode bits, with the type letter (`-`, `d`, `l`) in front. */
export function modeString(kind: VfsNode['kind'], mode: number): string {
  const letters = 'rwxrwxrwx';
  let out = kind === 'dir' ? 'd' : kind === 'link' ? 'l' : '-';
  for (let i = 0; i < 9; i += 1) out += mode & (1 << (8 - i)) ? letters[i] : '-';
  return out;
}

// ───────────────────────────── Construction ─────────────────────────────

/** Home-relative fixture description: `"Documents/notes.txt": "content"` or `"Archive/": null` for an empty folder. */
export type FixtureEntries = Readonly<Record<string, string | null>>;

export interface BuildVfsOptions {
  readonly style: PathStyle;
  readonly caseSensitive: boolean;
  readonly home: string;
  readonly timestamp: FixtureTimestamp;
  readonly entries: FixtureEntries;
  /** Absolute entries in the profile's notation (system files such as `/etc/hosts`). */
  readonly absolute?: FixtureEntries;
  /** Home-relative symbolic links: link path → target (stored as written). */
  readonly links?: Readonly<Record<string, string>>;
  /** Home-relative (or absolute) path → metadata. */
  readonly meta?: Readonly<Record<string, NodeMeta>>;
}

function addEntry(vfs: Vfs, full: string, key: string, content: string | null): Vfs {
  const isDir = content === null || key.endsWith('/');
  if (isDir) {
    const r = mkdirRecursive(vfs, full);
    if ('error' in r) throw new Error(`fixture dir ${key}: ${r.error}`);
    return r.vfs;
  }
  const dirResult = mkdirRecursive(vfs, parentPath(full, vfs.style));
  if ('error' in dirResult) throw new Error(`fixture parent ${key}: ${dirResult.error}`);
  const fileResult = writeFile(dirResult.vfs, full, content ?? '');
  if (!fileResult.ok) throw new Error(`fixture file ${key}: ${fileResult.error}`);
  return fileResult.vfs;
}

export function buildVfs(opts: BuildVfsOptions): Vfs {
  const homeSegments = splitPath(opts.home, opts.style).segments;
  let vfs: Vfs = {
    root: { kind: 'dir', name: '', children: [] },
    style: opts.style,
    caseSensitive: opts.caseSensitive,
    home: formatPath(homeSegments, opts.style),
    timestamp: opts.timestamp,
  };
  const homeBuilt = mkdirRecursive(vfs, vfs.home);
  if ('error' in homeBuilt) throw new Error(`cannot build home: ${homeBuilt.error}`);
  vfs = homeBuilt.vfs;
  const homePath = (key: string) => formatPath([...homeSegments, ...key.split('/').filter((p) => p !== '')], opts.style);
  // Deterministic order: sort keys so repeated builds give identical trees.
  for (const key of Object.keys(opts.entries).sort()) vfs = addEntry(vfs, homePath(key), key, opts.entries[key] ?? null);
  for (const key of Object.keys(opts.absolute ?? {}).sort()) {
    const abs = formatPath(splitPath(key, opts.style).segments, opts.style);
    vfs = addEntry(vfs, abs, key, opts.absolute?.[key] ?? null);
  }
  for (const key of Object.keys(opts.links ?? {}).sort()) {
    const full = homePath(key);
    const dir = mkdirRecursive(vfs, parentPath(full, opts.style));
    if ('error' in dir) throw new Error(`fixture link parent ${key}: ${dir.error}`);
    const made = makeLink(dir.vfs, full, opts.links?.[key] ?? '');
    if (!made.ok) throw new Error(`fixture link ${key}: ${made.error}`);
    vfs = made.vfs;
  }
  for (const key of Object.keys(opts.meta ?? {}).sort()) {
    const meta = opts.meta?.[key];
    if (!meta) continue;
    const isAbs = key.startsWith('/') || /^[A-Za-z]:/.test(key);
    // Absolute keys belong to one notation, like `absolute.posix` / `absolute.windows`.
    if ((key.startsWith('/') && opts.style === 'windows') || (/^[A-Za-z]:/.test(key) && opts.style === 'posix')) continue;
    const full = isAbs ? formatPath(splitPath(key, opts.style).segments, opts.style) : key === '~' ? vfs.home : homePath(key.replace(/^~\//, ''));
    const r = updateNode(vfs, full, (n) => withMeta(n, meta));
    if (!r.ok) throw new Error(`fixture meta ${key}: ${r.error}`);
    vfs = r.vfs;
  }
  return vfs;
}

export function fileSize(file: VfsFile): number {
  return file.meta?.size ?? utf8Length(file.content);
}

export function childrenOf(dir: VfsDir): readonly VfsNode[] {
  return dir.children;
}
