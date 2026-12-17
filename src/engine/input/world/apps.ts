/**
 * App behaviour inside windows: editor documents (find/replace, save, rich vs plain paste, pages),
 * the terminal line editor (Readline / zle / PSReadLine semantics per profile), the browser (tabs,
 * history, address bar) and the file manager (rename, parent, hidden files). Pure functions on World.
 */
import type { DesktopProfileId } from '../../shared/types.ts';
import { selectedText, stepEditor, wordLeft, wordRight, wordModelFor, type EditorAction, type EditorState } from '../keyboard/editor.ts';
import { getWindow, updateWindow, slug, focusWindow } from '../trackpad/desktop.ts';
import { DEVTOOLS_CLOSED, activeTermTab, contentOf, field, fieldAllSelected, promptOf, refreshWindow, setContent, visibleEntries } from './create.ts';
import { NEW_TAB_URL, normaliseAddress } from './pages.ts';
import { exitTmuxPane, startProgram } from './programs.ts';
import type { BrowserContent, BrowserTab, DevToolsState, EditorContent, FilesContent, FindState, TermTab, TerminalContent, TextField, World, WorldEvent } from './types.ts';

export interface R {
  readonly w: World;
  readonly ev: readonly WorldEvent[];
}

export const fx = (id: string, extra: { detail?: string; windowId?: string } = {}): WorldEvent => ({ type: 'effect', id, ...extra });
export const none = (w: World, id?: string, detail?: string): R => ({ w, ev: id !== undefined ? [fx(id, detail !== undefined ? { detail } : {})] : [] });

/* ------------------------------------------------------------------ text helpers */

export function linesOf(text: string): readonly string[] {
  return text.split('\n');
}

export function lineIndexAt(text: string, pos: number): number {
  let n = 0;
  for (let i = 0; i < pos && i < text.length; i++) if (text[i] === '\n') n++;
  return n;
}

export function posOfLine(text: string, line: number, col: number): number {
  const ls = linesOf(text);
  const l = Math.max(0, Math.min(ls.length - 1, line));
  let pos = 0;
  for (let i = 0; i < l; i++) pos += (ls[i]?.length ?? 0) + 1;
  return pos + Math.min(col, ls[l]?.length ?? 0);
}

/** Case-insensitive match starts of `query` in `text`. */
export function findMatches(text: string, query: string): readonly number[] {
  if (query.length === 0) return [];
  const out: number[] = [];
  const t = text.toLowerCase();
  const q = query.toLowerCase();
  let i = t.indexOf(q);
  while (i >= 0) {
    out.push(i);
    i = t.indexOf(q, i + Math.max(1, q.length));
  }
  return out;
}

/** Run an editor action on a text field with the shared clipboard. */
export function editField(w: World, f: TextField, action: EditorAction, profile: DesktopProfileId): { f: TextField; w: World; ev: readonly WorldEvent[]; pasted: boolean } {
  const r = stepEditor({ ...f, clipboard: w.clipboard.text }, action, profile);
  let next = w;
  let pasted = false;
  for (const e of r.events) {
    if (e.type === 'clipboard' && (e.op === 'copy' || e.op === 'cut')) next = { ...next, clipboard: { text: r.state.clipboard, rich: false } };
    if (e.type === 'clipboard' && e.op === 'paste') pasted = true;
  }
  return { f: r.state, w: next, ev: r.events, pasted };
}

/* ------------------------------------------------------------------ editor documents */

export function setEditor(w: World, id: string, c: EditorContent): World {
  return setContent(w, id, keepCaretVisible(c));
}

function keepCaretVisible(c: EditorContent): EditorContent {
  const line = lineIndexAt(c.doc.text, c.doc.focus);
  if (line < c.scrollTop) return { ...c, scrollTop: line };
  if (line >= c.scrollTop + c.viewRows) return { ...c, scrollTop: line - c.viewRows + 1 };
  return c;
}

function maxScrollTop(c: EditorContent): number {
  return Math.max(0, linesOf(c.doc.text).length - c.viewRows);
}

function selectMatch(c: EditorContent, query: string, index: number): EditorContent {
  const m = findMatches(c.doc.text, query);
  const at = m[index];
  if (at === undefined) return c;
  return { ...c, doc: { ...c.doc, anchor: at, focus: at + query.length, burst: false } };
}

function withFind(c: EditorContent, find: FindState | null): EditorContent {
  return { ...c, find };
}

