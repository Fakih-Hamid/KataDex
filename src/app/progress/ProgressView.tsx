import { t } from '@/content/ui/strings.en';
import { BADGES } from '@/engine/progress/gamification';
import type { TrackId } from '@/engine/shared/types';
import { BadgeIcon } from './BadgeIcon';
import { useProgress } from './useProgress';
import styles from './Progress.module.css';

const TRACK_LABEL: Record<TrackId, string> = {
  terminal: t.destTerminal,
  keyboard: t.trackKeyboard,
  trackpad: t.trackTrackpad,
  python: t.trackPython,
  sql: t.trackSql,
  infra: t.destInfra,
  soc: t.destSoc,
};
const TRACK_ACCENT: Record<TrackId, string> = {
  terminal: 'var(--accent-terminal)',
  keyboard: 'var(--accent-input)',
  trackpad: 'var(--accent-input)',
  python: 'var(--accent-code)',
  sql: 'var(--accent-code)',
  infra: 'var(--accent-infra)',
  soc: 'var(--accent-soc)',
};

function Ring({ value, max, color, label }: { value: number; max: number; color: string; label: string }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  const frac = max > 0 ? value / max : 0;
  return (
    <svg width="88" height="88" viewBox="0 0 88 88" role="img" aria-label={`${label}: ${value} of ${max}`}>
      <circle cx="44" cy="44" r={r} fill="none" stroke="var(--surface-3)" strokeWidth="9" />
      <circle
        cx="44"
        cy="44"
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="9"
        strokeLinecap="round"
        strokeDasharray={`${c * frac} ${c}`}
        transform="rotate(-90 44 44)"
        style={{ transition: `stroke-dasharray var(--motion)` }}
      />
      <text x="44" y="41" textAnchor="middle" fontSize="18" fontWeight="800" fill="var(--ink)">
        {value}
      </text>
      <text x="44" y="57" textAnchor="middle" fontSize="11" fill="var(--ink-3)">
        / {max}
      </text>
    </svg>
  );
}

export function ProgressView() {
  const p = useProgress();
  const earned = new Set(p.badges.map((b) => b.id));
  return (
    <div className={styles.view}>
      <section className={styles.hero}>
        <div className={styles.levelBig}>
          <span className={styles.levelNum}>{p.level.level}</span>
          <span>
            <span className={styles.levelLabel}>{t.level}</span>
            <span className={styles.levelName}>{p.level.name}</span>
          </span>
        </div>
        <div className={styles.xpBlock}>
          <div className={styles.xpRow}>
            <strong>{p.xp} {t.xp}</strong>
            {p.level.next !== null && (
              <span className={styles.muted}>
                {p.level.next - p.xp} {t.toNextLevel}
              </span>
            )}
          </div>
          <div className={styles.bar} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.level.progress * 100)}>
            <div className={styles.fill} style={{ width: `${Math.round(p.level.progress * 100)}%` }} />
          </div>
          <p className={styles.muted}>{t.noPressure}</p>
        </div>
      </section>

      <section>
        <h2 className={styles.h2}>{t.trackProgress}</h2>
        <div className={styles.tracks}>
          {p.tracks.map((tr) => (
            <div key={tr.track} className={styles.trackCard} style={{ ['--accent' as string]: TRACK_ACCENT[tr.track] }}>
              <Ring value={tr.demonstrated} max={tr.total} color={TRACK_ACCENT[tr.track]} label={TRACK_LABEL[tr.track]} />
              <div>
                <div className={styles.trackName}>{TRACK_LABEL[tr.track]}</div>
                <div className={styles.muted}>
                  {tr.demonstrated} {t.demonstratedSkills} · {tr.retained} {t.retainedSkills}
                </div>
                <div className={styles.muted}>
                  {t.basicsProgress}: {tr.basicsDone}/{tr.basicsTotal} · {tr.xp} {t.xp}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className={styles.h2}>{t.badges}</h2>
        <ul className={styles.badges}>
          {BADGES.map((b) => {
            const on = earned.has(b.id);
            return (
              <li key={b.id} className={`${styles.badge} ${on ? styles.badgeOn : ''}`} aria-label={`${b.name}${on ? '' : ` (${t.badgesLocked})`}`}>
                <span className={styles.badgeIcon}>
                  <BadgeIcon icon={b.icon} />
                </span>
                <span>
                  <span className={styles.badgeName}>{b.name}</span>
                  <span className={styles.muted}>{b.description}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
