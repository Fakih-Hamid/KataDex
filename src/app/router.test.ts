import { describe, expect, it } from 'vitest';
import { parseRoute, routeToPath } from './router';

describe('router', () => {
  it('parses destinations and public ids only', () => {
    expect(parseRoute('#/terminal/linux-bash/lesson/terminal-02-navigate')).toEqual({
      kind: 'terminal',
      profile: 'linux-bash',
      lessonId: 'terminal-02-navigate',
    });
    expect(parseRoute('#/input/trackpad/macos')).toEqual({ kind: 'input', device: 'trackpad', profile: 'macos' });
    expect(parseRoute('#/infra/mission/infra-i10-file-01')).toEqual({ kind: 'infra', view: 'mission', id: 'infra-i10-file-01' });
    expect(parseRoute('#/soc/soc-01/decide')).toEqual({ kind: 'soc', caseId: 'soc-01', activity: 'decide' });
    expect(parseRoute('#/skill/terminal.nav.parent/windows-cmd')).toEqual({
      kind: 'skill',
      skillId: 'terminal.nav.parent',
      profile: 'windows-cmd',
    });
    expect(parseRoute('')).toEqual({ kind: 'home' });
    expect(parseRoute('#/nope')).toEqual({ kind: 'notfound', path: '/nope' });
  });
  it('drops unsafe segments such as free text', () => {
    expect(parseRoute('#/terminal/<script>')).toEqual({ kind: 'terminal' });
    expect(parseRoute('#/terminal/windows-pwsh/lesson/rm%20-rf')).toEqual({ kind: 'terminal', profile: 'windows-pwsh' });
  });
  it('round-trips', () => {
    const r = parseRoute('#/input/keyboard/windows11/keyboard-k02-select');
    expect(parseRoute('#' + routeToPath(r))).toEqual(r);
  });
});

describe('kata routes for infra and SOC', () => {
  it('round-trips an infra kata and a SOC kata', () => {
    expect(parseRoute('#/infra/kata/I06')).toEqual({ kind: 'infra', kata: 'I06' });
    expect(parseRoute('#/soc/kata/S02')).toEqual({ kind: 'soc', kata: 'S02' });
    expect(routeToPath({ kind: 'infra', kata: 'I08' })).toBe('/infra/kata/I08');
    expect(routeToPath({ kind: 'soc', kata: 'S07' })).toBe('/soc/kata/S07');
  });
});
