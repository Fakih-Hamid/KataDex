/**
 * Read-only practice consoles. Each model is derived from the fixture at a
 * scenario date so every console agrees with the rack, network and evidence
 * views. The UI renders trees and tables; `stepConsole` keeps selection,
 * breadcrumb and Back deterministic.
 *
 * Vendor software was NOT tested while building this lab. Every console is a
 * teaching view: menu labels follow public documentation, artwork is original,
 * and simplified paths carry `verification: 'demonstration'` or 'unverified'.
 */
import type { DateOnly, SourceRef, StepResult, SemanticEvent } from '../shared/types.ts';
import type { Fixture } from './types.ts';
import { objectsAt } from './query.ts';

export type ConsoleId = 'vcenter' | 'esxi-host' | 'server-manager' | 'linux-terminal-summary' | 'name-services';

export type ConsoleVerification = 'demonstration' | 'unverified';

export const TEACHING_VIEW_LABEL = 'Teaching view';

export type NodeType = 'datacenter' | 'host' | 'vm' | 'datastore' | 'folder' | 'server' | 'role' | 'service' | 'event' | 'record';

export interface ConsoleNode {
  id: string;
  label: string;
  type: NodeType;
  /** Fixture object this node represents, when any. */
  objectId?: string;
  children?: readonly ConsoleNode[];
  /** Field → value pairs shown in the inspector when the node is selected. */
  details?: Readonly<Record<string, string>>;
}

export interface ConsoleTable {
  columns: readonly string[];
  rows: readonly { id: string; objectId?: string; cells: readonly string[] }[];
}

export interface ConsoleView {
  id: string;
  /** Learner-facing title. */
  title: string;
  /** Real English menu label as documented, when known. */
  menuLabel: string;
  tree?: readonly ConsoleNode[];
  table?: ConsoleTable;
  /** Free-form pane (summary text blocks). */
  pane?: Readonly<Record<string, string>>;
  note?: string;
  verification: ConsoleVerification;
}

export interface ConsoleModel {
  id: ConsoleId;
  product: string;
  version: string;
  uiLanguage: 'English UI';
  /** Object the console is bound to (host for esxi-host, guest for linux summary). */
  boundTo?: string;
  date: DateOnly;
  verification: ConsoleVerification;
  /** Always present: these are teaching views, not vendor screenshots. */
  label: typeof TEACHING_VIEW_LABEL;
  sources: readonly SourceRef[];
  views: readonly ConsoleView[];
  defaultViewId: string;
  /** Learner-facing scope statement. */
  scope: string;
}

// ---------------------------------------------------------------------------
// Sources

export const CONSOLE_SOURCES: Readonly<Record<ConsoleId, readonly SourceRef[]>> = {
  vcenter: [
    {
      title: 'Broadcom · vCenter inventory structure',
      url: 'https://knowledge.broadcom.com/external/article/396592',
      claim: 'The vCenter inventory offers Hosts and Clusters, VMs and Templates, Storage and Networking views of the same objects.',
      profiles: ['infra-lab'],
    },
    {
      title: 'Broadcom · VM visibility in Hosts and Clusters',
      url: 'https://knowledge.broadcom.com/external/article/400767/unable-to-view-vm-details-when-opening-t.html',
      claim: 'A virtual machine appears under its host in Hosts and Clusters; the same VM is reached from VMs and Templates.',
      profiles: ['infra-lab'],
    },
  ],
  'esxi-host': [
    {
      title: 'Broadcom · vCenter inventory structure',
      url: 'https://knowledge.broadcom.com/external/article/396592',
      claim: 'A single ESXi host lists only the virtual machines it runs; the central inventory spans hosts.',
      profiles: ['infra-lab'],
    },
  ],
  'server-manager': [
    {
      title: 'Microsoft Learn · Server Manager',
      url: 'https://learn.microsoft.com/en-us/windows-server/administration/server-manager/server-manager',
      claim: 'Server Manager lists managed servers, their roles and an events tile.',
      profiles: ['infra-lab'],
    },
    {
      title: 'Microsoft Learn · Active Directory Domain Services',
      url: 'https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/active-directory-domain-services',
      claim: 'AD DS is a server role; a server with the role is a domain controller.',
      profiles: ['infra-lab'],
    },
  ],
  'linux-terminal-summary': [
    {
      title: 'Ubuntu Server documentation',
      url: 'https://ubuntu.com/server/docs/',
      claim: 'Service status, journal entries and disk usage are read with systemctl, journalctl and df.',
      profiles: ['infra-lab'],
    },
  ],
  'name-services': [
    {
      title: 'RFC 1034 · Domain names, concepts and facilities',
      url: 'https://www.rfc-editor.org/rfc/rfc1034',
      claim: 'DNS maps names to resource records such as A (address) and CNAME (alias).',
      profiles: ['infra-lab'],
    },
    {
      title: 'RFC 2131 · Dynamic Host Configuration Protocol',
      url: 'https://www.rfc-editor.org/rfc/rfc2131',
      claim: 'DHCP allocates network addresses to hosts for a lease period.',
      profiles: ['infra-lab'],
    },
    {
      title: 'Microsoft Learn · gpresult',
      url: 'https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/gpresult',
      claim: 'gpresult displays the Resultant Set of Policy information for a remote user and computer.',
      profiles: ['infra-lab'],
    },
  ],
};

