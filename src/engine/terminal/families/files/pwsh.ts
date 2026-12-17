/**
 * Files family, PowerShell 7.4 on Windows: New-Item (and the `mkdir` function), Copy-Item, Move-Item,
 * Rename-Item, Remove-Item. Cmdlets expand wildcards in -Path themselves (not in -LiteralPath).
 * -WhatIf prints the "What if:" line and changes nothing; -Confirm and the "has children" safety ask
 * through the PowerShell choice prompt, answered on the next line.
 */
import type { Run } from '../../exec.ts';
import { itemTable } from '../../profiles/pwsh-common.ts';
import type { CommandDef } from '../../profiles/profile.ts';
import type { VfsNode, WordToken } from '../../types.ts';
import { makeLink, mkdirRecursive, parentPath, pathEquals, putFile, updateNode, withMeta } from '../../vfs.ts';
import { bindParams, driveOf, notFound, unknownDrive } from '../args.ts';
import { childPath, copyNode, emitFs, entryAt, entryPath, expandWindowsWildcard, hasWildcard, moveNode, nameOf, removeEntry, targetAt, within } from './shared.ts';

const pathArgs = (args: readonly WordToken[]) => args.filter((a) => a.quoted || !a.value.startsWith('-'));

const CHOICES = '[Y] Yes  [A] Yes to All  [N] No  [L] No to All  [S] Suspend  [?] Help (default is "Y"): ';

/** The PowerShell choice prompt. Y, A or Enter continue. */
function confirmChoice(run: Run, message: string): boolean {
  run.out(`\nConfirm\n${message}\n`);
  return run.confirm(CHOICES, (a) => /^(y|a|)$/i.test(a.trim()));
}

function performMessage(operation: string, target: string): string {
  return `Are you sure you want to perform this action?\nPerforming the operation "${operation}" on target "${target}".`;
}

function whatIf(run: Run, operation: string, target: string): void {
  run.out(`What if: Performing the operation "${operation}" on target "${target}".\n`);
}

function fail(run: Run, cmdlet: string, code: Parameters<Run['error']>[0], message: string): void {
  run.err(`${cmdlet}: ${message}\n`);
  run.error(code, `${cmdlet}: ${message}`);
  run.status = 1;
}

/** Paths named by a -Path token: wildcard matches (possibly none) or the single resolved path. */
function paths(run: Run, cmdlet: string, token: WordToken, literal: boolean): string[] | undefined {
  if (!literal && hasWildcard(token.value)) return expandWindowsWildcard(run, token.value) ?? [];
  const abs = run.resolve(token);
  if (abs === undefined) {
    unknownDrive(cmdlet, driveOf(token), run);
    return undefined;
  }
  if (!entryAt(run, abs)) {
    notFound(cmdlet, abs, run);
    return undefined;
  }
  return [entryPath(run, abs)];
}

// ───────────────────────────── New-Item / mkdir ─────────────────────────────

