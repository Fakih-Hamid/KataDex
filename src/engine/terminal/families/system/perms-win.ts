/**
 * System family, Windows permissions and identity: whoami (/user /groups /priv /all), icacls (display,
 * /grant, /grant:r, /deny, /remove, /setowner, /reset, /t, /q), Get-Acl, takeown, runas. Elevation
 * (Run as administrator) is a world flag: Start-Process -Verb RunAs and runas switch the simulated
 * console to the elevated window. ACLs are icacls-level: explicit entries are stored on the node,
 * inherited ones are computed from the parent's (OI)/(CI) entries, so a grant on a folder shows up as
 * (I) on its children.
 */
import type { Run } from '../../exec.ts';
import { slashFreeArgs, type CommandDef } from '../../profiles/profile.ts';
import type { AclEntry, VfsNode, WordToken } from '../../types.ts';
import { isWithin, lookup, parentPath, pathEquals, updateNode, walkTree, withMeta } from '../../vfs.ts';
import { bindParams } from '../args.ts';
import { def, fail, isAdminAccount, isElevated } from './shared.ts';

// ───────────────────────────── Principals and ACLs ─────────────────────────────

const PRINCIPALS: Readonly<Record<string, string>> = {
  users: 'BUILTIN\\Users',
  'builtin\\users': 'BUILTIN\\Users',
  administrators: 'BUILTIN\\Administrators',
  'builtin\\administrators': 'BUILTIN\\Administrators',
  everyone: 'Everyone',
  '*s-1-1-0': 'Everyone',
  system: 'NT AUTHORITY\\SYSTEM',
  'nt authority\\system': 'NT AUTHORITY\\SYSTEM',
  'authenticated users': 'NT AUTHORITY\\Authenticated Users',
  'nt authority\\authenticated users': 'NT AUTHORITY\\Authenticated Users',
  user: 'LAB\\user',
  'lab\\user': 'LAB\\user',
  '.\\user': 'LAB\\user',
  administrator: 'LAB\\Administrator',
  'lab\\administrator': 'LAB\\Administrator',
};

export function principal(name: string): string | undefined {
  return PRINCIPALS[name.toLowerCase()];
}

const HOME_ACL: readonly AclEntry[] = [
  { principal: 'NT AUTHORITY\\SYSTEM', rights: 'F', inheritance: '(OI)(CI)' },
  { principal: 'BUILTIN\\Administrators', rights: 'F', inheritance: '(OI)(CI)' },
  { principal: 'LAB\\user', rights: 'F', inheritance: '(OI)(CI)' },
];

const SYSTEM_ACL: readonly AclEntry[] = [
  { principal: 'NT AUTHORITY\\SYSTEM', rights: 'F', inheritance: '(OI)(CI)' },
  { principal: 'BUILTIN\\Administrators', rights: 'F', inheritance: '(OI)(CI)' },
  { principal: 'BUILTIN\\Users', rights: 'RX', inheritance: '(OI)(CI)' },
  { principal: 'NT AUTHORITY\\Authenticated Users', rights: 'M', inheritance: '(OI)(CI)' },
];

/** Effective ACL of a node: explicit entries first, then those inherited from the parent. */
export function effectiveAcl(run: Pick<Run, 'vfs'>, absPath: string): AclEntry[] {
  const found = lookup(run.vfs, absPath);
  if (!found) return [];
  const node = found.node;
  const stored = node.meta?.acl;
  if (stored && stored.some((e) => e.inherited)) return [...stored];
  const path = found.canonicalPath;
  const home = run.vfs.home;
  if (pathEquals(run.vfs, path, home)) return [...(stored ?? HOME_ACL)];
  if (!isWithin(run.vfs, path, home)) return [...(stored ?? SYSTEM_ACL)];
  const parent = effectiveAcl(run, parentPath(path, 'windows'));
  const inherited = parent
    .filter((e) => (node.kind === 'dir' ? (e.inheritance ?? '').includes('CI') : (e.inheritance ?? '').includes('OI')))
    .map((e): AclEntry => ({ principal: e.principal, rights: e.rights, inheritance: node.kind === 'dir' ? e.inheritance ?? '' : '', inherited: true, ...(e.deny ? { deny: true } : {}) }));
  return [...(stored ?? []), ...inherited];
}

