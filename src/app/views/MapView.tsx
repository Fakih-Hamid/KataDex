import { manifest, modulesByTrack } from '@/content/manifest/index';
import { allLessons, allSkills } from '@/content/catalog';
import { t } from '@/content/ui/strings.en';
import type { TrackId } from '@/engine/shared/types';
import { TRACKS } from '@/engine/shared/types';
import { href } from '../router';
import { useAppState } from '../state/AppState';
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

/**
 * Searchable map of the curriculum: every module, the skills that implement it and the lessons that
 * teach it. Planned modules are shown as planned, never as playable. No empty lesson screens.
 */
export function MapView() {
  const app = useAppState();
  return (
    <div className={styles.view}>
      <h1 className={styles.h1}>{t.map}</h1>
      <p className={styles.muted}>
        Curriculum v{manifest.version}: {manifest.modules.length} modules. Status is derived from content: a module is playable only when a skill
        with independent practice scenarios implements it.
      </p>
      {TRACKS.map((track) => {
        const mods = modulesByTrack(track);
        return (
          <section key={track} className={styles.mapTrack}>
            <h2 className={styles.h2}>{TRACK_LABEL[track]}</h2>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Module</th>
                  <th scope="col">Title</th>
                  <th scope="col">Skills</th>
                  <th scope="col">Lessons</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {mods.map((m) => {
                  const skills = allSkills.filter((s) => s.moduleIds.includes(m.id));
                  const lessons = allLessons.filter((l) => l.moduleId === m.id);
                  const playable = skills.some((s) => s.reviewScenarios.length >= 3);
                  const status = playable ? 'Playable' : skills.length > 0 ? 'Implemented' : 'Planned';
                  return (
                    <tr key={m.id} data-module={m.id}>
                      <td className="mono">{m.id}</td>
                      <td>
                        <div>{m.title}</div>
                        <div className={styles.muted}>{m.task}</div>
                      </td>
                      <td>
                        {skills.map((s) => (
                          <button key={s.id} type="button" className={styles.chip} onClick={() => app.openReference(s.id)}>
                            {s.title}
                          </button>
                        ))}
                      </td>
                      <td>
                        {lessons.map((l) => (
                          <a key={l.id} className={styles.chip} href={lessonHref(l.track, l.id)}>
                            {l.title}
                          </a>
                        ))}
                      </td>
                      <td>
                        <span className={styles[`status-${status.toLowerCase()}`] ?? ''}>{status}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        );
      })}
    </div>
  );
}

function lessonHref(track: TrackId, lessonId: string): string {
  switch (track) {
    case 'terminal':
      return href({ kind: 'terminal', lessonId });
    case 'keyboard':
      return href({ kind: 'input', device: 'keyboard', lessonId });
    case 'trackpad':
      return href({ kind: 'input', device: 'trackpad', lessonId });
    case 'python':
      return href({ kind: 'code', lang: 'python' });
    case 'sql':
      return href({ kind: 'code', lang: 'sql' });
    case 'infra':
      return href({ kind: 'infra', view: 'mission', id: lessonId });
    case 'soc':
      return href({ kind: 'soc' });
  }
}
