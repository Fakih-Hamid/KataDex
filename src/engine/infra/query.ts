/**
 * Queries over the fixture: the dated inventory view, grouped relationships,
 * rack facets (OR within a facet, AND across facets) and forgiving suggestions.
 * Pure functions; the UI derives highlighting from the returned IDs.
 */
import type { DateOnly } from '../shared/types.ts';
import type {
  Datastore,
  Device,
  DeviceClass,
  Fixture,
  Guest,
  GuestOs,
  Inventory,
  Placement,
  RelationKind,
  SegmentId,
  Service,
  ServiceRole,
  SourceTag,
} from './types.ts';
import { RELATION_KINDS } from './types.ts';
import { compareDates } from './time.ts';
import { GLOSSARY } from './glossary.ts';

// ---------------------------------------------------------------------------
// Inventory at a date

export interface InventoryView {
  /** The inventory used (latest capture at or before `date`). */
  inventory: Inventory;
  date: DateOnly;
  devices: readonly Device[];
  guests: readonly Guest[];
  placements: readonly Placement[];
  datastores: readonly Datastore[];
  services: readonly Service[];
  placementOf: (guestId: string) => Placement | undefined;
  guestsOn: (hostId: string) => readonly Guest[];
  deviceAtUnit: (unit: number) => Device | undefined;
}

/** Picks the latest inventory captured at or before `date`; falls back to the earliest. */
export function inventoryAt(fixture: Fixture, date: DateOnly): Inventory {
  const sorted = [...fixture.inventories].sort((a, b) => compareDates(a.at, b.at));
  let chosen = sorted[0];
  for (const inv of sorted) if (compareDates(inv.at, date) <= 0) chosen = inv;
  if (!chosen) throw new Error('Fixture has no inventory.');
  return chosen;
}

export function objectsAt(fixture: Fixture, date: DateOnly = fixture.defaultDate): InventoryView {
  const inventory = inventoryAt(fixture, date);
  const byGuest = new Map(inventory.placements.map((p) => [p.guestId, p] as const));
  const guestById = new Map(fixture.guests.map((g) => [g.id, g] as const));
  return {
    inventory,
    date,
    devices: fixture.devices,
    guests: fixture.guests,
    placements: inventory.placements,
    datastores: fixture.datastores,
    services: fixture.services,
    placementOf: (guestId) => byGuest.get(guestId),
    guestsOn: (hostId) =>
      inventory.placements
        .filter((p) => p.hostId === hostId)
        .map((p) => guestById.get(p.guestId))
        .filter((g): g is Guest => g !== undefined),
    deviceAtUnit: (unit) => fixture.devices.find((d) => d.units !== null && unit <= d.units[0] && unit >= d.units[1]),
  };
}

export type ObjectKind = 'device' | 'guest' | 'datastore' | 'service' | 'segment' | 'evidence' | 'unknown';

export function kindOf(fixture: Fixture, id: string): ObjectKind {
  if (fixture.devices.some((d) => d.id === id)) return 'device';
  if (fixture.guests.some((g) => g.id === id)) return 'guest';
  if (fixture.datastores.some((d) => d.id === id)) return 'datastore';
  if (fixture.services.some((s) => s.id === id)) return 'service';
  if (fixture.segments.some((s) => s.id === id)) return 'segment';
  if (fixture.evidence.some((e) => e.id === id)) return 'evidence';
  return 'unknown';
}

// ---------------------------------------------------------------------------
// Relationships

export interface Relation {
  kind: RelationKind;
  /** The object on the other end. */
  id: string;
  /** Role of the other object relative to the selected one, e.g. "runs on", "managed by". */
  role: string;
  /** Whether the edge points away from the selected object. */
  direction: 'out' | 'in';
  /** Through which record the relationship is stated (port, adapter, port group…). */
  via?: string;
  source: SourceTag;
}

export interface RelatedView {
  id: string;
  kind: ObjectKind;
  date: DateOnly;
  groups: Readonly<Record<RelationKind, readonly Relation[]>>;
  /** Every related ID, for highlighting; everything else is dimmed but kept. */
  highlighted: readonly string[];
}

