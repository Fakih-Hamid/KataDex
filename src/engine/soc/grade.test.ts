import { describe, expect, it } from 'vitest';
import { CASES, SOC_01, SOC_01_B, SOC_01_C, SOC_01_D, SOC_FINAL_A, getCase } from './cases.ts';
import { caseFacts } from './changes.ts';
import {
  HANDOVER_RUBRIC,
  MISCONCEPTION_CODES,
  evaluatorKey,
  gradeCase,
  gradeDecide,
  gradeDiscover,
  gradeHandover,
  gradeInvestigate,
  hasEvaluatorKey,
  type HandoverAnswer,
  type InvestigateAnswer,
} from './grade.ts';

const K = evaluatorKey('soc-01');

const goodInvestigate: InvestigateAnswer = {
  distinctChangeCount: 2,
  orderedKeys: ['E41', 'E42'],
  ingestionOrder: ['R1', 'R3', 'R2'],
  attached: ['R2', 'R3', 'C1', 'C2'],
};

const goodHandover: HandoverAnswer = {
  facts: ['R1/R2 are copies of E41: read access added to Reports at 09:00 UTC.', 'R3 is E42: read access added to Archive at 09:03 UTC.', 'C1 covers Reports only.'],
  confidence: 'medium',
  contraryEvidence: 'None found; A3 title suggests access but R3 shows a permission change only.',
  impact: 'none-established',
  missingData: ['Owner confirmation for Archive', 'Any file access record'],
  nextAction: 'verify-with-owner',
  linkedEvidence: ['R1', 'R3', 'C1', 'C2'],
  responsePriority: 'before-next-shift',
};

describe('key isolation', () => {
  it('every case has a key and the Case object contains no key fields', () => {
    for (const c of CASES) {
      expect(hasEvaluatorKey(c.id)).toBe(true);
      const keys = new Set<string>();
      JSON.stringify(c, (k, v: unknown) => {
        if (k) keys.add(k);
        return v;
      });
      for (const forbidden of ['expected', 'expectedDecision', 'evaluatorKey', 'key', 'modelNote', 'misconception', 'hostId', 'correct', 'answer', 'explanation']) {
        expect(keys.has(forbidden), `${c.id} leaks key "${forbidden}"`).toBe(false);
      }
      const json = JSON.stringify(c);
      expect(json.includes('HV-0'), `${c.id} leaks the host id`).toBe(false);
      expect(json.includes('correspond to'), `${c.id} leaks the model note`).toBe(false);
      expect(c.discoverChoices.some((d) => 'correct' in d)).toBe(false);
    }
    expect(() => evaluatorKey('nope')).toThrow();
  });
  it('keys agree with the derived case facts', () => {
    for (const c of CASES) {
      const key = evaluatorKey(c.id);
      const facts = caseFacts(c);
      expect(key.investigate.alertCount).toBe(facts.alertCount);
      expect(key.investigate.distinctChangeCount).toBe(facts.distinctChangeCount);
      expect(key.investigate.eventOrder).toEqual(facts.eventOrder);
      expect(key.investigate.ingestionOrder).toEqual(facts.ingestionOrder);
      expect(key.investigate.conflictKeys).toEqual(facts.conflictingKeys);
      expect([...key.investigate.uncoveredKeys].sort()).toEqual([...facts.uncoveredKeys].sort());
    }
  });
});

describe('Discover', () => {
  it('accepts HV-02 with the guest/host explanation', () => {
    const r = gradeDiscover(SOC_01, K, { hostId: 'hv-02', explanationChoice: 'guest-runs-on-host' });
    expect(r.outcome).toBe('success');
    expect(r.misconception).toBeUndefined();
    expect(r.relatedSkillIds).toContain('infra.locate.service-host');
  });
  it('flags host-named-as-guest', () => {
    expect(gradeDiscover(SOC_01, K, { hostId: 'FILE-01', explanationChoice: 'guest-runs-on-host' }).misconception).toBe('host-named-as-guest');
    const r = gradeDiscover(SOC_01, K, { hostId: 'HV-02', explanationChoice: 'host-is-the-guest' });
    expect(r.outcome).toBe('missed');
    expect(r.misconception).toBe('host-named-as-guest');
  });
  it('wrong host without confusion is missed, no misconception', () => {
    const r = gradeDiscover(SOC_01, K, { hostId: 'HV-01', explanationChoice: 'guest-runs-on-host' });
    expect(r.outcome).toBe('missed');
    expect(r.misconception).toBeUndefined();
    expect(r.explanation).toContain('HV-02');
  });
  it('mission case expects HV-01', () => {
    expect(gradeDiscover(SOC_FINAL_A, evaluatorKey('soc-final-a'), { hostId: 'HV-01', explanationChoice: 'guest-runs-on-host' }).outcome).toBe('success');
  });
});

