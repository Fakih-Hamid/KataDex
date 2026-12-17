/**
 * One SQL scenario outside the kata: search "Try it here", review sessions and the pane's scene overlay. Same tool
 * and grading as the kata; reports the first graded answer once (onResult) and the first hint (onAssisted).
 * `resetNonce` restarts the scene with fresh data.
 */
import { useState } from 'react';
import { scenarioById, type SqlGrade } from '@/engine/sql';
import { t } from '@/content/ui/strings.en';
import { sq } from '@/content/ui/strings.sql';
import type { ExerciseProps } from '@/app/state/contracts';
import { Button } from '@/app/common/Button';
import { LiveRegion } from '@/app/common/LiveRegion';
import { ChallengePlay, isPrediction } from './ChallengePlay';
import { HintLine, reportOf } from './SqlKata';
import s from './Sql.module.css';

function Scene({ scenarioId, onResult, onAssisted, compact = false }: ExerciseProps) {
  const c = scenarioById(scenarioId);
  const [hint, setHint] = useState(0);
  const [reported, setReported] = useState(false);
  const [solved, setSolved] = useState(false);
  const [flash, setFlash] = useState<{ text: string; tone: 'ok' | 'miss' | 'nudge' } | null>(null);
  const [why, setWhy] = useState(false);
  if (c === null) return <p role="alert">{sq.unknownScenario} {scenarioId}</p>;

  const onGrade = (g: SqlGrade) => {
    if (solved) return;
    if (!reported) {
      onResult(reportOf(c, g));
      setReported(true);
    }
    setFlash({ text: `${g.correct ? '✓' : '✗'} ${g.explanation}`, tone: g.correct ? 'ok' : 'miss' });
    if (g.correct) setSolved(true);
  };
  const askHint = () => {
    if (hint === 0) onAssisted();
    setHint((h) => Math.min(3, h + 1));
  };

  return (
    <section className={s.root} aria-label={c.goal} data-destination="code" data-testid="sql-exercise">
      <LiveRegion message={flash?.text ?? ''} />
      <div className={s.strip} role="group" aria-label={t.kataStrip}>
        <p className={s.task} data-testid="sql-kata-task">
          {isPrediction(c) ? `${sq.predict} ` : ''}
          {c.goal}
        </p>
        <Button className={s.hintKey} onClick={askHint} aria-label={`${t.kataHint} (${String(hint)}/3)`} disabled={solved || hint >= 3}>
          ?
        </Button>
      </div>
      <div className={s.chips}>
        <button type="button" className={s.chip} aria-expanded={why} onClick={() => setWhy((w) => !w)}>
          {t.kataWhy}
        </button>
      </div>
      {why && (
        <div className={s.card} role="note">
          <p>{c.why}</p>
        </div>
      )}
      {hint > 0 && <HintLine c={c} level={hint} />}
      {flash !== null && (
        <p className={s.flash} data-miss={flash.tone === 'miss'} data-nudge={flash.tone === 'nudge'} data-testid="sql-kata-flash">
          {flash.text}
        </p>
      )}
      <ChallengePlay challenge={c} hint={hint} solved={solved} onGrade={onGrade} onNudge={(text) => setFlash({ text, tone: 'nudge' })} showSchema={!compact} />
    </section>
  );
}

export function SqlExercise(props: ExerciseProps) {
  return <Scene key={`${props.scenarioId}:${String(props.resetNonce ?? 0)}`} {...props} />;
}
