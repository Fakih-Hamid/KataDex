// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createStorage } from '@/engine/review/storage';
import { CONCLUSION_LABELS } from '@/engine/infra';
import { AppStateProvider } from '../state/AppState';
import { InfraPane } from './InfraPane';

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
  act(() => root.unmount());
  container.remove();
});

function mount(route: { kind: 'infra'; view?: 'rack' | 'network' | 'virtualization' | 'services' | 'evidence' | 'mission'; id?: string } = { kind: 'infra' }) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <AppStateProvider storage={createStorage(null)}>
        <InfraPane route={route} active scene={null} />
      </AppStateProvider>,
    );
  });
}

function click(el: Element | null | undefined): void {
  if (!el) throw new Error('element not found');
  act(() => {
    if (el instanceof HTMLInputElement) el.click();
    else el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

function buttonByText(text: string): HTMLElement | undefined {
  return [...container.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent?.trim() === text);
}

function inputByLabelText(text: string): HTMLInputElement | undefined {
  const label = [...container.querySelectorAll<HTMLLabelElement>('label')].find((l) => l.textContent?.includes(text));
  return label?.querySelector('input') ?? undefined;
}

describe('InfraPane', () => {
  it('lists HV-02 at U05–U06 in the drawing and in the list fallback', () => {
    mount();
    const hv02 = container.querySelector('[data-device="HV-02"]');
    expect(hv02?.getAttribute('aria-label')).toContain('U05–U06');
    click(buttonByText('Show as list'));
    const table = container.querySelector('table');
    expect(table?.textContent).toContain('HV-02');
    expect(table?.textContent).toContain('U05–U06');
    expect(table?.textContent).toContain('Reserved');
  });

  it('filtering guest OS to Windows Server shows a count of 3 distinct guests', () => {
    mount();
    const box = inputByLabelText('Windows Server 2022');
    expect(box).toBeDefined();
    expect(box?.closest('label')?.textContent).toContain('3');
    click(box);
    const status = [...container.querySelectorAll('[role="status"]')].find((s) => s.textContent?.includes('matching guest'));
    expect(status?.textContent).toContain('3');
    // Clearing restores the inventory.
    click(buttonByText('Clear all'));
    expect(container.textContent).toContain('No filter');
  });

  it('selecting WEB-01 highlights HV-01 as related', () => {
    mount();
    click(container.querySelector('[data-guest="WEB-01"]'));
    const hv01 = container.querySelector('[data-device="HV-01"]');
    expect(hv01?.getAttribute('data-highlighted')).toBe('true');
    expect(hv01?.getAttribute('data-emphasis')).toBe('related');
    expect(container.querySelector('[data-device="HV-02"]')?.getAttribute('data-highlighted')).toBe('false');
    // Inspector follows the selection and offers the console that exists for WEB-01.
    expect(buttonByText('Open the console')).toBeDefined();
  });

  it('grades the worked mission expected answer as a success', () => {
    mount();
    click(buttonByText('Audit mission'));
    for (const id of ['E02', 'E04', 'E05']) {
      const box = [...container.querySelectorAll<HTMLLabelElement>('label')].find((l) => l.querySelector('code')?.textContent === id)?.querySelector('input');
      click(box);
    }
    click(inputByLabelText(CONCLUSION_LABELS['cannot-confirm']));
    click(buttonByText('Submit'));
    expect(container.textContent).toContain('Within the evidence');
    expect(container.textContent).toContain('Conclusion within the evidence');
    expect(container.textContent).toContain('Model answer');
  });

  it('opens an object from a cross-link route and offers Back', () => {
    mount({ kind: 'infra', view: 'rack', id: 'FILE-01' });
    expect(container.querySelector('[data-guest="FILE-01"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('[data-device="HV-02"]')?.getAttribute('data-highlighted')).toBe('true');
    expect(buttonByText('← Back')).toBeDefined();
  });
});
