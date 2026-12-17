/**
 * Default world: the fictional `lab` machine every session starts from, per profile. Fixtures override
 * any slice through their optional `world` section (see `createWorld`). All names, addresses, keys and
 * dates are fictional: documentation IP ranges, the `lab.example` domain, obviously fake key material.
 */
import { homeRelative } from '../fixture-rules.ts';
import type { ShellProfileId, Vfs } from '../types.ts';
import { createEnv, isWindowsProfile } from './env.ts';
import { repoRootFor } from './git.ts';
import type {
  ContainerSlice,
  GitRemote,
  GitSlice,
  IdentitySlice,
  NetSlice,
  PackageInfo,
  PackageSlice,
  ProcSlice,
  Process,
  RemoteSlice,
  ServiceSlice,
  SystemSlice,
  World,
} from './types.ts';
import { commitHash } from './git.ts';

export const LAB_NOW = { date: '2025-06-15', time: '09:00:00' } as const;

function identityFor(profile: ShellProfileId): IdentitySlice {
  switch (profile) {
    case 'linux-bash':
      return { user: 'user', uid: 1000, gid: 1000, groups: ['user', 'adm', 'sudo', 'docker'], host: 'lab', fqdn: 'lab.lab.example', sudoAllowed: true, sudoCached: false, elevated: false, developerMode: false };
    case 'macos-zsh':
      return { user: 'user', uid: 501, gid: 20, groups: ['staff', 'admin', 'everyone'], host: 'lab', fqdn: 'lab.lab.example', sudoAllowed: true, sudoCached: false, elevated: false, developerMode: false };
    default:
      return { user: 'user', uid: 1001, gid: 513, groups: ['Users', 'Remote Desktop Users'], host: 'LAB', fqdn: 'LAB.lab.example', sudoAllowed: false, sudoCached: false, elevated: false, developerMode: true };
  }
}

function proc(pid: number, ppid: number, user: string, name: string, command: string, cpu: number, mem: number, extra: Partial<Process> = {}): Process {
  return { pid, ppid, user, name, command, cpu, mem, rssKb: Math.round(mem * 81920), state: 'S', start: '08:30', tty: '?', handlesTerm: true, ...extra };
}

function procsFor(profile: ShellProfileId): ProcSlice {
  const posix = profile === 'linux-bash' || profile === 'macos-zsh';
  const processes: Process[] = posix
    ? [
        proc(1, 0, 'root', profile === 'linux-bash' ? 'systemd' : 'launchd', profile === 'linux-bash' ? '/sbin/init' : '/sbin/launchd', 0.0, 0.1),
        proc(540, 1, 'root', 'cron', '/usr/sbin/cron -f', 0.0, 0.0, { unit: 'cron.service' }),
        proc(612, 1, 'root', 'sshd', 'sshd: /usr/sbin/sshd -D [listener] 0 of 10-100 startups', 0.0, 0.1, { unit: 'ssh.service' }),
        proc(812, 1, 'root', 'nginx', 'nginx: master process /usr/sbin/nginx -g daemon off;', 0.0, 0.1, { unit: 'nginx.service' }),
        proc(813, 812, 'www-data', 'nginx', 'nginx: worker process', 0.1, 0.1, { unit: 'nginx.service' }),
        proc(1500, 1, 'user', profile === 'linux-bash' ? 'bash' : 'zsh', profile === 'linux-bash' ? '-bash' : '-zsh', 0.0, 0.1, { tty: 'pts/0', start: '09:00' }),
        proc(2210, 1, 'user', 'sync-agent', 'sync-agent --watch /home/user/Documents', 0.3, 0.4, { start: '08:45' }),
        proc(2301, 1, 'user', 'report-gen', 'report-gen --all', 97.5, 2.1, { state: 'R', start: '08:52', handlesTerm: false }),
      ]
    : [
        proc(4, 0, 'SYSTEM', 'System', 'System', 0.1, 0.0),
        proc(812, 700, 'SYSTEM', 'svchost', 'C:\\Windows\\system32\\svchost.exe -k LocalSystemNetworkRestricted', 0.0, 0.3),
        proc(1320, 700, 'SYSTEM', 'spoolsv', 'C:\\Windows\\System32\\spoolsv.exe', 0.0, 0.2),
        proc(1500, 1480, 'user', profile === 'windows-pwsh' ? 'pwsh' : 'cmd', profile === 'windows-pwsh' ? '"C:\\Program Files\\PowerShell\\7\\pwsh.exe"' : 'C:\\Windows\\system32\\cmd.exe', 0.2, 1.1, { tty: 'console', start: '09:00' }),
        proc(1480, 1, 'user', 'explorer', 'C:\\Windows\\explorer.exe', 0.4, 1.6),
        proc(2210, 1480, 'user', 'sync-agent', 'C:\\Tools\\sync-agent.exe --watch C:\\Users\\user\\Documents', 0.3, 0.4, { start: '08:45' }),
        proc(2301, 1480, 'user', 'report-gen', 'C:\\Tools\\report-gen.exe --all', 97.5, 2.1, { state: 'R', start: '08:52', handlesTerm: false }),
      ];
  return { processes, jobs: [], nextPid: 4242, foreground: null, shellPid: 1500, lastBackgroundPid: null };
}