export function relatedTo(fixture: Fixture, id: string, date: DateOnly = fixture.defaultDate): RelatedView {
  const view = objectsAt(fixture, date);
  const rels: Relation[] = [];
  const add = (r: Relation): void => {
    rels.push(r);
  };

  // physical-link: cables and power cords.
  for (const p of fixture.ports) {
    if (p.deviceId === id && p.linkTo) {
      add({ kind: 'physical-link', id: p.linkTo.deviceId, role: p.kind === 'power' ? 'powered via' : 'cabled to', direction: 'out', via: `${p.port} → ${p.linkTo.port}`, source: p.source });
    }
  }

  // hosting: guest ⇄ host, guest → datastore, datastore ⇄ storage device, service ⇄ guest.
  for (const pl of view.placements) {
    if (pl.guestId === id) {
      add({ kind: 'hosting', id: pl.hostId, role: 'runs on', direction: 'out', source: pl.source });
      add({ kind: 'hosting', id: pl.datastoreId, role: 'stored on', direction: 'out', source: pl.source });
    }
    if (pl.hostId === id) add({ kind: 'hosting', id: pl.guestId, role: 'hosts', direction: 'in', source: pl.source });
    if (pl.datastoreId === id) add({ kind: 'hosting', id: pl.guestId, role: 'stores', direction: 'in', source: pl.source });
  }
  for (const ds of fixture.datastores) {
    if (ds.id === id) add({ kind: 'hosting', id: ds.backedBy, role: 'backed by', direction: 'out', source: ds.source });
    if (ds.backedBy === id) add({ kind: 'hosting', id: ds.id, role: 'backs', direction: 'in', source: ds.source });
  }
  for (const s of fixture.services) {
    if (s.id === id) for (const g of s.guestIds) add({ kind: 'hosting', id: g, role: 'provided by', direction: 'out', source: s.source });
    if (s.guestIds.includes(id)) add({ kind: 'hosting', id: s.id, role: 'provides', direction: 'in', source: s.source });
  }

  // network-membership: guest adapter → port group → segment; device memberships.
  const pgById = new Map(fixture.portGroups.map((p) => [p.id, p] as const));
  for (const ga of fixture.guestAdapters) {
    const pg = pgById.get(ga.portGroupId);
    if (!pg) continue;
    if (ga.guestId === id) add({ kind: 'network-membership', id: pg.segmentId, role: 'member of', direction: 'out', via: `${ga.adapter} → ${pg.name} (VLAN ${pg.vlan})`, source: ga.source });
    if (pg.segmentId === id) add({ kind: 'network-membership', id: ga.guestId, role: 'has member', direction: 'in', via: pg.name, source: ga.source });
  }
  for (const m of fixture.segmentMemberships) {
    if (m.memberId === id) add({ kind: 'network-membership', id: m.segmentId, role: 'member of', direction: 'out', via: m.via, source: m.source });
    if (m.segmentId === id) add({ kind: 'network-membership', id: m.memberId, role: 'has member', direction: 'in', via: m.via, source: m.source });
  }

  // management: VC-01 manages the hosts (distinct from where VC-01 runs).
  for (const m of fixture.managementLinks) {
    if (m.managerId === id) add({ kind: 'management', id: m.managedId, role: 'manages', direction: 'out', source: m.source });
    if (m.managedId === id) add({ kind: 'management', id: m.managerId, role: 'managed by', direction: 'in', source: m.source });
  }

  // app-dependency.
  for (const d of fixture.appDependencies) {
    if (d.fromId === id) add({ kind: 'app-dependency', id: d.toId, role: 'depends on', direction: 'out', via: d.description, source: d.source });
    if (d.toId === id) add({ kind: 'app-dependency', id: d.fromId, role: 'depended on by', direction: 'in', via: d.description, source: d.source });
  }

  // permitted-flow: between segments only.
  for (const f of fixture.permittedFlows) {
    if (f.fromSegment === id) add({ kind: 'permitted-flow', id: f.toSegment, role: 'may reach', direction: 'out', via: f.protocol, source: f.source });
    if (f.toSegment === id) add({ kind: 'permitted-flow', id: f.fromSegment, role: 'reachable from', direction: 'in', via: f.protocol, source: f.source });
  }

  const groups: Record<RelationKind, readonly Relation[]> = {
    'physical-link': [],
    'network-membership': [],
    hosting: [],
    management: [],
    'app-dependency': [],
    'permitted-flow': [],
  };
  for (const k of RELATION_KINDS) groups[k] = rels.filter((r) => r.kind === k);
  const highlighted = [...new Set(rels.map((r) => r.id))];
  return { id, kind: kindOf(fixture, id), date, groups, highlighted };
}

