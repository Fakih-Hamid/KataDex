import { describe, expect, it } from 'vitest';
import type { KeyLike } from '../types.ts';
import { bindingFor, chordKey, resolveChord } from './bindings.ts';
import {
  EMPTY_MODIFIERS,
  activeModifiers,
  applyChord,
  applyKeyLike,
  chordFromOnScreen,
  formatChord,
  normaliseChord,
  pressModifier,
  releaseAll,
  releaseModifier,
  toggleLatch,
} from './chord.ts';
import { createEditor, selectedText, type EditorState, type InputEvent } from './editor.ts';

const ev = (p: Partial<KeyLike> & { key: string; code: string }): KeyLike => ({ ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...p });

describe('normaliseChord', () => {
  it('uses physical code for positional keys and logical key for letters', () => {
    expect(normaliseChord(ev({ key: 'ArrowLeft', code: 'ArrowLeft', altKey: true, shiftKey: true }))).toEqual({ key: 'ArrowLeft', modifiers: ['alt', 'shift'], code: 'ArrowLeft' });
    // AZERTY: Ctrl+Z is the key labelled Z (physical KeyW): the logical key wins.
    expect(normaliseChord(ev({ key: 'z', code: 'KeyW', ctrlKey: true }))?.key).toBe('z');
    // macOS Option+Z produces 'Ω': recover the letter from the code.
    expect(normaliseChord(ev({ key: 'Ω', code: 'KeyZ', altKey: true }))?.key).toBe('z');
    expect(normaliseChord(ev({ key: 'Z', code: 'KeyZ', metaKey: true, shiftKey: true }))?.key).toBe('z');
  });
  it('returns null for lone modifiers and keeps printable characters as-is', () => {
    expect(normaliseChord(ev({ key: 'Shift', code: 'ShiftLeft', shiftKey: true }))).toBeNull();
    expect(normaliseChord(ev({ key: 'é', code: 'Digit2' }))?.key).toBe('é');
    expect(normaliseChord(ev({ key: '|', code: 'Digit6', ctrlKey: true, altKey: true }))?.key).toBe('6');
  });
});

describe('applyChord', () => {
  const TEXT = 'The report is ready.';
  function play(profile: 'macos' | 'windows11' | 'gnome' | 'kde', chords: Parameters<typeof applyChord>[1][]): { state: EditorState; trace: InputEvent[] } {
    let state = createEditor(TEXT, 10);
    const trace: InputEvent[] = [];
    for (const c of chords) {
      const r = applyChord(state, c, profile);
      state = r.state;
      trace.push(...r.events);
    }
    return { state, trace };
  }

  it('K03 worked sequence on macOS: Option+Shift+←, type "file", Cmd+Z', () => {
    const { state, trace } = play('macos', [
      { key: 'ArrowLeft', modifiers: ['alt', 'shift'] },
      { key: 'f', modifiers: [] }, { key: 'i', modifiers: [] }, { key: 'l', modifiers: [] }, { key: 'e', modifiers: [] },
      { key: 'z', modifiers: ['meta'] },
    ]);
    expect(trace[0]).toMatchObject({ type: 'chord', bindingId: 'macos.extend.word.left', action: 'extend.word.left' });
    expect(trace).toContainEqual({ type: 'selection-changed', anchor: 10, focus: 4, selected: 'report' });
    expect(trace).toContainEqual({ type: 'text-changed', text: 'The file is ready.' });
    expect(trace.at(-3)).toEqual({ type: 'undo', restored: TEXT });
    expect(state.text).toBe(TEXT);
  });

  it('K03 worked sequence on Windows: Ctrl+Shift+←, type, Ctrl+Z, then Ctrl+Y redoes', () => {
    const { state, trace } = play('windows11', [
      { key: 'ArrowLeft', modifiers: ['ctrl', 'shift'] },
      { key: 'f', modifiers: [] }, { key: 'i', modifiers: [] }, { key: 'l', modifiers: [] }, { key: 'e', modifiers: [] },
      { key: 'z', modifiers: ['ctrl'] },
      { key: 'y', modifiers: ['ctrl'] },
    ]);
    expect(trace).toContainEqual({ type: 'selection-changed', anchor: 10, focus: 4, selected: 'report' });
    expect(state.text).toBe('The file is ready.');
  });

  it('an unbound chord leaves the state unchanged and emits `unbound`', () => {
    const s = createEditor(TEXT, 10);
    const r = applyChord(s, { key: 'q', modifiers: ['ctrl', 'alt', 'meta'] }, 'macos');
    expect(r.state).toBe(s);
    expect(r.events).toEqual([{ type: 'unbound', chord: { key: 'q', modifiers: ['ctrl', 'alt', 'meta'] } }]);
    // Windows Ctrl+Shift+← is not a macOS chord
    expect(applyChord(s, { key: 'ArrowLeft', modifiers: ['ctrl', 'shift'] }, 'macos').events[0]?.type).toBe('unbound');
  });

  it('find is an action id with no state change; terminal bindings resolve only in the terminal app', () => {
    const s = createEditor(TEXT, 10);
    const r = applyChord(s, { key: 'f', modifiers: ['meta'] }, 'macos');
    expect(r.state).toBe(s);
    expect(r.events[0]).toMatchObject({ type: 'chord', action: 'find' });
    expect(resolveChord({ key: 'c', modifiers: ['ctrl'] }, 'macos', 'terminal')?.action.type).toBe('terminal-interrupt');
    expect(resolveChord({ key: 'c', modifiers: ['meta'] }, 'macos', 'terminal')?.action.type).toBe('terminal-copy');
    expect(resolveChord({ key: 'c', modifiers: ['ctrl', 'shift'] }, 'gnome', 'terminal')?.action.type).toBe('terminal-copy');
    expect(resolveChord({ key: 'c', modifiers: ['ctrl'] }, 'windows11', 'text-field')?.action.type).toBe('copy');
  });

  it('shift+letter types an uppercase character; repeated chords keep acting on the new state', () => {
    let s = createEditor('', 0);
    s = applyChord(s, { key: 'A', modifiers: ['shift'] }, 'gnome').state;
    s = applyChord(s, { key: 'b', modifiers: [] }, 'gnome').state;
    expect(s.text).toBe('Ab');
    s = applyChord(s, { key: 'ArrowLeft', modifiers: ['shift'] }, 'gnome').state;
    s = applyChord(s, { key: 'ArrowLeft', modifiers: ['shift'] }, 'gnome').state;
    expect(selectedText(s)).toBe('Ab');
  });

  it('applyKeyLike normalises a real event shape', () => {
    const r = applyKeyLike(createEditor(TEXT, 10), ev({ key: 'ArrowLeft', code: 'ArrowLeft', ctrlKey: true, shiftKey: true }), 'kde');
    expect(selectedText(r.state)).toBe('report');
    expect(applyKeyLike(createEditor(TEXT, 10), ev({ key: 'Shift', code: 'ShiftLeft', shiftKey: true }), 'kde').events).toHaveLength(0);
  });

  it('every default binding is unique per profile and app context', () => {
    const seen = new Set<string>();
    for (const p of ['macos', 'windows11', 'gnome', 'kde'] as const) {
      for (const a of [{ type: 'undo' }, { type: 'redo' }, { type: 'copy' }, { type: 'selectAll' }, { type: 'extend', unit: 'word', dir: 'left' }] as const) {
        const b = bindingFor(a, p);
        expect(b, `${p} ${a.type}`).toBeDefined();
        const k = `${p}:${b?.app}:${chordKey(b!.chord)}`;
        expect(seen.has(k)).toBe(false);
        seen.add(k);
      }
    }
  });
});

