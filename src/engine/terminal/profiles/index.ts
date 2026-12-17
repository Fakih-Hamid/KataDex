import { registerProfiles } from '../hooks.ts';
import type { ProfileMeta, ShellProfileId } from '../types.ts';
import { linuxBash } from './linux-bash.ts';
import { macosZsh } from './macos-zsh.ts';
import type { ProfileDef } from './profile.ts';
import { windowsCmd } from './windows-cmd.ts';
import { windowsPwsh } from './windows-pwsh.ts';

export type { CommandDef, ProfileDef } from './profile.ts';

export const PROFILES: Readonly<Record<ShellProfileId, ProfileDef>> = {
  'linux-bash': linuxBash,
  'macos-zsh': macosZsh,
  'windows-cmd': windowsCmd,
  'windows-pwsh': windowsPwsh,
};

export function getProfile(id: ShellProfileId): ProfileDef {
  return PROFILES[id];
}

// Families reach the profiles through this late-bound link (they cannot import this module: cycle).
registerProfiles(getProfile);

export const PROFILE_METADATA: Readonly<Record<ShellProfileId, ProfileMeta>> = {
  'linux-bash': linuxBash.meta,
  'macos-zsh': macosZsh.meta,
  'windows-cmd': windowsCmd.meta,
  'windows-pwsh': windowsPwsh.meta,
};
