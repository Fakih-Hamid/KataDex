/**
 * Goal checks and question truths of the network family (registered as `network.<name>`). They read
 * the world (DNS, certificates, sockets, remote hosts) and the printed output, never argv parsing.
 */
import { homeRelative } from '../../fixture-rules.ts';
import type { TerminalState } from '../../types.ts';
import { lookup, splitLines, walkTree } from '../../vfs.ts';
import { certificateFor, daysUntil, defaultGateway, dnsQuery, hostByAddress, hostsFileEntries, httpRequest, primaryInterface, resolveHost } from '../../world/net.ts';
import { localVfs, storedHostVfs } from '../../world/remote.ts';
import type { CustomCheck, CustomTruth, GoalContext } from '../types.ts';
import { configFor, hostBlob, parseKeyFile, PRIVATE_KEY_HEADER } from './ssh.ts';
import { fileSha256 } from './crypto.ts';

function str(params: Readonly<Record<string, unknown>>, key: string, fallback = ''): string {
  const v = params[key];
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : fallback;
}

function output(ctx: GoalContext, stream?: string): string {
  return ctx.events
    .filter((e) => e.type === 'output' && (stream === undefined || e.stream === stream))
    .map((e) => (e.type === 'output' ? e.text : ''))
    .join('');
}

/** The learner's own machine, even while still connected to a server. */
function home(state: TerminalState): { vfs: TerminalState['vfs']; path: (p: string) => string } {
  const vfs = localVfs(state.world, state.vfs);
  return { vfs, path: (p) => homeRelative(state.profile, p) };
}

function localText(state: TerminalState, p: string): string | undefined {
  const h = home(state);
  const n = lookup(h.vfs, h.path(p))?.node;
  return n?.kind === 'file' ? n.content : undefined;
}

function remoteText(state: TerminalState, host: string, path: string): string | undefined {
  const vfs = storedHostVfs(state.world, state.vfs, host, state.vfs.timestamp);
  if (!vfs) return undefined;
  const def = state.world.remote.hosts.find((h) => h.name === host);
  const abs = path.startsWith('/') ? path : `/home/${def?.user ?? 'user'}/${path.replace(/^~\//, '')}`;
  const n = lookup(vfs, abs)?.node;
  return n?.kind === 'file' ? n.content : undefined;
}

