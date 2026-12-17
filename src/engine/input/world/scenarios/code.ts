/**
 * Code editor scenarios (K03 find your way, K04 multi-cursor and line edits, K05 navigate and
 * refactor). The editor is generic; its keyboard model follows VS Code's default keybindings.
 * Fixtures are a tiny fictional project (no real names, hosts or paths).
 */
import type { DesktopProfileId } from '../../../shared/types.ts';
import { selectionRange } from '../../keyboard/editor.ts';
import { lineIndexAt } from '../apps.ts';
import { formatText, workspaceTexts } from '../code.ts';
import { contentOf } from '../create.ts';
import type { Confusion, WorldScenario } from '../scenario.ts';
import type { CodeContent, CodeFile, CodeFix, World, WorldSpec } from '../types.ts';
import { NOT_MAC, cmd, edit, key, one, sc, type, win } from './common.ts';

/* ------------------------------------------------------------------ fixtures */

const APP_JS = [
  "import { formatName } from './utils.js';",
  '',
  'function greet(user) {',
  '  const name = formatName(user);',
  '  return `Hello, ${name}`;',
  '}',
  '',
  'function farewell(user) {',
  '  return `Bye, ${formatName(user)}`;',
  '}',
  '',
  'export { greet, farewell };',
].join('\n');

const UTILS_JS = ['export function formatName(user) {', "  return user.first + ' ' + user.last;", '}', '', 'export const MAX_USERS = 50;'].join('\n');

const BACKUP_PY = ['import os', '', 'def backup(path):', '    print("backing up", path)', '    return True', '', 'def restore(path):', '    print("restoring", path)', '', 'backup("/srv/lab")'].join('\n');

const README = ['# lab tools', '', 'TODO: document the backup job', 'Run ./deploy.sh after each change.'].join('\n');
const DEPLOY = ['#!/bin/sh', '# TODO: stop on errors', 'echo "deploying to lab.example"'].join('\n');
const COMPOSE = ['services:', '  web:', '    image: lab/web:1.0', '    ports:', '      - "8080:80"'].join('\n');

const PROJECT: readonly CodeFile[] = [
  { name: 'app.js', text: APP_JS },
  { name: 'utils.js', text: UTILS_JS },
  { name: 'backup.py', text: BACKUP_PY },
  { name: 'README.md', text: README },
  { name: 'deploy.sh', text: DEPLOY },
  { name: 'docker-compose.yml', text: COMPOSE },
];

/** Position of `needle` (plus `delta`) in `text`. */
const at = (text: string, needle: string, delta = 0): number => text.indexOf(needle) + delta;

function codeSpec(opts: { files?: readonly CodeFile[]; open?: readonly string[]; active?: number; text?: string; name?: string; caret?: number; anchor?: number; sidebar?: boolean; panel?: boolean; fixes?: readonly CodeFix[] } = {}): WorldSpec {
  const files = opts.text !== undefined ? [{ name: opts.name ?? 'notes.txt', text: opts.text }, ...PROJECT.filter((f) => f.name !== (opts.name ?? 'notes.txt'))] : (opts.files ?? PROJECT);
  const open = opts.open ?? [files[0]?.name ?? 'app.js'];
  return one(
    win('code', 'code', {
      kind: 'code',
      files,
      open,
      ...(opts.active !== undefined ? { active: opts.active } : {}),
      ...(opts.caret !== undefined ? { caret: opts.caret } : {}),
      ...(opts.anchor !== undefined ? { anchor: opts.anchor } : {}),
      ...(opts.sidebar !== undefined ? { sidebar: opts.sidebar } : {}),
      ...(opts.panel !== undefined ? { panel: opts.panel } : {}),
      ...(opts.fixes !== undefined ? { fixes: opts.fixes } : {}),
    }, { x: 40, y: 40, w: 880, h: 560 }),
  );
}

const cd = (w: World): CodeContent | undefined => contentOf(w, 'code', 'code');
const text = (w: World): string => cd(w)?.doc.text ?? '';
const activeFile = (w: World): string => {
  const c = cd(w);
  return c?.open[c.active] ?? '';
};
const selected = (w: World): string => {
  const c = cd(w);
  if (c === undefined) return '';
  const [a, b] = selectionRange(c.doc);
  return c.doc.text.slice(a, b);
};
const caretLine = (w: World): number => {
  const c = cd(w);
  return c === undefined ? -1 : lineIndexAt(c.doc.text, c.doc.focus);
};
const file = (w: World, name: string): string => (cd(w) === undefined ? '' : (workspaceTexts(cd(w) as CodeContent).find((f) => f.name === name)?.text ?? ''));
const mod = (p: DesktopProfileId): string => (p === 'macos' ? 'Cmd' : 'Ctrl');

/* ================================================================== K03 find your way */

const paletteConf: Confusion[] = [{ token: 'k:code.quick-open', misconception: 'quick-open-not-palette', explanation: 'That is Quick Open (files). The Command Palette adds Shift, or type ">" first.' }];
const LIST = ['cherry', 'apple', 'banana', 'date'].join('\n');
const palette: WorldScenario[] = [
  sc({ id: 'kbd-k03-palette-a', skill: 'keyboard.code.command-palette', title: 'Run a command by name', task: 'Sort the lines with "Sort Lines Ascending" from the Command Palette.', spec: codeSpec({ text: LIST, name: 'fruits.txt' }), goal: (w) => text(w) === 'apple\nbanana\ncherry\ndate', hint: 'The lines are not sorted yet.', success: 'Sorted from the palette.', method: [['k:code.palette'], ['e:code.lines-sorted']], reference: [cmd('code.palette'), type('sort lines'), key('Enter')], confusions: paletteConf, confusion: (p) => `${mod(p)} + Shift + P runs any command by name; without Shift it opens files.`, wrong: { steps: [cmd('code.quick-open'), type('sort lines'), key('Enter')], misconception: 'quick-open-not-palette' } }),
  sc({ id: 'kbd-k03-palette-b', skill: 'keyboard.code.command-palette', title: 'Transform a word', task: 'Make "warning" uppercase with "Transform to Uppercase" from the palette.', spec: codeSpec({ text: 'level = warning', name: 'log.conf', caret: 10 }), goal: (w) => text(w) === 'level = WARNING', hint: '"warning" is still lowercase.', success: 'Transformed.', method: [['k:code.palette'], ['e:code.uppercased']], reference: [cmd('code.palette'), type('upper'), key('Enter')], confusions: paletteConf, confusion: 'Commands without a shortcut are only one palette search away.', wrong: undefined }),
  sc({ id: 'kbd-k03-palette-c', skill: 'keyboard.code.command-palette', title: 'Commands with no shortcut', task: 'Remove the trailing spaces with "Trim Trailing Whitespace" from the palette.', spec: codeSpec({ text: 'host: lab   \nport: 22  ', name: 'ssh.conf' }), goal: (w) => text(w) === 'host: lab\nport: 22', hint: 'Some lines still end with spaces.', success: 'Trimmed.', method: [['k:code.palette'], ['e:code.trimmed']], reference: [cmd('code.palette'), type('trim'), key('Enter')], confusions: paletteConf, confusion: 'The palette searches words in any order: "trim" is enough.', wrong: undefined }),
];

