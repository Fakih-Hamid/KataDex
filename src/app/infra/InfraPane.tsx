/**
 * Infrastructure destination: Explore / Guided tour / Audit mission over the same
 * five views (Rack, Network, Virtualization, Services, Evidence). Selection,
 * scenario time, filters, console state and mission notes live in memory here and
 * survive the pane being hidden.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DateOnly } from '@/engine/shared/types';
import {
  DRILL_KINDS,
  EVIDENCE_REGISTER,
  SCENARIO_DATE,
  WORKED_MISSION,
  applyRackFilters,
  createConsole,
  drillFromSeed,
  facetValues,
  fixtureVariant,
  formatLongDate,
  kindOf,
  objectsAt,
  relatedTo,
  type ConsoleState,
  type Drill,
  type DrillGrade,
  type DrillKind,
  type RackFilters,
  type ViewTarget,
} from '@/engine/infra';
import { t } from '@/content/ui/strings.en';
import type { SceneRequest } from '../state/contracts';
import { useAppState } from '../state/AppState';
import { navigate, type Route } from '../router';
import { Workspace } from '../shell/Workspace';
import { Button } from '../common/Button';
import { Disclosure } from '../common/Disclosure';
import { LiveRegion } from '../common/LiveRegion';
import { Panel } from '../common/Panel';
import { Select } from '../common/Select';
import { RackView, type LabCtx } from './RackView';
import { RackFilterPanel } from './RackFilters';
import { NetworkView } from './NetworkView';
import { VirtualizationView } from './VirtualizationView';
import { ServicesView } from './ServicesView';
import { EvidenceView } from './EvidenceView';
import { Inspector } from './Inspector';
import { ConsolePanel } from './ConsolePanel';
import { MissionPanel } from './MissionPanel';
import { DrillCard } from './DrillCard';
import { InfraExercise } from './InfraExercise';
import { InfraKata } from './InfraKata';
import { katasFor, kataHref } from './kata';
import { useMission } from './useMission';
import { ACTIVITIES, INFRA_VIEWS, activityLabel, buildConsole, consoleKey, consoleRefFromTarget, objectKindLabel, viewFromEngine, viewLabel, type Activity, type ConsoleRef, type Emphasis, type InfraView } from './model';
import styles from './infra.module.css';

type InfraRoute = Extract<Route, { kind: 'infra' }>;

function routeView(route: InfraRoute): InfraView {
  return route.view && route.view !== 'mission' ? route.view : 'rack';
}

const NARROW_QUERY = '(max-width: 960px)';

export function InfraPane({ route, active, scene }: { route: InfraRoute; active: boolean; scene: SceneRequest | null }) {
  const app = useAppState();

  // --- Fixture, time, selection -------------------------------------------------
  const [fixtureSeed, setFixtureSeed] = useState(0);
  const fixture = useMemo(() => fixtureVariant(fixtureSeed), [fixtureSeed]);
  const [date, setDate] = useState<DateOnly>(SCENARIO_DATE);
  const inventory = useMemo(() => objectsAt(fixture, date), [fixture, date]);
  const [activity, setActivity] = useState<Activity>(route.view === 'mission' ? 'mission' : 'explore');
  const [view, setView] = useState<InfraView>(routeView(route));
  const [selectedId, setSelectedId] = useState<string | null>(route.id ?? null);
  const [fromLink, setFromLink] = useState<boolean>(Boolean(route.id));
  const [live, setLive] = useState('');
  const [banner, setBanner] = useState<string | null>(null);

  useEffect(() => {
    if (route.view === 'mission') setActivity('mission');
    else if (route.view) setView(route.view);
  }, [route.view]);
  useEffect(() => {
    if (!route.id) return;
    setSelectedId((cur) => {
      if (cur !== route.id) {
        setDate(fixture.defaultDate);
        setFromLink(true);
      }
      return route.id ?? cur;
    });
  }, [route.id, fixture.defaultDate]);

  const [narrow, setNarrow] = useState<boolean>(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(NARROW_QUERY).matches);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(NARROW_QUERY);
    const onChange = (e: MediaQueryListEvent): void => setNarrow(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!banner) return;
    const id = window.setTimeout(() => setBanner(null), 5000);
    return () => window.clearTimeout(id);
  }, [banner]);

  // --- Mission and evidence -----------------------------------------------------
  const mission = useMission(WORKED_MISSION, 'guided');
  const evidence = activity === 'mission' ? mission.mission.evidence : EVIDENCE_REGISTER;

  // --- Filters ---------------------------------------------------------------------
  const [filters, setFilters] = useState<RackFilters>({});
  const [filterText, setFilterText] = useState('');
  const [conceptIds, setConceptIds] = useState<readonly string[] | null>(null);
  const filterResult = useMemo(() => applyRackFilters(fixture, date, filters), [fixture, date, filters]);
  const filtersActive = filterResult.activeFacets.length > 0;

  // --- Relationships of the selection ------------------------------------------
  const highlighted = useMemo(() => {
    if (!selectedId) return new Set<string>();
    const set = new Set(relatedTo(fixture, selectedId, date).highlighted);
    const ev = evidence.find((e) => e.id === selectedId);
    if (ev) for (const s of ev.subjectIds) set.add(s);
    return set;
  }, [fixture, selectedId, date, evidence]);

  const emphasisOf = useCallback(
    (id: string): Emphasis => {
      if (id === selectedId) return 'selected';
      if (highlighted.has(id)) return 'related';
      if (conceptIds) return conceptIds.includes(id) ? 'match' : 'dim';
      if (filtersActive) {
        if (filterResult.matchingGuestIds.includes(id) || filterResult.matchingDeviceIds.includes(id)) return 'match';
        if (filterResult.highlightedAncestors.includes(id)) return 'ancestor';
        return 'dim';
      }
      return selectedId ? 'dim' : 'normal';
    },
    [selectedId, highlighted, conceptIds, filtersActive, filterResult],
  );

  // --- Guided tour ------------------------------------------------------------------
  const tour = WORKED_MISSION.guidedRoute;
  const [tourStep, setTourStep] = useState(0);
  const currentStep = activity === 'tour' ? tour[tourStep] : undefined;
  const targetObjectId = useCallback(
    (target: ViewTarget): string | null => {
      if (target.id === 'restore-report') return evidence.find((e) => e.kind === 'restore-report')?.id ?? null;
      if (viewFromEngine(target.view) === 'console') return null;
      if (/^U\d+$/.test(target.id)) return null;
      return target.id;
    },
    [evidence],
  );
  const nextTargetId = currentStep ? targetObjectId(currentStep.target) : null;
  const nextTargetView = currentStep ? viewFromEngine(currentStep.target.view) : null;

  useEffect(() => {
    if (!currentStep || !nextTargetId) return;
    if (selectedId === nextTargetId && view === nextTargetView) {
      const next = tourStep + 1;
      setTourStep(next);
      setLive(next < tour.length ? `${t.infraStepDone} ${tour[next]?.instruction ?? ''}` : t.infraTourComplete);
    }
  }, [selectedId, view, currentStep, nextTargetId, nextTargetView, tourStep, tour]);

  // --- Selection and navigation -------------------------------------------------
  const select = useCallback(
    (id: string) => {
      setSelectedId(id);
      setLive(`${t.infraSelected} ${id} (${objectKindLabel(fixture, evidence, id)})`);
      navigate({ kind: 'infra', view, id }, { replace: true });
    },
    [fixture, evidence, view],
  );
  const openView = useCallback(
    (v: InfraView) => {
      setView(v);
      navigate(selectedId ? { kind: 'infra', view: v, id: selectedId } : { kind: 'infra', view: v }, { replace: true });
    },
    [selectedId],
  );

  // --- Consoles ------------------------------------------------------------------------
  const [consoleRef, setConsoleRef] = useState<ConsoleRef | null>(null);
  const [consoleStates, setConsoleStates] = useState<Record<string, ConsoleState>>({});
  const consoleModel = useMemo(() => (consoleRef ? buildConsole(consoleRef, fixture, date) : null), [consoleRef, fixture, date]);
  const consoleState = consoleRef && consoleModel ? (consoleStates[consoleKey(consoleRef)] ?? createConsole(consoleModel)) : null;
  const openConsole = useCallback((ref: ConsoleRef) => {
    setConsoleRef(ref);
    setLive(`${t.infraConsoleOpened} ${consoleKey(ref)}`);
  }, []);

  const goTo = useCallback(
    (target: ViewTarget) => {
      const v = viewFromEngine(target.view);
      if (v === 'console') {
        const ref = consoleRefFromTarget(fixture, target.id);
        if (ref) openConsole(ref);
        return;
      }
      setView(v);
      const id = targetObjectId(target);
      if (id) {
        setSelectedId(id);
        navigate({ kind: 'infra', view: v, id }, { replace: true });
      } else navigate({ kind: 'infra', view: v }, { replace: true });
    },
    [fixture, openConsole, targetObjectId],
  );

  // --- Scene requests (search / review) ------------------------------------------
  const [sceneOpen, setSceneOpen] = useState<SceneRequest | null>(null);
  useEffect(() => {
    if (scene) setSceneOpen(scene);
  }, [scene?.nonce, scene]);

  // --- Drills --------------------------------------------------------------------------
  const [drillKind, setDrillKind] = useState<DrillKind>('unit-lookup');
  const [drillSeed, setDrillSeed] = useState(0);
  const drill = useMemo(() => drillFromSeed(drillKind, drillSeed), [drillKind, drillSeed]);
  const activateDrill = (d: Drill): void => {
    setFixtureSeed(d.fixtureSeed);
    setDate(d.date);
    goTo(d.entryPoint);
  };
  const onDrillGraded = (g: DrillGrade): void => {
    setLive(`${t.infraGraded} ${g.outcome}. ${g.explanation}`);
    app.recordAttempt({ skillId: g.skillId, track: 'infra', profile: 'infra-lab', variantId: drill.id, evidence: 'simulated', outcome: g.outcome, explanation: g.explanation, ...(g.misconception ? { misconception: g.misconception } : {}) }, 'guided');
  };

  const ctx: LabCtx = { fixture, date, inventory, selectedId, emphasisOf, select, nextTargetId, narrow };
  const dates = facetValues(fixture).scenarioTime;
  const markAssisted = (): void => {
    if (activity === 'mission') mission.markAssisted();
  };

  const viewPanel = (() => {
    switch (view) {
      case 'rack':
        return <RackView ctx={ctx} filtersActive={filtersActive || conceptIds !== null} />;
      case 'network':
        return <NetworkView ctx={ctx} onGlossary={markAssisted} />;
      case 'virtualization':
        return <VirtualizationView ctx={ctx} onGlossary={markAssisted} />;
      case 'services':
        return <ServicesView ctx={ctx} />;
      case 'evidence':
        return <EvidenceView ctx={ctx} evidence={evidence} onGlossary={markAssisted} attached={activity === 'mission' ? mission.draft.attached : undefined} onToggleAttach={activity === 'mission' && !mission.grade ? mission.toggleAttach : undefined} />;
    }
  })();

  const left = (() => {
    switch (activity) {
      case 'explore':
        return (
          <>
            <Panel title={t.infraRackFilters}>
              <RackFilterPanel fixture={fixture} filters={filters} setFilters={setFilters} text={filterText} setText={setFilterText} result={filterResult} onConcept={setConceptIds} onSelect={select} />
            </Panel>
            <Panel title={t.infraDrillsTitle}>
              <p className={styles.muted}>{t.infraDrillsIntro}</p>
              <Select label={t.infraDrillKind} value={drillKind} options={DRILL_KINDS.map((k) => ({ value: k, label: k }))} onChange={(k) => { setDrillKind(k); setDrillSeed(0); }} />
              <DrillCard drill={drill} onGraded={onDrillGraded} onOpenEntry={() => activateDrill(drill)} />
              <div className={styles.actions}>
                <Button variant="ghost" onClick={() => setDrillSeed((s) => s + 1)}>
                  {t.infraNewVariant}
                </Button>
              </div>
            </Panel>
          </>
        );
      case 'tour':
        return (
          <Panel title={t.infraTourTitle}>
            <p className={styles.question}>{WORKED_MISSION.question}</p>
            <ol className={styles.stepper} aria-label={`${t.infraTourTitle}: ${Math.min(tourStep + 1, tour.length)} ${t.infraStepOf} ${tour.length}`}>
              {tour.map((s, i) => (
                <li key={s.step} className={i < tourStep ? styles.stepDone : i === tourStep ? styles.stepCurrent : ''} aria-current={i === tourStep ? 'step' : undefined}>
                  <span className={styles.stepNo}>{i < tourStep ? '✓' : s.step}</span>
                  <span className="visually-hidden">{s.instruction}</span>
                </li>
              ))}
            </ol>
            {currentStep ? (
              <div className={styles.tourCurrent}>
                <p className={styles.stepTitle}>
                  {currentStep.instruction}{' '}
                  <span className={styles.muted}>
                    ({t.infraInView} {viewFromEngine(currentStep.target.view) === 'console' ? t.infraConsole : viewLabel(viewFromEngine(currentStep.target.view) as InfraView)})
                  </span>
                </p>
                <p className={styles.muted}>
                  <strong>{t.infraFieldToRead}</strong> {currentStep.fieldToInterpret}
                </p>
                <Disclosure summary={t.infraWhyThisStep} onOpen={() => undefined}>
                  <p>{currentStep.reason}</p>
                  {currentStep.likelyMistake && (
                    <p className={styles.caution}>
                      <strong>{t.infraLikelyMistake}</strong> {currentStep.likelyMistake}
                    </p>
                  )}
                </Disclosure>
                <div className={styles.actions}>
                  <Button variant="primary" onClick={() => goTo(currentStep.target)}>
                    {t.infraSkipToIt}
                  </Button>
                  <Button variant="ghost" onClick={() => { setTourStep(0); setLive(t.infraTourRestarted); }}>
                    {t.infraRestartTour}
                  </Button>
                </div>
              </div>
            ) : (
              <div className={styles.tourCurrent}>
                <p>{t.infraTourComplete}</p>
                <div className={styles.actions}>
                  <Button variant="primary" onClick={() => setActivity('mission')}>
                    {t.infraActivityMission}
                  </Button>
                  <Button variant="ghost" onClick={() => setTourStep(0)}>
                    {t.infraRestartTour}
                  </Button>
                </div>
              </div>
            )}
          </Panel>
        );
      case 'mission':
        return (
          <MissionPanel
            session={mission}
            onEntryPoint={goTo}
            onSubmitted={(outcome, explanation) => {
              setLive(`${t.infraGraded} ${outcome}. ${explanation}`);
              if (outcome !== 'missed') setBanner(outcome === 'success' ? t.infraBannerSuccess : t.infraBannerAssisted);
              const skillId = mission.mission.skillIds[0] ?? 'infra.evidence.scoped-conclusion';
              const g = mission.grade;
              app.recordAttempt({ skillId, track: 'infra', profile: 'infra-lab', variantId: mission.mission.id, evidence: 'simulated', outcome, explanation, ...(g?.misconception ? { misconception: g.misconception } : {}) }, mission.mode);
            }}
          />
        );
    }
  })();

  // Kata flow (#/infra/kata/<module>): the kata replaces the workspace; search scenes still open over it.
  if (route.kata && !sceneOpen) {
    return (
      <div className={styles.pane} data-active={active ? 'true' : 'false'}>
        <InfraKata moduleId={route.kata} />
      </div>
    );
  }

  const crumbs: string[] = [t.destInfra, activityLabel(activity), viewLabel(view)];
  if (selectedId) crumbs.push(`${selectedId} (${objectKindLabel(fixture, evidence, selectedId)})`);

  return (
    <div className={styles.pane} data-active={active ? 'true' : 'false'}>
      <LiveRegion message={active ? live : ''} />
      {banner && (
        <div className={styles.banner} role="status">
          {banner}
          <Button variant="ghost" onClick={() => setBanner(null)} aria-label={t.close}>
            ✕
          </Button>
        </div>
      )}

      <header className={styles.contextBar}>
        <a className={styles.kataLink} href={kataHref(katasFor()[0]?.id ?? 'I01')} data-testid="infra-play-kata">
          ▶ {t.infraKataPlay}
        </a>
        <div className={styles.activities} role="radiogroup" aria-label={t.infraActivity}>
          {ACTIVITIES.map((a) => (
            <button key={a} type="button" role="radio" aria-checked={activity === a} className={styles.segment} onClick={() => setActivity(a)}>
              {activityLabel(a)}
            </button>
          ))}
        </div>
        <nav aria-label={t.infraBreadcrumb} className={styles.crumbs}>
          {crumbs.map((c, i) => (
            <span key={i}>
              {i > 0 && <span aria-hidden="true"> › </span>}
              {c}
            </span>
          ))}
          {fromLink && (
            <Button variant="ghost" onClick={() => window.history.back()}>
              ← {t.back}
            </Button>
          )}
        </nav>
        <div className={styles.timeBox}>
          <Select label={t.infraScenarioTime} value={date} options={dates.map((d) => ({ value: d, label: formatLongDate(d) }))} onChange={(d) => { setDate(d); setLive(`${t.infraScenarioTime}: ${formatLongDate(d)}`); }} />
          <span className={styles.sourceLine}>
            {t.infraSource}: <code>{inventory.inventory.id}</code> · {fixture.label}
          </span>
        </div>
      </header>
      <div className={styles.notice}>
        <span>{t.infraDataNotice}</span>
        <Disclosure summary={t.infraMore}>
          <span>{t.infraDataNoticeMore}</span>
        </Disclosure>
      </div>

      {sceneOpen && (
        <Panel
          title={t.infraPracticeScene}
          tone="feedback"
          actions={
            <Button
              onClick={() => {
                setSceneOpen(null);
                app.clearScene();
              }}
            >
              {t.backToExercise}
            </Button>
          }
        >
          <InfraExercise
            scenarioId={sceneOpen.scenarioId}
            mode={sceneOpen.mode}
            compact
            onAssisted={() => undefined}
            onResult={(report) => {
              app.recordAttempt(report, sceneOpen.mode);
              setLive(`${t.infraGraded} ${report.outcome}. ${report.explanation}`);
            }}
          />
        </Panel>
      )}

      <div hidden={sceneOpen !== null}>
        <Workspace
          left={left}
          right={
            <>
              <div className={styles.tabs} role="tablist" aria-label={t.infraViews}>
                {INFRA_VIEWS.map((v) => (
                  <button key={v} type="button" role="tab" aria-selected={view === v} className={styles.tab} onClick={() => openView(v)} data-next={nextTargetView === v && view !== v ? 'true' : 'false'}>
                    {viewLabel(v)}
                    {nextTargetView === v && view !== v && <span className={styles.nextBadge}>▸ {t.infraNext}</span>}
                  </button>
                ))}
              </div>
              <div role="tabpanel" className={styles.tabpanel} aria-label={viewLabel(view)}>
                {viewPanel}
              </div>
              {!narrow ? null : (
                <Disclosure summary={t.infraInspector}>
                  <Inspector ctx={ctx} evidence={evidence} onOpenConsole={openConsole} attached={activity === 'mission' ? mission.draft.attached : undefined} onToggleAttach={activity === 'mission' && !mission.grade ? mission.toggleAttach : undefined} />
                </Disclosure>
              )}
            </>
          }
          inspector={
            narrow ? undefined : (
              <Inspector ctx={ctx} evidence={evidence} onOpenConsole={openConsole} attached={activity === 'mission' ? mission.draft.attached : undefined} onToggleAttach={activity === 'mission' && !mission.grade ? mission.toggleAttach : undefined} />
            )
          }
          bottom={
            consoleRef && consoleModel && consoleState ? (
              <ConsolePanel
                model={consoleModel}
                state={consoleState}
                onState={(s) => setConsoleStates((all) => ({ ...all, [consoleKey(consoleRef)]: s }))}
                onClose={() => setConsoleRef(null)}
                onSelectObject={(id) => {
                  if (kindOf(fixture, id) !== 'unknown') select(id);
                }}
                nextTargetId={nextTargetId}
              />
            ) : undefined
          }
        />
      </div>
    </div>
  );
}
