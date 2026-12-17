/**
 * Objective tracking and grading. Grades the resulting state and the requested skill, never a literal string.
 */
import type { GradeResult } from '../shared/types.ts';
import { getFixture, homeRelative } from './fixtures.ts';
import { evaluateGoal } from './goal.ts';
import { compilePattern, countOccurrences } from './pattern.ts';
import type { Scenario, ScenarioOf } from './scenarios.ts';
import { createSession, historyDown, historyUp, submit } from './session.ts';
import type { ShellProfileId, TerminalEvent, TerminalState } from './types.ts';
import { canonicalize, lookup, pathEquals, splitLines } from './vfs.ts';

export type ObjectiveStatus = 'pending' | 'reached' | 'failed';

export interface GradeContext {
  readonly assisted: boolean;
  /** Learner's answer for identify / count / read-file kinds. */
  readonly answer?: string;
}

/** Create the session a scenario starts from. */
export function startScenario(scenario: Scenario, profile: ShellProfileId): TerminalState {
  if (!scenario.profiles.includes(profile)) throw new Error(`Scenario ${scenario.id} is not available on ${profile}`);
  return createSession(profile, scenario.fixtureId, { cwd: scenario.startCwd });
}

/** Run a reference solution; used by tests and by the "worked answer" replay. */
export function runSolution(scenario: Scenario, profile: ShellProfileId): { state: TerminalState; trace: TerminalEvent[] } {
  const steps = scenario.solution[profile];
  if (!steps) throw new Error(`Scenario ${scenario.id} has no reference solution for ${profile}`);
  let state = startScenario(scenario, profile);
  const trace: TerminalEvent[] = [];
  for (const step of steps) {
    if (typeof step === 'string') {
      const result = submit(state, step);
      state = result.state;
      trace.push(...result.events);
    } else if (step.recall === 'up') {
      state = historyUp(state, '').state;
    } else {
      state = historyDown(state).state;
    }
  }
  return { state, trace };
}

function abs(state: TerminalState, homePath: string): string {
  return homeRelative(state.profile, homePath);
}

function sameFile(state: TerminalState, a: string, b: string): boolean {
  return pathEquals(state.vfs, a, b);
}

// ───────────────────────────── Truth from fixtures ─────────────────────────────

export interface SearchTruth {
  readonly matchedLines: readonly number[];
  readonly occurrences: number;
  /** Count with the opposite case setting, to detect the case misconception. */
  readonly oppositeCaseCount: number;
}

