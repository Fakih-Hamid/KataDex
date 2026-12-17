/**
 * Name resolution tools. `dig`, `host` and `nslookup` ask a DNS server directly (the hosts file is not
 * read); `getent hosts`, `dscacheutil -q host`, `ping` and `Resolve-DnsName` (without -DnsOnly or
 * -NoHostsFile) go through the system resolver, where the hosts file wins.
 */
import type { Run } from '../../exec.ts';
import type { PsObject } from '../../pwsh-objects.ts';
import type { WordToken } from '../../types.ts';
import { dnsQuery, hostsFileEntries, isIpv4, resolveHost, reverseLookup } from '../../world/net.ts';
import type { DnsRecord, DnsType } from '../../world/types.ts';
import { bindParams } from '../args.ts';
import { fail, osOf, unixDate } from './shared.ts';

const TYPES: readonly DnsType[] = ['A', 'AAAA', 'MX', 'CNAME', 'TXT', 'PTR', 'NS'];

function fqdn(name: string): string {
  return name.endsWith('.') ? name : `${name}.`;
}

function rdata(r: DnsRecord): string {
  if (r.type === 'MX') return `${r.priority ?? 10} ${fqdn(r.value)}`;
  if (r.type === 'CNAME' || r.type === 'NS' || r.type === 'PTR') return fqdn(r.value);
  if (r.type === 'TXT') return `"${r.value}"`;
  return r.value;
}

function ptrName(address: string): string {
  return `${address.split('.').reverse().join('.')}.in-addr.arpa`;
}

/** Answer of a DNS server: `null` when the server cannot be reached. */
function ask(run: Run, server: string | undefined, name: string, type: DnsType): { records: DnsRecord[]; nx: boolean } | null {
  const net = run.world.net;
  if (server !== undefined && server !== net.dnsServer && !server.startsWith('127.')) {
    const res = resolveHost(net, run.vfs, server);
    const ok = res.address !== null && (res.address === net.dnsServer || net.dns.some((r) => r.type === 'A' && r.value === res.address && /^ns\d*\./.test(r.name)));
    if (!ok) return null;
  }
  if (type === 'PTR') {
    const addr = name.replace(/\.in-addr\.arpa\.?$/i, '').split('.').reverse().join('.');
    const recs = reverseLookup(net, addr);
    return { records: recs, nx: recs.length === 0 };
  }
  const records = dnsQuery(net, name, type);
  const exists = net.dns.some((r) => r.name.toLowerCase() === name.toLowerCase().replace(/\.$/, ''));
  return { records, nx: !exists };
}

// ───────────────────────────── dig ─────────────────────────────

