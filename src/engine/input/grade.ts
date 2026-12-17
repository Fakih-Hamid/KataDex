/**
 * Grading for keyboard and trackpad scenarios. The SKILL (method, read from the semantic trace)
 * is graded separately from the RESULT (end state). `methodDemonstrated` is the skill; `resultAchieved`
 * is the end state; `outcome` is 'success' only when both hold and no help was used.
 */
import type { DesktopProfileId, EvidenceMode, GradeResult } from '../shared/types.ts';
import type { GradeContext } from './types.ts';
import type { EditorState, InputEvent } from './keyboard/editor.ts';
import { getWindow, isItemVisible, type DesktopEvent, type DesktopState } from './trackpad/desktop.ts';
import { isWorldScenario, type InputScenario, type KeyboardScenario, type TrackpadScenario } from './scenarios.ts';
import { gradeWorld } from './world/scenario.ts';
import type { World, WorldEvent } from './world/types.ts';

export interface InputGradeResult extends GradeResult {
  readonly resultAchieved: boolean;
  readonly methodDemonstrated: boolean;
  readonly evidence: EvidenceMode;
}

function outcomeOf(method: boolean, result: boolean, ctx: GradeContext): GradeResult['outcome'] {
  if (!method || !result) return 'missed';
  return ctx.assisted ? 'assisted' : 'success';
}

function finish(skillId: string, method: boolean, result: boolean, ctx: GradeContext, explanation: string, misconception?: string): InputGradeResult {
  const base: InputGradeResult = {
    skillId,
    outcome: outcomeOf(method, result, ctx),
    explanation: ctx.evidence === 'self-report' ? `${explanation} (Self-reported: not observed by the exercise.)` : explanation,
    methodDemonstrated: method,
    resultAchieved: result,
    evidence: ctx.evidence,
  };
  return misconception !== undefined ? { ...base, misconception } : base;
}

/* ------------------------------------------------------------------ keyboard */

function lastChordBefore(trace: readonly InputEvent[], index: number): Extract<InputEvent, { type: 'chord' }> | undefined {
  for (let i = index - 1; i >= 0; i--) {
    const e = trace[i];
    if (e?.type === 'chord') return e;
    if (e?.type === 'unbound') return undefined;
  }
  return undefined;
}

function chordActions(trace: readonly InputEvent[]): readonly string[] {
  return trace.flatMap((e) => (e.type === 'chord' && e.action !== undefined ? [e.action] : []));
}

