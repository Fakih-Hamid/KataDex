/**
 * OpenSSH client side, the same on every OS (OpenSSH 9.6 on Ubuntu, 9.8 on macOS, Win32-OpenSSH 9.5):
 * `ssh` (host-key question, password or key login, nested remote prompt, remote commands, `-p -i -l -J
 * -G -V`, `~/.ssh/config` Host blocks), `ssh-keygen` (`-t -b -C -f -N -l -y -R -F`), `ssh-copy-id`
 * and `scp` (`-r -P -p -i`). Keys are fake and obviously so: nothing secret is ever stored, passphrases
 * and passwords are asked as secret prompts and never read back.
 */
import { profileById } from '../../hooks.ts';
import { Run } from '../../exec.ts';
import { runLine } from '../../interpreter.ts';
import type { ProfileDef } from '../../profiles/profile.ts';
import { sha256 } from '../../sha256.ts';
import type { TerminalState, Vfs, VfsNode, WordToken } from '../../types.ts';
import { baseName, cloneNode, joinPath, lookup, mkdirRecursive, parentPath, putNode, resolvePath, splitLines } from '../../vfs.ts';
import { hostByAddress, portOpenOn } from '../../world/net.ts';
import { findRemoteHost, connectRemote, hostVfs, isRemote, withHostVfs, type ShellContext } from '../../world/remote.ts';
import type { RemoteHostDef } from '../../world/types.ts';
import { emitFs, fail, hexToBase64, osOf, readText, resolveName, writeInto, writeLocal } from './shared.ts';

// ───────────────────────────── Key material (fake, deterministic) ─────────────────────────────

const ED_PREFIX = 'AAAAC3NzaC1lZDI1NTE5AAAAI';
export const PRIVATE_KEY_HEADER = 'KATADEX SIMULATED PRIVATE KEY (not a real key: the simulator never makes real keys)';

export type KeyType = 'ed25519' | 'rsa' | 'ecdsa';

const KEY_INFO: Readonly<Record<KeyType, { algo: string; bits: number; label: string; prefix: string }>> = {
  ed25519: { algo: 'ssh-ed25519', bits: 256, label: 'ED25519', prefix: ED_PREFIX },
  rsa: { algo: 'ssh-rsa', bits: 3072, label: 'RSA', prefix: 'AAAAB3NzaC1yc2EAAAADAQABAAABgQ' },
  ecdsa: { algo: 'ecdsa-sha2-nistp256', bits: 256, label: 'ECDSA', prefix: 'AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAI' },
};

/** Public key blob: real-looking prefix, then an obviously fake body. */
export function keyBlob(type: KeyType, seed: string): string {
  return `${KEY_INFO[type].prefix}KataDexExampleKey${hexToBase64(sha256(seed)).replace(/[+/]/g, 'x').slice(0, 26)}`;
}

/** OpenSSH SHA256 fingerprint of a blob. */
export function fingerprintOf(blob: string): string {
  return `SHA256:${hexToBase64(sha256(blob))}`;
}

/** Blob a remote host presents: derived from its fingerprint so a fixture can change it. */
export function hostBlob(def: RemoteHostDef): string {
  return `${ED_PREFIX}KataDexExampleHost${def.hostKeyFingerprint.replace(/^SHA256:/, '').replace(/[^A-Za-z0-9]/g, '').slice(0, 24)}`;
}

/** "Drunken bishop" randomart of a fingerprint, as ssh-keygen draws it. */
export function randomart(fingerprintHex: string, label: string, bits: number): string {
  const W = 17;
  const H = 9;
  const symbols = ' .o+=*BOX@%&#/^SE';
  const len = symbols.length - 1;
  const field: number[][] = Array.from({ length: W }, () => Array.from({ length: H }, () => 0));
  let x = Math.floor(W / 2);
  let y = Math.floor(H / 2);
  const sx = x;
  const sy = y;
  for (const byte of fingerprintHex.match(/../g) ?? []) {
    let b = Number.parseInt(byte, 16);
    for (let i = 0; i < 4; i += 1) {
      x += b & 1 ? 1 : -1;
      y += b & 2 ? 1 : -1;
      x = Math.max(0, Math.min(W - 1, x));
      y = Math.max(0, Math.min(H - 1, y));
      const col = field[x]!;
      if ((col[y] ?? 0) < len - 2) col[y] = (col[y] ?? 0) + 1;
      b >>= 2;
    }
  }
  field[sx]![sy] = len - 1;
  field[x]![y] = len;
  const title = `[${label} ${bits}]`;
  const pad = (t: string) => {
    const left = Math.floor((W - t.length) / 2);
    return `+${'-'.repeat(left)}${t}${'-'.repeat(W - t.length - left)}+`;
  };
  const rows: string[] = [pad(title)];
  for (let j = 0; j < H; j += 1) {
    let row = '|';
    for (let i = 0; i < W; i += 1) row += symbols[Math.min(field[i]![j] ?? 0, len)] ?? ' ';
    rows.push(`${row}|`);
  }
  rows.push(pad('[SHA256]'));
  return rows.join('\n');
}

interface KeyFile {
  readonly type: KeyType;
  readonly blob: string;
  readonly comment: string;
}

/** Read a key file (fake private or `.pub`). */
export function parseKeyFile(text: string): KeyFile | undefined {
  if (text.startsWith(PRIVATE_KEY_HEADER)) {
    const get = (k: string) => new RegExp(`^${k}: (.*)$`, 'm').exec(text)?.[1] ?? '';
    const type = get('type') as KeyType;
    return KEY_INFO[type] ? { type, blob: get('public'), comment: get('comment') } : undefined;
  }
  const m = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp256) (\S+)(?: (.*))?$/m.exec(text);
  if (!m) return undefined;
  const type: KeyType = m[1] === 'ssh-rsa' ? 'rsa' : m[1] === 'ssh-ed25519' ? 'ed25519' : 'ecdsa';
  return { type, blob: m[2] ?? '', comment: (m[3] ?? '').trim() };
}

export function publicLine(k: KeyFile): string {
  return `${KEY_INFO[k.type].algo} ${k.blob}${k.comment ? ` ${k.comment}` : ''}\n`;
}

// ───────────────────────────── Paths shown by OpenSSH ─────────────────────────────

