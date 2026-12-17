/**
 * Full-screen terminal programs of the simulated computer: vim (the "survival" subset a junior meets
 * on a server or as the git commit editor) and tmux (prefix key, windows, panes, detach/attach, copy
 * mode). Both run inside a terminal tab of the world; keys reach them before the shell line editor.
 *
 * Scope (honest simulation): vim knows i a A o O, Esc, h j k l and arrows, 0 $ gg G, x, dd, yy, p P,
 * u Ctrl+R, / n N, :w :q :q! :wq :x :qa :qa! :<line>, ZZ ZQ. tmux knows the default prefix Ctrl+B
 * with c n p 0–9 % " arrows o d [ and the `tmux`, `tmux new -s`, `tmux ls`, `tmux attach` commands.
 * Anything else is reported as unknown, never guessed.
 */
import type { DesktopProfileId } from '../../shared/types.ts';
import type { Chord } from '../types.ts';
import { isPrintable } from '../keyboard/chord.ts';
import { fx, type R } from './apps.ts';
import { activeTermTab, contentOf, field, openVim, setContent, splitPane, tmuxFromSpec } from './create.ts';
import type { TermTab, TerminalContent, TmuxPane, TmuxState, VimSnapshot, VimState, World, WorldEvent } from './types.ts';

const chordEvent = (chord: Chord, action: string): WorldEvent => ({ type: 'chord', chord, action });
const is = (c: Chord, key: string, ...mods: readonly string[]): boolean => c.key === key && c.modifiers.length === mods.length && mods.every((m) => (c.modifiers as readonly string[]).includes(m));

function setTab(w: World, id: string, c: TerminalContent, tab: TermTab): World {
  return setContent(w, id, { ...c, tabs: c.tabs.map((t, i) => (i === c.active ? tab : t)) });
}

/* ================================================================== vim */

const snap = (v: VimState): VimSnapshot => ({ lines: v.lines, row: v.row, col: v.col });
const changed = (v: VimState, lines: readonly string[], row: number, col: number): VimState => ({ ...v, undo: [...v.undo, snap(v)], redo: [], lines, row, col });
const dirty = (v: VimState): boolean => v.lines.join('\n') !== v.saved.join('\n');
const clampCol = (v: VimState, insert = false): VimState => {
  const len = (v.lines[v.row] ?? '').length;
  return { ...v, col: Math.max(0, Math.min(v.col, insert ? len : Math.max(0, len - 1))) };
};

/** Commit message git keeps from the file: lines that are not comments, trimmed. */
export function commitMessage(lines: readonly string[]): string {
  return lines.filter((l) => !l.startsWith('#')).join('\n').trim();
}

export const COMMIT_TEMPLATE: readonly string[] = [
  '',
  '# Please enter the commit message for your changes. Lines starting',
  "# with '#' will be ignored, and an empty message aborts the commit.",
  '#',
  '# On branch main',
  '# Changes to be committed:',
  '#\tmodified:   notes.txt',
];

function exitVim(w: World, id: string, c: TerminalContent, tab: TermTab, v: VimState, how: 'saved' | 'discarded' | 'unchanged'): { w: World; ev: WorldEvent[] } {
  const final: VimState = { ...v, exit: how, mode: 'normal', cmd: '' };
  const out: string[] = [];
  const ev: WorldEvent[] = [fx('vim.exited', { detail: how })];
  if (v.commit) {
    const msg = commitMessage(final.saved);
    if (msg === '') {
      out.push('Aborting commit due to empty commit message.');
      ev.push(fx('git.commit-aborted'));
    } else {
      out.push(`[main 4f2c9a1] ${msg.split('\n')[0] ?? ''}`, ' 1 file changed, 1 insertion(+)');
      ev.push(fx('git.committed', { detail: msg.split('\n')[0] ?? '' }));
    }
  }
  const files = v.commit ? c.files : { ...c.files, [v.file]: final.saved.join('\n') };
  const next: TermTab = { ...tab, vim: null, lastVim: final, output: [...tab.output, ...out] };
  return { w: setTab(setContent(w, id, { ...c, files }), id, { ...c, files }, next), ev };
}

