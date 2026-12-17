/**
 * Windows 11 / cmd.exe (Command Processor 10.0), en-US, Windows Terminal, 80×24.
 * Prompt is the default $P$G. cmd prints an empty line before every prompt.
 */
import type { Run } from '../exec.ts';
import { CMD_LEX, joinWords } from '../parser.ts';
import { compilePattern, countOccurrences } from '../pattern.ts';
import type { CommandMeta, ProfileMeta, SearchFileResult, VfsNode, WordToken } from '../types.ts';
import { familyCmd } from '../families/index.ts';
import { cmdSlashHelp } from '../families/shell/help.ts';
import { fileSize, isRoot, parentPath, sortNtfs, splitLines } from '../vfs.ts';
import { cmdDateTime, groupThousands } from './format.ts';

const FREE_BYTES = 107_374_182_400; // fixed fictional free space: 100 GiB (the golden transcript pins it)
import { metaList, NO_PATHS, slashFreeArgs, type CommandDef, type ProfileDef, type ResolvedCommand } from './profile.ts';

const VOLUME_SERIAL = '1A2B-3C4D'; // fictional, documented volatile field

function isSwitch(tok: WordToken): boolean {
  return tok.raw.startsWith('/') && tok.value.length > 1;
}

function syntaxIncorrect(run: Run): void {
  run.err('The syntax of the command is incorrect.\n');
  run.error('syntax-error', 'The syntax of the command is incorrect.');
  run.status = 1;
}

// ───────────────────────────── cd / chdir ─────────────────────────────

const cdMeta: CommandMeta = {
  name: 'cd',
  kind: 'internal',
  verification: 'partial-simulation',
  aliases: ['chdir'],
  omitted: ['per-drive current directories and the /D switch (only C: exists)', 'exact spacing preservation in unquoted names'],
};

const cd: CommandDef = {
  meta: cdMeta,
  pathArgs: (args) => {
    const operands = slashFreeArgs(args);
    const joined = joinWords(operands);
    return joined ? [joined] : [];
  },
  run(args, run) {
    if (cmdSlashHelp(run, 'cd', args)) return;
    const operands = args.filter((a) => !isSwitch(a) || !/^\/d$/i.test(a.value));
    const joined = joinWords(operands);
    if (!joined) {
      run.out(`${run.cwd}\n`);
      run.emit({ type: 'location-shown', path: run.canonical(run.cwd) });
      return;
    }
    const typed = joined.value;
    const resolved = run.resolve(joined);
    if (resolved === undefined) {
      run.err('The system cannot find the drive specified.\n');
      run.error('no-such-path', `cd: drive not found: ${typed}`);
      run.stay(typed, 'only drive C: exists in this fixture');
      run.status = 1;
      return;
    }
    const found = run.lookupPath(resolved);
    if (!found) {
      run.err('The system cannot find the path specified.\n');
      run.error('no-such-path', `cd: ${typed}: path not found`);
      run.stay(typed, `cmd looked for ${resolved} and found nothing`);
      run.status = 1;
      return;
    }
    if (found.node.kind !== 'dir') {
      run.err('The directory name is invalid.\n');
      run.error('not-a-directory', `cd: ${typed}: not a directory`);
      run.stay(typed, `${resolved} is a file, not a directory`);
      run.status = 1;
      return;
    }
    run.changeDirectory(resolved);
  },
};

// ───────────────────────────── dir ─────────────────────────────

function sortedChildren(node: Extract<VfsNode, { kind: 'dir' }>): VfsNode[] {
  const order = sortNtfs(node.children.map((c) => c.name));
  return order.flatMap((name) => node.children.filter((c) => c.name === name));
}