export function editorCommand(w: World, id: string, cmd: string, profile: DesktopProfileId): R | null {
  const c = contentOf(w, id, 'editor');
  if (c === undefined) return null;
  const doc = c.doc;
  switch (cmd) {
    case 'find.open': {
      const q = c.find?.query.text ?? c.lastQuery;
      return { w: setEditor(w, id, withFind(c, { query: fieldAllSelected(q), replace: c.find?.replace ?? null, focus: 'query', index: c.find?.index ?? -1 })), ev: [fx('find.opened', { windowId: id })] };
    }
    case 'replace.open': {
      const q = c.find?.query.text ?? c.lastQuery;
      return { w: setEditor(w, id, withFind(c, { query: fieldAllSelected(q), replace: c.find?.replace ?? field(''), focus: q === '' ? 'query' : 'replace', index: c.find?.index ?? -1 })), ev: [fx('replace.opened', { windowId: id })] };
    }
    case 'find.next':
    case 'find.prev':
    case 'find.enter':
    case 'find.enter-prev': {
      const q = c.find?.query.text ?? c.lastQuery;
      const m = findMatches(doc.text, q);
      if (m.length === 0) return none(w, 'find.no-match', q);
      const fwd = cmd === 'find.next' || cmd === 'find.enter';
      let cur = c.find?.index ?? -1;
      if (cur < 0) {
        // First jump: the first match after (or before) the caret.
        const after = m.findIndex((p) => p >= doc.focus);
        cur = fwd ? (after < 0 ? 0 : after) - 1 : after < 0 ? m.length : after;
      }
      const index = fwd ? (cur + 1) % m.length : (cur - 1 + m.length) % m.length;
      const find: FindState = c.find !== null ? { ...c.find, index } : { query: fieldAllSelected(q), replace: null, focus: 'doc', index };
      const next = selectMatch(withFind({ ...c, lastQuery: q }, find), q, index);
      return { w: setEditor(w, id, next), ev: [fx('find.match', { windowId: id, detail: `${index + 1}/${m.length}` })] };
    }
    case 'find.close': {
      if (c.find === null) return none(w);
      return { w: setEditor(w, id, { ...c, lastQuery: c.find.query.text, find: null }), ev: [fx('find.closed', { windowId: id })] };
    }
    case 'replace.one':
    case 'replace.all': {
      const f = c.find;
      if (f === null || f.replace === null) return none(w, 'replace.unavailable');
      const q = f.query.text;
      const m = findMatches(doc.text, q);
      if (m.length === 0) return none(w, 'find.no-match', q);
      const rep = f.replace.text;
      if (cmd === 'replace.all') {
        let text = doc.text;
        for (const at of [...m].reverse()) text = text.slice(0, at) + rep + text.slice(at + q.length);
        const nd: EditorState = { ...doc, text, anchor: 0, focus: 0, undo: [...doc.undo, { text: doc.text, anchor: doc.anchor, focus: doc.focus }], redo: [], burst: false };
        return { w: setEditor(w, id, { ...c, doc: nd, find: { ...f, index: -1 } }), ev: [fx('replace.all', { windowId: id, detail: String(m.length) }), { type: 'text-changed', text }] };
      }
      const idx = f.index >= 0 && f.index < m.length && selectedText(doc).toLowerCase() === q.toLowerCase() ? f.index : -1;
      if (idx < 0) {
        const next = selectMatch(withFind(c, { ...f, index: 0 }), q, 0);
        return { w: setEditor(w, id, next), ev: [fx('find.match', { windowId: id, detail: `1/${m.length}` })] };
      }
      const at = m[idx] ?? 0;
      const text = doc.text.slice(0, at) + rep + doc.text.slice(at + q.length);
      const nd: EditorState = { ...doc, text, anchor: at + rep.length, focus: at + rep.length, undo: [...doc.undo, { text: doc.text, anchor: doc.anchor, focus: doc.focus }], redo: [], burst: false };
      const rest = findMatches(text, q);
      let next: EditorContent = { ...c, doc: nd, find: { ...f, index: -1 } };
      if (rest.length > 0) {
        const after = rest.findIndex((p) => p >= at + rep.length);
        const ni = after < 0 ? 0 : after;
        next = selectMatch(withFind(next, { ...f, index: ni }), q, ni);
      }
      return { w: setEditor(w, id, next), ev: [fx('replace.one', { windowId: id }), { type: 'text-changed', text }] };
    }
    case 'paste.plain': {
      if (w.clipboard.text === '') return none(w, 'clipboard.empty');
      const r = editField(w, doc, { type: 'paste' }, profile);
      return { w: setEditor(r.w, id, { ...c, doc: r.f, marks: c.marks.filter((m) => r.f.text.includes(m)) }), ev: [fx('paste.plain', { windowId: id }), ...r.ev] };
    }
    case 'delete.word-back':
    case 'delete.word-fwd': {
      const model = wordModelFor(profile);
      const back = cmd === 'delete.word-back';
      const base = doc.anchor !== doc.focus ? doc : { ...doc, anchor: back ? wordLeft(doc.text, doc.focus, model) : wordRight(doc.text, doc.focus, model) };
      if (base.anchor === base.focus) return none(w);
      const r = editField(w, base, { type: 'backspace' }, profile);
      return { w: setEditor(r.w, id, { ...c, doc: r.f }), ev: [fx(back ? 'deleted.word-back' : 'deleted.word-fwd', { windowId: id }), ...r.ev] };
    }
    case 'page.down':
    case 'page.up': {
      const down = cmd === 'page.down';
      if (profile === 'macos') {
        const top = Math.max(0, Math.min(maxScrollTop(c), c.scrollTop + (down ? c.viewRows : -c.viewRows)));
        return { w: setContent(w, id, { ...c, scrollTop: top }), ev: [fx(down ? 'view.page-down' : 'view.page-up', { windowId: id, detail: String(top) })] };
      }
      const line = lineIndexAt(doc.text, doc.focus);
      const col = doc.focus - posOfLine(doc.text, line, 0);
      const target = posOfLine(doc.text, line + (down ? c.viewRows : -c.viewRows), col);
      const top = Math.max(0, Math.min(maxScrollTop(c), c.scrollTop + (down ? c.viewRows : -c.viewRows)));
      const nc: EditorContent = { ...c, scrollTop: top, doc: { ...doc, anchor: target, focus: target, burst: false } };
      return { w: setEditor(w, id, nc), ev: [fx(down ? 'view.page-down' : 'view.page-up', { windowId: id, detail: String(top) }), { type: 'caret-moved', from: doc.focus, to: target, unit: 'line' }] };
    }
    case 'view.top':
      return { w: setContent(w, id, { ...c, scrollTop: 0 }), ev: [fx('view.top', { windowId: id })] };
    case 'view.bottom':
      return { w: setContent(w, id, { ...c, scrollTop: maxScrollTop(c) }), ev: [fx('view.bottom', { windowId: id })] };
    case 'doc.save': {
      if (!c.hasFile) return { w: openSaveDialog(w, id, c), ev: [fx('save.dialog', { windowId: id })] };
      return { w: refreshWindow(setContent(w, id, { ...c, savedText: doc.text }), id, profile), ev: [fx('doc.saved', { windowId: id, detail: c.name })] };
    }
    case 'doc.save-as':
      return { w: openSaveDialog(w, id, c), ev: [fx('save.dialog', { windowId: id })] };
    default:
      return null;
  }
}

function openSaveDialog(w: World, id: string, c: EditorContent): World {
  const name = c.name === 'Untitled' ? 'Untitled.txt' : c.name;
  const dot = name.lastIndexOf('.');
  return {
    ...w,
    sys: {
      ...w.sys,
      dialog: {
        id: 'save',
        kind: 'save',
        title: 'Save',
        controls: [
          { id: 'name', kind: 'text', label: 'Save As' },
          { id: 'cancel', kind: 'button', label: 'Cancel', cancel: true },
          { id: 'save', kind: 'button', label: 'Save', primary: true },
        ],
        focus: 0,
        result: null,
        name: field(name, dot > 0 ? dot : name.length, 0),
        windowId: id,
      },
    },
  };
}

