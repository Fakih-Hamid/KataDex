/**
 * The reference fixture: one fictional 12U rack, a management workstation and
 * the records of a fictional backup service. Entirely synthetic. Stable IDs.
 *
 * This is one plausible design, not a recommendation. One switch, one storage
 * appliance, one power path: no failover or redundancy is implied.
 */
import type { SourceRef } from '../shared/types.ts';
import type {
  AppDependency,
  BackupJobReport,
  Datastore,
  Device,
  EvidenceItem,
  Fixture,
  Guest,
  GuestAdapter,
  Inventory,
  ManagementLink,
  PermittedFlow,
  Port,
  PortGroup,
  Segment,
  SegmentMembership,
  Service,
  SourceTag,
  SwitchPortConfig,
  VirtualSwitch,
} from './types.ts';

export const SCENARIO_DATE = '2025-06-15';
export const EARLIER_SCENARIO_DATE = '2025-03-01';

const INV_JUNE: SourceTag = { doc: 'inventory-2025-06-15', at: SCENARIO_DATE };
const INV_MARCH: SourceTag = { doc: 'inventory-2025-03-01', at: EARLIER_SCENARIO_DATE };
const CABLING: SourceTag = { doc: 'cabling-sheet', at: '2025-05-02' };
const NETWORK: SourceTag = { doc: 'network-design', at: '2025-05-02' };
const ZONES: SourceTag = { doc: 'gateway-zone-diagram', at: '2025-05-02' };
const VCENTER: SourceTag = { doc: 'vcenter-export', at: SCENARIO_DATE };
const CATALOGUE: SourceTag = { doc: 'service-catalogue', at: '2025-06-01' };
const UPS: SourceTag = { doc: 'ups-load-summary', at: SCENARIO_DATE };
const REGISTER: SourceTag = { doc: 'backup-register', at: SCENARIO_DATE };
const JOB_REPORT: SourceTag = { doc: 'backup-job-report', at: '2025-06-14' };

const devices: readonly Device[] = [
  {
    id: 'PP-01',
    class: 'patch-panel',
    units: [12, 12],
    model: 'Lab PP-24 passive panel',
    faceplate: { bays: 0, vents: 'none', frontPorts: 24, leds: 0, legend: 'PP-01', psuCount: 0 },
    hasConsole: false,
    purpose: 'Passive patch panel. No management console: it only terminates cables.',
    source: INV_JUNE,
  },
  {
    id: 'SW-01',
    class: 'switch',
    units: [11, 11],
    model: 'Lab MS-24 managed switch',
    faceplate: { bays: 0, vents: 'slots', frontPorts: 24, leds: 24, legend: 'SW-01', psuCount: 1 },
    hasConsole: false,
    purpose: 'Managed switch with labelled port records. Carries the mgmt, server and storage VLANs.',
    source: INV_JUNE,
  },
  {
    id: 'GW-01',
    class: 'gateway',
    units: [10, 10],
    model: 'Lab GW-1U gateway',
    faceplate: { bays: 0, vents: 'slots', frontPorts: 4, leds: 4, legend: 'GW-01', psuCount: 1 },
    hasConsole: false,
    purpose: 'Network gateway between segments, documented by a supplied zone diagram.',
    source: INV_JUNE,
  },
  {
    id: 'HV-01',
    class: 'server',
    units: [8, 7],
    model: 'Lab SR-2U rack server',
    os: 'ESXi 8.0',
    faceplate: { bays: 8, vents: 'mesh', frontPorts: 0, leds: 3, legend: 'HV-01', psuCount: 1 },
    hasConsole: true,
    purpose: 'Physical server running the ESXi hypervisor. Hosts guests; it is not itself a guest.',
    source: INV_JUNE,
  },
  {
    id: 'HV-02',
    class: 'server',
    units: [6, 5],
    model: 'Lab SR-2U rack server',
    os: 'ESXi 8.0',
    faceplate: { bays: 8, vents: 'mesh', frontPorts: 0, leds: 3, legend: 'HV-02', psuCount: 1 },
    hasConsole: true,
    purpose: 'Physical server running the ESXi hypervisor. Hosts guests, including the vCenter appliance.',
    source: INV_JUNE,
  },
  {
    id: 'NAS-01',
    class: 'storage',
    units: [4, 3],
    model: 'Lab NS-2U storage appliance',
    faceplate: { bays: 12, vents: 'grille', frontPorts: 0, leds: 12, legend: 'NAS-01', psuCount: 1 },
    hasConsole: false,
    purpose: 'Storage appliance serving the shared VM datastore DS-01 over NFS.',
    source: INV_JUNE,
  },
  {
    id: 'UPS-01',
    class: 'ups',
    units: [2, 1],
    model: 'Lab UP-2U uninterruptible power supply',
    faceplate: { bays: 0, vents: 'grille', frontPorts: 0, leds: 5, legend: 'UPS-01', psuCount: 0 },
    hasConsole: false,
    purpose: 'Uninterruptible power supply with a supplied load summary. One power path only.',
    source: INV_JUNE,
  },
  {
    id: 'WS-01',
    class: 'workstation',
    units: null,
    model: 'Lab WK desktop',
    faceplate: { bays: 1, vents: 'slots', frontPorts: 0, leds: 1, legend: 'WS-01', psuCount: 1 },
    hasConsole: false,
    purpose: 'Management workstation outside the rack. Where an administrator opens the consoles.',
    source: INV_JUNE,
  },
];

