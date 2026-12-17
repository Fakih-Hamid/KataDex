/** Deterministic en-US formatting helpers for the Windows profiles. No Intl, no clocks. */
import type { FixtureTimestamp } from '../types.ts';

function parts(ts: FixtureTimestamp): { year: string; month: number; day: number; hour: number; minute: string } {
  const [year = '2025', m = '06', d = '15'] = ts.date.split('-');
  const [h = '09', minute = '00'] = ts.time.split(':');
  return { year, month: Number(m), day: Number(d), hour: Number(h), minute };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function hour12(hour: number): { hour: number; suffix: 'AM' | 'PM' } {
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return { hour: h, suffix };
}

/** cmd.exe `dir` under the en-US culture: `06/15/2025  09:00 AM`. */
export function cmdDateTime(ts: FixtureTimestamp): string {
  const p = parts(ts);
  const h = hour12(p.hour);
  return `${pad2(p.month)}/${pad2(p.day)}/${p.year}  ${pad2(h.hour)}:${p.minute} ${h.suffix}`;
}

/** PowerShell short date `d` under en-US: `6/15/2025`. */
export function pwshShortDate(ts: FixtureTimestamp): string {
  const p = parts(ts);
  return `${p.month}/${p.day}/${p.year}`;
}

/** PowerShell short time `t` under en-US: `9:00 AM`. */
export function pwshShortTime(ts: FixtureTimestamp): string {
  const p = parts(ts);
  const h = hour12(p.hour);
  return `${h.hour}:${p.minute} ${h.suffix}`;
}

/** Thousands separators, en-US style. */
export function groupThousands(n: number): string {
  const digits = String(Math.trunc(Math.abs(n)));
  let out = '';
  for (let i = 0; i < digits.length; i += 1) {
    const fromEnd = digits.length - i;
    out += digits[i] ?? '';
    if (fromEnd > 1 && fromEnd % 3 === 1) out += ',';
  }
  return (n < 0 ? '-' : '') + out;
}
