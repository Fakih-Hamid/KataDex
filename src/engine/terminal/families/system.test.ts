import { describe, expect, it } from 'vitest';
import { createSession, submit } from '../session.ts';
import type { ShellProfileId, TerminalEvent, TerminalState } from '../types.ts';
import { lookup } from '../vfs.ts';
import { familyCollisions, familyForSkill } from './index.ts';

const BASH: ShellProfileId = 'linux-bash';
const ZSH: ShellProfileId = 'macos-zsh';
const CMD: ShellProfileId = 'windows-cmd';
const PWSH: ShellProfileId = 'windows-pwsh';

interface Ran {
  readonly state: TerminalState;
  /** stdout + stderr + questions of the last line. */
  readonly out: string;
  /** Events of the last line. */
  readonly last: TerminalEvent[];
  /** Every event of every line. */
  readonly events: TerminalEvent[];
}

function run(profile: ShellProfileId, fixture: string, ...lines: string[]): Ran {
  let state = createSession(profile, fixture, { cwd: '~' });
  let out = '';
  let last: TerminalEvent[] = [];
  const events: TerminalEvent[] = [];
  for (const line of lines) {
    const r = submit(state, line);
    state = r.state;
    last = [...r.events];
    events.push(...r.events);
    out = r.events.map((e) => (e.type === 'output' ? e.text : e.type === 'question' ? e.text : '')).join('');
  }
  return { state, out, last, events };
}

const errorCode = (r: Ran) => r.last.find((e) => e.type === 'error')?.type === 'error' ? (r.last.find((e) => e.type === 'error') as { code: string }).code : undefined;
const notes = (r: Ran) => r.events.filter((e) => e.type === 'simulator-note').map((e) => ('text' in e ? String(e.text) : '')).join('\n');
const pids = (r: Ran) => r.state.world.procs.processes.map((p) => p.pid);

describe('system family: wiring', () => {
  it('owns every system skill without collisions', () => {
    expect(familyCollisions()).toEqual([]);
    for (const skill of ['perms.whoami', 'perms.sudo', 'proc.kill', 'service.restart', 'logs.journal', 'disk.usage', 'sys.info']) {
      expect(familyForSkill(`terminal.${skill}`)?.id).toBe('system');
    }
  });
});

describe('perms: identity and sudo', () => {
  it('id prints uid, gid and groups per platform', () => {
    expect(run(BASH, 'system-perms', 'id').out).toBe('uid=1000(user) gid=1000(user) groups=1000(user),4(adm),27(sudo),999(docker)\n');
    expect(run(ZSH, 'system-perms', 'id').out).toContain('uid=501(user) gid=20(staff)');
    expect(run(BASH, 'system-perms', 'whoami').out).toBe('user\n');
    expect(run(BASH, 'system-perms', 'groups').out).toContain('sudo');
    expect(run(ZSH, 'system-perms', 'groups').out).toContain('admin');
  });

  it('sudo asks a password (any line is accepted) and runs the command as root', () => {
    const asked = run(BASH, 'system-perms', 'sudo whoami');
    expect(asked.out).toContain('[sudo] password for user:');
    const done = run(BASH, 'system-perms', 'sudo whoami', 'pw');
    expect(done.out).toContain('root');
    expect(run(ZSH, 'system-perms', 'sudo whoami').out).toContain('Password:');
  });

  it('sudo cannot run a shell builtin', () => {
    expect(run(BASH, 'system-perms', 'sudo cd /root', 'pw').out).toContain('sudo: cd: command not found');
  });

  it('sudo -l lists what the user may run', () => {
    expect(run(BASH, 'system-perms', 'sudo -l', 'pw').out).toContain('(ALL : ALL) ALL');
  });

  it('whoami /groups shows Medium before and High after elevation', () => {
    expect(run(CMD, 'system-perms', 'whoami /groups').out).toContain('Medium Mandatory Level');
    expect(run(PWSH, 'system-perms', 'Start-Process pwsh -Verb RunAs', 'Y', 'whoami /groups').out).toContain('High Mandatory Level');
    expect(run(CMD, 'system-perms', 'runas /user:Administrator "cmd"', 'pw', 'whoami /groups').out).toContain('High Mandatory Level');
  });

  it('declining UAC cancels the elevation', () => {
    const r = run(PWSH, 'system-perms', 'Start-Process pwsh -Verb RunAs', 'N');
    expect(errorCode(r)).toBe('permission-denied');
  });
});

