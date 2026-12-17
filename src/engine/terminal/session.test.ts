import { describe, expect, it } from 'vitest';
import { SHELL_PROFILES } from '../shared/types.ts';
import { homeRelative } from './fixtures.ts';
import { canonicalCwd, createSession, historyDown, historyUp, previewPaths, renderPrompt, submit, transcript } from './session.ts';
import type { ShellProfileId, TerminalEvent, TerminalState } from './types.ts';

function run(state: TerminalState, ...lines: string[]): { state: TerminalState; events: TerminalEvent[] } {
  let s = state;
  const events: TerminalEvent[] = [];
  for (const line of lines) {
    const r = submit(s, line);
    s = r.state;
    events.push(...r.events);
  }
  return { state: s, events };
}

const stdout = (events: readonly TerminalEvent[]) => events.filter((e) => e.type === 'output' && e.stream === 'stdout').map((e) => (e.type === 'output' ? e.text : '')).join('');
const stderr = (events: readonly TerminalEvent[]) => events.filter((e) => e.type === 'output' && e.stream === 'stderr').map((e) => (e.type === 'output' ? e.text : '')).join('');
const exitStatus = (events: readonly TerminalEvent[]) => events.filter((e): e is Extract<TerminalEvent, { type: 'exit' }> => e.type === 'exit').pop()?.status;

describe('session · createSession', () => {
  it('starts in Documents by default on every profile with the right prompt', () => {
    const prompts: Record<ShellProfileId, string> = {
      'linux-bash': '/home/user/Documents$ ',
      'macos-zsh': 'user@lab Documents % ',
      'windows-cmd': 'C:\\Users\\user\\Documents>',
      'windows-pwsh': 'PS C:\\Users\\user\\Documents> ',
    };
    for (const profile of SHELL_PROFILES) {
      const s = createSession(profile, 'home-basic');
      expect(renderPrompt(s)).toBe(prompts[profile]);
      expect(transcript(s)).toEqual([{ kind: 'prompt', text: prompts[profile] }]);
    }
  });

  it('rejects an unknown fixture or a missing start directory', () => {
    expect(() => createSession('linux-bash', 'nope')).toThrow(/Unknown fixture/);
    expect(() => createSession('linux-bash', 'home-basic', { cwd: '~/Reports' })).toThrow(/does not exist/);
  });
});

describe('session · bare cd on all profiles (spot the difference)', () => {
  it('goes home in bash, zsh and PowerShell 7', () => {
    for (const profile of ['linux-bash', 'macos-zsh', 'windows-pwsh'] as const) {
      const { state, events } = run(createSession(profile, 'home-basic', { cwd: '~/Photos' }), 'cd');
      expect(canonicalCwd(state)).toBe(homeRelative(profile, '~'));
      expect(stdout(events)).toBe('');
      expect(events.some((e) => e.type === 'cwd-changed')).toBe(true);
    }
  });

  it('prints the current directory and stays in cmd.exe', () => {
    const { state, events } = run(createSession('windows-cmd', 'home-basic', { cwd: '~/Photos' }), 'cd');
    expect(canonicalCwd(state)).toBe('C:\\Users\\user\\Photos');
    expect(stdout(events)).toBe('C:\\Users\\user\\Photos\n\n');
    expect(events).toContainEqual({ type: 'location-shown', path: 'C:\\Users\\user\\Photos' });
    expect(events.some((e) => e.type === 'cwd-changed')).toBe(false);
  });
});

