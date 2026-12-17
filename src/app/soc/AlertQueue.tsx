/** Compact alert queue: title, supplied severity (colour + text), asset, row ids. Click/Enter selects. */
import type { Alert, Severity } from '@/engine/soc';
import { t } from '@/content/ui/strings.en';
import { Icon } from './Icons';
import { Term } from './Term';
import styles from './Soc.module.css';

const SEV_CLASS: Record<Severity, string> = {
  low: styles.sevLow ?? '',
  medium: styles.sevMedium ?? '',
  high: styles.sevHigh ?? '',
  critical: styles.sevCritical ?? '',
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span className={`${styles.sev} ${SEV_CLASS[severity]}`} title={`${t.socSeverity}: ${t.socSeveritySupplied}`}>
      {severity}
    </span>
  );
}

export function AlertQueue({
  alerts,
  selectedAlertId,
  relatedAlertIds,
  onSelect,
}: {
  alerts: readonly Alert[];
  selectedAlertId: string | null;
  /** Alerts raised on copies of the selected row's source event. */
  relatedAlertIds: readonly string[];
  onSelect: (alertId: string) => void;
}) {
  return (
    <div className={styles.pane}>
      <div className={styles.paneHead}>
        <h2 className={styles.paneTitle}>
          <Icon name="queue" className={styles.icon} />
          <Term id="alert">{t.socQueue}</Term>
        </h2>
        <span className={`${styles.small} ${styles.muted}`}>
          {alerts.length} {t.socAlertsCount}
        </span>
      </div>
      <ul className={styles.queueList} aria-label={t.socQueue}>
        {alerts.map((a) => {
          const selected = a.alertId === selectedAlertId;
          const related = !selected && relatedAlertIds.includes(a.alertId);
          return (
            <li key={a.alertId}>
              <button
                type="button"
                className={`${styles.alertRow} ${selected ? styles.alertRowSelected : ''} ${related ? styles.alertRowRelated : ''}`}
                aria-pressed={selected}
                onClick={() => onSelect(a.alertId)}
              >
                <span className={styles.alertTitle}>
                  <span className={styles.mono}>{a.alertId}</span>
                  <span>{a.title}</span>
                </span>
                <span className={styles.alertMeta}>
                  <SeverityBadge severity={a.severity} />
                  <span className={styles.mono}>{a.asset}</span>
                  <span className="visually-hidden">
                    {t.socRows}: {a.rowIds.join(', ')}
                    {selected ? ` (${t.socSelected})` : ''}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