describe('Investigate', () => {
  it('accepts the expected answer with either copy of E41', () => {
    expect(gradeInvestigate(SOC_01, K, goodInvestigate).outcome).toBe('success');
    expect(gradeInvestigate(SOC_01, K, { ...goodInvestigate, attached: ['R1', 'R3', 'C1', 'C2'], orderedKeys: ['files:E41', 'files:E42'] }).outcome).toBe('success');
  });
  it('alerts-equal-incidents when 3 is declared', () => {
    const r = gradeInvestigate(SOC_01, K, { ...goodInvestigate, distinctChangeCount: 3 });
    expect(r.outcome).toBe('missed');
    expect(r.misconception).toBe('alerts-equal-incidents');
  });
  it('copies-counted-as-events when rows are ordered as events', () => {
    const r = gradeInvestigate(SOC_01, K, { ...goodInvestigate, distinctChangeCount: 3, orderedKeys: ['R1', 'R2', 'R3'] });
    expect(r.misconception).toBe('copies-counted-as-events');
  });
  it('wrong-clock when the order follows original strings or ingestion', () => {
    const r = gradeInvestigate(SOC_01, K, { ...goodInvestigate, orderedKeys: ['E42', 'E41'] });
    expect(r.outcome).toBe('missed');
    expect(r.misconception).toBe('wrong-clock');
    const r2 = gradeInvestigate(SOC_01, K, { ...goodInvestigate, ingestionOrder: ['R1', 'R2', 'R3'] });
    expect(r2.misconception).toBe('wrong-clock');
  });
  it('missing attachments are named', () => {
    const r = gradeInvestigate(SOC_01, K, { ...goodInvestigate, attached: ['R1', 'R3'] });
    expect(r.outcome).toBe('missed');
    expect(r.explanation).toContain('C1');
    expect(r.explanation).toContain('C2');
  });
  it('collapsed-conflicting-payloads in soc-01-d unless flagged', () => {
    const kd = evaluatorKey('soc-01-d');
    const base: InvestigateAnswer = { distinctChangeCount: 2, orderedKeys: ['E41', 'E42'], attached: ['R1', 'R2', 'R3', 'C1', 'C2'] };
    const r = gradeInvestigate(SOC_01_D, kd, base);
    expect(r.outcome).toBe('missed');
    expect(r.misconception).toBe('collapsed-conflicting-payloads');
    expect(gradeInvestigate(SOC_01_D, kd, { ...base, flaggedConflicts: ['files:E41'] }).outcome).toBe('success');
    expect(gradeInvestigate(SOC_01_D, kd, { ...base, flaggedConflicts: ['E41'], attached: ['R1', 'R3', 'C1', 'C2'] }).outcome).toBe('missed');
  });
  it('variants: soc-01-b, soc-01-c and the mission', () => {
    expect(gradeInvestigate(SOC_01_B, evaluatorKey('soc-01-b'), { distinctChangeCount: 2, orderedKeys: ['E41', 'E42'], ingestionOrder: ['R2', 'R1', 'R3'], attached: ['R3', 'R1', 'C1', 'C4'] }).outcome).toBe('success');
    expect(gradeInvestigate(SOC_01_C, evaluatorKey('soc-01-c'), { distinctChangeCount: 2, orderedKeys: ['E41', 'E42'], attached: ['R1', 'R3'] }).outcome).toBe('success');
    const fm = gradeInvestigate(SOC_FINAL_A, evaluatorKey('soc-final-a'), { distinctChangeCount: 3, orderedKeys: ['E77', 'E79', 'E78'], ingestionOrder: ['F1', 'F3', 'F2', 'F4'], attached: ['F1', 'F3', 'F4', 'K1', 'K2'] });
    expect(fm.outcome).toBe('success');
    expect(gradeInvestigate(SOC_FINAL_A, evaluatorKey('soc-final-a'), { distinctChangeCount: 4, orderedKeys: ['E77', 'E79', 'E78'], attached: ['F1', 'F3', 'F4', 'K1', 'K2'] }).misconception).toBe('alerts-equal-incidents');
  });
  it('assisted flag yields assisted', () => {
    expect(gradeInvestigate(SOC_01, K, goodInvestigate, { assisted: true }).outcome).toBe('assisted');
    expect(gradeInvestigate(SOC_01, K, { ...goodInvestigate, distinctChangeCount: 3 }, { assisted: true }).outcome).toBe('missed');
  });
});

