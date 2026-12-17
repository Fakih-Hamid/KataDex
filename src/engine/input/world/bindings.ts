/**
 * Chords of the simulated computer, per desktop profile and per app context.
 *
 * Every taught row cites the content skill whose reference answer documents it (`skill`): the chord
 * spelling, the verification label and the vendor sources live in `src/content/skills/*.json`,
 * and this table must follow them (a test cross-checks a sample). Editing chords inside a text
 * field (word moves, undo, clipboard…) come from `keyboard/bindings.ts`.
 *
 * Context order when a chord is resolved (see `keys.ts`): system → overlays → the focused app →
 * its text field. System chords are usually intercepted by the learner's own OS or browser too
 * (`hostReserved`): the UI then recommends the on-screen keyboard.
 */
import type { DesktopProfileId } from '../../shared/types.ts';
import type { Chord, Modifier } from '../types.ts';
import { chordKey } from '../keyboard/bindings.ts';

export type WorldContext = 'system' | 'app' | 'editor' | 'terminal' | 'browser' | 'files' | 'text' | 'code' | 'devtools';

export interface WorldBinding {
  readonly id: string;
  readonly profile: DesktopProfileId;
  readonly context: WorldContext;
  readonly chord: Chord;
  readonly command: string;
  /** Numeric argument (tab number, workspace number). */
  readonly arg?: number;
  /**
   * Content skill documenting this chord, or null for an everyday chord the simulated computer needs
   * (save, copy, close a tab…) but that the curriculum does not teach as a skill.
   */
  readonly skill: string | null;
  /** 'alternative' rows are accepted but the reference solution prefers the first default. */
  readonly status: 'default' | 'alternative';
  /** The learner's own OS or browser usually acts on this chord before a web page sees it. */
  readonly hostReserved?: boolean;
}

const MOD_NAMES: Readonly<Record<string, Modifier>> = { ctrl: 'ctrl', alt: 'alt', shift: 'shift', meta: 'meta', fn: 'fn' };
const KEY_NAMES: Readonly<Record<string, string>> = { Space: ' ', Plus: '+', Minus: '-' };

/** 'shift+meta+t' → { key: 't', modifiers: ['shift', 'meta'] }. The last segment is the key. */
export function parseChord(spec: string): Chord {
  const parts = spec.split('+');
  const keyPart = parts.pop() ?? '';
  const modifiers: Modifier[] = [];
  for (const p of parts) {
    const m = MOD_NAMES[p];
    if (m === undefined) throw new Error(`bad modifier in ${spec}`);
    modifiers.push(m);
  }
  return { key: KEY_NAMES[keyPart] ?? keyPart, modifiers };
}

const rows: WorldBinding[] = [];
const seen = new Map<string, number>();

