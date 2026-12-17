/** Date-only helpers. Time is always an input; nothing here reads the clock. */
import type { DateOnly } from '../shared/types.ts';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDateOnly(value: string): value is DateOnly {
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  return back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d;
}

function toUtc(date: DateOnly): number {
  const m = DATE_RE.exec(date);
  if (!m) throw new Error(`Invalid date-only value: ${date}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function addDays(date: DateOnly, days: number): DateOnly {
  const d = new Date(toUtc(date) + days * 86_400_000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Signed number of days from `a` to `b` (positive when b is later). */
export function daysBetween(a: DateOnly, b: DateOnly): number {
  return Math.round((toUtc(b) - toUtc(a)) / 86_400_000);
}

/** Lexicographic comparison works for YYYY-MM-DD; kept explicit for readability. */
export function compareDates(a: DateOnly, b: DateOnly): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** "2025-06-14" → "14 June 2025" for learner-facing text. */
export function formatLongDate(date: DateOnly): string {
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const m = DATE_RE.exec(date);
  if (!m) return date;
  const month = months[Number(m[2]) - 1] ?? m[2];
  return `${Number(m[3])} ${month} ${m[1]}`;
}
