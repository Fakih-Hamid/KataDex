/**
 * S07 · Interpret network traces. DNS resolver, gateway and application (proxy) summaries.
 * A DNS answer is not a connection; a connection record is not a completed request; the three are correlated
 * by client, destination address, port and time. Addresses come from documentation ranges (RFC 5737).
 */
import type { Drill, DrillSet, EvidenceSet } from '../drill-types.ts';
import { opts, tbl } from './build.ts';

const DNS_COLS = ['#dns', '#time', '#client', '#query', '#answer', '#rcode'];
const GW_COLS = ['#conn', '#time', '#client', '#dest', '#port', '#bytes_out', '#bytes_in', 'state'];
const APP_COLS = ['#req', '#time', '#client', '#host', '#method', '#path', '#status', '#bytes'];

const A: EvidenceSet = {
  id: 'soc-ev-s07-a',
  title: 'Traffic to reports.partner.lab.example',
  clockUtc: '2025-06-25T10:00:00Z',
  context: 'A watchlist rule flagged lookups of a partner reporting host. Three sources describe the same minutes.',
  tables: [
    tbl('dns', 'DNS resolver log', DNS_COLS, [
      ['D1', '2025-06-25T09:00:01Z', '198.51.100.21', 'reports.partner.lab.example', '203.0.113.40', 'NOERROR'],
      ['D2', '2025-06-25T09:02:00Z', '198.51.100.34', 'reports.partner.lab.example', '203.0.113.40', 'NOERROR'],
      ['D3', '2025-06-25T09:05:10Z', '198.51.100.50', 'reports.partner.lab.example', '203.0.113.40', 'NOERROR'],
    ], { timeKey: 'time' }),
    tbl('gateway', 'Gateway connections', GW_COLS, [
      ['G1', '2025-06-25T09:00:02Z', '198.51.100.21', '203.0.113.40', '443', '1200', '4800', 'closed'],
      ['G2', '2025-06-25T09:02:01Z', '198.51.100.34', '203.0.113.40', '443', '0', '0', 'reset'],
      ['G3', '2025-06-25T09:30:12Z', '198.51.100.21', '203.0.113.40', '443', '900', '300', 'closed'],
    ], { timeKey: 'time' }),
    tbl('app', 'Web proxy log', APP_COLS, [
      ['P1', '2025-06-25T09:00:02Z', '198.51.100.21', 'reports.partner.lab.example', 'GET', '/monthly', '200', '4200'],
      ['P2', '2025-06-25T09:30:12Z', '198.51.100.21', 'reports.partner.lab.example', 'GET', '/admin', '403', '120'],
    ], { timeKey: 'time' }),
  ],
};

const B: EvidenceSet = {
  id: 'soc-ev-s07-b',
  title: 'Traffic to updates.lab.example',
  clockUtc: '2025-06-26T15:00:00Z',
  context: 'A workstation resolved an update host many times. Did anything actually download?',
  tables: [
    tbl('dns', 'DNS resolver log', DNS_COLS, [
      ['D4', '2025-06-26T14:10:00Z', '198.51.100.62', 'updates.lab.example', '203.0.113.77', 'NOERROR'],
      ['D5', '2025-06-26T14:11:00Z', '198.51.100.62', 'cdn.updates.lab.example', '—', 'NXDOMAIN'],
      ['D6', '2025-06-26T14:20:00Z', '198.51.100.63', 'updates.lab.example', '203.0.113.77', 'NOERROR'],
    ], { timeKey: 'time' }),
    tbl('gateway', 'Gateway connections', GW_COLS, [
      ['G4', '2025-06-26T14:10:01Z', '198.51.100.62', '203.0.113.77', '443', '850', '0', 'timeout'],
      ['G5', '2025-06-26T14:20:01Z', '198.51.100.63', '203.0.113.77', '443', '1100', '96000', 'closed'],
    ], { timeKey: 'time' }),
    tbl('app', 'Web proxy log', APP_COLS, [
      ['P3', '2025-06-26T14:20:01Z', '198.51.100.63', 'updates.lab.example', 'GET', '/pkg/viewer-4.2', '200', '95500'],
    ], { timeKey: 'time' }),
  ],
};

