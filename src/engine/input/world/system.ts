/**
 * Window manager and shell commands of the simulated computer: switching apps and windows,
 * minimise/hide, maximise/full screen, snapping, overview, workspaces, launcher, lock, screenshots,
 * emoji picker, magnifier, menus, notifications, closing and quitting, new windows and tabs.
 * Every command is a pure function of the world; nothing reaches the learner's real system.
 */
import type { DesktopProfileId } from '../../shared/types.ts';
import { createEditor } from '../keyboard/editor.ts';
import { clampZoom, getWindow, slug, TITLE_BAR, type AppKind, type DesktopEvent, type DesktopWindow, type Rect } from '../trackpad/desktop.ts';
import { OVERVIEW_KIND } from '../trackpad/gestures.ts';
import { browserCommand, editField, editorCommand, filesCommand, fx, none, terminalCommand, type R } from './apps.ts';
import { allOrder, appName, buildContent, contentOf, defaultTitle, emptyTermTab, field, isDirty, itemsFor, setContent, stackOrder, workArea } from './create.ts';
import { NEW_TAB_URL } from './pages.ts';
import { codeCommand } from './code.ts';
import type { AppContent, AppContentSpec, Capture, DialogState, LauncherKind, MenuState, World, WorldEvent } from './types.ts';

/* ------------------------------------------------------------------ focus helpers */

function topZ(w: World): number {
  return Math.max(0, ...w.windows.map((x) => x.zIndex));
}

/** Bring a window back (un-minimise, un-hide, its workspace), raise and focus it. */
export function activate(w: World, id: string): { w: World; ev: WorldEvent[] } {
  const win = getWindow(w, id);
  if (win === undefined) return { w, ev: [] };
  const ev: WorldEvent[] = [];
  let next: World = w;
  if (win.workspace !== w.workspace) {
    ev.push({ type: 'workspace-changed', from: w.workspace, to: win.workspace });
    next = { ...next, workspace: win.workspace };
  }
  if (win.minimized === true || win.hidden === true) ev.push(fx('window.restored', { windowId: id }));
  const z = topZ(next) + 1;
  next = {
    ...next,
    windows: next.windows.map((x) => {
      if (x.id === id) return { ...x, zIndex: z, minimized: false, hidden: false, aside: false };
      // Unhiding an app brings back all its windows.
      if (win.hidden === true && x.app === win.app && x.hidden === true) return { ...x, hidden: false };
      return x;
    }),
    focusedWindowId: id,
  };
  if (next.sys.desktopShown) next = { ...next, sys: { ...next.sys, desktopShown: false }, windows: next.windows.map((x) => ({ ...x, aside: false })) };
  ev.push({ type: 'window-focused', windowId: id });
  return { w: next, ev };
}

/** Focus the topmost visible window (after a minimise/close), or nothing. */
export function focusTop(w: World): World {
  const top = stackOrder(w)[0];
  return { ...w, focusedWindowId: top?.id ?? null };
}

function focused(w: World): DesktopWindow | undefined {
  return w.focusedWindowId === null ? undefined : getWindow(w, w.focusedWindowId);
}

function patchWindow(w: World, id: string, f: (x: DesktopWindow) => DesktopWindow): World {
  return { ...w, windows: w.windows.map((x) => (x.id === id ? f(x) : x)) };
}

function noWindow(w: World): R {
  return none(w, 'no-focused-window');
}

/* ------------------------------------------------------------------ app switcher */

function switcherOrder(w: World, profile: DesktopProfileId): readonly string[] {
  const all = allOrder(w).filter((x) => x.aside !== true || w.sys.desktopShown);
  if (profile === 'macos' || profile === 'gnome') {
    // One entry per app, most recently used window first.
    const seen = new Set<AppKind>();
    const out: string[] = [];
    for (const x of all) if (!seen.has(x.app)) {
      seen.add(x.app);
      out.push(x.id);
    }
    return out;
  }
  return all.filter((x) => x.minimized !== true || profile === 'windows11' || profile === 'kde').map((x) => x.id);
}

function openSwitcher(w: World, profile: DesktopProfileId, dir: 1 | -1): R {
  if (w.sys.switcher !== null) {
    const n = w.sys.switcher.order.length;
    const index = (w.sys.switcher.index + dir + n) % Math.max(1, n);
    return { w: { ...w, sys: { ...w.sys, switcher: { ...w.sys.switcher, index } } }, ev: [fx('switcher.moved', { detail: w.sys.switcher.order[index] ?? '' })] };
  }
  const order = switcherOrder(w, profile);
  if (order.length < 2) return none(w, 'switcher.single-app');
  const index = dir === 1 ? 1 : order.length - 1;
  return { w: { ...w, sys: { ...w.sys, switcher: { kind: 'apps', order, index } } }, ev: [fx('switcher.opened', { detail: order[index] ?? '' })] };
}

