/**
 * Entity types for the fictional infrastructure lab.
 *
 * Every record is a *claim* backed by a named document and a scenario time.
 * Relationship kinds are kept separate: a physical cable, a shared VLAN,
 * a hosting relationship, a management relationship, a permitted flow and an
 * application dependency are different claims. Nothing here is inferred.
 */
import type { DateOnly, SourceRef } from '../shared/types.ts';

export type DeviceClass = 'patch-panel' | 'switch' | 'gateway' | 'server' | 'storage' | 'ups' | 'workstation';

export type HostOs = 'ESXi 8.0';

export type GuestOs = 'Windows Server 2022' | 'Ubuntu Server 24.04' | 'vCenter Server Appliance 8';

export type ServiceRole = 'AD DS' | 'DNS' | 'File Services' | 'Web portal' | 'Management';

export type SegmentId = 'mgmt' | 'server' | 'storage';

/** Documents that back the claims. Every record names one. */
export type DocId =
  | 'inventory-2025-06-15'
  | 'inventory-2025-03-01'
  | 'cabling-sheet'
  | 'network-design'
  | 'gateway-zone-diagram'
  | 'vcenter-export'
  | 'service-catalogue'
  | 'ups-load-summary'
  | 'backup-register'
  | 'backup-job-report'
  | 'exercise-variant';

export interface SourceTag {
  doc: DocId;
  /** Scenario time of the document (date-only). */
  at: DateOnly;
}

/** Hints for the SVG faceplate. Purely visual; no claim is derived from them. */
export interface FaceplateHints {
  /** Drive bays visible on the front (0 for none). */
  bays: number;
  /** Ventilation pattern on the front. */
  vents: 'none' | 'slots' | 'mesh' | 'grille';
  /** RJ45 ports visible on the front (patch panel, switch). */
  frontPorts: number;
  /** Status LEDs to draw. */
  leds: number;
  /** Faceplate text (model), fictional. */
  legend: string;
  /** Power supplies at the rear. Single by default: no redundancy is implied. */
  psuCount: number;
}

export interface Device {
  id: string;
  class: DeviceClass;
  /** Rack units [top, bottom], inclusive, 1-based; null when outside the rack. */
  units: readonly [number, number] | null;
  /** Fictional model name. */
  model: string;
  os?: HostOs;
  faceplate: FaceplateHints;
  /** Whether the lab offers a read-only console for this device. */
  hasConsole: boolean;
  /** One-line purpose shown in the inspector. */
  purpose: string;
  source: SourceTag;
}

export interface Guest {
  id: string;
  os: GuestOs;
  roles: readonly ServiceRole[];
  /** Service IDs this guest provides. */
  services: readonly string[];
  /** One-line purpose shown in the inspector. */
  purpose: string;
  source: SourceTag;
}

export type GuestState = 'running' | 'stopped';

export interface Placement {
  guestId: string;
  hostId: string;
  datastoreId: string;
  at: DateOnly;
  state: GuestState;
  source: SourceTag;
}

/** One dated inventory capture. Placement can differ between inventories (module I11). */
export interface Inventory {
  id: DocId;
  at: DateOnly;
  placements: readonly Placement[];
}

export interface Segment {
  id: SegmentId;
  name: string;
  vlan: number;
  /** Documentation range only (RFC 5737). */
  cidr: string;
  purpose: string;
  source: SourceTag;
}

export type PortKind = 'network' | 'power';

export interface PortEnd {
  deviceId: string;
  port: string;
}

/** One physical port and, when documented, the cable to another port. Physical-link claims only. */
export interface Port {
  deviceId: string;
  port: string;
  kind: PortKind;
  side: 'front' | 'rear';
  /** Cabling-sheet label. Deliberately absent on one record (module I02: flag, do not guess). */
  label?: string;
  linkTo?: PortEnd;
  /** Set when the sheet states the far end is not documented. */
  note?: string;
  source: SourceTag;
}

/** Logical VLAN configuration of a switch port (network-design claim, separate from the cable). */
export interface SwitchPortConfig {
  deviceId: string;
  port: string;
  mode: 'access' | 'trunk';
  vlans: readonly number[];
  source: SourceTag;
}

