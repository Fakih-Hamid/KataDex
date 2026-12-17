/**
 * S05 · Examine identities. An identity change log, the current group membership, the approved requests and a
 * resource access log. Membership is not use; an approval is not the change; a request matches only on ticket,
 * account, access and window together.
 */
import type { Drill, DrillSet, EvidenceSet } from '../drill-types.ts';
import { opts, tbl } from './build.ts';

const ID_COLS = ['#record', '#time', '#actor', 'action', '#account', 'group', 'result'];
const MEM_COLS = ['#entry', 'group', '#member', 'since', '#from_record'];
const REQ_COLS = ['#ticket', '#requester', '#for_account', 'access', '#window', 'status'];
const ACC_COLS = ['#access', '#time', '#account', 'resource', 'action', 'result'];

const A: EvidenceSet = {
  id: 'soc-ev-s05-a',
  title: 'Identity review · DC-01 · 2025-06-19',
  clockUtc: '2025-06-19T12:00:00Z',
  context: 'The weekly identity review compares group changes on DC-01 with approved requests.',
  tables: [
    tbl('identity', 'Identity change log (DC-01)', ID_COLS, [
      ['I1', '2025-06-19T09:14:00Z', 'helpdesk-01', 'add member', 'svc-report', 'Finance-Readers', 'success'],
      ['I2', '2025-06-19T09:20:00Z', 'helpdesk-01', 'add member', 'user', 'VPN-Users', 'success'],
      ['I3', '2025-06-19T10:02:00Z', 'admin-ops', 'remove member', 'temp-07', 'Finance-Readers', 'success'],
    ], { timeKey: 'time' }),
    tbl('membership', 'Group membership (now)', MEM_COLS, [
      ['M1', 'Finance-Readers', 'svc-report', '09:14 UTC', 'I1'],
      ['M2', 'VPN-Users', 'user', '09:20 UTC', 'I2'],
    ]),
    tbl('requests', 'Approved requests', REQ_COLS, [
      ['T-101', 'user', 'user', 'VPN-Users', '09:00–10:00 UTC', 'approved'],
      ['T-102', 'admin-ops', 'svc-report', 'Finance-Readers', '13:00–14:00 UTC', 'approved'],
      ['T-103', 'user', 'user', 'Payroll-Admins', '09:00–12:00 UTC', 'approved'],
    ]),
    tbl('access', 'Finance share access log', ACC_COLS, [
      ['X1', '2025-06-19T09:40:00Z', 'user', 'Finance \\ Budget.xlsx', 'read', 'success'],
      ['X2', '2025-06-19T10:15:00Z', 'admin-ops', 'Finance \\ Q2', 'list', 'success'],
    ], { timeKey: 'time', note: 'Records reads and listings on the Finance share only.' }),
  ],
};

const B: EvidenceSet = {
  id: 'soc-ev-s05-b',
  title: 'Identity review · DC-01 · 2025-06-20',
  clockUtc: '2025-06-20T16:00:00Z',
  context: 'An alert flagged a new member of Backup-Operators. Compare it with the requests before you decide anything.',
  tables: [
    tbl('identity', 'Identity change log (DC-01)', ID_COLS, [
      ['I4', '2025-06-20T14:05:00Z', 'admin-ops', 'add member', 'svc-backup', 'Backup-Operators', 'success'],
      ['I5', '2025-06-20T14:30:00Z', 'helpdesk-01', 'add member', 'user', 'Print-Users', 'success'],
      ['I6', '2025-06-20T15:10:00Z', 'helpdesk-01', 'add member', 'svc-report', 'Backup-Operators', 'failure'],
    ], { timeKey: 'time' }),
    tbl('membership', 'Group membership (now)', MEM_COLS, [
      ['M3', 'Backup-Operators', 'svc-backup', '14:05 UTC', 'I4'],
      ['M4', 'Print-Users', 'user', '14:30 UTC', 'I5'],
    ]),
    tbl('requests', 'Approved requests', REQ_COLS, [
      ['T-201', 'admin-ops', 'svc-backup', 'Backup-Operators', '14:00–15:00 UTC', 'approved'],
      ['T-202', 'user', 'user', 'Print-Users', '2025-06-21 09:00–10:00 UTC', 'approved'],
      ['T-203', 'helpdesk-01', 'svc-report', 'Backup-Operators', '15:00–16:00 UTC', 'approved'],
    ]),
    tbl('access', 'Backup console access log', ACC_COLS, [
      ['X3', '2025-06-20T13:50:00Z', 'admin-ops', 'backup console', 'sign-in', 'success'],
    ], { timeKey: 'time', note: 'Records sign-ins to the backup console only.' }),
  ],
};

