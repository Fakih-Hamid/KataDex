/**
 * Pointer input of the simulated computer: taps, presses and mouse buttons, two-finger scrolling
 * (natural or reversed per the world's setting), momentum, pinch, smart zoom, rotation, multi-finger
 * swipes per profile, press-and-drag (files, window title bars, text, screenshot regions), three-finger
 * drag, look up, and pad travel scaled by the tracking speed.
 */
import type { DesktopProfileId } from '../../shared/types.ts';
import { wordLeft, wordRight, wordModelFor } from '../keyboard/editor.ts';
import { clampPoint, clampZoom, getWindow, itemAt, maxScroll, slug, TITLE_BAR, windowAt, type DesktopEvent, type DesktopState, type DesktopWindow } from '../trackpad/desktop.ts';
import { applyGesture } from '../trackpad/gestures.ts';
import { filesFromPointer, fx, none, openLink, type R } from './apps.ts';
import { allOrder, contentOf, refreshWindow, setContent, visibleEntries } from './create.ts';
import { stepKey } from './keys.ts';
import { activate, captureShot, runCommand } from './system.ts';
import type { Aim, FilesContent, World, WorldEvent, WorldGesture } from './types.ts';

const g = (token: string): WorldEvent => ({ type: 'gesture', token });

function merge(w: World, s: DesktopState): World {
  return { ...w, ...s };
}

function targetWindow(w: World): DesktopWindow | undefined {
  if (w.aim !== null) return getWindow(w, w.aim.windowId);
  return windowAt(w, w.pointer) ?? (w.focusedWindowId !== null ? getWindow(w, w.focusedWindowId) : undefined);
}

function closeTransient(w: World): { w: World; closed: boolean } {
  const s = w.sys;
  if (s.menu === null && s.launcher === null && s.notifications === null && s.lookup === null && s.emoji === null && w.contextMenu === null) return { w, closed: false };
  return { w: { ...w, sys: { ...s, menu: null, launcher: null, notifications: null, lookup: null, emoji: null }, contextMenu: null }, closed: true };
}

/** Keep a files window's selected entry in step with the desktop selection. */
function syncFilesSelection(w: World): World {
  const sel = w.selection;
  if (sel === null) return w;
  const c = contentOf(w, sel.windowId, 'files');
  if (c === undefined) return w;
  const e = visibleEntries(c).find((x) => slug(x.name) === sel.itemId);
  return e === undefined || c.selected === e.name ? w : setContent(w, sel.windowId, { ...c, selected: e.name });
}

function wordAt(text: string, index: number, profile: DesktopProfileId): { start: number; end: number } {
  const model = wordModelFor(profile);
  const end = wordRight(text, index, model);
  const start = wordLeft(text, end, model);
  return { start, end: start === end ? index : end };
}

function primaryModifier(profile: DesktopProfileId): 'meta' | 'ctrl' {
  return profile === 'macos' ? 'meta' : 'ctrl';
}

/* ------------------------------------------------------------------ clicks */

function click(w0: World, via: 'tap' | 'press' | 'mouse', mods: readonly string[], profile: DesktopProfileId): R {
  const token = `click.${via}${mods.length > 0 ? `+${[...mods].sort().join('+')}` : ''}`;
  if (via === 'tap' && !w0.settings.tapToClick) return { w: w0, ev: [g(token), fx('tap.ignored', { detail: 'tap-to-click-off' })] };
  const t = closeTransient(w0);
  if (t.closed) return { w: t.w, ev: [g(token), fx('overlay.closed')] };
  const w = t.w;
  if (w.sys.shot !== null && w.sys.shot.mode === 'window') {
    const r = captureShot(w, profile);
    return { w: r.w, ev: [g(token), ...r.ev] };
  }
  const aim = w.aim;
  if (aim !== null && w.overview === null) {
    const act = activate(w, aim.windowId);
    let next = act.w;
    const ev: WorldEvent[] = [g(token), ...(w.focusedWindowId !== aim.windowId ? act.ev : [])];
    if (aim.kind === 'link' && aim.label !== undefined) {
      const background = mods.includes(primaryModifier(profile));
      const r = openLink(next, aim.windowId, aim.label, background, profile);
      return { w: { ...r.w, aim: null }, ev: [...ev, ...r.ev] };
    }
    if ((aim.kind === 'text' || aim.kind === 'word') && aim.index !== undefined) {
      const c = contentOf(next, aim.windowId, 'editor');
      if (c !== undefined) {
        next = setContent(next, aim.windowId, { ...c, doc: { ...c.doc, anchor: aim.index, focus: aim.index, burst: false }, find: c.find !== null ? { ...c.find, focus: 'doc' } : null });
        ev.push(fx('caret.placed', { windowId: aim.windowId, detail: String(aim.index) }), { type: 'caret-moved', from: c.doc.focus, to: aim.index, unit: 'char' });
      }
      return { w: next, ev };
    }
    if (aim.kind === 'item' && aim.label !== undefined) {
      const r = filesFromPointer(next, aim.windowId, slug(aim.label), false, profile);
      return { w: r.w, ev: [...ev, fx('file.selected', { windowId: aim.windowId, detail: aim.label }), { type: 'item-selected', windowId: aim.windowId, itemId: slug(aim.label) }] };
    }
    return { w: next, ev };
  }
  const r = applyGesture(w, { type: 'tap' }, profile);
  let next = syncFilesSelection(merge(w, r.state));
  const chosen = r.events.find((e) => e.type === 'window-chosen');
  if (chosen !== undefined && chosen.type === 'window-chosen') next = activate(next, chosen.windowId).w;
  return { w: next, ev: [g(token), ...r.events] };
}