describe('session · unknown paths leave the directory unchanged', () => {
  const expected: Record<ShellProfileId, string> = {
    'linux-bash': 'bash: cd: Nope: No such file or directory\n',
    'macos-zsh': 'cd: no such file or directory: Nope\n',
    'windows-cmd': 'The system cannot find the path specified.\n',
    'windows-pwsh': "Set-Location: Cannot find path 'C:\\Users\\user\\Documents\\Nope' because it does not exist.\n",
  };
  it.each(SHELL_PROFILES)('%s', (profile) => {
    const start = createSession(profile, 'home-basic');
    const { state, events } = run(start, 'cd Nope');
    expect(stderr(events)).toBe(expected[profile]);
    expect(state.cwd).toBe(start.cwd);
    expect(events.find((e) => e.type === 'cwd-unchanged')).toMatchObject({ attempted: 'Nope' });
    expect(events.some((e) => e.type === 'cwd-changed')).toBe(false);
    expect(exitStatus(events)).toBe(1);
    // The failed command stays in the transcript and in history, and the next line can be corrected.
    expect(transcript(state).some((l) => l.kind === 'input' && l.text === 'cd Nope')).toBe(true);
    expect(state.history).toEqual(['cd Nope']);
    const fixed = run(state, 'cd ..');
    expect(canonicalCwd(fixed.state)).toBe(homeRelative(profile, '~'));
  });

  it('cd to a file is refused with the shell-specific wording', () => {
    expect(stderr(run(createSession('linux-bash', 'home-basic'), 'cd notes.txt').events)).toBe('bash: cd: notes.txt: Not a directory\n');
    expect(stderr(run(createSession('macos-zsh', 'home-basic'), 'cd notes.txt').events)).toBe('cd: not a directory: notes.txt\n');
    expect(stderr(run(createSession('windows-cmd', 'home-basic'), 'cd notes.txt').events)).toBe('The directory name is invalid.\n');
  });
});

describe('session · unknown commands', () => {
  it('uses each shell wording and exit status', () => {
    expect(run(createSession('linux-bash', 'home-basic'), 'foo').events).toContainEqual({ type: 'output', stream: 'stderr', text: 'bash: foo: command not found\n' });
    expect(exitStatus(run(createSession('linux-bash', 'home-basic'), 'foo').events)).toBe(127);
    expect(stderr(run(createSession('macos-zsh', 'home-basic'), 'foo').events)).toBe('zsh: command not found: foo\n');
    expect(stderr(run(createSession('windows-cmd', 'home-basic'), 'foo').events)).toBe("'foo' is not recognized as an internal or external command,\noperable program or batch file.\n");
    expect(exitStatus(run(createSession('windows-cmd', 'home-basic'), 'foo').events)).toBe(9009);
    expect(stderr(run(createSession('windows-pwsh', 'home-basic'), 'foo').events)).toBe(
      "foo: The term 'foo' is not recognized as a name of a cmdlet, function, script file, or executable program.\nCheck the spelling of the name, or if a path was included, verify that the path is correct and try again.\n",
    );
  });

  it('cd.. without a space is command-not-found on bash, zsh and PowerShell but accepted by cmd.exe', () => {
    for (const profile of ['linux-bash', 'macos-zsh', 'windows-pwsh'] as const) {
      const { state, events } = run(createSession(profile, 'home-basic'), 'cd..');
      expect(events.some((e) => e.type === 'error' && e.code === 'command-not-found')).toBe(true);
      expect(canonicalCwd(state)).toBe(homeRelative(profile, '~/Documents'));
    }
    const cmd = run(createSession('windows-cmd', 'home-basic'), 'cd..');
    expect(canonicalCwd(cmd.state)).toBe('C:\\Users\\user');
    expect(run(createSession('windows-cmd', 'home-basic'), 'cd\\').state.cwd).toBe('C:\\');
  });
});

