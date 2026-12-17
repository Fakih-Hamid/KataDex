// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createStorage } from '@/engine/review/storage';
import { buildKata, taskAnswer, taskMisconceptions } from '@/engine/infra';
import { AppStateProvider } from '../state/AppState';
import { InfraPane } from './InfraPane';
import { katasFor } from './kata';

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  if (!root) return;
  act(() => root.unmount());
  container.remove();
  root = undefined as unknown as Root;
});

function mount(kata: string) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <AppStateProvider storage={createStorage(null)}>
        <InfraPane route={{ kind: 'infra', kata }} active scene={null} />
      </AppStateProvider>,
    );
  });
}

function click(el: Element | null | undefined): void {
  if (!el) throw new Error('element not found');
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

function enter(): void {
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
}

describe('katasFor', () => {
  it('lists all twelve infrastructure modules in curriculum order, each with skills', () => {
    const list = katasFor();
    expect(list.map((k) => k.id)).toEqual(['I01', 'I02', 'I03', 'I04', 'I05', 'I06', 'I07', 'I08', 'I09', 'I10', 'I11', 'I12']);
    expect(list.find((k) => k.id === 'I06')?.title).toBe('Active Directory');
    for (const k of list) expect(k.skills.length, k.id).toBeGreaterThanOrEqual(2);
  });
});

describe('InfraKata (I06 Active Directory)', () => {
  it('plays every challenge to "Kata done" with a Continue button and Again', () => {
    mount('I06');
    const kata = buildKata('I06', 0)!;
    expect(container.querySelector('[data-hero="directory"]')).not.toBeNull();
    // Dots without numbers.
    const dots = container.querySelectorAll('[aria-label="Progress"] li');
    expect(dots.length).toBe(kata.challenges.length);
    expect([...dots].every((d) => (d.textContent ?? '').match(/\d/) === null)).toBe(true);

    kata.challenges.forEach((c, i) => {
      expect(container.querySelector(`[data-task="${c.taskId}"]`), c.taskId).not.toBeNull();
      if (i === 0) {
        // Act in the console first: open an OU and an object, read Member Of.
        click(container.querySelector('[data-dir-container="OU-IT"]'));
        click(container.querySelector('[data-dir-object="helpdesk-01"]'));
        click(container.querySelector('[data-dir-tab="member-of"]'));
        expect(container.querySelector('[role="tabpanel"]')?.textContent).toContain('GG-Helpdesk');
        // A typical wrong answer first: one-sentence misconception, no advance.
        const wrong = Object.keys(taskMisconceptions(c.taskId))[0]!;
        click(container.querySelector(`[data-choice="${wrong}"]`));
        expect(container.querySelector('[data-feedback="misconception"]')?.textContent).toMatch(/\S/);
        expect(container.querySelector(`[data-task="${c.taskId}"]`)).not.toBeNull();
      }
      click(container.querySelector(`[data-choice="${taskAnswer(c.taskId)[0]}"]`));
      expect(container.querySelector('[data-flash="true"]')?.textContent).toContain('✓');
      enter();
    });

    const done = container.querySelector('[data-kata-done="true"]');
    expect(done).not.toBeNull();
    expect(done?.textContent).toContain(`Kata done: ${kata.challenges.length}/${kata.challenges.length}, 1 assisted`);
    const again = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Again (new variants)');
    expect(again).toBeDefined();
    click(again);
    const next = buildKata('I06', 1)!;
    expect(container.querySelector(`[data-task="${next.challenges[0]!.taskId}"]`)).not.toBeNull();
  });

  it('hints come in three levels and mark the challenge assisted', () => {
    mount('I06');
    const hint = container.querySelector<HTMLButtonElement>('button[aria-label^="Hint"]')!;
    click(hint);
    click(hint);
    click(hint);
    expect(container.querySelectorAll('ol[aria-label="Hint"] li').length).toBe(3);
    expect(hint.disabled).toBe(true);
    const c = buildKata('I06', 0)!.challenges[0]!;
    click(container.querySelector(`[data-choice="${taskAnswer(c.taskId)[0]}"]`));
    enter();
    expect(container.querySelector('[data-state="assisted"]')).not.toBeNull();
  });

  it('opens the share access list in the permissions task (I09)', () => {
    mount('I09');
    const c = buildKata('I09', 0)!.challenges[0]!;
    click(container.querySelector(`[data-choice="${taskAnswer(c.taskId)[0]}"]`));
    enter();
    expect(container.querySelector('[data-share-acl="true"]')?.textContent).toContain('DL-Reports-Modify');
  });

  it('embeds the WEB-01 terminal for I08', () => {
    mount('I08');
    expect(container.querySelector('[data-hero="terminal"]')).not.toBeNull();
    expect(container.textContent).toContain('nginx');
  });

  it('shows the module picker and the free exploration link', () => {
    mount('I01');
    expect(container.querySelector('a[href="#/infra"]')?.textContent).toBe('Free exploration');
    expect(container.querySelector('select')?.value).toBe('I01');
  });
});