describe('Decide', () => {
  it('soc-01: verify Archive with R3 and a limitation', () => {
    const r = gradeDecide(SOC_01, K, { decision: 'verify-with-owner', folder: 'Archive', supportingRecordId: 'R3', limitation: 'no-approval-for-folder' });
    expect(r.outcome).toBe('success');
    const alt = gradeDecide(SOC_01, K, { decision: 'verify-with-owner', folder: 'archive', supportingRecordId: 'C2', limitation: 'no-file-access-shown' });
    expect(alt.outcome).toBe('success');
    expect(alt.explanation).toContain('Accepted');
  });
  it('correct decision with a wrong reason gets a targeted explanation', () => {
    const r = gradeDecide(SOC_01, K, { decision: 'verify-with-owner', folder: 'Reports', supportingRecordId: 'R1', limitation: 'no-approval-for-folder' });
    expect(r.outcome).toBe('missed');
    expect(r.misconception).toBeUndefined();
    expect(r.explanation).toContain('The decision is right but the reason is not');
    expect(r.explanation).toContain('wrong scope');
    expect(r.explanation).toContain('wrong support');
    const r2 = gradeDecide(SOC_01, K, { decision: 'verify-with-owner', folder: 'Archive', supportingRecordId: 'R3', limitation: 'register-unavailable' });
    expect(r2.outcome).toBe('missed');
    expect(r2.explanation).toContain('wrong limitation');
  });
  it('close-case is premature, declare-data-loss exceeds evidence', () => {
    const close = gradeDecide(SOC_01, K, { decision: 'close-case', folder: null, supportingRecordId: 'C1', limitation: 'none' });
    expect(close.outcome).toBe('missed');
    expect(close.misconception).toBe('closed-without-owner-check');
    expect(close.explanation).toContain('premature');
    const loss = gradeDecide(SOC_01, K, { decision: 'declare-data-loss', folder: 'Archive', supportingRecordId: 'R3', limitation: 'none' });
    expect(loss.misconception).toBe('exceeded-evidence');
    expect(loss.explanation).toContain('exceeds the evidence');
    const flag = gradeDecide(SOC_01, K, { decision: 'flag-for-review', folder: 'Reports', supportingRecordId: 'R1', limitation: 'conflicting-copies' });
    expect(flag.outcome).toBe('missed');
    expect(flag.misconception).toBeUndefined();
  });
  it('soc-01-b closes with the two approvals; verifying is accepted as an alternative', () => {
    const kb = evaluatorKey('soc-01-b');
    expect(gradeDecide(SOC_01_B, kb, { decision: 'close-case', folder: null, supportingRecordId: 'C4', limitation: 'no-file-access-shown' }).outcome).toBe('success');
    expect(gradeDecide(SOC_01_B, kb, { decision: 'close-case', folder: 'Reports', supportingRecordId: 'C1', limitation: 'none' }).outcome).toBe('success');
    const alt = gradeDecide(SOC_01_B, kb, { decision: 'verify-with-owner', folder: 'Archive', supportingRecordId: 'C4', limitation: 'none' });
    expect(alt.outcome).toBe('success');
    expect(alt.explanation).toContain('Defensible');
    expect(gradeDecide(SOC_01_B, kb, { decision: 'declare-data-loss', folder: 'Archive', supportingRecordId: 'R1', limitation: 'none' }).misconception).toBe('exceeded-evidence');
  });
  it('soc-01-c requires the register-unavailable limitation', () => {
    const kc = evaluatorKey('soc-01-c');
    expect(gradeDecide(SOC_01_C, kc, { decision: 'verify-with-owner', folder: 'Archive', supportingRecordId: 'R3', limitation: 'register-unavailable' }).outcome).toBe('success');
    expect(gradeDecide(SOC_01_C, kc, { decision: 'verify-with-owner', folder: 'Reports', supportingRecordId: 'R1', limitation: 'register-unavailable' }).outcome).toBe('success');
    const wrong = gradeDecide(SOC_01_C, kc, { decision: 'verify-with-owner', folder: 'Archive', supportingRecordId: 'R3', limitation: 'no-approval-for-folder' });
    expect(wrong.outcome).toBe('missed');
    expect(gradeDecide(SOC_01_C, kc, { decision: 'close-case', folder: null, supportingRecordId: 'R1', limitation: 'none' }).misconception).toBe('closed-without-owner-check');
  });
  it('soc-01-d flags the conflicting copies; verifying Archive is accepted with a note', () => {
    const kd = evaluatorKey('soc-01-d');
    expect(gradeDecide(SOC_01_D, kd, { decision: 'flag-for-review', folder: 'Reports', supportingRecordId: 'R2', limitation: 'conflicting-copies' }).outcome).toBe('success');
    const alt = gradeDecide(SOC_01_D, kd, { decision: 'verify-with-owner', folder: 'Archive', supportingRecordId: 'R3', limitation: 'no-approval-for-folder' });
    expect(alt.outcome).toBe('success');
    expect(alt.explanation).toContain('flagged');
    expect(gradeDecide(SOC_01_D, kd, { decision: 'close-case', folder: null, supportingRecordId: 'C1', limitation: 'none' }).misconception).toBe('closed-without-owner-check');
  });
  it('soc-final-a: E78 outside the window', () => {
    const kf = evaluatorKey('soc-final-a');
    expect(gradeDecide(SOC_FINAL_A, kf, { decision: 'verify-with-owner', folder: 'Exports', supportingRecordId: 'F4', limitation: 'outside-approval-window' }).outcome).toBe('success');
    expect(gradeDecide(SOC_FINAL_A, kf, { decision: 'verify-with-owner', folder: 'Exports', supportingRecordId: 'K1', limitation: 'outside-approval-window' }).outcome).toBe('success');
    const wrongFolder = gradeDecide(SOC_FINAL_A, kf, { decision: 'verify-with-owner', folder: 'Uploads', supportingRecordId: 'F3', limitation: 'no-approval-for-folder' });
    expect(wrongFolder.outcome).toBe('missed');
    expect(wrongFolder.explanation).toContain('wrong scope');
    expect(gradeDecide(SOC_FINAL_A, kf, { decision: 'close-case', folder: null, supportingRecordId: 'K1', limitation: 'none' }).explanation).toContain('13:20');
  });
});

