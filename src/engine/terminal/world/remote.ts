/**
 * Remote hosts: `ssh user@lab.example` opens a nested session on another machine with its own VFS and
 * prompt; `exit` returns. The remote side is always Linux / bash (the fixtures' servers). Each host's VFS
 * persists between connections inside the world, so `scp` results and edits stay.
 */
import { PROFILE_FS } from '../fixture-rules.ts';
import type { FixtureTimestamp, Vfs } from '../types.ts';
import { buildVfs } from '../vfs.ts';
import { createEnv, setVar } from './env.ts';
import type { RemoteHostDef, RemoteSlice, World } from './types.ts';

export const LOCAL_HOST = 'local';

/** Mutable-free view of the parts of a shell that a connection swaps. */
export interface ShellContext {
  readonly vfs: Vfs;
  readonly cwd: string;
  readonly prevCwd: string | null;
  readonly world: World;
}

export function findRemoteHost(remote: RemoteSlice, name: string): RemoteHostDef | undefined {
  const n = name.toLowerCase();
  return remote.hosts.find((h) => h.name.toLowerCase() === n || h.address === name || h.shortName.toLowerCase() === n);
}

export function isRemote(world: World): boolean {
  return world.remote.stack.length > 0;
}

/** The VFS of a host: the live one when the shell is on it, otherwise the stored or freshly built one. */
export function hostVfs(ctx: ShellContext, host: string, timestamp: FixtureTimestamp): Vfs | undefined {
  if (host === ctx.world.remote.current) return ctx.vfs;
  if (host === LOCAL_HOST) return ctx.world.remote.stack[0]?.vfs;
  const stored = ctx.world.remote.vfsByHost[host];
  if (stored) return stored;
  const def = findRemoteHost(ctx.world.remote, host);
  if (!def) return undefined;
  const rules = PROFILE_FS['linux-bash'];
  // Keys starting with `/` are absolute system paths on the server (`/srv/`, `/etc/motd`).
  const home: Record<string, string | null> = {};
  const absolute: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(def.entries)) (k.startsWith('/') ? absolute : home)[k] = v;
  return buildVfs({ ...rules, home: `/home/${def.user}`, timestamp, entries: home, ...(Object.keys(absolute).length > 0 ? { absolute } : {}) });
}

/** Store a host's VFS after a change made from elsewhere (scp). */
export function withHostVfs(ctx: ShellContext, host: string, vfs: Vfs): ShellContext {
  if (host === ctx.world.remote.current) return { ...ctx, vfs };
  if (host === LOCAL_HOST) {
    const [first, ...rest] = ctx.world.remote.stack;
    if (!first) return { ...ctx, vfs };
    return { ...ctx, world: { ...ctx.world, remote: { ...ctx.world.remote, stack: [{ ...first, vfs }, ...rest] } } };
  }
  return { ...ctx, world: { ...ctx.world, remote: { ...ctx.world.remote, vfsByHost: { ...ctx.world.remote.vfsByHost, [host]: vfs } } } };
}

/** Switch the shell onto `host`. The caller prints the banner and handles the host-key question. */
export function connectRemote(ctx: ShellContext, host: RemoteHostDef, timestamp: FixtureTimestamp): ShellContext {
  const vfs = hostVfs(ctx, host.name, timestamp);
  if (!vfs) return ctx;
  const saved = { host: ctx.world.remote.current, vfs: ctx.vfs, cwd: ctx.cwd, prevCwd: ctx.prevCwd, env: ctx.world.env };
  const env = setVar(createEnv('linux-bash'), 'HOSTNAME', host.shortName, { exported: false, caseInsensitive: false });
  return {
    vfs,
    cwd: vfs.home,
    prevCwd: null,
    world: { ...ctx.world, env, remote: { ...ctx.world.remote, stack: [...ctx.world.remote.stack, saved], current: host.name } },
  };
}

/** `exit` on a remote host: store its VFS and restore the previous context. */
export function disconnectRemote(ctx: ShellContext): { ctx: ShellContext; host: string } | undefined {
  const stack = ctx.world.remote.stack;
  const saved = stack[stack.length - 1];
  if (!saved) return undefined;
  const host = ctx.world.remote.current;
  const remote: RemoteSlice = { ...ctx.world.remote, vfsByHost: { ...ctx.world.remote.vfsByHost, [host]: ctx.vfs }, stack: stack.slice(0, -1), current: saved.host };
  return { ctx: { vfs: saved.vfs, cwd: saved.cwd, prevCwd: saved.prevCwd, world: { ...ctx.world, env: saved.env, remote } }, host };
}

/** `user@lab:~$ ` — bash default Debian-style prompt on the remote host. */
export function remotePrompt(world: World, cwd: string, home: string): string {
  const def = findRemoteHost(world.remote, world.remote.current);
  const shortCwd = cwd === home ? '~' : cwd.startsWith(`${home}/`) ? `~${cwd.slice(home.length)}` : cwd;
  return `${def?.user ?? 'user'}@${def?.shortName ?? world.remote.current}:${shortCwd}$ `;
}

/** The VFS of `host` as stored in a finished state (after `exit`), or the live one while connected. */
export function storedHostVfs(world: World, liveVfs: Vfs, host: string, timestamp: FixtureTimestamp): Vfs | undefined {
  if (world.remote.current === host) return liveVfs;
  return world.remote.vfsByHost[host] ?? hostVfs({ vfs: liveVfs, cwd: '', prevCwd: null, world }, host, timestamp);
}

/** The learner's own machine VFS (the bottom of the stack while connected). */
export function localVfs(world: World, liveVfs: Vfs): Vfs {
  return world.remote.stack[0]?.vfs ?? liveVfs;
}