function doubleClick(w: World, via: 'tap' | 'press' | 'mouse', profile: DesktopProfileId): R {
  const token = `double.${via}`;
  if (via === 'tap' && !w.settings.tapToClick) return { w, ev: [g(token), fx('tap.ignored', { detail: 'tap-to-click-off' })] };
  const aim = w.aim;
  if (aim !== null) {
    if ((aim.kind === 'text' || aim.kind === 'word') && aim.index !== undefined) {
      const c = contentOf(w, aim.windowId, 'editor');
      if (c === undefined) return { w, ev: [g(token)] };
      const { start, end } = wordAt(c.doc.text, aim.index, profile);
      const next = setContent(activate(w, aim.windowId).w, aim.windowId, { ...c, doc: { ...c.doc, anchor: start, focus: end, burst: false } });
      return { w: next, ev: [g(token), fx('word.selected', { windowId: aim.windowId, detail: c.doc.text.slice(start, end) }), { type: 'selection-changed', anchor: start, focus: end, selected: c.doc.text.slice(start, end) }] };
    }
    if (aim.kind === 'item' && aim.label !== undefined) {
      const r = filesFromPointer(activate(w, aim.windowId).w, aim.windowId, slug(aim.label), true, profile);
      return { w: r.w, ev: [g(token), { type: 'item-opened', windowId: aim.windowId, itemId: slug(aim.label) }, ...r.ev] };
    }
    return click(w, via, [], profile);
  }
  const r = applyGesture(w, { type: 'doubleTap' }, profile);
  let next = syncFilesSelection(merge(w, r.state));
  const ev: WorldEvent[] = [g(token), ...r.events];
  const opened = r.events.find((e) => e.type === 'item-opened');
  if (opened !== undefined && opened.type === 'item-opened') {
    const f = filesFromPointer(next, opened.windowId, opened.itemId, true, profile);
    next = f.w;
    ev.push(...f.ev);
  }
  return { w: next, ev };
}

function secondary(w: World, via: 'two-finger-tap' | 'corner-press' | 'mouse-right' | 'control-click' | 'keyboard', profile: DesktopProfileId): R {
  const token = `secondary.${via}`;
  if (via === 'control-click' && profile !== 'macos') {
    const r = click(w, 'press', ['ctrl'], profile);
    return { w: r.w, ev: [g(token), fx('control-click-is-a-click', { detail: profile }), ...r.ev.slice(1)] };
  }
  if (via === 'corner-press' && profile === 'macos') {
    const r = click(w, 'press', [], profile);
    return { w: r.w, ev: [g(token), fx('corner-press-is-a-click-on-mac'), ...r.ev.slice(1)] };
  }
  if (w.aim !== null) {
    const act = activate(w, w.aim.windowId);
    const r = runCommand(act.w, 'context-menu', undefined, profile);
    return { w: r?.w ?? act.w, ev: [g(token), ...(r?.ev ?? [])] };
  }
  const r = applyGesture(w, { type: 'secondaryTap', method: 'two-finger-tap' }, profile);
  const next = syncFilesSelection(merge(w, r.state));
  const opened = r.events.some((e) => e.type === 'context-menu');
  return { w: next, ev: [g(token), ...r.events, ...(opened ? [fx('context-menu.opened', { ...(next.contextMenu !== null ? { windowId: next.contextMenu.windowId } : {}) })] : [])] };
}

