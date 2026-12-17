/**
 * S09 · Rebuild a timeline. Records from several sources with different offsets and precisions, each with an
 * event time and a receipt time. Order on the event clock in UTC; the receipt clock only explains arrival.
 * A source that records whole minutes cannot be ordered against a seconds-precise record in the same minute.
 */
import type { Drill, DrillSet, EvidenceSet } from '../drill-types.ts';
import { tbl } from './build.ts';

const COLS = ['#rec', 'source', '#event_time', 'precision', '#received_utc', 'what'];
const NOTE = 'event_time keeps the source offset; received_utc is when the SOC got the copy.';

const A: EvidenceSet = {
  id: 'soc-ev-s09-a',
  title: 'Timeline · door, VPN and files · 2025-06-21',
  clockUtc: '2025-06-21T09:00:00Z',
  context: 'Rebuild the morning sequence for one fictional account. The door system uploads in batches.',
  tables: [
    tbl('records', 'Merged records', COLS, [
      ['X1', 'vpn gateway', '2025-06-21T08:05:00Z', 'second', '2025-06-21T08:05:30Z', 'user connected'],
      ['X2', 'door system', '2025-06-21T10:02:00+02:00', 'minute', '2025-06-21T08:20:00Z', 'badge used at door 3'],
      ['X3', 'file service', '2025-06-21T04:10:00-04:00', 'second', '2025-06-21T08:11:00Z', 'user opened Reports'],
      ['X5', 'vpn gateway', '2025-06-21T08:02:30Z', 'second', '2025-06-21T08:02:40Z', 'user authentication started'],
    ], { timeKey: 'event_time', note: NOTE }),
  ],
};

const B: EvidenceSet = {
  id: 'soc-ev-s09-b',
  title: 'Timeline · mail, proxy and endpoint · 2025-06-22',
  clockUtc: '2025-06-22T14:00:00Z',
  context: 'Order what happened after a message arrived. The proxy forwards its records late.',
  tables: [
    tbl('records', 'Merged records', COLS, [
      ['Y1', 'mail system', '2025-06-22T14:00:05+01:00', 'second', '2025-06-22T13:00:10Z', 'message delivered'],
      ['Y2', 'web proxy', '2025-06-22T13:00:40Z', 'second', '2025-06-22T13:09:00Z', 'page requested'],
      ['Y3', 'endpoint', '2025-06-22T09:01:00-04:00', 'minute', '2025-06-22T13:01:30Z', 'file written'],
      ['Y4', 'endpoint', '2025-06-22T09:00:00-04:00', 'minute', '2025-06-22T13:00:50Z', 'browser started'],
    ], { timeKey: 'event_time', note: NOTE }),
  ],
};

const C: EvidenceSet = {
  id: 'soc-ev-s09-c',
  title: 'Timeline · directory, VPN, app and files · 2025-06-23',
  clockUtc: '2025-06-23T08:00:00Z',
  context: 'The directory forwards its records every five minutes; the app logs whole minutes only.',
  tables: [
    tbl('records', 'Merged records', COLS, [
      ['Z1', 'directory', '2025-06-23T07:30:12Z', 'second', '2025-06-23T07:35:00Z', 'password changed'],
      ['Z2', 'vpn gateway', '2025-06-23T09:30:40+02:00', 'second', '2025-06-23T07:30:41Z', 'session started'],
      ['Z3', 'portal app', '2025-06-23T07:30:00Z', 'minute', '2025-06-23T07:30:30Z', 'profile updated'],
      ['Z4', 'file service', '2025-06-23T03:31:05-04:00', 'second', '2025-06-23T07:31:06Z', 'folder shared'],
    ], { timeKey: 'event_time', note: NOTE }),
  ],
};

const CLOCKS = 'Order on the event clock in UTC; the receipt clock and the local strings do not order events.';