describe('session · PowerShell alias resolution', () => {
  it.each([
    ['cd ..', 'C:\\Users\\user'],
    ['chdir ..', 'C:\\Users\\user'],
    ['sl ..', 'C:\\Users\\user'],
    ['SET-LOCATION ..', 'C:\\Users\\user'],
    ['set-location -Path ..', 'C:\\Users\\user'],
  ])('%s moves like Set-Location', (line, cwd) => {
    expect(run(createSession('windows-pwsh', 'home-basic'), line).state.cwd).toBe(cwd);
  });

  it('pwd and gl print the Get-Location table; ls, dir and gci print the item table; cat, type and gc print the file', () => {
    const s = createSession('windows-pwsh', 'home-basic');
    for (const line of ['pwd', 'gl', 'Get-Location']) expect(stdout(run(s, line).events)).toBe('\nPath\n----\nC:\\Users\\user\\Documents\n\n');
    for (const line of ['ls', 'dir', 'gci', 'Get-ChildItem']) expect(stdout(run(s, line).events)).toContain('-a---          6/15/2025   9:00 AM             40 notes.txt\n');
    for (const line of ['cat notes.txt', 'type notes.txt', 'gc notes.txt']) expect(stdout(run(s, line).events)).toBe('Meeting notes\n- buy milk\n- call the lab\n');
    for (const line of ['cls', 'clear', 'Clear-Host']) expect(run(s, line).events.some((e) => e.type === 'cleared')).toBe(true);
  });

  it('Get-Alias and Get-Command explain the alias', () => {
    expect(stdout(run(createSession('windows-pwsh', 'home-basic'), 'Get-Alias cd').events)).toContain('Alias           cd -> Set-Location\n');
    expect(stdout(run(createSession('windows-pwsh', 'home-basic'), 'Get-Command pwd').events)).toContain('Alias           pwd -> Get-Location\n');
    expect(stdout(run(createSession('windows-pwsh', 'home-basic'), 'Get-Command Set-Location').events)).toContain('Cmdlet          Set-Location');
  });

  it('bash does not know PowerShell aliases and zsh does not know bash help', () => {
    expect(stderr(run(createSession('linux-bash', 'home-basic'), 'sl ..').events)).toBe('bash: sl: command not found\n');
    expect(stderr(run(createSession('linux-bash', 'home-basic'), 'Get-Location').events)).toBe('bash: Get-Location: command not found\n');
    expect(stderr(run(createSession('macos-zsh', 'home-basic'), 'help').events)).toBe('zsh: command not found: help\n');
    expect(stdout(run(createSession('linux-bash', 'home-basic'), 'help').events)).toMatch(/^GNU bash, version/);
  });
});

describe('session · spaces in names', () => {
  it('quotes and backslash escapes reach "My notes" on bash and zsh', () => {
    for (const profile of ['linux-bash', 'macos-zsh'] as const) {
      for (const line of ["cd 'My notes'", 'cd "My notes"', 'cd My\\ notes', 'cd ~/"My notes"']) {
        const { state } = run(createSession(profile, 'home-variant', { cwd: '~' }), line);
        expect(canonicalCwd(state), `${profile}: ${line}`).toBe(homeRelative(profile, '~/My notes'));
      }
      const unquoted = run(createSession(profile, 'home-variant', { cwd: '~' }), 'cd My notes');
      expect(unquoted.events.some((e) => e.type === 'error' && e.code === 'too-many-arguments')).toBe(true);
      expect(canonicalCwd(unquoted.state)).toBe(homeRelative(profile, '~'));
    }
  });

  it('cmd.exe accepts quoted and unquoted forms; PowerShell needs quotes', () => {
    expect(run(createSession('windows-cmd', 'home-variant', { cwd: '~' }), 'cd "My notes"').state.cwd).toBe('C:\\Users\\user\\My notes');
    expect(run(createSession('windows-cmd', 'home-variant', { cwd: '~' }), 'cd My notes').state.cwd).toBe('C:\\Users\\user\\My notes');
    expect(run(createSession('windows-pwsh', 'home-variant', { cwd: '~' }), "Set-Location 'My notes'").state.cwd).toBe('C:\\Users\\user\\My notes');
    const bare = run(createSession('windows-pwsh', 'home-variant', { cwd: '~' }), 'Set-Location My notes');
    expect(stderr(bare.events)).toBe("Set-Location: A positional parameter cannot be found that accepts argument 'notes'.\n");
    expect(bare.state.cwd).toBe('C:\\Users\\user');
  });

  it('prompts print the space as is', () => {
    expect(renderPrompt(run(createSession('linux-bash', 'home-variant', { cwd: '~' }), "cd 'My notes'").state)).toBe('/home/user/My notes$ ');
    expect(renderPrompt(run(createSession('macos-zsh', 'home-variant', { cwd: '~' }), "cd 'My notes'").state)).toBe('user@lab My notes % ');
    expect(renderPrompt(run(createSession('windows-cmd', 'home-variant', { cwd: '~' }), 'cd "My notes"').state)).toBe('C:\\Users\\user\\My notes>');
  });
});

