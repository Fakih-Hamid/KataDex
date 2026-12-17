/**
 * Building a world from a compact spec, plus small shared helpers (profile names, work areas,
 * text fields, window/app lookups). Pure functions only.
 */
import type { DesktopProfileId } from '../../shared/types.ts';
import { createEditor, type EditorSnapshot } from '../keyboard/editor.ts';
import { createDesktop, getWindow, slug, updateWindow, type AppKind, type DesktopWindow, type Rect } from '../trackpad/desktop.ts';
import { DEFAULT_OPTIONS } from '../trackpad/gestures.ts';
import { pageFor } from './pages.ts';
import type {
  AppContent,
  AppContentSpec,
  BrowserContent,
  CodeContent,
  DevToolsState,
  TermTabSpec,
  TmuxPane,
  TmuxSpec,
  TmuxState,
  VimState,
  EditorContent,
  FilesContent,
  PadSettings,
  ShellFlavour,
  SystemState,
  TermTab,
  TerminalContent,
  TextField,
  World,
  WorldSpec,
} from './types.ts';

export const STAGE = { w: 1000, h: 700 } as const;

/** Usable desktop area per profile (menu bar, Dock, taskbar, panels excluded). */
export function workArea(profile: DesktopProfileId): Rect {
  switch (profile) {
    case 'macos':
      return { x: 0, y: 24, w: 1000, h: 600 };
    case 'windows11':
      return { x: 0, y: 0, w: 1000, h: 652 };
    case 'gnome':
      return { x: 0, y: 26, w: 1000, h: 674 };
    case 'kde':
      return { x: 0, y: 0, w: 1000, h: 656 };
  }
}

export function shellOf(profile: DesktopProfileId): ShellFlavour {
  return profile === 'macos' ? 'zsh' : profile === 'windows11' ? 'pwsh' : 'bash';
}

export function promptOf(shell: ShellFlavour): string {
  switch (shell) {
    case 'zsh':
      return 'user@lab ~ % ';
    case 'bash':
      return 'user@lab:~$ ';
    case 'pwsh':
      return 'PS C:\\Users\\user> ';
  }
}

/** Product names of the simulated apps on each platform (titles only; behaviour comes from bindings). */
export function appName(app: AppKind, profile: DesktopProfileId): string {
  const names: Readonly<Record<DesktopProfileId, Readonly<Record<AppKind, string>>>> = {
    macos: { editor: 'TextEdit', terminal: 'Terminal', browser: 'Safari', files: 'Finder', notes: 'Notes', settings: 'System Settings', viewer: 'Preview', code: 'Code editor' },
    windows11: { editor: 'Notepad', terminal: 'Terminal', browser: 'Edge', files: 'File Explorer', notes: 'Sticky Notes', settings: 'Settings', viewer: 'Photos', code: 'Code editor' },
    gnome: { editor: 'Text Editor', terminal: 'Terminal', browser: 'Firefox', files: 'Files', notes: 'Notes', settings: 'Settings', viewer: 'Image Viewer', code: 'Code editor' },
    kde: { editor: 'Kate', terminal: 'Konsole', browser: 'Firefox', files: 'Dolphin', notes: 'KNotes', settings: 'System Settings', viewer: 'Gwenview', code: 'Code editor' },
  };
  return names[profile][app];
}

export const DEVTOOLS_CLOSED: DevToolsState = { panel: 'elements', picker: false, menu: null, device: false, javascript: true, focused: true };

export const DEFAULT_SETTINGS: PadSettings = {
  tapToClick: true,
  pointerSpeed: 5,
  naturalScrolling: true,
  threeFingerDrag: false,
  inertia: true,
  missionControlFingers: 3,
  zoomWithModifier: false,
  keyboardNavigation: true,
};

export const EMPTY_SYSTEM: SystemState = {
  locked: false,
  desktopShown: false,
  launcher: null,
  switcher: null,
  overviewIndex: 0,
  notifications: null,
  emoji: null,
  shot: null,
  captures: [],
  magnifier: 1,
  menu: null,
  moveMode: null,
  dialog: null,
  lookup: null,
  desktopFiles: [],
  snapLayouts: false,
};

/** A text field whose whole content is selected (what focusing an address bar does). */
export function fieldAllSelected(text: string): TextField {
  return createEditor(text, text.length, 0);
}

export function field(text: string, caret: number = text.length, anchor: number = caret): TextField {
  return createEditor(text, caret, anchor);
}

function snapshotAtEnd(text: string): EditorSnapshot {
  return { text, anchor: text.length, focus: text.length };
}

