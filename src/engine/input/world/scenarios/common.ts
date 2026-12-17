/** Builder and fixtures shared by the world scenario files. Privacy fixtures only (user, lab, lab.example). */
import type { DesktopProfileId } from '../../../shared/types.ts';
import { selectedText } from '../../keyboard/editor.ts';
import { contentOf, activeTermTab, currentUrl } from '../create.ts';
import { LAB } from '../pages.ts';
import type { Confusion, PerProfile, RefStep, WorldScenario } from '../scenario.ts';
import type { AppContentSpec, BrowserContent, EditorContent, FileEntry, FilesContent, TermTab, TerminalContent, World, WorldSpec, WorldSpecWindow } from '../types.ts';

export const ALL: readonly DesktopProfileId[] = ['macos', 'windows11', 'gnome', 'kde'];
export const NOT_MAC: readonly DesktopProfileId[] = ['windows11', 'gnome', 'kde'];

export interface Def {
  readonly id: string;
  readonly skill: string;
  readonly title: string;
  readonly task: PerProfile<string>;
  readonly profiles?: readonly DesktopProfileId[];
  readonly view?: 'app' | 'desktop';
  readonly spec: PerProfile<WorldSpec>;
  readonly goal: (after: World, before: World, p: DesktopProfileId) => boolean;
  readonly hint: PerProfile<string>;
  readonly success: PerProfile<string>;
  readonly method: PerProfile<readonly (readonly string[])[]>;
  readonly reference: PerProfile<readonly RefStep[]>;
  readonly confusions?: readonly Confusion[];
  readonly confusion: PerProfile<string>;
  readonly wrong?: WorldScenario['wrong'];
}

export function sc(d: Def): WorldScenario {
  const kind = d.skill.startsWith('trackpad.') ? 'trackpad' : 'keyboard';
  const module = (/^(?:kbd|pad)-([kg]\d{2})-/.exec(d.id)?.[1] ?? 'k00').toUpperCase();
  const base: WorldScenario = {
    kind,
    scene: 'world',
    id: d.id,
    module,
    skillId: d.skill,
    title: d.title,
    instruction: d.task,
    profiles: d.profiles ?? ALL,
    evidence: kind === 'keyboard' ? ['simulated', 'observed'] : ['simulated'],
    view: d.view ?? (kind === 'keyboard' ? 'app' : 'desktop'),
    spec: d.spec,
    goal: d.goal,
    hint: d.hint,
    success: d.success,
    method: d.method,
    reference: d.reference,
    confusions: d.confusions ?? [],
    confusion: d.confusion,
  };
  return d.wrong !== undefined ? { ...base, wrong: d.wrong } : base;
}

/* ------------------------------------------------------------------ step shorthands */

export const cmd = (command: string, arg?: number): RefStep => (arg !== undefined ? { k: 'cmd', command, arg } : { k: 'cmd', command });
export const key = (chord: string): RefStep => ({ k: 'chord', chord });
export const type = (text: string): RefStep => ({ k: 'type', text });
export const rel: RefStep = { k: 'release' };
export const edit = (action: import('../../keyboard/editor.ts').EditorAction): RefStep => ({ k: 'edit', action });
export const gest = (g: import('../types.ts').WorldGesture): RefStep => ({ k: 'gesture', g });
export const ui = (u: import('../types.ts').UiAction): RefStep => ({ k: 'ui', ui: u });
export const aimText = (windowId: string, index: number): RefStep => gest({ type: 'aim', target: { windowId, kind: 'text', index } });
export const aimItem = (windowId: string, label: string): RefStep => gest({ type: 'aim', target: { windowId, kind: 'item', label } });
export const aimLink = (windowId: string, url: string): RefStep => gest({ type: 'aim', target: { windowId, kind: 'link', label: url } });
export const aimWord = (windowId: string, word: string, index?: number): RefStep => gest({ type: 'aim', target: { windowId, kind: 'word', label: word, ...(index !== undefined ? { index } : {}) } });
export const point = (x: number, y: number): RefStep => gest({ type: 'pointTo', x, y });
export const pointItem = (windowId: string, itemId: string): RefStep => gest({ type: 'pointToItem', windowId, itemId });

/* ------------------------------------------------------------------ fixtures */

export const R_MAIN = { x: 120, y: 70, w: 640, h: 420 } as const;
export const R_SIDE = { x: 560, y: 110, w: 400, h: 320 } as const;
export const R_BACK = { x: 60, y: 60, w: 460, h: 340 } as const;

export function win(id: string, app: WorldSpecWindow['app'], content?: AppContentSpec, rect: WorldSpecWindow['rect'] = R_MAIN, extra: Partial<WorldSpecWindow> = {}): WorldSpecWindow {
  return { id, app, rect, ...(content !== undefined ? { content } : {}), ...extra };
}

export function editorWin(text: string, opts: { caret?: number; anchor?: number; name?: string; id?: string; rect?: WorldSpecWindow['rect']; viewRows?: number; rich?: boolean; saved?: boolean; hasFile?: boolean; undo?: readonly string[]; redo?: readonly string[]; find?: string } = {}): WorldSpecWindow {
  const content: AppContentSpec = {
    kind: 'editor',
    text,
    name: opts.name ?? 'notes.txt',
    ...(opts.caret !== undefined ? { caret: opts.caret } : {}),
    ...(opts.anchor !== undefined ? { anchor: opts.anchor } : {}),
    ...(opts.viewRows !== undefined ? { viewRows: opts.viewRows } : {}),
    ...(opts.rich !== undefined ? { rich: opts.rich } : {}),
    ...(opts.saved !== undefined ? { saved: opts.saved } : {}),
    ...(opts.hasFile !== undefined ? { hasFile: opts.hasFile } : {}),
    ...(opts.undo !== undefined ? { undo: opts.undo } : {}),
    ...(opts.redo !== undefined ? { redo: opts.redo } : {}),
    ...(opts.find !== undefined ? { find: opts.find } : {}),
  };
  return win(opts.id ?? 'ed', 'editor', content, opts.rect ?? R_MAIN);
}

