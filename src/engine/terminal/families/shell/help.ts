/**
 * help.* — manual pages and "which program does this name run".
 *
 * bash/zsh: `man NAME` (a short simulated page in a pager: `q` quits, `/word` searches), `man -k WORD`
 * and `apropos`, bash `help NAME`, `type` (-a -t -p -P), zsh `whence` (-v -a -c -p), `which` (-a),
 * `command -v` / `command NAME`.
 * PowerShell: `Get-Help` (-Examples -Full -Detailed -Online, wildcards, partial help until `Update-Help`),
 * `Update-Help`, `Get-Command` (-All, wildcards, applications on PATH, user aliases).
 * cmd.exe: `help`, `help NAME`, `NAME /?` for the family's commands, `where` (cwd + PATH + PATHEXT, /Q).
 */
import type { Run } from '../../exec.ts';
import { NO_PATHS, type CommandDef } from '../../profiles/profile.ts';
import type { WordToken } from '../../types.ts';
import { lookup, mkdirRecursive } from '../../vfs.ts';
import { bindParams } from '../args.ts';
import { posixResolutions, windowsPathHits } from './lookup.ts';
import { pwshAliases, pwshCanonical } from './registry.ts';
import { posixFlavor, pwshWildcard } from './shared.ts';
import { emitFs } from '../files/shared.ts';

function def(name: string, kind: CommandDef['meta']['kind'], run: CommandDef['run'], omitted: readonly string[] = [], aliases?: readonly string[]): CommandDef {
  return { meta: { name, kind, verification: 'partial-simulation', omitted, ...(aliases ? { aliases } : {}) }, pathArgs: NO_PATHS, run };
}

// ───────────────────────────── Manual pages ─────────────────────────────

interface ManPage {
  readonly section: string;
  readonly desc: string;
  readonly synopsis: string;
  readonly text: string;
  readonly options: readonly (readonly [string, string])[];
}

const MAN: Readonly<Record<string, ManPage>> = {
  ls: { section: '1', desc: 'list directory contents', synopsis: 'ls [OPTION]... [FILE]...', text: 'List information about the FILEs (the current directory by default).', options: [['-a, --all', 'do not ignore entries starting with .'], ['-A, --almost-all', 'do not list implied . and ..'], ['-l', 'use a long listing format'], ['-h, --human-readable', 'with -l, print sizes like 1K 234M 2G'], ['-R, --recursive', 'list subdirectories recursively']] },
  find: { section: '1', desc: 'search for files in a directory hierarchy', synopsis: 'find [-H] [-L] [-P] [starting-point...] [expression]', text: 'Search the directory tree rooted at each starting point by evaluating the expression for each file.', options: [['-name pattern', 'base of file name matches shell pattern'], ['-iname pattern', 'like -name, but the match is case insensitive'], ['-type c', 'file is of type c: f regular file, d directory, l symbolic link'], ['-size n[ckMG]', 'file uses n units of space, rounding up; +n means more than n'], ['-mtime n', "file's data was last modified n*24 hours ago; +n more, -n less"], ['-newer file', 'file was modified more recently than file'], ['-maxdepth levels', 'descend at most levels of directories'], ['-empty', 'file is empty and is either a regular file or a directory']] },
  cp: { section: '1', desc: 'copy files and directories', synopsis: 'cp [OPTION]... SOURCE... DIRECTORY', text: 'Copy SOURCE to DEST, or multiple SOURCE(s) to DIRECTORY.', options: [['-i, --interactive', 'prompt before overwrite'], ['-r, -R, --recursive', 'copy directories recursively'], ['-p', 'preserve mode, ownership and timestamps']] },
  mv: { section: '1', desc: 'move (rename) files', synopsis: 'mv [OPTION]... SOURCE... DIRECTORY', text: 'Rename SOURCE to DEST, or move SOURCE(s) to DIRECTORY.', options: [['-i, --interactive', 'prompt before overwrite'], ['-n, --no-clobber', 'do not overwrite an existing file']] },
  rm: { section: '1', desc: 'remove files or directories', synopsis: 'rm [OPTION]... [FILE]...', text: 'Remove (unlink) the FILE(s).', options: [['-i', 'prompt before every removal'], ['-r, -R, --recursive', 'remove directories and their contents recursively'], ['-f, --force', 'ignore nonexistent files, never prompt']] },
  mkdir: { section: '1', desc: 'make directories', synopsis: 'mkdir [OPTION]... DIRECTORY...', text: 'Create the DIRECTORY(ies), if they do not already exist.', options: [['-p, --parents', 'no error if existing, make parent directories as needed']] },
  cat: { section: '1', desc: 'concatenate files and print on the standard output', synopsis: 'cat [OPTION]... [FILE]...', text: 'Concatenate FILE(s) to standard output.', options: [['-n, --number', 'number all output lines']] },
  grep: { section: '1', desc: 'print lines that match patterns', synopsis: 'grep [OPTION...] PATTERNS [FILE...]', text: 'grep searches for PATTERNS in each FILE.', options: [['-i, --ignore-case', 'ignore case distinctions in patterns and data'], ['-n, --line-number', 'prefix each line of output with its line number'], ['-c, --count', 'print a count of matching lines for each input file'], ['-v, --invert-match', 'select non-matching lines']] },
  chmod: { section: '1', desc: 'change file mode bits', synopsis: 'chmod [OPTION]... MODE[,MODE]... FILE...', text: 'Change the mode bits of each FILE: u+x adds execute for the owner, 755 sets them in octal.', options: [['-R, --recursive', 'change files and directories recursively']] },
  man: { section: '1', desc: 'an interface to the system reference manuals', synopsis: 'man [man options] [[section] page ...] ...', text: 'man is the system\'s manual pager. Section 1 holds executable programs or shell commands.', options: [['-k, --apropos', 'search the short manual page descriptions for keywords']] },
  apropos: { section: '1', desc: 'search the manual page names and descriptions', synopsis: 'apropos [-e|-w|-r] keyword ...', text: 'Each manual page has a short description; apropos searches the descriptions for keywords.', options: [] },
  realpath: { section: '1', desc: 'print the resolved path', synopsis: 'realpath [OPTION]... FILE...', text: 'Print the resolved absolute file name; all but the last component must exist.', options: [['-e, --canonicalize-existing', 'all components of the path must exist'], ['-s, --strip, --no-symlinks', "don't expand symlinks"]] },
  readlink: { section: '1', desc: 'print resolved symbolic links or canonical file names', synopsis: 'readlink [OPTION]... FILE...', text: 'Print the value of a symbolic link or canonical file name.', options: [['-f, --canonicalize', 'canonicalize by following every symlink']] },
  env: { section: '1', desc: 'run a program in a modified environment', synopsis: 'env [OPTION]... [-] [NAME=VALUE]... [COMMAND [ARG]...]', text: 'Set each NAME to VALUE in the environment and run COMMAND. Without COMMAND, print the environment.', options: [['-i, --ignore-environment', 'start with an empty environment'], ['-u, --unset=NAME', 'remove variable from the environment']] },
  printenv: { section: '1', desc: 'print all or part of environment', synopsis: 'printenv [OPTION]... [VARIABLE]...', text: 'Print the values of the specified environment VARIABLE(s). If no VARIABLE is specified, print name and value pairs for them all.', options: [] },
  which: { section: '1', desc: 'locate a command', synopsis: 'which [-a] filename ...', text: 'which returns the pathnames of the files which would be executed in the current environment. It does this by searching the PATH.', options: [['-a', 'print all matching pathnames of each argument']] },
  sudo: { section: '8', desc: 'execute a command as another user', synopsis: 'sudo [-u user] command [arg ...]', text: 'sudo allows a permitted user to execute a command as the superuser or another user, as specified by the security policy.', options: [['-u user', 'run the command as a user other than the default target user (usually root)']] },
  bash: { section: '1', desc: 'GNU Bourne-Again SHell', synopsis: 'bash [options] [command_string | file]', text: 'Bash is an sh-compatible command language interpreter. With a file argument it reads and runs the commands in that file.', options: [['-e', 'exit immediately if a command exits with a non-zero status'], ['-u', 'treat unset variables as an error'], ['-x', 'print commands as they are executed']] },
};

