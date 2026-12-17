/**
 * World scenarios: a starting world, a goal on the end state, a method read from the trace
 * (ordered groups of acceptable tokens), typical confusions, a reference solution resolved through
 * the bindings of each profile, and a typical wrong method used by the solvability tests.
 */
import type { DesktopProfileId, EvidenceMode } from '../../shared/types.ts';
import type { Chord, GradeContext } from '../types.ts';
import { formatChord } from '../keyboard/chord.ts';
import { actionId, bindingFor } from '../keyboard/bindings.ts';
import type { EditorAction } from '../keyboard/editor.ts';
import type { InputGradeResult } from '../grade.ts';
import { parseChord } from './bindings.ts';
import { createWorld } from './create.ts';
import { commandChord } from './keys.ts';
import { stepWorld, tokenMatches, traceTokens } from './step.ts';
import type { UiAction, World, WorldAction, WorldEvent, WorldGesture, WorldSpec } from './types.ts';

export type RefStep =
  /** Run a world command with the chord that triggers it in the current state (default first). */
  | { readonly k: 'cmd'; readonly command: string; readonly arg?: number }
  /** A literal chord: 'Enter', 'shift+Tab', 'meta+a'. */
  | { readonly k: 'chord'; readonly chord: string }
  | { readonly k: 'type'; readonly text: string }
  | { readonly k: 'gesture'; readonly g: WorldGesture }
  | { readonly k: 'ui'; readonly ui: UiAction }
  | { readonly k: 'release' }
  /** A text-editing action, pressed with its default chord from `keyboard/bindings.ts`. */
  | { readonly k: 'edit'; readonly action: EditorAction };

export interface Confusion {
  /** Token pattern (see `traceTokens`); a trailing '*' matches a prefix. */
  readonly token: string;
  readonly misconception: string;
  readonly explanation: string;
  readonly profiles?: readonly DesktopProfileId[];
}

export type PerProfile<T> = T | ((p: DesktopProfileId) => T);

export interface WorldScenario {
  readonly kind: 'keyboard' | 'trackpad';
  readonly scene: 'world';
  readonly id: string;
  readonly module: string;
  readonly skillId: string;
  readonly title: string;
  /** One-line task shown in the challenge strip. */
  readonly instruction: PerProfile<string>;
  readonly profiles: readonly DesktopProfileId[];
  readonly evidence: readonly EvidenceMode[];
  /** Which part of the simulated computer the UI shows first. */
  readonly view: 'app' | 'desktop';
  readonly spec: PerProfile<WorldSpec>;
  readonly goal: (after: World, before: World, p: DesktopProfileId) => boolean;
  /** Feedback when the goal is not reached. */
  readonly hint: PerProfile<string>;
  /** Feedback on success. */
  readonly success: PerProfile<string>;
  /** Ordered groups; each group needs one matching token after the previous group's match. */
  readonly method: PerProfile<readonly (readonly string[])[]>;
  readonly reference: PerProfile<readonly RefStep[]>;
  readonly confusions: readonly Confusion[];
  /** One-line common confusion shown behind "Why?". */
  readonly confusion: PerProfile<string>;
  /** A typical wrong method and the misconception it must produce (tests). */
  readonly wrong?: PerProfile<{ readonly steps: readonly RefStep[]; readonly misconception: string } | undefined>;
}

export function per<T>(v: PerProfile<T>, p: DesktopProfileId): T {
  return typeof v === 'function' ? (v as (p: DesktopProfileId) => T)(p) : v;
}

export function createWorldScenarioState(s: WorldScenario, p: DesktopProfileId): World {
  return createWorld(per(s.spec, p), p);
}

