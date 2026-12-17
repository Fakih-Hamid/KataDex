/** Language layers, editors, build tools and the clock added for the verbatim answers. */
import { describe, expect, it } from 'vitest';
import { checkHolds } from './goal.ts';
import { createSession, interrupt, submit } from './session.ts';
import type { ShellProfileId, TerminalEvent, TerminalState } from './types.ts';
import { lookup } from './vfs.ts';

interface Out {
  state: TerminalState;
  out: string;
  err: string;
  events: TerminalEvent[];
}

function play(profile: ShellProfileId, fixture: string, cwd: string, ...lines: string[]): Out {
  let state = createSession(profile, fixture, { cwd });
  let events: TerminalEvent[] = [];
  for (const line of lines) {
    const r = submit(state, line);
    state = r.state;
    events = [...r.events];
  }
  const text = (stream: 'stdout' | 'stderr') => events.map((e) => (e.type === 'output' && e.stream === stream ? e.text : '')).join('');
  return { state, out: text('stdout'), err: text('stderr'), events };
}
const file = (s: TerminalState, path: string) => {
  const n = lookup(s.vfs, path)?.node;
  return n?.kind === 'file' ? n.content : undefined;
};
const unsupported = (r: Out) => r.events.some((e) => e.type === 'unsupported');

describe('PowerShell expressions and statements at the prompt', () => {
  const ps = (...lines: string[]) => play('windows-pwsh', 'shell-project', '~', ...lines);
  it('foreach, if/else, functions, compound assignment', () => {
    expect(ps('foreach ($f in 1,2) { "n=$f" }').out).toBe('n=1\nn=2\n');
    expect(ps("if (Test-Path notes.txt) { 'yes' } else { 'no' }").out).toBe('yes\n');
    expect(ps('function hi { "hi $args" }', 'hi there').out).toBe('hi there\n');
    expect(ps('$n = 5; $n += 2; $n').out).toBe('7\n');
  });
  it('doubles print in .NET form, $PSVersionTable is a Name/Value table, Get-Date follows the clock', () => {
    expect(ps('43 / 1MB').out).toBe('4.100799560546875E-05\n');
    expect(ps('$PSVersionTable').out).toMatch(/PSVersion\s+7\.4\.6/);
    expect(ps('Get-Date -Format yyyy-MM-dd').out).toBe('2025-06-15\n');
    expect(ps("(Get-Date).AddDays(1).ToString('yyyy-MM-dd')").out).toBe('2025-06-16\n');
  });
  it('2>&1 > file puts the errors in the file (streams merge in PowerShell)', () => {
    const r = ps('Get-ChildItem C:\\nope 2>&1 > err.txt');
    expect(r.err).toBe('');
    expect(file(r.state, 'C:\\Users\\user\\err.txt')).toContain("Cannot find path 'C:\\nope'");
  });
  it('Format-List indents the continuation lines of a multi-line value', () => {
    expect(play('windows-pwsh', 'system-disk', '~', 'Get-Acl . | Format-List').out).toContain('Access : NT AUTHORITY\\SYSTEM Allow  FullControl\n         BUILTIN\\Administrators Allow  FullControl\n');
  });
});

describe('cmd.exe statements at the prompt', () => {
  const cmd = (...lines: string[]) => play('windows-cmd', 'shell-scripts', '~/scripts/logs', ...lines);
  it('for %f, for /f, if exist and %%f at the prompt', () => {
    expect(cmd('for %f in (*.log) do echo %f').out).toContain('app.log\n');
    expect(cmd('for /f "tokens=1" %a in (app.log) do echo first=%a').out).toContain('first=started');
    expect(cmd('if exist app.log (echo found) else (echo missing)').out).toBe('found\n\n');
    const bad = cmd('for %%f in (*.log) do echo %%f');
    expect(bad.err).toBe('%%f was unexpected at this time.\n');
  });
  it('^ escapes &, cd /? prints help, where python finds the Store alias', () => {
    expect(cmd('echo a ^& b').out).toBe('a & b\n\n');
    expect(cmd('cd /?').out).toContain('CHDIR [/D] [drive:][path]');
    expect(cmd('where python').out).toContain('WindowsApps\\python.exe');
  });
  it('powershell -ExecutionPolicy … -File runs a script in a child PowerShell', () => {
    const r = play('windows-cmd', 'shell-policy', '~/scripts', 'pwsh.exe -ExecutionPolicy RemoteSigned -File .\\deploy.ps1');
    expect(r.out).toContain('Deploying the site...');
    expect(file(r.state, 'C:\\Users\\user\\scripts\\deployed\\index.html')).toBe('<h1>Lab site</h1>\n');
  });
});

