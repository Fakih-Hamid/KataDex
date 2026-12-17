/**
 * An unfamiliar term rendered as a button that opens a small inline definition (definition, purpose,
 * example from the open case) taken from the SOC glossary.
 */
import { useId, useState, type ReactNode } from 'react';
import { defineTerm } from '@/engine/soc';
import { t } from '@/content/ui/strings.en';
import styles from './Soc.module.css';

export function Term({ id, children, compact = false }: { id: string; children?: ReactNode; /** Only the "?" mark; the term is the accessible name. Use beside a control that already shows the term. */ compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const entry = defineTerm(id);
  const popId = useId();
  if (!entry) return <>{children}</>;
  return (
    <span className={styles.termWrap}>
      <button
        type="button"
        className={compact ? styles.termCompact : styles.term}
        aria-expanded={open}
        aria-controls={popId}
        aria-label={compact ? `${t.socDefinitionOf} ${entry.term}` : undefined}
        title={compact ? entry.term : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        {!compact && (children ?? entry.term)}
        <span aria-hidden="true" className={styles.termMark}>
          ?
        </span>
      </button>
      {open && (
        <span id={popId} role="note" className={styles.termPop}>
          <strong>
            {entry.term}
            {entry.productTerm ? <span className={styles.termProduct}> · {entry.productTerm}</span> : null}
          </strong>
          <span>
            <span className={styles.termLabel}>{t.socDefinitionOf}</span> {entry.definition}
          </span>
          <span>
            <span className={styles.termLabel}>{t.socGlossaryPurpose}:</span> {entry.purpose}
          </span>
          <span>
            <span className={styles.termLabel}>{t.socGlossaryExample}:</span> {entry.example}
          </span>
          {entry.sources && entry.sources.length > 0 && (
            <span>
              <span className={styles.termLabel}>{t.socGlossarySources}:</span>{' '}
              {entry.sources.map((s, i) => (
                <span key={s.url}>
                  {i > 0 ? '; ' : ''}
                  <a href={s.url} target="_blank" rel="noreferrer noopener">
                    {s.title}
                  </a>
                </span>
              ))}
            </span>
          )}
          <button type="button" className={styles.termClose} onClick={() => setOpen(false)}>
            {t.close}
          </button>
        </span>
      )}
    </span>
  );
}
