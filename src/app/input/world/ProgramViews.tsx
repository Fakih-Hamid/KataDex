/**
 * Views of the developer apps of the simulated computer: the generic code editor (palette, side bar,
 * search view, terminal panel, peek, rename, quick fixes, multi-cursor), vim and tmux inside a
 * terminal tab, and the DevTools pane of the browser. Pure views of engine state; no key handling.
 */
import { selectionRange, type CodeContent, type DevToolsState, type TermTab, type TextField, type TmuxState, type VimState } from '@/engine/input';
import { fixesHere, paletteItems, paletteMode, searchResults } from '@/engine/input/world/code';
import { devtoolsMatches } from '@/engine/input/world/apps';
import { t } from '@/content/ui/strings.en';
import s from './World.module.css';

function Field({ f }: { f: TextField }) {
  const [a, b] = selectionRange(f);
  return (
    <span className={s.field}>
      {a === b ? (
        <>
          {f.text.slice(0, f.focus)}
          <span className={s.caret} aria-hidden="true" />
          {f.text.slice(f.focus)}
        </>
      ) : (
        <>
          {f.text.slice(0, a)}
          <mark className={s.sel}>{f.text.slice(a, b)}</mark>
          {f.text.slice(b)}
        </>
      )}
    </span>
  );
}

/* ------------------------------------------------------------------ code editor */

