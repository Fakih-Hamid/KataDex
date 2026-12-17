/**
 * sed for bash (GNU sed 4.9) and zsh (BSD sed on macOS 14). Covered: s/RE/REPL/FLAGS (g, i/I, p, N,
 * & and \1–\9 in the replacement, any delimiter), d, p, q, = ; addresses N, $, /RE/ and ranges A,B;
 * options -n, -e, -E/-r, -i. The -i difference is modelled exactly: GNU takes an optional suffix glued
 * to -i (`-i`, `-i.bak`); BSD always takes the next argument as the suffix (`-i ''`, `-i .bak`), so
 * `sed -i 's/a/b/' f` on macOS uses the script as a suffix and then fails to parse the file name.
 */
import type { Run } from '../../exec.ts';
import type { CommandDef } from '../../profiles/profile.ts';
import type { WordToken } from '../../types.ts';
import { baseName, parentPath } from '../../vfs.ts';
import { keyboardNotice, linesOf, mayWrite, reportReadError, translateRegex, writeText, type PosixFlavor } from './shared.ts';

type Address = { kind: 'line'; n: number } | { kind: 'last' } | { kind: 're'; re: RegExp };

interface Cmd {
  a1: Address | null;
  a2: Address | null;
  negate: boolean;
  op: 's' | 'd' | 'p' | 'q' | '=';
  re?: RegExp;
  repl?: string;
  global?: boolean;
  print?: boolean;
  nth?: number;
}

class SedError extends Error {
  constructor(
    readonly gnu: string,
    readonly bsd: string,
  ) {
    super(gnu);
  }
}