// ---------------------------------------------------------------------------
// Supplied records (fixed, synthetic)

export interface ServerEvent {
  id: string;
  serverId: string;
  /** Lab time, ISO-like "YYYY-MM-DD HH:MM". */
  time: string;
  level: 'Information' | 'Warning' | 'Error';
  source: string;
  message: string;
}

export const SERVER_EVENTS: readonly ServerEvent[] = [
  { id: 'EVT-01', serverId: 'FILE-01', time: '2025-06-14 02:41', level: 'Information', source: 'LabBackupAgent', message: 'Job JOB-2025-06-14-FILE-01 completed successfully.' },
  { id: 'EVT-02', serverId: 'DC-01', time: '2025-06-13 09:12', level: 'Warning', source: 'LabDirectoryService', message: 'Replication with DC-02 delayed by 14 minutes; later completed.' },
  { id: 'EVT-03', serverId: 'DC-02', time: '2025-06-15 07:30', level: 'Information', source: 'LabDnsServer', message: 'DNS Server service started.' },
  { id: 'EVT-04', serverId: 'FILE-01', time: '2025-06-15 06:05', level: 'Information', source: 'LabVirtualTools', message: 'Snapshot created by the management appliance.' },
];

export interface LinuxServiceRow {
  unit: string;
  load: 'loaded';
  active: 'active' | 'inactive' | 'failed';
  sub: 'running' | 'exited' | 'dead' | 'failed';
  description: string;
  since: string;
}

export interface JournalEntry {
  time: string;
  unit: string;
  priority: 'info' | 'notice' | 'warning' | 'err';
  message: string;
}

export interface DiskRow {
  filesystem: string;
  sizeGb: number;
  usedGb: number;
  availGb: number;
  usePct: number;
  mountedOn: string;
}

export interface LinuxSummary {
  guestId: string;
  hostname: string;
  os: 'Ubuntu 24.04 LTS';
  bootedAt: string;
  services: readonly LinuxServiceRow[];
  journal: readonly JournalEntry[];
  disks: readonly DiskRow[];
}

