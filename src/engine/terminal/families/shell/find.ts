/**
 * find.* and names.* listings — searching the tree and naming files.
 *
 * bash/zsh: `find` (-H -L, -name -iname -path -type f|d|l -size ±n[ckMG] -mtime ±n -mmin ±n -newer F
 * -maxdepth -mindepth -empty -print, `!`/-not, -o, GNU-only -xtype; -exec/-delete are honest notices),
 * `realpath` (GNU -e -m -s -q, BSD -q), `readlink` (-f, -n).
 * PowerShell: `Get-ChildItem` (-Path with wildcards, -LiteralPath, -Filter, -Include, -Exclude, -Recurse,
 * -Depth, -Force, -Hidden, -File, -Directory, -Attributes, -Name, the Env: drive), `Get-Item`,
 * `Resolve-Path` (-Relative), and a minimal `Where-Object Prop -op Value` when the text family has none.
 * cmd.exe: `dir` (/A[[:]attrs] /B /S /?, wildcards), `forfiles` (/P /M /S /D /C "cmd /c echo @path").
 */
import type { Run } from '../../exec.ts';
import { cmdDateTime, groupThousands } from '../../profiles/format.ts';
import { dashFreeArgs, NO_PATHS, slashFreeArgs, type CommandDef } from '../../profiles/profile.ts';
import { ITEM_HEADER, itemRow, sortedChildren } from '../../profiles/pwsh-common.ts';
import type { PsObject } from '../../pwsh-objects.ts';
import type { VfsNode, WordToken } from '../../types.ts';
import { baseName, isRoot, joinPath, lookup, lookupNoFollow, parentPath, sortCLocale, sortNtfs } from '../../vfs.ts';
import { bindParams, notFound } from '../args.ts';
import { cmdSlashHelp } from './help.ts';
import { runningAsRoot } from './history.ts';
import { ageMinutes, attributesOf, cmdWildcard, fnmatchRegex, isHidden, minutesOf, mtimeOf, parseDateText, parsePwshNumber, posixFlavor, pwshWildcard, sizeOf, walk, type WalkEntry } from './shared.ts';

/** dir's free space: a fixed fictional 100 GiB (the cmd.exe golden transcript pins the same figure). */
const FREE_BYTES = 107_374_182_400;

function def(name: string, kind: CommandDef['meta']['kind'], run: CommandDef['run'], omitted: readonly string[], pathArgs: CommandDef['pathArgs'] = NO_PATHS, aliases?: readonly string[]): CommandDef {
  return { meta: { name, kind, verification: 'partial-simulation', omitted, ...(aliases ? { aliases } : {}) }, pathArgs, run };
}

// ───────────────────────────── find (POSIX) ─────────────────────────────

type Primary = (e: WalkEntry) => boolean;
interface Term {
  readonly negate: boolean;
  readonly test: Primary;
}

const FIND_USAGE_BSD = 'usage: find [-H | -L | -P] [-EXdsx] [-f path] path ... [expression]\n       find [-H | -L | -P] [-EXdsx] -f path [path ...] [expression]';

/** Readable by the current user (or root)? Owner/other read bits of a folder. */
function readable(run: Run, node: VfsNode): boolean {
  if (node.kind !== 'dir' || runningAsRoot(run)) return true;
  const mode = node.meta?.mode;
  if (mode === undefined) return true;
  const owner = node.meta?.owner ?? run.world.identity.user;
  return owner === run.world.identity.user ? (mode & 0o400) !== 0 : (mode & 0o004) !== 0;
}