export function commitSwitcher(w: World): R {
  const s = w.sys.switcher;
  if (s === null) return none(w);
  const id = s.order[s.index];
  const closed: World = { ...w, sys: { ...w.sys, switcher: null } };
  if (id === undefined) return none(closed);
  const r = activate(closed, id);
  return { w: r.w, ev: [...r.ev, fx('app.switched', { windowId: id, detail: getWindow(w, id)?.app ?? '' })] };
}

/* ------------------------------------------------------------------ window placement */

function setLayout(w: World, id: string, layout: DesktopWindow['layout'] | undefined, rect: Rect | undefined): World {
  return patchWindow(w, id, (x) => {
    const restore = x.restore ?? x.rect;
    if (layout === undefined) return { ...x, layout: undefined, rect: x.restore ?? x.rect, restore: undefined };
    return { ...x, layout, rect: rect ?? x.rect, restore };
  });
}

function half(profile: DesktopProfileId, side: 'left' | 'right'): Rect {
  const a = workArea(profile);
  const hw = Math.floor(a.w / 2);
  return side === 'left' ? { x: a.x, y: a.y, w: hw, h: a.h } : { x: a.x + hw, y: a.y, w: a.w - hw, h: a.h };
}

/** True when the window's title bar is fully reachable inside the work area. */
export function titleBarReachable(win: DesktopWindow, profile: DesktopProfileId): boolean {
  const a = workArea(profile);
  return win.rect.x >= a.x && win.rect.x + win.rect.w <= a.x + a.w && win.rect.y >= a.y && win.rect.y + TITLE_BAR <= a.y + a.h;
}

function centered(win: DesktopWindow, profile: DesktopProfileId): Rect {
  const a = workArea(profile);
  const wdt = Math.min(win.rect.w, a.w);
  const hgt = Math.min(win.rect.h, a.h);
  return { x: a.x + Math.round((a.w - wdt) / 2), y: a.y + Math.round((a.h - hgt) / 2), w: wdt, h: hgt };
}

/* ------------------------------------------------------------------ windows and tabs */

const NEW_RECT: Rect = { x: 140, y: 90, w: 600, h: 420 };

function defaultContent(app: AppKind, profile: DesktopProfileId): AppContentSpec | undefined {
  switch (app) {
    case 'editor':
      return { kind: 'editor', text: '', saved: false, hasFile: false };
    case 'terminal':
      return { kind: 'terminal', tabs: [{}] };
    case 'browser':
      return { kind: 'browser', tabs: [{ history: [NEW_TAB_URL] }] };
    case 'files':
      return { kind: 'files', path: profile === 'windows11' ? 'C:/Users/user' : profile === 'macos' ? '/Users/user' : '/home/user', tree: { [profile === 'windows11' ? 'C:/Users/user' : profile === 'macos' ? '/Users/user' : '/home/user']: [{ name: 'Documents', kind: 'folder' }, { name: 'Downloads', kind: 'folder' }, { name: 'Pictures', kind: 'folder' }] } };
    case 'notes':
      return { kind: 'notes' };
    case 'settings':
      return { kind: 'settings', panel: 'trackpad' };
    case 'viewer':
      return { kind: 'viewer', image: 'lake.jpg' };
    case 'code':
      return { kind: 'code', files: [{ name: 'README.md', text: '# lab\n' }] };
  }
}

/** Open a new window of an app (deterministic id from `seq`), cascaded from the focused one. */
export function openWindow(w: World, app: AppKind, profile: DesktopProfileId, content?: AppContent): { w: World; id: string } {
  const id = `${app}-${w.seq}`;
  const base = focused(w)?.rect ?? NEW_RECT;
  const a = workArea(profile);
  const rect: Rect = { x: Math.min(base.x + 30, a.x + a.w - 300), y: Math.min(base.y + 30, a.y + a.h - 200), w: base.w, h: base.h };
  const spec = defaultContent(app, profile);
  const c: AppContent | undefined = content ?? (spec !== undefined ? buildContent(spec, profile, id) : undefined);
  const labels = itemsFor(c);
  const win: DesktopWindow = {
    id,
    app,
    title: defaultTitle(app, c, profile),
    rect,
    zIndex: topZ(w) + 1,
    scroll: { x: 0, y: 0 },
    zoom: 1,
    contentHeight: Math.max(rect.h - TITLE_BAR, (labels?.length ?? 0) * 24),
    contentWidth: rect.w,
    workspace: w.workspace,
    ...(labels !== undefined ? { items: labels.map((label, k) => ({ id: slug(label), label, y: k * 24 })) } : {}),
  };
  const apps = c !== undefined ? { ...w.apps, [id]: c } : w.apps;
  return { w: { ...w, windows: [...w.windows, win], apps, focusedWindowId: id, seq: w.seq + 1 }, id };
}

function removeWindow(w: World, id: string): World {
  const apps = { ...w.apps };
  delete apps[id];
  return focusTop({ ...w, windows: w.windows.filter((x) => x.id !== id), apps, selection: w.selection?.windowId === id ? null : w.selection, contextMenu: w.contextMenu?.windowId === id ? null : w.contextMenu });
}

