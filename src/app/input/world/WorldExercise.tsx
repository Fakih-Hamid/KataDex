/**
 * A world scenario: the simulated computer is the hero; the on-screen keyboard (keyboard katas) or
 * the gesture pad (trackpad katas) sits below it. Real keys are read only while the simulated
 * screen has focus; unbound chords are never prevented. Every input becomes a world action and the
 * ordered semantic trace is graded (end state + method), never strings.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  EMPTY_MODIFIERS,
  LAYOUTS,
  activeModifiers,
  codeForChar,
  createWorldScenarioState,
  describeReference,
  describeStep,
  fingerKeyframes,
  formatChord,
  grade,
  isModifierCode,
  labelFor,
  modifierOfCode,
  nextRefIndex,
  normaliseChord,
  per,
  refChord,
  stepWorld,
  toggleLatch,
  traceTokens,
  type Aim,
  type Chord,
  type GeometryId,
  type InputGradeResult,
  type KeyLike,
  type Modifier,
  type ModifierState,
  type RefStep,
  type UiAction,
  type World,
  type WorldAction,
  type WorldEvent,
  type WorldGesture,
  type WorldScenario,
} from '@/engine/input';
import type { DesktopProfileId, EvidenceMode, KeyboardLayoutId } from '@/engine/shared/types';
import { t } from '@/content/ui/strings.en';
import type { ExerciseProps } from '../../state/contracts';
import { useAppState } from '../../state/AppState';
import { Button } from '../../common/Button';
import { LiveRegion } from '../../common/LiveRegion';
import { OnScreenKeyboard } from '../OnScreenKeyboard';
import { useInputSettings } from '../settings';
import { DemoControls, TrackpadSurface, prefersReducedMotion, useDemoPlayer, type PadInput } from '../TrackpadSurface';
import { GESTURES, GROUP_LABEL, defFor, shapeOf, withModifiers, type GestureGroup } from './gestures';
import { WorldStage } from './WorldStage';
import styles from '../Input.module.css';
import w from './Exercise.module.css';

/** Controls the kata strip passes down (hint level, success callback). */
export interface StripControl {
  readonly hintLevel: number;
  readonly onSolved: (g: InputGradeResult, flash: string) => void;
  readonly onMiss?: (g: InputGradeResult) => void;
}

export type WorldExerciseProps = Omit<ExerciseProps, 'profile' | 'scenarioId'> & {
  scenarioId?: string;
  scenario: WorldScenario;
  profile: DesktopProfileId;
  /** Hosted by the kata strip: the strip shows the task, hints and flash. */
  strip?: StripControl;
};

interface Snapshot {
  readonly world: World;
  readonly trace: readonly WorldEvent[];
}

interface Session {
  readonly world: World;
  readonly trace: readonly WorldEvent[];
  readonly history: readonly Snapshot[];
  readonly mods: ModifierState;
  readonly usedSimulated: boolean;
  readonly reported: boolean;
  readonly result: InputGradeResult | null;
  readonly focused: boolean;
  readonly captureTab: boolean;
  readonly feedback: string;
}

const POSITIONAL_KEY: Readonly<Record<string, string>> = {
  ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Backspace: 'Backspace', Delete: 'Delete',
  Enter: 'Enter', Tab: 'Tab', Escape: 'Escape', Space: ' ', PrintScreen: 'PrintScreen', Insert: 'Insert', ContextMenu: 'ContextMenu',
};
const KEY_TO_CODE: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(POSITIONAL_KEY).map(([c, k]) => [k, c]));
const MOD_CODE: Readonly<Record<Modifier, string>> = { ctrl: 'ControlLeft', alt: 'AltLeft', shift: 'ShiftLeft', meta: 'MetaLeft', fn: 'Fn' };

function codesForChord(c: Chord, layout: KeyboardLayoutId): string[] {
  const out = c.modifiers.map((m) => MOD_CODE[m]);
  if (c.modifiers.length === 0 && (c.key === 'Meta' || c.key === 'Alt')) return [MOD_CODE[c.key === 'Meta' ? 'meta' : 'alt']];
  const positional = KEY_TO_CODE[c.key] ?? (/^F\d{1,2}$/.test(c.key) ? c.key : undefined);
  if (positional !== undefined) out.push(positional);
  else {
    const stroke = codeForChar(c.key, layout) ?? codeForChar(c.key.toUpperCase(), layout);
    if (stroke !== undefined) out.push(stroke.code);
  }
  return out;
}

