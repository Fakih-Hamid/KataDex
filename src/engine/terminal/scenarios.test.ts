import { describe, expect, it } from 'vitest';
import { SHELL_PROFILES } from '../shared/types.ts';
import { homeRelative } from './fixtures.ts';
import { expectedAnswer, grade, objectiveStatus, runSolution, startScenario } from './grade.ts';
import { SCENARIOS, getScenario, scenariosForSkill, seededCountScenario, type Scenario } from './scenarios.ts';
import { historyUp, submit } from './session.ts';
import type { ShellProfileId, TerminalEvent, TerminalState } from './types.ts';

function play(scenario: Scenario, profile: ShellProfileId, lines: readonly string[]): { before: TerminalState; after: TerminalState; trace: TerminalEvent[] } {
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

function must(id: string): Scenario {
  const s = getScenario(id);
  if (!s) throw new Error(`missing scenario ${id}`);
  return s;
}

describe('scenario registry', () => {
  it('every goal is one short plain line (at most 80 characters)', () => {
    const long = SCENARIOS.filter((s) => s.goal.length > 80 || s.goal.includes('\n')).map((s) => `${s.id} (${s.goal.length}): ${s.goal}`);
    expect(long).toEqual([]);
  });

  it('has unique ids in the term-<module>-<slug>-<variant> form', () => {
    const ids = SCENARIOS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^term-\d{2}-[a-z-]+-[a-z0-9]+$/);
  });

  it('offers at least three variants per skill, each with a common confusion somewhere', () => {
    const skills = new Set(SCENARIOS.map((s) => s.skillId));
    for (const skillId of skills) {
      const variants = scenariosForSkill(skillId);
      expect(variants.length, skillId).toBeGreaterThanOrEqual(3);
    }
    for (const skillId of ['terminal.nav.parent', 'terminal.nav.enter', 'terminal.nav.space-in-name', 'terminal.search.count', 'terminal.search.ignore-case']) {
      expect(scenariosForSkill(skillId).some((s) => s.commonConfusion !== undefined), skillId).toBe(true);
    }
  });

  it('covers module 02 navigation on all four profiles', () => {
    for (const profile of SHELL_PROFILES) {
      for (const skill of ['terminal.nav.parent', 'terminal.nav.enter', 'terminal.nav.relative-path', 'terminal.nav.space-in-name', 'terminal.nav.where-am-i', 'terminal.nav.list', 'terminal.nav.bare-cd']) {
        expect(scenariosForSkill(skill, profile).length, `${skill} on ${profile}`).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('seeded variants are deterministic', () => {
    expect(seededCountScenario(7)).toEqual(seededCountScenario(7));
    expect(seededCountScenario(1).id).toBe('term-11-count-s1');
    expect(seededCountScenario(1).seed).toBe(1);
  });
});

describe('every scenario is solvable on every declared profile', () => {
  const cases = SCENARIOS.flatMap((s) => s.profiles.map((p) => [s.id, p] as const));
  it.each(cases)('%s on %s', (id, profile) => {
    const scenario = must(id);
    const { state, trace } = runSolution(scenario, profile);
    expect(objectiveStatus(scenario, state, trace)).toBe('reached');
    const answer = expectedAnswer(scenario, state, trace);
    if (scenario.kind !== 'goal' || scenario.question) expect(answer).toBeDefined();
    const result = grade(scenario, startScenario(scenario, profile), state, trace, { assisted: false, ...(answer !== undefined ? { answer } : {}) });
    expect(result.outcome, result.explanation).toBe('success');
    expect(result.skillId).toBe(scenario.skillId);
    // Hints exist for the profile and the worked hint is not empty.
    expect(scenario.hints[profile].length).toBe(3);
    expect(scenario.hints[profile][2].length).toBeGreaterThan(0);
  });
});

describe('objective status stays pending until the state matches', () => {
  it('a successful unrelated command leaves a reach-dir pending', () => {
    const scenario = must('term-02-parent-a');
    const { after, trace } = play(scenario, 'linux-bash', ['ls', 'pwd']);
    expect(objectiveStatus(scenario, after, trace)).toBe('pending');
    const result = grade(scenario, startScenario(scenario, 'linux-bash'), after, trace, { assisted: false });
    expect(result).toMatchObject({ outcome: 'missed', misconception: 'objective-not-reached' });
  });

  it('alternate solutions are accepted: absolute path, two moves, ~, bare cd', () => {
    const relative = must('term-02-relative-a');
    for (const [profile, lines] of [
      ['linux-bash', ['cd ..', 'cd Documents']],
      ['linux-bash', ['cd /home/user/Documents']],
      ['linux-bash', ['cd ~/Documents']],
      ['macos-zsh', ['cd ../documents']],
      ['windows-cmd', ['cd C:\\Users\\user\\Documents']],
      ['windows-cmd', ['cd ..', 'cd Documents']],
      ['windows-pwsh', ['sl ..', 'sl Documents']],
      ['windows-pwsh', ['cd ../Documents']],
    ] as const) {
      const { before, after, trace } = play(relative, profile, lines);
      expect(objectiveStatus(relative, after, trace), lines.join(' ; ')).toBe('reached');
      expect(grade(relative, before, after, trace, { assisted: false }).outcome).toBe('success');
    }
    const bare = must('term-02-bare-cd-a');
    for (const lines of [['cd'], ['cd ~'], ['cd ..'], ['cd /home/user']]) {
      const { after, trace } = play(bare, 'linux-bash', lines);
      expect(objectiveStatus(bare, after, trace)).toBe('reached');
    }
  });

  it('a hint or model answer marks the attempt as assisted', () => {
    const scenario = must('term-02-parent-a');
    const { before, after, trace } = play(scenario, 'windows-pwsh', ['Set-Location ..']);
    expect(grade(scenario, before, after, trace, { assisted: true }).outcome).toBe('assisted');
  });
});

describe('navigation misconceptions', () => {
  it('cd.. without a space', () => {
    const scenario = must('term-02-parent-c');
    const { before, after, trace } = play(scenario, 'linux-bash', ['cd..']);
    expect(grade(scenario, before, after, trace, { assisted: false })).toMatchObject({ outcome: 'missed', misconception: 'cd-dotdot-without-space' });
    const cmd = play(scenario, 'windows-cmd', ['cd..']);
    expect(grade(scenario, cmd.before, cmd.after, cmd.trace, { assisted: false }).outcome).toBe('success');
  });

  it('misspelled name, case mismatch and unquoted space', () => {
    const enter = must('term-02-enter-c');
    const typo = play(enter, 'linux-bash', ['cd Document']);
    expect(grade(enter, typo.before, typo.after, typo.trace, { assisted: false })).toMatchObject({ misconception: 'misspelled-folder-name' });
    const lower = play(enter, 'linux-bash', ['cd documents']);
    expect(grade(enter, lower.before, lower.after, lower.trace, { assisted: false })).toMatchObject({ misconception: 'case-mismatch' });
    const slash = play(enter, 'linux-bash', ['cd Documents/']);
    expect(grade(enter, slash.before, slash.after, slash.trace, { assisted: false }).outcome).toBe('success');
    const space = must('term-02-space-c');
    const unquoted = play(space, 'linux-bash', ['cd My notes']);
    expect(grade(space, unquoted.before, unquoted.after, unquoted.trace, { assisted: false })).toMatchObject({ misconception: 'unquoted-space-in-name' });
    expect(unquoted.after.cwd).toBe('/home/user');
  });

  it('wrong destination and skipped failed attempt', () => {
    const relative = must('term-02-relative-c');
    const wrong = play(relative, 'linux-bash', ['cd ../Photos']);
    expect(grade(relative, wrong.before, wrong.after, wrong.trace, { assisted: false })).toMatchObject({ misconception: 'wrong-destination' });
    const invalid = must('term-02-invalid-a');
    const direct = play(invalid, 'linux-bash', ['cd Photos']);
    expect(objectiveStatus(invalid, direct.after, direct.trace)).toBe('pending');
    expect(grade(invalid, direct.before, direct.after, direct.trace, { assisted: false })).toMatchObject({ misconception: 'skipped-failed-attempt' });
    const proper = play(invalid, 'windows-cmd', ['cd Nope', 'cd Photos']);
    expect(objectiveStatus(invalid, proper.after, proper.trace)).toBe('reached');
    expect(proper.trace.filter((e) => e.type === 'cwd-unchanged').length).toBe(1);
  });
});

describe('identify-path grades the selection against the actual output', () => {
  it('correct, misread and parent selections', () => {
    const scenario = must('term-02-where-a');
    const { before, after, trace } = play(scenario, 'macos-zsh', ['pwd']);
    expect(objectiveStatus(scenario, after, trace)).toBe('reached');
    expect(expectedAnswer(scenario, after, trace)).toBe('/Users/user/Documents');
    expect(grade(scenario, before, after, trace, { assisted: false, answer: '~/Documents' }).outcome).toBe('success');
    expect(grade(scenario, before, after, trace, { assisted: false, answer: '/Users/user/Documents' }).outcome).toBe('success');
    expect(grade(scenario, before, after, trace, { assisted: false, answer: '~' })).toMatchObject({ outcome: 'missed', misconception: 'selected-parent-instead-of-cwd' });
    expect(grade(scenario, before, after, trace, { assisted: false, answer: '~/Photos' })).toMatchObject({ outcome: 'missed', misconception: 'misread-printed-path' });
    expect(grade(scenario, before, after, trace, { assisted: false })).toMatchObject({ outcome: 'missed', methodDemonstrated: true });
  });

  it('is graded against what was printed even after moving first', () => {
    const scenario = must('term-02-where-a');
    const { before, after, trace } = play(scenario, 'windows-cmd', ['cd ..', 'cd']);
    expect(expectedAnswer(scenario, after, trace)).toBe('C:\\Users\\user');
    expect(grade(scenario, before, after, trace, { assisted: false, answer: '~' }).outcome).toBe('success');
    expect(grade(scenario, before, after, trace, { assisted: false, answer: '~/Documents' }).outcome).toBe('missed');
  });

  it('bare cd spot-the-difference: home in bash, unchanged in cmd', () => {
    const scenario = must('term-02-bare-cd-c');
    const bash = play(scenario, 'linux-bash', ['cd', 'pwd']);
    expect(expectedAnswer(scenario, bash.after, bash.trace)).toBe('/home/user');
    const cmd = play(scenario, 'windows-cmd', ['cd']);
    expect(expectedAnswer(scenario, cmd.after, cmd.trace)).toBe('C:\\Users\\user\\Documents');
    const pwsh = play(scenario, 'windows-pwsh', ['cd', 'Get-Location']);
    expect(expectedAnswer(scenario, pwsh.after, pwsh.trace)).toBe('C:\\Users\\user');
  });
});

describe('identify-entry grades against the printed listing', () => {
  it('last entry, only file, name with a space', () => {
    const last = must('term-02-list-a');
    const a = play(last, 'windows-cmd', ['dir']);
    expect(expectedAnswer(last, a.after, a.trace)).toBe('Photos');
    expect(grade(last, a.before, a.after, a.trace, { assisted: false, answer: 'Photos' }).outcome).toBe('success');
    expect(grade(last, a.before, a.after, a.trace, { assisted: false, answer: 'Downloads' })).toMatchObject({ misconception: 'answer-not-in-listing' });
    expect(grade(last, a.before, a.after, a.trace, { assisted: false, answer: 'Documents' })).toMatchObject({ misconception: 'wrong-entry-selected' });

    const file = must('term-02-list-b');
    const b = play(file, 'windows-pwsh', ['Get-ChildItem']);
    expect(expectedAnswer(file, b.after, b.trace)).toBe('notes.txt');
    const pending = play(file, 'windows-pwsh', ['Get-Location']);
    expect(objectiveStatus(file, pending.after, pending.trace)).toBe('pending');

    const space = must('term-02-list-c');
    const c = play(space, 'linux-bash', ['ls -1']);
    expect(expectedAnswer(space, c.after, c.trace)).toBe('My notes');
    expect(grade(space, c.before, c.after, c.trace, { assisted: false, answer: 'my notes' })).toMatchObject({ misconception: 'answer-not-in-listing' });
    const mac = play(space, 'macos-zsh', ['ls']);
    expect(grade(space, mac.before, mac.after, mac.trace, { assisted: false, answer: 'my notes' }).outcome).toBe('success');
  });

  it('a listing of another folder does not count', () => {
    const scenario = must('term-02-list-b');
    const { after, trace } = play(scenario, 'linux-bash', ['ls ..']);
    expect(objectiveStatus(scenario, after, trace)).toBe('pending');
    const ok = play(scenario, 'linux-bash', ['cd ..', 'ls Documents']);
    expect(objectiveStatus(scenario, ok.after, ok.trace)).toBe('reached');
  });
});

describe('count grading: lines vs occurrences, case, missing file', () => {
  it('ERROR in app.log: 2 lines, 3 occurrences, 3 ignoring case', () => {
    const count = must('term-11-count-a');
    const g = (profile: ShellProfileId, lines: string[], answer?: string) => {
      const { before, after, trace } = play(count, profile, lines);
      return grade(count, before, after, trace, { assisted: false, ...(answer !== undefined ? { answer } : {}) });
    };
    expect(g('linux-bash', ["grep -c 'ERROR' app.log"], '2')).toMatchObject({ outcome: 'success', methodDemonstrated: true });
    expect(g('linux-bash', ["grep -n 'ERROR' app.log"], '3')).toMatchObject({ outcome: 'missed', misconception: 'counted-occurrences-not-lines' });
    expect(g('linux-bash', ['grep -c ERROR nope.log'], '2')).toMatchObject({ outcome: 'missed', misconception: 'missing-input-file' });
    expect(g('linux-bash', ['pwd'], '2')).toMatchObject({ outcome: 'missed', misconception: 'search-not-run' });
    expect(g('linux-bash', ["grep -c 'ERROR' app.log"], 'two')).toMatchObject({ misconception: 'answer-not-a-number' });
    expect(g('linux-bash', ["grep -c 'ERROR' app.log"], '5')).toMatchObject({ misconception: 'miscounted' });
    expect(g('windows-pwsh', ['Select-String ERROR app.log'], '3')).toMatchObject({ outcome: 'missed', misconception: 'matched-case-insensitively', methodDemonstrated: false });
    expect(g('windows-pwsh', ['Select-String -CaseSensitive ERROR app.log'], '2')).toMatchObject({ outcome: 'success', methodDemonstrated: true });
    expect(g('windows-cmd', ['findstr /N ERROR app.log'], '2')).toMatchObject({ outcome: 'success' });
    expect(g('macos-zsh', ['grep -c ERROR app.log'])).toMatchObject({ outcome: 'missed', methodDemonstrated: true });
  });

  it('ignoring case: 3; forgetting -i gives the case-sensitive count', () => {
    const icase = must('term-11-icase-a');
    const good = play(icase, 'linux-bash', ["grep -ic 'ERROR' app.log"]);
    expect(grade(icase, good.before, good.after, good.trace, { assisted: false, answer: '3' }).outcome).toBe('success');
    const forgot = play(icase, 'linux-bash', ["grep -c 'ERROR' app.log"]);
    expect(grade(icase, forgot.before, forgot.after, forgot.trace, { assisted: false, answer: '2' })).toMatchObject({ misconception: 'ignored-case-variant', methodDemonstrated: false });
    const pw = play(icase, 'windows-pwsh', ['sls ERROR app.log']);
    expect(grade(icase, pw.before, pw.after, pw.trace, { assisted: false, answer: '3' })).toMatchObject({ outcome: 'success', methodDemonstrated: true });
    const lower = must('term-11-icase-c');
    const cs = play(lower, 'windows-cmd', ['findstr /N info app.log']);
    expect(grade(lower, cs.before, cs.after, cs.trace, { assisted: false, answer: '0' })).toMatchObject({ misconception: 'ignored-case-variant' });
  });

  it('repeated occurrence on one line and the no-match variant', () => {
    const retry = must('term-11-count-c');
    const r = play(retry, 'linux-bash', ['grep -n retry sync.log']);
    expect(grade(retry, r.before, r.after, r.trace, { assisted: false, answer: '1' }).outcome).toBe('success');
    expect(grade(retry, r.before, r.after, r.trace, { assisted: false, answer: '2' })).toMatchObject({ misconception: 'counted-occurrences-not-lines' });
    const none = must('term-11-count-d');
    const n = play(none, 'linux-bash', ['grep -c ERROR sync.log']);
    expect(objectiveStatus(none, n.after, n.trace)).toBe('reached');
    expect(grade(none, n.before, n.after, n.trace, { assisted: false, answer: '0' }).outcome).toBe('success');
    const missing = play(none, 'linux-bash', ['grep -c ERROR nope.log']);
    expect(objectiveStatus(none, missing.after, missing.trace)).toBe('pending');
    expect(grade(none, missing.before, missing.after, missing.trace, { assisted: false, answer: '0' })).toMatchObject({ misconception: 'missing-input-file' });
  });

  it('first-match-line asks for a line number, not a count', () => {
    const literal = must('term-11-literal-a');
    const { before, after, trace } = play(literal, 'linux-bash', ["grep -n 'ERROR' app.log"]);
    expect(expectedAnswer(literal, after, trace)).toBe('2');
    expect(grade(literal, before, after, trace, { assisted: false, answer: '2' }).outcome).toBe('success');
    const c = must('term-11-literal-c');
    const cc = play(c, 'windows-pwsh', ['Select-String -CaseSensitive retry sync.log']);
    expect(grade(c, cc.before, cc.after, cc.trace, { assisted: false, answer: '1' })).toMatchObject({ misconception: 'counted-lines-not-line-number' });
    expect(grade(c, cc.before, cc.after, cc.trace, { assisted: false, answer: '2' }).outcome).toBe('success');
  });
});

describe('history-edit and read-file', () => {
  it('requires a real recall; retyping is detected', () => {
    const scenario = must('term-03-recall-a');
    let state = startScenario(scenario, 'macos-zsh');
    const trace: TerminalEvent[] = [];
    const first = submit(state, 'cd Photo');
    trace.push(...first.events);
    const recalled = historyUp(first.state, '');
    const second = submit(recalled.state, 'cd Photos');
    trace.push(...second.events);
    expect(objectiveStatus(scenario, second.state, trace)).toBe('reached');
    expect(grade(scenario, state, second.state, trace, { assisted: false }).outcome).toBe('success');

    const retyped = play(scenario, 'macos-zsh', ['cd Photo', 'cd Photos']);
    expect(objectiveStatus(scenario, retyped.after, retyped.trace)).toBe('pending');
    expect(grade(scenario, retyped.before, retyped.after, retyped.trace, { assisted: false })).toMatchObject({ misconception: 'retyped-instead-of-recalled' });

    state = startScenario(scenario, 'windows-cmd');
    const a = submit(state, 'cd Photo');
    const b = submit(historyUp(a.state, '').state, 'cd Documents');
    const bad = [...a.events, ...b.events];
    expect(grade(scenario, state, b.state, bad, { assisted: false })).toMatchObject({ misconception: 'edited-to-wrong-path' });
  });

  it('read-file grades the requested line of the actual file', () => {
    const first = must('term-04-read-a');
    const r = play(first, 'windows-cmd', ['type notes.txt']);
    expect(expectedAnswer(first, r.after, r.trace)).toBe('Meeting notes');
    expect(grade(first, r.before, r.after, r.trace, { assisted: false, answer: ' Meeting notes ' }).outcome).toBe('success');
    expect(grade(first, r.before, r.after, r.trace, { assisted: false, answer: '- call the lab' })).toMatchObject({ misconception: 'picked-wrong-end' });
    expect(grade(first, r.before, r.after, r.trace, { assisted: false, answer: 'milk' })).toMatchObject({ misconception: 'line-not-in-output' });
    const last = must('term-04-read-c');
    const l = play(last, 'windows-pwsh', ['Get-Content app.log']);
    expect(expectedAnswer(last, l.after, l.trace)).toBe('error réseau');
    const missing = play(last, 'linux-bash', ['cat nope.log']);
    expect(grade(last, missing.before, missing.after, missing.trace, { assisted: false, answer: 'x' })).toMatchObject({ misconception: 'missing-input-file' });
  });

  it('startScenario refuses a profile the scenario does not declare', () => {
    expect(() => startScenario(must('term-02-bare-cd-b'), 'linux-bash')).toThrow(/not available/);
    expect(homeRelative('linux-bash', must('term-02-bare-cd-b').startCwd)).toBe('/home/user/Documents');
  });
});
