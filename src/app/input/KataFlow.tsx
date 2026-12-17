/**
 * Kata flow for the keyboard and trackpad tracks. The simulated tool is the hero; a slim challenge
 * strip carries the one-line task, progress dots, the "?" hint key and Skip. A solved challenge
 * flashes inline and the next one appears after a short pause (or on Enter). Explanations are
 * pop-ins: the chord breakdown, "Why?" and "Other platforms".
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { skillById } from '@/content/catalog';
import { findScenario, isWorldScenario, per, type InputGradeResult } from '@/engine/input';
import { DESKTOP_PROFILES, type DesktopProfileId } from '@/engine/shared/types';
import { profileLabel } from '@/engine/search/labels';
import { t } from '@/content/ui/strings.en';
import type { AttemptReport } from '../state/contracts';
import { useAppState } from '../state/AppState';
import { Button } from '../common/Button';
import { LiveRegion } from '../common/LiveRegion';
import { Select } from '../common/Select';
import { InputExercise } from './InputExercise';
import { findKata, katasFor, variantFor, type InputTrack, type Kata } from './kata';
import { WorldExercise } from './world/WorldExercise';
import { ContinueButton } from '../path/ContinueButton';
import k from './Kata.module.css';

type Mark = 'done' | 'assisted' | 'skipped';
type Popin = 'chord' | 'why' | 'platforms' | null;

const ADVANCE_MS = 900;

export interface KataFlowProps {
  track: InputTrack;
  profile: DesktopProfileId;
  kataId: string;
  onPickKata: (id: string) => void;
}

export function KataFlow({ track, profile, kataId, onPickKata }: KataFlowProps) {
  const app = useAppState();
  const katas = useMemo(() => katasFor(track, profile), [track, profile]);
  const kata: Kata | null = useMemo(() => findKata(track, kataId, profile) ?? katas.find((x) => x.moduleId === kataId.split('-')[0]?.toUpperCase()) ?? katas[0] ?? null, [track, kataId, profile, katas]);
  const [round, setRound] = useState(0);
  const [index, setIndex] = useState(0);
  const [marks, setMarks] = useState<readonly (Mark | null)[]>([]);
  const [solved, setSolved] = useState(false);
  const [finished, setFinished] = useState(false);
  const [hint, setHint] = useState(0);
  const [flash, setFlash] = useState('');
  const [popin, setPopin] = useState<Popin>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [live, setLive] = useState('');
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const rootRef = useRef<HTMLElement>(null);
  const hadFocus = useRef(false);

  const total = kata?.challenges.length ?? 0;
  const challenge = kata?.challenges[index];

  // A new kata (or profile) starts from the first challenge.
  useEffect(() => {
    setRound(0);
    setIndex(0);
    setMarks([]);
    setSolved(false);
    setFinished(false);
    setHint(0);
    setFlash('');
    setPopin(null);
    setPicked(null);
  }, [kata?.id, profile]);

  const advance = useCallback(() => {
    hadFocus.current = rootRef.current?.querySelector('[role="application"]')?.contains(document.activeElement) === true || (rootRef.current?.querySelector('[role="application"]') === document.activeElement);
    setSolved(false);
    setHint(0);
    setFlash('');
    setPopin(null);
    setPicked(null);
    if (index + 1 >= total) {
      setFinished(true);
      setLive(t.kataDoneLive);
    } else {
      setIndex(index + 1);
      setLive(`${t.kataChallenge} ${String(index + 2)} / ${String(total)}`);
    }
  }, [index, total]);

  // Auto-advance after a short pause once solved.
  useEffect(() => {
    if (!solved) return;
    const id = window.setTimeout(advance, ADVANCE_MS);
    return () => window.clearTimeout(id);
  }, [solved, advance]);

  // Keep keyboard flow: if the previous simulated screen had focus, focus the new one.
  useEffect(() => {
    if (!hadFocus.current) return;
    hadFocus.current = false;
    const el = rootRef.current?.querySelector<HTMLElement>('[role="application"], [role="textbox"]');
    el?.focus();
  }, [index]);

  const mark = (m: Mark) => setMarks((prev) => { const next = [...prev]; next[index] = m; return next; });

  const onSolved = useCallback((g: InputGradeResult, text: string) => {
    mark(g.outcome === 'assisted' || hint > 0 ? 'assisted' : 'done');
    setFlash(text);
    setLive(text);
    setSolved(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hint, index]);

  const onMiss = useCallback((g: InputGradeResult) => {
    setFlash(`✗ ${g.explanation}`);
    setPopin('chord');
  }, []);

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

  if (kata === null) return <p>{t.inUnknownLesson}</p>;

  const skill = challenge !== undefined ? skillById(challenge.skillId) : undefined;
  const answer = skill?.answers.find((a) => a.profile === profile && a.unsupported === undefined) ?? skill?.answers.find((a) => a.profile === profile);
  const firstUse = challenge !== undefined && !seen.has(challenge.skillId);
  const scenarioId = challenge?.kind === 'scene' ? variantFor(challenge, round) : '';
  const scenario = scenarioId !== '' ? findScenario(scenarioId) : undefined;
  const task =
    challenge === undefined
      ? ''
      : challenge.kind === 'predict'
        ? `${t.kataPredict} ${challenge.question}`
        : scenario !== undefined && isWorldScenario(scenario)
          ? per(scenario.instruction, profile)
          : scenario?.title ?? '';
  const why = scenario !== undefined ? (isWorldScenario(scenario) ? per(scenario.confusion, profile) : scenario.confusion) : undefined;
  // World scenes take the hint level directly (and mark the attempt assisted); legacy scenes switch to guided on "?".
  const world = scenario !== undefined && isWorldScenario(scenario);
  const mode = challenge?.kind === 'scene' && (challenge.guided || (!world && hint > 0)) ? 'guided' : 'independent';
  const record = (r: AttemptReport) => {
    app.recordAttempt(r, mode);
    setSeen((s) => new Set([...s, r.skillId]));
  };
  const solvedCount = marks.filter((m) => m === 'done' || m === 'assisted').length;

  return (
    <article ref={rootRef} className={k.kata} aria-label={kata.title} onKeyDownCapture={onKeyDownCapture}>
      <LiveRegion message={live} />
      <header className={k.head}>
        <h2 className="visually-hidden">{kata.title}</h2>
        <div className={k.picker}>
          <Select<string> label={t.kataPick} value={kata.id} options={katas.map((x) => ({ value: x.id, label: `${x.id.toUpperCase()} · ${x.title}` }))} onChange={onPickKata} compact />
        </div>
      </header>

      {finished ? (
        <section className={k.done} aria-label={t.kataDone}>
          <p className={k.doneLine}>
            {t.kataDone} {solvedCount}/{total}
          </p>
          <div className={k.doneActions}>
            <ContinueButton stageId={`${track}:${kata.id}`} />
            <Button onClick={again}>{t.kataAgain}</Button>
          </div>
        </section>
      ) : (
        <>
          <div className={k.strip} role="group" aria-label={t.kataStrip}>
            <p className={k.task}>{task}</p>
            <ol className={k.dots} aria-label={t.kataProgress}>
              {kata.challenges.map((_, i) => {
                const m = marks[i] ?? null;
                const state = i === index ? 'current' : m ?? 'open';
                return <li key={i} className={k.dot} data-state={state} aria-label={`${t.kataChallenge} ${String(i + 1)}: ${t[`kataState_${state}`]}`} aria-current={i === index ? 'step' : undefined} />;
              })}
            </ol>
            <Button className={k.hintKey} onClick={() => setHint((h) => Math.min(3, h + 1))} aria-label={`${t.kataHint} (${String(hint)}/3)`} disabled={challenge?.kind !== 'scene' || solved}>
              ?
            </Button>
            <Button onClick={skip} disabled={solved}>{t.kataSkip}</Button>
          </div>

          <div className={k.chips}>
            {answer !== undefined && (mode === 'guided' || solved || flash.startsWith('✗')) && (
              <button type="button" className={k.chip} data-new={firstUse} aria-expanded={popin === 'chord'} onClick={() => setPopin(popin === 'chord' ? null : 'chord')}>
                {answer.unsupported !== undefined ? t.kataNoDefault : answer.answer}
              </button>
            )}
            <button type="button" className={k.chip} aria-expanded={popin === 'why'} onClick={() => setPopin(popin === 'why' ? null : 'why')}>
              {t.kataWhy}
            </button>
            <button type="button" className={k.chip} aria-expanded={popin === 'platforms'} onClick={() => setPopin(popin === 'platforms' ? null : 'platforms')}>
              {t.kataOtherPlatforms}
            </button>
          </div>

          {popin === 'chord' && answer !== undefined && (
            <div className={k.card} role="note">
              {answer.unsupported !== undefined ? (
                <p>{answer.unsupported}</p>
              ) : (
                <ul className={k.tokens}>
                  {(answer.tokens ?? []).map((tok, i) => (
                    <li key={i}>
                      <kbd>{tok.token}</kbd> {tok.meaning}
                    </li>
                  ))}
                  {(answer.tokens ?? []).length === 0 && <li>{answer.effect}</li>}
                </ul>
              )}
            </div>
          )}
          {popin === 'why' && (
            <div className={k.card} role="note">
              {why !== undefined && <p>{why}</p>}
              {answer?.effect !== undefined && <p className={k.muted}>{answer.effect}</p>}
            </div>
          )}
          {popin === 'platforms' && skill !== undefined && (
            <div className={k.card} role="note">
              <ul className={k.platforms}>
                {DESKTOP_PROFILES.map((p) => {
                  const as = skill.answers.filter((a) => a.profile === p);
                  return (
                    <li key={p} data-current={p === profile}>
                      <strong>{profileLabel(p)}</strong>{' '}
                      {as.map((a, i) => (
                        <span key={i} className={k.platformAnswer}>
                          {a.unsupported !== undefined ? `${t.kataNoDefault}: ${a.unsupported}` : a.answer}
                        </span>
                      ))}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {flash !== '' && (
            <p className={k.flash} data-miss={flash.startsWith('✗')}>
              {flash} {solved && <span className={k.muted}>{t.kataNextSoon}</span>}
            </p>
          )}

          <div className={k.hero}>
            {challenge?.kind === 'predict' ? (
              <fieldset className={k.predict}>
                <legend className="visually-hidden">{challenge.question}</legend>
                {challenge.choices.map((c) => (
                  <Button
                    key={c.id}
                    className={k.choice}
                    aria-pressed={picked === c.id}
                    disabled={solved}
                    onClick={() => {
                      setPicked(c.id);
                      if (c.correct) onSolved({ skillId: challenge.skillId, outcome: 'success', explanation: c.feedback, methodDemonstrated: true, resultAchieved: true, evidence: 'simulated' }, `✓ ${c.label}${c.feedback !== '' ? ` — ${c.feedback}` : ''}`);
                      else setFlash(`✗ ${c.feedback !== '' ? c.feedback : t.inPredictWrong}`);
                    }}
                  >
                    {c.label}
                  </Button>
                ))}
              </fieldset>
            ) : scenario !== undefined && isWorldScenario(scenario) ? (
              <WorldExercise
                key={`${kata.id}-${String(round)}-${String(index)}`}
                scenario={scenario}
                profile={profile}
                mode={mode}
                onResult={record}
                onAssisted={() => {}}
                strip={{ hintLevel: hint, onSolved, onMiss }}
              />
            ) : scenario !== undefined ? (
              <InputExercise
                key={`${kata.id}-${String(round)}-${String(index)}-${mode}`}
                scenarioId={scenario.id}
                mode={mode}
                profile={profile}
                onResult={(r) => {
                  record(r);
                  if (r.outcome !== 'missed') onSolved({ skillId: r.skillId, outcome: r.outcome, explanation: r.explanation, methodDemonstrated: true, resultAchieved: true, evidence: r.evidence }, `✓ ${r.explanation}`);
                }}
                onAssisted={() => {}}
              />
            ) : null}
          </div>
        </>
      )}
    </article>
  );
}