export function CodeView({ c }: { c: CodeContent }) {
  const text = c.doc.text;
  const ranges = [{ anchor: c.doc.anchor, focus: c.doc.focus }, ...c.extra].map((r) => [Math.min(r.anchor, r.focus), Math.max(r.anchor, r.focus)] as const);
  const carets = new Set([c.doc.focus, ...c.extra.map((r) => r.focus)]);
  const inSel = (i: number) => ranges.some(([a, b]) => i >= a && i < b);
  const lines = text.split('\n');
  const caretLine = text.slice(0, c.doc.focus).split('\n').length - 1;
  const first = Math.max(0, Math.min(caretLine - 6, lines.length - 14));
  let offset = lines.slice(0, first).reduce((n, l) => n + l.length + 1, 0);
  const shown = lines.slice(first, first + 14);
  const doc = (
    <div className={s.codeDoc} aria-label={c.open[c.active]}>
      {shown.map((l, k) => {
        const start = offset;
        offset += l.length + 1;
        const n = first + k;
        return (
          <div key={n} className={s.codeLine}>
            <span className={s.gutter} aria-hidden="true">{n + 1}</span>
            {[...l].map((ch, j) => (
              <span key={j} className={inSel(start + j) ? s.sel : undefined}>
                {carets.has(start + j) && <span className={s.caret} aria-hidden="true" />}
                {ch}
              </span>
            ))}
            {carets.has(start + l.length) && <span className={s.caret} aria-hidden="true" />}
            {c.peek !== null && c.peek.line >= 0 && n === caretLine && (
              <div className={s.peek} role="note" aria-label={t.wxCodePeek}>
                {t.wxCodePeek}: {c.peek.file}:{c.peek.line + 1}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
  const mode = c.palette !== null ? paletteMode(c.palette.query.text) : null;
  const results = c.sidebar === 'search' ? searchResults(c) : [];
  return (
    <div className={s.code}>
      <div className={s.tabs} role="tablist" aria-label={t.wxTabs}>
        {c.open.map((name, i) => (
          <span key={name} role="tab" aria-selected={i === c.active} className={s.tab}>
            {name}
          </span>
        ))}
      </div>
      <div className={s.codeMain}>
        {c.sidebar !== null && (
          <div className={s.codeSide} aria-label={c.sidebar === 'search' ? t.wxCodeSearch : t.wxCodeExplorer}>
            <strong>{c.sidebar === 'search' ? t.wxCodeSearch : t.wxCodeExplorer}</strong>
            {c.sidebar === 'search' && c.search !== null ? (
              <>
                <span className={s.input} data-focused={c.focus === 'search'}>
                  <Field f={c.search} />
                </span>
                <span className={s.dim}>
                  {results.length} {t.wxCodeSearchResults}
                </span>
                {results.slice(0, 6).map((r) => (
                  <span key={r} className={s.codeResult}>
                    {r}
                  </span>
                ))}
              </>
            ) : (
              c.files.map((f) => (
                <span key={f.name} className={f.name === c.open[c.active] ? s.codeFileActive : undefined}>
                  {f.name}
                </span>
              ))
            )}
          </div>
        )}
        {Array.from({ length: c.groups }, (_, g) => (
          <div key={g} className={s.codeGroup}>
            {doc}
          </div>
        ))}
      </div>
      {c.palette !== null && (
        <div className={s.palette} role="dialog" aria-label={t.wxCodePalette}>
          <span className={s.input} data-focused="true">
            <Field f={c.palette.query} />
          </span>
          <ul className={s.paletteList}>
            {paletteItems(c).slice(0, 6).map((it, i) => (
              <li key={it.label} aria-selected={i === c.palette?.selected} data-mode={mode}>
                {it.label}
                {it.detail !== undefined && <span className={s.dim}> {it.detail}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {c.rename !== null && (
        <div className={s.palette} role="dialog" aria-label={t.wxCodeRename}>
          <span className={s.dim}>{t.wxCodeRename}</span>
          <span className={s.input} data-focused="true">
            <Field f={c.rename.field} />
          </span>
        </div>
      )}
      {c.quickFix !== null && (
        <div className={s.palette} role="dialog" aria-label={t.wxCodeQuickFix}>
          <ul className={s.paletteList}>
            {fixesHere(c).map((f, i) => (
              <li key={f.label} aria-selected={i === c.quickFix?.selected}>
                {f.label}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className={s.codeStatus}>
        <span>
          {c.extra.length + 1} {t.wxCodeCursors}
        </span>
        <span>
          {c.groups} {t.wxCodeGroups}
        </span>
      </div>
      {c.panel && (
        <div className={s.codePanel} data-focused={c.focus === 'panel'} aria-label={t.wxCodeTerminal}>
          <span className={s.prompt}>user@lab:~/project$</span> <span className={s.caret} aria-hidden="true" />
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ vim and tmux */

export function VimView({ v }: { v: VimState }) {
  const rows = Math.max(8, v.lines.length);
  const first = Math.max(0, Math.min(v.row - 4, v.lines.length - 8));
  return (
    <div className={s.vim} aria-label={`vim ${v.file}`}>
      {Array.from({ length: Math.min(8, rows) }, (_, k) => {
        const n = first + k;
        const l = v.lines[n];
        if (l === undefined) return <div key={n} className={s.vimTilde}>~</div>;
        if (n !== v.row) return <div key={n} className={s.termLine}>{l || ' '}</div>;
        return (
          <div key={n} className={s.termLine}>
            {l.slice(0, v.col)}
            <span className={s.vimCursor}>{l[v.col] ?? ' '}</span>
            {l.slice(v.col + 1)}
          </div>
        );
      })}
      <div className={s.vimStatus}>
        {v.mode === 'command' ? `:${v.cmd}` : v.mode === 'search' ? `/${v.cmd}` : v.mode === 'insert' ? t.wxVimInsert : v.message}
      </div>
    </div>
  );
}

export function TmuxFrame({ tm, children }: { tm: TmuxState; children: React.ReactNode }) {
  const w = tm.windows[tm.active];
  return (
    <div className={s.tmux}>
      <div className={s.tmuxPanes}>
        {(w?.panes ?? []).map((p, i) => (
          <div key={p.id} className={s.tmuxPane} data-active={i === w?.active} style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `${p.w * 100}%`, height: `${p.h * 100}%` }}>
            {i === w?.active ? children : <span className={s.prompt}>user@lab:~$</span>}
          </div>
        ))}
      </div>
      <div className={s.tmuxStatus}>
        [{tm.session}] {tm.windows.map((x, i) => `${i}:${x.name}${i === tm.active ? '*' : ''}`).join(' ')}
        {tm.prefix && <span> · {t.wxTmuxPrefix}</span>}
        {tm.copy !== null && <span> · {t.wxTmuxCopy} [{tm.copy.offset}]</span>}
      </div>
    </div>
  );
}

export function tmuxVisibleOutput(tab: TermTab): readonly string[] {
  const off = tab.tmux?.copy?.offset ?? 0;
  const end = Math.max(0, tab.output.length - off);
  return tab.output.slice(Math.max(0, end - 8), end);
}

/* ------------------------------------------------------------------ DevTools */

export function DevToolsPane({ d }: { d: DevToolsState }) {
  const panels = ['elements', 'console', 'sources', 'network'] as const;
  return (
    <div className={s.devtools} aria-label={t.wxDevTools}>
      <div className={s.tabs} role="tablist" aria-label={t.wxDevTools}>
        {panels.map((p) => (
          <span key={p} role="tab" aria-selected={d.panel === p} className={s.tab}>
            {p[0]?.toUpperCase()}
            {p.slice(1)}
          </span>
        ))}
      </div>
      <div className={s.devtoolsBody}>
        {d.panel === 'elements' && <code>{'<main> <h4>…</h4> <ul class="links">…</ul> </main>'}</code>}
        {d.panel === 'console' && <code>{'> '}</code>}
        {d.panel === 'network' && <code>GET /docs 200 · GET /app.css 200</code>}
        {d.panel === 'sources' && <code>app.js</code>}
        {d.picker && <div className={s.dim}>{t.wxDevToolsPicker}</div>}
        {d.device && <div className={s.dim}>{t.wxDevToolsDevice}</div>}
        {!d.javascript && <div className={s.dim}>{t.wxDevToolsJsOff}</div>}
      </div>
      {d.menu !== null && (
        <div className={s.palette} role="dialog" aria-label={t.wxDevToolsRun}>
          <span className={s.input} data-focused="true">
            <Field f={d.menu.query} />
          </span>
          <ul className={s.paletteList}>
            {devtoolsMatches(d.menu.query.text).slice(0, 6).map((x, i) => (
              <li key={x.label} aria-selected={i === d.menu?.selected}>
                {x.label}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
