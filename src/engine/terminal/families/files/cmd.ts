/**
 * Files family, cmd.exe on Windows 11: md/mkdir, copy, xcopy, move, ren/rename, del/erase, rd/rmdir,
 * mklink. Wording follows the en-US console. Prompts (`Overwrite …? (Yes/No/All):`, `Are you sure (Y/N)?`)
 * are answered on the next line.
 */
import type { Run } from '../../exec.ts';
import { slashFreeArgs, type CommandDef } from '../../profiles/profile.ts';
import type { VfsNode, WordToken } from '../../types.ts';
import { makeLink, mkdirRecursive, parentPath, pathEquals, putFile, walkTree } from '../../vfs.ts';
import { parseCmdSwitches } from '../args.ts';
import { childPath, copyNode, emitFs, entryAt, entryPath, expandWindowsWildcard, hasWildcard, moveNode, nameOf, removeEntry, targetAt, within } from './shared.ts';

function say(run: Run, text: string, code?: Parameters<Run['error']>[0], status = 1): void {
  run.err(`${text}\n`);
  if (code) run.error(code, text);
  run.status = status;
}

const isNul = (t: WordToken) => /^nul:?$/i.test(t.value);
const yn = (a: string) => /^y/i.test(a.trim());

/** Paths named by a cmd operand: wildcard matches or the resolved path (may not exist). */
function operandPaths(run: Run, tok: WordToken): string[] | undefined {
  const wild = hasWildcard(tok.value) ? expandWindowsWildcard(run, tok.value) : undefined;
  if (wild) return wild;
  const abs = run.resolve(tok);
  return abs === undefined ? undefined : [abs];
}

// ───────────────────────────── md / mkdir ─────────────────────────────

const mkdir: CommandDef = {
  meta: { name: 'mkdir', kind: 'internal', verification: 'partial-simulation', aliases: ['md'], omitted: ['behaviour with command extensions disabled (no intermediate directories)'] },
  pathArgs: slashFreeArgs,
  run(args, run) {
    if (args.length === 0) return say(run, 'The syntax of the command is incorrect.', 'syntax-error');
    const created: string[] = [];
    for (const arg of args) {
      const target = run.resolve(arg);
      if (target === undefined) {
        say(run, 'The system cannot find the drive specified.', 'no-such-path');
        continue;
      }
      if (entryAt(run, target)) {
        say(run, `A subdirectory or file ${arg.value} already exists.`, 'already-exists');
        continue;
      }
      const result = mkdirRecursive(run.vfs, target, { mtime: run.now });
      if ('error' in result) {
        say(run, 'The directory name is invalid.', 'not-a-directory');
        continue;
      }
      run.vfs = result.vfs;
      created.push(...result.created);
    }
    emitFs(run, { created });
  },
};

// ───────────────────────────── copy ─────────────────────────────

