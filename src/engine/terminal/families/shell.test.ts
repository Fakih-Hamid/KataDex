/**
 * Shell family: help, history, names, find, env and the script runner, per dialect (wording, flags,
 * error cases), plus the solvability of every shell scenario on each declared profile.
 */
import { describe, expect, it } from 'vitest';
import { expectedAnswer, grade, objectiveStatus, runSolution, startScenario } from '../grade.ts';
import { SHELL_SCENARIOS } from '../scenarios/shell.ts';
import { createSession, submit } from '../session.ts';
import type { ShellProfileId, TerminalEvent, TerminalState } from '../types.ts';
import { familyCollisions } from './index.ts';

interface Played {
  readonly state: TerminalState;
  readonly out: string;
  readonly err: string;
  readonly events: TerminalEvent[];
}

function play(profile: ShellProfileId, fixture: string, cwd: string, lines: readonly string[]): Played {
  let state = createSession(profile, fixture, { cwd });
  const events: TerminalEvent[] = [];
  for (const l of lines) {
    const r = submit(state, l);
    state = r.state;
    events.push(...r.events);
  }
  const text = (stream: 'stdout' | 'stderr') => events.flatMap((e) => (e.type === 'output' && e.stream === stream ? [e.text] : [])).join('');
  return { state, out: text('stdout'), err: text('stderr'), events };
}

/** Output of the last line only. */
function last(profile: ShellProfileId, fixture: string, cwd: string, lines: readonly string[]): Played {
  const before = play(profile, fixture, cwd, lines.slice(0, -1));
  const r = submit(before.state, lines[lines.length - 1] ?? '');
  const text = (stream: 'stdout' | 'stderr') => r.events.flatMap((e) => (e.type === 'output' && e.stream === stream ? [e.text] : [])).join('');
  return { state: r.state, out: text('stdout'), err: text('stderr'), events: [...r.events] };
}

/** cmd.exe and PowerShell print a blank line before the next prompt: compare without it. */
const trim = (text: string) => text.replace(/\n+$/, '\n');
const unsupported = (p: Played) => p.events.some((e) => e.type === 'unsupported');
const P = 'shell-project';
const S = 'shell-scripts';

describe('registry', () => {
  it('adds no command collisions between families', () => {
    expect(familyCollisions()).toEqual([]);
  });
});