export function one(w: WorldSpecWindow, more: Partial<WorldSpec> = {}): WorldSpec {
  return { windows: [w], focused: w.id, ...more };
}

export const ed = (w: World, id = 'ed'): EditorContent | undefined => contentOf(w, id, 'editor');
export const term = (w: World, id = 'term'): TerminalContent | undefined => contentOf(w, id, 'terminal');
export const tab = (w: World, id = 'term'): TermTab | undefined => {
  const c = term(w, id);
  return c !== undefined ? activeTermTab(c) : undefined;
};
export const web = (w: World, id = 'web'): BrowserContent | undefined => contentOf(w, id, 'browser');
export const url = (w: World, id = 'web'): string | undefined => {
  const c = web(w, id);
  return c !== undefined ? currentUrl(c) : undefined;
};
export const fm = (w: World, id = 'fm'): FilesContent | undefined => contentOf(w, id, 'files');
export const sel = (w: World, id = 'ed'): string => {
  const c = ed(w, id);
  return c !== undefined ? selectedText(c.doc) : '';
};
export const caret = (w: World, id = 'ed'): number => ed(w, id)?.doc.focus ?? -1;
export const collapsed = (w: World, id = 'ed'): boolean => {
  const c = ed(w, id);
  return c !== undefined && c.doc.anchor === c.doc.focus;
};
export const textOf = (w: World, id = 'ed'): string => ed(w, id)?.doc.text ?? '';
export const visible = (w: World, id: string): boolean => {
  const x = w.windows.find((y) => y.id === id);
  return x !== undefined && x.minimized !== true && x.hidden !== true && x.aside !== true && x.workspace === w.workspace;
};
export const exists = (w: World, id: string): boolean => w.windows.some((x) => x.id === id);
export const effects = (w: World): never => w as never;

export const U = (path: string): string => `${LAB}${path}`;

export function homeOf(p: DesktopProfileId): string {
  return p === 'windows11' ? 'C:/Users/user' : p === 'macos' ? '/Users/user' : '/home/user';
}

export function filesWin(p: DesktopProfileId, folder: string, entries: readonly FileEntry[], opts: { id?: string; rect?: WorldSpecWindow['rect']; selected?: string; showHidden?: boolean; extraTree?: Readonly<Record<string, readonly FileEntry[]>> } = {}): WorldSpecWindow {
  const home = homeOf(p);
  const path = folder === '' ? home : `${home}/${folder}`;
  const tree: Record<string, readonly FileEntry[]> = { [path]: entries };
  if (folder !== '') {
    const top = folder.split('/')[0] ?? folder;
    tree[home] = [{ name: 'Desktop', kind: 'folder' }, { name: 'Documents', kind: 'folder' }, { name: 'Downloads', kind: 'folder' }, ...(top !== 'Documents' && top !== 'Downloads' && top !== 'Desktop' ? [{ name: top, kind: 'folder' as const }] : [])];
    const parts = folder.split('/');
    for (let i = 1; i < parts.length; i++) {
      const parent = `${home}/${parts.slice(0, i).join('/')}`;
      tree[parent] = tree[parent] ?? [{ name: parts[i] ?? '', kind: 'folder' }];
    }
  }
  for (const [k, v] of Object.entries(opts.extraTree ?? {})) tree[`${home}/${k}`] = v;
  return win(opts.id ?? 'fm', 'files', { kind: 'files', path, tree, ...(opts.selected !== undefined ? { selected: opts.selected } : {}), ...(opts.showHidden !== undefined ? { showHidden: opts.showHidden } : {}) }, opts.rect ?? R_MAIN);
}

export const F = (name: string, hidden = false): FileEntry => ({ name, kind: 'file', ...(hidden ? { hidden: true } : {}) });
export const D = (name: string, hidden = false): FileEntry => ({ name, kind: 'folder', ...(hidden ? { hidden: true } : {}) });

export function termWin(tabs: readonly { title?: string; line?: string; cursor?: number; output?: readonly string[]; history?: readonly string[]; running?: string; selection?: string }[], opts: { id?: string; active?: number; rect?: WorldSpecWindow['rect'] } = {}): WorldSpecWindow {
  return win(opts.id ?? 'term', 'terminal', { kind: 'terminal', tabs, ...(opts.active !== undefined ? { active: opts.active } : {}) }, opts.rect ?? R_MAIN);
}

export function webWin(tabs: readonly (readonly string[])[], opts: { id?: string; active?: number; closed?: readonly string[]; rect?: WorldSpecWindow['rect']; private?: boolean; index?: readonly (number | undefined)[] } = {}): WorldSpecWindow {
  return win(
    opts.id ?? 'web',
    'browser',
    {
      kind: 'browser',
      tabs: tabs.map((h, i) => ({ history: h, ...(opts.index?.[i] !== undefined ? { index: opts.index[i] } : {}) })),
      ...(opts.active !== undefined ? { active: opts.active } : {}),
      ...(opts.closed !== undefined ? { closed: opts.closed } : {}),
      ...(opts.private !== undefined ? { private: opts.private } : {}),
    },
    opts.rect ?? R_MAIN,
  );
}

/** Primary modifier name for task text. */
export const P = (p: DesktopProfileId): string => (p === 'macos' ? 'Command' : 'Ctrl');
