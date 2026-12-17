/**
 * Learner-facing labels for profiles and the deterministic profile order used
 * when a result applies to several profiles.
 */
import type { DestinationId, ProfileId, TrackId } from '../shared/types.ts';
import { destinationOf } from '../shared/types.ts';

export const PROFILE_LABELS: Readonly<Record<ProfileId, string>> = {
  'linux-bash': 'Bash',
  'macos-zsh': 'zsh',
  'windows-pwsh': 'PowerShell 7',
  'windows-cmd': 'cmd.exe',
  macos: 'macOS',
  windows11: 'Windows 11',
  gnome: 'GNOME',
  kde: 'KDE Plasma',
  'infra-lab': 'Infrastructure lab',
  'soc-lab': 'SOC lab',
  'python-lab': 'Python lab',
  'sql-lab': 'SQL lab',
};

/** Stable order: shells, desktops, labs. Used for tie-breaks and default labels. */
export const PROFILE_ORDER: readonly ProfileId[] = [
  'linux-bash',
  'macos-zsh',
  'windows-pwsh',
  'windows-cmd',
  'macos',
  'windows11',
  'gnome',
  'kde',
  'python-lab',
  'sql-lab',
  'infra-lab',
  'soc-lab',
];

export function profileLabel(profile: ProfileId): string {
  return PROFILE_LABELS[profile];
}

export function profileRank(profile: ProfileId): number {
  const i = PROFILE_ORDER.indexOf(profile);
  return i === -1 ? PROFILE_ORDER.length : i;
}

/** Which destination a profile belongs to (shells → terminal, desktops → input, labs → their track). */
export function destinationOfProfile(profile: ProfileId): DestinationId {
  switch (profile) {
    case 'linux-bash':
    case 'macos-zsh':
    case 'windows-pwsh':
    case 'windows-cmd':
      return 'terminal';
    case 'macos':
    case 'windows11':
    case 'gnome':
    case 'kde':
      return 'input';
    case 'infra-lab':
      return 'infra';
    case 'soc-lab':
      return 'soc';
    case 'python-lab':
    case 'sql-lab':
      return 'code';
  }
}

export function destinationOfTrack(track: TrackId): DestinationId {
  return destinationOf(track);
}