// ---------------------------------------------------------------------------
// Rack facets

export type EvidenceAvailability = 'has-evidence' | 'no-evidence';

export type FacetName = 'deviceClass' | 'guestOs' | 'serviceRole' | 'host' | 'segment' | 'scenarioTime' | 'evidence';

export const FACET_NAMES: readonly FacetName[] = ['deviceClass', 'guestOs', 'serviceRole', 'host', 'segment', 'scenarioTime', 'evidence'];

export const FACET_LABELS: Readonly<Record<FacetName, string>> = {
  deviceClass: 'Device class',
  guestOs: 'Guest OS',
  serviceRole: 'Service role',
  host: 'Host',
  segment: 'Network segment',
  scenarioTime: 'Scenario time',
  evidence: 'Evidence availability',
};

export interface RackFilters {
  deviceClass?: readonly DeviceClass[];
  guestOs?: readonly GuestOs[];
  serviceRole?: readonly ServiceRole[];
  host?: readonly string[];
  segment?: readonly SegmentId[];
  evidence?: readonly EvidenceAvailability[];
}

export interface RackFilterResult {
  date: DateOnly;
  /** Distinct guest IDs matching every active facet. */
  matchingGuestIds: readonly string[];
  /** Devices matching every active facet directly (not through a hosted guest). */
  matchingDeviceIds: readonly string[];
  /** Hosts, datastores and storage devices of matching guests, for upstream context. Never counted. */
  highlightedAncestors: readonly string[];
  /** Distinct matching objects per facet value, computed with the other facets applied. */
  counts: Readonly<Record<FacetName, Readonly<Record<string, number>>>>;
  /** Which facets are active, in facet order. */
  activeFacets: readonly FacetName[];
  /** When nothing matches: the facet whose removal restores the most objects. */
  relaxable?: FacetName;
  /** Learner-facing message when the view is empty. */
  message?: string;
  /** Facet values that exist in the fixture (for rendering controls). */
  facetValues: Readonly<Record<FacetName, readonly string[]>>;
}

export const EMPTY_VIEW_MESSAGE =
  'No object in this inventory matches the selected filters. An empty filtered view says nothing about absence of evidence: filtered-out objects still exist in the inventory, and no record has been checked. Relax a filter or clear all.';

/** Facets that only guests can satisfy. `segment` and `deviceClass` apply to devices too. */
const GUEST_FACETS: readonly FacetName[] = ['guestOs', 'serviceRole', 'host', 'evidence'];

function has<T>(values: readonly T[] | undefined): values is readonly T[] {
  return values !== undefined && values.length > 0;
}

interface GuestFacts {
  guest: Guest;
  hostId?: string;
  hostClass?: DeviceClass;
  datastoreId?: string;
  storageDeviceId?: string;
  segments: readonly SegmentId[];
  evidence: EvidenceAvailability;
}

interface DeviceFacts {
  device: Device;
  segments: readonly SegmentId[];
}

function guestFacts(fixture: Fixture, date: DateOnly): readonly GuestFacts[] {
  const view = objectsAt(fixture, date);
  const deviceById = new Map(fixture.devices.map((d) => [d.id, d] as const));
  const dsById = new Map(fixture.datastores.map((d) => [d.id, d] as const));
  const pgById = new Map(fixture.portGroups.map((p) => [p.id, p] as const));
  return fixture.guests.map((guest) => {
    const pl = view.placementOf(guest.id);
    const host = pl ? deviceById.get(pl.hostId) : undefined;
    const ds = pl ? dsById.get(pl.datastoreId) : undefined;
    const segments = [
      ...new Set(
        fixture.guestAdapters
          .filter((a) => a.guestId === guest.id)
          .map((a) => pgById.get(a.portGroupId)?.segmentId)
          .filter((s): s is SegmentId => s !== undefined),
      ),
    ];
    const evidence: EvidenceAvailability = fixture.evidence.some((e) => e.subjectIds.includes(guest.id)) ? 'has-evidence' : 'no-evidence';
    const facts: GuestFacts = { guest, segments, evidence };
    if (pl) {
      facts.hostId = pl.hostId;
      facts.datastoreId = pl.datastoreId;
    }
    if (host) facts.hostClass = host.class;
    if (ds) facts.storageDeviceId = ds.backedBy;
    return facts;
  });
}

