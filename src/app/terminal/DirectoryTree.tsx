/**
 * File-manager style side panel derived from the session's virtual filesystem.
 * Rows never move; one "You are here" marker travels between stable rows (~200 ms, instant under
 * reduced motion). Listing, draft preview and creation highlights come from the event trace.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { t } from '@/content/ui/strings.en';
import { canonicalCwd, formatPath, splitPath, type TerminalState, type VfsDir, type VfsNode } from '@/engine/terminal';
import styles from './Terminal.module.css';

export interface TreeHighlights {
  /** Absolute paths printed by the last listing (kept until the next command). */
  readonly listed: readonly string[];
  /** Absolute paths the current draft names (guided mode). */
  readonly preview: readonly string[];
  /** Absolute paths created by the last command. */
  readonly created: readonly string[];
  /** Path printed by a location command on the last step. */
  readonly printedLocation: string | undefined;
}

export const NO_HIGHLIGHTS: TreeHighlights = { listed: [], preview: [], created: [], printedLocation: undefined };

interface FlatRow {
  readonly path: string;
  readonly name: string;
  readonly depth: number;
  readonly kind: 'dir' | 'file' | 'link';
  /** Link target as stored (symbolic links only). */
  readonly target?: string;
  readonly hasChildren: boolean;
  readonly isLast: boolean;
}

function norm(vfs: TerminalState['vfs'], path: string): string {
  const segs = splitPath(path, vfs.style).segments;
  const key = formatPath(segs, vfs.style);
  return vfs.caseSensitive ? key : key.toLowerCase();
}

function flatten(root: VfsDir, style: 'posix' | 'windows', collapsed: ReadonlySet<string>): FlatRow[] {
  const out: FlatRow[] = [];
  const rootPath = formatPath([], style);
  const walk = (node: VfsNode, segs: readonly string[], depth: number, isLast: boolean) => {
    const path = formatPath(segs, style);
    const isDir = node.kind === 'dir';
    out.push({
      path,
      name: segs.length === 0 ? rootPath : node.name,
      depth,
      kind: isDir ? 'dir' : node.kind === 'link' ? 'link' : 'file',
      ...(node.kind === 'link' ? { target: node.target } : {}),
      hasChildren: isDir && node.children.length > 0,
      isLast,
    });
    if (isDir && !collapsed.has(path)) {
      const kids = node.children;
      kids.forEach((child, i) => walk(child, [...segs, child.name], depth + 1, i === kids.length - 1));
    }
  };
  walk(root, [], 0, true);
  return out;
}

function FolderIcon({ open }: { open: boolean }) {
  return (
    <svg className={styles.icon} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {open ? (
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H6.5a2 2 0 0 0-1.9 1.4L3 17V7zM3 17l1.8-6.2A1 1 0 0 1 5.8 10H22l-2 8H4a1 1 0 0 1-1-1z" />
      ) : (
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
      )}
    </svg>
  );
}

function FileIcon() {
  return (
    <svg className={styles.icon} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
      <path d="M9 13h6M9 17h6" />
    </svg>
  );
}

export function Breadcrumb({ state, highlight, children }: { state: TerminalState; highlight: boolean; children?: ReactNode }) {
  const cwd = canonicalCwd(state);
  const style = state.vfs.style;
  const segs = splitPath(cwd, style).segments;
  const rootLabel = style === 'windows' ? 'C:\\' : '/';
  return (
    <nav className={`${styles.breadcrumb} ${highlight ? styles.breadcrumbHit : ''}`} aria-label={t.termBreadcrumbLabel}>
      <ol className={styles.crumbs}>
        <li className={styles.crumb}>
          <span className="mono">{rootLabel}</span>
        </li>
        {segs.map((s, i) => (
          <li key={i} className={styles.crumb} aria-current={i === segs.length - 1 ? 'location' : undefined}>
            <span className={styles.crumbSep} aria-hidden="true">
              {style === 'windows' ? '\\' : '/'}
            </span>
            <span className="mono">{s}</span>
          </li>
        ))}
      </ol>
      {children}
    </nav>
  );
}

