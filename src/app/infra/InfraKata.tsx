/**
 * Infrastructure kata flow (#/infra/kata/<module>): the simulated screen is the hero, a slim strip
 * above carries the task, progress dots (no numbers), "?" (three hint levels; marks the attempt
 * assisted), Skip, and the answers. A right answer flashes "✓ …" and the next challenge follows
 * after ~900 ms or on Enter. Explanations are pop-ins ("Why?").
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { gradeTask, kataTaskById, type KataChallengeRef, type KataTask } from '@/engine/infra';
import type { PracticeMode } from '@/engine/shared/types';
import { t } from '@/content/ui/strings.en';
import type { AttemptReport } from '../state/contracts';
import { useAppState } from '../state/AppState';
import { navigate } from '../router';
import { Button } from '../common/Button';
import { LiveRegion } from '../common/LiveRegion';
import { Select } from '../common/Select';
import { ContinueButton } from '../path/ContinueButton';
import { KataHero } from './KataHero';
import { kataFor, katasFor } from './kata';
import styles from './InfraKata.module.css';

export const ADVANCE_DELAY_MS = 900;

type Result = 'done' | 'assisted' | 'skipped';

export interface RunnerProps {
  challenges: readonly KataChallengeRef[];
  mode: PracticeMode;
  onResult: (report: AttemptReport) => void;
  onAssisted?: () => void;
  /** All challenges answered or skipped. */
  onFinished: (results: readonly (Result | undefined)[]) => void;
}

/** Plays a list of challenges. A single challenge hides the dots and Skip. */
export function KataRunner({ challenges, mode, onResult, onAssisted, onFinished }: RunnerProps) {
  const [index, setIndex] = useState(0);
  const [results, setResults] = useState<readonly (Result | undefined)[]>([]);
  const resultsRef = useRef<(Result | undefined)[]>([]);
  const indexRef = useRef(0);
  const challenge = challenges[index];
  const task = challenge ? kataTaskById(challenge.taskId) : undefined;
  const single = challenges.length === 1;

  const record = useCallback((r: Result) => {
    const all = [...resultsRef.current];
    all[indexRef.current] = r;
    resultsRef.current = all;
    setResults(all);
  }, []);

  const advance = useCallback(() => {
    const next = indexRef.current + 1;
    if (next >= challenges.length) onFinished(resultsRef.current);
    else {
      indexRef.current = next;
      setIndex(next);
    }
  }, [challenges.length, onFinished]);

  if (!challenge || !task) return null;
  return (
    <ChallengeView
      key={challenge.key}
      task={task}
      skillId={challenge.skillId}
      mode={mode}
      dots={single ? null : challenges.map((c, i) => ({ key: c.key, state: i === index ? 'current' : (results[i] ?? 'open') }))}
      onResult={onResult}
      onAssisted={onAssisted}
      onSolved={(assisted) => record(assisted ? 'assisted' : 'done')}
      onSkip={
        single
          ? undefined
          : () => {
              record('skipped');
              advance();
            }
      }
      onAdvance={advance}
      last={index + 1 >= challenges.length}
    />
  );
}

type DotState = 'current' | 'open' | Result;