describe('help: man, help, type/which/whence, Get-Help, Get-Command, cmd help and where', () => {
  it('man ls uses the GNU header on Ubuntu and the BSD layout on macOS', () => {
    const gnu = play('linux-bash', P, '~', ['man ls', 'q']);
    expect(gnu.out).toMatch(/^LS\(1\)\s+User Commands\s+LS\(1\)/);
    expect(gnu.out).toContain('ls - list directory contents');
    const bsd = play('macos-zsh', P, '~', ['man ls', 'q']);
    expect(bsd.out).toContain('ls – list directory contents');
    expect(bsd.out).toMatch(/macOS 14\.5/);
  });

  it('man reports missing pages and missing arguments per platform', () => {
    expect(last('linux-bash', P, '~', ['man cd']).err).toBe('No manual entry for cd\n');
    expect(last('linux-bash', P, '~', ['man cd']).state.lastStatus).toBe(16);
    expect(last('linux-bash', P, '~', ['man']).err).toContain('What manual page do you want?');
    expect(last('macos-zsh', P, '~', ['man']).err).toMatch(/^usage: man/);
    expect(last('macos-zsh', P, '~', ['man cd', 'q']).out).toBe('');
    expect(play('macos-zsh', P, '~', ['man cd', 'q']).out).toContain('shell built-in commands');
  });

  it('the pager searches with /word and quits with q', () => {
    const p = play('linux-bash', P, '~', ['man ls', '/hidden', 'q']);
    expect(p.events.filter((e) => e.type === 'question').length).toBeGreaterThanOrEqual(2);
    expect(p.state.pending).toBeNull();
  });

  it('apropos and man -k search the descriptions', () => {
    expect(last('linux-bash', P, '~', ['apropos copy']).out).toMatch(/^cp \(1\)\s+- copy files/m);
    expect(last('macos-zsh', P, '~', ['man -k copy']).out).toMatch(/^cp\(1\)/m);
  });

  it('bash help covers builtins only', () => {
    expect(last('linux-bash', P, '~', ['help cd']).out).toContain('Change the shell working directory.');
    expect(last('linux-bash', P, '~', ['help ls']).err).toContain("bash: help: no help topics match `ls'.");
    expect(last('macos-zsh', P, '~', ['help cd']).state.lastStatus).toBe(127);
  });

  it('type, which, whence and command -v describe each kind of command', () => {
    expect(last('linux-bash', P, '~', ['type cd']).out).toBe('cd is a shell builtin\n');
    expect(last('linux-bash', P, '~', ['type ls']).out).toBe('ls is /usr/bin/ls\n');
    expect(last('linux-bash', P, '~', ['type if']).out).toBe('if is a shell keyword\n');
    expect(last('linux-bash', P, '~', ["alias ll='ls -la'", 'type ll']).out).toBe("ll is aliased to `ls -la'\n");
    expect(last('linux-bash', P, '~', ['type -a echo']).out).toBe('echo is a shell builtin\necho is /usr/bin/echo\necho is /bin/echo\n');
    expect(last('linux-bash', P, '~', ['type foo']).err).toBe('bash: type: foo: not found\n');
    expect(last('linux-bash', P, '~', ['which cd']).out).toBe('');
    expect(last('linux-bash', P, '~', ['which cd']).state.lastStatus).toBe(1);
    expect(last('linux-bash', P, '~', ['command -v ls']).out).toBe('/usr/bin/ls\n');
    expect(last('macos-zsh', P, '~', ['whence -v ls']).out).toBe('ls is /bin/ls\n');
    expect(last('macos-zsh', P, '~', ['which cd']).out).toBe('cd: shell built-in command\n');
    expect(last('macos-zsh', P, '~', ["alias ll='ls -la'", 'type ll']).out).toBe('ll is an alias for ls -la\n');
    expect(last('macos-zsh', P, '~', ['type foo']).out).toBe('foo not found\n');
  });

  it('Get-Help shows partial help until Update-Help, then examples', () => {
    expect(last('windows-pwsh', P, '~', ['Get-Help Get-ChildItem -Examples']).out).toContain('Get-Help cannot find the Help files for this cmdlet on this computer.');
    const full = last('windows-pwsh', P, '~', ['Update-Help', 'Get-Help Get-ChildItem -Examples']).out;
    expect(full).toContain('----------- Example 1 -----------');
    expect(last('windows-pwsh', P, '~', ['Get-Help *copy*']).out).toMatch(/^Copy-Item\s+Cmdlet/m);
    expect(last('windows-pwsh', P, '~', ['Get-Help Nope-Thing']).err).toMatch(/^Get-Help: Get-Help could not find Nope-Thing/);
  });

  it('Get-Command shows aliases, applications and every match with -All', () => {
    expect(last('windows-pwsh', P, '~', ['Get-Command cd']).out).toMatch(/^Alias\s+cd -> Set-Location/m);
    expect(last('windows-pwsh', P, '~', ['Get-Command notepad']).out.match(/notepad\.exe/g)?.length).toBe(2);
    expect(last('windows-pwsh', P, '~', ['Get-Command notepad -All']).out).toContain('C:\\Windows\\notepad.exe');
    expect(last('windows-pwsh', P, '~', ['Get-Command nope']).err).toContain("The term 'nope' is not recognized");
  });

  it('cmd.exe help, /? and where', () => {
    expect(last('windows-cmd', P, '~', ['help']).out).toMatch(/^COPY\s+Copies one or more files/m);
    expect(last('windows-cmd', P, '~', ['dir /?']).out).toContain('Displays a list of files and subdirectories in a directory.');
    expect(last('windows-cmd', P, '~', ['help nope']).out + last('windows-cmd', P, '~', ['help nope']).err).toContain('This command is not supported by the help utility.');
    expect(trim(last('windows-cmd', P, '~', ['where notepad']).out)).toBe('C:\\Windows\\system32\\notepad.exe\nC:\\Windows\\notepad.exe\n');
    const miss = last('windows-cmd', P, '~', ['where nope']);
    expect(miss.err).toBe('INFO: Could not find files for the given pattern(s).\n');
    expect(miss.state.lastStatus).toBe(1);
  });
});

