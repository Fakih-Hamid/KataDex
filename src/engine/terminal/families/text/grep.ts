/**
 * grep for bash (GNU grep 3.11) and zsh (BSD grep 2.6.0-FreeBSD shipped with macOS 14).
 * Replaces the core profile's grep and keeps its practised behaviour (-n -c -i -v -h -H, the `search`
 * event, statuses 0/1/2) while adding standard input, -r/-R, -l/-L, -o, -w, -x, -q, -s, -E/-F/-G/-P,
 * -e, -Z and --include/--exclude/--exclude-dir.
 */
import type { Run } from '../../exec.ts';
import { compilePattern } from '../../pattern.ts';
import type { CommandDef } from '../../profiles/profile.ts';
import type { SearchFileResult, WordToken } from '../../types.ts';
import { joinPath, lookup, sortCLocale } from '../../vfs.ts';
import { countMatches, keyboardNotice, linesOf, literalRegex, translateRegex, type PosixFlavor } from './shared.ts';

const BSD_USAGE =
  'usage: grep [-abcdDEFGHhIiJLlMmnOopqRSsUVvwXxZz] [-A num] [-B num] [-C[num]]\n' +
  '\t[-e pattern] [-f file] [--binary-files=value] [--color=when]\n' +
  '\t[--context[=num]] [--directories=action] [--label] [--line-buffered]\n' +
  '\t[--null] [pattern] [file ...]';

const LONG: Readonly<Record<string, string>> = {
  'line-number': 'n',
  count: 'c',
  'ignore-case': 'i',
  'invert-match': 'v',
  'no-filename': 'h',
  'with-filename': 'H',
  recursive: 'r',
  'dereference-recursive': 'R',
  'files-with-matches': 'l',
  'files-without-match': 'L',
  'only-matching': 'o',
  'word-regexp': 'w',
  'line-regexp': 'x',
  quiet: 'q',
  silent: 'q',
  'no-messages': 's',
  'extended-regexp': 'E',
  'fixed-strings': 'F',
  'basic-regexp': 'G',
  'perl-regexp': 'P',
  null: 'Z',
  regexp: 'e',
};

function globToRegex(glob: string): RegExp {
  let out = '';
  for (const c of glob) out += c === '*' ? '.*' : c === '?' ? '.' : /[\\^$.+()[\]{}|]/.test(c) ? `\\${c}` : c;
  return new RegExp(`^${out}$`);
}

interface GrepOpts {
  n: boolean;
  c: boolean;
  i: boolean;
  v: boolean;
  h: boolean;
  H: boolean;
  r: boolean;
  l: boolean;
  L: boolean;
  o: boolean;
  w: boolean;
  x: boolean;
  q: boolean;
  s: boolean;
  Z: boolean;
  mode: 'G' | 'E' | 'F' | 'P';
  patterns: string[];
  include: string[];
  exclude: string[];
  excludeDir: string[];
}

