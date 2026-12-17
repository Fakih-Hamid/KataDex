/**
 * "Show me where" drills: short lookups with rotating labels, positions and
 * dates derived from a seed. All drills read the (validated) fixture variant,
 * so a rotated rack stays coherent across rack, network, virtualisation and
 * service views.
 */
import type { GradeResult, SkillId } from '../shared/types.ts';
import type { DateOnly } from '../shared/types.ts';
import type { Fixture } from './types.ts';
import { EARLIER_SCENARIO_DATE, SCENARIO_DATE, fixtureVariant } from './fixture.ts';
import { objectsAt } from './query.ts';
import { SERVER_EVENTS } from './consoles.ts';
import type { ViewTarget } from './missions.ts';

export type DrillKind =
  | 'unit-lookup'
  | 'device-height'
  | 'server-vs-guest'
  | 'locate-guest'
  | 'service-to-device'
  | 'device-to-services'
  | 'esxi-vs-vcenter'
  | 'claim-kind'
  | 'event-to-server';

export const DRILL_KINDS: readonly DrillKind[] = [
  'unit-lookup',
  'device-height',
  'server-vs-guest',
  'locate-guest',
  'service-to-device',
  'device-to-services',
  'esxi-vs-vcenter',
  'claim-kind',
  'event-to-server',
];

export interface Choice {
  id: string;
  label: string;
}

export type AnswerShape = 'single' | 'multi' | 'number' | 'fields';

export interface Drill {
  id: string;
  kind: DrillKind;
  moduleId: string;
  skillIds: readonly SkillId[];
  seed: number;
  /** Fixture variant used (odd seeds rotate hypervisor positions). */
  fixtureSeed: number;
  date: DateOnly;
  question: string;
  /** Why this view is the right place to look. */
  reason: string;
  entryPoint: ViewTarget;
  answerShape: AnswerShape;
  choices?: readonly Choice[];
  /** For 'fields': field names expected. */
  fields?: readonly string[];
}

export interface DrillAnswer {
  choice?: string;
  choices?: readonly string[];
  number?: number;
  fields?: Readonly<Record<string, string>>;
}

export type DrillMisconception =
  | 'guest-treated-as-device'
  | 'device-treated-as-guest'
  | 'counted-single-unit'
  | 'esxi-vcenter-merged'
  | 'hosting-management-confused'
  | 'inferred-flow-from-vlan'
  | 'inferred-vlan-from-cable'
  | 'other-inventory-date'
  | 'affected-means-down'
  | 'wrong-machine';

const SUFFIX = ['a', 'b', 'c'] as const;

const MODULE_OF: Readonly<Record<DrillKind, string>> = {
  'unit-lookup': 'I01',
  'device-height': 'I01',
  'server-vs-guest': 'I01',
  'locate-guest': 'I04',
  'service-to-device': 'I11',
  'device-to-services': 'I11',
  'esxi-vs-vcenter': 'I04',
  'claim-kind': 'I03',
  'event-to-server': 'I05',
};

const SKILLS_OF: Readonly<Record<DrillKind, readonly SkillId[]>> = {
  'unit-lookup': ['infra.rack.read-unit'],
  'device-height': ['infra.rack.read-unit'],
  'server-vs-guest': ['infra.rack.server-vs-guest'],
  'locate-guest': ['infra.locate.service-host'],
  'service-to-device': ['infra.locate.service-host'],
  'device-to-services': ['infra.locate.service-host'],
  'esxi-vs-vcenter': ['infra.concept.esxi-vs-vcenter'],
  'claim-kind': ['infra.network.cable-vlan-flow'],
  'event-to-server': ['infra.winserver.event-to-server'],
};

const pick = <T>(list: readonly T[], seed: number): T => {
  const item = list[Math.abs(Math.trunc(seed)) % list.length];
  if (item === undefined) throw new Error('empty list');
  return item;
};

function rackDevices(fixture: Fixture): Choice[] {
  return [...fixture.devices.filter((d) => d.units !== null).map((d) => ({ id: d.id, label: `${d.id} (${d.model})` })), { id: 'blank', label: 'Nothing: reserved space' }];
}