const quickConf: Confusion[] = [{ token: 'k:code.palette', misconception: 'palette-not-quick-open', explanation: 'The ">" prefix searches commands. Quick Open (no Shift) searches files.' }];
const opened = (name: string) => (w: World) => activeFile(w) === name;
const quickOpen: WorldScenario[] = [
  sc({ id: 'kbd-k03-quick-open-a', skill: 'keyboard.code.quick-open', title: 'Open a file by name', task: 'Open utils.js with Quick Open.', spec: codeSpec(), goal: opened('utils.js'), hint: 'utils.js is not the active editor.', success: 'Opened.', method: [['k:code.quick-open'], ['e:code.quick-opened']], reference: [cmd('code.quick-open'), type('utils'), key('Enter')], confusions: quickConf, confusion: (p) => `${mod(p)} + P opens files; ${mod(p)} + Shift + P runs commands.`, wrong: { steps: [cmd('code.palette'), type('utils'), key('Enter')], misconception: 'palette-not-quick-open' } }),
  sc({ id: 'kbd-k03-quick-open-b', skill: 'keyboard.code.quick-open', title: 'Fuzzy match', task: 'Open backup.py by typing only "bkp" in Quick Open.', spec: codeSpec(), goal: opened('backup.py'), hint: 'backup.py is not open.', success: 'Fuzzy matched.', method: [['k:code.quick-open'], ['e:code.quick-opened']], reference: [cmd('code.quick-open'), type('bkp'), key('Enter')], confusions: quickConf, confusion: 'Letters only need to appear in order: "bkp" finds backup.py.', wrong: undefined }),
  sc({ id: 'kbd-k03-quick-open-c', skill: 'keyboard.code.quick-open', title: 'Long file name', task: 'Open docker-compose.yml without the mouse.', spec: codeSpec({ open: ['README.md', 'app.js'] }), goal: opened('docker-compose.yml'), hint: 'docker-compose.yml is not open.', success: 'Opened.', method: [['k:code.quick-open'], ['e:code.quick-opened']], reference: [cmd('code.quick-open'), type('compose'), key('Enter')], confusions: quickConf, confusion: 'Type any part of the name, then Enter.', wrong: undefined }),
];

const symConf: Confusion[] = [{ token: 'k:code.go-to-line', misconception: 'line-not-symbol', explanation: 'That jumps to a line number. Go to Symbol lists functions and classes ("@").' }, { token: 'k:code.quick-open', misconception: 'file-not-symbol', explanation: 'Quick Open lists files; type "@" or use Go to Symbol.' }];
const symAt = (name: string) => (w: World) => selected(w) === name;
const goSymbol: WorldScenario[] = [
  sc({ id: 'kbd-k03-symbol-a', skill: 'keyboard.code.go-to-symbol', title: 'Jump to a function', task: 'Jump to the farewell function with Go to Symbol.', spec: codeSpec(), goal: symAt('farewell'), hint: 'The farewell function is not selected.', success: 'At the symbol.', method: [['k:code.go-to-symbol'], ['e:code.symbol-jumped']], reference: [cmd('code.go-to-symbol'), type('fare'), key('Enter')], confusions: symConf, confusion: (p) => `${mod(p)} + Shift + O lists the symbols of this file.`, wrong: undefined }),
  sc({ id: 'kbd-k03-symbol-b', skill: 'keyboard.code.go-to-symbol', title: 'Python function', task: 'In backup.py, jump to the restore function.', spec: codeSpec({ open: ['backup.py'] }), goal: symAt('restore'), hint: 'restore is not selected.', success: 'At the symbol.', method: [['k:code.go-to-symbol'], ['e:code.symbol-jumped']], reference: [cmd('code.go-to-symbol'), type('rest'), key('Enter')], confusions: symConf, confusion: 'Symbols come from the language: def in Python, function in JavaScript.', wrong: undefined }),
  sc({ id: 'kbd-k03-symbol-c', skill: 'keyboard.code.go-to-symbol', title: 'A constant', task: 'In utils.js, jump to MAX_USERS with Go to Symbol.', spec: codeSpec({ open: ['utils.js'] }), goal: symAt('MAX_USERS'), hint: 'MAX_USERS is not selected.', success: 'At the constant.', method: [['k:code.go-to-symbol'], ['e:code.symbol-jumped']], reference: [cmd('code.go-to-symbol'), type('max'), key('Enter')], confusions: symConf, confusion: 'A line number moves the caret; a symbol selects the name.', wrong: { steps: [cmd('code.go-to-line'), type('5'), key('Enter')], misconception: 'line-not-symbol' } }),
];

const LONG = Array.from({ length: 40 }, (_, i) => `step ${String(i + 1)}: check lab service`).join('\n');
const lineConf: Confusion[] = [{ token: '?meta+g', misconception: 'cmd-g-is-find-next', explanation: 'On a Mac, Command + G is Find Next. Go to Line is Control + G.', profiles: ['macos'] }, { token: '?meta+l', misconception: 'cmd-l-not-go-to-line', explanation: 'Command + L selects the line. Go to Line is Control + G.', profiles: ['macos'] }];
const goLine: WorldScenario[] = [
  sc({ id: 'kbd-k03-line-a', skill: 'keyboard.code.go-to-line', title: 'Jump to a line', task: 'An error points at app.js line 8. Go to line 8.', spec: codeSpec(), goal: (w) => caretLine(w) === 7, hint: 'The caret is not on line 8.', success: 'On line 8.', method: [['k:code.go-to-line'], ['e:code.line-jumped']], reference: [cmd('code.go-to-line'), type('8'), key('Enter')], confusions: lineConf, confusion: 'Control + G on every platform, even on a Mac.', wrong: (p) => (p === 'macos' ? { steps: [key('meta+g')], misconception: 'cmd-g-is-find-next' } : undefined) }),
  sc({ id: 'kbd-k03-line-b', skill: 'keyboard.code.go-to-line', title: 'Deep in a long file', task: 'Go to line 27 of the checklist.', spec: codeSpec({ text: LONG, name: 'checklist.txt' }), goal: (w) => caretLine(w) === 26, hint: 'The caret is not on line 27.', success: 'On line 27.', method: [['k:code.go-to-line'], ['e:code.line-jumped']], reference: [cmd('code.go-to-line'), type('27'), key('Enter')], confusions: lineConf, confusion: 'Type the number and press Enter.', wrong: undefined }),
  sc({ id: 'kbd-k03-line-c', skill: 'keyboard.code.go-to-line', title: 'From a traceback', task: 'The traceback says backup.py, line 4. Go there.', spec: codeSpec({ open: ['backup.py'] }), goal: (w) => caretLine(w) === 3, hint: 'The caret is not on line 4.', success: 'On line 4.', method: [['k:code.go-to-line'], ['e:code.line-jumped']], reference: [cmd('code.go-to-line'), type('4'), key('Enter')], confusions: lineConf, confusion: 'Quick Open with ":" does the same thing.', wrong: undefined }),
];

