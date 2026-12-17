/**
 * Kata tasks of the infrastructure lab: one short challenge each, played on a simulated screen
 * (rack, network, virtualisation, services, evidence, a read-only console, the directory console or
 * the WEB-01 terminal) and answered in the challenge strip.
 *
 * - `KataTask` is what the UI shows. It never holds the expected answer.
 * - `gradeTask` grades a pick against the task definition and returns the misconception of a wrong
 *   choice (one sentence). Drill and mission tasks delegate to `gradeDrill` / `gradeMission`.
 * - `buildKata(moduleId, seed)` lays out one kata per curriculum module (layout below); "Again"
 *   rebuilds it with `seed + 1`, rotating the variants of every skill.
 * - Terminal tasks (module I08) are terminal goal scenarios (`src/engine/terminal/scenarios/infra.ts`);
 *   the terminal engine grades them.
 *
 * Pure data and functions: no clock, no randomness.
 */
import type { DateOnly, GradeResult } from '../shared/types.ts';
import type { EvidenceItem } from './types.ts';
import { EARLIER_SCENARIO_DATE, SCENARIO_DATE, fixtureVariant } from './fixture.ts';
import { drillExpected, drillFromSeed, gradeDrill, type Drill, type DrillAnswer, type DrillKind } from './drills.ts';
import { SERVER_EVENTS } from './consoles.ts';
import { objectsAt } from './query.ts';
import { missionFromSeed, MISSIONS, type Conclusion, type Mission } from './missions.ts';
import { gradeMission, modelAnswer } from './grade.ts';
import { daysBetween } from './time.ts';
import { INFRA_SCENARIOS } from '../terminal/scenarios/infra.ts';

export type HeroView = 'rack' | 'network' | 'virtualisation' | 'services' | 'evidence';

export type KataHero =
  | { readonly kind: 'lab'; readonly view: HeroView; readonly fixtureSeed: number; readonly date: DateOnly; readonly dates?: readonly DateOnly[]; readonly evidence?: readonly EvidenceItem[] }
  | { readonly kind: 'console'; readonly console: 'vcenter' | 'server-manager' | 'name-services'; readonly date: DateOnly }
  | { readonly kind: 'directory'; readonly start: 'domain' | 'share' }
  | { readonly kind: 'terminal'; readonly scenarioId: string };

export interface KataChoice {
  readonly id: string;
  readonly label: string;
}

export interface KataTask {
  /** Scenario id (review scheduler, "Try it here"). */
  readonly id: string;
  readonly moduleId: string;
  readonly skillId: string;
  /** One line, at most 80 characters. */
  readonly goal: string;
  readonly hero: KataHero;
  /** Answer buttons for the strip; empty for terminal tasks. */
  readonly choices: readonly KataChoice[];
  readonly multi: boolean;
  /** Conceptual, where to look, worked. */
  readonly hints: readonly [string, string, string];
  /** One sentence for the "Why?" card. */
  readonly why: string;
}

export interface TaskGrade extends GradeResult {
  misconception?: string;
}

interface Miss {
  readonly code: string;
  readonly text: string;
}

interface Opt {
  readonly id: string;
  readonly label: string;
  readonly miss?: Miss;
}

interface Def {
  readonly id: string;
  readonly moduleId: string;
  readonly skillId: string;
  readonly goal: string;
  readonly hero: KataHero;
  readonly options: readonly Opt[];
  readonly correct: readonly string[];
  readonly multi?: boolean;
  readonly look: string;
  readonly why: string;
  readonly gradeMulti?: (picked: readonly string[]) => { ok: boolean; miss?: Miss };
  /** Multi tasks: a typical wrong selection (tests, review of the confusion). */
  readonly typicalMiss?: readonly string[];
}

// ---------------------------------------------------------------------------
// Concepts (first hint) per skill

export const SKILL_CONCEPTS: Readonly<Record<string, string>> = {
  'infra.rack.read-unit': 'Units are numbered on the rail from the bottom; a 2U device covers two numbers.',
  'infra.rack.server-vs-guest': 'A guest has no rack unit: it runs on a physical host.',
  'infra.locate.service-host': 'Service → guest → host: follow each hop in the dated inventory.',
  'infra.concept.esxi-vs-vcenter': 'ESXi runs on the server; vCenter is a guest that manages several hosts.',
  'infra.network.cable-vlan-flow': 'A cable, a VLAN and a permitted flow are three separate records.',
  'infra.cabling.follow-port': 'Follow the cable sheet hop by hop: a patch panel only passes the cable through.',
  'infra.cabling.missing-label': 'An undocumented far end is a finding to flag, never a guess.',
  'infra.power.path': 'Power has its own cables: read the UPS outlets, not the network links.',
  'infra.network.adapter-to-port': 'Guest adapter → port group (VLAN) → virtual switch → uplink → switch port.',
  'infra.network.reachability-unknown': 'Records show what may flow; they never prove an application answers.',
  'infra.winserver.roles': 'A server is what its roles say, not what its name suggests.',
  'infra.winserver.event-to-server': 'Every event is bound to one server and one time stamp.',
  'infra.ad.ou-vs-group': 'An OU is where an object sits; access comes from group membership.',
  'infra.ad.effective-access': 'Follow Member Of upwards until you reach a group on the access list.',
  'infra.ad.dc-vs-fileserver': 'A domain controller holds AD DS; a joined member server does not.',
  'infra.ad.disabled-vs-deleted': 'A disabled account still exists and keeps its groups; it cannot sign in.',
  'infra.ad.security-vs-distribution': 'Only security groups can be on an access list; distribution groups are for mail.',
  'infra.netsvc.dns-vs-dhcp': 'DNS turns names into addresses; DHCP hands out addresses.',
  'infra.policy.scope': 'A GPO targets the OU it is linked to, and what sits inside it.',
  'infra.policy.applied-evidence': 'A link is the scope; only a result from the machine shows it applied.',
  'infra.storage.disk-to-datastore': 'Guest disks live on a datastore; the datastore lives on a storage device.',
  'infra.storage.permission-summary': 'A permissions summary covers what it lists, nothing more.',
  'infra.evidence.backup-vs-restore': 'A backup job or a snapshot is not a restore test.',
  'infra.evidence.scoped-conclusion': 'Conclude only what the dated records in scope support.',
  'infra.continuity.placement-change': 'Placement is dated: guests can move between hosts.',
  'infra.continuity.logical-dependency': 'A dependency is a recorded need, not a shared host.',
  'infra.handover.parts': 'A handover states evidence, conclusion, one limitation and one next action.',
  'infra.handover.changed-data': 'When the records change, re-read the new one: subject, date, outcome.',
  'infra.linux.status-vs-history': '"active (running)" is now; the journal is history.',
  'infra.linux.status-fields': 'systemctl status: Loaded (boot setting), Active (state now), Main PID.',
  'infra.linux.journal-errors': 'journalctl -u UNIT -p err shows one unit\'s error lines.',
  'infra.linux.disk-df-du': 'df: how full a filesystem is; du: which folders use the space.',
};

const opt = (id: string, label: string, miss?: Miss): Opt => (miss ? { id, label, miss } : { id, label });
const m = (code: string, text: string): Miss => ({ code, text });

// ---------------------------------------------------------------------------
// Heroes

const LAB = (view: HeroView, extra: Partial<{ fixtureSeed: number; date: DateOnly; dates: readonly DateOnly[]; evidence: readonly EvidenceItem[] }> = {}): KataHero => ({
  kind: 'lab',
  view,
  fixtureSeed: extra.fixtureSeed ?? 0,
  date: extra.date ?? SCENARIO_DATE,
  ...(extra.dates ? { dates: extra.dates } : {}),
  ...(extra.evidence ? { evidence: extra.evidence } : {}),
});
const CONSOLE = (c: 'vcenter' | 'server-manager' | 'name-services'): KataHero => ({ kind: 'console', console: c, date: SCENARIO_DATE });
const DIR: KataHero = { kind: 'directory', start: 'domain' };
const SHARE: KataHero = { kind: 'directory', start: 'share' };

// ---------------------------------------------------------------------------
// Drill tasks (modules I01, I03, I04, I05, I11)

const DRILL_MISS: Readonly<Record<string, string>> = {
  'guest-treated-as-device': 'A guest has no rack unit of its own: it runs on a host.',
  'device-treated-as-guest': 'This one has its own rack units: it is a physical device.',
  'counted-single-unit': 'Count every unit from the bottom edge to the top edge.',
  'esxi-vcenter-merged': 'ESXi runs on the server; vCenter is a guest that manages hosts.',
  'hosting-management-confused': 'Running on a host and managing it are two different edges.',
  'inferred-flow-from-vlan': 'A VLAN says membership, not which flows the gateway permits.',
  'inferred-vlan-from-cable': 'A cable joins two ports; it says nothing about reachability.',
  'other-inventory-date': 'That was the placement in the other inventory: check the date.',
  'affected-means-down': 'A service with one part on this device is still affected.',
  'wrong-machine': 'That event is bound to another server.',
};

const DRILL_FALLBACK: Readonly<Partial<Record<DrillKind, Miss>>> = {
  'unit-lookup': m('misread-unit', 'Read the rail numbers: a 2U device covers two of them.'),
  'device-height': m('misread-height', 'Count the units from the bottom edge to the top edge.'),
  'locate-guest': m('wrong-host', 'Read the host column of the inventory for that date.'),
  'event-to-server': m('wrong-time', 'The event\'s own time stamp gives the date.'),
};

