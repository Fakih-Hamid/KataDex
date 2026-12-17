import { describe, expect, it } from 'vitest';
import { checkContent, formatReport } from '../scripts/lib/content-checks.ts';
import { deriveCoverage, renderCoverageMarkdown, trackOfTestFile } from '../scripts/lib/coverage.ts';
// @ts-expect-error plain ESM module without type declarations
import { buildMatchers, devPathSegments, scanText } from '../scripts/lib/privacy-patterns.mjs';
import manifestJson from '../src/content/manifest/manifest.json';
import { FIXTURE_SKILLS } from '../src/engine/search/search.fixture.ts';
import type { Skill } from '../src/content/schema.ts';

const manifestFile = { path: 'src/content/manifest/manifest.json', data: manifestJson };
const byTrack = (track: Skill['track']) => ({ track, skills: FIXTURE_SKILLS.filter((s) => s.track === track) });
const skillFiles = (['terminal', 'keyboard', 'trackpad', 'infra', 'soc'] as const).map((t) => ({ path: `src/content/skills/${t}.json`, data: byTrack(t) }));

describe('check-content core', () => {
  it('accepts the fixture skill set with only warnings', () => {
    const r = checkContent({ manifest: manifestFile, skillFiles, lessonFiles: [] });
    expect(r.errors).toEqual([]);
    expect(r.skills).toHaveLength(FIXTURE_SKILLS.length);
    // Duplicate "revenir en arrière" across skills is a warning, not an error; missing profiles too.
    expect(r.warnings.some((w) => w.message.includes('revenir en arri'))).toBe(true);
    expect(r.warnings.some((w) => w.message.includes('trackpad.history.back') && w.message.includes('gnome'))).toBe(true);
    expect(formatReport(r)).toContain('0 error(s)');
  });
  it('tolerates missing skill files with a warning and reports a missing manifest as an error', () => {
    const none = checkContent({ manifest: manifestFile, skillFiles: [], lessonFiles: [] });
    expect(none.errors).toEqual([]);
    expect(none.warnings.some((w) => w.message.includes('no skill files'))).toBe(true);
    const noManifest = checkContent({ manifest: null, skillFiles, lessonFiles: [] });
    expect(noManifest.errors.some((e) => e.message.includes('manifest is missing'))).toBe(true);
  });
  it('flags duplicate ids, malformed ids, unknown modules, unknown related, too few scenarios, missing sources, bad urls', () => {
    const bad: Skill = {
      ...FIXTURE_SKILLS[0]!,
      id: 'terminal.nav.parent',
      moduleIds: ['99'],
      related: ['terminal.nope.missing'],
      reviewScenarios: [{ engine: 'terminal', scenarioId: 'x', evidence: 'simulated' }],
      answers: [
        { profile: 'linux-bash', answer: 'cd ..', effect: 'e', verification: 'simulated-verified', sources: [] },
        { profile: 'macos-zsh', answer: 'cd ..', effect: 'e', verification: 'demonstration', sources: [{ title: 't', url: 'https://example.com/x', claim: 'c' }] },
      ],
    };
    const malformed: Skill = { ...FIXTURE_SKILLS[1]!, id: 'keyboard.wrong-track' };
    const r = checkContent({ manifest: manifestFile, skillFiles: [{ path: 'src/content/skills/terminal.json', data: { track: 'terminal', skills: [FIXTURE_SKILLS[0]!, bad, malformed] } }], lessonFiles: [] });
    const messages = r.errors.map((e) => e.message).join('\n');
    expect(messages).toContain('duplicate skill id terminal.nav.parent');
    expect(messages).toContain('unknown module 99');
    expect(messages).toContain('unknown skill terminal.nope.missing');
    expect(messages).toContain('review scenario(s); playable skills need at least 3');
    expect(messages).toContain('has no source');
    expect(messages).toContain('not of the form track.area.name');
    expect(r.warnings.map((w) => w.message).join('\n')).toContain('no answer or explicit "unsupported" for: windows-pwsh, windows-cmd');
  });
  it('validates lessons against skills and modules', () => {
    const lesson = {
      id: 'terminal-02-navigate',
      track: 'terminal',
      moduleId: '02',
      skillIds: ['terminal.nav.parent', 'terminal.nav.ghost'],
      title: 'Navigate',
      profiles: ['linux-bash'],
      steps: [
        { kind: 'problem', text: 'p' },
        { kind: 'predict', question: 'q', choices: [{ id: 'a', label: 'a', correct: false, feedback: 'f' }, { id: 'b', label: 'b', correct: false, feedback: 'f' }] },
        { kind: 'explain', title: 't', text: 'x', sources: [{ title: 's', url: 'ftp://example.com/x', claim: 'c' }] },
      ],
    };
    const r = checkContent({ manifest: manifestFile, skillFiles, lessonFiles: [{ path: 'src/content/lessons/terminal-02-navigate.json', data: lesson }] });
    const messages = r.errors.map((e) => e.message).join('\n');
    expect(messages).toContain('unknown skill terminal.nav.ghost');
    expect(messages).toContain('no correct choice');
    expect(messages).toContain('broken source url');
    const broken = checkContent({ manifest: manifestFile, skillFiles, lessonFiles: [{ path: 'x.json', data: { ...lesson, steps: [] } }] });
    expect(broken.errors.map((e) => e.message).join('\n')).toContain('does not match the schema');
  });
});

