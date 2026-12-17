/**
 * Gesture semantics per desktop profile and `applyGesture`.
 *
 * What was verified against vendor pages during authoring (quoted in `sources`):
 *  - Windows 11 (support.microsoft.com touch-gestures-for-windows): two-finger tap/scroll/pinch,
 *    "Swipe with three fingers up on the touchpad" (default action: Task View — the page lists the
 *    gesture; the default action label is from the Settings UI, marked partial), four-finger swipes.
 *    "Some of these touchpad gestures only work with precision touchpads."
 *  - macOS (support.apple.com/102482): "Swipe up with four fingers" opens Mission Control, footnote
 *    "In some versions of macOS, this gesture uses three fingers instead of four". Two-finger tap =
 *    secondary click, two-finger scroll, two-finger pinch zoom, four (or three) fingers left/right
 *    between desktops. The finger count is a trackpad setting: this engine models it as
 *    `missionControlFingers` (default 3, which is the shipping "More Gestures" default on current
 *    macOS; Apple's page lists four first — both are accepted when configured).
 *  - GNOME (help.gnome.org touchscreen-gestures, titled "Use gestures on touchpads and touchscreens"):
 *    "Place three fingers on the touchpad or touchscreen and gesture upwards to open the Activities
 *    Overview"; three fingers left/right switch workspace.
 *  - KDE Plasma: docs.kde.org pages were unreachable; Plasma gestures depend on Wayland and version
 *    (Plasma 5.25+ ships touchpad gestures, Plasma 6 maps them to Overview). Status 'unknown' with the
 *    settings path. The gesture never produces a fake overview: the keyboard route is the alternative.
 */
import type { DesktopProfileId, SourceRef, StepResult } from '../../shared/types.ts';
import type { BindingMeta } from '../types.ts';
import {
  CONTEXT_MENU_ITEMS,
  clampPoint,
  clampZoom,
  focusWindow,
  focusedWindow,
  getWindow,
  isItemVisible,
  itemAt,
  maxScroll,
  pointForItem,
  updateWindow,
  windowAt,
  windowsOnWorkspace,
  type DesktopEvent,
  type DesktopState,
  type OverviewKind,
  type Point,
} from './desktop.ts';
import type { GestureShape, SwipeDirection } from './fingers.ts';

/* ------------------------------------------------------------------ profile options */

export interface DesktopProfileOptions {
  /** macOS Trackpad > More Gestures > Mission Control: "Swipe Up with Three/Four Fingers". */
  readonly missionControlFingers: 3 | 4;
  /** Default scroll direction of the host setting (used by the UI to pre-fill `natural`). */
  readonly naturalScrolling: boolean;
}

export const DEFAULT_OPTIONS: Readonly<Record<DesktopProfileId, DesktopProfileOptions>> = {
  macos: { missionControlFingers: 3, naturalScrolling: true },
  windows11: { missionControlFingers: 3, naturalScrolling: true },
  gnome: { missionControlFingers: 3, naturalScrolling: true },
  kde: { missionControlFingers: 3, naturalScrolling: false },
};

export const OVERVIEW_KIND: Readonly<Record<DesktopProfileId, OverviewKind>> = {
  macos: 'mission-control',
  windows11: 'task-view',
  gnome: 'activities',
  kde: 'present-windows',
};

/* ------------------------------------------------------------------ actions */

export type Gesture =
  | { readonly type: 'pointTo'; readonly x: number; readonly y: number }
  | { readonly type: 'pointToItem'; readonly windowId: string; readonly itemId: string }
  | { readonly type: 'tap' }
  | { readonly type: 'doubleTap' }
  | { readonly type: 'secondaryTap'; readonly method?: 'two-finger-tap' | 'button-zone' | 'mouse-right' | 'keyboard' }
  | { readonly type: 'scroll'; readonly dx: number; readonly dy: number; readonly natural: boolean }
  | { readonly type: 'pinch'; readonly scale: number }
  | { readonly type: 'swipe'; readonly fingers: 3 | 4; readonly direction: SwipeDirection }
  | { readonly type: 'keyboardOverview' }
  | { readonly type: 'chooseWindow'; readonly id: string }
  | { readonly type: 'dragStart'; readonly itemId: string }
  | { readonly type: 'dragMove'; readonly x: number; readonly y: number }
  | { readonly type: 'dragEnd' }
  | { readonly type: 'dragCancel' }
  | { readonly type: 'switchWorkspace'; readonly delta: number }
  | { readonly type: 'escape' };