describe('perms: viewing and changing modes', () => {
  it('ls -l on an operand shows mode and owner columns', () => {
    const r = run(BASH, 'system-perms', 'ls -l site');
    expect(r.out).toMatch(/-rw-r--r-- +1 root +root/);
  });

  it('stat prints the octal mode with GNU and BSD formats', () => {
    expect(run(BASH, 'system-perms', 'stat -c %a secret.txt').out).toBe('644\n');
    expect(run(ZSH, 'system-perms', 'stat -f %Lp secret.txt').out).toBe('644\n');
  });

  it('chmod accepts octal and symbolic modes', () => {
    const r = run(BASH, 'system-perms', 'chmod 600 secret.txt', 'chmod u+x deploy.sh', 'stat -c %a secret.txt deploy.sh');
    expect(r.out).toBe('600\n744\n');
  });

  it('chmod on a root file without sudo is refused, with sudo it works', () => {
    expect(errorCode(run(BASH, 'system-perms', 'chmod g+w site/index.html'))).toBe('permission-denied');
    expect(run(BASH, 'system-perms', 'sudo chmod g+w site/index.html', 'pw', 'stat -c %a site/index.html').out).toBe('664\n');
  });

  it('chown needs root and -R walks the tree', () => {
    expect(run(BASH, 'system-perms', 'chown -R user:www-data site').out).toContain("changing ownership of 'site': Operation not permitted");
    const r = run(BASH, 'system-perms', 'sudo chown -R user:www-data site', 'pw', 'ls -l site');
    expect(r.out).toMatch(/user +www-data/);
    expect(r.out).not.toMatch(/root/);
  });

  it('BSD chown rejects an unknown user name', () => {
    expect(run(ZSH, 'system-perms', 'chown docker notes.txt').out).toContain('chown: docker: illegal user name');
  });

  it('umask prints and sets the mask, symbolic with -S', () => {
    expect(run(BASH, 'system-perms', 'umask').out).toBe('0022\n');
    expect(run(BASH, 'system-perms', 'umask 077', 'umask -S').out).toBe('u=rwx,g=,o=\n');
  });
});

describe('perms: Windows ACLs and ownership', () => {
  it('icacls lists explicit and inherited entries', () => {
    const r = run(CMD, 'system-perms', 'icacls Reports');
    expect(r.out).toContain('BUILTIN\\Users:(OI)(CI)(RX)');
    expect(r.out).toContain('Successfully processed 1 files; Failed processing 0 files');
  });

  it('icacls /grant needs elevation on a folder owned by Administrators', () => {
    expect(errorCode(run(CMD, 'system-perms', 'icacls Reports /grant Users:(OI)(CI)M'))).toBe('permission-denied');
    const r = run(CMD, 'system-perms', 'runas /user:Administrator "cmd"', 'pw', 'icacls Reports /grant Users:(OI)(CI)M', 'icacls Reports');
    expect(r.out).toContain('BUILTIN\\Users:(OI)(CI)(M)');
  });

  it('icacls /remove drops every entry of an account', () => {
    const r = run(PWSH, 'system-perms', 'icacls .\\Public /remove Everyone', 'icacls .\\Public');
    expect(r.out).not.toContain('Everyone');
  });

  it('Get-Acl shows the owner', () => {
    expect(run(PWSH, 'system-perms', 'Get-Acl .\\Reports').out).toContain('BUILTIN\\Administrators');
  });

  it('takeown is denied until the console is elevated', () => {
    expect(errorCode(run(CMD, 'system-perms', 'takeown /f Reports /r'))).toBe('permission-denied');
    expect(run(CMD, 'system-perms', 'runas /user:Administrator "cmd"', 'pw', 'takeown /f Reports /r').out).toContain('SUCCESS');
  });
});

