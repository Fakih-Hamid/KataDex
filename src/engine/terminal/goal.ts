/**
 * Evaluator of `goal` scenarios: every check is computed from the final state and the trace (never from
 * the literal command typed), the question's answer from world truth, misconceptions from rules.
 */
import type { ShellProfileId } from '../shared/types.ts';
import { familyChecks, familyTruths } from './families/index.ts';
import { homeRelative } from './fixture-rules.ts';
import type { GoalCheck, MisconceptionRule, MisconceptionWhen, ScenarioOf, Truth } from './scenarios/types.ts';
import type { TerminalEvent, TerminalState } from './types.ts';
import { canonicalize, lookup, lookupNoFollow, pathEquals, splitLines, sortCLocale, sortNtfs } from './vfs.ts';
import { readArchive } from './world/archive.ts';
import { findContainer } from './world/containers.ts';
import { getVar } from './world/env.ts';
import { findRepo, gitStatus, headHash, history, remoteOf } from './world/git.ts';
import { findUnit, findWinService } from './world/services.ts';

export type GoalScenario = ScenarioOf<'goal'>;

export interface CheckResult {
  readonly label: string;
  readonly met: boolean;
}

export interface GoalEvaluation {
  readonly checks: readonly CheckResult[];
  readonly allMet: boolean;
  /** First misconception rule that matched, if any. */
  readonly misconception?: { readonly code: string; readonly text: string; readonly fatal: boolean };
  /** Present when the scenario has a question and an answer was given. */
  readonly answerCorrect?: boolean;
  readonly expected?: string;
}

function abs(state: TerminalState, path: string): string {
  return homeRelative(state.profile, path);
}

const windows = (state: TerminalState) => state.vfs.style === 'windows';

function stdoutText(trace: readonly TerminalEvent[], stream: 'stdout' | 'stderr'): string {
  return trace.filter((e) => e.type === 'output' && e.stream === stream).map((e) => (e.type === 'output' ? e.text : '')).join('');
}

function commandEvents(trace: readonly TerminalEvent[]) {
  return trace.filter((e): e is Extract<TerminalEvent, { type: 'command' }> => e.type === 'command');
}

function nameMatches(state: TerminalState, ev: Extract<TerminalEvent, { type: 'command' }>, names: readonly string[]): boolean {
  const ci = windows(state);
  const eq = (a: string, b: string) => (ci ? a.toLowerCase() === b.toLowerCase() : a === b);
  return names.some((n) => eq(ev.name, n) || eq(ev.invokedAs, n));
}

function flagUsed(argv: readonly string[], flag: string): boolean {
  if (flag.startsWith('--') || flag.startsWith('/')) return argv.some((a) => a.toLowerCase() === flag.toLowerCase() || a.toLowerCase().startsWith(`${flag.toLowerCase()}=`));
  if (/^-[A-Za-z]$/.test(flag)) return argv.some((a) => /^-[A-Za-z]+$/.test(a) && a.slice(1).includes(flag.slice(1)));
  // PowerShell parameter: prefix match like the binder.
  return argv.some((a) => a.startsWith('-') && flag.toLowerCase().startsWith(a.toLowerCase()) && a.length > 1);
}

