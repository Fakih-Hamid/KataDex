import { useMemo, useState } from 'react';
import { allSkills } from '@/content/catalog';
import { modulesByTrack } from '@/content/manifest';
import type { Skill } from '@/content/schema';
import { t } from '@/content/ui/strings.en';
import { PROFILE_LABELS } from '@/engine/search/labels';
import { normalizeText } from '@/engine/search/normalize';
import type { ProfileId, TrackId } from '@/engine/shared/types';
import { TRACKS } from '@/engine/shared/types';
import { VerificationBadge } from '../common/VerificationBadge';
import { href, navigate, type Route } from '../router';
import { useAppState } from '../state/AppState';
import { DestinationIcon } from '../shell/Logo';
import styles from './Dex.module.css';

const TRACK_LABEL: Record<TrackId, string> = {
  terminal: t.destTerminal,
  keyboard: t.trackKeyboard,
  trackpad: t.trackTrackpad,
  python: t.trackPython,
  sql: t.trackSql,
  infra: t.destInfra,
  soc: t.destSoc,
};
const TRACK_DEST: Record<TrackId, 'terminal' | 'input' | 'code' | 'infra' | 'soc'> = {
  terminal: 'terminal',
  keyboard: 'input',
  trackpad: 'input',
  python: 'code',
  sql: 'code',
  infra: 'infra',
  soc: 'soc',
};
const PLATFORMS: Record<TrackId, readonly ProfileId[]> = {
  terminal: ['linux-bash', 'macos-zsh', 'windows-pwsh', 'windows-cmd'],
  keyboard: ['macos', 'windows11', 'gnome', 'kde'],
  trackpad: ['macos', 'windows11', 'gnome', 'kde'],
  python: ['python-lab'],
  sql: ['sql-lab'],
  infra: ['infra-lab'],
  soc: ['soc-lab'],
};

function haystack(s: Skill): string {
  return normalizeText([s.title, s.formalTerm ?? '', ...s.intents.en, ...s.intents.fr, ...s.intents.syntax, ...s.intents.aliases, ...s.answers.map((a) => a.answer)].join(' '));
}

/**
 * The Dex: one scannable page of everything KataDex knows, grouped by module.
 * Plain substring filter (not the intent search): the point is to scan, not to ask.
 */