function servicesFor(): ServiceSlice {
  const at = (t: string) => `2025-06-12 ${t}`;
  return {
    units: [
      { name: 'nginx.service', description: 'A high performance web server and a reverse proxy server', active: 'active', sub: 'running', enabled: 'enabled', mainPid: 812, exec: '/usr/sbin/nginx -g daemon off;', since: at('08:30:12'), memoryMb: 6.1, unitFile: '/usr/lib/systemd/system/nginx.service' },
      { name: 'ssh.service', description: 'OpenBSD Secure Shell server', active: 'active', sub: 'running', enabled: 'enabled', mainPid: 612, exec: '/usr/sbin/sshd -D', since: at('08:30:09'), memoryMb: 4.2, unitFile: '/usr/lib/systemd/system/ssh.service' },
      { name: 'cron.service', description: 'Regular background program processing daemon', active: 'active', sub: 'running', enabled: 'enabled', mainPid: 540, exec: '/usr/sbin/cron -f', since: at('08:30:08'), memoryMb: 1.1, unitFile: '/usr/lib/systemd/system/cron.service' },
      { name: 'backup.service', description: 'Nightly backup of /home', active: 'failed', sub: 'failed', enabled: 'disabled', mainPid: null, exec: '/usr/local/bin/backup.sh', since: '2025-06-15 02:00:03', unitFile: '/etc/systemd/system/backup.service' },
      { name: 'postgresql.service', description: 'PostgreSQL RDBMS', active: 'inactive', sub: 'dead', enabled: 'disabled', mainPid: null, exec: '/usr/lib/postgresql/16/bin/postgres', since: at('08:30:00'), unitFile: '/usr/lib/systemd/system/postgresql.service' },
    ],
    journal: [
      { time: at('08:30:08'), host: 'lab', unit: 'cron.service', ident: 'systemd', pid: 1, priority: 6, message: 'Started cron.service - Regular background program processing daemon.' },
      { time: at('08:30:09'), host: 'lab', unit: 'ssh.service', ident: 'sshd', pid: 612, priority: 6, message: 'Server listening on 0.0.0.0 port 22.' },
      { time: at('08:30:12'), host: 'lab', unit: 'nginx.service', ident: 'systemd', pid: 1, priority: 6, message: 'Started nginx.service - A high performance web server and a reverse proxy server.' },
      { time: '2025-06-14 22:10:41', host: 'lab', unit: 'nginx.service', ident: 'nginx', pid: 813, priority: 4, message: 'upstream response time 2.304s for /status' },
      { time: '2025-06-15 02:00:01', host: 'lab', unit: 'backup.service', ident: 'systemd', pid: 1, priority: 6, message: 'Starting backup.service - Nightly backup of /home...' },
      { time: '2025-06-15 02:00:03', host: 'lab', unit: 'backup.service', ident: 'backup.sh', pid: 3101, priority: 3, message: 'rsync: [receiver] mkdir "/mnt/backup/home" failed: No such file or directory (2)' },
      { time: '2025-06-15 02:00:03', host: 'lab', unit: 'backup.service', ident: 'systemd', pid: 1, priority: 3, message: 'backup.service: Main process exited, code=exited, status=11/n/a' },
      { time: '2025-06-15 02:00:03', host: 'lab', unit: 'backup.service', ident: 'systemd', pid: 1, priority: 4, message: "backup.service: Failed with result 'exit-code'." },
      { time: '2025-06-15 08:59:58', host: 'lab', unit: 'ssh.service', ident: 'sshd', pid: 3320, priority: 6, message: 'Accepted publickey for user from 192.0.2.50 port 51022 ssh2: ED25519 SHA256:AAAAexampleKEYfingerprint' },
    ],
    winServices: [
      { name: 'Spooler', displayName: 'Print Spooler', status: 'Running', startType: 'Automatic', pid: 1320 },
      { name: 'W32Time', displayName: 'Windows Time', status: 'Stopped', startType: 'Manual', pid: null },
      { name: 'wuauserv', displayName: 'Windows Update', status: 'Running', startType: 'Manual', pid: 812 },
      { name: 'sshd', displayName: 'OpenSSH SSH Server', status: 'Stopped', startType: 'Disabled', pid: null },
      { name: 'BackupAgent', displayName: 'Lab Backup Agent', status: 'Stopped', startType: 'Automatic', pid: null },
    ],
    eventLog: [
      { index: 1201, time: '2025-06-15 02:00:03', log: 'Application', level: 'Error', source: 'BackupAgent', eventId: 1001, message: 'Backup failed: the destination \\\\backup.lab.example\\home is not reachable.' },
      { index: 1202, time: '2025-06-15 08:30:15', log: 'System', level: 'Information', source: 'Service Control Manager', eventId: 7036, message: 'The Print Spooler service entered the running state.' },
      { index: 1203, time: '2025-06-15 08:31:02', log: 'System', level: 'Warning', source: 'Time-Service', eventId: 129, message: 'NtpClient was unable to set a domain peer to use as a time source.' },
    ],
  };
}

