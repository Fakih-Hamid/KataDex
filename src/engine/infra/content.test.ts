import { describe, expect, it } from 'vitest';
import { lesson as lessonSchema, skillsFile } from '../../content/schema.ts';
import skillsJson from '../../content/skills/infra.json';
import lessonJson from '../../content/lessons/infra-i10-restore.json';
import { listScenarioIds } from './index.ts';
import { EARLIER_SCENARIO_DATE, LAB_FIXTURE, SCENARIO_DATE } from './fixture.ts';
import { objectsAt } from './query.ts';
import { validateFixture } from './validate.ts';
import { KATA_LAYOUT, KATA_MODULES, kataTaskById } from './kata.ts';
import { manifest, skillsForModule } from '../../content/manifest/index.ts';

const REQUIRED_SKILLS = [
  'infra.rack.read-unit',
  'infra.rack.server-vs-guest',
  'infra.locate.service-host',
  'infra.concept.esxi-vs-vcenter',
  'infra.evidence.backup-vs-restore',
  'infra.evidence.scoped-conclusion',
  'infra.network.cable-vlan-flow',
  // Kata expansion: every module I01–I12 playable.
  'infra.cabling.follow-port',
  'infra.cabling.missing-label',
  'infra.power.path',
  'infra.network.adapter-to-port',
  'infra.network.reachability-unknown',
  'infra.winserver.roles',
  'infra.winserver.event-to-server',
  'infra.ad.ou-vs-group',
  'infra.ad.effective-access',
  'infra.ad.dc-vs-fileserver',
  'infra.ad.disabled-vs-deleted',
  'infra.ad.security-vs-distribution',
  'infra.netsvc.dns-vs-dhcp',
  'infra.policy.scope',
  'infra.policy.applied-evidence',
  'infra.linux.status-vs-history',
  'infra.linux.status-fields',
  'infra.linux.journal-errors',
  'infra.linux.disk-df-du',
  'infra.storage.disk-to-datastore',
  'infra.storage.permission-summary',
  'infra.continuity.placement-change',
  'infra.continuity.logical-dependency',
  'infra.handover.parts',
  'infra.handover.changed-data',
];

