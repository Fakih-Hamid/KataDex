/**
 * Typed scenarios for the keyboard (K02, K03) and trackpad (G01 overview) tracks.
 * IDs follow `<engine>-<module>-<slug>-<variant>`: `kbd-k03-select-word-a`, `pad-g07-overview-a`.
 * Reference solutions are computed from the bindings/gesture tables, so a scenario stays
 * profile-agnostic while `referenceSolution(scenario, profile)` is exact per profile.
 */
import type { DesktopProfileId, EvidenceMode } from '../shared/types.ts';
import { bindingFor, type KeyBinding } from './keyboard/bindings.ts';
import { createEditor, selectedText, stepEditor, type EditorAction, type EditorState } from './keyboard/editor.ts';
import { createDesktop, type DesktopState, type WindowSpec } from './trackpad/desktop.ts';
import { DEFAULT_OPTIONS, overviewSwipe, type DesktopProfileOptions, type Gesture } from './trackpad/gestures.ts';
import type { WorldScenario } from './world/scenario.ts';
import { WORLD_SCENARIOS } from './world/scenarios/index.ts';

export const ALL_DESKTOP_PROFILES: readonly DesktopProfileId[] = ['macos', 'windows11', 'gnome', 'kde'];
const BOTH: readonly EvidenceMode[] = ['simulated', 'observed'];

/* ------------------------------------------------------------------ keyboard */

export type KeyboardGoal =
  | {
      readonly kind: 'select-replace-undo';
      /** The word to select with the backward word-selection chord. */
      readonly word: string;
      readonly replacement: string;
      /** Text after the replacement, before undo. */
      readonly intermediate: string;
      /** Text after undo (= the initial text). */
      readonly final: string;
    }
  | {
      readonly kind: 'move-to-word';
      readonly word: string;
      /** Caret index at the start of the word. */
      readonly caret: number;
    };

export interface KeyboardScenario {
  readonly kind: 'keyboard';
  readonly id: string;
  readonly module: 'K02' | 'K03';
  readonly skillId: string;
  readonly title: string;
  readonly instruction: string;
  readonly profiles: readonly DesktopProfileId[];
  readonly evidence: readonly EvidenceMode[];
  readonly initial: { readonly text: string; readonly caret: number };
  readonly goal: KeyboardGoal;
  readonly variant: 'base' | 'punctuation' | 'line-start' | 'hyphen' | 'unseen';
  readonly confusion?: string;
}

function k03(id: string, variant: KeyboardScenario['variant'], text: string, word: string, replacement: string, confusion?: string): KeyboardScenario {
  const start = text.indexOf(word);
  if (start < 0) throw new Error(`word not in text: ${word}`);
  const caret = start + word.length;
  const intermediate = text.slice(0, start) + replacement + text.slice(caret);
  const goal: KeyboardGoal = { kind: 'select-replace-undo', word, replacement, intermediate, final: text };
  const base: KeyboardScenario = {
    kind: 'keyboard',
    id,
    module: 'K03',
    skillId: 'keyboard.select.word-back',
    title: `Select "${word}", replace it, undo`,
    instruction: `The caret is at the end of "${word}". Select just that word with the backward word-selection chord, type "${replacement}", then undo.`,
    profiles: ALL_DESKTOP_PROFILES,
    evidence: BOTH,
    initial: { text, caret },
    goal,
    variant,
  };
  return confusion !== undefined ? { ...base, confusion } : base;
}

function k02(id: string, text: string, word: string, variant: KeyboardScenario['variant'] = 'base'): KeyboardScenario {
  const caret = text.indexOf(word);
  if (caret < 0) throw new Error(`word not in text: ${word}`);
  return {
    kind: 'keyboard',
    id,
    module: 'K02',
    skillId: 'keyboard.move.word',
    title: `Reach "${word}" by word`,
    instruction: `Move the caret to the start of "${word}" using word movement, without changing the text.`,
    profiles: ALL_DESKTOP_PROFILES,
    evidence: BOTH,
    initial: { text, caret: text.length },
    goal: { kind: 'move-to-word', word, caret },
    variant,
  };
}