function systemFor(): SystemSlice {
  return {
    now: LAB_NOW,
    bootTime: { date: '2025-06-12', time: '08:30:00' },
    users: 1,
    loadAverage: [1.08, 0.97, 0.88],
    cpus: 4,
    cpuModel: 'Example Lab CPU @ 2.40GHz',
    filesystems: [
      { source: '/dev/sda2', fstype: 'ext4', mount: '/', sizeKb: 51290592, usedKb: 21474836, includeVfs: true },
      { source: 'tmpfs', fstype: 'tmpfs', mount: '/run', sizeKb: 816940, usedKb: 1620, includeVfs: false },
      { source: '/dev/sda1', fstype: 'vfat', mount: '/boot/efi', sizeKb: 524252, usedKb: 6220, includeVfs: false },
      { source: 'C:', fstype: 'NTFS', mount: 'C:\\', sizeKb: 249403392, usedKb: 141033472, includeVfs: true, drive: 'C', label: '' },
    ],
    memory: { totalKb: 8167000, usedKb: 3120000, freeKb: 1890000, sharedKb: 210000, buffCacheKb: 3157000, availableKb: 4712000, swapTotalKb: 2097148, swapUsedKb: 0 },
    os: {
      linux: { kernelName: 'Linux', kernelRelease: '6.8.0-41-generic', machine: 'x86_64', prettyName: 'Ubuntu 24.04 LTS', version: '24.04', build: '6.8.0-41-generic' },
      macos: { kernelName: 'Darwin', kernelRelease: '23.5.0', machine: 'arm64', prettyName: 'macOS 14.5', version: '14.5', build: '23F79' },
      windows: { kernelName: 'Windows_NT', kernelRelease: '10.0.22631', machine: 'AMD64', prettyName: 'Microsoft Windows 11 Pro', version: '23H2', build: '22631' },
    },
  };
}

