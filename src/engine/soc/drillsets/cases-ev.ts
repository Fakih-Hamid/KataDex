/** Evidence sets built from the reference cases, shared by S01, S11 and S12. */
import { evidenceFromCase } from '../drill-case.ts';
import type { EvidenceSet } from '../drill-types.ts';

export const EV_CASE_01: EvidenceSet = evidenceFromCase('soc-ev-case-01', 'soc-01');
export const EV_CASE_01B: EvidenceSet = evidenceFromCase('soc-ev-case-01b', 'soc-01-b');
export const EV_CASE_01C: EvidenceSet = evidenceFromCase('soc-ev-case-01c', 'soc-01-c');
export const EV_CASE_01D: EvidenceSet = evidenceFromCase('soc-ev-case-01d', 'soc-01-d');
export const EV_CASE_FINAL: EvidenceSet = evidenceFromCase('soc-ev-case-final', 'soc-final-a');

/** soc-01 after a late copy of E42 (R4) arrives just before the scenario clock. */
export const EV_CASE_01_LATE_COPY: EvidenceSet = evidenceFromCase('soc-ev-case-01-late-copy', 'soc-01', {
  title: 'Three alerts on FILE-01 · a late record arrives',
  records: [
    {
      rowId: 'R4',
      alertId: 'A4',
      source: 'files',
      eventId: 'E42',
      asset: 'FILE-01',
      folder: 'Archive',
      action: 'read_access_added',
      eventTime: '2025-06-15T09:03:00Z',
      ingestedUtc: '2025-06-15T09:58:00Z',
      changeRef: 'CH-7',
      category: 'permission-change',
      result: 'success',
      payloadHash: 'p-e42',
    },
  ],
  alerts: [{ alertId: 'A4', title: 'Possible unauthorised access to FILE-01 \\ Archive (late copy)', severity: 'high', rowIds: ['R4'], asset: 'FILE-01' }],
});

/** soc-01 after the owner answers the verification request (C5). */
export const EV_CASE_01_OWNER: EvidenceSet = evidenceFromCase('soc-ev-case-01-owner', 'soc-01', {
  title: 'Three alerts on FILE-01 · the owner answers',
  register: [
    {
      id: 'C5',
      kind: 'statement',
      changeRef: 'CH-7',
      asset: 'FILE-01',
      folder: 'Archive',
      text: 'File-services team (owner): read access on Archive was part of the CH-7 work and was applied at 09:03 UTC on purpose.',
    },
  ],
});

/** soc-final-a after a new event (E80) on Uploads arrives without a change reference. */
export const EV_CASE_FINAL_NEW: EvidenceSet = evidenceFromCase('soc-ev-case-final-new', 'soc-final-a', {
  title: 'Four alerts on APP-02 · a new record arrives',
  records: [
    {
      rowId: 'F5',
      alertId: 'B5',
      source: 'app',
      eventId: 'E80',
      asset: 'APP-02',
      folder: 'Uploads',
      action: 'share_link_created',
      eventTime: '2025-06-15T13:40:00Z',
      ingestedUtc: '2025-06-15T13:41:00Z',
      changeRef: null,
      category: 'sharing-change',
      result: 'success',
      payloadHash: 'p-e80',
      actor: { displayName: 'Exports Operator', userId: 'u-1042' },
    },
  ],
  alerts: [{ alertId: 'B5', title: 'External share link created on APP-02 Uploads', severity: 'high', rowIds: ['F5'], asset: 'APP-02' }],
});