/* ------------------------------------------------------------------ metadata table */

export type GestureIntent = 'overview' | 'secondary-click' | 'scroll' | 'zoom' | 'switch-workspace' | 'primary-click' | 'drag';

export interface GestureBinding extends BindingMeta {
  readonly gesture: GestureShape;
  readonly intent: GestureIntent;
  /** Keyboard equivalent for the same intent, as display text (e.g. 'Win + Tab'). */
  readonly keyboardEquivalent?: string;
  /** Whether the trackpad hardware/driver must support it (precision touchpad, Wayland…). */
  readonly requires?: string;
}

const MS_TOUCH: SourceRef = {
  title: 'Touch gestures for Windows (Microsoft Support)',
  url: 'https://support.microsoft.com/en-us/windows/hardware/input-devices/touch-gestures-for-windows',
  claim: 'Windows 11 touchpad table: two-finger tap, two-finger scroll, pinch, three- and four-finger swipes; "Some of these touchpad gestures only work with precision touchpads."',
  profiles: ['windows11'],
};
const MS_KB: SourceRef = {
  title: 'Keyboard shortcuts in Windows (Microsoft Support)',
  url: 'https://support.microsoft.com/en-us/accessibility/windows/keyboard-shortcuts-in-windows',
  claim: 'Windows+Tab: "Open Task view". Windows+Ctrl+Left/Right: switch between desktops.',
  profiles: ['windows11'],
};
const APPLE_GESTURES: SourceRef = {
  title: 'Use Multi-Touch gestures on your Mac (Apple Support)',
  url: 'https://support.apple.com/en-us/102482',
  claim: '"Swipe up with four fingers" opens Mission Control; "In some versions of macOS, this gesture uses three fingers instead of four". Two-finger tap, scroll, pinch and four-finger desktop swipes.',
  profiles: ['macos'],
};
const APPLE_KB: SourceRef = {
  title: 'Mac keyboard shortcuts (Apple Support)',
  url: 'https://support.apple.com/en-us/102650',
  claim: 'Control-Up Arrow (Mission Control) and Control-Left/Right Arrow (spaces) are listed as Mission Control shortcuts.',
  profiles: ['macos'],
};
const GNOME_GESTURES: SourceRef = {
  title: 'Use gestures on touchpads and touchscreens (GNOME Help)',
  url: 'https://help.gnome.org/users/gnome-help/stable/touchscreen-gestures.html',
  claim: '"Place three fingers on the touchpad or touchscreen and gesture upwards to open the Activities Overview"; three fingers left or right switch workspace.',
  profiles: ['gnome'],
};
const GNOME_KB: SourceRef = {
  title: 'Useful keyboard shortcuts (GNOME Help)',
  url: 'https://help.gnome.org/users/gnome-help/stable/shell-keyboard-shortcuts.html',
  claim: 'Super: "Switch between the Activities overview and desktop". Super+Page Up/Down: "Switch between workspaces".',
  profiles: ['gnome'],
};
const KDE_DOCS: SourceRef = {
  title: 'KDE documentation',
  url: 'https://docs.kde.org/',
  claim: 'Entry point for the Plasma touchpad and KWin handbooks. Specific pages were unreachable during authoring; defaults unverified.',
  profiles: ['kde'],
};

type GPartial = Omit<GestureBinding, 'id' | 'profile' | 'focusRequired' | 'app' | 'status'> & {
  readonly id: string;
  readonly focusRequired?: string;
  readonly app?: BindingMeta['app'];
  readonly status?: BindingMeta['status'];
};

function g(profile: DesktopProfileId, p: GPartial): GestureBinding {
  return {
    ...p,
    id: `${profile}.${p.id}`,
    profile,
    focusRequired: p.focusRequired ?? 'Pointer over the trackpad; any window',
    app: p.app ?? 'system',
    status: p.status ?? 'default',
  };
}