const guests: readonly Guest[] = [
  {
    id: 'DC-01',
    os: 'Windows Server 2022',
    roles: ['AD DS', 'DNS'],
    services: ['SVC-DIR'],
    purpose: 'Domain controller for lab.example. AD DS is a role on this guest, not a rack device.',
    source: VCENTER,
  },
  {
    id: 'DC-02',
    os: 'Windows Server 2022',
    roles: ['AD DS', 'DNS'],
    services: ['SVC-DIR'],
    purpose: 'Second domain controller for lab.example.',
    source: VCENTER,
  },
  {
    id: 'WEB-01',
    os: 'Ubuntu Server 24.04',
    roles: ['Web portal'],
    services: ['SVC-PORTAL'],
    purpose: 'Internal portal (fictional).',
    source: VCENTER,
  },
  {
    id: 'FILE-01',
    os: 'Windows Server 2022',
    roles: ['File Services'],
    services: ['SVC-FILES'],
    purpose: 'Shared documents service.',
    source: VCENTER,
  },
  {
    id: 'VC-01',
    os: 'vCenter Server Appliance 8',
    roles: ['Management'],
    services: ['SVC-MGMT'],
    purpose: 'vCenter Server appliance. Manages HV-01 and HV-02; is itself hosted by HV-02.',
    source: VCENTER,
  },
];

const inventories: readonly Inventory[] = [
  {
    id: 'inventory-2025-06-15',
    at: SCENARIO_DATE,
    placements: [
      { guestId: 'DC-01', hostId: 'HV-01', datastoreId: 'DS-01', at: SCENARIO_DATE, state: 'running', source: INV_JUNE },
      { guestId: 'WEB-01', hostId: 'HV-01', datastoreId: 'DS-01', at: SCENARIO_DATE, state: 'running', source: INV_JUNE },
      { guestId: 'DC-02', hostId: 'HV-02', datastoreId: 'DS-01', at: SCENARIO_DATE, state: 'running', source: INV_JUNE },
      { guestId: 'FILE-01', hostId: 'HV-02', datastoreId: 'DS-01', at: SCENARIO_DATE, state: 'running', source: INV_JUNE },
      { guestId: 'VC-01', hostId: 'HV-02', datastoreId: 'DS-01', at: SCENARIO_DATE, state: 'running', source: INV_JUNE },
    ],
  },
  {
    id: 'inventory-2025-03-01',
    at: EARLIER_SCENARIO_DATE,
    placements: [
      { guestId: 'DC-01', hostId: 'HV-01', datastoreId: 'DS-01', at: EARLIER_SCENARIO_DATE, state: 'running', source: INV_MARCH },
      { guestId: 'WEB-01', hostId: 'HV-01', datastoreId: 'DS-01', at: EARLIER_SCENARIO_DATE, state: 'running', source: INV_MARCH },
      // FILE-01 was on HV-01 in March: placement changes between inventories (module I11).
      { guestId: 'FILE-01', hostId: 'HV-01', datastoreId: 'DS-01', at: EARLIER_SCENARIO_DATE, state: 'running', source: INV_MARCH },
      { guestId: 'DC-02', hostId: 'HV-02', datastoreId: 'DS-01', at: EARLIER_SCENARIO_DATE, state: 'running', source: INV_MARCH },
      { guestId: 'VC-01', hostId: 'HV-02', datastoreId: 'DS-01', at: EARLIER_SCENARIO_DATE, state: 'running', source: INV_MARCH },
    ],
  },
];

