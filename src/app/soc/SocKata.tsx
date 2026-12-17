/**
 * SOC kata flow. The drill console is the hero; a slim strip carries the one-line task, progress dots,
 * the "?" hint key (three levels, marks the attempt assisted) and Skip; quick-fire options sit in the strip.
 * A right answer flashes inline and the next challenge appears after ~900 ms or on Enter. "Why?" and the
 * term are pop-ins. A finished kata shows one line, Continue and "Again (new variants)".
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { skillById } from '@/content/catalog';
import { getDrill, getEvidence, gradeDrill, type DrillGrade } from '@/engine/soc';
import { t } from '@/content/ui/strings.en';
import type { AttemptReport } from '../state/contracts';
import { useAppState } from '../state/AppState';
import { Button } from '../common/Button';
import { LiveRegion } from '../common/LiveRegion';
import { Select } from '../common/Select';
import { ContinueButton } from '../path/ContinueButton';
import { href } from '../router';
import { DrillConsole } from './DrillConsole';
import { drillFor, findKata, katasFor } from './kata';
import k from './SocKata.module.css';

type Mark = 'done' | 'assisted' | 'skipped';
type Popin = 'why' | 'term' | null;

const ADVANCE_MS = 900;

function reportOf(g: DrillGrade): AttemptReport {
  const r: AttemptReport = {
    skillId: g.skillId,
    track: 'soc',
    profile: 'soc-lab',
    variantId: g.drillId,
    evidence: 'simulated',
    outcome: g.outcome,
    explanation: g.explanation,
    methodDemonstrated: g.correct,
  };
  if (g.misconception !== undefined) r.misconception = g.misconception;
  return r;
}

export interface SocKataProps {
  kataId: string | undefined;
  onPickKata: (id: string) => void;
}

export function SocKata({ kataId, onPickKata }: SocKataProps) {
  const app = useAppState();
  const katas = useMemo(() => katasFor(), []);
  const kata = useMemo(() => findKata(kataId) ?? katas[0] ?? null, [kataId, katas]);
  const [round, setRound] = useState(0);
  const [index, setIndex] = useState(0);
  const [marks, setMarks] = useState<readonly (Mark | null)[]>([]);
  const [solved, setSolved] = useState(false);
  const [finished, setFinished] = useState(false);
  const [hint, setHint] = useState(0);
  const [missed, setMissed] = useState(0);
  const [flash, setFlash] = useState('');
  const [popin, setPopin] = useState<Popin>(null);
  const [live, setLive] = useState('');
  const rootRef = useRef<HTMLElement>(null);

  const total = kata?.challenges.length ?? 0;
  const challenge = kata?.challenges[index];
  const drill = challenge !== undefined ? getDrill(drillFor(challenge, round)) : undefined;
  const evidence = drill !== undefined ? getEvidence(drill.evidenceId) : undefined;

  useEffect(() => {
    setRound(0);
    setIndex(0);
    setMarks([]);
    setSolved(false);
    setFinished(false);
    setHint(0);
    setMissed(0);
    setFlash('');
    setPopin(null);
  }, [kata?.id]);

  const advance = useCallback(() => {
    setSolved(false);
    setHint(0);
    setMissed(0);
    setFlash('');
    setPopin(null);
    if (index + 1 >= total) {
      setFinished(true);
      setLive(t.kataDoneLive);
    } else {
      setIndex(index + 1);
      setLive(`${t.kataChallenge} ${String(index + 2)} / ${String(total)}`);
    }
  }, [index, total]);

  useEffect(() => {
    if (!solved) return;
    const id = window.setTimeout(advance, ADVANCE_MS);
    return () => window.clearTimeout(id);
  }, [solved, advance]);

  const mark = (m: Mark) =>
    setMarks((prev) => {
      const next = [...prev];
      next[index] = m;
      return next;
    });

  const submit = (answer: readonly string[]) => {
    if (drill === undefined || solved) return;
    const g = gradeDrill(drill, answer, { assisted: hint > 0 });
    if (g.correct) {
      app.recordAttempt(reportOf(g), 'independent');
      mark(g.outcome === 'assisted' ? 'assisted' : 'done');
      const text = `✓ ${g.explanation}`;
      setFlash(text);
      setLive(text);
      setSolved(true);
    } else {
      // A wrong answer is recorded once per challenge, with the misconception it shows.
      if (missed === 0) app.recordAttempt(reportOf(g), 'independent');
      setMissed((n) => n + 1);
      const text = `✗ ${g.explanation}`;
      setFlash(text);
      setLive(text);
    }
  };

  const skip = () => {
    mark('skipped');
    advance();
  };

  const again = () => {
    setRound((r) => r + 1);
    setIndex(0);
    setMarks([]);
    setFinished(false);
    setSolved(false);
    setHint(0);
    setMissed(0);
    setFlash('');
    setLive(t.kataAgainLive);
  };

  const onKeyDownCapture = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (solved && e.key === 'Enter' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      advance();
    }
  };

  if (kata === null) return <p>{t.socKataNoKata}</p>;

  const skill = challenge !== undefined ? skillById(challenge.skillId) : undefined;
  const answer = skill?.answers.find((a) => a.profile === 'soc-lab');
  const solvedCount = marks.filter((m) => m === 'done' || m === 'assisted').length;
  const assistedCount = marks.filter((m) => m === 'assisted').length;
  const quick = drill?.ask.kind === 'choose' && drill.ask.strip === true ? drill.ask : null;

  return (
    <article ref={rootRef} className={k.kata} aria-label={kata.title} onKeyDownCapture={onKeyDownCapture} data-testid="soc-kata" data-kata={kata.id}>
      <LiveRegion message={live} />
      <header className={k.head}>
        <h2 className="visually-hidden">{kata.title}</h2>
        <div className={k.picker}>
          <Select<string> label={t.kataPick} value={kata.id} options={katas.map((x) => ({ value: x.id, label: `${x.id} · ${x.title}` }))} onChange={onPickKata} compact />
        </div>
        <nav className={k.headLinks} aria-label={t.socKataFree}>
          <a href={href({ kind: 'soc' })}>{t.socKataFree}</a>
        </nav>
      </header>

      {finished ? (
        <section className={k.done} aria-label={t.kataDone}>
          <p className={k.doneLine}>
            {t.kataDone} {solvedCount}/{total}
            {assistedCount > 0 ? `, ${String(assistedCount)} ${t.termKataAssisted}` : ''}
          </p>
          <div className={k.doneActions}>
            <ContinueButton stageId={`soc:${kata.id}`} />
            <Button onClick={again}>{t.kataAgain}</Button>
          </div>
        </section>
      ) : (
        <>
          <div className={k.strip} role="group" aria-label={t.kataStrip}>
            <p className={k.task} data-testid="soc-kata-task">
              {quick !== null ? `${t.kataPredict} ` : ''}
              {drill?.goal ?? ''}
            </p>
            <ol className={k.dots} aria-label={t.kataProgress}>
              {kata.challenges.map((_, i) => {
                const m = marks[i] ?? null;
                const state = i === index ? 'current' : (m ?? 'open');
                return <li key={i} className={k.dot} data-state={state} aria-label={`${t.kataChallenge} ${String(i + 1)}: ${t[`kataState_${state}`]}`} aria-current={i === index ? 'step' : undefined} />;
              })}
            </ol>
            <Button className={k.hintKey} onClick={() => setHint((h) => Math.min(3, h + 1))} aria-label={`${t.kataHint} (${String(hint)}/3)`} disabled={solved || hint >= 3}>
              ?
            </Button>
            <Button onClick={skip} disabled={solved}>
              {t.kataSkip}
            </Button>
            {quick !== null && (
              <div className={k.quick} role="group" aria-label={drill?.goal}>
                {quick.options.map((o) => (
                  <Button key={o.id} className={k.quickBtn} disabled={solved} data-option-id={o.id} data-hint={hint >= 3 && quick.answer[0] === o.id} onClick={() => submit([o.id])}>
                    {o.label}
                  </Button>
                ))}
              </div>
            )}
          </div>

          <div className={k.chips}>
            <button type="button" className={k.chip} aria-expanded={popin === 'why'} onClick={() => setPopin(popin === 'why' ? null : 'why')}>
              {t.kataWhy}
            </button>
            {answer !== undefined && (solved || missed > 0) && (
              <button type="button" className={k.chip} aria-expanded={popin === 'term'} onClick={() => setPopin(popin === 'term' ? null : 'term')}>
                {skill?.formalTerm ?? t.socKataTerm}
              </button>
            )}
          </div>
          {popin === 'why' && drill !== undefined && (
            <div className={k.card} role="note">
              <p>{drill.confusion}</p>
              {answer?.why?.idea !== undefined && <p className={k.muted}>{answer.why.idea}</p>}
            </div>
          )}
          {popin === 'term' && answer !== undefined && (
            <div className={k.card} role="note">
              <p className={k.mono}>{answer.answer}</p>
              <p className={k.muted}>{answer.effect}</p>
            </div>
          )}

          {hint > 0 && drill !== undefined && (
            <p className={k.hint}>
              {t.socKataHintLine} {hint}/3: {drill.hints[hint - 1]}
            </p>
          )}
          {flash !== '' && (
            <p className={k.flash} data-miss={flash.startsWith('✗')} data-testid="soc-kata-flash">
              {flash} {solved && <span className={k.muted}>{t.kataNextSoon}</span>}
            </p>
          )}

          {drill !== undefined && evidence !== undefined && (
            <DrillConsole key={evidence.id} evidence={evidence} drill={drill} hintLevel={hint} locked={solved} missNonce={missed} onSubmit={submit} />
          )}
        </>
      )}
    </article>
  );
}