describe('session · case rules and separators', () => {
  it('Linux is case-sensitive', () => {
    const { state, events } = run(createSession('linux-bash', 'home-basic', { cwd: '~' }), 'cd documents');
    expect(stderr(events)).toBe('bash: cd: documents: No such file or directory\n');
    expect(state.cwd).toBe('/home/user');
  });

  it('macOS and Windows accept any case and keep the typed case in the prompt while the tree keeps its own', () => {
    const mac = run(createSession('macos-zsh', 'home-basic', { cwd: '~' }), 'cd documents');
    expect(mac.state.cwd).toBe('/Users/user/documents');
    expect(canonicalCwd(mac.state)).toBe('/Users/user/Documents');
    expect(mac.events).toContainEqual({ type: 'cwd-changed', from: '/Users/user', to: '/Users/user/Documents' });
    const win = run(createSession('windows-pwsh', 'home-basic', { cwd: '~' }), 'CD DOCUMENTS');
    expect(canonicalCwd(win.state)).toBe('C:\\Users\\user\\Documents');
    expect(renderPrompt(win.state)).toBe('PS C:\\Users\\user\\DOCUMENTS> ');
  });

  it('Windows accepts forward slashes, trailing separators and dot segments', () => {
    const s = createSession('windows-cmd', 'home-basic', { cwd: '~/Photos' });
    expect(run(s, 'cd ../Documents').state.cwd).toBe('C:\\Users\\user\\Documents');
    expect(run(s, 'cd ..\\Documents\\').state.cwd).toBe('C:\\Users\\user\\Documents');
    expect(run(s, 'cd .\\..\\.\\Documents').state.cwd).toBe('C:\\Users\\user\\Documents');
    expect(run(s, 'cd C:\\Users\\user').state.cwd).toBe('C:\\Users\\user');
    expect(run(createSession('windows-pwsh', 'home-basic', { cwd: '~/Photos' }), 'Set-Location ../Documents').state.cwd).toBe('C:\\Users\\user\\Documents');
    expect(run(createSession('windows-pwsh', 'home-basic', { cwd: '~/Photos' }), 'cd ~').state.cwd).toBe('C:\\Users\\user');
  });

  it('POSIX accepts dot segments, repeated slashes and ~', () => {
    const s = createSession('linux-bash', 'home-basic', { cwd: '~/Photos' });
    expect(run(s, 'cd ./../Documents/').state.cwd).toBe('/home/user/Documents');
    expect(run(s, 'cd //home//user').state.cwd).toBe('/home/user');
    expect(run(s, 'cd ~/Documents').state.cwd).toBe('/home/user/Documents');
    expect(run(s, 'cd /').state.cwd).toBe('/');
    expect(renderPrompt(run(createSession('macos-zsh', 'home-basic'), 'cd /').state)).toBe('user@lab / % ');
  });
});