export const WEB01_SUMMARY: LinuxSummary = {
  guestId: 'WEB-01',
  hostname: 'web-01',
  os: 'Ubuntu 24.04 LTS',
  bootedAt: '2025-06-12 08:30',
  services: [
    { unit: 'nginx.service', load: 'loaded', active: 'active', sub: 'running', description: 'A high performance web server and a reverse proxy server', since: '2025-06-15 07:42' },
    { unit: 'ssh.service', load: 'loaded', active: 'active', sub: 'running', description: 'OpenBSD Secure Shell server', since: '2025-06-12 08:30' },
    { unit: 'cron.service', load: 'loaded', active: 'active', sub: 'running', description: 'Regular background program processing daemon', since: '2025-06-12 08:30' },
    { unit: 'portal-backup.service', load: 'loaded', active: 'failed', sub: 'failed', description: 'Nightly archive of /srv/portal to /var/backups', since: '2025-06-15 02:00' },
  ],
  journal: [
    { time: '2025-06-10 15:30', unit: 'restore-check.service', priority: 'info', message: 'Restore test: portal files restored from the backup set; integrity check passed.' },
    { time: '2025-06-12 08:30', unit: 'nginx.service', priority: 'info', message: 'Started nginx.service - A high performance web server and a reverse proxy server.' },
    { time: '2025-06-15 02:00', unit: 'portal-backup.service', priority: 'err', message: 'tar: /var/backups/portal-2025-06-15.tar.gz: Cannot write: No space left on device' },
    { time: '2025-06-15 07:31', unit: 'nginx.service', priority: 'err', message: '[emerg] open() "/var/log/nginx/access.log" failed (28: No space left on device)' },
    { time: '2025-06-15 07:36', unit: 'nginx.service', priority: 'err', message: '[emerg] open() "/var/log/nginx/access.log" failed (28: No space left on device)' },
    { time: '2025-06-15 07:42', unit: 'nginx.service', priority: 'info', message: 'Started nginx.service - A high performance web server and a reverse proxy server.' },
  ],
  disks: [
    { filesystem: '/dev/sda2', sizeGb: 20, usedGb: 6, availGb: 14, usePct: 31, mountedOn: '/' },
    { filesystem: '/dev/sdb1', sizeGb: 9.8, usedGb: 9.4, availGb: 0.4, usePct: 96, mountedOn: '/var' },
  ],
};

// ---------------------------------------------------------------------------
// Builders

function fmtDetails(pairs: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(pairs)) if (v !== undefined) out[k] = v;
  return out;
}

export function buildVcenterConsole(fixture: Fixture, date: DateOnly = fixture.defaultDate): ConsoleModel {
  const view = objectsAt(fixture, date);
  const hosts = fixture.devices.filter((d) => d.class === 'server');
  const vmNode = (guestId: string): ConsoleNode => {
    const g = fixture.guests.find((x) => x.id === guestId);
    const pl = view.placementOf(guestId);
    return {
      id: `vm:${guestId}`,
      label: guestId,
      type: 'vm',
      objectId: guestId,
      details: fmtDetails({
        'Guest OS': g?.os,
        Host: pl?.hostId,
        Datastore: pl?.datastoreId,
        State: pl ? (pl.state === 'running' ? 'Powered On' : 'Powered Off') : undefined,
        'Inventory date': view.inventory.at,
        Source: view.inventory.id,
      }),
    };
  };
  const hostNode = (hostId: string): ConsoleNode => {
    const d = fixture.devices.find((x) => x.id === hostId);
    const guests = view.guestsOn(hostId);
    return {
      id: `host:${hostId}`,
      label: `${hostId.toLowerCase()}.${fixture.domain}`,
      type: 'host',
      objectId: hostId,
      details: fmtDetails({ Hypervisor: d?.os, Model: d?.model, 'Rack position': d?.units ? `U${d.units[1]}–U${d.units[0]}` : undefined, 'Virtual machines': String(guests.length), 'Managed by': 'VC-01' }),
      children: guests.map((g) => vmNode(g.id)),
    };
  };
  const hostsAndClusters: ConsoleNode = {
    id: 'dc:LAB-DC',
    label: 'LAB-DC',
    type: 'datacenter',
    details: { Hosts: String(hosts.length), Clusters: '0 (hosts are standalone in this lab)', 'Inventory date': view.inventory.at },
    children: hosts.map((h) => hostNode(h.id)),
  };
  const vmsAndTemplates: ConsoleNode = {
    id: 'dc:LAB-DC:vms',
    label: 'LAB-DC',
    type: 'datacenter',
    children: [
      { id: 'folder:Discovered virtual machine', label: 'Discovered virtual machine', type: 'folder', children: fixture.guests.map((g) => vmNode(g.id)) },
    ],
  };
  const storage: ConsoleNode = {
    id: 'dc:LAB-DC:storage',
    label: 'LAB-DC',
    type: 'datacenter',
    children: fixture.datastores.map((ds) => ({
      id: `ds:${ds.id}`,
      label: ds.name,
      type: 'datastore',
      objectId: ds.id,
      details: { Type: ds.protocol, 'Backed by': ds.backedBy, Capacity: `${ds.capacityGb} GB`, 'Hosts mounting it': hosts.map((h) => h.id).join(', '), 'Virtual machines': view.placements.filter((p) => p.datastoreId === ds.id).map((p) => p.guestId).join(', ') },
    })),
  };
  return {
    id: 'vcenter',
    product: 'vCenter Server (vSphere Client)',
    version: '8.0',
    uiLanguage: 'English UI',
    boundTo: 'VC-01',
    date,
    verification: 'demonstration',
    label: TEACHING_VIEW_LABEL,
    sources: CONSOLE_SOURCES.vcenter,
    scope: 'Inventory navigation only: Hosts and Clusters, VMs and Templates, Storage. No actions, no clusters, no real product tested.',
    defaultViewId: 'hosts-and-clusters',
    views: [
      { id: 'hosts-and-clusters', title: 'Hosts and Clusters', menuLabel: 'Menu > Inventory > Hosts and Clusters', tree: [hostsAndClusters], verification: 'demonstration', note: 'Both hosts appear here because VC-01 manages both. VC-01 itself is listed under HV-02 as a guest: hosting and management are different relationships.' },
      { id: 'vms-and-templates', title: 'VMs and Templates', menuLabel: 'Menu > Inventory > VMs and Templates', tree: [vmsAndTemplates], verification: 'demonstration', note: 'Same guests, grouped by folder instead of host.' },
      { id: 'storage', title: 'Storage', menuLabel: 'Menu > Inventory > Storage', tree: [storage], verification: 'demonstration' },
    ],
  };
}