describe('history: history, !!, !n, !prefix, sudo !!, Get-History, Invoke-History, doskey /history', () => {
  it('bash numbers every line and history N shows the last N', () => {
    const p = last('linux-bash', P, '~', ['pwd', 'whoami', 'history 2']);
    expect(p.out).toBe('    2  whoami\n    3  history 2\n');
  });

  it('zsh history N starts at event N, history -N shows the last N', () => {
    expect(last('macos-zsh', P, '~', ['pwd', 'whoami', 'echo a', 'history -2']).out).toBe('    2  whoami\n    3  echo a\n');
    expect(last('macos-zsh', P, '~', ['pwd', 'whoami', 'echo a', 'history 2']).out).toBe('    2  whoami\n    3  echo a\n');
  });

  it('!! and !n print the expanded line, then run it; missing events are errors', () => {
    expect(last('linux-bash', P, '~', ['echo one', 'echo two', '!1']).out).toBe('echo one\none\n');
    expect(last('linux-bash', P, '~', ['echo one', '!!']).out).toBe('echo one\none\n');
    expect(last('linux-bash', P, '~', ['echo one', 'echo two', '!echo']).out).toBe('echo two\ntwo\n');
    expect(last('linux-bash', P, '~', ['!99']).err).toBe('bash: !99: event not found\n');
    expect(last('macos-zsh', P, '~', ['!99']).err).toBe('zsh: no such event: 99\n');
  });

  it('sudo !! reruns a refused line as root', () => {
    const p = play('linux-bash', P, '~/project', ['find private -name "*.conf"', 'sudo !!', 'practice']);
    expect(p.err).toContain("find: 'private': Permission denied");
    expect(p.out).toContain('sudo find private -name "*.conf"');
    expect(p.out).toContain('private/db.conf');
  });

  it('Get-History and Invoke-History (r)', () => {
    expect(trim(last('windows-pwsh', P, '~', ['Get-Location', 'Get-History']).out)).toMatch(/^\s+Id\s+Duration CommandLine\n\s+--\s+-------- -----------\n\s+1\s+0\.000 Get-Location\n$/);
    expect(last('windows-pwsh', P, '~', ['echo one', 'r 1']).out).toBe('echo one\none\n');
    expect(last('windows-pwsh', P, '~', ['Get-History -Id 99']).err).toContain('Cannot locate history for Id 99.');
  });

  it('doskey /history lists the session, current line included', () => {
    expect(trim(last('windows-cmd', P, '~', ['cd', 'doskey /history']).out)).toBe('cd\ndoskey /history\n');
  });
});

