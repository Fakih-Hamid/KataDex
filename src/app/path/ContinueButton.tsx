import { useEffect, useRef } from 'react';
import { t } from '@/content/ui/strings.en';
import { href } from '../router';
import { stageAfter } from './journey';
import { useJourney } from './useJourney';
import styles from './Path.module.css';

/**
 * The end-of-kata "Continue" button: opens the next level of the journey (it may be in another
 * world). It takes focus so Enter continues; nothing to decide.
 */
export function ContinueButton({ stageId }: { stageId: string }) {
  const journey = useJourney();
  const ref = useRef<HTMLAnchorElement>(null);
  const after = stageAfter(journey.worlds, stageId) ?? journey.next;
  useEffect(() => {
    ref.current?.focus();
  }, [stageId]);
  if (after === undefined) return null;
  return (
    <a ref={ref} className={styles.continue} href={href(after.route)} data-testid="continue-next">
      <span className={styles.continueWord}>{t.pathContinue} ▶</span>
      <span className={styles.continueWhat}>
        {t.pathNextLevel}: {after.title}
      </span>
    </a>
  );
}
