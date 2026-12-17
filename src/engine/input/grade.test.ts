import { describe, expect, it } from 'vitest';
import { applyChord } from './keyboard/chord.ts';
import type { EditorState, InputEvent } from './keyboard/editor.ts';
import type { Chord } from './types.ts';
import { grade } from './grade.ts';
import { createKeyboardScenarioState, createTrackpadScenarioState, findScenario, type KeyboardScenario, type TrackpadScenario } from './scenarios.ts';
import { applyGesture, type Gesture } from './trackpad/gestures.ts';
import type { DesktopEvent, DesktopState } from './trackpad/desktop.ts';

const K03 = findScenario('kbd-k03-select-word-a') as KeyboardScenario;
const G07 = findScenario('pad-g07-overview-a') as TrackpadScenario;

function playChords(s: KeyboardScenario, profile: 'macos' | 'windows11', chords: Chord[]) {
  const before = createKeyboardScenarioState(s);
  let state: EditorState = before;
  const trace: InputEvent[] = [];
  for (const c of chords) {
    const r = applyChord(state, c, profile);
    state = r.state;
    trace.push(...r.events);
  }
  return { before, state, trace };
}

function playGestures(s: TrackpadScenario, profile: 'macos' | 'windows11' | 'gnome' | 'kde', gestures: Gesture[]) {
  const before = createTrackpadScenarioState(s);
  let state: DesktopState = before;
  const trace: DesktopEvent[] = [];
  for (const g of gestures) {
    const r = applyGesture(state, g, profile);
    state = r.state;
    trace.push(...r.events);
  }
  return { before, state, trace };
}

const type = (t: string): Chord[] => [...t].map((ch) => ({ key: ch, modifiers: [] }));

describe('K03 grading distinguishes method from result', () => {
  it('chord + type + undo → success', () => {
    const { before, state, trace } = playChords(K03, 'macos', [{ key: 'ArrowLeft', modifiers: ['alt', 'shift'] }, ...type('file'), { key: 'z', modifiers: ['meta'] }]);
    const g = grade(K03, before, state, trace, { assisted: false, evidence: 'observed' });
    expect(g).toMatchObject({ outcome: 'success', methodDemonstrated: true, resultAchieved: true, evidence: 'observed', skillId: 'keyboard.select.word-back' });
  });

  it('same sequence with assistance → assisted', () => {
    const { before, state, trace } = playChords(K03, 'windows11', [{ key: 'ArrowLeft', modifiers: ['ctrl', 'shift'] }, ...type('file'), { key: 'z', modifiers: ['ctrl'] }]);
    expect(grade(K03, before, state, trace, { assisted: true, evidence: 'simulated' }).outcome).toBe('assisted');
  });

  it('deleting characters one by one reaches the same text but methodDemonstrated is false', () => {
    const { before, state, trace } = playChords(K03, 'windows11', [
      ...Array<Chord>(6).fill({ key: 'Backspace', modifiers: [] }),
      ...type('file'),
      ...Array<Chord>(8).fill({ key: 'z', modifiers: ['ctrl'] }), // undo type burst + 6 deletions (one extra is a no-op)
    ]);
    expect(state.text).toBe('The report is ready.');
    const g = grade(K03, before, state, trace, { assisted: false, evidence: 'simulated' });
    expect(g.outcome).toBe('missed');
    expect(g.methodDemonstrated).toBe(false);
    expect(g.misconception).toBe('deleted-characters-one-by-one');
    expect(g.explanation).toMatch(/one by one/);
  });

  it('selecting by character → selected-by-character', () => {
    const { before, state, trace } = playChords(K03, 'macos', [
      ...Array<Chord>(6).fill({ key: 'ArrowLeft', modifiers: ['shift'] }),
      ...type('file'),
      { key: 'z', modifiers: ['meta'] },
    ]);
    const g = grade(K03, before, state, trace, { assisted: false, evidence: 'simulated' });
    expect(g.resultAchieved).toBe(true);
    expect(g.methodDemonstrated).toBe(false);
    expect(g.misconception).toBe('selected-by-character');
  });

  it('forgetting undo → method true, result false, undo-missing', () => {
    const { before, state, trace } = playChords(K03, 'macos', [{ key: 'ArrowLeft', modifiers: ['alt', 'shift'] }, ...type('file')]);
    const g = grade(K03, before, state, trace, { assisted: false, evidence: 'simulated' });
    expect(g).toMatchObject({ outcome: 'missed', methodDemonstrated: true, resultAchieved: false, misconception: 'undo-missing' });
  });

  it('hyphen variant: one press selects "known" only → hyphen-is-a-word-break', () => {
    const d = findScenario('kbd-k03-select-word-d') as KeyboardScenario;
    const { before, state, trace } = playChords(d, 'macos', [{ key: 'ArrowLeft', modifiers: ['alt', 'shift'] }, ...type('simple'), { key: 'z', modifiers: ['meta'] }]);
    const g = grade(d, before, state, trace, { assisted: false, evidence: 'simulated' });
    expect(g.methodDemonstrated).toBe(false);
    expect(g.misconception).toBe('hyphen-is-a-word-break');
  });

  it('self-report evidence is labelled in the explanation', () => {
    const { before, state, trace } = playChords(K03, 'macos', [{ key: 'ArrowLeft', modifiers: ['alt', 'shift'] }, ...type('file'), { key: 'z', modifiers: ['meta'] }]);
    expect(grade(K03, before, state, trace, { assisted: false, evidence: 'self-report' }).explanation).toMatch(/Self-reported/);
  });

  it('K02: reaching the word by character is result-only', () => {
    const k02 = findScenario('kbd-k02-move-word-a') as KeyboardScenario;
    const { before, state, trace } = playChords(k02, 'macos', Array<Chord>(16).fill({ key: 'ArrowLeft', modifiers: [] }));
    const g = grade(k02, before, state, trace, { assisted: false, evidence: 'simulated' });
    expect(g.resultAchieved).toBe(true);
    expect(g.methodDemonstrated).toBe(false);
    expect(g.misconception).toBe('moved-by-character');
  });
});