function findCommand(): CommandDef {
  return def('find', 'external', (args, run) => {
    const flavor = posixFlavor(run);
    const gnu = flavor.userland === 'gnu';
    const q = (s: string) => (gnu ? `'${s}'` : s);
    let follow = false;
    let i = 0;
    for (; i < args.length; i += 1) {
      const a = args[i]!;
      if (a.quoted || !/^-[HLP]+$/.test(a.value)) break;
      follow = a.value.endsWith('L');
    }
    const starts: WordToken[] = [];
    for (; i < args.length; i += 1) {
      const a = args[i]!;
      if (!a.quoted && (a.value.startsWith('-') || a.value === '!' || a.value === '(' || a.value === ')')) break;
      starts.push(a);
    }
    if (starts.length === 0 && !gnu) {
      run.err(`${FIND_USAGE_BSD}\n`);
      run.error('usage', 'find: missing path');
      run.status = 1;
      return;
    }
    // Parse the expression into OR-groups of AND-terms.
    const groups: Term[][] = [[]];
    let maxDepth = Infinity;
    let minDepth = 0;
    let negateNext = false;
    let print0 = false;
    const fail = (msg: string, code: 'invalid-option' | 'usage' = 'invalid-option') => {
      run.err(msg);
      run.error(code, msg.trimEnd());
      run.status = 1;
    };
    const missing = (p: string) => fail(gnu ? `find: missing argument to \`${p}'\n` : `find: ${p}: requires additional arguments\n`, 'usage');
    for (; i < args.length; i += 1) {
      const a = args[i]!;
      const p = a.value;
      const value = args[i + 1]?.value;
      const add = (test: Primary) => {
        groups[groups.length - 1]!.push({ negate: negateNext, test });
        negateNext = false;
      };
      if (p === '!' || p === '-not') {
        negateNext = !negateNext;
        continue;
      }
      if (p === '-o' || p === '-or') {
        groups.push([]);
        continue;
      }
      if (p === '-a' || p === '-and' || p === '-print') continue;
      if (p === '-print0') {
        // Names end with a NUL byte instead of a newline (for xargs -0: spaces and new lines stay safe).
        print0 = true;
        continue;
      }
      if (p === '(' || p === ')') {
        run.unsupported('Parentheses \\( … \\) in find expressions are not simulated; use -o between simple tests.', a);
        return;
      }
      if (p === '-exec' || p === '-execdir' || p === '-ok' || p === '-delete' || p === '-fprint' || p === '-printf' || p === '-ls') {
        run.unsupported(`find ${p} is not simulated; find prints the matching paths, then use another command on them.`, a);
        return;
      }
      if (p === '-maxdepth' || p === '-mindepth') {
        if (value === undefined) return missing(p);
        const n = Number(value);
        if (!/^\d+$/.test(value)) return fail(gnu ? `find: Expected a positive decimal integer argument to ${p}, but got ${q(value)}\n` : `find: ${p}: ${value}: illegal numeric value\n`);
        if (p === '-maxdepth') maxDepth = n;
        else minDepth = n;
        i += 1;
        continue;
      }
      if (p === '-name' || p === '-iname' || p === '-path' || p === '-ipath' || p === '-wholename') {
        if (value === undefined) return missing(p);
        const re = fnmatchRegex(value, p.startsWith('-i'));
        const onPath = p.includes('path') || p === '-wholename';
        add((e) => re.test(onPath ? e.shown : baseName(e.abs, 'posix') || e.shown));
        i += 1;
        continue;
      }
      if (p === '-type' || p === '-xtype') {
        if (p === '-xtype' && !gnu) return fail(`find: -xtype: unknown primary or operator\n`);
        if (value === undefined) return missing(p);
        if (!/^[fdl]$/.test(value)) {
          if (/^[bcps]$/.test(value)) add(() => false);
          else return fail(gnu ? `find: Unknown argument to ${p}: ${value}\n` : `find: -type: ${value}: unknown type\n`);
          i += 1;
          continue;
        }
        const want = value === 'f' ? 'file' : value === 'd' ? 'dir' : 'link';
        if (p === '-xtype') add((e) => (e.node.kind === 'link' ? (e.target ? e.target.kind : 'link') === want : e.node.kind === want));
        else add((e) => e.node.kind === want);
        i += 1;
        continue;
      }
      if (p === '-size') {
        if (value === undefined) return missing(p);
        const m = /^([+-]?)(\d+)([cwbkMGTP]?)$/.exec(value);
        if (!m || (m[3] === 'w' && !gnu) || (m[3] === 'b' && !gnu)) return fail(gnu ? `find: invalid -size type \`${value.replace(/^[+-]?\d+/, '')}'\n` : `find: -size: ${value}: illegal trailing character\n`);
        const sign = m[1] ?? '';
        const n = Number(m[2]);
        const unitLetter = m[3] ?? '';
        const unit = unitLetter === 'c' ? 1 : unitLetter === 'w' ? 2 : unitLetter === 'k' ? 1024 : unitLetter === 'M' ? 1024 ** 2 : unitLetter === 'G' ? 1024 ** 3 : unitLetter === 'T' ? 1024 ** 4 : unitLetter === 'P' ? 1024 ** 5 : 512;
        add((e) => {
          const bytes = sizeOf(e.node);
          // GNU rounds the size up to whole units; BSD compares bytes with n×unit for k/M/G (blocks of 512 round up).
          const roundUp = gnu || unitLetter === '' || unitLetter === 'b';
          if (roundUp) {
            const units = Math.ceil(bytes / unit);
            return sign === '+' ? units > n : sign === '-' ? units < n : units === n;
          }
          const limit = n * unit;
          return sign === '+' ? bytes > limit : sign === '-' ? bytes < limit : bytes === limit;
        });
        i += 1;
        continue;
      }
      if (p === '-mtime' || p === '-mmin') {
        if (value === undefined) return missing(p);
        const m = /^([+-]?)(\d+)$/.exec(value);
        if (!m) return fail(gnu ? `find: invalid argument \`${value}' to \`${p}'\n` : `find: ${p}: ${value}: illegal time value\n`);
        const sign = m[1] ?? '';
        const n = Number(m[2]);
        const per = p === '-mtime' ? 1440 : 1;
        add((e) => {
          const age = ageMinutes(run, e.node) / per;
          // GNU truncates to whole periods; BSD rounds up to the next full period.
          const periods = gnu || p === '-mmin' ? Math.floor(age) : Math.ceil(age);
          return sign === '+' ? periods > n : sign === '-' ? periods < n : periods === n;
        });
        i += 1;
        continue;
      }
      if (p === '-newer') {
        if (value === undefined) return missing(p);
        const ref = run.find(value)?.found;
        if (!ref) return fail(gnu ? `find: '${value}': No such file or directory\n` : `find: ${value}: No such file or directory\n`, 'usage');
        const refTime = minutesOf(mtimeOf(run.vfs, ref.node));
        add((e) => minutesOf(mtimeOf(run.vfs, e.node)) > refTime);
        i += 1;
        continue;
      }
      if (p === '-empty') {
        add((e) => (e.node.kind === 'file' ? e.node.content === '' : e.node.kind === 'dir' ? e.node.children.length === 0 : false));
        continue;
      }
      return fail(gnu ? `find: unknown predicate \`${p}'\n` : `find: ${p}: unknown primary or operator\n`);
    }
    if (groups.some((g) => g.length === 0) && groups.length > 1) return fail(gnu ? "find: invalid expression; you have used a binary operator '-o' with nothing before it.\n" : 'find: -o: no expression before -o\n');
    const matches = (e: WalkEntry) => groups.some((g) => g.every((t) => t.test(e) !== t.negate));
    const sep = print0 ? '\0' : '\n';
    const lines: string[] = [];
    let status = 0;
    for (const start of starts.length > 0 ? starts : [{ value: '.' } as WordToken]) {
      const abs = run.resolve(start);
      if (abs === undefined || !lookupNoFollow(run.vfs, abs)) {
        if (lines.length > 0) run.out(lines.splice(0).join(sep) + sep);
        run.err(gnu ? `find: '${start.value}': No such file or directory\n` : `find: ${start.value}: No such file or directory\n`);
        run.error('no-such-path', `find: ${start.value}: no such file or directory`);
        status = 1;
        continue;
      }
      // A link given as a starting point is not followed unless -H or -L.
      const entries = walk(run.vfs, abs, start.value, { follow, sep: '/', sort: sortCLocale });
      const denied = new Set<string>();
      for (const e of entries) {
        if ([...denied].some((d) => e.abs.startsWith(`${d}/`))) continue;
        if (e.depth >= minDepth && e.depth <= maxDepth && matches(e)) lines.push(e.shown);
        const dir = e.node.kind === 'dir' ? e.node : undefined;
        if (dir && !readable(run, dir)) {
          denied.add(e.abs);
          if (lines.length > 0) run.out(lines.splice(0).join(sep) + sep);
          run.err(gnu ? `find: '${e.shown}': Permission denied\n` : `find: ${e.shown}: Permission denied\n`);
          run.error('permission-denied', `find: ${e.shown}: permission denied`);
          status = 1;
        }
        if (e.depth >= maxDepth && dir) denied.add(e.abs); // do not descend further (no message)
      }
    }
    if (lines.length > 0) run.out(lines.join(sep) + sep);
    run.status = status;
  }, ['-exec, -delete, -printf and other actions (find only prints)', 'parentheses in expressions', 'directory order: entries are visited in sorted order, real find uses the on-disk order'], dashFreeArgs);
}