export function buildEsxiHostConsole(fixture: Fixture, hostId: string, date: DateOnly = fixture.defaultDate): ConsoleModel {
  const view = objectsAt(fixture, date);
  const host = fixture.devices.find((d) => d.id === hostId);
  if (!host || host.class !== 'server') throw new Error(`${hostId} is not a server`);
  const guests = view.guestsOn(hostId);
  const vswitches = fixture.virtualSwitches.filter((v) => v.hostId === hostId);
  const pgs = fixture.portGroups.filter((pg) => vswitches.some((v) => v.id === pg.vswitchId));
  return {
    id: 'esxi-host',
    product: 'ESXi Host Client',
    version: '8.0',
    uiLanguage: 'English UI',
    boundTo: hostId,
    date,
    verification: 'demonstration',
    label: TEACHING_VIEW_LABEL,
    sources: CONSOLE_SOURCES['esxi-host'],
    scope: `Single-host inventory of ${hostId}. Compare with the central vCenter inventory: this view knows only the guests on this host.`,
    defaultViewId: 'virtual-machines',
    views: [
      {
        id: 'virtual-machines',
        title: 'Virtual Machines',
        menuLabel: 'Navigator > Virtual Machines',
        table: {
          columns: ['Virtual machine', 'Status', 'Guest OS', 'Datastore'],
          rows: guests.map((g) => {
            const pl = view.placementOf(g.id);
            return { id: `vm:${g.id}`, objectId: g.id, cells: [g.id, pl?.state === 'running' ? 'Powered On' : 'Powered Off', g.os, pl?.datastoreId ?? '—'] };
          }),
        },
        note: `${guests.length} of ${fixture.guests.length} guests in the lab run on this host at ${view.inventory.at}. The others are not missing: they are on another host.`,
        verification: 'demonstration',
      },
      {
        id: 'networking',
        title: 'Networking',
        menuLabel: 'Navigator > Networking',
        table: {
          columns: ['Port group', 'Virtual switch', 'VLAN ID', 'Uplinks', 'Usage'],
          rows: pgs.map((pg) => {
            const vs = vswitches.find((v) => v.id === pg.vswitchId);
            return { id: `pg:${pg.id}`, objectId: pg.id, cells: [pg.name, vs?.name ?? '—', String(pg.vlan), vs?.uplinks.join(', ') ?? '—', pg.usage === 'guest' ? 'Virtual machines' : 'VMkernel'] };
          }),
        },
        note: 'A VLAN ID on a port group is a membership claim. Whether traffic may cross to another segment is decided at the gateway.',
        verification: 'demonstration',
      },
      {
        id: 'storage',
        title: 'Storage',
        menuLabel: 'Navigator > Storage',
        table: {
          columns: ['Datastore', 'Type', 'Backed by', 'Capacity'],
          rows: fixture.datastores.map((ds) => ({ id: `ds:${ds.id}`, objectId: ds.id, cells: [ds.name, ds.protocol, ds.backedBy, `${ds.capacityGb} GB`] })),
        },
        verification: 'demonstration',
      },
    ],
  };
}

