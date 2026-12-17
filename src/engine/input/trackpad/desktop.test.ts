import { describe, expect, it } from 'vitest';
import { ITEM_HEIGHT, createDesktop, isCovered, isItemVisible, pointForItem, windowAt, type DesktopState, type DesktopEvent } from './desktop.ts';
import { DEFAULT_OPTIONS, GESTURES, applyGesture, gestureByIntent, overviewSwipe, type Gesture } from './gestures.ts';

const LINES = Array.from({ length: 40 }, (_, i) => `Line ${String(i + 1).padStart(2, '0')}`);

function three(): DesktopState {
  return createDesktop([
    { id: 'term', app: 'terminal', title: 'Terminal', rect: { x: 40, y: 60, w: 420, h: 300 } },
    { id: 'notes', app: 'notes', title: 'Notes', rect: { x: 520, y: 80, w: 400, h: 320 }, items: ['Milk', 'Bread'] },
    { id: 'doc', app: 'editor', title: 'Doc', rect: { x: 120, y: 40, w: 760, h: 400 }, items: LINES },
  ]);
}

function play(state: DesktopState, gestures: Gesture[], profile: 'macos' | 'windows11' | 'gnome' | 'kde', options = DEFAULT_OPTIONS[profile]) {
  const trace: DesktopEvent[] = [];
  for (const g of gestures) {
    const r = applyGesture(state, g, profile, options);
    state = r.state;
    trace.push(...r.events);
  }
  return { state, trace };
}