const CLAIM_MISS: Readonly<Record<string, Miss>> = {
  'physical-link': m('cable-from-vlan', 'A VLAN or a permission is not a cable: read which record states it.'),
  'network-membership': m('inferred-vlan-from-cable', 'A cable joins two ports; it says nothing about VLANs.'),
  'permitted-flow': m('flow-from-record', 'Only the gateway zone diagram records permitted flows.'),
  'cannot-infer': m('record-ignored', 'The record itself states what kind of claim it is.'),
};

function drillMiss(drill: Drill, answer: DrillAnswer): Miss | undefined {
  const g = gradeDrill(drill, answer, { assisted: false });
  if (g.outcome !== 'missed') return undefined;
  if (g.misconception) return m(g.misconception, DRILL_MISS[g.misconception] ?? 'Not this one.');
  if (drill.kind === 'claim-kind' && answer.choice) return CLAIM_MISS[answer.choice] ?? m('record-ignored', CLAIM_MISS['cannot-infer']!.text);
  return DRILL_FALLBACK[drill.kind] ?? m('misread-view', 'Not this one: read the record again.');
}

const HERO_OF_DRILL: Readonly<Record<DrillKind, HeroView | 'server-manager'>> = {
  'unit-lookup': 'rack',
  'device-height': 'rack',
  'server-vs-guest': 'rack',
  'locate-guest': 'virtualisation',
  'service-to-device': 'services',
  'device-to-services': 'services',
  'esxi-vs-vcenter': 'virtualisation',
  'claim-kind': 'network',
  'event-to-server': 'server-manager',
};

const LOOK_OF_DRILL: Readonly<Record<DrillKind, string>> = {
  'unit-lookup': 'Read the unit numbers on the rail, then the device that spans them.',
  'device-height': 'Select the device: the inspector gives its top and bottom units.',
  'server-vs-guest': 'Look for it in the rack. Not there? Check the virtualization view.',
  'locate-guest': 'Select the guest in the virtualization view: host and datastore.',
  'service-to-device': 'Select the service: follow its guests to their hosts.',
  'device-to-services': 'Select the device: which guests (or disks) are on it, and their services?',
  'esxi-vs-vcenter': 'Select HV-01, then VC-01: compare what each one is.',
  'claim-kind': 'Ask which document records it: cabling sheet, VLAN table or zone diagram.',
  'event-to-server': 'Open Events in Server Manager and read the server and date columns.',
};

function shortDrillGoal(drill: Drill): string {
  const unit = drill.entryPoint.id;
  switch (drill.kind) {
    case 'unit-lookup':
      return `What is installed at U${unit.slice(1).padStart(2, '0')}?`;
    case 'device-height':
      return `How many rack units does ${unit} occupy?`;
    case 'server-vs-guest':
      return `Is ${unit} a device in the rack or a guest on a host?`;
    case 'locate-guest':
      return `On ${drill.date}, which host runs ${unit}, and which datastore?`;
    case 'service-to-device':
      return `On ${drill.date}, which server(s) host ${unit}?`;
    case 'device-to-services':
      return `On ${drill.date}, which services have a part on ${unit}?`;
    case 'esxi-vs-vcenter': {
      const v = Math.abs(Math.trunc(drill.seed)) % 3;
      return v === 0 ? 'Which console shows HV-01 and HV-02 in one inventory?' : v === 1 ? 'Which software runs directly on the server HV-01?' : 'VC-01 runs on HV-02. Which kind of relationship is that?';
    }
    case 'claim-kind': {
      const v = Math.abs(Math.trunc(drill.seed)) % 3;
      return v === 0 ? 'Cabling sheet: SW-01 port 3 ↔ HV-01 vmnic0. What kind of claim?' : v === 1 ? 'FILE-01 is on PG-Server, VLAN 20. What kind of claim is that?' : 'Can WS-01 (mgmt) reach DC-01 (server) over RDP?';
    }
    case 'event-to-server': {
      const evt = SERVER_EVENTS.find((e) => drill.question.includes(e.id));
      return `Which server and which date does event ${evt?.id ?? ''} belong to?`;
    }
  }
}

function drillOptions(drill: Drill): { options: Opt[]; answerOf: (id: string) => DrillAnswer } {
  const fixture = fixtureVariant(drill.fixtureSeed);
  switch (drill.answerShape) {
    case 'single': {
      const base = [...(drill.choices ?? [])];
      if (drill.kind === 'unit-lookup') {
        // Short labels in the strip, plus one guest: the classic confusion.
        const short = base.map((c) => ({ id: c.id, label: c.id === 'blank' ? 'Nothing (reserved)' : c.id }));
        return { options: [...short, { id: 'DC-01', label: 'DC-01 (guest)' }], answerOf: (id) => ({ choice: id }) };
      }
      return { options: base.map((c) => ({ id: c.id, label: c.label })), answerOf: (id) => ({ choice: id }) };
    }
    case 'number':
      return { options: [1, 2, 3, 4].map((n) => ({ id: String(n), label: `${n}U` })), answerOf: (id) => ({ number: Number(id) }) };
    case 'multi':
      return { options: (drill.choices ?? []).map((c) => ({ id: c.id, label: c.label })), answerOf: (id) => ({ choices: id.split('+') }) };
    case 'fields': {
      if (drill.kind === 'locate-guest') {
        const hosts = [...fixture.devices.filter((d) => d.class === 'server').map((d) => d.id), 'NAS-01'];
        return {
          options: hosts.map((h) => ({ id: `${h}|DS-01`, label: `${h} · DS-01` })),
          answerOf: (id) => ({ fields: { hostId: id.split('|')[0] ?? '', datastoreId: id.split('|')[1] ?? '' } }),
        };
      }
      const exp = drillExpected(drill).fields ?? {};
      const server = exp['serverId'] ?? '';
      const date = exp['date'] ?? '';
      const otherServer = ['DC-01', 'DC-02', 'FILE-01'].find((s) => s !== server) ?? 'DC-01';
      const otherDate = SERVER_EVENTS.map((e) => e.time.slice(0, 10)).find((d) => d !== date) ?? SCENARIO_DATE;
      const combos: [string, string][] = [
        [server, date],
        [otherServer, date],
        [server, otherDate],
      ];
      const rotated = combos.map((_, i) => combos[(i + drill.seed) % combos.length]!);
      return { options: rotated.map(([s, d]) => ({ id: `${s}|${d}`, label: `${s} · ${d}` })), answerOf: (id) => ({ fields: { serverId: id.split('|')[0] ?? '', date: id.split('|')[1] ?? '' } }) };
    }
  }
}

function fromDrill(kind: DrillKind, seed: number): Def {
  const drill = drillFromSeed(kind, seed);
  const { options, answerOf } = drillOptions(drill);
  const exp = drillExpected(drill);
  const heroKind = HERO_OF_DRILL[kind];
  const hero: KataHero = heroKind === 'server-manager' ? CONSOLE('server-manager') : LAB(heroKind, { fixtureSeed: drill.fixtureSeed, date: drill.date });
  const why = exp.explanation.split(/(?<=\.)\s+/)[0] ?? exp.explanation;
  if (drill.answerShape === 'multi') {
    const correct = [...(exp.multi ?? [])].sort();
    const fixture = fixtureVariant(drill.fixtureSeed);
    const otherDate = drill.date === SCENARIO_DATE ? EARLIER_SCENARIO_DATE : SCENARIO_DATE;
    const gradeMulti = (picked: readonly string[]): { ok: boolean; miss?: Miss } => {
      const g = gradeDrill(drill, { choices: picked }, { assisted: false });
      if (g.outcome !== 'missed') return { ok: true };
      if (g.misconception) return { ok: false, miss: m(g.misconception, DRILL_MISS[g.misconception] ?? 'Not quite.') };
      if (kind === 'service-to-device') {
        const svc = fixture.services.find((x) => x.id === drill.entryPoint.id);
        const then = new Set((svc?.guestIds ?? []).map((gid) => objectsAt(fixture, otherDate).placementOf(gid)?.hostId).filter((h): h is string => h !== undefined));
        if (picked.length > 0 && picked.every((p) => correct.includes(p))) return { ok: false, miss: m('one-component-only', 'The service has guests on more than one host: pick every one.') };
        if (picked.length === then.size && picked.every((p) => then.has(p))) return { ok: false, miss: m('other-inventory-date', DRILL_MISS['other-inventory-date']!) };
        return { ok: false, miss: m('wrong-host', 'Follow service → guest → host for that date.') };
      }
      return { ok: false, miss: m('wrong-service', 'A service is affected only if one of its parts is on this device.') };
    };
    const wrongHost = options.find((o) => !correct.includes(o.id))?.id;
    const typicalMiss = correct.length > 1 ? correct.slice(0, 1) : wrongHost ? [wrongHost] : [];
    return {
      id: drill.id,
      moduleId: drill.moduleId,
      skillId: drill.skillIds[0] ?? 'infra.locate.service-host',
      goal: shortDrillGoal(drill),
      hero,
      options,
      correct,
      multi: true,
      look: LOOK_OF_DRILL[kind],
      why,
      gradeMulti,
      typicalMiss,
    };
  }
  const withMiss: Opt[] = options.map((o) => {
    const miss = drillMiss(drill, answerOf(o.id));
    return miss ? { ...o, miss } : o;
  });
  const correct = withMiss.filter((o) => !o.miss).map((o) => o.id);
  return { id: drill.id, moduleId: drill.moduleId, skillId: drill.skillIds[0] ?? 'infra.rack.read-unit', goal: shortDrillGoal(drill), hero, options: withMiss, correct, look: LOOK_OF_DRILL[kind], why };
}