describe('names and find: realpath, readlink, find, Get-ChildItem, Get-Item, Resolve-Path, dir, forfiles', () => {
  it('realpath and readlink', () => {
    expect(last('linux-bash', P, '~', ['realpath notes.txt']).out).toBe('/home/user/notes.txt\n');
    expect(last('macos-zsh', P, '~', ['realpath nothere']).err).toBe('realpath: nothere: No such file or directory\n');
    expect(last('linux-bash', P, '~/project', ['readlink current']).out).toBe('releases/v2\n');
    expect(last('linux-bash', P, '~/project', ['readlink -f latest.log']).out).toBe('/home/user/project/logs/app.log\n');
    expect(last('linux-bash', P, '~', ['readlink notes.txt']).state.lastStatus).toBe(1);
  });

  it('find -name, -iname, -size, -mtime, -newer, -type l, -L', () => {
    const byName = last('linux-bash', P, '~/project', ["find logs -name '*.log'"]).out;
    expect(byName).toContain('logs/old/2025-03-01.log');
    expect(byName).not.toContain('ERROR.LOG');
    expect(last('linux-bash', P, '~/project', ["find logs -iname '*.log'"]).out).toContain('logs/ERROR.LOG');
    expect(last('linux-bash', P, '~/project', ['find . -type f -size +2k']).out).toBe('./backup/db.dump\n./media/intro.mp4\n');
    expect(last('linux-bash', P, '~/project', ['find . -type f -size 2k']).out).toBe('./media/thumb.png\n');
    expect(last('linux-bash', P, '~/project', ["find logs -name '*.log' -mtime +30"]).out).toBe('logs/2025-04-20.log\nlogs/2025-05-01.log\nlogs/old/2025-03-01.log\n');
    expect(last('linux-bash', P, '~/project', ['find logs -newer logs/ERROR.LOG']).out).toContain('logs/a10.log');
    expect(last('linux-bash', P, '~/project', ['find -L . -type l']).out).toBe('./old-report\n');
    expect(last('linux-bash', P, '~/project', ['find . -bogus']).err).toBe("find: unknown predicate `-bogus'\n");
    expect(last('macos-zsh', P, '~/project', ['find . -xtype l']).err).toBe('find: -xtype: unknown primary or operator\n');
  });

  it('find reports unreadable folders unless run as root', () => {
    const p = last('linux-bash', P, '~/project', ['find private']);
    expect(p.err).toBe("find: 'private': Permission denied\n");
    expect(last('macos-zsh', P, '~/project', ['find private']).err).toBe('find: private: Permission denied\n');
  });

  it('Get-ChildItem -Force, -Hidden, -Recurse -Filter, Env: and Where-Object on Length', () => {
    expect(last('windows-pwsh', P, '~/project', ['Get-ChildItem']).out).not.toContain('desktop.ini');
    expect(last('windows-pwsh', P, '~/project', ['Get-ChildItem -Force']).out).toMatch(/-a-hs\s+6\/15\/2025\s+9:00 AM\s+18 desktop\.ini/);
    expect(last('windows-pwsh', P, '~/project', ['Get-ChildItem -Hidden']).out).not.toContain('README.md');
    expect(last('windows-pwsh', P, '~/project', ['Get-ChildItem -Recurse -Filter *.log']).out).toContain('    Directory: C:\\Users\\user\\project\\logs\\old');
    expect(last('windows-pwsh', P, '~/project', ['Get-ChildItem -Recurse -File | Where-Object Length -gt 2KB']).out).toMatch(/db\.dump[\s\S]*intro\.mp4/);
    expect(last('windows-pwsh', P, '~', ['Get-ChildItem Env:HOME*']).out).toMatch(/^HOMEDRIVE C:\nHOMEPATH  \\Users\\user$/m);
  });

  it('LastWriteTime compares as an ISO date', () => {
    const p = last('windows-pwsh', P, '~/project', ["Get-ChildItem logs -Recurse -Filter *.log | Where-Object LastWriteTime -lt '2025-05-16'"]);
    expect(p.out).toContain('2025-04-20.log');
    expect(p.out).not.toContain('2025-06-01.log');
  });

  it('Get-Item shows link details; Resolve-Path gives full paths', () => {
    expect(last('windows-pwsh', P, '~/project', ['Get-Item current | Select-Object LinkType, LinkTarget']).out).toMatch(/SymbolicLink releases\\v2/);
    expect(last('windows-pwsh', P, '~', ['Resolve-Path notes.txt']).out).toBe('\nPath\n----\nC:\\Users\\user\\notes.txt\n\n');
    expect(last('windows-pwsh', P, '~', ['Resolve-Path nope']).err).toBe("Resolve-Path: Cannot find path 'C:\\Users\\user\\nope' because it does not exist.\n");
  });

  it('dir /a, /ah, /al, /s /b, wildcards and errors', () => {
    expect(last('windows-cmd', P, '~/project', ['dir']).out).not.toContain('desktop.ini');
    expect(last('windows-cmd', P, '~/project', ['dir /a']).out).toContain('desktop.ini');
    expect(last('windows-cmd', P, '~/project', ['dir /al']).out).toContain('<SYMLINKD>     current [releases\\v2]');
    expect(trim(last('windows-cmd', P, '~/project/logs', ['dir /b a?.log']).out)).toBe('a1.log\na2.log\n');
    expect(last('windows-cmd', P, '~/project', ['dir /s /b *.log']).out).toContain('C:\\Users\\user\\project\\logs\\ERROR.LOG');
    expect(last('windows-cmd', P, '~', ['dir /z']).err).toBe('Invalid switch - "z".\n');
    expect(last('windows-cmd', P, '~', ['dir nope']).err).toBe('File Not Found\n');
  });

  it('forfiles /D and @fsize tests', () => {
    expect(trim(last('windows-cmd', P, '~/project', ['forfiles /P logs /S /M *.log /D -30 /C "cmd /c echo @path"']).out)).toBe('\n"C:\\Users\\user\\project\\logs\\2025-04-20.log"\n"C:\\Users\\user\\project\\logs\\2025-05-01.log"\n"C:\\Users\\user\\project\\logs\\old\\2025-03-01.log"\n');
    expect(trim(last('windows-cmd', P, '~/project', ['forfiles /S /C "cmd /c if @fsize GTR 2048 echo @file"']).out)).toBe('\n"db.dump"\n"intro.mp4"\n');
    expect(last('windows-cmd', P, '~', ['forfiles /M *.zzz']).err).toBe('ERROR: No files found with the specified search criteria.\n');
    expect(unsupported(last('windows-cmd', P, '~', ['forfiles /C "cmd /c del @file"']))).toBe(true);
  });
});

