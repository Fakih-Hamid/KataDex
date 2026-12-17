import { describe, expect, it } from 'vitest';
import { GEOMETRIES, LAYOUTS, codeForChar, composeDeadKey, keyAt, labelFor, modifierKeyLabel } from './layouts.ts';

describe('layouts', () => {
  it('AZERTY: | is AltGr+6, \\ is AltGr+8, ~ is AltGr+2 (dead), / is Shift+:, : is unshifted', () => {
    expect(codeForChar('|', 'fr-azerty')).toEqual({ code: 'Digit6', modifiers: ['altgr'], deadKey: false });
    expect(codeForChar('\\', 'fr-azerty')).toEqual({ code: 'Digit8', modifiers: ['altgr'], deadKey: false });
    expect(codeForChar('~', 'fr-azerty')).toEqual({ code: 'Digit2', modifiers: ['altgr'], deadKey: true });
    expect(codeForChar('/', 'fr-azerty')).toEqual({ code: 'Period', modifiers: ['shift'], deadKey: false });
    expect(codeForChar(':', 'fr-azerty')).toEqual({ code: 'Period', modifiers: [], deadKey: false });
    expect(codeForChar('.', 'fr-azerty')).toEqual({ code: 'Comma', modifiers: ['shift'], deadKey: false });
    expect(codeForChar('a', 'fr-azerty')?.code).toBe('KeyQ');
  });

  it('US QWERTY, QWERTZ and JIS positions for path symbols', () => {
    expect(codeForChar('|', 'us-qwerty')).toEqual({ code: 'Backslash', modifiers: ['shift'], deadKey: false });
    expect(codeForChar('~', 'us-qwerty')).toEqual({ code: 'Backquote', modifiers: ['shift'], deadKey: false });
    expect(codeForChar('|', 'de-qwertz')).toEqual({ code: 'IntlBackslash', modifiers: ['altgr'], deadKey: false });
    expect(codeForChar('\\', 'de-qwertz')?.code).toBe('Minus');
    expect(codeForChar('z', 'de-qwertz')?.code).toBe('KeyY');
    expect(codeForChar('|', 'jis')).toEqual({ code: 'IntlYen', modifiers: ['shift'], deadKey: false });
    expect(codeForChar('\\', 'jis')?.code).toBe('IntlRo');
    expect(codeForChar(':', 'jis')).toEqual({ code: 'Quote', modifiers: [], deadKey: false });
    expect(codeForChar('¶', 'us-qwerty')).toBeUndefined();
  });

  it('labelFor returns the glyph for the requested level and strips the dead-key marker', () => {
    expect(labelFor('Digit6', 'fr-azerty')).toBe('-');
    expect(labelFor('Digit6', 'fr-azerty', true)).toBe('6');
    expect(labelFor('Digit6', 'fr-azerty', false, true)).toBe('|');
    expect(labelFor('BracketLeft', 'fr-azerty')).toBe('^');
    expect(labelFor('KeyQ', 'us-qwerty', true)).toBe('Q');
    expect(labelFor('ControlLeft', 'us-qwerty')).toBe('Ctrl');
  });

  it('platform modifier labels', () => {
    expect(modifierKeyLabel('MetaLeft', 'macos')).toBe('Command');
    expect(modifierKeyLabel('AltLeft', 'macos')).toBe('Option');
    expect(modifierKeyLabel('AltRight', 'windows11')).toBe('AltGr');
    expect(modifierKeyLabel('MetaLeft', 'windows11')).toBe('Win');
    expect(modifierKeyLabel('MetaLeft', 'gnome')).toBe('Super');
    expect(modifierKeyLabel('Backspace', 'macos')).toBe('Delete');
  });

  it('geometries have unique codes, every layout key has a geometry key, ISO/JIS carry their extra keys', () => {
    for (const g of Object.values(GEOMETRIES)) {
      const codes = g.rows.flat().map((k) => k.code);
      expect(new Set(codes).size).toBe(codes.length);
      expect(g.rows.flat().every((k) => k.w > 0 && k.x >= 0 && k.y >= 0)).toBe(true);
    }
    for (const l of Object.values(LAYOUTS)) {
      for (const code of Object.keys(l.keys)) expect(keyAt(l.geometry, code), `${l.id} ${code}`).toBeDefined();
    }
    expect(keyAt('iso', 'IntlBackslash')).toBeDefined();
    expect(keyAt('ansi', 'IntlBackslash')).toBeUndefined();
    expect(keyAt('jis', 'IntlYen')).toBeDefined();
    expect(keyAt('iso', 'Enter')?.h).toBe(2);
  });

  it('dead key composition covers the documented minimal example', () => {
    expect(composeDeadKey('^', 'e')).toBe('ê');
    expect(composeDeadKey('~', ' ')).toBe('~');
    expect(composeDeadKey('~', 'n')).toBe('ñ');
    expect(composeDeadKey('^', 'x')).toBe('^x');
  });
});