// ---------------------------------------------------------------------------
// Mission tasks (modules I10, I12)

const CONCLUSION_SHORT: Readonly<Record<Conclusion, string>> = {
  'cannot-confirm': 'I cannot confirm a restore test in the period',
  'confirmed-tested': 'A successful restore test is documented',
  'restore-failed': 'The documented restore test failed',
  'never-attempted': 'A restore was never attempted',
  'no-finding': 'No finding: this machine is out of scope',
};

const MISSION_MISS: Readonly<Record<string, string>> = {
  'backup-equals-restore': 'A backup job or a snapshot is not a restore test.',
  'exceeded-evidence': 'The records do not show that: stay within what they say.',
  'wrong-machine-report': 'That restore report is about another machine.',
  'expired-report-accepted': 'That report is older than the 90-day period.',
  'failed-test-ignored': 'The test in the period is documented as failed.',
  'scope-ignored': 'The scope statement excludes this machine from the criterion.',
  'overlooked-report': 'A valid report is in the register: read its date and outcome.',
};

function fromMission(mission: Mission, id: string, moduleId: string, skillId: string, goal: string): Def {
  const model = modelAnswer(mission);
  const options: Opt[] = (Object.keys(CONCLUSION_SHORT) as Conclusion[]).map((c) => {
    if (c === model.conclusion) return opt(c, CONCLUSION_SHORT[c]);
    const g = gradeMission(mission, { attachedEvidence: model.decisiveEvidence, conclusion: c }, { assisted: false });
    // "Confirmed" on an expired report: name the date, not the other machine's report that also sits in the register.
    const code = c === 'confirmed-tested' && hasExpiredReport(mission) ? 'expired-report-accepted' : (g.details.misconception ?? 'exceeded-evidence');
    return opt(c, CONCLUSION_SHORT[c], m(code, MISSION_MISS[code] ?? MISSION_MISS['exceeded-evidence']!));
  });
  const decisive = model.decisiveEvidence.join(', ');
  return {
    id,
    moduleId,
    skillId,
    goal,
    hero: LAB('evidence', { date: mission.scope.assessmentDate, evidence: mission.evidence }),
    options,
    correct: [model.conclusion],
    look: `Read each record's kind, subject, date and outcome. Decisive: ${decisive}.`,
    why: model.limitation,
  };
}

function hasExpiredReport(mission: Mission): boolean {
  const { guestId, assessmentDate, periodDays } = mission.scope;
  return mission.evidence.some((e) => e.kind === 'restore-report' && e.subjectIds.includes(guestId) && daysBetween(e.date, assessmentDate) > periodDays);
}

const missionTitle = (mi: Mission): string => `Has ${mi.scope.guestId}'s restore been tested in the last 90 days?`;

// ---------------------------------------------------------------------------
// Authored tasks

function task(d: Omit<Def, 'correct'> & { correct: string | readonly string[] }): Def {
  return { ...d, correct: typeof d.correct === 'string' ? [d.correct] : d.correct };
}

const I02: Def[] = [
  task({
    id: 'infra-i02-follow-port-a', moduleId: 'I02', skillId: 'infra.cabling.follow-port', hero: LAB('rack'),
    goal: 'WS-01 is cabled to PP-01 R2. Which switch port does it reach?',
    options: [opt('sw9', 'SW-01 port 9 (via PP-01 F2)'), opt('pp', 'PP-01 is the end point', m('panel-is-endpoint', 'A patch panel only passes the cable through: follow F2 onwards.')), opt('sw8', 'SW-01 port 8', m('wrong-panel-port', 'Port 8 goes to PP-01 F1, not F2.'))],
    correct: 'sw9', look: 'Rear side: PP-01 R2 → front F2 → cable to the switch.', why: 'R2 and F2 are the two sides of one panel position; F2 is cabled to SW-01 port 9.',
  }),
  task({
    id: 'infra-i02-follow-port-b', moduleId: 'I02', skillId: 'infra.cabling.follow-port', hero: LAB('rack'),
    goal: 'Which device is at the far end of SW-01 port 7?',
    options: [opt('nas', 'NAS-01 eth0'), opt('pp', 'PP-01 (patch panel)', m('panel-is-endpoint', 'Port 7 goes straight to NAS-01; no panel on this path.')), opt('hv02', 'HV-02 vmnic1', m('wrong-switch-port', 'HV-02 vmnic1 is on port 6.'))],
    correct: 'nas', look: 'Select SW-01 and read the cable list for port 7.', why: 'The cabling sheet records SW-01 port 7 ↔ NAS-01 eth0.',
  }),
  task({
    id: 'infra-i02-follow-port-c', moduleId: 'I02', skillId: 'infra.cabling.follow-port', hero: LAB('rack'),
    goal: 'Which of these is passive: it only passes cables through?',
    options: [opt('pp', 'PP-01, the patch panel'), opt('sw', 'SW-01, the switch', m('switch-is-passive', 'A switch is active: it forwards traffic and carries VLANs.')), opt('gw', 'GW-01, the gateway', m('switch-is-passive', 'A gateway is active: it routes and filters between segments.'))],
    correct: 'pp', look: 'Select each device: the inspector gives its purpose.', why: 'A patch panel terminates cables; it has no power and no configuration.',
  }),
  task({
    id: 'infra-i02-missing-label-a', moduleId: 'I02', skillId: 'infra.cabling.missing-label', hero: LAB('rack'),
    goal: 'Where does PP-01 R1 lead?',
    options: [opt('flag', 'Not documented: flag it, do not guess'), opt('ws', 'WS-01, like R2', m('guessed-destination', 'R2 going to WS-01 says nothing about R1: flag the gap.')), opt('sw8', 'SW-01 port 8', m('guessed-destination', 'Port 8 reaches the front F1; R1\'s far end is not on the sheet.'))],
    correct: 'flag', look: 'Rear side: select PP-01 and read R1 in the cable list.', why: 'The sheet says the far end of R1 is not documented: that is a finding.',
  }),
  task({
    id: 'infra-i02-missing-label-b', moduleId: 'I02', skillId: 'infra.cabling.missing-label', hero: LAB('rack'),
    goal: 'SW-01 port 8 has no label. What do you record?',
    options: [opt('flag', 'Cable to PP-01 F1; label missing: flag it'), opt('ws', 'It is WS-01\'s port', m('guessed-destination', 'WS-01 is on port 9; never fill a missing label from memory.')), opt('none', 'Nothing: no label means no cable', m('missing-label-means-no-cable', 'The cable is recorded; only its label is missing.'))],
    correct: 'flag', look: 'Select SW-01: compare port 8 with port 9.', why: 'The link is recorded but unlabelled: report the missing label as it is.',
  }),
  task({
    id: 'infra-i02-missing-label-c', moduleId: 'I02', skillId: 'infra.cabling.missing-label', hero: LAB('rack'),
    goal: 'GW-01 wan is marked "Upstream". Where does it go?',
    options: [opt('scope', 'Outside the lab scope: not documented here'), opt('sw1', 'SW-01 port 1', m('guessed-destination', 'SW-01 port 1 is GW-01 lan1, a different port.')), opt('internet', 'The internet', m('guessed-destination', 'The sheet only says Upstream, outside the scope: do not add more.'))],
    correct: 'scope', look: 'Rear side: select GW-01 and read the note on wan.', why: 'The sheet marks wan as outside the lab scope; nothing more is claimed.',
  }),
  task({
    id: 'infra-i02-power-a', moduleId: 'I02', skillId: 'infra.power.path', hero: LAB('rack'),
    goal: 'Which UPS outlet feeds HV-02?',
    options: [opt('out4', 'UPS-01 out4'), opt('out3', 'UPS-01 out3', m('wrong-outlet', 'out3 feeds HV-01.')), opt('sw', 'SW-01 port 5', m('network-as-power', 'Port 5 is a network cable; power comes from the UPS.'))],
    correct: 'out4', look: 'Rear side with power cables shown: select HV-02.', why: 'The cabling sheet records UPS-01 out4 ↔ HV-02 psu1.',
  }),
  task({
    id: 'infra-i02-power-b', moduleId: 'I02', skillId: 'infra.power.path', hero: LAB('rack'),
    goal: 'Does HV-01 have a second power supply on record?',
    options: [opt('one', 'No: one supply, one power path recorded'), opt('two', 'Yes: servers always have two', m('redundancy-assumed', 'Only psu1 is recorded: no redundancy is evidenced.')), opt('ups', 'Yes: the UPS counts as a second one', m('redundancy-assumed', 'The UPS is the single path that psu1 takes.'))],
    correct: 'one', look: 'Rear side: select HV-01 and count its power ports.', why: 'One supply cabled to one UPS outlet: no second path is on record.',
  }),
  task({
    id: 'infra-i02-power-c', moduleId: 'I02', skillId: 'infra.power.path', hero: LAB('rack'),
    goal: 'Which outlet powers the storage appliance NAS-01?',
    options: [opt('out5', 'UPS-01 out5'), opt('sw7', 'SW-01 port 7', m('network-as-power', 'Port 7 is NAS-01\'s network link, not its power.')), opt('out4', 'UPS-01 out4', m('wrong-outlet', 'out4 feeds HV-02.'))],
    correct: 'out5', look: 'Rear side: select NAS-01 and read its psu cable.', why: 'The sheet records UPS-01 out5 ↔ NAS-01 psu.',
  }),
];

