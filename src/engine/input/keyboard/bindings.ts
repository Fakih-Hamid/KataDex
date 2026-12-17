/**
 * Chord → editor action table per desktop profile (K02–K04 scope) plus the K07
 * "copy versus interrupt" terminal distinction as data.
 *
 * Verification labels:
 *  - 'simulated-verified': the chord and its outcome are quoted from the vendor page in `sources`
 *    and the simulator reproduces the documented outcome;
 *  - 'partial-simulation': documented, but a detail the simulator models (e.g. punctuation
 *    handling) is not covered by the documentation;
 *  - 'unverified': could not be checked against vendor documentation during authoring
 *    (KDE docs.kde.org pages and GNOME Terminal help pages were unreachable at the listed URLs).
 * Do not invent a universal Linux shortcut: GTK and Qt text widgets differ and apps override them.
 */
import type { DesktopProfileId, SourceRef } from '../../shared/types.ts';
import type { AppContext, BindingMeta, Chord, Modifier } from '../types.ts';
import type { EditorAction, Unit } from './editor.ts';

export type BindingAction =
  | EditorAction
  | { readonly type: 'find' }
  | { readonly type: 'terminal-interrupt' }
  | { readonly type: 'terminal-copy' }
  | { readonly type: 'terminal-paste' };

export interface KeyBinding extends BindingMeta {
  readonly chord: Chord;
  readonly action: BindingAction;
}

/** Stable string id of an action, used in events and grading ('extend.word.left', 'undo'…). */
export function actionId(action: BindingAction): string {
  switch (action.type) {
    case 'move':
    case 'extend':
      return `${action.type}.${action.unit}.${action.dir}`;
    case 'type':
      return 'type';
    default:
      return action.type;
  }
}

/* ------------------------------------------------------------------ sources */

const APPLE_KB: SourceRef = {
  title: 'Mac keyboard shortcuts (Apple Support)',
  url: 'https://support.apple.com/en-us/102650',
  claim: 'Documents the text-editing, undo/redo and clipboard shortcuts quoted in the macOS bindings.',
  profiles: ['macos'],
};
const MS_KB: SourceRef = {
  title: 'Keyboard shortcuts in Windows (Microsoft Support)',
  url: 'https://support.microsoft.com/en-us/accessibility/windows/keyboard-shortcuts-in-windows',
  claim: 'Windows 11 tables: word movement, word selection, Ctrl+Z / Ctrl+Y, clipboard, Ctrl+F, Home/End.',
  profiles: ['windows11'],
};
const GNOME_KB: SourceRef = {
  title: 'Useful keyboard shortcuts (GNOME Help)',
  url: 'https://help.gnome.org/users/gnome-help/stable/shell-keyboard-shortcuts.html',
  claim: 'Common editing shortcuts: Ctrl+A, Ctrl+X, Ctrl+C, Ctrl+V, Ctrl+Z. Word movement is not on this page.',
  profiles: ['gnome'],
};
const KDE_DOCS: SourceRef = {
  title: 'KDE documentation',
  url: 'https://docs.kde.org/',
  claim: 'Entry point for Plasma and Konsole handbooks. The specific pages could not be fetched during authoring.',
  profiles: ['kde'],
};
const GNOME_TERMINAL: SourceRef = {
  title: 'GNOME Terminal help',
  url: 'https://help.gnome.org/users/gnome-terminal/stable/',
  claim: 'Default copy/paste shortcuts Shift+Ctrl+C / Shift+Ctrl+V. Page unreachable during authoring.',
  profiles: ['gnome'],
};

/* ------------------------------------------------------------------ helpers */

function chord(key: string, ...modifiers: Modifier[]): Chord {
  return { key, modifiers };
}

interface Partial {
  readonly id: string;
  readonly chord: Chord;
  readonly action: BindingAction;
  readonly outcome: string;
  readonly rationale?: string;
  readonly status?: BindingMeta['status'];
  readonly verification: BindingMeta['verification'];
  readonly app?: AppContext;
  readonly focusRequired?: string;
  readonly settingsPath?: string;
  readonly alternative?: string;
  readonly confusion?: string;
  readonly sources: readonly SourceRef[];
}

function make(profile: DesktopProfileId, p: Partial): KeyBinding {
  const b: KeyBinding = {
    id: `${profile}.${p.id}`,
    profile,
    chord: p.chord,
    action: p.action,
    outcome: p.outcome,
    focusRequired: p.focusRequired ?? 'A text field or editor with keyboard focus',
    app: p.app ?? 'text-field',
    status: p.status ?? 'default',
    verification: p.verification,
    sources: p.sources,
    ...(p.rationale !== undefined ? { rationale: p.rationale } : {}),
    ...(p.settingsPath !== undefined ? { settingsPath: p.settingsPath } : {}),
    ...(p.alternative !== undefined ? { alternative: p.alternative } : {}),
    ...(p.confusion !== undefined ? { confusion: p.confusion } : {}),
  };
  return b;
}

