/**
 * Trackpad exercise: a large SVG trackpad (demonstration + simulated input) beside a miniature
 * desktop (observed input). Three evidence modes stay distinct: simulated gesture, observed action,
 * try on your device (self-report). One ordered trace of DesktopEvents feeds grading.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_OPTIONS,
  applyGesture,
  createTrackpadScenarioState,
  fingerKeyframes,
  gestureByIntent,
  grade,
  trackpadReference,
  type DesktopEvent,
  type DesktopProfileOptions,
  type DesktopState,
  type FingerAnimation,
  type Gesture,
  type GestureBinding,
  type GestureIntent,
  type GestureShape,
  type InputGradeResult,
  type SwipeDirection,
  type TrackpadScenario,
} from '@/engine/input';
import type { BindingStatus } from '@/engine/input';
import type { DesktopProfileId, EvidenceMode } from '@/engine/shared/types';
import { t } from '@/content/ui/strings.en';
import type { ExerciseProps } from '../state/contracts';
import { Button } from '../common/Button';
import { Panel } from '../common/Panel';
import { Disclosure } from '../common/Disclosure';
import { LiveRegion } from '../common/LiveRegion';
import { VerificationBadge } from '../common/VerificationBadge';
import { MiniDesktop } from './MiniDesktop';
import { DemoControls, TrackpadSurface, prefersReducedMotion, useDemoPlayer, type PadInput } from './TrackpadSurface';
import { FeedbackLine, ResultPanel, StepList, SuccessBanner, evidenceLabelOf, modeNote, resultAnnouncement } from './shared';

/** One short sentence about the last step, plus the next expected gesture in guided mode. */
function feedbackFor(s: Session, next: Gesture | undefined, guided: boolean, binding: GestureBinding | undefined): string {
  if (s.result !== null) return s.result.outcome === 'missed' ? s.result.explanation : t.inFbDone;
  const title = (id: string) => s.desktop.windows.find((w) => w.id === id)?.title ?? id;
  const label = (wid: string, iid: string) => s.desktop.windows.find((w) => w.id === wid)?.items?.find((i) => i.id === iid)?.label ?? iid;
  let head: string = t.inFbStart;
  const meaningful = [...s.trace].reverse().find((e) => e.type !== 'pointer-moved') ?? s.trace[s.trace.length - 1];
  if (meaningful !== undefined) {
    switch (meaningful.type) {
      case 'overview-opened':
        head = t.inFbOverview;
        break;
      case 'overview-closed':
        head = t.inFbOverviewClosed;
        break;
      case 'window-chosen':
        head = `${t.inFbChose} “${title(meaningful.windowId)}”.`;
        break;
      case 'window-focused':
        head = `${t.inFbFocused} “${title(meaningful.windowId)}”.`;
        break;
      case 'scrolled':
        head = t.inFbScrolled;
        break;
      case 'item-selected':
        head = `${t.inFbSelected} “${label(meaningful.windowId, meaningful.itemId)}”.`;
        break;
      case 'context-menu':
        head = t.inFbMenu;
        break;
      case 'workspace-changed':
        head = t.inFbWorkspace;
        break;
      case 'zoomed':
        head = t.inFbZoomed;
        break;
      case 'pointer-moved':
        head = t.inFbPointer;
        break;
      case 'unsupported':
        head = `${t.inGestureNotAvailable} ${meaningful.reason}.`;
        break;
      default:
        head = `${meaningful.type}.`;
    }
  }
  if (guided && next !== undefined) head += ` ${t.inFbNow} ${describeGesture(next, s.desktop, binding)}`;
  return head;
}
import styles from './Input.module.css';
import pad from './Trackpad.module.css';

export type TrackpadExerciseProps = Omit<ExerciseProps, 'profile'> & {
  scenario: TrackpadScenario;
  profile: DesktopProfileId;
};

interface Snapshot {
  readonly desktop: DesktopState;
  readonly trace: readonly DesktopEvent[];
}