const I03: Def[] = [
  task({
    id: 'infra-i03-adapter-port-a', moduleId: 'I03', skillId: 'infra.network.adapter-to-port', hero: LAB('network'),
    goal: 'FILE-01\'s adapter is on which port group and VLAN?',
    options: [opt('pg', 'PG-Server, VLAN 20, on HV-02'), opt('mgmt', 'Management Network, VLAN 10', m('vmkernel-as-guest', 'Management Network carries host traffic (VMkernel), not guests.')), opt('storage', 'PG-Storage, VLAN 30', m('vmkernel-as-guest', 'PG-Storage carries host NFS traffic, not guest traffic.'))],
    correct: 'pg', look: 'Select FILE-01: its adapter names the port group.', why: 'The vCenter export puts FILE-01\'s Network adapter 1 on PG-Server (VLAN 20).',
  }),
  task({
    id: 'infra-i03-adapter-port-b', moduleId: 'I03', skillId: 'infra.network.adapter-to-port', hero: LAB('network'),
    goal: 'Which SW-01 port carries WEB-01\'s guest traffic?',
    options: [opt('p3', 'Port 3 (HV-01 vmnic0, trunk 10,20)'), opt('p4', 'Port 4 (HV-01 vmnic1)', m('storage-uplink', 'vmnic1 is the storage uplink (VLAN 30 only).')), opt('p5', 'Port 5 (HV-02 vmnic0)', m('other-inventory-date', 'WEB-01 runs on HV-01, not HV-02.'))],
    correct: 'p3', look: 'WEB-01 → PG-Server → vSwitch0 → vmnic0 → switch port.', why: 'PG-Server sits on vSwitch0, whose uplink vmnic0 is cabled to SW-01 port 3.',
  }),
  task({
    id: 'infra-i03-adapter-port-c', moduleId: 'I03', skillId: 'infra.network.adapter-to-port', hero: LAB('network'),
    goal: 'VC-01\'s adapter is in which VLAN?',
    options: [opt('10', 'VLAN 10 (PG-Mgmt)'), opt('20', 'VLAN 20, like the other guests', m('same-vlan-assumed', 'VC-01 uses PG-Mgmt; read its own adapter.')), opt('30', 'VLAN 30 (storage)', m('vmkernel-as-guest', 'VLAN 30 carries the hosts\' storage traffic.'))],
    correct: '10', look: 'Select VC-01 and read its port group.', why: 'VC-01\'s adapter is on PG-Mgmt, VLAN 10, on HV-02.',
  }),
  task({
    id: 'infra-i03-reach-a', moduleId: 'I03', skillId: 'infra.network.reachability-unknown', hero: LAB('network'),
    goal: 'The zone diagram permits mgmt → server HTTPS. Does the portal answer?',
    options: [opt('unknown', 'Unknown: a permitted flow does not show the app answers'), opt('yes', 'Yes: the flow is permitted', m('reachability-assumed', 'Permitted is not tested: no record shows the portal answering.')), opt('no', 'No: different VLANs cannot talk', m('inferred-flow-from-vlan', 'The gateway joins the VLANs; the diagram permits the flow.'))],
    correct: 'unknown', look: 'Select GW-01: read the permitted flows, then ask what is not recorded.', why: 'The records stop at "permitted"; an answering service needs a test.',
  }),
  task({
    id: 'infra-i03-reach-b', moduleId: 'I03', skillId: 'infra.network.reachability-unknown', hero: LAB('network'),
    goal: 'Can a server-segment guest open a session to the mgmt segment?',
    options: [opt('none', 'None documented: do not assume it'), opt('yes', 'Yes: flows work both ways', m('reachability-assumed', 'The diagram lists server → mgmt as "none documented".')), opt('cable', 'Yes: both reach SW-01 by cable', m('inferred-vlan-from-cable', 'A shared switch says nothing about permitted flows.'))],
    correct: 'none', look: 'Select GW-01 and read server → mgmt.', why: 'The zone diagram documents no server → mgmt flow.',
  }),
  task({
    id: 'infra-i03-reach-c', moduleId: 'I03', skillId: 'infra.network.reachability-unknown', hero: LAB('network'),
    goal: 'Do these records prove users can open FILE-01\'s share?',
    options: [opt('no', 'No: cable, VLAN and flow do not show the service works'), opt('yes', 'Yes: FILE-01 is cabled and on VLAN 20', m('reachability-assumed', 'Connectivity records are not a test of the share.')), opt('dns', 'Yes, if DNS resolves file-01', m('reachability-assumed', 'A name resolving is still not the share answering.'))],
    correct: 'no', look: 'List what each record says; none of them is a test.', why: 'Only a test or a log of access would show the share answering.',
  }),
];

const I05: Def[] = [
  task({
    id: 'infra-i05-roles-a', moduleId: 'I05', skillId: 'infra.winserver.roles', hero: CONSOLE('server-manager'),
    goal: 'Which servers hold the AD DS role?',
    options: [opt('dcs', 'DC-01 and DC-02'), opt('file', 'FILE-01', m('role-from-name', 'FILE-01\'s role is File Services; read the Roles column.')), opt('hv', 'HV-01 and HV-02', m('host-has-guest-roles', 'The hosts run ESXi; the role is on guests.'))],
    correct: 'dcs', look: 'All Servers: read the Roles column.', why: 'AD DS is listed on DC-01 and DC-02 only.',
  }),
  task({
    id: 'infra-i05-roles-b', moduleId: 'I05', skillId: 'infra.winserver.roles', hero: CONSOLE('server-manager'),
    goal: 'Which role does FILE-01 run?',
    options: [opt('fs', 'File Services'), opt('adds', 'AD DS', m('role-from-name', 'Joined to the domain is not being a DC: read its roles.')), opt('dns', 'DNS', m('role-from-name', 'DNS is a role on DC-01 and DC-02.'))],
    correct: 'fs', look: 'All Servers: find FILE-01 and read Roles.', why: 'Server Manager lists File Services as FILE-01\'s role.',
  }),
  task({
    id: 'infra-i05-roles-c', moduleId: 'I05', skillId: 'infra.winserver.roles', hero: CONSOLE('server-manager'),
    goal: 'Which servers answer DNS queries for lab.example?',
    options: [opt('dcs', 'DC-01 and DC-02 (DNS role)'), opt('gw', 'GW-01, the gateway', m('gateway-is-dns', 'GW-01 routes between segments; DNS is a server role here.')), opt('file', 'FILE-01', m('role-from-name', 'FILE-01 has no DNS role.'))],
    correct: 'dcs', look: 'All Servers: which rows list DNS?', why: 'DNS is a role on both domain controllers.',
  }),
];