function ChallengeView({
  task,
  skillId,
  mode,
  dots,
  onResult,
  onAssisted,
  onSolved,
  onSkip,
  onAdvance,
  last,
}: {
  task: KataTask;
  skillId: string;
  mode: PracticeMode;
  dots: { key: string; state: DotState }[] | null;
  onResult: (r: AttemptReport) => void;
  onAssisted: (() => void) | undefined;
  onSolved: (assisted: boolean) => void;
  onSkip: (() => void) | undefined;
  onAdvance: () => void;
  last: boolean;
}) {
  const [hints, setHints] = useState(0);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [miss, setMiss] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [why, setWhy] = useState(false);
  const [terminalMissed, setTerminalMissed] = useState(false);
  const [live, setLive] = useState('');
  const assisted = useRef(false);
  const reported = useRef(false);
  const terminal = task.hero.kind === 'terminal';

  const markAssisted = useCallback(() => {
    if (!assisted.current) onAssisted?.();
    assisted.current = true;
  }, [onAssisted]);

  const report = (r: AttemptReport): void => {
    if (reported.current) return;
    reported.current = true;
    onResult(r);
  };

  const solved = (text: string): void => {
    setFlash(text);
    setMiss(null);
    setLive(`✓ ${text}${last ? '' : ` ${t.kataNextSoon}`}`);
    onSolved(assisted.current);
  };

  // Auto-advance after a right answer; Enter advances at once.
  useEffect(() => {
    if (!flash) return;
    const id = window.setTimeout(onAdvance, ADVANCE_DELAY_MS);
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Enter') {
        e.preventDefault();
        onAdvance();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener('keydown', onKey);
    };
  }, [flash, onAdvance]);

  const check = (ids: readonly string[]): void => {
    if (flash || ids.length === 0) return;
    const g = gradeTask(task.id, ids, { assisted: assisted.current, skillId });
    report({ skillId, track: 'infra', profile: 'infra-lab', variantId: task.id, evidence: 'simulated', outcome: g.outcome, explanation: g.explanation, ...(g.misconception ? { misconception: g.misconception } : {}), ...(g.methodDemonstrated !== undefined ? { methodDemonstrated: g.methodDemonstrated } : {}) });
    if (g.outcome === 'missed') {
      // A wrong pick counts the challenge as assisted in the kata tally.
      assisted.current = true;
      setMiss(g.explanation);
      setLive(g.explanation);
    } else solved(task.why);
  };

  const onTerminalResult = (r: AttemptReport): void => {
    report(r);
    if (r.outcome === 'missed') {
      assisted.current = true;
      setTerminalMissed(true);
    } else solved(r.explanation);
  };

  const hintLabels = [t.hintConceptual, t.hintPartial, t.hintWorked];
  return (
    <div className={styles.challenge} data-task={task.id} data-skill={skillId}>
      <LiveRegion message={live} />
      <section className={styles.strip} aria-label={t.kataStrip}>
        <div className={styles.stripRow}>
          {dots && (
            <ol className={styles.dots} aria-label={t.kataProgress}>
              {dots.map((d) => (
                <li key={d.key} className={styles.dot} data-state={d.state} aria-current={d.state === 'current' ? 'step' : undefined}>
                  <span className="visually-hidden">{t[`kataState_${d.state}` as const]}</span>
                </li>
              ))}
            </ol>
          )}
          {!terminal && (
            <p className={styles.task} data-goal="true">
              {task.goal}
            </p>
          )}
          {terminal && <span className={styles.task} aria-hidden="true" />}
          {!terminal && (
            <button
              type="button"
              className={styles.hintKey}
              aria-label={`${t.kataHint} ${Math.min(hints + 1, 3)}/3`}
              disabled={hints >= 3 || flash !== null}
              onClick={() => {
                setHints((h) => Math.min(3, h + 1));
                markAssisted();
              }}
            >
              ?
            </button>
          )}
          <button
            type="button"
            className={styles.whyKey}
            aria-expanded={why}
            onClick={() => {
              // The explanation gives the answer away: opening it first counts as help.
              if (!why && !flash && !terminal) markAssisted();
              setWhy((w) => !w);
            }}
          >
            {t.kataWhy}
          </button>
          {onSkip && !flash && (
            <Button variant="ghost" onClick={onSkip}>
              {t.kataSkip}
            </Button>
          )}
          {terminal && terminalMissed && !flash && (
            <Button
              variant="secondary"
              onClick={() => {
                onSolved(true);
                onAdvance();
              }}
            >
              {t.infraKataNext}
            </Button>
          )}
        </div>

        {hints > 0 && !terminal && (
          <ol className={styles.hints} aria-label={t.kataHint}>
            {task.hints.slice(0, hints).map((h, i) => (
              <li key={i}>
                <strong>{hintLabels[i]}.</strong> {h}
              </li>
            ))}
          </ol>
        )}

        {!terminal && !flash && (
          <div className={styles.choices} role="group" aria-label={t.infraKataAnswers}>
            {task.choices.map((c) => {
              const on = picked.includes(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  className={styles.choice}
                  aria-pressed={task.multi ? on : undefined}
                  data-choice={c.id}
                  onClick={() => {
                    if (task.multi) setPicked((p) => (p.includes(c.id) ? p.filter((x) => x !== c.id) : [...p, c.id]));
                    else check([c.id]);
                  }}
                >
                  {c.label}
                </button>
              );
            })}
            {task.multi && (
              <Button variant="primary" onClick={() => check(picked)} disabled={picked.length === 0}>
                {t.infraKataCheck}
              </Button>
            )}
          </div>
        )}
        {miss && !flash && (
          <p className={styles.flash} data-miss="true" data-feedback="misconception">
            {miss}
          </p>
        )}
        {terminal && terminalMissed && !flash && <p className={styles.note}>{t.infraKataMissTerminal}</p>}
        {flash && (
          <p className={styles.flash} data-flash="true">
            <span aria-hidden="true">✓ </span>
            {flash}
          </p>
        )}
        {why && (
          <div className={styles.card} data-card="why">
            <p>{task.why}</p>
            <p className={styles.muted}>{task.hints[0]}</p>
          </div>
        )}
      </section>
      <div className={styles.hero}>
        <KataHero hero={task.hero} skillId={skillId} mode={mode} onTerminalResult={onTerminalResult} onAssisted={markAssisted} />
      </div>
    </div>
  );
}

