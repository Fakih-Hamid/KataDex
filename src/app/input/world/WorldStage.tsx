/**
 * Renders the simulated computer: platform chrome (menu bar, Dock, taskbar, panels), windows with
 * their app contents, and system overlays (overview, switcher, launcher, menus, dialogs, emoji,
 * notifications, look up, screenshots, lock screen, magnifier). Pure view: every interaction is
 * reported to the exercise as a world action ("point" = aim, controls = UI actions).
 */
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import {
  STAGE,
  activeTermTab,
  appName,
  currentUrl,
  isDirty,
  pageFor,
  visibleEntries,
  selectionRange,
  type Aim,
  type AppContent,
  type BrowserContent,
  type DesktopWindow,
  type EditorContent,
  type FilesContent,
  type TerminalContent,
  type UiAction,
  type World,
  type WorldGesture,
  type TextField,
} from '@/engine/input';
import { EMOJI, emojiMatches, launcherMatches } from '@/engine/input/world/system';
import type { DesktopProfileId } from '@/engine/shared/types';
import { t } from '@/content/ui/strings.en';
import s from './World.module.css';
import { CodeView, DevToolsPane, TmuxFrame, VimView, tmuxVisibleOutput } from './ProgramViews';

export interface StageHandlers {
  /** Point at something (trackpad katas) — never clicks by itself. */
  readonly onAim: (target: Aim) => void;
  readonly onPoint: (x: number, y: number) => void;
  readonly onUi: (ui: UiAction) => void;
  readonly onGesture: (g: WorldGesture) => void;
}

export interface WorldStageProps extends StageHandlers {
  readonly world: World;
  readonly profile: DesktopProfileId;
  readonly view: 'app' | 'desktop';
  /** Trackpad katas: clicks point; keyboard katas: clicks focus windows. */
  readonly pointerMode: boolean;
}

const pct = (n: number, of: number) => `${String((n / of) * 100)}%`;

/* ------------------------------------------------------------------ text fields */

