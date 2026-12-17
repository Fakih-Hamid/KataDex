/**
 * Text family, bash (GNU coreutils 9.x, util-linux) and zsh (macOS 14 BSD userland): head, tail (with
 * the -f / -F follow model), less, more, wc, sort, uniq, cut, tr, tee, xargs, column, diff, plus grep
 * (grep.ts), sed (sed.ts), awk (awk.ts) and jq (jq.ts).
 */
import type { Run } from '../../exec.ts';
import { parsePosix, reportPosixBadOption } from '../args.ts';
import type { CommandDef } from '../../profiles/profile.ts';
import { dashFreeArgs } from '../../profiles/profile.ts';
import type { WordToken } from '../../types.ts';
import { lookup, parentPath } from '../../vfs.ts';
import { lineDiff } from '../../world/git.ts';
import { awkCommand } from './awk.ts';
import { grepCommand } from './grep.ts';
import { jqCommand } from './jq.ts';
import { runPager } from './pager.ts';
import { sedCommand } from './sed.ts';
import { joinLines, keyboardNotice, leadingNumber, linesOf, mayWrite, quoteGnu, readSources, reportReadError, tickLog, writeText, type PosixFlavor, type Source } from './shared.ts';

const meta = (name: string, omitted: string[]): CommandDef['meta'] => ({ name, kind: 'external', verification: 'partial-simulation', omitted });

/** `-5` (obsolete count form) → `-n 5`. */
function obsoleteCount(args: readonly WordToken[]): WordToken[] {
  return args.map((a) => (!a.quoted && /^-\d+$/.test(a.value) ? { ...a, value: `-n${a.value.slice(1)}` } : a));
}

function headers(sources: readonly Source[], quiet: boolean, verbose: boolean): boolean {
  return verbose || (!quiet && sources.length > 1);
}

function headerName(s: Source): string {
  return s.name === '-' ? 'standard input' : s.name;
}

// ───────────────────────────── head ─────────────────────────────

function headCommand(flavor: PosixFlavor): CommandDef {
  const gnu = flavor.userland === 'gnu';
  const usage = 'usage: head [-n lines | -c bytes] [file ...]';
  return {
    meta: meta('head', ['-z', 'byte counts with suffixes (-c 1K)']),
    pathArgs: dashFreeArgs,
    run(rawArgs, run) {
      const parsed = parsePosix(obsoleteCount(rawArgs), { flags: 'qv', withValue: 'nc', long: { lines: 'n', bytes: 'c', quiet: 'q', silent: 'q', verbose: 'v' } });
      if (!parsed.ok) return reportPosixBadOption(flavor, 'head', parsed, usage, run);
      const { values, flags, operands } = parsed.args;
      const raw = values['n'] ?? values['c'] ?? '10';
      const byBytes = values['c'] !== undefined;
      const negative = gnu && raw.startsWith('-');
      const count = Number(raw.replace(/^[-+]/, ''));
      if (!/^[-+]?\d+$/.test(raw) || (!gnu && raw.startsWith('-'))) {
        run.err(gnu ? `head: invalid number of ${byBytes ? 'bytes' : 'lines'}: '${raw}'\n` : `head: illegal ${byBytes ? 'byte' : 'line'} count -- ${raw}\n`);
        run.error('usage', `head: invalid count ${raw}`);
        run.status = 1;
        return;
      }
      const read = readSources(run, flavor, 'head', operands);
      if (!read) return;
      const show = headers(read.sources, flags.has('q'), flags.has('v'));
      read.sources.forEach((s, i) => {
        if (show) run.out(`${i > 0 ? '\n' : ''}==> ${headerName(s)} <==\n`);
        if (byBytes) {
          run.out(negative ? s.text.slice(0, Math.max(0, s.text.length - count)) : s.text.slice(0, count));
          return;
        }
        const lines = linesOf(s.text);
        run.out(joinLines(negative ? lines.slice(0, Math.max(0, lines.length - count)) : lines.slice(0, count)));
      });
      if (read.failed) run.status = 1;
    },
  };
}

// ───────────────────────────── tail ─────────────────────────────

function tailCommand(flavor: PosixFlavor): CommandDef {
  const gnu = flavor.userland === 'gnu';
  const usage = 'usage: tail [-F | -f | -r] [-q] [-b # | -c # | -n #] [file ...]';
  return {
    meta: meta('tail', ['-r (BSD reverse)', '--pid, -s', 'following standard input', 'byte counts with suffixes']),
    pathArgs: dashFreeArgs,
    run(rawArgs, run) {
      const parsed = parsePosix(obsoleteCount(rawArgs), { flags: 'fFqv', withValue: 'nc', long: { lines: 'n', bytes: 'c', follow: 'f', retry: 'R', quiet: 'q', silent: 'q', verbose: 'v' } });
      if (!parsed.ok) return reportPosixBadOption(flavor, 'tail', parsed, usage, run);
      const { values, flags, operands } = parsed.args;
      const raw = values['n'] ?? values['c'] ?? '10';
      const byBytes = values['c'] !== undefined;
      if (!/^[-+]?\d+$/.test(raw)) {
        run.err(gnu ? `tail: invalid number of ${byBytes ? 'bytes' : 'lines'}: '${raw}'\n` : `tail: illegal offset -- ${raw}\n`);
        run.error('usage', `tail: invalid count ${raw}`);
        run.status = 1;
        return;
      }
      const fromStart = raw.startsWith('+');
      const count = Number(raw.replace(/^[-+]/, ''));
      const followName = flags.has('F') || (flags.has('f') && flags.has('R'));
      const follow = flags.has('f') || flags.has('F');
      const read = readSources(run, flavor, 'tail', operands);
      if (!read) return;
      const show = headers(read.sources, flags.has('q'), flags.has('v'));
      const pick = (s: Source): string => {
        if (byBytes) return fromStart ? s.text.slice(Math.max(0, count - 1)) : s.text.slice(Math.max(0, s.text.length - count));
        const lines = linesOf(s.text);
        return joinLines(fromStart ? lines.slice(Math.max(0, count - 1)) : count === 0 ? [] : lines.slice(-count));
      };
      read.sources.forEach((s, i) => {
        if (show) run.out(`${i > 0 ? '\n' : ''}==> ${headerName(s)} <==\n`);
        run.out(pick(s));
      });
      if (read.failed) run.status = 1;
      const files = read.sources.filter((s) => s.path !== undefined);
      if (!follow || files.length === 0) return;
      // One deterministic tick of the world: the followed logs grow (or rotate).
      for (const s of files) {
        const tick = tickLog(run, s.path!);
        if (!tick) continue;
        if (tick.rotated && !followName) continue; // -f keeps the old (renamed) file open: nothing new arrives there
        if (show) run.out(`\n==> ${s.name} <==\n`);
        if (tick.rotated && gnu) run.err(`tail: ${quoteGnu(s.name).startsWith("'") ? quoteGnu(s.name) : `'${s.name}'`} has been replaced;  following new file\n`);
        run.out(tick.appended);
      }
      run.keepRunning({ name: 'tail', command: ['tail', ...rawArgs.map((a) => a.raw)].join(' ') });
    },
  };
}

