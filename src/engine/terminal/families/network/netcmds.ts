/**
 * Interfaces, routes, reachability and sockets, per OS: `ip`, `ifconfig`, `route`, `netstat`, `ss`,
 * `lsof -i`, `ping`, `traceroute`/`tracert`, `nc -z`, `ipconfig`, `resolvectl`, `scutil --dns`, and the
 * PowerShell cmdlets `Get-NetIPAddress`, `Get-NetRoute`, `Get-NetTCPConnection`, `Test-Connection`,
 * `Test-NetConnection`, `Get-DnsClientServerAddress`, `Clear-DnsClientCache`. Every answer comes from
 * the world's `net` slice: deterministic latencies, documentation addresses, no real traffic.
 */
import type { Run } from '../../exec.ts';
import type { PsObject } from '../../pwsh-objects.ts';
import type { WordToken } from '../../types.ts';
import { findProcess } from '../../world/procs.ts';
import { broadcast, defaultGateway, dropsIcmp, hostByAddress, isIpv4, listeningSockets, netmask, pingLatency, portOpenOn, primaryInterface } from '../../world/net.ts';
import type { NetHost, NetSlice, Socket } from '../../world/types.ts';
import { bindParams, parsePosix, reportPosixBadOption } from '../args.ts';
import type { PosixFlavor } from '../../profiles/posix.ts';
import { fail, fixed, isIpv6, osOf, privileged, resolveName, type Os } from './shared.ts';

// ───────────────────────────── Common facts ─────────────────────────────

export const SERVICES: Readonly<Record<number, string>> = { 22: 'ssh', 25: 'smtp', 53: 'domain', 80: 'http', 443: 'https', 587: 'submission', 5432: 'postgresql' };

function serviceName(port: number): string {
  return SERVICES[port] ?? String(port);
}

/** A host the shell can reach, with its own address treated as always answering. */
function target(run: Run, address: string): { host: NetHost | undefined; own: boolean } {
  const own = address.startsWith('127.') || run.world.net.interfaces.some((i) => i.ipv4.some((a) => a.address === address));
  return { host: hostByAddress(run.world.net, address), own };
}

/** Round-trip time of probe `i`, or null when no reply comes back. */
function rtt(run: Run, address: string, i: number): number | null {
  const t = target(run, address);
  if (t.own) return [0.031, 0.045, 0.038, 0.041][i % 4] ?? 0.04;
  if (dropsIcmp(t.host)) return null;
  return pingLatency(t.host, i);
}

/** TTL of a reply: the server's initial 64 minus the routers on the way. */
function ttlOf(run: Run, address: string): number {
  const t = target(run, address);
  if (t.own || !t.host) return 64;
  return 64 - Math.max(0, t.host.hops.length - 1);
}

function stats(times: readonly number[]): { min: number; avg: number; max: number; mdev: number } {
  const min = Math.min(...times);
  const max = Math.max(...times);
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  const mdev = Math.sqrt(times.reduce((a, b) => a + (b - avg) ** 2, 0) / times.length);
  return { min, avg, max, mdev };
}

/** iputils time format: 3 significant digits below 100 ms. */
function iputilsTime(ms: number): string {
  if (ms >= 100) return String(Math.round(ms));
  if (ms >= 10) return ms.toFixed(1);
  if (ms >= 1) return ms.toFixed(2);
  return ms.toFixed(3);
}

function resolutionError(run: Run, name: string, tool: 'ping' | 'tracert' | 'traceroute'): void {
  const os = osOf(run);
  if (tool === 'ping') {
    if (os === 'linux') return fail(run, `ping: ${name}: Name or service not known`, 2);
    if (os === 'macos') return fail(run, `ping: cannot resolve ${name}: Unknown host`, 68);
    return fail(run, `Ping request could not find host ${name}. Please check the name and try again.`, 1);
  }
  if (tool === 'tracert') return fail(run, `Unable to resolve target system name ${name}.`, 1);
  if (os === 'linux') return fail(run, `${name}: Name or service not known\nCannot handle "host" cmdline arg \`${name}' on position 1 (argc 1)`, 2);
  return fail(run, `traceroute: unknown host ${name}`, 1);
}

// ───────────────────────────── ping ─────────────────────────────

export function posixPing(flavor: PosixFlavor, args: readonly WordToken[], run: Run): void {
  const os: Os = flavor.userland === 'gnu' ? 'linux' : 'macos';
  const parsed = parsePosix(args, { flags: 'qn46aDv', withValue: 'ciwWstI' });
  if (!parsed.ok) {
    reportPosixBadOption(flavor, 'ping', parsed, 'usage: ping [-AaDdfnoQqRrv] [-c count] [-G sweepmaxsize] [-g sweepminsize] [-h sweepincrsize] [-i wait] [-l preload] [-M mask | time] [-m ttl] [-p pattern] [-S src_addr] [-s packetsize] [-t timeout] [-W waittime] [-z tos] host', run, os === 'linux' ? 2 : 64);
    return;
  }
  const { flags, values, operands } = parsed.args;
  const dest = operands[0]?.value;
  if (!dest) {
    if (os === 'linux') fail(run, 'ping: usage error: Destination address required', 1);
    else fail(run, 'usage: ping [-AaDdfnoQqRrv] [-c count] [-G sweepmaxsize] [-g sweepminsize] [-h sweepincrsize] [-i wait] [-l preload] [-M mask | time] [-m ttl] [-p pattern] [-S src_addr] [-s packetsize] [-t timeout] [-W waittime] [-z tos] host', 64);
    return;
  }
  if (isIpv6(dest) || flags.has('6')) {
    run.unsupported('IPv6 ping is not simulated; ping the IPv4 address or the name.');
    return;
  }
  const res = resolveName(run, dest);
  if (!res.address) return resolutionError(run, dest, 'ping');
  const addr = res.address;
  const countText = values['c'];
  const count = countText === undefined ? null : Number.parseInt(countText, 10);
  if (countText !== undefined && (!Number.isFinite(count) || (count ?? 0) <= 0)) {
    fail(run, os === 'linux' ? `ping: invalid argument: '${countText}': out of range: 1 <= value <= 9223372036854775807` : `ping: invalid count of packets to transmit: \`${countText}'`, os === 'linux' ? 1 : 64);
    return;
  }
  const quiet = flags.has('q');
  const shown = count ?? 3;
  const named = !isIpv4(dest);
  const lines: string[] = [];
  lines.push(os === 'linux' ? `PING ${dest} (${addr}) 56(84) bytes of data.` : `PING ${dest} (${addr}): 56 data bytes`);
  const times: number[] = [];
  for (let i = 0; i < shown; i += 1) {
    const t = rtt(run, addr, i);
    if (t === null) {
      if (os === 'macos' && (count === null || i < shown - 1)) lines.push(`Request timeout for icmp_seq ${i}`);
      continue;
    }
    times.push(t);
    if (quiet) continue;
    const ttl = ttlOf(run, addr);
    if (os === 'linux') lines.push(`64 bytes from ${named && !flags.has('n') ? `${dest} (${addr})` : addr}: icmp_seq=${i + 1} ttl=${ttl} time=${iputilsTime(t)} ms`);
    else lines.push(`64 bytes from ${addr}: icmp_seq=${i} ttl=${ttl} time=${fixed(t, 3)} ms`);
  }
  if (count === null) {
    run.out(lines.join('\n') + '\n');
    run.keepRunning({ name: 'ping', command: `ping ${args.map((a) => a.value).join(' ')}` });
    return;
  }
  const lost = count - times.length;
  lines.push('', `--- ${dest} ping statistics ---`);
  if (os === 'linux') {
    lines.push(`${count} packets transmitted, ${times.length} received, ${Math.round((lost / count) * 100)}% packet loss, time ${(count - 1) * 1000 + count + (lost > 0 ? 58 : 0)}ms`);
    if (times.length > 0) {
      const s = stats(times);
      lines.push(`rtt min/avg/max/mdev = ${fixed(s.min, 3)}/${fixed(s.avg, 3)}/${fixed(s.max, 3)}/${fixed(s.mdev, 3)} ms`);
    }
  } else {
    lines.push(`${count} packets transmitted, ${times.length} packets received, ${((lost / count) * 100).toFixed(1)}% packet loss`);
    if (times.length > 0) {
      const s = stats(times);
      lines.push(`round-trip min/avg/max/stddev = ${fixed(s.min, 3)}/${fixed(s.avg, 3)}/${fixed(s.max, 3)}/${fixed(s.mdev, 3)} ms`);
    }
  }
  run.out(lines.join('\n') + '\n');
  if (times.length === 0) run.status = os === 'linux' ? 1 : 2;
}