export function gradeKeyboard(s: KeyboardScenario, _before: EditorState, after: EditorState, trace: readonly InputEvent[], ctx: GradeContext): InputGradeResult {
  const actions = chordActions(trace);
  if (s.goal.kind === 'move-to-word') {
    const textUnchanged = after.text === s.initial.text;
    const caretOk = after.focus === s.goal.caret && after.anchor === after.focus;
    const usedWord = actions.some((a) => a.startsWith('move.word'));
    const charMoves = actions.filter((a) => a.startsWith('move.char')).length;
    const method = usedWord && textUnchanged && charMoves <= 2;
    if (!textUnchanged) return finish(s.skillId, false, false, ctx, 'The text changed. Moving the caret must not edit anything: use arrow keys with the word modifier, not Backspace.', 'text-modified');
    if (!caretOk) return finish(s.skillId, method, false, ctx, `The caret is not at the start of "${s.goal.word}". Each word-left press jumps one word; count the words between the caret and the target.`, 'wrong-caret-position');
    if (!usedWord) return finish(s.skillId, false, true, ctx, 'You reached the word, but character by character. The skill is moving by word: hold the word modifier (Option on macOS, Ctrl elsewhere) with the arrow key.', 'moved-by-character');
    if (!method) return finish(s.skillId, false, true, ctx, 'You used word movement but finished with many single-character moves. Word jumps alone can land exactly on the word start here.', 'mixed-units');
    return finish(s.skillId, true, true, ctx, `Caret at the start of "${s.goal.word}" using word movement; text unchanged.`);
  }

  // select-replace-undo
  const goal = s.goal;
  let selectedByChord = -1;
  let selectedPartial = false;
  trace.forEach((e, i) => {
    if (e.type !== 'selection-changed') return;
    const chord = lastChordBefore(trace, i);
    if (chord?.action !== 'extend.word.left') return;
    if (e.selected === goal.word && selectedByChord < 0) selectedByChord = i;
    else if (goal.word.includes('-') && e.selected.length > 0 && goal.word.endsWith(e.selected) && e.selected !== goal.word) selectedPartial = true;
  });
  const intermediateAt = trace.findIndex((e) => e.type === 'text-changed' && e.text === goal.intermediate);
  const method = selectedByChord >= 0 && intermediateAt > selectedByChord;
  const undone = trace.some((e, i) => e.type === 'undo' && i > intermediateAt && intermediateAt >= 0);
  const result = after.text === goal.final && intermediateAt >= 0 && undone;

  if (method && result) return finish(s.skillId, true, true, ctx, `"${goal.word}" was selected with the word-selection chord, replaced by "${goal.replacement}", and the replacement was undone.`);
  if (method && !result) {
    if (after.text === goal.intermediate) return finish(s.skillId, true, false, ctx, 'Selection and replacement were right, but the replacement was not undone. Finish with the undo chord (Cmd+Z / Ctrl+Z).', 'undo-missing');
    return finish(s.skillId, true, false, ctx, `The word was selected correctly but the final text is not "${goal.final}". Undo once after typing the replacement.`, 'result-mismatch');
  }
  const usedBackspace = actions.some((a) => a === 'backspace' || a === 'delete');
  const usedCharSelect = actions.some((a) => a.startsWith('extend.char'));
  const usedWordChord = actions.includes('extend.word.left');
  const tail = result ? ' The final text is right, but the skill being practised is the word-selection chord.' : '';
  if (selectedPartial && !usedWordChord) selectedPartial = false;
  if (selectedPartial) return finish(s.skillId, false, result, ctx, `The chord selected only part of "${goal.word}": a hyphen is a word break. Press the same chord again until the whole word is selected, then type.${tail}`, 'hyphen-is-a-word-break');
  if (usedBackspace && !usedWordChord) return finish(s.skillId, false, result, ctx, `You deleted characters one by one instead of selecting "${goal.word}" with the word-selection chord (Shift extends the selection, Option/Ctrl changes the unit to a word).${tail}`, 'deleted-characters-one-by-one');
  if (usedCharSelect && !usedWordChord) return finish(s.skillId, false, result, ctx, `You extended the selection character by character. Add the word modifier (Option on macOS, Ctrl on Windows/Linux) to Shift+← to select the whole word in one press.${tail}`, 'selected-by-character');
  if (usedWordChord && selectedByChord < 0) return finish(s.skillId, false, result, ctx, `The word-selection chord was used but never produced exactly "${goal.word}" — check where the caret was before pressing it (it must be at the end of the word).${tail}`, 'selection-boundary');
  if (intermediateAt < 0) return finish(s.skillId, false, false, ctx, `The text never became "${goal.intermediate}". Select "${goal.word}" with the chord, then type "${goal.replacement}".`, 'replacement-missing');
  return finish(s.skillId, false, result, ctx, `"${goal.word}" was not selected by the word-selection chord.${tail}`, 'word-not-selected-by-chord');
}

/* ------------------------------------------------------------------ trackpad */