// ───────────────────────────── realpath / readlink ─────────────────────────────

function realpathCommand(): CommandDef {
  return def('realpath', 'external', (args, run) => {
    const gnu = posixFlavor(run).userland === 'gnu';
    const flags = new Set<string>();
    const operands: WordToken[] = [];
    for (const a of args) {
      if (!a.quoted && a.value.startsWith('-') && a.value.length > 1) {
        if (a.value.startsWith('--')) {
          if (!gnu || !['--canonicalize-existing', '--canonicalize-missing', '--no-symlinks', '--strip', '--quiet'].includes(a.value)) {
            if (gnu && a.value.startsWith('--relative')) {
              run.unsupported('realpath --relative-to / --relative-base are not simulated.');
              return;
            }
            run.err(gnu ? `realpath: unrecognized option '${a.value}'\nTry 'realpath --help' for more information.\n` : `realpath: unrecognized option \`${a.value}'\nusage: realpath [-q] [path ...]\n`);
            run.error('invalid-option', `realpath: ${a.value}`);
            run.status = 1;
            return;
          }
          flags.add(a.value === '--canonicalize-existing' ? 'e' : a.value === '--canonicalize-missing' ? 'm' : a.value === '--quiet' ? 'q' : 's');
          continue;
        }
        for (const ch of a.value.slice(1)) {
          if ((gnu && 'emsqzL P'.includes(ch)) || ch === 'q') flags.add(ch);
          else {
            run.err(gnu ? `realpath: invalid option -- '${ch}'\nTry 'realpath --help' for more information.\n` : `realpath: illegal option -- ${ch}\nusage: realpath [-q] [path ...]\n`);
            run.error('invalid-option', `realpath: -${ch}`);
            run.status = 1;
            return;
          }
        }
        continue;
      }
      operands.push(a);
    }
    if (operands.length === 0) {
      if (gnu) {
        run.err("realpath: missing operand\nTry 'realpath --help' for more information.\n");
        run.status = 1;
        return;
      }
      operands.push({ kind: 'word', value: '.', raw: '.', span: { start: 0, end: 0 }, quoted: false, tilde: false });
    }
    let status = 0;
    for (const op of operands) {
      const abs = run.resolve(op);
      if (abs === undefined) continue;
      const found = lookup(run.vfs, abs);
      if (flags.has('s')) {
        run.out(`${abs}\n`);
        continue;
      }
      if (found) {
        run.out(`${found.physicalPath}\n`);
        continue;
      }
      // GNU (default -E): the last component may be missing; BSD and -e need it to exist.
      const parent = lookup(run.vfs, parentPath(abs, 'posix'));
      if ((gnu && !flags.has('e') && parent?.node.kind === 'dir') || flags.has('m')) {
        run.out(`${joinPath(parent?.physicalPath ?? parentPath(abs, 'posix'), baseName(abs, 'posix'), 'posix')}\n`);
        continue;
      }
      if (!flags.has('q')) run.err(`realpath: ${op.value}: No such file or directory\n`);
      run.error('no-such-path', `realpath: ${op.value}: no such file or directory`);
      status = 1;
    }
    run.status = status;
  }, ['--relative-to and --relative-base', '-z (NUL separators)'], dashFreeArgs);
}

function readlinkCommand(): CommandDef {
  return def('readlink', 'external', (args, run) => {
    const gnu = posixFlavor(run).userland === 'gnu';
    const flags = new Set<string>();
    const operands: WordToken[] = [];
    for (const a of args) {
      if (!a.quoted && a.value.startsWith('-') && a.value.length > 1) {
        const letters = a.value === '--canonicalize' ? 'f' : a.value === '--no-newline' ? 'n' : a.value.startsWith('--') ? '?' : a.value.slice(1);
        for (const ch of letters) {
          if ('fenmqsv'.includes(ch)) flags.add(ch);
          else {
            run.err(gnu ? `readlink: invalid option -- '${ch}'\nTry 'readlink --help' for more information.\n` : `readlink: illegal option -- ${ch}\nusage: readlink [-fn] [file ...]\n`);
            run.error('invalid-option', `readlink: -${ch}`);
            run.status = 1;
            return;
          }
        }
        continue;
      }
      operands.push(a);
    }
    if (operands.length === 0) {
      if (gnu) {
        run.err("readlink: missing operand\nTry 'readlink --help' for more information.\n");
        run.status = 1;
      }
      return;
    }
    let status = 0;
    const nl = flags.has('n') ? '' : '\n';
    for (const op of operands) {
      const abs = run.resolve(op);
      if (abs === undefined) continue;
      if (flags.has('f') || flags.has('e') || flags.has('m')) {
        const found = lookup(run.vfs, abs);
        if (found) run.out(`${found.physicalPath}${nl}`);
        else status = 1;
        continue;
      }
      const raw = lookupNoFollow(run.vfs, abs);
      if (raw?.node.kind !== 'link') {
        if (flags.has('v')) run.err(`readlink: ${op.value}: ${raw ? 'Invalid argument' : 'No such file or directory'}\n`);
        status = 1;
        continue;
      }
      run.out(`${raw.node.target}${nl}`);
    }
    run.status = status;
  }, ['-z (NUL separators)'], dashFreeArgs);
}

// ───────────────────────────── PowerShell items ─────────────────────────────

/** ISO date-time: sorts and compares as text (`Where-Object LastWriteTime -lt '2025-05-16'`). */
function isoStamp(stamp: string): string {
  return `${stamp}:00`;
}