const BSD_DESC: Readonly<Record<string, string>> = { find: 'walk a file hierarchy', ls: 'list directory contents', grep: 'file pattern searcher', realpath: 'return resolved physical path', readlink: 'display file status', bash: 'GNU Bourne-Again SHell', printenv: 'print out the environment' };

function manText(run: Run, name: string, page: ManPage): string {
  const upper = `${name.toUpperCase()}(${page.section})`;
  if (run.dialect === 'zsh') {
    const title = page.section === '8' ? 'System Manager\'s Manual' : 'General Commands Manual';
    const desc = BSD_DESC[name] ?? page.desc;
    const pad = Math.max(1, 80 - upper.length * 2 - title.length);
    const left = Math.floor(pad / 2);
    const head = `${upper}${' '.repeat(left)}${title}${' '.repeat(pad - left)}${upper}`;
    const opts = page.options.map(([flag, text]) => `     ${flag.split(',')[0]}\n             ${text}`).join('\n\n');
    return `${head}\n\nNAME\n     ${name} – ${desc}\n\nSYNOPSIS\n     ${page.synopsis.replace(/\[OPTION\]\.\.\./, '[options]')}\n\nDESCRIPTION\n     ${page.text}\n${opts ? `\n${opts}\n` : ''}\nmacOS 14.5                                                          ${upper}\n`;
  }
  const title = page.section === '8' ? 'System Manager\'s Manual' : 'User Commands';
  const pad = Math.max(1, 80 - upper.length * 2 - title.length);
  const left = Math.floor(pad / 2);
  const head = `${upper}${' '.repeat(left)}${title}${' '.repeat(pad - left)}${upper}`;
  const opts = page.options.map(([flag, text]) => `       ${flag}\n              ${text}`).join('\n\n');
  return `${head}\n\nNAME\n       ${name} - ${page.desc}\n\nSYNOPSIS\n       ${page.synopsis}\n\nDESCRIPTION\n       ${page.text}\n${opts ? `\n${opts}\n` : ''}\n${' '.repeat(Math.max(1, 80 - upper.length - 20))}${upper}\n`;
}

/** The BSD builtin(1) page that macOS shows for `man cd`. */
const MAC_BUILTIN = 'BUILTIN(1)                  General Commands Manual                 BUILTIN(1)\n\nNAME\n     builtin, !, %, ., :, @, [, {, }, alias, bg, break, cd, command, echo,\n     exit, export, fg, history, jobs, pwd, set, source, test, type, unalias,\n     unset, wait, whence, which – shell built-in commands\n\nDESCRIPTION\n     Shell builtin commands are commands that can be executed within the\n     running shell\'s process. Their full documentation is in the manual of\n     the shell: man zshbuiltins.\n\nmacOS 14.5                                                       BUILTIN(1)\n';
const MAC_BUILTIN_NAMES = new Set(['cd', 'alias', 'unalias', 'export', 'history', 'jobs', 'fg', 'bg', 'source', 'exit', 'set', 'unset', 'type', 'whence', 'pwd', 'echo', 'test', 'command']);

/** Show a page in the pager (`q` quits, `/word` searches) or print it when stdout is not a terminal. */
function pager(run: Run, name: string, text: string): void {
  run.out(text);
  if (!run.stdoutIsTerminal) return;
  const mac = run.dialect === 'zsh';
  let prompt = mac ? ':' : ` Manual page ${name} line 1 (press h for help or q to quit)`;
  for (let i = 0; i < 50; i += 1) {
    const answer = run.ask(prompt).trim();
    if (answer === 'q' || answer === 'Q' || answer === ':q') return;
    if (answer.startsWith('/')) {
      const word = answer.slice(1);
      const hits = text.split('\n').filter((l) => word !== '' && l.toLowerCase().includes(word.toLowerCase()));
      if (hits.length === 0) {
        prompt = 'Pattern not found  (press RETURN)';
        continue;
      }
      run.out(hits.join('\n') + '\n');
      prompt = mac ? ':' : ` Manual page ${name} (press h for help or q to quit)`;
      continue;
    }
    if (answer === 'h') {
      run.out('\n                   SUMMARY OF LESS COMMANDS\n\n  q  :q  Q  :Q  ZZ     Exit.\n  /pattern          Search forward for (N-th) matching line.\n  SPACE             Forward one window.\n\n');
      continue;
    }
    prompt = '(END)';
  }
}

