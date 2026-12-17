/**
 * Fictional Active Directory domain `lab.example` (module I06) and the access list of the
 * \\FILE-01\Reports share (module I09). Read-only teaching data: OUs, users, groups, computers,
 * memberships (with nesting) and one supplied permissions summary.
 *
 * The key distinctions are kept as separate claims:
 * - OU placement (where an object sits) is not group membership (what it belongs to);
 * - only security groups can appear on an access list; distribution groups are for mail;
 * - a disabled account still exists and keeps its memberships, but cannot sign in;
 * - a domain controller holds the AD DS role; a member server such as FILE-01 does not.
 *
 * `effectiveAccess` follows nested memberships to the access list. Pure functions, no clock.
 */
import type { DateOnly, SemanticEvent, SourceRef, StepResult } from '../shared/types.ts';

export type DirKind = 'domain' | 'ou' | 'user' | 'group' | 'computer';
export type GroupType = 'Security' | 'Distribution';
export type GroupScope = 'Global' | 'Domain local' | 'Universal';
export type ShareRight = 'Read' | 'Modify' | 'Full control';

export interface DirObject {
  id: string;
  kind: DirKind;
  /** Display name in the console. */
  name: string;
  /** Parent container id (domain or OU); null for the domain. */
  parent: string | null;
  description: string;
  /** Users and computers: account enabled. */
  enabled?: boolean;
  groupType?: GroupType;
  groupScope?: GroupScope;
  /** Computers: role in the domain. */
  role?: 'Domain controller' | 'Member server' | 'Workstation';
  /** Direct memberships (group ids). */
  memberOf: readonly string[];
}

export interface AclEntry {
  principal: string;
  rights: ShareRight;
}

export interface ShareSummary {
  id: string;
  path: string;
  hostId: string;
  /** Date of the supplied summary. */
  date: DateOnly;
  entries: readonly AclEntry[];
  /** What the summary does not cover. Listed explicitly. */
  limits: readonly string[];
}

const D = 'lab.example';

export const DIRECTORY: readonly DirObject[] = [
  { id: D, kind: 'domain', name: 'lab.example', parent: null, description: 'Fictional domain of the lab.', memberOf: [] },
  { id: 'OU-DC', kind: 'ou', name: 'Domain Controllers', parent: D, description: 'Default container of the domain controllers.', memberOf: [] },
  { id: 'OU-Servers', kind: 'ou', name: 'Servers', parent: D, description: 'Member servers.', memberOf: [] },
  { id: 'OU-Workstations', kind: 'ou', name: 'Workstations', parent: D, description: 'Administration workstations.', memberOf: [] },
  { id: 'OU-Staff', kind: 'ou', name: 'Staff', parent: D, description: 'Staff user accounts.', memberOf: [] },
  { id: 'OU-IT', kind: 'ou', name: 'IT', parent: D, description: 'IT user accounts.', memberOf: [] },
  { id: 'OU-Service', kind: 'ou', name: 'Service Accounts', parent: D, description: 'Accounts used by services, not people.', memberOf: [] },
  { id: 'OU-Groups', kind: 'ou', name: 'Groups', parent: D, description: 'Security and distribution groups.', memberOf: [] },
  { id: 'OU-Disabled', kind: 'ou', name: 'Disabled', parent: D, description: 'Accounts kept but switched off.', memberOf: [] },

  { id: 'DC-01', kind: 'computer', name: 'DC-01', parent: 'OU-DC', description: 'Domain controller (AD DS, DNS).', enabled: true, role: 'Domain controller', memberOf: [] },
  { id: 'DC-02', kind: 'computer', name: 'DC-02', parent: 'OU-DC', description: 'Domain controller (AD DS, DNS, DHCP).', enabled: true, role: 'Domain controller', memberOf: [] },
  { id: 'FILE-01', kind: 'computer', name: 'FILE-01', parent: 'OU-Servers', description: 'Member server: file services (Reports share).', enabled: true, role: 'Member server', memberOf: [] },
  { id: 'WS-01', kind: 'computer', name: 'WS-01', parent: 'OU-Workstations', description: 'Management workstation.', enabled: true, role: 'Workstation', memberOf: [] },

  { id: 'user', kind: 'user', name: 'user', parent: 'OU-Staff', description: 'Lab user account.', enabled: true, memberOf: ['GG-Staff', 'All-Staff-Mail'] },
  { id: 'helpdesk-01', kind: 'user', name: 'helpdesk-01', parent: 'OU-IT', description: 'Help desk role account.', enabled: true, memberOf: ['GG-Helpdesk', 'All-Staff-Mail'] },
  { id: 'admin-ops', kind: 'user', name: 'admin-ops', parent: 'OU-IT', description: 'Operations role account.', enabled: true, memberOf: ['GG-Ops'] },
  { id: 'svc-backup', kind: 'user', name: 'svc-backup', parent: 'OU-Service', description: 'Backup service account.', enabled: true, memberOf: ['DL-Reports-Read'] },
  { id: 'svc-portal', kind: 'user', name: 'svc-portal', parent: 'OU-Service', description: 'Portal service account.', enabled: true, memberOf: [] },
  { id: 'temp-contractor', kind: 'user', name: 'temp-contractor', parent: 'OU-Disabled', description: 'Contract ended. Disabled, not deleted.', enabled: false, memberOf: ['GG-Staff'] },

  { id: 'GG-Staff', kind: 'group', name: 'GG-Staff', parent: 'OU-Groups', description: 'All staff accounts.', groupType: 'Security', groupScope: 'Global', memberOf: ['DL-Reports-Read'] },
  { id: 'GG-Helpdesk', kind: 'group', name: 'GG-Helpdesk', parent: 'OU-Groups', description: 'Help desk team.', groupType: 'Security', groupScope: 'Global', memberOf: ['DL-Reports-Read'] },
  { id: 'GG-Ops', kind: 'group', name: 'GG-Ops', parent: 'OU-Groups', description: 'Operations team.', groupType: 'Security', groupScope: 'Global', memberOf: ['DL-Reports-Modify'] },
  { id: 'DL-Reports-Read', kind: 'group', name: 'DL-Reports-Read', parent: 'OU-Groups', description: 'Read access to \\\\FILE-01\\Reports.', groupType: 'Security', groupScope: 'Domain local', memberOf: [] },
  { id: 'DL-Reports-Modify', kind: 'group', name: 'DL-Reports-Modify', parent: 'OU-Groups', description: 'Modify access to \\\\FILE-01\\Reports.', groupType: 'Security', groupScope: 'Domain local', memberOf: [] },
  { id: 'All-Staff-Mail', kind: 'group', name: 'All-Staff-Mail', parent: 'OU-Groups', description: 'Mailing list for all staff.', groupType: 'Distribution', groupScope: 'Universal', memberOf: [] },
];

