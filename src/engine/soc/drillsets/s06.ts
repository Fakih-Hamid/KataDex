/**
 * S06 · Understand an endpoint alert. An endpoint summary (local offset), an asset inventory (hostnames can be
 * reused or stale; device id and serial are stable) and a software deployment record (UTC windows).
 * A deployment explains a new process only when the device and the time both match.
 */
import type { Drill, DrillSet, EvidenceSet } from '../drill-types.ts';
import { opts, tbl } from './build.ts';

const EDR_COLS = ['#alert', '#time', '#hostname', '#device_id', '#serial', '#process', '#parent'];
const INV_COLS = ['#asset_tag', '#hostname', '#serial', '#device_id', 'status', 'owner'];
const DEP_COLS = ['#deployment', 'package', '#target', '#window', 'status'];

const A: EvidenceSet = {
  id: 'soc-ev-s06-a',
  title: 'Endpoint alert E-1 · LAPTOP-07',
  clockUtc: '2025-06-20T09:00:00Z',
  context: 'The endpoint agent flagged a new process. The desk says a viewer update was deployed this morning.',
  tables: [
    tbl('edr', 'Endpoint summary', EDR_COLS, [['E-1', '2025-06-20T10:05:00+02:00', 'LAPTOP-07', 'd-4471', 'SN-77A1', 'viewer-setup.exe', 'deploy-agent']], {
      timeKey: 'time',
      note: 'Times are the device local time with its offset.',
    }),
    tbl('inventory', 'Asset inventory', INV_COLS, [
      ['AT-1007', 'LAPTOP-07', 'SN-77A1', 'd-4471', 'in service', 'finance team'],
      ['AT-1012', 'LAPTOP-07', 'SN-90C2', 'd-5520', 'retired', 'finance team'],
      ['AT-1015', 'LAPTOP-15', 'SN-41B8', 'd-4480', 'in service', 'sales team'],
    ]),
    tbl('deploy', 'Software deployments', DEP_COLS, [
      ['DEP-31', 'viewer 4.2', 'AT-1012', '06:00–07:00 UTC', 'failed: device offline'],
      ['DEP-32', 'viewer 4.2', 'AT-1007', '07:30–08:30 UTC', 'completed'],
    ], { note: 'Windows are in UTC. Targets are asset tags.' }),
  ],
};

const B: EvidenceSet = {
  id: 'soc-ev-s06-b',
  title: 'Endpoint alert E-2 · WS-22',
  clockUtc: '2025-06-21T21:00:00Z',
  context: 'A new service appeared on WS-22. A patch deployment was scheduled this afternoon.',
  tables: [
    tbl('edr', 'Endpoint summary', EDR_COLS, [['E-2', '2025-06-21T15:40:00-04:00', 'WS-22', 'd-6102', 'SN-22F0', 'patchsvc.exe', 'services']], {
      timeKey: 'time',
      note: 'Times are the device local time with its offset.',
    }),
    tbl('inventory', 'Asset inventory', INV_COLS, [
      ['AT-2022', 'WS-22', 'SN-22F0', 'd-6102', 'in service', 'design team'],
      ['AT-2023', 'WS-23', 'SN-23A4', 'd-6103', 'in service', 'design team'],
    ]),
    tbl('deploy', 'Software deployments', DEP_COLS, [
      ['DEP-40', 'patch 2025-06', 'AT-2022', '15:00–16:00 UTC', 'completed'],
      ['DEP-41', 'patch 2025-06', 'AT-2023', '19:00–20:00 UTC', 'completed'],
    ], { note: 'Windows are in UTC. Targets are asset tags.' }),
  ],
};

const C: EvidenceSet = {
  id: 'soc-ev-s06-c',
  title: 'Endpoint alert E-3 · WS-NEW-3',
  clockUtc: '2025-06-24T12:00:00Z',
  context: 'A renamed workstation raised an alert. The inventory still lists its old hostname.',
  tables: [
    tbl('edr', 'Endpoint summary', EDR_COLS, [['E-3', '2025-06-24T18:20:00+09:00', 'WS-NEW-3', 'd-8810', 'SN-31F5', 'sync-client.exe', 'deploy-agent']], {
      timeKey: 'time',
      note: 'Times are the device local time with its offset.',
    }),
    tbl('inventory', 'Asset inventory', INV_COLS, [
      ['AT-2031', 'WS-14', 'SN-31F5', 'd-8810', 'in service', 'support team'],
      ['AT-2044', 'WS-NEW-3', 'SN-58D2', 'd-9034', 'in stock', 'support team'],
    ]),
    tbl('deploy', 'Software deployments', DEP_COLS, [
      ['DEP-55', 'sync client 3.1', 'AT-2044', '09:00–10:00 UTC', 'pending'],
      ['DEP-56', 'sync client 3.1', 'AT-2031', '09:00–10:00 UTC', 'completed'],
    ], { note: 'Windows are in UTC. Targets are asset tags.' }),
  ],
};

