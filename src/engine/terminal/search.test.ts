import { describe, expect, it } from 'vitest';
import { compilePattern } from './pattern.ts';
import { createSession, submit } from './session.ts';
import type { ShellProfileId, TerminalEvent } from './types.ts';

function one(profile: ShellProfileId, line: string, cwd = '~/Reports') {
  const r = submit(createSession(profile, 'home-variant', { cwd }), line);
  const out = r.events.filter((e): e is Extract<TerminalEvent, { type: 'output' }> => e.type === 'output');
  return {
    events: r.events,
    stdout: out.filter((e) => e.stream === 'stdout').map((e) => e.text).join(''),
    stderr: out.filter((e) => e.stream === 'stderr').map((e) => e.text).join(''),
    status: r.events.filter((e): e is Extract<TerminalEvent, { type: 'exit' }> => e.type === 'exit')[0]?.status,
    search: r.events.find((e): e is Extract<TerminalEvent, { type: 'search' }> => e.type === 'search'),
  };
}

describe('grep · the brief example (lines 2 and 4; counts 2 and 3)', () => {
  it.each(['linux-bash', 'macos-zsh'] as const)('%s', (profile) => {
    const n = one(profile, "grep -n 'ERROR' app.log");
    expect(n.stdout).toBe('2:ERROR lecture\n4:ERROR écriture ERROR disque\n');
    expect(n.search?.files[0]).toMatchObject({ matchedLines: [2, 4], occurrences: 3, totalLines: 6 });
    expect(n.status).toBe(0);
    expect(one(profile, "grep -c 'ERROR' app.log").stdout).toBe('2\n');
    expect(one(profile, "grep -ic 'ERROR' app.log").stdout).toBe('3\n');
    expect(one(profile, 'grep -ci ERROR app.log').stdout).toBe('3\n');
    expect(one(profile, "grep -c -i 'ERROR' app.log").stdout).toBe('3\n');
    expect(one(profile, 'grep -i error app.log').stdout).toBe('ERROR lecture\nERROR écriture ERROR disque\nerror réseau\n');
    expect(one(profile, 'grep -vc ERROR app.log').stdout).toBe('4\n');
  });

  it('no match is exit 1 with empty output; a missing file is exit 2 with an error', () => {
    const none = one('linux-bash', 'grep -c ERROR sync.log');
    expect(none.stdout).toBe('0\n');
    expect(none.status).toBe(1);
    expect(none.search?.files[0]?.matchedLines).toEqual([]);
    const silent = one('linux-bash', 'grep ERROR sync.log');
    expect(silent.stdout).toBe('');
    expect(silent.status).toBe(1);
    const missing = one('linux-bash', 'grep -c ERROR nope.log');
    expect(missing.stderr).toBe('grep: nope.log: No such file or directory\n');
    expect(missing.stdout).toBe('');
    expect(missing.status).toBe(2);
    expect(missing.search?.files).toEqual([]);
    expect(missing.events.some((e) => e.type === 'error' && e.code === 'no-such-path')).toBe(true);
  });

  it('several files prefix each line with the file name', () => {
    expect(one('linux-bash', 'grep -n retry app.log sync.log').stdout).toBe('sync.log:2:timeout: retry 1, retry 2\n');
    expect(one('linux-bash', 'grep -c ERROR app.log sync.log').stdout).toBe('app.log:2\nsync.log:0\n');
  });

  it('bounded basic regex: anchors, dot, bracket, star; quotes are removed by the shell', () => {
    expect(one('linux-bash', "grep -n '^ERROR' app.log").stdout).toBe('2:ERROR lecture\n4:ERROR écriture ERROR disque\n');
    expect(one('linux-bash', "grep -c 'fin$' app.log").stdout).toBe('1\n');
    expect(one('linux-bash', "grep -n '[Ee]rror' app.log").stdout).toBe('2:ERROR lecture\n4:ERROR écriture ERROR disque\n'.replace('2:ERROR lecture\n4:ERROR écriture ERROR disque\n', '6:error réseau\n'));
    expect(one('linux-bash', "grep -c 'E.ROR' app.log").stdout).toBe('2\n');
    expect(one('linux-bash', "grep -c 'ERR*OR' app.log").stdout).toBe('2\n');
    expect(one('linux-bash', 'grep -c "retry [0-9]" sync.log').stdout).toBe('1\n');
    const unsupported = one('linux-bash', "grep -c 'ERROR\\|WARN' app.log");
    expect(unsupported.events.some((e) => e.type === 'unsupported')).toBe(true);
    expect(unsupported.stdout).toBe('');
    // grep -E is simulated by the text family: extended regex alternation works.
    expect(one('linux-bash', "grep -E 'ERROR|error' app.log").stdout).toBe('ERROR lecture\nERROR écriture ERROR disque\nerror réseau\n');
    expect(one('linux-bash', 'grep ERROR').events.some((e) => e.type === 'unsupported')).toBe(true);
  });

  it('an invalid option is a genuine grep error', () => {
    const r = one('linux-bash', 'grep -X ERROR app.log');
    expect(r.stderr).toMatch(/^grep: invalid option -- 'X'/);
    expect(r.status).toBe(2);
  });
});

