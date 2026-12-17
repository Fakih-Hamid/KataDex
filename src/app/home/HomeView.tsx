import { t } from '@/content/ui/strings.en';
import { Logo, DestinationIcon } from '../shell/Logo';
import { href } from '../router';
import { useJourney } from '../path/useJourney';
import type { WorldId } from '../path/journey';
import styles from './Home.module.css';

const WORLD_TITLE: Record<WorldId, string> = {
  terminal: t.destTerminal,
  keyboard: t.trackKeyboard,
  trackpad: t.trackTrackpad,
  python: t.trackPython,
  sql: t.trackSql,
  infra: t.destInfra,
  soc: t.destSoc,
};

/**
 * Home: the brand moment, one big Play button that opens the next level, and the map of every
 * level in order. No choice is needed to move forward; every square is still clickable.
 */
export function HomeView() {
  const view = useJourney();
  const worlds = view.worlds;
  const next = view.next;
  const nextWorld = next ? worlds.find((w) => w.id === next.world) : undefined;
  let levelNo = 0;
  const levelIndex = new Map<string, number>();
  for (const w of worlds) for (const s of w.stages) levelIndex.set(s.id, (levelNo += 1));

  return (
    <div className={styles.home}>
      <section className={styles.hero} aria-label="KataDex">
        <div className={styles.stamp}>
          <Logo size={110} />
        </div>
        <div className={styles.heroText}>
          <h1 className={styles.name}>
            Kata<em>Dex</em>
          </h1>
          <p className={styles.kicker}>{t.homeKicker}</p>
        </div>
      </section>

      {next && nextWorld ? (
        <a className={styles.play} href={href(next.route)} data-destination={nextWorld.dest} data-testid="play-next">
          <span className={styles.playIcon} aria-hidden="true">▶</span>
          <span className={styles.playBody}>
            <span className={styles.playWord}>{t.homePlay}</span>
            <span className={styles.playWhat}>
              <DestinationIcon kind={nextWorld.dest} size={16} /> {WORLD_TITLE[next.world]} · {next.title}
            </span>
          </span>
          <span className={styles.playLevel}>
            {t.homeLevel} {levelIndex.get(next.id)} <small>{t.homeLevelOf} {view.total}</small>
          </span>
        </a>
      ) : (
        <p className={styles.allDone}>{t.homeAllDone}</p>
      )}

      <div className={styles.bar} role="progressbar" aria-label={t.homeMap} aria-valuemin={0} aria-valuemax={view.total} aria-valuenow={view.doneCount}>
        <span style={{ width: `${view.total === 0 ? 0 : (100 * view.doneCount) / view.total}%` }} />
      </div>

      <section aria-labelledby="home-map" className={styles.map}>
        <h2 id="home-map" className="label">
          {t.homeMap}
        </h2>
        <p className={styles.mapHint}>{t.homeMapHint}</p>
        {worlds.filter((w) => w.stages.length > 0).map((w) => {
          const done = w.stages.filter((s) => view.status.get(s.id) === 'done').length;
          return (
            <div key={w.id} className={styles.world} data-destination={w.dest}>
              <h3 className={styles.worldHead}>
                <DestinationIcon kind={w.dest} size={16} /> {WORLD_TITLE[w.id]}
                <span className={styles.count}>
                  {done}/{w.stages.length}
                </span>
              </h3>
              <ol className={styles.nodes}>
                {w.stages.map((s) => {
                  const st = view.status.get(s.id) ?? 'open';
                  const n = levelIndex.get(s.id) ?? 0;
                  return (
                    <li key={s.id} className={styles.nodeItem}>
                      <a
                        className={styles.node}
                        data-status={st}
                        href={href(s.route)}
                        title={s.title}
                        aria-label={`${t.homeLevel} ${n}: ${s.title}${st === 'done' ? ` (${t.homeDone})` : st === 'next' ? ` (${t.homeNextUp})` : ''}`}
                        aria-current={st === 'next' ? 'step' : undefined}
                      >
                        {st === 'done' ? '✓' : n}
                      </a>
                    </li>
                  );
                })}
              </ol>
            </div>
          );
        })}
      </section>

      <section className={styles.jump} aria-labelledby="home-jump">
        <h2 id="home-jump" className="label">
          {t.homeJump}
        </h2>
        <div className={styles.jumpRow}>
          <a className={styles.jumpCard} href={href({ kind: 'dex' })}>
            <span className={styles.jumpTitle}>型 {t.dexTitle}</span>
            <span className={styles.promise}>{t.dexIntro}</span>
          </a>
          <a className={styles.jumpCard} href={href({ kind: 'review' })}>
            <span className={styles.jumpTitle}>↻ {t.reviewTitle}</span>
            <span className={styles.promise}>{t.reviewIntro}</span>
          </a>
          <a className={styles.jumpCard} href={href({ kind: 'mission' })}>
            <span className={styles.jumpTitle}>{t.mission}</span>
            <span className={styles.promise}>{t.missionIntro}</span>
          </a>
        </div>
        <p className={styles.more}>
          <a href={href({ kind: 'essentials' })}>{t.essentials}</a> · <a href={href({ kind: 'map' })}>{t.map}</a> · <a href={href({ kind: 'progress' })}>{t.progress}</a>
        </p>
      </section>
    </div>
  );
}
