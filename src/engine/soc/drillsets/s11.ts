/**
 * S11 · Decide and escalate. The explicit fictional playbook of the reference cases (shown as P1–P5):
 * close, verify with the owner or escalate; then name the owner and the next observation needed.
 */
import type { Drill, DrillSet } from '../drill-types.ts';
import { opts } from './build.ts';
import { EV_CASE_01, EV_CASE_01B, EV_CASE_01C, EV_CASE_01D, EV_CASE_FINAL } from './cases-ev.ts';

const DECIDE = opts(['close', 'Close'], ['verify', 'Verify with the owner'], ['escalate', 'Escalate as an incident']);
const ESCALATE = 'P3: confirmed impact needs its own record; none is supplied, so escalation exceeds the evidence.';

const drills: Drill[] = [
  {
    id: 'soc-s11-decide-a',
    moduleId: 'S11',
    skillId: 'soc.decide.verify-with-owner',
    evidenceId: EV_CASE_01.id,
    goal: 'Apply the playbook: what happens to this case?',
    ask: {
      kind: 'choose',
      options: DECIDE,
      answer: ['verify'],
      traps: [
        { ids: ['close'], code: 'closed-without-owner-check', note: 'CH-7 covers Reports only; P2 refers the unmatched Archive change to the owner.' },
        { ids: ['escalate'], code: 'exceeded-evidence', note: ESCALATE },
      ],
      strip: true,
    },
    hints: ['Is every change covered by an approval?', 'C1 covers E41 (Reports); C2 says nothing covers Archive.', 'P2: verify the Archive change with the owner.'],
    confusion: 'An uncovered change is neither closed nor an incident: it goes to the owner.',
    success: 'Verify with the owner: Archive is not covered by CH-7.',
  },
  {
    id: 'soc-s11-decide-b',
    moduleId: 'S11',
    skillId: 'soc.decide.verify-with-owner',
    evidenceId: EV_CASE_01B.id,
    goal: 'Apply the playbook: what happens to this case?',
    ask: {
      kind: 'choose',
      options: DECIDE,
      answer: ['close', 'verify'],
      traps: [{ ids: ['escalate'], code: 'exceeded-evidence', note: ESCALATE }],
      strip: true,
    },
    hints: ['Check both changes against the register.', 'C1 covers E41, C4 covers E42, both in their windows.', 'Every change is covered: the playbook allows closure.'],
    confusion: 'When every change matches an approval, closing with the approvals as reason is allowed.',
    success: 'Covered by CH-7 and CH-8: closure is allowed (verifying is defensible too).',
  },
  {
    id: 'soc-s11-decide-c',
    moduleId: 'S11',
    skillId: 'soc.decide.verify-with-owner',
    evidenceId: EV_CASE_01C.id,
    goal: 'The register is down. What happens to this case?',
    ask: {
      kind: 'choose',
      options: DECIDE,
      answer: ['verify'],
      traps: [
        { ids: ['close'], code: 'closed-without-owner-check', note: 'A change_ref on a record is a claim; without the register nothing is covered.' },
        { ids: ['escalate'], code: 'exceeded-evidence', note: ESCALATE },
      ],
      strip: true,
    },
    hints: ['Can coverage be checked at all?', 'The change register is unavailable.', 'Both changes go to the owner.'],
    confusion: 'Without the register, coverage is unknown, so both changes need the owner.',
    success: 'Verify with the owner: coverage cannot be established.',
  },
  // Owner and next observation
  {
    id: 'soc-s11-owner-a',
    moduleId: 'S11',
    skillId: 'soc.decide.owner-next-step',
    evidenceId: EV_CASE_01.id,
    goal: 'Who gets the verification request, and what do you ask?',
    ask: {
      kind: 'choose',
      options: opts(
        ['owner', 'File-services team: was Archive in scope of CH-7?'],
        ['infra', 'The team running host HV-02: check the server'],
        ['actor', 'Whoever made the change: explain yourself'],
        ['wait', 'Nobody yet: wait for more alerts'],
      ),
      answer: ['owner'],
      traps: [
        { ids: ['infra'], code: 'host-named-as-guest', note: 'The change is on guest FILE-01; C3 names its service owner.' },
        { ids: ['actor'], code: 'identity-guessed', note: 'No record identifies who made the change.' },
        { ids: ['wait'], code: 'closed-without-owner-check', note: 'P2 asks for a referral now; waiting leaves the gap open.' },
      ],
    },
    hints: ['The register names an owner.', 'C3: the file-services team owns FILE-01.', 'Ask them whether Archive was part of CH-7.'],
    confusion: 'The request goes to the service owner named in the register, with one precise question.',
    success: 'File-services team, one question: was Archive in scope of CH-7?',
  },
  {
    id: 'soc-s11-owner-b',
    moduleId: 'S11',
    skillId: 'soc.decide.owner-next-step',
    evidenceId: EV_CASE_01D.id,
    goal: 'The copies of E41 disagree. What is the next observation needed?',
    ask: {
      kind: 'choose',
      options: opts(
        ['source', "The file service's own record of E41"],
        ['newer', 'Keep the newer copy (R2) and move on'],
        ['both', 'Count them as two changes'],
      ),
      answer: ['source'],
      traps: [
        { ids: ['newer'], code: 'merged-distinct-events', note: 'Choosing a copy silently decides the conflict; the source record settles it.' },
        { ids: ['both'], code: 'copies-counted-as-events', note: 'Same (source, event_id) is one change by contract; the copies conflict.' },
      ],
    },
    hints: ['R1 says read, R2 says write.', 'Which record would settle what E41 really was?', "Ask the owner for the file service's own record of E41."],
    confusion: 'Conflicting copies are flagged and settled at the source, never merged by choice.',
    success: 'The original source record of E41 settles read vs write.',
  },
  {
    id: 'soc-s11-owner-c',
    moduleId: 'S11',
    skillId: 'soc.decide.owner-next-step',
    evidenceId: EV_CASE_FINAL.id,
    goal: 'Which change goes to the owner, and to whom?',
    ask: {
      kind: 'choose',
      options: opts(
        ['e78', 'E78 (13:20 UTC, outside CH-12) → application-services team'],
        ['e79', 'E79 (share link) → application-services team'],
        ['e77', 'E77 → the exports operator'],
      ),
      answer: ['e78'],
      traps: [
        { ids: ['e79'], code: 'title-as-finding', note: 'E79 is at 12:50 UTC, inside CH-13: covered despite its "high" alert.' },
        { ids: ['e77'], code: 'identity-guessed', note: 'E77 is covered (12:40 UTC, CH-12), and a display name is not an owner.' },
      ],
    },
    hints: ['Normalise times, then check each window.', 'CH-12 window ends at 13:00; E78 is 13:20.', 'E78 goes to the application-services team (K4).'],
    confusion: 'A change ref that looks valid still needs its time window to match.',
    success: 'E78 is outside CH-12: ask the application-services team.',
  },
];

export const S11: DrillSet = { evidence: [EV_CASE_01, EV_CASE_01B, EV_CASE_01C, EV_CASE_01D, EV_CASE_FINAL], drills };
