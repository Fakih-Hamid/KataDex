/**
 * Review: short hands-on sessions planned by the local scheduler. One question, ~5 or ~10 minutes
 * are approximate budgets: no countdown, no streaks, stop after any exercise.
 */
import { useMemo, useState } from 'react';
import { allSkills, skillById } from '@/content/catalog';
import { t } from '@/content/ui/strings.en';
import type { EvidenceMode, ProfileId, TrackId } from '@/engine/shared/types';
import { TRACKS } from '@/engine/shared/types';
import { dueItems, planSession, refresherAfterAbsence } from '@/engine/review/scheduler';
import type { PlannedItem, PoolEntry, SessionBudget } from '@/engine/review/types';
import { profileLabel } from '@/engine/search/labels';
import { Button } from '../common/Button';
import { Panel } from '../common/Panel';
import { Disclosure } from '../common/Disclosure';
import { ExerciseHost } from '../exercise/ExerciseHost';
import { useAppState } from '../state/AppState';
import type { AttemptReport } from '../state/contracts';
import styles from './ReviewView.module.css';

const TRACK_LABEL: Record<TrackId, string> = {
  terminal: t.destTerminal,
  keyboard: t.trackKeyboard,
  trackpad: t.trackTrackpad,
  python: t.trackPython,
  sql: t.trackSql,
  infra: t.destInfra,
  soc: t.destSoc,
};

/** Review pool: every skill with independent scenarios, on the learner's primary profiles. */
function buildPool(shell: ProfileId, desktop: ProfileId): PoolEntry[] {
  const pool: PoolEntry[] = [];
  for (const s of allSkills) {
    if (s.reviewScenarios.length === 0) continue;
    const preferred = s.track === 'terminal' ? shell : s.track === 'keyboard' || s.track === 'trackpad' ? desktop : s.answers[0]!.profile;
    const answer = s.answers.find((a) => a.profile === preferred && !a.unsupported) ?? s.answers.find((a) => !a.unsupported);
    if (!answer) continue;
    pool.push({ skillId: s.id, profile: answer.profile, fundamental: s.fundamental, track: s.track });
  }
  return pool;
}

type Stage = { kind: 'setup' } | { kind: 'running'; items: PlannedItem[]; index: number; results: AttemptReport[] } | { kind: 'done'; results: AttemptReport[]; items: PlannedItem[] };