function runEx(w: World, id: string, c: TerminalContent, tab: TermTab, v: VimState, raw: string): { w: World; ev: WorldEvent[] } {
  const cmd = raw.trim();
  const keep = (nv: VimState, ev: WorldEvent[]): { w: World; ev: WorldEvent[] } => ({ w: setTab(w, id, c, { ...tab, vim: nv }), ev });
  const base: VimState = { ...v, mode: 'normal', cmd: '' };
  const write = (x: VimState): VimState => ({ ...x, saved: x.lines, writes: x.writes + 1, message: `"${x.file}" ${String(x.lines.length)}L written` });
  if (/^\d+$/.test(cmd)) {
    const row = Math.max(0, Math.min(v.lines.length - 1, Number(cmd) - 1));
    return keep({ ...base, row, col: 0, message: '' }, [fx('vim.line', { detail: String(row + 1) })]);
  }
  switch (cmd) {
    case 'w':
      return keep(write(base), [fx('vim.saved', { detail: v.file })]);
    case 'q':
    case 'qa':
      if (dirty(v)) return keep({ ...base, message: 'E37: No write since last change (add ! to override)' }, [fx('vim.quit-blocked')]);
      return exitVim(w, id, c, tab, base, 'unchanged');
    case 'q!':
    case 'qa!':
      return exitVim(w, id, c, tab, base, dirty(v) ? 'discarded' : 'unchanged');
    case 'wq':
    case 'wq!':
    case 'x':
    case 'wqa': {
      const saved = cmd === 'x' && !dirty(v) ? base : write(base);
      const r = exitVim(w, id, c, tab, saved, 'saved');
      return { w: r.w, ev: [fx('vim.saved', { detail: v.file }), ...r.ev] };
    }
    default:
      return keep({ ...base, message: `E492: Not an editor command: ${cmd}` }, [fx('vim.not-a-command', { detail: cmd })]);
  }
}

function search(v: VimState, pattern: string, dir: 1 | -1): VimState | null {
  if (pattern === '') return null;
  const n = v.lines.length;
  for (let k = 0; k <= n; k++) {
    const row = (v.row + dir * k + n * 2) % n;
    const line = v.lines[row] ?? '';
    let col = -1;
    if (dir === 1) col = line.indexOf(pattern, k === 0 ? v.col + 1 : 0);
    else col = k === 0 ? line.lastIndexOf(pattern, v.col - 1) : line.lastIndexOf(pattern);
    if (k === 0 && v.col === 0 && dir === -1) col = -1;
    if (col >= 0) return { ...v, row, col, message: `/${pattern}` };
  }
  return null;
}