describe('env: printenv, env, set, alias, source, setx, doskey, Set-Alias', () => {
  it('printenv and env', () => {
    expect(last('linux-bash', P, '~', ['printenv HOME']).out).toBe('/home/user\n');
    expect(last('linux-bash', P, '~', ['printenv NOPE']).state.lastStatus).toBe(1);
    expect(last('linux-bash', P, '~', ["env | grep '^HOME'"]).out).toBe('HOME=/home/user\n');
    expect(last('linux-bash', P, '~', ['API_URL=x', 'env | grep API_URL']).out).toBe('');
    expect(last('linux-bash', P, '~', ['export API_URL=x', 'env | grep API_URL']).out).toBe('API_URL=x\n');
  });

  it('alias and unalias', () => {
    expect(last('linux-bash', P, '~', ["alias ll='ls -la'", 'alias']).out).toBe("alias ll='ls -la'\n");
    expect(last('macos-zsh', P, '~', ["alias ll='ls -la'", 'alias']).out).toBe("ll='ls -la'\n");
    expect(last('linux-bash', P, '~', ['unalias zz']).err).toBe('bash: unalias: zz: not found\n');
    expect(last('linux-bash', P, '~', ["alias ll='ls -a'", 'unalias ll', 'alias']).out).toBe('');
  });

  it('source runs simple lines in the current shell (rc files and venv activation)', () => {
    expect(last('linux-bash', P, '~', ["echo 'export EDITOR=vim' >> ~/.bashrc", 'source ~/.bashrc', 'echo $EDITOR']).out).toBe('vim\n');
    expect(last('linux-bash', 'tools-py-venv', '~/proj', ['source .venv/bin/activate', 'echo $VIRTUAL_ENV']).out).toBe('/home/user/proj/.venv\n');
    expect(last('linux-bash', 'tools-py-venv', '~/proj', ['. .venv/bin/activate', 'echo $PATH']).out).toMatch(/^\/home\/user\/proj\/\.venv\/bin:/);
    expect(last('linux-bash', P, '~', ['source nothere']).err).toBe('bash: nothere: No such file or directory\n');
  });

  it('setx saves for new windows only, with /M needing elevation', () => {
    const p = play('windows-cmd', P, '~', ['setx EDITOR notepad', 'echo %EDITOR%']);
    expect(p.out).toBe('\nSUCCESS: Specified value was saved.\n\n%EDITOR%\n\n');
    expect(p.state.world.env.userPersisted['EDITOR']).toBe('notepad');
    expect(last('windows-cmd', P, '~', ['setx /M A b']).err).toBe('ERROR: Access to the registry path is denied.\n');
    expect(last('windows-cmd', P, '~', [`setx LONG ${'x'.repeat(1100)}`]).out).toContain('WARNING: The data being saved is truncated to 1024 characters.');
  });

  it('doskey macros expand $* and can be removed', () => {
    expect(trim(last('windows-cmd', P, '~/project', ['doskey ll=dir /b $*', 'll logs\\old']).out)).toBe('2025-03-01.log\n');
    expect(trim(last('windows-cmd', P, '~', ['doskey ll=dir /a $*', 'doskey /macros']).out)).toBe('ll=dir /a $*\n');
    expect(last('windows-cmd', P, '~', ['doskey ll=dir /a $*', 'doskey ll=', 'll']).state.lastStatus).toBe(9009);
  });

  it('Set-Alias names one command; read-only aliases are refused', () => {
    expect(last('windows-pwsh', P, '~/project', ['Set-Alias ll Get-ChildItem', 'll']).out).toContain('README.md');
    expect(last('windows-pwsh', P, '~', ['Set-Alias ll "Get-ChildItem -Force"', 'll']).err).toContain("The term 'Get-ChildItem -Force' is not recognized");
    expect(last('windows-pwsh', P, '~', ['Set-Alias cd foo']).err).toContain('Alias is not writeable because alias cd is read-only or constant');
  });

  it('a program in ~/bin runs once its folder is on PATH', () => {
    expect(last('linux-bash', P, '~', ['hello']).err).toBe('bash: hello: command not found\n');
    expect(last('linux-bash', P, '~', ['export PATH="$HOME/bin:$PATH"', 'hello']).out).toBe('Hello from bin\n');
    expect(trim(last('windows-cmd', P, '~/project', ['set PATH=%USERPROFILE%\\bin;%PATH%', 'hello']).out)).toBe('Hello from bin\n');
    expect(last('windows-pwsh', P, '~', ['$env:PATH = "$env:USERPROFILE\\bin;$env:PATH"', 'hello']).out).toBe('Hello from bin\n');
  });
});

