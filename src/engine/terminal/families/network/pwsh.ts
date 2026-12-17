/**
 * Network family, PowerShell 7.4 on Windows: the NetTCPIP / DnsClient cmdlets, Invoke-WebRequest,
 * Get-FileHash, and the Windows programs a PowerShell user calls directly (ping.exe, tracert, ipconfig,
 * netstat, route, nslookup, curl.exe, certutil, OpenSSH). In PowerShell 7, `curl` runs curl.exe (the
 * Invoke-WebRequest alias only exists in Windows PowerShell 5.1).
 */
import type { Run } from '../../exec.ts';
import { NO_PATHS, type CommandDef } from '../../profiles/profile.ts';
import type { WordToken } from '../../types.ts';
import type { PwshDialect } from '../types.ts';
import { certutil, getFileHash, openssl } from './crypto.ts';
import { nslookup, resolveDnsName } from './dns.ts';
import { curl, invokeWebRequest } from './http.ts';
import { getDnsClientServerAddress, getNetIPAddress, getNetRoute, getNetTCPConnection, ipconfig, netstatWin, routePrint, testConnection, testNetConnection, tracert, windowsPing } from './netcmds.ts';
import { scp, ssh, sshKeygen } from './ssh.ts';

type Body = (args: readonly WordToken[], run: Run) => void;

function cmdlet(name: string, body: Body, omitted: readonly string[] = []): CommandDef {
  return { meta: { name, kind: 'cmdlet', verification: 'partial-simulation', omitted }, pathArgs: NO_PATHS, run: (a, r) => body(a, r) };
}

function exe(name: string, body: Body, omitted: readonly string[] = []): CommandDef {
  return { meta: { name, kind: 'external', verification: 'partial-simulation', omitted }, pathArgs: NO_PATHS, run: (a, r) => body(a, r) };
}

/** Windows does not ship openssl: the simulated one stands for a copy installed with Git for Windows. */
export function windowsOpenssl(args: readonly WordToken[], run: Run): void {
  run.note('Windows does not ship openssl; this is the copy that comes with Git for Windows.');
  openssl(args, run);
}

export function windowsPrograms(): Record<string, CommandDef> {
  const ping = exe('ping', windowsPing, ['real ICMP', 'IPv6', 'record route (-r)']);
  const curlExe = exe('curl.exe', curl, ['sending data', 'cookies', 'authentication']);
  const sshExe = exe('ssh', ssh, ['real network and crypto', 'port forwarding', 'agent']);
  const scpExe = exe('scp', scp, ['copies between two servers']);
  const keygen = exe('ssh-keygen', sshKeygen, ['real key generation (keys are fake placeholders)']);
  const table: Record<string, CommandDef> = {
    ping,
    tracert: exe('tracert', tracert, ['real probes', 'IPv6']),
    ipconfig: exe('ipconfig', ipconfig, ['/release, /renew, /displaydns']),
    netstat: exe('netstat', netstatWin, ['statistics (-s, -e)', 'interval']),
    route: exe('route', routePrint, ['changing routes']),
    nslookup: exe('nslookup', nslookup, ['interactive mode']),
    certutil: exe('certutil', certutil, ['everything except -hashfile']),
    'curl.exe': curlExe,
    curl: curlExe,
    ssh: sshExe,
    scp: scpExe,
    'ssh-keygen': keygen,
    openssl: exe('openssl', windowsOpenssl, ['not shipped with Windows (simulates the Git for Windows copy)']),
  };
  for (const k of ['ping', 'tracert', 'ipconfig', 'netstat', 'route', 'nslookup', 'certutil', 'ssh', 'scp', 'ssh-keygen', 'openssl']) table[`${k}.exe`] = table[k]!;
  return table;
}

