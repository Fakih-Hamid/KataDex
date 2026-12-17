import { describe, expect, it } from 'vitest';
import { lessonById } from '@/content/catalog';
import { SHELL_PROFILES } from '@/engine/shared/types';
import { createSession, getScenario, homeRelative, startScenario, submit } from '@/engine/terminal';
import { kataById, katasFor, lessonKata, moduleKata, oneLine, singleKata } from './kata';
import { canChain } from './useTerminalSession';

describe('kata building', () => {
  it('builds the navigation lesson kata: predict first, then act and independent challenges', () => {
    const lesson = lessonById('terminal-02-navigate')!;
    const kata = lessonKata(lesson, 'linux-bash');
    expect(kata.source).toBe('lesson');
    expect(kata.challenges.map((c) => [c.kind, c.scenarioId])).toEqual([
      ['predict', 'term-02-parent-a'],
      ['do', 'term-02-parent-a'],
      ['do', 'term-02-enter-a'],
      ['do', 'term-02-relative-a'],
      ['do', 'term-02-where-a'],
    ]);
    const [predict, act] = kata.challenges;
    expect(predict?.context).toMatch(/^You are in Documents\./);
    expect(predict?.answerRef).toBe('terminal.nav.parent');
    expect(predict?.decoded).toBe(true);
    expect(predict?.predict?.choices.filter((c) => c.correct)).toHaveLength(1);
    expect(act?.why?.title).toBeTruthy();
    expect(kata.challenges.every((c) => c.compare)).toBe(true);
    expect(new Set(kata.challenges.map((c) => c.key)).size).toBe(kata.challenges.length);
  });

  it('the navigation kata chains in one session when solved with the reference solutions', () => {
    const kata = lessonKata(lessonById('terminal-02-navigate')!, 'linux-bash');
    let state = startScenario(getScenario(kata.challenges[0]!.scenarioId)!, 'linux-bash');
    for (const c of kata.challenges.filter((x) => x.kind === 'do')) {
      const sc = getScenario(c.scenarioId)!;
      expect(canChain(state, sc, 'linux-bash'), c.scenarioId).toBe(true);
      for (const step of sc.solution['linux-bash'] ?? []) if (typeof step === 'string') state = submit(state, step).state;
    }
  });

  it('module 05 (files) produces a kata on every profile, one challenge per skill', () => {
    for (const p of SHELL_PROFILES) {
      const kata = moduleKata('05', p);
      expect(kata, p).not.toBeNull();
      const skills = kata!.challenges.map((c) => getScenario(c.scenarioId)!.skillId);
      expect(new Set(skills).size).toBe(skills.length);
      expect(skills.length).toBe(10);
      for (const c of kata!.challenges) expect(getScenario(c.scenarioId)!.profiles).toContain(p);
    }
  });

  it('a new seed picks other variants, deterministically', () => {
    const a = moduleKata('05', 'linux-bash', 0)!;
    const b = moduleKata('05', 'linux-bash', 1)!;
    expect(a.challenges.map((c) => c.scenarioId)).not.toEqual(b.challenges.map((c) => c.scenarioId));
    expect(moduleKata('05', 'linux-bash', 1)).toEqual(b);
    const lessonAgain = kataById('terminal-02-navigate', 'linux-bash', 1)!;
    expect(lessonAgain.challenges.find((c) => c.kind === 'do')?.scenarioId).not.toBe('term-02-parent-a');
  });

  it('lists lesson katas first, then modules without a lesson', () => {
    const ids = katasFor('windows-cmd').map((k) => k.id);
    expect(ids[0]).toBe('terminal-02-navigate');
    expect(ids).toContain('terminal-11-grep');
    expect(ids).toContain('module-05');
    expect(ids).not.toContain('module-02');
    expect(kataById('module-05', 'windows-cmd')?.title).toMatch(/Create, move, copy/);
  });

  it('single katas wrap one scenario; oneLine keeps the strip short', () => {
    const k = singleKata(getScenario('term-05-make-dir-b')!, 'macos-zsh');
    expect(k.challenges).toHaveLength(1);
    expect(k.challenges[0]?.answerRef).toBe('terminal.files.make-dir');
    expect(oneLine('One. Two three. ' + 'word '.repeat(30))).toBe('One. Two three.');
  });
});

describe('chaining rule', () => {
  it('keeps the session only with the same fixture and the start folder, unless the scenario asks for a reset', () => {
    const parent = getScenario('term-02-parent-a')!;
    const enter = getScenario('term-02-enter-a')!;
    const inDocs = createSession('linux-bash', parent.fixtureId, { cwd: homeRelative('linux-bash', '~/Documents') });
    expect(canChain(inDocs, parent, 'linux-bash')).toBe(true);
    expect(canChain(inDocs, enter, 'linux-bash')).toBe(false);
    const files = getScenario('term-05-copy-a')!;
    expect(files.chain).toBe('reset');
    expect(canChain(startScenario(files, 'linux-bash'), files, 'linux-bash')).toBe(false);
  });
});