export function buildServerManagerConsole(fixture: Fixture, date: DateOnly = fixture.defaultDate, events: readonly ServerEvent[] = SERVER_EVENTS): ConsoleModel {
  const windows = fixture.guests.filter((g) => g.os.startsWith('Windows Server'));
  const view = objectsAt(fixture, date);
  const inScope = events.filter((e) => windows.some((w) => w.id === e.serverId) && e.time.slice(0, 10) <= date);
  return {
    id: 'server-manager',
    product: 'Server Manager (Windows Server)',
    version: 'Windows Server 2022',
    uiLanguage: 'English UI',
    date,
    verification: 'demonstration',
    label: TEACHING_VIEW_LABEL,
    sources: CONSOLE_SOURCES['server-manager'],
    scope: 'All Servers list with roles, and an Events pane bound to a machine and a time. Supplied events are synthetic.',
    defaultViewId: 'all-servers',
    views: [
      {
        id: 'all-servers',
        title: 'All Servers',
        menuLabel: 'Server Manager > All Servers',
        table: {
          columns: ['Server Name', 'Roles', 'Manageability', 'Host (from inventory)'],
          rows: windows.map((g) => ({ id: `srv:${g.id}`, objectId: g.id, cells: [g.id, g.roles.join(', '), 'Online', view.placementOf(g.id)?.hostId ?? '—'] })),
        },
        note: 'AD DS is a role on DC-01 and DC-02. The role, not a rack device, makes a server a domain controller.',
        verification: 'demonstration',
      },
      {
        id: 'events',
        title: 'Events',
        menuLabel: 'Server Manager > All Servers > Events',
        table: {
          columns: ['Server Name', 'ID', 'Severity', 'Source', 'Date and Time', 'Message'],
          rows: inScope.map((e) => ({ id: `evt:${e.id}`, objectId: e.serverId, cells: [e.serverId, e.id, e.level, e.source, e.time, e.message] })),
        },
        note: 'Each event is bound to one server and one time. An event about a backup job is not a restore test.',
        verification: 'demonstration',
      },
    ],
  };
}

export function buildLinuxSummaryConsole(fixture: Fixture, guestId = 'WEB-01', date: DateOnly = fixture.defaultDate, summary: LinuxSummary = WEB01_SUMMARY): ConsoleModel {
  if (summary.guestId !== guestId) throw new Error(`Summary is for ${summary.guestId}, not ${guestId}`);
  if (!fixture.guests.some((g) => g.id === guestId)) throw new Error(`Unknown guest ${guestId}`);
  const journal = summary.journal.filter((j) => j.time.slice(0, 10) <= date);
  return {
    id: 'linux-terminal-summary',
    product: 'Ubuntu Server (terminal summary)',
    version: '24.04 LTS',
    uiLanguage: 'English UI',
    boundTo: guestId,
    date,
    verification: 'unverified',
    label: TEACHING_VIEW_LABEL,
    sources: CONSOLE_SOURCES['linux-terminal-summary'],
    scope: 'Fixed records a terminal would print (systemctl, journalctl, df). The terminal engine renders them; nothing is executed.',
    defaultViewId: 'services',
    views: [
      {
        id: 'services',
        title: 'Service summary',
        menuLabel: 'systemctl list-units --type=service',
        table: { columns: ['UNIT', 'LOAD', 'ACTIVE', 'SUB', 'DESCRIPTION', 'Since'], rows: summary.services.map((s) => ({ id: `unit:${s.unit}`, cells: [s.unit, s.load, s.active, s.sub, s.description, s.since] })) },
        note: 'Current status only: "active (running)" says nothing about what happened last week.',
        verification: 'unverified',
      },
      {
        id: 'journal',
        title: 'Journal entries',
        menuLabel: 'journalctl --since',
        table: { columns: ['Time', 'Unit', 'Priority', 'Message'], rows: journal.map((j, i) => ({ id: `journal:${i}`, cells: [j.time, j.unit, j.priority, j.message] })) },
        note: 'Service history. nginx failed twice on 15 June before it started again; the 10 June restore test concerns WEB-01 only, not FILE-01.',
        verification: 'unverified',
      },
      {
        id: 'disks',
        title: 'Disk information',
        menuLabel: 'df -h',
        table: { columns: ['Filesystem', 'Size', 'Used', 'Avail', 'Use%', 'Mounted on'], rows: summary.disks.map((d) => ({ id: `disk:${d.mountedOn}`, cells: [d.filesystem, `${d.sizeGb}G`, `${d.usedGb}G`, `${d.availGb}G`, `${d.usePct}%`, d.mountedOn] })) },
        verification: 'unverified',
      },
    ],
  };
}