export function explicitAcl(node: VfsNode): AclEntry[] {
  return (node.meta?.acl ?? []).filter((e) => !e.inherited);
}

export function windowsOwner(run: Pick<Run, 'vfs'>, absPath: string): string {
  const found = lookup(run.vfs, absPath);
  const owner = found?.node.meta?.owner;
  if (owner !== undefined) return principal(owner) ?? owner;
  return found && isWithin(run.vfs, found.canonicalPath, run.vfs.home) ? 'LAB\\user' : 'NT SERVICE\\TrustedInstaller';
}

export function aceText(e: AclEntry): string {
  return `${e.principal}:${e.inherited ? '(I)' : ''}${e.deny ? '(DENY)' : ''}${e.inheritance ?? ''}(${e.rights})`;
}

const RIGHT_NAMES: Readonly<Record<AclEntry['rights'], string>> = {
  F: 'FullControl',
  M: 'Modify, Synchronize',
  RX: 'ReadAndExecute, Synchronize',
  R: 'Read, Synchronize',
  W: 'Write, Synchronize',
};

export function accessLine(e: AclEntry): string {
  return `${e.principal} ${e.deny ? 'Deny ' : 'Allow'}  ${RIGHT_NAMES[e.rights]}`;
}

const RANK: Readonly<Record<AclEntry['rights'], number>> = { R: 1, W: 1, RX: 2, M: 3, F: 4 };

function setAcl(run: Run, path: string, acl: readonly AclEntry[]): void {
  const r = updateNode(run.vfs, path, (n) => withMeta(n, { ...(n.meta ?? {}), acl }));
  if (r.ok) run.vfs = r.vfs;
}

function setOwner(run: Run, path: string, owner: string): void {
  const r = updateNode(run.vfs, path, (n) => withMeta(n, { ...(n.meta ?? {}), owner }));
  if (r.ok) run.vfs = r.vfs;
}

/** May the current console change this item's permissions (owner or elevated administrator)? */
function mayWriteDacl(run: Run, path: string): boolean {
  return isElevated(run) || windowsOwner(run, path) === 'LAB\\user';
}

interface AceSpec {
  readonly principal: string;
  readonly rights: AclEntry['rights'];
  readonly inheritance: string;
}

/** `Users:(OI)(CI)RX`, `Users:(OI)(CI)(RX)`, `Everyone:F`. */
function parseAce(text: string): AceSpec | { readonly error: string } {
  const m = /^(.+?):((?:\((?:OI|CI|IO|NP|I)\))*)\(?(F|M|RX|R|W|N|D|[A-Z,]+)\)?$/i.exec(text);
  if (!m) return { error: 'Invalid parameter' };
  const who = principal(m[1] ?? '');
  if (!who) return { error: `${m[1]}: No mapping between account names and security IDs was done.` };
  const rights = (m[3] ?? '').toUpperCase();
  if (!['F', 'M', 'RX', 'R', 'W'].includes(rights)) return { error: `Rights '${rights}' are not simulated (only F, M, RX, R, W).` };
  const flags = (m[2] ?? '').toUpperCase().replace(/\(I\)/g, '');
  return { principal: who, rights: rights as AclEntry['rights'], inheritance: flags };
}

// ───────────────────────────── icacls ─────────────────────────────

const ICACLS_USAGE =
  'ICACLS name /save aclfile [/T] [/C] [/L] [/Q]\n    stores the DACLs for the files and folders that match the name\n    into aclfile for later use with /restore. Note that SACLs,\n    owner, or integrity labels are not saved.\n\nICACLS name [/grant[:r] Sid:perm[...]]\n       [/deny Sid:perm [...]]\n       [/remove[:g|:d]] Sid[...]] [/T] [/C] [/L] [/Q]\n       [/setintegritylevel Level:policy[...]]\n';

function summary(run: Run, ok: number, failed: number): void {
  run.out(`Successfully processed ${ok} files; Failed processing ${failed} files\n`);
}