const segments: readonly Segment[] = [
  { id: 'mgmt', name: 'Management', vlan: 10, cidr: '192.0.2.0/24', purpose: 'Administration of hosts, switch, gateway and NAS.', source: NETWORK },
  { id: 'server', name: 'Server', vlan: 20, cidr: '198.51.100.0/24', purpose: 'Guest traffic for directory, file and portal services.', source: NETWORK },
  { id: 'storage', name: 'Storage', vlan: 30, cidr: '203.0.113.0/24', purpose: 'NFS traffic between the hosts and NAS-01.', source: NETWORK },
];

const ports: readonly Port[] = [
  // Network cables (cabling sheet). Each cable is recorded once, from the switch side.
  { deviceId: 'SW-01', port: '1', kind: 'network', side: 'front', label: 'GW-01 lan1', linkTo: { deviceId: 'GW-01', port: 'lan1' }, source: CABLING },
  { deviceId: 'SW-01', port: '3', kind: 'network', side: 'front', label: 'HV-01 vmnic0', linkTo: { deviceId: 'HV-01', port: 'vmnic0' }, source: CABLING },
  { deviceId: 'SW-01', port: '4', kind: 'network', side: 'front', label: 'HV-01 vmnic1', linkTo: { deviceId: 'HV-01', port: 'vmnic1' }, source: CABLING },
  { deviceId: 'SW-01', port: '5', kind: 'network', side: 'front', label: 'HV-02 vmnic0', linkTo: { deviceId: 'HV-02', port: 'vmnic0' }, source: CABLING },
  { deviceId: 'SW-01', port: '6', kind: 'network', side: 'front', label: 'HV-02 vmnic1', linkTo: { deviceId: 'HV-02', port: 'vmnic1' }, source: CABLING },
  { deviceId: 'SW-01', port: '7', kind: 'network', side: 'front', label: 'NAS-01 eth0', linkTo: { deviceId: 'NAS-01', port: 'eth0' }, source: CABLING },
  // Deliberately missing label (module I02): the sheet records the cable but not what it serves.
  { deviceId: 'SW-01', port: '8', kind: 'network', side: 'front', linkTo: { deviceId: 'PP-01', port: 'F1' }, source: CABLING },
  { deviceId: 'SW-01', port: '9', kind: 'network', side: 'front', label: 'PP-01 F2 (WS-01)', linkTo: { deviceId: 'PP-01', port: 'F2' }, source: CABLING },
  // Patch panel: front ports face the switch, rear ports face the room.
  { deviceId: 'PP-01', port: 'F1', kind: 'network', side: 'front', label: 'to SW-01 8', linkTo: { deviceId: 'SW-01', port: '8' }, source: CABLING },
  { deviceId: 'PP-01', port: 'R1', kind: 'network', side: 'rear', note: 'Far end not documented on the cabling sheet.', source: CABLING },
  { deviceId: 'PP-01', port: 'F2', kind: 'network', side: 'front', label: 'to SW-01 9', linkTo: { deviceId: 'SW-01', port: '9' }, source: CABLING },
  { deviceId: 'PP-01', port: 'R2', kind: 'network', side: 'rear', label: 'WS-01 eth0', linkTo: { deviceId: 'WS-01', port: 'eth0' }, source: CABLING },
  // Device-side ports.
  { deviceId: 'GW-01', port: 'lan1', kind: 'network', side: 'rear', label: 'SW-01 1', linkTo: { deviceId: 'SW-01', port: '1' }, source: CABLING },
  { deviceId: 'GW-01', port: 'wan', kind: 'network', side: 'rear', label: 'Upstream', note: 'Outside the lab scope.', source: CABLING },
  { deviceId: 'HV-01', port: 'vmnic0', kind: 'network', side: 'rear', label: 'SW-01 3', linkTo: { deviceId: 'SW-01', port: '3' }, source: CABLING },
  { deviceId: 'HV-01', port: 'vmnic1', kind: 'network', side: 'rear', label: 'SW-01 4', linkTo: { deviceId: 'SW-01', port: '4' }, source: CABLING },
  { deviceId: 'HV-02', port: 'vmnic0', kind: 'network', side: 'rear', label: 'SW-01 5', linkTo: { deviceId: 'SW-01', port: '5' }, source: CABLING },
  { deviceId: 'HV-02', port: 'vmnic1', kind: 'network', side: 'rear', label: 'SW-01 6', linkTo: { deviceId: 'SW-01', port: '6' }, source: CABLING },
  { deviceId: 'NAS-01', port: 'eth0', kind: 'network', side: 'rear', label: 'SW-01 7', linkTo: { deviceId: 'SW-01', port: '7' }, source: CABLING },
  { deviceId: 'WS-01', port: 'eth0', kind: 'network', side: 'rear', label: 'PP-01 R2', linkTo: { deviceId: 'PP-01', port: 'R2' }, source: CABLING },
  // Power path (UPS outlets). A single path: nothing here implies continuity.
  { deviceId: 'UPS-01', port: 'out1', kind: 'power', side: 'rear', label: 'SW-01 psu', linkTo: { deviceId: 'SW-01', port: 'psu' }, source: CABLING },
  { deviceId: 'UPS-01', port: 'out2', kind: 'power', side: 'rear', label: 'GW-01 psu', linkTo: { deviceId: 'GW-01', port: 'psu' }, source: CABLING },
  { deviceId: 'UPS-01', port: 'out3', kind: 'power', side: 'rear', label: 'HV-01 psu1', linkTo: { deviceId: 'HV-01', port: 'psu1' }, source: CABLING },
  { deviceId: 'UPS-01', port: 'out4', kind: 'power', side: 'rear', label: 'HV-02 psu1', linkTo: { deviceId: 'HV-02', port: 'psu1' }, source: CABLING },
  { deviceId: 'UPS-01', port: 'out5', kind: 'power', side: 'rear', label: 'NAS-01 psu', linkTo: { deviceId: 'NAS-01', port: 'psu' }, source: CABLING },
  { deviceId: 'SW-01', port: 'psu', kind: 'power', side: 'rear', label: 'UPS-01 out1', linkTo: { deviceId: 'UPS-01', port: 'out1' }, source: CABLING },
  { deviceId: 'GW-01', port: 'psu', kind: 'power', side: 'rear', label: 'UPS-01 out2', linkTo: { deviceId: 'UPS-01', port: 'out2' }, source: CABLING },
  { deviceId: 'HV-01', port: 'psu1', kind: 'power', side: 'rear', label: 'UPS-01 out3', linkTo: { deviceId: 'UPS-01', port: 'out3' }, source: CABLING },
  { deviceId: 'HV-02', port: 'psu1', kind: 'power', side: 'rear', label: 'UPS-01 out4', linkTo: { deviceId: 'UPS-01', port: 'out4' }, source: CABLING },
  { deviceId: 'NAS-01', port: 'psu', kind: 'power', side: 'rear', label: 'UPS-01 out5', linkTo: { deviceId: 'UPS-01', port: 'out5' }, source: CABLING },
];

