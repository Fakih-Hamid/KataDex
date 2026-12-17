/**
 * S08 · Handle an email report. One fictional, inert message (headers and body are plain text; addresses use
 * lab.example, URLs are shown as text, never as links), a mail-system trace with its verdict, mail-client events
 * and the user's report. Delivered ≠ opened ≠ clicked; a report is a statement, not a record of the action.
 */
import type { Drill, DrillSet, EvidenceSet } from '../drill-types.ts';
import { opts, tbl } from './build.ts';

const TRACE_COLS = ['#trace', '#time', '#recipient', 'event', 'verdict'];
const CLIENT_COLS = ['#client', '#time', '#recipient', 'event'];
const REPORT_COLS = ['#report', '#time', '#reporter', 'statement'];

const A: EvidenceSet = {
  id: 'soc-ev-s08-a',
  title: 'Reported message · "Payslip review needed"',
  clockUtc: '2025-06-30T10:00:00Z',
  context: 'user reported a message through the report button. The message below is fictional and inert.',
  message: {
    headers: [
      { name: 'From', value: '"Payroll Team" <notice@payroll-notice.lab.example>' },
      { name: 'Reply-To', value: 'reply@payroll-notice.lab.example' },
      { name: 'To', value: 'user@lab.example, helpdesk-01@lab.example, admin-ops@lab.example' },
      { name: 'Subject', value: 'Payslip review needed' },
      { name: 'Date', value: 'Mon, 30 Jun 2025 09:02:11 +0000' },
      { name: 'Authentication-Results', value: 'mx.lab.example; spf=fail smtp.mailfrom=payroll-notice.lab.example; dkim=none; dmarc=fail' },
    ],
    body: ['Your payslip needs a review before Friday.', 'Open the review page: https://payroll-notice.lab.example/review (shown as text)', 'Payroll Team'],
  },
  tables: [
    tbl('trace', 'Mail system trace', TRACE_COLS, [
      ['T1', '2025-06-30T09:02:15Z', 'user', 'delivered to inbox', 'no verdict'],
      ['T2', '2025-06-30T09:02:15Z', 'helpdesk-01', 'delivered to inbox', 'no verdict'],
      ['T3', '2025-06-30T09:02:16Z', 'admin-ops', 'quarantined', 'suspicious sender'],
    ], { timeKey: 'time' }),
    tbl('client', 'Mail client events', CLIENT_COLS, [['C1', '2025-06-30T09:15:40Z', 'user', 'message opened']], {
      timeKey: 'time',
      note: 'Records opens only. Link clicks are not recorded here.',
    }),
    tbl('report', 'User reports', REPORT_COLS, [['U1', '2025-06-30T09:31:00Z', 'user', '"I think I clicked the link, then closed the page."']], { timeKey: 'time' }),
  ],
};

const B: EvidenceSet = {
  id: 'soc-ev-s08-b',
  title: 'Reported message · "Shared folder invitation"',
  clockUtc: '2025-07-01T15:00:00Z',
  context: 'helpdesk-01 reported a sharing invitation. The mail system marked it clean.',
  message: {
    headers: [
      { name: 'From', value: '"IT Service Desk" <share@files-invite.lab.example>' },
      { name: 'To', value: 'helpdesk-01@lab.example, user@lab.example' },
      { name: 'Subject', value: 'A folder was shared with you' },
      { name: 'Date', value: 'Tue, 01 Jul 2025 13:40:02 +0000' },
      { name: 'Authentication-Results', value: 'mx.lab.example; spf=pass smtp.mailfrom=files-invite.lab.example; dkim=pass header.d=files-invite.lab.example; dmarc=pass' },
    ],
    body: ['A folder "Q3 plans" was shared with you.', 'View it at: https://files-invite.lab.example/f/q3 (shown as text)'],
  },
  tables: [
    tbl('trace', 'Mail system trace', TRACE_COLS, [
      ['T4', '2025-07-01T13:40:05Z', 'helpdesk-01', 'delivered to inbox', 'clean'],
      ['T5', '2025-07-01T13:40:05Z', 'user', 'delivered to inbox', 'clean'],
    ], { timeKey: 'time' }),
    tbl('client', 'Mail client events', CLIENT_COLS, [
      ['C2', '2025-07-01T13:52:00Z', 'helpdesk-01', 'message opened'],
      ['C3', '2025-07-01T14:05:00Z', 'user', 'message opened'],
    ], { timeKey: 'time', note: 'Records opens only. Link clicks are not recorded here.' }),
    tbl('report', 'User reports', REPORT_COLS, [['U2', '2025-07-01T14:10:00Z', 'helpdesk-01', '"Looks odd, I did not open the link."']], { timeKey: 'time' }),
  ],
};

