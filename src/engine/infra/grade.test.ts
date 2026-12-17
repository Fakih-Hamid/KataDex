import { describe, expect, it } from 'vitest';
import { MISSIONS, WORKED_MISSION, missionFromSeed, variantKindOf, type MissionAnswer } from './missions.ts';
import { gradeMission, modelAnswer, worksheetCompleteness } from './grade.ts';
import { daysBetween } from './time.ts';

const answer = (conclusion: MissionAnswer['conclusion'], attachedEvidence: string[]): MissionAnswer => ({ conclusion, attachedEvidence });

describe('worked mission (FILE-01 restore)', () => {
  it('is the module I10 mission with the five evidence items and a guided route', () => {
    expect(WORKED_MISSION.id).toBe('infra-i10-restore-a');
    expect(WORKED_MISSION.moduleId).toBe('I10');
    expect(WORKED_MISSION.evidenceIds).toEqual(['E01', 'E02', 'E03', 'E04', 'E05']);
    expect(WORKED_MISSION.scope).toEqual({ serviceId: 'SVC-FILES', guestId: 'FILE-01', assessmentDate: '2025-06-15', periodDays: 90 });
    expect(WORKED_MISSION.criterion).toMatch(/^Local exercise criterion: one documented successful restore test of FILE-01/);
    expect(WORKED_MISSION.guidedRoute.map((s) => s.target.id)).toEqual(['HV-02', 'HV-02', 'FILE-01', 'FILE-01', 'restore-report']);
    expect(WORKED_MISSION.guidedRoute.every((s) => s.reason.length > 0)).toBe(true);
    expect(WORKED_MISSION.entryPoints.some((e) => e.target.view === 'services')).toBe(true);
  });

  it('does not contain the model answer', () => {
    const json = JSON.stringify(WORKED_MISSION);
    expect(json).not.toMatch(/cannot-confirm|confirmed-tested|restore-failed|never-attempted|no-finding/);
    expect(json).not.toMatch(/decisive|relevantEvidence|handover/);
    for (const m of MISSIONS) expect(JSON.stringify(m)).not.toMatch(/cannot-confirm|confirmed-tested|restore-failed|never-attempted|no-finding/);
  });

  it('model answer: cannot-confirm, E02/E04/E05 relevant, E03 irrelevant, E01 contextual', () => {
    const m = modelAnswer(WORKED_MISSION);
    expect(m.conclusion).toBe('cannot-confirm');
    expect([...m.relevantEvidence].sort()).toEqual(['E02', 'E04', 'E05']);
    expect(m.irrelevantEvidence).toEqual(['E03']);
    expect(m.contextualEvidence).toEqual(['E01']);
    expect(m.handover).toBe('The FILE-01 backup succeeded on 14 June 2025. The restore report provided concerns WEB-01. I therefore cannot confirm that a FILE-01 restore was tested during the period. I would request the dated report for FILE-01.');
    expect(m.limitation).toMatch(/no claim of completeness/);
  });

  it('grades the expected answer as success, assisted when a hint was used', () => {
    const r = gradeMission(WORKED_MISSION, answer('cannot-confirm', ['E02', 'E04', 'E05']), { assisted: false });
    expect(r.outcome).toBe('success');
    expect(r.skillId).toBe('infra.evidence.backup-vs-restore');
    expect(r.methodDemonstrated).toBe(true);
    expect([...r.details.relevantEvidence].sort()).toEqual(['E02', 'E04', 'E05']);
    expect(r.details.irrelevantEvidence).toEqual([]);
    expect(r.details.missing).toEqual([]);
    expect(r.misconception).toBeUndefined();
    expect(gradeMission(WORKED_MISSION, answer('cannot-confirm', ['E04', 'E05']), { assisted: true }).outcome).toBe('assisted');
  });

  it('accepts E01 as context and reports a single irrelevant attachment without penalty', () => {
    const r = gradeMission(WORKED_MISSION, answer('cannot-confirm', ['E01', 'E03', 'E04', 'E05']), { assisted: false });
    expect(r.outcome).toBe('success');
    expect(r.details.irrelevantEvidence).toEqual(['E03']);
    expect(r.details.notes['E03']).toMatch(/snapshot is not a restore test/);
    expect(r.details.notes['E01']).toMatch(/Locates the guest only/);
  });

  it('backup-equals-restore: a completed backup taken as proof of recoverability', () => {
    const r = gradeMission(WORKED_MISSION, answer('confirmed-tested', ['E02']), { assisted: false });
    expect(r.outcome).toBe('missed');
    expect(r.misconception).toBe('backup-equals-restore');
    const snap = gradeMission(WORKED_MISSION, answer('confirmed-tested', ['E03']), { assisted: false });
    expect(snap.misconception).toBe('backup-equals-restore');
  });

  it('wrong-machine-report: the WEB-01 report cannot satisfy the FILE-01 criterion', () => {
    const r = gradeMission(WORKED_MISSION, answer('confirmed-tested', ['E02', 'E04']), { assisted: false });
    expect(r.outcome).toBe('missed');
    expect(r.misconception).toBe('wrong-machine-report');
    expect(r.explanation).toMatch(/another machine/);
  });

  it('exceeded-evidence: asserting failure or never attempted', () => {
    expect(gradeMission(WORKED_MISSION, answer('restore-failed', ['E04', 'E05']), { assisted: false }).misconception).toBe('exceeded-evidence');
    expect(gradeMission(WORKED_MISSION, answer('never-attempted', ['E05']), { assisted: false }).misconception).toBe('exceeded-evidence');
    expect(gradeMission(WORKED_MISSION, answer('no-finding', ['E05']), { assisted: false }).misconception).toBe('exceeded-evidence');
  });

  it('more-findings-not-better: attaching everything is never rewarded', () => {
    const r = gradeMission(WORKED_MISSION, answer('cannot-confirm', ['E01', 'E02', 'E03', 'E04', 'E05']), { assisted: false });
    expect(r.outcome).toBe('missed');
    expect(r.misconception).toBe('more-findings-not-better');
  });

  it('a right conclusion without a decisive record is not a success', () => {
    const r = gradeMission(WORKED_MISSION, answer('cannot-confirm', ['E01']), { assisted: false });
    expect(r.outcome).toBe('missed');
    expect(r.misconception).toBeUndefined();
    expect([...r.details.missing].sort()).toEqual(['E04', 'E05']);
  });

  it('ignores attached IDs that are not in the mission', () => {
    const r = gradeMission(WORKED_MISSION, answer('cannot-confirm', ['E04', 'E05', 'E99']), { assisted: false });
    expect(r.outcome).toBe('success');
  });

  it('reports worksheet completeness without scoring free text', () => {
    expect(worksheetCompleteness({ conclusion: 'cannot-confirm', attachedEvidence: [] }).empty.length).toBe(8);
    const ws = worksheetCompleteness({
      conclusion: 'cannot-confirm',
      attachedEvidence: [],
      worksheet: { scope: 'FILE-01', criterion: 'local', evidence: 'E04, E05', observation: 'x', limitation: '', impact: '', nextVerification: 'ask', owner: 'file services team' },
    });
    expect(ws.filled).toEqual(['scope', 'criterion', 'evidence', 'observation', 'nextVerification', 'owner']);
    expect(ws.empty).toEqual(['limitation', 'impact']);
  });
});

