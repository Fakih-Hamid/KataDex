/** Date-only helpers (YYYY-MM-DD). No Date.now(): callers pass `today`. */
import type { DateOnly } from '../shared/types.ts';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isDateOnly(s: unknown): s is DateOnly {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && toDateOnly(t) === s;
}

function toDateOnly(utcMs: number): DateOnly {
  return new Date(utcMs).toISOString().slice(0, 10);
}

function toMs(d: DateOnly): number {
  return Date.parse(`${d}T00:00:00Z`);
}

export function addDays(d: DateOnly, days: number): DateOnly {
  return toDateOnly(toMs(d) + days * 86_400_000);
}

/** Signed day difference `b - a`. */
export function daysBetween(a: DateOnly, b: DateOnly): number {
  return Math.round((toMs(b) - toMs(a)) / 86_400_000);
}

export function compareDates(a: DateOnly, b: DateOnly): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Tiny deterministic PRNG (mulberry32) for seeded shuffles. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  const rnd = seededRandom(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}
