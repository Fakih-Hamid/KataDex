/**
 * Keyboard exercise: a working single-field editor driven by the engine's text model.
 * Real keys are read only while the editor is focused (no global listeners, Tab never trapped);
 * the SVG on-screen keyboard is the alternative for every chord. Both feed one ordered trace.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  EMPTY_MODIFIERS,
  LAYOUTS,
  activeModifiers,
  applyChord,
  codeForChar,
  composeDeadKey,
  createKeyboardScenarioState,
  formatChord,
  grade,
  isDeadKey,
  isModifierCode,
  keyboardReferenceChords,
  labelFor,
  modifierKeyLabel,
  modifierLabel,
  modifierOfCode,
  normaliseChord,
  pressModifier,
  releaseAll,
  releaseModifier,
  selectionRange,
  toggleLatch,
  actionId,
  chordFromOnScreen,
  type Chord,
  type EditorState,
  type GeometryId,
  type InputEvent,
  type InputGradeResult,
  type KeyBinding,
  type KeyLike,
  type KeyboardScenario,
  type ModifierState,
  type Modifier,
} from '@/engine/input';
import type { DesktopProfileId, EvidenceMode, KeyboardLayoutId } from '@/engine/shared/types';
import type { StepResult } from '@/engine/shared/types';
import { t } from '@/content/ui/strings.en';
import type { ExerciseProps } from '../state/contracts';
import { useAppState } from '../state/AppState';
import { Button } from '../common/Button';
import { Panel } from '../common/Panel';
import { LiveRegion } from '../common/LiveRegion';
import { OnScreenKeyboard } from './OnScreenKeyboard';
import { useInputSettings } from './settings';
import { Disclosure } from '../common/Disclosure';
import { FeedbackLine, ResultPanel, StepList, SuccessBanner, evidenceLabelOf, modeNote, resultAnnouncement } from './shared';
import styles from './Input.module.css';
import kb from './Keyboard.module.css';

export type KeyboardExerciseProps = Omit<ExerciseProps, 'profile'> & {
  scenario: KeyboardScenario;
  profile: DesktopProfileId;
};

interface Snapshot {
  readonly editor: EditorState;
  readonly trace: readonly InputEvent[];
}

interface Session {
  readonly editor: EditorState;
  readonly mods: ModifierState;
  readonly altGr: boolean;
  readonly dead: string | null;
  readonly trace: readonly InputEvent[];
  readonly history: readonly Snapshot[];
  readonly lastChord: Chord | null;
  readonly usedSimulated: boolean;
  readonly usedObserved: boolean;
  readonly reported: boolean;
  readonly result: InputGradeResult | null;
  readonly focused: boolean;
}

/** Positional keys of the on-screen keyboard → logical key names the engine expects. */
const POSITIONAL_KEY: Readonly<Record<string, string>> = {
  ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Backspace: 'Backspace', Delete: 'Delete',
  Enter: 'Enter', Tab: 'Tab', Escape: 'Escape', Space: ' ',
};
const KEY_TO_CODE: Readonly<Record<string, string>> = { ...Object.fromEntries(Object.entries(POSITIONAL_KEY).map(([c, k]) => [k, c])) };
const MOD_CODE: Readonly<Record<Modifier, string>> = { ctrl: 'ControlLeft', alt: 'AltLeft', shift: 'ShiftLeft', meta: 'MetaLeft', fn: 'Fn' };
const LOCATE_CHARS: readonly string[] = ['|', '\\', '~', '/', ':'];
const IGNORED_CODES = new Set(['CapsLock', 'Fn', 'ContextMenu', 'NonConvert', 'Convert', 'KanaMode', 'Lang1', 'Lang2']);

type RefStep = KeyBinding | { readonly type: 'type'; readonly text: string } | undefined;

function refActionId(r: RefStep): string | undefined {
  if (r === undefined) return undefined;
  return 'action' in r ? actionId(r.action) : 'type';
}

/** How many reference steps the trace has already matched, in order. */
function referenceProgress(refs: readonly RefStep[], trace: readonly InputEvent[]): number {
  const actions = trace.flatMap((e) => (e.type === 'chord' ? [e.action ?? ''] : []));
  let from = 0;
  let p = 0;
  for (const r of refs) {
    const id = refActionId(r);
    if (id === undefined) {
      p++;
      continue;
    }
    const idx = actions.indexOf(id, from);
    if (idx < 0) break;
    from = idx + 1;
    p++;
  }
  return p;
}

