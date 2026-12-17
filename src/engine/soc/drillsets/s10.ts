/**
 * S10 · Assess scope and impact. The case records, the rack placement (guest → host, same inventory as the
 * infrastructure lab) and the business-service map. Separate confirmed effects (a record shows them),
 * plausible dependencies (the map links them, no record shows an effect) and unknown scope (no record covers it).
 */
import type { Drill, DrillSet, EvidenceSet } from '../drill-types.ts';
import { opts, tbl } from './build.ts';

const REC_COLS = ['#record', '#time', '#asset', 'what', 'result'];
const PLACE_COLS = ['#asset', 'kind', '#runs_on', 'role'];
const SVC_COLS = ['#service', 'name', '#depends_on', 'owner', 'criticality'];
const SCOPE = opts(
  ['confirmed', 'Confirmed: a record shows it'],
  ['plausible', 'Plausible: the map links it, no record shows it'],
  ['unknown', 'Unknown: no supplied record covers it'],
  ['ruled-out', 'Ruled out'],
);

const A: EvidenceSet = {
  id: 'soc-ev-s10-a',
  title: 'Scope · FILE-01 Archive change',
  clockUtc: '2025-06-15T10:00:00Z',
  context: 'The Archive change on FILE-01 (case soc-01) is still being verified. What could it touch?',
  tables: [
    tbl('records', 'Case records', REC_COLS, [['R3', '2025-06-15T09:03:00Z', 'FILE-01', 'read access added on Archive', 'success']], { timeKey: 'time' }),
    tbl('placement', 'Rack placement (2025-06-15)', PLACE_COLS, [
      ['FILE-01', 'guest', 'HV-02', 'Windows file service'],
      ['BACKUP-01', 'guest', 'HV-02', 'backup jobs'],
      ['WEB-01', 'guest', 'HV-01', 'intranet web server'],
      ['HV-02', 'host', '—', 'hypervisor'],
    ]),
    tbl('services', 'Business services', SVC_COLS, [
      ['S-1', 'Monthly reporting', 'FILE-01', 'file-services team', 'important'],
      ['S-2', 'Intranet', 'WEB-01', 'web team', 'routine'],
      ['S-3', 'Nightly backup', 'BACKUP-01', 'infrastructure team', 'important'],
    ]),
  ],
};

const B: EvidenceSet = {
  id: 'soc-ev-s10-b',
  title: 'Scope · APP-02 share link',
  clockUtc: '2025-06-15T14:00:00Z',
  context: 'A share link was created on APP-02 Uploads (case soc-final-a). Map what depends on it.',
  tables: [
    tbl('records', 'Case records', REC_COLS, [['F3', '2025-06-15T07:50:00-05:00', 'APP-02', 'share link created on Uploads', 'success']], { timeKey: 'time' }),
    tbl('placement', 'Rack placement (2025-06-15)', PLACE_COLS, [
      ['APP-02', 'guest', 'HV-01', 'partner web application'],
      ['DB-01', 'guest', 'HV-01', 'orders database'],
      ['HV-01', 'host', '—', 'hypervisor'],
    ]),
    tbl('services', 'Business services', SVC_COLS, [
      ['S-5', 'Partner exports', 'APP-02', 'application-services team', 'important'],
      ['S-6', 'Orders', 'DB-01', 'sales operations', 'business-critical'],
      ['S-7', 'Partner uploads', 'APP-02', 'application-services team', 'important'],
    ]),
  ],
};

const C: EvidenceSet = {
  id: 'soc-ev-s10-c',
  title: 'Scope · DC-01 group change',
  clockUtc: '2025-06-17T10:00:00Z',
  context: 'An account was added to an admin group on DC-01. Only DC-01 logs were supplied.',
  tables: [
    tbl('records', 'Case records', REC_COLS, [['I9', '2025-06-17T09:00:00Z', 'DC-01', 'helpdesk-01 added to Server-Admins', 'success']], { timeKey: 'time' }),
    tbl('placement', 'Rack placement (2025-06-17)', PLACE_COLS, [
      ['DC-01', 'guest', 'HV-03', 'directory'],
      ['PAY-01', 'guest', 'HV-03', 'payroll application'],
      ['FILE-01', 'guest', 'HV-02', 'Windows file service'],
    ]),
    tbl('services', 'Business services', SVC_COLS, [
      ['S-8', 'Staff sign-in', 'DC-01', 'identity team', 'business-critical'],
      ['S-9', 'Shared folders', 'FILE-01, DC-01', 'file-services team', 'important'],
      ['S-10', 'Payroll', 'PAY-01', 'payroll team', 'business-critical'],
    ]),
  ],
};

