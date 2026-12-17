/**
 * Chord normalisation, modifier tracking (held order, latching, stuck-modifier recovery)
 * and `applyChord`, which resolves a chord through the bindings table and steps the editor.
 *
 * Physical vs logical: positional keys (arrows, Home/End, Backspace/Delete, Enter, Tab, Escape)
 * are identified by `code`; character keys by the logical `key` (the character the layout
 * produces), because OS shortcuts follow the printed letter (Ctrl+Z on AZERTY is the key labelled Z,
 * physical code KeyW). When a modifier turns `key` into a symbol (macOS Option+letter yields
 * '∂' etc.), the letter is recovered from `code` (KeyA–KeyZ, Digit0–Digit9).
 */
import type { DesktopProfileId, StepResult } from '../../shared/types.ts';
import type { AppContext, Chord, KeyLike, Modifier, ModifierCode } from '../types.ts';
import { actionId, resolveChord, type KeyBinding } from './bindings.ts';
import { stepEditor, type EditorState, type InputEvent } from './editor.ts';

const POSITIONAL: Readonly<Record<string, string>> = {
  F1: 'F1', F2: 'F2', F3: 'F3', F4: 'F4', F5: 'F5', F6: 'F6', F7: 'F7', F8: 'F8', F9: 'F9', F10: 'F10', F11: 'F11', F12: 'F12',
  PrintScreen: 'PrintScreen', Insert: 'Insert', ContextMenu: 'ContextMenu',
  ArrowLeft: 'ArrowLeft',
  ArrowRight: 'ArrowRight',
  ArrowUp: 'ArrowUp',
  ArrowDown: 'ArrowDown',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Enter: 'Enter',
  NumpadEnter: 'Enter',
  Tab: 'Tab',
  Escape: 'Escape',
  Space: ' ',
};

/** US base characters of punctuation keys: Shift + Command + ] arrives as '}' and is matched as ']'. */
const SHIFTED_PUNCT: Readonly<Record<string, string>> = {
  Equal: '=', Minus: '-', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Comma: ',', Period: '.', Slash: '/', Quote: "'", Backslash: '\\',
};

export const MODIFIER_CODES: readonly ModifierCode[] = [
  'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight',
];

export function isModifierCode(code: string): code is ModifierCode {
  return (MODIFIER_CODES as readonly string[]).includes(code);
}

export function modifierOfCode(code: ModifierCode): Modifier {
  if (code.startsWith('Control')) return 'ctrl';
  if (code.startsWith('Alt')) return 'alt';
  if (code.startsWith('Shift')) return 'shift';
  return 'meta';
}

function modifiersOf(e: KeyLike): Modifier[] {
  const m: Modifier[] = [];
  if (e.ctrlKey) m.push('ctrl');
  if (e.altKey) m.push('alt');
  if (e.shiftKey) m.push('shift');
  if (e.metaKey) m.push('meta');
  return m;
}

/**
 * Normalise a KeyboardEvent-like object. Returns `null` for a lone modifier press
 * (the UI reports those through `pressModifier`, not as chords).
 */
export function normaliseChord(e: KeyLike): Chord | null {
  if (isModifierCode(e.code) || ['Control', 'Alt', 'Shift', 'Meta', 'AltGraph', 'OS'].includes(e.key)) return null;
  const modifiers = modifiersOf(e);
  const positional = POSITIONAL[e.code];
  if (positional !== undefined) return { key: positional, modifiers, code: e.code };
  // Dead keys and IME composition are never chords.
  if (e.key === 'Dead' || e.key === 'Process' || e.key === 'Unidentified') return { key: e.key, modifiers, code: e.code };
  let key = e.key;
  const nonShift = modifiers.some((m) => m !== 'shift');
  if (nonShift) {
    if (/^[A-Za-z]$/.test(key)) key = key.toLowerCase();
    else {
      const letter = /^Key([A-Z])$/.exec(e.code);
      const digit = /^Digit([0-9])$/.exec(e.code);
      if (letter?.[1] !== undefined) key = letter[1].toLowerCase();
      else if (digit?.[1] !== undefined) key = digit[1];
      else if (e.code === 'Backquote') key = '`';
      else if (modifiers.includes('shift') && SHIFTED_PUNCT[e.code] !== undefined) key = SHIFTED_PUNCT[e.code] ?? key;
    }
  }
  return { key, modifiers, code: e.code };
}

/** True when the chord is a plain printable character (typed text, not a command). */
export function isPrintable(c: Chord): boolean {
  if (c.modifiers.some((m) => m !== 'shift')) return false;
  if (c.key === 'Dead' || c.key === 'Process' || c.key === 'Unidentified') return false;
  return [...c.key].length === 1;
}

/* ------------------------------------------------------------------ modifier tracker */

/**
 * Modifier state for the on-screen keyboard. `held` keeps press order (for display: the brief asks
 * to show held-key order for chords); `latched` are modifiers armed by clicking/tapping an
 * on-screen modifier, consumed by the next on-screen key press.
 */
export interface ModifierState {
  readonly held: readonly ModifierCode[];
  readonly latched: readonly Modifier[];
}

export const EMPTY_MODIFIERS: ModifierState = { held: [], latched: [] };

export function pressModifier(s: ModifierState, code: ModifierCode): StepResult<ModifierState, InputEvent> {
  if (s.held.includes(code)) return { state: s, events: [] }; // auto-repeat of a held modifier
  return { state: { ...s, held: [...s.held, code] }, events: [{ type: 'modifier', code, down: true }] };
}