function manCommand(): CommandDef {
  return def('man', 'external', (args, run) => {
    const flavor = posixFlavor(run);
    const mac = flavor.userland === 'bsd';
    let apropos = false;
    const names: WordToken[] = [];
    for (const a of args) {
      if (!a.quoted && (a.value === '-k' || a.value === '--apropos')) apropos = true;
      else if (!a.quoted && a.value.startsWith('-')) {
        run.unsupported(`man ${a.value} is not simulated; man NAME and man -k WORD are.`);
        return;
      } else if (/^\d[a-z]*$/.test(a.value) && names.length === 0 && args.length > 1) continue; // section number
      else names.push(a);
    }
    if (apropos) {
      aproposSearch(run, names.map((n) => n.value));
      return;
    }
    if (names.length === 0) {
      run.err(mac ? 'usage: man [-adho] [-t | -w] [-M manpath] [-P pager] [-S mansect]\n           [-m arch[:machine]] [-p [eprtv]] [mansect] page ...\n' : 'What manual page do you want?\nFor example, try \'man man\'.\n');
      run.status = 1;
      return;
    }
    for (const n of names) {
      const page = MAN[n.value];
      if (!page) {
        if (mac && MAC_BUILTIN_NAMES.has(n.value)) {
          pager(run, 'builtin(1)', MAC_BUILTIN);
          continue;
        }
        run.err(`No manual entry for ${n.value}\n`);
        run.error('no-such-path', `man: no manual entry for ${n.value}`);
        run.status = mac ? 1 : 16;
        continue;
      }
      pager(run, `${n.value}(${page.section})`, manText(run, n.value, page));
    }
  }, ['the real page text (each page is a short summary)', 'every page outside the commands of the simulated world', 'pager keys other than q, /word and h']);
}

function aproposSearch(run: Run, words: readonly string[]): void {
  const mac = run.dialect === 'zsh';
  if (words.length === 0) {
    run.err(mac ? 'apropos what?\n' : 'apropos what?\n');
    run.status = 1;
    return;
  }
  const lines: string[] = [];
  for (const [name, page] of Object.entries(MAN).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const desc = mac ? (BSD_DESC[name] ?? page.desc) : page.desc;
    if (words.some((w) => name.includes(w.toLowerCase()) || desc.toLowerCase().includes(w.toLowerCase()))) {
      lines.push(mac ? `${`${name}(${page.section})`.padEnd(24)} - ${desc}` : `${`${name} (${page.section})`.padEnd(20)} - ${desc}`);
    }
  }
  if (lines.length === 0) {
    run.err(`${words.join(' ')}: nothing appropriate.\n`);
    run.status = mac ? 1 : 16;
    return;
  }
  run.out(lines.join('\n') + '\n');
}

// ───────────────────────────── bash help ─────────────────────────────

const BASH_HELP_PAGES: Readonly<Record<string, string>> = {
  cd: 'cd: cd [-L|[-P [-e]] [-@]] [dir]\n    Change the shell working directory.\n    \n    Change the current directory to DIR.  The default DIR is the value of the\n    HOME shell variable.\n    \n    Exit Status:\n    Returns 0 if the directory is changed; non-zero otherwise.\n',
  pwd: 'pwd: pwd [-LP]\n    Print the name of the current working directory.\n    \n    Exit Status:\n    Returns 0 unless an invalid option is given.\n',
  echo: 'echo: echo [-neE] [arg ...]\n    Write arguments to the standard output.\n    \n    Display the ARGs, separated by a single space character and followed by a\n    newline, on the standard output.\n',
  history: 'history: history [-c] [-d offset] [n] or history -anrw [filename]\n    Display or manipulate the history list.\n    \n    Display the history list with line numbers.  An argument of N lists only\n    the last N entries.\n',
  type: 'type: type [-afptP] name [name ...]\n    Display information about command type.\n    \n    Options:\n      -a\tdisplay all locations containing an executable named NAME\n      -t\toutput a single word: alias, keyword, function, builtin, file\n      -p\treturns the name of the disk file that would be executed\n',
  export: 'export: export [-fn] [name[=value] ...] or export -p\n    Set export attribute for shell variables.\n    \n    Marks each NAME for automatic export to the environment of subsequently\n    executed commands.  If VALUE is supplied, assign VALUE before exporting.\n',
  alias: 'alias: alias [-p] [name[=value] ... ]\n    Define or display aliases.\n    \n    Without arguments, `alias\' prints the list of aliases in the reusable\n    form `alias NAME=VALUE\' on standard output.\n',
  unalias: 'unalias: unalias [-a] name [name ...]\n    Remove each NAME from the list of defined aliases.\n',
  source: 'source: source filename [arguments]\n    Execute commands from a file in the current shell.\n    \n    Read and execute commands from FILENAME in the current shell.\n',
  exit: 'exit: exit [n]\n    Exit the shell.\n    \n    Exits the shell with a status of N.  If N is omitted, the exit status\n    is that of the last command executed.\n',
  set: 'set: set [-abefhkmnptuvxBCEHPT] [-o option-name] [--] [-] [arg ...]\n    Set or unset values of shell options and positional parameters.\n    \n      -e  Exit immediately if a command exits with a non-zero status.\n      -u  Treat unset variables as an error when substituting.\n      -o pipefail  the return value of a pipeline is the status of the last\n                   command to exit with a non-zero status\n',
  test: 'test: test [expr]\n    Evaluate conditional expression.\n    \n      -d FILE        True if file is a directory.\n      -e FILE        True if file exists.\n      -f FILE        True if file exists and is a regular file.\n      -x FILE        True if the file is executable by you.\n      -z STRING      True if string is empty.\n',
  help: 'help: help [-dms] [pattern ...]\n    Display information about builtin commands.\n',
  command: 'command: command [-pVv] command [arg ...]\n    Execute a simple command or display information about commands.\n    \n      -v    print a description of COMMAND similar to the `type\' builtin\n',
};

const BASH_HELP_LIST =
  'GNU bash, version 5.2.21(1)-release (x86_64-pc-linux-gnu)\n' +
  "These shell commands are defined internally.  Type `help' to see this list.\n" +
  "Type `help name' to find out more about the function `name'.\n" +
  "Use `info bash' to find out more about the shell in general.\n" +
  "Use `man -k' or `info' to find out more about commands not in this list.\n" +
  '\n' +
  'A star (*) next to a name means that the command is disabled.\n' +
  '\n' +
  ' alias [-p] [name[=value] ... ]              history [-c] [-d offset] [n] or histo>\n' +
  ' cd [-L|[-P [-e]] [-@]] [dir]                pwd [-LP]\n' +
  ' command [-pVv] command [arg ...]            set [-abefhkmnptuvxBCEHPT] [-o option>\n' +
  ' echo [-neE] [arg ...]                       source filename [arguments]\n' +
  ' exit [n]                                    test [expr]\n' +
  ' export [-fn] [name[=value] ...] or export>  type [-afptP] name [name ...]\n' +
  ' help [-dms] [pattern ...]                   unalias [-a] name [name ...]\n';