const I06: Def[] = [
  task({
    id: 'infra-i06-ou-group-a', moduleId: 'I06', skillId: 'infra.ad.ou-vs-group', hero: DIR,
    goal: 'helpdesk-01 sits in OU IT. What gives it access to Reports?',
    options: [opt('group', 'GG-Helpdesk, nested in DL-Reports-Read'), opt('ou', 'Its OU, IT', m('ou-grants-access', 'An OU is a container; access comes from groups.')), opt('none', 'Nothing: it has no access', m('nesting-ignored', 'Follow Member Of: GG-Helpdesk is in DL-Reports-Read.'))],
    correct: 'group', look: 'Open helpdesk-01 › Member Of, then open GG-Helpdesk.', why: 'helpdesk-01 → GG-Helpdesk → DL-Reports-Read, which is on the access list.',
  }),
  task({
    id: 'infra-i06-ou-group-b', moduleId: 'I06', skillId: 'infra.ad.ou-vs-group', hero: DIR,
    goal: 'admin-ops is moved into OU Staff. Does that change its access?',
    options: [opt('no', 'No: moving between OUs changes no group'), opt('read', 'Yes: it now reads Reports like Staff', m('ou-grants-access', 'Staff users read Reports through GG-Staff, not the OU.')), opt('lose', 'Yes: it loses Modify', m('ou-grants-access', 'Modify comes from GG-Ops, which the move leaves untouched.'))],
    correct: 'no', look: 'Open admin-ops › Member Of: is any group tied to an OU?', why: 'Memberships stay the same when an object moves to another OU.',
  }),
  task({
    id: 'infra-i06-ou-group-c', moduleId: 'I06', skillId: 'infra.ad.ou-vs-group', hero: DIR,
    goal: 'Where do you read which groups `user` belongs to?',
    options: [opt('memberof', 'Its Member Of tab'), opt('ou', 'The OU it sits in (Staff)', m('ou-is-membership', 'The OU is its place, not its groups.')), opt('general', 'Its description', m('ou-is-membership', 'Descriptions are free text, not memberships.'))],
    correct: 'memberof', look: 'Open Staff › user, then try each tab.', why: 'Member Of lists the groups; the OU only places the account.',
  }),
  task({
    id: 'infra-i06-effective-a', moduleId: 'I06', skillId: 'infra.ad.effective-access', hero: DIR,
    goal: 'Can `user` read the Reports share?',
    options: [opt('read', 'Yes: user → GG-Staff → DL-Reports-Read'), opt('no', 'No: user is not on the access list', m('nesting-ignored', 'The list names groups: follow Member Of upwards.')), opt('modify', 'Yes, and modify too', m('rights-overstated', 'GG-Staff reaches DL-Reports-Read: Read only.'))],
    correct: 'read', look: 'Open user › Member Of, then GG-Staff › Member Of.', why: 'Nested membership reaches DL-Reports-Read, which has Read.',
  }),
  task({
    id: 'infra-i06-effective-b', moduleId: 'I06', skillId: 'infra.ad.effective-access', hero: DIR,
    goal: 'Can helpdesk-01 modify files in Reports?',
    options: [opt('read', 'No: read only, via GG-Helpdesk'), opt('yes', 'Yes: help desk accounts can modify', m('role-name-assumed', 'A name grants nothing: follow its groups to the list.')), opt('none', 'No access at all', m('nesting-ignored', 'GG-Helpdesk is nested in DL-Reports-Read.'))],
    correct: 'read', look: 'Follow helpdesk-01 › Member Of to the access list.', why: 'helpdesk-01 reaches DL-Reports-Read only: Read, not Modify.',
  }),
  task({
    id: 'infra-i06-effective-c', moduleId: 'I06', skillId: 'infra.ad.effective-access', hero: DIR,
    goal: 'Through which group does admin-ops get Modify on Reports?',
    options: [opt('ops', 'GG-Ops, nested in DL-Reports-Modify'), opt('read', 'DL-Reports-Read', m('wrong-group', 'admin-ops is not in DL-Reports-Read; follow GG-Ops.')), opt('ou', 'Its OU, IT', m('ou-grants-access', 'An OU grants nothing on a share.'))],
    correct: 'ops', look: 'Open admin-ops › Member Of, then GG-Ops › Member Of.', why: 'admin-ops → GG-Ops → DL-Reports-Modify (Modify on the list).',
  }),
  task({
    id: 'infra-i06-dc-a', moduleId: 'I06', skillId: 'infra.ad.dc-vs-fileserver', hero: DIR,
    goal: 'Which computers are domain controllers?',
    options: [opt('both', 'DC-01 and DC-02'), opt('one', 'DC-01 only', m('second-dc-missed', 'Open Domain Controllers: there are two.')), opt('all', 'DC-01, DC-02 and FILE-01', m('joined-means-dc', 'FILE-01 is joined, but it is a member server.'))],
    correct: 'both', look: 'Open the Domain Controllers OU.', why: 'DC-01 and DC-02 hold AD DS; FILE-01 is a member server.',
  }),
  task({
    id: 'infra-i06-dc-b', moduleId: 'I06', skillId: 'infra.ad.dc-vs-fileserver', hero: DIR,
    goal: 'Which machine holds the Reports share?',
    options: [opt('file', 'FILE-01, a member server'), opt('dc', 'DC-01, the domain controller', m('share-on-dc', 'The DC keeps the accounts; the share is on FILE-01.')), opt('domain', 'The domain itself', m('share-on-dc', 'A share lives on one server: \\\\FILE-01\\Reports.'))],
    correct: 'file', look: 'Open the Reports share: its path names the server.', why: 'The path \\\\FILE-01\\Reports names FILE-01, a member server.',
  }),
  task({
    id: 'infra-i06-dc-c', moduleId: 'I06', skillId: 'infra.ad.dc-vs-fileserver', hero: DIR,
    goal: 'FILE-01 is joined to lab.example. Is it a domain controller?',
    options: [opt('no', 'No: it is a member server'), opt('yes', 'Yes: every joined server is a DC', m('joined-means-dc', 'Joining makes it a member; only AD DS makes a DC.')), opt('maybe', 'Yes, because it holds a share', m('share-on-dc', 'A share is file services, not AD DS.'))],
    correct: 'no', look: 'Open Servers › FILE-01: read its role.', why: 'FILE-01 sits in Servers and is listed as a member server.',
  }),
  task({
    id: 'infra-i06-disabled-a', moduleId: 'I06', skillId: 'infra.ad.disabled-vs-deleted', hero: DIR,
    goal: 'temp-contractor is in OU Disabled. Does the account still exist?',
    options: [opt('yes', 'Yes: it is disabled, not deleted'), opt('no', 'No: it was deleted', m('disabled-means-deleted', 'It is still listed: disabled accounts remain.')), opt('ou', 'Only as an OU entry', m('ou-is-membership', 'It is a full user object, just switched off.'))],
    correct: 'yes', look: 'Open Disabled › temp-contractor › Account.', why: 'The object exists with "Account is disabled" set.',
  }),
  task({
    id: 'infra-i06-disabled-b', moduleId: 'I06', skillId: 'infra.ad.disabled-vs-deleted', hero: DIR,
    goal: 'Can temp-contractor sign in and open Reports today?',
    options: [opt('no', 'No: the account is disabled'), opt('yes', 'Yes: it is still in GG-Staff', m('membership-overrides-disabled', 'Groups stay, but a disabled account cannot sign in.')), opt('read', 'Yes, read only', m('membership-overrides-disabled', 'No sign-in means no use of any right.'))],
    correct: 'no', look: 'Open temp-contractor › Account, then › Member Of.', why: 'It keeps GG-Staff, but a disabled account cannot sign in.',
  }),
  task({
    id: 'infra-i06-disabled-c', moduleId: 'I06', skillId: 'infra.ad.disabled-vs-deleted', hero: DIR,
    goal: 'If temp-contractor is enabled again, what access comes back?',
    options: [opt('read', 'Read on Reports: its groups were kept'), opt('none', 'None: groups are cleared on disable', m('disabled-means-deleted', 'Disabling keeps memberships; Member Of still lists GG-Staff.')), opt('modify', 'Modify on Reports', m('rights-overstated', 'GG-Staff reaches DL-Reports-Read: Read only.'))],
    correct: 'read', look: 'Open temp-contractor › Member Of and follow GG-Staff.', why: 'Its membership of GG-Staff was kept, so Read returns.',
  }),
  task({
    id: 'infra-i06-group-type-a', moduleId: 'I06', skillId: 'infra.ad.security-vs-distribution', hero: DIR,
    goal: 'All-Staff-Mail: security or distribution group?',
    options: [opt('dist', 'Distribution'), opt('sec', 'Security', m('distribution-grants-access', 'Its General tab says Distribution.'))],
    correct: 'dist', look: 'Open Groups › All-Staff-Mail › General.', why: 'All-Staff-Mail is a distribution group: a mailing list.',
  }),
  task({
    id: 'infra-i06-group-type-b', moduleId: 'I06', skillId: 'infra.ad.security-vs-distribution', hero: DIR,
    goal: 'Can All-Staff-Mail be used to grant access to Reports?',
    options: [opt('no', 'No: distribution groups cannot be on access lists'), opt('yes', 'Yes: any group can', m('distribution-grants-access', 'Only security groups can be listed on an access list.')), opt('univ', 'Yes, because it is Universal', m('scope-is-type', 'Scope (Universal) is not type (Distribution).'))],
    correct: 'no', look: 'Compare All-Staff-Mail\'s type with the groups on the list.', why: 'Distribution groups are not security-enabled, so no access list can name them.',
  }),
  task({
    id: 'infra-i06-group-type-c', moduleId: 'I06', skillId: 'infra.ad.security-vs-distribution', hero: DIR,
    goal: '`user` is in All-Staff-Mail and GG-Staff. Which gives Reports access?',
    options: [opt('gg', 'GG-Staff (security)'), opt('mail', 'All-Staff-Mail', m('distribution-grants-access', 'A distribution group grants no access.')), opt('both', 'Both of them', m('distribution-grants-access', 'Only the security group can reach the list.'))],
    correct: 'gg', look: 'Open user › Member Of and check each group\'s type.', why: 'GG-Staff is a security group nested in DL-Reports-Read.',
  }),
];

