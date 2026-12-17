import { describe, expect, it } from 'vitest';
import { SHELL_PROFILES } from '../shared/types.ts';
import { checkHolds, choiceOptions, evaluateGoal, truthValue, type GoalScenario } from './goal.ts';
import { grade, objectiveStatus, startScenario } from './grade.ts';
import { SCENARIOS, getScenario, scenariosForSkill, seededFilesScenario, type Scenario } from './scenarios.ts';
import { createSession, submit } from './session.ts';
import type { ShellProfileId, TerminalEvent, TerminalState } from './types.ts';

function play(scenario: Scenario, profile: ShellProfileId, lines: readonly string[]) {
  const before = startScenario(scenario, profile);
  let state = before;
  const trace: TerminalEvent[] = [];
  for (const line of lines) {
    const r = submit(state, line);
    state = r.state;
    trace.push(...r.events);
  }
  return { before, after: state, trace };
}

function run(state: TerminalState, lines: readonly string[]) {
  const trace: TerminalEvent[] = [];
  for (const line of lines) {
    const r = submit(state, line);
    state = r.state;
    trace.push(...r.events);
  }
  return { state, trace };
}

const goals = SCENARIOS.filter((s): s is GoalScenario => s.kind === 'goal');

describe('goal scenarios', () => {
  it('every files.* skill has at least three goal scenarios, playable on all four profiles', () => {
    const skills = ['make-dir', 'new-file', 'copy', 'copy-folder', 'move', 'rename', 'delete', 'delete-folder', 'remove-empty-dir', 'symlink'];
    for (const skill of skills) {
      const id = `terminal.files.${skill}`;
      expect(scenariosForSkill(id).length, id).toBeGreaterThanOrEqual(3);
      for (const p of SHELL_PROFILES) expect(scenariosForSkill(id, p).length, `${id} on ${p}`).toBeGreaterThanOrEqual(1);
    }
  });

  it('a goal is not met before the learner acts', () => {
    for (const scenario of goals) {
      for (const profile of scenario.profiles) {
        const start = startScenario(scenario, profile);
        expect(evaluateGoal(scenario, start, start, []).allMet, `${scenario.id} on ${profile}`).toBe(false);
      }
    }
  });

  const trapCases = goals.flatMap((s) => (s.traps ?? []).flatMap((t) => t.profiles.map((p) => [s.id, p, t.steps, t.misconception] as const)));
  it.each(trapCases)('%s on %s: the wrong attempt is rejected with its misconception', (id, profile, steps, code) => {
    const scenario = getScenario(id) as GoalScenario;
    const { before, after, trace } = play(scenario, profile, steps);
    const ev = evaluateGoal(scenario, before, after, trace);
    expect(ev.allMet).toBe(false);
    expect(ev.misconception?.code).toBe(code);
    const result = grade(scenario, before, after, trace, { assisted: false });
    expect(result.outcome).toBe('missed');
    expect(result.misconception).toBe(code);
    expect(result.explanation.split('. ').length).toBeLessThanOrEqual(2);
  });

  it('a fatal misconception marks the objective as failed', () => {
    const scenario = getScenario('term-05-copy-a') as GoalScenario;
    const { after, trace } = play(scenario, 'linux-bash', ['mv report.txt backup/']);
    expect(objectiveStatus(scenario, after, trace)).toBe('failed');
  });

  it('seeded files variants are deterministic', () => {
    expect(seededFilesScenario(3)).toEqual(seededFilesScenario(3));
    expect(seededFilesScenario(3).id).toBe('term-05-copy-s3');
  });

  it('assisted success is reported as assisted', () => {
    const scenario = getScenario('term-05-make-dir-b') as GoalScenario;
    const { before, after, trace } = play(scenario, 'windows-cmd', ['md drafts']);
    expect(grade(scenario, before, after, trace, { assisted: true }).outcome).toBe('assisted');
  });
});