const C: EvidenceSet = {
  id: 'soc-ev-s05-c',
  title: 'Identity review · DC-01 · 2025-06-23',
  clockUtc: '2025-06-23T11:00:00Z',
  context: 'Monday review. Two requests were approved on Friday; only the log says what was actually changed.',
  tables: [
    tbl('identity', 'Identity change log (DC-01)', ID_COLS, [
      ['I7', '2025-06-23T08:10:00Z', 'admin-ops', 'add member', 'helpdesk-01', 'Server-Admins', 'success'],
      ['I8', '2025-06-23T08:45:00Z', 'admin-ops', 'add member', 'user', 'HR-Readers', 'success'],
    ], { timeKey: 'time' }),
    tbl('membership', 'Group membership (now)', MEM_COLS, [
      ['M5', 'Server-Admins', 'helpdesk-01', '08:10 UTC', 'I7'],
      ['M6', 'HR-Readers', 'user', '08:45 UTC', 'I8'],
    ]),
    tbl('requests', 'Approved requests', REQ_COLS, [
      ['T-301', 'helpdesk-01', 'helpdesk-01', 'Server-Admins', '08:00–09:00 UTC', 'approved'],
      ['T-302', 'user', 'user', 'HR-Readers', '08:30–09:30 UTC', 'approved'],
      ['T-303', 'svc-backup', 'svc-backup', 'Server-Admins', '08:00–09:00 UTC', 'approved'],
    ]),
    tbl('access', 'Server sign-in log', ACC_COLS, [
      ['X4', '2025-06-23T09:30:00Z', 'admin-ops', 'FILE-01', 'remote sign-in', 'success'],
      ['X5', '2025-06-23T09:42:00Z', 'helpdesk-01', 'WEB-01', 'remote sign-in', 'failure'],
    ], { timeKey: 'time', note: 'Records remote sign-ins to servers only.' }),
  ],
};

const MEMBERSHIP_USE = 'A group-add record shows membership; use of the permission needs an access record.';
const APPROVAL = 'An approval says the change was allowed; only a change record shows it happened.';