export const KEYBOARD_SCENARIOS: readonly KeyboardScenario[] = [
  k03('kbd-k03-select-word-a', 'base', 'The report is ready.', 'report', 'file'),
  k03('kbd-k03-select-word-b', 'punctuation', 'Save the draft, then publish.', 'draft', 'notes', 'The comma right after the word is not part of it.'),
  k03('kbd-k03-select-word-c', 'line-start', 'Backup finished at noon.', 'Backup', 'Restore', 'The word is at the start of the line: one press reaches position 0.'),
  k03(
    'kbd-k03-select-word-d',
    'hyphen',
    'The well-known fix works.',
    'well-known',
    'simple',
    'A hyphen is a word break: one press selects only "known". Press the chord again (Windows/KDE: once more for the hyphen) until the whole hyphenated word is selected.',
  ),
  k03('kbd-k03-select-word-e', 'unseen', 'Open the archive before Friday.', 'archive', 'folder'),
  k02('kbd-k02-move-word-a', 'The quick brown fox jumps.', 'brown'),
  k02('kbd-k02-move-word-b', 'cd Reports && ls -l', 'Reports', 'punctuation'),
  k02('kbd-k02-move-word-c', 'Backup finished; restore pending.', 'restore', 'punctuation'),
];

export function createKeyboardScenarioState(s: KeyboardScenario): EditorState {
  return createEditor(s.initial.text, s.initial.caret);
}

/**
 * Reference editor actions for a keyboard scenario on a profile. Computed by simulation so the
 * number of word-chord presses matches the profile's word model (hyphens differ).
 */
export function keyboardReference(s: KeyboardScenario, profile: DesktopProfileId): readonly EditorAction[] {
  const actions: EditorAction[] = [];
  let state = createKeyboardScenarioState(s);
  if (s.goal.kind === 'select-replace-undo') {
    for (let i = 0; i < 8 && selectedText(state) !== s.goal.word; i++) {
      const a: EditorAction = { type: 'extend', unit: 'word', dir: 'left' };
      actions.push(a);
      state = stepEditor(state, a, profile).state;
    }
    actions.push({ type: 'type', text: s.goal.replacement }, { type: 'undo' });
    return actions;
  }
  for (let i = 0; i < 32 && state.focus !== s.goal.caret; i++) {
    const a: EditorAction = { type: 'move', unit: 'word', dir: 'left' };
    actions.push(a);
    state = stepEditor(state, a, profile).state;
  }
  return actions;
}

/** The chords (bindings) that perform the reference actions on a profile; `undefined` where no default binding exists. */
export function keyboardReferenceChords(s: KeyboardScenario, profile: DesktopProfileId): readonly (KeyBinding | { readonly type: 'type'; readonly text: string } | undefined)[] {
  return keyboardReference(s, profile).map((a) => (a.type === 'type' ? a : bindingFor(a, profile)));
}

/* ------------------------------------------------------------------ trackpad */

export type TrackpadGoal =
  | { readonly kind: 'overview-choose'; readonly targetWindowId: string; readonly mustKeep: readonly string[]; readonly targetWorkspace: number }
  | { readonly kind: 'scroll-select'; readonly windowId: string; readonly itemId: string }
  | { readonly kind: 'context-menu'; readonly windowId: string; readonly itemId: string };

export interface TrackpadScenario {
  readonly kind: 'trackpad';
  readonly id: string;
  readonly module: 'G01';
  readonly skillId: string;
  readonly title: string;
  readonly instruction: string;
  readonly profiles: readonly DesktopProfileId[];
  readonly evidence: readonly EvidenceMode[];
  readonly windows: readonly WindowSpec[];
  readonly workspaceCount: number;
  readonly goal: TrackpadGoal;
  readonly variant: 'base' | 'arrangement' | 'similar-titles' | 'other-workspace' | 'files';
  readonly confusion?: string;
}