describe('POSIX loops, arithmetic, date and the clock', () => {
  const sh = (...lines: string[]) => play('linux-bash', 'shell-project', '~', ...lines);
  it('while with $(( )) stops when the condition does', () => {
    const r = sh('i=0; while [ $i -lt 3 ]; do echo w$i; i=$((i+1)); done');
    expect(r.out).toBe('w0\nw1\nw2\n');
    expect(sh('echo $((2**10)) $(( (7+3)*2 % 6 )) $((10/3))').out).toBe('1024 2 3\n');
    expect(unsupported(sh('echo $((i++))'))).toBe(true);
  });
  it('a loop whose body cannot run stops at the first notice', () => {
    const r = sh('while true; do echo x; read -t 1 y; done');
    expect(r.events.filter((e) => e.type === 'unsupported')).toHaveLength(1);
  });
  it('date prints the simulated clock, which moves one second per command', () => {
    expect(sh('date +%F').out).toBe('2025-06-15\n');
    expect(sh('true', 'date').out).toBe('Sun Jun 15 09:00:01 UTC 2025\n');
  });
});

describe('files: find -print0 | xargs -0, gzip, ps column selection', () => {
  it('find -print0 | xargs -0 rm -i asks for each file, names with spaces included', () => {
    let s = createSession('linux-bash', 'text-lab', { cwd: '~' });
    s = submit(s, "find . -name '*.tmp' -print0 | xargs -0 rm -i").state;
    expect(s.pending?.text).toContain("'./tmp/cache-1.tmp'");
    for (const a of ['y', 'n', 'y']) s = submit(s, a).state;
    expect(lookup(s.vfs, '/home/user/tmp/my notes.tmp')).toBeUndefined();
    expect(lookup(s.vfs, '/home/user/tmp/cache-2.tmp')).toBeDefined();
  });
  it('gzip replaces the file with FILE.gz; gunzip restores it', () => {
    const r = play('linux-bash', 'shell-scripts', '~/scripts/logs', 'for f in *.log; do gzip -- "$f"; done');
    expect(lookup(r.state.vfs, '/home/user/scripts/logs/app.log')).toBeUndefined();
    const back = submit(r.state, 'gunzip app.log.gz');
    expect(file(back.state, '/home/user/scripts/logs/app.log')).toBe(file(createSession('linux-bash', 'shell-scripts'), '/home/user/scripts/logs/app.log') ?? '');
  });
  it('ps -eo … --sort and BSD ps -axo … -m', () => {
    expect(play('linux-bash', 'text-lab', '~', 'ps -eo pid,comm,%mem --sort=-%mem | head -n 3').out).toMatch(/^ PID COMMAND +%MEM\n2301 report-gen +2\.1\n/);
    expect(play('macos-zsh', 'text-lab', '~', 'ps -axo pid,comm,%mem -m | head -n 2').out).toMatch(/^ PID COMM +%MEM\n2301 report-gen +2\.1\n/);
  });
});

describe('build tools of the shell-build fixture', () => {
  it('make builds ./app, then is up to date; dotnet build and msbuild produce app.exe', () => {
    const m = play('linux-bash', 'shell-build', '~/build', 'make && ./app || echo "build failed"');
    expect(m.out).toBe('cc -o app main.c\nHello from app 1.0\n');
    expect(submit(m.state, 'make').events.some((e) => e.type === 'output' && e.text === "make: 'app' is up to date.\n")).toBe(true);
    expect(play('windows-pwsh', 'shell-build', '~/build', 'dotnet build && .\\app.exe').out).toMatch(/Build succeeded\.[\s\S]*Hello from app 1\.0\n$/);
    expect(play('windows-cmd', 'shell-build', '~/build', 'msbuild && app.exe').out).toContain('Hello from app 1.0');
  });
});