const drills: Drill[] = [
  {
    id: 'soc-s10-map-a',
    moduleId: 'S10',
    skillId: 'soc.scope.service-map',
    evidenceId: A.id,
    goal: 'Pick the business service that depends on the changed guest.',
    ask: {
      kind: 'pick',
      from: 'services',
      count: 1,
      answers: [['S-1']],
      traps: [{ ids: ['S-3'], code: 'host-named-as-guest', note: 'BACKUP-01 shares host HV-02, but the change is on guest FILE-01.' }],
    },
    hints: ['The record names the asset.', 'FILE-01 is a guest; which service lists it?', 'S-1 Monthly reporting.'],
    confusion: 'Follow the guest named in the record, not the host it shares with others.',
    success: 'S-1 Monthly reporting depends on FILE-01.',
  },
  {
    id: 'soc-s10-map-b',
    moduleId: 'S10',
    skillId: 'soc.scope.service-map',
    evidenceId: B.id,
    goal: 'Pick the two services that depend on APP-02.',
    ask: {
      kind: 'pick',
      from: 'services',
      count: 2,
      answers: [['S-5', 'S-7']],
      traps: [{ ids: ['S-6'], code: 'host-named-as-guest', note: 'Orders runs on DB-01; sharing host HV-01 is not a dependency.' }],
    },
    hints: ['Filter: depends_on = APP-02', 'Two rows remain.', 'S-5 and S-7.'],
    confusion: 'Guests on the same host are neighbours, not dependencies.',
    success: 'S-5 and S-7 depend on APP-02.',
  },
  {
    id: 'soc-s10-map-c',
    moduleId: 'S10',
    skillId: 'soc.scope.service-map',
    evidenceId: C.id,
    goal: 'Pick the two services that depend on DC-01.',
    ask: {
      kind: 'pick',
      from: 'services',
      count: 2,
      answers: [['S-8', 'S-9']],
      traps: [{ ids: ['S-10'], code: 'host-named-as-guest', note: 'Payroll runs on PAY-01; it only shares host HV-03 with DC-01.' }],
    },
    hints: ['A service can depend on several assets.', 'Use: depends_on ~ DC-01', 'S-8 and S-9.'],
    confusion: 'Read the dependency column; the host column only says where guests run.',
    success: 'S-8 and S-9 list DC-01 among their dependencies.',
  },
  // Confirmed / plausible / unknown
  {
    id: 'soc-s10-class-a',
    moduleId: 'S10',
    skillId: 'soc.scope.confirmed-plausible',
    evidenceId: A.id,
    goal: 'Classify: "Monthly reporting is affected."',
    ask: {
      kind: 'choose',
      options: SCOPE,
      answer: ['plausible'],
      traps: [
        { ids: ['confirmed'], code: 'dependency-as-confirmed', note: 'The map links S-1 to FILE-01; no record shows reporting affected.' },
        { ids: ['ruled-out'], code: 'unknown-as-none', note: 'The dependency exists; nothing rules an effect out.' },
        { ids: ['unknown'], code: 'known-treated-as-unknown', note: 'The map does link them: that makes it a plausible dependency.' },
      ],
    },
    hints: ['Is there a record of the effect?', 'Is there a link in the map?', 'Map link, no record: plausible.'],
    confusion: 'A dependency in the map makes an effect plausible, not confirmed.',
    success: 'Plausible: linked by the map, not shown by a record.',
  },
  {
    id: 'soc-s10-class-b',
    moduleId: 'S10',
    skillId: 'soc.scope.confirmed-plausible',
    evidenceId: B.id,
    goal: 'Classify: "A share link was created on APP-02 Uploads."',
    ask: {
      kind: 'choose',
      options: SCOPE,
      answer: ['confirmed'],
      traps: [
        { ids: ['plausible', 'unknown'], code: 'known-treated-as-unknown', note: 'F3 records it with result success.' },
        { ids: ['ruled-out'], code: 'unknown-as-none', note: 'F3 records it.' },
      ],
    },
    hints: ['Look for a record.', 'F3: share link created, success.', 'Confirmed.'],
    confusion: 'A supplied record makes an effect confirmed, within what the record says.',
    success: 'Confirmed by F3.',
  },
  {
    id: 'soc-s10-class-c',
    moduleId: 'S10',
    skillId: 'soc.scope.confirmed-plausible',
    evidenceId: C.id,
    goal: 'Classify: "Other servers on HV-03 were changed too."',
    ask: {
      kind: 'choose',
      options: SCOPE,
      answer: ['unknown'],
      traps: [
        { ids: ['ruled-out'], code: 'unknown-as-none', note: 'Only DC-01 logs were supplied: no record is not proof of no change.' },
        { ids: ['confirmed'], code: 'exceeded-evidence', note: 'No supplied record shows a change on PAY-01.' },
        { ids: ['plausible'], code: 'host-named-as-guest', note: 'Sharing a host is not a dependency in the service map.' },
      ],
    },
    hints: ['Which logs were supplied?', 'Only DC-01. PAY-01 is not covered.', 'Unknown scope.'],
    confusion: 'Missing records leave scope unknown; they do not rule anything out.',
    success: 'Unknown: no supplied record covers the other servers.',
  },
];

export const S10: DrillSet = { evidence: [A, B, C], drills };
