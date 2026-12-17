/**
 * App-level helpers for the infrastructure destination: view ids, emphasis of an
 * object in the current view, console lookup, labels. No engine logic lives here;
 * everything is derived from the engine's public API.
 */
import type { DateOnly } from '@/engine/shared/types';
import {
  buildEsxiHostConsole,
  buildLinuxSummaryConsole,
  buildNameServicesConsole,
  buildServerManagerConsole,
  buildVcenterConsole,
  WEB01_SUMMARY,
  type ConsoleId,
  type ConsoleModel,
  type Device,
  type DeviceClass,
  type EvidenceItem,
  type EvidenceKind,
  type EvidenceNature,
  type Fixture,
  type RelationKind,
  type ViewId,
} from '@/engine/infra';
import { t } from '@/content/ui/strings.en';

export type InfraView = 'rack' | 'network' | 'virtualization' | 'services' | 'evidence';
export const INFRA_VIEWS: readonly InfraView[] = ['rack', 'network', 'virtualization', 'services', 'evidence'];

export type Activity = 'explore' | 'tour' | 'mission';
export const ACTIVITIES: readonly Activity[] = ['explore', 'tour', 'mission'];

export function viewLabel(v: InfraView): string {
  switch (v) {
    case 'rack':
      return t.infraViewRack;
    case 'network':
      return t.infraViewNetwork;
    case 'virtualization':
      return t.infraViewVirtualization;
    case 'services':
      return t.infraViewServices;
    case 'evidence':
      return t.infraViewEvidence;
  }
}

export function activityLabel(a: Activity): string {
  switch (a) {
    case 'explore':
      return t.infraActivityExplore;
    case 'tour':
      return t.infraActivityTour;
    case 'mission':
      return t.infraActivityMission;
  }
}

/** Engine view ids (missions, drills) → pane views. 'console' opens a console panel instead. */
export function viewFromEngine(v: ViewId): InfraView | 'console' {
  return v === 'virtualisation' ? 'virtualization' : v;
}

/** How an object is drawn in the current view. Text cues accompany every state. */
export type Emphasis = 'selected' | 'related' | 'match' | 'ancestor' | 'dim' | 'normal';

export function emphasisLabel(e: Emphasis): string | null {
  switch (e) {
    case 'selected':
      return t.infraTagSelected;
    case 'related':
      return t.infraTagRelated;
    case 'match':
      return t.infraTagMatch;
    case 'ancestor':
      return t.infraTagAncestor;
    default:
      return null;
  }
}

export function isHighlighted(e: Emphasis): boolean {
  return e === 'selected' || e === 'related' || e === 'match' || e === 'ancestor';
}

// ---------------------------------------------------------------------------
// Consoles

export interface ConsoleRef {
  kind: ConsoleId;
  boundTo?: string;
}

export function consoleKey(ref: ConsoleRef): string {
  return ref.boundTo ? `${ref.kind}:${ref.boundTo}` : ref.kind;
}

/** The read-only console that exists for an object, if any. Never invents one. */
export function consoleFor(fixture: Fixture, id: string): ConsoleRef | null {
  const device = fixture.devices.find((d) => d.id === id);
  if (device) return device.hasConsole && device.class === 'server' ? { kind: 'esxi-host', boundTo: device.id } : null;
  const guest = fixture.guests.find((g) => g.id === id);
  if (!guest) return null;
  if (guest.os.startsWith('vCenter')) return { kind: 'vcenter' };
  if (guest.os.startsWith('Windows Server')) return { kind: 'server-manager' };
  if (guest.id === WEB01_SUMMARY.guestId) return { kind: 'linux-terminal-summary', boundTo: guest.id };
  return null;
}

/** Console target ids used by missions and drills ('vcenter', 'server-manager', 'esxi-host', a host id…). */
export function consoleRefFromTarget(fixture: Fixture, id: string): ConsoleRef | null {
  switch (id) {
    case 'vcenter':
      return { kind: 'vcenter' };
    case 'server-manager':
      return { kind: 'server-manager' };
    case 'esxi-host': {
      const host = fixture.devices.find((d) => d.class === 'server' && d.hasConsole);
      return host ? { kind: 'esxi-host', boundTo: host.id } : null;
    }
    case 'linux-terminal-summary':
      return { kind: 'linux-terminal-summary', boundTo: WEB01_SUMMARY.guestId };
    case 'name-services':
      return { kind: 'name-services' };
    default:
      return consoleFor(fixture, id);
  }
}

export function buildConsole(ref: ConsoleRef, fixture: Fixture, date: DateOnly): ConsoleModel {
  switch (ref.kind) {
    case 'vcenter':
      return buildVcenterConsole(fixture, date);
    case 'esxi-host':
      return buildEsxiHostConsole(fixture, ref.boundTo ?? 'HV-01', date);
    case 'server-manager':
      return buildServerManagerConsole(fixture, date);
    case 'linux-terminal-summary':
      return buildLinuxSummaryConsole(fixture, ref.boundTo ?? WEB01_SUMMARY.guestId, date);
    case 'name-services':
      return buildNameServicesConsole(date);
  }
}

