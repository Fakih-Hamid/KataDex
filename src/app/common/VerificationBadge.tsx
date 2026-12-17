import type { VerificationStatus } from '@/engine/shared/types';
import { t } from '@/content/ui/strings.en';
import styles from './VerificationBadge.module.css';

const LABEL: Record<VerificationStatus, string> = {
  'simulated-verified': t.verSimulatedVerified,
  'partial-simulation': t.verPartial,
  demonstration: t.verDemo,
  unverified: t.verUnverified,
};

const SHORT: Record<VerificationStatus, string> = {
  'simulated-verified': t.verShortVerified,
  'partial-simulation': t.verShortPartial,
  demonstration: t.verShortDocumented,
  unverified: t.verShortUnverified,
};

/** Verification label. `compact` shows one word; the full label stays in the tooltip and accessible name. */
export function VerificationBadge({ status, compact = false }: { status: VerificationStatus; compact?: boolean }) {
  return (
    <span
      className={`${styles.badge} ${compact ? styles.compact : ''} ${styles[status] ?? ''}`}
      title={`${t.refVerification}: ${LABEL[status]}`}
      aria-label={compact ? `${t.refVerification}: ${LABEL[status]}` : undefined}
    >
      {compact ? SHORT[status] : LABEL[status]}
    </span>
  );
}