function bashHelp(): CommandDef {
  return def('help', 'builtin', (args, run) => {
    const names = args.filter((a) => a.quoted || !a.value.startsWith('-'));
    if (names.length === 0) {
      run.out(BASH_HELP_LIST);
      return;
    }
    for (const n of names) {
      const page = BASH_HELP_PAGES[n.value === '.' ? 'source' : n.value];
      if (!page) {
        run.err(`bash: help: no help topics match \`${n.value}'.  Try \`help help' or \`man -k ${n.value}' or \`info ${n.value}'.\n`);
        run.error('no-such-path', `help: no topic ${n.value}`);
        run.status = 1;
        continue;
      }
      run.out(page);
    }
  }, ['only the builtins of the simulated shell have a page (short versions)']);
}

// ───────────────────────────── type / whence / which / command ─────────────────────────────

function typeLike(variant: 'type' | 'whence' | 'which' | 'command'): CommandDef {
  return def(variant, variant === 'which' ? 'external' : 'builtin', (args, run, invokedAs) => {
    const zsh = run.dialect === 'zsh';
    const opts = { all: false, verbose: variant === 'type', terse: false, path: false, forcePath: false, csh: variant === 'which' && zsh, v: false };
    const names: WordToken[] = [];
    let optionsDone = false;
    for (const a of args) {
      if (!optionsDone && !a.quoted && a.value.startsWith('-') && a.value.length > 1) {
        if (a.value === '--') {
          optionsDone = true;
          continue;
        }
        for (const ch of a.value.slice(1)) {
          if (ch === 'a') opts.all = true;
          else if (ch === 't' && variant === 'type' && !zsh) opts.terse = true;
          else if (ch === 'p') opts.path = true;
          else if (ch === 'P' && variant === 'type') opts.forcePath = true;
          else if (ch === 'v' && (variant === 'whence' || variant === 'command')) opts.v = true;
          else if (ch === 'V' && variant === 'command') opts.verbose = true;
          else if (ch === 'c' && variant === 'whence') opts.csh = true;
          else if (ch === 's' && variant === 'which' && !zsh) continue;
          else {
            if (variant === 'which' && !zsh) run.err(`Illegal option -${ch}\nUsage: /usr/bin/which [-as] args\n`);
            else if (zsh) run.err(`${invokedAs}: bad option: -${ch}\n`);
            else run.err(`bash: ${variant}: -${ch}: invalid option\n${variant}: usage: ${variant === 'type' ? 'type [-afptP] name [name ...]' : 'command [-pVv] command [arg ...]'}\n`);
            run.error('invalid-option', `${variant}: invalid option -${ch}`);
            run.status = variant === 'which' && !zsh ? 2 : zsh ? 1 : 2;
            return;
          }
        }
        continue;
      }
      if (variant === 'command' && !opts.v && !opts.verbose) {
        // `command NAME ARGS`: run NAME, skipping aliases.
        const rest = args.slice(args.indexOf(a));
        runBypassingAliases(run, rest);
        return;
      }
      optionsDone = true;
      names.push(a);
    }
    if (variant === 'command' && !opts.v && !opts.verbose) return;
    if (zsh && variant === 'whence' && opts.v) opts.verbose = true;
    if (zsh && variant === 'type') opts.verbose = true;
    let status = 0;
    for (const tok of names) {
      const name = tok.value;
      let res = posixResolutions(run, name);
      if (variant === 'which' && !zsh) res = res.filter((r) => r.kind === 'file');
      if (opts.path || opts.forcePath) res = res.filter((r) => r.kind === 'file');
      if (res.length === 0) {
        status = 1;
        if (variant === 'which' && !zsh) continue; // GNU which prints nothing
        if (variant === 'command') continue;
        if (opts.terse || opts.path) continue;
        if (!zsh) run.err(`bash: type: ${name}: not found\n`);
        else if (variant === 'whence' && !opts.verbose && !opts.csh) run.out(`${name} not found\n`);
        else run.out(`${name} not found\n`);
        continue;
      }
      const shown = opts.all ? res : res.slice(0, 1);
      for (const r of shown) run.out(describe(run, variant, name, r, opts));
    }
    run.status = status;
  }, variant === 'which' ? ['which -s'] : ['functions (none are defined in the simulator)', 'hashed paths (`ls is hashed (/usr/bin/ls)`)']);
}

function describe(run: Run, variant: string, name: string, r: { kind: string; detail: string }, opts: { verbose: boolean; terse: boolean; csh: boolean; v: boolean; path: boolean; forcePath: boolean }): string {
  const zsh = run.dialect === 'zsh';
  if (opts.terse) return `${r.kind}\n`;
  if (opts.path || opts.forcePath) return `${r.detail}\n`;
  if (variant === 'which' && !zsh) return `${r.detail}\n`;
  if (variant === 'command' && opts.v) {
    if (r.kind === 'alias') return `alias ${name}='${r.detail}'\n`;
    return r.kind === 'file' ? `${r.detail}\n` : `${name}\n`;
  }
  if (opts.csh) {
    if (r.kind === 'alias') return `${name}: aliased to ${r.detail}\n`;
    if (r.kind === 'builtin') return `${name}: shell built-in command\n`;
    if (r.kind === 'keyword') return `${name}: shell reserved word\n`;
    return `${r.detail}\n`;
  }
  if (opts.verbose) {
    if (r.kind === 'alias') return zsh ? `${name} is an alias for ${r.detail}\n` : `${name} is aliased to \`${r.detail}'\n`;
    if (r.kind === 'keyword') return zsh ? `${name} is a reserved word\n` : `${name} is a shell keyword\n`;
    if (r.kind === 'builtin') return `${name} is a shell builtin\n`;
    return `${name} is ${r.detail}\n`;
  }
  // zsh whence without -v: the alias text, the name of a builtin, or the path.
  if (r.kind === 'alias') return `${r.detail}\n`;
  if (r.kind === 'file') return `${r.detail}\n`;
  return `${name}\n`;
}

function runBypassingAliases(run: Run, words: readonly WordToken[]): void {
  const [nameTok, ...rest] = words;
  if (!nameTok) return;
  const quoted = [nameTok, ...rest].map((w) => `'${w.value.replace(/'/g, "'\\''")}'`).join(' ');
  // A quoted command name is never alias-expanded: running it through the interpreter keeps every other rule.
  run.execute(quoted);
}

// ───────────────────────────── PowerShell: Get-Help, Update-Help, Get-Command ─────────────────────────────

interface PsHelp {
  readonly synopsis: string;
  readonly syntax: string;
  readonly description: string;
  readonly examples: readonly (readonly [string, string])[];
}