const TWO_FINGER_CONFUSION =
  'Two fingers do three different things depending on movement: a tap is a secondary click, a slide is a scroll, moving the fingers toward or apart is a zoom (app support varies).';

export const GESTURES: readonly GestureBinding[] = [
  // ---- macOS
  g('macos', { id: 'overview.swipe-up', gesture: { kind: 'swipe', fingers: 3, direction: 'up' }, intent: 'overview', outcome: 'Open Mission Control: every window of the current desktop fans out. Nothing is selected until you click a window.', rationale: 'Apple documents "Swipe up with four fingers" with the note that some versions use three; the finger count follows the "Mission Control" setting under More Gestures.', verification: 'partial-simulation', settingsPath: 'System Settings > Trackpad > More Gestures > Mission Control', alternative: 'Control + ↑ (keyboard), or the Mission Control key (F3)', keyboardEquivalent: 'Control + ↑', confusion: 'Swiping up never chooses a window; it only shows them. With three-finger drag enabled, Mission Control moves to four fingers.', sources: [APPLE_GESTURES, APPLE_KB] }),
  g('macos', { id: 'overview.swipe-up-4', gesture: { kind: 'swipe', fingers: 4, direction: 'up' }, intent: 'overview', outcome: 'Open Mission Control (four-finger variant, when the setting says four fingers).', status: 'optional', verification: 'simulated-verified', settingsPath: 'System Settings > Trackpad > More Gestures > Mission Control', alternative: 'Control + ↑', keyboardEquivalent: 'Control + ↑', sources: [APPLE_GESTURES] }),
  g('macos', { id: 'secondary.two-finger-tap', gesture: { kind: 'tap', fingers: 2 }, intent: 'secondary-click', outcome: 'Secondary click: open the context menu for the item under the pointer.', verification: 'simulated-verified', settingsPath: 'System Settings > Trackpad > Point & Click > Secondary click', alternative: 'Control + click, or a right mouse button', confusion: TWO_FINGER_CONFUSION, sources: [APPLE_GESTURES] }),
  g('macos', { id: 'scroll.two-finger', gesture: { kind: 'scroll', fingers: 2, direction: 'up' }, intent: 'scroll', outcome: 'Scroll the content under the pointer. With Natural scrolling on (default) the content follows your fingers.', verification: 'simulated-verified', settingsPath: 'System Settings > Trackpad > Scroll & Zoom > Natural scrolling', alternative: 'Arrow keys / Page Down in the focused window', confusion: 'Natural off: content moves against the fingers (like a wheel).', sources: [APPLE_GESTURES] }),
  g('macos', { id: 'zoom.pinch', gesture: { kind: 'pinch', fingers: 2 }, intent: 'zoom', outcome: 'Zoom in or out in apps that support it (Preview, Safari, Maps). Not every app zooms.', verification: 'simulated-verified', settingsPath: 'System Settings > Trackpad > Scroll & Zoom > Zoom in or out', alternative: 'Command + Plus / Command + Minus in most apps', confusion: 'System-wide magnification is a separate Accessibility feature (Control + scroll).', sources: [APPLE_GESTURES] }),
  g('macos', { id: 'workspace.swipe', gesture: { kind: 'swipe', fingers: 3, direction: 'left' }, intent: 'switch-workspace', outcome: 'Move to the next or previous desktop (space). Same finger count as Mission Control.', verification: 'partial-simulation', settingsPath: 'System Settings > Trackpad > More Gestures > Swipe between full-screen applications', alternative: 'Control + ← / Control + →', keyboardEquivalent: 'Control + ← / →', sources: [APPLE_GESTURES, APPLE_KB] }),
  // ---- Windows 11
  g('windows11', { id: 'overview.swipe-up', gesture: { kind: 'swipe', fingers: 3, direction: 'up' }, intent: 'overview', outcome: 'Open Task View: every open window of the current desktop is shown. Nothing is selected until you click one.', rationale: 'Default three-finger "Swipes" setting is "Switch apps and show desktop".', verification: 'partial-simulation', settingsPath: 'Settings > Bluetooth & devices > Touchpad > Three-finger gestures', alternative: 'Win + Tab', keyboardEquivalent: 'Win + Tab', requires: 'Precision touchpad', confusion: 'Non-precision touchpads may not support three-finger gestures; use Win + Tab.', sources: [MS_TOUCH, MS_KB] }),
  g('windows11', { id: 'secondary.two-finger-tap', gesture: { kind: 'tap', fingers: 2 }, intent: 'secondary-click', outcome: 'Show more commands (right-click): "Tap the touchpad with two fingers or press down in the lower-right corner."', verification: 'simulated-verified', settingsPath: 'Settings > Bluetooth & devices > Touchpad > Taps', alternative: 'Lower-right corner press, right mouse button, or Shift + F10 / Menu key', confusion: TWO_FINGER_CONFUSION, sources: [MS_TOUCH] }),
  g('windows11', { id: 'scroll.two-finger', gesture: { kind: 'scroll', fingers: 2, direction: 'up' }, intent: 'scroll', outcome: 'Scroll: "Place two fingers on the touchpad and slide horizontally or vertically."', verification: 'simulated-verified', settingsPath: 'Settings > Bluetooth & devices > Touchpad > Scroll & zoom > Scrolling direction', alternative: 'Arrow keys / Page Down', confusion: 'Scrolling direction can be "Down motion scrolls up" (natural) or "Down motion scrolls down".', sources: [MS_TOUCH] }),
  g('windows11', { id: 'zoom.pinch', gesture: { kind: 'pinch', fingers: 2 }, intent: 'zoom', outcome: 'Zoom in or out: "Place two fingers on the touchpad and pinch in or stretch out." App support varies.', verification: 'simulated-verified', settingsPath: 'Settings > Bluetooth & devices > Touchpad > Scroll & zoom > Pinch to zoom', alternative: 'Ctrl + Plus / Ctrl + Minus', confusion: 'Magnifier (Win + Plus) is system magnification, not app zoom.', sources: [MS_TOUCH] }),
  g('windows11', { id: 'workspace.swipe-4', gesture: { kind: 'swipe', fingers: 4, direction: 'left' }, intent: 'switch-workspace', outcome: 'Switch virtual desktops (default four-finger "Swipes" setting).', verification: 'partial-simulation', settingsPath: 'Settings > Bluetooth & devices > Touchpad > Four-finger gestures', alternative: 'Win + Ctrl + ← / →', keyboardEquivalent: 'Win + Ctrl + ← / →', requires: 'Precision touchpad', confusion: 'Which direction goes to which desktop is not stated on the Microsoft page; the simulator uses "swipe left → next desktop".', sources: [MS_TOUCH, MS_KB] }),
  // ---- GNOME
  g('gnome', { id: 'overview.swipe-up', gesture: { kind: 'swipe', fingers: 3, direction: 'up' }, intent: 'overview', outcome: 'Open the Activities overview: windows of the current workspace are shown. Nothing is selected until you click one.', verification: 'simulated-verified', settingsPath: 'Not configurable in GNOME Settings (fixed in GNOME Shell 40+); requires a Wayland or X11 session with libinput', alternative: 'Super key', keyboardEquivalent: 'Super', confusion: 'A second upward swipe opens the Applications view instead.', sources: [GNOME_GESTURES, GNOME_KB] }),
  g('gnome', { id: 'secondary.two-finger-tap', gesture: { kind: 'tap', fingers: 2 }, intent: 'secondary-click', outcome: 'Secondary click (two-finger tap, the libinput default).', verification: 'unverified', settingsPath: 'Settings > Mouse & Touchpad > Touchpad > Secondary Click', alternative: 'Right mouse button, Menu key or Shift + F10', confusion: TWO_FINGER_CONFUSION, sources: [GNOME_GESTURES] }),
  g('gnome', { id: 'scroll.two-finger', gesture: { kind: 'scroll', fingers: 2, direction: 'up' }, intent: 'scroll', outcome: 'Two-finger scroll. GNOME defaults to natural scrolling on touchpads.', verification: 'unverified', settingsPath: 'Settings > Mouse & Touchpad > Touchpad > Natural Scrolling', alternative: 'Arrow keys / Page Down', sources: [GNOME_GESTURES] }),
  g('gnome', { id: 'zoom.pinch', gesture: { kind: 'pinch', fingers: 2 }, intent: 'zoom', outcome: '"Two-finger pinch or stretch" zooms in apps that support it (Maps, Photos).', verification: 'simulated-verified', alternative: 'Ctrl + Plus / Ctrl + Minus', confusion: 'Many GTK apps do not implement pinch zoom.', sources: [GNOME_GESTURES] }),
  g('gnome', { id: 'workspace.swipe', gesture: { kind: 'swipe', fingers: 3, direction: 'left' }, intent: 'switch-workspace', outcome: 'Switch workspace: "Place three fingers on the touchpad or touchscreen and gesture left or right."', verification: 'simulated-verified', alternative: 'Super + Page Up / Page Down', keyboardEquivalent: 'Super + Page Up / Page Down', sources: [GNOME_GESTURES, GNOME_KB] }),
  // ---- KDE
  g('kde', { id: 'overview.swipe-up', gesture: { kind: 'swipe', fingers: 3, direction: 'up' }, intent: 'overview', outcome: 'No universal default. Plasma touchpad gestures exist on Wayland (Plasma 5.25+) and are mapped per effect; verify your Plasma version and session.', status: 'unknown', verification: 'unverified', settingsPath: 'System Settings > Window Management > Desktop Effects (Overview / Present Windows) and System Settings > Input Devices > Touchpad', alternative: 'Ctrl + F9 (Present Windows, Plasma 5) or Meta + W (Overview, Plasma 6) — both unverified', keyboardEquivalent: 'Ctrl + F9', confusion: 'An X11 session has no system touchpad gestures. Do not assume the gesture exists.', sources: [KDE_DOCS] }),
  g('kde', { id: 'secondary.two-finger-tap', gesture: { kind: 'tap', fingers: 2 }, intent: 'secondary-click', outcome: 'Secondary click with a two-finger tap (libinput default; depends on the Touchpad settings).', verification: 'unverified', settingsPath: 'System Settings > Input Devices > Touchpad > Taps', alternative: 'Right mouse button, Menu key', confusion: TWO_FINGER_CONFUSION, sources: [KDE_DOCS] }),
  g('kde', { id: 'scroll.two-finger', gesture: { kind: 'scroll', fingers: 2, direction: 'up' }, intent: 'scroll', outcome: 'Two-finger scroll. Invert scroll direction is a Touchpad setting (off by default).', verification: 'unverified', settingsPath: 'System Settings > Input Devices > Touchpad > Scrolling > Invert scroll direction', alternative: 'Arrow keys / Page Down', sources: [KDE_DOCS] }),
  g('kde', { id: 'zoom.pinch', gesture: { kind: 'pinch', fingers: 2 }, intent: 'zoom', outcome: 'Pinch zoom in apps that support it (Okular, Gwenview).', verification: 'unverified', alternative: 'Ctrl + Plus / Ctrl + Minus', sources: [KDE_DOCS] }),
  g('kde', { id: 'workspace.swipe', gesture: { kind: 'swipe', fingers: 3, direction: 'left' }, intent: 'switch-workspace', outcome: 'No universal default; configurable per Plasma version.', status: 'unknown', verification: 'unverified', settingsPath: 'System Settings > Window Management > Virtual Desktops', alternative: 'Ctrl + F1…F4 or Meta + Ctrl + ← / → (unverified)', keyboardEquivalent: 'Meta + Ctrl + ← / →', sources: [KDE_DOCS] }),
];

