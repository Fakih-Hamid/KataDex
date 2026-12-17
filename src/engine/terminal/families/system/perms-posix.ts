/**
 * System family, POSIX permissions and identity: whoami, id, groups, sudo, ls -l (extends the
 * practised ls), stat, chmod, chown, umask. GNU coreutils 9.x wording on Linux, BSD wording on macOS 14.
 * sudo asks for a password once per session (any line is accepted, never stored) and runs the rest of
 * the line as root through the interpreter; root-only changes (chown, systemctl, other users' processes)
 * check the effective user.
 */
import { plainWord } from '../../parser.ts';
import type { Run } from '../../exec.ts';
import { lsCommand } from '../../profiles/posix.ts';
import { dashFreeArgs, type CommandDef } from '../../profiles/profile.ts';
import type { NodeMeta, VfsNode, WordToken } from '../../types.ts';
import { baseName, fileSize, lookup, lookupNoFollow, parentPath, sortCLocale, updateNode, utf8Length, walkTree, withMeta } from '../../vfs.ts';
import { humanSize, umaskOf, withUmask } from '../../world/system.ts';
import { def, defaultOwner, fail, gnu, isRoot, lsDate, rawLine, type Flavor } from './shared.ts';

// ───────────────────────────── Accounts ─────────────────────────────

interface Account {
  readonly name: string;
  readonly id: number;
}

const LINUX_USERS: readonly Account[] = [
  { name: 'root', id: 0 }, { name: 'daemon', id: 1 }, { name: 'www-data', id: 33 }, { name: 'user', id: 1000 }, { name: 'nobody', id: 65534 },
];
const LINUX_GROUPS: readonly Account[] = [
  { name: 'root', id: 0 }, { name: 'daemon', id: 1 }, { name: 'adm', id: 4 }, { name: 'sudo', id: 27 }, { name: 'www-data', id: 33 }, { name: 'staff', id: 50 },
  { name: 'docker', id: 999 }, { name: 'user', id: 1000 }, { name: 'nogroup', id: 65534 },
];
const MAC_USERS: readonly Account[] = [{ name: 'root', id: 0 }, { name: 'daemon', id: 1 }, { name: '_www', id: 70 }, { name: 'user', id: 501 }, { name: 'nobody', id: -2 }];
const MAC_GROUPS: readonly Account[] = [
  { name: 'wheel', id: 0 }, { name: 'daemon', id: 1 }, { name: 'everyone', id: 12 }, { name: 'staff', id: 20 }, { name: '_www', id: 70 }, { name: 'admin', id: 80 }, { name: 'nogroup', id: -1 },
];

function users(f: Flavor): readonly Account[] {
  return gnu(f) ? LINUX_USERS : MAC_USERS;
}
function groupsOf(f: Flavor): readonly Account[] {
  return gnu(f) ? LINUX_GROUPS : MAC_GROUPS;
}
function gidOf(f: Flavor, name: string): number {
  return groupsOf(f).find((g) => g.name === name)?.id ?? 0;
}
function uidOf(f: Flavor, name: string): number {
  return users(f).find((u) => u.name === name)?.id ?? 0;
}

/** Effective user and groups (root under sudo). */
function who(run: Run, f: Flavor): { user: string; uid: number; groups: readonly string[] } {
  const id = run.world.identity;
  if (id.user === 'root') return { user: 'root', uid: 0, groups: gnu(f) ? ['root'] : ['wheel', 'daemon', 'admin'] };
  return { user: id.user, uid: id.uid, groups: id.groups };
}

function whoamiCommand(f: Flavor): CommandDef {
  return def('whoami', 'external', (args, run) => {
    if (args.length > 0) {
      if (gnu(f)) fail(run, 'too-many-arguments', `whoami: extra operand '${args[0]?.value}'\nTry 'whoami --help' for more information.`);
      else fail(run, 'usage', 'usage: whoami');
      return;
    }
    run.out(`${who(run, f).user}\n`);
  });
}

function idCommand(f: Flavor): CommandDef {
  return def('id', 'external', (args, run) => {
    const flags = new Set<string>();
    const operands: WordToken[] = [];
    for (const a of args) {
      if (!a.quoted && /^-[ugGnr]+$/.test(a.value)) for (const c of a.value.slice(1)) flags.add(c);
      else if (!a.quoted && a.value.startsWith('-')) {
        if (gnu(f)) fail(run, 'invalid-option', `id: invalid option -- '${a.value.slice(1, 2)}'\nTry 'id --help' for more information.`);
        else fail(run, 'invalid-option', `id: illegal option -- ${a.value.slice(1, 2)}\nusage: id [user]\n       id -A\n       id -F [user]\n       id -G [-n] [user]\n       id -M\n       id -P [user]\n       id -c\n       id -g [-nr] [user]\n       id -p [user]\n       id -u [-nr] [user]`);
        return;
      } else operands.push(a);
    }
    let subject = who(run, f);
    const named = operands[0]?.value;
    if (named !== undefined) {
      const account = users(f).find((u) => u.name === named);
      if (!account) {
        fail(run, 'usage', gnu(f) ? `id: '${named}': no such user` : `id: ${named}: no such user`);
        return;
      }
      if (named !== subject.user) {
        const g = named === 'root' ? (gnu(f) ? ['root'] : ['wheel', 'daemon', 'admin']) : named === 'www-data' ? ['www-data'] : named === '_www' ? ['_www'] : named === 'user' ? run.world.identity.groups : ['nogroup'];
        subject = { user: named, uid: account.id, groups: g };
      }
    }
    const primary = subject.groups[0] ?? 'user';
    const gid = gidOf(f, primary);
    const name = flags.has('n');
    if (flags.has('u')) return void run.out(`${name ? subject.user : subject.uid}\n`);
    if (flags.has('g')) return void run.out(`${name ? primary : gid}\n`);
    if (flags.has('G')) return void run.out(`${subject.groups.map((g) => (name ? g : String(gidOf(f, g)))).join(' ')}\n`);
    run.out(`uid=${subject.uid}(${subject.user}) gid=${gid}(${primary}) groups=${subject.groups.map((g) => `${gidOf(f, g)}(${g})`).join(',')}\n`);
  }, ['-Z (security context)', 'macOS -A -F -M -P -c -p', 'only the fixture accounts exist']);
}

