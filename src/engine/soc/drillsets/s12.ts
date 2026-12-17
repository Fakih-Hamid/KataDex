/**
 * S12 · Hand over to the next shift. Pick the handover line that stays within the evidence, then update the
 * handover when a new record arrives (a late copy, the owner's answer, a new change).
 */
import type { Drill, DrillSet } from '../drill-types.ts';
import { opts } from './build.ts';
import { EV_CASE_01, EV_CASE_01C, EV_CASE_01_LATE_COPY, EV_CASE_01_OWNER, EV_CASE_FINAL, EV_CASE_FINAL_NEW } from './cases-ev.ts';

const drills: Drill[] = [
  {
    id: 'soc-s12-handover-a',
    moduleId: 'S12',
    skillId: 'soc.handover.provisional',
    evidenceId: EV_CASE_01.id,
    goal: 'Pick the handover line that stays within the evidence.',
    ask: {
      kind: 'choose',
      options: opts(
        ['ok', 'Two changes; CH-7 covers Reports; Archive awaits the owner; no file read shown.'],
        ['incident', 'Archive was accessed without approval: incident declared.'],
        ['three', 'Three changes on FILE-01, all covered by CH-7.'],
        ['closed', 'Closed: CH-7 covers FILE-01.'],
      ),
      answer: ['ok'],
      traps: [
        { ids: ['incident'], code: 'exceeded-evidence', note: 'No record shows access; a missing approval is a gap to verify.' },
        { ids: ['three'], code: 'alerts-equal-incidents', note: 'Three alerts, two changes; and CH-7 covers Reports only.' },
        { ids: ['closed'], code: 'closed-without-owner-check', note: 'CH-7 is for Reports; Archive is not covered.' },
      ],
    },
    hints: ['A good line states facts, gaps and the next step.', 'Count changes, name the coverage, say what is not shown.', 'The provisional line: two changes, one covered, one to verify, no access shown.'],
    confusion: 'A handover keeps the conclusion provisional: facts, the open question and who answers it.',
    success: 'Facts, coverage, the open point and what is not shown, in one line.',
  },
  {
    id: 'soc-s12-handover-b',
    moduleId: 'S12',
    skillId: 'soc.handover.provisional',
    evidenceId: EV_CASE_01C.id,
    goal: 'Pick the handover line that stays within the evidence.',
    ask: {
      kind: 'choose',
      options: opts(
        ['ok', 'Two changes; register down, coverage unknown; both to the owner.'],
        ['covered', 'Two changes, both covered by CH-7 (change_ref on the records).'],
        ['nothing', 'Register down: nothing can be said, wait.'],
      ),
      answer: ['ok'],
      traps: [
        { ids: ['covered'], code: 'closed-without-owner-check', note: 'The change_ref field is a claim; only the register can confirm it.' },
        { ids: ['nothing'], code: 'known-treated-as-unknown', note: 'The records still show two changes and their times; say so.' },
      ],
    },
    hints: ['What is still known without the register?', 'Two changes, times, folders.', 'Coverage is unknown: both go to the owner.'],
    confusion: 'A missing source limits the conclusion; it does not erase what the records show.',
    success: 'Known facts stated, unknown coverage flagged, owner named.',
  },
  {
    id: 'soc-s12-handover-c',
    moduleId: 'S12',
    skillId: 'soc.handover.provisional',
    evidenceId: EV_CASE_FINAL.id,
    goal: 'Pick the handover line that stays within the evidence.',
    ask: {
      kind: 'choose',
      options: opts(
        ['ok', 'Three changes; E77, E79 covered; E78 outside CH-12, to verify; F2/F4 actor unresolved.'],
        ['operator', 'Exports Operator (u-1042) made all four changes.'],
        ['leak', 'Partner link used to export data: escalate.'],
      ),
      answer: ['ok'],
      traps: [
        { ids: ['operator'], code: 'identity-guessed', note: 'F2 and F4 carry only a display name; no user id resolves them.' },
        { ids: ['leak'], code: 'inferred-file-access', note: 'No record shows the link being used.' },
      ],
    },
    hints: ['Count, coverage, the gap, the uncertain identity.', 'E78 is 13:20 UTC; CH-12 ends at 13:00.', 'Three changes, two covered, one to verify, actor of F2/F4 unresolved.'],
    confusion: 'A display name without a user id stays unresolved in the handover.',
    success: 'Supported facts plus the two open points: E78 and the unresolved actor.',
  },
  // Update after a new record
  {
    id: 'soc-s12-update-a',
    moduleId: 'S12',
    skillId: 'soc.handover.update',
    evidenceId: EV_CASE_01_LATE_COPY.id,
    goal: 'R4 just arrived. What changes in the handover?',
    ask: {
      kind: 'choose',
      options: opts(['same', 'Nothing material: R4 is another copy of E42'], ['three', 'Three changes now'], ['twice', 'Archive was changed twice']),
      answer: ['same'],
      traps: [
        { ids: ['three', 'twice'], code: 'copies-counted-as-events', note: 'R4 carries files:E42 with the same content as R3: one change, two copies.' },
      ],
      strip: true,
    },
    hints: ['Check R4 source and event_id.', 'files:E42, same payload as R3.', 'Still two changes; note the late copy.'],
    confusion: 'A late copy adds an alert, not a change.',
    success: 'Still two changes; R4 is a late copy of E42.',
  },
  {
    id: 'soc-s12-update-b',
    moduleId: 'S12',
    skillId: 'soc.handover.update',
    evidenceId: EV_CASE_01_OWNER.id,
    goal: 'The owner answered (C5). Update the handover.',
    ask: {
      kind: 'choose',
      options: opts(
        ['update', 'Archive explained by the owner (C5): close with C5 as reason'],
        ['keep', 'Keep it open: Archive still has no approval'],
        ['escalate', 'Escalate: the owner admits the change'],
      ),
      answer: ['update'],
      traps: [
        { ids: ['keep'], code: 'conclusion-not-updated', note: 'P2 asked for the owner\'s verification; C5 is that answer.' },
        { ids: ['escalate'], code: 'exceeded-evidence', note: 'A confirmed planned change is not an incident.' },
      ],
    },
    hints: ['What was the open question?', 'C5 answers it: Archive was part of CH-7.', 'Update: close, citing C5.'],
    confusion: 'A handover is updated when the awaited record arrives.',
    success: 'Updated: the owner answered, C5 is the reason for closure.',
  },
  {
    id: 'soc-s12-update-c',
    moduleId: 'S12',
    skillId: 'soc.handover.update',
    evidenceId: EV_CASE_FINAL_NEW.id,
    goal: 'F5 just arrived. What changes in the handover?',
    ask: {
      kind: 'choose',
      options: opts(
        ['new', 'A fourth change, E80, uncovered: add it for the owner'],
        ['copy', 'Another copy of E79: nothing new'],
        ['incident', 'A second share link: declare an incident'],
      ),
      answer: ['new'],
      traps: [
        { ids: ['copy'], code: 'merged-distinct-events', note: 'F5 carries E80, a new event id, at 13:40 UTC with no change reference.' },
        { ids: ['incident'], code: 'exceeded-evidence', note: 'An uncovered change goes to the owner; nothing shows the link used.' },
      ],
    },
    hints: ['Check F5 event_id.', 'E80 is new; does any approval cover 13:40 on Uploads?', 'A new uncovered change for the application-services team.'],
    confusion: 'A new event id is a new change, even with the same title and folder.',
    success: 'Updated: E80 is a fourth change, uncovered, for the owner.',
  },
];

export const S12: DrillSet = { evidence: [EV_CASE_01, EV_CASE_01C, EV_CASE_FINAL, EV_CASE_01_LATE_COPY, EV_CASE_01_OWNER, EV_CASE_FINAL_NEW], drills };
