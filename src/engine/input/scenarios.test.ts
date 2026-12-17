import { describe, expect, it } from 'vitest';
import { bindingFor } from './keyboard/bindings.ts';
import { applyChord } from './keyboard/chord.ts';
import { stepEditor, type EditorState, type InputEvent } from './keyboard/editor.ts';
import { grade } from './grade.ts';
import {
  ALL_DESKTOP_PROFILES,
  INPUT_SCENARIOS,
  KEYBOARD_SCENARIOS,
  TRACKPAD_SCENARIOS,
  createKeyboardScenarioState,
  createTrackpadScenarioState,
  findScenario,
  isWorldScenario,
  keyboardReference,
  keyboardReferenceChords,
  trackpadReference,
} from './scenarios.ts';
import { applyGesture } from './trackpad/gestures.ts';
import type { DesktopEvent, DesktopState } from './trackpad/desktop.ts';

const CTX = { assisted: false, evidence: 'simulated' } as const;

describe('scenario registry', () => {
  it('ids are unique and follow <engine>-<module>-<slug>-<variant>', () => {
    const ids = INPUT_SCENARIOS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^(kbd|pad)-[kg]\d{2}-[a-z-]+-[a-e]$/);
    expect(findScenario('kbd-k03-select-word-a')?.kind).toBe('keyboard');
    expect(findScenario('nope')).toBeUndefined();
  });

  it('K03 has at least three unseen variants including the hyphen confusion; G01 overview has arrangement, similar titles and other-workspace variants', () => {
    const k03 = KEYBOARD_SCENARIOS.filter((s) => s.module === 'K03');
    expect(k03.length).toBeGreaterThanOrEqual(4);
    expect(k03.map((s) => s.variant)).toEqual(expect.arrayContaining(['base', 'punctuation', 'line-start', 'hyphen']));
    const g01 = TRACKPAD_SCENARIOS.filter((s) => s.module === 'G01');
    expect(g01.map((s) => s.variant)).toEqual(expect.arrayContaining(['base', 'arrangement', 'similar-titles', 'other-workspace']));
    expect(g01.find((s) => s.variant === 'other-workspace')?.profiles).not.toContain('kde');
  });

  it('every scenario declares explicit evidence modes', () => {
    for (const s of INPUT_SCENARIOS) {
      expect(s.evidence.length).toBeGreaterThan(0);
      for (const e of s.evidence) expect(['simulated', 'observed']).toContain(e);
    }
  });
});

describe('keyboard scenarios are solvable by their reference solution through applyChord', () => {
  for (const s of KEYBOARD_SCENARIOS) {
    for (const profile of s.profiles) {
      it(`${s.id} on ${profile}`, () => {
        const before = createKeyboardScenarioState(s);
        let state: EditorState = before;
        const trace: InputEvent[] = [];
        for (const step of keyboardReferenceChords(s, profile)) {
          expect(step).toBeDefined();
          if (step === undefined) return;
          if ('type' in step && step.type === 'type') {
            for (const ch of step.text) {
              const r = applyChord(state, { key: ch, modifiers: [] }, profile);
              state = r.state;
              trace.push(...r.events);
            }
          } else if ('chord' in step) {
            const r = applyChord(state, step.chord, profile);
            state = r.state;
            trace.push(...r.events);
          }
        }
        const g = grade(s, before, state, trace, CTX);
        expect(g.outcome, g.explanation).toBe('success');
        expect(g.methodDemonstrated).toBe(true);
        expect(g.resultAchieved).toBe(true);
      });
    }
  }

  it('the hyphen variant needs 2 presses on macOS/GNOME and 3 on Windows/KDE', () => {
    const d = findScenario('kbd-k03-select-word-d')!;
    if (d.kind !== 'keyboard' || isWorldScenario(d)) throw new Error();
    const presses = (p: (typeof ALL_DESKTOP_PROFILES)[number]) => keyboardReference(d, p).filter((a) => a.type === 'extend').length;
    expect(presses('macos')).toBe(2);
    expect(presses('gnome')).toBe(2);
    expect(presses('windows11')).toBe(3);
    expect(presses('kde')).toBe(3);
  });

  it('reference chords resolve to default bindings on every profile', () => {
    for (const p of ALL_DESKTOP_PROFILES) {
      expect(bindingFor({ type: 'extend', unit: 'word', dir: 'left' }, p)).toBeDefined();
      expect(bindingFor({ type: 'undo' }, p)).toBeDefined();
    }
  });
});

describe('trackpad scenarios are solvable by their reference solution', () => {
  for (const s of TRACKPAD_SCENARIOS) {
    for (const profile of s.profiles) {
      it(`${s.id} on ${profile}`, () => {
        const before = createTrackpadScenarioState(s);
        let state: DesktopState = before;
        const trace: DesktopEvent[] = [];
        for (const gst of trackpadReference(s, profile)) {
          const r = applyGesture(state, gst, profile);
          state = r.state;
          trace.push(...r.events);
        }
        expect(trace.filter((e) => e.type === 'unsupported')).toEqual([]);
        const g = grade(s, before, state, trace, CTX);
        expect(g.outcome, `${g.explanation} ${g.misconception ?? ''}`).toBe('success');
      });
    }
  }

  it('G01 overview reference on KDE uses the keyboard route, on the others the swipe', () => {
    const a = findScenario('pad-g07-overview-a')!;
    if (a.kind !== 'trackpad' || isWorldScenario(a)) throw new Error();
    expect(trackpadReference(a, 'kde')[0]).toEqual({ type: 'keyboardOverview' });
    expect(trackpadReference(a, 'windows11')[0]).toEqual({ type: 'swipe', fingers: 3, direction: 'up' });
    expect(trackpadReference(a, 'macos', { missionControlFingers: 4, naturalScrolling: true })[0]).toEqual({ type: 'swipe', fingers: 4, direction: 'up' });
  });
});

describe('editor reference via stepEditor matches goal texts', () => {
  it('intermediate text is the replacement', () => {
    for (const s of KEYBOARD_SCENARIOS.filter((x) => x.goal.kind === 'select-replace-undo')) {
      let st = createKeyboardScenarioState(s);
      const ref = keyboardReference(s, 'macos');
      for (const a of ref.slice(0, -1)) st = stepEditor(st, a, 'macos').state;
      if (s.goal.kind === 'select-replace-undo') expect(st.text).toBe(s.goal.intermediate);
    }
  });
});
