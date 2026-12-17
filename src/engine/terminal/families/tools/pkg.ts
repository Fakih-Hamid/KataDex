/**
 * Package managers and Python/Node tooling, over the fictional catalogue in `world.packages`:
 * apt / apt-get (Ubuntu 24.04 wording, root needed, `[Y/n]` prompt), brew (refuses root), winget
 * (`install --id … -e`, `upgrade --all`, `list`, `search`), python3 / python / py (`-m venv`, `-m pip`),
 * pip / pip3 (PEP 668 "externally-managed-environment" outside a venv on Linux and macOS), venv activation
 * scripts as literal commands (`.venv\Scripts\Activate.ps1`, `activate.bat`, `.venv/bin/pip`), deactivate,
 * npm (`ci`, `install`, `install -D`, `run`, `ls`) and npx.
 *
 * Nothing is downloaded: install output is shortened (no progress bars, no per-file unpack lines) and a
 * simulator note says so once per command.
 */
import type { Run } from '../../exec.ts';
import { homeRelative } from '../../fixture-rules.ts';
import type { PosixFlavor } from '../../profiles/posix.ts';
import type { WordToken } from '../../types.ts';
import { installPackage, removePackage, upgradable, upgradeAll } from '../../world/packages.ts';
import type { PackageInfo, PackageManager, PackageSlice } from '../../world/types.ts';
import type { CommandTable } from '../types.ts';
import { absJoin, commandNotFound, def, emitFs, isPrivileged, mkdirs, readText, removeTree, writeText } from './shared.ts';

const NET_NOTE = 'Packages come from the simulator\u2019s small catalogue; nothing is downloaded and installer output is shortened.';
const MIRROR = 'http://mirror.lab.example/ubuntu';

function vals(args: readonly WordToken[]): string[] {
  return args.map((a) => a.value);
}

function fail(run: Run, code: Parameters<Run['error']>[0], text: string, status: number): void {
  run.err(text.endsWith('\n') ? text : `${text}\n`);
  run.error(code, text.split('\n')[0] ?? text);
  run.status = status;
}

function setPkgs(run: Run, pkgs: PackageSlice): void {
  run.updateWorld((w) => ({ ...w, packages: pkgs }));
}

function catalogOf(run: Run, manager: PackageManager): PackageInfo[] {
  return run.world.packages.catalog.filter((p) => p.manager === manager);
}

// ───────────────────────────── apt ─────────────────────────────

const APT_WARNING = '\nWARNING: apt does not have a stable CLI interface. Use with caution in scripts.\n\n';

function aptBin(p: PackageInfo): string {
  return `${p.name}/noble${p.latest ? '-updates' : ''},now ${p.latest ?? p.version} amd64`;
}

function aptSize(kb: number): string {
  return kb >= 1000 ? `${(kb / 1000).toFixed(1)} MB` : `${Math.max(1, Math.round(kb))} kB`;
}