const switchPorts: readonly SwitchPortConfig[] = [
  { deviceId: 'SW-01', port: '1', mode: 'trunk', vlans: [10, 20, 30], source: NETWORK },
  { deviceId: 'SW-01', port: '3', mode: 'trunk', vlans: [10, 20], source: NETWORK },
  { deviceId: 'SW-01', port: '4', mode: 'access', vlans: [30], source: NETWORK },
  { deviceId: 'SW-01', port: '5', mode: 'trunk', vlans: [10, 20], source: NETWORK },
  { deviceId: 'SW-01', port: '6', mode: 'access', vlans: [30], source: NETWORK },
  { deviceId: 'SW-01', port: '7', mode: 'access', vlans: [30], source: NETWORK },
  { deviceId: 'SW-01', port: '8', mode: 'access', vlans: [10], source: NETWORK },
  { deviceId: 'SW-01', port: '9', mode: 'access', vlans: [10], source: NETWORK },
];

const virtualSwitches: readonly VirtualSwitch[] = [
  { id: 'hv01-vswitch0', hostId: 'HV-01', name: 'vSwitch0', uplinks: ['vmnic0'], source: VCENTER },
  { id: 'hv01-vswitch1', hostId: 'HV-01', name: 'vSwitch1', uplinks: ['vmnic1'], source: VCENTER },
  { id: 'hv02-vswitch0', hostId: 'HV-02', name: 'vSwitch0', uplinks: ['vmnic0'], source: VCENTER },
  { id: 'hv02-vswitch1', hostId: 'HV-02', name: 'vSwitch1', uplinks: ['vmnic1'], source: VCENTER },
];