function middle(w: World, via: string, profile: DesktopProfileId): R {
  const token = `middle.${via}`;
  const aim = w.aim;
  if (aim?.kind === 'link' && aim.label !== undefined) {
    const r = openLink(w, aim.windowId, aim.label, true, profile);
    return { w: { ...r.w, aim: null }, ev: [g(token), fx('middle.click'), ...r.ev] };
  }
  return { w, ev: [g(token), fx('middle.click')] };
}

function lookup(w: World, token: string, profile: DesktopProfileId): R {
  const aim = w.aim;
  if (aim === null) return { w, ev: [g(token), fx('lookup.nothing')] };
  let word = aim.kind === 'word' ? aim.label : undefined;
  if (word === undefined && aim.index !== undefined) {
    const c = contentOf(w, aim.windowId, 'editor');
    if (c !== undefined) {
      const r = wordAt(c.doc.text, aim.index, profile);
      word = c.doc.text.slice(r.start, r.end);
    }
  }
  if (word === undefined || word.trim() === '') return { w, ev: [g(token), fx('lookup.nothing')] };
  return { w: { ...w, sys: { ...w.sys, lookup: { word, windowId: aim.windowId } } }, ev: [g(token), fx('lookup.opened', { windowId: aim.windowId, detail: word })] };
}

/* ------------------------------------------------------------------ scrolling and zoom */

function scrollWindow(w: World, win: DesktopWindow, dx: number, dy: number): { w: World; ev: WorldEvent[] } {
  const to = clampPoint({ x: win.scroll.x + dx, y: win.scroll.y + dy }, maxScroll(win));
  const next: World = { ...w, windows: w.windows.map((x) => (x.id === win.id ? { ...x, scroll: to } : x)) };
  const after = getWindow(next, win.id);
  const firstVisible = after?.items?.find((i) => (i.x !== undefined ? i.x >= to.x : i.y >= to.y));
  const ev: DesktopEvent = firstVisible !== undefined ? { type: 'scrolled', windowId: win.id, from: win.scroll, to, targetVisible: firstVisible.id } : { type: 'scrolled', windowId: win.id, from: win.scroll, to };
  // Editor documents scroll by lines in the app view.
  const c = contentOf(next, win.id, 'editor');
  const withDoc = c !== undefined && dy !== 0 ? setContent(next, win.id, { ...c, scrollTop: Math.max(0, Math.min(Math.max(0, c.doc.text.split('\n').length - c.viewRows), c.scrollTop + Math.round(dy / 18))) }) : next;
  const moved = to.x !== win.scroll.x || to.y !== win.scroll.y;
  const axis = fx(!moved ? 'scroll.blocked' : to.y !== win.scroll.y ? 'scrolled.y' : 'scrolled.x', { windowId: win.id });
  return { w: withDoc, ev: [ev, axis] };
}

function zoomWindow(w: World, win: DesktopWindow, to: number): { w: World; ev: WorldEvent[] } {
  const z = clampZoom(to);
  const next: World = { ...w, windows: w.windows.map((x) => (x.id === win.id ? { ...x, zoom: z, scroll: clampPoint(x.scroll, maxScroll({ ...x, zoom: z })) } : x)) };
  return { w: next, ev: [{ type: 'zoomed', windowId: win.id, from: win.zoom, to: z }, fx('app.zoomed', { windowId: win.id, detail: String(z) })] };
}

function magnify(w: World, dir: 1 | -1): { w: World; ev: WorldEvent[] } {
  const to = Math.max(1, Math.min(8, w.sys.magnifier + dir));
  return { w: { ...w, sys: { ...w.sys, magnifier: to } }, ev: [fx('magnifier.changed', { detail: String(to) })] };
}

