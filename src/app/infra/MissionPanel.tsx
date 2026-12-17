/**
 * Audit mission: question and scope always visible, evidence attach/detach into a
 * local note, conclusion, limitation and next action, the audit worksheet, a
 * 30-second summary exercise (text, no audio) and grading feedback. The model
 * answer and rubrics appear only after submission or an explicit request.
 */
import { useId } from 'react';
import { CONCLUSIONS, CONCLUSION_LABELS, HANDOVER_RUBRIC, LIMITATION_RUBRIC, modelAnswer, worksheetCompleteness, type ViewTarget, type Worksheet } from '@/engine/infra';
import { formatLongDate } from '@/engine/infra';
import { t } from '@/content/ui/strings.en';
import { Button } from '../common/Button';
import { Disclosure } from '../common/Disclosure';
import { Panel } from '../common/Panel';
import { answerOf, type MissionSession } from './useMission';
import { evidenceKindLabel } from './model';
import styles from './infra.module.css';

const WS_FIELDS: readonly { key: keyof Worksheet; label: string }[] = [
  { key: 'scope', label: t.infraWsScope },
  { key: 'criterion', label: t.infraWsCriterion },
  { key: 'evidence', label: t.infraWsEvidence },
  { key: 'observation', label: t.infraWsObservation },
  { key: 'limitation', label: t.infraWsLimitation },
  { key: 'impact', label: t.infraWsImpact },
  { key: 'nextVerification', label: t.infraWsNextVerification },
  { key: 'owner', label: t.infraWsOwner },
];

