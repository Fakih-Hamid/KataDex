import { describe, expect, it } from 'vitest';
import { skillsFile } from '../../content/schema.ts';
import skillsJson from '../../content/skills/sql.json';
import { manifest, skillsForModule } from '../../content/manifest/index.ts';
import { createSession, runSql } from './exec.ts';
import { SQL_MODULES, listScenarioIds, scenarioById, skillsOfModule } from './katas.ts';

const parsed = skillsFile.parse(skillsJson);

describe('SQL skills content', () => {
  it('validates, uses the sql track and the sql-lab profile, about four skills per module', () => {
    expect(parsed.track).toBe('sql');
    expect(parsed.skills.length).toBeGreaterThanOrEqual(30);
    for (const s of parsed.skills) {
      expect(s.id).toMatch(/^sql\.[a-z0-9-]+\.[a-z0-9-]+$/);
      expect(s.track).toBe('sql');
      for (const a of s.answers) expect(a.profile).toBe('sql-lab');
    }
  });

  it('every module is playable: skill.moduleIds match the kata (manifest lists stay empty)', () => {
    const sqlModules = manifest.modules.filter((m) => m.track === 'sql');
    expect(sqlModules.map((m) => m.id)).toEqual([...SQL_MODULES]);
    for (const m of sqlModules) {
      expect(m.skillIds).toEqual([]);
      expect(m.scenarioIds).toEqual([]);
      const linked = skillsForModule(m.id, parsed.skills).map((s) => s.id).sort();
      expect(linked, m.id).toEqual([...skillsOfModule(m.id)].sort());
      expect(linked.length, m.id).toBeGreaterThanOrEqual(4);
    }
  });

  it('intents are bilingual and answers carry sources, a verification and a playable scene', () => {
    const ids = new Set(listScenarioIds());
    for (const s of parsed.skills) {
      expect(s.intents.en.length, s.id).toBeGreaterThanOrEqual(4);
      expect(s.intents.fr.length, s.id).toBeGreaterThanOrEqual(2);
      for (const a of s.answers) {
        expect(a.verification, s.id).toBe('partial-simulation');
        expect(a.sources.length, s.id).toBeGreaterThan(0);
        for (const src of a.sources) expect(src.url, s.id).toMatch(/^https:\/\/www\.(sqlite\.org|postgresql\.org\/docs)\//);
        expect(a.tryScene?.engine).toBe('sql');
        expect(ids.has(a.tryScene?.scenarioId ?? ''), s.id).toBe(true);
        expect(scenarioById(a.tryScene?.scenarioId ?? '')?.skillId).toBe(s.id);
      }
      for (const rel of s.related) expect(parsed.skills.some((x) => x.id === rel), rel).toBe(true);
    }
  });

  it('every skill has at least three review scenarios, each practising that skill', () => {
    for (const s of parsed.skills) {
      expect(s.reviewScenarios.length, s.id).toBeGreaterThanOrEqual(3);
      for (const r of s.reviewScenarios) {
        expect(r.engine).toBe('sql');
        expect(r.evidence).toBe('simulated');
        expect(scenarioById(r.scenarioId)?.skillId, r.scenarioId).toBe(s.id);
      }
    }
  });

  it('replays every reference answer on the lab data (partial simulation)', () => {
    for (const s of parsed.skills) {
      for (const a of s.answers) {
        const out = runSql(createSession(), a.answer);
        expect(out.error, `${s.id}: ${a.answer}`).toBeNull();
        expect(out.statements.length, s.id).toBeGreaterThan(0);
      }
    }
  });

  it('mentions only fictional data: lab hostnames and userNN accounts', () => {
    const text = JSON.stringify(skillsJson);
    for (const h of text.match(/\blab-[a-z]+-\d+\b/g) ?? []) expect(h).toMatch(/^lab-(ws|lt|srv|prn)-0\d$/);
    for (const u of text.match(/\buser\d+\b/g) ?? []) expect(u).toMatch(/^user(0[1-9]|1[0-2])$/);
  });
});
