/**
 * The versioned curriculum manifest: all 82 modules (30 terminal, 10 keyboard, 2 trackpad, 8 Python, 8 SQL,
 * 12 infrastructure, 12 SOC) with English titles and tasks. The keyboard and trackpad tracks target
 * what an entry-level IT learner does not already know (terminal line editing, code editor, DevTools,
 * vim, tmux, window management); everyday basics such as copy/paste or pointing are left out.
 *
 * Terminal `commands` carry all eight platform keys (U, B, Z, L, M, C, P, X) because the schema's
 * record is exhaustive; a key the brief does not list holds an empty array.
 *
 * `skillIds` and `scenarioIds` are intentionally empty in `manifest.json`: the link from a module
 * to its skills is **derived** from each skill's `moduleIds` (see `scripts/lib/coverage.ts` and
 * `skillsForModule` below). A module is therefore never marked implemented by editing the manifest;
 * only content that references it can change its status. The fields remain in the schema so an
 * editor may pin extra links later.
 */
import manifestJson from './manifest.json';
import { manifest as manifestSchema, type Manifest, type ManifestModule, type Skill } from '../schema.ts';
import type { ModuleId, TrackId } from '../../engine/shared/types.ts';

export const manifest: Manifest = manifestSchema.parse(manifestJson);

const byId: ReadonlyMap<ModuleId, ManifestModule> = new Map(manifest.modules.map((m) => [m.id, m]));

export function moduleById(id: ModuleId): ManifestModule | undefined {
  return byId.get(id);
}

export function modulesByTrack(track: TrackId): ManifestModule[] {
  return manifest.modules.filter((m) => m.track === track);
}

/** Ordered list of terminal level groups, e.g. "Level 1 · Getting started". */
export function terminalLevels(): string[] {
  const out: string[] = [];
  for (const m of manifest.modules) if (m.track === 'terminal' && !out.includes(m.group)) out.push(m.group);
  return out;
}

/** Skills implementing a module: derived from `skill.moduleIds`, plus any ids pinned in the manifest. */
export function skillsForModule(id: ModuleId, skills: readonly Skill[]): Skill[] {
  const pinned = new Set(moduleById(id)?.skillIds ?? []);
  return skills.filter((s) => s.moduleIds.includes(id) || pinned.has(s.id));
}

export type { Manifest, ManifestModule };