export function saveAs(w: World, id: string, name: string, profile: DesktopProfileId): R {
  const c = contentOf(w, id, 'editor');
  if (c === undefined) return none(w);
  const clean = name.trim() === '' ? 'Untitled.txt' : name.trim();
  const next = refreshWindow(setContent(w, id, { ...c, name: clean, hasFile: true, savedText: c.doc.text }), id, profile);
  return { w: next, ev: [fx('doc.saved', { windowId: id, detail: clean })] };
}

/* ------------------------------------------------------------------ terminal */

const COMMANDS: readonly string[] = ['cat', 'cd', 'clear', 'cp', 'echo', 'exit', 'grep', 'history', 'less', 'ls', 'mkdir', 'mv', 'ping', 'pwd', 'rm', 'tail'];
const PWSH_COMMANDS: readonly string[] = ['Clear-Host', 'Copy-Item', 'Get-ChildItem', 'Get-Content', 'Get-History', 'Get-Location', 'Move-Item', 'Remove-Item', 'Select-String', 'Set-Location'];
export const TERM_FILES: readonly { readonly name: string; readonly folder: boolean }[] = [
  { name: 'Archive', folder: true },
  { name: 'Desktop', folder: true },
  { name: 'Documents', folder: true },
  { name: 'Downloads', folder: true },
  { name: 'Reports', folder: true },
  { name: 'notes.txt', folder: false },
  { name: 'report-2025.txt', folder: false },
  { name: 'report-2026.txt', folder: false },
];

function setTab(w: World, id: string, c: TerminalContent, tab: TermTab): World {
  return setContent(w, id, { ...c, tabs: c.tabs.map((t, i) => (i === c.active ? tab : t)) });
}

function setLine(tab: TermTab, line: TextField): TermTab {
  return { ...tab, line, tabPresses: 0, cycle: null };
}

function wsWordStart(text: string, pos: number): number {
  let i = pos;
  while (i > 0 && /\s/.test(text[i - 1] ?? '')) i--;
  while (i > 0 && !/\s/.test(text[i - 1] ?? '')) i--;
  return i;
}

function alnumWordStart(text: string, pos: number): number {
  let i = pos;
  while (i > 0 && !/[\p{L}\p{N}]/u.test(text[i - 1] ?? '')) i--;
  while (i > 0 && /[\p{L}\p{N}]/u.test(text[i - 1] ?? '')) i--;
  return i;
}

function alnumWordEnd(text: string, pos: number): number {
  let i = pos;
  while (i < text.length && !/[\p{L}\p{N}]/u.test(text[i] ?? '')) i++;
  while (i < text.length && /[\p{L}\p{N}]/u.test(text[i] ?? '')) i++;
  return i;
}

function killRange(tab: TermTab, a: number, b: number): TermTab {
  const t = tab.line.text;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return setLine(tab, field(t.slice(0, lo) + t.slice(hi), lo));
}

/** Output of the tiny command set the terminal understands (no real shell is run). */
function run(shell: TerminalContent['shell'], line: string, history: readonly string[]): { out: readonly string[]; running?: string; exit?: boolean; clear?: boolean } {
  const trimmed = line.trim();
  const [cmd = '', ...args] = trimmed.split(/\s+/);
  const lc = cmd.toLowerCase();
  if (trimmed === '') return { out: [] };
  if (lc === 'clear' || lc === 'cls' || lc === 'clear-host') return { out: [], clear: true };
  if (lc === 'exit' || lc === 'logout') return { out: [], exit: true };
  if (lc === 'ls' || lc === 'dir' || lc === 'get-childitem') return { out: [TERM_FILES.map((f) => f.name).join('  ')] };
  if (lc === 'pwd' || lc === 'get-location') return { out: [shell === 'pwsh' ? 'C:\\Users\\user' : shell === 'zsh' ? '/Users/user' : '/home/user'] };
  if (lc === 'echo' || lc === 'write-output') return { out: [args.join(' ')] };
  if (lc === 'history' || lc === 'get-history') return { out: history.map((h, i) => `${String(i + 1).padStart(4, ' ')}  ${h}`) };
  if (lc === 'cd' || lc === 'set-location') return { out: [] };
  if (lc === 'cat' || lc === 'get-content') return { out: [args[0] === 'notes.txt' ? 'milk, bread, apples' : `${args[0] ?? ''}: simulated file`] };
  if (lc === 'ping') return { out: ['PING lab.example: 56 data bytes', '64 bytes from lab.example: icmp_seq=0 time=0.4 ms'], running: 'ping' };
  if (lc === 'tail' && args.includes('-f')) return { out: ['[info] service started', '[info] waiting for jobs…'], running: 'tail' };
  if (lc === 'ssh') return { out: ['(simulated) connection to lab.example closed.'] };
  if (lc === 'grep' || lc === 'select-string') return { out: ['notes.txt: milk, bread, apples'] };
  if (shell === 'zsh') return { out: [`zsh: command not found: ${cmd}`] };
  if (shell === 'bash') return { out: [`bash: ${cmd}: command not found`] };
  return { out: [`${cmd}: The term '${cmd}' is not recognized as a name of a cmdlet, function, script file, or executable program.`] };
}

function completionCandidates(c: TerminalContent, line: string, cursor: number): { start: number; word: string; candidates: readonly string[] } {
  const before = line.slice(0, cursor);
  const start = before.lastIndexOf(' ') + 1;
  const word = before.slice(start);
  const first = before.slice(0, start).trim() === '';
  if (c.shell === 'pwsh') {
    if (first) return { start, word, candidates: PWSH_COMMANDS.filter((x) => x.toLowerCase().startsWith(word.toLowerCase())) };
    const bare = word.replace(/^\.\\/, '');
    return { start, word, candidates: TERM_FILES.filter((f) => f.name.toLowerCase().startsWith(bare.toLowerCase())).map((f) => `.\\${f.name}${f.folder ? '\\' : ''}`) };
  }
  if (first) return { start, word, candidates: COMMANDS.filter((x) => x.startsWith(word)) };
  return { start, word, candidates: TERM_FILES.filter((f) => f.name.startsWith(word)).map((f) => `${f.name}${f.folder ? '/' : ' '}`) };
}

function commonPrefix(xs: readonly string[]): string {
  if (xs.length === 0) return '';
  let p = xs[0] ?? '';
  for (const x of xs) while (!x.startsWith(p)) p = p.slice(0, -1);
  return p;
}