function unsavedDialog(w: World, id: string, then: string): World {
  const c = contentOf(w, id, 'editor');
  const dialog: DialogState = {
    id: 'unsaved',
    kind: 'unsaved',
    title: `Do you want to save the changes made to "${c?.name ?? 'Untitled'}"?`,
    controls: [
      { id: 'dont-save', kind: 'button', label: "Don't Save" },
      { id: 'cancel', kind: 'button', label: 'Cancel', cancel: true },
      { id: 'save', kind: 'button', label: 'Save', primary: true },
    ],
    focus: 2,
    result: null,
    name: null,
    windowId: id,
    then,
  };
  return { ...w, sys: { ...w.sys, dialog } };
}

export function closeWindow(w: World, id: string, force = false): R {
  const c = contentOf(w, id, 'editor');
  if (!force && c !== undefined && isDirty(c) && c.doc.text !== '') return { w: unsavedDialog(w, id, 'close'), ev: [fx('save.prompted', { windowId: id })] };
  return { w: removeWindow(w, id), ev: [fx('window.closed', { windowId: id, detail: getWindow(w, id)?.app ?? '' })] };
}

function quitApp(w: World, app: AppKind, profile: DesktopProfileId): R {
  const ids = w.windows.filter((x) => x.app === app).map((x) => x.id);
  const dirty = ids.find((id) => {
    const c = contentOf(w, id, 'editor');
    return c !== undefined && isDirty(c) && c.doc.text !== '';
  });
  if (dirty !== undefined) {
    const r = activate(w, dirty);
    return { w: unsavedDialog(r.w, dirty, 'quit'), ev: [...r.ev, fx('save.prompted', { windowId: dirty })] };
  }
  let next = w;
  for (const id of ids) next = removeWindow(next, id);
  return { w: next, ev: [fx('app.quit', { detail: app }), ...ids.map((id) => fx('window.closed', { windowId: id, detail: app }))] };
  void profile;
}

/* ------------------------------------------------------------------ launcher */

const APP_WORDS: Readonly<Record<AppKind, readonly string[]>> = {
  editor: ['text', 'editor', 'textedit', 'notepad', 'kate'],
  terminal: ['terminal', 'console', 'konsole', 'powershell', 'shell'],
  browser: ['browser', 'web', 'safari', 'edge', 'firefox'],
  files: ['files', 'finder', 'explorer', 'file explorer', 'dolphin', 'nautilus'],
  notes: ['notes', 'sticky notes', 'knotes'],
  settings: ['settings', 'system settings', 'preferences', 'control'],
  viewer: ['photos', 'preview', 'image viewer', 'gwenview', 'viewer'],
  code: ['code', 'code editor', 'ide'],
};

export function launcherMatches(query: string, profile: DesktopProfileId): readonly AppKind[] {
  const q = query.trim().toLowerCase();
  if (q === '') return [];
  const apps: AppKind[] = ['terminal', 'editor', 'browser', 'files', 'settings', 'notes', 'viewer', 'code'];
  return apps.filter((a) => [appName(a, profile).toLowerCase(), ...APP_WORDS[a]].some((n) => n.startsWith(q) || n.split(' ').some((part) => part.startsWith(q))));
}

function openLauncher(w: World, kind: LauncherKind): R {
  if (w.sys.launcher?.kind === kind) return { w: { ...w, sys: { ...w.sys, launcher: null } }, ev: [fx('launcher.closed')] };
  return { w: { ...w, sys: { ...w.sys, launcher: { kind, query: field(''), selected: 0 }, switcher: null, menu: null } }, ev: [fx('launcher.opened', { detail: kind })] };
}

export function launchApp(w: World, app: AppKind, profile: DesktopProfileId): R {
  const closed: World = { ...w, overview: null, sys: { ...w.sys, launcher: null } };
  const existing = allOrder(closed).find((x) => x.app === app) ?? closed.windows.find((x) => x.app === app);
  if (existing !== undefined) {
    const r = activate(closed, existing.id);
    return { w: r.w, ev: [...r.ev, fx('app.launched', { windowId: existing.id, detail: app })] };
  }
  const o = openWindow(closed, app, profile);
  return { w: o.w, ev: [fx('app.launched', { windowId: o.id, detail: app }), { type: 'window-focused', windowId: o.id }] };
}

/* ------------------------------------------------------------------ screenshots */