function groupsCommand(f: Flavor): CommandDef {
  return def('groups', 'external', (args, run) => {
    const named = args[0]?.value;
    if (named !== undefined && named !== who(run, f).user) {
      if (!users(f).some((u) => u.name === named)) {
        fail(run, 'usage', gnu(f) ? `groups: '${named}': no such user` : `groups: ${named}: no such user`);
        return;
      }
    }
    const list = (named === 'root' ? (gnu(f) ? ['root'] : ['wheel', 'daemon', 'admin']) : named === 'www-data' || named === '_www' ? [named] : who(run, f).groups).join(' ');
    run.out(named !== undefined && gnu(f) ? `${named} : ${list}\n` : `${list}\n`);
  });
}

// ───────────────────────────── sudo ─────────────────────────────

const SHELL_BUILTINS = new Set(['cd', 'export', 'source', '.', 'alias', 'unalias', 'umask', 'set', 'unset', 'exit', 'history', 'jobs', 'fg', 'bg', 'pushd', 'popd', 'ulimit', 'type', 'wait']);

export const SUDO_NOTE = 'Any password is accepted here: the simulator never checks or stores it. A real sudo checks your own account password.';

function sudoCommand(f: Flavor): CommandDef {
  return def('sudo', 'external', (args, run) => {
    const opts = new Set<string>();
    let i = 0;
    let asUser: string | null = null;
    for (; i < args.length; i += 1) {
      const a = args[i]!;
      if (a.quoted || !a.value.startsWith('-') || a.value === '-') break;
      if (a.value === '--') {
        i += 1;
        break;
      }
      if (a.value === '-u') {
        asUser = args[i + 1]?.value ?? null;
        i += 1;
        continue;
      }
      if (!/^-[iklsvEHnSl]+$/.test(a.value)) {
        fail(run, 'invalid-option', gnu(f) ? `sudo: invalid option -- '${a.value.slice(1, 2)}'\nusage: sudo -h | -K | -k | -V` : `sudo: illegal option -- ${a.value.slice(1, 2)}\nusage: sudo -h | -K | -k | -V`);
        return;
      }
      for (const c of a.value.slice(1)) opts.add(c);
    }
    const rest = args.slice(i);
    if (opts.has('k') && rest.length === 0) {
      run.updateWorld((w) => ({ ...w, identity: { ...w.identity, sudoCached: false } }));
      return;
    }
    if (rest.length === 0 && !opts.has('l') && !opts.has('v') && !opts.has('i') && !opts.has('s')) {
      fail(run, 'usage', 'usage: sudo -h | -K | -k | -V\nusage: sudo -v [-ABkNnS] [-g group] [-h host] [-p prompt] [-u user]\nusage: sudo -l [-ABkNnS] [-g group] [-h host] [-p prompt] [-U user] [-u user] [command [arg ...]]\nusage: sudo [-ABbEHkNnPS] [-C num] [-D directory] [-g group] [-h host] [-p prompt] [-R directory] [-T timeout] [-u user] [VAR=value] [-i | -s] [command [arg ...]]');
      return;
    }
    const identity = run.world.identity;
    if (identity.user !== 'root') {
      if (!identity.sudoCached || opts.has('k')) {
        run.ask(gnu(f) ? `[sudo] password for ${identity.user}: ` : 'Password:', { secret: true });
        run.note(SUDO_NOTE);
        if (!identity.sudoAllowed) {
          fail(run, 'permission-denied', `${identity.user} is not in the sudoers file.${gnu(f) ? '  ' : ' '}This incident will be reported.`);
          return;
        }
        run.updateWorld((w) => ({ ...w, identity: { ...w.identity, sudoCached: true } }));
      }
    }
    if (opts.has('v') && rest.length === 0) return;
    if (opts.has('l')) {
      run.out(
        gnu(f)
          ? `Matching Defaults entries for ${identity.user} on ${identity.host}:\n    env_reset, mail_badpass, secure_path=/usr/local/sbin\\:/usr/local/bin\\:/usr/sbin\\:/usr/bin\\:/sbin\\:/bin\\:/snap/bin, use_pty\n\nUser ${identity.user} may run the following commands on ${identity.host}:\n    (ALL : ALL) ALL\n`
          : `Matching Defaults entries for ${identity.user} on ${identity.host}:\n    env_reset, env_keep+=BLOCKSIZE, env_keep+="COLORFGBG COLORTERM", env_keep+=__CF_USER_TEXT_ENCODING, env_keep+="CHARSET LANG LANGUAGE LC_ALL LC_COLLATE LC_CTYPE", env_keep+="LC_MESSAGES LC_MONETARY LC_NUMERIC LC_TIME", env_keep+="LINES COLUMNS", env_keep+=LSCOLORS, env_keep+=SSH_AUTH_SOCK, env_keep+=TZ, env_keep+="DISPLAY XAUTHORIZATION XAUTHORITY", env_keep+="EDITOR VISUAL", env_keep+="HOME MAIL", lecture_file=/etc/sudo_lecture\n\nUser ${identity.user} may run the following commands on ${identity.host}:\n    (ALL) ALL\n`,
      );
      return;
    }
    if (opts.has('i') || opts.has('s')) {
      run.unsupported(`A root shell (sudo -${opts.has('i') ? 'i' : 's'}) is not simulated: the prompt would change to root's and every command would run as root. Prefix single commands with sudo instead.`);
      return;
    }
    if (asUser !== null && asUser !== 'root') {
      run.unsupported(`sudo -u ${asUser} (running as another account than root) is not simulated.`);
      return;
    }
    const name = rest[0]?.value ?? '';
    if (SHELL_BUILTINS.has(name)) {
      fail(run, 'command-not-found', `sudo: ${name}: command not found`);
      return;
    }
    const saved = run.world.identity;
    run.updateWorld((w) => ({ ...w, identity: { ...w.identity, user: 'root', uid: 0, gid: 0, groups: [gnu(f) ? 'root' : 'wheel'], sudoCached: true } }));
    run.emit({ type: 'privilege', action: 'sudo', user: 'root' });
    try {
      run.execute(rawLine(rest), { stdin: run.stdin });
    } finally {
      run.updateWorld((w) => ({ ...w, identity: { ...saved, sudoCached: true } }));
    }
  }, ['the password is never checked (any line is accepted)', 'sudo -i / -s root shells', 'sudo -u other than root', 'timestamp timeout (the password is remembered for the whole session)']);
}