export function gesturesFor(profile: DesktopProfileId): readonly GestureBinding[] {
  return GESTURES.filter((x) => x.profile === profile);
}

export function gestureByIntent(profile: DesktopProfileId, intent: GestureIntent): GestureBinding | undefined {
  return GESTURES.find((x) => x.profile === profile && x.intent === intent && x.status !== 'optional');
}

/** The overview-opening swipe for a profile given its options, or undefined when none is a known default. */
export function overviewSwipe(profile: DesktopProfileId, options: DesktopProfileOptions = DEFAULT_OPTIONS[profile]): { fingers: 3 | 4; direction: 'up' } | undefined {
  const b = gestureByIntent(profile, 'overview');
  if (b === undefined || b.status === 'unknown' || b.status === 'unsupported') return undefined;
  return { fingers: profile === 'macos' ? options.missionControlFingers : 3, direction: 'up' };
}

/* ------------------------------------------------------------------ applyGesture */

function unsupported(state: DesktopState, reason: string): StepResult<DesktopState, DesktopEvent> {
  return { state, events: [{ type: 'unsupported', reason }] };
}

function openOverview(state: DesktopState, kind: OverviewKind): StepResult<DesktopState, DesktopEvent> {
  const windows = windowsOnWorkspace(state).map((w) => w.id);
  const next: DesktopState = { ...state, overview: { kind, windows }, contextMenu: null, drag: null };
  return { state: next, events: [{ type: 'overview-opened', kind, windows }] };
}