const PS_HELP: Readonly<Record<string, PsHelp>> = {
  'Get-ChildItem': { synopsis: 'Gets the items and child items in one or more specified locations.', syntax: 'Get-ChildItem [[-Path] <String[]>] [[-Filter] <String>] [-Attributes <FlagsExpression>] [-Directory] [-File] [-Force] [-Hidden] [-Name] [-Recurse] [-Depth <UInt32>] [<CommonParameters>]', description: 'The Get-ChildItem cmdlet gets the items in one or more specified locations. If the item is a container, it gets the items inside the container, known as child items. You can use the Recurse parameter to get items in all child containers.', examples: [['Get-ChildItem -Path C:\\Test', 'This example gets the child items from a file system directory.'], ['Get-ChildItem -Path C:\\Test\\*.txt -Recurse -Force', 'This example gets the .txt files in a directory and its subdirectories, including hidden items.'], ['Get-ChildItem -Path C:\\Test -Filter *.log -Recurse', 'This example uses a filter to get only the .log files.']] },
  'Set-Location': { synopsis: 'Sets the current working location to a specified location.', syntax: 'Set-Location [[-Path] <String>] [-PassThru] [<CommonParameters>]', description: 'The Set-Location cmdlet sets the working location to a specified location.', examples: [['Set-Location -Path ~\\Documents', 'This command sets the current location to the Documents folder of your home.']] },
  'Get-Content': { synopsis: 'Gets the content of the item at the specified location.', syntax: 'Get-Content [-Path] <String[]> [-TotalCount <Int64>] [-Tail <Int32>] [-Raw] [<CommonParameters>]', description: 'The Get-Content cmdlet gets the content of the item at the location specified by the path, such as the text in a file.', examples: [['Get-Content -Path .\\notes.txt', 'This example displays the content of notes.txt.']] },
  'Copy-Item': { synopsis: 'Copies an item from one location to another.', syntax: 'Copy-Item [-Path] <String[]> [[-Destination] <String>] [-Recurse] [-Force] [<CommonParameters>]', description: 'The Copy-Item cmdlet copies an item from one location to another location in the same namespace.', examples: [['Copy-Item report.txt -Destination backup\\', 'This example copies report.txt into the backup folder.']] },
  'Get-Command': { synopsis: 'Gets all commands.', syntax: 'Get-Command [[-Name] <String[]>] [-CommandType <CommandTypes>] [-All] [<CommonParameters>]', description: 'The Get-Command cmdlet gets all commands that are installed on the computer, including cmdlets, aliases, functions, filters, scripts, and applications.', examples: [['Get-Command ls', 'This example shows that ls is an alias of Get-ChildItem.'], ['Get-Command python -All', 'This example gets every command named python, in the order PowerShell would find them.']] },
  'Get-Help': { synopsis: 'Displays information about PowerShell commands and concepts.', syntax: 'Get-Help [[-Name] <String>] [-Examples] [-Full] [-Detailed] [-Online] [<CommonParameters>]', description: 'The Get-Help cmdlet displays information about PowerShell concepts and commands.', examples: [['Get-Help Get-ChildItem -Examples', 'This example displays only the examples of Get-ChildItem.']] },
  'Get-History': { synopsis: 'Gets a list of the commands entered during the current session.', syntax: 'Get-History [[-Id] <Int64[]>] [[-Count] <Int32>] [<CommonParameters>]', description: 'The Get-History cmdlet gets the session history, the list of commands entered during the current session.', examples: [['Get-History -Count 5', 'This example gets the five most recent history entries.']] },
  'Invoke-History': { synopsis: 'Runs commands from the session history.', syntax: 'Invoke-History [[-Id] <String>] [<CommonParameters>]', description: 'The Invoke-History cmdlet runs commands from the session history. Its alias is r.', examples: [['Invoke-History', 'This example runs the last command in the session history.'], ['r 3', 'This example runs history entry 3.']] },
  'Set-ExecutionPolicy': { synopsis: 'Sets the PowerShell execution policies for Windows computers.', syntax: 'Set-ExecutionPolicy [-ExecutionPolicy] <ExecutionPolicy> [[-Scope] <ExecutionPolicyScope>] [-Force] [<CommonParameters>]', description: 'The Set-ExecutionPolicy cmdlet changes PowerShell execution policies for Windows computers.', examples: [['Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser', 'This example sets RemoteSigned for the current user only.']] },
  'Get-ExecutionPolicy': { synopsis: 'Gets the execution policies for the current session.', syntax: 'Get-ExecutionPolicy [[-Scope] <ExecutionPolicyScope>] [-List] [<CommonParameters>]', description: 'The Get-ExecutionPolicy cmdlet gets the execution policies for the current session.', examples: [['Get-ExecutionPolicy -List', 'This example lists the execution policy of every scope.']] },
  'Resolve-Path': { synopsis: 'Resolves the wildcard characters in a path, and displays the path contents.', syntax: 'Resolve-Path [-Path] <String[]> [-Relative] [<CommonParameters>]', description: 'The Resolve-Path cmdlet displays the items and containers that match the wildcard pattern at the location specified. The match can include files, folders, registry keys, or any other object accessible from a PSDrive provider.', examples: [['Resolve-Path notes.txt', 'This example displays the full path of notes.txt.']] },
  'Set-Alias': { synopsis: 'Creates or changes an alias for a cmdlet or other command in the current PowerShell session.', syntax: 'Set-Alias [-Name] <String> [-Value] <String> [<CommonParameters>]', description: 'The Set-Alias cmdlet creates or changes an alias for a cmdlet or a command. An alias cannot include parameters: use a function for that.', examples: [['Set-Alias -Name np -Value notepad', 'This example creates the alias np for notepad.exe.']] },
};

function pwshHelpRoot(run: Run): string {
  return `${run.vfs.home}\\Documents\\PowerShell\\Help`;
}

function helpInstalled(run: Run): boolean {
  return lookup(run.vfs, pwshHelpRoot(run)) !== undefined;
}


function canonicalPwsh(run: Run, name: string): string | undefined {
  const alias = run.env.aliases[name] ?? Object.entries(run.env.aliases).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
  return pwshCanonical(alias ?? name);
}

import { familyPwsh } from '../index.ts';

