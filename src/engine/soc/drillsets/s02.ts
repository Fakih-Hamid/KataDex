/**
 * S02 · Triage an alert queue. Three fictional queues; each has four alerts making three cases (one case has
 * two copies of the same source event), a case-facts table, citable facts and one written review policy.
 * Priority = impact × scope; arrival time and the rule's severity label do not set priority.
 */
import type { Drill, DrillSet, EvidenceSet } from '../drill-types.ts';
import { tbl } from './build.ts';

const POLICY = [
  { id: 'P1', text: 'Priority score = impact × scope. Work the highest score first.' },
  { id: 'P2', text: 'Impact comes from the service inventory: business-critical 3, important 2, routine 1.' },
  { id: 'P3', text: 'Scope: 5 or more assets or accounts 3, two to four 2, one 1.' },
  { id: 'P4', text: "The rule's severity label and the arrival time do not set priority." },
  { id: 'P5', text: 'Tie: the case whose first event is earlier goes first.' },
  { id: 'P6', text: 'Alerts raised on the same source event belong to one case.' },
];

const CASE_COLS = ['#case', '#alerts', '#asset', 'impact', 'scope', '#score', '#first_event'];
const FACT_COLS = ['#fact', 'statement'];

const A: EvidenceSet = {
  id: 'soc-ev-s02-a',
  title: 'Morning queue · four alerts',
  clockUtc: '2025-06-16T08:30:00Z',
  context: 'Start of the day shift. Four alerts wait in the queue; the review policy says which case to open first.',
  policy: POLICY,
  alerts: [
    { id: 'Q1', title: 'Permission changed on FILE-02', severity: 'high', asset: 'FILE-02', meta: ['arrived 08:01', 'event files:E85'] },
    { id: 'Q2', title: 'Sign-in failures on PAY-01', severity: 'medium', asset: 'PAY-01', meta: ['arrived 08:05', 'event id:E305'] },
    { id: 'Q3', title: 'Permission changed on FILE-02', severity: 'critical', asset: 'FILE-02', meta: ['arrived 08:09', 'event files:E86'] },
    { id: 'Q4', title: 'Permission changed on FILE-02', severity: 'high', asset: 'FILE-02', meta: ['arrived 08:12', 'event files:E85'] },
  ],
  tables: [
    tbl('cases', 'Case facts', CASE_COLS, [
      ['K-1', 'Q1, Q4', 'FILE-02', 'routine (1) · Archive folder', 'one account (1)', '1', '07:58 UTC'],
      ['K-2', 'Q2', 'PAY-01', 'business-critical (3) · payroll', 'six service accounts (3)', '9', '08:03 UTC'],
      ['K-3', 'Q3', 'FILE-02', 'important (2) · Finance folder', 'three accounts (2)', '4', '08:06 UTC'],
    ]),
    tbl('facts', 'Facts you can cite', FACT_COLS, [
      ['F1', 'K-2: PAY-01 is business-critical in the service inventory.'],
      ['F2', 'K-2: failures are recorded on six service accounts.'],
      ['F3', 'K-2: the rule rated its alert medium.'],
      ['F4', 'K-3: the rule rated its alert critical.'],
      ['F5', 'K-1: its alert was first in the queue (08:01).'],
      ['F6', 'K-1: two alerts in the queue.'],
    ]),
  ],
};

