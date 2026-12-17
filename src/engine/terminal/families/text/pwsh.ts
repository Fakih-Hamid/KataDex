/**
 * Text family, PowerShell 7.4: the object pipeline. Cmdlets emit objects (`run.outObjects`) that travel
 * through `|` and are formatted only at the host or in a file, with PowerShell's default views (strings
 * one per line, objects with up to four properties as a table, more as a list; numbers right-aligned).
 */
import type { Run } from '../../exec.ts';
import { matchParam } from '../../profiles/pwsh-common.ts';
import type { CommandDef } from '../../profiles/profile.ts';
import type { PsObject } from '../../pwsh-objects.ts';
import type { SearchFileResult, WordToken } from '../../types.ts';
import { baseName, joinPath, lookup, parentPath, sortNtfs, splitLines } from '../../vfs.ts';
import type { PwshDialect } from '../types.ts';
import { fcRun } from './cmd.ts';
import { runPager } from './pager.ts';
import {
  applyOperator,
  asText,
  cultureCompare,
  display,
  dotnetRegex,
  enumerate,
  evaluate,
  fromPs,
  isRich,
  parseBlock,
  propOf,
  psCompare,
  PsRuntimeError,
  PsUnsupported,
  dateFormat,
  dateLong,
  psDate,
  rich,
  runBlock,
  stringForm,
  toNumber,
  toPs,
  truthy,
  typeNameOf,
  wildcardRegex,
  type PsExpr,
  type Rich,
  type V,
} from './psexpr.ts';
import { joinLines, literalRegex, mayWrite, tickLog, writeText } from './shared.ts';

// ───────────────────────────── Parameter binding with comma lists and script blocks ─────────────────────────────

interface Arg {
  readonly tok: WordToken;
  /** Comma-separated items (`Name, Id` or `'a','b'`). */
  readonly items: string[];
  readonly block: boolean;
}

interface Bound {
  readonly values: Readonly<Record<string, Arg>>;
  readonly switches: ReadonlySet<string>;
  /** `-Switch:$false` forms. */
  readonly off: ReadonlySet<string>;
}

interface Spec {
  readonly named: readonly string[];
  readonly positional: readonly string[];
  readonly switches: readonly string[];
  /** Alternative names (`Head` for TotalCount). */
  readonly aliases?: Readonly<Record<string, string>>;
}

function splitItems(tok: WordToken): string[] {
  if (tok.scriptBlock) return [tok.value];
  // An evaluated expression (`(Get-Content a)`): its elements.
  if (tok.psValue !== undefined) return enumerate(tok.psValue as V).map(stringForm);
  if (tok.parts && tok.parts.length > 1) {
    const items: string[] = [''];
    for (const p of tok.parts) {
      if (p.kind === 'text' && p.quote === 'none') {
        const pieces = p.text.split(',');
        items[items.length - 1] += pieces[0] ?? '';
        for (const piece of pieces.slice(1)) items.push(piece);
      } else items[items.length - 1] += p.kind === 'text' ? p.text : p.raw;
    }
    return items.map((s) => s.trim()).filter((s) => s !== '');
  }
  if (tok.quoted) return [tok.value];
  return tok.value.split(',').map((s) => s.trim()).filter((s) => s !== '');
}

/** Merge `a,` `b` and `a` `,b` into one list argument. */
function mergeLists(args: readonly WordToken[]): Arg[] {
  const out: Arg[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i]!;
    let items = splitItems(tok);
    let last = tok;
    while ((!last.quoted || (last.parts?.length ?? 0) > 1) && last.value.endsWith(',') && args[i + 1]) {
      i += 1;
      last = args[i]!;
      items = [...items, ...splitItems(last)];
    }
    while (args[i + 1] && !args[i + 1]!.quoted && args[i + 1]!.value.startsWith(',')) {
      i += 1;
      items = [...items, ...splitItems(args[i]!)];
    }
    out.push({ tok, items, block: tok.scriptBlock === true });
  }
  return out;
}

function bind(cmdlet: string, args: readonly WordToken[], spec: Spec, run: Run): Bound | null {
  const merged = mergeLists(args);
  const values: Record<string, Arg> = {};
  const switches = new Set<string>();
  const off = new Set<string>();
  const positional: Arg[] = [];
  const all = [...spec.named, ...spec.switches, ...Object.keys(spec.aliases ?? {})];
  for (let i = 0; i < merged.length; i += 1) {
    const a = merged[i]!;
    if (!a.tok.quoted && !a.block && /^-[A-Za-z]/.test(a.tok.value)) {
      const [rawName = '', inline] = a.tok.value.slice(1).split(':', 2);
      let match = matchParam(rawName, all);
      if (match !== undefined && match !== 'ambiguous' && spec.aliases?.[match]) match = spec.aliases[match];
      if (match === undefined) {
        run.err(`${cmdlet}: A parameter cannot be found that matches parameter name '${rawName}'.\n`);
        run.error('unknown-parameter', `${cmdlet}: unknown parameter -${rawName}`);
        run.status = 1;
        return null;
      }
      if (match === 'ambiguous') {
        run.err(`${cmdlet}: Parameter cannot be processed because the parameter name '${rawName}' is ambiguous.\n`);
        run.error('unknown-parameter', `${cmdlet}: ambiguous parameter -${rawName}`);
        run.status = 1;
        return null;
      }
      if (spec.switches.includes(match)) {
        if (inline !== undefined && /^\$?false$/i.test(inline)) off.add(match);
        else switches.add(match);
        continue;
      }
      if (inline !== undefined && inline !== '') {
        values[match] = { tok: { ...a.tok, value: inline }, items: inline.split(','), block: false };
        continue;
      }
      const next = merged[i + 1];
      if (!next || (!next.tok.quoted && !next.block && /^-[A-Za-z]/.test(next.tok.value))) {
        run.err(`${cmdlet}: Missing an argument for parameter '${match}'. Specify a parameter of type '${typeFor(match)}' and try again.\n`);
        run.error('unknown-parameter', `${cmdlet}: missing argument for -${match}`);
        run.status = 1;
        return null;
      }
      values[match] = next;
      i += 1;
      continue;
    }
    positional.push(a);
  }
  const free = spec.positional.filter((p) => !(p in values));
  for (const a of positional) {
    const slot = free.shift();
    if (!slot) {
      run.err(`${cmdlet}: A positional parameter cannot be found that accepts argument '${a.items.join(', ') || a.tok.value}'.\n`);
      run.error('too-many-arguments', `${cmdlet}: unexpected positional argument ${a.tok.value}`);
      run.status = 1;
      return null;
    }
    values[slot] = a;
  }
  return { values, switches, off };
}

function typeFor(param: string): string {
  if (/^(First|Last|Skip|SkipLast|TotalCount|Tail|Top|Bottom|Index|Depth|Width|ReadCount|SyncWindow)$/.test(param)) return 'System.Int32';
  if (/^(Property|Pattern|Path|LiteralPath|ExcludeProperty|Header)$/.test(param)) return 'System.String[]';
  if (/^(FilterScript|Process|Begin|End)$/.test(param)) return 'System.Management.Automation.ScriptBlock';
  if (/^(InputObject|ReferenceObject|DifferenceObject|Value)$/.test(param)) return 'System.Object';
  return 'System.String';
}

function intParam(cmdlet: string, param: string, arg: Arg | undefined, run: Run): number | null | undefined {
  if (!arg) return undefined;
  const n = toNumber(arg.tok.value);
  if (n === null || !Number.isInteger(n)) {
    run.err(`${cmdlet}: Cannot bind parameter '${param}'. Cannot convert value "${arg.tok.value}" to type "System.Int32". Error: "The input string '${arg.tok.value}' was not in a correct format."\n`);
    run.error('usage', `${cmdlet}: bad -${param}`);
    run.status = 1;
    return null;
  }
  return n;
}

// ───────────────────────────── Input and output ─────────────────────────────

/** Pipeline input as values (objects, or text lines from a native command). */
function inputValues(run: Run): V[] | null {
  if (run.inputObjects) return run.inputObjects.map(fromPs);
  if (run.stdin === null) return null;
  return splitLines(run.stdin);
}

/** The core Get-ChildItem prints a formatted table into the pipe instead of FileInfo objects. */
function textTableInput(run: Run): boolean {
  return run.inputObjects === null && run.stdin !== null && /^\s*Directory: /m.test(run.stdin) && /Mode\s+LastWriteTime/.test(run.stdin);
}

function rejectTableText(run: Run, cmdlet: string): boolean {
  if (!textTableInput(run)) return false;
  run.unsupported(`Get-ChildItem passes its table as text, not FileInfo objects, in the simulator, so ${cmdlet} cannot read their properties yet.`);
  return true;
}

function isPipeOut(run: Run): boolean {
  return run.stdout.kind === 'buffer' && run.pipeTarget === run.stdout.id;
}

function isNumeric(v: V): boolean {
  return typeof v === 'number';
}

/** Render a table (PowerShell's default table view): numbers right-aligned, a blank line before and after. */
export function renderTable(rows: readonly Rich[], props: readonly string[]): string {
  if (rows.length === 0) return '';
  const cols = props.map((p) => {
    const cells = rows.map((r) => propOf(r, p));
    const right = cells.some((c) => c !== null) && cells.every((c) => c === null || isNumeric(c));
    const text = cells.map((c) => display(c));
    const width = Math.max(p.length, ...text.map((t) => t.length));
    return { p, right, text, width };
  });
  // Fit 80 columns: shrink the last column with an ellipsis.
  const total = cols.reduce((s, c) => s + c.width, 0) + cols.length - 1;
  const last = cols[cols.length - 1];
  if (last && total > 80) last.width = Math.max(last.p.length, last.width - (total - 80));
  const cell = (s: string, c: (typeof cols)[number], isLast: boolean) => {
    let t = s.length > c.width ? `${s.slice(0, Math.max(0, c.width - 1))}…` : s;
    if (c.right) t = t.padStart(c.width);
    else if (!isLast) t = t.padEnd(c.width);
    return t;
  };
  const line = (vals: string[]) => vals.map((v, i) => cell(v, cols[i]!, i === cols.length - 1)).join(' ').trimEnd();
  const header = line(cols.map((c) => c.p));
  const rule = line(cols.map((c) => '-'.repeat(c.p.length)));
  const body = rows.map((_, r) => line(cols.map((c) => c.text[r] ?? '')));
  return `\n${header}\n${rule}\n${body.join('\n')}\n\n`;
}

export function renderList(rows: readonly Rich[], props?: readonly string[]): string {
  if (rows.length === 0) return '';
  const blocks = rows.map((r) => {
    const keys = props ?? r.order;
    const w = Math.max(...keys.map((k) => k.length));
    // Multi-line values continue under the first one, aligned after `Name : `.
    return keys.map((k) => `${k.padEnd(w)} : ${display(propOf(r, k)).split('\n').join(`\n${' '.repeat(w + 3)}`)}`.trimEnd()).join('\n');
  });
  return `\n${blocks.join('\n\n')}\n\n`;
}