const MOVE = (unit: Unit, dir: 'left' | 'right'): BindingAction => ({ type: 'move', unit, dir });
const EXTEND = (unit: Unit, dir: 'left' | 'right'): BindingAction => ({ type: 'extend', unit, dir });

/* ------------------------------------------------------------------ macOS */

const macos: KeyBinding[] = [
  make('macos', { id: 'move.char.left', chord: chord('ArrowLeft'), action: MOVE('char', 'left'), outcome: 'Move the insertion point one character to the left.', verification: 'simulated-verified', sources: [APPLE_KB] }),
  make('macos', { id: 'move.char.right', chord: chord('ArrowRight'), action: MOVE('char', 'right'), outcome: 'Move the insertion point one character to the right.', verification: 'simulated-verified', sources: [APPLE_KB] }),
  make('macos', {
    id: 'move.word.left', chord: chord('ArrowLeft', 'alt'), action: MOVE('word', 'left'),
    outcome: 'Move the insertion point to the beginning of the previous word.',
    rationale: 'Option changes the movement unit from character to word.',
    verification: 'partial-simulation', sources: [APPLE_KB],
    confusion: 'Punctuation is skipped like a space: from after "ready." the caret lands before "ready". Apple does not document punctuation handling; this is the common Cocoa behaviour.',
  }),
  make('macos', {
    id: 'move.word.right', chord: chord('ArrowRight', 'alt'), action: MOVE('word', 'right'),
    outcome: 'Move the insertion point to the end of the next word.',
    rationale: 'On macOS a forward word move stops at the END of the word, not at the start of the next one (unlike Windows).',
    verification: 'partial-simulation', sources: [APPLE_KB],
  }),
  make('macos', { id: 'move.line.left', chord: chord('ArrowLeft', 'meta'), action: MOVE('line', 'left'), outcome: 'Move the insertion point to the beginning of the current line.', verification: 'simulated-verified', sources: [APPLE_KB], alternative: 'Control+A (beginning of line or paragraph)' }),
  make('macos', { id: 'move.line.right', chord: chord('ArrowRight', 'meta'), action: MOVE('line', 'right'), outcome: 'Move the insertion point to the end of the current line.', verification: 'simulated-verified', sources: [APPLE_KB], alternative: 'Control+E (end of line or paragraph)' }),
  make('macos', { id: 'move.line.left.emacs', chord: chord('a', 'ctrl'), action: MOVE('line', 'left'), outcome: 'Move to the beginning of the line or paragraph.', rationale: 'Emacs-style Control bindings inherited by Cocoa text fields.', verification: 'simulated-verified', sources: [APPLE_KB] }),
  make('macos', { id: 'move.line.right.emacs', chord: chord('e', 'ctrl'), action: MOVE('line', 'right'), outcome: 'Move to the end of a line or paragraph.', rationale: 'Emacs-style Control bindings inherited by Cocoa text fields.', verification: 'simulated-verified', sources: [APPLE_KB] }),
  make('macos', { id: 'move.document.left', chord: chord('ArrowUp', 'meta'), action: MOVE('document', 'left'), outcome: 'Move the insertion point to the beginning of the document.', verification: 'simulated-verified', sources: [APPLE_KB] }),
  make('macos', { id: 'move.document.right', chord: chord('ArrowDown', 'meta'), action: MOVE('document', 'right'), outcome: 'Move the insertion point to the end of the document.', verification: 'simulated-verified', sources: [APPLE_KB] }),
  make('macos', { id: 'extend.char.left', chord: chord('ArrowLeft', 'shift'), action: EXTEND('char', 'left'), outcome: 'Extend the selection one character to the left.', verification: 'simulated-verified', sources: [APPLE_KB] }),
  make('macos', { id: 'extend.char.right', chord: chord('ArrowRight', 'shift'), action: EXTEND('char', 'right'), outcome: 'Extend the selection one character to the right.', verification: 'simulated-verified', sources: [APPLE_KB] }),
  make('macos', {
    id: 'extend.word.left', chord: chord('ArrowLeft', 'alt', 'shift'), action: EXTEND('word', 'left'),
    outcome: 'Extend text selection to the beginning of the current word, then to the beginning of the following word if pressed again.',
    rationale: 'Shift extends the selection; Option changes the unit to a word.',
    verification: 'partial-simulation', sources: [APPLE_KB],
    confusion: 'A hyphen is a word break: from the end of "well-known" one press selects only "known".',
  }),
  make('macos', {
    id: 'extend.word.right', chord: chord('ArrowRight', 'alt', 'shift'), action: EXTEND('word', 'right'),
    outcome: 'Extend text selection to the end of the current word, then to the end of the following word if pressed again.',
    verification: 'partial-simulation', sources: [APPLE_KB],
  }),
  make('macos', { id: 'extend.line.left', chord: chord('ArrowLeft', 'meta', 'shift'), action: EXTEND('line', 'left'), outcome: 'Select the text between the insertion point and the beginning of the current line.', verification: 'simulated-verified', sources: [APPLE_KB] }),
  make('macos', { id: 'extend.line.right', chord: chord('ArrowRight', 'meta', 'shift'), action: EXTEND('line', 'right'), outcome: 'Select the text between the insertion point and the end of the current line.', verification: 'simulated-verified', sources: [APPLE_KB] }),
  make('macos', { id: 'extend.document.left', chord: chord('ArrowUp', 'meta', 'shift'), action: EXTEND('document', 'left'), outcome: 'Select the text between the insertion point and the beginning of the document.', verification: 'simulated-verified', sources: [APPLE_KB] }),
  make('macos', { id: 'extend.document.right', chord: chord('ArrowDown', 'meta', 'shift'), action: EXTEND('document', 'right'), outcome: 'Select the text between the insertion point and the end of the document.', verification: 'simulated-verified', sources: [APPLE_KB] }),
  make('macos', { id: 'undo', chord: chord('z', 'meta'), action: { type: 'undo' }, outcome: 'Undo the previous command.', verification: 'simulated-verified', sources: [APPLE_KB] }),
  make('macos', { id: 'redo', chord: chord('z', 'meta', 'shift'), action: { type: 'redo' }, outcome: 'Redo, reversing the undo command.', verification: 'simulated-verified', sources: [APPLE_KB], confusion: 'Cmd+Y is not Redo on macOS by default.' }),
  make('macos', { id: 'cut', chord: chord('x', 'meta'), action: { type: 'cut' }, outcome: 'Cut the selected item and copy it to the Clipboard.', verification: 'simulated-verified', sources: [APPLE_KB] }),
  make('macos', { id: 'copy', chord: chord('c', 'meta'), action: { type: 'copy' }, outcome: 'Copy the selected item to the Clipboard.', verification: 'simulated-verified', sources: [APPLE_KB] }),
  make('macos', { id: 'paste', chord: chord('v', 'meta'), action: { type: 'paste' }, outcome: 'Paste the contents of the Clipboard into the current document or app.', verification: 'simulated-verified', sources: [APPLE_KB] }),
  make('macos', { id: 'select-all', chord: chord('a', 'meta'), action: { type: 'selectAll' }, outcome: 'Select All items.', verification: 'simulated-verified', sources: [APPLE_KB] }),
  make('macos', { id: 'find', chord: chord('f', 'meta'), action: { type: 'find' }, outcome: 'Find items in a document or open a Find window.', verification: 'simulated-verified', sources: [APPLE_KB], app: 'editor' }),
  make('macos', { id: 'backspace', chord: chord('Backspace'), action: { type: 'backspace' }, outcome: 'Delete the character before the insertion point, or the selection.', verification: 'simulated-verified', sources: [APPLE_KB], confusion: 'Apple labels this key "Delete"; the key labelled "Delete" on Windows keyboards is Forward Delete (Fn+Delete on Mac laptops).' }),
  make('macos', { id: 'delete', chord: chord('Delete'), action: { type: 'delete' }, outcome: 'Forward delete: delete the character after the insertion point, or the selection.', verification: 'partial-simulation', sources: [APPLE_KB], alternative: 'Fn+Delete on keyboards without a Forward Delete key' }),
  // K07 terminal distinction
  make('macos', {
    id: 'terminal.copy', chord: chord('c', 'meta'), action: { type: 'terminal-copy' }, app: 'terminal', focusRequired: 'Terminal window',
    outcome: 'Copy the selected text in Terminal. Command+C copies; it never interrupts the running program.',
    rationale: 'macOS keeps Command for application commands, leaving Control free for terminal control characters.',
    verification: 'partial-simulation', sources: [APPLE_KB],
    confusion: 'Control+C in Terminal sends an interrupt (SIGINT); Command+C copies.',
  }),
  make('macos', {
    id: 'terminal.interrupt', chord: chord('c', 'ctrl'), action: { type: 'terminal-interrupt' }, app: 'terminal', focusRequired: 'Terminal window',
    outcome: 'Send an interrupt (SIGINT) to the foreground program. Does not copy.',
    verification: 'unverified', sources: [APPLE_KB],
    confusion: 'Not a copy shortcut on any terminal profile.',
  }),
];

