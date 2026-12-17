/**
 * Persistent, keyboard-accessible intent search. Searches locally as the person types.
 * It is an ordinary input: it never captures keystrokes while an exercise has focus.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { DestinationId, ProfileId } from '@/engine/shared/types';
import { search, type SearchResult } from '@/engine/search/search';
import { skillById } from '@/content/catalog';
import { t } from '@/content/ui/strings.en';
import { searchIndex } from './searchIndex';
import { AnswerCard } from './AnswerCard';
import { useAppState } from '../state/AppState';
import styles from './SearchField.module.css';

export function SearchField({ profile, destination }: { profile: ProfileId; destination: DestinationId | null }) {
  const app = useAppState();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [profileOverride, setProfileOverride] = useState<Record<string, ProfileId>>({});
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  const response = useMemo(
    () => search(searchIndex, query, destination ? { profile, destination, limit: 8 } : { profile, limit: 8 }),
    [query, profile, destination],
  );
  const results = response.results;

  useEffect(() => setActiveIdx(0), [query]);

  // Close when the route changes (a result link was followed).
  useEffect(() => {
    const onHash = () => setOpen(false);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Close on outside click / Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && results.length > 0) {
      e.preventDefault();
      setOpen(true);
      setActiveIdx((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === 'ArrowUp' && results.length > 0) {
      e.preventDefault();
      setActiveIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Escape') {
      setOpen(false);
    } else if (e.key === 'Enter' && open && results[activeIdx]) {
      e.preventDefault();
      const r = results[activeIdx];
      app.openReference(r.skillId, r.profile ?? undefined);
      setOpen(false);
    }
  };

  const showPanel = open && query.trim().length > 0;

  return (
    <div className={styles.root} ref={rootRef}>
      <label className={styles.label} htmlFor={`${listId}-input`}>
        {t.searchLabel}
      </label>
      <div className={styles.inputRow}>
        <input
          id={`${listId}-input`}
          ref={inputRef}
          className={styles.input}
          type="search"
          autoComplete="off"
          spellCheck={false}
          placeholder={t.searchPlaceholder}
          value={query}
          role="combobox"
          aria-expanded={showPanel}
          aria-controls={`${listId}-list`}
          aria-autocomplete="list"
          aria-activedescendant={showPanel && results[activeIdx] ? `${listId}-opt-${activeIdx}` : undefined}
          aria-describedby={`${listId}-hint`}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
        {showPanel && (
          <button type="button" className={styles.close} onClick={() => setOpen(false)} aria-label={t.searchClose}>
            ×
          </button>
        )}
      </div>
      <p id={`${listId}-hint`} className="visually-hidden">
        {t.searchHint}
      </p>

      {showPanel && (
        <div className={styles.panel} role="region" aria-label={t.searchResults}>
          {results.length === 0 ? (
            <div className={styles.empty}>
              <p>
                <strong>{t.searchNoResults}</strong> {t.searchNoResultsHelp}
              </p>
              {response.suggestions.length > 0 && (
                <ul className={styles.suggestions}>
                  {response.suggestions.map((s) => (
                    <li key={s}>
                      <button type="button" className={styles.suggestion} onClick={() => setQuery(s)}>
                        {s}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <>
              <div className={styles.summary}>
                {results.length} {t.results}
                {response.interpretedAs === 'syntax' && <span className={styles.tag}>{t.searchInterpretedSyntax}</span>}
                {results.length > 1 && results.some((r) => r.disambiguation) && <span className={styles.tag}>{t.resultAmbiguous}</span>}
              </div>
              <ul id={`${listId}-list`} role="listbox" className={styles.list} aria-label={t.searchResults}>
                {results.map((r, i) => (
                  <ResultItem
                    key={r.skillId}
                    id={`${listId}-opt-${i}`}
                    result={r}
                    active={i === activeIdx}
                    expanded={i === activeIdx}
                    profileOverride={profileOverride[r.skillId]}
                    onActivate={() => setActiveIdx(i)}
                    onProfileChange={(p) => setProfileOverride((m) => ({ ...m, [r.skillId]: p }))}
                  />
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function ResultItem({
  id,
  result,
  active,
  expanded,
  profileOverride,
  onActivate,
  onProfileChange,
}: {
  id: string;
  result: SearchResult;
  active: boolean;
  expanded: boolean;
  profileOverride: ProfileId | undefined;
  onActivate: () => void;
  onProfileChange: (p: ProfileId) => void;
}) {
  const skill = skillById(result.skillId);
  if (!skill) return null;
  const profile = profileOverride ?? result.profile ?? skill.answers[0]!.profile;
  const answer = skill.answers.find((a) => a.profile === profile) ?? skill.answers[0]!;
  return (
    <li id={id} role="option" aria-selected={active} className={`${styles.item} ${active ? styles.itemActive : ''}`}>
      <button type="button" className={styles.itemHead} onClick={onActivate} aria-expanded={expanded}>
        <span className={styles.itemTitle}>{result.title}</span>
        <span className={styles.itemMeta}>
          <span className={styles.profilePill}>{result.profileLabel}</span>
          <span className={styles.kind}>{result.matchKind === 'fuzzy' || result.matchKind === 'prefix' ? t.matchFuzzy : t.matchExact}</span>
        </span>
        {result.disambiguation && <span className={styles.itemDisamb}>{result.disambiguation}</span>}
      </button>
      {expanded && (
        <div className={styles.itemBody}>
          <AnswerCard skill={skill} answer={answer} compact onProfileChange={onProfileChange} />
        </div>
      )}
    </li>
  );
}
