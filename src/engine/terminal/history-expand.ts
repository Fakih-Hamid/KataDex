/**
 * bash/zsh history expansion (`!!`, `!n`, `!-n`, `!prefix`), done by the session on the submitted line
 * before it is parsed, as the real shells do. The expanded line is printed, stored in the history and run.
 */
export type BangResult = { readonly ok: true; readonly line: string; readonly changed: boolean } | { readonly ok: false; readonly event: string };

/**
 * bash/zsh history expansion of one line against the (already expanded) earlier entries: `!!`, `!n`,
 * `!-n`, `!prefix`. Single-quoted text is left alone. Returns the expanded line or the failing event.
 */
export function expandBang(line: string, earlier: readonly string[]): BangResult {
  let out = '';
  let changed = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i] ?? '';
    if (quote === "'") {
      if (c === "'") quote = null;
      out += c;
      continue;
    }
    if (c === '\\' && i + 1 < line.length) {
      out += c + (line[i + 1] ?? '');
      i += 1;
      continue;
    }
    if (c === "'" && quote === null) {
      quote = "'";
      out += c;
      continue;
    }
    if (c === '"') quote = quote === '"' ? null : '"';
    if (c === '!' && i + 1 < line.length) {
      const rest = line.slice(i + 1);
      let m: RegExpExecArray | null;
      let entry: string | undefined;
      let len = 0;
      if (rest.startsWith('!')) {
        entry = earlier[earlier.length - 1];
        len = 1;
        if (entry === undefined) return { ok: false, event: '!!' };
      } else if ((m = /^-(\d+)/.exec(rest))) {
        entry = earlier[earlier.length - Number(m[1])];
        len = m[0].length;
        if (entry === undefined || Number(m[1]) === 0) return { ok: false, event: `!${m[0]}` };
      } else if ((m = /^(\d+)/.exec(rest))) {
        entry = earlier[Number(m[1]) - 1];
        len = m[0].length;
        if (entry === undefined || Number(m[1]) === 0) return { ok: false, event: `!${m[0]}` };
      } else if ((m = /^([A-Za-z_./][^\s;|&<>()]*)/.exec(rest))) {
        const prefix = m[1] ?? '';
        entry = [...earlier].reverse().find((e) => e.startsWith(prefix));
        len = m[0].length;
        if (entry === undefined) return { ok: false, event: `!${prefix}` };
      }
      if (entry !== undefined) {
        out += entry;
        i += len;
        changed = true;
        continue;
      }
    }
    out += c;
  }
  return { ok: true, line: out, changed };
}


/** The error the shell prints for a failed expansion (the line is then not run and not stored). */
export function bangError(dialect: 'bash' | 'zsh', event: string): string {
  const bare = event.replace(/^!/, '');
  if (dialect === 'zsh') return `zsh: ${/^-?\d+$/.test(bare) ? 'no such event' : 'event not found'}: ${bare}\n`;
  return `bash: ${event}: event not found\n`;
}
