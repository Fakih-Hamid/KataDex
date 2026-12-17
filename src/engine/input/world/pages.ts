/**
 * Fixed pages of the simulated browser. Every URL lives under https://lab.example/ (privacy fixture).
 * A page is plain data: title, a few lines, links. `/status` changes with the number of loads so a
 * reload is observable.
 */

export interface Page {
  readonly url: string;
  readonly title: string;
  readonly lines: readonly string[];
  readonly links: readonly { readonly label: string; readonly url: string }[];
}

export const NEW_TAB_URL = 'about:newtab';
const BASE = 'https://lab.example';

const PAGES: Readonly<Record<string, Omit<Page, 'url'>>> = {
  '/': { title: 'Lab home', lines: ['Welcome to the lab intranet.'], links: [{ label: 'Docs', url: `${BASE}/docs` }, { label: 'Reports', url: `${BASE}/reports` }, { label: 'Status', url: `${BASE}/status` }] },
  '/docs': { title: 'Docs', lines: ['Guides for the lab tools.'], links: [{ label: 'Keyboard guide', url: `${BASE}/docs/keyboard` }, { label: 'Trackpad guide', url: `${BASE}/docs/trackpad` }, { label: 'Backup guide', url: `${BASE}/docs/backup` }] },
  '/docs/keyboard': { title: 'Keyboard guide', lines: ['Shortcuts save time.', 'Learn the chords of your platform.'], links: [{ label: 'Back to docs', url: `${BASE}/docs` }] },
  '/docs/trackpad': { title: 'Trackpad guide', lines: ['Two fingers scroll.', 'Pinch to zoom.'], links: [{ label: 'Back to docs', url: `${BASE}/docs` }] },
  '/docs/backup': { title: 'Backup guide', lines: ['Back up the Reports folder every Friday.'], links: [{ label: 'Back to docs', url: `${BASE}/docs` }] },
  '/reports': { title: 'Reports', lines: ['Quarterly report: ready for review.'], links: [{ label: 'Q1 report', url: `${BASE}/reports/q1` }, { label: 'Q2 report', url: `${BASE}/reports/q2` }, { label: 'Archive', url: `${BASE}/reports/archive` }] },
  '/reports/q1': { title: 'Q1 report', lines: ['Q1: 12 tickets closed.'], links: [{ label: 'Reports', url: `${BASE}/reports` }] },
  '/reports/q2': { title: 'Q2 report', lines: ['Q2: 18 tickets closed.'], links: [{ label: 'Reports', url: `${BASE}/reports` }] },
  '/reports/archive': { title: 'Report archive', lines: ['Older reports.'], links: [{ label: 'Reports', url: `${BASE}/reports` }] },
  '/status': { title: 'Build status', lines: [], links: [{ label: 'Home', url: `${BASE}/` }] },
  '/news': { title: 'Lab news', lines: ['The coffee machine is fixed.'], links: [{ label: 'Home', url: `${BASE}/` }] },
  '/mail': { title: 'Webmail', lines: ['Inbox (3)'], links: [{ label: 'Home', url: `${BASE}/` }] },
  '/calendar': { title: 'Calendar', lines: ['Team meeting 10:00.'], links: [{ label: 'Home', url: `${BASE}/` }] },
  '/wiki': { title: 'Wiki', lines: ['Lab wiki.'], links: [{ label: 'Docs', url: `${BASE}/docs` }, { label: 'News', url: `${BASE}/news` }] },
  '/search': { title: 'Search', lines: ['Search results.'], links: [{ label: 'Home', url: `${BASE}/` }] },
};

export function pathOf(url: string): string {
  if (!url.startsWith(BASE)) return url;
  const p = url.slice(BASE.length).split('?')[0] ?? '/';
  return p === '' ? '/' : p;
}

export function pageFor(url: string, loads = 1): Page {
  if (url === NEW_TAB_URL) return { url, title: 'New Tab', lines: [], links: [] };
  const p = PAGES[pathOf(url)];
  if (p === undefined) return { url, title: 'Not found', lines: ['This page does not exist on lab.example.'], links: [{ label: 'Home', url: `${BASE}/` }] };
  if (pathOf(url) === '/status') return { url, ...p, lines: [loads > 1 ? `Build #${41 + loads}: passed` : 'Build #42: running…'] };
  return { url, ...p };
}

/** Normalise what was typed in the address bar into a URL of the simulated web. */
export function normaliseAddress(typed: string): string {
  const s = typed.trim();
  if (s === '') return NEW_TAB_URL;
  // The simulated web only has lab.example: anything else becomes a search on it.
  if (s.startsWith(`${BASE}/`) || s === BASE) return s;
  if (s.startsWith('http://lab.example')) return s.replace(/^http:/, 'https:');
  if (s.startsWith('lab.example')) return `https://${s}`;
  return `${BASE}/search?q=${encodeURIComponent(s)}`;
}

export const LAB = BASE;
