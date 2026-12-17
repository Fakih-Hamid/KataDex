import { useEffect, useRef, useState } from 'react';
import { t } from '@/content/ui/strings.en';
import { diffSummaries, type ProgressSummary } from '@/engine/progress/gamification';
import { BadgeIcon } from './BadgeIcon';
import { useProgress } from './useProgress';
import styles from './Progress.module.css';

interface Toast {
  id: number;
  title: string;
  body: string;
  icon?: Parameters<typeof BadgeIcon>[0]['icon'];
}

/** Non-blocking celebrations when XP, a level or a badge changes. Announced politely. */
export function CelebrationToast() {
  const summary = useProgress();
  const prev = useRef<ProgressSummary | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counter = useRef(0);

  useEffect(() => {
    if (prev.current) {
      const d = diffSummaries(prev.current, summary);
      const next: Toast[] = [];
      if (d.leveledUp) next.push({ id: ++counter.current, title: `${t.levelUp} ${d.leveledUp.level}`, body: d.leveledUp.name, icon: 'star' });
      for (const b of d.newBadges) next.push({ id: ++counter.current, title: `${t.newBadge}: ${b.name}`, body: b.description, icon: b.icon });
      if (next.length === 0 && d.xpGained > 0) next.push({ id: ++counter.current, title: `+${d.xpGained} ${t.xp}`, body: t.xpGained, icon: 'spark' });
      if (next.length) setToasts((ts) => [...ts, ...next]);
    }
    prev.current = summary;
  }, [summary]);

  useEffect(() => {
    if (toasts.length === 0) return;
    const timer = window.setTimeout(() => setToasts((ts) => ts.slice(1)), 4200);
    return () => window.clearTimeout(timer);
  }, [toasts]);

  return (
    <div className={styles.toasts} role="status" aria-live="polite">
      {toasts.map((x) => (
        <div key={x.id} className={styles.toast}>
          {x.icon && (
            <span className={styles.toastIcon}>
              <BadgeIcon icon={x.icon} />
            </span>
          )}
          <span>
            <strong>{x.title}</strong>
            <span className={styles.toastBody}>{x.body}</span>
          </span>
          <button type="button" className={styles.toastClose} aria-label={t.close} onClick={() => setToasts((ts) => ts.filter((y) => y.id !== x.id))}>
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