function parseScript(script: string, ere: boolean, exprIndex: number): Cmd[] {
  const cmds: Cmd[] = [];
  let i = 0;
  const n = script.length;
  const gnuErr = (msg: string, at: number) => new SedError(`sed: -e expression #${exprIndex}, char ${at}: ${msg}`, `sed: 1: "${script}": ${msg}`);
  const regexAt = (delim: string): { re: RegExp; source: string } => {
    let src = '';
    i += 1; // skip delimiter
    while (i < n && script[i] !== delim) {
      if (script[i] === '\\' && i + 1 < n) {
        src += script[i + 1] === delim ? delim : `\\${script[i + 1]}`;
        i += 2;
        continue;
      }
      src += script[i];
      i += 1;
    }
    if (i >= n) throw new SedError(`sed: -e expression #${exprIndex}, char ${i}: unterminated address regex`, `sed: 1: "${script}": unterminated regular expression`);
    i += 1;
    const t = translateRegex(src, ere ? 'ere' : 'bre');
    if (!t.ok) throw new SedError(`sed: -e expression #${exprIndex}, char ${i}: ${t.reason}`, `sed: 1: "${script}": RE error: ${t.reason}`);
    return { re: t.regex, source: src };
  };
  const address = (): Address | null => {
    const c = script[i];
    if (c === undefined) return null;
    if (/\d/.test(c)) {
      let num = '';
      while (i < n && /\d/.test(script[i] ?? '')) num += script[i++];
      return { kind: 'line', n: Number(num) };
    }
    if (c === '$') {
      i += 1;
      return { kind: 'last' };
    }
    if (c === '/') return { kind: 're', re: regexAt('/').re };
    return null;
  };
  while (i < n) {
    while (i < n && /[\s;]/.test(script[i] ?? '')) i += 1;
    if (i >= n) break;
    const a1 = address();
    let a2: Address | null = null;
    if (a1 && script[i] === ',') {
      i += 1;
      a2 = address();
      if (!a2) throw gnuErr('unexpected `,\'', i);
    }
    while (i < n && script[i] === ' ') i += 1;
    let negate = false;
    if (script[i] === '!') {
      negate = true;
      i += 1;
    }
    const op = script[i];
    if (op === undefined) throw new SedError(`sed: -e expression #${exprIndex}, char ${i}: missing command`, `sed: 1: "${script}": command expected`);
    if (op === 's') {
      const delim = script[i + 1];
      if (delim === undefined || delim === '\n' || delim === '\\') throw new SedError(`sed: -e expression #${exprIndex}, char ${i + 1}: unterminated \`s' command`, `sed: 1: "${script}": unterminated substitute pattern`);
      i += 1;
      let src = '';
      i += 1;
      while (i < n && script[i] !== delim) {
        if (script[i] === '\\' && i + 1 < n) {
          src += script[i + 1] === delim ? (/[.*[\]^$]/.test(delim) ? `\\${delim}` : delim) : `\\${script[i + 1]}`;
          i += 2;
          continue;
        }
        src += script[i];
        i += 1;
      }
      if (i >= n) throw new SedError(`sed: -e expression #${exprIndex}, char ${n}: unterminated \`s' command`, `sed: 1: "${script}": unterminated substitute pattern`);
      i += 1;
      let repl = '';
      while (i < n && script[i] !== delim) {
        if (script[i] === '\\' && i + 1 < n) {
          repl += script[i + 1] === delim ? delim : `\\${script[i + 1]}`;
          i += 2;
          continue;
        }
        repl += script[i];
        i += 1;
      }
      if (i >= n) throw new SedError(`sed: -e expression #${exprIndex}, char ${n}: unterminated \`s' command`, `sed: 1: "${script}": unterminated substitute in replacement`);
      i += 1;
      let global = false;
      let print = false;
      let ignore = false;
      let nth = 1;
      while (i < n && !/[\s;}]/.test(script[i] ?? '')) {
        const f = script[i] ?? '';
        if (f === 'g') global = true;
        else if (f === 'p') print = true;
        else if (f === 'i' || f === 'I') ignore = true;
        else if (/\d/.test(f)) nth = Number(f);
        else throw new SedError(`sed: -e expression #${exprIndex}, char ${i + 1}: unknown option to \`s'`, `sed: 1: "${script}": bad flag in substitute command: '${f}'`);
        i += 1;
      }
      const t = translateRegex(src, ere ? 'ere' : 'bre', { ignoreCase: ignore });
      if (!t.ok) throw new SedError(`sed: -e expression #${exprIndex}, char ${i}: ${t.reason}`, `sed: 1: "${script}": RE error: ${t.reason}`);
      cmds.push({ a1, a2, negate, op: 's', re: t.regex, repl, global, print, nth });
      continue;
    }
    if (op === 'd' || op === 'p' || op === 'q' || op === '=') {
      i += 1;
      cmds.push({ a1, a2, negate, op });
      continue;
    }
    if ('aicyhHgGxnNDPlrwbt{}:'.includes(op)) {
      throw new SedError(`unsupported:${op}`, `unsupported:${op}`);
    }
    throw new SedError(`sed: -e expression #${exprIndex}, char ${i + 1}: unknown command: \`${op}'`, `sed: 1: "${script}": invalid command code ${op}`);
  }
  return cmds;
}

function replaceWith(match: RegExpExecArray, repl: string): string {
  let out = '';
  for (let k = 0; k < repl.length; k += 1) {
    const c = repl[k] ?? '';
    if (c === '\\' && k + 1 < repl.length) {
      const d = repl[k + 1] ?? '';
      if (/\d/.test(d)) out += match[Number(d)] ?? '';
      else if (d === 'n') out += '\n';
      else if (d === 't') out += '\t';
      else out += d;
      k += 1;
      continue;
    }
    out += c === '&' ? match[0] : c;
  }
  return out;
}

function substitute(line: string, cmd: Cmd): { text: string; changed: boolean } {
  const re = new RegExp(cmd.re!.source, `${cmd.re!.flags.replace('g', '')}g`);
  let out = '';
  let last = 0;
  let count = 0;
  let changed = false;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    count += 1;
    if (count >= (cmd.nth ?? 1) && (cmd.global || count === (cmd.nth ?? 1))) {
      out += line.slice(last, m.index) + replaceWith(m, cmd.repl ?? '');
      last = m.index + m[0].length;
      changed = true;
      if (!cmd.global) break;
    }
    if (m[0] === '') re.lastIndex += 1;
  }
  return { text: out + line.slice(last), changed };
}

function matches(addr: Address, line: string, n: number, last: boolean): boolean {
  if (addr.kind === 'line') return n === addr.n;
  if (addr.kind === 'last') return last;
  return addr.re.test(line);
}

