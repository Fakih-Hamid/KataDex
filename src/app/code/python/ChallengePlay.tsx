/**
 * One Python challenge in the lab. Write / fix: the learner edits and runs; each run is drawn and graded (running
 * the untouched starting code only draws it). A fix challenge opens with its buggy run already shown. Predict: the
 * code is read-only and the answers sit above it; once an answer is picked the program runs so the learner can
 * step through and see why.
 */
import { useMemo, useState } from 'react';
import { gradeCode, gradePredict, runPython, type Challenge, type PyGrade, type RunResult } from '@/engine/python';
import type { AttemptReport } from '@/app/state/contracts';
import { tp } from '@/content/ui/strings.python';
import { Lab } from './Lab';
import { scenarioId } from '@/engine/python';
import s from './Python.module.css';

export function reportOf(c: Challenge, g: PyGrade): AttemptReport {
  const r: AttemptReport = {
    skillId: c.skillId,
    track: 'python',
    profile: 'python-lab',
    variantId: scenarioId(c.templateId, c.seed),
    evidence: 'simulated',
    outcome: g.outcome,
    explanation: g.explanation,
    methodDemonstrated: g.correct,
  };
  if (g.misconception !== undefined) r.misconception = g.misconception;
  return r;
}

/** The hint line; the last level is set in code type. */
export function HintLine({ c, level }: { c: Challenge; level: number }) {
  const text = c.hints[level - 1] ?? '';
  return (
    <p className={s.hint} data-testid="py-hint">
      {tp.hintLine} {level}/3: {level === 3 ? <code>{text}</code> : text}
    </p>
  );
}

const norm = (code: string) =>
  code
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .trim();

export interface ChallengePlayProps {
  challenge: Challenge;
  hint: number;
  solved: boolean;
  onGrade: (g: PyGrade) => void;
  onNudge: (text: string) => void;
}

export function ChallengePlay({ challenge: c, hint, solved, onGrade, onNudge }: ChallengePlayProps) {
  const initial = useMemo<RunResult | null>(() => (c.kind === 'fix' ? runPython(c.code) : null), [c]);
  const [code, setCode] = useState(c.code);
  const [result, setResult] = useState<RunResult | null>(initial);
  const [picked, setPicked] = useState<readonly string[]>([]);

  if (c.kind === 'predict') {
    const pick = (id: string) => {
      if (solved || picked.includes(id)) return;
      setPicked((p) => [...p, id]);
      if (result === null) setResult(runPython(c.code));
      onGrade(gradePredict(c, id, hint > 0));
    };
    return (
      <>
        <div className={s.options} role="group" aria-label={tp.options} data-testid="py-options">
          <p className={s.optionsLabel}>{tp.options}</p>
          {c.options.map((o) => {
            const was = picked.includes(o.id);
            const state = was ? (o.correct ? 'right' : 'wrong') : undefined;
            return (
              <button key={o.id} type="button" className={s.option} data-picked={state} disabled={solved || was} onClick={() => pick(o.id)} data-testid="py-option" data-correct={o.correct ? 'true' : undefined}>
                <span className={s.optionKey}>{o.id.toUpperCase()}</span>
                <span className={s.optionText}>{o.label}</span>
                {state === 'right' && <span aria-hidden="true">✓</span>}
                {state === 'wrong' && <span aria-hidden="true">✗</span>}
              </button>
            );
          })}
        </div>
        <Lab code={c.code} readOnly result={result} emptyNote={tp.predictFirst} />
      </>
    );
  }

  const run = () => {
    const r = runPython(code);
    setResult(r);
    if (solved) return;
    if (norm(code) === norm(c.code)) {
      onNudge(tp.starterNote);
      return;
    }
    onGrade(gradeCode(c, code, hint > 0, r));
  };

  return (
    <Lab
      code={code}
      onCode={setCode}
      result={result}
      onRun={run}
      runLabel={tp.check}
      onReset={() => {
        setCode(c.code);
        setResult(initial);
      }}
    />
  );
}