const termConf: Confusion[] = [{ token: 'k:app.cycle-windows', misconception: 'command-backtick-cycles-windows', explanation: 'Command + ` cycles the windows of the app. The terminal is Control + `.', profiles: ['macos'] }, { token: 'k:code.toggle-sidebar', misconception: 'sidebar-not-terminal', explanation: 'That toggled the side bar.' }];
const panelIs = (v: boolean) => (w: World) => cd(w)?.panel === v;
const toggleTerm: WorldScenario[] = [
  sc({ id: 'kbd-k03-terminal-a', skill: 'keyboard.code.toggle-terminal', title: 'Show the terminal', task: 'Open the integrated terminal.', spec: codeSpec(), goal: panelIs(true), hint: 'The terminal panel is hidden.', success: 'Terminal shown.', method: [['k:code.toggle-terminal']], reference: [cmd('code.toggle-terminal')], confusions: termConf, confusion: 'Control + ` (backtick) on every platform.', wrong: (p) => (p === 'macos' ? { steps: [key('meta+`')], misconception: 'command-backtick-cycles-windows' } : undefined) }),
  sc({ id: 'kbd-k03-terminal-b', skill: 'keyboard.code.toggle-terminal', title: 'Hide the terminal', task: 'Hide the terminal panel to get the room back.', spec: codeSpec({ panel: true }), goal: panelIs(false), hint: 'The terminal panel is still shown.', success: 'Terminal hidden.', method: [['k:code.toggle-terminal']], reference: [cmd('code.toggle-terminal')], confusions: termConf, confusion: 'The same chord shows and hides it.', wrong: undefined }),
  sc({ id: 'kbd-k03-terminal-c', skill: 'keyboard.code.toggle-terminal', title: 'Terminal, no side bar', task: 'Show the terminal; leave the side bar hidden.', spec: codeSpec({ sidebar: false }), goal: (w) => cd(w)?.panel === true && cd(w)?.sidebar === null, hint: 'Show the terminal only.', success: 'Terminal shown.', method: [['k:code.toggle-terminal']], reference: [cmd('code.toggle-terminal')], confusions: termConf, confusion: 'Side bar and terminal are two separate toggles.', wrong: { steps: [cmd('code.toggle-sidebar')], misconception: 'sidebar-not-terminal' } }),
];

const sideConf: Confusion[] = [{ token: 'k:code.toggle-terminal', misconception: 'terminal-not-sidebar', explanation: 'That toggled the terminal panel.' }];
const sidebar: WorldScenario[] = [
  sc({ id: 'kbd-k03-sidebar-a', skill: 'keyboard.code.toggle-sidebar', title: 'Hide the side bar', task: 'Hide the side bar to read long lines.', spec: codeSpec(), goal: (w) => cd(w)?.sidebar === null, hint: 'The side bar is still shown.', success: 'Side bar hidden.', method: [['k:code.toggle-sidebar']], reference: [cmd('code.toggle-sidebar')], confusions: sideConf, confusion: (p) => `${mod(p)} + B toggles the side bar.`, wrong: { steps: [cmd('code.toggle-terminal')], misconception: 'terminal-not-sidebar' } }),
  sc({ id: 'kbd-k03-sidebar-b', skill: 'keyboard.code.toggle-sidebar', title: 'Show the side bar', task: 'Bring the side bar (file explorer) back.', spec: codeSpec({ sidebar: false }), goal: (w) => cd(w)?.sidebar !== null, hint: 'The side bar is hidden.', success: 'Side bar shown.', method: [['k:code.toggle-sidebar']], reference: [cmd('code.toggle-sidebar')], confusions: sideConf, confusion: 'The same chord shows and hides it.', wrong: undefined }),
  sc({ id: 'kbd-k03-sidebar-c', skill: 'keyboard.code.toggle-sidebar', title: 'Keep the terminal', task: 'Hide the side bar; keep the terminal panel open.', spec: codeSpec({ panel: true }), goal: (w) => cd(w)?.sidebar === null && cd(w)?.panel === true, hint: 'Hide only the side bar.', success: 'Side bar hidden, terminal kept.', method: [['k:code.toggle-sidebar']], reference: [cmd('code.toggle-sidebar')], confusions: sideConf, confusion: 'The side bar is on the left; the terminal panel is at the bottom.', wrong: undefined }),
];

const OPEN3 = ['app.js', 'utils.js', 'backup.py'];
const tabsConf: Confusion[] = [{ token: 'k:code.quick-open', misconception: 'quick-open-not-next-editor', explanation: 'Quick Open works, but the next/previous editor chord needs no typing.' }, { token: 'k:app.switch-*', misconception: 'app-switcher-not-editor', explanation: 'That switched applications. Editors switch with Ctrl + Tab.' }];
const tabsText = (p: DesktopProfileId) => `Ctrl + Tab opens the next editor, Ctrl + Shift + Tab the previous one${p === 'macos' ? ' (Control, not Command)' : ''}.`;
const editorTabs: WorldScenario[] = [
  sc({ id: 'kbd-k03-editor-tabs-a', skill: 'keyboard.code.switch-editor-tabs', title: 'Next editor', task: 'Switch to the next open editor (utils.js).', spec: codeSpec({ open: OPEN3 }), goal: opened('utils.js'), hint: 'utils.js is not active.', success: 'Next editor.', method: [['k:code.next-editor']], reference: [cmd('code.next-editor')], confusions: tabsConf, confusion: tabsText, wrong: { steps: [cmd('code.quick-open'), type('utils'), key('Enter')], misconception: 'quick-open-not-next-editor' } }),
  sc({ id: 'kbd-k03-editor-tabs-b', skill: 'keyboard.code.switch-editor-tabs', title: 'Previous editor wraps', task: 'From the first editor, go to the previous one (it wraps to the last).', spec: codeSpec({ open: OPEN3 }), goal: opened('backup.py'), hint: 'backup.py is not active.', success: 'Wrapped to the last editor.', method: [['k:code.prev-editor']], reference: [cmd('code.prev-editor')], confusions: tabsConf, confusion: tabsText, wrong: undefined }),
  sc({ id: 'kbd-k03-editor-tabs-c', skill: 'keyboard.code.switch-editor-tabs', title: 'Two editors over', task: 'Move two editors to the right, to backup.py.', spec: codeSpec({ open: OPEN3 }), goal: opened('backup.py'), hint: 'backup.py is not active.', success: 'Two editors over.', method: [['k:code.next-editor'], ['k:code.next-editor']], reference: [cmd('code.next-editor'), cmd('code.next-editor')], confusions: tabsConf, confusion: tabsText, wrong: undefined }),
];

const splitConf: Confusion[] = [{ token: 'k:window.snap-*', misconception: 'os-snap-not-split', explanation: 'That snapped the whole window. Split the editor inside it.' }];
const groups = (n: number) => (w: World) => cd(w)?.groups === n;
const split: WorldScenario[] = [
  sc({ id: 'kbd-k03-split-a', skill: 'keyboard.code.split-editor', title: 'Split the editor', task: 'Split the editor to see the file twice side by side.', spec: codeSpec(), goal: groups(2), hint: 'There is only one editor group.', success: 'Split.', method: [['k:code.split']], reference: [cmd('code.split')], confusions: splitConf, confusion: (p) => `${mod(p)} + \\ splits the editor, not the window.`, wrong: { steps: [cmd('window.snap-left')], misconception: 'os-snap-not-split' } }),
  sc({ id: 'kbd-k03-split-b', skill: 'keyboard.code.split-editor', title: 'Three columns', task: 'Make three editor groups side by side.', spec: codeSpec(), goal: groups(3), hint: 'There are not three groups yet.', success: 'Three groups.', method: [['k:code.split'], ['k:code.split']], reference: [cmd('code.split'), cmd('code.split')], confusions: splitConf, confusion: 'Each press adds a group.', wrong: undefined }),
  sc({ id: 'kbd-k03-split-c', skill: 'keyboard.code.split-editor', title: 'Compare in Python', task: 'Split backup.py to compare its two functions.', spec: codeSpec({ open: ['backup.py'] }), goal: groups(2), hint: 'There is only one group.', success: 'Split.', method: [['k:code.split']], reference: [cmd('code.split')], confusions: splitConf, confusion: 'The split shows the same file twice.', wrong: undefined }),
];