/** Evaluate one check against a state and trace. */
export function checkHolds(check: GoalCheck, state: TerminalState, trace: readonly TerminalEvent[]): boolean {
  switch (check.kind) {
    case 'cwdIs':
      return pathEquals(state.vfs, canonicalize(state.vfs, state.cwd), abs(state, check.path));
    case 'pathExists': {
      const raw = lookupNoFollow(state.vfs, abs(state, check.path));
      if (!raw) return false;
      if (!check.type) return true;
      if (check.type === 'link') return raw.node.kind === 'link';
      const followed = lookup(state.vfs, abs(state, check.path));
      return followed?.node.kind === check.type;
    }
    case 'pathAbsent':
      return lookupNoFollow(state.vfs, abs(state, check.path)) === undefined;
    case 'fileContains': {
      const n = lookup(state.vfs, abs(state, check.path))?.node;
      return n?.kind === 'file' && n.content.includes(check.text);
    }
    case 'fileEquals': {
      const n = lookup(state.vfs, abs(state, check.path))?.node;
      return n?.kind === 'file' && n.content === check.text;
    }
    case 'linkTargets': {
      const raw = lookupNoFollow(state.vfs, abs(state, check.path));
      if (raw?.node.kind !== 'link') return false;
      const followed = lookup(state.vfs, abs(state, check.path));
      const target = lookup(state.vfs, abs(state, check.target));
      return !!followed && !!target && pathEquals(state.vfs, followed.physicalPath, target.physicalPath);
    }
    case 'modeIs': {
      const n = lookup(state.vfs, abs(state, check.path))?.node;
      if (!n) return false;
      const mode = n.meta?.mode ?? (n.kind === 'dir' ? 0o755 : 0o644);
      return mode === Number.parseInt(check.mode, 8);
    }
    case 'ownerIs': {
      const n = lookup(state.vfs, abs(state, check.path))?.node;
      if (!n) return false;
      const owner = n.meta?.owner ?? state.world.identity.user;
      const group = n.meta?.group ?? state.world.identity.groups[0];
      return owner === check.owner && (check.group === undefined || group === check.group);
    }
    case 'envVar': {
      const v = getVar(state.world.env, check.name, windows(state));
      if (check.absent) return v === undefined;
      if (!v) return false;
      if (check.value !== undefined && v.value !== check.value) return false;
      return check.exported === undefined || v.exported === check.exported;
    }
    case 'envPersisted': {
      if (check.where === 'user') {
        const key = Object.keys(state.world.env.userPersisted).find((k) => k.toLowerCase() === check.name.toLowerCase());
        return key !== undefined && (check.value === undefined || state.world.env.userPersisted[key] === check.value);
      }
      const rc = state.world.env.rcFile;
      const n = rc ? lookup(state.vfs, rc)?.node : undefined;
      if (n?.kind !== 'file') return false;
      const re = new RegExp(`(^|\\n)\\s*(export\\s+${check.name}=|\\$env:${check.name}\\s*=)`, 'i');
      return re.test(n.content) && (check.value === undefined || n.content.includes(check.value));
    }
    case 'processAbsent':
      return !state.world.procs.processes.some((p) => p.name === check.name);
    case 'processRunning':
      return state.world.procs.processes.some((p) => p.name === check.name && p.state !== 'T');
    case 'serviceState': {
      if (windows(state)) {
        const s = findWinService(state.world.services, check.unit);
        return !!s && (check.active === undefined || s.status === check.active) && (check.enabled === undefined || s.startType === check.enabled);
      }
      const u = findUnit(state.world.services, check.unit);
      return !!u && (check.active === undefined || u.active === check.active) && (check.enabled === undefined || u.enabled === check.enabled);
    }
    case 'jobState': {
      const job = state.world.procs.jobs.find((j) => j.command.startsWith(check.command));
      return check.state === 'absent' ? job === undefined : job?.state === check.state;
    }
    case 'gitClean': {
      const repo = findRepo(state.world.git, state.vfs, abs(state, check.repo));
      return !!repo && gitStatus(repo, state.vfs).clean;
    }
    case 'gitCommitContains': {
      const repo = findRepo(state.world.git, state.vfs, abs(state, check.repo));
      if (!repo) return false;
      const head = headHash(repo);
      const commit = head ? repo.commits[head] : undefined;
      return !!commit && check.path in commit.tree && (check.message === undefined || commit.message.includes(check.message));
    }
    case 'gitBranch': {
      const repo = findRepo(state.world.git, state.vfs, abs(state, check.repo));
      return repo?.branch === check.branch;
    }
    case 'remoteHasCommit': {
      const repo = findRepo(state.world.git, state.vfs, abs(state, check.repo));
      const remote = repo ? remoteOf(repo) : undefined;
      const head = repo ? headHash(repo) : null;
      if (!repo || !remote || !head) return false;
      const onRemote = Object.values(remote.branches).some((tip) => history(remote.commits, tip).some((c) => c.hash === head));
      return onRemote && (check.message === undefined || repo.commits[head]?.message.includes(check.message) === true);
    }
    case 'packageInstalled': {
      const pkg = state.world.packages.catalog.find((p) => p.manager === check.manager && (p.name.toLowerCase() === check.name.toLowerCase() || p.id?.toLowerCase() === check.name.toLowerCase()));
      return (pkg?.installed ?? false) === (check.installed ?? true);
    }
    case 'containerState':
      return findContainer(state.world.containers, check.name)?.status === check.status;
    case 'archiveContains': {
      const n = lookup(state.vfs, abs(state, check.path))?.node;
      const data = n?.kind === 'file' ? readArchive(n.content) : undefined;
      return !!data && check.entries.every((e) => data.entries.some((x) => x.path === e));
    }
    case 'outputMatches':
      return new RegExp(check.pattern, 'm').test(stdoutText(trace, check.stream ?? 'stdout'));
    case 'sessionClosed':
      return state.closed;
    case 'lastStatus':
      return check.status === 'zero' ? state.lastStatus === 0 : check.status === 'nonzero' ? state.lastStatus !== 0 : state.lastStatus === check.status;
    case 'usedRedirection':
      return trace.some((e) => e.type === 'stream-redirected' && (check.op === undefined || e.op === check.op) && (check.stream === undefined || e.stream === check.stream));
    case 'usedPipe':
      return trace.some((e) => e.type === 'pipeline' && (check.stages === undefined || check.stages.every((s, i) => e.stages[i]?.toLowerCase() === s.toLowerCase())));
    case 'notUsedFlag':
      return !commandEvents(trace).some((e) => nameMatches(state, e, [check.command]) && flagUsed(e.argv, check.flag));
    case 'commandRan': {
      const names = typeof check.name === 'string' ? [check.name] : check.name;
      return commandEvents(trace).some((e) => nameMatches(state, e, names) && (check.status === undefined || (check.status === 'zero') === (e.status === 0)));
    }
    case 'eventSeen':
      return trace.some((e) => e.type === check.type);
    case 'custom': {
      const fn = familyChecks()[check.check];
      if (!fn) throw new Error(`Unknown custom check ${check.check}`);
      return fn({ state, events: trace }, check.params ?? {});
    }
  }
}

