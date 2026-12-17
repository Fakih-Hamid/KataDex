/**
 * Command implementations shared by Linux/bash (GNU userland) and macOS/zsh (BSD userland).
 * The flavour object carries every wording difference so that no profile shares another's output.
 */
import type { Run } from '../exec.ts';
import { compilePattern, countOccurrences } from '../pattern.ts';
import type { CommandMeta, SearchFileResult, WordToken } from '../types.ts';
import { isRoot, parentPath, sortCLocale, splitLines } from '../vfs.ts';
import { bsdColumns, gnuColumns } from './columns.ts';
import { dashFreeArgs, NO_PATHS, type CommandDef } from './profile.ts';

export interface PosixFlavor {
  readonly shell: 'bash' | 'zsh';
  readonly userland: 'gnu' | 'bsd';
  readonly width: number;
  /** Absolute path of an external utility (for `type` / `whence`). */
  readonly externalPath: (name: string) => string;
}

export const POSIX_BUILTINS = ['cd', 'pwd', 'echo', 'history', 'help', 'type', 'whence', 'which'] as const;

function splitOptions(args: readonly WordToken[]): { flags: string[]; operands: WordToken[]; longOption?: WordToken } {
  const flags: string[] = [];
  const operands: WordToken[] = [];
  let longOption: WordToken | undefined;
  let endOfOptions = false;
  for (const arg of args) {
    if (!endOfOptions && !arg.quoted && arg.value === '--') {
      endOfOptions = true;
      continue;
    }
    if (!endOfOptions && !arg.quoted && arg.value.startsWith('--') && arg.value.length > 2) {
      longOption ??= arg;
      continue;
    }
    if (!endOfOptions && !arg.quoted && arg.value.startsWith('-') && arg.value.length > 1) {
      flags.push(...arg.value.slice(1));
      continue;
    }
    operands.push(arg);
  }
  return longOption ? { flags, operands, longOption } : { flags, operands };
}

/** Classify a missing path: a file in the middle of the path gives "Not a directory". */
export function missingKind(run: Run, absPath: string): 'no-such-path' | 'not-a-directory' {
  let current = absPath;
  while (!isRoot(current, run.vfs.style)) {
    current = parentPath(current, run.vfs.style);
    const node = run.node(current);
    if (node) return node.kind === 'file' ? 'not-a-directory' : 'no-such-path';
  }
  return 'no-such-path';
}

export function invalidOption(flavor: PosixFlavor, util: string, letter: string, usage: string, run: Run): void {
  if (flavor.userland === 'gnu') {
    run.err(`${util}: invalid option -- '${letter}'\nTry '${util} --help' for more information.\n`);
  } else {
    run.err(`${util}: invalid option -- ${letter}\n${usage}\n`);
  }
  run.error('invalid-option', `${util}: invalid option -${letter}`);
  run.status = flavor.userland === 'gnu' ? 2 : 1;
}

// ───────────────────────────── cd / pwd ─────────────────────────────

