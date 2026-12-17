/**
 * Shared identifiers and contracts used by every engine and by the UI.
 * Engines are pure TypeScript: no DOM, no React, no Date.now() — time is always an input.
 */

/** Seven curricula, each with its own progress record. */
export type TrackId = 'terminal' | 'keyboard' | 'trackpad' | 'infra' | 'soc' | 'python' | 'sql';

/** Visible destinations in the header. `input` hosts keyboard and trackpad; `code` hosts Python and SQL. */
export type DestinationId = 'terminal' | 'input' | 'code' | 'infra' | 'soc';

export const TRACKS: readonly TrackId[] = ['terminal', 'keyboard', 'trackpad', 'python', 'sql', 'infra', 'soc'];
export const DESTINATIONS: readonly DestinationId[] = ['terminal', 'input', 'code', 'infra', 'soc'];

export function destinationOf(track: TrackId): DestinationId {
  if (track === 'keyboard' || track === 'trackpad') return 'input';
  if (track === 'python' || track === 'sql') return 'code';
  return track;
}

/** Shell profiles: OS + shell + pinned utilities. */
export type ShellProfileId = 'linux-bash' | 'macos-zsh' | 'windows-pwsh' | 'windows-cmd';
export const SHELL_PROFILES: readonly ShellProfileId[] = ['linux-bash', 'macos-zsh', 'windows-pwsh', 'windows-cmd'];

/** Desktop profiles shared by the keyboard and trackpad tracks. */
export type DesktopProfileId = 'macos' | 'windows11' | 'gnome' | 'kde';
export const DESKTOP_PROFILES: readonly DesktopProfileId[] = ['macos', 'windows11', 'gnome', 'kde'];

/** Keyboard layouts the on-screen keyboard can render. */
export type KeyboardLayoutId = 'us-qwerty' | 'fr-azerty' | 'de-qwertz' | 'jis';

export type ProfileId = ShellProfileId | DesktopProfileId | 'infra-lab' | 'soc-lab' | 'python-lab' | 'sql-lab';

/** Module IDs: '01'…'30', 'K01'…'K08', 'G01'…'G08', 'P01'…'P08', 'Q01'…'Q08', 'I01'…'I12', 'S01'…'S12'. */
export type ModuleId = string;

/** Stable skill IDs, e.g. 'terminal.nav.parent'. Public, safe to put in URLs. */
export type SkillId = string;

/** Stable lesson IDs, e.g. 'terminal-01-navigate'. */
export type LessonId = string;

/** How an attempt was evidenced. Kept distinct in UI and in progress data. */
export type EvidenceMode = 'observed' | 'simulated' | 'self-report';

/** Practice mode of the current exercise. */
export type PracticeMode = 'guided' | 'independent' | 'free';

/** Coarse outcome stored per attempt. Never store what the learner typed. */
export type AttemptOutcome = 'success' | 'assisted' | 'missed';

/** Verification label shown in lesson details. */
export type VerificationStatus = 'simulated-verified' | 'partial-simulation' | 'demonstration' | 'unverified';

/** Date-only string (YYYY-MM-DD), local to the learner's clock. */
export type DateOnly = string;

/**
 * One semantic event produced by an engine step. Every view (terminal, tree,
 * desktop, rack, replay, grading) derives from the same ordered trace.
 */
export interface SemanticEvent {
  type: string;
  [key: string]: unknown;
}

/** Result shape every engine step returns. */
export interface StepResult<State, Event extends SemanticEvent = SemanticEvent> {
  state: State;
  events: readonly Event[];
}

/** A source reference attached to content. */
export interface SourceRef {
  title: string;
  url: string;
  claim: string;
  profiles?: readonly ProfileId[];
}

/** Result of grading an attempt against a skill. */
export interface GradeResult {
  skillId: SkillId;
  outcome: AttemptOutcome;
  /** Short explanation shown to the learner, in UI language. */
  explanation: string;
  /** Stable code for a recognised misconception, e.g. 'counted-rows-not-events'. */
  misconception?: string;
  /** Whether the requested method (not just the end state) was demonstrated. */
  methodDemonstrated?: boolean;
}