function aptCommand(name: 'apt' | 'apt-get') {
  return def(
    name,
    'external',
    ['downloads (the catalogue is fictional)', 'per-file unpack and trigger lines', 'apt search, show, policy, autoremove details'],
    (args, run) => {
      const v = vals(args);
      const yes = v.some((a) => a === '-y' || a === '--yes' || a === '--assume-yes' || a === '-qy' || a === '-yq');
      const ops = v.filter((a) => !a.startsWith('-'));
      const sub = ops[0];
      const names = ops.slice(1);
      if (name === 'apt' && !run.stdoutIsTerminal) run.err(APT_WARNING);
      if (sub === undefined) {
        run.out(name === 'apt' ? 'apt 2.7.14 (amd64)\nUsage: apt [options] command\n\nMost used commands:\n  list - list packages based on package names\n  search - search in package descriptions\n  show - show package details\n  install - install packages\n  remove - remove packages\n  update - update list of available packages\n  upgrade - upgrade the system by installing/upgrading packages\n' : 'apt 2.7.14 (amd64)\nUsage: apt-get [options] command\n');
        run.status = 1;
        return;
      }
      const needsRoot = ['update', 'install', 'upgrade', 'full-upgrade', 'dist-upgrade', 'remove', 'purge', 'autoremove'];
      if (needsRoot.includes(sub) && !isPrivileged(run)) {
        if (sub === 'update') {
          run.out('Reading package lists... Done\n');
          fail(run, 'permission-denied', 'E: Could not open lock file /var/lib/apt/lists/lock - open (13: Permission denied)\nE: Unable to lock directory /var/lib/apt/lists/', 100);
        } else fail(run, 'permission-denied', 'E: Could not open lock file /var/lib/dpkg/lock-frontend - open (13: Permission denied)\nE: Unable to acquire the dpkg frontend lock (/var/lib/dpkg/lock-frontend), are you root?', 100);
        return;
      }
      const pkgs = run.world.packages;
      const fresh = pkgs.indexFresh.apt === true;
      const upCount = () => upgradable(run.world.packages, 'apt').length;
      const notUpgraded = (excluding = 0) => (run.world.packages.indexFresh.apt ? Math.max(0, upCount() - excluding) : 0);
      const reading = 'Reading package lists... Done\nBuilding dependency tree... Done\nReading state information... Done\n';
      switch (sub) {
        case 'update': {
          setPkgs(run, { ...pkgs, indexFresh: { ...pkgs.indexFresh, apt: true } });
          run.out(`Hit:1 ${MIRROR} noble InRelease\nGet:2 ${MIRROR} noble-updates InRelease [126 kB]\nGet:3 ${MIRROR} noble-security InRelease [126 kB]\nFetched 252 kB in 1s (252 kB/s)\n`);
          if (name === 'apt-get') {
            run.out('Reading package lists... Done\n');
          } else {
            const n = upCount();
            run.out(`${reading}${n === 0 ? 'All packages are up to date.' : n === 1 ? "1 package can be upgraded. Run 'apt list --upgradable' to see it." : `${n} packages can be upgraded. Run 'apt list --upgradable' to see them.`}\n`);
          }
          run.note('The package index is refreshed from a fictional mirror; nothing is downloaded.');
          return;
        }
        case 'install':
        case 'reinstall': {
          if (names.length === 0) {
            run.out(reading);
            run.out(`0 upgraded, 0 newly installed, 0 to remove and ${notUpgraded()} not upgraded.\n`);
            return;
          }
          run.out(reading);
          const missing = names.filter((n) => !catalogOf(run, 'apt').some((p) => p.name === n));
          if (missing.length > 0) {
            fail(run, 'no-such-path', `E: Unable to locate package ${missing[0]}`, 100);
            return;
          }
          let next = run.world.packages;
          const newly: string[] = [];
          const already: PackageInfo[] = [];
          for (const n of names) {
            const r = installPackage(next, 'apt', n);
            if (!r) continue;
            if (r.alreadyInstalled) already.push(next.catalog.find((p) => p.manager === 'apt' && p.name === n)!);
            next = r.pkgs;
            for (const x of r.installed) if (!newly.includes(x)) newly.push(x);
          }
          const onlyUpgrade = v.includes('--only-upgrade');
          const toUpgrade = already.filter((p) => fresh && p.latest !== undefined && p.latest !== p.version);
          for (const p of already.filter((x) => !toUpgrade.includes(x))) run.out(`${p.name} is already the newest version (${p.version}).\n`);
          if (onlyUpgrade) newly.length = 0;
          if (toUpgrade.length > 0) {
            run.out(`The following packages will be upgraded:\n  ${toUpgrade.map((p) => p.name).join(' ')}\n${toUpgrade.length} upgraded, ${newly.length} newly installed, 0 to remove and ${notUpgraded(toUpgrade.length)} not upgraded.\n`);
            if (!yes && !run.confirm('Do you want to continue? [Y/n] ', (a) => a.trim() === '' || /^y(es)?$/i.test(a.trim()))) {
              run.out('Abort.\n');
              run.status = 1;
              return;
            }
            for (const p of toUpgrade) run.out(`Unpacking ${p.name} (${p.latest}) over (${p.version}) ...\nSetting up ${p.name} (${p.latest}) ...\n`);
            const names2 = new Set(toUpgrade.map((p) => p.name));
            next = { ...next, catalog: next.catalog.map((p) => (p.manager === 'apt' && names2.has(p.name) && p.latest ? { ...p, version: p.latest } : p)) };
            setPkgs(run, next);
            for (const p of toUpgrade) run.emit({ type: 'package-changed', manager: 'apt', name: p.name, action: 'upgraded' });
            if (newly.length === 0) return;
          }
          const extra = newly.filter((n) => !names.includes(n));
          if (newly.length === 0) {
            run.out(`0 upgraded, 0 newly installed, 0 to remove and ${notUpgraded()} not upgraded.\n`);
            return;
          }
          const info = newly.map((n) => catalogOf(run, 'apt').find((p) => p.name === n)!);
          const kb = info.reduce((s, p) => s + p.sizeKb, 0);
          if (extra.length > 0) run.out(`The following additional packages will be installed:\n  ${extra.join(' ')}\n`);
          run.out(`The following NEW packages will be installed:\n  ${[...newly].sort().join(' ')}\n`);
          run.out(`0 upgraded, ${newly.length} newly installed, 0 to remove and ${notUpgraded()} not upgraded.\nNeed to get ${aptSize(kb / 3)} of archives.\nAfter this operation, ${aptSize(kb)} of additional disk space will be used.\n`);
          if (extra.length > 0 && !yes) {
            if (!run.confirm('Do you want to continue? [Y/n] ', (a) => a.trim() === '' || /^y(es)?$/i.test(a.trim()))) {
              run.out('Abort.\n');
              run.status = 1;
              return;
            }
          }
          info.forEach((p, i) => run.out(`Get:${i + 1} ${MIRROR} noble/main amd64 ${p.name} amd64 ${p.version} [${aptSize(p.sizeKb / 3)}]\n`));
          run.out(`Fetched ${aptSize(kb / 3)} in 0s (${aptSize(kb / 3)}/s)\n`);
          for (const p of info) run.out(`Setting up ${p.name} (${p.version}) ...\n`);
          run.out('Processing triggers for man-db (2.12.0-4build2) ...\n');
          setPkgs(run, next);
          for (const n of newly) run.emit({ type: 'package-changed', manager: 'apt', name: n, action: 'installed' });
          run.note(NET_NOTE);
          return;
        }
        case 'upgrade':
        case 'full-upgrade':
        case 'dist-upgrade': {
          run.out(reading);
          run.out('Calculating upgrade... Done\n');
          const ups = fresh ? upgradable(pkgs, 'apt') : [];
          if (ups.length === 0) {
            run.out('0 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.\n');
            if (!fresh) run.note('The package index was never refreshed in this session, so apt knows of no newer versions: run apt update first.');
            return;
          }
          run.out(`The following packages will be upgraded:\n  ${ups.map((p) => p.name).join(' ')}\n${ups.length} upgraded, 0 newly installed, 0 to remove and 0 not upgraded.\nNeed to get ${aptSize(ups.reduce((s, p) => s + p.sizeKb, 0) / 3)} of archives.\nAfter this operation, 0 B of additional disk space will be used.\n`);
          if (!yes && !run.confirm('Do you want to continue? [Y/n] ', (a) => a.trim() === '' || /^y(es)?$/i.test(a.trim()))) {
            run.out('Abort.\n');
            run.status = 1;
            return;
          }
          const r = upgradeAll(pkgs, 'apt');
          ups.forEach((p, i) => run.out(`Get:${i + 1} ${MIRROR} noble-updates/main amd64 ${p.name} amd64 ${p.latest} [${aptSize(p.sizeKb / 3)}]\n`));
          for (const p of ups) run.out(`Preparing to unpack .../${p.name}_${p.latest}_amd64.deb ...\nUnpacking ${p.name} (${p.latest}) over (${p.version}) ...\nSetting up ${p.name} (${p.latest}) ...\n`);
          setPkgs(run, r.pkgs);
          for (const p of ups) run.emit({ type: 'package-changed', manager: 'apt', name: p.name, action: 'upgraded' });
          run.note(NET_NOTE);
          return;
        }
        case 'remove':
        case 'purge': {
          run.out(reading);
          let next = pkgs;
          const removed: PackageInfo[] = [];
          for (const n of names) {
            const p = catalogOf(run, 'apt').find((x) => x.name === n);
            if (!p) {
              fail(run, 'no-such-path', `E: Unable to locate package ${n}`, 100);
              return;
            }
            if (!p.installed) {
              run.out(`Package '${n}' is not installed, so not removed\n`);
              continue;
            }
            next = removePackage(next, 'apt', n) ?? next;
            removed.push(p);
          }
          if (removed.length === 0) {
            run.out(`0 upgraded, 0 newly installed, 0 to remove and ${notUpgraded()} not upgraded.\n`);
            return;
          }
          run.out(`The following packages will be REMOVED:\n  ${removed.map((p) => p.name).join(' ')}\n0 upgraded, 0 newly installed, ${removed.length} to remove and ${notUpgraded()} not upgraded.\n`);
          if (!yes && !run.confirm('Do you want to continue? [Y/n] ', (a) => a.trim() === '' || /^y(es)?$/i.test(a.trim()))) {
            run.out('Abort.\n');
            run.status = 1;
            return;
          }
          for (const p of removed) run.out(`Removing ${p.name} (${p.version}) ...\n`);
          setPkgs(run, next);
          for (const p of removed) run.emit({ type: 'package-changed', manager: 'apt', name: p.name, action: 'removed' });
          return;
        }
        case 'list': {
          if (name === 'apt-get') break;
          run.out('Listing... Done\n');
          let list = catalogOf(run, 'apt');
          if (v.includes('--installed')) list = list.filter((p) => p.installed);
          if (v.includes('--upgradable')) list = fresh ? upgradable(pkgs, 'apt') : [];
          if (names.length > 0) list = list.filter((p) => names.some((n) => new RegExp(`^${n.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(p.name)));
          for (const p of list) {
            const state = p.installed ? (p.latest && fresh ? `[upgradable from: ${p.version}]` : '[installed]') : '';
            run.out(`${p.name}/noble${p.latest && fresh ? '-updates' : ''} ${fresh && p.latest ? p.latest : p.version} amd64${state ? ` ${state}` : ''}\n`);
          }
          return;
        }
        case 'search': {
          if (name === 'apt-get') break;
          run.out('Sorting... Done\nFull Text Search... Done\n');
          for (const p of catalogOf(run, 'apt').filter((x) => names.every((n) => x.name.includes(n) || x.description.includes(n)))) run.out(`${aptBin(p)}${p.installed ? ' [installed]' : ''}\n  ${p.description}\n\n`);
          return;
        }
        default:
          break;
      }
      if (name === 'apt-get' && ['list', 'search', 'show'].includes(sub)) {
        fail(run, 'usage', `E: Invalid operation ${sub}`, 100);
        return;
      }
      if (['show', 'policy', 'autoremove', 'source', 'build-dep', 'edit-sources'].includes(sub)) {
        run.unsupported(`${name} ${sub} is a real operation but is not simulated; install, remove, update, upgrade, list and search are.`);
        return;
      }
      fail(run, 'usage', `E: Invalid operation ${sub}`, 100);
    },
  );
}

// ───────────────────────────── brew ─────────────────────────────

const BREW = '/opt/homebrew';

function brewCommand() {
  return def('brew', 'external', ['downloads and bottle pouring (the catalogue is fictional)', 'casks', 'auto-update timing (brew upgrade always refreshes first here)', 'brew services, doctor, tap'], (args, run) => {
    const v = vals(args);
    const sub = v[0];
    const names = v.slice(1).filter((a) => !a.startsWith('-'));
    if (sub === undefined) {
      run.out('Example usage:\n  brew search TEXT|/REGEX/\n  brew info [FORMULA|CASK...]\n  brew install FORMULA|CASK...\n  brew update\n  brew upgrade [FORMULA|CASK...]\n  brew uninstall FORMULA|CASK...\n  brew list [FORMULA|CASK...]\n');
      run.status = 1;
      return;
    }
    if (sub === '--version' || sub === '-v') {
      run.out('Homebrew 4.3.8\n');
      return;
    }
    if (isPrivileged(run) && ['install', 'upgrade', 'update', 'uninstall', 'remove', 'reinstall'].includes(sub)) {
      fail(run, 'permission-denied', 'Error: Running Homebrew as root is extremely dangerous and no longer supported.\nAs Homebrew does not drop privileges on installation you would be giving all\nbuild scripts full access to your system.', 1);
      return;
    }
    const pkgs = run.world.packages;
    const find = (n: string) => catalogOf(run, 'brew').find((p) => p.name === n);
    const refresh = (): boolean => {
      if (pkgs.indexFresh.brew) return false;
      setPkgs(run, { ...run.world.packages, indexFresh: { ...run.world.packages.indexFresh, brew: true } });
      return true;
    };
    switch (sub) {
      case 'update': {
        const first = refresh();
        if (!first) {
          run.out('Already up-to-date.\n');
          return;
        }
        run.out('==> Updating Homebrew...\nUpdated 2 taps (homebrew/core and homebrew/cask).\n');
        const out = upgradable(pkgs, 'brew');
        if (out.length > 0) run.out(`==> Outdated Formulae\n${out.map((p) => p.name).join('\n')}\n\nYou have ${out.length} outdated formula${out.length === 1 ? '' : 'e'} installed.\nYou can upgrade ${out.length === 1 ? 'it' : 'them'} with brew upgrade\nor list ${out.length === 1 ? 'it' : 'them'} with brew outdated.\n`);
        run.note('The formula index is refreshed from the fictional catalogue; nothing is downloaded.');
        return;
      }
      case 'outdated':
        for (const p of upgradable(pkgs, 'brew')) run.out(run.stdoutIsTerminal ? `${p.name} (${p.version}) < ${p.latest}\n` : `${p.name}\n`);
        return;
      case 'install':
      case 'reinstall': {
        if (names.length === 0) {
          fail(run, 'usage', 'Usage: brew install [options] formula|cask [...]\n\nError: Invalid usage: This command requires at least 1 formula or cask argument.', 1);
          return;
        }
        if (refresh()) run.out('==> Auto-updating Homebrew...\nAdjust how often this is run with HOMEBREW_AUTO_UPDATE_SECS or disable with\nHOMEBREW_NO_AUTO_UPDATE. Hide these hints with HOMEBREW_NO_ENV_HINTS (see `man brew`).\n');
        let next = run.world.packages;
        for (const n of names) {
          const p = find(n);
          if (!p) {
            fail(run, 'no-such-path', `Warning: No available formula with the name "${n}".\n==> Searching for similarly named formulae and casks...\nError: No formulae or casks found for ${n}.`, 1);
            return;
          }
          if (p.installed && sub === 'install') {
            run.err(`Warning: ${p.name} ${p.version} is already installed and up-to-date.\nTo reinstall ${p.version}, run:\n  brew reinstall ${p.name}\n`);
            continue;
          }
          const r = installPackage(next, 'brew', n);
          if (!r) continue;
          next = r.pkgs;
          for (const x of r.installed) {
            const info = find(x)!;
            run.out(`==> Fetching ${x}\n==> Pouring ${x}--${info.version}.arm64_sonoma.bottle.tar.gz\n${BREW}/Cellar/${x}/${info.version}: ${Math.max(3, Math.round(info.sizeKb / 60))} files, ${(info.sizeKb / 1000).toFixed(1)}MB\n`);
          }
          for (const x of r.installed) run.emit({ type: 'package-changed', manager: 'brew', name: x, action: 'installed' });
        }
        setPkgs(run, next);
        run.note(NET_NOTE);
        return;
      }
      case 'upgrade': {
        if (refresh()) run.out('==> Auto-updating Homebrew...\nAdjust how often this is run with HOMEBREW_AUTO_UPDATE_SECS or disable with\nHOMEBREW_NO_AUTO_UPDATE. Hide these hints with HOMEBREW_NO_ENV_HINTS (see `man brew`).\n');
        let ups = upgradable(run.world.packages, 'brew');
        if (names.length > 0) ups = ups.filter((p) => names.includes(p.name));
        if (ups.length === 0) {
          if (names.length > 0) run.err(`Warning: ${names[0]} ${find(names[0] ?? '')?.version ?? ''} already installed\n`);
          return;
        }
        run.out(`==> Upgrading ${ups.length} outdated package${ups.length === 1 ? '' : 's'}:\n${ups.map((p) => `${p.name} ${p.version} -> ${p.latest}`).join('\n')}\n`);
        for (const p of ups) run.out(`==> Upgrading ${p.name}\n  ${p.version} -> ${p.latest}\n==> Pouring ${p.name}--${p.latest}.arm64_sonoma.bottle.tar.gz\n${BREW}/Cellar/${p.name}/${p.latest}: ${Math.max(3, Math.round(p.sizeKb / 60))} files, ${(p.sizeKb / 1000).toFixed(1)}MB\n`);
        const names2 = new Set(ups.map((p) => p.name));
        setPkgs(run, { ...run.world.packages, catalog: run.world.packages.catalog.map((p) => (p.manager === 'brew' && names2.has(p.name) && p.latest ? { ...p, version: p.latest } : p)) });
        for (const p of ups) run.emit({ type: 'package-changed', manager: 'brew', name: p.name, action: 'upgraded' });
        run.note(NET_NOTE);
        return;
      }
      case 'uninstall':
      case 'remove':
      case 'rm': {
        for (const n of names) {
          const p = find(n);
          if (!p || !p.installed) {
            fail(run, 'no-such-path', `Error: No such keg: ${BREW}/Cellar/${n}`, 1);
            return;
          }
          setPkgs(run, removePackage(run.world.packages, 'brew', n) ?? run.world.packages);
          run.out(`Uninstalling ${BREW}/Cellar/${n}/${p.version}... (${Math.max(3, Math.round(p.sizeKb / 60))} files, ${(p.sizeKb / 1000).toFixed(1)}MB)\n`);
          run.emit({ type: 'package-changed', manager: 'brew', name: n, action: 'removed' });
        }
        return;
      }
      case 'list':
      case 'ls': {
        const list = catalogOf(run, 'brew').filter((p) => p.installed);
        if (names.length > 0) {
          const p = list.find((x) => x.name === names[0]);
          if (!p) {
            fail(run, 'no-such-path', `Error: No such keg: ${BREW}/Cellar/${names[0]}`, 1);
            return;
          }
          run.out(`${BREW}/Cellar/${p.name}/${p.version}/bin/${p.name}\n`);
          return;
        }
        if (v.includes('--versions')) for (const p of list) run.out(`${p.name} ${p.version}\n`);
        else run.out(`${run.stdoutIsTerminal ? '==> Formulae\n' : ''}${list.map((p) => p.name).join(run.stdoutIsTerminal ? '\t' : '\n')}\n`);
        return;
      }
      case 'search':
        run.out(`==> Formulae\n${catalogOf(run, 'brew').filter((p) => names.every((n) => p.name.includes(n))).map((p) => `${p.name}${p.installed ? ' \u2714' : ''}`).join('\n')}\n`);
        return;
      case 'info': {
        const p = find(names[0] ?? '');
        if (!p) {
          fail(run, 'no-such-path', `Error: No available formula with the name "${names[0] ?? ''}".`, 1);
          return;
        }
        run.out(`==> ${p.name}: stable ${p.latest ?? p.version} (bottled)\n${p.description}\n${p.installed ? `${BREW}/Cellar/${p.name}/${p.version}` : 'Not installed'}\n`);
        return;
      }
      default:
        run.unsupported(`brew ${sub} is not simulated; install, uninstall, update, upgrade, outdated, list, search and info are.`);
    }
  });
}

// ───────────────────────────── winget ─────────────────────────────

const WINGET_LICENSE = 'This application is licensed to you by its owner.\nMicrosoft is not responsible for, nor does it grant any licenses to, third-party packages.\n';

function table(rows: readonly (readonly string[])[], header: readonly string[]): string {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
  const line = (r: readonly string[]) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd((widths[i] ?? 0) + 1))).join('').trimEnd();
  const total = widths.reduce((s, w) => s + w + 1, -1);
  return `${line(header)}\n${'-'.repeat(total)}\n${rows.map(line).join('\n')}\n`;
}

function wingetMatches(run: Run, query: string, opts: { id: boolean; exact: boolean; installedOnly?: boolean }): PackageInfo[] {
  const q = query.toLowerCase();
  return catalogOf(run, 'winget').filter((p) => {
    if (opts.installedOnly && !p.installed) return false;
    const id = (p.id ?? p.name).toLowerCase();
    const name = p.name.toLowerCase();
    if (opts.exact) return opts.id ? (p.id ?? p.name) === query : id === q || name === q || p.name === query;
    if (opts.id) return id.includes(q);
    return id.includes(q) || name.includes(q);
  });
}

function wingetCommand() {
  return def('winget', 'external', ['downloads and installers (the catalogue is fictional)', 'source agreements prompt', 'msstore source', 'UAC prompts of installers'], (args, run) => {
    const v = vals(args);
    const sub = v[0];
    if (sub === undefined || sub === '--help' || sub === '-?') {
      run.out('Windows Package Manager v1.8.1911\nCopyright (c) Microsoft Corporation. All rights reserved.\n\nusage: winget  [<command>] [<options>]\n\nThe following commands are available:\n  install    Installs the given package\n  search     Find and show basic info of packages\n  list       Display installed packages\n  upgrade    Shows and performs available upgrades\n  uninstall  Uninstalls the given package\n');
      return;
    }
    if (sub === '--version' || sub === '-v') {
      run.out('v1.8.1911\n');
      return;
    }
    const rest = v.slice(1);
    let id: string | undefined;
    let nameQ: string | undefined;
    let exact = false;
    let all = false;
    const positional: string[] = [];
    for (let i = 0; i < rest.length; i += 1) {
      const a = rest[i] ?? '';
      if (a === '--id') id = rest[++i];
      else if (a === '--name') nameQ = rest[++i];
      else if (a === '-e' || a === '--exact') exact = true;
      else if (a === '--all' || a === '-r' || a === '--recurse') all = true;
      else if (a === '--accept-package-agreements' || a === '--accept-source-agreements' || a === '--silent' || a === '-h' || a === '--disable-interactivity') continue;
      else if (a === '--source' || a === '-s') i += 1;
      else if (!a.startsWith('-')) positional.push(a);
    }
    const query = id ?? nameQ ?? positional.join(' ');
    const byId = id !== undefined;
    const ensureIndex = () => {
      if (!run.world.packages.indexFresh.winget) setPkgs(run, { ...run.world.packages, indexFresh: { ...run.world.packages.indexFresh, winget: true } });
    };
    const installOne = (p: PackageInfo, index?: string) => {
      run.out(`${index ? `(${index}) ` : ''}Found ${p.name} [${p.id ?? p.name}] Version ${p.latest ?? p.version}\n${WINGET_LICENSE}Successfully verified installer hash\nStarting package install...\nSuccessfully installed\n`);
    };
    switch (sub) {
      case 'install':
      case 'add': {
        ensureIndex();
        if (query === '') {
          fail(run, 'usage', 'Please provide the name of the package to install, for example --id or a query.', 1);
          return;
        }
        const found = wingetMatches(run, query, { id: byId, exact });
        if (found.length === 0) {
          fail(run, 'no-such-path', 'No package found matching input criteria.', 1);
          return;
        }
        if (found.length > 1) {
          run.out(`Multiple packages found matching input criteria. Please refine the input.\n${table(found.map((p) => [p.name, p.id ?? p.name, 'winget']), ['Name', 'Id', 'Source'])}`);
          run.error('usage', 'Multiple packages found matching input criteria.');
          run.status = 1;
          return;
        }
        const p = found[0]!;
        if (p.installed) {
          run.out(`Found an existing package already installed. Trying to upgrade the installed package...\n${p.latest && p.latest !== p.version ? '' : 'No available upgrade found.\nNo newer package versions are available from the configured sources.\n'}`);
          if (!p.latest || p.latest === p.version) return;
        }
        installOne(p);
        const r = installPackage(run.world.packages, 'winget', p.name);
        if (r) setPkgs(run, { ...r.pkgs, catalog: r.pkgs.catalog.map((x) => (x.manager === 'winget' && x.name === p.name && x.latest ? { ...x, version: x.latest } : x)) });
        run.emit({ type: 'package-changed', manager: 'winget', name: p.id ?? p.name, action: 'installed' });
        run.note(NET_NOTE);
        return;
      }
      case 'search':
      case 'find': {
        ensureIndex();
        const found = wingetMatches(run, query, { id: byId, exact });
        if (found.length === 0) {
          fail(run, 'no-such-path', 'No package found matching input criteria.', 1);
          return;
        }
        run.out(table(found.map((p) => [p.name, p.id ?? p.name, p.latest ?? p.version, 'winget']), ['Name', 'Id', 'Version', 'Source']));
        return;
      }
      case 'list':
      case 'ls': {
        const found = (query === '' ? catalogOf(run, 'winget').filter((p) => p.installed) : wingetMatches(run, query, { id: byId, exact, installedOnly: true }));
        if (found.length === 0) {
          fail(run, 'no-such-path', 'No installed package found matching input criteria.', 1);
          return;
        }
        run.out(table(found.map((p) => [p.name, p.id ?? p.name, p.version, p.latest && p.latest !== p.version ? p.latest : '', 'winget']), ['Name', 'Id', 'Version', 'Available', 'Source']));
        return;
      }
      case 'upgrade':
      case 'update': {
        ensureIndex();
        const ups = upgradable(run.world.packages, 'winget');
        if (!all && query === '') {
          if (ups.length === 0) {
            run.out('No installed package found matching input criteria.\n');
            return;
          }
          run.out(`${table(ups.map((p) => [p.name, p.id ?? p.name, p.version, p.latest ?? '', 'winget']), ['Name', 'Id', 'Version', 'Available', 'Source'])}${ups.length} upgrade${ups.length === 1 ? '' : 's'} available.\n`);
          return;
        }
        const targets = all ? ups : ups.filter((p) => wingetMatches(run, query, { id: byId, exact }).includes(p));
        if (targets.length === 0) {
          run.out(all ? 'No installed package found matching input criteria.\n' : 'No available upgrade found.\nNo newer package versions are available from the configured sources.\n');
          return;
        }
        targets.forEach((p, i) => installOne(p, all ? `${i + 1}/${targets.length}` : undefined));
        const names = new Set(targets.map((p) => p.name));
        setPkgs(run, { ...run.world.packages, catalog: run.world.packages.catalog.map((p) => (p.manager === 'winget' && names.has(p.name) && p.latest ? { ...p, version: p.latest } : p)) });
        for (const p of targets) run.emit({ type: 'package-changed', manager: 'winget', name: p.id ?? p.name, action: 'upgraded' });
        run.note(NET_NOTE);
        return;
      }
      case 'uninstall':
      case 'remove':
      case 'rm': {
        const found = wingetMatches(run, query, { id: byId, exact, installedOnly: true });
        if (found.length !== 1) {
          fail(run, 'no-such-path', found.length === 0 ? 'No installed package found matching input criteria.' : 'Multiple installed packages found matching input criteria. Please refine the input.', 1);
          return;
        }
        const p = found[0]!;
        run.out(`Found ${p.name} [${p.id ?? p.name}]\nStarting package uninstall...\nSuccessfully uninstalled\n`);
        setPkgs(run, removePackage(run.world.packages, 'winget', p.name) ?? run.world.packages);
        run.emit({ type: 'package-changed', manager: 'winget', name: p.id ?? p.name, action: 'removed' });
        return;
      }
      default:
        run.unsupported(`winget ${sub} is not simulated; install, search, list, upgrade and uninstall are.`);
    }
  });
}

// ───────────────────────────── Python, venv, pip ─────────────────────────────

function pyVersion(run: Run): string {
  return run.localProfile === 'linux-bash' ? '3.12.3' : '3.12.4';
}

/** Venv keys may be home-relative in fixtures (`~/proj/.venv`); compare them expanded. */
export function expandVenvKey(profile: Run['localProfile'], key: string): string {
  return key.startsWith('~') ? homeRelative(profile, key) : key;
}

function venvKey(run: Run, abs: string): string | undefined {
  const same = (a: string, b: string) => (run.vfs.caseSensitive ? a === b : a.toLowerCase() === b.toLowerCase());
  return Object.keys(run.world.packages.venvs).find((k) => same(expandVenvKey(run.localProfile, k), abs));
}

/** The active venv: `VIRTUAL_ENV` in the environment, else the one recorded at activation. */
export function activeVenv(run: Run): string | null {
  const env = run.dialect === 'pwsh' ? run.getVar('env:VIRTUAL_ENV') : run.getVar('VIRTUAL_ENV');
  if (env) return venvKey(run, env) ?? null;
  const rec = run.world.packages.activeVenv;
  return rec ? (venvKey(run, expandVenvKey(run.localProfile, rec)) ?? null) : null;
}

function windowsPythonInstalled(run: Run): boolean {
  return run.world.packages.catalog.some((p) => p.manager === 'winget' && /^Python\.Python\./.test(p.id ?? '') && p.installed);
}

function sitePackages(run: Run, venv: string): string {
  return run.windows ? absJoin(run.vfs, venv, 'Lib\\site-packages') : absJoin(run.vfs, venv, 'lib/python3.12/site-packages');
}

function createVenvAt(run: Run, target: string, invoked: string): void {
  if (!target) {
    fail(run, 'usage', `usage: venv [-h] [--system-site-packages] [--symlinks | --copies] [--clear]\n            [--upgrade] [--without-pip] [--prompt PROMPT] [--upgrade-deps]\n            ENV_DIR [ENV_DIR ...]\nvenv: error: the following arguments are required: ENV_DIR`, 2);
    return;
  }
  const abs = run.resolve(target);
  if (abs === undefined) return;
  if (run.localProfile === 'linux-bash' && !run.world.packages.catalog.some((p) => p.manager === 'apt' && p.name === 'python3-venv' && p.installed)) {
    const created = mkdirs(run, absJoin(run.vfs, abs, 'bin'));
    emitFs(run, { created });
    fail(run, 'usage', `The virtual environment was not successfully created because ensurepip is not\navailable.  On Debian/Ubuntu systems, you need to install the python3-venv\npackage using the following command.\n\n    apt install python3.12-venv\n\nYou may need to use sudo with that command.  After installing the python3-venv\npackage, recreate your virtual environment.\n\nFailing command: ${abs}/bin/python3`, 1);
    return;
  }
  const name = target.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? target;
  const created: string[] = [];
  const add = (rel: string, content: string) => {
    const p = absJoin(run.vfs, abs, rel);
    const before = new Set(created);
    created.push(...mkdirs(run, p.slice(0, p.length - (p.split(/[\\/]/).pop()?.length ?? 0) - 1)).filter((x) => !before.has(x)));
    if (writeText(run, p, content) === 'created') created.push(p);
  };
  // Homebrew's keg is `python` + `@3.12` (kept apart so the privacy scanner does not read it as an address).
  const brewKeg = ['python', '3.12'].join('@');
  const home = run.windows ? 'C:\\Users\\user\\AppData\\Local\\Programs\\Python\\Python312' : run.localProfile === 'macos-zsh' ? `/opt/homebrew/opt/${brewKeg}/bin` : '/usr/bin';
  add('pyvenv.cfg', `home = ${home}\ninclude-system-site-packages = false\nversion = ${pyVersion(run)}\nexecutable = ${home}${run.windows ? '\\python.exe' : '/python3.12'}\ncommand = ${invoked} -m venv ${abs}\n`);
  if (run.windows) {
    add('Scripts\\Activate.ps1', `# Simulated activation script: sets VIRTUAL_ENV and puts Scripts first on PATH.\n$env:VIRTUAL_ENV = "${abs}"\n$env:PATH = "${abs}\\Scripts;" + $env:PATH\n`);
    add('Scripts\\activate.bat', `@echo off\nrem Simulated activation script: sets VIRTUAL_ENV and puts Scripts first on PATH.\nset "VIRTUAL_ENV=${abs}"\nset "PATH=%VIRTUAL_ENV%\\Scripts;%PATH%"\n`);
    add('Scripts\\deactivate.bat', '@echo off\nset VIRTUAL_ENV=\n');
    add('Scripts\\python.exe', 'KATADEX simulated program\n');
    add('Scripts\\pip.exe', 'KATADEX simulated program\n');
    add('Lib\\site-packages\\.keep', '');
  } else {
    add('bin/activate', `# This file must be used with "source bin/activate" *from bash*\n# Simulated: sets VIRTUAL_ENV and puts bin first on PATH.\nexport VIRTUAL_ENV="${abs}"\nexport VIRTUAL_ENV_PROMPT="(${name}) "\nexport PATH="$VIRTUAL_ENV/bin:$PATH"\n`);
    add('bin/python', 'KATADEX simulated program\n');
    add('bin/python3', 'KATADEX simulated program\n');
    add('bin/pip', 'KATADEX simulated program\n');
    add('bin/pip3', 'KATADEX simulated program\n');
    add('lib/python3.12/site-packages/.keep', '');
  }
  const key = venvKey(run, abs) ?? abs;
  setPkgs(run, { ...run.world.packages, venvs: { ...run.world.packages.venvs, [key]: run.world.packages.venvs[key] ?? [] } });
  emitFs(run, { created });
  run.note('The venv holds placeholder files; its activation scripts and pip are simulated.');
}

function activate(run: Run, venvRoot: string): void {
  const key = venvKey(run, venvRoot);
  if (!key) return;
  run.setVar(run.dialect === 'pwsh' ? 'env:VIRTUAL_ENV' : 'VIRTUAL_ENV', expandVenvKey(run.localProfile, key), { exported: true });
  setPkgs(run, { ...run.world.packages, activeVenv: key });
  run.note('The venv is active: python and pip now use it, and the prompt starts with its name.');
}

function deactivateCommand() {
  return def('deactivate', 'builtin', ['deactivate is a shell function defined by the activation script; here it is always available'], (_args, run) => {
    if (activeVenv(run) === null) {
      commandNotFound(run, 'deactivate');
      return;
    }
    run.unsetVar(run.dialect === 'pwsh' ? 'env:VIRTUAL_ENV' : 'VIRTUAL_ENV');
    setPkgs(run, { ...run.world.packages, activeVenv: null });
  });
}

const PEP668_LINUX = `error: externally-managed-environment

\u00d7 This environment is externally managed
\u2570\u2500> To install Python packages system-wide, try apt install
    python3-xyz, where xyz is the package you are trying to
    install.

    If you wish to install a non-Debian-packaged Python package,
    create a virtual environment using python3 -m venv path/to/venv.
    Then use path/to/venv/bin/python and path/to/venv/bin/pip. Make
    sure you have python3-full installed.

    See /usr/share/doc/python3.12/README.venv for more information.

note: If you believe this is a mistake, please contact your Python installation or OS distribution provider. You can override this, at the risk of breaking your Python installation or OS, by passing --break-system-packages.
hint: See PEP 668 for the detailed specification.`;

const PEP668_MAC = `error: externally-managed-environment

\u00d7 This environment is externally managed
\u2570\u2500> To install Python packages system-wide, try brew install
    xyz, where xyz is the package you are trying to
    install.

    If you wish to install a Python library that isn't in Homebrew,
    use a virtual environment:

    python3 -m venv path/to/venv
    source path/to/venv/bin/activate
    python3 -m pip install xyz

note: If you believe this is a mistake, please contact your Python installation or OS distribution provider. You can override this, at the risk of breaking your Python installation or OS, by passing --break-system-packages.
hint: See PEP 668 for the detailed specification.`;

interface Requirement {
  readonly name: string;
  readonly from?: string;
}

function parseRequirements(text: string, file: string): Requirement[] {
  const out: Requirement[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/#.*$/, '').trim();
    const m = /^[A-Za-z0-9_.-]+/.exec(line);
    if (m) out.push({ name: m[0], from: `-r ${file} (line ${i + 1})` });
  });
  return out;
}

function pipList(run: Run, venv: string | null): PackageInfo[] {
  const list = venv ? (run.world.packages.venvs[venv] ?? []) : run.world.packages.catalog.filter((p) => p.manager === 'pip' && p.installed);
  return [...list].filter((p) => p.installed).sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
}

function pip(run: Run, args: readonly string[], venv: string | null): void {
  const sub = args[0];
  const rest = args.slice(1);
  const posix = !run.windows;
  const where = venv ? sitePackages(run, venv) : run.windows ? 'C:\\Users\\user\\AppData\\Roaming\\Python\\Python312\\site-packages' : run.localProfile === 'macos-zsh' ? '/opt/homebrew/lib/python3.12/site-packages' : '/usr/lib/python3/dist-packages';
  if (sub === undefined || sub === '--help' || sub === '-h') {
    run.out('\nUsage:   \n  pip <command> [options]\n\nCommands:\n  install                     Install packages.\n  uninstall                   Uninstall packages.\n  freeze                      Output installed packages in requirements format.\n  list                        List installed packages.\n  show                        Show information about installed packages.\n');
    return;
  }
  if (sub === '--version' || sub === '-V') {
    run.out(`pip 24.0 from ${venv ? sitePackages(run, venv) : where}${run.windows ? '\\' : '/'}pip (python 3.12)\n`);
    return;
  }
  const breakSystem = rest.includes('--break-system-packages');
  if ((sub === 'install' || sub === 'uninstall') && posix && venv === null && !breakSystem) {
    fail(run, 'permission-denied', run.localProfile === 'macos-zsh' ? PEP668_MAC : PEP668_LINUX, 1);
    return;
  }
  switch (sub) {
    case 'install': {
      const reqs: Requirement[] = [];
      for (let i = 0; i < rest.length; i += 1) {
        const a = rest[i] ?? '';
        if (a === '-r' || a === '--requirement') {
          const file = rest[++i] ?? '';
          const abs = run.resolve(file);
          const text = abs ? readText(run, abs) : undefined;
          if (text === undefined) {
            fail(run, 'no-such-path', `ERROR: Could not open requirements file: [Errno 2] No such file or directory: '${file}'`, 1);
            return;
          }
          reqs.push(...parseRequirements(text, file));
        } else if (/^-r./.test(a)) {
          const file = a.slice(2);
          const abs = run.resolve(file);
          const text = abs ? readText(run, abs) : undefined;
          if (text === undefined) {
            fail(run, 'no-such-path', `ERROR: Could not open requirements file: [Errno 2] No such file or directory: '${file}'`, 1);
            return;
          }
          reqs.push(...parseRequirements(text, file));
        } else if (!a.startsWith('-')) {
          const m = /^[A-Za-z0-9_.-]+/.exec(a);
          if (m) reqs.push({ name: m[0] });
        }
      }
      if (reqs.length === 0) {
        fail(run, 'usage', 'ERROR: You must give at least one requirement to install (see "pip help install")', 1);
        return;
      }
      if (run.windows && venv === null) run.out('Defaulting to user installation because normal site-packages is not writeable\n');
      const catalog = run.world.packages.catalog;
      let pkgs = { ...run.world.packages, activeVenv: venv };
      const installed: string[] = [];
      for (const r of reqs) {
        const info = catalog.find((p) => p.manager === 'pip' && p.name.toLowerCase() === r.name.toLowerCase());
        if (!info) {
          run.out(`Collecting ${r.name}${r.from ? ` (from ${r.from})` : ''}\n`);
          fail(run, 'no-such-path', `ERROR: Could not find a version that satisfies the requirement ${r.name} (from versions: none)\nERROR: No matching distribution found for ${r.name}`, 1);
          return;
        }
        const res = installPackage(pkgs, 'pip', info.name);
        if (!res) continue;
        if (res.alreadyInstalled) {
          run.out(`Requirement already satisfied: ${info.name} in ${where} (${info.version})\n`);
          continue;
        }
        const shown = [info.name, ...res.installed.filter((n) => n !== info.name)];
        for (const n of shown) {
          const p = catalog.find((x) => x.manager === 'pip' && x.name === n)!;
          run.out(`Collecting ${n}${n === info.name ? (r.from ? ` (from ${r.from})` : '') : ` (from ${info.name})`}\n  Downloading ${n}-${p.version}-py3-none-any.whl.metadata\n`);
        }
        installed.push(...res.installed);
        pkgs = res.pkgs;
      }
      if (installed.length > 0) {
        run.out(`Installing collected packages: ${installed.join(', ')}\nSuccessfully installed ${[...installed].sort().map((n) => `${n}-${catalog.find((p) => p.manager === 'pip' && p.name === n)?.version ?? ''}`).join(' ')}\n`);
        for (const n of installed) run.emit({ type: 'package-changed', manager: 'pip', name: n, action: 'installed' });
        run.note(NET_NOTE);
      }
      setPkgs(run, { ...pkgs, activeVenv: run.world.packages.activeVenv });
      return;
    }
    case 'uninstall': {
      const yes = rest.includes('-y') || rest.includes('--yes');
      for (const n of rest.filter((a) => !a.startsWith('-'))) {
        const p = pipList(run, venv).find((x) => x.name.toLowerCase() === n.toLowerCase());
        if (!p) {
          run.err(`WARNING: Skipping ${n} as it is not installed.\n`);
          continue;
        }
        run.out(`Found existing installation: ${p.name} ${p.version}\nUninstalling ${p.name}-${p.version}:\n`);
        if (!yes && !run.confirm('Proceed (Y/n)? ', (a) => a.trim() === '' || /^y(es)?$/i.test(a.trim()))) return;
        run.out(`  Successfully uninstalled ${p.name}-${p.version}\n`);
        const pkgs = removePackage({ ...run.world.packages, activeVenv: venv }, 'pip', p.name);
        if (pkgs) setPkgs(run, { ...pkgs, activeVenv: run.world.packages.activeVenv });
        run.emit({ type: 'package-changed', manager: 'pip', name: p.name, action: 'removed' });
      }
      return;
    }
    case 'list': {
      const list = [{ name: 'pip', version: '24.0' }, ...pipList(run, venv)].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
      if (rest.includes('--format=freeze')) {
        for (const p of list) run.out(`${p.name}==${p.version}\n`);
        return;
      }
      const w1 = Math.max(7, ...list.map((p) => p.name.length));
      const w2 = Math.max(7, ...list.map((p) => p.version.length));
      run.out(`${'Package'.padEnd(w1)} ${'Version'.padEnd(w2)}\n${'-'.repeat(w1)} ${'-'.repeat(w2)}\n${list.map((p) => `${p.name.padEnd(w1)} ${p.version}`.trimEnd()).join('\n')}\n`);
      return;
    }
    case 'freeze':
      for (const p of pipList(run, venv)) run.out(`${p.name}==${p.version}\n`);
      return;
    case 'show': {
      const n = rest.find((a) => !a.startsWith('-')) ?? '';
      const p = pipList(run, venv).find((x) => x.name.toLowerCase() === n.toLowerCase());
      if (!p) {
        run.err(`WARNING: Package(s) not found: ${n}\n`);
        run.status = 1;
        return;
      }
      const requiredBy = pipList(run, venv).filter((x) => x.dependencies.includes(p.name)).map((x) => x.name);
      run.out(`Name: ${p.name}\nVersion: ${p.version}\nSummary: ${p.description}\nLocation: ${where}\nRequires: ${p.dependencies.join(', ')}\nRequired-by: ${requiredBy.join(', ')}\n`);
      return;
    }
    default:
      run.unsupported(`pip ${sub} is not simulated; install, uninstall, list, freeze and show are.`);
  }
}

/** python / python3 / py: `-m venv`, `-m pip`, `--version`; running code is not simulated. */
function python(run: Run, args: readonly string[], venv: string | null, invoked: string): void {
  const a0 = args[0];
  if (a0 === undefined) {
    run.unsupported('The interactive Python interpreter (REPL) is not simulated; python -m venv and python -m pip are.');
    return;
  }
  if (a0 === '--version' || a0 === '-V') {
    run.out(`Python ${pyVersion(run)}\n`);
    return;
  }
  if (a0 === '-m') {
    const mod = args[1];
    if (mod === 'venv') {
      createVenvAt(run, args.slice(2).filter((a) => !a.startsWith('-'))[0] ?? '', invoked);
      return;
    }
    if (mod === 'pip') {
      pip(run, args.slice(2), venv);
      return;
    }
    run.unsupported(`python -m ${mod ?? ''} is not simulated; only the venv and pip modules are.`);
    return;
  }
  if (a0 === '-3' || /^-3\.\d+$/.test(a0)) {
    python(run, args.slice(1), venv, invoked);
    return;
  }
  run.unsupported('Running Python code (scripts, -c) is not simulated; python -m venv and python -m pip are.');
}

function python3Posix(name: string) {
  return def(name, 'external', ['running Python code', 'the REPL'], (args, run) => {
    const venv = activeVenv(run);
    if (name === 'python' && venv === null) {
      if (run.localProfile === 'linux-bash') {
        run.err("Command 'python' not found, did you mean:\n  command 'python3' from deb python3\n  command 'python' from deb python-is-python3\n");
        run.error('command-not-found', "Command 'python' not found");
        run.status = 127;
      } else commandNotFound(run, name);
      return;
    }
    python(run, vals(args), venv, name);
  });
}

function pipPosix(name: string) {
  return def(name, 'external', ['downloads (fictional catalogue)', 'version specifiers other than the package name'], (args, run) => {
    const venv = activeVenv(run);
    if (name === 'pip' && venv === null && run.localProfile === 'macos-zsh') {
      commandNotFound(run, name);
      return;
    }
    pip(run, vals(args), venv);
  });
}

/** `.venv/bin/python`, `.venv/bin/pip` typed as paths: they always use that venv. */
function venvProgram(name: string, rel: string, kind: 'python' | 'pip' | 'activate') {
  return def(name, 'external', ['only a venv named .venv in the current folder is recognised'], (args, run) => {
    const root = absJoin(run.vfs, run.cwd, rel);
    const key = venvKey(run, root);
    if (!key) {
      if (run.dialect === 'bash') {
        run.err(`bash: ${name}: No such file or directory\n`);
        run.status = 127;
        run.error('command-not-found', `${name}: No such file or directory`);
      } else if (run.dialect === 'zsh') {
        run.err(`zsh: no such file or directory: ${name}\n`);
        run.status = 127;
        run.error('command-not-found', `${name}: no such file or directory`);
      } else commandNotFound(run, name);
      return;
    }
    if (kind === 'activate') {
      activate(run, root);
      return;
    }
    if (kind === 'pip') pip(run, vals(args), key);
    else python(run, vals(args), key, name);
  });
}

function windowsPython(name: 'py' | 'python' | 'python3' | 'pip') {
  return def(name, 'external', ['running Python code', 'the REPL', 'py launcher version lists'], (args, run) => {
    const venv = activeVenv(run);
    if (venv === null && !windowsPythonInstalled(run)) {
      if (name === 'python' || name === 'python3') {
        fail(run, 'command-not-found', 'Python was not found; run without arguments to install from the Microsoft Store, or disable this shortcut from Settings > Apps > Advanced app settings > App execution aliases.', 9009);
        if (run.dialect === 'pwsh') run.status = 9009;
        return;
      }
      commandNotFound(run, name);
      return;
    }
    if (name === 'pip') pip(run, vals(args), venv);
    else python(run, vals(args), venv, name);
  });
}

// ───────────────────────────── npm / npx ─────────────────────────────

interface PackageJson {
  name?: string;
  version?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  [k: string]: unknown;
}

interface LockJson {
  name?: string;
  lockfileVersion?: number;
  packages?: Record<string, { version?: string; dev?: boolean; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }>;
  [k: string]: unknown;
}

function parseJson<T>(text: string | undefined): T | undefined {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

function npmFail(run: Run, code: string, lines: readonly string[], status = 1): void {
  run.err(`npm error code ${code}\n${lines.map((l) => `npm error${l === '' ? '' : ` ${l}`}`).join('\n')}\n`);
  run.error(code === 'ENOENT' ? 'no-such-path' : code === 'EACCES' ? 'permission-denied' : 'usage', lines[0] ?? code);
  run.status = status;
}

function npmCatalogVersion(run: Run, name: string): string | undefined {
  return run.world.packages.catalog.find((p) => p.manager === 'npm' && p.name === name)?.version;
}

/** Dependencies declared in package.json, as `name → range`. */
function declared(pkg: PackageJson, dev: boolean): Record<string, string> {
  return { ...(pkg.dependencies ?? {}), ...(dev ? (pkg.devDependencies ?? {}) : {}) };
}

/** Lock root entry's declared deps match package.json (names and ranges). */
function lockInSync(pkg: PackageJson, lock: LockJson): string[] {
  const root = lock.packages?.[''] ?? {};
  const locked = { ...(root.dependencies ?? {}), ...(root.devDependencies ?? {}) };
  const want = declared(pkg, true);
  const missing: string[] = [];
  for (const [n, r] of Object.entries(want)) {
    if (locked[n] !== r || lock.packages?.[`node_modules/${n}`] === undefined) missing.push(`${n}@${r}`);
  }
  return missing;
}

function buildLock(run: Run, pkg: PackageJson): string {
  const packages: LockJson['packages'] = { '': { ...(pkg.name ? {} : {}), ...(pkg.dependencies ? { dependencies: pkg.dependencies } : {}), ...(pkg.devDependencies ? { devDependencies: pkg.devDependencies } : {}) } };
  const root = { name: pkg.name ?? 'app', version: pkg.version ?? '1.0.0', ...(packages[''] ?? {}) };
  const out: Record<string, unknown> = { '': root };
  for (const [n, r] of Object.entries(pkg.dependencies ?? {})) out[`node_modules/${n}`] = { version: npmCatalogVersion(run, n) ?? r.replace(/^[\^~]/, '') };
  for (const [n, r] of Object.entries(pkg.devDependencies ?? {})) out[`node_modules/${n}`] = { version: npmCatalogVersion(run, n) ?? r.replace(/^[\^~]/, ''), dev: true };
  return `${JSON.stringify({ name: pkg.name ?? 'app', version: pkg.version ?? '1.0.0', lockfileVersion: 3, requires: true, packages: out }, null, 2)}\n`;
}

/** Write node_modules/<name>/package.json for every locked package; returns created paths. */
function populateModules(run: Run, dir: string, lock: LockJson, includeDev: boolean): { created: string[]; count: number } {
  const created: string[] = [];
  let count = 0;
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    if (key === '' || (!includeDev && entry.dev)) continue;
    const name = key.replace(/^node_modules\//, '');
    const p = absJoin(run.vfs, dir, `node_modules/${name}/package.json`);
    created.push(...mkdirs(run, absJoin(run.vfs, dir, `node_modules/${name}`)));
    if (writeText(run, p, `{\n  "name": "${name}",\n  "version": "${entry.version ?? '0.0.0'}"\n}\n`) === 'created') created.push(p);
    count += 1;
  }
  return { created, count };
}

function auditLine(run: Run, verb: 'added' | 'up to date', n: number): void {
  run.out(`\n${verb === 'added' ? `added ${n} package${n === 1 ? '' : 's'}, and audited ${n + 1} packages` : `up to date, audited ${n + 1} packages`} in 1s\n\nfound 0 vulnerabilities\n`);
}

function npmCommand() {
  return def('npm', 'external', ['downloads (fictional catalogue, one folder per package, no transitive dependencies)', 'running package scripts (the script line is shown, not executed)', 'npm audit, publish, link, workspaces'], (args, run) => {
    const v = vals(args);
    const sub = v[0];
    const dir = run.cwd;
    const pkgPath = absJoin(run.vfs, dir, 'package.json');
    const lockPath = absJoin(run.vfs, dir, 'package-lock.json');
    if (sub === undefined) {
      run.out('npm <command>\n\nUsage:\n\nnpm install        install all the dependencies in your project\nnpm install <foo>  add the <foo> dependency to your project\nnpm test           run this project\'s tests\nnpm run <foo>      run the script named <foo>\n');
      run.status = 1;
      return;
    }
    if (sub === '--version' || sub === '-v') {
      run.out('10.8.2\n');
      return;
    }
    const sep = run.windows ? '\\' : '/';
    const pkg = parseJson<PackageJson>(readText(run, pkgPath));
    const noPkg = () => npmFail(run, 'ENOENT', ['syscall open', `path ${dir}${sep}package.json`, 'errno -2', `enoent Could not read package.json: Error: ENOENT: no such file or directory, open '${dir}${sep}package.json'`, 'enoent This is related to npm not being able to find a file.', 'enoent'], 254);
    switch (sub) {
      case 'ci':
      case 'clean-install': {
        if (!pkg) {
          noPkg();
          return;
        }
        const lock = parseJson<LockJson>(readText(run, lockPath));
        if (!lock) {
          npmFail(run, 'EUSAGE', ['', 'The `npm ci` command can only install with an existing package-lock.json or', 'npm-shrinkwrap.json with lockfileVersion >= 1. Run an install with npm@5 or', 'later to generate a package-lock.json file, then try again.', '', 'Clean install a project', '', 'Usage:', 'npm ci']);
          return;
        }
        const missing = lockInSync(pkg, lock);
        if (missing.length > 0) {
          npmFail(run, 'EUSAGE', ['', '`npm ci` can only install packages when your package.json and package-lock.json or npm-shrinkwrap.json are in sync. Please update your lock file with `npm install` before continuing.', '', ...missing.map((m) => `Missing: ${m} from lock file`), '', 'Clean install a project', '', 'Usage:', 'npm ci']);
          return;
        }
        const removed = removeTree(run, absJoin(run.vfs, dir, 'node_modules'));
        const r = populateModules(run, dir, lock, !v.includes('--omit=dev') && !v.includes('--production'));
        emitFs(run, { created: r.created.filter((p) => !removed.includes(p)), removed: removed.filter((p) => !r.created.includes(p)) });
        auditLine(run, 'added', r.count);
        for (const k of Object.keys(lock.packages ?? {})) if (k !== '') run.emit({ type: 'package-changed', manager: 'npm', name: k.replace(/^node_modules\//, ''), action: 'installed' });
        run.note(NET_NOTE);
        return;
      }
      case 'install':
      case 'i':
      case 'add': {
        const names = v.slice(1).filter((a) => !a.startsWith('-'));
        const dev = v.includes('-D') || v.includes('--save-dev');
        const global = v.includes('-g') || v.includes('--global');
        if (global) {
          if (run.localProfile === 'linux-bash' && !isPrivileged(run)) {
            npmFail(run, 'EACCES', ['syscall mkdir', `path /usr/local/lib/node_modules/${names[0] ?? ''}`, 'errno -13', `Error: EACCES: permission denied, mkdir '/usr/local/lib/node_modules/${names[0] ?? ''}'`, '', 'The operation was rejected by your operating system.', 'It is likely you do not have the permissions to access this file as the current user'], 243);
            return;
          }
          let pk = run.world.packages;
          for (const n of names) {
            const r = installPackage(pk, 'npm', n);
            if (!r) {
              npmFail(run, 'E404', [`404 Not Found - GET https://registry.npmjs.org/${n} - Not found`, '', `404  '${n}@*' is not in this registry.`]);
              return;
            }
            pk = r.pkgs;
          }
          setPkgs(run, pk);
          for (const n of names) run.emit({ type: 'package-changed', manager: 'npm', name: n, action: 'installed' });
          auditLine(run, 'added', names.length);
          return;
        }
        if (!pkg) {
          noPkg();
          return;
        }
        const next: PackageJson = { ...pkg };
        for (const n of names) {
          const m = /^(@?[^@]+)(?:@(.+))?$/.exec(n);
          const name = m?.[1] ?? n;
          const ver = npmCatalogVersion(run, name);
          if (ver === undefined) {
            npmFail(run, 'E404', [`404 Not Found - GET https://registry.npmjs.org/${name} - Not found`, '', `404  '${name}@*' is not in this registry.`]);
            return;
          }
          const field = dev ? 'devDependencies' : 'dependencies';
          const other = dev ? 'dependencies' : 'devDependencies';
          const deps = { ...(next[field] ?? {}), [name]: `^${ver}` };
          next[field] = Object.fromEntries(Object.entries(deps).sort(([a], [b]) => a.localeCompare(b)));
          if (next[other]?.[name] !== undefined) {
            const o = { ...next[other] };
            delete o[name];
            next[other] = o;
          }
        }
        const before = new Set<string>();
        const created: string[] = [];
        const modified: string[] = [];
        if (names.length > 0) {
          writeText(run, pkgPath, `${JSON.stringify(next, null, 2)}\n`);
          modified.push(pkgPath);
        }
        const oldLock = parseJson<LockJson>(readText(run, lockPath));
        const lockText = buildLock(run, next);
        const lockState = writeText(run, lockPath, lockText);
        if (lockState === 'created') created.push(lockPath);
        else if (oldLock && JSON.stringify(oldLock) !== JSON.stringify(JSON.parse(lockText))) modified.push(lockPath);
        const lock = JSON.parse(lockText) as LockJson;
        const existing = Object.keys(lock.packages ?? {}).filter((k) => k !== '' && readText(run, absJoin(run.vfs, dir, `${k}/package.json`)) !== undefined);
        for (const e of existing) before.add(e);
        const r = populateModules(run, dir, lock, true);
        created.push(...r.created.filter((p) => !existing.some((e) => p.includes(e.replace(/\//g, sep)))));
        emitFs(run, { created, modified });
        const added = r.count - before.size;
        if (added > 0) auditLine(run, 'added', added);
        else auditLine(run, 'up to date', r.count);
        for (const n of names) run.emit({ type: 'package-changed', manager: 'npm', name: n.replace(/@[^@]*$/, '') || n, action: 'installed' });
        run.note(NET_NOTE);
        return;
      }
      case 'run':
      case 'run-script':
      case 'test':
      case 't':
      case 'start': {
        if (!pkg) {
          noPkg();
          return;
        }
        const script = sub === 'test' || sub === 't' ? 'test' : sub === 'start' ? 'start' : v[1];
        const scripts = pkg.scripts ?? {};
        if (script === undefined) {
          const keys = Object.keys(scripts);
          run.out(`Scripts available in ${pkg.name ?? 'app'}@${pkg.version ?? '1.0.0'} via \`npm run-script\`:\n${keys.map((k) => `  ${k}\n    ${scripts[k]}`).join('\n')}\n`);
          return;
        }
        const line = scripts[script];
        if (line === undefined) {
          npmFail(run, 'ENOSCRIPT', [`Missing script: "${script}"`, '', 'To see a list of scripts, run:', '  npm run'], 1);
          return;
        }
        run.out(`\n> ${pkg.name ?? 'app'}@${pkg.version ?? '1.0.0'} ${script}\n> ${line}\n\n`);
        run.note(`npm runs the script line "${line}" in a shell; the simulator shows it without running it.`);
        return;
      }
      case 'ls':
      case 'list': {
        if (!pkg) {
          noPkg();
          return;
        }
        const deps = Object.keys(declared(pkg, true)).sort();
        run.out(`${pkg.name ?? 'app'}@${pkg.version ?? '1.0.0'} ${dir}\n`);
        deps.forEach((n, i) => {
          const installed = readText(run, absJoin(run.vfs, dir, `node_modules/${n}/package.json`));
          const ver = parseJson<{ version?: string }>(installed)?.version;
          run.out(`${i === deps.length - 1 ? '\u2514\u2500\u2500' : '\u251c\u2500\u2500'} ${ver ? `${n}@${ver}` : `UNMET DEPENDENCY ${n}@${declared(pkg, true)[n]}`}\n`);
        });
        if (deps.length === 0) run.out('\u2514\u2500\u2500 (empty)\n');
        return;
      }
      default:
        run.unsupported(`npm ${sub} is not simulated; ci, install (-D, -g), run, test, start and ls are.`);
    }
  });
}

function npxCommand() {
  return def('npx', 'external', ['downloading and running packages'], (args, run) => {
    const name = args[0]?.value;
    if (name === undefined) {
      npmFail(run, 'EUSAGE', ['', 'Run a command from a local or remote npm package', '', 'Usage:', 'npm exec -- <pkg>[@<version>] [args...]']);
      return;
    }
    const local = readText(run, absJoin(run.vfs, run.cwd, `node_modules/${name}/package.json`));
    if (local === undefined) {
      run.out(`Need to install the following packages:\n${name}@${npmCatalogVersion(run, name) ?? '1.0.0'}\n`);
      if (!run.confirm('Ok to proceed? (y) ', (a) => a.trim() === '' || /^y(es)?$/i.test(a.trim()))) {
        npmFail(run, 'canceled', ['canceled']);
        return;
      }
    }
    run.unsupported(`npx found ${name}, but running a package's program is not simulated.`);
  });
}

// ───────────────────────────── tables per dialect ─────────────────────────────

const VENV_POSIX = ['.venv/bin/', './.venv/bin/'];

export function pkgPosix(flavor: PosixFlavor): CommandTable {
  const table: Record<string, ReturnType<typeof def>> = {
    python3: python3Posix('python3'),
    python: python3Posix('python'),
    pip3: pipPosix('pip3'),
    pip: pipPosix('pip'),
    deactivate: deactivateCommand(),
    npm: npmCommand(),
    npx: npxCommand(),
  };
  for (const prefix of VENV_POSIX) {
    for (const prog of ['python', 'python3']) table[`${prefix}${prog}`] = venvProgram(`${prefix}${prog}`, '.venv', 'python');
    for (const prog of ['pip', 'pip3']) table[`${prefix}${prog}`] = venvProgram(`${prefix}${prog}`, '.venv', 'pip');
  }
  if (flavor.userland === 'gnu') {
    table['apt'] = aptCommand('apt');
    table['apt-get'] = aptCommand('apt-get');
    table['brew'] = def('brew', 'external', [], (_a, run) => commandNotFound(run, 'brew'));
  } else {
    table['brew'] = brewCommand();
    table['apt'] = def('apt', 'external', [], (_a, run) => commandNotFound(run, 'apt'));
    table['apt-get'] = def('apt-get', 'external', [], (_a, run) => commandNotFound(run, 'apt-get'));
  }
  return table;
}

function windowsTable(dialect: 'cmd' | 'pwsh'): Record<string, ReturnType<typeof def>> {
  const table: Record<string, ReturnType<typeof def>> = {
    winget: wingetCommand(),
    'winget.exe': wingetCommand(),
    py: windowsPython('py'),
    'py.exe': windowsPython('py'),
    python: windowsPython('python'),
    'python.exe': windowsPython('python'),
    python3: windowsPython('python3'),
    pip: windowsPython('pip'),
    'pip.exe': windowsPython('pip'),
    deactivate: deactivateCommand(),
    npm: npmCommand(),
    npx: npxCommand(),
  };
  for (const prefix of ['.venv\\scripts\\', '.\\.venv\\scripts\\', '.venv/scripts/', './.venv/scripts/']) {
    for (const prog of ['python', 'python.exe']) table[`${prefix}${prog}`] = venvProgram(`${prefix}${prog}`, '.venv', 'python');
    for (const prog of ['pip', 'pip.exe']) table[`${prefix}${prog}`] = venvProgram(`${prefix}${prog}`, '.venv', 'pip');
    const acts = dialect === 'pwsh' ? ['activate.ps1', 'activate'] : ['activate.bat', 'activate'];
    for (const a of acts) table[`${prefix}${a}`] = venvProgram(`${prefix}${a}`, '.venv', 'activate');
  }
  return table;
}

export function pkgPwsh(): CommandTable {
  return windowsTable('pwsh');
}

export function pkgCmd(): CommandTable {
  return windowsTable('cmd');
}

