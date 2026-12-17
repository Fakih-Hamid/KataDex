/**
 * Immutable miniature desktop used by the trackpad track and the simulated computer.
 * Coordinates are desktop pixels on a fixed 1000×700 stage. Scroll positions are content pixels.
 * The desktop knows nothing about gestures: `gestures.ts` turns a gesture into these actions.
 */

export type AppKind = 'terminal' | 'editor' | 'notes' | 'files' | 'browser' | 'settings' | 'viewer' | 'code';
export type OverviewKind = 'mission-control' | 'task-view' | 'activities' | 'present-windows' | 'app-expose';

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface WindowItem {
  readonly id: string;
  readonly label: string;
  /** Top of the item in content pixels. */
  readonly y: number;
  /** Column layout only: left of the item in content pixels (the item spans the content height). */
  readonly x?: number;
}

/** Window-manager placement (absent = a normal floating window). */
export type WindowLayout = 'maximized' | 'fullscreen' | 'left' | 'right';

export interface DesktopWindow {
  readonly id: string;
  readonly app: AppKind;
  readonly title: string;
  readonly rect: Rect;
  readonly zIndex: number;
  readonly scroll: Point;
  readonly zoom: number;
  readonly contentHeight: number;
  readonly contentWidth: number;
  readonly workspace: number;
  readonly items?: readonly WindowItem[];
  /** Minimised to the Dock / taskbar: not drawn, not under the pointer, not in the overview. */
  readonly minimized?: boolean;
  /** Hidden with its app (macOS Command + H). */
  readonly hidden?: boolean;
  /** Moved aside by "show desktop"; comes back when the desktop is toggled again. */
  readonly aside?: boolean;
  /** Workspace to return to when a macOS full-screen window leaves its own space. */
  readonly homeWorkspace?: number;
  readonly layout?: WindowLayout | undefined;
  /** Rect to restore when the layout is cleared. */
  readonly restore?: Rect | undefined;
}

export interface Overview {
  readonly kind: OverviewKind;
  /** Windows shown by the overview (current workspace only). Never pre-selects one. */
  readonly windows: readonly string[];
}

export interface Selection {
  readonly windowId: string;
  readonly itemId: string;
}

export interface Drag {
  readonly itemId: string;
  readonly from: string;
  readonly over: string | null;
}

export interface ContextMenu {
  readonly windowId: string;
  readonly itemId: string;
  readonly items: readonly string[];
}

export interface DesktopState {
  readonly stage: { readonly w: number; readonly h: number };
  readonly windows: readonly DesktopWindow[];
  readonly focusedWindowId: string | null;
  readonly overview: Overview | null;
  readonly workspace: number;
  readonly workspaceCount: number;
  readonly selection: Selection | null;
  readonly drag: Drag | null;
  readonly contextMenu: ContextMenu | null;
  readonly pointer: Point;
}

export const ITEM_HEIGHT = 24;
/** Width of one item in a column layout (horizontal scrolling scenes). */
export const COLUMN_WIDTH = 160;
export const TITLE_BAR = 28;
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 4;
/** Harmless context-menu actions only (G02). */
export const CONTEXT_MENU_ITEMS: readonly string[] = ['rename', 'get-info'];

export type DesktopEvent =
  | { readonly type: 'window-focused'; readonly windowId: string }
  | { readonly type: 'overview-opened'; readonly kind: OverviewKind; readonly windows: readonly string[] }
  | { readonly type: 'overview-closed' }
  | { readonly type: 'window-chosen'; readonly windowId: string }
  | { readonly type: 'scrolled'; readonly windowId: string; readonly from: Point; readonly to: Point; readonly targetVisible?: string }
  | { readonly type: 'zoomed'; readonly windowId: string; readonly from: number; readonly to: number }
  | { readonly type: 'item-selected'; readonly windowId: string; readonly itemId: string }
  | { readonly type: 'item-opened'; readonly windowId: string; readonly itemId: string }
  | { readonly type: 'context-menu'; readonly windowId: string; readonly itemId: string; readonly items: readonly string[] }
  | { readonly type: 'context-menu-closed' }
  | { readonly type: 'drag-started'; readonly itemId: string; readonly from: string }
  | { readonly type: 'drag-moved'; readonly itemId: string; readonly over: string | null }
  | { readonly type: 'drag-dropped'; readonly itemId: string; readonly from: string; readonly to: string }
  | { readonly type: 'drag-cancelled'; readonly itemId: string }
  | { readonly type: 'workspace-changed'; readonly from: number; readonly to: number }
  | { readonly type: 'pointer-moved'; readonly to: Point }
  | { readonly type: 'unsupported'; readonly reason: string };