// ───────────────────────────── modes ─────────────────────────────

export function modeLetters(kind: VfsNode['kind'], mode: number): string {
  const t = kind === 'dir' ? 'd' : kind === 'link' ? 'l' : '-';
  const bit = (m: number, c: string) => ((mode & m) !== 0 ? c : '-');
  let u = bit(0o400, 'r') + bit(0o200, 'w') + bit(0o100, 'x');
  let g = bit(0o040, 'r') + bit(0o020, 'w') + bit(0o010, 'x');
  let o = bit(0o004, 'r') + bit(0o002, 'w') + bit(0o001, 'x');
  if (mode & 0o4000) u = u.slice(0, 2) + (mode & 0o100 ? 's' : 'S');
  if (mode & 0o2000) g = g.slice(0, 2) + (mode & 0o010 ? 's' : 'S');
  if (mode & 0o1000) o = o.slice(0, 2) + (mode & 0o001 ? 't' : 'T');
  return t + u + g + o;
}

export function modeOf(node: VfsNode): number {
  return node.meta?.mode ?? (node.kind === 'dir' ? 0o755 : node.kind === 'link' ? 0o777 : 0o644);
}

export function octal(mode: number, width = 3): string {
  return (mode & 0o7777).toString(8).padStart(width, '0');
}

/** Apply a chmod mode (octal or symbolic) to a current mode. Undefined when the mode text is invalid. */
export function applyMode(current: number, text: string, isDir: boolean, umask: number): number | undefined {
  if (/^[0-7]{1,4}$/.test(text)) {
    const v = Number.parseInt(text, 8);
    // GNU keeps a directory's set-group-ID bit when fewer than 5 digits are given.
    return text.length <= 3 ? (current & 0o7000 & (isDir ? 0o2000 : 0)) | v : v;
  }
  let mode = current;
  for (const clause of text.split(',')) {
    const m = /^([ugoa]*)((?:[-+=][rwxXst]*|[-+=][ugo])+)$/.exec(clause);
    if (!m) return undefined;
    const whoText = m[1] ?? '';
    const whoMask = whoText === '' ? 0o7777 : [...whoText].reduce((acc, c) => acc | (c === 'u' ? 0o4700 : c === 'g' ? 0o2070 : c === 'o' ? 0o1007 : 0o7777), 0);
    const masked = whoText === '' ? ~umask & 0o7777 : 0o7777;
    const ops = (m[2] ?? '').match(/[-+=][rwxXst]*|[-+=][ugo]/g) ?? [];
    for (const op of ops) {
      const sign = op[0];
      const perms = op.slice(1);
      let bits = 0;
      if (/^[ugo]$/.test(perms)) {
        const src = perms === 'u' ? (mode >> 6) & 7 : perms === 'g' ? (mode >> 3) & 7 : mode & 7;
        bits = (src << 6) | (src << 3) | src;
      } else {
        for (const c of perms) {
          if (c === 'r') bits |= 0o444;
          if (c === 'w') bits |= 0o222;
          if (c === 'x') bits |= 0o111;
          if (c === 'X' && (isDir || (current & 0o111) !== 0)) bits |= 0o111;
          if (c === 's') bits |= 0o6000;
          if (c === 't') bits |= 0o1000;
        }
      }
      const effective = bits & whoMask & (sign === '=' ? 0o7777 : masked);
      if (sign === '+') mode |= effective;
      else if (sign === '-') mode &= ~effective;
      else mode = (mode & ~(whoMask & 0o7777 & (whoText === '' ? 0o0777 : 0o7777))) | effective;
    }
  }
  return mode & 0o7777;
}