const searchConf: Confusion[] = [{ token: '?meta+f', misconception: 'find-in-file-not-project', explanation: 'Find searches this file only. Add Shift to search every file.', profiles: ['macos'] }, { token: '?ctrl+f', misconception: 'find-in-file-not-project', explanation: 'Find searches this file only. Add Shift to search every file.', profiles: NOT_MAC }];
const searched = (q: string) => (w: World) => cd(w)?.sidebar === 'search' && cd(w)?.search?.text === q;
const searchFiles: WorldScenario[] = [
  sc({ id: 'kbd-k03-search-a', skill: 'keyboard.code.search-files', title: 'Every TODO', task: 'Search every file of the project for "TODO".', spec: codeSpec(), goal: searched('TODO'), hint: 'The search view does not show "TODO".', success: 'Searched the project.', method: [['k:code.search'], ['e:code.search-query']], reference: [cmd('code.search'), type('TODO')], confusions: searchConf, confusion: (p) => `${mod(p)} + Shift + F searches all files; without Shift only this one.`, wrong: (p) => ({ steps: [key(p === 'macos' ? 'meta+f' : 'ctrl+f')], misconception: 'find-in-file-not-project' }) }),
  sc({ id: 'kbd-k03-search-b', skill: 'keyboard.code.search-files', title: 'Who calls it', task: 'Find every use of formatName in the project.', spec: codeSpec(), goal: searched('formatName'), hint: 'The search view does not show "formatName".', success: 'Found the uses.', method: [['k:code.search'], ['e:code.search-query']], reference: [cmd('code.search'), type('formatName')], confusions: searchConf, confusion: 'Results list file and line for each match.', wrong: undefined }),
  sc({ id: 'kbd-k03-search-c', skill: 'keyboard.code.search-files', title: 'Search the selection', task: 'MAX_USERS is selected. Search the project for it.', spec: codeSpec({ open: ['utils.js'], anchor: at(UTILS_JS, 'MAX_USERS'), caret: at(UTILS_JS, 'MAX_USERS', 9) }), goal: searched('MAX_USERS'), hint: 'The search view does not show "MAX_USERS".', success: 'Searched with the selection.', method: [['k:code.search']], reference: [cmd('code.search')], confusions: searchConf, confusion: 'A selection fills the search box for you.', wrong: undefined }),
];

/* ================================================================== K04 multi-cursor and line edits */

const COUNT = 'let count = 0;\ncount = count + 1;\nprint(count);';
const ITEMS = 'item.a = 1\nitem.b = 2\nitem.c = 3';
const nextConf: Confusion[] = [{ token: 'k:code.select-all-occurrences', misconception: 'changed-every-occurrence', explanation: 'That selected every occurrence. Add them one at a time to skip some.' }, { token: 'k:code.go-to-line', misconception: 'go-to-line-not-next', explanation: 'That moved to a line.' }];
const addNext: WorldScenario[] = [
  sc({ id: 'kbd-k04-add-next-a', skill: 'keyboard.code.add-next-occurrence', title: 'Rename four times at once', task: 'Change all four "count" to "total" by adding the next occurrence.', spec: codeSpec({ text: COUNT, name: 'counter.py', caret: 6 }), goal: (w) => text(w) === COUNT.split('count').join('total'), hint: 'Some "count" are left.', success: 'All four changed at once.', method: [['k:code.add-next'], ['k:code.add-next'], ['k:type']], reference: [cmd('code.add-next'), cmd('code.add-next'), cmd('code.add-next'), cmd('code.add-next'), type('total')], confusions: nextConf, confusion: (p) => `The first ${mod(p)} + D selects the word, each next press adds the next match.`, wrong: undefined }),
  sc({ id: 'kbd-k04-add-next-b', skill: 'keyboard.code.add-next-occurrence', title: 'Only the first two', task: 'Change the first two "item" to "row"; keep the third.', spec: codeSpec({ text: ITEMS, name: 'items.py', caret: 0 }), goal: (w) => text(w) === 'row.a = 1\nrow.b = 2\nitem.c = 3', hint: 'Exactly the first two must change.', success: 'Two of three changed.', method: [['k:code.add-next'], ['k:code.add-next'], ['k:type']], reference: [cmd('code.add-next'), cmd('code.add-next'), type('row')], confusions: nextConf, confusion: 'Stop adding when you have the ones you want.', wrong: { steps: [cmd('code.select-all-occurrences'), type('row')], misconception: 'changed-every-occurrence' } }),
  sc({ id: 'kbd-k04-add-next-c', skill: 'keyboard.code.add-next-occurrence', title: 'Starting from a selection', task: '"port" is selected. Add the next one and type "listen_port".', spec: codeSpec({ text: 'port = 22\nprint(port)', name: 'cfg.py', anchor: 0, caret: 4 }), goal: (w) => text(w) === 'listen_port = 22\nprint(listen_port)', hint: 'Both "port" must change.', success: 'Both changed.', method: [['k:code.add-next'], ['k:type']], reference: [cmd('code.add-next'), type('listen_port')], confusions: nextConf, confusion: 'With text selected, the first press already adds the next match.', wrong: undefined }),
];

const FOO = 'foo = load()\nsave(foo)\nprint(foo, foo)\nfoo.close()';
const IDS = 'id = 7\nidx = id + 1\nlog(id, idx)';
const allConf: Confusion[] = [{ token: 'k:code.add-next', misconception: 'added-one-by-one', explanation: 'Adding one by one works but is slow: select all occurrences at once.' }];
const allOcc: WorldScenario[] = [
  sc({ id: 'kbd-k04-all-occurrences-a', skill: 'keyboard.code.select-all-occurrences', title: 'Change them all', task: 'Rename every "foo" to "conn" in one go.', spec: codeSpec({ text: FOO, name: 'db.py', caret: 1 }), goal: (w) => text(w) === FOO.split('foo').join('conn'), hint: 'Some "foo" are left.', success: 'Every occurrence changed.', method: [['k:code.select-all-occurrences'], ['k:type']], reference: [cmd('code.select-all-occurrences'), type('conn')], confusions: allConf, confusion: (p) => `${mod(p)} + Shift + L selects every match at once.`, wrong: { steps: [cmd('code.add-next'), cmd('code.add-next'), type('conn')], misconception: 'added-one-by-one' } }),
  sc({ id: 'kbd-k04-all-occurrences-b', skill: 'keyboard.code.select-all-occurrences', title: 'Whole words only', task: 'Rename the variable "id" to "uid"; "idx" must stay.', spec: codeSpec({ text: IDS, name: 'ids.py', caret: 0 }), goal: (w) => text(w) === 'uid = 7\nidx = uid + 1\nlog(uid, idx)', hint: 'Only the whole word "id" must change.', success: 'Only whole words changed.', method: [['k:code.select-all-occurrences'], ['k:type']], reference: [cmd('code.select-all-occurrences'), type('uid')], confusions: allConf, confusion: 'From a caret, the match is the whole word: "idx" is left alone.', wrong: undefined }),
  sc({ id: 'kbd-k04-all-occurrences-c', skill: 'keyboard.code.select-all-occurrences', title: 'From a selection', task: '"lab-old" is selected. Replace every occurrence with "lab-new".', spec: codeSpec({ text: 'host lab-old\nping lab-old\nssh lab-old', name: 'hosts.txt', anchor: 5, caret: 12 }), goal: (w) => text(w) === 'host lab-new\nping lab-new\nssh lab-new', hint: 'Some "lab-old" are left.', success: 'All replaced.', method: [['k:code.select-all-occurrences'], ['k:type']], reference: [cmd('code.select-all-occurrences'), type('lab-new')], confusions: allConf, confusion: 'A selection is matched as typed, hyphen included.', wrong: undefined }),
];