describe('editors', () => {
  it('nano: writing /etc/hosts needs sudo; ^O then Enter writes, ^X exits', () => {
    const plain = play('linux-bash', 'network-hosts', '~', 'nano /etc/hosts', '203.0.113.50 newsrv.lab.example', '^O', '');
    expect(plain.state.editor?.message).toBe('[ Error writing /etc/hosts: Permission denied ]');
    expect(plain.events.some((e) => e.type === 'error' && e.code === 'permission-denied')).toBe(true);
    const asked = submit(plain.state, '^X').state;
    expect(asked.editor?.prompt).toBe('save-modified');
    const closed = submit(asked, 'n').state;
    expect(closed.editor).toBeNull();
    expect(file(closed, '/etc/hosts')).not.toContain('newsrv');

    const sudo = play('linux-bash', 'network-hosts', '~', 'sudo nano /etc/hosts', 'pw', '203.0.113.50 newsrv.lab.example', '^O', '', '^X');
    expect(sudo.state.editor).toBeNull();
    expect(file(sudo.state, '/etc/hosts')).toMatch(/\n203\.0\.113\.50 newsrv\.lab\.example\n$/);
  });
  it('nano: Ctrl+C cancels a question; the prompt is hidden while the editor is open', () => {
    let s = play('linux-bash', 'shell-project', '~', 'nano notes.txt', '^O').state;
    expect(s.editor?.prompt).toBe('write-name');
    s = interrupt(s).state;
    expect(s.editor?.message).toBe('[ Cancelled ]');
  });
  it('Notepad: the hosts file needs an elevated prompt; closing asks to save', () => {
    const user = play('windows-pwsh', 'network-hosts', '~', 'notepad $env:SystemRoot\\System32\\drivers\\etc\\hosts', '1.2.3.4 x', '^S');
    expect(user.state.editor?.message).toMatch(/^Access is denied/);
    const admin = play('windows-cmd', 'network-hosts-admin', '~', 'notepad %SystemRoot%\\System32\\drivers\\etc\\hosts', '203.0.113.50 newsrv.lab.example', '^W', 'y');
    expect(admin.state.editor).toBeNull();
    expect(file(admin.state, 'C:\\Windows\\System32\\drivers\\etc\\hosts')).toContain('203.0.113.50 newsrv.lab.example\n');
  });
  it('Notepad offers to create a missing file ($PROFILE)', () => {
    const r = play('windows-pwsh', 'shell-project', '~', 'notepad $PROFILE', 'y', '$env:EDITOR = "notepad"', '^S', '^W');
    expect(r.state.editor).toBeNull();
    expect(file(r.state, 'C:\\Users\\user\\Documents\\PowerShell\\Microsoft.PowerShell_profile.ps1')).toBe('$env:EDITOR = "notepad"\n');
  });
});

describe('session extras', () => {
  it('new files and folders follow the umask', () => {
    const r = play('linux-bash', 'system-perms', '~', 'umask 077', 'touch a', 'mkdir d', 'ls -ld a d');
    expect(r.out).toMatch(/^-rw------- .* a\ndrwx------ .* d\n$/);
  });
  it('an active venv prefixes the prompt with its folder name', () => {
    const r = play('linux-bash', 'tools-py', '~', 'python3 -m venv .venv', 'source .venv/bin/activate');
    expect(r.events.find((e) => e.type === 'prompt')).toMatchObject({ text: expect.stringMatching(/^\(\.venv\) /) });
  });
  it('exit closes the session; the sessionClosed check sees it', () => {
    const r = play('linux-bash', 'shell-project', '~', 'exit');
    expect(r.state.closed).toBe(true);
    expect(checkHolds({ kind: 'sessionClosed', label: 'closed' }, r.state, r.events)).toBe(true);
  });
});

describe('shell options typed at the prompt (set -euo pipefail)', () => {
  it('set -euo pipefail turns the options on for the session', () => {
    const r = play('linux-bash', 'shell-scripts', '~/scripts', 'set -euo pipefail');
    expect(r.state.world.env.options).toEqual({ errexit: true, nounset: true, pipefail: true });
    expect(play('linux-bash', 'shell-scripts', '~', 'set -euo pipefail', 'set +u').state.world.env.options?.nounset).toBe(false);
  });
  it('-u makes a later unset variable an error, without closing the interactive shell', () => {
    const bash = play('linux-bash', 'shell-scripts', '~', 'set -u', 'echo $UNDEF');
    expect(bash.err).toBe('bash: UNDEF: unbound variable\n');
    expect(bash.state.closed).toBe(false);
    expect(play('macos-zsh', 'shell-scripts', '~', 'set -u', 'echo $UNDEF').err).toBe('zsh: UNDEF: parameter not set\n');
  });
  it('-e closes the session when a later command fails; pipefail makes a pipe fail with its first stage', () => {
    expect(play('linux-bash', 'shell-scripts', '~', 'set -e', 'false').state.closed).toBe(true);
    expect(play('linux-bash', 'shell-scripts', '~', 'false | true', 'echo $?').out).toBe('0\n');
    expect(play('linux-bash', 'shell-scripts', '~', 'set -o pipefail', 'false | true; echo $?').out).toBe('1\n');
  });
  it('$? inside one line is the status of the previous command of that line', () => {
    expect(play('linux-bash', 'shell-project', '~', 'false; echo $?').out).toBe('1\n');
  });
});

