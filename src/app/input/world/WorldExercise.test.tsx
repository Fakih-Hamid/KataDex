// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStorage } from '@/engine/review/storage';
import { AppStateProvider } from '../../state/AppState';
import type { AttemptReport, ExerciseProps } from '../../state/contracts';
import { InputExercise } from '../InputExercise';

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

function keydown(el: Element, init: KeyboardEventInit): KeyboardEvent {
  const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => {
    el.dispatchEvent(ev);
    el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, cancelable: true, ...init }));
  });
  return ev;
}

function click(el: Element) {
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

function button(text: string | RegExp): HTMLButtonElement {
  const b = Array.from(container.querySelectorAll('button')).find((x) => (typeof text === 'string' ? x.textContent?.trim() === text : text.test(x.textContent ?? '')));
  if (!b) throw new Error(`button not found: ${String(text)}`);
  return b;
}

function screen(): HTMLElement {
  const el = container.querySelector('[role="application"]');
  if (!(el instanceof HTMLElement)) throw new Error('no simulated screen');
  return el;
}

describe('WorldExercise · Windows 11 browser: reopen a closed tab with real keys', () => {
  it('Ctrl + Shift + T on the focused screen reopens the tab and reports an observed success', () => {
    const onResult = vi.fn<(r: AttemptReport) => void>();
    render({ scenarioId: 'kbd-k06-reopen-tab-a', mode: 'independent', profile: 'windows11', onResult, onAssisted: vi.fn() });
    const scr = screen();
    // Keys are ignored until the simulated screen has focus.
    keydown(scr, { key: 'T', code: 'KeyT', ctrlKey: true, shiftKey: true });
    expect(onResult).not.toHaveBeenCalled();

    act(() => scr.focus());
    expect(document.activeElement).toBe(scr);
    const ev = keydown(scr, { key: 'T', code: 'KeyT', ctrlKey: true, shiftKey: true });
    expect(ev.defaultPrevented).toBe(true);
    expect(container.textContent).toContain('Q1 report');
    expect(onResult).toHaveBeenCalledTimes(1);
    expect(onResult.mock.calls[0]?.[0]).toMatchObject({ skillId: 'keyboard.browser.reopen-closed-tab', track: 'keyboard', profile: 'windows11', evidence: 'observed', outcome: 'success', methodDemonstrated: true });
  });

  it('an unbound chord is not prevented and Tab still moves focus', () => {
    render({ scenarioId: 'kbd-k06-reopen-tab-a', mode: 'independent', profile: 'windows11', onResult: vi.fn(), onAssisted: vi.fn() });
    const scr = screen();
    act(() => scr.focus());
    expect(keydown(scr, { key: 'F9', code: 'F9', ctrlKey: true, altKey: true, shiftKey: true }).defaultPrevented).toBe(false);
    expect(keydown(scr, { key: 'Tab', code: 'Tab' }).defaultPrevented).toBe(false);
  });
});

describe('WorldExercise · macOS Finder: show hidden files', () => {
  it('Shift + Command + . shows the dot files', () => {
    const onResult = vi.fn<(r: AttemptReport) => void>();
    render({ scenarioId: 'kbd-k06-show-hidden-a', mode: 'independent', profile: 'macos', onResult, onAssisted: vi.fn() });
    expect(container.textContent).not.toContain('.ssh');
    const scr = screen();
    act(() => scr.focus());
    keydown(scr, { key: '>', code: 'Period', metaKey: true, shiftKey: true });
    expect(container.textContent).toContain('.ssh');
    expect(onResult.mock.calls[0]?.[0]).toMatchObject({ skillId: 'keyboard.files.show-hidden', profile: 'macos', outcome: 'success' });
  });

  it('Command + . without Shift is explained as a confusion, not graded as success', () => {
    const onResult = vi.fn<(r: AttemptReport) => void>();
    render({ scenarioId: 'kbd-k06-show-hidden-a', mode: 'independent', profile: 'macos', onResult, onAssisted: vi.fn() });
    const scr = screen();
    act(() => scr.focus());
    keydown(scr, { key: '.', code: 'Period', metaKey: true });
    expect(container.textContent).toContain('Add Shift');
    expect(onResult).not.toHaveBeenCalled();
  });
});

describe('WorldExercise · trackpad surface: workspace swipe by finger count', () => {
  it('Windows 11: three fingers switch apps (explained, not graded); four fingers reach the next desktop', () => {
    const onResult = vi.fn<(r: AttemptReport) => void>();
    render({ scenarioId: 'pad-g07-workspace-a', mode: 'independent', profile: 'windows11', onResult, onAssisted: vi.fn() });
    click(button('Swipe left (3 fingers)'));
    expect(container.textContent).toContain('use four for desktops');
    expect(onResult).not.toHaveBeenCalled();
    click(button('Swipe left (4 fingers)'));
    expect(onResult).toHaveBeenCalledTimes(1);
    expect(onResult.mock.calls[0]?.[0]).toMatchObject({ skillId: 'trackpad.workspace.switch', track: 'trackpad', profile: 'windows11', evidence: 'simulated', outcome: 'success' });
  });

  it('GNOME: three fingers switch workspaces', () => {
    const onResult = vi.fn<(r: AttemptReport) => void>();
    render({ scenarioId: 'pad-g07-workspace-a', mode: 'independent', profile: 'gnome', onResult, onAssisted: vi.fn() });
    click(button('Swipe left (3 fingers)'));
    expect(onResult).toHaveBeenCalledTimes(1);
    expect(onResult.mock.calls[0]?.[0]).toMatchObject({ skillId: 'trackpad.workspace.switch', profile: 'gnome', outcome: 'success' });
  });
});
