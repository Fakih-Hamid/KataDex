/**
 * Network slice helpers: name resolution (hosts file first, then the lab.example zone), reachability
 * with deterministic latencies, HTTP request chains with redirects, TLS certificates, listening sockets.
 * Nothing leaves the browser: every answer comes from the fixture.
 */
import type { Vfs } from '../types.ts';
import { lookup, splitLines } from '../vfs.ts';
import type { DnsRecord, DnsType, HttpEndpoint, NetHost, NetSlice, Socket, TlsCertificate } from './types.ts';

/** Location of the hosts file in each notation. */
export function hostsFilePath(style: Vfs['style']): string {
  return style === 'windows' ? 'C:\\Windows\\System32\\drivers\\etc\\hosts' : '/etc/hosts';
}

/** Entries of the hosts file in the VFS (comments and blank lines skipped). */
export function hostsFileEntries(vfs: Vfs): { address: string; names: string[] }[] {
  const found = lookup(vfs, hostsFilePath(vfs.style));
  if (!found || found.node.kind !== 'file') return [];
  const out: { address: string; names: string[] }[] = [];
  for (const raw of splitLines(found.node.content)) {
    const line = raw.replace(/#.*/, '').trim();
    if (line === '') continue;
    const [address, ...names] = line.split(/\s+/);
    if (address && names.length > 0) out.push({ address, names });
  }
  return out;
}

function normName(name: string): string {
  return name.toLowerCase().replace(/\.$/, '');
}

/** DNS records of a type for a name, following one CNAME for A/AAAA (dig-style answer section). */
export function dnsQuery(net: NetSlice, name: string, type: DnsType): DnsRecord[] {
  const n = normName(name);
  const direct = net.dns.filter((r) => normName(r.name) === n && r.type === type);
  if (direct.length > 0 || (type !== 'A' && type !== 'AAAA')) return direct;
  const cname = net.dns.find((r) => normName(r.name) === n && r.type === 'CNAME');
  if (!cname) return [];
  return [cname, ...net.dns.filter((r) => normName(r.name) === normName(cname.value) && r.type === type)];
}

/** Reverse lookup: PTR records for an address. */
export function reverseLookup(net: NetSlice, address: string): DnsRecord[] {
  return net.dns.filter((r) => r.type === 'PTR' && r.name === address);
}

export interface Resolution {
  readonly name: string;
  readonly address: string | null;
  /** `hosts` when the hosts file answered (it wins over DNS), `dns` otherwise. */
  readonly source: 'hosts' | 'dns' | 'literal' | 'none';
}

/** What a program would connect to: hosts file, then DNS (A record), IPv4 literals unchanged. */
export function resolveHost(net: NetSlice, vfs: Vfs, name: string): Resolution {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name)) return { name, address: name, source: 'literal' };
  const n = normName(name);
  const fromHosts = hostsFileEntries(vfs).find((e) => e.names.some((x) => normName(x) === n));
  if (fromHosts) return { name, address: fromHosts.address, source: 'hosts' };
  if (n === 'localhost') return { name, address: '127.0.0.1', source: 'hosts' };
  const a = dnsQuery(net, name, 'A').filter((r) => r.type === 'A');
  const first = a[0];
  return first ? { name, address: first.value, source: 'dns' } : { name, address: null, source: 'none' };
}

export function hostByAddress(net: NetSlice, address: string): NetHost | undefined {
  return net.hosts.find((h) => h.address === address);
}

/** The `i`-th round-trip time for a host (cycled), or null when unreachable. */
export function pingLatency(host: NetHost | undefined, i: number): number | null {
  if (!host || !host.reachable || host.latencies.length === 0) return null;
  return host.latencies[i % host.latencies.length] ?? null;
}

export function isPortOpen(net: NetSlice, address: string, port: number): boolean {
  if (address === '127.0.0.1' || address === '::1') return net.sockets.some((s) => s.state === 'LISTEN' && s.localPort === port);
  return hostByAddress(net, address)?.openPorts.includes(port) ?? false;
}

export function listeningSockets(net: NetSlice): Socket[] {
  return [...net.sockets].filter((s) => s.state === 'LISTEN' || s.state === 'UNCONN').sort((a, b) => a.localPort - b.localPort);
}

export interface HttpHop {
  readonly url: string;
  readonly response: HttpEndpoint;
}

export type HttpResult =
  | { readonly ok: true; readonly hops: readonly HttpHop[] }
  | { readonly ok: false; readonly error: 'resolve' | 'connect' | 'too-many-redirects'; readonly host: string };

function hostOf(url: string): string {
  return /^[a-z]+:\/\/([^/:]+)/i.exec(url)?.[1] ?? '';
}

/**
 * Fetch a URL from the fixture. Without `followRedirects` only the first response is returned
 * (curl default); with it, Location headers are followed up to 10 hops (curl -L, wget, Invoke-WebRequest).
 */
export function httpRequest(net: NetSlice, vfs: Vfs, url: string, opts: { method?: 'GET' | 'HEAD'; followRedirects?: boolean } = {}): HttpResult {
  const hops: HttpHop[] = [];
  let current = url;
  for (let i = 0; i < 10; i += 1) {
    const host = hostOf(current);
    const resolved = resolveHost(net, vfs, host);
    if (!resolved.address) return { ok: false, error: 'resolve', host };
    const reachable = hostByAddress(net, resolved.address);
    if (reachable && !reachable.reachable) return { ok: false, error: 'connect', host };
    const endpoint =
      net.http.find((e) => e.url === current && (e.method ?? 'GET') === (opts.method ?? 'GET')) ??
      net.http.find((e) => e.url === current) ??
      httpsUpgrade(net, current) ?? {
        url: current,
        status: 404,
        reason: 'Not Found',
        headers: { 'content-type': 'text/html', server: 'nginx' },
        body: '<html><body><h1>404 Not Found</h1></body></html>\n',
      };
    hops.push({ url: current, response: endpoint });
    const location = endpoint.headers['location'];
    if (!opts.followRedirects || endpoint.status < 300 || endpoint.status >= 400 || !location) return { ok: true, hops };
    current = location.startsWith('http') ? location : `${/^[a-z]+:\/\/[^/]+/i.exec(current)?.[0] ?? ''}${location}`;
  }
  return { ok: false, error: 'too-many-redirects', host: hostOf(url) };
}

