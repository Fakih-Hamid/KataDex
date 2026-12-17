/**
 * Immutable single-field text editor used by the keyboard track (K02–K04).
 *
 * Selection is `anchor..focus`; the caret is `focus`; direction matters (focus < anchor is a
 * backward selection, which is what a backward word-selection chord produces).
 *
 * Undo granularity (documented behaviour of this simulator, not of any vendor editor):
 *  - consecutive `type` actions with nothing else in between merge into ONE undo entry (a burst);
 *  - each `backspace`, `delete`, `cut` or `paste` is its own undo entry;
 *  - moving the caret or changing the selection ends a burst but creates no entry;
 *  - `undo` restores text AND selection as they were before the entry; `redo` reapplies it.
 *
 * Word boundaries are modelled per desktop profile (see `WordModel`):
 *  - 'cocoa' (macOS): backward goes to the start of the current/previous word; forward goes to the
 *    END of the current/next word. Punctuation and spaces are skipped as non-word characters.
 *    Apple documents the word movement (support.apple.com/102650) but not punctuation handling;
 *    the punctuation rule here is the common Cocoa behaviour and is marked unverified in bindings.
 *  - 'win32' (Windows 11): backward goes to the start of the previous word; forward goes to the
 *    START of the next word, so a forward word selection includes the trailing space(s).
 *    Punctuation runs are their own "word" class, as in the classic EDIT control.
 *    Microsoft documents the beginning-of-word movement; the punctuation class is unverified.
 *  - 'gtk' (GNOME, GTK text views): modelled like 'cocoa' (forward to word end). Unverified; app-dependent.
 *  - 'qt' (KDE, Qt text widgets): modelled like 'win32' (forward to next word start). Unverified; app-dependent.
 *  Hyphens are word breaks in all four models: `well-known` is two words (the K03 common confusion).
 */
import type { DesktopProfileId, StepResult } from '../../shared/types.ts';
import type { Chord } from '../types.ts';

export type Unit = 'char' | 'word' | 'line' | 'document';
export type Direction = 'left' | 'right';

export interface EditorSnapshot {
  readonly text: string;
  readonly anchor: number;
  readonly focus: number;
}

export interface EditorState extends EditorSnapshot {
  readonly undo: readonly EditorSnapshot[];
  readonly redo: readonly EditorSnapshot[];
  /** Internal exercise clipboard. Never the host clipboard. */
  readonly clipboard: string;
  /** Whether the last action was a `type` (so the next `type` merges into the same undo entry). */
  readonly burst: boolean;
}

export type EditorAction =
  | { readonly type: 'move'; readonly unit: Unit; readonly dir: Direction }
  | { readonly type: 'extend'; readonly unit: Unit; readonly dir: Direction }
  | { readonly type: 'type'; readonly text: string }
  | { readonly type: 'backspace' }
  | { readonly type: 'delete' }
  | { readonly type: 'undo' }
  | { readonly type: 'redo' }
  | { readonly type: 'cut' }
  | { readonly type: 'copy' }
  | { readonly type: 'paste' }
  | { readonly type: 'selectAll' };

/** Events emitted by the editor and by `applyChord`. One ordered trace feeds every view. */
export type InputEvent =
  | { readonly type: 'text-changed'; readonly text: string }
  | { readonly type: 'selection-changed'; readonly anchor: number; readonly focus: number; readonly selected: string }
  | { readonly type: 'caret-moved'; readonly from: number; readonly to: number; readonly unit: Unit }
  | { readonly type: 'undo'; readonly restored: string }
  | { readonly type: 'redo'; readonly restored: string }
  | { readonly type: 'clipboard'; readonly op: 'cut' | 'copy' | 'paste' }
  | { readonly type: 'chord'; readonly chord: Chord; readonly bindingId?: string; readonly action?: string }
  | { readonly type: 'unbound'; readonly chord: Chord }
  | { readonly type: 'modifier'; readonly code: string; readonly down: boolean };

export type WordModel = 'cocoa' | 'win32' | 'gtk' | 'qt';

export function wordModelFor(profile: DesktopProfileId): WordModel {
  switch (profile) {
    case 'macos':
      return 'cocoa';
    case 'windows11':
      return 'win32';
    case 'gnome':
      return 'gtk';
    case 'kde':
      return 'qt';
  }
}

