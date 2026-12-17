/**
 * SOC drills: short, self-contained challenges on a small fictional evidence set. One evidence set is shown in
 * the analyst console (alert queue, evidence tables with a filter, timeline, notebook); a drill asks one thing
 * about it and grades the learner's selection structurally (ids, orders, option ids). Prose is never graded.
 *
 * Everything is synthetic and inert: `lab.example` names, documentation IP ranges, fictional accounts.
 * Message bodies and URLs are plain text, never links.
 */
import type { Severity } from './types.ts';

/** Misconceptions the drill grader recognises (in addition to the case evaluator's codes). */
export type DrillMisconception =
  // Event / alert / case
  | 'alerts-equal-incidents'
  | 'copies-counted-as-events'
  | 'merged-distinct-events'
  | 'same-title-as-duplicate'
  | 'title-as-finding'
  | 'known-treated-as-unknown'
  | 'inferred-file-access'
  | 'exceeded-evidence'
  | 'wrong-clock'
  // Triage
  | 'arrival-order-priority'
  | 'severity-label-priority'
  | 'duplicate-counted-twice'
  | 'tie-rule-ignored'
  // Logs
  | 'result-assumed'
  | 'collector-as-location'
  | 'wrong-field-read'
  | 'summary-over-source'
  | 'near-match-record'
  // SIEM
  | 'window-ignored'
  // Identity
  | 'membership-as-use'
  | 'approval-as-change'
  | 'request-matched-by-name'
  | 'request-window-ignored'
  // Endpoint
  | 'name-only-device-match'
  | 'offset-sign-flipped'
  | 'partial-match-accepted'
  // Network
  | 'dns-as-connection'
  | 'connection-as-request'
  | 'status-ignored'
  | 'correlated-by-host-only'
  // Email
  | 'delivered-as-opened'
  | 'report-as-action'
  | 'verdict-as-proof'
  | 'display-name-trusted'
  | 'concluded-without-evidence'
  // Timeline
  | 'offset-as-uncertainty'
  | 'false-precision'
  // Scope, decision, handover
  | 'host-named-as-guest'
  | 'dependency-as-confirmed'
  | 'unknown-as-none'
  | 'closed-without-owner-check'
  | 'wrong-owner'
  | 'identity-guessed'
  | 'conclusion-not-updated';

export interface DrillColumn {
  key: string;
  label: string;
  /** Monospace cell (ids, times, addresses). */
  mono?: boolean;
}

export interface DrillRow {
  /** Unique within the evidence set (also unique against alert ids). */
  id: string;
  cells: Readonly<Record<string, string>>;
}

export interface DrillTable {
  id: string;
  title: string;
  columns: readonly DrillColumn[];
  rows: readonly DrillRow[];
  /** Column holding an ISO-8601 timestamp with offset: these rows appear on the timeline. */
  timeKey?: string;
  /** One line under the title (what the source is, what it does not record). */
  note?: string;
}

export interface DrillAlert {
  id: string;
  title: string;
  /** Supplied by the fictional rule. Never a priority. */
  severity: Severity;
  asset: string;
  /** Short facts shown under the title, e.g. `arrived 08:01`, `event files:E85`. */
  meta?: readonly string[];
}

/** A fictional, inert message: headers and body are plain text. */
export interface DrillMessage {
  headers: readonly { name: string; value: string }[];
  body: readonly string[];
}

export interface EvidenceSet {
  id: string;
  /** Console window title. */
  title: string;
  /** Scenario clock, UTC. */
  clockUtc: string;
  /** One or two sentences of context, behind a disclosure. */
  context: string;
  /** Written policy or playbook lines, each with an id so it can be cited. */
  policy?: readonly { id: string; text: string }[];
  alerts?: readonly DrillAlert[];
  tables: readonly DrillTable[];
  message?: DrillMessage;
}

export interface DrillTrap {
  /** Any of these ids in the answer triggers the trap. */
  ids: readonly string[];
  code: DrillMisconception;
  /** One sentence. */
  note: string;
}

export interface OrderTrap {
  sequence: readonly string[];
  code: DrillMisconception;
  note: string;
}

export type DrillAsk =
  | {
      kind: 'pick';
      /** `alerts` = the queue; otherwise a table id. */
      from: string;
      count: number;
      /** Accepted selections (order does not matter). */
      answers: readonly (readonly string[])[];
      traps?: readonly DrillTrap[];
    }
  | {
      kind: 'order';
      /** Items to order: alert ids, row ids or free labels shown as given. */
      items: readonly { id: string; label: string }[];
      answer: readonly string[];
      traps?: readonly OrderTrap[];
    }
  | {
      kind: 'choose';
      options: readonly { id: string; label: string }[];
      /** Accepted option ids. */
      answer: readonly string[];
      traps?: readonly DrillTrap[];
      /** Short options answered in the challenge strip (quick-fire). */
      strip?: boolean;
    };

export interface Drill {
  /** `soc-<module>-<slug>-<variant>`, e.g. `soc-s02-order-a`. */
  id: string;
  moduleId: string;
  skillId: string;
  evidenceId: string;
  /** One line, ≤ 80 characters, plain words. */
  goal: string;
  ask: DrillAsk;
  /** Conceptual, partial, worked. */
  hints: readonly [string, string, string];
  /** The common confusion this variant targets, one sentence (the "Why?" card). */
  confusion: string;
  /** One sentence shown in the ✓ flash. */
  success: string;
}

export interface DrillSet {
  evidence: readonly EvidenceSet[];
  drills: readonly Drill[];
}