/** Windows ping.exe (cmd and PowerShell): `-n`, `/n`, `-t`, `-4`. */
export function windowsPing(args: readonly WordToken[], run: Run): void {
  let count = 4;
  let forever = false;
  let dest: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const v = args[i]?.value ?? '';
    const opt = /^[-/]([a-zA-Z46])$/.exec(v)?.[1]?.toLowerCase();
    if (opt === undefined) {
      dest = v;
      continue;
    }
    if (opt === 'n') {
      const n = Number.parseInt(args[i + 1]?.value ?? '', 10);
      if (!Number.isFinite(n) || n <= 0) return fail(run, `Bad value for option -n, valid range is from 1 to 4294967295.`, 1);
      count = n;
      i += 1;
    } else if (opt === 't') forever = true;
    else if (opt === 'c') {
      run.unsupported('On Windows, ping -c selects a routing compartment (not simulated): the count switch is -n (or /n).');
      return;
    } else if (opt === 'l' || opt === 'w' || opt === 'i') i += 1;
    else if (opt === '4' || opt === 'a') continue;
    else if (opt === '6') {
      run.unsupported('IPv6 ping is not simulated; ping the IPv4 address or the name.');
      return;
    } else return fail(run, `Bad option ${v}.`, 1);
  }
  if (!dest) return fail(run, '\nUsage: ping [-t] [-a] [-n count] [-l size] [-f] [-i TTL] [-v TOS]\n            [-r count] [-s count] [[-j host-list] | [-k host-list]]\n            [-w timeout] [-R] [-S srcaddr] [-c compartment] [-p]\n            [-4] [-6] target_name\n', 1);
  const res = resolveName(run, dest);
  if (!res.address) return resolutionError(run, dest, 'ping');
  const addr = res.address;
  const lines = ['', isIpv4(dest) ? `Pinging ${addr} with 32 bytes of data:` : `Pinging ${dest} [${addr}] with 32 bytes of data:`];
  const shown = forever ? 3 : count;
  const times: number[] = [];
  for (let i = 0; i < shown; i += 1) {
    const t = rtt(run, addr, i);
    if (t === null) {
      lines.push('Request timed out.');
      continue;
    }
    times.push(t);
    lines.push(`Reply from ${addr}: bytes=32 ${t < 1 ? 'time<1ms' : `time=${Math.round(t)}ms`} TTL=${ttlOf(run, addr)}`);
  }
  if (forever) {
    run.out(lines.join('\n') + '\n');
    run.keepRunning({ name: 'PING', command: `ping ${args.map((a) => a.value).join(' ')}` });
    return;
  }
  const lost = count - times.length;
  lines.push('', `Ping statistics for ${addr}:`, `    Packets: Sent = ${count}, Received = ${times.length}, Lost = ${lost} (${Math.round((lost / count) * 100)}% loss),`);
  if (times.length > 0) {
    const r = times.map((t) => (t < 1 ? 0 : Math.round(t)));
    lines.push('Approximate round trip times in milli-seconds:', `    Minimum = ${Math.min(...r)}ms, Maximum = ${Math.max(...r)}ms, Average = ${Math.round(r.reduce((a, b) => a + b, 0) / r.length)}ms`);
  }
  run.out(lines.join('\n') + '\n');
  if (times.length === 0) run.status = 1;
}

/** PowerShell 7.4 Test-Connection (ping mode, -Quiet, -TcpPort with -Quiet, -Repeat). */
export function testConnection(args: readonly WordToken[], run: Run): void {
  const b = bindParams('Test-Connection', args, { named: ['TargetName', 'Count', 'TcpPort', 'Delay', 'BufferSize', 'MaxHops', 'TimeoutSeconds', 'Source'], positional: ['TargetName'], switches: ['Quiet', 'Repeat', 'IPv4', 'IPv6', 'Ping', 'Traceroute', 'ResolveDestination', 'DontFragment'] }, run);
  if (!b.ok) return;
  const { values, switches } = b.bound;
  const name = values['TargetName']?.value;
  if (!name) {
    run.unsupported('Test-Connection prompts for TargetName when it is missing; give the host name: Test-Connection lab.example.');
    return;
  }
  if (switches.has('Traceroute')) {
    run.unsupported('Test-Connection -Traceroute is not simulated; tracert works the same from PowerShell.');
    return;
  }
  const res = resolveName(run, name);
  if (!res.address) {
    fail(run, `Test-Connection: Testing connection to computer '${name}' failed: No such host is known.`, 1, 'no-such-path');
    if (switches.has('Quiet')) run.out('False\n');
    return;
  }
  const addr = res.address;
  const tcp = values['TcpPort']?.value;
  if (tcp !== undefined) {
    if (!switches.has('Quiet')) {
      run.unsupported('Test-Connection -TcpPort without -Quiet is not simulated: add -Quiet for True/False, or use Test-NetConnection -Port.');
      return;
    }
    const open = portOpenOn(run.world.net, addr, Number(tcp));
    run.outObjects([{ typeName: 'System.Boolean', props: { Value: open }, text: open ? 'True' : 'False' }]);
    return;
  }
  const count = values['Count'] ? Number.parseInt(values['Count'].value, 10) : 4;
  const repeat = switches.has('Repeat');
  const shown = repeat ? 3 : count;
  const rows: PsObject[] = [];
  for (let i = 0; i < shown; i += 1) {
    const t = rtt(run, addr, i);
    rows.push({ typeName: 'Microsoft.PowerShell.Commands.TestConnectionCommand+PingStatus', props: { Ping: i + 1, Source: run.world.identity.host, Address: t === null ? '*' : addr, Latency: t === null ? 0 : Math.round(t), BufferSize: 32, Status: t === null ? 'TimedOut' : 'Success' } });
  }
  if (switches.has('Quiet')) {
    const ok = rows.some((r) => r.props['Status'] === 'Success');
    run.outObjects([{ typeName: 'System.Boolean', props: { Value: ok }, text: ok ? 'True' : 'False' }]);
    return;
  }
  run.outObjects(rows, (objs) => {
    const head = `\n   Destination: ${name}\n\nPing Source           Address                   Latency BufferSize Status\n${' '.repeat(48)}${'(ms)'.padStart(7)} ${'(B)'.padStart(10)}\n---- ------           -------                   ------- ---------- ------\n`;
    const body = objs.map((o) => `${String(o.props['Ping']).padStart(4)} ${String(o.props['Source']).padEnd(16)} ${String(o.props['Address']).padEnd(25)} ${String(o.props['Latency']).padStart(7)} ${String(o.props['BufferSize']).padStart(10)} ${String(o.props['Status'])}`).join('\n');
    return `${head}${body}\n\n`;
  });
  if (repeat) run.keepRunning({ name: 'pwsh', command: `Test-Connection ${name} -Repeat` });
}

// ───────────────────────────── traceroute / tracert ─────────────────────────────

function hopsTo(run: Run, address: string): NetHost['hops'] {
  const t = target(run, address);
  if (t.own) return [{ address, ms: 0.05 }];
  if (t.host) return t.host.hops;
  // Unknown destination: the gateway answers, then nothing.
  const gw = defaultGateway(run.world.net);
  return [...(gw ? [{ address: gw, ms: 0.4 }] : []), { address: '*', ms: null }];
}

export function traceroute(flavor: PosixFlavor, args: readonly WordToken[], run: Run): void {
  const os = flavor.userland === 'gnu' ? 'linux' : 'macos';
  const parsed = parsePosix(args, { flags: 'nI46', withValue: 'mqwp' });
  if (!parsed.ok) {
    reportPosixBadOption(flavor, 'traceroute', parsed, 'Usage: traceroute [-adDeFInrSvx] [-A as_server] [-f first_ttl] [-g gateway] [-i iface] [-M first_ttl] [-m max_ttl] [-p port] [-P proto] [-q nqueries] [-s src_addr] [-t tos] [-w waittime] [-z pausemsecs] host [packetlen]', run, os === 'linux' ? 2 : 64);
    return;
  }
  const { flags, values, operands } = parsed.args;
  const dest = operands[0]?.value;
  if (!dest) {
    fail(run, os === 'linux' ? 'Usage:\n  traceroute [ -46dFITnreAUDV ] [ -f first_ttl ] [ -g gate,... ] [ -i device ] [ -m max_ttl ] [ -N squeries ] [ -p port ] [ -t tos ] [ -l flow_label ] [ -w MAX,HERE,NEAR ] [ -q nqueries ] [ -s src_addr ] [ -z sendwait ] [ --fwmark=num ] host [ packetlen ]' : 'Usage: traceroute [-adDeFInrSvx] [-A as_server] [-f first_ttl] [-g gateway] [-i iface] [-M first_ttl] [-m max_ttl] [-p port] [-P proto] [-q nqueries] [-s src_addr] [-t tos] [-w waittime] [-z pausemsecs] host [packetlen]', os === 'linux' ? 2 : 64);
    return;
  }
  const res = resolveName(run, dest);
  if (!res.address) return resolutionError(run, dest, 'traceroute');
  const addr = res.address;
  const max = values['m'] ? Number.parseInt(values['m'], 10) : os === 'linux' ? 30 : 64;
  const numeric = flags.has('n');
  const lines = [os === 'linux' ? `traceroute to ${dest} (${addr}), ${max} hops max, 60 byte packets` : `traceroute to ${dest} (${addr}), ${max} hops max, 52 byte packets`];
  const hops = hopsTo(run, addr);
  for (let ttl = 1; ttl <= max; ttl += 1) {
    const hop = hops[ttl - 1];
    if (!hop || hop.ms === null || hop.address === '*') {
      lines.push(`${String(ttl).padStart(2)}  * * *`);
      continue;
    }
    const label = numeric ? hop.address : `${hop.name ?? hop.address} (${hop.address})`;
    const ms = [hop.ms, hop.ms * 0.98, hop.ms * 1.02].map((m) => `${fixed(m, 3)} ms`).join('  ');
    lines.push(`${String(ttl).padStart(2)}  ${label}  ${ms}`);
    if (hop.address === addr) break;
  }
  run.out(lines.join('\n') + '\n');
}