describe('modifier tracker', () => {
  it('tracks held order, ignores auto-repeat and releases all on blur', () => {
    let m = pressModifier(EMPTY_MODIFIERS, 'AltLeft').state;
    m = pressModifier(m, 'ShiftLeft').state;
    expect(pressModifier(m, 'ShiftLeft').events).toHaveLength(0);
    expect(m.held).toEqual(['AltLeft', 'ShiftLeft']);
    expect(activeModifiers(m, 'macos')).toEqual(['alt', 'shift']);
    expect(releaseModifier(m, 'MetaLeft').events).toHaveLength(0);
    const r = releaseAll(m);
    expect(r.state).toEqual(EMPTY_MODIFIERS);
    expect(r.events).toEqual([
      { type: 'modifier', code: 'AltLeft', down: false },
      { type: 'modifier', code: 'ShiftLeft', down: false },
    ]);
  });

  it('latched modifiers are consumed by the next on-screen key', () => {
    let m = toggleLatch(EMPTY_MODIFIERS, 'alt');
    m = toggleLatch(m, 'shift');
    const { chord, modifiers } = chordFromOnScreen(m, 'ArrowLeft', 'macos', 'ArrowLeft');
    expect(chord).toEqual({ key: 'ArrowLeft', modifiers: ['alt', 'shift'], code: 'ArrowLeft' });
    expect(modifiers.latched).toEqual([]);
    expect(toggleLatch(toggleLatch(EMPTY_MODIFIERS, 'ctrl'), 'ctrl').latched).toEqual([]);
  });

  it('formats chords with platform labels', () => {
    expect(formatChord({ key: 'ArrowLeft', modifiers: ['alt', 'shift'] }, 'macos')).toBe('Option + Shift + ←');
    expect(formatChord({ key: 'ArrowLeft', modifiers: ['ctrl', 'shift'] }, 'windows11')).toBe('Ctrl + Shift + ←');
    expect(formatChord({ key: 'z', modifiers: ['meta'] }, 'macos')).toBe('Command + Z');
    expect(formatChord({ key: 'Tab', modifiers: ['meta'] }, 'gnome')).toBe('Super + Tab');
  });
});