function vimKeys(w: World, id: string, c: TerminalContent, tab: TermTab, v: VimState, chord: Chord, profile: DesktopProfileId): R | null {
  // Terminal-window shortcuts stay with the terminal app (Command on a Mac, Ctrl+Shift+C/V elsewhere).
  if (chord.modifiers.includes('meta') && profile === 'macos') return null;
  if (chord.modifiers.includes('ctrl') && chord.modifiers.includes('shift')) return null;
  const keep = (nv: VimState, action: string, ev: WorldEvent[] = []): R => ({ w: setTab(w, id, c, { ...tab, vim: nv }), ev: [chordEvent(chord, action), ...ev] });
  const ch = isPrintable(chord) ? chord.key : null;

  if (v.mode === 'insert') {
    if (is(chord, 'Escape') || is(chord, 'c', 'ctrl') || is(chord, '[', 'ctrl')) {
      return keep(clampCol({ ...v, mode: 'normal', col: v.col - 1, message: '' }), 'vim.escape', [fx('vim.mode', { detail: 'normal' })]);
    }
    const line = v.lines[v.row] ?? '';
    if (is(chord, 'Enter')) {
      const lines = [...v.lines.slice(0, v.row), line.slice(0, v.col), line.slice(v.col), ...v.lines.slice(v.row + 1)];
      return keep(changed(v, lines, v.row + 1, 0), 'type', [fx('vim.typed')]);
    }
    if (is(chord, 'Backspace')) {
      if (v.col > 0) return keep(changed(v, v.lines.map((l, i) => (i === v.row ? l.slice(0, v.col - 1) + l.slice(v.col) : l)), v.row, v.col - 1), 'vim.backspace');
      if (v.row === 0) return keep(v, 'vim.backspace');
      const prev = v.lines[v.row - 1] ?? '';
      const lines = [...v.lines.slice(0, v.row - 1), prev + line, ...v.lines.slice(v.row + 1)];
      return keep(changed(v, lines, v.row - 1, prev.length), 'vim.backspace');
    }
    const arrows: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
    const a = chord.modifiers.length === 0 ? arrows[chord.key] : undefined;
    if (a !== undefined) return keep(clampCol({ ...v, row: Math.max(0, Math.min(v.lines.length - 1, v.row + a[0])), col: v.col + a[1] }, true), 'vim.move');
    if (ch !== null) return keep(changed(v, v.lines.map((l, i) => (i === v.row ? l.slice(0, v.col) + ch + l.slice(v.col) : l)), v.row, v.col + 1), 'type', [fx('vim.typed')]);
    return keep(v, 'vim.ignored');
  }

  if (v.mode === 'command' || v.mode === 'search') {
    if (is(chord, 'Escape') || is(chord, 'c', 'ctrl')) return keep({ ...v, mode: 'normal', cmd: '' }, 'vim.escape', [fx('vim.mode', { detail: 'normal' })]);
    if (is(chord, 'Backspace')) return v.cmd === '' ? keep({ ...v, mode: 'normal' }, 'vim.escape') : keep({ ...v, cmd: v.cmd.slice(0, -1) }, 'vim.backspace');
    if (is(chord, 'Enter')) {
      if (v.mode === 'command') {
        const r = runEx(w, id, c, tab, v, v.cmd);
        return { w: r.w, ev: [chordEvent(chord, `vim.ex.${v.cmd.trim()}`), ...r.ev] };
      }
      const found = search({ ...v, mode: 'normal', cmd: '' }, v.cmd, 1);
      if (found === null) return keep({ ...v, mode: 'normal', cmd: '', lastSearch: v.cmd, message: `E486: Pattern not found: ${v.cmd}` }, 'vim.search', [fx('vim.search-not-found', { detail: v.cmd })]);
      return keep({ ...found, lastSearch: v.cmd }, 'vim.search', [fx('vim.search-found', { detail: v.cmd })]);
    }
    if (ch !== null) return keep({ ...v, cmd: v.cmd + ch }, 'type');
    return keep(v, 'vim.ignored');
  }

  // Normal mode.
  if (is(chord, 'Escape')) return keep({ ...v, pending: '', message: '' }, 'vim.escape');
  // In a real terminal Ctrl+Z suspends vim to the shell (job control); the simulator keeps vim open and says so.
  if (is(chord, 'z', 'ctrl')) return keep({ ...v, pending: '', message: 'Ctrl+Z suspends vim to the shell (fg brings it back). Undo is u.' }, 'vim.ctrl-z', [fx('vim.ctrl-z')]);
  if (is(chord, 'c', 'ctrl')) return keep({ ...v, pending: '', message: 'Type  :qa!  and press <Enter> to abandon all changes and exit Vim' }, 'vim.ctrl-c', [fx('vim.ctrl-c-hint')]);
  if (is(chord, 'r', 'ctrl')) {
    const last = v.redo[v.redo.length - 1];
    if (last === undefined) return keep({ ...v, message: 'Already at newest change' }, 'vim.redo');
    return keep({ ...v, ...last, undo: [...v.undo, snap(v)], redo: v.redo.slice(0, -1), message: '' }, 'vim.redo', [fx('vim.redone')]);
  }
  const arrowsN: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0], h: [0, -1], l: [0, 1], k: [-1, 0], j: [1, 0] };
  const pend = v.pending;
  if (ch === null) {
    const a = chord.modifiers.length === 0 ? arrowsN[chord.key] : undefined;
    if (a !== undefined) return keep(clampCol({ ...v, pending: '', row: Math.max(0, Math.min(v.lines.length - 1, v.row + a[0])), col: v.col + a[1] }), 'vim.move');
    return keep({ ...v, pending: '' }, 'vim.ignored');
  }
  const two = pend + ch;
  if (pend !== '') {
    const p = { ...v, pending: '' };
    switch (two) {
      case 'dd': {
        const removed = v.lines[v.row] ?? '';
        const lines = v.lines.length === 1 ? [''] : v.lines.filter((_, i) => i !== v.row);
        return keep(clampCol({ ...changed(p, lines, Math.min(v.row, lines.length - 1), 0), register: [removed] }), 'vim.dd', [fx('vim.deleted-line', { detail: removed })]);
      }
      case 'yy':
        return keep({ ...p, register: [v.lines[v.row] ?? ''], message: '' }, 'vim.yy', [fx('vim.yanked', { detail: v.lines[v.row] ?? '' })]);
      case 'gg':
        return keep({ ...p, row: 0, col: 0 }, 'vim.gg');
      case 'ZZ': {
        if (!dirty(v)) {
          const r = exitVim(w, id, c, tab, p, 'unchanged');
          return { w: r.w, ev: [chordEvent(chord, 'vim.ZZ'), ...r.ev] };
        }
        const saved = { ...p, saved: v.lines, writes: v.writes + 1 };
        const r = exitVim(w, id, c, tab, saved, 'saved');
        return { w: r.w, ev: [chordEvent(chord, 'vim.ZZ'), fx('vim.saved', { detail: v.file }), ...r.ev] };
      }
      case 'ZQ': {
        const r = exitVim(w, id, c, tab, p, dirty(v) ? 'discarded' : 'unchanged');
        return { w: r.w, ev: [chordEvent(chord, 'vim.ZQ'), ...r.ev] };
      }
      default:
        return keep(p, 'vim.ignored');
    }
  }
  const line = v.lines[v.row] ?? '';
  switch (ch) {
    case 'i':
      return keep({ ...v, mode: 'insert', message: '-- INSERT --' }, 'vim.insert', [fx('vim.mode', { detail: 'insert' })]);
    case 'a':
      return keep({ ...v, mode: 'insert', col: Math.min(line.length, v.col + 1), message: '-- INSERT --' }, 'vim.insert', [fx('vim.mode', { detail: 'insert' })]);
    case 'A':
      return keep({ ...v, mode: 'insert', col: line.length, message: '-- INSERT --' }, 'vim.insert', [fx('vim.mode', { detail: 'insert' })]);
    case 'o':
    case 'O': {
      const at = ch === 'o' ? v.row + 1 : v.row;
      const lines = [...v.lines.slice(0, at), '', ...v.lines.slice(at)];
      return keep({ ...changed(v, lines, at, 0), mode: 'insert', message: '-- INSERT --' }, 'vim.insert', [fx('vim.mode', { detail: 'insert' })]);
    }
    case ':':
      return keep({ ...v, mode: 'command', cmd: '' }, 'vim.cmdline', [fx('vim.mode', { detail: 'command' })]);
    case '/':
      return keep({ ...v, mode: 'search', cmd: '' }, 'vim.search-start', [fx('vim.mode', { detail: 'search' })]);
    case 'n':
    case 'N': {
      const found = search(v, v.lastSearch, ch === 'n' ? 1 : -1);
      if (found === null) return keep({ ...v, message: v.lastSearch === '' ? 'E35: No previous regular expression' : `E486: Pattern not found: ${v.lastSearch}` }, 'vim.n');
      return keep(found, 'vim.n', [fx('vim.search-found', { detail: v.lastSearch })]);
    }
    case 'x': {
      if (line === '') return keep(v, 'vim.x');
      return keep(clampCol(changed(v, v.lines.map((l, i) => (i === v.row ? l.slice(0, v.col) + l.slice(v.col + 1) : l)), v.row, v.col)), 'vim.x', [fx('vim.deleted-char')]);
    }
    case 'p':
    case 'P': {
      if (v.register === null) return keep({ ...v, message: 'E353: Nothing in register "' }, 'vim.p');
      const at = ch === 'p' ? v.row + 1 : v.row;
      const lines = [...v.lines.slice(0, at), ...v.register, ...v.lines.slice(at)];
      return keep(changed(v, lines, at, 0), 'vim.p', [fx('vim.put', { detail: v.register.join('\n') })]);
    }
    case 'u': {
      const last = v.undo[v.undo.length - 1];
      if (last === undefined) return keep({ ...v, message: 'Already at oldest change' }, 'vim.u');
      return keep({ ...v, ...last, undo: v.undo.slice(0, -1), redo: [...v.redo, snap(v)], message: '' }, 'vim.u', [fx('vim.undone')]);
    }
    case '0':
      return keep({ ...v, col: 0 }, 'vim.move');
    case '$':
      return keep(clampCol({ ...v, col: line.length }), 'vim.move');
    case 'G':
      return keep({ ...v, row: v.lines.length - 1, col: 0 }, 'vim.G');
    case 'd':
    case 'y':
    case 'g':
    case 'Z':
      return keep({ ...v, pending: ch }, `vim.pending`);
    default:
      // Typing text in Normal mode runs commands instead of inserting it: a classic surprise.
      return keep({ ...v, message: '' }, 'vim.normal-key', [fx('vim.normal-key', { detail: ch })]);
  }
}

