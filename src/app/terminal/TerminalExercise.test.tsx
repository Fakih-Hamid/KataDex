// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStateProvider } from '@/app/state/AppState';
import type { AttemptReport } from '@/app/state/contracts';
import { createStorage } from '@/engine/review/storage';
import { TerminalExercise } from './TerminalExercise';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let onResult: ReturnType<typeof vi.fn<(r: AttemptReport) => void>>;
let onAssisted: ReturnType<typeof vi.fn<() => void>>;

function render() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <AppStateProvider storage={createStorage(null)}>
        <TerminalExercise scenarioId="term-02-parent-a" mode="independent" profile="linux-bash" onResult={onResult} onAssisted={onAssisted} />
      </AppStateProvider>,
    );
  });
}

function buttonWithText(text: string): HTMLButtonElement {
  const b = Array.from(container.querySelectorAll('button')).find((x) => (x.textContent ?? '').trim().includes(text) || (x.getAttribute('aria-label') ?? '') === text);
  if (!b) throw new Error(`No button with text "${text}"`);
  return b;
}
function click(el: Element) {
  act(() => {
    (el as HTMLElement).click();
  });
}
function typeCommand(line: string) {
  const input = container.querySelector<HTMLInputElement>('input[type="text"]');
  if (!input) throw new Error('No plain command input');
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, line);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  click(buttonWithText('Run'));
}
function markerRow(): HTMLElement {
  const row = container.querySelector<HTMLElement>('[role="treeitem"][aria-current="location"]');
  if (!row) throw new Error('No current tree row');
  return row;
}
function transcriptText(): string {
  return container.querySelector('pre')?.textContent ?? '';
}

beforeEach(() => {
  onResult = vi.fn();
  onAssisted = vi.fn();
  render();
  click(buttonWithText('Accessible transcript and input'));
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('TerminalExercise (parent directory, linux-bash, accessible mode)', () => {
  it('starts in Documents with the marker on the Documents row and no transcript', () => {
    expect(markerRow().dataset.path).toBe('/home/user/Documents');
    expect(container.querySelector('pre')).toBeNull();
    expect(onResult).not.toHaveBeenCalled();
  });

  it('a failed cd keeps the marker in place and shows the exact bash error', () => {
    typeCommand('cd Nope');
    expect(transcriptText()).toContain('/home/user/Documents$ cd Nope\n');
    expect(transcriptText()).toContain('bash: cd: Nope: No such file or directory\n');
    expect(markerRow().dataset.path).toBe('/home/user/Documents');
    expect(onResult).not.toHaveBeenCalled();
    const error = container.querySelector('[data-feedback="error"]');
    expect(error?.textContent).toContain('bash looked for Nope inside /home/user/Documents');
    expect(container.querySelector('[data-objective]')?.getAttribute('data-objective')).toBe('pending');
  });

  it('cd .. reaches home: the marker moves and onResult reports success', () => {
    typeCommand('cd Nope');
    typeCommand('cd ..');
    expect(markerRow().dataset.path).toBe('/home/user');
    expect(onResult).toHaveBeenCalledTimes(1);
    const report = onResult.mock.calls[0]![0];
    expect(report.outcome).toBe('success');
    expect(report.skillId).toBe('terminal.nav.parent');
    expect(report.variantId).toBe('term-02-parent-a');
    expect(report.profile).toBe('linux-bash');
    expect(report.evidence).toBe('observed');
    expect(onAssisted).not.toHaveBeenCalled();
    // The failed line stays in the transcript, the new prompt reflects the new location.
    expect(transcriptText()).toContain('bash: cd: Nope: No such file or directory\n');
    expect(container.textContent).toContain('/home/user$');
    expect(container.querySelector('[data-objective]')?.getAttribute('data-objective')).toBe('success');
  });

  it('a hint marks the attempt as assisted', () => {
    click(buttonWithText('Hint 1/3'));
    expect(onAssisted).toHaveBeenCalledTimes(1);
    typeCommand('cd ..');
    expect(onResult.mock.calls[0]![0].outcome).toBe('assisted');
  });
});
