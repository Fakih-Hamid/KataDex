/**
 * Stateful view for text-search and read-file scenarios: the file's lines, numbered, with the rows
 * selected by the last `search` event highlighted exactly as the event says. Lines appear only after a
 * command has printed or searched the file, so the view never reveals an answer the shell did not show.
 */
import { t } from '@/content/ui/strings.en';
import { baseName, lookup, splitLines, type TerminalEvent, type TerminalState } from '@/engine/terminal';
import styles from './Terminal.module.css';

export function FileView({ state, filePath, trace }: { state: TerminalState; filePath: string; trace: readonly TerminalEvent[] }) {
  const found = lookup(state.vfs, filePath);
  const name = baseName(filePath, state.vfs.style) || filePath;
  const same = (a: string, b: string) => (state.vfs.caseSensitive ? a === b : a.toLowerCase() === b.toLowerCase());

  let shown = false;
  let lastSearch: { matched: ReadonlySet<number>; pattern: string; ignoreCase: boolean; invert: boolean } | null = null;
  for (const ev of trace) {
    if (ev.type === 'file-read' && same(ev.path, found?.canonicalPath ?? filePath)) {
      shown = true;
      lastSearch = null;
    }
    if (ev.type === 'search') {
      const f = ev.files.find((x) => same(x.path, found?.canonicalPath ?? filePath));
      if (f) {
        shown = true;
        lastSearch = { matched: new Set(f.matchedLines), pattern: ev.pattern, ignoreCase: ev.ignoreCase, invert: ev.invert };
      }
    }
  }

  const lines = found && found.node.kind === 'file' ? splitLines(found.node.content) : [];

  return (
    <section className={styles.fileView} aria-label={`${t.termFileView}: ${name}`}>
      <header className={styles.fileHead}>
        <span className={`${styles.fileName} mono`}>{name}</span>
        {lastSearch && (
          <span className={styles.fileSearchTag}>
            "{lastSearch.pattern}" · {lastSearch.ignoreCase ? 'ignoring case' : 'exact case'}
            {lastSearch.invert ? ' · inverted' : ''} · {lastSearch.matched.size} {t.termFileMatched}
          </span>
        )}
      </header>
      {!shown ? (
        <p className={styles.fileEmpty}>{t.termFileViewEmpty}</p>
      ) : (
        <ol className={styles.fileLines}>
          {lines.map((text, i) => {
            const n = i + 1;
            const hit = lastSearch?.matched.has(n) ?? false;
            return (
              <li key={n} className={`${styles.fileLine} ${hit ? styles.fileLineHit : ''}`} data-line={n} data-matched={hit ? 'true' : undefined}>
                <span className={styles.lineNo} aria-label={`${t.termFileLine} ${n}`}>
                  {n}
                </span>
                <span className="mono">{text}</span>
                {hit && <span className="visually-hidden"> ({t.termFileMatched})</span>}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
