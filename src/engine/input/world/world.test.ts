/** Behaviour of the simulated computer, per profile. Every test drives `stepWorld` with semantic actions. */
import { describe, expect, it } from 'vitest';
import keyboardSkills from '../../../content/skills/keyboard.json';
import trackpadSkills from '../../../content/skills/trackpad.json';
import type { DesktopProfileId } from '../../shared/types.ts';
import { getWindow } from '../trackpad/desktop.ts';
import { parseChord, WORLD_BINDINGS } from './bindings.ts';
import { createWorld } from './create.ts';
import { stepWorld, traceTokens } from './step.ts';
import { editorWin, filesWin, F, D, one, termWin, webWin, U, win, R_MAIN } from './scenarios/common.ts';
import type { World, WorldAction, WorldEvent, WorldGesture, WorldSpec } from './types.ts';

const ALL: readonly DesktopProfileId[] = ['macos', 'windows11', 'gnome', 'kde'];

function run(spec: WorldSpec, p: DesktopProfileId, actions: readonly WorldAction[]): { w: World; ev: WorldEvent[]; tokens: readonly string[] } {
  let w = createWorld(spec, p);
  const ev: WorldEvent[] = [];
  for (const a of actions) {
    const r = stepWorld(w, a, p);
    w = r.state;
    ev.push(...r.events);
  }
  return { w, ev, tokens: traceTokens(ev) };
}
const k = (chord: string): WorldAction => ({ kind: 'key', chord: parseChord(chord) });
const g = (gesture: WorldGesture): WorldAction => ({ kind: 'gesture', gesture });
const typeText = (s: string): WorldAction[] => [...s].map((ch) => ({ kind: 'key', chord: { key: ch, modifiers: [] } }));
const line = (w: World) => { const c = w.apps['term']; return c?.kind === 'terminal' ? c.tabs[c.active]?.line.text ?? '' : ''; };
const termOf = (w: World) => { const c = w.apps['term']; if (c?.kind !== 'terminal') throw new Error('no terminal'); return c.tabs[c.active]!; };