export function dig(args: readonly WordToken[], run: Run): void {
  let server: string | undefined;
  let name: string | undefined;
  let type: DnsType = 'A';
  let short = false;
  let reverse = false;
  for (let i = 0; i < args.length; i += 1) {
    const v = args[i]?.value ?? '';
    if (v.startsWith('@')) server = v.slice(1);
    else if (v === '+short') short = true;
    else if (v.startsWith('+')) continue;
    else if (v === '-x') {
      reverse = true;
      name = args[i + 1]?.value;
      i += 1;
    } else if (v === '-t') {
      type = (args[i + 1]?.value.toUpperCase() ?? 'A') as DnsType;
      i += 1;
    } else if (v.startsWith('-')) {
      run.unsupported(`dig ${v} is not simulated; dig [@server] name [type] [+short] and dig -x address are.`);
      return;
    } else if (TYPES.includes(v.toUpperCase() as DnsType) && name !== undefined) type = v.toUpperCase() as DnsType;
    else if (v.toUpperCase() === 'ANY' || v.toUpperCase() === 'SOA' || v.toUpperCase() === 'SRV' || v.toUpperCase() === 'CAA') {
      run.unsupported(`${v.toUpperCase()} queries are not simulated; A, AAAA, MX, CNAME, TXT, NS and PTR are.`);
      return;
    } else name = v;
  }
  if (name === undefined) {
    run.unsupported('dig without a name asks for the root servers (NS .); give a name: dig lab.example.');
    return;
  }
  const qname = reverse ? ptrName(name) : name;
  const qtype: DnsType = reverse ? 'PTR' : type;
  const os = osOf(run);
  const usedServer = server ?? (os === 'linux' ? '127.0.0.53' : run.world.net.dnsServer);
  const answer = ask(run, server, qname, qtype);
  const version = os === 'linux' ? '9.18.28-0ubuntu0.24.04.1-Ubuntu' : '9.10.6';
  const cmdline = args.map((a) => a.value).join(' ');
  if (!answer) {
    run.out(`;; communications error to ${usedServer}#53: timed out\n;; communications error to ${usedServer}#53: timed out\n;; communications error to ${usedServer}#53: timed out\n\n; <<>> DiG ${version} <<>> ${cmdline}\n;; global options: +cmd\n;; no servers could be reached\n`);
    run.status = 9;
    return;
  }
  if (short) {
    if (answer.records.length > 0) run.out(answer.records.map((r) => (r.type === 'A' || r.type === 'AAAA' ? r.value : rdata(r))).join('\n') + '\n');
    return;
  }
  const status = answer.nx ? 'NXDOMAIN' : 'NOERROR';
  const lines = [
    '',
    `; <<>> DiG ${version} <<>> ${cmdline}`,
    ';; global options: +cmd',
    ';; Got answer:',
    `;; ->>HEADER<<- opcode: QUERY, status: ${status}, id: 4242`,
    `;; flags: qr rd ra; QUERY: 1, ANSWER: ${answer.records.length}, AUTHORITY: ${answer.records.length === 0 ? 1 : 0}, ADDITIONAL: 1`,
    '',
    ';; OPT PSEUDOSECTION:',
    `; EDNS: version: 0, flags:; udp: ${os === 'linux' ? 65494 : 4096}`,
    ';; QUESTION SECTION:',
    `;${fqdn(qname)}\t\t\tIN\t${qtype}`,
    '',
  ];
  if (answer.records.length > 0) {
    lines.push(';; ANSWER SECTION:');
    for (const r of answer.records) lines.push(`${fqdn(r.type === 'PTR' ? ptrName(r.name) : r.name)}\t\t${r.ttl}\tIN\t${r.type}\t${rdata(r)}`);
    lines.push('');
  } else {
    lines.push(';; AUTHORITY SECTION:', `lab.example.\t\t3600\tIN\tSOA\tns1.lab.example. hostmaster.lab.example. 2025061501 7200 3600 1209600 3600`, '');
  }
  lines.push(';; Query time: 12 msec', `;; SERVER: ${usedServer}#53(${usedServer})${os === 'linux' ? ' (UDP)' : ''}`, `;; WHEN: ${unixDate(run)}`, `;; MSG SIZE  rcvd: ${56 + answer.records.length * 16}`, '');
  run.out(lines.join('\n') + '\n');
}

// ───────────────────────────── host ─────────────────────────────

export function host(args: readonly WordToken[], run: Run): void {
  let type: DnsType | undefined;
  const ops: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const v = args[i]?.value ?? '';
    if (v === '-t') {
      type = (args[i + 1]?.value.toUpperCase() ?? 'A') as DnsType;
      i += 1;
    } else if (v.startsWith('-')) {
      run.unsupported(`host ${v} is not simulated; host NAME, host -t TYPE NAME and host ADDRESS are.`);
      return;
    } else ops.push(v);
  }
  const name = ops[0];
  if (!name) {
    fail(run, 'Usage: host [-aCdilrTvVw] [-c class] [-N ndots] [-t type] [-W time]\n            [-R number] [-m flag] [-p port] hostname [server]', 1);
    return;
  }
  const server = ops[1];
  if (isIpv4(name)) {
    const a = ask(run, server, ptrName(name), 'PTR');
    if (!a || a.records.length === 0) return fail(run, `Host ${ptrName(name)} not found: 3(NXDOMAIN)`, 1);
    run.out(a.records.map((r) => `${ptrName(name)} domain name pointer ${fqdn(r.value)}`).join('\n') + '\n');
    return;
  }
  const types: DnsType[] = type ? [type] : ['A', 'AAAA', 'MX'];
  const out: string[] = [];
  if (server) out.push(`Using domain server:\nName: ${server}\nAddress: ${server}#53\nAliases: \n`);
  let nx = false;
  for (const t of types) {
    const a = ask(run, server, name, t);
    if (!a) return fail(run, `;; connection timed out; no servers could be reached`, 1);
    if (a.nx) nx = true;
    for (const r of a.records) {
      if (r.type === 'CNAME' && t !== 'CNAME') {
        if (!out.includes(`${name} is an alias for ${fqdn(r.value)}`)) out.push(`${name} is an alias for ${fqdn(r.value)}`);
        continue;
      }
      if (r.type === 'A') out.push(`${r.name} has address ${r.value}`);
      else if (r.type === 'AAAA') out.push(`${r.name} has IPv6 address ${r.value}`);
      else if (r.type === 'MX') out.push(`${r.name} mail is handled by ${r.priority ?? 10} ${fqdn(r.value)}`);
      else if (r.type === 'TXT') out.push(`${r.name} descriptive text "${r.value}"`);
      else if (r.type === 'NS') out.push(`${r.name} name server ${fqdn(r.value)}`);
      else if (r.type === 'CNAME') out.push(`${r.name} is an alias for ${fqdn(r.value)}`);
    }
  }
  if (nx) return fail(run, `Host ${name} not found: 3(NXDOMAIN)`, 1);
  if (out.length === 0 && type) out.push(`${name} has no ${type} record`);
  run.out(out.join('\n') + '\n');
}