export interface DnsRecord {
  name: string;
  type: 'A' | 'CNAME';
  data: string;
}

export interface DhcpLease {
  address: string;
  client: string;
  expires: string;
}

export interface GpoLink {
  gpo: string;
  linkedTo: string;
  settings: 'Computer' | 'User';
  status: 'Enabled';
}

/** Supplied read-only records of module I07. Addresses are documentation ranges (RFC 5737). */
export const NAME_SERVICES = {
  dnsServer: 'DC-01',
  zone: 'lab.example',
  records: [
    { name: 'dc-01', type: 'A', data: '198.51.100.11' },
    { name: 'dc-02', type: 'A', data: '198.51.100.12' },
    { name: 'file-01', type: 'A', data: '198.51.100.21' },
    { name: 'web-01', type: 'A', data: '198.51.100.31' },
    { name: 'portal', type: 'CNAME', data: 'web-01.lab.example' },
    { name: 'ws-01', type: 'A', data: '192.0.2.120' },
  ] as readonly DnsRecord[],
  dhcpServer: 'DC-02',
  scope: { name: 'Management', range: '192.0.2.100 - 192.0.2.199', mask: '255.255.255.0' },
  leases: [{ address: '192.0.2.120', client: 'ws-01.lab.example', expires: '2025-06-16 08:12' }] as readonly DhcpLease[],
  gpoLinks: [
    { gpo: 'Default Domain Policy', linkedTo: 'lab.example', settings: 'Computer', status: 'Enabled' },
    { gpo: 'Server baseline', linkedTo: 'lab.example/Servers', settings: 'Computer', status: 'Enabled' },
    { gpo: 'Workstation lock screen', linkedTo: 'lab.example/Workstations', settings: 'Computer', status: 'Enabled' },
    { gpo: 'Staff drive map', linkedTo: 'lab.example/Staff', settings: 'User', status: 'Enabled' },
  ] as readonly GpoLink[],
} as const;

