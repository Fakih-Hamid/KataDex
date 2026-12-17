/**
 * The simulated code editor (generic look, VS Code keyboard model): Command Palette / Quick Open /
 * Go to Symbol / Go to Line in one palette, multi-cursor, line operations, comments, formatting,
 * smart selection, definitions, rename and quick fixes. Pure functions on World; every command
 * returns the next world and semantic effects (`code.*`, `palette.*`…) used for grading.
 *
 * Scope (honest simulation): symbols are found with simple patterns (function, class, def, const),
 * "format document" re-indents brace blocks with two spaces and trims trailing spaces, and quick
 * fixes come from the scenario's diagnostics. No language server is involved.
 */
import type { DesktopProfileId } from '../../shared/types.ts';
import type { Chord } from '../types.ts';
import { stepEditor, type EditorAction, type EditorSnapshot } from '../keyboard/editor.ts';
import { fx, none, lineIndexAt, posOfLine, type R } from './apps.ts';
import { contentOf, field, fieldAllSelected, refreshWindow, setContent } from './create.ts';
import type { CodeContent, CodeRange, TextField, World, WorldEvent } from './types.ts';

/* ------------------------------------------------------------------ helpers */

const lo = (r: CodeRange): number => Math.min(r.anchor, r.focus);
const hi = (r: CodeRange): number => Math.max(r.anchor, r.focus);
const isWord = (ch: string | undefined): boolean => ch !== undefined && /[A-Za-z0-9_$]/.test(ch);

export function wordAt(text: string, pos: number): { start: number; end: number; word: string } | null {
  let s = pos;
  let e = pos;
  if (!isWord(text[s]) && isWord(text[s - 1])) s--;
  if (!isWord(text[s])) return null;
  while (s > 0 && isWord(text[s - 1])) s--;
  e = s;
  while (e < text.length && isWord(text[e])) e++;
  return { start: s, end: e, word: text.slice(s, e) };
}

function snapshot(doc: TextField): EditorSnapshot {
  return { text: doc.text, anchor: doc.anchor, focus: doc.focus };
}

/** Replace the document text, keeping one undo entry. */
function withText(doc: TextField, text: string, anchor: number, focus: number = anchor): TextField {
  return { ...doc, text, anchor, focus, undo: [...doc.undo, snapshot(doc)], redo: [], burst: false };
}

function put(w: World, id: string, c: CodeContent, profile: DesktopProfileId): World {
  return refreshWindow(setContent(w, id, c), id, profile);
}

function lineCol(text: string, pos: number): { line: number; col: number } {
  const line = lineIndexAt(text, pos);
  return { line, col: pos - posOfLine(text, line, 0) };
}

function lineSpan(text: string, r: CodeRange): { first: number; last: number } {
  const first = lineIndexAt(text, lo(r));
  let last = lineIndexAt(text, hi(r));
  if (hi(r) > lo(r) && last > first && posOfLine(text, last, 0) === hi(r)) last--;
  return { first, last };
}

export function commentPrefix(name: string): string {
  return /\.(py|sh|bash|ya?ml|rb|toml|conf|ini)$/.test(name) || name === 'Dockerfile' ? '#' : '//';
}

/** All texts of the workspace with the active document's current text. */
export function workspaceTexts(c: CodeContent): readonly { name: string; text: string }[] {
  const activeName = c.open[c.active];
  return c.files.map((f) => (f.name === activeName ? { name: f.name, text: c.doc.text } : f));
}

