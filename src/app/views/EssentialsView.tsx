import { useState } from 'react';
import { allSkills, basics, skillById } from '@/content/catalog';
import { t } from '@/content/ui/strings.en';
import type { TrackId } from '@/engine/shared/types';
import { TRACKS } from '@/engine/shared/types';
import { AnswerCard } from '../search/AnswerCard';
import { useAppState } from '../state/AppState';
import { Select } from '../common/Select';
import styles from './Views.module.css';

const TRACK_LABEL: Record<TrackId, string> = {
  terminal: t.destTerminal,
  keyboard: t.trackKeyboard,
  trackpad: t.trackTrackpad,
  python: t.trackPython,
  sql: t.trackSql,
  infra: t.destInfra,
  soc: t.destSoc,
};

/** "My essentials" (pinned) and "The basics" (curated fundamentals), usable with no history. */
export function EssentialsView() {
  const app = useAppState();
  const [track, setTrack] = useState<TrackId | 'all'>('all');
  const pinned = app.pinned.map((id) => skillById(id)).filter((s): s is NonNullable<typeof s> => !!s);
  const base = basics(track === 'all' ? undefined : track);
  const profileFor = (s: (typeof allSkills)[number]) => {
    const pref = s.track === 'terminal' ? app.prefs.shellProfile : s.track === 'keyboard' || s.track === 'trackpad' ? app.prefs.desktopProfile : null;
    return s.answers.find((a) => a.profile === pref) ?? s.answers[0]!;
  };
  return (
    <div className={styles.view}>
      <section>
        <h1 className={styles.h1}>{t.essentials}</h1>
        {pinned.length === 0 ? (
          <p className={styles.muted}>Pin any answer with “{t.resultPin}” and it appears here.</p>
        ) : (
          <div className={styles.cards}>
            {pinned.map((s) => (
              <AnswerCard key={s.id} skill={s} answer={profileFor(s)} compact />
            ))}
          </div>
        )}
      </section>
      <section>
        <div className={styles.rowHead}>
          <h2 className={styles.h2}>{t.basics}</h2>
          <Select<TrackId | 'all'>
            label={t.destinations}
            compact
            value={track}
            onChange={setTrack}
            options={[{ value: 'all', label: 'All tracks' }, ...TRACKS.map((tr) => ({ value: tr, label: TRACK_LABEL[tr] }))]}
          />
        </div>
        <div className={styles.cards}>
          {base.map((s) => (
            <AnswerCard key={s.id} skill={s} answer={profileFor(s)} compact />
          ))}
        </div>
      </section>
    </div>
  );
}
