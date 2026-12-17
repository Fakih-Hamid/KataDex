/**
 * Facet filters over the objects inside the rack (distinct from the global search).
 * OR within a facet, AND across facets; counts come from the engine.
 */
import { useId } from 'react';
import { FACET_LABELS, suggest, type FacetName, type Fixture, type RackFilterResult, type RackFilters } from '@/engine/infra';
import { t } from '@/content/ui/strings.en';
import { Button } from '../common/Button';
import { Disclosure } from '../common/Disclosure';
import { GlossaryTerm } from './GlossaryTerm';
import { facetValueLabel } from './model';
import styles from './infra.module.css';

const VISIBLE: readonly FacetName[] = ['deviceClass', 'guestOs', 'serviceRole', 'host'];
const MORE: readonly FacetName[] = ['segment', 'evidence'];

type FilterFacet = Exclude<FacetName, 'scenarioTime'>;

export function RackFilterPanel({
  fixture,
  filters,
  setFilters,
  text,
  setText,
  result,
  onConcept,
  onSelect,
  onGlossary,
}: {
  fixture: Fixture;
  filters: RackFilters;
  setFilters: (f: RackFilters) => void;
  text: string;
  setText: (s: string) => void;
  result: RackFilterResult;
  onConcept: (ids: readonly string[] | null) => void;
  onSelect: (id: string) => void;
  onGlossary?: (() => void) | undefined;
}) {
  const textId = useId();
  const suggestions = text.trim().length >= 2 ? suggest(text) : [];

  const values = (facet: FilterFacet): readonly string[] => (filters[facet] ?? []) as readonly string[];
  const toggle = (facet: FilterFacet, value: string): void => {
    const current = values(facet);
    const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
    const copy: Record<string, unknown> = { ...filters };
    if (next.length === 0) delete copy[facet];
    else copy[facet] = next;
    setFilters(copy as RackFilters);
  };
  const remove = (facet: FilterFacet): void => {
    const copy: Record<string, unknown> = { ...filters };
    delete copy[facet];
    setFilters(copy as RackFilters);
  };
  const active = result.activeFacets.filter((f): f is FilterFacet => f !== 'scenarioTime');
  const chips = active.flatMap((facet) => values(facet).map((v) => ({ facet, v })));

  const facetGroup = (facet: FilterFacet) => (
    <fieldset key={facet} className={styles.facet}>
      <legend>{FACET_LABELS[facet]}</legend>
      {result.facetValues[facet].map((v) => {
        const count = result.counts[facet][v] ?? 0;
        return (
          <label key={v} className={styles.facetValue} data-zero={count === 0 ? 'true' : 'false'}>
            <input type="checkbox" checked={values(facet).includes(v)} onChange={() => toggle(facet, v)} />
            <span>{facetValueLabel(facet, v, fixture)}</span>
            <span className={styles.count} aria-label={`${count} ${t.infraMatching}`}>
              {count}
            </span>
          </label>
        );
      })}
    </fieldset>
  );

  const matches = result.matchingGuestIds.length + result.matchingDeviceIds.length;

  return (
    <div className={styles.filters}>
      <p className={styles.muted}>{t.infraFiltersIntro}</p>
      <label htmlFor={textId} className={styles.fieldLabel}>
        {t.infraConceptSearch}
      </label>
      <input
        id={textId}
        type="search"
        className={styles.input}
        value={text}
        placeholder={t.infraConceptPlaceholder}
        autoComplete="off"
        onChange={(e) => {
          setText(e.target.value);
          if (e.target.value.trim().length < 2) onConcept(null);
        }}
      />
      {text.trim().length >= 2 && (
        <ul className={styles.suggestions} aria-label={t.infraSuggestions}>
          {suggestions.length === 0 && <li className={styles.muted}>{t.infraNoSuggestion}</li>}
          {suggestions.map((s) => (
            <li key={s.concept}>
              {s.note && <p className={styles.didYouMean}>{s.note}</p>}
              <div className={styles.suggestionRow}>
                <Button variant="ghost" onClick={() => onConcept(s.objects)}>
                  {s.label} <span className={styles.muted}>({s.objects.length})</span>
                </Button>
                {s.glossaryId && (
                  <GlossaryTerm id={s.glossaryId} onSelect={onSelect} onOpen={onGlossary}>
                    {t.infraWhatIsIt}
                  </GlossaryTerm>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {chips.length > 0 && (
        <div className={styles.chips} role="group" aria-label={t.infraActiveFilters}>
          {chips.map(({ facet, v }) => (
            <button key={`${facet}:${v}`} type="button" className={styles.chipBtn} onClick={() => toggle(facet, v)} aria-label={`${t.infraRemoveFilter} ${FACET_LABELS[facet]}: ${facetValueLabel(facet, v, fixture)}`}>
              {FACET_LABELS[facet]}: {facetValueLabel(facet, v, fixture)} <span aria-hidden="true">×</span>
            </button>
          ))}
          <Button variant="ghost" onClick={() => setFilters({})}>
            {t.infraClearAll}
          </Button>
        </div>
      )}

      <p className={styles.resultLine} role="status">
        {active.length === 0 ? (
          t.infraNoFilter
        ) : (
          <>
            <strong>{result.matchingGuestIds.length}</strong> {t.infraMatchingGuests}
            {result.matchingDeviceIds.length > 0 && (
              <>
                {' · '}
                <strong>{result.matchingDeviceIds.length}</strong> {t.infraMatchingDevices}
              </>
            )}
            {matches > 0 && result.highlightedAncestors.length > 0 && <span className={styles.muted}> · {t.infraAncestorsNote}</span>}
          </>
        )}
      </p>
      {result.message && (
        <div className={styles.emptyMsg} role="status">
          <p>{result.message}</p>
          {result.relaxable && result.relaxable !== 'scenarioTime' && (
            <Button onClick={() => remove(result.relaxable as FilterFacet)}>
              {t.infraTryRelaxing} {FACET_LABELS[result.relaxable]}
            </Button>
          )}
        </div>
      )}

      {VISIBLE.map((f) => facetGroup(f as FilterFacet))}
      <Disclosure summary={t.moreFilters}>
        {MORE.map((f) => facetGroup(f as FilterFacet))}
        <p className={styles.muted}>
          {FACET_LABELS.scenarioTime}: {t.infraScenarioTimeNote}{' '}
          {result.facetValues.scenarioTime.map((d) => (
            <span key={d}>
              <code>{d}</code> ({result.counts.scenarioTime[d] ?? 0}){' '}
            </span>
          ))}
        </p>
      </Disclosure>
    </div>
  );
}
