/**
 * Files family, POSIX dialects: GNU coreutils 9.x (Linux/bash) and the BSD userland of macOS 14 (zsh).
 * mkdir, touch, cp, mv, rm, rmdir, ln. Prompts (`-i`, `-I`, write-protected files) are asked through
 * `run.confirm`, so the learner answers on the next line exactly as in a real terminal.
 */
import type { Run } from '../../exec.ts';
import type { PosixFlavor } from '../../profiles/posix.ts';
import { dashFreeArgs, type CommandDef } from '../../profiles/profile.ts';
import type { VfsNode, WordToken } from '../../types.ts';
import { isRoot, makeLink, mkdir, mkdirRecursive, parentPath, pathEquals, updateNode, withMeta, writeFile } from '../../vfs.ts';
import { parsePosix, reportPosixBadOption, reportPosixMissingOperand } from '../args.ts';
import { childPath, copyNode, emitFs, entryAt, entryPath, moveNode, nameOf, removeEntry, targetAt, within } from './shared.ts';

const USAGE = {
  cp: 'usage: cp [-R [-H | -L | -P]] [-fi | -n] [-aclpSsvXx] source_file target_file\n       cp [-R [-H | -L | -P]] [-fi | -n] [-aclpSsvXx] source_file ... target_directory',
  mv: 'usage: mv [-f | -i | -n] [-hv] source target\n       mv [-f | -i | -n] [-v] source ... directory',
  rm: 'usage: rm [-f | -i] [-dIPRrvWx] file ...\n       unlink [--] file',
  rmdir: 'usage: rmdir [-pv] directory ...',
  ln: 'usage: ln [-s [-F] | -L | -P] [-f | -i] [-hnv] source_file [target_file]\n       ln [-s [-F] | -L | -P] [-f | -i] [-hnv] source_file ... target_dir\n       link source_file target_file',
  mkdir: 'usage: mkdir [-pv] [-m mode] directory_name ...',
  touch: 'usage: touch [-A [-][[hh]mm]SS] [-achm] [-r file] [-t [[CC]YY]MMDDhhmm[.SS]]\n       [-d YYYY-MM-DDThh:mm:SS[.frac][tz]] file ...',
} as const;

/** GNU quotes names in messages: 'name'. */
const q = (s: string) => `'${s}'`;

function fail(run: Run, code: Parameters<Run['error']>[0], gnu: string, bsd: string, flavor: PosixFlavor, status = 1): void {
  const text = flavor.userland === 'gnu' ? gnu : bsd;
  run.err(`${text}\n`);
  run.error(code, text);
  run.status = status;
}

/** Path as the learner would see it in a message: the typed destination joined with a name. */
function shown(typedDir: string, name: string): string {
  return typedDir.endsWith('/') ? `${typedDir}${name}` : `${typedDir}/${name}`;
}

/** GNU file kind used in rm prompts. */
function gnuKind(node: VfsNode): string {
  if (node.kind === 'dir') return 'directory';
  if (node.kind === 'link') return 'symbolic link';
  return node.content === '' ? 'regular empty file' : 'regular file';
}

function writeProtected(node: VfsNode): boolean {
  return node.kind === 'file' && node.meta?.mode !== undefined && (node.meta.mode & 0o200) === 0;
}

const yes = (a: string) => /^y/i.test(a.trim());

// ───────────────────────────── mkdir ─────────────────────────────