export function tracert(args: readonly WordToken[], run: Run): void {
  let numeric = false;
  let max = 30;
  let dest: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const v = args[i]?.value ?? '';
    const opt = /^[-/]([a-zA-Z46])$/.exec(v)?.[1]?.toLowerCase();
    if (opt === undefined) dest = v;
    else if (opt === 'd') numeric = true;
    else if (opt === 'h') {
      max = Number.parseInt(args[i + 1]?.value ?? '30', 10) || 30;
      i += 1;
    } else if (opt === 'w' || opt === 'j' || opt === 's') i += 1;
    else if (opt === '4') continue;
    else return fail(run, `${v} is not a valid command option.\n\nUsage: tracert [-d] [-h maximum_hops] [-j host-list] [-w timeout]\n               [-R] [-S srcaddr] [-4] [-6] target_name\n`, 1);
  }
  if (!dest) return fail(run, '\nUsage: tracert [-d] [-h maximum_hops] [-j host-list] [-w timeout]\n               [-R] [-S srcaddr] [-4] [-6] target_name\n', 1);
  const res = resolveName(run, dest);
  if (!res.address) return resolutionError(run, dest, 'tracert');
  const addr = res.address;
  // -d only skips the lookups of the hops: a name typed on the command line is still shown.
  const lines = ['', isIpv4(dest) ? `Tracing route to ${addr} over a maximum of ${max} hops` : `Tracing route to ${dest} [${addr}]`, ...(isIpv4(dest) ? [] : [`over a maximum of ${max} hops:`]), ''];
  const hops = hopsTo(run, addr);
  const msCell = (m: number) => (m < 1 ? '<1 ms' : `${Math.round(m)} ms`).padStart(8);
  for (let ttl = 1; ttl <= max; ttl += 1) {
    const hop = hops[Math.min(ttl - 1, hops.length - 1)];
    const past = ttl > hops.length;
    if (!hop || hop.ms === null || hop.address === '*') {
      lines.push(`${String(ttl).padStart(3)}     *        *        *     Request timed out.`);
      continue;
    }
    if (past) break;
    const label = numeric || !hop.name ? hop.address : `${hop.name} [${hop.address}]`;
    lines.push(`${String(ttl).padStart(3)}${msCell(hop.ms)}${msCell(hop.ms * 0.98)}${msCell(hop.ms * 1.02)}  ${label}`);
    if (hop.address === addr) break;
  }
  lines.push('', 'Trace complete.');
  run.out(lines.join('\n') + '\n');
}

// ───────────────────────────── Interfaces and routes ─────────────────────────────

function ifIndex(net: NetSlice, name: string): number {
  return net.interfaces.findIndex((i) => i.name === name) + 1;
}

export function ipCommand(args: readonly WordToken[], run: Run): void {
  const words = args.map((a) => a.value);
  let family: '4' | '6' | null = null;
  let brief = false;
  while (words[0]?.startsWith('-')) {
    const o = words.shift() ?? '';
    if (o === '-4') family = '4';
    else if (o === '-6') family = '6';
    else if (o === '-br' || o === '-brief') brief = true;
    else if (o === '-c' || o === '-color' || o === '--color') continue;
    else return fail(run, `Option "${o}" is unknown, try "ip -help".`, 255);
  }
  const object = words.shift();
  if (!object) return fail(run, 'Usage: ip [ OPTIONS ] OBJECT { COMMAND | help }\nwhere  OBJECT := { address | link | neighbour | route | rule | ... }\n       OPTIONS := { -4 | -6 | -br[ief] | -c[olor] | ... }', 255);
  const net = run.world.net;
  const is = (full: string, min: number) => object.length >= min && full.startsWith(object);
  if (is('address', 1) || object === 'addr') {
    const cmd = words[0] && ['show', 'list', 'ls', 'sh', 's', 'l', 'lst'].includes(words[0]) ? words.shift() : undefined;
    void cmd;
    if (words[0] && ['add', 'del', 'delete', 'change', 'replace', 'flush'].includes(words[0])) {
      run.unsupported('Changing addresses (ip address add/del) needs root and is not simulated; ip address show is.');
      return;
    }
    if (words[0] === 'dev') words.shift();
    const dev = words[0];
    const list = net.interfaces.filter((i) => dev === undefined || i.name === dev);
    if (dev !== undefined && list.length === 0) return fail(run, `Device "${dev}" does not exist.`, 1);
    const out: string[] = [];
    for (const i of list) {
      const n = ifIndex(net, i.name);
      if (brief) {
        const addrs = [...(family !== '6' ? i.ipv4.map((a) => `${a.address}/${a.prefix}`) : []), ...(family !== '4' ? i.ipv6.map((a) => `${a.address}/${a.prefix}`) : [])];
        out.push(`${i.name.padEnd(16)} ${(i.loopback ? 'UNKNOWN' : i.up ? 'UP' : 'DOWN').padEnd(14)} ${addrs.join(' ')} `);
        continue;
      }
      out.push(`${n}: ${i.name}: <${i.loopback ? 'LOOPBACK,UP,LOWER_UP' : 'BROADCAST,MULTICAST,UP,LOWER_UP'}> mtu ${i.mtu} qdisc ${i.loopback ? 'noqueue' : 'fq_codel'} state ${i.loopback ? 'UNKNOWN' : i.up ? 'UP' : 'DOWN'} group default qlen 1000`);
      if (family === null) out.push(i.loopback ? `    link/loopback ${i.mac} brd 00:00:00:00:00:00` : `    link/ether ${i.mac} brd ff:ff:ff:ff:ff:ff`);
      if (family !== '6') {
        for (const a of i.ipv4) {
          out.push(i.loopback ? `    inet ${a.address}/${a.prefix} scope host ${i.name}` : `    inet ${a.address}/${a.prefix} brd ${broadcast(a.address, a.prefix)} scope global ${i.name}`);
          out.push('       valid_lft forever preferred_lft forever');
        }
      }
      if (family !== '4') {
        for (const a of i.ipv6) {
          out.push(i.loopback ? `    inet6 ${a.address}/${a.prefix} scope host noprefixroute ` : `    inet6 ${a.address}/${a.prefix} scope global `);
          out.push('       valid_lft forever preferred_lft forever');
        }
      }
    }
    run.out(out.join('\n') + '\n');
    return;
  }
  if (is('route', 1)) {
    const cmd = words.shift();
    if (cmd === 'get') {
      const dest = words[0];
      if (!dest || !isIpv4(dest)) return fail(run, `Error: inet prefix is expected rather than "${dest ?? ''}".`, 1);
      const pi = primaryInterface(net);
      const src = pi?.ipv4[0]?.address ?? '';
      const local = dest.startsWith(src.split('.').slice(0, 3).join('.') + '.');
      run.out(`${dest} ${local ? '' : `via ${defaultGateway(net) ?? ''} `}dev ${pi?.name ?? 'eth0'} src ${src} uid ${run.world.identity.uid} \n    cache \n`);
      return;
    }
    if (cmd !== undefined && !['show', 'list', 'ls'].includes(cmd)) {
      run.unsupported('Changing routes (ip route add/del) needs root and is not simulated; ip route show and ip route get are.');
      return;
    }
    const out = net.routes.map((r) => {
      if (r.destination === 'default') return `default via ${r.gateway ?? ''} dev ${r.iface} proto static metric ${r.metric} `;
      const pi = net.interfaces.find((i) => i.name === r.iface);
      return `${r.destination} dev ${r.iface} proto kernel scope link src ${pi?.ipv4[0]?.address ?? ''} metric ${r.metric} `;
    });
    run.out(out.join('\n') + '\n');
    return;
  }
  if (is('link', 1)) {
    const out: string[] = [];
    for (const i of net.interfaces) {
      out.push(`${ifIndex(net, i.name)}: ${i.name}: <${i.loopback ? 'LOOPBACK,UP,LOWER_UP' : 'BROADCAST,MULTICAST,UP,LOWER_UP'}> mtu ${i.mtu} qdisc ${i.loopback ? 'noqueue' : 'fq_codel'} state ${i.loopback ? 'UNKNOWN' : 'UP'} mode DEFAULT group default qlen 1000`);
      out.push(i.loopback ? `    link/loopback ${i.mac} brd 00:00:00:00:00:00` : `    link/ether ${i.mac} brd ff:ff:ff:ff:ff:ff`);
    }
    run.out(out.join('\n') + '\n');
    return;
  }
  if (is('neighbour', 1) || is('neighbor', 1)) {
    run.unsupported('ip neighbour (the ARP table) is not simulated; ip address and ip route are.');
    return;
  }
  fail(run, `Object "${object}" is unknown, try "ip help".`, 255);
}