/* ------------------------------------------------------------------ construction */

export interface WindowSpec {
  readonly id: string;
  readonly app: AppKind;
  readonly title: string;
  readonly rect: Rect;
  readonly items?: readonly string[];
  readonly contentHeight?: number;
  /** Content wider than the window (horizontal scrolling). */
  readonly contentWidth?: number;
  /** Lay items out as columns side by side instead of rows. */
  readonly columns?: boolean;
  readonly workspace?: number;
  readonly minimized?: boolean;
  readonly layout?: WindowLayout | undefined;
}

export function createDesktop(windows: readonly WindowSpec[], options: { workspaceCount?: number; focused?: string } = {}): DesktopState {
  const built = windows.map((w, i): DesktopWindow => {
    const items = w.items?.map((label, k) => (w.columns === true ? { id: slug(label), label, y: 0, x: k * COLUMN_WIDTH } : { id: slug(label), label, y: k * ITEM_HEIGHT }));
    const contentHeight = w.contentHeight ?? (items !== undefined && w.columns !== true ? items.length * ITEM_HEIGHT : w.rect.h - TITLE_BAR);
    const contentWidth = w.contentWidth ?? (items !== undefined && w.columns === true ? items.length * COLUMN_WIDTH : w.rect.w);
    const base = {
      id: w.id,
      app: w.app,
      title: w.title,
      rect: w.rect,
      zIndex: i + 1,
      scroll: { x: 0, y: 0 },
      zoom: 1,
      contentHeight,
      contentWidth,
      workspace: w.workspace ?? 0,
      ...(w.minimized === true ? { minimized: true } : {}),
      ...(w.layout !== undefined ? { layout: w.layout } : {}),
    };
    return items !== undefined ? { ...base, items } : base;
  });
  const top = built.filter((w) => w.workspace === 0 && w.minimized !== true).sort((a, b) => b.zIndex - a.zIndex)[0];
  return {
    stage: { w: 1000, h: 700 },
    windows: built,
    focusedWindowId: options.focused ?? top?.id ?? null,
    overview: null,
    workspace: 0,
    workspaceCount: options.workspaceCount ?? 1,
    selection: null,
    drag: null,
    contextMenu: null,
    pointer: { x: 500, y: 350 },
  };
}