describe('desktop model', () => {
  it('the top window is focused and covers the others', () => {
    const s = three();
    expect(s.focusedWindowId).toBe('doc');
    expect(isCovered(s, 'term')).toBe(true);
    expect(isCovered(s, 'doc')).toBe(false);
    expect(windowAt(s, { x: 500, y: 200 })?.id).toBe('doc');
  });

  it('natural scrolling: fingers up reveal content further down; reversed does the opposite', () => {
    const s = three();
    const nat = applyGesture(s, { type: 'scroll', dx: 0, dy: -100, natural: true }, 'macos');
    expect(nat.state.windows.find((w) => w.id === 'doc')?.scroll.y).toBe(100);
    expect(nat.events[0]).toMatchObject({ type: 'scrolled', windowId: 'doc', from: { x: 0, y: 0 }, to: { x: 0, y: 100 } });
    const rev = applyGesture(s, { type: 'scroll', dx: 0, dy: -100, natural: false }, 'macos');
    expect(rev.state.windows.find((w) => w.id === 'doc')?.scroll.y).toBe(0); // clamped at the top
    const rev2 = applyGesture(s, { type: 'scroll', dx: 0, dy: 100, natural: false }, 'macos');
    expect(rev2.state.windows.find((w) => w.id === 'doc')?.scroll.y).toBe(100);
  });

  it('scroll is clamped and target visibility is a separate check', () => {
    const s = three();
    expect(isItemVisible(s, 'doc', 'line-27')).toBe(false);
    const r = applyGesture(s, { type: 'scroll', dx: 0, dy: -10_000, natural: true }, 'gnome');
    const doc = r.state.windows.find((w) => w.id === 'doc')!;
    expect(doc.scroll.y).toBe(40 * ITEM_HEIGHT - (400 - 28));
    expect(isItemVisible(r.state, 'doc', 'line-40')).toBe(true);
    expect(isItemVisible(r.state, 'doc', 'line-01')).toBe(false);
    const ev = r.events[0];
    expect(ev?.type === 'scrolled' && ev.targetVisible).toBeTruthy();
  });

  it('tap focuses the window under the pointer and selects a visible item; secondary tap opens a harmless menu', () => {
    const s = three();
    const p = pointForItem(s, 'doc', 'line-03')!;
    const r = play(s, [{ type: 'pointTo', ...p }, { type: 'tap' }, { type: 'secondaryTap', method: 'two-finger-tap' }], 'windows11');
    expect(r.state.selection).toEqual({ windowId: 'doc', itemId: 'line-03' });
    expect(r.trace).toContainEqual({ type: 'item-selected', windowId: 'doc', itemId: 'line-03' });
    expect(r.trace.at(-1)).toEqual({ type: 'context-menu', windowId: 'doc', itemId: 'line-03', items: ['rename', 'get-info'] });
    expect(applyGesture(r.state, { type: 'escape' }, 'windows11').events).toEqual([{ type: 'context-menu-closed' }]);
  });

  it('pointToItem refuses an item that is not visible; tap on an uncovered window focuses it', () => {
    const s = three();
    expect(applyGesture(s, { type: 'pointToItem', windowId: 'doc', itemId: 'line-30' }, 'macos').events[0]).toEqual({ type: 'unsupported', reason: 'item-not-visible' });
    const r = play(s, [{ type: 'pointTo', x: 900, y: 390 }, { type: 'tap' }], 'macos');
    expect(r.state.focusedWindowId).toBe('notes');
    expect(r.trace).toContainEqual({ type: 'window-focused', windowId: 'notes' });
  });

  it('pinch zooms the focused window within bounds', () => {
    const s = three();
    const r = applyGesture(s, { type: 'pinch', scale: 10 }, 'macos');
    expect(r.state.windows.find((w) => w.id === 'doc')?.zoom).toBe(4);
    expect(r.events[0]).toEqual({ type: 'zoomed', windowId: 'doc', from: 1, to: 4 });
    expect(applyGesture(s, { type: 'pinch', scale: 0.01 }, 'macos').state.windows.find((w) => w.id === 'doc')?.zoom).toBe(0.5);
  });

  it('drag moves an item into a files/notes window; cancel restores everything', () => {
    const s = three();
    const p = pointForItem(s, 'doc', 'line-02')!;
    const start = play(s, [{ type: 'pointTo', ...p }, { type: 'dragStart', itemId: 'line-02' }, { type: 'dragMove', x: 900, y: 390 }], 'gnome');
    expect(start.trace.at(-1)).toEqual({ type: 'drag-moved', itemId: 'line-02', over: 'notes' });
    const dropped = applyGesture(start.state, { type: 'dragEnd' }, 'gnome');
    expect(dropped.events).toEqual([{ type: 'drag-dropped', itemId: 'line-02', from: 'doc', to: 'notes' }]);
    expect(dropped.state.windows.find((w) => w.id === 'notes')?.items?.map((i) => i.id)).toEqual(['milk', 'bread', 'line-02']);
    expect(dropped.state.windows.find((w) => w.id === 'doc')?.items).toHaveLength(39);
    const cancelled = applyGesture(start.state, { type: 'dragCancel' }, 'gnome');
    expect(cancelled.events).toEqual([{ type: 'drag-cancelled', itemId: 'line-02' }]);
    expect(cancelled.state.windows).toEqual(s.windows);
    expect(cancelled.state.drag).toBeNull();
    // dropping onto a non-target (terminal) cancels
    const onTerm = play(start.state, [{ type: 'dragMove', x: 60, y: 350 }, { type: 'dragEnd' }], 'gnome');
    expect(onTerm.trace.at(-1)).toEqual({ type: 'drag-cancelled', itemId: 'line-02' });
    expect(onTerm.state.windows).toEqual(s.windows);
  });
});