const LIST_TYPES = new Set(['Microsoft.PowerShell.Commands.GenericMeasureInfo']);
const MATCH_INFO = 'Microsoft.PowerShell.Commands.MatchInfo';

/** Default formatting of values at the host or in a file. */
/** Default table views of the shared object types (as their own cmdlets print them), kept after filtering. */
/** Get-ChildItem's view: one table per folder (`    Directory: …`), dates in en-US short form. */
function itemView(rows: readonly Rich[]): string {
  const header = 'Mode                 LastWriteTime         Length Name\n----                 -------------         ------ ----\n';
  const row = (r: Rich) => {
    const iso = asText(r.props['LastWriteTime'] ?? '');
    const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(iso);
    const h = Number(m?.[4] ?? 0);
    const date = m ? `${Number(m[2])}/${Number(m[3])}/${m[1]}` : iso;
    const time = m ? `${h % 12 === 0 ? 12 : h % 12}:${m[5]} ${h < 12 ? 'AM' : 'PM'}` : '';
    const lwt = `${date.padStart(10)}  ${time.padStart(8)}`;
    const length = r.props['Length'] === null || r.props['Length'] === undefined ? '' : display(r.props['Length']);
    return `${asText(r.props['Mode'] ?? '').padEnd(7)} ${lwt.padStart(26)} ${length.padStart(14)} ${asText(r.props['Name'] ?? '')}`;
  };
  const dirOf = (r: Rich) => {
    const full = asText(r.props['FullName'] ?? '');
    const i = full.lastIndexOf('\\');
    return i <= 2 ? full.slice(0, i + 1) : full.slice(0, i);
  };
  let out = '';
  let i = 0;
  while (i < rows.length) {
    const dir = dirOf(rows[i]!);
    const group: Rich[] = [];
    while (i < rows.length && dirOf(rows[i]!) === dir) group.push(rows[i++]!);
    out += `\n    Directory: ${dir}\n\n${header}${group.map(row).join('\n')}\n`;
  }
  return `${out}\n`;
}

const TYPE_VIEWS: Readonly<Record<string, { props: readonly string[]; render: (rows: readonly Rich[]) => string }>> = {
  'System.IO.FileInfo': { props: ['Mode', 'LastWriteTime', 'Length', 'Name', 'FullName'], render: itemView },
  'System.IO.DirectoryInfo': { props: ['Mode', 'LastWriteTime', 'Length', 'Name', 'FullName'], render: itemView },
  'System.Diagnostics.Process': {
    props: ['NPM', 'PM', 'WS', 'CPU', 'Id', 'SI', 'ProcessName'],
    render: (rows) => {
      const n = (r: Rich, k: string) => Number(r.props[k] ?? 0);
      const head = ' NPM(K)    PM(M)      WS(M)     CPU(s)      Id  SI ProcessName\n ------    -----      -----     ------      --  -- -----------\n';
      const body = rows.map((r) => `${String(Math.round(n(r, 'NPM') / 1024)).padStart(7)} ${(n(r, 'PM') / 1048576).toFixed(2).padStart(8)} ${(n(r, 'WS') / 1048576).toFixed(2).padStart(10)} ${n(r, 'CPU').toFixed(2).padStart(10)} ${String(n(r, 'Id')).padStart(7)} ${String(n(r, 'SI')).padStart(3)} ${display(r.props['ProcessName'] ?? '')}`);
      return `\n${head}${body.join('\n')}\n\n`;
    },
  },
  'System.ServiceProcess.ServiceController': {
    props: ['Status', 'Name', 'DisplayName'],
    render: (rows) => `\nStatus   Name               DisplayName\n------   ----               -----------\n${rows.map((r) => `${display(r.props['Status'] ?? '').padEnd(8)} ${display(r.props['Name'] ?? '').padEnd(18)} ${display(r.props['DisplayName'] ?? '')}`).join('\n')}\n\n`,
  },
};

export function formatValues(values: readonly V[]): string {
  if (values.length === 0) return '';
  let out = '';
  let i = 0;
  while (i < values.length) {
    const v = values[i]!;
    if (!isRich(v)) {
      const lines: string[] = [];
      while (i < values.length && !isRich(values[i]!)) {
        lines.push(asText(values[i]!));
        i += 1;
      }
      out += joinLines(lines);
      continue;
    }
    const group: Rich[] = [];
    const item = (t: string) => t === 'System.IO.FileInfo' || t === 'System.IO.DirectoryInfo';
    while (i < values.length && isRich(values[i]!) && ((values[i] as Rich).typeName === v.typeName || (item(v.typeName) && item((values[i] as Rich).typeName)))) group.push(values[i++] as Rich);
    if (v.typeName === MATCH_INFO) {
      out += `\n${group.map((m) => matchText(m)).join('\n')}\n\n`;
      continue;
    }
    if (v.typeName === 'System.DateTime') {
      out += `\n${group.map((d) => dateLong(String(d.props['Iso'] ?? ''))).join('\n')}\n\n`;
      continue;
    }
    if (/Hashtable$|PSVersionHashTable$/.test(v.typeName)) {
      for (const h of group) {
        const width = Math.max(30, ...h.order.map((k) => k.length));
        out += `\nName${' '.repeat(width - 3)}Value\n----${' '.repeat(width - 3)}-----\n${h.order.map((k) => `${k.padEnd(width)} ${display(h.props[k] ?? null)}`.trimEnd()).join('\n')}\n\n`;
      }
      continue;
    }
    if (v.typeName === 'KataDex.FormatText') {
      out += group.map((g) => display(g.props['Text'] ?? '')).join('');
      continue;
    }
    const view = TYPE_VIEWS[v.typeName];
    if (view && group.every((g) => view.props.every((k) => k in g.props))) {
      out += view.render(group);
      continue;
    }
    const props = v.order;
    out += LIST_TYPES.has(v.typeName) || props.length > 4 ? renderList(group) : renderTable(group, props);
  }
  return out;
}

function matchText(m: Rich): string {
  const path = display(m.props['RelativePath'] ?? null);
  const line = display(m.props['Line'] ?? null);
  if (path === '' || path === 'InputStream') return line;
  return `${path}:${display(m.props['LineNumber'] ?? null)}:${line}`;
}

function emit(run: Run, values: readonly V[]): void {
  const flat = values.flatMap((v) => (Array.isArray(v) ? v : [v])).filter((v) => v !== null);
  run.outObjects(flat.map(toPs), (objs) => formatValues(objs.map(fromPs)));
}

/** Non-terminating error in ConciseView. */
function psError(run: Run, cmdlet: string, message: string, code: 'no-such-path' | 'usage' | 'invalid-option' | 'permission-denied' = 'usage'): void {
  run.err(`${cmdlet}: ${message}\n`);
  run.error(code, `${cmdlet}: ${message}`);
  run.status = 1;
}

function guard(run: Run, cmdlet: string, fn: () => void): void {
  try {
    fn();
  } catch (e) {
    if (e instanceof PsUnsupported) {
      run.unsupported(e.message);
      return;
    }
    if (e instanceof PsRuntimeError) {
      if (e.message === 'redirect') {
        run.unsupported('> inside a script block is a redirection, not a comparison: use -gt. Redirections inside script blocks are not simulated.');
        return;
      }
      psError(run, cmdlet, e.message);
      return;
    }
    throw e;
  }
}

function ctxFor(run: Run, item: V) {
  return { item, getVar: (name: string) => run.getVar(name) };
}

function block(arg: Arg): PsExpr[] {
  return parseBlock(arg.tok.value);
}

// ───────────────────────────── Paths ─────────────────────────────