const copy: CommandDef = {
  meta: { name: 'copy', kind: 'internal', verification: 'partial-simulation', omitted: ['concatenation with +', '/A /B /V /Z switches', 'COPYCMD environment variable'] },
  pathArgs: slashFreeArgs,
  run(args, run) {
    const { switches, operands } = parseCmdSwitches(args);
    if (operands.length === 0) return say(run, 'The syntax of the command is incorrect.', 'syntax-error');
    if (operands.length > 2 || operands.some((o) => o.value.includes('+'))) {
      run.unsupported('copy with several sources joined by + (concatenation) is not simulated.');
      return;
    }
    const srcTok = operands[0]!;
    const destTok = operands[1];
    const prompt = !switches.has('Y') || switches.has('-Y');
    const destAbs = destTok ? run.resolve(destTok) : run.cwd;
    if (destAbs === undefined) return say(run, 'The system cannot find the drive specified.', 'no-such-path');
    // `copy nul file` creates an empty file.
    let sources: { abs: string; node: VfsNode; shown: string }[];
    if (isNul(srcTok)) sources = [{ abs: 'nul', node: { kind: 'file', name: 'nul', content: '' }, shown: 'nul' }];
    else {
      const list = operandPaths(run, srcTok);
      if (list === undefined) return say(run, 'The system cannot find the drive specified.', 'no-such-path');
      const expanded: { abs: string; node: VfsNode; shown: string }[] = [];
      for (const abs of list) {
        const node = targetAt(run, abs);
        if (!node) continue;
        if (node.kind === 'dir') {
          // copy FOLDER copies the files directly inside it (not sub-folders).
          for (const c of node.children) if (c.kind === 'file') expanded.push({ abs: childPath(run, entryPath(run, abs), c.name), node: c, shown: childPath(run, entryPath(run, abs), c.name) });
        } else expanded.push({ abs: entryPath(run, abs), node, shown: srcTok.value });
      }
      sources = expanded;
      if (sources.length === 0) {
        run.err('The system cannot find the file specified.\n');
        run.error('no-such-path', `copy: ${srcTok.value} not found`);
        run.out('        0 file(s) copied.\n');
        run.status = 1;
        return;
      }
    }
    const destIsDir = targetAt(run, destAbs)?.kind === 'dir';
    const multi = sources.length > 1 || (!isNul(srcTok) && targetAt(run, run.resolve(srcTok) ?? '')?.kind === 'dir') || hasWildcard(srcTok.value);
    let copied = 0;
    let all = !prompt;
    const created: string[] = [];
    const modified: string[] = [];
    for (const s of sources) {
      const finalAbs = destIsDir ? childPath(run, entryPath(run, destAbs), s.node.name === 'nul' ? nameOf(run, destAbs) : s.node.name) : destAbs;
      if (s.abs !== 'nul' && pathEquals(run.vfs, finalAbs, s.abs)) {
        run.err('The file cannot be copied onto itself.\n');
        run.error('same-file', 'copy: the file cannot be copied onto itself');
        continue;
      }
      if (!targetAt(run, parentPath(finalAbs, 'windows'))) {
        run.err('The system cannot find the path specified.\n');
        run.error('no-such-path', 'copy: destination path not found');
        continue;
      }
      if (multi) run.out(`${s.shown}\n`);
      const existing = targetAt(run, finalAbs);
      if (existing && !all) {
        const answer = run.ask(`Overwrite ${entryPath(run, finalAbs)}? (Yes/No/All): `).trim().toLowerCase();
        if (answer.startsWith('a')) all = true;
        else if (!answer.startsWith('y')) continue;
      }
      if (s.abs === 'nul') {
        const r = putFile(run.vfs, finalAbs, '', { now: run.now });
        if (r.ok) run.vfs = r.vfs;
      } else copyNode(run, s.node, existing ? entryPath(run, finalAbs) : finalAbs);
      (existing ? modified : created).push(entryPath(run, finalAbs));
      copied += 1;
    }
    run.out(`${String(copied).padStart(9)} file(s) copied.\n`);
    run.status = copied > 0 ? 0 : 1;
    emitFs(run, { created, modified });
  },
};

// ───────────────────────────── xcopy ─────────────────────────────

