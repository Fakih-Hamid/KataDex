/**
 * Case notebook: activity tabs (Discover / Investigate / Decide / Hand over), the case context shown before
 * grading, pinned evidence, the structured forms, grading feedback, model note and rubric on request.
 * Grading always uses the original case key (a late record is a replay exercise).
 */
import { useId, useState } from 'react';
import {
  DECISIONS,
  HANDOVER_RUBRIC,
  caseFacts,
  evaluatorKey,
  gradeDecide,
  gradeDiscover,
  gradeHandover,
  gradeInvestigate,
  hasEvaluatorKey,
  type Activity,
  type Case,
  type Confidence,
  type Decision,
  type DecideAnswer,
  type HandoverAnswer,
  type ImpactCode,
  type InvestigateAnswer,
  type NextAction,
  type ResponsePriority,
  type SocGradeResult,
} from '@/engine/soc';
import type { PracticeMode } from '@/engine/shared/types';
import type { AttemptReport } from '@/app/state/contracts';
import { t } from '@/content/ui/strings.en';
import { Button } from '@/app/common/Button';
import { Disclosure } from '@/app/common/Disclosure';
import { Select } from '@/app/common/Select';
import { HOST_CANDIDATES, distinctFolders, hasLateRecord, moveItem, registerIds, type CaseSession } from './session';
import type { SessionUpdate } from './EvidenceTable';
import { Icon } from './Icons';
import { Term } from './Term';
import styles from './Soc.module.css';

export const ACTIVITY_LABEL: Record<Activity, string> = {
  discover: t.socActivityDiscover,
  investigate: t.socActivityInvestigate,
  decide: t.socActivityDecide,
  handover: t.socActivityHandover,
};

const DECISION_LABEL: Record<Decision, string> = {
  'close-case': t.socDecClose,
  'verify-with-owner': t.socDecVerify,
  'declare-data-loss': t.socDecLoss,
  'flag-for-review': t.socDecFlag,
};

const CONFIDENCE: readonly { value: Confidence; label: string }[] = [
  { value: 'low', label: t.socConfLow },
  { value: 'medium', label: t.socConfMedium },
  { value: 'high', label: t.socConfHigh },
];
const IMPACTS: readonly { value: ImpactCode; label: string }[] = [
  { value: 'none-established', label: t.socImpactNone },
  { value: 'file-access-suspected', label: t.socImpactSuspected },
  { value: 'file-access-established', label: t.socImpactAccess },
  { value: 'data-loss-established', label: t.socImpactLoss },
];
const NEXT_ACTIONS: readonly { value: NextAction; label: string }[] = [
  { value: 'verify-with-owner', label: t.socNextVerify },
  { value: 'close', label: t.socNextClose },
  { value: 'escalate', label: t.socNextEscalate },
  { value: 'collect-more-records', label: t.socNextCollect },
  { value: 'flag-for-review', label: t.socNextFlag },
];
const PRIORITIES: readonly { value: ResponsePriority; label: string }[] = [
  { value: 'routine', label: t.socPrioRoutine },
  { value: 'before-next-shift', label: t.socPrioNextShift },
  { value: 'immediate', label: t.socPrioImmediate },
];

const OUTCOME_LABEL = { success: t.socOutcomeSuccess, assisted: t.socOutcomeAssisted, missed: t.socOutcomeMissed } as const;

/** First sentence of a grading explanation, for the one-line headline. */
export function headline(explanation: string): string {
  const m = /^(.+?[.!?])(\s|$)/.exec(explanation.trim());
  return m?.[1] ?? explanation.trim();
}

export function reportOf(c: Case, grade: SocGradeResult): AttemptReport {
  const report: AttemptReport = {
    skillId: grade.skillId,
    track: 'soc',
    profile: 'soc-lab',
    variantId: c.id,
    evidence: 'simulated',
    outcome: grade.outcome,
    explanation: grade.explanation,
  };
  if (grade.misconception) report.misconception = grade.misconception;
  if (grade.methodDemonstrated !== undefined) report.methodDemonstrated = grade.methodDemonstrated;
  return report;
}