const NS = CONSOLE('name-services');
const I07: Def[] = [
  task({
    id: 'infra-i07-dns-dhcp-a', moduleId: 'I07', skillId: 'infra.netsvc.dns-vs-dhcp', hero: NS,
    goal: 'Which record tells you file-01\'s address?',
    options: [opt('a', 'DNS: Host (A) file-01 → 198.51.100.21'), opt('lease', 'A DHCP lease', m('dhcp-resolves-names', 'Servers have fixed addresses; DNS holds the name.')), opt('gpo', 'A GPO link', m('policy-is-network', 'GPOs set configuration, not addresses.'))],
    correct: 'a', look: 'DNS Manager: find the file-01 row.', why: 'Name resolution: the A record maps file-01 to its address.',
  }),
  task({
    id: 'infra-i07-dns-dhcp-b', moduleId: 'I07', skillId: 'infra.netsvc.dns-vs-dhcp', hero: NS,
    goal: 'WS-01 has 192.0.2.120. Which service assigned it?',
    options: [opt('dhcp', 'DHCP: a lease in the Management scope'), opt('dns', 'DNS: the ws-01 A record', m('dns-assigns-addresses', 'DNS records a name; the lease shows who assigned it.')), opt('gw', 'GW-01', m('dns-assigns-addresses', 'The gateway routes; the DHCP lease is the record.'))],
    correct: 'dhcp', look: 'DHCP: read the Address Leases.', why: 'The DHCP lease for 192.0.2.120 names ws-01.lab.example.',
  }),
  task({
    id: 'infra-i07-dns-dhcp-c', moduleId: 'I07', skillId: 'infra.netsvc.dns-vs-dhcp', hero: NS,
    goal: 'portal.lab.example resolves through which record?',
    options: [opt('cname', 'An alias (CNAME) to web-01, then its A record'), opt('a', 'Its own A record', m('record-type-confused', 'Read the Type column: portal is an alias.')), opt('lease', 'A DHCP reservation', m('dhcp-resolves-names', 'DHCP assigns addresses; it does not resolve names.'))],
    correct: 'cname', look: 'DNS Manager: read the Type of portal.', why: 'portal is a CNAME to web-01.lab.example, which has the A record.',
  }),
  task({
    id: 'infra-i07-scope-a', moduleId: 'I07', skillId: 'infra.policy.scope', hero: NS,
    goal: 'Which OU is "Server baseline" linked to?',
    options: [opt('servers', 'Servers'), opt('domain', 'The whole domain', m('domain-wide-assumed', 'Read Linked to: it names one OU.')), opt('dc', 'Domain Controllers', m('domain-wide-assumed', 'The DCs sit in another OU.'))],
    correct: 'servers', look: 'Group Policy Management: read Linked to.', why: 'Server baseline is linked to lab.example/Servers.',
  }),
  task({
    id: 'infra-i07-scope-b', moduleId: 'I07', skillId: 'infra.policy.scope', hero: NS,
    goal: 'Is FILE-01 in scope of "Workstation lock screen"?',
    options: [opt('no', 'No: FILE-01 sits in OU Servers'), opt('yes', 'Yes: every computer in lab.example', m('domain-wide-assumed', 'The GPO is linked to Workstations only.')), opt('enabled', 'Yes: the GPO is enabled', m('link-is-proof', 'Enabled says nothing about which OU it targets.'))],
    correct: 'no', look: 'Read where the GPO is linked, then where FILE-01 sits.', why: 'The link targets Workstations; FILE-01 is in Servers.',
  }),
  task({
    id: 'infra-i07-scope-c', moduleId: 'I07', skillId: 'infra.policy.scope', hero: NS,
    goal: 'Which accounts does "Staff drive map" target?',
    options: [opt('ou', 'Users in OU Staff'), opt('group', 'Members of GG-Staff, wherever they sit', m('link-is-group', 'A link targets an OU, not a group\'s members.')), opt('all', 'Every user of the domain', m('domain-wide-assumed', 'It is linked to Staff only.'))],
    correct: 'ou', look: 'Read Linked to and Settings for Staff drive map.', why: 'A user-settings GPO linked to Staff targets the users in that OU.',
  }),
  task({
    id: 'infra-i07-applied-a', moduleId: 'I07', skillId: 'infra.policy.applied-evidence', hero: NS,
    goal: '"Workstation lock screen" is linked. Is that proof it applied on WS-01?',
    options: [opt('no', 'No: a link is scope, not a result'), opt('yes', 'Yes: linked and enabled means applied', m('link-is-proof', 'Only a result from WS-01 shows what applied.'))],
    correct: 'no', look: 'Look for any record that comes from WS-01 itself.', why: 'The console shows configuration; no result from WS-01 is supplied.',
  }),
  task({
    id: 'infra-i07-applied-b', moduleId: 'I07', skillId: 'infra.policy.applied-evidence', hero: NS,
    goal: 'Which record would show the policy applied on WS-01?',
    options: [opt('rsop', 'A dated gpresult report from WS-01'), opt('status', 'The GPO Status column', m('link-is-proof', '"Enabled" describes the GPO, not WS-01.')), opt('dns', 'The ws-01 DNS record', m('policy-is-network', 'A name record says nothing about policy.'))],
    correct: 'rsop', look: 'Ask: which record would be produced by WS-01?', why: 'gpresult reports the Resultant Set of Policy of that machine.',
  }),
  task({
    id: 'infra-i07-applied-c', moduleId: 'I07', skillId: 'infra.policy.applied-evidence', hero: NS,
    goal: 'No result report from WS-01 is supplied. What do you conclude?',
    options: [opt('cannot', 'I cannot confirm the policy applied'), opt('failed', 'The policy failed', m('absence-is-failure', 'No record is not proof of failure.')), opt('applied', 'The policy applied', m('link-is-proof', 'The link alone does not show it applied.'))],
    correct: 'cannot', look: 'List what is supplied and what is missing.', why: 'Without a result from WS-01, the honest answer is "cannot confirm".',
  }),
];

const I09: Def[] = [
  task({
    id: 'infra-i09-datastore-a', moduleId: 'I09', skillId: 'infra.storage.disk-to-datastore', hero: CONSOLE('vcenter'),
    goal: 'FILE-01\'s virtual disks sit on which datastore?',
    options: [opt('ds', 'DS-01'), opt('hv', 'HV-02', m('datastore-is-host', 'HV-02 runs FILE-01; its disks are on a datastore.')), opt('nas', 'NAS-01', m('device-is-datastore', 'NAS-01 is the device behind the datastore.'))],
    correct: 'ds', look: 'Hosts and Clusters › FILE-01: read Datastore.', why: 'vCenter lists DS-01 as FILE-01\'s datastore.',
  }),
  task({
    id: 'infra-i09-datastore-b', moduleId: 'I09', skillId: 'infra.storage.disk-to-datastore', hero: CONSOLE('vcenter'),
    goal: 'Which device backs datastore DS-01?',
    options: [opt('nas', 'NAS-01, over NFS'), opt('hv', 'HV-02', m('datastore-is-host', 'Hosts mount DS-01; NAS-01 serves it.')), opt('sw', 'SW-01', m('network-is-storage', 'The switch carries NFS traffic; it stores nothing.'))],
    correct: 'nas', look: 'Storage › DS-01: read Backed by.', why: 'DS-01 is an NFS datastore backed by NAS-01.',
  }),
  task({
    id: 'infra-i09-datastore-c', moduleId: 'I09', skillId: 'infra.storage.disk-to-datastore', hero: CONSOLE('vcenter'),
    goal: 'The Reports share is served by which machine?',
    options: [opt('file', 'FILE-01 (disks on DS-01, on NAS-01)'), opt('nas', 'NAS-01', m('share-on-storage', 'NAS-01 holds FILE-01\'s disks; FILE-01 serves the share.')), opt('dc', 'DC-01', m('share-on-dc', 'The share path names FILE-01.'))],
    correct: 'file', look: 'Follow FILE-01: guest → datastore → device.', why: 'FILE-01 serves the share; NAS-01 only stores its virtual disks.',
  }),
  task({
    id: 'infra-i09-permissions-a', moduleId: 'I09', skillId: 'infra.storage.permission-summary', hero: SHARE,
    goal: 'Per the summary, who may modify files in Reports?',
    options: [opt('dl', 'Members of DL-Reports-Modify'), opt('staff', 'Everyone in GG-Staff', m('rights-overstated', 'GG-Staff reaches DL-Reports-Read: Read only.')), opt('svc', 'svc-backup', m('rights-overstated', 'svc-backup is in DL-Reports-Read: Read only.'))],
    correct: 'dl', look: 'Read the Security tab of the share.', why: 'DL-Reports-Modify is the entry with Modify (FILE-01 Administrators have Full control).',
  }),
  task({
    id: 'infra-i09-permissions-b', moduleId: 'I09', skillId: 'infra.storage.permission-summary', hero: SHARE,
    goal: 'Does this summary cover the subfolders of Reports?',
    options: [opt('no', 'No: top-level folder only, say so'), opt('yes', 'Yes: subfolders inherit it', m('sample-is-complete', 'Subfolders may have their own entries; the summary says so.'))],
    correct: 'no', look: 'Read the limits listed under the summary.', why: 'The summary covers the top-level folder only: state that limit.',
  }),
  task({
    id: 'infra-i09-permissions-c', moduleId: 'I09', skillId: 'infra.storage.permission-summary', hero: SHARE,
    goal: 'svc-backup may read Reports. Does that show the backup ran?',
    options: [opt('no', 'No: a permission is not an activity'), opt('yes', 'Yes: it can read, so it backed up', m('permission-is-activity', 'Who may read is not who did: look for a job record.'))],
    correct: 'no', look: 'Read the last limit under the summary.', why: 'A permission says who may open the folder, not who did.',
  }),
];

