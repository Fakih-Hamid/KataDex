/**
 * S03 · Read the logs. Synthetic Windows, Linux and application records side by side, plus analyst notes.
 * Read what happened, where, when (with the offset) and with what recorded result; cite the source record,
 * not the note that paraphrases it. `forwarded_by` names the log collector, not where the event happened.
 */
import type { Drill, DrillSet, EvidenceSet } from '../drill-types.ts';
import { opts, tbl } from './build.ts';

const WIN_COLS = ['#record', '#time', '#host', '#account', 'action', 'result', 'detail', '#forwarded_by'];
const LIN_COLS = ['#record', '#time', '#host', '#account', 'action', 'result', 'detail', '#forwarded_by'];
const APP_COLS = ['#record', '#time', '#app', '#account', 'action', 'result', 'detail', '#forwarded_by'];
const NOTE_COLS = ['#note', 'author', 'text'];

function logs(id: string, title: string, clock: string, context: string, win: string[][], lin: string[][], app: string[][], notes: string[][]): EvidenceSet {
  return {
    id,
    title,
    clockUtc: clock,
    context,
    tables: [
      tbl('windows', 'Windows security log (WEB-01)', WIN_COLS, win, { timeKey: 'time' }),
      tbl('linux', 'Linux auth log (APP-02)', LIN_COLS, lin, { timeKey: 'time' }),
      tbl('app', 'Application log (portal)', APP_COLS, app, { timeKey: 'time' }),
      tbl('notes', 'Analyst notes', NOTE_COLS, notes, { note: 'Summaries written by people. Not source records.' }),
    ],
  };
}

const A = logs(
  'soc-ev-s03-a',
  'Morning sign-ins · three sources',
  '2025-06-16T09:00:00Z',
  'The night shift left notes about sign-in trouble. Check them against the source records.',
  [
    ['W1', '2025-06-16T09:10:04+02:00', 'WEB-01', 'user', 'sign-in', 'success', 'interactive', 'LOG-01'],
    ['W2', '2025-06-16T09:12:30+02:00', 'WEB-01', 'svc-backup', 'sign-in', 'failure', 'bad password', 'LOG-01'],
    ['W3', '2025-06-16T09:12:41+02:00', 'WEB-01', 'helpdesk-01', 'sign-in', 'failure', 'account disabled', 'LOG-01'],
  ],
  [
    ['L1', '2025-06-16T07:20:02Z', 'APP-02', 'admin-ops', 'ssh sign-in', 'success', 'public key', 'LOG-01'],
    ['L2', '2025-06-16T07:25:40Z', 'APP-02', 'user', 'sudo', 'denied', 'not allowed', 'LOG-01'],
  ],
  [['P1', '2025-06-16T03:15:00-04:00', 'portal', 'user', 'export report', 'success', 'weekly-figures', 'WEB-01']],
  [
    ['N1', 'night shift', 'svc-backup could not sign in to WEB-01 this morning.'],
    ['N2', 'night shift', 'helpdesk-01 also had trouble, probably the same password issue.'],
  ],
);

const B = logs(
  'soc-ev-s03-b',
  'Portal restart · three sources',
  '2025-06-17T12:00:00Z',
  'The portal restarted at lunchtime. A note says someone tried to restart it earlier.',
  [['W4', '2025-06-17T12:01:00+02:00', 'WEB-01', 'admin-ops', 'sign-in', 'success', 'remote', 'LOG-01']],
  [
    ['L3', '2025-06-17T10:05:10Z', 'APP-02', 'user', 'sudo systemctl restart portal', 'denied', 'not in sudoers', 'LOG-01'],
    ['L4', '2025-06-17T10:40:00Z', 'APP-02', 'admin-ops', 'sudo systemctl restart portal', 'success', 'allowed', 'LOG-01'],
  ],
  [
    ['P2', '2025-06-17T06:40:05-04:00', 'portal', 'system', 'service start', 'success', 'version 2.3', 'WEB-01'],
    ['P3', '2025-06-17T06:39:50-04:00', 'portal', 'system', 'service stop', 'success', 'requested', 'WEB-01'],
  ],
  [
    ['N3', 'day shift', 'Someone tried to restart the portal on APP-02 this morning.'],
    ['N4', 'day shift', 'Portal back up before 11:00.'],
  ],
);