export interface VirtualSwitch {
  id: string;
  hostId: string;
  name: string;
  /** Host physical adapters used as uplinks. */
  uplinks: readonly string[];
  source: SourceTag;
}

export interface PortGroup {
  id: string;
  vswitchId: string;
  name: string;
  vlan: number;
  segmentId: SegmentId;
  /** VMkernel port groups carry host traffic, not guest traffic. */
  usage: 'guest' | 'vmkernel';
  source: SourceTag;
}

export interface GuestAdapter {
  guestId: string;
  adapter: string;
  portGroupId: string;
  source: SourceTag;
}

/** A device's documented membership of a segment (not derived from cabling). */
export interface SegmentMembership {
  memberId: string;
  segmentId: SegmentId;
  via: string;
  source: SourceTag;
}

export interface Datastore {
  id: string;
  name: string;
  backedBy: string;
  protocol: 'NFS';
  capacityGb: number;
  source: SourceTag;
}

export interface Service {
  id: string;
  name: string;
  guestIds: readonly string[];
  owner: string;
  source: SourceTag;
}

/** VC-01 manages the hosts. Distinct from the hosting edge (VC-01 runs on HV-02). */
export interface ManagementLink {
  managerId: string;
  managedId: string;
  source: SourceTag;
}

export interface AppDependency {
  fromId: string;
  toId: string;
  description: string;
  source: SourceTag;
}

/** A flow the gateway zone diagram permits. Says nothing about cabling or VLAN membership. */
export interface PermittedFlow {
  fromSegment: SegmentId;
  toSegment: SegmentId;
  protocol: string;
  source: SourceTag;
}

export type EvidenceKind = 'inventory' | 'backup-job' | 'snapshot' | 'restore-report' | 'register-statement' | 'scope-statement';

export type EvidenceNature = 'supplied-record' | 'supplied-test-result' | 'interview-statement' | 'register-statement';

export interface EvidenceItem {
  id: string;
  kind: EvidenceKind;
  nature: EvidenceNature;
  date: DateOnly;
  /** Objects the record is about (guest, service, device IDs). */
  subjectIds: readonly string[];
  title: string;
  detail: string;
  outcome?: 'success' | 'failed';
  source: SourceTag;
}

/** The fictional backup service's job report, kept outside the rack. */
export interface BackupJobReport {
  jobId: string;
  guestId: string;
  date: DateOnly;
  outcome: 'success' | 'failed';
  /** Facts the report states. */
  stated: Readonly<Record<string, string>>;
  /** Facts the report does not state. Listed explicitly, never drawn in a diagram. */
  unknown: readonly string[];
  source: SourceTag;
}

export interface UpsLoadSummary {
  deviceId: string;
  capacityVa: number;
  loadPercent: number;
  runtimeMinutesAtLoad: number;
  source: SourceTag;
}

export interface Fixture {
  version: number;
  /** Human label for the variant, e.g. "reference scenario". */
  label: string;
  domain: string;
  /** Default scenario time when the caller gives none. */
  defaultDate: DateOnly;
  rackUnits: number;
  devices: readonly Device[];
  guests: readonly Guest[];
  inventories: readonly Inventory[];
  segments: readonly Segment[];
  ports: readonly Port[];
  switchPorts: readonly SwitchPortConfig[];
  virtualSwitches: readonly VirtualSwitch[];
  portGroups: readonly PortGroup[];
  guestAdapters: readonly GuestAdapter[];
  segmentMemberships: readonly SegmentMembership[];
  datastores: readonly Datastore[];
  services: readonly Service[];
  managementLinks: readonly ManagementLink[];
  appDependencies: readonly AppDependency[];
  permittedFlows: readonly PermittedFlow[];
  evidence: readonly EvidenceItem[];
  backupReports: readonly BackupJobReport[];
  upsLoad: UpsLoadSummary;
  sources: readonly SourceRef[];
}

/** Relationship kinds. Each is a separate claim; none is inferred from another. */
export type RelationKind = 'physical-link' | 'network-membership' | 'hosting' | 'management' | 'app-dependency' | 'permitted-flow';

export const RELATION_KINDS: readonly RelationKind[] = [
  'physical-link',
  'network-membership',
  'hosting',
  'management',
  'app-dependency',
  'permitted-flow',
];