function dirRow(node: VfsNode, run: Run, displayName = node.name): string {
  const [date, time] = (node.meta?.mtime ?? '').split(' ');
  const stamp = cmdDateTime(date && time ? { date, time } : run.vfs.timestamp);
  if (node.kind === 'dir') return `${stamp}    <DIR>          ${displayName}`;
  if (node.kind === 'link') {
    const tag = node.linkType === 'junction' ? '<JUNCTION>' : run.node(node.target)?.kind === 'dir' || node.linkType === undefined ? '<SYMLINKD>' : '<SYMLINK>';
    return `${stamp}    ${tag.padEnd(15)}${displayName} [${node.target}]`;
  }
  return `${stamp}${String(fileSize(node)).padStart(18)} ${displayName}`;
}

const dir: CommandDef = {
  meta: {
    name: 'dir',
    kind: 'internal',
    verification: 'partial-simulation',
    omitted: [
      'volume label and serial number are fixed fictional values',
      'switches other than /B (attributes /A, ordering /O, /S recursion, /W wide)',
      'wildcards in the path argument',
      'free-space figure is a fixed fictional value',
    ],
  },
  pathArgs: slashFreeArgs,
  run(args, run) {
    let bare = false;
    const operands: WordToken[] = [];
    for (const arg of args) {
      if (isSwitch(arg)) {
        const letter = arg.value.slice(1).toUpperCase();
        if (letter === 'B') bare = true;
        else if ('APOSWQLNXCTR'.includes(letter[0] ?? '')) {
          run.unsupported(`dir ${arg.value} is not simulated yet; plain dir and dir /B are.`, arg);
          return;
        } else {
          run.err(`Invalid switch - "${arg.value.slice(1)}".\n`);
          run.error('invalid-option', `dir: invalid switch ${arg.value}`);
          run.status = 1;
          return;
        }
      } else operands.push(arg);
    }
    if (operands.length > 1) {
      run.unsupported('dir with several paths is not simulated yet.');
      return;
    }
    const operand = operands[0];
    const target = operand ? run.resolve(operand) : run.cwd;
    if (target === undefined) {
      run.err('The system cannot find the drive specified.\n');
      run.status = 1;
      return;
    }
    const found = run.lookupPath(target);
    const header = ` Volume in drive C has no label.\n Volume Serial Number is ${VOLUME_SERIAL}\n\n`;
    if (!found) {
      if (!bare) run.out(`${header} Directory of ${run.canonical(parentPath(target, 'windows'))}\n\n`);
      run.err('File Not Found\n');
      run.error('no-such-path', `dir: ${operand?.value ?? target}: not found`);
      run.status = 1;
      return;
    }
    const style = run.vfs.style;
    const listedDir = found.node.kind === 'dir' ? found.canonicalPath : parentPath(found.canonicalPath, style);
    const nodes: VfsNode[] = found.node.kind === 'dir' ? sortedChildren(found.node) : [found.node];
    const names = nodes.map((n) => n.name);
    if (bare) {
      run.emit({ type: 'listing', dir: listedDir, entries: names });
      if (names.length > 0) run.out(names.join('\n') + '\n');
      return;
    }
    const rows: string[] = [];
    const includeDots = found.node.kind === 'dir' && !isRoot(found.canonicalPath, style);
    if (includeDots) {
      rows.push(dirRow(found.node, run, '.'), dirRow(found.node, run, '..'));
    }
    for (const node of nodes) rows.push(dirRow(node, run));
    const files = nodes.filter((n): n is Extract<VfsNode, { kind: 'file' }> => n.kind === 'file');
    const dirCount = nodes.filter((n) => n.kind !== 'file').length + (includeDots ? 2 : 0);
    const bytes = files.reduce((sum, f) => sum + fileSize(f), 0);
    const summary =
      `${String(files.length).padStart(16)} File(s) ${groupThousands(bytes).padStart(14)} bytes\n` +
      `${String(dirCount).padStart(16)} Dir(s)  ${groupThousands(FREE_BYTES).padStart(15)} bytes free\n`;
    run.emit({ type: 'listing', dir: listedDir, entries: includeDots ? ['.', '..', ...names] : names });
    run.out(`${header} Directory of ${listedDir}\n\n${rows.join('\n')}\n${summary}`);
  },
};