describe('session · history recall and edit', () => {
  it('↑ recalls, ↓ returns toward the draft and restores it at the end', () => {
    let state = createSession('linux-bash', 'home-basic', { cwd: '~' });
    state = run(state, 'ls -1', 'cd Photo').state;
    const up1 = historyUp(state, 'cd P');
    expect(up1.line).toBe('cd Photo');
    const up2 = historyUp(up1.state, up1.line);
    expect(up2.line).toBe('ls -1');
    const up3 = historyUp(up2.state, up2.line);
    expect(up3.line).toBe('ls -1'); // oldest entry: stays
    const down1 = historyDown(up3.state);
    expect(down1.line).toBe('cd Photo');
    const down2 = historyDown(down1.state);
    expect(down2.line).toBe('cd P');
    expect(down2.state.historyIndex).toBeNull();
    expect(historyDown(down2.state).line).toBe('');
  });

  it('empty history returns the draft unchanged', () => {
    const s = createSession('windows-cmd', 'home-basic');
    expect(historyUp(s, 'di').line).toBe('di');
    expect(historyDown(s).line).toBe('');
  });

  it('a failed navigation can be recalled, edited and re-run; the edit is a semantic event', () => {
    for (const profile of SHELL_PROFILES) {
      let state = createSession(profile, 'home-basic', { cwd: '~' });
      const first = submit(state, 'cd Photo');
      state = first.state;
      expect(first.events.some((e) => e.type === 'cwd-unchanged')).toBe(true);
      const recalled = historyUp(state, '');
      expect(recalled.line).toBe('cd Photo');
      const second = submit(recalled.state, `${recalled.line}s`);
      expect(second.events).toContainEqual({ type: 'history-edit', original: 'cd Photo', revised: 'cd Photos' });
      expect(canonicalCwd(second.state)).toBe(homeRelative(profile, '~/Photos'));
      expect(second.state.history).toEqual(['cd Photo', 'cd Photos']);
      expect(second.state.historyIndex).toBeNull();
    }
  });

  it('re-submitting a recalled line unchanged is not an edit', () => {
    let state = run(createSession('linux-bash', 'home-basic'), 'pwd').state;
    const up = historyUp(state, '');
    const again = submit(up.state, up.line);
    expect(again.events.some((e) => e.type === 'history-edit')).toBe(false);
    state = again.state;
    expect(stdout(run(state, 'history').events)).toBe('    1  pwd\n    2  pwd\n    3  history\n');
  });

  it('blank lines are not stored in history but still produce a fresh prompt', () => {
    const r = run(createSession('linux-bash', 'home-basic'), '   ');
    expect(r.state.history).toEqual([]);
    expect(r.events).toEqual([{ type: 'exit', status: 0 }, { type: 'prompt', text: '/home/user/Documents$ ' }]);
  });
});

describe('session · repeated commands change the same state', () => {
  it('two cd .. climb two levels; mkdir twice reports File exists the second time', () => {
    const climbed = run(createSession('linux-bash', 'home-basic'), 'cd ..', 'cd ..');
    expect(climbed.state.cwd).toBe('/home');
    const made = run(createSession('linux-bash', 'home-basic'), 'mkdir Drafts', 'mkdir Drafts', 'ls -1');
    expect(stderr(made.events)).toBe("mkdir: cannot create directory 'Drafts': File exists\n");
    expect(stdout(made.events)).toBe('Drafts\nnotes.txt\n');
    expect(made.events).toContainEqual({ type: 'fs-changed', created: ['/home/user/Documents/Drafts'] });
    const macMade = run(createSession('macos-zsh', 'home-basic'), 'mkdir Drafts', 'mkdir Drafts');
    expect(stderr(macMade.events)).toBe('mkdir: Drafts: File exists\n');
    const cmdMade = run(createSession('windows-cmd', 'home-basic'), 'md Drafts', 'mkdir Drafts');
    expect(stderr(cmdMade.events)).toBe('A subdirectory or file Drafts already exists.\n');
  });

  it('touch creates a file once; listing then shows it', () => {
    const r = run(createSession('linux-bash', 'home-basic'), 'touch todo.txt', 'touch todo.txt', 'ls');
    expect(r.events.filter((e) => e.type === 'fs-changed')).toEqual([{ type: 'fs-changed', created: ['/home/user/Documents/todo.txt'] }]);
    expect(stdout(r.events)).toBe('notes.txt  todo.txt\n');
  });
});