describe('processes: listing and top', () => {
  it('plain ps lists only this terminal; ps aux lists everything', () => {
    expect(run(BASH, 'system-procs-linux', 'ps').out).not.toContain('nginx');
    expect(run(BASH, 'system-procs-linux', 'ps aux').out).toContain('nginx: master process');
    expect(run(ZSH, 'system-procs-mac', 'ps aux').out).toContain('_www');
    expect(run(BASH, 'system-procs-linux', 'ps -ef').out).toMatch(/^UID +PID +PPID/);
  });

  it('pgrep matches names; -a / -lf show the command line', () => {
    expect(run(BASH, 'system-procs-linux', 'pgrep -a python').out).toBe('3301 python3 train.py --epochs 50\n3302 python3 -m http.server 8000\n');
    expect(run(BASH, 'system-procs-linux', 'pgrep train').out).toBe('');
    expect(run(ZSH, 'system-procs-mac', 'pgrep -lf train').out).toBe('3301 python3 train.py --epochs 50\n');
  });

  it('top draws one frame and q quits; sort keys differ between GNU and BSD', () => {
    const linux = run(BASH, 'system-procs-linux', 'top');
    expect(linux.out).toMatch(/^top - 09:00:00 up 3 days/);
    expect(linux.out).toContain('report-gen');
    expect(run(BASH, 'system-procs-linux', 'top', 'q').state.world.procs.foreground).toBeFalsy();
    expect(run(ZSH, 'system-procs-mac', 'top -o %MEM').out).toContain('invalid argument -o: %MEM');
    expect(run(ZSH, 'system-procs-mac', 'top -o mem').out).toContain('java');
  });

  it('htop is not installed', () => {
    expect(run(BASH, 'system-procs-linux', 'htop').out).toContain('htop');
  });

  it('Get-Process and tasklist list Windows processes', () => {
    expect(run(PWSH, 'home-basic', 'Get-Process -Name report-gen').out).toContain('2301');
    expect(errorCode(run(PWSH, 'home-basic', 'Get-Process -Name report-gen.exe'))).toBe('no-such-process');
    expect(run(CMD, 'home-basic', 'tasklist /fi "imagename eq report-gen.exe"').out).toContain('report-gen.exe');
    expect(run(CMD, 'home-basic', 'tasklist /fi "imagename eq report-gen"').out).toContain('No tasks are running');
    expect(run(CMD, 'home-basic', 'tasklist /v').out).toContain('CPU Time');
  });
});