function changeWorkspace(state: DesktopState, delta: number): StepResult<DesktopState, DesktopEvent> {
  const to = state.workspace + delta;
  if (to < 0 || to >= state.workspaceCount) return unsupported(state, 'no-workspace-in-that-direction');
  const top = [...windowsOnWorkspace(state, to)].sort((a, b) => b.zIndex - a.zIndex)[0];
  const next: DesktopState = { ...state, workspace: to, overview: null, contextMenu: null, focusedWindowId: top?.id ?? null };
  const events: DesktopEvent[] = [{ type: 'workspace-changed', from: state.workspace, to }];
  if (top !== undefined) events.push({ type: 'window-focused', windowId: top.id });
  return { state: next, events };
}

function doTap(state: DesktopState): StepResult<DesktopState, DesktopEvent> {
  if (state.overview !== null) {
    const w = windowAt(state, state.pointer);
    return w !== undefined ? chooseWindow(state, w.id) : { state: { ...state, overview: null }, events: [{ type: 'overview-closed' }] };
  }
  const events: DesktopEvent[] = [];
  let next: DesktopState = state;
  if (state.contextMenu !== null) {
    next = { ...next, contextMenu: null };
    events.push({ type: 'context-menu-closed' });
  }
  const w = windowAt(next, next.pointer);
  if (w === undefined) return { state: { ...next, selection: null }, events };
  if (next.focusedWindowId !== w.id) {
    next = focusWindow(next, w.id);
    events.push({ type: 'window-focused', windowId: w.id });
  }
  const item = itemAt(next, w, next.pointer);
  if (item !== undefined) {
    next = { ...next, selection: { windowId: w.id, itemId: item.id } };
    events.push({ type: 'item-selected', windowId: w.id, itemId: item.id });
  }
  return { state: next, events };
}