function ownerOf(run: Run, node: VfsNode): string {
  return node.meta?.owner ?? defaultOwner(run).owner;
}
function groupOfNode(run: Run, node: VfsNode): string {
  return node.meta?.group ?? defaultOwner(run).group;
}

function setMeta(run: Run, path: string, patch: NodeMeta): void {
  const r = updateNode(run.vfs, path, (n) => withMeta(n, { ...(n.meta ?? {}), ...patch }));
  if (r.ok) run.vfs = r.vfs;
}

function mayChange(run: Run, node: VfsNode): boolean {
  return isRoot(run) || ownerOf(run, node) === run.world.identity.user;
}

// ───────────────────────────── chmod ─────────────────────────────

const BSD_CHMOD_USAGE = 'usage:\tchmod [-fhv] [-R [-H | -L | -P]] [-a | +a | =a  [i][# [ n]]] mode|entry file ...\n\tchmod [-fhv] [-R [-H | -L | -P]] [-E | -C | -N | -i | -I] file ...';

function chmodCommand(f: Flavor): CommandDef {
  return def('chmod', 'external', (args, run) => {
    const opts = new Set<string>();
    let mode: string | null = null;
    const files: WordToken[] = [];
    for (const a of args) {
      const v = a.value;
      if (!a.quoted && mode === null && /^-[Rvcf]+$/.test(v)) {
        for (const c of v.slice(1)) opts.add(c);
        continue;
      }
      if (!a.quoted && mode === null && gnu(f) && ['--recursive', '--verbose', '--changes', '--silent', '--quiet'].includes(v)) {
        opts.add(v === '--recursive' ? 'R' : v === '--verbose' ? 'v' : v === '--changes' ? 'c' : 'f');
        continue;
      }
      if (mode === null) {
        if (!a.quoted && v.startsWith('-') && !/^-[rwxXst]+$/.test(v)) {
          if (gnu(f)) fail(run, 'invalid-option', `chmod: invalid option -- '${v.slice(1, 2)}'\nTry 'chmod --help' for more information.`);
          else fail(run, 'invalid-option', `chmod: illegal option -- ${v.slice(1, 2)}\n${BSD_CHMOD_USAGE}`);
          return;
        }
        mode = v;
        continue;
      }
      files.push(a);
    }
    if (mode === null || files.length === 0) {
      if (gnu(f)) fail(run, 'usage', mode === null ? "chmod: missing operand\nTry 'chmod --help' for more information." : `chmod: missing operand after '${mode}'\nTry 'chmod --help' for more information.`);
      else fail(run, 'usage', BSD_CHMOD_USAGE);
      return;
    }
    const umask = umaskOf(run.world.system);
    if (applyMode(0o644, mode, false, umask) === undefined) {
      fail(run, 'usage', gnu(f) ? `chmod: invalid mode: '${mode}'\nTry 'chmod --help' for more information.` : `chmod: Invalid file mode: ${mode}`);
      return;
    }
    for (const file of files) {
      const abs = run.resolve(file);
      const found = abs === undefined ? undefined : lookup(run.vfs, abs);
      if (abs === undefined || !found) {
        if (!opts.has('f')) fail(run, 'no-such-path', gnu(f) ? `chmod: cannot access '${file.value}': No such file or directory` : `chmod: ${file.value}: No such file or directory`);
        else run.status = 1;
        continue;
      }
      const targets = opts.has('R') && found.node.kind === 'dir' ? walkTree(run.vfs, found.canonicalPath).filter((t) => t.node.kind !== 'link') : [{ path: found.canonicalPath, node: found.node }];
      for (const t of targets) {
        const shownName = t.path === found.canonicalPath ? file.value : `${file.value.replace(/\/$/, '')}/${t.path.slice(found.canonicalPath.length + 1)}`;
        if (!mayChange(run, t.node)) {
          fail(run, 'permission-denied', gnu(f) ? `chmod: changing permissions of '${shownName}': Operation not permitted` : `chmod: Unable to change file mode on ${shownName}: Operation not permitted`);
          continue;
        }
        const before = modeOf(t.node);
        const after = applyMode(before, mode, t.node.kind === 'dir', umask) ?? before;
        if (after !== before) {
          setMeta(run, t.path, { mode: after });
          run.emit({ type: 'meta-changed', path: t.path, field: 'mode', value: octal(after) });
        }
        if (gnu(f) && (opts.has('v') || (opts.has('c') && after !== before))) {
          run.out(
            after === before
              ? `mode of '${shownName}' retained as ${octal(before, 4)} (${modeLetters(t.node.kind, before).slice(1)})\n`
              : `mode of '${shownName}' changed from ${octal(before, 4)} (${modeLetters(t.node.kind, before).slice(1)}) to ${octal(after, 4)} (${modeLetters(t.node.kind, after).slice(1)})\n`,
          );
        } else if (!gnu(f) && opts.has('v')) run.out(`${shownName}\n`);
      }
    }
  }, ['ACL editing (macOS +a/-a, Linux setfacl)', 'symbolic links are skipped during -R'], { pathArgs: (a) => dashFreeArgs(a).slice(1) });
}

