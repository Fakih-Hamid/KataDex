/**
 * Deterministic fingertip keyframes for the SVG trackpad illustration.
 * Pad coordinates are normalised 0..1 (x to the right, y downwards, i.e. toward the learner).
 * No randomness, no time source: the UI maps `t` to its own clock or to step buttons.
 */

export type SwipeDirection = 'up' | 'down' | 'left' | 'right';

export type GestureShape =
  | { readonly kind: 'tap'; readonly fingers: 1 | 2 | 3 | 4 }
  | { readonly kind: 'double-tap'; readonly fingers: 1 }
  | { readonly kind: 'press'; readonly fingers: 1 }
  | { readonly kind: 'scroll'; readonly fingers: 2; readonly direction: SwipeDirection }
  | { readonly kind: 'swipe'; readonly fingers: 3 | 4; readonly direction: SwipeDirection }
  | { readonly kind: 'pinch'; readonly fingers: 2 }
  | { readonly kind: 'spread'; readonly fingers: 2 }
  | { readonly kind: 'drag'; readonly fingers: 1 | 3; readonly direction: SwipeDirection };

export interface Contact {
  readonly x: number;
  readonly y: number;
}

export interface Keyframe {
  /** 0..1 progress. */
  readonly t: number;
  /** One point per finger; empty when fingers are lifted. */
  readonly contacts: readonly Contact[];
  /** Whether fingers press harder than a tap (click / force). */
  readonly pressing: boolean;
}

export interface StepFrame {
  readonly label: string;
  readonly contacts: readonly Contact[];
  readonly pressing: boolean;
}

export interface FingerAnimation {
  readonly fingers: number;
  readonly direction: SwipeDirection | null;
  /** parallel: all fingers travel the same way; opposing: toward/away from each other; none: no travel. */
  readonly motion: 'parallel' | 'opposing' | 'none';
  readonly pressureRequired: boolean;
  /** Where the fingers start (for the start marker). */
  readonly start: readonly Contact[];
  /** Keyframes for play/pause/slow replay. */
  readonly keyframes: readonly Keyframe[];
  /** Discrete frames for step-by-step and reduced motion. */
  readonly steps: readonly StepFrame[];
}

const CENTER: Contact = { x: 0.5, y: 0.5 };
const FINGER_GAP = 0.12;
const TRAVEL = 0.3;

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function pt(x: number, y: number): Contact {
  return { x: round(x), y: round(y) };
}

/** Finger cluster centred on `c`, spread horizontally. */
function cluster(c: Contact, fingers: number): Contact[] {
  const out: Contact[] = [];
  for (let i = 0; i < fingers; i++) {
    const offset = (i - (fingers - 1) / 2) * FINGER_GAP;
    out.push(pt(c.x + offset, c.y));
  }
  return out;
}

function vector(direction: SwipeDirection): Contact {
  switch (direction) {
    case 'up':
      return { x: 0, y: -1 };
    case 'down':
      return { x: 0, y: 1 };
    case 'left':
      return { x: -1, y: 0 };
    case 'right':
      return { x: 1, y: 0 };
  }
}

function translate(contacts: readonly Contact[], direction: SwipeDirection, distance: number): Contact[] {
  const v = vector(direction);
  return contacts.map((c) => pt(c.x + v.x * distance, c.y + v.y * distance));
}

function sample(frames: number, f: (t: number) => Keyframe): Keyframe[] {
  const out: Keyframe[] = [];
  for (let i = 0; i <= frames; i++) out.push(f(round(i / frames)));
  return out;
}

function travelAnimation(fingers: number, direction: SwipeDirection, distance: number, label: string): FingerAnimation {
  const v = vector(direction);
  const startCenter = pt(CENTER.x - v.x * distance / 2, CENTER.y - v.y * distance / 2);
  const start = cluster(startCenter, fingers);
  const keyframes = sample(10, (t) => {
    if (t === 0) return { t, contacts: [], pressing: false };
    const progress = Math.min(1, (t - 0.1) / 0.8);
    if (t >= 1) return { t, contacts: [], pressing: false };
    return { t, contacts: translate(start, direction, distance * Math.max(0, progress)), pressing: false };
  });
  return {
    fingers,
    direction,
    motion: 'parallel',
    pressureRequired: false,
    start,
    keyframes,
    steps: [
      { label: `Place ${fingers} finger${fingers > 1 ? 's' : ''} on the pad`, contacts: start, pressing: false },
      { label: `${label} ${direction}`, contacts: translate(start, direction, distance / 2), pressing: false },
      { label: 'Finish the movement', contacts: translate(start, direction, distance), pressing: false },
      { label: 'Lift', contacts: [], pressing: false },
    ],
  };
}

