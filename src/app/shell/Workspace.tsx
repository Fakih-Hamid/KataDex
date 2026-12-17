import type { ReactNode } from 'react';
import styles from './Workspace.module.css';

/**
 * Desktop: problem + annotated example on the left, the stateful scene (terminal, editor, desktop,
 * rack, SOC table) on the right, feedback/next action visible without scrolling at 1280×800.
 * Narrow screens: single column, the active task stays on top.
 */
export function Workspace({
  left,
  right,
  bottom,
  inspector,
}: {
  left: ReactNode;
  right: ReactNode;
  bottom?: ReactNode;
  inspector?: ReactNode;
}) {
  return (
    <div className={`${styles.grid} ${inspector ? styles.withInspector : ''}`}>
      <div className={styles.left}>{left}</div>
      <div className={styles.right}>{right}</div>
      {inspector && <aside className={styles.inspector}>{inspector}</aside>}
      {bottom && <div className={styles.bottom}>{bottom}</div>}
    </div>
  );
}
