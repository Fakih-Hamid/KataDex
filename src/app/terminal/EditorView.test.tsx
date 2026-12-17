// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppStateProvider } from '@/app/state/AppState';
import type { AttemptReport } from '@/app/state/contracts';
import { createStorage } from '@/engine/review/storage';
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
function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function key(el: Element, k: string, ctrl = false) {
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, ctrlKey: ctrl, bubbles: true, cancelable: true }));
  });
}
function run(line: string) {
  const input = container.querySelector<HTMLInputElement>('input[type="text"]');
  if (!input) throw new Error('No accessible input');
  setValue(input, line);
  click(button('Run'));
}

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('text editors in the terminal', () => {
  it('nano: type a line, Ctrl+O then Enter writes the file, Ctrl+X exits', () => {
    const onResult = vi.fn<(r: AttemptReport) => void>();
    mount(<TerminalExercise scenarioId="term-19-config-d" mode="independent" profile="linux-bash" onResult={onResult} onAssisted={() => undefined} />);
    click(button('Accessible transcript and input'));
    run('nano ~/.ssh/config');
    const area = container.querySelector<HTMLTextAreaElement>('textarea');
    expect(area).not.toBeNull();
    expect(container.textContent).toContain('GNU nano 7.2');
    setValue(area!, `${area!.value}Host web\n    HostName lab.example\n`);
    expect(container.textContent).toContain('Modified');
    key(area!, 'o', true);
    const name = container.querySelector<HTMLInputElement>('form input');
    expect(name?.value).toBe('/home/user/.ssh/config');
    act(() => {
      name!.form!.requestSubmit();
    });
    expect(container.textContent).toMatch(/\[ Wrote \d+ lines \]/);
    key(container.querySelector('textarea')!, 'x', true);
    expect(container.querySelector('textarea')).toBeNull();
    expect(onResult).toHaveBeenCalled();
    expect(onResult.mock.calls[0]![0]).toMatchObject({ outcome: 'success' });
  });

  it('nano: exiting a modified buffer asks Save modified buffer?', () => {
    mount(<TerminalExercise scenarioId="term-19-config-d" mode="independent" profile="linux-bash" onResult={() => undefined} onAssisted={() => undefined} />);
    click(button('Accessible transcript and input'));
    run('nano notes.txt');
    const area = container.querySelector<HTMLTextAreaElement>('textarea')!;
    setValue(area, 'draft\n');
    click(button('Exit'));
    expect(container.textContent).toContain('Save modified buffer?');
    click(button('No'));
    expect(container.querySelector('textarea')).toBeNull();
  });

  it('Notepad: the window opens over the terminal, Ctrl+S saves, closing returns to the prompt', () => {
    const onResult = vi.fn<(r: AttemptReport) => void>();
    mount(<TerminalExercise scenarioId="term-19-hosts-f" mode="independent" profile="windows-cmd" onResult={onResult} onAssisted={() => undefined} />);
    click(button('Accessible transcript and input'));
    run('notepad %SystemRoot%\\System32\\drivers\\etc\\hosts');
    expect(container.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('hosts - Notepad');
    const area = container.querySelector<HTMLTextAreaElement>('textarea')!;
    setValue(area, `${area.value}\n203.0.113.50 newsrv.lab.example\n`);
    key(area, 's', true);
    click(button('Close Notepad'));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(onResult.mock.calls[0]![0]).toMatchObject({ outcome: 'success' });
  });
});