function icaclsCommand(): CommandDef {
  return def('icacls', 'external', (args, run) => {
    const operands: WordToken[] = [];
    const ops: { kind: string; values: string[] }[] = [];
    let recurse = false;
    let quiet = false;
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i]!;
      const v = a.value.toLowerCase();
      if (!a.quoted && v.startsWith('/')) {
        if (v === '/t') recurse = true;
        else if (v === '/q') quiet = true;
        else if (v === '/c' || v === '/l') continue;
        else if (['/grant', '/grant:r', '/deny', '/remove', '/remove:g', '/remove:d', '/setowner'].includes(v)) {
          const values: string[] = [];
          while (i + 1 < args.length && !(args[i + 1]!.value.startsWith('/') && !args[i + 1]!.quoted)) {
            values.push(args[i + 1]!.value);
            i += 1;
          }
          ops.push({ kind: v, values });
        } else if (v === '/reset') ops.push({ kind: v, values: [] });
        else if (['/save', '/restore', '/setintegritylevel', '/inheritance:e', '/inheritance:d', '/inheritance:r', '/verify', '/findsid', '/substitute'].includes(v)) {
          run.unsupported(`icacls ${a.value} is not simulated; display, /grant, /grant:r, /deny, /remove, /setowner, /reset, /t and /q are.`, a);
          return;
        } else {
          run.err(`Invalid parameter "${a.value}"\n`);
          run.error('invalid-option', `icacls: invalid parameter ${a.value}`);
          run.status = 87;
          return;
        }
        continue;
      }
      operands.push(a);
    }
    if (operands.length === 0) {
      run.out(ICACLS_USAGE);
      run.status = 87;
      return;
    }
    const target = operands[0]!;
    const abs = run.resolve(target);
    const found = abs === undefined ? undefined : lookup(run.vfs, abs);
    if (abs === undefined || !found) {
      run.err(`${target.value}: The system cannot find the file specified.\n`);
      run.error('no-such-path', `icacls: ${target.value}: not found`);
      summary(run, 0, 1);
      run.status = 2;
      return;
    }
    const sep = run.vfs.style === 'windows' ? '\\' : '/';
    const paths = recurse && found.node.kind === 'dir' ? walkTree(run.vfs, found.canonicalPath).map((t) => t.path) : [found.canonicalPath];
    const shown = (p: string) => (p === found.canonicalPath ? target.value : `${target.value.replace(/[\\/]$/, '')}${sep}${p.slice(found.canonicalPath.length + 1)}`);
    if (ops.length === 0) {
      const blocks = paths.map((p) => {
        const name = shown(p);
        const acl = effectiveAcl(run, p);
        const pad = ' '.repeat(name.length + 1);
        return acl.map((e, i) => (i === 0 ? `${name} ${aceText(e)}` : `${pad}${aceText(e)}`)).join('\n');
      });
      run.out(`${blocks.join('\n\n')}\n\n`);
      summary(run, paths.length, 0);
      return;
    }
    // Validate every ACE before changing anything (icacls refuses the whole command on a bad one).
    const parsed: { kind: string; aces: AceSpec[]; names: string[] }[] = [];
    for (const op of ops) {
      if (op.kind.startsWith('/grant') || op.kind === '/deny') {
        if (op.values.length === 0) {
          run.err(`Invalid parameter "${op.kind}"\n`);
          run.error('usage', `icacls: ${op.kind} needs Sid:perm`);
          run.status = 87;
          return;
        }
        const aces: AceSpec[] = [];
        for (const text of op.values) {
          const ace = parseAce(text);
          if ('error' in ace) {
            if (ace.error.startsWith('Rights')) {
              run.unsupported(ace.error);
              return;
            }
            run.err(ace.error === 'Invalid parameter' ? `Invalid parameter "${text}"\n` : `${ace.error}\n`);
            run.error('usage', `icacls: ${ace.error}`);
            if (ace.error !== 'Invalid parameter') summary(run, 0, 1);
            run.status = ace.error === 'Invalid parameter' ? 87 : 1332;
            return;
          }
          aces.push(ace);
        }
        parsed.push({ kind: op.kind, aces, names: [] });
      } else if (op.kind.startsWith('/remove') || op.kind === '/setowner') {
        const names: string[] = [];
        for (const v of op.values) {
          const p = principal(v);
          if (!p) {
            run.err(`${v}: No mapping between account names and security IDs was done.\n`);
            run.error('usage', `icacls: unknown account ${v}`);
            summary(run, 0, 1);
            run.status = 1332;
            return;
          }
          names.push(p);
        }
        parsed.push({ kind: op.kind, aces: [], names });
      } else parsed.push({ kind: op.kind, aces: [], names: [] });
    }
    let ok = 0;
    let failed = 0;
    for (const p of paths) {
      const node = lookup(run.vfs, p)?.node;
      if (!node) continue;
      const owner = parsed.some((o) => o.kind === '/setowner');
      const allowed = owner ? isElevated(run) || (parsed.every((o) => o.kind !== '/setowner' || o.names.every((n) => n === 'LAB\\user')) && windowsOwner(run, p) === 'LAB\\user') : mayWriteDacl(run, p);
      if (!allowed) {
        run.err(`${shown(p)}: Access is denied.\n`);
        run.error('permission-denied', `icacls: ${shown(p)}: access is denied`);
        failed += 1;
        continue;
      }
      let acl = explicitAcl(node);
      for (const op of parsed) {
        if (op.kind === '/grant' || op.kind === '/grant:r' || op.kind === '/deny') {
          for (const ace of op.aces) {
            const deny = op.kind === '/deny';
            const same = (e: AclEntry) => e.principal === ace.principal && (e.deny ?? false) === deny;
            if (op.kind === '/grant:r') acl = acl.filter((e) => !(e.principal === ace.principal && !e.deny));
            const existing = acl.find((e) => same(e) && (e.inheritance ?? '') === ace.inheritance);
            if (existing && op.kind === '/grant') {
              const rights = RANK[ace.rights] > RANK[existing.rights] ? ace.rights : existing.rights;
              acl = acl.map((e) => (e === existing ? { ...e, rights } : e));
            } else {
              acl = [...acl, { principal: ace.principal, rights: ace.rights, inheritance: ace.inheritance, ...(deny ? { deny: true } : {}) }];
            }
          }
        } else if (op.kind.startsWith('/remove')) {
          acl = acl.filter((e) => !op.names.includes(e.principal) || (op.kind === '/remove:g' && e.deny) || (op.kind === '/remove:d' && !e.deny));
        } else if (op.kind === '/reset') acl = [];
        else if (op.kind === '/setowner') {
          const newOwner = op.names[0] ?? 'LAB\\user';
          setOwner(run, p, newOwner);
          run.emit({ type: 'meta-changed', path: p, field: 'owner', value: newOwner });
        }
      }
      // Deny entries come first, as Windows orders an ACL canonically.
      acl = [...acl.filter((e) => e.deny), ...acl.filter((e) => !e.deny)];
      if (parsed.some((o) => o.kind !== '/setowner')) {
        setAcl(run, p, acl);
        run.emit({ type: 'meta-changed', path: p, field: 'acl', value: acl.map(aceText).join(' ') });
      }
      if (!quiet) run.out(`processed file: ${shown(p)}\n`);
      ok += 1;
    }
    summary(run, ok, failed);
    run.status = failed > 0 ? 5 : 0;
  }, ['/save, /restore, /inheritance:e|d|r, /setintegritylevel, /verify, /findsid', 'rights other than F, M, RX, R, W (N, D, specific rights lists)', 'wildcards in the name'], { pathArgs: (a) => slashFreeArgs(a).slice(0, 1) });
}