function mkdirCommand(flavor: PosixFlavor): CommandDef {
  return {
    meta: { name: 'mkdir', kind: 'external', verification: 'partial-simulation', omitted: ['-Z SELinux context', 'umask other than 022'] },
    pathArgs: dashFreeArgs,
    run(args, run) {
      const parsed = parsePosix(args, { flags: 'pv', withValue: 'm', long: { parents: 'p', verbose: 'v', mode: 'm' } });
      if (!parsed.ok) return reportPosixBadOption(flavor, 'mkdir', parsed, USAGE.mkdir, run);
      const { flags, values, operands } = parsed.args;
      if (operands.length === 0) {
        run.err(flavor.userland === 'gnu' ? "mkdir: missing operand\nTry 'mkdir --help' for more information.\n" : `${USAGE.mkdir}\n`);
        run.error('usage', 'mkdir: missing operand');
        run.status = 1;
        return;
      }
      const mode = values['m'] !== undefined && /^[0-7]{3,4}$/.test(values['m']) ? Number.parseInt(values['m'], 8) : undefined;
      if (values['m'] !== undefined && mode === undefined) return fail(run, 'usage', `mkdir: invalid mode ${q(values['m'])}`, `mkdir: invalid file mode: ${values['m']}`, flavor);
      const meta = { mtime: run.now, ...(mode !== undefined ? { mode } : {}) };
      const created: string[] = [];
      for (const operand of operands) {
        const target = run.resolve(operand);
        if (target === undefined) continue;
        if (flags.has('p')) {
          const existing = targetAt(run, target);
          if (existing?.kind === 'dir') continue;
          const result = mkdirRecursive(run.vfs, target, { mtime: run.now });
          if ('error' in result) {
            fail(run, 'not-a-directory', `mkdir: cannot create directory ${q(operand.value)}: ${existing ? 'File exists' : 'Not a directory'}`, `mkdir: ${operand.value}: ${existing ? 'File exists' : 'Not a directory'}`, flavor);
            continue;
          }
          run.vfs = result.vfs;
          if (mode !== undefined) {
            const upd = updateNode(run.vfs, target, (n) => withMeta(n, { mode }));
            if (upd.ok) run.vfs = upd.vfs;
          }
          for (const p of result.created) {
            created.push(run.canonical(p));
            if (flags.has('v')) run.out(flavor.userland === 'gnu' ? `mkdir: created directory ${q(p === target ? operand.value : p)}\n` : `${p}\n`);
          }
          continue;
        }
        const result = mkdir(run.vfs, target, meta);
        if (result.ok) {
          run.vfs = result.vfs;
          created.push(run.canonical(target));
          if (flags.has('v')) run.out(flavor.userland === 'gnu' ? `mkdir: created directory ${q(operand.value)}\n` : `${operand.value}\n`);
          continue;
        }
        const reason = result.error === 'exists' ? 'File exists' : result.error === 'no-parent' ? 'No such file or directory' : 'Not a directory';
        fail(
          run,
          result.error === 'exists' ? 'already-exists' : result.error === 'no-parent' ? 'no-such-path' : 'not-a-directory',
          `mkdir: cannot create directory ${q(operand.value)}: ${reason}`,
          `mkdir: ${operand.value}: ${reason}`,
          flavor,
        );
      }
      emitFs(run, { created });
    },
  };
}

// ───────────────────────────── touch ─────────────────────────────

function touchCommand(flavor: PosixFlavor): CommandDef {
  return {
    meta: { name: 'touch', kind: 'external', verification: 'partial-simulation', omitted: ['-t/-d/-r explicit times', 'access time (only the modification time is kept)'] },
    pathArgs: dashFreeArgs,
    run(args, run) {
      const parsed = parsePosix(args, { flags: 'acm', long: { 'no-create': 'c' } });
      if (!parsed.ok) {
        if (!parsed.long && 'tdrA'.includes(parsed.bad)) {
          run.unsupported(`touch -${parsed.bad} (explicit time) is not simulated; plain touch FILE is.`);
          return;
        }
        return reportPosixBadOption(flavor, 'touch', parsed, USAGE.touch, run);
      }
      const { flags, operands } = parsed.args;
      if (operands.length === 0) {
        run.err(flavor.userland === 'gnu' ? "touch: missing file operand\nTry 'touch --help' for more information.\n" : `${USAGE.touch}\n`);
        run.error('usage', 'touch: missing file operand');
        run.status = 1;
        return;
      }
      const created: string[] = [];
      for (const operand of operands) {
        const target = run.resolve(operand);
        if (target === undefined) continue;
        const existing = targetAt(run, target);
        if (existing) {
          const upd = updateNode(run.vfs, run.canonical(target), (n) => withMeta(n, { mtime: run.now }));
          if (upd.ok) run.vfs = upd.vfs;
          run.emit({ type: 'meta-changed', path: run.canonical(target), field: 'mtime', value: run.now });
          continue;
        }
        if (flags.has('c')) continue;
        const result = writeFile(run.vfs, target, '', { mtime: run.now });
        if (result.ok) {
          run.vfs = result.vfs;
          created.push(run.canonical(target));
          continue;
        }
        const reason = result.error === 'parent-not-dir' ? 'Not a directory' : 'No such file or directory';
        fail(run, 'no-such-path', `touch: cannot touch ${q(operand.value)}: ${reason}`, `touch: ${operand.value}: ${reason}`, flavor);
      }
      emitFs(run, { created });
    },
  };
}