/** macOS (BSD) ifconfig. */
export function ifconfigMac(args: readonly WordToken[], run: Run): void {
  const words = args.map((a) => a.value);
  const net = run.world.net;
  if (words.length > 1) {
    run.unsupported('Changing an interface with ifconfig needs root and is not simulated; ifconfig and ifconfig en0 are.');
    return;
  }
  const name = words[0] === '-a' ? undefined : words[0];
  const list = net.interfaces.filter((i) => name === undefined || i.name === name);
  if (name !== undefined && list.length === 0) return fail(run, `ifconfig: interface ${name} does not exist`, 1);
  const out: string[] = [];
  for (const i of list) {
    if (i.loopback) {
      out.push(`${i.name}: flags=8049<UP,LOOPBACK,RUNNING,MULTICAST> mtu 16384`);
      out.push('\toptions=1203<RXCSUM,TXCSUM,TXSTATUS,SW_TIMESTAMP>');
      for (const a of i.ipv4) out.push(`\tinet ${a.address} netmask 0x${a.prefix === 8 ? 'ff000000' : 'ffffff00'} `);
      for (const a of i.ipv6) out.push(`\tinet6 ${a.address} prefixlen ${a.prefix} `);
      out.push('\tnd6 options=201<PERFORMNUD,DAD>');
      continue;
    }
    out.push(`${i.name}: flags=8863<UP,BROADCAST,SMART,RUNNING,SIMPLEX,MULTICAST> mtu ${i.mtu}`);
    out.push('\toptions=6460<TSO4,TSO6,CHANNEL_IO,PARTIAL_CSUM,ZEROINVERT_CSUM>');
    out.push(`\tether ${i.mac}`);
    for (const a of i.ipv6) out.push(`\tinet6 ${a.address} prefixlen ${a.prefix} autoconf secured `);
    for (const a of i.ipv4) {
      const hexMask = netmask(a.prefix).split('.').map((p) => Number(p).toString(16).padStart(2, '0')).join('');
      out.push(`\tinet ${a.address} netmask 0x${hexMask} broadcast ${broadcast(a.address, a.prefix)}`);
    }
    out.push('\tnd6 options=201<PERFORMNUD,DAD>', '\tmedia: autoselect', `\tstatus: ${i.up ? 'active' : 'inactive'}`);
  }
  run.out(out.join('\n') + '\n');
}

/** macOS `route -n get default` / `route get HOST`. */
export function routeMac(args: readonly WordToken[], run: Run): void {
  const words = args.map((a) => a.value).filter((w) => w !== '-n');
  if (words[0] !== 'get') {
    if (words[0] === 'add' || words[0] === 'delete' || words[0] === 'flush' || words[0] === 'change') {
      run.unsupported('Changing routes needs root and is not simulated; route -n get default is.');
      return;
    }
    fail(run, 'usage: route [-dnqtv] command [[modifiers] args]', 64);
    return;
  }
  const net = run.world.net;
  const dest = words[1] ?? 'default';
  const pi = primaryInterface(net);
  const gw = defaultGateway(net) ?? '';
  const local = dest !== 'default' && isIpv4(dest) && dest.startsWith((pi?.ipv4[0]?.address ?? '').split('.').slice(0, 3).join('.') + '.');
  const lines = [
    `   route to: ${dest}`,
    `destination: ${dest === 'default' ? 'default' : local ? dest.split('.').slice(0, 3).join('.') + '.0' : 'default'}`,
    `       mask: ${dest === 'default' || !local ? 'default' : '255.255.255.0'}`,
    ...(local ? [] : [`    gateway: ${gw}`]),
    `  interface: ${pi?.name ?? 'en0'}`,
    `      flags: <UP,${local ? '' : 'GATEWAY,'}DONE,STATIC,PRCLONING,GLOBAL>`,
    ' recvpipe  sendpipe  ssthresh  rtt,msec    rttvar  hopcount      mtu     expire',
    `       0         0         0         0         0         0      ${pi?.mtu ?? 1500}         0 `,
  ];
  run.out(lines.join('\n') + '\n');
}

/** Windows `route print` (cmd and PowerShell). */
export function routePrint(args: readonly WordToken[], run: Run): void {
  const sub = args[0]?.value.toLowerCase();
  if (sub !== 'print') {
    if (sub === 'add' || sub === 'delete' || sub === 'change') {
      run.unsupported('Changing routes needs an elevated prompt and is not simulated; route print is.');
      return;
    }
    fail(run, '\nManipulates network routing tables.\n\nROUTE [-f] [-p] [-4|-6] command [destination]\n                  [MASK netmask]  [gateway] [METRIC metric]  [IF interface]\n', 1);
    return;
  }
  const net = run.world.net;
  const pi = primaryInterface(net);
  const ip = pi?.ipv4[0]?.address ?? '';
  const gw = defaultGateway(net) ?? '';
  const bar = '='.repeat(75);
  const lines = [
    bar,
    'Interface List',
    ` 12...${(pi?.mac ?? '').replace(/:/g, ' ')} ......Example Virtual Ethernet Adapter`,
    '  1...........................Software Loopback Interface 1',
    bar,
    '',
    'IPv4 Route Table',
    bar,
    'Active Routes:',
    'Network Destination        Netmask          Gateway       Interface  Metric',
    `          0.0.0.0          0.0.0.0${gw.padStart(17)}${ip.padStart(17)}     25`,
    `        127.0.0.0        255.0.0.0         On-link         127.0.0.1    331`,
    `        127.0.0.1  255.255.255.255         On-link         127.0.0.1    331`,
    `${'192.0.2.0'.padStart(17)}    255.255.255.0         On-link${ip.padStart(18)}    281`,
    `${ip.padStart(17)}  255.255.255.255         On-link${ip.padStart(18)}    281`,
    bar,
    'Persistent Routes:',
    '  None',
  ];
  run.out(lines.join('\n') + '\n');
}

/** Windows ipconfig (cmd and PowerShell): plain, /all, /flushdns. */
export function ipconfig(args: readonly WordToken[], run: Run): void {
  const sw = args[0]?.value.toLowerCase();
  const net = run.world.net;
  if (sw === '/flushdns') {
    run.out('\nWindows IP Configuration\n\nSuccessfully flushed the DNS Resolver Cache.\n');
    return;
  }
  if (sw === '/displaydns' || sw === '/release' || sw === '/renew' || sw === '/registerdns') {
    run.unsupported(`ipconfig ${sw} is not simulated; ipconfig, ipconfig /all and ipconfig /flushdns are.`);
    return;
  }
  if (sw !== undefined && sw !== '/all') {
    fail(run, `\nError: unrecognized or incomplete command line.\n\nUSAGE:\n    ipconfig [/allcompartments] [/? | /all |\n                                 /renew [adapter] | /release [adapter] |\n                                 /renew6 [adapter] | /release6 [adapter] |\n                                 /flushdns | /displaydns | /registerdns |\n                                 /showclassid adapter |\n                                 /setclassid adapter [classid] |\n                                 /showclassid6 adapter |\n                                 /setclassid6 adapter [classid] ]\n`, 1);
    return;
  }
  const all = sw === '/all';
  const pi = primaryInterface(net);
  const lines = ['', 'Windows IP Configuration', ''];
  if (all) {
    lines.push(
      `   Host Name . . . . . . . . . . . . : ${run.world.identity.host}`,
      '   Primary Dns Suffix  . . . . . . . : ',
      '   Node Type . . . . . . . . . . . . : Hybrid',
      '   IP Routing Enabled. . . . . . . . : No',
      '   WINS Proxy Enabled. . . . . . . . : No',
      '   DNS Suffix Search List. . . . . . : lab.example',
    );
  }
  lines.push('', `Ethernet adapter ${pi?.alias ?? 'Ethernet'}:`, '');
  lines.push('   Connection-specific DNS Suffix  . : lab.example');
  if (all) {
    lines.push('   Description . . . . . . . . . . . : Example Virtual Ethernet Adapter', `   Physical Address. . . . . . . . . : ${(pi?.mac ?? '').replace(/:/g, '-').toUpperCase()}`, '   DHCP Enabled. . . . . . . . . . . : No', '   Autoconfiguration Enabled . . . . : Yes');
  }
  for (const a of pi?.ipv6 ?? []) lines.push(`   IPv6 Address. . . . . . . . . . . : ${a.address}${all ? '(Preferred) ' : ''}`);
  for (const a of pi?.ipv4 ?? []) {
    lines.push(`   IPv4 Address. . . . . . . . . . . : ${a.address}${all ? '(Preferred) ' : ''}`);
    lines.push(`   Subnet Mask . . . . . . . . . . . : ${netmask(a.prefix)}`);
  }
  lines.push(`   Default Gateway . . . . . . . . . : ${defaultGateway(net) ?? ''}`);
  if (all) lines.push(`   DNS Servers . . . . . . . . . . . : ${net.dnsServer}`, '   NetBIOS over Tcpip. . . . . . . . : Enabled');
  run.out(lines.join('\n') + '\n');
}

