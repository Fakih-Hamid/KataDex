// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStateProvider, useAppState } from '@/app/state/AppState';
import { createStorage } from '@/engine/review/storage';
import { kataChallenges, skillsForPyModule, type Challenge } from '@/engine/python';
import { PythonKata } from './PythonKata';
import { PythonExercise } from './PythonExercise';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let records: () => readonly { skillId: string; profile: string; lastOutcome: string | null; misconception: string | null }[] = () => [];

function Probe() {
  const app = useAppState();
  records = () => app.records;
  return null;
}

function render(node: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <AppStateProvider storage={createStorage(null)}>
        <Probe />
        {node}
      </AppStateProvider>,
    );
  });
}

const $ = (sel: string) => container.querySelector(sel);

function click(el: Element | null | undefined) {
  if (!el) throw new Error('element not found');
  act(() => {
    (el as HTMLElement).click();
  });
}

function type(code: string) {
  const area = $('[data-testid="py-editor"]') as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(area, code);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function enter() {
  act(() => {
    $('[data-testid="py-kata"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
}

function solve(c: Challenge) {
  if (c.kind === 'predict') {
    click($('button[data-testid="py-option"][data-correct="true"]'));
  } else {
    type(c.solution ?? c.code);
    click($('[data-testid="py-run"]'));
  }
}

const flash = () => $('[data-testid="py-kata-flash"]')?.textContent ?? '';

beforeEach(() => {
  window.location.hash = '';
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe('PythonKata', () => {
  it.each(['P01', 'P03', 'P05', 'P08'])('plays %s to "Kata done", recording each skill on the python-lab profile', (id) => {
    render(<PythonKata kataId={id} onPickKata={() => undefined} />);
    const cs = kataChallenges(id, 0);
    cs.forEach((c, i) => {
      expect($('[data-testid="py-kata-task"]')?.textContent).toContain(c.goal);
      solve(c);
      expect(flash(), `challenge ${String(i + 1)}`).toContain('✓');
      if (c.kind === 'predict') click($('[data-testid="py-next"]'));
      else enter();
    });
    expect(container.textContent).toContain(`Kata done: ${String(cs.length)}/${String(cs.length)}`);
    expect($('[data-testid="py-again"]')).not.toBeNull();
    const practised = new Set(records().filter((r) => r.profile === 'python-lab').map((r) => r.skillId));
    for (const s of skillsForPyModule(id)) expect(practised.has(s)).toBe(true);
  });

  it('running the untouched starter only draws it; a trap names its confusion; the next challenge follows', () => {
    vi.useFakeTimers();
    render(<PythonKata kataId="P03" onPickKata={() => undefined} />);
    const [first, second] = kataChallenges('P03', 0);
    click($('[data-testid="py-run"]'));
    expect(flash()).toContain('starting code');
    expect(records()).toHaveLength(0);
    // The list object is drawn as indexed cells.
    expect($('[data-testid="py-object"][data-object-type="list"]')).not.toBeNull();
    const trap = first!.traps.find((t) => t.code !== undefined)!;
    type(trap.code!);
    click($('[data-testid="py-run"]'));
    expect(flash()).toContain('✗');
    expect(flash()).toContain(trap.text);
    expect(records()[0]?.misconception).toBe(trap.misconception);
    solve(first!);
    expect(flash()).toContain('✓');
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect($('[data-testid="py-kata-task"]')?.textContent).toContain(second!.goal);
    // Only the first answer was recorded.
    expect(records().filter((r) => r.skillId === first!.skillId)).toHaveLength(1);
  });

  it('steps back through the trace and flags the current line', () => {
    render(<PythonKata kataId="P03" onPickKata={() => undefined} />);
    const [first] = kataChallenges('P03', 0);
    solve(first!);
    const text = () => $('[data-testid="py-step-text"]')?.textContent ?? '';
    const end = text();
    click($('[data-testid="py-step-back"]'));
    expect(text()).not.toBe(end);
    expect($('[data-testid="py-current-line"]')).not.toBeNull();
    expect($('[data-testid="py-memory"]')).not.toBeNull();
  });

  it('a fix challenge opens with its traceback and a friendly explanation', () => {
    render(<PythonKata kataId="P08" onPickKata={() => undefined} />);
    const fix = kataChallenges('P08', 0).findIndex((c) => c.kind === 'fix');
    for (let i = 0; i < fix; i++) click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Skip'));
    expect($('[data-testid="py-kata-task"]')?.getAttribute('data-kind')).toBe('fix');
    expect($('[data-testid="py-traceback"]')?.textContent).toMatch(/Error/);
    expect($('[data-testid="py-error-line"]')).not.toBeNull();
  });

  it('the hint key shows hints and marks the attempt assisted', () => {
    render(<PythonKata kataId="P02" onPickKata={() => undefined} />);
    click($('[data-testid="py-hint-key"]'));
    expect(container.textContent).toContain('Hint 1/3');
    const [c] = kataChallenges('P02', 0);
    solve(c!);
    if (c!.kind === 'predict') click($('[data-testid="py-next"]'));
    else enter();
    const dots = Array.from(container.querySelectorAll('li[data-state]')).map((d) => d.getAttribute('data-state'));
    expect(dots[0]).toBe('assisted');
    expect(records()[0]?.lastOutcome).toBe('assisted');
  });
});

describe('PythonExercise', () => {
  it('plays one review scenario and reports once', () => {
    const results: string[] = [];
    render(<PythonExercise scenarioId="py-p03-alias-b" mode="independent" onResult={(r) => results.push(`${r.skillId}:${r.outcome}`)} onAssisted={() => undefined} />);
    click($('button[data-testid="py-option"]:not([data-correct])'));
    click($('button[data-testid="py-option"][data-correct="true"]'));
    expect(results).toEqual(['python.list.alias:missed']);
    expect($('[data-testid="py-object"][data-object-type="list"]')).not.toBeNull();
  });
});