const I11_DATES = [SCENARIO_DATE, EARLIER_SCENARIO_DATE] as const;
const I11: Def[] = [
  task({
    id: 'infra-i11-placement-a', moduleId: 'I11', skillId: 'infra.continuity.placement-change', hero: LAB('virtualisation', { dates: I11_DATES }),
    goal: 'Where did FILE-01 run on 2025-03-01 and on 2025-06-15?',
    options: [opt('moved', 'HV-01 in March, HV-02 in June'), opt('hv02', 'HV-02 both times', m('placement-is-permanent', 'Switch the date: the March inventory says HV-01.')), opt('hv01', 'HV-01 both times', m('placement-is-permanent', 'Switch the date: the June inventory says HV-02.'))],
    correct: 'moved', look: 'Select FILE-01, then switch the inventory date.', why: 'The two dated inventories place FILE-01 on different hosts.',
  }),
  task({
    id: 'infra-i11-placement-b', moduleId: 'I11', skillId: 'infra.continuity.placement-change', hero: LAB('virtualisation', { dates: I11_DATES }),
    goal: 'Why can a guest\'s host differ between two inventories?',
    options: [opt('moved', 'Guests can move between hosts; each inventory is dated'), opt('wrong', 'One inventory must be wrong', m('inventory-conflict', 'Both can be right: each is true at its own date.')), opt('cable', 'The rack was recabled', m('physical-change-assumed', 'Guests move in software; no cable change is recorded.'))],
    correct: 'moved', look: 'Compare the two dates for FILE-01 and for DC-01.', why: 'Placement is a dated claim: a guest can be migrated to another host.',
  }),
  task({
    id: 'infra-i11-placement-c', moduleId: 'I11', skillId: 'infra.continuity.placement-change', hero: LAB('virtualisation', { dates: I11_DATES }),
    goal: 'On 2025-03-01, which guests shared HV-01 with DC-01?',
    options: [opt('both', 'WEB-01 and FILE-01'), opt('web', 'WEB-01 only', m('other-inventory-date', 'That is June; in March FILE-01 was on HV-01 too.')), opt('vc', 'FILE-01 and VC-01', m('other-inventory-date', 'VC-01 was on HV-02 in both inventories.'))],
    correct: 'both', look: 'Switch to 1 March 2025 and select HV-01.', why: 'The March inventory places DC-01, WEB-01 and FILE-01 on HV-01.',
  }),
  task({
    id: 'infra-i11-dependency-a', moduleId: 'I11', skillId: 'infra.continuity.logical-dependency', hero: LAB('services'),
    goal: 'FILE-01 relies on which service to authenticate share access?',
    options: [opt('dir', 'SVC-DIR, directory and name resolution'), opt('mgmt', 'SVC-MGMT', m('dependency-is-hosting', 'VC-01 manages the hosts; it does not authenticate users.')), opt('portal', 'SVC-PORTAL', m('dependency-is-hosting', 'No dependency on the portal is recorded.'))],
    correct: 'dir', look: 'Select FILE-01: read its application dependencies.', why: 'The service catalogue records FILE-01 → SVC-DIR for authentication.',
  }),
  task({
    id: 'infra-i11-dependency-b', moduleId: 'I11', skillId: 'infra.continuity.logical-dependency', hero: LAB('services'),
    goal: 'Both DCs stop. Which services are affected through a dependency?',
    options: [opt('three', 'Files, portal and management'), opt('dir', 'Only the directory itself', m('dependency-ignored', 'WEB-01, FILE-01 and VC-01 all depend on SVC-DIR.')), opt('none', 'None: they run on other guests', m('dependency-is-hosting', 'A dependency holds wherever the guests run.'))],
    correct: 'three', look: 'Select SVC-DIR: who depends on it?', why: 'WEB-01, FILE-01 and VC-01 each record a dependency on SVC-DIR.',
  }),
  task({
    id: 'infra-i11-dependency-c', moduleId: 'I11', skillId: 'infra.continuity.logical-dependency', hero: LAB('services'),
    goal: 'Does WEB-01 depend on FILE-01?',
    options: [opt('no', 'No dependency is recorded'), opt('host', 'Yes: they shared HV-01 in March', m('co-location-is-dependency', 'Sharing a host is placement, not a dependency.')), opt('ds', 'Yes: both use DS-01', m('co-location-is-dependency', 'Sharing a datastore is not a recorded dependency.'))],
    correct: 'no', look: 'Select WEB-01: read its dependencies only.', why: 'WEB-01 records one dependency: SVC-DIR, for name resolution.',
  }),
];

const WORKED = MISSIONS[0] ?? missionFromSeed(0);
const I12: Def[] = [
  task({
    id: 'infra-i12-handover-a', moduleId: 'I12', skillId: 'infra.handover.parts', hero: LAB('evidence', { evidence: WORKED.evidence }),
    goal: 'Pick the limitation for the FILE-01 restore question.',
    options: [opt('register', 'The register claims no completeness'), opt('failed', 'The FILE-01 restore failed', m('exceeded-evidence', 'No record shows a failure: that would overreach.')), opt('backup', 'Backups succeed, so restores work', m('backup-equals-restore', 'A backup job is not a restore test.'))],
    correct: 'register', look: 'Read E05, the register statement.', why: 'E05 says the register makes no claim that every test was recorded.',
  }),
  task({
    id: 'infra-i12-handover-b', moduleId: 'I12', skillId: 'infra.handover.parts', hero: LAB('evidence', { evidence: WORKED.evidence }),
    goal: 'Pick the next action for the FILE-01 restore question.',
    options: [opt('ask', 'Ask the file team for a dated FILE-01 restore report'), opt('fail', 'Declare the control failed', m('exceeded-evidence', 'The records support "cannot confirm", not "failed".')), opt('all', 'Attach every record to be safe', m('more-findings-not-better', 'More records do not make a stronger conclusion.'))],
    correct: 'ask', look: 'What single record would settle the question?', why: 'A dated FILE-01 restore report is the missing evidence.',
  }),
  task({
    id: 'infra-i12-handover-c', moduleId: 'I12', skillId: 'infra.handover.parts', hero: LAB('evidence', { evidence: WORKED.evidence }),
    goal: 'Pick the opening line of the handover.',
    options: [opt('scoped', 'Scoped review: no FILE-01 restore test in the register'), opt('opinion', 'Audit opinion: FILE-01 is non-compliant', m('audit-opinion', 'This is a scoped review, not an audit opinion.')), opt('cert', 'Certified: backups verified', m('audit-opinion', 'Never award a certification from a scoped review.'))],
    correct: 'scoped', look: 'Re-read the reminders: scope first, then the finding.', why: 'Name the scope, then what the records show.',
  }),
  fromMission(missionFromSeed(6), 'infra-i12-changed-data-a', 'I12', 'infra.handover.changed-data', 'A record was added. Has FILE-01\'s restore been tested in 90 days?'),
  fromMission(missionFromSeed(7), 'infra-i12-changed-data-b', 'I12', 'infra.handover.changed-data', 'A record was added. Has FILE-01\'s restore been tested in 90 days?'),
  fromMission(missionFromSeed(8), 'infra-i12-changed-data-c', 'I12', 'infra.handover.changed-data', 'A record was added. Has FILE-01\'s restore been tested in 90 days?'),
];

const I10: Def[] = MISSIONS.map((mi) => fromMission(mi, mi.id, 'I10', mi.id.endsWith('-c') || mi.id.endsWith('-e') ? 'infra.evidence.scoped-conclusion' : 'infra.evidence.backup-vs-restore', missionTitle(mi)));

const DRILL_DEFS: Def[] = (['unit-lookup', 'device-height', 'server-vs-guest', 'locate-guest', 'esxi-vs-vcenter', 'claim-kind', 'event-to-server', 'service-to-device', 'device-to-services'] as const).flatMap((k) => [0, 1, 2].map((seed) => fromDrill(k, seed)));

const TERMINAL_DEFS: Def[] = INFRA_SCENARIOS.map((sc) => ({
  id: sc.id,
  moduleId: sc.moduleId,
  skillId: sc.skillId,
  goal: sc.goal,
  hero: { kind: 'terminal', scenarioId: sc.id },
  options: [],
  correct: [],
  look: sc.hints['linux-bash'][1],
  why: sc.commonConfusion?.text ?? sc.hints['linux-bash'][0],
}));

const ALL_DEFS: readonly Def[] = [...DRILL_DEFS, ...I02, ...I03, ...I05, ...I06, ...I07, ...TERMINAL_DEFS, ...I09, ...I10, ...I11, ...I12];
const BY_ID: ReadonlyMap<string, Def> = new Map(ALL_DEFS.map((d) => [d.id, d]));

function publicTask(d: Def): KataTask {
  const answer = d.options.filter((o) => d.correct.includes(o.id)).map((o) => o.label).join(' + ');
  const worked = d.hero.kind === 'terminal' ? (INFRA_SCENARIOS.find((s) => s.id === d.id)?.hints['linux-bash'][2] ?? '') : `Answer: ${answer}.`;
  return {
    id: d.id,
    moduleId: d.moduleId,
    skillId: d.skillId,
    goal: d.goal,
    hero: d.hero,
    choices: d.options.map((o) => ({ id: o.id, label: o.label })),
    multi: d.multi === true,
    hints: [SKILL_CONCEPTS[d.skillId] ?? d.why, d.look, worked],
    why: d.why,
  };
}

export const KATA_TASKS: readonly KataTask[] = ALL_DEFS.map(publicTask);
const TASK_BY_ID: ReadonlyMap<string, KataTask> = new Map(KATA_TASKS.map((t) => [t.id, t]));

export function kataTaskById(id: string): KataTask | undefined {
  return TASK_BY_ID.get(id);
}

/** The correct choice ids of a task (tests, "show the answer"). Empty for terminal tasks. */
export function taskAnswer(id: string): readonly string[] {
  return BY_ID.get(id)?.correct ?? [];
}

