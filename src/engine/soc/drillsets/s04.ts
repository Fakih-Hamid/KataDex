/**
 * S04 · Use a SIEM. A local event table to filter (`asset = FILE-01 and event_time >= 08:00`), group by asset and
 * count distinct source events (source + event_id). Changing the time window, or the clock it is read on,
 * changes the count, and so the conclusion.
 */
import type { Drill, DrillSet, EvidenceSet } from '../drill-types.ts';
import { opts, tbl } from './build.ts';

const COLS = ['#row', '#source', '#event_id', '#asset', 'action', '#event_time', '#ingested'];
const NOTE = 'One row per received copy. source + event_id identifies one source event.';

const A: EvidenceSet = {
  id: 'soc-ev-s04-a',
  title: 'SIEM · permission changes · 2025-06-18',
  clockUtc: '2025-06-18T10:00:00Z',
  context: 'The weekly report counts permission changes per asset. Try the filter: asset = FILE-01',
  tables: [
    tbl('events', 'Event table', COLS, [
      ['R1', 'files', 'E10', 'FILE-01', 'permission change', '2025-06-18T08:02:00Z', '2025-06-18T08:03:00Z'],
      ['R2', 'files', 'E10', 'FILE-01', 'permission change', '2025-06-18T08:02:00Z', '2025-06-18T08:09:00Z'],
      ['R3', 'files', 'E11', 'FILE-01', 'permission change', '2025-06-18T08:20:00Z', '2025-06-18T08:21:00Z'],
      ['R4', 'files', 'E12', 'FILE-02', 'permission change', '2025-06-18T08:25:00Z', '2025-06-18T09:05:00Z'],
      ['R5', 'files', 'E11', 'FILE-01', 'permission change', '2025-06-18T08:20:00Z', '2025-06-18T08:30:00Z'],
      ['R6', 'files', 'E13', 'FILE-01', 'permission change', '2025-06-18T09:40:00Z', '2025-06-18T09:41:00Z'],
      ['R7', 'files', 'E14', 'FILE-02', 'permission change', '2025-06-18T09:45:00Z', '2025-06-18T09:46:00Z'],
      ['R8', 'app', 'E10', 'APP-02', 'permission change', '2025-06-18T08:30:00Z', '2025-06-18T08:31:00Z'],
    ], { timeKey: 'event_time', note: NOTE }),
  ],
};

const B: EvidenceSet = {
  id: 'soc-ev-s04-b',
  title: 'SIEM · configuration changes · 2025-06-19',
  clockUtc: '2025-06-19T15:00:00Z',
  context: 'Two sources reuse short event ids. Count by source and event_id together.',
  tables: [
    tbl('events', 'Event table', COLS, [
      ['R1', 'web', 'E20', 'WEB-01', 'config change', '2025-06-19T13:00:00Z', '2025-06-19T13:01:00Z'],
      ['R2', 'web', 'E21', 'WEB-01', 'config change', '2025-06-19T13:10:00Z', '2025-06-19T13:11:00Z'],
      ['R3', 'web', 'E20', 'WEB-01', 'config change', '2025-06-19T13:00:00Z', '2025-06-19T13:15:00Z'],
      ['R4', 'id', 'E20', 'DC-01', 'group change', '2025-06-19T13:05:00Z', '2025-06-19T13:06:00Z'],
      ['R5', 'web', 'E22', 'WEB-01', 'config change', '2025-06-19T14:30:00Z', '2025-06-19T14:31:00Z'],
      ['R6', 'id', 'E23', 'DC-01', 'group change', '2025-06-19T14:40:00Z', '2025-06-19T14:41:00Z'],
    ], { timeKey: 'event_time', note: NOTE }),
  ],
};

const C: EvidenceSet = {
  id: 'soc-ev-s04-c',
  title: 'SIEM · share changes · 2025-06-20',
  clockUtc: '2025-06-20T10:30:00Z',
  context: 'One copy arrived late. The question is about when changes happened, not when they arrived.',
  tables: [
    tbl('events', 'Event table', COLS, [
      ['R1', 'files', 'E30', 'FILE-02', 'share change', '2025-06-20T08:55:00Z', '2025-06-20T08:56:00Z'],
      ['R2', 'files', 'E31', 'FILE-02', 'share change', '2025-06-20T09:10:00Z', '2025-06-20T09:11:00Z'],
      ['R3', 'files', 'E31', 'FILE-02', 'share change', '2025-06-20T09:10:00Z', '2025-06-20T09:20:00Z'],
      ['R4', 'files', 'E32', 'FILE-02', 'share change', '2025-06-20T09:50:00Z', '2025-06-20T10:05:00Z'],
      ['R5', 'files', 'E33', 'FILE-01', 'share change', '2025-06-20T09:30:00Z', '2025-06-20T09:31:00Z'],
    ], { timeKey: 'event_time', note: NOTE }),
  ],
};

const COPIES = 'Rows are received copies; the same source + event_id counts once.';