const SYMBOL_PATTERNS: readonly RegExp[] = [
  /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/,
  /^\s*(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/,
  /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/,
  /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/,
];

export interface CodeSymbol {
  readonly name: string;
  readonly line: number;
  readonly col: number;
}

export function symbolsOf(text: string): readonly CodeSymbol[] {
  const out: CodeSymbol[] = [];
  text.split('\n').forEach((l, line) => {
    for (const re of SYMBOL_PATTERNS) {
      const m = re.exec(l);
      if (m?.[1] !== undefined) {
        out.push({ name: m[1], line, col: m[0].lastIndexOf(m[1]) });
        break;
      }
    }
  });
  return out;
}

function findDefinition(c: CodeContent, name: string): { file: string; line: number; col: number } | null {
  const activeName = c.open[c.active] ?? '';
  const texts = workspaceTexts(c);
  const ordered = [...texts.filter((t) => t.name === activeName), ...texts.filter((t) => t.name !== activeName)];
  for (const t of ordered) {
    const s = symbolsOf(t.text).find((x) => x.name === name);
    if (s !== undefined) return { file: t.name, line: s.line, col: s.col };
  }
  return null;
}

/* ------------------------------------------------------------------ palette */

export interface PaletteCommand {
  readonly label: string;
  readonly cmd: string;
}

export const PALETTE_COMMANDS: readonly PaletteCommand[] = [
  { label: 'Format Document', cmd: 'code.format' },
  { label: 'Sort Lines Ascending', cmd: 'code.sort-lines' },
  { label: 'Transform to Uppercase', cmd: 'code.upper' },
  { label: 'Transform to Lowercase', cmd: 'code.lower' },
  { label: 'Trim Trailing Whitespace', cmd: 'code.trim' },
  { label: 'Toggle Line Comment', cmd: 'code.toggle-comment' },
  { label: 'Delete Line', cmd: 'code.delete-line' },
  { label: 'View: Toggle Terminal', cmd: 'code.toggle-terminal' },
  { label: 'View: Toggle Primary Side Bar Visibility', cmd: 'code.toggle-sidebar' },
  { label: 'View: Split Editor', cmd: 'code.split' },
  { label: 'Go to Line/Column...', cmd: 'code.go-to-line' },
];

export type PaletteMode = 'command' | 'file' | 'symbol' | 'line';

export function paletteMode(query: string): PaletteMode {
  if (query.startsWith('>')) return 'command';
  if (query.startsWith('@')) return 'symbol';
  if (query.startsWith(':')) return 'line';
  return 'file';
}

function subsequence(needle: string, hay: string): boolean {
  let i = 0;
  for (const ch of hay) if (i < needle.length && ch === needle[i]) i++;
  return i === needle.length;
}

export interface PaletteItem {
  readonly label: string;
  readonly detail?: string;
}

/** Items the palette shows for its current query. */
export function paletteItems(c: CodeContent): readonly PaletteItem[] {
  const q = c.palette?.query.text ?? '';
  const mode = paletteMode(q);
  const body = (mode === 'file' ? q : q.slice(1)).trim().toLowerCase();
  if (mode === 'command') {
    const words = body.split(/\s+/).filter(Boolean);
    return PALETTE_COMMANDS.filter((p) => words.every((wd) => p.label.toLowerCase().includes(wd))).map((p) => ({ label: p.label }));
  }
  if (mode === 'symbol') return symbolsOf(c.doc.text).filter((s) => s.name.toLowerCase().includes(body)).map((s) => ({ label: s.name, detail: `line ${String(s.line + 1)}` }));
  if (mode === 'line') {
    const n = Number.parseInt(body, 10);
    const count = c.doc.text.split('\n').length;
    return [{ label: Number.isFinite(n) ? `Go to line ${String(n)}` : `Type a line number between 1 and ${String(count)}` }];
  }
  return c.files.filter((f) => subsequence(body.replace(/\s+/g, ''), f.name.toLowerCase())).map((f) => ({ label: f.name }));
}

function openPalette(w: World, id: string, c: CodeContent, prefix: string, profile: DesktopProfileId, effect: string): R {
  const query = field(prefix);
  return { w: put(w, id, { ...c, palette: { query, selected: 0 }, quickFix: null }, profile), ev: [fx(effect, { windowId: id })] };
}

function acceptPalette(w: World, id: string, c: CodeContent, profile: DesktopProfileId): R {
  const pal = c.palette;
  if (pal === null) return none(w);
  const q = pal.query.text;
  const mode = paletteMode(q);
  const closed: CodeContent = { ...c, palette: null };
  const items = paletteItems(c);
  if (mode === 'line') {
    const n = Number.parseInt(q.slice(1), 10);
    const count = c.doc.text.split('\n').length;
    if (!Number.isFinite(n) || n < 1) return { w: put(w, id, closed, profile), ev: [fx('palette.closed', { windowId: id })] };
    const line = Math.min(n, count) - 1;
    const pos = posOfLine(c.doc.text, line, 0);
    return { w: put(w, id, { ...closed, doc: { ...c.doc, anchor: pos, focus: pos, burst: false }, extra: [] }, profile), ev: [fx('code.line-jumped', { windowId: id, detail: String(line + 1) })] };
  }
  const item = items[Math.min(pal.selected, items.length - 1)];
  if (item === undefined) return { w: put(w, id, closed, profile), ev: [fx('palette.no-match', { windowId: id, detail: q })] };
  if (mode === 'command') {
    const pc = PALETTE_COMMANDS.find((p) => p.label === item.label);
    const r = pc !== undefined ? codeCommand(put(w, id, closed, profile), id, pc.cmd, profile) : null;
    return { w: r?.w ?? put(w, id, closed, profile), ev: [fx('palette.ran', { windowId: id, detail: pc?.cmd ?? '' }), ...(r?.ev ?? [])] };
  }
  if (mode === 'symbol') {
    const s = symbolsOf(c.doc.text).find((x) => x.name === item.label);
    if (s === undefined) return none(w);
    const pos = posOfLine(c.doc.text, s.line, s.col);
    return { w: put(w, id, { ...closed, doc: { ...c.doc, anchor: pos, focus: pos + s.name.length, burst: false }, extra: [] }, profile), ev: [fx('code.symbol-jumped', { windowId: id, detail: s.name })] };
  }
  const r = openFile(put(w, id, closed, profile), id, item.label, profile);
  return { w: r.w, ev: [...r.ev, fx('code.quick-opened', { windowId: id, detail: item.label })] };
}

/* ------------------------------------------------------------------ files and editors */

function switchTo(c: CodeContent, index: number): CodeContent {
  const activeName = c.open[c.active];
  const files = c.files.map((f) => (f.name === activeName ? { ...f, text: c.doc.text } : f));
  const name = c.open[index] ?? '';
  const text = files.find((f) => f.name === name)?.text ?? '';
  return { ...c, files, active: index, doc: field(text, 0), extra: [], expand: [], peek: null };
}

function openFile(w: World, id: string, name: string, profile: DesktopProfileId, at?: { line: number; col: number; len?: number }): R {
  const c = contentOf(w, id, 'code');
  if (c === undefined) return none(w);
  let next = c;
  const idx = c.open.indexOf(name);
  if (idx >= 0) next = idx === c.active ? c : switchTo(c, idx);
  else next = switchTo({ ...c, open: [...c.open, name] }, c.open.length);
  if (at !== undefined) {
    const pos = posOfLine(next.doc.text, at.line, at.col);
    next = { ...next, doc: { ...next.doc, anchor: pos, focus: pos + (at.len ?? 0) } };
  }
  return { w: put(w, id, { ...next, focus: 'editor' }, profile), ev: [fx('code.file-opened', { windowId: id, detail: name })] };
}

/* ------------------------------------------------------------------ line operations */

function moveLines(c: CodeContent, dir: -1 | 1, copy: boolean): { c: CodeContent; ok: boolean } {
  const doc = c.doc;
  const lines = doc.text.split('\n');
  const { first, last } = lineSpan(doc.text, doc);
  const block = lines.slice(first, last + 1);
  const a = lineCol(doc.text, doc.anchor);
  const f = lineCol(doc.text, doc.focus);
  let out: string[];
  let shift: number;
  if (copy) {
    out = [...lines.slice(0, last + 1), ...block, ...lines.slice(last + 1)];
    shift = dir === 1 ? block.length : 0;
  } else {
    if (dir === -1 && first === 0) return { c, ok: false };
    if (dir === 1 && last >= lines.length - 1) return { c, ok: false };
    if (dir === -1) out = [...lines.slice(0, first - 1), ...block, lines[first - 1] ?? '', ...lines.slice(last + 1)];
    else out = [...lines.slice(0, first), lines[last + 1] ?? '', ...block, ...lines.slice(last + 2)];
    shift = dir;
  }
  const text = out.join('\n');
  const anchor = posOfLine(text, a.line + shift, a.col);
  const focus = posOfLine(text, f.line + shift, f.col);
  return { c: { ...c, doc: withText(doc, text, anchor, focus), extra: [] }, ok: true };
}

function deleteLines(c: CodeContent): CodeContent {
  const doc = c.doc;
  const lines = doc.text.split('\n');
  const { first, last } = lineSpan(doc.text, doc);
  const col = lineCol(doc.text, doc.focus).col;
  const out = [...lines.slice(0, first), ...lines.slice(last + 1)];
  const final = out.length === 0 ? [''] : out;
  const text = final.join('\n');
  const pos = posOfLine(text, Math.min(first, final.length - 1), col);
  return { ...c, doc: withText(doc, text, pos), extra: [] };
}

function toggleComment(c: CodeContent): CodeContent {
  const doc = c.doc;
  const prefix = commentPrefix(c.open[c.active] ?? '');
  const lines = doc.text.split('\n');
  const ranges = [{ anchor: doc.anchor, focus: doc.focus }, ...c.extra];
  const touched = new Set<number>();
  for (const r of ranges) {
    const { first, last } = lineSpan(doc.text, r);
    for (let i = first; i <= last; i++) touched.add(i);
  }
  const idx = [...touched].filter((i) => (lines[i] ?? '').trim() !== '');
  if (idx.length === 0) return c;
  const commented = idx.every((i) => (lines[i] ?? '').trimStart().startsWith(prefix));
  const indent = Math.min(...idx.map((i) => (lines[i] ?? '').length - (lines[i] ?? '').trimStart().length));
  const delta = new Map<number, { at: number; d: number }>();
  for (const i of idx) {
    const l = lines[i] ?? '';
    if (commented) {
      const at = l.indexOf(prefix);
      const cut = l.slice(at + prefix.length).startsWith(' ') ? prefix.length + 1 : prefix.length;
      lines[i] = l.slice(0, at) + l.slice(at + cut);
      delta.set(i, { at, d: -cut });
    } else {
      lines[i] = `${l.slice(0, indent)}${prefix} ${l.slice(indent)}`;
      delta.set(i, { at: indent, d: prefix.length + 1 });
    }
  }
  const text = lines.join('\n');
  const map = (pos: number): number => {
    const { line, col } = lineCol(doc.text, pos);
    const dd = delta.get(line);
    const nc = dd === undefined || col < dd.at ? col : Math.max(dd.at, col + dd.d);
    return posOfLine(text, line, nc);
  };
  return { ...c, doc: withText(doc, text, map(doc.anchor), map(doc.focus)), extra: c.extra.map((r) => ({ anchor: map(r.anchor), focus: map(r.focus) })) };
}

/** Re-indent brace blocks with two spaces (Python: trailing spaces only). */
export function formatText(text: string, name: string): string {
  const lines = text.split('\n').map((l) => l.replace(/\s+$/, ''));
  if (/\.py$/.test(name)) return lines.join('\n');
  let depth = 0;
  const out = lines.map((l) => {
    const t = l.trim();
    if (t === '') return '';
    const closes = /^[}\])]/.test(t) ? 1 : 0;
    const d = Math.max(0, depth - closes);
    const opens = (t.match(/[{[(]/g) ?? []).length;
    const shuts = (t.match(/[}\])]/g) ?? []).length;
    depth = Math.max(0, depth + opens - shuts);
    return `${'  '.repeat(d)}${t}`;
  });
  return out.join('\n');
}

