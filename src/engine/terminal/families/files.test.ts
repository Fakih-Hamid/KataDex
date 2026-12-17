import { describe, expect, it } from 'vitest';
import { createSession, submit } from '../session.ts';
import type { ShellProfileId, TerminalEvent, TerminalState } from '../types.ts';
import { lookup, lookupNoFollow } from '../vfs.ts';
import { FAMILIES, familyCollisions, familyForSkill } from './index.ts';

function lab(profile: ShellProfileId): TerminalState {
  return createSession(profile, 'files-lab', { cwd: '~' });
}

/** Run lines and return stdout+stderr text of the last line plus all events. */
function run(state: TerminalState, ...lines: string[]): { state: TerminalState; out: string; events: TerminalEvent[] } {
  let out = '';
  const events: TerminalEvent[] = [];
  for (const line of lines) {
    const r = submit(state, line);
    state = r.state;
    events.push(...r.events);
    out = r.events.map((e) => (e.type === 'output' ? e.text : e.type === 'question' ? e.text : '')).join('');
  }
  return { state, out, events };
}

const exists = (s: TerminalState, p: string) => lookupNoFollow(s.vfs, p) !== undefined;
const content = (s: TerminalState, p: string) => {
  const n = lookup(s.vfs, p)?.node;
  return n?.kind === 'file' ? n.content : undefined;
};

describe('family registry', () => {
  it('registers every family with no command collisions', () => {
    expect(FAMILIES.map((f) => f.id)).toEqual(['core', 'files', 'text', 'shell', 'system', 'network', 'tools']);
    expect(familyCollisions()).toEqual([]);
    expect(familyForSkill('terminal.files.copy')?.id).toBe('files');
    expect(familyForSkill('terminal.git.commit')?.id).toBe('tools');
    expect(familyForSkill('terminal.nav.parent')).toBeUndefined();
  });
});

describe('files family: GNU (bash)', () => {
  it('cp without -r omits a folder, rmdir refuses non-empty, rm refuses a folder', () => {
    expect(run(lab('linux-bash'), 'cp project x').out).toBe("cp: -r not specified; omitting directory 'project'\n");
    expect(run(lab('linux-bash'), 'rmdir build').out).toBe("rmdir: failed to remove 'build': Directory not empty\n");
    expect(run(lab('linux-bash'), 'rm build').out).toBe("rm: cannot remove 'build': Is a directory\n");
    expect(run(lab('linux-bash'), 'mkdir a/b').out).toBe("mkdir: cannot create directory 'a/b': No such file or directory\n");
  });

  it('mv silently overwrites; mv -i asks and n keeps the target', () => {
    const silent = run(lab('linux-bash'), 'mv draft.txt archive/');
    expect(silent.out).toBe('');
    expect(content(silent.state, '/home/user/archive/draft.txt')).toBe('Draft v2\n');
    const asked = run(lab('linux-bash'), 'mv -i draft.txt archive/');
    expect(asked.out).toBe("mv: overwrite 'archive/draft.txt'? ");
    const kept = run(asked.state, 'n');
    expect(content(kept.state, '/home/user/archive/draft.txt')).toBe('Draft v1 (archived)\n');
    expect(exists(kept.state, '/home/user/draft.txt')).toBe(true);
  });

  it('cp -r copies a tree and emits fs-changed', () => {
    const r = run(lab('linux-bash'), 'cp -rv project copy');
    expect(r.out).toContain("'project' -> 'copy'");
    expect(exists(r.state, '/home/user/copy/src/utils/format.js')).toBe(true);
    const fs = r.events.find((e) => e.type === 'fs-changed');
    expect(fs && fs.type === 'fs-changed' && fs.created).toContain('/home/user/copy');
  });

  it('rm -r removes a tree; touch on an existing file changes metadata only', () => {
    const r = run(lab('linux-bash'), 'rm -r build');
    expect(exists(r.state, '/home/user/build')).toBe(false);
    const t = run(lab('linux-bash'), 'touch report.txt');
    expect(t.events.some((e) => e.type === 'meta-changed')).toBe(true);
    expect(t.events.some((e) => e.type === 'fs-changed')).toBe(false);
  });

  it('ln -s makes a link; ln -sfn replaces it without following', () => {
    const r = run(createSession('linux-bash', 'files-links', { cwd: '~' }), 'ln -sfn projects/site current');
    const link = lookupNoFollow(r.state.vfs, '/home/user/current')?.node;
    expect(link?.kind === 'link' && link.target).toBe('projects/site');
    expect(exists(r.state, '/home/user/projects/old-site/site')).toBe(false);
  });
});