// ───────────────────────────── less / more ─────────────────────────────

function pagerCommand(flavor: PosixFlavor, name: 'less' | 'more'): CommandDef {
  const kind = name === 'less' ? 'less' : flavor.userland === 'gnu' ? 'util-more' : 'bsd-more';
  return {
    meta: meta(name, ['screen redraw (each screen is printed below the previous one)', 'most interactive commands: only q, Enter, Space, b, g, G, /pattern, n and = are modelled', 'several files (:n, :p)']),
    pathArgs: dashFreeArgs,
    run(args, run) {
      let lineNumbers = false;
      let quitIfOne = false;
      let start: number | undefined;
      let initialSearch: string | undefined;
      const operands: WordToken[] = [];
      for (const a of args) {
        const v = a.value;
        if (!a.quoted && v.startsWith('+')) {
          if (v.startsWith('+/')) initialSearch = v.slice(2);
          else if (/^\+\d+$/.test(v)) start = Number(v.slice(1)) - 1;
          else if (v === '+G') start = Number.MAX_SAFE_INTEGER;
          continue;
        }
        if (!a.quoted && v.startsWith('-') && v !== '-') {
          if (v === '--LINE-NUMBERS') {
            lineNumbers = true;
            continue;
          }
          for (const c of v.slice(1)) {
            if (c === 'N') lineNumbers = true;
            else if (c === 'F') quitIfOne = true;
            else if ('XSRrieMm'.includes(c)) continue;
            else {
              run.unsupported(`${name} -${c} is not simulated. Supported: -N -F (and -X -S -R -i, which change nothing here).`);
              return;
            }
          }
          continue;
        }
        operands.push(a);
      }
      if (operands.length > 1) {
        run.unsupported(`${name} with several files (:n and :p switch between them) is not simulated; open one file at a time.`);
        return;
      }
      let text: string;
      let display: string | null = null;
      let path: string | undefined;
      const op = operands[0];
      if (!op) {
        if (run.stdin === null) {
          run.err(name === 'less' ? 'Missing filename ("less --help" for help)\n' : flavor.userland === 'gnu' ? "more: bad usage\nTry 'more --help' for more information.\n" : 'Missing filename ("less --help" for help)\n');
          run.error('usage', `${name}: missing file`);
          run.status = 1;
          return;
        }
        text = run.stdin;
      } else {
        const hit = run.find(op);
        if (!hit || !hit.found || hit.found.node.kind !== 'file') {
          reportReadError(run, flavor, name, op.value, hit?.found ? 'dir' : 'missing');
          run.status = 1;
          return;
        }
        text = hit.found.node.content;
        display = op.value;
        path = hit.found.canonicalPath;
      }
      const lines = linesOf(text);
      runPager(run, {
        kind,
        name: display,
        ...(path !== undefined ? { path } : {}),
        lines,
        lineNumbers,
        quitIfOneScreen: quitIfOne,
        ...(start !== undefined ? { start: Math.min(start, Math.max(0, lines.length - 23)) } : {}),
        ...(initialSearch !== undefined ? { initialSearch } : {}),
      });
    },
  };
}

// ───────────────────────────── wc ─────────────────────────────

function wcCommand(flavor: PosixFlavor): CommandDef {
  const gnu = flavor.userland === 'gnu';
  return {
    meta: meta('wc', ['-L (longest line)', 'multibyte counting with -m beyond UTF-16 code units']),
    pathArgs: dashFreeArgs,
    run(args, run) {
      const parsed = parsePosix(args, { flags: 'lwcm', long: { lines: 'l', words: 'w', bytes: 'c', chars: 'm' } });
      if (!parsed.ok) return reportPosixBadOption(flavor, 'wc', parsed, 'usage: wc [-Lclmw] [file ...]', run);
      const { flags, operands } = parsed.args;
      const read = readSources(run, flavor, 'wc', operands);
      if (!read) return;
      const want = { l: flags.has('l'), w: flags.has('w'), c: flags.has('c'), m: flags.has('m') };
      if (!want.l && !want.w && !want.c && !want.m) {
        want.l = true;
        want.w = true;
        want.c = true;
      }
      const counts = read.sources.map((s) => ({
        name: s.name === '-' ? '' : s.name,
        l: (s.text.match(/\n/g) ?? []).length,
        w: s.text.split(/\s+/).filter((x) => x !== '').length,
        c: new TextEncoder().encode(s.text).length,
        m: [...s.text].length,
      }));
      const total = counts.reduce((t, c) => ({ name: 'total', l: t.l + c.l, w: t.w + c.w, c: t.c + c.c, m: t.m + c.m }), { name: 'total', l: 0, w: 0, c: 0, m: 0 });
      const rows = counts.length > 1 ? [...counts, total] : counts;
      const fields = (r: (typeof counts)[number]) => [want.l ? r.l : null, want.w ? r.w : null, want.m ? r.m : null, want.c ? r.c : null].filter((v): v is number => v !== null);
      const nCounts = fields(total).length;
      let width: number;
      if (!gnu) width = 8;
      else if (nCounts === 1 && rows.length === 1) width = 1;
      else if (read.sources.some((s) => s.path === undefined)) width = 7;
      else width = String(total.c).length;
      const lines = rows.map((r) => {
        const nums = fields(r).map((n) => (gnu ? String(n).padStart(width) : String(n).padStart(width)));
        const body = gnu ? nums.join(' ') : nums.join('');
        return r.name === '' ? body : `${body} ${r.name}`;
      });
      run.out(joinLines(lines));
      if (read.failed) run.status = 1;
    },
  };
}