/* ------------------------------------------------------------------ selections */

function occurrences(text: string, needle: string, whole: boolean): number[] {
  const out: number[] = [];
  if (needle === '') return out;
  let i = text.indexOf(needle);
  while (i >= 0) {
    if (!whole || (!isWord(text[i - 1]) && !isWord(text[i + needle.length]))) out.push(i);
    i = text.indexOf(needle, i + needle.length);
  }
  return out;
}

function expandCandidates(text: string, r: CodeRange): CodeRange[] {
  const a = lo(r);
  const b = hi(r);
  const out: CodeRange[] = [];
  const wd = wordAt(text, a);
  if (wd !== null && wd.start <= a && wd.end >= b) out.push({ anchor: wd.start, focus: wd.end });
  const pairs: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' };
  for (let i = a - 1; i >= 0; i--) {
    const open = text[i] ?? '';
    const close = pairs[open];
    if (close === undefined) continue;
    let depth = 0;
    for (let j = i + 1; j < text.length; j++) {
      const ch = text[j];
      if (open !== close && ch === open) depth++;
      else if (ch === close) {
        if (depth === 0) {
          if (j >= b) {
            out.push({ anchor: i + 1, focus: j });
            out.push({ anchor: i, focus: j + 1 });
          }
          break;
        }
        depth--;
      }
      if ((open === '"' || open === "'") && ch === '\n') break;
    }
  }
  const line = lineIndexAt(text, a);
  const ls = posOfLine(text, line, 0);
  const lineText = text.split('\n')[line] ?? '';
  const indent = lineText.length - lineText.trimStart().length;
  if (lineIndexAt(text, b) === line) {
    out.push({ anchor: ls + indent, focus: ls + lineText.trimEnd().length });
    out.push({ anchor: ls, focus: ls + lineText.length });
  }
  out.push({ anchor: 0, focus: text.length });
  return out.filter((x) => lo(x) <= a && hi(x) >= b && hi(x) - lo(x) > b - a);
}