const drills: Drill[] = [
  {
    id: 'soc-s09-order-a',
    moduleId: 'S09',
    skillId: 'soc.time.two-clocks',
    evidenceId: A.id,
    goal: 'Order X1, X2 and X3 as they happened.',
    ask: {
      kind: 'order',
      items: [
        { id: 'X1', label: 'X1 · vpn connected' },
        { id: 'X2', label: 'X2 · badge used' },
        { id: 'X3', label: 'X3 · Reports opened' },
      ],
      answer: ['X2', 'X1', 'X3'],
      traps: [
        { sequence: ['X1', 'X3', 'X2'], code: 'wrong-clock', note: 'That is arrival order: the door system uploaded X2 late (08:20).' },
        { sequence: ['X3', 'X1', 'X2'], code: 'wrong-clock', note: 'That sorts the local strings; normalise the offsets first.' },
      ],
    },
    hints: ['Use the timeline in UTC.', 'X2 = 08:02, X1 = 08:05, X3 = 08:10 UTC.', 'X2, X1, X3.'],
    confusion: CLOCKS,
    success: 'X2 (08:02), X1 (08:05), X3 (08:10) on the event clock.',
  },
  {
    id: 'soc-s09-order-b',
    moduleId: 'S09',
    skillId: 'soc.time.two-clocks',
    evidenceId: B.id,
    goal: 'Order Y1, Y2 and Y3 as they happened.',
    ask: {
      kind: 'order',
      items: [
        { id: 'Y1', label: 'Y1 · delivered' },
        { id: 'Y2', label: 'Y2 · page requested' },
        { id: 'Y3', label: 'Y3 · file written' },
      ],
      answer: ['Y1', 'Y2', 'Y3'],
      traps: [
        { sequence: ['Y1', 'Y3', 'Y2'], code: 'wrong-clock', note: 'Arrival order: the proxy forwarded Y2 at 13:09.' },
        { sequence: ['Y3', 'Y2', 'Y1'], code: 'wrong-clock', note: 'Local strings with +01:00 and −04:00 are not comparable as written.' },
      ],
    },
    hints: ['Normalise each time to UTC.', 'Y1 13:00:05, Y2 13:00:40, Y3 13:01.', 'Y1, Y2, Y3.'],
    confusion: CLOCKS,
    success: 'Y1, Y2, Y3: delivered, requested, written.',
  },
  {
    id: 'soc-s09-order-c',
    moduleId: 'S09',
    skillId: 'soc.time.two-clocks',
    evidenceId: C.id,
    goal: 'Order Z1, Z2 and Z4 as they happened.',
    ask: {
      kind: 'order',
      items: [
        { id: 'Z1', label: 'Z1 · password changed' },
        { id: 'Z2', label: 'Z2 · session started' },
        { id: 'Z4', label: 'Z4 · folder shared' },
      ],
      answer: ['Z1', 'Z2', 'Z4'],
      traps: [
        { sequence: ['Z2', 'Z4', 'Z1'], code: 'wrong-clock', note: 'Arrival order: the directory forwarded Z1 at 07:35.' },
        { sequence: ['Z4', 'Z1', 'Z2'], code: 'wrong-clock', note: 'Sorting 03:31, 07:30, 09:30 ignores the offsets.' },
      ],
    },
    hints: ['Switch the timeline to UTC.', 'Z1 07:30:12, Z2 07:30:40, Z4 07:31:05.', 'Z1, Z2, Z4.'],
    confusion: CLOCKS,
    success: 'Z1, Z2, Z4 within one minute, on the event clock.',
  },
  // Flag uncertain ordering
  {
    id: 'soc-s09-uncertain-a',
    moduleId: 'S09',
    skillId: 'soc.timeline.uncertain-order',
    evidenceId: A.id,
    goal: 'Pick the two records whose order cannot be settled.',
    ask: {
      kind: 'pick',
      from: 'records',
      count: 2,
      answers: [['X2', 'X5']],
      traps: [{ ids: ['X3', 'X1'], code: 'offset-as-uncertainty', note: 'Different offsets are not uncertainty: in UTC, that pair orders cleanly.' }],
    },
    hints: ['Look at the precision column.', 'X2 is "08:02, some second"; who else is in 08:02?', 'X2 (minute) and X5 (08:02:30).'],
    confusion: 'A minute-precise record overlaps any event within the same minute: flag it, do not guess.',
    success: 'X2 and X5 share 08:02 UTC; the door records no seconds.',
  },
  {
    id: 'soc-s09-uncertain-b',
    moduleId: 'S09',
    skillId: 'soc.timeline.uncertain-order',
    evidenceId: B.id,
    goal: 'Pick two records whose order cannot be settled.',
    ask: {
      kind: 'pick',
      from: 'records',
      count: 2,
      answers: [['Y4', 'Y2'], ['Y4', 'Y1']],
      traps: [{ ids: ['Y3'], code: 'offset-as-uncertainty', note: 'Y3 is 13:01 UTC: a full minute after Y4, whatever the seconds.' }],
    },
    hints: ['Which records lack seconds?', 'Y4 is "13:00, some second" in UTC.', 'Y4 with Y1 (13:00:05) or Y2 (13:00:40).'],
    confusion: 'Different precisions inside the same minute leave the order open.',
    success: 'Y4 has no seconds: it cannot be ordered against 13:00:xx records.',
  },
  {
    id: 'soc-s09-uncertain-c',
    moduleId: 'S09',
    skillId: 'soc.timeline.uncertain-order',
    evidenceId: C.id,
    goal: 'Pick two records whose order cannot be settled.',
    ask: {
      kind: 'pick',
      from: 'records',
      count: 2,
      answers: [['Z3', 'Z1'], ['Z3', 'Z2']],
      traps: [{ ids: ['Z4'], code: 'offset-as-uncertainty', note: 'Z4 is 07:31:05 UTC, after the whole 07:30 minute.' }],
    },
    hints: ['Find the minute-precise record.', 'Z3 is "07:30, some second".', 'Z3 with Z1 (07:30:12) or Z2 (07:30:40).'],
    confusion: 'Writing a guessed order hides a real uncertainty: flag it instead.',
    success: 'Z3 has no seconds: its order against 07:30:xx records is open.',
  },
];

export const S09: DrillSet = { evidence: [A, B, C], drills };