// ───────────────────────────── Get-Acl ─────────────────────────────

const USER_SID = 'S-1-5-21-1000000000-2000000000-3000000000-1001';
const SID_ALIASES: Readonly<Record<string, string>> = {
  'NT AUTHORITY\\SYSTEM': 'SY',
  'BUILTIN\\Administrators': 'BA',
  'BUILTIN\\Users': 'BU',
  'NT AUTHORITY\\Authenticated Users': 'AU',
  Everyone: 'WD',
  'LAB\\user': USER_SID,
  'LAB\\Administrator': USER_SID.replace(/1001$/, '500'),
  'NT SERVICE\\TrustedInstaller': 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464',
};
const SDDL_RIGHTS: Readonly<Record<string, string>> = { F: 'FA', M: '0x1301bf', RX: '0x1200a9', R: '0x120089', W: '0x100116' };

function sidOf(principalName: string): string {
  return SID_ALIASES[principalName] ?? principalName;
}

/** One ACE in SDDL form, e.g. `(A;OICI;FA;;;SY)`; inherited entries carry ID. */
function sddlAce(e: AclEntry): string {
  const inh = e.inheritance ?? '';
  const flags = `${inh.includes('OI') ? 'OI' : ''}${inh.includes('CI') ? 'CI' : ''}${inh.includes('IO') ? 'IO' : ''}${e.inherited ? 'ID' : ''}`;
  return `(${e.deny ? 'D' : 'A'};${flags};${SDDL_RIGHTS[e.rights] ?? e.rights};;;${sidOf(e.principal)})`;
}

