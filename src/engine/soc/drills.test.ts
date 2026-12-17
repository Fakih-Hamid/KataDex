import { describe, expect, it } from 'vitest';
import {
  DRILLS,
  filterRows,
  getDrill,
  getEvidence,
  gradeDrill,
  referenceAnswer,
  selectableIds,
  timelineOf,
  trapAnswers,
  type Drill,
} from './drills.ts';

function optionIds(d: Drill): string[] {
  const ask = d.ask;
  if (ask.kind === 'choose') return ask.options.map((o) => o.id);
  if (ask.kind === 'order') return ask.items.map((i) => i.id);
  const e = getEvidence(d.evidenceId)!;
  if (ask.from === 'alerts') return (e.alerts ?? []).map((a) => a.id);
  if (ask.from === 'any') return e.tables.flatMap((t) => t.rows.map((r) => r.id));
  return e.tables.find((t) => t.id === ask.from)?.rows.map((r) => r.id) ?? [];
}

describe('SOC drills: data integrity', () => {
  it('ids are unique and follow soc-<module>-<slug>-<variant>', () => {
    const ids = DRILLS.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^soc-s\d{2}-[a-z]+-[a-z]$/);
  });
  it('every drill has an evidence set, a one-line goal, three hints and a confusion', () => {
    for (const d of DRILLS) {
      const e = getEvidence(d.evidenceId);
      expect(e, d.id).toBeDefined();
      expect(d.goal.length, d.id).toBeLessThanOrEqual(80);
      expect(d.hints).toHaveLength(3);
      expect(d.confusion.length).toBeGreaterThan(0);
      expect(d.moduleId).toMatch(/^S\d{2}$/);
    }
  });
  it('every id an answer or trap mentions can be selected in the tool', () => {
    for (const d of DRILLS) {
      const ids = new Set(optionIds(d));
      const mentioned = [...referenceAnswer(d), ...trapAnswers(d).flatMap((t) => t.answer)];
      for (const id of mentioned) expect(ids.has(id), `${d.id} → ${id}`).toBe(true);
    }
  });
  it('row and alert ids are unique inside each evidence set', () => {
    for (const d of DRILLS) {
      const all = selectableIds(getEvidence(d.evidenceId)!);
      expect(new Set(all).size, d.evidenceId).toBe(all.length);
    }
  });
});

describe('SOC drills: solvability', () => {
  it('the reference answer of every drill succeeds', () => {
    for (const d of DRILLS) {
      const g = gradeDrill(d, referenceAnswer(d));
      expect(g.outcome, d.id).toBe('success');
      expect(g.correct).toBe(true);
      expect(g.explanation).toBe(d.success);
    }
  });
  it('every drill has at least one trap, and each trap returns its misconception', () => {
    for (const d of DRILLS) {
      const traps = trapAnswers(d);
      expect(traps.length, d.id).toBeGreaterThan(0);
      for (const t of traps) {
        const g = gradeDrill(d, t.answer);
        expect(g.outcome, `${d.id} ${t.answer.join(',')}`).toBe('missed');
        expect(g.misconception, `${d.id} ${t.answer.join(',')}`).toBe(t.code);
      }
    }
  });
  it('assisted success is recorded as assisted; incomplete picks are not graded as traps', () => {
    const d = getDrill('soc-s02-defend-a')!;
    expect(gradeDrill(d, ['F2', 'F1'], { assisted: true }).outcome).toBe('assisted');
    const one = gradeDrill(d, ['F1']);
    expect(one.outcome).toBe('missed');
    expect(one.misconception).toBeUndefined();
  });
});

describe('SOC drills: golden answers for the new modules', () => {
  it('S02 orders by impact × scope, not arrival or severity', () => {
    const d = getDrill('soc-s02-order-a')!;
    expect(gradeDrill(d, ['K-2', 'K-3', 'K-1']).correct).toBe(true);
    expect(gradeDrill(d, ['K-1', 'K-2', 'K-3']).misconception).toBe('arrival-order-priority');
    expect(gradeDrill(d, ['K-3', 'K-1', 'K-2']).misconception).toBe('severity-label-priority');
    expect(gradeDrill(getDrill('soc-s02-order-c')!, ['K-8', 'K-9', 'K-7']).misconception).toBe('tie-rule-ignored');
  });
  it('S05 membership is not use, an approval is not a change', () => {
    expect(gradeDrill(getDrill('soc-s05-member-a')!, ['read']).misconception).toBe('membership-as-use');
    expect(gradeDrill(getDrill('soc-s05-approval-a')!, ['yes']).misconception).toBe('approval-as-change');
    expect(gradeDrill(getDrill('soc-s05-match-a')!, ['T-103']).misconception).toBe('request-matched-by-name');
  });
  it('S06 matches device by stable id and time in UTC', () => {
    expect(gradeDrill(getDrill('soc-s06-device-a')!, ['AT-1012']).misconception).toBe('name-only-device-match');
    expect(gradeDrill(getDrill('soc-s06-time-a')!, ['1005']).misconception).toBe('wrong-clock');
    expect(gradeDrill(getDrill('soc-s06-deploy-b')!, ['dep41']).misconception).toBe('partial-match-accepted');
  });
  it('S07 separates resolution, connection and request', () => {
    expect(gradeDrill(getDrill('soc-s07-dns-b')!, ['conn']).misconception).toBe('dns-as-connection');
    expect(gradeDrill(getDrill('soc-s07-conn-c')!, ['both']).misconception).toBe('connection-as-request');
    expect(gradeDrill(getDrill('soc-s07-corr-a')!, ['G3']).misconception).toBe('correlated-by-host-only');
  });
  it('S08 separates delivery, opening and a reported click', () => {
    expect(gradeDrill(getDrill('soc-s08-stage-a')!, ['clicked']).misconception).toBe('report-as-action');
    expect(gradeDrill(getDrill('soc-s08-stage-c')!, ['opened']).misconception).toBe('delivered-as-opened');
    expect(gradeDrill(getDrill('soc-s08-next-a')!, ['close']).misconception).toBe('concluded-without-evidence');
  });
});

describe('SOC drills: filter and timeline', () => {
  const s04a = getEvidence('soc-ev-s04-a')!;
  const events = s04a.tables[0]!;
  it('filters by field and by UTC time of day', () => {
    expect(filterRows(events, 'asset = FILE-01').rows.map((r) => r.id)).toEqual(['R1', 'R2', 'R3', 'R5', 'R6']);
    const hour = filterRows(events, 'asset = FILE-01 and event_time >= 08:00 and event_time < 09:00');
    expect(new Set(hour.rows.map((r) => r.cells.event_id))).toEqual(new Set(['E10', 'E11']));
    expect(filterRows(events, 'app').rows.map((r) => r.id)).toEqual(['R8']);
  });
  it('reports an unknown field instead of guessing', () => {
    const r = filterRows(events, 'colour = red');
    expect(r.error).toMatch(/Unknown field/);
    expect(r.rows).toHaveLength(events.rows.length);
  });
  it('the timeline normalises offsets to UTC and interleaves sources', () => {
    const tl = timelineOf(getEvidence('soc-ev-s09-a')!);
    expect(tl.map((e) => e.rowId)).toEqual(['X2', 'X5', 'X1', 'X3']);
    expect(tl.find((e) => e.rowId === 'X2')?.utc).toBe('2025-06-21T08:02:00Z');
  });
});
