/**
 * Large SVG trackpad: demonstrates a gesture (filled glowing fingertips with trails, start markers,
 * direction arrows, finger-count badge) and accepts simulated input (pointer slide / short touch,
 * drawn as outlined contacts). The pad only reports normalised deltas; the exercise maps them to
 * gestures according to the virtual finger count.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { contactsAt, type Contact, type FingerAnimation } from '@/engine/input';
import { t } from '@/content/ui/strings.en';
import { Button } from '../common/Button';
import styles from './Trackpad.module.css';

export const PAD_W = 400;
export const PAD_H = 260;
const TOUCH_THRESHOLD = 0.03;

export type PadInput = { readonly kind: 'touch' } | { readonly kind: 'slide'; readonly dx: number; readonly dy: number };

/* ------------------------------------------------------------------ demo player */

export interface DemoPlayer {
  readonly contacts: readonly Contact[];
  readonly pressing: boolean;
  readonly playing: boolean;
  readonly slow: boolean;
  readonly stepMode: boolean;
  readonly stepIndex: number;
  readonly stepLabel: string | null;
  play: () => void;
  pause: () => void;
  toggleSlow: () => void;
  setStepMode: (on: boolean) => void;
  nextStep: () => void;
  prevStep: () => void;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const DURATION = 2200;

export function useDemoPlayer(anim: FingerAnimation | null, reducedMotion: boolean): DemoPlayer {
  const [playing, setPlaying] = useState(false);
  const [slow, setSlow] = useState(false);
  const [stepMode, setStepModeState] = useState(reducedMotion);
  const [stepIndex, setStepIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const raf = useRef<number | null>(null);
  const startedAt = useRef<number | null>(null);
  const progressRef = useRef(0);

  useEffect(() => {
    setStepIndex(0);
    setProgress(0);
    progressRef.current = 0;
    setPlaying(false);
  }, [anim]);

  useEffect(() => {
    if (!playing || stepMode || anim === null || typeof requestAnimationFrame !== 'function') return;
    const dur = DURATION * (slow ? 3 : 1);
    const tick = (now: number) => {
      if (startedAt.current === null) startedAt.current = now - progressRef.current * dur;
      const p = Math.min(1, (now - startedAt.current) / dur);
      progressRef.current = p;
      setProgress(p);
      if (p < 1) raf.current = requestAnimationFrame(tick);
      else {
        setPlaying(false);
        startedAt.current = null;
      }
    };
    raf.current = requestAnimationFrame(tick);
    return () => {
      if (raf.current !== null) cancelAnimationFrame(raf.current);
      raf.current = null;
      startedAt.current = null;
    };
  }, [playing, slow, stepMode, anim]);

  const play = useCallback(() => {
    if (progressRef.current >= 1) {
      progressRef.current = 0;
      setProgress(0);
    }
    setPlaying(true);
  }, []);
  const pause = useCallback(() => setPlaying(false), []);
  const toggleSlow = useCallback(() => setSlow((s) => !s), []);
  const setStepMode = useCallback((on: boolean) => {
    setStepModeState(on);
    setPlaying(false);
  }, []);
  const steps = anim?.steps ?? [];
  const nextStep = useCallback(() => setStepIndex((i) => Math.min(steps.length - 1, i + 1)), [steps.length]);
  const prevStep = useCallback(() => setStepIndex((i) => Math.max(0, i - 1)), []);

  if (anim === null) {
    return { contacts: [], pressing: false, playing: false, slow, stepMode, stepIndex: 0, stepLabel: null, play, pause, toggleSlow, setStepMode, nextStep, prevStep };
  }
  if (stepMode) {
    const frame = steps[Math.min(stepIndex, steps.length - 1)];
    return {
      contacts: frame?.contacts ?? [],
      pressing: frame?.pressing ?? false,
      playing: false,
      slow,
      stepMode,
      stepIndex,
      stepLabel: frame?.label ?? null,
      play,
      pause,
      toggleSlow,
      setStepMode,
      nextStep,
      prevStep,
    };
  }
  const kf = anim.keyframes.find((k) => k.t >= progress) ?? anim.keyframes[anim.keyframes.length - 1];
  return {
    contacts: contactsAt(anim, progress),
    pressing: kf?.pressing ?? false,
    playing,
    slow,
    stepMode,
    stepIndex,
    stepLabel: null,
    play,
    pause,
    toggleSlow,
    setStepMode,
    nextStep,
    prevStep,
  };
}

export function DemoControls({ player, reducedMotion }: { player: DemoPlayer; reducedMotion: boolean }) {
  return (
    <div className={styles.demoControls} role="group" aria-label={t.inDemo}>
      {!player.stepMode && (
        <>
          {player.playing ? <Button onClick={player.pause}>{t.inPause}</Button> : <Button variant="primary" onClick={player.play}>{t.inPlay}</Button>}
          <Button onClick={player.toggleSlow} aria-pressed={player.slow}>{t.inSlow}</Button>
        </>
      )}
      <Button onClick={() => player.setStepMode(!player.stepMode)} aria-pressed={player.stepMode}>
        {player.stepMode ? t.inAnimated : t.inStepByStep}
      </Button>
      {player.stepMode && (
        <>
          <Button onClick={player.prevStep} disabled={player.stepIndex === 0}>{t.inPrevFrame}</Button>
          <Button onClick={player.nextStep}>{t.inNextFrame}</Button>
        </>
      )}
      {reducedMotion && <span className={styles.frameLabel}>{t.inReducedMotionFrames}</span>}
    </div>
  );
}

/* ------------------------------------------------------------------ surface */

export interface TrackpadSurfaceProps {
  anim: FingerAnimation | null;
  demoContacts: readonly Contact[];
  demoPressing: boolean;
  fingers: number;
  onInput: (input: PadInput) => void;
}

function px(c: Contact): { x: number; y: number } {
  return { x: c.x * PAD_W, y: c.y * PAD_H };
}

export function TrackpadSurface({ anim, demoContacts, demoPressing, fingers, onInput }: TrackpadSurfaceProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ sx: number; sy: number; x: number; y: number } | null>(null);

  const toPad = (e: ReactPointerEvent<SVGSVGElement>): { x: number; y: number } => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: r.width > 0 ? (e.clientX - r.left) / r.width : 0.5, y: r.height > 0 ? (e.clientY - r.top) / r.height : 0.5 };
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const p = toPad(e);
    setDrag({ sx: p.x, sy: p.y, x: p.x, y: p.y });
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (drag === null) return;
    const p = toPad(e);
    setDrag({ ...drag, x: p.x, y: p.y });
  };
  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (drag === null) return;
    const p = toPad(e);
    const dx = p.x - drag.sx;
    const dy = p.y - drag.sy;
    setDrag(null);
    if (Math.hypot(dx, dy) < TOUCH_THRESHOLD) onInput({ kind: 'touch' });
    else onInput({ kind: 'slide', dx, dy });
  };
  const onPointerCancel = () => setDrag(null);

  const simContacts: Contact[] = drag === null ? [] : Array.from({ length: fingers }, (_, i) => ({ x: drag.x + (i - (fingers - 1) / 2) * 0.1, y: drag.y }));
  const endFrame = anim !== null && anim.steps.length >= 2 ? anim.steps[anim.steps.length - 2] : undefined;
  const motionLabel = anim === null ? '' : anim.motion === 'parallel' ? t.inParallel : anim.motion === 'opposing' ? t.inOpposing : '';

  return (
    <div>
      <svg
        ref={svgRef}
        className={styles.pad}
        viewBox={`0 0 ${PAD_W} ${PAD_H}`}
        width="100%"
        role="img"
        aria-label={`${t.inTrackpad}${anim ? ` — ${anim.fingers} ${anim.fingers > 1 ? t.inFingers : t.inFinger}${anim.direction ? ` ${anim.direction}` : ''}` : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        <defs>
          <linearGradient id="padGlass" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#1b2238" />
            <stop offset="0.55" stopColor="#0f1426" />
            <stop offset="1" stopColor="#0a0d1b" />
          </linearGradient>
          <radialGradient id="padGlow" cx="0.3" cy="0.1" r="0.9">
            <stop offset="0" stopColor="rgba(255,255,255,0.10)" />
            <stop offset="1" stopColor="rgba(255,255,255,0)" />
          </radialGradient>
          <marker id="arrowHead" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" className={styles.arrowHead} />
          </marker>
        </defs>
        <rect x="1" y="1" width={PAD_W - 2} height={PAD_H - 2} rx="18" fill="url(#padGlass)" className={styles.glass} />
        <rect x="1" y="1" width={PAD_W - 2} height={PAD_H - 2} rx="18" fill="url(#padGlow)" className={styles.glassShine} />
        <rect x="10" y="8" width={PAD_W - 20} height="26" rx="13" className={styles.glassShine} />

        {anim !== null && (
          <g aria-hidden="true">
            {anim.start.map((c, i) => {
              const p = px(c);
              return <circle key={`s${i}`} cx={p.x} cy={p.y} r="14" className={styles.startMarker} />;
            })}
            {endFrame !== undefined &&
              anim.motion !== 'none' &&
              anim.start.map((c, i) => {
                const e = endFrame.contacts[i];
                if (e === undefined) return null;
                const a = px(c);
                const b = px(e);
                if (Math.hypot(b.x - a.x, b.y - a.y) < 4) return null;
                return <line key={`a${i}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={styles.arrow} markerEnd="url(#arrowHead)" />;
              })}
            {demoContacts.length === anim.start.length &&
              anim.start.map((c, i) => {
                const d = demoContacts[i];
                if (d === undefined) return null;
                const a = px(c);
                const b = px(d);
                return <line key={`t${i}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={styles.trail} />;
              })}
            {demoContacts.map((c, i) => {
              const p = px(c);
              return <circle key={`d${i}`} cx={p.x} cy={p.y} r={demoPressing ? 15 : 12} className={`${styles.demoDot} ${demoPressing ? styles.demoDotPress : ''}`} />;
            })}
            <circle cx="28" cy="28" r="16" className={styles.badge} />
            <text x="28" y="33" textAnchor="middle" className={styles.badgeText}>{anim.fingers}</text>
            <text x="52" y="33" className={styles.padLabel}>
              {anim.fingers > 1 ? t.inFingers : t.inFinger}
              {motionLabel ? ` · ${motionLabel}` : ''}
              {anim.direction ? ` · ${anim.direction}` : ''}
              {anim.pressureRequired ? ` · ${t.inPress}` : ''}
            </text>
            {anim.start[0] !== undefined && <text x={px(anim.start[0]).x} y={px(anim.start[0]).y - 20} textAnchor="middle" className={styles.padLabel}>{t.inStart}</text>}
          </g>
        )}

        <g aria-hidden="true">
          {simContacts.map((c, i) => {
            const p = px(c);
            return <circle key={`c${i}`} cx={p.x} cy={p.y} r="12" className={styles.simDot} />;
          })}
        </g>
        <text x={PAD_W - 12} y={PAD_H - 12} textAnchor="end" className={styles.padLabel}>
          {fingers} {fingers > 1 ? t.inFingers : t.inFinger}
        </text>
      </svg>
      <p className={styles.legend}>
        <span className={styles.legendDemo}><i aria-hidden="true" />{t.inLegendDemo}</span>
        <span className={styles.legendSim}><i aria-hidden="true" />{t.inLegendSim}</span>
      </p>
    </div>
  );
}