describe('session · unsupported syntax produces a notice and no fake output', () => {
  it.each([
    ['macos-zsh', 'echo $(pwd)'],
    ['linux-bash', 'cat'],
    ['linux-bash', 'echo <(ls)'],
    ['windows-cmd', 'echo %PATH:~0,5%'],
  ] as const)('%s: %s', (profile, line) => {
    const before = createSession(profile, 'home-basic');
    const { state, events } = run(before, line);
    expect(events.some((e) => e.type === 'unsupported')).toBe(true);
    expect(events.some((e) => e.type === 'output')).toBe(profile === 'windows-cmd'); // only cmd's blank line before the prompt
    expect(state.cwd).toBe(before.cwd);
    expect(exitStatus(events)).toBe(0);
    expect(state.history).toEqual([line]);
  });

  it('pipes and wildcards that the families now simulate print their real output', () => {
    const grep = run(createSession('linux-bash', 'home-basic'), 'ls | grep D');
    expect(stdout(grep.events)).toBe('');
    expect(exitStatus(grep.events)).toBe(1);
    const findstr = run(createSession('windows-cmd', 'home-basic'), 'dir | findstr D');
    expect(stdout(findstr.events)).toContain(' Directory of C:\\Users\\user\\Documents\n');
    expect(stdout(findstr.events)).not.toContain('notes.txt');
    const measure = run(createSession('windows-pwsh', 'home-basic'), 'Get-ChildItem | Measure-Object');
    expect(stdout(measure.events)).toMatch(/^\nCount\s+: 1\n/);
    const wild = run(createSession('windows-pwsh', 'home-basic'), 'Get-ChildItem *.txt');
    expect(stdout(wild.events)).toMatch(/-a---\s+6\/15\/2025\s+9:00 AM\s+40 notes\.txt\n/);
    expect(wild.events.some((e) => e.type === 'unsupported')).toBe(false);
  });

  it('a genuine syntax error prints the shell message to stderr with a non-zero status', () => {
    const r = run(createSession('linux-bash', 'home-basic'), '| ls');
    expect(stderr(r.events)).toBe("bash: syntax error near unexpected token `|'\n");
    expect(exitStatus(r.events)).toBe(2);
  });
});

describe('session · listings, clear and output preservation', () => {
  it('ls prints columns at width 80 while ls -1 prints one per line; -a adds . and ..', () => {
    const s = createSession('linux-bash', 'home-variant', { cwd: '~' });
    expect(stdout(run(s, 'ls').events)).toBe('Archive  Documents  My notes  Photos  Reports\n');
    expect(stdout(run(s, 'ls -1').events)).toBe('Archive\nDocuments\nMy notes\nPhotos\nReports\n');
    expect(stdout(run(s, 'ls -a1').events)).toBe('.\n..\nArchive\nDocuments\nMy notes\nPhotos\nReports\n');
    expect(stdout(run(s, 'ls Photos').events)).toBe('lac.jpg\n');
    expect(stderr(run(s, 'ls Nope').events)).toBe("ls: cannot access 'Nope': No such file or directory\n");
    expect(stderr(run(createSession('macos-zsh', 'home-basic'), 'ls Nope').events)).toBe('ls: Nope: No such file or directory\n');
    expect(stdout(run(createSession('macos-zsh', 'home-basic', { cwd: '~' }), 'ls').events)).toBe('Documents       Photos\n');
  });

  it('an empty folder lists nothing and the listing event is empty', () => {
    const r = run(createSession('linux-bash', 'home-variant', { cwd: '~/Archive' }), 'ls');
    expect(stdout(r.events)).toBe('');
    expect(r.events).toContainEqual({ type: 'listing', dir: '/home/user/Archive', entries: [] });
  });

  it('clear/cls/Clear-Host empty the transcript but keep history and location', () => {
    for (const [profile, line] of [['linux-bash', 'clear'], ['windows-cmd', 'cls'], ['windows-pwsh', 'Clear-Host']] as const) {
      const r = run(createSession(profile, 'home-basic'), 'cd ..', line);
      expect(r.events).toContainEqual({ type: 'cleared' });
      expect(transcript(r.state)).toEqual([{ kind: 'prompt', text: renderPrompt(r.state) }]);
      expect(r.state.history).toEqual(['cd ..', line]);
      expect(canonicalCwd(r.state)).toBe(homeRelative(profile, '~'));
    }
  });

  it('cat preserves file lines and reports a directory or a missing file', () => {
    const s = createSession('linux-bash', 'home-basic');
    const ok = run(s, 'cat notes.txt');
    expect(stdout(ok.events)).toBe('Meeting notes\n- buy milk\n- call the lab\n');
    expect(ok.events).toContainEqual({ type: 'file-read', path: '/home/user/Documents/notes.txt', lineCount: 3 });
    expect(stderr(run(s, 'cat ..').events)).toBe('cat: ..: Is a directory\n');
    expect(stderr(run(s, 'cat nope.txt').events)).toBe('cat: nope.txt: No such file or directory\n');
    expect(stderr(run(createSession('windows-cmd', 'home-basic'), 'type nope.txt').events)).toBe('The system cannot find the file specified.\n');
    expect(stderr(run(createSession('windows-pwsh', 'home-basic'), 'Get-Content nope.txt').events)).toBe("Get-Content: Cannot find path 'C:\\Users\\user\\Documents\\nope.txt' because it does not exist.\n");
  });

  it('cd - returns to the previous directory and prints it (bash)', () => {
    const r = run(createSession('linux-bash', 'home-basic'), 'cd -');
    expect(stderr(r.events)).toBe('bash: cd: OLDPWD not set\n');
    const back = run(createSession('linux-bash', 'home-basic'), 'cd ..', 'cd -');
    expect(stdout(back.events)).toBe('/home/user/Documents\n');
    expect(back.state.cwd).toBe('/home/user/Documents');
  });
});

