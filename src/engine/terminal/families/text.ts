/**
 * Family: text — owner: text-family engineer.
 * Skills: read.*, text.*, search.*, data.*, objects.*, streams.* (reading files, filtering and transforming
 * text, searching, structured data, PowerShell objects, standard streams).
 *
 * Commands per dialect (see the modules for the flags covered):
 * - bash / zsh (`text/posix.ts`): head, tail (-f/-F follow model), less, more, wc, sort, uniq, cut, tr,
 *   tee, xargs, column, diff, grep (`text/grep.ts`, replaces the core grep), sed (`text/sed.ts`),
 *   awk (`text/awk.ts`), jq (`text/jq.ts`).
 * - PowerShell (`text/pwsh.ts`): Get-Content (replaces the core one: -Tail, -TotalCount, -Raw, -Wait),
 *   Select-String (replaces the core one: pipeline input, -NotMatch, -AllMatches…), Measure-Object,
 *   Sort-Object, Group-Object, Select-Object, Where-Object, ForEach-Object, Get-Member, Format-Table,
 *   Format-List, Format-Custom, ConvertFrom-Json, ConvertTo-Json, ConvertFrom-Csv, Import-Csv, Export-Csv,
 *   Compare-Object, Get-Unique, Out-File, Set-Content, Add-Content, Tee-Object, Out-Host, more, fc.exe; all
 *   accept the common parameters (-ErrorAction SilentlyContinue/Ignore hides their errors).
 * - cmd (`text/cmd.ts`): more, sort, find, findstr (replaces the core one), fc, and the `powershell` /
 *   `pwsh` -Command bridge over the families' cmdlets.
 * Goal checks and question truths used by `scenarios/text.ts` are registered below.
 */
import { homeRelative } from '../fixture-rules.ts';
import type { TerminalEvent, TerminalState } from '../types.ts';
import { lookup, splitLines } from '../vfs.ts';
import { textCmd } from './text/cmd.ts';
import { textPosix } from './text/posix.ts';
import { textPwsh } from './text/pwsh.ts';
import type { CommandFamily } from './types.ts';

type CommandEvent = Extract<TerminalEvent, { type: 'command' }>;

interface LineRecord {
  /** stdout printed by one submitted line. */
  readonly out: string;
  /** stderr printed by that line. */
  readonly err: string;
  /** The line waited for keys (a pager or a confirmation). */
  readonly asked: boolean;
  /** Commands that ran (canonical names, lower-case). */
  readonly commands: readonly string[];
}

/** Split the trace into submitted lines (each ends with an `exit` event). */
function lineRecords(events: readonly TerminalEvent[]): LineRecord[] {
  const out: LineRecord[] = [];
  let cur = { out: '', err: '', asked: false, commands: [] as string[] };
  const flush = () => {
    if (cur.out !== '' || cur.err !== '' || cur.asked || cur.commands.length > 0) out.push(cur);
    cur = { out: '', err: '', asked: false, commands: [] };
  };
  for (const e of events) {
    if (e.type === 'output') {
      if (e.stream === 'stdout') cur.out += e.text;
      else cur.err += e.text;
    } else if (e.type === 'question') cur.asked = true;
    else if (e.type === 'command') cur.commands.push((e as CommandEvent).name.toLowerCase());
    else if (e.type === 'exit') flush();
  }
  flush();
  return out;
}

/** Printed lines without blank lines and trailing spaces (CR removed). */
function printedLines(text: string, trimStart = false): string[] {
  return text
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => (trimStart ? l.trim() : l.trimEnd()))
    .filter((l) => l !== '');
}

function asList(v: unknown): string[] {
  return Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : [];
}

function fileText(state: TerminalState, path: string): string | undefined {
  const found = lookup(state.vfs, homeRelative(state.profile, path));
  return found && found.node.kind === 'file' ? found.node.content : undefined;
}