// ───────────────────────────── chown ─────────────────────────────

function chownCommand(f: Flavor): CommandDef {
  return def('chown', 'external', (args, run) => {
    const opts = new Set<string>();
    let spec: string | null = null;
    const files: WordToken[] = [];
    for (const a of args) {
      if (!a.quoted && a.value.startsWith('-') && a.value.length > 1 && spec === null) {
        if (!/^-[Rvhf]+$/.test(a.value)) {
          if (gnu(f)) fail(run, 'invalid-option', `chown: invalid option -- '${a.value.slice(1, 2)}'\nTry 'chown --help' for more information.`);
          else fail(run, 'invalid-option', `chown: illegal option -- ${a.value.slice(1, 2)}\nusage: chown [-fhnvx] [-R [-H | -L | -P]] owner[:group] file ...\n       chown [-fhnvx] [-R [-H | -L | -P]] :group file ...`);
          return;
        }
        for (const c of a.value.slice(1)) opts.add(c);
        continue;
      }
      if (spec === null) spec = a.value;
      else files.push(a);
    }
    if (spec === null || files.length === 0) {
      if (gnu(f)) fail(run, 'usage', spec === null ? "chown: missing operand\nTry 'chown --help' for more information." : `chown: missing operand after '${spec}'\nTry 'chown --help' for more information.`);
      else fail(run, 'usage', 'usage: chown [-fhnvx] [-R [-H | -L | -P]] owner[:group] file ...\n       chown [-fhnvx] [-R [-H | -L | -P]] :group file ...');
      return;
    }
    const sep = spec.includes(':') ? ':' : spec.includes('.') && gnu(f) ? '.' : null;
    const owner = sep ? spec.slice(0, spec.indexOf(sep)) : spec;
    const group = sep ? spec.slice(spec.indexOf(sep) + 1) : '';
    if (owner !== '' && !users(f).some((u) => u.name === owner)) {
      fail(run, 'usage', gnu(f) ? `chown: invalid user: '${spec}'` : `chown: ${owner}: illegal user name`);
      return;
    }
    if (group !== '' && !groupsOf(f).some((g) => g.name === group)) {
      fail(run, 'usage', gnu(f) ? `chown: invalid group: '${spec}'` : `chown: ${group}: illegal group name`);
      return;
    }
    for (const file of files) {
      const abs = run.resolve(file);
      const found = abs === undefined ? undefined : lookup(run.vfs, abs);
      if (abs === undefined || !found) {
        fail(run, 'no-such-path', gnu(f) ? `chown: cannot access '${file.value}': No such file or directory` : `chown: ${file.value}: No such file or directory`);
        continue;
      }
      const targets = opts.has('R') && found.node.kind === 'dir' ? walkTree(run.vfs, found.canonicalPath) : [{ path: found.canonicalPath, node: found.node }];
      for (const t of targets) {
        const shownName = t.path === found.canonicalPath ? file.value : `${file.value.replace(/\/$/, '')}/${t.path.slice(found.canonicalPath.length + 1)}`;
        const oldOwner = ownerOf(run, t.node);
        const oldGroup = groupOfNode(run, t.node);
        const newOwner = owner === '' ? oldOwner : owner;
        const newGroup = group === '' ? (sep && owner !== '' && group === '' && gnu(f) ? oldGroup : oldGroup) : group;
        const selfGroupChange = oldOwner === run.world.identity.user && newOwner === oldOwner && run.world.identity.groups.includes(newGroup);
        if (!isRoot(run) && !selfGroupChange) {
          fail(run, 'permission-denied', gnu(f) ? `chown: changing ownership of '${shownName}': Operation not permitted` : `chown: ${shownName}: Operation not permitted`);
          if (opts.has('R')) break;
          continue;
        }
        if (newOwner !== oldOwner || newGroup !== oldGroup) {
          setMeta(run, t.path, { owner: newOwner, group: newGroup });
          if (newOwner !== oldOwner) run.emit({ type: 'meta-changed', path: t.path, field: 'owner', value: newOwner });
          if (newGroup !== oldGroup) run.emit({ type: 'meta-changed', path: t.path, field: 'group', value: newGroup });
        }
        if (opts.has('v')) {
          run.out(gnu(f) ? (newOwner === oldOwner && newGroup === oldGroup ? `ownership of '${shownName}' retained as ${newOwner}:${newGroup}\n` : `changed ownership of '${shownName}' from ${oldOwner}:${oldGroup} to ${newOwner}:${newGroup}\n`) : `${shownName}\n`);
        }
      }
    }
  }, ['numeric ids, --reference, --from', 'only the fixture accounts and groups exist'], { pathArgs: (a) => dashFreeArgs(a).slice(1) });
}

// ───────────────────────────── umask ─────────────────────────────