export function DexView({ route }: { route: Extract<Route, { kind: 'dex' }> }) {
  const app = useAppState();
  const [q, setQ] = useState('');
  const [basicsOnly, setBasicsOnly] = useState(false);
  const track = route.track ?? null;
  const [platform, setPlatform] = useState<Partial<Record<TrackId, ProfileId>>>({});

  const index = useMemo(() => allSkills.map((s) => ({ s, hay: haystack(s) })), []);
  const nq = normalizeText(q);
  const visible = index.filter(({ s, hay }) => (!track || s.track === track) && (!basicsOnly || s.fundamental) && (nq === '' || hay.includes(nq))).map((x) => x.s);

  const platformFor = (tr: TrackId): ProfileId => {
    const chosen = platform[tr];
    if (chosen) return chosen;
    if (tr === 'terminal') return app.prefs.shellProfile;
    if (tr === 'keyboard' || tr === 'trackpad') return app.prefs.desktopProfile;
    return PLATFORMS[tr][0]!;
  };

  const tracks = track ? [track] : TRACKS;
  return (
    <div className={styles.view} data-destination={track ? TRACK_DEST[track] : undefined}>
      <header className={styles.head}>
        <div>
          <h1 className={styles.h1}>{t.dexTitle}</h1>
          <p className={styles.intro}>{t.dexIntro}</p>
        </div>
        <div className={styles.counter} aria-live="polite">
          <span className={styles.counterNum}>{visible.length}</span>
          <span className="label">{t.dexCount}</span>
        </div>
      </header>

      <div className={styles.toolbar}>
        <label className={styles.filter}>
          <span className="visually-hidden">{t.dexFilter}</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t.dexFilter} className={styles.input} />
        </label>
        <nav className={styles.tabs} aria-label={t.dexAllTracks}>
          <a className={styles.tab} aria-current={!track ? 'page' : undefined} href={href({ kind: 'dex' })}>
            {t.dexAllTracks}
          </a>
          {TRACKS.map((tr) => (
            <a key={tr} className={styles.tab} aria-current={track === tr ? 'page' : undefined} href={href({ kind: 'dex', track: tr })} data-destination={TRACK_DEST[tr]}>
              <DestinationIcon kind={TRACK_DEST[tr]} size={14} /> {TRACK_LABEL[tr]}
            </a>
          ))}
        </nav>
        <label className={styles.check}>
          <input type="checkbox" checked={basicsOnly} onChange={(e) => setBasicsOnly(e.target.checked)} /> {t.dexBasicsOnly}
        </label>
      </div>

      {visible.length === 0 && <p className={styles.empty}>{t.dexNoMatch}</p>}

      {tracks.map((tr) => {
        const inTrack = visible.filter((s) => s.track === tr);
        if (inTrack.length === 0) return null;
        const prof = platformFor(tr);
        const modules = modulesByTrack(tr);
        const grouped = modules.map((m) => ({ m, skills: inTrack.filter((s) => s.moduleIds[0] === m.id) })).filter((g) => g.skills.length > 0);
        const orphans = inTrack.filter((s) => !modules.some((m) => m.id === s.moduleIds[0]));
        return (
          <section key={tr} className={styles.track} data-destination={TRACK_DEST[tr]} aria-labelledby={`dex-${tr}`}>
            <div className={styles.trackHead}>
              <h2 id={`dex-${tr}`} className={styles.h2}>
                <DestinationIcon kind={TRACK_DEST[tr]} size={18} /> {TRACK_LABEL[tr]}
              </h2>
              {PLATFORMS[tr].length > 1 && (
                <div className={styles.platforms} role="group" aria-label={t.dexPlatform}>
                  {PLATFORMS[tr].map((p) => (
                    <button key={p} type="button" className={styles.platform} aria-pressed={prof === p} onClick={() => setPlatform((x) => ({ ...x, [tr]: p }))}>
                      {PROFILE_LABELS[p]}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {[...grouped, ...(orphans.length ? [{ m: null, skills: orphans }] : [])].map(({ m, skills }) => (
              <div key={m?.id ?? 'other'} className={styles.module}>
                <div className={styles.moduleHead}>
                  <span className={styles.moduleId}>{m?.id ?? '—'}</span>
                  <span className={styles.moduleTitle}>{m?.title ?? ''}</span>
                </div>
                <ul className={styles.rows}>
                  {skills.map((s) => {
                    const a = s.answers.find((x) => x.profile === prof) ?? s.answers[0]!;
                    const pinned = app.pinned.includes(s.id);
                    return (
                      <li key={s.id} className={styles.row}>
                        <button type="button" className={styles.title} onClick={() => app.openReference(s.id, a.profile)}>
                          {s.fundamental && <span className={styles.basic} title={t.basics}>★</span>}
                          {s.title}
                        </button>
                        <code className={`${styles.answer} ${a.unsupported ? styles.answerOff : ''}`}>{a.unsupported ? `${t.dexUnsupported} on ${PROFILE_LABELS[a.profile]}` : a.answer}</code>
                        <span className={styles.meta}>
                          <VerificationBadge status={a.verification} compact />
                        </span>
                        <span className={styles.actions}>
                          <button type="button" className={styles.mini} aria-pressed={pinned} aria-label={`${pinned ? t.resultUnpin : t.resultPin}: ${s.title}`} onClick={() => app.togglePin(s.id)}>
                            {pinned ? '★' : '☆'}
                          </button>
                          {a.tryScene && (
                            <button
                              type="button"
                              className={styles.mini}
                              aria-label={`${t.dexTry}: ${s.title}`}
                              onClick={() => {
                                app.openScene({ engine: a.tryScene!.engine, scenarioId: a.tryScene!.scenarioId, mode: 'guided', profile: a.profile });
                                navigate(sceneRoute(a.tryScene!.engine, a.profile));
                              }}
                            >
                              ▶
                            </button>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}

function sceneRoute(engine: TrackId, profile: ProfileId): Route {
  switch (engine) {
    case 'terminal':
      return { kind: 'terminal', profile: profile as never };
    case 'keyboard':
      return { kind: 'input', device: 'keyboard', profile: profile as never };
    case 'trackpad':
      return { kind: 'input', device: 'trackpad', profile: profile as never };
    case 'python':
      return { kind: 'code', lang: 'python' };
    case 'sql':
      return { kind: 'code', lang: 'sql' };
    case 'infra':
      return { kind: 'infra' };
    case 'soc':
      return { kind: 'soc' };
  }
}