describe('transfer variants', () => {
  it('are deterministic from the seed and cycle through the five kinds', () => {
    expect(MISSIONS.map((m) => m.id)).toEqual(['infra-i10-restore-a', 'infra-i10-restore-b', 'infra-i10-restore-c', 'infra-i10-restore-d', 'infra-i10-restore-e']);
    expect(variantKindOf(6)).toBe('in-period-success');
    expect(missionFromSeed(6)).toEqual(missionFromSeed(6));
    expect(missionFromSeed(1).evidence.find((e) => e.id === 'E06')?.date).not.toBe(missionFromSeed(6).evidence.find((e) => e.id === 'E06')?.date);
  });

  it('valid in-period FILE-01 test → confirmed-tested', () => {
    const m = missionFromSeed(1);
    const e06 = m.evidence.find((e) => e.id === 'E06')!;
    expect(e06.subjectIds).toEqual(['FILE-01']);
    expect(daysBetween(e06.date, m.scope.assessmentDate)).toBeLessThanOrEqual(90);
    const model = modelAnswer(m);
    expect(model.conclusion).toBe('confirmed-tested');
    expect(model.decisiveEvidence).toEqual(['E06']);
    expect(model.irrelevantEvidence).toContain('E07');
    expect(gradeMission(m, answer('confirmed-tested', ['E06']), { assisted: false }).outcome).toBe('success');
    expect(gradeMission(m, answer('cannot-confirm', ['E04', 'E05']), { assisted: false }).misconception).toBe('overlooked-report');
    // An interview statement is not a test record: citing only it with the right conclusion misses the decisive record.
    const interviewOnly = gradeMission(m, answer('confirmed-tested', ['E07']), { assisted: false });
    expect(interviewOnly.outcome).toBe('missed');
    expect(interviewOnly.details.notes['E07']).toMatch(/statement/);
  });

  it('expired FILE-01 report → cannot-confirm, and accepting it is flagged', () => {
    const m = missionFromSeed(2);
    const e06 = m.evidence.find((e) => e.id === 'E06')!;
    expect(daysBetween(e06.date, m.scope.assessmentDate)).toBeGreaterThan(90);
    const model = modelAnswer(m);
    expect(model.conclusion).toBe('cannot-confirm');
    expect(model.decisiveEvidence).toContain('E06');
    expect(model.handover).toMatch(/older than 90 days/);
    expect(gradeMission(m, answer('cannot-confirm', ['E06', 'E05']), { assisted: false }).outcome).toBe('success');
    expect(gradeMission(m, answer('confirmed-tested', ['E06']), { assisted: false }).misconception).toBe('expired-report-accepted');
  });

  it('documented failed FILE-01 test → restore-failed', () => {
    const m = missionFromSeed(3);
    const model = modelAnswer(m);
    expect(model.conclusion).toBe('restore-failed');
    expect(model.decisiveEvidence).toEqual(['E06']);
    expect(gradeMission(m, answer('restore-failed', ['E06', 'E02']), { assisted: false }).outcome).toBe('success');
    expect(gradeMission(m, answer('confirmed-tested', ['E02']), { assisted: false }).misconception).toBe('failed-test-ignored');
    expect(gradeMission(m, answer('never-attempted', ['E05']), { assisted: false }).misconception).toBe('exceeded-evidence');
  });

  it('scope-excluded service → no-finding, with the redeploy limitation', () => {
    const m = missionFromSeed(4);
    expect(m.scope.guestId).toBe('VC-01');
    expect(m.scope.serviceId).toBe('SVC-MGMT');
    const model = modelAnswer(m);
    expect(model.conclusion).toBe('no-finding');
    expect(model.decisiveEvidence).toEqual(['E08']);
    expect(model.limitation).toMatch(/redeploy procedure/);
    expect(gradeMission(m, answer('no-finding', ['E08', 'E05']), { assisted: false }).outcome).toBe('success');
    expect(gradeMission(m, answer('cannot-confirm', ['E05']), { assisted: false }).misconception).toBe('scope-ignored');
    expect(gradeMission(m, answer('confirmed-tested', ['E04']), { assisted: false }).misconception).toBe('wrong-machine-report');
  });

  it('never rewards more findings in any variant', () => {
    for (const m of MISSIONS) {
      const model = modelAnswer(m);
      const r = gradeMission(m, answer(model.conclusion, [...m.evidenceIds]), { assisted: false });
      expect(r.outcome, m.id).toBe('missed');
      expect(r.misconception, m.id).toBe('more-findings-not-better');
    }
  });
});
