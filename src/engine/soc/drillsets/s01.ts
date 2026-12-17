/**
 * S01 · Understand the SOC. Played on the reference cases: trace a record from the source event through its
 * received copies to the alerts and the case, then say what an alert establishes and what stays unknown.
 */
import type { Drill, DrillSet } from '../drill-types.ts';
import { opts } from './build.ts';
import { EV_CASE_01, EV_CASE_01B, EV_CASE_FINAL } from './cases-ev.ts';

const COUNT = 'Alerts are rules firing on received copies; count changes by (source, event_id).';

const drills: Drill[] = [
  {
    id: 'soc-s01-trace-a',
    moduleId: 'S01',
    skillId: 'soc.concept.event-alert-case',
    evidenceId: EV_CASE_01.id,
    goal: 'How many distinct changes do these three alerts show?',
    ask: {
      kind: 'choose',
      options: opts(['1', '1'], ['2', '2'], ['3', '3']),
      answer: ['2'],
      traps: [
        { ids: ['3'], code: 'alerts-equal-incidents', note: 'Three alerts, but R1 and R2 are two copies of E41.' },
        { ids: ['1'], code: 'merged-distinct-events', note: 'E41 (Reports) and E42 (Archive) are two event ids: two changes.' },
      ],
      strip: true,
    },
    hints: ['Group the rows by source and event_id.', 'R1 and R2 share files:E41.', 'Two changes: E41 and E42.'],
    confusion: COUNT,
    success: 'Two changes: E41 (two copies) and E42.',
  },
  {
    id: 'soc-s01-trace-b',
    moduleId: 'S01',
    skillId: 'soc.concept.event-alert-case',
    evidenceId: EV_CASE_01B.id,
    goal: 'Pick the two received copies of the same source event.',
    ask: {
      kind: 'pick',
      from: 'records',
      count: 2,
      answers: [['R2', 'R3']],
      traps: [{ ids: ['R1'], code: 'merged-distinct-events', note: 'R1 carries E42 on Archive: another change on the same asset.' }],
    },
    hints: ['The order changed in this variant.', 'Compare event_id, not position.', 'R2 and R3 both carry E41.'],
    confusion: 'Same asset is not same event: the event id decides.',
    success: 'R2 and R3: two copies of E41, two alerts, one change.',
  },
  {
    id: 'soc-s01-trace-c',
    moduleId: 'S01',
    skillId: 'soc.concept.event-alert-case',
    evidenceId: EV_CASE_FINAL.id,
    goal: 'Pick the alert raised on a second copy of an event.',
    ask: {
      kind: 'pick',
      from: 'alerts',
      count: 1,
      answers: [['B4'], ['B2']],
      traps: [{ ids: ['B1'], code: 'same-title-as-duplicate', note: 'B1 has the same title but carries E77, a different change.' }],
    },
    hints: ['Open each alert to see its row.', 'F2 and F4 both carry E78.', 'B2 or B4: one of them adds no new change.'],
    confusion: 'Three alerts share a title; only two point at the same event.',
    success: 'B2 and B4 both point at E78: four alerts, three changes.',
  },
  // What an alert establishes
  {
    id: 'soc-s01-scope-a',
    moduleId: 'S01',
    skillId: 'soc.concept.alert-scope',
    evidenceId: EV_CASE_01.id,
    goal: 'What does alert A3 establish?',
    ask: {
      kind: 'choose',
      options: opts(
        ['record', 'A record shows read access added on Archive'],
        ['read', 'Someone read files in Archive'],
        ['unauth', 'An unauthorised person changed Archive'],
        ['noise', 'Nothing: alerts are noise'],
      ),
      answer: ['record'],
      traps: [
        { ids: ['read'], code: 'inferred-file-access', note: 'Adding access is not using it: no record shows a file being read.' },
        { ids: ['unauth'], code: 'title-as-finding', note: '"Unauthorised" is the rule\'s wording; nothing identifies who did it or whether it was allowed.' },
        { ids: ['noise'], code: 'known-treated-as-unknown', note: 'R3 is a real record of a change; it needs verification, not dismissal.' },
      ],
    },
    hints: ['An alert points at a record.', 'Read row R3, not the alert title.', 'R3: read access added on Archive at 09:03 UTC.'],
    confusion: 'An alert says "look here": it establishes what its record shows, nothing more.',
    success: 'A3 establishes the recorded change on Archive, not access or intent.',
  },
  {
    id: 'soc-s01-scope-b',
    moduleId: 'S01',
    skillId: 'soc.concept.alert-scope',
    evidenceId: EV_CASE_01B.id,
    goal: 'Which question do these records leave open?',
    ask: {
      kind: 'choose',
      options: opts(
        ['read', 'Whether any file in Archive was read'],
        ['reports', 'Whether read access was added on Reports'],
        ['ch8', 'Whether CH-8 was approved'],
        ['asset', 'Which asset raised the alerts'],
      ),
      answer: ['read'],
      traps: [
        { ids: ['reports'], code: 'known-treated-as-unknown', note: 'R2 and R3 record that change.' },
        { ids: ['ch8'], code: 'known-treated-as-unknown', note: 'C4 records the CH-8 approval.' },
        { ids: ['asset'], code: 'known-treated-as-unknown', note: 'Every record names FILE-01.' },
      ],
    },
    hints: ['Sort answers into "shown" and "not shown".', 'Permission changes and approvals are all recorded.', 'No record shows a file being read.'],
    confusion: 'Knowing what is shown makes the open question obvious: no access record exists.',
    success: 'Open: file access. Everything else is recorded.',
  },
  {
    id: 'soc-s01-scope-c',
    moduleId: 'S01',
    skillId: 'soc.concept.alert-scope',
    evidenceId: EV_CASE_FINAL.id,
    goal: 'What does alert B3 establish?',
    ask: {
      kind: 'choose',
      options: opts(
        ['record', 'A share link was created on Uploads'],
        ['used', 'A partner downloaded the files'],
        ['leak', 'Data left the company'],
        ['outside', 'The link was created outside approved work'],
      ),
      answer: ['record'],
      traps: [
        { ids: ['used'], code: 'inferred-file-access', note: 'Creating a link is not using it; no record shows a download.' },
        { ids: ['leak'], code: 'exceeded-evidence', note: 'Nothing supplied shows data leaving.' },
        { ids: ['outside'], code: 'title-as-finding', note: 'F3 is at 12:50 UTC, inside CH-13 (12:45–13:00): it is covered.' },
      ],
    },
    hints: ['Read F3, the row behind B3.', 'Normalise 07:50-05:00 to UTC.', 'A link was created at 12:50 UTC, inside CH-13.'],
    confusion: 'A "high" external-share alert still only establishes that a link was created.',
    success: 'B3 establishes the link creation (F3), inside CH-13.',
  },
];

export const S01: DrillSet = { evidence: [EV_CASE_01, EV_CASE_01B, EV_CASE_FINAL], drills };