export function createEditor(text: string, caret: number = text.length, anchor: number = caret): EditorState {
  const c = clamp(caret, 0, text.length);
  return { text, anchor: clamp(anchor, 0, text.length), focus: c, undo: [], redo: [], clipboard: '', burst: false };
}

export function selectionRange(s: EditorSnapshot): readonly [number, number] {
  return s.anchor <= s.focus ? [s.anchor, s.focus] : [s.focus, s.anchor];
}

export function selectedText(s: EditorSnapshot): string {
  const [a, b] = selectionRange(s);
  return s.text.slice(a, b);
}

export function hasSelection(s: EditorSnapshot): boolean {
  return s.anchor !== s.focus;
}

/* ------------------------------------------------------------------ boundaries */

type CharClass = 'word' | 'space' | 'punct';

function classOf(ch: string | undefined): CharClass {
  if (ch === undefined) return 'space';
  if (/\s/u.test(ch)) return 'space';
  if (/[\p{L}\p{N}_]/u.test(ch)) return 'word';
  return 'punct';
}

/** Where a backward word movement from `pos` lands. */
export function wordLeft(text: string, pos: number, model: WordModel): number {
  let i = pos;
  if (model === 'cocoa' || model === 'gtk') {
    while (i > 0 && classOf(text[i - 1]) !== 'word') i--;
    while (i > 0 && classOf(text[i - 1]) === 'word') i--;
    return i;
  }
  // win32 / qt: skip spaces, then one run of a single class (word or punctuation)
  while (i > 0 && classOf(text[i - 1]) === 'space') i--;
  if (i === 0) return 0;
  const cls = classOf(text[i - 1]);
  while (i > 0 && classOf(text[i - 1]) === cls) i--;
  return i;
}

/** Where a forward word movement from `pos` lands. */
export function wordRight(text: string, pos: number, model: WordModel): number {
  let i = pos;
  const n = text.length;
  if (model === 'cocoa' || model === 'gtk') {
    while (i < n && classOf(text[i]) !== 'word') i++;
    while (i < n && classOf(text[i]) === 'word') i++;
    return i;
  }
  // win32 / qt: skip the current run (word or punctuation), then trailing spaces → next word start
  if (i < n && classOf(text[i]) !== 'space') {
    const cls = classOf(text[i]);
    while (i < n && classOf(text[i]) === cls) i++;
  }
  while (i < n && classOf(text[i]) === 'space') i++;
  return i;
}

export function lineStart(text: string, pos: number): number {
  const i = text.lastIndexOf('\n', pos - 1);
  return i < 0 ? 0 : i + 1;
}

export function lineEnd(text: string, pos: number): number {
  const i = text.indexOf('\n', pos);
  return i < 0 ? text.length : i;
}

export function target(text: string, pos: number, unit: Unit, dir: Direction, model: WordModel): number {
  switch (unit) {
    case 'char':
      return clamp(pos + (dir === 'left' ? -1 : 1), 0, text.length);
    case 'word':
      return dir === 'left' ? wordLeft(text, pos, model) : wordRight(text, pos, model);
    case 'line':
      return dir === 'left' ? lineStart(text, pos) : lineEnd(text, pos);
    case 'document':
      return dir === 'left' ? 0 : text.length;
  }
}

/* ------------------------------------------------------------------ step */

function snap(s: EditorState): EditorSnapshot {
  return { text: s.text, anchor: s.anchor, focus: s.focus };
}

function withSelection(s: EditorState, anchor: number, focus: number): EditorState {
  return { ...s, anchor, focus, burst: false };
}

function selectionEvent(s: EditorSnapshot): InputEvent {
  return { type: 'selection-changed', anchor: s.anchor, focus: s.focus, selected: selectedText(s) };
}

/** Replace the current selection (or insert at the caret) with `insert`, recording an undo entry. */
function replaceSelection(s: EditorState, insert: string, merge: boolean): EditorState {
  const [a, b] = selectionRange(s);
  const text = s.text.slice(0, a) + insert + s.text.slice(b);
  const caret = a + insert.length;
  const undo = merge && s.burst ? s.undo : [...s.undo, snap(s)];
  return { ...s, text, anchor: caret, focus: caret, undo, redo: [], burst: merge };
}

