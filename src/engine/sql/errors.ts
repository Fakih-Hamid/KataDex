/** Errors with SQLite-like wording plus one friendly hint. */
import type { SqlErrorCode } from './types.ts';

export class SqlError extends Error {
  readonly code: SqlErrorCode;
  readonly hint: string | null;
  constructor(code: SqlErrorCode, message: string, hint: string | null) {
    super(message);
    this.code = code;
    this.hint = hint;
  }
}

function distance(a: string, b: string): number {
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0] ?? 0;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j] ?? 0;
      dp[j] = Math.min((dp[j] ?? 0) + 1, (dp[j - 1] ?? 0) + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length] ?? 0;
}

/** The closest known name, when it is close enough to be a typo. */
export function closest(name: string, known: readonly string[]): string | null {
  const low = name.toLowerCase();
  let best: string | null = null;
  let bestD = Infinity;
  for (const k of known) {
    const d = distance(low, k.toLowerCase());
    if (d < bestD) {
      bestD = d;
      best = k;
    }
  }
  if (best === null) return null;
  const limit = Math.max(1, Math.floor(low.length / 3));
  return bestD <= limit ? best : null;
}