/** Get-ChildItem items: the four columns of the default view (so a pipe ends in the same table). */
export function listedObject(run: Run, node: VfsNode, dir?: string): PsObject {
  const dot = node.name.lastIndexOf('.');
  const isDir = node.kind === 'dir';
  const full = dir === undefined ? undefined : joinPath(dir, node.name, 'windows');
  return {
    typeName: isDir ? 'System.IO.DirectoryInfo' : 'System.IO.FileInfo',
    props: { Mode: itemRow(node, run).slice(0, 5), LastWriteTime: isoStamp(mtimeOf(run.vfs, node)), Length: node.kind === 'file' ? sizeOf(node) : null, Name: node.name },
    ...(full === undefined
      ? {}
      : {
          extra: { FullName: full, ...(isDir ? {} : { DirectoryName: dir ?? '' }), BaseName: !isDir && dot > 0 ? node.name.slice(0, dot) : node.name, Extension: !isDir && dot > 0 ? node.name.slice(dot) : '' },
        }),
  };
}

export function itemObject(run: Run, node: VfsNode, fullPath: string): PsObject {
  const stamp = mtimeOf(run.vfs, node);
  const mode = itemRow(node, run).slice(0, 5);
  const dot = node.name.lastIndexOf('.');
  const isDirLike = node.kind === 'dir';
  return {
    typeName: isDirLike ? 'System.IO.DirectoryInfo' : 'System.IO.FileInfo',
    props: {
      Mode: mode,
      LastWriteTime: isoStamp(stamp),
      Length: node.kind === 'file' ? sizeOf(node) : null,
      Name: node.name,
      FullName: fullPath,
      BaseName: !isDirLike && dot > 0 ? node.name.slice(0, dot) : node.name,
      Extension: !isDirLike && dot > 0 ? node.name.slice(dot) : '',
      LinkType: node.kind === 'link' ? (node.linkType === 'junction' ? 'Junction' : 'SymbolicLink') : null,
      LinkTarget: node.kind === 'link' ? node.target.replace(/\//g, '\\') : null,
    },
  };
}

interface Listed {
  readonly dir: string;
  readonly nodes: VfsNode[];
}

/** Table output grouped by directory, as Get-ChildItem prints it. */
function itemBlocks(run: Run, blocks: readonly Listed[], namesOnly: boolean, base: string): string {
  if (namesOnly) {
    const names: string[] = [];
    for (const b of blocks) {
      const rel = b.dir.length > base.length ? b.dir.slice(base.length + 1) : '';
      for (const n of b.nodes) names.push(rel ? `${rel}\\${n.name}` : n.name);
    }
    return names.length > 0 ? names.join('\n') + '\n' : '';
  }
  const parts = blocks.filter((b) => b.nodes.length > 0).map((b) => `\n    Directory: ${b.dir}\n\n${ITEM_HEADER}${b.nodes.map((n) => itemRow(n, run)).join('\n')}\n`);
  return parts.length > 0 ? parts.join('') + '\n' : '';
}

const ATTR_FLAGS: Readonly<Record<string, (n: VfsNode, run: Run) => boolean>> = {
  hidden: (n, run) => isHidden(run.vfs, n),
  directory: (n) => n.kind === 'dir',
  reparsepoint: (n) => n.kind === 'link',
  readonly: (n) => attributesOf(n).includes('R'),
  system: (n) => attributesOf(n).includes('S'),
  archive: (n) => attributesOf(n).includes('A'),
};

function getChildItem(): CommandDef {
  return def('Get-ChildItem', 'cmdlet', (args, run) => {
    const bound = bindParams('Get-ChildItem', args, { named: ['Path', 'LiteralPath', 'Filter', 'Include', 'Exclude', 'Depth', 'Attributes'], positional: ['Path', 'Filter'], switches: ['Name', 'Force', 'Recurse', 'Directory', 'File', 'Hidden', 'FollowSymlink'] }, run);
    if (!bound.ok) return;
    const v = bound.bound.values;
    const sw = bound.bound.switches;
    const pathTok = v['Path'] ?? v['LiteralPath'];
    // The Env: drive lists environment variables.
    if (pathTok && /^env:\\?/i.test(pathTok.value)) {
      envDrive(run, pathTok.value.replace(/^env:\\?/i, ''));
      return;
    }
    let target = pathTok ? run.resolve(pathTok) : run.cwd;
    if (target === undefined) {
      run.err(`Get-ChildItem: Cannot find drive. A drive with the name '${pathTok?.value.split(':')[0] ?? ''}' does not exist.\n`);
      run.status = 1;
      return;
    }
    let pattern: RegExp | null = null;
    if (v['Path'] && /[*?[]/.test(baseName(target, 'windows'))) {
      pattern = pwshWildcard(baseName(target, 'windows'));
      target = parentPath(target, 'windows');
    }
    const filter = v['Filter'] ? pwshWildcard(v['Filter'].value) : null;
    const include = v['Include'] ? v['Include'].value.split(',').map((p) => pwshWildcard(p.trim())) : null;
    const exclude = v['Exclude'] ? v['Exclude'].value.split(',').map((p) => pwshWildcard(p.trim())) : null;
    const attrs = v['Attributes']?.value.split(/[,+]/).map((a) => a.trim().toLowerCase()) ?? [];
    for (const a of attrs) {
      const name = a.replace(/^!/, '');
      if (!(name in ATTR_FLAGS)) {
        run.err(`Get-ChildItem: Cannot bind parameter 'Attributes'. Cannot convert value "${v['Attributes']?.value}" to type "System.Management.Automation.FlagsExpression\`1[System.IO.FileAttributes]".\n`);
        run.status = 1;
        return;
      }
    }
    const found = lookup(run.vfs, target);
    if (!found) {
      notFound('Get-ChildItem', target, run);
      return;
    }
    const force = sw.has('Force') || sw.has('Hidden') || attrs.includes('hidden');
    const recurse = sw.has('Recurse') || v['Depth'] !== undefined;
    const depthLimit = v['Depth'] ? Number(v['Depth'].value) : Infinity;
    const keep = (n: VfsNode): boolean => {
      if (!force && isHidden(run.vfs, n)) return false;
      if (sw.has('Hidden') && !isHidden(run.vfs, n)) return false;
      if (sw.has('File') && n.kind === 'dir') return false;
      if (sw.has('Directory') && n.kind === 'file') return false;
      for (const a of attrs) {
        const neg = a.startsWith('!');
        const test = ATTR_FLAGS[a.replace(/^!/, '')];
        if (test && test(n, run) === neg) return false;
      }
      if (pattern && !pattern.test(n.name)) return false;
      if (filter && !filter.test(n.name)) return false;
      if (include && !include.some((r) => r.test(n.name))) return false;
      if (exclude && exclude.some((r) => r.test(n.name))) return false;
      return true;
    };
    const blocks: Listed[] = [];
    if (found.node.kind !== 'dir') {
      // A file path lists the file itself.
      blocks.push({ dir: parentPath(found.canonicalPath, 'windows'), nodes: [found.node] });
    } else {
      const visit = (dirPath: string, dir: Extract<VfsNode, { kind: 'dir' }>, depth: number) => {
        const children = sortedChildren(dir);
        blocks.push({ dir: dirPath, nodes: children.filter(keep) });
        if (!recurse || depth >= depthLimit) return;
        for (const c of children) {
          if (c.kind !== 'dir') continue; // links are not followed without -FollowSymlink
          if (!force && isHidden(run.vfs, c)) continue;
          visit(joinPath(dirPath, c.name, 'windows'), c, depth + 1);
        }
      };
      visit(found.canonicalPath, found.node, 0);
    }
    const listed = blocks.flatMap((b) => b.nodes.map((n) => ({ dir: b.dir, n })));
    if (blocks.length > 0 && blocks[0]) run.emit({ type: 'listing', dir: blocks[0].dir, entries: blocks[0].nodes.map((n) => n.name) });
    if (sw.has('Name')) {
      run.out(itemBlocks(run, blocks, true, found.canonicalPath));
      return;
    }
    const objects = listed.map(({ dir, n }) => listedObject(run, n, dir));
    run.outObjects(objects, () => itemBlocks(run, blocks, false, found.canonicalPath));
  }, ['en-US culture pinned for LastWriteTime', 'colour output of PSStyle.FileInfo', '-FollowSymlink recursion into links', 'objects carry Mode, LastWriteTime, Length and Name only'], (args) => args.filter((a) => a.quoted || !a.value.startsWith('-')), ['ls', 'dir', 'gci']);
}

function envDrive(run: Run, pattern: string): void {
  const re = pattern === '' ? null : pwshWildcard(pattern);
  const rows = Object.entries(run.env.vars)
    .filter(([k, val]) => val.exported && (!re || re.test(k)))
    .sort(([a], [b]) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));
  if (rows.length === 0) {
    if (pattern !== '' && !/[*?]/.test(pattern)) {
      run.err(`Get-ChildItem: Cannot find path '${pattern}' because it does not exist.\n`);
      run.error('no-such-path', `Get-ChildItem: env:${pattern} not found`);
      run.status = 1;
    }
    return;
  }
  const width = Math.max(4, ...rows.map(([k]) => k.length));
  const valueWidth = 80 - width - 1;
  const cut = (s: string) => (s.length > valueWidth ? `${s.slice(0, valueWidth - 1)}…` : s);
  const objects: PsObject[] = rows.map(([k, val]) => ({ typeName: 'System.Collections.DictionaryEntry', props: { Name: k, Value: val.value } }));
  run.outObjects(objects, () => `\nName${' '.repeat(width - 3)}Value\n----${' '.repeat(width - 3)}-----\n${rows.map(([k, val]) => `${k.padEnd(width)} ${cut(val.value)}`).join('\n')}\n\n`);
}

function getItem(): CommandDef {
  return def('Get-Item', 'cmdlet', (args, run) => {
    const bound = bindParams('Get-Item', args, { named: ['Path', 'LiteralPath'], positional: ['Path'], switches: ['Force'] }, run);
    if (!bound.ok) return;
    const tok = bound.bound.values['Path'] ?? bound.bound.values['LiteralPath'];
    if (!tok) {
      run.err("Get-Item: Cannot process command because of one or more missing mandatory parameters: Path.\n");
      run.status = 1;
      return;
    }
    if (/^env:\\?/i.test(tok.value)) {
      envDrive(run, tok.value.replace(/^env:\\?/i, ''));
      return;
    }
    const abs = run.resolve(tok);
    if (abs === undefined) return;
    const raw = lookupNoFollow(run.vfs, abs);
    if (!raw) {
      notFound('Get-Item', abs, run);
      return;
    }
    if (!bound.bound.switches.has('Force') && isHidden(run.vfs, raw.node)) {
      run.err(`Get-Item: Could not find item ${raw.canonicalPath}.\n`);
      run.error('no-such-path', `Get-Item: hidden item ${raw.canonicalPath}`);
      run.status = 1;
      return;
    }
    const dir = parentPath(raw.canonicalPath, 'windows');
    run.outObjects([itemObject(run, raw.node, raw.canonicalPath)], () => `\n    Directory: ${dir}\n\n${ITEM_HEADER}${itemRow(raw.node, run)}\n\n`);
  }, ['the LinkType/LinkTarget properties are shown through the Name column (name -> target)'], (args) => args.filter((a) => a.quoted || !a.value.startsWith('-')), ['gi']);
}

function resolvePathCmd(): CommandDef {
  return def('Resolve-Path', 'cmdlet', (args, run) => {
    const bound = bindParams('Resolve-Path', args, { named: ['Path', 'LiteralPath', 'RelativeBasePath'], positional: ['Path'], switches: ['Relative'] }, run);
    if (!bound.ok) return;
    const tok = bound.bound.values['Path'] ?? bound.bound.values['LiteralPath'];
    if (!tok) {
      run.err("Resolve-Path: Cannot process command because of one or more missing mandatory parameters: Path.\n");
      run.status = 1;
      return;
    }
    const abs = run.resolve(tok);
    if (abs === undefined) return;
    let paths: string[] = [];
    const name = baseName(abs, 'windows');
    if (bound.bound.values['Path'] && /[*?[]/.test(name)) {
      const dir = lookup(run.vfs, parentPath(abs, 'windows'));
      const re = pwshWildcard(name);
      if (dir?.node.kind === 'dir') paths = sortNtfs(dir.node.children.filter((c) => re.test(c.name) && !isHidden(run.vfs, c)).map((c) => c.name)).map((n) => joinPath(dir.canonicalPath, n, 'windows'));
    } else {
      // Resolve-Path does not follow links: the link's own path is printed.
      const raw = lookupNoFollow(run.vfs, abs);
      if (raw) paths = [raw.canonicalPath];
    }
    if (paths.length === 0) {
      notFound('Resolve-Path', abs, run);
      return;
    }
    if (bound.bound.switches.has('Relative')) {
      const rel = paths.map((p) => relativeWin(run.cwd, p));
      run.out(rel.join('\n') + '\n');
      return;
    }
    run.outObjects(paths.map((p) => ({ typeName: 'System.Management.Automation.PathInfo', props: { Path: p } })), () => `\nPath\n----\n${paths.join('\n')}\n\n`);
  }, ['-RelativeBasePath', 'provider paths other than the file system'], (args) => args.filter((a) => a.quoted || !a.value.startsWith('-')), ['rvpa']);
}

function relativeWin(from: string, to: string): string {
  const a = from.split('\\').filter((s) => s !== '');
  const b = to.split('\\').filter((s) => s !== '');
  let i = 0;
  while (i < a.length && i < b.length && a[i]?.toLowerCase() === b[i]?.toLowerCase()) i += 1;
  const up = a.length - i;
  const rest = b.slice(i).join('\\');
  return up === 0 ? `.\\${rest}` : `${'..\\'.repeat(up)}${rest}`;
}

// ───────────────────────────── Where-Object (fallback) ─────────────────────────────

function compareValues(left: unknown, op: string, right: string): boolean {
  const o = op.toLowerCase().replace(/^-c?/, '');
  if (o === 'like' || o === 'notlike') return pwshWildcard(right).test(String(left ?? '')) === (o === 'like');
  if (o === 'match' || o === 'notmatch') return new RegExp(right, 'i').test(String(left ?? '')) === (o === 'match');
  let l: number | string;
  let r: number | string;
  if (typeof left === 'number') {
    l = left;
    r = parsePwshNumber(right) ?? Number.NaN;
  } else if (typeof left === 'string' && parseDateText(left) !== undefined && parseDateText(right) !== undefined) {
    l = parseDateText(left) ?? 0;
    r = parseDateText(right) ?? 0;
  } else {
    l = String(left ?? '').toLowerCase();
    r = right.toLowerCase();
  }
  switch (o) {
    case 'gt':
      return l > r;
    case 'ge':
      return l >= r;
    case 'lt':
      return l < r;
    case 'le':
      return l <= r;
    case 'eq':
      return l === r;
    case 'ne':
      return l !== r;
    default:
      return false;
  }
}

export function fallbackWhereObject(): CommandDef {
  return def('Where-Object', 'cmdlet', (args, run) => {
    const words = args.map((a) => a.value);
    if (args.some((a) => a.raw.startsWith('{'))) {
      run.unsupported('Where-Object with a script block { … } is not simulated; use the simplified form Where-Object Property -gt Value.');
      return;
    }
    let prop: string | undefined;
    let op: string | undefined;
    let value: string | undefined;
    for (let i = 0; i < words.length; i += 1) {
      const w = words[i] ?? '';
      if (/^-property$/i.test(w)) prop = words[(i += 1)];
      else if (/^-value$/i.test(w)) value = words[(i += 1)];
      else if (/^-(c|i)?(gt|ge|lt|le|eq|ne|like|notlike|match|notmatch)$/i.test(w)) op = w;
      else if (prop === undefined) prop = w;
      else if (value === undefined) value = w;
    }
    const input = run.inputObjects ?? [];
    if (!prop) {
      run.err("Where-Object: Cannot process command because of one or more missing mandatory parameters: Property.\n");
      run.status = 1;
      return;
    }
    const kept = input.filter((o) => {
      const left = Object.entries(o.props).find(([k]) => k.toLowerCase() === prop?.toLowerCase())?.[1];
      if (op === undefined) return left !== null && left !== undefined && left !== '' && left !== false && left !== 0;
      return compareValues(left, op, value ?? '');
    });
    run.outObjects(kept);
  }, ['script blocks { … }; only the simplified syntax Property -op Value', 'used only when the text family provides no Where-Object'], NO_PATHS, ['where', '?']);
}

// ───────────────────────────── cmd.exe dir / forfiles ─────────────────────────────

const VOLUME_HEADER = ' Volume in drive C has no label.\n Volume Serial Number is 1A2B-3C4D\n\n';

/** A link that points at a folder (dir shows <SYMLINKD>, counted with the folders). */
function linksToDir(run: Run, node: VfsNode, dirPath: string): boolean {
  return node.kind === 'link' && (node.linkType === 'junction' || lookup(run.vfs, joinPath(dirPath, node.name, 'windows'))?.node.kind === 'dir');
}

function dirRow(run: Run, node: VfsNode, displayName = node.name, dirPath = ''): string {
  const [date, time] = (node.meta?.mtime ?? '').split(' ');
  const stamp = cmdDateTime(date && time ? { date, time } : run.vfs.timestamp);
  if (node.kind === 'dir') return `${stamp}    <DIR>          ${displayName}`;
  if (node.kind === 'link') {
    const tag = node.linkType === 'junction' ? '<JUNCTION>' : linksToDir(run, node, dirPath) ? '<SYMLINKD>' : '<SYMLINK>';
    return `${stamp}    ${tag.padEnd(15)}${displayName} [${node.target.replace(/\//g, '\\')}]`;
  }
  return `${stamp}${String(sizeOf(node)).padStart(18)} ${displayName}`;
}

function attrFilter(spec: string | null): (n: VfsNode) => boolean {
  if (spec === null) return (n) => !/[HS]/.test(attributesOf(n));
  if (spec === '') return () => true;
  const tests: ((n: VfsNode) => boolean)[] = [];
  for (let i = 0; i < spec.length; i += 1) {
    const neg = spec[i] === '-';
    if (neg) i += 1;
    const letter = (spec[i] ?? '').toUpperCase();
    const t = (n: VfsNode): boolean => {
      switch (letter) {
        case 'D':
          return n.kind === 'dir' || (n.kind === 'link' && n.linkType === 'junction');
        case 'L':
          return n.kind === 'link';
        default:
          return attributesOf(n).toUpperCase().includes(letter);
      }
    };
    tests.push(neg ? (n) => !t(n) : t);
  }
  return (n) => tests.every((t) => t(n));
}

function dirCommand(): CommandDef {
  return def('dir', 'internal', (args, run) => {
    if (cmdSlashHelp(run, 'dir', args)) return;
    let bare = false;
    let recurse = false;
    let attrs: string | null = null;
    const operands: WordToken[] = [];
    for (const arg of args) {
      if (!arg.quoted && arg.value.startsWith('/')) {
        for (const piece of arg.value.split('/').filter((p) => p !== '')) {
          const up = piece.toUpperCase();
          if (up === 'B') bare = true;
          else if (up === 'S') recurse = true;
          else if (up.startsWith('A')) attrs = up.slice(1).replace(/^:/, '');
          else if (/^[OTWQLNXCR4P]/.test(up)) {
            run.unsupported(`dir /${piece} is not simulated yet; /A, /B and /S are.`, arg);
            return;
          } else {
            run.err(`Invalid switch - "${piece}".\n`);
            run.error('invalid-option', `dir: invalid switch /${piece}`);
            run.status = 1;
            return;
          }
        }
      } else operands.push(arg);
    }
    if (operands.length > 1) {
      run.unsupported('dir with several paths is not simulated yet.');
      return;
    }
    const operand = operands[0];
    let target = operand ? run.resolve(operand) : run.cwd;
    if (target === undefined) {
      run.err('The system cannot find the drive specified.\n');
      run.status = 1;
      return;
    }
    let pattern: RegExp | null = null;
    const last = baseName(target, 'windows');
    if (/[*?]/.test(last)) {
      pattern = cmdWildcard(last);
      target = parentPath(target, 'windows');
    }
    const found = lookup(run.vfs, target);
    // With /S, a plain name that is not in this folder is searched for in every subfolder.
    if (!found || (found.node.kind !== 'dir' && recurse)) {
      if (recurse && !pattern) {
        pattern = cmdWildcard(last);
        target = parentPath(target, 'windows');
      } else {
        if (!bare) run.out(`${VOLUME_HEADER} Directory of ${run.canonical(parentPath(target, 'windows'))}\n\n`);
        run.err('File Not Found\n');
        run.error('no-such-path', `dir: ${operand?.value ?? target}: not found`);
        run.status = 1;
        return;
      }
    }
    const top = lookup(run.vfs, target);
    if (!top) {
      run.err('File Not Found\n');
      run.status = 1;
      return;
    }
    const keepAttr = attrFilter(attrs);
    const keep = (n: VfsNode) => keepAttr(n) && (!pattern || pattern.test(n.name));
    const blocks: { dir: string; nodes: VfsNode[]; dots: boolean }[] = [];
    if (top.node.kind !== 'dir') {
      blocks.push({ dir: parentPath(top.canonicalPath, 'windows'), nodes: keepAttr(top.node) ? [top.node] : [], dots: false });
    } else {
      const visit = (dirPath: string, dir: Extract<VfsNode, { kind: 'dir' }>) => {
        const children = sortedChildren(dir);
        const dots = !pattern && !isRoot(dirPath, 'windows') && (attrs === null || attrs === '' || attrFilter(attrs)({ kind: 'dir', name: '.', children: [] }));
        blocks.push({ dir: dirPath, nodes: children.filter(keep), dots });
        if (!recurse) return;
        for (const c of children) if (c.kind === 'dir') visit(joinPath(dirPath, c.name, 'windows'), c);
      };
      visit(top.canonicalPath, top.node);
    }
    const shown = blocks.filter((b) => b.nodes.length > 0 || (!recurse && b.dots));
    const total = shown.reduce((s, b) => s + b.nodes.length, 0);
    if (blocks[0]) run.emit({ type: 'listing', dir: blocks[0].dir, entries: blocks[0].nodes.map((n) => n.name) });
    if (total === 0 && !(shown[0]?.dots)) {
      if (!bare) run.out(`${VOLUME_HEADER} Directory of ${blocks[0]?.dir ?? target}\n\n`);
      run.err('File Not Found\n');
      run.error('no-such-path', `dir: no file matches ${operand?.value ?? ''}`);
      run.status = 1;
      return;
    }
    if (bare) {
      const lines = shown.flatMap((b) => b.nodes.map((n) => (recurse ? joinPath(b.dir, n.name, 'windows') : n.name)));
      if (lines.length > 0) run.out(lines.join('\n') + '\n');
      return;
    }
    let out = VOLUME_HEADER;
    let files = 0;
    let bytes = 0;
    let dirs = 0;
    for (const b of shown) {
      const rows: string[] = [];
      const node = lookup(run.vfs, b.dir)?.node;
      if (b.dots && node) rows.push(dirRow(run, node, '.'), dirRow(run, node, '..'));
      for (const n of b.nodes) rows.push(dirRow(run, n, n.name, b.dir));
      const f = b.nodes.filter((n) => n.kind === 'file' || (n.kind === 'link' && !linksToDir(run, n, b.dir)));
      const fb = f.reduce((s, x) => s + (x.kind === 'file' ? sizeOf(x) : 0), 0);
      const d = b.nodes.length - f.length + (b.dots ? 2 : 0);
      files += f.length;
      bytes += fb;
      dirs += d;
      out += ` Directory of ${b.dir}\n\n${rows.join('\n')}\n${String(f.length).padStart(16)} File(s) ${groupThousands(fb).padStart(14)} bytes\n`;
      if (!recurse) out += `${String(d).padStart(16)} Dir(s)  ${groupThousands(FREE_BYTES).padStart(15)} bytes free\n`;
      else out += '\n';
    }
    if (recurse) out += `     Total Files Listed:\n${String(files).padStart(16)} File(s) ${groupThousands(bytes).padStart(14)} bytes\n${String(dirs).padStart(16)} Dir(s)  ${groupThousands(FREE_BYTES).padStart(15)} bytes free\n`;
    run.out(out);
  }, ['volume label and serial number are fixed fictional values', 'the free-space figure is a fixed fictional value', 'ordering /O, wide /W, /Q owner, /T time field', '8.3 short-name matching of wildcards'], slashFreeArgs);
}

function forfilesCommand(): CommandDef {
  return def('forfiles', 'external', (args, run) => {
    if (cmdSlashHelp(run, 'forfiles', args)) return;
    let base = '.';
    let mask = '*';
    let recurse = false;
    let command = 'cmd /c echo @file';
    let date: { sign: '+' | '-'; minutes: number } | null = null;
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i]!;
      const sw = a.value.toUpperCase();
      const next = args[i + 1]?.value;
      if (sw === '/S') recurse = true;
      else if (sw === '/P' || sw === '/M' || sw === '/C' || sw === '/D') {
        if (next === undefined) {
          run.err(`ERROR: Invalid syntax. Value expected for '${a.value}'.\nType "FORFILES /?" for usage.\n`);
          run.status = 1;
          return;
        }
        i += 1;
        if (sw === '/P') base = next;
        else if (sw === '/M') mask = next;
        else if (sw === '/C') command = next;
        else {
          const m = /^([+-]?)(\d+|\d{1,2}\/\d{1,2}\/\d{4})$/.exec(next);
          if (!m) {
            run.err(`ERROR: Invalid argument/option - '${next}'.\nType "FORFILES /?" for usage.\n`);
            run.status = 1;
            return;
          }
          const sign = (m[1] === '-' ? '-' : '+') as '+' | '-';
          const today = minutesOf(`${run.world.system.now.date} 00:00`);
          const value = m[2] ?? '0';
          const minutes = value.includes('/') ? (parseDateText(value) ?? today) : sign === '-' ? today - Number(value) * 1440 : today + Number(value) * 1440;
          date = { sign, minutes };
        }
      } else {
        run.err(`ERROR: Invalid argument/option - '${a.value}'.\nType "FORFILES /?" for usage.\n`);
        run.error('invalid-option', `forfiles: ${a.value}`);
        run.status = 1;
        return;
      }
    }
    const cm = /^cmd\s+\/c\s+(?:if\s+@fsize\s+(GTR|GEQ|LSS|LEQ|EQU|NEQ)\s+(\d+)\s+)?echo\s+(.*)$/i.exec(command.trim());
    if (!cm) {
      run.unsupported('forfiles /C is simulated only for "cmd /c echo …" (optionally "cmd /c if @fsize GTR n echo …") with @file, @fname, @ext, @path, @relpath, @isdir, @fdate, @fsize.');
      return;
    }
    const template = cm[3] ?? '';
    const sizeTest = cm[1] ? { op: cm[1].toUpperCase(), n: Number(cm[2]) } : null;
    const sizePasses = (node: VfsNode): boolean => {
      if (!sizeTest) return true;
      const size = node.kind === 'file' ? sizeOf(node) : 0;
      switch (sizeTest.op) {
        case 'GTR': return size > sizeTest.n;
        case 'GEQ': return size >= sizeTest.n;
        case 'LSS': return size < sizeTest.n;
        case 'LEQ': return size <= sizeTest.n;
        case 'EQU': return size === sizeTest.n;
        default: return size !== sizeTest.n;
      }
    };
    const root = run.resolve(base);
    const top = root === undefined ? undefined : lookup(run.vfs, root);
    if (!top || top.node.kind !== 'dir') {
      run.err('ERROR: The specified directory does not exist.\n');
      run.error('no-such-path', 'forfiles: directory not found');
      run.status = 1;
      return;
    }
    const re = cmdWildcard(mask);
    const hits: { path: string; rel: string; node: VfsNode }[] = [];
    const visit = (dirPath: string, rel: string, dir: Extract<VfsNode, { kind: 'dir' }>) => {
      for (const c of sortedChildren(dir)) {
        const path = joinPath(dirPath, c.name, 'windows');
        const relPath = `${rel}\\${c.name}`;
        if (re.test(c.name) && !/[HS]/.test(attributesOf(c))) {
          const day = minutesOf(`${mtimeOf(run.vfs, c).split(' ')[0] ?? ''} 00:00`);
          if (!date || (date.sign === '-' ? day <= date.minutes : day >= date.minutes)) hits.push({ path, rel: relPath, node: c });
        }
        if (recurse && c.kind === 'dir') visit(path, relPath, c);
      }
    };
    visit(top.canonicalPath, '.', top.node);
    if (hits.length === 0) {
      run.err('ERROR: No files found with the specified search criteria.\n');
      run.error('no-match', 'forfiles: no files found');
      run.status = 1;
      return;
    }
    const lines = hits.filter((h) => sizePasses(h.node)).map((h) => {
      const name = h.node.name;
      const dot = name.lastIndexOf('.');
      const [d = ''] = mtimeOf(run.vfs, h.node).split(' ');
      const [y, mo, da] = d.split('-');
      return template
        .replace(/@path/gi, `"${h.path}"`)
        .replace(/@relpath/gi, `"${h.rel}"`)
        .replace(/@fname/gi, `"${dot > 0 ? name.slice(0, dot) : name}"`)
        .replace(/@file/gi, `"${name}"`)
        .replace(/@ext/gi, `"${dot > 0 ? name.slice(dot + 1) : ''}"`)
        .replace(/@isdir/gi, h.node.kind === 'dir' ? 'TRUE' : 'FALSE')
        .replace(/@fdate/gi, `${Number(mo)}/${Number(da)}/${y}`)
        .replace(/@fsize/gi, String(h.node.kind === 'file' ? sizeOf(h.node) : 0));
    });
    if (lines.length > 0) run.out(`\n${lines.join('\n')}\n`);
  }, ['/C commands other than "cmd /c echo …"', 'hidden and system files are skipped, as forfiles does'], NO_PATHS);
}

// ───────────────────────────── Tables ─────────────────────────────

export function findPosix(): Record<string, CommandDef> {
  return { find: findCommand(), realpath: realpathCommand(), readlink: readlinkCommand() };
}

export function findPwsh(): Record<string, CommandDef> {
  return { 'get-childitem': getChildItem(), 'get-item': getItem(), 'resolve-path': resolvePathCmd() };
}

export function findCmd(): Record<string, CommandDef> {
  return { dir: dirCommand(), forfiles: forfilesCommand() };
}