const C: EvidenceSet = {
  id: 'soc-ev-s07-c',
  title: 'Traffic to files.lab.example',
  clockUtc: '2025-06-27T11:00:00Z',
  context: 'An upload to the internal file portal was reported. Two clients talked to the same address.',
  tables: [
    tbl('dns', 'DNS resolver log', DNS_COLS, [
      ['D7', '2025-06-27T10:15:00Z', '198.51.100.80', 'files.lab.example', '203.0.113.12', 'NOERROR'],
      ['D8', '2025-06-27T10:16:30Z', '198.51.100.81', 'files.lab.example', '203.0.113.12', 'NOERROR'],
    ], { timeKey: 'time' }),
    tbl('gateway', 'Gateway connections', GW_COLS, [
      ['G6', '2025-06-27T10:15:01Z', '198.51.100.80', '203.0.113.12', '443', '52000', '900', 'closed'],
      ['G7', '2025-06-27T10:16:31Z', '198.51.100.81', '203.0.113.12', '443', '48000', '700', 'closed'],
      ['G8', '2025-06-27T10:40:00Z', '198.51.100.80', '203.0.113.12', '80', '300', '200', 'closed'],
    ], { timeKey: 'time' }),
    tbl('app', 'Web proxy log', APP_COLS, [
      ['P4', '2025-06-27T10:15:01Z', '198.51.100.80', 'files.lab.example', 'POST', '/upload', '201', '51800'],
      ['P5', '2025-06-27T10:16:31Z', '198.51.100.81', 'files.lab.example', 'POST', '/upload', '413', '47900'],
    ], { timeKey: 'time' }),
  ],
};

const DNS = 'A DNS answer shows a name was resolved; a connection needs a gateway record.';
const CONN = 'A connection record shows packets were exchanged; a completed request needs an application record and its status.';