/** A vim buffer opened on `text` (an empty file is one empty line). */
export function openVim(file: string, text: string, opts: { saved?: string; commit?: boolean; row?: number; col?: number; mode?: 'normal' | 'insert' } = {}): VimState {
  const lines = text.split('\n');
  return {
    file,
    lines,
    saved: (opts.saved ?? text).split('\n'),
    row: Math.min(opts.row ?? 0, lines.length - 1),
    col: opts.col ?? 0,
    mode: opts.mode ?? 'normal',
    cmd: '',
    pending: '',
    register: null,
    undo: [],
    redo: [],
    message: `"${file}" ${String(lines.length)}L`,
    lastSearch: '',
    commit: opts.commit ?? false,
    writes: 0,
    exit: null,
  };
}

/** A tmux session from its compact spec: each window's first pane split in the given directions. */
export function tmuxFromSpec(spec: TmuxSpec): TmuxState {
  const windows = (spec.windows ?? [[]]).map((splits) => {
    let panes: TmuxPane[] = [{ id: 0, x: 0, y: 0, w: 1, h: 1 }];
    let active = 0;
    for (const d of splits) {
      const r = splitPane(panes, active, d);
      panes = r.panes;
      active = r.active;
    }
    return { name: 'bash', panes, active };
  });
  return { session: spec.session, windows, active: spec.active ?? 0, prefix: false, copy: null, peak: 0, seq: 10 };
}

/** Split pane `index`: 'h' halves it side by side (tmux `%`), 'v' stacks the halves (tmux `"`). The new pane becomes active. */
export function splitPane(panes: readonly TmuxPane[], index: number, dir: 'h' | 'v'): { panes: TmuxPane[]; active: number } {
  const p = panes[index];
  if (p === undefined) return { panes: [...panes], active: index };
  const id = Math.max(...panes.map((x) => x.id)) + 1;
  const a: TmuxPane = dir === 'h' ? { ...p, w: p.w / 2 } : { ...p, h: p.h / 2 };
  const b: TmuxPane = dir === 'h' ? { id, x: p.x + p.w / 2, y: p.y, w: p.w / 2, h: p.h } : { id, x: p.x, y: p.y + p.h / 2, w: p.w, h: p.h / 2 };
  const next = [...panes.slice(0, index), a, b, ...panes.slice(index + 1)];
  return { panes: next, active: index + 1 };
}

function newTab(id: string, spec: TermTabSpec): TermTab {
  const line = spec.line ?? '';
  return {
    id,
    title: spec.title ?? 'bash',
    line: field(line, spec.cursor ?? line.length),
    output: spec.output ?? [],
    history: spec.history ?? [],
    running: spec.running ?? null,
    search: null,
    exited: false,
    selection: spec.selection ?? null,
    tabPresses: 0,
    cycle: null,
    historyIndex: -1,
    clears: 0,
    vim: spec.vim !== undefined ? openVim(spec.vim.file, spec.vim.text, spec.vim) : null,
    lastVim: null,
    tmux: spec.tmux !== undefined ? tmuxFromSpec(spec.tmux) : null,
  };
}

export function emptyTermTab(id: string, title: string): TermTab {
  return newTab(id, { title });
}

