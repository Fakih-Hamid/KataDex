/** Developer apps of the simulated computer: code editor, DevTools, vim and tmux. */
import { describe, expect, it } from 'vitest';
import type { DesktopProfileId } from '../../shared/types.ts';
import { parseChord } from './bindings.ts';
import { formatText, symbolsOf } from './code.ts';
import { createWorld } from './create.ts';
import { stepWorld, traceTokens } from './step.ts';
import { one, win } from './scenarios/common.ts';
import type { World, WorldAction, WorldSpec } from './types.ts';

const ALL: readonly DesktopProfileId[] = ['macos', 'windows11', 'gnome', 'kde'];
const k = (chord: string): WorldAction => ({ kind: 'key', chord: parseChord(chord) });
const typed = (s: string): WorldAction[] => [...s].map((ch) => ({ kind: 'key', chord: { key: ch === '\n' ? 'Enter' : ch, modifiers: [] } }));
function run(spec: WorldSpec, p: DesktopProfileId, actions: readonly WorldAction[]): { w: World; tokens: readonly string[] } {
  let w = createWorld(spec, p);
  const ev = [];
  for (const a of actions) {
    const r = stepWorld(w, a, p);
    w = r.state;
    ev.push(...r.events);
  }
  return { w, tokens: traceTokens(ev) };
}
const code = (text: string, caret = 0): WorldSpec => one(win('code', 'code', { kind: 'code', files: [{ name: 'a.js', text }], caret }));
const doc = (w: World): string => { const c = w.apps['code']; return c?.kind === 'code' ? c.doc.text : ''; };
const server = (tab: object): WorldSpec => one(win('term', 'terminal', { kind: 'terminal', remote: true, tabs: [tab] }));
const tabOf = (w: World) => { const c = w.apps['term']; if (c?.kind !== 'terminal') throw new Error('no terminal'); return c.tabs[c.active]!; };

describe('code editor', () => {
  it('Cmd/Ctrl + D then typing edits every occurrence at once', () => {
    for (const p of ALL) {
      const m = p === 'macos' ? 'meta' : 'ctrl';
      const { w } = run(code('x = 1\nprint(x)', 0), p, [k(`${m}+d`), k(`${m}+d`), ...typed('y')]);
      expect(doc(w), p).toBe('y = 1\nprint(y)');
    }
  });
  it('Alt + ↓ moves the line; the Windows copy-line chord adds a cursor on Linux', () => {
    expect(doc(run(code('a\nb', 0), 'windows11', [k('alt+ArrowDown')]).w)).toBe('b\na');
    expect(doc(run(code('a\nb', 0), 'windows11', [k('shift+alt+ArrowDown')]).w)).toBe('a\na\nb');
    const linux = run(code('a\nb', 0), 'gnome', [k('shift+alt+ArrowDown'), ...typed('-')]);
    expect(doc(linux.w)).toBe('-a\n-b');
  });
  it('the palette mode follows the query prefix and Enter runs the command', () => {
    const { w, tokens } = run(code('b\na', 0), 'kde', [k('ctrl+shift+p'), ...typed('sort lines'), k('Enter')]);
    expect(doc(w)).toBe('a\nb');
    expect(tokens).toContain('e:palette.ran');
  });
  it('symbols and formatting are deterministic', () => {
    expect(symbolsOf('function go() {}\nconst MAX = 1;\ndef run():').map((s) => s.name)).toEqual(['go', 'MAX', 'run']);
    expect(formatText('if (a) {\nb();   \n}', 'x.js')).toBe('if (a) {\n  b();\n}');
  });
});

describe('DevTools', () => {
  const page = one(win('web', 'browser', { kind: 'browser', tabs: [{ history: ['https://lab.example/docs'] }] }));
  it('the command menu needs DevTools focused: on the page Ctrl + Shift + P is the browser shortcut', () => {
    const r = run(page, 'windows11', [k('ctrl+shift+p')]);
    expect(r.tokens[0]).toBe('k:browser.private');
    const d = run(page, 'windows11', [k('F12'), k('ctrl+shift+p'), ...typed('network'), k('Enter')]);
    const c = d.w.apps['web'];
    expect(c?.kind === 'browser' ? c.devtools?.panel : null).toBe('network');
  });
  it('macOS opens DevTools with Option + Command + I, not F12', () => {
    expect(run(page, 'macos', [k('F12')]).tokens[0]).toBe('?F12');
    const c = run(page, 'macos', [k('alt+meta+i')]).w.apps['web'];
    expect(c?.kind === 'browser' ? c.devtools : null).not.toBeNull();
  });
});

describe('vim', () => {
  const v = server({ vim: { file: 'f.txt', text: 'one\ntwo', saved: 'one' } });
  it(':q refuses unsaved changes (E37), :q! discards, :wq writes', () => {
    const q = run(v, 'gnome', [k(':'), ...typed('q'), k('Enter')]);
    expect(tabOf(q.w).vim?.message).toMatch(/^E37/);
    const discard = run(v, 'gnome', [k(':'), ...typed('q!'), k('Enter')]);
    expect(tabOf(discard.w).vim).toBeNull();
    expect(tabOf(discard.w).lastVim?.exit).toBe('discarded');
    const wq = run(v, 'macos', [k(':'), ...typed('wq'), k('Enter')]);
    const c = wq.w.apps['term'];
    expect(c?.kind === 'terminal' ? c.files['f.txt'] : '').toBe('one\ntwo');
  });
  it('typing in Normal mode runs commands, i then text inserts', () => {
    expect(run(v, 'kde', typed('e')).tokens).toContain('e:vim.normal-key');
    expect(tabOf(run(v, 'kde', [k('i'), ...typed('X'), k('Escape')]).w).vim?.lines[0]).toBe('Xone');
  });
  it('git commit opens vim; an empty message aborts the commit', () => {
    const r = run(server({}), 'windows11', [...typed('git commit\n'), k(':'), ...typed('q'), k('Enter')]);
    expect(tabOf(r.w).output.at(-1)).toBe('Aborting commit due to empty commit message.');
  });
});

describe('tmux', () => {
  it('prefix + % splits side by side, prefix + d detaches, tmux a reattaches the same panes', () => {
    const r = run(server({ tmux: { session: 'work' } }), 'macos', [k('ctrl+b'), k('%'), k('ctrl+b'), k('d'), ...typed('tmux a\n')]);
    const t = tabOf(r.w).tmux;
    expect(t?.session).toBe('work');
    expect(t?.windows[0]?.panes).toHaveLength(2);
    expect(r.tokens).toContain('e:tmux.detached');
  });
  it('a key without the prefix goes to the shell', () => {
    const r = run(server({ tmux: { session: 'work' } }), 'gnome', typed('c'));
    expect(tabOf(r.w).line.text).toBe('c');
    expect(tabOf(r.w).tmux?.windows).toHaveLength(1);
  });
});