/* ------------------------------------------------------------------ Windows 11 */

const windows11: KeyBinding[] = [
  make('windows11', { id: 'move.char.left', chord: chord('ArrowLeft'), action: MOVE('char', 'left'), outcome: 'Move the cursor one character to the left.', verification: 'simulated-verified', sources: [MS_KB] }),
  make('windows11', { id: 'move.char.right', chord: chord('ArrowRight'), action: MOVE('char', 'right'), outcome: 'Move the cursor one character to the right.', verification: 'simulated-verified', sources: [MS_KB] }),
  make('windows11', {
    id: 'move.word.left', chord: chord('ArrowLeft', 'ctrl'), action: MOVE('word', 'left'),
    outcome: 'Move the cursor backward to the beginning of the previous word.',
    rationale: 'Ctrl changes the movement unit from character to word.',
    verification: 'partial-simulation', sources: [MS_KB],
    confusion: 'A punctuation run (".", ",") is treated as its own word: from after "ready." one press stops before the period. Microsoft does not document this detail.',
  }),
  make('windows11', {
    id: 'move.word.right', chord: chord('ArrowRight', 'ctrl'), action: MOVE('word', 'right'),
    outcome: 'Move the cursor forward to the beginning of the next word.',
    rationale: 'Forward word movement on Windows lands at the START of the next word, so it passes the trailing space (unlike macOS, which stops at the end of the word).',
    verification: 'partial-simulation', sources: [MS_KB],
  }),
  make('windows11', { id: 'move.line.left', chord: chord('Home'), action: MOVE('line', 'left'), outcome: 'Move the cursor backward to the beginning of the line.', verification: 'simulated-verified', sources: [MS_KB] }),
  make('windows11', { id: 'move.line.right', chord: chord('End'), action: MOVE('line', 'right'), outcome: 'Move the cursor forward to the end of the line.', verification: 'simulated-verified', sources: [MS_KB] }),
  make('windows11', { id: 'move.document.left', chord: chord('Home', 'ctrl'), action: MOVE('document', 'left'), outcome: 'Move the cursor backward to the beginning of the document.', verification: 'simulated-verified', sources: [MS_KB] }),
  make('windows11', { id: 'move.document.right', chord: chord('End', 'ctrl'), action: MOVE('document', 'right'), outcome: 'Move the cursor forward to the end of the document.', verification: 'simulated-verified', sources: [MS_KB] }),
  make('windows11', { id: 'extend.char.left', chord: chord('ArrowLeft', 'shift'), action: EXTEND('char', 'left'), outcome: 'Select characters backward from the current cursor position.', verification: 'simulated-verified', sources: [MS_KB] }),
  make('windows11', { id: 'extend.char.right', chord: chord('ArrowRight', 'shift'), action: EXTEND('char', 'right'), outcome: 'Select characters forward from the current cursor position.', verification: 'simulated-verified', sources: [MS_KB] }),
  make('windows11', {
    id: 'extend.word.left', chord: chord('ArrowLeft', 'ctrl', 'shift'), action: EXTEND('word', 'left'),
    outcome: 'Select words backward from the current cursor position.',
    rationale: 'Shift extends the selection; Ctrl changes the unit to a word.',
    verification: 'partial-simulation', sources: [MS_KB],
    confusion: 'A hyphen is a word break: from the end of "well-known" one press selects only "known". Some editors (Word, VS Code) use their own word rules.',
  }),
  make('windows11', {
    id: 'extend.word.right', chord: chord('ArrowRight', 'ctrl', 'shift'), action: EXTEND('word', 'right'),
    outcome: 'Select words forward from the current cursor position. The selection includes the space after the word.',
    verification: 'partial-simulation', sources: [MS_KB],
  }),
  make('windows11', { id: 'extend.line.left', chord: chord('Home', 'shift'), action: EXTEND('line', 'left'), outcome: 'Select to the beginning of the line.', verification: 'partial-simulation', sources: [MS_KB] }),
  make('windows11', { id: 'extend.line.right', chord: chord('End', 'shift'), action: EXTEND('line', 'right'), outcome: 'Select to the end of the line.', verification: 'partial-simulation', sources: [MS_KB] }),
  make('windows11', { id: 'extend.document.left', chord: chord('Home', 'ctrl', 'shift'), action: EXTEND('document', 'left'), outcome: 'Select to the beginning of the document.', verification: 'partial-simulation', sources: [MS_KB] }),
  make('windows11', { id: 'extend.document.right', chord: chord('End', 'ctrl', 'shift'), action: EXTEND('document', 'right'), outcome: 'Select to the end of the document.', verification: 'partial-simulation', sources: [MS_KB] }),
  make('windows11', { id: 'undo', chord: chord('z', 'ctrl'), action: { type: 'undo' }, outcome: 'Undo the last typing.', verification: 'simulated-verified', sources: [MS_KB] }),
  make('windows11', { id: 'redo', chord: chord('y', 'ctrl'), action: { type: 'redo' }, outcome: 'Redo typing that was undone with Ctrl+Z.', verification: 'simulated-verified', sources: [MS_KB] }),
  make('windows11', { id: 'redo.alt', chord: chord('z', 'ctrl', 'shift'), action: { type: 'redo' }, outcome: 'Redo in many editors (VS Code, browsers). Not a system-wide Windows default.', status: 'optional', verification: 'unverified', sources: [MS_KB], confusion: 'Classic Windows controls use Ctrl+Y for Redo; Ctrl+Shift+Z depends on the app.' }),
  make('windows11', { id: 'cut', chord: chord('x', 'ctrl'), action: { type: 'cut' }, outcome: 'Cut the selected text.', verification: 'simulated-verified', sources: [MS_KB] }),
  make('windows11', { id: 'copy', chord: chord('c', 'ctrl'), action: { type: 'copy' }, outcome: 'Copy the selected text.', verification: 'simulated-verified', sources: [MS_KB] }),
  make('windows11', { id: 'paste', chord: chord('v', 'ctrl'), action: { type: 'paste' }, outcome: 'Paste the last item from the clipboard.', verification: 'simulated-verified', sources: [MS_KB] }),
  make('windows11', { id: 'select-all', chord: chord('a', 'ctrl'), action: { type: 'selectAll' }, outcome: 'Select all text.', verification: 'simulated-verified', sources: [MS_KB] }),
  make('windows11', { id: 'find', chord: chord('f', 'ctrl'), action: { type: 'find' }, outcome: 'Find text.', verification: 'simulated-verified', sources: [MS_KB], app: 'editor' }),
  make('windows11', { id: 'backspace', chord: chord('Backspace'), action: { type: 'backspace' }, outcome: 'Delete the character before the cursor, or the selection.', verification: 'partial-simulation', sources: [MS_KB] }),
  make('windows11', { id: 'delete', chord: chord('Delete'), action: { type: 'delete' }, outcome: 'Delete the character after the cursor, or the selection.', verification: 'partial-simulation', sources: [MS_KB] }),
  make('windows11', {
    id: 'terminal.interrupt', chord: chord('c', 'ctrl'), action: { type: 'terminal-interrupt' }, app: 'terminal', focusRequired: 'Windows Terminal pane',
    outcome: 'Interrupt the running program (Ctrl+C) when no text is selected. Windows Terminal copies instead when text is selected (copyOnSelect / "copy" action bound to Ctrl+C by default).',
    status: 'default', verification: 'unverified', sources: [MS_KB],
    settingsPath: 'Windows Terminal > Settings > Actions',
    confusion: 'The same chord copies or interrupts depending on whether text is selected. Use Ctrl+Shift+C / Ctrl+Shift+V to be explicit.',
  }),
  make('windows11', {
    id: 'terminal.copy', chord: chord('c', 'ctrl', 'shift'), action: { type: 'terminal-copy' }, app: 'terminal', focusRequired: 'Windows Terminal pane',
    outcome: 'Copy the selection in Windows Terminal without risking an interrupt.',
    status: 'default', verification: 'unverified', sources: [MS_KB], settingsPath: 'Windows Terminal > Settings > Actions',
  }),
];