/** Get-NetIPAddress (default list view). */
export function getNetIPAddress(args: readonly WordToken[], run: Run): void {
  const b = bindParams('Get-NetIPAddress', args, { named: ['AddressFamily', 'InterfaceAlias', 'InterfaceIndex', 'IPAddress', 'PrefixOrigin'], positional: ['IPAddress'], switches: [] }, run);
  if (!b.ok) return;
  const fam = b.bound.values['AddressFamily']?.value.toLowerCase();
  if (fam !== undefined && fam !== 'ipv4' && fam !== 'ipv6') {
    fail(run, `Get-NetIPAddress: Cannot process argument transformation on parameter 'AddressFamily'. Cannot convert value "${b.bound.values['AddressFamily']?.value}" to type "AddressFamily". Error: "Unable to match the identifier name ${b.bound.values['AddressFamily']?.value} to a valid enumerator name. Specify one of the following enumerator names and try again:\nIPv4, IPv6"`, 1, 'unknown-parameter');
    return;
  }
  const alias = b.bound.values['InterfaceAlias']?.value.toLowerCase();
  const objs: PsObject[] = [];
  const net = run.world.net;
  for (const family of ['IPv6', 'IPv4'] as const) {
    if (fam !== undefined && fam !== family.toLowerCase()) continue;
    for (const i of [...net.interfaces].reverse()) {
      const ifAlias = i.loopback ? 'Loopback Pseudo-Interface 1' : i.alias ?? i.name;
      if (alias !== undefined && ifAlias.toLowerCase() !== alias) continue;
      for (const a of family === 'IPv4' ? i.ipv4 : i.ipv6) {
        objs.push({
          typeName: 'Microsoft.Management.Infrastructure.CimInstance#ROOT/StandardCimv2/MSFT_NetIPAddress',
          props: {
            IPAddress: a.address,
            InterfaceIndex: i.loopback ? 1 : 12,
            InterfaceAlias: ifAlias,
            AddressFamily: family,
            Type: 'Unicast',
            PrefixLength: a.prefix,
            PrefixOrigin: i.loopback ? 'WellKnown' : 'Manual',
            SuffixOrigin: i.loopback ? 'WellKnown' : 'Manual',
            AddressState: 'Preferred',
            ValidLifetime: 'Infinite ([TimeSpan]::MaxValue)',
            PreferredLifetime: 'Infinite ([TimeSpan]::MaxValue)',
            SkipAsSource: 'False',
            PolicyStore: 'ActiveStore',
          },
        });
      }
    }
  }
  if (objs.length === 0 && alias !== undefined) {
    fail(run, `Get-NetIPAddress: No matching MSFT_NetIPAddress objects found by CIM query for instances of the ROOT/StandardCimv2/MSFT_NetIPAddress class on the  CIM server: SELECT * FROM MSFT_NetIPAddress  WHERE ((InterfaceAlias LIKE '${b.bound.values['InterfaceAlias']?.value}')). Verify query parameters and retry.`, 1, 'no-such-path');
    return;
  }
  run.outObjects(objs, listView);
}

/** PowerShell default list view: `Name : value`, aligned on the longest property name. */
export function listView(objs: readonly PsObject[]): string {
  if (objs.length === 0) return '';
  return (
    '\n' +
    objs
      .map((o) => {
        const keys = Object.keys(o.props);
        const w = Math.max(...keys.map((k) => k.length));
        return keys.map((k) => `${k.padEnd(w)} : ${psCell(o.props[k] ?? null).split('\n').join(`\n${' '.repeat(w + 3)}`)}`).join('\n');
      })
      .join('\n\n') +
    '\n\n'
  );
}

function psCell(v: PsObject['props'][string]): string {
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  return String(v);
}

/** A fixed-width table: columns with widths and alignment. */
export function psTable(objs: readonly PsObject[], cols: readonly { key: string; width: number; right?: boolean; header?: string }[]): string {
  if (objs.length === 0) return '';
  const cell = (text: string, c: { width: number; right?: boolean }, last: boolean) => (c.right ? text.padStart(c.width) : last ? text : text.padEnd(c.width));
  const head = cols.map((c, i) => cell(c.header ?? c.key, c, i === cols.length - 1)).join(' ');
  const rule = cols.map((c, i) => cell('-'.repeat((c.header ?? c.key).length), c, i === cols.length - 1)).join(' ');
  const rows = objs.map((o) => cols.map((c, i) => cell(psCell(o.props[c.key] ?? null), c, i === cols.length - 1)).join(' ').trimEnd());
  return `\n${head}\n${rule}\n${rows.join('\n')}\n\n`;
}

export function getNetRoute(args: readonly WordToken[], run: Run): void {
  const b = bindParams('Get-NetRoute', args, { named: ['AddressFamily', 'DestinationPrefix', 'InterfaceAlias', 'NextHop'], positional: ['DestinationPrefix'], switches: [] }, run);
  if (!b.ok) return;
  const net = run.world.net;
  const pi = primaryInterface(net);
  const rows: PsObject[] = [
    { typeName: 'MSFT_NetRoute', props: { ifIndex: 12, DestinationPrefix: '0.0.0.0/0', NextHop: defaultGateway(net) ?? '0.0.0.0', RouteMetric: 0, ifMetric: 25, PolicyStore: 'ActiveStore' } },
    { typeName: 'MSFT_NetRoute', props: { ifIndex: 12, DestinationPrefix: `${pi?.ipv4[0]?.address ?? ''}/32`, NextHop: '0.0.0.0', RouteMetric: 256, ifMetric: 25, PolicyStore: 'ActiveStore' } },
    { typeName: 'MSFT_NetRoute', props: { ifIndex: 12, DestinationPrefix: '192.0.2.0/24', NextHop: '0.0.0.0', RouteMetric: 256, ifMetric: 25, PolicyStore: 'ActiveStore' } },
    { typeName: 'MSFT_NetRoute', props: { ifIndex: 1, DestinationPrefix: '127.0.0.0/8', NextHop: '0.0.0.0', RouteMetric: 256, ifMetric: 75, PolicyStore: 'ActiveStore' } },
  ];
  const prefix = b.bound.values['DestinationPrefix']?.value;
  const fam = b.bound.values['AddressFamily']?.value.toLowerCase();
  const shown = rows.filter((r) => (prefix === undefined || r.props['DestinationPrefix'] === prefix) && (fam === undefined || fam === 'ipv4'));
  if (shown.length === 0) {
    fail(run, `Get-NetRoute: No matching MSFT_NetRoute objects found by CIM query for instances of the ROOT/StandardCimv2/MSFT_NetRoute class on the  CIM server. Verify query parameters and retry.`, 1, 'no-such-path');
    return;
  }
  run.outObjects(shown, (objs) =>
    psTable(objs, [
      { key: 'ifIndex', width: 7 },
      { key: 'DestinationPrefix', width: 46 },
      { key: 'NextHop', width: 40 },
      { key: 'RouteMetric', width: 11, right: true },
      { key: 'ifMetric', width: 8 },
      { key: 'PolicyStore', width: 11 },
    ]),
  );
}

