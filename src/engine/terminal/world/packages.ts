/**
 * Package catalogue per manager (apt, brew, winget, pip, npm) with installed state, and Python venvs.
 * Installing marks the package (and its dependencies from the same manager) installed; nothing is fetched.
 */
import type { PackageInfo, PackageManager, PackageSlice } from './types.ts';

export function findPackage(pkgs: PackageSlice, manager: PackageManager, name: string): PackageInfo | undefined {
  const lower = name.toLowerCase();
  const list = manager === 'pip' && pkgs.activeVenv ? (pkgs.venvs[pkgs.activeVenv] ?? []) : pkgs.catalog;
  return list.find((p) => p.manager === manager && (p.name.toLowerCase() === lower || p.id?.toLowerCase() === lower));
}

export function searchPackages(pkgs: PackageSlice, manager: PackageManager, text: string): PackageInfo[] {
  const lower = text.toLowerCase();
  return pkgs.catalog.filter((p) => p.manager === manager && (p.name.toLowerCase().includes(lower) || p.description.toLowerCase().includes(lower) || (p.id ?? '').toLowerCase().includes(lower)));
}

export function installedPackages(pkgs: PackageSlice, manager: PackageManager): PackageInfo[] {
  const list = manager === 'pip' && pkgs.activeVenv ? (pkgs.venvs[pkgs.activeVenv] ?? []) : pkgs.catalog;
  return list.filter((p) => p.manager === manager && p.installed);
}

function setInstalled(list: readonly PackageInfo[], manager: PackageManager, names: ReadonlySet<string>, installed: boolean, upgrade: boolean): PackageInfo[] {
  return list.map((p) =>
    p.manager === manager && names.has(p.name.toLowerCase())
      ? { ...p, installed, ...(upgrade && p.latest ? { version: p.latest } : {}) }
      : p,
  );
}

export interface InstallResult {
  readonly pkgs: PackageSlice;
  /** Names newly installed, dependencies first. */
  readonly installed: readonly string[];
  readonly alreadyInstalled: boolean;
}

/** Install a package and its not-yet-installed dependencies. Pip installs into the active venv when one is active. */
export function installPackage(pkgs: PackageSlice, manager: PackageManager, name: string): InstallResult | undefined {
  const pkg = findPackage(pkgs, manager, name) ?? (manager === 'pip' && pkgs.activeVenv ? pkgs.catalog.find((p) => p.manager === 'pip' && p.name.toLowerCase() === name.toLowerCase()) : undefined);
  if (!pkg) return undefined;
  const inVenv = manager === 'pip' && pkgs.activeVenv !== null;
  const list = inVenv ? (pkgs.venvs[pkgs.activeVenv ?? ''] ?? []) : pkgs.catalog;
  const current = list.find((p) => p.name === pkg.name);
  if (current?.installed) return { pkgs, installed: [], alreadyInstalled: true };
  const names: string[] = [];
  const visit = (n: string) => {
    const dep = pkgs.catalog.find((p) => p.manager === manager && p.name === n);
    if (!dep) return;
    for (const d of dep.dependencies) visit(d);
    const inList = list.find((p) => p.name === n);
    if (!inList?.installed && !names.includes(n)) names.push(n);
  };
  visit(pkg.name);
  const set = new Set(names.map((n) => n.toLowerCase()));
  if (inVenv) {
    const venv = pkgs.activeVenv ?? '';
    const base = list.filter((p) => !set.has(p.name.toLowerCase()));
    const added = pkgs.catalog.filter((p) => p.manager === 'pip' && set.has(p.name.toLowerCase())).map((p) => ({ ...p, installed: true }));
    return { pkgs: { ...pkgs, venvs: { ...pkgs.venvs, [venv]: [...base, ...added] } }, installed: names, alreadyInstalled: false };
  }
  return { pkgs: { ...pkgs, catalog: setInstalled(pkgs.catalog, manager, set, true, false) }, installed: names, alreadyInstalled: false };
}

export function removePackage(pkgs: PackageSlice, manager: PackageManager, name: string): PackageSlice | undefined {
  const pkg = findPackage(pkgs, manager, name);
  if (!pkg || !pkg.installed) return undefined;
  if (manager === 'pip' && pkgs.activeVenv) {
    const venv = pkgs.activeVenv;
    return { ...pkgs, venvs: { ...pkgs.venvs, [venv]: (pkgs.venvs[venv] ?? []).filter((p) => p.name !== pkg.name) } };
  }
  return { ...pkgs, catalog: setInstalled(pkgs.catalog, manager, new Set([pkg.name.toLowerCase()]), false, false) };
}

/** Installed packages with a newer version (`apt list --upgradable`, `brew outdated`, `winget upgrade`). */
export function upgradable(pkgs: PackageSlice, manager: PackageManager): PackageInfo[] {
  return pkgs.catalog.filter((p) => p.manager === manager && p.installed && p.latest !== undefined && p.latest !== p.version);
}

export function upgradeAll(pkgs: PackageSlice, manager: PackageManager): { pkgs: PackageSlice; upgraded: PackageInfo[] } {
  const up = upgradable(pkgs, manager);
  const names = new Set(up.map((p) => p.name.toLowerCase()));
  return { pkgs: { ...pkgs, catalog: setInstalled(pkgs.catalog, manager, names, true, true) }, upgraded: up };
}

export function refreshIndex(pkgs: PackageSlice, manager: PackageManager): PackageSlice {
  return { ...pkgs, indexFresh: { ...pkgs.indexFresh, [manager]: true } };
}

/** `python3 -m venv .venv`: an empty environment (pip itself only). */
export function createVenv(pkgs: PackageSlice, absPath: string): PackageSlice {
  return { ...pkgs, venvs: { ...pkgs.venvs, [absPath]: [] } };
}

export function activateVenv(pkgs: PackageSlice, absPath: string | null): PackageSlice {
  return { ...pkgs, activeVenv: absPath };
}