function slide(w: World, dx: number, dy: number, mods: readonly string[], token: string, profile: DesktopProfileId, factor = 1): R {
  if (mods.includes('ctrl')) {
    if (profile === 'macos') {
      if (!w.settings.zoomWithModifier) return { w, ev: [g(token), fx('zoom-with-modifier-off')] };
      const r = magnify(w, dy < 0 ? 1 : -1);
      return { w: r.w, ev: [g(token), ...r.ev] };
    }
    const win = targetWindow(w);
    if (win === undefined) return { w, ev: [g(token)] };
    const r = zoomWindow(w, win, win.zoom * (dy < 0 ? 1.25 : 0.8));
    return { w: r.w, ev: [g(token), ...r.ev] };
  }
  const win = targetWindow(w);
  if (win === undefined) return { w, ev: [g(token), { type: 'unsupported', reason: 'nothing-to-scroll' }] };
  const sign = w.settings.naturalScrolling ? -1 : 1;
  const r = scrollWindow(w, win, sign * dx * factor, sign * dy * factor);
  return { w: r.w, ev: [g(token), ...r.ev] };
}

/* ------------------------------------------------------------------ swipes */

function unsupported(w: World, token: string, reason: string): R {
  return { w, ev: [g(token), { type: 'unsupported', reason }] };
}

function swipe(w: World, fingers: 3 | 4, dir: 'up' | 'down' | 'left' | 'right', profile: DesktopProfileId): R {
  const token = `swipe${fingers}-${dir}`;
  const withToken = (r: R | null): R => ({ w: r?.w ?? w, ev: [g(token), ...(r?.ev ?? [])] });
  if (profile === 'kde') return unsupported(w, token, 'kde-swipe-not-a-verified-default');
  if (dir === 'up') {
    const needed = profile === 'macos' ? w.settings.missionControlFingers : 3;
    if (profile !== 'windows11' && fingers !== needed) return unsupported(w, token, `overview-needs-${needed}-fingers`);
    return withToken(runCommand(w, 'overview.toggle', undefined, profile));
  }
  if (dir === 'down') {
    if (w.overview !== null) return { w: { ...w, overview: null }, ev: [g(token), { type: 'overview-closed' }] };
    if (profile === 'macos') return withToken(runCommand(w, 'app-expose', undefined, profile));
    if (profile === 'windows11') return withToken(runCommand(w, w.sys.desktopShown ? 'desktop.toggle' : 'desktop.toggle', undefined, profile));
    return unsupported(w, token, 'no-swipe-down-default');
  }
  const delta = dir === 'left' ? 'workspace.next' : 'workspace.prev';
  if (profile === 'windows11' && fingers === 3) {
    const order = allOrder(w).filter((x) => x.minimized !== true);
    const target = order[1];
    if (target === undefined) return unsupported(w, token, 'no-other-app');
    const r = activate(w, target.id);
    return { w: r.w, ev: [g(token), ...r.ev, fx('app.switched', { windowId: target.id, detail: target.app })] };
  }
  if (profile === 'gnome' && fingers !== 3) return unsupported(w, token, 'workspace-needs-3-fingers');
  return withToken(runCommand(w, delta, undefined, profile));
}

/* ------------------------------------------------------------------ press, drag, release */

function hold(w: World, profile: DesktopProfileId): R {
  const token = 'hold';
  if (w.sys.shot !== null && (w.sys.shot.mode === 'region' || w.sys.shot.mode === 'toolbar' || w.sys.shot.mode === 'ui')) {
    return { w: { ...w, hold: { kind: 'region', windowId: null, start: w.pointer, moved: false } }, ev: [g(token)] };
  }
  const aim = w.aim;
  if (aim !== null && (aim.kind === 'text' || aim.kind === 'word') && aim.index !== undefined) {
    const c = contentOf(w, aim.windowId, 'editor');
    if (c !== undefined) {
      const next = setContent(activate(w, aim.windowId).w, aim.windowId, { ...c, doc: { ...c.doc, anchor: aim.index, focus: aim.index, burst: false } });
      return { w: { ...next, hold: { kind: 'text', windowId: aim.windowId, start: w.pointer, anchor: aim.index, moved: false } }, ev: [g(token)] };
    }
  }
  if (aim !== null && aim.kind === 'item' && aim.label !== undefined) {
    const id = slug(aim.label);
    const sel = filesFromPointer(activate(w, aim.windowId).w, aim.windowId, id, false, profile).w;
    return { w: { ...sel, hold: { kind: 'item', windowId: aim.windowId, start: w.pointer, itemId: id, moved: false }, drag: { itemId: id, from: aim.windowId, over: aim.windowId } }, ev: [g(token), { type: 'drag-started', itemId: id, from: aim.windowId }] };
  }
  const win = windowAt(w, w.pointer);
  if (win === undefined) return { w: { ...w, hold: { kind: 'none', windowId: null, start: w.pointer, moved: false } }, ev: [g(token)] };
  const act = activate(w, win.id).w;
  if (w.pointer.y < win.rect.y + TITLE_BAR) return { w: { ...act, hold: { kind: 'title', windowId: win.id, start: w.pointer, fromRect: win.rect, moved: false } }, ev: [g(token)] };
  const item = itemAt(w, win, w.pointer);
  if (item === undefined) return { w: { ...act, hold: { kind: 'none', windowId: win.id, start: w.pointer, moved: false } }, ev: [g(token)] };
  const sel = syncFilesSelection({ ...act, selection: { windowId: win.id, itemId: item.id } });
  return {
    w: { ...sel, hold: { kind: 'item', windowId: win.id, start: w.pointer, itemId: item.id, moved: false }, drag: { itemId: item.id, from: win.id, over: win.id } },
    ev: [g(token), { type: 'drag-started', itemId: item.id, from: win.id }],
  };
}