describe('processes: signals', () => {
  it('kill sends TERM and lets the program remove its lock file', () => {
    const r = run(BASH, 'system-procs-linux', 'kill 3410');
    expect(pids(r)).not.toContain(3410);
    expect(lookup(r.state.vfs, '/home/user/indexer.lock')).toBeUndefined();
  });

  it('kill -9 ends it at once and leaves a stale lock', () => {
    const r = run(BASH, 'system-procs-linux', 'kill -9 3410');
    expect(pids(r)).not.toContain(3410);
    expect(lookup(r.state.vfs, '/home/user/indexer.lock')).toBeDefined();
  });

  it('kill -l lists signal names', () => {
    expect(run(BASH, 'system-procs-linux', 'kill -l').out).toContain('SIGKILL');
  });

  it('kill of a root process is refused without sudo', () => {
    expect(run(BASH, 'system-procs-linux', 'kill 3100').out).toContain('Operation not permitted');
    expect(run(ZSH, 'system-procs-mac', 'kill 3100').out).toContain('kill: kill 3100 failed: operation not permitted');
    expect(pids(run(ZSH, 'system-procs-mac', 'sudo kill 3100', 'pw'))).not.toContain(3100);
  });

  it('killall needs the exact name, pkill matches a part', () => {
    expect(run(BASH, 'system-procs-linux', 'killall python').out).toContain('python: no process found');
    const r = run(BASH, 'system-procs-linux', 'pkill python');
    expect(pids(r)).not.toContain(3301);
    expect(pids(r)).not.toContain(3302);
  });

  it('Stop-Process -Id ends a process; -WhatIf only previews', () => {
    expect(pids(run(PWSH, 'home-basic', 'Stop-Process -Id 2301'))).not.toContain(2301);
    const preview = run(PWSH, 'home-basic', 'Stop-Process -Name report-gen -WhatIf');
    expect(preview.out).toContain('What if: Performing the operation "Stop-Process"');
    expect(pids(preview)).toContain(2301);
  });

  it('taskkill needs /f for a program without a window', () => {
    expect(errorCode(run(CMD, 'home-basic', 'taskkill /pid 2301'))).toBe('permission-denied');
    const r = run(CMD, 'home-basic', 'taskkill /pid 2301 /f');
    expect(r.out).toContain('SUCCESS: The process with PID 2301 has been terminated.');
    expect(pids(r)).not.toContain(2301);
    expect(errorCode(run(CMD, 'home-basic', 'taskkill /im report-gen /f'))).toBe('no-such-process');
  });
});

describe('processes: jobs and nohup', () => {
  it('bg resumes a stopped job in the background', () => {
    const r = run(BASH, 'system-procs-linux', 'bg', 'jobs');
    expect(r.out).toContain('Running');
    expect(r.out).toContain('sleep 600');
  });

  it('& starts a background job and frees the prompt', () => {
    const r = run(BASH, 'system-jobs', 'sleep 300 &');
    expect(r.state.world.procs.foreground).toBeFalsy();
    expect(r.state.world.procs.jobs.some((j) => j.command.startsWith('sleep 300'))).toBe(true);
  });

  it('nohup appends to nohup.out without a redirection', () => {
    const r = run(ZSH, 'system-jobs', 'nohup ./backup.sh &');
    expect(r.out).toContain('appending output to nohup.out');
    expect(lookup(r.state.vfs, '/Users/user/nohup.out')).toBeDefined();
  });

  it('nohup with a redirection writes its notice into the log', () => {
    const r = run(BASH, 'system-jobs', 'nohup ./backup.sh > backup.log 2>&1 &', 'cat backup.log');
    expect(r.out).toContain('nohup: ignoring input');
  });

  it('Start-Job needs a script block, then Get-Job lists it', () => {
    expect(errorCode(run(PWSH, 'system-jobs', 'Start-Job .\\build.ps1'))).toBe('too-many-arguments');
    expect(run(PWSH, 'system-jobs', 'Start-Job { .\\build.ps1 }', 'Get-Job').out).toContain('Running');
  });

  it('start takes a quoted first argument as the window title', () => {
    const r = run(CMD, 'system-jobs', 'start "build.cmd"');
    expect(r.state.world.procs.processes.some((p) => p.command === 'C:\\Windows\\system32\\cmd.exe')).toBe(true);
    const b = run(CMD, 'system-jobs', 'start /b build.cmd');
    expect(b.state.world.procs.processes.some((p) => p.command.includes('build.cmd'))).toBe(true);
  });
});

