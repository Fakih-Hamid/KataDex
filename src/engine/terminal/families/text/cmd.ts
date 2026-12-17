/**
 * Text family, cmd.exe: more, sort, find, findstr (replaces the core one), fc, and the `powershell` /
 * `pwsh` bridge that runs `-Command "…"` with the families' cmdlets (what Windows users do from cmd for
 * anything cmd has no tool for: head, tail, JSON, replacing text…).
 */
import { Run } from '../../exec.ts';
import { profileById } from '../../hooks.ts';
import { runLine } from '../../interpreter.ts';
import { compilePattern } from '../../pattern.ts';
import type { CommandDef } from '../../profiles/profile.ts';
import type { SearchFileResult, TerminalState, WordToken } from '../../types.ts';
import { joinPath, lookup, sortNtfs, splitLines } from '../../vfs.ts';
import { runPager } from './pager.ts';
import { diffHunks } from './posix.ts';
import { joinLines, keyboardNotice, literalRegex, translateRegex, writeText } from './shared.ts';

function isSwitch(tok: WordToken): boolean {
  return tok.raw.startsWith('/') && tok.value.length > 1;
}

function inputText(run: Run): string | null {
  return run.stdin;
}

// ───────────────────────────── more ─────────────────────────────

const more: CommandDef = {
  meta: { name: 'more', kind: 'external', verification: 'partial-simulation', omitted: ['/E extended mode keys (P n, S n, = line number)', '/C /P /S /T switches', 'screen redraw (each screen is printed below the previous one)'] },
  pathArgs: (args) => args.filter((a) => a.quoted || (!a.value.startsWith('/') && !a.value.startsWith('+'))),
  run(args, run) {
    let start = 0;
    const files: WordToken[] = [];
    for (const a of args) {
      if (!a.quoted && /^\+\d+$/.test(a.value)) start = Number(a.value.slice(1));
      else if (isSwitch(a)) {
        run.unsupported(`more ${a.value} is not simulated. Supported: more FILE, more +n FILE, command | more.`, a);
        return;
      } else files.push(a);
    }
    if (files.length > 1) {
      run.unsupported('more with several files is not simulated yet; give one file.');
      return;
    }
    const file = files[0];
    if (!file) {
      const text = inputText(run);
      if (text === null) {
        keyboardNotice(run, 'more');
        return;
      }
      runPager(run, { kind: 'more-com', name: null, lines: splitLines(text), start });
      return;
    }
    const hit = run.find(file);
    if (!hit || !hit.found || hit.found.node.kind !== 'file') {
      run.err(`Cannot access file ${hit?.path ?? file.value}\n`);
      run.error('no-such-path', `more: cannot access ${file.value}`);
      run.status = 1;
      return;
    }
    const lines = splitLines(hit.found.node.content);
    if (start === 0) run.emit({ type: 'file-read', path: hit.found.canonicalPath, lineCount: lines.length });
    runPager(run, { kind: 'more-com', name: file.value, path: hit.found.canonicalPath, lines, start });
  },
};

// ───────────────────────────── sort ─────────────────────────────

/** sort.exe compares case-insensitively, character by character. */
function cmdCompare(a: string, b: string): number {
  const ua = a.toUpperCase();
  const ub = b.toUpperCase();
  return ua < ub ? -1 : ua > ub ? 1 : 0;
}

