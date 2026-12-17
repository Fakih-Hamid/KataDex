import { describe, expect, it } from 'vitest';
import { FIXTURES, buildFixtureVfs, getFixture } from '../fixtures.ts';
import { sha256 } from '../sha256.ts';
import { createSession } from '../session.ts';
import { lookup } from '../vfs.ts';
import { collectEntries, extractArchive, readArchive, serializeArchive } from './archive.ts';
import { findContainer, pullImage, removeContainer, setContainerStatus } from './containers.ts';
import { createWorld } from './defaults.ts';
import { createEnv, getVar, newSessionEnv, pathEntries, persistUserVar, setVar, unsetVar } from './env.ts';
import { cloneRepo, commitIndex, gitStatus, headHash, push, stagePaths } from './git.ts';
import { dnsQuery, httpRequest, isPortOpen, resolveHost, reverseLookup } from './net.ts';
import { findPackage, installPackage, removePackage } from './packages.ts';
import { addJob, findByName, parseSignal, signalProcess, spawnProcess } from './procs.ts';
import { connectRemote, disconnectRemote, findRemoteHost, remotePrompt } from './remote.ts';
import { findUnit, journalFor, startUnit, stopUnit } from './services.ts';
import { duKb, filesystemUsage, humanSize, osFor } from './system.ts';

const linux = () => createSession('linux-bash', 'files-lab', { cwd: '~' });
const win = () => createSession('windows-pwsh', 'files-lab', { cwd: '~' });

describe('fixtures', () => {
  it('every fixture validates and builds on every profile', () => {
    for (const f of Object.values(FIXTURES)) {
      for (const p of ['linux-bash', 'macos-zsh', 'windows-cmd', 'windows-pwsh'] as const) expect(() => buildFixtureVfs(p, f.id)).not.toThrow();
    }
    expect(getFixture('files-links').links).toEqual({ current: 'projects/old-site' });
  });
});