// ───────────────────────────── cp ─────────────────────────────

function cpCommand(flavor: PosixFlavor): CommandDef {
  const gnu = flavor.userland === 'gnu';
  return {
    meta: {
      name: 'cp',
      kind: 'external',
      verification: 'partial-simulation',
      omitted: ['BSD trailing-slash rule (cp -R src/ dst copies the contents)', 'hard links (-l), sparse files, extended attributes', '-u/--update', 'exact exit status after declining a prompt'],
    },
    pathArgs: dashFreeArgs,
    run(args, run) {
      const parsed = parsePosix(args, {
        flags: 'rRiInfvpaHLP',
        long: { recursive: 'r', interactive: 'i', force: 'f', 'no-clobber': 'n', verbose: 'v', preserve: 'p', archive: 'a' },
      });
      if (!parsed.ok) return reportPosixBadOption(flavor, 'cp', parsed, USAGE.cp, run);
      const { flags, order, operands } = parsed.args;
      const recursive = flags.has('r') || flags.has('R') || flags.has('a');
      const preserve = flags.has('p') || flags.has('a');
      const mode = [...order].reverse().find((f) => f === 'i' || f === 'n' || f === 'f');
      if (operands.length < 2) {
        if (gnu) {
          run.err(operands.length === 0 ? "cp: missing file operand\nTry 'cp --help' for more information.\n" : `cp: missing destination file operand after ${q(operands[0]?.value ?? '')}\nTry 'cp --help' for more information.\n`);
          run.error('usage', 'cp: missing operand');
          run.status = 1;
        } else reportPosixMissingOperand(flavor, 'cp', USAGE.cp, run);
        return;
      }
      const dest = operands[operands.length - 1]!;
      const sources = operands.slice(0, -1);
      const destAbs = run.resolve(dest);
      if (destAbs === undefined) return;
      const destNode = targetAt(run, destAbs);
      const intoDir = destNode?.kind === 'dir';
      if (sources.length > 1 && !intoDir) {
        return fail(run, 'not-a-directory', `cp: target ${q(dest.value)} is not a directory`, `cp: ${dest.value} is not a directory`, flavor);
      }
      const created: string[] = [];
      const modified: string[] = [];
      for (const src of sources) {
        const srcAbs = run.resolve(src);
        if (srcAbs === undefined) continue;
        const srcNode = targetAt(run, srcAbs);
        if (!srcNode) {
          fail(run, 'no-such-path', `cp: cannot stat ${q(src.value)}: No such file or directory`, `cp: ${src.value}: No such file or directory`, flavor);
          continue;
        }
        if (srcNode.kind === 'dir' && !recursive) {
          fail(run, 'omitted-directory', `cp: -r not specified; omitting directory ${q(src.value)}`, `cp: ${src.value} is a directory (not copied).`, flavor);
          continue;
        }
        const finalAbs = intoDir ? childPath(run, run.canonical(destAbs), nameOf(run, run.canonical(srcAbs))) : destAbs;
        const finalShown = intoDir ? shown(dest.value, nameOf(run, run.canonical(srcAbs))) : dest.value;
        if (pathEquals(run.vfs, run.canonical(srcAbs), finalAbs) || (targetAt(run, finalAbs) && pathEquals(run.vfs, run.canonical(finalAbs), run.canonical(srcAbs)))) {
          fail(run, 'same-file', `cp: ${q(src.value)} and ${q(finalShown)} are the same file`, `cp: ${src.value} and ${finalShown} are identical (not copied).`, flavor);
          continue;
        }
        if (srcNode.kind === 'dir' && within(run, finalAbs, run.canonical(srcAbs))) {
          fail(run, 'into-itself', `cp: cannot copy a directory, ${q(src.value)}, into itself, ${q(finalShown)}`, `cp: ${finalShown} is a subdirectory of ${src.value}`, flavor);
          continue;
        }
        const existing = targetAt(run, finalAbs);
        if (existing) {
          if (existing.kind === 'dir' && srcNode.kind !== 'dir') {
            fail(run, 'type-conflict', `cp: cannot overwrite directory ${q(finalShown)} with non-directory`, `cp: ${finalShown}: Is a directory`, flavor);
            continue;
          }
          if (existing.kind !== 'dir' && srcNode.kind === 'dir') {
            fail(run, 'type-conflict', `cp: cannot overwrite non-directory ${q(finalShown)} with directory ${q(src.value)}`, `cp: cannot overwrite non-directory ${finalShown} with directory ${src.value}`, flavor);
            continue;
          }
          if (existing.kind !== 'dir') {
            if (mode === 'n') continue;
            if (mode === 'i') {
              const ok = run.confirm(gnu ? `cp: overwrite ${q(finalShown)}? ` : `overwrite ${finalShown}? (y/n [n]) `, yes);
              if (!ok) {
                if (!gnu) run.err('not overwritten\n');
                continue;
              }
            }
            if (copyNode(run, srcNode, run.canonical(finalAbs), { preserve })) modified.push(run.canonical(finalAbs));
          } else {
            // Merge a folder into an existing folder of the same name: copy each child.
            for (const child of srcNode.kind === 'dir' ? srcNode.children : []) {
              copyNode(run, child, childPath(run, run.canonical(finalAbs), child.name), { preserve });
            }
            modified.push(run.canonical(finalAbs));
          }
          if (flags.has('v')) run.out(gnu ? `${q(src.value)} -> ${q(finalShown)}\n` : `${src.value} -> ${finalShown}\n`);
          continue;
        }
        const parent = targetAt(run, parentPath(finalAbs, run.vfs.style));
        if (!parent || parent.kind !== 'dir') {
          const what = srcNode.kind === 'dir' ? 'directory' : 'regular file';
          fail(run, 'no-such-path', `cp: cannot create ${what} ${q(finalShown)}: ${parent ? 'Not a directory' : 'No such file or directory'}`, `cp: ${finalShown}: ${parent ? 'Not a directory' : 'No such file or directory'}`, flavor);
          continue;
        }
        if (copyNode(run, srcNode, finalAbs, { preserve })) created.push(run.canonical(finalAbs));
        if (flags.has('v')) run.out(gnu ? `${q(src.value)} -> ${q(finalShown)}\n` : `${src.value} -> ${finalShown}\n`);
      }
      emitFs(run, { created, modified });
    },
  };
}