const sort: CommandDef = {
  meta: { name: 'sort', kind: 'external', verification: 'partial-simulation', omitted: ['/L locale, /M memory, /REC record size, /T temp dir', '/C case-sensitive (accepted, but the order is the same simple one)'] },
  pathArgs: (args) => {
    const out: WordToken[] = [];
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i]!;
      if (isSwitch(a)) {
        if (/^\/o(utput)?$/i.test(a.value) && args[i + 1]) i += 1;
        continue;
      }
      out.push(a);
    }
    return out;
  },
  run(args, run) {
    let reverse = false;
    let column = 1;
    let output: WordToken | undefined;
    let unique = false;
    const files: WordToken[] = [];
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i]!;
      if (!a.quoted && /^\/\+\d+$/.test(a.value)) {
        column = Number(a.value.slice(2));
        continue;
      }
      if (isSwitch(a)) {
        const s = a.value.toLowerCase();
        if (s === '/r' || s === '/reverse') reverse = true;
        else if (s === '/unique') unique = true;
        else if (s === '/c' || s === '/case_sensitive') continue;
        else if (s === '/o' || s === '/output') {
          output = args[i + 1];
          i += 1;
        } else if (['/l', '/locale', '/m', '/memory', '/rec', '/record_maximum', '/t', '/temporary'].includes(s)) {
          run.unsupported(`sort ${a.value} is not simulated. Supported: /R, /+n, /O file, /UNIQUE.`, a);
          return;
        } else {
          run.err('Invalid switch.\n');
          run.error('invalid-option', `sort: invalid switch ${a.value}`);
          run.status = 1;
          return;
        }
        continue;
      }
      files.push(a);
    }
    if (files.length > 1) {
      run.err('Invalid switch.\n');
      run.error('too-many-arguments', 'sort: only one input file');
      run.status = 1;
      return;
    }
    let text: string;
    const file = files[0];
    if (file) {
      const hit = run.find(file);
      if (!hit || !hit.found || hit.found.node.kind !== 'file') {
        run.err('The system cannot find the file specified.\n');
        run.error('no-such-path', `sort: ${file.value} not found`);
        run.status = 1;
        return;
      }
      text = hit.found.node.content;
    } else {
      const input = inputText(run);
      if (input === null) {
        keyboardNotice(run, 'sort');
        return;
      }
      text = input;
    }
    const key = (l: string) => l.slice(column - 1);
    let lines = splitLines(text)
      .map((l, i) => ({ l, i }))
      .sort((x, y) => cmdCompare(key(x.l), key(y.l)) || x.i - y.i)
      .map((x) => x.l);
    if (reverse) lines = lines.reverse();
    if (unique) lines = lines.filter((l, i) => i === 0 || cmdCompare(lines[i - 1] ?? '', l) !== 0);
    const out = joinLines(lines);
    if (output) {
      const abs = run.resolve(output.value);
      if (abs === undefined) return;
      writeText(run, abs, out);
      return;
    }
    run.out(out);
  },
};

// ───────────────────────────── find ─────────────────────────────

const find: CommandDef = {
  meta: { name: 'find', kind: 'external', verification: 'partial-simulation', omitted: ['/OFF[LINE]', 'wildcards in file names'] },
  pathArgs: (args) => args.filter((a) => !isSwitch(a)).slice(1),
  run(args, run) {
    const opts = { v: false, c: false, n: false, i: false };
    let needle: string | undefined;
    const files: WordToken[] = [];
    for (const a of args) {
      if (isSwitch(a)) {
        const s = a.value.toLowerCase();
        if (s === '/v') opts.v = true;
        else if (s === '/c') opts.c = true;
        else if (s === '/n') opts.n = true;
        else if (s === '/i') opts.i = true;
        else {
          run.err(`FIND: Invalid switch\n`);
          run.error('invalid-option', `find: invalid switch ${a.value}`);
          run.status = 2;
          return;
        }
        continue;
      }
      if (needle === undefined) {
        if (!a.quoted) {
          run.err('FIND: Parameter format not correct\n');
          run.error('usage', 'find: the search string must be in double quotes');
          run.status = 2;
          return;
        }
        needle = a.value;
        continue;
      }
      files.push(a);
    }
    if (needle === undefined) {
      run.err('FIND: Parameter format not correct\n');
      run.error('usage', 'find: missing search string');
      run.status = 2;
      return;
    }
    const n = needle;
    const test = (line: string) => n !== '' && (opts.i ? line.toLowerCase().includes(n.toLowerCase()) : line.includes(n));
    const results: SearchFileResult[] = [];
    let any = false;
    let failed = false;
    const scan = (lines: string[]) => {
      const picked: { line: string; no: number }[] = [];
      lines.forEach((line, i) => {
        if (test(line) !== opts.v) picked.push({ line, no: i + 1 });
      });
      return picked;
    };
    const render = (picked: { line: string; no: number }[]) => joinLines(picked.map((p) => `${opts.n ? `[${p.no}]` : ''}${p.line}`));
    if (files.length === 0) {
      const input = inputText(run);
      if (input === null) {
        keyboardNotice(run, 'find');
        return;
      }
      const lines = splitLines(input);
      const picked = scan(lines);
      any = picked.length > 0;
      run.out(opts.c ? `${picked.length}\n` : render(picked));
      results.push({ path: '(standard input)', matchedLines: picked.map((p) => p.no), occurrences: picked.length, totalLines: lines.length });
    } else {
      for (const f of files) {
        const hit = run.find(f);
        if (!hit || !hit.found || hit.found.node.kind !== 'file') {
          run.err(`File not found - ${f.value.toUpperCase()}\n`);
          run.error('no-such-path', `find: ${f.value} not found`);
          failed = true;
          continue;
        }
        const lines = splitLines(hit.found.node.content);
        const picked = scan(lines);
        if (picked.length > 0) any = true;
        const label = `---------- ${f.value.toUpperCase()}`;
        run.out(opts.c ? `\n${label}: ${picked.length}\n` : `\n${label}\n${render(picked)}`);
        results.push({ path: hit.found.canonicalPath, matchedLines: picked.map((p) => p.no), occurrences: picked.length, totalLines: lines.length });
      }
    }
    run.emit({ type: 'search', pattern: n, ignoreCase: opts.i, invert: opts.v, countOnly: opts.c, files: results });
    run.status = failed ? 2 : any ? 0 : 1;
    if (!any && !failed) run.error('no-match', 'find: no line matched');
  },
};