export function grepCommand(flavor: PosixFlavor): CommandDef {
  const gnu = flavor.userland === 'gnu';
  return {
    meta: {
      name: 'grep',
      kind: 'external',
      verification: 'partial-simulation',
      omitted: [
        'context lines -A/-B/-C, -f FILE, -m NUM, --color highlighting',
        'regex features beyond POSIX classes, groups, alternation, intervals and back-references (PCRE: JavaScript-compatible subset)',
        'the GNU \\| \\+ \\? extensions in basic regular expressions (use -E)',
        'directory order in -r: entries are visited in sorted order (real grep follows the filesystem order)',
        'binary-file detection',
      ],
    },
    pathArgs: (args) => {
      const plain = args.filter((a) => a.quoted || !a.value.startsWith('-') || a.value === '-');
      return args.some((a) => !a.quoted && (a.value === '-e' || a.value.startsWith('--regexp'))) ? plain : plain.slice(1);
    },
    run(args, run) {
      const o: GrepOpts = { n: false, c: false, i: false, v: false, h: false, H: false, r: false, l: false, L: false, o: false, w: false, x: false, q: false, s: false, Z: false, mode: 'G', patterns: [], include: [], exclude: [], excludeDir: [] };
      const operands: WordToken[] = [];
      let explicitPattern = false;
      let end = false;
      for (let i = 0; i < args.length; i += 1) {
        const arg = args[i]!;
        const v = arg.value;
        if (end || !v.startsWith('-') || v === '-') {
          operands.push(arg);
          continue;
        }
        if (v === '--') {
          end = true;
          continue;
        }
        if (v.startsWith('--')) {
          const [name = '', value] = v.slice(2).split('=', 2);
          if (name === 'color' || name === 'colour') continue;
          if (name === 'include' || name === 'exclude' || name === 'exclude-dir') {
            const val = value ?? args[++i]?.value;
            if (val === undefined) {
              run.err(gnu ? `grep: option '--${name}' requires an argument\nUsage: grep [OPTION]... PATTERNS [FILE]...\nTry 'grep --help' for more information.\n` : `${BSD_USAGE}\n`);
              run.status = 2;
              return;
            }
            (name === 'include' ? o.include : name === 'exclude' ? o.exclude : o.excludeDir).push(val);
            continue;
          }
          const letter = LONG[name];
          if (letter === undefined) {
            if (['after-context', 'before-context', 'context', 'file', 'max-count'].includes(name)) {
              run.unsupported(`grep --${name} is not simulated yet.`);
              return;
            }
            run.err(gnu ? `grep: unrecognized option '${v}'\nUsage: grep [OPTION]... PATTERNS [FILE]...\nTry 'grep --help' for more information.\n` : `grep: unrecognized option \`${v}'\n${BSD_USAGE}\n`);
            run.error('invalid-option', `grep: unrecognized option ${v}`);
            run.status = 2;
            return;
          }
          if (letter === 'e') {
            const val = value ?? args[++i]?.value;
            if (val !== undefined) {
              o.patterns.push(val);
              explicitPattern = true;
            }
            continue;
          }
          if (!apply(o, letter)) return;
          continue;
        }
        for (let j = 1; j < v.length; j += 1) {
          const letter = v[j] ?? '';
          if (letter === 'e') {
            const rest = v.slice(j + 1);
            const val = rest !== '' ? rest : args[++i]?.value;
            if (val === undefined) {
              run.err(gnu ? "grep: option requires an argument -- 'e'\nUsage: grep [OPTION]... PATTERNS [FILE]...\nTry 'grep --help' for more information.\n" : `grep: option requires an argument -- e\n${BSD_USAGE}\n`);
              run.status = 2;
              return;
            }
            o.patterns.push(val);
            explicitPattern = true;
            break;
          }
          if ('ABCfm'.includes(letter)) {
            run.unsupported(`grep -${letter} is not simulated yet. Supported: -n -c -i -v -r -l -L -o -w -x -q -s -h -H -E -F -P -e -Z.`);
            return;
          }
          if (letter === 'P' && !gnu) {
            run.err(`grep: invalid option -- P\n${BSD_USAGE}\n`);
            run.error('invalid-option', 'grep: invalid option -P');
            run.status = 2;
            return;
          }
          if (!apply(o, letter)) {
            if (gnu) run.err(`grep: invalid option -- '${letter}'\nUsage: grep [OPTION]... PATTERNS [FILE]...\nTry 'grep --help' for more information.\n`);
            else run.err(`grep: invalid option -- ${letter}\n${BSD_USAGE}\n`);
            run.error('invalid-option', `grep: invalid option -${letter}`);
            run.status = 2;
            return;
          }
        }
      }
      if (!explicitPattern) {
        const p = operands.shift();
        if (!p) {
          run.err(gnu ? "Usage: grep [OPTION]... PATTERNS [FILE]...\nTry 'grep --help' for more information.\n" : `${BSD_USAGE}\n`);
          run.error('usage', 'grep: missing pattern');
          run.status = 2;
          return;
        }
        o.patterns.push(...p.value.split('\n'));
      }
      const pattern = o.patterns.join('\n');
      // Compile.
      const regexes: RegExp[] = [];
      for (const p of o.patterns) {
        let re: RegExp;
        if (o.mode === 'F') re = literalRegex(p, o.i);
        else if (o.mode === 'G' && !/\[\[:|\\[(){}1-9<>wWsSbB]/.test(p)) {
          // Plain basic patterns keep the core compiler (practised behaviour and its honest limits).
          const c = compilePattern(p, 'bre', o.i);
          if (!c.ok) {
            run.unsupported(c.reason);
            return;
          }
          re = c.regex;
        } else {
          const t = translateRegex(p, o.mode === 'G' ? 'bre' : o.mode === 'E' ? 'ere' : 'pcre', { ignoreCase: o.i });
          if (!t.ok) {
            if (t.syntax) {
              run.err(`grep: ${t.reason}\n`);
              run.status = 2;
              return;
            }
            run.unsupported(t.reason);
            return;
          }
          if (gnu) for (const w of t.warnings) run.err(`grep: warning: ${w}\n`);
          re = t.regex;
        }
        if (o.x) re = new RegExp(`^(?:${re.source})$`, re.flags);
        else if (o.w) re = new RegExp(`(?<![A-Za-z0-9_])(?:${re.source})(?![A-Za-z0-9_])`, re.flags);
        regexes.push(re);
      }
      // Inputs.
      interface Input {
        label: string;
        path: string;
        text: string;
      }
      const inputs: Input[] = [];
      let anyError = false;
      if (operands.length === 0) {
        if (o.r && gnu) {
          collect(run, run.cwd, '', o, inputs);
        } else if (run.stdin !== null) {
          inputs.push({ label: '(standard input)', path: '(standard input)', text: run.stdin });
        } else {
          if (o.r) run.err('grep: warning: recursive search of stdin\n');
          keyboardNotice(run, 'grep');
          return;
        }
      }
      for (const op of operands) {
        if (op.value === '-' && !op.quoted) {
          inputs.push({ label: '(standard input)', path: '(standard input)', text: run.stdin ?? '' });
          continue;
        }
        const hit = run.find(op);
        if (!hit || !hit.found) {
          if (!o.s) {
            run.err(`grep: ${op.value}: No such file or directory\n`);
            run.error('no-such-path', `grep: ${op.value}: no such file or directory`);
          }
          anyError = true;
          continue;
        }
        if (hit.found.node.kind === 'dir') {
          if (o.r) {
            collect(run, hit.found.canonicalPath, op.value, o, inputs);
            continue;
          }
          if (!o.s) {
            run.err(`grep: ${op.value}: Is a directory\n`);
            run.error('is-a-directory', `grep: ${op.value}: is a directory`);
          }
          anyError = true;
          continue;
        }
        if (hit.found.node.kind === 'file') inputs.push({ label: op.value, path: hit.found.canonicalPath, text: hit.found.node.content });
      }
      const multi = operands.length > 1 || o.r;
      const showName = o.h ? false : o.H || multi;
      const sep = o.Z ? '\0' : ':';
      const results: SearchFileResult[] = [];
      let anySelected = false;
      const out: string[] = [];
      for (const input of inputs) {
        const lines = linesOf(input.text);
        const matched: number[] = [];
        let occurrences = 0;
        const fileOut: string[] = [];
        lines.forEach((line, index) => {
          const hits = regexes.filter((re) => re.test(line));
          for (const re of regexes) occurrences += countMatches(re, line);
          const selected = (hits.length > 0) !== o.v;
          if (!selected) return;
          matched.push(index + 1);
          if (o.c || o.l || o.L || o.q) return;
          const prefix = `${showName ? `${input.label}${sep}` : ''}${o.n ? `${index + 1}:` : ''}`;
          if (o.o && !o.v) {
            for (const re of hits) {
              const g = new RegExp(re.source, `${re.flags}g`);
              let m: RegExpExecArray | null;
              while ((m = g.exec(line)) !== null) {
                if (m[0] === '') {
                  g.lastIndex += 1;
                  continue;
                }
                fileOut.push(`${prefix}${m[0]}`);
              }
            }
          } else if (!o.o) fileOut.push(`${prefix}${line}`);
        });
        if (o.l) {
          if (matched.length > 0) out.push(`${input.label}${o.Z ? '\0' : '\n'}`);
        } else if (o.L) {
          if (matched.length === 0) out.push(`${input.label}${o.Z ? '\0' : '\n'}`);
        } else if (o.c) out.push(`${showName ? `${input.label}${sep}` : ''}${matched.length}\n`);
        else if (fileOut.length > 0) out.push(`${fileOut.join('\n')}\n`);
        if (matched.length > 0) anySelected = true;
        results.push({ path: input.path, matchedLines: matched, occurrences, totalLines: lines.length });
      }
      if (!o.q) run.out(out.join(''));
      run.emit({ type: 'search', pattern, ignoreCase: o.i, invert: o.v, countOnly: o.c, files: results });
      if (o.q && anySelected) run.status = 0;
      else run.status = anyError ? 2 : anySelected ? 0 : 1;
      if (!anyError && !anySelected) run.error('no-match', 'grep: no line selected');
    },
  };

  function apply(o: GrepOpts, letter: string): boolean {
    switch (letter) {
      case 'n':
      case 'c':
      case 'v':
      case 'h':
      case 'H':
      case 'l':
      case 'L':
      case 'o':
      case 'w':
      case 'x':
      case 'q':
      case 's':
      case 'Z':
        o[letter] = true;
        return true;
      case 'i':
      case 'y':
        o.i = true;
        return true;
      case 'r':
      case 'R':
        o.r = true;
        return true;
      case 'E':
      case 'F':
      case 'G':
      case 'P':
        o.mode = letter;
        return true;
      case 'I':
      case 'a':
      case 'U':
        return true;
      default:
        return false;
    }
  }
}

/** Files below a directory, depth-first in sorted order, with labels as grep prints them. */
function collect(run: Run, absDir: string, label: string, o: GrepOpts, out: { label: string; path: string; text: string }[]): void {
  const found = lookup(run.vfs, absDir);
  if (!found || found.node.kind !== 'dir') return;
  const style = run.vfs.style;
  const names = sortCLocale(found.node.children.map((c) => c.name));
  for (const name of names) {
    const child = found.node.children.find((c) => c.name === name);
    if (!child) continue;
    const childLabel = label === '' ? name : label.endsWith('/') ? `${label}${name}` : `${label}/${name}`;
    const childPath = joinPath(found.canonicalPath, name, style);
    if (child.kind === 'dir') {
      if (o.excludeDir.some((g) => globToRegex(g).test(name))) continue;
      collect(run, childPath, childLabel, o, out);
    } else if (child.kind === 'file') {
      if (o.include.length > 0 && !o.include.some((g) => globToRegex(g).test(name))) continue;
      if (o.exclude.some((g) => globToRegex(g).test(name))) continue;
      out.push({ label: childLabel, path: childPath, text: child.content });
    }
  }
}
