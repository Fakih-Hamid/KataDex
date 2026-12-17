/**
 * The SOC drill console: one fictional evidence set in analyst-console chrome (title bar, scenario clock,
 * policy, alert queue, evidence tables with a filter, a UTC timeline, an inert message) and a notebook where
 * the learner answers. The learner acts in the tool: picks alerts or rows, orders items, or chooses an option.
 * Grading happens in the parent (engine `gradeDrill`); this component only collects the answer.
 * View state (tab, filters, timeline) survives chained drills on the same evidence set.
 */
import { useEffect, useMemo, useState } from 'react';
import { filterRows, referenceAnswer, timelineOf, type Drill, type DrillTable, type EvidenceSet } from '@/engine/soc';
import { t } from '@/content/ui/strings.en';
import { Button } from '@/app/common/Button';
import { Disclosure } from '@/app/common/Disclosure';
import k from './SocKata.module.css';

type Tab = string; // table id or 'timeline'

export interface DrillConsoleProps {
  evidence: EvidenceSet;
  drill: Drill;
  /** 0–3; level 3 marks the reference answer in the tool. */
  hintLevel: number;
  /** The drill is solved: inputs are frozen until the next one. */
  locked: boolean;
  /** Bumps after a wrong answer: the selection is cleared. */
  missNonce: number;
  onSubmit: (answer: readonly string[]) => void;
}

function pickableIds(e: EvidenceSet, d: Drill): ReadonlySet<string> {
  if (d.ask.kind !== 'pick') return new Set();
  const from = d.ask.from;
  if (from === 'alerts') return new Set((e.alerts ?? []).map((a) => a.id));
  if (from === 'any') return new Set(e.tables.flatMap((tb) => tb.rows.map((r) => r.id)));
  return new Set(e.tables.find((tb) => tb.id === from)?.rows.map((r) => r.id) ?? []);
}

function initialOrder(d: Drill): string[] {
  return d.ask.kind === 'order' ? d.ask.items.map((i) => i.id) : [];
}

