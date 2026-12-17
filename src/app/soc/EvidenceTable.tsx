/**
 * Central evidence table: facet controls, time window, group / count distinct / sort, text query,
 * visible summary, the records with both clocks, pin / rack / compare actions and the
 * "event → received copies → alerts" strip under the table.
 */
import { useId } from 'react';
import {
  MISSING_TIMESTAMP_LABEL,
  QUERY_SYNTAX_HELP,
  SOC_CASE_FACETS,
  alertsOfEvent,
  applyOp,
  caseFacts,
  changeKey,
  datasetOf,
  facetValues,
  formatClock,
  recordField,
  runTextQuery,
  summarize,
  toEpochMs,
  type Case,
  type CountField,
  type FacetId,
  type FilterField,
  type QueryResult,
  type QueryState,
  type ReceivedRecord,
  type RecordStatus,
} from '@/engine/soc';
import { t } from '@/content/ui/strings.en';
import { Button } from '@/app/common/Button';
import { Disclosure } from '@/app/common/Disclosure';
import { Select } from '@/app/common/Select';
import type { CaseSession } from './session';
import { Icon } from './Icons';
import { Term } from './Term';
import styles from './Soc.module.css';

export type SessionUpdate = (patch: Partial<CaseSession> | ((s: CaseSession) => CaseSession)) => void;

/** Coverage status of every row, derived from the distinct changes (same rule as the status facet). */
export function rowStatuses(c: Case): Map<string, RecordStatus> {
  const map = new Map<string, RecordStatus>();
  for (const ch of caseFacts(c).changes) {
    const status: RecordStatus = ch.conflict ? 'conflict' : ch.coverage.status;
    for (const id of ch.copies) map.set(id, status);
  }
  return map;
}

export function summaryLine(result: QueryResult, c: Case, query: QueryState): string {
  const s = summarize(result, datasetOf(c), query);
  return `${s.rowsRemaining} ${t.socRowsRemain} · ${s.excluded} ${t.socExcluded} · ${t.socClockWord}: ${s.clock} (${s.display === 'utc' ? 'UTC' : t.socDisplayOriginal.toLowerCase()})`;
}

const GROUP_FIELDS: readonly { value: FilterField | 'none'; label: string }[] = [
  { value: 'none', label: t.socNone },
  { value: 'asset', label: 'asset' },
  { value: 'folder', label: 'folder' },
  { value: 'eventId', label: 'event_id' },
  { value: 'alertId', label: 'alert_id' },
  { value: 'source', label: 'source' },
  { value: 'action', label: 'action' },
  { value: 'category', label: 'category' },
  { value: 'status', label: 'status' },
  { value: 'changeRef', label: 'change_ref' },
  { value: 'actor', label: 'actor' },
  { value: 'result', label: 'result' },
];

const COUNT_FIELDS: readonly { value: CountField | 'none'; label: string }[] = [
  { value: 'none', label: t.socNone },
  { value: 'change', label: t.socCountChange },
  { value: 'eventId', label: 'event_id' },
  { value: 'alertId', label: 'alert_id' },
  { value: 'rowId', label: 'row_id' },
  { value: 'asset', label: 'asset' },
  { value: 'folder', label: 'folder' },
  { value: 'changeRef', label: 'change_ref' },
  { value: 'actor', label: 'actor' },
];

type SortChoice = 'none' | 'event-asc' | 'event-desc' | 'ingestion-asc' | 'ingestion-desc' | 'field';
const SORT_CHOICES: readonly { value: SortChoice; label: string }[] = [
  { value: 'none', label: t.socNone },
  { value: 'event-asc', label: `${t.socSortEvent} · ${t.socSortAsc}` },
  { value: 'event-desc', label: `${t.socSortEvent} · ${t.socSortDesc}` },
  { value: 'ingestion-asc', label: `${t.socSortIngestion} · ${t.socSortAsc}` },
  { value: 'ingestion-desc', label: `${t.socSortIngestion} · ${t.socSortDesc}` },
];

const EXTRA_FIELDS: readonly { field: FilterField; label: string }[] = [
  { field: 'folder', label: 'folder' },
  { field: 'action', label: 'action' },
  { field: 'actor', label: 'actor' },
  { field: 'result', label: 'result' },
  { field: 'changeRef', label: 'change_ref' },
];

function withoutKey<K extends 'group' | 'countDistinct' | 'sort' | 'compare'>(q: QueryState, key: K): QueryState {
  const copy: QueryState = { ...q };
  delete copy[key];
  return copy;
}

