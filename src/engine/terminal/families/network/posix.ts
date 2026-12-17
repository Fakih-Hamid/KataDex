/**
 * Network family, POSIX dialects: Ubuntu 24.04 (bash, iproute2, iputils, OpenBSD netcat, BIND dig,
 * curl/OpenSSL, wget) and macOS 14 (zsh, BSD ifconfig/route/netstat, LibreSSL, shasum). Tools a
 * platform does not ship answer as that platform would (Ubuntu's command-not-found hint, zsh's own
 * "command not found").
 */
import type { Run } from '../../exec.ts';
import type { PosixFlavor } from '../../profiles/posix.ts';
import { dashFreeArgs, NO_PATHS, type CommandDef } from '../../profiles/profile.ts';
import type { WordToken } from '../../types.ts';
import type { CommandTable } from '../types.ts';
import { checksumTool, openssl } from './crypto.ts';
import { dig, dscacheutil, getent, host, nslookup } from './dns.ts';
import { curl, wget } from './http.ts';
import { ifconfigMac, ipCommand, lsof, nc, netstatMac, posixPing, resolvectl, routeMac, scutil, ss, traceroute } from './netcmds.ts';
import { notInstalledUbuntu, notOnMac } from './shared.ts';
import { scp, ssh, sshCopyId, sshKeygen } from './ssh.ts';

type Body = (args: readonly WordToken[], run: Run) => void;

export function cmd(name: string, body: Body, omitted: readonly string[] = [], paths: CommandDef['pathArgs'] = NO_PATHS, kind: CommandDef['meta']['kind'] = 'external'): CommandDef {
  return { meta: { name, kind, verification: 'partial-simulation', omitted }, pathArgs: paths, run: (args, run) => body(args, run) };
}

function absentOnUbuntu(name: string, pkg: string): CommandDef {
  return cmd(name, (_a, run) => notInstalledUbuntu(run, name, pkg), ['not installed on Ubuntu by default']);
}

function absentOnMac(name: string): CommandDef {
  return cmd(name, (_a, run) => notOnMac(run, name), ['not part of macOS']);
}

export function networkPosix(flavor: PosixFlavor): CommandTable {
  const gnu = flavor.userland === 'gnu';
  const shared: Record<string, CommandDef> = {
    ping: cmd('ping', (a, r) => posixPing(flavor, a, r), ['real ICMP', 'IPv6 (ping -6)', 'flood and pattern options']),
    traceroute: cmd('traceroute', (a, r) => traceroute(flavor, a, r), ['real probes', 'TCP/ICMP modes (-T, -I)']),
    nc: cmd('nc', (a, r) => nc(flavor, a, r), ['listening (-l)', 'UDP (-u)', 'data transfer']),
    dig: cmd('dig', dig, ['ANY/SOA/SRV queries', 'DNSSEC', 'trace (+trace)']),
    host: cmd('host', host, ['-a, -v, -l']),
    nslookup: cmd('nslookup', nslookup, ['interactive mode']),
    curl: cmd('curl', curl, ['sending data (-d, -F, -T)', 'cookies', 'authentication', 'resume (-C)'], dashFreeArgs),
    openssl: cmd('openssl', openssl, ['subcommands other than s_client, x509 and version', 'real TLS', 'PEM output (replaced by a placeholder line)']),
    lsof: cmd('lsof', lsof, ['open files (only the network selections -i are simulated)']),
    shasum: cmd('shasum', (a, r) => checksumTool('shasum', a, r), ['algorithms other than 1 and 256'], dashFreeArgs),
    ssh: cmd('ssh', ssh, ['real network and crypto', 'port forwarding', 'agent', 'jump hosts (connects directly)', 'nested ssh from a server']),
    'ssh-keygen': cmd('ssh-keygen', sshKeygen, ['real key generation (keys are fake placeholders)', 'passphrase storage', 'certificates', 'dsa and -sk keys']),
    'ssh-copy-id': cmd('ssh-copy-id', sshCopyId, ['-n dry run', '-s sftp mode']),
    scp: cmd('scp', scp, ['copies between two servers', 'bandwidth limit', 'legacy protocol (-O)'], dashFreeArgs),
  };
  if (gnu) {
    return {
      ...shared,
      ip: cmd('ip', ipCommand, ['changing addresses, routes and links', 'neighbour table', 'netns']),
      ss: cmd('ss', (a, r) => ss(flavor, a, r), ['filters (state, sport, dst)', 'timers and memory (-o, -m)']),
      getent: cmd('getent', getent, ['databases other than hosts']),
      resolvectl: cmd('resolvectl', resolvectl, ['query, statistics, per-link changes']),
      wget: cmd('wget', wget, ['recursive download', 'resume (-c)', 'POST'], dashFreeArgs),
      sha256sum: cmd('sha256sum', (a, r) => checksumTool('sha256sum', a, r), ['--tag, --zero'], dashFreeArgs),
      sha1sum: cmd('sha1sum', (a, r) => checksumTool('sha1sum', a, r), ['--tag, --zero'], dashFreeArgs),
      ifconfig: absentOnUbuntu('ifconfig', 'net-tools'),
      netstat: absentOnUbuntu('netstat', 'net-tools'),
      route: absentOnUbuntu('route', 'net-tools'),
    };
  }
  return {
    ...shared,
    ifconfig: cmd('ifconfig', ifconfigMac, ['changing interfaces', 'Wi-Fi details']),
    route: cmd('route', routeMac, ['changing routes', 'monitor']),
    netstat: cmd('netstat', netstatMac, ['statistics (-s)', 'per-interface counters (-i)']),
    scutil: cmd('scutil', scutil, ['everything except --dns']),
    dscacheutil: cmd('dscacheutil', dscacheutil, ['queries other than hosts']),
    ip: absentOnMac('ip'),
    ss: absentOnMac('ss'),
    getent: absentOnMac('getent'),
    wget: absentOnMac('wget'),
    resolvectl: absentOnMac('resolvectl'),
    sha256sum: cmd('sha256sum', (_a, run) => run.unsupported('sha256sum is not on every macOS version; shasum -a 256 is, and it gives the same hash.'), ['depends on the macOS version']),
    sha1sum: cmd('sha1sum', (_a, run) => run.unsupported('sha1sum is not on every macOS version; shasum (SHA-1 by default) is.'), ['depends on the macOS version']),
  };
}