interface Session {
  readonly desktop: DesktopState;
  readonly trace: readonly DesktopEvent[];
  readonly history: readonly Snapshot[];
  readonly usedSimulated: boolean;
  readonly usedObserved: boolean;
  readonly reported: boolean;
  readonly result: InputGradeResult | null;
}

type Fingers = 1 | 2 | 3 | 4;
const DIRS: readonly SwipeDirection[] = ['up', 'left', 'right', 'down'];
const VEC: Readonly<Record<SwipeDirection, { x: number; y: number }>> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

function intentOf(s: TrackpadScenario): GestureIntent {
  switch (s.goal.kind) {
    case 'overview-choose':
      return 'overview';
    case 'scroll-select':
      return 'scroll';
    case 'context-menu':
      return 'secondary-click';
  }
}

function matches(g: Gesture, e: DesktopEvent): boolean {
  switch (g.type) {
    case 'pointTo':
    case 'pointToItem':
      return e.type === 'pointer-moved';
    case 'tap':
      return e.type === 'item-selected' || e.type === 'window-focused' || e.type === 'window-chosen';
    case 'doubleTap':
      return e.type === 'item-opened';
    case 'secondaryTap':
      return e.type === 'context-menu';
    case 'scroll':
      return e.type === 'scrolled' && (e.from.y !== e.to.y || e.from.x !== e.to.x);
    case 'pinch':
      return e.type === 'zoomed';
    case 'swipe':
      return g.direction === 'up' ? e.type === 'overview-opened' : g.direction === 'down' ? e.type === 'overview-closed' : e.type === 'workspace-changed';
    case 'keyboardOverview':
      return e.type === 'overview-opened';
    case 'chooseWindow':
      return e.type === 'window-chosen' && e.windowId === g.id;
    case 'switchWorkspace':
      return e.type === 'workspace-changed';
    default:
      return false;
  }
}

function referenceProgress(refs: readonly Gesture[], trace: readonly DesktopEvent[]): number {
  let from = 0;
  let p = 0;
  for (const g of refs) {
    let found = -1;
    for (let i = from; i < trace.length; i++) {
      const e = trace[i];
      if (e !== undefined && matches(g, e)) {
        found = i;
        break;
      }
    }
    if (found < 0) break;
    from = found + 1;
    p++;
  }
  return p;
}

function shapeOf(g: Gesture): GestureShape | null {
  switch (g.type) {
    case 'swipe':
      return { kind: 'swipe', fingers: g.fingers, direction: g.direction };
    case 'scroll':
      return { kind: 'scroll', fingers: 2, direction: Math.abs(g.dy) >= Math.abs(g.dx) ? (g.dy < 0 ? 'up' : 'down') : g.dx < 0 ? 'left' : 'right' };
    case 'tap':
    case 'chooseWindow':
      return { kind: 'tap', fingers: 1 };
    case 'doubleTap':
      return { kind: 'double-tap', fingers: 1 };
    case 'secondaryTap':
      return { kind: 'tap', fingers: 2 };
    case 'pinch':
      return g.scale < 1 ? { kind: 'pinch', fingers: 2 } : { kind: 'spread', fingers: 2 };
    default:
      return null;
  }
}

function fingersWord(n: number): string {
  return `${n} ${n > 1 ? t.inFingers : t.inFinger}`;
}

function dirWord(d: SwipeDirection): string {
  return { up: t.inUp, down: t.inDown, left: t.inLeft, right: t.inRight }[d];
}

function statusLabel(s: BindingStatus): string {
  return { default: t.inStatusDefault, optional: t.inStatusOptional, remapped: t.inStatusRemapped, unsupported: t.inStatusUnsupported, unknown: t.inStatusUnknown }[s];
}