describe('files family: BSD (zsh)', () => {
  it('uses BSD wording and the BSD overwrite prompt', () => {
    expect(run(lab('macos-zsh'), 'cp project x').out).toBe('cp: project is a directory (not copied).\n');
    expect(run(lab('macos-zsh'), 'rmdir build').out).toBe('rmdir: build: Directory not empty\n');
    expect(run(lab('macos-zsh'), 'rm build').out).toBe('rm: build: is a directory\n');
    const asked = run(lab('macos-zsh'), 'cp -i notes.txt backup/');
    expect(asked.out).toBe('overwrite backup/notes.txt? (y/n [n]) ');
    expect(run(asked.state, 'n').out).toBe('not overwritten\n');
  });
});

describe('files family: cmd.exe', () => {
  it('copy, rd, del, move and ren wording', () => {
    expect(run(lab('windows-cmd'), 'rd build').out.trimEnd()).toBe('The directory is not empty.');
    expect(run(lab('windows-cmd'), 'del nope.txt').out.trimEnd()).toBe('Could Not Find C:\\Users\\user\\nope.txt');
    expect(run(lab('windows-cmd'), 'copy report.txt backup').out.trimEnd()).toBe('        1 file(s) copied.');
    const asked = run(lab('windows-cmd'), 'move draft.txt archive');
    expect(asked.out).toBe('Overwrite C:\\Users\\user\\archive\\draft.txt? (Yes/No/All): ');
    expect(run(asked.state, 'n').out).toContain('0 file(s) moved.');
    expect(run(lab('windows-cmd'), 'ren notes.txt a b').out.trimEnd()).toBe('The syntax of the command is incorrect.');
  });

  it('rd /s asks, mklink /d creates a link shown by dir', () => {
    const asked = run(lab('windows-cmd'), 'rd /s build');
    expect(asked.out).toBe('build, Are you sure (Y/N)? ');
    expect(exists(run(asked.state, 'y').state, 'C:\\Users\\user\\build')).toBe(false);
    const linked = run(lab('windows-cmd'), 'mklink /d s C:\\Users\\user\\projects\\site');
    expect(linked.out.trimEnd()).toBe('symbolic link created for s <<===>> C:\\Users\\user\\projects\\site');
    expect(run(linked.state, 'dir').out).toContain('<SYMLINKD>     s [C:\\Users\\user\\projects\\site]');
  });
});

describe('files family: PowerShell', () => {
  it('Move-Item refuses to overwrite; Remove-Item on a folder with children asks', () => {
    expect(run(lab('windows-pwsh'), 'Move-Item draft.txt archive').out).toBe('Move-Item: Cannot create a file when that file already exists.\n');
    const asked = run(lab('windows-pwsh'), 'Remove-Item build');
    expect(asked.out).toContain('has children and the Recurse parameter was not specified');
    expect(asked.out).toContain('[Y] Yes  [A] Yes to All  [N] No  [L] No to All  [S] Suspend  [?] Help (default is "Y"): ');
    expect(exists(run(asked.state, 'n').state, 'C:\\Users\\user\\build')).toBe(true);
  });

  it('Rename-Item with an unquoted space reports the extra positional argument', () => {
    expect(run(lab('windows-pwsh'), 'Rename-Item notes.txt a b').out).toBe("Rename-Item: A positional parameter cannot be found that accepts argument 'b'.\n");
  });

  it('Copy-Item -Recurse copies a tree; New-Item SymbolicLink shows the l mode', () => {
    const r = run(lab('windows-pwsh'), 'Copy-Item project dest -Recurse');
    expect(exists(r.state, 'C:\\Users\\user\\dest\\src\\utils\\format.js')).toBe(true);
    const l = run(lab('windows-pwsh'), 'New-Item -ItemType SymbolicLink -Path s -Target C:\\Users\\user\\projects\\site');
    expect(l.out).toMatch(/^l----\s+6\/15\/2025\s+9:00 AM\s+s -> C:\\Users\\user\\projects\\site$/m);
  });
});