export function DrillConsole({ evidence, drill, hintLevel, locked, missNonce, onSubmit }: DrillConsoleProps) {
  const [tab, setTab] = useState<Tab>(evidence.tables[0]?.id ?? 'timeline');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [order, setOrder] = useState<readonly string[]>(() => initialOrder(drill));

  // A new drill: fresh answer; jump to the table the learner must pick from.
  useEffect(() => {
    setPicked([]);
    setOrder(initialOrder(drill));
    if (drill.ask.kind === 'pick' && drill.ask.from !== 'alerts' && drill.ask.from !== 'any') setTab(drill.ask.from);
  }, [drill]);
  useEffect(() => {
    if (missNonce > 0) setPicked([]);
  }, [missNonce]);

  const pickable = useMemo(() => pickableIds(evidence, drill), [evidence, drill]);
  const hinted = useMemo(() => new Set(hintLevel >= 3 ? referenceAnswer(drill) : []), [hintLevel, drill]);
  const count = drill.ask.kind === 'pick' ? drill.ask.count : 0;
  const timeline = useMemo(() => timelineOf(evidence), [evidence]);
  const hasTimeline = timeline.length > 0;

  const togglePick = (id: string) => {
    if (locked) return;
    if (count === 1) {
      setPicked([id]);
      onSubmit([id]);
      return;
    }
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= count ? [...p.slice(1), id] : [...p, id]));
  };

  const pickButton = (id: string) =>
    pickable.has(id) ? (
      <button type="button" className={k.pickBtn} aria-pressed={picked.includes(id)} aria-label={`${t.socKataPick} ${id}`} disabled={locked} onClick={() => togglePick(id)} data-pick={id}>
        {picked.includes(id) ? t.socKataUnpick : t.socKataPick}
      </button>
    ) : null;

  const table = (tb: DrillTable) => {
    const q = filters[tb.id] ?? '';
    const res = filterRows(tb, q);
    const anyPick = tb.rows.some((r) => pickable.has(r.id));
    return (
      <div className={k.notebook}>
        {tb.note !== undefined && <p className={k.tableNote}>{tb.note}</p>}
        <div className={k.filterRow}>
          <label htmlFor={`f-${evidence.id}-${tb.id}`}>{t.socKataFilter}</label>
          <input
            id={`f-${evidence.id}-${tb.id}`}
            value={q}
            placeholder={t.socKataFilterPlaceholder}
            aria-invalid={res.error !== null}
            spellCheck={false}
            autoComplete="off"
            onChange={(ev) => setFilters((f) => ({ ...f, [tb.id]: ev.target.value }))}
          />
          {q !== '' && (
            <button type="button" className={k.pickBtn} onClick={() => setFilters((f) => ({ ...f, [tb.id]: '' }))}>
              {t.socKataFilterClear}
            </button>
          )}
          <span className={k.muted} data-testid="soc-kata-rows">
            {res.rows.length}/{tb.rows.length} {t.socKataRows}
          </span>
        </div>
        {res.error !== null && <p className={k.filterError}>{res.error}</p>}
        <div className={k.tableWrap}>
          <table className={k.table}>
            <thead>
              <tr>
                {anyPick && <th scope="col">{t.socKataPick}</th>}
                {tb.columns.map((c) => (
                  <th key={c.key} scope="col">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {res.rows.map((r) => (
                <tr key={r.id} data-row-id={r.id} data-picked={picked.includes(r.id)} data-hint={hinted.has(r.id)}>
                  {anyPick && <td>{pickButton(r.id)}</td>}
                  {tb.columns.map((c) => {
                    const v = r.cells[c.key] ?? '';
                    return (
                      <td key={c.key} className={`${c.mono ? k.mono : ''} ${v.length > 40 ? k.wrap : ''}`}>
                        {v}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  const queue = evidence.alerts;
  const ask = drill.ask;

  return (
    <div className={k.console} data-testid="soc-drill-console" data-evidence={evidence.id}>
      <div className={k.titleBar}>
        <span className={k.winDots} aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className={k.winTitle}>{evidence.title}</span>
        <span className={k.clock}>
          <span className="visually-hidden">{t.socScenarioClock}: </span>
          {evidence.clockUtc}
        </span>
      </div>
      <div className={k.body}>
        <div className={k.topRow}>
          <Disclosure summary={t.socKataContext}>
            <p className={k.tableNote}>{evidence.context}</p>
          </Disclosure>
          {evidence.policy !== undefined && (
            <ul className={k.policy} aria-label={t.socKataPolicy}>
              {evidence.policy.map((p) => (
                <li key={p.id}>
                  <b>{p.id}</b>
                  {p.text}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className={k.grid} data-queue={queue !== undefined}>
          {queue !== undefined && (
            <section className={k.pane} aria-label={t.socQueue}>
              <h3 className={k.paneTitle}>
                {t.socQueue} · {queue.length}
              </h3>
              <ul className={k.queue}>
                {queue.map((a) => (
                  <li key={a.id} className={k.alert} data-alert-id={a.id} data-picked={picked.includes(a.id)} data-hint={hinted.has(a.id)}>
                    <span className={k.alertTitle}>
                      <span className={k.alertId}>{a.id}</span>
                      {a.title}
                    </span>
                    <span className={k.alertMeta}>
                      <span className={k.sev} data-sev={a.severity} title={t.socSeveritySupplied}>
                        {a.severity}
                      </span>
                      <span>{a.asset}</span>
                      {(a.meta ?? []).map((m) => (
                        <span key={m}>{m}</span>
                      ))}
                      {pickButton(a.id)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className={k.pane} aria-label={t.socEvidence}>
            {evidence.message !== undefined && (
              <div className={k.message} aria-label={t.socKataMessage} role="group">
                <span className={k.paneTitle}>{t.socKataMessage}</span>
                <dl>
                  {evidence.message.headers.map((h) => (
                    <div key={h.name} style={{ display: 'contents' }}>
                      <dt>{h.name}:</dt>
                      <dd>{h.value}</dd>
                    </div>
                  ))}
                </dl>
                {evidence.message.body.map((line, i) => (
                  <p key={i}>{line}</p>
                ))}
              </div>
            )}
            <div className={k.tabs} role="tablist" aria-label={t.socEvidence}>
              {evidence.tables.map((tb) => (
                <button key={tb.id} type="button" role="tab" className={k.tab} aria-selected={tab === tb.id} onClick={() => setTab(tb.id)}>
                  {tb.title}
                </button>
              ))}
              {hasTimeline && (
                <button type="button" role="tab" className={k.tab} aria-selected={tab === 'timeline'} onClick={() => setTab('timeline')}>
                  {t.socKataTimelineUtc}
                </button>
              )}
            </div>
            {tab === 'timeline' && hasTimeline ? (
              <ol className={k.timeline} aria-label={t.socKataTimelineUtc}>
                {timeline.map((e) => (
                  <li key={`${e.tableId}-${e.rowId}`} className={k.tlItem} data-picked={picked.includes(e.rowId)}>
                    <span className={k.tlTime}>{e.utc !== null ? e.utc.slice(11, 19) + 'Z' : '—'}</span>
                    <span className={k.tlBody}>
                      <b className={k.mono}>{e.rowId}</b> · {e.tableTitle} · {e.summary}{' '}
                      <span className={k.muted}>({e.original})</span> {pickButton(e.rowId)}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              (() => {
                const tb = evidence.tables.find((x) => x.id === tab) ?? evidence.tables[0];
                return tb !== undefined ? table(tb) : null;
              })()
            )}
          </section>

          <aside className={`${k.pane} ${k.notebook}`} aria-label={t.socNotebook}>
            <h3 className={k.paneTitle}>{t.socNotebook}</h3>
            <p className={k.goal}>{drill.goal}</p>
            {ask.kind === 'choose' &&
              (ask.strip === true ? (
                <p className={k.muted}>{t.socKataAnswerInStrip}</p>
              ) : (
                <div className={k.options} role="group" aria-label={drill.goal}>
                  {ask.options.map((o) => (
                    <Button key={o.id} className={k.option} disabled={locked} data-option-id={o.id} data-hint={hinted.has(o.id)} onClick={() => onSubmit([o.id])}>
                      {o.label}
                    </Button>
                  ))}
                </div>
              ))}
            {ask.kind === 'pick' && (
              <>
                <p className={k.muted}>
                  {t.socKataPickInEvidence} {count}
                </p>
                {count > 1 && (
                  <>
                    <p className={k.selection}>
                      {t.socKataSelected}: {picked.length > 0 ? picked.join(', ') : '—'}
                    </p>
                    <Button variant="primary" disabled={locked || picked.length !== count} onClick={() => onSubmit(picked)}>
                      {t.socKataCheck}
                    </Button>
                  </>
                )}
              </>
            )}
            {ask.kind === 'order' && (
              <>
                <p className={k.muted}>{t.socKataOrderHelp}</p>
                <ol className={k.order}>
                  {order.map((id, i) => {
                    const item = ask.items.find((x) => x.id === id);
                    return (
                      <li key={id} className={k.orderItem} data-order-id={id}>
                        <span>{item?.label ?? id}</span>
                        <button type="button" className={k.orderBtn} aria-label={`${t.socKataUp}: ${id}`} disabled={locked || i === 0} onClick={() => setOrder((o) => swap(o, i, i - 1))}>
                          ↑
                        </button>
                        <button type="button" className={k.orderBtn} aria-label={`${t.socKataDown}: ${id}`} disabled={locked || i === order.length - 1} onClick={() => setOrder((o) => swap(o, i, i + 1))}>
                          ↓
                        </button>
                      </li>
                    );
                  })}
                </ol>
                {hintLevel >= 3 && <p className={k.muted}>{referenceAnswer(drill).join(' → ')}</p>}
                <Button variant="primary" disabled={locked} onClick={() => onSubmit(order)}>
                  {t.socKataCheck}
                </Button>
              </>
            )}
          </aside>
        </div>
        <p className={k.tableNote}>{t.socDataNotice}</p>
      </div>
    </div>
  );
}

function swap(list: readonly string[], a: number, b: number): string[] {
  const next = [...list];
  const x = next[a];
  const y = next[b];
  if (x === undefined || y === undefined) return next;
  next[a] = y;
  next[b] = x;
  return next;
}
