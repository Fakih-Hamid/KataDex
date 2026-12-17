/**
 * One Python scenario outside the kata: search "Try it here", review sessions and the pane's scene overlay. Same
 * lab and grading as the kata; reports the first graded answer once (onResult) and the first hint (onAssisted).
 * `resetNonce` restarts the scene with a new variant.
 */
import { useMemo, useState } from 'react';
import { challengeForScenario, type PyGrade } from '@/engine/python';
import { t } from '@/content/ui/strings.en';
import { tp } from '@/content/ui/strings.python';
import type { ExerciseProps } from '@/app/state/contracts';
import { Button } from '@/app/common/Button';
import { LiveRegion } from '@/app/common/LiveRegion';
import { ChallengePlay, HintLine, reportOf } from './ChallengePlay';
import s from './Python.module.css';

function Scene({ scenarioId, onResult, onAssisted, resetNonce = 0 }: ExerciseProps) {
  const c = useMemo(() => challengeForScenario(scenarioId, resetNonce), [scenarioId, resetNonce]);
  const [hint, setHint] = useState(0);
  const [reported, setReported] = useState(false);
  const [solved, setSolved] = useState(false);
  const [flash, setFlash] = useState<{ text: string; tone: 'ok' | 'miss' | 'nudge' } | null>(null);
  const [why, setWhy] = useState(false);
  if (c === null)
    return (
      <p role="alert">
        {tp.unknownScenario} {scenarioId}
      </p>
    );

  const onGrade = (g: PyGrade) => {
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
    <section className={s.root} aria-label={c.goal} data-destination="code" data-testid="py-exercise">
      <LiveRegion message={flash?.text ?? ''} />
      <div className={s.strip} role="group" aria-label={t.kataStrip}>
        <p className={s.task} data-testid="py-kata-task" data-kind={c.kind}>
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
        <p className={s.flash} data-miss={flash.tone === 'miss'} data-nudge={flash.tone === 'nudge'} data-testid="py-kata-flash" role="status">
          {flash.text}
        </p>
      )}
      <ChallengePlay challenge={c} hint={hint} solved={solved} onGrade={onGrade} onNudge={(text) => setFlash({ text, tone: 'nudge' })} />
    </section>
  );
}

export function PythonExercise(props: ExerciseProps) {
  return <Scene key={`${props.scenarioId}:${String(props.resetNonce ?? 0)}`} {...props} />;
}
