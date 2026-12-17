/**
 * Keyboard routing of the simulated computer.
 *
 * Order: lock screen → modal overlays (dialog, menus, switcher, move mode, screenshot UI, emoji,
 * launcher, overview) for their navigation keys → system bindings → the focused app's bindings →
 * the focused text field (editing chords from `keyboard/bindings.ts`, typing). An unresolved chord
 * yields an `unbound` event and changes nothing: the UI must then let the browser default happen.
 */
import type { DesktopProfileId } from '../../shared/types.ts';
import type { Chord, Modifier } from '../types.ts';
import { actionId, chordKey, resolveChord } from '../keyboard/bindings.ts';
import { isPrintable } from '../keyboard/chord.ts';
import type { EditorAction } from '../keyboard/editor.ts';
import { getWindow } from '../trackpad/desktop.ts';
import { browserCommand, devtoolsMenuKeys, editField, editorCommand, filesCommand, fx, none, saveAs, setEditor, terminalCommand, terminalEscape, terminalText, type R } from './apps.ts';
import { codeHasOverlay, codeKeys } from './code.ts';
import { programKeys } from './programs.ts';
import { bindingsForCommand, findWorldBinding, parseChord, type WorldBinding, type WorldContext } from './bindings.ts';
import { contentOf, setContent } from './create.ts';
import { activate, captureShot, closeWindow, commitSwitcher, emojiMatches, insertText, launchApp, launcherMatches, runCommand } from './system.ts';
import type { DialogState, World, WorldEvent } from './types.ts';

const FN_KEYS: Readonly<Record<string, string>> = { ArrowUp: 'PageUp', ArrowDown: 'PageDown', ArrowLeft: 'Home', ArrowRight: 'End', Backspace: 'Delete' };

/** macOS Fn + arrow/Delete are the navigation keys; elsewhere Fn is handled by the keyboard hardware. */
export function translateFn(c: Chord, profile: DesktopProfileId): Chord {
  if (!c.modifiers.includes('fn')) return c;
  const rest = c.modifiers.filter((m) => m !== 'fn');
  if (profile === 'macos') {
    const k = FN_KEYS[c.key];
    return k !== undefined ? { ...c, key: k, modifiers: rest } : c;
  }
  return { ...c, modifiers: rest };
}

export function appContext(w: World): WorldContext | null {
  const win = w.focusedWindowId === null ? undefined : getWindow(w, w.focusedWindowId);
  if (win === undefined) return null;
  switch (win.app) {
    case 'editor':
      return 'editor';
    case 'terminal':
      return 'terminal';
    case 'browser':
      return 'browser';
    case 'files':
      return 'files';
    case 'code':
      return 'code';
    default:
      return null;
  }
}

/** The world binding a chord resolves to in the current state (system first, then the focused app). */
export function lookupBinding(w: World, chord: Chord, profile: DesktopProfileId): WorldBinding | undefined {
  const sys = findWorldBinding(profile, 'system', chord);
  if (sys !== undefined) return sys;
  const ctx = appContext(w);
  const fc = w.focusedWindowId !== null ? w.apps[w.focusedWindowId] : undefined;
  // DevTools has its own shortcuts while it has keyboard focus (command menu, device toolbar).
  if (fc?.kind === 'browser' && fc.devtools !== null && fc.devtools.focused) {
    const d = findWorldBinding(profile, 'devtools', chord);
    if (d !== undefined) return d;
  }
  if (ctx !== null) {
    const b = findWorldBinding(profile, ctx, chord);
    if (b !== undefined) return b;
  }
  if (w.focusedWindowId !== null) {
    const app = findWorldBinding(profile, 'app', chord);
    if (app !== undefined) return app;
    if (ctx === 'editor') return findWorldBinding(profile, 'text', chord);
  }
  return undefined;
}

/** The chord that runs `command` in this state: the default binding first, then alternatives. */
export function commandChord(w: World, profile: DesktopProfileId, command: string, arg?: number): Chord | undefined {
  for (const b of bindingsForCommand(profile, command, arg)) {
    const hit = lookupBinding(w, b.chord, profile);
    if (hit !== undefined && hit.command === command && hit.arg === b.arg) return b.chord;
  }
  return undefined;
}

const chordEvent = (chord: Chord, action: string, bindingId?: string): WorldEvent => ({ type: 'chord', chord, action, ...(bindingId !== undefined ? { bindingId } : {}) });

