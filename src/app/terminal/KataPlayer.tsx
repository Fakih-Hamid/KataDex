/**
 * The kata flow: one slim challenge strip above a full-width live terminal. The learner types in the
 * same session from challenge to challenge (chaining rule in kata.ts); when a goal is met a short flash
 * appears and the next challenge follows after ~900 ms or on Enter. Explanations are pop-ins (token
 * chip, Why?, Other shells), a failed command gets one sentence under the strip, and the side panel
 * (tree, file, processes, services, logs, git, network, containers, environment) sits beside the
 * terminal on wide screens and folds away on narrow ones.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { t } from '@/content/ui/strings.en';
import { skillById } from '@/content/catalog';
import type { GradeResult, PracticeMode } from '@/engine/shared/types';
import {
  getScenario,
  grade,
  homeRelative,
  isBusy,
  objectiveStatus,
  previewPaths,
  type ObjectiveStatus,
  type Scenario,
  type ShellProfileId,
} from '@/engine/terminal';
import { evaluateGoal } from '@/engine/terminal';
import type { AttemptReport } from '../state/contracts';
import { Button } from '../common/Button';
import { LiveRegion } from '../common/LiveRegion';
import { ContinueButton } from '../path/ContinueButton';
import { AnswerBox, needsAnswer } from './AnswerBox';
import { Breadcrumb, DirectoryTree, type TreeHighlights } from './DirectoryTree';
import { FileView } from './FileView';
import type { Kata, KataChallenge } from './kata';
import { commandNameOf, hasOtherShells, OtherShellsCard, TokenChip, whyFor, WhyCard } from './Popins';
import { ProfileInfo } from './ProfileInfo';
import { TerminalWindow } from './TerminalWindow';
import { announce, describeStep, EMPTY_FEEDBACK } from './feedback';
import { useNarrow } from './useNarrow';
import { useTerminalSession, type SessionModel } from './useTerminalSession';
import { WorldPanel, type WorldView } from './WorldPanels';
import styles from './Terminal.module.css';

export const ADVANCE_DELAY_MS = 900;

type ChallengeResult = 'done' | 'assisted' | 'skipped';

export interface KataPlayerProps {
  kata: Kata;
  profile: ShellProfileId;
  mode: PracticeMode;
  onResult: (report: AttemptReport) => void;
  onAssisted: () => void;
  compact?: boolean;
  /** Plain terminal view: hides the side panel and the pop-ins. */
  plain?: boolean;
  fallbackNote?: string | null;
  /** Rebuild with new variants (kata) or take another variant (single challenge). */
  onAgain?: (() => void) | undefined;
  onNextKata?: (() => void) | undefined;
}

function sideView(scenario: Scenario): { view: 'tree' | 'file' | WorldView; file?: string } {
  if (scenario.kind === 'goal') {
    const v = scenario.view ?? 'tree';
    if (v === 'file') return scenario.viewPath ? { view: 'file', file: scenario.viewPath } : { view: 'tree' };
    return { view: v };
  }
  if (scenario.kind === 'count' || scenario.kind === 'read-file') return { view: 'file', file: scenario.file };
  return { view: 'tree' };
}

function referenceLine(answerRef: string | undefined, profile: ShellProfileId): string | null {
  const a = answerRef ? skillById(answerRef)?.answers.find((x) => x.profile === profile) : undefined;
  return a && !a.unsupported ? a.answer : null;
}

/** "After this command, …" names the decoded command inline. */
function PredictQuestion({ question, command }: { question: string; command: string | null }) {
  if (!command) return <>{question}</>;
  const i = question.indexOf('this command');
  if (i < 0)
    return (
      <>
        {question} <code>{command}</code>
      </>
    );
  return (
    <>
      {question.slice(0, i)}
      <code>{command}</code>
      {question.slice(i + 'this command'.length)}
    </>
  );
}