function netFor(profile: ShellProfileId): NetSlice {
  const ifName = profile === 'linux-bash' ? 'eth0' : profile === 'macos-zsh' ? 'en0' : 'Ethernet';
  const lo = profile === 'macos-zsh' ? 'lo0' : profile === 'linux-bash' ? 'lo' : 'Loopback Pseudo-Interface 1';
  return {
    interfaces: [
      { name: lo, mac: '00:00:00:00:00:00', mtu: 65536, up: true, ipv4: [{ address: '127.0.0.1', prefix: 8 }], ipv6: [{ address: '::1', prefix: 128 }], loopback: true },
      { name: ifName, alias: 'Ethernet', mac: '02:00:5e:00:53:10', mtu: 1500, up: true, ipv4: [{ address: '192.0.2.10', prefix: 24 }], ipv6: [{ address: '2001:db8::10', prefix: 64 }], loopback: false },
    ],
    routes: [
      { destination: 'default', gateway: '192.0.2.1', iface: ifName, metric: 100 },
      { destination: '192.0.2.0/24', gateway: null, iface: ifName, metric: 100 },
    ],
    sockets: [
      { proto: 'tcp', localAddress: '0.0.0.0', localPort: 22, state: 'LISTEN', pid: 612, process: 'sshd' },
      { proto: 'tcp', localAddress: '0.0.0.0', localPort: 80, state: 'LISTEN', pid: 812, process: 'nginx' },
      { proto: 'tcp', localAddress: '0.0.0.0', localPort: 443, state: 'LISTEN', pid: 812, process: 'nginx' },
      { proto: 'tcp', localAddress: '127.0.0.1', localPort: 5432, state: 'LISTEN', pid: null, process: null },
      { proto: 'udp', localAddress: '127.0.0.53', localPort: 53, state: 'UNCONN', pid: 410, process: 'systemd-resolve' },
    ],
    dnsServer: '192.0.2.53',
    dns: [
      { name: 'lab.example', type: 'A', value: '203.0.113.10', ttl: 300 },
      { name: 'lab.example', type: 'AAAA', value: '2001:db8::10', ttl: 300 },
      { name: 'lab.example', type: 'MX', value: 'mail.lab.example', ttl: 3600, priority: 10 },
      { name: 'lab.example', type: 'TXT', value: 'v=spf1 mx -all', ttl: 3600 },
      { name: 'lab.example', type: 'NS', value: 'ns1.lab.example', ttl: 86400 },
      { name: 'www.lab.example', type: 'CNAME', value: 'lab.example', ttl: 300 },
      { name: 'mail.lab.example', type: 'A', value: '203.0.113.25', ttl: 3600 },
      { name: 'git.lab.example', type: 'A', value: '203.0.113.30', ttl: 300 },
      { name: 'ns1.lab.example', type: 'A', value: '198.51.100.53', ttl: 86400 },
      { name: 'offline.lab.example', type: 'A', value: '198.51.100.99', ttl: 300 },
      { name: '203.0.113.10', type: 'PTR', value: 'lab.example', ttl: 300 },
      { name: '203.0.113.25', type: 'PTR', value: 'mail.lab.example', ttl: 3600 },
    ],
    hosts: [
      { name: 'gateway', address: '192.0.2.1', reachable: true, latencies: [0.412, 0.398, 0.405, 0.421], hops: [{ address: '192.0.2.1', name: 'gateway', ms: 0.41 }], openPorts: [53, 80] },
      { name: 'lab.example', address: '203.0.113.10', reachable: true, latencies: [12.1, 11.8, 12.4, 12.0], hops: [{ address: '192.0.2.1', name: 'gateway', ms: 0.42 }, { address: '198.51.100.1', ms: 6.2 }, { address: '203.0.113.10', name: 'lab.example', ms: 12.1 }], openPorts: [22, 80, 443] },
      { name: 'mail.lab.example', address: '203.0.113.25', reachable: true, latencies: [14.3, 14.1, 14.6, 14.2], hops: [{ address: '192.0.2.1', name: 'gateway', ms: 0.4 }, { address: '198.51.100.1', ms: 6.3 }, { address: '203.0.113.25', name: 'mail.lab.example', ms: 14.3 }], openPorts: [25, 587] },
      { name: 'git.lab.example', address: '203.0.113.30', reachable: true, latencies: [13.0, 12.7, 13.2, 12.9], hops: [{ address: '192.0.2.1', name: 'gateway', ms: 0.4 }, { address: '203.0.113.30', name: 'git.lab.example', ms: 13.0 }], openPorts: [22, 443] },
      { name: 'offline.lab.example', address: '198.51.100.99', reachable: false, latencies: [], hops: [{ address: '192.0.2.1', name: 'gateway', ms: 0.4 }, { address: '198.51.100.1', ms: 6.1 }, { address: '*', ms: null }], openPorts: [] },
    ],
    http: [
      { url: 'http://lab.example/', status: 301, reason: 'Moved Permanently', headers: { server: 'nginx', 'content-type': 'text/html', location: 'https://lab.example/' }, body: '<html><body>301 Moved Permanently</body></html>\n' },
      { url: 'https://lab.example/', status: 200, reason: 'OK', headers: { server: 'nginx', 'content-type': 'text/html; charset=utf-8', 'content-length': '64', 'cache-control': 'no-cache' }, body: '<!doctype html>\n<title>Lab</title>\n<h1>Welcome to the lab</h1>\n' },
      { url: 'https://lab.example/status', status: 200, reason: 'OK', headers: { server: 'nginx', 'content-type': 'application/json' }, body: '{"service":"web","status":"ok","version":"1.4.2"}\n' },
      { url: 'https://lab.example/old-page', status: 302, reason: 'Found', headers: { server: 'nginx', location: '/new-page' }, body: '' },
      { url: 'https://lab.example/new-page', status: 200, reason: 'OK', headers: { server: 'nginx', 'content-type': 'text/plain' }, body: 'This page moved here.\n' },
      { url: 'https://lab.example/admin', status: 403, reason: 'Forbidden', headers: { server: 'nginx', 'content-type': 'text/html' }, body: '<html><body><h1>403 Forbidden</h1></body></html>\n' },
      { url: 'https://lab.example/files/tool.txt', status: 200, reason: 'OK', headers: { server: 'nginx', 'content-type': 'text/plain' }, body: 'lab tool 1.0\n' },
    ],
    certs: [
      { host: 'lab.example', subject: 'CN = lab.example', issuer: 'C = XX, O = Example Lab CA, CN = Example Lab Issuing CA', notBefore: '2025-03-01 00:00:00', notAfter: '2025-08-29 23:59:59', serial: '0A:1B:2C:3D:4E:5F:60:71', sans: ['lab.example', 'www.lab.example'], sha256Fingerprint: 'AA:AA:EX:AM:PL:E0:00:00' },
    ],
  };
}