/* ------------------------------------------------------------------ GNOME */

const LINUX_WORD_NOTE =
  'Word movement in text fields is app-dependent on Linux (GTK, Qt and Electron apps differ). Modelled here on the GTK behaviour; unverified.';

const gnome: KeyBinding[] = [
  make('gnome', { id: 'move.char.left', chord: chord('ArrowLeft'), action: MOVE('char', 'left'), outcome: 'Move the cursor one character to the left.', verification: 'partial-simulation', sources: [GNOME_KB] }),
  make('gnome', { id: 'move.char.right', chord: chord('ArrowRight'), action: MOVE('char', 'right'), outcome: 'Move the cursor one character to the right.', verification: 'partial-simulation', sources: [GNOME_KB] }),
  make('gnome', { id: 'move.word.left', chord: chord('ArrowLeft', 'ctrl'), action: MOVE('word', 'left'), outcome: 'Move the cursor to the start of the previous word (GTK text views).', verification: 'unverified', sources: [GNOME_KB], confusion: LINUX_WORD_NOTE }),
  make('gnome', { id: 'move.word.right', chord: chord('ArrowRight', 'ctrl'), action: MOVE('word', 'right'), outcome: 'Move the cursor to the end of the next word (GTK text views stop at word ends).', verification: 'unverified', sources: [GNOME_KB], confusion: LINUX_WORD_NOTE }),
  make('gnome', { id: 'move.line.left', chord: chord('Home'), action: MOVE('line', 'left'), outcome: 'Move the cursor to the beginning of the line.', verification: 'unverified', sources: [GNOME_KB] }),
  make('gnome', { id: 'move.line.right', chord: chord('End'), action: MOVE('line', 'right'), outcome: 'Move the cursor to the end of the line.', verification: 'unverified', sources: [GNOME_KB] }),
  make('gnome', { id: 'move.document.left', chord: chord('Home', 'ctrl'), action: MOVE('document', 'left'), outcome: 'Move the cursor to the beginning of the document.', verification: 'unverified', sources: [GNOME_KB] }),
  make('gnome', { id: 'move.document.right', chord: chord('End', 'ctrl'), action: MOVE('document', 'right'), outcome: 'Move the cursor to the end of the document.', verification: 'unverified', sources: [GNOME_KB] }),
  make('gnome', { id: 'extend.char.left', chord: chord('ArrowLeft', 'shift'), action: EXTEND('char', 'left'), outcome: 'Extend the selection one character to the left.', verification: 'unverified', sources: [GNOME_KB] }),
  make('gnome', { id: 'extend.char.right', chord: chord('ArrowRight', 'shift'), action: EXTEND('char', 'right'), outcome: 'Extend the selection one character to the right.', verification: 'unverified', sources: [GNOME_KB] }),
  make('gnome', { id: 'extend.word.left', chord: chord('ArrowLeft', 'ctrl', 'shift'), action: EXTEND('word', 'left'), outcome: 'Extend the selection to the start of the previous word (GTK text views).', rationale: 'Shift extends the selection; Ctrl changes the unit to a word.', verification: 'unverified', sources: [GNOME_KB], confusion: LINUX_WORD_NOTE }),
  make('gnome', { id: 'extend.word.right', chord: chord('ArrowRight', 'ctrl', 'shift'), action: EXTEND('word', 'right'), outcome: 'Extend the selection to the end of the next word (GTK text views).', verification: 'unverified', sources: [GNOME_KB], confusion: LINUX_WORD_NOTE }),
  make('gnome', { id: 'extend.line.left', chord: chord('Home', 'shift'), action: EXTEND('line', 'left'), outcome: 'Select to the beginning of the line.', verification: 'unverified', sources: [GNOME_KB] }),
  make('gnome', { id: 'extend.line.right', chord: chord('End', 'shift'), action: EXTEND('line', 'right'), outcome: 'Select to the end of the line.', verification: 'unverified', sources: [GNOME_KB] }),
  make('gnome', { id: 'extend.document.left', chord: chord('Home', 'ctrl', 'shift'), action: EXTEND('document', 'left'), outcome: 'Select to the beginning of the document.', verification: 'unverified', sources: [GNOME_KB] }),
  make('gnome', { id: 'extend.document.right', chord: chord('End', 'ctrl', 'shift'), action: EXTEND('document', 'right'), outcome: 'Select to the end of the document.', verification: 'unverified', sources: [GNOME_KB] }),
  make('gnome', { id: 'undo', chord: chord('z', 'ctrl'), action: { type: 'undo' }, outcome: 'Undo the last action.', verification: 'simulated-verified', sources: [GNOME_KB] }),
  make('gnome', { id: 'redo', chord: chord('z', 'ctrl', 'shift'), action: { type: 'redo' }, outcome: 'Redo in GTK text views and most GNOME apps.', verification: 'unverified', sources: [GNOME_KB], confusion: 'Not listed on the GNOME shortcuts page; some apps also accept Ctrl+Y.' }),
  make('gnome', { id: 'cut', chord: chord('x', 'ctrl'), action: { type: 'cut' }, outcome: 'Cut (remove) selected text or items and place it on the clipboard.', verification: 'simulated-verified', sources: [GNOME_KB] }),
  make('gnome', { id: 'copy', chord: chord('c', 'ctrl'), action: { type: 'copy' }, outcome: 'Copy selected text or items to the clipboard.', verification: 'simulated-verified', sources: [GNOME_KB] }),
  make('gnome', { id: 'paste', chord: chord('v', 'ctrl'), action: { type: 'paste' }, outcome: 'Paste the contents of the clipboard.', verification: 'simulated-verified', sources: [GNOME_KB] }),
  make('gnome', { id: 'select-all', chord: chord('a', 'ctrl'), action: { type: 'selectAll' }, outcome: 'Select all text or items in a list.', verification: 'simulated-verified', sources: [GNOME_KB] }),
  make('gnome', { id: 'find', chord: chord('f', 'ctrl'), action: { type: 'find' }, outcome: 'Open the find bar in most GNOME apps.', verification: 'unverified', sources: [GNOME_KB], app: 'editor' }),
  make('gnome', { id: 'backspace', chord: chord('Backspace'), action: { type: 'backspace' }, outcome: 'Delete the character before the cursor, or the selection.', verification: 'partial-simulation', sources: [GNOME_KB] }),
  make('gnome', { id: 'delete', chord: chord('Delete'), action: { type: 'delete' }, outcome: 'Delete the character after the cursor, or the selection.', verification: 'partial-simulation', sources: [GNOME_KB] }),
  make('gnome', {
    id: 'terminal.interrupt', chord: chord('c', 'ctrl'), action: { type: 'terminal-interrupt' }, app: 'terminal', focusRequired: 'GNOME Terminal (or Console) window',
    outcome: 'Interrupt the running program (SIGINT). Does not copy.',
    verification: 'unverified', sources: [GNOME_TERMINAL],
    confusion: 'In a terminal Ctrl+C is the interrupt character, so copy moves to Shift+Ctrl+C.',
  }),
  make('gnome', {
    id: 'terminal.copy', chord: chord('c', 'ctrl', 'shift'), action: { type: 'terminal-copy' }, app: 'terminal', focusRequired: 'GNOME Terminal window',
    outcome: 'Copy the selection in GNOME Terminal (default Shift+Ctrl+C).',
    verification: 'unverified', sources: [GNOME_TERMINAL], settingsPath: 'GNOME Terminal > Preferences > Shortcuts',
  }),
  make('gnome', {
    id: 'terminal.paste', chord: chord('v', 'ctrl', 'shift'), action: { type: 'terminal-paste' }, app: 'terminal', focusRequired: 'GNOME Terminal window',
    outcome: 'Paste into GNOME Terminal (default Shift+Ctrl+V).',
    verification: 'unverified', sources: [GNOME_TERMINAL], settingsPath: 'GNOME Terminal > Preferences > Shortcuts',
  }),
];