function applies(only: readonly ShellProfileId[] | undefined, profile: ShellProfileId): boolean {
  return only === undefined || only.includes(profile);
}

function whenHolds(when: MisconceptionWhen, state: TerminalState, trace: readonly TerminalEvent[], answer: string | undefined): boolean {
  if ('all' in when) return when.all.every((w) => whenHolds(w, state, trace, answer));
  if ('any' in when) return when.any.some((w) => whenHolds(w, state, trace, answer));
  if ('commandRan' in when) {
    // `!echo`, `!!`: history expansion rewrote the line before it ran; match what was typed.
    if (when.commandRan.startsWith('!')) return trace.some((e) => e.type === 'history-expansion' && e.typed.trim().split(/\s+/).includes(when.commandRan));
    return commandEvents(trace).some(
      (e) => nameMatches(state, e, [when.commandRan]) && (when.withFlag === undefined || flagUsed(e.argv, when.withFlag)) && (when.withoutFlag === undefined || !flagUsed(e.argv, when.withoutFlag)),
    );
  }
  if ('errorCode' in when) return trace.some((e) => e.type === 'error' && e.code === when.errorCode);
  if ('eventSeen' in when) return trace.some((e) => e.type === when.eventSeen);
  if ('check' in when) return checkHolds(when.check, state, trace);
  return answer !== undefined && answer.trim().toLowerCase() === when.answer.trim().toLowerCase();
}