// ───────────────────────────── sort ─────────────────────────────

interface SortKey {
  start: number;
  end: number | null;
  numeric: boolean;
  reverse: boolean;
  human: boolean;
  fold: boolean;
}

function humanValue(s: string): number {
  const m = /^\s*([+-]?\d+(?:\.\d+)?)\s*([KMGTPE])?/i.exec(s);
  if (!m) return 0;
  const units = 'KMGTPE';
  const unit = m[2] ? units.indexOf(m[2].toUpperCase()) + 1 : 0;
  return Number(m[1]) * 1024 ** unit;
}

function sortCommand(flavor: PosixFlavor): CommandDef {
  const gnu = flavor.userland === 'gnu';
  const usage = 'usage: sort [-bcCdfghiMmnRrsuVz] [-k field1[,field2]] [-o output] [-S memsize] [-t char] [file ...]';
  return {
    meta: meta('sort', ['-M, -V, -R, -m, -c', 'locale collation (the profile runs in the C locale: byte order)']),
    pathArgs: dashFreeArgs,
    run(args, run) {
      const parsed = parsePosix(args, {
        flags: 'nrufhbsdg',
        withValue: 'ktoS',
        long: { 'numeric-sort': 'n', reverse: 'r', unique: 'u', 'ignore-case': 'f', 'human-numeric-sort': 'h', key: 'k', 'field-separator': 't', output: 'o', stable: 's', 'general-numeric-sort': 'g' },
      });
      if (!parsed.ok) return reportPosixBadOption(flavor, 'sort', parsed, usage, run, 2);
      const { flags, values, operands } = parsed.args;
      const sep = values['t'];
      if (sep !== undefined && [...sep].length !== 1) {
        run.err(gnu ? `sort: multi-character tab '${sep}'\n` : `sort: multi-character tab ${sep}\n`);
        run.status = 2;
        return;
      }
      const global = { numeric: flags.has('n') || flags.has('g'), reverse: flags.has('r'), human: flags.has('h'), fold: flags.has('f') };
      const keys: SortKey[] = [];
      const keySpecs = parsed.args.order.filter((f) => f === 'k').length > 1 ? collectKeys(args) : values['k'] !== undefined ? [values['k']] : [];
      for (const spec of keySpecs) {
        const m = /^(\d+)(?:\.\d+)?([a-zA-Z]*)(?:,(\d+)(?:\.\d+)?([a-zA-Z]*))?$/.exec(spec);
        if (!m || m[1] === '0') {
          run.err(gnu ? `sort: invalid number at field start: invalid count at start of '${spec}'\n` : `sort: invalid field specification '${spec}'\n`);
          run.status = 2;
          return;
        }
        const mods = `${m[2] ?? ''}${m[4] ?? ''}`;
        const own = mods.replace(/b/g, '') !== '';
        keys.push({
          start: Number(m[1]),
          end: m[3] !== undefined ? Number(m[3]) : null,
          numeric: own ? /[ng]/.test(mods) : global.numeric,
          reverse: own ? mods.includes('r') : global.reverse,
          human: own ? mods.includes('h') : global.human,
          fold: own ? mods.includes('f') : global.fold,
        });
      }
      const read = readSources(run, flavor, 'sort', operands);
      if (!read) return;
      const lines = read.sources.flatMap((s) => linesOf(s.text));
      const fieldsOf = (line: string): string[] => {
        if (sep !== undefined) return line.split(sep);
        const out: string[] = [];
        const re = /\s*\S+/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(line)) !== null) out.push(m[0]);
        return out;
      };
      const keyText = (line: string, k: SortKey): string => {
        const f = fieldsOf(line);
        const end = k.end ?? f.length;
        return f.slice(k.start - 1, end).join(sep ?? '');
      };
      const cmpText = (a: string, b: string, k: { numeric: boolean; human: boolean; fold: boolean }): number => {
        if (k.numeric) return leadingNumber(a) - leadingNumber(b);
        if (k.human) return humanValue(a) - humanValue(b);
        const x = k.fold ? a.toUpperCase() : a;
        const y = k.fold ? b.toUpperCase() : b;
        return x < y ? -1 : x > y ? 1 : 0;
      };
      const effective = keys.length > 0 ? keys : [{ start: 1, end: null, ...global }];
      const compareKeys = (a: string, b: string): number => {
        for (const k of effective) {
          const ka = keys.length > 0 ? keyText(a, k) : a;
          const kb = keys.length > 0 ? keyText(b, k) : b;
          const c = cmpText(ka, kb, k);
          if (c !== 0) return k.reverse ? -c : c;
        }
        return 0;
      };
      const sorted = lines
        .map((l, i) => ({ l, i }))
        .sort((x, y) => {
          const c = compareKeys(x.l, y.l);
          if (c !== 0) return c;
          if (flags.has('u') || flags.has('s')) return x.i - y.i;
          const last = x.l < y.l ? -1 : x.l > y.l ? 1 : 0;
          return global.reverse ? -last : last;
        })
        .map((x) => x.l);
      const result = flags.has('u') ? sorted.filter((l, i) => i === 0 || compareKeys(sorted[i - 1] ?? '', l) !== 0) : sorted;
      const outFile = values['o'];
      if (outFile !== undefined) {
        const abs = run.resolve(outFile);
        if (abs === undefined || writeText(run, abs, joinLines(result)) === 'failed') {
          run.err(gnu ? `sort: open failed: ${outFile}: No such file or directory\n` : `sort: ${outFile}: No such file or directory\n`);
          run.status = 2;
        }
      } else run.out(joinLines(result));
      if (read.failed) run.status = 2;
    },
  };
}