export function Notebook({
  original,
  live,
  session,
  update,
  activities,
  mode,
  compact,
  onGraded,
  onAssisted,
  onReset,
  onLateRecord,
  onSelectRow,
  onPin,
}: {
  /** The case as published (grading key). */
  original: Case;
  /** The case as seen now (with a late record when appended). */
  live: Case;
  session: CaseSession;
  update: SessionUpdate;
  activities: readonly Activity[];
  mode: PracticeMode;
  compact: boolean;
  onGraded: (grade: SocGradeResult) => void;
  onAssisted: () => void;
  onReset: () => void;
  onLateRecord?: (() => void) | undefined;
  onSelectRow: (rowId: string) => void;
  onPin: (id: string) => void;
}) {
  const [formError, setFormError] = useState<string | null>(null);
  const tabsId = useId();
  const activity = activities.includes(session.activity) ? session.activity : (activities[0] ?? 'decide');
  const grade = session.grades[activity];
  const keyAvailable = hasEvaluatorKey(original.id);
  const key = keyAvailable ? evaluatorKey(original.id) : null;
  const facts = caseFacts(live);
  const ctx = { assisted: session.assisted };

  const setActivity = (a: Activity) => update({ activity: a });

  const submit = () => {
    if (!key) return;
    setFormError(null);
    let result: SocGradeResult;
    switch (activity) {
      case 'discover': {
        if (!session.discover.hostId || !session.discover.explanationChoice) {
          setFormError(t.socDiscoverIncomplete);
          return;
        }
        result = gradeDiscover(original, key, session.discover, ctx);
        break;
      }
      case 'investigate': {
        const n = Number(session.investigate.count);
        if (session.investigate.count.trim() === '' || !Number.isFinite(n)) {
          setFormError(t.socInvestigateIncomplete);
          return;
        }
        const answer: InvestigateAnswer = { distinctChangeCount: n, orderedKeys: session.investigate.orderedKeys, attached: session.pinned };
        if (session.investigate.stateIngestion) answer.ingestionOrder = session.investigate.ingestionOrder;
        if (session.investigate.flagged.length > 0) answer.flaggedConflicts = session.investigate.flagged;
        result = gradeInvestigate(original, key, answer, ctx);
        break;
      }
      case 'decide': {
        if (!session.decide.support || !session.decide.limitation) {
          setFormError(t.socDecideIncomplete);
          return;
        }
        const answer: DecideAnswer = {
          decision: session.decide.decision,
          folder: session.decide.folder === '' ? null : session.decide.folder,
          supportingRecordId: session.decide.support,
          limitation: session.decide.limitation,
        };
        result = gradeDecide(original, key, answer, ctx);
        break;
      }
      case 'handover': {
        const h = session.handover;
        const answer: HandoverAnswer = {
          facts: h.facts,
          confidence: h.confidence,
          contraryEvidence: h.contrary,
          impact: h.impact,
          missingData: h.missing.split('\n').map((x) => x.trim()).filter(Boolean),
          nextAction: h.nextAction,
          linkedEvidence: session.pinned,
          responsePriority: h.priority,
          businessImpact: h.businessImpact,
        };
        result = gradeHandover(original, key, answer, ctx);
        break;
      }
    }
    update((s) => ({ ...s, grades: { ...s.grades, [activity]: result } }));
    onGraded(result);
  };

  const revealModel = () => {
    update({ assisted: true, modelRevealed: true });
    onAssisted();
  };

  const supportOptions = [
    { value: '', label: t.socSupportNone },
    ...session.pinned.map((id) => ({ value: id, label: id })),
    ...registerIds(live)
      .filter((id) => !session.pinned.includes(id))
      .map((id) => ({ value: id, label: `${id} (${t.socRegister.toLowerCase()})` })),
  ];
  const folderOptions = [{ value: '', label: t.socWholeCase }, ...distinctFolders(live).map((f) => ({ value: f, label: f }))];
  const limitationOptions = [{ value: '', label: '—' }, ...live.limitationOptions.map((o) => ({ value: o.id, label: o.label }))];

  const showModel = session.modelRevealed || !!grade;
  const decideRightWrongReason = activity === 'decide' && grade && grade.checks[0]?.ok && grade.outcome === 'missed';

  return (
    <div className={styles.form}>
      {activities.length > 1 && (
        <div role="tablist" aria-label={t.socNotebook} className={styles.activityTabs}>
          {activities.map((a) => (
            <button
              key={a}
              type="button"
              role="tab"
              id={`${tabsId}-${a}`}
              aria-selected={a === activity}
              aria-controls={`${tabsId}-panel`}
              tabIndex={a === activity ? 0 : -1}
              className={`${styles.activityTab} ${session.grades[a] ? styles.activityTabDone : ''}`}
              onClick={() => setActivity(a)}
              onKeyDown={(e) => {
                const i = activities.indexOf(a);
                if (e.key === 'ArrowRight') setActivity(activities[(i + 1) % activities.length] ?? a);
                else if (e.key === 'ArrowLeft') setActivity(activities[(i - 1 + activities.length) % activities.length] ?? a);
                else return;
                e.preventDefault();
              }}
            >
              {ACTIVITY_LABEL[a]}
            </button>
          ))}
        </div>
      )}

      {mode === 'independent' && <p className={styles.notice}>{t.socIndependentNote}</p>}

      <div className={styles.caseFiles}>
      <Disclosure summary={<span><Icon name="notebook" className={styles.icon} /> {t.socCaseFiles} <span className={`${styles.muted} ${styles.small}`}>· {t.socCaseFilesHint}</span></span>}>
      {!compact && (
        <>
          <Disclosure summary={t.socDecisionCriteria} defaultOpen={activity === 'decide'}>
            <ol className={styles.list}>
              {live.decisionCriteria.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ol>
          </Disclosure>
          <Disclosure summary={t.socPlaybook}>
            <ul className={styles.list}>
              {live.playbook.rules.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </Disclosure>
          <Disclosure summary={t.socSourceContract}>
            <p className={styles.tlBody}>{live.sourceContract}</p>
          </Disclosure>
        </>
      )}
      <Disclosure summary={t.socNotShown} defaultOpen={activity === 'decide'}>
        <ul className={styles.list}>
          {live.notShown.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </Disclosure>
      <Disclosure summary={t.socRegister} defaultOpen={activity === 'decide'}>
        <p><Term id="change-register" /></p>
        {live.changeRegister ? (
          <ul className={styles.registerList}>
            {live.changeRegister.map((e) => (
              <li key={e.id} className={styles.registerItem}>
                <button
                  type="button"
                  className={`${styles.miniBtn} ${session.pinned.includes(e.id) ? styles.miniBtnOn : ''}`}
                  aria-pressed={session.pinned.includes(e.id)}
                  onClick={() => onPin(e.id)}
                  aria-label={`${t.socPinRegister} ${e.id}`}
                >
                  {e.id}
                </button>
                <span>
                  <span className={styles.muted}>{e.kind} · </span>
                  {e.text}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.tlBody}>{t.socRegisterUnavailable}</p>
        )}
      </Disclosure>
      {!compact && (
        <Disclosure summary={t.socInventory}>
          <p><Term id="business-owner" /></p>
          <ul className={styles.list}>
            {live.serviceInventory.map((e) => (
              <li key={e.assetId}>
                <span className={styles.mono}>{e.assetId}</span> · {e.kind} · {e.os} · {e.role} · owner: {e.owner} · inventory {e.infraDate}
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
      </Disclosure>
      </div>

      <section aria-label={t.socPinnedEvidence} className={styles.fieldset}>
        <strong className={styles.legend}>{t.socPinnedEvidence}</strong>
        {session.pinned.length === 0 ? (
          <p className={`${styles.notice}`}>{t.socNoPinned}</p>
        ) : (
          <ul className={styles.pinnedList}>
            {session.pinned.map((id) => (
              <li key={id} className={styles.pinnedItem}>
                {live.records.some((r) => r.rowId === id) ? (
                  <button type="button" className={styles.rowButton} style={{ border: 0 }} onClick={() => onSelectRow(id)}>
                    {id}
                  </button>
                ) : (
                  <span>{id}</span>
                )}
                <button type="button" className={styles.miniBtn} style={{ border: 0 }} onClick={() => onPin(id)} aria-label={`${t.socUnpin} ${id}`}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div id={`${tabsId}-panel`} role={activities.length > 1 ? 'tabpanel' : undefined} aria-labelledby={activities.length > 1 ? `${tabsId}-${activity}` : undefined} className={styles.form}>
        {activity === 'discover' && (
          <>
            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>{t.socHostQuestion}</legend>
              <p className={styles.notice}>{t.socHostHint}</p>
              <Select
                label={t.socHostOptions}
                value={session.discover.hostId}
                options={[{ value: '', label: '—' }, ...HOST_CANDIDATES.map((h) => ({ value: h, label: h === 'unknown' ? t.socHostUnknown : h }))]}
                onChange={(v) => update((s) => ({ ...s, discover: { ...s.discover, hostId: v } }))}
              />
            </fieldset>
            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>{t.socWhyHostNotGuest}</legend>
              {live.discoverChoices.map((ch) => (
                <label key={ch.id} className={styles.radio}>
                  <input
                    type="radio"
                    name={`${tabsId}-discover`}
                    value={ch.id}
                    checked={session.discover.explanationChoice === ch.id}
                    onChange={() => update((s) => ({ ...s, discover: { ...s.discover, explanationChoice: ch.id } }))}
                  />
                  <span>{ch.label}</span>
                </label>
              ))}
            </fieldset>
          </>
        )}

        {activity === 'investigate' && (
          <>
            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>{t.socCountQuestion}</legend>
              <label className={styles.field}>
                <span>{t.socChangesCount}</span>
                <input
                  type="number"
                  min={0}
                  className={styles.input}
                  style={{ width: '6em' }}
                  value={session.investigate.count}
                  onChange={(e) => update((s) => ({ ...s, investigate: { ...s.investigate, count: e.target.value } }))}
                />
              </label>
              <p className={styles.notice}>
                {facts.alertCount} {t.socAlertsCount} · {facts.recordCount} {t.socRecordsCount}
              </p>
            </fieldset>
            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>
                <Term id="event-time">{t.socOrderQuestion}</Term>
              </legend>
              <ol className={styles.orderList}>
                {session.investigate.orderedKeys.map((k, i, arr) => (
                  <li key={k} className={styles.orderItem}>
                    <span className={styles.muted}>{i + 1}.</span>
                    <span>{k}</span>
                    <span className="spacer" style={{ flex: 1 }} />
                    <button type="button" className={styles.miniBtn} disabled={i === 0} onClick={() => update((s) => ({ ...s, investigate: { ...s.investigate, orderedKeys: moveItem(s.investigate.orderedKeys, i, -1) } }))} aria-label={`${t.socMoveUp} ${k}`}>
                      ↑
                    </button>
                    <button type="button" className={styles.miniBtn} disabled={i === arr.length - 1} onClick={() => update((s) => ({ ...s, investigate: { ...s.investigate, orderedKeys: moveItem(s.investigate.orderedKeys, i, 1) } }))} aria-label={`${t.socMoveDown} ${k}`}>
                      ↓
                    </button>
                  </li>
                ))}
              </ol>
            </fieldset>
            <fieldset className={styles.fieldset}>
              <label className={styles.radio}>
                <input type="checkbox" checked={session.investigate.stateIngestion} onChange={(e) => update((s) => ({ ...s, investigate: { ...s.investigate, stateIngestion: e.target.checked } }))} />
                <span>
                  <Term id="ingestion-time">{t.socIngestionOptIn}</Term>
                </span>
              </label>
              {session.investigate.stateIngestion && (
                <ol className={styles.orderList} aria-label={t.socIngestionOrder}>
                  {session.investigate.ingestionOrder.map((id, i, arr) => (
                    <li key={id} className={styles.orderItem}>
                      <span className={styles.muted}>{i + 1}.</span>
                      <span>{id}</span>
                      <span style={{ flex: 1 }} />
                      <button type="button" className={styles.miniBtn} disabled={i === 0} onClick={() => update((s) => ({ ...s, investigate: { ...s.investigate, ingestionOrder: moveItem(s.investigate.ingestionOrder, i, -1) } }))} aria-label={`${t.socMoveUp} ${id}`}>
                        ↑
                      </button>
                      <button type="button" className={styles.miniBtn} disabled={i === arr.length - 1} onClick={() => update((s) => ({ ...s, investigate: { ...s.investigate, ingestionOrder: moveItem(s.investigate.ingestionOrder, i, 1) } }))} aria-label={`${t.socMoveDown} ${id}`}>
                        ↓
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </fieldset>
            <p className={styles.notice}>
              {t.socAttached}: <span className={styles.mono}>{session.pinned.length ? session.pinned.join(', ') : '—'}</span>
            </p>
            {facts.conflictingKeys.length > 0 && (
              <fieldset className={styles.fieldset}>
                <legend className={styles.legend}>{t.socFlagConflicts}</legend>
                {facts.changes.map((ch) => (
                  <label key={ch.key} className={styles.radio}>
                    <input
                      type="checkbox"
                      checked={session.investigate.flagged.includes(ch.key)}
                      onChange={(e) =>
                        update((s) => ({
                          ...s,
                          investigate: { ...s.investigate, flagged: e.target.checked ? [...s.investigate.flagged, ch.key] : s.investigate.flagged.filter((k) => k !== ch.key) },
                        }))
                      }
                    />
                    <span className={styles.mono}>{ch.key}</span>
                  </label>
                ))}
              </fieldset>
            )}
          </>
        )}

        {activity === 'decide' && (
          <>
            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>{t.socDecision}</legend>
              {DECISIONS.map((d) => (
                <label key={d} className={styles.radio}>
                  <input type="radio" name={`${tabsId}-decision`} value={d} checked={session.decide.decision === d} onChange={() => update((s) => ({ ...s, decide: { ...s.decide, decision: d } }))} />
                  <span>{DECISION_LABEL[d]}</span>
                </label>
              ))}
            </fieldset>
            <div className={styles.controlsRow}>
              <Select label={t.socFolder} value={session.decide.folder} options={folderOptions} onChange={(v) => update((s) => ({ ...s, decide: { ...s.decide, folder: v } }))} />
              <Select label={t.socSupport} value={session.decide.support} options={supportOptions} onChange={(v) => update((s) => ({ ...s, decide: { ...s.decide, support: v } }))} />
            </div>
            <Select label={t.socLimitation} value={session.decide.limitation} options={limitationOptions} onChange={(v) => update((s) => ({ ...s, decide: { ...s.decide, limitation: v } }))} />
          </>
        )}

        {activity === 'handover' && (
          <>
            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>{t.socFact}s</legend>
              {session.handover.facts.map((f, i) => (
                <label key={i} className={styles.field}>
                  <span>
                    {t.socFact} {i + 1}
                  </span>
                  <input
                    className={styles.input}
                    value={f}
                    onChange={(e) =>
                      update((s) => {
                        const facts = [...s.handover.facts] as [string, string, string];
                        facts[i] = e.target.value;
                        return { ...s, handover: { ...s.handover, facts } };
                      })
                    }
                  />
                </label>
              ))}
            </fieldset>
            <div className={styles.controlsRow}>
              <Select label={t.socConfidence} value={session.handover.confidence} options={CONFIDENCE} onChange={(v) => update((s) => ({ ...s, handover: { ...s.handover, confidence: v } }))} />
              <Select label={t.socImpact} value={session.handover.impact} options={IMPACTS} onChange={(v) => update((s) => ({ ...s, handover: { ...s.handover, impact: v } }))} />
              <Select label={t.socNextAction} value={session.handover.nextAction} options={NEXT_ACTIONS} onChange={(v) => update((s) => ({ ...s, handover: { ...s.handover, nextAction: v } }))} />
            </div>
            <label className={styles.field}>
              <span>{t.socContrary}</span>
              <input className={styles.input} value={session.handover.contrary} onChange={(e) => update((s) => ({ ...s, handover: { ...s.handover, contrary: e.target.value } }))} />
            </label>
            <label className={styles.field}>
              <span>{t.socMissingData}</span>
              <textarea className={`${styles.input} ${styles.textarea}`} value={session.handover.missing} onChange={(e) => update((s) => ({ ...s, handover: { ...s.handover, missing: e.target.value } }))} />
            </label>
            <p className={styles.notice}>
              {t.socLinked}: <span className={styles.mono}>{session.pinned.length ? session.pinned.join(', ') : '—'}</span>
            </p>
            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>
                {t.socPriority} · {t.socBusinessImpact}
              </legend>
              <p className={styles.notice}>{t.socSeparateNote}</p>
              <div className={styles.controlsRow}>
                <Select label={t.socPriority} value={session.handover.priority} options={PRIORITIES} onChange={(v) => update((s) => ({ ...s, handover: { ...s.handover, priority: v } }))} />
                <label className={styles.field}>
                  <span>{t.socBusinessImpact}</span>
                  <input className={styles.input} value={session.handover.businessImpact} onChange={(e) => update((s) => ({ ...s, handover: { ...s.handover, businessImpact: e.target.value } }))} />
                </label>
              </div>
            </fieldset>
          </>
        )}

        {formError && (
          <p className={styles.error} role="alert">
            {formError}
          </p>
        )}

        <div className={styles.actions}>
          <Button variant="primary" onClick={submit} disabled={!keyAvailable}>
            {t.socSubmit}
          </Button>
          {!session.modelRevealed && (
            <Button variant="ghost" onClick={revealModel} title={t.socAssistedNote}>
              {t.socShowModel}
            </Button>
          )}
          <Button variant="ghost" onClick={onReset}>
            {t.socResetCase}
          </Button>
          {onLateRecord && hasLateRecord(original.id) && (
            <Button onClick={onLateRecord} disabled={!!session.lateCase}>
              {t.socLateRecord}
            </Button>
          )}
        </div>
        {session.assisted && !grade && <p className={styles.notice}>{t.assistedNote}</p>}

        {grade && (
          <section aria-label={`${t.socGradedAnnounce} ${ACTIVITY_LABEL[activity]}`} className={styles.fieldset} data-testid="soc-grade">
            <p className={styles.outcome}>
              <Icon name={grade.outcome === 'missed' ? 'alert' : 'check'} className={styles.icon} />
              {ACTIVITY_LABEL[activity]} · {OUTCOME_LABEL[grade.outcome]} — {decideRightWrongReason ? t.socRightDecisionWrongReason : headline(grade.explanation)}
            </p>
            <ul className={styles.checks}>
              {grade.checks.map((ch) => (
                <li key={ch.id} className={ch.ok ? styles.checkOk : styles.checkNo}>
                  <span className="visually-hidden">{ch.ok ? t.socCheckOk : t.socCheckNotOk}: </span>
                  {ch.ok ? ch.note.split('. ')[0] : ch.note}
                </li>
              ))}
            </ul>
            <Disclosure summary={t.resultWhy}>
              <p className={styles.tlBody}>{grade.explanation}</p>
              {grade.misconception && (
                <p className={styles.small}>
                  {t.socMisconception}: <span className={styles.mono}>{grade.misconception}</span>
                </p>
              )}
              {session.lateCase && <p className={styles.notice}>{t.socGradedWith}</p>}
            </Disclosure>
          </section>
        )}

        {showModel && key && (
          <section aria-label={t.socModelNote} className={styles.fieldset}>
            <strong className={styles.legend}>{t.socModelNote}</strong>
            <p className={styles.tlBody}>{key.handover.modelNote}</p>
            <strong className={styles.small}>{t.socRubric}</strong>
            <ol className={styles.rubric}>
              {HANDOVER_RUBRIC.map((r) => (
                <li key={r.id}>
                  {r.criterion} <span className={styles.muted}>({t.socRubricHint} {r.hint})</span>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
    </div>
  );
}
