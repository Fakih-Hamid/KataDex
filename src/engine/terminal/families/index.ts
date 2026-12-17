/**
 * Family registry: merges every family's commands into each profile. Order: core → files → text →
 * shell → system → network → tools. A family entry replaces a command of the same name defined by the
 * profile itself (the historical core commands) but two families may not define the same name: the
 * registry test fails if they do. Adding a family command never requires editing this file or a profile.
 */
import type { PosixFlavor } from '../profiles/posix.ts';
import { coreFamily } from './core.ts';
import { filesFamily } from './files.ts';
import { networkFamily } from './network.ts';
import { shellFamily } from './shell.ts';
import { systemFamily } from './system.ts';
import { textFamily } from './text.ts';
import { toolsFamily } from './tools.ts';
import type { CommandFamily, CommandTable, CustomCheck, CustomTruth, PwshDialect } from './types.ts';

export type { CommandFamily, CommandTable, CustomCheck, CustomTruth, GoalContext, PwshDialect, FamilyId } from './types.ts';

export const FAMILIES: readonly CommandFamily[] = [coreFamily, filesFamily, textFamily, shellFamily, systemFamily, networkFamily, toolsFamily];

export interface Collision {
  readonly dialect: 'posix' | 'pwsh' | 'cmd';
  readonly name: string;
  readonly families: readonly string[];
}

function merge(tables: readonly { id: string; table: CommandTable }[]): { table: Record<string, CommandTable[string]>; collisions: { name: string; families: string[] }[] } {
  const table: Record<string, CommandTable[string]> = {};
  const owner: Record<string, string> = {};
  const collisions: { name: string; families: string[] }[] = [];
  for (const { id, table: t } of tables) {
    for (const [name, def] of Object.entries(t)) {
      if (owner[name] !== undefined) collisions.push({ name, families: [owner[name] ?? '', id] });
      owner[name] = id;
      table[name] = def;
    }
  }
  return { table, collisions };
}

/** bash / zsh commands contributed by the families for one flavour. */
export function familyPosix(flavor: PosixFlavor): CommandTable {
  return merge(FAMILIES.map((f) => ({ id: f.id, table: f.posix?.(flavor) ?? {} }))).table;
}

/** cmd.exe commands contributed by the families (lower-case keys). */
export function familyCmd(): CommandTable {
  return merge(FAMILIES.map((f) => ({ id: f.id, table: f.cmd?.() ?? {} }))).table;
}

/** PowerShell cmdlets, aliases, help pages and modules contributed by the families. */
export function familyPwsh(): Required<PwshDialect> {
  const dialects = FAMILIES.map((f) => ({ id: f.id, d: f.pwsh?.() ?? { cmdlets: {} } }));
  const cmdlets = merge(dialects.map(({ id, d }) => ({ id, table: d.cmdlets }))).table;
  const aliases: Record<string, string> = {};
  const help: Record<string, { synopsis: string; syntax: string }> = {};
  const modules: Record<string, string> = {};
  for (const { d } of dialects) {
    Object.assign(aliases, d.aliases ?? {});
    Object.assign(help, d.help ?? {});
    Object.assign(modules, d.modules ?? {});
  }
  return { cmdlets, aliases, help, modules };
}

/** Names defined by more than one family (must stay empty; checked by the registry test). */
export function familyCollisions(): Collision[] {
  const out: Collision[] = [];
  const flavor: PosixFlavor = { shell: 'bash', userland: 'gnu', width: 80, externalPath: (n) => `/usr/bin/${n}` };
  for (const c of merge(FAMILIES.map((f) => ({ id: f.id, table: f.posix?.(flavor) ?? {} }))).collisions) out.push({ dialect: 'posix', ...c });
  for (const c of merge(FAMILIES.map((f) => ({ id: f.id, table: f.cmd?.() ?? {} }))).collisions) out.push({ dialect: 'cmd', ...c });
  for (const c of merge(FAMILIES.map((f) => ({ id: f.id, table: f.pwsh?.().cmdlets ?? {} }))).collisions) out.push({ dialect: 'pwsh', ...c });
  const aliasOwner: Record<string, string> = {};
  for (const f of FAMILIES) {
    for (const alias of Object.keys(f.pwsh?.().aliases ?? {})) {
      if (aliasOwner[alias] !== undefined) out.push({ dialect: 'pwsh', name: `alias ${alias}`, families: [aliasOwner[alias] ?? '', f.id] });
      aliasOwner[alias] = f.id;
    }
  }
  return out;
}

/** Goal checks registered by families, keyed `<family>.<name>`. */
export function familyChecks(): Readonly<Record<string, CustomCheck>> {
  const out: Record<string, CustomCheck> = {};
  for (const f of FAMILIES) for (const [k, v] of Object.entries(f.checks ?? {})) out[`${f.id}.${k}`] = v;
  return out;
}

/** Question truths registered by families, keyed `<family>.<name>`. */
export function familyTruths(): Readonly<Record<string, CustomTruth>> {
  const out: Record<string, CustomTruth> = {};
  for (const f of FAMILIES) for (const [k, v] of Object.entries(f.truths ?? {})) out[`${f.id}.${k}`] = v;
  return out;
}

/** The family that owns a skill id (by prefix), if any. */
export function familyForSkill(skillId: string): CommandFamily | undefined {
  const local = skillId.replace(/^terminal\./, '');
  return FAMILIES.find((f) => f.skills.some((prefix) => local.startsWith(prefix)));
}