describe('Hand over', () => {
  it('accepts a complete structure and exposes the rubric and model note separately', () => {
    const r = gradeHandover(SOC_01, K, goodHandover);
    expect(r.outcome).toBe('success');
    expect(HANDOVER_RUBRIC.length).toBeGreaterThanOrEqual(5);
    expect(K.handover.modelNote).toBe(
      'Three alerts correspond to two changes on FILE-01. CH-7 covers Reports. The access added to Archive still has to be confirmed with the file-services team. The available records show no file being read.',
    );
    expect(JSON.stringify(SOC_01)).not.toContain('Three alerts correspond');
  });
  it('inferred-file-access and exceeded-evidence on impact', () => {
    expect(gradeHandover(SOC_01, K, { ...goodHandover, impact: 'file-access-established' }).misconception).toBe('inferred-file-access');
    expect(gradeHandover(SOC_01, K, { ...goodHandover, impact: 'data-loss-established' }).misconception).toBe('exceeded-evidence');
    const suspected = gradeHandover(SOC_01, K, { ...goodHandover, impact: 'file-access-suspected' });
    expect(suspected.outcome).toBe('missed');
    expect(suspected.misconception).toBeUndefined();
  });
  it('closing as next action without owner check; missing links and facts', () => {
    expect(gradeHandover(SOC_01, K, { ...goodHandover, nextAction: 'close' }).misconception).toBe('closed-without-owner-check');
    const r = gradeHandover(SOC_01, K, { ...goodHandover, facts: ['one fact'], linkedEvidence: ['R1'], missingData: [] });
    expect(r.outcome).toBe('missed');
    expect(r.checks.filter((c) => !c.ok).map((c) => c.id)).toEqual(['facts', 'missing-data', 'links']);
  });
  it('soc-01-b accepts close as the next action', () => {
    const kb = evaluatorKey('soc-01-b');
    expect(gradeHandover(SOC_01_B, kb, { ...goodHandover, nextAction: 'close', linkedEvidence: ['R2', 'R1', 'C1', 'C4'] }).outcome).toBe('success');
  });
});