describe('coverage core', () => {
  it('derives statuses from skills and renders a table per track with the derivation line', () => {
    const manifest = checkContent({ manifest: manifestFile, skillFiles: [], lessonFiles: [] }).manifest!;
    const report = deriveCoverage(manifest, FIXTURE_SKILLS, ['src/engine/terminal/shell.test.ts', 'src/engine/soc/case.test.ts']);
    expect(report.totalModules).toBe(82);
    const terminal = report.tracks.find((t) => t.track === 'terminal')!;
    expect(terminal.modules.find((m) => m.id === '02')?.status).toBe('playable');
    expect(terminal.modules.find((m) => m.id === '03')?.status).toBe('reference-checked');
    expect(terminal.modules.find((m) => m.id === '05')?.status).toBe('planned');
    expect(report.tracks.find((t) => t.track === 'trackpad')!.modules.find((m) => m.id === 'G01')?.status).toBe('implemented');
    expect(terminal.testFiles).toEqual(['src/engine/terminal/shell.test.ts']);
    expect(report.tracks.find((t) => t.track === 'keyboard')!.testFiles).toEqual([]);
    const sum = Object.values(report.overall).reduce((a, b) => a + b, 0);
    expect(sum).toBe(82);
    const md = renderCoverageMarkdown(report);
    expect(md).toContain('Status is derived from content and tests, never from screenshots or labels.');
    expect(md).toContain('## Terminal');
    expect(md).toContain('| 02 | Find your way around folders | playable |');
    expect(md).toContain('**SOC totals:**');
  });
  it('maps engine test paths to tracks', () => {
    expect(trackOfTestFile('src/engine/input/keyboard/editor.test.ts')).toBe('keyboard');
    expect(trackOfTestFile('src/engine/input/trackpad/gestures.test.ts')).toBe('trackpad');
    expect(trackOfTestFile('src/engine/infra/graph.test.ts')).toBe('infra');
    expect(trackOfTestFile('src/engine/search/search.test.ts')).toBeNull();
  });
});

describe('privacy patterns', () => {
  // Test strings are assembled at runtime so this file never contains a flagged literal.
  const j = (...parts: string[]) => parts.join('');
  const matchers = buildMatchers({ devSegments: ['examplesegment', 'Two Words'] });
  const categories = (text: string) => scanText(text, matchers).map((f: { category: string }) => f.category);

  it('allows the fixture identities', () => {
    expect(categories('user@lab on host lab.example, home /home/user and /Users/user and C:\\Users\\user')).toEqual([]);
    expect(categories('contact user@lab.example or ops@example.org')).toEqual([]);
    expect(categories('addresses 192.0.2.10, 198.51.100.7 and 203.0.113.9 are documentation ranges')).toEqual([]);
    expect(categories('settings.local.json is a config file; *.local in .gitignore')).toEqual([]);
  });
  it('flags local user paths that are not the fixture account', () => {
    expect(categories(j('/Users/', 'someone', '/Documents'))).toEqual(['local-user-path']);
    expect(categories(j('/home/', 'someone'))).toEqual(['local-user-path']);
    expect(categories(j('C:\\Users\\', 'someone', '\\Desktop'))).toEqual(['local-user-path']);
    expect(categories(j('cd ', '/home/', 'someone'))).toEqual(['local-user-path']);
  });
  it('does not flag relative source paths that contain a home folder', () => {
    expect(categories(j("import { HomeView } from './", "home/HomeView';"))).toEqual([]);
    expect(categories(j("from '../", "home/x'"))).toEqual([]);
  });
  it('flags emails outside the example domains, local hostnames and private IPs', () => {
    expect(categories(j('mail ', 'someone', '@', 'corp.example-not', '.com'))).toEqual(['email']);
    expect(categories(j('nas', '.local'))).toEqual(['local-hostname']);
    expect(categories(j('printer', '.lan'))).toEqual(['local-hostname']);
    expect(categories(j('"nas', '.home"'))).toEqual(['local-hostname']);
    expect(categories('return vfs.home;')).toEqual([]);
    expect(categories(j('10.', '0.0.5'))).toEqual(['private-ip']);
    expect(categories(j('172.', '16.4.1'))).toEqual(['private-ip']);
    expect(categories(j('192.', '168.1.20'))).toEqual(['private-ip']);
  });
  it('flags token shapes, cloud-sync folders and git identities', () => {
    expect(categories(j('ghp_', 'a'.repeat(30)))).toEqual(['secret-token']);
    expect(categories(j('AKIA', 'ABCDEFGHIJKLMNOP'))).toEqual(['secret-token']);
    expect(categories(j('-----', 'BEGIN RSA PRIVATE KEY-----'))).toEqual(['secret-token']);
    expect(categories(j('xoxb', '-123-abc'))).toEqual(['secret-token']);
    expect(categories(j('~/Drop', 'box/notes'))).toEqual(['cloud-sync-folder']);
    expect(categories(j('Co-', 'Authored-', 'By: Someone <user@lab.example>'))).toEqual(['git-identity']);
    expect(categories(j('Auth', 'or: Someone'))).toEqual(['git-identity']);
  });
  it('flags components of the development path derived at runtime, never generic ones', () => {
    expect(categories('see examplesegment here')).toEqual(['dev-path-component']);
    expect(categories('under Two Words there')).toEqual(['dev-path-component']);
    expect(categories('examplesegmentation is a different word')).toEqual([]);
    const segs = devPathSegments({ cwd: j('/Users/', 'someone', '/Cloud Sync/Uni Folder/KataDex'), homedir: j('/Users/', 'someone'), username: 'someone', repoName: 'KataDex' });
    expect(segs).toEqual(['someone', 'Cloud Sync', 'Uni Folder']);
  });
  it('reports line numbers and one entry per category per line', () => {
    const text = ['clean line', j('/Users/', 'someone', ' and /Users/', 'other'), 'clean'].join('\n');
    expect(scanText(text, matchers)).toEqual([{ line: 2, category: 'local-user-path' }]);
  });
});
