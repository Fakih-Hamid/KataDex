import { describe, expect, it } from 'vitest';
import { lesson, skillsFile } from '../../content/schema.ts';
import socLesson from '../../content/lessons/soc-s01-understand.json';
import socSkills from '../../content/skills/soc.json';
import { CASES, listCaseIds } from './cases.ts';
import { GLOSSARY, defineTerm } from './glossary.ts';
import { hasEvaluatorKey } from './grade.ts';
import { drillsForModule, getDrill } from './drills.ts';
import manifestJson from '../../content/manifest/manifest.json';

/** The six skills of the reference case; their answers stay `demonstration` and try the case itself. */
const CASE_SKILLS = [
  'soc.concept.event-alert-case',
  'soc.time.two-clocks',
  'soc.scope.distinct-changes',
  'soc.evidence.attach',
  'soc.decide.verify-with-owner',
  'soc.handover.provisional',
];
const EXPECTED_SKILLS = [
  ...CASE_SKILLS,
  'soc.concept.alert-scope',
  'soc.triage.policy-order',
  'soc.triage.defend-first',
  'soc.triage.duplicate-alert',
  'soc.logs.read-record',
  'soc.siem.time-window',
  'soc.identity.membership-not-use',
  'soc.identity.match-request',
  'soc.identity.approval-not-change',
  'soc.endpoint.device-identity',
  'soc.endpoint.time-offset',
  'soc.endpoint.deployment-match',
  'soc.network.dns-not-connection',
  'soc.network.connection-not-request',
  'soc.network.correlate',
  'soc.email.delivery-open-click',
  'soc.email.verdict-headers',
  'soc.email.next-evidence',
  'soc.timeline.uncertain-order',
  'soc.scope.service-map',
  'soc.scope.confirmed-plausible',
  'soc.decide.owner-next-step',
  'soc.handover.update',
];
const known = (id: string): boolean => listCaseIds().includes(id) || getDrill(id) !== undefined;

