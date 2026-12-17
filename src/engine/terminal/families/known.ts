/**
 * Real commands that exist on a clean machine of each profile but are not simulated yet. Typing one
 * gives an honest notice ("not simulated yet") instead of a fake "command not found". Implemented
 * commands are resolved first; a test (core.test.ts) fails when a name here is implemented, so
 * remove a command from these lists when a family implements it.
 */
import type { Dialect } from '../expand.ts';

const POSIX = [
  'cmp', 'nl', 'paste', 'rev', 'fold', 'fmt', 'od', 'xxd', 'strings', 'file', 'info', 'whatis', 'whereis',
  'locate', 'read', 'printf', 'basename', 'dirname', 'cal', 'bc', 'expr', 'seq', 'yes', 'watch',
  'time', 'chgrp', 'su', 'disown', 'wait', 'service', 'dmesg', 'hostname', 'lsblk', 'mount', 'tracepath',
  'sftp', 'dpkg', 'node', 'md5sum', 'vim', 'vi', 'code', 'open', 'xdg-open',
  'crontab',
];

const CMD = [
  'comp', 'tree', 'attrib', 'vol', 'wmic', 'timeout', 'title', 'color', 'date', 'time', 'path', 'pushd',
  'popd', 'node', 'shutdown',
];

const PWSH = [
  'convertto-csv', 'get-itemproperty', 'split-path', 'join-path', 'set-acl',
  'get-netipconfiguration', 'invoke-restmethod', 'get-variable', 'set-variable', 'node', 'code',
];

/** The lists, for the test that keeps them free of implemented commands. */
export const KNOWN_UNSIMULATED = { posix: POSIX, cmd: CMD, pwsh: PWSH } as const;

const SETS: Readonly<Record<Dialect, ReadonlySet<string>>> = {
  bash: new Set(POSIX),
  zsh: new Set(POSIX),
  cmd: new Set(CMD),
  pwsh: new Set(PWSH),
};

/** True when `name` is a real command of this dialect that the simulator does not cover yet. */
export function isKnownUnsimulated(dialect: Dialect, name: string): boolean {
  const key = dialect === 'cmd' || dialect === 'pwsh' ? name.toLowerCase().replace(/\.exe$/, '') : name;
  return SETS[dialect].has(key);
}
