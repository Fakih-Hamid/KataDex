import { describe, expect, it } from 'vitest';
import { manifest as manifestSchema } from '../schema.ts';
import manifestJson from './manifest.json';
import { manifest, moduleById, modulesByTrack, skillsForModule, terminalLevels } from './index.ts';

describe('curriculum manifest', () => {
  it('validates against the Zod schema with exactly 82 modules', () => {
    const parsed = manifestSchema.safeParse(manifestJson);
    expect(parsed.success, parsed.success ? '' : parsed.error.message).toBe(true);
    expect(manifest.modules).toHaveLength(82);
    expect(manifest.version).toBe(1);
  });
  it('has the module counts per track and unique ids', () => {
    expect(modulesByTrack('terminal')).toHaveLength(30);
    expect(modulesByTrack('keyboard')).toHaveLength(10);
    expect(modulesByTrack('trackpad')).toHaveLength(2);
    expect(modulesByTrack('python')).toHaveLength(8);
    expect(modulesByTrack('sql')).toHaveLength(8);
    expect(modulesByTrack('infra')).toHaveLength(12);
    expect(modulesByTrack('soc')).toHaveLength(12);
    expect(new Set(manifest.modules.map((m) => m.id)).size).toBe(82);
    expect(modulesByTrack('terminal').map((m) => m.id)).toEqual(Array.from({ length: 30 }, (_, i) => String(i + 1).padStart(2, '0')));
    expect(modulesByTrack('keyboard').map((m) => m.id)[0]).toBe('K01');
    expect(modulesByTrack('soc').map((m) => m.id)[11]).toBe('S12');
  });
  it('uses six English terminal levels', () => {
    expect(terminalLevels()).toEqual([
      'Level 1 · Getting started',
      'Level 2 · Understanding what the shell interprets',
      'Level 3 · Transforming data',
      'Level 4 · Administering and diagnosing',
      'Level 5 · Automating reliably',
      'Level 6 · Solving a new problem',
    ]);
    for (const m of modulesByTrack('terminal')) expect(m.commands, m.id).toBeDefined();
    for (const m of manifest.modules.filter((x) => x.track !== 'terminal')) expect(m.commands, m.id).toBeUndefined();
  });
  it('keeps the exact command lists from the brief for a few spot checks', () => {
    expect(moduleById('02')?.commands?.U).toEqual(['pwd', 'ls', 'cd', 'pushd', 'popd', 'dirs']);
    expect(moduleById('02')?.commands?.P).toContain('Get-Location');
    expect(moduleById('11')?.commands).toEqual({ U: ['grep'], B: [], Z: [], L: [], M: [], C: ['find', 'findstr'], P: ['Select-String'], X: ['rg'] });
    // The schema's platform record is exhaustive: keys the brief does not list carry an empty array.
    for (const m of modulesByTrack('terminal')) expect(Object.keys(m.commands ?? {}).sort()).toEqual(['B', 'C', 'L', 'M', 'P', 'U', 'X', 'Z']);
    expect(moduleById('14')?.commands?.P).toHaveLength(9);
    expect(moduleById('25')?.commands?.X).toHaveLength(17);
    expect(moduleById('I09')?.task).toContain('FILE-01');
    expect(moduleById('S12')?.title).toBe('Hand over to the next shift');
  });
  it('derives skill links from skill.moduleIds (manifest skillIds stay empty)', () => {
    expect(manifest.modules.every((m) => m.skillIds.length === 0)).toBe(true);
    const skills = [
      { id: 'terminal.nav.parent', moduleIds: ['02'] },
      { id: 'terminal.search.grep-literal', moduleIds: ['11', '30'] },
    ] as unknown as Parameters<typeof skillsForModule>[1];
    expect(skillsForModule('02', skills).map((s) => s.id)).toEqual(['terminal.nav.parent']);
    expect(skillsForModule('30', skills).map((s) => s.id)).toEqual(['terminal.search.grep-literal']);
    expect(skillsForModule('K01', skills)).toEqual([]);
  });
});