function describeGesture(g: Gesture, s: DesktopState, binding: GestureBinding | undefined): string {
  switch (g.type) {
    case 'swipe':
      return `${t.inSwipe} ${dirWord(g.direction)} (${fingersWord(g.fingers)})`;
    case 'scroll':
      return `${t.inScroll} ${dirWord(shapeOf(g)?.kind === 'scroll' ? (Math.abs(g.dy) >= Math.abs(g.dx) ? (g.dy < 0 ? 'up' : 'down') : g.dx < 0 ? 'left' : 'right') : 'down')} (${fingersWord(2)})`;
    case 'tap':
      return t.inTap;
    case 'doubleTap':
      return t.inDoubleTap;
    case 'secondaryTap':
      return t.inSecondaryTap;
    case 'pinch':
      return g.scale < 1 ? t.inPinch : t.inSpread;
    case 'keyboardOverview':
      return `${t.inKeyboardEquivalent}: ${binding?.keyboardEquivalent ?? '—'}`;
    case 'chooseWindow':
      return `${t.inChooseWindow}: ${s.windows.find((w) => w.id === g.id)?.title ?? g.id}`;
    case 'pointTo':
      return t.inPointHint;
    case 'pointToItem':
      return `${t.inPointTo} “${s.windows.find((w) => w.id === g.windowId)?.items?.find((i) => i.id === g.itemId)?.label ?? g.itemId}”`;
    case 'switchWorkspace':
      return g.delta > 0 ? t.inNextWorkspace : t.inPrevWorkspace;
    default:
      return g.type;
  }
}

function describeEvent(e: DesktopEvent, s: DesktopState): string | null {
  const title = (id: string) => s.windows.find((w) => w.id === id)?.title ?? id;
  switch (e.type) {
    case 'overview-opened':
      return `overview opened (${e.kind}): ${e.windows.map(title).join(', ')}`;
    case 'overview-closed':
      return 'overview closed';
    case 'window-chosen':
      return `window chosen: ${title(e.windowId)}`;
    case 'window-focused':
      return `focus: ${title(e.windowId)}`;
    case 'scrolled':
      return `scrolled ${title(e.windowId)}: ${e.from.y} → ${e.to.y}`;
    case 'zoomed':
      return `zoom ${title(e.windowId)}: ${e.from} → ${e.to}`;
    case 'item-selected':
      return `selected ${e.itemId} in ${title(e.windowId)}`;
    case 'item-opened':
      return `opened ${e.itemId}`;
    case 'context-menu':
      return `context menu on ${e.itemId}: ${e.items.join(', ')}`;
    case 'context-menu-closed':
      return 'context menu closed';
    case 'workspace-changed':
      return `workspace ${e.from + 1} → ${e.to + 1}`;
    case 'drag-started':
      return `drag started: ${e.itemId}`;
    case 'drag-dropped':
      return `dropped ${e.itemId} into ${title(e.to)}`;
    case 'drag-cancelled':
      return `drag cancelled`;
    case 'unsupported':
      return `${t.inUnsupportedGesture} ${e.reason}`;
    default:
      return null;
  }
}

