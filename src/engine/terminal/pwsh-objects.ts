/**
 * Minimal PowerShell object model for pipelines: cmdlets may emit objects (`Run.outObjects`) that travel
 * through `|` as objects and are formatted only when they reach the host or a file. A string object
 * carries `text`. Formatting follows the default views loosely: strings one per line, objects with up to
 * four properties as a table, more as a list.
 */
export type PsValue = string | number | boolean | null;

export interface PsObject {
  /** .NET type name shown by Get-Member, e.g. `System.String`, `System.IO.FileInfo`. */
  readonly typeName: string;
  readonly props: Readonly<Record<string, PsValue>>;
  /** String form (for System.String objects and ToString()). */
  readonly text?: string;
  /** Members that exist but are not part of the default view (FileInfo.FullName, .Extension…). */
  readonly extra?: Readonly<Record<string, PsValue>>;
}

export function psString(text: string): PsObject {
  return { typeName: 'System.String', props: { Length: text.length }, text };
}

function cell(v: PsValue): string {
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  return String(v);
}

/** Default host formatting. */
export function formatObjects(objects: readonly PsObject[]): string {
  if (objects.length === 0) return '';
  if (objects.every((o) => o.text !== undefined)) return objects.map((o) => o.text).join('\n') + '\n';
  const first = objects[0]!;
  const keys = Object.keys(first.props);
  if (keys.length > 4) {
    const width = Math.max(...keys.map((k) => k.length));
    return '\n' + objects.map((o) => keys.map((k) => `${k.padEnd(width)} : ${cell(o.props[k] ?? null)}`).join('\n')).join('\n\n') + '\n\n';
  }
  const widths = keys.map((k) => Math.max(k.length, ...objects.map((o) => cell(o.props[k] ?? null).length)));
  const row = (vals: string[]) => vals.map((v, i) => (i === vals.length - 1 ? v : v.padEnd(widths[i] ?? 0))).join(' ').trimEnd();
  const header = row(keys);
  const rule = row(keys.map((k, i) => '-'.repeat(Math.max(k.length, i === keys.length - 1 ? k.length : k.length))));
  return `\n${header}\n${rule}\n${objects.map((o) => row(keys.map((k) => cell(o.props[k] ?? null)))).join('\n')}\n\n`;
}