/** Resolve a -Path value with wildcards in any segment (PowerShell provider paths). */
function resolveWild(run: Run, text: string): string[] {
  if (!/[*?[]/.test(text)) {
    const abs = run.resolve(text);
    return abs === undefined || !lookup(run.vfs, abs) ? [] : [abs];
  }
  const abs = run.resolve(text);
  if (abs === undefined) return [];
  const style = run.vfs.style;
  const segs = abs.split(/[\\/]/).filter((s) => s !== '');
  const start = style === 'windows' ? 1 : 0;
  let current = [style === 'windows' ? (segs[0] ?? 'C:') + '\\' : '/'];
  for (let k = start; k < segs.length; k += 1) {
    const seg = segs[k] ?? '';
    const next: string[] = [];
    for (const dir of current) {
      const node = lookup(run.vfs, dir);
      if (!node || node.node.kind !== 'dir') continue;
      if (/[*?[]/.test(seg)) {
        const re = wildcardRegex(seg, false);
        for (const name of sortNtfs(node.node.children.map((c) => c.name))) if (re.test(name)) next.push(joinPath(node.canonicalPath, name, style));
      } else next.push(joinPath(node.canonicalPath, seg, style));
    }
    current = next;
  }
  return current.filter((p) => lookup(run.vfs, p) !== undefined);
}

function relativeTo(run: Run, abs: string): string {
  const cwd = run.cwd.endsWith('\\') ? run.cwd : `${run.cwd}\\`;
  return abs.toLowerCase().startsWith(cwd.toLowerCase()) ? abs.slice(cwd.length) : abs;
}

/**
 * The file behind a FileInfo object. Items carry FullName when the producer sets it; otherwise (the
 * listing view of Get-ChildItem) the name and length are matched under the current folder.
 */
function fileOfItem(run: Run, item: Rich): { path: string; content: string } | null {
  const full = propOf(item, 'FullName');
  if (typeof full === 'string' && full !== '') {
    const node = lookup(run.vfs, full);
    return node && node.node.kind === 'file' ? { path: node.canonicalPath, content: node.node.content } : null;
  }
  const name = propOf(item, 'Name');
  if (typeof name !== 'string') return null;
  const length = propOf(item, 'Length');
  const found: { path: string; content: string }[] = [];
  const walk = (dir: string, depth: number) => {
    const node = lookup(run.vfs, dir);
    if (!node || node.node.kind !== 'dir' || depth > 12) return;
    for (const child of node.node.children) {
      const p = joinPath(node.canonicalPath, child.name, run.vfs.style);
      if (child.kind === 'file' && child.name.toLowerCase() === name.toLowerCase()) found.push({ path: p, content: child.content });
      else if (child.kind === 'dir') walk(p, depth + 1);
    }
  };
  walk(run.cwd, 0);
  const sized = found.filter((f) => typeof length !== 'number' || new TextEncoder().encode(f.content).length === length);
  return sized[0] ?? found[0] ?? null;
}

/** A property of a pipeline item; FileInfo objects of the listing view get their FullName from the file system. */
function itemProperty(run: Run, v: V, prop: string): V {
  const value = propOf(v, prop);
  if (value === null && /^(fullname|pspath)$/i.test(prop) && isRich(v) && /FileInfo$/.test(v.typeName)) return fileOfItem(run, v)?.path ?? null;
  return value;
}

/** Read a file for a cmdlet, reporting PowerShell's errors. */
function readFile(run: Run, cmdlet: string, text: string): { path: string; content: string } | null {
  const abs = run.resolve(text);
  if (abs === undefined) {
    psError(run, cmdlet, `Cannot find drive. A drive with the name '${(/^([A-Za-z]):/.exec(text)?.[1] ?? 'C').toUpperCase()}' does not exist.`, 'no-such-path');
    return null;
  }
  const found = lookup(run.vfs, abs);
  if (!found) {
    psError(run, cmdlet, `Cannot find path '${abs}' because it does not exist.`, 'no-such-path');
    return null;
  }
  if (found.node.kind !== 'file') {
    run.err(`${cmdlet}: Access to the path '${found.canonicalPath}' is denied.\n`);
    run.error('is-a-directory', `${cmdlet}: ${text} is a directory`);
    run.status = 1;
    return null;
  }
  return { path: found.canonicalPath, content: found.node.content };
}

// ───────────────────────────── Get-Content ─────────────────────────────

const getContent: CommandDef = {
  meta: { name: 'Get-Content', kind: 'cmdlet', verification: 'partial-simulation', aliases: ['cat', 'type', 'gc'], omitted: ['-Encoding, -Delimiter, -ReadCount, -Stream', 'the interactive prompt for a missing -Path'] },
  pathArgs: (args) => args.filter((a) => a.quoted || !a.value.startsWith('-')),
  run(args, run) {
    const b = bind('Get-Content', args, { named: ['Path', 'LiteralPath', 'TotalCount', 'Tail', 'Encoding', 'ReadCount', 'Delimiter'], positional: ['Path'], switches: ['Raw', 'Wait', 'Force'], aliases: { Head: 'TotalCount', First: 'TotalCount', Last: 'Tail' } }, run);
    if (!b) return;
    const pathArg = b.values['Path'] ?? b.values['LiteralPath'];
    if (!pathArg) {
      run.unsupported('Get-Content without a path asks interactively: "Supply values for the following parameters: Path[0]:". Interactive prompts are not simulated; give the file name.');
      return;
    }
    if (b.values['Delimiter'] || b.values['ReadCount']) {
      run.unsupported('Get-Content -Delimiter and -ReadCount are not simulated yet.');
      return;
    }
    const total = intParam('Get-Content', 'TotalCount', b.values['TotalCount'], run);
    const tail = intParam('Get-Content', 'Tail', b.values['Tail'], run);
    if (total === null || tail === null) return;
    const raw = b.switches.has('Raw');
    const out: V[] = [];
    const files: { path: string; lines: number }[] = [];
    for (const item of pathArg.items) {
      const paths = b.values['LiteralPath'] ? [run.resolve(item) ?? item] : resolveWild(run, item);
      if (paths.length === 0) {
        const abs = run.resolve(item);
        psError(run, 'Get-Content', `Cannot find path '${abs ?? item}' because it does not exist.`, 'no-such-path');
        continue;
      }
      for (const p of paths) {
        const f = readFile(run, 'Get-Content', p);
        if (!f) continue;
        let lines = splitLines(f.content);
        if (total !== undefined) lines = lines.slice(0, total);
        if (tail !== undefined) lines = tail === 0 ? [] : lines.slice(-tail);
        if (raw) out.push(total === undefined && tail === undefined ? f.content : joinLines(lines));
        else out.push(...lines);
        files.push({ path: f.path, lines: lines.length });
        if (total === undefined && tail === undefined) run.emit({ type: 'file-read', path: f.path, lineCount: lines.length });
      }
    }
    emit(run, raw ? out.map((s) => (typeof s === 'string' && s.endsWith('\n') ? s.slice(0, -1) : s)) : out);
    if (b.switches.has('Wait') && files.length > 0) {
      for (const f of files) {
        const tick = tickLog(run, f.path);
        if (tick && !tick.rotated) emit(run, splitLines(tick.appended));
      }
      run.keepRunning({ name: 'pwsh', command: ['Get-Content', ...args.map((a) => a.raw)].join(' ') });
    }
  },
};

// ───────────────────────────── Select-String ─────────────────────────────

const selectString: CommandDef = {
  meta: {
    name: 'Select-String',
    kind: 'cmdlet',
    verification: 'partial-simulation',
    aliases: ['sls'],
    omitted: ['-Context, -Encoding, -Include/-Exclude', 'PSStyle highlighting of the matched text', '.NET regex beyond the JavaScript-compatible subset'],
  },
  pathArgs: (args) => {
    const paths: WordToken[] = [];
    let positional = 0;
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (!arg) break;
      if (!arg.quoted && /^-[A-Za-z]/.test(arg.value)) {
        const lower = arg.value.slice(1).toLowerCase();
        const next = args[i + 1];
        if ('path'.startsWith(lower) && lower.length >= 2 && next) {
          paths.push(next);
          i += 1;
        } else if (('pattern'.startsWith(lower) && lower.length >= 3) || 'context'.startsWith(lower) || 'encoding'.startsWith(lower)) i += 1;
        continue;
      }
      positional += 1;
      if (positional >= 2) paths.push(arg);
    }
    return paths;
  },
  run(args, run) {
    guard(run, 'Select-String', () => {
      const b = bind('Select-String', args, { named: ['Pattern', 'Path', 'LiteralPath', 'InputObject', 'Context', 'Encoding', 'Include', 'Exclude'], positional: ['Pattern', 'Path'], switches: ['CaseSensitive', 'SimpleMatch', 'AllMatches', 'NotMatch', 'Quiet', 'List', 'Raw', 'NoEmphasis'] }, run);
      if (!b) return;
      if (b.values['Context'] || b.values['Encoding'] || b.values['Include'] || b.values['Exclude']) {
        run.unsupported('Select-String -Context / -Encoding / -Include / -Exclude are not simulated yet.');
        return;
      }
      const patArg = b.values['Pattern'];
      if (!patArg) {
        run.unsupported('Select-String without -Pattern asks interactively ("Supply values for the following parameters: Pattern[0]:"). Interactive prompts are not simulated; give the pattern.');
        return;
      }
      const cs = b.switches.has('CaseSensitive');
      const invert = b.switches.has('NotMatch');
      const regexes = patArg.items.map((p) => (b.switches.has('SimpleMatch') ? literalRegex(p, !cs) : dotnetRegex(p, cs)));
      interface Src {
        label: string;
        path: string;
        lines: string[];
        stream: boolean;
      }
      const sources: Src[] = [];
      const pathArg = b.values['Path'] ?? b.values['LiteralPath'];
      if (pathArg) {
        for (const item of pathArg.items) {
          const paths = resolveWild(run, item);
          if (paths.length === 0) {
            const abs = run.resolve(item);
            psError(run, 'Select-String', `Cannot find path '${abs ?? item}' because it does not exist.`, 'no-such-path');
            continue;
          }
          for (const p of paths) {
            const node = lookup(run.vfs, p);
            if (!node) continue;
            if (node.node.kind === 'dir') {
              if (paths.length === 1 && !/[*?[]/.test(item)) {
                run.err(`Select-String: The file ${node.canonicalPath} cannot be read: Access to the path '${node.canonicalPath}' is denied.\n`);
                run.status = 1;
              }
              continue;
            }
            if (node.node.kind !== 'file') continue;
            const label = /[*?[]/.test(item) || pathArg.items.length > 1 ? relativeTo(run, node.canonicalPath) : item;
            sources.push({ label, path: node.canonicalPath, lines: splitLines(node.node.content), stream: false });
          }
        }
      } else {
        if (rejectTableText(run, 'Select-String')) return;
        const input = b.values['InputObject'] ? [b.values['InputObject'].tok.value] : inputValues(run);
        if (input === null) {
          run.unsupported('Select-String without -Path reads pipeline input. Pipe text or files into it, or add -Path FILE.');
          return;
        }
        const stream: string[] = [];
        for (const v of input) {
          if (isRich(v) && /FileInfo|DirectoryInfo/.test(v.typeName)) {
            const file = fileOfItem(run, v);
            if (file) sources.push({ label: relativeTo(run, file.path), path: file.path, lines: splitLines(file.content), stream: false });
            continue;
          }
          stream.push(asText(v));
        }
        if (stream.length > 0) sources.unshift({ label: 'InputStream', path: 'InputStream', lines: stream, stream: true });
      }
      const results: SearchFileResult[] = [];
      const out: V[] = [];
      let quietHit = false;
      for (const s of sources) {
        const matched: number[] = [];
        let occurrences = 0;
        s.lines.forEach((line, index) => {
          const hit = regexes.some((re) => re.test(line));
          for (const re of regexes) {
            const g = new RegExp(re.source, `${re.flags}g`);
            occurrences += (line.match(g) ?? []).length;
          }
          if (hit === invert) return;
          if (b.switches.has('List') && matched.length > 0) return;
          matched.push(index + 1);
          quietHit = true;
          if (b.switches.has('Raw')) out.push(line);
          else out.push(rich(MATCH_INFO, { IgnoreCase: !cs, LineNumber: index + 1, Line: line, Filename: s.stream ? 'InputStream' : baseName(s.path, 'windows'), Path: s.stream ? 'InputStream' : s.path, Pattern: patArg.items[0] ?? '', RelativePath: s.stream ? 'InputStream' : s.label }, ['IgnoreCase', 'LineNumber', 'Line', 'Filename', 'Path', 'Pattern', 'RelativePath']));
        });
        results.push({ path: s.path, matchedLines: matched, occurrences, totalLines: s.lines.length });
      }
      if (b.switches.has('Quiet')) emit(run, [quietHit]);
      else emit(run, out);
      if (sources.length > 0) run.emit({ type: 'search', pattern: patArg.items.join('|'), ignoreCase: !cs, invert, countOnly: false, files: results });
      if (!quietHit && sources.length > 0) run.error('no-match', 'Select-String: no line matched');
    });
  },
};

// ───────────────────────────── Measure-Object ─────────────────────────────

const measureObject: CommandDef = {
  meta: { name: 'Measure-Object', kind: 'cmdlet', verification: 'partial-simulation', aliases: ['measure'], omitted: ['-AllStats beyond Count/Sum/Average/Maximum/Minimum/StandardDeviation', '-IgnoreWhiteSpace'] },
  pathArgs: () => [],
  run(args, run) {
    guard(run, 'Measure-Object', () => {
      const b = bind('Measure-Object', args, { named: ['Property', 'InputObject'], positional: ['Property'], switches: ['Sum', 'Average', 'Maximum', 'Minimum', 'StandardDeviation', 'AllStats', 'Line', 'Word', 'Character', 'IgnoreWhiteSpace'] }, run);
      if (!b) return;
      if (rejectTableText(run, 'Measure-Object')) return;
      const input = inputValues(run) ?? [];
      const sw = b.switches;
      if (sw.has('Line') || sw.has('Word') || sw.has('Character')) {
        let lines = 0;
        let words = 0;
        let chars = 0;
        for (const v of input) {
          const t = asText(v);
          lines += t.split('\n').filter((l) => l.trim() !== '').length;
          words += t.split(/\s+/).filter((w) => w !== '').length;
          chars += t.length;
        }
        emit(run, [rich('Microsoft.PowerShell.Commands.TextMeasureInfo', { Lines: sw.has('Line') ? lines : null, Words: sw.has('Word') ? words : null, Characters: sw.has('Character') ? chars : null, Property: null })]);
        return;
      }
      const props = b.values['Property']?.items ?? [null];
      const out: V[] = [];
      for (const prop of props) {
        const vals = prop === null ? input : input.map((v) => propOf(v, prop));
        if (prop !== null && input.length > 0 && vals.every((v) => v === null)) {
          psError(run, 'Measure-Object', `The property "${prop}" cannot be found in the input for any objects.`);
          return;
        }
        const nums: number[] = [];
        const needNums = sw.has('Sum') || sw.has('Average') || sw.has('StandardDeviation') || sw.has('AllStats');
        for (const v of vals) {
          if (v === null) continue;
          const n = toNumber(Array.isArray(v) ? null : v);
          if (n === null && needNums) {
            psError(run, 'Measure-Object', `Input object "${asText(v)}" is not numeric.`);
            return;
          }
          if (n !== null) nums.push(n);
        }
        const all = sw.has('AllStats');
        const count = vals.filter((v) => v !== null).length;
        const sum = nums.reduce((s, n) => s + n, 0);
        const avg = nums.length > 0 ? sum / nums.length : null;
        const textVals = vals.filter((v): v is V => v !== null);
        const numericAll = textVals.every((v) => toNumber(Array.isArray(v) ? null : v) !== null);
        const max = (sw.has('Maximum') || all) && textVals.length > 0 ? (numericAll ? Math.max(...nums) : textVals.map(asText).sort(cultureCompare).pop() ?? null) : null;
        const min = (sw.has('Minimum') || all) && textVals.length > 0 ? (numericAll ? Math.min(...nums) : textVals.map(asText).sort(cultureCompare)[0] ?? null) : null;
        const sd = (sw.has('StandardDeviation') || all) && nums.length > 1 && avg !== null ? Math.sqrt(nums.reduce((s, n) => s + (n - avg) ** 2, 0) / (nums.length - 1)) : null;
        out.push(
          rich('Microsoft.PowerShell.Commands.GenericMeasureInfo', {
            Count: count,
            Average: sw.has('Average') || all ? avg : null,
            Sum: sw.has('Sum') || all ? round15(sum) : null,
            Maximum: max,
            Minimum: min,
            StandardDeviation: sd,
            Property: prop,
          }),
        );
      }
      emit(run, out);
    });
  },
};

/** .NET prints doubles with the shortest round-trip form, like JavaScript; trim binary noise of sums. */
function round15(n: number): number {
  return Number.isInteger(n) ? n : Number(n.toPrecision(15));
}

// ───────────────────────────── Sort-Object ─────────────────────────────

function sortKeyFns(arg: Arg | undefined): ((v: V) => V)[] {
  if (!arg) return [(v) => v];
  if (arg.block) {
    const stmts = block(arg);
    return [(v) => runBlock(stmts, { item: v, getVar: () => undefined })[0] ?? null];
  }
  return arg.items.map((p) => (v: V) => enumRank(v, p) ?? propOf(v, p));
}

/** .NET enums sort by their numeric value, not their name (Stopped = 1 comes before Running = 4). */
const ENUM_ORDER: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  'System.ServiceProcess.ServiceController': {
    status: ['', 'Stopped', 'StartPending', 'StopPending', 'Running', 'ContinuePending', 'PausePending', 'Paused'],
    starttype: ['Boot', 'System', 'Automatic', 'Manual', 'Disabled'],
  },
};

function enumRank(v: V, prop: string): number | undefined {
  if (!isRich(v)) return undefined;
  const order = ENUM_ORDER[v.typeName]?.[prop.toLowerCase()];
  if (!order) return undefined;
  const i = order.indexOf(asText(propOf(v, prop)));
  return i === -1 ? undefined : i;
}

function sortCompare(a: V, b: V, cs: boolean): number {
  if (a === null && b === null) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'number' || typeof b === 'number') {
    try {
      return psCompare(a, b, cs);
    } catch {
      return cultureCompare(asText(a), asText(b), cs);
    }
  }
  return cultureCompare(asText(a), asText(b), cs);
}

const sortObject: CommandDef = {
  meta: { name: 'Sort-Object', kind: 'cmdlet', verification: 'partial-simulation', aliases: ['sort'], omitted: ['calculated properties as hashtables', '-Culture', '-Stable (sorting is always stable here)'] },
  pathArgs: () => [],
  run(args, run) {
    guard(run, 'Sort-Object', () => {
      const b = bind('Sort-Object', args, { named: ['Property', 'Top', 'Bottom', 'Culture', 'InputObject'], positional: ['Property'], switches: ['Descending', 'Unique', 'CaseSensitive', 'Stable'] }, run);
      if (!b) return;
      if (rejectTableText(run, 'Sort-Object')) return;
      const input = inputValues(run) ?? [];
      const keys = sortKeyFns(b.values['Property']);
      const desc = b.switches.has('Descending');
      const cs = b.switches.has('CaseSensitive');
      const decorated = input.map((v, i) => ({ v, i, k: keys.map((f) => f(v)) }));
      decorated.sort((x, y) => {
        for (let k = 0; k < keys.length; k += 1) {
          const c = sortCompare(x.k[k] ?? null, y.k[k] ?? null, cs);
          if (c !== 0) return desc ? -c : c;
        }
        return x.i - y.i;
      });
      let out = decorated.map((d) => d.v);
      if (b.switches.has('Unique')) out = out.filter((v, i) => i === 0 || sortCompare(keys[0]!(out[i - 1] ?? null), keys[0]!(v), cs) !== 0);
      const top = intParam('Sort-Object', 'Top', b.values['Top'], run);
      const bottom = intParam('Sort-Object', 'Bottom', b.values['Bottom'], run);
      if (top === null || bottom === null) return;
      if (top !== undefined) out = out.slice(0, top);
      if (bottom !== undefined) out = out.slice(-bottom);
      emit(run, out);
    });
  },
};

// ───────────────────────────── Group-Object ─────────────────────────────

const groupObject: CommandDef = {
  meta: { name: 'Group-Object', kind: 'cmdlet', verification: 'partial-simulation', aliases: ['group'], omitted: ['-AsHashTable, -AsString', 'calculated properties as hashtables'] },
  pathArgs: () => [],
  run(args, run) {
    guard(run, 'Group-Object', () => {
      const b = bind('Group-Object', args, { named: ['Property', 'Culture', 'InputObject'], positional: ['Property'], switches: ['NoElement', 'CaseSensitive', 'AsHashTable', 'AsString'] }, run);
      if (!b) return;
      if (b.switches.has('AsHashTable')) {
        run.unsupported('Group-Object -AsHashTable is not simulated (hashtables are not covered).');
        return;
      }
      if (rejectTableText(run, 'Group-Object')) return;
      const input = inputValues(run) ?? [];
      const keys = sortKeyFns(b.values['Property']);
      const cs = b.switches.has('CaseSensitive');
      const groups: { name: string; items: V[] }[] = [];
      for (const v of input) {
        const name = keys.map((f) => asText(f(v))).join(', ');
        const g = groups.find((x) => (cs ? x.name === name : x.name.toLowerCase() === name.toLowerCase()));
        if (g) g.items.push(v);
        else groups.push({ name, items: [v] });
      }
      emit(
        run,
        groups.map((g) => (b.switches.has('NoElement') ? rich('Microsoft.PowerShell.Commands.GroupInfoNoElement', { Count: g.items.length, Name: g.name }) : rich('Microsoft.PowerShell.Commands.GroupInfo', { Count: g.items.length, Name: g.name, Group: g.items }))),
      );
    });
  },
};

// ───────────────────────────── Select-Object ─────────────────────────────

const selectObject: CommandDef = {
  meta: { name: 'Select-Object', kind: 'cmdlet', verification: 'partial-simulation', aliases: ['select'], omitted: ['calculated properties (@{Name=…; Expression={…}})', '-Wait'] },
  pathArgs: () => [],
  run(args, run) {
    guard(run, 'Select-Object', () => {
      const b = bind('Select-Object', args, { named: ['Property', 'ExpandProperty', 'ExcludeProperty', 'First', 'Last', 'Skip', 'SkipLast', 'Index', 'InputObject'], positional: ['Property'], switches: ['Unique', 'Wait', 'CaseInsensitive'] }, run);
      if (!b) return;
      if (rejectTableText(run, 'Select-Object')) return;
      let input = inputValues(run) ?? [];
      if (b.values['InputObject']) input = [b.values['InputObject'].tok.value];
      const first = intParam('Select-Object', 'First', b.values['First'], run);
      const last = intParam('Select-Object', 'Last', b.values['Last'], run);
      const skip = intParam('Select-Object', 'Skip', b.values['Skip'], run);
      const skipLast = intParam('Select-Object', 'SkipLast', b.values['SkipLast'], run);
      if (first === null || last === null || skip === null || skipLast === null) return;
      if (b.switches.has('Unique')) input = input.filter((v, i) => input.findIndex((w) => display(w) === display(v) && typeNameOf(w) === typeNameOf(v)) === i);
      let picked = input;
      if (b.values['Index']) {
        const idx = b.values['Index'].items.map((s) => Number(s));
        picked = idx.map((i) => input[i]).filter((v): v is V => v !== undefined);
      }
      if (skip !== undefined) picked = picked.slice(skip);
      if (skipLast !== undefined) picked = picked.slice(0, Math.max(0, picked.length - skipLast));
      if (first !== undefined || last !== undefined) {
        const head = first !== undefined ? picked.slice(0, first) : [];
        const tail = last !== undefined ? picked.slice(Math.max(first ?? 0, picked.length - last)) : [];
        picked = [...head, ...tail];
      }
      const expand = b.values['ExpandProperty'];
      const props = b.values['Property'];
      if (props && props.block) {
        run.unsupported('Select-Object with a script block needs a calculated property (@{Name=…; Expression={…}}), which is not simulated.');
        return;
      }
      if (expand) {
        const name = expand.items[0] ?? '';
        const out: V[] = [];
        for (const v of picked) {
          const val = propOf(v, name);
          if (val === null && !(isRich(v) && Object.keys(v.props).some((k) => k.toLowerCase() === name.toLowerCase()))) {
            psError(run, 'Select-Object', `Property "${name}" cannot be found.`);
            continue;
          }
          out.push(...enumerate(val));
        }
        emit(run, out);
        return;
      }
      if (props) {
        const names = props.items;
        const wild = names.some((n) => /[*?]/.test(n));
        emit(
          run,
          picked.map((v) => {
            const keys = wild && isRich(v) ? v.order.filter((k) => names.some((n) => wildcardRegex(n, false).test(k))) : names;
            const record: Record<string, V> = {};
            for (const k of keys) {
              const real = isRich(v) ? (v.order.find((o) => o.toLowerCase() === k.toLowerCase()) ?? k) : k;
              record[real] = propOf(v, k);
            }
            return rich(`Selected.${typeNameOf(v)}`, record);
          }),
        );
        return;
      }
      emit(run, picked);
    });
  },
};

// ───────────────────────────── Where-Object ─────────────────────────────

const WHERE_OPS = ['EQ', 'NE', 'GT', 'GE', 'LT', 'LE', 'Like', 'NotLike', 'Match', 'NotMatch', 'Contains', 'NotContains', 'In', 'NotIn', 'CEQ', 'CNE', 'CGT', 'CGE', 'CLT', 'CLE', 'CLike', 'CNotLike', 'CMatch', 'CNotMatch', 'CContains', 'CNotContains', 'CIn', 'CNotIn', 'Is', 'IsNot', 'Not'];

const whereObject: CommandDef = {
  meta: { name: 'Where-Object', kind: 'cmdlet', verification: 'partial-simulation', aliases: ['where', '?'], omitted: ['-Is / -IsNot type tests'] },
  pathArgs: () => [],
  run(args, run) {
    guard(run, 'Where-Object', () => {
      const b = bind('Where-Object', args, { named: ['FilterScript', 'Property', 'Value', 'InputObject'], positional: ['Property', 'Value'], switches: WHERE_OPS }, run);
      if (!b) return;
      if (rejectTableText(run, 'Where-Object')) return;
      const input = inputValues(run) ?? [];
      let test: (v: V) => boolean;
      const script = b.values['FilterScript'] ?? (b.values['Property']?.block ? b.values['Property'] : undefined);
      if (script) {
        const stmts = block(script);
        test = (v) => truthy(runBlock(stmts, ctxFor(run, v)).length === 1 ? (runBlock(stmts, ctxFor(run, v))[0] ?? null) : runBlock(stmts, ctxFor(run, v)));
      } else {
        const prop = b.values['Property'];
        if (!prop) {
          run.unsupported('Where-Object needs a condition: a script block { … } or Property -Operator Value.');
          return;
        }
        const ops = WHERE_OPS.filter((o) => b.switches.has(o));
        if (ops.length > 1) {
          psError(run, 'Where-Object', 'Parameter set cannot be resolved using the specified named parameters. One or more parameters issued cannot be used together or an insufficient number of parameters were provided.');
          return;
        }
        const op = (ops[0] ?? '').toLowerCase();
        const valueArg = b.values['Value'];
        const value: V = valueArg ? (valueArg.items.length > 1 ? valueArg.items : literalValue(valueArg.tok)) : true;
        if (op === '' && valueArg) {
          psError(run, 'Where-Object', `A positional parameter cannot be found that accepts argument '${valueArg.tok.value}'.`);
          return;
        }
        if (op === 'is' || op === 'isnot') {
          run.unsupported('Where-Object -Is / -IsNot (type tests) are not simulated.');
          return;
        }
        const name = prop.items[0] ?? '';
        test = (v) => {
          const left = propOf(v, name);
          if (op === '') return truthy(left);
          if (op === 'not') return !truthy(left);
          return truthy(applyOperator(op, left, value));
        };
      }
      emit(run, input.filter(test));
    });
  },
};

/** A bare argument as PowerShell binds it to -Value: numbers (with KB/MB suffixes) stay numbers. */
function literalValue(tok: WordToken): V {
  if (tok.psValue !== undefined) return tok.psValue as V;
  if (!tok.quoted) {
    const n = toNumber(tok.value);
    if (n !== null && /^[+-]?[\d.]/.test(tok.value)) return n;
    if (/^\$true$/i.test(tok.raw)) return true;
    if (/^\$false$/i.test(tok.raw)) return false;
    if (/^\$null$/i.test(tok.raw)) return null;
  }
  return tok.value;
}

// ───────────────────────────── ForEach-Object ─────────────────────────────

/** Quote a value for a PowerShell command line. */
function psQuote(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

const forEachObject: CommandDef = {
  meta: { name: 'ForEach-Object', kind: 'cmdlet', verification: 'partial-simulation', aliases: ['%', 'foreach'], omitted: ['-Begin/-End blocks with state, -Parallel', 'variables assigned inside the block'] },
  pathArgs: () => [],
  run(args, run) {
    guard(run, 'ForEach-Object', () => {
      const b = bind('ForEach-Object', args, { named: ['Process', 'MemberName', 'Begin', 'End', 'InputObject', 'ArgumentList', 'Parallel'], positional: ['Process'], switches: [] }, run);
      if (!b) return;
      if (b.values['Begin'] || b.values['End'] || b.values['Parallel']) {
        run.unsupported('ForEach-Object -Begin / -End / -Parallel are not simulated; use a single process block.');
        return;
      }
      if (rejectTableText(run, 'ForEach-Object')) return;
      const input = inputValues(run) ?? [];
      const proc = b.values['Process'] ?? b.values['MemberName'];
      if (!proc) {
        run.unsupported('ForEach-Object without a script block asks interactively for -Process. Give a block { … }.');
        return;
      }
      if (!proc.block) {
        // Member name: property value or method call without arguments.
        const name = proc.items[0] ?? '';
        emit(run, input.map((v) => {
          const p = propOf(v, name);
          if (p !== null) return p;
          return evaluate({ x: 'method', of: { x: 'lit', v }, name: name.toLowerCase(), args: [] }, ctxFor(run, v));
        }));
        return;
      }
      const body = proc.tok.value.trim();
      // A block that starts with a command name runs that command for each item.
      const first = /^([A-Za-z][\w.-]*)/.exec(body)?.[1];
      if (first && !/^(if|foreach|for|while|switch|return)$/i.test(first) && !/^\$/.test(body) && /^[A-Za-z][\w.-]*(\s|$)/.test(body) && !/^(true|false|null)$/i.test(first)) {
        for (const v of input) {
          const line = body.replace(/\$(?:_|PSItem)(?:\.([A-Za-z_]\w*))?/gi, (_m, prop: string | undefined) => psQuote(prop ? asText(itemProperty(run, v, prop)) : asText(v)));
          run.execute(line);
        }
        return;
      }
      const stmts = parseBlock(body);
      const out: V[] = [];
      for (const v of input) out.push(...runBlock(stmts, ctxFor(run, v)));
      emit(run, out);
    });
  },
};

// ───────────────────────────── Get-Member ─────────────────────────────

const STRING_MEMBERS: readonly [string, string, string][] = [
  ['Contains', 'Method', 'bool Contains(string value), …'],
  ['EndsWith', 'Method', 'bool EndsWith(string value), …'],
  ['Equals', 'Method', 'bool Equals(System.Object obj), …'],
  ['IndexOf', 'Method', 'int IndexOf(string value), …'],
  ['Replace', 'Method', 'string Replace(string oldValue, string newValue), …'],
  ['Split', 'Method', 'string[] Split(char separator), …'],
  ['StartsWith', 'Method', 'bool StartsWith(string value), …'],
  ['Substring', 'Method', 'string Substring(int startIndex), …'],
  ['ToLower', 'Method', 'string ToLower(), …'],
  ['ToString', 'Method', 'string ToString(), …'],
  ['ToUpper', 'Method', 'string ToUpper(), …'],
  ['Trim', 'Method', 'string Trim(), …'],
  ['Length', 'Property', 'int Length {get;}'],
];

function definitionType(v: V): string {
  if (v === null) return 'object';
  if (typeof v === 'string') return 'string';
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'number') return Number.isInteger(v) ? 'long' : 'double';
  if (Array.isArray(v)) return 'Object[]';
  return 'System.Management.Automation.PSCustomObject';
}

const getMember: CommandDef = {
  meta: { name: 'Get-Member', kind: 'cmdlet', verification: 'partial-simulation', aliases: ['gm'], omitted: ['the full method list of .NET types (the main members are shown)', '-Static, -View, -Force'] },
  pathArgs: () => [],
  run(args, run) {
    guard(run, 'Get-Member', () => {
      const b = bind('Get-Member', args, { named: ['Name', 'MemberType', 'InputObject'], positional: ['Name'], switches: ['Static', 'Force', 'View'] }, run);
      if (!b) return;
      if (rejectTableText(run, 'Get-Member')) return;
      const input = inputValues(run);
      if (!input || input.length === 0) {
        psError(run, 'Get-Member', 'You must specify an object for the Get-Member cmdlet.');
        return;
      }
      const kinds = b.values['MemberType']?.items.map((s) => s.toLowerCase()) ?? null;
      const names = b.values['Name']?.items ?? null;
      const seen = new Set<string>();
      let out = '';
      let trimmedString = false;
      for (const v of input) {
        const type = typeNameOf(v);
        if (seen.has(type)) continue;
        seen.add(type);
        let rows: [string, string, string][];
        if (typeof v === 'string') {
          rows = [...STRING_MEMBERS];
          trimmedString = true;
        } else if (isRich(v)) {
          const note = !type.startsWith('Microsoft.') && !/Process|Service|FileInfo|DirectoryInfo/.test(type);
          rows = [
            ['Equals', 'Method', 'bool Equals(System.Object obj)'],
            ['GetHashCode', 'Method', 'int GetHashCode()'],
            ['GetType', 'Method', 'type GetType()'],
            ['ToString', 'Method', 'string ToString()'],
            ...[...v.order].sort(cultureCompare).map((k): [string, string, string] => {
              const pv = v.props[k] ?? null;
              return note ? [k, 'NoteProperty', `${definitionType(pv)} ${k}=${display(pv)}`] : [k, 'Property', `${definitionType(pv)} ${k} {get;}`];
            }),
          ];
        } else rows = [['CompareTo', 'Method', 'int CompareTo(System.Object value), …'], ['Equals', 'Method', 'bool Equals(System.Object obj), …'], ['ToString', 'Method', 'string ToString(), …']];
        rows = rows.filter(([name, kind]) => {
          if (names && !names.some((n) => wildcardRegex(n, false).test(name))) return false;
          if (!kinds) return true;
          const k = kind.toLowerCase();
          return kinds.some((want) => want === k || (want === 'properties' && k.includes('property')) || (want === 'methods' && k === 'method') || want === 'all');
        });
        if (rows.length === 0) continue;
        const w0 = Math.max(4, ...rows.map((r) => r[0].length));
        const w1 = Math.max(10, ...rows.map((r) => r[1].length));
        out += `\n   TypeName: ${type}\n\n${'Name'.padEnd(w0)} ${'MemberType'.padEnd(w1)} Definition\n${'----'.padEnd(w0)} ${'----------'.padEnd(w1)} ----------\n`;
        out += rows.map(([n, k, d]) => `${n.padEnd(w0)} ${k.padEnd(w1)} ${d}`.slice(0, 80).trimEnd()).join('\n') + '\n\n';
      }
      run.out(out);
      if (trimmedString) run.note('A string has about 50 members in a real console; the simulator lists the main ones.');
    });
  },
};

// ───────────────────────────── Format-Table / Format-List / Format-Custom ─────────────────────────────

function formatCmdlet(name: 'Format-Table' | 'Format-List', aliases: string[]): CommandDef {
  return {
    meta: { name, kind: 'cmdlet', verification: 'partial-simulation', aliases, omitted: ['-GroupBy, -View, -Wrap', 'calculated properties (hashtables)', 'console-width column sizing beyond 80 characters'] },
    pathArgs: () => [],
    run(args, run) {
      guard(run, name, () => {
        const b = bind(name, args, { named: ['Property', 'GroupBy', 'View', 'InputObject'], positional: ['Property'], switches: ['AutoSize', 'HideTableHeaders', 'Wrap', 'Force'] }, run);
        if (!b) return;
        if (rejectTableText(run, name)) return;
        const input = (inputValues(run) ?? []).filter((v) => v !== null);
        const propsArg = b.values['Property'];
        if (propsArg?.block) {
          run.unsupported(`${name} with a script block needs a calculated property, which is not simulated.`);
          return;
        }
        const richRows = input.map((v) => (isRich(v) ? v : rich(typeNameOf(v), typeof v === 'string' ? { Length: v.length } : { Value: v })));
        let props = propsArg?.items ?? richRows[0]?.order ?? [];
        if (props.some((p) => /[*?]/.test(p))) props = (richRows[0]?.order ?? []).filter((k) => props.some((p) => wildcardRegex(p, false).test(k)));
        if (isPipeOut(run)) {
          // Formatting objects, not data: what reaches the next command is layout records.
          const ids = ['Microsoft.PowerShell.Commands.Internal.Format.FormatStartData', 'Microsoft.PowerShell.Commands.Internal.Format.GroupStartData', ...richRows.map(() => 'Microsoft.PowerShell.Commands.Internal.Format.FormatEntryData'), 'Microsoft.PowerShell.Commands.Internal.Format.GroupEndData', 'Microsoft.PowerShell.Commands.Internal.Format.FormatEndData'];
          emit(run, ids.map((t) => rich(t, { ClassId2e4f51ef21dd47e99d3c952918aff9cd: t.split('.').pop() ?? t })));
          return;
        }
        let text = name === 'Format-Table' ? renderTable(richRows, props) : renderList(richRows, propsArg ? props : undefined);
        if (b.switches.has('HideTableHeaders') && name === 'Format-Table') text = text.split('\n').filter((_, i) => i !== 1 && i !== 2).join('\n');
        run.out(text);
      });
    },
  };
}

const formatCustom: CommandDef = {
  meta: { name: 'Format-Custom', kind: 'cmdlet', verification: 'partial-simulation', aliases: ['fc'], omitted: ['the custom view itself (only parameter binding is modelled)'] },
  pathArgs: () => [],
  run(args, run) {
    const b = bind('Format-Custom', args, { named: ['Property', 'Depth', 'View', 'InputObject'], positional: ['Property'], switches: ['Force'] }, run);
    if (!b) return;
    if (inputValues(run) === null) return;
    run.unsupported('Format-Custom views are not simulated. (In PowerShell, fc is Format-Custom: to compare files use fc.exe or Compare-Object.)');
  },
};

// ───────────────────────────── JSON and CSV ─────────────────────────────

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

function fromJson(j: Json): V {
  if (Array.isArray(j)) return j.map(fromJson);
  if (j !== null && typeof j === 'object') {
    const props: Record<string, V> = {};
    for (const [k, v] of Object.entries(j)) props[k] = fromJson(v);
    return rich('System.Management.Automation.PSCustomObject', props);
  }
  return j;
}

function toJson(v: V, depth: number): Json {
  if (Array.isArray(v)) return depth < 0 ? display(v) : v.map((x) => toJson(x, depth - 1));
  if (isRich(v)) {
    if (depth < 0) return display(v);
    const o: { [k: string]: Json } = {};
    for (const k of v.order) o[k] = toJson(v.props[k] ?? null, depth - 1);
    return o;
  }
  return v;
}

function prettyJson(j: Json, indent = ''): string {
  if (j === null || typeof j !== 'object') return JSON.stringify(j);
  const inner = `${indent}  `;
  if (Array.isArray(j)) return j.length === 0 ? '[]' : `[\n${j.map((x) => `${inner}${prettyJson(x, inner)}`).join(',\n')}\n${indent}]`;
  const e = Object.entries(j);
  return e.length === 0 ? '{}' : `{\n${e.map(([k, x]) => `${inner}${JSON.stringify(k)}: ${prettyJson(x, inner)}`).join(',\n')}\n${indent}}`;
}

const convertFromJson: CommandDef = {
  meta: { name: 'ConvertFrom-Json', kind: 'cmdlet', verification: 'partial-simulation', aliases: [], omitted: ['-AsHashtable, -Depth', 'dates are kept as strings'] },
  pathArgs: () => [],
  run(args, run) {
    const b = bind('ConvertFrom-Json', args, { named: ['InputObject', 'Depth'], positional: ['InputObject'], switches: ['AsHashtable', 'NoEnumerate'] }, run);
    if (!b) return;
    if (b.switches.has('AsHashtable')) {
      run.unsupported('ConvertFrom-Json -AsHashtable is not simulated (hashtables are not covered).');
      return;
    }
    const input = b.values['InputObject'] ? [b.values['InputObject'].tok.value] : (inputValues(run) ?? []).map(asText);
    const text = input.join('\n');
    if (text.trim() === '') return;
    let parsed: Json;
    try {
      parsed = JSON.parse(text) as Json;
    } catch {
      psError(run, 'ConvertFrom-Json', 'Conversion from JSON failed with error: Unexpected character encountered while parsing value. Path \'\', line 1, position 0.');
      return;
    }
    const v = fromJson(parsed);
    emit(run, b.switches.has('NoEnumerate') ? [v] : enumerate(v));
  },
};

const convertToJson: CommandDef = {
  meta: { name: 'ConvertTo-Json', kind: 'cmdlet', verification: 'partial-simulation', aliases: [], omitted: ['-EnumsAsStrings, -EscapeHandling'] },
  pathArgs: () => [],
  run(args, run) {
    const b = bind('ConvertTo-Json', args, { named: ['Depth', 'InputObject'], positional: ['InputObject'], switches: ['Compress', 'AsArray'] }, run);
    if (!b) return;
    const depth = intParam('ConvertTo-Json', 'Depth', b.values['Depth'], run);
    if (depth === null) return;
    const input = inputValues(run) ?? [];
    const value = input.length === 1 && !b.switches.has('AsArray') ? (input[0] ?? null) : input;
    const json = toJson(value, depth ?? 2);
    emit(run, [b.switches.has('Compress') ? JSON.stringify(json) : prettyJson(json)]);
  },
};

/** Parse CSV text (RFC 4180 quoting). */
export function parseCsv(text: string, delimiter = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] ?? '';
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else cell += c;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === delimiter) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

