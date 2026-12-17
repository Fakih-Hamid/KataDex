import { describe, expect, it } from 'vitest';
import { EARLIER_SCENARIO_DATE, LAB_FIXTURE, SCENARIO_DATE } from './fixture.ts';
import { EMPTY_VIEW_MESSAGE, applyRackFilters, editDistance, glossaryFor, kindOf, normalise, objectsAt, relatedTo, suggest } from './query.ts';
import { GLOSSARY } from './glossary.ts';

describe('objectsAt', () => {
  it('reads the June inventory by default and the March inventory for earlier dates', () => {
    const june = objectsAt(LAB_FIXTURE);
    expect(june.inventory.id).toBe('inventory-2025-06-15');
    expect(june.placementOf('FILE-01')?.hostId).toBe('HV-02');
    const march = objectsAt(LAB_FIXTURE, EARLIER_SCENARIO_DATE);
    expect(march.placementOf('FILE-01')?.hostId).toBe('HV-01');
    expect(objectsAt(LAB_FIXTURE, '2025-04-10').inventory.id).toBe('inventory-2025-03-01');
    expect(objectsAt(LAB_FIXTURE, '2024-01-01').inventory.id).toBe('inventory-2025-03-01');
  });

  it('answers "what is at U07" and the full height of HV-01', () => {
    const view = objectsAt(LAB_FIXTURE);
    const dev = view.deviceAtUnit(7);
    expect(dev?.id).toBe('HV-01');
    expect(dev!.units![0] - dev!.units![1] + 1).toBe(2);
    expect(view.deviceAtUnit(9)).toBeUndefined();
    expect(view.guestsOn('HV-01').map((g) => g.id).sort()).toEqual(['DC-01', 'WEB-01']);
  });
});

describe('relatedTo', () => {
  it('relates WEB-01 to HV-01 through hosting', () => {
    const r = relatedTo(LAB_FIXTURE, 'WEB-01');
    expect(r.kind).toBe('guest');
    expect(r.groups.hosting.map((x) => x.id)).toContain('HV-01');
    expect(r.groups.hosting.find((x) => x.id === 'HV-01')?.role).toBe('runs on');
    expect(r.groups.hosting.map((x) => x.id)).toContain('DS-01');
    expect(r.groups.hosting.map((x) => x.id)).toContain('SVC-PORTAL');
    expect(r.groups['network-membership'].map((x) => x.id)).toEqual(['server']);
    expect(r.groups['app-dependency'].map((x) => x.id)).toEqual(['SVC-DIR']);
    expect(r.highlighted).toContain('HV-01');
    // Context is kept: the view does not drop unrelated objects; the UI dims them.
    expect(r.highlighted).not.toContain('HV-02');
  });

  it('keeps VC-01 hosted-by HV-02 and VC-01 manages HV-01/HV-02 as distinct edges', () => {
    const r = relatedTo(LAB_FIXTURE, 'VC-01');
    expect(r.groups.hosting.filter((x) => x.role === 'runs on').map((x) => x.id)).toEqual(['HV-02']);
    expect(r.groups.management.map((x) => x.id).sort()).toEqual(['HV-01', 'HV-02']);
    expect(r.groups.management.every((x) => x.role === 'manages')).toBe(true);
    const hv02 = relatedTo(LAB_FIXTURE, 'HV-02');
    expect(hv02.groups.hosting.find((x) => x.id === 'VC-01')?.role).toBe('hosts');
    expect(hv02.groups.management.find((x) => x.id === 'VC-01')?.role).toBe('managed by');
    const hv01 = relatedTo(LAB_FIXTURE, 'HV-01');
    expect(hv01.groups.hosting.map((x) => x.id)).not.toContain('VC-01');
    expect(hv01.groups.management.map((x) => x.id)).toContain('VC-01');
  });

  it('shows placement differences between the two inventories', () => {
    expect(relatedTo(LAB_FIXTURE, 'FILE-01', SCENARIO_DATE).groups.hosting.find((x) => x.role === 'runs on')?.id).toBe('HV-02');
    expect(relatedTo(LAB_FIXTURE, 'FILE-01', EARLIER_SCENARIO_DATE).groups.hosting.find((x) => x.role === 'runs on')?.id).toBe('HV-01');
  });

  it('never infers one claim from another: segments carry permitted flows, cables do not', () => {
    const sw = relatedTo(LAB_FIXTURE, 'SW-01');
    expect(sw.groups['physical-link'].length).toBeGreaterThan(0);
    expect(sw.groups['permitted-flow']).toEqual([]);
    const mgmt = relatedTo(LAB_FIXTURE, 'mgmt');
    expect(mgmt.groups['permitted-flow'].map((x) => x.id)).toContain('server');
    expect(mgmt.groups['physical-link']).toEqual([]);
    expect(kindOf(LAB_FIXTURE, 'mgmt')).toBe('segment');
  });
});

