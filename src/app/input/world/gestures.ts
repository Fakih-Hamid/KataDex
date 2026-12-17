/** The gesture palette offered next to the simulated computer, and the demo shape of each gesture. */
import type { GestureShape, Modifier, WorldGesture } from '@/engine/input';
import { t } from '@/content/ui/strings.en';

export type GestureGroup = 'click' | 'scroll' | 'swipe' | 'drag' | 'mouse';

export interface GestureDef {
  readonly id: string;
  readonly group: GestureGroup;
  readonly label: string;
  readonly g: WorldGesture;
  /** Clicks take the held modifiers (Command/Ctrl + click). */
  readonly clickable?: boolean;
}

const SLIDE = 250;
const FLICK = 300;

export const GESTURES: readonly GestureDef[] = [
  { id: 'tap', group: 'click', label: t.wxGTap, g: { type: 'click', via: 'tap' }, clickable: true },
  { id: 'press', group: 'click', label: t.wxGPress, g: { type: 'click', via: 'press' }, clickable: true },
  { id: 'double-tap', group: 'click', label: t.wxGDoubleTap, g: { type: 'doubleClick', via: 'tap' } },
  { id: 'double-press', group: 'click', label: t.wxGDoublePress, g: { type: 'doubleClick', via: 'press' } },
  { id: 'two-tap', group: 'click', label: t.wxGTwoTap, g: { type: 'secondaryClick', via: 'two-finger-tap' } },
  { id: 'corner', group: 'click', label: t.wxGCorner, g: { type: 'secondaryClick', via: 'corner-press' } },
  { id: 'three-tap', group: 'click', label: t.wxGThreeTap, g: { type: 'threeFingerTap' } },
  { id: 'force', group: 'click', label: t.wxGForce, g: { type: 'forceClick' } },
  { id: 'up2', group: 'scroll', label: t.wxGSlideUp, g: { type: 'slide2', dx: 0, dy: -SLIDE } },
  { id: 'down2', group: 'scroll', label: t.wxGSlideDown, g: { type: 'slide2', dx: 0, dy: SLIDE } },
  { id: 'left2', group: 'scroll', label: t.wxGSlideLeft, g: { type: 'slide2', dx: -SLIDE, dy: 0 } },
  { id: 'right2', group: 'scroll', label: t.wxGSlideRight, g: { type: 'slide2', dx: SLIDE, dy: 0 } },
  { id: 'flick-up', group: 'scroll', label: t.wxGFlickUp, g: { type: 'flick', dx: 0, dy: -FLICK } },
  { id: 'flick-down', group: 'scroll', label: t.wxGFlickDown, g: { type: 'flick', dx: 0, dy: FLICK } },
  { id: 'spread', group: 'scroll', label: t.wxGSpread, g: { type: 'pinch', scale: 2 } },
  { id: 'pinch', group: 'scroll', label: t.wxGPinch, g: { type: 'pinch', scale: 0.5 } },
  { id: 'smart', group: 'scroll', label: t.wxGSmart, g: { type: 'smartZoom' } },
  { id: 'rot-cw', group: 'scroll', label: t.wxGRotateCw, g: { type: 'rotate', degrees: 90 } },
  { id: 'rot-ccw', group: 'scroll', label: t.wxGRotateCcw, g: { type: 'rotate', degrees: -90 } },
  { id: 'ctrl-up', group: 'scroll', label: t.wxGCtrlScroll, g: { type: 'slide2', dx: 0, dy: -100, modifiers: ['ctrl'] } },
  { id: 'swipe2-left', group: 'swipe', label: t.wxGSwipe2Left, g: { type: 'swipe2', direction: 'left' } },
  { id: 'swipe2-right', group: 'swipe', label: t.wxGSwipe2Right, g: { type: 'swipe2', direction: 'right' } },
  ...([3, 4] as const).flatMap((f) =>
    (['up', 'down', 'left', 'right'] as const).map((d) => ({ id: `swipe${String(f)}-${d}`, group: 'swipe' as const, label: `${t.wxGSwipe} ${t[`wxDir_${d}`]} (${String(f)} ${t.wxFingers})`, g: { type: 'swipe', fingers: f, direction: d } as WorldGesture })),
  ),
  { id: 'edge', group: 'swipe', label: t.wxGEdge, g: { type: 'edgeSwipe' } },
  { id: 'spread4', group: 'swipe', label: t.wxGThumbSpread, g: { type: 'thumbSpread' } },
  { id: 'hold', group: 'drag', label: t.wxGHold, g: { type: 'hold' } },
  { id: 'release', group: 'drag', label: t.wxGRelease, g: { type: 'release' } },
  { id: 'pad-right', group: 'drag', label: t.wxGPadSlide, g: { type: 'padSlide', dx: 1, dy: 0 } },
  { id: 'mouse-left', group: 'mouse', label: t.wxGMouseLeft, g: { type: 'click', via: 'mouse' }, clickable: true },
  { id: 'mouse-double', group: 'mouse', label: t.wxGMouseDouble, g: { type: 'doubleClick', via: 'mouse' } },
  { id: 'mouse-right', group: 'mouse', label: t.wxGMouseRight, g: { type: 'secondaryClick', via: 'mouse-right' } },
  { id: 'wheel-press', group: 'mouse', label: t.wxGWheelPress, g: { type: 'middleClick', via: 'wheel-press' } },
  { id: 'wheel-up', group: 'mouse', label: t.wxGWheelUp, g: { type: 'mouseWheel', dx: 0, dy: -200 } },
  { id: 'wheel-down', group: 'mouse', label: t.wxGWheelDown, g: { type: 'mouseWheel', dx: 0, dy: 200 } },
];