function newItemFactory(asMkdir: boolean): CommandDef {
  return {
    meta: {
      name: asMkdir ? 'mkdir' : 'New-Item',
      kind: asMkdir ? 'builtin' : 'cmdlet',
      verification: 'partial-simulation',
      aliases: asMkdir ? ['md'] : ['ni'],
      omitted: ['HardLink item type', 'providers other than FileSystem', 'the interactive prompt when -Path is missing'],
    },
    pathArgs,
    run(args, run) {
      const cmdlet = asMkdir ? 'mkdir' : 'New-Item';
      const bound = bindParams(cmdlet, args, { named: ['Path', 'Name', 'ItemType', 'Value', 'Target'], positional: ['Path', 'Value'], switches: ['Force', 'WhatIf', 'Confirm'] }, run);
      if (!bound.ok) return;
      const { values, switches } = bound.bound;
      const rawType = asMkdir ? 'directory' : (values['ItemType']?.value.toLowerCase() ?? 'file');
      const itemType = ({ directory: 'directory', dir: 'directory', file: 'file', symboliclink: 'symlink', junction: 'junction', hardlink: 'hardlink' } as Record<string, string>)[rawType];
      if (!itemType) {
        fail(run, cmdlet, 'usage', `The type is not a known type for the file system. Only "file", "directory", "symboliclink", "junction" and "hardlink" are allowed.`);
        return;
      }
      if (itemType === 'hardlink') {
        run.unsupported('New-Item -ItemType HardLink is not simulated: every name in the simulator is a single entry.');
        return;
      }
      const pathTok = values['Path'];
      const nameTok = values['Name'];
      let target: string | undefined;
      if (pathTok && nameTok) {
        const base = run.resolve(pathTok);
        target = base === undefined ? undefined : childPath(run, base, nameTok.value);
      } else if (nameTok) target = childPath(run, run.cwd, nameTok.value);
      else if (pathTok) target = run.resolve(pathTok);
      else {
        run.unsupported(`${cmdlet} without -Path asks "Supply values for the following parameters". Interactive prompts are not simulated: give the path.`);
        return;
      }
      if (target === undefined) {
        unknownDrive(cmdlet, pathTok ? driveOf(pathTok) : 'C', run);
        return;
      }
      const force = switches.has('Force');
      const existing = entryAt(run, target);
      const operation = itemType === 'directory' ? 'Create Directory' : 'Create File';
      if (switches.has('WhatIf')) {
        whatIf(run, operation, `Destination: ${target}`);
        return;
      }
      if (switches.has('Confirm') && !confirmChoice(run, performMessage(operation, `Destination: ${target}`))) return;
      if (existing && force && existing.kind === 'link' && (itemType === 'symlink' || itemType === 'junction')) {
        removeEntry(run, entryPath(run, target));
      } else if (existing && !(force && existing.kind === (itemType === 'directory' ? 'dir' : 'file'))) {
        fail(
          run,
          cmdlet,
          'already-exists',
          existing.kind === 'dir' || itemType === 'directory' ? `An item with the specified name ${entryPath(run, target)} already exists.` : `The file '${entryPath(run, target)}' already exists.`,
        );
        return;
      }
      const parent = parentPath(target, 'windows');
      const created: string[] = [];
      const modified: string[] = [];
      if (itemType === 'directory') {
        if (!existing) {
          const result = mkdirRecursive(run.vfs, target, { mtime: run.now });
          if ('error' in result) {
            fail(run, cmdlet, 'not-a-directory', `Could not find a part of the path '${target}'.`);
            return;
          }
          run.vfs = result.vfs;
          created.push(...result.created.map((p) => run.canonical(p)));
        }
      } else if (itemType === 'file') {
        if (!targetAt(run, parent)) {
          if (!force) {
            fail(run, cmdlet, 'no-such-path', `Could not find a part of the path '${target}'.`);
            return;
          }
          const made = mkdirRecursive(run.vfs, parent, { mtime: run.now });
          if ('error' in made) {
            fail(run, cmdlet, 'no-such-path', `Could not find a part of the path '${target}'.`);
            return;
          }
          run.vfs = made.vfs;
          created.push(...made.created);
        }
        const result = putFile(run.vfs, target, values['Value']?.value ?? '', { now: run.now });
        if (!result.ok) {
          fail(run, cmdlet, 'no-such-path', `Could not find a part of the path '${target}'.`);
          return;
        }
        run.vfs = result.vfs;
        (existing ? modified : created).push(run.canonical(target));
      } else {
        const linkTarget = values['Target'] ?? values['Value'];
        if (!linkTarget) {
          run.unsupported('New-Item -ItemType SymbolicLink without -Target asks for it interactively. Give -Target.');
          return;
        }
        if (itemType === 'symlink' && !run.world.identity.developerMode && !run.world.identity.elevated) {
          fail(run, cmdlet, 'permission-denied', 'Administrator privilege required for this operation.');
          return;
        }
        const targetAbs = run.resolve(linkTarget);
        if (itemType === 'junction' && (targetAbs === undefined || targetAt(run, targetAbs)?.kind !== 'dir')) {
          fail(run, cmdlet, 'no-such-path', `Cannot find path '${targetAbs ?? linkTarget.value}' because it does not exist.`);
          return;
        }
        const result = makeLink(run.vfs, target, targetAbs ?? linkTarget.value, itemType === 'junction' ? 'junction' : 'symlink');
        if (!result.ok) {
          fail(run, cmdlet, 'no-such-path', `Could not find a part of the path '${target}'.`);
          return;
        }
        run.vfs = result.vfs;
        const upd = updateNode(run.vfs, target, (n) => withMeta(n, { mtime: run.now }));
        if (upd.ok) run.vfs = upd.vfs;
        created.push(entryPath(run, target));
      }
      emitFs(run, { created, modified });
      const finalPath = entryPath(run, target);
      const node = entryAt(run, finalPath);
      if (node) run.out(itemTable(parentPath(finalPath, 'windows'), [node], run));
    },
  };
}