function searchMatch(tab: TermTab): string | undefined {
  if (tab.search === null) return undefined;
  const q = tab.search.query;
  const hits = [...tab.history].reverse().filter((h) => q !== '' && h.includes(q));
  return hits[Math.min(tab.search.skip, hits.length - 1)];
}

export function termSearchMatch(tab: TermTab): string | undefined {
  return searchMatch(tab);
}

function execute(c: TerminalContent, tab: TermTab, profile: DesktopProfileId): { tab: TermTab; ev: WorldEvent[]; content?: Partial<TerminalContent> } {
  const line = tab.line.text;
  const prompt = promptOf(c.shell);
  const history = line.trim() === '' ? tab.history : [...tab.history, line];
  void profile;
  const prog = startProgram(c, tab, line);
  if (prog !== null) {
    const next: TermTab = { ...setLine(prog.tab, field('')), output: [...tab.output, prompt + line, ...prog.out], history, historyIndex: -1, search: null };
    return { tab: next, ev: [fx('term.ran', { detail: line }), ...prog.ev], ...(prog.content !== undefined ? { content: prog.content } : {}) };
  }
  if (tab.tmux !== null && /^(exit|logout)$/.test(line.trim())) {
    const r = exitTmuxPane({ ...tab, history });
    if (r !== null) return { tab: { ...r.tab, output: [...r.tab.output, prompt + line] }, ev: [fx('term.ran', { detail: line }), ...r.ev] };
  }
  const r = run(c.shell, line, history);
  if (r.clear === true) return { tab: { ...setLine(tab, field('')), output: [], history, clears: tab.clears + 1, historyIndex: -1, search: null }, ev: [fx('term.ran', { detail: line }), fx('term.cleared')] };
  if (r.exit === true) return { tab: { ...setLine(tab, field('')), output: [...tab.output, prompt + line, c.shell === 'zsh' ? '[Process completed]' : 'logout'], history, exited: true, search: null }, ev: [fx('term.ran', { detail: line }), fx('term.exited')] };
  const next: TermTab = { ...setLine(tab, field('')), output: [...tab.output, prompt + line, ...r.out], history, running: r.running ?? null, historyIndex: -1, search: null };
  return { tab: next, ev: [fx('term.ran', { detail: line }), ...(r.running !== undefined ? [fx('term.running', { detail: r.running })] : [])] };
}

