/**
 * Types shared by the keyboard and trackpad engines.
 * Pure data: no DOM, no React. The UI never passes a real KeyboardEvent object in here;
 * it copies the five fields of `KeyLike` out of the event inside the focused exercise.
 */
import type { DesktopProfileId, EvidenceMode, SemanticEvent, SourceRef, VerificationStatus } from '../shared/types.ts';

/**
 * Logical modifiers of a chord. `altgr` is a layout-level modifier (AltRight on ISO/AZERTY/QWERTZ).
 * `fn` is the Mac Fn/Globe key: browsers never report it, so it only comes from the on-screen keyboard
 * (macOS window tiling, Fill, Center and the Fn + E emoji shortcut are documented with Fn).
 */
export type Modifier = 'ctrl' | 'alt' | 'shift' | 'meta' | 'fn';

/** Physical modifier key codes (KeyboardEvent.code). */
export type ModifierCode =
  | 'ControlLeft'
  | 'ControlRight'
  | 'AltLeft'
  | 'AltRight'
  | 'ShiftLeft'
  | 'ShiftRight'
  | 'MetaLeft'
  | 'MetaRight';

/**
 * A normalised chord. `key` is the logical key name: a lowercase ASCII letter or digit for
 * character keys, or a KeyboardEvent-style name for positional keys ('ArrowLeft', 'Home', 'Backspace').
 * `code` is the physical position when known, used only to highlight the on-screen keyboard.
 */
export interface Chord {
  readonly key: string;
  readonly modifiers: readonly Modifier[];
  readonly code?: string;
}

/** The subset of KeyboardEvent the engine reads. */
export interface KeyLike {
  readonly key: string;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
}

/** Default / optional / remapped / unsupported / unknown, as required by the brief. */
export type BindingStatus = 'default' | 'optional' | 'remapped' | 'unsupported' | 'unknown';

/** Where the binding or gesture applies. */
export type AppContext = 'text-field' | 'editor' | 'file-manager' | 'terminal' | 'system' | 'browser';

/**
 * Metadata every shortcut and gesture record carries (brief: outcome, rationale, required focus,
 * application, applicable profile, configuration prerequisites, alternative, likely confusion,
 * source, verification status).
 */
export interface BindingMeta {
  readonly id: string;
  readonly profile: DesktopProfileId;
  /** Intended outcome, in English. */
  readonly outcome: string;
  /** Historical or ergonomic rationale when documented; omitted otherwise. */
  readonly rationale?: string;
  /** What must have keyboard/pointer focus for the binding to act. */
  readonly focusRequired: string;
  readonly app: AppContext;
  readonly status: BindingStatus;
  readonly verification: VerificationStatus;
  /** Where a learner checks or changes the binding on the host. Never changed by KataDex. */
  readonly settingsPath?: string;
  /** Another way to reach the same outcome (keyboard equivalent, menu, mouse). */
  readonly alternative?: string;
  /** Likely confusion, in English. */
  readonly confusion?: string;
  readonly sources: readonly SourceRef[];
}

/** Context of an attempt passed to `grade`. */
export interface GradeContext {
  readonly assisted: boolean;
  readonly evidence: EvidenceMode;
  /** Desktop profile the attempt ran on (world scenarios grade per profile). */
  readonly profile?: DesktopProfileId;
}

/** Narrowing helper used by both engines. */
export type EventOf<T extends SemanticEvent, K extends T['type']> = Extract<T, { type: K }>;