export function EvidenceTable({
  c,
  session,
  update,
  result,
  highlightedRowIds,
  onSelectRow,
  onSelectAlert,
  onPin,
  onOpenRack,
}: {
  c: Case;
  session: CaseSession;
  update: SessionUpdate;
  result: QueryResult;
  highlightedRowIds: readonly string[];
  onSelectRow: (rowId: string) => void;
  onSelectAlert: (alertId: string) => void;
  onPin: (id: string) => void;
  onOpenRack?: ((assetId: string) => void) | undefined;
}) {
  const { query } = session;
  const dataset = datasetOf(c);
  const statuses = rowStatuses(c);
  const summary = summarize(result, dataset, query);
  const queryId = useId();
  const errorId = useId();
  const windowErrorId = useId();

  const selected = session.selectedRowId ? c.records.find((r) => r.rowId === session.selectedRowId) ?? null : null;
  const selectedKey = selected ? changeKey(selected) : null;
  const siblings = selected ? c.records.filter((r) => changeKey(r) === selectedKey && r.rowId !== selected.rowId).map((r) => r.rowId) : [];
  const relatedAlerts = selected ? alertsOfEvent(c, selected.source, selected.eventId) : [];

  const setQuery = (q: QueryState) => update({ query: q, queryError: null });

  const toggleValue = (field: FilterField, value: string, checked: boolean) => {
    const term = query.filters[field];
    const current = term && !term.negate ? term.values : [];
    const next = checked ? [...current, value] : current.filter((v) => v !== value);
    setQuery(next.length > 0 ? applyOp(query, { type: 'filter', field, values: next }) : applyOp(query, { type: 'removeFilter', field }));
  };
  const isChecked = (field: FilterField, value: string): boolean => {
    const term = query.filters[field];
    return !!term && !term.negate && term.values.includes(value);
  };

  const extraValues = (field: FilterField): { value: string; count: number }[] => {
    const counts = new Map<string, number>();
    for (const r of c.records) {
      const v = recordField(r, field, statuses);
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    return [...counts.entries()].map(([value, count]) => ({ value, count }));
  };

  const facetGroup = (id: string, label: string, field: FilterField, values: readonly { value: string; count: number }[]) => (
    <fieldset key={id} className={styles.facetGroup}>
      <legend className={styles.facetLegend}>{label}</legend>
      <div className={styles.facetItems}>
        {values.map((v) => (
          <label key={v.value || '(empty)'} className={styles.facetItem}>
            <input type="checkbox" checked={isChecked(field, v.value)} onChange={(e) => toggleValue(field, v.value, e.target.checked)} />
            <span className={styles.mono}>{v.value || t.socNoValue}</span>
            <span className={styles.muted}>({v.count})</span>
          </label>
        ))}
      </div>
    </fieldset>
  );

  const visibleFacets: readonly FacetId[] = ['source', 'asset', 'status'];

  const sortChoice: SortChoice = !query.sort
    ? 'none'
    : query.sort.field === 'time'
      ? (`${query.sort.clock}-${query.sort.direction}` as SortChoice)
      : 'field';

  const applyWindow = () => {
    const from = session.windowFrom.trim();
    const to = session.windowTo.trim();
    if (toEpochMs(from) === null || toEpochMs(to) === null) {
      update({ windowError: t.socWindowInvalid });
      return;
    }
    update({ windowError: null, query: applyOp(query, { type: 'timeWindow', from, to, clock: query.clock }), queryError: null });
  };

  const runText = () => {
    const res = runTextQuery(dataset, session.queryText, query);
    if (res.ok) update({ query: res.state, queryError: null });
    else update({ queryError: res.error });
  };

  type Highlight = 'selected' | 'sibling' | 'alert' | undefined;
  const highlightOf = (r: ReceivedRecord): Highlight => {
    if (r.rowId === session.selectedRowId) return 'selected';
    if (siblings.includes(r.rowId)) return 'sibling';
    if (highlightedRowIds.includes(r.rowId)) return 'alert';
    return undefined;
  };
  const HIGHLIGHT_CLASS: Record<NonNullable<Highlight>, string> = {
    selected: styles.rowSelected ?? '',
    sibling: styles.rowSibling ?? '',
    alert: styles.rowHighlight ?? '',
  };

  return (
    <div className={styles.pane}>
      <section aria-label={t.socFilters} className={styles.form}>
        <div className={styles.facets}>
          {SOC_CASE_FACETS.filter((f) => visibleFacets.includes(f.id) && f.field).map((f) =>
            facetGroup(f.id, f.label, f.field as FilterField, facetValues(dataset, f.id)),
          )}
        </div>
        <Disclosure summary={t.moreFilters}>
          <div className={styles.form}>
            <div className={styles.facets}>
              {facetGroup('category', SOC_CASE_FACETS.find((f) => f.id === 'category')?.label ?? 'category', 'category', facetValues(dataset, 'category'))}
              {EXTRA_FIELDS.map((f) => facetGroup(f.field, f.label, f.field, extraValues(f.field)))}
            </div>
            <div className={styles.controlsRow} role="group" aria-label={t.socTimeWindow}>
              <label className={styles.field}>
                <span>
                  {t.socFrom} ({query.clock})
                </span>
                <input
                  className={`${styles.input} ${styles.inputMono}`}
                  value={session.windowFrom}
                  onChange={(e) => update({ windowFrom: e.target.value })}
                  placeholder="2025-06-15T09:00:00Z"
                  aria-describedby={session.windowError ? windowErrorId : undefined}
                />
              </label>
              <label className={styles.field}>
                <span>{t.socTo}</span>
                <input
                  className={`${styles.input} ${styles.inputMono}`}
                  value={session.windowTo}
                  onChange={(e) => update({ windowTo: e.target.value })}
                  placeholder="2025-06-15T09:05:00Z"
                  aria-describedby={session.windowError ? windowErrorId : undefined}
                />
              </label>
              <Button onClick={applyWindow}>{t.socApplyWindow}</Button>
              {query.timeWindow && (
                <Button variant="ghost" onClick={() => setQuery(applyOp(query, { type: 'removeTimeWindow' }))}>
                  {t.socRemoveWindow}
                </Button>
              )}
            </div>
            {session.windowError && (
              <p id={windowErrorId} className={styles.error}>
                {session.windowError}
              </p>
            )}
            <div className={styles.controlsRow}>
              <Select
                label={t.socGroupBy}
                value={query.group ?? 'none'}
                options={GROUP_FIELDS}
                onChange={(v) => setQuery(v === 'none' ? withoutKey(query, 'group') : applyOp(query, { type: 'group', by: v }))}
              />
              <Select
                label={t.socCountDistinct}
                value={query.countDistinct ?? 'none'}
                options={COUNT_FIELDS}
                onChange={(v) => setQuery(v === 'none' ? withoutKey(query, 'countDistinct') : applyOp(query, { type: 'countDistinct', field: v }))}
              />
              <Select
                label={t.socSortBy}
                value={sortChoice}
                options={sortChoice === 'field' ? [...SORT_CHOICES, { value: 'field', label: `${query.sort?.field ?? ''} (query)` }] : SORT_CHOICES}
                onChange={(v) => {
                  if (v === 'none') setQuery(withoutKey(query, 'sort'));
                  else if (v !== 'field') {
                    const [clock, direction] = v.split('-') as ['event' | 'ingestion', 'asc' | 'desc'];
                    setQuery(applyOp(query, { type: 'sort', field: 'time', clock, direction }));
                  }
                }}
              />
            </div>
          </div>
        </Disclosure>
        <form
          className={styles.queryRow}
          onSubmit={(e) => {
            e.preventDefault();
            runText();
          }}
        >
          <label className={styles.field} htmlFor={queryId}>
            <span>
              <Term id="siem">{t.socQueryLabel}</Term>
            </span>
            <input
              id={queryId}
              className={`${styles.input} ${styles.inputMono}`}
              value={session.queryText}
              onChange={(e) => update({ queryText: e.target.value })}
              placeholder={t.socQueryPlaceholder}
              spellCheck={false}
              aria-describedby={session.queryError ? errorId : undefined}
              aria-invalid={session.queryError ? true : undefined}
            />
          </label>
          <Button type="submit">{t.socQueryRun}</Button>
          <Button variant="ghost" onClick={() => update({ query: applyOp(query, { type: 'clear' }), queryText: '', queryError: null, windowError: null })}>
            {t.clearAll}
          </Button>
        </form>
        {session.queryError && (
          <p id={errorId} className={styles.error}>
            {t.socQueryError} {session.queryError}
          </p>
        )}
        <Disclosure summary={t.socQuerySyntax}>
          <p className={`${styles.notice}`}>{t.socQueryNote}</p>
          <ul className={styles.help}>
            {QUERY_SYNTAX_HELP.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Disclosure>
      </section>

      <p className={styles.summary} data-testid="soc-summary">
        {summaryLine(result, c, query)}
      </p>
      {summary.rowsRemaining === 0 && summary.relaxable.length > 0 && (
        <div className={styles.relax}>
          <span>{t.socRelaxHint}</span>
          {summary.relaxable.map((r) => (
            <button
              key={r.id}
              type="button"
              className={styles.miniBtn}
              onClick={() =>
                setQuery(r.id === 'timeWindow' ? applyOp(query, { type: 'removeTimeWindow' }) : applyOp(query, { type: 'removeFilter', field: r.id as FilterField }))
              }
            >
              {r.label} → {r.rowsIfRemoved} {t.socRowsIfRemoved}
            </button>
          ))}
        </div>
      )}
      {result.distinctCount && (
        <p className={styles.small}>
          <strong>{t.socDistinctCount}</strong> {result.distinctCount.field === 'change' ? '(source, event_id)' : result.distinctCount.field}: {result.distinctCount.count}{' '}
          <span className={styles.mono}>[{result.distinctCount.values.join(', ')}]</span>
        </p>
      )}
      {result.groups && (
        <div>
          <strong className={styles.small}>{t.socGroups}</strong>
          <ul className={styles.groups}>
            {result.groups.map((g) => (
              <li key={g.key || '(empty)'}>
                <span className={styles.mono}>{g.key || t.socNoValue}</span>: {g.rowIds.length} {t.socRows} (<span className={styles.mono}>{g.rowIds.join(', ')}</span>) · {g.distinctChanges}{' '}
                {t.socDistinctChanges}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={styles.tableWrap} tabIndex={0}>
        <table className={styles.table}>
          <caption className="visually-hidden">{t.socEvidence}</caption>
          <thead>
            <tr>
              <th scope="col">{t.socColRow}</th>
              <th scope="col">{t.socColAlert}</th>
              <th scope="col">{t.socColSource}</th>
              <th scope="col">
                <Term id="source-event">{t.socColEvent}</Term>
              </th>
              <th scope="col">{t.socColAsset}</th>
              <th scope="col">{t.socColFolder}</th>
              <th scope="col">{t.socColAction}</th>
              <th scope="col">
                <Term id="event-time">{t.socColEventTime}</Term>
              </th>
              <th scope="col">
                <Term id="ingestion-time">{t.socColIngested}</Term>
              </th>
              <th scope="col">{t.socColChangeRef}</th>
              <th scope="col">
                <Term id="identity">{t.socColActor}</Term>
              </th>
              <th scope="col">{t.socColStatus}</th>
              <th scope="col">{t.socColActions}</th>
            </tr>
          </thead>
          <tbody>
            {result.rows.map((r) => {
              const isSelected = r.rowId === session.selectedRowId;
              const pinned = session.pinned.includes(r.rowId);
              const ambiguous = result.flags.ambiguousIdentities.includes(r.rowId);
              const eventText = formatClock(r.eventTime, { clock: query.display });
              const highlight = highlightOf(r);
              return (
                <tr
                  key={r.rowId}
                  className={highlight ? HIGHLIGHT_CLASS[highlight] : ''}
                  aria-selected={isSelected}
                  data-row-id={r.rowId}
                  data-highlight={highlight}
                  onClick={() => onSelectRow(r.rowId)}
                >
                  <th scope="row">
                    <button type="button" className={styles.rowButton} aria-pressed={isSelected} onClick={(e) => { e.stopPropagation(); onSelectRow(r.rowId); }}>
                      {r.rowId}
                    </button>
                  </th>
                  <td>
                    <button type="button" className={styles.rowButton} onClick={(e) => { e.stopPropagation(); onSelectAlert(r.alertId); }} aria-label={`${t.socSelectAlert} ${r.alertId}`}>
                      {r.alertId}
                    </button>
                  </td>
                  <td className={styles.mono}>{r.source}</td>
                  <td className={styles.mono}>{r.eventId}</td>
                  <td className={styles.mono}>{r.asset}</td>
                  <td>{r.folder}</td>
                  <td className={styles.mono}>{r.action}</td>
                  <td className={styles.mono}>{eventText === MISSING_TIMESTAMP_LABEL ? <span className={styles.flag}>{MISSING_TIMESTAMP_LABEL}</span> : eventText}</td>
                  <td className={styles.mono}>{r.ingestedUtc}</td>
                  <td className={styles.mono}>{r.changeRef ?? t.socNoValue}</td>
                  <td>
                    {r.actor ? (
                      <>
                        {r.actor.displayName}
                        {r.actor.userId ? <span className={`${styles.mono} ${styles.muted}`}> ({r.actor.userId})</span> : null}
                        {ambiguous && <span className={styles.flag}>{t.socDisplayNameOnly}</span>}
                      </>
                    ) : (
                      <span className={styles.muted}>{t.socNoValue}</span>
                    )}
                  </td>
                  <td>{statuses.get(r.rowId) ?? ''}</td>
                  <td>
                    <span className={styles.rowActions}>
                      <button
                        type="button"
                        className={`${styles.miniBtn} ${pinned ? styles.miniBtnOn : ''}`}
                        aria-pressed={pinned}
                        onClick={(e) => { e.stopPropagation(); onPin(r.rowId); }}
                      >
                        <Icon name="pin" size={14} className={styles.icon} />
                        {pinned ? t.socPinned : t.socPin}
                      </button>
                      {onOpenRack && (
                        <button type="button" className={styles.miniBtn} onClick={(e) => { e.stopPropagation(); onOpenRack(r.asset); }}>
                          <Icon name="rack" size={14} className={styles.icon} />
                          {t.socOpenInRack}
                        </button>
                      )}
                      <button
                        type="button"
                        className={styles.miniBtn}
                        disabled={!selected || isSelected}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (selected) setQuery(applyOp(query, { type: 'compare', rowIds: [selected.rowId, r.rowId] }));
                        }}
                      >
                        {t.socCompare}
                      </button>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {result.comparison && (
        <div className={styles.tableWrap}>
          <table className={styles.table} style={{ minWidth: 0 }}>
            <caption className={`${styles.small}`} style={{ textAlign: 'left', padding: 4 }}>
              <strong>{t.socComparison}</strong> {result.comparison.rowIds[0]} / {result.comparison.rowIds[1]} ·{' '}
              <button type="button" className={styles.miniBtn} onClick={() => setQuery(withoutKey(query, 'compare'))}>
                {t.close}
              </button>
            </caption>
            <thead>
              <tr>
                <th scope="col">field</th>
                <th scope="col">{result.comparison.rowIds[0]}</th>
                <th scope="col">{result.comparison.rowIds[1]}</th>
                <th scope="col">—</th>
              </tr>
            </thead>
            <tbody>
              {result.comparison.fields.map((f) => (
                <tr key={f.field}>
                  <th scope="row" className={styles.mono}>{f.field}</th>
                  <td className={styles.mono}>{f.a}</td>
                  <td className={styles.mono}>{f.b}</td>
                  <td>{f.same ? t.socSame : <strong>{t.socDiffers}</strong>}</td>
                </tr>
              ))}
              <tr>
                <th scope="row">{t.socEarlierEvent}</th>
                <td colSpan={3} className={styles.mono}>{result.comparison.earlierByEvent ?? t.socUnknownOrder}</td>
              </tr>
              <tr>
                <th scope="row">{t.socEarlierIngestion}</th>
                <td colSpan={3} className={styles.mono}>{result.comparison.earlierByIngestion ?? t.socUnknownOrder}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      <div className={styles.related} aria-live="off" data-testid="soc-related">
        <strong>{t.socRelated}</strong>
        {selected ? (
          <>
            <span className={styles.relatedGroup}>
              <Term id="source-event">{t.socRelatedEvent}</Term>
              <span className={styles.idChip}>{selectedKey}</span>
            </span>
            <span className={styles.arrow} aria-hidden="true">→</span>
            <span className={styles.relatedGroup}>
              <Term id="received-copy">{t.socRelatedCopies}</Term>
              {[selected.rowId, ...siblings].map((id) => (
                <button key={id} type="button" className={`${styles.idChip} ${styles.idChipBtn} ${id === selected.rowId ? styles.idChipOn : ''}`} onClick={() => onSelectRow(id)}>
                  {id}
                </button>
              ))}
            </span>
            <span className={styles.arrow} aria-hidden="true">→</span>
            <span className={styles.relatedGroup}>
              <Term id="alert">{t.socRelatedAlerts}</Term>
              {relatedAlerts.map((a) => (
                <button key={a.alertId} type="button" className={`${styles.idChip} ${styles.idChipBtn} ${a.alertId === session.selectedAlertId ? styles.idChipOn : ''}`} onClick={() => onSelectAlert(a.alertId)}>
                  {a.alertId}
                </button>
              ))}
            </span>
          </>
        ) : (
          <span className={styles.muted}>{t.socSelectRowHint}</span>
        )}
      </div>
    </div>
  );
}