function csvObjects(rows: string[][], header?: readonly string[]): V[] {
  const [first, ...rest] = header ? [header as string[], ...rows] : rows;
  if (!first) return [];
  const names = first.map((h, i) => (h === '' ? `H${i + 1}` : h));
  return rest.map((r) => {
    const props: Record<string, V> = {};
    names.forEach((n, i) => (props[n] = r[i] ?? null));
    return rich('System.Management.Automation.PSCustomObject', props, names);
  });
}

const importCsv: CommandDef = {
  meta: { name: 'Import-Csv', kind: 'cmdlet', verification: 'partial-simulation', aliases: ['ipcsv'], omitted: ['-Encoding, -UseCulture', '#TYPE lines'] },
  pathArgs: (args) => args.filter((a) => a.quoted || !a.value.startsWith('-')).slice(0, 1),
  run(args, run) {
    const b = bind('Import-Csv', args, { named: ['Path', 'LiteralPath', 'Delimiter', 'Header', 'Encoding'], positional: ['Path', 'Delimiter'], switches: ['UseCulture'] }, run);
    if (!b) return;
    const p = b.values['Path'] ?? b.values['LiteralPath'];
    if (!p) {
      run.unsupported('Import-Csv without -Path asks interactively; give the file name.');
      return;
    }
    const out: V[] = [];
    for (const item of p.items) {
      const f = readFile(run, 'Import-Csv', item);
      if (!f) continue;
      out.push(...csvObjects(parseCsv(f.content, b.values['Delimiter']?.tok.value ?? ','), b.values['Header']?.items));
    }
    emit(run, out);
  },
};