function is(c: Chord, key: string, ...mods: Modifier[]): boolean {
  return c.key === key && c.modifiers.length === mods.length && mods.every((m) => c.modifiers.includes(m));
}

/* ------------------------------------------------------------------ modal overlays */

function dialogKeys(w: World, chord: Chord, profile: DesktopProfileId): R | null {
  const d = w.sys.dialog;
  if (d === null) return null;
  const setD = (x: World, dialog: DialogState | null): World => ({ ...x, sys: { ...x.sys, dialog } });
  const n = d.controls.length;
  if (is(chord, 'Tab') || is(chord, 'Tab', 'shift')) {
    const focus = (d.focus + (chord.modifiers.includes('shift') ? -1 : 1) + n) % n;
    return { w: setD(w, { ...d, focus }), ev: [chordEvent(chord, 'focus.next'), fx('dialog.focus', { detail: d.controls[focus]?.id ?? '' })] };
  }
  if (is(chord, 'Escape')) return answerDialog(w, d.controls.find((c) => c.cancel === true)?.id ?? 'cancel', profile, chordEvent(chord, 'dialog.cancel'));
  const current = d.controls[d.focus];
  if (is(chord, ' ') && current !== undefined && current.kind !== 'text') {
    if (current.kind === 'checkbox') {
      const controls = d.controls.map((c, i) => (i === d.focus ? { ...c, checked: c.checked !== true } : c));
      return { w: setD(w, { ...d, controls }), ev: [chordEvent(chord, 'focus.activate'), fx('dialog.checked', { detail: `${current.id}=${String(current.checked !== true)}` })] };
    }
    return answerDialog(w, current.id, profile, chordEvent(chord, 'focus.activate'));
  }
  if (is(chord, 'Enter')) {
    const target = current?.kind === 'button' ? current.id : d.controls.find((c) => c.primary === true)?.id ?? 'ok';
    return answerDialog(w, target, profile, chordEvent(chord, 'focus.enter'));
  }
  if (d.name !== null && current?.kind === 'text') {
    const r = textAction(chord, profile);
    if (r === null) return { w, ev: [chordEvent(chord, 'dialog.ignored')] };
    const e = editField(w, d.name, r.action, profile);
    return { w: setD(e.w, { ...d, name: e.f }), ev: [chordEvent(chord, r.id), ...e.ev] };
  }
  // Modal: other keys do nothing while a dialog is open.
  return { w, ev: [chordEvent(chord, 'dialog.ignored')] };
}

export function answerDialog(w: World, controlId: string, profile: DesktopProfileId, head?: WorldEvent): R {
  const d = w.sys.dialog;
  if (d === null) return none(w);
  const lead = head !== undefined ? [head] : [];
  const closed: World = { ...w, sys: { ...w.sys, dialog: null } };
  if (d.kind === 'save') {
    if (controlId !== 'save' || d.windowId === null) return { w: closed, ev: [...lead, fx('dialog.result', { detail: 'cancel' })] };
    const r = saveAs(closed, d.windowId, d.name?.text ?? 'Untitled.txt', profile);
    return { w: r.w, ev: [...lead, fx('dialog.result', { detail: 'save' }), ...r.ev] };
  }
  if (d.kind === 'unsaved') {
    if (controlId === 'cancel' || d.windowId === null) return { w: closed, ev: [...lead, fx('dialog.result', { detail: 'cancel' })] };
    let next = closed;
    const ev: WorldEvent[] = [...lead, fx('dialog.result', { detail: controlId })];
    if (controlId === 'save') {
      const c = contentOf(next, d.windowId, 'editor');
      if (c !== undefined && !c.hasFile) {
        const s = editorCommand(next, d.windowId, 'doc.save', profile);
        return s !== null ? { w: s.w, ev: [...ev, ...s.ev] } : { w: next, ev };
      }
      const s = editorCommand(next, d.windowId, 'doc.save', profile);
      if (s !== null) {
        next = s.w;
        ev.push(...s.ev);
      }
    }
    const r = closeWindow(next, d.windowId, true);
    return { w: r.w, ev: [...ev, ...r.ev] };
  }
  // Plain form: keep the answer and the checkbox values visible to grading.
  return { w: { ...w, sys: { ...w.sys, dialog: { ...d, result: controlId } } }, ev: [...lead, fx('dialog.result', { detail: controlId })] };
}

