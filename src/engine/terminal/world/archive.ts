/**
 * Archives stored as structured VFS files so that extraction restores the exact tree.
 *
 * An archive file's content is a one-line header followed by JSON:
 *   `KATADEX-ARCHIVE v1 tar.gz\n{"entries":[{"path":"site/index.html","kind":"file","content":"…"}]}`
 * Commands that print an archive as text (cat, type, Get-Content) should call `isArchive` and say the
 * file is binary instead of dumping the JSON. Sizes shown by listings use `archiveSize` (a documented
 * estimate: the sum of the entry sizes plus a 512-byte header per entry for tar, 30+name for zip).
 */
import type { Vfs, VfsNode } from '../types.ts';
import { formatPath, lookup, mkdirRecursive, putFile, segmentsOf, utf8Length } from '../vfs.ts';

export type ArchiveFormat = 'tar' | 'tar.gz' | 'tar.bz2' | 'zip';

export interface ArchiveEntry {
  /** Relative path with `/` separators; folders end without a slash. */
  readonly path: string;
  readonly kind: 'file' | 'dir';
  readonly content?: string;
}

export interface ArchiveData {
  readonly format: ArchiveFormat;
  readonly entries: readonly ArchiveEntry[];
}

const HEADER = 'KATADEX-ARCHIVE v1 ';

export function isArchive(content: string): boolean {
  return content.startsWith(HEADER);
}

export function serializeArchive(data: ArchiveData): string {
  return `${HEADER}${data.format}\n${JSON.stringify({ entries: data.entries })}\n`;
}

export function readArchive(content: string): ArchiveData | undefined {
  if (!isArchive(content)) return undefined;
  const newline = content.indexOf('\n');
  const format = content.slice(HEADER.length, newline) as ArchiveFormat;
  try {
    const parsed = JSON.parse(content.slice(newline + 1)) as { entries?: ArchiveEntry[] };
    return { format, entries: parsed.entries ?? [] };
  } catch {
    return undefined;
  }
}

/** Format from a file name: `.tar`, `.tar.gz` / `.tgz`, `.tar.bz2`, `.zip`. */
export function formatFromName(name: string): ArchiveFormat | undefined {
  const lower = name.toLowerCase();
  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) return 'tar.gz';
  if (lower.endsWith('.tar.bz2')) return 'tar.bz2';
  if (lower.endsWith('.tar')) return 'tar';
  if (lower.endsWith('.zip')) return 'zip';
  return undefined;
}

/**
 * Collect entries for paths relative to `baseDir` (as `tar -C baseDir` / `Compress-Archive` would).
 * Folders are recursed; links are stored as the file they point to (tar -h is not the default, but the
 * fixtures keep links out of archives). Returns the entries and the operands that were missing.
 */
export function collectEntries(vfs: Vfs, baseDir: string, operands: readonly string[]): { entries: ArchiveEntry[]; missing: string[] } {
  const entries: ArchiveEntry[] = [];
  const missing: string[] = [];
  const sep = vfs.style === 'windows' ? '\\' : '/';
  for (const op of operands) {
    const segs = op.split(/[\\/]+/).filter((s) => s !== '' && s !== '.');
    const abs = formatPath([...segmentsOf(baseDir, vfs.style), ...segs], vfs.style);
    const found = lookup(vfs, abs);
    if (!found) {
      missing.push(op);
      continue;
    }
    const visit = (node: VfsNode, rel: string) => {
      if (node.kind === 'dir') {
        entries.push({ path: rel, kind: 'dir' });
        for (const c of node.children) visit(c, `${rel}/${c.name}`);
      } else if (node.kind === 'file') entries.push({ path: rel, kind: 'file', content: node.content });
    };
    visit(found.node, segs.join('/'));
    void sep;
  }
  return { entries, missing };
}

/** Write every entry under `destDir`. Returns the new VFS and the absolute paths created or replaced. */
export function extractArchive(vfs: Vfs, data: ArchiveData, destDir: string, now?: string): { vfs: Vfs; written: string[] } {
  let out = vfs;
  const written: string[] = [];
  for (const e of data.entries) {
    const abs = formatPath([...segmentsOf(destDir, out.style), ...e.path.split('/').filter((s) => s !== '')], out.style);
    if (e.kind === 'dir') {
      const r = mkdirRecursive(out, abs);
      if (!('error' in r)) {
        out = r.vfs;
        written.push(...r.created);
      }
      continue;
    }
    const parent = formatPath(segmentsOf(abs, out.style).slice(0, -1), out.style);
    const d = mkdirRecursive(out, parent);
    if ('error' in d) continue;
    const w = putFile(d.vfs, abs, e.content ?? '', now !== undefined ? { now } : {});
    if (w.ok) {
      out = w.vfs;
      written.push(abs);
    }
  }
  return { vfs: out, written };
}

export function archiveSize(data: ArchiveData): number {
  const body = data.entries.reduce((sum, e) => sum + (e.content ? utf8Length(e.content) : 0), 0);
  return data.format === 'zip' ? body + data.entries.reduce((s, e) => s + 30 + e.path.length, 22) : Math.ceil((body + data.entries.length * 512) / 512) * 512 + 1024;
}