/* ================================================================== tmux */

function win(t: TmuxState): TmuxState['windows'][number] | undefined {
  return t.windows[t.active];
}

function setWin(t: TmuxState, fn: (x: TmuxState['windows'][number]) => TmuxState['windows'][number]): TmuxState {
  return { ...t, windows: t.windows.map((x, i) => (i === t.active ? fn(x) : x)) };
}

function neighbour(panes: readonly TmuxPane[], from: TmuxPane, dir: 'left' | 'right' | 'up' | 'down'): number {
  const eps = 1e-6;
  let best = -1;
  let dist = Infinity;
  panes.forEach((p, i) => {
    if (p.id === from.id) return;
    const overlapV = p.y < from.y + from.h - eps && p.y + p.h > from.y + eps;
    const overlapH = p.x < from.x + from.w - eps && p.x + p.w > from.x + eps;
    let d = Infinity;
    if (dir === 'left' && overlapV && p.x + p.w <= from.x + eps) d = from.x - (p.x + p.w);
    if (dir === 'right' && overlapV && p.x >= from.x + from.w - eps) d = p.x - (from.x + from.w);
    if (dir === 'up' && overlapH && p.y + p.h <= from.y + eps) d = from.y - (p.y + p.h);
    if (dir === 'down' && overlapH && p.y >= from.y + from.h - eps) d = p.y - (from.y + from.h);
    if (d < dist) {
      dist = d;
      best = i;
    }
  });
  return best;
}

