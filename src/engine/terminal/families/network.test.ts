import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createSession, submit } from '../session.ts';
import type { ShellProfileId, TerminalEvent, TerminalState, Vfs } from '../types.ts';
import { lookup } from '../vfs.ts';
import { storedHostVfs } from '../world/remote.ts';
import { familyCollisions, familyForSkill } from './index.ts';

const BASH: ShellProfileId = 'linux-bash';
const ZSH: ShellProfileId = 'macos-zsh';
const CMD: ShellProfileId = 'windows-cmd';
const PWSH: ShellProfileId = 'windows-pwsh';

function open(profile: ShellProfileId, fixture = 'network-lab'): TerminalState {
  return createSession(profile, fixture, { cwd: '~' });
}

interface Ran {
  readonly state: TerminalState;
  /** stdout + stderr + questions of the last line. */
  readonly out: string;
  /** Every event of every line. */
  readonly events: TerminalEvent[];
}

function run(state: TerminalState, ...lines: string[]): Ran {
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

const on = (profile: ShellProfileId, ...lines: string[]) => run(open(profile), ...lines);
const notes = (r: Ran) => r.events.filter((e) => e.type === 'simulator-note').map((e) => ('text' in e ? String(e.text) : '')).join('\n');
const unsupported = (r: Ran) => r.events.some((e) => e.type === 'unsupported');
const running = (r: Ran) => r.state.world.procs.foreground !== null;
const vfsContent = (v: Vfs | undefined, p: string) => {
  const n = v ? lookup(v, p)?.node : undefined;
  return n?.kind === 'file' ? n.content : undefined;
};
const content = (s: TerminalState, p: string) => vfsContent(s.vfs, p);

describe('network family registry', () => {
  it('adds no command collisions and owns the net, http and ssh skills', () => {
    expect(familyCollisions()).toEqual([]);
    for (const id of ['terminal.net.ping', 'terminal.http.cert', 'terminal.ssh.keygen']) expect(familyForSkill(id)?.id).toBe('network');
  });

  it('keeps every IPv4 address of the network fixtures in documentation ranges', () => {
    const dir = new URL('../../../content/fixtures/terminal/', import.meta.url);
    const files = readdirSync(dir).filter((f) => /^network-.*\.json$/.test(f));
    expect(files.length).toBeGreaterThanOrEqual(9);
    const allowed = /^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d+$|^127\.|^0\.0\.0\.0$|^255\./;
    for (const f of files) {
      const text = readFileSync(new URL(f, dir), 'utf8');
      for (const ip of text.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g) ?? []) expect(ip, `${f}: ${ip}`).toMatch(allowed);
      for (const ip6 of text.match(/\b[0-9a-f]{1,4}(?::[0-9a-f]{0,4}){2,7}\b/gi) ?? []) {
        // Times of day and colon-separated hex dumps (serials, fingerprints) are not addresses.
        if (!ip6.includes('::') && !/^[0-9a-f]{3,4}:/i.test(ip6)) continue;
        expect(ip6.toLowerCase(), `${f}: ${ip6}`).toMatch(/^2001:db8:|^::/);
      }
    }
  });
});