describe('goal checks', () => {
  it('path, content, link and cwd checks read the final state', () => {
    const { state, trace } = run(createSession('linux-bash', 'files-lab', { cwd: '~' }), ['mkdir -p a/b', 'echo hi > a/b/x.txt', 'ln -s a/b here', 'cd a']);
    expect(checkHolds({ kind: 'pathExists', path: '~/a/b', type: 'dir', label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'pathExists', path: '~/here', type: 'link', label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'linkTargets', path: '~/here', target: '~/a/b', label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'fileEquals', path: '~/a/b/x.txt', text: 'hi\n', label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'fileContains', path: '~/a/b/x.txt', text: 'hi', label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'cwdIs', path: '~/a', label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'pathAbsent', path: '~/nope', label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'usedRedirection', op: '>', label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'usedPipe', label: '' }, state, trace)).toBe(false);
    expect(checkHolds({ kind: 'lastStatus', status: 'zero', label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'commandRan', name: 'ln', label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'notUsedFlag', command: 'mkdir', flag: '-p', label: '' }, state, trace)).toBe(false);
    expect(checkHolds({ kind: 'notUsedFlag', command: 'ln', flag: '-f', label: '' }, state, trace)).toBe(true);
  });

  it('env, process, service, job and pipe checks', () => {
    const { state, trace } = run(createSession('linux-bash', 'home-basic'), ['export GREETING=hello', 'echo 42 | cat', 'sleep 30 &']);
    expect(checkHolds({ kind: 'envVar', name: 'GREETING', value: 'hello', exported: true, label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'envVar', name: 'NOPE', absent: true, label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'usedPipe', stages: ['echo', 'cat'], label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'processRunning', name: 'nginx', label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'processAbsent', name: 'nope', label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'serviceState', unit: 'nginx', active: 'active', label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'serviceState', unit: 'backup', active: 'failed', label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'jobState', command: 'sleep 30', state: 'running', label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'containerState', name: 'web', status: 'running', label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'packageInstalled', manager: 'apt', name: 'nonexistent-package', installed: false, label: '' }, state, trace)).toBe(true);
    expect(checkHolds({ kind: 'outputMatches', pattern: '^\\d+$', label: '' }, state, trace)).toBe(true);
  });

  it('truths are computed from the world', () => {
    const state = createSession('macos-zsh', 'files-lab', { cwd: '~' });
    expect(truthValue({ kind: 'fileLineCount', path: '~/report.txt' }, state)).toBe('2');
    expect(truthValue({ kind: 'fileLine', path: '~/report.txt', line: 'last' }, state)).toBe('revenue: 42');
    expect(truthValue({ kind: 'childCount', path: '~/build', type: 'file' }, state)).toBe('2');
    expect(truthValue({ kind: 'entryName', path: '~/build', pick: 'first' }, state)).toBe('app.css');
    expect(truthValue({ kind: 'processPid', name: 'nginx' }, state)).toBe('812');
    const links = createSession('linux-bash', 'files-links', { cwd: '~' });
    expect(truthValue({ kind: 'linkTarget', path: '~/current' }, links)).toBe('projects/old-site');
  });

  it('a question is graded against the truth, with deterministic choices', () => {
    const base = getScenario('term-05-delete-a') as GoalScenario;
    const scenario: GoalScenario = { ...base, id: 'term-05-question-x', question: { text: 'How many files does build hold?', answer: { type: 'choice', truth: { kind: 'childCount', path: '~/build', type: 'file' }, decoys: ['3', '1'] } } };
    const { before, after, trace } = play(scenario, 'linux-bash', ['rm old.log']);
    const options = choiceOptions(scenario, before);
    expect([...options].sort()).toEqual(['1', '2', '3']);
    expect(choiceOptions(scenario, before)).toEqual(options);
    expect(evaluateGoal(scenario, before, after, trace, '2').answerCorrect).toBe(true);
    expect(grade(scenario, before, after, trace, { assisted: false, answer: '3' }).outcome).toBe('missed');
    expect(grade(scenario, before, after, trace, { assisted: false, answer: '2' }).outcome).toBe('success');
  });
});