// ───────────────────────────── Copy-Item ─────────────────────────────

const copyItem: CommandDef = {
  meta: {
    name: 'Copy-Item',
    kind: 'cmdlet',
    verification: 'partial-simulation',
    aliases: ['copy', 'cp', 'cpi'],
    omitted: ['-Filter/-Include/-Exclude', '-ToSession/-FromSession', 'read-only destination files'],
  },
  pathArgs,
  run(args, run) {
    const bound = bindParams('Copy-Item', args, { named: ['Path', 'LiteralPath', 'Destination'], positional: ['Path', 'Destination'], switches: ['Recurse', 'Force', 'WhatIf', 'Confirm', 'PassThru', 'Container'] }, run);
    if (!bound.ok) return;
    const { values, switches } = bound.bound;
    const pathTok = values['Path'] ?? values['LiteralPath'];
    if (!pathTok) {
      run.unsupported('Copy-Item without -Path asks for it interactively. Give the source path.');
      return;
    }
    const sources = paths(run, 'Copy-Item', pathTok, values['LiteralPath'] !== undefined);
    if (!sources) return;
    const destAbs = values['Destination'] ? run.resolve(values['Destination']) : run.cwd;
    if (destAbs === undefined) {
      unknownDrive('Copy-Item', driveOf(values['Destination']!), run);
      return;
    }
    const recurse = switches.has('Recurse');
    const created: string[] = [];
    const modified: string[] = [];
    for (const src of sources) {
      const srcNode = targetAt(run, src);
      if (!srcNode) continue;
      const destNode = targetAt(run, destAbs);
      const finalAbs = destNode?.kind === 'dir' ? childPath(run, entryPath(run, destAbs), nameOf(run, src)) : destAbs;
      if (pathEquals(run.vfs, finalAbs, src)) {
        fail(run, 'Copy-Item', 'same-file', `Cannot overwrite the item ${src} with itself.`);
        continue;
      }
      if (srcNode.kind === 'dir' && within(run, finalAbs, src) && recurse) {
        fail(run, 'Copy-Item', 'into-itself', `Cannot copy item ${src} onto itself.`);
        continue;
      }
      const operation = srcNode.kind === 'dir' ? 'Copy Directory' : 'Copy File';
      const target = `Item: ${src} Destination: ${finalAbs}`;
      if (switches.has('WhatIf')) {
        whatIf(run, operation, target);
        continue;
      }
      if (switches.has('Confirm') && !confirmChoice(run, performMessage(operation, target))) continue;
      if (!targetAt(run, parentPath(finalAbs, 'windows'))) {
        fail(run, 'Copy-Item', 'no-such-path', `Could not find a part of the path '${finalAbs}'.`);
        continue;
      }
      const existing = targetAt(run, finalAbs);
      if (existing && existing.kind === 'dir' && srcNode.kind !== 'dir') {
        fail(run, 'Copy-Item', 'type-conflict', `Cannot overwrite the item ${finalAbs} with a file because it is a directory.`);
        continue;
      }
      if (existing && existing.kind !== 'dir' && srcNode.kind === 'dir') {
        fail(run, 'Copy-Item', 'type-conflict', `An item with the specified name ${finalAbs} already exists.`);
        continue;
      }
      if (srcNode.kind === 'dir') {
        // Without -Recurse only the folder itself is copied: an empty folder.
        const copy: VfsNode = recurse ? srcNode : { ...srcNode, children: [] };
        if (existing && existing.kind === 'dir') {
          for (const child of recurse && copy.kind === 'dir' ? copy.children : []) copyNode(run, child, childPath(run, entryPath(run, finalAbs), child.name));
          modified.push(entryPath(run, finalAbs));
        } else if (copyNode(run, copy, finalAbs)) created.push(entryPath(run, finalAbs));
        if (!recurse && srcNode.children.length > 0) run.note('Copy-Item copied only the folder itself: without -Recurse its contents stay behind.');
      } else if (copyNode(run, srcNode, existing ? entryPath(run, finalAbs) : finalAbs)) {
        (existing ? modified : created).push(entryPath(run, finalAbs));
      }
      if (switches.has('PassThru')) {
        const node = entryAt(run, finalAbs);
        if (node) run.out(itemTable(parentPath(entryPath(run, finalAbs), 'windows'), [node], run));
      }
    }
    emitFs(run, { created, modified });
  },
};

