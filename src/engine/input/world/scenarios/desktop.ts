/** Window management (K09: snap, overview, workspaces, cycling, launcher) and keyboard-only navigation (K10: focus, menus). */
import type { DesktopProfileId } from '../../../shared/types.ts';
import type { RefStep, WorldScenario } from '../scenario.ts';
import type { WorldSpec, WorldSpecWindow } from '../types.ts';
import { ALL, D, F, NOT_MAC, R_BACK, R_SIDE, cmd, ed, editorWin, filesWin, fm, gest, key, one, rel, sc, sel, termWin, textOf, type, ui, visible, webWin, U } from './common.ts';

const TERM = termWin([{ output: ['user@lab: ready'] }], { rect: R_BACK });
const WEB = webWin([[U('/docs')]], { rect: R_SIDE });
const ED = editorWin('Draft for the lab', { name: 'draft.txt' });
/** Terminal (bottom), browser, editor (top, focused). */
const DESK: WorldSpec = { windows: [TERM, WEB, ED], focused: 'ed' };
const cycleCmd = (p: DesktopProfileId): RefStep => cmd(p === 'windows11' ? 'window.send-back' : 'app.cycle-windows');
const focusedIs = (id: string) => (w: import('../types.ts').World) => w.focusedWindowId === id && w.sys.switcher === null;

/* ------------------------------------------------------------------ switch apps */

/* ------------------------------------------------------------------ cycle same app */

const ED2 = editorWin('Second note', { id: 'ed2', name: 'second.txt', rect: R_SIDE });
const cycleSpec = (other: WorldSpecWindow): WorldSpec => ({ windows: [other, ED2, ED], focused: 'ed' });
const cycleConf = [{ token: 'k:app.switch-*', misconception: 'switcher-goes-to-other-apps', explanation: 'The app switcher jumps between apps; cycle the windows of the same app instead.' }];
const cycleMethod = [['k:app.cycle-windows', 'k:window.send-back']];
const cycle: WorldScenario[] = [
  sc({ id: 'kbd-k05-cycle-app-a', skill: 'keyboard.window.cycle-same-app', title: 'Other editor window', task: 'Bring the other editor window forward without leaving the editor app.', view: 'desktop', spec: cycleSpec(WEB), goal: focusedIs('ed2'), hint: '"second.txt" must be in front.', success: 'Same app, other window.', method: cycleMethod, reference: (p) => [cycleCmd(p)], confusions: cycleConf, confusion: (p) => (p === 'macos' ? 'Command + ` (the key above Tab) cycles windows of the front app.' : p === 'windows11' ? 'Alt + Esc cycles windows in opening order.' : p === 'gnome' ? 'Super + ` cycles windows of the same app.' : 'Alt + ` walks through windows of the current app.'), wrong: { steps: [cmd('app.switch-next'), rel], misconception: 'switcher-goes-to-other-apps' } }),
  sc({ id: 'kbd-k05-cycle-app-b', skill: 'keyboard.window.cycle-same-app', title: 'With a terminal behind', task: 'Switch to "second.txt"; the terminal stays behind.', view: 'desktop', spec: cycleSpec(TERM), goal: (w) => focusedIs('ed2')(w) && visible(w, 'term'), hint: '"second.txt" must be in front.', success: 'Cycled within the editor.', method: cycleMethod, reference: (p) => [cycleCmd(p)], confusions: cycleConf, confusion: 'One chord, no switcher.', wrong: { steps: [cmd('app.switch-next'), rel], misconception: 'switcher-goes-to-other-apps' } }),
  sc({ id: 'kbd-k05-cycle-app-c', skill: 'keyboard.window.cycle-same-app', title: 'Third window', task: 'Three editor windows: bring "third.txt" forward.', view: 'desktop', spec: { windows: [WEB, editorWin('Third note', { id: 'ed3', name: 'third.txt', rect: R_BACK }), ED2, ED], focused: 'ed' }, goal: focusedIs('ed3'), hint: '"third.txt" must be in front.', success: 'Cycled through the app\'s windows.', method: [cycleMethod[0]!, cycleMethod[0]!], reference: (p) => [cycleCmd(p), cycleCmd(p)], confusions: cycleConf, confusion: 'Each press moves to the next window of the app.', wrong: (p) => ({ steps: [cycleCmd(p)], misconception: 'goal-not-reached' }) }),
];