const cursorConf: Confusion[] = [{ token: 'k:code.move-line-*', misconception: 'moved-line-not-cursor', explanation: 'Alt/Option + arrow moved the line. Add a cursor instead.' }, { token: 'k:code.copy-line-*', misconception: 'copied-line-not-cursor', explanation: 'That duplicated the line.' }];
const cursorText = (p: DesktopProfileId) => (p === 'macos' ? 'Option + Command + ↓ / ↑ add a cursor.' : p === 'windows11' ? 'Ctrl + Alt + ↓ / ↑ add a cursor.' : 'Shift + Alt + ↓ / ↑ add a cursor.');
const cursors: WorldScenario[] = [
  sc({ id: 'kbd-k04-cursors-a', skill: 'keyboard.code.cursor-above-below', title: 'Three lines at once', task: 'Add cursors on the next two lines and type "- " at the start of all three.', spec: codeSpec({ text: 'milk\nbread\napples', name: 'list.md', caret: 0 }), goal: (w) => text(w) === '- milk\n- bread\n- apples', hint: 'All three lines must start with "- ".', success: 'Typed on three lines.', method: [['k:code.cursor-below'], ['k:code.cursor-below'], ['k:type']], reference: [cmd('code.cursor-below'), cmd('code.cursor-below'), type('- ')], confusions: cursorConf, confusion: cursorText, wrong: { steps: [cmd('code.move-line-down'), type('- ')], misconception: 'moved-line-not-cursor' } }),
  sc({ id: 'kbd-k04-cursors-b', skill: 'keyboard.code.cursor-above-below', title: 'Upwards', task: 'From the last line, add cursors above and type "#" at the start of all three.', spec: codeSpec({ text: 'a=1\nb=2\nc=3', name: 'vars.sh', caret: 8 }), goal: (w) => text(w) === '#a=1\n#b=2\n#c=3', hint: 'All three lines must start with "#".', success: 'Three cursors.', method: [['k:code.cursor-above'], ['k:code.cursor-above'], ['k:type']], reference: [cmd('code.cursor-above'), cmd('code.cursor-above'), type('#')], confusions: cursorConf, confusion: cursorText, wrong: undefined }),
  sc({ id: 'kbd-k04-cursors-c', skill: 'keyboard.code.cursor-above-below', title: 'Same column', task: 'Add a comma at the end of all three lines with cursors.', spec: codeSpec({ text: 'web1\nweb2\nweb3', name: 'hosts.txt', caret: 4 }), goal: (w) => text(w) === 'web1,\nweb2,\nweb3,', hint: 'Each line must end with a comma.', success: 'Commas added.', method: [['k:code.cursor-below'], ['k:code.cursor-below'], ['k:type']], reference: [cmd('code.cursor-below'), cmd('code.cursor-below'), type(',')], confusions: cursorConf, confusion: 'New cursors keep the column.', wrong: undefined }),
];

const ORDER = 'step_two()\nstep_one()\nstep_three()';
const moveConf: Confusion[] = [{ token: 'k:code.copy-line-*', misconception: 'copied-not-moved', explanation: 'Adding Shift duplicates the line instead of moving it.' }, { token: 'k:cut', misconception: 'cut-and-paste', explanation: 'Cut and paste works, but Alt/Option + arrow moves the line in one key.' }];
const moveLine: WorldScenario[] = [
  sc({ id: 'kbd-k04-move-line-a', skill: 'keyboard.code.move-line', title: 'Swap two lines', task: 'Move step_two() down one line so the steps are in order.', spec: codeSpec({ text: ORDER, name: 'run.py', caret: 0 }), goal: (w) => text(w) === 'step_one()\nstep_two()\nstep_three()', hint: 'The steps are not in order.', success: 'Line moved.', method: [['k:code.move-line-down']], reference: [cmd('code.move-line-down')], confusions: moveConf, confusion: (p) => `${p === 'macos' ? 'Option' : 'Alt'} + ↓ / ↑ moves the line; add Shift to copy it.`, wrong: { steps: [cmd('code.copy-line-down')], misconception: 'copied-not-moved' } }),
  sc({ id: 'kbd-k04-move-line-b', skill: 'keyboard.code.move-line', title: 'Up two lines', task: 'Move "import os" from the bottom to the top.', spec: codeSpec({ text: 'x = 1\ny = 2\nimport os', name: 'tool.py', caret: 13 }), goal: (w) => text(w) === 'import os\nx = 1\ny = 2', hint: '"import os" must be the first line.', success: 'Moved to the top.', method: [['k:code.move-line-up'], ['k:code.move-line-up']], reference: [cmd('code.move-line-up'), cmd('code.move-line-up')], confusions: moveConf, confusion: 'Each press moves one line.', wrong: undefined }),
  sc({ id: 'kbd-k04-move-line-c', skill: 'keyboard.code.move-line', title: 'Move a block', task: 'Lines 2–3 are selected. Move them up above line 1.', spec: codeSpec({ text: 'end()\nstart()\nwork()', name: 'job.py', anchor: 6, caret: 19 }), goal: (w) => text(w) === 'start()\nwork()\nend()', hint: 'start() and work() must come first.', success: 'Block moved.', method: [['k:code.move-line-up']], reference: [cmd('code.move-line-up')], confusions: moveConf, confusion: 'Every selected line moves together.', wrong: undefined }),
];

const copyConf: Confusion[] = [{ token: 'k:code.move-line-*', misconception: 'moved-not-copied', explanation: 'Without Shift the line moves instead of being duplicated.' }];
const copyText = (p: DesktopProfileId) => (p === 'macos' ? 'Shift + Option + ↓ / ↑.' : p === 'windows11' ? 'Shift + Alt + ↓ / ↑.' : 'Ctrl + Shift + Alt + ↓ / ↑ on Linux.');
const copyLine: WorldScenario[] = [
  sc({ id: 'kbd-k04-copy-line-a', skill: 'keyboard.code.copy-line', title: 'Duplicate a line', task: 'Duplicate the server line below itself.', spec: codeSpec({ text: 'server web1 192.0.2.10', name: 'pool.conf', caret: 3 }), goal: (w) => text(w) === 'server web1 192.0.2.10\nserver web1 192.0.2.10', hint: 'The line is not duplicated.', success: 'Duplicated.', method: [['k:code.copy-line-down', 'k:code.copy-line-up']], reference: [cmd('code.copy-line-down')], confusions: copyConf, confusion: copyText, wrong: { steps: [cmd('code.move-line-down')], misconception: 'moved-not-copied' } }),
  sc({ id: 'kbd-k04-copy-line-b', skill: 'keyboard.code.copy-line', title: 'Copy and edit', task: 'Duplicate "web1" below, then change the copy to "web2" (type 2).', spec: codeSpec({ text: 'web1', name: 'hosts.txt', caret: 4 }), goal: (w) => text(w) === 'web1\nweb2', hint: 'The file must read web1 then web2.', success: 'Copied and edited.', method: [['k:code.copy-line-down'], ['k:type']], reference: [cmd('code.copy-line-down'), edit({ type: 'backspace' }), type('2')], confusions: copyConf, confusion: 'The caret moves to the copy below.', wrong: undefined }),
  sc({ id: 'kbd-k04-copy-line-c', skill: 'keyboard.code.copy-line', title: 'Three copies', task: 'Make the "---" separator appear three times.', spec: codeSpec({ text: '---', name: 'notes.md', caret: 0 }), goal: (w) => text(w) === '---\n---\n---', hint: 'There must be three separators.', success: 'Three copies.', method: [['k:code.copy-line-*'], ['k:code.copy-line-*']], reference: [cmd('code.copy-line-down'), cmd('code.copy-line-down')], confusions: copyConf, confusion: copyText, wrong: undefined }),
];

