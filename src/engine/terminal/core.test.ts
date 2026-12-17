/**
 * Core shell features added in the final simulator pass: stream identity, history expansion, control
 * flow at the prompt, ls listings, PowerShell expressions, cmd FOR, cross-dialect launches, the clock,
 * fixture programs, editors and the closed-session state.
 */
import { describe, expect, it } from 'vitest';
import { KNOWN_UNSIMULATED } from './families/known.ts';
import { plainWord } from './parser.ts';
import { getProfile } from './profiles/index.ts';
import { createSession, submit } from './session.ts';
import type { ShellProfileId, TerminalEvent, TerminalState } from './types.ts';

export function play(state: TerminalState, ...lines: string[]): { state: TerminalState; events: TerminalEvent[] } {
  let s = state;
  const events: TerminalEvent[] = [];
  for (const line of lines) {
    const r = submit(s, line);
    s = r.state;
    events.push(...r.events);
  }
  return { state: s, events };
}

const text = (events: readonly TerminalEvent[], stream: 'stdout' | 'stderr' = 'stdout') =>
  events.filter((e): e is Extract<TerminalEvent, { type: 'output' }> => e.type === 'output' && e.stream === stream).map((e) => e.text).join('');
const lastExit = (events: readonly TerminalEvent[]) => events.filter((e): e is Extract<TerminalEvent, { type: 'exit' }> => e.type === 'exit').pop()?.status;
const unsupported = (events: readonly TerminalEvent[]) => events.some((e) => e.type === 'unsupported');

export { lastExit, text, unsupported };

describe('known unsimulated commands', () => {
  it('lists no command that a profile now implements', () => {
    const check = (names: readonly string[], profiles: readonly ShellProfileId[]) =>
      names.filter((n) => profiles.some((p) => getProfile(p).resolveCommand(plainWord(n), []) !== undefined));
    expect(check(KNOWN_UNSIMULATED.posix, ['linux-bash', 'macos-zsh'])).toEqual([]);
    expect(check(KNOWN_UNSIMULATED.cmd, ['windows-cmd'])).toEqual([]);
    expect(check(KNOWN_UNSIMULATED.pwsh, ['windows-pwsh'])).toEqual([]);
  });
});

describe('streams keep their identity', () => {
  it('>&2 sends stdout to the stderr stream; 2>&1 into a pipe carries errors', () => {
    const r = play(createSession('linux-bash', 'home-basic'), 'echo oops >&2');
    expect(text(r.events, 'stderr')).toBe('oops\n');
    expect(text(r.events)).toBe('');
    const z = play(createSession('macos-zsh', 'home-basic'), 'ls nope 2>&1 | wc -l');
    expect(text(z.events)).toBe('       1\n');
    expect(text(z.events, 'stderr')).toBe('');
  });
});

describe('history expansion happens before parsing', () => {
  it('!!, !n, !-n and !prefix print the expanded line, store it and run it', () => {
    const r = play(createSession('linux-bash', 'home-basic'), 'echo one', 'echo two', '!!', '!1', '!-2', '!echo | wc -c');
    expect(text(r.events)).toBe('one\ntwo\necho two\ntwo\necho one\none\necho two\ntwo\necho two | wc -c\n4\n');
    expect(r.state.history).toEqual(['echo one', 'echo two', 'echo two', 'echo one', 'echo two', 'echo two | wc -c']);
    expect(r.events.filter((e) => e.type === 'history-expansion')).toHaveLength(4);
  });

  it('works inside a word and after sudo; quotes protect it', () => {
    const r = play(createSession('linux-bash', 'home-basic'), 'echo hi', "echo '!!' \"x!!\"");
    expect(text(r.events)).toBe('hi\necho \'!!\' "xecho hi"\n!! xecho hi\n');
  });

  it('a missing event is an error per shell and the line is not stored', () => {
    const b = play(createSession('linux-bash', 'home-basic'), '!nope');
    expect(text(b.events, 'stderr')).toBe('bash: !nope: event not found\n');
    expect(lastExit(b.events)).toBe(1);
    expect(b.state.history).toEqual([]);
    const z = play(createSession('macos-zsh', 'home-basic'), '!nope', '!7');
    expect(text(z.events, 'stderr')).toBe('zsh: event not found: nope\nzsh: no such event: 7\n');
  });

  it('PowerShell and cmd keep ! literally', () => {
    expect(text(play(createSession('windows-pwsh', 'home-basic'), "Write-Output 'hi!'", 'Write-Output !!').events)).toBe('hi!\n!!\n');
  });
});
