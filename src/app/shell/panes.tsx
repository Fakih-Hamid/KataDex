/**
 * Destination panes. Each destination UI exports a Pane and an Exercise; this file wires them into
 * the shell and the exercise registry. Replace a placeholder as soon as the destination UI lands.
 */
import type { ComponentType } from 'react';
import type { Route } from '../router';
import type { SceneRequest } from '../state/contracts';
import { registerExercise } from '../exercise/registry';
import { CodePane as RealCodePane, CodeExercise } from '../code';
import { SocPane as RealSocPane, SocExercise } from '../soc';
import { InfraPane as RealInfraPane, InfraExercise } from '../infra';
import { InputPane as RealInputPane, InputExercise } from '../input';
import { TerminalPane as RealTerminalPane, TerminalExercise } from '../terminal';

export interface PaneProps<R extends Route> {
  route: R;
  active: boolean;
  scene: SceneRequest | null;
}

export const TerminalPane: ComponentType<PaneProps<Extract<Route, { kind: 'terminal' }>>> = RealTerminalPane;
export const InputPane: ComponentType<PaneProps<Extract<Route, { kind: 'input' }>>> = RealInputPane;
export const CodePane: ComponentType<PaneProps<Extract<Route, { kind: 'code' }>>> = RealCodePane;
export const InfraPane: ComponentType<PaneProps<Extract<Route, { kind: 'infra' }>>> = RealInfraPane;
export const SocPane: ComponentType<PaneProps<Extract<Route, { kind: 'soc' }>>> = RealSocPane;

export function registerExercises(): void {
  registerExercise('terminal', TerminalExercise);
  registerExercise('soc', SocExercise);
  registerExercise('infra', InfraExercise);
  registerExercise('keyboard', InputExercise);
  registerExercise('trackpad', InputExercise);
  registerExercise('python', CodeExercise);
  registerExercise('sql', CodeExercise);
}