function deviceFacts(fixture: Fixture): readonly DeviceFacts[] {
  return fixture.devices.map((device) => ({
    device,
    segments: fixture.segmentMemberships.filter((m) => m.memberId === device.id).map((m) => m.segmentId),
  }));
}

function guestMatches(f: GuestFacts, filters: RackFilters): boolean {
  if (has(filters.guestOs) && !filters.guestOs.includes(f.guest.os)) return false;
  if (has(filters.serviceRole) && !f.guest.roles.some((r) => filters.serviceRole!.includes(r))) return false;
  if (has(filters.host) && (f.hostId === undefined || !filters.host.includes(f.hostId))) return false;
  if (has(filters.segment) && !f.segments.some((s) => filters.segment!.includes(s))) return false;
  if (has(filters.evidence) && !filters.evidence.includes(f.evidence)) return false;
  if (has(filters.deviceClass) && (f.hostClass === undefined || !filters.deviceClass.includes(f.hostClass))) return false;
  return true;
}

function deviceMatches(f: DeviceFacts, filters: RackFilters): boolean {
  if (has(filters.deviceClass) && !filters.deviceClass.includes(f.device.class)) return false;
  if (has(filters.segment) && !f.segments.some((s) => filters.segment!.includes(s))) return false;
  return true;
}

function activeFacetsOf(filters: RackFilters): FacetName[] {
  return FACET_NAMES.filter((name) => name !== 'scenarioTime' && has(filters[name as keyof RackFilters]));
}

function evaluate(gf: readonly GuestFacts[], df: readonly DeviceFacts[], filters: RackFilters): { guests: readonly GuestFacts[]; devices: readonly DeviceFacts[] } {
  const guestFacetActive = GUEST_FACETS.some((name) => has(filters[name as keyof RackFilters]));
  const guests = gf.filter((f) => guestMatches(f, filters));
  // When a guest facet is active, devices match only as ancestors (never counted as matches).
  const devices = guestFacetActive ? [] : df.filter((f) => deviceMatches(f, filters));
  return { guests, devices };
}

function without(filters: RackFilters, facet: FacetName): RackFilters {
  const copy: Record<string, unknown> = { ...filters };
  delete copy[facet];
  return copy as RackFilters;
}

export function facetValues(fixture: Fixture): Readonly<Record<FacetName, readonly string[]>> {
  return {
    deviceClass: [...new Set(fixture.devices.map((d) => d.class))],
    guestOs: [...new Set(fixture.guests.map((g) => g.os))],
    serviceRole: [...new Set(fixture.guests.flatMap((g) => g.roles))],
    host: fixture.devices.filter((d) => d.class === 'server').map((d) => d.id),
    segment: fixture.segments.map((s) => s.id),
    scenarioTime: [...fixture.inventories].sort((a, b) => compareDates(a.at, b.at)).map((i) => i.at),
    evidence: ['has-evidence', 'no-evidence'],
  };
}

