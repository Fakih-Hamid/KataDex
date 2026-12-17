/** Compact builders for drill data. Column spec: `key`, `key:Label`; a leading `#` marks a monospace column. */
import type { DrillColumn, DrillTable } from '../drill-types.ts';

function column(spec: string): DrillColumn {
  const mono = spec.startsWith('#');
  const body = mono ? spec.slice(1) : spec;
  const [key = body, label] = body.split(':');
  const c: DrillColumn = { key, label: label ?? key };
  if (mono) c.mono = true;
  return c;
}

/** A table whose first column is the row id. */
export function tbl(
  id: string,
  title: string,
  columns: readonly string[],
  rows: readonly (readonly string[])[],
  opts: { timeKey?: string; note?: string } = {},
): DrillTable {
  const cols = columns.map(column);
  const t: DrillTable = {
    id,
    title,
    columns: cols,
    rows: rows.map((cells) => ({ id: cells[0] ?? '', cells: Object.fromEntries(cols.map((c, i) => [c.key, cells[i] ?? ''])) })),
  };
  if (opts.timeKey) t.timeKey = opts.timeKey;
  if (opts.note) t.note = opts.note;
  return t;
}

/** Options for a choose ask from `[id, label]` pairs. */
export function opts(...pairs: readonly (readonly [string, string])[]): { id: string; label: string }[] {
  return pairs.map(([id, label]) => ({ id, label }));
}