function tapAnimation(fingers: number, times: number, pressing: boolean): FingerAnimation {
  const start = cluster(CENTER, fingers);
  const keyframes = sample(10, (t) => {
    // Each tap occupies a window; contacts present in the first half of the window.
    const windowLen = 1 / times;
    const phase = (t % windowLen) / windowLen;
    const down = t < 1 && phase < 0.5;
    return { t, contacts: down ? start : [], pressing: down && pressing };
  });
  const noun = fingers > 1 ? `${fingers} fingers` : '1 finger';
  const steps: StepFrame[] = [];
  for (let i = 0; i < times; i++) {
    steps.push({ label: `${pressing ? 'Press' : 'Tap'} with ${noun}${times > 1 ? ` (${i + 1}/${times})` : ''}`, contacts: start, pressing });
    steps.push({ label: 'Lift', contacts: [], pressing: false });
  }
  return { fingers, direction: null, motion: 'none', pressureRequired: pressing, start, keyframes, steps };
}

function pinchAnimation(spread: boolean): FingerAnimation {
  const far = 0.18;
  const near = 0.05;
  const from = spread ? near : far;
  const to = spread ? far : near;
  const at = (d: number): Contact[] => [pt(CENTER.x - d, CENTER.y + d * 0.6), pt(CENTER.x + d, CENTER.y - d * 0.6)];
  const start = at(from);
  const keyframes = sample(10, (t) => {
    if (t === 0 || t >= 1) return { t, contacts: [], pressing: false };
    const progress = Math.min(1, (t - 0.1) / 0.8);
    return { t, contacts: at(from + (to - from) * Math.max(0, progress)), pressing: false };
  });
  return {
    fingers: 2,
    direction: null,
    motion: 'opposing',
    pressureRequired: false,
    start,
    keyframes,
    steps: [
      { label: 'Place thumb and index finger on the pad', contacts: start, pressing: false },
      { label: spread ? 'Move them apart' : 'Bring them together', contacts: at((from + to) / 2), pressing: false },
      { label: spread ? 'Finish spreading' : 'Finish pinching', contacts: at(to), pressing: false },
      { label: 'Lift', contacts: [], pressing: false },
    ],
  };
}

/** Deterministic keyframes for one gesture shape. */
export function fingerKeyframes(shape: GestureShape): FingerAnimation {
  switch (shape.kind) {
    case 'tap':
      return tapAnimation(shape.fingers, 1, false);
    case 'double-tap':
      return tapAnimation(1, 2, false);
    case 'press':
      return tapAnimation(1, 1, true);
    case 'scroll':
      return travelAnimation(2, shape.direction, TRAVEL, 'Slide');
    case 'swipe':
      return travelAnimation(shape.fingers, shape.direction, TRAVEL * 1.3, 'Swipe');
    case 'drag': {
      const a = travelAnimation(shape.fingers, shape.direction, TRAVEL, 'Drag');
      return { ...a, pressureRequired: shape.fingers === 1, keyframes: a.keyframes.map((k) => ({ ...k, pressing: k.contacts.length > 0 && shape.fingers === 1 })) };
    }
    case 'pinch':
      return pinchAnimation(false);
    case 'spread':
      return pinchAnimation(true);
  }
}

/** Contacts at an arbitrary progress, linearly interpolated between keyframes (for scrubbing). */
export function contactsAt(anim: FingerAnimation, t: number): readonly Contact[] {
  const clamped = Math.min(1, Math.max(0, t));
  const frames = anim.keyframes;
  for (let i = 0; i < frames.length - 1; i++) {
    const a = frames[i];
    const b = frames[i + 1];
    if (a === undefined || b === undefined) break;
    if (clamped >= a.t && clamped <= b.t) {
      if (a.contacts.length !== b.contacts.length) return clamped === b.t ? b.contacts : a.contacts;
      const f = b.t === a.t ? 0 : (clamped - a.t) / (b.t - a.t);
      return a.contacts.map((c, k) => {
        const d = b.contacts[k] ?? c;
        return pt(c.x + (d.x - c.x) * f, c.y + (d.y - c.y) * f);
      });
    }
  }
  return frames[frames.length - 1]?.contacts ?? [];
}