export function applyRackFilters(fixture: Fixture, date: DateOnly = fixture.defaultDate, filters: RackFilters = {}): RackFilterResult {
  const gf = guestFacts(fixture, date);
  const df = deviceFacts(fixture);
  const values = facetValues(fixture);
  const active = activeFacetsOf(filters);
  const { guests, devices } = evaluate(gf, df, filters);

  const matchingGuestIds = guests.map((f) => f.guest.id);
  const matchingDeviceIds = devices.map((f) => f.device.id);
  const ancestors = new Set<string>();
  for (const f of guests) {
    if (f.hostId) ancestors.add(f.hostId);
    if (f.datastoreId) ancestors.add(f.datastoreId);
    if (f.storageDeviceId) ancestors.add(f.storageDeviceId);
  }
  for (const id of matchingDeviceIds) ancestors.delete(id);

  // Counts: for each facet, apply every *other* facet, then count distinct matching objects per value.
  const counts = {} as Record<FacetName, Record<string, number>>;
  for (const facet of FACET_NAMES) {
    const perValue: Record<string, number> = {};
    if (facet === 'scenarioTime') {
      for (const at of values.scenarioTime) {
        const r = evaluate(guestFacts(fixture, at), df, filters);
        perValue[at] = r.guests.length + r.devices.length;
      }
    } else {
      const others = without(filters, facet);
      for (const value of values[facet]) {
        const single = { ...others, [facet]: [value] } as RackFilters;
        const r = evaluate(gf, df, single);
        perValue[value] = r.guests.length + r.devices.length;
      }
    }
    counts[facet] = perValue;
  }

  const result: RackFilterResult = {
    date,
    matchingGuestIds,
    matchingDeviceIds,
    highlightedAncestors: [...ancestors],
    counts,
    activeFacets: active,
    facetValues: values,
  };

  if (matchingGuestIds.length === 0 && matchingDeviceIds.length === 0) {
    result.message = EMPTY_VIEW_MESSAGE;
    let best: { facet: FacetName; total: number } | undefined;
    for (const facet of active) {
      const r = evaluate(gf, df, without(filters, facet));
      const total = r.guests.length + r.devices.length;
      if (!best || total > best.total) best = { facet, total };
    }
    if (best) result.relaxable = best.facet;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Forgiving suggestions

export interface Suggestion {
  /** Concept key, also a glossary ID where one exists. */
  concept: string;
  /** Correct product or concept name to display. */
  label: string;
  glossaryId?: string;
  /** How the query matched. */
  match: 'exact' | 'alias' | 'typo';
  /** Which vocabulary entry matched. */
  matched: string;
  /** Fixture objects to highlight for this concept. */
  objects: readonly string[];
  /** Shown when a likely typo was corrected. */
  note?: string;
}

interface VocabularyEntry {
  concept: string;
  label: string;
  glossaryId?: string;
  aliases: readonly string[];
  objects: readonly string[];
}

/** Learner vocabulary (French and English). ESXi and vCenter are separate concepts and never merged. */
export const VOCABULARY: readonly VocabularyEntry[] = [
  { concept: 'rack', label: 'Rack', glossaryId: 'rack-unit', aliases: ['rack', 'baie', 'baie serveur', 'armoire'], objects: ['PP-01', 'SW-01', 'GW-01', 'HV-01', 'HV-02', 'NAS-01', 'UPS-01'] },
  { concept: 'host', label: 'Virtualisation host (hypervisor)', glossaryId: 'hypervisor', aliases: ['host', 'hôte', 'hypervisor', 'hyperviseur', 'serveur physique', 'physical server'], objects: ['HV-01', 'HV-02'] },
  { concept: 'esxi', label: 'ESXi', glossaryId: 'esxi', aliases: ['esxi', 'vmware esxi'], objects: ['HV-01', 'HV-02'] },
  { concept: 'vcenter', label: 'vCenter Server', glossaryId: 'vcenter', aliases: ['vcenter', 'vcenter server', 'vcsa', 'console centrale', 'central console'], objects: ['VC-01'] },
  { concept: 'vm', label: 'Virtual machine (guest)', glossaryId: 'guest', aliases: ['vm', 'virtual machine', 'machine virtuelle', 'guest', 'invité', 'invite'], objects: ['DC-01', 'DC-02', 'WEB-01', 'FILE-01', 'VC-01'] },
  { concept: 'ad', label: 'Active Directory Domain Services (AD DS)', glossaryId: 'ad-ds', aliases: ['ad', 'ad ds', 'active directory', 'annuaire', 'directory'], objects: ['DC-01', 'DC-02', 'SVC-DIR'] },
  { concept: 'domain-controller', label: 'Domain controller', glossaryId: 'domain-controller', aliases: ['domain controller', 'contrôleur de domaine', 'controleur de domaine', 'dc'], objects: ['DC-01', 'DC-02'] },
  { concept: 'dns', label: 'DNS (name resolution)', glossaryId: 'dns', aliases: ['dns', 'résolution de noms', 'name resolution'], objects: ['DC-01', 'DC-02'] },
  { concept: 'backup', label: 'Backup job', glossaryId: 'snapshot-backup-restore', aliases: ['backup', 'sauvegarde', 'backup job'], objects: ['E02'] },
  { concept: 'restore', label: 'Restore test', glossaryId: 'snapshot-backup-restore', aliases: ['restore', 'restauration', 'restore test', 'test de restauration', 'recovery'], objects: ['E04'] },
  { concept: 'snapshot', label: 'Snapshot', glossaryId: 'snapshot-backup-restore', aliases: ['snapshot', 'instantané', 'instantane'], objects: ['E03'] },
  { concept: 'datastore', label: 'Datastore', glossaryId: 'datastore', aliases: ['datastore', 'banque de données', 'stockage vm'], objects: ['DS-01'] },
  { concept: 'nas', label: 'Storage appliance (NAS)', glossaryId: 'nas', aliases: ['nas', 'storage', 'stockage', 'baie de stockage'], objects: ['NAS-01'] },
  { concept: 'switch', label: 'Managed switch', glossaryId: 'switch', aliases: ['switch', 'commutateur'], objects: ['SW-01'] },
  { concept: 'gateway', label: 'Network gateway', glossaryId: 'gateway', aliases: ['gateway', 'passerelle', 'routeur', 'router', 'firewall', 'pare-feu'], objects: ['GW-01'] },
  { concept: 'patch-panel', label: 'Patch panel', glossaryId: 'patch-panel', aliases: ['patch panel', 'panneau de brassage', 'brassage'], objects: ['PP-01'] },
  { concept: 'ups', label: 'Uninterruptible power supply (UPS)', glossaryId: 'ups', aliases: ['ups', 'onduleur'], objects: ['UPS-01'] },
  { concept: 'vlan', label: 'VLAN / network segment', glossaryId: 'vlan', aliases: ['vlan', 'segment', 'réseau', 'reseau', 'network'], objects: ['mgmt', 'server', 'storage'] },
  { concept: 'file-service', label: 'Shared documents (file service)', aliases: ['file server', 'serveur de fichiers', 'partage', 'share', 'shared documents', 'documents partagés'], objects: ['FILE-01', 'SVC-FILES'] },
  { concept: 'portal', label: 'Internal portal', aliases: ['portal', 'portail', 'web server', 'serveur web'], objects: ['WEB-01', 'SVC-PORTAL'] },
];

export function normalise(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Optimal string alignment distance: insert, delete, substitute, or swap two adjacent characters, each costing 1. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i += 1) {
    const row: number[] = new Array<number>(b.length + 1).fill(0);
    row[0] = i;
    rows.push(row);
  }
  for (let j = 0; j <= b.length; j += 1) rows[0]![j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, rows[i - 2]![j - 2]! + 1);
      rows[i]![j] = best;
    }
  }
  return rows[a.length]![b.length]!;
}