const drills: Drill[] = [
  {
    id: 'soc-s05-member-a',
    moduleId: 'S05',
    skillId: 'soc.identity.membership-not-use',
    evidenceId: A.id,
    goal: 'What does I1 actually evidence about svc-report?',
    ask: {
      kind: 'choose',
      options: opts(
        ['added', 'It was added to Finance-Readers at 09:14 UTC.'],
        ['read', 'It read files on the Finance share.'],
        ['approved', 'The change is covered by T-102.'],
        ['misuse', 'helpdesk-01 abused its rights.'],
      ),
      answer: ['added'],
      traps: [
        { ids: ['read'], code: 'membership-as-use', note: 'The access log shows no read by svc-report: membership is not use.' },
        { ids: ['approved'], code: 'request-window-ignored', note: 'T-102 covers 13:00–14:00; I1 happened at 09:14.' },
        { ids: ['misuse'], code: 'exceeded-evidence', note: 'Nothing supplied shows intent; I1 records one successful group add.' },
      ],
    },
    hints: ['Read I1 alone: who, what, when, result.', 'Then look for svc-report in the access log.', 'Only the membership is evidenced: added at 09:14 UTC.'],
    confusion: MEMBERSHIP_USE,
    success: 'I1 evidences membership only; no record shows svc-report using it.',
  },
  {
    id: 'soc-s05-member-b',
    moduleId: 'S05',
    skillId: 'soc.identity.membership-not-use',
    evidenceId: B.id,
    goal: 'Pick the record that shows svc-backup using its new group, if any.',
    ask: {
      kind: 'choose',
      options: opts(['M3', 'M3 · membership entry'], ['I4', 'I4 · group add'], ['X3', 'X3 · console sign-in'], ['none', 'No record shows use']),
      answer: ['none'],
      traps: [
        { ids: ['M3', 'I4'], code: 'membership-as-use', note: 'M3 and I4 show the membership, not an action taken with it.' },
        { ids: ['X3'], code: 'wrong-field-read', note: 'X3 is admin-ops at 13:50, before the add, not svc-backup.' },
      ],
    },
    hints: ['Use means an action taken with the permission.', 'Check the access log for svc-backup after 14:05.', 'No supplied record shows svc-backup using Backup-Operators.'],
    confusion: MEMBERSHIP_USE,
    success: 'Right: membership is evidenced, use is not.',
  },
  {
    id: 'soc-s05-member-c',
    moduleId: 'S05',
    skillId: 'soc.identity.membership-not-use',
    evidenceId: C.id,
    goal: 'What is evidenced about helpdesk-01 and Server-Admins?',
    ask: {
      kind: 'choose',
      options: opts(
        ['member-failed', 'Added at 08:10; one later sign-in to WEB-01 failed.'],
        ['admin-used', 'It administered servers this morning.'],
        ['member-only', 'Added at 08:10; nothing else recorded.'],
        ['not-member', 'It is not a member: no request matches.'],
      ),
      answer: ['member-failed'],
      traps: [
        { ids: ['admin-used'], code: 'membership-as-use', note: 'X5 is a failed sign-in: no successful use is recorded.' },
        { ids: ['member-only'], code: 'known-treated-as-unknown', note: 'X5 is a supplied record: a failed sign-in by helpdesk-01 at 09:42.' },
        { ids: ['not-member'], code: 'approval-as-change', note: 'Membership comes from I7 and M5, whatever the requests say.' },
      ],
    },
    hints: ['Combine the change log and the sign-in log.', 'X5 is helpdesk-01: read its result.', 'Member since 08:10; one failed sign-in at 09:42.'],
    confusion: 'Membership plus a failed attempt is still not a successful use.',
    success: 'Membership evidenced; the only attempt to use it failed.',
  },
  // Match a change to its request
  {
    id: 'soc-s05-match-a',
    moduleId: 'S05',
    skillId: 'soc.identity.match-request',
    evidenceId: A.id,
    goal: 'Pick the approved request that matches change I2.',
    ask: {
      kind: 'pick',
      from: 'requests',
      count: 1,
      answers: [['T-101']],
      traps: [{ ids: ['T-103'], code: 'request-matched-by-name', note: 'T-103 is the same requester, but for Payroll-Admins, not VPN-Users.' }],
    },
    hints: ['Match account, access and window, not just the name.', 'I2: user → VPN-Users at 09:20 UTC.', 'T-101: user, VPN-Users, 09:00–10:00.'],
    confusion: 'A request matches only when account, access and window all match the change.',
    success: 'T-101 matches I2 on account, group and window.',
  },
  {
    id: 'soc-s05-match-b',
    moduleId: 'S05',
    skillId: 'soc.identity.match-request',
    evidenceId: B.id,
    goal: 'Which approved request matches change I5?',
    ask: {
      kind: 'choose',
      options: opts(['T-201', 'T-201'], ['T-202', 'T-202'], ['T-203', 'T-203'], ['none', 'None matches']),
      answer: ['none'],
      traps: [{ ids: ['T-202'], code: 'request-window-ignored', note: 'T-202 is for tomorrow 09:00–10:00; I5 happened today at 14:30.' }],
      strip: true,
    },
    hints: ['Check the window, date included.', 'I5: user → Print-Users, 2025-06-20 14:30 UTC.', 'T-202 is approved for 2025-06-21: none matches.'],
    confusion: 'Right account and group, wrong day: the window is part of the match.',
    success: 'None: T-202 is for the next day.',
  },
  {
    id: 'soc-s05-match-c',
    moduleId: 'S05',
    skillId: 'soc.identity.match-request',
    evidenceId: C.id,
    goal: 'Pick the approved request that matches change I7.',
    ask: {
      kind: 'pick',
      from: 'requests',
      count: 1,
      answers: [['T-301']],
      traps: [{ ids: ['T-303'], code: 'request-matched-by-name', note: 'T-303 is for svc-backup; I7 added helpdesk-01.' }],
    },
    hints: ['Same group, two requests: compare the account.', 'I7 added helpdesk-01 at 08:10.', 'T-301: helpdesk-01, Server-Admins, 08:00–09:00.'],
    confusion: 'The group alone does not match a request; the account must match too.',
    success: 'T-301 matches I7 on account, group and window.',
  },
  // An approval does not prove the change
  {
    id: 'soc-s05-approval-a',
    moduleId: 'S05',
    skillId: 'soc.identity.approval-not-change',
    evidenceId: A.id,
    goal: 'Does T-103 show that user joined Payroll-Admins?',
    ask: {
      kind: 'choose',
      options: opts(['no', 'No: no change record'], ['yes', 'Yes: it is approved'], ['partly', 'Yes, within its window']),
      answer: ['no'],
      traps: [
        { ids: ['yes'], code: 'approval-as-change', note: APPROVAL },
        { ids: ['partly'], code: 'approval-as-change', note: 'A window allows a change; the log has no Payroll-Admins add.' },
      ],
      strip: true,
    },
    hints: ['Where would the change itself be recorded?', 'Search the identity log for Payroll-Admins.', 'No record: the approval alone proves nothing happened.'],
    confusion: APPROVAL,
    success: 'Right: approved, but no change record exists.',
  },
  {
    id: 'soc-s05-approval-b',
    moduleId: 'S05',
    skillId: 'soc.identity.approval-not-change',
    evidenceId: B.id,
    goal: 'Is svc-report a member of Backup-Operators now?',
    ask: {
      kind: 'choose',
      options: opts(['no', 'No: the add failed'], ['yes', 'Yes: T-203 approved it'], ['unknown', 'Cannot tell']),
      answer: ['no'],
      traps: [
        { ids: ['yes'], code: 'approval-as-change', note: 'I6 failed and M-entries do not list svc-report: the approval did not happen.' },
        { ids: ['unknown'], code: 'known-treated-as-unknown', note: 'I6 records the attempt with result failure, and membership does not list it.' },
      ],
      strip: true,
    },
    hints: ['Read the result column of I6.', 'Then check the membership table.', 'The add failed; svc-report is not listed.'],
    confusion: 'An approved request followed by a failed change leaves no membership.',
    success: 'No: I6 failed, and the membership list agrees.',
  },
  {
    id: 'soc-s05-approval-c',
    moduleId: 'S05',
    skillId: 'soc.identity.approval-not-change',
    evidenceId: C.id,
    goal: 'Pick the approved request with no recorded change.',
    ask: {
      kind: 'pick',
      from: 'requests',
      count: 1,
      answers: [['T-303']],
      traps: [{ ids: ['T-301', 'T-302'], code: 'approval-as-change', note: 'That request has a matching change record (I7 or I8).' }],
    },
    hints: ['Match each request to a change.', 'I7 ↔ T-301, I8 ↔ T-302.', 'T-303 (svc-backup) has no change record.'],
    confusion: APPROVAL,
    success: 'T-303 is approved but nothing was changed.',
  },
];

export const S05: DrillSet = { evidence: [A, B, C], drills };
