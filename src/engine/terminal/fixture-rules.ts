/**
 * Per-profile filesystem rules and the home-relative path translation. Kept apart from `fixtures.ts`
 * so that world helpers can use them without importing the fixture registry.
 */
import type { PathStyle, ShellProfileId } from './types.ts';

export interface ProfileFsRules {
  readonly style: PathStyle;
  readonly caseSensitive: boolean;
  readonly home: string;
}

export const PROFILE_FS: Readonly<Record<ShellProfileId, ProfileFsRules>> = {
  'linux-bash': { style: 'posix', caseSensitive: true, home: '/home/user' },
  'macos-zsh': { style: 'posix', caseSensitive: false, home: '/Users/user' },
  'windows-cmd': { style: 'windows', caseSensitive: false, home: 'C:\\Users\\user' },
  'windows-pwsh': { style: 'windows', caseSensitive: false, home: 'C:\\Users\\user' },
};

/**
 * Translate a home-relative path (`~`, `~/Documents`, `~/My notes`) into the profile's absolute notation.
 * Absolute paths (`/etc/hosts`, `C:\Windows`) are returned unchanged.
 */
export function homeRelative(profile: ShellProfileId, path: string): string {
  const rules = PROFILE_FS[profile];
  if (path === '~') return rules.home;
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path)) return path;
  const rest = path.startsWith('~/') ? path.slice(2) : path.startsWith('~') ? path.slice(1) : path;
  const segments = rest.split('/').filter((s) => s !== '');
  if (segments.length === 0) return rules.home;
  return rules.style === 'windows' ? `${rules.home}\\${segments.join('\\')}` : `${rules.home}/${segments.join('/')}`;
}