function menuKeys(w: World, chord: Chord, profile: DesktopProfileId): R | null {
  const m = w.sys.menu;
  if (m === null) return null;
  const setM = (menu: typeof m | null): World => ({ ...w, sys: { ...w.sys, menu }, contextMenu: menu === null ? null : w.contextMenu });
  const items = m.menus[m.menu]?.items ?? [];
  if (is(chord, 'Escape')) return { w: setM(null), ev: [chordEvent(chord, 'menu.close'), fx('menu.closed')] };
  if (is(chord, 'ArrowDown') || is(chord, 'ArrowUp')) {
    const item = (m.item + (chord.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(1, items.length);
    return { w: setM({ ...m, item }), ev: [chordEvent(chord, 'menu.move'), fx('menu.item', { detail: items[item]?.label ?? '' })] };
  }
  if (is(chord, 'ArrowRight') || is(chord, 'ArrowLeft')) {
    const menu = (m.menu + (chord.key === 'ArrowRight' ? 1 : -1) + m.menus.length) % m.menus.length;
    return { w: setM({ ...m, menu, item: 0 }), ev: [chordEvent(chord, 'menu.move'), fx('menu.item', { detail: m.menus[menu]?.title ?? '' })] };
  }
  const byKey = chord.modifiers.length === 0 ? items.findIndex((i) => i.key === chord.key.toLowerCase()) : -1;
  if (is(chord, 'Enter') || is(chord, ' ') || byKey >= 0) {
    const index = byKey >= 0 ? byKey : m.item;
    return chooseMenuItem(w, m.menu, index, profile, chordEvent(chord, 'menu.choose'));
  }
  return null;
}

export function chooseMenuItem(w: World, menu: number, item: number, profile: DesktopProfileId, head?: WorldEvent): R {
  const m = w.sys.menu;
  if (m === null) return none(w);
  const it = m.menus[menu]?.items[item];
  const closed: World = { ...w, sys: { ...w.sys, menu: null }, contextMenu: null };
  const lead = head !== undefined ? [head] : [];
  if (it === undefined) return { w: closed, ev: [...lead, fx('menu.closed')] };
  const r = it.command !== undefined ? runCommand(closed, it.command, undefined, profile) : null;
  return { w: r?.w ?? closed, ev: [...lead, fx('menu.chosen', { detail: it.command ?? it.label }), ...(r?.ev ?? [])] };
}

function moveKeys(w: World, chord: Chord): R | null {
  const mm = w.sys.moveMode;
  if (mm === null) return null;
  const step = 40;
  const d: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  const delta = chord.modifiers.length === 0 ? d[chord.key] : undefined;
  if (delta !== undefined) {
    const next: World = { ...w, windows: w.windows.map((x) => (x.id === mm.windowId ? { ...x, rect: { ...x.rect, x: x.rect.x + delta[0], y: x.rect.y + delta[1] }, layout: undefined } : x)) };
    return { w: next, ev: [chordEvent(chord, 'move.step'), fx('window.moving', { windowId: mm.windowId })] };
  }
  if (is(chord, 'Enter')) return { w: { ...w, sys: { ...w.sys, moveMode: null } }, ev: [chordEvent(chord, 'move.confirm'), fx('window.moved', { windowId: mm.windowId })] };
  if (is(chord, 'Escape')) {
    const back: World = { ...w, windows: w.windows.map((x) => (x.id === mm.windowId ? { ...x, rect: mm.from } : x)), sys: { ...w.sys, moveMode: null } };
    return { w: back, ev: [chordEvent(chord, 'move.cancel'), fx('move.cancelled', { windowId: mm.windowId })] };
  }
  return { w, ev: [chordEvent(chord, 'move.ignored')] };
}

function switcherKeys(w: World, chord: Chord): R | null {
  const s = w.sys.switcher;
  if (s === null) return null;
  if (is(chord, 'Escape') || chord.key === 'Escape') return { w: { ...w, sys: { ...w.sys, switcher: null } }, ev: [chordEvent(chord, 'switcher.cancel'), fx('switcher.cancelled')] };
  if (chord.key === 'ArrowRight' || chord.key === 'ArrowLeft') {
    const n = s.order.length;
    const index = (s.index + (chord.key === 'ArrowRight' ? 1 : -1) + n) % n;
    return { w: { ...w, sys: { ...w.sys, switcher: { ...s, index } } }, ev: [chordEvent(chord, 'switcher.move')] };
  }
  if (is(chord, 'Enter')) {
    const r = commitSwitcher(w);
    return { w: r.w, ev: [chordEvent(chord, 'switcher.commit'), ...r.ev] };
  }
  return null;
}

function shotKeys(w: World, chord: Chord, profile: DesktopProfileId): R | null {
  const s = w.sys.shot;
  if (s === null) return null;
  if (is(chord, 'Escape')) return { w: { ...w, sys: { ...w.sys, shot: null } }, ev: [chordEvent(chord, 'shot.cancel'), fx('screenshot.cancelled')] };
  if (is(chord, ' ') && profile === 'macos' && s.mode === 'region') return { w: { ...w, sys: { ...w.sys, shot: { ...s, mode: 'window' } } }, ev: [chordEvent(chord, 'shot.window-mode'), fx('screenshot.selecting', { detail: 'window' })] };
  if (is(chord, 'Enter')) {
    const r = captureShot(w, profile);
    return { w: r.w, ev: [chordEvent(chord, 'shot.capture'), ...r.ev] };
  }
  return null;
}

function emojiKeys(w: World, chord: Chord, profile: DesktopProfileId): R | null {
  const e = w.sys.emoji;
  if (e === null) return null;
  const set = (emoji: typeof e | null): World => ({ ...w, sys: { ...w.sys, emoji } });
  if (is(chord, 'Escape')) return { w: set(null), ev: [chordEvent(chord, 'emoji.close'), fx('emoji.closed')] };
  const list = emojiMatches(e.query);
  if (is(chord, 'ArrowRight') || is(chord, 'ArrowDown') || is(chord, 'ArrowLeft') || is(chord, 'ArrowUp')) {
    const dir = chord.key === 'ArrowRight' || chord.key === 'ArrowDown' ? 1 : -1;
    return { w: set({ ...e, selected: (e.selected + dir + list.length) % Math.max(1, list.length) }), ev: [chordEvent(chord, 'emoji.move')] };
  }
  if (is(chord, 'Enter')) {
    const pick = list[e.selected];
    if (pick === undefined) return { w, ev: [chordEvent(chord, 'emoji.none')] };
    const r = insertText(set(null), e.target, pick.char, profile);
    return { w: r.w, ev: [chordEvent(chord, 'emoji.insert'), fx('emoji.inserted', { detail: pick.char }), ...r.ev] };
  }
  if (is(chord, 'Backspace')) return { w: set({ ...e, query: e.query.slice(0, -1), selected: 0 }), ev: [chordEvent(chord, 'emoji.search')] };
  if (isPrintable(chord)) return { w: set({ ...e, query: e.query + chord.key, selected: 0 }), ev: [chordEvent(chord, 'type'), fx('emoji.search', { detail: e.query + chord.key })] };
  return null;
}

function launcherKeys(w: World, chord: Chord, profile: DesktopProfileId): R | null {
  const l = w.sys.launcher;
  if (l === null) return null;
  const set = (launcher: typeof l | null): World => ({ ...w, sys: { ...w.sys, launcher } });
  if (is(chord, 'Escape')) return { w: { ...set(null), overview: null }, ev: [chordEvent(chord, 'launcher.close'), fx('launcher.closed')] };
  if (is(chord, 'Enter')) {
    const app = launcherMatches(l.query.text, profile)[l.selected];
    if (app === undefined) return { w, ev: [chordEvent(chord, 'launcher.none'), fx('launcher.no-match', { detail: l.query.text })] };
    const r = launchApp(w, app, profile);
    return { w: r.w, ev: [chordEvent(chord, 'launcher.launch'), ...r.ev] };
  }
  if (is(chord, 'ArrowDown') || is(chord, 'ArrowUp')) {
    const n = Math.max(1, launcherMatches(l.query.text, profile).length);
    return { w: set({ ...l, selected: (l.selected + (chord.key === 'ArrowDown' ? 1 : -1) + n) % n }), ev: [chordEvent(chord, 'launcher.move')] };
  }
  const t = textAction(chord, profile);
  if (t !== null) {
    const e = editField(w, l.query, t.action, profile);
    return { w: { ...e.w, sys: { ...e.w.sys, launcher: { ...l, query: e.f, selected: 0 } } }, ev: [chordEvent(chord, t.id), ...e.ev, fx('launcher.query', { detail: e.f.text })] };
  }
  return null;
}

function overviewKeys(w: World, chord: Chord, profile: DesktopProfileId): R | null {
  const o = w.overview;
  if (o === null) return null;
  const n = o.windows.length;
  if (is(chord, 'Escape')) return { w: { ...w, overview: null }, ev: [chordEvent(chord, 'overview.close'), { type: 'overview-closed' }] };
  if (n > 0 && (is(chord, 'ArrowRight') || is(chord, 'ArrowLeft') || is(chord, 'ArrowDown') || is(chord, 'ArrowUp') || is(chord, 'Tab'))) {
    const dir = chord.key === 'ArrowLeft' || chord.key === 'ArrowUp' ? -1 : 1;
    const overviewIndex = (w.sys.overviewIndex + dir + n) % n;
    return { w: { ...w, sys: { ...w.sys, overviewIndex } }, ev: [chordEvent(chord, 'overview.move'), fx('overview.highlight', { detail: o.windows[overviewIndex] ?? '' })] };
  }
  if (is(chord, 'Enter') && n > 0) {
    const id = o.windows[w.sys.overviewIndex] ?? o.windows[0] ?? '';
    const r = activate({ ...w, overview: null }, id);
    return { w: r.w, ev: [chordEvent(chord, 'overview.choose'), { type: 'window-chosen', windowId: id }, { type: 'overview-closed' }, ...r.ev] };
  }
  // GNOME Activities: typing starts a search.
  if (profile === 'gnome' && o.kind === 'activities' && isPrintable(chord)) {
    const opened: World = { ...w, sys: { ...w.sys, launcher: { kind: 'activities', query: { ...w.sys.launcher?.query ?? emptyField(), text: '', anchor: 0, focus: 0 }, selected: 0 } } };
    return launcherKeys(opened, chord, profile);
  }
  return null;
}

function emptyField(): import('./types.ts').TextField {
  return { text: '', anchor: 0, focus: 0, undo: [], redo: [], clipboard: '', burst: false };
}

/* ------------------------------------------------------------------ text fields */

/** Editing chords of a text field (legacy table) or typing. Null when the chord is not text editing. */
function textAction(chord: Chord, profile: DesktopProfileId): { action: EditorAction; id: string; bindingId?: string } | null {
  const b = resolveChord(chord, profile, 'text-field');
  if (b !== undefined) {
    const a = b.action;
    if (a.type === 'find' || a.type === 'terminal-interrupt' || a.type === 'terminal-copy' || a.type === 'terminal-paste') return null;
    return { action: a, id: actionId(a), bindingId: b.id };
  }
  if (isPrintable(chord) || isLayoutCharacter(chord)) return { action: { type: 'type', text: chord.key }, id: 'type' };
  return null;
}

/**
 * A symbol produced through a layout level: AltGr (reported as Ctrl + Alt) on Windows/Linux, Option
 * on macOS (French: Option + Shift + L = |). Letters and digits with those modifiers stay chords.
 */
export function isLayoutCharacter(chord: Chord): boolean {
  if ([...chord.key].length !== 1 || /^[a-z0-9]$/i.test(chord.key)) return false;
  const m = chord.modifiers.filter((x) => x !== 'shift');
  const altOnly = m.length === 1 && m[0] === 'alt';
  const altGr = m.length === 2 && m.includes('ctrl') && m.includes('alt');
  return altOnly || altGr;
}

function fieldKeys(w: World, chord: Chord, profile: DesktopProfileId): R | null {
  const id = w.focusedWindowId;
  if (id === null) return null;
  const c = w.apps[id];
  if (c === undefined) return null;
  const t = textAction(chord, profile);

  if (c.kind === 'editor') {
    if (c.find !== null && c.find.focus !== 'doc') {
      const which = c.find.focus;
      if (is(chord, 'Escape')) return wrap(chord, 'find.close', editorCommand(w, id, 'find.close', profile));
      if (is(chord, 'Enter')) return wrap(chord, 'find.enter', editorCommand(w, id, 'find.enter', profile));
      if (is(chord, 'Enter', 'shift')) return wrap(chord, 'find.enter-prev', editorCommand(w, id, 'find.enter-prev', profile));
      if (is(chord, 'Tab') && c.find.replace !== null) return { w: setContent(w, id, { ...c, find: { ...c.find, focus: which === 'query' ? 'replace' : 'query' } }), ev: [chordEvent(chord, 'focus.next')] };
      if (t === null) return null;
      const f = which === 'query' ? c.find.query : c.find.replace;
      if (f === null) return null;
      const e = editField(w, f, t.action, profile);
      const find = which === 'query' ? { ...c.find, query: e.f, index: -1 } : { ...c.find, replace: e.f };
      return { w: setContent(e.w, id, { ...c, find }), ev: [chordEvent(chord, t.id, t.bindingId), ...e.ev] };
    }
    if (is(chord, 'Escape') && c.find !== null) return wrap(chord, 'find.close', editorCommand(w, id, 'find.close', profile));
    if (is(chord, 'Enter')) {
      const e = editField(w, c.doc, { type: 'type', text: '\n' }, profile);
      return { w: setContent(e.w, id, { ...c, doc: e.f }), ev: [chordEvent(chord, 'type'), ...e.ev] };
    }
    if (t === null) {
      // The legacy table binds Find (Cmd/Ctrl + F) for text fields.
      const b = resolveChord(chord, profile, 'text-field');
      if (b?.action.type === 'find') return wrap(chord, 'find.open', editorCommand(w, id, 'find.open', profile));
      return null;
    }
    const e = editField(w, c.doc, t.action, profile);
    const pasted = t.action.type === 'paste' && e.w.clipboard.text !== '';
    const marks = pasted && w.clipboard.rich && c.rich ? [...c.marks, w.clipboard.text] : c.marks;
    const extra: WorldEvent[] = pasted ? [fx(w.clipboard.rich && c.rich ? 'paste.rich' : 'paste.plain', { windowId: id })] : [];
    const next = setEditor(e.w, id, { ...c, doc: e.f, marks });
    return { w: next, ev: [chordEvent(chord, t.id, t.bindingId), ...e.ev, ...extra] };
  }

  if (c.kind === 'code') return codeKeys(w, id, chord, t, profile, (action) => chordEvent(chord, action, t?.bindingId));

  if (c.kind === 'browser' && c.devtools?.menu !== null && c.devtools?.menu !== undefined) {
    const named = (['Enter', 'Escape', 'ArrowUp', 'ArrowDown'] as const).find((k) => is(chord, k));
    const r = named !== undefined ? devtoolsMenuKeys(w, id, { name: named }, profile) : t !== null ? devtoolsMenuKeys(w, id, { edit: t.action }, profile) : null;
    if (r === null) return null;
    return { w: r.w, ev: [chordEvent(chord, named !== undefined ? `devtools.menu-${named}` : t?.id ?? 'type'), ...r.ev] };
  }

  if (c.kind === 'browser' && c.address !== null) {
    if (is(chord, 'Enter')) return wrap(chord, 'address.enter', browserCommand(w, id, 'address.enter', undefined, profile));
    if (is(chord, 'Escape') || is(chord, 'Tab')) return wrap(chord, 'address.escape', browserCommand(w, id, 'address.escape', undefined, profile));
    if (t === null) return null;
    const e = editField(w, c.address, t.action, profile);
    return { w: setContent(e.w, id, { ...c, address: e.f }), ev: [chordEvent(chord, t.id, t.bindingId), ...e.ev] };
  }

  if (c.kind === 'files' && c.renaming !== null) {
    if (is(chord, 'Enter')) return wrap(chord, 'rename.commit', filesCommand(w, id, 'rename.commit', profile));
    if (is(chord, 'Escape')) return wrap(chord, 'rename.cancel', filesCommand(w, id, 'rename.cancel', profile));
    if (t === null) return null;
    const e = editField(w, c.renaming, t.action, profile);
    return { w: setContent(e.w, id, { ...c, renaming: e.f }), ev: [chordEvent(chord, t.id, t.bindingId), ...e.ev] };
  }

  if (c.kind === 'terminal') {
    if (is(chord, 'Escape')) {
      const r = terminalEscape(w, id);
      if (r !== null) return { w: r.w, ev: [chordEvent(chord, 'term.escape'), ...r.ev] };
    }
    if (c.find !== null && is(chord, 'Enter')) return wrap(chord, 'term.find-enter', terminalCommand(w, id, 'term.find-enter', undefined, profile));
    // Readline and PSReadLine: plain arrows, Backspace, Delete, Home/End and typing edit the line.
    const plain: Readonly<Record<string, EditorAction>> = {
      ArrowLeft: { type: 'move', unit: 'char', dir: 'left' },
      ArrowRight: { type: 'move', unit: 'char', dir: 'right' },
      Backspace: { type: 'backspace' },
      Delete: { type: 'delete' },
      Home: { type: 'move', unit: 'line', dir: 'left' },
      End: { type: 'move', unit: 'line', dir: 'right' },
    };
    const a = chord.modifiers.length === 0 ? plain[chord.key] : undefined;
    const action: EditorAction | undefined = a ?? (isPrintable(chord) || isLayoutCharacter(chord) ? { type: 'type', text: chord.key } : undefined);
    if (action === undefined) return null;
    const r = terminalText(w, id, action, profile);
    if (r === null) return null;
    return { w: r.w, ev: [chordEvent(chord, action.type === 'type' ? 'type' : `term.${chord.key}`), ...r.ev] };
  }
  return null;
}

function wrap(chord: Chord, action: string, r: R | null): R | null {
  if (r === null) return null;
  return { w: r.w, ev: [chordEvent(chord, action), ...r.ev] };
}

/* ------------------------------------------------------------------ entry point */

export function stepKey(w: World, raw: Chord, profile: DesktopProfileId): R {
  if (w.sys.locked) return { w, ev: [chordEvent(raw, 'locked.ignored'), fx('screen.still-locked')] };

  const modal = dialogKeys(w, raw, profile) ?? menuKeys(w, raw, profile) ?? moveKeys(w, raw) ?? shotKeys(w, raw, profile) ?? switcherKeys(w, raw);
  if (modal !== null) return modal;

  const sysRaw = findWorldBinding(profile, 'system', raw);
  const chord = sysRaw !== undefined ? raw : translateFn(raw, profile);
  const overlay = emojiKeys(w, chord, profile) ?? launcherKeys(w, chord, profile) ?? overviewKeys(w, chord, profile);
  if (overlay !== null) return overlay;

  if (is(chord, 'Escape') && (w.sys.notifications !== null || w.sys.lookup !== null || w.contextMenu !== null)) {
    return { w: { ...w, sys: { ...w.sys, notifications: null, lookup: null }, contextMenu: null }, ev: [chordEvent(chord, 'overlay.close'), fx('overlay.closed')] };
  }

  // Sub-focused fields (address bar, rename, find bar) take Enter/Escape/typing before app bindings.
  const id = w.focusedWindowId;
  const c = id !== null ? w.apps[id] : undefined;
  const subFocus = (c?.kind === 'browser' && (c.address !== null || (c.devtools?.menu ?? null) !== null)) || (c?.kind === 'files' && c.renaming !== null) || (c?.kind === 'editor' && c.find !== null && c.find.focus !== 'doc') || (c?.kind === 'terminal' && c.find !== null) || (c?.kind === 'code' && codeHasOverlay(c));
  const overlayKey = c?.kind === 'code' || c?.kind === 'browser' ? is(chord, 'ArrowUp') || is(chord, 'ArrowDown') : false;
  if (subFocus && (is(chord, "Enter") || is(chord, "Escape") || isPrintable(chord) || isLayoutCharacter(chord) || is(chord, "Backspace") || overlayKey)) {
    const r = fieldKeys(w, chord, profile);
    if (r !== null) return r;
  }

  // A full-screen program in the terminal (vim, tmux) reads keys before the shell's line editor.
  if (c?.kind === 'terminal' && id !== null && sysRaw === undefined) {
    const r = programKeys(w, id, raw, profile);
    if (r !== null) return r;
  }

  const b = lookupBinding(w, chord, profile);
  if (b !== undefined) {
    const r = runCommand(w, b.command, b.arg, profile);
    if (r !== null) return { w: r.w, ev: [chordEvent(chord, b.command, b.id), ...r.ev] };
  }

  const r = fieldKeys(w, chord, profile);
  if (r !== null) return r;
  return { w, ev: [{ type: 'unbound', chord }] };
}

/** All modifiers released: commits an open app switcher (Command/Alt + Tab). */
export function stepRelease(w: World): R {
  if (w.sys.switcher === null) return { w, ev: [] };
  const r = commitSwitcher(w);
  return { w: r.w, ev: [fx('modifiers.released'), ...r.ev] };
}

export function chordOf(spec: string): Chord {
  return parseChord(spec);
}

export function keyToken(c: Chord): string {
  return chordKey(c);
}

export { launchApp };