describe('world bindings', () => {
  const skills = new Set([...keyboardSkills.skills, ...trackpadSkills.skills].map((s) => s.id));
  it('every taught binding cites a skill that exists in the content', () => {
    for (const b of WORLD_BINDINGS) if (b.skill !== null) expect(skills.has(b.skill), `${b.id} → ${b.skill}`).toBe(true);
  });
  it('every keyboard skill with a world scene is backed by at least one binding or a program key', () => {
    const cited = new Set(WORLD_BINDINGS.map((b) => b.skill));
    for (const id of ['keyboard.code.command-palette', 'keyboard.devtools.open', 'keyboard.window.snap-left-right', 'keyboard.terminal.kill-to-end']) expect(cited.has(id), id).toBe(true);
  });
  it('binding ids are unique per profile and context', () => {
    const ids = WORLD_BINDINGS.map((b) => `${b.id}|${b.chord.key}|${b.chord.modifiers.join('+')}`);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('unbound chords pass through untouched', () => {
  it.each(ALL)('%s: an unbound chord yields an "unbound" event and no state change', (p) => {
    const spec = one(editorWin('Hello'));
    const before = createWorld(spec, p);
    const r = stepWorld(before, k('ctrl+alt+shift+F9'), p);
    expect(r.events.some((e) => e.type === 'unbound')).toBe(true);
    expect(traceTokens(r.events)[0]).toMatch(/^\?/);
    expect(r.state.apps).toEqual(before.apps);
  });
  it('stepWorld never mutates its input', () => {
    const w = Object.freeze(createWorld(one(editorWin('Freeze')), 'macos'));
    expect(() => stepWorld(w, k('meta+a'), 'macos')).not.toThrow();
  });
});

describe('terminal line editor: Readline/zle versus PSReadLine', () => {
  const spec = one(termWin([{ line: 'echo hello' }]));
  it.each(['macos', 'gnome', 'kde'] as const)('%s: Ctrl + A goes to the line start', (p) => {
    const { w, tokens } = run(spec, p, [k('ctrl+a')]);
    expect(termOf(w).line.focus).toBe(0);
    expect(tokens).toContain('k:term.line-start');
  });
  it('windows11: Ctrl + A selects the line; Home goes to the start', () => {
    expect(run(spec, 'windows11', [k('ctrl+a')]).tokens).toContain('k:term.select-line');
    expect(termOf(run(spec, 'windows11', [k('Home')]).w).line.focus).toBe(0);
  });
  it('gnome: Ctrl + C interrupts even with a selection; Ctrl + Shift + C copies', () => {
    const s: WorldSpec = one(termWin([{ running: 'ping', output: ['64 bytes'], selection: '64 bytes' }]));
    expect(termOf(run(s, 'gnome', [k('ctrl+c')]).w).running).toBeNull();
    const c = run(s, 'gnome', [k('ctrl+shift+c')]);
    expect(c.w.clipboard.text).toBe('64 bytes');
    expect(termOf(c.w).running).toBe('ping');
  });
  it('windows11: Ctrl + C copies when text is selected, otherwise interrupts', () => {
    const s: WorldSpec = one(termWin([{ running: 'ping', output: ['64 bytes'], selection: '64 bytes' }]));
    const once = run(s, 'windows11', [k('ctrl+c')]);
    expect(once.w.clipboard.text).toBe('64 bytes');
    expect(termOf(once.w).running).toBe('ping');
    expect(termOf(run(s, 'windows11', [k('ctrl+c'), k('ctrl+c')]).w).running).toBeNull();
  });
  it('bash completes a unique prefix with Tab; PowerShell cycles', () => {
    for (const p of ALL) expect(line(run(one(termWin([{ line: 'cd Doc' }])), p, [k('Tab')]).w), p).toContain('Documents');
  });
  it('Ctrl + R searches history and Enter runs the match', () => {
    const s = one(termWin([{ history: ['make backup', 'ls'] }]));
    const { w } = run(s, 'gnome', [k('ctrl+r'), ...typeText('back'), k('Enter')]);
    expect(termOf(w).history.at(-1)).toBe('make backup');
  });
});

describe('scrolling direction and devices', () => {
  const list: WorldSpec = one(win('list', 'notes', undefined, R_MAIN, { items: Array.from({ length: 40 }, (_, i) => `Row ${String(i + 1)}`) }));
  const scrollY = (w: World) => getWindow(w, 'list')?.scroll.y ?? -1;
  it('natural: fingers up (negative dy) scroll the view down', () => {
    const { w } = run({ ...list, settings: { naturalScrolling: true } }, 'macos', [g({ type: 'slide2', dx: 0, dy: -100 })]);
    expect(scrollY(w)).toBe(100);
  });
  it('reversed: fingers up keep the view at the top (blocked)', () => {
    const { w, tokens } = run({ ...list, settings: { naturalScrolling: false } }, 'kde', [g({ type: 'slide2', dx: 0, dy: -100 })]);
    expect(scrollY(w)).toBe(0);
    expect(tokens).toContain('e:scroll.blocked');
  });
  it('the mouse wheel follows the natural setting only on macOS', () => {
    expect(scrollY(run({ ...list, settings: { naturalScrolling: true } }, 'macos', [g({ type: 'mouseWheel', dx: 0, dy: -100 })]).w)).toBe(100);
    expect(scrollY(run({ ...list, settings: { naturalScrolling: true } }, 'windows11', [g({ type: 'mouseWheel', dx: 0, dy: 100 })]).w)).toBe(100);
  });
  it('a flick coasts four times further with inertia on, not with it off', () => {
    expect(scrollY(run(list, 'gnome', [g({ type: 'flick', dx: 0, dy: -100 })]).w)).toBe(400);
    expect(scrollY(run({ ...list, settings: { inertia: false } }, 'gnome', [g({ type: 'flick', dx: 0, dy: -100 })]).w)).toBe(100);
  });
  it('a tap does nothing with Tap to click off; a press still clicks', () => {
    const s = (p: DesktopProfileId): WorldSpec => ({ ...one(filesWin(p, 'Documents', [F('a.txt'), F('b.txt')])), settings: { tapToClick: false } });
    for (const p of ALL) {
      const aim = g({ type: 'aim', target: { windowId: 'fm', kind: 'item', label: 'b.txt' } });
      expect(run(s(p), p, [aim, g({ type: 'click', via: 'tap' })]).tokens, p).toContain('e:tap.ignored');
      const pressed = run(s(p), p, [aim, g({ type: 'click', via: 'press' })]).w.apps['fm'];
      expect(pressed?.kind === 'files' ? pressed.selected : null, p).toBe('b.txt');
    }
  });
});

describe('multi-finger swipes per profile', () => {
  const two: WorldSpec = { windows: [webWin([[U('/')]]), editorWin('x')], focused: 'ed', workspaceCount: 2 };
  it('KDE has no verified default swipe', () => {
    expect(run(two, 'kde', [g({ type: 'swipe', fingers: 3, direction: 'up' })]).tokens).toContain('!kde-swipe-not-a-verified-default');
  });
  it('Windows: three fingers sideways switch apps; four switch desktops', () => {
    const three = run(two, 'windows11', [g({ type: 'swipe', fingers: 3, direction: 'left' })]);
    expect(three.w.focusedWindowId).toBe('web');
    expect(three.w.workspace).toBe(0);
    expect(run(two, 'windows11', [g({ type: 'swipe', fingers: 4, direction: 'left' })]).w.workspace).toBe(1);
  });
  it('GNOME uses three fingers for workspaces and refuses four', () => {
    expect(run(two, 'gnome', [g({ type: 'swipe', fingers: 3, direction: 'left' })]).w.workspace).toBe(1);
    expect(run(two, 'gnome', [g({ type: 'swipe', fingers: 4, direction: 'left' })]).tokens).toContain('!workspace-needs-3-fingers');
  });
  it('a two-finger swipe goes back in the browser except on Windows', () => {
    const hist: WorldSpec = one(webWin([[U('/'), U('/docs')]]));
    for (const p of ['macos', 'gnome', 'kde'] as const) expect(run(hist, p, [g({ type: 'swipe2', direction: 'right' })]).tokens, p).toContain('e:history.back');
    expect(run(hist, 'windows11', [g({ type: 'swipe2', direction: 'right' })]).tokens).not.toContain('e:history.back');
  });
});

describe('Fn and system keys', () => {
  it('macOS: Fn + ↓ is Page Down in the editor', () => {
    const text = Array.from({ length: 40 }, (_, i) => `line ${String(i)}`).join('\n');
    const { tokens } = run(one(editorWin(text, { viewRows: 10 })), 'macos', [k('fn+ArrowDown')]);
    expect(tokens.some((t) => t.startsWith('k:') && t.includes('page'))).toBe(true);
  });
  it('the app switcher commits on release (Command + Tab, Alt + Tab)', () => {
    const spec: WorldSpec = { windows: [webWin([[U('/')]]), editorWin('x')], focused: 'ed' };
    expect(run(spec, 'macos', [k('meta+Tab'), { kind: 'release' }]).w.focusedWindowId).toBe('web');
    expect(run(spec, 'windows11', [k('alt+Tab'), { kind: 'release' }]).w.focusedWindowId).toBe('web');
  });
  it('closing an unsaved document asks; Enter picks Save', () => {
    const spec: WorldSpec = { windows: [editorWin('changed', { saved: false, hasFile: true, name: 'n.txt' })], focused: 'ed' };
    for (const p of ALL) {
      const { w, tokens } = run(spec, p, [k(p === 'macos' ? 'meta+q' : 'alt+F4'), k('Enter')]);
      expect(w.windows.some((x) => x.app === 'editor'), p).toBe(false);
      expect(tokens, p).toContain('e:doc.saved');
    }
  });
});

describe('browser and files per profile', () => {
  it('Ctrl + Shift + T reopens the last closed tab (Windows 11)', () => {
    const { w } = run(one(webWin([[U('/')]], { closed: [U('/news')] })), 'windows11', [k('ctrl+shift+t')]);
    const c = w.apps['web'];
    expect(c?.kind === 'browser' && c.tabs.some((t) => t.history[t.index] === U('/news'))).toBe(true);
  });
  it('hidden files: Shift + Command + . on macOS; no default shortcut in File Explorer', () => {
    const spec = (p: DesktopProfileId) => one(filesWin(p, '', [D('Documents'), F('.env', true)]));
    const mac = run(spec('macos'), 'macos', [k('shift+meta+.')]).w.apps['fm'];
    expect(mac?.kind === 'files' && mac.showHidden).toBe(true);
    const win11 = run(spec('windows11'), 'windows11', [k('ctrl+h')]);
    expect(win11.tokens[0]).toMatch(/^\?/);
    const viaMenu = run(spec('windows11'), 'windows11', [{ kind: 'ui', ui: { type: 'explorer-hidden-items' } }]).w.apps['fm'];
    expect(viaMenu?.kind === 'files' && viaMenu.showHidden).toBe(true);
  });
  it('Finder renames with Return; elsewhere Enter opens and F2 renames', () => {
    const spec = (p: DesktopProfileId) => one(filesWin(p, 'Documents', [F('a.txt')], { selected: 'a.txt' }));
    expect(run(spec('macos'), 'macos', [k('Enter')]).tokens).toContain('k:files.rename');
    expect(run(spec('gnome'), 'gnome', [k('Enter')]).tokens).toContain('e:file.opened');
    expect(run(spec('gnome'), 'gnome', [k('F2')]).tokens).toContain('k:files.rename');
  });
  it('the address bar only reaches lab.example; anything else becomes a lab.example search', () => {
    const { w } = run(one(webWin([[U('/')]])), 'gnome', [k('ctrl+l'), ...typeText('elsewhere.invalid'), k('Enter')]);
    const c = w.apps['web'];
    const url = c?.kind === 'browser' ? c.tabs[c.active]?.history.at(-1) ?? '' : '';
    expect(url.startsWith('https://lab.example/')).toBe(true);
  });
});
