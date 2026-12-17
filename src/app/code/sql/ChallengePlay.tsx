/**
 * One SQL challenge in the tool: owns the lab session of this challenge, runs the learner's SQL with the engine
 * and grades by results. Predictions show the query read-only with the options; once answered right, the query
 * runs and the pipeline opens on the stage that was asked about. Never stores what the learner typed.
 */
import { useMemo, useState } from 'react';
import { createSession, gradeChange, gradePick, gradeQuery, gradeRollback, predictOptions, runSql, targetOf, type ChallengeInstance, type ChangeVerdict, type RunOutput, type SqlGrade } from '@/engine/sql';
import { sq } from '@/content/ui/strings.sql';
import { Button } from '@/app/common/Button';
import { Workbench } from './Workbench';
import s from './Sql.module.css';

export interface ChallengePlayProps {
  readonly challenge: ChallengeInstance;
  readonly hint: number;
  readonly solved: boolean;
  readonly onGrade: (g: SqlGrade) => void;
  readonly onNudge: (text: string) => void;
  readonly showSchema?: boolean;
}

export function isPrediction(c: ChallengeInstance): boolean {
  return c.kind === 'predict' || c.kind === 'choice';
}

export function ChallengePlay({ challenge: c, hint, solved, onGrade, onNudge, showSchema = true }: ChallengePlayProps) {
  const predict = isPrediction(c);
  const [session, setSession] = useState(() => createSession());
  const [sql, setSql] = useState(c.starter);
  // A fix challenge starts by showing its error.
  const [output, setOutput] = useState<RunOutput | null>(() => (c.kind === 'fix' ? runSql(createSession(), c.starter) : null));
  const [wrong, setWrong] = useState<readonly string[]>([]);
  const target = useMemo(() => (c.kind === 'query' || c.kind === 'fix' ? targetOf(c.solution ?? '') : null), [c]);
  const options = useMemo(() => (predict ? predictOptions(c) : []), [c, predict]);
  const assisted = hint > 0;

  const verdict = (v: ChangeVerdict) => {
    if (v.kind === 'grade') onGrade(v.grade);
    else if (v.kind === 'nudge') onNudge(v.text);
  };

  const run = () => {
    if (predict) return;
    const out = runSql(session, sql);
    setSession(out.session);
    setOutput(out);
    if (solved) return;
    if (c.kind === 'query' || c.kind === 'fix') {
      const g = gradeQuery(c, out, assisted);
      if (g !== null) onGrade(g);
    } else if (c.kind === 'change') verdict(gradeChange(c, out.session, assisted));
    else if (c.kind === 'rollback') verdict(gradeRollback(c, out.session, assisted));
  };

  const pick = (id: string) => {
    if (solved) return;
    const g = gradePick(c, id, assisted);
    onGrade(g);
    if (g.correct) {
      const out = runSql(createSession(), c.starter);
      setSession(out.session);
      setOutput(out);
    } else setWrong((w) => (w.includes(id) ? w : [...w, id]));
  };

  const reset = () => {
    setSession(createSession());
    setOutput(null);
  };

  const writes = c.kind === 'change' || c.kind === 'rollback';
  return (
    <div className={s.root} data-challenge={c.scenarioId} data-kind={c.kind}>
      {predict && (
        <div className={s.options} role="group" aria-label={c.goal}>
          <span className={s.optionsLabel}>{sq.predictPick}</span>
          {options.map((o) => (
            <Button
              key={o.id}
              className={s.option}
              disabled={solved || wrong.includes(o.id)}
              data-option-id={o.id}
              data-hint={hint >= 3 && o.correct ? 'true' : undefined}
              onClick={() => pick(o.id)}
            >
              {o.label}
            </Button>
          ))}
        </div>
      )}
      <Workbench
        sql={sql}
        onSql={setSql}
        onRun={run}
        readOnly={predict}
        runDisabled={predict}
        output={output}
        session={session}
        target={target}
        focusStage={predict ? (c.stage ?? null) : null}
        {...(writes ? { onReset: reset } : {})}
        showSchema={showSchema}
      />
    </div>
  );
}