/**
 * Wrong picks that reveal a recognised misconception: pick → code. A pick is one choice id, or for
 * multi tasks the ids of a typical wrong selection joined with "+".
 */
export function taskMisconceptions(id: string): Readonly<Record<string, string>> {
  const d = BY_ID.get(id);
  const out: Record<string, string> = {};
  if (d?.gradeMulti && d.typicalMiss && d.typicalMiss.length > 0) {
    const code = d.gradeMulti(d.typicalMiss).miss?.code;
    if (code) out[d.typicalMiss.join('+')] = code;
    return out;
  }
  for (const o of d?.options ?? []) if (o.miss) out[o.id] = o.miss.code;
  return out;
}

/** Grade a pick. `skillId` lets a kata slot record the skill it practises (a mission serves two skills). */
export function gradeTask(id: string, picked: readonly string[], context: { assisted: boolean; skillId?: string }): TaskGrade {
  const d = BY_ID.get(id);
  const skillId = context.skillId ?? d?.skillId ?? 'infra.rack.read-unit';
  if (!d || d.hero.kind === 'terminal') return { skillId, outcome: 'missed', explanation: 'This task is graded by the terminal.', methodDemonstrated: false };
  const ok = (): TaskGrade => ({ skillId, outcome: context.assisted ? 'assisted' : 'success', explanation: d.why, methodDemonstrated: true });
  const miss = (mi: Miss | undefined): TaskGrade => {
    const g: TaskGrade = { skillId, outcome: 'missed', explanation: mi?.text ?? 'Not this one: read the screen again.', methodDemonstrated: false };
    if (mi) g.misconception = mi.code;
    return g;
  };
  if (d.gradeMulti) {
    const r = d.gradeMulti(picked);
    return r.ok ? ok() : miss(r.miss);
  }
  if (d.multi) {
    const a = new Set(picked);
    const b = new Set(d.correct);
    if (a.size === b.size && [...a].every((x) => b.has(x))) return ok();
    return miss(d.options.find((o) => a.has(o.id) && o.miss)?.miss);
  }
  const pick = picked[0];
  if (pick !== undefined && d.correct.includes(pick)) return ok();
  return miss(d.options.find((o) => o.id === pick)?.miss);
}

// ---------------------------------------------------------------------------
// Kata layout: one kata per module, slots of (skill, variants)

export interface KataSlot {
  readonly skillId: string;
  readonly taskIds: readonly string[];
}

const ids = (prefix: string, kinds: readonly string[]): string[] => kinds.map((k) => `${prefix}-${k}`);

export const KATA_LAYOUT: Readonly<Record<string, readonly KataSlot[]>> = {
  I01: [
    { skillId: 'infra.rack.read-unit', taskIds: [...ids('infra-i01-unit-lookup', ['a', 'b', 'c']), ...ids('infra-i01-device-height', ['a', 'b', 'c'])] },
    { skillId: 'infra.rack.server-vs-guest', taskIds: ids('infra-i01-server-vs-guest', ['a', 'b', 'c']) },
  ],
  I02: [
    { skillId: 'infra.cabling.follow-port', taskIds: ids('infra-i02-follow-port', ['a', 'b', 'c']) },
    { skillId: 'infra.cabling.missing-label', taskIds: ids('infra-i02-missing-label', ['a', 'b', 'c']) },
    { skillId: 'infra.power.path', taskIds: ids('infra-i02-power', ['a', 'b', 'c']) },
  ],
  I03: [
    { skillId: 'infra.network.cable-vlan-flow', taskIds: ids('infra-i03-claim-kind', ['a', 'b', 'c']) },
    { skillId: 'infra.network.adapter-to-port', taskIds: ids('infra-i03-adapter-port', ['a', 'b', 'c']) },
    { skillId: 'infra.network.reachability-unknown', taskIds: ids('infra-i03-reach', ['a', 'b', 'c']) },
  ],
  I04: [
    { skillId: 'infra.locate.service-host', taskIds: ids('infra-i04-locate-guest', ['a', 'b', 'c']) },
    { skillId: 'infra.concept.esxi-vs-vcenter', taskIds: ids('infra-i04-esxi-vs-vcenter', ['a', 'b', 'c']) },
  ],
  I05: [
    { skillId: 'infra.winserver.roles', taskIds: ids('infra-i05-roles', ['a', 'b', 'c']) },
    { skillId: 'infra.winserver.event-to-server', taskIds: ids('infra-i05-event-to-server', ['a', 'b', 'c']) },
  ],
  I06: [
    { skillId: 'infra.ad.ou-vs-group', taskIds: ids('infra-i06-ou-group', ['a', 'b', 'c']) },
    { skillId: 'infra.ad.effective-access', taskIds: ids('infra-i06-effective', ['a', 'b', 'c']) },
    { skillId: 'infra.ad.dc-vs-fileserver', taskIds: ids('infra-i06-dc', ['a', 'b', 'c']) },
    { skillId: 'infra.ad.disabled-vs-deleted', taskIds: ids('infra-i06-disabled', ['a', 'b', 'c']) },
    { skillId: 'infra.ad.security-vs-distribution', taskIds: ids('infra-i06-group-type', ['a', 'b', 'c']) },
  ],
  I07: [
    { skillId: 'infra.netsvc.dns-vs-dhcp', taskIds: ids('infra-i07-dns-dhcp', ['a', 'b', 'c']) },
    { skillId: 'infra.policy.scope', taskIds: ids('infra-i07-scope', ['a', 'b', 'c']) },
    { skillId: 'infra.policy.applied-evidence', taskIds: ids('infra-i07-applied', ['a', 'b', 'c']) },
  ],
  I08: [
    { skillId: 'infra.linux.status-vs-history', taskIds: ids('term-18-infra-now-vs-history', ['a', 'b', 'c']) },
    { skillId: 'infra.linux.status-fields', taskIds: ids('term-18-infra-status-fields', ['a', 'b', 'c']) },
    { skillId: 'infra.linux.journal-errors', taskIds: ids('term-18-infra-journal-cause', ['a', 'b', 'c']) },
    { skillId: 'infra.linux.disk-df-du', taskIds: ids('term-18-infra-df-du', ['a', 'b', 'c']) },
  ],
  I09: [
    { skillId: 'infra.storage.disk-to-datastore', taskIds: ids('infra-i09-datastore', ['a', 'b', 'c']) },
    { skillId: 'infra.storage.permission-summary', taskIds: ids('infra-i09-permissions', ['a', 'b', 'c']) },
  ],
  I10: [
    { skillId: 'infra.evidence.backup-vs-restore', taskIds: ids('infra-i10-restore', ['a', 'b', 'd']) },
    { skillId: 'infra.evidence.scoped-conclusion', taskIds: ids('infra-i10-restore', ['c', 'e', 'a']) },
  ],
  I11: [
    { skillId: 'infra.locate.service-host', taskIds: [...ids('infra-i11-service-to-device', ['a', 'b', 'c']), ...ids('infra-i11-device-to-services', ['a', 'b', 'c'])] },
    { skillId: 'infra.continuity.placement-change', taskIds: ids('infra-i11-placement', ['a', 'b', 'c']) },
    { skillId: 'infra.continuity.logical-dependency', taskIds: ids('infra-i11-dependency', ['a', 'b', 'c']) },
  ],
  I12: [
    { skillId: 'infra.handover.parts', taskIds: ids('infra-i12-handover', ['a', 'b', 'c']) },
    { skillId: 'infra.handover.changed-data', taskIds: ids('infra-i12-changed-data', ['a', 'b', 'c']) },
  ],
};

export const KATA_MODULES: readonly string[] = ['I01', 'I02', 'I03', 'I04', 'I05', 'I06', 'I07', 'I08', 'I09', 'I10', 'I11', 'I12'];

export interface KataChallengeRef {
  readonly key: string;
  readonly taskId: string;
  /** Skill the slot practises (recorded with the attempt). */
  readonly skillId: string;
}

export interface InfraKata {
  readonly moduleId: string;
  readonly seed: number;
  readonly challenges: readonly KataChallengeRef[];
}

/** About six challenges: every skill of the module, several variants when the module has few skills. */
export function buildKata(moduleId: string, seed = 0): InfraKata | null {
  const slots = KATA_LAYOUT[moduleId];
  if (!slots || slots.length === 0) return null;
  const per = Math.max(1, Math.floor(6 / slots.length));
  const used = new Set<string>();
  const challenges: KataChallengeRef[] = [];
  const s = Math.abs(Math.trunc(seed));
  for (let k = 0; k < per; k += 1) {
    for (const slot of slots) {
      const n = slot.taskIds.length;
      for (let tries = 0; tries < n; tries += 1) {
        const id = slot.taskIds[(s * per + k + tries) % n]!;
        if (used.has(id) || !TASK_BY_ID.has(id)) continue;
        used.add(id);
        challenges.push({ key: `${challenges.length}-${id}`, taskId: id, skillId: slot.skillId });
        break;
      }
    }
  }
  return challenges.length > 0 ? { moduleId, seed, challenges } : null;
}

/** Every scenario id of the kata tasks (content cross-checks). */
export function kataTaskIds(): readonly string[] {
  return KATA_TASKS.map((t) => t.id);
}