function capture(w: World, kind: Capture['kind'], profile: DesktopProfileId, toClipboard: boolean): R {
  const n = w.sys.captures.length + 1;
  const file = toClipboard ? null : profile === 'macos' ? `Screenshot ${n}.png` : profile === 'windows11' ? `Screenshot (${n}).png` : `Screenshot-${n}.png`;
  const folder = toClipboard ? null : profile === 'macos' ? 'Desktop' : 'Pictures/Screenshots';
  const c: Capture = { id: `shot-${n}`, kind, file, folder, clipboard: toClipboard, windowId: kind === 'window' ? w.focusedWindowId : null };
  const sys = { ...w.sys, shot: null, captures: [...w.sys.captures, c], desktopFiles: folder === 'Desktop' && file !== null ? [...w.sys.desktopFiles, file] : w.sys.desktopFiles };
  return { w: { ...w, sys }, ev: [fx(toClipboard ? 'screenshot.copied' : 'screenshot.saved', { detail: kind })] };
}

export function captureShot(w: World, profile: DesktopProfileId): R {
  const s = w.sys.shot;
  if (s === null) return none(w);
  const kind: Capture['kind'] = s.mode === 'window' ? 'window' : s.mode === 'full' ? 'full' : 'region';
  return capture(w, kind, profile, s.to === 'clipboard');
}

/* ------------------------------------------------------------------ menus */

function menusFor(w: World, profile: DesktopProfileId): MenuState['menus'] {
  const win = focused(w);
  const app = win?.app;
  const file = { title: 'File', items: [{ label: 'New Window', command: 'window.new' }, { label: 'Save', command: 'doc.save' }, { label: 'Close', command: 'window.close-tab' }] };
  const edit = { title: 'Edit', items: [{ label: 'Undo', command: 'edit.undo' }, { label: 'Copy', command: 'edit.copy' }, { label: 'Paste', command: 'edit.paste' }, { label: 'Find…', command: 'find.open' }] };
  const view =
    app === 'files'
      ? { title: 'View', items: [{ label: profile === 'windows11' ? 'Show > Hidden items' : 'Show Hidden Files', command: 'files.hidden' }, { label: 'Reload', command: 'noop' }] }
      : { title: 'View', items: [{ label: 'Zoom In', command: 'zoom.in' }, { label: 'Zoom Out', command: 'zoom.out' }, { label: 'Actual Size', command: 'zoom.reset' }] };
  const help = { title: 'Help', items: [{ label: `${app !== undefined ? appName(app, profile) : 'App'} Help`, command: 'noop' }] };
  return [file, edit, view, help];
}

function windowMenu(profile: DesktopProfileId): MenuState['menus'] {
  const items = [
    { label: 'Restore', command: 'window.restore', key: 'r' },
    { label: 'Move', command: 'window.move-mode', key: 'm' },
    { label: 'Minimize', command: 'window.minimize', key: 'n' },
    { label: 'Maximize', command: 'window.maximize', key: 'x' },
    { label: 'Close', command: 'window.close', key: 'c' },
  ];
  return [{ title: profile === 'kde' ? 'Window' : 'Window menu', items }];
}

function contextMenuFor(w: World): MenuState['menus'] {
  const win = focused(w);
  if (win?.app === 'files') return [{ title: 'Context', items: [{ label: 'Open', command: 'files.open' }, { label: 'Rename', command: 'files.rename' }, { label: 'Copy', command: 'noop' }] }];
  return [{ title: 'Context', items: [{ label: 'Cut', command: 'edit.cut' }, { label: 'Copy', command: 'edit.copy' }, { label: 'Paste', command: 'edit.paste' }, { label: 'Select All', command: 'edit.select-all' }] }];
}

function openMenu(w: World, kind: MenuState['kind'], menus: MenuState['menus']): R {
  const menu: MenuState = { kind, windowId: w.focusedWindowId, menus, menu: 0, item: 0 };
  const ev: WorldEvent[] = [fx('menu.opened', { detail: kind })];
  if (kind === 'context') {
    ev.push(fx('context-menu.opened', { ...(w.focusedWindowId !== null ? { windowId: w.focusedWindowId } : {}) }));
    const sel = w.selection;
    if (sel !== null && sel.windowId === w.focusedWindowId) {
      const desk: DesktopEvent = { type: 'context-menu', windowId: sel.windowId, itemId: sel.itemId, items: menus[0]?.items.map((i) => i.label) ?? [] };
      ev.push(desk);
      return { w: { ...w, sys: { ...w.sys, menu }, contextMenu: { windowId: sel.windowId, itemId: sel.itemId, items: desk.items } }, ev };
    }
  }
  return { w: { ...w, sys: { ...w.sys, menu } }, ev };
}

/* ------------------------------------------------------------------ editor helpers for menu items */

function editorEdit(w: World, action: 'undo' | 'copy' | 'paste' | 'cut' | 'selectAll', profile: DesktopProfileId): R {
  const id = w.focusedWindowId;
  const c = contentOf(w, id, 'editor');
  if (c === undefined || id === null) return none(w);
  const r = editField(w, c.doc, { type: action }, profile);
  return { w: setContent(r.w, id, { ...c, doc: r.f }), ev: r.ev };
}

/* ------------------------------------------------------------------ the command table */