describe('SOC content', () => {
  it('skills validate against the Zod schema', () => {
    const parsed = skillsFile.parse(socSkills);
    expect(parsed.track).toBe('soc');
    expect(parsed.skills.map((s) => s.id)).toEqual(EXPECTED_SKILLS);
  });
  it('every referenced scenario id is a known case or drill and every answer carries verification and sources', () => {
    const parsed = skillsFile.parse(socSkills);
    for (const s of parsed.skills) {
      expect(s.moduleIds.every((m) => /^S\d{2}$/.test(m))).toBe(true);
      for (const a of s.answers) {
        expect(a.profile).toBe('soc-lab');
        expect(a.verification).toBe(CASE_SKILLS.includes(s.id) ? 'demonstration' : 'partial-simulation');
        expect(a.sources.length).toBeGreaterThan(0);
        expect(a.beforeAfter?.kind).toBe('table');
        expect(a.tryScene?.engine).toBe('soc');
        expect(known(a.tryScene?.scenarioId ?? ''), s.id).toBe(true);
        expect(a.why).toBeDefined();
      }
      for (const r of s.reviewScenarios) {
        expect(r.engine).toBe('soc');
        expect(known(r.scenarioId), `${s.id} → ${r.scenarioId}`).toBe(true);
      }
      expect(s.reviewScenarios.length).toBeGreaterThanOrEqual(3);
      for (const rel of s.related) expect([...EXPECTED_SKILLS, 'infra.locate.service-host']).toContain(rel);
    }
  });
  it('every skill is playable: at least three drills of its own, each of its own skill', () => {
    const parsed = skillsFile.parse(socSkills);
    for (const s of parsed.skills) {
      const drills = s.reviewScenarios.map((r) => getDrill(r.scenarioId)).filter((d) => d !== undefined);
      expect(drills.length, s.id).toBeGreaterThanOrEqual(3);
      for (const d of drills) {
        expect(d.skillId).toBe(s.id);
        expect(s.moduleIds).toContain(d.moduleId);
      }
    }
  });
  it('intents: at least four English and two French phrasings per skill', () => {
    for (const s of skillsFile.parse(socSkills).skills) {
      expect(s.intents.en.length, s.id).toBeGreaterThanOrEqual(4);
      expect(s.intents.fr.length, s.id).toBeGreaterThanOrEqual(2);
    }
  });
  it('every SOC module has at least two skills (via skill.moduleIds) and six drills; manifest lists stay empty', () => {
    const mods = (manifestJson as { modules: { id: string; track: string; skillIds: string[]; scenarioIds: string[] }[] }).modules.filter((m) => m.track === 'soc');
    expect(mods).toHaveLength(12);
    const skills = skillsFile.parse(socSkills).skills;
    for (const m of mods) {
      expect(m.skillIds, m.id).toEqual([]);
      expect(m.scenarioIds, m.id).toEqual([]);
      expect(skills.filter((s) => s.moduleIds.includes(m.id)).length, m.id).toBeGreaterThanOrEqual(2);
      expect(drillsForModule(m.id).length, m.id).toBeGreaterThanOrEqual(6);
      for (const d of drillsForModule(m.id)) expect(d.moduleId).toBe(m.id);
    }
  });
  it('keeps the French query from the brief and its English twin', () => {
    const parsed = skillsFile.parse(socSkills);
    const concept = parsed.skills.find((s) => s.id === 'soc.concept.event-alert-case')!;
    expect(concept.intents.fr).toContain('trois alertes ça fait trois incidents');
    expect(concept.intents.en).toContain('three alerts means three incidents?');
    expect(concept.fundamental).toBe(true);
  });
  it('lesson validates and references known skills and cases', () => {
    const parsed = lesson.parse(socLesson);
    expect(parsed.track).toBe('soc');
    expect(parsed.moduleId).toBe('S01');
    const kinds = parsed.steps.map((s) => s.kind);
    expect(kinds).toEqual(['problem', 'decode', 'predict', 'act', 'explain', 'independent']);
    const ids = new Set(listCaseIds());
    for (const step of parsed.steps) {
      if (step.kind === 'act') expect(ids.has(step.scenarioId)).toBe(true);
      if (step.kind === 'independent') for (const id of step.scenarioIds) expect(ids.has(id)).toBe(true);
      if (step.kind === 'decode') expect(EXPECTED_SKILLS).toContain(step.answerRef);
      if (step.kind === 'predict') expect(step.choices.filter((c) => c.correct)).toHaveLength(1);
    }
    for (const id of parsed.skillIds) expect(EXPECTED_SKILLS).toContain(id);
  });
  it('every case has a key, an English title and the five expected ids', () => {
    expect(listCaseIds()).toEqual(['soc-01', 'soc-01-b', 'soc-01-c', 'soc-01-d', 'soc-final-a']);
    for (const c of CASES) {
      expect(hasEvaluatorKey(c.id)).toBe(true);
      expect(c.playbook.rules.length).toBe(5);
      expect(c.decisionCriteria.length).toBeGreaterThan(0);
      expect(c.notShown.length).toBeGreaterThan(0);
      expect(c.sourceContract).toBe('source + event_id identifies a unique change in this case');
      expect(c.assetLinks[0]?.infraDate).toBe('2025-06-15');
    }
  });
  it('glossary covers the required terms with examples and sources', () => {
    const ids = GLOSSARY.map((g) => g.id);
    for (const required of ['source-event', 'received-copy', 'alert', 'case', 'siem', 'endpoint-telemetry', 'identity', 'business-owner', 'escalation', 'event-time', 'ingestion-time', 'incident-response']) {
      expect(ids).toContain(required);
    }
    expect(defineTerm('event-time')?.sources?.[0]?.url).toBe('https://www.elastic.co/docs/reference/ecs/ecs-event');
    expect(defineTerm('incident-response')?.sources?.[0]?.url).toBe('https://csrc.nist.gov/pubs/sp/800/61/r3/final');
    for (const g of GLOSSARY) expect(g.example.length).toBeGreaterThan(0);
  });
});
