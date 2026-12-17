/** Python teaching lab: a pure TypeScript interpreter for a subset of Python 3, its trace, and the katas. */
export { runPython, type RunOptions } from './run';
export type { AttrSnap, ErrorInfo, FrameSnap, HeapSnap, RunResult, StopInfo, TraceEvent, TraceStep, ValueSnap } from './trace';
export { parse } from './parser';
export {
  buildChallenge,
  featuresOf,
  gradeCode,
  gradePredict,
  labelOf,
  outcomeOf,
  type Challenge,
  type ChallengeKind,
  type ChallengeTemplate,
  type PredictOption,
  type PyGrade,
} from './challenge';
export {
  PY_MODULES,
  PY_TEMPLATES,
  challengeForScenario,
  kataChallenges,
  listScenarioIds,
  parseScenarioId,
  primaryTemplate,
  scenarioId,
  skillsForPyModule,
  templateById,
  templatesForModule,
} from './katas';