function remoteFor(): RemoteSlice {
  return {
    hosts: [
      {
        name: 'lab.example',
        address: '203.0.113.10',
        shortName: 'lab',
        user: 'user',
        entries: {
          'notes.txt': 'Remote notes on lab.example\n',
          'www/index.html': '<!doctype html>\n<title>Lab</title>\n<h1>Welcome to the lab</h1>\n',
          '.ssh/authorized_keys': '',
        },
        hostKeyType: 'ED25519',
        hostKeyFingerprint: 'SHA256:AAAAexampleHOSTKEYfingerprintLAB0000000000',
      },
    ],
    vfsByHost: {},
    stack: [],
    current: 'local',
  };
}

function gitServers(): GitSlice {
  const tree1 = { 'README.md': '# Site\n', 'index.html': '<h1>Site</h1>\n' };
  const h1 = commitHash([], tree1, 'Initial commit', '2025-06-01 10:00:00');
  const tree2 = { ...tree1, 'style.css': 'body { margin: 0; }\n' };
  const h2 = commitHash([h1], tree2, 'Add stylesheet', '2025-06-10 14:30:00');
  const server: GitRemote = {
    name: 'origin',
    url: 'https://git.lab.example/team/site.git',
    branches: { main: h2 },
    commits: {
      [h1]: { hash: h1, parents: [], message: 'Initial commit', author: 'Lab Team <team@lab.example>', date: '2025-06-01 10:00:00', tree: tree1 },
      [h2]: { hash: h2, parents: [h1], message: 'Add stylesheet', author: 'Lab Team <team@lab.example>', date: '2025-06-10 14:30:00', tree: tree2 },
    },
  };
  return { repos: [], servers: [server] };
}

