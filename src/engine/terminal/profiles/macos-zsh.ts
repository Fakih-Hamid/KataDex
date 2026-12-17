/**
 * macOS / zsh 5.9 with the BSD userland shipped in macOS 14, C locale, 80×24.
 * Prompt is the zsh default PS1='%n@%m %1~ %# ' with user `user` and host `lab`.
 */
import type { Run } from '../exec.ts';
import { ZSH_LEX } from '../parser.ts';
import type { ProfileMeta, Vfs } from '../types.ts';
import { baseName, isRoot, pathEquals } from '../vfs.ts';
import { familyPosix } from '../families/index.ts';
import { metaList, type CommandDef, type ProfileDef } from './profile.ts';
import {
  catCommand,
  cdCommand,
  clearCommand,
  echoCommand,
  grepCommand,
  historyCommand,
  lsCommand,
  pwdCommand,
  typeCommand,
  type PosixFlavor,
} from './posix.ts';

const BIN = new Set(['ls', 'cat', 'mkdir', 'echo', 'pwd']);

const flavor: PosixFlavor = {
  shell: 'zsh',
  userland: 'bsd',
  width: 80,
  externalPath: (name) => (BIN.has(name) ? `/bin/${name}` : `/usr/bin/${name}`),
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
  type: typeCommand(flavor, () => commands, 'type'),
  whence: typeCommand(flavor, () => commands, 'whence'),
  which: typeCommand(flavor, () => commands, 'which'),
});
Object.assign(commands, familyPosix(flavor));

export const MACOS_ZSH_META: ProfileMeta = {
  id: 'macos-zsh',
  os: 'macOS 14 Sonoma (Apple silicon)',
  shell: 'zsh',
  shellVersion: '5.9',
  terminalHost: 'Terminal.app (xterm-256color), plain text, no colour',
  lineEditor: 'ZLE, emacs mode, default bindings',
  locale: 'C',
  encoding: 'UTF-8',
  width: 80,
  height: 24,
  promptDefinition: "PS1='%n@%m %1~ %# ' (default zsh prompt: user@host, last path component, %)",
  home: '/Users/user',
  caseRule: 'insensitive',
  pathStyle: 'posix',
  commands: metaList(commands),
  omitted: [
    'command substitution, here-documents, subshells, functions and control structures on the command line (reported as unsupported)',
    'line continuation for an unclosed quote',
    'auto_cd, named directories, the directory stack beyond `cd -`',
    'BSD ls colour and the exact column spacing (no reference machine was available)',
    '`help` is not a zsh builtin: it reports command not found, as on a clean macOS',
  ],
};

function zshPromptSegment(cwd: string, vfs: Vfs): string {
  if (pathEquals(vfs, cwd, vfs.home)) return '~';
  if (isRoot(cwd, 'posix')) return '/';
  return baseName(cwd, 'posix');
}

export const macosZsh: ProfileDef = {
  meta: MACOS_ZSH_META,
  lex: ZSH_LEX,
  tildeExpansion: true,
  blankLineBeforePrompt: false,
  prompt: (cwd, vfs) => `user@lab ${zshPromptSegment(cwd, vfs)} % `,
  resolveCommand(name, args) {
    const def = commands[name.value];
    return def ? { def, args, canonicalName: name.value } : undefined;
  },
  unknownCommand(name: string, run: Run) {
    if (name.includes('/')) {
      run.err(`zsh: no such file or directory: ${name}\n`);
    } else {
      run.err(`zsh: command not found: ${name}\n`);
    }
    run.error('command-not-found', `zsh: command not found: ${name}`);
    run.status = 127;
  },
};