describe('applyRackFilters', () => {
  it('guest OS Windows Server returns three guests', () => {
    const r = applyRackFilters(LAB_FIXTURE, SCENARIO_DATE, { guestOs: ['Windows Server 2022'] });
    expect([...r.matchingGuestIds].sort()).toEqual(['DC-01', 'DC-02', 'FILE-01']);
    expect(r.matchingGuestIds.length).toBe(3);
    expect(r.matchingDeviceIds).toEqual([]);
    expect([...r.highlightedAncestors].sort()).toEqual(['DS-01', 'HV-01', 'HV-02', 'NAS-01']);
  });

  it('role AD DS returns two', () => {
    const r = applyRackFilters(LAB_FIXTURE, SCENARIO_DATE, { serviceRole: ['AD DS'] });
    expect([...r.matchingGuestIds].sort()).toEqual(['DC-01', 'DC-02']);
  });

  it('Windows Server AND host HV-02 returns DC-02 and FILE-01', () => {
    const r = applyRackFilters(LAB_FIXTURE, SCENARIO_DATE, { guestOs: ['Windows Server 2022'], host: ['HV-02'] });
    expect([...r.matchingGuestIds].sort()).toEqual(['DC-02', 'FILE-01']);
    expect(r.activeFacets).toEqual(['guestOs', 'host']);
  });

  it('uses OR within a facet', () => {
    const r = applyRackFilters(LAB_FIXTURE, SCENARIO_DATE, { guestOs: ['Windows Server 2022', 'Ubuntu Server 24.04'] });
    expect(r.matchingGuestIds.length).toBe(4);
  });

  it('counts distinct matching guest IDs, not ancestors', () => {
    const r = applyRackFilters(LAB_FIXTURE, SCENARIO_DATE, { guestOs: ['Windows Server 2022'] });
    expect(r.counts.guestOs['Windows Server 2022']).toBe(3);
    expect(r.counts.host['HV-02']).toBe(2);
    expect(r.counts.host['HV-01']).toBe(1);
    expect(r.counts.serviceRole['AD DS']).toBe(2);
    expect(r.counts.evidence['has-evidence']).toBe(1);
    expect(new Set(r.matchingGuestIds).size).toBe(r.matchingGuestIds.length);
  });

  it('clearing filters restores everything', () => {
    const r = applyRackFilters(LAB_FIXTURE, SCENARIO_DATE, {});
    expect(r.matchingGuestIds.length).toBe(5);
    expect(r.matchingDeviceIds.length).toBe(8);
    expect(r.message).toBeUndefined();
    expect(r.relaxable).toBeUndefined();
    expect(r.activeFacets).toEqual([]);
  });

  it('an empty filtered view says nothing about absence of evidence and names a relaxable facet', () => {
    const r = applyRackFilters(LAB_FIXTURE, SCENARIO_DATE, { guestOs: ['Ubuntu Server 24.04'], host: ['HV-02'] });
    expect(r.matchingGuestIds).toEqual([]);
    expect(r.message).toBe(EMPTY_VIEW_MESSAGE);
    expect(r.message).toMatch(/says nothing about absence of evidence/);
    expect(['guestOs', 'host']).toContain(r.relaxable);
  });

  it('scenario time changes the host facet result', () => {
    const march = applyRackFilters(LAB_FIXTURE, EARLIER_SCENARIO_DATE, { guestOs: ['Windows Server 2022'], host: ['HV-02'] });
    expect(march.matchingGuestIds).toEqual(['DC-02']);
    expect(march.counts.scenarioTime[SCENARIO_DATE]).toBe(2);
    expect(march.counts.scenarioTime[EARLIER_SCENARIO_DATE]).toBe(1);
  });

  it('device class and segment facets match devices directly', () => {
    const r = applyRackFilters(LAB_FIXTURE, SCENARIO_DATE, { deviceClass: ['switch', 'ups'] });
    expect([...r.matchingDeviceIds].sort()).toEqual(['SW-01', 'UPS-01']);
    expect(r.matchingGuestIds).toEqual([]);
    expect(r.message).toBeUndefined();
    const seg = applyRackFilters(LAB_FIXTURE, SCENARIO_DATE, { segment: ['storage'] });
    expect([...seg.matchingDeviceIds].sort()).toEqual(['GW-01', 'HV-01', 'HV-02', 'NAS-01']);
    expect(seg.matchingGuestIds).toEqual([]);
    const evidence = applyRackFilters(LAB_FIXTURE, SCENARIO_DATE, { evidence: ['no-evidence'] });
    expect([...evidence.matchingGuestIds].sort()).toEqual(['DC-01', 'DC-02', 'VC-01']);
  });
});