const xcopy: CommandDef = {
  meta: {
    name: 'xcopy',
    kind: 'external',
    verification: 'demonstration',
    omitted: ['switches other than /E /S /I /Y /Q', 'date and attribute filters', 'the exact order of the per-file lines on large trees'],
  },
  pathArgs: slashFreeArgs,
  run(args, run) {
    const { switches, operands } = parseCmdSwitches(args);
    const known = new Set(['E', 'S', 'I', 'Y', 'Q', '-Y']);
    const unknown = [...switches].find((s) => !known.has(s));
    if (unknown) {
      run.unsupported(`xcopy /${unknown} is not simulated; /E /S /I /Y /Q are.`);
      return;
    }
    const srcTok = operands[0];
    if (!srcTok) return say(run, 'Invalid number of parameters\n0 File(s) copied', 'usage', 4);
    const srcAbs = run.resolve(srcTok);
    const srcNode = srcAbs === undefined ? undefined : targetAt(run, srcAbs);
    if (!srcNode || srcAbs === undefined) {
      run.err(`File not found - ${srcTok.value}\n`);
      run.out('0 File(s) copied\n');
      run.error('no-such-path', `xcopy: ${srcTok.value} not found`);
      run.status = 4;
      return;
    }
    const destTok = operands[1];
    const destAbs = destTok ? run.resolve(destTok) : run.cwd;
    if (destAbs === undefined) return say(run, 'Invalid drive specification', 'no-such-path', 4);
    let destExisting = targetAt(run, destAbs);
    if (!destExisting) {
      const isDir = switches.has('I') && srcNode.kind === 'dir'
        ? true
        : /^d/i.test(run.ask(`Does ${destTok?.value ?? destAbs} specify a file name\nor directory name on the target\n(F = file, D = directory)? `).trim());
      if (isDir) {
        const made = mkdirRecursive(run.vfs, destAbs, { mtime: run.now });
        if ('error' in made) return say(run, 'Invalid path', 'no-such-path', 4);
        run.vfs = made.vfs;
        destExisting = targetAt(run, destAbs);
      }
    }
    const recurse = switches.has('E') || switches.has('S');
    const files: { rel: string; node: VfsNode }[] = [];
    if (srcNode.kind === 'dir') {
      for (const { path, node } of walkTree(run.vfs, entryPath(run, srcAbs)).slice(1)) {
        const rel = path.slice(entryPath(run, srcAbs).length + 1);
        if (!recurse && rel.includes('\\')) continue;
        files.push({ rel, node });
      }
    } else files.push({ rel: srcNode.name, node: srcNode });
    let count = 0;
    const base = destExisting?.kind === 'dir' ? entryPath(run, destAbs) : parentPath(destAbs, 'windows');
    for (const f of files) {
      const target = destExisting?.kind === 'dir' ? childPath(run, base, f.rel) : destAbs;
      if (f.node.kind === 'dir') {
        if (switches.has('E')) {
          const made = mkdirRecursive(run.vfs, target, { mtime: run.now });
          if (!('error' in made)) run.vfs = made.vfs;
        }
        continue;
      }
      const parent = parentPath(target, 'windows');
      if (!targetAt(run, parent)) {
        const made = mkdirRecursive(run.vfs, parent, { mtime: run.now });
        if (!('error' in made)) run.vfs = made.vfs;
      }
      if (targetAt(run, target) && !switches.has('Y')) {
        const answer = run.ask(`Overwrite ${target} (Yes/No/All)? `).trim().toLowerCase();
        if (!answer.startsWith('y') && !answer.startsWith('a')) continue;
      }
      copyNode(run, f.node, target);
      if (!switches.has('Q')) run.out(`${srcNode.kind === 'dir' ? `${srcTok.value.replace(/\\$/, '')}\\${f.rel}` : srcTok.value}\n`);
      count += 1;
    }
    run.out(`${count} File(s) copied\n`);
    run.note('xcopy is deprecated: robocopy is its successor on current Windows. Only /E /S /I /Y /Q are simulated.');
    emitFs(run, { created: [entryPath(run, destAbs)] });
  },
};

// ───────────────────────────── move ─────────────────────────────

const move: CommandDef = {
  meta: { name: 'move', kind: 'internal', verification: 'partial-simulation', omitted: ['moves across volumes', 'COPYCMD environment variable'] },
  pathArgs: slashFreeArgs,
  run(args, run) {
    const { switches, operands } = parseCmdSwitches(args);
    if (operands.length === 0) return say(run, 'The syntax of the command is incorrect.', 'syntax-error');
    if (operands.length > 2) return say(run, 'The syntax of the command is incorrect.', 'syntax-error');
    const srcTok = operands[0]!;
    const destTok = operands[1];
    const prompt = !switches.has('Y') || switches.has('-Y');
    const list = operandPaths(run, srcTok);
    const destAbs = destTok ? run.resolve(destTok) : run.cwd;
    if (list === undefined || destAbs === undefined) return say(run, 'The system cannot find the drive specified.', 'no-such-path');
    const sources = list.filter((p) => entryAt(run, p)).map((p) => entryPath(run, p));
    if (sources.length === 0) return say(run, 'The system cannot find the file specified.', 'no-such-path');
    const moved: { from: string; to: string }[] = [];
    const modified: string[] = [];
    let files = 0;
    let dirs = 0;
    for (const src of sources) {
      const node = entryAt(run, src)!;
      const destNode = targetAt(run, destAbs);
      const finalAbs = destNode?.kind === 'dir' && !pathEquals(run.vfs, destAbs, src) ? childPath(run, entryPath(run, destAbs), nameOf(run, src)) : destAbs;
      if (node.kind === 'dir' && within(run, finalAbs, src)) {
        say(run, 'The process cannot access the file because it is being used by another process.', 'into-itself');
        continue;
      }
      if (!targetAt(run, parentPath(finalAbs, 'windows'))) {
        say(run, 'The system cannot find the path specified.', 'no-such-path');
        continue;
      }
      const existing = entryAt(run, finalAbs);
      if (existing && !pathEquals(run.vfs, entryPath(run, finalAbs), src)) {
        if (existing.kind === 'dir' || node.kind === 'dir') {
          say(run, 'Access is denied.', 'type-conflict');
          continue;
        }
        if (prompt) {
          const answer = run.ask(`Overwrite ${entryPath(run, finalAbs)}? (Yes/No/All): `).trim().toLowerCase();
          if (!answer.startsWith('y') && !answer.startsWith('a')) continue;
        }
        modified.push(entryPath(run, finalAbs));
      }
      const to = existing ? entryPath(run, finalAbs) : finalAbs;
      if (sources.length > 1) run.out(`${src}\n`);
      if (moveNode(run, src, to)) {
        moved.push({ from: src, to: entryPath(run, to) });
        if (node.kind === 'dir') dirs += 1;
        else files += 1;
      }
    }
    if (dirs > 0) run.out(`${String(dirs).padStart(9)} dir(s) moved.\n`);
    else run.out(`${String(files).padStart(9)} file(s) moved.\n`);
    emitFs(run, { moved, modified });
  },
};