/** The kata page of one module, with the module picker and the finished line. */
export function InfraKata({ moduleId }: { moduleId: string }) {
  const app = useAppState();
  const list = useMemo(() => katasFor(), []);
  const [seed, setSeed] = useState(0);
  const [round, setRound] = useState(0);
  const [finished, setFinished] = useState<readonly (Result | undefined)[] | null>(null);
  const [live, setLive] = useState('');
  const kata = useMemo(() => kataFor(moduleId, seed), [moduleId, seed]);
  const info = list.find((k) => k.id === moduleId);

  useEffect(() => {
    setFinished(null);
    setSeed(0);
  }, [moduleId]);

  const onResult = useCallback((r: AttemptReport) => app.recordAttempt(r, 'guided'), [app]);
  const onFinished = useCallback((rs: readonly (Result | undefined)[]) => {
    setFinished(rs);
    setLive(t.kataDoneLive);
  }, []);

  const picker = (
    <div className={styles.picker}>
      <Select compact label={t.infraKataPick} value={moduleId} options={list.map((k) => ({ value: k.id, label: `${k.id} · ${k.title}` }))} onChange={(id) => navigate({ kind: 'infra', kata: id })} />
      <a className={styles.freeLink} href="#/infra">
        {t.infraKataFree}
      </a>
    </div>
  );

  if (!kata || !info) {
    return (
      <div className={styles.kata}>
        {picker}
        <p>{t.infraKataUnknown}</p>
      </div>
    );
  }

  const total = kata.challenges.length;
  const done = finished ? finished.filter((r) => r === 'done' || r === 'assisted').length : 0;
  const assistedCount = finished ? finished.filter((r) => r === 'assisted').length : 0;

  return (
    <div className={styles.kata} data-kata={moduleId}>
      <LiveRegion message={live} />
      <div className={styles.head}>
        <h2 className={styles.title}>{info.title}</h2>
        {picker}
      </div>
      {finished ? (
        <div className={styles.done} data-kata-done="true">
          <p className={styles.doneLine}>
            {t.kataDone} {done}/{total}
            {assistedCount > 0 ? `, ${assistedCount} ${t.infraKataAssisted}` : ''}
          </p>
          <div className={styles.doneActions}>
            <ContinueButton stageId={`infra:${moduleId}`} />
            <Button
              variant="secondary"
              onClick={() => {
                setSeed((s) => s + 1);
                setRound((r) => r + 1);
                setFinished(null);
                setLive(t.kataAgainLive);
              }}
            >
              {t.kataAgain}
            </Button>
          </div>
        </div>
      ) : (
        <KataRunner key={`${moduleId}:${seed}:${round}`} challenges={kata.challenges} mode="guided" onResult={onResult} onFinished={onFinished} />
      )}
    </div>
  );
}