describe('services', () => {
  it('systemctl status shows the main pid', () => {
    const r = run(BASH, 'system-services', 'systemctl status nginx');
    expect(r.out).toContain('Active: active (running)');
    expect(r.out).toContain('Main PID: 812');
  });

  it('systemctl restart needs root', () => {
    expect(run(BASH, 'system-services', 'systemctl restart nginx').out).toContain('Interactive authentication required.');
    const r = run(BASH, 'system-services', 'sudo systemctl restart nginx', 'pw');
    expect(r.events.some((e) => e.type === 'service-changed')).toBe(true);
  });

  it('enable without --now does not start the unit', () => {
    const r = run(BASH, 'system-services', 'sudo systemctl enable postgresql', 'pw', 'systemctl is-active postgresql');
    expect(r.out).toBe('inactive\n');
    const now = run(BASH, 'system-services', 'sudo systemctl enable --now postgresql', 'pw', 'systemctl is-active postgresql');
    expect(now.out).toBe('active\n');
  });

  it('a unit whose precondition is missing fails until it is fixed', () => {
    expect(run(BASH, 'system-services', 'sudo systemctl restart backup', 'pw').out).toContain('Job for backup.service failed');
    const fixed = run(BASH, 'system-services', 'sudo mkdir -p /mnt/backup/home', 'pw', 'sudo systemctl restart backup', 'systemctl is-active backup');
    expect(fixed.out).toBe('active\n');
  });

  it('systemctl --failed lists failed units', () => {
    expect(run(BASH, 'system-services', 'systemctl --failed').out).toContain('backup.service');
  });

  it('launchctl needs a domain target and root for the system domain', () => {
    expect(errorCode(run(ZSH, 'system-services-mac', 'launchctl print com.example.agent'))).toBe('usage');
    expect(run(ZSH, 'system-services-mac', 'launchctl print system/com.example.agent').out).toContain('pid = 902');
    expect(errorCode(run(ZSH, 'system-services-mac', 'launchctl kickstart -k system/com.example.agent'))).toBe('permission-denied');
  });

  it('macOS has no systemctl and Linux has no launchctl', () => {
    expect(run(ZSH, 'system-services-mac', 'systemctl status').out).toContain('zsh: command not found: systemctl');
    expect(run(BASH, 'system-services', 'launchctl list').out).toContain('launchctl: command not found');
  });

  it('Get-Service uses the service name; Restart-Service needs elevation', () => {
    expect(run(PWSH, 'system-services', "Get-Service -Name 'Spooler'").out).toContain('Running');
    expect(errorCode(run(PWSH, 'system-services', "Get-Service -Name 'Print Spooler'"))).toBe('no-such-path');
    expect(run(PWSH, 'system-services', "Restart-Service -Name 'Spooler'").out).toContain("Cannot open 'Spooler' service");
  });

  it('sc config needs a space after the equals sign', () => {
    const glued = run(CMD, 'system-services', 'runas /user:Administrator "cmd"', 'pw', 'sc config W32Time start=auto');
    expect(errorCode(glued)).toBe('usage');
    const ok = run(CMD, 'system-services', 'runas /user:Administrator "cmd"', 'pw', 'sc config W32Time start= auto');
    expect(ok.out).toContain('[SC] ChangeServiceConfig SUCCESS');
  });

  it('net stop without elevation prints System error 5', () => {
    expect(run(CMD, 'system-services', 'net stop Spooler').out).toContain('System error 5 has occurred.');
  });
});

describe('logs', () => {
  it('journalctl -u filters by unit, -p by priority', () => {
    expect(run(BASH, 'system-services', 'journalctl -u backup').out).toContain('/mnt/backup/home');
    expect(run(BASH, 'system-services', 'journalctl -u backup.sh').out).toContain('-- No entries --');
    expect(run(BASH, 'system-services', 'journalctl -p err').out).toContain('backup');
  });

  it('log show reads the unified log on macOS', () => {
    expect(run(ZSH, 'system-services-mac', "log show --last 1h --predicate 'process == \"sshd\"'").out).toContain('203.0.113.7');
  });

  it('Get-WinEvent replaces Get-EventLog in PowerShell 7', () => {
    expect(run(PWSH, 'system-services', 'Get-WinEvent -LogName System -MaxEvents 5').out).toContain('ProviderName');
    expect(errorCode(run(PWSH, 'system-services', 'Get-EventLog -LogName System -Newest 5'))).toBe('command-not-found');
  });

  it('wevtutil qe prints text with /f:text', () => {
    expect(run(CMD, 'system-services', 'wevtutil qe Application /c:5 /rd:true /f:text').out).toContain('Event[0]');
  });
});

