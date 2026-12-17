/**
 * The full reference panel for one skill: every profile's answer, sources, related skills,
 * and the lessons that teach it. Reached from search (Enter), from any pane, or by route /skill/:id.
 */
import { useEffect, useRef, useState } from 'react';
import type { ProfileId } from '@/engine/shared/types';
import { lessonsForSkill, skillById } from '@/content/catalog';
import { profileLabel } from '@/engine/search/labels';
import { t } from '@/content/ui/strings.en';
import { Button } from '../common/Button';
import { AnswerCard } from '../search/AnswerCard';
import { href } from '../router';
import { useAppState } from '../state/AppState';
import layout from '../shell/Layout.module.css';
import styles from './ReferenceDrawer.module.css';

export function ReferenceDrawer({ skillId, profile, onClose }: { skillId: string; profile?: ProfileId; onClose: () => void }) {
  const app = useAppState();
  const skill = skillById(skillId);
  const [current, setCurrent] = useState<ProfileId | undefined>(profile);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  useEffect(() => setCurrent(profile), [profile, skillId]);

  if (!skill) {
    return (
      <div className={layout.overlay} role="presentation" onClick={onClose}>
        <div className={layout.drawer} role="dialog" aria-modal="true" aria-label={t.noResults} onClick={(e) => e.stopPropagation()}>
          <div className={layout.drawerHeader}>
            <h2>{t.noResults}</h2>
            <button ref={closeRef} type="button" className={styles.close} onClick={onClose} aria-label={t.close}>
              ×
            </button>
          </div>
        </div>
      </div>
    );
  }

  const answer = skill.answers.find((a) => a.profile === current) ?? skill.answers[0]!;
  const lessons = lessonsForSkill(skill.id);
  const pinned = app.pinned.includes(skill.id);

  return (
    <div className={layout.overlay} role="presentation" onClick={onClose}>
      <div className={layout.drawer} role="dialog" aria-modal="true" aria-labelledby="ref-title" onClick={(e) => e.stopPropagation()}>
        <div className={layout.drawerHeader}>
          <h2 id="ref-title">{skill.title}</h2>
          <button ref={closeRef} type="button" className={styles.close} onClick={onClose} aria-label={t.close}>
            ×
          </button>
        </div>

        <div className={styles.profiles} role="tablist" aria-label={t.profile}>
          {skill.answers.map((a) => (
            <button
              key={a.profile}
              type="button"
              role="tab"
              aria-selected={a.profile === answer.profile}
              className={`${styles.tab} ${a.profile === answer.profile ? styles.tabActive : ''}`}
              onClick={() => setCurrent(a.profile)}
            >
              {profileLabel(a.profile)}
            </button>
          ))}
        </div>

        <AnswerCard skill={skill} answer={answer} onProfileChange={setCurrent} />

        <div className={styles.row}>
          <Button variant="ghost" onClick={() => app.togglePin(skill.id)} aria-pressed={pinned}>
            {pinned ? t.resultUnpin : t.resultPin}
          </Button>
          {lessons.map((l) => (
            <a key={l.id} className={styles.lessonLink} href={lessonHref(l.track, l.id, answer.profile)}>
              {t.resultOpenLesson}: {l.title}
            </a>
          ))}
        </div>

        {skill.related.length > 0 && (
          <section className={styles.related}>
            <h3>{t.refRelated}</h3>
            <ul>
              {skill.related.map((id) => {
                const s = skillById(id);
                return s ? (
                  <li key={id}>
                    <button type="button" className={styles.relatedBtn} onClick={() => app.openReference(id, current)}>
                      {s.title}
                    </button>
                  </li>
                ) : null;
              })}
            </ul>
          </section>
        )}

        <p className={styles.permalink}>
          <a href={href({ kind: 'skill', skillId: skill.id, profile: answer.profile })}>#/skill/{skill.id}/{answer.profile}</a>
        </p>
      </div>
    </div>
  );
}

function lessonHref(track: string, lessonId: string, profile: ProfileId): string {
  switch (track) {
    case 'terminal':
      return href({ kind: 'terminal', profile: profile as never, lessonId });
    case 'keyboard':
      return href({ kind: 'input', device: 'keyboard', profile: profile as never, lessonId });
    case 'trackpad':
      return href({ kind: 'input', device: 'trackpad', profile: profile as never, lessonId });
    case 'infra':
      return href({ kind: 'infra', view: 'mission', id: lessonId });
    default:
      return href({ kind: 'soc' });
  }
}