// ───────────────────────────── nslookup ─────────────────────────────

export function nslookup(args: readonly WordToken[], run: Run): void {
  let type: DnsType | undefined;
  const ops: string[] = [];
  for (const a of args) {
    const m = /^-(?:type|q|querytype)=(\w+)$/i.exec(a.value);
    if (m) type = (m[1] ?? 'A').toUpperCase() as DnsType;
    else if (a.value.startsWith('-')) {
      run.unsupported(`nslookup ${a.value} is not simulated; nslookup NAME [SERVER] and -type=TYPE are.`);
      return;
    } else ops.push(a.value);
  }
  const name = ops[0];
  if (!name) {
    run.unsupported('nslookup without a name opens its interactive mode (a > prompt, leave it with exit), which is not simulated: give the name as an argument, e.g. nslookup lab.example.');
    return;
  }
  const os = osOf(run);
  const net = run.world.net;
  const server = ops[1];
  const serverAddr = server ? (isIpv4(server) ? server : resolveHost(net, run.vfs, server).address ?? server) : os === 'linux' ? '127.0.0.53' : net.dnsServer;
  const lines: string[] = [];
  if (os === 'windows') {
    const ptr = reverseLookup(net, serverAddr)[0]?.value ?? net.dns.find((r) => r.type === 'A' && r.value === serverAddr)?.name;
    lines.push(`Server:  ${ptr ?? 'UnKnown'}`, `Address:  ${serverAddr}`, '');
  } else lines.push(`Server:\t\t${serverAddr}`, `Address:\t${serverAddr}#53`, '');
  const serverName = os === 'windows' ? (reverseLookup(net, serverAddr)[0]?.value ?? 'UnKnown') : serverAddr;
  const types: DnsType[] = isIpv4(name) ? ['PTR'] : type ? [type] : ['A', 'AAAA'];
  const records: DnsRecord[] = [];
  let nx = false;
  for (const t of types) {
    const a = ask(run, server, t === 'PTR' ? ptrName(name) : name, t);
    if (!a) {
      run.out(lines.join('\n') + '\n');
      fail(run, os === 'windows' ? `DNS request timed out.\n    timeout was 2 seconds.\n*** Request to ${serverName} timed-out` : ';; connection timed out; no servers could be reached', 1);
      return;
    }
    if (a.nx) nx = true;
    for (const r of a.records) if (!records.includes(r)) records.push(r);
  }
  if (nx) {
    run.out(lines.join('\n') + '\n');
    fail(run, os === 'windows' ? `*** ${serverName} can't find ${name}: Non-existent domain` : `** server can't find ${name}: NXDOMAIN`, 1);
    return;
  }
  lines.push('Non-authoritative answer:');
  if (os === 'windows') {
    const cname = records.find((r) => r.type === 'CNAME');
    const addrs = records.filter((r) => r.type === 'A' || r.type === 'AAAA').map((r) => r.value);
    if (types[0] === 'PTR') lines.push(`Name:    ${records[0]?.value ?? ''}`, `Address:  ${name}`);
    else if (type === 'MX') for (const r of records) lines.push(`${r.name}\tMX preference = ${r.priority ?? 10}, mail exchanger = ${r.value}`);
    else if (type === 'TXT') for (const r of records) lines.push(`${r.name}\ttext =\n\n\t"${r.value}"`);
    else if (type === 'NS') for (const r of records) lines.push(`${r.name}\tnameserver = ${r.value}`);
    else {
      lines.push(`Name:    ${cname ? cname.value : name}`);
      if (addrs.length === 1) lines.push(`Address:  ${addrs[0]}`);
      else if (addrs.length > 1) lines.push(`Addresses:  ${[...addrs].reverse().join('\n          ')}`);
      if (cname) lines.push(`Aliases:  ${name}`);
    }
    lines.push('');
  } else {
    for (const r of records) {
      if (r.type === 'CNAME') lines.push(`${r.name}\tcanonical name = ${r.value}.`);
      else if (r.type === 'A' || r.type === 'AAAA') lines.push(`Name:\t${r.name}`, `Address: ${r.value}`);
      else if (r.type === 'MX') lines.push(`${r.name}\tmail exchanger = ${r.priority ?? 10} ${r.value}.`);
      else if (r.type === 'TXT') lines.push(`${r.name}\ttext = "${r.value}"`);
      else if (r.type === 'NS') lines.push(`${r.name}\tnameserver = ${r.value}.`);
      else if (r.type === 'PTR') lines.push(`${ptrName(name)}\tname = ${r.value}.`);
    }
    lines.push('');
  }
  run.out(lines.join('\n') + '\n');
}

