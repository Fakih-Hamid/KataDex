/**
 * The lab database: a fictional IT help desk for `lab.example`. Usernames are `user01`…`user12`, hostnames
 * `lab-…`; no real people, companies or addresses. NULLs are placed on purpose so LEFT JOIN and NULL lessons
 * are concrete: a team without members, a user without a team, devices without an owner or a known OS,
 * unassigned tickets, tickets without a device and tickets without logged minutes. Dates are ISO strings.
 */
import type { Database, TableData, TableDef, Value } from './types.ts';

const TEAMS: TableDef = {
  name: 'teams',
  columns: [
    { name: 'id', type: 'INTEGER', pk: true },
    { name: 'name', type: 'TEXT', notNull: true },
  ],
};

const USERS: TableDef = {
  name: 'users',
  columns: [
    { name: 'id', type: 'INTEGER', pk: true },
    { name: 'username', type: 'TEXT', notNull: true },
    { name: 'team_id', type: 'INTEGER', ref: { table: 'teams', column: 'id' } },
    { name: 'active', type: 'INTEGER', notNull: true },
  ],
};

const DEVICES: TableDef = {
  name: 'devices',
  columns: [
    { name: 'id', type: 'INTEGER', pk: true },
    { name: 'hostname', type: 'TEXT', notNull: true },
    { name: 'os', type: 'TEXT' },
    { name: 'owner_id', type: 'INTEGER', ref: { table: 'users', column: 'id' } },
    { name: 'purchased', type: 'TEXT' },
  ],
};

const TICKETS: TableDef = {
  name: 'tickets',
  columns: [
    { name: 'id', type: 'INTEGER', pk: true },
    { name: 'opened', type: 'TEXT', notNull: true },
    { name: 'subject', type: 'TEXT', notNull: true },
    { name: 'priority', type: 'TEXT', notNull: true },
    { name: 'status', type: 'TEXT', notNull: true },
    { name: 'device_id', type: 'INTEGER', ref: { table: 'devices', column: 'id' } },
    { name: 'assignee_id', type: 'INTEGER', ref: { table: 'users', column: 'id' } },
    { name: 'minutes', type: 'INTEGER' },
  ],
};

const teamRows: Value[][] = [
  [1, 'Service Desk'],
  [2, 'Network'],
  [3, 'Platform'],
  [4, 'Security'],
  [5, 'Data'],
];

const userRows: Value[][] = [
  [1, 'user01', 1, 1],
  [2, 'user02', 1, 1],
  [3, 'user03', 1, 0],
  [4, 'user04', 2, 1],
  [5, 'user05', 2, 1],
  [6, 'user06', 3, 1],
  [7, 'user07', 3, 1],
  [8, 'user08', 3, 0],
  [9, 'user09', 4, 1],
  [10, 'user10', 4, 1],
  [11, 'user11', 1, 1],
  [12, 'user12', null, 1],
];

const deviceRows: Value[][] = [
  [1, 'lab-ws-01', 'Windows 11', 1, '2023-03-14'],
  [2, 'lab-ws-02', 'Windows 11', 2, '2023-03-14'],
  [3, 'lab-ws-03', 'Windows 11', 4, '2024-01-22'],
  [4, 'lab-ws-04', 'Ubuntu 24.04', 6, '2024-06-03'],
  [5, 'lab-ws-05', 'Windows 11', null, '2022-11-08'],
  [6, 'lab-lt-01', 'macOS 15', 7, '2024-09-30'],
  [7, 'lab-lt-02', 'macOS 15', 9, '2025-01-15'],
  [8, 'lab-lt-03', 'Windows 11', 10, '2025-02-03'],
  [9, 'lab-lt-04', 'Ubuntu 24.04', 5, '2023-07-19'],
  [10, 'lab-lt-05', null, 3, '2021-05-02'],
  [11, 'lab-srv-01', 'Windows Server 2022', null, '2022-02-01'],
  [12, 'lab-srv-02', 'Ubuntu 24.04', null, '2024-04-10'],
  [13, 'lab-srv-03', 'Ubuntu 24.04', null, '2024-04-10'],
  [14, 'lab-ws-06', 'Windows 11', 11, '2025-03-05'],
  [15, 'lab-prn-01', null, null, '2020-09-14'],
];

