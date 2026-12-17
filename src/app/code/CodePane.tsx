/**
 * Code destination: Python and SQL labs. The language switch sits on top; each language owns its pane
 * (kata flow, free lab, scenes opened by search or review).
 */
import { t } from '@/content/ui/strings.en';
import { href, type Route } from '@/app/router';
import type { SceneRequest } from '@/app/state/contracts';
import { PythonPane } from './python/PythonPane';
import { SqlPane } from './sql/SqlPane';
import styles from './Code.module.css';

export function CodePane({ route, active, scene }: { route: Extract<Route, { kind: 'code' }>; active: boolean; scene: SceneRequest | null }) {
  // The route wins: a scene opened earlier from search must not pin the other language.
  const lang = route.lang ?? (scene?.engine === 'sql' ? 'sql' : 'python');
  return (
    <div className={styles.pane}>
      <nav className={styles.langSwitch} aria-label={t.destCode}>
        <a href={href({ kind: 'code', lang: 'python' })} aria-current={lang === 'python' ? 'page' : undefined}>
          {t.trackPython}
        </a>
        <a href={href({ kind: 'code', lang: 'sql' })} aria-current={lang === 'sql' ? 'page' : undefined}>
          {t.trackSql}
        </a>
      </nav>
      {lang === 'python' ? (
        <PythonPane kataId={route.lang === 'python' ? route.kata : undefined} active={active} scene={scene?.engine === 'python' ? scene : null} />
      ) : (
        <SqlPane kataId={route.lang === 'sql' ? route.kata : undefined} active={active} scene={scene?.engine === 'sql' ? scene : null} />
      )}
    </div>
  );
}