export function searchTruth(scenario: ScenarioOf<'count'>): SearchTruth {
  const fixture = getFixture(scenario.fixtureId);
  const key = scenario.file.replace(/^~\//, '');
  const content = fixture.entries[key] ?? '';
  const lines = splitLines(content);
  const compiled = compilePattern(scenario.literal, 'literal', scenario.ignoreCase);
  const opposite = compilePattern(scenario.literal, 'literal', !scenario.ignoreCase);
  if (!compiled.ok || !opposite.ok) return { matchedLines: [], occurrences: 0, oppositeCaseCount: 0 };
  const matchedLines: number[] = [];
  let occurrences = 0;
  let oppositeCaseCount = 0;
  lines.forEach((line, i) => {
    if (compiled.regex.test(line)) matchedLines.push(i + 1);
    if (opposite.regex.test(line)) oppositeCaseCount += 1;
    occurrences += countOccurrences(compiled.regex, line);
  });
  return { matchedLines, occurrences, oppositeCaseCount };
}

function fileLines(scenario: ScenarioOf<'read-file'>): string[] {
  const fixture = getFixture(scenario.fixtureId);
  return splitLines(fixture.entries[scenario.file.replace(/^~\//, '')] ?? '');
}

// ───────────────────────────── Trace queries ─────────────────────────────

function lastEvent<T extends TerminalEvent['type']>(trace: readonly TerminalEvent[], type: T): Extract<TerminalEvent, { type: T }> | undefined {
  for (let i = trace.length - 1; i >= 0; i -= 1) {
    const ev = trace[i];
    if (ev && ev.type === type) return ev as Extract<TerminalEvent, { type: T }>;
  }
  return undefined;
}

function searchEventsFor(scenario: ScenarioOf<'count'>, state: TerminalState, trace: readonly TerminalEvent[]) {
  const target = abs(state, scenario.file);
  return trace
    .filter((ev): ev is Extract<TerminalEvent, { type: 'search' }> => ev.type === 'search')
    .filter((ev) => ev.files.some((f) => sameFile(state, f.path, target)));
}

function listingFor(scenario: ScenarioOf<'identify-entry'>, state: TerminalState, trace: readonly TerminalEvent[]) {
  const target = abs(state, scenario.dir);
  for (let i = trace.length - 1; i >= 0; i -= 1) {
    const ev = trace[i];
    if (ev && ev.type === 'listing' && sameFile(state, ev.dir, target)) return ev;
  }
  return undefined;
}

function fileReadFor(file: string, state: TerminalState, trace: readonly TerminalEvent[]) {
  const target = abs(state, file);
  return trace.some((ev) => ev.type === 'file-read' && sameFile(state, ev.path, target));
}

// ───────────────────────────── Objective status ─────────────────────────────

/**
 * Whether the scenario's objective is reached by the current state and trace. A successful unrelated
 * command leaves it `pending`; the UI keeps the exercise open until `reached`.
 */
export function objectiveStatus(scenario: Scenario, state: TerminalState, trace: readonly TerminalEvent[]): ObjectiveStatus {
  switch (scenario.kind) {
    case 'reach-dir': {
      const atTarget = sameFile(state, canonicalize(state.vfs, state.cwd), abs(state, scenario.target));
      if (!atTarget) return 'pending';
      if (scenario.requireFailedAttemptFirst) {
        const failedIndex = trace.findIndex((ev) => ev.type === 'cwd-unchanged');
        const lastChange = trace.map((ev) => ev.type).lastIndexOf('cwd-changed');
        if (failedIndex === -1 || failedIndex > lastChange) return 'pending';
      }
      return 'reached';
    }
    case 'identify-path':
      return lastEvent(trace, 'location-shown') ? 'reached' : 'pending';
    case 'identify-entry':
      return listingFor(scenario, state, trace) ? 'reached' : 'pending';
    case 'count':
      return searchEventsFor(scenario, state, trace).length > 0 ? 'reached' : 'pending';
    case 'history-edit': {
      const edited = trace.some((ev) => ev.type === 'history-edit');
      const atTarget = sameFile(state, canonicalize(state.vfs, state.cwd), abs(state, scenario.target));
      return edited && atTarget ? 'reached' : 'pending';
    }
    case 'read-file':
      return fileReadFor(scenario.file, state, trace) ? 'reached' : 'pending';
    case 'goal': {
      const ev = evaluateGoal(scenario, state, state, trace);
      if (ev.allMet) return 'reached';
      return ev.misconception?.fatal ? 'failed' : 'pending';
    }
  }
}

// ───────────────────────────── Expected answers ─────────────────────────────

/** The answer the learner is expected to select or type, computed from actual output or fixture truth. */
export function expectedAnswer(scenario: Scenario, state: TerminalState, trace: readonly TerminalEvent[]): string | undefined {
  switch (scenario.kind) {
    case 'identify-path':
      return lastEvent(trace, 'location-shown')?.path;
    case 'identify-entry': {
      const listing = listingFor(scenario, state, trace);
      const dirPath = abs(state, scenario.dir);
      const printed = (listing?.entries ?? []).filter((n) => n !== '.' && n !== '..');
      const entries = printed.length > 0 ? printed : childNames(state, dirPath);
      switch (scenario.pick) {
        case 'first':
          return entries[0];
        case 'last':
          return entries[entries.length - 1];
        case 'only-file':
          return entries.find((n) => lookup(state.vfs, `${dirPath}${state.vfs.style === 'windows' ? '\\' : '/'}${n}`)?.node.kind === 'file');
        case 'with-space':
          return entries.find((n) => n.includes(' '));
      }
      break;
    }
    case 'count': {
      const truth = searchTruth(scenario);
      return scenario.measure === 'matching-lines' ? String(truth.matchedLines.length) : String(truth.matchedLines[0] ?? 0);
    }
    case 'read-file': {
      const lines = fileLines(scenario);
      return scenario.pick === 'first-line' ? lines[0] : lines[lines.length - 1];
    }
    case 'reach-dir':
    case 'history-edit':
      return abs(state, scenario.target);
    case 'goal':
      return evaluateGoal(scenario, state, state, trace).expected;
  }
  return undefined;
}

function childNames(state: TerminalState, dirPath: string): string[] {
  const found = lookup(state.vfs, dirPath);
  if (!found || found.node.kind !== 'dir') return [];
  return found.node.children.map((c) => c.name);
}

// ───────────────────────────── Grading ─────────────────────────────

function result(skillId: string, outcome: GradeResult['outcome'], explanation: string, extra: { misconception?: string; methodDemonstrated?: boolean } = {}): GradeResult {
  return {
    skillId,
    outcome,
    explanation,
    ...(extra.misconception !== undefined ? { misconception: extra.misconception } : {}),
    ...(extra.methodDemonstrated !== undefined ? { methodDemonstrated: extra.methodDemonstrated } : {}),
  };
}

function normalizeAnswer(text: string): string {
  return text.trim();
}

function pathAnswerMatches(state: TerminalState, answer: string, expected: string): boolean {
  const candidate = answer.startsWith('~') ? abs(state, answer) : answer;
  return sameFile(state, candidate, expected);
}

/** Diagnose why a navigation objective was missed, from the trace. */
function navigationMisconception(scenario: Scenario, state: TerminalState, trace: readonly TerminalEvent[]): { code: string; text: string } {
  const errors = trace.filter((ev): ev is Extract<TerminalEvent, { type: 'error' }> => ev.type === 'error');
  if (errors.some((e) => e.code === 'command-not-found' && /^(cd|chdir|set-location|sl)\.\./i.test(e.message.replace(/^(bash|zsh): /, '').replace(/^'/, '')))) {
    return { code: 'cd-dotdot-without-space', text: 'The shell read `cd..` as one command name. Put a space between cd and the two dots.' };
  }
  if (errors.some((e) => e.code === 'too-many-arguments')) {
    return { code: 'unquoted-space-in-name', text: 'A name with a space became two arguments. Quote it or escape the space.' };
  }
  const unchanged = lastEvent(trace, 'cwd-unchanged');
  if (unchanged && 'target' in scenario) {
    const targetName = scenario.target.split('/').pop() ?? '';
    const attempted = unchanged.attempted.split(/[\\/]/).pop() ?? unchanged.attempted;
    if (attempted.toLowerCase() === targetName.toLowerCase() && attempted !== targetName && state.vfs.caseSensitive) {
      return { code: 'case-mismatch', text: 'Linux names are case-sensitive: the folder exists with different capitalisation.' };
    }
    if (attempted.toLowerCase() !== targetName.toLowerCase() && attempted !== '' && attempted !== '..') {
      return { code: 'misspelled-folder-name', text: `The shell looked for "${unchanged.attempted}" and found nothing. Compare with the listing.` };
    }
    return { code: 'wrong-start-point', text: `"${unchanged.attempted}" is not reachable from where you are. Check the listing and go through the parent if needed.` };
  }
  if (trace.some((ev) => ev.type === 'cwd-changed')) {
    return { code: 'wrong-destination', text: 'You moved, but not to the requested folder. Print your location and compare.' };
  }
  return { code: 'objective-not-reached', text: 'The objective has not been reached yet.' };
}

export function grade(
  scenario: Scenario,
  before: TerminalState,
  after: TerminalState,
  trace: readonly TerminalEvent[],
  ctx: GradeContext,
): GradeResult {
  if (scenario.kind === 'goal') return gradeGoal(scenario, before, after, trace, ctx);
  const status = objectiveStatus(scenario, after, trace);
  const success = ctx.assisted ? 'assisted' : 'success';
  const skillId = scenario.skillId;

  switch (scenario.kind) {
    case 'reach-dir': {
      if (status === 'reached') {
        const changes = trace.filter((ev) => ev.type === 'cwd-changed').length;
        return result(skillId, success, `You reached ${abs(after, scenario.target)}. ${changes === 1 ? 'One move.' : `${changes} moves.`}`, {
          methodDemonstrated: true,
        });
      }
      const atTarget = sameFile(after, canonicalize(after.vfs, after.cwd), abs(after, scenario.target));
      if (atTarget && scenario.requireFailedAttemptFirst) {
        return result(skillId, 'missed', 'You are in the right place, but the exercise asked you to see a failed attempt first.', {
          misconception: 'skipped-failed-attempt',
          methodDemonstrated: false,
        });
      }
      const why = navigationMisconception(scenario, after, trace);
      return result(skillId, 'missed', why.text, { misconception: why.code, methodDemonstrated: false });
    }

    case 'identify-path': {
      const shown = lastEvent(trace, 'location-shown');
      if (!shown) {
        return result(skillId, 'missed', 'Objective not reached yet: no command printed the working directory.', {
          misconception: 'location-not-printed',
          methodDemonstrated: false,
        });
      }
      if (ctx.answer === undefined) {
        return result(skillId, 'missed', 'The location was printed. Now select the path that appeared in the output.', { methodDemonstrated: true });
      }
      if (pathAnswerMatches(after, normalizeAnswer(ctx.answer), shown.path)) {
        return result(skillId, success, 'Correct: that is the path the shell printed.', { methodDemonstrated: true });
      }
      const picked = ctx.answer.startsWith('~') ? abs(after, ctx.answer) : ctx.answer;
      const pickedIsParent = sameFile(after, picked, shown.path.replace(/[\\/][^\\/]+$/, '') || picked);
      return result(skillId, 'missed', `The output showed ${shown.path}, not ${picked}. Read the whole path, including its last component.`, {
        misconception: pickedIsParent ? 'selected-parent-instead-of-cwd' : 'misread-printed-path',
        methodDemonstrated: true,
      });
    }

    case 'identify-entry': {
      const listing = listingFor(scenario, after, trace);
      if (!listing) {
        return result(skillId, 'missed', 'Objective not reached yet: list the folder first.', { misconception: 'listing-not-run', methodDemonstrated: false });
      }
      const expected = expectedAnswer(scenario, after, trace);
      if (ctx.answer === undefined) {
        return result(skillId, 'missed', 'The listing is printed. Now pick the entry the question asks for.', { methodDemonstrated: true });
      }
      const answer = normalizeAnswer(ctx.answer);
      const cmp = (a: string, b: string) => (after.vfs.caseSensitive ? a === b : a.toLowerCase() === b.toLowerCase());
      if (expected !== undefined && cmp(answer, expected)) {
        return result(skillId, success, `Correct: ${expected} is the entry the listing shows.`, { methodDemonstrated: true });
      }
      if (!listing.entries.some((e) => cmp(e, answer))) {
        return result(skillId, 'missed', `${answer} is not in the printed listing. Only the names that were actually printed count.`, {
          misconception: 'answer-not-in-listing',
          methodDemonstrated: true,
        });
      }
      if (scenario.pick === 'only-file') {
        return result(skillId, 'missed', `${answer} is a folder, not a file. Look for the entry without a <DIR> / d---- marker or with a file extension.`, {
          misconception: 'picked-folder-not-file',
          methodDemonstrated: true,
        });
      }
      return result(skillId, 'missed', `${answer} is in the listing but is not the entry asked for (${scenario.question}).`, {
        misconception: 'wrong-entry-selected',
        methodDemonstrated: true,
      });
    }

    case 'count': {
      const searches = searchEventsFor(scenario, after, trace);
      const truth = searchTruth(scenario);
      const expected = scenario.measure === 'matching-lines' ? truth.matchedLines.length : (truth.matchedLines[0] ?? 0);
      if (searches.length === 0) {
        const missingFile = trace.some((ev) => ev.type === 'error' && ev.code === 'no-such-path');
        return result(
          skillId,
          'missed',
          missingFile
            ? 'The search reported a missing input file. That is an error, not "no match": check the file name and your location.'
            : 'Objective not reached yet: run a search over the file first.',
          { misconception: missingFile ? 'missing-input-file' : 'search-not-run', methodDemonstrated: false },
        );
      }
      const lastSearch = searches[searches.length - 1];
      const methodDemonstrated = lastSearch !== undefined && lastSearch.ignoreCase === scenario.ignoreCase;
      if (ctx.answer === undefined) {
        return result(skillId, 'missed', 'The search ran. Now enter the number the question asks for.', { methodDemonstrated });
      }
      const numeric = Number(normalizeAnswer(ctx.answer));
      if (!Number.isInteger(numeric)) {
        return result(skillId, 'missed', 'Enter a whole number.', { misconception: 'answer-not-a-number', methodDemonstrated });
      }
      if (numeric === expected) {
        return result(skillId, success, scenario.measure === 'matching-lines' ? `Correct: ${expected} matching line${expected === 1 ? '' : 's'}.` : `Correct: the first match is on line ${expected}.`, {
          methodDemonstrated,
        });
      }
      if (scenario.measure === 'matching-lines') {
        const caseMisconception = scenario.ignoreCase ? 'ignored-case-variant' : 'matched-case-insensitively';
        if (!methodDemonstrated && numeric === truth.oppositeCaseCount) {
          return result(
            skillId,
            'missed',
            scenario.ignoreCase
              ? `${numeric} is the case-sensitive count. Ignoring case also matches other spellings: ${expected}.`
              : `${numeric} is the case-insensitive count. With the exact case only ${expected} line${expected === 1 ? '' : 's'} match.`,
            { misconception: caseMisconception, methodDemonstrated },
          );
        }
        if (numeric === truth.occurrences && truth.occurrences !== expected) {
          return result(skillId, 'missed', `${numeric} is the number of occurrences. A line that contains the text twice is still one matching line: ${expected}.`, {
            misconception: 'counted-occurrences-not-lines',
            methodDemonstrated,
          });
        }
        if (numeric === truth.oppositeCaseCount) {
          return result(
            skillId,
            'missed',
            scenario.ignoreCase
              ? `${numeric} is the case-sensitive count. Ignoring case also matches other spellings: ${expected}.`
              : `${numeric} is the case-insensitive count. With the exact case only ${expected} line${expected === 1 ? '' : 's'} match.`,
            { misconception: caseMisconception, methodDemonstrated },
          );
        }
      } else if (numeric === truth.matchedLines.length) {
        return result(skillId, 'missed', `${numeric} is how many lines matched. The question asks for the line number of the first match: ${expected}.`, {
          misconception: 'counted-lines-not-line-number',
          methodDemonstrated,
        });
      }
      return result(skillId, 'missed', `Expected ${expected}, got ${numeric}. Re-read the printed lines.`, { misconception: 'miscounted', methodDemonstrated });
    }

    case 'history-edit': {
      const edited = trace.some((ev) => ev.type === 'history-edit');
      const atTarget = sameFile(after, canonicalize(after.vfs, after.cwd), abs(after, scenario.target));
      if (edited && atTarget) {
        return result(skillId, success, 'You recalled the line with ↑, edited the argument and reached the folder.', { methodDemonstrated: true });
      }
      if (atTarget && !edited) {
        return result(skillId, 'missed', 'You reached the folder, but by retyping. The skill here is recalling the previous line with ↑ and editing it.', {
          misconception: 'retyped-instead-of-recalled',
          methodDemonstrated: false,
        });
      }
      if (edited) {
        return result(skillId, 'missed', 'The recalled line ran, but it did not reach the requested folder. Recall again and fix the argument.', {
          misconception: 'edited-to-wrong-path',
          methodDemonstrated: true,
        });
      }
      return result(skillId, 'missed', 'Objective not reached yet: submit a line, press ↑ to recall it, edit it and press Enter.', {
        misconception: 'objective-not-reached',
        methodDemonstrated: false,
      });
    }

    case 'read-file': {
      if (!fileReadFor(scenario.file, after, trace)) {
        const missing = trace.some((ev) => ev.type === 'error' && ev.code === 'no-such-path');
        return result(skillId, 'missed', missing ? 'The file was not found where you looked. Check your location or use a relative path.' : 'Objective not reached yet: print the file first.', {
          misconception: missing ? 'missing-input-file' : 'file-not-read',
          methodDemonstrated: false,
        });
      }
      const lines = fileLines(scenario);
      const expected = scenario.pick === 'first-line' ? lines[0] : lines[lines.length - 1];
      if (ctx.answer === undefined) {
        return result(skillId, 'missed', 'The file is printed. Now report the requested line.', { methodDemonstrated: true });
      }
      const answer = normalizeAnswer(ctx.answer);
      if (expected !== undefined && answer === expected.trim()) {
        return result(skillId, success, 'Correct.', { methodDemonstrated: true });
      }
      const other = scenario.pick === 'first-line' ? lines[lines.length - 1] : lines[0];
      if (other !== undefined && answer === other.trim()) {
        return result(skillId, 'missed', `That is the ${scenario.pick === 'first-line' ? 'last' : 'first'} line. The question asked for the ${scenario.pick === 'first-line' ? 'first' : 'last'} one.`, {
          misconception: 'picked-wrong-end',
          methodDemonstrated: true,
        });
      }
      return result(skillId, 'missed', 'That line is not in the printed file, or not the one asked for. Copy it exactly as printed.', {
        misconception: 'line-not-in-output',
        methodDemonstrated: true,
      });
    }
  }
}

function gradeGoal(scenario: ScenarioOf<'goal'>, before: TerminalState, after: TerminalState, trace: readonly TerminalEvent[], ctx: GradeContext): GradeResult {
  const ev = evaluateGoal(scenario, before, after, trace, ctx.answer);
  const success = ctx.assisted ? 'assisted' : 'success';
  const skillId = scenario.skillId;
  if (!ev.allMet) {
    const missing = ev.checks.find((c) => !c.met);
    if (ev.misconception) return result(skillId, 'missed', ev.misconception.text, { misconception: ev.misconception.code, methodDemonstrated: false });
    return result(skillId, 'missed', `Not there yet: ${missing?.label ?? 'the goal is not met'}.`, { misconception: 'objective-not-reached', methodDemonstrated: false });
  }
  if (scenario.question) {
    if (ctx.answer === undefined) return result(skillId, 'missed', 'Done. Now answer the question.', { methodDemonstrated: true });
    if (!ev.answerCorrect) {
      return result(skillId, 'missed', ev.misconception?.text ?? `Not quite: the answer is ${ev.expected ?? 'different'}.`, {
        misconception: ev.misconception?.code ?? 'wrong-answer',
        methodDemonstrated: true,
      });
    }
  }
  return result(skillId, success, 'Goal reached.', { methodDemonstrated: true });
}