// ───────────────────────────── Move-Item ─────────────────────────────

const moveItem: CommandDef = {
  meta: { name: 'Move-Item', kind: 'cmdlet', verification: 'partial-simulation', aliases: ['move', 'mv', 'mi'], omitted: ['-Filter/-Include/-Exclude', 'moves across volumes'] },
  pathArgs,
  run(args, run) {
    const bound = bindParams('Move-Item', args, { named: ['Path', 'LiteralPath', 'Destination'], positional: ['Path', 'Destination'], switches: ['Force', 'WhatIf', 'Confirm', 'PassThru'] }, run);
    if (!bound.ok) return;
    const { values, switches } = bound.bound;
    const pathTok = values['Path'] ?? values['LiteralPath'];
    if (!pathTok) {
      run.unsupported('Move-Item without -Path asks for it interactively. Give the source path.');
      return;
    }
    const sources = paths(run, 'Move-Item', pathTok, values['LiteralPath'] !== undefined);
    if (!sources) return;
    const destAbs = values['Destination'] ? run.resolve(values['Destination']) : run.cwd;
    if (destAbs === undefined) {
      unknownDrive('Move-Item', driveOf(values['Destination']!), run);
      return;
    }
    const moved: { from: string; to: string }[] = [];
    const modified: string[] = [];
    for (const src of sources) {
      const srcNode = entryAt(run, src);
      if (!srcNode) continue;
      const destNode = targetAt(run, destAbs);
      const finalAbs = destNode?.kind === 'dir' && !pathEquals(run.vfs, destAbs, src) ? childPath(run, entryPath(run, destAbs), nameOf(run, src)) : destAbs;
      if (srcNode.kind === 'dir' && within(run, finalAbs, src) && !pathEquals(run.vfs, finalAbs, src)) {
        fail(run, 'Move-Item', 'into-itself', `Destination path cannot be a subdirectory of the source: ${finalAbs}.`);
        continue;
      }
      const operation = srcNode.kind === 'dir' ? 'Move Directory' : 'Move File';
      const target = `Item: ${src} Destination: ${finalAbs}`;
      if (switches.has('WhatIf')) {
        whatIf(run, operation, target);
        continue;
      }
      if (switches.has('Confirm') && !confirmChoice(run, performMessage(operation, target))) continue;
      const existing = entryAt(run, finalAbs);
      if (existing && !pathEquals(run.vfs, entryPath(run, finalAbs), src)) {
        if (!switches.has('Force') || existing.kind === 'dir') {
          fail(run, 'Move-Item', 'already-exists', 'Cannot create a file when that file already exists.');
          continue;
        }
        modified.push(entryPath(run, finalAbs));
      }
      if (!targetAt(run, parentPath(finalAbs, 'windows'))) {
        fail(run, 'Move-Item', 'no-such-path', 'Could not find a part of the path.');
        continue;
      }
      const to = existing ? entryPath(run, finalAbs) : finalAbs;
      if (moveNode(run, src, to)) moved.push({ from: src, to: entryPath(run, to) });
    }
    emitFs(run, { moved, modified });
  },
};

// ───────────────────────────── Rename-Item ─────────────────────────────