describe('session · previewPaths for guided highlighting', () => {
  it('returns the tree node a complete token names, with its span, without changing state', () => {
    const s = createSession('linux-bash', 'home-basic', { cwd: '~' });
    expect(previewPaths(s, 'cd Documents')).toEqual([{ type: 'path-resolved', token: 'Documents', path: '/home/user/Documents', span: { start: 3, end: 12 } }]);
    expect(previewPaths(s, 'cd Docu')).toEqual([]);
    expect(previewPaths(s, 'cd ..')).toEqual([{ type: 'path-resolved', token: '..', path: '/home', span: { start: 3, end: 5 } }]);
    expect(previewPaths(s, 'cat Documents/notes.txt')[0]?.path).toBe('/home/user/Documents/notes.txt');
    expect(previewPaths(s, 'echo Documents')).toEqual([]);
    expect(previewPaths(s, 'foo Documents')).toEqual([]);
    expect(previewPaths(s, 'ls | Documents')).toEqual([]);
    expect(s.history).toEqual([]);
  });

  it('skips the grep pattern and resolves the file; resolves Select-String -Path and cmd unquoted names', () => {
    const bash = createSession('linux-bash', 'home-variant', { cwd: '~/Reports' });
    expect(previewPaths(bash, "grep -n 'ERROR' app.log").map((p) => p.token)).toEqual(['app.log']);
    const pwsh = createSession('windows-pwsh', 'home-variant', { cwd: '~/Reports' });
    expect(previewPaths(pwsh, 'Select-String -Pattern ERROR -Path app.log').map((p) => p.path)).toEqual(['C:\\Users\\user\\Reports\\app.log']);
    expect(previewPaths(pwsh, 'sls ERROR app.log').map((p) => p.path)).toEqual(['C:\\Users\\user\\Reports\\app.log']);
    const cmd = createSession('windows-cmd', 'home-variant', { cwd: '~' });
    expect(previewPaths(cmd, 'cd My notes')).toEqual([{ type: 'path-resolved', token: 'My notes', path: 'C:\\Users\\user\\My notes', span: { start: 3, end: 11 } }]);
    expect(previewPaths(cmd, 'cd..')[0]?.path).toBe('C:\\Users');
  });

  it('submit emits the same path-resolved events before executing', () => {
    const r = submit(createSession('windows-pwsh', 'home-basic', { cwd: '~' }), "Set-Location 'Documents'");
    expect(r.events[0]).toEqual({ type: 'path-resolved', token: 'Documents', path: 'C:\\Users\\user\\Documents', span: { start: 13, end: 24 } });
  });
});