export function releaseModifier(s: ModifierState, code: ModifierCode): StepResult<ModifierState, InputEvent> {
  if (!s.held.includes(code)) return { state: s, events: [] };
  return { state: { ...s, held: s.held.filter((c) => c !== code) }, events: [{ type: 'modifier', code, down: false }] };
}

/** Toggle a latched modifier (on-screen keyboard tap). */
export function toggleLatch(s: ModifierState, modifier: Modifier): ModifierState {
  return { ...s, latched: s.latched.includes(modifier) ? s.latched.filter((m) => m !== modifier) : [...s.latched, modifier] };
}

/** Blur / stuck-modifier recovery: release everything, emitting an up event per held key. */
export function releaseAll(s: ModifierState): StepResult<ModifierState, InputEvent> {
  const events: InputEvent[] = s.held.map((code) => ({ type: 'modifier', code, down: false }));
  return { state: EMPTY_MODIFIERS, events };
}

/** Modifiers currently active (held or latched), deduplicated, in display order for the profile. */
export function activeModifiers(s: ModifierState, profile: DesktopProfileId): readonly Modifier[] {
  const set = new Set<Modifier>([...s.held.map(modifierOfCode), ...s.latched]);
  return displayOrder(profile).filter((m) => set.has(m));
}

/** Apple writes Control-Option-Shift-Command; Windows/Linux write Ctrl+Alt+Shift+Win/Super: the same order. */
export function displayOrder(_profile: DesktopProfileId): readonly Modifier[] {
  return ['fn', 'ctrl', 'alt', 'shift', 'meta'];
}

/** Build a chord from an on-screen key press, consuming latched modifiers. */
export function chordFromOnScreen(s: ModifierState, key: string, profile: DesktopProfileId, code?: string): { chord: Chord; modifiers: ModifierState } {
  const modifiers = activeModifiers(s, profile);
  const chord: Chord = code !== undefined ? { key, modifiers, code } : { key, modifiers };
  return { chord, modifiers: { ...s, latched: [] } };
}

export function modifierLabel(m: Modifier, profile: DesktopProfileId): string {
  if (profile === 'macos') {
    return { ctrl: 'Control', alt: 'Option', shift: 'Shift', meta: 'Command', fn: 'Fn' }[m];
  }
  if (profile === 'windows11') {
    return { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: 'Win', fn: 'Fn' }[m];
  }
  return { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: profile === 'kde' ? 'Meta' : 'Super', fn: 'Fn' }[m];
}

const KEY_GLYPH: Readonly<Record<string, string>> = {
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', ' ': 'Space', PageUp: 'Page Up', PageDown: 'Page Down',
  PrintScreen: 'Print', Escape: 'Esc', Backquote: '`', '=': '=', Meta: '', Alt: '',
};

/** Human name of a lone modifier tap (chord key 'Meta' / 'Alt' with no modifiers). */
function loneModifierName(key: string, profile: DesktopProfileId): string | undefined {
  if (key === 'Meta') return modifierLabel('meta', profile);
  if (key === 'Alt') return modifierLabel('alt', profile);
  return undefined;
}

/** Human form: 'Option + Shift + ←' / 'Ctrl + Shift + ←'. */
export function formatChord(c: Chord, profile: DesktopProfileId): string {
  const lone = loneModifierName(c.key, profile);
  if (lone !== undefined && c.modifiers.length === 0) return lone;
  if (profile === 'macos' && c.key === 'Backspace') return [...displayOrder(profile).filter((m) => c.modifiers.includes(m)).map((m) => modifierLabel(m, profile)), 'Delete'].join(' + ');
  const mods = displayOrder(profile).filter((m) => c.modifiers.includes(m)).map((m) => modifierLabel(m, profile));
  const key = KEY_GLYPH[c.key] ?? (c.key.length === 1 ? c.key.toUpperCase() : c.key);
  return [...mods, key].join(' + ');
}

/* ------------------------------------------------------------------ applyChord */

export interface ApplyChordOptions {
  readonly app?: AppContext;
}

/**
 * Resolve a chord through the bindings table and step the editor.
 *  - bound editor action → `chord` event (with bindingId) followed by the editor's events;
 *  - bound non-editor action ('find', terminal actions) → `chord` event only, state unchanged;
 *  - plain printable character → `type`;
 *  - anything else → `unbound`, state unchanged.
 */
export function applyChord(state: EditorState, chord: Chord, profile: DesktopProfileId, options: ApplyChordOptions = {}): StepResult<EditorState, InputEvent> {
  const binding: KeyBinding | undefined = resolveChord(chord, profile, options.app ?? 'text-field');
  if (binding !== undefined) {
    const head: InputEvent = { type: 'chord', chord, bindingId: binding.id, action: actionId(binding.action) };
    const a = binding.action;
    if (a.type === 'find' || a.type === 'terminal-interrupt' || a.type === 'terminal-copy' || a.type === 'terminal-paste') {
      return { state, events: [head] };
    }
    const r = stepEditor(state, a, profile);
    return { state: r.state, events: [head, ...r.events] };
  }
  if (isPrintable(chord)) {
    const r = stepEditor(state, { type: 'type', text: chord.key }, profile);
    return { state: r.state, events: [{ type: 'chord', chord, action: 'type' }, ...r.events] };
  }
  return { state, events: [{ type: 'unbound', chord }] };
}

/** Convenience for the UI: normalise then apply; lone modifiers yield no events. */
export function applyKeyLike(state: EditorState, e: KeyLike, profile: DesktopProfileId, options?: ApplyChordOptions): StepResult<EditorState, InputEvent> {
  const c = normaliseChord(e);
  if (c === null) return { state, events: [] };
  return applyChord(state, c, profile, options);
}