const LINES = (n: number, prefix: string): string[] => Array.from({ length: n }, (_, i) => `${prefix} ${String(i + 1).padStart(2, '0')}`);

function g07(id: string, variant: TrackpadScenario['variant'], windows: readonly WindowSpec[], target: string, mustKeep: readonly string[], opts: { workspaceCount?: number; targetWorkspace?: number; profiles?: readonly DesktopProfileId[]; confusion?: string } = {}): TrackpadScenario {
  const base: TrackpadScenario = {
    kind: 'trackpad',
    id,
    module: 'G01',
    skillId: 'trackpad.windows.overview',
    title: 'Find your notes without closing the terminal',
    instruction: 'You have three windows open. A document covers the others. Reveal every window with the overview gesture of your profile (or its keyboard equivalent), then choose the notes window. The terminal must still be open afterwards.',
    profiles: opts.profiles ?? ALL_DESKTOP_PROFILES,
    evidence: ['simulated'],
    windows,
    workspaceCount: opts.workspaceCount ?? 1,
    goal: { kind: 'overview-choose', targetWindowId: target, mustKeep, targetWorkspace: opts.targetWorkspace ?? 0 },
    variant,
  };
  return opts.confusion !== undefined ? { ...base, confusion: opts.confusion } : base;
}

const TERM: WindowSpec = { id: 'term', app: 'terminal', title: 'Terminal — user@lab', rect: { x: 40, y: 60, w: 420, h: 300 } };
const NOTES: WindowSpec = { id: 'notes', app: 'notes', title: 'Notes — groceries', rect: { x: 520, y: 80, w: 400, h: 320 }, items: ['Milk', 'Bread', 'Apples'] };
const DOC: WindowSpec = { id: 'doc', app: 'editor', title: 'report.txt — Editor', rect: { x: 120, y: 40, w: 760, h: 560 }, items: LINES(40, 'Line') };

export const TRACKPAD_SCENARIOS: readonly TrackpadScenario[] = [
  g07('pad-g07-overview-a', 'base', [TERM, NOTES, DOC], 'notes', ['term']),
  g07(
    'pad-g07-overview-b',
    'arrangement',
    [
      { id: 'notes', app: 'notes', title: 'Notes — reading list', rect: { x: 60, y: 300, w: 380, h: 300 }, items: ['Chapter 1', 'Chapter 2'] },
      { id: 'term', app: 'terminal', title: 'Terminal — user@lab', rect: { x: 560, y: 320, w: 400, h: 300 } },
      { id: 'browser', app: 'browser', title: 'Documentation — Browser', rect: { x: 20, y: 20, w: 940, h: 620 } },
    ],
    'notes',
    ['term'],
  ),
  g07(
    'pad-g07-overview-c',
    'similar-titles',
    [
      TERM,
      { id: 'notes-meeting', app: 'notes', title: 'Notes — meeting', rect: { x: 500, y: 60, w: 400, h: 300 }, items: ['Agenda'] },
      { id: 'notes-ideas', app: 'notes', title: 'Notes — ideas', rect: { x: 540, y: 340, w: 400, h: 300 }, items: ['Idea 1'] },
      DOC,
    ],
    'notes-ideas',
    ['term'],
    { confusion: 'Two notes windows have similar titles. Read the title in the overview before choosing.' },
  ),
  g07(
    'pad-g07-overview-d',
    'other-workspace',
    [TERM, DOC, { ...NOTES, workspace: 1 }],
    'notes',
    ['term'],
    {
      workspaceCount: 2,
      targetWorkspace: 1,
      profiles: ['macos', 'windows11', 'gnome'],
      confusion: 'The notes window is on another workspace: the overview only shows the current workspace. Switch workspace first, then open the overview.',
    },
  ),
];