function moveTo(w: World, x: number, y: number): R {
  const to = { x: Math.max(0, Math.min(w.stage.w, x)), y: Math.max(0, Math.min(w.stage.h, y)) };
  const h = w.hold;
  const base: World = { ...w, pointer: to, aim: h === null ? null : w.aim };
  if (h === null) return { w: base, ev: [{ type: 'pointer-moved', to }] };
  const moved = { ...h, moved: true };
  if (h.kind === 'title' && h.windowId !== null && h.fromRect !== undefined) {
    const rect = { ...h.fromRect, x: h.fromRect.x + (to.x - h.start.x), y: h.fromRect.y + (to.y - h.start.y) };
    return { w: { ...base, hold: moved, windows: base.windows.map((x2) => (x2.id === h.windowId ? { ...x2, rect, layout: undefined } : x2)) }, ev: [g('move'), { type: 'pointer-moved', to }] };
  }
  if (h.kind === 'item' && base.drag !== null) {
    const over = windowAt(base, to)?.id ?? null;
    return { w: { ...base, hold: moved, drag: { ...base.drag, over } }, ev: [g('move'), { type: 'pointer-moved', to }, { type: 'drag-moved', itemId: base.drag.itemId, over }] };
  }
  return { w: { ...base, hold: moved }, ev: [g('move'), { type: 'pointer-moved', to }] };
}

function aimAt(w: World, target: Aim | null): R {
  const h = w.hold;
  const next: World = { ...w, aim: target };
  if (h?.kind === 'text' && target !== null && target.windowId === h.windowId && target.index !== undefined && h.anchor !== undefined) {
    const c = contentOf(w, target.windowId, 'editor');
    if (c === undefined) return { w: next, ev: [] };
    const doc = { ...c.doc, anchor: h.anchor, focus: target.index };
    const lo = Math.min(h.anchor, target.index);
    const hi = Math.max(h.anchor, target.index);
    return { w: { ...setContent(next, target.windowId, { ...c, doc }), hold: { ...h, moved: true } }, ev: [g('move'), { type: 'selection-changed', anchor: h.anchor, focus: target.index, selected: c.doc.text.slice(lo, hi) }] };
  }
  if (h?.kind === 'item' && next.drag !== null) {
    const over = target?.windowId ?? null;
    return { w: { ...next, hold: { ...h, moved: true }, drag: { ...next.drag, over } }, ev: [g('move'), { type: 'drag-moved', itemId: next.drag.itemId, over }] };
  }
  return { w: next, ev: [] };
}

function moveEntry(w: World, fromId: string, name: string, toId: string, folder: string | null, profile: DesktopProfileId): R | null {
  const src = contentOf(w, fromId, 'files');
  const dst = contentOf(w, toId, 'files');
  if (src === undefined || dst === undefined) return null;
  const entry = (src.tree[src.path] ?? []).find((e) => e.name === name);
  if (entry === undefined) return null;
  const destPath = folder !== null ? `${dst.path}/${folder}` : dst.path;
  if (destPath === src.path || destPath === `${src.path}/${name}`) return null;
  const tree: Record<string, FilesContent['tree'][string]> = { ...src.tree, ...dst.tree };
  tree[src.path] = (tree[src.path] ?? []).filter((e) => e.name !== name);
  tree[destPath] = [...(tree[destPath] ?? []), entry];
  let next = setContent(w, fromId, { ...src, tree, selected: null });
  const dst2 = contentOf(next, toId, 'files');
  if (dst2 !== undefined) next = setContent(next, toId, { ...dst2, tree, selected: folder === null ? name : dst2.selected });
  next = refreshWindow(refreshWindow(next, fromId, profile), toId, profile);
  return { w: next, ev: [{ type: 'drag-dropped', itemId: slug(name), from: fromId, to: toId }, fx('file.moved', { windowId: toId, detail: `${name} → ${destPath}` })] };
}