// ───────────────────────────── System resolver views ─────────────────────────────

/** `getent hosts NAME` (Linux NSS: files first, then DNS; IPv6 first when the name has one). */
export function getent(args: readonly WordToken[], run: Run): void {
  const db = args[0]?.value;
  if (db === undefined) return fail(run, 'Usage: getent [OPTION...] database [key ...]', 1);
  if (db !== 'hosts' && db !== 'ahosts' && db !== 'ahostsv4') {
    run.unsupported(`getent ${db} is not simulated; getent hosts NAME is.`);
    return;
  }
  const keys = args.slice(1).map((a) => a.value);
  if (keys.length === 0) {
    const n = hostsFileEntries(run.vfs);
    run.out(n.map((e) => `${e.address.padEnd(15)} ${e.names.join(' ')}`).join('\n') + (n.length > 0 ? '\n' : ''));
    return;
  }
  let status = 0;
  for (const key of keys) {
    const fromFile = hostsFileEntries(run.vfs).find((e) => e.names.some((n) => n.toLowerCase() === key.toLowerCase()) || e.address === key);
    if (fromFile) {
      run.out(`${fromFile.address.padEnd(15)} ${fromFile.names.join(' ')}\n`);
      continue;
    }
    const v6 = db === 'hosts' ? dnsQuery(run.world.net, key, 'AAAA').find((r) => r.type === 'AAAA') : undefined;
    const v4 = dnsQuery(run.world.net, key, 'A').find((r) => r.type === 'A');
    const rec = v6 ?? v4;
    if (!rec) {
      status = 2;
      continue;
    }
    run.out(`${rec.value.padEnd(15)} ${key}\n`);
  }
  run.status = status;
}

/** macOS `dscacheutil -q host -a name NAME` and `-flushcache`. */
export function dscacheutil(args: readonly WordToken[], run: Run): void {
  const words = args.map((a) => a.value);
  if (words[0] === '-flushcache') return;
  if (words[0] === '-q' && words[1] === 'host' && words[2] === '-a' && words[3] === 'name' && words[4]) {
    const name = words[4];
    const res = resolveHost(run.world.net, run.vfs, name);
    if (!res.address) return;
    const v6 = res.source === 'dns' ? dnsQuery(run.world.net, name, 'AAAA').find((r) => r.type === 'AAAA') : undefined;
    run.out(`name: ${name}\n${v6 ? `ipv6_address: ${v6.value}\n\nname: ${name}\n` : ''}ip_address: ${res.address}\n\n`);
    return;
  }
  run.unsupported('Only dscacheutil -q host -a name NAME and dscacheutil -flushcache are simulated.');
}

