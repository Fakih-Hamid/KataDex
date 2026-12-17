/**
 * One case on screen as an analyst console: window frame with a title bar (case, scenario clock, filter chips),
 * a toolbar (clock in use, display), the decision question, then alert queue · evidence (table / timeline) ·
 * notebook side panel. ≤960px: three tabbed views sharing one state.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { GLOSSARY, applyOp, datasetOf, getCase, recordsOfAlert, alertsOfEvent, runQuery, type Activity, type FilterField, type SocGradeResult } from '@/engine/soc';
import type { PracticeMode } from '@/engine/shared/types';
import type { AttemptReport } from '@/app/state/contracts';
import { t } from '@/content/ui/strings.en';
import { Button } from '@/app/common/Button';
import { Disclosure } from '@/app/common/Disclosure';
import { LiveRegion } from '@/app/common/LiveRegion';
import { AlertQueue } from './AlertQueue';
import { EvidenceTable, summaryLine, type SessionUpdate } from './EvidenceTable';
import { Icon } from './Icons';
import { Notebook, ACTIVITY_LABEL, reportOf } from './Notebook';
import { liveCase, togglePinned, withLateRecord, type CaseSession, type NarrowTab } from './session';
import { Term } from './Term';
import { Timeline } from './Timeline';
import styles from './Soc.module.css';

export const ALL_ACTIVITIES: readonly Activity[] = ['discover', 'investigate', 'decide', 'handover'];
const SUCCESS_BANNER_MS = 5000;

export function CaseWorkbench({
  session,
  update,
  mode,
  compact = false,
  activities,
  onGraded,
  onAssisted,
  onOpenRack,
  onReset,
  onActivityChange,
  header,
}: {
  session: CaseSession;
  update: SessionUpdate;
  mode: PracticeMode;
  compact?: boolean;
  activities: readonly Activity[];
  onGraded?: ((grade: SocGradeResult, report: AttemptReport) => void) | undefined;
  onAssisted?: (() => void) | undefined;
  onOpenRack?: ((assetId: string, infraDate: string) => void) | undefined;
  onReset: () => void;
  onActivityChange?: ((activity: Activity) => void) | undefined;
  /** Extra controls in the toolbar (case picker). */
  header?: ReactNode;
}) {
  const original = getCase(session.caseId);
  const live = liveCase(session);
  const [announce, setAnnounce] = useState('');
  const [success, setSuccess] = useState<string | null>(null);
  const successTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const result = useMemo(() => (live ? runQuery(datasetOf(live), session.query) : null), [live, session.query]);
  const summaryText = live && result ? summaryLine(result, live, session.query) : '';
  const prevSummary = useRef(summaryText);
  useEffect(() => {
    if (prevSummary.current !== summaryText) {
      prevSummary.current = summaryText;
      setAnnounce(`${t.socSummaryAnnounce} ${summaryText}`);
    }
  }, [summaryText]);
  useEffect(
    () => () => {
      if (successTimer.current) clearTimeout(successTimer.current);
    },
    [],
  );

  if (!original || !live || !result) return <p className={styles.error}>{t.socCaseUnknown}</p>;

  const selectedAlert = session.selectedAlertId ? live.alerts.find((a) => a.alertId === session.selectedAlertId) ?? null : null;
  const highlightedRowIds = selectedAlert ? recordsOfAlert(live, selectedAlert.alertId).map((r) => r.rowId) : [];
  const selectedRow = session.selectedRowId ? live.records.find((r) => r.rowId === session.selectedRowId) ?? null : null;
  const relatedAlertIds = selectedRow ? alertsOfEvent(live, selectedRow.source, selectedRow.eventId).map((a) => a.alertId) : [];

  const selectAlert = (alertId: string) => update({ selectedAlertId: alertId, selectedRowId: null });
  const selectRow = (rowId: string) => {
    const r = live.records.find((x) => x.rowId === rowId);
    update({ selectedRowId: rowId, selectedAlertId: r ? r.alertId : session.selectedAlertId });
  };
  const pin = (id: string) => update((s) => ({ ...s, pinned: togglePinned(s.pinned, id) }));
  const setTab = (tab: NarrowTab) => update({ narrowTab: tab });
  const setActivity = (a: Activity) => {
    update({ activity: a });
    onActivityChange?.(a);
  };

  const graded = (grade: SocGradeResult) => {
    const okCount = grade.checks.filter((c) => c.ok).length;
    setAnnounce(`${t.socGradedAnnounce} ${ACTIVITY_LABEL[grade.activity]} — ${grade.outcome}. ${okCount}/${grade.checks.length} ${t.socChecks.toLowerCase()}. ${grade.explanation}`);
    if (grade.outcome !== 'missed') {
      setSuccess(`${ACTIVITY_LABEL[grade.activity]}: ${grade.outcome === 'assisted' ? t.socOutcomeAssisted : t.socOutcomeSuccess}`);
      if (successTimer.current) clearTimeout(successTimer.current);
      successTimer.current = setTimeout(() => setSuccess(null), SUCCESS_BANNER_MS);
    }
    onGraded?.(grade, reportOf(original, grade));
  };

  const narrowClass = (tab: NarrowTab) => (session.narrowTab === tab ? '' : styles.hiddenNarrow);
  const assetLink = (assetId: string) => live.assetLinks.find((l) => l.assetId === assetId);
  const q = session.query;

  const clockToggle = (
    <span className={styles.scopeItem}>
      <span className={styles.scopeLabel}>
        <Icon name="clock" className={styles.icon} />
        {t.socClockLabel}:
      </span>
      <span className={styles.toggleGroup} role="group" aria-label={t.socClockLabel}>
        <button type="button" className={`${styles.toggleBtn} ${q.clock === 'event' ? styles.toggleBtnActive : ''}`} aria-pressed={q.clock === 'event'} onClick={() => update({ query: applyOp(q, { type: 'clock', clock: 'event' }) })}>
          {t.socClockEvent}
        </button>
        <button type="button" className={`${styles.toggleBtn} ${q.clock === 'ingestion' ? styles.toggleBtnActive : ''}`} aria-pressed={q.clock === 'ingestion'} onClick={() => update({ query: applyOp(q, { type: 'clock', clock: 'ingestion' }) })}>
          {t.socClockIngestion}
        </button>
      </span>
      <Term id="event-time" compact />
      <Term id="ingestion-time" compact />
    </span>
  );
  const displayToggle = (
    <span className={styles.scopeItem}>
      <span className={styles.scopeLabel}>{t.socDisplayLabel}:</span>
      <span className={styles.toggleGroup} role="group" aria-label={t.socDisplayLabel}>
        <button type="button" className={`${styles.toggleBtn} ${q.display === 'original' ? styles.toggleBtnActive : ''}`} aria-pressed={q.display === 'original'} onClick={() => update({ query: applyOp(q, { type: 'display', display: 'original' }) })}>
          {t.socDisplayOriginal}
        </button>
        <button type="button" className={`${styles.toggleBtn} ${q.display === 'utc' ? styles.toggleBtnActive : ''}`} aria-pressed={q.display === 'utc'} onClick={() => update({ query: applyOp(q, { type: 'display', display: 'utc' }) })}>
          {t.socDisplayUtc}
        </button>
      </span>
    </span>
  );

  return (
    <div className={`${styles.root} ${compact ? styles.compact : ''}`}>
      <LiveRegion message={announce} />

      <div className={styles.frame}>
        <div className={styles.titleBar} data-testid="soc-scope">
          <span className={styles.dots} aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span className={styles.titleText}>
            <Term id="case">{t.socCasePicker}</Term>
            <span className={styles.muted} aria-hidden="true">
              ·
            </span>
            {live.title}
          </span>
          <span className={styles.clockChip} title={t.socScenarioClock}>
            <Icon name="clock" className={styles.icon} />
            <span className="visually-hidden">{t.socScenarioClock}: </span>
            {live.scenarioClockUtc}
          </span>
          <span className={styles.scopeItem}>
            <span className={styles.scopeLabel}>
              <Icon name="filter" className={styles.icon} />
              {t.socActiveFilters}:
            </span>
            {result.filters.length === 0 ? (
              <span className={styles.muted}>{t.socNoFilters}</span>
            ) : (
              <span className={styles.chips}>
                {result.filters.map((f) => (
                  <span key={f.id} className={styles.chip}>
                    {f.label}
                    <button
                      type="button"
                      className={styles.chipRemove}
                      aria-label={`${t.socRemoveFilter}: ${f.label}`}
                      onClick={() => update({ query: f.id === 'timeWindow' ? applyOp(q, { type: 'removeTimeWindow' }) : applyOp(q, { type: 'removeFilter', field: f.id as FilterField }) })}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </span>
            )}
          </span>
        </div>
        <div className={styles.toolbar}>
          {header}
          {clockToggle}
          {displayToggle}
        </div>

        <div className={styles.frameBody}>
          <div className={styles.question} data-testid="soc-question">
            <span className={styles.questionLabel}>
              <Icon name="alert" className={styles.icon} />
              {t.socQuestion}
            </span>
            <p className={styles.questionText}>{live.question}</p>
          </div>
          {!compact && (
            <div className={styles.questionLinks}>
              <Disclosure summary={t.socBusinessContext}>
                <p className={styles.tlBody}>{live.businessContext}</p>
              </Disclosure>
              <Disclosure summary={t.socWhyAlert}>
                <p className={styles.notice}>{t.socWhyAlertIntro}</p>
                <ul className={styles.list}>
                  {GLOSSARY.filter((g) => ['alert', 'received-copy', 'source-event', 'case', 'change-register', 'event-time', 'ingestion-time', 'escalation'].includes(g.id)).map((g) => (
                    <li key={g.id}>
                      <strong>{g.term}</strong>: {g.purpose}
                    </li>
                  ))}
                </ul>
              </Disclosure>
            </div>
          )}

          {success && (
            <div className={styles.successBanner} role="status" data-testid="soc-success">
              <Icon name="spark" size={18} className={styles.icon} />
              <span>{success}</span>
              <span className="spacer" style={{ flex: 1 }} />
              <button type="button" className={styles.miniBtn} onClick={() => setSuccess(null)}>
                {t.socDismiss}
              </button>
            </div>
          )}

          {session.lateCase && (
            <p className={`${styles.lateNote} ${styles.notice}`} role="status">
              <strong>{t.socLateAppended}</strong> <span className={styles.mono}>{session.lateCase.records[session.lateCase.records.length - 1]?.rowId}</span> · {t.socLateNote}
            </p>
          )}

          <div className={styles.narrowTabs} role="tablist" aria-label={t.destSoc}>
            {(['queue', 'evidence', 'notebook'] as const).map((tab) => (
              <button key={tab} type="button" role="tab" aria-selected={session.narrowTab === tab} className={`${styles.narrowTab} ${session.narrowTab === tab ? styles.narrowTabActive : ''}`} onClick={() => setTab(tab)}>
                <Icon name={tab === 'queue' ? 'queue' : tab === 'evidence' ? 'table' : 'notebook'} className={styles.icon} />
                {tab === 'queue' ? t.socTabQueue : tab === 'evidence' ? t.socTabEvidence : t.socTabNotebook}
              </button>
            ))}
          </div>

          <div className={`${styles.work} ${!session.notebookOpen ? styles.workCollapsed : ''}`}>
            <section className={`${styles.pane} ${styles.card} ${narrowClass('queue')}`} aria-label={t.socQueue}>
              <AlertQueue alerts={live.alerts} selectedAlertId={session.selectedAlertId} relatedAlertIds={relatedAlertIds} onSelect={selectAlert} />
            </section>

            <section className={`${styles.pane} ${styles.card} ${narrowClass('evidence')}`} aria-label={t.socEvidence}>
              <div className={styles.paneHead}>
                <h2 className={styles.paneTitle}>
                  <Icon name={session.view === 'table' ? 'table' : 'timeline'} className={styles.icon} />
                  {t.socEvidence}
                </h2>
                <span className={styles.toggleGroup} role="group" aria-label={t.socEvidence}>
                  <button type="button" className={`${styles.toggleBtn} ${session.view === 'table' ? styles.toggleBtnActive : ''}`} aria-pressed={session.view === 'table'} onClick={() => update({ view: 'table' })}>
                    <Icon name="table" className={styles.icon} />
                    {t.socViewTable}
                  </button>
                  <button type="button" className={`${styles.toggleBtn} ${session.view === 'timeline' ? styles.toggleBtnActive : ''}`} aria-pressed={session.view === 'timeline'} onClick={() => update({ view: 'timeline' })}>
                    <Icon name="timeline" className={styles.icon} />
                    {t.socViewTimeline}
                  </button>
                </span>
              </div>
              {session.view === 'table' ? (
                <EvidenceTable
                  c={live}
                  session={session}
                  update={update}
                  result={result}
                  highlightedRowIds={highlightedRowIds}
                  onSelectRow={selectRow}
                  onSelectAlert={selectAlert}
                  onPin={pin}
                  onOpenRack={
                    onOpenRack
                      ? (assetId) => {
                          const link = assetLink(assetId);
                          onOpenRack(assetId, link?.infraDate ?? '');
                        }
                      : undefined
                  }
                />
              ) : (
                <Timeline c={live} session={session} update={update} onSelectRow={selectRow} onSelectAlert={selectAlert} />
              )}
            </section>

            <aside className={`${styles.notebook} ${narrowClass('notebook')} ${!session.notebookOpen ? styles.notebookCollapsed : ''}`} aria-label={t.socNotebook}>
              <div className={styles.paneHead}>
                {session.notebookOpen && (
                  <h2 className={styles.paneTitle}>
                    <Icon name="notebook" className={styles.icon} />
                    {t.socNotebook}
                  </h2>
                )}
                {!compact && (
                  <Button variant="ghost" className={styles.collapseBtn} aria-expanded={session.notebookOpen} onClick={() => update({ notebookOpen: !session.notebookOpen })}>
                    <Icon name="notebook" className={styles.icon} />
                    {session.notebookOpen ? t.socCollapseNotebook : t.socExpandNotebook}
                  </Button>
                )}
              </div>
              {session.notebookOpen && (
                <Notebook
                  original={original}
                  live={live}
                  session={session}
                  update={(patch) => {
                    if (typeof patch === 'function') update(patch);
                    else {
                      if (patch.activity && patch.activity !== session.activity) setActivity(patch.activity);
                      const { activity: _a, ...rest } = patch;
                      if (Object.keys(rest).length > 0) update(rest);
                    }
                  }}
                  activities={activities}
                  mode={mode}
                  compact={compact}
                  onGraded={graded}
                  onAssisted={() => onAssisted?.()}
                  onReset={onReset}
                  onLateRecord={compact ? undefined : () => update((s) => withLateRecord(s))}
                  onSelectRow={(id) => {
                    selectRow(id);
                    setTab('evidence');
                  }}
                  onPin={pin}
                />
              )}
            </aside>
          </div>
          <p className={styles.notice}>{t.socDataNotice}</p>
        </div>
      </div>
    </div>
  );
}