const portGroups: readonly PortGroup[] = [
  { id: 'hv01-pg-mgmt', vswitchId: 'hv01-vswitch0', name: 'Management Network', vlan: 10, segmentId: 'mgmt', usage: 'vmkernel', source: VCENTER },
  { id: 'hv01-pg-server', vswitchId: 'hv01-vswitch0', name: 'PG-Server', vlan: 20, segmentId: 'server', usage: 'guest', source: VCENTER },
  { id: 'hv01-pg-storage', vswitchId: 'hv01-vswitch1', name: 'PG-Storage', vlan: 30, segmentId: 'storage', usage: 'vmkernel', source: VCENTER },
  { id: 'hv02-pg-mgmt', vswitchId: 'hv02-vswitch0', name: 'Management Network', vlan: 10, segmentId: 'mgmt', usage: 'vmkernel', source: VCENTER },
  { id: 'hv02-pg-mgmt-guest', vswitchId: 'hv02-vswitch0', name: 'PG-Mgmt', vlan: 10, segmentId: 'mgmt', usage: 'guest', source: VCENTER },
  { id: 'hv02-pg-server', vswitchId: 'hv02-vswitch0', name: 'PG-Server', vlan: 20, segmentId: 'server', usage: 'guest', source: VCENTER },
  { id: 'hv02-pg-storage', vswitchId: 'hv02-vswitch1', name: 'PG-Storage', vlan: 30, segmentId: 'storage', usage: 'vmkernel', source: VCENTER },
];

const guestAdapters: readonly GuestAdapter[] = [
  { guestId: 'DC-01', adapter: 'Network adapter 1', portGroupId: 'hv01-pg-server', source: VCENTER },
  { guestId: 'WEB-01', adapter: 'Network adapter 1', portGroupId: 'hv01-pg-server', source: VCENTER },
  { guestId: 'DC-02', adapter: 'Network adapter 1', portGroupId: 'hv02-pg-server', source: VCENTER },
  { guestId: 'FILE-01', adapter: 'Network adapter 1', portGroupId: 'hv02-pg-server', source: VCENTER },
  { guestId: 'VC-01', adapter: 'Network adapter 1', portGroupId: 'hv02-pg-mgmt-guest', source: VCENTER },
];