// ───────────────────────────── type / echo / cls ─────────────────────────────

const typeCmd: CommandDef = {
  meta: {
    name: 'type',
    kind: 'internal',
    verification: 'partial-simulation',
    omitted: ['several files at once (header lines between files)', 'code-page conversion of non-ASCII text'],
  },
  pathArgs: slashFreeArgs,
  run(args, run) {
    if (args.length === 0) {
      syntaxIncorrect(run);
      return;
    }
    if (args.length > 1) {
      run.unsupported('type with several files prints each file under a header; not simulated yet.');
      return;
    }
    const operand = args[0];
    if (!operand) return;
    if (/^nul:?$/i.test(operand.value)) return; // the null device: empty output
    const hit = run.find(operand);
    if (!hit) {
      run.err('The system cannot find the drive specified.\n');
      run.status = 1;
      return;
    }
    if (!hit.found) {
      run.err('The system cannot find the file specified.\n');
      run.error('no-such-path', `type: ${operand.value}: file not found`);
      run.status = 1;
      return;
    }
    if (hit.found.node.kind === 'dir') {
      run.err('Access is denied.\n');
      run.error('is-a-directory', `type: ${operand.value}: is a directory`);
      run.status = 1;
      return;
    }
    run.out(hit.found.node.content);
    run.emit({ type: 'file-read', path: hit.found.canonicalPath, lineCount: splitLines(hit.found.node.content).length });
  },
};

const echo: CommandDef = {
  meta: {
    name: 'echo',
    kind: 'internal',
    verification: 'partial-simulation',
    omitted: ['`echo on`/`echo off` state changes', 'exact preservation of multiple spaces'],
  },
  pathArgs: NO_PATHS,
  run(args, run, invokedAs) {
    if (args.length === 0) {
      if (invokedAs.toLowerCase() === 'echo.') {
        run.out('\n');
        return;
      }
      run.out('ECHO is on.\n');
      return;
    }
    const text = args.map((a) => unescapeCaret(a.raw)).join(' ');
    run.out(`${text}\n`);
  },
};

/** cmd.exe removes the escape caret outside quotes (`^&` prints `&`); inside "…" it stays. */
function unescapeCaret(raw: string): string {
  let out = '';
  let quoted = false;
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i] ?? '';
    if (c === '"') quoted = !quoted;
    if (c === '^' && !quoted && i + 1 < raw.length) {
      out += raw[i + 1] ?? '';
      i += 1;
      continue;
    }
    out += c;
  }
  return out;
}

const cls: CommandDef = {
  meta: { name: 'cls', kind: 'internal', verification: 'partial-simulation', omitted: [] },
  pathArgs: NO_PATHS,
  run(_args, run) {
    run.cleared = true;
    run.emit({ type: 'cleared' });
  },
};

// ───────────────────────────── findstr ─────────────────────────────