/* ------------------------------------------------------------------ multi-cursor editing */

/** Apply a text edit to every cursor (primary + extra), as one undo entry. */
function multiEdit(c: CodeContent, action: EditorAction): CodeContent {
  const doc = c.doc;
  const all = [...c.extra.map((r, i) => ({ r, primary: false, i })), { r: { anchor: doc.anchor, focus: doc.focus }, primary: true, i: -1 }].sort((x, y) => lo(x.r) - lo(y.r));
  let text = doc.text;
  let offset = 0;
  const after: { pos: number; primary: boolean }[] = [];
  for (const { r, primary } of all) {
    let s = lo(r) + offset;
    let e = hi(r) + offset;
    let insert = '';
    if (action.type === 'type') insert = action.text;
    else if (action.type === 'paste') insert = doc.clipboard;
    else if (s === e && action.type === 'backspace') s = Math.max(0, s - 1);
    else if (s === e && action.type === 'delete') e = Math.min(text.length, e + 1);
    text = text.slice(0, s) + insert + text.slice(e);
    offset += insert.length - (e - s);
    after.push({ pos: s + insert.length, primary });
  }
  const p = after.find((x) => x.primary)?.pos ?? 0;
  return { ...c, doc: withText(doc, text, p), extra: after.filter((x) => !x.primary).map((x) => ({ anchor: x.pos, focus: x.pos })), expand: [] };
}