export function terminalCommand(w: World, id: string, cmd: string, arg: number | undefined, profile: DesktopProfileId): R | null {
  const c = contentOf(w, id, 'terminal');
  if (c === undefined) return null;
  const tab = activeTermTab(c);
  if (tab === undefined) return none(w);
  const line = tab.line;
  const put = (t: TermTab, ev: readonly WorldEvent[]): R => ({ w: setTab(w, id, c, t), ev });
  if (tab.exited && !['term.tab-next', 'term.tab-prev', 'term.tab-goto', 'tab.new', 'window.close-tab', 'term.find', 'term.find-next', 'term.find-prev'].includes(cmd)) return none(w, 'term.exited');
  switch (cmd) {
    case 'term.line-start':
      return put({ ...tab, line: { ...line, anchor: 0, focus: 0, burst: false } }, [fx('term.cursor', { detail: 'start' }), { type: 'caret-moved', from: line.focus, to: 0, unit: 'line' }]);
    case 'term.line-end':
      return put({ ...tab, line: { ...line, anchor: line.text.length, focus: line.text.length, burst: false } }, [fx('term.cursor', { detail: 'end' }), { type: 'caret-moved', from: line.focus, to: line.text.length, unit: 'line' }]);
    case 'term.select-line':
      return put({ ...tab, line: { ...line, anchor: 0, focus: line.text.length } }, [fx('term.line-selected'), { type: 'selection-changed', anchor: 0, focus: line.text.length, selected: line.text }]);
    case 'term.kill-end':
      return put(killRange(tab, line.focus, line.text.length), [fx('term.killed', { detail: line.text.slice(line.focus) })]);
    case 'term.kill-start':
      return put(killRange(tab, 0, line.focus), [fx('term.killed', { detail: line.text.slice(0, line.focus) })]);
    case 'term.kill-line':
    case 'term.revert':
      return put(setLine(tab, field('')), [fx(cmd === 'term.revert' ? 'term.reverted' : 'term.killed', { detail: line.text })]);
    case 'term.kill-word-back-ws':
      return put(killRange(tab, wsWordStart(line.text, line.focus), line.focus), [fx('term.killed', { detail: line.text.slice(wsWordStart(line.text, line.focus), line.focus) })]);
    case 'term.kill-word-back':
      return put(killRange(tab, alnumWordStart(line.text, line.focus), line.focus), [fx('term.killed', { detail: line.text.slice(alnumWordStart(line.text, line.focus), line.focus) })]);
    case 'term.kill-word-fwd':
      return put(killRange(tab, line.focus, alnumWordEnd(line.text, line.focus)), [fx('term.killed', { detail: line.text.slice(line.focus, alnumWordEnd(line.text, line.focus)) })]);
    case 'term.clear':
    case 'term.clear-scrollback':
      return put({ ...tab, output: [], clears: tab.clears + 1 }, [fx('term.cleared')]);
    case 'term.eof': {
      if (tab.running !== null) return put({ ...tab, running: null, output: [...tab.output, '^D'] }, [fx('term.eof-to-program', { detail: tab.running })]);
      if (line.text === '') {
        return put({ ...tab, exited: true, output: [...tab.output, c.shell === 'zsh' ? '[Process completed]' : 'logout'] }, [fx('term.exited')]);
      }
      if (line.focus >= line.text.length) return put(tab, [fx('term.eof-ignored')]);
      return put(killRange(tab, line.focus, line.focus + 1), [fx('term.deleted-char')]);
    }
    case 'term.interrupt':
    case 'term.copy-or-interrupt': {
      if (cmd === 'term.copy-or-interrupt' && tab.selection !== null) {
        return { w: setTab({ ...w, clipboard: { text: tab.selection, rich: false } }, id, c, { ...tab, selection: null }), ev: [fx('term.copied', { detail: tab.selection })] };
      }
      if (tab.running !== null) return put({ ...tab, running: null, selection: null, output: [...tab.output, '^C'] }, [fx('term.interrupted', { detail: tab.running })]);
      return put({ ...setLine(tab, field('')), search: null, output: [...tab.output, `${promptOf(c.shell)}${line.text}^C`] }, [fx('term.line-abandoned', { detail: line.text })]);
    }
    case 'term.copy': {
      const sel = tab.selection ?? (line.anchor !== line.focus ? selectedText(line) : null);
      if (sel === null) return none(w, 'term.nothing-selected');
      return { w: setTab({ ...w, clipboard: { text: sel, rich: false } }, id, c, tab), ev: [fx('term.copied', { detail: sel })] };
    }
    case 'term.paste': {
      const text = w.clipboard.text.replace(/\n+$/, '').replace(/\n/g, ' ');
      if (text === '') return none(w, 'clipboard.empty');
      const t = line.text;
      const lo = Math.min(line.anchor, line.focus);
      const hi = Math.max(line.anchor, line.focus);
      return put(setLine(tab, field(t.slice(0, lo) + text + t.slice(hi), lo + text.length)), [fx('term.pasted', { detail: text })]);
    }
    case 'term.quoted-insert':
      return put(tab, [fx('term.quoted-insert')]);
    case 'term.history-search': {
      if (tab.search === null) return put({ ...tab, search: { query: '', skip: 0 } }, [fx('term.search-open')]);
      return put({ ...tab, search: { ...tab.search, skip: tab.search.skip + 1 } }, [fx('term.search-older')]);
    }
    case 'term.history-complete': {
      const hit = [...tab.history].reverse().find((h) => h.startsWith(line.text) && h !== line.text);
      if (hit === undefined) return none(w, 'term.no-history-match');
      return put(setLine(tab, field(hit)), [fx('term.history-completed', { detail: hit })]);
    }
    case 'term.history-prev':
    case 'term.history-next': {
      const n = tab.history.length;
      if (n === 0) return none(w);
      const cur = tab.historyIndex < 0 ? n : tab.historyIndex;
      const idx = cmd === 'term.history-prev' ? Math.max(0, cur - 1) : cur + 1;
      if (idx >= n) return put({ ...setLine(tab, field('')), historyIndex: -1 }, [fx('term.history', { detail: '' })]);
      const h = tab.history[idx] ?? '';
      return put({ ...setLine(tab, field(h)), historyIndex: idx }, [fx('term.history', { detail: h })]);
    }
    case 'term.complete':
    case 'term.complete-menu': {
      const { start, word, candidates } = completionCandidates(c, line.text, line.focus);
      if (candidates.length === 0) return put({ ...tab, tabPresses: tab.tabPresses + 1 }, [fx('term.no-completion', { detail: word })]);
      const t = line.text;
      const insert = (s: string): TermTab => ({ ...tab, line: field(t.slice(0, start) + s + t.slice(line.focus), start + s.length) });
      if (cmd === 'term.complete-menu') return put({ ...tab, output: [...tab.output, promptOf(c.shell) + t, candidates.join('  ')] }, [fx('term.candidates', { detail: candidates.join(' ') })]);
      if (c.shell === 'pwsh') {
        const base = tab.cycle?.base ?? word;
        const cands = completionCandidates(c, t.slice(0, start) + base, start + base.length).candidates;
        const index = tab.cycle === null ? 0 : (tab.cycle.index + 1) % Math.max(1, cands.length);
        const pick = cands[index] ?? base;
        return put({ ...insert(pick), cycle: { base, index }, tabPresses: tab.tabPresses + 1 }, [fx('term.completed', { detail: pick })]);
      }
      if (candidates.length === 1) {
        const only = candidates[0] ?? '';
        return put({ ...insert(only), tabPresses: 0 }, [fx('term.completed', { detail: only.trim() })]);
      }
      const prefix = commonPrefix(candidates);
      if (prefix.length > word.length) return put({ ...insert(prefix), tabPresses: 1 }, [fx('term.completed-prefix', { detail: prefix })]);
      if (tab.tabPresses >= 1) return put({ ...tab, tabPresses: tab.tabPresses + 1, output: [...tab.output, promptOf(c.shell) + t, candidates.map((x) => x.trim()).join('  ')] }, [fx('term.candidates', { detail: candidates.join(' ') })]);
      return put({ ...tab, tabPresses: 1 }, [fx('term.ambiguous', { detail: word })]);
    }
    case 'term.enter': {
      if (tab.search !== null) {
        const hit = searchMatch(tab);
        const accepted = hit !== undefined ? setLine(tab, field(hit)) : tab;
        const r = execute(c, { ...accepted, search: null }, profile);
        return put(r.tab, [fx('term.search-accepted', { detail: hit ?? '' }), ...r.ev]);
      }
      if (tab.running !== null) return put({ ...tab, output: [...tab.output, ''] }, [fx('term.input-to-program')]);
      const r = execute(c, tab, profile);
      if (r.content !== undefined) {
        const nc: TerminalContent = { ...c, ...r.content };
        return { w: setTab(setContent(w, id, nc), id, nc, r.tab), ev: r.ev };
      }
      return put(r.tab, r.ev);
    }
    case 'term.tab-next':
    case 'term.tab-prev':
    case 'term.tab-goto': {
      const n = c.tabs.length;
      const to = cmd === 'term.tab-goto' ? (arg ?? 1) - 1 : (c.active + (cmd === 'term.tab-next' ? 1 : -1) + n) % n;
      if (to < 0 || to >= n) return none(w, 'term.no-such-tab');
      return { w: setContent(w, id, { ...c, active: to, find: null }), ev: [fx('term.tab', { windowId: id, detail: String(to + 1) })] };
    }
    case 'term.find':
      return { w: setContent(w, id, { ...c, find: { query: fieldAllSelected(c.find?.query.text ?? ''), index: -1 } }), ev: [fx('term.find-opened', { windowId: id })] };
    case 'term.find-next':
    case 'term.find-prev':
    case 'term.find-enter': {
      if (c.find === null) return none(w, 'term.find-closed');
      const q = c.find.query.text.toLowerCase();
      const hits = tab.output.map((l, i) => (q !== '' && l.toLowerCase().includes(q) ? i : -1)).filter((i) => i >= 0);
      if (hits.length === 0) return none(w, 'find.no-match', q);
      // Terminal search runs from the bottom up: "next" goes to the previous (older) line.
      const k = hits.indexOf(c.find.index);
      const up = cmd !== 'term.find-prev';
      const nk = k < 0 ? hits.length - 1 : up ? (k - 1 + hits.length) % hits.length : (k + 1) % hits.length;
      const index = hits[nk] ?? -1;
      return { w: setContent(w, id, { ...c, find: { ...c.find, index } }), ev: [fx('term.find-match', { windowId: id, detail: `${hits.length - nk}/${hits.length}` })] };
    }
    case 'term.find-close':
      return { w: setContent(w, id, { ...c, find: null }), ev: [fx('term.find-closed', { windowId: id })] };
    case 'term.menubar':
      return { w: setContent(w, id, { ...c, menubar: !c.menubar }), ev: [fx(c.menubar ? 'term.menubar-hidden' : 'term.menubar-shown', { windowId: id })] };
    default:
      return null;
  }
}

