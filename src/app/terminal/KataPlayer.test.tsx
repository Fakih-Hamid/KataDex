// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppStateProvider } from '@/app/state/AppState';
import type { AttemptReport } from '@/app/state/contracts';
import { createStorage } from '@/engine/review/storage';
import { getScenario } from '@/engine/terminal';
import { ADVANCE_DELAY_MS, KataPlayer } from './KataPlayer';
import { kataById, moduleKata, type Kata } from './kata';
import { TerminalExercise } from './TerminalExercise';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function mount(node: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<AppStateProvider storage={createStorage(null)}>{node}</AppStateProvider>);
  });
}
function button(text: string): HTMLButtonElement {
  const b = Array.from(container.querySelectorAll('button')).find((x) => (x.textContent ?? '').trim().includes(text) || x.getAttribute('aria-label') === text);
  if (!b) throw new Error(`No button "${text}"`);
  return b;
}
function click(el: Element) {
  act(() => (el as HTMLElement).click());
}
function run(line: string) {
  const input = container.querySelector<HTMLInputElement>('input[type="text"]');
  if (!input) throw new Error('No accessible input');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, line);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  click(button('Run'));
}
const strip = () => container.querySelector('[data-objective]');

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe('files goal scenario through the accessible input', () => {
  it('mkdir drafts meets the goal: checklist ticks, flash shows, success is reported', () => {
    const onResult = vi.fn<(r: AttemptReport) => void>();
    mount(<TerminalExercise scenarioId="term-05-make-dir-b" mode="independent" profile="linux-bash" onResult={onResult} onAssisted={() => undefined} />);
    click(button('Accessible transcript and input'));
    expect(container.querySelector('[data-check]')?.getAttribute('data-check')).toBe('open');
    expect(container.textContent).toContain('Create a folder named drafts.');
    run('mkdir drafts');
    expect(container.querySelector('[data-check]')?.getAttribute('data-check')).toBe('met');
    expect(container.querySelector('[data-flash]')?.textContent).toContain('mkdir drafts');
    expect(strip()?.getAttribute('data-objective')).toBe('success');
    expect(onResult).toHaveBeenCalledTimes(1);
    expect(onResult.mock.calls[0]![0]).toMatchObject({ outcome: 'success', skillId: 'terminal.files.make-dir', variantId: 'term-05-make-dir-b' });
    expect(container.querySelector('[role="treeitem"][data-path="/home/user/drafts"]')).not.toBeNull();
  });

  it('a wrong attempt shows its misconception in one sentence', () => {
    const onResult = vi.fn<(r: AttemptReport) => void>();
    mount(<TerminalExercise scenarioId="term-05-delete-folder-a" mode="independent" profile="linux-bash" onResult={onResult} onAssisted={() => undefined} />);
    click(button('Accessible transcript and input'));
    run('rmdir build');
    expect(container.querySelector('[data-feedback="misconception"]')?.textContent).toMatch(/only removes empty folders/);
    expect(strip()?.getAttribute('data-objective')).toBe('pending');
    run('rm -r build');
    expect(strip()?.getAttribute('data-objective')).toBe('success');
  });

  it('the ? key shows hints and marks the attempt assisted', () => {
    const onResult = vi.fn<(r: AttemptReport) => void>();
    const onAssisted = vi.fn();
    mount(<TerminalExercise scenarioId="term-05-make-dir-b" mode="independent" profile="windows-cmd" onResult={onResult} onAssisted={onAssisted} />);
    click(button('Hint 1/3'));
    expect(onAssisted).toHaveBeenCalledTimes(1);
    click(button('Accessible transcript and input'));
    run('md drafts');
    expect(onResult.mock.calls[0]![0].outcome).toBe('assisted');
  });
});

describe('kata flow', () => {
  function twoChallengeKata(): Kata {
    const k = moduleKata('05', 'linux-bash')!;
    return { ...k, challenges: k.challenges.filter((c) => ['term-05-make-dir-a', 'term-05-new-file-a'].includes(c.scenarioId)) };
  }

  it('auto-advances after the goal, resets quietly, and ends with the kata line', () => {
    vi.useFakeTimers();
    const kata = twoChallengeKata();
    expect(kata.challenges).toHaveLength(2);
    const onResult = vi.fn<(r: AttemptReport) => void>();
    mount(<KataPlayer kata={kata} profile="linux-bash" mode="independent" onResult={onResult} onAssisted={() => undefined} onAgain={() => undefined} />);
    click(button('Accessible transcript and input'));
    expect(container.querySelectorAll('[aria-current="step"]')).toHaveLength(1);
    run('mkdir -p project/src/utils');
    expect(container.querySelector('[data-flash]')).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(ADVANCE_DELAY_MS + 10);
    });
    expect(container.textContent).toContain(getScenario('term-05-new-file-a')!.goal);
    expect(container.querySelector('[data-notice="fresh"]')?.textContent).toBe('Fresh terminal for this challenge.');
    run('touch todo.txt');
    // Enter on an empty line moves on at once.
    run('');
    expect(container.querySelector('[data-kata-done]')?.textContent).toContain('Kata done: 2/2');
    expect(onResult).toHaveBeenCalledTimes(2);
    expect(button('Again (new variants)')).toBeTruthy();
  });

  it('Skip moves on without recording', () => {
    const kata = twoChallengeKata();
    const onResult = vi.fn<(r: AttemptReport) => void>();
    mount(<KataPlayer kata={kata} profile="linux-bash" mode="independent" onResult={onResult} onAssisted={() => undefined} />);
    click(button('Skip'));
    click(button('Skip'));
    expect(container.querySelector('[data-kata-done]')?.textContent).toContain('Kata done: 0/2');
    expect(onResult).not.toHaveBeenCalled();
  });

  it('a predict challenge is answered in the strip, then the act challenge chains in the same session', () => {
    vi.useFakeTimers();
    const kata = kataById('terminal-02-navigate', 'linux-bash')!;
    mount(<KataPlayer kata={kata} profile="linux-bash" mode="independent" onResult={() => undefined} onAssisted={() => undefined} />);
    expect(container.textContent).toContain('You are in Documents.');
    expect(container.querySelector('[data-objective] code')?.textContent).toBe('cd ..');
    click(button('Photos'));
    expect(container.querySelector('[data-feedback="misconception"]')).not.toBeNull();
    click(button('user'));
    expect(container.querySelector('[data-flash]')).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(ADVANCE_DELAY_MS + 10);
    });
    expect(container.textContent).toContain(getScenario('term-02-parent-a')!.goal);
    expect(container.querySelector('[data-notice="fresh"]')).toBeNull();
  });
});