const findstr: CommandDef = {
  meta: {
    name: 'findstr',
    kind: 'external',
    verification: 'partial-simulation',
    omitted: [
      'regular expressions (findstr treats the string as a regex by default; only literal strings are covered)',
      'multiple search strings separated by spaces (use /C:"..." for a literal with spaces)',
      'switches other than /N /I /V /C:, reading standard input, wildcards in file names',
    ],
  },
  pathArgs: (args) => slashFreeArgs(args).slice(1),
  run(args, run) {
    const opts = { n: false, i: false, v: false };
    let literal: string | undefined;
    const operands: WordToken[] = [];
    for (const arg of args) {
      if (isSwitch(arg)) {
        const upper = arg.value.toUpperCase();
        if (upper.startsWith('/C:')) {
          literal = arg.value.slice(3);
          continue;
        }
        for (const letter of upper.slice(1)) {
          if (letter === 'N') opts.n = true;
          else if (letter === 'I') opts.i = true;
          else if (letter === 'V') opts.v = true;
          else if ('BELRSXMOPFGDA'.includes(letter)) {
            run.unsupported(`findstr /${letter} is not simulated yet. Supported: /N /I /V /C:"text".`, arg);
            return;
          } else {
            run.err('FINDSTR: Bad command line\n');
            run.error('invalid-option', `findstr: bad switch ${arg.value}`);
            run.status = 2;
            return;
          }
        }
        continue;
      }
      operands.push(arg);
    }
    let files = operands;
    let patternText = literal;
    let patternTok: WordToken | undefined;
    if (patternText === undefined) {
      [patternTok, ...files] = operands;
      if (!patternTok) {
        run.err('FINDSTR: Bad command line\n');
        run.status = 2;
        return;
      }
      patternText = patternTok.value;
      if (/\s/.test(patternText)) {
        run.unsupported(
          'findstr splits a quoted string with spaces into several search strings. Use /C:"exact text" for a literal; the ' +
            'multi-string form is not simulated.',
          patternTok,
        );
        return;
      }
    }
    if (files.length === 0) {
      run.unsupported('findstr without a file reads standard input. Not simulated: add the file name.');
      return;
    }
    const compiled = compilePattern(patternText, 'findstr', opts.i);
    if (!compiled.ok) {
      run.unsupported(compiled.reason, patternTok);
      return;
    }
    const showName = files.length > 1;
    const results: SearchFileResult[] = [];
    let anyMatch = false;
    let anyError = false;
    for (const fileTok of files) {
      const hit = run.find(fileTok);
      if (!hit || !hit.found || hit.found.node.kind === 'dir') {
        run.err(`FINDSTR: Cannot open ${fileTok.value}\n`);
        run.error('no-such-path', `findstr: cannot open ${fileTok.value}`);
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
          outLines.push(`${showName ? `${fileTok.value}:` : ''}${opts.n ? `${index + 1}:` : ''}${line}`);
        }
      });
      if (outLines.length > 0) run.out(outLines.join('\n') + '\n');
      if (matchedLines.length > 0) anyMatch = true;
      results.push({ path: hit.found.canonicalPath, matchedLines, occurrences, totalLines: lines.length });
    }
    run.emit({ type: 'search', pattern: patternText, ignoreCase: opts.i, invert: opts.v, countOnly: false, files: results });
    run.status = anyError ? 2 : anyMatch ? 0 : 1;
    if (!anyError && !anyMatch) run.error('no-match', 'findstr: no line matched');
  },
};

// ───────────────────────────── help / where ─────────────────────────────

const HELP_TEXT =
  'For more information on a specific command, type HELP command-name\n' +
  'CD             Displays the name of or changes the current directory.\n' +
  'CHDIR          Displays the name of or changes the current directory.\n' +
  'CLS            Clears the screen.\n' +
  'DIR            Displays a list of files and subdirectories in a directory.\n' +
  'ECHO           Displays messages, or turns command echoing on or off.\n' +
  'FINDSTR        Searches for strings in files.\n' +
  'HELP           Provides Help information for Windows commands.\n' +
  'MD             Creates a directory.\n' +
  'MKDIR          Creates a directory.\n' +
  'TYPE           Displays the contents of a text file.\n' +
  'WHERE          Displays the location of files that match a search pattern.\n';

const help: CommandDef = {
  meta: {
    name: 'help',
    kind: 'external',
    verification: 'demonstration',
    omitted: ['the full command list (only simulated commands are shown)', '`help COMMAND` detail pages'],
  },
  pathArgs: NO_PATHS,
  run(args, run) {
    if (args.length > 0) {
      run.unsupported('`help COMMAND` pages are not simulated; plain `help` prints a shortened list.');
      return;
    }
    run.out(HELP_TEXT);
  },
};