export function drillId(kind: DrillKind, seed: number): string {
  return `infra-${MODULE_OF[kind].toLowerCase()}-${kind}-${SUFFIX[Math.abs(Math.trunc(seed)) % 3] ?? 'a'}`;
}

function dateFor(seed: number): DateOnly {
  return Math.abs(Math.trunc(seed)) % 2 === 0 ? SCENARIO_DATE : EARLIER_SCENARIO_DATE;
}

export function drillFromSeed(kind: DrillKind, seed: number): Drill {
  const fixtureSeed = kind === 'unit-lookup' || kind === 'device-height' ? seed : 0;
  const fixture = fixtureVariant(fixtureSeed);
  const date = dateFor(seed);
  const common = { kind, moduleId: MODULE_OF[kind], skillIds: SKILLS_OF[kind], seed, fixtureSeed, id: drillId(kind, seed) };
  switch (kind) {
    case 'unit-lookup': {
      const unit = pick([7, 11, 9, 5, 3, 1, 12, 10], seed);
      return { ...common, date, question: `What is installed at U${unit.toString().padStart(2, '0')}?`, reason: 'Rack unit numbers are read on the rail; a 2U device covers two numbers.', entryPoint: { view: 'rack', id: `U${unit}` }, answerShape: 'single', choices: rackDevices(fixture) };
    }
    case 'device-height': {
      const dev = pick(fixture.devices.filter((d) => d.units !== null), seed);
      return { ...common, date, question: `How many rack units does ${dev.id} occupy?`, reason: 'Height is the difference between its top and bottom unit, inclusive.', entryPoint: { view: 'rack', id: dev.id }, answerShape: 'number' };
    }
    case 'server-vs-guest': {
      const obj = pick(['DC-01', 'HV-01', 'FILE-01', 'NAS-01', 'VC-01', 'WEB-01'], seed);
      return {
        ...common,
        date,
        question: `Is ${obj} a physical device in the rack or a guest running on a host?`,
        reason: 'Guests have no rack unit of their own; their position is their host\'s position at a given date.',
        entryPoint: { view: 'virtualisation', id: obj },
        answerShape: 'single',
        choices: [
          { id: 'physical-device', label: 'A physical device with its own rack units' },
          { id: 'guest', label: 'A guest (virtual machine) hosted by a physical server' },
        ],
      };
    }
    case 'locate-guest': {
      const guest = pick(['FILE-01', 'WEB-01', 'DC-02', 'VC-01', 'DC-01'], seed);
      return { ...common, date, question: `On ${date}, which host runs ${guest} and which datastore holds its disks?`, reason: 'Placement is dated: read it from the inventory of that date, not from memory.', entryPoint: { view: 'virtualisation', id: guest }, answerShape: 'fields', fields: ['hostId', 'datastoreId'] };
    }
    case 'service-to-device': {
      const svc = pick(fixture.services, seed);
      return { ...common, date, question: `On ${date}, which physical server(s) host the service "${svc.name}" (${svc.id})?`, reason: 'A service runs on guests; guests run on hosts. Follow both hops in the dated inventory.', entryPoint: { view: 'services', id: svc.id }, answerShape: 'multi', choices: fixture.devices.filter((d) => d.class === 'server').map((d) => ({ id: d.id, label: d.id })) };
    }
    case 'device-to-services': {
      const dev = pick(['HV-01', 'HV-02', 'NAS-01'], seed);
      return { ...common, date, question: `On ${date}, which services have at least one component on ${dev}?`, reason: 'Reverse lookup: device → guests on it (or disks on it) → services. Affected is not the same as down.', entryPoint: { view: 'rack', id: dev }, answerShape: 'multi', choices: fixture.services.map((s) => ({ id: s.id, label: `${s.id} · ${s.name}` })) };
    }
    case 'esxi-vs-vcenter': {
      const variant = Math.abs(Math.trunc(seed)) % 3;
      if (variant === 0) {
        return { ...common, date, question: 'Which console shows HV-01 and HV-02 together in one inventory?', reason: 'A single host knows only its own guests; the central appliance spans hosts.', entryPoint: { view: 'console', id: 'vcenter' }, answerShape: 'single', choices: [{ id: 'esxi', label: 'ESXi Host Client of HV-01' }, { id: 'vcenter', label: 'vCenter Server (VC-01)' }] };
      }
      if (variant === 1) {
        return { ...common, date, question: 'Which software is installed directly on the physical server HV-01?', reason: 'The hypervisor runs on the metal; the management appliance is a guest.', entryPoint: { view: 'rack', id: 'HV-01' }, answerShape: 'single', choices: [{ id: 'esxi', label: 'ESXi 8.0' }, { id: 'vcenter', label: 'vCenter Server Appliance' }] };
      }
      return { ...common, date, question: 'VC-01 runs on HV-02. Which kind of relationship is that?', reason: 'VC-01 also manages HV-02. Hosting and management are two different edges.', entryPoint: { view: 'virtualisation', id: 'VC-01' }, answerShape: 'single', choices: [{ id: 'hosting', label: 'Hosting (VC-01 is a guest of HV-02)' }, { id: 'management', label: 'Management (VC-01 manages HV-02)' }] };
    }
    case 'claim-kind': {
      const variant = Math.abs(Math.trunc(seed)) % 3;
      const kinds: Choice[] = [
        { id: 'physical-link', label: 'Physical link (a cable)' },
        { id: 'network-membership', label: 'Network membership (a VLAN / port group)' },
        { id: 'permitted-flow', label: 'Permitted flow (gateway zone diagram)' },
        { id: 'cannot-infer', label: 'Cannot be inferred from the records given' },
      ];
      if (variant === 0) return { ...common, date, question: 'The cabling sheet says SW-01 port 3 is connected to HV-01 vmnic0. What kind of claim is that?', reason: 'The cabling sheet records cables only.', entryPoint: { view: 'network', id: 'SW-01' }, answerShape: 'single', choices: kinds };
      if (variant === 1) return { ...common, date, question: 'FILE-01\'s adapter is on port group PG-Server, VLAN 20. What kind of claim is that?', reason: 'A VLAN tag on a port group is a logical membership, not a cable and not a permission.', entryPoint: { view: 'network', id: 'FILE-01' }, answerShape: 'single', choices: kinds };
      return { ...common, date, question: 'WS-01 is on the mgmt segment and DC-01 on the server segment; both reach SW-01 by cable. Can WS-01 reach DC-01 over RDP?', reason: 'Reachability across segments is a gateway claim. Cable and VLAN say nothing about it.', entryPoint: { view: 'network', id: 'GW-01' }, answerShape: 'single', choices: [{ id: 'yes-cable', label: 'Yes: both are cabled to the same switch' }, { id: 'yes-vlan', label: 'Yes: VLANs on one switch can talk' }, { id: 'check-flow', label: 'Only if the gateway zone diagram permits mgmt → server RDP' }] };
    }
    case 'event-to-server': {
      const evt = pick(SERVER_EVENTS, seed);
      return { ...common, date: SCENARIO_DATE, question: `Which server and which date does event ${evt.id} belong to?`, reason: 'Each Server Manager event is bound to one server and one time.', entryPoint: { view: 'console', id: 'server-manager' }, answerShape: 'fields', fields: ['serverId', 'date'] };
    }
    default:
      throw new Error(`Unknown drill kind ${String(kind)}`);
  }
}