const C: EvidenceSet = {
  id: 'soc-ev-s08-c',
  title: 'Reported message · "Invoice 2025-117"',
  clockUtc: '2025-07-02T12:00:00Z',
  context: 'Two people reported the same invoice message. One says they opened the attachment.',
  message: {
    headers: [
      { name: 'From', value: '"Accounts" <billing@invoices.lab.example>' },
      { name: 'To', value: 'user@lab.example, svc-backup@lab.example' },
      { name: 'Subject', value: 'Invoice 2025-117' },
      { name: 'Date', value: 'Wed, 02 Jul 2025 10:20:44 +0000' },
      { name: 'Authentication-Results', value: 'mx.lab.example; spf=pass smtp.mailfrom=invoices.lab.example; dkim=fail; dmarc=fail' },
    ],
    body: ['Please find invoice 2025-117 attached.', 'Attachment: invoice-2025-117.html (inert placeholder, not included)'],
  },
  tables: [
    tbl('trace', 'Mail system trace', TRACE_COLS, [
      ['T6', '2025-07-02T10:20:50Z', 'user', 'delivered to inbox', 'no verdict'],
      ['T7', '2025-07-02T10:20:50Z', 'svc-backup', 'delivered to inbox', 'no verdict'],
      ['T8', '2025-07-02T10:45:00Z', 'user', 'removed by administrator', 'retro-scan: suspicious'],
    ], { timeKey: 'time' }),
    tbl('client', 'Mail client events', CLIENT_COLS, [['C4', '2025-07-02T10:31:10Z', 'user', 'message opened']], {
      timeKey: 'time',
      note: 'Records opens only. Attachment launches are not recorded here.',
    }),
    tbl('report', 'User reports', REPORT_COLS, [
      ['U3', '2025-07-02T10:40:00Z', 'user', '"I opened the attachment, nothing happened."'],
      ['U4', '2025-07-02T10:42:00Z', 'helpdesk-01', '"svc-backup received it too."'],
    ], { timeKey: 'time' }),
  ],
};

const STAGES = 'Delivered, opened and clicked are three different records; a report states what someone remembers.';