function pkg(manager: PackageInfo['manager'], name: string, version: string, installed: boolean, description: string, extra: Partial<PackageInfo> = {}): PackageInfo {
  return { manager, name, version, installed, description, sizeKb: 512, dependencies: [], ...extra };
}

function packagesFor(): PackageSlice {
  return {
    catalog: [
      pkg('apt', 'curl', '8.5.0-2ubuntu10.1', true, 'command line tool for transferring data with URL syntax'),
      pkg('apt', 'git', '1:2.43.0-1ubuntu7', true, 'fast, scalable, distributed revision control system'),
      pkg('apt', 'nginx', '1.24.0-2ubuntu7', true, 'small, powerful, scalable web/proxy server', { latest: '1.24.0-2ubuntu7.1' }),
      pkg('apt', 'htop', '3.3.0-4build1', false, 'interactive processes viewer'),
      pkg('apt', 'jq', '1.7.1-3build1', false, 'lightweight and flexible command-line JSON processor', { dependencies: ['libjq1'] }),
      pkg('apt', 'libjq1', '1.7.1-3build1', false, 'lightweight and flexible command-line JSON processor - shared library'),
      pkg('apt', 'tree', '2.1.1-2ubuntu3', false, 'displays an indented directory tree, in color'),
      pkg('apt', 'python3-venv', '3.12.3-0ubuntu2', false, 'venv module for python3 (default python3 version)'),
      pkg('brew', 'jq', '1.7.1', false, 'Lightweight and flexible command-line JSON processor'),
      pkg('brew', 'tree', '2.1.3', false, 'Display directories as trees (with optional color/HTML output)'),
      pkg('brew', 'htop', '3.3.0', false, 'Improved top (interactive process viewer)'),
      pkg('brew', 'wget', '1.24.5', true, 'Internet file retriever', { latest: '1.25.0' }),
      pkg('brew', 'git', '2.45.2', true, 'Distributed revision control system'),
      pkg('winget', 'Git', '2.45.2', true, 'Git for Windows', { id: 'Git.Git' }),
      pkg('winget', 'jq', '1.7.1', false, 'Command-line JSON processor', { id: 'jqlang.jq' }),
      pkg('winget', '7-Zip', '24.07', false, 'Free and open source file archiver', { id: '7zip.7zip' }),
      pkg('winget', 'Python 3.12', '3.12.4', false, 'Python programming language', { id: 'Python.Python.3.12' }),
      pkg('pip', 'requests', '2.32.3', false, 'Python HTTP for Humans.', { dependencies: ['urllib3', 'idna'] }),
      pkg('pip', 'urllib3', '2.2.2', false, 'HTTP library with thread-safe connection pooling'),
      pkg('pip', 'idna', '3.7', false, 'Internationalized Domain Names in Applications'),
      pkg('pip', 'rich', '13.7.1', false, 'Render rich text and beautiful formatting in the terminal'),
      pkg('npm', 'lodash', '4.17.21', false, 'Lodash modular utilities.'),
      pkg('npm', 'express', '4.19.2', false, 'Fast, unopinionated, minimalist web framework'),
      pkg('npm', 'typescript', '5.5.3', false, 'TypeScript is a language for application scale JavaScript development'),
    ],
    indexFresh: {},
    venvs: {},
    activeVenv: null,
  };
}

