/**
 * Ranking guard on the real catalogue: everyday phrasings must land on the right entry first.
 * If content changes make one of these drift, fix the intents rather than the expectation.
 */
import { describe, expect, it } from 'vitest';
import { allSkills } from '@/content/catalog';
import { buildIndex } from './index.ts';
import { search } from './search.ts';
import type { ProfileId } from '../shared/types.ts';

const index = buildIndex(allSkills);
const cases: ReadonlyArray<readonly [string, ProfileId, string]> = [
  ['where am i', 'linux-bash', 'terminal.nav.where-am-i'],
  ['where am i', 'macos', 'terminal.nav.where-am-i'],
  ['go up one folder', 'linux-bash', 'terminal.nav.parent'],
  ['delete a folder', 'linux-bash', 'terminal.files.delete-folder'],
  ['supprimer un dossier', 'linux-bash', 'terminal.files.delete-folder'],
  ['copy a file', 'windows-pwsh', 'terminal.files.copy'],
  ['copy in the terminal', 'macos', 'keyboard.clipboard.copy-vs-interrupt'],
  ['find a file', 'linux-bash', 'terminal.find.by-name'],
  ['find text in files', 'linux-bash', 'terminal.search.recursive'],
  ['what is eating my disk', 'linux-bash', 'terminal.disk.usage'],
  ['kill a process', 'windows-cmd', 'terminal.proc.kill'],
  ['voir les processus', 'linux-bash', 'terminal.proc.list'],
  ['ssh into a server', 'linux-bash', 'terminal.ssh.connect'],
  ['git push', 'linux-bash', 'terminal.git.push'],
  ['tail -f', 'linux-bash', 'terminal.read.follow'],
  ['how to exit vim', 'linux-bash', 'keyboard.vim.quit'],
  ['quitter vim sans enregistrer', 'macos', 'keyboard.vim.quit-discard'],
  ['command palette', 'windows11', 'keyboard.code.command-palette'],
  ['rename a function everywhere', 'macos', 'keyboard.code.rename-symbol'],
  ['detach tmux', 'linux-bash', 'keyboard.tmux.detach-attach'],
  ['open devtools', 'gnome', 'keyboard.devtools.open'],
  ['reload without cache', 'windows11', 'keyboard.devtools.hard-reload'],
  ['move line up', 'kde', 'keyboard.code.move-line'],
  ['reopen closed tab', 'windows11', 'keyboard.browser.reopen-closed-tab'],
  ['my window is off the screen', 'macos', 'trackpad.windows.recover-offscreen'],
];

describe('catalogue ranking', () => {
  for (const [q, profile, expected] of cases) {
    it(`"${q}" on ${profile} → ${expected}`, () => {
      expect(search(index, q, { profile }).results[0]?.skillId).toBe(expected);
    });
  }
  it('an unrelated request returns nothing instead of a wrong guess', () => {
    expect(search(index, 'make coffee', { profile: 'linux-bash' }).results).toHaveLength(0);
  });
});