function codesForChord(c: Chord, layout: KeyboardLayoutId): string[] {
  const out = c.modifiers.map((m) => MOD_CODE[m]);
  const positional = KEY_TO_CODE[c.key];
  if (positional !== undefined) out.push(positional);
  else {
    const stroke = codeForChar(c.key, layout) ?? codeForChar(c.key.toUpperCase(), layout);
    if (stroke !== undefined) {
      out.push(stroke.code);
      if (stroke.modifiers.includes('shift') && !c.modifiers.includes('shift') && c.modifiers.length === 0) out.push('ShiftLeft');
      if (stroke.modifiers.includes('altgr')) out.push('AltRight');
    }
  }
  return out;
}

function codesForText(text: string, layout: KeyboardLayoutId): string[] {
  const out: string[] = [];
  for (const ch of text) {
    const stroke = codeForChar(ch, layout);
    if (stroke !== undefined) out.push(stroke.code);
  }
  return out;
}

function describeRef(r: RefStep, profile: DesktopProfileId): string {
  if (r === undefined) return t.inNoDefaultBinding;
  if ('action' in r) return formatChord(r.chord, profile);
  return `${t.inTypeText} “${r.text}”`;
}

/** One short sentence about the last step, plus the next expected chord in guided mode. */
function feedbackFor(s: Session, nextRef: RefStep, guided: boolean, profile: DesktopProfileId): string {
  if (s.result !== null) return s.result.outcome === 'missed' ? s.result.explanation : t.inFbDone;
  let head: string = t.inFbStart;
  let at = -1;
  for (let i = s.trace.length - 1; i >= 0; i--) {
    const e = s.trace[i];
    if (e?.type === 'chord' || e?.type === 'unbound') {
      at = i;
      break;
    }
  }
  const e = at >= 0 ? s.trace[at] : undefined;
  if (e?.type === 'unbound') head = `${t.inFbUnbound} ${formatChord(e.chord, profile)}.`;
  else if (e?.type === 'chord') {
    const a = e.action ?? '';
    const sel = s.trace.slice(at + 1).find((x) => x.type === 'selection-changed');
    if (a === 'undo') head = t.inFbUndone;
    else if (a === 'redo') head = t.inFbRedone;
    else if (a === 'type') head = t.inFbTyped;
    else if (a.startsWith('extend') || a === 'selectAll') head = sel?.type === 'selection-changed' && sel.selected.length > 0 ? `${t.inFbSelected} “${sel.selected}”.` : `${t.inNoSelection}.`;
    else if (a.startsWith('move')) head = t.inFbMoved;
    else head = `${a}.`;
  }
  if (guided && nextRef !== undefined) head += ` ${t.inFbNow} ${describeRef(nextRef, profile)}`;
  return head;
}

function describeEvent(e: InputEvent, profile: DesktopProfileId): string | null {
  switch (e.type) {
    case 'chord':
      return `${formatChord(e.chord, profile)}${e.action !== undefined ? ` → ${e.action}` : ''}`;
    case 'unbound':
      return `${formatChord(e.chord, profile)} → (unbound)`;
    case 'selection-changed':
      return e.anchor === e.focus ? `${t.inCaret} ${e.focus}` : `${t.inSelection} ${Math.min(e.anchor, e.focus)}–${Math.max(e.anchor, e.focus)} “${e.selected}”`;
    case 'text-changed':
      return `text: “${e.text}”`;
    case 'undo':
      return `undo → “${e.restored}”`;
    case 'redo':
      return `redo → “${e.restored}”`;
    case 'clipboard':
      return e.op;
    default:
      return null;
  }
}

function editorTitle(profile: DesktopProfileId): string {
  switch (profile) {
    case 'macos':
      return t.inEditorTitleMacos;
    case 'windows11':
      return t.inEditorTitleWindows11;
    case 'gnome':
      return t.inEditorTitleGnome;
    case 'kde':
      return t.inEditorTitleKde;
  }
}

