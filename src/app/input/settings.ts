/**
 * Pane-level display settings that the ExerciseProps contract cannot carry (physical keyboard
 * geometry override). The pane provides them; exercises read them with a default.
 */
import { createContext, useContext } from 'react';
import type { GeometryId } from '@/engine/input';

export interface InputSettings {
  /** Physical geometry override; undefined = the layout's own geometry. */
  readonly geometry?: GeometryId;
}

export const InputSettingsContext = createContext<InputSettings>({});

export function useInputSettings(): InputSettings {
  return useContext(InputSettingsContext);
}