/** Typing / editing in the terminal: the line, the reverse search query or the find field. */
export function terminalText(w: World, id: string, action: EditorAction, profile: DesktopProfileId): R | null {
  const c = contentOf(w, id, 'terminal');
  if (c === undefined) return null;
  const tab = activeTermTab(c);
  if (tab === undefined || tab.exited) return none(w, 'term.exited');
  if (c.find !== null) {
    const r = editField(w, c.find.query, action, profile);
    return { w: setContent(r.w, id, { ...c, find: { query: r.f, index: -1 } }), ev: r.ev };
  }
  if (tab.search !== null) {
    if (action.type === 'type') return { w: setTab(w, id, c, { ...tab, search: { query: tab.search.query + action.text, skip: 0 } }), ev: [fx('term.search', { detail: tab.search.query + action.text })] };
    if (action.type === 'backspace') return { w: setTab(w, id, c, { ...tab, search: { query: tab.search.query.slice(0, -1), skip: 0 } }), ev: [fx('term.search', { detail: tab.search.query.slice(0, -1) })] };
    return none(w);
  }
  if (tab.running !== null && action.type === 'type') return none(w, 'term.input-to-program');
  const allowed = ['type', 'backspace', 'delete', 'move', 'extend', 'undo'];
  if (!allowed.includes(action.type)) return null;
  const r = editField(w, tab.line, action, profile);
  return { w: setTab(r.w, id, c, { ...setLine(tab, r.f), historyIndex: tab.historyIndex }), ev: r.ev };
}

/** Escape inside the terminal overlays (reverse search, find bar). */
export function terminalEscape(w: World, id: string): R | null {
  const c = contentOf(w, id, 'terminal');
  if (c === undefined) return null;
  if (c.find !== null) return terminalCommand(w, id, 'term.find-close', undefined, 'macos');
  const tab = activeTermTab(c);
  if (tab?.search !== null && tab !== undefined) {
    const hit = searchMatch(tab);
    return { w: setTab(w, id, c, { ...(hit !== undefined ? setLine(tab, field(hit)) : tab), search: null }), ev: [fx('term.search-closed')] };
  }
  return null;
}

/* ------------------------------------------------------------------ browser */

function setBrowser(w: World, id: string, c: BrowserContent, profile: DesktopProfileId): World {
  return refreshWindow(setContent(w, id, c), id, profile);
}

export function newBrowserTab(seq: number, url = NEW_TAB_URL): BrowserTab {
  return { id: `tab${seq}`, history: [url], index: 0, loads: 1 };
}

export function navigateTab(c: BrowserContent, index: number, url: string): BrowserContent {
  return {
    ...c,
    tabs: c.tabs.map((t, i) => (i === index ? { ...t, history: [...t.history.slice(0, t.index + 1), url], index: t.index + 1, loads: 1 } : t)),
  };
}