function collectKeys(args: readonly WordToken[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const v = args[i]?.value ?? '';
    if (v === '-k' || v === '--key') {
      const next = args[i + 1]?.value;
      if (next !== undefined) out.push(next);
      i += 1;
    } else if (/^-k./.test(v)) out.push(v.slice(2));
    else if (v.startsWith('--key=')) out.push(v.slice(6));
  }
  return out;
}

// ───────────────────────────── uniq ─────────────────────────────

function uniqCommand(flavor: PosixFlavor): CommandDef {
  const gnu = flavor.userland === 'gnu';
  return {
    meta: meta('uniq', ['-f, -s, -w (skip fields / characters)', 'an output file operand']),
    pathArgs: dashFreeArgs,
    run(args, run) {
      const parsed = parsePosix(args, { flags: 'cdui', long: { count: 'c', repeated: 'd', unique: 'u', 'ignore-case': 'i' } });
      if (!parsed.ok) return reportPosixBadOption(flavor, 'uniq', parsed, 'usage: uniq [-c | -d | -D | -u] [-i] [-f fields] [-s chars] [input [output]]', run);
      const { flags, operands } = parsed.args;
      if (operands.length > 1) {
        run.unsupported('uniq with an output file operand is not simulated; redirect with > instead.');
        return;
      }
      const read = readSources(run, flavor, 'uniq', operands);
      if (!read) return;
      const lines = read.sources.flatMap((s) => linesOf(s.text));
      const same = (a: string, b: string) => (flags.has('i') ? a.toLowerCase() === b.toLowerCase() : a === b);
      const groups: { line: string; n: number }[] = [];
      for (const l of lines) {
        const last = groups[groups.length - 1];
        if (last && same(last.line, l)) last.n += 1;
        else groups.push({ line: l, n: 1 });
      }
      const kept = groups.filter((g) => (flags.has('d') ? g.n > 1 : flags.has('u') ? g.n === 1 : true));
      run.out(joinLines(kept.map((g) => (flags.has('c') ? `${String(g.n).padStart(gnu ? 7 : 4)} ${g.line}` : g.line))));
      if (read.failed) run.status = 1;
    },
  };
}

// ───────────────────────────── cut ─────────────────────────────

function parseList(list: string): ((n: number) => boolean) | null {
  const parts = list.split(',');
  const ranges: [number, number][] = [];
  for (const p of parts) {
    const m = /^(\d*)(-?)(\d*)$/.exec(p);
    if (!m || (m[1] === '' && m[3] === '') || m[1] === '0' || m[3] === '0') return null;
    const a = m[1] === '' ? 1 : Number(m[1]);
    const b = m[2] === '' ? a : m[3] === '' ? Infinity : Number(m[3]);
    ranges.push([a, b]);
  }
  return (n) => ranges.some(([a, b]) => n >= a && n <= b);
}

function cutCommand(flavor: PosixFlavor): CommandDef {
  const gnu = flavor.userland === 'gnu';
  const usage = 'usage: cut -b list [-n] [file ...]\n       cut -c list [file ...]\n       cut -f list [-s] [-w | -d delim] [file ...]';
  return {
    meta: meta('cut', ['--output-delimiter, --complement', 'multibyte characters with -b']),
    pathArgs: dashFreeArgs,
    run(args, run) {
      const parsed = parsePosix(args, { flags: 's', withValue: 'dfcb', long: { delimiter: 'd', fields: 'f', characters: 'c', bytes: 'b', 'only-delimited': 's' } });
      if (!parsed.ok) return reportPosixBadOption(flavor, 'cut', parsed, usage, run);
      const { flags, values, operands } = parsed.args;
      const listText = values['f'] ?? values['c'] ?? values['b'];
      if (listText === undefined) {
        run.err(gnu ? "cut: you must specify a list of bytes, characters, or fields\nTry 'cut --help' for more information.\n" : `${usage}\n`);
        run.error('usage', 'cut: missing list');
        run.status = 1;
        return;
      }
      const delim = values['d'] ?? '\t';
      if ([...delim].length !== 1) {
        run.err(gnu ? "cut: the delimiter must be a single character\nTry 'cut --help' for more information.\n" : 'cut: bad delimiter\n');
        run.error('usage', 'cut: bad delimiter');
        run.status = 1;
        return;
      }
      const pick = parseList(listText);
      if (!pick) {
        run.err(gnu ? `cut: invalid field value '${listText}'\nTry 'cut --help' for more information.\n` : `cut: [-bcf] list: illegal list value\n`);
        run.status = 1;
        return;
      }
      const read = readSources(run, flavor, 'cut', operands);
      if (!read) return;
      const out: string[] = [];
      for (const line of read.sources.flatMap((s) => linesOf(s.text))) {
        if (values['f'] !== undefined) {
          if (!line.includes(delim)) {
            if (!flags.has('s')) out.push(line);
            continue;
          }
          out.push(line.split(delim).filter((_, i) => pick(i + 1)).join(delim));
        } else out.push([...line].filter((_, i) => pick(i + 1)).join(''));
      }
      run.out(joinLines(out));
      if (read.failed) run.status = 1;
    },
  };
}