const EXECUTABLES: Readonly<Record<string, string>> = {
  findstr: 'C:\\Windows\\System32\\findstr.exe',
  help: 'C:\\Windows\\System32\\help.exe',
  where: 'C:\\Windows\\System32\\where.exe',
};

const where: CommandDef = {
  meta: {
    name: 'where',
    kind: 'external',
    verification: 'unverified',
    omitted: ['PATH search beyond the pinned executables', 'pattern and /R options'],
  },
  pathArgs: NO_PATHS,
  run(args, run) {
    if (args.length === 0) {
      run.err('ERROR: The syntax of this command is incorrect.\n');
      run.status = 2;
      return;
    }
    let missing = false;
    for (const arg of args) {
      const path = EXECUTABLES[arg.value.toLowerCase()];
      if (path) run.out(`${path}\n`);
      else missing = true;
    }
    if (missing) {
      run.err('INFO: Could not find files for the given pattern(s).\n');
      run.status = 1;
    }
  },
};

const commands: Readonly<Record<string, CommandDef>> = {
  cd,
  chdir: cd,
  dir,
  type: typeCmd,
  echo,
  cls,
  findstr,
  help,
  where,
  ...familyCmd(),
};

export const WINDOWS_CMD_META: ProfileMeta = {
  id: 'windows-cmd',
  os: 'Windows 11 23H2',
  shell: 'cmd.exe (Command Processor)',
  shellVersion: '10.0',
  terminalHost: 'Windows Terminal, plain text, no colour',
  lineEditor: 'console line input with doskey history (↑/↓, F7)',
  locale: 'en-US',
  encoding: 'code page 437 / UTF-8 for fixture text',
  width: 80,
  height: 24,
  promptDefinition: 'PROMPT=$P$G (current path followed by >) — an empty line precedes every prompt',
  home: 'C:\\Users\\user',
  caseRule: 'insensitive',
  pathStyle: 'windows',
  commands: metaList(commands),
  omitted: [
    'IF, FOR, GOTO, CALL and grouping with ( ) on the command line (reported as unsupported)',
    'other drives than C:, UNC paths',
    'tab completion and Ctrl-C handling (owned by the UI layer)',
    'the version banner printed when a console opens',
  ],
};

export const windowsCmd: ProfileDef = {
  meta: WINDOWS_CMD_META,
  lex: CMD_LEX,
  tildeExpansion: false,
  blankLineBeforePrompt: true,
  prompt: (cwd) => `${cwd}>`,
  resolveCommand(name, args): ResolvedCommand | undefined {
    const lower = name.value.toLowerCase();
    const direct = commands[lower];
    if (direct) return { def: direct, args, canonicalName: direct.meta.name };
    // cmd accepts `cd..`, `cd\`, `cd..\..`, `md..`-style forms where the argument is glued to the command.
    const glued = /^(cd|chdir|md|mkdir|echo)([.\\/].*)$/i.exec(name.value);
    if (glued) {
      const cmdName = (glued[1] ?? '').toLowerCase();
      const rest = glued[2] ?? '';
      const def = commands[cmdName];
      if (!def) return undefined;
      if (cmdName === 'echo') {
        if (rest === '.') return { def, args: [], canonicalName: 'echo' };
        return undefined;
      }
      const syntheticArg: WordToken = {
        kind: 'word',
        value: rest,
        raw: rest,
        span: { start: name.span.start + cmdName.length, end: name.span.end },
        quoted: false,
        tilde: false,
      };
      return { def, args: [syntheticArg, ...args], canonicalName: def.meta.name };
    }
    return undefined;
  },
  unknownCommand(name: string, run: Run) {
    run.err(`'${name}' is not recognized as an internal or external command,\noperable program or batch file.\n`);
    run.error('command-not-found', `'${name}' is not recognized`);
    run.status = 9009;
  },
};
