/**
 * Fixture validator. Runs on the reference fixture in tests and on any variant
 * before it is used for a drill. Rendering is validated separately.
 */
import type { Fixture } from './types.ts';
import { isDateOnly } from './time.ts';

export type IssueCode =
  | 'units-out-of-range'
  | 'units-inverted'
  | 'units-overlap'
  | 'duplicate-id'
  | 'unknown-device'
  | 'unknown-guest'
  | 'unknown-datastore'
  | 'unknown-service'
  | 'unknown-segment'
  | 'unknown-port'
  | 'unknown-vswitch'
  | 'unknown-portgroup'
  | 'host-not-server'
  | 'datastore-not-storage'
  | 'placement-duplicate'
  | 'placement-missing'
  | 'placement-date-mismatch'
  | 'orphan-guest'
  | 'orphan-device'
  | 'orphan-service'
  | 'orphan-datastore'
  | 'link-asymmetric'
  | 'self-link'
  | 'missing-source'
  | 'invalid-date'
  | 'management-self';

export interface ValidationIssue {
  code: IssueCode;
  message: string;
  ids: readonly string[];
}

export interface ValidationResult {
  ok: boolean;
  issues: readonly ValidationIssue[];
}

interface Sourced {
  source?: { doc?: string; at?: string } | undefined;
}