const delConf: Confusion[] = [{ token: 'k:backspace', misconception: 'deleted-characters', explanation: 'Backspace removes one character. Delete the whole line with one chord.' }, { token: 'k:code.toggle-comment', misconception: 'commented-not-deleted', explanation: 'That commented the line out; it is still there.' }];
const delLine: WorldScenario[] = [
  sc({ id: 'kbd-k04-delete-line-a', skill: 'keyboard.code.delete-line', title: 'Remove a debug line', task: 'Delete the whole debug line, caret anywhere on it.', spec: codeSpec({ text: 'start()\nprint("DEBUG")\nfinish()', name: 'main.py', caret: 12 }), goal: (w) => text(w) === 'start()\nfinish()', hint: 'The debug line is still there.', success: 'Line deleted.', method: [['k:code.delete-line']], reference: [cmd('code.delete-line')], confusions: delConf, confusion: (p) => `${mod(p)} + Shift + K deletes the line; no need to select it.`, wrong: { steps: [edit({ type: 'backspace' })], misconception: 'deleted-characters' } }),
  sc({ id: 'kbd-k04-delete-line-b', skill: 'keyboard.code.delete-line', title: 'Two lines', task: 'Delete both TODO lines with two presses.', spec: codeSpec({ text: 'a()\n# TODO 1\n# TODO 2\nb()', name: 'todo.py', caret: 6 }), goal: (w) => text(w) === 'a()\nb()', hint: 'Both TODO lines must go.', success: 'Deleted.', method: [['k:code.delete-line'], ['k:code.delete-line']], reference: [cmd('code.delete-line'), cmd('code.delete-line')], confusions: delConf, confusion: 'The caret stays on the next line, ready for another press.', wrong: undefined }),
  sc({ id: 'kbd-k04-delete-line-c', skill: 'keyboard.code.delete-line', title: 'A selected block', task: 'Lines 2–3 are selected. Delete them in one go.', spec: codeSpec({ text: 'keep\ndrop1\ndrop2\nkeep', name: 'x.txt', anchor: 5, caret: 15 }), goal: (w) => text(w) === 'keep\nkeep', hint: 'drop1 and drop2 must go.', success: 'Block deleted.', method: [['k:code.delete-line']], reference: [cmd('code.delete-line')], confusions: delConf, confusion: 'Every line touched by the selection is deleted.', wrong: undefined }),
];

const commentConf: Confusion[] = [{ token: 'k:type', misconception: 'typed-comment-by-hand', explanation: 'Typing the marker works, but the toggle picks the right marker and works on many lines.' }];
const comment: WorldScenario[] = [
  sc({ id: 'kbd-k04-comment-a', skill: 'keyboard.code.toggle-comment', title: 'Comment out a line', task: 'Comment out the console.log line in app.js.', spec: codeSpec({ text: 'run();\nconsole.log(debug);\nstop();', name: 'app.js', caret: 10 }), goal: (w) => text(w) === 'run();\n// console.log(debug);\nstop();', hint: 'The console.log line is not commented.', success: 'Commented out.', method: [['k:code.toggle-comment']], reference: [cmd('code.toggle-comment')], confusions: commentConf, confusion: (p) => `${mod(p)} + / uses the language's comment marker.`, wrong: { steps: [edit({ type: 'move', unit: 'line', dir: 'left' }), type('// ')], misconception: 'typed-comment-by-hand' } }),
  sc({ id: 'kbd-k04-comment-b', skill: 'keyboard.code.toggle-comment', title: 'Uncomment Python', task: 'Both lines are selected. Uncomment them.', spec: codeSpec({ text: '# backup()\n# restore()', name: 'jobs.py', anchor: 0, caret: 22 }), goal: (w) => text(w) === 'backup()\nrestore()', hint: 'The lines are still commented.', success: 'Uncommented.', method: [['k:code.toggle-comment']], reference: [cmd('code.toggle-comment')], confusions: commentConf, confusion: 'The same chord comments and uncomments.', wrong: undefined }),
  sc({ id: 'kbd-k04-comment-c', skill: 'keyboard.code.toggle-comment', title: 'A block in YAML', task: 'All three lines are selected. Comment them out.', spec: codeSpec({ text: 'debug: true\nverbose: true\nlevel: 3', name: 'app.yml', anchor: 0, caret: 34 }), goal: (w) => text(w) === '# debug: true\n# verbose: true\n# level: 3', hint: 'All three lines must be commented.', success: 'Block commented.', method: [['k:code.toggle-comment']], reference: [cmd('code.toggle-comment')], confusions: commentConf, confusion: 'YAML and Python use "#", JavaScript uses "//": the toggle knows.', wrong: undefined }),
];

const STR = 'print("hello world")';
const ARGS = 'total = sum(a, b, c)';
const expConf: Confusion[] = [{ token: 'k:extend.word.*', misconception: 'word-select-not-smart', explanation: 'That extended by one word. Expand Selection grows by syntax: word, string, brackets, line.' }];
const expText = (p: DesktopProfileId) => (p === 'macos' ? 'Control + Shift + Command + → expands, ← shrinks.' : 'Shift + Alt + → expands, Shift + Alt + ← shrinks.');
const expand: WorldScenario[] = [
  sc({ id: 'kbd-k04-expand-a', skill: 'keyboard.code.expand-selection', title: 'Inside the quotes', task: 'From inside "hello", expand the selection to the whole text between the quotes.', spec: codeSpec({ text: STR, name: 'hi.py', caret: 9 }), goal: (w) => selected(w) === 'hello world', hint: 'Exactly hello world must be selected.', success: 'String content selected.', method: [['k:code.expand'], ['k:code.expand']], reference: [cmd('code.expand'), cmd('code.expand')], confusions: expConf, confusion: expText, wrong: undefined }),
  sc({ id: 'kbd-k04-expand-b', skill: 'keyboard.code.expand-selection', title: 'The arguments', task: 'From inside "b", expand to all the arguments between the parentheses.', spec: codeSpec({ text: ARGS, name: 'calc.py', caret: 15 }), goal: (w) => selected(w) === 'a, b, c', hint: 'Exactly "a, b, c" must be selected.', success: 'Arguments selected.', method: [['k:code.expand'], ['k:code.expand']], reference: [cmd('code.expand'), cmd('code.expand')], confusions: expConf, confusion: 'Each press grows to the next enclosing piece of syntax.', wrong: { steps: [edit({ type: 'extend', unit: 'word', dir: 'right' })], misconception: 'word-select-not-smart' } }),
  sc({ id: 'kbd-k04-expand-c', skill: 'keyboard.code.expand-selection', title: 'Back one step', task: 'Expand twice from "world", then shrink once so only "world" stays selected.', spec: codeSpec({ text: STR, name: 'hi.py', caret: 14 }), goal: (w) => selected(w) === 'world', hint: 'Only "world" must be selected.', success: 'Shrunk back.', method: [['k:code.expand'], ['k:code.expand'], ['k:code.shrink']], reference: [cmd('code.expand'), cmd('code.expand'), cmd('code.shrink')], confusions: expConf, confusion: 'Shrink walks back through the same steps.', wrong: undefined }),
];