function release(w: World, profile: DesktopProfileId): R {
  const h = w.hold;
  const cleared: World = { ...w, hold: null, drag: null };
  if (h === null) return { w, ev: [g('release')] };
  if (h.kind === 'title' && h.windowId !== null) return { w: cleared, ev: [g('release'), ...(h.moved ? [fx('window.moved', { windowId: h.windowId })] : [])] };
  if (h.kind === 'text' && h.windowId !== null) {
    const c = contentOf(w, h.windowId, 'editor');
    const sel = c !== undefined ? c.doc.text.slice(Math.min(c.doc.anchor, c.doc.focus), Math.max(c.doc.anchor, c.doc.focus)) : '';
    return { w: cleared, ev: [g('release'), ...(h.moved && sel !== '' ? [fx('text.selected', { windowId: h.windowId, detail: sel })] : [])] };
  }
  if (h.kind === 'region') {
    if (!h.moved) return { w: cleared, ev: [g('release')] };
    const r = captureShot({ ...cleared, sys: { ...cleared.sys, shot: cleared.sys.shot !== null ? { ...cleared.sys.shot, mode: 'region' } : null } }, profile);
    return { w: r.w, ev: [g('release'), ...r.ev] };
  }
  if (h.kind === 'item' && h.windowId !== null && h.itemId !== undefined && h.moved) {
    const name = contentOf(w, h.windowId, 'files') !== undefined ? visibleEntries(contentOf(w, h.windowId, 'files') as FilesContent).find((e) => slug(e.name) === h.itemId)?.name : undefined;
    const aim = w.aim;
    const overId = aim?.windowId ?? w.drag?.over ?? null;
    const overWin = overId !== null ? getWindow(w, overId) : undefined;
    // Dropping onto a folder row inside a window moves into that folder.
    let folder: string | null = null;
    if (aim?.kind === 'item' && aim.label !== undefined) folder = aim.label;
    else if (overWin !== undefined && aim === null) {
      const it = itemAt(w, overWin, w.pointer);
      if (it !== undefined) folder = it.label;
    }
    const dst = overId !== null ? contentOf(w, overId, 'files') : undefined;
    const isFolder = folder !== null && dst !== undefined && (dst.tree[dst.path] ?? []).some((e) => e.name === folder && e.kind === 'folder' && e.name !== name);
    if (name !== undefined && overId !== null && (overId !== h.windowId || isFolder)) {
      const r = moveEntry(cleared, h.windowId, name, overId, isFolder ? folder : null, profile);
      if (r !== null) return { w: r.w, ev: [g('release'), ...r.ev] };
    }
    // Not files content: fall back to the trackpad engine's drop rules (notes windows).
    if (w.drag !== null) {
      const r = applyGesture(w, { type: 'dragEnd' }, profile);
      return { w: { ...merge(w, r.state), hold: null }, ev: [g('release'), ...r.events] };
    }
    return { w: cleared, ev: [g('release'), { type: 'drag-cancelled', itemId: h.itemId }] };
  }
  return { w: cleared, ev: [g('release'), ...(h.itemId !== undefined ? [{ type: 'drag-cancelled', itemId: h.itemId } as WorldEvent] : [])] };
}

/* ------------------------------------------------------------------ entry point */