function getHelp(): CommandDef {
  return def('Get-Help', 'cmdlet', (args, run) => {
    const bound = bindParams('Get-Help', args, { named: ['Name', 'Parameter'], positional: ['Name'], switches: ['Online', 'Full', 'Detailed', 'Examples', 'ShowWindow'] }, run);
    if (!bound.ok) return;
    const nameTok = bound.bound.values['Name'];
    const sw = bound.bound.switches;
    if (!nameTok) {
      run.out('\nTOPIC\n    PowerShell Help System\n\nSHORT DESCRIPTION\n    Displays help about PowerShell cmdlets and concepts.\n\nLONG DESCRIPTION\n    PowerShell Help describes PowerShell cmdlets, functions, scripts, and\n    modules, and explains concepts.\n\n    To get help for a cmdlet, type: Get-Help <cmdlet-name>\n    To download the help files, type: Update-Help\n\n');
      return;
    }
    if (/[*?]/.test(nameTok.value)) {
      const re = pwshWildcard(nameTok.value);
      const rows = Object.entries(PS_HELP).filter(([n]) => re.test(n));
      if (rows.length === 0) {
        run.err(`Get-Help: Get-Help could not find ${nameTok.value} in a help file in this session. To download updated help topics type: "Update-Help". To get help online, search for the help topic in the TechNet library at https:/go.microsoft.com/fwlink/?LinkID=107116.\n`);
        run.error('no-such-path', `Get-Help: no topic ${nameTok.value}`);
        run.status = 1;
        return;
      }
      const lines = rows.map(([n, h]) => `${n.padEnd(34)}${'Cmdlet'.padEnd(10)}${'Microsoft.PowerShell.M…'.padEnd(26)}${h.synopsis.slice(0, 40)}…`);
      run.out(`\nName                              Category  Module                    Synopsis\n----                              --------  ------                    --------\n${lines.join('\n')}\n\n`);
      return;
    }
    const canonical = canonicalPwsh(run, nameTok.value);
    const page = canonical ? PS_HELP[canonical] : undefined;
    if (!canonical) {
      run.err(`Get-Help: Get-Help could not find ${nameTok.value} in a help file in this session. To download updated help topics type: "Update-Help". To get help online, search for the help topic in the TechNet library at https:/go.microsoft.com/fwlink/?LinkID=107116.\n`);
      run.error('no-such-path', `Get-Help: no topic ${nameTok.value}`);
      run.status = 1;
      return;
    }
    if (sw.has('Online')) {
      run.note(`Get-Help -Online opens the ${canonical} page on learn.microsoft.com in your browser; the simulator does not open a browser.`);
      return;
    }
    const fam = familyPwsh().help[canonical];
    const synopsis = page?.synopsis ?? fam?.synopsis ?? `${canonical} is a simulated command.`;
    const syntax = page?.syntax ?? fam?.syntax ?? `${canonical} [<CommonParameters>]`;
    if (!helpInstalled(run)) {
      run.out(
        `\nNAME\n    ${canonical}\n\nSYNTAX\n    ${syntax}\n\n\nALIASES\n    ${aliasesOf(canonical).join('\n    ') || 'None'}\n\n\nREMARKS\n    Get-Help cannot find the Help files for this cmdlet on this computer. It is displaying only partial help.\n        -- To download and install Help files for the module that includes this cmdlet, use Update-Help.\n        -- To view the Help topic for this cmdlet online, type: "Get-Help ${canonical} -Online" or\n           go to https://go.microsoft.com/fwlink/?LinkID=2096492.\n\n`,
      );
      return;
    }
    const examples = (page?.examples ?? []).map(([cmd, text], i) => `    ----------- Example ${i + 1} -----------\n\n    ${cmd}\n\n    ${text}\n`).join('\n');
    if (sw.has('Examples')) {
      run.out(`\nNAME\n    ${canonical}\n\nSYNOPSIS\n    ${synopsis}\n\n${examples || '    No examples.\n'}\n`);
      return;
    }
    const full = sw.has('Full') || sw.has('Detailed');
    run.out(`\nNAME\n    ${canonical}\n\nSYNOPSIS\n    ${synopsis}\n\n\nSYNTAX\n    ${syntax}\n\n\nDESCRIPTION\n    ${page?.description ?? synopsis}\n\n${full ? `\nEXAMPLES\n${examples}\n` : ''}\nRELATED LINKS\n    Online Version: https://learn.microsoft.com/powershell/module/\n\nREMARKS\n    To see the examples, type: "Get-Help ${canonical} -Examples".\n    For more information, type: "Get-Help ${canonical} -Detailed".\n    For technical information, type: "Get-Help ${canonical} -Full".\n\n`);
  }, ['help content is a short summary of the real page', '-Online prints a note instead of opening a browser', 'about_ topics'], ['help', 'man']);
}

function aliasesOf(canonical: string): string[] {
  return Object.entries(pwshAliases()).filter(([, t]) => t.toLowerCase() === canonical.toLowerCase()).map(([a]) => a);
}

function updateHelp(): CommandDef {
  return def('Update-Help', 'cmdlet', (args, run) => {
    const bound = bindParams('Update-Help', args, { named: ['Module', 'Scope', 'UICulture'], positional: ['Module'], switches: ['Force'] }, run);
    if (!bound.ok) return;
    const root = `${pwshHelpRoot(run)}\\en-US`;
    const made = mkdirRecursive(run.vfs, root);
    if ('error' in made) return;
    run.vfs = made.vfs;
    emitFs(run, { created: made.created });
    run.note('Update-Help downloads the help files from the internet into Documents\\PowerShell\\Help; the simulator installs them at once.');
  }, ['network download (instant here)', 'per-module progress bars']);
}

const COMMAND_HEADER = 'CommandType     Name                                               Version    Source\n-----------     ----                                               -------    ------\n';

function commandRow(kind: string, name: string, version: string, source: string): string {
  return `${kind.padEnd(15)} ${name.padEnd(50)} ${version.padEnd(10)} ${source}`.trimEnd();
}

const PS_MODULE: Readonly<Record<string, string>> = {
  'Get-Command': 'Microsoft.PowerShell.Core', 'Get-Help': 'Microsoft.PowerShell.Core', 'Get-History': 'Microsoft.PowerShell.Core', 'Invoke-History': 'Microsoft.PowerShell.Core', 'Clear-Host': 'Microsoft.PowerShell.Core', 'Update-Help': 'Microsoft.PowerShell.Core',
  'Write-Output': 'Microsoft.PowerShell.Utility', 'Select-String': 'Microsoft.PowerShell.Utility', 'Get-Alias': 'Microsoft.PowerShell.Utility', 'Set-Alias': 'Microsoft.PowerShell.Utility', 'New-Alias': 'Microsoft.PowerShell.Utility', 'Remove-Alias': 'Microsoft.PowerShell.Utility', 'Where-Object': 'Microsoft.PowerShell.Core',
  'Set-ExecutionPolicy': 'Microsoft.PowerShell.Security', 'Get-ExecutionPolicy': 'Microsoft.PowerShell.Security', 'Unblock-File': 'Microsoft.PowerShell.Utility',
};