/* ------------------------------------------------------------------ show desktop */

/* ------------------------------------------------------------------ minimise / hide */

/* ------------------------------------------------------------------ maximise / full screen */

const layoutOf = (id: string) => (w: import('../types.ts').World) => w.windows.find((x) => x.id === id)?.layout;

/* ------------------------------------------------------------------ snap */

const snapConf = [{ token: 'k:move.word.*', misconception: 'missing-system-key', explanation: 'Without the Windows/Super/Meta key the arrow stays inside the app.' }, { token: 'k:workspace.*', misconception: 'workspace-not-snap', explanation: 'That switched workspace.' }];
const snap: WorldScenario[] = [
  sc({ id: 'kbd-k05-snap-a', skill: 'keyboard.window.snap-left-right', title: 'Snap left', task: 'Snap the editor to the left half.', view: 'desktop', spec: DESK, goal: (w) => layoutOf('ed')(w) === 'left', hint: 'The editor is not on the left half.', success: 'Snapped left.', method: [['k:window.snap-left']], reference: [cmd('window.snap-left')], confusions: snapConf, confusion: (p) => (p === 'macos' ? 'macOS Sequoia: Fn + Control + ← / →.' : p === 'kde' ? 'Meta + ← / → (Quick Tile).' : 'Win/Super + ← / →.'), wrong: (p) => (p === 'macos' ? undefined : { steps: [key('ctrl+ArrowLeft')], misconception: 'missing-system-key' }) }),
  sc({ id: 'kbd-k05-snap-b', skill: 'keyboard.window.snap-left-right', title: 'Snap right', task: 'Snap the editor to the right half.', view: 'desktop', spec: DESK, goal: (w) => layoutOf('ed')(w) === 'right', hint: 'The editor is not on the right half.', success: 'Snapped right.', method: [['k:window.snap-right']], reference: [cmd('window.snap-right')], confusions: snapConf, confusion: 'Same chord, other arrow.', wrong: undefined }),
  sc({ id: 'kbd-k05-snap-c', skill: 'keyboard.window.snap-left-right', title: 'Side by side', task: 'Put the editor on the left and the browser on the right.', view: 'desktop', spec: { windows: [TERM, WEB, ED], focused: 'ed' }, goal: (w) => layoutOf('ed')(w) === 'left' && layoutOf('web')(w) === 'right', hint: 'Editor left, browser right.', success: 'Side by side.', method: (p) => (p === 'macos' ? [['k:window.tile-left-right', 'k:window.snap-left']] : [['k:window.snap-left'], ['k:window.snap-right']]), reference: (p) => (p === 'macos' ? [cmd('window.tile-left-right')] : [cmd('window.snap-left'), cmd('app.switch-next'), rel, cmd('window.snap-right')]), confusions: snapConf, confusion: (p) => (p === 'macos' ? 'Fn + Control + Shift + ← tiles the two front windows left and right.' : 'Snap one, switch, snap the other.'), wrong: undefined }),
];

/* ------------------------------------------------------------------ overview */

