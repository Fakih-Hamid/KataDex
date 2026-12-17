/**
 * Contracts between the app shell and each destination UI.
 * Destination UIs (src/app/terminal, input, infra, soc) implement these; the shell, the
 * search "Try it here" scene and the review session consume them.
 */
import type { AttemptOutcome, EvidenceMode, PracticeMode, ProfileId, SkillId, TrackId } from '@/engine/shared/types';

/** What an exercise reports when the learner finishes (or asks for a final grade). */
export interface AttemptReport {
  skillId: SkillId;
  track: TrackId;
  profile: ProfileId;
  variantId: string;
  evidence: EvidenceMode;
  outcome: AttemptOutcome;
  /** Learner-facing explanation of what happened (English). */
  explanation: string;
  misconception?: string;
  methodDemonstrated?: boolean;
}

/**
 * Every playable scene implements this component contract so it can be hosted by its
 * destination pane, by "Try it here" next to a reference answer, and by the review session.
 */
export interface ExerciseProps {
  scenarioId: string;
  mode: PracticeMode;
  /** Shell or desktop profile when the scenario supports several. */
  profile?: ProfileId;
  /** Called once per completed attempt. The host records it (review scheduler) unless mode === 'free'. */
  onResult: (report: AttemptReport) => void;
  /** Called the first time a hint, the model answer, or a reference lookup happens inside the active challenge. */
  onAssisted: () => void;
  /** Smaller layout for drawers and review sessions. */
  compact?: boolean;
  /** Bumps to force a fresh scene with the same scenario (new seed/variant where available). */
  resetNonce?: number;
}

/** A scene the shell asks a destination to open (from search or review). */
export interface SceneRequest {
  engine: TrackId;
  scenarioId: string;
  mode: PracticeMode;
  profile?: ProfileId;
  skillId?: SkillId;
  nonce: number;
}
