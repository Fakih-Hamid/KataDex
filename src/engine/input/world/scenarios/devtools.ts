/** Browser developer tools (K06): open DevTools, inspect, console, command menu, device toolbar, hard reload. Chrome DevTools keyboard model. */
import type { DesktopProfileId } from '../../../shared/types.ts';
import type { Confusion, WorldScenario } from '../scenario.ts';
import type { DevToolsState, World, WorldSpec } from '../types.ts';
import { NOT_MAC, cmd, key, one, sc, type, web, webWin, U } from './common.ts';

function page(path: string, devtools?: Partial<DevToolsState>, tabs: readonly string[] = [path]): WorldSpec {
  const w = webWin(tabs.map((p) => [U(p)]), { active: Math.max(0, tabs.indexOf(path)) });
  const content = w.content?.kind === 'browser' ? { ...w.content, ...(devtools !== undefined ? { devtools } : {}) } : w.content;
  return one({ ...w, ...(content !== undefined ? { content } : {}) });
}

const dt = (w: World): DevToolsState | null => web(w)?.devtools ?? null;
const openText = (p: DesktopProfileId) => (p === 'macos' ? 'Option + Command + I opens DevTools (Chrome, Edge).' : 'F12 or Ctrl + Shift + I opens DevTools.');

const openConf: Confusion[] = [{ token: '?F12', misconception: 'f12-not-on-mac', explanation: 'On a Mac, F12 is not the DevTools shortcut: Option + Command + I.', profiles: ['macos'] }, { token: 'k:browser.reload', misconception: 'reload-not-devtools', explanation: 'That reloaded the page.' }];
const open: WorldScenario[] = [
  sc({ id: 'kbd-k06-devtools-a', skill: 'keyboard.devtools.open', title: 'Open DevTools', task: 'Open the developer tools on the docs page.', spec: page('/docs'), goal: (w) => dt(w) !== null, hint: 'DevTools is closed.', success: 'DevTools open.', method: [['k:devtools.toggle']], reference: [cmd('devtools.toggle')], confusions: openConf, confusion: openText, wrong: (p) => (p === 'macos' ? { steps: [key('F12')], misconception: 'f12-not-on-mac' } : undefined) }),
  sc({ id: 'kbd-k06-devtools-b', skill: 'keyboard.devtools.open', title: 'Close DevTools', task: 'DevTools is open. Close it with the same shortcut.', spec: page('/docs', {}), goal: (w) => dt(w) === null, hint: 'DevTools is still open.', success: 'DevTools closed.', method: [['k:devtools.toggle']], reference: [cmd('devtools.toggle')], confusions: openConf, confusion: 'The same shortcut opens and closes DevTools.', wrong: undefined }),
  sc({ id: 'kbd-k06-devtools-c', skill: 'keyboard.devtools.open', title: 'On another page', task: 'Open DevTools on the status page to see why it is blank.', spec: page('/status'), goal: (w) => dt(w) !== null, hint: 'DevTools is closed.', success: 'DevTools open.', method: [['k:devtools.toggle']], reference: [cmd('devtools.toggle')], confusions: openConf, confusion: 'DevTools opens on the panel you used last.', wrong: undefined }),
];

const inspectConf: Confusion[] = [{ token: 'k:devtools.toggle', misconception: 'opened-devtools-only', explanation: 'DevTools is open but the element picker is not armed: use the inspect shortcut.' }, { token: 'k:term.copy', misconception: 'copy-not-inspect', explanation: 'That is a terminal copy, not the browser.' }];
const inspectText = (p: DesktopProfileId) => (p === 'macos' ? 'Shift + Command + C arms the element picker.' : 'Ctrl + Shift + C arms the element picker.');
const picking = (w: World) => dt(w)?.picker === true && dt(w)?.panel === 'elements';
const inspect: WorldScenario[] = [
  sc({ id: 'kbd-k06-inspect-a', skill: 'keyboard.devtools.inspect', title: 'Pick an element', task: 'Arm the element picker to inspect a button on the page.', spec: page('/docs'), goal: picking, hint: 'The element picker is not armed.', success: 'Picker armed.', method: [['k:devtools.inspect']], reference: [cmd('devtools.inspect')], confusions: inspectConf, confusion: inspectText, wrong: { steps: [cmd('devtools.toggle')], misconception: 'opened-devtools-only' } }),
  sc({ id: 'kbd-k06-inspect-b', skill: 'keyboard.devtools.inspect', title: 'From the Console', task: 'DevTools shows the Console. Arm the element picker.', spec: page('/docs', { panel: 'console' }), goal: picking, hint: 'The picker is not armed in Elements.', success: 'Picker armed.', method: [['k:devtools.inspect']], reference: [cmd('devtools.inspect')], confusions: inspectConf, confusion: 'The inspect shortcut also switches to Elements.', wrong: undefined }),
  sc({ id: 'kbd-k06-inspect-c', skill: 'keyboard.devtools.inspect', title: 'Inspect the menu', task: 'On the status page, arm the picker to inspect the menu.', spec: page('/status'), goal: picking, hint: 'The picker is not armed.', success: 'Picker armed.', method: [['k:devtools.inspect']], reference: [cmd('devtools.inspect')], confusions: inspectConf, confusion: inspectText, wrong: undefined }),
];