const ovGoal = (id: string) => (w: import('../types.ts').World) => w.focusedWindowId === id && w.overview === null;
const ovConf = [{ token: 'k:app.switch-*', misconception: 'switcher-not-overview', explanation: 'That is the app switcher; the overview shows every window at once.' }];
const ovConfusionText = (p: DesktopProfileId) => (p === 'macos' ? 'Control + ↑ = Mission Control; Control + ↓ = windows of the front app.' : p === 'windows11' ? 'Win + Tab = Task View.' : p === 'gnome' ? 'Tap Super alone for Activities.' : 'Meta + W (Plasma 6) or Ctrl + F9 (Plasma 5).');
const overview: WorldScenario[] = [
  sc({ id: 'kbd-k05-overview-a', skill: 'keyboard.window.overview', title: 'Overview, keys only', task: 'Open the overview, move to the browser with the arrows, press Enter.', view: 'desktop', spec: DESK, goal: ovGoal('web'), hint: 'Open the overview, highlight the browser, Enter.', success: 'Chosen from the overview.', method: [['k:overview.toggle'], ['k:overview.choose', 'g:choose', 'u:focus-window']], reference: [cmd('overview.toggle'), key('ArrowRight'), key('Enter')], confusions: ovConf, confusion: ovConfusionText, wrong: { steps: [cmd('app.switch-next'), rel], misconception: 'switcher-not-overview' } }),
  sc({ id: 'kbd-k05-overview-b', skill: 'keyboard.window.overview', title: 'Find the terminal', task: 'Open the overview and choose the terminal.', view: 'desktop', spec: DESK, goal: ovGoal('term'), hint: 'The terminal must be in front, overview closed.', success: 'Terminal chosen.', method: [['k:overview.toggle'], ['k:overview.choose', 'g:choose', 'u:focus-window']], reference: [cmd('overview.toggle'), key('ArrowRight'), key('ArrowRight'), key('Enter')], confusions: ovConf, confusion: ovConfusionText, wrong: { steps: [cmd('app.switch-next'), cmd('app.switch-next'), rel], misconception: 'switcher-not-overview' } }),
  sc({ id: 'kbd-k05-overview-c', skill: 'keyboard.window.overview', title: 'Overview, then click', task: 'Open the overview with the keyboard, then click the browser.', view: 'desktop', spec: DESK, goal: ovGoal('web'), hint: 'Open the overview, then click the browser tile.', success: 'Chosen.', method: [['k:overview.toggle'], ['g:choose', 'k:overview.choose', 'u:focus-window']], reference: [cmd('overview.toggle'), gest({ type: 'chooseWindow', id: 'web' })], confusions: ovConf, confusion: ovConfusionText, wrong: undefined }),
];

/* ------------------------------------------------------------------ workspaces */

const WS: WorldSpec = { windows: [TERM, { ...WEB, workspace: 1 }, ED], focused: 'ed', workspaceCount: 3 };
const wsConf = [{ token: 'k:move.word.*', misconception: 'missing-system-key', explanation: 'Ctrl + arrow moved the caret inside the app; add the Windows key.', profiles: ['windows11'] as const }, { token: 'k:move.line.*', misconception: 'command-not-control', explanation: 'Command + arrow moves the caret; Mission Control spaces use Control.', profiles: ['macos'] as const }];
const workspace: WorldScenario[] = [
  sc({ id: 'kbd-k05-workspace-a', skill: 'keyboard.workspace.switch', title: 'Next desktop', task: 'Switch to the next desktop (the browser is there).', view: 'desktop', spec: WS, goal: (w) => w.workspace === 1, hint: 'You are not on desktop 2.', success: 'On the next desktop.', method: [['k:workspace.*']], reference: [cmd('workspace.next')], confusions: wsConf, confusion: (p) => (p === 'macos' ? 'Control + → / ← switch spaces.' : p === 'windows11' ? 'Win + Ctrl + → / ←.' : p === 'gnome' ? 'Super + Page Down / Up.' : 'Ctrl + F1 … F4 or Meta + Ctrl + arrows (common defaults).'), wrong: (p) => (p === 'windows11' ? { steps: [key('ctrl+ArrowRight')], misconception: 'missing-system-key' } : p === 'macos' ? { steps: [key('meta+ArrowRight')], misconception: 'command-not-control' } : undefined) }),
  sc({ id: 'kbd-k05-workspace-b', skill: 'keyboard.workspace.switch', title: 'Back to the first', task: 'You are on desktop 2. Go back to desktop 1.', view: 'desktop', spec: { ...WS, workspace: 1, focused: 'web' }, goal: (w) => w.workspace === 0, hint: 'You are not on desktop 1.', success: 'Back on desktop 1.', method: [['k:workspace.*']], reference: [cmd('workspace.prev')], confusions: wsConf, confusion: 'Same chord, other direction.', wrong: undefined }),
  sc({ id: 'kbd-k05-workspace-c', skill: 'keyboard.workspace.switch', title: 'Third desktop', task: 'Go to desktop 3.', view: 'desktop', spec: WS, goal: (w) => w.workspace === 2, hint: 'You are not on desktop 3.', success: 'On desktop 3.', method: [['k:workspace.*']], reference: (p) => (p === 'kde' ? [cmd('workspace.goto', 3)] : [cmd('workspace.next'), cmd('workspace.next')]), confusions: wsConf, confusion: (p) => (p === 'kde' ? 'Ctrl + F3 jumps straight to desktop 3.' : 'Press twice to move two desktops.'), wrong: { steps: [cmd('workspace.next')], misconception: 'goal-not-reached' } }),
];