describe('scripts the learner writes', () => {
  it('a script written in nano runs with bash and gets its arguments', () => {
    const r = play('linux-bash', 'shell-scripts', '~/scripts', 'nano deploy-to.sh', 'echo "Deploying $1 to $2 ($# arguments)"', '^O', '', '^X', 'bash deploy-to.sh site prod');
    expect(r.out).toBe('Deploying site to prod (2 arguments)\n');
    const x = play('linux-bash', 'shell-scripts', '~/scripts', "echo 'echo hi' > x.sh", './x.sh');
    expect(x.err).toBe('bash: ./x.sh: Permission denied\n');
    expect(play('linux-bash', 'shell-scripts', '~/scripts', "echo 'echo hi' > x.sh", 'chmod +x x.sh', './x.sh').out).toBe('hi\n');
  });
  it('a .ps1 with a param() block, written in Notepad, runs by path', () => {
    const r = play('windows-pwsh', 'shell-scripts', '~/scripts', 'notepad deploy-to.ps1', 'y', 'param([Parameter(Mandatory)][string]$Target, [int]$Retries = 3)', 'Write-Output "Deploying to $Target ($Retries retries)"', '^S', '^W', '.\\deploy-to.ps1 -Target prod');
    expect(r.out).toBe('Deploying to prod (3 retries)\n');
    expect(play('windows-pwsh', 'shell-scripts', '~/scripts', "Set-Content a.ps1 'Write-Output hi'", '.\\a.ps1').out).toBe('hi\n');
  });
  it('param() typed alone at the prompt gives an honest notice that points to a script file', () => {
    const r = play('windows-pwsh', 'shell-scripts', '~', 'param([string]$Target)');
    expect(unsupported(r)).toBe(true);
    expect(r.events.find((e) => e.type === 'unsupported')).toMatchObject({ reason: expect.stringContaining('.ps1 file') });
  });
  it('cmd.exe finds a .cmd the learner wrote in the current folder by its bare name', () => {
    const r = play('windows-cmd', 'shell-scripts', '~/scripts', 'notepad deploy-to.cmd', 'y', 'echo Deploying %~1 to %2', '^S', '^W', 'deploy-to "my site" prod');
    expect(r.out).toContain('Deploying my site to prod\n');
  });
  it('a script started with & runs as a background job and frees the prompt', () => {
    const r = play('linux-bash', 'system-jobs', '~', './build.sh &');
    expect(r.out).toMatch(/^\[1\] \d+\n/);
    expect(r.state.world.procs.jobs.some((j) => j.state === 'running')).toBe(true);
    expect(r.state.world.procs.foreground).toBeNull();
  });
  it('if (Test-Path …) tests the [bool], not the text False', () => {
    expect(play('windows-pwsh', 'shell-scripts', '~/scripts', "if (Test-Path .\\config.yml) { 'found' } else { 'missing' }").out).toBe('missing\n');
  });
});

describe('cmd.exe set /a', () => {
  const cmd = (...lines: string[]) => play('windows-cmd', 'text-lab', '~', ...lines);
  it('at the prompt it echoes the value without a line break; in for /f it accumulates', () => {
    expect(cmd('set /a 7/2*3').out.trimEnd()).toBe('9');
    expect(cmd('for /f "skip=1 tokens=3 delims=," %a in (sales.csv) do @set /a total+=%a', 'echo %total%').out.trimEnd()).toBe('600');
    expect(cmd('set /a x=5, y=x*2', 'echo %y%').out.trimEnd()).toBe('10');
  });
  it('division by zero is reported like cmd.exe', () => {
    const r = cmd('set /a 1/0');
    expect(r.err).toBe('Divide by zero error.\n');
  });
});