const consoleConf: Confusion[] = [{ token: 'k:devtools.inspect', misconception: 'inspect-not-console', explanation: 'C arms the picker; J opens the Console.' }];
const consoleText = (p: DesktopProfileId) => (p === 'macos' ? 'Option + Command + J opens the Console.' : 'Ctrl + Shift + J opens the Console.');
const onConsole = (w: World) => dt(w)?.panel === 'console';
const consoleSc: WorldScenario[] = [
  sc({ id: 'kbd-k06-console-a', skill: 'keyboard.devtools.console', title: 'Read the errors', task: 'Open the Console to read the page errors.', spec: page('/status'), goal: onConsole, hint: 'The Console is not shown.', success: 'Console open.', method: [['k:devtools.console']], reference: [cmd('devtools.console')], confusions: consoleConf, confusion: consoleText, wrong: { steps: [cmd('devtools.inspect')], misconception: 'inspect-not-console' } }),
  sc({ id: 'kbd-k06-console-b', skill: 'keyboard.devtools.console', title: 'From Elements', task: 'DevTools shows Elements. Jump straight to the Console.', spec: page('/docs', { panel: 'elements' }), goal: onConsole, hint: 'The Console is not shown.', success: 'On the Console.', method: [['k:devtools.console']], reference: [cmd('devtools.console')], confusions: consoleConf, confusion: consoleText, wrong: undefined }),
  sc({ id: 'kbd-k06-console-c', skill: 'keyboard.devtools.console', title: 'Second tab', task: 'On this tab, open the Console to test a line of JavaScript.', spec: page('/docs', undefined, ['/docs', '/mail']), goal: onConsole, hint: 'The Console is not shown.', success: 'Console open.', method: [['k:devtools.console']], reference: [cmd('devtools.console')], confusions: consoleConf, confusion: 'DevTools belongs to one tab.', wrong: undefined }),
];

const menuConf: Confusion[] = [{ token: 'k:browser.private', misconception: 'private-window-not-command-menu', explanation: 'With the page focused, Ctrl + Shift + P is the browser\'s own shortcut. Open DevTools first.', profiles: NOT_MAC }, { token: 'k:code.palette', misconception: 'editor-palette', explanation: 'That is the code editor.' }];
const menuText = (p: DesktopProfileId) => `${p === 'macos' ? 'Command' : 'Ctrl'} + Shift + P inside DevTools opens Run command.`;
const menu: WorldScenario[] = [
  sc({ id: 'kbd-k06-command-menu-a', skill: 'keyboard.devtools.command-menu', title: 'Show Network', task: 'Use the DevTools command menu to show the Network panel.', spec: page('/docs', {}), goal: (w) => dt(w)?.panel === 'network', hint: 'The Network panel is not shown.', success: 'Network shown.', method: [['k:devtools.command-menu'], ['e:devtools.command']], reference: [cmd('devtools.command-menu'), type('network'), key('Enter')], confusions: menuConf, confusion: menuText, wrong: undefined }),
  sc({ id: 'kbd-k06-command-menu-b', skill: 'keyboard.devtools.command-menu', title: 'Disable JavaScript', task: 'Open DevTools, then disable JavaScript from its command menu.', spec: page('/status'), goal: (w) => dt(w)?.javascript === false, hint: 'JavaScript is still enabled.', success: 'JavaScript disabled.', method: [['k:devtools.command-menu'], ['e:devtools.command']], reference: [cmd('devtools.toggle'), cmd('devtools.command-menu'), type('disable java'), key('Enter')], confusions: menuConf, confusion: menuText, wrong: (p) => (p === 'macos' ? undefined : { steps: [key('ctrl+shift+p')], misconception: 'private-window-not-command-menu' }) }),
  sc({ id: 'kbd-k06-command-menu-c', skill: 'keyboard.devtools.command-menu', title: 'Show Sources', task: 'Use the command menu to show the Sources panel.', spec: page('/docs', { panel: 'console' }), goal: (w) => dt(w)?.panel === 'sources', hint: 'Sources is not shown.', success: 'Sources shown.', method: [['k:devtools.command-menu'], ['e:devtools.command']], reference: [cmd('devtools.command-menu'), type('sources'), key('Enter')], confusions: menuConf, confusion: 'Any panel or setting is one search away.', wrong: undefined }),
];

