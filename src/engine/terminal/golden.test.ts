/**
 * Golden transcripts. Only the bash transcript comes from the brief's acceptance example (simulated-verified).
 * The other three are reconstructed from documentation and labelled partial-simulation / unverified.
 */
import { describe, expect, it } from 'vitest';
import { PROFILE_METADATA } from './profiles/index.ts';
import { createSession, renderPrompt, submit, transcript } from './session.ts';
import type { ShellProfileId, TerminalEvent, TerminalState, TranscriptLine } from './types.ts';

function play(profile: ShellProfileId, fixture: string, cwd: string, lines: readonly string[]): { state: TerminalState; traces: TerminalEvent[][] } {
  let state = createSession(profile, fixture, { cwd });
  const traces: TerminalEvent[][] = [];
  for (const line of lines) {
    const result = submit(state, line);
    state = result.state;
    traces.push([...result.events]);
  }
  return { state, traces };
}

function render(lines: readonly TranscriptLine[]): string {
  let out = '';
  for (const line of lines) {
    if (line.kind === 'prompt') out += line.text;
    else if (line.kind === 'input') out += `${line.text}\n`;
    else out += `${line.text}\n`;
  }
  return out;
}

describe('golden · linux-bash (brief acceptance transcript, simulated-verified)', () => {
  const { state, traces } = play('linux-bash', 'home-basic', '~/Documents', ['cd ..', 'pwd', 'ls -1', 'cd Photos']);

  it('reproduces the acceptance transcript byte for byte', () => {
    expect(render(transcript(state))).toBe(
      '/home/user/Documents$ cd ..\n' +
        '/home/user$ pwd\n' +
        '/home/user\n' +
        '/home/user$ ls -1\n' +
        'Documents\n' +
        'Photos\n' +
        '/home/user$ cd Photos\n' +
        '/home/user/Photos$ ',
    );
    expect(renderPrompt(state)).toBe('/home/user/Photos$ ');
  });

  it('cd .. prints nothing and moves the marker from Documents to home', () => {
    const first = traces[0] ?? [];
    expect(first.filter((e) => e.type === 'output')).toEqual([]);
    expect(first).toContainEqual({ type: 'cwd-changed', from: '/home/user/Documents', to: '/home/user' });
    expect(first).toContainEqual({ type: 'exit', status: 0 });
    expect(first[first.length - 1]).toEqual({ type: 'prompt', text: '/home/user$ ' });
  });

  it('the listing event carries exactly the two printed names', () => {
    const listing = (traces[2] ?? []).find((e) => e.type === 'listing');
    expect(listing).toEqual({ type: 'listing', dir: '/home/user', entries: ['Documents', 'Photos'] });
  });

  it('bash cd and pwd are the verified commands of the profile', () => {
    const meta = PROFILE_METADATA['linux-bash'];
    expect(meta.commands.find((c) => c.name === 'cd')?.verification).toBe('simulated-verified');
    expect(meta.commands.find((c) => c.name === 'pwd')?.verification).toBe('simulated-verified');
    expect(meta.commands.find((c) => c.name === 'ls')?.verification).toBe('simulated-verified');
    expect(meta.commands.find((c) => c.name === 'grep')?.verification).toBe('partial-simulation');
  });
});

describe('golden · macos-zsh (partial-simulation: zsh default prompt, BSD ls unverified)', () => {
  it('uses the %n@%m %1~ %# prompt and zsh error wording', () => {
    const { state } = play('macos-zsh', 'home-basic', '~/Documents', ['cd ..', 'pwd', 'ls -1', 'cd Nope', 'cd Photos']);
    expect(render(transcript(state))).toBe(
      'user@lab Documents % cd ..\n' +
        'user@lab ~ % pwd\n' +
        '/Users/user\n' +
        'user@lab ~ % ls -1\n' +
        'Documents\n' +
        'Photos\n' +
        'user@lab ~ % cd Nope\n' +
        'cd: no such file or directory: Nope\n' +
        'user@lab ~ % cd Photos\n' +
        'user@lab Photos % ',
    );
    expect(PROFILE_METADATA['macos-zsh'].commands.find((c) => c.name === 'ls')?.verification).toBe('unverified');
    expect(PROFILE_METADATA['macos-zsh'].commands.find((c) => c.name === 'cd')?.verification).toBe('partial-simulation');
  });
});