const C = logs(
  'soc-ev-s03-c',
  'Report exports · three sources',
  '2025-06-18T18:00:00Z',
  'Finance asked whether the monthly figures were exported. The portal logs every export request.',
  [['W5', '2025-06-18T17:30:00+02:00', 'WEB-01', 'user', 'sign-in', 'success', 'interactive', 'LOG-01']],
  [['L5', '2025-06-18T15:31:00Z', 'APP-02', 'svc-report', 'cron job', 'success', 'nightly sync', 'LOG-01']],
  [
    ['P4', '2025-06-18T11:40:00-04:00', 'portal', 'user', 'export report', 'denied', 'monthly-figures · role missing', 'WEB-01'],
    ['P5', '2025-06-18T11:42:30-04:00', 'portal', 'user', 'export report', 'success', 'weekly-figures', 'WEB-01'],
  ],
  [
    ['N5', 'day shift', 'user tried to export the monthly figures this afternoon.'],
    ['N6', 'day shift', 'Exports work again after the role fix.'],
  ],
);

const drills: Drill[] = [
  {
    id: 'soc-s03-read-a',
    moduleId: 'S03',
    skillId: 'soc.logs.read-record',
    evidenceId: A.id,
    goal: 'What does record W2 record?',
    ask: {
      kind: 'choose',
      options: opts(
        ['ok', 'svc-backup failed to sign in on WEB-01 at 07:12 UTC'],
        ['success', 'svc-backup signed in on WEB-01 at 07:12 UTC'],
        ['collector', 'svc-backup failed to sign in on LOG-01'],
        ['local', 'svc-backup failed to sign in at 09:12 UTC'],
      ),
      answer: ['ok'],
      traps: [
        { ids: ['success'], code: 'result-assumed', note: 'The result column says failure (bad password).' },
        { ids: ['collector'], code: 'collector-as-location', note: 'LOG-01 forwarded the record; the host field says WEB-01.' },
        { ids: ['local'], code: 'wrong-clock', note: '09:12+02:00 is 07:12 UTC.' },
      ],
    },
    hints: ['Read four fields: action, host, time, result.', 'host = WEB-01; time carries +02:00; result = failure.', 'Failed sign-in, WEB-01, 07:12 UTC.'],
    confusion: 'Where is the host field, not the collector; when needs the offset; the result is read, not assumed.',
    success: 'Failed sign-in for svc-backup on WEB-01 at 07:12 UTC.',
  },
  {
    id: 'soc-s03-read-b',
    moduleId: 'S03',
    skillId: 'soc.logs.read-record',
    evidenceId: B.id,
    goal: 'What does record L3 record?',
    ask: {
      kind: 'choose',
      options: opts(
        ['ok', 'user was refused a restart on APP-02 at 10:05 UTC'],
        ['restarted', 'user restarted the portal at 10:05 UTC'],
        ['admin', 'admin-ops was refused a restart'],
        ['collector', 'The restart was refused on LOG-01'],
      ),
      answer: ['ok'],
      traps: [
        { ids: ['restarted'], code: 'result-assumed', note: 'The result is denied: not in sudoers.' },
        { ids: ['admin'], code: 'wrong-field-read', note: 'admin-ops is L4, 35 minutes later and allowed.' },
        { ids: ['collector'], code: 'collector-as-location', note: 'LOG-01 is the collector; the host is APP-02.' },
      ],
    },
    hints: ['Who, what, where, when, result.', 'account user, host APP-02, result denied.', 'user was refused at 10:05 UTC.'],
    confusion: 'A logged command is an attempt; the result column says whether it ran.',
    success: 'Refused: user is not in sudoers. The restart came later (L4).',
  },
  {
    id: 'soc-s03-read-c',
    moduleId: 'S03',
    skillId: 'soc.logs.read-record',
    evidenceId: C.id,
    goal: 'What does record P4 record?',
    ask: {
      kind: 'choose',
      options: opts(
        ['ok', 'user was denied the monthly export at 15:40 UTC'],
        ['exported', 'user exported the monthly figures'],
        ['local', 'user was denied the export at 11:40 UTC'],
        ['web', 'The export was denied on WEB-01'],
      ),
      answer: ['ok'],
      traps: [
        { ids: ['exported'], code: 'result-assumed', note: 'P4 is denied (role missing); P5 exported the weekly figures, not the monthly.' },
        { ids: ['local'], code: 'wrong-clock', note: '11:40-04:00 is 15:40 UTC.' },
        { ids: ['web'], code: 'collector-as-location', note: 'WEB-01 forwarded the record; it happened in the portal app.' },
      ],
    },
    hints: ['Read result and detail together.', 'denied · monthly-figures · role missing; time −04:00.', 'Denied at 15:40 UTC.'],
    confusion: 'A request in a log is not its success: read the result and normalise the time.',
    success: 'Denied: the monthly export did not happen at 15:40 UTC.',
  },
  // Attach the source record
  {
    id: 'soc-s03-attach-a',
    moduleId: 'S03',
    skillId: 'soc.evidence.attach',
    evidenceId: A.id,
    goal: 'Attach the source record behind note N1.',
    ask: {
      kind: 'pick',
      from: 'any',
      count: 1,
      answers: [['W2']],
      traps: [
        { ids: ['N1', 'N2'], code: 'summary-over-source', note: 'A note is a summary; the evidence is the record it summarises.' },
        { ids: ['W3'], code: 'near-match-record', note: 'W3 is helpdesk-01, a different account and reason.' },
      ],
    },
    hints: ['Find the record the note paraphrases.', 'svc-backup, WEB-01, failure.', 'W2.'],
    confusion: 'Cite the original record, never the paraphrase.',
    success: 'W2 is the source record; N1 is only its summary.',
  },
  {
    id: 'soc-s03-attach-b',
    moduleId: 'S03',
    skillId: 'soc.evidence.attach',
    evidenceId: B.id,
    goal: 'Attach the source record behind note N3.',
    ask: {
      kind: 'pick',
      from: 'any',
      count: 1,
      answers: [['L3']],
      traps: [
        { ids: ['N3', 'N4'], code: 'summary-over-source', note: 'Notes paraphrase; attach the record itself.' },
        { ids: ['L4'], code: 'near-match-record', note: 'L4 is the successful restart by admin-ops, not the attempt.' },
      ],
    },
    hints: ['"Tried to restart" means an attempt.', 'Look for a denied restart on APP-02.', 'L3.'],
    confusion: 'The attempt and the success are two records; attach the one the claim is about.',
    success: 'L3: the refused attempt the note describes.',
  },
  {
    id: 'soc-s03-attach-c',
    moduleId: 'S03',
    skillId: 'soc.evidence.attach',
    evidenceId: C.id,
    goal: 'Attach the source record behind note N5.',
    ask: {
      kind: 'pick',
      from: 'any',
      count: 1,
      answers: [['P4']],
      traps: [
        { ids: ['N5', 'N6'], code: 'summary-over-source', note: 'Attach the portal record, not the note.' },
        { ids: ['P5'], code: 'near-match-record', note: 'P5 exported the weekly figures; the note is about the monthly ones.' },
      ],
    },
    hints: ['Monthly figures, user.', 'Two portal exports: which report?', 'P4 (monthly, denied).'],
    confusion: 'Two similar records: the detail field tells which one supports the claim.',
    success: 'P4: the monthly export attempt, denied.',
  },
];

export const S03: DrillSet = { evidence: [A, B, C], drills };