const MESSY = ['function check(x) {', 'if (x > 0) {', '      return true;   ', '}', '    return false;', '}'].join('\n');
const MESSY2 = ['const cfg = {', 'host: "lab.example",', '        port: 22,', '};'].join('\n');
const fmtConf: Confusion[] = [{ token: '?alt+shift+f', misconception: 'windows-chord-on-linux', explanation: 'On Linux, Format Document is Ctrl + Shift + I.', profiles: ['gnome', 'kde'] }, { token: 'k:code.toggle-comment', misconception: 'comment-not-format', explanation: 'That toggled a comment.' }];
const fmtText = (p: DesktopProfileId) => (p === 'macos' ? 'Shift + Option + F formats the document.' : p === 'windows11' ? 'Shift + Alt + F formats the document.' : 'Ctrl + Shift + I formats the document on Linux.');
const format: WorldScenario[] = [
  sc({ id: 'kbd-k04-format-a', skill: 'keyboard.code.format-document', title: 'Fix the indentation', task: 'Format the badly indented function.', spec: codeSpec({ text: MESSY, name: 'check.js' }), goal: (w) => text(w) === formatText(MESSY, 'check.js'), hint: 'The file is not formatted.', success: 'Formatted.', method: [['e:code.formatted']], reference: [cmd('code.format')], confusions: fmtConf, confusion: fmtText, wrong: (p) => (p === 'gnome' || p === 'kde' ? { steps: [key('shift+alt+f')], misconception: 'windows-chord-on-linux' } : undefined) }),
  sc({ id: 'kbd-k04-format-b', skill: 'keyboard.code.format-document', title: 'An object literal', task: 'Format the config object.', spec: codeSpec({ text: MESSY2, name: 'cfg.js' }), goal: (w) => text(w) === formatText(MESSY2, 'cfg.js'), hint: 'The file is not formatted.', success: 'Formatted.', method: [['e:code.formatted']], reference: [cmd('code.format')], confusions: fmtConf, confusion: fmtText, wrong: undefined }),
  sc({ id: 'kbd-k04-format-c', skill: 'keyboard.code.format-document', title: 'From the palette', task: 'Format the file through the Command Palette ("Format Document").', spec: codeSpec({ text: MESSY, name: 'check.js' }), goal: (w) => text(w) === formatText(MESSY, 'check.js'), hint: 'The file is not formatted.', success: 'Formatted from the palette.', method: [['k:code.palette'], ['e:code.formatted']], reference: [cmd('code.palette'), type('format doc'), key('Enter')], confusions: fmtConf, confusion: 'Every chord is also a palette command.', wrong: undefined }),
];

/* ================================================================== K05 navigate and refactor */

const callAt = (t: string, needle: string): number => at(t, needle, 2);
const defConf: Confusion[] = [{ token: 'k:code.peek', misconception: 'peek-not-go-to', explanation: 'Peek shows the definition inline; F12 opens it.' }, { token: 'k:code.search', misconception: 'search-not-definition', explanation: 'Searching finds every use; Go to Definition jumps to the one place that defines it.' }];
const definition: WorldScenario[] = [
  sc({ id: 'kbd-k05-definition-a', skill: 'keyboard.code.go-to-definition', title: 'Into another file', task: 'Jump to the definition of formatName (it lives in utils.js).', spec: codeSpec({ caret: callAt(APP_JS, 'formatName(user)') }), goal: (w) => activeFile(w) === 'utils.js' && caretLine(w) === 0, hint: 'You are not at the definition in utils.js.', success: 'At the definition.', method: [['k:code.definition']], reference: [cmd('code.definition')], confusions: defConf, confusion: 'F12 jumps; Alt/Option + F12 only peeks.', wrong: { steps: [cmd('code.peek')], misconception: 'peek-not-go-to' } }),
  sc({ id: 'kbd-k05-definition-b', skill: 'keyboard.code.go-to-definition', title: 'In the same file', task: 'The caret is on greet in the export line. Jump to its definition.', spec: codeSpec({ caret: at(APP_JS, 'greet, farewell', 2) }), goal: (w) => activeFile(w) === 'app.js' && caretLine(w) === 2, hint: 'You are not on the line that defines greet.', success: 'At the definition.', method: [['k:code.definition']], reference: [cmd('code.definition')], confusions: defConf, confusion: 'Works for functions, classes and variables.', wrong: undefined }),
  sc({ id: 'kbd-k05-definition-c', skill: 'keyboard.code.go-to-definition', title: 'Python', task: 'The caret is on the backup() call. Jump to its def.', spec: codeSpec({ open: ['backup.py'], files: [{ name: 'backup.py', text: BACKUP_PY }, ...PROJECT.filter((f) => f.name !== 'backup.py')], caret: at(BACKUP_PY, 'backup("/srv', 1) }), goal: (w) => activeFile(w) === 'backup.py' && caretLine(w) === 2, hint: 'You are not on the def line.', success: 'At the def.', method: [['k:code.definition']], reference: [cmd('code.definition')], confusions: defConf, confusion: 'Same key in every language with a language extension.', wrong: undefined }),
];

const peekConf: Confusion[] = [{ token: 'k:code.definition', misconception: 'went-to-definition', explanation: 'F12 left your file. Peek (Alt/Option + F12) keeps you where you are.' }];
const peekText = (p: DesktopProfileId) => (p === 'macos' ? 'Option + F12 peeks; Esc closes the peek.' : p === 'windows11' ? 'Alt + F12 peeks; Esc closes it.' : 'Ctrl + Shift + F10 peeks on Linux; Esc closes it.');
const peeked = (name: string, stay: string) => (w: World) => cd(w)?.peek?.name === name && activeFile(w) === stay;
const peek: WorldScenario[] = [
  sc({ id: 'kbd-k05-peek-a', skill: 'keyboard.code.peek-definition', title: 'Peek without leaving', task: 'Peek at formatName without leaving app.js.', spec: codeSpec({ caret: callAt(APP_JS, 'formatName(user)') }), goal: peeked('formatName', 'app.js'), hint: 'No peek of formatName in app.js.', success: 'Peeked.', method: [['k:code.peek']], reference: [cmd('code.peek')], confusions: peekConf, confusion: peekText, wrong: { steps: [cmd('code.definition')], misconception: 'went-to-definition' } }),
  sc({ id: 'kbd-k05-peek-b', skill: 'keyboard.code.peek-definition', title: 'Peek a constant', task: 'MAX_USERS is used here. Peek at where it is defined.', spec: codeSpec({ files: [{ name: 'limits.js', text: "import { MAX_USERS } from './utils.js';\nif (users > MAX_USERS) stop();" }, ...PROJECT], open: ['limits.js'], caret: 60 }), goal: peeked('MAX_USERS', 'limits.js'), hint: 'No peek of MAX_USERS.', success: 'Peeked.', method: [['k:code.peek']], reference: [cmd('code.peek')], confusions: peekConf, confusion: peekText, wrong: undefined }),
  sc({ id: 'kbd-k05-peek-c', skill: 'keyboard.code.peek-definition', title: 'Peek in Python', task: 'Peek at the backup function from its call.', spec: codeSpec({ open: ['backup.py'], files: [{ name: 'backup.py', text: BACKUP_PY }, ...PROJECT.filter((f) => f.name !== 'backup.py')], caret: at(BACKUP_PY, 'backup("/srv', 1) }), goal: peeked('backup', 'backup.py'), hint: 'No peek of backup.', success: 'Peeked.', method: [['k:code.peek']], reference: [cmd('code.peek')], confusions: peekConf, confusion: peekText, wrong: undefined }),
];