export function MissionPanel({
  session,
  onEntryPoint,
  onSubmitted,
  compact = false,
  showModeToggle = true,
  onAssisted,
}: {
  session: MissionSession;
  onEntryPoint?: ((target: ViewTarget) => void) | undefined;
  onSubmitted?: ((outcome: 'success' | 'assisted' | 'missed', explanation: string) => void) | undefined;
  compact?: boolean;
  showModeToggle?: boolean;
  /** Called the first time the model answer is requested (independent mode contract). */
  onAssisted?: (() => void) | undefined;
}) {
  const { mission, draft, update, grade, mode } = session;
  const base = useId();
  const criterionText = mission.criterion.replace(/^Local exercise criterion:\s*/, '');
  const completeness = worksheetCompleteness({ attachedEvidence: draft.attached, conclusion: draft.conclusion ?? 'cannot-confirm', worksheet: draft.worksheet });
  const revealed = grade !== null || session.modelShown;
  const model = revealed ? modelAnswer(mission) : null;
  const sentences = draft.oral.split(/[.!?]+/).filter((s) => s.trim().length > 0).length;

  return (
    <div className={`${styles.mission} ${compact ? styles.missionCompact : ''}`}>
      <Panel title={mission.title} tone="paper">
        {showModeToggle && (
          <div className={styles.segmented} role="radiogroup" aria-label={t.infraMode}>
            {(['guided', 'independent'] as const).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={mode === m} className={styles.segment} onClick={() => session.setMode(m)}>
                {m === 'guided' ? t.practiceGuided : t.practiceIndependent}
              </button>
            ))}
          </div>
        )}
        <p className={styles.question}>{mission.question}</p>
        <dl className={styles.stackFacts}>
          <div>
            <dt>{t.infraScopeService}</dt>
            <dd>
              <code>{mission.scope.serviceId}</code> · <code>{mission.scope.guestId}</code>
            </dd>
          </div>
          <div>
            <dt>{t.infraScopeDate}</dt>
            <dd>{formatLongDate(mission.scope.assessmentDate)}</dd>
          </div>
          <div>
            <dt>{t.infraScopePeriod}</dt>
            <dd>
              {mission.scope.periodDays} {t.infraDays}
            </dd>
          </div>
          <div>
            <dt>{mission.criterionLabel}</dt>
            <dd>{criterionText}</dd>
          </div>
        </dl>
        <Disclosure summary={t.infraReminders}>
          <ul className={styles.reminders}>
            {mission.reminders.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </Disclosure>
        {mode === 'independent' && <p className={styles.muted}>{t.infraIndependentNote}</p>}
        {mode === 'guided' && onEntryPoint && (
          <div className={styles.entryPoints}>
            <span className={styles.fieldLabel}>{t.infraEntryPoints}</span>
            {mission.entryPoints.map((ep) => (
              <Button key={ep.label} variant="ghost" onClick={() => onEntryPoint(ep.target)}>
                {ep.label}
              </Button>
            ))}
            <Disclosure summary={t.infraAlternativeRoute}>
              <p className={styles.muted}>{mission.alternativeRoute}</p>
            </Disclosure>
          </div>
        )}
      </Panel>

      <Panel title={t.infraEvidenceNote}>
        <p className={styles.muted}>{t.infraEvidenceNoteHelp}</p>
        <ul className={styles.attachList}>
          {mission.evidence.map((e) => {
            const on = draft.attached.includes(e.id);
            const note = grade?.details.notes[e.id];
            return (
              <li key={e.id} data-attached={on ? 'true' : 'false'}>
                <label>
                  <input type="checkbox" checked={on} onChange={() => session.toggleAttach(e.id)} disabled={grade !== null} />
                  <code>{e.id}</code> <span className={styles.evidenceDate}>{e.date}</span> <span className={styles.badgeKind}>{evidenceKindLabel(e.kind)}</span> <span>{e.title}</span>
                </label>
                {note && <p className={styles.gradeNote}>{note}</p>}
              </li>
            );
          })}
        </ul>
        <p className={styles.muted}>
          {draft.attached.length} {t.infraAttachedCount}
        </p>
      </Panel>

      <Panel title={t.infraConclusion}>
        <fieldset className={styles.radios} disabled={grade !== null}>
          <legend className="visually-hidden">{t.infraConclusion}</legend>
          {CONCLUSIONS.map((c) => (
            <label key={c}>
              <input type="radio" name={`${base}-conclusion`} checked={draft.conclusion === c} onChange={() => update({ conclusion: c })} />
              {CONCLUSION_LABELS[c]}
            </label>
          ))}
        </fieldset>
        <label className={styles.fieldLabel} htmlFor={`${base}-lim`}>
          {t.infraLimitation}
        </label>
        <textarea id={`${base}-lim`} className={styles.textarea} rows={2} value={draft.limitation} onChange={(e) => update({ limitation: e.target.value })} disabled={grade !== null} />
        <label className={styles.fieldLabel} htmlFor={`${base}-next`}>
          {t.infraNextAction}
        </label>
        <textarea id={`${base}-next`} className={styles.textarea} rows={2} value={draft.nextAction} onChange={(e) => update({ nextAction: e.target.value })} disabled={grade !== null} />
      </Panel>

      {!compact && (
        <Disclosure summary={`${t.infraWorksheet} (${completeness.filled.length}/8)`}>
          <div className={styles.worksheet}>
            {WS_FIELDS.map((f) => (
              <label key={f.key} className={styles.wsField}>
                <span>
                  {f.label}
                  {completeness.empty.includes(f.key) && <span className={styles.wsEmpty}> · {t.infraEmpty}</span>}
                </span>
                <textarea rows={2} className={styles.textarea} value={draft.worksheet[f.key]} onChange={(e) => update({ worksheet: { ...draft.worksheet, [f.key]: e.target.value } })} disabled={grade !== null} />
              </label>
            ))}
          </div>
          <p className={styles.muted} role="status">
            {completeness.filled.length === 8 ? t.infraWorksheetComplete : `${t.infraWorksheetMissing} ${completeness.empty.map((k) => WS_FIELDS.find((f) => f.key === k)?.label ?? k).join(', ')}.`}
          </p>
        </Disclosure>
      )}

      <div className={styles.actions}>
        <Button variant="primary" disabled={grade !== null || !answerOf(draft)} onClick={() => {
          const g = session.submit();
          if (g) onSubmitted?.(g.outcome, g.explanation);
        }}>
          {t.infraSubmit}
        </Button>
        {!revealed && (
          <Button
            onClick={() => {
              session.showModel();
              onAssisted?.();
            }}
          >
            {t.infraShowModel}
          </Button>
        )}
        <Button variant="ghost" onClick={session.reset}>
          {t.infraResetMission}
        </Button>
        <Button variant="ghost" onClick={session.newVariant}>
          {t.infraNewVariant}
        </Button>
        {session.assisted && <span className={styles.muted}>{t.assistedNote}</span>}
      </div>

      {grade && (
        <Panel tone={grade.outcome === 'missed' ? 'warning' : 'success'} title={grade.outcome === 'success' ? t.infraOutcomeSuccess : grade.outcome === 'assisted' ? t.infraOutcomeAssisted : t.infraOutcomeMissed}>
          <p>{grade.explanation}</p>
          {grade.misconception && (
            <p>
              <strong>{t.infraMisconception}:</strong> <code>{grade.misconception}</code>
            </p>
          )}
          {grade.details.missing.length > 0 && (
            <p>
              {t.infraMissingDecisive} {grade.details.missing.join(', ')}
            </p>
          )}
        </Panel>
      )}

      {model && (
        <Panel tone="feedback" title={t.infraModelAnswer}>
          <p>
            <strong>{t.infraConclusion}:</strong> {CONCLUSION_LABELS[model.conclusion]}
          </p>
          <p>
            <strong>{t.infraDecisive}:</strong> {model.decisiveEvidence.join(', ') || '—'} · <strong>{t.infraSupporting}:</strong> {model.supportingEvidence.join(', ') || '—'} · <strong>{t.infraIrrelevant}:</strong> {model.irrelevantEvidence.join(', ') || '—'} · <strong>{t.infraContextual}:</strong> {model.contextualEvidence.join(', ') || '—'}
          </p>
          <p>
            <strong>{t.infraHandover}:</strong> {model.handover}
          </p>
          <p>
            <strong>{t.infraLimitation}:</strong> {model.limitation}
          </p>
          <p>
            <strong>{t.infraNextAction}:</strong> {model.nextAction}
          </p>
        </Panel>
      )}

      {!compact && (
        <Panel title={t.infraOralTitle}>
          <p className={styles.muted}>{t.infraOralHelp}</p>
          <textarea className={styles.textarea} rows={4} value={draft.oral} onChange={(e) => update({ oral: e.target.value })} aria-label={t.infraOralTitle} />
          <p className={styles.muted}>
            {sentences} {t.infraSentences}
          </p>
          {revealed ? (
            <>
              <h4 className={styles.h4}>{t.infraSelfCheckHandover}</h4>
              <ul className={styles.rubric}>
                {HANDOVER_RUBRIC.map((r) => (
                  <li key={r.id}>
                    <label>
                      <input type="checkbox" checked={draft.rubricChecks.includes(r.id)} onChange={() => update({ rubricChecks: draft.rubricChecks.includes(r.id) ? draft.rubricChecks.filter((x) => x !== r.id) : [...draft.rubricChecks, r.id] })} />
                      {r.text}
                    </label>
                  </li>
                ))}
              </ul>
              <h4 className={styles.h4}>{t.infraSelfCheckLimitation}</h4>
              <ul className={styles.rubric}>
                {LIMITATION_RUBRIC.map((r) => (
                  <li key={r.id}>
                    <label>
                      <input type="checkbox" checked={draft.rubricChecks.includes(r.id)} onChange={() => update({ rubricChecks: draft.rubricChecks.includes(r.id) ? draft.rubricChecks.filter((x) => x !== r.id) : [...draft.rubricChecks, r.id] })} />
                      {r.text}
                    </label>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className={styles.muted}>{t.infraRubricLater}</p>
          )}
        </Panel>
      )}
    </div>
  );
}