const drills: Drill[] = [
  {
    id: 'soc-s08-stage-a',
    moduleId: 'S08',
    skillId: 'soc.email.delivery-open-click',
    evidenceId: A.id,
    goal: 'What do the records show for user?',
    ask: {
      kind: 'choose',
      options: opts(
        ['opened', 'Delivered and opened; the click is only reported'],
        ['clicked', 'Delivered, opened and clicked'],
        ['delivered', 'Delivered only'],
        ['stolen', 'Credentials were captured'],
      ),
      answer: ['opened'],
      traps: [
        { ids: ['clicked'], code: 'report-as-action', note: 'U1 is a statement; no supplied record shows the click.' },
        { ids: ['delivered'], code: 'known-treated-as-unknown', note: 'C1 records the open at 09:15:40.' },
        { ids: ['stolen'], code: 'exceeded-evidence', note: 'Nothing supplied shows a page visit, let alone typed credentials.' },
      ],
    },
    hints: ['Take each stage in turn: delivery, open, click.', 'T1 delivery, C1 open, U1 a report.', 'The click is reported, not recorded.'],
    confusion: STAGES,
    success: 'Delivered (T1), opened (C1); the click rests on U1 alone.',
  },
  {
    id: 'soc-s08-stage-b',
    moduleId: 'S08',
    skillId: 'soc.email.delivery-open-click',
    evidenceId: B.id,
    goal: 'Pick the record that shows user opened the message.',
    ask: {
      kind: 'pick',
      from: 'client',
      count: 1,
      answers: [['C3']],
      traps: [{ ids: ['C2'], code: 'wrong-field-read', note: 'C2 is helpdesk-01, not user.' }],
    },
    hints: ['Opens are in the mail client events.', 'Check the recipient column.', 'C3: user, 14:05.'],
    confusion: 'Delivery (T5) is not an open: the open is its own record.',
    success: 'C3: user opened it at 14:05; delivery alone (T5) would not show that.',
  },
  {
    id: 'soc-s08-stage-c',
    moduleId: 'S08',
    skillId: 'soc.email.delivery-open-click',
    evidenceId: C.id,
    goal: 'What is recorded for svc-backup?',
    ask: {
      kind: 'choose',
      options: opts(['delivered', 'Delivered only'], ['opened', 'Delivered and opened'], ['removed', 'Removed before delivery']),
      answer: ['delivered'],
      traps: [
        { ids: ['opened'], code: 'delivered-as-opened', note: 'No client event exists for svc-backup: delivery is not an open.' },
        { ids: ['removed'], code: 'wrong-field-read', note: 'T8 removed the copy in user\'s mailbox only.' },
      ],
      strip: true,
    },
    hints: ['Find svc-backup in every table.', 'T7 delivered; any client event?', 'Delivered only.'],
    confusion: 'Delivered means it reached the mailbox, nothing more.',
    success: 'Delivered (T7) and nothing more is recorded.',
  },
  // Verdict and headers
  {
    id: 'soc-s08-verdict-a',
    moduleId: 'S08',
    skillId: 'soc.email.verdict-headers',
    evidenceId: A.id,
    goal: 'What does the Authentication-Results header say?',
    ask: {
      kind: 'choose',
      options: opts(['spf-fail', 'SPF and DMARC failed for the sending domain'], ['payroll', 'It was sent by the payroll team'], ['safe', 'It was checked and is safe']),
      answer: ['spf-fail'],
      traps: [
        { ids: ['payroll'], code: 'display-name-trusted', note: '"Payroll Team" is a display name anyone can type; the domain is payroll-notice.lab.example.' },
        { ids: ['safe'], code: 'verdict-as-proof', note: 'The header reports failed checks, and two copies were delivered without a verdict.' },
      ],
      strip: true,
    },
    hints: ['Read the header line by line.', 'spf=fail, dkim=none, dmarc=fail.', 'The sending domain failed authentication.'],
    confusion: 'The display name is free text; authentication results describe the sending domain.',
    success: 'SPF and DMARC failed: the domain did not authenticate.',
  },
  {
    id: 'soc-s08-verdict-b',
    moduleId: 'S08',
    skillId: 'soc.email.verdict-headers',
    evidenceId: B.id,
    goal: 'The verdict is "clean" and DMARC passed. What does that prove?',
    ask: {
      kind: 'choose',
      options: opts(
        ['domain', 'The domain is authenticated, nothing more'],
        ['safe', 'The message is safe'],
        ['it', 'It came from the IT service desk'],
      ),
      answer: ['domain'],
      traps: [
        { ids: ['safe'], code: 'verdict-as-proof', note: 'A clean verdict means no rule matched; it does not prove the content is harmless.' },
        { ids: ['it'], code: 'display-name-trusted', note: 'files-invite.lab.example authenticated itself; the "IT Service Desk" name is free text.' },
      ],
      strip: true,
    },
    hints: ['Passing checks say who sent it, not what it is.', 'Compare the display name and the domain.', 'Only the domain files-invite.lab.example is authenticated.'],
    confusion: 'Authentication passing says which domain sent it, not that the message is benign.',
    success: 'Authenticated domain only; safety is not established.',
  },
  {
    id: 'soc-s08-verdict-c',
    moduleId: 'S08',
    skillId: 'soc.email.verdict-headers',
    evidenceId: C.id,
    goal: "Pick the trace record that shows the mail system's later verdict.",
    ask: {
      kind: 'pick',
      from: 'trace',
      count: 1,
      answers: [['T8']],
      traps: [{ ids: ['T6', 'T7'], code: 'verdict-as-proof', note: 'Delivery with "no verdict" is not a clean bill: the retro-scan came later.' }],
    },
    hints: ['Verdicts can change after delivery.', 'Read the verdict column of every trace row.', 'T8: retro-scan, suspicious.'],
    confusion: 'A verdict at delivery can be revised later; read the whole trace.',
    success: 'T8: the retro-scan marked it suspicious at 10:45.',
  },
  // Next evidence
  {
    id: 'soc-s08-next-a',
    moduleId: 'S08',
    skillId: 'soc.email.next-evidence',
    evidenceId: A.id,
    goal: 'Which evidence would settle whether user clicked?',
    ask: {
      kind: 'choose',
      options: opts(
        ['proxy', "Proxy log for user's device, 09:15–09:31"],
        ['close', 'None: user already said so, close it'],
        ['trace', 'The mail trace again'],
        ['reset', "Reset every recipient's password first"],
      ),
      answer: ['proxy'],
      traps: [
        { ids: ['close'], code: 'concluded-without-evidence', note: 'A report is a lead, not a record; ask for the record that would show it.' },
        { ids: ['trace'], code: 'known-treated-as-unknown', note: 'The trace shows delivery, already known; it never records clicks.' },
        { ids: ['reset'], code: 'exceeded-evidence', note: 'That is a response decision, not evidence about the click.' },
      ],
    },
    hints: ['Which source would record a page request?', 'Between the open (09:15) and the report (09:31).', "The web proxy log for user's device."],
    confusion: 'When a record is missing, name the source that would hold it instead of concluding.',
    success: 'The proxy log would show whether a request reached the page.',
  },
  {
    id: 'soc-s08-next-b',
    moduleId: 'S08',
    skillId: 'soc.email.next-evidence',
    evidenceId: B.id,
    goal: 'user opened it too. What should you request next?',
    ask: {
      kind: 'choose',
      options: opts(
        ['proxy', "Proxy log for user's device after 14:05"],
        ['done', 'Nothing: the verdict was clean'],
        ['report', "Another report from helpdesk-01"],
      ),
      answer: ['proxy'],
      traps: [
        { ids: ['done'], code: 'verdict-as-proof', note: 'A clean verdict does not tell you whether user visited the link.' },
        { ids: ['report'], code: 'concluded-without-evidence', note: 'Another statement adds no record of what user did.' },
      ],
      strip: true,
    },
    hints: ['Who opened it without reporting?', 'user opened it at 14:05 (C3).', "Request the proxy log for user's device."],
    confusion: 'Ask for the record of the action, not another opinion.',
    success: "The proxy log would show whether user's device requested the link.",
  },
  {
    id: 'soc-s08-next-c',
    moduleId: 'S08',
    skillId: 'soc.email.next-evidence',
    evidenceId: C.id,
    goal: 'user says the attachment opened. What would show it?',
    ask: {
      kind: 'choose',
      options: opts(
        ['endpoint', "Endpoint record of user's device around 10:31–10:40"],
        ['client', 'The mail client events again'],
        ['nothing', 'Nothing: "nothing happened", close it'],
      ),
      answer: ['endpoint'],
      traps: [
        { ids: ['client'], code: 'known-treated-as-unknown', note: 'The client log records opens only, not attachment launches.' },
        { ids: ['nothing'], code: 'concluded-without-evidence', note: '"Nothing happened" is what the user saw, not what the device recorded.' },
      ],
      strip: true,
    },
    hints: ['Attachments open on the device.', 'Between the open (10:31) and the report (10:40).', "The endpoint record of user's device."],
    confusion: 'What a user saw is not what the device recorded: request the endpoint record.',
    success: 'The endpoint record would show whether the attachment was launched.',
  },
];

export const S08: DrillSet = { evidence: [A, B, C], drills };
