import { t } from '@/content/ui/strings.en';
import type { ExerciseProps } from '../state/contracts';
import type { TrackId } from '@/engine/shared/types';
import { exerciseFor } from './registry';
import { Panel } from '../common/Panel';

export function ExerciseHost({ track, ...props }: ExerciseProps & { track: TrackId }) {
  const Comp = exerciseFor(track);
  if (!Comp) {
    return (
      <Panel tone="warning" title={t.simulatorNotice}>
        <p>This practice scene is not available yet in this build ({track} / {props.scenarioId}).</p>
      </Panel>
    );
  }
  return <Comp {...props} />;
}
