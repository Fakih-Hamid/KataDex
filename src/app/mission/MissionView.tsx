import { useState } from 'react';
import { t } from '@/content/ui/strings.en';
import type { TrackId } from '@/engine/shared/types';
import type { AttemptReport } from '../state/contracts';
import { ExerciseHost } from '../exercise/ExerciseHost';
import { useAppState } from '../state/AppState';
import { Button } from '../common/Button';
import { Panel } from '../common/Panel';
import styles from '../views/Views.module.css';

interface Step {
  readonly track: TrackId;
  readonly scenarioId: string;
  readonly title: string;
  readonly story: string;
  readonly bridge: string;
}

/**
 * The brief's connected mission: a story that crosses the terminal, the editor and the desktop.
 * Every step is a real exercise hosted through the registry; nothing here matches command strings.
 */
const STEPS: readonly Step[] = [
  {
    track: 'terminal',
    scenarioId: 'term-02-parent-a',
    title: 'Find your way back',
    story: 'A colleague left a terminal open deep inside a folder. First, get back to the folder above it so you know where you stand.',
    bridge: 'You moved without the mouse, and the prompt told you where you landed. The next step uses the same idea in an editor: one chord, one precise move.',
  },
  {
    track: 'keyboard',
    scenarioId: 'kbd-k03-select-word-a',
    title: 'Fix the word, not the line',
    story: 'The note you opened has one wrong word at the end. Select just that word with the keyboard and replace it, then undo to compare.',
    bridge: 'Selecting by word is the same move on every desktop, only the modifier changes. Now the note window has disappeared behind the others.',
  },
  {
    track: 'trackpad',
    scenarioId: 'pad-g07-overview-a',
    title: 'Bring the note back',
    story: 'Several windows are open and the note is hidden. Use the window overview gesture to find it and bring it to the front.',
    bridge: 'Three tools, one task. Each move you made is now a skill in your review queue, where it will come back on its own schedule.',
  },
];

export function MissionView() {
  const app = useAppState();
  const [index, setIndex] = useState(0);
  const [done, setDone] = useState<Record<number, AttemptReport>>({});
  const [nonce, setNonce] = useState(0);
  const step = STEPS[index];
  const finished = index >= STEPS.length;

  function onResult(report: AttemptReport) {
    app.recordAttempt(report, 'guided');
    if (report.outcome !== 'missed') setDone((d) => ({ ...d, [index]: report }));
  }

  return (
    <div className={styles.view}>
      <h1 className={styles.h1}>{t.missionTitle}</h1>
      <p className={styles.muted}>{t.missionIntro}</p>
      <ol className={styles.cards} aria-label={t.mission}>
        {STEPS.map((s, i) => (
          <li key={s.scenarioId} className={styles.chip} aria-current={i === index ? 'step' : undefined}>
            {done[i] ? '✓ ' : ''}
            {t.missionStep} {i + 1}: {s.title}
          </li>
        ))}
      </ol>
      {finished || !step ? (
        <Panel tone="success" title={t.missionDone}>
          <h2 className={styles.h2}>{t.missionTakeaway}</h2>
          <ul>
            {STEPS.map((s) => (
              <li key={s.scenarioId}>{s.bridge}</li>
            ))}
          </ul>
          <Button
            onClick={() => {
              setIndex(0);
              setDone({});
              setNonce((n) => n + 1);
            }}
          >
            {t.missionRestart}
          </Button>
        </Panel>
      ) : (
        <section aria-labelledby="mission-step">
          <h2 id="mission-step" className={styles.h2}>
            {t.missionStep} {index + 1}: {step.title}
          </h2>
          <p>{step.story}</p>
          <ExerciseHost
            key={`${step.scenarioId}-${nonce}`}
            track={step.track}
            scenarioId={step.scenarioId}
            mode="guided"
            onResult={onResult}
            onAssisted={() => undefined}
            resetNonce={nonce}
          />
          {done[index] && (
            <Panel tone="success" title={done[index]?.explanation ?? ''}>
              <p>{step.bridge}</p>
              <Button variant="primary" onClick={() => setIndex((i) => i + 1)}>
                {t.missionNext}
              </Button>
            </Panel>
          )}
        </section>
      )}
    </div>
  );
}
