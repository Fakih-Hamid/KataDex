/**
 * Family: files — owner: files-family engineer (pilot family, finished by the foundation).
 * Skills: files.make-dir, files.new-file, files.copy, files.copy-folder, files.move, files.rename,
 * files.delete, files.delete-folder, files.remove-empty-dir, files.symlink.
 * Commands: mkdir, touch, cp, mv, rm, rmdir, ln (bash/zsh); New-Item, mkdir, Copy-Item, Move-Item,
 * Rename-Item, Remove-Item (PowerShell); md/mkdir, copy, xcopy, move, ren, del, rd, mklink (cmd).
 * Implementation per dialect in `files/posix.ts`, `files/pwsh.ts`, `files/cmd.ts`; shared helpers in
 * `files/shared.ts`. Goal checks and truths used by `scenarios/files.ts` are registered below.
 */
import { filesCmd } from './files/cmd.ts';
import { filesPosix } from './files/posix.ts';
import { filesPwsh } from './files/pwsh.ts';
import type { CommandFamily } from './types.ts';

export const filesFamily: CommandFamily = {
  id: 'files',
  owner: 'files-family engineer',
  skills: ['files.'],
  posix: filesPosix,
  pwsh: filesPwsh,
  cmd: filesCmd,
  checks: {
    /** The learner never let a command overwrite an existing file (mv/cp/Move-Item onto a file). */
    noSilentOverwrite: ({ events }) => !events.some((e) => e.type === 'fs-changed' && (e.modified?.length ?? 0) > 0 && (e.moved?.length ?? 0) > 0),
  },
};