// ───────────────────────────── mv ─────────────────────────────

function mvCommand(flavor: PosixFlavor): CommandDef {
  const gnu = flavor.userland === 'gnu';
  return {
    meta: { name: 'mv', kind: 'external', verification: 'partial-simulation', omitted: ['moves across file systems (all paths share one volume)', '-u/--update, -b backups'] },
    pathArgs: dashFreeArgs,
    run(args, run) {
      const parsed = parsePosix(args, { flags: 'ifnvT', long: { interactive: 'i', force: 'f', 'no-clobber': 'n', verbose: 'v' } });
      if (!parsed.ok) return reportPosixBadOption(flavor, 'mv', parsed, USAGE.mv, run);
      const { flags, order, operands } = parsed.args;
      const mode = [...order].reverse().find((f) => f === 'i' || f === 'n' || f === 'f');
      if (operands.length < 2) {
        if (gnu) {
          run.err(operands.length === 0 ? "mv: missing file operand\nTry 'mv --help' for more information.\n" : `mv: missing destination file operand after ${q(operands[0]?.value ?? '')}\nTry 'mv --help' for more information.\n`);
          run.error('usage', 'mv: missing operand');
          run.status = 1;
        } else reportPosixMissingOperand(flavor, 'mv', USAGE.mv, run);
        return;
      }
      const dest = operands[operands.length - 1]!;
      const sources = operands.slice(0, -1);
      const destAbs = run.resolve(dest);
      if (destAbs === undefined) return;
      const intoDir = !flags.has('T') && targetAt(run, destAbs)?.kind === 'dir';
      if (sources.length > 1 && !intoDir) {
        return fail(run, 'not-a-directory', `mv: target ${q(dest.value)} is not a directory`, `mv: ${dest.value} is not a directory`, flavor);
      }
      const moved: { from: string; to: string }[] = [];
      const modified: string[] = [];
      for (const src of sources) {
        const srcAbs = run.resolve(src);
        if (srcAbs === undefined) continue;
        const srcEntry = entryAt(run, srcAbs);
        if (!srcEntry) {
          fail(run, 'no-such-path', `mv: cannot stat ${q(src.value)}: No such file or directory`, `mv: rename ${src.value} to ${dest.value}: No such file or directory`, flavor);
          continue;
        }
        const from = entryPath(run, srcAbs);
        const finalAbs = intoDir ? childPath(run, run.canonical(destAbs), nameOf(run, from)) : destAbs;
        const finalShown = intoDir ? shown(dest.value, nameOf(run, from)) : dest.value;
        if (pathEquals(run.vfs, from, finalAbs)) {
          fail(run, 'same-file', `mv: ${q(src.value)} and ${q(finalShown)} are the same file`, `mv: ${src.value} and ${finalShown} are identical`, flavor);
          continue;
        }
        if (srcEntry.kind === 'dir' && within(run, finalAbs, from)) {
          fail(run, 'into-itself', `mv: cannot move ${q(src.value)} to a subdirectory of itself, ${q(finalShown)}`, `mv: rename ${src.value} to ${finalShown}: Invalid argument`, flavor);
          continue;
        }
        const existing = entryAt(run, finalAbs);
        if (existing) {
          if (existing.kind === 'dir' && srcEntry.kind !== 'dir') {
            fail(run, 'type-conflict', `mv: cannot overwrite directory ${q(finalShown)} with non-directory`, `mv: rename ${src.value} to ${finalShown}: Is a directory`, flavor);
            continue;
          }
          if (existing.kind !== 'dir' && srcEntry.kind === 'dir') {
            fail(run, 'type-conflict', `mv: cannot overwrite non-directory ${q(finalShown)} with directory ${q(src.value)}`, `mv: rename ${src.value} to ${finalShown}: Not a directory`, flavor);
            continue;
          }
          if (existing.kind === 'dir' && existing.children.length > 0) {
            fail(run, 'not-empty', `mv: cannot move ${q(src.value)} to ${q(finalShown)}: Directory not empty`, `mv: rename ${src.value} to ${finalShown}: Directory not empty`, flavor);
            continue;
          }
          if (mode === 'n') continue;
          if (mode === 'i') {
            const ok = run.confirm(gnu ? `mv: overwrite ${q(finalShown)}? ` : `overwrite ${finalShown}? (y/n [n]) `, yes);
            if (!ok) {
              if (!gnu) run.err('not overwritten\n');
              continue;
            }
          }
          modified.push(entryPath(run, finalAbs));
        } else {
          const parent = targetAt(run, parentPath(finalAbs, run.vfs.style));
          if (!parent || parent.kind !== 'dir') {
            fail(run, 'no-such-path', `mv: cannot move ${q(src.value)} to ${q(finalShown)}: ${parent ? 'Not a directory' : 'No such file or directory'}`, `mv: rename ${src.value} to ${finalShown}: ${parent ? 'Not a directory' : 'No such file or directory'}`, flavor);
            continue;
          }
        }
        const to = existing ? entryPath(run, finalAbs) : finalAbs;
        if (moveNode(run, from, to)) moved.push({ from, to: entryPath(run, to) });
        if (flags.has('v')) run.out(gnu ? `renamed ${q(src.value)} -> ${q(finalShown)}\n` : `${src.value} -> ${finalShown}\n`);
      }
      emitFs(run, { moved, modified });
    },
  };
}

