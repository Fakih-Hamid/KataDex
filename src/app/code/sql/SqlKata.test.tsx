// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStateProvider, useAppState } from '@/app/state/AppState';
import { createStorage } from '@/engine/review/storage';
import { challengeAt, predictOptions, type ChallengeInstance } from '@/engine/sql';
import { SqlKata } from './SqlKata';
import { SqlExercise } from './SqlExercise';
import { findKata, katasFor } from './kata';
import type { AttemptReport } from '@/app/state/contracts';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container = document.createElement('div');
let root: Root | null = null;
let records: () => readonly { skillId: string; profile: string; track?: string }[] = () => [];

function Probe() {
  const app = useAppState();
  records = () => app.records;
  return null;
}

function mount(node: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  const r = createRoot(container);
  root = r;
  act(() => {
    r.render(
      <AppStateProvider storage={createStorage(null)}>
        <Probe />
        {node}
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

function type(sql: string) {
  const ta = container.querySelector<HTMLTextAreaElement>('[data-testid="sql-editor"]');
  if (!ta) throw new Error('no editor');
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  act(() => {
    setter?.call(ta, sql);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function run(sql: string) {
  type(sql);
  click(container.querySelector('[data-testid="sql-run"]'));
}

function flash(): string {
  return container.querySelector('[data-testid="sql-kata-flash"]')?.textContent ?? '';
}

/** Answer the current challenge the way a learner would in the tool. */
function solve(c: ChallengeInstance) {
  if (c.kind === 'predict' || c.kind === 'choice') {
    const right = predictOptions(c).find((o) => o.correct);
    click(container.querySelector(`button[data-option-id="${right?.id ?? ''}"]`));
  } else if (c.kind === 'rollback') {
    run(c.starter);
    expect(flash()).not.toContain('✓');
    run('ROLLBACK;');
  } else run(c.solution ?? '');
}

function next(c: ChallengeInstance) {
  if (c.kind === 'predict' || c.kind === 'choice') click(container.querySelector('[data-testid="sql-next"]'));
  else
    act(() => {
      container.querySelector('[data-testid="sql-kata"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
}

beforeEach(() => {
  window.location.hash = '';
});
afterEach(() => {
  const r = root;
  if (r !== null) act(() => r.unmount());
  root = null;
  container.remove();
  vi.useRealTimers();
});

describe('SqlKata', () => {
  it('lists one kata per module, Q01–Q08', () => {
    expect(katasFor().map((k) => k.id)).toEqual(['Q01', 'Q02', 'Q03', 'Q04', 'Q05', 'Q06', 'Q07', 'Q08']);
    for (const k of katasFor()) expect(k.skills.length).toBeGreaterThanOrEqual(4);
    expect(findKata('q05')?.id).toBe('Q05');
  });

  for (const id of ['Q05', 'Q07', 'Q08']) {
    it(`plays ${id} to "Kata done", recording each skill on the sql-lab profile`, () => {
      mount(<SqlKata kataId={id} onPickKata={() => undefined} />);
      const kata = findKata(id)!;
      let i = 0;
      for (let c = challengeAt(id, 0, 0); c !== null; c = challengeAt(id, ++i, 0)) {
        expect(container.querySelector('[data-testid="sql-kata-task"]')?.textContent).toContain(c.goal);
        solve(c);
        expect(flash(), `${c.scenarioId}`).toContain('✓');
        next(c);
      }
      expect(container.textContent).toContain(`Kata done: ${String(i)}/${String(i)}`);
      expect(button('Again (new variants)')).toBeDefined();
      expect(container.querySelector('a[href*="#/"]')).not.toBeNull();
      const mine = records().filter((r) => r.profile === 'sql-lab');
      const practised = new Set(mine.map((r) => r.skillId));
      for (const s of kata.skills) expect(practised.has(s), s).toBe(true);
      // The learner's SQL is never stored.
      expect(JSON.stringify(records())).not.toContain('SELECT');
      // Again gives new variants of the same challenges.
      click(button('Again (new variants)'));
      expect(container.querySelector('[data-testid="sql-kata-task"]')?.textContent).toContain(challengeAt(id, 0, 1)!.goal);
    });
  }

  it('a known mistake flashes its named explanation and keeps the challenge; a right answer moves on after a pause', () => {
    vi.useFakeTimers();
    mount(<SqlKata kataId="Q05" onPickKata={() => undefined} />);
    const first = challengeAt('Q05', 0, 0)!;
    run(first.traps[0]?.sql ?? '');
    expect(flash()).toContain('✗');
    expect(flash()).toContain('ON');
    expect(container.querySelector('[data-testid="sql-kata-task"]')?.textContent).toContain(first.goal);
    run(first.solution ?? '');
    expect(flash()).toContain('✓');
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(container.querySelector('[data-testid="sql-kata-task"]')?.textContent).toContain(challengeAt('Q05', 1, 0)!.goal);
    // Only the first answer of the challenge was recorded: it was a miss.
    const r = records().filter((x) => x.profile === 'sql-lab');
    expect(r).toHaveLength(1);
  });

  it('an SQL error is shown with its hint and is not an attempt', () => {
    mount(<SqlKata kataId="Q01" onPickKata={() => undefined} />);
    run('SELEC * FROM devices');
    expect(container.querySelector('[data-testid="sql-error"]')?.textContent).toContain('near "SELEC": syntax error');
    expect(flash()).toBe('');
    expect(records()).toHaveLength(0);
  });

  it('the hint key shows hints and marks the attempt assisted', () => {
    mount(<SqlKata kataId="Q02" onPickKata={() => undefined} />);
    click(container.querySelector('button[aria-label^="Hint"]'));
    expect(container.textContent).toContain('Hint 1/3');
    const c = challengeAt('Q02', 0, 0)!;
    solve(c);
    next(c);
    const dots = Array.from(container.querySelectorAll('li[data-state]')).map((d) => d.getAttribute('data-state'));
    expect(dots[0]).toBe('assisted');
  });

  it('a LEFT JOIN shows the unmatched rows padded with NULL in the JOIN stage', () => {
    mount(<SqlKata kataId="Q05" onPickKata={() => undefined} />);
    run('SELECT d.hostname, u.username FROM devices d LEFT JOIN users u ON u.id = d.owner_id');
    click(container.querySelector('[data-testid="sql-pipeline"] button[data-stage="join"]'));
    const view = container.querySelector('[data-testid="sql-stage-join"]');
    const unmatched = view?.querySelectorAll('tr[data-state="unmatched"]') ?? [];
    expect(unmatched.length).toBe(5);
    expect(unmatched[0]?.textContent).toContain('NULL');
    expect(unmatched[0]?.textContent).toContain('no match');
  });

  it('UPDATE without WHERE shows the diff, the nudge and a named mistake', () => {
    mount(<SqlKata kataId="Q07" onPickKata={() => undefined} />);
    const c = challengeAt('Q07', 0, 0)!;
    run(c.solution ?? '');
    next(c);
    const upd = challengeAt('Q07', 1, 0)!;
    run(upd.starter);
    expect(flash()).toContain('✗');
    expect(container.querySelector('[data-testid="sql-nowhere-nudge"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="sql-stage-write"] td[data-changed="true"]')).not.toBeNull();
    click(container.querySelector('[data-testid="sql-reset"]'));
    run(upd.solution ?? '');
    expect(flash()).toContain('✓');
  });
});

describe('SqlExercise', () => {
  it('reports the first graded answer once and the first hint as assisted', () => {
    const results: AttemptReport[] = [];
    let assisted = 0;
    mount(<SqlExercise scenarioId="sql-q06-is-null-b" mode="independent" onResult={(r) => results.push(r)} onAssisted={() => assisted++} compact />);
    click(container.querySelector('button[aria-label^="Hint"]'));
    click(container.querySelector('button[aria-label^="Hint"]'));
    expect(assisted).toBe(1);
    run("SELECT * FROM devices WHERE os = NULL");
    run('SELECT 1');
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ track: 'sql', profile: 'sql-lab', evidence: 'simulated', outcome: 'missed', variantId: 'sql-q06-is-null-b' });
  });

  it('names an unknown scenario', () => {
    mount(<SqlExercise scenarioId="sql-nope" mode="independent" onResult={() => undefined} onAssisted={() => undefined} />);
    expect(container.textContent).toContain('sql-nope');
  });
});