export function cdCommand(flavor: PosixFlavor): CommandDef {
  const meta: CommandMeta = {
    name: 'cd',
    kind: 'builtin',
    verification: flavor.shell === 'bash' ? 'simulated-verified' : 'partial-simulation',
    omitted: [
      'CDPATH search',
      flavor.shell === 'zsh' ? 'two-argument substitution form `cd old new`' : '-L/-P symlink handling',
      'auto_cd and named directories',
    ],
  };
  return {
    meta,
    pathArgs: dashFreeArgs,
    run(args, run) {
      const operands = args.filter((a) => a.quoted || !a.value.startsWith('-') || a.value === '-');
      const options = args.filter((a) => !a.quoted && a.value.startsWith('-') && a.value !== '-');
      for (const opt of options) {
        if (!/^-[LP]+$/.test(opt.value)) {
          if (flavor.shell === 'bash') {
            run.err(`bash: cd: ${opt.value}: invalid option\ncd: usage: cd [-L|[-P [-e]] [-@]] [dir]\n`);
          } else {
            run.err(`cd: bad option: ${opt.value}\n`);
          }
          run.error('invalid-option', `cd: invalid option ${opt.value}`);
          run.status = 1;
          return;
        }
      }
      if (operands.length > 1) {
        if (flavor.shell === 'zsh' && operands.length === 2) {
          const [oldTok] = operands;
          if (oldTok && run.cwd.includes(oldTok.value)) {
            run.unsupported('zsh `cd old new` substitutes `old` with `new` in the current path. This form is not simulated.');
            return;
          }
          run.err(`cd: string not in pwd: ${oldTok?.value ?? ''}\n`);
          run.error('too-many-arguments', `cd: string not in pwd: ${oldTok?.value ?? ''}`);
          run.stay(operands.map((o) => o.value).join(' '), 'two arguments: zsh tried to substitute the first in the current path; a name with spaces must be quoted');
          run.status = 1;
          return;
        }
        run.err(flavor.shell === 'bash' ? 'bash: cd: too many arguments\n' : 'cd: too many arguments\n');
        run.error('too-many-arguments', 'cd: too many arguments');
        run.stay(operands.map((o) => o.value).join(' '), 'too many arguments: a name with spaces must be quoted');
        run.status = 1;
        return;
      }
      const operand = operands[0];
      let target: string;
      let typed: string;
      if (!operand) {
        target = run.vfs.home;
        typed = '';
      } else if (operand.value === '-' && !operand.quoted) {
        if (run.prevCwd === null) {
          run.err(flavor.shell === 'bash' ? 'bash: cd: OLDPWD not set\n' : 'cd: no such entry in dir stack\n');
          run.error('oldpwd-unset', 'cd -: no previous directory');
          run.stay('-', 'no previous directory recorded yet');
          run.status = 1;
          return;
        }
        target = run.prevCwd;
        typed = '-';
      } else {
        const resolved = run.resolve(operand);
        if (resolved === undefined) return; // unreachable on POSIX (no drives)
        target = resolved;
        typed = operand.value;
      }
      const found = run.lookupPath(target);
      if (!found) {
        const kind = missingKind(run, target);
        if (kind === 'not-a-directory') {
          run.err(flavor.shell === 'bash' ? `bash: cd: ${typed}: Not a directory\n` : `cd: not a directory: ${typed}\n`);
          run.error('not-a-directory', `cd: ${typed}: not a directory`);
        } else {
          run.err(
            flavor.shell === 'bash'
              ? `bash: cd: ${typed}: No such file or directory\n`
              : `cd: no such file or directory: ${typed}\n`,
          );
          run.error('no-such-path', `cd: ${typed}: no such file or directory`);
        }
        run.stay(typed, `the shell looked for ${target} and found nothing`);
        run.status = 1;
        return;
      }
      if (found.node.kind !== 'dir') {
        run.err(flavor.shell === 'bash' ? `bash: cd: ${typed}: Not a directory\n` : `cd: not a directory: ${typed}\n`);
        run.error('not-a-directory', `cd: ${typed}: not a directory`);
        run.stay(typed, `${target} is a file, not a directory`);
        run.status = 1;
        return;
      }
      run.changeDirectory(target);
      if (typed === '-') run.out(`${run.cwd}\n`);
    },
  };
}

export function pwdCommand(flavor: PosixFlavor): CommandDef {
  return {
    meta: {
      name: 'pwd',
      kind: 'builtin',
      verification: flavor.shell === 'bash' ? 'simulated-verified' : 'partial-simulation',
      omitted: ['-P (physical path): pwd always prints the logical path'],
    },
    pathArgs: NO_PATHS,
    run(_args, run) {
      run.out(`${run.cwd}\n`);
      run.emit({ type: 'location-shown', path: run.canonical(run.cwd) });
    },
  };
}

// ───────────────────────────── ls ─────────────────────────────