// ───────────────────────────── findstr ─────────────────────────────

/** Files matching a findstr file operand (wildcards in the last segment), optionally recursively. */
function findstrFiles(run: Run, spec: string, recursive: boolean): { abs: string; label: string; content: string }[] {
  const style = run.vfs.style;
  const abs = run.resolve(spec);
  if (abs === undefined) return [];
  const slash = Math.max(spec.lastIndexOf('\\'), spec.lastIndexOf('/'));
  const dirPart = slash >= 0 ? spec.slice(0, slash) : '';
  const pattern = slash >= 0 ? spec.slice(slash + 1) : spec;
  const baseDir = dirPart === '' ? run.cwd : (run.resolve(dirPart) ?? run.cwd);
  const wild = /[*?]/.test(pattern);
  const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
  const out: { abs: string; label: string; content: string }[] = [];
  const cwdPrefix = run.cwd.endsWith('\\') ? run.cwd : `${run.cwd}\\`;
  const walk = (dir: string) => {
    const node = lookup(run.vfs, dir);
    if (!node || node.node.kind !== 'dir') return;
    const children = node.node.children;
    for (const name of sortNtfs(children.map((c) => c.name))) {
      const child = children.find((c) => c.name === name);
      const p = joinPath(node.canonicalPath, name, style);
      if (child?.kind === 'file' && (wild ? re.test(name) : name.toLowerCase() === pattern.toLowerCase())) {
        const label = p.toLowerCase().startsWith(cwdPrefix.toLowerCase()) ? p.slice(cwdPrefix.length) : p;
        out.push({ abs: p, label, content: child.content });
      }
    }
    if (recursive) for (const name of sortNtfs(children.filter((c) => c.kind === 'dir').map((c) => c.name))) walk(joinPath(node.canonicalPath, name, style));
  };
  if (!wild && !recursive) {
    const hit = lookup(run.vfs, abs);
    if (hit && hit.node.kind === 'file') return [{ abs: hit.canonicalPath, label: spec, content: hit.node.content }];
    return [];
  }
  walk(baseDir);
  return out;
}