/** Turn one reference step into world actions in the current state (chords resolved per profile). */
export function refActions(step: RefStep, w: World, p: DesktopProfileId): readonly WorldAction[] | undefined {
  switch (step.k) {
    case 'cmd': {
      const c = commandChord(w, p, step.command, step.arg);
      return c === undefined ? undefined : [{ kind: 'key', chord: c }];
    }
    case 'chord':
      return [{ kind: 'key', chord: parseChord(step.chord) }];
    case 'type':
      return [...step.text].map((ch) => ({ kind: 'key', chord: { key: ch === '\n' ? 'Enter' : ch, modifiers: [] } }) as WorldAction);
    case 'gesture':
      return [{ kind: 'gesture', gesture: step.g }];
    case 'ui':
      return [{ kind: 'ui', ui: step.ui }];
    case 'release':
      return [{ kind: 'release' }];
    case 'edit': {
      const b = bindingFor(step.action, p);
      return b === undefined ? undefined : [{ kind: 'key', chord: b.chord }];
    }
  }
}

/** The chord a reference step will press now (for guided highlights and chips). */
export function refChord(step: RefStep, w: World, p: DesktopProfileId): Chord | undefined {
  if (step.k === 'cmd') return commandChord(w, p, step.command, step.arg);
  if (step.k === 'chord') return parseChord(step.chord);
  if (step.k === 'edit') return bindingFor(step.action, p)?.chord;
  return undefined;
}

export interface Replay {
  readonly world: World;
  readonly trace: readonly WorldEvent[];
  /** Index of the first step that could not be resolved (-1 when all resolved). */
  readonly failedAt: number;
}

export function replay(start: World, steps: readonly RefStep[], p: DesktopProfileId): Replay {
  let w = start;
  const trace: WorldEvent[] = [];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (step === undefined) continue;
    const acts = refActions(step, w, p);
    if (acts === undefined) return { world: w, trace, failedAt: i };
    for (const a of acts) {
      const r = stepWorld(w, a, p);
      w = r.state;
      trace.push(...r.events);
    }
  }
  return { world: w, trace, failedAt: -1 };
}

export function methodSatisfied(groups: readonly (readonly string[])[], tokens: readonly string[]): boolean {
  let at = 0;
  for (const group of groups) {
    let found = -1;
    for (let i = at; i < tokens.length; i++) {
      const t = tokens[i];
      if (t !== undefined && group.some((pat) => tokenMatches(pat, t))) {
        found = i;
        break;
      }
    }
    if (found < 0) return false;
    at = found + 1;
  }
  return true;
}

/** Human description of the reference, e.g. "Shift + Command + T", "Swipe up with 3 fingers". */
export function describeStep(step: RefStep, w: World, p: DesktopProfileId): string {
  switch (step.k) {
    case 'cmd':
    case 'chord':
    case 'edit': {
      const c = refChord(step, w, p);
      return c !== undefined ? formatChord(c, p) : step.k === 'cmd' ? step.command : step.k === 'chord' ? step.chord : actionId(step.action);
    }
    case 'type':
      return `type "${step.text.replace(/\n/g, '⏎')}"`;
    case 'release':
      return p === 'macos' ? 'release Command' : 'release the keys';
    case 'ui':
      return uiLabel(step.ui);
    case 'gesture':
      return gestureLabel(step.g);
  }
}

export function uiLabel(ui: UiAction): string {
  switch (ui.type) {
    case 'setting':
      return `set ${settingLabel(ui.key)} to ${typeof ui.value === 'boolean' ? (ui.value ? 'on' : 'off') : String(ui.value)}`;
    case 'find-toggle-replace':
      return 'tick Replace in the find bar';
    case 'replace-one':
      return 'click Replace';
    case 'replace-all':
      return 'click Replace All';
    case 'tab':
      return `click tab ${ui.index + 1}`;
    case 'dialog-button':
      return `click ${ui.id}`;
    case 'dialog-check':
      return `tick ${ui.id}`;
    case 'emoji':
      return `pick ${ui.char}`;
    case 'launch':
      return `open ${ui.app}`;
    case 'menu-item':
      return 'choose the menu item';
    case 'explorer-hidden-items':
      return 'View > Show > Hidden items';
    case 'tray-notifications':
      return 'click the notifications icon';
    case 'unlock':
      return 'unlock';
    case 'viewer-rotate':
      return 'click Rotate';
    case 'shot-mode':
      return `choose ${ui.mode}`;
    case 'shot-capture':
      return 'click Capture';
    case 'dock':
      return `click ${ui.app} in the Dock/taskbar`;
    case 'focus-window':
      return 'click the window';
    case 'close-overlay':
      return 'close';
  }
}