describe('G07 grading', () => {
  it('overview then correct window → success; terminal kept', () => {
    const { before, state, trace } = playGestures(G07, 'windows11', [{ type: 'swipe', fingers: 3, direction: 'up' }, { type: 'chooseWindow', id: 'notes' }]);
    expect(grade(G07, before, state, trace, { assisted: false, evidence: 'simulated' })).toMatchObject({ outcome: 'success', methodDemonstrated: true, resultAchieved: true });
  });

  it('clicking through to the notes window without the overview → result true, method false', () => {
    const { before, state, trace } = playGestures(G07, 'macos', [{ type: 'pointTo', x: 900, y: 380 }, { type: 'tap' }]);
    expect(state.focusedWindowId).toBe('notes');
    const g = grade(G07, before, state, trace, { assisted: false, evidence: 'simulated' });
    expect(g).toMatchObject({ outcome: 'missed', methodDemonstrated: false, resultAchieved: true, misconception: 'clicked-through-without-overview' });
  });

  it('wrong window chosen → wrong-window-chosen', () => {
    const { before, state, trace } = playGestures(G07, 'gnome', [{ type: 'swipe', fingers: 3, direction: 'up' }, { type: 'chooseWindow', id: 'term' }]);
    expect(grade(G07, before, state, trace, { assisted: false, evidence: 'simulated' }).misconception).toBe('wrong-window-chosen');
  });

  it('KDE swipe → overview-gesture-unavailable with a pointer to the keyboard route', () => {
    const { before, state, trace } = playGestures(G07, 'kde', [{ type: 'swipe', fingers: 3, direction: 'up' }]);
    const g = grade(G07, before, state, trace, { assisted: false, evidence: 'simulated' });
    expect(g.misconception).toBe('overview-gesture-unavailable');
    expect(g.explanation).toMatch(/keyboard equivalent/);
  });

  it('other-workspace variant: overview on the wrong workspace → target-on-other-workspace', () => {
    const d = findScenario('pad-g07-overview-d') as TrackpadScenario;
    const { before, state, trace } = playGestures(d, 'gnome', [{ type: 'swipe', fingers: 3, direction: 'up' }, { type: 'escape' }]);
    expect(grade(d, before, state, trace, { assisted: false, evidence: 'simulated' }).misconception).toBe('target-on-other-workspace');
  });
});