const count = (s: string, wd: string): number => (s.match(new RegExp(`(?<![\\w$])${wd}(?![\\w$])`, 'g')) ?? []).length;
const renameConf: Confusion[] = [{ token: 'k:code.select-all-occurrences', misconception: 'occurrences-not-rename', explanation: 'That only changes this file. Rename Symbol (F2) updates every file.' }, { token: 'k:code.add-next', misconception: 'occurrences-not-rename', explanation: 'That only changes this file. Rename Symbol (F2) updates every file.' }];
const rename: WorldScenario[] = [
  sc({ id: 'kbd-k05-rename-a', skill: 'keyboard.code.rename-symbol', title: 'Across files', task: 'Rename formatName to fullName everywhere (app.js and utils.js).', spec: codeSpec({ caret: callAt(APP_JS, 'formatName(user)') }), goal: (w) => count(file(w, 'app.js') + file(w, 'utils.js'), 'formatName') === 0 && count(file(w, 'app.js'), 'fullName') === 3 && count(file(w, 'utils.js'), 'fullName') === 1, hint: 'formatName is still used somewhere.', success: 'Renamed in every file.', method: [['k:code.rename'], ['e:code.symbol-renamed']], reference: [cmd('code.rename'), type('fullName'), key('Enter')], confusions: renameConf, confusion: 'F2 renames the symbol in every file that uses it.', wrong: { steps: [cmd('code.select-all-occurrences'), type('fullName')], misconception: 'occurrences-not-rename' } }),
  sc({ id: 'kbd-k05-rename-b', skill: 'keyboard.code.rename-symbol', title: 'A local variable', task: 'Rename the variable name to label in greet.', spec: codeSpec({ caret: at(APP_JS, 'const name', 7) }), goal: (w) => count(text(w), 'name') === 0 && count(text(w), 'label') === 2, hint: 'name is still used.', success: 'Renamed.', method: [['k:code.rename'], ['e:code.symbol-renamed']], reference: [cmd('code.rename'), type('label'), key('Enter')], confusions: renameConf, confusion: 'formatName is another symbol: whole-word renaming leaves it alone.', wrong: undefined }),
  sc({ id: 'kbd-k05-rename-c', skill: 'keyboard.code.rename-symbol', title: 'A Python function', task: 'Rename the backup function to make_backup (def and call).', spec: codeSpec({ open: ['backup.py'], files: [{ name: 'backup.py', text: BACKUP_PY }, ...PROJECT.filter((f) => f.name !== 'backup.py')], caret: at(BACKUP_PY, 'def backup', 5) }), goal: (w) => count(text(w), 'backup') === 0 && count(text(w), 'make_backup') === 2, hint: 'backup is still used.', success: 'Renamed.', method: [['k:code.rename'], ['e:code.symbol-renamed']], reference: [cmd('code.rename'), type('make_backup'), key('Enter')], confusions: renameConf, confusion: 'Strings such as "backing up" are not the symbol.', wrong: undefined }),
];

const IMPORT_FIX: CodeFix = { file: 'report.js', line: 3, label: "Add 'formatDate' to the import from './utils.js'", find: "import { formatName } from './utils.js';", replace: "import { formatName, formatDate } from './utils.js';" };
const REPORT_JS = ["import { formatName } from './utils.js';", '', 'export function line(user, when) {', '  return formatName(user) + formatDate(when);', '}'].join('\n');
const fixConf: Confusion[] = [{ token: 'k:emoji.open', misconception: 'emoji-not-quick-fix', explanation: 'Win + . opens the emoji panel. Quick Fix is Ctrl + .', profiles: ['windows11'] }, { token: 'e:code.no-quick-fix', misconception: 'caret-not-on-problem', explanation: 'Quick fixes are offered for the line with the problem: put the caret there.' }];
const fixText = (p: DesktopProfileId) => `${mod(p)} + . opens the quick fixes for the problem under the caret.`;
const quickFix: WorldScenario[] = [
  sc({ id: 'kbd-k05-quick-fix-a', skill: 'keyboard.code.quick-fix', title: 'Missing import', task: 'formatDate is not imported. Apply the quick fix on line 4.', spec: codeSpec({ files: [{ name: 'report.js', text: REPORT_JS }, ...PROJECT], open: ['report.js'], caret: at(REPORT_JS, 'formatDate', 3), fixes: [IMPORT_FIX] }), goal: (w) => text(w).startsWith('import { formatName, formatDate }'), hint: 'formatDate is still not imported.', success: 'Import added.', method: [['k:code.quick-fix'], ['e:code.quick-fix-applied']], reference: [cmd('code.quick-fix'), key('Enter')], confusions: fixConf, confusion: fixText, wrong: (p) => (p === 'windows11' ? { steps: [key('meta+.')], misconception: 'emoji-not-quick-fix' } : undefined) }),
  sc({ id: 'kbd-k05-quick-fix-b', skill: 'keyboard.code.quick-fix', title: 'A typo', task: 'prnt is unknown. Apply "Change spelling to print".', spec: codeSpec({ text: 'prnt("ready")', name: 'hello.py', caret: 2, fixes: [{ file: 'hello.py', line: 0, label: "Change spelling to 'print'", find: 'prnt', replace: 'print' }] }), goal: (w) => text(w) === 'print("ready")', hint: 'prnt is still there.', success: 'Fixed.', method: [['k:code.quick-fix'], ['e:code.quick-fix-applied']], reference: [cmd('code.quick-fix'), key('Enter')], confusions: fixConf, confusion: fixText, wrong: undefined }),
  sc({ id: 'kbd-k05-quick-fix-c', skill: 'keyboard.code.quick-fix', title: 'Pick the second fix', task: 'Two fixes are offered for tmp. Choose the second: prefix it with "_".', spec: codeSpec({ text: 'tmp = load()\nrun()', name: 'job.py', caret: 1, fixes: [{ file: 'job.py', line: 0, label: "Remove unused variable 'tmp'", find: 'tmp = load()', replace: 'load()' }, { file: 'job.py', line: 0, label: "Prefix 'tmp' with an underscore", find: 'tmp', replace: '_tmp' }] }), goal: (w) => text(w) === '_tmp = load()\nrun()', hint: 'tmp must become _tmp.', success: 'Second fix applied.', method: [['k:code.quick-fix'], ['e:code.quick-fix-applied']], reference: [cmd('code.quick-fix'), key('ArrowDown'), key('Enter')], confusions: fixConf, confusion: 'Arrow keys choose among the fixes; Enter applies.', wrong: { steps: [cmd('code.quick-fix'), key('Enter')], misconception: 'goal-not-reached' } }),
];

export const CODE_SCENARIOS: readonly WorldScenario[] = [
  ...palette, ...quickOpen, ...goSymbol, ...goLine, ...toggleTerm, ...sidebar, ...editorTabs, ...split, ...searchFiles,
  ...addNext, ...allOcc, ...cursors, ...moveLine, ...copyLine, ...delLine, ...comment, ...expand, ...format,
  ...definition, ...peek, ...rename, ...quickFix,
];