// ───────────────────────────── rm ─────────────────────────────

function rmCommand(flavor: PosixFlavor): CommandDef {
  const gnu = flavor.userland === 'gnu';
  return {
    meta: { name: 'rm', kind: 'external', verification: 'partial-simulation', omitted: ['--one-file-system, --preserve-root=all', 'BSD -P/-W/-x'] },
    pathArgs: dashFreeArgs,
    run(args, run) {
      const parsed = parsePosix(args, { flags: 'rRfiIdv', long: { recursive: 'r', force: 'f', interactive: 'i', dir: 'd', verbose: 'v', 'no-preserve-root': 'N' } });
      if (!parsed.ok) return reportPosixBadOption(flavor, 'rm', parsed, USAGE.rm, run);
      const { flags, order, operands } = parsed.args;
      const recursive = flags.has('r') || flags.has('R');
      const last = [...order].reverse().find((f) => f === 'i' || f === 'I' || f === 'f');
      const force = last === 'f';
      const each = last === 'i';
      const once = last === 'I';
      if (operands.length === 0) {
        if (force) return;
        if (gnu) {
          run.err("rm: missing operand\nTry 'rm --help' for more information.\n");
          run.error('usage', 'rm: missing operand');
          run.status = 1;
        } else reportPosixMissingOperand(flavor, 'rm', USAGE.rm, run);
        return;
      }
      if (once && (recursive || operands.length > 3)) {
        const n = operands.length;
        const text = gnu
          ? `rm: remove ${n} argument${n === 1 ? '' : 's'}${recursive ? ' recursively' : ''}? `
          : recursive
            ? `recursively remove ${operands[0]?.value ?? ''}? `
            : `remove ${n} files? `;
        if (!run.confirm(text, yes)) return;
      }
      const removed: string[] = [];
      const remove = (absPath: string, typed: string, node: VfsNode): boolean => {
        if (node.kind === 'dir' && recursive) {
          if (each && node.children.length > 0) {
            if (!run.confirm(gnu ? `rm: descend into directory ${q(typed)}? ` : `examine files in directory ${typed}? `, yes)) return false;
          }
          let all = true;
          for (const child of node.children) {
            const childAbs = childPath(run, absPath, child.name);
            if (!remove(childAbs, shown(typed, child.name), child)) all = false;
          }
          if (!all) return false;
          if (each && !run.confirm(gnu ? `rm: remove directory ${q(typed)}? ` : `remove ${typed}? `, yes)) return false;
          if (removeEntry(run, absPath)) {
            if (flags.has('v')) run.out(gnu ? `removed directory ${q(typed)}\n` : `${typed}\n`);
            return true;
          }
          return false;
        }
        const protectedFile = writeProtected(node) && !force;
        if (each || protectedFile) {
          const kind = (protectedFile ? 'write-protected ' : '') + gnuKind(node);
          if (!run.confirm(gnu ? `rm: remove ${kind} ${q(typed)}? ` : protectedFile ? `override ${(node.meta?.mode ?? 0o644).toString(8).padStart(3, '0').replace(/^(.)(.)(.)$/, (_m, a: string, b: string, c: string) => [a, b, c].map((d) => ['---', '--x', '-w-', '-wx', 'r--', 'r-x', 'rw-', 'rwx'][Number(d)]).join(''))}  ${run.world.identity.user}/${run.world.identity.groups[0] ?? 'staff'} for ${typed}? ` : `remove ${typed}? `, yes)) return false;
        }
        if (removeEntry(run, absPath)) {
          if (flags.has('v')) run.out(gnu ? `removed ${q(typed)}\n` : `${typed}\n`);
          return true;
        }
        return false;
      };
      for (const operand of operands) {
        const abs = run.resolve(operand);
        if (abs === undefined) continue;
        const base = operand.value.replace(/\/+$/, '').split('/').pop() ?? '';
        if (base === '.' || base === '..') {
          fail(run, 'usage', `rm: refusing to remove '.' or '..' directory: skipping ${q(operand.value)}`, 'rm: "." and ".." may not be removed', flavor);
          continue;
        }
        if (isRoot(abs, run.vfs.style)) {
          if (recursive) fail(run, 'permission-denied', "rm: it is dangerous to operate recursively on '/'\nrm: use --no-preserve-root to override this failsafe", 'rm: "/" may not be removed', flavor);
          else fail(run, 'is-a-directory', `rm: cannot remove ${q(operand.value)}: Is a directory`, `rm: ${operand.value}: is a directory`, flavor);
          continue;
        }
        const node = entryAt(run, abs);
        if (!node) {
          if (force) continue;
          fail(run, 'no-such-path', `rm: cannot remove ${q(operand.value)}: No such file or directory`, `rm: ${operand.value}: No such file or directory`, flavor);
          continue;
        }
        const canonical = entryPath(run, abs);
        if (node.kind === 'dir' && !recursive) {
          if (flags.has('d')) {
            if (node.children.length > 0) {
              fail(run, 'not-empty', `rm: cannot remove ${q(operand.value)}: Directory not empty`, `rm: ${operand.value}: Directory not empty`, flavor);
              continue;
            }
          } else {
            fail(run, 'is-a-directory', `rm: cannot remove ${q(operand.value)}: Is a directory`, `rm: ${operand.value}: is a directory`, flavor);
            continue;
          }
        }
        if (remove(canonical, operand.value, node)) removed.push(canonical);
        else if (!entryAt(run, canonical)) removed.push(canonical);
      }
      emitFs(run, { removed });
    },
  };
}

