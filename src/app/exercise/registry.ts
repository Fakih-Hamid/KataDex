import type { ComponentType } from 'react';
import type { TrackId } from '@/engine/shared/types';
import type { ExerciseProps } from '../state/contracts';

/**
 * Destination UIs register their exercise component here (see App.tsx). The review session and
 * "Try it here" host scenes through this registry, so the shell does not depend on each engine.
 */
const registry = new Map<TrackId, ComponentType<ExerciseProps>>();

export function registerExercise(track: TrackId, component: ComponentType<ExerciseProps>): void {
  registry.set(track, component);
}

export function exerciseFor(track: TrackId): ComponentType<ExerciseProps> | undefined {
  return registry.get(track);
}