export const GROUP_LABEL: Readonly<Record<GestureGroup, string>> = {
  click: t.wxGroupClick,
  scroll: t.wxGroupScroll,
  swipe: t.wxGroupSwipe,
  drag: t.wxGroupDrag,
  mouse: t.wxGroupMouse,
};

/** With held modifiers applied to a click. */
export function withModifiers(d: GestureDef, mods: readonly Modifier[]): WorldGesture {
  if (d.clickable === true && d.g.type === 'click' && mods.length > 0) return { ...d.g, modifiers: mods };
  return d.g;
}

const sign = (n: number) => (n < 0 ? -1 : n > 0 ? 1 : 0);

/** The palette entry that performs a reference gesture (same kind, same direction). */
export function defFor(g: WorldGesture): GestureDef | undefined {
  return GESTURES.find((d) => {
    const x = d.g;
    if (x.type !== g.type) return false;
    switch (g.type) {
      case 'click':
        return x.type === 'click' && x.via === g.via;
      case 'doubleClick':
        return x.type === 'doubleClick' && x.via === g.via;
      case 'secondaryClick':
        return x.type === 'secondaryClick' && x.via === g.via;
      case 'middleClick':
        return x.type === 'middleClick' && (x.via === g.via || g.via === 'three-finger-tap');
      case 'slide2':
      case 'flick':
      case 'mouseWheel':
        return 'dx' in x && sign(x.dx) === sign(g.dx) && sign(x.dy) === sign(g.dy) && ((x.type === 'slide2' && (x.modifiers ?? []).length) === (g.type === 'slide2' && (g.modifiers ?? []).length));
      case 'pinch':
        return x.type === 'pinch' && sign(x.scale - 1) === sign(g.scale - 1);
      case 'rotate':
        return x.type === 'rotate' && sign(x.degrees) === sign(g.degrees);
      case 'swipe2':
        return x.type === 'swipe2' && x.direction === g.direction;
      case 'swipe':
        return x.type === 'swipe' && x.fingers === g.fingers && x.direction === g.direction;
      default:
        return true;
    }
  });
}

/** Finger demo for a gesture (null when the pad illustration cannot show it). */
export function shapeOf(g: WorldGesture): GestureShape | null {
  switch (g.type) {
    case 'click':
      return g.via === 'tap' ? { kind: 'tap', fingers: 1 } : g.via === 'press' ? { kind: 'press', fingers: 1 } : null;
    case 'doubleClick':
      return g.via === 'mouse' ? null : { kind: 'double-tap', fingers: 1 };
    case 'secondaryClick':
      return g.via === 'two-finger-tap' ? { kind: 'tap', fingers: 2 } : null;
    case 'middleClick':
      return g.via === 'three-finger-tap' ? { kind: 'tap', fingers: 3 } : null;
    case 'threeFingerTap':
      return { kind: 'tap', fingers: 3 };
    case 'forceClick':
      return { kind: 'press', fingers: 1 };
    case 'slide2':
    case 'flick':
      return { kind: 'scroll', fingers: 2, direction: g.dy !== 0 ? (g.dy < 0 ? 'up' : 'down') : g.dx < 0 ? 'left' : 'right' };
    case 'swipe2':
      return { kind: 'scroll', fingers: 2, direction: g.direction };
    case 'swipe':
      return { kind: 'swipe', fingers: g.fingers, direction: g.direction };
    case 'pinch':
      return g.scale > 1 ? { kind: 'spread', fingers: 2 } : { kind: 'pinch', fingers: 2 };
    case 'hold':
    case 'release':
      return { kind: 'drag', fingers: 1, direction: 'right' };
    case 'threeFingerDrag':
      return { kind: 'drag', fingers: 3, direction: 'right' };
    default:
      return null;
  }
}
