import { describe, expect, it } from 'vitest';
import { LAB_FIXTURE, fixtureVariant } from './fixture.ts';
import { validateFixture } from './validate.ts';
import type { Fixture } from './types.ts';

const codes = (f: Fixture): string[] => validateFixture(f).issues.map((i) => i.code);

describe('validateFixture', () => {
  it('accepts the reference fixture and its rotated variant', () => {
    expect(validateFixture(LAB_FIXTURE)).toEqual({ ok: true, issues: [] });
    expect(validateFixture(fixtureVariant(1)).ok).toBe(true);
    expect(validateFixture(fixtureVariant(2))).toEqual({ ok: true, issues: [] });
  });

  it('flags overlapping rack units', () => {
    const f: Fixture = { ...LAB_FIXTURE, devices: LAB_FIXTURE.devices.map((d) => (d.id === 'GW-01' ? { ...d, units: [11, 11] as const } : d)) };
    const r = validateFixture(f);
    expect(r.ok).toBe(false);
    expect(r.issues.find((i) => i.code === 'units-overlap')?.ids).toEqual(['SW-01', 'GW-01']);
  });

  it('flags units outside 1–12 and inverted ranges', () => {
    const outside: Fixture = { ...LAB_FIXTURE, devices: LAB_FIXTURE.devices.map((d) => (d.id === 'PP-01' ? { ...d, units: [13, 13] as const } : d)) };
    expect(codes(outside)).toContain('units-out-of-range');
    const inverted: Fixture = { ...LAB_FIXTURE, devices: LAB_FIXTURE.devices.map((d) => (d.id === 'HV-01' ? { ...d, units: [7, 8] as const } : d)) };
    expect(codes(inverted)).toContain('units-inverted');
  });

  it('flags a port linked to a non-existent device and an asymmetric link', () => {
    const ghost: Fixture = { ...LAB_FIXTURE, ports: LAB_FIXTURE.ports.map((p) => (p.deviceId === 'SW-01' && p.port === '7' ? { ...p, linkTo: { deviceId: 'NAS-99', port: 'eth0' } } : p)) };
    expect(codes(ghost)).toContain('unknown-device');
    const oneWay: Fixture = { ...LAB_FIXTURE, ports: LAB_FIXTURE.ports.map((p) => (p.deviceId === 'NAS-01' && p.port === 'eth0' ? { ...p, linkTo: { deviceId: 'SW-01', port: '9' } } : p)) };
    expect(codes(oneWay)).toContain('link-asymmetric');
  });

  it('flags a guest hosted by a non-server and a datastore on a non-storage device', () => {
    const inv = LAB_FIXTURE.inventories.map((i) => ({ ...i, placements: i.placements.map((p) => (p.guestId === 'WEB-01' ? { ...p, hostId: 'SW-01' } : p)) }));
    expect(codes({ ...LAB_FIXTURE, inventories: inv })).toContain('host-not-server');
    const ds: Fixture = { ...LAB_FIXTURE, datastores: LAB_FIXTURE.datastores.map((d) => ({ ...d, backedBy: 'UPS-01' })) };
    expect(codes(ds)).toContain('datastore-not-storage');
  });

  it('flags duplicate and missing placements in one inventory', () => {
    const first = LAB_FIXTURE.inventories[0]!;
    const dup = { ...first, placements: [...first.placements, { ...first.placements[0]!, hostId: 'HV-02' }] };
    expect(codes({ ...LAB_FIXTURE, inventories: [dup, ...LAB_FIXTURE.inventories.slice(1)] })).toContain('placement-duplicate');
    const missing = { ...first, placements: first.placements.filter((p) => p.guestId !== 'VC-01') };
    const r = validateFixture({ ...LAB_FIXTURE, inventories: [missing, ...LAB_FIXTURE.inventories.slice(1)] });
    expect(r.issues.find((i) => i.code === 'placement-missing')?.ids).toEqual(['VC-01', 'inventory-2025-06-15']);
  });

  it('flags orphaned objects', () => {
    const orphanDevice: Fixture = { ...LAB_FIXTURE, devices: [...LAB_FIXTURE.devices, { ...LAB_FIXTURE.devices[0]!, id: 'KVM-01', units: [9, 9] as const }] };
    expect(codes(orphanDevice)).toContain('orphan-device');
    const orphanService: Fixture = { ...LAB_FIXTURE, services: [...LAB_FIXTURE.services, { ...LAB_FIXTURE.services[0]!, id: 'SVC-NONE', guestIds: [] }] };
    expect(codes(orphanService)).toContain('orphan-service');
  });

  it('flags missing source references', () => {
    const noSource = LAB_FIXTURE.guests.map((g) => (g.id === 'DC-02' ? ({ ...g, source: undefined } as unknown as (typeof LAB_FIXTURE.guests)[number]) : g));
    const r = validateFixture({ ...LAB_FIXTURE, guests: noSource });
    expect(r.issues.find((i) => i.code === 'missing-source')?.ids).toEqual(['DC-02']);
  });

  it('flags evidence about unknown subjects', () => {
    const ev = LAB_FIXTURE.evidence.map((e) => (e.id === 'E04' ? { ...e, subjectIds: ['WEB-99'] } : e));
    expect(codes({ ...LAB_FIXTURE, evidence: ev })).toContain('unknown-guest');
  });
});
