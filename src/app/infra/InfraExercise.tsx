/**
 * One playable infrastructure scene (mission or drill) for the search drawer and
 * the review session. Compact layout; independent mode leaks nothing until asked.
 */
import { useMemo, useState } from 'react';
import { drillById, fixtureVariant, kataTaskById, missionById, type Drill, type DrillGrade, type Mission } from '@/engine/infra';
import { t } from '@/content/ui/strings.en';
import type { AttemptReport, ExerciseProps } from '../state/contracts';
import { Panel } from '../common/Panel';
import { LiveRegion } from '../common/LiveRegion';
import { Disclosure } from '../common/Disclosure';
import { RackTable } from './RackView';
import { useLabCtx } from './useLabCtx';
import { KataRunner } from './InfraKata';
import { EvidenceView } from './EvidenceView';
import { MissionPanel } from './MissionPanel';
import { DrillCard } from './DrillCard';
import { useMission } from './useMission';
import styles from './infra.module.css';

export function InfraExercise(props: ExerciseProps) {
  const mission = missionById(props.scenarioId);
  const drill = drillById(props.scenarioId);
  const key = `${props.scenarioId}:${props.resetNonce ?? 0}`;
  if (mission) return <MissionExercise key={key} mission={mission} {...props} />;
  if (drill) return <DrillExercise key={key} drill={drill} {...props} />;
  const task = kataTaskById(props.scenarioId);
  if (task)
    return (
      <div className={styles.exercise} data-exercise="kata-task">
        <KataRunner key={key} challenges={[{ key: `0-${task.id}`, taskId: task.id, skillId: task.skillId }]} mode={props.mode} onResult={props.onResult} onAssisted={props.onAssisted} onFinished={() => undefined} />
      </div>
    );
  return (
    <Panel tone="warning" title={t.simulatorNotice}>
      <p>
        {t.infraUnknownScenario} <code>{props.scenarioId}</code>
      </p>
    </Panel>
  );
}

function MissionExercise({ mission, mode, onResult, onAssisted, scenarioId }: ExerciseProps & { mission: Mission }) {
  const session = useMission(mission, mode === 'independent' ? 'independent' : 'guided');
  const fixture = fixtureVariant(0);
  const ctx = useLabCtx(fixture, mission.scope.assessmentDate);
  const [live, setLive] = useState('');
  const skillId = mission.skillIds[0] ?? 'infra.evidence.scoped-conclusion';

  return (
    <div className={styles.exercise}>
      <LiveRegion message={live} />
      <MissionPanel
        session={session}
        compact
        showModeToggle={false}
        onAssisted={onAssisted}
        onSubmitted={(outcome, explanation) => {
          const g = session.grade;
          const report: AttemptReport = { skillId, track: 'infra', profile: 'infra-lab', variantId: scenarioId, evidence: 'simulated', outcome, explanation, ...(g?.misconception ? { misconception: g.misconception } : {}) };
          setLive(`${t.infraGraded} ${outcome}. ${explanation}`);
          onResult(report);
        }}
      />
      <Disclosure summary={t.infraViewRack} defaultOpen>
        <RackTable ctx={ctx} />
      </Disclosure>
      <Disclosure summary={t.infraViewEvidence}>
        <EvidenceView ctx={ctx} evidence={mission.evidence} compact attached={session.draft.attached} onToggleAttach={session.grade ? undefined : session.toggleAttach} />
      </Disclosure>
    </div>
  );
}

function fallbackSkill(d: Drill): string {
  switch (d.moduleId) {
    case 'I01':
      return 'infra.rack.read-unit';
    case 'I03':
      return 'infra.network.cable-vlan-flow';
    case 'I04':
    case 'I11':
      return 'infra.locate.service-host';
    default:
      return 'infra.rack.read-unit';
  }
}

function DrillExercise({ drill, mode, onResult, onAssisted, scenarioId }: ExerciseProps & { drill: Drill }) {
  const fixture = useMemo(() => fixtureVariant(drill.fixtureSeed), [drill.fixtureSeed]);
  const ctx = useLabCtx(fixture, drill.date);
  const [live, setLive] = useState('');
  const skillId = drill.skillIds[0] ?? fallbackSkill(drill);
  const onGraded = (g: DrillGrade): void => {
    const report: AttemptReport = { skillId, track: 'infra', profile: 'infra-lab', variantId: scenarioId, evidence: 'simulated', outcome: g.outcome, explanation: g.explanation, ...(g.misconception ? { misconception: g.misconception } : {}) };
    setLive(`${t.infraGraded} ${g.outcome}. ${g.explanation}`);
    onResult(report);
  };
  return (
    <div className={styles.exercise}>
      <LiveRegion message={live} />
      <DrillCard drill={drill} onGraded={onGraded} independent={mode === 'independent'} onAssisted={onAssisted} />
      <p className={styles.muted}>
        {t.infraSource}: <code>{ctx.inventory.inventory.id}</code> · {fixture.label}
      </p>
      <Disclosure summary={t.infraViewRack} defaultOpen>
        <RackTable ctx={ctx} />
      </Disclosure>
    </div>
  );
}