export function slug(label: string): string {
  return label
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/* ------------------------------------------------------------------ queries */

export function getWindow(s: DesktopState, id: string): DesktopWindow | undefined {
  return s.windows.find((w) => w.id === id);
}

export function focusedWindow(s: DesktopState): DesktopWindow | undefined {
  return s.focusedWindowId === null ? undefined : getWindow(s, s.focusedWindowId);
}

/** Windows drawn on a workspace (minimised and hidden windows are not on screen). */
export function windowsOnWorkspace(s: DesktopState, workspace = s.workspace): readonly DesktopWindow[] {
  return s.windows.filter((w) => w.workspace === workspace && w.minimized !== true && w.hidden !== true && w.aside !== true);
}

function contains(r: Rect, p: Point): boolean {
  return p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;
}

/** Topmost window under the pointer on the current workspace. */
export function windowAt(s: DesktopState, p: Point): DesktopWindow | undefined {
  return windowsOnWorkspace(s)
    .filter((w) => contains(w.rect, p))
    .sort((a, b) => b.zIndex - a.zIndex)[0];
}

/** Visible content viewport height (window height minus title bar), in content pixels. */
export function viewportHeight(w: DesktopWindow): number {
  return Math.max(0, (w.rect.h - TITLE_BAR) / w.zoom);
}

/** Visible content viewport width, in content pixels. */
export function viewportWidth(w: DesktopWindow): number {
  return Math.max(0, w.rect.w / w.zoom);
}

export function maxScroll(w: DesktopWindow): Point {
  return {
    x: Math.max(0, w.contentWidth - viewportWidth(w)),
    y: Math.max(0, w.contentHeight - viewportHeight(w)),
  };
}

/** True when the whole item row is inside the window's viewport. A scroll alone proves nothing else. */
export function isItemVisible(s: DesktopState, windowId: string, itemId: string): boolean {
  const w = getWindow(s, windowId);
  const item = w?.items?.find((i) => i.id === itemId);
  if (w === undefined || item === undefined) return false;
  if (item.x !== undefined) return item.x >= w.scroll.x && item.x + COLUMN_WIDTH <= w.scroll.x + viewportWidth(w);
  return item.y >= w.scroll.y && item.y + ITEM_HEIGHT <= w.scroll.y + viewportHeight(w);
}

/** Item under a desktop point inside a window, if any and if visible. */
export function itemAt(s: DesktopState, w: DesktopWindow, p: Point): WindowItem | undefined {
  if (w.items === undefined) return undefined;
  const contentY = (p.y - w.rect.y - TITLE_BAR) / w.zoom + w.scroll.y;
  if (p.y < w.rect.y + TITLE_BAR) return undefined;
  const contentX = (p.x - w.rect.x) / w.zoom + w.scroll.x;
  const item = w.items.find((i) => (i.x !== undefined ? contentX >= i.x && contentX < i.x + COLUMN_WIDTH : contentY >= i.y && contentY < i.y + ITEM_HEIGHT));
  return item !== undefined && isItemVisible(s, w.id, item.id) ? item : undefined;
}

/** Desktop point at the vertical centre of an item row (for UI "point to item" helpers). */
export function pointForItem(s: DesktopState, windowId: string, itemId: string): Point | undefined {
  const w = getWindow(s, windowId);
  const item = w?.items?.find((i) => i.id === itemId);
  if (w === undefined || item === undefined) return undefined;
  if (item.x !== undefined) return { x: w.rect.x + (item.x - w.scroll.x + COLUMN_WIDTH / 2) * w.zoom, y: w.rect.y + TITLE_BAR + 40 };
  return { x: w.rect.x + w.rect.w / 2, y: w.rect.y + TITLE_BAR + (item.y - w.scroll.y + ITEM_HEIGHT / 2) * w.zoom };
}

/** Whether a window is partly covered by a higher window on the same workspace. */
export function isCovered(s: DesktopState, id: string): boolean {
  const w = getWindow(s, id);
  if (w === undefined) return false;
  return windowsOnWorkspace(s, w.workspace).some((o) => o.zIndex > w.zIndex && overlaps(o.rect, w.rect));
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/* ------------------------------------------------------------------ mutations (pure) */

export function updateWindow(s: DesktopState, id: string, patch: (w: DesktopWindow) => DesktopWindow): DesktopState {
  return { ...s, windows: s.windows.map((w) => (w.id === id ? patch(w) : w)) };
}

/** Raise and focus a window. */
export function focusWindow(s: DesktopState, id: string): DesktopState {
  const top = Math.max(0, ...s.windows.map((w) => w.zIndex));
  return { ...updateWindow(s, id, (w) => ({ ...w, zIndex: top + 1 })), focusedWindowId: id };
}

export function clampPoint(p: Point, max: Point): Point {
  return { x: Math.min(Math.max(0, p.x), max.x), y: Math.min(Math.max(0, p.y), max.y) };
}

export function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));
}

/** Scroll position that reveals an item (top aligned), clamped. */
export function scrollToReveal(w: DesktopWindow, itemId: string): Point | undefined {
  const item = w.items?.find((i) => i.id === itemId);
  if (item === undefined) return undefined;
  if (item.x !== undefined) return clampPoint({ x: item.x, y: w.scroll.y }, maxScroll(w));
  return clampPoint({ x: w.scroll.x, y: item.y }, maxScroll(w));
}
