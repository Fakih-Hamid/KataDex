/**
 * Evidence sets derived from the reference cases (soc-01 family, soc-final-a), so the drills of the original
 * skills play on exactly the records, alerts, register and playbook of the case workbench.
 */
import { getCase } from './cases.ts';
import type { DrillRow, EvidenceSet } from './drill-types.ts';
import type { Case, ChangeRecord, ReceivedRecord } from './types.ts';

function windowText(c: ChangeRecord): string {
  if (!c.windowStartUtc || !c.windowEndUtc) return '';
  return `${c.windowStartUtc.slice(11, 16)}–${c.windowEndUtc.slice(11, 16)} UTC`;
}

function recordRow(r: ReceivedRecord): DrillRow {
  return {
    id: r.rowId,
    cells: {
      row: r.rowId,
      alert: r.alertId,
      source: r.source,
      event: r.eventId,
      asset: r.asset,
      folder: r.folder,
      action: r.action,
      event_time: r.eventTime ?? '(missing)',
      ingested: r.ingestedUtc,
      change_ref: r.changeRef ?? '—',
      actor: r.actor ? `${r.actor.displayName}${r.actor.userId ? ` (${r.actor.userId})` : ''}` : '—',
    },
  };
}

function registerRow(c: ChangeRecord): DrillRow {
  return {
    id: c.id,
    cells: { id: c.id, kind: c.kind, change_ref: c.changeRef ?? '—', folder: c.folder ?? '—', window: windowText(c) || '—', text: c.text },
  };
}

/** Build an evidence set from a case, optionally with late records and register lines appended. */
export function evidenceFromCase(
  id: string,
  caseId: string,
  extra: { records?: readonly ReceivedRecord[]; register?: readonly ChangeRecord[]; alerts?: Case['alerts']; title?: string; context?: string } = {},
): EvidenceSet {
  const c = getCase(caseId);
  if (!c) throw new Error(`unknown case ${caseId}`);
  const records = [...c.records, ...(extra.records ?? [])];
  const register = c.changeRegister === null ? null : [...c.changeRegister, ...(extra.register ?? [])];
  const alerts = [...c.alerts, ...(extra.alerts ?? [])];
  const hasActor = records.some((r) => r.actor);
  const set: EvidenceSet = {
    id,
    title: extra.title ?? c.title,
    clockUtc: c.scenarioClockUtc,
    context: extra.context ?? c.businessContext,
    policy: c.playbook.rules.map((text, i) => ({ id: `P${String(i + 1)}`, text })),
    alerts: alerts.map((a) => ({ id: a.alertId, title: a.title, severity: a.severity, asset: a.asset, meta: [`rows ${a.rowIds.join(', ')}`] })),
    tables: [
      {
        id: 'records',
        title: 'Received records',
        note: 'One row per received copy. source + event_id identifies one change.',
        timeKey: 'event_time',
        columns: [
          { key: 'row', label: 'row_id', mono: true },
          { key: 'alert', label: 'alert_id', mono: true },
          { key: 'source', label: 'source', mono: true },
          { key: 'event', label: 'event_id', mono: true },
          { key: 'asset', label: 'asset', mono: true },
          { key: 'folder', label: 'folder' },
          { key: 'action', label: 'action', mono: true },
          { key: 'event_time', label: 'event_time', mono: true },
          { key: 'ingested', label: 'ingested_utc', mono: true },
          { key: 'change_ref', label: 'change_ref', mono: true },
          ...(hasActor ? [{ key: 'actor', label: 'actor' }] : []),
        ],
        rows: records.map(recordRow),
      },
      register === null
        ? {
            id: 'register',
            title: 'Change register',
            note: 'Unavailable in this scenario: approvals cannot be read.',
            columns: [{ key: 'text', label: 'status' }],
            rows: [{ id: 'REG-DOWN', cells: { text: 'The change register service is down for maintenance.' } }],
          }
        : {
            id: 'register',
            title: 'Change register',
            columns: [
              { key: 'id', label: 'id', mono: true },
              { key: 'kind', label: 'kind' },
              { key: 'change_ref', label: 'change_ref', mono: true },
              { key: 'folder', label: 'folder' },
              { key: 'window', label: 'window', mono: true },
              { key: 'text', label: 'text' },
            ],
            rows: register.map(registerRow),
          },
    ],
  };
  return set;
}
