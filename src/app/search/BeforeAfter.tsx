import type { ReferenceAnswer } from '@/content/schema';
import { t } from '@/content/ui/strings.en';
import styles from './BeforeAfter.module.css';

/** Compact before/after visual. Text-based so it reads without colour or motion. */
export function BeforeAfter({ value }: { value: NonNullable<ReferenceAnswer['beforeAfter']> }) {
  return (
    <div className={styles.row} data-kind={value.kind}>
      <div className={styles.cell}>
        <div className={styles.label}>{t.refBefore}</div>
        <pre className={styles.pre}>{value.before}</pre>
      </div>
      <div className={styles.arrow} aria-hidden="true">
        →
      </div>
      <div className={styles.cell}>
        <div className={styles.label}>{t.refAfter}</div>
        <pre className={`${styles.pre} ${styles.after}`}>{value.after}</pre>
      </div>
    </div>
  );
}