export function DirectoryTree({ state, highlights, compact = false }: { state: TerminalState; highlights: TreeHighlights; compact?: boolean }) {
  const vfs = state.vfs;
  const cwd = canonicalCwd(state);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const rows = useMemo(() => flatten(vfs.root, vfs.style, collapsed), [vfs, collapsed]);

  const listed = useMemo(() => new Set(highlights.listed.map((p) => norm(vfs, p))), [highlights.listed, vfs]);
  const preview = useMemo(() => new Set(highlights.preview.map((p) => norm(vfs, p))), [highlights.preview, vfs]);
  const created = useMemo(() => new Set(highlights.created.map((p) => norm(vfs, p))), [highlights.created, vfs]);
  const cwdKey = norm(vfs, cwd);

  // A flash class for freshly listed rows: re-armed whenever the listed set changes.
  const [flashKey, setFlashKey] = useState(0);
  useEffect(() => {
    if (highlights.listed.length > 0) setFlashKey((k) => k + 1);
  }, [highlights.listed]);

  // Positioned marker: measured from the current row so the pill glides between stable rows.
  const listRef = useRef<HTMLUListElement>(null);
  const [markerTop, setMarkerTop] = useState<number | null>(null);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => {
      const row = list.querySelector<HTMLElement>(`[data-current="true"]`);
      if (!row) {
        setMarkerTop(null);
        return;
      }
      setMarkerTop(row.offsetTop);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(list);
    return () => ro.disconnect();
  }, [cwdKey, rows]);

  const toggle = (path: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  return (
    <div className={`${styles.treeWrap} ${compact ? styles.treeCompact : ''}`}>
      <ul ref={listRef} role="tree" aria-label={t.termTreeLabel} className={styles.tree}>
        {markerTop !== null && (
          <li aria-hidden="true" className={styles.marker} style={{ top: markerTop }}>
            <span className={styles.markerPill}>{t.youAreHere}</span>
          </li>
        )}
        {rows.map((row) => {
          const key = norm(vfs, row.path);
          const isCurrent = key === cwdKey;
          const isListed = listed.has(key);
          const isPreview = preview.has(key);
          const isCreated = created.has(key);
          const expanded = row.kind === 'dir' ? !collapsed.has(row.path) : undefined;
          const cues: string[] = [];
          if (isListed) cues.push(t.termTreeListed);
          if (isPreview) cues.push(t.termTreePreview);
          if (isCreated) cues.push(t.termTreeCreated);
          return (
            <li
              key={row.path}
              role="treeitem"
              aria-level={row.depth + 1}
              aria-expanded={expanded}
              aria-current={isCurrent ? 'location' : undefined}
              aria-label={`${row.name}, ${row.kind === 'dir' ? t.termTreeFolder : row.kind === 'link' ? `${t.termTreeLink} ${row.target ?? ''}` : t.termTreeFile}${isCurrent ? `, ${t.youAreHere}` : ''}${cues.length ? `, ${cues.join(', ')}` : ''}`}
              data-path={row.path}
              data-current={isCurrent ? 'true' : undefined}
              data-listed={isListed ? 'true' : undefined}
              data-preview={isPreview ? 'true' : undefined}
              data-created={isCreated ? 'true' : undefined}
              className={`${styles.row} ${isCurrent ? styles.rowCurrent : ''} ${isListed ? styles.rowListed : ''} ${isPreview ? styles.rowPreview : ''} ${isCreated ? styles.rowCreated : ''}`}
              style={{ ['--depth' as string]: row.depth }}
            >
              <span className={styles.guides} aria-hidden="true">
                {Array.from({ length: row.depth }, (_, i) => (
                  <span key={i} className={styles.guide} />
                ))}
              </span>
              {row.kind === 'dir' && row.hasChildren ? (
                <button type="button" className={styles.twisty} aria-label={`${expanded ? t.less : t.more}: ${row.name}`} aria-expanded={expanded} onClick={() => toggle(row.path)} tabIndex={-1}>
                  <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>
                </button>
              ) : (
                <span className={styles.twistySpacer} />
              )}
              {row.kind === 'dir' ? <FolderIcon open={expanded === true} /> : <FileIcon />}
              <span className={`${styles.rowName} mono`}>
                {row.name}
                {row.kind === 'link' && <span className={styles.linkTarget}> → {row.target}</span>}
              </span>
              {isListed && (
                <span key={flashKey} className={`${styles.cue} ${styles.cueListed} ${styles.flash}`}>
                  {t.termTreeListed}
                </span>
              )}
              {isCreated && <span className={`${styles.cue} ${styles.cueCreated}`}>{t.termTreeCreated}</span>}
              {isPreview && !isListed && <span className={`${styles.cue} ${styles.cuePreview}`}>{t.termTreePreview}</span>}
              {isCurrent && <span className="visually-hidden">{t.youAreHere}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