/* ------------------------------------------------------------------ launcher */

const launchKey = (p: DesktopProfileId): RefStep => key(p === 'macos' ? 'meta+Space' : p === 'windows11' ? 'Meta' : p === 'gnome' ? 'Meta' : 'alt+Space');
const launchConf = [{ token: 'k:app.switch-*', misconception: 'switcher-not-launcher', explanation: 'The switcher only shows open apps; the launcher can start any app.' }, { token: 'e:launcher.no-match', misconception: 'no-match', explanation: 'Nothing matched what you typed: type the start of the app name.' }];
function launcher(v: string, query: string, app: import('../../trackpad/desktop.ts').AppKind, label: string, spec: WorldSpec): WorldScenario {
  return sc({
    id: `kbd-k06-launcher-${v}`, skill: 'keyboard.app.launcher-search', title: `Open ${label}`, task: `Open ${label} from the launcher: type "${query}" and press Enter.`, view: 'desktop', spec,
    goal: (w) => w.focusedWindowId !== null && w.windows.find((x) => x.id === w.focusedWindowId)?.app === app && w.sys.launcher === null,
    hint: `${label} is not in front.`, success: `${label} launched.`,
    method: [['k:launcher.*', 'k:overview.toggle'], ['k:launcher.launch']], reference: (p) => [launchKey(p), type(query), key('Enter')],
    confusions: launchConf,
    confusion: (p) => (p === 'macos' ? 'Command + Space opens Spotlight.' : p === 'windows11' ? 'Press Win alone, then type.' : p === 'gnome' ? 'Tap Super, then type.' : 'Alt + Space opens KRunner.'),
    wrong: undefined,
  });
}
const launchers: WorldScenario[] = [
  launcher('a', 'term', 'terminal', 'the terminal', { windows: [WEB, ED], focused: 'ed' }),
  launcher('b', 'browser', 'browser', 'the browser', { windows: [TERM, ED], focused: 'ed' }),
  launcher('c', 'settings', 'settings', 'Settings', DESK),
];

/* ------------------------------------------------------------------ screenshots */

/* ------------------------------------------------------------------ emoji */

/* ------------------------------------------------------------------ app zoom */

/* ------------------------------------------------------------------ K08 focus navigation, menus, context menu */