// ───────────────────────────── tr ─────────────────────────────

const TR_CLASSES: Readonly<Record<string, string>> = {
  lower: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digit: '0123456789',
  space: ' \t\n\r\f\v',
  blank: ' \t',
  alpha: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
  alnum: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
  punct: '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~',
};

function expandSet(set: string): string[] | { error: string } {
  const chars: string[] = [];
  let i = 0;
  const esc = (c: string) => ({ n: '\n', t: '\t', r: '\r', '0': '\0', '\\': '\\', f: '\f', v: '\v' } as Record<string, string>)[c] ?? c;
  while (i < set.length) {
    const c = set[i] ?? '';
    if (c === '[' && set[i + 1] === ':') {
      const close = set.indexOf(':]', i + 2);
      const name = close === -1 ? '' : set.slice(i + 2, close);
      const cls = TR_CLASSES[name];
      if (cls === undefined) return { error: `invalid character class '${name}'` };
      chars.push(...cls);
      i = close + 2;
      continue;
    }
    let ch = c;
    if (c === '\\' && i + 1 < set.length) {
      ch = esc(set[i + 1] ?? '');
      i += 2;
    } else i += 1;
    if (set[i] === '-' && i + 1 < set.length) {
      let to = set[i + 1] ?? '';
      let skip = 2;
      if (to === '\\' && i + 2 < set.length) {
        to = esc(set[i + 2] ?? '');
        skip = 3;
      }
      const a = ch.codePointAt(0) ?? 0;
      const b = to.codePointAt(0) ?? 0;
      if (b < a) return { error: `range-endpoints of '${ch}-${to}' are in reverse collating sequence order` };
      for (let x = a; x <= b; x += 1) chars.push(String.fromCodePoint(x));
      i += skip;
      continue;
    }
    chars.push(ch);
  }
  return chars;
}

function trCommand(flavor: PosixFlavor): CommandDef {
  const gnu = flavor.userland === 'gnu';
  const usage = 'usage: tr [-Ccsu] string1 string2\n       tr [-Ccu] -d string1\n       tr [-Ccu] -s string1\n       tr [-Ccu] -ds string1 string2';
  return {
    meta: meta('tr', ['equivalence classes [=c=] and repeat forms [c*n]', 'multibyte characters beyond the C locale']),
    pathArgs: () => [],
    run(args, run) {
      const parsed = parsePosix(args, { flags: 'dscCu', long: { delete: 'd', 'squeeze-repeats': 's', complement: 'c' } });
      if (!parsed.ok) return reportPosixBadOption(flavor, 'tr', parsed, usage, run);
      const { flags, operands } = parsed.args;
      const del = flags.has('d');
      const squeeze = flags.has('s');
      const needed = del && squeeze ? 2 : del || (squeeze && operands.length === 1) ? 1 : 2;
      if (operands.length < needed) {
        if (gnu) {
          const what = operands.length === 0 ? 'missing operand' : `missing operand after '${operands[0]?.value}'`;
          run.err(`tr: ${what}\n${operands.length > 0 ? 'Two strings must be given when translating.\n' : ''}Try 'tr --help' for more information.\n`);
        } else run.err(`${usage}\n`);
        run.error('usage', 'tr: missing operand');
        run.status = 1;
        return;
      }
      if (operands.length > needed) {
        const extra = operands[needed]!;
        if (gnu) run.err(`tr: extra operand ${quoteGnu(extra.value).startsWith("'") ? quoteGnu(extra.value) : `'${extra.value}'`}\n${del ? 'Only one string may be given when deleting without squeezing repeats.\n' : ''}Try 'tr --help' for more information.\n`);
        else run.err(`${usage}\n`);
        run.error('too-many-arguments', `tr: extra operand ${extra.value}`);
        run.status = 1;
        return;
      }
      if (run.stdin === null) {
        keyboardNotice(run, 'tr');
        return;
      }
      const s1 = expandSet(operands[0]?.value ?? '');
      const s2 = operands[1] ? expandSet(operands[1].value) : [];
      if ('error' in s1 || 'error' in s2) {
        const e = 'error' in s1 ? s1.error : 'error' in s2 ? s2.error : '';
        run.err(`tr: ${e}\n`);
        run.status = 1;
        return;
      }
      const complement = flags.has('c') || flags.has('C');
      const in1 = (ch: string) => (complement ? !s1.includes(ch) : s1.includes(ch));
      let out = '';
      let prev: string | null = null;
      const squeezeSet = del ? s2 : operands.length === 1 ? s1 : s2;
      for (const ch of run.stdin) {
        let c: string | null = ch;
        if (del) {
          if (in1(ch)) c = null;
        } else if (operands.length === 2) {
          if (complement) {
            if (in1(ch)) c = s2[s2.length - 1] ?? ch;
          } else {
            const idx = s1.lastIndexOf(ch);
            if (idx !== -1) c = s2[Math.min(idx, s2.length - 1)] ?? ch;
          }
        }
        if (c === null) continue;
        if (squeeze && c === prev && squeezeSet.includes(c)) continue;
        out += c;
        prev = c;
      }
      run.out(out);
    },
  };
}

// ───────────────────────────── tee ─────────────────────────────