export function browserCommand(w: World, id: string, cmd: string, arg: number | undefined, profile: DesktopProfileId): R | null {
  const c = contentOf(w, id, 'browser');
  if (c === undefined) return null;
  const n = c.tabs.length;
  const put = (nc: BrowserContent, ev: readonly WorldEvent[], seq = w.seq): R => ({ w: setBrowser({ ...w, seq }, id, nc, profile), ev });
  switch (cmd) {
    case 'tab.new': {
      const tab = newBrowserTab(w.seq);
      return put({ ...c, tabs: [...c.tabs, tab], active: n, address: field('') }, [fx('tab.opened', { windowId: id, detail: String(n + 1) })], w.seq + 1);
    }
    case 'window.close-tab': {
      const closing = c.tabs[c.active];
      if (closing === undefined) return none(w);
      if (n === 1) return null; // last tab: the window closes (handled by the system)
      const tabs = c.tabs.filter((_, i) => i !== c.active);
      return put({ ...c, tabs, active: Math.min(c.active, tabs.length - 1), closed: [...c.closed, closing], address: null }, [fx('tab.closed', { windowId: id, detail: closing.history[closing.index] ?? '' })]);
    }
    case 'browser.tab-reopen': {
      const last = c.closed[c.closed.length - 1];
      if (last === undefined) return none(w, 'tab.nothing-to-reopen');
      return put({ ...c, tabs: [...c.tabs, last], active: n, closed: c.closed.slice(0, -1), address: null }, [fx('tab.reopened', { windowId: id, detail: last.history[last.index] ?? '' })]);
    }
    case 'browser.tab-next':
    case 'browser.tab-prev': {
      const to = (c.active + (cmd === 'browser.tab-next' ? 1 : -1) + n) % n;
      return put({ ...c, active: to, address: null }, [fx('tab.activated', { windowId: id, detail: String(to + 1) })]);
    }
    case 'browser.tab-goto': {
      const to = (arg ?? 1) - 1;
      if (to >= n) return none(w, 'tab.no-such-tab', String(arg));
      return put({ ...c, active: to, address: null }, [fx('tab.activated', { windowId: id, detail: String(to + 1) })]);
    }
    case 'browser.tab-last':
      return put({ ...c, active: n - 1, address: null }, [fx('tab.activated', { windowId: id, detail: String(n) })]);
    case 'browser.address': {
      const tab = c.tabs[c.active];
      const url = tab?.history[tab.index] ?? '';
      return put({ ...c, address: fieldAllSelected(url === NEW_TAB_URL ? '' : url) }, [fx('address.focused', { windowId: id })]);
    }
    case 'browser.reload':
      return put({ ...c, tabs: c.tabs.map((t, i) => (i === c.active ? { ...t, loads: t.loads + 1 } : t)) }, [fx('page.reloaded', { windowId: id })]);
    case 'browser.back':
    case 'browser.forward': {
      const tab = c.tabs[c.active];
      if (tab === undefined) return none(w);
      const to = tab.index + (cmd === 'browser.back' ? -1 : 1);
      if (to < 0 || to >= tab.history.length) return none(w, cmd === 'browser.back' ? 'history.at-start' : 'history.at-end');
      return put({ ...c, tabs: c.tabs.map((t, i) => (i === c.active ? { ...t, index: to, loads: 1 } : t)), address: null }, [fx(cmd === 'browser.back' ? 'history.back' : 'history.forward', { windowId: id, detail: tab.history[to] ?? '' })]);
    }
    case 'address.enter': {
      if (c.address === null) return none(w);
      const url = normaliseAddress(c.address.text);
      return put({ ...navigateTab(c, c.active, url), address: null }, [fx('page.navigated', { windowId: id, detail: url })]);
    }
    case 'address.escape':
      return put({ ...c, address: null }, [fx('address.left', { windowId: id })]);
    /* ---------- developer tools (Chrome DevTools keyboard model) */
    case 'browser.hard-reload':
      return put({ ...c, tabs: c.tabs.map((t, i) => (i === c.active ? { ...t, loads: t.loads + 1, hardLoads: (t.hardLoads ?? 0) + 1 } : t)) }, [fx('page.hard-reloaded', { windowId: id })]);
    case 'devtools.toggle': {
      if (c.devtools !== null) return put({ ...c, devtools: null }, [fx('devtools.closed', { windowId: id })]);
      return put({ ...c, address: null, devtools: DEVTOOLS_CLOSED }, [fx('devtools.opened', { windowId: id, detail: DEVTOOLS_CLOSED.panel })]);
    }
    case 'devtools.inspect': {
      const d = c.devtools ?? DEVTOOLS_CLOSED;
      const picker = c.devtools === null || !d.picker;
      return put({ ...c, address: null, devtools: { ...d, panel: 'elements', picker, focused: true, menu: null } }, [...(c.devtools === null ? [fx('devtools.opened', { windowId: id, detail: 'elements' })] : []), fx(picker ? 'devtools.picker-on' : 'devtools.picker-off', { windowId: id })]);
    }
    case 'devtools.console': {
      const d = c.devtools ?? DEVTOOLS_CLOSED;
      return put({ ...c, address: null, devtools: { ...d, panel: 'console', focused: true, menu: null } }, [...(c.devtools === null ? [fx('devtools.opened', { windowId: id, detail: 'console' })] : []), fx('devtools.panel', { windowId: id, detail: 'console' })]);
    }
    case 'devtools.command-menu': {
      if (c.devtools === null) return none(w, 'devtools.closed');
      return put({ ...c, devtools: { ...c.devtools, menu: { query: field(''), selected: 0 } } }, [fx('devtools.menu-opened', { windowId: id })]);
    }
    case 'devtools.device': {
      if (c.devtools === null) return none(w, 'devtools.closed');
      const device = !c.devtools.device;
      return put({ ...c, devtools: { ...c.devtools, device } }, [fx(device ? 'devtools.device-on' : 'devtools.device-off', { windowId: id })]);
    }
    default:
      return null;
  }
}

export interface DevToolsCommand {
  readonly label: string;
  readonly apply: (d: DevToolsState) => DevToolsState;
  readonly effect: string;
}

/** A few entries of the DevTools command menu ("Run command"). */
export const DEVTOOLS_COMMANDS: readonly DevToolsCommand[] = [
  { label: 'Show Console', apply: (d) => ({ ...d, panel: 'console' }), effect: 'devtools.panel.console' },
  { label: 'Show Elements', apply: (d) => ({ ...d, panel: 'elements' }), effect: 'devtools.panel.elements' },
  { label: 'Show Network', apply: (d) => ({ ...d, panel: 'network' }), effect: 'devtools.panel.network' },
  { label: 'Show Sources', apply: (d) => ({ ...d, panel: 'sources' }), effect: 'devtools.panel.sources' },
  { label: 'Disable JavaScript', apply: (d) => ({ ...d, javascript: false }), effect: 'devtools.javascript-off' },
  { label: 'Enable JavaScript', apply: (d) => ({ ...d, javascript: true }), effect: 'devtools.javascript-on' },
  { label: 'Capture full size screenshot', apply: (d) => d, effect: 'devtools.screenshot' },
];

export function devtoolsMatches(query: string): readonly DevToolsCommand[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return DEVTOOLS_COMMANDS.filter((x) => words.every((wd) => x.label.toLowerCase().includes(wd)));
}

/** Keys while the DevTools command menu is open: typing filters, arrows move, Enter runs, Escape closes. */
export function devtoolsMenuKeys(w: World, id: string, key: { readonly name: 'Enter' | 'Escape' | 'ArrowUp' | 'ArrowDown' } | { readonly edit: EditorAction }, profile: DesktopProfileId): R | null {
  const c = contentOf(w, id, 'browser');
  const d = c?.devtools;
  if (c === undefined || d === null || d === undefined || d.menu === null) return null;
  const menu = d.menu;
  const set = (nd: DevToolsState, ev: readonly WorldEvent[]): R => ({ w: setContent(w, id, { ...c, devtools: nd }), ev });
  if ('edit' in key) {
    const r = editField(w, menu.query, key.edit, profile);
    return set({ ...d, menu: { query: r.f, selected: 0 } }, [fx('devtools.menu-query', { windowId: id, detail: r.f.text })]);
  }
  const list = devtoolsMatches(menu.query.text);
  switch (key.name) {
    case 'Escape':
      return set({ ...d, menu: null }, [fx('devtools.menu-closed', { windowId: id })]);
    case 'ArrowUp':
    case 'ArrowDown': {
      const n = Math.max(1, list.length);
      return set({ ...d, menu: { ...menu, selected: (menu.selected + (key.name === 'ArrowDown' ? 1 : -1) + n) % n } }, []);
    }
    case 'Enter': {
      const pick = list[menu.selected];
      if (pick === undefined) return set({ ...d, menu: null }, [fx('devtools.menu-no-match', { windowId: id, detail: menu.query.text })]);
      return set({ ...pick.apply(d), menu: null }, [fx('devtools.command', { windowId: id, detail: pick.label }), fx(pick.effect, { windowId: id })]);
    }
  }
}

