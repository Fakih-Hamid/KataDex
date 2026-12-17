/**
 * Inline glossary term: a button that opens the definition in place. Learner
 * question first, then the formal term, expansion, definition, why, problem, objects.
 */
import { useId, useState, type ReactNode } from 'react';
import { glossaryEntry } from '@/engine/infra';
import { t } from '@/content/ui/strings.en';
import styles from './infra.module.css';

export function GlossaryTerm({ id, children, onSelect, onOpen }: { id: string; children?: ReactNode; onSelect?: ((objectId: string) => void) | undefined; onOpen?: (() => void) | undefined }) {
  const entry = glossaryEntry(id);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  if (!entry) return <>{children}</>;
  return (
    <span className={styles.glossWrap}>
      <button
        type="button"
        className={styles.glossTerm}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen((v) => !v);
          if (!open) onOpen?.();
        }}
      >
        {children ?? entry.term}
        <span aria-hidden="true"> ⓘ</span>
      </button>
      {open && (
        <span id={panelId} className={styles.glossPanel} role="note">
          <span className={styles.glossQuestion}>“{entry.learnerQuestion}”</span>
          <strong>{entry.term}</strong>
          {entry.expansion && <span className={styles.muted}> — {entry.expansion}</span>}
          <span className={styles.glossBody}>{entry.definition}</span>
          <span className={styles.glossBody}>
            <strong>{t.infraGlossWhy}</strong> {entry.why}
          </span>
          <span className={styles.glossBody}>
            <strong>{t.infraGlossProblem}</strong> {entry.problem}
          </span>
          {entry.objects.length > 0 && (
            <span className={styles.glossBody}>
              <strong>{t.infraGlossObjects}</strong>{' '}
              {entry.objects.map((o) =>
                onSelect ? (
                  <button key={o} type="button" className={styles.linkBtn} onClick={() => onSelect(o)}>
                    <code>{o}</code>
                  </button>
                ) : (
                  <code key={o}>{o} </code>
                ),
              )}
            </span>
          )}
          <button type="button" className={styles.linkBtn} onClick={() => setOpen(false)}>
            {t.close}
          </button>
        </span>
      )}
    </span>
  );
}