export function stepGesture(w: World, gesture: WorldGesture, profile: DesktopProfileId): R {
  if (w.sys.locked && gesture.type !== 'pointTo' && gesture.type !== 'aim') return { w, ev: [g('locked'), fx('screen.still-locked')] };
  switch (gesture.type) {
    case 'aim':
      return aimAt(w, gesture.target);
    case 'pointTo':
      if (w.hold !== null) return moveTo(w, gesture.x, gesture.y);
      return { ...(() => {
        const r = applyGesture(w, gesture, profile);
        return { w: { ...merge(w, r.state), aim: null }, ev: r.events as WorldEvent[] };
      })() };
    case 'pointToItem': {
      const r = applyGesture(w, gesture, profile);
      return { w: { ...merge(w, r.state), aim: null }, ev: r.events };
    }
    case 'moveTo':
      return moveTo(w, gesture.x, gesture.y);
    case 'padSlide': {
      const k = 60 + w.settings.pointerSpeed * 60;
      const r = moveTo(w, w.pointer.x + gesture.dx * k, w.pointer.y + gesture.dy * k);
      return { w: r.w, ev: [g('pad-slide'), ...r.ev] };
    }
    case 'tap':
      return click(w, 'tap', [], profile);
    case 'click':
      return click(w, gesture.via, gesture.modifiers ?? [], profile);
    case 'doubleTap':
      return doubleClick(w, 'tap', profile);
    case 'doubleClick':
      return doubleClick(w, gesture.via, profile);
    case 'secondaryTap': {
      const via = gesture.method === 'button-zone' ? 'corner-press' : gesture.method === 'mouse-right' ? 'mouse-right' : gesture.method === 'keyboard' ? 'keyboard' : 'two-finger-tap';
      return secondary(w, via, profile);
    }
    case 'secondaryClick':
      return secondary(w, gesture.via, profile);
    case 'middleClick':
      if (gesture.via === 'three-finger-tap' && !w.settings.tapToClick) return { w, ev: [g(`middle.${gesture.via}`), fx('tap.ignored', { detail: 'tap-to-click-off' })] };
      return middle(w, gesture.via, profile);
    case 'threeFingerTap': {
      if (!w.settings.tapToClick) return { w, ev: [g('tap3'), fx('tap.ignored', { detail: 'tap-to-click-off' })] };
      if (profile === 'macos') return lookup(w, 'tap3', profile);
      if (profile === 'windows11') {
        const r = runCommand(w, 'launcher.search', undefined, profile);
        return { w: r?.w ?? w, ev: [g('tap3'), ...(r?.ev ?? [])] };
      }
      const r = middle(w, 'three-finger-tap', profile);
      return { w: r.w, ev: [g('tap3'), ...r.ev] };
    }
    case 'forceClick':
      if (profile === 'macos') return lookup(w, 'force-click', profile);
      return click(w, 'press', [], profile);
    case 'smartZoom': {
      if (profile !== 'macos') return unsupported(w, 'smart-zoom', 'smart-zoom-not-available');
      const win = targetWindow(w);
      if (win === undefined || (win.app !== 'browser' && win.app !== 'viewer')) return unsupported(w, 'smart-zoom', 'smart-zoom-needs-a-page-or-image');
      const r = zoomWindow(w, win, win.zoom > 1.01 ? 1 : 2);
      return { w: r.w, ev: [g('smart-zoom'), ...r.ev, fx('smart-zoom', { windowId: win.id })] };
    }
    case 'rotate': {
      if (profile === 'windows11') return unsupported(w, 'rotate', 'rotate-gesture-not-listed');
      if (profile === 'kde') return unsupported(w, 'rotate', 'rotate-gesture-app-dependent');
      const win = targetWindow(w);
      const c = win !== undefined ? contentOf(w, win.id, 'viewer') : undefined;
      if (win === undefined || c === undefined) return unsupported(w, 'rotate', 'nothing-to-rotate');
      const quarter = Math.round(gesture.degrees / 90);
      if (quarter === 0) return { w, ev: [g('rotate'), fx('rotate.too-small')] };
      const rotation = (((c.rotation + quarter * 90) % 360) + 360) % 360;
      return { w: setContent(w, win.id, { ...c, rotation }), ev: [g('rotate'), fx('image.rotated', { windowId: win.id, detail: String(rotation) })] };
    }
    case 'pinch': {
      const win = targetWindow(w);
      if (win === undefined) return unsupported(w, 'pinch', 'nothing-to-zoom');
      const r = zoomWindow(w, win, win.zoom * gesture.scale);
      return { w: r.w, ev: [g('pinch'), ...r.ev] };
    }
    case 'scroll':
      return slide(w, gesture.dx, gesture.dy, [], 'slide2', profile);
    case 'slide2':
      return slide(w, gesture.dx, gesture.dy, gesture.modifiers ?? [], `slide2${(gesture.modifiers ?? []).length > 0 ? `+${[...(gesture.modifiers ?? [])].sort().join('+')}` : ''}`, profile);
    case 'flick': {
      const factor = w.settings.inertia ? 4 : 1;
      const r = slide(w, gesture.dx, gesture.dy, [], 'flick', profile, factor);
      return { w: r.w, ev: [...r.ev, ...(w.settings.inertia ? [fx('momentum')] : [])] };
    }
    case 'mouseWheel': {
      const mods = gesture.modifiers ?? [];
      const token = `wheel${mods.length > 0 ? `+${[...mods].sort().join('+')}` : ''}`;
      // A wheel turned towards you (dy > 0) moves the view down; macOS applies the natural setting to mice too.
      const flip = profile === 'macos' && w.settings.naturalScrolling ? -1 : 1;
      if (mods.length > 0) return slide(w, gesture.dx, gesture.dy, mods, token, profile);
      const win = targetWindow(w);
      if (win === undefined) return unsupported(w, token, 'nothing-to-scroll');
      const r = scrollWindow(w, win, flip * gesture.dx, flip * gesture.dy);
      return { w: r.w, ev: [g(token), ...r.ev] };
    }
    case 'swipe2': {
      const token = `swipe2-${gesture.direction}`;
      const win = targetWindow(w);
      if (win?.app === 'browser' && profile !== 'windows11') {
        const r = runCommand(activate(w, win.id).w, gesture.direction === 'right' ? 'browser.back' : 'browser.forward', undefined, profile);
        return { w: r?.w ?? w, ev: [g(token), ...(r?.ev ?? [])] };
      }
      return slide(w, gesture.direction === 'left' ? -120 : 120, 0, [], token, profile);
    }
    case 'edgeSwipe': {
      if (profile !== 'macos') return unsupported(w, 'edge-swipe', 'edge-swipe-not-a-default');
      const r = runCommand(w, 'notifications.toggle', undefined, profile);
      return { w: r?.w ?? w, ev: [g('edge-swipe'), ...(r?.ev ?? [])] };
    }
    case 'thumbSpread': {
      if (profile !== 'macos') return unsupported(w, 'thumb-spread', 'spread-gesture-not-a-default');
      const r = runCommand(w, 'desktop.toggle', undefined, profile);
      return { w: r?.w ?? w, ev: [g('thumb-spread'), ...(r?.ev ?? [])] };
    }
    case 'swipe':
      return swipe(w, gesture.fingers, gesture.direction, profile);
    case 'keyboardOverview': {
      const r = runCommand(w, 'overview.toggle', undefined, profile);
      return { w: r?.w ?? w, ev: [g('keyboard-overview'), ...(r?.ev ?? [])] };
    }
    case 'chooseWindow': {
      if (w.overview === null || !w.overview.windows.includes(gesture.id)) return unsupported(w, 'choose', 'window-not-in-overview');
      const r = activate({ ...w, overview: null }, gesture.id);
      return { w: r.w, ev: [g('choose'), { type: 'window-chosen', windowId: gesture.id }, { type: 'overview-closed' }, ...r.ev] };
    }
    case 'switchWorkspace': {
      const r = runCommand(w, gesture.delta > 0 ? 'workspace.next' : 'workspace.prev', undefined, profile);
      return { w: r?.w ?? w, ev: [g('switch-workspace'), ...(r?.ev ?? [])] };
    }
    case 'escape':
      return stepKey(w, { key: 'Escape', modifiers: [] }, profile);
    case 'hold':
      return hold(w, profile);
    case 'dragStart':
      return hold(w, profile);
    case 'dragMove':
      return moveTo(w, gesture.x, gesture.y);
    case 'release':
    case 'dragEnd':
      return release(w, profile);
    case 'dragCancel': {
      const h = w.hold;
      return { w: { ...w, hold: null, drag: null }, ev: [g('drag-cancel'), ...(h?.itemId !== undefined ? [{ type: 'drag-cancelled', itemId: h.itemId } as WorldEvent] : [])] };
    }
    case 'threeFingerDrag': {
      if (profile !== 'macos' || !w.settings.threeFingerDrag) return unsupported(w, 'drag3', profile === 'macos' ? 'three-finger-drag-off' : 'three-finger-drag-mac-only');
      const a = hold(w, profile);
      const b = moveTo(a.w, gesture.x, gesture.y);
      const c = release(b.w, profile);
      return { w: c.w, ev: [g('drag3'), ...a.ev.slice(1), ...b.ev, ...c.ev.slice(1)] };
    }
  }
}

export { none };