describe('sha256', () => {
  it('matches the standard test vectors', () => {
    expect(sha256('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256('é')).toBe(sha256('\u00e9'));
  });
});

describe('env slice', () => {
  it('sets, exports, unsets and persists variables per platform', () => {
    let env = createEnv('linux-bash');
    expect(getVar(env, 'HOME', false)?.value).toBe('/home/user');
    env = setVar(env, 'GREETING', 'hi', { exported: true, caseInsensitive: false });
    expect(getVar(env, 'GREETING', false)).toMatchObject({ value: 'hi', exported: true });
    expect(getVar(unsetVar(env, 'GREETING', false), 'GREETING', false)).toBeUndefined();
    expect(getVar(newSessionEnv('linux-bash', env), 'GREETING', false)).toBeUndefined();
    let wenv = createEnv('windows-pwsh');
    expect(getVar(wenv, 'userprofile', true)?.value).toBe('C:\\Users\\user');
    wenv = persistUserVar(wenv, 'EDITOR', 'notepad');
    expect(getVar(newSessionEnv('windows-pwsh', wenv), 'EDITOR', true)?.value).toBe('notepad');
    expect(pathEntries('/usr/bin:/bin', 'linux-bash')).toEqual(['/usr/bin', '/bin']);
    expect(pathEntries('C:\\A;C:\\B', 'windows-cmd')).toEqual(['C:\\A', 'C:\\B']);
  });
});

describe('process slice', () => {
  it('finds, signals and cleans up processes deterministically', () => {
    const s = linux();
    const procs = s.world.procs;
    expect(findByName(procs, 'nginx').map((p) => p.pid)).toEqual([812, 813]);
    expect(parseSignal('-9')).toBe('KILL');
    expect(parseSignal('SIGTERM')).toBe('TERM');
    const term = signalProcess(procs, s.vfs, 2210, 'TERM', 'user');
    expect(term.outcome).toBe('terminated');
    expect(term.procs.processes.some((p) => p.pid === 2210)).toBe(false);
    expect(signalProcess(procs, s.vfs, 812, 'TERM', 'user').outcome).toBe('not-permitted');
    expect(signalProcess(procs, s.vfs, 9999, 'TERM', 'user').outcome).toBe('no-such-process');
    const spawned = spawnProcess(procs, { name: 'sleep', command: 'sleep 100', user: 'user', start: '09:00' });
    expect(spawned.process.pid).toBe(4242);
    const job = addJob(spawned.procs, spawned.process.pid, 'sleep 100', 'running');
    expect(job.job.id).toBe(1);
    const stopped = signalProcess(job.procs, s.vfs, 4242, 'STOP', 'user');
    expect(stopped.outcome).toBe('stopped');
  });
});

describe('services slice', () => {
  it('starts and stops units and logs to the journal', () => {
    const s = linux();
    expect(findUnit(s.world.services, 'nginx')?.active).toBe('active');
    expect(findUnit(s.world.services, 'backup.service')?.active).toBe('failed');
    const started = startUnit(s.world, 'postgresql');
    expect(started?.unit.active).toBe('active');
    expect(started?.journal.length).toBeGreaterThan(0);
    const stopped = stopUnit({ ...s.world, services: started!.services, procs: started!.procs }, 'postgresql');
    expect(stopped?.unit.active).toBe('inactive');
    expect(journalFor(s.world.services, 'backup.service').length).toBeGreaterThan(0);
  });
});

describe('system slice', () => {
  it('reports disk usage from the VFS and OS facts per platform', () => {
    const s = linux();
    expect(duKb(s.vfs, '/home/user/build')).toBeGreaterThan(0);
    expect(filesystemUsage(s.world.system, s.vfs).some((f) => f.fs.mount === '/')).toBe(true);
    expect(humanSize(1024)).toBe('1.0M');
    expect(osFor(s.world.system, 'linux').prettyName).toContain('Ubuntu');
  });
});

describe('network slice', () => {
  it('resolves names from hosts then DNS and serves fixture HTTP', () => {
    const s = linux();
    expect(resolveHost(s.world.net, s.vfs, 'lab.example')).toMatchObject({ address: '203.0.113.10' });
    expect(resolveHost(s.world.net, s.vfs, 'nowhere.invalid').address).toBeNull();
    expect(dnsQuery(s.world.net, 'lab.example', 'MX').length).toBe(1);
    expect(reverseLookup(s.world.net, '203.0.113.10').length).toBeGreaterThan(0);
    expect(isPortOpen(s.world.net, '203.0.113.10', 443)).toBe(true);
    expect(isPortOpen(s.world.net, '203.0.113.10', 25)).toBe(false);
    const direct = httpRequest(s.world.net, s.vfs, 'http://lab.example/');
    expect(direct.ok && direct.hops[0]?.response.status).toBe(301);
    const followed = httpRequest(s.world.net, s.vfs, 'http://lab.example/', { followRedirects: true });
    expect(followed.ok && followed.hops[followed.hops.length - 1]?.response.status).toBe(200);
    for (const addr of JSON.stringify(s.world.net).match(/\b\d{1,3}(\.\d{1,3}){3}\b/g) ?? []) {
      expect(/^(192\.0\.2|198\.51\.100|203\.0\.113)\.|^127\.|^0\.0\.0\.0$|^255\./.test(addr), addr).toBe(true);
    }
  });
});

describe('git slice', () => {
  it('clones, stages, commits and pushes with deterministic hashes', () => {
    const s = linux();
    const url = s.world.git.servers[0]!.url;
    const cloned = cloneRepo(s.world.git.servers, s.vfs, url, '/home/user/site', { name: 'user', email: 'user@lab.example' });
    expect(cloned).toBeDefined();
    const { repo, vfs } = cloned!;
    expect(gitStatus(repo, vfs).clean).toBe(true);
    const r = cloneRepo(s.world.git.servers, s.vfs, url, '/home/user/site', { name: 'user', email: 'user@lab.example' });
    expect(headHash(r!.repo)).toBe(headHash(repo));
    const staged = stagePaths(repo, vfs, ['.']);
    expect(staged.unmatched).toEqual([]);
    expect(commitIndex(staged.repo, 'nothing', '2025-06-15 09:00:00')).toMatchObject({ ok: false, reason: 'nothing-to-commit' });
    expect(push(repo, 'origin', 'main')).toMatchObject({ ok: false, reason: 'up-to-date' });
  });
});

describe('packages slice', () => {
  it('installs with dependencies and removes', () => {
    const s = linux();
    const pkgs = s.world.packages;
    const candidate = pkgs.catalog.find((p) => p.manager === 'apt' && !p.installed);
    expect(candidate).toBeDefined();
    const installed = installPackage(pkgs, 'apt', candidate!.name);
    expect(installed?.installed).toContain(candidate!.name);
    expect(findPackage(installed!.pkgs, 'apt', candidate!.name)?.installed).toBe(true);
    expect(findPackage(removePackage(installed!.pkgs, 'apt', candidate!.name)!, 'apt', candidate!.name)?.installed).toBe(false);
  });
});

describe('containers slice', () => {
  it('tracks container states and pulls images from the fixture registry', () => {
    const c = linux().world.containers;
    expect(findContainer(c, 'web')?.status).toBe('running');
    expect(findContainer(setContainerStatus(c, 'web', 'exited', 0)!, 'web')?.status).toBe('exited');
    expect(findContainer(removeContainer(c, 'old-job')!, 'old-job')).toBeUndefined();
    expect(pullImage(c, 'does-not-exist:1')).toBeUndefined();
  });
});

describe('archive slice', () => {
  it('round-trips a tree through an archive', () => {
    const s = linux();
    const { entries, missing } = collectEntries(s.vfs, '/home/user', ['build']);
    expect(missing).toEqual([]);
    expect(entries.map((e) => e.path)).toContain('build/maps/app.js.map');
    const text = serializeArchive({ format: 'tar.gz', entries });
    expect(readArchive(text)?.entries.length).toBe(entries.length);
    const out = extractArchive(s.vfs, readArchive(text)!, '/home/user/restore');
    expect(lookup(out.vfs, '/home/user/restore/build/app.css')).toBeDefined();
  });
});

describe('remote slice', () => {
  it('connects and disconnects, restoring the local context', () => {
    const s = linux();
    const host = findRemoteHost(s.world.remote, 'lab.example');
    expect(host).toBeDefined();
    const ctx = connectRemote({ vfs: s.vfs, cwd: s.cwd, prevCwd: s.prevCwd, world: s.world }, host!, s.vfs.timestamp);
    expect(ctx.world.remote.current).toBe('lab.example');
    expect(remotePrompt(ctx.world, ctx.cwd, ctx.vfs.home)).toMatch(/^user@lab:~\$ $/);
    const back = disconnectRemote(ctx);
    expect(back?.ctx.cwd).toBe(s.cwd);
    expect(back?.ctx.world.remote.current).toBe('local');
  });

  it('world defaults are deterministic and Windows-specific where needed', () => {
    expect(createWorld('windows-pwsh', win().vfs)).toEqual(createWorld('windows-pwsh', win().vfs));
    expect(win().world.identity.user).toBe('user');
  });
});