const convertFromCsv: CommandDef = {
  meta: { name: 'ConvertFrom-Csv', kind: 'cmdlet', verification: 'partial-simulation', aliases: [], omitted: ['-UseCulture'] },
  pathArgs: () => [],
  run(args, run) {
    const b = bind('ConvertFrom-Csv', args, { named: ['InputObject', 'Delimiter', 'Header'], positional: ['InputObject', 'Delimiter'], switches: ['UseCulture'] }, run);
    if (!b) return;
    const input = b.values['InputObject'] ? [b.values['InputObject'].tok.value] : (inputValues(run) ?? []).map(asText);
    emit(run, csvObjects(parseCsv(joinLines(input), b.values['Delimiter']?.tok.value ?? ','), b.values['Header']?.items));
  },
};

function csvLine(cells: readonly string[], delimiter: string): string {
  return cells.map((c) => `"${c.replace(/"/g, '""')}"`).join(delimiter);
}

const exportCsv: CommandDef = {
  meta: { name: 'Export-Csv', kind: 'cmdlet', verification: 'partial-simulation', aliases: ['epcsv'], omitted: ['-Encoding, -UseQuotes, -QuoteFields'] },
  pathArgs: (args) => args.filter((a) => a.quoted || !a.value.startsWith('-')).slice(0, 1),
  run(args, run) {
    const b = bind('Export-Csv', args, { named: ['Path', 'LiteralPath', 'Delimiter', 'Encoding'], positional: ['Path'], switches: ['NoTypeInformation', 'IncludeTypeInformation', 'Append', 'Force', 'NoClobber', 'UseCulture'] }, run);
    if (!b) return;
    const p = b.values['Path'] ?? b.values['LiteralPath'];
    if (!p) {
      run.unsupported('Export-Csv without -Path asks interactively; give the file name.');
      return;
    }
    const input = (inputValues(run) ?? []).filter((v) => v !== null);
    const rows = input.map((v) => (isRich(v) ? v : rich(typeNameOf(v), typeof v === 'string' ? { Length: v.length } : { Value: v })));
    const d = b.values['Delimiter']?.tok.value ?? ',';
    const header = rows[0]?.order ?? [];
    const lines = [...(b.switches.has('IncludeTypeInformation') ? [`#TYPE ${rows[0]?.typeName ?? 'System.Object'}`] : []), ...(b.switches.has('Append') ? [] : [csvLine(header, d)]), ...rows.map((r) => csvLine(header.map((h) => display(propOf(r, h))), d))];
    const abs = run.resolve(p.items[0] ?? '');
    if (abs === undefined || writeText(run, abs, joinLines(lines), { append: b.switches.has('Append') }) === 'failed') psError(run, 'Export-Csv', `Could not find a part of the path '${abs ?? p.tok.value}'.`, 'no-such-path');
  },
};