const findstr: CommandDef = {
  meta: {
    name: 'findstr',
    kind: 'external',
    verification: 'partial-simulation',
    omitted: ['/A colours, /F /D /G file lists, /O /P /OFF', 'findstr regex quirks beyond . * ^ $ [class] \\< \\> (no + ? | groups, as in findstr itself)'],
  },
  pathArgs: (args) => args.filter((a) => !isSwitch(a)).slice(args.some((a) => isSwitch(a) && /^\/c:/i.test(a.value)) ? 0 : 1),
  run(args, run) {
    const o = { s: false, r: false, l: false, i: false, n: false, v: false, b: false, e: false, x: false, m: false };
    const literals: string[] = [];
    const operands: WordToken[] = [];
    for (const a of args) {
      if (isSwitch(a)) {
        const upper = a.value.toUpperCase();
        if (upper.startsWith('/C:')) {
          literals.push(a.value.slice(3));
          continue;
        }
        for (const letter of upper.slice(1)) {
          const k = letter.toLowerCase() as keyof typeof o;
          if (k in o) o[k] = true;
          else if ('AFDGOP'.includes(letter)) {
            run.unsupported(`findstr /${letter} is not simulated. Supported: /S /R /L /I /N /V /B /E /X /M /C:"text".`, a);
            return;
          } else {
            run.err(`FINDSTR: /${letter} ignored\n`);
          }
        }
        continue;
      }
      operands.push(a);
    }
    let strings: string[];
    let files = operands;
    let patternTok: WordToken | undefined;
    if (literals.length > 0) strings = literals;
    else {
      [patternTok, ...files] = operands;
      if (!patternTok) {
        run.err('FINDSTR: Bad command line\n');
        run.error('usage', 'findstr: missing search string');
        run.status = 2;
        return;
      }
      strings = patternTok.value.split(/\s+/).filter((s) => s !== '');
    }
    const regexMode = literals.length > 0 ? o.r : !o.l;
    const regexes: RegExp[] = [];
    for (const s of strings) {
      if (!regexMode) {
        regexes.push(literalRegex(s, o.i));
        continue;
      }
      if (!o.r) {
        // Default mode: findstr treats the strings as regular expressions; the core rules apply.
        const compiled = compilePattern(s, 'findstr', o.i);
        if (!compiled.ok) {
          run.unsupported(compiled.reason, patternTok);
          return;
        }
        regexes.push(compiled.regex);
        continue;
      }
      const t = translateRegex(s, 'findstr', { ignoreCase: o.i });
      if (!t.ok) {
        run.unsupported(t.reason, patternTok);
        return;
      }
      regexes.push(t.regex);
    }
    const test = (line: string) =>
      regexes.some((re) => {
        if (o.x) return new RegExp(`^(?:${re.source})$`, re.flags).test(line);
        if (o.b) return new RegExp(`^(?:${re.source})`, re.flags).test(line);
        if (o.e) return new RegExp(`(?:${re.source})$`, re.flags).test(line);
        return re.test(line);
      });
    const results: SearchFileResult[] = [];
    let any = false;
    let failed = false;
    const emitLines = (label: string | null, lines: string[], path: string) => {
      const matched: number[] = [];
      const out: string[] = [];
      lines.forEach((line, i) => {
        if (test(line) === o.v) return;
        matched.push(i + 1);
        out.push(`${label !== null ? `${label}:` : ''}${o.n ? `${i + 1}:` : ''}${line}`);
      });
      if (matched.length > 0) any = true;
      if (o.m) {
        if (matched.length > 0) run.out(`${label ?? path}\n`);
      } else run.out(joinLines(out));
      results.push({ path, matchedLines: matched, occurrences: matched.length, totalLines: lines.length });
    };
    if (files.length === 0) {
      const input = inputText(run);
      if (input === null) {
        keyboardNotice(run, 'findstr');
        return;
      }
      emitLines(null, splitLines(input), '(standard input)');
    } else {
      const all: { abs: string; label: string; content: string }[] = [];
      for (const f of files) {
        const hits = findstrFiles(run, f.value, o.s);
        if (hits.length === 0) {
          run.err(`FINDSTR: Cannot open ${f.value}\n`);
          run.error('no-such-path', `findstr: cannot open ${f.value}`);
          failed = true;
          continue;
        }
        all.push(...hits);
      }
      const showName = all.length > 1 || o.s || files.some((f) => /[*?]/.test(f.value));
      for (const h of all) emitLines(showName ? h.label : null, splitLines(h.content), h.abs);
    }
    run.emit({ type: 'search', pattern: strings.join(' '), ignoreCase: o.i, invert: o.v, countOnly: false, files: results });
    run.status = failed && !any ? 2 : any ? 0 : 1;
    if (!any && !failed) run.error('no-match', 'findstr: no line matched');
  },
};

// ───────────────────────────── fc ─────────────────────────────