/** Move every cursor with an editor movement (arrows, word moves, Home/End). */
function multiMove(c: CodeContent, action: EditorAction, profile: DesktopProfileId): CodeContent {
  const one = (r: CodeRange): CodeRange => {
    const s = stepEditor({ ...c.doc, anchor: r.anchor, focus: r.focus }, action, profile).state;
    return { anchor: s.anchor, focus: s.focus };
  };
  const p = one(c.doc);
  return { ...c, doc: { ...c.doc, anchor: p.anchor, focus: p.focus, burst: false }, extra: c.extra.map(one) };
}

/** ↑ / ↓ (with Shift to extend) for every cursor, keeping the column. */
function vertical(c: CodeContent, dir: -1 | 1, extend: boolean): CodeContent {
  const text = c.doc.text;
  const count = text.split('\n').length;
  const one = (r: CodeRange): CodeRange => {
    const { line, col } = lineCol(text, r.focus);
    const to = line + dir;
    const focus = to < 0 ? 0 : to >= count ? text.length : posOfLine(text, to, col);
    return { anchor: extend ? r.anchor : focus, focus };
  };
  const p = one(c.doc);
  return { ...c, doc: { ...c.doc, anchor: p.anchor, focus: p.focus, burst: false }, extra: c.extra.map(one) };
}

/* ------------------------------------------------------------------ commands */