const segmentMemberships: readonly SegmentMembership[] = [
  { memberId: 'SW-01', segmentId: 'mgmt', via: 'management address', source: NETWORK },
  { memberId: 'GW-01', segmentId: 'mgmt', via: 'interface vlan10', source: NETWORK },
  { memberId: 'GW-01', segmentId: 'server', via: 'interface vlan20', source: NETWORK },
  { memberId: 'GW-01', segmentId: 'storage', via: 'interface vlan30', source: NETWORK },
  { memberId: 'HV-01', segmentId: 'mgmt', via: 'vmk0 on Management Network', source: NETWORK },
  { memberId: 'HV-01', segmentId: 'storage', via: 'vmk1 on PG-Storage', source: NETWORK },
  { memberId: 'HV-02', segmentId: 'mgmt', via: 'vmk0 on Management Network', source: NETWORK },
  { memberId: 'HV-02', segmentId: 'storage', via: 'vmk1 on PG-Storage', source: NETWORK },
  { memberId: 'NAS-01', segmentId: 'storage', via: 'eth0', source: NETWORK },
  { memberId: 'WS-01', segmentId: 'mgmt', via: 'eth0', source: NETWORK },
];

const datastores: readonly Datastore[] = [
  { id: 'DS-01', name: 'DS-01', backedBy: 'NAS-01', protocol: 'NFS', capacityGb: 4096, source: VCENTER },
];

const services: readonly Service[] = [
  { id: 'SVC-FILES', name: 'Shared documents', guestIds: ['FILE-01'], owner: 'File services team', source: CATALOGUE },
  { id: 'SVC-DIR', name: 'Directory and name resolution', guestIds: ['DC-01', 'DC-02'], owner: 'Directory team', source: CATALOGUE },
  { id: 'SVC-PORTAL', name: 'Internal portal', guestIds: ['WEB-01'], owner: 'Portal team', source: CATALOGUE },
  { id: 'SVC-MGMT', name: 'Virtualisation management', guestIds: ['VC-01'], owner: 'Platform team', source: CATALOGUE },
];

const managementLinks: readonly ManagementLink[] = [
  { managerId: 'VC-01', managedId: 'HV-01', source: VCENTER },
  { managerId: 'VC-01', managedId: 'HV-02', source: VCENTER },
];

const appDependencies: readonly AppDependency[] = [
  { fromId: 'WEB-01', toId: 'SVC-DIR', description: 'Name resolution for the portal.', source: CATALOGUE },
  { fromId: 'FILE-01', toId: 'SVC-DIR', description: 'Authentication of share access.', source: CATALOGUE },
  { fromId: 'VC-01', toId: 'SVC-DIR', description: 'Name resolution of the hosts.', source: CATALOGUE },
];

const permittedFlows: readonly PermittedFlow[] = [
  { fromSegment: 'mgmt', toSegment: 'server', protocol: 'HTTPS, RDP, SSH', source: ZONES },
  { fromSegment: 'mgmt', toSegment: 'storage', protocol: 'HTTPS (appliance administration)', source: ZONES },
  { fromSegment: 'server', toSegment: 'mgmt', protocol: 'none documented', source: ZONES },
];

export const EVIDENCE_REGISTER: readonly EvidenceItem[] = [
  {
    id: 'E01',
    kind: 'inventory',
    nature: 'supplied-record',
    date: '2025-06-15',
    subjectIds: ['FILE-01', 'HV-02'],
    title: 'Inventory dated 15 June 2025',
    detail: 'Places FILE-01 on HV-02 (U05–U06). The guest is running at capture time.',
    source: REGISTER,
  },
  {
    id: 'E02',
    kind: 'backup-job',
    nature: 'supplied-record',
    date: '2025-06-14',
    subjectIds: ['FILE-01'],
    title: 'Backup job for FILE-01, 14 June 2025',
    detail: 'The backup job completed successfully. A backup job is not a restore test.',
    outcome: 'success',
    source: REGISTER,
  },
  {
    id: 'E03',
    kind: 'snapshot',
    nature: 'supplied-record',
    date: '2025-06-15',
    subjectIds: ['FILE-01'],
    title: 'Snapshot of FILE-01, 15 June 2025',
    detail: 'A VM snapshot exists. A snapshot is neither a backup nor a restore test.',
    source: REGISTER,
  },
  {
    id: 'E04',
    kind: 'restore-report',
    nature: 'supplied-test-result',
    date: '2025-06-10',
    subjectIds: ['WEB-01'],
    title: 'Restore report, 10 June 2025',
    detail: 'Successful restore test. The report refers to WEB-01 only.',
    outcome: 'success',
    source: REGISTER,
  },
  {
    id: 'E05',
    kind: 'register-statement',
    nature: 'register-statement',
    date: '2025-06-15',
    subjectIds: ['SVC-FILES', 'FILE-01'],
    title: 'Evidence register statement',
    detail: 'The register contains no other restore report for the scoped period. It makes no claim that all tests have been recorded.',
    source: REGISTER,
  },
];