describe('scripts: ./name, bash FILE, positional args, if, for, set -euo pipefail, PowerShell param()/policy, batch files', () => {
  it('./script needs the executable bit; bash FILE does not', () => {
    expect(last('linux-bash', S, '~/scripts', ['./deploy.sh']).err).toBe('bash: ./deploy.sh: Permission denied\n');
    expect(last('macos-zsh', S, '~/scripts', ['./deploy.sh']).err).toBe('zsh: permission denied: ./deploy.sh\n');
    expect(last('linux-bash', S, '~/scripts', ['bash deploy.sh']).out).toBe('Deploying the site...\nDeployed to deployed/\n');
    expect(last('linux-bash', S, '~/scripts', ['./nothere.sh']).state.lastStatus).toBe(127);
  });

  it('positional parameters, quoting and $#', () => {
    expect(last('linux-bash', S, '~/scripts', ['./greet.sh Ada']).out).toBe('Hello, Ada!\nYou passed 1 arguments.\n');
    expect(last('linux-bash', S, '~/scripts', ['./show-args.sh "New York" Paris']).out).toBe('first: New York\nsecond: Paris\ncount: 2\n');
    expect(last('linux-bash', S, '~/scripts', ['./greet-strict.sh']).err).toBe('./greet-strict.sh: line 3: $1: unbound variable\n');
  });

  it('if [ -f ] and for f in logs/*.log', () => {
    const missing = last('linux-bash', S, '~/scripts', ['./check-config.sh']);
    expect(missing.out + missing.err).toBe('config missing\n');
    expect(missing.state.lastStatus).toBe(1);
    expect(last('linux-bash', S, '~/scripts', ['./needs-config.sh', './check-config.sh']).out).toBe('config found\n');
    expect(last('linux-bash', S, '~/scripts', ['./list-logs.sh']).out).toBe('log: logs/app.log\nlog: logs/db.log\nlog: logs/web.log\n');
  });

  it('set -e stops at the failing step; without it the script goes on', () => {
    const strict = play('linux-bash', S, '~/scripts', ['./publish-strict.sh']);
    expect(strict.err).toBe('./publish-strict.sh: line 3: cd: build-output: No such file or directory\n');
    expect(strict.out).toBe('');
    const loose = play('linux-bash', S, '~/scripts', ['./publish.sh']);
    expect(loose.out).toBe('cleaned\n');
    expect(last('linux-bash', S, '~/scripts', ['./publish.sh', 'ls keep.tmp']).state.lastStatus).not.toBe(0);
    expect(last('linux-bash', S, '~/scripts', ['bash -e publish.sh', 'ls keep.tmp']).out).toBe('keep.tmp\n');
  });

  it('PowerShell scripts: param(), Mandatory prompt, $args, foreach, Stop preference', () => {
    expect(last('windows-pwsh', S, '~/scripts', ['.\\report.ps1 -Target db01 -Retries 5']).out).toBe('Report for db01 (5 retries)\n');
    expect(last('windows-pwsh', S, '~/scripts', ['.\\report.ps1 -Bogus 1']).err).toContain("A parameter cannot be found that matches parameter name 'Bogus'.");
    const prompt = last('windows-pwsh', S, '~/scripts', ['.\\greet.ps1']);
    expect(prompt.out).toContain('Supply values for the following parameters:');
    expect(prompt.state.pending).not.toBeNull();
    expect(last('windows-pwsh', S, '~/scripts', ['.\\show-args.ps1 one "two three"']).out).toBe('first: one\nsecond: two three\ncount: 2\n');
    expect(last('windows-pwsh', S, '~/scripts', ['.\\list-logs.ps1']).out).toBe('log: app.log\nlog: db.log\nlog: web.log\n');
    expect(last('windows-pwsh', S, '~/scripts', ['.\\publish-strict.ps1', 'Test-Path keep.tmp']).out).toBe('True\n');
  });

  it('a bare script name is not run from the current folder', () => {
    const p = last('windows-pwsh', S, '~/scripts', ['report.ps1']);
    expect(p.err).toContain('Suggestion [3,General]: The command "report.ps1" was not found, but does exist in the current location.');
    expect(last('linux-bash', S, '~/scripts', ['greet.sh']).err).toBe('bash: greet.sh: command not found\n');
  });

  it('execution policy: Restricted blocks, CurrentUser scope allows, LocalMachine needs elevation', () => {
    expect(last('windows-pwsh', 'shell-policy', '~/scripts', ['.\\report.ps1']).err).toContain('cannot be loaded because running scripts is disabled on this system.');
    expect(last('windows-pwsh', 'shell-policy', '~/scripts', ['Set-ExecutionPolicy RemoteSigned']).err).toContain("Access to the path 'C:\\Program Files\\PowerShell\\7\\powershell.config.json' is denied.");
    expect(last('windows-pwsh', 'shell-policy', '~/scripts', ['Set-ExecutionPolicy RemoteSigned -Scope CurrentUser', '.\\report.ps1']).out).toBe('Report for web01 (3 retries)\n');
    expect(last('windows-pwsh', 'shell-policy', '~/scripts', ['Get-ExecutionPolicy -List']).out).toMatch(/LocalMachine\s+Restricted/);
    expect(last('windows-pwsh', 'shell-policy', '~/scripts', ['Set-ExecutionPolicy Foo']).err).toContain('Cannot bind parameter \'ExecutionPolicy\'.');
  });

  it('batch files: %~1, %*, if exist, for %%f, || exit /b 1', () => {
    expect(trim(last('windows-cmd', S, '~/scripts', ['greet "Ada Lovelace"']).out)).toBe('Hello, Ada Lovelace!\n');
    expect(trim(last('windows-cmd', S, '~/scripts', ['show-args "New York" Paris']).out)).toBe('first: New York\nsecond: Paris\nall: "New York" Paris\n');
    expect(trim(last('windows-cmd', S, '~/scripts', ['list-logs']).out)).toBe('log: logs\\app.log\nlog: logs\\db.log\nlog: logs\\web.log\n');
    expect(trim(last('windows-cmd', S, '~/scripts', ['needs-config', 'check-config']).out)).toBe('config found\n');
    expect(trim(last('windows-cmd', S, '~/scripts', ['publish-strict', 'dir /b keep.tmp']).out)).toBe('keep.tmp\n');
    expect(last('windows-cmd', S, '~/scripts', ['report.ps1']).events.some((e) => e.type === 'simulator-note')).toBe(true);
  });
});

describe('every shell scenario is solvable on each declared profile', () => {
  const cases = SHELL_SCENARIOS.flatMap((s) => s.profiles.map((p) => [s.id, p] as const));
  it.each(cases)('%s on %s', (id, profile) => {
    const scenario = SHELL_SCENARIOS.find((s) => s.id === id)!;
    const { state, trace } = runSolution(scenario, profile);
    expect(objectiveStatus(scenario, state, trace)).toBe('reached');
    const answer = expectedAnswer(scenario, state, trace);
    const result = grade(scenario, startScenario(scenario, profile), state, trace, { assisted: false, ...(answer !== undefined ? { answer } : {}) });
    expect(result.outcome, result.explanation).toBe('success');
  });

  it('covers every shell skill with at least three scenarios', () => {
    const counts = new Map<string, number>();
    for (const s of SHELL_SCENARIOS) counts.set(s.skillId, (counts.get(s.skillId) ?? 0) + 1);
    expect(counts.size).toBe(26);
    for (const [skill, n] of counts) expect(n, skill).toBeGreaterThanOrEqual(3);
  });
});
