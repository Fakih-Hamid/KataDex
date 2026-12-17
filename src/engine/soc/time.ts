/**
 * Clocks. ISO-8601 parsing without locale or Date.parse dependence.
 * Two clocks exist for every record: the event time (when the source says it happened, original offset kept)
 * and the ingestion time (when the SOC received the copy, UTC).
 */
import type { ActorLabel, Clock, ClockDisplay, ReceivedRecord } from './types.ts';

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;

export interface ParsedIso {
  epochMs: number;
  /** Offset in minutes east of UTC; 0 for `Z`. */
  offsetMinutes: number;
  /** The offset exactly as written: `Z`, `+02:00`… */
  offsetText: string;
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

/** Parse an ISO-8601 timestamp with an explicit offset. Returns `null` for missing or malformed values. */
export function parseIso(iso: string | null | undefined): ParsedIso | null {
  if (!iso) return null;
  const m = ISO_RE.exec(iso.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s, frac, off] = m;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = Number(h);
  const minute = Number(mi);
  const second = s ? Number(s) : 0;
  const millis = frac ? Number(frac.padEnd(3, '0').slice(0, 3)) : 0;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60) return null;
  let offsetMinutes = 0;
  if (off && off !== 'Z') {
    const sign = off.startsWith('-') ? -1 : 1;
    const oh = Number(off.slice(1, 3));
    const om = Number(off.slice(4, 6));
    offsetMinutes = sign * (oh * 60 + om);
  }
  const localMs = Date.UTC(year, month - 1, day, hour, minute, second, millis);
  return { epochMs: localMs - offsetMinutes * 60_000, offsetMinutes, offsetText: off ?? 'Z' };
}

/** Epoch milliseconds, or `null` when the timestamp is missing or malformed. */
export function toEpochMs(iso: string | null | undefined): number | null {
  return parseIso(iso)?.epochMs ?? null;
}

/** Format epoch milliseconds as canonical UTC `YYYY-MM-DDTHH:mm:ssZ`. */
export function formatUtc(epochMs: number): string {
  const d = new Date(epochMs);
  return (
    `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}Z`
  );
}

/** Normalise any offset timestamp to canonical UTC. `2025-06-15T11:00:00+02:00` → `2025-06-15T09:00:00Z`. */
export function toUtc(iso: string | null | undefined): string | null {
  const p = parseIso(iso);
  return p ? formatUtc(p.epochMs) : null;
}

export const MISSING_TIMESTAMP_LABEL = '(missing timestamp)';

/** Display a timestamp on the requested clock without altering the stored original. */
export function formatClock(iso: string | null | undefined, options: { clock: ClockDisplay }): string {
  if (!iso) return MISSING_TIMESTAMP_LABEL;
  if (options.clock === 'original') return iso;
  return toUtc(iso) ?? MISSING_TIMESTAMP_LABEL;
}

/** The timestamp a record carries for the given clock. */
export function clockValue(record: ReceivedRecord, clock: Clock): string | null {
  return clock === 'event' ? record.eventTime : record.ingestedUtc;
}

/**
 * Stable ascending sort on the chosen clock. Records without a usable timestamp keep their relative order
 * and go last, so a missing value never silently sorts "first".
 */
export function sortByClock<T extends ReceivedRecord>(records: readonly T[], clock: Clock): T[] {
  return records
    .map((record, index) => ({ record, index, epoch: toEpochMs(clockValue(record, clock)) }))
    .sort((a, b) => {
      if (a.epoch === null && b.epoch === null) return a.index - b.index;
      if (a.epoch === null) return 1;
      if (b.epoch === null) return -1;
      return a.epoch - b.epoch || a.index - b.index;
    })
    .map((x) => x.record);
}

/** Compare two records on one clock. Negative when `a` is earlier. `null` if either timestamp is missing. */
export function compareClock(a: ReceivedRecord, b: ReceivedRecord, clock: Clock): number | null {
  const ea = toEpochMs(clockValue(a, clock));
  const eb = toEpochMs(clockValue(b, clock));
  if (ea === null || eb === null) return null;
  return ea - eb;
}

/** Row ids whose timestamp on the given clock is missing or malformed. */
export function missingTimestamps(records: readonly ReceivedRecord[], clock: Clock = 'event'): string[] {
  return records.filter((r) => toEpochMs(clockValue(r, clock)) === null).map((r) => r.rowId);
}

export type IdentityFlag = 'none' | 'ambiguous' | 'resolved';

/**
 * A display name is a label, not an identity. Only a recorded user id resolves it.
 * Returns `ambiguous` when a record carries a display name without a user id.
 */
export function identityFlag(actor: ActorLabel | undefined): IdentityFlag {
  if (!actor) return 'none';
  return actor.userId ? 'resolved' : 'ambiguous';
}

/** Row ids whose actor label cannot be resolved to a user id. */
export function ambiguousIdentities(records: readonly ReceivedRecord[]): string[] {
  return records.filter((r) => identityFlag(r.actor) === 'ambiguous').map((r) => r.rowId);
}

/** Whether a UTC instant lies inside an inclusive window given as ISO strings. */
export function inWindow(iso: string | null, fromIso: string, toIso: string): boolean {
  const t = toEpochMs(iso);
  const from = toEpochMs(fromIso);
  const to = toEpochMs(toIso);
  if (t === null || from === null || to === null) return false;
  return t >= from && t <= to;
}
