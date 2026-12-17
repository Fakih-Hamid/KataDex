// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStorage } from '@/engine/review/storage';
import { AppStateProvider } from '../state/AppState';
import type { AttemptReport, ExerciseProps } from '../state/contracts';
import { InputExercise } from './InputExercise';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(props: ExerciseProps) {
  act(() => {
    root.render(
      <AppStateProvider storage={createStorage(null)}>
        <InputExercise {...props} />
      </AppStateProvider>,
    );
  });
}

function key(el: Element, init: KeyboardEventInit) {
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
    el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, cancelable: true, ...init }));
  });
}

function click(el: Element) {
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

function buttonByText(text: string): HTMLButtonElement {
  const b = Array.from(container.querySelectorAll('button')).find((x) => x.textContent?.trim() === text);
  if (!b) throw new Error(`button not found: ${text}`);
  return b;
}

describe('InputExercise · keyboard (kbd-k03-select-word-a, macOS, independent)', () => {
  it('grades real KeyboardEvents on the focused editor: Option+Shift+← , type "file", Cmd+Z → success', () => {
    const onResult = vi.fn<(r: AttemptReport) => void>();
    render({ scenarioId: 'kbd-k03-select-word-a', mode: 'independent', profile: 'macos', onResult, onAssisted: vi.fn() });

    const editor = container.querySelector('[role="textbox"]') as HTMLDivElement;
    expect(editor).not.toBeNull();
    expect(editor.textContent).toContain('The report is ready.');
    act(() => editor.focus());
    expect(document.activeElement).toBe(editor);

    key(editor, { key: 'ArrowLeft', code: 'ArrowLeft', altKey: true, shiftKey: true });
    const mark = editor.querySelector('mark');
    expect(mark?.textContent).toBe('report');

    for (const ch of 'file') key(editor, { key: ch, code: `Key${ch.toUpperCase()}` });
    expect(editor.textContent).toContain('The file is ready.');

    key(editor, { key: 'z', code: 'KeyZ', metaKey: true });
    expect(editor.textContent).toContain('The report is ready.');

    click(buttonByText('Check my attempt'));

    expect(onResult).toHaveBeenCalled();
    const report = onResult.mock.calls[0]?.[0];
    expect(report).toMatchObject({
      skillId: 'keyboard.select.word-back',
      track: 'keyboard',
      profile: 'macos',
      variantId: 'kbd-k03-select-word-a',
      evidence: 'observed',
      outcome: 'success',
      methodDemonstrated: true,
    });
    // One result per attempt: the check button re-announces instead of reporting twice.
    expect(onResult).toHaveBeenCalledTimes(1);
  });

  it('does not capture keys when the editor is not focused and leaves Tab alone', () => {
    const onResult = vi.fn<(r: AttemptReport) => void>();
    render({ scenarioId: 'kbd-k03-select-word-a', mode: 'independent', profile: 'macos', onResult, onAssisted: vi.fn() });
    const editor = container.querySelector('[role="textbox"]') as HTMLDivElement;
    key(editor, { key: 'Backspace', code: 'Backspace' });
    expect(editor.textContent).toContain('The report is ready.');
    act(() => editor.focus());
    const tab = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true });
    act(() => {
      editor.dispatchEvent(tab);
    });
    expect(tab.defaultPrevented).toBe(false);
  });
});

describe('InputExercise · trackpad (pad-g07-overview-a, Windows 11, independent)', () => {
  it('on-screen "Swipe up (3 fingers)" opens Task View; choosing the notes tile → success', () => {
    const onResult = vi.fn<(r: AttemptReport) => void>();
    render({ scenarioId: 'pad-g07-overview-a', mode: 'independent', profile: 'windows11', onResult, onAssisted: vi.fn() });

    click(buttonByText('Swipe up (3 fingers)'));
    const tiles = Array.from(container.querySelectorAll('[data-tile][role="button"]'));
    expect(tiles.length).toBe(3);
    const notes = tiles.find((el) => el.getAttribute('aria-label')?.includes('Notes'));
    expect(notes).toBeDefined();
    click(notes as Element);

    expect(onResult).toHaveBeenCalledTimes(1);
    expect(onResult.mock.calls[0]?.[0]).toMatchObject({
      skillId: 'trackpad.windows.overview',
      track: 'trackpad',
      profile: 'windows11',
      variantId: 'pad-g07-overview-a',
      evidence: 'simulated',
      outcome: 'success',
      methodDemonstrated: true,
    });
    // The terminal is still listed as open.
    expect(container.textContent).toContain('Terminal — user@lab');
  });
});