/** fc.exe text comparison (shared with PowerShell's fc.exe). */
export function fcRun(args: readonly WordToken[], run: Run): void {
  const o = { n: false, c: false, w: false };
  const files: WordToken[] = [];
  for (const a of args) {
    if (isSwitch(a)) {
      const s = a.value.toLowerCase();
      if (s === '/n') o.n = true;
      else if (s === '/c') o.c = true;
      else if (s === '/w') o.w = true;
      else if (s === '/l') continue;
      else if (s === '/b' || /^\/lb\d+$/.test(s) || /^\/\d+$/.test(s) || s === '/a' || s === '/u' || s === '/t') {
        run.unsupported(`fc ${a.value} is not simulated. Supported: /N /C /W /L.`, a);
        return;
      } else {
        run.err('FC: Invalid Switch\n');
        run.error('invalid-option', `fc: invalid switch ${a.value}`);
        run.status = 2;
        return;
      }
      continue;
    }
    files.push(a);
  }
  if (files.length !== 2) {
    run.err(files.length < 2 ? 'FC: Insufficient number of file specifications\n' : 'FC: Too many file specifications\n');
    run.error('usage', 'fc: needs two files');
    run.status = 2;
    return;
  }
  const [fa, fb] = files as [WordToken, WordToken];
  const read = (f: WordToken) => {
    const hit = run.find(f);
    if (!hit || !hit.found || hit.found.node.kind !== 'file') return null;
    return hit.found.node.content;
  };
  const ta = read(fa);
  const tb = read(fb);
  if (ta === null || tb === null) {
    const missing = ta === null ? fa.value : fb.value;
    run.err(`FC: cannot open ${missing.toUpperCase()} - No such file or folder\n\n`);
    run.error('no-such-path', `fc: cannot open ${missing}`);
    run.status = 2;
    return;
  }
  const nameA = fa.value;
  const nameB = fb.value.toUpperCase();
  const norm = (l: string) => {
    let t = l;
    if (o.c) t = t.toLowerCase();
    if (o.w) t = t.replace(/\s+/g, ' ').trim();
    return t;
  };
  const la = splitLines(ta);
  const lb = splitLines(tb);
  const hunks = diffHunks(la.map(norm), lb.map(norm));
  let out = `Comparing files ${nameA} and ${nameB}\n`;
  if (hunks.length === 0) {
    run.out(`${out}FC: no differences encountered\n\n`);
    run.status = 0;
    return;
  }
  const show = (lines: readonly string[], start: number, count: number) => {
    const rows: string[] = [];
    // The differing lines plus the next line that matches again (fc's resync line).
    for (let i = start; i < Math.min(lines.length, start + count + 1); i += 1) rows.push(`${o.n ? `${String(i + 1).padStart(5)}:  ` : ''}${lines[i] ?? ''}`);
    return rows;
  };
  for (const h of hunks) {
    const aStart = Math.max(0, h.aStart - (h.aLines.length === 0 ? 1 : 0));
    const bStart = Math.max(0, h.bStart - (h.bLines.length === 0 ? 1 : 0));
    const aCount = h.aLines.length + (h.aLines.length === 0 ? 1 : 0);
    const bCount = h.bLines.length + (h.bLines.length === 0 ? 1 : 0);
    out += `***** ${nameA}\n${show(la, aStart, aCount).join('\n')}\n***** ${nameB}\n${show(lb, bStart, bCount).join('\n')}\n*****\n\n`;
  }
  run.out(out);
  run.status = 1;
}

const fc: CommandDef = {
  meta: { name: 'fc', kind: 'external', verification: 'partial-simulation', omitted: ['/B binary comparison, /A abbreviated output, /LBn and /nn resync tuning, /U /T'] },
  pathArgs: (args) => args.filter((a) => !isSwitch(a)),
  run(args, run) {
    fcRun(args, run);
  },
};

// ───────────────────────────── powershell / pwsh started from cmd.exe ─────────────────────────────

/** Process-scope execution policy, kept as a PowerShell variable of the child session (see shell/script.ts). */
const PROCESS_POLICY_VAR = '__ExecutionPolicy_Process';
const POLICY_NAMES = ['Unrestricted', 'RemoteSigned', 'AllSigned', 'Restricted', 'Default', 'Bypass', 'Undefined'];

const POWERSHELL_FLAGS = ['noprofile', 'nologo', 'noninteractive', 'command', 'executionpolicy', 'file', 'encodedcommand', 'noexit', 'sta', 'mta', 'windowstyle', 'inputformat', 'outputformat'];

/** Quote a word again for the child's command line (the child parses it a second time). */
function requote(w: WordToken): string {
  if (!w.quoted) return w.raw;
  return /^".*"$/.test(w.raw) || /^'.*'$/.test(w.raw) ? w.raw : `'${w.value.replace(/'/g, "''")}'`;
}

/**
 * `powershell` / `pwsh` started from cmd.exe: a child PowerShell process runs `-Command "…"` or
 * `-File script.ps1 args` with the full windows-pwsh profile (reached through the late-bound hook, the
 * registry cannot import the profiles), then exits. `-ExecutionPolicy` sets the child's Process scope.
 */