export function codeCommand(w: World, id: string, cmd: string, profile: DesktopProfileId): R | null {
  const c = contentOf(w, id, 'code');
  if (c === undefined) return null;
  const doc = c.doc;
  const ok = (nc: CodeContent, effect: string, detail?: string): R => ({ w: put(w, id, nc, profile), ev: [fx(effect, { windowId: id, ...(detail !== undefined ? { detail } : {}) }), ...(nc.doc.text !== doc.text ? [{ type: 'text-changed', text: nc.doc.text } as WorldEvent] : [])] });
  switch (cmd) {
    case 'code.palette':
      return openPalette(w, id, c, '>', profile, 'palette.commands');
    case 'code.quick-open':
      return openPalette(w, id, c, '', profile, 'palette.files');
    case 'code.go-to-symbol':
      return openPalette(w, id, c, '@', profile, 'palette.symbols');
    case 'code.go-to-line':
      return openPalette(w, id, c, ':', profile, 'palette.line');
    case 'code.toggle-terminal':
      return ok({ ...c, panel: !c.panel, focus: c.panel ? 'editor' : 'panel' }, c.panel ? 'code.terminal-hidden' : 'code.terminal-shown');
    case 'code.toggle-sidebar':
      return ok({ ...c, sidebar: c.sidebar === null ? 'explorer' : null, focus: c.focus === 'search' ? 'editor' : c.focus }, c.sidebar === null ? 'code.sidebar-shown' : 'code.sidebar-hidden');
    case 'code.search': {
      const seed = doc.anchor !== doc.focus ? doc.text.slice(lo(doc), hi(doc)) : (c.search?.text ?? '');
      return ok({ ...c, sidebar: 'search', search: fieldAllSelected(seed), focus: 'search' }, 'code.search-opened');
    }
    case 'code.split':
      return ok({ ...c, groups: Math.min(3, c.groups + 1) }, 'code.split', String(Math.min(3, c.groups + 1)));
    case 'code.next-editor':
    case 'code.prev-editor': {
      if (c.open.length < 2) return none(w, 'code.single-editor');
      const to = (c.active + (cmd === 'code.next-editor' ? 1 : -1) + c.open.length) % c.open.length;
      return ok(switchTo(c, to), 'code.editor-switched', c.open[to]);
    }
    case 'code.add-next': {
      if (doc.anchor === doc.focus) {
        const wd = wordAt(doc.text, doc.focus);
        if (wd === null) return none(w);
        return ok({ ...c, doc: { ...doc, anchor: wd.start, focus: wd.end, burst: false } }, 'code.word-selected', wd.word);
      }
      const needle = doc.text.slice(lo(doc), hi(doc));
      const taken = [doc, ...c.extra].map(lo);
      const from = Math.max(...[doc, ...c.extra].map(hi));
      const all = occurrences(doc.text, needle, false);
      const next = [...all.filter((p) => p >= from), ...all.filter((p) => p < from)].find((p) => !taken.includes(p));
      if (next === undefined) return none(w, 'code.no-more-occurrences');
      const extra = [...c.extra, { anchor: doc.anchor, focus: doc.focus }];
      return ok({ ...c, extra, doc: { ...doc, anchor: next, focus: next + needle.length, burst: false } }, 'code.occurrence-added', String(extra.length + 1));
    }
    case 'code.select-all-occurrences': {
      const wd = doc.anchor === doc.focus ? wordAt(doc.text, doc.focus) : null;
      const needle = wd !== null ? wd.word : doc.text.slice(lo(doc), hi(doc));
      if (needle === '') return none(w);
      const all = occurrences(doc.text, needle, wd !== null);
      const cur = wd !== null ? wd.start : lo(doc);
      const ranges = all.map((p) => ({ anchor: p, focus: p + needle.length }));
      const primary = ranges.find((r) => r.anchor === cur) ?? ranges[0];
      if (primary === undefined) return none(w);
      return ok({ ...c, doc: { ...doc, anchor: primary.anchor, focus: primary.focus, burst: false }, extra: ranges.filter((r) => r !== primary) }, 'code.occurrences-selected', String(ranges.length));
    }
    case 'code.cursor-above':
    case 'code.cursor-below': {
      const { line, col } = lineCol(doc.text, doc.focus);
      const to = line + (cmd === 'code.cursor-above' ? -1 : 1);
      if (to < 0 || to >= doc.text.split('\n').length) return none(w, 'code.no-line');
      const pos = posOfLine(doc.text, to, col);
      return ok({ ...c, extra: [...c.extra, { anchor: doc.focus, focus: doc.focus }], doc: { ...doc, anchor: pos, focus: pos, burst: false } }, 'code.cursor-added', String(c.extra.length + 2));
    }
    case 'code.move-line-up':
    case 'code.move-line-down': {
      const r = moveLines(c, cmd === 'code.move-line-up' ? -1 : 1, false);
      return r.ok ? ok(r.c, 'code.line-moved', cmd === 'code.move-line-up' ? 'up' : 'down') : none(w, 'code.line-at-edge');
    }
    case 'code.copy-line-up':
    case 'code.copy-line-down':
      return ok(moveLines(c, cmd === 'code.copy-line-up' ? -1 : 1, true).c, 'code.line-copied', cmd === 'code.copy-line-up' ? 'up' : 'down');
    case 'code.delete-line':
      return ok(deleteLines(c), 'code.line-deleted');
    case 'code.toggle-comment':
      return ok(toggleComment(c), 'code.comment-toggled');
    case 'code.format': {
      const text = formatText(doc.text, c.open[c.active] ?? '');
      if (text === doc.text) return none(w, 'code.already-formatted');
      const { line, col } = lineCol(doc.text, doc.focus);
      const pos = posOfLine(text, line, col);
      return ok({ ...c, doc: withText(doc, text, pos), extra: [] }, 'code.formatted');
    }
    case 'code.trim': {
      const text = doc.text.split('\n').map((l) => l.replace(/\s+$/, '')).join('\n');
      return ok({ ...c, doc: withText(doc, text, Math.min(doc.focus, text.length)) }, 'code.trimmed');
    }
    case 'code.sort-lines': {
      const lines = doc.text.split('\n');
      const span = doc.anchor === doc.focus ? { first: 0, last: lines.length - 1 } : lineSpan(doc.text, doc);
      const sorted = [...lines.slice(0, span.first), ...lines.slice(span.first, span.last + 1).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)), ...lines.slice(span.last + 1)];
      const text = sorted.join('\n');
      return ok({ ...c, doc: withText(doc, text, doc.anchor, doc.focus) }, 'code.lines-sorted');
    }
    case 'code.upper':
    case 'code.lower': {
      const wd = doc.anchor === doc.focus ? wordAt(doc.text, doc.focus) : null;
      const s = wd !== null ? wd.start : lo(doc);
      const e = wd !== null ? wd.end : hi(doc);
      const part = doc.text.slice(s, e);
      const text = doc.text.slice(0, s) + (cmd === 'code.upper' ? part.toUpperCase() : part.toLowerCase()) + doc.text.slice(e);
      return ok({ ...c, doc: withText(doc, text, doc.anchor, doc.focus) }, cmd === 'code.upper' ? 'code.uppercased' : 'code.lowercased');
    }
    case 'code.expand': {
      const best = expandCandidates(doc.text, doc).sort((x, y) => hi(x) - lo(x) - (hi(y) - lo(y)))[0];
      if (best === undefined) return none(w);
      return ok({ ...c, expand: [...c.expand, { anchor: doc.anchor, focus: doc.focus }], doc: { ...doc, anchor: best.anchor, focus: best.focus, burst: false }, extra: [] }, 'code.selection-expanded', doc.text.slice(lo(best), hi(best)));
    }
    case 'code.shrink': {
      const prev = c.expand[c.expand.length - 1];
      if (prev === undefined) return none(w, 'code.nothing-to-shrink');
      return ok({ ...c, expand: c.expand.slice(0, -1), doc: { ...doc, anchor: prev.anchor, focus: prev.focus, burst: false } }, 'code.selection-shrunk');
    }
    case 'code.definition':
    case 'code.peek': {
      const wd = wordAt(doc.text, doc.focus);
      if (wd === null) return none(w, 'code.no-symbol');
      const def = findDefinition(c, wd.word);
      if (def === null) return none(w, 'code.no-definition', wd.word);
      if (cmd === 'code.peek') return ok({ ...c, peek: { name: wd.word, file: def.file, line: def.line } }, 'code.definition-peeked', `${def.file}:${String(def.line + 1)}`);
      const r = openFile(w, id, def.file, profile, { line: def.line, col: def.col, len: 0 });
      return { w: r.w, ev: [fx('code.definition-jumped', { windowId: id, detail: `${def.file}:${String(def.line + 1)}` })] };
    }
    case 'code.rename': {
      const wd = wordAt(doc.text, doc.focus);
      if (wd === null) return none(w, 'code.no-symbol');
      return ok({ ...c, rename: { from: wd.word, field: fieldAllSelected(wd.word) } }, 'code.rename-started', wd.word);
    }
    case 'code.quick-fix': {
      const line = lineIndexAt(doc.text, doc.focus);
      const here = c.fixes.filter((f) => f.file === c.open[c.active] && f.line === line);
      if (here.length === 0) return none(w, 'code.no-quick-fix');
      return ok({ ...c, quickFix: { selected: 0 } }, 'code.quick-fix-opened', String(here.length));
    }
    default:
      return null;
  }
}

