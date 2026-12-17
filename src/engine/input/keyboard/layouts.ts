/**
 * Keyboard geometry and logical layouts for the SVG on-screen keyboard (K01).
 *
 * Physical geometry (`ansi`, `iso`, `jis`) is a list of rows of keys with a `code`
 * (KeyboardEvent.code), a width in key units and computed x/y in key units (1 unit = one
 * letter key). Logical layouts (`us-qwerty`, `fr-azerty`, `de-qwertz`, `jis`) map codes to the
 * characters they produce unshifted, shifted and (where applicable) with AltGr.
 *
 * Verification: the US QWERTY mapping and ANSI geometry are standard and reproduced from the
 * W3C UI Events KeyboardEvent code values. The French AZERTY mapping follows the Windows
 * "French" layout (the macOS French layout differs for several symbols: `|` is Option+Shift+L,
 * `\` is Option+Shift+:, `~` is Option+N — not modelled; see `LAYOUT_NOTES`). The German
 * QWERTZ (T1) and JIS mappings are the common Windows layouts. Everything except US QWERTY is
 * marked 'unverified' because no vendor layout page was fetched during authoring.
 *
 * Dead keys: `^` and `¨` on AZERTY, `^` and `´` on QWERTZ, and AltGr+2 (`~`) on AZERTY are dead
 * keys: pressing them produces nothing until the next key. `composeDeadKey` implements the
 * minimal documented example (`^` + e → ê, `~` + space → `~`, `~` + n → ñ); the engine does
 * not compose beyond that table.
 */
import type { KeyboardLayoutId, DesktopProfileId, VerificationStatus } from '../../shared/types.ts';

export type GeometryId = 'ansi' | 'iso' | 'jis';

export interface KeyGeometry {
  readonly code: string;
  /** Width in key units. */
  readonly w: number;
  /** Height in key units (ISO/JIS Enter spans two rows). */
  readonly h: number;
  /** Position in key units from the top-left of the main block. */
  readonly x: number;
  readonly y: number;
  readonly kind: 'char' | 'modifier' | 'nav' | 'space' | 'system';
}

export interface Geometry {
  readonly id: GeometryId;
  readonly rows: readonly (readonly KeyGeometry[])[];
  /** Total width in key units (main block + arrow cluster). */
  readonly width: number;
  readonly height: number;
  readonly verification: VerificationStatus;
}

type RowSpec = readonly (readonly [code: string, w?: number, h?: number])[];

