/**
 * Fixture registry. Fixtures are home-relative so one description serves every profile.
 *
 * Every `src/content/fixtures/terminal/*.json` file is picked up automatically (family engineers add
 * files without editing this module) and validated with `terminalFixture` below. Optional sections:
 * `absolute` (system files per notation), `links`, `meta` (modes, owners, mtimes, attributes, ACLs) and
 * `world` (overrides of the default world slices, see `world/defaults.ts`).
 */
import { z } from 'zod';
import { PROFILE_FS } from './fixture-rules.ts';
import type { FixtureTimestamp, NodeMeta, ShellProfileId, Vfs } from './types.ts';
import { buildVfs, type FixtureEntries } from './vfs.ts';
import type { WorldOverrides } from './world/defaults.ts';

export { PROFILE_FS, homeRelative, type ProfileFsRules } from './fixture-rules.ts';

const aclEntry = z.object({
  principal: z.string(),
  rights: z.enum(['F', 'M', 'RX', 'R', 'W']),
  inheritance: z.string().optional(),
  inherited: z.boolean().optional(),
  deny: z.boolean().optional(),
});

const nodeMeta = z.object({
  /** Octal string, e.g. "755". */
  mode: z.string().regex(/^[0-7]{3,4}$/).optional(),
  owner: z.string().optional(),
  group: z.string().optional(),
  mtime: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/).optional(),
  attributes: z.string().regex(/^[RHSA]*$/).optional(),
  acl: z.array(aclEntry).optional(),
  /** Apparent size in bytes of a placeholder file. */
  size: z.number().int().nonnegative().optional(),
});

const entries = z.record(z.string(), z.string().nullable());

/** Zod schema of a terminal fixture file. */
export const terminalFixture = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(1),
  timestamp: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), time: z.string().regex(/^\d{2}:\d{2}$/) }),
  entries,
  absolute: z.object({ posix: entries.optional(), windows: entries.optional() }).optional(),
  links: z.record(z.string(), z.string()).optional(),
  meta: z.record(z.string(), nodeMeta).optional(),
  /** Partial world slices; arrays replace the defaults. Validated structurally by the world tests. */
  world: z.record(z.string(), z.unknown()).optional(),
});

export type TerminalFixtureFile = z.infer<typeof terminalFixture>;

export interface FixtureDef {
  readonly id: string;
  readonly title: string;
  readonly timestamp: FixtureTimestamp;
  readonly entries: FixtureEntries;
  readonly absolute?: { readonly posix?: FixtureEntries; readonly windows?: FixtureEntries };
  readonly links?: Readonly<Record<string, string>>;
  readonly meta?: Readonly<Record<string, NodeMeta>>;
  readonly world?: WorldOverrides;
}

function toMeta(raw: z.infer<typeof nodeMeta>): NodeMeta {
  const out: { -readonly [K in keyof NodeMeta]: NodeMeta[K] } = {};
  if (raw.mode !== undefined) out.mode = parseInt(raw.mode, 8);
  if (raw.owner !== undefined) out.owner = raw.owner;
  if (raw.group !== undefined) out.group = raw.group;
  if (raw.mtime !== undefined) out.mtime = raw.mtime;
  if (raw.attributes !== undefined) out.attributes = raw.attributes;
  if (raw.size !== undefined) out.size = raw.size;
  if (raw.acl !== undefined) out.acl = raw.acl.map((a) => ({ principal: a.principal, rights: a.rights, ...(a.inheritance !== undefined ? { inheritance: a.inheritance } : {}), ...(a.inherited !== undefined ? { inherited: a.inherited } : {}), ...(a.deny !== undefined ? { deny: a.deny } : {}) }));
  return out;
}

/** Validate a parsed JSON fixture and convert it to a `FixtureDef`. Throws with the file name on error. */
export function asFixture(raw: unknown, file = 'fixture'): FixtureDef {
  const parsed = terminalFixture.safeParse(raw);
  if (!parsed.success) throw new Error(`Invalid terminal fixture ${file}: ${parsed.error.message}`);
  const f = parsed.data;
  return {
    id: f.id,
    title: f.title,
    timestamp: f.timestamp,
    entries: f.entries,
    ...(f.absolute ? { absolute: { ...(f.absolute.posix ? { posix: f.absolute.posix } : {}), ...(f.absolute.windows ? { windows: f.absolute.windows } : {}) } } : {}),
    ...(f.links ? { links: f.links } : {}),
    ...(f.meta ? { meta: Object.fromEntries(Object.entries(f.meta).map(([k, v]) => [k, toMeta(v)])) } : {}),
    ...(f.world ? { world: f.world as WorldOverrides } : {}),
  };
}

const modules = import.meta.glob('../../content/fixtures/terminal/*.json', { eager: true, import: 'default' }) as Record<string, unknown>;

function loadAll(): Record<string, FixtureDef> {
  const out: Record<string, FixtureDef> = {};
  for (const [file, data] of Object.entries(modules).sort(([a], [b]) => a.localeCompare(b))) {
    const def = asFixture(data, file);
    if (out[def.id]) throw new Error(`Duplicate terminal fixture id ${def.id} in ${file}`);
    out[def.id] = def;
  }
  return out;
}

export const FIXTURES: Readonly<Record<string, FixtureDef>> = loadAll();

export const FIXTURE_IDS: readonly string[] = Object.keys(FIXTURES);

export function getFixture(fixtureId: string): FixtureDef {
  const fixture = FIXTURES[fixtureId];
  if (!fixture) throw new Error(`Unknown fixture: ${fixtureId}`);
  return fixture;
}

export function buildFixtureVfs(profile: ShellProfileId, fixtureId: string): Vfs {
  const fixture = getFixture(fixtureId);
  const rules = PROFILE_FS[profile];
  const absolute = rules.style === 'windows' ? fixture.absolute?.windows : fixture.absolute?.posix;
  return buildVfs({
    ...rules,
    timestamp: fixture.timestamp,
    entries: fixture.entries,
    ...(absolute ? { absolute } : {}),
    ...(fixture.links ? { links: fixture.links } : {}),
    ...(fixture.meta ? { meta: fixture.meta } : {}),
  });
}

/** Content of a home-relative fixture file (fixture truth, independent of the session). */
export function fixtureFile(fixtureId: string, homePath: string): string | undefined {
  const key = homePath.replace(/^~\/?/, '');
  const value = getFixture(fixtureId).entries[key];
  return value === null ? undefined : value;
}