export interface DrillExpected {
  single?: string;
  multi?: readonly string[];
  number?: number;
  fields?: Readonly<Record<string, string>>;
  explanation: string;
}

/** Expected answer, computed from the fixture. Kept out of the Drill object. */
export function drillExpected(drill: Drill): DrillExpected {
  const fixture = fixtureVariant(drill.fixtureSeed);
  const view = objectsAt(fixture, drill.date);
  switch (drill.kind) {
    case 'unit-lookup': {
      const unit = Number(drill.entryPoint.id.slice(1));
      const dev = view.deviceAtUnit(unit);
      return dev ? { single: dev.id, explanation: `U${unit} is part of ${dev.id} (U${dev.units![1]}–U${dev.units![0]}, ${dev.units![0] - dev.units![1] + 1}U).` } : { single: 'blank', explanation: `U${unit} is reserved space.` };
    }
    case 'device-height': {
      const dev = fixture.devices.find((d) => d.id === drill.entryPoint.id)!;
      const h = dev.units![0] - dev.units![1] + 1;
      return { number: h, explanation: `${dev.id} spans U${dev.units![1]}–U${dev.units![0]}: ${h}U.` };
    }
    case 'server-vs-guest': {
      const id = drill.entryPoint.id;
      const isGuest = fixture.guests.some((g) => g.id === id);
      const pl = view.placementOf(id);
      return isGuest ? { single: 'guest', explanation: `${id} is a guest. On ${drill.date} it runs on ${pl?.hostId ?? 'an unknown host'}.` } : { single: 'physical-device', explanation: `${id} is a physical device at U${fixture.devices.find((d) => d.id === id)?.units?.[1]}–U${fixture.devices.find((d) => d.id === id)?.units?.[0]}.` };
    }
    case 'locate-guest': {
      const pl = view.placementOf(drill.entryPoint.id)!;
      return { fields: { hostId: pl.hostId, datastoreId: pl.datastoreId }, explanation: `Inventory ${view.inventory.id}: ${pl.guestId} on ${pl.hostId}, disks on ${pl.datastoreId}.` };
    }
    case 'service-to-device': {
      const svc = fixture.services.find((s) => s.id === drill.entryPoint.id)!;
      const hosts = [...new Set(svc.guestIds.map((g) => view.placementOf(g)?.hostId).filter((h): h is string => h !== undefined))].sort();
      return { multi: hosts, explanation: `${svc.id} runs on ${svc.guestIds.join(', ')}; on ${drill.date} those guests are on ${hosts.join(', ')}.` };
    }
    case 'device-to-services': {
      const dev = drill.entryPoint.id;
      const guestsOnDev = dev === 'NAS-01' ? view.placements.filter((p) => fixture.datastores.some((ds) => ds.id === p.datastoreId && ds.backedBy === dev)).map((p) => p.guestId) : view.guestsOn(dev).map((g) => g.id);
      const services = fixture.services.filter((s) => s.guestIds.some((g) => guestsOnDev.includes(g))).map((s) => s.id).sort();
      return { multi: services, explanation: `${dev} carries ${guestsOnDev.join(', ')} on ${drill.date}. Affected services: ${services.join(', ')}. Affected does not mean down: SVC-DIR also has a controller elsewhere, but no failover is evidenced.` };
    }
    case 'esxi-vs-vcenter': {
      const variant = Math.abs(Math.trunc(drill.seed)) % 3;
      if (variant === 0) return { single: 'vcenter', explanation: 'vCenter (VC-01) manages both hosts and shows one inventory. Each ESXi host lists only its own guests.' };
      if (variant === 1) return { single: 'esxi', explanation: 'ESXi 8.0 is the hypervisor installed on HV-01. vCenter is an appliance running as a guest on HV-02.' };
      return { single: 'hosting', explanation: 'VC-01 running on HV-02 is a hosting edge. VC-01 managing HV-01 and HV-02 is a separate management edge.' };
    }
    case 'claim-kind': {
      const variant = Math.abs(Math.trunc(drill.seed)) % 3;
      if (variant === 0) return { single: 'physical-link', explanation: 'A cabling-sheet entry is a physical-link claim. It says nothing about VLANs or permitted flows.' };
      if (variant === 1) return { single: 'network-membership', explanation: 'A port-group VLAN is a network-membership claim. Whether traffic may cross segments is a gateway decision.' };
      return { single: 'check-flow', explanation: 'Cable and VLAN membership do not establish reachability. The gateway zone diagram lists mgmt → server HTTPS, RDP, SSH as permitted; read it rather than infer.' };
    }
    case 'event-to-server': {
      const evt = SERVER_EVENTS.find((e) => drill.question.includes(e.id))!;
      return { fields: { serverId: evt.serverId, date: evt.time.slice(0, 10) }, explanation: `${evt.id} is bound to ${evt.serverId} at ${evt.time}.` };
    }
    default:
      throw new Error('Unknown drill kind');
  }
}