/** Quick fixes offered on the caret line. */
export function fixesHere(c: CodeContent): CodeContent['fixes'] {
  const line = lineIndexAt(c.doc.text, c.doc.focus);
  return c.fixes.filter((f) => f.file === c.open[c.active] && f.line === line);
}

/** The search view's matches: "file:line: text". */
export function searchResults(c: CodeContent): readonly string[] {
  const q = c.search?.text ?? '';
  if (q === '') return [];
  const out: string[] = [];
  for (const f of workspaceTexts(c)) f.text.split('\n').forEach((l, i) => { if (l.includes(q)) out.push(`${f.name}:${String(i + 1)}: ${l.trim()}`); });
  return out;
}

/* ------------------------------------------------------------------ keys inside the code editor */

const plain = (c: Chord, key: string): boolean => c.key === key && c.modifiers.length === 0;

/**
 * Keys that reach the code editor after its bindings: overlays (palette, rename, quick fix, peek,
 * search field) first, then the document with every cursor. `text` is the editing action the
 * text-field table resolved for this chord (typing, Backspace, arrows, word moves…), if any.
 */
export function codeKeys(w: World, id: string, chord: Chord, text: { action: EditorAction; id: string } | null, profile: DesktopProfileId, head: (action: string) => WorldEvent): R | null {
  const c = contentOf(w, id, 'code');
  if (c === undefined) return null;
  const set = (nc: CodeContent, action: string, ev: readonly WorldEvent[] = []): R => ({ w: put(w, id, nc, profile), ev: [head(action), ...ev] });
  const editFieldOf = (f: TextField, a: EditorAction): TextField => stepEditor(f, a, profile).state;

  if (c.quickFix !== null) {
    const list = fixesHere(c);
    if (plain(chord, 'Escape')) return set({ ...c, quickFix: null }, 'code.quick-fix-close', [fx('code.quick-fix-closed', { windowId: id })]);
    if (plain(chord, 'ArrowDown') || plain(chord, 'ArrowUp')) return set({ ...c, quickFix: { selected: (c.quickFix.selected + (chord.key === 'ArrowDown' ? 1 : -1) + list.length) % Math.max(1, list.length) } }, 'code.quick-fix-move');
    if (plain(chord, 'Enter')) {
      const fix = list[c.quickFix.selected];
      if (fix === undefined) return set({ ...c, quickFix: null }, 'code.quick-fix-apply');
      const at = c.doc.text.indexOf(fix.find);
      const textNow = at < 0 ? c.doc.text : c.doc.text.slice(0, at) + fix.replace + c.doc.text.slice(at + fix.find.length);
      const nc: CodeContent = { ...c, quickFix: null, doc: withText(c.doc, textNow, Math.min(c.doc.focus, textNow.length)), fixes: c.fixes.filter((f) => f !== fix), applied: [...c.applied, fix.label] };
      return set(nc, 'code.quick-fix-apply', [fx('code.quick-fix-applied', { windowId: id, detail: fix.label }), { type: 'text-changed', text: textNow }]);
    }
    return set(c, 'code.quick-fix-ignored');
  }

  if (c.palette !== null) {
    const pal = c.palette;
    if (plain(chord, 'Escape')) return set({ ...c, palette: null }, 'palette.close', [fx('palette.closed', { windowId: id })]);
    if (plain(chord, 'Enter')) {
      const r = acceptPalette(w, id, c, profile);
      return { w: r.w, ev: [head('palette.accept'), ...r.ev] };
    }
    if (plain(chord, 'ArrowDown') || plain(chord, 'ArrowUp')) {
      const n = Math.max(1, paletteItems(c).length);
      return set({ ...c, palette: { ...pal, selected: (pal.selected + (chord.key === 'ArrowDown' ? 1 : -1) + n) % n } }, 'palette.move');
    }
    if (text === null) return set(c, 'palette.ignored');
    const query = editFieldOf(pal.query, text.action);
    return set({ ...c, palette: { query, selected: 0 } }, text.id, [fx('palette.query', { windowId: id, detail: query.text })]);
  }

  if (c.rename !== null) {
    const rn = c.rename;
    if (plain(chord, 'Escape')) return set({ ...c, rename: null }, 'code.rename-cancel', [fx('code.rename-cancelled', { windowId: id })]);
    if (plain(chord, 'Enter')) {
      const to = rn.field.text.trim();
      if (to === '' || to === rn.from) return set({ ...c, rename: null }, 'code.rename-commit', [fx('code.rename-unchanged', { windowId: id })]);
      const re = new RegExp(`(?<![A-Za-z0-9_$])${rn.from.replace(/[$]/g, '\\$')}(?![A-Za-z0-9_$])`, 'g');
      const activeName = c.open[c.active];
      const files = c.files.map((f) => (f.name === activeName ? f : { ...f, text: f.text.replace(re, to) }));
      const textNow = c.doc.text.replace(re, to);
      const count = workspaceTexts(c).reduce((n, f) => n + (f.text.match(re) ?? []).length, 0);
      const nc: CodeContent = { ...c, files, rename: null, doc: withText(c.doc, textNow, Math.min(c.doc.focus, textNow.length)) };
      return set(nc, 'code.rename-commit', [fx('code.symbol-renamed', { windowId: id, detail: `${rn.from}→${to}:${String(count)}` }), { type: 'text-changed', text: textNow }]);
    }
    if (text === null) return set(c, 'code.rename-ignored');
    return set({ ...c, rename: { ...rn, field: editFieldOf(rn.field, text.action) } }, text.id);
  }

  if (c.peek !== null && plain(chord, 'Escape')) return set({ ...c, peek: null }, 'code.peek-close', [fx('code.peek-closed', { windowId: id })]);

  if (c.focus === 'search' && c.search !== null) {
    if (plain(chord, 'Escape')) return set({ ...c, focus: 'editor' }, 'code.search-leave');
    if (plain(chord, 'Enter')) return set(c, 'code.search-run', [fx('code.search-results', { windowId: id, detail: String(searchResults(c).length) })]);
    if (text === null) return null;
    const search = editFieldOf(c.search, text.action);
    return set({ ...c, search }, text.id, [fx('code.search-query', { windowId: id, detail: search.text })]);
  }

  if (c.focus === 'panel') {
    if (text !== null && text.action.type === 'type') return set(c, 'type', [fx('code.typed-in-terminal', { windowId: id })]);
    return null;
  }

  // The document, with every cursor.
  if (plain(chord, 'Escape')) {
    if (c.extra.length > 0) return set({ ...c, extra: [] }, 'code.cursors-clear', [fx('code.cursors-cleared', { windowId: id })]);
    return null;
  }
  if ((chord.key === 'ArrowUp' || chord.key === 'ArrowDown') && chord.modifiers.every((m) => m === 'shift')) {
    return set(vertical(c, chord.key === 'ArrowUp' ? -1 : 1, chord.modifiers.includes('shift')), `${chord.modifiers.includes('shift') ? 'extend' : 'move'}.line.${chord.key === 'ArrowUp' ? 'up' : 'down'}`);
  }
  const action: EditorAction | null = plain(chord, 'Enter') ? { type: 'type', text: '\n' } : (text?.action ?? null);
  if (action === null) return null;
  const tid = plain(chord, 'Enter') ? 'type' : (text?.id ?? 'type');
  if (action.type === 'type' || action.type === 'backspace' || action.type === 'delete' || (action.type === 'paste' && c.extra.length > 0)) {
    const clip = action.type === 'paste' ? { ...c, doc: { ...c.doc, clipboard: w.clipboard.text } } : c;
    const nc = multiEdit(clip, action);
    return set(nc, tid, [{ type: 'text-changed', text: nc.doc.text }, ...(c.extra.length > 0 ? [fx('code.multi-edit', { windowId: id, detail: String(c.extra.length + 1) })] : [])]);
  }
  if (action.type === 'move' || action.type === 'extend') return set({ ...multiMove(c, action, profile), expand: [] }, tid);
  // Undo, redo, clipboard, select all: the primary cursor only.
  const r = stepEditor({ ...c.doc, clipboard: w.clipboard.text }, action, profile);
  let next: World = put(w, id, { ...c, doc: r.state, extra: [] }, profile);
  for (const e of r.events) if (e.type === 'clipboard' && (e.op === 'copy' || e.op === 'cut')) next = { ...next, clipboard: { text: r.state.clipboard, rich: false } };
  return { w: next, ev: [head(tid), ...r.events] };
}

/** Sub-focus: an overlay of the code editor that takes Enter, Escape, arrows and typing first. */
export function codeHasOverlay(c: CodeContent): boolean {
  return c.palette !== null || c.rename !== null || c.quickFix !== null || c.peek !== null || (c.focus === 'search' && c.search !== null) || c.extra.length > 0;
}