/** Run a parsed script over lines; returns the output text. */
function execute(cmds: readonly Cmd[], lines: readonly string[], quiet: boolean, trailingNewline: boolean): string {
  let out = '';
  const active = cmds.map(() => false);
  for (let k = 0; k < lines.length; k += 1) {
    let space = lines[k] ?? '';
    const n = k + 1;
    const last = k === lines.length - 1;
    let deleted = false;
    let quit = false;
    for (let c = 0; c < cmds.length; c += 1) {
      const cmd = cmds[c]!;
      let selected: boolean;
      if (!cmd.a1) selected = true;
      else if (!cmd.a2) selected = matches(cmd.a1, space, n, last);
      else if (active[c]) {
        selected = true;
        const end = cmd.a2.kind === 'line' ? n >= cmd.a2.n : matches(cmd.a2, space, n, last);
        if (end) active[c] = false;
      } else if (matches(cmd.a1, space, n, last)) {
        selected = true;
        const endsNow = cmd.a2.kind === 'line' && cmd.a2.n <= n;
        active[c] = !endsNow;
      } else selected = false;
      if (cmd.negate) selected = !selected;
      if (!selected) continue;
      if (cmd.op === 'd') {
        deleted = true;
        break;
      }
      if (cmd.op === 'p') out += `${space}\n`;
      if (cmd.op === '=') out += `${n}\n`;
      if (cmd.op === 'q') {
        quit = true;
        break;
      }
      if (cmd.op === 's') {
        const r = substitute(space, cmd);
        space = r.text;
        if (r.changed && cmd.print) out += `${space}\n`;
      }
    }
    if (!deleted && !quiet) out += last && !trailingNewline ? space : `${space}\n`;
    if (quit) break;
  }
  return out;
}