function symbolicUmask(mask: number): string {
  const part = (shift: number) => {
    const allowed = ~(mask >> shift) & 7;
    return `${allowed & 4 ? 'r' : ''}${allowed & 2 ? 'w' : ''}${allowed & 1 ? 'x' : ''}`;
  };
  return `u=${part(6)},g=${part(3)},o=${part(0)}`;
}

function umaskCommand(f: Flavor): CommandDef {
  const bash = f.shell === 'bash';
  return def('umask', 'builtin', (args, run) => {
    const flags = args.filter((a) => !a.quoted && /^-[Sp]+$/.test(a.value)).flatMap((a) => [...a.value.slice(1)]);
    const operands = args.filter((a) => a.quoted || !/^-[Sp]+$/.test(a.value));
    const mask = umaskOf(run.world.system);
    const value = operands[0]?.value;
    if (value === undefined) {
      if (flags.includes('S')) run.out(`${symbolicUmask(mask)}\n`);
      else if (flags.includes('p') && bash) run.out(`umask ${octal(mask, 4)}\n`);
      else run.out(`${bash ? octal(mask, 4) : octal(mask, 3)}\n`);
      return;
    }
    let next: number | undefined;
    if (/^[0-7]{1,4}$/.test(value)) next = Number.parseInt(value, 8);
    else if (/^\d+$/.test(value)) {
      fail(run, 'usage', bash ? `bash: umask: ${value}: octal number out of range` : `umask: bad umask`);
      return;
    } else {
      // Symbolic: the bits named are the ones *allowed*; the mask is the complement.
      const allowed = applyMode(~mask & 0o777, value, true, 0);
      if (allowed === undefined) {
        fail(run, 'usage', bash ? `bash: umask: \`${value.replace(/^[ugoa]*/, '').slice(0, 1)}': invalid symbolic mode operator` : `umask: bad symbolic mode operator: ${value}`);
        return;
      }
      next = ~allowed & 0o777;
    }
    run.updateWorld((w) => ({ ...w, system: withUmask(w.system, next ?? mask) }));
    if (flags.includes('S')) run.out(`${symbolicUmask(next & 0o777)}\n`);
  }, ['new files created by touch, mkdir and redirections keep the default modes 644/755 (the mask is recorded but not applied by other families)']);
}

// ───────────────────────────── ls -l and stat ─────────────────────────────

function inodeOf(path: string): number {
  let h = 7;
  for (const c of path) h = (h * 31 + c.charCodeAt(0)) % 900000;
  return 1048576 + h;
}

function sizeOf(node: VfsNode): number {
  return node.kind === 'file' ? fileSize(node) : node.kind === 'link' ? utf8Length(node.target) : 4096;
}

function blocksKb(node: VfsNode): number {
  if (node.kind === 'dir') return 4;
  if (node.kind === 'link') return 0;
  return fileSize(node) === 0 ? 0 : Math.ceil(fileSize(node) / 4096) * 4;
}

function nlinkOf(node: VfsNode): number {
  return node.kind === 'dir' ? 2 + node.children.filter((c) => c.kind === 'dir').length : 1;
}

function mtimeOf(run: Run, node: VfsNode): string {
  return node.meta?.mtime ?? `${run.vfs.timestamp.date} ${run.vfs.timestamp.time}`;
}

interface LongRow {
  readonly node: VfsNode;
  readonly name: string;
}

function longLines(run: Run, f: Flavor, rows: readonly LongRow[], human: boolean): string[] {
  const anyAcl = rows.some((r) => (r.node.meta?.acl?.length ?? 0) > 0);
  const cells = rows.map((r) => {
    const acl = (r.node.meta?.acl?.length ?? 0) > 0 ? '+' : gnu(f) ? (anyAcl ? ' ' : '') : ' ';
    const size = human ? (r.node.kind === 'dir' ? '4.0K' : humanBytes(sizeOf(r.node))) : String(sizeOf(r.node));
    return [modeLetters(r.node.kind, modeOf(r.node)) + acl, String(nlinkOf(r.node)), ownerOf(run, r.node), groupOfNode(run, r.node), size, lsDate(mtimeOf(run, r.node)), r.node.kind === 'link' ? `${r.name} -> ${r.node.target}` : r.name];
  });
  const w = [0, 1, 2, 3, 4].map((i) => Math.max(...cells.map((c) => (c[i] ?? '').length)));
  return cells.map((c) =>
    gnu(f)
      ? `${c[0]} ${c[1]?.padStart(w[1] ?? 0)} ${c[2]?.padEnd(w[2] ?? 0)} ${c[3]?.padEnd(w[3] ?? 0)} ${c[4]?.padStart(w[4] ?? 0)} ${c[5]} ${c[6]}`
      : `${c[0]} ${c[1]?.padStart(w[1] ?? 0)} ${c[2]?.padEnd(w[2] ?? 0)}  ${c[3]?.padEnd(w[3] ?? 0)}  ${c[4]?.padStart(w[4] ?? 0)} ${c[5]} ${c[6]}`,
  );
}

/** `ls -lh` sizes: bytes below 1024 as is, then K/M/G with one decimal under 10 (rounded up). */
function humanBytes(bytes: number): string {
  if (bytes < 1024) return String(bytes);
  return humanSize(Math.ceil(bytes / 1024));
}

/**
 * `ls` extended with the long format when a path is named (`ls -l deploy.sh`, `ls -la project`,
 * `ls -ld site`). Without -l, or with -l and no path, the practised ls runs unchanged.
 */