export function lsCommand(flavor: PosixFlavor): CommandDef {
  const bsdUsage = 'usage: ls [-@ABCFGHILOPRSTUWabcdefghiklmnopqrstuvwxy1%,] [--color=when] [-D format] [file ...]';
  const columns = (names: readonly string[], run: Run, one: boolean): string =>
    one || !run.stdoutIsTerminal ? names.join('\n') + '\n' : flavor.userland === 'gnu' ? gnuColumns(names, flavor.width) : bsdColumns(names, flavor.width);
  return {
    meta: {
      name: 'ls',
      kind: 'external',
      verification: flavor.userland === 'gnu' ? 'simulated-verified' : 'unverified',
      omitted: [
        'colour output, -F indicators, sorting options other than name order',
        flavor.userland === 'bsd' ? 'exact BSD column spacing not compared with a reference machine' : 'dired/quoting styles',
      ],
    },
    pathArgs: dashFreeArgs,
    run(args, run) {
      const { flags, operands, longOption } = splitOptions(args);
      if (longOption) {
        run.unsupported(`Long options such as ${longOption.value} are not simulated for ls.`, longOption);
        return;
      }
      const opts = { one: false, all: false, almostAll: false, dirSelf: false };
      for (const f of flags) {
        if (f === '1') opts.one = true;
        else if (f === 'a') opts.all = true;
        else if (f === 'A') opts.almostAll = true;
        else if (f === 'd') opts.dirSelf = true;
        else if (f === 'l') {
          run.unsupported('ls -l (long listing with permissions, owner, size and date) is not simulated yet.');
          return;
        } else if ('CFGhrtSfR'.includes(f)) {
          run.unsupported(`ls -${f} is not simulated yet.`);
          return;
        } else {
          invalidOption(flavor, 'ls', f, bsdUsage, run);
          return;
        }
      }
      const typedOps = operands.length > 0 ? operands.map((o) => ({ typed: o.value, token: o as WordToken | string })) : [{ typed: '.', token: '.' as WordToken | string }];
      const files: { typed: string; dir: string; name: string }[] = [];
      const dirs: { typed: string; path: string; children: readonly string[] }[] = [];
      let status = 0;
      for (const op of typedOps) {
        const target = run.resolve(op.token);
        const found = target === undefined ? undefined : run.lookupPath(target);
        if (!found) {
          run.err(flavor.userland === 'gnu' ? `ls: cannot access '${op.typed}': No such file or directory\n` : `ls: ${op.typed}: No such file or directory\n`);
          run.error('no-such-path', `ls: ${op.typed}: no such file or directory`);
          status = flavor.userland === 'gnu' ? 2 : 1;
          continue;
        }
        if (found.node.kind !== 'dir' || opts.dirSelf) {
          files.push({ typed: op.typed, dir: parentPath(found.canonicalPath, run.vfs.style), name: found.node.name });
          continue;
        }
        const shown = found.node.children.map((c) => c.name).filter((n) => opts.all || opts.almostAll || !n.startsWith('.'));
        dirs.push({ typed: op.typed, path: found.canonicalPath, children: [...(opts.all ? ['.', '..'] : []), ...sortCLocale(shown)] });
      }
      const blocks: string[] = [];
      if (files.length > 0) {
        const sorted = [...files].sort((a, b) => (a.typed < b.typed ? -1 : a.typed > b.typed ? 1 : 0));
        blocks.push(columns(sorted.map((f) => f.typed), run, opts.one));
        const byDir = new Map<string, string[]>();
        for (const f of sorted) byDir.set(f.dir, [...(byDir.get(f.dir) ?? []), f.name]);
        for (const [dir, entries] of byDir) run.emit({ type: 'listing', dir, entries });
      }
      const sortedDirs = [...dirs].sort((a, b) => (a.typed < b.typed ? -1 : a.typed > b.typed ? 1 : 0));
      const headers = typedOps.length > 1;
      for (const d of sortedDirs) {
        run.emit({ type: 'listing', dir: d.path, entries: d.children });
        const body = d.children.length > 0 ? columns(d.children, run, opts.one) : '';
        blocks.push(headers ? `${d.typed}:\n${body}` : body);
      }
      const text = blocks.join(headers ? '\n' : '');
      if (text !== '') run.out(text);
      run.status = status;
    },
  };
}