export function getDnsClientServerAddress(args: readonly WordToken[], run: Run): void {
  const b = bindParams('Get-DnsClientServerAddress', args, { named: ['InterfaceAlias', 'AddressFamily', 'InterfaceIndex'], positional: ['InterfaceAlias'], switches: [] }, run);
  if (!b.ok) return;
  const net = run.world.net;
  const pi = primaryInterface(net);
  const rows: PsObject[] = [
    { typeName: 'MSFT_DNSClientServerAddress', props: { InterfaceAlias: pi?.alias ?? 'Ethernet', InterfaceIndex: 12, AddressFamily: 'IPv4', ServerAddresses: `{${net.dnsServer}}` } },
    { typeName: 'MSFT_DNSClientServerAddress', props: { InterfaceAlias: pi?.alias ?? 'Ethernet', InterfaceIndex: 12, AddressFamily: 'IPv6', ServerAddresses: '{}' } },
    { typeName: 'MSFT_DNSClientServerAddress', props: { InterfaceAlias: 'Loopback Pseudo-Interface 1', InterfaceIndex: 1, AddressFamily: 'IPv4', ServerAddresses: '{}' } },
  ];
  const alias = b.bound.values['InterfaceAlias']?.value.toLowerCase();
  const fam = b.bound.values['AddressFamily']?.value.toLowerCase();
  const shown = rows.filter((r) => (alias === undefined || String(r.props['InterfaceAlias']).toLowerCase() === alias) && (fam === undefined || String(r.props['AddressFamily']).toLowerCase() === fam));
  run.outObjects(shown, (objs) => {
    const head = '\nInterfaceAlias               Interface Address ServerAddresses\n                             Index     Family\n--------------               --------- ------- ---------------\n';
    return head + objs.map((o) => `${String(o.props['InterfaceAlias']).padEnd(28)} ${String(o.props['InterfaceIndex']).padStart(9)} ${String(o.props['AddressFamily']).padEnd(7)} ${String(o.props['ServerAddresses'])}`).join('\n') + '\n\n';
  });
}

/** systemd-resolved front end (Ubuntu): status, dns, flush-caches. */
export function resolvectl(args: readonly WordToken[], run: Run): void {
  const sub = args[0]?.value ?? 'status';
  const net = run.world.net;
  const pi = primaryInterface(net);
  if (sub === 'flush-caches') return;
  if (sub === 'status' || sub === 'dns') {
    if (sub === 'dns') {
      run.out(`Global:\nLink ${ifIndex(net, pi?.name ?? 'eth0')} (${pi?.name ?? 'eth0'}): ${net.dnsServer}\n`);
      return;
    }
    run.out(
      [
        'Global',
        '         Protocols: -LLMNR -mDNS -DNSOverTLS DNSSEC=no/unsupported',
        '  resolv.conf mode: stub',
        '',
        `Link ${ifIndex(net, pi?.name ?? 'eth0')} (${pi?.name ?? 'eth0'})`,
        '    Current Scopes: DNS',
        '         Protocols: +DefaultRoute -LLMNR -mDNS -DNSOverTLS DNSSEC=no/unsupported',
        `Current DNS Server: ${net.dnsServer}`,
        `       DNS Servers: ${net.dnsServer}`,
        '        DNS Domain: lab.example',
      ].join('\n') + '\n',
    );
    return;
  }
  run.unsupported(`resolvectl ${sub} is not simulated; resolvectl status, dns and flush-caches are.`);
}

/** macOS `scutil --dns` (the resolver configuration). */
export function scutil(args: readonly WordToken[], run: Run): void {
  if (args[0]?.value !== '--dns') {
    run.unsupported('Only scutil --dns is simulated.');
    return;
  }
  const net = run.world.net;
  const pi = primaryInterface(net);
  run.out(
    [
      'DNS configuration',
      '',
      'resolver #1',
      '  search domain[0] : lab.example',
      `  nameserver[0] : ${net.dnsServer}`,
      `  if_index : 6 (${pi?.name ?? 'en0'})`,
      '  flags    : Request A records, Request AAAA records',
      '  reach    : 0x00000002 (Reachable)',
      '',
    ].join('\n') + '\n',
  );
}

// ───────────────────────────── Sockets ─────────────────────────────

function ownedByUser(run: Run, s: Socket): boolean {
  if (s.pid === null) return false;
  // A socket whose process is not in the process table belongs to a program the learner started (a dev server).
  const p = findProcess(run.world.procs, s.pid);
  return p === undefined || p.user === run.world.identity.user;
}

function backlog(s: Socket): number {
  return s.localPort === 22 ? 128 : s.localPort === 5432 ? 244 : s.localPort === 53 ? 4096 : 511;
}

/** iproute2 ss: -t -u -l -p -n -a (Linux). */
export function ss(flavor: PosixFlavor, args: readonly WordToken[], run: Run): void {
  const parsed = parsePosix(args, { flags: 'tulpnaHe46x', long: { tcp: 't', udp: 'u', listening: 'l', processes: 'p', numeric: 'n', all: 'a', 'no-header': 'H' } });
  if (!parsed.ok) {
    if (parsed.long) fail(run, `ss: unrecognized option '${parsed.bad}'\nUsage: ss [ OPTIONS ]\n       ss [ OPTIONS ] [ FILTER ]`, 1, 'invalid-option');
    else fail(run, `ss: invalid option -- '${parsed.bad}'\nUsage: ss [ OPTIONS ]\n       ss [ OPTIONS ] [ FILTER ]`, 1, 'invalid-option');
    return;
  }
  void flavor;
  const { flags, operands } = parsed.args;
  if (operands.length > 0) {
    run.unsupported('ss filters (state, sport = :443, dst …) are not simulated; pipe the output to grep instead.');
    return;
  }
  const protoSel = new Set<string>();
  if (flags.has('t')) protoSel.add('tcp');
  if (flags.has('u')) protoSel.add('udp');
  if (protoSel.size === 0) {
    protoSel.add('tcp');
    protoSel.add('udp');
  }
  const numeric = flags.has('n');
  const showProc = flags.has('p');
  const listening = flags.has('l');
  const all = flags.has('a');
  const socks = [...run.world.net.sockets]
    .filter((s) => protoSel.has(s.proto))
    .filter((s) => (all ? true : listening ? s.state === 'LISTEN' || s.state === 'UNCONN' : s.state === 'ESTABLISHED'))
    .sort((a, b) => (a.proto === b.proto ? a.localPort - b.localPort : a.proto === 'udp' ? -1 : 1));
  const root = privileged(run);
  const withNetid = protoSel.size > 1;
  const addrOf = (s: Socket) => {
    const a = s.localAddress === '127.0.0.53' ? '127.0.0.53%lo' : s.localAddress;
    return numeric ? a : a === '127.0.0.1' ? 'localhost' : a.startsWith('127.0.0.53') ? '_localdnsstub%lo' : a;
  };
  const portOf = (s: Socket) => (numeric ? String(s.localPort) : serviceName(s.localPort));
  const w1 = Math.max(13, ...socks.map((s) => addrOf(s).length));
  const w2 = Math.max(4, ...socks.map((s) => portOf(s).length));
  const peer = '0.0.0.0';
  const w3 = Math.max(12, peer.length);
  const head = `${withNetid ? 'Netid ' : ''}State  Recv-Q Send-Q ${'Local Address'.padStart(w1)}:${'Port'.padEnd(w2)} ${'Peer Address'.padStart(w3)}:${'Port'.padEnd(4)}Process`;
  const rows = socks.map((s) => {
    const proc = showProc && s.pid !== null && s.process !== null && (root || ownedByUser(run, s)) ? `users:(("${s.process}",pid=${s.pid},fd=${s.localPort === 443 ? 7 : 6}))` : '';
    const state = s.state === 'LISTEN' ? 'LISTEN' : s.state === 'UNCONN' ? 'UNCONN' : 'ESTAB';
    return `${withNetid ? `${s.proto.padEnd(5)} ` : ''}${state.padEnd(6)} ${'0'.padEnd(6)} ${String(s.state === 'LISTEN' ? backlog(s) : 0).padEnd(6)} ${addrOf(s).padStart(w1)}:${portOf(s).padEnd(w2)} ${peer.padStart(w3)}:${'*'.padEnd(4)}${proc}`;
  });
  run.out([...(flags.has('H') ? [] : [head]), ...rows].join('\n') + '\n');
  if (showProc && !root && socks.some((s) => s.pid !== null && !ownedByUser(run, s))) {
    run.note('Without root (sudo), ss shows the owning process only for your own programs; sockets of system services have an empty Process column.');
  }
}

