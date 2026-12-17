import { useId, useState, type ReactNode } from 'react';
import styles from './Disclosure.module.css';

export function Disclosure({
  summary,
  children,
  defaultOpen = false,
  onOpen,
}: {
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  /** Called when the learner opens it (used to mark an attempt as assisted). */
  onOpen?: (() => void) | undefined;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className={styles.root}>
      <button
        type="button"
        className={styles.summary}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) onOpen?.();
        }}
      >
        <span aria-hidden="true" className={styles.chevron}>{open ? '▾' : '▸'}</span>
        {summary}
      </button>
      {open && (
        <div id={id} className={styles.body}>
          {children}
        </div>
      )}
    </div>
  );
}
