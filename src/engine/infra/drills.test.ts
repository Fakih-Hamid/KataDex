import { describe, expect, it } from 'vitest';
import { DRILLS, DRILL_KINDS, drillExpected, drillFromSeed, gradeDrill } from './drills.ts';
import { fixtureVariant } from './fixture.ts';
import { validateFixture } from './validate.ts';

describe('drills', () => {
  it('generates three canonical drills per kind with stable IDs', () => {
    expect(DRILLS.length).toBe(DRILL_KINDS.length * 3);
    expect(new Set(DRILLS.map((d) => d.id)).size).toBe(DRILLS.length);
    expect(DRILLS.map((d) => d.id)).toContain('infra-i01-unit-lookup-a');
    expect(drillFromSeed('unit-lookup', 0)).toEqual(drillFromSeed('unit-lookup', 0));
  });

  it('drill objects never carry the expected answer', () => {
    for (const d of DRILLS) expect(JSON.stringify(d)).not.toMatch(/"expected"|"explanation"|"fields":\{/);
  });

  it('I01: what is at U07, full height of HV-01, server vs guest', () => {
    const u7 = drillFromSeed('unit-lookup', 0);
    expect(u7.question).toBe('What is installed at U07?');
    expect(drillExpected(u7).single).toBe('HV-01');
    expect(gradeDrill(u7, { choice: 'HV-01' }, { assisted: false }).outcome).toBe('success');
    expect(gradeDrill(u7, { choice: 'HV-01' }, { assisted: true }).outcome).toBe('assisted');
    expect(gradeDrill(u7, { choice: 'DC-01' }, { assisted: false }).misconception).toBe('guest-treated-as-device');
    const blank = drillFromSeed('unit-lookup', 2);
    expect(drillExpected(blank).single).toBe('blank');
    const h = drillFromSeed('device-height', 3); // HV-01 on rotated fixture
    expect(h.question).toMatch(/HV-01/);
    expect(drillExpected(h).number).toBe(2);
    expect(gradeDrill(h, { number: 1 }, { assisted: false }).misconception).toBe('counted-single-unit');
    const svg = drillFromSeed('server-vs-guest', 0);
    expect(drillExpected(svg).single).toBe('guest');
    expect(gradeDrill(svg, { choice: 'physical-device' }, { assisted: false }).misconception).toBe('guest-treated-as-device');
  });

  it('rotated positions stay coherent across views and the register', () => {
    const rotated = fixtureVariant(1);
    expect(validateFixture(rotated).ok).toBe(true);
    const u7 = drillFromSeed('unit-lookup', 1);
    expect(u7.fixtureSeed).toBe(1);
    expect(u7.question).toBe('What is installed at U11?');
    const u5 = { ...drillFromSeed('unit-lookup', 1), entryPoint: { view: 'rack' as const, id: 'U5' } };
    expect(drillExpected(u5).single).toBe('HV-01');
    expect(rotated.evidence.find((e) => e.id === 'E01')!.detail).toMatch(/U07–U08/);
  });

  it('I04: locate a guest, its host and datastore on a dated inventory', () => {
    const june = drillFromSeed('locate-guest', 0);
    expect(june.question).toMatch(/FILE-01/);
    expect(drillExpected(june).fields).toEqual({ hostId: 'HV-02', datastoreId: 'DS-01' });
    expect(gradeDrill(june, { fields: { hostId: 'hv-02', datastoreId: 'ds-01' } }, { assisted: false }).outcome).toBe('success');
    const wrongDate = gradeDrill(june, { fields: { hostId: 'HV-01', datastoreId: 'DS-01' } }, { assisted: false });
    expect(wrongDate.misconception).toBe('other-inventory-date');
    const march = drillFromSeed('locate-guest', 5); // FILE-01 again, March
    expect(march.date).toBe('2025-03-01');
    expect(drillExpected(march).fields?.['hostId']).toBe('HV-01');
  });

  it('reverse lookups: service → device and device → affected services', () => {
    const svc = drillFromSeed('service-to-device', 1); // SVC-DIR
    expect(svc.question).toMatch(/SVC-DIR/);
    expect(drillExpected(svc).multi).toEqual(['HV-01', 'HV-02']);
    expect(gradeDrill(svc, { choices: ['HV-02', 'HV-01'] }, { assisted: false }).outcome).toBe('success');
    const dev = drillFromSeed('device-to-services', 0); // HV-01, June
    expect(drillExpected(dev).multi).toEqual(['SVC-DIR', 'SVC-PORTAL']);
    const partial = gradeDrill(dev, { choices: ['SVC-PORTAL'] }, { assisted: false });
    expect(partial.misconception).toBe('affected-means-down');
    const nas = drillFromSeed('device-to-services', 2);
    expect(drillExpected(nas).multi).toEqual(['SVC-DIR', 'SVC-FILES', 'SVC-MGMT', 'SVC-PORTAL']);
  });

  it('ESXi vs vCenter and hosting vs management', () => {
    expect(drillExpected(drillFromSeed('esxi-vs-vcenter', 0)).single).toBe('vcenter');
    expect(gradeDrill(drillFromSeed('esxi-vs-vcenter', 0), { choice: 'esxi' }, { assisted: false }).misconception).toBe('esxi-vcenter-merged');
    expect(drillExpected(drillFromSeed('esxi-vs-vcenter', 1)).single).toBe('esxi');
    expect(drillExpected(drillFromSeed('esxi-vs-vcenter', 2)).single).toBe('hosting');
    expect(gradeDrill(drillFromSeed('esxi-vs-vcenter', 2), { choice: 'management' }, { assisted: false }).misconception).toBe('hosting-management-confused');
  });

  it('cable, VLAN and permitted flow are separate claims', () => {
    expect(drillExpected(drillFromSeed('claim-kind', 0)).single).toBe('physical-link');
    expect(drillExpected(drillFromSeed('claim-kind', 1)).single).toBe('network-membership');
    const flow = drillFromSeed('claim-kind', 2);
    expect(drillExpected(flow).single).toBe('check-flow');
    expect(gradeDrill(flow, { choice: 'yes-vlan' }, { assisted: false }).misconception).toBe('inferred-flow-from-vlan');
    expect(gradeDrill(flow, { choice: 'yes-cable' }, { assisted: false }).misconception).toBe('inferred-vlan-from-cable');
  });

  it('I05: associates a supplied event with its server and date', () => {
    const d = drillFromSeed('event-to-server', 0);
    expect(drillExpected(d).fields).toEqual({ serverId: 'FILE-01', date: '2025-06-14' });
    expect(gradeDrill(d, { fields: { serverId: 'DC-01', date: '2025-06-14' } }, { assisted: false }).misconception).toBe('wrong-machine');
  });
});
