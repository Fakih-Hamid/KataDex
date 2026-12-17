/**
 * Family: tools — owner: tools-family engineer.
 * Skills: git.*, pkg.*, docker.*, archive.*, backup.* (version control, package managers, containers,
 * archives, backups). Implementation per program in `tools/*.ts`; goal checks and truths used by
 * `scenarios/tools/*.ts` in `tools/checks.ts`.
 */
import { ARCHIVE_CHECKS, ARCHIVE_TRUTHS, DOCKER_CHECKS, DOCKER_TRUTHS, GIT_CHECKS, GIT_TRUTHS, PKG_CHECKS, PKG_TRUTHS, ranTool } from './tools/checks.ts';
import { archiveCmd, archivePosix, archivePwsh } from './tools/archive.ts';
import { backupPosix, backupWindows } from './tools/backup.ts';
import { dockerCommand } from './tools/docker.ts';
import { gitCommand } from './tools/git.ts';
import { pkgCmd, pkgPosix, pkgPwsh } from './tools/pkg.ts';
import type { CommandFamily } from './types.ts';

export const toolsFamily: CommandFamily = {
  id: 'tools',
  owner: 'tools-family engineer',
  skills: ['git.', 'pkg.', 'docker.', 'archive.', 'backup.'],
  posix: (flavor) => ({ git: gitCommand(), docker: dockerCommand(), ...pkgPosix(flavor), ...archivePosix(flavor.userland === 'gnu'), ...backupPosix(flavor.userland === 'gnu') }),
  pwsh: () => ({ cmdlets: { git: gitCommand(), 'git.exe': gitCommand(), docker: dockerCommand(), 'docker.exe': dockerCommand(), ...pkgPwsh(), ...archivePwsh(), ...backupWindows() },
    modules: { 'Compress-Archive': 'Microsoft.PowerShell.Archive', 'Expand-Archive': 'Microsoft.PowerShell.Archive' } }),
  cmd: () => ({ git: gitCommand(), 'git.exe': gitCommand(), docker: dockerCommand(), 'docker.exe': dockerCommand(), ...pkgCmd(), ...archiveCmd(), ...backupWindows() }),
  checks: { ranTool, ...GIT_CHECKS, ...PKG_CHECKS, ...DOCKER_CHECKS, ...ARCHIVE_CHECKS },
  truths: { ...GIT_TRUTHS, ...PKG_TRUTHS, ...DOCKER_TRUTHS, ...ARCHIVE_TRUTHS },
};