/** One short line describing what the last input did. */
function describeLast(events: readonly WorldEvent[], profile: DesktopProfileId): string {
  const chord = [...events].reverse().find((e) => e.type === 'chord' || e.type === 'unbound');
  const fx = events.filter((e) => e.type === 'effect').map((e) => (e.type === 'effect' ? e.id : ''));
  const unsupported = events.find((e) => e.type === 'unsupported');
  const gestureTok = events.find((e) => e.type === 'gesture');
  const human = (id: string) => id.replace(/[.-]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
  if (unsupported !== undefined && unsupported.type === 'unsupported') return `${t.wxFbNoEffect} (${human(unsupported.reason)}).`;
  if (chord?.type === 'unbound') return `${formatChord(chord.chord, profile)} ${t.wxFbUnbound}`;
  const head = chord?.type === 'chord' ? formatChord(chord.chord, profile) : gestureTok?.type === 'gesture' ? human(gestureTok.token) : '';
  const tail = fx.length > 0 ? human(fx[fx.length - 1] ?? '') : '';
  if (head === '' && tail === '') return '';
  return tail === '' ? head : head === '' ? `${tail}.` : `${head} → ${tail}.`;
}

/** The chord or gesture the learner used for the skill (for the success flash). */
/** Plain-English name for a trace gesture token ("swipe3-up" → "Three-finger swipe up"). */
const FINGERS: Record<string, string> = { '2': 'Two-finger', '3': 'Three-finger', '4': 'Four-finger' };
const VIA: Record<string, string> = { tap: 'tap', press: 'press', mouse: 'mouse', 'two-finger-tap': 'two-finger tap', 'corner-press': 'corner press' };
const MOD: Record<string, string> = { meta: 'Command', ctrl: 'Ctrl', shift: 'Shift', alt: 'Alt' };
export function gestureLabel(token: string): string {
  const swipe = /^swipe(\d)-(\w+)$/.exec(token);
  if (swipe) return `${FINGERS[swipe[1] ?? ''] ?? `${swipe[1]}-finger`} swipe ${swipe[2]}`;
  const [base = '', ...mods] = token.split('+');
  const withMods = (s: string) => (mods.length > 0 ? `${mods.map((m) => MOD[m] ?? m).join(' + ')} + ${s}` : s);
  const click = /^(click|double|secondary|middle)\.(.+)$/.exec(base);
  if (click) {
    const kind = { click: 'Click', double: 'Double-click', secondary: 'Right-click', middle: 'Middle-click' }[click[1] as 'click'];
    return withMods(`${kind} (${VIA[click[2] ?? ''] ?? click[2]})`);
  }
  const named: Record<string, string> = {
    wheel: 'Scroll wheel', tap3: 'Three-finger tap', drag3: 'Three-finger drag', 'smart-zoom': 'Two-finger double-tap (smart zoom)',
    pinch: 'Pinch', rotate: 'Rotate', 'thumb-spread': 'Spread thumb and three fingers', 'edge-swipe': 'Edge swipe',
    hold: 'Click and hold', release: 'Release', 'drag-cancel': 'Cancel drag', choose: 'Choose', locked: 'Locked',
    'switch-workspace': 'Switch workspace', 'keyboard-overview': 'Overview',
  };
  return withMods(named[base] ?? base.replace(/[.-]/g, ' '));
}

function methodLabel(trace: readonly WorldEvent[], profile: DesktopProfileId): string {
  for (let i = trace.length - 1; i >= 0; i--) {
    const e = trace[i];
    if (e?.type === 'chord' && e.action !== 'type') return formatChord(e.chord, profile);
    if (e?.type === 'gesture' && !['move', 'pad-slide'].includes(e.token)) return gestureLabel(e.token);
    if (e?.type === 'ui') return e.token.replace(/[.-]/g, ' ');
  }
  return '';
}

export function WorldExercise({ scenario, profile, mode, onResult, onAssisted, compact = false, resetNonce = 0, strip }: WorldExerciseProps) {
  const app = useAppState();
  const settings = useInputSettings();
  const layout: KeyboardLayoutId = app.prefs.layout;
  const layoutDef = LAYOUTS[layout];
  const geometry: GeometryId = settings.geometry ?? layoutDef.geometry;
  const isPad = scenario.kind === 'trackpad';
  const before = useMemo(() => createWorldScenarioState(scenario, profile), [scenario, profile]);
  const reference = useMemo(() => per(scenario.reference, profile), [scenario, profile]);
  const usesKeys = !isPad || reference.some((r) => r.k === 'cmd' || r.k === 'chord' || r.k === 'edit' || r.k === 'type');
  const usesGestures = isPad && reference.some((r) => r.k === 'gesture');
  const reduced = useMemo(() => prefersReducedMotion(), []);

  const fresh = useCallback(
    (): Session => ({ world: before, trace: [], history: [], mods: EMPTY_MODIFIERS, usedSimulated: false, reported: false, result: null, focused: false, captureTab: false, feedback: '' }),
    [before],
  );
  const [session, setSessionState] = useState<Session>(fresh);
  const ref = useRef(session);
  const setSession = useCallback((next: Session) => {
    ref.current = next;
    setSessionState(next);
  }, []);
  const [ownHint, setOwnHint] = useState(0);
  const [assisted, setAssisted] = useState(false);
  const [held, setHeld] = useState<readonly Modifier[]>([]);
  const [live, setLive] = useState('');
  const lone = useRef<string | null>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const descId = useId();

  useEffect(() => {
    setSession(fresh());
    setOwnHint(0);
    setAssisted(false);
    setHeld([]);
  }, [fresh, resetNonce, setSession]);

  const guided = mode === 'guided';
  const hintLevel = Math.max(strip?.hintLevel ?? ownHint, guided ? 2 : 0);

  // Hints in independent mode mark the attempt as assisted (once).
  useEffect(() => {
    if (mode === 'independent' && (strip?.hintLevel ?? ownHint) > 0 && !assisted) {
      setAssisted(true);
      onAssisted();
    }
  }, [strip?.hintLevel, ownHint, mode, assisted, onAssisted]);

  const evidenceOf = (s: Session): EvidenceMode => (isPad || s.usedSimulated ? 'simulated' : 'observed');

  const report = useCallback(
    (g: InputGradeResult, evidence: EvidenceMode) => {
      onResult({
        skillId: scenario.skillId,
        track: scenario.kind,
        profile,
        variantId: scenario.id,
        evidence,
        outcome: g.outcome,
        explanation: g.explanation,
        ...(g.misconception !== undefined ? { misconception: g.misconception } : {}),
        methodDemonstrated: g.methodDemonstrated,
      });
    },
    [onResult, profile, scenario],
  );

  /** Apply world actions, extend the trace, grade. Returns the step's events. */
  const apply = useCallback(
    (actions: readonly WorldAction[], simulated: boolean, patch: Partial<Session> = {}): readonly WorldEvent[] => {
      const s = ref.current;
      let world = s.world;
      const events: WorldEvent[] = [];
      for (const a of actions) {
        const r = stepWorld(world, a, profile);
        world = r.state;
        events.push(...r.events);
      }
      if (events.length === 0) {
        setSession({ ...s, ...patch });
        return events;
      }
      const trace = [...s.trace, ...events];
      let next: Session = {
        ...s,
        ...patch,
        world,
        trace,
        history: [...s.history, { world: s.world, trace: s.trace }],
        usedSimulated: s.usedSimulated || simulated,
        feedback: describeLast(events, profile) || s.feedback,
      };
      if (!next.reported && mode !== 'free') {
        const g = grade(scenario, before, world, trace, { assisted, evidence: evidenceOf(next), profile });
        if (g.methodDemonstrated && g.resultAchieved) {
          next = { ...next, reported: true, result: g, feedback: g.explanation };
          report(g, evidenceOf(next));
          const flash = `✓ ${methodLabel(trace, profile)} — ${g.explanation}`;
          setLive(flash);
          strip?.onSolved(g, flash);
        } else if (g.misconception !== undefined && g.misconception !== 'goal-not-reached') {
          // A recognised confusion: explain at once; the attempt goes on.
          next = { ...next, feedback: g.explanation };
          setLive(g.explanation);
          if (g.resultAchieved) {
            next = { ...next, reported: true, result: g };
            report(g, evidenceOf(next));
            strip?.onMiss?.(g);
          }
        }
      }
      setSession(next);
      return events;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assisted, before, mode, profile, report, scenario, setSession, strip],
  );

  /* ------------------------------------------------------------ real keyboard */

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || document.activeElement !== e.currentTarget || e.nativeEvent.isComposing) return;
    if (['Meta', 'Alt', 'Control', 'Shift', 'OS'].includes(e.key)) {
      lone.current = e.key === 'Meta' || e.key === 'OS' ? 'Meta' : e.key === 'Alt' ? 'Alt' : null;
      return;
    }
    lone.current = null;
    if (e.key === 'm' && e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
      e.preventDefault();
      const on = !ref.current.captureTab;
      setSession({ ...ref.current, captureTab: on });
      setLive(on ? t.wxTabCaptured : t.wxTabReleased);
      return;
    }
    if (e.key === 'Tab' && !ref.current.captureTab) return;
    const like: KeyLike = { key: e.key, code: e.code, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, metaKey: e.metaKey };
    const chord = normaliseChord(like);
    if (chord === null || chord.key === 'Dead' || chord.key === 'Process') return;
    const events = apply([{ kind: 'key', chord }], false);
    if (events.length > 0 && events[0]?.type !== 'unbound') e.preventDefault();
  };

  const onKeyUp = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (document.activeElement !== e.currentTarget) return;
    const key = e.key === 'OS' ? 'Meta' : e.key;
    if (lone.current !== null && key === lone.current) {
      lone.current = null;
      const events = apply([{ kind: 'key', chord: { key, modifiers: [] } }], false);
      if (events[0]?.type !== 'unbound') e.preventDefault();
      return;
    }
    if (ref.current.world.sys.switcher !== null && !e.metaKey && !e.altKey && !e.ctrlKey) apply([{ kind: 'release' }], false);
  };

  /* ------------------------------------------------------------ on-screen keyboard */

  const onScreenKey = (code: string) => {
    const s = ref.current;
    if (code === 'Fn') {
      setSession({ ...s, mods: toggleLatch(s.mods, 'fn') });
      return;
    }
    if (isModifierCode(code)) {
      const m = modifierOfCode(code);
      // Pressing a latched Command/Super or Alt again sends it alone (GNOME Super, Windows key).
      if (s.mods.latched.includes(m) && s.mods.latched.length === 1 && (m === 'meta' || m === 'alt')) {
        apply([{ kind: 'key', chord: { key: m === 'meta' ? 'Meta' : 'Alt', modifiers: [] } }], true, { mods: EMPTY_MODIFIERS });
        return;
      }
      setSession({ ...s, mods: toggleLatch(s.mods, m) });
      return;
    }
    const active = activeModifiers(s.mods, profile);
    const shifted = active.includes('shift');
    const nonShift = active.some((m) => m !== 'shift');
    let key = POSITIONAL_KEY[code] ?? (/^F\d{1,2}$/.test(code) ? code : undefined);
    if (key === undefined) {
      if (layoutDef.keys[code] === undefined) return;
      key = nonShift ? labelFor(code, layout, false, false).toLowerCase() : labelFor(code, layout, shifted, false);
    }
    const chord: Chord = { key, modifiers: active, code };
    // Modifiers stay latched while the app switcher is open (Command + Tab, Tab, …).
    apply([{ kind: 'key', chord }], true, { mods: { ...s.mods, latched: [] } });
    if (ref.current.world.sys.switcher !== null) setSession({ ...ref.current, mods: s.mods });
  };

  const releaseKeys = () => {
    apply([{ kind: 'release' }], true, { mods: EMPTY_MODIFIERS });
  };

  /* ------------------------------------------------------------ pointer and UI */

  const onAim = (target: Aim) => apply([{ kind: 'gesture', gesture: { type: 'aim', target } }], true);
  const onPoint = (x: number, y: number) => apply([{ kind: 'gesture', gesture: { type: 'pointTo', x, y } }], true);
  const onUi = (ui: UiAction) => apply([{ kind: 'ui', ui }], true);
  const onGesture = (g: WorldGesture) => apply([{ kind: 'gesture', gesture: g }], true);
  const onPad = (input: PadInput) => {
    if (input.kind === 'touch') onGesture({ type: 'click', via: 'tap' });
    else onGesture({ type: 'padSlide', dx: input.dx, dy: input.dy });
  };

  /* ------------------------------------------------------------ learning controls */

  const reset = () => {
    setSession({ ...fresh(), focused: ref.current.focused });
    setLive(t.reset);
  };
  const undoStep = () => {
    const s = ref.current;
    const last = s.history[s.history.length - 1];
    if (last === undefined) return;
    setSession({ ...s, world: last.world, trace: last.trace, history: s.history.slice(0, -1), feedback: '' });
    setLive(t.undo);
  };

  /* ------------------------------------------------------------ hints */

  const nextIdx = useMemo(() => nextRefIndex(scenario, profile, session.trace), [scenario, profile, session.trace]);
  const nextStep: RefStep | undefined = session.reported ? undefined : reference[nextIdx];
  const nextChord = nextStep !== undefined ? refChord(nextStep, session.world, profile) : undefined;
  const highlight = useMemo(() => {
    if (hintLevel < 2 || nextStep === undefined) return new Set<string>();
    if (nextChord !== undefined) return new Set(codesForChord(nextChord, layout));
    if (nextStep.k === 'type') {
      const ch = nextStep.text[0] ?? '';
      const stroke = codeForChar(ch, layout);
      return new Set(stroke !== undefined ? [stroke.code] : []);
    }
    return new Set<string>();
  }, [hintLevel, nextStep, nextChord, layout]);
  const nextGesture = nextStep?.k === 'gesture' ? nextStep.g : undefined;
  const nextDef = nextGesture !== undefined ? defFor(nextGesture) : undefined;
  const shape = hintLevel >= 2 && nextGesture !== undefined ? shapeOf(nextGesture) : null;
  const anim = useMemo(() => (shape !== null ? fingerKeyframes(shape) : null), [shape]);
  const player = useDemoPlayer(anim, reduced);
  const hintText = hintLevel >= 3 ? `${t.wxHintFull} ${describeReference(scenario, profile)}.` : hintLevel >= 1 && nextStep !== undefined ? `${t.wxHintNext} ${describeStep(nextStep, session.world, profile)}.` : '';

  const task = per(scenario.instruction, profile);
  const tokens = traceTokens(session.trace);
  const pointerMode = isPad;
  const [openGroups, setOpenGroups] = useState<ReadonlySet<GestureGroup>>(new Set());
  const groupsWithNext: GestureGroup[] = (['click', 'scroll', 'swipe', 'drag', 'mouse'] as const).filter((g) => reference.some((r) => r.k === 'gesture' && defFor(r.g)?.group === g));
  const shownGroups = new Set<GestureGroup>([...groupsWithNext, ...openGroups]);
  const clickMods: readonly Modifier[] = profile === 'macos' ? ['meta', 'shift'] : ['ctrl', 'shift'];

  return (
    <section className={`${styles.exercise} ${compact ? styles.compact : ''}`} aria-label={scenario.title} data-destination="input" data-scene="world">
      <LiveRegion message={live} />
      {strip === undefined && (
        <div className={w.ownStrip}>
          <p className={w.task}>{task}</p>
          <Button className={w.hintKey} onClick={() => setOwnHint((h) => Math.min(3, h + 1))} aria-label={t.wxHintButton}>
            ?
          </Button>
        </div>
      )}
      {session.reported && session.result !== null && strip === undefined && (
        <p className={w.flash} data-outcome={session.result.outcome}>
          {session.result.outcome === 'missed' ? '✗' : '✓'} {session.result.explanation}
        </p>
      )}

      <div
        ref={screenRef}
        className={w.screen}
        tabIndex={0}
        role="application"
        aria-roledescription={t.wxScreenRole}
        aria-label={`${t.wxScreenLabel}: ${task}`}
        aria-describedby={descId}
        data-focused={session.focused}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onFocus={() => setSession({ ...ref.current, focused: true })}
        onBlur={() => {
          lone.current = null;
          setSession({ ...ref.current, focused: false });
        }}
      >
        <WorldStage world={session.world} profile={profile} view={scenario.view} pointerMode={pointerMode} onAim={onAim} onPoint={onPoint} onUi={onUi} onGesture={onGesture} />
      </div>
      <p id={descId} className="visually-hidden">
        {usesKeys ? t.wxScreenHintKeys : t.wxScreenHintPad} {t.wxTabNote}
      </p>

      <div className={w.statusRow}>
        <span className={w.practice} data-on={session.focused}>
          {session.focused ? (session.captureTab ? t.wxKeysOnTab : t.wxKeysOn) : t.wxKeysOff}
        </span>
        {session.feedback !== '' && <span className={w.feedback}>{session.feedback}</span>}
      </div>
      {hintText !== '' && <p className={w.hint}>{hintText}</p>}

      {usesGestures || isPad ? (
        <div className={w.padArea}>
          <div className={w.palette} role="group" aria-label={t.wxGestures}>
            {(['click', 'scroll', 'swipe', 'drag', 'mouse'] as const).map((grp) => (
              <div key={grp} className={w.group}>
                <button
                  type="button"
                  className={w.groupHead}
                  aria-expanded={shownGroups.has(grp)}
                  onClick={() => setOpenGroups((o) => { const n = new Set(o); if (n.has(grp)) n.delete(grp); else n.add(grp); return n; })}
                >
                  {GROUP_LABEL[grp]}
                </button>
                {shownGroups.has(grp) && (
                  <div className={w.gestureRow}>
                    {GESTURES.filter((d) => d.group === grp).map((d) => (
                      <Button key={d.id} className={w.gesture} data-next={hintLevel >= 2 && nextDef?.id === d.id} onClick={() => onGesture(withModifiers(d, held))}>
                        {d.label}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            <div className={w.holdRow} role="group" aria-label={t.wxHoldKeys}>
              <span>{t.wxHoldKeys}</span>
              {clickMods.map((m) => (
                <Button key={m} aria-pressed={held.includes(m)} onClick={() => setHeld((h) => (h.includes(m) ? h.filter((x) => x !== m) : [...h, m]))}>
                  {m === 'meta' ? 'Command' : m === 'ctrl' ? 'Ctrl' : 'Shift'}
                </Button>
              ))}
            </div>
          </div>
          <div className={w.surface}>
            <TrackpadSurface anim={anim} demoContacts={player.contacts} demoPressing={player.pressing} fingers={1} onInput={onPad} />
            {anim !== null && <DemoControls player={player} reducedMotion={reduced} />}
          </div>
        </div>
      ) : null}

      {usesKeys && (
        <div className={w.keyboard}>
          <OnScreenKeyboard geometry={geometry} layout={layout} profile={profile} mods={session.mods} altGr={false} highlight={highlight} locate={new Set()} onKey={onScreenKey} />
          {session.world.sys.switcher !== null && (
            <Button variant="primary" onClick={releaseKeys}>
              {t.wxReleaseKeys}
            </Button>
          )}
        </div>
      )}

      <div className={styles.controls} aria-label={t.inLearningControls}>
        <Button onClick={() => screenRef.current?.focus()}>{t.wxFocusScreen}</Button>
        <Button onClick={() => { screenRef.current?.blur(); setLive(t.inLeftEditor); }}>{t.inLeaveEditor}</Button>
        <Button onClick={undoStep} disabled={session.history.length === 0}>{t.undo}</Button>
        <Button onClick={reset}>{t.reset}</Button>
      </div>
      <details className={styles.traceBox}>
        <summary>{t.inStepsTaken} ({tokens.length})</summary>
        <ol className={styles.traceList}>{tokens.map((x, i) => <li key={i}>{x}</li>)}</ol>
      </details>
    </section>
  );
}
