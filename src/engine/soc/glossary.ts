/**
 * Inline glossary: definition, purpose and an example from the open reference case (soc-01).
 * Documented product terms stay in English (SIEM, EDR, ECS field names).
 */
import type { SourceRef } from '../shared/types.ts';

export const ECS_EVENT_FIELDS: SourceRef = {
  title: 'Elastic Common Schema — event fields',
  url: 'https://www.elastic.co/docs/reference/ecs/ecs-event',
  claim: 'ECS distinguishes when an event happened (@timestamp, event.created) from when it was received (event.ingested).',
};

export const NIST_SP_800_61_R3: SourceRef = {
  title: 'NIST SP 800-61 Rev. 3, Incident Response Recommendations and Considerations',
  url: 'https://csrc.nist.gov/pubs/sp/800/61/r3/final',
  claim: 'Background reading on incident response and evidence handling. KataDex makes no claim of alignment.',
};

export interface GlossaryEntry {
  id: string;
  term: string;
  /** Product or standard term kept in English beside the explanation, when different. */
  productTerm?: string;
  definition: string;
  purpose: string;
  /** From case soc-01. */
  example: string;
  sources?: readonly SourceRef[];
}

export const GLOSSARY: readonly GlossaryEntry[] = [
  {
    id: 'source-event',
    term: 'Source event',
    definition: 'One thing a fictional system recorded once, with its own id and the time it happened.',
    purpose: 'The unit you count when you ask how many changes occurred.',
    example: 'E41: read access added to FILE-01 \\ Reports at 11:00+02:00 (09:00 UTC).',
  },
  {
    id: 'received-copy',
    term: 'Received copy',
    definition: 'One row as the SOC pipeline received it. The same source event can arrive twice.',
    purpose: 'Copies explain duplicate alerts; they are kept, never deleted, and never counted as events.',
    example: 'R1 and R2 are both copies of E41, ingested at 09:01 UTC and 09:06 UTC.',
  },
  {
    id: 'alert',
    term: 'Alert',
    definition: 'A detection rule fired on one or more received copies, with a title and a supplied severity.',
    purpose: 'An alert says "look here"; it does not say what happened or how much.',
    example: 'A3 "Possible unauthorised access to FILE-01 \\ Archive" fired on R3; the record shows an access change, not a read.',
  },
  {
    id: 'case',
    term: 'Case',
    definition: 'The folder the analyst works in: alerts, records, register, inventory, playbook, notes and decision.',
    purpose: 'One case can hold many alerts; the decision is made on the case.',
    example: 'soc-01 holds three alerts, three records, the register entries C1-C3 and one decision question.',
  },
  {
    id: 'siem',
    term: 'SIEM',
    productTerm: 'Security Information and Event Management',
    definition: 'The system that collects received copies from many sources, stores them and lets you filter, group and count them.',
    purpose: 'Where the two clocks, the duplicates and the filters live. KataDex simulates one table locally.',
    example: 'asset = FILE-01 and folder = Archive | count distinct event_id → 1.',
  },
  {
    id: 'endpoint-telemetry',
    term: 'Endpoint telemetry',
    productTerm: 'EDR (Endpoint Detection and Response)',
    definition: 'Records produced on a workstation or server about processes, files and connections.',
    purpose: 'Would show whether a file was opened or copied. None is supplied in soc-01.',
    example: 'The case contains no endpoint record, so "a file was read" cannot be established.',
  },
  {
    id: 'identity',
    term: 'Identity',
    definition: 'A stable user id recorded by the source. A display name is a label and may be ambiguous.',
    purpose: 'Never resolve a display name to a person by guessing; mark it ambiguous and ask.',
    example: 'The soc-01 records carry no actor; in soc-final-a, F2 carries "Exports Operator" without a user id.',
  },
  {
    id: 'business-owner',
    term: 'Business owner (service owner)',
    definition: 'The team accountable for a service and able to confirm whether a change was expected.',
    purpose: 'The person to ask when the register does not cover a change.',
    example: 'C3: the file-services team owns FILE-01.',
  },
  {
    id: 'escalation',
    term: 'Escalation',
    definition: 'Handing a case to a higher tier or to incident response because the evidence shows impact or needs powers you do not have.',
    purpose: 'Escalate on established impact, not on an alarming title.',
    example: 'soc-01 is not escalated: no record shows file access; it is verified with the owner.',
    sources: [NIST_SP_800_61_R3],
  },
  {
    id: 'event-time',
    term: 'Event time',
    productTerm: 'ECS @timestamp / event.created',
    definition: 'When the source says the event happened, in the original string with its offset.',
    purpose: 'The clock that orders what happened.',
    example: 'E41 at 2025-06-15T11:00:00+02:00 = 09:00 UTC, before E42 at 09:03 UTC.',
    sources: [ECS_EVENT_FIELDS],
  },
  {
    id: 'ingestion-time',
    term: 'Ingestion time',
    productTerm: 'ECS event.ingested',
    definition: 'When the SOC pipeline received the copy, always UTC.',
    purpose: 'Explains arrival order and late copies; it never orders events.',
    example: 'R2 (E41) was ingested at 09:06 UTC, after R3 (E42) at 09:04 UTC, although E41 happened first.',
    sources: [ECS_EVENT_FIELDS],
  },
  {
    id: 'change-register',
    term: 'Change register',
    definition: 'The supplied list of approved changes with reference, scope and time window.',
    purpose: 'A change is covered only when reference, asset, folder, action and window all match.',
    example: 'C1 approves CH-7 for Reports between 08:55 and 09:15 UTC; nothing approves Archive.',
  },
  {
    id: 'incident-response',
    term: 'Incident response (background)',
    definition: 'The organisational process for preparing for, detecting, analysing and recovering from security incidents.',
    purpose: 'Background only. The thresholds and routing in KataDex belong to the training example.',
    example: 'soc-01 ends with a verification request, not an incident declaration.',
    sources: [NIST_SP_800_61_R3],
  },
];

export function defineTerm(id: string): GlossaryEntry | undefined {
  return GLOSSARY.find((g) => g.id === id);
}