describe('Select-String · case-insensitive by default', () => {
  it('matches the lowercase line unless -CaseSensitive; prints file:line:text with blank lines around', () => {
    const def = one('windows-pwsh', 'Select-String -Pattern ERROR -Path app.log');
    expect(def.stdout).toBe('\napp.log:2:ERROR lecture\napp.log:4:ERROR écriture ERROR disque\napp.log:6:error réseau\n\n');
    expect(def.search).toMatchObject({ ignoreCase: true });
    expect(def.search?.files[0]?.matchedLines).toEqual([2, 4, 6]);
    const cs = one('windows-pwsh', "Select-String -CaseSensitive 'ERROR' app.log");
    expect(cs.stdout).toBe('\napp.log:2:ERROR lecture\napp.log:4:ERROR écriture ERROR disque\n\n');
    expect(cs.search?.files[0]?.matchedLines).toEqual([2, 4]);
    expect(one('windows-pwsh', 'sls error app.log -CaseSensitive').search?.files[0]?.matchedLines).toEqual([6]);
    expect(one('windows-pwsh', 'Select-String -SimpleMatch "retry 1," sync.log').search?.files[0]?.matchedLines).toEqual([2]);
  });

  it('no match prints nothing; a missing file is an error; pipelines and .NET regexes work', () => {
    const none = one('windows-pwsh', 'Select-String ERROR sync.log');
    expect(none.stdout).toBe('');
    expect(none.search?.files[0]?.matchedLines).toEqual([]);
    const missing = one('windows-pwsh', 'Select-String ERROR nope.log');
    expect(missing.stderr).toBe("Select-String: Cannot find path 'C:\\Users\\user\\Reports\\nope.log' because it does not exist.\n");
    expect(missing.search).toBeUndefined();
    // Piped lines have no file name: Select-String prints the matching lines alone.
    expect(one('windows-pwsh', 'Get-Content app.log | Select-String ERROR').stdout).toBe('\nERROR lecture\nERROR écriture ERROR disque\nerror réseau\n\n');
    // "ERROR+" is a .NET regular expression (one or more R).
    expect(one('windows-pwsh', 'Select-String "ERROR+" app.log').search?.files[0]?.matchedLines).toEqual([2, 4, 6]);
  });
});

describe('findstr · verified shared subset (literal strings, /N, /I)', () => {
  it('is case-sensitive unless /I and prints line numbers with /N', () => {
    expect(one('windows-cmd', 'findstr /N "ERROR" app.log').stdout).toBe('2:ERROR lecture\n4:ERROR écriture ERROR disque\n\n');
    expect(one('windows-cmd', 'findstr /N /I ERROR app.log').stdout).toBe('2:ERROR lecture\n4:ERROR écriture ERROR disque\n6:error réseau\n\n');
    expect(one('windows-cmd', 'findstr /ni error app.log').search?.files[0]?.matchedLines).toEqual([2, 4, 6]);
    expect(one('windows-cmd', 'findstr ERROR app.log').stdout).toBe('ERROR lecture\nERROR écriture ERROR disque\n\n');
    expect(one('windows-cmd', 'findstr /C:"retry 1" sync.log').search?.files[0]?.matchedLines).toEqual([2]);
  });

  it('missing file, no match and the regex boundary', () => {
    const missing = one('windows-cmd', 'findstr /N ERROR nope.log');
    expect(missing.stderr).toBe('FINDSTR: Cannot open nope.log\n');
    expect(missing.status).toBe(2);
    const none = one('windows-cmd', 'findstr /N ERROR sync.log');
    expect(none.stdout).toBe('\n');
    expect(none.status).toBe(1);
    // Space-separated words are alternatives: lines with ERROR or disque.
    expect(one('windows-cmd', 'findstr /N "ERROR disque" app.log').stdout).toBe('2:ERROR lecture\n4:ERROR écriture ERROR disque\n\n');
    expect(one('windows-cmd', 'findstr /N "^ERROR" app.log').events.some((e) => e.type === 'unsupported')).toBe(true);
  });
});

describe('pattern compiler', () => {
  it('escapes literals and rejects unsupported constructs', () => {
    const literal = compilePattern('a.b*c', 'literal', false);
    expect(literal.ok && literal.regex.test('a.b*c')).toBe(true);
    expect(literal.ok && literal.regex.test('axbbc')).toBe(false);
    const bre = compilePattern('a.b*c', 'bre', false);
    expect(bre.ok && bre.regex.test('axbbc')).toBe(true);
    expect(compilePattern('a\\(b\\)', 'bre', false).ok).toBe(false);
    expect(compilePattern('a+b', 'dotnet', false).ok).toBe(false);
    expect(compilePattern('a+b', 'bre', false).ok).toBe(true); // + is literal in BRE
    expect(compilePattern('[abc', 'bre', false).ok).toBe(false);
    expect(compilePattern('*abc', 'bre', false).ok).toBe(true);
    expect(compilePattern('*abc', 'dotnet', false).ok).toBe(false);
    expect(compilePattern('a'.repeat(201), 'literal', false).ok).toBe(false);
  });
});