/**
 * A site that answers `http://host/` with a 301 to `https://host/` redirects every plain-HTTP path the
 * same way (nginx `return 301 https://$host$request_uri;`), so `http://lab.example/app.tar.gz` gets a 301
 * to `https://lab.example/app.tar.gz` without listing every path in the fixture.
 */
function httpsUpgrade(net: NetSlice, url: string): HttpEndpoint | undefined {
  const m = /^http:\/\/([^/]+)(\/.*)?$/i.exec(url);
  if (!m) return undefined;
  const root = net.http.find((e) => e.url === `http://${m[1]}/` && e.status === 301 && (e.headers['location'] ?? '').startsWith('https://'));
  if (!root) return undefined;
  const target = `https://${m[1]}${m[2] ?? '/'}`;
  return { ...root, url, headers: { ...root.headers, location: target } };
}

/** File name a download would get from the URL path (wget / curl -O). */
export function urlFileName(url: string): string {
  const path = url.replace(/^[a-z]+:\/\/[^/]+/i, '').split('?')[0] ?? '';
  const last = path.split('/').pop() ?? '';
  return last === '' ? 'index.html' : last;
}

export function certificateFor(net: NetSlice, host: string): TlsCertificate | undefined {
  const n = normName(host);
  return net.certs.find((c) => normName(c.host) === n || c.sans.some((s) => normName(s) === n));
}

/** Days until expiry from the simulation's date. */
export function daysUntil(dateTime: string, today: string): number {
  const toDays = (s: string) => {
    const [y = 0, m = 1, d = 1] = s.slice(0, 10).split('-').map(Number);
    return Date.UTC(y, m - 1, d) / 86400000;
  };
  return Math.round(toDays(dateTime) - toDays(today));
}

// ───────────────────────────── Additions for the network family ─────────────────────────────

export function isIpv4(text: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(text);
}

/** The host answers TCP but its firewall drops ICMP echo (ping and traceroute probes get no reply). */
export function dropsIcmp(host: NetHost | undefined): boolean {
  return !!host && host.reachable && host.latencies.length === 0;
}

/** Default gateway (next hop of the `default` route), or null. */
export function defaultGateway(net: NetSlice): string | null {
  return net.routes.find((r) => r.destination === 'default')?.gateway ?? null;
}

/** The interface that carries the machine's main (first non-loopback) IPv4 address. */
export function primaryInterface(net: NetSlice): NetSlice['interfaces'][number] | undefined {
  return net.interfaces.find((i) => !i.loopback && i.ipv4.length > 0);
}

/** Dotted netmask for a prefix length (`24` → `255.255.255.0`). */
export function netmask(prefix: number): string {
  const bits = prefix <= 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return [24, 16, 8, 0].map((s) => (bits >>> s) & 255).join('.');
}

/** Broadcast address of an IPv4 network. */
export function broadcast(address: string, prefix: number): string {
  const parts = address.split('.').map(Number);
  const value = parts.reduce((a, b) => ((a << 8) | (b & 255)) >>> 0, 0);
  const mask = prefix <= 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const b = (value | (~mask >>> 0)) >>> 0;
  return [24, 16, 8, 0].map((s) => (b >>> s) & 255).join('.');
}

/** Port answered on an address (the host's open ports, or the local listening sockets for loopback/own addresses). */
export function portOpenOn(net: NetSlice, address: string, port: number): boolean {
  const own = net.interfaces.some((i) => i.ipv4.some((a) => a.address === address));
  if (own) return net.sockets.some((s) => s.state === 'LISTEN' && s.proto === 'tcp' && s.localPort === port && (s.localAddress === '0.0.0.0' || s.localAddress === address || s.localAddress === '::'));
  return isPortOpen(net, address, port);
}

export type TlsProblem = 'expired' | 'not-yet-valid' | 'name-mismatch' | null;

/**
 * What a TLS client would object to when connecting to `name` (a host name or an address) that resolved
 * to `address`. The certificate is the one the server presents for that address (looked up by name first).
 */
export function tlsCheck(net: NetSlice, name: string, address: string | null, today: string): { cert: TlsCertificate | undefined; problem: TlsProblem } {
  const byName = certificateFor(net, name);
  const host = address ? hostByAddress(net, address) : undefined;
  const cert = byName ?? (host ? certificateFor(net, host.name) : undefined);
  if (!cert) return { cert, problem: null };
  if (daysUntil(cert.notAfter, today) < 0) return { cert, problem: 'expired' };
  if (daysUntil(cert.notBefore, today) > 0) return { cert, problem: 'not-yet-valid' };
  if (!byName) return { cert, problem: 'name-mismatch' };
  return { cert, problem: null };
}

/** `Aug 29 23:59:59 2025 GMT` (OpenSSL date form). */
export function opensslDate(dateTime: string): string {
  const [date = '', time = '00:00:00'] = dateTime.split(' ');
  const [y = '1970', m = '01', d = '01'] = date.split('-');
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1] ?? 'Jan';
  return `${month} ${String(Number(d)).padStart(2, ' ')} ${time} ${y} GMT`;
}