/** macOS netstat: -an [-p tcp|udp], -rn. Linux: not installed (net-tools). */
export function netstatMac(args: readonly WordToken[], run: Run): void {
  const words = args.map((a) => a.value);
  const flags = words.filter((w) => w.startsWith('-')).join('').replace(/-/g, '');
  const pIndex = words.indexOf('-p');
  const proto = pIndex >= 0 ? words[pIndex + 1] : undefined;
  const net = run.world.net;
  if (flags.includes('r')) {
    const pi = primaryInterface(net);
    const lines = [
      'Routing tables',
      '',
      'Internet:',
      'Destination        Gateway            Flags               Netif Expire',
      `${'default'.padEnd(18)} ${(defaultGateway(net) ?? '').padEnd(18)} ${'UGScg'.padEnd(19)} ${(pi?.name ?? 'en0').padStart(5)}       `,
      `${'127'.padEnd(18)} ${'127.0.0.1'.padEnd(18)} ${'UCS'.padEnd(19)} ${'lo0'.padStart(5)}       `,
      `${'127.0.0.1'.padEnd(18)} ${'127.0.0.1'.padEnd(18)} ${'UH'.padEnd(19)} ${'lo0'.padStart(5)}       `,
      `${'192.0.2/24'.padEnd(18)} ${'link#6'.padEnd(18)} ${'UCS'.padEnd(19)} ${(pi?.name ?? 'en0').padStart(5)}      !`,
    ];
    run.out(lines.join('\n') + '\n');
    return;
  }
  if (!flags.includes('a') && !flags.includes('n')) {
    run.out('Active Internet connections\nProto Recv-Q Send-Q  Local Address          Foreign Address        (state)    \n');
    return;
  }
  const socks = listeningSockets(net).filter((s) => proto === undefined || s.proto === proto);
  const numeric = flags.includes('n');
  const local = (s: Socket) => {
    const a = s.localAddress === '0.0.0.0' ? '*' : numeric ? s.localAddress : s.localAddress === '127.0.0.1' ? 'localhost' : s.localAddress;
    return `${a}.${numeric ? s.localPort : serviceName(s.localPort)}`;
  };
  const rows = socks.map((s) => `${(s.proto + '4').padEnd(5)} ${'0'.padStart(6)} ${'0'.padStart(6)}  ${local(s).padEnd(22)} ${'*.*'.padEnd(22)} ${(s.proto === 'tcp' ? 'LISTEN' : '').padEnd(11)}`);
  run.out(['Active Internet connections (including servers)', 'Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)    ', ...rows].join('\n') + '\n');
}

/** Windows netstat (-a -n -o -b -r). */
export function netstatWin(args: readonly WordToken[], run: Run): void {
  let flags = '';
  for (const a of args) {
    const m = /^[-/]([a-zA-Z]+)$/.exec(a.value);
    if (!m) return fail(run, `\nDisplays protocol statistics and current TCP/IP network connections.\n\nNETSTAT [-a] [-b] [-e] [-f] [-i] [-n] [-o] [-p proto] [-r] [-s] [-t] [-x] [-y] [interval]\n`, 1);
    flags += (m[1] ?? '').toLowerCase();
  }
  if (flags.includes('r')) return routePrint([{ kind: 'word', value: 'print', raw: 'print', span: { start: 0, end: 5 }, quoted: false, tilde: false }], run);
  if (flags.includes('b') && !run.world.identity.elevated) return fail(run, 'The requested operation requires elevation.', 1, 'permission-denied');
  const numeric = flags.includes('n');
  const owner = flags.includes('o');
  const net = run.world.net;
  const socks = (flags.includes('a') ? listeningSockets(net) : net.sockets.filter((s) => s.state === 'ESTABLISHED'))
    // 127.0.0.53 is the systemd-resolved stub of Linux: Windows has no such listener.
    .filter((s) => s.localAddress !== '127.0.0.53')
    .sort((a, b) => (a.proto === b.proto ? 0 : a.proto === 'tcp' ? -1 : 1));
  const host = run.world.identity.host;
  const lines = ['', 'Active Connections', '', `  Proto  Local Address          Foreign Address        State${owner ? '           PID' : ''}`];
  for (const s of socks) {
    const local = `${numeric ? s.localAddress : s.localAddress === '0.0.0.0' ? '0.0.0.0' : host}:${numeric ? s.localPort : serviceName(s.localPort)}`;
    const foreign = s.proto === 'udp' ? '*:*' : numeric ? '0.0.0.0:0' : `${host}:0`;
    const state = s.proto === 'udp' ? '' : s.state === 'LISTEN' ? 'LISTENING' : 'ESTABLISHED';
    lines.push(`  ${s.proto.toUpperCase().padEnd(5)}  ${local.padEnd(22)} ${foreign.padEnd(22)} ${owner ? `${state.padEnd(15)} ${s.pid ?? 4}` : state}`);
  }
  run.out(lines.join('\n') + '\n');
}

/** Get-NetTCPConnection [-State Listen] [-LocalPort N]. */
export function getNetTCPConnection(args: readonly WordToken[], run: Run): void {
  const b = bindParams('Get-NetTCPConnection', args, { named: ['State', 'LocalPort', 'LocalAddress', 'RemotePort', 'OwningProcess'], positional: ['LocalAddress', 'LocalPort'], switches: [] }, run);
  if (!b.ok) return;
  const state = b.bound.values['State']?.value.toLowerCase();
  const port = b.bound.values['LocalPort']?.value;
  const socks = run.world.net.sockets
    .filter((s) => s.proto === 'tcp')
    .filter((s) => state === undefined || (state === 'listen' ? s.state === 'LISTEN' : state === 'established' ? s.state === 'ESTABLISHED' : false))
    .filter((s) => port === undefined || String(s.localPort) === port)
    .sort((a, b2) => b2.localPort - a.localPort);
  if (socks.length === 0) {
    fail(run, 'Get-NetTCPConnection: No matching MSFT_NetTCPConnection objects found by CIM query for instances of the ROOT/StandardCimv2/MSFT_NetTCPConnection class on the  CIM server. Verify query parameters and retry.', 1, 'no-such-path');
    return;
  }
  const objs: PsObject[] = socks.map((s) => ({
    typeName: 'Microsoft.Management.Infrastructure.CimInstance#ROOT/StandardCimv2/MSFT_NetTCPConnection',
    props: { LocalAddress: s.localAddress, LocalPort: s.localPort, RemoteAddress: '0.0.0.0', RemotePort: 0, State: s.state === 'LISTEN' ? 'Listen' : 'Established', AppliedSetting: '', OwningProcess: s.pid ?? 4 },
  }));
  run.outObjects(objs, (o) =>
    psTable(o, [
      { key: 'LocalAddress', width: 35 },
      { key: 'LocalPort', width: 9 },
      { key: 'RemoteAddress', width: 35 },
      { key: 'RemotePort', width: 10 },
      { key: 'State', width: 11 },
      { key: 'AppliedSetting', width: 14 },
      { key: 'OwningProcess', width: 13 },
    ]),
  );
}

/** lsof, network selections only (-i…), as on macOS: other users' processes need root. */
export function lsof(args: readonly WordToken[], run: Run): void {
  const words = args.map((a) => a.value);
  const iArgs = words.filter((w) => w.startsWith('-i'));
  if (iArgs.length === 0) {
    run.unsupported('lsof on files is not simulated; the network forms (lsof -nP -iTCP -sTCP:LISTEN, lsof -i :8384) are.');
    return;
  }
  const numericHost = words.some((w) => /^-[a-zA-Z]*n/.test(w) && !w.startsWith('-i') && !w.startsWith('-s'));
  const numericPort = words.some((w) => /^-[a-zA-Z]*P/.test(w) && !w.startsWith('-i') && !w.startsWith('-s'));
  const listenOnly = words.some((w) => /^-sTCP:LISTEN$/i.test(w));
  let proto: 'tcp' | 'udp' | undefined;
  let port: number | undefined;
  for (const i of iArgs) {
    const m = /^-i(?:(4|6))?(TCP|UDP|tcp|udp)?(?::(\d+))?$/.exec(i);
    if (!m) {
      run.unsupported(`lsof ${i} is not simulated; use -iTCP, -iTCP:PORT or -i :PORT.`);
      return;
    }
    if (m[2]) proto = m[2].toLowerCase() as 'tcp' | 'udp';
    if (m[3]) port = Number(m[3]);
  }
  const portArg = words.find((w) => /^:\d+$/.test(w));
  if (portArg) port = Number(portArg.slice(1));
  const root = privileged(run);
  const socks = run.world.net.sockets
    .filter((s) => s.pid !== null && s.process !== null)
    .filter((s) => (proto === undefined || s.proto === proto) && (port === undefined || s.localPort === port) && (!listenOnly || s.state === 'LISTEN'))
    .filter((s) => root || ownedByUser(run, s));
  if (socks.length === 0) {
    run.status = 1;
    if (!root) run.note('Without sudo, lsof lists only your own processes: system services are hidden.');
    return;
  }
  // A process missing from the table is one the learner started; under sudo the identity is root, so take the home folder's owner.
  const learner = run.vfs.home.split(/[\\/]/).filter(Boolean).pop() ?? run.world.identity.user;
  const userOf = (s: Socket) => findProcess(run.world.procs, s.pid ?? -1)?.user ?? learner;
  const rows = socks.map((s) => {
    const addr = s.localAddress === '0.0.0.0' ? '*' : numericHost ? s.localAddress : s.localAddress === '127.0.0.1' ? 'localhost' : s.localAddress;
    const name = `${addr}:${numericPort ? s.localPort : serviceName(s.localPort)}${s.proto === 'tcp' ? ` (${s.state === 'LISTEN' ? 'LISTEN' : 'ESTABLISHED'})` : ''}`;
    const device = `0x1a2b3c4d5e6f${((s.localPort * 0x10 + (s.proto === 'udp' ? 1 : 0)) & 0xffff).toString(16).padStart(4, '0')}`;
    return `${(s.process ?? '').slice(0, 9).padEnd(9)} ${String(s.pid).padStart(5)} ${userOf(s).padEnd(4)} ${'12u'.padStart(5)}  IPv4 ${device.padStart(18)}      0t0  ${s.proto.toUpperCase()} ${name}`;
  });
  run.out([`COMMAND     PID USER   FD   TYPE             DEVICE SIZE/OFF NODE NAME`, ...rows].join('\n') + '\n');
}

