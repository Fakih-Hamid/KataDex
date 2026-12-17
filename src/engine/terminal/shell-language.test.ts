import { describe, expect, it } from 'vitest';
import { createSession, interrupt, isBusy, renderPrompt, submit, suspend } from './session.ts';
import type { ShellProfileId, TerminalEvent, TerminalState } from './types.ts';
import { lookup } from './vfs.ts';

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
const out = (events: readonly TerminalEvent[], stream: 'stdout' | 'stderr' = 'stdout') =>
  events.filter((e) => e.type === 'output' && e.stream === stream).map((e) => (e.type === 'output' ? e.text : '')).join('');
const status = (events: readonly TerminalEvent[]) => events.filter((e): e is Extract<TerminalEvent, { type: 'exit' }> => e.type === 'exit').pop()?.status;
const file = (s: TerminalState, path: string) => {
  const n = lookup(s.vfs, path)?.node;
  return n?.kind === 'file' ? n.content : undefined;
};
const fresh = (p: ShellProfileId) => createSession(p, 'home-basic');

describe('shell language · redirection', () => {
  it('bash: > truncates, >> appends, 2> captures errors, 2>&1 merges, /dev/null discards', () => {
    const r = run(fresh('linux-bash'), 'echo one > out.txt', 'echo two >> out.txt', 'cat missing 2> err.txt', 'cat missing > all.txt 2>&1', 'cat missing 2> /dev/null');
    expect(file(r.state, '/home/user/Documents/out.txt')).toBe('one\ntwo\n');
    expect(file(r.state, '/home/user/Documents/err.txt')).toBe('cat: missing: No such file or directory\n');
    expect(file(r.state, '/home/user/Documents/all.txt')).toBe('cat: missing: No such file or directory\n');
    expect(out(r.events, 'stderr')).toBe('');
    expect(r.events).toContainEqual({ type: 'stream-redirected', stream: 'stderr', op: '2>', target: 'null-device', mode: 'discard' });
    expect(r.events.filter((e) => e.type === 'fs-changed')[0]).toEqual({ type: 'fs-changed', created: ['/home/user/Documents/out.txt'] });
  });

  it('order matters: 2>&1 > f leaves errors on the terminal', () => {
    const r = run(fresh('linux-bash'), 'cat missing 2>&1 > f.txt');
    expect(out(r.events, 'stderr')).toBe('cat: missing: No such file or directory\n');
    expect(file(r.state, '/home/user/Documents/f.txt')).toBe('');
  });

  it('ls into a file writes one name per line; a missing folder in the target path is an error per shell', () => {
    const s = createSession('linux-bash', 'home-basic', { cwd: '~' });
    expect(file(run(s, 'ls > list.txt').state, '/home/user/list.txt')).toBe('Documents\nPhotos\nlist.txt\n');
    expect(out(run(fresh('linux-bash'), 'echo x > nope/f').events, 'stderr')).toBe('bash: nope/f: No such file or directory\n');
    expect(out(run(fresh('macos-zsh'), 'echo x > nope/f').events, 'stderr')).toBe('zsh: no such file or directory: nope/f\n');
    expect(out(run(fresh('windows-cmd'), 'echo x > nope\\f').events, 'stderr')).toBe('The system cannot find the path specified.\n');
    expect(out(run(fresh('windows-pwsh'), 'echo x > nope\\f').events, 'stderr')).toBe("Out-File: Could not find a part of the path 'C:\\Users\\user\\Documents\\nope\\f'.\n");
  });

  it('cmd and PowerShell redirect too; nul and $null discard', () => {
    const cmd = run(fresh('windows-cmd'), 'echo hi> a.txt', 'type nul > empty.txt', 'type missing 2>nul');
    expect(file(cmd.state, 'C:\\Users\\user\\Documents\\a.txt')).toBe('hi\n');
    expect(file(cmd.state, 'C:\\Users\\user\\Documents\\empty.txt')).toBe('');
    expect(out(cmd.events, 'stderr')).toBe('');
    const ps = run(fresh('windows-pwsh'), "Write-Output hi > b.txt", 'Get-Content missing 2>$null');
    expect(file(ps.state, 'C:\\Users\\user\\Documents\\b.txt')).toBe('hi\n');
    expect(out(ps.events, 'stderr')).toBe('');
  });
});