/** Open a link: plain click navigates; a modified or middle click opens a background tab. */
export function openLink(w: World, id: string, url: string, background: boolean, profile: DesktopProfileId): R {
  const c = contentOf(w, id, 'browser');
  if (c === undefined) return none(w);
  if (!background) return { w: setBrowser(w, id, { ...navigateTab(c, c.active, url), address: null }, profile), ev: [fx('page.navigated', { windowId: id, detail: url })] };
  const tab = newBrowserTab(w.seq, url);
  const tabs = [...c.tabs.slice(0, c.active + 1), tab, ...c.tabs.slice(c.active + 1)];
  return { w: setBrowser({ ...w, seq: w.seq + 1 }, id, { ...c, tabs }, profile), ev: [fx('tab.opened-background', { windowId: id, detail: url })] };
}

/* ------------------------------------------------------------------ files */

function setFiles(w: World, id: string, c: FilesContent, profile: DesktopProfileId): World {
  let next = refreshWindow(setContent(w, id, c), id, profile);
  if (c.selected !== null) next = { ...next, selection: { windowId: id, itemId: slug(c.selected) } };
  else if (next.selection?.windowId === id) next = { ...next, selection: null };
  return next;
}

export function filesCommand(w: World, id: string, cmd: string, profile: DesktopProfileId): R | null {
  const c = contentOf(w, id, 'files');
  if (c === undefined) return null;
  const vis = visibleEntries(c);
  const put = (nc: FilesContent, ev: readonly WorldEvent[]): R => ({ w: setFiles(w, id, nc, profile), ev });
  switch (cmd) {
    case 'files.select-next':
    case 'files.select-prev': {
      if (vis.length === 0) return none(w);
      const i = vis.findIndex((e) => e.name === c.selected);
      const to = i < 0 ? 0 : Math.max(0, Math.min(vis.length - 1, i + (cmd === 'files.select-next' ? 1 : -1)));
      const name = vis[to]?.name ?? null;
      return put({ ...c, selected: name }, [fx('file.selected', { windowId: id, detail: name ?? '' }), { type: 'item-selected', windowId: id, itemId: slug(name ?? '') }]);
    }
    case 'files.rename': {
      if (c.selected === null) return none(w, 'files.nothing-selected');
      const name = c.selected;
      const dot = name.lastIndexOf('.');
      return put({ ...c, renaming: field(name, dot > 0 ? dot : name.length, 0) }, [fx('rename.started', { windowId: id, detail: name })]);
    }
    case 'rename.commit': {
      if (c.renaming === null || c.selected === null) return none(w);
      const to = c.renaming.text.trim();
      const from = c.selected;
      if (to === '' || to === from) return put({ ...c, renaming: null }, [fx('rename.unchanged', { windowId: id })]);
      if ((c.tree[c.path] ?? []).some((e) => e.name === to)) return put({ ...c, renaming: null }, [fx('rename.name-taken', { windowId: id, detail: to })]);
      const tree = { ...c.tree, [c.path]: (c.tree[c.path] ?? []).map((e) => (e.name === from ? { ...e, name: to } : e)) };
      return put({ ...c, tree, renaming: null, selected: to }, [fx('file.renamed', { windowId: id, detail: `${from} → ${to}` })]);
    }
    case 'rename.cancel':
      return put({ ...c, renaming: null }, [fx('rename.cancelled', { windowId: id })]);
    case 'files.open': {
      const e = vis.find((x) => x.name === c.selected);
      if (e === undefined) return none(w, 'files.nothing-selected');
      if (e.kind === 'folder') return put({ ...c, path: `${c.path}/${e.name}`, selected: null }, [fx('folder.opened', { windowId: id, detail: e.name })]);
      return put({ ...c, opened: [...c.opened, e.name] }, [fx('file.opened', { windowId: id, detail: e.name })]);
    }
    case 'files.parent': {
      const parts = c.path.split('/');
      if (parts.length <= 2) return none(w, 'files.at-top');
      const left = parts.pop() ?? null;
      const path = parts.join('/');
      if (c.tree[path] === undefined) return none(w, 'files.at-top');
      return put({ ...c, path, selected: left }, [fx('folder.parent', { windowId: id, detail: path })]);
    }
    case 'files.hidden': {
      const showHidden = !c.showHidden;
      const sel = c.selected !== null && !showHidden && (c.tree[c.path] ?? []).find((e) => e.name === c.selected)?.hidden === true ? null : c.selected;
      return put({ ...c, showHidden, selected: sel }, [fx(showHidden ? 'hidden.shown' : 'hidden.hidden', { windowId: id })]);
    }
    case 'focus.pane': {
      const order: FilesContent['pane'][] = ['list', 'location', 'sidebar'];
      const pane = order[(order.indexOf(c.pane) + 1) % order.length] ?? 'list';
      return put({ ...c, pane }, [fx('pane.focused', { windowId: id, detail: pane })]);
    }
    default:
      return null;
  }
}

/** Pointer selection / opening in a file window keeps the content in step with the desktop. */
export function filesFromPointer(w: World, id: string, itemId: string, open: boolean, profile: DesktopProfileId): R {
  const c = contentOf(w, id, 'files');
  if (c === undefined) return none(w);
  const e = visibleEntries(c).find((x) => slug(x.name) === itemId);
  if (e === undefined) return none(w);
  const selected: FilesContent = { ...c, selected: e.name, renaming: null };
  if (!open) return { w: setFiles(w, id, selected, profile), ev: [] };
  const r = filesCommand(setFiles(w, id, selected, profile), id, 'files.open', profile);
  return r ?? none(w);
}

export function closeFilesTabOrWindow(w: World, id: string): boolean {
  return getWindow(w, id) !== undefined;
}

/** Keep focus helper exported for system commands. */
export function raise(w: World, id: string): World {
  return focusWindow(w, id) as World;
}

export function moveWindow(w: World, id: string, dx: number, dy: number): World {
  return updateWindow(w, id, (x) => ({ ...x, rect: { ...x.rect, x: x.rect.x + dx, y: x.rect.y + dy } })) as World;
}