function teeCommand(flavor: PosixFlavor): CommandDef {
  return {
    meta: meta('tee', ['-p, -i (signal handling)']),
    pathArgs: dashFreeArgs,
    run(args, run) {
      const parsed = parsePosix(args, { flags: 'ai', long: { append: 'a', 'ignore-interrupts': 'i' } });
      if (!parsed.ok) return reportPosixBadOption(flavor, 'tee', parsed, 'usage: tee [-ai] [file ...]', run);
      const { flags, operands } = parsed.args;
      if (run.stdin === null) {
        keyboardNotice(run, 'tee');
        return;
      }
      const text = run.stdin;
      for (const op of operands) {
        const abs = run.resolve(op);
        const existing = abs === undefined ? undefined : run.lookupPath(abs);
        if (abs !== undefined && existing?.node.kind !== 'dir' && lookup(run.vfs, parentPath(abs, run.vfs.style))?.node.kind === 'dir' && !mayWrite(run, existing?.canonicalPath ?? abs)) {
          run.err(flavor.userland === 'gnu' ? `tee: ${quoteGnu(op.value)}: Permission denied\n` : `tee: ${op.value}: Permission denied\n`);
          run.error('permission-denied', `tee: cannot open ${op.value}`);
          run.status = 1;
          continue;
        }
        if (abs === undefined || existing?.node.kind === 'dir' || writeText(run, abs, text, { append: flags.has('a') }) === 'failed') {
          run.err(flavor.userland === 'gnu' ? `tee: ${quoteGnu(op.value)}: ${existing?.node.kind === 'dir' ? 'Is a directory' : 'No such file or directory'}\n` : `tee: ${op.value}: ${existing?.node.kind === 'dir' ? 'Is a directory' : 'No such file or directory'}\n`);
          run.error('no-such-path', `tee: cannot open ${op.value}`);
          run.status = 1;
        }
      }
      run.out(text);
    },
  };
}

// ───────────────────────────── xargs ─────────────────────────────

