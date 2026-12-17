/** Public API of the terminal engine. */
export type * from './types.ts';
export {
  createSession,
  submit,
  historyUp,
  historyDown,
  renderPrompt,
  transcript,
  previewPaths,
  canonicalCwd,
  resetSession,
  interrupt,
  suspend,
  isBusy,
  activeProfile,
  type CreateSessionOptions,
  type HistoryMove,
} from './session.ts';
export { NANO_SHORTCUTS, NANO_VERSION, editorQuestion, editorSetText, editorTitle, isModified, lineCount } from './editor.ts';
export { parseLine, parseScript, tokenize, expandPercentVars, BASH_LEX, ZSH_LEX, CMD_LEX, PWSH_LEX } from './parser.ts';
export { expandWords, globMatch, type ExpandContext, type Dialect } from './expand.ts';
export { FAMILIES, familyCollisions, familyForSkill, type CommandFamily } from './families/index.ts';
export * as world from './world/index.ts';
export { sha256, sha256Bytes } from './sha256.ts';
export { compilePattern, countOccurrences, type CompiledPattern, type PatternDialect } from './pattern.ts';
export { PROFILES, PROFILE_METADATA, getProfile } from './profiles/index.ts';
export { ALIASES as PWSH_ALIASES } from './profiles/windows-pwsh.ts';
export { FIXTURES, FIXTURE_IDS, PROFILE_FS, getFixture, buildFixtureVfs, homeRelative, type FixtureDef } from './fixtures.ts';
export {
  SCENARIOS,
  SCENARIO_IDS,
  getScenario,
  scenariosForSkill,
  scenariosForModule,
  seededCountScenario,
  seededFilesScenario,
  type Scenario,
  type ScenarioKind,
  type ScenarioOf,
  type ScenarioBase,
  type HintTriple,
  type Hints,
  type SolutionStep,
  type Solution,
  type CommonConfusion,
  type HomePath,
  type GoalCheck,
  type GoalSpec,
  type GoalQuestion,
  type GoalView,
  type GoalTrap,
  type AnswerSpec,
  type Truth,
  type MisconceptionRule,
  type MisconceptionWhen,
} from './scenarios.ts';
export { evaluateGoal, checkHolds, truthValue, choiceOptions, type GoalScenario, type GoalEvaluation, type CheckResult } from './goal.ts';
export {
  grade,
  objectiveStatus,
  expectedAnswer,
  startScenario,
  runSolution,
  searchTruth,
  type ObjectiveStatus,
  type GradeContext,
  type SearchTruth,
} from './grade.ts';
export {
  resolvePath,
  lookup,
  canonicalize,
  pathEquals,
  parentPath,
  baseName,
  joinPath,
  splitPath,
  formatPath,
  splitLines,
  type LookupResult,
  type ResolveResult,
  type SplitPath,
} from './vfs.ts';