export const REPORTS_SHARE: ShareSummary = {
  id: 'SHARE-REPORTS',
  path: '\\\\FILE-01\\Reports',
  hostId: 'FILE-01',
  date: '2025-06-15',
  entries: [
    { principal: 'DL-Reports-Read', rights: 'Read' },
    { principal: 'DL-Reports-Modify', rights: 'Modify' },
    { principal: 'FILE-01\\Administrators', rights: 'Full control' },
  ],
  limits: [
    'Top-level folder only: subfolders may have their own entries.',
    'Folder (NTFS) entries only: share-level permissions are not in the summary.',
    'A permission says who may open the folder, not who did.',
  ],
};

export const DIRECTORY_SOURCES: readonly SourceRef[] = [
  {
    title: 'Microsoft Learn · Active Directory security groups',
    url: 'https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/manage/understand-security-groups',
    claim: 'Security groups assign permissions; distribution groups are used only with email and cannot be listed on access control lists.',
    profiles: ['infra-lab'],
  },
  {
    title: 'Microsoft Learn · Active Directory Domain Services',
    url: 'https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/active-directory-domain-services',
    claim: 'AD DS is a server role; a server holding it is a domain controller.',
    profiles: ['infra-lab'],
  },
];

export function dirObject(id: string): DirObject | undefined {
  return DIRECTORY.find((o) => o.id === id);
}

export function childrenOf(id: string): readonly DirObject[] {
  return DIRECTORY.filter((o) => o.parent === id);
}

/** Direct members of a group. */
export function membersOf(groupId: string): readonly DirObject[] {
  return DIRECTORY.filter((o) => o.memberOf.includes(groupId));
}

/** OU path of an object, e.g. "lab.example/Staff". */
export function ouPath(id: string): string {
  const parts: string[] = [];
  let cur = dirObject(id)?.parent ?? null;
  while (cur) {
    const o = dirObject(cur);
    if (!o) break;
    parts.unshift(o.name);
    cur = o.parent;
  }
  return parts.join('/');
}

/** Every group reached through memberships, each with the chain that reaches it (object first). */
export function transitiveGroups(id: string): readonly { groupId: string; chain: readonly string[] }[] {
  const out: { groupId: string; chain: readonly string[] }[] = [];
  const seen = new Set<string>();
  const queue: (readonly string[])[] = [[id]];
  while (queue.length > 0) {
    const chain = queue.shift()!;
    const last = chain[chain.length - 1]!;
    for (const g of dirObject(last)?.memberOf ?? []) {
      if (seen.has(g)) continue;
      seen.add(g);
      const next = [...chain, g];
      out.push({ groupId: g, chain: next });
      queue.push(next);
    }
  }
  return out;
}

const RANK: Readonly<Record<ShareRight, number>> = { Read: 1, Modify: 2, 'Full control': 3 };