// ───────────────────────────── Port tests ─────────────────────────────

/** OpenBSD netcat (Ubuntu) and macOS nc: -z -v -w. */
export function nc(flavor: PosixFlavor, args: readonly WordToken[], run: Run): void {
  const os = flavor.userland === 'gnu' ? 'linux' : 'macos';
  const parsed = parsePosix(args, { flags: 'zvnu46lkN', withValue: 'wpsq' });
  if (!parsed.ok) {
    fail(run, `nc: invalid option -- '${parsed.ok === false ? parsed.bad : ''}'\nusage: nc [-46CDdFhklNnrStUuvZz] [-I length] [-i interval] [-M ttl]\n\t  [-m minttl] [-O length] [-P proxy_username] [-p source_port]\n\t  [-q seconds] [-s sourceaddr] [-T keyword] [-V rtable] [-W recvlimit]\n\t  [-w timeout] [-X proxy_protocol] [-x proxy_address[:port]]\n\t  [destination] [port]`, 1, 'invalid-option');
    return;
  }
  const { flags, operands } = parsed.args;
  if (flags.has('l')) {
    run.unsupported('nc -l (listening for connections) is not simulated; nc -zv HOST PORT is.');
    return;
  }
  if (flags.has('u')) {
    run.unsupported('UDP checks with nc -u are not simulated; TCP ports are.');
    return;
  }
  const host = operands[0]?.value;
  const portText = operands[1]?.value;
  if (!host || !portText) {
    fail(run, 'usage: nc [-46CDdFhklNnrStUuvZz] [-I length] [-i interval] [-M ttl]\n\t  [-m minttl] [-O length] [-P proxy_username] [-p source_port]\n\t  [-q seconds] [-s sourceaddr] [-T keyword] [-V rtable] [-W recvlimit]\n\t  [-w timeout] [-X proxy_protocol] [-x proxy_address[:port]]\n\t  [destination] [port]', 1);
    return;
  }
  const ports: number[] = [];
  const range = /^(\d+)-(\d+)$/.exec(portText);
  if (range) for (let p = Number(range[1]); p <= Number(range[2]) && ports.length < 64; p += 1) ports.push(p);
  else if (/^\d+$/.test(portText)) ports.push(Number(portText));
  else return fail(run, `nc: port number invalid: ${portText}`, 1);
  const res = resolveName(run, host);
  if (!res.address) {
    fail(run, os === 'linux' ? `nc: getaddrinfo for host "${host}" port ${portText}: Name or service not known` : `nc: getaddrinfo: nodename nor servname provided, or not known`, 1);
    return;
  }
  const addr = res.address;
  const t = target(run, addr);
  let anyFail = false;
  for (const port of ports) {
    const open = portOpenOn(run.world.net, addr, port);
    const svc = SERVICES[port] ?? '*';
    const unreachable = !t.own && (!t.host || !t.host.reachable);
    if (open && !unreachable) {
      if (flags.has('v')) run.err(os === 'linux' ? `Connection to ${host} (${addr}) ${port} port [tcp/${svc}] succeeded!\n` : `Connection to ${host} port ${port} [tcp/${svc}] succeeded!\n`);
      continue;
    }
    anyFail = true;
    if (flags.has('v') || ports.length === 1) {
      const why = unreachable ? 'Operation timed out' : 'Connection refused';
      run.err(os === 'linux' ? `nc: connect to ${host} (${addr}) port ${port} (tcp) failed: ${unreachable ? 'Connection timed out' : why}\n` : `nc: connectx to ${host} port ${port} (tcp) failed: ${why}\n`);
    }
  }
  if (anyFail) {
    run.status = 1;
    return;
  }
  if (!flags.has('z')) {
    run.keepRunning({ name: 'nc', command: `nc ${args.map((a) => a.value).join(' ')}` });
    run.note('Without -z, nc stays connected and sends what you type. Press Ctrl+C to close it; nc -z only tests the port.');
  }
}

/** Test-NetConnection (alias tnc): ping test, or -Port / -CommonTCPPort TCP test. */
export function testNetConnection(args: readonly WordToken[], run: Run): void {
  const b = bindParams('Test-NetConnection', args, { named: ['ComputerName', 'Port', 'CommonTCPPort', 'InformationLevel', 'Hops'], positional: ['ComputerName', 'Port'], switches: ['TraceRoute', 'DiagnoseRouting'] }, run);
  if (!b.ok) return;
  const { values, switches } = b.bound;
  if (switches.has('TraceRoute')) {
    run.unsupported('Test-NetConnection -TraceRoute is not simulated; tracert -d works from PowerShell.');
    return;
  }
  const name = values['ComputerName']?.value ?? 'internetbeacon.msedge.net';
  const common = values['CommonTCPPort']?.value.toUpperCase();
  const port = values['Port'] ? Number(values['Port'].value) : common ? ({ HTTP: 80, RDP: 3389, SMB: 445, WINRM: 5985 } as Record<string, number>)[common] : undefined;
  const quiet = values['InformationLevel']?.value.toLowerCase() === 'quiet';
  const res = resolveName(run, name);
  const pi = primaryInterface(run.world.net);
  const src = pi?.ipv4[0]?.address ?? '';
  if (!res.address) {
    run.out(`WARNING: Name resolution of ${name} failed\n`);
    if (quiet) return run.outObjects([{ typeName: 'System.Boolean', props: {}, text: 'False' }]);
    run.out(listView([{ typeName: 'TestNetConnectionResult', props: { ComputerName: name, RemoteAddress: '', InterfaceAlias: '', SourceAddress: '', PingSucceeded: false } }]));
    return;
  }
  const addr = res.address;
  const t = rtt(run, addr, 0);
  const pingOk = t !== null;
  if (port === undefined) {
    if (!pingOk) run.out(`WARNING: Ping to ${addr} failed with status: TimedOut\n`);
    if (quiet) return run.outObjects([{ typeName: 'System.Boolean', props: {}, text: pingOk ? 'True' : 'False' }]);
    run.outObjects([{ typeName: 'TestNetConnectionResult', props: { ComputerName: name, RemoteAddress: addr, InterfaceAlias: pi?.alias ?? 'Ethernet', SourceAddress: src, PingSucceeded: pingOk, 'PingReplyDetails (RTT)': `${pingOk ? Math.round(t) : 0} ms` } }], listView);
    return;
  }
  const host = target(run, addr);
  const tcpOk = portOpenOn(run.world.net, addr, port) && (host.own || (!!host.host && host.host.reachable));
  if (quiet) return run.outObjects([{ typeName: 'System.Boolean', props: {}, text: tcpOk ? 'True' : 'False' }]);
  if (tcpOk) {
    run.outObjects([{ typeName: 'TestNetConnectionResult', props: { ComputerName: name, RemoteAddress: addr, RemotePort: port, InterfaceAlias: pi?.alias ?? 'Ethernet', SourceAddress: src, TcpTestSucceeded: true } }], listView);
    return;
  }
  run.out(`WARNING: TCP connect to (${addr} : ${port}) failed\n`);
  if (!pingOk) run.out(`WARNING: Ping to ${addr} failed with status: TimedOut\n`);
  run.outObjects([{ typeName: 'TestNetConnectionResult', props: { ComputerName: name, RemoteAddress: addr, RemotePort: port, InterfaceAlias: pi?.alias ?? 'Ethernet', SourceAddress: src, PingSucceeded: pingOk, 'PingReplyDetails (RTT)': `${pingOk ? Math.round(t) : 0} ms`, TcpTestSucceeded: false } }], listView);
}