function getCommand(): CommandDef {
  return def('Get-Command', 'cmdlet', (args, run) => {
    const bound = bindParams('Get-Command', args, { named: ['Name', 'CommandType', 'Module'], positional: ['Name'], switches: ['All', 'Syntax', 'ListImported'] }, run);
    if (!bound.ok) return;
    const nameTok = bound.bound.values['Name'];
    if (!nameTok) {
      run.unsupported('Get-Command without a name lists every command on the machine; not simulated. Give a name (wildcards work).');
      return;
    }
    const all = bound.bound.switches.has('All');
    const rows = commandRows(run, nameTok.value, all);
    if (rows.length === 0) {
      run.err(`Get-Command: The term '${nameTok.value}' is not recognized as a name of a cmdlet, function, script file, or executable program.\nCheck the spelling of the name, or if a path was included, verify that the path is correct and try again.\n`);
      run.error('command-not-found', `Get-Command: ${nameTok.value} not found`);
      run.status = 1;
      return;
    }
    if (bound.bound.switches.has('Syntax')) {
      run.out(rows.map((r) => `\n${r.name}\n`).join('') + '\n');
      return;
    }
    run.out(`\n${COMMAND_HEADER}${rows.map((r) => commandRow(r.kind, r.name, r.version, r.source)).join('\n')}\n\n`);
  }, ['-Module, -CommandType filters', 'functions and scripts outside the simulated world'], ['gcm']);
}

interface CommandRow {
  readonly kind: string;
  readonly name: string;
  readonly version: string;
  readonly source: string;
}

/** Commands matching a name or wildcard, in PowerShell's precedence: alias, function, cmdlet, application. */
export function commandRows(run: Run, pattern: string, all: boolean): CommandRow[] {
  const wild = /[*?]/.test(pattern);
  const re = pwshWildcard(pattern);
  const out: CommandRow[] = [];
  const userAliases = Object.entries(run.env.aliases);
  const builtinAliases = Object.entries(pwshAliases()).filter(([a]) => !userAliases.some(([u]) => u.toLowerCase() === a));
  for (const [alias, target] of [...userAliases, ...builtinAliases]) {
    if (wild ? re.test(alias) : alias.toLowerCase() === pattern.toLowerCase()) out.push({ kind: 'Alias', name: `${alias} -> ${target}`, version: '', source: '' });
  }
  const cmdlets = new Set<string>();
  const direct = wild ? undefined : pwshCanonical(pattern);
  if (direct && direct.toLowerCase() === pattern.toLowerCase()) cmdlets.add(direct);
  if (wild) for (const n of new Set(Object.values(pwshAliases()))) if (re.test(n)) cmdlets.add(n);
  for (const n of cmdlets) {
    const kind = 'Cmdlet';
    out.push({ kind, name: n, version: kind === 'Cmdlet' ? '7.0.0.0' : '', source: kind === 'Cmdlet' ? (PS_MODULE[n] ?? familyPwsh().modules[n] ?? 'Microsoft.PowerShell.Management') : '' });
  }
  if (!wild) {
    for (const hit of windowsPathHits(run, pattern, { includeCwd: false })) {
      const file = hit.slice(hit.lastIndexOf('\\') + 1);
      out.push({ kind: 'Application', name: file, version: '10.0.2262…', source: hit });
    }
  }
  return all ? out : out.slice(0, 1);
}


// ───────────────────────────── cmd.exe: help, where, /? ─────────────────────────────

/** `/?` pages of the cmd.exe commands simulated anywhere in the shell family. */
export const CMD_HELP: Readonly<Record<string, string>> = {
  dir: 'Displays a list of files and subdirectories in a directory.\n\nDIR [drive:][path][filename] [/A[[:]attributes]] [/B] [/S]\n\n  [drive:][path][filename]\n              Specifies drive, directory, and/or files to list.\n\n  /A          Displays files with specified attributes.\n  attributes   D  Directories                R  Read-only files\n               H  Hidden files               A  Files ready for archiving\n               S  System files               L  Reparse Points\n               -  Prefix meaning not\n  /B          Uses bare format (no heading information or summary).\n  /S          Displays files in specified directory and all subdirectories.\n',
  cd: 'Displays the name of or changes the current directory.\n\nCHDIR [/D] [drive:][path]\nCHDIR [..]\nCD [/D] [drive:][path]\nCD [..]\n\n  ..   Specifies that you want to change to the parent directory.\n\nUse the /D switch to change current drive in addition to changing current\ndirectory for a drive.\n',
  set: 'Displays, sets, or removes cmd.exe environment variables.\n\nSET [variable=[string]]\n\n  variable  Specifies the environment-variable name.\n  string    Specifies a series of characters to assign to the variable.\n\nType SET without parameters to display the current environment variables.\n\nIf SET is given only a variable name, it displays all variables whose name\nstarts with that text.\n',
  echo: 'Displays messages, or turns command-echoing on or off.\n\n  ECHO [ON | OFF]\n  ECHO [message]\n\nType ECHO without parameters to display the current echo setting.\n',
  where: 'WHERE [/R dir] [/Q] [/F] [/T] pattern...\n\nDescription:\n    Displays the location of files that match the search pattern.\n    By default, the search is done along the current directory and in\n    the paths specified by the PATH environment variable.\n\nParameter List:\n    /Q       Returns only the exit code, without displaying the list\n             of matched files. (Quiet mode)\n',
  setx: 'SetX has three ways of working:\n\nSyntax 1:\n    SETX [/S system [/U [domain\\]user [/P [password]]]] var value [/M]\n\nDescription:\n    Creates or modifies environment variables in the user or system\n    environment. Does not affect the current console.\n\n    /M                     Specifies that the variable should be set in\n                           the system wide (HKEY_LOCAL_MACHINE)\n                           environment. The default is to set the\n                           variable under the HKEY_CURRENT_USER\n                           environment.\n\nNOTE: 1) SETX writes variables to the master environment in the registry.\n      2) Values are limited to 1024 characters.\n',
  doskey: 'Edits command lines, recalls Windows commands, and creates macros.\n\nDOSKEY [/MACROS] [/HISTORY] [macroname=[text]]\n\n  /MACROS        Displays all Doskey macros.\n  /HISTORY       Displays all commands stored in memory.\n  macroname      Specifies a name for a macro you create.\n  text           Specifies commands you want to record.\n\n  $1-$9   Batch parameters.\n  $*      Symbol replaced by everything following macro name on command line.\n',
  forfiles: 'FORFILES [/P pathname] [/M searchmask] [/S]\n         [/C command] [/D [+ | -] {MM/dd/yyyy | dd}]\n\nDescription:\n    Selects a file (or set of files) and executes a\n    command on that file.\n\nParameter List:\n    /M    searchmask    Searches files according to a searchmask.\n    /S                  Instructs forfiles to recurse into subdirectories.\n    /C    command       Indicates the command to execute for each file.\n                        Variables: @file, @path, @fdate, @ftime.\n    /D    date          Selects files with a last modified date greater\n                        than or equal to (+), or less than or equal to\n                        (-), the specified date or "dd" days ago.\n',
  help: 'Provides help information for Windows commands.\n\nHELP [command]\n\n    command - displays help information on that command.\n',
  exit: 'Quits the CMD.EXE program (command interpreter) or the current batch\nscript.\n\nEXIT [/B] [exitCode]\n\n  /B          specifies to exit the current batch script instead of\n              CMD.EXE.\n  exitCode    specifies a numeric number.\n',
  copy: 'Copies one or more files to another location.\n\nCOPY [/Y | /-Y] source [destination]\n',
  type: 'Displays the contents of a text file or files.\n\nTYPE [drive:][path]filename\n',
  if: 'Performs conditional processing in batch programs.\n\nIF [NOT] ERRORLEVEL number command\nIF [NOT] string1==string2 command\nIF [NOT] EXIST filename command\n',
  for: 'Runs a specified command for each file in a set of files.\n\nFOR %variable IN (set) DO command [command-parameters]\n\n  %variable  Specifies a single letter replaceable parameter.\n  (set)      Specifies a set of one or more files.  Wildcards may be used.\n\nTo use the FOR command in a batch program, specify %%variable instead\nof %variable.\n',
};