describe('overview and workspaces per profile', () => {
  it.each([
    ['macos', 3, 'mission-control'],
    ['windows11', 3, 'task-view'],
    ['gnome', 3, 'activities'],
  ] as const)('%s: %d-finger swipe up opens %s and chooseWindow focuses the chosen window only', (profile, fingers, kind) => {
    const s = three();
    const r = play(s, [{ type: 'swipe', fingers, direction: 'up' }, { type: 'chooseWindow', id: 'notes' }], profile);
    expect(r.trace[0]).toEqual({ type: 'overview-opened', kind, windows: ['term', 'notes', 'doc'] });
    expect(r.trace).toContainEqual({ type: 'window-chosen', windowId: 'notes' });
    expect(r.state.focusedWindowId).toBe('notes');
    expect(r.state.overview).toBeNull();
    expect(r.state.windows.find((w) => w.id === 'term')).toBeDefined();
  });

  it('macOS: the finger count follows the missionControlFingers option', () => {
    const s = three();
    const four = applyGesture(s, { type: 'swipe', fingers: 4, direction: 'up' }, 'macos', { missionControlFingers: 3, naturalScrolling: true });
    expect(four.events[0]).toEqual({ type: 'unsupported', reason: 'overview-needs-3-fingers' });
    const four2 = applyGesture(s, { type: 'swipe', fingers: 4, direction: 'up' }, 'macos', { missionControlFingers: 4, naturalScrolling: true });
    expect(four2.events[0]?.type).toBe('overview-opened');
    expect(overviewSwipe('macos', { missionControlFingers: 4, naturalScrolling: true })).toEqual({ fingers: 4, direction: 'up' });
  });

  it('KDE: the swipe yields `unsupported`, not a fake overview; the keyboard route works', () => {
    const s = three();
    const r = applyGesture(s, { type: 'swipe', fingers: 3, direction: 'up' }, 'kde');
    expect(r.state).toBe(s);
    expect(r.events).toEqual([{ type: 'unsupported', reason: 'overview-gesture-unknown-on-kde' }]);
    expect(overviewSwipe('kde')).toBeUndefined();
    expect(gestureByIntent('kde', 'overview')?.status).toBe('unknown');
    const k = play(s, [{ type: 'keyboardOverview' }, { type: 'chooseWindow', id: 'notes' }], 'kde');
    expect(k.trace[0]).toMatchObject({ type: 'overview-opened', kind: 'present-windows' });
    expect(k.state.focusedWindowId).toBe('notes');
  });

  it('chooseWindow without an overview and a window outside the overview are refused', () => {
    const s = three();
    expect(applyGesture(s, { type: 'chooseWindow', id: 'notes' }, 'gnome').events).toEqual([{ type: 'unsupported', reason: 'overview-not-open' }]);
    const open = applyGesture(s, { type: 'swipe', fingers: 3, direction: 'up' }, 'gnome').state;
    expect(applyGesture(open, { type: 'chooseWindow', id: 'ghost' }, 'gnome').events).toEqual([{ type: 'unsupported', reason: 'window-not-in-overview' }]);
    expect(applyGesture(open, { type: 'escape' }, 'gnome').events).toEqual([{ type: 'overview-closed' }]);
  });

  it('workspace switching by swipe (profile finger count) and by action; the overview only lists the current workspace', () => {
    const s = createDesktop(
      [
        { id: 'term', app: 'terminal', title: 'T', rect: { x: 40, y: 60, w: 400, h: 300 } },
        { id: 'notes', app: 'notes', title: 'N', rect: { x: 500, y: 60, w: 400, h: 300 }, workspace: 1 },
      ],
      { workspaceCount: 2 },
    );
    expect(applyGesture(s, { type: 'swipe', fingers: 3, direction: 'up' }, 'gnome').events[0]).toMatchObject({ type: 'overview-opened', windows: ['term'] });
    const g = applyGesture(s, { type: 'swipe', fingers: 3, direction: 'left' }, 'gnome');
    expect(g.events[0]).toEqual({ type: 'workspace-changed', from: 0, to: 1 });
    expect(g.state.focusedWindowId).toBe('notes');
    expect(applyGesture(g.state, { type: 'swipe', fingers: 3, direction: 'left' }, 'gnome').events[0]).toEqual({ type: 'unsupported', reason: 'no-workspace-in-that-direction' });
    expect(applyGesture(s, { type: 'swipe', fingers: 3, direction: 'left' }, 'windows11').events[0]).toEqual({ type: 'unsupported', reason: 'workspace-needs-4-fingers' });
    expect(applyGesture(s, { type: 'swipe', fingers: 4, direction: 'left' }, 'windows11').events[0]?.type).toBe('workspace-changed');
    expect(applyGesture(s, { type: 'swipe', fingers: 3, direction: 'left' }, 'kde').events[0]).toEqual({ type: 'unsupported', reason: 'workspace-gesture-unknown-on-kde' });
    expect(applyGesture(s, { type: 'switchWorkspace', delta: 1 }, 'kde').events[0]).toEqual({ type: 'workspace-changed', from: 0, to: 1 });
  });

  it('gesture metadata: every record has sources and a verification label; unknown status only on KDE', () => {
    for (const g of GESTURES) {
      expect(g.sources.length).toBeGreaterThan(0);
      expect(g.verification).toBeDefined();
      if (g.status === 'unknown') expect(g.profile).toBe('kde');
    }
    expect(gestureByIntent('windows11', 'overview')?.keyboardEquivalent).toBe('Win + Tab');
    expect(gestureByIntent('gnome', 'overview')?.keyboardEquivalent).toBe('Super');
  });
});