function tmuxKeys(w: World, id: string, c: TerminalContent, tab: TermTab, t: TmuxState, chord: Chord): R | null {
  const keep = (nt: TmuxState | null, action: string, ev: WorldEvent[] = [], extra: Partial<TermTab> = {}, content: Partial<TerminalContent> = {}): R => {
    const nc = { ...c, ...content };
    return { w: setTab(setContent(w, id, nc), id, nc, { ...tab, tmux: nt, ...extra }), ev: [chordEvent(chord, action), ...ev] };
  };
  if (t.copy !== null) {
    if (is(chord, 'q') || is(chord, 'Escape')) return keep({ ...t, copy: null }, 'tmux.copy-exit', [fx('tmux.copy-exited')]);
    const up = is(chord, 'ArrowUp') || is(chord, 'PageUp') || is(chord, 'k') || is(chord, 'b', 'ctrl');
    const down = is(chord, 'ArrowDown') || is(chord, 'PageDown') || is(chord, 'j') || is(chord, 'f', 'ctrl');
    const step = is(chord, 'PageUp') || is(chord, 'PageDown') || chord.modifiers.includes('ctrl') ? 10 : 1;
    const max = Math.max(0, tab.output.length - 1);
    if (up) {
      const offset = Math.min(max, t.copy.offset + step);
      return keep({ ...t, copy: { offset }, peak: Math.max(t.peak, offset) }, 'tmux.scroll', [fx('tmux.scrolled', { detail: String(offset) })]);
    }
    if (down) return keep({ ...t, copy: { offset: Math.max(0, t.copy.offset - step) } }, 'tmux.scroll', [fx('tmux.scrolled', { detail: String(Math.max(0, t.copy.offset - step)) })]);
    return keep(t, 'tmux.copy-ignored');
  }
  if (!t.prefix) {
    if (is(chord, 'b', 'ctrl')) return keep({ ...t, prefix: true }, 'tmux.prefix', [fx('tmux.prefix')]);
    return null;
  }
  const done = { ...t, prefix: false };
  const cur = win(done);
  const ch = isPrintable(chord) ? chord.key : null;
  if (ch === 'c') {
    const windows = [...done.windows, { name: 'bash', panes: [{ id: 0, x: 0, y: 0, w: 1, h: 1 }], active: 0 }];
    return keep({ ...done, windows, active: windows.length - 1 }, 'tmux.new-window', [fx('tmux.window-created', { detail: String(windows.length - 1) })]);
  }
  if (ch === 'n' || ch === 'p') {
    const n = done.windows.length;
    const to = (done.active + (ch === 'n' ? 1 : -1) + n) % n;
    return keep({ ...done, active: to }, `tmux.${ch === 'n' ? 'next' : 'prev'}-window`, [fx('tmux.window', { detail: String(to) })]);
  }
  if (ch !== null && /^[0-9]$/.test(ch)) {
    const to = Number(ch);
    if (to >= done.windows.length) return keep(done, 'tmux.select-window', [fx('tmux.no-window', { detail: ch })]);
    return keep({ ...done, active: to }, 'tmux.select-window', [fx('tmux.window', { detail: String(to) })]);
  }
  if ((ch === '%' || ch === '"') && cur !== undefined) {
    const r = splitPane(cur.panes, cur.active, ch === '%' ? 'h' : 'v');
    return keep(setWin(done, () => ({ ...cur, panes: r.panes, active: r.active })), ch === '%' ? 'tmux.split-h' : 'tmux.split-v', [fx('tmux.split', { detail: ch === '%' ? 'side-by-side' : 'stacked' })]);
  }
  const dirs: Readonly<Record<string, 'left' | 'right' | 'up' | 'down'>> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
  const dir = chord.modifiers.length === 0 ? dirs[chord.key] : undefined;
  if (dir !== undefined && cur !== undefined) {
    const from = cur.panes[cur.active];
    const to = from === undefined ? -1 : neighbour(cur.panes, from, dir);
    if (to < 0) return keep(done, 'tmux.select-pane', [fx('tmux.no-pane', { detail: dir })]);
    return keep(setWin(done, () => ({ ...cur, active: to })), 'tmux.select-pane', [fx('tmux.pane', { detail: `${dir}:${String(to)}` })]);
  }
  if (ch === 'o' && cur !== undefined) {
    const to = (cur.active + 1) % cur.panes.length;
    return keep(setWin(done, () => ({ ...cur, active: to })), 'tmux.next-pane', [fx('tmux.pane', { detail: `next:${String(to)}` })]);
  }
  if (ch === 'd') {
    return keep(null, 'tmux.detach', [fx('tmux.detached', { detail: done.session })], { output: [...tab.output, `[detached (from session ${done.session})]`] }, { detached: [...c.detached, done] });
  }
  if (ch === '[') return keep({ ...done, copy: { offset: 0 } }, 'tmux.copy-mode', [fx('tmux.copy-mode')]);
  return keep(done, 'tmux.unknown-key', [fx('tmux.unknown-key', { detail: chord.key })]);
}