const B: EvidenceSet = {
  id: 'soc-ev-s02-b',
  title: 'Lunchtime queue · four alerts',
  clockUtc: '2025-06-16T13:00:00Z',
  context: 'Lunchtime. Four alerts arrived within twelve minutes. Apply the written review policy.',
  policy: POLICY,
  alerts: [
    { id: 'Q1', title: 'Remote session from a new device on WEB-01', severity: 'critical', asset: 'WEB-01', meta: ['arrived 12:10', 'event edr:E410'] },
    { id: 'Q2', title: 'Lookups to an unknown domain', severity: 'low', asset: 'finance laptops', meta: ['arrived 12:14', 'event dns:E77'] },
    { id: 'Q3', title: 'Lookups to an unknown domain', severity: 'low', asset: 'finance laptops', meta: ['arrived 12:20', 'event dns:E77'] },
    { id: 'Q4', title: 'Lookups to an unknown domain', severity: 'medium', asset: 'DB-01', meta: ['arrived 12:22', 'event dns:E79'] },
  ],
  tables: [
    tbl('cases', 'Case facts', CASE_COLS, [
      ['K-4', 'Q1', 'WEB-01', 'routine (1) · test web server', 'one host (1)', '1', '12:08 UTC'],
      ['K-5', 'Q2, Q3', 'finance laptops', 'important (2) · finance workstations', 'eight laptops (3)', '6', '12:12 UTC'],
      ['K-6', 'Q4', 'DB-01', 'business-critical (3) · orders database', 'one host (1)', '3', '12:21 UTC'],
    ]),
    tbl('facts', 'Facts you can cite', FACT_COLS, [
      ['F1', 'K-5: lookups come from eight finance laptops.'],
      ['F2', "K-5: finance workstations are 'important' in the inventory."],
      ['F3', 'K-4: the rule rated its alert critical.'],
      ['F4', 'K-5: the rule rated its alerts low.'],
      ['F5', 'K-4: its alert arrived first (12:10).'],
      ['F6', 'K-5: two alerts in the queue.'],
    ]),
  ],
};

const C: EvidenceSet = {
  id: 'soc-ev-s02-c',
  title: 'Early queue · four alerts',
  clockUtc: '2025-06-17T09:30:00Z',
  context: 'Two cases share the same score this morning: the policy has a tie rule.',
  policy: POLICY,
  alerts: [
    { id: 'Q1', title: 'New admin group member on DC-01', severity: 'high', asset: 'DC-01', meta: ['arrived 09:02', 'event id:E512'] },
    { id: 'Q2', title: 'Bulk file rename on FILE-01', severity: 'medium', asset: 'FILE-01', meta: ['arrived 09:06', 'event files:E91'] },
    { id: 'Q3', title: 'New admin group member on DC-01', severity: 'high', asset: 'DC-01', meta: ['arrived 09:07', 'event id:E512'] },
    { id: 'Q4', title: 'New admin group member on DC-01', severity: 'high', asset: 'DC-01', meta: ['arrived 09:15', 'event id:E513'] },
  ],
  tables: [
    tbl('cases', 'Case facts', CASE_COLS, [
      ['K-7', 'Q1, Q3', 'DC-01', 'business-critical (3) · directory', 'one account added (1)', '3', '09:00 UTC'],
      ['K-8', 'Q2', 'FILE-01', 'important (2) · shared folders', '240 files in four folders (3)', '6', '09:04 UTC'],
      ['K-9', 'Q4', 'DC-01', 'business-critical (3) · directory', 'one account added (1)', '3', '09:13 UTC'],
    ]),
    tbl('facts', 'Facts you can cite', FACT_COLS, [
      ['F1', "K-8: FILE-01 is 'important' in the service inventory."],
      ['F2', 'K-8: renames span four folders and 240 files.'],
      ['F3', 'K-7: the rule rated its alerts high.'],
      ['F4', 'K-7: its alert arrived first (09:02).'],
      ['F5', 'K-7: two alerts in the queue.'],
      ['F6', 'K-8: the rule rated its alert medium.'],
    ]),
  ],
};

const ARRIVAL = 'Arrival order is when alerts reached the queue; the policy (P4) says it does not set priority.';
const SEVERITY = "The severity label is the rule's setting; the policy (P4) ranks by impact × scope.";