export function settingLabel(key: string): string {
  const labels: Readonly<Record<string, string>> = {
    tapToClick: 'Tap to click',
    pointerSpeed: 'Pointer speed',
    naturalScrolling: 'Natural scrolling',
    threeFingerDrag: 'Three-finger drag',
    inertia: 'Momentum',
    missionControlFingers: 'Mission Control fingers',
    zoomWithModifier: 'Zoom with modifier key',
    keyboardNavigation: 'Keyboard navigation',
  };
  return labels[key] ?? key;
}

export function gestureLabel(g: WorldGesture): string {
  switch (g.type) {
    case 'click':
      return g.via === 'tap' ? `tap${g.modifiers !== undefined && g.modifiers.length > 0 ? ` with ${g.modifiers.join('+')}` : ''}` : g.via === 'press' ? `click${g.modifiers !== undefined && g.modifiers.length > 0 ? ` with ${g.modifiers.join('+')}` : ''}` : 'left mouse button';
    case 'tap':
      return 'tap';
    case 'doubleClick':
    case 'doubleTap':
      return 'double-tap';
    case 'secondaryClick':
      return g.via === 'two-finger-tap' ? 'two-finger tap' : g.via === 'mouse-right' ? 'right mouse button' : g.via === 'control-click' ? 'Control-click' : g.via === 'corner-press' ? 'press the bottom-right corner' : 'Shift + F10';
    case 'secondaryTap':
      return 'two-finger tap';
    case 'middleClick':
      return g.via === 'three-finger-tap' ? 'three-finger tap' : g.via === 'wheel-press' ? 'press the mouse wheel' : 'press both buttons';
    case 'threeFingerTap':
      return 'three-finger tap';
    case 'forceClick':
      return 'force click';
    case 'smartZoom':
      return 'double-tap with two fingers';
    case 'rotate':
      return 'rotate two fingers';
    case 'slide2':
      return `slide two fingers ${g.dy !== 0 ? (g.dy < 0 ? 'up' : 'down') : g.dx < 0 ? 'left' : 'right'}${g.modifiers !== undefined && g.modifiers.length > 0 ? ' holding Control' : ''}`;
    case 'scroll':
      return `slide two fingers ${g.dy < 0 ? 'up' : 'down'}`;
    case 'flick':
      return `flick two fingers ${g.dy < 0 ? 'up' : 'down'}`;
    case 'swipe2':
      return `swipe two fingers ${g.direction}`;
    case 'edgeSwipe':
      return 'two fingers left from the right edge';
    case 'thumbSpread':
      return 'spread thumb and three fingers';
    case 'mouseWheel':
      return `turn the wheel ${g.dy > 0 ? 'down' : 'up'}`;
    case 'hold':
    case 'dragStart':
      return 'press and hold';
    case 'moveTo':
    case 'dragMove':
      return 'move';
    case 'release':
    case 'dragEnd':
      return 'release';
    case 'threeFingerDrag':
      return 'drag with three fingers';
    case 'padSlide':
      return 'slide one finger';
    case 'pinch':
      return g.scale > 1 ? 'spread two fingers' : 'pinch two fingers';
    case 'swipe':
      return `swipe ${g.direction} with ${g.fingers} fingers`;
    case 'aim':
      return 'point';
    case 'pointTo':
    case 'pointToItem':
      return 'point';
    case 'keyboardOverview':
      return 'overview key';
    case 'chooseWindow':
      return 'choose the window';
    case 'switchWorkspace':
      return 'switch workspace';
    case 'escape':
      return 'Esc';
    case 'dragCancel':
      return 'cancel';
  }
}