// ───────────────────────────── cat / echo / clear / history ─────────────────────────────

export function catCommand(flavor: PosixFlavor): CommandDef {
  return {
    meta: {
      name: 'cat',
      kind: 'external',
      verification: 'partial-simulation',
      omitted: ['options -n -A -s', 'binary files (fixture images are placeholders)'],
    },
    pathArgs: dashFreeArgs,
    run(args, run) {
      const { flags, operands } = splitOptions(args);
      if (flags.length > 0) {
        run.unsupported(`cat -${flags.join('')} is not simulated yet; plain cat FILE is.`);
        return;
      }
      if (operands.length === 0) {
        if (run.stdin !== null) {
          run.out(run.stdin);
          return;
        }
        run.unsupported('cat without a file reads standard input (keyboard) until Ctrl-D. Not simulated: give a file name.');
        return;
      }
      for (const operand of operands) {
        const hit = run.find(operand);
        if (!hit) continue;
        if (!hit.found) {
          run.err(`cat: ${operand.value}: No such file or directory\n`);
          run.error('no-such-path', `cat: ${operand.value}: no such file or directory`);
          run.status = 1;
          continue;
        }
        if (hit.found.node.kind === 'dir') {
          run.err(`cat: ${operand.value}: Is a directory\n`);
          run.error('is-a-directory', `cat: ${operand.value}: is a directory`);
          run.status = 1;
          continue;
        }
        run.out(hit.found.node.content);
        run.emit({ type: 'file-read', path: hit.found.canonicalPath, lineCount: splitLines(hit.found.node.content).length });
      }
      void flavor;
    },
  };
}

export function echoCommand(flavor: PosixFlavor): CommandDef {
  return {
    meta: {
      name: 'echo',
      kind: 'builtin',
      verification: 'partial-simulation',
      omitted: ['-e escape interpretation', flavor.shell === 'zsh' ? 'zsh interprets backslash escapes by default' : '-E'],
    },
    pathArgs: NO_PATHS,
    run(args, run) {
      let words = args;
      let newline = true;
      const first = words[0];
      if (first && !first.quoted && first.value === '-n') {
        newline = false;
        words = words.slice(1);
      }
      run.out(words.map((w) => w.value).join(' ') + (newline ? '\n' : ''));
    },
  };
}

export function clearCommand(): CommandDef {
  return {
    meta: { name: 'clear', kind: 'external', verification: 'partial-simulation', omitted: ['scrollback handling (-x)'] },
    pathArgs: NO_PATHS,
    run(_args, run) {
      run.cleared = true;
      run.emit({ type: 'cleared' });
    },
  };
}

export function historyCommand(flavor: PosixFlavor): CommandDef {
  return {
    meta: {
      name: 'history',
      kind: 'builtin',
      verification: 'partial-simulation',
      omitted: [
        'history file, HISTSIZE limits, -c/-d options',
        flavor.shell === 'zsh' ? 'zsh `history` shows only the last 16 entries (fc -l); all entries are shown here' : 'timestamps (HISTTIMEFORMAT)',
      ],
    },
    pathArgs: NO_PATHS,
    run(args, run) {
      if (args.length > 0) {
        run.unsupported('history with arguments or options is not simulated yet.');
        return;
      }
      const lines = run.history.map((cmd, i) => `${String(i + 1).padStart(5)}  ${cmd}`);
      if (lines.length > 0) run.out(lines.join('\n') + '\n');
    },
  };
}

// ───────────────────────────── grep ─────────────────────────────

