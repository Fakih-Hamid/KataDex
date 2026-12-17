/**
 * Miniature desktop (SVG, 1000×700 stage) rendering the engine's DesktopState: wallpaper per
 * platform, windows with title bars and generic controls, items, scrollbars, zoom, the overview
 * as fanned tiles (focusable buttons → chooseWindow), workspace indicator, selection, context menu.
 * It also accepts OBSERVED input: wheel → scroll, click → pointTo + tap, right-click / Menu key →
 * secondaryTap, Escape → escape. A wheel event proves a change of scroll position only.
 */
import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import {
  ITEM_HEIGHT,
  TITLE_BAR,
  maxScroll,
  viewportHeight,
  windowsOnWorkspace,
  type AppKind,
  type DesktopProfileOptions,
  type DesktopState,
  type DesktopWindow,
  type Gesture,
} from '@/engine/input';
import type { DesktopProfileId, EvidenceMode } from '@/engine/shared/types';
import { t } from '@/content/ui/strings.en';
import styles from './Trackpad.module.css';

export interface MiniDesktopProps {
  state: DesktopState;
  profile: DesktopProfileId;
  options: DesktopProfileOptions;
  /** Guided mode: the tile to choose next. */
  expectedWindowId?: string | undefined;
  /** Guided mode: the item to reveal/select. */
  targetItem?: { windowId: string; itemId: string } | undefined;
  onGesture: (g: Gesture, evidence: EvidenceMode) => void;
}

const WALLPAPER: Readonly<Record<DesktopProfileId, readonly [string, string, string]>> = {
  macos: ['#5b3fd1', '#c04ba8', '#ff8a5b'],
  windows11: ['#0a3d91', '#1d7bd8', '#7fd3ff'],
  gnome: ['#1c3f6e', '#2f8f9d', '#9fd9c9'],
  kde: ['#1b2a5c', '#3466c8', '#7ba6ff'],
};

const APP_COLOR: Readonly<Record<AppKind, string>> = {
  terminal: '#1f2937',
  editor: '#2563eb',
  notes: '#f5c84c',
  files: '#3b82f6',
  browser: '#10b981',
  settings: '#6b7280',
  viewer: '#d9467a',
  code: '#7c3aed',
};

function AppIcon({ app, x, y, size }: { app: AppKind; x: number; y: number; size: number }) {
  const s = size;
  const stroke = app === 'notes' ? '#6b4e00' : '#fff';
  return (
    <g transform={`translate(${x} ${y})`} aria-hidden="true">
      <rect width={s} height={s} rx={s * 0.22} fill={APP_COLOR[app]} />
      {app === 'terminal' && <text x={s * 0.18} y={s * 0.7} fontSize={s * 0.5} fontFamily="monospace" fill="#7ee787" fontWeight="700">&gt;_</text>}
      {app === 'editor' && [0.3, 0.5, 0.7].map((f) => <line key={f} x1={s * 0.22} x2={s * (f === 0.7 ? 0.55 : 0.78)} y1={s * f} y2={s * f} stroke={stroke} strokeWidth={s * 0.08} strokeLinecap="round" />)}
      {app === 'notes' && [0.3, 0.5, 0.7].map((f) => <line key={f} x1={s * 0.22} x2={s * 0.78} y1={s * f} y2={s * f} stroke={stroke} strokeWidth={s * 0.07} strokeLinecap="round" />)}
      {app === 'files' && <path d={`M ${s * 0.18} ${s * 0.35} h ${s * 0.22} l ${s * 0.08} ${s * 0.1} h ${s * 0.34} v ${s * 0.32} h -${s * 0.64} z`} fill="#fff" />}
      {app === 'browser' && <circle cx={s / 2} cy={s / 2} r={s * 0.3} fill="none" stroke="#fff" strokeWidth={s * 0.08} />}
      {app === 'browser' && <line x1={s * 0.2} x2={s * 0.8} y1={s / 2} y2={s / 2} stroke="#fff" strokeWidth={s * 0.06} />}
    </g>
  );
}