const MATCH_RANK: Record<Suggestion['match'], number> = { exact: 0, alias: 1, typo: 2 };

/**
 * Forgiving matching: accent-insensitive, typo-tolerant (edit distance ≤ 1 for
 * terms of at least 4 characters), whole phrase first, then each word.
 */
export function suggest(term: string): readonly Suggestion[] {
  const q = normalise(term);
  if (q.length === 0) return [];
  const words = q.split(' ');
  const found = new Map<string, Suggestion>();
  const consider = (candidate: Suggestion): void => {
    const existing = found.get(candidate.concept);
    if (!existing || MATCH_RANK[candidate.match] < MATCH_RANK[existing.match]) found.set(candidate.concept, candidate);
  };

  for (const entry of VOCABULARY) {
    const normalisedAliases = entry.aliases.map((a) => normalise(a));
    const base = { concept: entry.concept, label: entry.label, objects: entry.objects, ...(entry.glossaryId ? { glossaryId: entry.glossaryId } : {}) };
    for (const [idx, alias] of normalisedAliases.entries()) {
      const original = entry.aliases[idx] ?? alias;
      if (alias === q) {
        consider({ ...base, match: idx === 0 ? 'exact' : 'alias', matched: original });
        continue;
      }
      // Multi-word alias contained in the query, or a query word equal to a single-word alias.
      if (alias.includes(' ') ? ` ${q} `.includes(` ${alias} `) : words.includes(alias)) {
        consider({ ...base, match: 'alias', matched: original });
        continue;
      }
      // Typo tolerance on single words only, never on short tokens.
      if (!alias.includes(' ') && alias.length >= 4) {
        for (const w of words) {
          if (w.length >= 4 && editDistance(w, alias) <= 1) {
            consider({ ...base, match: 'typo', matched: original, note: `Did you mean ${entry.label}? "${term.trim()}" looks like a typo of "${original}".` });
          }
        }
      }
    }
  }
  return [...found.values()].sort((a, b) => MATCH_RANK[a.match] - MATCH_RANK[b.match] || a.concept.localeCompare(b.concept));
}

/** Glossary entries whose term or question matches, for a "What is…?" panel. */
export function glossaryFor(term: string): readonly string[] {
  return suggest(term)
    .map((s) => s.glossaryId)
    .filter((id): id is string => id !== undefined && GLOSSARY.some((g) => g.id === id));
}
