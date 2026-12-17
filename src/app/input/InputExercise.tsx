/**
 * One playable keyboard or trackpad scene (ExerciseProps). Dispatches on the scenario kind:
 * world scenes (the simulated computer) or the original single-editor / single-desktop scenes.
 * Hosted by the pane, by "Try it here" and by the review session.
 */
import { findScenario, isWorldScenario } from '@/engine/input';
import { t } from '@/content/ui/strings.en';
import type { ExerciseProps } from '../state/contracts';
import { useAppState } from '../state/AppState';
import { Panel } from '../common/Panel';
import { KeyboardExercise } from './KeyboardExercise';
import { TrackpadExercise } from './TrackpadExercise';
import { resolveDesktopProfile } from './shared';
import { WorldExercise } from './world/WorldExercise';

export function InputExercise(props: ExerciseProps) {
  const app = useAppState();
  const scenario = findScenario(props.scenarioId);
  if (scenario === undefined) {
    return (
      <Panel tone="warning" title={t.simulatorNotice}>
        <p>
          {t.inUnknownScenario} <code>{props.scenarioId}</code>
        </p>
      </Panel>
    );
  }
  const profile = resolveDesktopProfile(props.profile, app.prefs.desktopProfile, scenario.profiles);
  const { profile: _requested, ...rest } = props;
  void _requested;
  if (isWorldScenario(scenario)) return <WorldExercise {...rest} scenario={scenario} profile={profile} />;
  if (scenario.kind === 'keyboard') return <KeyboardExercise {...rest} scenario={scenario} profile={profile} />;
  return <TrackpadExercise {...rest} scenario={scenario} profile={profile} />;
}