/** DNS Manager, DHCP and Group Policy Management as read-only tables (module I07). No result report is supplied. */
export function buildNameServicesConsole(date: DateOnly = '2025-06-15'): ConsoleModel {
  const ns = NAME_SERVICES;
  return {
    id: 'name-services',
    product: 'DNS, DHCP and Group Policy (Windows Server tools)',
    version: 'Windows Server 2022',
    uiLanguage: 'English UI',
    date,
    verification: 'demonstration',
    label: TEACHING_VIEW_LABEL,
    sources: CONSOLE_SOURCES['name-services'],
    scope: 'Supplied read-only records: one DNS zone, one DHCP scope, the GPO links. No policy result from any machine is supplied.',
    defaultViewId: 'dns',
    views: [
      {
        id: 'dns',
        title: 'DNS Manager',
        menuLabel: `DNS > ${ns.dnsServer} > Forward Lookup Zones > ${ns.zone}`,
        table: { columns: ['Name', 'Type', 'Data'], rows: ns.records.map((r) => ({ id: `dns:${r.name}`, cells: [r.name, r.type === 'A' ? 'Host (A)' : 'Alias (CNAME)', r.data] })) },
        note: 'Name resolution: a name gives an address (A) or another name (CNAME). DNS does not hand out addresses.',
        verification: 'demonstration',
      },
      {
        id: 'dhcp',
        title: 'DHCP',
        menuLabel: `DHCP > ${ns.dhcpServer} > IPv4 > Scope [192.0.2.0] ${ns.scope.name} > Address Leases`,
        table: { columns: ['Client IP Address', 'Name', 'Lease Expiration'], rows: ns.leases.map((l) => ({ id: `lease:${l.address}`, cells: [l.address, l.client, l.expires] })) },
        note: `Address assignment: scope ${ns.scope.range}. Servers use fixed addresses and have no lease.`,
        verification: 'demonstration',
      },
      {
        id: 'gpo',
        title: 'Group Policy Management',
        menuLabel: 'Group Policy Management > Forest: lab.example > Domains > lab.example',
        table: { columns: ['GPO', 'Linked to', 'Settings', 'GPO Status'], rows: ns.gpoLinks.map((g) => ({ id: `gpo:${g.gpo}`, cells: [g.gpo, g.linkedTo, g.settings, g.status] })) },
        note: 'A link sets the scope: which OU the policy targets. It is not proof that a machine applied it. Computers sit in OUs: DC-01 and DC-02 in Domain Controllers, FILE-01 in Servers, WS-01 in Workstations.',
        verification: 'demonstration',
      },
    ],
  };
}

export function buildAllConsoles(fixture: Fixture, date: DateOnly = fixture.defaultDate): readonly ConsoleModel[] {
  return [
    buildVcenterConsole(fixture, date),
    ...fixture.devices.filter((d) => d.class === 'server').map((d) => buildEsxiHostConsole(fixture, d.id, date)),
    buildServerManagerConsole(fixture, date),
    buildLinuxSummaryConsole(fixture, 'WEB-01', date),
  ];
}

// ---------------------------------------------------------------------------
// Stateful navigation (read-only)

export interface ConsoleFrame {
  viewId: string;
  selectedNodeId?: string;
}

export interface ConsoleState {
  consoleId: ConsoleId;
  viewId: string;
  selectedNodeId?: string;
  expanded: readonly string[];
  /** Previous frames for Back. */
  history: readonly ConsoleFrame[];
  /** Session-only filter text; never persisted and never emitted in events. */
  filter: string;
}

export type ConsoleAction =
  | { type: 'open-view'; viewId: string }
  | { type: 'select'; nodeId: string }
  | { type: 'toggle'; nodeId: string }
  | { type: 'filter'; text: string }
  | { type: 'back' };

export interface ConsoleEvent extends SemanticEvent {
  type: 'console.view-opened' | 'console.selected' | 'console.toggled' | 'console.filtered' | 'console.back' | 'console.noop';
  consoleId: ConsoleId;
  viewId: string;
  nodeId?: string;
  objectId?: string;
  matchCount?: number;
}

export function createConsole(model: ConsoleModel): ConsoleState {
  return { consoleId: model.id, viewId: model.defaultViewId, expanded: [], history: [], filter: '' };
}

function allNodes(view: ConsoleView): readonly ConsoleNode[] {
  const out: ConsoleNode[] = [];
  const walk = (nodes: readonly ConsoleNode[] | undefined): void => {
    for (const n of nodes ?? []) {
      out.push(n);
      walk(n.children);
    }
  };
  walk(view.tree);
  return out;
}

export function findNode(model: ConsoleModel, viewId: string, nodeId: string): ConsoleNode | undefined {
  const view = model.views.find((v) => v.id === viewId);
  if (!view) return undefined;
  const node = allNodes(view).find((n) => n.id === nodeId);
  if (node) return node;
  const row = view.table?.rows.find((r) => r.id === nodeId);
  if (!row) return undefined;
  const rowNode: ConsoleNode = { id: row.id, label: row.cells[0] ?? row.id, type: 'record' };
  if (row.objectId !== undefined) rowNode.objectId = row.objectId;
  return rowNode;
}