/** Compute a question's answer from world truth. */
export function truthValue(truth: Truth, state: TerminalState, trace: readonly TerminalEvent[] = []): string {
  const node = (p: string) => lookup(state.vfs, abs(state, p))?.node;
  switch (truth.kind) {
    case 'literal':
      return truth.value;
    case 'fileLineCount': {
      const n = node(truth.path);
      return String(n?.kind === 'file' ? splitLines(n.content).length : 0);
    }
    case 'fileLine': {
      const n = node(truth.path);
      const lines = n?.kind === 'file' ? splitLines(n.content) : [];
      return (truth.line === 'last' ? lines[lines.length - 1] : lines[truth.line - 1]) ?? '';
    }
    case 'childCount': {
      const n = node(truth.path);
      if (n?.kind !== 'dir') return '0';
      return String(n.children.filter((c) => truth.type === undefined || (truth.type === 'dir' ? c.kind === 'dir' : c.kind !== 'dir')).length);
    }
    case 'entryName': {
      const n = node(truth.path);
      if (n?.kind !== 'dir') return '';
      const names = windows(state) ? sortNtfs(n.children.map((c) => c.name)) : sortCLocale(n.children.map((c) => c.name));
      return (truth.pick === 'first' ? names[0] : names[names.length - 1]) ?? '';
    }
    case 'linkTarget': {
      const raw = lookupNoFollow(state.vfs, abs(state, truth.path));
      return raw?.node.kind === 'link' ? raw.node.target : '';
    }
    case 'envValue':
      return getVar(state.world.env, truth.name, windows(state))?.value ?? '';
    case 'processPid':
      return String(state.world.procs.processes.find((p) => p.name === truth.name)?.pid ?? '');
    case 'custom': {
      const fn = familyTruths()[truth.truth];
      if (!fn) throw new Error(`Unknown custom truth ${truth.truth}`);
      return String(fn({ state, events: trace }, truth.params ?? {}));
    }
  }
}

/** Seeded deterministic order of a choice question (truth + decoys). */
export function choiceOptions(scenario: GoalScenario, start: TerminalState): string[] {
  const q = scenario.question;
  if (!q || q.answer.type !== 'choice') return [];
  const options = [truthValue(q.answer.truth, start), ...q.answer.decoys];
  let seed = scenario.seed ?? [...scenario.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const out = [...options];
  for (let i = out.length - 1; i > 0; i -= 1) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    const j = seed % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function answerMatches(scenario: GoalScenario, expected: string, answer: string, state: TerminalState): boolean {
  const spec = scenario.question?.answer;
  const a = answer.trim();
  if (!spec) return false;
  switch (spec.type) {
    case 'number':
      return a !== '' && Number(a) === Number(expected);
    case 'text':
      return spec.caseSensitive ? a === expected.trim() : a.toLowerCase() === expected.trim().toLowerCase();
    case 'path': {
      const candidate = a.startsWith('~') ? abs(state, a) : a;
      return pathEquals(state.vfs, candidate, expected) || candidate === expected;
    }
    case 'choice':
      return a === expected;
  }
}

/**
 * Evaluate a goal scenario. `start` is the state the scenario began from (truths default to it).
 */
export function evaluateGoal(scenario: GoalScenario, start: TerminalState, state: TerminalState, trace: readonly TerminalEvent[], answer?: string): GoalEvaluation {
  const checks = scenario.checks.filter((c) => applies(c.only, state.profile)).map((c) => ({ label: c.label, met: checkHolds(c, state, trace) }));
  const allMet = checks.every((c) => c.met);
  let expected: string | undefined;
  let answerCorrect: boolean | undefined;
  if (scenario.question) {
    expected = truthValue(scenario.question.answer.truth, scenario.question.at === 'end' ? state : start, trace);
    if (answer !== undefined) answerCorrect = answerMatches(scenario, expected, answer, state);
  }
  // A misconception only explains a miss: the goal is unmet, or the answer is wrong.
  const missed = !allMet || answerCorrect === false;
  const rule: MisconceptionRule | undefined = missed
    ? (scenario.misconceptions ?? []).find((m) => applies(m.only, state.profile) && whenHolds(m.when, state, trace, answer))
    : undefined;
  return {
    checks,
    allMet,
    ...(rule ? { misconception: { code: rule.code, text: rule.text, fatal: rule.fatal ?? false } } : {}),
    ...(answerCorrect !== undefined ? { answerCorrect } : {}),
    ...(expected !== undefined ? { expected } : {}),
  };
}
