/**
 * SOC destination pane. Keeps one in-memory session per case (never stored), follows the route for the
 * case id and the activity, opens practice scenes requested by search/review over the current case, and
 * remembers a "Back to the case" return point after a visit to the infrastructure rack.
 */
import { useEffect, useState } from 'react';
import { CASES, getCase, listCaseIds, type Activity } from '@/engine/soc';
import type { PracticeMode } from '@/engine/shared/types';
import { t } from '@/content/ui/strings.en';
import { Button } from '@/app/common/Button';
import { Panel } from '@/app/common/Panel';
import { Select } from '@/app/common/Select';
import { useAppState } from '@/app/state/AppState';
import type { SceneRequest } from '@/app/state/contracts';
import { href, navigate, type Route } from '@/app/router';
import { ALL_ACTIVITIES, CaseWorkbench } from './CaseWorkbench';
import type { SessionUpdate } from './EvidenceTable';
import { createSession, type CaseSession } from './session';
import { SocExercise } from './SocExercise';
import { SocKata } from './SocKata';
import styles from './Soc.module.css';

export const DEFAULT_CASE_ID = 'soc-01';

const DIFFICULTY_LABEL = { guided: t.socDifficultyGuided, transfer: t.socDifficultyTransfer, mission: t.socDifficultyMission } as const;

function resolveCaseId(id: string | undefined): string {
  return id && listCaseIds().includes(id) ? id : DEFAULT_CASE_ID;
}

export function SocPane({ route, active, scene }: { route: Extract<Route, { kind: 'soc' }>; active: boolean; scene: SceneRequest | null }) {
  const { recordAttempt } = useAppState();
  const routeCaseId = resolveCaseId(route.caseId);
  const [caseId, setCaseId] = useState(routeCaseId);
  const [sessions, setSessions] = useState<Record<string, CaseSession>>({});
  const [rackReturn, setRackReturn] = useState<{ caseId: string; snapshot: CaseSession } | null>(null);
  const [overlay, setOverlay] = useState<SceneRequest | null>(null);

  useEffect(() => setCaseId(routeCaseId), [routeCaseId]);

  const session = sessions[caseId] ?? createSession(caseId, route.activity ?? 'discover');
  const update: SessionUpdate = (patch) =>
    setSessions((prev) => {
      const cur = prev[caseId] ?? createSession(caseId, route.activity ?? 'discover');
      const next = typeof patch === 'function' ? patch(cur) : { ...cur, ...patch };
      return { ...prev, [caseId]: next };
    });

  // The route's activity segment wins when it changes (browser Back included).
  const routeActivity = route.activity;
  useEffect(() => {
    if (routeActivity && routeActivity !== session.activity) update({ activity: routeActivity });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeActivity, caseId]);

  // A scene requested by search or review opens over the current case without discarding it.
  useEffect(() => {
    if (scene && scene.engine === 'soc') setOverlay(scene);
  }, [scene?.nonce, scene]);

  const c = getCase(caseId);
  const mode: PracticeMode = c?.difficulty === 'guided' ? 'guided' : 'independent';

  const openCase = (id: string) => {
    setCaseId(id);
    const act = sessions[id]?.activity;
    navigate(act ? { kind: 'soc', caseId: id, activity: act } : { kind: 'soc', caseId: id });
  };
  const onActivityChange = (a: Activity) => navigate({ kind: 'soc', caseId, activity: a });
  const reset = () =>
    setSessions((prev) => ({
      ...prev,
      [caseId]: { ...createSession(caseId, session.activity), view: session.view, notebookOpen: session.notebookOpen, narrowTab: session.narrowTab },
    }));
  const openRack = (assetId: string) => {
    setRackReturn({ caseId, snapshot: session });
    navigate({ kind: 'infra', view: 'rack', id: assetId });
  };
  const backToCase = () => {
    if (!rackReturn) return;
    setSessions((prev) => ({ ...prev, [rackReturn.caseId]: rackReturn.snapshot }));
    setCaseId(rackReturn.caseId);
    navigate({ kind: 'soc', caseId: rackReturn.caseId, activity: rackReturn.snapshot.activity });
    setRackReturn(null);
  };

  const picker = (
    <>
      <Select
        label={t.socCasePicker}
        compact
        value={caseId}
        options={CASES.map((k) => ({ value: k.id, label: `${k.title} · ${DIFFICULTY_LABEL[k.difficulty]}` }))}
        onChange={openCase}
      />
      <a className={styles.small} href={href({ kind: 'soc', kata: 'S01' })}>
        {t.socKataPlay}
      </a>
    </>
  );
  const kataMode = route.kata !== undefined;

  return (
    <div className={styles.root} data-destination="soc" aria-busy={!active ? undefined : false}>
      {rackReturn && (
        <Panel tone="feedback" as="div">
          <div className={styles.banner}>
            <span>{t.socRackVisited}</span>
            <Button variant="primary" onClick={backToCase}>
              {t.socBackToCase}
            </Button>
            <a className={styles.small} href={href({ kind: 'infra', view: 'rack', id: c?.assetLinks[0]?.assetId ?? '' })}>
              {t.socOpenInRack}
            </a>
            <Button variant="ghost" onClick={() => setRackReturn(null)}>
              {t.socDismiss}
            </Button>
          </div>
        </Panel>
      )}

      {overlay && (
        <Panel
          tone="feedback"
          title={t.socPracticeScene}
          actions={
            <Button variant="secondary" onClick={() => setOverlay(null)}>
              {t.backToExercise}
            </Button>
          }
        >
          <SocExercise
            key={overlay.nonce}
            scenarioId={overlay.scenarioId}
            mode={overlay.mode}
            compact
            onResult={(report) => recordAttempt(report, overlay.mode)}
            onAssisted={() => undefined}
          />
        </Panel>
      )}

      {kataMode && (
        <div hidden={!!overlay}>
          <SocKata kataId={route.kata} onPickKata={(id) => navigate({ kind: 'soc', kata: id })} />
        </div>
      )}

      <div hidden={!!overlay || kataMode}>
        <CaseWorkbench
          session={session}
          update={update}
          mode={mode}
          activities={ALL_ACTIVITIES}
          header={picker}
          onGraded={(_grade, report) => recordAttempt(report, mode)}
          onOpenRack={openRack}
          onReset={reset}
          onActivityChange={onActivityChange}
        />
      </div>
    </div>
  );
}
