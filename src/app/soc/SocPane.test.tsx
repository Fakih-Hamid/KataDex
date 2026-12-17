// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppStateProvider } from '@/app/state/AppState';
import { createStorage } from '@/engine/review/storage';
import { SocPane } from './SocPane';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function render() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <AppStateProvider storage={createStorage(null)}>
        <SocPane route={{ kind: 'soc', caseId: 'soc-01' }} active scene={null} />
      </AppStateProvider>,
    );
  });
}

function buttons(): HTMLButtonElement[] {
  return Array.from(container.querySelectorAll('button'));
}
function buttonWithText(text: string, within: ParentNode = container): HTMLButtonElement {
  const b = Array.from(within.querySelectorAll('button')).find((x) => (x.textContent ?? '').trim().includes(text));
  if (!b) throw new Error(`No button with text "${text}"`);
  return b;
}
function click(el: Element) {
  act(() => {
    (el as HTMLElement).click();
  });
}
function selectByLabel(label: string): HTMLSelectElement {
  const lab = Array.from(container.querySelectorAll('label')).find((l) => (l.textContent ?? '').trim().startsWith(label));
  const sel = lab?.querySelector('select');
  if (!sel) throw new Error(`No select labelled "${label}"`);
  return sel;
}
function setSelect(sel: HTMLSelectElement, value: string) {
  act(() => {
    sel.value = value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
function row(id: string): HTMLTableRowElement {
  const tr = container.querySelector<HTMLTableRowElement>(`tr[data-row-id="${id}"]`);
  if (!tr) throw new Error(`No row ${id}`);
  return tr;
}

beforeEach(() => {
  window.location.hash = '';
  render();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('SocPane', () => {
  it('shows the decision question at the top', () => {
    const q = container.querySelector('[data-testid="soc-question"]');
    expect(q?.textContent).toContain('Three alerts on FILE-01. How many changes actually happened');
    expect(container.querySelector('[data-testid="soc-scope"]')?.textContent).toContain('2025-06-15T10:00:00Z');
  });

  it('selecting alert A1 highlights R1 in the table', () => {
    const queue = container.querySelector('ul[aria-label="Alert queue"]');
    expect(queue).not.toBeNull();
    const a1 = buttonWithText('A1', queue!);
    click(a1);
    expect(a1.getAttribute('aria-pressed')).toBe('true');
    expect(row('R1').getAttribute('data-highlight')).toBe('alert');
    expect(row('R2').getAttribute('data-highlight')).toBeNull();
    expect(row('R3').getAttribute('data-highlight')).toBeNull();

    // Selecting a row shows event → copies → alerts and marks the sibling copy.
    click(buttonWithText('R1', row('R1')));
    expect(row('R1').getAttribute('aria-selected')).toBe('true');
    expect(row('R2').getAttribute('data-highlight')).toBe('sibling');
    const related = container.querySelector('[data-testid="soc-related"]');
    expect(related?.textContent).toContain('files:E41');
    expect(related?.textContent).toContain('A2');
  });

  it('applying the Archive folder filter leaves one row', () => {
    click(buttonWithText('More filters'));
    const folderGroup = Array.from(container.querySelectorAll('fieldset')).find((f) => f.querySelector('legend')?.textContent === 'folder');
    expect(folderGroup).toBeDefined();
    const archive = Array.from(folderGroup!.querySelectorAll('label')).find((l) => (l.textContent ?? '').includes('Archive'))?.querySelector('input');
    expect(archive).toBeDefined();
    click(archive!);
    expect(container.querySelectorAll('tbody tr[data-row-id]')).toHaveLength(1);
    expect(container.querySelector('[data-testid="soc-summary"]')?.textContent).toMatch(/^1 rows remain · 2 excluded · clock: event/);
    expect(container.querySelector('[data-testid="soc-scope"]')?.textContent).toContain('folder = Archive');

    // The chip removes the filter again.
    click(container.querySelector('button[aria-label="Remove filter: folder = Archive"]')!);
    expect(container.querySelectorAll('tbody tr[data-row-id]')).toHaveLength(3);
  });

  it('grades the expected Decide answer as a success', () => {
    click(buttonWithText('Pin as evidence', row('R3')));
    click(buttons().find((b) => b.getAttribute('role') === 'tab' && b.textContent === 'Decide')!);

    const verify = container.querySelector<HTMLInputElement>('input[type="radio"][value="verify-with-owner"]');
    click(verify!);
    setSelect(selectByLabel('Folder'), 'Archive');
    setSelect(selectByLabel('Supporting record'), 'R3');
    setSelect(selectByLabel('Limitation'), 'no-approval-for-folder');
    click(buttonWithText('Submit'));

    const grade = container.querySelector('[data-testid="soc-grade"]');
    expect(grade?.textContent).toContain('Decide · Success');
    expect(grade?.textContent).toContain('Correct.');
    expect(container.querySelector('[data-testid="soc-success"]')).not.toBeNull();
    expect(container.querySelector('[role="status"].visually-hidden')?.textContent).toContain('Graded: Decide');
    // The model note appears only after submission.
    expect(container.textContent).toContain('Three alerts correspond to two changes on FILE-01');
  });

  it('keeps the model answer hidden until submission or request', () => {
    expect(container.textContent).not.toContain('Three alerts correspond to two changes');
    click(buttonWithText('Show model answer'));
    expect(container.textContent).toContain('Three alerts correspond to two changes');
  });
});
