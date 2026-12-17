/**
 * Helpers shared by the text family's dialects: reading files or standard input with each userland's
 * error wording, a bounded regular-expression translator (POSIX BRE/ERE, PCRE, .NET, findstr) onto
 * JavaScript RegExp, number formatting, and the deterministic "world tick" used by tail -f / -Wait.
 * Pure functions over `Run`; nothing here evaluates learner input as code.
 */
import { editorMayWrite, writesAsAdmin } from '../../editor.ts';
import type { Run } from '../../exec.ts';
import type { PosixFlavor } from '../../profiles/posix.ts';
import type { WordToken } from '../../types.ts';
import { baseName, lookup, putFile, removeNode, splitLines, writeFile } from '../../vfs.ts';

export type { PosixFlavor };

export interface Source {
  /** Name as typed (or `-` / `(standard input)` for stdin). */
  readonly name: string;
  readonly text: string;
  /** Canonical absolute path, absent for stdin. */
  readonly path?: string;
}

export type ReadWording = 'head' | 'tail' | 'wc' | 'sort' | 'uniq' | 'cut' | 'sed' | 'awk' | 'grep' | 'diff' | 'jq' | 'tee' | 'less' | 'more' | 'column' | 'tr' | 'xargs';

/** Report a missing file / directory in the wording of the util and userland. */
export function reportReadError(run: Run, flavor: PosixFlavor, util: ReadWording, name: string, kind: 'missing' | 'dir'): void {
  const gnu = flavor.userland === 'gnu';
  const why = kind === 'missing' ? 'No such file or directory' : 'Is a directory';
  let text: string;
  if (util === 'awk') {
    text = gnu ? `awk: cannot open ${name} (${why})\n` : `awk: can't open file ${name}\n source line number 1\n`;
  } else if (util === 'jq') {
    text = `jq: error: Could not open ${name}: ${why}\n`;
  } else if (gnu) {
    switch (util) {
      case 'head':
      case 'tail':
        text = kind === 'missing' ? `${util}: cannot open '${name}' for reading: ${why}\n` : `${util}: error reading '${name}': ${why}\n`;
        break;
      case 'sort':
        text = kind === 'missing' ? `sort: cannot read: ${name}: ${why}\n` : `sort: read failed: ${name}: ${why}\n`;
        break;
      case 'sed':
        text = kind === 'missing' ? `sed: can't read ${name}: ${why}\n` : `sed: couldn't edit ${name}: not a regular file\n`;
        break;
      case 'less':
        text = kind === 'missing' ? `${name}: ${why}\n` : `${name} is a directory\n`;
        break;
      case 'more':
        text = kind === 'missing' ? `more: cannot open ${name}: ${why}\n` : `\n*** ${name}: directory ***\n\n`;
        break;
      default:
        text = `${util}: ${quoteGnu(name)}: ${why}\n`;
    }
  } else {
    text = util === 'less' || util === 'more' ? (kind === 'missing' ? `${name}: ${why}\n` : `${name} is a directory\n`) : `${util}: ${name}: ${why}\n`;
  }
  run.err(text);
  run.error(kind === 'missing' ? 'no-such-path' : 'is-a-directory', `${util}: ${name}: ${why.toLowerCase()}`);
}

