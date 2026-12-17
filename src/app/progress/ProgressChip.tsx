import { t } from '@/content/ui/strings.en';
import { href } from '../router';
import { useProgress } from './useProgress';
import styles from './Progress.module.css';

/** Compact level + XP chip for the header. */
export function ProgressChip() {
  const p = useProgress();
  const pct = Math.round(p.level.progress * 100);
  return (
    <a className={styles.chip} href={href({ kind: 'progress' })} aria-label={`${t.level} ${p.level.level} ${p.level.name}, ${p.xp} ${t.xp}`}>
      <span className={styles.chipLevel}>{p.level.level}</span>
      <span className={styles.chipText}>
        <span className={styles.chipName}>{p.level.name}</span>
        <span className={styles.chipBar} aria-hidden="true">
          <span className={styles.chipFill} style={{ width: `${pct}%` }} />
        </span>
      </span>
      <span className={styles.chipXp}>{p.xp} {t.xp}</span>
    </a>
  );
}