export function ReviewView() {
  const app = useAppState();
  const [budget, setBudget] = useState<SessionBudget>('5min');
  const [tracks, setTracks] = useState<TrackId[]>([]);
  const [basicsOnly, setBasicsOnly] = useState(false);
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [mistakesOnly, setMistakesOnly] = useState(false);
  const [stage, setStage] = useState<Stage>({ kind: 'setup' });
  const [seed, setSeed] = useState(() => Math.floor(Date.now() / 86_400_000)); // day-based seed: stable within a day
  const [resetNonce, setResetNonce] = useState(0);

  const pool = useMemo(() => buildPool(app.prefs.shellProfile, app.prefs.desktopProfile), [app.prefs.shellProfile, app.prefs.desktopProfile]);
  const due = useMemo(() => dueItems(app.records, app.today), [app.records, app.today]);
  const refresher = useMemo(() => refresherAfterAbsence(app.records, pool, app.today, seed), [app.records, pool, app.today, seed]);

  const start = (requested?: string[]) => {
    const filters = {
      ...(tracks.length ? { tracks } : {}),
      ...(basicsOnly ? { basicsOnly: true } : {}),
      ...(pinnedOnly ? { pinned: app.pinned } : {}),
      ...(mistakesOnly ? { mistakesOnly: true } : {}),
    };
    const items = planSession(app.records, pool, { budget, filters, today: app.today, seed, ...(requested ? { requested } : {}) });
    setSeed((s) => s + 1);
    if (items.length === 0) {
      setStage({ kind: 'done', results: [], items: [] });
      return;
    }
    setStage({ kind: 'running', items, index: 0, results: [] });
  };

  if (stage.kind === 'running') {
    const item = stage.items[stage.index]!;
    const skill = skillById(item.skillId);
    const scenarios = skill?.reviewScenarios.filter((r) => r.scenarioId !== item.avoidVariantId) ?? [];
    const pick = scenarios[(seed + stage.index) % Math.max(1, scenarios.length)] ?? skill?.reviewScenarios[0];
    if (!skill || !pick) {
      return <Panel tone="warning">{t.noResults}</Panel>;
    }
    const onResult = (r: AttemptReport) => {
      app.recordAttempt(r, 'independent');
      setStage((s) => (s.kind === 'running' ? { ...s, results: [...s.results, r] } : s));
    };
    const lastResult = stage.results[stage.results.length - 1];
    const answered = stage.results.length > stage.index;
    return (
      <div className={styles.view}>
        <div className={styles.progress}>
          <span>
            {stage.index + 1} / {stage.items.length}
          </span>
          <span className={styles.pill}>{TRACK_LABEL[item.track]}</span>
          <span className={styles.pill}>{profileLabel(item.profile)}</span>
          <span className={styles.reason}>{reasonLabel(item.reason)}</span>
          <Button variant="ghost" onClick={() => setStage({ kind: 'done', results: stage.results, items: stage.items.slice(0, stage.index + (answered ? 1 : 0)) })}>
            {t.reviewStop}
          </Button>
        </div>
        <h1 className={styles.h1}>{skill.title}</h1>
        <ExerciseHost
          key={`${item.skillId}-${stage.index}-${resetNonce}`}
          track={pick.engine}
          scenarioId={pick.scenarioId}
          mode="independent"
          profile={item.profile}
          onResult={onResult}
          onAssisted={() => {
            /* the exercise reports outcome 'assisted' itself */
          }}
          resetNonce={resetNonce}
        />
        {answered && lastResult && (
          <Panel tone={lastResult.outcome === 'success' ? 'success' : lastResult.outcome === 'assisted' ? 'warning' : 'danger'} title={t.whatHappened}>
            <p>{lastResult.explanation}</p>
            {lastResult.outcome === 'assisted' && <p>{t.assistedNote}</p>}
            <div className={styles.row}>
              {lastResult.outcome !== 'success' && (
                <Button onClick={() => setResetNonce((n) => n + 1)}>{t.tryAgainDifferently}</Button>
              )}
              <Button variant="ghost" onClick={() => app.openReference(skill.id, item.profile)}>
                {t.iWantToSeeItAgain}
              </Button>
              <Button
                variant="primary"
                onClick={() =>
                  stage.index + 1 < stage.items.length
                    ? setStage({ ...stage, index: stage.index + 1 })
                    : setStage({ kind: 'done', results: stage.results, items: stage.items })
                }
              >
                {stage.index + 1 < stage.items.length ? t.reviewNext : t.reviewTakeaway}
              </Button>
            </div>
          </Panel>
        )}
      </div>
    );
  }

  if (stage.kind === 'done') {
    const missed = stage.results.filter((r) => r.outcome !== 'success');
    return (
      <div className={styles.view}>
        <h1 className={styles.h1}>{t.reviewTakeaway}</h1>
        {stage.results.length === 0 ? (
          <p>{t.reviewNothingDue}</p>
        ) : (
          <>
            <p>
              {stage.results.filter((r) => r.outcome === 'success').length} of {stage.results.length} done independently.
            </p>
            {missed.length > 0 && (
              <section>
                <h2 className={styles.h2}>{t.reviewRevisit}</h2>
                <ul className={styles.list}>
                  {missed.map((r, i) => {
                    const s = skillById(r.skillId);
                    return (
                      <li key={i}>
                        <button type="button" className={styles.linkBtn} onClick={() => app.openReference(r.skillId, r.profile)}>
                          {s?.title ?? r.skillId}
                        </button>{' '}
                        <span className={styles.muted}>{r.explanation}</span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </>
        )}
        <div className={styles.row}>
          <Button variant="primary" onClick={() => start(missed.map((m) => m.skillId))}>
            {t.reviewPracticeAgain}
          </Button>
          <Button onClick={() => setStage({ kind: 'setup' })}>{t.back}</Button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.view}>
      <h1 className={styles.h1}>{t.reviewTitle}</h1>
      <p className={styles.muted}>{t.reviewIntro}</p>
      {refresher && (
        <Panel tone="feedback">
          <p>{t.reviewAbsence}</p>
          <Button variant="primary" onClick={() => setStage({ kind: 'running', items: refresher.items, index: 0, results: [] })}>
            {t.reviewStart} ({refresher.items.length})
          </Button>
        </Panel>
      )}
      <div className={styles.budgets} role="group" aria-label={t.reviewTitle}>
        {(
          [
            ['one', t.reviewOne, t.reviewOneHint, 'M12 3l2 5 5 2-5 2-2 5-2-5-5-2 5-2z'],
            ['5min', t.review5, t.review5Hint, 'M12 3a9 9 0 1 0 9 9M12 7v5l3 2M17 3l4 0 0 4'],
            ['10min', t.review10, t.review10Hint, 'M4 19V9l8-6 8 6v10M9 19v-6h6v6'],
          ] as const
        ).map(([b, label, hint, d]) => (
          <button key={b} type="button" className={`${styles.budget} ${budget === b ? styles.budgetActive : ''}`} aria-pressed={budget === b} onClick={() => setBudget(b)}>
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={d} />
            </svg>
            <span className={styles.budgetLabel}>{label}</span>
            <span className={styles.budgetHint}>{hint}</span>
          </button>
        ))}
      </div>
      <Disclosure summary={t.reviewFilters}>
      <fieldset className={styles.filters}>
        <div className={styles.checks}>
          {TRACKS.map((tr) => (
            <label key={tr} className={styles.check}>
              <input
                type="checkbox"
                checked={tracks.includes(tr)}
                onChange={(e) => setTracks((ts) => (e.target.checked ? [...ts, tr] : ts.filter((x) => x !== tr)))}
              />
              {TRACK_LABEL[tr]}
            </label>
          ))}
        </div>
        <div className={styles.checks}>
          <label className={styles.check}>
            <input type="checkbox" checked={basicsOnly} onChange={(e) => setBasicsOnly(e.target.checked)} /> {t.basics}
          </label>
          <label className={styles.check}>
            <input type="checkbox" checked={pinnedOnly} onChange={(e) => setPinnedOnly(e.target.checked)} disabled={app.pinned.length === 0} /> {t.essentials}
          </label>
          <label className={styles.check}>
            <input type="checkbox" checked={mistakesOnly} onChange={(e) => setMistakesOnly(e.target.checked)} /> {t.reviewMyMistakes}
          </label>
        </div>
      </fieldset>
      </Disclosure>
      <p className={styles.muted}>
        {due.length} {t.reviewDue} · {pool.length} skills available on {profileLabel(app.prefs.shellProfile)} / {profileLabel(app.prefs.desktopProfile)}
      </p>
      <div className={styles.row}>
        <Button variant="primary" onClick={() => start()}>
          {t.reviewStart}
        </Button>
      </div>
      {!app.storagePersistent && <p className={styles.muted}>{t.storageUnavailable}</p>}
    </div>
  );
}

function reasonLabel(reason: PlannedItem['reason']): string {
  switch (reason) {
    case 'requested':
      return 'Requested';
    case 'missed':
      return 'Missed last time';
    case 'overdue':
      return 'Due';
    case 'fundamental':
      return 'Fundamental';
    case 'fresh':
      return 'Fresh';
  }
}

export type { EvidenceMode };