/** Path of labels from the console to the selected node, for the breadcrumb. */
export function breadcrumb(model: ConsoleModel, state: ConsoleState): readonly string[] {
  const view = model.views.find((v) => v.id === state.viewId);
  const crumbs = [model.product, view?.title ?? state.viewId];
  if (!view || !state.selectedNodeId) return crumbs;
  const path: string[] = [];
  const walk = (nodes: readonly ConsoleNode[] | undefined, trail: readonly string[]): boolean => {
    for (const n of nodes ?? []) {
      const next = [...trail, n.label];
      if (n.id === state.selectedNodeId) {
        path.push(...next);
        return true;
      }
      if (walk(n.children, next)) return true;
    }
    return false;
  };
  if (!walk(view.tree, [])) {
    const row = view.table?.rows.find((r) => r.id === state.selectedNodeId);
    if (row) path.push(row.cells[0] ?? row.id);
  }
  return [...crumbs, ...path];
}

/** Rows of the current table view that match the session filter (case- and accent-insensitive). */
export function visibleRows(model: ConsoleModel, state: ConsoleState): ConsoleTable['rows'] {
  const view = model.views.find((v) => v.id === state.viewId);
  const rows = view?.table?.rows ?? [];
  const f = state.filter.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  if (f.length === 0) return rows;
  return rows.filter((r) => r.cells.some((c) => c.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(f)));
}

export function stepConsole(model: ConsoleModel, state: ConsoleState, action: ConsoleAction): StepResult<ConsoleState, ConsoleEvent> {
  const noop = (): StepResult<ConsoleState, ConsoleEvent> => ({ state, events: [{ type: 'console.noop', consoleId: model.id, viewId: state.viewId }] });
  const frame = (): ConsoleFrame => (state.selectedNodeId !== undefined ? { viewId: state.viewId, selectedNodeId: state.selectedNodeId } : { viewId: state.viewId });

  switch (action.type) {
    case 'open-view': {
      if (!model.views.some((v) => v.id === action.viewId)) return noop();
      if (action.viewId === state.viewId && state.selectedNodeId === undefined) return noop();
      const next: ConsoleState = { consoleId: state.consoleId, viewId: action.viewId, expanded: state.expanded, history: [...state.history, frame()], filter: '' };
      return { state: next, events: [{ type: 'console.view-opened', consoleId: model.id, viewId: action.viewId }] };
    }
    case 'select': {
      const node = findNode(model, state.viewId, action.nodeId);
      if (!node) return noop();
      if (state.selectedNodeId === action.nodeId) return noop();
      const next: ConsoleState = { ...state, selectedNodeId: action.nodeId, history: [...state.history, frame()] };
      const ev: ConsoleEvent = { type: 'console.selected', consoleId: model.id, viewId: state.viewId, nodeId: action.nodeId };
      if (node.objectId !== undefined) ev.objectId = node.objectId;
      return { state: next, events: [ev] };
    }
    case 'toggle': {
      const node = findNode(model, state.viewId, action.nodeId);
      if (!node || !node.children) return noop();
      const expanded = state.expanded.includes(action.nodeId) ? state.expanded.filter((id) => id !== action.nodeId) : [...state.expanded, action.nodeId];
      return { state: { ...state, expanded }, events: [{ type: 'console.toggled', consoleId: model.id, viewId: state.viewId, nodeId: action.nodeId }] };
    }
    case 'filter': {
      const next: ConsoleState = { ...state, filter: action.text };
      return { state: next, events: [{ type: 'console.filtered', consoleId: model.id, viewId: state.viewId, matchCount: visibleRows(model, next).length }] };
    }
    case 'back': {
      const prev = state.history[state.history.length - 1];
      if (!prev) return noop();
      const next: ConsoleState = { consoleId: state.consoleId, viewId: prev.viewId, expanded: state.expanded, history: state.history.slice(0, -1), filter: '' };
      if (prev.selectedNodeId !== undefined) next.selectedNodeId = prev.selectedNodeId;
      return { state: next, events: [{ type: 'console.back', consoleId: model.id, viewId: prev.viewId }] };
    }
    default:
      return noop();
  }
}