export function grepCommand(flavor: PosixFlavor): CommandDef {
  const bsdUsage =
    'usage: grep [-abcdDEFGHhIiJLlMmnOopqRSsUVvwXxZz] [-A num] [-B num] [-C[num]]\n' +
    '\t[-e pattern] [-f file] [--binary-files=value] [--color=when]\n' +
    '\t[--context[=num]] [--directories=action] [--label] [--line-buffered]\n' +
    '\t[--null] [pattern] [file ...]';
  return {
    meta: {
      name: 'grep',
      kind: 'external',
      verification: 'partial-simulation',
      omitted: [
        'reading standard input (pipelines are out of coverage)',
        'extended regex -E, -w, -x, -o, context -A/-B/-C, -r, -l, -q, -e/-f',
        'basic regex beyond ^ $ . [ ] * and escaped literals',
        'colour highlighting (GREP_COLORS)',
      ],
    },
    pathArgs: (args) => dashFreeArgs(args).slice(1),
    run(args, run) {
      const { flags, operands, longOption } = splitOptions(args);
      if (longOption) {
        run.unsupported(`Long options such as ${longOption.value} are not simulated for grep.`, longOption);
        return;
      }
      const opts = { n: false, c: false, i: false, v: false, h: false, H: false };
      for (const f of flags) {
        if (f === 'n') opts.n = true;
        else if (f === 'c') opts.c = true;
        else if (f === 'i' || f === 'y') opts.i = true;
        else if (f === 'v') opts.v = true;
        else if (f === 'h') opts.h = true;
        else if (f === 'H') opts.H = true;
        else if ('EFGPwxolqrRsABCefmZz'.includes(f)) {
          run.unsupported(`grep -${f} is not simulated yet. Supported options: -n -c -i -v (and combinations such as -ic).`);
          return;
        } else {
          invalidOption(flavor, 'grep', f, bsdUsage, run);
          if (flavor.userland === 'gnu') run.err('Usage: grep [OPTION]... PATTERNS [FILE]...\n');
          run.status = 2;
          return;
        }
      }
      const [patternTok, ...files] = operands;
      if (!patternTok) {
        run.err(
          flavor.userland === 'gnu'
            ? "Usage: grep [OPTION]... PATTERNS [FILE]...\nTry 'grep --help' for more information.\n"
            : `${bsdUsage}\n`,
        );
        run.status = 2;
        return;
      }
      if (files.length === 0) {
        run.unsupported('grep without a file reads standard input (keyboard or a pipeline). Not simulated: add the file name.');
        return;
      }
      const compiled = compilePattern(patternTok.value, 'bre', opts.i);
      if (!compiled.ok) {
        run.unsupported(compiled.reason, patternTok);
        return;
      }
      const showName = files.length > 1 ? !opts.h : opts.H;
      const results: SearchFileResult[] = [];
      let anySelected = false;
      let anyError = false;
      for (const fileTok of files) {
        const hit = run.find(fileTok);
        if (!hit) continue;
        if (!hit.found) {
          run.err(`grep: ${fileTok.value}: No such file or directory\n`);
          run.error('no-such-path', `grep: ${fileTok.value}: no such file or directory`);
          anyError = true;
          continue;
        }
        if (hit.found.node.kind === 'dir') {
          run.err(`grep: ${fileTok.value}: Is a directory\n`);
          run.error('is-a-directory', `grep: ${fileTok.value}: is a directory`);
          anyError = true;
          continue;
        }
        const lines = splitLines(hit.found.node.content);
        const matchedLines: number[] = [];
        let occurrences = 0;
        const outLines: string[] = [];
        lines.forEach((line, index) => {
          const matches = compiled.regex.test(line);
          occurrences += countOccurrences(compiled.regex, line);
          if (matches !== opts.v) {
            matchedLines.push(index + 1);
            if (!opts.c) {
              outLines.push(`${showName ? `${fileTok.value}:` : ''}${opts.n ? `${index + 1}:` : ''}${line}`);
            }
          }
        });
        if (opts.c) outLines.push(`${showName ? `${fileTok.value}:` : ''}${matchedLines.length}`);
        if (outLines.length > 0) run.out(outLines.join('\n') + '\n');
        if (matchedLines.length > 0) anySelected = true;
        results.push({ path: hit.found.canonicalPath, matchedLines, occurrences, totalLines: lines.length });
      }
      run.emit({
        type: 'search',
        pattern: patternTok.value,
        ignoreCase: opts.i,
        invert: opts.v,
        countOnly: opts.c,
        files: results,
      });
      run.status = anyError ? 2 : anySelected ? 0 : 1;
      if (!anyError && !anySelected) run.error('no-match', 'grep: no line selected');
    },
  };
}