export function KataPlayer({ kata, profile, mode, onResult, onAssisted, compact = false, plain = false, fallbackNote = null, onAgain, onNextKata }: KataPlayerProps) {
  const total = kata.challenges.length;
  const single = total === 1;
  const [index, setIndex] = useState(0);
  const challenge: KataChallenge = kata.challenges[index] ?? kata.challenges[0]!;
  const scenario = getScenario(challenge.scenarioId)!;
  const firstScenario = getScenario(kata.challenges[0]!.scenarioId)!;
  const session = useTerminalSession(firstScenario, profile, 'kata');

  const [results, setResults] = useState<Record<number, ChallengeResult>>({});
  const [assisted, setAssisted] = useState(false);
  const assistedRef = useRef(false);
  const assistedTold = useRef(false);
  const [hintsShown, setHintsShown] = useState(0);
  const [flash, setFlash] = useState<string | null>(null);
  const [advancePending, setAdvancePending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [answer, setAnswer] = useState('');
  const [answerResult, setAnswerResult] = useState<GradeResult | null>(null);
  const [reported, setReported] = useState<AttemptReport | null>(null);
  const reportedRef = useRef(false);
  const [predictPick, setPredictPick] = useState<string>('');
  const [predictWrong, setPredictWrong] = useState<string | null>(null);
  const [whyOpen, setWhyOpen] = useState(false);
  const [othersOpen, setOthersOpen] = useState(false);
  const [chip, setChip] = useState<{ line: string; open: boolean } | null>(() => {
    const ref = challenge.decoded ? referenceLine(challenge.answerRef, profile) : null;
    return ref ? { line: ref, open: true } : null;
  });
  const seenCommands = useRef<Set<string>>(new Set());
  const [finished, setFinished] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [preview, setPreview] = useState<readonly string[]>([]);
  const narrow = useNarrow();
  const [sideOpen, setSideOpen] = useState(false);
  const showSide = !narrow || sideOpen;

  const markAssisted = useCallback(() => {
    assistedRef.current = true;
    setAssisted(true);
    if (!assistedTold.current) {
      assistedTold.current = true;
      onAssisted();
    }
  }, [onAssisted]);

  // Feedback for the last submitted line (kept across a chained challenge change).
  const lastFeedback = useMemo(
    () => (session.lastEvents.length === 0 && session.lastLine === undefined ? EMPTY_FEEDBACK : describeStep(session.lastBefore, session.state, session.lastEvents, session.lastLine)),
    [session.lastBefore, session.state, session.lastEvents, session.lastLine],
  );

  const isDo = challenge.kind === 'do';
  const status: ObjectiveStatus = useMemo(() => (isDo ? objectiveStatus(scenario, session.state, session.trace) : 'pending'), [isDo, scenario, session.state, session.trace]);
  const goalEval = useMemo(() => (scenario.kind === 'goal' ? evaluateGoal(scenario, session.before, session.state, session.trace) : null), [scenario, session.before, session.state, session.trace]);
  const acted = session.steps.length >= 2;

  const misconception = useMemo(() => {
    if (!isDo || reported || !acted || status === 'reached') return null;
    const g = grade(scenario, session.before, session.state, session.trace, { assisted: assistedRef.current });
    if (!g.misconception || g.misconception === 'objective-not-reached' || /^(Objective not reached yet|Not there yet)/.test(g.explanation)) return null;
    return g.explanation;
  }, [isDo, reported, acted, status, scenario, session.before, session.state, session.trace]);

  const report = useCallback(
    (g: GradeResult) => {
      if (reportedRef.current) return;
      reportedRef.current = true;
      const r: AttemptReport = {
        skillId: scenario.skillId,
        track: 'terminal',
        profile,
        variantId: scenario.id,
        evidence: 'observed',
        outcome: g.outcome,
        explanation: g.explanation,
        ...(g.misconception !== undefined ? { misconception: g.misconception } : {}),
        ...(g.methodDemonstrated !== undefined ? { methodDemonstrated: g.methodDemonstrated } : {}),
      };
      setReported(r);
      onResult(r);
    },
    [onResult, profile, scenario],
  );

  const complete = useCallback(
    (text: string) => {
      setResults((r) => ({ ...r, [index]: assistedRef.current ? 'assisted' : 'done' }));
      setFlash(text);
      const next = kata.challenges[index + 1];
      if (!single) setAdvancePending(true);
      setAnnouncement(`${t.termGoalMet} ${text}${next ? ` ${t.termNextOnEnter}` : ''}`);
    },
    [index, kata.challenges, single],
  );

  const advance = useCallback(() => {
    setAdvancePending(false);
    const nextIdx = index + 1;
    const next = kata.challenges[nextIdx];
    if (!next) {
      setFinished(true);
      return;
    }
    const sc = getScenario(next.scenarioId)!;
    const fresh = session.begin(sc);
    setIndex(nextIdx);
    setNotice(fresh ? t.termFreshChallenge : null);
    setFlash(null);
    setHintsShown(0);
    assistedRef.current = false;
    assistedTold.current = false;
    setAssisted(false);
    setAnswer('');
    setAnswerResult(null);
    setReported(null);
    reportedRef.current = false;
    setPredictPick('');
    setPredictWrong(null);
    setWhyOpen(false);
    setOthersOpen(false);
    const ref = next.decoded ? referenceLine(next.answerRef, profile) : null;
    setChip(ref ? { line: ref, open: true } : (c) => (c ? { ...c, open: false } : c));
    setAnnouncement(`${t.termNextChallenge}: ${next.kind === 'predict' ? (next.predict?.question ?? next.text) : next.text}${fresh ? ` ${t.termFreshChallenge}` : ''}`);
  }, [index, kata.challenges, profile, session]);

  useEffect(() => {
    if (!advancePending) return;
    const timer = setTimeout(advance, ADVANCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [advancePending, advance]);

  const skip = () => {
    setResults((r) => ({ ...r, [index]: 'skipped' }));
    advance();
  };

  // A replaced session (reset) re-opens the attempt; the assisted flag stays: what was seen was seen.
  useEffect(() => {
    reportedRef.current = false;
    setReported(null);
    setAnswer('');
    setAnswerResult(null);
    setPreview([]);
    setFlash(null);
  }, [session.generation]);

  // After every submitted line: chip, announcement, and grading when the state alone reaches the goal.
  const stepCount = session.steps.length;
  const lastLine = session.lastLine;
  useEffect(() => {
    if (stepCount < 2) return;
    if (lastLine && lastLine !== '^C' && lastLine !== '^Z') {
      const name = commandNameOf(lastLine, profile);
      const firstUse = name !== null && !seenCommands.current.has(name);
      if (name) seenCommands.current.add(name);
      if (firstUse || lastFeedback.errors.length > 0) setChip({ line: lastLine.trim(), open: true });
      else setChip((c) => (c ? { ...c, open: false } : c));
    }
    let text = announce(lastFeedback);
    if (isDo && !reportedRef.current && !flash) {
      if (status === 'reached') {
        if (needsAnswer(scenario)) text += ` ${t.objectiveReached} ${t.termNextAnswer}`;
        else {
          const g = grade(scenario, session.before, session.state, session.trace, { assisted: assistedRef.current });
          report(g);
          const said = lastFeedback.errors[0] ?? lastFeedback.lines[0] ?? g.explanation;
          complete(`${lastLine ? `${lastLine.trim()} · ` : ''}${said}`);
          return;
        }
      } else if (status === 'failed') {
        const g = grade(scenario, session.before, session.state, session.trace, { assisted: assistedRef.current });
        report(g);
        text += ` ${g.explanation}`;
      }
    }
    setAnnouncement(text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepCount, session.generation, index]);

  const submitAnswer = () => {
    const g = grade(scenario, session.before, session.state, session.trace, { assisted: assistedRef.current, answer });
    setAnswerResult(g);
    report(g);
    if (g.outcome === 'missed') {
      setAnnouncement(g.explanation);
      markAssistedLocal();
    } else complete(g.explanation);
  };
  // A wrong answer or prediction counts the challenge as assisted in the kata tally, without telling the host.
  const markAssistedLocal = () => {
    assistedRef.current = true;
    setAssisted(true);
  };

  const checkPrediction = (id: string) => {
    setPredictPick(id);
    const c = challenge.predict?.choices.find((x) => x.id === id);
    if (!c) return;
    if (c.correct) complete(c.feedback);
    else {
      setPredictWrong(c.feedback);
      markAssistedLocal();
      setAnnouncement(c.feedback);
    }
  };

  // Enter on an empty line while the flash shows moves on at once.
  const playerSession: SessionModel = useMemo(
    () => ({
      ...session,
      submit: (line: string) => {
        if (advancePending && line.trim() === '' && !session.state.editor) advance();
        else session.submit(line);
      },
    }),
    [session, advancePending, advance],
  );

  const onDraft = mode === 'guided' ? (draft: string) => setPreview(previewPaths(session.state, draft).map((p) => p.path)) : undefined;
  const highlights: TreeHighlights = useMemo(
    () => ({ listed: lastFeedback.listed, preview, created: lastFeedback.created, printedLocation: lastFeedback.printedLocation }),
    [lastFeedback, preview],
  );

  const hints = scenario.hints[profile];
  const side = sideView(scenario);
  const filePath = side.file ? homeRelative(profile, side.file) : null;
  const why = whyFor(challenge.answerRef, profile, challenge.why, lastFeedback.details);
  const others = challenge.compare !== false && hasOtherShells(challenge.answerRef);
  const busy = isBusy(session.state);
  const posix = profile === 'linux-bash' || profile === 'macos-zsh';
  const objective = reported ? reported.outcome : status === 'reached' ? 'reached' : status === 'failed' ? 'failed' : flash ? 'success' : 'pending';
  const done = Object.values(results).filter((r) => r !== 'skipped').length;
  const assistedCount = Object.values(results).filter((r) => r === 'assisted').length;

  // One sentence under the strip: what the last command did (error first), then any misconception.
  const feedbackLine = lastFeedback.notices[0]
    ? { kind: 'notice', text: lastFeedback.notices[0] }
    : lastFeedback.errors[0]
      ? { kind: 'error', text: lastFeedback.errors[0] }
      : lastFeedback.lines[0]
        ? { kind: 'line', text: lastFeedback.lines[0] }
        : null;

  const rootClass = `${styles.exercise} ${compact ? styles.exerciseCompact : ''}`;

  if (finished) {
    return (
      <div className={rootClass} data-kata={kata.id} data-profile={profile}>
        <div className={styles.kataDone} data-kata-done="true">
          <p className={styles.kataDoneText}>
            {t.termKataDone} {done}/{total}
            {assistedCount > 0 ? `, ${assistedCount} ${t.termKataAssisted}` : ''}
          </p>
          {onNextKata && <ContinueButton stageId={`terminal:${kata.id}`} />}
          {onAgain && (
            <Button variant="secondary" onClick={onAgain}>
              {t.termKataAgain}
            </Button>
          )}
        </div>
        <LiveRegion message={`${t.termKataDone} ${done}/${total}`} />
      </div>
    );
  }

  return (
    <div className={rootClass} data-scenario={scenario.id} data-profile={profile} data-kata={kata.id}>
      <section className={styles.strip} aria-label={t.termChallenge} data-objective={objective}>
        <div className={styles.stripRow}>
          {!single && (
            <ol className={styles.dots} aria-label={`${t.termChallenge} ${index + 1} ${t.termStepOf} ${total}`}>
              {kata.challenges.map((c, i) => {
                const r = results[i];
                const cls = i === index ? styles.dotCurrent : r === 'skipped' ? styles.dotSkipped : r ? styles.dotDone : '';
                return (
                  <li key={c.key} className={`${styles.dot} ${cls}`} aria-current={i === index ? 'step' : undefined}>
                    <span className="visually-hidden">{r === 'skipped' ? t.termChallengeSkipped : r ? t.termChallengeDone : i === index ? t.termChallengeCurrent : t.termChallengeOpen}</span>
                  </li>
                );
              })}
            </ol>
          )}
          <div className={styles.stripTask}>
            {challenge.context && <p className={styles.stripContext}>{challenge.context}</p>}
            <p className={styles.stripText}>
              <span className="visually-hidden">{t.termGoal}: </span>
              {challenge.kind === 'predict' ? <PredictQuestion question={challenge.predict?.question ?? challenge.text} command={challenge.decoded ? referenceLine(challenge.answerRef, profile) : null} /> : challenge.text}
            </p>
          </div>
          {assisted && <span className={styles.badge}>{t.termAssistedBadge}</span>}
          {isDo && !plain && (
            <button
              type="button"
              className={styles.hintKey}
              aria-label={hintsShown < 3 ? `${t.termHintLevel} ${hintsShown + 1}/3` : t.termHintsAll}
              disabled={hintsShown >= 3}
              onClick={() => {
                setHintsShown((n) => Math.min(3, n + 1));
                markAssisted();
              }}
            >
              ?
            </button>
          )}
          {!single && (
            <Button variant="ghost" onClick={skip}>
              {t.termSkip}
            </Button>
          )}
        </div>

        {fallbackNote && <p className={styles.stripNote}>{fallbackNote}</p>}
        {notice && <p className={styles.stripNote} data-notice="fresh">{notice}</p>}

        {isDo && goalEval && !plain && (
          <ul className={styles.checklist} aria-label={t.termChecklist}>
            {goalEval.checks.map((c, i) => (
              <li key={i} className={c.met ? styles.checkMet : undefined} data-check={c.met ? 'met' : 'open'}>
                <span aria-hidden="true">{c.met ? '✓' : '○'}</span> {c.label}
                <span className="visually-hidden"> ({c.met ? t.termCheckDone : t.termCheckOpen})</span>
              </li>
            ))}
          </ul>
        )}

        {hintsShown > 0 && (
          <ol className={styles.hintList} aria-label={t.hint}>
            {[t.hintConceptual, t.hintPartial, t.hintWorked].slice(0, hintsShown).map((label, i) => (
              <li key={i} className={styles.hintItem}>
                <strong>{label}.</strong> {i === 2 ? <code>{hints[2]}</code> : hints[i]}
              </li>
            ))}
          </ol>
        )}

        {challenge.kind === 'predict' && challenge.predict && !flash && (
          <div className={styles.quickFire} role="group" aria-label={challenge.predict.question}>
            {challenge.predict.choices.map((c) => (
              <button key={c.id} type="button" className={styles.quickChoice} aria-pressed={predictPick === c.id} onClick={() => checkPrediction(c.id)}>
                <code>{c.label}</code>
              </button>
            ))}
            {predictWrong && (
              <p className={styles.stripMiss} data-feedback="misconception">
                {predictWrong}
              </p>
            )}
          </div>
        )}

        {isDo && status === 'reached' && needsAnswer(scenario) && !flash && (
          <AnswerBox scenario={scenario} profile={profile} state={session.state} before={session.before} trace={session.trace} answer={answer} setAnswer={setAnswer} onSubmit={submitAnswer} />
        )}
        {answerResult && answerResult.outcome === 'missed' && !flash && (
          <p className={styles.stripMiss} data-feedback="answer">
            {answerResult.explanation}
          </p>
        )}

        {flash ? (
          <p className={styles.flashLine} data-flash="true">
            <span aria-hidden="true">✓ </span>
            {flash}
            {single && onAgain && (
              <Button variant="ghost" onClick={onAgain}>
                {t.newChallenge}
              </Button>
            )}
          </p>
        ) : (
          <>
            {feedbackLine && (
              <p className={feedbackLine.kind === 'error' ? styles.stripError : feedbackLine.kind === 'notice' ? styles.stripNote : styles.stripLine} data-feedback={feedbackLine.kind}>
                {feedbackLine.text}
              </p>
            )}
            {misconception && (
              <p className={styles.stripMiss} data-feedback="misconception">
                {misconception}
                {status === 'failed' && (
                  <Button variant="ghost" onClick={session.reset}>
                    {t.termResetQuiet}
                  </Button>
                )}
              </p>
            )}
          </>
        )}
        {busy && <p className={styles.stripNote}>{posix ? t.termBusyPosix : t.termBusy}</p>}

        {!plain && (chip || why || others) && (
          <div className={styles.chips}>
            {chip && <TokenChip line={chip.line} profile={profile} open={chip.open} onToggle={() => setChip((c) => (c ? { ...c, open: !c.open } : c))} />}
            {why && (
              <button type="button" className={styles.chip} aria-expanded={whyOpen} onClick={() => setWhyOpen((v) => !v)}>
                {t.termWhy}
              </button>
            )}
            {others && challenge.answerRef && (
              <button type="button" className={styles.chip} aria-expanded={othersOpen} onClick={() => setOthersOpen((v) => !v)}>
                {t.termOtherShells}
              </button>
            )}
          </div>
        )}
        {!plain && whyOpen && why && <WhyCard why={why} />}
        {!plain && othersOpen && challenge.answerRef && <OtherShellsCard answerRef={challenge.answerRef} profile={profile} />}
      </section>

      <div className={`${styles.scene} ${plain ? styles.scenePlain : ''}`}>
        <TerminalWindow session={playerSession} profile={profile} onDraftChange={onDraft} compact={compact} prominentHistoryKeys={scenario.kind === 'history-edit'} />
        {!plain && (
          <div className={styles.sceneSide}>
            <Breadcrumb state={session.state} highlight={lastFeedback.printedLocation !== undefined}>
              {narrow && (
                <button type="button" className={`${styles.toggle} ${styles.treeToggle}`} aria-expanded={sideOpen} onClick={() => setSideOpen((v) => !v)}>
                  {side.view === 'tree' ? (sideOpen ? t.termHideTree : t.termShowTree) : sideOpen ? t.termHidePanel : t.termShowPanel}
                </button>
              )}
            </Breadcrumb>
            {showSide &&
              (side.view === 'tree' ? (
                <DirectoryTree state={session.state} highlights={highlights} compact={compact} />
              ) : side.view === 'file' && filePath ? (
                <FileView state={session.state} filePath={filePath} trace={session.trace} />
              ) : side.view !== 'file' ? (
                <WorldPanel state={session.state} view={side.view} />
              ) : null)}
          </div>
        )}
      </div>

      {!compact && !plain && <ProfileInfo profile={profile} />}
      <LiveRegion message={announcement} />
    </div>
  );
}