// ───────────────────────────── Compare-Object ─────────────────────────────

const compareObject: CommandDef = {
  meta: { name: 'Compare-Object', kind: 'cmdlet', verification: 'partial-simulation', aliases: ['compare', 'diff'], omitted: ['-SyncWindow (every item is compared with every other)', '-Culture'] },
  pathArgs: () => [],
  run(args, run) {
    guard(run, 'Compare-Object', () => {
      const b = bind('Compare-Object', args, { named: ['ReferenceObject', 'DifferenceObject', 'Property', 'SyncWindow', 'Culture'], positional: ['ReferenceObject', 'DifferenceObject'], switches: ['IncludeEqual', 'ExcludeDifferent', 'PassThru', 'CaseSensitive'] }, run);
      if (!b) return;
      const refArg = b.values['ReferenceObject'];
      if (!refArg) {
        run.unsupported('Compare-Object without -ReferenceObject asks interactively; give both sides.');
        return;
      }
      const ref: V[] = refArg.items;
      const diff: V[] = b.values['DifferenceObject'] ? b.values['DifferenceObject'].items : (inputValues(run) ?? []);
      const cs = b.switches.has('CaseSensitive');
      const keyOf = (v: V) => {
        const props = b.values['Property']?.items;
        const t = props ? props.map((p) => asText(propOf(v, p))).join('\u0000') : asText(v);
        return cs ? t : t.toLowerCase();
      };
      const left = ref.map((v) => ({ v, used: false }));
      const onlyDiff: V[] = [];
      const equal: V[] = [];
      for (const v of diff) {
        const hit = left.find((x) => !x.used && keyOf(x.v) === keyOf(v));
        if (hit) {
          hit.used = true;
          equal.push(v);
        } else onlyDiff.push(v);
      }
      const onlyRef = left.filter((x) => !x.used).map((x) => x.v);
      const row = (v: V, side: string) => {
        const props = b.values['Property']?.items;
        if (props) {
          const rec: Record<string, V> = {};
          for (const p of props) rec[p] = propOf(v, p);
          rec['SideIndicator'] = side;
          return rich('System.Management.Automation.PSCustomObject', rec);
        }
        return rich('System.Management.Automation.PSCustomObject', { InputObject: v, SideIndicator: side });
      };
      const out: V[] = [];
      if (b.switches.has('IncludeEqual')) out.push(...equal.map((v) => row(v, '==')));
      if (!b.switches.has('ExcludeDifferent')) {
        out.push(...onlyDiff.map((v) => row(v, '=>')));
        out.push(...onlyRef.map((v) => row(v, '<=')));
      }
      emit(run, b.switches.has('PassThru') ? [...onlyDiff, ...onlyRef] : out);
    });
  },
};

