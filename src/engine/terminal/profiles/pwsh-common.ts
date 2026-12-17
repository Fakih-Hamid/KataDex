/**
 * Helpers shared by every PowerShell cmdlet, in the core profile and in the families: parameter binding
 * with prefix matching (as PowerShell binds `-Rec` to `-Recurse`), ConciseView error wording, and the
 * default table view of file-system items.
 */
import type { Run } from '../exec.ts';
import type { VfsNode, WordToken } from '../types.ts';
import { fileSize, nodeStat, sortNtfs } from '../vfs.ts';
import { pwshShortDate, pwshShortTime } from './format.ts';

// ───────────────────────────── Parameter binding ─────────────────────────────

export interface ParamSpec {
  /** Parameters taking a value, in positional order (positional binding fills them left to right). */
  readonly named: readonly string[];
  readonly positional: readonly string[];
  readonly switches: readonly string[];
}

export interface Bound {
  readonly values: Readonly<Record<string, WordToken>>;
  readonly switches: ReadonlySet<string>;
}

export type BindResult = { readonly ok: true; readonly bound: Bound } | { readonly ok: false };

export function matchParam(name: string, candidates: readonly string[]): string | 'ambiguous' | undefined {
  const lower = name.toLowerCase();
  const exact = candidates.find((c) => c.toLowerCase() === lower);
  if (exact) return exact;
  const prefixed = candidates.filter((c) => c.toLowerCase().startsWith(lower));
  if (prefixed.length === 1) return prefixed[0];
  if (prefixed.length > 1) return 'ambiguous';
  return undefined;
}

export function bindParams(cmdlet: string, args: readonly WordToken[], spec: ParamSpec, run: Run): BindResult {
  const values: Record<string, WordToken> = {};
  const switches = new Set<string>();
  const positional: WordToken[] = [];
  const all = [...spec.named, ...spec.switches];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg) break;
    if (!arg.quoted && /^-[A-Za-z]/.test(arg.value)) {
      const match = matchParam(arg.value.slice(1), all);
      if (match === undefined) {
        run.err(`${cmdlet}: A parameter cannot be found that matches parameter name '${arg.value.slice(1)}'.\n`);
        run.error('unknown-parameter', `${cmdlet}: unknown parameter ${arg.value}`);
        run.status = 1;
        return { ok: false };
      }
      if (match === 'ambiguous') {
        run.err(`${cmdlet}: Parameter cannot be processed because the parameter name '${arg.value.slice(1)}' is ambiguous.\n`);
        run.error('unknown-parameter', `${cmdlet}: ambiguous parameter ${arg.value}`);
        run.status = 1;
        return { ok: false };
      }
      if (spec.switches.includes(match)) {
        switches.add(match);
        continue;
      }
      const value = args[i + 1];
      if (!value || (!value.quoted && /^-[A-Za-z]/.test(value.value))) {
        run.err(`${cmdlet}: Missing an argument for parameter '${match}'. Specify a parameter of type 'System.String' and try again.\n`);
        run.error('unknown-parameter', `${cmdlet}: missing argument for -${match}`);
        run.status = 1;
        return { ok: false };
      }
      values[match] = value;
      i += 1;
      continue;
    }
    positional.push(arg);
  }
  const free = spec.positional.filter((p) => !(p in values));
  for (const tok of positional) {
    const slot = free.shift();
    if (!slot) {
      run.err(
        `${cmdlet}: A positional parameter cannot be found that accepts argument '${tok.value}'.\n`,
      );
      run.error('too-many-arguments', `${cmdlet}: unexpected positional argument ${tok.value}`);
      run.status = 1;
      return { ok: false };
    }
    values[slot] = tok;
  }
  return { ok: true, bound: { values, switches } };
}

export function notFound(cmdlet: string, fullPath: string, run: Run): void {
  run.err(`${cmdlet}: Cannot find path '${fullPath}' because it does not exist.\n`);
  run.error('no-such-path', `${cmdlet}: cannot find path ${fullPath}`);
  run.status = 1;
}

export function unknownDrive(cmdlet: string, drive: string, run: Run): void {
  run.err(`${cmdlet}: Cannot find drive. A drive with the name '${drive}' does not exist.\n`);
  run.error('no-such-path', `${cmdlet}: unknown drive ${drive}`);
  run.status = 1;
}

export function driveOf(token: WordToken): string {
  const m = /^([A-Za-z]):/.exec(token.value);
  return (m?.[1] ?? 'C').toUpperCase();
}

// ───────────────────────────── Table rendering ─────────────────────────────

/** PowerShell 7 Mode column: [d|l|-][a|-][r|-][h|-][s|-]. */
export function pwshMode(node: VfsNode, run: Run): string {
  const st = nodeStat(run.vfs, node, { owner: 'user', group: 'Users' });
  const a = st.attributes;
  const kind = node.kind === 'dir' ? 'd' : node.kind === 'link' ? 'l' : '-';
  return `${kind}${a.includes('A') ? 'a' : '-'}${a.includes('R') ? 'r' : '-'}${a.includes('H') ? 'h' : '-'}${a.includes('S') ? 's' : '-'}`;
}

function stampOf(node: VfsNode, run: Run): { date: string; time: string } {
  const mtime = node.meta?.mtime;
  if (!mtime) return run.vfs.timestamp;
  const [date = run.vfs.timestamp.date, time = run.vfs.timestamp.time] = mtime.split(' ');
  return { date, time };
}

export function itemRow(node: VfsNode, run: Run): string {
  const mode = pwshMode(node, run);
  const ts = stampOf(node, run);
  const lwt = `${pwshShortDate(ts).padStart(10)}  ${pwshShortTime(ts).padStart(8)}`;
  const length = node.kind === 'file' ? String(fileSize(node)) : '';
  const name = node.kind === 'link' ? `${node.name} -> ${node.target}` : node.name;
  return `${mode.padEnd(7)} ${lwt.padStart(26)} ${length.padStart(14)} ${name}`;
}

export const ITEM_HEADER = 'Mode                 LastWriteTime         Length Name\n----                 -------------         ------ ----\n';

export function itemTable(directory: string, nodes: readonly VfsNode[], run: Run): string {
  if (nodes.length === 0) return '';
  return `\n    Directory: ${directory}\n\n${ITEM_HEADER}${nodes.map((n) => itemRow(n, run)).join('\n')}\n\n`;
}

export function sortedChildren(node: Extract<VfsNode, { kind: 'dir' }>): VfsNode[] {
  const order = sortNtfs(node.children.map((c) => c.name));
  return order.flatMap((name) => node.children.filter((c) => c.name === name));
}