/** `~/.ssh/<name>` as OpenSSH prints it (Win32-OpenSSH mixes separators: `C:\Users\user/.ssh/x`). */
function shownSsh(run: Run, name: string): string {
  return `${run.vfs.home}/.ssh/${name}`;
}

function sshPath(run: Run, name: string): string {
  return joinPath(joinPath(run.vfs.home, '.ssh', run.vfs.style), name, run.vfs.style);
}

/** Resolve a user-typed path (`~/.ssh/x`, `C:\Users\user/.ssh/x`). */
function userPath(run: Run, text: string): string | undefined {
  const fixed = run.windows ? text.replace(/\//g, '\\') : text;
  const r = resolvePath(run.vfs, run.cwd, fixed, { tilde: true });
  return r.ok ? r.path : undefined;
}

// ───────────────────────────── ~/.ssh/config ─────────────────────────────

export interface HostConfig {
  hostName?: string;
  user?: string;
  port?: number;
  identityFile?: string;
  proxyJump?: string;
}

function globMatch(pattern: string, text: string): boolean {
  const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
  return re.test(text);
}

/** Settings for `alias` from `~/.ssh/config`: the first value obtained wins (OpenSSH rule). */
export function configFor(configText: string | undefined, alias: string): HostConfig {
  const out: HostConfig = {};
  if (configText === undefined) return out;
  let active = true;
  for (const raw of splitLines(configText)) {
    const line = raw.replace(/#.*/, '').trim();
    if (line === '') continue;
    const m = /^(\S+?)(?:\s*=\s*|\s+)(.+)$/.exec(line);
    if (!m) continue;
    const key = (m[1] ?? '').toLowerCase();
    const value = (m[2] ?? '').trim().replace(/^"(.*)"$/, '$1');
    if (key === 'host') {
      const pats = value.split(/\s+/);
      const neg = pats.filter((p) => p.startsWith('!')).some((p) => globMatch(p.slice(1), alias));
      active = !neg && pats.filter((p) => !p.startsWith('!')).some((p) => globMatch(p, alias));
      continue;
    }
    if (key === 'match') {
      active = false;
      continue;
    }
    if (!active) continue;
    if (key === 'hostname' && out.hostName === undefined) out.hostName = value.replace(/%h/g, alias);
    else if (key === 'user' && out.user === undefined) out.user = value;
    else if (key === 'port' && out.port === undefined) out.port = Number(value);
    else if (key === 'identityfile' && out.identityFile === undefined) out.identityFile = value;
    else if (key === 'proxyjump' && out.proxyJump === undefined) out.proxyJump = value;
  }
  return out;
}

function localConfig(run: Run): string | undefined {
  return readText(run.vfs, sshPath(run, 'config'));
}

// ───────────────────────────── known_hosts ─────────────────────────────

function knownKey(host: string, port: number): string {
  return port === 22 ? host : `[${host}]:${port}`;
}

interface KnownEntry {
  readonly line: number;
  readonly blob: string;
}

function knownEntries(run: Run, key: string, file?: string): KnownEntry[] {
  const text = readText(run.vfs, file ?? sshPath(run, 'known_hosts'));
  if (text === undefined) return [];
  const out: KnownEntry[] = [];
  splitLines(text).forEach((raw, i) => {
    const [names = '', , blob = ''] = raw.trim().split(/\s+/);
    if (raw.trim().startsWith('#') || names === '') return;
    if (names.split(',').some((n) => n.toLowerCase() === key.toLowerCase())) out.push({ line: i + 1, blob });
  });
  return out;
}

// ───────────────────────────── Target and connection ─────────────────────────────

interface Target {
  /** Name as typed (alias or host). */
  readonly alias: string;
  /** Host name after the config's HostName. */
  readonly host: string;
  readonly user: string;
  readonly port: number;
  readonly identity?: string;
}

interface Connection {
  readonly def: RemoteHostDef;
  readonly target: Target;
  readonly address: string;
  readonly hostKeyAdded: boolean;
}

function resolveTarget(run: Run, dest: string, opts: { user?: string; port?: number; identity?: string }): Target {
  const at = dest.lastIndexOf('@');
  const typedUser = at >= 0 ? dest.slice(0, at) : undefined;
  const alias = at >= 0 ? dest.slice(at + 1) : dest;
  const cfg = configFor(localConfig(run), alias);
  const identity = opts.identity ?? cfg.identityFile;
  return {
    alias,
    host: cfg.hostName ?? alias,
    user: typedUser ?? opts.user ?? cfg.user ?? run.world.identity.user,
    port: opts.port ?? cfg.port ?? 22,
    ...(identity !== undefined ? { identity } : {}),
  };
}

function resolveError(run: Run, host: string): string {
  const os = osOf(run);
  if (os === 'linux') return `ssh: Could not resolve hostname ${host.toLowerCase()}: Name or service not known`;
  if (os === 'macos') return `ssh: Could not resolve hostname ${host.toLowerCase()}: nodename nor servname provided, or not known`;
  return `ssh: Could not resolve hostname ${host.toLowerCase()}: No such host is known. `;
}

/** Identity files tried for a login: -i / IdentityFile first, then the defaults that exist. */
function identities(run: Run, target: Target): KeyFile[] {
  const files: string[] = [];
  if (target.identity !== undefined) {
    const p = userPath(run, target.identity);
    if (p !== undefined && lookup(run.vfs, p)?.node.kind === 'file') files.push(p);
    else run.err(`Warning: Identity file ${target.identity} not accessible: No such file or directory.\n`);
  }
  for (const name of ['id_rsa', 'id_ecdsa', 'id_ed25519']) files.push(sshPath(run, name));
  const keys: KeyFile[] = [];
  for (const f of files) {
    const text = readText(run.vfs, f);
    const k = text === undefined ? undefined : parseKeyFile(text);
    if (k && text?.startsWith(PRIVATE_KEY_HEADER)) keys.push(k);
  }
  return keys;
}

function remoteVfsOf(run: Run, def: RemoteHostDef): Vfs | undefined {
  return hostVfs(ctxOf(run), def.name, run.vfs.timestamp);
}

function ctxOf(run: Run): ShellContext {
  return { vfs: run.vfs, cwd: run.cwd, prevCwd: run.prevCwd, world: run.world };
}

function storeRemoteVfs(run: Run, def: RemoteHostDef, vfs: Vfs): void {
  const next = withHostVfs(ctxOf(run), def.name, vfs);
  run.world = next.world;
}

function remoteHome(def: RemoteHostDef): string {
  return `/home/${def.user}`;
}

function authorized(run: Run, def: RemoteHostDef, keys: readonly KeyFile[]): boolean {
  const vfs = remoteVfsOf(run, def);
  const text = vfs ? readText(vfs, `${remoteHome(def)}/.ssh/authorized_keys`) : undefined;
  if (!text) return false;
  return keys.some((k) => text.includes(k.blob));
}

/**
 * Everything before a session starts: name resolution, TCP connect, host-key check (with the yes/no
 * question on first contact), then key or password authentication. Prints OpenSSH's messages; returns
 * undefined (status 255) when the connection does not open.
 */
function connect(run: Run, target: Target, opts: { tool?: 'ssh' | 'scp' | 'ssh-copy-id'; beforeAuth?: () => void; skipKeyAuth?: boolean } = {}): Connection | undefined {
  const res = resolveName(run, target.host);
  if (!res.address) {
    fail(run, resolveError(run, target.host), 255, 'no-such-path');
    return undefined;
  }
  const address = res.address;
  const def = findRemoteHost(run.world.remote, target.host) ?? run.world.remote.hosts.find((h) => h.address === address);
  const nh = hostByAddress(run.world.net, address);
  if (nh && !nh.reachable) {
    fail(run, `ssh: connect to host ${target.host} port ${target.port}: ${osOf(run) === 'windows' ? 'Connection timed out' : 'Operation timed out'}`, 255);
    return undefined;
  }
  const open = def && !nh ? target.port === 22 : portOpenOn(run.world.net, address, target.port);
  if (!open) {
    fail(run, `ssh: connect to host ${target.host} port ${target.port}: Connection refused`, 255);
    return undefined;
  }
  if (!def) {
    run.unsupported(`${target.host} answers on port ${target.port}, but logging in to it is not simulated; the lab servers are ${run.world.remote.hosts.map((h) => h.name).join(', ')}.`);
    return undefined;
  }
  // Host key.
  const key = knownKey(target.host, target.port);
  const known = knownEntries(run, key);
  const blob = hostBlob(def);
  const fp = def.hostKeyFingerprint;
  let hostKeyAdded = false;
  if (known.length > 0 && !known.some((k) => k.blob === blob)) {
    const offending = known[0]!;
    const kh = shownSsh(run, 'known_hosts');
    run.err(
      [
        '@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@',
        '@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @',
        '@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@',
        'IT IS POSSIBLE THAT SOMEONE IS DOING SOMETHING NASTY!',
        'Someone could be eavesdropping on you right now (man-in-the-middle attack)!',
        'It is also possible that a host key has just been changed.',
        'The fingerprint for the ED25519 key sent by the remote host is',
        `${fp}.`,
        'Please contact your system administrator.',
        `Add correct host key in ${kh} to get rid of this message.`,
        `Offending ED25519 key in ${kh}:${offending.line}`,
        '  remove with:',
        `  ssh-keygen -f '${kh}' -R '${key}'`,
        `Host key for ${key} has changed and you have requested strict checking.`,
        'Host key verification failed.',
      ].join('\n') + '\n',
    );
    run.error('permission-denied', 'Host key verification failed.');
    run.status = 255;
    return undefined;
  }
  if (known.length === 0) {
    const shownHost = target.port === 22 ? `${target.host} (${address})` : `[${target.host}]:${target.port} ([${address}]:${target.port})`;
    let answer = run.ask(`The authenticity of host '${shownHost}' can't be established.\nED25519 key fingerprint is ${fp}.\nThis key is not known by any other names.\nAre you sure you want to continue connecting (yes/no/[fingerprint])? `).trim();
    while (answer !== 'yes' && answer !== 'no' && answer !== fp) answer = run.ask("Please type 'yes', 'no' or the fingerprint: ").trim();
    if (answer === 'no') {
      fail(run, 'Host key verification failed.', 255, 'permission-denied');
      return undefined;
    }
    const khPath = sshPath(run, 'known_hosts');
    const r = writeInto(run.vfs, khPath, `${key} ssh-ed25519 ${blob}\n`, { append: true, now: run.now });
    if (r) {
      run.vfs = r.vfs;
      emitFs(run, r.created ? { created: [r.path] } : { modified: [r.path] });
    }
    run.err(`Warning: Permanently added '${key}' (ED25519) to the list of known hosts.\n`);
    run.emit({ type: 'remote-session', host: def.name, action: 'host-key-added' });
    hostKeyAdded = true;
  }
  opts.beforeAuth?.();
  // Authentication.
  const keys = opts.skipKeyAuth ? [] : identities(run, target);
  if (target.user === def.user && authorized(run, def, keys)) return { def, target, address, hostKeyAdded };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    run.ask(`${target.user}@${target.host}'s password: `, { secret: true });
    if (target.user === def.user) {
      run.note('The simulator accepts any password here. Never type a real password into a practice terminal.');
      return { def, target, address, hostKeyAdded };
    }
    if (attempt < 2) run.err('Permission denied, please try again.\n');
  }
  fail(run, `${target.user}@${target.host}: Permission denied (publickey,password).`, 255, 'permission-denied');
  return undefined;
}

// ───────────────────────────── Running a command on the server ─────────────────────────────

function linuxBashDef(): ProfileDef | undefined {
  try {
    return profileById('linux-bash');
  } catch {
    return undefined;
  }
}

function remotePath(def: RemoteHostDef, vfs: Vfs, text: string): string {
  const home = remoteHome(def);
  const t = text === '' ? home : text === '~' ? home : text.startsWith('~/') ? `${home}/${text.slice(2)}` : text;
  const r = resolvePath(vfs, home, t);
  return r.ok ? r.path : t;
}

/** `ssh host 'cat >> .ssh/authorized_keys'` with piped input: the remote cat receives our stdin. */
/** Text piped into a native program: bash/cmd text, or PowerShell objects turned into lines. */
function pipedText(run: Run): string | null {
  if (run.inputObjects && run.inputObjects.length > 0) return run.inputObjects.map((o) => `${o.text ?? Object.values(o.props).join(' ')}\n`).join('');
  return run.stdin;
}

function stdinWrite(run: Run, def: RemoteHostDef, command: string): boolean {
  const input = pipedText(run);
  if (input === null) return false;
  const m = /^\s*(?:(?:umask \d+|mkdir -p [~\w./-]+)\s*(?:;|&&)\s*)*cat\s*(>>?)\s*([~\w./-]+)\s*$/.exec(command);
  if (!m) return false;
  const vfs = remoteVfsOf(run, def);
  if (!vfs) return false;
  const abs = remotePath(def, vfs, m[2] ?? '');
  const parent = parentPath(abs, 'posix');
  let v = vfs;
  if (!lookup(v, parent)) {
    if (!/mkdir -p/.test(command)) {
      fail(run, `bash: line 1: ${m[2]}: No such file or directory`, 1, 'no-such-path');
      return true;
    }
    const made = mkdirRecursive(v, parent);
    if ('error' in made) return true;
    v = made.vfs;
  }
  const w = writeInto(v, abs, input, { append: m[1] === '>>', now: run.now });
  if (w) storeRemoteVfs(run, def, w.vfs);
  return true;
}

/** Run `command` on the server with bash, output to our streams; the server's files keep the changes. */
function runRemote(run: Run, conn: Connection, command: string): void {
  if (stdinWrite(run, conn.def, command)) return;
  const local = ctxOf(run);
  const connected = connectRemote(local, conn.def, run.vfs.timestamp);
  const def = linuxBashDef();
  if (!def) {
    run.unsupported('Running a command on the server is not available yet; log in with ssh, then type it.');
    return;
  }
  const state: TerminalState = {
    profile: 'linux-bash',
    fixtureId: '',
    vfs: connected.vfs,
    cwd: connected.cwd,
    prevCwd: null,
    history: [],
    historyIndex: null,
    draft: '',
    transcript: [],
    lastStatus: 0,
    steps: 0,
    world: connected.world,
    pending: null,
    closed: false,
    editor: null,
  };
  const sub = new Run(state, def.tildeExpansion, { profile: 'linux-bash' });
  sub.executor = (r, l) => runLine(r, def, l);
  runLine(sub, def, command);
  for (const ev of sub.events) {
    if (ev.type === 'output') {
      if (ev.stream === 'stdout') run.out(ev.text);
      else run.err(ev.text);
    } else if (ev.type === 'unsupported') run.unsupported(ev.reason);
    else if (ev.type === 'simulator-note') run.note(ev.text);
    else if (ev.type === 'error') run.emit(ev);
  }
  // Keep the server's files, drop the connection.
  const remoteWorld = sub.world;
  run.world = { ...local.world, remote: { ...local.world.remote, vfsByHost: { ...remoteWorld.remote.vfsByHost, [conn.def.name]: sub.vfs } } };
  if (sub.longRunning) run.unsupported('A program that keeps running on the server is not simulated over ssh; log in first, then start it.');
  run.status = sub.status;
}

function lastLogin(run: Run): string {
  const { date } = run.world.system.now;
  const [y = 2025, m = 1, d = 1] = date.split('-').map(Number);
  const prev = new Date(Date.UTC(y, m - 1, d - 1));
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${days[prev.getUTCDay()]} ${months[prev.getUTCMonth()]} ${String(prev.getUTCDate()).padStart(2, ' ')} 17:02:11 ${prev.getUTCFullYear()}`;
}

// ───────────────────────────── ssh ─────────────────────────────

const SSH_USAGE =
  'usage: ssh [-46AaCfGgKkMNnqsTtVvXxYy] [-B bind_interface] [-b bind_address]\n           [-c cipher_spec] [-D [bind_address:]port] [-E log_file]\n           [-e escape_char] [-F configfile] [-I pkcs11] [-i identity_file]\n           [-J destination] [-L address] [-l login_name] [-m mac_spec]\n           [-O ctl_cmd] [-o option] [-P tag] [-p port] [-R address]\n           [-S ctl_path] [-W host:port] [-w local_tun[:remote_tun]]\n           destination [command [argument ...]]\n       ssh [-Q query_option]';

export function sshVersion(run: Run): string {
  const os = osOf(run);
  if (os === 'linux') return 'OpenSSH_9.6p1 Ubuntu-3ubuntu13.11, OpenSSL 3.0.13 30 Jan 2024';
  if (os === 'macos') return 'OpenSSH_9.8p1, LibreSSL 3.3.6';
  return 'OpenSSH_for_Windows_9.5p1, LibreSSL 3.8.2';
}

const SSH_VALUE = new Set(['p', 'i', 'l', 'J', 'o', 'F', 'P', 'L', 'R', 'D', 'b', 'c', 'e', 'E', 'm', 'O', 'S', 'W', 'w', 'B', 'I', 'Q']);
const SSH_FLAGS = new Set(['4', '6', 'A', 'a', 'C', 'f', 'G', 'g', 'K', 'k', 'M', 'N', 'n', 'q', 's', 'T', 't', 'V', 'v', 'X', 'x', 'Y', 'y']);

export function ssh(args: readonly WordToken[], run: Run): void {
  const flags = new Set<string>();
  const values: Record<string, string> = {};
  let i = 0;
  for (; i < args.length; i += 1) {
    const v = args[i]!.value;
    if (!v.startsWith('-') || v === '-' || args[i]!.quoted) break;
    for (let j = 1; j < v.length; j += 1) {
      const c = v[j] ?? '';
      if (SSH_VALUE.has(c)) {
        const rest = v.slice(j + 1);
        const val = rest !== '' ? rest : args[i + 1]?.value;
        if (val === undefined) return fail(run, `option requires an argument -- ${c}\n${SSH_USAGE}`, 255, 'usage');
        if (rest === '') i += 1;
        values[c] = val;
        break;
      }
      if (!SSH_FLAGS.has(c)) return fail(run, `unknown option -- ${c}\n${SSH_USAGE}`, 255, 'invalid-option');
      flags.add(c);
    }
  }
  if (flags.has('V')) {
    run.err(`${sshVersion(run)}\n`);
    return;
  }
  const dest = args[i]?.value;
  if (!dest) return fail(run, SSH_USAGE, 255, 'usage');
  const command = args.slice(i + 1).map((a) => a.value).join(' ');
  for (const k of ['L', 'R', 'D', 'W']) if (values[k] !== undefined) return run.unsupported(`Port forwarding (ssh -${k}) is not simulated.`);
  if (values['F'] !== undefined) return run.unsupported('ssh -F (another config file) is not simulated; ~/.ssh/config is read.');
  if (values['J'] !== undefined) run.note(`-J ${values['J']} would go through that jump host first; the simulator connects directly.`);
  if (values['o'] !== undefined) run.note(`-o ${values['o']} is accepted but not simulated.`);
  if (values['P'] !== undefined) run.note(`-P sets a configuration tag in OpenSSH, not the port: the port option of ssh is lowercase -p.`);
  const portText = values['p'];
  if (portText !== undefined && !/^\d+$/.test(portText)) return fail(run, `Bad port '${portText}'`, 255, 'usage');
  const target = resolveTarget(run, dest, { ...(values['l'] !== undefined ? { user: values['l'] } : {}), ...(portText !== undefined ? { port: Number(portText) } : {}), ...(values['i'] !== undefined ? { identity: values['i'] } : {}) });
  if (flags.has('G')) {
    const id = target.identity ?? '~/.ssh/id_ed25519';
    run.out(`host ${target.alias}\nuser ${target.user}\nhostname ${target.host}\nport ${target.port}\naddressfamily any\nidentityfile ${id}\nstricthostkeychecking ask\nuserknownhostsfile ~/.ssh/known_hosts ~/.ssh/known_hosts2\n`);
    run.note('ssh -G prints about 80 settings; the simulator shows the main ones.');
    return;
  }
  if (isRemote(run.world)) return run.unsupported('ssh from a server to another server is not simulated: type exit to come back to your machine first.');
  const conn = connect(run, target);
  if (!conn) return;
  if (flags.has('N')) {
    run.keepRunning({ name: 'ssh', command: `ssh ${args.map((a) => a.value).join(' ')}` });
    return;
  }
  if (command !== '') {
    runRemote(run, conn, command);
    return;
  }
  // Interactive login: the shell moves onto the server.
  const next = connectRemote(ctxOf(run), conn.def, run.vfs.timestamp);
  run.out(`Welcome to Ubuntu 24.04.2 LTS (GNU/Linux 6.8.0-60-generic x86_64)\n\nLast login: ${lastLogin(run)} from 192.0.2.10\n`);
  run.vfs = next.vfs;
  run.cwd = next.cwd;
  run.prevCwd = next.prevCwd;
  run.world = next.world;
  run.emit({ type: 'remote-session', host: conn.def.name, action: 'connected' });
  run.status = 0;
}

// ───────────────────────────── ssh-keygen ─────────────────────────────

const KEYGEN_USAGE =
  'usage: ssh-keygen [-q] [-a rounds] [-b bits] [-C comment] [-f output_keyfile]\n                  [-m format] [-N new_passphrase] [-O option]\n                  [-t dsa | ecdsa | ecdsa-sk | ed25519 | ed25519-sk | rsa]\n                  [-w provider] [-Z cipher]\n       ssh-keygen -l [-v] [-E fingerprint_hash] [-f input_keyfile]\n       ssh-keygen -y [-f input_keyfile]\n       ssh-keygen -F hostname [-lv] [-f known_hosts_file]\n       ssh-keygen -R hostname [-f known_hosts_file]';

export function sshKeygen(args: readonly WordToken[], run: Run): void {
  const flags = new Set<string>();
  const values: Record<string, string> = {};
  for (let i = 0; i < args.length; i += 1) {
    const v = args[i]!.value;
    if (!v.startsWith('-') || v.length < 2) return fail(run, `Too many arguments.\n${KEYGEN_USAGE}`, 1, 'too-many-arguments');
    for (let j = 1; j < v.length; j += 1) {
      const c = v[j] ?? '';
      if ('tbCfNRFaEmOwZP'.includes(c)) {
        const rest = v.slice(j + 1);
        const val = rest !== '' ? rest : args[i + 1]?.value;
        if (val === undefined) return fail(run, `option requires an argument -- ${c}\n${KEYGEN_USAGE}`, 1, 'usage');
        if (rest === '') i += 1;
        values[c] = val;
        break;
      }
      if (!'lyqvHcpe'.includes(c)) return fail(run, `unknown option -- ${c}\n${KEYGEN_USAGE}`, 1, 'invalid-option');
      flags.add(c);
    }
  }
  if (flags.has('p') || flags.has('c') || flags.has('e')) return run.unsupported('Changing a passphrase or comment (ssh-keygen -p / -c) and exporting keys (-e) are not simulated.');
  if (values['R'] !== undefined) return removeKnown(run, values['R'], values['f']);
  if (values['F'] !== undefined) return findKnown(run, values['F'], values['f']);
  if (flags.has('l') || flags.has('y')) {
    let file = values['f'];
    if (file === undefined) {
      const ans = run.ask(`Enter file in which the key is (${shownSsh(run, 'id_ed25519')}): `).trim();
      file = ans === '' ? sshPath(run, 'id_ed25519') : ans;
    }
    const abs = userPath(run, file);
    const text = abs === undefined ? undefined : readText(run.vfs, abs);
    if (text === undefined) return fail(run, `${file}: No such file or directory`, 1, 'no-such-path');
    const k = parseKeyFile(text);
    if (!k) return fail(run, `${file} is not a key file.`, 255, 'usage');
    if (flags.has('y')) {
      if (!text.startsWith(PRIVATE_KEY_HEADER)) return fail(run, `Load key "${file}": invalid format`, 255, 'usage');
      run.out(publicLine(k));
      return;
    }
    run.out(`${KEY_INFO[k.type].bits} ${fingerprintOf(k.blob)} ${k.comment || 'no comment'} (${KEY_INFO[k.type].label})\n`);
    return;
  }
  const typeText = (values['t'] ?? 'ed25519').toLowerCase();
  if (typeText === 'dsa' || typeText.endsWith('-sk')) return run.unsupported(`ssh-keygen -t ${typeText} is not simulated; ed25519 (recommended), rsa and ecdsa are.`);
  if (typeText !== 'ed25519' && typeText !== 'rsa' && typeText !== 'ecdsa') return fail(run, `unknown key type ${typeText}`, 255, 'usage');
  const type: KeyType = typeText;
  let bits = KEY_INFO[type].bits;
  if (values['b'] !== undefined) {
    const b = Number(values['b']);
    if (type === 'rsa') {
      if (!Number.isFinite(b) || b < 1024) return fail(run, `Invalid RSA key length: minimum is 1024 bits`, 255, 'usage');
      bits = b;
    }
  }
  const quiet = flags.has('q');
  const say = (t: string) => {
    if (!quiet) run.out(t);
  };
  say(`Generating public/private ${type} key pair.\n`);
  const defName = `id_${type}`;
  let file = values['f'];
  if (file === undefined) {
    const ans = run.ask(`Enter file in which to save the key (${shownSsh(run, defName)}): `).trim();
    file = ans === '' ? sshPath(run, defName) : ans;
  }
  const abs = userPath(run, file);
  if (abs === undefined) return fail(run, `Saving key "${file}" failed: No such file or directory`, 1, 'no-such-path');
  const dir = parentPath(abs, run.vfs.style);
  if (!lookup(run.vfs, dir)) {
    if (dir === sshPath(run, '').replace(/[\\/]$/, '') || dir === joinPath(run.vfs.home, '.ssh', run.vfs.style)) {
      const made = mkdirRecursive(run.vfs, dir, { mode: 0o700 });
      if ('error' in made) return;
      run.vfs = made.vfs;
      emitFs(run, { created: made.created });
      say(`Created directory '${run.windows ? `${run.vfs.home}/.ssh` : dir}'.\n`);
    } else return fail(run, `Saving key "${file}" failed: No such file or directory`, 1, 'no-such-path');
  }
  const shownFile = values['f'] === undefined && abs === sshPath(run, defName) ? shownSsh(run, defName) : file;
  if (lookup(run.vfs, abs)) {
    const over = run.ask(`${shownFile} already exists.\nOverwrite (y/n)? `).trim();
    if (!/^y/i.test(over)) {
      run.status = 1;
      return;
    }
  }
  if (values['N'] === undefined) {
    run.ask('Enter passphrase (empty for no passphrase): ', { secret: true });
    run.ask('Enter same passphrase again: ', { secret: true });
  }
  const comment = values['C'] ?? `${run.world.identity.user}@${run.world.identity.host}`;
  const blob = keyBlob(type, `${abs}|${comment}|${type}|${bits}`);
  const priv = `${PRIVATE_KEY_HEADER}\ntype: ${type}\ncomment: ${comment}\npublic: ${blob}\n`;
  const pub = publicLine({ type, blob, comment });
  const w1 = writeInto(run.vfs, abs, priv, { now: run.now, meta: { mode: 0o600 } });
  if (!w1) return fail(run, `Saving key "${file}" failed: No such file or directory`, 1, 'no-such-path');
  run.vfs = w1.vfs;
  const w2 = writeInto(run.vfs, `${abs}.pub`, pub, { now: run.now, meta: { mode: 0o644 } });
  if (!w2) return;
  run.vfs = w2.vfs;
  emitFs(run, { ...(w1.created ? { created: [w1.path, w2.path] } : { modified: [w1.path, w2.path] }) });
  const fpHex = sha256(blob);
  say(
    [
      `Your identification has been saved in ${shownFile}`,
      `Your public key has been saved in ${shownFile}.pub`,
      'The key fingerprint is:',
      `${fingerprintOf(blob)} ${comment}`,
      "The key's randomart image is:",
      randomart(fpHex, KEY_INFO[type].label, bits),
      '',
    ].join('\n'),
  );
}

function removeKnown(run: Run, host: string, file?: string): void {
  const abs = file !== undefined ? userPath(run, file) : sshPath(run, 'known_hosts');
  const shown = file ?? shownSsh(run, 'known_hosts');
  const text = abs === undefined ? undefined : readText(run.vfs, abs);
  if (abs === undefined || text === undefined) return fail(run, `${shown}: No such file or directory`, 255, 'no-such-path');
  const lines = splitLines(text);
  const found: number[] = [];
  const kept = lines.filter((raw, i) => {
    const names = raw.trim().split(/\s+/)[0] ?? '';
    const hit = !raw.trim().startsWith('#') && names.split(',').some((n) => n.toLowerCase() === host.toLowerCase());
    if (hit) found.push(i + 1);
    return !hit;
  });
  if (found.length === 0) {
    run.err(`Host ${host} not found in ${shown}\n`);
    return;
  }
  for (const n of found) run.out(`# Host ${host} found: line ${n}\n`);
  const w = writeInto(run.vfs, abs, kept.map((l) => `${l}\n`).join(''), { now: run.now });
  const old = writeInto(w?.vfs ?? run.vfs, `${abs}.old`, text, { now: run.now });
  if (w && old) {
    run.vfs = old.vfs;
    emitFs(run, { modified: [w.path], ...(old.created ? { created: [old.path] } : {}) });
  }
  run.out(`${shown} updated.\nOriginal contents retained as ${shown}.old\n`);
}

function findKnown(run: Run, host: string, file?: string): void {
  const abs = file !== undefined ? userPath(run, file) : sshPath(run, 'known_hosts');
  const text = abs === undefined ? undefined : readText(run.vfs, abs);
  if (text === undefined) {
    run.status = 1;
    return;
  }
  let any = false;
  splitLines(text).forEach((raw, i) => {
    const names = raw.trim().split(/\s+/)[0] ?? '';
    if (names.split(',').some((n) => n.toLowerCase() === host.toLowerCase())) {
      run.out(`# Host ${host} found: line ${i + 1} \n${raw}\n`);
      any = true;
    }
  });
  if (!any) run.status = 1;
}

// ───────────────────────────── ssh-copy-id ─────────────────────────────

export function sshCopyId(args: readonly WordToken[], run: Run): void {
  const me = '/usr/bin/ssh-copy-id';
  let idFile: string | undefined;
  let port: number | undefined;
  let force = false;
  let dest: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const v = args[i]!.value;
    if (v === '-i') {
      idFile = args[i + 1]?.value;
      i += 1;
    } else if (v.startsWith('-i') && v.length > 2) idFile = v.slice(2);
    else if (v === '-p') {
      port = Number(args[i + 1]?.value);
      i += 1;
    } else if (v === '-f') force = true;
    else if (v === '-n' || v === '-s') return run.unsupported(`ssh-copy-id ${v} is not simulated.`);
    else if (v.startsWith('-')) return fail(run, `${me}: ERROR: invalid option (${v})\nUsage: ${me} [-h|-?|-f|-n|-s|-x] [-i [identity_file]] [-p port] [-F alternative ssh_config file] [-t target_path] [[-o <ssh -o options>] ...] [user@]hostname`, 1, 'invalid-option');
    else dest = v;
  }
  if (!dest) return fail(run, `Usage: ${me} [-h|-?|-f|-n|-s|-x] [-i [identity_file]] [-p port] [-F alternative ssh_config file] [-t target_path] [[-o <ssh -o options>] ...] [user@]hostname\n\t-f: force mode -- copy keys without trying to check if they are already installed`, 1, 'usage');
  let pubAbs: string | undefined;
  let shownPub: string;
  if (idFile !== undefined) {
    const withPub = idFile.endsWith('.pub') ? idFile : `${idFile}.pub`;
    pubAbs = userPath(run, withPub);
    shownPub = withPub;
  } else {
    const found = ['id_ed25519', 'id_ecdsa', 'id_rsa'].map((n) => sshPath(run, `${n}.pub`)).find((p) => lookup(run.vfs, p));
    pubAbs = found;
    shownPub = found ?? '';
  }
  const pubText = pubAbs === undefined ? undefined : readText(run.vfs, pubAbs);
  const key = pubText === undefined ? undefined : parseKeyFile(pubText);
  if (!key || pubText?.startsWith(PRIVATE_KEY_HEADER)) {
    if (idFile !== undefined) return fail(run, `\n${me}: ERROR: failed to open ID file '${shownPub.replace(/\.pub$/, '')}': No such file or directory`, 1, 'no-such-path');
    return fail(run, `${me}: ERROR: No identities found`, 1, 'no-such-path');
  }
  run.err(`${me}: INFO: Source of key(s) to be installed: "${shownPub}"\n`);
  const target = resolveTarget(run, dest, port !== undefined ? { port } : {});
  const already = (def: RemoteHostDef) => {
    const vfs = remoteVfsOf(run, def);
    return !force && (readText(vfs!, `${remoteHome(def)}/.ssh/authorized_keys`) ?? '').includes(key.blob);
  };
  let skipped = false;
  const conn = connect(run, target, {
    skipKeyAuth: false,
    beforeAuth: () => {
      run.err(`${me}: INFO: attempting to log in with the new key(s), to filter out any that are already installed\n`);
      const d = findRemoteHost(run.world.remote, target.host) ?? run.world.remote.hosts.find((h) => h.address === resolveName(run, target.host).address);
      if (d && already(d)) {
        skipped = true;
        return;
      }
      run.err(`${me}: INFO: 1 key(s) remain to be installed -- if you are prompted now it is to install the new keys\n`);
    },
  });
  if (!conn) return;
  if (skipped) {
    run.err(`\n${me}: WARNING: All keys were skipped because they already exist on the remote system.\n\t\t(if you think this is a mistake, you may want to use -f option)\n\n`);
    return;
  }
  const vfs = remoteVfsOf(run, conn.def);
  if (!vfs) return;
  const ak = `${remoteHome(conn.def)}/.ssh/authorized_keys`;
  const w = writeInto(vfs, ak, publicLine(key), { append: true, now: run.now, meta: { mode: 0o600 } });
  if (w) storeRemoteVfs(run, conn.def, w.vfs);
  const who = target.user === run.world.identity.user && !dest.includes('@') ? target.alias : `${target.user}@${target.alias}`;
  run.out(`\nNumber of key(s) added: 1\n\nNow try logging into the machine, with:   "ssh ${port !== undefined ? `-p ${port} ` : ''}'${who}'"\nand check to make sure that only the key(s) you wanted were added.\n\n`);
}