function getAclCommand(): CommandDef {
  return def('Get-Acl', 'cmdlet', (args, run) => {
    const bound = bindParams('Get-Acl', args, { named: ['Path', 'LiteralPath'], positional: ['Path'], switches: ['Audit'] }, run);
    if (!bound.ok) return;
    const token = bound.bound.values['Path'] ?? bound.bound.values['LiteralPath'];
    const abs = token ? run.resolve(token) : run.cwd;
    const found = abs === undefined ? undefined : lookup(run.vfs, abs);
    if (abs === undefined || !found) {
      fail(run, 'no-such-path', `Get-Acl: Cannot find path '${abs ?? token?.value ?? ''}' because it does not exist.`);
      return;
    }
    const path = found.canonicalPath;
    const acl = effectiveAcl(run, path);
    const owner = windowsOwner(run, path);
    const access = acl.map(accessLine).join('\n');
    const name = path.split('\\').pop() || path;
    const obj = {
      typeName: found.node.kind === 'dir' ? 'System.Security.AccessControl.DirectorySecurity' : 'System.Security.AccessControl.FileSecurity',
      props: { Path: `Microsoft.PowerShell.Core\\FileSystem::${path}`, Owner: owner, Group: 'LAB\\None', Access: access, Audit: '', Sddl: `O:${sidOf(owner)}G:${USER_SID.replace(/1001$/, '513')}D:${acl.map(sddlAce).join('')}` },
    };
    run.outObjects([obj], () => {
      const first = acl[0] ? accessLine(acl[0]) + (acl.length > 1 ? '…' : '') : '';
      const header = `\n    Directory: ${parentPath(path, 'windows')}\n\n`;
      const w1 = Math.max(4, name.length);
      const w2 = Math.max(5, owner.length);
      return `${header}${'Path'.padEnd(w1)} ${'Owner'.padEnd(w2)} Access\n${'----'.padEnd(w1)} ${'-----'.padEnd(w2)} ------\n${name.padEnd(w1)} ${owner.padEnd(w2)} ${first}\n\n`;
    });
  }, ['-Filter, -Include, -Exclude, wildcards', 'the Access column of the default table shows the first entry; pipe to Format-List for all of them (text family)', 'Sddl uses fictional SIDs for the lab accounts'], { pathArgs: (a) => a.filter((t) => t.quoted || !t.value.startsWith('-')) });
}

// ───────────────────────────── takeown ─────────────────────────────