describe('disk', () => {
  it('df reports the filesystem use (GNU and BSD headers)', () => {
    expect(run(BASH, 'system-disk', 'df -h /').out).toMatch(/Filesystem +Size +Used +Avail +Use% +Mounted on/);
    expect(run(BASH, 'system-disk', 'df -h /').out).toContain('90%');
    expect(run(ZSH, 'system-disk', 'df -h /').out).toContain('Capacity');
  });

  it('a deleted file held open keeps its space until the process ends', () => {
    expect(run(BASH, 'system-disk', 'rm logs/app.log', 'df -h /').out).toContain('90%');
    expect(run(BASH, 'system-disk', 'rm logs/app.log', 'kill 2210', 'df -h /').out).toContain('84%');
  });

  it('du -d 1 includes hidden folders; du -sh * skips them', () => {
    expect(run(BASH, 'system-disk', 'du -h -d 1').out).toContain('./.cache');
    expect(run(BASH, 'system-disk', 'du -sh *').out).not.toContain('.cache');
  });

  it('BSD du has no --max-depth', () => {
    expect(errorCode(run(ZSH, 'system-disk', 'du -h --max-depth=1'))).toBe('invalid-option');
    expect(run(BASH, 'system-disk', 'du -h --max-depth=1').out).toContain('./.cache');
  });

  it('Windows reports free space per drive', () => {
    expect(run(PWSH, 'system-disk', 'Get-PSDrive -PSProvider FileSystem').out).toContain('79.85');
    expect(run(CMD, 'system-disk', 'fsutil volume diskfree C:').out).toContain('Total free bytes');
  });
});

describe('system information', () => {
  it('free -h and uptime on Linux', () => {
    expect(run(BASH, 'system-jobs', 'free -h').out).toContain('4.5Gi');
    expect(run(BASH, 'system-jobs', 'uptime').out).toContain('load average: 1.08, 0.97, 0.88');
  });

  it('vm_stat, uptime and sw_vers on macOS', () => {
    expect(run(ZSH, 'system-jobs', 'vm_stat').out).toContain('Mach Virtual Memory Statistics');
    expect(run(ZSH, 'system-jobs', 'uptime').out).toContain('load averages: 1.08 0.97 0.88');
    expect(run(ZSH, 'system-jobs', 'sw_vers').out).toContain('14.5');
    expect(run(ZSH, 'system-jobs', 'free -h').out).toContain('zsh: command not found: free');
  });

  it('uname reports the kernel per platform', () => {
    expect(run(BASH, 'system-jobs', 'uname').out).toBe('Linux\n');
    expect(run(ZSH, 'system-jobs', 'uname -r').out).toBe('23.5.0\n');
  });

  it('os-release exists on Linux only', () => {
    expect(run(BASH, 'system-info-linux', 'cat /etc/os-release').out).toContain('VERSION_ID="24.04"');
    expect(errorCode(run(ZSH, 'system-jobs', 'cat /etc/os-release'))).toBe('no-such-path');
  });

  it('Windows version and memory', () => {
    expect(run(CMD, 'system-jobs', 'ver').out).toContain('Microsoft Windows [Version 10.0.22631');
    expect(run(CMD, 'system-jobs', 'systeminfo').out).toMatch(/Available Physical Memory: +4,601 MB/);
    expect(run(PWSH, 'system-jobs', 'Get-ComputerInfo -Property *version').out).toContain('10.0.22631');
    expect(errorCode(run(PWSH, 'system-jobs', 'uname -r'))).toBe('command-not-found');
  });

  it('system notes never claim a real machine', () => {
    expect(notes(run(BASH, 'system-perms', 'sudo whoami', 'pw'))).not.toMatch(/@/);
  });
});