export function networkPwsh(): PwshDialect {
  return {
    cmdlets: {
      ...windowsPrograms(),
      'get-netipaddress': cmdlet('Get-NetIPAddress', getNetIPAddress, ['-PrefixOrigin filtering', 'CIM sessions']),
      'get-netroute': cmdlet('Get-NetRoute', getNetRoute, ['IPv6 routes']),
      'get-nettcpconnection': cmdlet('Get-NetTCPConnection', getNetTCPConnection, ['-AppliedSetting', 'CIM sessions']),
      'test-connection': cmdlet('Test-Connection', testConnection, ['-Traceroute', '-MtuSize']),
      'test-netconnection': cmdlet('Test-NetConnection', testNetConnection, ['-TraceRoute', '-DiagnoseRouting']),
      'resolve-dnsname': cmdlet('Resolve-DnsName', resolveDnsName, ['SOA/SRV records', 'DNSSEC']),
      'get-dnsclientserveraddress': cmdlet('Get-DnsClientServerAddress', getDnsClientServerAddress),
      'clear-dnsclientcache': cmdlet('Clear-DnsClientCache', () => undefined),
      'invoke-webrequest': cmdlet('Invoke-WebRequest', invokeWebRequest, ['-Body, -Form (sending data)', '-Credential', 'sessions']),
      'get-filehash': cmdlet('Get-FileHash', getFileHash, ['SHA384, SHA512, MD5', '-InputStream']),
    },
    aliases: { iwr: 'Invoke-WebRequest', tnc: 'Test-NetConnection' },
    help: {
      'Get-NetIPAddress': { synopsis: 'Gets the IP address configuration.', syntax: 'Get-NetIPAddress [[-IPAddress] <String[]>] [-InterfaceAlias <String[]>] [-AddressFamily <AddressFamily[]>] [<CommonParameters>]' },
      'Get-NetRoute': { synopsis: 'Gets the IP route information from the IP routing table.', syntax: 'Get-NetRoute [[-DestinationPrefix] <String[]>] [-AddressFamily <AddressFamily[]>] [<CommonParameters>]' },
      'Get-NetTCPConnection': { synopsis: 'Gets TCP connections.', syntax: 'Get-NetTCPConnection [[-LocalAddress] <String[]>] [[-LocalPort] <UInt16[]>] [-State <State[]>] [-OwningProcess <UInt32[]>] [<CommonParameters>]' },
      'Test-Connection': { synopsis: 'Sends ICMP echo request packets, or pings, to one or more computers.', syntax: 'Test-Connection [-TargetName] <String[]> [-Count <Int32>] [-Quiet] [-Repeat] [-TcpPort <Int32>] [<CommonParameters>]' },
      'Test-NetConnection': { synopsis: 'Displays diagnostic information for a connection.', syntax: 'Test-NetConnection [[-ComputerName] <String>] [-Port <Int32>] [-InformationLevel <String>] [<CommonParameters>]' },
      'Resolve-DnsName': { synopsis: 'Performs a DNS name query resolution for the specified name.', syntax: 'Resolve-DnsName [-Name] <String> [[-Type] <RecordType>] [-Server <String[]>] [-DnsOnly] [-NoHostsFile] [<CommonParameters>]' },
      'Invoke-WebRequest': { synopsis: 'Gets content from a web page on the internet.', syntax: 'Invoke-WebRequest [-Uri] <Uri> [-Method <WebRequestMethod>] [-OutFile <String>] [-MaximumRedirection <Int32>] [-SkipCertificateCheck] [-SkipHttpErrorCheck] [<CommonParameters>]' },
      'Get-FileHash': { synopsis: 'Computes the hash value for a file by using a specified hash algorithm.', syntax: 'Get-FileHash [-Path] <String[]> [[-Algorithm] <String>] [<CommonParameters>]' },
    },
    modules: {
      'Get-NetIPAddress': 'NetTCPIP',
      'Get-NetRoute': 'NetTCPIP',
      'Get-NetTCPConnection': 'NetTCPIP',
      'Test-NetConnection': 'NetTCPIP',
      'Test-Connection': 'Microsoft.PowerShell.Management',
      'Resolve-DnsName': 'DnsClient',
      'Get-DnsClientServerAddress': 'DnsClient',
      'Clear-DnsClientCache': 'DnsClient',
      'Invoke-WebRequest': 'Microsoft.PowerShell.Utility',
      'Get-FileHash': 'Microsoft.PowerShell.Utility',
    },
  };
}
