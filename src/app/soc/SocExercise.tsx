/**
 * One playable SOC case (ExerciseProps). Used by the pane's scene overlay, by "Try it here" and by review.
 * `compact` shows queue + table + a Decide-only notebook. Independent mode hides the model note until asked.
 */
import { useState } from 'react';
import { getCase, getDrill, getEvidence, gradeDrill } from '@/engine/soc';
import { t } from '@/content/ui/strings.en';
import type { AttemptReport, ExerciseProps } from '@/app/state/contracts';
import { Button } from '@/app/common/Button';
import { LiveRegion } from '@/app/common/LiveRegion';
import { ALL_ACTIVITIES, CaseWorkbench } from './CaseWorkbench';
import { DrillConsole } from './DrillConsole';
import k from './SocKata.module.css';
import type { SessionUpdate } from './EvidenceTable';
import { createSession, type CaseSession } from './session';
import styles from './Soc.module.css';

/** A drill scene (`soc-sXX-…`) outside the kata: the console, the hint key and one flash line. */
function DrillExercise({ scenarioId, onResult, onAssisted, resetNonce }: ExerciseProps) {
  const drill = getDrill(scenarioId);
  const evidence = drill ? getEvidence(drill.evidenceId) : undefined;
  const seed = `${scenarioId}|${resetNonce ?? 0}`;
  const [state, setState] = useState({ seed, hint: 0, misses: 0, solved: false, flash: '' });
  if (state.seed !== seed) setState({ seed, hint: 0, misses: 0, solved: false, flash: '' });
  if (!drill || !evidence) return <p className={styles.error}>{t.socCaseUnknown}</p>;
  const submit = (answer: readonly string[]) => {
    if (state.solved) return;
    const g = gradeDrill(drill, answer, { assisted: state.hint > 0 });
    if (g.correct || state.misses === 0) {
      const report: AttemptReport = { skillId: g.skillId, track: 'soc', profile: 'soc-lab', variantId: drill.id, evidence: 'simulated', outcome: g.outcome, explanation: g.explanation, methodDemonstrated: g.correct };
      if (g.misconception) report.misconception = g.misconception;
      onResult(report);
    }
    setState((s) => ({ ...s, solved: g.correct, misses: g.correct ? s.misses : s.misses + 1, flash: `${g.correct ? '✓' : '✗'} ${g.explanation}` }));
  };
  const quick = drill.ask.kind === 'choose' && drill.ask.strip === true ? drill.ask : null;
  return (
    <div className={k.kata}>
      <LiveRegion message={state.flash} />
      <div className={k.strip}>
        <p className={k.task}>{drill.goal}</p>
        <Button
          className={k.hintKey}
          aria-label={`${t.kataHint} (${String(state.hint)}/3)`}
          disabled={state.solved || state.hint >= 3}
          onClick={() => {
            if (state.hint === 0) onAssisted();
            setState((s) => ({ ...s, hint: s.hint + 1 }));
          }}
        >
          ?
        </Button>
        {quick && (
          <div className={k.quick}>
            {quick.options.map((o) => (
              <Button key={o.id} className={k.quickBtn} disabled={state.solved} onClick={() => submit([o.id])}>
                {o.label}
              </Button>
            ))}
          </div>
        )}
      </div>
      {state.hint > 0 && (
        <p className={k.hint}>
          {t.socKataHintLine} {state.hint}/3: {drill.hints[state.hint - 1]}
        </p>
      )}
      {state.flash !== '' && (
        <p className={k.flash} data-miss={state.flash.startsWith('✗')}>
          {state.flash}
        </p>
      )}
      <DrillConsole key={seed} evidence={evidence} drill={drill} hintLevel={state.hint} locked={state.solved} missNonce={state.misses} onSubmit={submit} />
    </div>
  );
}

export function SocExercise(props: ExerciseProps) {
  return getDrill(props.scenarioId) ? <DrillExercise {...props} /> : <CaseExercise {...props} />;
}

function CaseExercise({ scenarioId, mode, onResult, onAssisted, compact = false, resetNonce }: ExerciseProps) {
  const seed = `${scenarioId}|${resetNonce ?? 0}`;
  const [state, setState] = useState<{ seed: string; session: CaseSession }>(() => ({ seed, session: createSession(scenarioId, 'decide') }));
  if (state.seed !== seed) setState({ seed, session: createSession(scenarioId, 'decide') });
  const session = state.seed === seed ? state.session : createSession(scenarioId, 'decide');

  const update: SessionUpdate = (patch) =>
    setState((prev) => ({ seed: prev.seed, session: typeof patch === 'function' ? patch(prev.session) : { ...prev.session, ...patch } }));

  if (!getCase(scenarioId)) return <p className={styles.error}>{t.socCaseUnknown}</p>;

  return (
    <CaseWorkbench
      session={session}
      update={update}
      mode={mode}
      compact={compact}
      activities={compact ? ['decide'] : ALL_ACTIVITIES}
      onGraded={(_grade, report) => onResult(report)}
      onAssisted={onAssisted}
      onReset={() => setState((prev) => ({ seed: prev.seed, session: createSession(scenarioId, prev.session.activity) }))}
    />
  );
}