// ───────────────────────────── rmdir ─────────────────────────────

function rmdirCommand(flavor: PosixFlavor): CommandDef {
  return {
    meta: { name: 'rmdir', kind: 'external', verification: 'partial-simulation', omitted: ['--ignore-fail-on-non-empty'] },
    pathArgs: dashFreeArgs,
    run(args, run) {
      const parsed = parsePosix(args, { flags: 'pv', long: { parents: 'p', verbose: 'v' } });
      if (!parsed.ok) return reportPosixBadOption(flavor, 'rmdir', parsed, USAGE.rmdir, run);
      const { flags, operands } = parsed.args;
      if (operands.length === 0) {
        if (flavor.userland === 'gnu') {
          run.err("rmdir: missing operand\nTry 'rmdir --help' for more information.\n");
          run.error('usage', 'rmdir: missing operand');
          run.status = 1;
        } else reportPosixMissingOperand(flavor, 'rmdir', USAGE.rmdir, run);
        return;
      }
      const removed: string[] = [];
      const one = (abs: string, typed: string): boolean => {
        const node = entryAt(run, abs);
        if (!node) {
          fail(run, 'no-such-path', `rmdir: failed to remove ${q(typed)}: No such file or directory`, `rmdir: ${typed}: No such file or directory`, flavor);
          return false;
        }
        if (node.kind !== 'dir') {
          fail(run, 'not-a-directory', `rmdir: failed to remove ${q(typed)}: Not a directory`, `rmdir: ${typed}: Not a directory`, flavor);
          return false;
        }
        if (node.children.length > 0) {
          fail(run, 'not-empty', `rmdir: failed to remove ${q(typed)}: Directory not empty`, `rmdir: ${typed}: Directory not empty`, flavor);
          return false;
        }
        const canonical = entryPath(run, abs);
        if (!removeEntry(run, canonical)) return false;
        removed.push(canonical);
        if (flags.has('v')) run.out(flavor.userland === 'gnu' ? `rmdir: removing directory, ${q(typed)}\n` : `${typed}\n`);
        return true;
      };
      for (const operand of operands) {
        const abs = run.resolve(operand);
        if (abs === undefined) continue;
        if (!one(abs, operand.value) || !flags.has('p')) continue;
        // -p: remove each parent named in the operand, stopping at the first failure.
        let typed = operand.value.replace(/\/+$/, '');
        while (typed.includes('/')) {
          typed = typed.slice(0, typed.lastIndexOf('/'));
          if (typed === '') break;
          const parentAbs = run.resolve(typed);
          if (parentAbs === undefined || !one(parentAbs, typed)) break;
        }
      }
      emitFs(run, { removed });
    },
  };
}