describe('shell language · pipes, chaining, variables, globs', () => {
  it('a pipe feeds stdout to the next stage; a cd in a bash pipeline stage does not stick', () => {
    const r = run(fresh('linux-bash'), 'echo hello | cat', 'cd .. | cat');
    expect(out(r.events)).toBe('hello\n');
    expect(r.state.cwd).toBe('/home/user/Documents');
    expect(r.events).toContainEqual({ type: 'pipeline', stages: ['echo', 'cat'] });
  });

  it('&& runs on success, || on failure, ; always', () => {
    const r = run(fresh('linux-bash'), 'cd nope && echo yes', 'cd nope || echo fallback', 'false; echo after');
    expect(out(r.events)).toBe('fallback\nafter\n');
    expect(r.events.filter((e) => e.type === 'chain').map((e) => (e.type === 'chain' ? [e.op, e.ran] : null))).toEqual([
      ['&&', false],
      ['||', true],
      [';', true],
    ]);
  });

  it('variables: quoting, $?, export, NAME=value cmd, unset', () => {
    const r = run(fresh('linux-bash'), 'NAME=lab', 'echo "$NAME" \'$NAME\' ${NAME}', 'false', 'echo $?', 'echo $HOME');
    expect(out(r.events)).toBe('lab $NAME lab\n1\n/home/user\n');
    const e = run(fresh('linux-bash'), 'export GREETING=hi', 'unset GREETING', 'echo "[$GREETING]"');
    expect(out(e.events)).toBe('[]\n');
    expect(e.events).toContainEqual({ type: 'env-changed', name: 'GREETING', value: 'hi', scope: 'exported' });
  });

  it('bash splits unquoted expansions, zsh does not', () => {
    const b = run(fresh('linux-bash'), 'F="a b"', 'touch $F', 'ls');
    expect(out(b.events)).toContain('a  b  notes.txt');
    const z = run(fresh('macos-zsh'), 'F="a b"', 'touch $F', 'ls');
    expect(out(z.events)).toContain('a b');
  });

  it('globs: sorted, dotfiles excluded, bash keeps a non-match literal, zsh reports it', () => {
    const r = run(fresh('linux-bash'), 'touch b.txt a.txt .hidden.txt', 'echo *.txt', 'echo *.xyz');
    expect(out(r.events)).toBe('a.txt b.txt notes.txt\n*.xyz\n');
    const z = run(fresh('macos-zsh'), 'echo *.xyz');
    expect(out(z.events, 'stderr')).toBe('zsh: no matches found: *.xyz\n');
    expect(status(z.events)).toBe(1);
  });

  it('cmd: set and %NAME%, %ERRORLEVEL%; PowerShell: $env:NAME and $name', () => {
    const c = run(fresh('windows-cmd'), 'set GREETING=hi', 'echo %GREETING% %NOPE%');
    expect(out(c.events)).toContain('hi %NOPE%\n');
    const p = run(fresh('windows-pwsh'), "$env:GREETING = 'hi'", '$name = "lab"', 'Write-Output "$env:GREETING $name"');
    expect(out(p.events)).toBe('hi lab\n');
  });

  it('unknown real commands get an honest notice, not "command not found"', () => {
    const r = run(fresh('linux-bash'), 'vim notes.txt');
    expect(r.events.some((e) => e.type === 'unsupported')).toBe(true);
    expect(out(r.events, 'stderr')).toBe('');
  });
});

describe('shell language · jobs and keyboard signals', () => {
  it('& starts a job with [n] pid; Done is reported after the next line', () => {
    const r1 = run(fresh('linux-bash'), 'echo hi &');
    expect(out(r1.events)).toBe('[1] 4242\nhi\n');
    const r2 = run(r1.state, 'true');
    expect(out(r2.events)).toBe('[1]+  Done                    echo hi\n');
  });

  it('a long sleep holds the terminal: Ctrl+Z suspends it as a job, bg resumes, Ctrl+C stops a foreground one', () => {
    const started = run(fresh('linux-bash'), 'sleep 100');
    expect(isBusy(started.state)).toBe(true);
    const z = suspend(started.state);
    expect(out(z.events)).toBe('\n[1]+  Stopped                 sleep 100\n');
    expect(isBusy(z.state)).toBe(false);
    const jobs = run(z.state, 'jobs', 'bg', 'jobs');
    expect(out(jobs.events)).toBe('[1]+  Stopped                 sleep 100\n[1]+ sleep 100 &\n[1]+  Running                 sleep 100 &\n');
    const fg = run(jobs.state, 'fg');
    expect(isBusy(fg.state)).toBe(true);
    const c = interrupt(fg.state);
    expect(isBusy(c.state)).toBe(false);
    expect(status(c.events)).toBe(130);
    expect(renderPrompt(c.state)).toBe('/home/user/Documents$ ');
  });
});

describe('shell language · questions answered on the next line', () => {
  it('rm -i asks; the answer decides; the question is never stored as history', () => {
    const asked = run(fresh('linux-bash'), 'rm -i notes.txt');
    expect(asked.state.pending?.text).toBe("rm: remove regular file 'notes.txt'? ");
    expect(asked.events.some((e) => e.type === 'exit')).toBe(false);
    const no = run(asked.state, 'n');
    expect(file(no.state, '/home/user/Documents/notes.txt')).toBeDefined();
    const yes = run(run(fresh('linux-bash'), 'rm -i notes.txt').state, 'y');
    expect(file(yes.state, '/home/user/Documents/notes.txt')).toBeUndefined();
    expect(yes.state.history).toEqual(['rm -i notes.txt']);
    expect(yes.events).toContainEqual({ type: 'fs-changed', created: [], removed: ['/home/user/Documents/notes.txt'] });
  });

  it('Ctrl+C cancels a question', () => {
    const asked = run(fresh('windows-cmd'), 'del /p notes.txt');
    expect(asked.state.pending?.text).toBe('C:\\Users\\user\\Documents\\notes.txt, Delete (Y/N)? ');
    const c = interrupt(asked.state);
    expect(c.state.pending).toBeNull();
    expect(file(c.state, 'C:\\Users\\user\\Documents\\notes.txt')).toBeDefined();
  });
});