export function sedCommand(flavor: PosixFlavor): CommandDef {
  const gnu = flavor.userland === 'gnu';
  const usage = 'usage: sed script [-Ealnru] [-i extension] [file ...]\n\tsed [-Ealnu] [-i extension] [-e script] ... [-f script_file] ... [file ...]';
  return {
    meta: {
      name: 'sed',
      kind: 'external',
      verification: 'partial-simulation',
      omitted: ['commands other than s, d, p, q and = (a, i, c, y, hold space, branches, w, r)', '-f script files', 'GNU 0~step and addr,+N addresses'],
    },
    pathArgs: (args) => {
      const plain = args.filter((a) => a.quoted || !a.value.startsWith('-'));
      return args.some((a) => !a.quoted && a.value === '-e') ? plain : plain.slice(1);
    },
    run(args, run) {
      const scripts: string[] = [];
      const files: WordToken[] = [];
      let quiet = false;
      let ere = false;
      let inPlace: string | null = null;
      for (let i = 0; i < args.length; i += 1) {
        const a = args[i]!;
        const v = a.value;
        if (a.quoted || !v.startsWith('-') || v === '-') {
          if (scripts.length === 0 && !args.slice(0, i).some((x) => !x.quoted && (x.value === '-e' || x.value === '--expression'))) scripts.push(v);
          else files.push(a);
          continue;
        }
        if (v === '--in-place' || v.startsWith('--in-place=')) {
          inPlace = v.includes('=') ? v.slice(v.indexOf('=') + 1) : '';
          continue;
        }
        if (v === '--quiet' || v === '--silent') {
          quiet = true;
          continue;
        }
        if (v === '--regexp-extended') {
          ere = true;
          continue;
        }
        if (v === '--expression' || v.startsWith('--expression=')) {
          const s = v.includes('=') ? v.slice(v.indexOf('=') + 1) : args[++i]?.value;
          if (s !== undefined) scripts.push(s);
          continue;
        }
        if (v.startsWith('--')) {
          run.err(gnu ? `sed: unrecognized option '${v}'\nUsage: sed [OPTION]... {script-only-if-no-other-script} [input-file]...\n` : `sed: unrecognized option \`${v}'\n${usage}\n`);
          run.status = 1;
          return;
        }
        for (let j = 1; j < v.length; j += 1) {
          const c = v[j] ?? '';
          if (c === 'n') quiet = true;
          else if (c === 'E' || c === 'r') ere = true;
          else if (c === 'u' || c === 's') continue;
          else if (c === 'e') {
            const rest = v.slice(j + 1);
            const s = rest !== '' ? rest : args[++i]?.value;
            if (s !== undefined) scripts.push(s);
            break;
          } else if (c === 'i') {
            const rest = v.slice(j + 1);
            if (gnu) inPlace = rest;
            else if (rest !== '') inPlace = rest;
            else {
              const next = args[++i];
              inPlace = next?.value ?? '';
            }
            break;
          } else if (c === 'f') {
            run.unsupported('sed -f (script from a file) is not simulated; give the script with -e.');
            return;
          } else {
            run.err(gnu ? `sed: invalid option -- '${c}'\nUsage: sed [OPTION]... {script-only-if-no-other-script} [input-file]...\n` : `sed: illegal option -- ${c}\n${usage}\n`);
            run.error('invalid-option', `sed: invalid option -${c}`);
            run.status = 1;
            return;
          }
        }
      }
      if (scripts.length === 0) {
        run.err(gnu ? 'Usage: sed [OPTION]... {script-only-if-no-other-script} [input-file]...\n' : `${usage}\n`);
        run.error('usage', 'sed: missing script');
        run.status = gnu ? 1 : 1;
        return;
      }
      let cmds: Cmd[];
      try {
        cmds = scripts.flatMap((s, k) => parseScript(s, ere, k + 1));
      } catch (e) {
        if (!(e instanceof SedError)) throw e;
        if (e.gnu.startsWith('unsupported:')) {
          run.unsupported(`The sed command ${e.gnu.slice(12)} is not simulated. Covered: s, d, p, q and = with line, $ and /regex/ addresses.`);
          return;
        }
        run.err(`${gnu ? e.gnu : e.bsd}\n`);
        run.error('usage', 'sed: script error');
        run.status = 1;
        return;
      }
      if (inPlace !== null) {
        if (files.length === 0) {
          run.err(gnu ? 'sed: no input files\n' : 'sed: -i may not be used with stdin\n');
          run.status = gnu ? 1 : 1;
          return;
        }
        for (const f of files) {
          const hit = run.find(f);
          if (!hit || !hit.found) {
            reportReadError(run, flavor, 'sed', f.value, 'missing');
            run.status = gnu ? 2 : 1;
            continue;
          }
          if (hit.found.node.kind !== 'file') {
            reportReadError(run, flavor, 'sed', f.value, 'dir');
            run.status = gnu ? 4 : 1;
            continue;
          }
          const original = hit.found.node.content;
          const result = execute(cmds, linesOf(original), quiet, original.endsWith('\n') || original === '');
          if (!mayWrite(run, hit.found.canonicalPath)) {
            // sed -i writes a temporary file next to the original, then renames it.
            const dir = parentPath(hit.found.canonicalPath, run.vfs.style);
            run.err(gnu ? `sed: couldn't open temporary file ${dir}/sedAb12Cd: Permission denied\n` : `sed: ${dir}/.!12345!${baseName(hit.found.canonicalPath, 'posix')}: Permission denied\n`);
            run.error('permission-denied', `sed: cannot write ${f.value}`);
            run.status = gnu ? 4 : 1;
            continue;
          }
          if (inPlace !== '') {
            const backup = inPlace.includes('*') ? inPlace.replace(/\*/g, f.value) : `${hit.found.canonicalPath}${inPlace}`;
            const abs = run.resolve(backup);
            if (abs !== undefined) writeText(run, abs, original);
          }
          writeText(run, hit.found.canonicalPath, result);
        }
        return;
      }
      if (files.length === 0) {
        if (run.stdin === null) {
          keyboardNotice(run, 'sed');
          return;
        }
        run.out(execute(cmds, linesOf(run.stdin), quiet, run.stdin.endsWith('\n') || run.stdin === ''));
        return;
      }
      let text = '';
      let failed = false;
      for (const f of files) {
        const hit = run.find(f);
        if (!hit || !hit.found || hit.found.node.kind !== 'file') {
          reportReadError(run, flavor, 'sed', f.value, hit?.found ? 'dir' : 'missing');
          failed = true;
          continue;
        }
        text += hit.found.node.content;
      }
      run.out(execute(cmds, linesOf(text), quiet, text.endsWith('\n') || text === ''));
      if (failed) run.status = gnu ? 2 : 1;
    },
  };
}

export type { Run };