/** GNU quotes names that contain spaces or shell-special characters ('my notes.txt'). */
export function quoteGnu(name: string): string {
  return /[\s'"$`\\!*?[\]{}()&;|<>~#]/.test(name) ? `'${name.replace(/'/g, "'\\''")}'` : name;
}

/** Notice for a filter typed without a file and without piped input (it would wait for the keyboard). */
export function keyboardNotice(run: Run, util: string): void {
  run.unsupported(`${util} without a file reads the keyboard until Ctrl+D. Not simulated: give a file name or pipe text into it.`);
}

/**
 * Read the operands (or standard input when there are none, or for `-`). Missing files are reported
 * and skipped; `failed` tells whether any operand failed. Returns null when the command must stop
 * (no input at all: the keyboard).
 */
export function readSources(run: Run, flavor: PosixFlavor, util: ReadWording, operands: readonly WordToken[]): { sources: Source[]; failed: boolean } | null {
  if (operands.length === 0) {
    if (run.stdin === null) {
      keyboardNotice(run, util);
      return null;
    }
    return { sources: [{ name: '-', text: run.stdin }], failed: false };
  }
  const sources: Source[] = [];
  let failed = false;
  for (const op of operands) {
    if (op.value === '-' && !op.quoted) {
      sources.push({ name: '-', text: run.stdin ?? '' });
      continue;
    }
    const hit = run.find(op);
    if (!hit || !hit.found) {
      reportReadError(run, flavor, util, op.value, 'missing');
      failed = true;
      continue;
    }
    if (hit.found.node.kind !== 'file') {
      reportReadError(run, flavor, util, op.value, 'dir');
      failed = true;
      continue;
    }
    sources.push({ name: op.value, text: hit.found.node.content, path: hit.found.canonicalPath });
  }
  return { sources, failed };
}

/** Lines of a text (a trailing newline does not add an empty line). */
export function linesOf(text: string): string[] {
  return splitLines(text);
}

/** Join lines with a trailing newline (empty list → empty string). */
export function joinLines(lines: readonly string[]): string {
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`;
}

/** Strip Windows line endings for comparison-free display. */
export function stripCr(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

/** Write (or append to) a file and report it as created or modified. */
/** The current rights allow writing `absPath` (sudo, root or an elevated console write anywhere). */
export function mayWrite(run: Run, absPath: string): boolean {
  return editorMayWrite(run.vfs, absPath, writesAsAdmin(run));
}

export function writeText(run: Run, absPath: string, text: string, opts: { append?: boolean } = {}): 'created' | 'modified' | 'failed' {
  const existed = lookup(run.vfs, absPath) !== undefined;
  const result = putFile(run.vfs, absPath, text, { now: run.now, ...(opts.append ? { append: true } : {}) });
  if (!result.ok) return 'failed';
  run.vfs = result.vfs;
  const canonical = lookup(run.vfs, absPath)?.canonicalPath ?? absPath;
  run.emit({ type: 'fs-changed', created: existed ? [] : [canonical], ...(existed ? { modified: [canonical] } : {}) });
  return existed ? 'modified' : 'created';
}

// ───────────────────────────── Numbers ─────────────────────────────

/** awk / jq style number output: integers without a decimal point, others with up to 6 significant digits. */
export function formatNumberG(n: number): string {
  if (!Number.isFinite(n)) return n > 0 ? 'inf' : n < 0 ? '-inf' : 'nan';
  if (Number.isInteger(n) && Math.abs(n) < 1e16) return String(n);
  const s = n.toPrecision(6);
  if (s.includes('e')) {
    const [mant = '', exp = '0'] = s.split('e');
    const m = mant.includes('.') ? mant.replace(/0+$/, '').replace(/\.$/, '') : mant;
    const e = Number(exp);
    return `${m}e${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`;
  }
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

/** Leading numeric prefix of a string, as sort -n / awk read it ("  42abc" → 42, "x" → 0). */
export function leadingNumber(s: string): number {
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(s);
  return m ? Number(m[1]) : 0;
}

// ───────────────────────────── Regular expressions ─────────────────────────────

export type RegexFlavor = 'bre' | 'ere' | 'pcre' | 'dotnet' | 'findstr';

export type Translated = { readonly ok: true; readonly regex: RegExp; readonly warnings: readonly string[] } | { readonly ok: false; readonly reason: string; readonly syntax?: boolean };

const POSIX_CLASSES: Readonly<Record<string, string>> = {
  alpha: 'A-Za-z',
  digit: '0-9',
  alnum: 'A-Za-z0-9',
  upper: 'A-Z',
  lower: 'a-z',
  space: ' \\t\\n\\r\\f\\v',
  blank: ' \\t',
  punct: '!-\\/:-@\\[-`{-~',
  xdigit: '0-9A-Fa-f',
  cntrl: '\\x00-\\x1f\\x7f',
  print: ' -~',
  graph: '!-~',
};

function escapeJs(ch: string): string {
  return /[\\^$.*+?()[\]{}|/-]/.test(ch) ? `\\${ch}` : ch;
}

/** A POSIX bracket expression starting at pattern[start] === '['. */
function bracket(pattern: string, start: number, backslashLiteral: boolean): { body: string; end: number } | { error: string } {
  let i = start + 1;
  let negate = false;
  if (pattern[i] === '^') {
    negate = true;
    i += 1;
  }
  let body = '';
  let first = true;
  while (i < pattern.length) {
    const c = pattern[i] ?? '';
    if (c === ']' && !first) return { body: `[${negate ? '^' : ''}${body}]`, end: i + 1 };
    first = false;
    if (c === '[' && pattern[i + 1] === ':') {
      const close = pattern.indexOf(':]', i + 2);
      if (close === -1) return { error: 'Unmatched [, [^, [:, [., or [=' };
      const name = pattern.slice(i + 2, close);
      const cls = POSIX_CLASSES[name];
      if (cls === undefined) return { error: `Invalid character class name` };
      body += cls;
      i = close + 2;
      continue;
    }
    if (c === '\\' && !backslashLiteral) {
      const next = pattern[i + 1];
      if (next === undefined) return { error: 'Trailing backslash' };
      body += /[dDwWsS]/.test(next) ? `\\${next}` : escapeJs(next);
      i += 2;
      continue;
    }
    const next = pattern[i + 1];
    const after = pattern[i + 2];
    if (next === '-' && after !== undefined && after !== ']') {
      body += `${escapeJs(c)}-${escapeJs(after)}`;
      i += 3;
      continue;
    }
    body += escapeJs(c);
    i += 1;
  }
  return { error: 'Unmatched [, [^, [:, [., or [=' };
}

/**
 * Translate a pattern to a JavaScript RegExp.
 * - `bre`: POSIX basic (\( \) \{ \} groups and intervals, back-references); the GNU extensions \| \+ \?
 *   are reported as not simulated (use -E).
 * - `ere`: POSIX extended (| + ? ( ) { }), plus \< \> \b \w \s; a stray backslash before a letter matches
 *   the letter (GNU grep 3.8+ warns: `stray \ before d`).
 * - `pcre` / `dotnet`: Perl-style, mapped onto JavaScript's compatible subset.
 * - `findstr`: findstr /R: . * ^ $ [class] \< \> and \x escapes only.
 */
export function translateRegex(pattern: string, flavor: RegexFlavor, opts: { ignoreCase?: boolean; global?: boolean } = {}): Translated {
  if (pattern.length > 300) return { ok: false, reason: 'Patterns longer than 300 characters are not simulated.' };
  const flags = `${opts.ignoreCase ? 'i' : ''}${opts.global ? 'g' : ''}`;
  const warnings: string[] = [];
  if (flavor === 'pcre' || flavor === 'dotnet') {
    if (/\(\?<?[a-zA-Z]+>|\(\?[imsx]+\)|\\[AzZG]|\(\?#|\\p\{/.test(pattern)) {
      return { ok: false, reason: 'Named groups, inline options, \\A \\z \\G and Unicode classes are not simulated; plain Perl-style patterns are.' };
    }
    try {
      return { ok: true, regex: new RegExp(pattern, flags), warnings };
    } catch {
      return { ok: false, reason: 'Invalid pattern.', syntax: true };
    }
  }
  let out = '';
  let i = 0;
  let atomStart = true; // at a position where ^ is an anchor and * is literal (BRE)
  let depth = 0;
  while (i < pattern.length) {
    const c = pattern[i] ?? '';
    if (c === '[') {
      const b = bracket(pattern, i, flavor !== 'findstr');
      if ('error' in b) return { ok: false, reason: b.error, syntax: true };
      out += b.body;
      i = b.end;
      atomStart = false;
      continue;
    }
    if (c === '\\') {
      const next = pattern[i + 1];
      if (next === undefined) return { ok: false, reason: 'Trailing backslash', syntax: true };
      i += 2;
      if (flavor === 'findstr') {
        if (next === '<') out += '\\b(?=\\w)';
        else if (next === '>') out += '\\b(?<=\\w)';
        else out += escapeJs(next);
        atomStart = false;
        continue;
      }
      if (flavor === 'bre') {
        if (next === '(') {
          out += '(';
          depth += 1;
          atomStart = true;
          continue;
        }
        if (next === ')') {
          if (depth === 0) return { ok: false, reason: 'Unmatched ) or \\)', syntax: true };
          out += ')';
          depth -= 1;
          atomStart = false;
          continue;
        }
        if (next === '{') {
          const close = pattern.indexOf('\\}', i);
          if (close === -1) return { ok: false, reason: 'Unmatched \\{', syntax: true };
          out += `{${pattern.slice(i, close)}}`;
          i = close + 2;
          continue;
        }
        if (next === '|' || next === '+' || next === '?') {
          return { ok: false, reason: `The GNU extension \\${next} in a basic regular expression is not simulated; use grep -E (or sed -E) with a plain ${next}.` };
        }
      }
      if (/[1-9]/.test(next)) {
        out += `\\${next}`;
        atomStart = false;
        continue;
      }
      if (next === '<') {
        out += '\\b(?=\\w)';
        continue;
      }
      if (next === '>') {
        out += '\\b(?<=\\w)';
        continue;
      }
      if (/[wWsSbB]/.test(next)) {
        out += `\\${next}`;
        atomStart = false;
        continue;
      }
      if (/[A-Za-z0-9]/.test(next)) {
        warnings.push(`stray \\ before ${next}`);
        out += escapeJs(next);
        atomStart = false;
        continue;
      }
      out += escapeJs(next);
      atomStart = false;
      continue;
    }
    if (c === '^') {
      if (atomStart || flavor === 'ere') out += '^';
      else out += '\\^';
      i += 1;
      continue;
    }
    if (c === '$') {
      const atEnd = i === pattern.length - 1 || (flavor === 'bre' && pattern.startsWith('\\)', i + 1)) || (flavor === 'ere' && (pattern[i + 1] === '|' || pattern[i + 1] === ')'));
      out += atEnd || flavor === 'ere' ? '$' : '\\$';
      i += 1;
      continue;
    }
    if (c === '*') {
      if (atomStart && flavor !== 'findstr') {
        if (flavor === 'ere') return { ok: false, reason: 'Invalid preceding regular expression', syntax: true };
        out += '\\*';
        atomStart = false;
      } else if (atomStart) {
        out += '\\*';
        atomStart = false;
      } else out += '*';
      i += 1;
      continue;
    }
    if (c === '.') {
      out += '.';
      i += 1;
      atomStart = false;
      continue;
    }
    if (flavor === 'ere') {
      if (c === '(') {
        depth += 1;
        out += '(';
        i += 1;
        atomStart = true;
        continue;
      }
      if (c === ')') {
        if (depth === 0) return { ok: false, reason: 'Unmatched ) or \\)', syntax: true };
        depth -= 1;
        out += ')';
        i += 1;
        atomStart = false;
        continue;
      }
      if (c === '|') {
        out += '|';
        i += 1;
        atomStart = true;
        continue;
      }
      if (c === '+' || c === '?') {
        if (atomStart) return { ok: false, reason: 'Invalid preceding regular expression', syntax: true };
        out += c;
        i += 1;
        continue;
      }
      if (c === '{') {
        const close = pattern.indexOf('}', i);
        if (close !== -1 && /^\d+(,\d*)?$/.test(pattern.slice(i + 1, close))) {
          out += pattern.slice(i, close + 1);
          i = close + 1;
          continue;
        }
      }
    }
    out += escapeJs(c);
    i += 1;
    atomStart = false;
  }
  if (depth !== 0) return { ok: false, reason: 'Unmatched ( or \\(', syntax: true };
  try {
    return { ok: true, regex: new RegExp(out, flags), warnings };
  } catch {
    return { ok: false, reason: 'Invalid regular expression', syntax: true };
  }
}

/** Escape a literal string for a JavaScript RegExp. */
export function literalRegex(text: string, ignoreCase: boolean): RegExp {
  return new RegExp([...text].map(escapeJs).join(''), ignoreCase ? 'i' : '');
}

/** Number of non-overlapping matches in a line. */
export function countMatches(regex: RegExp, line: string): number {
  const g = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
  let n = 0;
  let m: RegExpExecArray | null;
  while ((m = g.exec(line)) !== null && n < 10_000) {
    n += 1;
    if (m[0] === '') g.lastIndex += 1;
  }
  return n;
}

// ───────────────────────────── The world tick for followed logs ─────────────────────────────

/**
 * Lines that "arrive" in a log while it is followed (tail -f, Get-Content -Wait). Time does not pass
 * in the simulator: following a log advances the world by one deterministic tick, once per session.
 * `rotate`: the logger rotates the file first (renames it to NAME.1 and starts a new NAME), so only a
 * follower that reopens the file by name (tail -F) sees the new lines.
 */
export interface LogGrowth {
  readonly lines: readonly string[];
  readonly rotate?: boolean;
}

export const LOG_GROWTH: Readonly<Record<string, LogGrowth>> = {
  'app.log': { lines: ['2025-06-15 09:00:04 INFO  request id=4821 GET /orders 200', '2025-06-15 09:00:05 ERROR payment gateway timeout (order 1042)', '2025-06-15 09:00:06 INFO  retry scheduled for order 1042'] },
  'live.log': { lines: ['2025-06-15 09:00:04 INFO  worker heartbeat', '2025-06-15 09:00:05 WARN  queue length 120 (limit 100)', '2025-06-15 09:00:06 ERROR worker crashed: out of memory'] },
  'error.log': {
    rotate: true,
    lines: ['2025/06/15 09:00:05 [error] 813#813: *42 upstream timed out while reading response header from upstream, client: 203.0.113.25, server: lab.example'],
  },
  'system.log': {
    rotate: true,
    lines: ['Jun 15 09:00:05 lab backupd[401]: Backup failed: destination disk not found'],
  },
};

export interface TickResult {
  /** Text appended to the followed name (what a follower by name sees). */
  readonly appended: string;
  readonly rotated: boolean;
}

/**
 * Apply the tick to the followed file at `absPath` once: append (or rotate, then write) the growth lines.
 * Returns null when the file has no growth or already grew.
 */
export function tickLog(run: Run, absPath: string): TickResult | null {
  const style = run.vfs.style;
  const name = baseName(absPath, style);
  const growth = LOG_GROWTH[name];
  if (!growth) return null;
  const text = joinLines(growth.lines);
  const found = lookup(run.vfs, absPath);
  if (!found || found.node.kind !== 'file') return null;
  if (found.node.content.includes(growth.lines[0] ?? '\u0000')) return null;
  if (growth.rotate) {
    const rotatedPath = `${found.canonicalPath}.1`;
    if (lookup(run.vfs, rotatedPath)) return null;
    const old = found.node.content;
    const removed = removeNode(run.vfs, found.canonicalPath);
    if (!removed.ok) return null;
    let vfs = removed.vfs;
    const moved = writeFile(vfs, rotatedPath, old, { ...(found.node.meta ?? {}) });
    if (!moved.ok) return null;
    vfs = moved.vfs;
    const fresh = writeFile(vfs, found.canonicalPath, text, { ...(found.node.meta ?? {}), mtime: run.now });
    if (!fresh.ok) return null;
    run.vfs = fresh.vfs;
    run.emit({ type: 'fs-changed', created: [rotatedPath], modified: [found.canonicalPath] });
    return { appended: text, rotated: true };
  }
  const appended = putFile(run.vfs, found.canonicalPath, text, { append: true, now: run.now });
  if (!appended.ok) return null;
  run.vfs = appended.vfs;
  run.emit({ type: 'fs-changed', created: [], modified: [found.canonicalPath] });
  return { appended: text, rotated: false };
}