const MODIFIERS = new Set(['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'CapsLock', 'Fn']);
const NAV = new Set(['Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Delete', 'Backspace', 'Enter', 'Tab', 'Escape']);
const SYSTEM = new Set(['ContextMenu', 'NonConvert', 'Convert', 'KanaMode', 'Lang1', 'Lang2']);

function kindOf(code: string): KeyGeometry['kind'] {
  if (code === 'Space') return 'space';
  if (MODIFIERS.has(code)) return 'modifier';
  if (NAV.has(code)) return 'nav';
  if (SYSTEM.has(code)) return 'system';
  return 'char';
}

function buildRows(spec: readonly RowSpec[]): readonly (readonly KeyGeometry[])[] {
  return spec.map((row, y) => {
    let x = 0;
    return row.map(([code, w = 1, h = 1]) => {
      const k: KeyGeometry = { code, w, h, x, y, kind: kindOf(code) };
      x += w;
      return k;
    });
  });
}

const LETTERS_ROW1 = ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP'] as const;
const LETTERS_ROW2 = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL'] as const;
const LETTERS_ROW3 = ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM'] as const;
const DIGITS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0'] as const;
const one = (codes: readonly string[]): RowSpec => codes.map((c) => [c] as const);

/**
 * Navigation cluster shared by all geometries, to the right of the main block (rows 1–5).
 * `Fn` sits where full-size Apple keyboards print fn (above Forward Delete); browsers never report it,
 * so it only acts through the on-screen keyboard.
 */
const ARROWS: readonly KeyGeometry[] = [
  { code: 'Fn', w: 1, h: 1, x: 15.5, y: 1, kind: 'modifier' },
  { code: 'Home', w: 1, h: 1, x: 16.5, y: 1, kind: 'nav' },
  { code: 'PageUp', w: 1, h: 1, x: 17.5, y: 1, kind: 'nav' },
  { code: 'Delete', w: 1, h: 1, x: 15.5, y: 2, kind: 'nav' },
  { code: 'End', w: 1, h: 1, x: 16.5, y: 2, kind: 'nav' },
  { code: 'PageDown', w: 1, h: 1, x: 17.5, y: 2, kind: 'nav' },
  { code: 'ArrowUp', w: 1, h: 1, x: 16.5, y: 4, kind: 'nav' },
  { code: 'ArrowLeft', w: 1, h: 1, x: 15.5, y: 5, kind: 'nav' },
  { code: 'ArrowDown', w: 1, h: 1, x: 16.5, y: 5, kind: 'nav' },
  { code: 'ArrowRight', w: 1, h: 1, x: 17.5, y: 5, kind: 'nav' },
];

/** Function row (row 0): Esc, F1–F12, Print Screen. Used by system shortcuts (F2 rename, F5, F10, Print…). */
const FUNCTION_ROW: readonly KeyGeometry[] = [
  { code: 'Escape', w: 1, h: 1, x: 0, y: 0, kind: 'nav' },
  ...['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'].map(
    (code, i): KeyGeometry => ({ code, w: 1, h: 1, x: 1.25 + i + Math.floor(i / 4) * 0.25, y: 0, kind: 'system' }),
  ),
  { code: 'PrintScreen', w: 1, h: 1, x: 15.5, y: 0, kind: 'system' },
];

const ANSI_SPEC: readonly RowSpec[] = [
  [['Backquote'], ...one(DIGITS), ['Minus'], ['Equal'], ['Backspace', 2]],
  [['Tab', 1.5], ...one(LETTERS_ROW1), ['BracketLeft'], ['BracketRight'], ['Backslash', 1.5]],
  [['CapsLock', 1.75], ...one(LETTERS_ROW2), ['Semicolon'], ['Quote'], ['Enter', 2.25]],
  [['ShiftLeft', 2.25], ...one(LETTERS_ROW3), ['Comma'], ['Period'], ['Slash'], ['ShiftRight', 2.75]],
  [['ControlLeft', 1.25], ['MetaLeft', 1.25], ['AltLeft', 1.25], ['Space', 6.25], ['AltRight', 1.25], ['MetaRight', 1.25], ['ContextMenu', 1.25], ['ControlRight', 1.25]],
];

const ISO_SPEC: readonly RowSpec[] = [
  [['Backquote'], ...one(DIGITS), ['Minus'], ['Equal'], ['Backspace', 2]],
  [['Tab', 1.5], ...one(LETTERS_ROW1), ['BracketLeft'], ['BracketRight'], ['Enter', 1.5, 2]],
  [['CapsLock', 1.75], ...one(LETTERS_ROW2), ['Semicolon'], ['Quote'], ['Backslash']],
  [['ShiftLeft', 1.25], ['IntlBackslash'], ...one(LETTERS_ROW3), ['Comma'], ['Period'], ['Slash'], ['ShiftRight', 2.75]],
  [['ControlLeft', 1.25], ['MetaLeft', 1.25], ['AltLeft', 1.25], ['Space', 6.25], ['AltRight', 1.25], ['MetaRight', 1.25], ['ContextMenu', 1.25], ['ControlRight', 1.25]],
];

const JIS_SPEC: readonly RowSpec[] = [
  [['Backquote'], ...one(DIGITS), ['Minus'], ['Equal'], ['IntlYen'], ['Backspace']],
  [['Tab', 1.5], ...one(LETTERS_ROW1), ['BracketLeft'], ['BracketRight'], ['Enter', 1.5, 2]],
  [['CapsLock', 1.75], ...one(LETTERS_ROW2), ['Semicolon'], ['Quote'], ['Backslash']],
  [['ShiftLeft', 2.25], ...one(LETTERS_ROW3), ['Comma'], ['Period'], ['Slash'], ['IntlRo'], ['ShiftRight', 1.75]],
  [['ControlLeft', 1.25], ['MetaLeft', 1.25], ['AltLeft', 1.25], ['NonConvert'], ['Space', 3.25], ['Convert'], ['KanaMode'], ['AltRight'], ['MetaRight'], ['ControlRight']],
];

function geometry(id: GeometryId, spec: readonly RowSpec[], verification: VerificationStatus): Geometry {
  const main = buildRows(spec).map((row) => row.map((k) => ({ ...k, y: k.y + 1 })));
  const rows = [FUNCTION_ROW, ...main, ARROWS];
  return { id, rows, width: 18.5, height: 6, verification };
}

export const GEOMETRIES: Readonly<Record<GeometryId, Geometry>> = {
  ansi: geometry('ansi', ANSI_SPEC, 'simulated-verified'),
  iso: geometry('iso', ISO_SPEC, 'partial-simulation'),
  jis: geometry('jis', JIS_SPEC, 'unverified'),
};

export function keyAt(geometry: GeometryId, code: string): KeyGeometry | undefined {
  for (const row of GEOMETRIES[geometry].rows) {
    const k = row.find((kk) => kk.code === code);
    if (k !== undefined) return k;
  }
  return undefined;
}

/* ------------------------------------------------------------------ logical layouts */

/** [unshifted, shifted, altgr?]. A string starting with '†' is a dead key (the glyph follows). */
type KeyLabels = readonly [base: string, shift: string, altgr?: string];

export interface LogicalLayout {
  readonly id: KeyboardLayoutId;
  readonly geometry: GeometryId;
  readonly name: string;
  readonly keys: Readonly<Record<string, KeyLabels>>;
  readonly hasAltGr: boolean;
  readonly verification: VerificationStatus;
  readonly note: string;
}

const DEAD = '†';

function letters(map: Readonly<Record<string, string>> = {}): Record<string, KeyLabels> {
  const out: Record<string, KeyLabels> = {};
  for (const code of [...LETTERS_ROW1, ...LETTERS_ROW2, ...LETTERS_ROW3]) {
    const ch = map[code] ?? code.slice(3).toLowerCase();
    out[code] = [ch, ch.toUpperCase()];
  }
  return out;
}

const US_QWERTY: LogicalLayout = {
  id: 'us-qwerty',
  geometry: 'ansi',
  name: 'US QWERTY (ANSI)',
  hasAltGr: false,
  verification: 'simulated-verified',
  note: 'Standard US layout. Every path/pipe symbol is reachable with Shift at most.',
  keys: {
    ...letters(),
    Backquote: ['`', '~'],
    Digit1: ['1', '!'], Digit2: ['2', '@'], Digit3: ['3', '#'], Digit4: ['4', '$'], Digit5: ['5', '%'],
    Digit6: ['6', '^'], Digit7: ['7', '&'], Digit8: ['8', '*'], Digit9: ['9', '('], Digit0: ['0', ')'],
    Minus: ['-', '_'], Equal: ['=', '+'],
    BracketLeft: ['[', '{'], BracketRight: [']', '}'], Backslash: ['\\', '|'],
    Semicolon: [';', ':'], Quote: ["'", '"'],
    Comma: [',', '<'], Period: ['.', '>'], Slash: ['/', '?'],
    Space: [' ', ' '],
  },
};

const FR_AZERTY: LogicalLayout = {
  id: 'fr-azerty',
  geometry: 'iso',
  name: 'French AZERTY (ISO, Windows layout)',
  hasAltGr: true,
  verification: 'unverified',
  note: 'Windows French layout. Digits need Shift. | is AltGr+6, \\ is AltGr+8, ~ is AltGr+2 (dead key: press Space after it). ^ and ¨ are dead keys. The macOS French layout differs (| = Option+Shift+L, \\ = Option+Shift+:, ~ = Option+N).',
  keys: {
    ...letters({ KeyQ: 'a', KeyW: 'z', KeyA: 'q', KeyZ: 'w', KeyM: ',' }),
    KeyM: [',', '?'],
    Backquote: ['²', '²'],
    Digit1: ['&', '1'], Digit2: ['é', '2', `${DEAD}~`], Digit3: ['"', '3', '#'], Digit4: ["'", '4', '{'], Digit5: ['(', '5', '['],
    Digit6: ['-', '6', '|'], Digit7: ['è', '7', '`'], Digit8: ['_', '8', '\\'], Digit9: ['ç', '9', '^'], Digit0: ['à', '0', '@'],
    Minus: [')', '°', ']'], Equal: ['=', '+', '}'],
    BracketLeft: [`${DEAD}^`, `${DEAD}¨`], BracketRight: ['$', '£', '¤'], Backslash: ['*', 'µ'],
    Semicolon: ['m', 'M'], Quote: ['ù', '%'],
    IntlBackslash: ['<', '>'],
    Comma: [';', '.'], Period: [':', '/'], Slash: ['!', '§'],
    Space: [' ', ' '],
  },
};

const DE_QWERTZ: LogicalLayout = {
  id: 'de-qwertz',
  geometry: 'iso',
  name: 'German QWERTZ (ISO, T1)',
  hasAltGr: true,
  verification: 'unverified',
  note: 'Y and Z are swapped. | is AltGr+<, \\ is AltGr+ß, ~ is AltGr++, / is Shift+7, : is Shift+. . ^ and ´ are dead keys.',
  keys: {
    ...letters({ KeyY: 'z', KeyZ: 'y' }),
    Backquote: [`${DEAD}^`, '°'],
    Digit1: ['1', '!'], Digit2: ['2', '"', '²'], Digit3: ['3', '§', '³'], Digit4: ['4', '$'], Digit5: ['5', '%'],
    Digit6: ['6', '&'], Digit7: ['7', '/', '{'], Digit8: ['8', '(', '['], Digit9: ['9', ')', ']'], Digit0: ['0', '=', '}'],
    Minus: ['ß', '?', '\\'], Equal: [`${DEAD}´`, `${DEAD}\``],
    BracketLeft: ['ü', 'Ü'], BracketRight: ['+', '*', '~'], Backslash: ['#', "'"],
    Semicolon: ['ö', 'Ö'], Quote: ['ä', 'Ä'],
    IntlBackslash: ['<', '>', '|'],
    Comma: [',', ';'], Period: ['.', ':'], Slash: ['-', '_'],
    KeyQ: ['q', 'Q', '@'], KeyE: ['e', 'E', '€'], KeyM: ['m', 'M', 'µ'],
    Space: [' ', ' '],
  },
};

const JIS: LogicalLayout = {
  id: 'jis',
  geometry: 'jis',
  name: 'Japanese JIS',
  hasAltGr: false,
  verification: 'unverified',
  note: 'Symbols sit on different keys than US: | is Shift+¥ (IntlYen), \\ is the ろ key (IntlRo) next to right Shift, ~ is Shift+^ (Equal), : is the key right of ; (unshifted). ¥ and \\ share code point 0x5C in Shift_JIS — a classic path confusion.',
  keys: {
    ...letters(),
    Backquote: ['半角/全角', '半角/全角'],
    Digit1: ['1', '!'], Digit2: ['2', '"'], Digit3: ['3', '#'], Digit4: ['4', '$'], Digit5: ['5', '%'],
    Digit6: ['6', '&'], Digit7: ['7', "'"], Digit8: ['8', '('], Digit9: ['9', ')'], Digit0: ['0', '0'],
    Minus: ['-', '='], Equal: ['^', '~'], IntlYen: ['¥', '|'],
    BracketLeft: ['@', '`'], BracketRight: ['[', '{'], Backslash: [']', '}'],
    Semicolon: [';', '+'], Quote: [':', '*'],
    Comma: [',', '<'], Period: ['.', '>'], Slash: ['/', '?'], IntlRo: ['\\', '_'],
    Space: [' ', ' '],
  },
};

export const LAYOUTS: Readonly<Record<KeyboardLayoutId, LogicalLayout>> = {
  'us-qwerty': US_QWERTY,
  'fr-azerty': FR_AZERTY,
  'de-qwertz': DE_QWERTZ,
  jis: JIS,
};

export const LAYOUT_NOTES: Readonly<Record<KeyboardLayoutId, string>> = {
  'us-qwerty': US_QWERTY.note,
  'fr-azerty': FR_AZERTY.note,
  'de-qwertz': DE_QWERTZ.note,
  jis: JIS.note,
};

export type LayoutModifier = 'shift' | 'altgr';

export interface KeyStroke {
  readonly code: string;
  readonly modifiers: readonly LayoutModifier[];
  /** True when the key is a dead key: the symbol appears only after the next key (or Space). */
  readonly deadKey: boolean;
}

export function isDeadKey(label: string): boolean {
  return label.startsWith(DEAD);
}

/** Printable label for a key on a layout. Dead keys are returned without the marker. */
export function labelFor(code: string, layout: KeyboardLayoutId, shifted = false, altgr = false): string {
  const l = LAYOUTS[layout].keys[code];
  if (l !== undefined) {
    const raw = altgr && l[2] !== undefined ? l[2] : shifted ? l[1] : l[0];
    return raw.startsWith(DEAD) ? raw.slice(1) : raw;
  }
  // Non-character keys: generic PC labels; the UI passes the profile to `modifierKeyLabel` for platform names.
  return modifierKeyLabel(code, 'windows11');
}

/** Which physical key (and layout modifiers) produces `char` on `layout`. */
export function codeForChar(char: string, layout: KeyboardLayoutId): KeyStroke | undefined {
  const keys = LAYOUTS[layout].keys;
  const match = (label: string | undefined): { hit: boolean; dead: boolean } => {
    if (label === undefined) return { hit: false, dead: false };
    const dead = label.startsWith(DEAD);
    return { hit: (dead ? label.slice(1) : label) === char, dead };
  };
  // Prefer the stroke with the fewest modifiers.
  for (const level of [0, 1, 2] as const) {
    for (const [code, labels] of Object.entries(keys)) {
      const m = match(labels[level]);
      if (m.hit) {
        const modifiers: LayoutModifier[] = level === 1 ? ['shift'] : level === 2 ? ['altgr'] : [];
        return { code, modifiers, deadKey: m.dead };
      }
    }
  }
  return undefined;
}

/** Minimal dead-key composition table (documented example only). */
const COMPOSE: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  '^': { a: 'â', e: 'ê', i: 'î', o: 'ô', u: 'û', ' ': '^' },
  '¨': { a: 'ä', e: 'ë', i: 'ï', o: 'ö', u: 'ü', ' ': '¨' },
  '~': { n: 'ñ', a: 'ã', o: 'õ', ' ': '~' },
  '´': { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', ' ': '´' },
  '`': { a: 'à', e: 'è', i: 'ì', o: 'ò', u: 'ù', ' ': '`' },
};

/** Compose a dead key with the next character; falls back to dead glyph + char (as most systems do). */
export function composeDeadKey(dead: string, next: string): string {
  return COMPOSE[dead]?.[next] ?? dead + next;
}

/* ------------------------------------------------------------------ modifier labels */

/** Platform label printed on a modifier key (Cmd/Option/Control vs Ctrl/Alt/Win/AltGr vs Super). */
export function modifierKeyLabel(code: string, profile: DesktopProfileId): string {
  const mac = profile === 'macos';
  const win = profile === 'windows11';
  switch (code) {
    case 'ControlLeft':
    case 'ControlRight':
      return mac ? 'Control' : 'Ctrl';
    case 'AltLeft':
      return mac ? 'Option' : 'Alt';
    case 'AltRight':
      return mac ? 'Option' : 'AltGr';
    case 'MetaLeft':
    case 'MetaRight':
      return mac ? 'Command' : win ? 'Win' : 'Super';
    case 'ShiftLeft':
    case 'ShiftRight':
      return 'Shift';
    case 'CapsLock':
      return 'Caps Lock';
    case 'Backspace':
      return mac ? 'Delete' : 'Backspace';
    case 'Delete':
      return mac ? 'Fwd Del' : 'Delete';
    case 'Enter':
      return mac ? 'Return' : 'Enter';
    case 'Tab':
      return 'Tab';
    case 'Space':
      return 'Space';
    case 'ContextMenu':
      return 'Menu';
    case 'ArrowLeft':
      return '←';
    case 'ArrowRight':
      return '→';
    case 'ArrowUp':
      return '↑';
    case 'ArrowDown':
      return '↓';
    case 'Home':
      return 'Home';
    case 'End':
      return 'End';
    case 'PageUp':
      return 'PgUp';
    case 'PageDown':
      return 'PgDn';
    case 'Escape':
      return 'Esc';
    case 'PrintScreen':
      return 'PrtSc';
    case 'Fn':
      return 'Fn';
    case 'IntlYen':
      return '¥';
    case 'IntlRo':
      return 'ろ';
    case 'NonConvert':
      return '無変換';
    case 'Convert':
      return '変換';
    case 'KanaMode':
      return 'かな';
    default:
      return code;
  }
}

/** Characters K01 asks learners to find for paths and pipes. */
export const PATH_AND_PIPE_CHARS: readonly string[] = ['|', '~', '\\', '/', '.', ':', '-', '_', '*', '>', '<', '"', "'", '$'];
