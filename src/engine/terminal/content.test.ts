/**
 * Content validation: skills and lessons parse with the Zod schemas and every cross-reference resolves.
 */
import { describe, expect, it } from 'vitest';
import { lesson as lessonSchema, skillsFile as skillsFileSchema } from '../../content/schema.ts';
import grepLesson from '../../content/lessons/terminal-11-grep.json';
import navigateLesson from '../../content/lessons/terminal-02-navigate.json';
import keyboardSkills from '../../content/skills/keyboard.json';
import trackpadSkills from '../../content/skills/trackpad.json';
import infraSkills from '../../content/skills/infra.json';
import socSkills from '../../content/skills/soc.json';
import { SHELL_PROFILES } from '../shared/types.ts';
import { PROFILE_METADATA } from './profiles/index.ts';
import { SCENARIO_IDS, getScenario } from './scenarios.ts';

// The terminal track is split per command family: terminal.json (the twelve practised skills) plus
// terminal-<family>.json. Load every one of them.
const terminalFiles = import.meta.glob('../../content/skills/terminal*.json', { eager: true, import: 'default' }) as Record<string, unknown>;
const parsedFiles = Object.entries(terminalFiles).map(([path, data]) => ({ path, file: skillsFileSchema.parse(data) }));
const skills = { track: 'terminal' as const, skills: parsedFiles.flatMap((f) => f.file.skills) };
const terminalSkills = { skills: skills.skills };
const lessons = [lessonSchema.parse(navigateLesson), lessonSchema.parse(grepLesson)];
// `related` may point across tracks (e.g. exit ↔ the Ctrl+D shortcut), so check against the whole catalogue.
const skillIds = new Set(
  [terminalSkills, keyboardSkills, trackpadSkills, infraSkills, socSkills].flatMap((f) => (f as { skills: { id: string }[] }).skills.map((s) => s.id)),
);

