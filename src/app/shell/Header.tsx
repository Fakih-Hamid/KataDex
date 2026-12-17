import type { ReactNode } from 'react';
import { product } from '@/config/product';
import { t } from '@/content/ui/strings.en';
import type { DestinationId } from '@/engine/shared/types';
import { href } from '../router';
import { DestinationIcon, Logo } from './Logo';
import { useJourney } from '../path/useJourney';
import styles from './Header.module.css';

const DEST_LABEL: Record<DestinationId, string> = {
  terminal: t.destTerminal,
  input: t.destInput,
  code: t.destCode,
  infra: t.destInfra,
  soc: t.destSoc,
};

export function Header({
  current,
  search,
  inputDevice,
  extra,
}: {
  current: DestinationId | null;
  search: ReactNode;
  inputDevice: 'keyboard' | 'trackpad';
  extra?: ReactNode;
}) {
  const destHref = (d: DestinationId) => {
    switch (d) {
      case 'terminal':
        return href({ kind: 'terminal' });
      case 'input':
        return href({ kind: 'input', device: inputDevice });
      case 'code':
        return href({ kind: 'code' });
      case 'infra':
        return href({ kind: 'infra' });
      case 'soc':
        return href({ kind: 'soc' });
    }
  };
  const journey = useJourney();
  const play = journey.next?.route ?? { kind: 'home' as const };
  return (
    <header className={styles.header}>
      <a className={`${styles.skip} visually-hidden`} href="#workspace">
        {t.skipToContent}
      </a>
      <div className={styles.row}>
        <a className={styles.brand} href={href({ kind: 'home' })} aria-label={`${product.name} — ${t.destTerminal}`}>
          <Logo size={38} />
          <span className={styles.brandText}>
            <span className={styles.brandName}>Kata<em>Dex</em></span>
            <span className={styles.brandTag}>{product.tagline}</span>
          </span>
        </a>
        <nav className={styles.nav} aria-label={t.destinations}>
          {(['terminal', 'input', 'code', 'infra', 'soc'] as DestinationId[]).map((d) => (
            <a key={d} className={styles.navLink} data-destination={d} href={destHref(d)} aria-current={current === d ? 'page' : undefined}>
              <span className={styles.navIcon}>
                <DestinationIcon kind={d} />
              </span>
              <span>{DEST_LABEL[d]}</span>
            </a>
          ))}
        </nav>
        <div className={styles.actions}>
          {extra}
          <a className={`${styles.action} ${styles.actionDex}`} href={href({ kind: 'dex' })}>
            型 {t.dex}
          </a>
          <a className={styles.action} href={href({ kind: 'review' })}>
            ↻ {t.review}
          </a>
          <a className={`${styles.action} ${styles.actionPrimary}`} href={href(play)} data-testid="header-play">
            ▶ {t.pathPlay}
          </a>
        </div>
      </div>
      <div className={styles.searchRow}>{search}</div>
    </header>
  );
}