const backupReports: readonly BackupJobReport[] = [
  {
    jobId: 'JOB-2025-06-14-FILE-01',
    guestId: 'FILE-01',
    date: '2025-06-14',
    outcome: 'success',
    stated: {
      'Job type': 'Full backup',
      'Started': '2025-06-14 02:00 (lab time)',
      'Finished': '2025-06-14 02:41 (lab time)',
      'Size transferred': '186 GB',
    },
    unknown: [
      'Where the backup data is stored (target device, location, media).',
      'How long the backup is retained.',
      'Whether the backup data was verified after writing.',
      'Whether the backup service is connected to the lab network: no cable or flow is recorded.',
    ],
    source: JOB_REPORT,
  },
];

const sources: readonly SourceRef[] = [
  {
    title: 'Broadcom · vCenter inventory structure',
    url: 'https://knowledge.broadcom.com/external/article/396592',
    claim: 'vCenter organises hosts and virtual machines in an inventory tree.',
    profiles: ['infra-lab'],
  },
  {
    title: 'Microsoft Learn · Active Directory Domain Services',
    url: 'https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/active-directory-domain-services',
    claim: 'AD DS is a Windows Server role installed on a domain controller.',
    profiles: ['infra-lab'],
  },
];

export const LAB_FIXTURE: Fixture = {
  version: 1,
  label: 'Reference scenario',
  domain: 'lab.example',
  defaultDate: SCENARIO_DATE,
  rackUnits: 12,
  devices,
  guests,
  inventories,
  segments,
  ports,
  switchPorts,
  virtualSwitches,
  portGroups,
  guestAdapters,
  segmentMemberships,
  datastores,
  services,
  managementLinks,
  appDependencies,
  permittedFlows,
  evidence: EVIDENCE_REGISTER,
  backupReports,
  upsLoad: { deviceId: 'UPS-01', capacityVa: 3000, loadPercent: 42, runtimeMinutesAtLoad: 18, source: UPS },
  sources,
};

/**
 * Deterministic fixture variants for "Show me where" drills. Seed 0 is the
 * reference scenario; odd seeds swap the two hypervisors' rack positions so
 * positions rotate while every other claim stays coherent across views.
 */
export function fixtureVariant(seed: number): Fixture {
  const s = Math.abs(Math.trunc(seed));
  if (s % 2 === 0) return LAB_FIXTURE;
  const swapped = LAB_FIXTURE.devices.map((d) => {
    if (d.id === 'HV-01') return { ...d, units: [6, 5] as const };
    if (d.id === 'HV-02') return { ...d, units: [8, 7] as const };
    return d;
  });
  // Keep the evidence register coherent with the rotated positions (E01 names HV-02's units).
  const hv02 = swapped.find((d) => d.id === 'HV-02');
  const units = hv02?.units ? `U${String(hv02.units[1]).padStart(2, '0')}–U${String(hv02.units[0]).padStart(2, '0')}` : 'unknown units';
  const evidence = LAB_FIXTURE.evidence.map((e) => (e.id === 'E01' ? { ...e, detail: `Places FILE-01 on HV-02 (${units}). The guest is running at capture time.` } : e));
  return { ...LAB_FIXTURE, label: `Rotated positions (seed ${s})`, devices: swapped, evidence };
}
