/**
 * SOC case engine — shared types.
 *
 * Everything here is synthetic, inert training data. The engine is pure TypeScript:
 * no DOM, no React, no Date.now(), no Math.random(). Time is always an input.
 *
 * Vocabulary (see glossary.ts):
 *   source event   → what a fictional system emitted once (SourceEvent)
 *   received copy  → one row as the SOC received it; the same event can arrive twice (ReceivedRecord)
 *   alert          → a rule fired on one or more received copies (Alert)
 *   case           → the folder the analyst works in: records, alerts, register, inventory, playbook (Case)
 */

/** Which clock is used to order or filter records. ECS: event.created / @timestamp vs event.ingested. */
export type Clock = 'event' | 'ingestion';

/** How a timestamp is displayed: the original string with its offset, or normalised UTC. */
export type ClockDisplay = 'original' | 'utc';

/** Supplied severity of an alert. Never a measure of analyst confidence. */
export type Severity = 'low' | 'medium' | 'high' | 'critical';

/** An actor label as recorded. A display name alone never resolves to an identity. */
export interface ActorLabel {
  displayName: string;
  /** Present only when the source recorded a stable identifier. */
  userId?: string;
}

/** One change as emitted by a fictional source system. */
export interface SourceEvent {
  source: string;
  eventId: string;
  asset: string;
  folder: string;
  action: string;
  /** Original string, offset preserved (e.g. 2025-06-15T11:00:00+02:00). */
  eventTime: string;
  payloadHash?: string;
}

/** The copy of a source event as received by the SOC pipeline. One source event may yield several rows. */
export interface ReceivedRecord {
  rowId: string;
  alertId: string;
  source: string;
  eventId: string;
  asset: string;
  folder: string;
  action: string;
  /** Original event time string with offset. `null` marks a missing timestamp. */
  eventTime: string | null;
  /** When the SOC received the copy, always UTC (`Z`). */
  ingestedUtc: string;
  /** Change reference carried by the record; `null` when the source carried none. */
  changeRef: string | null;
  /** Event category used by the facets, e.g. `permission-change`. */
  category: string;
  /** Recorded result of the action, e.g. `success`. */
  result: string;
  payloadHash?: string;
  actor?: ActorLabel;
}

export interface Alert {
  alertId: string;
  title: string;
  /** Supplied by the fictional detection rule. Kept separate from confidence, impact and priority. */
  severity: Severity;
  rowIds: readonly string[];
  asset: string;
}

/** One entry of the change register (approvals, statements, ownership). */
export interface ChangeRecord {
  id: string;
  kind: 'approval' | 'statement' | 'owner';
  changeRef: string | null;
  asset?: string;
  folder?: string;
  action?: string;
  windowStartUtc?: string;
  windowEndUtc?: string;
  /** Learner-facing text, English. */
  text: string;
  owner?: string;
}

export interface ServiceInventoryEntry {
  assetId: string;
  role: string;
  os: string;
  kind: 'guest' | 'host' | 'appliance';
  owner: string;
  /** Date of the infrastructure inventory that describes the placement of this asset. */
  infraDate: string;
}

/** Cross-link to the infrastructure engine: same object, same scenario date. */
export interface AssetLink {
  assetId: string;
  infraDate: string;
}

/** Choice offered in Discover. The correct one lives in the evaluator key, not here. */
export interface DiscoverChoice {
  id: string;
  label: string;
}

/** Limitation the learner can attach to a decision. Structured, so it can be graded honestly. */
export interface LimitationOption {
  id: string;
  label: string;
}

export type CaseDifficulty = 'guided' | 'transfer' | 'mission';

export interface Case {
  id: string;
  title: string;
  /** The decision question asked before the evidence is opened. */
  question: string;
  scenarioClockUtc: string;
  businessContext: string;
  difficulty: CaseDifficulty;
  /** Case this one is a variant of (transfer cases). */
  variantOf?: string;
  assetLinks: readonly AssetLink[];
  records: readonly ReceivedRecord[];
  alerts: readonly Alert[];
  /** `null` = the register is unavailable in this scenario. */
  changeRegister: readonly ChangeRecord[] | null;
  serviceInventory: readonly ServiceInventoryEntry[];
  playbook: { rules: readonly string[] };
  /** Shown before grading. */
  decisionCriteria: readonly string[];
  sourceContract: string;
  /** Explicit list of what the supplied records do not establish. */
  notShown: readonly string[];
  discoverChoices: readonly DiscoverChoice[];
  limitationOptions: readonly LimitationOption[];
}

/** One distinct change: all received copies sharing (source, eventId). */
export interface DistinctChange {
  /** `source:eventId`. */
  key: string;
  source: string;
  eventId: string;
  /** Canonical UTC (`…Z`) or `null` when every copy lacks a timestamp. */
  eventTimeUtc: string | null;
  /** Row ids of the received copies, in the order they appear in the dataset. */
  copies: readonly string[];
  asset: string;
  folder: string;
  action: string;
  changeRef: string | null;
  /** Present when copies disagree. The group is never silently merged. */
  conflict?: { fields: readonly string[] };
}

export type CoverageStatus = 'covered' | 'uncovered' | 'register-unavailable';

export interface CoverageDetail {
  status: CoverageStatus;
  matchedApprovalId?: string;
  /** Why the closest approval did not match, per playbook field. */
  mismatches: readonly string[];
}