/** Short reference text: the method steps that carry the skill (aim/point steps omitted). */
export function describeReference(s: WorldScenario, p: DesktopProfileId): string {
  const start = createWorldScenarioState(s, p);
  let w = start;
  const parts: string[] = [];
  for (const step of per(s.reference, p)) {
    if (!(step.k === 'gesture' && (step.g.type === 'aim' || step.g.type === 'pointTo' || step.g.type === 'pointToItem' || step.g.type === 'moveTo'))) parts.push(describeStep(step, w, p));
    const acts = refActions(step, w, p) ?? [];
    for (const a of acts) w = stepWorld(w, a, p).state;
  }
  return parts.join(', then ');
}

function finish(s: WorldScenario, method: boolean, result: boolean, ctx: GradeContext, explanation: string, misconception?: string): InputGradeResult {
  const outcome: InputGradeResult['outcome'] = !method || !result ? 'missed' : ctx.assisted ? 'assisted' : 'success';
  const base: InputGradeResult = {
    skillId: s.skillId,
    outcome,
    explanation: ctx.evidence === 'self-report' ? `${explanation} (Self-reported: not observed by the exercise.)` : explanation,
    methodDemonstrated: method,
    resultAchieved: result,
    evidence: ctx.evidence,
  };
  return misconception !== undefined ? { ...base, misconception } : base;
}

export function gradeWorld(s: WorldScenario, before: World, after: World, trace: readonly WorldEvent[], ctx: GradeContext & { readonly profile?: DesktopProfileId }, profile?: DesktopProfileId): InputGradeResult {
  const p = profile ?? ctx.profile ?? s.profiles[0] ?? 'macos';
  const tokens = traceTokens(trace);
  const result = s.goal(after, before, p);
  const method = methodSatisfied(per(s.method, p), tokens);
  if (method && result) return finish(s, true, true, ctx, per(s.success, p));
  const conf = s.confusions.find((c) => (c.profiles === undefined || c.profiles.includes(p)) && tokens.some((t) => tokenMatches(c.token, t)));
  if (conf !== undefined) return finish(s, method, result, ctx, conf.explanation, conf.misconception);
  if (result) return finish(s, false, true, ctx, `Done, but not with the skill being practised. Try: ${describeReference(s, p)}.`, 'method-missing');
  return finish(s, method, false, ctx, per(s.hint, p), 'goal-not-reached');
}

/** Guided mode: index of the next reference step not yet reflected in the trace. */
export function nextRefIndex(s: WorldScenario, p: DesktopProfileId, trace: readonly WorldEvent[]): number {
  const steps = per(s.reference, p);
  const tokens = traceTokens(trace);
  let at = 0;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (step === undefined) continue;
    const want = stepToken(step);
    if (want === null) continue;
    const count = step.k === 'type' ? [...step.text].length : 1;
    let found = 0;
    let j = at;
    for (; j < tokens.length && found < count; j++) if (tokenMatches(want, tokens[j] ?? '')) found++;
    if (found < count) return i;
    at = j;
  }
  return steps.length;
}

function stepToken(step: RefStep): string | null {
  switch (step.k) {
    case 'cmd':
      return `k:${step.command}`;
    case 'chord':
      return 'k:*';
    case 'type':
      return 'k:type';
    case 'gesture':
      return step.g.type === 'aim' || step.g.type === 'pointTo' || step.g.type === 'pointToItem' ? null : 'g:*';
    case 'ui':
      return 'u:*';
    case 'release':
      return null;
    case 'edit':
      return `k:${actionId(step.action)}`;
  }
}