export const NETWORK_CHECKS: Readonly<Record<string, CustomCheck>> = {
  /** Printed output (stdout and stderr, or one stream) matches a regex (multiline, case-insensitive with `i`). */
  seen: (ctx, p) => new RegExp(str(p, 'pattern'), `m${p['i'] === true ? 'i' : ''}`).test(output(ctx, typeof p['stream'] === 'string' ? p['stream'] : undefined)),
  /** The shell ended on the learner's machine (not inside an ssh session). */
  local: ({ state }) => state.world.remote.stack.length === 0,
  /** An ssh session to `host` was opened at some point. */
  connected: ({ events }, p) => events.some((e) => e.type === 'remote-session' && e.action === 'connected' && e.host === str(p, 'host')),
  /** known_hosts holds the server's current key under `key` (`lab.example` or `[host]:2222`). */
  knownHost: ({ state }, p) => {
    const text = localText(state, '~/.ssh/known_hosts') ?? '';
    const def = state.world.remote.hosts.find((h) => h.name === str(p, 'host'));
    if (!def) return false;
    const key = str(p, 'key', def.name);
    return splitLines(text).some((l) => {
      const [names = '', , blob = ''] = l.trim().split(/\s+/);
      return names.split(',').includes(key) && blob === hostBlob(def);
    });
  },
  /** known_hosts still has other hosts (the learner did not delete the whole file). */
  knownHostsKept: ({ state }, p) => (localText(state, '~/.ssh/known_hosts') ?? '').includes(str(p, 'keeps')),
  /** A file on a server: exists / contains text / lacks text / absent. */
  remoteFile: ({ state }, p) => {
    const text = remoteText(state, str(p, 'host'), str(p, 'path'));
    if (p['absent'] === true) return text === undefined;
    if (text === undefined) return false;
    if (p['lacks'] !== undefined) return !text.includes(str(p, 'lacks'));
    return p['contains'] === undefined || text.includes(str(p, 'contains'));
  },
  /** A local file (home-relative or absolute) no longer holds a text. */
  localFileLacks: ({ state }, p) => !(localText(state, str(p, 'path')) ?? '').includes(str(p, 'text')),
  /** known_hosts lost a host it had (deleted or emptied instead of removing one line). */
  knownHostsLost: ({ state }, p) => !(localText(state, '~/.ssh/known_hosts') ?? '').includes(str(p, 'keeps')),
  /** A program still holds the terminal (waiting for input or running until Ctrl+C). */
  running: ({ state }) => state.world.procs.foreground !== null,
  notRunning: ({ state }) => state.world.procs.foreground === null,
  /** No interactive ssh session was opened to `host`. */
  noShell: ({ events }, p) => !events.some((e) => e.type === 'remote-session' && e.action === 'connected' && e.host === str(p, 'host')),
  /** A private key ended up on a server. */
  privateKeyOnServer: ({ state }, p) => {
    const vfs = storedHostVfs(state.world, state.vfs, str(p, 'host'), state.vfs.timestamp);
    return !!vfs && walkTree(vfs, '/').some((e) => e.node.kind === 'file' && e.node.content.includes(PRIVATE_KEY_HEADER));
  },
  /** A directory tree on a server holds `path`. */
  remotePath: ({ state }, p) => {
    const vfs = storedHostVfs(state.world, state.vfs, str(p, 'host'), state.vfs.timestamp);
    return !!vfs && lookup(vfs, str(p, 'path')) !== undefined;
  },
  /** The server's authorized_keys holds the public half of the learner's key `key` (default id_ed25519). */
  keyInstalled: ({ state }, p) => {
    const pub = localText(state, `~/.ssh/${str(p, 'key', 'id_ed25519')}.pub`);
    const k = pub === undefined ? undefined : parseKeyFile(pub);
    const ak = remoteText(state, str(p, 'host'), '.ssh/authorized_keys') ?? '';
    return !!k && ak.includes(k.blob);
  },
  /** No file on the server holds a private key. */
  noPrivateKeyOnServer: ({ state }, p) => {
    const vfs = storedHostVfs(state.world, state.vfs, str(p, 'host'), state.vfs.timestamp);
    if (!vfs) return true;
    return !walkTree(vfs, '/').some((e) => e.node.kind === 'file' && e.node.content.includes(PRIVATE_KEY_HEADER));
  },
  /** A private key was printed on screen. */
  privateKeyShown: (ctx) => output(ctx).includes(PRIVATE_KEY_HEADER),
  /** A local key pair exists with the given type and comment. */
  keyPair: ({ state }, p) => {
    const name = str(p, 'key', 'id_ed25519');
    const priv = localText(state, `~/.ssh/${name}`);
    const pub = localText(state, `~/.ssh/${name}.pub`);
    const k = pub === undefined ? undefined : parseKeyFile(pub);
    if (!priv?.startsWith(PRIVATE_KEY_HEADER) || !k) return false;
    if (p['type'] !== undefined && k.type !== str(p, 'type')) return false;
    return p['comment'] === undefined || k.comment === str(p, 'comment');
  },
  /** A local file has the SHA-256 the checksum file lists (the download is intact). */
  fileIntact: ({ state }, p) => {
    const h = home(state);
    const sum = fileSha256(h.vfs, h.path(str(p, 'path')));
    const list = localText(state, str(p, 'sums')) ?? '';
    return sum !== undefined && list.toLowerCase().includes(sum);
  },
};