function lsExtended(f: Flavor): CommandDef {
  const base = lsCommand(f);
  return {
    meta: {
      ...base.meta,
      omitted: [
        ...base.meta.omitted.filter((o) => !o.startsWith('long format')),
        'long format -l: no colour, no -i/-s columns; ACLs shown only as the + marker',
        'ACL details (getfacl / ls -le); the + marker is shown',
      ],
    },
    pathArgs: base.pathArgs,
    run(args, run, invokedAs) {
      const flags: string[] = [];
      const operands: WordToken[] = [];
      let end = false;
      for (const a of args) {
        if (!end && !a.quoted && a.value === '--') {
          end = true;
          continue;
        }
        if (!end && !a.quoted && a.value.startsWith('-') && a.value.length > 1 && !a.value.startsWith('--')) flags.push(...a.value.slice(1));
        else operands.push(a);
      }
      // Bare `ls -l` lists the current folder, as `ls -l .` does.
      if (operands.length === 0) operands.push(plainWord('.'));
      if (!flags.includes('l') || flags.some((c) => !'lahdA1n'.includes(c)) || args.some((a) => !a.quoted && a.value.startsWith('--') && a.value !== '--')) {
        base.run(args, run, invokedAs);
        return;
      }
      const all = flags.includes('a');
      const almost = flags.includes('A');
      const dirSelf = flags.includes('d');
      const human = flags.includes('h');
      const fileRows: LongRow[] = [];
      const dirBlocks: string[] = [];
      let status = 0;
      for (const op of operands) {
        const abs = run.resolve(op);
        const raw = abs === undefined ? undefined : lookupNoFollow(run.vfs, abs);
        if (abs === undefined || !raw) {
          run.err(gnu(f) ? `ls: cannot access '${op.value}': No such file or directory\n` : `ls: ${op.value}: No such file or directory\n`);
          run.error('no-such-path', `ls: ${op.value}: no such file or directory`);
          status = gnu(f) ? 2 : 1;
          continue;
        }
        const followed = lookup(run.vfs, abs);
        const node = raw.node.kind === 'link' && followed?.node.kind === 'dir' && !dirSelf && op.value.endsWith('/') ? followed.node : raw.node;
        if (node.kind !== 'dir' || dirSelf) {
          fileRows.push({ node, name: op.value });
          continue;
        }
        const children = sortCLocale(node.children.map((c) => c.name).filter((n) => all || almost || !n.startsWith('.')));
        const rows: LongRow[] = [];
        if (all) {
          rows.push({ node, name: '.' });
          const parent = lookup(run.vfs, parentPath(raw.canonicalPath, run.vfs.style))?.node ?? node;
          rows.push({ node: parent, name: '..' });
        }
        for (const name of children) {
          const child = node.children.find((c) => c.name === name);
          if (child) rows.push({ node: child, name });
        }
        run.emit({ type: 'listing', dir: followed?.canonicalPath ?? raw.canonicalPath, entries: rows.map((r) => r.name) });
        const totalKb = rows.filter((r) => r.name !== '.' && r.name !== '..').reduce((s, r) => s + blocksKb(r.node), 0) + (all ? 8 : 0);
        const total = gnu(f) ? (human ? humanSize(totalKb) : String(totalKb)) : String(totalKb * 2);
        const header = operands.length > 1 ? `${op.value}:\n` : '';
        dirBlocks.push(`${header}total ${total}\n${rows.length > 0 ? longLines(run, f, rows, human).join('\n') + '\n' : ''}`);
      }
      const parts: string[] = [];
      if (fileRows.length > 0) parts.push(longLines(run, f, fileRows, human).join('\n') + '\n');
      parts.push(...dirBlocks);
      if (parts.length > 0) run.out(parts.join('\n'));
      if (fileRows.length > 0 && dirBlocks.length === 0) run.emit({ type: 'listing', dir: run.cwd, entries: fileRows.map((r) => baseName(r.name, 'posix')) });
      run.status = status;
    },
  };
}

function statFormat(run: Run, f: Flavor, format: string, node: VfsNode, name: string): string {
  const mode = modeOf(node);
  const owner = ownerOf(run, node);
  const group = groupOfNode(run, node);
  if (gnu(f)) {
    return format.replace(/%([aAUGugnsFi%])/g, (_m, c: string) => {
      switch (c) {
        case 'a': return mode.toString(8);
        case 'A': return modeLetters(node.kind, mode);
        case 'U': return owner;
        case 'G': return group;
        case 'u': return String(uidOf(f, owner));
        case 'g': return String(gidOf(f, group));
        case 'n': return name;
        case 's': return String(sizeOf(node));
        case 'F': return node.kind === 'dir' ? 'directory' : node.kind === 'link' ? 'symbolic link' : node.content === '' ? 'regular empty file' : 'regular file';
        case 'i': return String(inodeOf(name));
        default: return '%';
      }
    });
  }
  return format.replace(/%(Lp|Sp|Su|Sg|HT|[ugNzpi%])/g, (_m, c: string) => {
    switch (c) {
      case 'Lp': return (mode & 0o7777).toString(8);
      case 'Sp': return modeLetters(node.kind, mode);
      case 'Su': return owner;
      case 'Sg': return group;
      case 'u': return String(uidOf(f, owner));
      case 'g': return String(gidOf(f, group));
      case 'N': return name;
      case 'z': return String(sizeOf(node));
      case 'p': return (mode | (node.kind === 'dir' ? 0o40000 : 0o100000)).toString(8);
      case 'HT': return node.kind === 'dir' ? 'Directory' : node.kind === 'link' ? 'Symbolic Link' : 'Regular File';
      case 'i': return String(inodeOf(name));
      default: return '%';
    }
  });
}