describe('addresses and routes', () => {
  it('bash: ip a, ip -br a, ip route; ifconfig is not installed', () => {
    expect(on(BASH, 'ip a').out).toContain('inet 192.0.2.10/24 brd 192.0.2.255 scope global eth0');
    expect(on(BASH, 'ip -br a').out).toMatch(/^eth0\s+UP\s+192\.0\.2\.10\/24/m);
    expect(on(BASH, 'ip route').out).toMatch(/^default via 192\.0\.2\.1 dev eth0/m);
    expect(on(BASH, 'ifconfig').out).toMatch(/Command 'ifconfig' not found/);
  });

  it('zsh: ifconfig en0, route -n get default; ip is not a macOS command', () => {
    expect(on(ZSH, 'ifconfig en0').out).toContain('inet 192.0.2.10 netmask 0xffffff00 broadcast 192.0.2.255');
    expect(on(ZSH, 'route -n get default').out).toMatch(/gateway: 192\.0\.2\.1/);
    expect(on(ZSH, 'ip a').out).toBe('zsh: command not found: ip\n');
  });

  it('cmd: ipconfig hides DNS servers, ipconfig /all shows them', () => {
    const plain = on(CMD, 'ipconfig').out;
    expect(plain).toContain('IPv4 Address. . . . . . . . . . . : 192.0.2.10');
    expect(plain).toContain('Default Gateway . . . . . . . . . : 192.0.2.1');
    expect(plain).not.toContain('DNS Servers');
    expect(on(CMD, 'ipconfig /all').out).toContain('DNS Servers . . . . . . . . . . . : 192.0.2.53');
  });

  it('pwsh: Get-NetIPAddress, Get-NetRoute, Get-DnsClientServerAddress', () => {
    expect(on(PWSH, 'Get-NetIPAddress -AddressFamily IPv4').out).toMatch(/IPAddress\s+: 192\.0\.2\.10\n\s*InterfaceIndex/);
    expect(on(PWSH, 'Get-NetRoute -DestinationPrefix 0.0.0.0/0').out).toContain('192.0.2.1');
    expect(on(PWSH, 'Get-DnsClientServerAddress').out).toContain('192.0.2.53');
  });

  it('DNS server: resolvectl and scutil show the real server', () => {
    expect(on(BASH, 'resolvectl status').out).toContain('192.0.2.53');
    expect(on(ZSH, 'scutil --dns').out).toMatch(/nameserver\[0\] : 192\.0\.2\.53/);
  });
});

describe('ping and traceroute', () => {
  it('bash and zsh: -c stops after the count, with each OS summary', () => {
    expect(on(BASH, 'ping -c 4 192.0.2.10').out).toContain('4 packets transmitted, 4 received, 0% packet loss');
    expect(on(ZSH, 'ping -c 4 192.0.2.10').out).toContain('4 packets transmitted, 4 packets received, 0.0% packet loss');
    expect(on(BASH, 'ping -c 2 offline.lab.example').out).toMatch(/2 packets transmitted, 0 received, 100% packet loss/);
  });

  it('bash: ping without -c keeps running', () => {
    const r = on(BASH, 'ping lab.example');
    expect(running(r)).toBe(true);
  });

  it('cmd: four pings by default, -n counts, -c is not the count', () => {
    const r = on(CMD, 'ping 192.0.2.10').out;
    expect(r).toContain('Reply from 192.0.2.10: bytes=32');
    expect(r).toContain('Packets: Sent = 4, Received = 4, Lost = 0 (0% loss)');
    expect(on(CMD, 'ping -n 2 offline.lab.example').out).toContain('Lost = 2 (100% loss)');
    expect(unsupported(on(CMD, 'ping -c 2 lab.example'))).toBe(true);
  });

  it('pwsh: Test-Connection -Count', () => {
    const out = on(PWSH, 'Test-Connection lab.example -Count 4').out;
    expect(out).toMatch(/Ping Source\s+Address\s+Latency/);
    expect(out.match(/203\.0\.113\.10/g)?.length).toBe(4);
  });

  it('ping by a name that DNS does not know fails before sending', () => {
    expect(on(BASH, 'ping -c 1 newsrv.lab.example').out).toMatch(/Name or service not known/);
    expect(on(CMD, 'ping newsrv.lab.example').out).toMatch(/could not find host newsrv\.lab\.example/);
  });

  it('traceroute and tracert show the path, stars for silent routers', () => {
    const t = on(BASH, 'traceroute -n far.lab.example').out;
    expect(t).toMatch(/^traceroute to far\.lab\.example \(203\.0\.113\.70\), 30 hops max/m);
    expect(t).toMatch(/^\s*\d+\s+\* \* \*$/m);
    expect(t).toMatch(/203\.0\.113\.70\s+[\d.]+ ms/);
    expect(on(ZSH, 'traceroute -n far.lab.example').out).toContain('64 hops max, 52 byte packets');
    const w = on(CMD, 'tracert /d far.lab.example').out;
    expect(w).toContain('Tracing route to far.lab.example [203.0.113.70]');
    expect(w).toContain('Request timed out.');
    expect(w).toContain('Trace complete.');
    expect(on(PWSH, 'tracert -d offline.lab.example').out).toContain('198.51.100.1');
  });
});