export function buildContent(spec: AppContentSpec, profile: DesktopProfileId, idBase: string): AppContent {
  switch (spec.kind) {
    case 'editor': {
      const doc = createEditor(spec.text, spec.caret ?? spec.text.length, spec.anchor ?? spec.caret ?? spec.text.length);
      const withStacks = {
        ...doc,
        undo: (spec.undo ?? []).map(snapshotAtEnd),
        redo: (spec.redo ?? []).map(snapshotAtEnd),
      };
      const c: EditorContent = {
        kind: 'editor',
        name: spec.name ?? 'Untitled',
        hasFile: spec.hasFile ?? spec.name !== undefined,
        savedText: spec.saved === false ? '' : spec.text,
        doc: withStacks,
        rich: spec.rich ?? false,
        marks: [],
        find: spec.find !== undefined ? { query: fieldAllSelected(spec.find), replace: null, focus: 'doc', index: -1 } : null,
        lastQuery: spec.find ?? '',
        scrollTop: spec.scrollTop ?? 0,
        viewRows: spec.viewRows ?? 8,
      };
      return c;
    }
    case 'terminal': {
      // An ssh session to the lab server runs bash on every desktop profile.
      const remote = spec.remote ?? false;
      const shell = remote ? 'bash' : shellOf(profile);
      const tabs = spec.tabs.map((t, i) => newTab(`${idBase}-t${i}`, { ...t, title: t.title ?? (remote ? 'ssh lab' : shell === 'pwsh' ? 'PowerShell' : shell) }));
      const c: TerminalContent = { kind: 'terminal', shell, tabs, active: spec.active ?? 0, find: null, menubar: false, files: spec.files ?? {}, detached: (spec.detached ?? []).map(tmuxFromSpec), remote };
      return c;
    }
    case 'browser': {
      const tabs = spec.tabs.map((t, i) => ({ id: `${idBase}-b${i}`, history: t.history, index: t.index ?? t.history.length - 1, loads: 1 }));
      const closed = (spec.closed ?? []).map((url, i) => ({ id: `${idBase}-c${i}`, history: [url], index: 0, loads: 1 }));
      const devtools = spec.devtools !== undefined ? { ...DEVTOOLS_CLOSED, ...spec.devtools } : null;
      const c: BrowserContent = { kind: 'browser', tabs, active: spec.active ?? 0, closed, address: null, private: spec.private ?? false, devtools };
      return c;
    }
    case 'code': {
      const open = spec.open ?? [spec.files[0]?.name ?? 'untitled'];
      const active = spec.active ?? 0;
      const text = spec.files.find((f) => f.name === open[active])?.text ?? '';
      const c: CodeContent = {
        kind: 'code',
        files: spec.files,
        open,
        active,
        doc: createEditor(text, spec.caret ?? 0, spec.anchor ?? spec.caret ?? 0),
        extra: [],
        expand: [],
        sidebar: spec.sidebar === false ? null : 'explorer',
        panel: spec.panel ?? false,
        focus: 'editor',
        groups: 1,
        palette: null,
        search: null,
        peek: null,
        rename: null,
        fixes: spec.fixes ?? [],
        quickFix: null,
        applied: [],
      };
      return c;
    }
    case 'files': {
      const c: FilesContent = {
        kind: 'files',
        path: spec.path,
        tree: spec.tree,
        selected: spec.selected ?? null,
        renaming: null,
        showHidden: spec.showHidden ?? false,
        opened: [],
        pane: 'list',
      };
      return c;
    }
    case 'viewer':
      return { kind: 'viewer', image: spec.image, rotation: spec.rotation ?? 0 };
    case 'settings':
      return { kind: 'settings', panel: spec.panel };
    case 'notes':
      return { kind: 'notes' };
  }
}

/** Window items (pointer targets) derived from the window contents. */
export function itemsFor(content: AppContent | undefined): readonly string[] | undefined {
  if (content === undefined) return undefined;
  if (content.kind === 'files') return visibleEntries(content).map((e) => e.name);
  if (content.kind === 'browser') {
    const tab = content.tabs[content.active];
    const url = tab?.history[tab.index];
    return url !== undefined ? pageFor(url).links.map((l) => l.label) : [];
  }
  return undefined;
}

export function visibleEntries(c: FilesContent): readonly { readonly name: string; readonly kind: 'folder' | 'file'; readonly hidden?: boolean }[] {
  return (c.tree[c.path] ?? []).filter((e) => c.showHidden || e.hidden !== true);
}

export function defaultTitle(app: AppKind, content: AppContent | undefined, profile: DesktopProfileId): string {
  const name = appName(app, profile);
  if (content?.kind === 'editor') return profile === 'windows11' ? `${content.name} - ${name}` : `${content.name} — ${name}`;
  if (content?.kind === 'files') return `${content.path.split('/').filter(Boolean).at(-1) ?? content.path} — ${name}`;
  if (content?.kind === 'browser') {
    const tab = content.tabs[content.active];
    const url = tab?.history[tab.index];
    return `${url !== undefined ? pageFor(url).title : 'New Tab'} — ${name}${content.private ? ' (Private)' : ''}`;
  }
  if (content?.kind === 'code') return `${content.open[content.active] ?? 'Welcome'} — ${name}`;
  if (content?.kind === 'terminal' && content.remote) return 'user@lab: ~ (ssh)';
  if (content?.kind === 'terminal') return profile === 'windows11' ? 'Windows PowerShell' : profile === 'macos' ? 'user — -zsh' : profile === 'kde' ? '~ : bash — Konsole' : 'user@lab: ~';
  return name;
}

/** Re-derive a window's pointer items and title after its contents changed. */
export function refreshWindow(w: World, windowId: string, profile: DesktopProfileId): World {
  const win = getWindow(w, windowId);
  const content = w.apps[windowId];
  if (win === undefined || content === undefined) return w;
  const labels = itemsFor(content);
  const next = updateWindow(w, windowId, (x): DesktopWindow => {
    const title = defaultTitle(x.app, content, profile);
    if (labels === undefined) return { ...x, title };
    const items = labels.map((label, k) => ({ id: slug(label), label, y: k * 24 }));
    return { ...x, title, items, contentHeight: Math.max(items.length * 24, x.rect.h - 28) };
  }) as World;
  return next;
}