const form = (focus: number): WorldSpec => ({
  windows: [ED],
  focused: 'ed',
  dialog: { id: 'prefs', kind: 'form', title: 'Sync settings', windowId: 'ed', focus, controls: [{ id: 'remember', kind: 'checkbox', label: 'Remember this device', checked: false }, { id: 'updates', kind: 'checkbox', label: 'Send me updates', checked: false }, { id: 'cancel', kind: 'button', label: 'Cancel', cancel: true }, { id: 'ok', kind: 'button', label: 'OK', primary: true }] },
});
const checked = (w: import('../types.ts').World, id: string) => w.sys.dialog?.controls.find((c) => c.id === id)?.checked === true;
const navConf = [{ token: 'u:*', misconception: 'used-pointer', explanation: 'That was a click. This kata is keyboard-only: Tab moves, Space toggles, Enter confirms.' }];
const navText = (p: DesktopProfileId) => (p === 'macos' ? 'Tab reaches every control when Keyboard navigation is on.' : 'Tab / Shift + Tab move; Space toggles; Enter confirms; Esc cancels.');
const focusNav: WorldScenario[] = [
  sc({ id: 'kbd-k08-focus-nav-a', skill: 'keyboard.focus.navigate', title: 'Tick and confirm', task: 'Keys only: tick "Send me updates", then confirm with OK.', spec: form(0), goal: (w) => w.sys.dialog?.result === 'ok' && checked(w, 'updates') && !checked(w, 'remember'), hint: 'Only "Send me updates" ticked, then OK.', success: 'Done with the keyboard.', method: [['k:focus.next'], ['k:focus.activate'], ['k:focus.enter', 'k:focus.activate']], reference: [key('Tab'), key(' '), key('Enter')], confusions: navConf, confusion: navText, wrong: { steps: [ui({ type: 'dialog-check', id: 'updates' }), ui({ type: 'dialog-button', id: 'ok' })], misconception: 'used-pointer' } }),
  sc({ id: 'kbd-k08-focus-nav-b', skill: 'keyboard.focus.navigate', title: 'Backwards', task: 'Focus is on OK. Go back with Shift + Tab, tick "Remember this device", confirm.', spec: form(3), goal: (w) => w.sys.dialog?.result === 'ok' && checked(w, 'remember') && !checked(w, 'updates'), hint: 'Only "Remember this device" ticked, then OK.', success: 'Shift + Tab went backwards.', method: [['k:focus.next'], ['k:focus.activate'], ['k:focus.enter', 'k:focus.activate']], reference: [key('shift+Tab'), key('shift+Tab'), key('shift+Tab'), key(' '), key('Enter')], confusions: navConf, confusion: 'Shift + Tab moves focus backwards.', wrong: undefined }),
  sc({ id: 'kbd-k08-focus-nav-c', skill: 'keyboard.focus.navigate', title: 'Cancel', task: 'Dismiss the dialog without changing anything, keys only.', spec: form(0), goal: (w) => w.sys.dialog?.result === 'cancel' && !checked(w, 'remember') && !checked(w, 'updates'), hint: 'Cancel the dialog.', success: 'Cancelled.', method: [['k:dialog.cancel', 'k:focus.activate', 'k:focus.enter']], reference: [key('Escape')], confusions: navConf, confusion: 'Esc activates Cancel.', wrong: { steps: [ui({ type: 'dialog-button', id: 'cancel' })], misconception: 'used-pointer' } }),
];

const menuConf = [{ token: 'u:*', misconception: 'used-pointer', explanation: 'That was a click: open the menus from the keyboard.' }, { token: 'k:context-menu', misconception: 'context-not-menubar', explanation: 'Shift + F10 opened the context menu, not the menu bar.' }];
const FILES = (p: DesktopProfileId) => one(filesWin(p, 'Documents', [D('Reports'), F('notes.txt'), F('.config', true)]));
const menuBar: WorldScenario[] = [
  sc({ id: 'kbd-k08-menu-bar-a', skill: 'keyboard.focus.menu-bar', title: 'Menu bar: hidden files', task: 'Keys only: open the menu bar, go to View, choose the hidden-files item.', spec: FILES, goal: (w) => fm(w)?.showHidden === true, hint: 'Hidden files are not shown.', success: 'Chosen from the menu bar.', method: [['k:menu.bar'], ['k:menu.choose']], reference: [cmd('menu.bar'), key('ArrowRight'), key('ArrowRight'), key('Enter')], confusions: menuConf, confusion: (p) => (p === 'macos' ? 'Control + F2 focuses the menu bar (Fn too on laptops).' : p === 'kde' ? 'F10 opens Dolphin\'s menu.' : 'F10 (or Alt alone on Windows) focuses the menu bar.'), wrong: (p) => (p === 'macos' ? undefined : { steps: [cmd('context-menu')], misconception: 'context-not-menubar' }) }),
  sc({ id: 'kbd-k08-menu-bar-b', skill: 'keyboard.focus.menu-bar', title: 'Window menu', task: (p) => (p === 'macos' ? 'Open the menu bar and choose File > New Window.' : 'Open the window menu and choose Minimize.'), spec: one(ED), goal: (w, _b, p) => (p === 'macos' ? w.windows.filter((x) => x.app === 'editor').length === 2 : w.windows.find((x) => x.id === 'ed')?.minimized === true), hint: 'Not done yet.', success: 'Done through the menu.', method: (p) => (p === 'macos' ? [['k:menu.bar'], ['k:menu.choose']] : [['k:menu.window'], ['k:menu.choose']]), reference: (p) => (p === 'macos' ? [cmd('menu.bar'), key('Enter')] : [cmd('menu.window'), key('ArrowDown'), key('ArrowDown'), key('Enter')]), confusions: menuConf, confusion: (p) => (p === 'macos' ? 'Return opens the highlighted item.' : p === 'kde' ? 'Alt + F3 opens the window menu.' : 'Alt + Space opens the window menu.'), wrong: undefined }),
  sc({ id: 'kbd-k08-menu-bar-c', skill: 'keyboard.focus.menu-bar', title: 'Edit > Undo', task: (p) => (p === 'kde' ? 'Show Konsole\'s menu bar with its shortcut.' : 'Keys only: menu bar, Edit, Undo.'), spec: (p) => (p === 'kde' ? one(termWin([{}])) : one(editorWin('Draft v2', { undo: ['Draft'] }))), goal: (w, _b, p) => (p === 'kde' ? (w.apps.term?.kind === 'terminal' && w.apps.term.menubar) : textOf(w) === 'Draft'), hint: 'Not done yet.', success: 'Done.', method: (p) => (p === 'kde' ? [['k:term.menubar']] : [['k:menu.bar'], ['k:menu.choose']]), reference: (p) => (p === 'kde' ? [cmd('term.menubar')] : [cmd('menu.bar'), key('ArrowRight'), key('Enter')]), confusions: menuConf, confusion: (p) => (p === 'kde' ? 'Ctrl + Shift + M toggles Konsole\'s menu bar.' : 'Arrow keys move between menus.'), wrong: undefined }),
];

