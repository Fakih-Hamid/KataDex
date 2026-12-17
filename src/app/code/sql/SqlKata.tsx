/**
 * SQL kata flow (#/code/sql/kata/Q0x). The lab fills the screen; a slim strip carries the one-line task, progress
 * dots without numbers, the "?" hint key (three levels, marks the attempt assisted) and Skip. A right answer flashes
 * "✓ …" and the next challenge appears after ~900 ms or on Enter; after a prediction the pipeline stays open with
 * a Next button so the learner can read why. "Why?" and the term are pop-ins. Only the first answer of each
 * challenge is recorded (track sql, profile sql-lab, evidence simulated); what the learner typed is never stored.
 */
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { skillById } from '@/content/catalog';
import { t } from '@/content/ui/strings.en';
import { sq } from '@/content/ui/strings.sql';
import { challengeAt, type ChallengeInstance, type SqlGrade } from '@/engine/sql';
import type { AttemptReport } from '@/app/state/contracts';
import { useAppState } from '@/app/state/AppState';
import { Button } from '@/app/common/Button';
import { LiveRegion } from '@/app/common/LiveRegion';
import { Select } from '@/app/common/Select';
import { ContinueButton } from '@/app/path/ContinueButton';
import { href } from '@/app/router';
import { ChallengePlay, isPrediction } from './ChallengePlay';
import { findKata, katasFor } from './kata';
import s from './Sql.module.css';

type Mark = 'done' | 'assisted' | 'skipped';
type Popin = 'why' | 'term' | null;

export const ADVANCE_MS = 900;

export function reportOf(c: ChallengeInstance, g: SqlGrade): AttemptReport {
  const r: AttemptReport = {
    skillId: c.skillId,
    track: 'sql',
    profile: 'sql-lab',
    variantId: c.scenarioId,
    evidence: 'simulated',
    outcome: g.outcome,
    explanation: g.explanation,
    methodDemonstrated: g.correct,
  };
  if (g.misconception !== undefined) r.misconception = g.misconception;
  return r;
}

/** The hint line: level 3 of a query challenge is the answer itself, shown as code. */
export function HintLine({ c, level }: { c: ChallengeInstance; level: number }) {
  const text = c.hints[level - 1] ?? '';
  const isCode = /^(SELECT|WITH|INSERT|UPDATE|DELETE|BEGIN|WHERE|ORDER|GROUP|HAVING|VALUES)\b/.test(text);
  return (
    <p className={s.hint} data-testid="sql-hint">
      {sq.hintLine} {level}/3: {isCode ? <code>{text}</code> : text}
    </p>
  );
}

export interface SqlKataProps {
  kataId: string | undefined;
  onPickKata: (id: string) => void;
}