// ───────────────────────────── ren / rename ─────────────────────────────

const ren: CommandDef = {
  meta: { name: 'rename', kind: 'internal', verification: 'partial-simulation', aliases: ['ren'], omitted: ['wildcard renames such as ren *.txt *.bak'] },
  pathArgs: (args) => slashFreeArgs(args).slice(0, 1),
  run(args, run) {
    const { operands } = parseCmdSwitches(args);
    if (operands.length !== 2) return say(run, 'The syntax of the command is incorrect.', 'syntax-error');
    const [srcTok, newTok] = operands as [WordToken, WordToken];
    if (/[\\/:]/.test(newTok.value)) return say(run, 'The syntax of the command is incorrect.', 'syntax-error');
    if (hasWildcard(srcTok.value) || hasWildcard(newTok.value)) {
      run.unsupported('Wildcard renames (ren *.txt *.bak) are not simulated; rename one item at a time.');
      return;
    }
    const abs = run.resolve(srcTok);
    if (abs === undefined) return say(run, 'The system cannot find the drive specified.', 'no-such-path');
    if (!entryAt(run, abs)) return say(run, 'The system cannot find the file specified.', 'no-such-path');
    const src = entryPath(run, abs);
    const finalAbs = childPath(run, parentPath(src, 'windows'), newTok.value);
    const existing = entryAt(run, finalAbs);
    if (existing && !pathEquals(run.vfs, entryPath(run, finalAbs), src)) {
      return say(run, 'A duplicate file name exists, or the file\ncannot be found.', 'already-exists');
    }
    if (moveNode(run, src, finalAbs)) emitFs(run, { moved: [{ from: src, to: entryPath(run, finalAbs) }] });
  },
};

// ───────────────────────────── del / erase ─────────────────────────────

const del: CommandDef = {
  meta: { name: 'del', kind: 'internal', verification: 'partial-simulation', aliases: ['erase'], omitted: ['/A attribute filters', 'the Recycle Bin (del deletes permanently, as here)'] },
  pathArgs: slashFreeArgs,
  run(args, run) {
    const { switches, operands } = parseCmdSwitches(args);
    if (operands.length === 0) return say(run, 'The syntax of the command is incorrect.', 'syntax-error');
    const perFile = switches.has('P');
    const quiet = switches.has('Q');
    const force = switches.has('F');
    const removed: string[] = [];
    for (const tok of operands) {
      const list = operandPaths(run, tok);
      if (list === undefined) {
        say(run, 'The system cannot find the drive specified.', 'no-such-path');
        continue;
      }
      const existing = list.filter((p) => entryAt(run, p));
      if (existing.length === 0) {
        say(run, `Could Not Find ${list[0] ?? run.resolve(tok) ?? tok.value}`, 'no-such-path', 0);
        continue;
      }
      for (const abs of existing) {
        const path = entryPath(run, abs);
        const node = entryAt(run, path)!;
        let files: string[];
        if (node.kind === 'dir') {
          // del FOLDER deletes the files directly inside it, after asking.
          if (!quiet && !run.confirm(`${path}\\*, Are you sure (Y/N)? `, yn)) continue;
          files = node.children.filter((c) => c.kind !== 'dir').map((c) => childPath(run, path, c.name));
        } else files = [path];
        for (const f of files) {
          const fileNode = entryAt(run, f);
          if (!fileNode) continue;
          if (perFile && !run.confirm(`${f}, Delete (Y/N)? `, yn)) continue;
          if (fileNode.kind === 'file' && (fileNode.meta?.attributes ?? '').includes('R') && !force) {
            say(run, `Access is denied.`, 'permission-denied', 1);
            continue;
          }
          if (removeEntry(run, f)) removed.push(f);
        }
      }
    }
    emitFs(run, { removed });
  },
};