export function TrackpadExercise({ scenario, profile, mode, onResult, onAssisted, compact = false, resetNonce = 0 }: TrackpadExerciseProps) {
  const before = useMemo(() => createTrackpadScenarioState(scenario), [scenario]);
  const fresh = useCallback(
    (): Session => ({ desktop: before, trace: [], history: [], usedSimulated: false, usedObserved: false, reported: false, result: null }),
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
  const [fingers, setFingers] = useState<Fingers>(3);
  const [natural, setNatural] = useState<boolean>(DEFAULT_OPTIONS[profile].naturalScrolling);
  const [mcFingers, setMcFingers] = useState<3 | 4>(DEFAULT_OPTIONS[profile].missionControlFingers);
  const [live, setLive] = useState('');
  const [banner, setBanner] = useState(false);
  const reducedMotion = useMemo(() => prefersReducedMotion(), []);

  useEffect(() => {
    setSession(fresh());
    setAnswerShown(mode === 'guided');
    setAssisted(false);
    setBanner(false);
  }, [fresh, resetNonce, mode, setSession]);
  useEffect(() => {
    setNatural(DEFAULT_OPTIONS[profile].naturalScrolling);
    setMcFingers(DEFAULT_OPTIONS[profile].missionControlFingers);
  }, [profile]);
  useEffect(() => {
    if (!banner) return;
    const id = window.setTimeout(() => setBanner(false), 4000);
    return () => window.clearTimeout(id);
  }, [banner]);

  const options: DesktopProfileOptions = useMemo(() => ({ missionControlFingers: mcFingers, naturalScrolling: natural }), [mcFingers, natural]);
  const intent = intentOf(scenario);
  const binding = gestureByIntent(profile, intent);
  const evidenceOf = (s: Session): EvidenceMode => (s.usedSimulated ? 'simulated' : 'observed');

  const report = useCallback(
    (g: InputGradeResult, evidence: EvidenceMode) => {
      onResult({
        skillId: scenario.skillId,
        track: 'trackpad',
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

  const apply = useCallback(
    (gesture: Gesture, evidence: EvidenceMode) => {
      const s = ref.current;
      const r = applyGesture(s.desktop, gesture, profile, options);
      if (r.events.length === 0) return;
      const trace = [...s.trace, ...r.events];
      let next: Session = {
        ...s,
        desktop: r.state,
        trace,
        history: [...s.history, { desktop: s.desktop, trace: s.trace }],
        usedSimulated: s.usedSimulated || evidence === 'simulated',
        usedObserved: s.usedObserved || evidence === 'observed',
      };
      const unsupported = r.events.find((e) => e.type === 'unsupported');
      if (unsupported !== undefined && unsupported.type === 'unsupported') setLive(`${t.inGestureNotAvailable} ${unsupported.reason}`);
      if (!next.reported && mode !== 'free') {
        const g = grade(scenario, before, next.desktop, trace, { assisted, evidence: evidenceOf(next) });
        if (g.methodDemonstrated && g.resultAchieved) {
          next = { ...next, reported: true, result: g };
          report(g, evidenceOf(next));
        }
      }
      setSession(next);
    },
    [assisted, before, mode, options, profile, report, scenario, setSession],
  );

  /* ------------------------------------------------------------ pad input */

  const onPad = (input: PadInput) => {
    const s = ref.current;
    if (input.kind === 'touch') {
      if (fingers === 1) apply({ type: 'tap' }, 'simulated');
      else if (fingers === 2) apply({ type: 'secondaryTap', method: 'two-finger-tap' }, 'simulated');
      else setLive(`${t.inSwipe}: ${t.inDragHint}`);
      return;
    }
    const dom: SwipeDirection = Math.abs(input.dx) >= Math.abs(input.dy) ? (input.dx < 0 ? 'left' : 'right') : input.dy < 0 ? 'up' : 'down';
    if (fingers >= 3) apply({ type: 'swipe', fingers: fingers as 3 | 4, direction: dom }, 'simulated');
    else if (fingers === 2) apply({ type: 'scroll', dx: Math.round(input.dx * 1000), dy: Math.round(input.dy * 700), natural }, 'simulated');
    else {
      const x = s.desktop.pointer.x + input.dx * 1000;
      const y = s.desktop.pointer.y + input.dy * 700;
      apply(s.desktop.drag !== null ? { type: 'dragMove', x, y } : { type: 'pointTo', x, y }, 'simulated');
    }
  };

  const onDirection = (d: SwipeDirection) => {
    const s = ref.current;
    const v = VEC[d];
    if (fingers >= 3) apply({ type: 'swipe', fingers: fingers as 3 | 4, direction: d }, 'simulated');
    else if (fingers === 2) apply({ type: 'scroll', dx: v.x * 120, dy: v.y * 120, natural }, 'simulated');
    else {
      const x = s.desktop.pointer.x + v.x * 120;
      const y = s.desktop.pointer.y + v.y * 120;
      apply(s.desktop.drag !== null ? { type: 'dragMove', x, y } : { type: 'pointTo', x, y }, 'simulated');
    }
  };

  /* ------------------------------------------------------------ learning controls */

  const reset = () => {
    setSession(fresh());
    setBanner(false);
    setLive(t.reset);
  };
  const undoStep = () => {
    const s = ref.current;
    const last = s.history[s.history.length - 1];
    if (last === undefined) return;
    setSession({ ...s, desktop: last.desktop, trace: last.trace, history: s.history.slice(0, -1) });
    setLive(t.undo);
  };
  const check = () => {
    const s = ref.current;
    if (s.reported && s.result !== null) {
      setLive(`${t.inAlreadyReported} ${resultAnnouncement(s.result)}`);
      return;
    }
    const g = grade(scenario, before, s.desktop, s.trace, { assisted, evidence: evidenceOf(s) });
    setSession({ ...s, reported: mode !== 'free', result: g });
    if (mode !== 'free') report(g, evidenceOf(s));
    else setLive(resultAnnouncement(g));
  };
  const showAnswer = () => {
    setAnswerShown(true);
    markAssisted();
  };
  const selfReport = (worked: boolean) => {
    const outcome = worked ? (assisted ? 'assisted' : 'success') : 'missed';
    onResult({
      skillId: scenario.skillId,
      track: 'trackpad',
      profile,
      variantId: scenario.id,
      evidence: 'self-report',
      outcome,
      explanation: `${worked ? t.inSelfYesExplain : t.inSelfNoExplain} ${t.inSelfReported}`,
    });
    setLive(`${worked ? t.inSelfYesExplain : t.inSelfNoExplain} ${t.inSelfReported}`);
  };

  /* ------------------------------------------------------------ derived */

  const refs = useMemo(() => trackpadReference(scenario, profile, options), [scenario, profile, options]);
  const progress = useMemo(() => referenceProgress(refs, session.trace), [refs, session.trace]);
  const guided = mode === 'guided';
  const nextGesture: Gesture | undefined = session.reported ? undefined : refs[progress];
  const demoShape = guided && nextGesture !== undefined ? shapeOf(nextGesture) : null;
  const demoKey = demoShape === null ? '' : JSON.stringify(demoShape);
  const anim: FingerAnimation | null = useMemo(() => (demoKey === '' ? null : fingerKeyframes(JSON.parse(demoKey) as GestureShape)), [demoKey]);
  const player = useDemoPlayer(anim, reducedMotion);
  useEffect(() => {
    if (anim !== null && !reducedMotion) player.play();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anim]);

  const expectedWindowId = guided && nextGesture?.type === 'chooseWindow' ? nextGesture.id : undefined;
  const targetItem = guided && (scenario.goal.kind === 'scroll-select' || scenario.goal.kind === 'context-menu') ? { windowId: scenario.goal.windowId, itemId: scenario.goal.itemId } : undefined;
  const nextIs = (pred: (g: Gesture) => boolean): boolean => guided && nextGesture !== undefined && pred(nextGesture);
  const hl = (on: boolean): string => (on ? (pad.nextGesture ?? '') : '');

  const stepLines = useMemo(() => session.trace.flatMap((e) => { const d = describeEvent(e, session.desktop); return d === null ? [] : [d]; }), [session.trace, session.desktop]);
  const evidence = evidenceOf(session);
  const verb = fingers >= 3 ? t.inSwipe : fingers === 2 ? t.inScroll : t.inMovePointer;
  const { desktop } = session;
  const selectedLabel = desktop.selection ? `${desktop.windows.find((w) => w.id === desktop.selection?.windowId)?.items?.find((i) => i.id === desktop.selection?.itemId)?.label ?? desktop.selection.itemId} (${desktop.windows.find((w) => w.id === desktop.selection?.windowId)?.title ?? ''})` : '—';
  const kbEquivalentGesture: Gesture | null = intent === 'overview' ? { type: 'keyboardOverview' } : intent === 'secondary-click' ? { type: 'secondaryTap', method: 'keyboard' } : null;
  const feedback = feedbackFor(session, nextGesture, guided, binding);

  return (
    <section className={`${styles.exercise} ${compact ? styles.compact : ''}`} aria-label={scenario.title} data-destination="input">
      <LiveRegion message={live} />
      <SuccessBanner show={banner}>{t.inSuccessBanner}</SuccessBanner>

      <Panel>
        <p className={styles.goalLine} data-goal-line>
          {scenario.title}
          <small>{modeNote(mode).split(':')[0]}</small>
        </p>
        <FeedbackLine text={feedback} />
        <Disclosure summary={t.more}>
          <p>{scenario.instruction}</p>
          <p className={styles.muted}>{modeNote(mode)}</p>
          {scenario.confusion && guided && <p className={styles.muted}>{t.inConfusion}: {scenario.confusion}</p>}
          {(guided || answerShown) && (
            <ol className={styles.refList} aria-label={t.inReferenceSteps}>
              {refs.map((g, i) => (
                <li key={i} aria-current={guided && i === progress && !session.reported ? 'step' : undefined} className={i < progress ? styles.done : ''}>
                  {i < progress ? '✓ ' : ''}{describeGesture(g, desktop, binding)}
                </li>
              ))}
            </ol>
          )}
        </Disclosure>
      </Panel>

      <div className={`${styles.padGrid} ${compact ? styles.compact : ''}`}>
        <div className={styles.col}>
          <Panel title={t.inSimulatedGesture} as="section">
            <TrackpadSurface anim={anim} demoContacts={player.contacts} demoPressing={player.pressing} fingers={fingers} onInput={onPad} />
            {anim !== null ? (
              <>
                <DemoControls player={player} reducedMotion={reducedMotion} />
                {player.stepLabel !== null && <p className={pad.frameLabel} aria-live="polite">{player.stepLabel}</p>}
              </>
            ) : (
              guided && <p className={styles.muted}>{t.inNoDemo}</p>
            )}
            <div className={pad.fingerRow} role="group" aria-label={t.inFingerSelector}>
              <span>{t.inFingerSelector}:</span>
              {([1, 2, 3, 4] as Fingers[]).map((n) => (
                <Button key={n} className={`${pad.fingerBtn} ${hl(nextIs((g) => (g.type === 'swipe' && g.fingers === n) || (g.type === 'scroll' && n === 2) || (g.type === 'secondaryTap' && n === 2)))}`} aria-pressed={fingers === n} onClick={() => setFingers(n)}>
                  {n}
                </Button>
              ))}
            </div>
            <div className={pad.dirGrid} role="group" aria-label={`${verb} (${fingersWord(fingers)})`}>
              {DIRS.map((d) => (
                <Button key={d} className={hl(nextIs((g) => (g.type === 'swipe' && g.direction === d && g.fingers === fingers) || (g.type === 'scroll' && fingers === 2 && shapeOf(g)?.kind === 'scroll' && (shapeOf(g) as { direction: SwipeDirection }).direction === d)))} onClick={() => onDirection(d)}>
                  {verb} {dirWord(d)} ({fingersWord(fingers)})
                </Button>
              ))}
            </div>
            <div className={pad.gestureGrid}>
              <Button className={hl(nextIs((g) => g.type === 'tap'))} onClick={() => apply({ type: 'tap' }, 'simulated')}>{t.inTap}</Button>
              <Button className={hl(nextIs((g) => g.type === 'doubleTap'))} onClick={() => apply({ type: 'doubleTap' }, 'simulated')}>{t.inDoubleTap}</Button>
              <Button className={hl(nextIs((g) => g.type === 'secondaryTap'))} onClick={() => apply({ type: 'secondaryTap', method: 'two-finger-tap' }, 'simulated')}>{t.inSecondaryTap}</Button>
              <Button onClick={() => apply({ type: 'pinch', scale: 0.8 }, 'simulated')}>{t.inPinch}</Button>
              <Button onClick={() => apply({ type: 'pinch', scale: 1.25 }, 'simulated')}>{t.inSpread}</Button>
              <Button onClick={() => apply({ type: 'escape' }, 'simulated')}>{t.inEscape}</Button>
              {kbEquivalentGesture !== null && binding?.keyboardEquivalent !== undefined && (
                <Button className={hl(nextIs((g) => g.type === 'keyboardOverview'))} onClick={() => apply(kbEquivalentGesture, 'simulated')}>
                  {t.inKeyboardEquivalent}: {binding.keyboardEquivalent}
                </Button>
              )}
              {desktop.workspaceCount > 1 && (
                <>
                  <Button className={hl(nextIs((g) => g.type === 'switchWorkspace' && g.delta > 0))} onClick={() => apply({ type: 'switchWorkspace', delta: 1 }, 'simulated')}>{t.inNextWorkspace}</Button>
                  <Button onClick={() => apply({ type: 'switchWorkspace', delta: -1 }, 'simulated')}>{t.inPrevWorkspace}</Button>
                </>
              )}
              {desktop.selection !== null && desktop.drag === null && (
                <Button onClick={() => apply({ type: 'pointToItem', windowId: desktop.selection!.windowId, itemId: desktop.selection!.itemId }, 'simulated')}>{t.inPointTo} “{selectedLabel}”</Button>
              )}
              {desktop.selection !== null && desktop.drag === null && <Button onClick={() => apply({ type: 'dragStart', itemId: desktop.selection!.itemId }, 'simulated')}>{t.inStartDrag}</Button>}
              {desktop.drag !== null && <Button onClick={() => apply({ type: 'dragEnd' }, 'simulated')}>{t.inDrop}</Button>}
              {desktop.drag !== null && <Button onClick={() => apply({ type: 'dragCancel' }, 'simulated')}>{t.inCancelDrag}</Button>}
            </div>
            <Disclosure summary={t.inSettings}>
              <div className={pad.toggleRow}>
                <fieldset className={pad.toggleRow} style={{ border: 0, padding: 0, margin: 0 }}>
                  <legend className={styles.muted}>{t.inScrollDirection}</legend>
                  <label>
                    <input type="radio" name={`natural-${scenario.id}`} checked={natural} onChange={() => setNatural(true)} /> {t.inNatural}
                  </label>
                  <label>
                    <input type="radio" name={`natural-${scenario.id}`} checked={!natural} onChange={() => setNatural(false)} /> {t.inReversed}
                  </label>
                </fieldset>
                {profile === 'macos' && (
                  <label>
                    {t.inMissionControlFingers}{' '}
                    <select value={mcFingers} onChange={(e) => setMcFingers(e.target.value === '4' ? 4 : 3)}>
                      <option value="3">3</option>
                      <option value="4">4</option>
                    </select>
                  </label>
                )}
              </div>
              <p className={styles.muted}>{t.inEvidenceSimulatedHint}</p>
              <p className={styles.muted}>{t.inDragHint}</p>
            </Disclosure>
          </Panel>
        </div>

        <div className={styles.col}>
          <Panel title={t.inObservedAction} as="section">
            <MiniDesktop state={desktop} profile={profile} options={options} expectedWindowId={expectedWindowId} targetItem={targetItem} onGesture={apply} />
            <ul className={pad.stateList} aria-label={t.inDesktopState}>
              <li><strong>{t.inWorkspace}:</strong> {desktop.workspace + 1} / {desktop.workspaceCount}</li>
              <li><strong>{t.inActive}:</strong> {desktop.windows.find((w) => w.id === desktop.focusedWindowId)?.title ?? '—'}</li>
              <li><strong>{t.inSelected}:</strong> {selectedLabel}</li>
              <li><strong>{t.inContextMenu}:</strong> {desktop.contextMenu ? desktop.contextMenu.items.join(', ') : '—'}</li>
              <li><strong>{t.inPointer}:</strong> {Math.round(desktop.pointer.x)}, {Math.round(desktop.pointer.y)}</li>
              {desktop.overview && <li><strong>{t.inOverviewOpen}</strong></li>}
            </ul>
            <Disclosure summary={t.more}>
              <p className={styles.muted}>{t.inEvidenceObservedHint}</p>
              <p className={styles.muted}>{t.inWheelNote}</p>
            </Disclosure>
          </Panel>
        </div>
      </div>

      <div className={styles.twoCol}>
        <div className={styles.col}>
          {binding !== undefined && (
            <Panel title={t.inGestureCard} as="aside">
              <p>
                <strong>
                  {binding.gesture.kind === 'swipe' || binding.gesture.kind === 'scroll' || binding.gesture.kind === 'drag'
                    ? `${binding.gesture.kind} ${dirWord(binding.gesture.direction)} · ${fingersWord(profile === 'macos' && intent === 'overview' ? mcFingers : binding.gesture.fingers)}`
                    : `${binding.gesture.kind} · ${fingersWord(binding.gesture.fingers)}`}
                </strong>
              </p>
              <p className={pad.meta}>
                <span className={pad.statusPill} data-status={binding.status}>{statusLabel(binding.status)}</span> <VerificationBadge status={binding.verification} />
                {binding.keyboardEquivalent && <span>{t.inKeyboardEquivalent}: <kbd>{binding.keyboardEquivalent}</kbd></span>}
              </p>
              {profile === 'kde' && (binding.status === 'unknown' || binding.status === 'unsupported') && <p><strong>{t.inKdeUnknown}</strong></p>}
              <Disclosure summary={t.resultWhy}>
                <dl className={pad.metaList}>
                  <dt>{t.inOutcome}</dt>
                  <dd>{binding.outcome}</dd>
                  {binding.rationale && (
                    <>
                      <dt>{t.refIdea}</dt>
                      <dd>{binding.rationale}</dd>
                    </>
                  )}
                  {binding.settingsPath && (
                    <>
                      <dt>{t.inSettingsPath}</dt>
                      <dd>{binding.settingsPath}</dd>
                    </>
                  )}
                  {binding.requires && (
                    <>
                      <dt>{t.inRequires}</dt>
                      <dd>{binding.requires}</dd>
                    </>
                  )}
                  {binding.confusion && (
                    <>
                      <dt>{t.inConfusion}</dt>
                      <dd>{binding.confusion}</dd>
                    </>
                  )}
                  <dt>{t.inHowToCheck}</dt>
                  <dd>{t.inHowToCheckText}</dd>
                </dl>
              </Disclosure>
            </Panel>
          )}
        </div>
        <div className={styles.col}>
          <div className={styles.controls} aria-label={t.inLearningControls}>
            <Button onClick={reset}>{t.reset}</Button>
            <Button onClick={undoStep} disabled={session.history.length === 0}>{t.undo}</Button>
            <Button variant="primary" onClick={check}>{t.inCheckAttempt}</Button>
            {!answerShown && <Button onClick={showAnswer}>{t.showAnswer}</Button>}
            {answerShown && !guided && <Button variant="ghost" onClick={() => setAnswerShown(false)}>{t.hideAnswer}</Button>}
          </div>
          {assisted && <p className={styles.muted}>{t.assistedNote}</p>}
          {session.result && <ResultPanel result={session.result} evidence={evidence} />}
          <p className={styles.muted}>{t.inEvidence}: {evidenceLabelOf(evidence)}</p>
          <Panel as="section" tone="warning">
            <Disclosure summary={t.inTryOnDevice}>
              <p className={styles.muted}>{t.inEvidenceSelfHint}</p>
              <p>
                <strong>{t.inExpectedOutcome}.</strong> {binding?.outcome ?? scenario.instruction}
              </p>
              <p>
                <strong>{t.inSafeWayBack}.</strong> {t.inSafeWayBackText}
              </p>
              <div className={pad.selfReportRow}>
                <Button onClick={() => selfReport(true)}>{t.inSelfYes}</Button>
                <Button onClick={() => selfReport(false)}>{t.inSelfNo}</Button>
              </div>
              <p className={styles.muted}>{t.evidenceSelfReport}</p>
            </Disclosure>
          </Panel>
        </div>
      </div>

      <StepList lines={stepLines} />
    </section>
  );
}
