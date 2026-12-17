/**
 * Small pieces shared by the keyboard and trackpad exercises: result rendering, mode notes,
 * the step/trace list and the profile resolver.
 */
import type { ReactNode } from 'react';
import type { InputGradeResult } from '@/engine/input';
import { DESKTOP_PROFILES, type DesktopProfileId, type EvidenceMode, type PracticeMode, type ProfileId } from '@/engine/shared/types';
import { t } from '@/content/ui/strings.en';
import { Panel } from '../common/Panel';
import styles from './Input.module.css';

export function isDesktopProfile(p: string | undefined): p is DesktopProfileId {
  return p !== undefined && (DESKTOP_PROFILES as readonly string[]).includes(p);
}

/** The desktop profile an exercise runs on: requested → preference → first supported. */
export function resolveDesktopProfile(requested: ProfileId | undefined, preferred: DesktopProfileId, supported: readonly DesktopProfileId[]): DesktopProfileId {
  if (isDesktopProfile(requested) && supported.includes(requested)) return requested;
  if (supported.includes(preferred)) return preferred;
  return supported[0] ?? preferred;
}

export function evidenceLabelOf(e: EvidenceMode): string {
  switch (e) {
    case 'observed':
      return t.evidenceObserved;
    case 'simulated':
      return t.evidenceSimulated;
    case 'self-report':
      return t.evidenceSelfReport;
  }
}

export function modeNote(mode: PracticeMode): string {
  switch (mode) {
    case 'guided':
      return t.inModeGuided;
    case 'independent':
      return t.inModeIndependent;
    case 'free':
      return t.inModeFree;
  }
}

export function outcomeLabel(outcome: InputGradeResult['outcome']): string {
  switch (outcome) {
    case 'success':
      return t.inResultSuccess;
    case 'assisted':
      return t.inResultAssisted;
    case 'missed':
      return t.inResultMissed;
  }
}

/** Learner-facing text used for the live region when a result is submitted. */
export function resultAnnouncement(r: InputGradeResult): string {
  return `${outcomeLabel(r.outcome)}. ${r.methodDemonstrated ? t.inMethodYes : t.inMethodNo}; ${r.resultAchieved ? t.inEndStateYes : t.inEndStateNo}. ${r.explanation}`;
}

export function ResultPanel({ result, evidence }: { result: InputGradeResult; evidence: EvidenceMode }) {
  const tone = result.outcome === 'missed' ? 'warning' : 'success';
  return (
    <Panel tone={tone} title={`${t.whatHappened}: ${outcomeLabel(result.outcome)}`}>
      <p className={styles.resultLine}>
        <span className={styles.tag}>{result.methodDemonstrated ? '✓ ' : '✗ '}{result.methodDemonstrated ? t.inMethodYes : t.inMethodNo}</span>{' '}
        <span className={styles.tag}>{result.resultAchieved ? '✓ ' : '✗ '}{result.resultAchieved ? t.inEndStateYes : t.inEndStateNo}</span>{' '}
        <span className={styles.tag}>{t.inEvidence}: {evidenceLabelOf(evidence)}</span>
      </p>
      <p>{result.explanation}</p>
    </Panel>
  );
}

export function SuccessBanner({ show, children }: { show: boolean; children: ReactNode }) {
  if (!show) return null;
  return (
    <div className={styles.banner} role="presentation">
      <span aria-hidden="true">✓</span> {children}
    </div>
  );
}

/** One short line of feedback above the controls. */
export function FeedbackLine({ text }: { text: string }) {
  return (
    <p className={styles.feedback} aria-hidden="true">
      {text}
    </p>
  );
}

/** Ordered list of the steps taken (derived from the trace, one line per step). */
export function StepList({ lines }: { lines: readonly string[] }) {
  return (
    <details className={styles.traceBox}>
      <summary>
        {t.inStepsTaken} ({lines.length})
      </summary>
      {lines.length === 0 ? (
        <p className={styles.muted}>{t.inTraceEmpty}</p>
      ) : (
        <ol className={styles.traceList}>
          {lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ol>
      )}
    </details>
  );
}