// ───────────────────────────── rd / rmdir ─────────────────────────────

const rd: CommandDef = {
  meta: { name: 'rmdir', kind: 'internal', verification: 'partial-simulation', aliases: ['rd'], omitted: [] },
  pathArgs: slashFreeArgs,
  run(args, run) {
    const { switches, operands } = parseCmdSwitches(args);
    if (operands.length === 0) return say(run, 'The syntax of the command is incorrect.', 'syntax-error');
    const tree = switches.has('S');
    const quiet = switches.has('Q');
    const removed: string[] = [];
    for (const tok of operands) {
      const abs = run.resolve(tok);
      if (abs === undefined) {
        say(run, 'The system cannot find the drive specified.', 'no-such-path');
        continue;
      }
      const node = entryAt(run, abs);
      if (!node) {
        say(run, 'The system cannot find the file specified.', 'no-such-path', 2);
        continue;
      }
      if (node.kind === 'file') {
        say(run, 'The directory name is invalid.', 'not-a-directory', 267);
        continue;
      }
      const path = entryPath(run, abs);
      if (node.kind === 'dir' && node.children.length > 0 && !tree) {
        say(run, 'The directory is not empty.', 'not-empty', 145);
        continue;
      }
      if (tree && !quiet && !run.confirm(`${tok.value}, Are you sure (Y/N)? `, yn)) continue;
      if (pathEquals(run.vfs, run.cwd, path) || within(run, run.cwd, path)) {
        say(run, 'The process cannot access the file because it is being used by another process.', 'permission-denied', 32);
        continue;
      }
      if (removeEntry(run, path)) removed.push(path);
    }
    emitFs(run, { removed });
  },
};

// ───────────────────────────── mklink ─────────────────────────────

const mklink: CommandDef = {
  meta: { name: 'mklink', kind: 'internal', verification: 'partial-simulation', omitted: ['hard links (/H)'] },
  pathArgs: (args) => slashFreeArgs(args).slice(1),
  run(args, run) {
    const { switches, operands } = parseCmdSwitches(args);
    if (operands.length !== 2) {
      run.out(
        'Creates a symbolic link.\n\nMKLINK [[/D] | [/H] | [/J]] Link Target\n\n' +
          '        /D      Creates a directory symbolic link.  Default is a file\n                symbolic link.\n' +
          '        /H      Creates a hard link instead of a symbolic link.\n' +
          '        /J      Creates a Directory Junction.\n' +
          '        Link    Specifies the new symbolic link name.\n' +
          '        Target  Specifies the path (relative or absolute) that the new link\n                refers to.\n',
      );
      run.status = 1;
      return;
    }
    if (switches.has('H')) {
      run.unsupported('mklink /H (hard link) is not simulated: every name in the simulator is a single entry.');
      return;
    }
    const [linkTok, targetTok] = operands as [WordToken, WordToken];
    const junction = switches.has('J');
    if (!junction && !run.world.identity.developerMode && !run.world.identity.elevated) {
      return say(run, 'You do not have sufficient privilege to perform this operation.', 'permission-denied');
    }
    const linkAbs = run.resolve(linkTok);
    if (linkAbs === undefined) return say(run, 'The system cannot find the drive specified.', 'no-such-path');
    if (entryAt(run, linkAbs)) return say(run, 'Cannot create a file when that file already exists.', 'already-exists');
    const result = makeLink(run.vfs, linkAbs, targetTok.value, junction ? 'junction' : 'symlink');
    if (!result.ok) return say(run, 'The system cannot find the path specified.', 'no-such-path');
    run.vfs = result.vfs;
    const kind = junction ? 'Junction' : 'symbolic link';
    run.out(`${junction ? 'Junction' : kind} created for ${linkTok.value} <<===>> ${targetTok.value}\n`);
    if (!switches.has('D') && !junction && targetAt(run, linkAbs)?.kind === 'dir') {
      run.note('Without /D, mklink makes a file symbolic link even when the target is a folder: opening it as a folder fails on Windows.');
    }
    emitFs(run, { created: [entryPath(run, linkAbs)] });
  },
};

export function filesCmd(): Record<string, CommandDef> {
  return { mkdir, md: mkdir, copy, xcopy, move, ren, rename: ren, del, erase: del, rd, rmdir: rd, mklink };
}