function shellQuote(s: string): string {
  return /^[A-Za-z0-9_./=:,+-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`;
}

/** Split xargs input the way xargs does: blanks and newlines separate; quotes and backslashes group. */
function xargsSplit(text: string): string[] | { error: string } {
  const out: string[] = [];
  let cur = '';
  let has = false;
  let quote: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] ?? '';
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\n') return { error: `unmatched ${quote === "'" ? 'single' : 'double'} quote; by default quotes are special to xargs unless you use the -0 option` };
      else cur += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      has = true;
      continue;
    }
    if (c === '\\' && i + 1 < text.length) {
      cur += text[i + 1];
      has = true;
      i += 1;
      continue;
    }
    if (/\s/.test(c)) {
      if (has || cur !== '') out.push(cur);
      cur = '';
      has = false;
      continue;
    }
    cur += c;
    has = true;
  }
  if (quote) return { error: `unmatched ${quote === "'" ? 'single' : 'double'} quote; by default quotes are special to xargs unless you use the -0 option` };
  if (has || cur !== '') out.push(cur);
  return out;
}

function xargsCommand(flavor: PosixFlavor): CommandDef {
  const gnu = flavor.userland === 'gnu';
  const usage = 'usage: xargs [-0opt] [-E eofstr] [-I replstr [-R replacements] [-S replsize]]\n             [-J replstr] [-L number] [-n number [-x]] [-P maxprocs]\n             [-s size] [utility [argument ...]]';
  return {
    meta: meta('xargs', ['-P (parallel runs)', '-L, -s, -x, -E', 'the child gets no keyboard: a real xargs gives it /dev/null (see -o)']),
    pathArgs: () => [],
    run(args, run) {
      // Options stop at the first operand (the command).
      let i = 0;
      let nul = false;
      let n: number | null = null;
      let replace: string | null = null;
      let delim: string | null = null;
      let tty = false;
      let trace = false;
      let noRunEmpty = false;
      for (; i < args.length; i += 1) {
        const a = args[i]!;
        const v = a.value;
        if (!v.startsWith('-') || v === '-') break;
        if (v === '--') {
          i += 1;
          break;
        }
        if (v === '-0' || v === '--null') nul = true;
        else if (v === '-o' || v === '--open-tty') tty = true;
        else if (v === '-t' || v === '--verbose') trace = true;
        else if (v === '-r' || v === '--no-run-if-empty') noRunEmpty = true;
        else if (v === '-p') {
          run.unsupported('xargs -p (prompt before each command) is not simulated.');
          return;
        } else if (v === '-n' || /^-n\d+$/.test(v)) {
          const raw = v === '-n' ? args[++i]?.value : v.slice(2);
          if (raw === undefined || !/^\d+$/.test(raw) || Number(raw) < 1) {
            run.err(gnu ? `xargs: value ${raw ?? ''} for -n option should be >= 1\n` : `xargs: -n ${raw ?? ''}: invalid\n`);
            run.status = 1;
            return;
          }
          n = Number(raw);
        } else if (v === '-I' || /^-I./.test(v)) {
          replace = v === '-I' ? (args[++i]?.value ?? '{}') : v.slice(2);
        } else if (gnu && (v === '-d' || /^-d./.test(v) || v.startsWith('--delimiter='))) {
          const raw = v === '-d' ? args[++i]?.value : v.startsWith('--') ? v.slice(12) : v.slice(2);
          delim = raw === '\\n' ? '\n' : raw === '\\t' ? '\t' : (raw ?? '\n');
        } else {
          const letter = v.slice(1, 2);
          if (gnu) run.err(`xargs: invalid option -- '${letter}'\nUsage: xargs [OPTION]... COMMAND [INITIAL-ARGS]...\nTry 'xargs --help' for more information.\n`);
          else run.err(`xargs: illegal option -- ${letter}\n${usage}\n`);
          run.error('invalid-option', `xargs: invalid option ${v}`);
          run.status = 1;
          return;
        }
      }
      const command = args.slice(i).map((a) => a.value);
      if (command.length === 0) command.push('echo');
      if (run.stdin === null) {
        keyboardNotice(run, 'xargs');
        return;
      }
      const input = run.stdin;
      let items: string[];
      if (nul) items = input.split('\0').filter((s, idx, arr) => !(s === '' && idx === arr.length - 1));
      else if (delim !== null) items = input.split(delim).filter((s, idx, arr) => !(s === '' && idx === arr.length - 1));
      else if (replace !== null) items = input.split('\n').map((s) => s.replace(/^[ \t]+/, '')).filter((s) => s !== '');
      else {
        const split = xargsSplit(input);
        if ('error' in split) {
          run.err(`xargs: ${split.error}\n`);
          run.status = 1;
          return;
        }
        items = split;
      }
      if (items.length === 0 && (noRunEmpty || !gnu)) return;
      const batches: string[][] = [];
      if (replace !== null) for (const it of items) batches.push([it]);
      else if (n !== null) for (let k = 0; k < items.length; k += n) batches.push(items.slice(k, k + n));
      else batches.push(items);
      const interactive = ['rm', 'mv', 'cp'].includes(command[0] ?? '') && command.some((w) => /^-[a-zA-Z]*i/.test(w));
      if (interactive && !tty) {
        run.note('A real xargs gives the command no keyboard (its input is /dev/null), so rm -i reads end-of-file and keeps every file; add -o so it can ask you. The simulator lets you answer here.');
      }
      let worst = 0;
      for (const batch of batches) {
        const words = replace !== null ? command.map((w) => w.split(replace!).join(batch[0] ?? '')) : [...command, ...batch];
        const line = words.map(shellQuote).join(' ');
        if (trace) run.err(`${words.join(' ')}\n`);
        run.execute(line);
        if (run.status === 127 || run.status === 126) {
          worst = run.status;
          break;
        }
        if (run.status !== 0) worst = 123;
      }
      run.status = worst;
    },
  };
}

// ───────────────────────────── column ─────────────────────────────

function columnCommand(flavor: PosixFlavor): CommandDef {
  return {
    meta: meta('column', ['fill mode without -t (columns across the screen)', '-o, -N, -R and other util-linux table options']),
    pathArgs: dashFreeArgs,
    run(args, run) {
      const parsed = parsePosix(args, { flags: 'tx', withValue: 'sc', long: { table: 't', separator: 's' } });
      if (!parsed.ok) return reportPosixBadOption(flavor, 'column', parsed, 'usage: column [-tx] [-c columns] [-s sep] [file ...]', run);
      const { flags, values, operands } = parsed.args;
      const read = readSources(run, flavor, 'column', operands);
      if (!read) return;
      const lines = read.sources.flatMap((s) => linesOf(s.text)).filter((l) => l.trim() !== '');
      if (!flags.has('t')) {
        run.unsupported('column without -t fills the screen width with entries; only the table mode (-t) is simulated.');
        return;
      }
      const sepChars = values['s'];
      const rows = lines.map((l) => (sepChars !== undefined ? l.split(new RegExp(`[${sepChars.replace(/[\\\]^-]/g, '\\$&')}]+`)) : l.trim().split(/\s+/)));
      const widths: number[] = [];
      for (const r of rows) r.forEach((c, i) => (widths[i] = Math.max(widths[i] ?? 0, c.length)));
      run.out(joinLines(rows.map((r) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd((widths[i] ?? 0) + 2))).join(''))));
      if (read.failed) run.status = 1;
    },
  };
}

// ───────────────────────────── diff ─────────────────────────────

interface Hunk {
  aStart: number;
  aLines: string[];
  bStart: number;
  bLines: string[];
}

/** Change hunks (0-based starts) from an LCS line diff. */
export function diffHunks(a: readonly string[], b: readonly string[]): Hunk[] {
  const ops = lineDiff(a, b);
  const hunks: Hunk[] = [];
  let i = 0;
  let j = 0;
  let cur: Hunk | null = null;
  for (const op of ops) {
    if (op.op === 'same') {
      if (cur) hunks.push(cur);
      cur = null;
      i += 1;
      j += 1;
      continue;
    }
    if (!cur) cur = { aStart: i, aLines: [], bStart: j, bLines: [] };
    if (op.op === 'del') {
      cur.aLines.push(op.line);
      i += 1;
    } else {
      cur.bLines.push(op.line);
      j += 1;
    }
  }
  if (cur) hunks.push(cur);
  return hunks;
}

function range(start: number, count: number): string {
  return count <= 1 ? String(start + (count === 0 ? 0 : 1)) : `${start + 1},${start + count}`;
}

function normalDiff(hunks: readonly Hunk[]): string {
  let out = '';
  for (const h of hunks) {
    const kind = h.aLines.length === 0 ? 'a' : h.bLines.length === 0 ? 'd' : 'c';
    const left = kind === 'a' ? String(h.aStart) : range(h.aStart, h.aLines.length);
    const right = kind === 'd' ? String(h.bStart) : range(h.bStart, h.bLines.length);
    out += `${left}${kind}${right}\n`;
    for (const l of h.aLines) out += `< ${l}\n`;
    if (kind === 'c') out += '---\n';
    for (const l of h.bLines) out += `> ${l}\n`;
  }
  return out;
}

function unifiedDiff(a: readonly string[], b: readonly string[], context: number): string {
  const ops = lineDiff(a, b);
  // Index ops with their positions.
  const rows: { op: 'same' | 'del' | 'add'; line: string; ai: number; bi: number }[] = [];
  let ai = 0;
  let bi = 0;
  for (const op of ops) {
    rows.push({ op: op.op, line: op.line, ai, bi });
    if (op.op !== 'add') ai += 1;
    if (op.op !== 'del') bi += 1;
  }
  const changed = rows.map((r, k) => (r.op !== 'same' ? k : -1)).filter((k) => k >= 0);
  if (changed.length === 0) return '';
  const groups: [number, number][] = [];
  for (const k of changed) {
    const last = groups[groups.length - 1];
    if (last && k - last[1] <= context * 2 + 1) last[1] = k;
    else groups.push([k, k]);
  }
  let out = '';
  for (const [s, e] of groups) {
    const from = Math.max(0, s - context);
    const to = Math.min(rows.length - 1, e + context);
    const slice = rows.slice(from, to + 1);
    const aCount = slice.filter((r) => r.op !== 'add').length;
    const bCount = slice.filter((r) => r.op !== 'del').length;
    const first = slice[0]!;
    const aStart = aCount === 0 ? first.ai : first.ai + 1;
    const bStart = bCount === 0 ? first.bi : first.bi + 1;
    const fmt = (start: number, count: number) => (count === 1 ? String(start) : `${start},${count}`);
    out += `@@ -${fmt(aStart, aCount)} +${fmt(bStart, bCount)} @@\n`;
    for (const r of slice) out += `${r.op === 'same' ? ' ' : r.op === 'del' ? '-' : '+'}${r.line}\n`;
  }
  return out;
}

function diffCommand(flavor: PosixFlavor): CommandDef {
  const gnu = flavor.userland === 'gnu';
  const usage = 'usage: diff [-aBbdilpTtw] [-c | -e | -f | -n | -q | -u] [-L label] [-r] file1 file2';
  return {
    meta: meta('diff', ['-c, -e, -y, -r (directories)', 'the diff algorithm is a plain LCS: hunks may be split differently from GNU diff on large files']),
    pathArgs: dashFreeArgs,
    run(args, run) {
      const parsed = parsePosix(args, { flags: 'uqiwsN', withValue: 'U', long: { unified: 'u', brief: 'q', 'ignore-case': 'i', 'ignore-all-space': 'w', 'report-identical-files': 's' } });
      if (!parsed.ok) {
        if (!parsed.long && 'cyre'.includes(parsed.bad)) {
          run.unsupported(`diff -${parsed.bad} is not simulated yet. Supported: -u, -U N, -q, -i, -w, -s.`);
          return;
        }
        return reportPosixBadOption(flavor, 'diff', parsed, usage, run, 2);
      }
      const { flags, values, operands } = parsed.args;
      if (operands.length < 2) {
        run.err(gnu ? `diff: missing operand after '${operands[0]?.value ?? 'diff'}'\ndiff: Try 'diff --help' for more information.\n` : `${usage}\n`);
        run.error('usage', 'diff: missing operand');
        run.status = 2;
        return;
      }
      if (operands.length > 2) {
        run.err(gnu ? `diff: extra operand '${operands[2]?.value}'\ndiff: Try 'diff --help' for more information.\n` : `${usage}\n`);
        run.status = 2;
        return;
      }
      const texts: Source[] = [];
      for (const op of operands) {
        const r = readSources(run, flavor, 'diff', [op]);
        if (!r || r.failed) {
          run.status = 2;
          return;
        }
        if (r.sources[0]) texts.push(r.sources[0]);
      }
      const [A, B] = texts as [Source, Source];
      if (A.path === undefined || B.path === undefined) {
        // stdin forms are fine
      }
      const norm = (l: string) => {
        let x = l;
        if (flags.has('i')) x = x.toLowerCase();
        if (flags.has('w')) x = x.replace(/\s+/g, '');
        return x;
      };
      const al = linesOf(A.text);
      const bl = linesOf(B.text);
      const same = al.length === bl.length && al.every((l, k) => norm(l) === norm(bl[k] ?? ''));
      if (same) {
        if (flags.has('s')) run.out(`Files ${A.name} and ${B.name} are identical\n`);
        run.status = 0;
        return;
      }
      run.status = 1;
      if (flags.has('q')) {
        run.out(`Files ${A.name} and ${B.name} differ\n`);
        return;
      }
      const useA = flags.has('i') || flags.has('w') ? al.map(norm) : al;
      const useB = flags.has('i') || flags.has('w') ? bl.map(norm) : bl;
      if (flags.has('u') || values['U'] !== undefined) {
        const ctx = values['U'] !== undefined ? Number(values['U']) : 3;
        const stamp = `${run.vfs.timestamp.date} ${run.vfs.timestamp.time}:00.000000000 +0000`;
        let body = unifiedDiff(useA, useB, Number.isFinite(ctx) ? ctx : 3);
        if (flags.has('i') || flags.has('w')) body = remap(body, al, bl, useA, useB);
        run.out(`--- ${A.name === '-' ? '-' : A.name}\t${stamp}\n+++ ${B.name === '-' ? '-' : B.name}\t${stamp}\n${body}`);
        if (!A.text.endsWith('\n') || !B.text.endsWith('\n')) run.out('\\ No newline at end of file\n');
        return;
      }
      run.out(normalDiff(diffHunks(al, bl)));
    },
  };
}

/** After a normalised comparison, print the original lines (best effort). */
function remap(body: string, al: readonly string[], bl: readonly string[], na: readonly string[], nb: readonly string[]): string {
  return body
    .split('\n')
    .map((line) => {
      const tag = line[0];
      const rest = line.slice(1);
      if (tag === '-' || tag === ' ') {
        const k = na.indexOf(rest);
        return k >= 0 ? `${tag}${al[k]}` : line;
      }
      if (tag === '+') {
        const k = nb.indexOf(rest);
        return k >= 0 ? `+${bl[k]}` : line;
      }
      return line;
    })
    .join('\n');
}

// ───────────────────────────── Table ─────────────────────────────

export function textPosix(flavor: PosixFlavor): Readonly<Record<string, CommandDef>> {
  return {
    head: headCommand(flavor),
    tail: tailCommand(flavor),
    less: pagerCommand(flavor, 'less'),
    more: pagerCommand(flavor, 'more'),
    wc: wcCommand(flavor),
    sort: sortCommand(flavor),
    uniq: uniqCommand(flavor),
    cut: cutCommand(flavor),
    tr: trCommand(flavor),
    tee: teeCommand(flavor),
    xargs: xargsCommand(flavor),
    column: columnCommand(flavor),
    diff: diffCommand(flavor),
    grep: grepCommand(flavor),
    sed: sedCommand(flavor),
    awk: awkCommand(flavor),
    jq: jqCommand(flavor),
  };
}

export type { Run };