export const NETWORK_TRUTHS: Readonly<Record<string, CustomTruth>> = {
  primaryIpv4: ({ state }) => primaryInterface(state.world.net)?.ipv4[0]?.address ?? '',
  /** Name of the interface carrying the main address, as this OS shows it (eth0, en0, Ethernet). */
  primaryInterfaceName: ({ state }) => {
    const i = primaryInterface(state.world.net);
    return state.profile.startsWith('windows') ? (i?.alias ?? i?.name ?? '') : (i?.name ?? '');
  },
  gateway: ({ state }) => defaultGateway(state.world.net) ?? '',
  dnsServer: ({ state }) => state.world.net.dnsServer,
  /** First DNS record of a type (A/AAAA/MX/CNAME/TXT) for a name, as the DNS server answers. */
  dnsValue: ({ state }, p) => {
    const recs = dnsQuery(state.world.net, str(p, 'name'), str(p, 'type', 'A') as 'A');
    return recs.find((r) => r.type === str(p, 'type', 'A'))?.value ?? '';
  },
  /** Address programs connect to (hosts file first). */
  resolvedAddress: ({ state }, p) => resolveHost(state.world.net, localVfs(state.world, state.vfs), str(p, 'name')).address ?? '',
  /** Address listed for a name in the hosts file. */
  hostsAddress: ({ state }, p) => hostsFileEntries(localVfs(state.world, state.vfs)).find((e) => e.names.includes(str(p, 'name')))?.address ?? '',
  /** Last router that answered on the way to a host (traceroute). */
  lastHop: ({ state }, p) => {
    const res = resolveHost(state.world.net, state.vfs, str(p, 'name'));
    const host = res.address ? hostByAddress(state.world.net, res.address) : undefined;
    const answered = (host?.hops ?? []).filter((h) => h.ms !== null && h.address !== '*');
    return answered[answered.length - 1]?.address ?? '';
  },
  /** PID listening on a TCP port. */
  socketPid: ({ state }, p) => state.world.net.sockets.find((s) => s.localPort === Number(p['port']) && s.state === 'LISTEN')?.pid ?? 0,
  /** Address a port listens on (`127.0.0.1` means local only). */
  socketAddress: ({ state }, p) => state.world.net.sockets.find((s) => s.localPort === Number(p['port']) && s.state === 'LISTEN')?.localAddress ?? '',
  /** HTTP status of the first response for a URL (no redirects followed). */
  httpStatus: ({ state }, p) => {
    const r = httpRequest(state.world.net, state.vfs, str(p, 'url'));
    return r.ok ? r.hops[0]?.response.status ?? 0 : 0;
  },
  /** Location header of the first response. */
  redirectTarget: ({ state }, p) => {
    const r = httpRequest(state.world.net, state.vfs, str(p, 'url'));
    return r.ok ? r.hops[0]?.response.headers['location'] ?? '' : '';
  },
  /** A response header of the final response. */
  header: ({ state }, p) => {
    const r = httpRequest(state.world.net, state.vfs, str(p, 'url'), { followRedirects: true });
    const last = r.ok ? r.hops[r.hops.length - 1] : undefined;
    return last?.response.headers[str(p, 'name').toLowerCase()] ?? '';
  },
  /** Expiry date (YYYY-MM-DD) of a host's certificate. */
  certExpiry: ({ state }, p) => certificateFor(state.world.net, str(p, 'host'))?.notAfter.slice(0, 10) ?? '',
  /** Days left before the certificate expires (negative when expired). */
  certDaysLeft: ({ state }, p) => {
    const c = certificateFor(state.world.net, str(p, 'host'));
    return c ? daysUntil(c.notAfter, state.world.system.now.date) : 0;
  },
  /** A setting ssh would use for an alias (`user`, `hostname`, `port`). */
  sshSetting: ({ state }, p) => {
    const cfg = configFor(localText(state, '~/.ssh/config'), str(p, 'alias'));
    const key = str(p, 'key');
    if (key === 'user') return cfg.user ?? state.world.identity.user;
    if (key === 'port') return cfg.port ?? 22;
    return cfg.hostName ?? str(p, 'alias');
  },
};
