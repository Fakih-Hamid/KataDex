// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStateProvider, useAppState } from '@/app/state/AppState';
import { createStorage } from '@/engine/review/storage';
import { getDrill, referenceAnswer, type Drill } from '@/engine/soc';
import { SocKata } from './SocKata';
import { drillFor, findKata } from './kata';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let records: () => readonly { skillId: string; profile: string }[] = () => [];

function Probe() {
  const app = useAppState();
  records = () => app.records;
  return null;
}

function render(kataId: string) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <AppStateProvider storage={createStorage(null)}>
        <Probe />
        <SocKata kataId={kataId} onPickKata={() => undefined} />
      </AppStateProvider>,
    );
  });
}

function click(el: Element | null | undefined) {
  if (!el) throw new Error('element not found');
  act(() => {
    (el as HTMLElement).click();
  });
}

function button(text: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find((b) => (b.textContent ?? '').trim() === text);
}

/** Answer the current drill with its reference answer, the way a learner would in the tool. */
function solve(d: Drill) {
  const answer = referenceAnswer(d);
  const ask = d.ask;
  if (ask.kind === 'choose') {
    click(container.querySelector(`button[data-option-id="${answer[0] ?? ''}"]`));
  } else if (ask.kind === 'pick') {
    for (const id of answer) click(container.querySelector(`button[aria-label="Pick ${id}"]`));
    if (ask.count > 1) click(button('Check'));
  } else {
    // Bubble each target item up to its place.
    answer.forEach((id, target) => {
      for (;;) {
        const now = Array.from(container.querySelectorAll('[data-order-id]')).map((e) => e.getAttribute('data-order-id'));
        if (now.indexOf(id) <= target) break;
        click(container.querySelector(`button[aria-label="Move up: ${id}"]`));
      }
    });
    click(button('Check'));
  }
}

function enter() {
  act(() => {
    container.querySelector('[data-testid="soc-kata"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
}

beforeEach(() => {
  window.location.hash = '';
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe('SocKata', () => {
  it('plays S02 to "Kata done", recording each skill on the soc-lab profile', () => {
    render('S02');
    const kata = findKata('S02')!;
    expect(container.querySelector('[data-testid="soc-drill-console"]')).not.toBeNull();
    kata.challenges.forEach((c, i) => {
      const d = getDrill(drillFor(c, 0))!;
      expect(container.querySelector('[data-testid="soc-kata-task"]')?.textContent).toContain(d.goal);
      solve(d);
      expect(container.querySelector('[data-testid="soc-kata-flash"]')?.textContent, `challenge ${String(i + 1)}`).toContain('✓');
      enter();
    });
    expect(container.textContent).toContain(`Kata done: ${String(kata.challenges.length)}/${String(kata.challenges.length)}`);
    expect(button('Again (new variants)')).toBeDefined();
    const practised = new Set(records().filter((r) => r.profile === 'soc-lab').map((r) => r.skillId));
    for (const s of kata.skills) expect(practised.has(s)).toBe(true);
  });

  it('a trap answer flashes its explanation and keeps the challenge; the next appears after a pause', () => {
    vi.useFakeTimers();
    render('S02');
    click(container.querySelector('button[aria-label="Move up: K-1"]'));
    // Order is still K-1, K-2, K-3: the arrival order.
    click(button('Check'));
    const flash = container.querySelector('[data-testid="soc-kata-flash"]')?.textContent ?? '';
    expect(flash).toContain('✗');
    expect(flash).toContain('Arrival order');
    solve(getDrill('soc-s02-order-a')!);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(container.querySelector('[data-testid="soc-kata-task"]')?.textContent).toContain(getDrill('soc-s02-defend-a')!.goal);
  });

  it('the hint key shows hints and marks the attempt assisted', () => {
    render('S05');
    const hintKey = container.querySelector('button[aria-label^="Hint"]')!;
    click(hintKey);
    expect(container.textContent).toContain('Hint 1/3');
    solve(getDrill(drillFor(findKata('S05')!.challenges[0]!, 0))!);
    enter();
    const dots = Array.from(container.querySelectorAll('li[data-state]')).map((d) => d.getAttribute('data-state'));
    expect(dots[0]).toBe('assisted');
  });
});
