/**
 * "Show me where" drill: question, answer control by shape, grading. The expected
 * answer is computed only at grading time or on explicit request (marks assisted).
 */
import { useId, useState } from 'react';
import { drillExpected, gradeDrill, type Drill, type DrillAnswer, type DrillGrade } from '@/engine/infra';
import { t } from '@/content/ui/strings.en';
import { Button } from '../common/Button';
import { Panel } from '../common/Panel';
import styles from './infra.module.css';

export function DrillCard({
  drill,
  onGraded,
  onOpenEntry,
  independent = false,
  onAssisted,
  resetKey,
}: {
  drill: Drill;
  onGraded?: ((grade: DrillGrade) => void) | undefined;
  onOpenEntry?: (() => void) | undefined;
  independent?: boolean;
  onAssisted?: (() => void) | undefined;
  resetKey?: string | number | undefined;
}) {
  return <DrillInner key={`${drill.id}:${drill.seed}:${resetKey ?? ''}`} drill={drill} onGraded={onGraded} onOpenEntry={onOpenEntry} independent={independent} onAssisted={onAssisted} />;
}

function DrillInner({ drill, onGraded, onOpenEntry, independent, onAssisted }: { drill: Drill; onGraded?: ((grade: DrillGrade) => void) | undefined; onOpenEntry?: (() => void) | undefined; independent: boolean; onAssisted?: (() => void) | undefined }) {
  const base = useId();
  const [answer, setAnswer] = useState<DrillAnswer>({});
  const [grade, setGrade] = useState<DrillGrade | null>(null);
  const [assisted, setAssisted] = useState(false);
  const [revealed, setRevealed] = useState(false);

  const ready = (): boolean => {
    switch (drill.answerShape) {
      case 'single':
        return answer.choice !== undefined;
      case 'multi':
        return (answer.choices?.length ?? 0) > 0;
      case 'number':
        return answer.number !== undefined && !Number.isNaN(answer.number);
      case 'fields':
        return (drill.fields ?? []).every((f) => (answer.fields?.[f] ?? '').trim().length > 0);
    }
  };

  const submit = (): void => {
    const g = gradeDrill(drill, answer, { assisted });
    setGrade(g);
    onGraded?.(g);
  };

  const expected = revealed ? drillExpected(drill) : null;

  return (
    <div className={styles.drill}>
      <p className={styles.question}>{drill.question}</p>
      <p className={styles.muted}>
        <code>{drill.id}</code> · {t.infraScenarioTime}: <code>{drill.date}</code> · {t.infraModule} {drill.moduleId}
      </p>
      <p className={styles.muted}>
        <strong>{t.infraWhyThisView}</strong> {drill.reason}
      </p>
      {onOpenEntry && (
        <Button variant="ghost" onClick={onOpenEntry}>
          {t.infraOpenEntryPoint} ({drill.entryPoint.view} · {drill.entryPoint.id})
        </Button>
      )}

      <fieldset className={styles.radios} disabled={grade !== null}>
        <legend className="visually-hidden">{t.infraYourAnswer}</legend>
        {drill.answerShape === 'single' &&
          drill.choices?.map((c) => (
            <label key={c.id}>
              <input type="radio" name={`${base}-choice`} checked={answer.choice === c.id} onChange={() => setAnswer({ choice: c.id })} />
              {c.label}
            </label>
          ))}
        {drill.answerShape === 'multi' &&
          drill.choices?.map((c) => {
            const on = answer.choices?.includes(c.id) ?? false;
            return (
              <label key={c.id}>
                <input type="checkbox" checked={on} onChange={() => setAnswer({ choices: on ? (answer.choices ?? []).filter((x) => x !== c.id) : [...(answer.choices ?? []), c.id] })} />
                {c.label}
              </label>
            );
          })}
        {drill.answerShape === 'number' && (
          <label>
            {t.infraNumberOfUnits}
            <input type="number" min={1} max={12} className={styles.input} value={answer.number ?? ''} onChange={(e) => setAnswer(e.target.value === '' ? {} : { number: Number(e.target.value) })} />
          </label>
        )}
        {drill.answerShape === 'fields' &&
          drill.fields?.map((f) => (
            <label key={f}>
              <code>{f}</code>
              <input type="text" className={styles.input} autoComplete="off" value={answer.fields?.[f] ?? ''} onChange={(e) => setAnswer({ fields: { ...(answer.fields ?? {}), [f]: e.target.value } })} />
            </label>
          ))}
      </fieldset>

      <div className={styles.actions}>
        <Button variant="primary" disabled={grade !== null || !ready()} onClick={submit}>
          {t.infraSubmit}
        </Button>
        {!revealed && (
          <Button
            onClick={() => {
              setAssisted(true);
              setRevealed(true);
              onAssisted?.();
            }}
          >
            {independent ? t.infraShowModel : t.showAnswer}
          </Button>
        )}
        {assisted && <span className={styles.muted}>{t.assistedNote}</span>}
      </div>

      {grade && (
        <Panel tone={grade.outcome === 'missed' ? 'warning' : 'success'} title={grade.outcome === 'success' ? t.infraOutcomeSuccess : grade.outcome === 'assisted' ? t.infraOutcomeAssisted : t.infraOutcomeMissed}>
          <p>{grade.explanation}</p>
          {grade.misconception && (
            <p>
              <strong>{t.infraMisconception}:</strong> <code>{grade.misconception}</code>
            </p>
          )}
        </Panel>
      )}
      {expected && !grade && (
        <Panel tone="feedback" title={t.infraModelAnswer}>
          <p>
            {expected.single && <code>{expected.single}</code>}
            {expected.multi && <code>{expected.multi.join(', ')}</code>}
            {expected.number !== undefined && <code>{expected.number}</code>}
            {expected.fields && <code>{Object.entries(expected.fields).map(([k, v]) => `${k}: ${v}`).join(' · ')}</code>}
          </p>
          <p>{expected.explanation}</p>
        </Panel>
      )}
    </div>
  );
}