describe('redirections and writers check write permission', () => {
  it('bash and zsh refuse > and >> on a root-owned file, even after sudo (the shell opens the file)', () => {
    expect(play('linux-bash', 'network-hosts', '~', "echo '203.0.113.50 newsrv' >> /etc/hosts").err).toBe('bash: /etc/hosts: Permission denied\n');
    expect(play('macos-zsh', 'network-hosts', '~', 'echo x > /etc/hosts').err).toBe('zsh: permission denied: /etc/hosts\n');
    expect(play('linux-bash', 'network-hosts', '~', 'sudo echo x >> /etc/hosts').err).toBe('bash: /etc/hosts: Permission denied\n');
  });
  it('sudo tee -a appends (tee runs as root and reads the piped text); plain tee is refused', () => {
    const r = play('linux-bash', 'network-hosts', '~', "echo '203.0.113.50 newsrv' | sudo tee -a /etc/hosts", 'pw');
    expect(file(r.state, '/etc/hosts')?.endsWith('203.0.113.50 newsrv\n')).toBe(true);
    expect(r.out).toBe('203.0.113.50 newsrv\n');
    expect(play('linux-bash', 'network-hosts', '~', 'echo z | tee -a /etc/hosts').err).toBe("tee: /etc/hosts: Permission denied\n");
  });
  it('cmd.exe and PowerShell answer Access denied for a protected path unless elevated', () => {
    expect(play('windows-cmd', 'network-hosts', '~', 'echo x >> %SystemRoot%\\System32\\drivers\\etc\\hosts').err).toBe('Access is denied.\n');
    expect(play('windows-pwsh', 'network-hosts', '~', "'x' >> $env:SystemRoot\\System32\\drivers\\etc\\hosts").err).toBe("Out-File: Access to the path 'C:\\Windows\\System32\\drivers\\etc\\hosts' is denied.\n");
    expect(play('windows-pwsh', 'network-hosts', '~', "Add-Content $env:SystemRoot\\System32\\drivers\\etc\\hosts 'x'").err).toBe("Add-Content: Access to the path 'C:\\Windows\\System32\\drivers\\etc\\hosts' is denied.\n");
    expect(play('windows-cmd', 'network-hosts-admin', '~', 'echo 203.0.113.50 newsrv>> %SystemRoot%\\System32\\drivers\\etc\\hosts').err).toBe('');
  });
  it('the sudo password question is shown once, even when the pending line is replayed', () => {
    let state = createSession('linux-bash', 'network-hosts', { cwd: '~' });
    const first = submit(state, 'sudo cat /etc/hosts');
    state = first.state;
    const second = submit(state, 'pw');
    expect(first.events.filter((e) => e.type === 'question')).toHaveLength(1);
    expect(second.events.filter((e) => e.type === 'question')).toHaveLength(0);
  });
});

describe('fixtures: apparent file sizes and extra processes', () => {
  it('meta.size gives a placeholder file its apparent size', () => {
    expect(play('linux-bash', 'shell-media', '~/Videos', 'find . -type f -size +100M').out).toBe('./raw/session.mov\n./talk-2025.mp4\n');
  });
  it('procs.extra adds processes to the defaults; window: true lets taskkill close them without /f', () => {
    expect(play('windows-cmd', 'system-procs-win', '~', 'tasklist /fi "imagename eq nginx.exe"').out).toContain('nginx.exe                     3104');
    const r = play('windows-cmd', 'system-procs-win', '~', 'taskkill /im python.exe');
    expect(r.out).toContain('PID 4310');
    expect(r.state.world.procs.processes.some((p) => p.name === 'python')).toBe(false);
  });
});

describe('closing the terminal and .NET enum order', () => {
  it('exit hangs up the plain & jobs; the nohup job keeps running', () => {
    const r = play('linux-bash', 'system-jobs', '~', 'nohup ./backup.sh > backup.log 2>&1 &', 'sleep 300 &', 'exit');
    const jobs = r.state.world.procs.jobs;
    expect(jobs.find((j) => j.command.startsWith('nohup'))).toMatchObject({ nohup: true, state: 'running' });
    expect(jobs.find((j) => j.command === 'sleep 300 &' || j.command === 'sleep 300')).toMatchObject({ nohup: false, state: 'terminated' });
  });
  it('Sort-Object Status sorts services by the enum value: Stopped (1) before Running (4)', () => {
    const out = play('windows-pwsh', 'text-lab', '~', 'Get-Service | Sort-Object Status').out;
    expect(out.indexOf('Stopped')).toBeLessThan(out.indexOf('Running'));
  });
});