/** Expected lines computed from a file of the final state (see `printedLines` check). */
function expectedLines(state: TerminalState, p: Readonly<Record<string, unknown>>): string[] | undefined {
  const text = fileText(state, String(p['path'] ?? ''));
  if (text === undefined) return undefined;
  let lines = splitLines(text).map((l) => l.replace(/\r$/, ''));
  if (typeof p['skip'] === 'number') lines = lines.slice(p['skip']);
  if (typeof p['grep'] === 'string') {
    const re = new RegExp(p['grep'], p['ignoreCase'] === true ? 'i' : '');
    const keep = p['invert'] === true;
    lines = lines.filter((l) => re.test(l) !== keep);
  }
  const sep = typeof p['sep'] === 'string' ? p['sep'] : null;
  const split = (l: string) => (sep === null ? l.trim().split(/\s+/) : l.split(sep));
  const sort = p['sort'] as { field?: number; numeric?: boolean; desc?: boolean } | undefined;
  if (sort) {
    const key = (l: string) => (sort.field ? (split(l)[sort.field - 1] ?? '') : l);
    lines = [...lines].sort((a, b) => {
      const ka = key(a);
      const kb = key(b);
      const c = sort.numeric ? Number(ka) - Number(kb) : ka < kb ? -1 : ka > kb ? 1 : 0;
      return sort.desc ? -c : c;
    });
  }
  if (typeof p['head'] === 'number') lines = lines.slice(0, p['head']);
  if (typeof p['tail'] === 'number') lines = lines.slice(-p['tail']);
  if (Array.isArray(p['fields'])) {
    const fields = p['fields'] as number[];
    lines = lines.map((l) => fields.map((f) => split(l)[f - 1] ?? '').join(sep ?? ' '));
  }
  if (Array.isArray(p['chars'])) {
    const [from = 1, to = 1] = p['chars'] as number[];
    lines = lines.map((l) => l.slice(from - 1, to));
  }
  if (Array.isArray(p['replace'])) {
    const [from = '', to = ''] = p['replace'] as string[];
    lines = lines.map((l) => l.split(from).join(to));
  }
  if (p['deleteDigits'] === true) lines = lines.map((l) => l.replace(/[0-9]/g, ''));
  if (p['upper'] === true) lines = lines.map((l) => l.toUpperCase());
  return lines.map((l) => l.trimEnd()).filter((l) => l !== '');
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const textFamily: CommandFamily = {
  id: 'text',
  owner: 'text-family engineer',
  skills: ['read.', 'text.', 'search.', 'data.', 'objects.', 'streams.'],
  posix: (flavor) => textPosix(flavor),
  pwsh: () => textPwsh(),
  cmd: () => textCmd(),
  checks: {
    /**
     * One submitted line printed exactly the lines computed from a file. Params: `path`; optional `skip`,
     * `grep` (regex source) + `invert` / `ignoreCase`, `sort` ({ field, numeric, desc }), `head`, `tail`,
     * `fields` (1-based) + `sep` (default: runs of spaces), `chars` ([from, to]), `replace` ([from, to]),
     * `deleteDigits`, `upper`; `suffix` (each printed line may carry a prefix such as `file:3:`),
     * `numbered` (each printed line ends with `N:line`, N the line number in the file).
     */
    printedLines: ({ state, events }, p) => {
      const want = expectedLines(state, p);
      if (!want || want.length === 0) return false;
      const numbered = p['numbered'] === true;
      const suffix = p['suffix'] === true || numbered;
      const all = fileText(state, String(p['path'] ?? '')) ?? '';
      const fileLines = splitLines(all);
      return lineRecords(events).some((r) => {
        const got = printedLines(r.out);
        if (got.length !== want.length) return false;
        return got.every((g, i) => {
          const w = want[i] ?? '';
          if (numbered) {
            const n = fileLines.indexOf(w) + 1;
            return g.endsWith(`${n}:${w}`);
          }
          return suffix ? g.endsWith(w) : g === w;
        });
      });
    },
    /** One submitted line printed exactly these lines (blank lines ignored). Params: `lines`; `trim` ignores leading spaces. */
    printedExactly: ({ events }, p) => {
      const trim = p['trim'] === true;
      const want = asList(p['lines']).map((l) => (trim ? l.trim() : l));
      return lineRecords(events).some((r) => {
        const got = printedLines(r.out, trim);
        return got.length === want.length && got.every((g, i) => g === want[i]);
      });
    },
    /** One submitted line printed text containing every one of `lines` and none of `without`. */
    printedAll: ({ events }, p) => {
      const want = asList(p['lines']);
      const without = asList(p['without']);
      return lineRecords(events).some((r) => want.every((w) => r.out.includes(w)) && without.every((w) => !r.out.includes(w)));
    },
    /** A short output (at most `maxLines`, default 8, non-blank lines) contains the number `value` as a word. */
    printedNumber: ({ events }, p) => {
      const value = String(p['value'] ?? '');
      const max = typeof p['maxLines'] === 'number' ? p['maxLines'] : 8;
      const re = new RegExp(`(^|[^\\w.])${escapeRe(value)}(?![\\w]|\\.\\d)`);
      return lineRecords(events).some((r) => {
        const lines = printedLines(r.out);
        return lines.length > 0 && lines.length <= max && lines.some((l) => re.test(l));
      });
    },
    /** A line printed the whole file at once, without a pager (cat, type, Get-Content). Param: `path`. */
    printedWholeFile: ({ state, events }, p) => {
      const text = fileText(state, String(p['path'] ?? ''));
      if (text === undefined) return false;
      const want = printedLines(text);
      return lineRecords(events).some((r) => !r.asked && want.every((w) => r.out.includes(w)));
    },
    /** A pager (less, more) waited for a key at least `min` times (default 1). */
    pagedWithKeys: ({ events }, p) => {
      const min = typeof p['min'] === 'number' ? p['min'] : 1;
      return lineRecords(events).some((r) => r.commands.some((c) => c === 'less' || c === 'more') && r.asked) && events.filter((e) => e.type === 'question').length >= min;
    },
    /** A pager showed `text` (for example the last line of the file) while waiting for keys. */
    pagedTo: ({ events }, p) => {
      const text = String(p['text'] ?? '');
      return lineRecords(events).some((r) => r.asked && r.commands.some((c) => c === 'less' || c === 'more') && r.out.includes(text));
    },
    /** A pager ran and searched for `pattern` (its `/word` command). */
    pagerSearched: ({ events }, p) => {
      const pattern = String(p['pattern'] ?? '').toLowerCase();
      const paged = events.some((e) => e.type === 'command' && ['less', 'more'].includes((e as CommandEvent).name.toLowerCase()));
      return paged && events.some((e) => e.type === 'search' && e.pattern.toLowerCase().includes(pattern));
    },
    /** The file at `path` does not contain `text` (or does not exist). */
    fileLacks: ({ state }, p) => !(fileText(state, String(p['path'] ?? '')) ?? '').includes(String(p['text'] ?? '')),
    /** Two commands were chained with `op` (`&&`, `||`, `;`). */
    chainedWith: ({ events }, p) => events.some((e) => e.type === 'chain' && e.op === p['op']),
    /** Nothing was printed on standard error. */
    stderrClean: ({ events }) => !events.some((e) => e.type === 'output' && e.stream === 'stderr' && e.text.trim() !== ''),
  },
  truths: {},
};