const renameItem: CommandDef = {
  meta: { name: 'Rename-Item', kind: 'cmdlet', verification: 'partial-simulation', aliases: ['ren', 'rni'], omitted: ['renaming through the pipeline with a script block'] },
  pathArgs: (args) => pathArgs(args).slice(0, 1),
  run(args, run) {
    const bound = bindParams('Rename-Item', args, { named: ['Path', 'LiteralPath', 'NewName'], positional: ['Path', 'NewName'], switches: ['Force', 'WhatIf', 'Confirm', 'PassThru'] }, run);
    if (!bound.ok) return;
    const { values, switches } = bound.bound;
    const pathTok = values['Path'] ?? values['LiteralPath'];
    const newName = values['NewName'];
    if (!pathTok || !newName) {
      run.unsupported('Rename-Item without -Path and -NewName asks for them interactively. Give both.');
      return;
    }
    const abs = run.resolve(pathTok);
    if (abs === undefined) {
      unknownDrive('Rename-Item', driveOf(pathTok), run);
      return;
    }
    const node = entryAt(run, abs);
    if (!node) {
      fail(run, 'Rename-Item', 'no-such-path', `Cannot rename because item at '${abs}' does not exist.`);
      return;
    }
    const src = entryPath(run, abs);
    const parent = parentPath(src, 'windows');
    let finalAbs: string;
    if (/[\\/]/.test(newName.value)) {
      const resolved = run.resolve(newName);
      if (resolved === undefined || !pathEquals(run.vfs, parentPath(resolved, 'windows'), parent)) {
        fail(run, 'Rename-Item', 'usage', 'Cannot rename the specified target, because it represents a path or device name.');
        return;
      }
      finalAbs = resolved;
    } else finalAbs = childPath(run, parent, newName.value);
    const operation = node.kind === 'dir' ? 'Rename Directory' : 'Rename File';
    const target = `Item: ${src} Destination: ${finalAbs}`;
    if (switches.has('WhatIf')) {
      whatIf(run, operation, target);
      return;
    }
    if (switches.has('Confirm') && !confirmChoice(run, performMessage(operation, target))) return;
    const existing = entryAt(run, finalAbs);
    const caseOnly = existing && pathEquals(run.vfs, entryPath(run, finalAbs), src);
    if (existing && !caseOnly) {
      fail(run, 'Rename-Item', 'already-exists', 'Cannot create a file when that file already exists.');
      return;
    }
    if (moveNode(run, src, finalAbs)) emitFs(run, { moved: [{ from: src, to: entryPath(run, finalAbs) }] });
  },
};

// ───────────────────────────── Remove-Item ─────────────────────────────

const removeItem: CommandDef = {
  meta: {
    name: 'Remove-Item',
    kind: 'cmdlet',
    verification: 'partial-simulation',
    aliases: ['del', 'erase', 'rd', 'ri', 'rm', 'rmdir'],
    omitted: ['-Filter/-Include/-Exclude', 'hidden and system items found by wildcards', 'the Recycle Bin (Remove-Item deletes permanently, as here)'],
  },
  pathArgs,
  run(args, run) {
    const bound = bindParams('Remove-Item', args, { named: ['Path', 'LiteralPath', 'Filter', 'Include', 'Exclude', 'Stream'], positional: ['Path'], switches: ['Recurse', 'Force', 'WhatIf', 'Confirm'] }, run);
    if (!bound.ok) return;
    const { values, switches } = bound.bound;
    if (values['Filter'] || values['Include'] || values['Exclude'] || values['Stream']) {
      run.unsupported('Remove-Item -Filter/-Include/-Exclude/-Stream are not simulated; give the path (wildcards work in -Path).');
      return;
    }
    const pathTok = values['Path'] ?? values['LiteralPath'];
    if (!pathTok) {
      run.unsupported('Remove-Item without -Path asks for it interactively. Give the path.');
      return;
    }
    const targets = paths(run, 'Remove-Item', pathTok, values['LiteralPath'] !== undefined);
    if (!targets) return;
    const removed: string[] = [];
    let yesToAll = false;
    for (const abs of targets) {
      const node = entryAt(run, abs);
      if (!node) continue;
      const operation = node.kind === 'dir' ? 'Remove Directory' : 'Remove File';
      if (switches.has('WhatIf')) {
        whatIf(run, operation, abs);
        continue;
      }
      if (switches.has('Confirm') && !yesToAll) {
        run.out(`\nConfirm\n${performMessage(operation, abs)}\n`);
        const answer = run.ask(CHOICES).trim().toLowerCase();
        if (answer === 'a') yesToAll = true;
        else if (!(answer === '' || answer === 'y')) continue;
      }
      if (node.kind === 'dir' && node.children.length > 0 && !switches.has('Recurse')) {
        const ok = confirmChoice(run, `The item at ${abs} has children and the Recurse parameter was not specified. If you continue, all children will be removed with the item. Are you sure you want to continue?`);
        if (!ok) continue;
      }
      if (node.kind === 'file' && (node.meta?.attributes ?? '').includes('R') && !switches.has('Force')) {
        fail(run, 'Remove-Item', 'permission-denied', `Cannot remove item ${abs}: You do not have sufficient access rights to perform this operation.`);
        continue;
      }
      if (pathEquals(run.vfs, run.cwd, abs) || within(run, run.cwd, abs)) {
        fail(run, 'Remove-Item', 'permission-denied', `Cannot remove item ${abs}: The process cannot access the file '${abs}' because it is being used by another process.`);
        continue;
      }
      if (removeEntry(run, abs)) removed.push(abs);
    }
    emitFs(run, { removed });
  },
};