/** Run a world command (from a binding, a menu item or a gesture). Unknown → null. */
export function runCommand(w: World, cmd: string, arg: number | undefined, profile: DesktopProfileId): R | null {
  const win = focused(w);
  const id = win?.id ?? null;
  const closeOverlays = (x: World): World => ({ ...x, sys: { ...x.sys, menu: null, launcher: null, notifications: null, lookup: null } });

  switch (cmd) {
    case 'noop':
      return none(w);
    /* ---------- switching */
    case 'app.switch-next':
      return openSwitcher(w, profile, 1);
    case 'app.switch-prev':
      return openSwitcher(w, profile, -1);
    case 'app.cycle-windows': {
      if (win === undefined) return noWindow(w);
      const same = allOrder(w).filter((x) => x.app === win.app && x.id !== win.id && x.minimized !== true);
      const next = same[0];
      if (next === undefined) return none(w, 'app.single-window');
      // The front window goes to the back of the app's windows, so repeated presses visit them all.
      const low = Math.min(...w.windows.filter((x) => x.app === win.app).map((x) => x.zIndex)) - 1;
      const r = activate(patchWindow(w, win.id, (x) => ({ ...x, zIndex: low })), next.id);
      return { w: r.w, ev: [...r.ev, fx('app-window.cycled', { windowId: next.id, detail: win.app })] };
    }
    case 'window.send-back': {
      if (win === undefined) return noWindow(w);
      const low = Math.min(...w.windows.map((x) => x.zIndex)) - 1;
      const sent = focusTop(patchWindow(w, win.id, (x) => ({ ...x, zIndex: low })));
      const top = sent.focusedWindowId;
      return { w: sent, ev: [fx('window.sent-back', { windowId: win.id }), ...(top !== null ? [{ type: 'window-focused', windowId: top } as WorldEvent, fx('app-window.cycled', { windowId: top, detail: getWindow(sent, top)?.app ?? '' })] : [])] };
    }
    /* ---------- desktop */
    case 'desktop.toggle':
    case 'desktop.peek': {
      if (w.sys.desktopShown) {
        const back: World = { ...w, sys: { ...w.sys, desktopShown: false }, windows: w.windows.map((x) => ({ ...x, aside: false })) };
        return { w: focusTop(back), ev: [fx('desktop.restored')] };
      }
      const aside: World = { ...w, sys: { ...w.sys, desktopShown: true }, windows: w.windows.map((x) => (x.workspace === w.workspace ? { ...x, aside: true } : x)), focusedWindowId: null };
      return { w: aside, ev: [fx('desktop.shown', { detail: cmd === 'desktop.peek' ? 'peek' : 'toggle' })] };
    }
    case 'desktop.minimize-all': {
      const ids = stackOrder(w).map((x) => x.id);
      const next: World = { ...w, windows: w.windows.map((x) => (ids.includes(x.id) ? { ...x, minimized: true } : x)), focusedWindowId: null };
      return { w: next, ev: [fx('desktop.shown', { detail: 'minimize-all' }), ...ids.map((x) => fx('window.minimized', { windowId: x }))] };
    }
    /* ---------- minimise / hide */
    case 'window.minimize': {
      if (win === undefined) return noWindow(w);
      return { w: focusTop(closeOverlays(patchWindow(w, win.id, (x) => ({ ...x, minimized: true })))), ev: [fx('window.minimized', { windowId: win.id })] };
    }
    case 'app.hide': {
      if (win === undefined) return noWindow(w);
      const next = focusTop({ ...w, windows: w.windows.map((x) => (x.app === win.app ? { ...x, hidden: true } : x)) });
      return { w: next, ev: [fx('app.hidden', { detail: win.app })] };
    }
    case 'window.restore-or-minimize': {
      if (win === undefined) return noWindow(w);
      if (win.layout !== undefined) return { w: setLayout(w, win.id, undefined, undefined), ev: [fx('window.restored', { windowId: win.id })] };
      return runCommand(w, 'window.minimize', undefined, profile);
    }
    case 'windows.minimize-others': {
      if (win === undefined) return noWindow(w);
      const others = stackOrder(w).filter((x) => x.id !== win.id).map((x) => x.id);
      return { w: { ...w, windows: w.windows.map((x) => (others.includes(x.id) ? { ...x, minimized: true } : x)) }, ev: others.map((x) => fx('window.minimized', { windowId: x })) };
    }
    /* ---------- maximise / full screen / snap */
    case 'window.maximize': {
      if (win === undefined) return noWindow(w);
      if (win.layout === 'maximized') {
        // KWin "Maximize Window" toggles; Windows and GNOME leave a maximised window as it is.
        if (profile === 'kde') return { w: setLayout(w, win.id, undefined, undefined), ev: [fx('window.restored', { windowId: win.id })] };
        return none(w, 'window.already-maximized');
      }
      return { w: setLayout(w, win.id, 'maximized', workArea(profile)), ev: [fx('window.maximized', { windowId: win.id })] };
    }
    case 'window.fill': {
      if (win === undefined) return noWindow(w);
      return { w: setLayout(w, win.id, 'maximized', workArea(profile)), ev: [fx('window.maximized', { windowId: win.id, detail: 'fill' })] };
    }
    case 'window.fullscreen': {
      if (win === undefined) return noWindow(w);
      if (win.layout === 'fullscreen') return { w: setLayout(w, win.id, undefined, undefined), ev: [fx('window.fullscreen-exited', { windowId: win.id })] };
      return { w: setLayout(w, win.id, 'fullscreen', { x: 0, y: 0, w: w.stage.w, h: w.stage.h }), ev: [fx('window.fullscreen', { windowId: win.id })] };
    }
    case 'window.restore': {
      if (win === undefined) return noWindow(w);
      if (win.layout === undefined) return none(w, 'window.not-maximized');
      return { w: setLayout(w, win.id, undefined, undefined), ev: [fx('window.restored', { windowId: win.id })] };
    }
    case 'window.snap-left':
    case 'window.snap-right': {
      if (win === undefined) return noWindow(w);
      const side = cmd === 'window.snap-left' ? 'left' : 'right';
      return { w: closeOverlays(setLayout(w, win.id, side, half(profile, side))), ev: [fx('window.snapped', { windowId: win.id, detail: side })] };
    }
    case 'window.tile-left-right': {
      if (win === undefined) return noWindow(w);
      const other = stackOrder(w).find((x) => x.id !== win.id);
      let next = setLayout(w, win.id, 'left', half(profile, 'left'));
      const ev: WorldEvent[] = [fx('window.snapped', { windowId: win.id, detail: 'left' })];
      if (other !== undefined) {
        next = setLayout(next, other.id, 'right', half(profile, 'right'));
        ev.push(fx('window.snapped', { windowId: other.id, detail: 'right' }));
      }
      return { w: next, ev };
    }
    case 'snap.layouts': {
      if (win === undefined) return noWindow(w);
      return openMenu(w, 'snap', [{ title: 'Snap layouts', items: [{ label: 'Left half', command: 'window.snap-left', key: '1' }, { label: 'Right half', command: 'window.snap-right', key: '2' }] }]);
    }
    case 'window.center':
    case 'window.to-this-display': {
      if (win === undefined) return noWindow(w);
      return { w: closeOverlays(patchWindow(w, win.id, (x) => ({ ...x, rect: centered(x, profile), layout: undefined }))), ev: [fx('window.recovered', { windowId: win.id, detail: cmd })] };
    }
    case 'window.move-mode': {
      if (win === undefined) return noWindow(w);
      return { w: { ...closeOverlays(w), sys: { ...w.sys, menu: null, moveMode: { windowId: win.id, from: win.rect } } }, ev: [fx('move.started', { windowId: win.id })] };
    }
    /* ---------- overview, workspaces */
    case 'overview.toggle': {
      if (w.overview !== null) return { w: { ...w, overview: null, sys: { ...w.sys, launcher: null } }, ev: [{ type: 'overview-closed' }] };
      const windows = stackOrder(w).map((x) => x.id);
      return { w: { ...closeOverlays(w), overview: { kind: OVERVIEW_KIND[profile], windows }, sys: { ...w.sys, overviewIndex: 0, menu: null, launcher: null } }, ev: [{ type: 'overview-opened', kind: OVERVIEW_KIND[profile], windows }] };
    }
    case 'app-expose': {
      if (w.overview !== null) return { w: { ...w, overview: null }, ev: [{ type: 'overview-closed' }] };
      if (win === undefined) return noWindow(w);
      const windows = allOrder(w).filter((x) => x.app === win.app).map((x) => x.id);
      return { w: { ...w, overview: { kind: 'app-expose', windows }, sys: { ...w.sys, overviewIndex: 0 } }, ev: [{ type: 'overview-opened', kind: 'app-expose', windows }, fx('app-expose.opened', { detail: win.app })] };
    }
    case 'workspace.prev':
    case 'workspace.next':
    case 'workspace.goto': {
      const to = cmd === 'workspace.goto' ? (arg ?? 1) - 1 : w.workspace + (cmd === 'workspace.next' ? 1 : -1);
      if (to < 0 || to >= w.workspaceCount) return none(w, 'workspace.none-in-that-direction');
      if (to === w.workspace) return none(w, 'workspace.already-there');
      const top = [...w.windows].filter((x) => x.workspace === to && x.minimized !== true && x.hidden !== true).sort((a, b) => b.zIndex - a.zIndex)[0];
      const ev: WorldEvent[] = [{ type: 'workspace-changed', from: w.workspace, to }];
      if (top !== undefined) ev.push({ type: 'window-focused', windowId: top.id });
      return { w: { ...w, workspace: to, overview: null, focusedWindowId: top?.id ?? null }, ev };
    }
    case 'workspace.new': {
      const to = w.workspaceCount;
      return { w: { ...w, workspaceCount: to + 1, workspace: to, focusedWindowId: null, overview: null }, ev: [fx('workspace.created'), { type: 'workspace-changed', from: w.workspace, to }] };
    }
    case 'workspace.close': {
      if (w.workspaceCount <= 1) return none(w, 'workspace.last');
      const gone = w.workspace;
      const to = Math.max(0, gone - 1);
      const windows = w.windows.map((x) => (x.workspace === gone ? { ...x, workspace: to } : x.workspace > gone ? { ...x, workspace: x.workspace - 1 } : x));
      return { w: focusTop({ ...w, windows, workspaceCount: w.workspaceCount - 1, workspace: to }), ev: [fx('workspace.closed'), { type: 'workspace-changed', from: gone, to }] };
    }
    /* ---------- launcher, lock, screenshots, emoji, magnifier */
    case 'launcher.spotlight':
      return openLauncher(w, 'spotlight');
    case 'launcher.start':
      return openLauncher(w, 'start');
    case 'launcher.search':
      return openLauncher(w, 'search');
    case 'launcher.run':
      return openLauncher(w, 'run');
    case 'launcher.apps':
      return openLauncher(w, 'app-grid');
    case 'launcher.krunner':
      return openLauncher(w, 'krunner');
    case 'launcher.kickoff':
      return openLauncher(w, 'kickoff');
    case 'screen.lock':
      return { w: { ...closeOverlays(w), sys: { ...w.sys, locked: true, switcher: null, menu: null, launcher: null } }, ev: [fx('screen.locked')] };
    case 'screenshot.full':
      return capture(w, 'full', profile, false);
    case 'screenshot.window':
      return capture(w, 'window', profile, profile === 'windows11');
    case 'screenshot.region':
      return { w: { ...w, sys: { ...w.sys, shot: { mode: 'region', to: profile === 'windows11' ? 'clipboard' : 'file' } } }, ev: [fx('screenshot.selecting', { detail: 'region' })] };
    case 'screenshot.toolbar':
    case 'screenshot.ui':
      return { w: { ...w, sys: { ...w.sys, shot: { mode: cmd === 'screenshot.toolbar' ? 'toolbar' : 'ui', to: 'file' } } }, ev: [fx('screenshot.selecting', { detail: 'ui' })] };
    case 'emoji.open': {
      const target = w.focusedWindowId;
      return { w: { ...w, sys: { ...w.sys, emoji: { query: '', selected: 0, target } } }, ev: [fx('emoji.opened')] };
    }
    case 'magnify.toggle': {
      const to = w.sys.magnifier > 1 ? 1 : 2;
      return { w: { ...w, sys: { ...w.sys, magnifier: to } }, ev: [fx('magnifier.changed', { detail: String(to) })] };
    }
    case 'magnify.in':
    case 'magnify.out':
    case 'magnify.off': {
      const to = cmd === 'magnify.off' ? 1 : Math.max(1, Math.min(8, w.sys.magnifier + (cmd === 'magnify.in' ? 1 : -1)));
      return { w: { ...w, sys: { ...w.sys, magnifier: to } }, ev: [fx('magnifier.changed', { detail: String(to) })] };
    }
    /* ---------- menus, notifications */
    case 'menu.bar':
      if (w.sys.menu?.kind === 'bar') return { w: { ...w, sys: { ...w.sys, menu: null } }, ev: [fx('menu.closed')] };
      if (win === undefined) return noWindow(w);
      return openMenu(w, 'bar', menusFor(w, profile));
    case 'menu.window':
      if (win === undefined) return noWindow(w);
      return openMenu(w, 'window', windowMenu(profile));
    case 'context-menu':
      if (win === undefined) return noWindow(w);
      return openMenu(w, 'context', contextMenuFor(w));
    case 'notifications.toggle':
    case 'widgets.toggle': {
      const kind = cmd === 'notifications.toggle' ? 'notifications' : 'widgets';
      if (w.sys.notifications === kind) return { w: { ...w, sys: { ...w.sys, notifications: null } }, ev: [fx('notifications.closed')] };
      return { w: { ...w, sys: { ...w.sys, notifications: kind } }, ev: [fx(kind === 'notifications' ? 'notifications.opened' : 'widgets.opened')] };
    }
    /* ---------- close, quit, new */
    case 'window.close':
      if (win === undefined) return noWindow(w);
      if (profile !== 'macos' && w.windows.filter((x) => x.app === win.app).length === 1) {
        const r = closeWindow(w, win.id);
        return r.w.sys.dialog !== null ? r : { w: r.w, ev: [...r.ev, fx('app.quit', { detail: win.app })] };
      }
      return closeWindow(w, win.id);
    case 'window.close-tab': {
      if (win === undefined) return noWindow(w);
      if (win.app === 'browser') {
        const r = browserCommand(w, win.id, 'window.close-tab', undefined, profile);
        if (r !== null) return r;
      }
      if (win.app === 'terminal') {
        const t = contentOf(w, win.id, 'terminal');
        if (t !== undefined && t.tabs.length > 1) {
          const tabs = t.tabs.filter((_, i) => i !== t.active);
          return { w: setContent(w, win.id, { ...t, tabs, active: Math.min(t.active, tabs.length - 1), find: null }), ev: [fx('tab.closed', { windowId: win.id })] };
        }
      }
      return closeWindow(w, win.id);
    }
    case 'app.close-all': {
      if (win === undefined) return noWindow(w);
      let next = w;
      const ev: WorldEvent[] = [];
      for (const x of w.windows.filter((y) => y.app === win.app)) {
        const r = closeWindow(next, x.id);
        next = r.w;
        ev.push(...r.ev);
        if (next.sys.dialog !== null) break;
      }
      return { w: next, ev };
    }
    case 'app.quit':
      if (win === undefined) return noWindow(w);
      return quitApp(w, win.app, profile);
    case 'window.new': {
      if (win === undefined) return noWindow(w);
      const o = openWindow(w, win.app, profile);
      return { w: o.w, ev: [fx('window.opened', { windowId: o.id, detail: win.app }), { type: 'window-focused', windowId: o.id }] };
    }
    case 'tab.new': {
      if (win === undefined) return noWindow(w);
      if (win.app === 'terminal') {
        const t = contentOf(w, win.id, 'terminal');
        if (t === undefined) return none(w);
        const tab = emptyTermTab(`${win.id}-t${w.seq}`, t.shell === 'pwsh' ? 'PowerShell' : t.shell);
        return { w: { ...setContent(w, win.id, { ...t, tabs: [...t.tabs, tab], active: t.tabs.length, find: null }), seq: w.seq + 1 }, ev: [fx('tab.opened', { windowId: win.id, detail: String(t.tabs.length + 1) })] };
      }
      return browserCommand(w, win.id, 'tab.new', undefined, profile) ?? none(w, 'tab.not-supported');
    }
    case 'browser.private': {
      const content = buildContent({ kind: 'browser', tabs: [{ history: [NEW_TAB_URL] }], private: true }, profile, `browser-${w.seq}`);
      const o = openWindow(w, 'browser', profile, content);
      return { w: o.w, ev: [fx('private.opened', { windowId: o.id }), { type: 'window-focused', windowId: o.id }] };
    }
    /* ---------- app zoom */
    case 'zoom.in':
    case 'zoom.out':
    case 'zoom.reset': {
      if (win === undefined) return noWindow(w);
      const to = cmd === 'zoom.reset' ? 1 : clampZoom(win.zoom * (cmd === 'zoom.in' ? 1.25 : 0.8));
      return { w: patchWindow(w, win.id, (x) => ({ ...x, zoom: to })), ev: [{ type: 'zoomed', windowId: win.id, from: win.zoom, to }, fx('app.zoomed', { windowId: win.id, detail: String(to) })] };
    }
    /* ---------- edit items from menus */
    case 'edit.undo':
      return editorEdit(w, 'undo', profile);
    case 'edit.copy':
      return editorEdit(w, 'copy', profile);
    case 'edit.cut':
      return editorEdit(w, 'cut', profile);
    case 'edit.paste':
      return editorEdit(w, 'paste', profile);
    case 'edit.select-all':
      return editorEdit(w, 'selectAll', profile);
    default:
      break;
  }
  if (id === null) return null;
  return editorCommand(w, id, cmd, profile) ?? codeCommand(w, id, cmd, profile) ?? terminalCommand(w, id, cmd, arg, profile) ?? browserCommand(w, id, cmd, arg, profile) ?? filesCommand(w, id, cmd, profile);
}

/** Text field used by emoji insertion. */
export function insertText(w: World, windowId: string | null, text: string, profile: DesktopProfileId): R {
  const c = contentOf(w, windowId, 'editor');
  if (c === undefined || windowId === null) return none(w, 'emoji.no-text-field');
  const r = editField(w, c.doc, { type: 'type', text }, profile);
  return { w: setContent(r.w, windowId, { ...c, doc: { ...r.f, burst: false } }), ev: r.ev };
}

export const EMOJI: readonly { readonly char: string; readonly name: string }[] = [
  { char: '😀', name: 'grinning face smile' },
  { char: '👍', name: 'thumbs up ok' },
  { char: '🎉', name: 'party popper celebrate' },
  { char: '✅', name: 'check mark done' },
  { char: '❤️', name: 'red heart love' },
  { char: '🔥', name: 'fire' },
  { char: '☕', name: 'hot beverage coffee' },
  { char: '🚀', name: 'rocket launch' },
];

export function emojiMatches(query: string): readonly { readonly char: string; readonly name: string }[] {
  const q = query.trim().toLowerCase();
  return q === '' ? EMOJI : EMOJI.filter((e) => e.name.split(' ').some((part) => part.startsWith(q)));
}

export { createEditor };