export function gradeTrackpad(s: TrackpadScenario, before: DesktopState, after: DesktopState, trace: readonly DesktopEvent[], ctx: GradeContext): InputGradeResult {
  switch (s.goal.kind) {
    case 'overview-choose': {
      const goal = s.goal;
      const target = getWindow(after, goal.targetWindowId);
      const kept = goal.mustKeep.every((id) => getWindow(after, id) !== undefined);
      const result = target !== undefined && kept && after.focusedWindowId === goal.targetWindowId && after.overview === null;
      const openedAt = trace.findIndex((e) => e.type === 'overview-opened');
      const chosenAt = trace.findIndex((e, i) => e.type === 'window-chosen' && e.windowId === goal.targetWindowId && i > openedAt && openedAt >= 0);
      const method = openedAt >= 0 && chosenAt > openedAt;
      const unsupported = trace.filter((e) => e.type === 'unsupported');
      if (method && result) return finish(s.skillId, true, true, ctx, 'The overview showed every window; you chose the notes window and the terminal is still open.');
      if (!kept) return finish(s.skillId, method, false, ctx, 'A window that had to stay open is gone.', 'window-lost');
      if (openedAt < 0) {
        const overviewUnsupported = unsupported.find((e) => e.reason.startsWith('overview-'));
        if (overviewUnsupported !== undefined) return finish(s.skillId, false, result, ctx, `The gesture did not open an overview on this profile (${overviewUnsupported.reason}). Use the keyboard equivalent listed for the profile, or check the settings path.`, 'overview-gesture-unavailable');
        if (result) return finish(s.skillId, false, true, ctx, 'You reached the notes window by clicking through, without opening the overview. The skill being practised is revealing all windows first.', 'clicked-through-without-overview');
        return finish(s.skillId, false, false, ctx, 'The overview was never opened. Use the overview gesture of your profile or its keyboard equivalent.', 'overview-not-opened');
      }
      const wrong = trace.find((e, i) => e.type === 'window-chosen' && i > openedAt && e.windowId !== goal.targetWindowId);
      if (wrong !== undefined) return finish(s.skillId, false, result, ctx, 'The overview opened, but a different window was chosen. Read the titles before choosing.', 'wrong-window-chosen');
      if (before.workspace !== goal.targetWorkspace && after.workspace !== goal.targetWorkspace) return finish(s.skillId, false, false, ctx, 'The notes window is on another workspace; the overview only shows the current one. Switch workspace first.', 'target-on-other-workspace');
      return finish(s.skillId, false, result, ctx, 'The overview opened but the notes window was not chosen from it.', 'window-not-chosen');
    }
    case 'scroll-select': {
      const goal = s.goal;
      const selected = after.selection?.windowId === goal.windowId && after.selection.itemId === goal.itemId;
      const visible = isItemVisible(after, goal.windowId, goal.itemId);
      const result = selected && visible;
      const scrolls = trace.filter((e): e is Extract<DesktopEvent, { type: 'scrolled' }> => e.type === 'scrolled' && e.windowId === goal.windowId && (e.from.y !== e.to.y || e.from.x !== e.to.x));
      const selectedAt = trace.findIndex((e) => e.type === 'item-selected' && e.itemId === goal.itemId);
      const method = scrolls.length > 0 && selectedAt >= 0 && trace.findIndex((e) => e.type === 'scrolled') < selectedAt;
      if (method && result) return finish(s.skillId, true, true, ctx, 'You scrolled until the item was visible and selected it.');
      const item = getWindow(before, goal.windowId)?.items?.find((i) => i.id === goal.itemId);
      const startY = getWindow(before, goal.windowId)?.scroll.y ?? 0;
      const wrongWay = item !== undefined && scrolls.length > 0 && scrolls.every((e) => Math.sign(e.to.y - e.from.y) !== Math.sign(item.y - startY));
      if (wrongWay) return finish(s.skillId, false, false, ctx, 'Every scroll moved the content away from the target. Check the scrolling direction setting: with natural scrolling the content follows your fingers.', 'scroll-direction-reversed');
      if (scrolls.length === 0) return finish(s.skillId, false, result, ctx, 'No scroll changed the position. Slide two fingers on the pad over the document.', 'no-scroll');
      if (!selected) return finish(s.skillId, false, false, ctx, 'The item was not selected. Once it is visible, tap it.', 'item-not-selected');
      return finish(s.skillId, method, result, ctx, 'The selection is right but the item is not fully visible in the window.', 'item-not-visible');
    }
    case 'context-menu': {
      const goal = s.goal;
      const menu = trace.find((e) => e.type === 'context-menu');
      const onTarget = trace.some((e) => e.type === 'context-menu' && e.windowId === goal.windowId && e.itemId === goal.itemId);
      const result = after.contextMenu?.itemId === goal.itemId && after.contextMenu.windowId === goal.windowId;
      if (onTarget && result) return finish(s.skillId, true, true, ctx, 'The context menu opened on the designated item with a secondary click.');
      if (menu !== undefined && !onTarget) return finish(s.skillId, false, false, ctx, 'A context menu opened, but on another item. Point at the designated item first.', 'menu-on-wrong-item');
      if (trace.some((e) => e.type === 'unsupported' && e.reason === 'no-item-under-pointer')) return finish(s.skillId, false, false, ctx, 'The secondary click landed on empty space. Point at the item, then two-finger tap.', 'secondary-click-missed-item');
      return finish(s.skillId, false, result, ctx, 'No context menu was opened. Use a two-finger tap (or the configured secondary click) on the item.', 'no-secondary-click');
    }
  }
}

/* ------------------------------------------------------------------ dispatcher */

export function grade(
  scenario: InputScenario,
  before: EditorState | DesktopState | World,
  after: EditorState | DesktopState | World,
  trace: readonly (InputEvent | DesktopEvent | WorldEvent)[],
  ctx: GradeContext,
): InputGradeResult {
  if (isWorldScenario(scenario)) return gradeWorld(scenario, before as World, after as World, trace as readonly WorldEvent[], ctx, ctx.profile);
  if (scenario.kind === 'keyboard') {
    return gradeKeyboard(scenario, before as EditorState, after as EditorState, trace as readonly InputEvent[], ctx);
  }
  return gradeTrackpad(scenario, before as DesktopState, after as DesktopState, trace as readonly DesktopEvent[], ctx);
}

/** Convenience: profile-aware explanation prefix the UI may show. */
export function evidenceLabel(evidence: EvidenceMode, _profile: DesktopProfileId): string {
  switch (evidence) {
    case 'observed':
      return 'Observed input';
    case 'simulated':
      return 'Simulated gesture';
    case 'self-report':
      return 'Self-reported';
  }
}