/* ------------------------------------------------------------------ KDE */

const KDE_WORD_NOTE =
  'Word movement in text fields is app-dependent on Linux. Modelled here on Qt text widgets (forward lands at the next word start). Unverified: docs.kde.org pages were unreachable during authoring.';

const kde: KeyBinding[] = [
  make('kde', { id: 'move.char.left', chord: chord('ArrowLeft'), action: MOVE('char', 'left'), outcome: 'Move the cursor one character to the left.', verification: 'partial-simulation', sources: [KDE_DOCS] }),
  make('kde', { id: 'move.char.right', chord: chord('ArrowRight'), action: MOVE('char', 'right'), outcome: 'Move the cursor one character to the right.', verification: 'partial-simulation', sources: [KDE_DOCS] }),
  make('kde', { id: 'move.word.left', chord: chord('ArrowLeft', 'ctrl'), action: MOVE('word', 'left'), outcome: 'Move the cursor to the start of the previous word (Qt text widgets).', verification: 'unverified', sources: [KDE_DOCS], confusion: KDE_WORD_NOTE }),
  make('kde', { id: 'move.word.right', chord: chord('ArrowRight', 'ctrl'), action: MOVE('word', 'right'), outcome: 'Move the cursor to the start of the next word (Qt text widgets).', verification: 'unverified', sources: [KDE_DOCS], confusion: KDE_WORD_NOTE }),
  make('kde', { id: 'move.line.left', chord: chord('Home'), action: MOVE('line', 'left'), outcome: 'Move the cursor to the beginning of the line.', verification: 'unverified', sources: [KDE_DOCS] }),
  make('kde', { id: 'move.line.right', chord: chord('End'), action: MOVE('line', 'right'), outcome: 'Move the cursor to the end of the line.', verification: 'unverified', sources: [KDE_DOCS] }),
  make('kde', { id: 'move.document.left', chord: chord('Home', 'ctrl'), action: MOVE('document', 'left'), outcome: 'Move the cursor to the beginning of the document.', verification: 'unverified', sources: [KDE_DOCS] }),
  make('kde', { id: 'move.document.right', chord: chord('End', 'ctrl'), action: MOVE('document', 'right'), outcome: 'Move the cursor to the end of the document.', verification: 'unverified', sources: [KDE_DOCS] }),
  make('kde', { id: 'extend.char.left', chord: chord('ArrowLeft', 'shift'), action: EXTEND('char', 'left'), outcome: 'Extend the selection one character to the left.', verification: 'unverified', sources: [KDE_DOCS] }),
  make('kde', { id: 'extend.char.right', chord: chord('ArrowRight', 'shift'), action: EXTEND('char', 'right'), outcome: 'Extend the selection one character to the right.', verification: 'unverified', sources: [KDE_DOCS] }),
  make('kde', { id: 'extend.word.left', chord: chord('ArrowLeft', 'ctrl', 'shift'), action: EXTEND('word', 'left'), outcome: 'Extend the selection to the start of the previous word (Qt text widgets).', rationale: 'Shift extends the selection; Ctrl changes the unit to a word.', verification: 'unverified', sources: [KDE_DOCS], confusion: KDE_WORD_NOTE }),
  make('kde', { id: 'extend.word.right', chord: chord('ArrowRight', 'ctrl', 'shift'), action: EXTEND('word', 'right'), outcome: 'Extend the selection to the start of the next word, including the trailing space (Qt text widgets).', verification: 'unverified', sources: [KDE_DOCS], confusion: KDE_WORD_NOTE }),
  make('kde', { id: 'extend.line.left', chord: chord('Home', 'shift'), action: EXTEND('line', 'left'), outcome: 'Select to the beginning of the line.', verification: 'unverified', sources: [KDE_DOCS] }),
  make('kde', { id: 'extend.line.right', chord: chord('End', 'shift'), action: EXTEND('line', 'right'), outcome: 'Select to the end of the line.', verification: 'unverified', sources: [KDE_DOCS] }),
  make('kde', { id: 'extend.document.left', chord: chord('Home', 'ctrl', 'shift'), action: EXTEND('document', 'left'), outcome: 'Select to the beginning of the document.', verification: 'unverified', sources: [KDE_DOCS] }),
  make('kde', { id: 'extend.document.right', chord: chord('End', 'ctrl', 'shift'), action: EXTEND('document', 'right'), outcome: 'Select to the end of the document.', verification: 'unverified', sources: [KDE_DOCS] }),
  make('kde', { id: 'undo', chord: chord('z', 'ctrl'), action: { type: 'undo' }, outcome: 'Undo the last action (KDE standard shortcut).', verification: 'unverified', sources: [KDE_DOCS], settingsPath: 'System Settings > Keyboard > Shortcuts > Standard Shortcuts' }),
  make('kde', { id: 'redo', chord: chord('z', 'ctrl', 'shift'), action: { type: 'redo' }, outcome: 'Redo (KDE standard shortcut).', verification: 'unverified', sources: [KDE_DOCS], settingsPath: 'System Settings > Keyboard > Shortcuts > Standard Shortcuts' }),
  make('kde', { id: 'cut', chord: chord('x', 'ctrl'), action: { type: 'cut' }, outcome: 'Cut the selection to the clipboard.', verification: 'unverified', sources: [KDE_DOCS] }),
  make('kde', { id: 'copy', chord: chord('c', 'ctrl'), action: { type: 'copy' }, outcome: 'Copy the selection to the clipboard.', verification: 'unverified', sources: [KDE_DOCS] }),
  make('kde', { id: 'paste', chord: chord('v', 'ctrl'), action: { type: 'paste' }, outcome: 'Paste the clipboard contents.', verification: 'unverified', sources: [KDE_DOCS] }),
  make('kde', { id: 'select-all', chord: chord('a', 'ctrl'), action: { type: 'selectAll' }, outcome: 'Select all.', verification: 'unverified', sources: [KDE_DOCS] }),
  make('kde', { id: 'find', chord: chord('f', 'ctrl'), action: { type: 'find' }, outcome: 'Open the find bar (KDE standard shortcut).', verification: 'unverified', sources: [KDE_DOCS], app: 'editor' }),
  make('kde', { id: 'backspace', chord: chord('Backspace'), action: { type: 'backspace' }, outcome: 'Delete the character before the cursor, or the selection.', verification: 'partial-simulation', sources: [KDE_DOCS] }),
  make('kde', { id: 'delete', chord: chord('Delete'), action: { type: 'delete' }, outcome: 'Delete the character after the cursor, or the selection.', verification: 'partial-simulation', sources: [KDE_DOCS] }),
  make('kde', {
    id: 'terminal.interrupt', chord: chord('c', 'ctrl'), action: { type: 'terminal-interrupt' }, app: 'terminal', focusRequired: 'Konsole window',
    outcome: 'Interrupt the running program (SIGINT). Does not copy.',
    verification: 'unverified', sources: [KDE_DOCS],
    confusion: 'In a terminal Ctrl+C is the interrupt character, so copy moves to Ctrl+Shift+C.',
  }),
  make('kde', {
    id: 'terminal.copy', chord: chord('c', 'ctrl', 'shift'), action: { type: 'terminal-copy' }, app: 'terminal', focusRequired: 'Konsole window',
    outcome: 'Copy the selection in Konsole (default Ctrl+Shift+C).',
    verification: 'unverified', sources: [KDE_DOCS], settingsPath: 'Konsole > Settings > Configure Keyboard Shortcuts',
  }),
  make('kde', {
    id: 'terminal.paste', chord: chord('v', 'ctrl', 'shift'), action: { type: 'terminal-paste' }, app: 'terminal', focusRequired: 'Konsole window',
    outcome: 'Paste into Konsole (default Ctrl+Shift+V).',
    verification: 'unverified', sources: [KDE_DOCS], settingsPath: 'Konsole > Settings > Configure Keyboard Shortcuts',
  }),
];

