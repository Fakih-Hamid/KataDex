/**
 * Read-only practice console: window chrome, object tree, tabs, toolbar with a
 * session-only filter, result table, breadcrumb and a working Back. Driven
 * entirely by the engine's `stepConsole`; the UI never derives inventory itself.
 */
import { useId } from 'react';
import { breadcrumb, findNode, stepConsole, visibleRows, type ConsoleAction, type ConsoleModel, type ConsoleNode, type ConsoleState } from '@/engine/infra';
import { t } from '@/content/ui/strings.en';
import { Button } from '../common/Button';
import { Disclosure } from '../common/Disclosure';
import { VerificationBadge } from '../common/VerificationBadge';
import { Icon, iconForNode } from './icons';
import styles from './infra.module.css';

export function ConsolePanel({
  model,
  state,
  onState,
  onClose,
  onSelectObject,
  nextTargetId,
}: {
  model: ConsoleModel;
  state: ConsoleState;
  onState: (next: ConsoleState) => void;
  /** Omitted when the console is the hero of a kata challenge (nothing to close). */
  onClose?: (() => void) | undefined;
  onSelectObject?: ((id: string) => void) | undefined;
  nextTargetId?: string | null | undefined;
}) {
  const filterId = useId();
  const act = (action: ConsoleAction): void => {
    const r = stepConsole(model, state, action);
    if (r.state !== state) onState(r.state);
  };
  const view = model.views.find((v) => v.id === state.viewId) ?? model.views[0];
  const crumbs = breadcrumb(model, state);
  const selected = state.selectedNodeId ? findNode(model, state.viewId, state.selectedNodeId) : undefined;
  const rows = visibleRows(model, state);

  return (
    <section className={styles.console} aria-label={`${model.product} — ${t.infraConsole}`}>
      <header className={styles.consoleTitle}>
        <span className={styles.consoleDots} aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className={styles.consoleProduct}>
          {model.product} <span className={styles.consoleVersion}>{model.version}</span> <span className={styles.consoleVersion}>· {model.uiLanguage}</span>
          {model.boundTo && (
            <span className={styles.consoleVersion}>
              {' '}
              · {t.infraBoundTo} <code>{model.boundTo}</code>
            </span>
          )}
        </span>
        <span className={styles.consoleBadges}>
          <span className={styles.teaching}>{model.label}</span>
          <VerificationBadge status={model.verification} />
        </span>
        {onClose && (
          <Button variant="ghost" onClick={onClose} aria-label={t.close}>
            ✕
          </Button>
        )}
      </header>
      <div className={styles.consoleMenu} role="tablist" aria-label={t.infraConsoleViews}>
        {model.views.map((v) => (
          <button key={v.id} type="button" role="tab" aria-selected={v.id === state.viewId} className={styles.consoleTab} onClick={() => act({ type: 'open-view', viewId: v.id })}>
            {v.title}
          </button>
        ))}
      </div>
      <div className={styles.consoleToolbar}>
        <Button variant="ghost" disabled={state.history.length === 0} onClick={() => act({ type: 'back' })}>
          ← {t.back}
        </Button>
        <nav aria-label={t.infraBreadcrumb} className={styles.consoleCrumbs}>
          {crumbs.map((c, i) => (
            <span key={i}>
              {i > 0 && <span aria-hidden="true"> › </span>}
              {c}
            </span>
          ))}
        </nav>
        {view?.table && (
          <label className={styles.consoleFilter} htmlFor={filterId}>
            <span className="visually-hidden">{t.infraConsoleFilter}</span>
            <input id={filterId} type="search" placeholder={t.infraConsoleFilter} value={state.filter} onChange={(e) => act({ type: 'filter', text: e.target.value })} autoComplete="off" />
            <span className={styles.muted}>
              {rows.length}/{view.table.rows.length}
            </span>
          </label>
        )}
      </div>
      <p className={styles.consoleMenuLabel}>
        <code>{view?.menuLabel}</code>
        {view?.note && <span className={styles.muted}> — {view.note}</span>}
      </p>
      <div className={styles.consoleBody}>
        {view?.tree && (
          <div className={styles.consoleTree} role="tree" aria-label={view.title}>
            {view.tree.map((n) => (
              <TreeNode key={n.id} node={n} state={state} act={act} depth={0} nextTargetId={nextTargetId ?? null} />
            ))}
          </div>
        )}
        <div className={styles.consoleMain}>
          {view?.table && (
            <div className={styles.consoleTableWrap}>
              <table className={styles.consoleTable}>
                <thead>
                  <tr>
                    {view.table.columns.map((c) => (
                      <th key={c} scope="col">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} aria-selected={state.selectedNodeId === r.id} data-selected={state.selectedNodeId === r.id ? 'true' : 'false'}>
                      {r.cells.map((c, i) => (
                        <td key={i}>
                          {i === 0 ? (
                            <button type="button" className={styles.rowBtn} aria-pressed={state.selectedNodeId === r.id} onClick={() => act({ type: 'select', nodeId: r.id })}>
                              {c}
                              {r.objectId && nextTargetId === r.objectId && <span className={styles.nextBadge}>▸ {t.infraNext}</span>}
                            </button>
                          ) : (
                            c
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={view.table.columns.length} className={styles.muted}>
                        {t.infraConsoleNoRows}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
          {view?.pane && (
            <dl className={styles.facts}>
              {Object.entries(view.pane).map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          )}
          {selected && (
            <div className={styles.consoleDetails}>
              <h4 className={styles.h4}>
                <Icon name={iconForNode(selected.type)} /> {selected.label}
              </h4>
              {selected.details && (
                <dl className={styles.facts}>
                  {Object.entries(selected.details).map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {selected.objectId && onSelectObject && (
                <Button onClick={() => onSelectObject(selected.objectId ?? '')}>
                  {t.infraShowInLab} <code>{selected.objectId}</code>
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
      <footer className={styles.consoleFoot}>
        <Disclosure summary={`${t.infraMore} · ${t.refSources}`}>
          <p className={styles.muted}>{model.scope}</p>
          <ul className={styles.plainList}>
            {model.sources.map((s) => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noreferrer noopener">
                  {s.title}
                </a>{' '}
                — {s.claim}
              </li>
            ))}
          </ul>
          <p className={styles.muted}>{t.infraConsoleNotTested}</p>
        </Disclosure>
      </footer>
    </section>
  );
}

function TreeNode({ node, state, act, depth, nextTargetId }: { node: ConsoleNode; state: ConsoleState; act: (a: ConsoleAction) => void; depth: number; nextTargetId: string | null }) {
  const hasChildren = (node.children?.length ?? 0) > 0;
  const expanded = state.expanded.includes(node.id);
  const selected = state.selectedNodeId === node.id;
  return (
    <div role="treeitem" aria-expanded={hasChildren ? expanded : undefined} aria-selected={selected} className={styles.treeItem} style={{ paddingLeft: depth * 14 }}>
      <div className={styles.treeRow} data-selected={selected ? 'true' : 'false'}>
        {hasChildren ? (
          <button type="button" className={`${styles.treeToggle} ${expanded ? styles.treeOpen : ''}`} aria-label={`${expanded ? t.less : t.more} ${node.label}`} aria-expanded={expanded} onClick={() => act({ type: 'toggle', nodeId: node.id })}>
            <Icon name="chevron" />
          </button>
        ) : (
          <span className={styles.treeSpacer} aria-hidden="true" />
        )}
        <button type="button" className={styles.treeLabel} aria-pressed={selected} onClick={() => act({ type: 'select', nodeId: node.id })}>
          <Icon name={iconForNode(node.type)} /> <span>{node.label}</span>
          {node.objectId && nextTargetId === node.objectId && <span className={styles.nextBadge}>▸ {t.infraNext}</span>}
        </button>
      </div>
      {hasChildren && expanded && (
        <div role="group">
          {node.children?.map((c) => (
            <TreeNode key={c.id} node={c} state={state} act={act} depth={depth + 1} nextTargetId={nextTargetId} />
          ))}
        </div>
      )}
    </div>
  );
}