const deviceConf: Confusion[] = [{ token: 'k:zoom.*', misconception: 'zoom-not-device', explanation: 'Zooming the page is not a phone viewport. Toggle the device toolbar.' }];
const deviceText = (p: DesktopProfileId) => `${p === 'macos' ? 'Shift + Command' : 'Ctrl + Shift'} + M with DevTools focused.`;
const device: WorldScenario[] = [
  sc({ id: 'kbd-k06-device-a', skill: 'keyboard.devtools.device-toolbar', title: 'Phone view', task: 'Show the page in a phone-sized viewport (device toolbar).', spec: page('/docs', {}), goal: (w) => dt(w)?.device === true, hint: 'The device toolbar is off.', success: 'Device toolbar on.', method: [['k:devtools.device']], reference: [cmd('devtools.device')], confusions: deviceConf, confusion: deviceText, wrong: { steps: [cmd('zoom.out')], misconception: 'zoom-not-device' } }),
  sc({ id: 'kbd-k06-device-b', skill: 'keyboard.devtools.device-toolbar', title: 'Back to desktop', task: 'Turn the device toolbar off again.', spec: page('/docs', { device: true }), goal: (w) => dt(w)?.device === false, hint: 'The device toolbar is still on.', success: 'Device toolbar off.', method: [['k:devtools.device']], reference: [cmd('devtools.device')], confusions: deviceConf, confusion: 'The same shortcut toggles it.', wrong: undefined }),
  sc({ id: 'kbd-k06-device-c', skill: 'keyboard.devtools.device-toolbar', title: 'Open, then phone view', task: 'Open DevTools, then turn on the device toolbar.', spec: page('/status'), goal: (w) => dt(w)?.device === true, hint: 'The device toolbar is off.', success: 'Phone view.', method: [['k:devtools.toggle'], ['k:devtools.device']], reference: [cmd('devtools.toggle'), cmd('devtools.device')], confusions: deviceConf, confusion: 'The device toolbar shortcut only works inside DevTools.', wrong: undefined }),
];

const hard = (w: World) => {
  const c = web(w);
  return (c?.tabs[c.active]?.hardLoads ?? 0) > 0;
};
const hardConf: Confusion[] = [{ token: 'k:browser.reload', misconception: 'normal-reload-uses-cache', explanation: 'A normal reload may reuse cached files. Add Shift for a hard reload.' }];
const hardText = (p: DesktopProfileId) => (p === 'macos' ? 'Shift + Command + R bypasses the cache.' : 'Ctrl + Shift + R (or Ctrl + F5) bypasses the cache.');
const hardReload: WorldScenario[] = [
  sc({ id: 'kbd-k06-hard-reload-a', skill: 'keyboard.devtools.hard-reload', title: 'Bypass the cache', task: 'You changed the CSS but see the old page. Hard-reload it.', spec: page('/docs'), goal: hard, hint: 'No hard reload yet.', success: 'Reloaded without the cache.', method: [['k:browser.hard-reload']], reference: [cmd('browser.hard-reload')], confusions: hardConf, confusion: hardText, wrong: { steps: [cmd('browser.reload')], misconception: 'normal-reload-uses-cache' } }),
  sc({ id: 'kbd-k06-hard-reload-b', skill: 'keyboard.devtools.hard-reload', title: 'With DevTools open', task: 'DevTools is open. Hard-reload the page.', spec: page('/status', { panel: 'network', focused: false }), goal: hard, hint: 'No hard reload yet.', success: 'Hard reload.', method: [['k:browser.hard-reload']], reference: [cmd('browser.hard-reload')], confusions: hardConf, confusion: 'With DevTools open, right-clicking reload also offers "Empty cache and hard reload".', wrong: undefined }),
  sc({ id: 'kbd-k06-hard-reload-c', skill: 'keyboard.devtools.hard-reload', title: 'The right tab', task: 'Hard-reload this tab (the mail page).', spec: page('/mail', undefined, ['/docs', '/mail']), goal: hard, hint: 'No hard reload yet.', success: 'Hard reload.', method: [['k:browser.hard-reload']], reference: [cmd('browser.hard-reload')], confusions: hardConf, confusion: hardText, wrong: undefined }),
];

export const DEVTOOLS_SCENARIOS: readonly WorldScenario[] = [...open, ...inspect, ...consoleSc, ...menu, ...device, ...hardReload];