export function createTrackpadScenarioState(s: TrackpadScenario): DesktopState {
  return createDesktop(s.windows, { workspaceCount: s.workspaceCount });
}

/** Window centre, used by reference solutions. */
function centre(ws: readonly WindowSpec[], id: string): { x: number; y: number } {
  const w = ws.find((x) => x.id === id);
  if (w === undefined) throw new Error(`no window ${id}`);
  return { x: w.rect.x + w.rect.w / 2, y: w.rect.y + w.rect.h / 2 };
}

/** Workspace-switching swipe for a profile, or undefined when the gesture is not a known default. */
export function workspaceSwipe(profile: DesktopProfileId, options: DesktopProfileOptions, direction: 'left' | 'right'): Gesture | undefined {
  if (profile === 'kde') return undefined;
  const fingers: 3 | 4 = profile === 'windows11' ? 4 : profile === 'macos' ? options.missionControlFingers : 3;
  return { type: 'swipe', fingers, direction };
}

/**
 * Reference gestures for a trackpad scenario on a profile. Where the profile has no known default
 * gesture (KDE overview), the keyboard equivalent is used — an accessible solution counts.
 */
export function trackpadReference(s: TrackpadScenario, profile: DesktopProfileId, options: DesktopProfileOptions = DEFAULT_OPTIONS[profile]): readonly Gesture[] {
  switch (s.goal.kind) {
    case 'overview-choose': {
      const out: Gesture[] = [];
      for (let w = 0; w < s.goal.targetWorkspace; w++) out.push(workspaceSwipe(profile, options, 'left') ?? { type: 'switchWorkspace', delta: 1 });
      const swipe = overviewSwipe(profile, options);
      out.push(swipe !== undefined ? { type: 'swipe', fingers: swipe.fingers, direction: 'up' } : { type: 'keyboardOverview' });
      out.push({ type: 'chooseWindow', id: s.goal.targetWindowId });
      return out;
    }
    case 'scroll-select': {
      const goal = s.goal;
      const state = createTrackpadScenarioState(s);
      const w = state.windows.find((x) => x.id === goal.windowId);
      const item = w?.items?.find((i) => i.id === goal.itemId);
      if (w === undefined || item === undefined) throw new Error('bad scroll scenario');
      const natural = options.naturalScrolling;
      const delta = item.y; // top-align the item
      return [
        { type: 'pointTo', ...centre(s.windows, s.goal.windowId) },
        // natural: fingers up (dy < 0) reveal content further down.
        { type: 'scroll', dx: 0, dy: natural ? -delta : delta, natural },
        { type: 'pointToItem', windowId: s.goal.windowId, itemId: s.goal.itemId },
        { type: 'tap' },
      ];
    }
    case 'context-menu':
      return [
        { type: 'pointToItem', windowId: s.goal.windowId, itemId: s.goal.itemId },
        { type: 'tap' },
        { type: 'secondaryTap', method: 'two-finger-tap' },
      ];
  }
}

/* ------------------------------------------------------------------ registry */

/** The original single-editor / single-desktop scenes. */
export type LegacyScenario = KeyboardScenario | TrackpadScenario;
/** Every scenario: the legacy scenes plus the simulated-computer ("world") scenes. */
export type InputScenario = LegacyScenario | WorldScenario;

export function isWorldScenario(s: InputScenario): s is WorldScenario {
  return 'scene' in s && s.scene === 'world';
}

export const INPUT_SCENARIOS: readonly InputScenario[] = [...KEYBOARD_SCENARIOS, ...TRACKPAD_SCENARIOS, ...WORLD_SCENARIOS];

export function findScenario(id: string): InputScenario | undefined {
  return INPUT_SCENARIOS.find((s) => s.id === id);
}

export function scenariosForSkill(skillId: string): readonly InputScenario[] {
  return INPUT_SCENARIOS.filter((s) => s.skillId === skillId);
}