describe('ports', () => {
  it('bash: ss -tln numbers, -p shows only your own processes without sudo', () => {
    const r = on(BASH, 'ss -tln').out;
    expect(r).toMatch(/LISTEN\s+\d+\s+\d+\s+127\.0\.0\.1:5432/);
    expect(on(BASH, 'ss -tl').out).toContain('0.0.0.0:https');
    const p = on(BASH, 'ss -tlnp');
    expect(p.out).toContain('users:(("node",pid=3100,fd=6))');
    expect(p.out).not.toContain('sshd');
  });

  it('zsh: netstat -an -p tcp and lsof', () => {
    expect(on(ZSH, 'netstat -an -p tcp').out).toMatch(/tcp4\s+0\s+0\s+127\.0\.0\.1\.5432\s+\*\.\*\s+LISTEN/);
    expect(on(ZSH, 'lsof -nP -iTCP:3000 -sTCP:LISTEN').out).toMatch(/^node\s+3100 user .* TCP \*:3000 \(LISTEN\)$/m);
  });

  it('cmd: netstat -ano lists TCP before UDP, with PIDs; -b needs elevation', () => {
    const r = on(CMD, 'netstat -ano').out;
    expect(r).toMatch(/TCP\s+0\.0\.0\.0:3000\s+0\.0\.0\.0:0\s+LISTENING\s+3100/);
    expect(r.indexOf('TCP')).toBeLessThan(r.indexOf('UDP') === -1 ? Infinity : r.indexOf('UDP'));
    expect(on(CMD, 'netstat -an').out).not.toMatch(/LISTENING\s+\d+$/m);
    expect(on(CMD, 'netstat -b').out).toContain('The requested operation requires elevation.');
  });

  it('pwsh: Get-NetTCPConnection', () => {
    expect(on(PWSH, 'Get-NetTCPConnection -LocalPort 3000').out).toMatch(/^0\.0\.0\.0\s+3000\s+0\.0\.0\.0\s+0\s+Listen\s+3100$/m);
  });
});

describe('port tests', () => {
  it('nc -zv: OpenBSD wording on Linux, BSD wording on macOS; refused port', () => {
    expect(on(BASH, 'nc -zv lab.example 443').out).toBe('Connection to lab.example (203.0.113.10) 443 port [tcp/https] succeeded!\n');
    expect(on(ZSH, 'nc -zv lab.example 443').out).toBe('Connection to lab.example port 443 [tcp/https] succeeded!\n');
    expect(on(BASH, 'nc -zv db.lab.example 5432').out).toMatch(/Connection refused/);
  });

  it('nc without -z stays connected', () => {
    expect(running(on(BASH, 'nc -v lab.example 22'))).toBe(true);
  });

  it('Test-NetConnection -Port, also from cmd through powershell -Command', () => {
    expect(on(PWSH, 'Test-NetConnection web2.lab.example -Port 443').out).toMatch(/TcpTestSucceeded\s+: True/);
    expect(on(PWSH, 'Test-NetConnection db.lab.example -Port 5432').out).toMatch(/TcpTestSucceeded\s+: False/);
    expect(on(CMD, 'powershell -NoProfile -Command "Test-NetConnection lab.example -Port 443"').out).toMatch(/TcpTestSucceeded\s+: True/);
  });
});

