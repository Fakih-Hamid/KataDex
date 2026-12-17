/** Public API of the infrastructure lab engine. */
export * from './types.ts';
export { LAB_FIXTURE, EVIDENCE_REGISTER, SCENARIO_DATE, EARLIER_SCENARIO_DATE, fixtureVariant } from './fixture.ts';
export { validateFixture } from './validate.ts';
export type { IssueCode, ValidationIssue, ValidationResult } from './validate.ts';
export { addDays, daysBetween, compareDates, formatLongDate, isDateOnly } from './time.ts';
export {
  objectsAt,
  inventoryAt,
  kindOf,
  relatedTo,
  applyRackFilters,
  facetValues,
  suggest,
  glossaryFor,
  normalise,
  editDistance,
  FACET_NAMES,
  FACET_LABELS,
  EMPTY_VIEW_MESSAGE,
  VOCABULARY,
} from './query.ts';
export type { InventoryView, ObjectKind, Relation, RelatedView, RackFilters, RackFilterResult, FacetName, EvidenceAvailability, Suggestion } from './query.ts';
export { GLOSSARY, glossaryEntry } from './glossary.ts';
export type { GlossaryEntry } from './glossary.ts';
export {
  buildVcenterConsole,
  buildEsxiHostConsole,
  buildServerManagerConsole,
  buildLinuxSummaryConsole,
  buildAllConsoles,
  createConsole,
  stepConsole,
  breadcrumb,
  visibleRows,
  findNode,
  CONSOLE_SOURCES,
  SERVER_EVENTS,
  WEB01_SUMMARY,
  TEACHING_VIEW_LABEL,
} from './consoles.ts';
export type { ConsoleId, ConsoleModel, ConsoleView, ConsoleNode, ConsoleTable, ConsoleState, ConsoleAction, ConsoleEvent, ConsoleVerification, ServerEvent, LinuxSummary } from './consoles.ts';
export {
  MISSIONS,
  WORKED_MISSION,
  missionFromSeed,
  missionById,
  variantKindOf,
  inPeriodReportDate,
  expiredReportDate,
  CONCLUSIONS,
  CONCLUSION_LABELS,
  LIMITATION_RUBRIC,
  HANDOVER_RUBRIC,
  VARIANT_KINDS,
} from './missions.ts';
export type { Mission, MissionAnswer, MissionScope, Conclusion, GuidedStep, EntryPoint, ViewTarget, ViewId, Worksheet, RubricItem, VariantKind } from './missions.ts';
export { gradeMission, modelAnswer, worksheetCompleteness } from './grade.ts';
export type { MissionGrade, GradeDetails, ModelAnswer, MissionMisconception, GradeContext } from './grade.ts';
export { DRILLS, DRILL_KINDS, drillFromSeed, drillExpected, gradeDrill, drillById, drillId } from './drills.ts';
export type { Drill, DrillKind, DrillAnswer, DrillGrade, DrillExpected, DrillMisconception, Choice, AnswerShape } from './drills.ts';

import { MISSIONS } from './missions.ts';
import { DRILLS } from './drills.ts';
import { kataTaskIds } from './kata.ts';

/** Every scenario ID this engine can load (missions, drills, kata tasks incl. the WEB-01 terminal tasks). Content references are tested against it. */
export function listScenarioIds(): readonly string[] {
  return [...new Set([...MISSIONS.map((m) => m.id), ...DRILLS.map((d) => d.id), ...kataTaskIds()])];
}
export {
  DIRECTORY,
  REPORTS_SHARE,
  DIRECTORY_SOURCES,
  dirObject,
  childrenOf,
  membersOf,
  ouPath,
  transitiveGroups,
  effectiveAccess,
  createDirectory,
  stepDirectory,
  tabsFor,
} from './directory.ts';
export type { DirObject, DirKind, DirTab, DirectoryState, DirectoryAction, DirectoryEvent, ShareSummary, AclEntry, ShareRight, EffectiveAccess, GroupType, GroupScope } from './directory.ts';
export { buildNameServicesConsole, NAME_SERVICES } from './consoles.ts';
export { KATA_TASKS, KATA_LAYOUT, KATA_MODULES, SKILL_CONCEPTS, kataTaskById, taskAnswer, taskMisconceptions, gradeTask, buildKata, kataTaskIds } from './kata.ts';
export type { KataTask, KataHero, KataChoice, HeroView, TaskGrade, KataSlot, KataChallengeRef, InfraKata } from './kata.ts';
