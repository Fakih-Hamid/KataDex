/**
 * One table component for every grid of the SQL lab: results, previews and pipeline stages. Rows can be marked
 * (kept, dropped, unmatched, added, deleted), changed cells show old → new, NULL is a distinct grey token, and an
 * optional extra column carries a reason or a group's aggregates. The table scrolls inside its own box.
 */
import type { ReactNode } from 'react';
import { formatValue, type Value } from '@/engine/sql';
import { sq } from '@/content/ui/strings.sql';
import s from './Sql.module.css';

export type RowState = 'kept' | 'dropped' | 'unmatched' | 'added' | 'deleted';

export interface RowDeco {
  readonly state?: RowState;
  readonly className?: string;
  /** Values before an UPDATE: changed cells show old → new. */
  readonly before?: readonly Value[];
  /** Content of the extra column; `span` > 1 makes it cover the next rows, 0 skips the cell (covered). */
  readonly extra?: ReactNode;
  readonly span?: number;
}

export interface RelTableProps {
  readonly label: string;
  readonly columns: readonly string[];
  readonly rows: readonly { readonly tag?: string; readonly values: readonly Value[] }[];
  readonly showTags?: boolean;
  readonly deco?: (i: number) => RowDeco;
  readonly extraHeader?: string;
  /** Columns to underline as sort keys. */
  readonly keyColumns?: readonly number[];
  /** Index of the first column of the right side of a join, with the two side labels. */
  readonly split?: { readonly at: number; readonly left: string; readonly right: string };
  readonly max?: number;
  readonly testId?: string;
}

export function ValueCell({ v }: { v: Value }) {
  if (v === null) return <span className={s.null}>NULL</span>;
  return <>{formatValue(v)}</>;
}

export function RelTable({ label, columns, rows, showTags = false, deco, extraHeader, keyColumns = [], split, max = 300, testId }: RelTableProps) {
  const shown = rows.slice(0, max);
  const hasExtra = extraHeader !== undefined;
  const cellClass = (i: number, v: Value) => [typeof v === 'number' ? s.num : '', split !== undefined && i === split.at ? s.sideSplit : ''].join(' ').trim() || undefined;
  return (
    <div className={s.tableWrap} role="region" aria-label={label} tabIndex={0} data-testid={testId}>
      <table className={s.table}>
        <thead>
          {split !== undefined && (
            <tr className={s.sideRow}>
              {showTags && <th className={s.tag} />}
              <th colSpan={split.at}>{split.left}</th>
              <th colSpan={columns.length - split.at} className={s.sideSplit}>
                {split.right}
              </th>
              {hasExtra && <th />}
            </tr>
          )}
          <tr>
            {showTags && (
              <th className={s.tag} scope="col">
                {sq.tag}
              </th>
            )}
            {columns.map((c, i) => (
              <th key={i} scope="col" data-key={keyColumns.includes(i) || undefined} className={split !== undefined && i === split.at ? s.sideSplit : undefined}>
                {c}
              </th>
            ))}
            {hasExtra && <th scope="col">{extraHeader}</th>}
          </tr>
        </thead>
        <tbody>
          {shown.map((r, ri) => {
            const d = deco?.(ri) ?? {};
            return (
              <tr key={ri} data-state={d.state} className={d.className}>
                {showTags && <td className={s.tag}>{r.tag ?? String(ri + 1)}</td>}
                {r.values.map((v, ci) => {
                  const old = d.before?.[ci];
                  const changed = d.before !== undefined && formatValue(old ?? null) !== formatValue(v);
                  return (
                    <td key={ci} className={cellClass(ci, v)} data-key={keyColumns.includes(ci) || undefined} data-changed={changed || undefined}>
                      {changed && (
                        <span className={s.old}>
                          <ValueCell v={old ?? null} />
                        </span>
                      )}
                      {changed && '→ '}
                      <ValueCell v={v} />
                    </td>
                  );
                })}
                {hasExtra && d.span !== 0 && (
                  <td className={d.span !== undefined && d.span > 1 ? s.aggCell : s.reason} rowSpan={d.span !== undefined && d.span > 1 ? d.span : undefined}>
                    {d.extra}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length > shown.length && (
        <p className={s.empty}>
          +{rows.length - shown.length} {sq.moreRows}
        </p>
      )}
    </div>
  );
}