function FieldText({ f, label }: { f: TextField; label?: string }) {
  const [a, b] = selectionRange(f);
  const caret = <span className={s.caret} aria-hidden="true" />;
  return (
    <span className={s.field} aria-label={label}>
      {a === b ? (
        <>
          {f.text.slice(0, f.focus)}
          {caret}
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

/* ------------------------------------------------------------------ apps */

function EditorView({ c, win, pointer, onAim }: { c: EditorContent; win: DesktopWindow; pointer: boolean; onAim: (a: Aim) => void }) {
  const [a, b] = selectionRange(c.doc);
  const text = c.doc.text;
  const lines = text.split('\n');
  let offset = 0;
  const starts = lines.map((l) => {
    const st = offset;
    offset += l.length + 1;
    return st;
  });
  const first = Math.max(0, Math.min(c.scrollTop, Math.max(0, lines.length - 1)));
  const shown = lines.slice(first, first + Math.max(1, c.viewRows));
  const char = (i: number, ch: string) => {
    const inSel = i >= a && i < b;
    const caretHere = a === b && c.doc.focus === i;
    const body = ch === '' ? '\u00a0' : ch;
    if (!pointer) return inSel ? <mark key={i} className={s.sel}>{body}</mark> : <span key={i}>{caretHere && <span className={s.caret} aria-hidden="true" />}{body}</span>;
    return (
      <span key={i} role="button" tabIndex={-1} className={`${s.ch} ${inSel ? s.sel : ''}`} onClick={(e) => { e.stopPropagation(); onAim({ windowId: win.id, kind: 'text', index: i }); }}>
        {caretHere && <span className={s.caret} aria-hidden="true" />}
        {body}
      </span>
    );
  };
  return (
    <div className={s.editor}>
      {c.find !== null && (
        <div className={s.findBar} role="group" aria-label={t.wxFindBar}>
          <span className={s.findLabel}>{t.wxFind}</span>
          <span className={s.input} data-focused={c.find.focus === 'query'}>
            <FieldText f={c.find.query} />
          </span>
          {c.find.replace !== null && (
            <>
              <span className={s.findLabel}>{t.wxReplace}</span>
              <span className={s.input} data-focused={c.find.focus === 'replace'}>
                <FieldText f={c.find.replace} />
              </span>
            </>
          )}
        </div>
      )}
      <div className={s.doc} aria-label={`${c.name}${isDirty(c) ? ` (${t.wxUnsaved})` : ''}`}>
        {shown.map((l, k) => {
          const li = first + k;
          const st = starts[li] ?? 0;
          const chars = [...l].map((ch, j) => char(st + j, ch));
          const endCaret = a === b && c.doc.focus === st + l.length;
          return (
            <div key={li} className={s.line}>
              {chars}
              {pointer ? char(st + l.length, '') : endCaret ? <span className={s.caret} aria-hidden="true" /> : null}
              {!pointer && l.length === 0 && !endCaret && '\u00a0'}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TerminalView({ c, profile }: { c: TerminalContent; profile: DesktopProfileId }) {
  const tab = activeTermTab(c);
  if (tab === undefined) return null;
  const prompt = c.shell === 'pwsh' ? 'PS C:\\Users\\user>' : c.shell === 'zsh' ? 'user@lab ~ %' : 'user@lab:~$';
  if (tab.vim !== null) {
    return (
      <div className={s.term} data-platform={profile}>
        <VimView v={tab.vim} />
      </div>
    );
  }
  if (tab.tmux !== null) {
    return (
      <div className={s.term} data-platform={profile}>
        <TmuxFrame tm={tab.tmux}>
          {tmuxVisibleOutput(tab).map((l, i) => (
            <div key={i} className={s.termLine}>
              {l || '\u00a0'}
            </div>
          ))}
          {tab.tmux.copy === null && (
            <div className={s.termLine}>
              <span className={s.prompt}>{prompt}</span> <FieldText f={tab.line} />
            </div>
          )}
        </TmuxFrame>
      </div>
    );
  }
  const out = tab.output.slice(-10);
  return (
    <div className={s.term} data-platform={profile}>
      {c.tabs.length > 1 && (
        <div className={s.tabs} role="tablist" aria-label={t.wxTabs}>
          {c.tabs.map((x, i) => (
            <span key={x.id} role="tab" aria-selected={i === c.active} className={s.tab}>
              {x.title}
            </span>
          ))}
        </div>
      )}
      {c.find !== null && (
        <div className={s.findBar} role="group" aria-label={t.wxFindBar}>
          <span className={s.findLabel}>{t.wxFind}</span>
          <span className={s.input} data-focused="true">
            <FieldText f={c.find.query} />
          </span>
        </div>
      )}
      <div className={s.termBody}>
        {out.map((l, i) => {
          const idx = tab.output.length - out.length + i;
          const found = c.find !== null && c.find.index === idx;
          const selected = tab.selection !== null && l.includes(tab.selection);
          return (
            <div key={idx} className={`${s.termLine} ${found ? s.found : ''}`}>
              {selected && tab.selection !== null ? (
                <>
                  {l.slice(0, l.indexOf(tab.selection))}
                  <mark className={s.sel}>{tab.selection}</mark>
                  {l.slice(l.indexOf(tab.selection) + tab.selection.length)}
                </>
              ) : (
                l || '\u00a0'
              )}
            </div>
          );
        })}
        {tab.exited ? (
          <div className={s.termLine}>[{t.wxProcessExited}]</div>
        ) : tab.running !== null ? (
          <div className={s.termLine}>
            <span className={s.dim}>{tab.running} …</span>
          </div>
        ) : tab.search !== null ? (
          <div className={s.termLine}>
            (reverse-i-search)`{tab.search.query}': <FieldText f={tab.line} />
          </div>
        ) : (
          <div className={s.termLine}>
            <span className={s.prompt}>{prompt}</span> <FieldText f={tab.line} />
          </div>
        )}
      </div>
    </div>
  );
}

function BrowserView({ c, win, pointer, onAim, onUi }: { c: BrowserContent; win: DesktopWindow; pointer: boolean; onAim: (a: Aim) => void; onUi: (u: UiAction) => void }) {
  const tab = c.tabs[c.active];
  const url = currentUrl(c) ?? '';
  const page = pageFor(url, tab?.loads ?? 1);
  return (
    <div className={s.browser} data-private={c.private}>
      <div className={s.tabs} role="tablist" aria-label={t.wxTabs}>
        {c.tabs.map((x, i) => (
          <button key={x.id} type="button" role="tab" aria-selected={i === c.active} className={s.tab} onClick={(e) => { e.stopPropagation(); onUi({ type: 'tab', windowId: win.id, index: i }); }}>
            {pageFor(x.history[x.index] ?? '', x.loads).title}
          </button>
        ))}
        {c.private && <span className={s.private}>{t.wxPrivate}</span>}
      </div>
      <div className={s.toolbar}>
        <span aria-hidden="true">‹ › ⟳</span>
        <span className={s.address} data-focused={c.address !== null} aria-label={t.wxAddress}>
          {c.address !== null ? <FieldText f={c.address} /> : url}
        </span>
      </div>
      <div className={s.page}>
        <h4 className={s.pageTitle}>{page.title}</h4>
        {page.lines.map((l, i) => (
          <p key={i} className={s.pageLine}>
            {pointer
              ? l.split(/(\s+)/).map((wd, j) =>
                  /\S/.test(wd) ? (
                    <span key={j} role="button" tabIndex={-1} className={s.word} onClick={(e) => { e.stopPropagation(); onAim({ windowId: win.id, kind: 'word', label: wd.replace(/[^\p{L}\p{N}-]/gu, '') }); }}>
                      {wd}
                    </span>
                  ) : (
                    wd
                  ),
                )
              : l}
          </p>
        ))}
        <ul className={s.links}>
          {page.links.map((ln) => (
            <li key={ln.url}>
              <button type="button" className={s.link} tabIndex={pointer ? 0 : -1} onClick={(e) => { e.stopPropagation(); if (pointer) onAim({ windowId: win.id, kind: 'link', label: ln.url }); }}>
                {ln.label}
              </button>
            </li>
          ))}
        </ul>
        {(tab?.hardLoads ?? 0) > 0 && (
          <p className={s.dim}>
            {tab?.hardLoads} {t.wxHardReloaded}
          </p>
        )}
      </div>
      {c.devtools !== null && <DevToolsPane d={c.devtools} />}
    </div>
  );
}

function FilesView({ c, win, profile, pointer, onAim, onUi }: { c: FilesContent; win: DesktopWindow; profile: DesktopProfileId; pointer: boolean; onAim: (a: Aim) => void; onUi: (u: UiAction) => void }) {
  const entries = visibleEntries(c);
  return (
    <div className={s.files}>
      <div className={s.toolbar}>
        <span className={s.path}>{c.path}</span>
        {profile === 'windows11' && (
          <button type="button" className={s.menuBtn} aria-pressed={c.showHidden} onClick={(e) => { e.stopPropagation(); onUi({ type: 'explorer-hidden-items' }); }}>
            {t.wxViewHidden}
          </button>
        )}
      </div>
      <ul className={s.list} style={{ transform: `translateY(-${String(win.scroll.y)}px)` }}>
        {entries.map((e) => {
          const renaming = c.renaming !== null && c.selected === e.name;
          return (
            <li key={e.name}>
              <button
                type="button"
                className={s.row}
                data-selected={c.selected === e.name}
                data-hidden={e.hidden === true}
                tabIndex={pointer ? 0 : -1}
                aria-label={`${e.kind === 'folder' ? t.wxFolder : t.wxFile} ${e.name}`}
                onClick={(ev) => { ev.stopPropagation(); if (pointer) onAim({ windowId: win.id, kind: 'item', label: e.name }); }}
              >
                <span aria-hidden="true">{e.kind === 'folder' ? '▤' : '▢'}</span> {renaming && c.renaming !== null ? <FieldText f={c.renaming} /> : e.name}
              </button>
            </li>
          );
        })}
        {pointer && (
          <li>
            <button type="button" className={s.rowEmpty} onClick={(ev) => { ev.stopPropagation(); onAim({ windowId: win.id, kind: 'item' }); }}>
              {t.wxEmptySpace}
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}

function ItemsView({ win, pointer, onAim }: { win: DesktopWindow; pointer: boolean; onAim: (a: Aim) => void }) {
  const items = win.items ?? [];
  const columns = items.some((i) => i.x !== undefined);
  return (
    <div className={s.items} data-columns={columns}>
      <ul className={columns ? s.cols : s.list} style={{ transform: columns ? `translateX(-${String(win.scroll.x / 1.6)}px)` : `translateY(-${String(win.scroll.y)}px)` }}>
        {items.map((it) => (
          <li key={it.id}>
            <button type="button" className={s.row} tabIndex={pointer ? 0 : -1} onClick={(e) => { e.stopPropagation(); if (pointer) onAim({ windowId: win.id, kind: 'item', label: it.label }); }}>
              {it.label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ViewerView({ rotation, zoom, image }: { rotation: number; zoom: number; image: string }) {
  return (
    <div className={s.viewer}>
      <svg viewBox="0 0 160 110" className={s.photo} style={{ transform: `rotate(${String(rotation)}deg) scale(${String(zoom)})` }} role="img" aria-label={`${image}, ${String(rotation)}°, ${String(Math.round(zoom * 100))} %`}>
        <rect width="160" height="110" fill="#3d7bff" />
        <rect y="70" width="160" height="40" fill="#1c1a17" />
        <circle cx="122" cy="28" r="14" fill="#ffcf33" />
        <polygon points="20,70 50,30 80,70" fill="#f4efe6" />
        <text x="6" y="104" fontSize="10" fill="#f4efe6">↑ {image}</text>
      </svg>
    </div>
  );
}

function SettingsView({ world, profile, panel, onUi }: { world: World; profile: DesktopProfileId; panel: 'trackpad' | 'mouse' | 'accessibility'; onUi: (u: UiAction) => void }) {
  const st = world.settings;
  const toggle = (key: 'tapToClick' | 'naturalScrolling' | 'inertia' | 'threeFingerDrag' | 'zoomWithModifier', label: string) => (
    <label className={s.setting}>
      <input type="checkbox" checked={st[key]} onChange={(e) => onUi({ type: 'setting', key, value: e.currentTarget.checked })} /> {label}
    </label>
  );
  const naturalLabel = profile === 'windows11' ? t.wxSetNaturalWin : profile === 'kde' ? t.wxSetNaturalKde : t.wxSetNatural;
  return (
    <div className={s.settings}>
      <h4 className={s.pageTitle}>{panel === 'accessibility' ? t.wxSetAccessibility : t.wxSetTrackpad}</h4>
      {panel === 'accessibility' ? (
        <>
          {toggle('zoomWithModifier', t.wxSetZoomModifier)}
          {toggle('inertia', t.wxSetInertia)}
          {profile === 'macos' && toggle('threeFingerDrag', t.wxSetThreeFingerDrag)}
        </>
      ) : (
        <>
          {toggle('tapToClick', t.wxSetTapToClick)}
          <label className={s.setting}>
            {t.wxSetSpeed}{' '}
            <input type="range" min={1} max={10} step={1} value={st.pointerSpeed} onChange={(e) => onUi({ type: 'setting', key: 'pointerSpeed', value: Number(e.currentTarget.value) })} />{' '}
            <output>{st.pointerSpeed}</output>
          </label>
          {toggle('naturalScrolling', naturalLabel)}
        </>
      )}
    </div>
  );
}

function AppBody({ content, win, props }: { content: AppContent | undefined; win: DesktopWindow; props: WorldStageProps }) {
  const { pointerMode: pointer, onAim, onUi, profile, world } = props;
  if (content === undefined) return <ItemsView win={win} pointer={pointer} onAim={onAim} />;
  switch (content.kind) {
    case 'editor':
      return <EditorView c={content} win={win} pointer={pointer} onAim={onAim} />;
    case 'terminal':
      return <TerminalView c={content} profile={profile} />;
    case 'browser':
      return <BrowserView c={content} win={win} pointer={pointer} onAim={onAim} onUi={onUi} />;
    case 'files':
      return <FilesView c={content} win={win} profile={profile} pointer={pointer} onAim={onAim} onUi={onUi} />;
    case 'viewer':
      return (
        <div className={s.viewerWrap}>
          <ViewerView rotation={content.rotation} zoom={win.zoom} image={content.image} />
          <button type="button" className={s.menuBtn} onClick={(e) => { e.stopPropagation(); onUi({ type: 'viewer-rotate' }); }}>
            {t.wxRotate}
          </button>
        </div>
      );
    case 'settings':
      return <SettingsView world={world} profile={profile} panel={content.panel} onUi={onUi} />;
    case 'notes':
      return <ItemsView win={win} pointer={pointer} onAim={onAim} />;
    case 'code':
      return <CodeView c={content} />;
  }
}

/* ------------------------------------------------------------------ windows */

function WindowFrame({ win, props, full }: { win: DesktopWindow; props: WorldStageProps; full: boolean }) {
  const { world, profile } = props;
  const focused = world.focusedWindowId === win.id;
  const content = world.apps[win.id];
  const style = full
    ? { left: 0, top: 0, width: '100%', height: '100%', zIndex: win.zIndex }
    : { left: pct(win.rect.x, STAGE.w), top: pct(win.rect.y, STAGE.h), width: pct(win.rect.w, STAGE.w), height: pct(win.rect.h, STAGE.h), zIndex: win.zIndex };
  const onTitle = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (!props.pointerMode) props.onUi({ type: 'focus-window', windowId: win.id });
    else {
      const r = (e.currentTarget.closest('[data-stage]') as HTMLElement | null)?.getBoundingClientRect();
      if (r !== undefined && r.width > 0) props.onPoint(((e.clientX - r.left) / r.width) * STAGE.w, ((e.clientY - r.top) / r.height) * STAGE.h);
      else props.onPoint(win.rect.x + 40, win.rect.y + 12);
    }
  };
  const zoomed = win.zoom !== 1 && content?.kind !== 'viewer';
  return (
    <div className={s.window} style={style} data-focused={focused} data-app={win.app} data-platform={profile} aria-label={win.title} role="group" onClick={(e) => { e.stopPropagation(); if (!props.pointerMode) props.onUi({ type: 'focus-window', windowId: win.id }); }}>
      <div className={s.titleBar} data-platform={profile} onClick={onTitle}>
        {profile === 'macos' && <span className={s.lights} aria-hidden="true"><i /><i /><i /></span>}
        <span className={s.title}>{win.title}</span>
        {profile !== 'macos' && <span className={s.controls} aria-hidden="true">{profile === 'gnome' ? '✕' : '–  ▢  ✕'}</span>}
      </div>
      <div className={s.body} style={zoomed ? { fontSize: `${String(Math.min(2, win.zoom))}em` } : undefined}>
        <AppBody content={content} win={win} props={props} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ overlays */

function Overlay({ children, label, className }: { children: ReactNode; label: string; className?: string | undefined }) {
  return (
    <div className={`${s.overlay} ${className ?? ''}`} role="dialog" aria-label={label} onClick={(e) => e.stopPropagation()}>
      {children}
    </div>
  );
}

function Overlays(props: WorldStageProps) {
  const { world: w, profile, onUi, onGesture, pointerMode } = props;
  const sys = w.sys;
  const out: ReactNode[] = [];
  if (w.overview !== null) {
    out.push(
      <Overlay key="ov" label={t.wxOverview} className={s.overview}>
        <p className={s.overlayTitle}>{w.overview.kind === 'app-expose' ? t.wxAppExpose : t.wxOverview}</p>
        <div className={s.tiles}>
          {w.overview.windows.map((id, i) => {
            const win = w.windows.find((x) => x.id === id);
            return (
              <button key={id} type="button" className={s.tile} data-current={sys.overviewIndex === i} aria-label={win?.title ?? id} onClick={() => (pointerMode ? onGesture({ type: 'chooseWindow', id }) : onUi({ type: 'focus-window', windowId: id }))}>
                {win?.title ?? id}
              </button>
            );
          })}
        </div>
      </Overlay>,
    );
  }
  if (sys.switcher !== null) {
    out.push(
      <Overlay key="sw" label={t.wxSwitcher} className={s.switcher}>
        {sys.switcher.order.map((id, i) => {
          const win = w.windows.find((x) => x.id === id);
          return (
            <span key={id} className={s.swItem} data-current={i === sys.switcher?.index}>
              {sys.switcher?.kind === 'apps' && win !== undefined ? appName(win.app, profile) : win?.title ?? id}
            </span>
          );
        })}
      </Overlay>,
    );
  }
  if (sys.launcher !== null) {
    const matches = launcherMatches(sys.launcher.query.text, profile);
    out.push(
      <Overlay key="la" label={t.wxLauncher} className={s.launcher}>
        <span className={s.input} data-focused="true"><FieldText f={sys.launcher.query} /></span>
        <ul className={s.results}>
          {matches.map((app, i) => (
            <li key={app}>
              <button type="button" className={s.row} data-selected={i === sys.launcher?.selected} onClick={() => onUi({ type: 'launch', app })}>
                {appName(app, profile)}
              </button>
            </li>
          ))}
        </ul>
      </Overlay>,
    );
  }
  if (sys.emoji !== null) {
    const list = sys.emoji.query === '' ? EMOJI : emojiMatches(sys.emoji.query);
    out.push(
      <Overlay key="em" label={t.wxEmoji} className={s.emoji}>
        <span className={s.input}>{sys.emoji.query || t.wxEmojiSearch}</span>
        <div className={s.emojiGrid}>
          {list.map((e, i) => (
            <button key={e.char} type="button" className={s.emojiBtn} data-selected={i === sys.emoji?.selected} aria-label={e.name} onClick={() => onUi({ type: 'emoji', char: e.char })}>
              {e.char}
            </button>
          ))}
        </div>
      </Overlay>,
    );
  }
  if (sys.menu !== null) {
    const m = sys.menu;
    out.push(
      <Overlay key="mn" label={t.wxMenu} className={s.menu}>
        <div className={s.menuBar}>
          {m.menus.map((mm, mi) => (
            <span key={mi} className={s.menuTitle} data-current={mi === m.menu}>{mm.title}</span>
          ))}
        </div>
        <ul className={s.menuItems}>
          {(m.menus[m.menu]?.items ?? []).map((it, ii) => (
            <li key={ii}>
              <button type="button" className={s.row} data-selected={ii === m.item} onClick={() => onUi({ type: 'menu-item', menu: m.menu, item: ii })}>
                {it.label}
                {it.key !== undefined && profile !== 'macos' ? <span className={s.dim}> ({it.key.toUpperCase()})</span> : null}
              </button>
            </li>
          ))}
        </ul>
      </Overlay>,
    );
  }
  if (w.contextMenu !== null) {
    out.push(
      <Overlay key="cm" label={t.wxContextMenu} className={s.menu}>
        <ul className={s.menuItems}>
          {[t.wxCtxOpen, t.wxCtxRename, t.wxCtxInfo].map((l) => (
            <li key={l}><span className={s.row}>{l}</span></li>
          ))}
        </ul>
      </Overlay>,
    );
  }
  if (sys.dialog !== null) {
    const d = sys.dialog;
    out.push(
      <Overlay key="dl" label={d.title} className={s.dialog}>
        <p className={s.overlayTitle}>{d.title}</p>
        {d.name !== null && <span className={s.input} data-focused="true"><FieldText f={d.name} /></span>}
        <div className={s.dialogControls}>
          {d.controls.map((ctl, i) =>
            ctl.kind === 'checkbox' ? (
              <label key={ctl.id} className={s.setting} data-focus={i === d.focus}>
                <input type="checkbox" checked={ctl.checked === true} onChange={() => onUi({ type: 'dialog-check', id: ctl.id })} /> {ctl.label}
              </label>
            ) : ctl.kind === 'button' ? (
              <button key={ctl.id} type="button" className={s.dialogBtn} data-primary={ctl.primary === true} data-focus={i === d.focus} onClick={() => onUi({ type: 'dialog-button', id: ctl.id })}>
                {ctl.label}
              </button>
            ) : null,
          )}
        </div>
      </Overlay>,
    );
  }
  if (sys.notifications !== null) {
    out.push(
      <Overlay key="nt" label={sys.notifications === 'widgets' ? t.wxWidgets : t.wxNotifications} className={s.notifications}>
        <p className={s.overlayTitle}>{sys.notifications === 'widgets' ? t.wxWidgets : t.wxNotifications}</p>
        <p className={s.note}>{sys.notifications === 'widgets' ? t.wxWidgetWeather : t.wxNoteBackup}</p>
        <p className={s.note}>{sys.notifications === 'widgets' ? t.wxWidgetCalendar : t.wxNoteMeeting}</p>
      </Overlay>,
    );
  }
  if (sys.lookup !== null) {
    out.push(
      <Overlay key="lk" label={t.wxLookup} className={s.lookup}>
        <p className={s.overlayTitle}>{sys.lookup.word}</p>
        <p className={s.dim}>{t.wxLookupBody}</p>
      </Overlay>,
    );
  }
  if (sys.shot !== null) {
    out.push(
      <Overlay key="sh" label={t.wxScreenshot} className={s.shot}>
        <span>{sys.shot.mode === 'region' ? t.wxShotRegion : sys.shot.mode === 'window' ? t.wxShotWindow : t.wxShotToolbar}</span>
        {(['full', 'region', 'window'] as const).map((m) => (
          <button key={m} type="button" className={s.menuBtn} aria-pressed={sys.shot?.mode === m} onClick={() => onUi({ type: 'shot-mode', mode: m })}>
            {m === 'full' ? t.wxShotFull : m === 'region' ? t.wxShotArea : t.wxShotWin}
          </button>
        ))}
        <button type="button" className={s.dialogBtn} data-primary="true" onClick={() => onUi({ type: 'shot-capture' })}>
          {t.wxShotCapture}
        </button>
      </Overlay>,
    );
  }
  if (sys.moveMode !== null) out.push(<div key="mv" className={s.badge}>{t.wxMoving}</div>);
  if (sys.locked) {
    out.push(
      <Overlay key="lock" label={t.wxLocked} className={s.lock}>
        <p className={s.overlayTitle}>{t.wxLocked}</p>
        <p>user</p>
        <button type="button" className={s.dialogBtn} data-primary="true" onClick={() => onUi({ type: 'unlock' })}>
          {t.wxUnlock}
        </button>
      </Overlay>,
    );
  }
  return <>{out}</>;
}

/* ------------------------------------------------------------------ chrome */

function TopBar({ world, profile, onUi }: { world: World; profile: DesktopProfileId; onUi: (u: UiAction) => void }) {
  const focused = world.windows.find((x) => x.id === world.focusedWindowId);
  if (profile === 'macos') {
    return (
      <div className={s.topBar} data-platform={profile}>
        <span aria-hidden="true"></span> <strong>{focused !== undefined ? appName(focused.app, profile) : 'Finder'}</strong>
        <span className={s.spacer} />
        {world.workspaceCount > 1 && <span>{t.wxDesktopN} {world.workspace + 1}</span>}
      </div>
    );
  }
  if (profile === 'gnome') {
    return (
      <div className={s.topBar} data-platform={profile}>
        <span>{t.wxActivities}</span>
        <span className={s.spacer} />
        <button type="button" className={s.trayBtn} onClick={() => onUi({ type: 'tray-notifications' })} aria-label={t.wxNotifications}>10:00</button>
        <span className={s.spacer} />
        {world.workspaceCount > 1 && <span>{t.wxDesktopN} {world.workspace + 1}</span>}
      </div>
    );
  }
  return null;
}

function TaskBar({ world, profile, onUi }: { world: World; profile: DesktopProfileId; onUi: (u: UiAction) => void }) {
  const wins = world.windows.filter((x) => x.workspace === world.workspace);
  return (
    <div className={s.taskBar} data-platform={profile}>
      {profile === 'windows11' && <span aria-hidden="true">⊞</span>}
      {profile === 'kde' && <span aria-hidden="true">◆</span>}
      {wins.map((x) => (
        <button key={x.id} type="button" className={s.taskBtn} data-active={world.focusedWindowId === x.id} data-min={x.minimized === true} onClick={() => onUi({ type: 'focus-window', windowId: x.id })}>
          {profile === 'macos' ? appName(x.app, profile).slice(0, 1) : x.title}
        </button>
      ))}
      <span className={s.spacer} />
      {(profile === 'kde' || profile === 'windows11') && world.workspaceCount > 1 && <span>{t.wxDesktopN} {world.workspace + 1}</span>}
      {(profile === 'kde' || profile === 'windows11') && (
        <button type="button" className={s.trayBtn} onClick={() => onUi({ type: 'tray-notifications' })} aria-label={t.wxNotifications}>
          🔔
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ stage */

export function WorldStage(props: WorldStageProps) {
  const { world: w, profile, view, pointerMode } = props;
  const visible = w.windows.filter((x) => x.workspace === w.workspace && x.minimized !== true && x.hidden !== true && x.aside !== true);
  const ordered = [...visible].sort((a, b) => a.zIndex - b.zIndex);
  const top = ordered.find((x) => x.id === w.focusedWindowId) ?? ordered[ordered.length - 1];
  const onBackground = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!pointerMode) return;
    const r = e.currentTarget.getBoundingClientRect();
    if (r.width > 0) props.onPoint(((e.clientX - r.left) / r.width) * STAGE.w, ((e.clientY - r.top) / r.height) * STAGE.h);
  };
  const mag = w.sys.magnifier;
  const inner = (
    <div className={s.screen} style={mag > 1 ? { transform: `scale(${String(mag)})`, transformOrigin: `${pct(w.pointer.x, STAGE.w)} ${pct(w.pointer.y, STAGE.h)}` } : undefined}>
      {view === 'app' ? (
        top !== undefined ? <WindowFrame win={top} props={props} full /> : <p className={s.empty}>{t.wxNoWindow}</p>
      ) : (
        <>
          {w.sys.desktopShown && <p className={s.wallpaperNote}>{t.wxDesktopVisible}</p>}
          {ordered.map((x) => (
            <WindowFrame key={x.id} win={x} props={props} full={false} />
          ))}
          {pointerMode && <span className={s.pointer} style={{ left: pct(w.pointer.x, STAGE.w), top: pct(w.pointer.y, STAGE.h) }} data-holding={w.hold !== null} aria-hidden="true" />}
        </>
      )}
    </div>
  );
  return (
    <div className={s.stageWrap} data-platform={profile}>
      <TopBar world={w} profile={profile} onUi={props.onUi} />
      <div className={s.stage} data-stage="true" data-view={view} onClick={onBackground}>
        {inner}
        <Overlays {...props} />
        {mag > 1 && <span className={s.badge}>{t.wxZoomed} {mag}×</span>}
      </div>
      <TaskBar world={w} profile={profile} onUi={props.onUi} />
    </div>
  );
}

export type { AppContent };