const drills: Drill[] = [
  {
    id: 'soc-s04-count-a',
    moduleId: 'S04',
    skillId: 'soc.scope.distinct-changes',
    evidenceId: A.id,
    goal: 'How many distinct source events on FILE-01?',
    ask: {
      kind: 'choose',
      options: opts(['2', '2'], ['3', '3'], ['5', '5']),
      answer: ['3'],
      traps: [
        { ids: ['5'], code: 'copies-counted-as-events', note: 'Five rows, but E10 and E11 each arrived twice.' },
        { ids: ['2'], code: 'merged-distinct-events', note: 'E10, E11 and E13 are three different event ids.' },
      ],
      strip: true,
    },
    hints: ['Filter: asset = FILE-01', 'Then count unique source + event_id.', 'files:E10, files:E11, files:E13 → 3.'],
    confusion: COPIES,
    success: 'Three: E10, E11 and E13 (five rows, two duplicates).',
  },
  {
    id: 'soc-s04-count-b',
    moduleId: 'S04',
    skillId: 'soc.scope.distinct-changes',
    evidenceId: B.id,
    goal: 'How many distinct source events in the whole table?',
    ask: {
      kind: 'choose',
      options: opts(['4', '4'], ['5', '5'], ['6', '6']),
      answer: ['5'],
      traps: [
        { ids: ['4'], code: 'merged-distinct-events', note: 'web:E20 and id:E20 are different sources: two events.' },
        { ids: ['6'], code: 'copies-counted-as-events', note: 'R1 and R3 are both web:E20.' },
      ],
      strip: true,
    },
    hints: ['The key is source AND event_id.', 'E20 appears for web and for id.', 'web:E20, web:E21, web:E22, id:E20, id:E23 → 5.'],
    confusion: 'An event id is unique only within its source.',
    success: 'Five: E20 counts twice because two sources use it.',
  },
  {
    id: 'soc-s04-count-c',
    moduleId: 'S04',
    skillId: 'soc.scope.distinct-changes',
    evidenceId: C.id,
    goal: 'How many distinct source events on FILE-02?',
    ask: {
      kind: 'choose',
      options: opts(['3', '3'], ['4', '4'], ['5', '5']),
      answer: ['3'],
      traps: [
        { ids: ['4'], code: 'copies-counted-as-events', note: 'R2 and R3 are both files:E31.' },
        { ids: ['5'], code: 'copies-counted-as-events', note: 'That is every row of the table, FILE-01 included.' },
      ],
      strip: true,
    },
    hints: ['Filter: asset = FILE-02', 'Four rows; are two the same event?', 'E30, E31, E32 → 3.'],
    confusion: COPIES,
    success: 'Three: E30, E31 (two copies) and E32.',
  },
  // Time window
  {
    id: 'soc-s04-window-a',
    moduleId: 'S04',
    skillId: 'soc.siem.time-window',
    evidenceId: A.id,
    goal: 'From 08:00 to 09:00 UTC, how many distinct events on FILE-01?',
    ask: {
      kind: 'choose',
      options: opts(['2', '2'], ['3', '3'], ['4', '4']),
      answer: ['2'],
      traps: [
        { ids: ['3'], code: 'window-ignored', note: 'E13 is at 09:40, outside the window.' },
        { ids: ['4'], code: 'copies-counted-as-events', note: 'Four rows in the window, two events (E10, E11).' },
      ],
      strip: true,
    },
    hints: ['Filter: asset = FILE-01 and event_time >= 08:00 and event_time < 09:00', 'Rows R1, R2, R3, R5 remain.', 'E10 and E11 → 2.'],
    confusion: 'The window is part of the question: a wider window gives a different count.',
    success: 'Two in that hour; the full day has three.',
  },
  {
    id: 'soc-s04-window-b',
    moduleId: 'S04',
    skillId: 'soc.siem.time-window',
    evidenceId: B.id,
    goal: 'WEB-01 has 2 events from 13:00 to 14:00. And from 13:00 to 15:00?',
    ask: {
      kind: 'choose',
      options: opts(['2', '2'], ['3', '3'], ['4', '4']),
      answer: ['3'],
      traps: [
        { ids: ['2'], code: 'window-ignored', note: 'Widening the window adds E22 at 14:30.' },
        { ids: ['4'], code: 'copies-counted-as-events', note: 'Four WEB-01 rows, but R1 and R3 are both E20.' },
      ],
      strip: true,
    },
    hints: ['Re-run the count with the new window.', 'asset = WEB-01 and event_time < 15:00', 'E20, E21, E22 → 3.'],
    confusion: 'A conclusion holds only for the window it was computed on.',
    success: 'Three: the wider window adds E22.',
  },
  {
    id: 'soc-s04-window-c',
    moduleId: 'S04',
    skillId: 'soc.siem.time-window',
    evidenceId: C.id,
    goal: 'Event clock, 09:00 to 10:00 UTC: distinct events on FILE-02?',
    ask: {
      kind: 'choose',
      options: opts(['1', '1'], ['2', '2'], ['3', '3']),
      answer: ['2'],
      traps: [
        { ids: ['1'], code: 'wrong-clock', note: 'That counts arrivals: R4 arrived at 10:05, but E32 happened at 09:50.' },
        { ids: ['3'], code: 'window-ignored', note: 'E30 happened at 08:55, before the window.' },
      ],
      strip: true,
    },
    hints: ['Filter on event_time, not ingested.', 'asset = FILE-02 and event_time >= 09:00 and event_time < 10:00', 'E31 and E32 → 2.'],
    confusion: 'Filtering on arrival time answers a different question than filtering on event time.',
    success: 'Two on the event clock (E31, E32); the arrival clock would say one.',
  },
];

export const S04: DrillSet = { evidence: [A, B, C], drills };