// ───────────────────────────── scp ─────────────────────────────

interface Spec {
  readonly remote?: string;
  readonly path: string;
}

function parseSpec(text: string, windows: boolean): Spec {
  // `C:\x` is a local Windows path, not host `C`.
  if (windows && /^[a-zA-Z]:[\\/]/.test(text)) return { path: text };
  const m = /^([^:/\\]+):(.*)$/.exec(text);
  return m ? { remote: m[1] ?? '', path: m[2] ?? '' } : { path: text };
}

function sizeOf(node: VfsNode): number {
  return node.kind === 'file' ? new TextEncoder().encode(node.content).length : 0;
}

function progress(run: Run, name: string, bytes: number): void {
  if (!run.stdoutIsTerminal) return;
  run.out(`${name.padEnd(48)}100% ${String(bytes).padStart(5)}    ${(bytes / 1000 + 0.1).toFixed(1)}KB/s   00:00    \n`);
}

export function scp(args: readonly WordToken[], run: Run): void {
  let recursive = false;
  let port: number | undefined;
  let identity: string | undefined;
  const ops: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!;
    const v = a.value;
    if (a.quoted || !v.startsWith('-') || v === '-') {
      ops.push(v);
      continue;
    }
    for (let j = 1; j < v.length; j += 1) {
      const c = v[j] ?? '';
      if (c === 'P' || c === 'i' || c === 'o' || c === 'F' || c === 'l' || c === 'J' || c === 'S' || c === 'c') {
        const rest = v.slice(j + 1);
        const val = rest !== '' ? rest : args[i + 1]?.value;
        if (rest === '') i += 1;
        if (c === 'P') port = Number(val);
        if (c === 'i') identity = val;
        break;
      }
      if (c === 'r') recursive = true;
      else if ('pqvC346ABOTRsD'.includes(c)) continue;
      else return fail(run, `scp: unknown option -- ${c}\nusage: scp [-346ABCOpqRrsTv] [-c cipher] [-D sftp_server_path] [-F ssh_config]\n           [-i identity_file] [-J destination] [-l limit] [-o ssh_option]\n           [-P port] [-S program] [-X sftp_option] source ... target`, 1, 'invalid-option');
    }
  }
  if (ops.length < 2) return fail(run, 'usage: scp [-346ABCOpqRrsTv] [-c cipher] [-D sftp_server_path] [-F ssh_config]\n           [-i identity_file] [-J destination] [-l limit] [-o ssh_option]\n           [-P port] [-S program] [-X sftp_option] source ... target', 1, 'usage');
  if (isRemote(run.world)) return run.unsupported('scp from a server is not simulated: type exit, then run scp on your machine.');
  const specs = ops.map((o) => parseSpec(o, run.windows));
  const dest = specs[specs.length - 1]!;
  const sources = specs.slice(0, -1);
  const remoteHostNames = new Set(specs.filter((s) => s.remote !== undefined).map((s) => s.remote));
  if (remoteHostNames.size > 1 || (dest.remote !== undefined && sources.some((s) => s.remote !== undefined))) return run.unsupported('Copying between two servers with scp is not simulated; copy to or from your machine.');
  if (remoteHostNames.size === 0) return localCopy(run, sources.map((s) => s.path), dest.path, recursive);
  const remoteName = [...remoteHostNames][0] ?? '';
  const target = resolveTarget(run, remoteName, { ...(port !== undefined ? { port } : {}), ...(identity !== undefined ? { identity } : {}) });
  const conn = connect(run, target, { tool: 'scp' });
  if (!conn) {
    if (run.status === 255 && !run.events.some((e) => e.type === 'error' && /Host key verification|Permission denied/.test(e.message))) run.err('scp: Connection closed\n');
    return;
  }
  let vfs = remoteVfsOf(run, conn.def);
  if (!vfs) return;
  let status = 0;
  if (dest.remote !== undefined) {
    // Upload.
    const destAbs = remotePath(conn.def, vfs, dest.path);
    const destNode = lookup(vfs, destAbs)?.node;
    for (const s of sources) {
      const hit = run.find(s.path);
      const node = hit?.found?.node;
      if (!node) {
        run.err(`scp: stat local "${s.path}": No such file or directory\n`);
        status = 255;
        continue;
      }
      if (node.kind === 'dir' && !recursive) {
        run.err(`scp: local "${s.path}" is not a regular file\nscp: failed to upload file ${s.path} to ${dest.path || '~'}\n`);
        status = 255;
        continue;
      }
      const name = baseName(hit!.found!.canonicalPath, run.vfs.style);
      const into = destNode?.kind === 'dir' ? joinPath(destAbs, name, 'posix') : destAbs;
      if (!lookup(vfs, parentPath(into, 'posix'))) {
        run.err(`scp: dest open "${dest.path}": No such file or directory\nscp: failed to upload ${node.kind === 'dir' ? 'directory' : 'file'} ${s.path} to ${dest.path}\n`);
        status = 255;
        continue;
      }
      const copy = cloneNode(node, { meta: () => ({ mtime: run.now }) });
      const put = putNode(vfs, into, copy);
      if (!put.ok) {
        status = 255;
        continue;
      }
      vfs = put.vfs;
      if (node.kind === 'file') progress(run, name, sizeOf(node));
      else for (const f of walk(node)) progress(run, f.name, sizeOf(f));
    }
    storeRemoteVfs(run, conn.def, vfs);
  } else {
    // Download.
    const destAbs = run.resolve(dest.path);
    if (destAbs === undefined) return fail(run, `scp: ${dest.path}: No such file or directory`, 1, 'no-such-path');
    const destNode = lookup(run.vfs, destAbs)?.node;
    for (const s of sources) {
      const srcAbs = remotePath(conn.def, vfs, s.path);
      const node = lookup(vfs, srcAbs)?.node;
      if (!node) {
        run.err(`scp: ${srcAbs}: No such file or directory\n`);
        status = 255;
        continue;
      }
      if (node.kind === 'dir' && !recursive) {
        run.err(`scp: download ${srcAbs}: not a regular file\n`);
        status = 255;
        continue;
      }
      const name = baseName(srcAbs, 'posix');
      const into = destNode?.kind === 'dir' ? joinPath(destAbs, name, run.vfs.style) : destAbs;
      if (!lookup(run.vfs, parentPath(into, run.vfs.style))) {
        run.err(`scp: open local "${dest.path}": No such file or directory\n`);
        status = 255;
        continue;
      }
      const existed = lookup(run.vfs, into) !== undefined;
      const put = putNode(run.vfs, into, cloneNode(node, { meta: () => ({ mtime: run.now }) }));
      if (!put.ok) continue;
      run.vfs = put.vfs;
      emitFs(run, existed ? { modified: [into] } : { created: [into] });
      if (node.kind === 'file') progress(run, name, sizeOf(node));
      else for (const f of walk(node)) progress(run, f.name, sizeOf(f));
    }
  }
  run.status = status;
}