const ctxConf = [{ token: 'k:menu.bar', misconception: 'menubar-not-context', explanation: 'F10 alone opens the menu bar; add Shift for the context menu.' }, { token: '?F10', misconception: 'menubar-not-context', explanation: 'F10 alone is not the context menu; add Shift.' }];
const ctxText = 'Shift + F10 or the Menu key opens the context menu of the focused item.';
const contextMenu: WorldScenario[] = [
  sc({ id: 'kbd-k08-context-a', skill: 'keyboard.focus.context-menu', title: 'Context menu', profiles: NOT_MAC, task: 'Open the context menu of the selected file with the keyboard.', spec: (p) => one(filesWin(p, 'Documents', [F('notes.txt'), F('plan.txt')], { selected: 'plan.txt' })), goal: (w) => w.sys.menu?.kind === 'context', hint: 'No context menu is open.', success: 'Context menu open.', method: [['k:context-menu']], reference: [cmd('context-menu')], confusions: ctxConf, confusion: ctxText, wrong: { steps: [key('F10')], misconception: 'menubar-not-context' } }),
  sc({ id: 'kbd-k08-context-b', skill: 'keyboard.focus.context-menu', title: 'Open from the menu', profiles: NOT_MAC, task: 'Open the selected file through its context menu (keys only).', spec: (p) => one(filesWin(p, 'Documents', [F('notes.txt'), F('plan.txt')], { selected: 'plan.txt' })), goal: (w) => fm(w)?.opened.includes('plan.txt') === true, hint: 'The file is not open.', success: 'Opened from the context menu.', method: [['k:context-menu'], ['k:menu.choose']], reference: [cmd('context-menu'), key('Enter')], confusions: ctxConf, confusion: ctxText, wrong: undefined }),
  sc({ id: 'kbd-k08-context-c', skill: 'keyboard.focus.context-menu', title: 'Select all from the menu', profiles: NOT_MAC, task: 'In the editor, open the context menu and choose Select All.', spec: one(editorWin('lab notes', { caret: 0 })), goal: (w) => sel(w) === 'lab notes', hint: 'The text is not all selected.', success: 'Selected from the context menu.', method: [['k:context-menu'], ['k:menu.choose']], reference: [cmd('context-menu'), key('ArrowUp'), key('Enter')], confusions: ctxConf, confusion: ctxText, wrong: undefined }),
];

export const DESKTOP_SCENARIOS: readonly WorldScenario[] = [
  ...cycle, ...snap, ...overview, ...workspace,
  ...launchers,   ...focusNav, ...menuBar, ...contextMenu,
];
void ALL; void ed;