describe('gradeCase', () => {
  it('aggregates activities, outcome and misconceptions', () => {
    const full = gradeCase(SOC_01, K, {
      discover: { hostId: 'HV-02', explanationChoice: 'guest-runs-on-host' },
      investigate: goodInvestigate,
      decide: { decision: 'verify-with-owner', folder: 'Archive', supportingRecordId: 'R3', limitation: 'no-approval-for-folder' },
      handover: goodHandover,
    });
    expect(full.outcome).toBe('success');
    expect(full.misconceptions).toEqual([]);
    const assisted = gradeCase(SOC_01, K, { investigate: goodInvestigate }, { assisted: true });
    expect(assisted.outcome).toBe('assisted');
    const mixed = gradeCase(SOC_01, K, {
      investigate: { ...goodInvestigate, distinctChangeCount: 3 },
      decide: { decision: 'close-case', folder: null, supportingRecordId: 'C1', limitation: 'none' },
    });
    expect(mixed.outcome).toBe('missed');
    expect(mixed.misconceptions).toEqual(['alerts-equal-incidents', 'closed-without-owner-check']);
  });
  it('every misconception code is reachable from some grading path', () => {
    const seen = new Set<string>();
    seen.add(gradeDiscover(SOC_01, K, { hostId: 'FILE-01', explanationChoice: 'alert-names-host' }).misconception!);
    seen.add(gradeInvestigate(SOC_01, K, { ...goodInvestigate, distinctChangeCount: 3 }).misconception!);
    seen.add(gradeInvestigate(SOC_01, K, { ...goodInvestigate, distinctChangeCount: 3, orderedKeys: ['R1', 'R2', 'R3'] }).misconception!);
    seen.add(gradeInvestigate(SOC_01, K, { ...goodInvestigate, orderedKeys: ['E42', 'E41'] }).misconception!);
    seen.add(gradeInvestigate(SOC_01_D, evaluatorKey('soc-01-d'), { distinctChangeCount: 2, orderedKeys: ['E41', 'E42'], attached: ['R1', 'R2', 'R3', 'C1', 'C2'] }).misconception!);
    seen.add(gradeDecide(SOC_01, K, { decision: 'close-case', folder: null, supportingRecordId: 'C1', limitation: 'none' }).misconception!);
    seen.add(gradeDecide(SOC_01, K, { decision: 'declare-data-loss', folder: 'Archive', supportingRecordId: 'R3', limitation: 'none' }).misconception!);
    seen.add(gradeHandover(SOC_01, K, { ...goodHandover, impact: 'file-access-established' }).misconception!);
    expect([...seen].sort()).toEqual([...MISCONCEPTION_CODES].sort());
  });
  it('getCase resolves every id', () => {
    for (const c of CASES) expect(getCase(c.id)).toBe(c);
    expect(getCase('missing')).toBeUndefined();
  });
});