export const KEY_BINDINGS: readonly KeyBinding[] = [...macos, ...windows11, ...gnome, ...kde];

const MOD_ORDER: readonly Modifier[] = ['fn', 'ctrl', 'alt', 'shift', 'meta'];

/** Canonical string for a chord, order-insensitive on modifiers: 'alt+shift+ArrowLeft'. */
export function chordKey(c: Chord): string {
  const mods = MOD_ORDER.filter((m) => c.modifiers.includes(m));
  return [...mods, c.key].join('+');
}

export function chordsEqual(a: Chord, b: Chord): boolean {
  return chordKey(a) === chordKey(b);
}

/** Apps whose bindings apply when the learner is in a text field / editor exercise. */
const EDIT_APPS: readonly AppContext[] = ['text-field', 'editor'];

/**
 * Resolve a chord for a profile. `app` selects the context: editor exercises resolve
 * 'text-field' and 'editor' bindings; the terminal exercise resolves 'terminal' ones.
 * Bindings with status 'unsupported' never resolve.
 */
export function resolveChord(c: Chord, profile: DesktopProfileId, app: AppContext = 'text-field'): KeyBinding | undefined {
  const key = chordKey(c);
  const apps = app === 'text-field' || app === 'editor' ? EDIT_APPS : [app];
  return KEY_BINDINGS.find((b) => b.profile === profile && b.status !== 'unsupported' && apps.includes(b.app) && chordKey(b.chord) === key);
}

/** Find the default binding that performs `action` on a profile (used to build reference solutions). */
export function bindingFor(action: BindingAction, profile: DesktopProfileId, app: AppContext = 'text-field'): KeyBinding | undefined {
  const id = actionId(action);
  const apps = app === 'text-field' || app === 'editor' ? EDIT_APPS : [app];
  return KEY_BINDINGS.find((b) => b.profile === profile && b.status === 'default' && apps.includes(b.app) && actionId(b.action) === id);
}

export function bindingsFor(profile: DesktopProfileId, app?: AppContext): readonly KeyBinding[] {
  return KEY_BINDINGS.filter((b) => b.profile === profile && (app === undefined || b.app === app));
}