// ───────────────────────────── Get-Unique ─────────────────────────────

const getUnique: CommandDef = {
  meta: { name: 'Get-Unique', kind: 'cmdlet', verification: 'partial-simulation', aliases: ['gu'], omitted: ['-OnType'] },
  pathArgs: () => [],
  run(args, run) {
    const b = bind('Get-Unique', args, { named: ['InputObject'], positional: [], switches: ['AsString', 'OnType', 'CaseInsensitive'] }, run);
    if (!b) return;
    const input = inputValues(run) ?? [];
    const ci = b.switches.has('CaseInsensitive');
    const key = (v: V) => (ci ? asText(v).toLowerCase() : asText(v));
    emit(run, input.filter((v, i) => i === 0 || key(input[i - 1] ?? null) !== key(v)));
  },
};

// ───────────────────────────── Writing files ─────────────────────────────

function writeCmdlet(name: 'Out-File' | 'Set-Content' | 'Add-Content' | 'Tee-Object', aliases: string[]): CommandDef {
  const pathParam = name === 'Out-File' || name === 'Tee-Object' ? 'FilePath' : 'Path';
  return {
    meta: { name, kind: 'cmdlet', verification: 'partial-simulation', aliases, omitted: ['-Encoding (files are written as UTF-8 with LF line endings here; Windows tools write CRLF)', '-Variable (Tee-Object)', '-Stream, -NoNewline'] },
    pathArgs: (args) => args.filter((a) => a.quoted || !a.value.startsWith('-')).slice(0, 1),
    run(args, run) {
      guard(run, name, () => {
        const b = bind(name, args, { named: [pathParam, 'LiteralPath', 'Value', 'Encoding', 'Width', 'InputObject', 'Variable'], positional: name === 'Set-Content' || name === 'Add-Content' ? ['Path', 'Value'] : [pathParam], switches: ['Append', 'NoClobber', 'Force', 'NoNewline', 'PassThru'], aliases: pathParam === 'FilePath' ? { Path: 'FilePath' } : {} }, run);
        if (!b) return;
        if (b.values['Variable']) {
          run.unsupported('Tee-Object -Variable is not simulated (variables hold text only here); use -FilePath.');
          return;
        }
        const target = b.values[pathParam] ?? b.values['LiteralPath'];
        if (!target) {
          run.unsupported(`${name} without a path asks interactively; give the file name.`);
          return;
        }
        let values: V[];
        if (b.values['Value']) values = b.values['Value'].items;
        else values = inputValues(run) ?? [];
        const text = name === 'Set-Content' || name === 'Add-Content' ? joinLines(values.map(asText)) : formatValues(values);
        const abs = run.resolve(target.items[0] ?? '');
        const existing = abs === undefined ? undefined : lookup(run.vfs, abs);
        if (abs === undefined || !lookup(run.vfs, parentPath(abs, 'windows'))) {
          psError(run, name, `Could not find a part of the path '${abs ?? target.tok.value}'.`, 'no-such-path');
          return;
        }
        if (existing?.node.kind === 'dir') {
          psError(run, name, `Access to the path '${existing.canonicalPath}' is denied.`);
          return;
        }
        if (b.switches.has('NoClobber') && existing) {
          psError(run, name, `The file '${existing.canonicalPath}' already exists.`);
          return;
        }
        if (!mayWrite(run, existing?.canonicalPath ?? abs)) {
          psError(run, name, `Access to the path '${existing?.canonicalPath ?? abs}' is denied.`, 'permission-denied');
          return;
        }
        const append = name === 'Add-Content' || b.switches.has('Append');
        writeText(run, abs, text, { append });
        if (name === 'Tee-Object') emit(run, values);
      });
    },
  };
}

// ───────────────────────────── more, Out-Host, fc.exe ─────────────────────────────

const moreFn: CommandDef = {
  meta: { name: 'more', kind: 'external', verification: 'partial-simulation', aliases: [], omitted: ['more.com options other than +n', 'screen redraw (each screen is printed below the previous one)'] },
  pathArgs: (args) => args.filter((a) => a.quoted || !a.value.startsWith('/')),
  run(args, run) {
    const file = args.find((a) => a.quoted || (!a.value.startsWith('/') && !a.value.startsWith('+')));
    const plus = args.find((a) => /^\+\d+$/.test(a.value));
    let text: string;
    let name: string | null = null;
    let path: string | undefined;
    if (file) {
      const f = readFile(run, 'more', file.value);
      if (!f) return;
      text = f.content;
      name = file.value;
      path = f.path;
    } else {
      const input = inputValues(run);
      if (input === null) {
        run.unsupported('more without a file reads the keyboard. Pipe text into it or give a file name.');
        return;
      }
      text = run.inputObjects ? formatValues(input) : (run.stdin ?? '');
    }
    const lines = splitLines(text);
    runPager(run, { kind: 'more-com', name, ...(path !== undefined ? { path } : {}), lines, ...(plus ? { start: Number(plus.value.slice(1)) } : {}) });
  },
};

const outHost: CommandDef = {
  meta: { name: 'Out-Host', kind: 'cmdlet', verification: 'partial-simulation', aliases: ['oh'], omitted: ['-Paging'] },
  pathArgs: () => [],
  run(args, run) {
    const b = bind('Out-Host', args, { named: ['InputObject'], positional: [], switches: ['Paging'] }, run);
    if (!b) return;
    const input = inputValues(run) ?? [];
    if (b.switches.has('Paging')) {
      runPager(run, { kind: 'more-com', name: null, lines: splitLines(formatValues(input)) });
      return;
    }
    run.out(formatValues(input));
  },
};

const fcExe: CommandDef = {
  meta: { name: 'fc.exe', kind: 'external', verification: 'partial-simulation', aliases: [], omitted: ['/B binary mode, /LBn, /nnnn resync tuning'] },
  pathArgs: (args) => args.filter((a) => a.quoted || !a.value.startsWith('/')),
  run(args, run) {
    fcRun(args, run);
  },
};

// ───────────────────────────── Table ─────────────────────────────

// ───────────────────────────── common parameters ─────────────────────────────

const COMMON_WITH_VALUE = ['ErrorAction', 'WarningAction', 'InformationAction', 'ProgressAction'];
const COMMON_SWITCHES = ['Verbose', 'Debug'];
const COMMON_ALIASES: Readonly<Record<string, string>> = { ea: 'ErrorAction', wa: 'WarningAction', infa: 'InformationAction', proga: 'ProgressAction', vb: 'Verbose', db: 'Debug' };
const ACTIONS = ['SilentlyContinue', 'Ignore', 'Continue', 'Stop', 'Inquire', 'Break', 'Suspend'];

/**
 * Every cmdlet accepts the common parameters. -ErrorAction SilentlyContinue / Ignore hides the
 * cmdlet's error messages (the error still sets $? to False); the other common parameters are accepted
 * and change nothing visible here.
 */
function withCommonParameters(table: Record<string, CommandDef>): Readonly<Record<string, CommandDef>> {
  const out: Record<string, CommandDef> = {};
  for (const [key, def] of Object.entries(table)) {
    if (key === 'more' || key === 'more.com' || key === 'fc.exe') {
      out[key] = def;
      continue;
    }
    out[key] = {
      ...def,
      run(args, run, invokedAs) {
        const rest: WordToken[] = [];
        let silent = false;
        for (let i = 0; i < args.length; i += 1) {
          const a = args[i]!;
          const m = !a.quoted ? /^-([A-Za-z]+)(?::(.*))?$/.exec(a.value) : null;
          const raw = m?.[1]?.toLowerCase() ?? '';
          const name = m ? (COMMON_ALIASES[raw] ?? [...COMMON_WITH_VALUE, ...COMMON_SWITCHES].find((c) => c.toLowerCase() === raw)) : undefined;
          if (!name) {
            rest.push(a);
            continue;
          }
          if (COMMON_SWITCHES.includes(name)) continue;
          const value = m?.[2] ?? args[++i]?.value ?? '';
          const action = ACTIONS.find((x) => x.toLowerCase() === value.toLowerCase());
          if (!action) {
            run.err(`${def.meta.name}: Cannot bind parameter '${name}'. Cannot convert value "${value}" to type "System.Management.Automation.ActionPreference". Error: "Unable to match the identifier name ${value} to a valid enumerator name. Specify one of the following enumerator names and try again:\n${ACTIONS.join(', ')}"\n`);
            run.error('usage', `${def.meta.name}: invalid -${name} value`);
            run.status = 1;
            return;
          }
          if (name === 'ErrorAction' && (action === 'SilentlyContinue' || action === 'Ignore')) silent = true;
        }
        if (!silent) return def.run(rest, run, invokedAs);
        const own = Object.prototype.hasOwnProperty.call(run, 'err');
        const previous = run.err;
        run.err = () => undefined;
        try {
          return def.run(rest, run, invokedAs);
        } finally {
          if (own) run.err = previous;
          else delete (run as { err?: unknown }).err;
        }
      },
    };
  }
  return out;
}

