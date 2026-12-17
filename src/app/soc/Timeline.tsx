/**
 * Timeline view: distinct changes (grouped by source:event_id) ordered on the event clock, every received copy
 * kept as a chip, coverage and conflicts stated in text. A toggle shows the received copies in ingestion order.
 * Visually distinct from the table; no telemetry is invented.
 */
import { caseFacts, changeKey, formatClock, sortByClock, type Case, type CoverageStatus } from '@/engine/soc';
import { t } from '@/content/ui/strings.en';
import type { CaseSession } from './session';
import type { SessionUpdate } from './EvidenceTable';
import { Term } from './Term';
import styles from './Soc.module.css';

const COV_LABEL: Record<CoverageStatus, string> = {
  covered: t.socCoverageCovered,
  uncovered: t.socCoverageUncovered,
  'register-unavailable': t.socCoverageUnavailable,
};
const COV_CLASS: Record<CoverageStatus, string> = {
  covered: styles.covCovered ?? '',
  uncovered: styles.covUncovered ?? '',
  'register-unavailable': styles.covUnavailable ?? '',
};

export function Timeline({
  c,
  session,
  update,
  onSelectRow,
  onSelectAlert,
}: {
  c: Case;
  session: CaseSession;
  update: SessionUpdate;
  onSelectRow: (rowId: string) => void;
  onSelectAlert: (alertId: string) => void;
}) {
  const facts = caseFacts(c);
  const byIngestion = session.timelineClock === 'ingestion';
  const display = session.query.display;

  return (
    <div className={styles.pane}>
      <div className={styles.viewToggle}>
        <span className={styles.toggleGroup} role="group" aria-label={t.socClockLabel}>
          <button type="button" className={`${styles.toggleBtn} ${!byIngestion ? styles.toggleBtnActive : ''}`} aria-pressed={!byIngestion} onClick={() => update({ timelineClock: 'event' })}>
            {t.socTimelineOrderEvent}
          </button>
          <button type="button" className={`${styles.toggleBtn} ${byIngestion ? styles.toggleBtnActive : ''}`} aria-pressed={byIngestion} onClick={() => update({ timelineClock: 'ingestion' })}>
            {t.socTimelineOrderIngestion}
          </button>
        </span>
        <span className={`${styles.small} ${styles.muted}`}>
          {facts.alertCount} {t.socAlertsCount} · {facts.recordCount} {t.socRecordsCount} · {facts.distinctChangeCount} {t.socChangesCount}
        </span>
      </div>
      <p className={styles.notice}>{byIngestion ? t.socTimelineIngestionIntro : t.socTimelineIntro}</p>

      {!byIngestion ? (
        <ol className={styles.tl} aria-label={t.socTimelineOrderEvent}>
          {facts.changes.map((ch) => (
            <li key={ch.key} className={styles.tlItem}>
              <div className={styles.tlHead}>
                <span className={styles.tlKey}>{ch.key}</span>
                <span className={styles.tlTime}>{ch.eventTimeUtc ?? <span className={styles.flag}>{formatClock(null, { clock: 'utc' })}</span>}</span>
                <span className={`${styles.cov} ${COV_CLASS[ch.coverage.status]}`}>{COV_LABEL[ch.coverage.status]}</span>
                {ch.conflict && (
                  <span className={styles.conflictBadge}>
                    {t.socConflict} {ch.conflict.fields.join(', ')}
                  </span>
                )}
              </div>
              <p className={styles.tlBody}>
                <span className={styles.mono}>{ch.asset}</span> · {ch.folder} · <span className={styles.mono}>{ch.action}</span> · {t.socColChangeRef}:{' '}
                <span className={styles.mono}>{ch.changeRef ?? t.socNoValue}</span>
              </p>
              {(ch.coverage.matchedApprovalId || ch.coverage.mismatches.length > 0) && (
                <p className={`${styles.tlBody} ${styles.small}`}>
                  {ch.coverage.matchedApprovalId && (
                    <>
                      {t.socMatchedApproval}: <span className={styles.mono}>{ch.coverage.matchedApprovalId}</span>
                    </>
                  )}
                  {ch.coverage.mismatches.length > 0 && (
                    <>
                      {ch.coverage.matchedApprovalId ? ' · ' : ''}
                      {t.socMismatches}: {ch.coverage.mismatches.join(', ')}
                    </>
                  )}
                </p>
              )}
              <div className={styles.tlCopies}>
                <Term id="received-copy">{t.socCopies}</Term>
                {ch.copies.map((id) => {
                  const r = c.records.find((x) => x.rowId === id);
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`${styles.idChip} ${styles.idChipBtn} ${id === session.selectedRowId ? styles.idChipOn : ''}`}
                      onClick={() => onSelectRow(id)}
                      title={r ? `${t.socColIngested} ${r.ingestedUtc}` : undefined}
                    >
                      {id}
                      {r ? <span className={styles.muted}>&nbsp;· {r.ingestedUtc.slice(11, 16)}Z</span> : null}
                    </button>
                  );
                })}
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <ol className={styles.tlArrival} aria-label={t.socTimelineOrderIngestion}>
          {sortByClock(c.records, 'ingestion').map((r, i) => (
            <li key={r.rowId} className={styles.tlArrivalItem}>
              <span className={styles.muted}>{i + 1}.</span>
              <span className={styles.tlTime}>{r.ingestedUtc}</span>
              <button type="button" className={`${styles.idChip} ${styles.idChipBtn} ${r.rowId === session.selectedRowId ? styles.idChipOn : ''}`} onClick={() => onSelectRow(r.rowId)}>
                {r.rowId}
              </button>
              <span>
                {t.socCopyOf} <span className={styles.tlKey}>{changeKey(r)}</span>
              </span>
              <span className={styles.muted}>
                {t.socColEventTime}: <span className={styles.mono}>{formatClock(r.eventTime, { clock: display })}</span>
              </span>
              <button type="button" className={`${styles.idChip} ${styles.idChipBtn} ${r.alertId === session.selectedAlertId ? styles.idChipOn : ''}`} onClick={() => onSelectAlert(r.alertId)}>
                {r.alertId}
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