export function stepEditor(state: EditorState, action: EditorAction, profile: DesktopProfileId): StepResult<EditorState, InputEvent> {
  const model = wordModelFor(profile);
  switch (action.type) {
    case 'move': {
      // With a selection, a plain char move collapses to the selection edge (common behaviour).
      let from = state.focus;
      if (action.unit === 'char' && hasSelection(state)) {
        const [a, b] = selectionRange(state);
        from = action.dir === 'left' ? a + 1 : b - 1;
      }
      const to = target(state.text, from, action.unit, action.dir, model);
      const next = withSelection(state, to, to);
      const events: InputEvent[] = [{ type: 'caret-moved', from: state.focus, to, unit: action.unit }];
      if (hasSelection(state)) events.push(selectionEvent(next));
      return { state: next, events };
    }
    case 'extend': {
      const to = target(state.text, state.focus, action.unit, action.dir, model);
      const next = withSelection(state, state.anchor, to);
      return {
        state: next,
        events: [{ type: 'caret-moved', from: state.focus, to, unit: action.unit }, selectionEvent(next)],
      };
    }
    case 'type': {
      if (action.text.length === 0) return { state, events: [] };
      const next = replaceSelection(state, action.text, true);
      return { state: next, events: [{ type: 'text-changed', text: next.text }, selectionEvent(next)] };
    }
    case 'backspace': {
      if (!hasSelection(state) && state.focus === 0) return { state, events: [] };
      const base = hasSelection(state) ? state : { ...state, anchor: state.focus - 1 };
      const next = replaceSelection(base, '', false);
      return { state: next, events: [{ type: 'text-changed', text: next.text }, selectionEvent(next)] };
    }
    case 'delete': {
      if (!hasSelection(state) && state.focus === state.text.length) return { state, events: [] };
      const base = hasSelection(state) ? state : { ...state, anchor: state.focus + 1 };
      const next = replaceSelection(base, '', false);
      return { state: next, events: [{ type: 'text-changed', text: next.text }, selectionEvent(next)] };
    }
    case 'undo': {
      const prev = state.undo[state.undo.length - 1];
      if (prev === undefined) return { state, events: [] };
      const next: EditorState = {
        ...state,
        ...prev,
        undo: state.undo.slice(0, -1),
        redo: [...state.redo, snap(state)],
        burst: false,
      };
      return { state: next, events: [{ type: 'undo', restored: prev.text }, { type: 'text-changed', text: prev.text }, selectionEvent(next)] };
    }
    case 'redo': {
      const nextSnap = state.redo[state.redo.length - 1];
      if (nextSnap === undefined) return { state, events: [] };
      const next: EditorState = {
        ...state,
        ...nextSnap,
        redo: state.redo.slice(0, -1),
        undo: [...state.undo, snap(state)],
        burst: false,
      };
      return { state: next, events: [{ type: 'redo', restored: nextSnap.text }, { type: 'text-changed', text: nextSnap.text }, selectionEvent(next)] };
    }
    case 'copy': {
      if (!hasSelection(state)) return { state, events: [] };
      return { state: { ...state, clipboard: selectedText(state), burst: false }, events: [{ type: 'clipboard', op: 'copy' }] };
    }
    case 'cut': {
      if (!hasSelection(state)) return { state, events: [] };
      const clip = selectedText(state);
      const next = { ...replaceSelection(state, '', false), clipboard: clip };
      return { state: next, events: [{ type: 'clipboard', op: 'cut' }, { type: 'text-changed', text: next.text }, selectionEvent(next)] };
    }
    case 'paste': {
      if (state.clipboard.length === 0) return { state, events: [] };
      const next = replaceSelection(state, state.clipboard, false);
      return { state: next, events: [{ type: 'clipboard', op: 'paste' }, { type: 'text-changed', text: next.text }, selectionEvent(next)] };
    }
    case 'selectAll': {
      const next = withSelection(state, 0, state.text.length);
      return { state: next, events: [selectionEvent(next)] };
    }
  }
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}