const drills: Drill[] = [
  {
    id: 'soc-s07-dns-a',
    moduleId: 'S07',
    skillId: 'soc.network.dns-not-connection',
    evidenceId: A.id,
    goal: 'Pick the DNS answer with no recorded connection at all.',
    ask: {
      kind: 'pick',
      from: 'dns',
      count: 1,
      answers: [['D3']],
      traps: [{ ids: ['D2'], code: 'known-treated-as-unknown', note: 'D2 has a connection record (G2), even though it was reset.' }],
    },
    hints: ['For each answer, look for the same client in the gateway table.', '.21 → G1, .34 → G2, .50 → ?', 'D3: client 198.51.100.50 never appears in the gateway log.'],
    confusion: DNS,
    success: 'D3: resolved, but no connection from 198.51.100.50 is recorded.',
  },
  {
    id: 'soc-s07-dns-b',
    moduleId: 'S07',
    skillId: 'soc.network.dns-not-connection',
    evidenceId: B.id,
    goal: 'What does D5 show about 198.51.100.62?',
    ask: {
      kind: 'choose',
      options: opts(['nx', 'The name did not resolve'], ['conn', 'It connected to the CDN'], ['dl', 'It downloaded from the CDN']),
      answer: ['nx'],
      traps: [
        { ids: ['conn'], code: 'dns-as-connection', note: 'NXDOMAIN means no address was returned; no connection follows from it.' },
        { ids: ['dl'], code: 'exceeded-evidence', note: 'Nothing was resolved, connected or requested for that name.' },
      ],
      strip: true,
    },
    hints: ['Read the rcode column.', 'NXDOMAIN: the name does not exist.', 'No address, so nothing to connect to.'],
    confusion: DNS,
    success: 'NXDOMAIN: the lookup failed; nothing more is shown.',
  },
  {
    id: 'soc-s07-dns-c',
    moduleId: 'S07',
    skillId: 'soc.network.dns-not-connection',
    evidenceId: C.id,
    goal: 'What does D8 alone establish?',
    ask: {
      kind: 'choose',
      options: opts(['resolved', '.81 resolved the name'], ['uploaded', '.81 uploaded a file'], ['connected', '.81 opened a connection']),
      answer: ['resolved'],
      traps: [
        { ids: ['connected'], code: 'dns-as-connection', note: 'The connection is G7, a separate record; D8 is only the lookup.' },
        { ids: ['uploaded'], code: 'exceeded-evidence', note: 'A lookup says nothing about an upload; P5 even shows a refused one.' },
      ],
      strip: true,
    },
    hints: ['One record, one fact.', 'D8 is a resolver answer.', 'It shows a name resolved for 198.51.100.81.'],
    confusion: DNS,
    success: 'A lookup only: the connection and the request are other records.',
  },
  // Connection vs completed request
  {
    id: 'soc-s07-conn-a',
    moduleId: 'S07',
    skillId: 'soc.network.connection-not-request',
    evidenceId: A.id,
    goal: 'Pick the proxy record of a completed, successful request.',
    ask: {
      kind: 'pick',
      from: 'app',
      count: 1,
      answers: [['P1']],
      traps: [{ ids: ['P2'], code: 'status-ignored', note: 'P2 completed with status 403: the server refused it.' }],
    },
    hints: ['Look at the status column.', '2xx means success; 403 means refused.', 'P1: GET /monthly, 200.'],
    confusion: 'A request can complete and still be refused: read the status.',
    success: 'P1: status 200, 4200 bytes returned.',
  },
  {
    id: 'soc-s07-conn-b',
    moduleId: 'S07',
    skillId: 'soc.network.connection-not-request',
    evidenceId: B.id,
    goal: 'Pick the gateway record that never completed a request.',
    ask: {
      kind: 'pick',
      from: 'gateway',
      count: 1,
      answers: [['G4']],
      traps: [{ ids: ['G5'], code: 'connection-as-request', note: 'G5 has a matching proxy record (P3, status 200).' }],
    },
    hints: ['A completed request shows up in the proxy log.', 'G4: 0 bytes in, timeout; no proxy row for .62.', 'G4.'],
    confusion: CONN,
    success: 'G4: bytes went out, nothing came back, no request completed.',
  },
  {
    id: 'soc-s07-conn-c',
    moduleId: 'S07',
    skillId: 'soc.network.connection-not-request',
    evidenceId: C.id,
    goal: 'Both clients sent ~50 KB. Which upload completed?',
    ask: {
      kind: 'choose',
      options: opts(['p4', 'Only .80 (P4: 201)'], ['both', 'Both: the bytes left'], ['p5', 'Only .81 (P5)']),
      answer: ['p4'],
      traps: [
        { ids: ['both'], code: 'connection-as-request', note: 'Bytes out on G7 show traffic; P5 shows the server refused it (413).' },
        { ids: ['p5'], code: 'status-ignored', note: '413 means the server refused the request as too large.' },
      ],
      strip: true,
    },
    hints: ['Bytes out is not success.', 'Compare P4 and P5 status.', '201 created vs 413 refused.'],
    confusion: CONN,
    success: 'Only P4 completed (201); P5 was refused (413).',
  },
  // Correlate the three sources
  {
    id: 'soc-s07-corr-a',
    moduleId: 'S07',
    skillId: 'soc.network.correlate',
    evidenceId: A.id,
    goal: 'Pick the gateway record that matches proxy record P1.',
    ask: {
      kind: 'pick',
      from: 'gateway',
      count: 1,
      answers: [['G1']],
      traps: [{ ids: ['G3'], code: 'correlated-by-host-only', note: 'G3 has the same client and address but is 30 minutes later: it matches P2.' }],
    },
    hints: ['Match client, address, port and time.', 'P1: .21 at 09:00:02, host resolves to 203.0.113.40 (D1).', 'G1: .21 → 203.0.113.40:443 at 09:00:02.'],
    confusion: 'Client and address are not enough: the time must line up too.',
    success: 'G1: same client, address, port 443 and second as P1.',
  },
  {
    id: 'soc-s07-corr-b',
    moduleId: 'S07',
    skillId: 'soc.network.correlate',
    evidenceId: B.id,
    goal: 'Pick the DNS answer that led to proxy record P3.',
    ask: {
      kind: 'pick',
      from: 'dns',
      count: 1,
      answers: [['D6']],
      traps: [{ ids: ['D4'], code: 'correlated-by-host-only', note: 'D4 is the same name, but for client .62 at 14:10.' }],
    },
    hints: ['Same name appears twice.', 'P3 is client .63 at 14:20:01.', 'D6: .63 resolved updates.lab.example at 14:20:00.'],
    confusion: 'The same name resolved twice: the client and the minute pick the right answer.',
    success: 'D6 → G5 → P3: one client, one address, one minute.',
  },
  {
    id: 'soc-s07-corr-c',
    moduleId: 'S07',
    skillId: 'soc.network.correlate',
    evidenceId: C.id,
    goal: 'Pick the gateway record that carried upload P4.',
    ask: {
      kind: 'pick',
      from: 'gateway',
      count: 1,
      answers: [['G6']],
      traps: [{ ids: ['G8'], code: 'correlated-by-host-only', note: 'G8 is the same client and address, but port 80 and 25 minutes later.' }],
    },
    hints: ['Port and time matter.', 'P4: .80 at 10:15:01 over HTTPS.', 'G6: .80 → 203.0.113.12:443 at 10:15:01.'],
    confusion: 'Correlate on client, address, port and time, not the address alone.',
    success: 'G6: same client, port 443 and second as P4.',
  },
];

export const S07: DrillSet = { evidence: [A, B, C], drills };