function controlsLeft(profile: DesktopProfileId): boolean {
  return profile === 'macos';
}

export function MiniDesktop({ state, profile, options, expectedWindowId, targetItem, onGesture }: MiniDesktopProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const stage = state.stage;

  const toStage = (clientX: number, clientY: number): { x: number; y: number } => {
    const el = svgRef.current;
    if (el === null) return { x: 500, y: 350 };
    const r = el.getBoundingClientRect();
    return {
      x: r.width > 0 ? ((clientX - r.left) / r.width) * stage.w : 500,
      y: r.height > 0 ? ((clientY - r.top) / r.height) * stage.h : 350,
    };
  };

  // Wheel needs a non-passive listener on this element only (never on the window).
  const onGestureRef = useRef(onGesture);
  onGestureRef.current = onGesture;
  const naturalRef = useRef(options.naturalScrolling);
  naturalRef.current = options.naturalScrolling;
  useEffect(() => {
    const el = svgRef.current;
    if (el === null) return;
    const handler = (e: WheelEvent) => {
      e.preventDefault();
      const p = toStage(e.clientX, e.clientY);
      onGestureRef.current({ type: 'pointTo', x: p.x, y: p.y }, 'observed');
      // Wheel deltas already express content movement; the finger direction derives from the setting.
      const natural = naturalRef.current;
      const dy = natural ? -e.deltaY : e.deltaY;
      const dx = natural ? -e.deltaX : e.deltaX;
      onGestureRef.current({ type: 'scroll', dx, dy, natural }, 'observed');
    };
    el.addEventListener('wheel', handler, { passive: false });
    return () => el.removeEventListener('wheel', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onClick = (e: ReactMouseEvent<SVGSVGElement>) => {
    if ((e.target as Element).closest('[data-tile], [data-menu]')) return;
    const p = toStage(e.clientX, e.clientY);
    onGesture({ type: 'pointTo', x: p.x, y: p.y }, 'observed');
    onGesture({ type: 'tap' }, 'observed');
  };
  const onContextMenu = (e: ReactMouseEvent<SVGSVGElement>) => {
    e.preventDefault();
    const p = toStage(e.clientX, e.clientY);
    onGesture({ type: 'pointTo', x: p.x, y: p.y }, 'observed');
    onGesture({ type: 'secondaryTap', method: 'mouse-right' }, 'observed');
  };
  const onKeyDown = (e: ReactKeyboardEvent<SVGSVGElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      onGesture({ type: 'escape' }, 'observed');
    } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      onGesture({ type: 'secondaryTap', method: 'keyboard' }, 'observed');
    }
  };

  const windows = [...windowsOnWorkspace(state)].sort((a, b) => a.zIndex - b.zIndex);
  const [c0, c1, c2] = WALLPAPER[profile];
  const left = controlsLeft(profile);
  const gnome = profile === 'gnome';

  const renderWindow = (w: DesktopWindow) => {
    const focused = state.focusedWindowId === w.id;
    const dark = w.app === 'terminal';
    const vh = viewportHeight(w);
    const ms = maxScroll(w);
    const contentY = w.rect.y + TITLE_BAR;
    const contentH = w.rect.h - TITLE_BAR;
    const clipId = `clip-${w.id}`;
    return (
      <g key={w.id} className={styles.win} aria-hidden="true">
        <rect x={w.rect.x} y={w.rect.y} width={w.rect.w} height={w.rect.h} rx="10" fill="rgba(0,0,0,0.35)" transform="translate(0 8)" style={{ filter: 'blur(6px)' }} />
        <rect x={w.rect.x} y={w.rect.y} width={w.rect.w} height={w.rect.h} rx="10" className={dark ? styles.winBodyDark : styles.winBody} />
        <path d={`M ${w.rect.x} ${w.rect.y + TITLE_BAR} v -${TITLE_BAR - 10} a 10 10 0 0 1 10 -10 h ${w.rect.w - 20} a 10 10 0 0 1 10 10 v ${TITLE_BAR - 10} z`} className={dark ? styles.titleBarDark : styles.titleBar} />
        <g transform={`translate(${left ? w.rect.x + 12 : w.rect.x + w.rect.w - 58} ${w.rect.y + TITLE_BAR / 2})`}>
          {[0, 1, 2].map((i) => (
            <circle key={i} cx={i * 20} cy={0} r="6" className={`${styles.ctrlDot} ${left ? '' : styles.ctrlDotGrey}`} fill={left ? ['#ff5f57', '#febc2e', '#28c840'][i] : undefined} />
          ))}
        </g>
        <AppIcon app={w.app} x={left ? w.rect.x + 76 : w.rect.x + 10} y={w.rect.y + 5} size={18} />
        <text x={left ? w.rect.x + 100 : w.rect.x + 34} y={w.rect.y + 19} className={`${styles.titleText} ${dark ? styles.titleTextDark : ''}`}>
          {w.title}
        </text>
        {focused && <text x={left ? w.rect.x + w.rect.w - 12 : w.rect.x + w.rect.w - 72} y={w.rect.y + 19} textAnchor="end" className={styles.activeTag}>● {t.inActive}</text>}
        <clipPath id={clipId}>
          <rect x={w.rect.x} y={contentY} width={w.rect.w} height={contentH} />
        </clipPath>
        <g clipPath={`url(#${clipId})`}>
          {w.items !== undefined
            ? w.items.map((it) => {
                const y = contentY + (it.y - w.scroll.y) * w.zoom;
                const h = ITEM_HEIGHT * w.zoom;
                if (y + h < contentY || y > contentY + contentH) return null;
                const selected = state.selection?.windowId === w.id && state.selection.itemId === it.id;
                const isTarget = targetItem?.windowId === w.id && targetItem.itemId === it.id;
                return (
                  <g key={it.id}>
                    {selected && <rect x={w.rect.x + 6} y={y + 1} width={w.rect.w - 24} height={h - 2} rx="4" className={styles.itemSelected} />}
                    {isTarget && <rect x={w.rect.x + 6} y={y + 1} width={w.rect.w - 24} height={h - 2} rx="4" className={styles.itemTarget} />}
                    <text x={w.rect.x + 16} y={y + h * 0.68} className={styles.itemText} style={{ fontSize: 14 * w.zoom }}>
                      {selected ? '✓ ' : ''}{it.label}
                    </text>
                  </g>
                );
              })
            : dark
              ? ['user@lab:~$ ls Documents', 'notes.txt  Reports  "My notes"', 'user@lab:~$ ▍'].map((l, i) => (
                  <text key={i} x={w.rect.x + 14} y={contentY + 24 + i * 22} className={styles.itemTextDark}>{l}</text>
                ))
              : [0, 1, 2, 3].map((_f, i) => (
                  <line key={i} x1={w.rect.x + 16} x2={w.rect.x + w.rect.w * (i === 3 ? 0.5 : 0.85)} y1={contentY + 24 + i * 22} y2={contentY + 24 + i * 22} stroke="#b7c0d6" strokeWidth="6" strokeLinecap="round" />
                ))}
        </g>
        {ms.y > 0 && (
          <g>
            <rect x={w.rect.x + w.rect.w - 12} y={contentY + 4} width="8" height={contentH - 8} rx="4" className={styles.scrollTrack} />
            <rect
              x={w.rect.x + w.rect.w - 12}
              y={contentY + 4 + ((contentH - 8) * w.scroll.y) / (ms.y + vh)}
              width="8"
              height={Math.max(14, ((contentH - 8) * vh) / (ms.y + vh))}
              rx="4"
              className={styles.scrollThumb}
            />
          </g>
        )}
        {w.zoom !== 1 && <text x={w.rect.x + w.rect.w - 20} y={w.rect.y + w.rect.h - 8} textAnchor="end" className={styles.zoomTag}>{t.inZoom} {Math.round(w.zoom * 100)}%</text>}
        <rect x={w.rect.x} y={w.rect.y} width={w.rect.w} height={w.rect.h} rx="10" className={focused ? styles.winFocused : styles.winFrame} />
      </g>
    );
  };

  const overview = state.overview;
  const tiles = overview === null ? [] : overview.windows.map((id) => state.windows.find((w) => w.id === id)).filter((w): w is DesktopWindow => w !== undefined);
  const n = tiles.length;
  const tileW = n === 0 ? 0 : Math.min(300, (stage.w - 60 * (n + 1)) / n);
  const tileH = tileW * 0.68;

  const menu = state.contextMenu;
  const menuItemsLabel: Readonly<Record<string, string>> = { rename: t.inMenuRename, 'get-info': t.inMenuGetInfo };

  return (
    <svg
      ref={svgRef}
      className={styles.desktop}
      viewBox={`0 0 ${stage.w} ${stage.h}`}
      width="100%"
      role="group"
      tabIndex={0}
      aria-label={`${t.inMiniDesktop} — ${t.inDesktopHint}`}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onKeyDown={onKeyDown}
    >
      <defs>
        <linearGradient id={`wall-${profile}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={c0} />
          <stop offset="0.55" stopColor={c1} />
          <stop offset="1" stopColor={c2} />
        </linearGradient>
      </defs>
      <rect width={stage.w} height={stage.h} rx="12" fill={`url(#wall-${profile})`} />
      {profile === 'macos' && <circle cx="760" cy="180" r="260" fill="rgba(255,255,255,0.12)" />}
      {profile === 'windows11' && <ellipse cx="500" cy="420" rx="420" ry="160" fill="rgba(255,255,255,0.10)" />}

      {gnome && (
        <g aria-hidden="true">
          <rect x="0" y="0" width={stage.w} height="26" className={styles.panelBar} />
          <text x="16" y="18" className={styles.panelText}>Activities</text>
          <text x={stage.w / 2} y="18" textAnchor="middle" className={styles.panelText}>12:00</text>
        </g>
      )}

      {windows.length === 0 && <text x={stage.w / 2} y={stage.h / 2} textAnchor="middle" className={styles.overviewLabel}>{t.inNoWindows}</text>}
      {windows.map(renderWindow)}

      {/* dock / taskbar */}
      <g aria-hidden="true">
        {profile === 'macos' && (
          <>
            <rect x={stage.w / 2 - 150} y={stage.h - 62} width="300" height="52" rx="16" className={styles.dock} />
            {(['files', 'browser', 'notes', 'terminal', 'editor'] as AppKind[]).map((a, i) => <AppIcon key={a} app={a} x={stage.w / 2 - 130 + i * 56} y={stage.h - 54} size={36} />)}
          </>
        )}
        {profile === 'windows11' && (
          <>
            <rect x="0" y={stage.h - 48} width={stage.w} height="48" className={styles.panelBar} />
            <rect x={stage.w / 2 - 18} y={stage.h - 42} width="36" height="36" rx="8" fill="#2f7ff2" />
            {(['files', 'browser', 'notes', 'terminal', 'editor'] as AppKind[]).map((a, i) => <AppIcon key={a} app={a} x={stage.w / 2 + 30 + i * 46} y={stage.h - 42} size={36} />)}
          </>
        )}
        {profile === 'kde' && (
          <>
            <rect x="0" y={stage.h - 44} width={stage.w} height="44" className={styles.panelBar} />
            <rect x="10" y={stage.h - 38} width="32" height="32" rx="6" fill="#3daee9" />
            {(['files', 'browser', 'notes', 'terminal', 'editor'] as AppKind[]).map((a, i) => <AppIcon key={a} app={a} x={56 + i * 42} y={stage.h - 38} size={32} />)}
          </>
        )}
      </g>

      {/* workspace indicator */}
      <g aria-hidden="true">
        <rect x={stage.w - 190} y={gnome ? 36 : 14} width="176" height="28" rx="14" className={styles.wsPill} />
        <text x={stage.w - 178} y={gnome ? 55 : 33} className={styles.wsText}>
          {t.inWorkspace} {state.workspace + 1} / {state.workspaceCount}
        </text>
        {Array.from({ length: state.workspaceCount }, (_, i) => (
          <circle key={i} cx={stage.w - 40 + (i - (state.workspaceCount - 1) / 2) * 14} cy={gnome ? 50 : 28} r="4" className={i === state.workspace ? styles.wsDotActive : styles.wsDot} />
        ))}
      </g>

      {/* overview */}
      {overview !== null && (
        <g>
          <rect width={stage.w} height={stage.h} rx="12" className={styles.overlay} />
          <text x={stage.w / 2} y="70" textAnchor="middle" className={styles.overviewLabel}>{t.inOverviewOpen} ({overview.kind})</text>
          {tiles.map((w, i) => {
            const x = 60 + i * (tileW + 60) + (stage.w - (n * tileW + (n + 1) * 60)) / 2 + 30;
            const y = stage.h / 2 - tileH / 2;
            const expected = expectedWindowId === w.id;
            return (
              <g
                key={w.id}
                data-tile="true"
                role="button"
                tabIndex={0}
                aria-label={`${t.inChooseWindow}: ${w.title}`}
                className={styles.tile}
                onClick={(e) => {
                  e.stopPropagation();
                  onGesture({ type: 'chooseWindow', id: w.id }, 'simulated');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    onGesture({ type: 'chooseWindow', id: w.id }, 'simulated');
                  }
                }}
              >
                <rect x={x} y={y + 10} width={tileW} height={tileH} rx="10" fill="rgba(0,0,0,0.5)" style={{ filter: 'blur(8px)' }} />
                <rect x={x} y={y} width={tileW} height={tileH} rx="10" className={w.app === 'terminal' ? styles.winBodyDark : styles.winBody} />
                <rect x={x} y={y} width={tileW} height="22" rx="10" className={w.app === 'terminal' ? styles.titleBarDark : styles.titleBar} />
                <AppIcon app={w.app} x={x + tileW / 2 - 20} y={y + tileH / 2 - 10} size={40} />
                <rect x={x} y={y} width={tileW} height={tileH} rx="10" className={`${styles.tileFrame} ${expected ? styles.tileExpected : ''}`} />
                <text x={x + tileW / 2} y={y + tileH + 24} textAnchor="middle" className={styles.tileTitle}>
                  {expected ? '→ ' : ''}{w.title}
                </text>
              </g>
            );
          })}
        </g>
      )}

      {/* context menu */}
      {menu !== null && (
        <g data-menu="true" role="menu" aria-label={t.inContextMenu} transform={`translate(${Math.min(state.pointer.x, stage.w - 170)} ${Math.min(state.pointer.y, stage.h - 80)})`}>
          <rect width="160" height={menu.items.length * 28 + 8} rx="8" className={styles.menu} />
          {menu.items.map((it, i) => (
            <g
              key={it}
              role="menuitem"
              tabIndex={0}
              className={styles.menuItem}
              aria-label={menuItemsLabel[it] ?? it}
              onClick={(e) => {
                e.stopPropagation();
                onGesture({ type: 'escape' }, 'observed');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  onGesture({ type: 'escape' }, 'observed');
                }
              }}
            >
              <rect x="4" y={4 + i * 28} width="152" height="26" rx="5" fill="transparent" />
              <text x="14" y={22 + i * 28} className={styles.menuText}>{menuItemsLabel[it] ?? it}</text>
            </g>
          ))}
        </g>
      )}

      {state.drag !== null && (
        <text x="20" y={stage.h - 60} className={styles.dragTag}>
          {t.inDragging} {state.drag.itemId} {state.drag.over ? `${t.inOver} ${state.drag.over}` : ''}
        </text>
      )}

      {/* pointer */}
      <path d={`M ${state.pointer.x} ${state.pointer.y} l 0 18 l 5 -4 l 4 8 l 3 -1.5 l -4 -8 l 6 -0.5 z`} className={styles.pointer} aria-hidden="true" />
    </svg>
  );
}
