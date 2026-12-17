/** Column layouts for `ls` at a fixed terminal width. */

/** GNU coreutils `ls -C`: variable column widths, column-major fill, two spaces between columns. */
export function gnuColumns(names: readonly string[], width: number): string {
  if (names.length === 0) return '';
  const n = names.length;
  for (let cols = n; cols >= 1; cols -= 1) {
    const rows = Math.ceil(n / cols);
    if (cols > 1 && Math.ceil(n / (cols - 1)) === rows) continue; // same rows with fewer columns: try that instead
    const widths: number[] = [];
    for (let c = 0; c < cols; c += 1) {
      let w = 0;
      for (let r = 0; r < rows; r += 1) {
        const name = names[c * rows + r];
        if (name !== undefined) w = Math.max(w, name.length);
      }
      widths.push(w);
    }
    const total = widths.reduce((sum, w, i) => sum + w + (i < cols - 1 ? 2 : 0), 0);
    if (total <= width || cols === 1) {
      const lines: string[] = [];
      for (let r = 0; r < rows; r += 1) {
        let line = '';
        for (let c = 0; c < cols; c += 1) {
          const name = names[c * rows + r];
          if (name === undefined) break;
          const isLast = c === cols - 1 || names[(c + 1) * rows + r] === undefined;
          line += isLast ? name : name.padEnd((widths[c] ?? 0) + 2);
        }
        lines.push(line);
      }
      return lines.join('\n') + '\n';
    }
  }
  return names.join('\n') + '\n';
}

/** BSD `ls -C`: uniform column width (longest name + 1, rounded up to a tab stop), column-major fill. */
export function bsdColumns(names: readonly string[], width: number): string {
  if (names.length === 0) return '';
  const maxLen = Math.max(...names.map((n) => n.length));
  const colWidth = Math.ceil((maxLen + 1) / 8) * 8;
  const cols = Math.max(1, Math.floor(width / colWidth));
  if (cols <= 1) return names.join('\n') + '\n';
  const rows = Math.ceil(names.length / cols);
  const lines: string[] = [];
  for (let r = 0; r < rows; r += 1) {
    let line = '';
    for (let c = 0; c < cols; c += 1) {
      const name = names[c * rows + r];
      if (name === undefined) break;
      const isLast = c === cols - 1 || names[(c + 1) * rows + r] === undefined;
      line += isLast ? name : name.padEnd(colWidth);
    }
    lines.push(line);
  }
  return lines.join('\n') + '\n';
}