describe('infra content', () => {
  it('skills file validates against the schema and has the required skill IDs', () => {
    const parsed = skillsFile.parse(skillsJson);
    expect(parsed.track).toBe('infra');
    expect(parsed.skills.map((s) => s.id).sort()).toEqual([...REQUIRED_SKILLS].sort());
    for (const s of parsed.skills) {
      expect(s.id.startsWith('infra.')).toBe(true);
      for (const a of s.answers) {
        expect(a.profile).toBe('infra-lab');
        expect(a.verification).toBeDefined();
      }
      expect(s.reviewScenarios.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('fundamentals follow the brief', () => {
    const parsed = skillsFile.parse(skillsJson);
    const fundamentals = parsed.skills.filter((s) => s.fundamental).map((s) => s.id).sort();
    expect(fundamentals).toEqual(['infra.evidence.backup-vs-restore', 'infra.evidence.scoped-conclusion', 'infra.locate.service-host', 'infra.rack.read-unit', 'infra.rack.server-vs-guest']);
  });

  it('keeps the French query "où tourne mon serveur de fichiers" and resolves it to HV-02 in June', () => {
    const parsed = skillsFile.parse(skillsJson);
    const locate = parsed.skills.find((s) => s.id === 'infra.locate.service-host')!;
    expect(locate.intents.fr).toContain('où tourne mon serveur de fichiers');
    expect(objectsAt(LAB_FIXTURE, SCENARIO_DATE).placementOf('FILE-01')?.hostId).toBe('HV-02');
    expect(objectsAt(LAB_FIXTURE, EARLIER_SCENARIO_DATE).placementOf('FILE-01')?.hostId).toBe('HV-01');
    expect(locate.answers[0]!.answer).toMatch(/HV-02/);
  });

  it('every scenario referenced by skills and the lesson exists in the engine', () => {
    const ids = new Set(listScenarioIds());
    const parsed = skillsFile.parse(skillsJson);
    for (const s of parsed.skills) {
      for (const a of s.answers) if (a.tryScene) expect(ids.has(a.tryScene.scenarioId), a.tryScene.scenarioId).toBe(true);
      for (const r of s.reviewScenarios) expect(ids.has(r.scenarioId), r.scenarioId).toBe(true);
      for (const rel of s.related) expect(parsed.skills.some((x) => x.id === rel), rel).toBe(true);
    }
    const l = lessonSchema.parse(lessonJson);
    for (const step of l.steps) {
      if (step.kind === 'act') expect(ids.has(step.scenarioId)).toBe(true);
      if (step.kind === 'independent') for (const id of step.scenarioIds) expect(ids.has(id), id).toBe(true);
      if (step.kind === 'decode') expect(parsed.skills.some((s) => s.id === step.answerRef)).toBe(true);
    }
    for (const sid of l.skillIds) expect(parsed.skills.some((s) => s.id === sid)).toBe(true);
  });

  it('lesson validates and follows problem → decode → predict → act → explain → independent', () => {
    const l = lessonSchema.parse(lessonJson);
    expect(l.id).toBe('infra-i10-restore');
    expect(l.moduleId).toBe('I10');
    expect(l.steps.map((s) => s.kind)).toEqual(['problem', 'decode', 'predict', 'act', 'explain', 'independent']);
    const predict = l.steps.find((s) => s.kind === 'predict');
    expect(predict && predict.kind === 'predict' ? predict.choices.filter((c) => c.correct).length : 0).toBe(1);
  });

  it('skills mention only fixture IDs that exist', () => {
    const known = new Set([...LAB_FIXTURE.devices.map((d) => d.id), ...LAB_FIXTURE.guests.map((g) => g.id), ...LAB_FIXTURE.services.map((s) => s.id), ...LAB_FIXTURE.datastores.map((d) => d.id), ...LAB_FIXTURE.evidence.map((e) => e.id)]);
    const text = JSON.stringify(skillsJson) + JSON.stringify(lessonJson);
    const mentioned = new Set(text.match(/\b(?:HV|DC|WEB|FILE|VC|NAS|SW|GW|PP|UPS|WS|DS|SVC)-[A-Z0-9]+\b|\bE0\d\b/g) ?? []);
    for (const id of mentioned) expect(known.has(id), id).toBe(true);
    expect(validateFixture(LAB_FIXTURE).ok).toBe(true);
  });

  it('every infra module is playable: skill.moduleIds match the kata layout (manifest lists stay empty)', () => {
    const parsed = skillsFile.parse(skillsJson);
    const infraModules = manifest.modules.filter((m) => m.track === 'infra');
    expect(infraModules.map((m) => m.id)).toEqual([...KATA_MODULES]);
    for (const mod of infraModules) {
      const slots = KATA_LAYOUT[mod.id] ?? [];
      const linked = skillsForModule(mod.id, parsed.skills).map((s) => s.id).sort();
      expect(linked.length, mod.id).toBeGreaterThanOrEqual(2);
      expect(linked, mod.id).toEqual(slots.map((s) => s.skillId).sort());
      for (const slot of slots) {
        expect(slot.taskIds.length, `${mod.id} ${slot.skillId}`).toBeGreaterThanOrEqual(3);
        for (const id of slot.taskIds) expect(kataTaskById(id), id).toBeDefined();
      }
    }
    // Every skill is played somewhere, and every review scenario of a skill practises that skill.
    for (const s of parsed.skills) {
      expect(s.moduleIds.every((mid) => (KATA_LAYOUT[mid] ?? []).some((slot) => slot.skillId === s.id)), s.id).toBe(true);
      expect(s.intents.en.length, s.id).toBeGreaterThanOrEqual(4);
      expect(s.intents.fr.length, s.id).toBeGreaterThanOrEqual(2);
      for (const r of s.reviewScenarios) {
        const t = kataTaskById(r.scenarioId);
        expect(t, r.scenarioId).toBeDefined();
        if (t && !t.id.startsWith('infra-i10-')) expect(t.skillId, r.scenarioId).toBe(s.id);
      }
      for (const a of s.answers) {
        expect(a.sources.length, s.id).toBeGreaterThan(0);
        expect(a.verification, s.id).not.toBe('unverified');
      }
    }
  });
});
