/**
 * Pager model shared by less (bash, zsh), util-linux more (bash), macOS more (less in more mode) and
 * more.com (cmd, and the `more` function of PowerShell on Windows).
 *
 * A pager is interactive: after each screen it waits for a key at its prompt. The simulator models a
 * key press as the next submitted line, through `run.ask`: the line is replayed with the keys typed so
 * far, so the pager is deterministic. A real pager redraws the screen; here each new screen is printed
 * below the previous one (a note says so once). Keys: q quit, Enter one line, Space (or f) one page,
 * b back, g / G top / end, /word search forward, n next match. more.com has no search.
 */
import type { Run } from '../../exec.ts';
import { joinLines, translateRegex } from './shared.ts';

export type PagerKind = 'less' | 'util-more' | 'bsd-more' | 'more-com';

export interface PagerOptions {
  readonly kind: PagerKind;
  /** File name shown in the first prompt (less) or null for standard input. */
  readonly name: string | null;
  readonly path?: string;
  readonly lines: readonly string[];
  readonly lineNumbers?: boolean;
  /** less -F: quit at once when the text fits on one screen. */
  readonly quitIfOneScreen?: boolean;
  /** First line to show, 0-based (more +n, less +N). */
  readonly start?: number;
  /** less +/pattern: search before the first screen. */
  readonly initialSearch?: string;
}

const PAGE = 23;

function render(opts: PagerOptions, from: number, to: number): string {
  const slice = opts.lines.slice(from, to);
  return joinLines(opts.lineNumbers ? slice.map((l, i) => `${String(from + i + 1).padStart(7)} ${l}`) : slice);
}

function percent(opts: PagerOptions, shownTo: number): number {
  if (opts.lines.length === 0) return 100;
  return Math.min(100, Math.floor((shownTo / opts.lines.length) * 100));
}

function findFrom(opts: PagerOptions, pattern: string, from: number): number | 'bad' | -1 {
  const t = translateRegex(pattern, 'ere', { ignoreCase: false });
  if (!t.ok) return 'bad';
  for (let i = from; i < opts.lines.length; i += 1) if (t.regex.test(opts.lines[i] ?? '')) return i;
  return -1;
}

function searchEvent(run: Run, opts: PagerOptions, pattern: string): void {
  const t = translateRegex(pattern, 'ere');
  if (!t.ok) return;
  const matched: number[] = [];
  let occurrences = 0;
  opts.lines.forEach((l, i) => {
    if (t.regex.test(l)) {
      matched.push(i + 1);
      occurrences += 1;
    }
  });
  run.emit({ type: 'search', pattern, ignoreCase: false, invert: false, countOnly: false, files: [{ path: opts.path ?? '(standard input)', matchedLines: matched, occurrences, totalLines: opts.lines.length }] });
}

/** Run the pager. Prints screens and asks for keys until the learner quits (or the text ends for more). */
export function runPager(run: Run, opts: PagerOptions): void {
  const total = opts.lines.length;
  if (!run.stdoutIsTerminal) {
    // Not a terminal: pagers copy their input, like cat.
    run.out(joinLines(opts.lines.slice(opts.start ?? 0)));
    return;
  }
  const lessLike = opts.kind === 'less' || opts.kind === 'bsd-more';
  const exitsAtEnd = opts.kind !== 'less';
  let top = Math.min(opts.start ?? 0, Math.max(0, total - 1));
  let lastPattern: string | null = null;
  if (opts.initialSearch !== undefined && lessLike) {
    lastPattern = opts.initialSearch;
    const hit = findFrom(opts, opts.initialSearch, 0);
    if (typeof hit === 'number' && hit >= 0) top = hit;
    searchEvent(run, opts, opts.initialSearch);
  }
  let bottom = Math.min(total, top + PAGE);
  run.out(render(opts, top, bottom));
  if (total <= PAGE && (opts.quitIfOneScreen || exitsAtEnd) && top === 0) return;
  if (exitsAtEnd && bottom >= total) return;
  run.note('A real pager redraws the screen in place; here each new screen is printed below the previous one.');
  let first = true;
  let message: string | null = null;
  for (let guard = 0; guard < 200; guard += 1) {
    let prompt: string;
    if (message !== null) prompt = message;
    else if (opts.kind === 'more-com') prompt = opts.name === null ? '-- More --' : `-- More (${percent(opts, bottom)}%) --`;
    else if (opts.kind === 'util-more') prompt = opts.name === null ? '--More--' : `--More--(${percent(opts, bottom)}%)`;
    else if (bottom >= total) prompt = '(END)';
    else if (first && opts.name !== null) prompt = opts.name;
    else prompt = ':';
    first = false;
    message = null;
    const rawKey = run.ask(prompt);
    const key = rawKey === " " ? " " : rawKey.trim();
    if (key === 'q' || key === 'Q' || key === ':q' || key === ':Q' || key === 'ZZ') return;
    if (key.startsWith('/') && opts.kind !== 'more-com') {
      const pattern = key.slice(1) !== '' ? key.slice(1) : lastPattern;
      if (pattern === null) continue;
      lastPattern = pattern;
      searchEvent(run, opts, pattern);
      const hit = findFrom(opts, pattern, top + 1);
      if (hit === 'bad' || hit === -1) {
        message = hit === 'bad' ? 'Invalid pattern  (press RETURN)' : 'Pattern not found  (press RETURN)';
        continue;
      }
      top = lessLike ? hit : Math.max(0, hit - 2);
      bottom = Math.min(total, top + PAGE);
      run.out(opts.kind === 'util-more' ? `...skipping\n${render(opts, top, bottom)}` : render(opts, top, bottom));
    } else if (key === 'n' && lastPattern !== null && opts.kind !== 'more-com') {
      const hit = findFrom(opts, lastPattern, top + 1);
      if (typeof hit !== 'number' || hit === -1) {
        message = 'Pattern not found  (press RETURN)';
        continue;
      }
      top = hit;
      bottom = Math.min(total, top + PAGE);
      run.out(render(opts, top, bottom));
    } else if (key === '' || key === 'j' || key === 'e') {
      if (bottom >= total) {
        if (exitsAtEnd) return;
        continue;
      }
      run.out(render(opts, bottom, bottom + 1));
      bottom += 1;
      top = Math.max(0, bottom - PAGE);
    } else if (key === ' ' || key === 'f' || key === 'space' || key === 'z') {
      if (bottom >= total) {
        if (exitsAtEnd) return;
        continue;
      }
      const next = Math.min(total, bottom + PAGE);
      run.out(render(opts, bottom, next));
      top = bottom;
      bottom = next;
    } else if ((key === 'b' || key === 'g') && opts.kind !== 'more-com') {
      top = key === 'g' ? 0 : Math.max(0, top - PAGE);
      bottom = Math.min(total, top + PAGE);
      run.out(render(opts, top, bottom));
    } else if (key === 'G' && lessLike) {
      top = Math.max(0, total - PAGE);
      bottom = total;
      run.out(render(opts, top, bottom));
    } else if (key === '=' ) {
      message = opts.kind === 'more-com' ? `Line: ${bottom}` : `${opts.name ?? 'Standard input'} lines ${top + 1}-${bottom}/${total} byte ? ${percent(opts, bottom)}%  (press RETURN)`;
      continue;
    } else if (opts.kind === 'more-com' && key.startsWith('/')) {
      // more.com has no search: the keys are ignored.
      continue;
    }
    if (exitsAtEnd && bottom >= total) return;
  }
}
