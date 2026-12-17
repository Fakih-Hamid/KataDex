/**
 * Short English glossary. Learner vocabulary first, formal term after.
 * Each entry says why the thing exists, which problem it addresses and which
 * fixture objects it manages or describes.
 */
export interface GlossaryEntry {
  id: string;
  /** Formal term. */
  term: string;
  /** How a learner might ask for it. */
  learnerQuestion: string;
  /** Acronym expansion where there is one. */
  expansion?: string;
  definition: string;
  why: string;
  problem: string;
  /** Fixture object IDs this concept applies to. */
  objects: readonly string[];
  related: readonly string[];
}

export const GLOSSARY: readonly GlossaryEntry[] = [
  {
    id: 'rack-unit',
    term: 'Rack unit (U)',
    learnerQuestion: 'How do I read the numbers on the side of the rack?',
    definition: 'A rack unit is the standard height step of a rack: equipment is 1U, 2U and so on. Units are numbered from the bottom (U1) to the top (U12 here).',
    why: 'A shared height unit lets any vendor\'s equipment fit the same rails and lets a position be named precisely ("U07").',
    problem: 'Finding and naming physical equipment without ambiguity.',
    objects: ['PP-01', 'SW-01', 'GW-01', 'HV-01', 'HV-02', 'NAS-01', 'UPS-01'],
    related: ['patch-panel', 'hypervisor'],
  },
  {
    id: 'patch-panel',
    term: 'Patch panel',
    learnerQuestion: 'What is the row of sockets at the top with no lights?',
    definition: 'A passive panel that terminates cables coming from the room so they can be patched to the switch with short cords. It has no software and no console.',
    why: 'Fixed cabling from rooms ends in one tidy place; changes happen with short patch cords instead of re-pulling cables.',
    problem: 'Organising permanent cabling and keeping the switch ports reachable.',
    objects: ['PP-01'],
    related: ['switch'],
  },
  {
    id: 'switch',
    term: 'Managed switch',
    learnerQuestion: 'Which box connects everything together?',
    definition: 'A network device that forwards frames between its ports. A managed switch also lets an administrator assign ports to VLANs and read port status.',
    why: 'Many devices need to talk on the same network; a switch connects them and can keep segments separate with VLANs.',
    problem: 'Connecting devices while separating management, server and storage traffic.',
    objects: ['SW-01'],
    related: ['vlan', 'patch-panel', 'gateway'],
  },
  {
    id: 'vlan',
    term: 'VLAN / network segment',
    learnerQuestion: 'Why are there three networks on one switch?',
    expansion: 'Virtual Local Area Network',
    definition: 'A logical segment carried on a shared switch. Membership of a VLAN is a configuration claim, separate from the cable and separate from any permitted flow through the gateway.',
    why: 'One switch can serve several isolated networks without extra hardware.',
    problem: 'Separating traffic types (management, servers, storage) at low cost.',
    objects: ['mgmt', 'server', 'storage'],
    related: ['switch', 'gateway', 'port-group'],
  },
  {
    id: 'gateway',
    term: 'Network gateway',
    learnerQuestion: 'What decides whether the server network can reach the management network?',
    definition: 'A device that routes between segments and applies the permitted flows documented in the zone diagram. Being on a VLAN does not by itself mean a flow is allowed.',
    why: 'Segments are only useful if something controls what crosses between them.',
    problem: 'Controlling which traffic may cross between segments.',
    objects: ['GW-01'],
    related: ['vlan', 'switch'],
  },
  {
    id: 'hypervisor',
    term: 'Virtualisation host (hypervisor)',
    learnerQuestion: 'Which machine runs this server?',
    definition: 'Software that runs several guest machines on one physical server. The physical server is the host; the machines it runs are guests (VMs).',
    why: 'One physical server can run several isolated operating systems, which saves hardware and simplifies moves.',
    problem: 'Running many servers on few physical machines.',
    objects: ['HV-01', 'HV-02'],
    related: ['esxi', 'guest', 'vcenter'],
  },
  {
    id: 'esxi',
    term: 'ESXi',
    learnerQuestion: 'What is installed on the physical servers?',
    definition: 'The hypervisor product installed directly on HV-01 and HV-02 (version 8.0 in this lab). Each ESXi host has its own inventory of the guests it runs. ESXi is not vCenter.',
    why: 'A thin operating system dedicated to running guests on one physical server.',
    problem: 'Turning a physical server into a virtualisation host.',
    objects: ['HV-01', 'HV-02'],
    related: ['hypervisor', 'vcenter'],
  },
  {
    id: 'vcenter',
    term: 'vCenter Server',
    learnerQuestion: 'Where do I see all hosts and all VMs together?',
    definition: 'The central management appliance (VC-01). It shows one inventory across both ESXi hosts. It is itself a guest running on HV-02, and it manages HV-01 and HV-02: two different relationships. vCenter is not the hypervisor.',
    why: 'Administrators need one view and one place to act across many hosts.',
    problem: 'Managing several hosts centrally.',
    objects: ['VC-01', 'HV-01', 'HV-02'],
    related: ['esxi', 'hypervisor'],
  },
  {
    id: 'guest',
    term: 'Virtual machine (guest)',
    learnerQuestion: 'Is DC-01 a box in the rack?',
    expansion: 'VM: virtual machine',
    definition: 'A machine that exists only as software on a host. It has its own operating system and roles but no rack position of its own: its position is its host\'s position at a given date.',
    why: 'Services need their own machines; guests provide that without a physical box each.',
    problem: 'Providing many isolated servers cheaply and movably.',
    objects: ['DC-01', 'DC-02', 'WEB-01', 'FILE-01', 'VC-01'],
    related: ['hypervisor', 'datastore'],
  },
  {
    id: 'datastore',
    term: 'Datastore',
    learnerQuestion: 'Where are the virtual disks actually kept?',
    definition: 'The storage container where guest disks live. DS-01 is served by NAS-01 over NFS and used by both hosts. Hosting (which host runs a guest) and storage (where its disks are) are separate facts.',
    why: 'Shared storage lets a guest move between hosts without copying its disks.',
    problem: 'Keeping guest disks in one place both hosts can reach.',
    objects: ['DS-01', 'NAS-01'],
    related: ['nas', 'guest'],
  },
  {
    id: 'nas',
    term: 'Storage appliance (NAS)',
    learnerQuestion: 'What is the box with twelve drive bays?',
    expansion: 'Network-Attached Storage',
    definition: 'A dedicated storage device that exports file systems over the network. NAS-01 backs the datastore DS-01. One appliance: no redundancy is implied.',
    why: 'Centralising disks in one appliance that several hosts share.',
    problem: 'Shared, managed storage capacity.',
    objects: ['NAS-01', 'DS-01'],
    related: ['datastore'],
  },
  {
    id: 'ups',
    term: 'Uninterruptible power supply (UPS)',
    learnerQuestion: 'What is the heavy unit at the bottom?',
    expansion: 'Uninterruptible Power Supply',
    definition: 'A battery unit between the mains and the equipment. UPS-01 feeds every powered device over one path; its load summary states capacity and runtime at the measured load.',
    why: 'Short outages should not crash servers or corrupt storage.',
    problem: 'Bridging power interruptions long enough to shut down cleanly.',
    objects: ['UPS-01'],
    related: ['rack-unit'],
  },
  {
    id: 'ad-ds',
    term: 'Active Directory Domain Services (AD DS)',
    learnerQuestion: 'Where is the directory? Is there an AD box?',
    expansion: 'Active Directory Domain Services',
    definition: 'A Windows Server role that provides the directory (users, groups, computers, organisational units) for the domain lab.example. It is a role on DC-01 and DC-02, not a separate rack device.',
    why: 'Accounts and policies need one authoritative directory shared by all machines.',
    problem: 'Central identity and policy for a Windows domain.',
    objects: ['DC-01', 'DC-02', 'SVC-DIR'],
    related: ['domain-controller', 'dns'],
  },
  {
    id: 'domain-controller',
    term: 'Domain controller',
    learnerQuestion: 'Which servers hold the directory?',
    definition: 'A server running the AD DS role. DC-01 and DC-02 are two domain controllers of lab.example, hosted on different hosts in the June inventory. Two controllers do not by themselves prove continuity.',
    why: 'The directory must be available and replicated.',
    problem: 'Serving and replicating the directory.',
    objects: ['DC-01', 'DC-02'],
    related: ['ad-ds', 'dns'],
  },
  {
    id: 'dns',
    term: 'DNS',
    learnerQuestion: 'How do machines find each other by name?',
    expansion: 'Domain Name System',
    definition: 'Name resolution: translating names such as file-01.lab.example into addresses. Here it is a role on DC-01 and DC-02. Resolution is distinct from address assignment (DHCP) and from policy.',
    why: 'Names are stable and readable; addresses change.',
    problem: 'Resolving names to addresses.',
    objects: ['DC-01', 'DC-02', 'SVC-DIR'],
    related: ['dhcp', 'ad-ds'],
  },
  {
    id: 'dhcp',
    term: 'DHCP',
    learnerQuestion: 'Who gives a workstation its address?',
    expansion: 'Dynamic Host Configuration Protocol',
    definition: 'Address assignment: a service that leases addresses and options to clients. Not present as a role in this fixture; mentioned to distinguish it from DNS (name resolution) and from policy scope.',
    why: 'Manual addressing does not scale to many clients.',
    problem: 'Assigning addresses automatically.',
    objects: [],
    related: ['dns'],
  },
  {
    id: 'port-group',
    term: 'Virtual switch and port group',
    learnerQuestion: 'How does a VM reach the physical network?',
    definition: 'Inside a host, a virtual switch connects guest adapters to physical uplinks. A port group is a labelled set of virtual ports with a VLAN tag. Guest adapter → port group → virtual switch → uplink → switch port: each hop is a separate record.',
    why: 'Guests have no physical port; the host must bridge them to one.',
    problem: 'Connecting guests to the right segment.',
    objects: ['hv01-vswitch0', 'hv01-pg-server', 'hv02-vswitch0', 'hv02-pg-server', 'hv02-pg-mgmt-guest'],
    related: ['vlan', 'hypervisor'],
  },
  {
    id: 'snapshot-backup-restore',
    term: 'Snapshot, backup and restore test',
    learnerQuestion: 'Is a backup the same thing as a snapshot? Does a backup prove I can recover?',
    definition:
      'A snapshot freezes a guest\'s disk state on the same datastore: it is not a copy elsewhere. A backup job copies data to another place: its success says the copy was made, not that it can be restored. A restore test actually brings data back and documents the service, date, scope and outcome. Only the third is evidence of recoverability.',
    why: 'Three different operations are often confused; an audit question about recovery is answered only by a documented restore test.',
    problem: 'Knowing whether a service can actually be recovered.',
    objects: ['E02', 'E03', 'E04', 'FILE-01', 'WEB-01'],
    related: ['guest', 'datastore'],
  },
];

export function glossaryEntry(id: string): GlossaryEntry | undefined {
  return GLOSSARY.find((e) => e.id === id);
}
