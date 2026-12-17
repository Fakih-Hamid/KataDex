import { describe, expect, it } from 'vitest';
import { KATA_LAYOUT, KATA_MODULES, KATA_TASKS, buildKata, gradeTask, kataTaskById, taskAnswer, taskMisconceptions } from './kata.ts';
import { getScenario } from '../terminal/scenarios.ts';
import { grade, runSolution, startScenario, expectedAnswer } from '../terminal/grade.ts';
import { evaluateGoal, choiceOptions, type GoalScenario } from '../terminal/goal.ts';

const choiceTasks = KATA_TASKS.filter((t) => t.hero.kind !== 'terminal');
const terminalTasks = KATA_TASKS.filter((t) => t.hero.kind === 'terminal');

describe('infra kata tasks', () => {
  it('have unique ids and one-line goals of at most 80 characters', () => {
    const ids = KATA_TASKS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    const long = KATA_TASKS.filter((t) => t.goal.length > 80 || t.goal.includes('\n')).map((t) => `${t.id}: ${t.goal}`);
    expect(long).toEqual([]);
  });

  it('never expose the answer in the public task object', () => {
    for (const t of choiceTasks) expect(Object.keys(t)).not.toContain('correct');
  });

  it.each(choiceTasks.map((t) => [t.id]))('%s: the reference answer succeeds and a typical wrong one returns its misconception', (id) => {
    const task = kataTaskById(id)!;
    const answer = taskAnswer(id);
    expect(answer.length, id).toBeGreaterThan(0);
    for (const a of answer) expect(task.choices.some((c) => c.id === a), a).toBe(true);
    const ok = gradeTask(id, answer, { assisted: false });
    expect(ok.outcome, ok.explanation).toBe('success');
    expect(gradeTask(id, answer, { assisted: true }).outcome).toBe('assisted');
    const misses = taskMisconceptions(id);
    const wrong = Object.keys(misses);
    expect(wrong.length, `${id} has no wrong choice with a misconception`).toBeGreaterThan(0);
    if (task.multi) {
      // A typical wrong selection (a strict subset of the answer, or a wrong host alone).
      const g = gradeTask(id, wrong[0]!.split('+'), { assisted: false });
      expect(g.outcome).toBe('missed');
      expect(g.misconception).toBe(misses[wrong[0]!]);
    } else {
      for (const w of wrong) {
        const g = gradeTask(id, [w], { assisted: false });
        expect(g.outcome).toBe('missed');
        expect(g.misconception).toBe(misses[w]);
        expect(g.explanation.split(/(?<=\.)\s+(?=[A-Z])/).length, `${id}/${w}: one sentence`).toBe(1);
      }
    }
    expect(task.hints.every((h) => h.length > 0)).toBe(true);
  });

  it('multi tasks: leaving out an affected service reveals the "affected means down" confusion', () => {
    const id = 'infra-i11-device-to-services-a';
    const right = taskAnswer(id);
    if (right.length > 1) expect(gradeTask(id, right.slice(0, 1), { assisted: false }).misconception).toBe('affected-means-down');
  });

  it.each(terminalTasks.map((t) => [t.id]))('%s: the terminal solution succeeds; a wrong choice gives a misconception', (id) => {
    const sc = getScenario(id) as GoalScenario | undefined;
    expect(sc?.kind).toBe('goal');
    if (!sc) return;
    expect(sc.skillId).toBe(kataTaskById(id)!.skillId);
    const { state, trace } = runSolution(sc, 'linux-bash');
    const answer = expectedAnswer(sc, state, trace);
    const start = startScenario(sc, 'linux-bash');
    expect(grade(sc, start, state, trace, { assisted: false, ...(answer !== undefined ? { answer } : {}) }).outcome).toBe('success');
    const wrongAnswers = sc.misconceptions?.flatMap((mc) => ('answer' in mc.when ? [mc.when.answer] : [])) ?? [];
    for (const w of wrongAnswers) {
      const ev = evaluateGoal(sc, start, state, trace, w);
      expect(ev.misconception?.code, `${id} answer ${w}`).toBeDefined();
    }
    if (sc.question?.answer.type === 'choice') expect(choiceOptions(sc, start).length).toBeGreaterThanOrEqual(2);
  });
});

describe('infra kata layout', () => {
  it('covers all twelve modules, every slot with at least three tasks of its skill', () => {
    expect(KATA_MODULES).toHaveLength(12);
    for (const mod of KATA_MODULES) {
      const slots = KATA_LAYOUT[mod] ?? [];
      expect(slots.length, mod).toBeGreaterThanOrEqual(2);
      for (const slot of slots) {
        expect(slot.taskIds.length, `${mod} ${slot.skillId}`).toBeGreaterThanOrEqual(3);
        for (const id of slot.taskIds) expect(kataTaskById(id), id).toBeDefined();
      }
    }
  });

  it('builds a short kata per module, deterministic, with new variants on Again', () => {
    for (const mod of KATA_MODULES) {
      const k = buildKata(mod, 0)!;
      expect(k.challenges.length, mod).toBeGreaterThanOrEqual(4);
      expect(k.challenges.length, mod).toBeLessThanOrEqual(6);
      expect(new Set(k.challenges.map((c) => c.taskId)).size).toBe(k.challenges.length);
      expect(buildKata(mod, 0)).toEqual(k);
      const skills = new Set(k.challenges.map((c) => c.skillId));
      expect(skills.size).toBe(KATA_LAYOUT[mod]!.length);
    }
    expect(buildKata('I06', 1)!.challenges.map((c) => c.taskId)).not.toEqual(buildKata('I06', 0)!.challenges.map((c) => c.taskId));
    expect(buildKata('I99', 0)).toBeNull();
  });
});