function containersFor(): ContainerSlice {
  const img = (repository: string, tag: string, id: string, sizeMb: number) => ({ repository, tag, id, created: '2025-05-20', sizeMb });
  const images = [img('nginx', '1.27', 'a1b2c3d4e5f6', 192), img('postgres', '16', 'b2c3d4e5f6a1', 432), img('alpine', '3.20', 'c3d4e5f6a1b2', 8)];
  return {
    containers: [
      {
        id: '4f2a9c81d3e7b6a5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1',
        name: 'web',
        image: 'nginx:1.27',
        command: '"/docker-entrypoint.…"',
        status: 'running',
        exitCode: null,
        created: '2025-06-14 18:00:00',
        ports: ['0.0.0.0:8080->80/tcp'],
        logs: [
          '/docker-entrypoint.sh: Configuration complete; ready for start up',
          '192.0.2.50 - - [15/Jun/2025:08:59:01 +0000] "GET / HTTP/1.1" 200 615 "-" "curl/8.5.0"',
          '192.0.2.50 - - [15/Jun/2025:08:59:07 +0000] "GET /missing HTTP/1.1" 404 153 "-" "curl/8.5.0"',
        ],
        files: { '/etc/nginx/conf.d/default.conf': 'server {\n    listen 80;\n    root /usr/share/nginx/html;\n}\n', '/usr/share/nginx/html/index.html': '<h1>Welcome to nginx!</h1>\n' },
      },
      {
        id: '7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b7c6d',
        name: 'db',
        image: 'postgres:16',
        command: '"docker-entrypoint.s…"',
        status: 'running',
        exitCode: null,
        created: '2025-06-14 18:00:05',
        ports: ['5432/tcp'],
        logs: ['PostgreSQL init process complete; ready for start up.', 'LOG:  database system is ready to accept connections'],
        files: {},
      },
      {
        id: '9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f',
        name: 'old-job',
        image: 'alpine:3.20',
        command: '"sh -c \'echo done\'"',
        status: 'exited',
        exitCode: 0,
        created: '2025-06-13 07:00:00',
        ports: [],
        logs: ['done'],
        files: {},
      },
    ],
    images,
    registry: [...images, img('redis', '7', 'd4e5f6a1b2c3', 117), img('python', '3.12-slim', 'e5f6a1b2c3d4', 151)],
    daemonRunning: true,
  };
}

/** Deep-ish merge for fixture overrides: each listed slice key replaces the default field. */
export type WorldOverrides = { readonly [K in keyof World]?: Partial<World[K]> };

/**
 * Build the world for a profile. Home-relative paths in overrides (`~/site` repo roots, process lock
 * files) are resolved against the profile's home.
 */
export function createWorld(profile: ShellProfileId, vfs: Vfs, overrides: WorldOverrides = {}): World {
  const base: World = {
    env: createEnv(profile),
    identity: identityFor(profile),
    procs: procsFor(profile),
    services: servicesFor(),
    system: systemFor(),
    net: netFor(profile),
    remote: remoteFor(),
    git: gitServers(),
    packages: packagesFor(),
    containers: containersFor(),
  };
  const merged = { ...base } as { -readonly [K in keyof World]: World[K] };
  for (const key of Object.keys(overrides) as (keyof World)[]) {
    const o = overrides[key];
    if (o) (merged as Record<string, unknown>)[key] = { ...(base[key] as object), ...(o as object) };
  }
  // Resolve home-relative paths in overrides.
  merged.git = { ...merged.git, repos: merged.git.repos.map((r) => ({ ...r, root: repoRootFor(vfs, r.root) })) };
  // `procs.extra` (fixtures only): processes added to the profile's default list instead of replacing it.
  const extra = (overrides.procs as { readonly extra?: readonly Process[] } | undefined)?.extra ?? [];
  if (extra.length > 0) {
    const { extra: _added, ...procs } = merged.procs as ProcSlice & { readonly extra?: unknown };
    merged.procs = { ...procs, processes: [...procs.processes, ...extra].sort((a, b) => a.pid - b.pid) };
  }
  merged.procs = {
    ...merged.procs,
    processes: merged.procs.processes.map((p) => (p.lockFile !== undefined && p.lockFile.startsWith('~') ? { ...p, lockFile: homeRelative(profile, p.lockFile) } : p)),
  };
  if (overrides.env?.vars) merged.env = { ...merged.env, vars: { ...base.env.vars, ...overrides.env.vars } };
  if (isWindowsProfile(profile) && merged.identity.host === 'lab') merged.identity = { ...merged.identity, host: 'LAB' };
  return merged;
}
