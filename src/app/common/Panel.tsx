import type { ReactNode } from 'react';
import styles from './Panel.module.css';

/** A titled surface for problem statements, inspectors and feedback. */
export function Panel({
  title,
  children,
  tone = 'paper',
  actions,
  as: Tag = 'section',
  className,
}: {
  title?: ReactNode;
  children: ReactNode;
  tone?: 'paper' | 'feedback' | 'warning' | 'danger' | 'success';
  actions?: ReactNode;
  as?: 'section' | 'aside' | 'div';
  className?: string;
}) {
  return (
    <Tag className={`${styles.panel} ${styles[tone]} ${className ?? ''}`}>
      {(title || actions) && (
        <header className={styles.header}>
          {title && <h2 className={styles.title}>{title}</h2>}
          {actions && <div className={styles.actions}>{actions}</div>}
        </header>
      )}
      <div className={styles.body}>{children}</div>
    </Tag>
  );
}