function takeownCommand(): CommandDef {
  return def('takeown', 'external', (args, run) => {
    let file: string | null = null;
    let recurse = false;
    for (let i = 0; i < args.length; i += 1) {
      const v = args[i]!.value.toLowerCase();
      if (v === '/f') {
        file = args[i + 1]?.value ?? null;
        i += 1;
      } else if (v === '/r') recurse = true;
      else if (v === '/d') i += 1;
      else if (v === '/a' || v === '/skipsl') continue;
      else {
        fail(run, 'invalid-option', `ERROR: Invalid argument/option - '${args[i]!.value}'.\nType "TAKEOWN /?" for usage.`);
        return;
      }
    }
    if (file === null) {
      fail(run, 'usage', 'ERROR: Invalid syntax. Value expected for \'/f\'.\nType "TAKEOWN /?" for usage.');
      return;
    }
    const abs = run.resolve(file);
    const found = abs === undefined ? undefined : lookup(run.vfs, abs);
    if (!found) {
      fail(run, 'no-such-path', 'ERROR: The system cannot find the file specified.');
      return;
    }
    const paths = recurse && found.node.kind === 'dir' ? walkTree(run.vfs, found.canonicalPath).map((t) => t.path) : [found.canonicalPath];
    const out: string[] = [];
    for (const p of paths) {
      if (!isElevated(run) && windowsOwner(run, p) !== 'LAB\\user') {
        fail(run, 'permission-denied', `ERROR: The current logged on user does not have ownership privileges on\n       the file (or folder) "${p}".`);
        return;
      }
      setOwner(run, p, 'LAB\\user');
      run.emit({ type: 'meta-changed', path: p, field: 'owner', value: 'LAB\\user' });
      out.push(`SUCCESS: The file (or folder): "${p}" now owned by user "LAB\\user".`);
    }
    run.out(`\n${out.join('\n\n')}\n`);
  }, ['/s /u /p remote systems', '/d prompt answers'], { pathArgs: (a) => a.filter((_t, i) => i > 0 && a[i - 1]?.value.toLowerCase() === '/f') });
}

// ───────────────────────────── whoami ─────────────────────────────

const SID = 'S-1-5-21-1000000000-2000000000-3000000000-1001';

function groupRows(run: Run): string[][] {
  const admin = isAdminAccount(run);
  const elevated = isElevated(run);
  const std = 'Mandatory group, Enabled by default, Enabled group';
  const rows: string[][] = [['Everyone', 'Well-known group', 'S-1-1-0', std]];
  if (admin) rows.push(['BUILTIN\\Administrators', 'Alias', 'S-1-5-32-544', elevated ? `${std}, Group owner` : 'Group used for deny only']);
  rows.push(['BUILTIN\\Users', 'Alias', 'S-1-5-32-545', std]);
  if (run.world.identity.groups.includes('Remote Desktop Users')) rows.push(['BUILTIN\\Remote Desktop Users', 'Alias', 'S-1-5-32-555', std]);
  rows.push(['NT AUTHORITY\\INTERACTIVE', 'Well-known group', 'S-1-5-4', std], ['NT AUTHORITY\\Authenticated Users', 'Well-known group', 'S-1-5-11', std]);
  rows.push(elevated ? ['Mandatory Label\\High Mandatory Level', 'Label', 'S-1-16-12288', ''] : ['Mandatory Label\\Medium Mandatory Level', 'Label', 'S-1-16-8192', '']);
  return rows;
}

function table(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
  const line = (r: readonly string[]) => r.map((c, i) => c.padEnd(widths[i] ?? 0)).join(' ').trimEnd();
  return `${line(headers)}\n${widths.map((w) => '='.repeat(w)).join(' ')}\n${rows.map(line).join('\n')}\n`;
}

function privRows(run: Run): string[][] {
  const rows = [
    ['SeShutdownPrivilege', 'Shut down the system', 'Disabled'],
    ['SeChangeNotifyPrivilege', 'Bypass traverse checking', 'Enabled'],
    ['SeUndockPrivilege', 'Remove computer from docking station', 'Disabled'],
    ['SeIncreaseWorkingSetPrivilege', 'Increase a process working set', 'Disabled'],
    ['SeTimeZonePrivilege', 'Change the time zone', 'Disabled'],
  ];
  if (isElevated(run)) {
    rows.splice(0, 0, ['SeTakeOwnershipPrivilege', 'Take ownership of files or other objects', 'Disabled'], ['SeBackupPrivilege', 'Back up files and directories', 'Disabled'], ['SeRestorePrivilege', 'Restore files and directories', 'Disabled'], ['SeDebugPrivilege', 'Debug programs', 'Disabled']);
  }
  return rows;
}