// ───────────────────────────── help / type / whence ─────────────────────────────

const BASH_HELP =
  'GNU bash, version 5.2.21(1)-release (x86_64-pc-linux-gnu)\n' +
  "These shell commands are defined internally.  Type `help' to see this list.\n" +
  "Type `help name' to find out more about the function `name'.\n" +
  "Use `info bash' to find out more about the shell in general.\n" +
  "Use `man -k' or `info' to find out more about commands not in this list.\n" +
  '\n' +
  'A star (*) next to a name means that the command is disabled.\n' +
  '\n' +
  ' cd [-L|[-P [-e]] [-@]] [dir]                history [-c] [-d offset] [n] or histo>\n' +
  ' echo [-neE] [arg ...]                       pwd [-LP]\n' +
  ' help [-dms] [pattern ...]                   type [-afptP] name [name ...]\n';

export function helpCommand(): CommandDef {
  return {
    meta: {
      name: 'help',
      kind: 'builtin',
      verification: 'demonstration',
      omitted: ['the full builtin list (only simulated builtins are shown)', '`help NAME` detail pages'],
    },
    pathArgs: NO_PATHS,
    run(args, run) {
      if (args.length > 0) {
        run.unsupported('`help NAME` pages are not simulated; plain `help` prints a shortened list.');
        return;
      }
      run.out(BASH_HELP);
    },
  };
}

export type CommandCatalog = Readonly<Record<string, CommandDef>>;

/** `type` for bash, `type`/`whence`/`which` for zsh. */
export function typeCommand(flavor: PosixFlavor, lookupCatalog: () => CommandCatalog, variant: 'type' | 'whence' | 'which'): CommandDef {
  const name = variant;
  return {
    meta: {
      name,
      kind: 'builtin',
      verification: 'partial-simulation',
      omitted: ['-a/-p options', 'aliases and functions (clean profile has none)', 'PATH search beyond the pinned utilities'],
    },
    pathArgs: NO_PATHS,
    run(args, run, invokedAs) {
      let verbose = variant === 'type';
      const names: WordToken[] = [];
      for (const arg of args) {
        if (!arg.quoted && arg.value.startsWith('-')) {
          if (arg.value === '-v' && flavor.shell === 'zsh') verbose = true;
          else if (arg.value === '-t' || arg.value === '-a' || arg.value === '-p' || arg.value === '-c' || arg.value === '-w') {
            run.unsupported(`${invokedAs} ${arg.value} is not simulated yet.`);
            return;
          } else {
            run.err(flavor.shell === 'bash' ? `bash: type: ${arg.value}: invalid option\ntype: usage: type [-afptP] name [name ...]\n` : `${invokedAs}: bad option: ${arg.value}\n`);
            run.status = 1;
            return;
          }
          continue;
        }
        names.push(arg);
      }
      const catalog = lookupCatalog();
      for (const tok of names) {
        const def = catalog[tok.value];
        if (!def) {
          if (flavor.shell === 'bash') run.err(`bash: type: ${tok.value}: not found\n`);
          else if (variant === 'whence' && !verbose) {
            /* zsh whence prints nothing for an unknown name */
          } else run.err(`${tok.value} not found\n`);
          run.status = 1;
          continue;
        }
        const external = def.meta.kind === 'external';
        if (variant === 'which' && flavor.shell === 'zsh') {
          run.out(external ? `${flavor.externalPath(tok.value)}\n` : `${tok.value}: shell built-in command\n`);
        } else if (verbose) {
          run.out(external ? `${tok.value} is ${flavor.externalPath(tok.value)}\n` : `${tok.value} is a shell builtin\n`);
        } else {
          run.out(external ? `${flavor.externalPath(tok.value)}\n` : `${tok.value}\n`);
        }
      }
    },
  };
}
