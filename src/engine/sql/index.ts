/** Public API of the SQL lab engine (pure TypeScript; never runs a real database). */
export * from './types.ts';
export { BASE_DB, TABLE_ORDER, baseDatabase } from './dataset.ts';
export { createSession, runSql, lastResult, query, STEP_BUDGET, MAX_ROWS } from './exec.ts';
export { compareResults, gradeQuery, gradeChange, gradeRollback, gradePick, predictOptions, stageCount, targetOf, expectedState, changedRows } from './grade.ts';
export type { SqlGrade, ResultDiff, CompareOptions, ChangeVerdict } from './grade.ts';
export { SQL_MODULES, challengeAt, challengeIds, kataRound, scenarioById, listScenarioIds, skillsOfModule, scenariosOfSkill, variantCount } from './katas.ts';
export type { ChallengeInstance, ChallengeKind, PredictOption, Trap } from './katas.ts';
export { formatValue, literal } from './values.ts';