// ---------------------------------------------------------------------------
// Labels

export function unitRange(d: Device): string {
  if (!d.units) return t.infraOutsideRack;
  const [top, bottom] = d.units;
  const pad = (n: number): string => `U${String(n).padStart(2, '0')}`;
  return top === bottom ? pad(top) : `${pad(bottom)}–${pad(top)}`;
}

export function heightOf(d: Device): number {
  return d.units ? d.units[0] - d.units[1] + 1 : 0;
}

export function deviceClassLabel(c: DeviceClass): string {
  switch (c) {
    case 'patch-panel':
      return t.infraClassPatchPanel;
    case 'switch':
      return t.infraClassSwitch;
    case 'gateway':
      return t.infraClassGateway;
    case 'server':
      return t.infraClassServer;
    case 'storage':
      return t.infraClassStorage;
    case 'ups':
      return t.infraClassUps;
    case 'workstation':
      return t.infraClassWorkstation;
  }
}

export function relationLabel(k: RelationKind): string {
  switch (k) {
    case 'physical-link':
      return t.infraRelPhysical;
    case 'network-membership':
      return t.infraRelNetwork;
    case 'hosting':
      return t.infraRelHosting;
    case 'management':
      return t.infraRelManagement;
    case 'app-dependency':
      return t.infraRelAppDependency;
    case 'permitted-flow':
      return t.infraRelPermittedFlow;
  }
}

/** Line styles shared by the legend, the inspector and every diagram. Distinct dashes, not only colours. */
export const RELATION_STYLE: Readonly<Record<RelationKind, { dash: string; width: number; colour: string }>> = {
  'physical-link': { dash: '', width: 2.5, colour: 'var(--ink)' },
  'network-membership': { dash: '6 3', width: 1.6, colour: 'var(--slate)' },
  hosting: { dash: '', width: 1.2, colour: 'var(--ink-2)' },
  management: { dash: '8 3 2 3', width: 1.6, colour: 'var(--amber)' },
  'app-dependency': { dash: '2 3', width: 1.6, colour: 'var(--ink-3)' },
  'permitted-flow': { dash: '12 4', width: 1.6, colour: 'var(--jade)' },
};

export function evidenceKindLabel(k: EvidenceKind): string {
  switch (k) {
    case 'inventory':
      return t.infraEvKindInventory;
    case 'backup-job':
      return t.infraEvKindBackupJob;
    case 'snapshot':
      return t.infraEvKindSnapshot;
    case 'restore-report':
      return t.infraEvKindRestoreReport;
    case 'register-statement':
      return t.infraEvKindRegisterStatement;
    case 'scope-statement':
      return t.infraEvKindScopeStatement;
  }
}

export function evidenceNatureLabel(n: EvidenceNature): string {
  switch (n) {
    case 'supplied-record':
      return t.infraEvNatureRecord;
    case 'supplied-test-result':
      return t.infraEvNatureTest;
    case 'interview-statement':
      return t.infraEvNatureInterview;
    case 'register-statement':
      return t.infraEvNatureRegister;
  }
}

export function evidenceAbout(items: readonly EvidenceItem[], id: string): readonly EvidenceItem[] {
  return items.filter((e) => e.subjectIds.includes(id));
}

/** Facet value → learner label. Raw product names stay as they are. */
export function facetValueLabel(facet: string, value: string, fixture: Fixture): string {
  if (facet === 'deviceClass') return deviceClassLabel(value as DeviceClass);
  if (facet === 'segment') {
    const s = fixture.segments.find((x) => x.id === value);
    return s ? `${s.name} (VLAN ${s.vlan})` : value;
  }
  if (facet === 'evidence') return value === 'has-evidence' ? t.infraFacetHasEvidence : t.infraFacetNoEvidence;
  return value;
}

/** Kind of an object including mission-added evidence, for the breadcrumb. */
export function objectKindLabel(fixture: Fixture, evidence: readonly EvidenceItem[], id: string): string {
  if (fixture.devices.some((d) => d.id === id)) return t.infraKindDevice;
  if (fixture.guests.some((g) => g.id === id)) return t.infraKindGuest;
  if (fixture.datastores.some((d) => d.id === id)) return t.infraKindDatastore;
  if (fixture.services.some((s) => s.id === id)) return t.infraKindService;
  if (fixture.segments.some((s) => s.id === id)) return t.infraKindSegment;
  if (evidence.some((e) => e.id === id)) return t.infraKindEvidence;
  return t.infraKindUnknown;
}