/** Resolve-DnsName: DNS client cmdlet; reads the hosts file unless -DnsOnly or -NoHostsFile. */
export function resolveDnsName(args: readonly WordToken[], run: Run): void {
  const b = bindParams('Resolve-DnsName', args, { named: ['Name', 'Type', 'Server'], positional: ['Name', 'Type'], switches: ['DnsOnly', 'NoHostsFile', 'CacheOnly', 'QuickTimeout', 'NoRecursion'] }, run);
  if (!b.ok) return;
  const { values, switches } = b.bound;
  const name = values['Name']?.value;
  if (!name) {
    run.unsupported('Resolve-DnsName prompts for the Name when it is missing; give it: Resolve-DnsName lab.example.');
    return;
  }
  const typeText = values['Type']?.value.toUpperCase() ?? 'A_AAAA';
  if (typeText !== 'A_AAAA' && !TYPES.includes(typeText as DnsType)) {
    run.unsupported(`Resolve-DnsName -Type ${typeText} is not simulated; A, AAAA, MX, CNAME, TXT, NS and PTR are.`);
    return;
  }
  const server = values['Server']?.value;
  const objs: PsObject[] = [];
  if (!switches.has('DnsOnly') && !switches.has('NoHostsFile') && server === undefined && (typeText === 'A' || typeText === 'A_AAAA')) {
    const entry = hostsFileEntries(run.vfs).find((e) => e.names.some((n) => n.toLowerCase() === name.toLowerCase()));
    if (entry) {
      objs.push({ typeName: 'Microsoft.DnsClient.Commands.DnsRecord_A', props: { Name: name, Type: 'A', TTL: 86400, Section: 'Answer', IPAddress: entry.address } });
      run.outObjects(objs, dnsTable);
      return;
    }
  }
  const types: DnsType[] = typeText === 'A_AAAA' ? ['AAAA', 'A'] : [typeText as DnsType];
  let nx = false;
  for (const t of types) {
    const a = ask(run, server, isIpv4(name) ? ptrName(name) : name, isIpv4(name) ? 'PTR' : t);
    if (!a) {
      fail(run, `Resolve-DnsName: ${name} : This operation returned because the timeout period expired`, 1, 'no-such-path');
      return;
    }
    if (a.nx) nx = true;
    for (const r of a.records) {
      if (objs.some((o) => o.props['Name'] === r.name && o.props['Type'] === r.type && (o.props['IPAddress'] ?? o.props['NameHost'] ?? o.props['NameExchange']) === r.value)) continue;
      if (r.type === 'A' || r.type === 'AAAA') objs.push({ typeName: `DnsRecord_${r.type}`, props: { Name: r.name, Type: r.type, TTL: r.ttl, Section: 'Answer', IPAddress: r.value } });
      else if (r.type === 'CNAME') objs.push({ typeName: 'DnsRecord_PTR', props: { Name: r.name, Type: 'CNAME', TTL: r.ttl, Section: 'Answer', NameHost: r.value } });
      else if (r.type === 'MX') objs.push({ typeName: 'DnsRecord_MX', props: { Name: r.name, Type: 'MX', TTL: r.ttl, Section: 'Answer', NameExchange: r.value, Preference: r.priority ?? 10 } });
      else if (r.type === 'NS') objs.push({ typeName: 'DnsRecord_NS', props: { Name: r.name, Type: 'NS', TTL: r.ttl, Section: 'Answer', NameHost: r.value } });
      else if (r.type === 'PTR') objs.push({ typeName: 'DnsRecord_PTR', props: { Name: ptrName(r.name), Type: 'PTR', TTL: r.ttl, Section: 'Answer', NameHost: r.value } });
      else objs.push({ typeName: 'DnsRecord_TXT', props: { Name: r.name, Type: 'TXT', TTL: r.ttl, Section: 'Answer', Strings: `{${r.value}}` } });
    }
  }
  if (nx || objs.length === 0) {
    fail(run, `Resolve-DnsName: ${name} : DNS name does not exist`, 1, 'no-such-path');
    return;
  }
  run.outObjects(objs, dnsTable);
}

function dnsTable(objs: readonly PsObject[]): string {
  const head = `\n${'Name'.padEnd(46)} ${'Type'.padEnd(5)} ${'TTL'.padEnd(5)} ${'Section'.padEnd(7)}  `;
  const extraKey = (o: PsObject) => (o.props['IPAddress'] !== undefined ? 'IPAddress' : o.props['NameExchange'] !== undefined ? 'NameExchange' : o.props['Strings'] !== undefined ? 'Strings' : 'NameHost');
  const first = objs[0];
  if (!first) return '';
  const key = extraKey(first);
  const extra = key === 'NameExchange' ? `NameExchange${' '.repeat(28)}Preference` : key;
  const rule = `${'----'.padEnd(46)} ${'----'.padEnd(5)} ${'---'.padEnd(5)} ${'-------'.padEnd(7)}  ${key === 'NameExchange' ? `------------${' '.repeat(28)}----------` : '-'.repeat(key.length)}`;
  const rows = objs.map((o) => {
    const k = extraKey(o);
    const v = k === 'NameExchange' ? `${String(o.props['NameExchange']).padEnd(40)}${o.props['Preference']}` : String(o.props[k] ?? '');
    return `${String(o.props['Name']).padEnd(46)} ${String(o.props['Type']).padEnd(5)} ${String(o.props['TTL']).padEnd(5)} ${String(o.props['Section']).padEnd(7)}  ${v}`;
  });
  return `${head}${extra}\n${rule}\n${rows.join('\n')}\n\n`;
}