export interface DrillGrade extends GradeResult {
  misconception?: DrillMisconception;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  return sa.size === sb.size && [...sa].every((x) => sb.has(x));
}

export function gradeDrill(drill: Drill, answer: DrillAnswer, context: { assisted: boolean }): DrillGrade {
  const expected = drillExpected(drill);
  const skillId = drill.skillIds[0] ?? 'infra.rack.read-unit';
  const ok = (): DrillGrade => ({ skillId, outcome: context.assisted ? 'assisted' : 'success', explanation: expected.explanation, methodDemonstrated: true });
  const miss = (explanation: string, misconception?: DrillMisconception): DrillGrade => {
    const g: DrillGrade = { skillId, outcome: 'missed', explanation: `${explanation} ${expected.explanation}`.trim(), methodDemonstrated: false };
    if (misconception) {
      g.misconception = misconception;
    }
    return g;
  };
  const fixture = fixtureVariant(drill.fixtureSeed);

  switch (drill.answerShape) {
    case 'single': {
      if (answer.choice === expected.single) return ok();
      if (drill.kind === 'server-vs-guest') return miss('Not quite.', expected.single === 'guest' ? 'guest-treated-as-device' : 'device-treated-as-guest');
      if (drill.kind === 'esxi-vs-vcenter') return miss('ESXi and vCenter are different products with different roles.', expected.single === 'hosting' || answer.choice === 'hosting' || answer.choice === 'management' ? 'hosting-management-confused' : 'esxi-vcenter-merged');
      if (drill.kind === 'claim-kind') return miss('These are separate claims.', answer.choice === 'yes-cable' ? 'inferred-vlan-from-cable' : answer.choice === 'yes-vlan' ? 'inferred-flow-from-vlan' : undefined);
      if (drill.kind === 'unit-lookup' && answer.choice && fixture.guests.some((g) => g.id === answer.choice)) return miss('A guest has no rack unit of its own.', 'guest-treated-as-device');
      return miss('Not quite.');
    }
    case 'number': {
      if (answer.number === expected.number) return ok();
      return miss('Count every unit from the bottom edge to the top edge, inclusive.', answer.number === 1 && (expected.number ?? 0) > 1 ? 'counted-single-unit' : undefined);
    }
    case 'multi': {
      const given = answer.choices ?? [];
      if (sameSet(given, expected.multi ?? [])) return ok();
      if (drill.kind === 'device-to-services' && given.length < (expected.multi?.length ?? 0) && given.every((g) => expected.multi?.includes(g))) {
        return miss('You left out a service that has a component on this device. A service with another component elsewhere is still affected.', 'affected-means-down');
      }
      return miss('Check the dated inventory: follow service → guests → host for the date in the question.');
    }
    case 'fields': {
      const given = answer.fields ?? {};
      const exp = expected.fields ?? {};
      const allMatch = Object.entries(exp).every(([k, v]) => (given[k] ?? '').trim().toUpperCase() === v.toUpperCase());
      if (allMatch) return ok();
      if (drill.kind === 'locate-guest') {
        const otherDate = drill.date === SCENARIO_DATE ? EARLIER_SCENARIO_DATE : SCENARIO_DATE;
        const other = objectsAt(fixture, otherDate).placementOf(drill.entryPoint.id);
        if (other && (given['hostId'] ?? '').toUpperCase() === other.hostId.toUpperCase() && other.hostId !== exp['hostId']) {
          return miss(`That was the placement on ${otherDate}. Placement changes between inventories.`, 'other-inventory-date');
        }
      }
      if (drill.kind === 'event-to-server' && (given['serverId'] ?? '').toUpperCase() !== (exp['serverId'] ?? '')) return miss('The event is bound to a different server.', 'wrong-machine');
      return miss('Read the fields from the dated record.');
    }
    default:
      return miss('Unsupported answer shape.');
  }
}

/** All canonical drills (seeds 0–2 per kind), for the manifest and review scheduler. */
export const DRILLS: readonly Drill[] = DRILL_KINDS.flatMap((kind) => [0, 1, 2].map((seed) => drillFromSeed(kind, seed)));

export function drillById(id: string): Drill | undefined {
  return DRILLS.find((d) => d.id === id);
}