function whoamiWin(): CommandDef {
  return def('whoami', 'external', (args, run) => {
    const sw = args.map((a) => a.value.toLowerCase());
    const bad = sw.find((s) => !['/user', '/groups', '/priv', '/all', '/fo', 'table', 'list', 'csv', '/nh', '/upn', '/fqdn', '/logonid'].includes(s));
    if (bad !== undefined) {
      fail(run, 'invalid-option', `ERROR: Invalid argument/option - '${args[sw.indexOf(bad)]?.value}'.\nType "WHOAMI /?" for usage.`);
      return;
    }
    if (sw.includes('/upn') || sw.includes('/fqdn')) {
      fail(run, 'usage', 'ERROR: Unable to get User Principal Name (UPN) as the current logged-on user\n       is not a domain user.');
      return;
    }
    if (sw.includes('/fo')) {
      run.unsupported('whoami /fo (list, csv) is not simulated; the default table format is.');
      return;
    }
    const name = `${run.world.identity.host.toLowerCase()}\\${run.world.identity.user}`;
    if (sw.length === 0) {
      run.out(`${name}\n`);
      return;
    }
    const parts: string[] = [];
    if (sw.includes('/user') || sw.includes('/all')) parts.push(`\nUSER INFORMATION\n----------------\n\n${table(['User Name', 'SID'], [[name, SID]])}`);
    if (sw.includes('/groups') || sw.includes('/all')) parts.push(`\nGROUP INFORMATION\n-----------------\n\n${table(['Group Name', 'Type', 'SID', 'Attributes'], groupRows(run))}`);
    if (sw.includes('/priv') || sw.includes('/all')) parts.push(`\nPRIVILEGES INFORMATION\n----------------------\n\n${table(['Privilege Name', 'Description', 'State'], privRows(run))}`);
    run.out(parts.join(''));
  }, ['/fo list|csv, /logonid, /claims', 'SIDs are fictional'], {});
}

// ───────────────────────────── runas / elevation ─────────────────────────────

export const ELEVATED_NOTE = 'A real system opens a new elevated window; the simulator continues in this one as if you had switched to it.';

/** Switch the simulated console to an elevated one (after UAC or runas). */
export function elevate(run: Run): void {
  run.updateWorld((w) => ({ ...w, identity: { ...w.identity, elevated: true } }));
  run.emit({ type: 'privilege', action: 'elevated', user: 'Administrator' });
  run.note(ELEVATED_NOTE);
}

function runasCommand(): CommandDef {
  return def('runas', 'external', (args, run) => {
    const userArg = args.find((a) => /^\/user:/i.test(a.value));
    const program = args.filter((a) => !a.value.startsWith('/') || a.quoted).pop();
    if (!userArg || !program) {
      run.out('RUNAS USAGE:\n\nRUNAS [ [/noprofile | /profile] [/env] [/savecred | /netonly] ]\n        /user:<UserName> program\n\n   /user       <UserName> should be in form USER@DOMAIN or DOMAIN\\USER\n   program         command line for EXE.  See below for examples\n');
      run.status = 1;
      return;
    }
    const account = userArg.value.slice(6);
    run.ask(`Enter the password for ${account}: `, { secret: true });
    run.note('Any password is accepted here: the simulator never checks or stores it.');
    const full = account.includes('\\') ? account : `${run.world.identity.host}\\${account}`;
    run.out(`Attempting to start ${program.value} as user "${full}" ...\n`);
    if (/^(lab\\)?administrator$/i.test(account)) elevate(run);
    else run.note(`${program.value} would open in a new window as ${full}; this console is unchanged.`);
  }, ['/savecred, /netonly, /smartcard', 'the password is never checked'], {});
}

export function permsWinCmd(): Record<string, CommandDef> {
  return { whoami: whoamiWin(), icacls: icaclsCommand(), takeown: takeownCommand(), runas: runasCommand() };
}

export function permsWinPwsh(): Record<string, CommandDef> {
  return { whoami: whoamiWin(), icacls: icaclsCommand(), takeown: takeownCommand(), runas: runasCommand(), 'get-acl': getAclCommand() };
}