function chooseWindow(state: DesktopState, id: string): StepResult<DesktopState, DesktopEvent> {
  if (state.overview === null) return unsupported(state, 'overview-not-open');
  if (!state.overview.windows.includes(id)) return unsupported(state, 'window-not-in-overview');
  const next: DesktopState = { ...focusWindow(state, id), overview: null };
  return {
    state: next,
    events: [
      { type: 'window-chosen', windowId: id },
      { type: 'overview-closed' },
      { type: 'window-focused', windowId: id },
    ],
  };
}

/**
 * Apply a gesture or desktop action. Profile-specific gestures (swipes, keyboard overview) resolve
 * through `GESTURES`; an unknown/unsupported gesture yields an `unsupported` event and leaves the
 * state unchanged. A gesture never selects a specific window: `chooseWindow` or a tap does.
 */
export function applyGesture(
  state: DesktopState,
  gesture: Gesture,
  profile: DesktopProfileId,
  options: DesktopProfileOptions = DEFAULT_OPTIONS[profile],
): StepResult<DesktopState, DesktopEvent> {
  switch (gesture.type) {
    case 'pointTo': {
      const to: Point = { x: clamp(gesture.x, 0, state.stage.w), y: clamp(gesture.y, 0, state.stage.h) };
      return { state: { ...state, pointer: to }, events: [{ type: 'pointer-moved', to }] };
    }
    case 'pointToItem': {
      const p = pointForItem(state, gesture.windowId, gesture.itemId);
      if (p === undefined) return unsupported(state, 'no-such-item');
      if (!isItemVisible(state, gesture.windowId, gesture.itemId)) return unsupported(state, 'item-not-visible');
      return { state: { ...state, pointer: p }, events: [{ type: 'pointer-moved', to: p }] };
    }
    case 'tap':
      return doTap(state);
    case 'doubleTap': {
      const first = doTap(state);
      const w = windowAt(first.state, first.state.pointer);
      const item = w !== undefined ? itemAt(first.state, w, first.state.pointer) : undefined;
      if (w === undefined || item === undefined) return first;
      return { state: first.state, events: [...first.events, { type: 'item-opened', windowId: w.id, itemId: item.id }] };
    }
    case 'secondaryTap': {
      if (state.overview !== null) return unsupported(state, 'overview-open');
      const w = windowAt(state, state.pointer);
      if (w === undefined) return unsupported(state, 'nothing-under-pointer');
      let next = state;
      const events: DesktopEvent[] = [];
      if (state.focusedWindowId !== w.id) {
        next = focusWindow(next, w.id);
        events.push({ type: 'window-focused', windowId: w.id });
      }
      const item = itemAt(next, w, next.pointer);
      if (item === undefined) return { state: next, events: [...events, { type: 'unsupported', reason: 'no-item-under-pointer' }] };
      if (next.selection?.itemId !== item.id || next.selection.windowId !== w.id) {
        next = { ...next, selection: { windowId: w.id, itemId: item.id } };
        events.push({ type: 'item-selected', windowId: w.id, itemId: item.id });
      }
      const menu = { windowId: w.id, itemId: item.id, items: CONTEXT_MENU_ITEMS };
      return { state: { ...next, contextMenu: menu }, events: [...events, { type: 'context-menu', ...menu }] };
    }
    case 'scroll': {
      const w = windowAt(state, state.pointer) ?? focusedWindow(state);
      if (w === undefined) return unsupported(state, 'nothing-to-scroll');
      // natural: content follows the fingers → fingers moving down (dy > 0) reveal earlier content (scroll decreases).
      const sign = gesture.natural ? -1 : 1;
      const to = clampPoint({ x: w.scroll.x + sign * gesture.dx, y: w.scroll.y + sign * gesture.dy }, maxScroll(w));
      if (to.x === w.scroll.x && to.y === w.scroll.y) return { state, events: [{ type: 'scrolled', windowId: w.id, from: w.scroll, to }] };
      const next = updateWindow(state, w.id, (ww) => ({ ...ww, scroll: to }));
      const visible = next.windows.find((ww) => ww.id === w.id)?.items?.find((i) => isItemVisible(next, w.id, i.id));
      const ev: DesktopEvent = visible !== undefined
        ? { type: 'scrolled', windowId: w.id, from: w.scroll, to, targetVisible: visible.id }
        : { type: 'scrolled', windowId: w.id, from: w.scroll, to };
      return { state: next, events: [ev] };
    }
    case 'pinch': {
      const w = windowAt(state, state.pointer) ?? focusedWindow(state);
      if (w === undefined) return unsupported(state, 'nothing-to-zoom');
      const to = clampZoom(w.zoom * gesture.scale);
      const next = updateWindow(state, w.id, (ww) => ({ ...ww, zoom: to, scroll: clampPoint(ww.scroll, maxScroll({ ...ww, zoom: to })) }));
      return { state: next, events: [{ type: 'zoomed', windowId: w.id, from: w.zoom, to }] };
    }
    case 'swipe': {
      if (gesture.direction === 'up') {
        const b = gestureByIntent(profile, 'overview');
        if (b === undefined || b.status === 'unknown' || b.status === 'unsupported') return unsupported(state, `overview-gesture-${b?.status ?? 'unknown'}-on-${profile}`);
        const expected = overviewSwipe(profile, options);
        if (expected === undefined || expected.fingers !== gesture.fingers) return unsupported(state, `overview-needs-${expected?.fingers ?? 3}-fingers`);
        if (state.overview !== null) return { state: { ...state, overview: null }, events: [{ type: 'overview-closed' }] };
        return openOverview(state, OVERVIEW_KIND[profile]);
      }
      if (gesture.direction === 'down') {
        if (state.overview !== null) return { state: { ...state, overview: null }, events: [{ type: 'overview-closed' }] };
        return unsupported(state, 'swipe-down-not-modelled');
      }
      const ws = gestureByIntent(profile, 'switch-workspace');
      if (ws === undefined || ws.status === 'unknown' || ws.status === 'unsupported') return unsupported(state, `workspace-gesture-${ws?.status ?? 'unknown'}-on-${profile}`);
      const needed = profile === 'windows11' ? 4 : profile === 'macos' ? options.missionControlFingers : 3;
      if (gesture.fingers !== needed) return unsupported(state, `workspace-needs-${needed}-fingers`);
      return changeWorkspace(state, gesture.direction === 'left' ? 1 : -1);
    }
    case 'keyboardOverview': {
      if (state.overview !== null) return { state: { ...state, overview: null }, events: [{ type: 'overview-closed' }] };
      return openOverview(state, OVERVIEW_KIND[profile]);
    }
    case 'chooseWindow':
      return chooseWindow(state, gesture.id);
    case 'switchWorkspace':
      return changeWorkspace(state, gesture.delta);
    case 'escape': {
      if (state.drag !== null) return { state: { ...state, drag: null }, events: [{ type: 'drag-cancelled', itemId: state.drag.itemId }] };
      if (state.overview !== null) return { state: { ...state, overview: null }, events: [{ type: 'overview-closed' }] };
      if (state.contextMenu !== null) return { state: { ...state, contextMenu: null }, events: [{ type: 'context-menu-closed' }] };
      return { state, events: [] };
    }
    case 'dragStart': {
      if (state.drag !== null) return unsupported(state, 'drag-in-progress');
      const w = windowAt(state, state.pointer);
      const item = w !== undefined ? itemAt(state, w, state.pointer) : undefined;
      if (w === undefined || item === undefined || item.id !== gesture.itemId) return unsupported(state, 'item-not-under-pointer');
      const next: DesktopState = { ...state, drag: { itemId: item.id, from: w.id, over: w.id }, selection: { windowId: w.id, itemId: item.id }, contextMenu: null };
      return { state: next, events: [{ type: 'drag-started', itemId: item.id, from: w.id }] };
    }
    case 'dragMove': {
      if (state.drag === null) return unsupported(state, 'no-drag');
      const to: Point = { x: clamp(gesture.x, 0, state.stage.w), y: clamp(gesture.y, 0, state.stage.h) };
      const over = windowAt(state, to)?.id ?? null;
      const next: DesktopState = { ...state, pointer: to, drag: { ...state.drag, over } };
      return { state: next, events: [{ type: 'pointer-moved', to }, { type: 'drag-moved', itemId: state.drag.itemId, over }] };
    }
    case 'dragEnd': {
      const d = state.drag;
      if (d === null) return unsupported(state, 'no-drag');
      const target = d.over !== null ? getWindow(state, d.over) : undefined;
      if (target === undefined || target.id === d.from || (target.app !== 'files' && target.app !== 'notes')) {
        return { state: { ...state, drag: null }, events: [{ type: 'drag-cancelled', itemId: d.itemId }] };
      }
      const source = getWindow(state, d.from);
      const item = source?.items?.find((i) => i.id === d.itemId);
      if (source === undefined || item === undefined) return { state: { ...state, drag: null }, events: [{ type: 'drag-cancelled', itemId: d.itemId }] };
      let next = updateWindow(state, source.id, (w) => ({ ...w, items: (w.items ?? []).filter((i) => i.id !== item.id).map((i, k) => ({ ...i, y: k * 24 })) }));
      next = updateWindow(next, target.id, (w) => {
        const items = [...(w.items ?? []), { ...item, y: (w.items?.length ?? 0) * 24 }];
        return { ...w, items, contentHeight: Math.max(w.contentHeight, items.length * 24) };
      });
      next = { ...next, drag: null, selection: { windowId: target.id, itemId: item.id } };
      return { state: next, events: [{ type: 'drag-dropped', itemId: item.id, from: source.id, to: target.id }] };
    }
    case 'dragCancel': {
      if (state.drag === null) return unsupported(state, 'no-drag');
      return { state: { ...state, drag: null }, events: [{ type: 'drag-cancelled', itemId: state.drag.itemId }] };
    }
  }
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}