describe('suggest', () => {
  it('normalises accents and computes edit distance', () => {
    expect(normalise('Contrôleur de domaine')).toBe('controleur de domaine');
    expect(editDistance('eswi', 'esxi')).toBe(1);
    expect(editDistance('vcenter', 'esxi')).toBeGreaterThan(1);
  });

  it('ESWi suggests ESXi with the correct product name and never vCenter', () => {
    const s = suggest('ESWi');
    expect(s[0]?.concept).toBe('esxi');
    expect(s[0]?.label).toBe('ESXi');
    expect(s[0]?.match).toBe('typo');
    expect(s[0]?.note).toMatch(/ESXi/);
    expect(s.map((x) => x.concept)).not.toContain('vcenter');
  });

  it('keeps ESXi and vCenter as separate concepts', () => {
    expect(suggest('vCenter').map((x) => x.concept)).toEqual(['vcenter']);
    expect(suggest('ESXi').map((x) => x.concept)).toEqual(['esxi']);
    expect(suggest('vcentre').map((x) => x.concept)).toEqual(['vcenter']);
    expect(suggest('vcentre').map((x) => x.concept)).not.toContain('esxi');
  });

  it('matches the brief vocabulary in French and English', () => {
    expect(suggest('baie')[0]?.concept).toBe('rack');
    expect(suggest('hôte')[0]?.concept).toBe('host');
    expect(suggest('hyperviseur')[0]?.concept).toBe('host');
    expect(suggest('hypervisor')[0]?.concept).toBe('host');
    expect(suggest('VM')[0]?.concept).toBe('vm');
    expect(suggest('AD')[0]?.concept).toBe('ad');
    expect(suggest('annuaire')[0]?.concept).toBe('ad');
    expect(suggest('directory')[0]?.concept).toBe('ad');
    expect(suggest('contrôleur de domaine')[0]?.concept).toBe('domain-controller');
    expect(suggest('domain controller')[0]?.concept).toBe('domain-controller');
    expect(suggest('sauvegarde')[0]?.concept).toBe('backup');
    expect(suggest('backup')[0]?.concept).toBe('backup');
    expect(suggest('restauration')[0]?.concept).toBe('restore');
    expect(suggest('restore')[0]?.concept).toBe('restore');
  });

  it('tolerates one typo on words of four letters or more, never on short tokens', () => {
    expect(suggest('sauvegrade')[0]?.concept).toBe('backup');
    expect(suggest('hypervisr')[0]?.concept).toBe('host');
    expect(suggest('VN')).toEqual([]);
    expect(suggest('')).toEqual([]);
  });

  it('answers an ordinary question', () => {
    const s = suggest('où tourne mon serveur de fichiers');
    expect(s.map((x) => x.concept)).toContain('file-service');
    expect(s.find((x) => x.concept === 'file-service')?.objects).toContain('FILE-01');
  });

  it('maps suggestions to existing glossary entries', () => {
    expect(glossaryFor('ESWi')).toEqual(['esxi']);
    for (const g of glossaryFor('sauvegarde')) expect(GLOSSARY.some((e) => e.id === g)).toBe(true);
  });
});