export function createWorld(spec: WorldSpec, profile: DesktopProfileId): World {
  const contents: Record<string, AppContent> = {};
  for (const w of spec.windows) if (w.content !== undefined) contents[w.id] = buildContent(w.content, profile, w.id);
  const desktop = createDesktop(
    spec.windows.map((w) => {
      const items = w.items ?? itemsFor(contents[w.id]);
      return {
        id: w.id,
        app: w.app,
        title: w.title ?? defaultTitle(w.app, contents[w.id], profile),
        rect: w.rect,
        ...(items !== undefined ? { items } : {}),
        ...(w.contentHeight !== undefined ? { contentHeight: w.contentHeight } : {}),
        ...(w.contentWidth !== undefined ? { contentWidth: w.contentWidth } : {}),
        ...(w.columns !== undefined ? { columns: w.columns } : {}),
        ...(w.workspace !== undefined ? { workspace: w.workspace } : {}),
        ...(w.minimized !== undefined ? { minimized: w.minimized } : {}),
        ...(w.layout !== undefined ? { layout: w.layout } : {}),
      };
    }),
    { workspaceCount: spec.workspaceCount ?? 1, ...(spec.focused !== undefined ? { focused: spec.focused } : {}) },
  );
  const settings: PadSettings = {
    ...DEFAULT_SETTINGS,
    naturalScrolling: DEFAULT_OPTIONS[profile].naturalScrolling,
    ...spec.settings,
  };
  let sys: SystemState = EMPTY_SYSTEM;
  if (spec.dialog !== undefined) sys = { ...sys, dialog: { ...spec.dialog, focus: spec.dialog.focus ?? 0, result: null, name: null } };
  if (spec.desktopShown === true) sys = { ...sys, desktopShown: true };
  if (spec.magnifier !== undefined) sys = { ...sys, magnifier: spec.magnifier };
  if (spec.notifications !== undefined) sys = { ...sys, notifications: spec.notifications };
  // The focused window is raised so z-order matches focus.
  let world: World = {
    ...desktop,
    pointer: spec.pointer ?? desktop.pointer,
    apps: contents,
    sys,
    settings,
    clipboard: { text: spec.clipboard?.text ?? '', rich: spec.clipboard?.rich ?? false },
    hold: null,
    aim: null,
    seq: 1,
  };
  if (spec.workspace !== undefined) world = { ...world, workspace: spec.workspace };
  const extra = new Map(spec.windows.filter((x) => x.zoom !== undefined || x.scroll !== undefined).map((x) => [x.id, x] as const));
  if (extra.size > 0) world = { ...world, windows: world.windows.map((x) => { const e = extra.get(x.id); return e === undefined ? x : { ...x, ...(e.zoom !== undefined ? { zoom: e.zoom } : {}), ...(e.scroll !== undefined ? { scroll: e.scroll } : {}) }; }) };
  if (spec.focused !== undefined) {
    const top = Math.max(0, ...world.windows.map((x) => x.zIndex));
    world = { ...world, windows: world.windows.map((x) => (x.id === spec.focused ? { ...x, zIndex: top + 1 } : x)) };
  }
  if (spec.desktopShown === true) world = { ...world, windows: world.windows.map((x) => ({ ...x, aside: true })), focusedWindowId: null };
  return world;
}

/* ------------------------------------------------------------------ lookups */

export function contentOf<K extends AppContent['kind']>(w: World, windowId: string | null, kind: K): Extract<AppContent, { kind: K }> | undefined {
  if (windowId === null) return undefined;
  const c = w.apps[windowId];
  return c?.kind === kind ? (c as Extract<AppContent, { kind: K }>) : undefined;
}

export function focusedContent(w: World): AppContent | undefined {
  return w.focusedWindowId === null ? undefined : w.apps[w.focusedWindowId];
}

export function setContent(w: World, windowId: string, content: AppContent): World {
  return { ...w, apps: { ...w.apps, [windowId]: content } };
}

export function activeTermTab(c: TerminalContent): TermTab | undefined {
  return c.tabs[c.active];
}

export function currentUrl(c: BrowserContent): string | undefined {
  const tab = c.tabs[c.active];
  return tab?.history[tab.index];
}

export function isDirty(c: EditorContent): boolean {
  return !c.hasFile || c.doc.text !== c.savedText;
}

/** Windows currently drawn, most recent (highest z) first. */
export function stackOrder(w: World): readonly DesktopWindow[] {
  return w.windows.filter((x) => x.workspace === w.workspace && x.minimized !== true && x.hidden !== true && x.aside !== true).sort((a, b) => b.zIndex - a.zIndex);
}

/** All windows of the current workspace including minimised/hidden ones, most recent first. */
export function allOrder(w: World): readonly DesktopWindow[] {
  return w.windows.filter((x) => x.workspace === w.workspace).sort((a, b) => b.zIndex - a.zIndex);
}