export function SqlKata({ kataId, onPickKata }: SqlKataProps) {
  const app = useAppState();
  const katas = useMemo(() => katasFor(), []);
  const kata = useMemo(() => findKata(kataId) ?? katas[0] ?? null, [kataId, katas]);
  const [round, setRound] = useState(0);
  const [index, setIndex] = useState(0);
  const [marks, setMarks] = useState<readonly (Mark | null)[]>([]);
  const [solved, setSolved] = useState(false);
  const [finished, setFinished] = useState(false);
  const [hint, setHint] = useState(0);
  const [recorded, setRecorded] = useState(false);
  const [missed, setMissed] = useState(0);
  const [flash, setFlash] = useState<{ text: string; tone: 'ok' | 'miss' | 'nudge' } | null>(null);
  const [popin, setPopin] = useState<Popin>(null);
  const [live, setLive] = useState('');

  const total = useMemo(() => {
    if (kata === null) return 0;
    let n = 0;
    while (challengeAt(kata.id, n, 0) !== null) n++;
    return n;
  }, [kata]);
  const challenge = kata !== null ? challengeAt(kata.id, index, round) : null;
  const predict = challenge !== null && isPrediction(challenge);

  useEffect(() => {
    setRound(0);
    setIndex(0);
    setMarks([]);
    setSolved(false);
    setFinished(false);
    setHint(0);
    setRecorded(false);
    setMissed(0);
    setFlash(null);
    setPopin(null);
  }, [kata?.id]);

  const advance = useCallback(() => {
    setSolved(false);
    setHint(0);
    setRecorded(false);
    setMissed(0);
    setFlash(null);
    setPopin(null);
    if (index + 1 >= total) {
      setFinished(true);
      setLive(t.kataDoneLive);
    } else {
      setIndex(index + 1);
      setLive(`${t.kataChallenge} ${String(index + 2)} / ${String(total)}`);
    }
  }, [index, total]);

  // Query challenges move on by themselves; predictions wait so the pipeline can be read.
  useEffect(() => {
    if (!solved || predict) return;
    const id = window.setTimeout(advance, ADVANCE_MS);
    return () => window.clearTimeout(id);
  }, [solved, predict, advance]);

  const mark = (m: Mark) =>
    setMarks((prev) => {
      const next = [...prev];
      next[index] = m;
      return next;
    });

  const onGrade = (g: SqlGrade) => {
    if (challenge === null || solved) return;
    if (!recorded) {
      app.recordAttempt(reportOf(challenge, g), 'independent');
      setRecorded(true);
    }
    if (g.correct) {
      mark(g.outcome === 'assisted' || hint > 0 ? 'assisted' : 'done');
      const text = `✓ ${g.explanation}`;
      setFlash({ text, tone: 'ok' });
      setLive(text);
      setSolved(true);
    } else {
      setMissed((n) => n + 1);
      const text = `✗ ${g.explanation}`;
      setFlash({ text, tone: 'miss' });
      setLive(text);
    }
  };

  const onNudge = (text: string) => {
    setFlash({ text, tone: 'nudge' });
    setLive(text);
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
    setRecorded(false);
    setMissed(0);
    setFlash(null);
    setLive(t.kataAgainLive);
  };

  const onKeyDownCapture = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (solved && e.key === 'Enter' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      advance();
    }
  };

  if (kata === null) return <p>{sq.noKata}</p>;

  const skill = challenge !== null ? skillById(challenge.skillId) : undefined;
  const answer = skill?.answers.find((a) => a.profile === 'sql-lab');
  const solvedCount = marks.filter((m) => m === 'done' || m === 'assisted').length;
  const assistedCount = marks.filter((m) => m === 'assisted').length;

  return (
    <article className={s.root} aria-label={kata.title} onKeyDownCapture={onKeyDownCapture} data-testid="sql-kata" data-kata={kata.id}>
      <LiveRegion message={live} />
      <header className={s.head}>
        <h2 className="visually-hidden">{kata.title}</h2>
        <div className={s.picker}>
          <Select<string> label={sq.kataPick} value={kata.id} options={katas.map((x) => ({ value: x.id, label: `${x.id} · ${x.title}` }))} onChange={onPickKata} compact />
        </div>
        <nav className={s.headLinks} aria-label={sq.freeLab}>
          <a href={href({ kind: 'code', lang: 'sql' })} data-testid="sql-free-lab-link">
            {sq.freeLab}
          </a>
        </nav>
      </header>

      {finished ? (
        <section className={s.done} aria-label={t.kataDone}>
          <p className={s.doneLine}>
            {t.kataDone} {solvedCount}/{total}
            {assistedCount > 0 ? `, ${String(assistedCount)} ${t.termKataAssisted}` : ''}
          </p>
          <div className={s.doneActions}>
            <ContinueButton stageId={`sql:${kata.id}`} />
            <Button onClick={again}>{t.kataAgain}</Button>
          </div>
        </section>
      ) : (
        challenge !== null && (
          <>
            <div className={s.strip} role="group" aria-label={t.kataStrip}>
              <p className={s.task} data-testid="sql-kata-task">
                {predict ? `${sq.predict} ` : ''}
                {challenge.goal}
              </p>
              <ol className={s.dots} aria-label={t.kataProgress}>
                {Array.from({ length: total }, (_, i) => {
                  const m = marks[i] ?? null;
                  const state = i === index ? 'current' : (m ?? 'open');
                  return <li key={i} className={s.dot} data-state={state} aria-label={`${t.kataChallenge} ${String(i + 1)}: ${t[`kataState_${state}`]}`} aria-current={i === index ? 'step' : undefined} />;
                })}
              </ol>
              <Button className={s.hintKey} onClick={() => setHint((h) => Math.min(3, h + 1))} aria-label={`${t.kataHint} (${String(hint)}/3)`} disabled={solved || hint >= 3}>
                ?
              </Button>
              <Button onClick={skip} disabled={solved}>
                {t.kataSkip}
              </Button>
            </div>

            <div className={s.chips}>
              <button type="button" className={s.chip} aria-expanded={popin === 'why'} onClick={() => setPopin(popin === 'why' ? null : 'why')}>
                {t.kataWhy}
              </button>
              {answer !== undefined && (solved || missed > 0) && (
                <button type="button" className={s.chip} aria-expanded={popin === 'term'} onClick={() => setPopin(popin === 'term' ? null : 'term')}>
                  {skill?.formalTerm ?? sq.term}
                </button>
              )}
            </div>
            {popin === 'why' && (
              <div className={s.card} role="note">
                <p>{challenge.why}</p>
              </div>
            )}
            {popin === 'term' && answer !== undefined && (
              <div className={s.card} role="note">
                <p className={s.mono}>{answer.answer}</p>
                <p className={s.muted}>{answer.effect}</p>
              </div>
            )}

            {hint > 0 && <HintLine c={challenge} level={hint} />}
            {flash !== null && (
              <div className={s.flash} data-miss={flash.tone === 'miss'} data-nudge={flash.tone === 'nudge'} data-testid="sql-kata-flash">
                <span>{flash.text}</span>
                {solved && !predict && <span className={s.muted}>{t.kataNextSoon}</span>}
                {solved && predict && (
                  <Button variant="primary" onClick={advance} data-testid="sql-next">
                    {sq.next} ▶
                  </Button>
                )}
              </div>
            )}

            <ChallengePlay key={`${String(round)}-${String(index)}`} challenge={challenge} hint={hint} solved={solved} onGrade={onGrade} onNudge={onNudge} />
          </>
        )
      )}
    </article>
  );
}
