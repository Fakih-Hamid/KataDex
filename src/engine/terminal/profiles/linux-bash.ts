/**
 * Linux / GNU bash 5.2 with GNU coreutils 9.x and GNU grep 3.x, C locale, 80×24.
 * Prompt pinned to PS1='$PWD$ ' as in the brief's acceptance transcript.
 */
import type { Run } from '../exec.ts';
import { BASH_LEX } from '../parser.ts';
import type { ProfileMeta } from '../types.ts';
import { familyPosix } from '../families/index.ts';
import { metaList, type CommandDef, type ProfileDef } from './profile.ts';
import {
  catCommand,
  cdCommand,
  clearCommand,
  echoCommand,
  grepCommand,
  helpCommand,
  historyCommand,
  lsCommand,
  pwdCommand,
  typeCommand,
  type PosixFlavor,
} from './posix.ts';

const flavor: PosixFlavor = {
  shell: 'bash',
  userland: 'gnu',
  width: 80,
  externalPath: (name) => `/usr/bin/${name}`,
};

const commands: Record<string, CommandDef> = {};
Object.assign(commands, {
  cd: cdCommand(flavor),
  pwd: pwdCommand(flavor),
  ls: lsCommand(flavor),
  cat: catCommand(flavor),
  echo: echoCommand(flavor),
  clear: clearCommand(),
  history: historyCommand(flavor),
  grep: grepCommand(flavor),
  help: helpCommand(),
  type: typeCommand(flavor, () => commands, 'type'),
});
Object.assign(commands, familyPosix(flavor));

export const LINUX_BASH_META: ProfileMeta = {
  id: 'linux-bash',
  os: 'Linux (Ubuntu 24.04 LTS, x86_64)',
  shell: 'GNU bash',
  shellVersion: '5.2',
  terminalHost: 'GNOME Terminal (xterm-256color), plain text, no colour',
  lineEditor: 'GNU Readline, emacs mode, default bindings',
  locale: 'C',
  encoding: 'UTF-8',
  width: 80,
  height: 24,
  promptDefinition: "PS1='$PWD$ ' (absolute working directory, dollar, space)",
  home: '/home/user',
  caseRule: 'sensitive',
  pathStyle: 'posix',
  commands: metaList(commands),
  omitted: [
    'command substitution, here-documents, subshells, functions and control structures on the command line (reported as unsupported)',
    'line continuation for an unclosed quote',
    'tab completion and Ctrl-C/Ctrl-D handling (owned by the UI layer)',
    'HISTCONTROL deduplication (clean profile: none)',
  ],
};

export const linuxBash: ProfileDef = {
  meta: LINUX_BASH_META,
  lex: BASH_LEX,
  tildeExpansion: true,
  blankLineBeforePrompt: false,
  prompt: (cwd) => `${cwd}$ `,
  resolveCommand(name, args) {
    const def = commands[name.value];
    return def ? { def, args, canonicalName: name.value } : undefined;
  },
  unknownCommand(name: string, run: Run) {
    if (name.includes('/')) {
      run.err(`bash: ${name}: No such file or directory\n`);
    } else {
      run.err(`bash: ${name}: command not found\n`);
    }
    run.error('command-not-found', `bash: ${name}: command not found`);
    run.status = 127;
  },
};