const drills: Drill[] = [
  // Order by the written policy
  {
    id: 'soc-s02-order-a',
    moduleId: 'S02',
    skillId: 'soc.triage.policy-order',
    evidenceId: A.id,
    goal: 'Order the three cases by the written policy.',
    ask: {
      kind: 'order',
      items: [
        { id: 'K-1', label: 'K-1 · FILE-02 Archive' },
        { id: 'K-2', label: 'K-2 · PAY-01' },
        { id: 'K-3', label: 'K-3 · FILE-02 Finance' },
      ],
      answer: ['K-2', 'K-3', 'K-1'],
      traps: [
        { sequence: ['K-1', 'K-2', 'K-3'], code: 'arrival-order-priority', note: ARRIVAL },
        { sequence: ['K-3', 'K-1', 'K-2'], code: 'severity-label-priority', note: SEVERITY },
      ],
    },
    hints: ['Read P1: score = impact × scope.', 'The score column already multiplies them: 1, 9, 4.', 'K-2 (9), then K-3 (4), then K-1 (1).'],
    confusion: 'Priority follows the written policy (impact × scope), not the queue position or the severity colour.',
    success: 'K-2 scores 9 (business-critical × six accounts): it goes first.',
  },
  {
    id: 'soc-s02-order-b',
    moduleId: 'S02',
    skillId: 'soc.triage.policy-order',
    evidenceId: B.id,
    goal: 'Order the three cases by the written policy.',
    ask: {
      kind: 'order',
      items: [
        { id: 'K-4', label: 'K-4 · WEB-01' },
        { id: 'K-5', label: 'K-5 · finance laptops' },
        { id: 'K-6', label: 'K-6 · DB-01' },
      ],
      answer: ['K-5', 'K-6', 'K-4'],
      traps: [
        { sequence: ['K-4', 'K-5', 'K-6'], code: 'arrival-order-priority', note: ARRIVAL },
        { sequence: ['K-4', 'K-6', 'K-5'], code: 'severity-label-priority', note: SEVERITY },
      ],
    },
    hints: ['A "critical" label is not a score: check P1 and P4.', 'Scores: K-4 = 1, K-5 = 2 × 3, K-6 = 3 × 1.', 'K-5 (6), then K-6 (3), then K-4 (1).'],
    confusion: 'A critical label on a routine test server still scores low under the policy.',
    success: 'K-5 scores 6: eight important workstations outrank one critical label.',
  },
  {
    id: 'soc-s02-order-c',
    moduleId: 'S02',
    skillId: 'soc.triage.policy-order',
    evidenceId: C.id,
    goal: 'Order the three cases by the written policy.',
    ask: {
      kind: 'order',
      items: [
        { id: 'K-7', label: 'K-7 · DC-01 (E512)' },
        { id: 'K-8', label: 'K-8 · FILE-01' },
        { id: 'K-9', label: 'K-9 · DC-01 (E513)' },
      ],
      answer: ['K-8', 'K-7', 'K-9'],
      traps: [
        { sequence: ['K-7', 'K-8', 'K-9'], code: 'arrival-order-priority', note: ARRIVAL },
        { sequence: ['K-7', 'K-9', 'K-8'], code: 'severity-label-priority', note: SEVERITY },
        { sequence: ['K-8', 'K-9', 'K-7'], code: 'tie-rule-ignored', note: 'K-7 and K-9 both score 3; P5 puts the earlier first event (09:00) first.' },
      ],
    },
    hints: ['Two cases tie: look for the tie rule.', 'Scores: K-8 = 6, K-7 = 3, K-9 = 3; P5 breaks the tie by first event.', 'K-8, then K-7 (09:00), then K-9 (09:13).'],
    confusion: 'When scores tie, the policy breaks the tie by the earlier first event, not by arrival or label.',
    success: 'K-8 first (6); the tie between K-7 and K-9 goes to the earlier event.',
  },
  // Defend the first choice with two facts
  {
    id: 'soc-s02-defend-a',
    moduleId: 'S02',
    skillId: 'soc.triage.defend-first',
    evidenceId: A.id,
    goal: 'Pick the two facts that justify opening K-2 first.',
    ask: {
      kind: 'pick',
      from: 'facts',
      count: 2,
      answers: [['F1', 'F2']],
      traps: [
        { ids: ['F3', 'F4'], code: 'severity-label-priority', note: SEVERITY },
        { ids: ['F5'], code: 'arrival-order-priority', note: ARRIVAL },
        { ids: ['F6'], code: 'duplicate-counted-twice', note: 'Two alerts on one event is one case, not more scope.' },
      ],
    },
    hints: ['The policy uses two inputs.', 'One fact for impact, one for scope.', 'F1 (business-critical) and F2 (six accounts).'],
    confusion: 'A defence cites the inputs the policy uses: impact and scope.',
    success: 'Impact (F1) and scope (F2): exactly the two policy inputs.',
  },
  {
    id: 'soc-s02-defend-b',
    moduleId: 'S02',
    skillId: 'soc.triage.defend-first',
    evidenceId: B.id,
    goal: 'Pick the two facts that justify opening K-5 first.',
    ask: {
      kind: 'pick',
      from: 'facts',
      count: 2,
      answers: [['F1', 'F2']],
      traps: [
        { ids: ['F3', 'F4'], code: 'severity-label-priority', note: SEVERITY },
        { ids: ['F5'], code: 'arrival-order-priority', note: ARRIVAL },
        { ids: ['F6'], code: 'duplicate-counted-twice', note: 'Q2 and Q3 are copies of one event: the alert count is not scope.' },
      ],
    },
    hints: ['Which facts feed the score?', 'Impact from the inventory, scope from the number of assets.', 'F1 (eight laptops) and F2 (important).'],
    confusion: 'Two alerts on the same event do not widen the scope; the number of assets does.',
    success: 'Scope (F1) and impact (F2) justify K-5.',
  },
  {
    id: 'soc-s02-defend-c',
    moduleId: 'S02',
    skillId: 'soc.triage.defend-first',
    evidenceId: C.id,
    goal: 'Pick the two facts that justify opening K-8 first.',
    ask: {
      kind: 'pick',
      from: 'facts',
      count: 2,
      answers: [['F1', 'F2']],
      traps: [
        { ids: ['F3', 'F6'], code: 'severity-label-priority', note: SEVERITY },
        { ids: ['F4'], code: 'arrival-order-priority', note: ARRIVAL },
        { ids: ['F5'], code: 'duplicate-counted-twice', note: 'Q1 and Q3 carry the same event E512: one case, one account.' },
      ],
    },
    hints: ['Cite what the score is made of.', 'Impact: the inventory rating. Scope: how much is touched.', 'F1 (important) and F2 (240 files, four folders).'],
    confusion: 'Facts about labels or arrival describe the queue, not the case.',
    success: 'Impact (F1) and scope (F2): K-8 scores 6.',
  },
  // Spot a duplicate alert
  {
    id: 'soc-s02-dup-a',
    moduleId: 'S02',
    skillId: 'soc.triage.duplicate-alert',
    evidenceId: A.id,
    goal: 'Pick the two alerts raised on the same source event.',
    ask: {
      kind: 'pick',
      from: 'alerts',
      count: 2,
      answers: [['Q1', 'Q4']],
      traps: [{ ids: ['Q3'], code: 'same-title-as-duplicate', note: 'Q3 has the same title but event files:E86: a different change.' }],
    },
    hints: ['Titles can repeat; event ids identify the change.', 'Compare the event line under each alert.', 'Q1 and Q4 both carry files:E85.'],
    confusion: 'Same title does not mean same event: compare source and event id.',
    success: 'Q1 and Q4 carry the same event files:E85: one case.',
  },
  {
    id: 'soc-s02-dup-b',
    moduleId: 'S02',
    skillId: 'soc.triage.duplicate-alert',
    evidenceId: B.id,
    goal: 'Pick the two alerts raised on the same source event.',
    ask: {
      kind: 'pick',
      from: 'alerts',
      count: 2,
      answers: [['Q2', 'Q3']],
      traps: [{ ids: ['Q4'], code: 'same-title-as-duplicate', note: 'Q4 has the same title but event dns:E79 on DB-01.' }],
    },
    hints: ['Three alerts share a title.', 'Only two share an event id.', 'Q2 and Q3: dns:E77.'],
    confusion: 'Three alerts share a title, but only two share an event id.',
    success: 'Q2 and Q3 are copies of dns:E77.',
  },
  {
    id: 'soc-s02-dup-c',
    moduleId: 'S02',
    skillId: 'soc.triage.duplicate-alert',
    evidenceId: C.id,
    goal: 'Pick the two alerts raised on the same source event.',
    ask: {
      kind: 'pick',
      from: 'alerts',
      count: 2,
      answers: [['Q1', 'Q3']],
      traps: [{ ids: ['Q4'], code: 'same-title-as-duplicate', note: 'Q4 is another event (id:E513): a second account was added.' }],
    },
    hints: ['Same asset, same title, maybe different events.', 'Read the event line: E512 or E513?', 'Q1 and Q3 both carry id:E512.'],
    confusion: 'Same asset and title can still be two different changes.',
    success: 'Q1 and Q3 share id:E512; Q4 is a separate change.',
  },
];

export const S02: DrillSet = { evidence: [A, B, C], drills };
