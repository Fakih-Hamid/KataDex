/** One exercise entry point for both code tracks: the scenario id prefix picks the language. */
import type { ExerciseProps } from '@/app/state/contracts';
import { PythonExercise } from './python/PythonExercise';
import { SqlExercise } from './sql/SqlExercise';

export function CodeExercise(props: ExerciseProps) {
  return props.scenarioId.startsWith('sql') ? <SqlExercise {...props} /> : <PythonExercise {...props} />;
}