describe('skills/terminal*.json', () => {
  it('is split into the core file plus one file per family, 137 skills in all', () => {
    const names = parsedFiles.map((f) => f.path.split('/').pop()).sort();
    expect(names).toEqual(['terminal-files.json', 'terminal-network.json', 'terminal-shell.json', 'terminal-system.json', 'terminal-text.json', 'terminal-tools.json', 'terminal.json']);
    expect(skills.skills.length).toBe(137);
    const core = parsedFiles.find((f) => f.path.endsWith('/terminal.json'));
    expect(core?.file.skills.length).toBe(12);
    const prefixes: Record<string, string[]> = {
      'terminal-files.json': ['files'],
      'terminal-text.json': ['read', 'text', 'search', 'data', 'objects', 'streams'],
      'terminal-shell.json': ['help', 'session', 'history', 'names', 'find', 'env', 'script'],
      'terminal-system.json': ['perms', 'proc', 'service', 'logs', 'disk', 'sys'],
      'terminal-network.json': ['net', 'http', 'ssh'],
      'terminal-tools.json': ['git', 'pkg', 'docker', 'archive', 'backup'],
    };
    for (const { path, file } of parsedFiles) {
      expect(file.track).toBe('terminal');
      const allowed = prefixes[path.split('/').pop() ?? ''];
      if (allowed) for (const s of file.skills) expect(allowed, `${s.id} in ${path}`).toContain(s.id.split('.')[1]);
    }
  });

  it('every files.* skill is playable: three review scenarios and a try scene per answer', () => {
    for (const skill of skills.skills.filter((s) => s.id.startsWith('terminal.files.'))) {
      expect(skill.reviewScenarios.length, skill.id).toBeGreaterThanOrEqual(3);
      for (const a of skill.answers) expect(a.tryScene, `${skill.id}/${a.profile}`).toBeDefined();
    }
  });

  it('validates against the schema and uses the terminal prefix', () => {
    expect(skills.track).toBe('terminal');
    for (const skill of skills.skills) {
      expect(skill.id).toMatch(/^terminal\.[a-z-]+\.[a-z-]+$/);
      expect(skill.track).toBe('terminal');
    }
    expect(new Set(skills.skills.map((s) => s.id)).size).toBe(skills.skills.length);
  });

  it('contains the twelve required skills, all marked fundamental', () => {
    for (const id of [
      'terminal.nav.where-am-i',
      'terminal.nav.list',
      'terminal.nav.parent',
      'terminal.nav.enter',
      'terminal.nav.relative-path',
      'terminal.nav.space-in-name',
      'terminal.nav.bare-cd',
      'terminal.history.recall',
      'terminal.read.file',
      'terminal.search.literal',
      'terminal.search.count',
      'terminal.search.ignore-case',
    ]) {
      expect(skillIds.has(id), id).toBe(true);
      expect(skills.skills.find((s) => s.id === id)?.fundamental).toBe(true);
    }
  });

  it("keeps the brief's French queries and English intents searchable", () => {
    const fr = (id: string) => skills.skills.find((s) => s.id === id)?.intents.fr ?? [];
    expect(fr('terminal.nav.parent')).toContain("remonter d'un dossier");
    expect(fr('terminal.nav.where-am-i')).toEqual(expect.arrayContaining(['je suis ou', 'je suis où']));
    expect(fr('terminal.history.recall')).toContain("retrouver la commande d'avant");
    const syntax = skills.skills.flatMap((s) => s.intents.syntax);
    for (const s of ['cd ..', 'pwd', 'Get-Location', 'dir', 'grep -c']) expect(syntax).toContain(s);
    const aliases = skills.skills.flatMap((s) => s.intents.aliases);
    for (const a of ['sl', 'gl', 'gci', 'chdir']) expect(aliases).toContain(a);
    for (const skill of skills.skills) expect(skill.intents.en.length).toBeGreaterThanOrEqual(3);
  });

  it('has one answer per shell profile, each with tokens, why, verification and at least one source', () => {
    for (const skill of skills.skills) {
      const profiles = skill.answers.map((a) => a.profile);
      expect(new Set(profiles), skill.id).toEqual(new Set(SHELL_PROFILES));
      for (const a of skill.answers) {
        expect(a.tokens?.length ?? 0, `${skill.id}/${a.profile}`).toBeGreaterThan(0);
        expect(a.why?.idea, `${skill.id}/${a.profile}`).toBeTruthy();
        expect(a.sources.length, `${skill.id}/${a.profile}`).toBeGreaterThan(0);
        for (const src of a.sources) expect(src.url).toMatch(/^https:\/\//);
      }
    }
  });

  it('never claims more verification than the engine does', () => {
    for (const skill of skills.skills) {
      for (const a of skill.answers) {
        if (a.verification === 'simulated-verified') expect(a.profile, `${skill.id}`).toBe('linux-bash');
      }
    }
    expect(PROFILE_METADATA['linux-bash'].commands.find((c) => c.name === 'cd')?.verification).toBe('simulated-verified');
  });

  it('the twelve practised skills stay playable with at least three review scenarios', () => {
    const practised = [
      'terminal.nav.where-am-i', 'terminal.nav.list', 'terminal.nav.parent', 'terminal.nav.enter',
      'terminal.nav.relative-path', 'terminal.nav.space-in-name', 'terminal.nav.bare-cd', 'terminal.history.recall',
      'terminal.read.file', 'terminal.search.literal', 'terminal.search.count', 'terminal.search.ignore-case',
    ];
    for (const id of practised) {
      const skill = skills.skills.find((s) => s.id === id);
      expect(skill?.reviewScenarios.length ?? 0, id).toBeGreaterThanOrEqual(3);
    }
  });

  it('every tryScene and reviewScenario points at an existing scenario on that profile', () => {
    for (const skill of skills.skills) {
      for (const a of skill.answers) {
        if (!a.tryScene) continue;
        const scenario = getScenario(a.tryScene.scenarioId);
        expect(scenario, `${skill.id}/${a.profile} → ${a.tryScene.scenarioId}`).toBeDefined();
        expect(scenario?.profiles, `${skill.id}/${a.profile}`).toContain(a.profile);
      }
      // Same rule as scripts/lib/content-checks.ts: reference-only skills have none; playable ones need at least 3.
      if (skill.reviewScenarios.length > 0) expect(skill.reviewScenarios.length, skill.id).toBeGreaterThanOrEqual(3);
      for (const r of skill.reviewScenarios) {
        expect(SCENARIO_IDS, `${skill.id} → ${r.scenarioId}`).toContain(r.scenarioId);
        expect(getScenario(r.scenarioId)?.skillId, `${skill.id} → ${r.scenarioId}`).toBe(skill.id);
      }
      for (const rel of skill.related) expect(skillIds.has(rel), `${skill.id} related ${rel}`).toBe(true);
    }
  });

  it('the Ritchie source is attributed to early Unix only', () => {
    for (const skill of skills.skills) {
      for (const a of skill.answers) {
        for (const src of a.sources) {
          if (/Ritchie/.test(src.title)) expect(src.claim).toMatch(/early Unix/i);
        }
        if (a.why?.origin && /Ritchie/.test(a.why.origin)) expect(a.why.origin).toMatch(/does not explain the spelling/);
      }
    }
  });
});

describe('lessons', () => {
  it('both lessons validate, cover all four profiles and reference existing skills and scenarios', () => {
    for (const l of lessons) {
      expect(l.track).toBe('terminal');
      expect(new Set(l.profiles)).toEqual(new Set(SHELL_PROFILES));
      for (const id of l.skillIds) expect(skillIds.has(id), `${l.id} skill ${id}`).toBe(true);
      for (const step of l.steps) {
        if (step.kind === 'act') expect(SCENARIO_IDS, `${l.id} act ${step.scenarioId}`).toContain(step.scenarioId);
        if (step.kind === 'independent') for (const id of step.scenarioIds) expect(SCENARIO_IDS, `${l.id} independent ${id}`).toContain(id);
        if (step.kind === 'decode') expect(skillIds.has(step.answerRef), `${l.id} decode ${step.answerRef}`).toBe(true);
        if (step.kind === 'predict') expect(step.choices.filter((c) => c.correct).length).toBe(1);
      }
    }
  });

  it('the navigation lesson follows the eight-step reference sequence', () => {
    const nav = lessons[0];
    expect(nav?.id).toBe('terminal-02-navigate');
    expect(nav?.steps.map((s) => s.kind)).toEqual(['problem', 'decode', 'predict', 'act', 'explain', 'explain', 'independent', 'compare']);
    const act = nav?.steps.find((s) => s.kind === 'act');
    expect(act && act.kind === 'act' ? getScenario(act.scenarioId)?.kind : undefined).toBe('reach-dir');
  });

  it('the grep lesson uses the six-line sample and the 2 / 3 counts', () => {
    const grep = lessons[1];
    expect(grep?.id).toBe('terminal-11-grep');
    const problem = grep?.steps.find((s) => s.kind === 'problem');
    expect(problem && problem.kind === 'problem' ? problem.text : '').toContain('ERROR écriture ERROR disque');
    const acts = grep?.steps.filter((s) => s.kind === 'act').map((s) => (s.kind === 'act' ? s.scenarioId : ''));
    expect(acts).toEqual(['term-11-literal-a', 'term-11-count-a', 'term-11-icase-a']);
  });
});