/* ================================================================== entry points */

/** Keys for the program running in the focused terminal tab (vim first, then tmux). Null: not handled. */
export function programKeys(w: World, id: string, chord: Chord, profile: DesktopProfileId): R | null {
  const c = contentOf(w, id, 'terminal');
  if (c === undefined) return null;
  const tab = activeTermTab(c);
  if (tab === undefined || tab.exited) return null;
  if (tab.vim !== null) return vimKeys(w, id, c, tab, tab.vim, chord, profile);
  if (tab.tmux !== null) return tmuxKeys(w, id, c, tab, tab.tmux, chord);
  return null;
}

/** Shell commands that start a program: vim / vi, git commit, tmux. Null when the line is not one. */
export function startProgram(c: TerminalContent, tab: TermTab, line: string): { tab: TermTab; content?: Partial<TerminalContent>; out: readonly string[]; ev: readonly WorldEvent[] } | null {
  if (c.shell === 'pwsh') return null;
  const [cmd = '', ...args] = line.trim().split(/\s+/);
  if (cmd === 'vim' || cmd === 'vi') {
    const file = args[0] ?? '[No Name]';
    const text = c.files[file] ?? '';
    return { tab: { ...tab, vim: openVim(file, text) }, out: [], ev: [fx('vim.started', { detail: file })] };
  }
  if (cmd === 'git' && args[0] === 'commit' && !args.includes('-m')) {
    return { tab: { ...tab, vim: openVim('.git/COMMIT_EDITMSG', COMMIT_TEMPLATE.join('\n'), { commit: true }) }, out: [], ev: [fx('vim.started', { detail: 'COMMIT_EDITMSG' })] };
  }
  if (cmd !== 'tmux') return null;
  const sub = args[0] ?? 'new';
  const nameAfter = (flag: string): string | undefined => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  if (tab.tmux !== null && sub !== 'ls' && sub !== 'list-sessions') return { tab, out: ['sessions should be nested with care, unset $TMUX to force'], ev: [fx('tmux.nested')] };
  if (sub === 'new' || sub === 'new-session') {
    const session = nameAfter('-s') ?? String(c.detached.length);
    return { tab: { ...tab, tmux: tmuxFromSpec({ session }) }, out: [], ev: [fx('tmux.started', { detail: session })] };
  }
  if (sub === 'ls' || sub === 'list-sessions') {
    const all = [...c.detached.map((s) => `${s.session}: ${String(s.windows.length)} windows`), ...(tab.tmux !== null ? [`${tab.tmux.session}: ${String(tab.tmux.windows.length)} windows (attached)`] : [])];
    return { tab, out: all.length > 0 ? all : ['no server running on /tmp/tmux-1000/default'], ev: [fx('tmux.listed', { detail: String(all.length) })] };
  }
  if (sub === 'attach' || sub === 'a' || sub === 'attach-session' || sub === 'at') {
    const want = nameAfter('-t');
    const s = want !== undefined ? c.detached.find((x) => x.session === want) : c.detached[c.detached.length - 1];
    if (s === undefined) return { tab, out: [want !== undefined ? `can't find session: ${want}` : 'no sessions'], ev: [fx('tmux.no-session', { detail: want ?? '' })] };
    return { tab: { ...tab, tmux: { ...s, prefix: false, copy: null } }, content: { detached: c.detached.filter((x) => x !== s) }, out: [], ev: [fx('tmux.attached', { detail: s.session })] };
  }
  return { tab, out: [`unknown command: ${sub}`], ev: [fx('tmux.unknown-command', { detail: sub })] };
}

/** `exit` inside tmux closes the active pane (and the window, then the session, when it was the last). */
export function exitTmuxPane(tab: TermTab): { tab: TermTab; ev: readonly WorldEvent[] } | null {
  const t = tab.tmux;
  if (t === null) return null;
  const cur = win(t);
  if (cur === undefined) return null;
  if (cur.panes.length > 1) {
    const panes = cur.panes.filter((_, i) => i !== cur.active);
    return { tab: { ...tab, line: field(''), tmux: setWin(t, () => ({ ...cur, panes, active: Math.max(0, cur.active - 1) })) }, ev: [fx('tmux.pane-closed')] };
  }
  const windows = t.windows.filter((_, i) => i !== t.active);
  if (windows.length === 0) return { tab: { ...tab, line: field(''), tmux: null, output: [...tab.output, '[exited]'] }, ev: [fx('tmux.exited')] };
  return { tab: { ...tab, line: field(''), tmux: { ...t, windows, active: Math.min(t.active, windows.length - 1) } }, ev: [fx('tmux.window-closed')] };
}
