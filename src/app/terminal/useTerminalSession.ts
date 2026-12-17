/**
 * In-memory session model for the kata player: one live shell session that carries over from one
 * challenge to the next (see the chaining rule in kata.ts), the engine state after every submitted
 * line, and the challenge window (`start`) on which the current challenge is evaluated.
 * Everything a view shows derives from `state` and `trace`; nothing here touches the DOM.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  canonicalCwd,
  editorSetText,
  historyDown as engineHistoryDown,
  historyUp as engineHistoryUp,
  homeRelative,
  interrupt as engineInterrupt,
  pathEquals,
  startScenario,
  submit as engineSubmit,
  suspend as engineSuspend,
  type Scenario,
  type ShellProfileId,
  type TerminalEvent,
  type TerminalState,
  type TranscriptLine,
} from '@/engine/terminal';

export interface SessionStep {
  readonly state: TerminalState;
  /** Events produced by the line that led to this state (empty for the initial state). */
  readonly events: readonly TerminalEvent[];
  /** The submitted line, when any (`^C` / `^Z` for the control keys). */
  readonly line?: string;
}

export interface SessionModel {
  readonly state: TerminalState;
  /** State at the start of the current challenge. */
  readonly before: TerminalState;
  /** Steps of the current challenge, its starting state first. */
  readonly steps: readonly SessionStep[];
  /** Ordered trace of the current challenge. */
  readonly trace: readonly TerminalEvent[];
  /** Events of the last submitted line (may belong to the previous challenge right after a chain). */
  readonly lastEvents: readonly TerminalEvent[];
  readonly lastLine: string | undefined;
  /** State before the last submitted line (for feedback). */
  readonly lastBefore: TerminalState;
  /** Bumps when the session is replaced so terminal views clear. */
  readonly generation: number;
  readonly canUndo: boolean;
  readonly submit: (line: string) => void;
  /** An open editor's text changed (the full-screen view hands it over before each editor key). */
  readonly editorText: (text: string) => void;
  readonly historyUp: (draft: string) => string;
  readonly historyDown: () => string;
  readonly interrupt: () => void;
  readonly suspend: () => void;
  readonly undo: () => void;
  /** Fresh session for the current challenge. */
  readonly reset: () => void;
  /** Start a challenge: keeps the live session when the chaining rule allows; returns true when it started fresh. */
  readonly begin: (scenario: Scenario) => boolean;
}

/** Transcript lines without the trailing active prompt (the view paints the active prompt itself). */
export function settledTranscript(state: TerminalState): readonly TranscriptLine[] {
  const lines = state.transcript;
  const last = lines[lines.length - 1];
  return last && last.kind === 'prompt' ? lines.slice(0, -1) : lines;
}

/** The chaining rule (documented in kata.ts). */
export function canChain(state: TerminalState, scenario: Scenario, profile: ShellProfileId): boolean {
  if (scenario.chain === 'reset') return false;
  if (state.fixtureId !== scenario.fixtureId) return false;
  if (state.closed || state.pending || state.editor) return false;
  return pathEquals(state.vfs, canonicalCwd(state), homeRelative(profile, scenario.startCwd));
}

interface Model {
  readonly key: string;
  readonly all: readonly SessionStep[];
  readonly start: number;
  readonly generation: number;
  readonly scenario: Scenario;
}

export function useTerminalSession(scenario: Scenario, profile: ShellProfileId, resetKey: string): SessionModel {
  const key = `${profile}|${resetKey}`;
  const generationRef = useRef(0);
  const fresh = (sc: Scenario): SessionStep[] => [{ state: startScenario(sc, profile), events: [] }];
  const [model, setModel] = useState<Model>(() => ({ key, all: fresh(scenario), start: 0, generation: 0, scenario }));
  let current = model;
  if (model.key !== key) {
    generationRef.current += 1;
    current = { key, all: fresh(scenario), start: 0, generation: generationRef.current, scenario };
    setModel(current);
  }

  const all = current.all;
  const last = all[all.length - 1]!;
  const latestRef = useRef(last.state);
  latestRef.current = last.state;

  const push = useCallback((fn: (s: TerminalState) => { state: TerminalState; events: readonly TerminalEvent[] }, line: string) => {
    setModel((m) => {
      const tail = m.all[m.all.length - 1]!;
      const result = fn(tail.state);
      latestRef.current = result.state;
      return { ...m, all: [...m.all, { state: result.state, events: result.events, line }] };
    });
  }, []);

  const submit = useCallback((line: string) => push((s) => engineSubmit(s, line), line), [push]);

  const replaceTail = useCallback((fn: (s: TerminalState) => TerminalState) => {
    setModel((m) => {
      const tail = m.all[m.all.length - 1]!;
      return { ...m, all: [...m.all.slice(0, -1), { ...tail, state: fn(tail.state) }] };
    });
  }, []);

  const editorText = useCallback(
    (text: string) => {
      latestRef.current = editorSetText(latestRef.current, text);
      replaceTail((s) => editorSetText(s, text));
    },
    [replaceTail],
  );

  // History moves need the returned line synchronously: compute from the latest known state, then store.
  const historyUp = useCallback(
    (draft: string) => {
      const move = engineHistoryUp(latestRef.current, draft);
      latestRef.current = move.state;
      replaceTail(() => move.state);
      return move.line;
    },
    [replaceTail],
  );
  const historyDown = useCallback(() => {
    const move = engineHistoryDown(latestRef.current);
    latestRef.current = move.state;
    replaceTail(() => move.state);
    return move.line;
  }, [replaceTail]);

  /** Ctrl+C: interrupts a running program or a pending question, or discards the draft at the prompt. */
  const interrupt = useCallback(() => push((s) => engineInterrupt(s), '^C'), [push]);
  /** Ctrl+Z: stops the foreground program (bash, zsh); elsewhere the engine answers with a note. */
  const suspend = useCallback(() => push((s) => engineSuspend(s), '^Z'), [push]);

  const undo = useCallback(() => {
    setModel((m) => (m.all.length - 1 > m.start ? { ...m, all: m.all.slice(0, -1) } : m));
  }, []);

  const reset = useCallback(() => {
    generationRef.current += 1;
    setModel((m) => ({ ...m, all: [{ state: startScenario(m.scenario, profile), events: [] }], start: 0, generation: generationRef.current }));
  }, [profile]);

  const begin = useCallback(
    (sc: Scenario): boolean => {
      const chain = canChain(latestRef.current, sc, profile);
      if (chain) {
        setModel((m) => ({ ...m, start: m.all.length - 1, scenario: sc }));
        return false;
      }
      generationRef.current += 1;
      const steps = fresh(sc);
      latestRef.current = steps[0]!.state;
      setModel((m) => ({ ...m, all: steps, start: 0, generation: generationRef.current, scenario: sc }));
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [profile],
  );

  const steps = useMemo(() => all.slice(current.start), [all, current.start]);
  const trace = useMemo(() => steps.flatMap((s) => s.events), [steps]);
  const lastBefore = all.length >= 2 ? all[all.length - 2]!.state : last.state;

  return {
    state: last.state,
    before: steps[0]!.state,
    steps,
    trace,
    lastEvents: all.length >= 2 ? last.events : [],
    lastLine: last.line,
    lastBefore,
    generation: current.generation,
    canUndo: all.length - 1 > current.start,
    submit,
    editorText,
    historyUp,
    historyDown,
    interrupt,
    suspend,
    undo,
    reset,
    begin,
  };
}