describe('DNS', () => {
  it('dig: +short, record types, NXDOMAIN', () => {
    expect(on(BASH, 'dig +short lab.example A').out).toBe('203.0.113.10\n');
    expect(on(BASH, 'dig +short lab.example AAAA').out).toBe('2001:db8::10\n');
    expect(on(ZSH, 'dig +short lab.example MX').out).toMatch(/^\d+ mail\.lab\.example\.$/m);
    expect(on(BASH, 'dig +short www.lab.example CNAME').out).toBe('lab.example.\n');
    expect(on(BASH, 'dig nothing.lab.example').out).toMatch(/status: NXDOMAIN/);
    expect(on(BASH, 'dig lab.example').out).toMatch(/SERVER: 127\.0\.0\.53#53/);
  });

  it('nslookup: Windows format; bare nslookup is interactive (unsupported)', () => {
    const r = on(CMD, 'nslookup lab.example 192.0.2.53').out;
    expect(r).toContain('Non-authoritative answer:');
    expect(r).toContain('203.0.113.10');
    expect(on(CMD, 'nslookup -type=MX lab.example').out).toContain('mail exchanger = mail.lab.example');
    expect(unsupported(on(BASH, 'nslookup'))).toBe(true);
  });

  it('Resolve-DnsName prints the record table', () => {
    expect(on(PWSH, 'Resolve-DnsName lab.example -Type A').out).toMatch(/lab\.example\s+A\s+300\s+Answer\s+203\.0\.113\.10/);
  });
});

describe('hosts file versus DNS', () => {
  const hosts = (p: ShellProfileId, ...l: string[]) => run(open(p, 'network-hosts'), ...l);

  it('programs follow the hosts file, DNS tools do not', () => {
    expect(hosts(BASH, 'getent hosts lab.example').out).toMatch(/^192\.0\.2\.80\s+lab\.example$/m);
    expect(hosts(BASH, 'dig +short lab.example').out).toBe('203.0.113.10\n');
    expect(hosts(ZSH, 'ping -c 1 lab.example').out).toContain('PING lab.example (192.0.2.80)');
    expect(hosts(CMD, 'ping -n 1 lab.example').out).toContain('Pinging lab.example [192.0.2.80]');
    expect(hosts(PWSH, 'Resolve-DnsName lab.example').out).toContain('192.0.2.80');
    expect(hosts(PWSH, 'Resolve-DnsName lab.example -DnsOnly').out).toContain('203.0.113.10');
  });

  it('a name that only exists in the hosts file is unknown to DNS', () => {
    expect(hosts(CMD, 'nslookup staging.lab.example').out).toMatch(/Non-existent domain/);
    expect(hosts(BASH, 'cat /etc/hosts').out).toMatch(/192\.0\.2\.81\s+staging\.lab\.example/);
  });

  it('an administrator can append to the Windows hosts file', () => {
    const r = run(open(CMD, 'network-hosts-admin'), 'echo 203.0.113.50 newsrv.lab.example>> %SystemRoot%\\System32\\drivers\\etc\\hosts');
    const text = content(r.state, 'C:\\Windows\\System32\\drivers\\etc\\hosts') ?? '';
    expect(text).toContain('203.0.113.50 newsrv.lab.example');
    expect(text).toContain('# Hosts file');
  });
});

describe('HTTP downloads and headers', () => {
  it('curl prints the body; -O saves it; -L follows the redirect', () => {
    expect(on(BASH, 'curl https://lab.example/files/tool.txt').out).toContain('lab tool 1.0');
    const saved = on(BASH, 'curl -O https://lab.example/files/tool.txt');
    expect(content(saved.state, '/home/user/tool.txt')).toContain('lab tool 1.0');
    const noL = on(BASH, 'curl -O http://lab.example/app.tar.gz');
    expect(content(noL.state, '/home/user/app.tar.gz')).toMatch(/301 Moved Permanently/);
    const withL = on(ZSH, 'curl -LO http://lab.example/app.tar.gz');
    expect(content(withL.state, '/Users/user/app.tar.gz')).toContain('KataDex demo archive');
  });

  it('curl -f fails on 404 with exit 22 and saves nothing', () => {
    const r = on(BASH, 'curl -fO https://lab.example/files/tool-2.0.txt');
    expect(r.out).toMatch(/curl: \(22\) The requested URL returned error: 404/);
    expect(content(r.state, '/home/user/tool-2.0.txt')).toBeUndefined();
  });

  it('curl -I: HTTP/2 lowercase headers for https, HTTP/1.1 title case for http', () => {
    expect(on(BASH, 'curl -I https://lab.example').out).toMatch(/^HTTP\/2 200 \nserver: nginx$/m);
    expect(on(BASH, 'curl -I http://lab.example').out).toMatch(/^HTTP\/1\.1 301 Moved Permanently\r?\nServer: nginx/m);
    expect(on(CMD, 'curl.exe -I https://lab.example/old-page').out).toMatch(/^location: \/new-page/m);
  });

  it('wget logs on stderr and adds .1 to an existing name', () => {
    const r = on(BASH, 'wget https://lab.example/files/tool.txt', 'wget https://lab.example/files/tool.txt');
    expect(r.out).toMatch(/Saving to: .tool\.txt\.1./);
    expect(on(ZSH, 'wget https://lab.example').out).toBe('zsh: command not found: wget\n');
  });

  it('Invoke-WebRequest: -OutFile saves; without it, the response object is shown', () => {
    const r = on(PWSH, 'Invoke-WebRequest -Uri https://lab.example/files/tool.txt -OutFile tool.txt');
    expect(r.out).toBe('');
    expect(content(r.state, 'C:\\Users\\user\\tool.txt')).toContain('lab tool 1.0');
    expect(on(PWSH, 'Invoke-WebRequest https://lab.example/files/tool.txt').out).toMatch(/StatusCode\s+: 200/);
  });
});

describe('certificates', () => {
  it('openssl s_client piped into x509 prints the dates (GNU and LibreSSL)', () => {
    const line = 'openssl s_client -connect lab.example:443 -servername lab.example < /dev/null | openssl x509 -noout -subject -dates';
    const b = on(BASH, line).out;
    expect(b).toContain('subject=CN = lab.example');
    expect(b).toContain('notAfter=Aug 29 23:59:59 2025 GMT');
    expect(on(ZSH, line).out).toContain('subject= /CN=lab.example');
  });

  it('s_client without input keeps waiting', () => {
    expect(running(on(BASH, 'openssl s_client -connect lab.example:443'))).toBe(true);
    const w = on(CMD, 'openssl s_client -connect lab.example:443');
    expect(w.out).toMatch(/NotAfter: Aug 29 23:59:59 2025 GMT/);
    expect(notes(w)).toMatch(/Git for Windows/);
  });

  it('curl refuses an expired certificate; -k hides it with a warning note', () => {
    expect(on(BASH, 'curl https://old.lab.example').out).toMatch(/curl: \(60\) SSL certificate problem: certificate has expired/);
    expect(on(CMD, 'curl.exe https://old.lab.example').out).toMatch(/SEC_E_CERT_EXPIRED/);
    const k = on(BASH, 'curl -k https://old.lab.example');
    expect(k.out).not.toMatch(/curl: \(60\)/);
    expect(notes(k)).toMatch(/-k/);
  });

  it('a certificate for the name does not cover the address', () => {
    expect(on(BASH, 'curl https://203.0.113.10').out).toMatch(/no alternative certificate subject name matches target/);
  });
});

describe('checksums', () => {
  const release = (p: ShellProfileId, ...l: string[]) => run(open(p), 'cd release', ...l);
  const GOOD = '7ab904864fd9d5000971be0fd41e7c73fdb8f3b391558b4b963df55fe1c47356';

  it('sha256sum -c and shasum -a 256 -c say OK; a tampered mirror says FAILED', () => {
    expect(release(BASH, 'sha256sum -c app.tar.gz.sha256').out).toBe('app.tar.gz: OK\n');
    expect(release(ZSH, 'shasum -a 256 -c app.tar.gz.sha256').out).toBe('app.tar.gz: OK\n');
    const bad = run(open(BASH), 'cd mirror', 'sha256sum -c app.tar.gz.sha256');
    expect(bad.out).toContain('app.tar.gz: FAILED');
    expect(bad.out).toContain('sha256sum: WARNING: 1 computed checksum did NOT match');
  });

  it('shasum and certutil default to SHA-1', () => {
    expect(release(ZSH, 'shasum app.tar.gz').out).toMatch(/^[0-9a-f]{40}  app\.tar\.gz$/m);
    expect(release(CMD, 'certutil -hashfile app.tar.gz').out).toMatch(/^SHA1 hash of app\.tar\.gz:/m);
    expect(release(CMD, 'certutil -hashfile app.tar.gz SHA256').out).toContain(GOOD);
  });

  it('Get-FileHash: SHA256 in upper case', () => {
    expect(release(PWSH, 'Get-FileHash .\\app.tar.gz').out).toContain(GOOD.toUpperCase());
  });
});

describe('ssh', () => {
  it('first contact asks about the host key, then logs in and exit comes back', () => {
    for (const p of [BASH, CMD]) {
      const first = run(open(p, 'network-ssh-new'), 'ssh user@lab.example');
      expect(first.out).toContain("The authenticity of host 'lab.example (203.0.113.10)' can't be established.");
      const r = run(first.state, 'yes', 'practice');
      expect(r.events.some((e) => e.type === 'output' && e.text.includes("Warning: Permanently added 'lab.example' (ED25519) to the list of known hosts."))).toBe(true);
      expect(run(r.state, 'exit').out).toContain('Connection to lab.example closed.');
    }
  });

  it('answering no stops with Host key verification failed', () => {
    expect(run(open(BASH, 'network-ssh-new'), 'ssh user@lab.example', 'no').out).toContain('Host key verification failed.');
  });

  it('a changed host key is refused with the warning banner; ssh-keygen -R removes only that host', () => {
    const r = run(open(BASH, 'network-hostkey'), 'ssh user@lab.example');
    expect(r.out).toContain('WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!');
    expect(r.out).toContain('Host key verification failed.');
    const rm = run(r.state, 'ssh-keygen -R lab.example');
    expect(rm.out).toMatch(/# Host lab\.example found: line \d+/);
    expect(content(rm.state, '/home/user/.ssh/known_hosts')).toContain('git.lab.example');
  });

  it('-p sets the port; -P is not the port for ssh', () => {
    const ok = run(open(ZSH, 'network-ssh'), 'ssh -p 2222 user@backup.lab.example');
    expect(ok.out).toMatch(/password:/);
    expect(notes(run(open(ZSH, 'network-ssh'), 'ssh -P 2222 user@backup.lab.example'))).toMatch(/-p/);
  });

  it('a command after the host runs remotely and returns', () => {
    const r = run(open(PWSH, 'network-ssh'), 'ssh user@lab.example cat notes.txt');
    expect(r.out).toContain('Remote notes on lab.example');
  });

  it('ssh -G resolves the config: the first value wins', () => {
    expect(run(open(BASH, 'network-sshconfig-order'), 'ssh -G lab').out).toMatch(/^user admin$/m);
    expect(run(open(BASH, 'network-sshconfig'), 'ssh -G backup').out).toMatch(/^port 2222$/m);
  });

  it('ssh-keygen creates a key pair; -lf prints the fingerprint', () => {
    const r = run(open(BASH, 'network-ssh-new'), 'ssh-keygen -t ed25519 -C "user laptop"', '', '', '');
    expect(content(r.state, '/home/user/.ssh/id_ed25519.pub')).toMatch(/^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI\S+ user laptop\n$/);
    expect(content(r.state, '/home/user/.ssh/id_ed25519')).toContain('KATADEX SIMULATED PRIVATE KEY');
    expect(run(r.state, 'ssh-keygen -lf ~/.ssh/id_ed25519.pub').out).toMatch(/^256 SHA256:\S+ user laptop \(ED25519\)$/m);
  });

  it('ssh-copy-id appends the public key; a piped >> does the same from Windows', () => {
    const b = run(open(BASH, 'network-keys'), 'ssh-copy-id user@lab.example', 'practice');
    expect(b.out).toMatch(/Number of key\(s\) added: 1/);
    for (const [p, line] of [
      [CMD, 'type %USERPROFILE%\\.ssh\\id_ed25519.pub | ssh user@lab.example "cat >> ~/.ssh/authorized_keys"'],
      [PWSH, 'Get-Content $env:USERPROFILE\\.ssh\\id_ed25519.pub | ssh user@lab.example "cat >> ~/.ssh/authorized_keys"'],
    ] as const) {
      const r = run(open(p, 'network-keys'), line, 'practice');
      const keys = vfsContent(storedHostVfs(r.state.world, r.state.vfs, 'lab.example', r.state.vfs.timestamp), '/home/user/.ssh/authorized_keys') ?? '';
      expect(keys, p).toContain('deploy@ci');
      expect(keys, p).toContain('KataDexExampleKeyFixture');
    }
  });

  it('scp: -r for folders, -P for the port, host:path for remote files', () => {
    expect(run(open(BASH, 'network-ssh'), 'scp site user@lab.example:/srv/').out).toMatch(/scp: .*site.*not a regular file/);
    expect(run(open(BASH, 'network-ssh'), 'scp -r site/ user@lab.example:/srv/').out).toMatch(/index\.html\s+100%/);
    const fetched = run(open(CMD, 'network-ssh'), 'scp user@lab.example:notes.txt .');
    expect(content(fetched.state, 'C:\\Users\\user\\notes.txt')).toContain('Remote notes');
    expect(run(open(BASH, 'network-ssh'), 'scp user@lab.example notes.txt').out).toMatch(/No such file or directory/);
  });
});