export function KeyboardExercise({ scenario, profile, mode, onResult, onAssisted, compact = false, resetNonce = 0 }: KeyboardExerciseProps) {
  const app = useAppState();
  const settings = useInputSettings();
  const layout: KeyboardLayoutId = app.prefs.layout;
  const layoutDef = LAYOUTS[layout];
  const geometry: GeometryId = settings.geometry ?? layoutDef.geometry;
  const before = useMemo(() => createKeyboardScenarioState(scenario), [scenario]);

  const fresh = useCallback(
    (): Session => ({
      editor: before,
      mods: EMPTY_MODIFIERS,
      altGr: false,
      dead: null,
      trace: [],
      history: [],
      lastChord: null,
      usedSimulated: false,
      usedObserved: false,
      reported: false,
      result: null,
      focused: false,
    }),
    [before],
  );

  const [session, setSessionState] = useState<Session>(fresh);
  const ref = useRef(session);
  const setSession = useCallback((next: Session) => {
    ref.current = next;
    setSessionState(next);
  }, []);
  const [assisted, setAssisted] = useState(false);
  const [answerShown, setAnswerShown] = useState(mode === 'guided');
  const [locate, setLocate] = useState<string | null>(null);
  const [live, setLive] = useState('');
  const [banner, setBanner] = useState(false);
  const editorRef = useRef<HTMLDivElement>(null);
  const descId = useId();

  // A new scenario / variant → a fresh scene.
  useEffect(() => {
    setSession(fresh());
    setAnswerShown(mode === 'guided');
    setAssisted(false);
    setBanner(false);
  }, [fresh, resetNonce, mode, setSession]);

  useEffect(() => {
    if (!banner) return;
    const id = window.setTimeout(() => setBanner(false), 4000);
    return () => window.clearTimeout(id);
  }, [banner]);

  const evidenceOf = (s: Session): EvidenceMode => (s.usedSimulated ? 'simulated' : 'observed');

  const report = useCallback(
    (g: InputGradeResult, evidence: EvidenceMode) => {
      onResult({
        skillId: scenario.skillId,
        track: 'keyboard',
        profile,
        variantId: scenario.id,
        evidence,
        outcome: g.outcome,
        explanation: g.explanation,
        ...(g.misconception !== undefined ? { misconception: g.misconception } : {}),
        methodDemonstrated: g.methodDemonstrated,
      });
      setLive(resultAnnouncement(g));
      if (g.outcome !== 'missed') setBanner(true);
    },
    [onResult, profile, scenario],
  );

  const markAssisted = useCallback(() => {
    if (mode !== 'independent' || assisted) return;
    setAssisted(true);
    onAssisted();
  }, [assisted, mode, onAssisted]);

  /** Apply an editor step: extend the trace, snapshot for "Undo last step", auto-grade on success. */
  const commit = useCallback(
    (s: Session, r: StepResult<EditorState, InputEvent>, evidence: 'observed' | 'simulated', chord: Chord | null, patch: Partial<Session> = {}) => {
      if (r.events.length === 0) {
        setSession({ ...s, ...patch });
        return;
      }
      const trace = [...s.trace, ...r.events];
      let next: Session = {
        ...s,
        ...patch,
        editor: r.state,
        trace,
        history: [...s.history, { editor: s.editor, trace: s.trace }],
        lastChord: chord ?? s.lastChord,
        usedSimulated: s.usedSimulated || evidence === 'simulated',
        usedObserved: s.usedObserved || evidence === 'observed',
      };
      if (!next.reported && mode !== 'free') {
        const g = grade(scenario, before, next.editor, trace, { assisted, evidence: evidenceOf(next) });
        if (g.methodDemonstrated && g.resultAchieved) {
          next = { ...next, reported: true, result: g };
          report(g, evidenceOf(next));
        }
      }
      setSession(next);
    },
    [assisted, before, mode, report, scenario, setSession],
  );

  /* ------------------------------------------------------------ real keyboard (observed) */

  const isEditorFocused = (el: HTMLElement): boolean => typeof document !== 'undefined' && document.activeElement === el;

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!isEditorFocused(e.currentTarget) || e.nativeEvent.isComposing) return;
    const s = ref.current;
    if (isModifierCode(e.code)) {
      const r = pressModifier(s.mods, e.code);
      setSession({ ...s, mods: r.state, trace: [...s.trace, ...r.events] });
      return;
    }
    if (e.key === 'Dead') {
      // The browser composes the next character itself; we only display the pending dead key.
      const raw = layoutDef.keys[e.code];
      const glyph = raw !== undefined ? labelFor(e.code, layout, e.shiftKey, e.altKey && layoutDef.hasAltGr) : '◌';
      setSession({ ...s, dead: glyph });
      e.preventDefault();
      return;
    }
    const like: KeyLike = { key: e.key, code: e.code, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, metaKey: e.metaKey };
    const chord = normaliseChord(like);
    if (chord === null) return;
    const r = applyChord(s.editor, chord, profile);
    if (r.events.length > 0 && !r.events.some((ev) => ev.type === 'unbound')) e.preventDefault();
    commit(s, r, 'observed', chord, { dead: null });
  };

  const onKeyUp = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!isModifierCode(e.code)) return;
    const s = ref.current;
    const r = releaseModifier(s.mods, e.code);
    if (r.events.length === 0) return;
    setSession({ ...s, mods: r.state, trace: [...s.trace, ...r.events] });
  };

  const onBlur = () => {
    const s = ref.current;
    const r = releaseAll(s.mods);
    setSession({ ...s, mods: { ...r.state, latched: s.mods.latched }, trace: [...s.trace, ...r.events], focused: false });
  };
  const onFocus = () => setSession({ ...ref.current, focused: true });

  /* ------------------------------------------------------------ on-screen keyboard (simulated) */

  const onScreenKey = (code: string) => {
    const s = ref.current;
    if (IGNORED_CODES.has(code)) return;
    if (isModifierCode(code)) {
      if (code === 'AltRight' && layoutDef.hasAltGr && profile !== 'macos') {
        setSession({ ...s, altGr: !s.altGr });
        return;
      }
      setSession({ ...s, mods: toggleLatch(s.mods, modifierOfCode(code)) });
      return;
    }
    const active = activeModifiers(s.mods, profile);
    const shifted = active.includes('shift');
    const nonShift = active.some((m) => m !== 'shift');
    let key: string;
    let dead = s.dead;
    const positional = POSITIONAL_KEY[code];
    if (positional !== undefined) key = positional;
    else {
      const raw = layoutDef.keys[code];
      if (raw === undefined) return;
      const level = s.altGr && raw[2] !== undefined ? raw[2] : shifted ? raw[1] : raw[0];
      if (isDeadKey(level) && !nonShift) {
        setSession({ ...s, dead: level.slice(1), mods: { ...s.mods, latched: [] }, altGr: false });
        return;
      }
      if (nonShift) key = labelFor(code, layout, false, false).toLowerCase();
      else {
        key = labelFor(code, layout, shifted, s.altGr);
        if (dead !== null) {
          key = composeDeadKey(dead, key);
          dead = null;
        }
      }
    }
    const { chord, modifiers } = chordFromOnScreen(s.mods, key, profile, code);
    const r = applyChord(s.editor, chord, profile);
    commit(s, r, 'simulated', chord, { mods: modifiers, altGr: false, dead });
  };

  /* ------------------------------------------------------------ learning controls */

  const reset = () => {
    setSession({ ...fresh(), focused: ref.current.focused });
    setBanner(false);
    setLive(t.reset);
  };
  const undoStep = () => {
    const s = ref.current;
    const last = s.history[s.history.length - 1];
    if (last === undefined) return;
    setSession({ ...s, editor: last.editor, trace: last.trace, history: s.history.slice(0, -1), mods: { ...s.mods, latched: [] }, altGr: false, dead: null });
    setLive(t.undo);
  };
  const check = () => {
    const s = ref.current;
    if (s.reported && s.result !== null) {
      setLive(`${t.inAlreadyReported} ${resultAnnouncement(s.result)}`);
      return;
    }
    const g = grade(scenario, before, s.editor, s.trace, { assisted, evidence: evidenceOf(s) });
    setSession({ ...s, reported: mode !== 'free', result: g });
    if (mode !== 'free') report(g, evidenceOf(s));
    else setLive(resultAnnouncement(g));
  };
  const showAnswer = () => {
    setAnswerShown(true);
    markAssisted();
  };
  const leaveEditor = () => {
    editorRef.current?.blur();
    setLive(t.inLeftEditor);
  };

  /* ------------------------------------------------------------ derived */

  const refs = useMemo(() => keyboardReferenceChords(scenario, profile), [scenario, profile]);
  const progress = useMemo(() => referenceProgress(refs, session.trace), [refs, session.trace]);
  const nextRef: RefStep = session.reported ? undefined : refs[progress];
  const guided = mode === 'guided';
  const highlight = useMemo(() => {
    if (!guided || nextRef === undefined) return new Set<string>();
    return new Set('action' in nextRef ? codesForChord(nextRef.chord, layout) : codesForText(nextRef.text, layout));
  }, [guided, nextRef, layout]);
  const locateStroke = locate !== null ? codeForChar(locate, layout) : undefined;
  const locateCodes = useMemo(() => {
    const set = new Set<string>();
    if (locateStroke === undefined) return set;
    set.add(locateStroke.code);
    if (locateStroke.modifiers.includes('shift')) set.add('ShiftLeft');
    if (locateStroke.modifiers.includes('altgr')) set.add('AltRight');
    return set;
  }, [locateStroke]);

  const { editor, mods } = session;
  const [selA, selB] = selectionRange(editor);
  const hasSel = selA !== selB;
  const caret = <span className={kb.caret} aria-hidden="true" />;
  const activeMods = activeModifiers(mods, profile);
  const stepLines = useMemo(() => session.trace.flatMap((e) => { const d = describeEvent(e, profile); return d === null ? [] : [d]; }), [session.trace, profile]);
  const evidence = evidenceOf(session);
  const feedback = feedbackFor(session, nextRef, guided, profile);

  const describeLocate = (): string => {
    if (locate === null) return '';
    if (locateStroke === undefined) return `“${locate}” ${t.inNotOnLayout}`;
    const keyLabel = layoutDef.keys[locateStroke.code] !== undefined ? labelFor(locateStroke.code, layout) : modifierKeyLabel(locateStroke.code, profile);
    const mods = locateStroke.modifiers.map((m) => (m === 'shift' ? 'Shift' : modifierKeyLabel('AltRight', profile))).join(' + ');
    return `“${locate}” ${t.inKeyIs} ${keyLabel}${mods ? ` ${t.inWith} ${mods}` : ''}${locateStroke.deadKey ? ` (${t.inDeadKey})` : ''}.`;
  };

  return (
    <section className={`${styles.exercise} ${compact ? styles.compact : ''}`} aria-label={scenario.title} data-destination="input">
      <LiveRegion message={live} />
      <SuccessBanner show={banner}>{t.inSuccessBanner}</SuccessBanner>

      <Panel>
        <p className={styles.goalLine} data-goal-line>
          {scenario.title}
          <small>{modeNote(mode).split(':')[0]}</small>
        </p>
        <Disclosure summary={t.more}>
          <p>{scenario.instruction}</p>
          <p className={styles.muted}>{modeNote(mode)}</p>
          {scenario.confusion && mode === 'guided' && <p className={styles.muted}>{t.inConfusion}: {scenario.confusion}</p>}
          <p className={styles.muted}>{t.inCombinedNote}</p>
        </Disclosure>
      </Panel>

      <div className={styles.twoCol}>
        <div className={styles.col}>
          <div className={kb.window}>
            <div className={kb.titleBar} data-platform={profile}>
              <span className={kb.dots} aria-hidden="true"><i /><i /><i /></span>
              <span className={kb.title}>{editorTitle(profile)}</span>
            </div>
            <div
              ref={editorRef}
              role="textbox"
              aria-multiline="false"
              aria-label={t.inEditorLabel}
              aria-describedby={descId}
              tabIndex={0}
              className={kb.textbox}
              data-platform={profile}
              data-focused={session.focused}
              onKeyDown={onKeyDown}
              onKeyUp={onKeyUp}
              onBlur={onBlur}
              onFocus={onFocus}
            >
              {hasSel ? (
                <>
                  {editor.text.slice(0, selA)}
                  {editor.focus < editor.anchor && caret}
                  <mark className={kb.selection}>{editor.text.slice(selA, selB)}</mark>
                  {editor.focus >= editor.anchor && caret}
                  {editor.text.slice(selB)}
                </>
              ) : (
                <>
                  {editor.text.slice(0, editor.focus)}
                  {caret}
                  {editor.text.slice(editor.focus)}
                </>
              )}
            </div>
            <div className={kb.statusBar}>
              <span className={kb.practiceState} data-on={session.focused}>{session.focused ? t.inPracticeOn : t.inPracticeOff}</span>
              <span>{t.inCaret} {editor.focus} · {hasSel ? `${t.inSelection} ${selA}–${selB}` : t.inNoSelection} · {evidenceLabelOf(evidence)}</span>
            </div>
          </div>
          <p id={descId} className="visually-hidden">
            {t.inCaret} {t.inPosition} {editor.focus}. {hasSel ? `${t.inSelection}: “${editor.text.slice(selA, selB)}”` : t.inNoSelection}. {t.inEditorHint}
          </p>

          <FeedbackLine text={feedback} />

          <div className={styles.controls} aria-label={t.inLearningControls}>
            <Button onClick={leaveEditor}>{t.inLeaveEditor}</Button>
            <Button onClick={reset}>{t.reset}</Button>
            <Button onClick={undoStep} disabled={session.history.length === 0}>{t.undo}</Button>
            <Button variant="primary" onClick={check}>{t.inCheckAttempt}</Button>
            {!answerShown && <Button onClick={showAnswer}>{t.showAnswer}</Button>}
            {answerShown && mode !== 'guided' && <Button variant="ghost" onClick={() => setAnswerShown(false)}>{t.hideAnswer}</Button>}
          </div>
          {assisted && <p className={styles.muted}>{t.assistedNote}</p>}

          {session.result && <ResultPanel result={session.result} evidence={evidence} />}
        </div>

        <div className={styles.col}>
          <Panel title={t.inKeysReadout} as="aside">
            <dl className={kb.readout}>
              <div>
                <dt>{t.inLastChord}</dt>
                <dd>{session.lastChord ? formatChord(session.lastChord, profile) : t.inNoChord}</dd>
              </div>
              <div>
                <dt>{t.inHeldModifiers}</dt>
                <dd>
                  {mods.held.length === 0 && mods.latched.length === 0 && !session.altGr ? t.inNoneHeld : null}
                  {mods.held.map((c) => (
                    <span key={c} className={kb.chip}>{modifierKeyLabel(c, profile)}</span>
                  ))}
                  {mods.latched.map((m) => (
                    <span key={m} className={`${kb.chip} ${kb.chipLatched}`}>{modifierLabel(m, profile)} ({t.inLatched})</span>
                  ))}
                  {session.altGr && <span className={`${kb.chip} ${kb.chipLatched}`}>AltGr ({t.inLatched})</span>}
                </dd>
              </div>
              <div>
                <dt>{t.inUndoDepth}</dt>
                <dd>{editor.undo.length} {t.inEntries} · {t.inRedoDepth} {editor.redo.length}</dd>
              </div>
              <div>
                <dt>{t.inSelection}</dt>
                <dd>{hasSel ? `${selA}–${selB} “${editor.text.slice(selA, selB)}”` : t.inNoSelection}</dd>
              </div>
            </dl>
            {session.dead !== null && <p className={styles.muted}>{t.inDeadKeyPending} <kbd>{session.dead}</kbd></p>}
          </Panel>

          {(guided || answerShown) && (
            <Panel title={guided ? t.inExpectedNext : t.inReferenceSteps} tone="feedback" as="aside">
              {guided && nextRef !== undefined && <p className={styles.nextChord}><kbd>{'action' in nextRef ? formatChord(nextRef.chord, profile) : `${t.inTypeText} “${nextRef.text}”`}</kbd></p>}
              <ol className={styles.refList}>
                {refs.map((r, i) => (
                  <li key={i} aria-current={guided && i === progress && !session.reported ? 'step' : undefined} className={i < progress ? styles.done : ''} title={r !== undefined && 'action' in r ? r.outcome : undefined}>
                    {i < progress ? '✓ ' : ''}{describeRef(r, profile)}
                  </li>
                ))}
              </ol>
            </Panel>
          )}
        </div>
      </div>

      <Panel title={`${t.inOnScreenKeyboard} · ${layoutDef.name}`}>
        <OnScreenKeyboard geometry={geometry} layout={layout} profile={profile} mods={mods} altGr={session.altGr} highlight={highlight} locate={locateCodes} onKey={onScreenKey} />
        <div className={kb.whereRow} role="group" aria-label={`${t.inWhereIs} … ${t.inOnThisLayout}`}>
          <span>{t.inWhereIs}</span>
          {LOCATE_CHARS.map((ch) => (
            <Button key={ch} className={kb.whereBtn} aria-pressed={locate === ch} onClick={() => setLocate(locate === ch ? null : ch)}>
              {ch}
            </Button>
          ))}
          <span>{t.inOnThisLayout}</span>
        </div>
        {locate !== null && <p className={styles.nextChord}>{describeLocate()}</p>}
        <Disclosure summary={t.more}>
          <p className={styles.muted}>
            {t.inOnScreenHint} {guided ? t.inHighlightLegend : ''} {locate !== null ? t.inLocateLegend : ''}
          </p>
          <p className={styles.muted}>
            <strong>{t.inLayoutNote}.</strong> {layoutDef.note}
          </p>
        </Disclosure>
      </Panel>

      <StepList lines={stepLines} />
      <span className="visually-hidden">{activeMods.map((m) => modifierLabel(m, profile)).join(' ')}</span>
    </section>
  );
}