export function validateFixture(fixture: Fixture): ValidationResult {
  const issues: ValidationIssue[] = [];
  const push = (code: IssueCode, message: string, ids: readonly string[]): void => {
    issues.push({ code, message, ids });
  };

  const deviceById = new Map(fixture.devices.map((d) => [d.id, d] as const));
  const guestById = new Map(fixture.guests.map((g) => [g.id, g] as const));
  const datastoreById = new Map(fixture.datastores.map((d) => [d.id, d] as const));
  const serviceById = new Map(fixture.services.map((s) => [s.id, s] as const));
  const segmentIds = new Set(fixture.segments.map((s) => s.id));
  const vswitchById = new Map(fixture.virtualSwitches.map((v) => [v.id, v] as const));
  const portGroupById = new Map(fixture.portGroups.map((p) => [p.id, p] as const));

  // Duplicate IDs across all identified collections.
  const seen = new Set<string>();
  for (const id of [
    ...fixture.devices.map((d) => d.id),
    ...fixture.guests.map((g) => g.id),
    ...fixture.datastores.map((d) => d.id),
    ...fixture.services.map((s) => s.id),
    ...fixture.evidence.map((e) => e.id),
  ]) {
    if (seen.has(id)) push('duplicate-id', `Identifier "${id}" is used more than once.`, [id]);
    seen.add(id);
  }

  // Rack units.
  const occupancy = new Map<number, string>();
  for (const d of fixture.devices) {
    if (!d.units) continue;
    const [top, bottom] = d.units;
    if (top < bottom) {
      push('units-inverted', `${d.id}: units must be [top, bottom] with top >= bottom.`, [d.id]);
      continue;
    }
    if (bottom < 1 || top > fixture.rackUnits) {
      push('units-out-of-range', `${d.id}: units ${top}–${bottom} fall outside 1–${fixture.rackUnits}.`, [d.id]);
      continue;
    }
    for (let u = bottom; u <= top; u += 1) {
      const other = occupancy.get(u);
      if (other) push('units-overlap', `U${u} is claimed by both ${other} and ${d.id}.`, [other, d.id]);
      else occupancy.set(u, d.id);
    }
  }

  // Ports and physical links.
  const portKey = (deviceId: string, port: string): string => `${deviceId}/${port}`;
  const portIndex = new Map(fixture.ports.map((p) => [portKey(p.deviceId, p.port), p] as const));
  for (const p of fixture.ports) {
    if (!deviceById.has(p.deviceId)) push('unknown-device', `Port ${p.port} belongs to unknown device ${p.deviceId}.`, [p.deviceId]);
    if (p.linkTo) {
      if (p.linkTo.deviceId === p.deviceId && p.linkTo.port === p.port) {
        push('self-link', `${p.deviceId}/${p.port} is linked to itself.`, [p.deviceId]);
      }
      if (!deviceById.has(p.linkTo.deviceId)) {
        push('unknown-device', `${p.deviceId}/${p.port} links to unknown device ${p.linkTo.deviceId}.`, [p.deviceId, p.linkTo.deviceId]);
      } else {
        const far = portIndex.get(portKey(p.linkTo.deviceId, p.linkTo.port));
        if (!far) {
          push('unknown-port', `${p.deviceId}/${p.port} links to undeclared port ${p.linkTo.deviceId}/${p.linkTo.port}.`, [p.deviceId, p.linkTo.deviceId]);
        } else if (!far.linkTo || far.linkTo.deviceId !== p.deviceId || far.linkTo.port !== p.port) {
          push('link-asymmetric', `${p.deviceId}/${p.port} links to ${p.linkTo.deviceId}/${p.linkTo.port} but not back.`, [p.deviceId, p.linkTo.deviceId]);
        } else if (far.kind !== p.kind) {
          push('link-asymmetric', `${p.deviceId}/${p.port} (${p.kind}) links to a ${far.kind} port.`, [p.deviceId, p.linkTo.deviceId]);
        }
      }
    }
  }
  for (const sp of fixture.switchPorts) {
    if (!portIndex.has(portKey(sp.deviceId, sp.port))) {
      push('unknown-port', `VLAN configuration refers to undeclared port ${sp.deviceId}/${sp.port}.`, [sp.deviceId]);
    }
  }

  // Virtualisation objects.
  for (const v of fixture.virtualSwitches) {
    const host = deviceById.get(v.hostId);
    if (!host) push('unknown-device', `${v.id} belongs to unknown host ${v.hostId}.`, [v.id, v.hostId]);
    else if (host.class !== 'server') push('host-not-server', `${v.id} is on ${v.hostId}, which is not a server.`, [v.id, v.hostId]);
    for (const uplink of v.uplinks) {
      if (!portIndex.has(portKey(v.hostId, uplink))) push('unknown-port', `${v.id} uplink ${uplink} is not a declared port of ${v.hostId}.`, [v.id, v.hostId]);
    }
  }
  for (const pg of fixture.portGroups) {
    if (!vswitchById.has(pg.vswitchId)) push('unknown-vswitch', `${pg.id} refers to unknown virtual switch ${pg.vswitchId}.`, [pg.id, pg.vswitchId]);
    if (!segmentIds.has(pg.segmentId)) push('unknown-segment', `${pg.id} refers to unknown segment ${pg.segmentId}.`, [pg.id, pg.segmentId]);
  }
  for (const ga of fixture.guestAdapters) {
    if (!guestById.has(ga.guestId)) push('unknown-guest', `Adapter refers to unknown guest ${ga.guestId}.`, [ga.guestId]);
    const pg = portGroupById.get(ga.portGroupId);
    if (!pg) push('unknown-portgroup', `${ga.guestId} adapter refers to unknown port group ${ga.portGroupId}.`, [ga.guestId, ga.portGroupId]);
  }
  for (const m of fixture.segmentMemberships) {
    if (!deviceById.has(m.memberId) && !guestById.has(m.memberId)) push('unknown-device', `Segment membership refers to unknown object ${m.memberId}.`, [m.memberId]);
    if (!segmentIds.has(m.segmentId)) push('unknown-segment', `${m.memberId} refers to unknown segment ${m.segmentId}.`, [m.memberId, m.segmentId]);
  }
  for (const ds of fixture.datastores) {
    const backing = deviceById.get(ds.backedBy);
    if (!backing) push('unknown-device', `${ds.id} is backed by unknown device ${ds.backedBy}.`, [ds.id, ds.backedBy]);
    else if (backing.class !== 'storage') push('datastore-not-storage', `${ds.id} is backed by ${ds.backedBy}, which is not a storage device.`, [ds.id, ds.backedBy]);
  }

  // Placements per inventory.
  for (const inv of fixture.inventories) {
    if (!isDateOnly(inv.at)) push('invalid-date', `Inventory ${inv.id} has an invalid date ${inv.at}.`, [inv.id]);
    const placed = new Set<string>();
    for (const p of inv.placements) {
      if (placed.has(p.guestId)) push('placement-duplicate', `${p.guestId} is placed twice in ${inv.id}.`, [p.guestId, inv.id]);
      placed.add(p.guestId);
      if (p.at !== inv.at) push('placement-date-mismatch', `${p.guestId} placement is dated ${p.at} inside inventory ${inv.id} (${inv.at}).`, [p.guestId, inv.id]);
      if (!guestById.has(p.guestId)) push('unknown-guest', `${inv.id} places unknown guest ${p.guestId}.`, [p.guestId, inv.id]);
      const host = deviceById.get(p.hostId);
      if (!host) push('unknown-device', `${p.guestId} is placed on unknown host ${p.hostId}.`, [p.guestId, p.hostId]);
      else if (host.class !== 'server') push('host-not-server', `${p.guestId} is placed on ${p.hostId}, which is not a server.`, [p.guestId, p.hostId]);
      if (!datastoreById.has(p.datastoreId)) push('unknown-datastore', `${p.guestId} is stored on unknown datastore ${p.datastoreId}.`, [p.guestId, p.datastoreId]);
    }
    for (const g of fixture.guests) {
      if (!placed.has(g.id)) push('placement-missing', `${g.id} has no placement in ${inv.id}.`, [g.id, inv.id]);
    }
  }

  // Services, management, dependencies, evidence.
  for (const s of fixture.services) {
    if (s.guestIds.length === 0) push('orphan-service', `${s.id} is provided by no guest.`, [s.id]);
    for (const gid of s.guestIds) if (!guestById.has(gid)) push('unknown-guest', `${s.id} refers to unknown guest ${gid}.`, [s.id, gid]);
  }
  for (const g of fixture.guests) {
    for (const sid of g.services) if (!serviceById.has(sid)) push('unknown-service', `${g.id} refers to unknown service ${sid}.`, [g.id, sid]);
    const provides = fixture.services.some((s) => s.guestIds.includes(g.id));
    if (!provides && g.services.length === 0) push('orphan-guest', `${g.id} provides no service.`, [g.id]);
  }
  for (const m of fixture.managementLinks) {
    if (m.managerId === m.managedId) push('management-self', `${m.managerId} manages itself.`, [m.managerId]);
    if (!guestById.has(m.managerId) && !deviceById.has(m.managerId)) push('unknown-guest', `Manager ${m.managerId} is unknown.`, [m.managerId]);
    if (!deviceById.has(m.managedId) && !guestById.has(m.managedId)) push('unknown-device', `Managed object ${m.managedId} is unknown.`, [m.managedId]);
  }
  for (const d of fixture.appDependencies) {
    const known = (id: string): boolean => guestById.has(id) || serviceById.has(id) || deviceById.has(id);
    if (!known(d.fromId)) push('unknown-guest', `Dependency source ${d.fromId} is unknown.`, [d.fromId]);
    if (!known(d.toId)) push('unknown-service', `Dependency target ${d.toId} is unknown.`, [d.toId]);
  }
  for (const f of fixture.permittedFlows) {
    if (!segmentIds.has(f.fromSegment)) push('unknown-segment', `Flow refers to unknown segment ${f.fromSegment}.`, [f.fromSegment]);
    if (!segmentIds.has(f.toSegment)) push('unknown-segment', `Flow refers to unknown segment ${f.toSegment}.`, [f.toSegment]);
  }
  for (const e of fixture.evidence) {
    if (!isDateOnly(e.date)) push('invalid-date', `${e.id} has an invalid date ${e.date}.`, [e.id]);
    for (const sid of e.subjectIds) {
      if (!guestById.has(sid) && !deviceById.has(sid) && !serviceById.has(sid)) push('unknown-guest', `${e.id} refers to unknown subject ${sid}.`, [e.id, sid]);
    }
  }
  for (const r of fixture.backupReports) {
    if (!guestById.has(r.guestId)) push('unknown-guest', `Backup report ${r.jobId} refers to unknown guest ${r.guestId}.`, [r.jobId, r.guestId]);
  }
  if (!deviceById.has(fixture.upsLoad.deviceId)) push('unknown-device', `UPS load summary refers to unknown device ${fixture.upsLoad.deviceId}.`, [fixture.upsLoad.deviceId]);

  // Orphaned devices: a rack device must appear in at least one claim (cable, power, hosting, membership).
  const referencedDevices = new Set<string>();
  for (const p of fixture.ports) {
    referencedDevices.add(p.deviceId);
    if (p.linkTo) referencedDevices.add(p.linkTo.deviceId);
  }
  for (const inv of fixture.inventories) for (const p of inv.placements) referencedDevices.add(p.hostId);
  for (const m of fixture.segmentMemberships) referencedDevices.add(m.memberId);
  for (const ds of fixture.datastores) referencedDevices.add(ds.backedBy);
  for (const d of fixture.devices) {
    if (!referencedDevices.has(d.id)) push('orphan-device', `${d.id} is referenced by no cable, placement, membership or datastore.`, [d.id]);
  }
  for (const ds of fixture.datastores) {
    const used = fixture.inventories.some((inv) => inv.placements.some((p) => p.datastoreId === ds.id));
    if (!used) push('orphan-datastore', `${ds.id} stores no guest in any inventory.`, [ds.id]);
  }

  // Missing source references.
  const checkSource = (label: string, id: string, rec: Sourced): void => {
    if (!rec.source || !rec.source.doc || !rec.source.at) push('missing-source', `${label} ${id} has no source document.`, [id]);
    else if (!isDateOnly(rec.source.at)) push('invalid-date', `${label} ${id} has an invalid source date ${rec.source.at}.`, [id]);
  };
  fixture.devices.forEach((d) => checkSource('Device', d.id, d));
  fixture.guests.forEach((g) => checkSource('Guest', g.id, g));
  fixture.inventories.forEach((inv) => inv.placements.forEach((p) => checkSource('Placement', `${p.guestId}@${inv.id}`, p)));
  fixture.segments.forEach((s) => checkSource('Segment', s.id, s));
  fixture.ports.forEach((p) => checkSource('Port', `${p.deviceId}/${p.port}`, p));
  fixture.switchPorts.forEach((p) => checkSource('Switch port', `${p.deviceId}/${p.port}`, p));
  fixture.virtualSwitches.forEach((v) => checkSource('Virtual switch', v.id, v));
  fixture.portGroups.forEach((p) => checkSource('Port group', p.id, p));
  fixture.guestAdapters.forEach((a) => checkSource('Adapter', `${a.guestId}/${a.adapter}`, a));
  fixture.segmentMemberships.forEach((m) => checkSource('Membership', `${m.memberId}/${m.segmentId}`, m));
  fixture.datastores.forEach((d) => checkSource('Datastore', d.id, d));
  fixture.services.forEach((s) => checkSource('Service', s.id, s));
  fixture.managementLinks.forEach((m) => checkSource('Management link', `${m.managerId}->${m.managedId}`, m));
  fixture.appDependencies.forEach((d) => checkSource('Dependency', `${d.fromId}->${d.toId}`, d));
  fixture.permittedFlows.forEach((f) => checkSource('Flow', `${f.fromSegment}->${f.toSegment}`, f));
  fixture.evidence.forEach((e) => checkSource('Evidence', e.id, e));
  fixture.backupReports.forEach((r) => checkSource('Backup report', r.jobId, r));
  checkSource('UPS load summary', fixture.upsLoad.deviceId, fixture.upsLoad);

  return { ok: issues.length === 0, issues };
}