function statCommand(f: Flavor): CommandDef {
  return def('stat', 'external', (args, run) => {
    let format: string | null = null;
    const files: WordToken[] = [];
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i]!;
      if (!a.quoted && gnu(f) && (a.value === '-c' || a.value === '--format')) {
        format = args[i + 1]?.value ?? '';
        i += 1;
      } else if (!a.quoted && gnu(f) && a.value.startsWith('--format=')) format = a.value.slice(9);
      else if (!a.quoted && gnu(f) && a.value.startsWith('--printf=')) format = a.value.slice(9).replace(/\\n/g, '\n');
      else if (!a.quoted && !gnu(f) && a.value === '-f') {
        format = args[i + 1]?.value ?? '';
        i += 1;
      } else if (!a.quoted && a.value === '-L') continue;
      else if (!a.quoted && a.value.startsWith('-') && a.value.length > 1) {
        if (gnu(f)) fail(run, 'invalid-option', `stat: invalid option -- '${a.value.slice(1, 2)}'\nTry 'stat --help' for more information.`);
        else fail(run, 'invalid-option', `stat: illegal option -- ${a.value.slice(1, 2)}\nusage: stat [-FLnq] [-f format | -l | -r | -s | -x] [-t timefmt] [file|handle ...]`);
        return;
      } else files.push(a);
    }
    if (files.length === 0) {
      fail(run, 'usage', gnu(f) ? "stat: missing operand\nTry 'stat --help' for more information." : 'usage: stat [-FLnq] [-f format | -l | -r | -s | -x] [-t timefmt] [file|handle ...]');
      return;
    }
    for (const file of files) {
      const abs = run.resolve(file);
      const raw = abs === undefined ? undefined : lookupNoFollow(run.vfs, abs);
      if (!raw) {
        fail(run, 'no-such-path', gnu(f) ? `stat: cannot statx '${file.value}': No such file or directory` : `stat: ${file.value}: stat: No such file or directory`);
        continue;
      }
      const node = raw.node;
      if (format !== null) {
        run.out(`${statFormat(run, f, format, node, file.value)}${format.endsWith('\n') ? '' : '\n'}`);
        continue;
      }
      const mode = modeOf(node);
      const owner = ownerOf(run, node);
      const group = groupOfNode(run, node);
      const mtime = mtimeOf(run, node);
      if (gnu(f)) {
        const kind = node.kind === 'dir' ? 'directory' : node.kind === 'link' ? 'symbolic link' : node.content === '' ? 'regular empty file' : 'regular file';
        const stamp = `${mtime.length === 16 ? `${mtime}:00` : mtime}.000000000 +0000`;
        run.out(
          `  File: ${node.kind === 'link' ? `${file.value} -> ${node.target}` : file.value}\n` +
            `  Size: ${String(sizeOf(node)).padEnd(10)}\tBlocks: ${String(blocksKb(node) * 2).padEnd(10)} IO Block: 4096   ${kind}\n` +
            `Device: 8,2\tInode: ${String(inodeOf(raw.canonicalPath)).padEnd(11)} Links: ${nlinkOf(node)}\n` +
            `Access: (${octal(mode, 4)}/${modeLetters(node.kind, mode)})  Uid: (${String(uidOf(f, owner)).padStart(5)}/${owner.padStart(8)})   Gid: (${String(gidOf(f, group)).padStart(5)}/${group.padStart(8)})\n` +
            `Access: ${stamp}\nModify: ${stamp}\nChange: ${stamp}\n Birth: ${stamp}\n`,
        );
      } else {
        const p = mtime.split(/[- :]/).map(Number);
        const stamp = `"${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][(p[1] ?? 1) - 1]} ${String(p[2]).padStart(2)} ${String(p[3]).padStart(2, '0')}:${String(p[4]).padStart(2, '0')}:00 ${p[0]}"`;
        run.out(`16777232 ${inodeOf(raw.canonicalPath)} ${modeLetters(node.kind, mode)} ${nlinkOf(node)} ${owner} ${group} 0 ${sizeOf(node)} ${stamp} ${stamp} ${stamp} ${stamp} 4096 ${blocksKb(node) * 2} 0 ${file.value}\n`);
      }
    }
  }, ['device numbers and inodes are fictional', 'access/change/birth times equal the modification time', 'GNU -c / --printf and BSD -f support the common %-codes only'], { pathArgs: dashFreeArgs });
}

export function permsPosix(f: Flavor): Record<string, CommandDef> {
  return {
    whoami: whoamiCommand(f),
    id: idCommand(f),
    groups: groupsCommand(f),
    sudo: sudoCommand(f),
    ls: lsExtended(f),
    stat: statCommand(f),
    chmod: chmodCommand(f),
    chown: chownCommand(f),
    umask: umaskCommand(f),
  };
}