function add(profile: DesktopProfileId, context: WorldContext, chords: string | readonly string[], command: string, skill: string | null, opts: { arg?: number; reserved?: boolean } = {}): void {
  const list = typeof chords === 'string' ? [chords] : chords;
  list.forEach((c, i) => {
    const base = `${profile}.${context}.${command}${opts.arg !== undefined ? `.${opts.arg}` : ''}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    rows.push({
      id: n === 0 ? base : `${base}.${n}`,
      profile,
      context,
      chord: parseChord(c),
      command,
      skill,
      status: i === 0 && n === 0 ? 'default' : 'alternative',
      ...(opts.arg !== undefined ? { arg: opts.arg } : {}),
      ...(opts.reserved === true ? { hostReserved: true } : {}),
    });
  });
}

const R = { reserved: true } as const;
const ALL: readonly DesktopProfileId[] = ['macos', 'windows11', 'gnome', 'kde'];
const NON_MAC: readonly DesktopProfileId[] = ['windows11', 'gnome', 'kde'];
const M = (p: DesktopProfileId): string => (p === 'macos' ? 'meta' : 'ctrl');

/* ================================================================== system (window manager, shell UI) */

// macOS — Mac keyboard shortcuts (support.apple.com/102650) and the skills' cited pages.
add('macos', 'system', 'meta+Tab', 'app.switch-next', null, R);
add('macos', 'system', 'shift+meta+Tab', 'app.switch-prev', null, R);
add('macos', 'system', 'meta+`', 'app.cycle-windows', 'keyboard.window.cycle-same-app', R);
add('macos', 'system', ['fn+F11', 'fn+h'], 'desktop.toggle', null, R);
add('macos', 'system', 'meta+m', 'window.minimize', null, R);
add('macos', 'system', 'meta+h', 'app.hide', null, R);
add('macos', 'system', 'ctrl+meta+f', 'window.fullscreen', null, R);
add('macos', 'system', 'fn+ctrl+f', 'window.fill', null, R);
add('macos', 'system', 'fn+ctrl+ArrowLeft', 'window.snap-left', 'keyboard.window.snap-left-right', R);
add('macos', 'system', 'fn+ctrl+ArrowRight', 'window.snap-right', 'keyboard.window.snap-left-right', R);
add('macos', 'system', 'fn+ctrl+shift+ArrowLeft', 'window.tile-left-right', 'keyboard.window.snap-left-right', R);
add('macos', 'system', 'fn+ctrl+c', 'window.center', 'trackpad.windows.recover-offscreen', R);
add('macos', 'system', 'ctrl+ArrowUp', 'overview.toggle', 'keyboard.window.overview', R);
add('macos', 'system', 'ctrl+ArrowDown', 'app-expose', 'keyboard.window.overview', R);
add('macos', 'system', 'ctrl+ArrowLeft', 'workspace.prev', 'keyboard.workspace.switch', R);
add('macos', 'system', 'ctrl+ArrowRight', 'workspace.next', 'keyboard.workspace.switch', R);
add('macos', 'system', 'meta+Space', 'launcher.spotlight', 'keyboard.app.launcher-search', R);
add('macos', 'system', 'ctrl+meta+q', 'screen.lock', null, R);
add('macos', 'system', 'shift+meta+3', 'screenshot.full', null, R);
add('macos', 'system', 'shift+meta+4', 'screenshot.region', null, R);
add('macos', 'system', 'shift+meta+5', 'screenshot.toolbar', null, R);
add('macos', 'system', ['ctrl+meta+Space', 'fn+e'], 'emoji.open', null, R);
add('macos', 'system', 'alt+meta+8', 'magnify.toggle', null, R);
add('macos', 'system', ['alt+meta+=', 'alt+meta+Plus'], 'magnify.in', null, R);
add('macos', 'system', 'alt+meta+-', 'magnify.out', null, R);
add('macos', 'system', 'ctrl+F2', 'menu.bar', 'keyboard.focus.menu-bar', R);
add('macos', 'system', 'meta+q', 'app.quit', null, R);
add('macos', 'system', 'alt+meta+w', 'app.close-all', null, R);

// Windows 11 — Keyboard shortcuts in Windows (Microsoft Support) and the skills' cited pages.
add('windows11', 'system', 'alt+Tab', 'app.switch-next', null, R);
add('windows11', 'system', 'alt+shift+Tab', 'app.switch-prev', null, R);
add('windows11', 'system', 'alt+Escape', 'window.send-back', 'keyboard.window.cycle-same-app', R);
add('windows11', 'system', 'meta+d', 'desktop.toggle', null, R);
add('windows11', 'system', 'meta+m', 'desktop.minimize-all', null, R);
add('windows11', 'system', 'meta+,', 'desktop.peek', null, R);
add('windows11', 'system', 'meta+ArrowDown', 'window.restore-or-minimize', null, R);
add('windows11', 'system', 'meta+Home', 'windows.minimize-others', null, R);
add('windows11', 'system', 'meta+ArrowUp', 'window.maximize', null, R);
add('windows11', 'system', 'meta+ArrowLeft', 'window.snap-left', 'keyboard.window.snap-left-right', R);
add('windows11', 'system', 'meta+ArrowRight', 'window.snap-right', 'keyboard.window.snap-left-right', R);
add('windows11', 'system', 'meta+z', 'snap.layouts', 'keyboard.window.snap-left-right', R);
add('windows11', 'system', 'meta+Tab', 'overview.toggle', 'keyboard.window.overview', R);
add('windows11', 'system', 'ctrl+meta+ArrowLeft', 'workspace.prev', 'keyboard.workspace.switch', R);
add('windows11', 'system', 'ctrl+meta+ArrowRight', 'workspace.next', 'keyboard.workspace.switch', R);
add('windows11', 'system', 'ctrl+meta+d', 'workspace.new', 'keyboard.workspace.switch', R);
add('windows11', 'system', 'ctrl+meta+F4', 'workspace.close', 'keyboard.workspace.switch', R);
add('windows11', 'system', 'Meta', 'launcher.start', 'keyboard.app.launcher-search', R);
add('windows11', 'system', 'meta+s', 'launcher.search', 'keyboard.app.launcher-search', R);
add('windows11', 'system', 'meta+l', 'screen.lock', null, R);
add('windows11', 'system', 'shift+meta+s', 'screenshot.region', null, R);
add('windows11', 'system', 'meta+PrintScreen', 'screenshot.full', null, R);
add('windows11', 'system', 'alt+PrintScreen', 'screenshot.window', null, R);
add('windows11', 'system', ['meta+.', 'meta+;'], 'emoji.open', null, R);
add('windows11', 'system', ['meta+=', 'meta+Plus', 'shift+meta+='], 'magnify.in', null, R);
add('windows11', 'system', 'meta+-', 'magnify.out', null, R);
add('windows11', 'system', 'meta+Escape', 'magnify.off', null, R);
add('windows11', 'system', ['F10', 'Alt'], 'menu.bar', 'keyboard.focus.menu-bar');
add('windows11', 'system', 'alt+Space', 'menu.window', 'keyboard.focus.menu-bar', R);
add('windows11', 'system', ['shift+F10', 'ContextMenu'], 'context-menu', 'keyboard.focus.context-menu');
add('windows11', 'system', 'meta+n', 'notifications.toggle', 'trackpad.windows.notification-centre', R);
add('windows11', 'system', 'meta+w', 'widgets.toggle', 'trackpad.windows.notification-centre', R);
add('windows11', 'system', 'alt+F4', 'window.close', null, R);
add('windows11', 'system', 'shift+meta+ArrowLeft', 'window.to-this-display', 'trackpad.windows.recover-offscreen', R);
add('windows11', 'system', 'shift+meta+ArrowRight', 'window.to-this-display', 'trackpad.windows.recover-offscreen', R);

// GNOME — Useful keyboard shortcuts (GNOME Help) and the skills' cited pages.
add('gnome', 'system', 'meta+Tab', 'app.switch-next', null, R);
add('gnome', 'system', 'shift+meta+Tab', 'app.switch-prev', null, R);
add('gnome', 'system', ['meta+`', 'alt+F6'], 'app.cycle-windows', 'keyboard.window.cycle-same-app', R);
add('gnome', 'system', 'meta+h', 'window.minimize', null, R);
add('gnome', 'system', ['meta+ArrowUp', 'alt+F10'], 'window.maximize', null, R);
add('gnome', 'system', ['meta+ArrowDown', 'alt+F5'], 'window.restore', null, R);
add('gnome', 'system', 'meta+ArrowLeft', 'window.snap-left', 'keyboard.window.snap-left-right', R);
add('gnome', 'system', 'meta+ArrowRight', 'window.snap-right', 'keyboard.window.snap-left-right', R);
add('gnome', 'system', 'Meta', 'overview.toggle', 'keyboard.window.overview', R);
add('gnome', 'system', 'meta+PageUp', 'workspace.prev', 'keyboard.workspace.switch', R);
add('gnome', 'system', 'meta+PageDown', 'workspace.next', 'keyboard.workspace.switch', R);
add('gnome', 'system', 'alt+F2', 'launcher.run', 'keyboard.app.launcher-search', R);
add('gnome', 'system', 'meta+a', 'launcher.apps', 'keyboard.app.launcher-search', R);
add('gnome', 'system', 'meta+l', 'screen.lock', null, R);
add('gnome', 'system', 'PrintScreen', 'screenshot.ui', null, R);
add('gnome', 'system', 'shift+PrintScreen', 'screenshot.full', null, R);
add('gnome', 'system', 'alt+PrintScreen', 'screenshot.window', null, R);
add('gnome', 'system', 'alt+meta+8', 'magnify.toggle', null, R);
add('gnome', 'system', 'alt+meta+=', 'magnify.in', null, R);
add('gnome', 'system', 'alt+meta+-', 'magnify.out', null, R);
add('gnome', 'system', 'F10', 'menu.bar', 'keyboard.focus.menu-bar');
add('gnome', 'system', 'alt+Space', 'menu.window', 'keyboard.focus.menu-bar', R);
add('gnome', 'system', ['shift+F10', 'ContextMenu'], 'context-menu', 'keyboard.focus.context-menu');
add('gnome', 'system', 'meta+v', 'notifications.toggle', 'trackpad.windows.notification-centre', R);
add('gnome', 'system', 'alt+F7', 'window.move-mode', 'trackpad.windows.recover-offscreen', R);
add('gnome', 'system', 'alt+F4', 'window.close', null, R);

// KDE Plasma — defaults from the skills' answers (several unverified; settings paths in the content).
add('kde', 'system', 'alt+Tab', 'app.switch-next', null, R);
add('kde', 'system', 'alt+shift+Tab', 'app.switch-prev', null, R);
add('kde', 'system', 'alt+`', 'app.cycle-windows', 'keyboard.window.cycle-same-app', R);
add('kde', 'system', 'ctrl+F12', 'desktop.peek', null, R);
add('kde', 'system', 'meta+d', 'desktop.toggle', null, R);
add('kde', 'system', 'meta+PageDown', 'window.minimize', null, R);
add('kde', 'system', 'meta+PageUp', 'window.maximize', null, R);
add('kde', 'system', 'meta+ArrowLeft', 'window.snap-left', 'keyboard.window.snap-left-right', R);
add('kde', 'system', 'meta+ArrowRight', 'window.snap-right', 'keyboard.window.snap-left-right', R);
add('kde', 'system', ['meta+w', 'ctrl+F9'], 'overview.toggle', 'keyboard.window.overview', R);
for (let n = 1; n <= 4; n++) add('kde', 'system', `ctrl+F${n}`, 'workspace.goto', 'keyboard.workspace.switch', { arg: n, reserved: true });
add('kde', 'system', 'ctrl+meta+ArrowLeft', 'workspace.prev', 'keyboard.workspace.switch', R);
add('kde', 'system', 'ctrl+meta+ArrowRight', 'workspace.next', 'keyboard.workspace.switch', R);
add('kde', 'system', ['alt+Space', 'alt+F2'], 'launcher.krunner', 'keyboard.app.launcher-search', R);
add('kde', 'system', 'Meta', 'launcher.kickoff', 'keyboard.app.launcher-search', R);
add('kde', 'system', ['meta+l', 'ctrl+alt+l'], 'screen.lock', null, R);
add('kde', 'system', 'PrintScreen', 'screenshot.ui', null, R);
add('kde', 'system', 'shift+PrintScreen', 'screenshot.full', null, R);
add('kde', 'system', 'meta+PrintScreen', 'screenshot.window', null, R);
add('kde', 'system', 'shift+meta+PrintScreen', 'screenshot.region', null, R);
add('kde', 'system', 'meta+.', 'emoji.open', null, R);
add('kde', 'system', 'meta+=', 'magnify.in', null, R);
add('kde', 'system', 'meta+-', 'magnify.out', null, R);
add('kde', 'system', 'alt+F3', 'menu.window', 'keyboard.focus.menu-bar', R);
add('kde', 'system', ['ContextMenu', 'shift+F10'], 'context-menu', 'keyboard.focus.context-menu');
add('kde', 'system', 'alt+F4', 'window.close', null, R);

/* ================================================================== any focused app */

for (const p of ALL) {
  const m = M(p);
  add(p, 'app', [`${m}+=`, `${m}+Plus`, `shift+${m}+=`], 'zoom.in', null);
  add(p, 'app', `${m}+-`, 'zoom.out', null);
  add(p, 'app', `${m}+0`, 'zoom.reset', null);
}
// New window / document. GNOME Terminal and Konsole use Shift, see the terminal rows.
add('macos', 'app', 'meta+n', 'window.new', null, R);
for (const p of NON_MAC) add(p, 'app', 'ctrl+n', 'window.new', null, R);
add('macos', 'app', 'meta+w', 'window.close-tab', null, R);
add('windows11', 'app', 'ctrl+w', 'window.close-tab', null, R);
add('gnome', 'app', 'ctrl+w', 'window.close-tab', null, R);
add('kde', 'app', 'ctrl+w', 'window.close-tab', null, R);
add('kde', 'app', 'ctrl+q', 'app.quit', null);

/* ================================================================== editor (TextEdit, Notepad, Text Editor, Kate) */

for (const p of ALL) add(p, 'editor', `${M(p)}+s`, 'doc.save', null);
add('macos', 'editor', 'shift+meta+s', 'doc.save-as', null);
add('kde', 'editor', 'ctrl+shift+s', 'doc.save-as', null);
for (const p of ALL) add(p, 'editor', `${M(p)}+f`, 'find.open', null);
add('macos', 'editor', 'meta+g', 'find.next', null);
add('macos', 'editor', 'shift+meta+g', 'find.prev', null);
add('windows11', 'editor', ['F3', 'ctrl+g'], 'find.next', null);
add('windows11', 'editor', 'ctrl+shift+g', 'find.prev', null);
add('gnome', 'editor', 'ctrl+g', 'find.next', null);
add('gnome', 'editor', 'ctrl+shift+g', 'find.prev', null);
add('kde', 'editor', 'F3', 'find.next', null);
add('kde', 'editor', 'shift+F3', 'find.prev', null);
add('windows11', 'editor', 'ctrl+h', 'replace.open', null);
add('gnome', 'editor', 'ctrl+h', 'replace.open', null);
add('kde', 'editor', 'ctrl+r', 'replace.open', null);
add('macos', 'editor', 'alt+shift+meta+v', 'paste.plain', null);
add('windows11', 'editor', 'ctrl+shift+v', 'paste.plain', null);
add('gnome', 'editor', 'ctrl+shift+v', 'paste.plain', null);
add('macos', 'editor', 'alt+Backspace', 'delete.word-back', 'keyboard.delete.word');
add('macos', 'editor', 'alt+Delete', 'delete.word-fwd', 'keyboard.delete.word');
for (const p of NON_MAC) {
  add(p, 'editor', 'ctrl+Backspace', 'delete.word-back', 'keyboard.delete.word');
  add(p, 'editor', 'ctrl+Delete', 'delete.word-fwd', 'keyboard.delete.word');
}
for (const p of ALL) {
  add(p, 'editor', 'PageDown', 'page.down', null);
  add(p, 'editor', 'PageUp', 'page.up', null);
}
// macOS: Home / End (Fn + ← / Fn + →) scroll to the beginning / end of the document.
add('macos', 'editor', 'Home', 'view.top', null);
add('macos', 'editor', 'End', 'view.bottom', null);
// GNOME text fields: Ctrl + . / Ctrl + ; open the emoji chooser (app-dependent).
add('gnome', 'text', ['ctrl+.', 'ctrl+;'], 'emoji.open', null);

/* ================================================================== browser (Safari, Edge, Firefox) */

for (const p of ALL) {
  const m = M(p);
  add(p, 'browser', `${m}+t`, 'tab.new', null, R);
  add(p, 'browser', `shift+${m}+t`, 'browser.tab-reopen', 'keyboard.browser.reopen-closed-tab', R);
  for (let n = 1; n <= 8; n++) add(p, 'browser', `${m}+${n}`, 'browser.tab-goto', null, { arg: n });
  add(p, 'browser', `${m}+9`, 'browser.tab-last', null);
}
add('macos', 'browser', ['ctrl+Tab', 'shift+meta+]'], 'browser.tab-next', null, R);
add('macos', 'browser', ['ctrl+shift+Tab', 'shift+meta+['], 'browser.tab-prev', null, R);
add('windows11', 'browser', ['ctrl+Tab', 'ctrl+PageDown'], 'browser.tab-next', null, R);
add('windows11', 'browser', ['ctrl+shift+Tab', 'ctrl+PageUp'], 'browser.tab-prev', null, R);
add('gnome', 'browser', ['ctrl+PageDown', 'ctrl+Tab'], 'browser.tab-next', null, R);
add('gnome', 'browser', ['ctrl+PageUp', 'ctrl+shift+Tab'], 'browser.tab-prev', null, R);
add('kde', 'browser', 'ctrl+Tab', 'browser.tab-next', null, R);
add('kde', 'browser', 'ctrl+shift+Tab', 'browser.tab-prev', null, R);
add('macos', 'browser', 'meta+l', 'browser.address', null, R);
add('windows11', 'browser', ['alt+d', 'ctrl+l'], 'browser.address', null, R);
add('gnome', 'browser', ['ctrl+l', 'alt+d', 'F6'], 'browser.address', null, R);
add('kde', 'browser', ['ctrl+l', 'F6'], 'browser.address', null, R);
add('windows11', 'browser', 'F6', 'browser.address', 'keyboard.focus.navigate', R);
add('macos', 'browser', 'meta+r', 'browser.reload', null, R);
for (const p of NON_MAC) add(p, 'browser', ['F5', 'ctrl+r'], 'browser.reload', null, R);
add('macos', 'browser', 'meta+[', 'browser.back', null, R);
add('macos', 'browser', 'meta+]', 'browser.forward', null, R);
for (const p of NON_MAC) {
  add(p, 'browser', 'alt+ArrowLeft', 'browser.back', null, R);
  add(p, 'browser', 'alt+ArrowRight', 'browser.forward', null, R);
}
add('macos', 'browser', 'shift+meta+n', 'browser.private', null, R);
for (const p of NON_MAC) add(p, 'browser', ['ctrl+shift+n', 'ctrl+shift+p'], 'browser.private', null, R);

/* ================================================================== file manager (Finder, File Explorer, Files, Dolphin) */

add('macos', 'files', 'Enter', 'files.rename', null);
for (const p of NON_MAC) add(p, 'files', 'F2', 'files.rename', null);
add('macos', 'files', ['meta+ArrowDown', 'meta+o'], 'files.open', null);
for (const p of NON_MAC) add(p, 'files', 'Enter', 'files.open', null);
add('macos', 'files', 'meta+ArrowUp', 'files.parent', null);
for (const p of NON_MAC) add(p, 'files', 'alt+ArrowUp', 'files.parent', null);
add('macos', 'files', 'shift+meta+.', 'files.hidden', 'keyboard.files.show-hidden');
add('gnome', 'files', 'ctrl+h', 'files.hidden', 'keyboard.files.show-hidden');
add('kde', 'files', ['alt+.', 'ctrl+h'], 'files.hidden', 'keyboard.files.show-hidden');
for (const p of ALL) {
  add(p, 'files', 'ArrowDown', 'files.select-next', null);
  add(p, 'files', 'ArrowUp', 'files.select-prev', null);
}
add('kde', 'files', 'F10', 'menu.bar', 'keyboard.focus.menu-bar');
for (const p of ['windows11', 'gnome', 'kde'] as const) add(p, 'files', 'F6', 'focus.pane', 'keyboard.focus.navigate');

/* ================================================================== terminal (Terminal.app + zsh, Windows Terminal + PowerShell, GNOME Terminal + bash, Konsole + bash) */

for (const p of ['macos', 'gnome', 'kde'] as const) {
  add(p, 'terminal', 'ctrl+a', 'term.line-start', 'keyboard.terminal.line-start-end');
  add(p, 'terminal', 'ctrl+e', 'term.line-end', 'keyboard.terminal.line-start-end');
  add(p, 'terminal', 'ctrl+k', 'term.kill-end', 'keyboard.terminal.kill-to-end');
  add(p, 'terminal', 'ctrl+u', p === 'macos' ? 'term.kill-line' : 'term.kill-start', 'keyboard.terminal.cancel-line');
  add(p, 'terminal', 'ctrl+c', 'term.interrupt', 'keyboard.terminal.cancel-line');
  add(p, 'terminal', 'ctrl+w', 'term.kill-word-back-ws', 'keyboard.terminal.delete-word');
  add(p, 'terminal', 'ctrl+l', 'term.clear', 'keyboard.terminal.clear-screen');
  add(p, 'terminal', 'ctrl+d', 'term.eof', 'keyboard.terminal.eof');
  add(p, 'terminal', 'ctrl+r', 'term.history-search', 'keyboard.terminal.history-search');
}
// Terminal.app: Option + D deletes the next word when "Use Option as Meta key" is on.
add('macos', 'terminal', 'alt+d', 'term.kill-word-fwd', 'keyboard.terminal.delete-word');
for (const p of ['gnome', 'kde'] as const) {
  add(p, 'terminal', 'alt+Backspace', 'term.kill-word-back', 'keyboard.terminal.delete-word');
  add(p, 'terminal', 'alt+d', 'term.kill-word-fwd', 'keyboard.terminal.delete-word');
}
add('windows11', 'terminal', 'Home', 'term.line-start', 'keyboard.terminal.line-start-end');
add('windows11', 'terminal', 'End', 'term.line-end', 'keyboard.terminal.line-start-end');
add('windows11', 'terminal', 'ctrl+a', 'term.select-line', 'keyboard.terminal.line-start-end');
add('windows11', 'terminal', 'ctrl+End', 'term.kill-end', 'keyboard.terminal.kill-to-end');
add('windows11', 'terminal', 'Escape', 'term.revert', 'keyboard.terminal.cancel-line');
add('windows11', 'terminal', 'ctrl+Home', 'term.kill-start', 'keyboard.terminal.cancel-line');
add('windows11', 'terminal', 'ctrl+c', 'term.copy-or-interrupt', 'keyboard.clipboard.copy-vs-interrupt');
add('windows11', 'terminal', ['ctrl+Backspace', 'ctrl+w'], 'term.kill-word-back', 'keyboard.terminal.delete-word');
add('windows11', 'terminal', ['ctrl+Delete', 'alt+d'], 'term.kill-word-fwd', 'keyboard.terminal.delete-word');
add('windows11', 'terminal', 'ctrl+l', 'term.clear', 'keyboard.terminal.clear-screen');
add('windows11', 'terminal', 'ctrl+r', 'term.history-search', 'keyboard.terminal.history-search');
add('windows11', 'terminal', 'F8', 'term.history-complete', 'keyboard.terminal.history-search');
add('windows11', 'terminal', 'ctrl+Space', 'term.complete-menu', 'keyboard.terminal.tab-completion');
for (const p of ALL) {
  add(p, 'terminal', 'Tab', 'term.complete', 'keyboard.terminal.tab-completion');
  add(p, 'terminal', 'Enter', 'term.enter', 'keyboard.terminal.history-search');
  add(p, 'terminal', 'ArrowUp', 'term.history-prev', 'keyboard.terminal.history-search');
  add(p, 'terminal', 'ArrowDown', 'term.history-next', 'keyboard.terminal.history-search');
}
// Copy, paste, interrupt
add('macos', 'terminal', 'meta+c', 'term.copy', 'keyboard.clipboard.copy-vs-interrupt');
add('macos', 'terminal', 'meta+v', 'term.paste', 'keyboard.terminal.paste');
add('windows11', 'terminal', 'ctrl+shift+c', 'term.copy', 'keyboard.clipboard.copy-vs-interrupt');
add('windows11', 'terminal', ['ctrl+v', 'ctrl+shift+v', 'shift+Insert'], 'term.paste', 'keyboard.terminal.paste');
add('gnome', 'terminal', 'ctrl+shift+c', 'term.copy', 'keyboard.clipboard.copy-vs-interrupt');
add('gnome', 'terminal', 'ctrl+shift+v', 'term.paste', 'keyboard.terminal.paste');
add('kde', 'terminal', 'ctrl+shift+c', 'term.copy', 'keyboard.clipboard.copy-vs-interrupt');
add('kde', 'terminal', ['ctrl+shift+v', 'ctrl+shift+Insert'], 'term.paste', 'keyboard.terminal.paste');
// bash reads Ctrl+V as "quoted insert": the next key is inserted literally, nothing is pasted.
add('gnome', 'terminal', 'ctrl+v', 'term.quoted-insert', 'keyboard.terminal.paste');
add('kde', 'terminal', 'ctrl+v', 'term.quoted-insert', 'keyboard.terminal.paste');
// Tabs
add('macos', 'terminal', ['shift+meta+]', 'ctrl+Tab'], 'term.tab-next', 'keyboard.terminal.cycle-tabs', R);
add('macos', 'terminal', ['shift+meta+[', 'ctrl+shift+Tab'], 'term.tab-prev', 'keyboard.terminal.cycle-tabs', R);
add('windows11', 'terminal', 'ctrl+Tab', 'term.tab-next', 'keyboard.terminal.cycle-tabs', R);
add('windows11', 'terminal', 'ctrl+shift+Tab', 'term.tab-prev', 'keyboard.terminal.cycle-tabs', R);
for (let n = 1; n <= 8; n++) add('windows11', 'terminal', `ctrl+alt+${n}`, 'term.tab-goto', 'keyboard.terminal.cycle-tabs', { arg: n });
add('gnome', 'terminal', 'ctrl+PageDown', 'term.tab-next', 'keyboard.terminal.cycle-tabs', R);
add('gnome', 'terminal', 'ctrl+PageUp', 'term.tab-prev', 'keyboard.terminal.cycle-tabs', R);
for (let n = 1; n <= 9; n++) add('gnome', 'terminal', `alt+${n}`, 'term.tab-goto', 'keyboard.terminal.cycle-tabs', { arg: n });
add('kde', 'terminal', 'shift+ArrowRight', 'term.tab-next', 'keyboard.terminal.cycle-tabs');
add('kde', 'terminal', 'shift+ArrowLeft', 'term.tab-prev', 'keyboard.terminal.cycle-tabs');
add('macos', 'terminal', 'meta+t', 'tab.new', null, R);
add('windows11', 'terminal', 'ctrl+shift+t', 'tab.new', null, R);
add('gnome', 'terminal', 'ctrl+shift+t', 'tab.new', null, R);
add('gnome', 'terminal', 'ctrl+shift+n', 'window.new', null, R);
add('kde', 'terminal', 'ctrl+shift+t', 'tab.new', null, R);
add('kde', 'terminal', 'ctrl+shift+n', 'window.new', null, R);
add('windows11', 'terminal', 'ctrl+shift+w', 'window.close-tab', null, R);
add('gnome', 'terminal', 'ctrl+shift+w', 'window.close-tab', null, R);
add('gnome', 'terminal', 'ctrl+shift+q', 'window.close', null, R);
add('kde', 'terminal', 'ctrl+shift+w', 'window.close-tab', null, R);
add('kde', 'terminal', 'ctrl+shift+q', 'app.quit', null, R);
// Find in the output
add('macos', 'terminal', 'meta+f', 'term.find', 'keyboard.terminal.find-in-output');
add('macos', 'terminal', 'meta+g', 'term.find-next', 'keyboard.terminal.find-in-output');
add('windows11', 'terminal', 'ctrl+shift+f', 'term.find', 'keyboard.terminal.find-in-output');
add('gnome', 'terminal', 'ctrl+shift+f', 'term.find', 'keyboard.terminal.find-in-output');
add('gnome', 'terminal', 'ctrl+shift+g', 'term.find-next', 'keyboard.terminal.find-in-output');
add('gnome', 'terminal', 'ctrl+shift+h', 'term.find-prev', 'keyboard.terminal.find-in-output');
add('kde', 'terminal', 'ctrl+shift+f', 'term.find', 'keyboard.terminal.find-in-output');
add('kde', 'terminal', 'F3', 'term.find-next', 'keyboard.terminal.find-in-output');
add('kde', 'terminal', 'shift+F3', 'term.find-prev', 'keyboard.terminal.find-in-output');
add('kde', 'terminal', 'ctrl+shift+k', 'term.clear-scrollback', 'keyboard.terminal.clear-screen');
add('kde', 'terminal', 'ctrl+shift+m', 'term.menubar', 'keyboard.focus.menu-bar');

/* ================================================================== code editor (VS Code default keyboard model) */

// Default keybindings from the official VS Code keyboard shortcut sheets (macOS, Windows, Linux).
// GNOME and KDE use the Linux sheet (it does not list Copy line up/down: that row is unverified). `fn+F..` rows: Mac laptops send the F-keys with Fn.
const LINUX: readonly DesktopProfileId[] = ['gnome', 'kde'];
const codeRows = (p: DesktopProfileId): void => {
  const mac = p === 'macos';
  const linux = LINUX.includes(p);
  const m = M(p);
  const c = (chords: string | readonly string[], command: string, skill: string, opts: { reserved?: boolean } = {}) => add(p, 'code', chords, command, skill, opts);
  c(mac ? [`shift+meta+p`, 'F1', 'fn+F1'] : ['ctrl+shift+p', 'F1'], 'code.palette', 'keyboard.code.command-palette', { reserved: !mac });
  c(`${m}+p`, 'code.quick-open', 'keyboard.code.quick-open');
  c(`shift+${m}+o`, 'code.go-to-symbol', 'keyboard.code.go-to-symbol');
  c('ctrl+g', 'code.go-to-line', 'keyboard.code.go-to-line');
  c('ctrl+`', 'code.toggle-terminal', 'keyboard.code.toggle-terminal');
  c(`${m}+b`, 'code.toggle-sidebar', 'keyboard.code.toggle-sidebar');
  c(`${m}+\\`, 'code.split', 'keyboard.code.split-editor');
  c('ctrl+Tab', 'code.next-editor', 'keyboard.code.switch-editor-tabs', R);
  c('ctrl+shift+Tab', 'code.prev-editor', 'keyboard.code.switch-editor-tabs', R);
  c(`shift+${m}+f`, 'code.search', 'keyboard.code.search-files');
  c(`${m}+d`, 'code.add-next', 'keyboard.code.add-next-occurrence');
  c(`shift+${m}+l`, 'code.select-all-occurrences', 'keyboard.code.select-all-occurrences');
  c(mac ? 'alt+meta+ArrowUp' : linux ? 'shift+alt+ArrowUp' : 'ctrl+alt+ArrowUp', 'code.cursor-above', 'keyboard.code.cursor-above-below');
  c(mac ? 'alt+meta+ArrowDown' : linux ? 'shift+alt+ArrowDown' : 'ctrl+alt+ArrowDown', 'code.cursor-below', 'keyboard.code.cursor-above-below');
  c('alt+ArrowUp', 'code.move-line-up', 'keyboard.code.move-line');
  c('alt+ArrowDown', 'code.move-line-down', 'keyboard.code.move-line');
  c(linux ? 'ctrl+shift+alt+ArrowUp' : 'shift+alt+ArrowUp', 'code.copy-line-up', 'keyboard.code.copy-line');
  c(linux ? 'ctrl+shift+alt+ArrowDown' : 'shift+alt+ArrowDown', 'code.copy-line-down', 'keyboard.code.copy-line');
  c(`shift+${m}+k`, 'code.delete-line', 'keyboard.code.delete-line', { reserved: p !== 'macos' });
  c(`${m}+/`, 'code.toggle-comment', 'keyboard.code.toggle-comment');
  c(mac ? 'ctrl+shift+meta+ArrowRight' : 'shift+alt+ArrowRight', 'code.expand', 'keyboard.code.expand-selection');
  c(mac ? 'ctrl+shift+meta+ArrowLeft' : 'shift+alt+ArrowLeft', 'code.shrink', 'keyboard.code.expand-selection');
  c(mac ? 'shift+alt+f' : linux ? 'ctrl+shift+i' : 'shift+alt+f', 'code.format', 'keyboard.code.format-document', { reserved: linux });
  c(mac ? ['F12', 'fn+F12'] : 'F12', 'code.definition', 'keyboard.code.go-to-definition', R);
  c(mac ? ['alt+F12', 'fn+alt+F12'] : linux ? 'ctrl+shift+F10' : 'alt+F12', 'code.peek', 'keyboard.code.peek-definition');
  c(mac ? ['F2', 'fn+F2'] : 'F2', 'code.rename', 'keyboard.code.rename-symbol');
  c(`${m}+.`, 'code.quick-fix', 'keyboard.code.quick-fix');
};
for (const p of ALL) codeRows(p);

/* ================================================================== browser developer tools (Chrome DevTools keyboard model) */

// Chrome DevTools keyboard shortcuts (developer.chrome.com/docs/devtools/shortcuts). Edge uses the same
// DevTools. The learner's own browser acts on these chords first: practise with the on-screen keyboard.
add('macos', 'browser', 'alt+meta+i', 'devtools.toggle', 'keyboard.devtools.open', R);
add('macos', 'browser', ['shift+meta+c', 'alt+meta+c'], 'devtools.inspect', 'keyboard.devtools.inspect', R);
add('macos', 'browser', 'alt+meta+j', 'devtools.console', 'keyboard.devtools.console', R);
add('macos', 'browser', 'shift+meta+r', 'browser.hard-reload', 'keyboard.devtools.hard-reload', R);
add('macos', 'devtools', 'shift+meta+p', 'devtools.command-menu', 'keyboard.devtools.command-menu', R);
add('macos', 'devtools', 'shift+meta+m', 'devtools.device', 'keyboard.devtools.device-toolbar', R);
for (const p of NON_MAC) {
  add(p, 'browser', ['F12', 'ctrl+shift+i'], 'devtools.toggle', 'keyboard.devtools.open', R);
  add(p, 'browser', 'ctrl+shift+c', 'devtools.inspect', 'keyboard.devtools.inspect', R);
  add(p, 'browser', 'ctrl+shift+j', 'devtools.console', 'keyboard.devtools.console', R);
  add(p, 'browser', ['ctrl+shift+r', 'ctrl+F5'], 'browser.hard-reload', 'keyboard.devtools.hard-reload', R);
  add(p, 'devtools', 'ctrl+shift+p', 'devtools.command-menu', 'keyboard.devtools.command-menu', R);
  add(p, 'devtools', 'ctrl+shift+m', 'devtools.device', 'keyboard.devtools.device-toolbar', R);
}

export const WORLD_BINDINGS: readonly WorldBinding[] = rows;

const index = new Map<string, WorldBinding[]>();
for (const b of WORLD_BINDINGS) {
  const k = `${b.profile}|${b.context}|${chordKey(b.chord)}`;
  const list = index.get(k) ?? [];
  list.push(b);
  index.set(k, list);
}

export function findWorldBinding(profile: DesktopProfileId, context: WorldContext, chord: Chord): WorldBinding | undefined {
  return index.get(`${profile}|${context}|${chordKey(chord)}`)?.[0];
}

/** Bindings for a command on a profile, default first. */
export function bindingsForCommand(profile: DesktopProfileId, command: string, arg?: number): readonly WorldBinding[] {
  return WORLD_BINDINGS.filter((b) => b.profile === profile && b.command === command && (arg === undefined || b.arg === arg)).sort((a, b) => (a.status === b.status ? 0 : a.status === 'default' ? -1 : 1));
}

export function worldBindingsFor(profile: DesktopProfileId, skill?: string): readonly WorldBinding[] {
  return WORLD_BINDINGS.filter((b) => b.profile === profile && (skill === undefined || b.skill === skill));
}