export function filesPwsh(): { cmdlets: Record<string, CommandDef>; aliases: Record<string, string>; help: Record<string, { synopsis: string; syntax: string }>; modules: Record<string, string> } {
  return {
    cmdlets: {
      'new-item': newItemFactory(false),
      mkdir: newItemFactory(true),
      'copy-item': copyItem,
      'move-item': moveItem,
      'rename-item': renameItem,
      'remove-item': removeItem,
    },
    aliases: {
      ni: 'New-Item',
      md: 'mkdir',
      copy: 'Copy-Item',
      cp: 'Copy-Item',
      cpi: 'Copy-Item',
      move: 'Move-Item',
      mv: 'Move-Item',
      mi: 'Move-Item',
      ren: 'Rename-Item',
      rni: 'Rename-Item',
      del: 'Remove-Item',
      erase: 'Remove-Item',
      rd: 'Remove-Item',
      ri: 'Remove-Item',
      rm: 'Remove-Item',
      rmdir: 'Remove-Item',
    },
    help: {
      'New-Item': { synopsis: 'Creates a new item.', syntax: 'New-Item [-Path] <String[]> [-ItemType <String>] [-Value <Object>] [-Force] [-WhatIf] [-Confirm] [<CommonParameters>]' },
      'Copy-Item': { synopsis: 'Copies an item from one location to another.', syntax: 'Copy-Item [-Path] <String[]> [[-Destination] <String>] [-Recurse] [-Force] [-PassThru] [-WhatIf] [-Confirm] [<CommonParameters>]' },
      'Move-Item': { synopsis: 'Moves an item from one location to another.', syntax: 'Move-Item [-Path] <String[]> [[-Destination] <String>] [-Force] [-PassThru] [-WhatIf] [-Confirm] [<CommonParameters>]' },
      'Rename-Item': { synopsis: 'Renames an item in a PowerShell provider namespace.', syntax: 'Rename-Item [-Path] <String> [-NewName] <String> [-Force] [-PassThru] [-WhatIf] [-Confirm] [<CommonParameters>]' },
      'Remove-Item': { synopsis: 'Deletes the specified items.', syntax: 'Remove-Item [-Path] <String[]> [-Recurse] [-Force] [-WhatIf] [-Confirm] [<CommonParameters>]' },
    },
    modules: { 'New-Item': 'Microsoft.PowerShell.Management', 'Copy-Item': 'Microsoft.PowerShell.Management', 'Move-Item': 'Microsoft.PowerShell.Management', 'Rename-Item': 'Microsoft.PowerShell.Management', 'Remove-Item': 'Microsoft.PowerShell.Management' },
  };
}