// ───────────────────────────── ln ─────────────────────────────

function lnCommand(flavor: PosixFlavor): CommandDef {
  const gnu = flavor.userland === 'gnu';
  return {
    meta: { name: 'ln', kind: 'external', verification: 'partial-simulation', omitted: ['hard links (ln without -s): reported as unsupported', '-r relative targets, -b backups'] },
    pathArgs: (args) => dashFreeArgs(args).slice(-1),
    run(args, run) {
      const parsed = parsePosix(args, { flags: 'sfnivhFT', long: { symbolic: 's', force: 'f', 'no-dereference': 'n', interactive: 'i', verbose: 'v' } });
      if (!parsed.ok) return reportPosixBadOption(flavor, 'ln', parsed, USAGE.ln, run);
      const { flags, operands } = parsed.args;
      if (!flags.has('s')) {
        run.unsupported('Hard links (ln without -s) are not simulated: every name in the simulator is a single entry. Use ln -s for a symbolic link.');
        return;
      }
      if (operands.length === 0) {
        if (gnu) {
          run.err("ln: missing file operand\nTry 'ln --help' for more information.\n");
          run.error('usage', 'ln: missing file operand');
          run.status = 1;
        } else reportPosixMissingOperand(flavor, 'ln', USAGE.ln, run);
        return;
      }
      if (operands.length > 2) {
        run.unsupported('ln -s with several targets into a folder is not simulated; link one target at a time.');
        return;
      }
      const target = operands[0]!;
      const nameTok: WordToken | undefined = operands[1];
      const targetName = target.value.replace(/\/+$/, '').split('/').pop() ?? target.value;
      let linkAbs = nameTok ? run.resolve(nameTok) : run.resolve(targetName);
      let linkShown = nameTok ? nameTok.value : targetName;
      if (linkAbs === undefined) return;
      const noDeref = flags.has('n') || flags.has('h');
      // An existing folder (or a link to one, unless -n) as the name: the link goes inside it.
      if (nameTok && targetAt(run, linkAbs)?.kind === 'dir' && !(noDeref && entryAt(run, linkAbs)?.kind === 'link')) {
        linkAbs = childPath(run, run.canonical(linkAbs), targetName);
        linkShown = shown(nameTok.value, targetName);
      }
      const existing = entryAt(run, linkAbs);
      if (existing) {
        if (!flags.has('f')) {
          return fail(run, 'already-exists', `ln: failed to create symbolic link ${q(linkShown)}: File exists`, `ln: ${linkShown}: File exists`, flavor);
        }
        if (existing.kind === 'dir') {
          return fail(run, 'is-a-directory', `ln: ${q(linkShown)}: cannot overwrite directory`, `ln: ${linkShown}: Is a directory`, flavor);
        }
        removeEntry(run, entryPath(run, linkAbs));
      }
      const result = makeLink(run.vfs, linkAbs, target.value, 'symlink');
      if (!result.ok) {
        return fail(run, 'no-such-path', `ln: failed to create symbolic link ${q(linkShown)}: No such file or directory`, `ln: ${linkShown}: No such file or directory`, flavor);
      }
      run.vfs = result.vfs;
      const upd = updateNode(run.vfs, linkAbs, (n) => withMeta(n, { mtime: run.now }));
      if (upd.ok) run.vfs = upd.vfs;
      if (flags.has('v')) run.out(gnu ? `${q(linkShown)} -> ${q(target.value)}\n` : `${linkShown} -> ${target.value}\n`);
      emitFs(run, existing ? { modified: [entryPath(run, linkAbs)] } : { created: [entryPath(run, linkAbs)] });
    },
  };
}

export function filesPosix(flavor: PosixFlavor): Record<string, CommandDef> {
  return {
    mkdir: mkdirCommand(flavor),
    touch: touchCommand(flavor),
    cp: cpCommand(flavor),
    mv: mvCommand(flavor),
    rm: rmCommand(flavor),
    rmdir: rmdirCommand(flavor),
    ln: lnCommand(flavor),
  };
}
