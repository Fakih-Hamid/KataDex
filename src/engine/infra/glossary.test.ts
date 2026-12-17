import { describe, expect, it } from 'vitest';
import { GLOSSARY, glossaryEntry } from './glossary.ts';
import { LAB_FIXTURE } from './fixture.ts';
import { VOCABULARY } from './query.ts';

const knownIds = new Set<string>([
  ...LAB_FIXTURE.devices.map((d) => d.id),
  ...LAB_FIXTURE.guests.map((g) => g.id),
  ...LAB_FIXTURE.datastores.map((d) => d.id),
  ...LAB_FIXTURE.services.map((s) => s.id),
  ...LAB_FIXTURE.segments.map((s) => s.id),
  ...LAB_FIXTURE.evidence.map((e) => e.id),
  ...LAB_FIXTURE.virtualSwitches.map((v) => v.id),
  ...LAB_FIXTURE.portGroups.map((p) => p.id),
]);

describe('glossary', () => {
  it('has the required entries', () => {
    for (const id of ['rack-unit', 'patch-panel', 'switch', 'gateway', 'hypervisor', 'esxi', 'vcenter', 'guest', 'datastore', 'nas', 'ups', 'ad-ds', 'domain-controller', 'dns', 'dhcp', 'snapshot-backup-restore']) {
      expect(glossaryEntry(id), id).toBeDefined();
    }
  });

  it('references only existing fixture IDs and glossary IDs', () => {
    for (const e of GLOSSARY) {
      for (const o of e.objects) expect(knownIds.has(o), `${e.id} → ${o}`).toBe(true);
      for (const r of e.related) expect(GLOSSARY.some((g) => g.id === r), `${e.id} → ${r}`).toBe(true);
    }
    for (const v of VOCABULARY) {
      for (const o of v.objects) expect(knownIds.has(o), `${v.concept} → ${o}`).toBe(true);
      if (v.glossaryId) expect(GLOSSARY.some((g) => g.id === v.glossaryId)).toBe(true);
    }
  });

  it('puts the learner question before the formal term and explains why', () => {
    const h = glossaryEntry('hypervisor')!;
    expect(h.learnerQuestion).toBe('Which machine runs this server?');
    expect(h.term).toMatch(/Virtualisation host/);
    for (const e of GLOSSARY) {
      expect(e.why.length).toBeGreaterThan(10);
      expect(e.problem.length).toBeGreaterThan(5);
    }
  });

  it('keeps ESXi and vCenter as separate entries', () => {
    expect(glossaryEntry('esxi')!.definition).toMatch(/not vCenter/);
    expect(glossaryEntry('vcenter')!.definition).toMatch(/not the hypervisor/);
  });
});