const CMD_HELP_LIST =
  'For more information on a specific command, type HELP command-name\n' +
  'CD             Displays the name of or changes the current directory.\n' +
  'CHDIR          Displays the name of or changes the current directory.\n' +
  'CLS            Clears the screen.\n' +
  'COPY           Copies one or more files to another location.\n' +
  'DEL            Deletes one or more files.\n' +
  'DIR            Displays a list of files and subdirectories in a directory.\n' +
  'DOSKEY         Edits command lines, recalls Windows commands, and creates\n               macros.\n' +
  'ECHO           Displays messages, or turns command echoing on or off.\n' +
  'EXIT           Quits the CMD.EXE program (command interpreter).\n' +
  'FINDSTR        Searches for strings in files.\n' +
  'FOR            Runs a specified command for each file in a set of files.\n' +
  'FORFILES       Selects files in a folder for batch processing.\n' +
  'HELP           Provides Help information for Windows commands.\n' +
  'IF             Performs conditional processing in batch programs.\n' +
  'MD             Creates a directory.\n' +
  'MKDIR          Creates a directory.\n' +
  'MOVE           Moves one or more files from one directory to another\n               directory.\n' +
  'REN            Renames a file or files.\n' +
  'SET            Displays, sets, or removes Windows environment variables.\n' +
  'TYPE           Displays the contents of a text file.\n' +
  'WHERE          Displays the location of files that match a search pattern.\n' +
  '\nFor more information on tools see the command-line reference in the online help.\n';

function cmdHelp(): CommandDef {
  return def('help', 'external', (args, run) => {
    const name = args[0]?.value.toLowerCase();
    if (!name) {
      run.out(CMD_HELP_LIST);
      return;
    }
    const page = CMD_HELP[name === 'chdir' ? 'cd' : name];
    if (!page) {
      run.out(`This command is not supported by the help utility.  Try "${name} /?".\n`);
      run.status = 1;
      return;
    }
    run.out(page);
  }, ['only the commands simulated by the shell family have a page']);
}

/** Print the `/?` page of a cmd.exe command; true when it did (the command then stops). */
export function cmdSlashHelp(run: Run, name: string, args: readonly WordToken[]): boolean {
  if (!args.some((a) => !a.quoted && a.value === '/?')) return false;
  run.out(CMD_HELP[name] ?? `${name.toUpperCase()} has no simulated help page.\n`);
  return true;
}

function cmdWhere(): CommandDef {
  return def('where', 'external', (args, run) => {
    if (cmdSlashHelp(run, 'where', args)) return;
    let quiet = false;
    const patterns: WordToken[] = [];
    for (const a of args) {
      if (!a.quoted && /^\/q$/i.test(a.value)) quiet = true;
      else if (!a.quoted && a.value.startsWith('/')) {
        run.err(`ERROR: Invalid argument or option - '${a.value}'.\nType "WHERE /?" for usage.\n`);
        run.error('invalid-option', `where: invalid option ${a.value}`);
        run.status = 2;
        return;
      } else patterns.push(a);
    }
    if (patterns.length === 0) {
      run.err('ERROR: The syntax of this command is incorrect.\nType "WHERE /?" for usage.\n');
      run.status = 2;
      return;
    }
    const hits: string[] = [];
    for (const p of patterns) hits.push(...windowsPathHits(run, p.value, { includeCwd: true }));
    if (hits.length === 0) {
      if (!quiet) run.err('INFO: Could not find files for the given pattern(s).\n');
      run.error('no-such-path', 'where: no match');
      run.status = 1;
      return;
    }
    if (!quiet) run.out(hits.join('\n') + '\n');
  }, ['/R recursive search and $env: patterns', 'wildcard patterns']);
}

// ───────────────────────────── Tables ─────────────────────────────

export function helpPosix(shell: 'bash' | 'zsh'): Record<string, CommandDef> {
  const t: Record<string, CommandDef> = {
    man: manCommand(),
    apropos: def('apropos', 'external', (args, run) => aproposSearch(run, args.map((a) => a.value))),
    type: typeLike('type'),
    which: typeLike('which'),
    command: typeLike('command'),
  };
  if (shell === 'bash') t['help'] = bashHelp();
  else t['whence'] = typeLike('whence');
  return t;
}

export function helpPwsh(): Record<string, CommandDef> {
  return { 'get-help': getHelp(), 'update-help': updateHelp(), 'get-command': getCommand() };
}

export function helpCmd(): Record<string, CommandDef> {
  return { help: cmdHelp(), where: cmdWhere() };
}

export const HELP_PWSH_PAGES = PS_HELP;
