import { describe, expect, it } from 'vitest';
import { lesson, skillsFile } from '../../content/schema.ts';
import keyboardSkills from '../../content/skills/keyboard.json';
import trackpadSkills from '../../content/skills/trackpad.json';
import k02Lesson from '../../content/lessons/keyboard-k02-select.json';
import g01Lesson from '../../content/lessons/trackpad-g01-overview.json';
import { findScenario, isWorldScenario } from './scenarios.ts';

describe('input content validates against the Zod schemas', () => {
  const kb = skillsFile.parse(keyboardSkills);
  const tp = skillsFile.parse(trackpadSkills);

  it('skills files parse and use the right prefixes', () => {
    expect(kb.track).toBe('keyboard');
    expect(tp.track).toBe('trackpad');
    for (const s of kb.skills) expect(s.id).toMatch(/^keyboard\./);
    for (const s of tp.skills) expect(s.id).toMatch(/^trackpad\./);
    const ids = [...kb.skills, ...tp.skills].map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(['keyboard.select.word-back', 'keyboard.move.word', 'keyboard.clipboard.copy-vs-interrupt', 'keyboard.code.command-palette', 'keyboard.code.add-next-occurrence', 'keyboard.devtools.open', 'keyboard.vim.quit-discard', 'keyboard.tmux.detach-attach', 'trackpad.windows.overview', 'trackpad.workspace.switch', 'trackpad.windows.app-expose', 'trackpad.windows.show-desktop', 'trackpad.windows.recover-offscreen', 'trackpad.windows.switch-apps-swipe', 'trackpad.windows.notification-centre']));
  });

  it("the brief's French queries are present", () => {
    const fr = (id: string) => [...kb.skills, ...tp.skills].find((s) => s.id === id)!.intents.fr;
    expect(fr('keyboard.select.word-back')).toContain('selectionner le mot precedent');
    expect(fr('trackpad.windows.overview')).toContain('voir toutes mes fenetres');
    expect(fr('trackpad.workspace.switch')).toContain('changer de bureau');
  });

  it('every answer covers each desktop profile, with verification and sources; KDE overview gesture is explicitly unsupported and has a keyboard alternative', () => {
    for (const s of [...kb.skills, ...tp.skills]) {
      const profiles = new Set(s.answers.map((a) => a.profile));
      expect([...profiles].sort(), s.id).toEqual(['gnome', 'kde', 'macos', 'windows11']);
      for (const a of s.answers) expect(a.sources.length, `${s.id} ${a.profile}`).toBeGreaterThan(0);
    }
    const overview = tp.skills.find((s) => s.id === 'trackpad.windows.overview')!;
    const kde = overview.answers.filter((a) => a.profile === 'kde');
    expect(kde.some((a) => a.unsupported !== undefined)).toBe(true);
    expect(kde.length).toBe(2);
    expect(overview.answers.filter((a) => a.profile === 'macos').map((a) => a.answer)).toContain('Control + ↑');
  });

  it('every tryScene and reviewScenario points to an existing scenario of the right engine', () => {
    for (const s of [...kb.skills, ...tp.skills]) {
      for (const a of s.answers) if (a.tryScene) expect(findScenario(a.tryScene.scenarioId)?.kind, `${s.id}`).toBe(a.tryScene.engine);
      for (const r of s.reviewScenarios) {
        const sc = findScenario(r.scenarioId);
        expect(sc?.kind, `${s.id} ${r.scenarioId}`).toBe(r.engine);
        expect(sc?.evidence, `${s.id} ${r.scenarioId}`).toContain(r.evidence);
      }
    }
  });

  it('fundamentals are marked (copy vs interrupt, history search, command palette, vim quit, overview, workspace switch)', () => {
    const fundamental = (id: string) => [...kb.skills, ...tp.skills].find((s) => s.id === id)!.fundamental;
    for (const id of ['keyboard.select.word-back', 'keyboard.clipboard.copy-vs-interrupt','keyboard.code.command-palette', 'keyboard.vim.quit-discard', 'trackpad.windows.overview', 'trackpad.workspace.switch']) expect(fundamental(id), id).toBe(true);
    expect(fundamental('keyboard.code.peek-definition')).toBe(false);
  });

  it('lessons parse, follow the step sequence and reference existing skills and scenarios', () => {
    const skillIds = new Set([...kb.skills, ...tp.skills].map((s) => s.id));
    for (const raw of [k02Lesson, g01Lesson]) {
      const l = lesson.parse(raw);
      expect(l.steps.map((s) => s.kind)).toEqual(['problem', 'decode', 'predict', 'act', 'explain', 'independent', 'compare']);
      for (const id of l.skillIds) expect(skillIds.has(id), id).toBe(true);
      for (const step of l.steps) {
        if (step.kind === 'act') expect(findScenario(step.scenarioId)).toBeDefined();
        if (step.kind === 'independent') for (const id of step.scenarioIds) expect(findScenario(id)).toBeDefined();
        if (step.kind === 'decode') expect(skillIds.has(step.answerRef)).toBe(true);
        if (step.kind === 'predict') expect(step.choices.filter((c) => c.correct)).toHaveLength(1);
      }
    }
  });

  it('every keyboard and trackpad skill is playable: at least 3 review scenarios that exist on the right engine and exercise the skill', () => {
    for (const s of [...kb.skills, ...tp.skills]) {
      expect(s.reviewScenarios.length, s.id).toBeGreaterThanOrEqual(3);
      const own = s.reviewScenarios.map((r) => findScenario(r.scenarioId)).filter((x) => x !== undefined && x.skillId === s.id);
      expect(own.length, `${s.id} scenarios exercising the skill`).toBeGreaterThanOrEqual(3);
    }
  });

  it('every supported answer has a tryScene playable on that profile; unsupported answers say why', () => {
    for (const s of [...kb.skills, ...tp.skills]) {
      for (const a of s.answers) {
        if (a.unsupported !== undefined) {
          // An unsupported gesture may still point to the scene of its keyboard route (KDE overview).
          if (a.tryScene !== undefined) expect(findScenario(a.tryScene.scenarioId)?.profiles, `${s.id} ${a.profile}`).toContain(a.profile);
          expect(a.unsupported.length, `${s.id} ${a.profile}`).toBeGreaterThan(10);
          continue;
        }
        expect(a.tryScene, `${s.id} ${a.profile}`).toBeDefined();
        const sc = findScenario(a.tryScene!.scenarioId);
        expect(sc?.profiles, `${s.id} ${a.profile}`).toContain(a.profile);
      }
    }
  });

  it('world scenarios carry a one-line task and a common confusion on every declared profile', () => {
    for (const s of [...kb.skills, ...tp.skills]) {
      for (const r of s.reviewScenarios) {
        const sc = findScenario(r.scenarioId);
        if (sc === undefined || !isWorldScenario(sc)) continue;
        for (const p of sc.profiles) {
          const task = typeof sc.instruction === 'function' ? sc.instruction(p) : sc.instruction;
          const conf = typeof sc.confusion === 'function' ? sc.confusion(p) : sc.confusion;
          expect(task.length, `${sc.id} ${p}`).toBeLessThan(110);
          expect(task.includes('\n'), sc.id).toBe(false);
          expect(conf.length, `${sc.id} ${p}`).toBeGreaterThan(5);
        }
      }
    }
  });
});