// ───────────────────────────── Get-Date (simulated clock) ─────────────────────────────

/** UNIX-style -UFormat specifiers (the common ones). */
function uformat(iso: string, fmt: string): string {
  const map: Record<string, string> = { Y: 'yyyy', y: 'yy', m: 'MM', d: 'dd', H: 'HH', M: 'mm', S: 'ss', A: 'dddd', a: 'ddd', B: 'MMMM', b: 'MMM', p: 'tt', I: 'hh' };
  return fmt.replace(/%([A-Za-z%])/g, (m, c: string) => {
    if (c === '%') return '%';
    if (c === 'F') return dateFormat(iso, 'yyyy-MM-dd');
    if (c === 'T') return dateFormat(iso, 'HH:mm:ss');
    if (c === 'D') return dateFormat(iso, 'MM/dd/yy');
    if (c === 's') return String(Math.floor(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)), Number(iso.slice(11, 13)), Number(iso.slice(14, 16)), Number(iso.slice(17, 19))) / 1000));
    const f = map[c];
    return f === undefined ? m : dateFormat(iso, f);
  });
}

const getDate: CommandDef = {
  meta: { name: 'Get-Date', kind: 'cmdlet', verification: 'partial-simulation', aliases: [], omitted: ['the real clock: the simulated clock starts at the lab date and moves one second per command', '-AsUTC, -Year/-Month… overrides'] },
  pathArgs: () => [],
  run(args, run) {
    guard(run, 'Get-Date', () => {
      const b = bind('Get-Date', args, { named: ['Date', 'Format', 'UFormat', 'DisplayHint'], positional: ['Date'], switches: ['AsUTC'] }, run);
      if (!b) return;
      const nowIso = `${run.world.system.now.date} ${run.world.system.now.time.length === 5 ? `${run.world.system.now.time}:00` : run.world.system.now.time}`;
      let iso = nowIso;
      const dateArg = b.values['Date'];
      if (dateArg) {
        const given = dateArg.tok.psValue !== undefined ? (dateArg.tok.psValue as V) : dateArg.tok.value;
        const parsed = typeof given === 'string' ? /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/.test(given) ? given.replace('T', ' ') : null : null;
        if (parsed === null && !(isRich(given) && given.typeName === 'System.DateTime')) {
          psError(run, 'Get-Date', `Cannot bind parameter 'Date'. Cannot convert value "${asText(given)}" to type "System.DateTime".`);
          return;
        }
        iso = isRich(given) ? String(given.props['Iso'] ?? nowIso) : `${(parsed ?? '').slice(0, 10)} ${((parsed ?? '').slice(11) || '00:00:00').padEnd(8, ':00').slice(0, 8)}`;
      }
      const format = b.values['Format']?.tok.value;
      const u = b.values['UFormat']?.tok.value;
      if (format !== undefined) return emit(run, [dateFormat(iso, format)]);
      if (u !== undefined) return emit(run, [uformat(iso, u)]);
      const hint = b.values['DisplayHint']?.tok.value.toLowerCase();
      if (hint === 'date' && !isPipeOut(run)) return run.out(`\n${dateLong(iso).replace(/ \d+:\d{2}:\d{2} [AP]M$/, '')}\n\n`);
      emit(run, [psDate(iso)]);
    });
  },
};

const CMDLETS: Readonly<Record<string, CommandDef>> = withCommonParameters({
  'get-date': getDate,
  'get-content': getContent,
  'select-string': selectString,
  'measure-object': measureObject,
  'sort-object': sortObject,
  'group-object': groupObject,
  'select-object': selectObject,
  'where-object': whereObject,
  'foreach-object': forEachObject,
  'get-member': getMember,
  'format-table': formatCmdlet('Format-Table', ['ft']),
  'format-list': formatCmdlet('Format-List', ['fl']),
  'format-custom': formatCustom,
  'convertfrom-json': convertFromJson,
  'convertto-json': convertToJson,
  'import-csv': importCsv,
  'convertfrom-csv': convertFromCsv,
  'export-csv': exportCsv,
  'compare-object': compareObject,
  'get-unique': getUnique,
  'out-file': writeCmdlet('Out-File', []),
  'set-content': writeCmdlet('Set-Content', []),
  'add-content': writeCmdlet('Add-Content', ['ac']),
  'tee-object': writeCmdlet('Tee-Object', ['tee']),
  'out-host': outHost,
  more: moreFn,
  'more.com': moreFn,
  'fc.exe': fcExe,
});

const ALIASES: Readonly<Record<string, string>> = {
  measure: 'Measure-Object',
  sort: 'Sort-Object',
  group: 'Group-Object',
  select: 'Select-Object',
  where: 'Where-Object',
  '?': 'Where-Object',
  '%': 'ForEach-Object',
  foreach: 'ForEach-Object',
  gm: 'Get-Member',
  ft: 'Format-Table',
  fl: 'Format-List',
  fc: 'Format-Custom',
  ipcsv: 'Import-Csv',
  epcsv: 'Export-Csv',
  compare: 'Compare-Object',
  diff: 'Compare-Object',
  gu: 'Get-Unique',
  ac: 'Add-Content',
  tee: 'Tee-Object',
  oh: 'Out-Host',
};

const SYNOPSIS: Readonly<Record<string, [string, string, string]>> = {
  'Get-Content': ['Gets the content of the item at the specified location.', 'Get-Content [-Path] <string[]> [-TotalCount <long>] [-Tail <int>] [-Raw] [-Wait] [<CommonParameters>]', 'Microsoft.PowerShell.Management'],
  'Select-String': ['Finds text in strings and files.', 'Select-String [-Pattern] <string[]> [-Path] <string[]> [-CaseSensitive] [-NotMatch] [-SimpleMatch] [-AllMatches] [-Quiet] [-List] [-Raw] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'Measure-Object': ['Calculates the numeric properties of objects, and the characters, words, and lines in string objects.', 'Measure-Object [[-Property] <PSPropertyExpression[]>] [-Sum] [-Average] [-Maximum] [-Minimum] [-Line] [-Word] [-Character] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'Sort-Object': ['Sorts objects by property values.', 'Sort-Object [[-Property] <Object[]>] [-Descending] [-Unique] [-Top <int>] [-Bottom <int>] [-CaseSensitive] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'Group-Object': ['Groups objects that contain the same value for specified properties.', 'Group-Object [[-Property] <Object[]>] [-NoElement] [-CaseSensitive] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'Select-Object': ['Selects objects or object properties.', 'Select-Object [[-Property] <Object[]>] [-ExpandProperty <string>] [-First <int>] [-Last <int>] [-Skip <int>] [-Unique] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'Where-Object': ['Selects objects from a collection based on their property values.', 'Where-Object [-FilterScript] <scriptblock> | Where-Object [-Property] <string> [[-Value] <Object>] -EQ|-NE|-GT|-GE|-LT|-LE|-Like|-Match… [<CommonParameters>]', 'Microsoft.PowerShell.Core'],
  'ForEach-Object': ['Performs an operation against each item in a collection of input objects.', 'ForEach-Object [-Process] <scriptblock[]> | ForEach-Object [-MemberName] <string> [<CommonParameters>]', 'Microsoft.PowerShell.Core'],
  'Get-Member': ['Gets the properties and methods of objects.', 'Get-Member [[-Name] <string[]>] [-MemberType <PSMemberTypes>] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'Format-Table': ['Formats the output as a table.', 'Format-Table [[-Property] <Object[]>] [-AutoSize] [-HideTableHeaders] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'Format-List': ['Formats the output as a list of properties in which each property appears on a new line.', 'Format-List [[-Property] <Object[]>] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'Format-Custom': ['Uses a customized view to format the output.', 'Format-Custom [[-Property] <Object[]>] [-Depth <int>] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'ConvertFrom-Json': ['Converts a JSON-formatted string to a custom object or a hash table.', 'ConvertFrom-Json [-InputObject] <string> [-NoEnumerate] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'ConvertTo-Json': ['Converts an object to a JSON-formatted string.', 'ConvertTo-Json [-InputObject] <Object> [-Depth <int>] [-Compress] [-AsArray] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'Import-Csv': ['Creates table-like custom objects from the items in a character-separated value (CSV) file.', 'Import-Csv [[-Path] <string[]>] [[-Delimiter] <char>] [-Header <string[]>] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'ConvertFrom-Csv': ['Converts object properties in character-separated value (CSV) format into CSV versions of the original objects.', 'ConvertFrom-Csv [-InputObject] <psobject[]> [[-Delimiter] <char>] [-Header <string[]>] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'Export-Csv': ['Converts objects into a series of character-separated value (CSV) strings and saves the strings to a file.', 'Export-Csv [[-Path] <string>] [-Delimiter <char>] [-Append] [-NoTypeInformation] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'Compare-Object': ['Compares two sets of objects.', 'Compare-Object [-ReferenceObject] <psobject[]> [-DifferenceObject] <psobject[]> [-Property <Object[]>] [-IncludeEqual] [-ExcludeDifferent] [-PassThru] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'Get-Unique': ['Returns unique items from a sorted list.', 'Get-Unique [-AsString] [-CaseInsensitive] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'Out-File': ['Sends output to a file.', 'Out-File [-FilePath] <string> [-Append] [-NoClobber] [-Encoding <Encoding>] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'Set-Content': ['Writes new content or replaces existing content in a file.', 'Set-Content [-Path] <string[]> [-Value] <Object[]> [<CommonParameters>]', 'Microsoft.PowerShell.Management'],
  'Add-Content': ['Adds content to the specified items, such as adding words to a file.', 'Add-Content [-Path] <string[]> [-Value] <Object[]> [<CommonParameters>]', 'Microsoft.PowerShell.Management'],
  'Tee-Object': ['Saves command output in a file or variable and also sends it down the pipeline.', 'Tee-Object [-FilePath] <string> [-Append] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'Get-Date': ['Gets the current date and time.', 'Get-Date [[-Date] <datetime>] [-Format <string>] [-UFormat <string>] [-DisplayHint <DisplayHintType>] [<CommonParameters>]', 'Microsoft.PowerShell.Utility'],
  'Out-Host': ['Sends output to the command line.', 'Out-Host [-Paging] [<CommonParameters>]', 'Microsoft.PowerShell.Core'],
};

export function textPwsh(): PwshDialect {
  return {
    cmdlets: CMDLETS,
    aliases: ALIASES,
    help: Object.fromEntries(Object.entries(SYNOPSIS).map(([k, [synopsis, syntax]]) => [k, { synopsis, syntax }])),
    modules: Object.fromEntries(Object.entries(SYNOPSIS).map(([k, v]) => [k, v[2]])),
  };
}

/** Cmdlets and aliases for the nested PowerShell of the cmd bridge. */
export function textPwshTable(): { cmdlets: Readonly<Record<string, CommandDef>>; aliases: Readonly<Record<string, string>> } {
  return { cmdlets: CMDLETS, aliases: { ...ALIASES, cat: 'Get-Content', type: 'Get-Content', gc: 'Get-Content', sls: 'Select-String' } };
}

export type { PsObject };