function walk(node: VfsNode): VfsNode[] {
  if (node.kind !== 'dir') return [node];
  return node.children.flatMap(walk);
}

/** scp without any `host:` operand is a plain local copy (the classic missing-colon slip). */
function localCopy(run: Run, sources: readonly string[], dest: string, recursive: boolean): void {
  const destAbs = run.resolve(dest);
  if (destAbs === undefined) return;
  const destNode = lookup(run.vfs, destAbs)?.node;
  for (const s of sources) {
    const hit = run.find(s);
    const node = hit?.found?.node;
    if (!node) {
      fail(run, `${run.windows ? 'CreateFile' : 'cp'}: ${s}: No such file or directory`, 1, 'no-such-path');
      continue;
    }
    if (node.kind === 'dir' && !recursive) {
      fail(run, `cp: -r not specified; omitting directory '${s}'`, 1, 'omitted-directory');
      continue;
    }
    const into = destNode?.kind === 'dir' ? joinPath(destAbs, baseName(hit!.found!.canonicalPath, run.vfs.style), run.vfs.style) : destAbs;
    if (node.kind === 'file') {
      writeLocal(run, into, node.content);
      continue;
    }
    const put = putNode(run.vfs, into, cloneNode(node));
    if (put.ok) {
      run.vfs = put.vfs;
      emitFs(run, { created: [into] });
    }
  }
}