const NAME_ONLY = 'Hostnames get reused and renamed; the device id and serial identify the device.';

const drills: Drill[] = [
  {
    id: 'soc-s06-device-a',
    moduleId: 'S06',
    skillId: 'soc.endpoint.device-identity',
    evidenceId: A.id,
    goal: 'Pick the inventory row for the device in alert E-1.',
    ask: {
      kind: 'pick',
      from: 'inventory',
      count: 1,
      answers: [['AT-1007']],
      traps: [{ ids: ['AT-1012'], code: 'name-only-device-match', note: 'AT-1012 shares the hostname but has another serial and device id: a retired laptop.' }],
    },
    hints: ['Two rows share the hostname.', 'Compare device_id and serial with E-1.', 'd-4471 / SN-77A1 → AT-1007.'],
    confusion: NAME_ONLY,
    success: 'AT-1007 matches on device id and serial, not just the name.',
  },
  {
    id: 'soc-s06-device-b',
    moduleId: 'S06',
    skillId: 'soc.endpoint.device-identity',
    evidenceId: B.id,
    goal: 'Pick the inventory row for the device in alert E-2.',
    ask: {
      kind: 'pick',
      from: 'inventory',
      count: 1,
      answers: [['AT-2022']],
      traps: [{ ids: ['AT-2023'], code: 'name-only-device-match', note: 'AT-2023 is WS-23 with device d-6103: a neighbour, not E-2.' }],
    },
    hints: ['Match on a stable identifier.', 'E-2 carries d-6102 and SN-22F0.', 'AT-2022.'],
    confusion: NAME_ONLY,
    success: 'AT-2022: same device id and serial as E-2.',
  },
  {
    id: 'soc-s06-device-c',
    moduleId: 'S06',
    skillId: 'soc.endpoint.device-identity',
    evidenceId: C.id,
    goal: 'Pick the inventory row for the device in alert E-3.',
    ask: {
      kind: 'pick',
      from: 'inventory',
      count: 1,
      answers: [['AT-2031']],
      traps: [{ ids: ['AT-2044'], code: 'name-only-device-match', note: 'AT-2044 has the new name but another serial: an unused machine in stock.' }],
    },
    hints: ['The inventory may hold an old hostname.', 'Find SN-31F5 / d-8810.', 'AT-2031 (listed as WS-14).'],
    confusion: 'A renamed device keeps its serial and device id; the inventory name can be stale.',
    success: 'AT-2031: same serial and device id, old hostname.',
  },
  // Times across sources
  {
    id: 'soc-s06-time-a',
    moduleId: 'S06',
    skillId: 'soc.endpoint.time-offset',
    evidenceId: A.id,
    goal: 'When did E-1 happen, in UTC?',
    ask: {
      kind: 'choose',
      options: opts(['0805', '08:05 UTC'], ['1005', '10:05 UTC'], ['1205', '12:05 UTC']),
      answer: ['0805'],
      traps: [
        { ids: ['1005'], code: 'wrong-clock', note: '10:05 is the local time; +02:00 means UTC is two hours earlier.' },
        { ids: ['1205'], code: 'offset-sign-flipped', note: 'A +02:00 offset is subtracted to reach UTC, not added.' },
      ],
      strip: true,
    },
    hints: ['The time carries +02:00.', 'Local = UTC + 2 h.', '10:05 − 2 h = 08:05 UTC.'],
    confusion: 'Local time with +02:00 is two hours ahead of UTC: subtract the offset.',
    success: '08:05 UTC: inside DEP-32 (07:30–08:30).',
  },
  {
    id: 'soc-s06-time-b',
    moduleId: 'S06',
    skillId: 'soc.endpoint.time-offset',
    evidenceId: B.id,
    goal: 'When did E-2 happen, in UTC?',
    ask: {
      kind: 'choose',
      options: opts(['1140', '11:40 UTC'], ['1540', '15:40 UTC'], ['1940', '19:40 UTC']),
      answer: ['1940'],
      traps: [
        { ids: ['1540'], code: 'wrong-clock', note: '15:40 is local time at −04:00; UTC is four hours later.' },
        { ids: ['1140'], code: 'offset-sign-flipped', note: 'A −04:00 offset means UTC is ahead: add four hours.' },
      ],
      strip: true,
    },
    hints: ['The time carries −04:00.', 'Local = UTC − 4 h.', '15:40 + 4 h = 19:40 UTC.'],
    confusion: 'A negative offset means UTC is later than the local time.',
    success: '19:40 UTC.',
  },
  {
    id: 'soc-s06-time-c',
    moduleId: 'S06',
    skillId: 'soc.endpoint.time-offset',
    evidenceId: C.id,
    goal: 'When did E-3 happen, in UTC?',
    ask: {
      kind: 'choose',
      options: opts(['0920', '09:20 UTC'], ['1820', '18:20 UTC'], ['0320', '03:20 UTC next day']),
      answer: ['0920'],
      traps: [
        { ids: ['1820'], code: 'wrong-clock', note: '18:20 is local time at +09:00; UTC is nine hours earlier.' },
        { ids: ['0320'], code: 'offset-sign-flipped', note: 'Adding the +09:00 offset moves the wrong way.' },
      ],
      strip: true,
    },
    hints: ['The time carries +09:00.', 'Subtract nine hours.', '18:20 − 9 h = 09:20 UTC.'],
    confusion: 'Normalise both sources to UTC before comparing a device time with a deployment window.',
    success: '09:20 UTC: inside the 09:00–10:00 window.',
  },
  // Does the deployment explain the process?
  {
    id: 'soc-s06-deploy-a',
    moduleId: 'S06',
    skillId: 'soc.endpoint.deployment-match',
    evidenceId: A.id,
    goal: 'Does a deployment explain the new process in E-1?',
    ask: {
      kind: 'choose',
      options: opts(
        ['dep32', 'Yes: DEP-32 matches device and time'],
        ['dep31', 'Yes: DEP-31 targets LAPTOP-07'],
        ['none', 'No: the time is outside every window'],
      ),
      answer: ['dep32'],
      traps: [
        { ids: ['dep31'], code: 'name-only-device-match', note: 'DEP-31 targets AT-1012, the retired laptop that shared the name.' },
        { ids: ['none'], code: 'wrong-clock', note: '10:05+02:00 is 08:05 UTC, inside DEP-32 07:30–08:30.' },
      ],
    },
    hints: ['Check device (asset tag) and time (UTC).', 'E-1 is AT-1007 at 08:05 UTC.', 'DEP-32: AT-1007, 07:30–08:30, completed.'],
    confusion: 'Both the device and the time must match for a deployment to explain a process.',
    success: 'DEP-32: same asset tag, and 08:05 UTC is inside its window.',
  },
  {
    id: 'soc-s06-deploy-b',
    moduleId: 'S06',
    skillId: 'soc.endpoint.deployment-match',
    evidenceId: B.id,
    goal: 'Does a deployment explain the new service in E-2?',
    ask: {
      kind: 'choose',
      options: opts(
        ['no-time', 'No: right device, wrong time'],
        ['dep40', 'Yes: DEP-40 matches'],
        ['dep41', 'Yes: DEP-41 matches the time'],
      ),
      answer: ['no-time'],
      traps: [
        { ids: ['dep40'], code: 'wrong-clock', note: 'E-2 is 19:40 UTC; DEP-40 ran 15:00–16:00 UTC. Only the local time fits.' },
        { ids: ['dep41'], code: 'partial-match-accepted', note: 'DEP-41 fits the time but targets AT-2023, another device.' },
      ],
    },
    hints: ['Convert E-2 to UTC first.', '19:40 UTC: which window holds it, and for which tag?', 'DEP-40 is the right device at the wrong time; DEP-41 the reverse.'],
    confusion: 'A match on device only, or on time only, does not explain the process.',
    success: 'No match: DEP-40 has the device, DEP-41 the time, none has both.',
  },
  {
    id: 'soc-s06-deploy-c',
    moduleId: 'S06',
    skillId: 'soc.endpoint.deployment-match',
    evidenceId: C.id,
    goal: 'Does a deployment explain the new process in E-3?',
    ask: {
      kind: 'choose',
      options: opts(
        ['dep56', 'Yes: DEP-56 matches device and time'],
        ['dep55', 'Yes: DEP-55 targets WS-NEW-3'],
        ['none', 'No: the inventory name differs'],
      ),
      answer: ['dep56'],
      traps: [
        { ids: ['dep55'], code: 'name-only-device-match', note: 'DEP-55 targets AT-2044, the machine in stock that has the new name.' },
        { ids: ['none'], code: 'name-only-device-match', note: 'The stale name does not matter: serial and device id match AT-2031.' },
      ],
    },
    hints: ['Identify the device first, then the time.', 'E-3 is AT-2031 at 09:20 UTC.', 'DEP-56: AT-2031, 09:00–10:00, completed.'],
    confusion: 'Match the deployment target by asset tag, after resolving the device by serial.',
    success: 'DEP-56 explains E-3: same device, time inside the window.',
  },
];

export const S06: DrillSet = { evidence: [A, B, C], drills };