const ticketRows: Value[][] = [
  [1, '2025-01-06', 'Password reset', 'low', 'closed', null, 1, 10],
  [2, '2025-01-07', 'VPN drops every hour', 'high', 'closed', 3, 4, 95],
  [3, '2025-01-09', 'Printer jam', 'low', 'closed', 15, 2, 20],
  [4, '2025-01-13', 'Disk almost full', 'medium', 'closed', 11, 6, 45],
  [5, '2025-01-14', 'New laptop setup', 'medium', 'closed', 7, 1, 120],
  [6, '2025-01-20', 'Wi-Fi slow in room B', 'medium', 'closed', null, 5, 60],
  [7, '2025-01-22', 'Phishing email reported', 'high', 'closed', 2, 9, 30],
  [8, '2025-01-27', 'Account locked', 'low', 'closed', null, 2, 5],
  [9, '2025-02-03', 'Backup job failed', 'critical', 'closed', 12, 7, 180],
  [10, '2025-02-04', 'Laptop battery swollen', 'high', 'closed', 10, 3, 40],
  [11, '2025-02-10', 'Monitor flickers', 'low', 'closed', 1, 11, 25],
  [12, '2025-02-12', 'Certificate expired', 'critical', 'closed', 11, 6, 75],
  [13, '2025-02-17', 'Mailbox full', 'low', 'closed', 8, 1, 15],
  [14, '2025-02-19', 'Firewall rule request', 'medium', 'closed', null, 4, 50],
  [15, '2025-02-24', 'Malware alert', 'critical', 'closed', 9, 10, 210],
  [16, '2025-03-03', 'Keyboard missing keys', 'low', 'closed', 14, 2, 10],
  [17, '2025-03-05', 'Server reboot loop', 'critical', 'closed', 13, 8, 240],
  [18, '2025-03-10', 'VPN drops every hour', 'high', 'closed', 6, 5, 70],
  [19, '2025-03-12', 'Printer offline', 'medium', 'closed', 15, 11, 35],
  [20, '2025-03-18', 'Software install request', 'low', 'pending', 4, 1, null],
  [21, '2025-03-20', 'Disk almost full', 'medium', 'closed', 12, 7, 55],
  [22, '2025-03-25', 'Suspicious login', 'high', 'closed', null, 9, 85],
  [23, '2025-03-31', 'Screen cracked', 'medium', 'pending', 6, 2, null],
  [24, '2025-04-02', 'DNS not resolving', 'high', 'closed', 11, 4, 65],
  [25, '2025-04-07', 'Password reset', 'low', 'closed', null, 11, 10],
  [26, '2025-04-09', 'Update failed', 'medium', 'open', 3, null, null],
  [27, '2025-04-14', 'Fan noise', 'low', 'open', 13, 6, null],
  [28, '2025-04-16', 'Phishing email reported', 'high', 'open', 8, 10, 20],
  [29, '2025-04-22', 'Laptop will not boot', 'critical', 'open', 9, null, null],
  [30, '2025-04-28', 'New laptop setup', 'medium', 'pending', 7, 1, 30],
  [31, '2025-05-05', 'Printer jam', 'low', 'open', 15, null, null],
  [32, '2025-05-07', 'Backup job failed', 'critical', 'open', 12, 7, 45],
  [33, '2025-05-12', 'VPN drops every hour', 'high', 'open', 1, null, null],
  [34, '2025-05-14', 'Mailbox full', 'low', 'open', 2, 2, null],
  [35, '2025-05-19', 'Wi-Fi slow in room B', 'medium', 'open', null, null, null],
  [36, '2025-05-21', 'Disk almost full', 'medium', 'open', 4, 6, null],
  [37, '2025-05-26', 'Account locked', 'low', 'pending', null, 11, 5],
  [38, '2025-06-02', 'Malware alert', 'critical', 'open', 14, null, null],
  [39, '2025-06-04', 'Monitor flickers', 'low', 'open', 5, null, null],
  [40, '2025-06-09', 'Firewall rule request', 'medium', 'open', null, 4, null],
];

function table(def: TableDef, rows: Value[][]): TableData {
  return { def, rows: rows.map((r) => Object.freeze([...r])) };
}

/** Table order for the schema panel: parents first. */
export const TABLE_ORDER = ['teams', 'users', 'devices', 'tickets'] as const;

/** A fresh copy of the base lab database (immutable maps; safe to share). */
export function baseDatabase(): Database {
  return new Map<string, TableData>([
    ['teams', table(TEAMS, teamRows)],
    ['users', table(USERS, userRows)],
    ['devices', table(DEVICES, deviceRows)],
    ['tickets', table(TICKETS, ticketRows)],
  ]);
}

export const BASE_DB: Database = baseDatabase();