describe('golden · windows-cmd (partial-simulation: dir layout reconstructed, en-US culture)', () => {
  it('prints an empty line before each prompt, bare cd shows the path, dir has the table layout', () => {
    const { state } = play('windows-cmd', 'home-basic', '~/Documents', ['cd', 'cd ..', 'dir', 'cd Photos']);
    expect(render(transcript(state))).toBe(
      'C:\\Users\\user\\Documents>cd\n' +
        'C:\\Users\\user\\Documents\n' +
        '\n' +
        'C:\\Users\\user\\Documents>cd ..\n' +
        '\n' +
        'C:\\Users\\user>dir\n' +
        ' Volume in drive C has no label.\n' +
        ' Volume Serial Number is 1A2B-3C4D\n' +
        '\n' +
        ' Directory of C:\\Users\\user\n' +
        '\n' +
        '06/15/2025  09:00 AM    <DIR>          .\n' +
        '06/15/2025  09:00 AM    <DIR>          ..\n' +
        '06/15/2025  09:00 AM    <DIR>          Documents\n' +
        '06/15/2025  09:00 AM    <DIR>          Photos\n' +
        '               0 File(s)              0 bytes\n' +
        '               4 Dir(s)  107,374,182,400 bytes free\n' +
        '\n' +
        'C:\\Users\\user>cd Photos\n' +
        '\n' +
        'C:\\Users\\user\\Photos>',
    );
    expect(PROFILE_METADATA['windows-cmd'].commands.find((c) => c.name === 'dir')?.verification).toBe('partial-simulation');
  });

  it('dir of a folder with a file shows sizes and the file count', () => {
    const { state } = play('windows-cmd', 'home-basic', '~/Documents', ['dir']);
    const text = render(transcript(state));
    expect(text).toContain('06/15/2025  09:00 AM                40 notes.txt\n');
    expect(text).toContain('               1 File(s)             40 bytes\n');
    expect(text).toContain('               2 Dir(s)  107,374,182,400 bytes free\n');
  });
});

describe('golden · windows-pwsh (partial-simulation: en-US culture pinned, ConciseView errors)', () => {
  it('Get-Location table, Set-Location silence, Get-ChildItem table', () => {
    const { state } = play('windows-pwsh', 'home-basic', '~/Documents', ['Get-Location', 'Set-Location ..', 'Get-ChildItem', 'Set-Location Photos']);
    expect(render(transcript(state))).toBe(
      'PS C:\\Users\\user\\Documents> Get-Location\n' +
        '\n' +
        'Path\n' +
        '----\n' +
        'C:\\Users\\user\\Documents\n' +
        '\n' +
        'PS C:\\Users\\user\\Documents> Set-Location ..\n' +
        'PS C:\\Users\\user> Get-ChildItem\n' +
        '\n' +
        '    Directory: C:\\Users\\user\n' +
        '\n' +
        'Mode                 LastWriteTime         Length Name\n' +
        '----                 -------------         ------ ----\n' +
        'd----          6/15/2025   9:00 AM                Documents\n' +
        'd----          6/15/2025   9:00 AM                Photos\n' +
        '\n' +
        'PS C:\\Users\\user> Set-Location Photos\n' +
        'PS C:\\Users\\user\\Photos> ',
    );
  });

  it('files show -a--- and a Length; errors use the one-line ConciseView', () => {
    const { state } = play('windows-pwsh', 'home-basic', '~', ['Get-ChildItem Documents', 'Set-Location Nope']);
    const text = render(transcript(state));
    expect(text).toContain('-a---          6/15/2025   9:00 AM             40 notes.txt\n');
    expect(text).toContain("Set-Location: Cannot find path 'C:\\Users\\user\\Nope' because it does not exist.\n");
    expect(PROFILE_METADATA['windows-pwsh'].commands.find((c) => c.name === 'Get-ChildItem')?.verification).toBe('partial-simulation');
  });
});

describe('profile metadata is complete and honest', () => {
  it.each(Object.values(PROFILE_METADATA))('$id declares width, height, locale and per-command verification', (meta) => {
    expect(meta.width).toBe(80);
    expect(meta.height).toBe(24);
    expect(meta.locale).toMatch(/^(C|en-US)$/);
    expect(meta.commands.length).toBeGreaterThan(5);
    for (const c of meta.commands) expect(['simulated-verified', 'partial-simulation', 'demonstration', 'unverified']).toContain(c.verification);
    if (meta.id !== 'linux-bash') {
      expect(meta.commands.every((c) => c.verification !== 'simulated-verified')).toBe(true);
    }
  });
});
