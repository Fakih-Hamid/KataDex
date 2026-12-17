/**
 * The working answer for one skill on one profile: command/chord/gesture, effect,
 * token-by-token reading, before/after, "Try it here", "Why?", "On another system".
 * Used by search results, the reference drawer and lesson "decode" steps.
 */
import { useState } from 'react';
import type { ReferenceAnswer, Skill } from '@/content/schema';
import type { ProfileId } from '@/engine/shared/types';
import { profileLabel } from '@/engine/search/labels';
import { t } from '@/content/ui/strings.en';
import { Button } from '../common/Button';
import { Disclosure } from '../common/Disclosure';
import { VerificationBadge } from '../common/VerificationBadge';
import { BeforeAfter } from './BeforeAfter';
import { useAppState } from '../state/AppState';
import { href, navigate } from '../router';
import { destinationOf } from '@/engine/shared/types';
import styles from './AnswerCard.module.css';

export function AnswerCard({
  skill,
  answer,
  onProfileChange,
  compact = false,
  /** Called when the learner opens "Why?" or the answer inside an active challenge. */
  onAssisted,
  showTry = true,
}: {
  skill: Skill;
  answer: ReferenceAnswer;
  onProfileChange?: (p: ProfileId) => void;
  compact?: boolean;
  onAssisted?: () => void;
  showTry?: boolean;
}) {
  const app = useAppState();
  const [showOthers, setShowOthers] = useState(false);
  const pinned = app.pinned.includes(skill.id);
  const others = skill.answers.filter((a) => a.profile !== answer.profile);
  const tryScene = answer.tryScene;

  const openScene = (mode: 'guided' | 'independent') => {
    if (!tryScene) return;
    app.openScene({ engine: tryScene.engine, scenarioId: tryScene.scenarioId, mode, profile: answer.profile, skillId: skill.id });
    const dest = destinationOf(tryScene.engine);
    switch (dest) {
      case 'terminal':
        navigate({ kind: 'terminal', profile: answer.profile as never });
        break;
      case 'input':
        navigate({ kind: 'input', device: tryScene.engine === 'trackpad' ? 'trackpad' : 'keyboard', profile: answer.profile as never });
        break;
      case 'infra':
        navigate({ kind: 'infra' });
        break;
      case 'soc':
        navigate({ kind: 'soc', caseId: tryScene.scenarioId });
        break;
      case 'code':
        navigate({ kind: 'code', lang: tryScene.engine === 'sql' ? 'sql' : 'python' });
        break;
    }
    app.closeReference();
  };

  return (
    <article className={`${styles.card} ${compact ? styles.compact : ''}`} aria-label={`${skill.title} — ${profileLabel(answer.profile)}`}>
      <header className={styles.head}>
        <div className={styles.titles}>
          <h3 className={styles.title}>{skill.title}</h3>
          {skill.formalTerm && <span className={styles.formal}>{skill.formalTerm}</span>}
          {skill.disambiguation && <span className={styles.disamb}>{skill.disambiguation}</span>}
        </div>
        <div className={styles.meta}>
          <span className={styles.profile}>{profileLabel(answer.profile)}</span>
          <VerificationBadge status={answer.verification} />
        </div>
      </header>

      {answer.unsupported ? (
        <p className={styles.unsupported}>
          <strong>{t.refUnsupported}.</strong> {answer.unsupported}
        </p>
      ) : (
        <>
          <p className={styles.answer}>
            <code className={styles.code}>{answer.answer}</code>
            {answer.spoken && <span className={styles.spoken}> ({answer.spoken})</span>}
          </p>
          <p className={styles.effect}>{answer.effect}</p>
          {answer.tokens && answer.tokens.length > 0 && (
            <dl className={styles.tokens} aria-label={t.refTokens}>
              {answer.tokens.map((tk, i) => (
                <div key={i} className={styles.tokenRow}>
                  <dt>
                    <code>{tk.token}</code>
                  </dt>
                  <dd>{tk.meaning}</dd>
                </div>
              ))}
            </dl>
          )}
          {answer.beforeAfter && !compact && <BeforeAfter value={answer.beforeAfter} />}
        </>
      )}

      <div className={styles.actions}>
        {showTry && tryScene && !answer.unsupported && (
          <>
            <Button variant="primary" onClick={() => openScene('guided')}>
              {t.resultTryHere}
            </Button>
            <Button onClick={() => openScene('independent')}>{t.withoutModel}</Button>
          </>
        )}
        <Button variant="ghost" onClick={() => app.togglePin(skill.id)} aria-pressed={pinned}>
          {pinned ? t.resultUnpin : t.resultPin}
        </Button>
        <a className={styles.link} href={href({ kind: 'skill', skillId: skill.id, profile: answer.profile })}>
          {t.refAnswerFor} {profileLabel(answer.profile)} ↗
        </a>
      </div>

      {answer.why && (
        <Disclosure summary={t.resultWhy} onOpen={onAssisted}>
          <p>
            <strong>{t.refIdea}.</strong> {answer.why.idea}
          </p>
          {answer.why.origin && (
            <p>
              <strong>{t.refOrigin}.</strong> {answer.why.origin}
            </p>
          )}
          {answer.why.mistake && (
            <p>
              <strong>{t.refMistake}.</strong> {answer.why.mistake}
            </p>
          )}
          {answer.sources.length > 0 && (
            <p className={styles.sources}>
              <strong>{t.refSources}.</strong>{' '}
              {answer.sources.map((s, i) => (
                <span key={i}>
                  <a href={s.url} target="_blank" rel="noreferrer noopener">
                    {s.title}
                  </a>
                  {i < answer.sources.length - 1 ? ' · ' : ''}
                </span>
              ))}
            </p>
          )}
        </Disclosure>
      )}

      {others.length > 0 && (
        <div>
          <button type="button" className={styles.otherToggle} aria-expanded={showOthers} onClick={() => setShowOthers((v) => !v)}>
            {t.resultOtherSystem} ({others.length})
          </button>
          {showOthers && (
            <ul className={styles.others}>
              {others.map((o) => (
                <li key={o.profile}>
                  <button type="button" className={styles.otherBtn} onClick={() => onProfileChange?.(o.profile)}>
                    <span className={styles.profile}>{profileLabel(o.profile)}</span>{' '}
                    {o.unsupported ? <em>{t.refUnsupported}</em> : <code>{o.answer}</code>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </article>
  );
}