function powershellCommand(name: string): CommandDef {
  return {
    meta: {
      name,
      kind: 'external',
      verification: 'partial-simulation',
      omitted: ['an interactive PowerShell session (only -Command "…" and -File run)', '-EncodedCommand', 'profile scripts (as with -NoProfile)'],
    },
    pathArgs: () => [],
    run(args, run, invokedAs) {
      let command: string | null = null;
      let policy: string | null = null;
      for (let i = 0; i < args.length; i += 1) {
        const a = args[i]!;
        const v = a.value;
        if (!a.quoted && /^[-/]/.test(v)) {
          const flag = v.slice(1).toLowerCase();
          const match = POWERSHELL_FLAGS.filter((f) => f.startsWith(flag));
          if (flag === 'c' || match[0] === 'command') {
            command = args.slice(i + 1).map((x) => (x.quoted ? x.value : x.raw)).join(' ');
            break;
          }
          if (match.length === 0) {
            run.err(`The argument '${v}' is not recognized as the name of a script file. Check the spelling of the name, or if a path was included, verify that the path is correct and try again.\n`);
            run.error('usage', `${invokedAs}: unknown argument ${v}`);
            run.status = 64;
            return;
          }
          if (match[0] === 'file' || flag === 'f') {
            const file = args[i + 1];
            if (!file) {
              run.err(`Missing the argument to the -File parameter.\n`);
              run.status = 64;
              return;
            }
            const rest = args.slice(i + 2).map(requote);
            const script = /[\\/]/.test(file.value) ? file.value : `.\\${file.value}`;
            command = [script, ...rest].join(' ');
            break;
          }
          if (match[0] === 'encodedcommand') {
            run.unsupported(`${invokedAs} -EncodedCommand is not simulated; use -Command "…".`, a);
            return;
          }
          if (match[0] === 'executionpolicy') {
            const value = args[i + 1]?.value ?? '';
            const known = POLICY_NAMES.find((p) => p.toLowerCase() === value.toLowerCase());
            if (!known) {
              run.err(`Invalid argument '${value}' to -ExecutionPolicy parameter.\n`);
              run.status = 64;
              return;
            }
            policy = known;
            i += 1;
            continue;
          }
          if (['windowstyle', 'inputformat', 'outputformat'].includes(match[0] ?? '')) i += 1;
          continue;
        }
        command = args.slice(i).map((x) => (x.quoted ? x.value : x.raw)).join(' ');
        break;
      }
      if (command === null) {
        run.unsupported(`An interactive ${invokedAs} session started from cmd.exe is not simulated. Run one line with ${invokedAs} -NoProfile -Command "…".`);
        return;
      }
      const world = policy === null ? run.world : { ...run.world, env: { ...run.world.env, psVars: { ...run.world.env.psVars, [PROCESS_POLICY_VAR]: policy } } };
      const state: TerminalState = {
        profile: run.localProfile,
        fixtureId: '',
        vfs: run.vfs,
        cwd: run.cwd,
        prevCwd: run.prevCwd,
        history: run.history,
        historyIndex: null,
        draft: '',
        transcript: [],
        lastStatus: 0,
        steps: 0,
        world,
        pending: null,
        closed: false,
        editor: null,
      };
      const inner = new Run(state, true, { profile: 'windows-pwsh', answers: run.answers });
      const def = profileById('windows-pwsh');
      inner.executor = (r, l) => runLine(r, def, l);
      try {
        runLine(inner, def, command);
      } finally {
        for (const e of inner.events) {
          if (e.type === 'output') {
            if (e.stream === 'stdout') run.out(e.text);
            else run.err(e.text);
          } else run.emit(e);
        }
        run.vfs = inner.vfs;
        // A child process: its environment changes end with it.
        run.world = { ...inner.world, env: run.world.env };
      }
      // powershell.exe exits 1 when the last command failed (with -File: the script's exit code).
      run.status = inner.status === 0 ? 0 : 1;
    },
  };
}

export function textCmd(): Readonly<Record<string, CommandDef>> {
  return { more, 'more.com': more, sort, 'sort.exe': sort, find, 'find.exe': find, findstr, 'findstr.exe': findstr, fc, 'fc.exe': fc, powershell: powershellCommand('powershell'), 'powershell.exe': powershellCommand('powershell.exe'), pwsh: powershellCommand('pwsh'), 'pwsh.exe': powershellCommand('pwsh.exe') };
}