export interface EffectiveAccess {
  rights: ShareRight | 'None';
  /** Membership chain that grants the highest right (object → … → principal on the list). */
  via: readonly string[];
  /** The account can sign in (enabled user). */
  canSignIn: boolean;
}

/** Highest right on the share reached through memberships. Distribution groups never grant (and never appear on the list). */
export function effectiveAccess(id: string, share: ShareSummary = REPORTS_SHARE): EffectiveAccess {
  const obj = dirObject(id);
  let best: { rights: ShareRight; via: readonly string[] } | null = null;
  const candidates = [{ groupId: id, chain: [id] as readonly string[] }, ...transitiveGroups(id)];
  for (const c of candidates) {
    const g = dirObject(c.groupId);
    if (g && g.kind === 'group' && g.groupType !== 'Security') continue;
    const entry = share.entries.find((e) => e.principal === c.groupId);
    if (entry && (!best || RANK[entry.rights] > RANK[best.rights])) best = { rights: entry.rights, via: c.chain };
  }
  return { rights: best?.rights ?? 'None', via: best?.via ?? [], canSignIn: obj?.kind === 'user' ? obj.enabled === true : false };
}

// ---------------------------------------------------------------------------
// Console state (read-only navigation, "Active Directory Users and Computers"-style)

export type DirTab = 'general' | 'member-of' | 'members' | 'account' | 'security';

export interface DirectoryState {
  /** Container shown in the right pane. */
  containerId: string;
  /** Object whose properties are open, if any. */
  openId: string | null;
  tab: DirTab;
  /** Previous (container, open object, tab) frames for Back. */
  history: readonly { containerId: string; openId: string | null; tab: DirTab }[];
}

export type DirectoryAction =
  | { type: 'open-container'; id: string }
  | { type: 'open-object'; id: string }
  | { type: 'tab'; tab: DirTab }
  | { type: 'open-share' }
  | { type: 'back' };

export interface DirectoryEvent extends SemanticEvent {
  type: 'directory.container' | 'directory.object' | 'directory.tab' | 'directory.back' | 'directory.noop';
  id?: string;
  tab?: DirTab;
}

export function createDirectory(): DirectoryState {
  return { containerId: D, openId: null, tab: 'general', history: [] };
}

/** Tabs offered for an object (Members only for groups; Security only for the share). */
export function tabsFor(id: string | null): readonly DirTab[] {
  if (id === REPORTS_SHARE.id) return ['general', 'security'];
  const o = id ? dirObject(id) : undefined;
  if (!o) return [];
  if (o.kind === 'group') return ['general', 'members', 'member-of'];
  if (o.kind === 'user') return ['general', 'member-of', 'account'];
  if (o.kind === 'computer') return ['general', 'member-of'];
  return ['general'];
}

export function stepDirectory(state: DirectoryState, action: DirectoryAction): StepResult<DirectoryState, DirectoryEvent> {
  const noop = (): StepResult<DirectoryState, DirectoryEvent> => ({ state, events: [{ type: 'directory.noop' }] });
  const frame = { containerId: state.containerId, openId: state.openId, tab: state.tab };
  switch (action.type) {
    case 'open-container': {
      const o = dirObject(action.id);
      if (!o || (o.kind !== 'ou' && o.kind !== 'domain') || (state.containerId === action.id && state.openId === null)) return noop();
      return { state: { containerId: action.id, openId: null, tab: 'general', history: [...state.history, frame] }, events: [{ type: 'directory.container', id: action.id }] };
    }
    case 'open-object': {
      const o = dirObject(action.id);
      if (!o || o.kind === 'ou' || o.kind === 'domain') return action.id && o ? stepDirectory(state, { type: 'open-container', id: action.id }) : noop();
      if (state.openId === action.id) return noop();
      return { state: { containerId: o.parent ?? state.containerId, openId: action.id, tab: 'general', history: [...state.history, frame] }, events: [{ type: 'directory.object', id: action.id }] };
    }
    case 'open-share': {
      if (state.openId === REPORTS_SHARE.id) return noop();
      return { state: { containerId: state.containerId, openId: REPORTS_SHARE.id, tab: 'security', history: [...state.history, frame] }, events: [{ type: 'directory.object', id: REPORTS_SHARE.id }] };
    }
    case 'tab': {
      if (!tabsFor(state.openId).includes(action.tab) || state.tab === action.tab) return noop();
      return { state: { ...state, tab: action.tab }, events: [{ type: 'directory.tab', tab: action.tab }] };
    }
    case 'back': {
      const prev = state.history[state.history.length - 1];
      if (!prev) return noop();
      return { state: { ...prev, history: state.history.slice(0, -1) }, events: [{ type: 'directory.back' }] };
    }
    default:
      return noop();
  }
}
