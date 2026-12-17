/**
 * Read-only "Active Directory Users and Computers"-style console of the fictional domain lab.example
 * (module I06): container tree, object list, properties with General / Member Of / Members / Account
 * tabs, and the access list of \\FILE-01\Reports. Navigation goes through the pure directory engine.
 */
import { useId } from 'react';
import { DIRECTORY, REPORTS_SHARE, childrenOf, createDirectory, dirObject, membersOf, ouPath, stepDirectory, tabsFor, type DirObject, type DirTab, type DirectoryAction, type DirectoryState } from '@/engine/infra';
import { t } from '@/content/ui/strings.en';
import styles from './Directory.module.css';

const TAB_LABEL: Readonly<Record<DirTab, string>> = {
  general: t.dirTabGeneral,
  'member-of': t.dirTabMemberOf,
  members: t.dirTabMembers,
  account: t.dirTabAccount,
  security: t.dirTabSecurity,
};

export function typeLabel(o: DirObject): string {
  switch (o.kind) {
    case 'domain':
      return 'Domain';
    case 'ou':
      return 'Organizational Unit';
    case 'user':
      return 'User';
    case 'computer':
      return 'Computer';
    case 'group':
      return `${o.groupType === 'Distribution' ? 'Distribution' : 'Security'} Group - ${o.groupScope ?? 'Global'}`;
  }
}

const CONTAINERS = DIRECTORY.filter((o) => o.kind === 'ou');

export function DirectoryConsole({ state, onState, onAct }: { state: DirectoryState; onState: (s: DirectoryState) => void; onAct?: (a: DirectoryAction) => void }) {
  const listId = useId();
  const act = (a: DirectoryAction): void => {
    const r = stepDirectory(state, a);
    if (r.state !== state) onState(r.state);
    onAct?.(a);
  };
  const container = dirObject(state.containerId);
  const items = childrenOf(state.containerId);
  const open = state.openId === REPORTS_SHARE.id ? null : state.openId ? dirObject(state.openId) : undefined;
  const shareOpen = state.openId === REPORTS_SHARE.id;
  const tabs = tabsFor(state.openId);

  return (
    <section className={styles.console} aria-label={t.dirConsole} data-directory="true">
      <header className={styles.titleBar}>
        <span className={styles.product}>{t.dirConsole}</span>
        <span className={styles.badge}>{t.dirTeaching}</span>
      </header>
      <div className={styles.toolbar}>
        <button type="button" className={styles.toolButton} onClick={() => act({ type: 'back' })} disabled={state.history.length === 0}>
          ← {t.back}
        </button>
        <span className={styles.path}>
          <code>{container ? (container.kind === 'domain' ? container.name : `${ouPath(container.id)}/${container.name}`) : ''}</code>
          {state.openId && (
            <>
              {' '}› <code>{shareOpen ? REPORTS_SHARE.path : open?.name}</code>
            </>
          )}
        </span>
      </div>
      <div className={styles.body}>
        <nav className={styles.tree} aria-label={t.dirTree}>
          <ul>
            <li>
              <button type="button" className={styles.node} aria-current={state.containerId === 'lab.example' && !state.openId ? 'true' : undefined} onClick={() => act({ type: 'open-container', id: 'lab.example' })}>
                <span aria-hidden="true">▾ </span>lab.example
              </button>
              <ul>
                {CONTAINERS.map((c) => (
                  <li key={c.id}>
                    <button type="button" className={styles.node} data-dir-container={c.id} aria-current={state.containerId === c.id ? 'true' : undefined} onClick={() => act({ type: 'open-container', id: c.id })}>
                      <span aria-hidden="true" className={styles.ouIcon} /> {c.name}
                    </button>
                  </li>
                ))}
              </ul>
            </li>
            <li className={styles.treeSection}>
              <span className={styles.treeLabel}>{t.dirShares}</span>
              <ul>
                <li>
                  <button type="button" className={styles.node} data-dir-share="true" aria-current={shareOpen ? 'true' : undefined} onClick={() => act({ type: 'open-share' })}>
                    {REPORTS_SHARE.path}
                  </button>
                </li>
              </ul>
            </li>
          </ul>
        </nav>

        <div className={styles.listPane}>
          <table className={styles.list} aria-labelledby={listId}>
            <caption id={listId} className="visually-hidden">
              {container?.name}
            </caption>
            <thead>
              <tr>
                <th scope="col">{t.dirName}</th>
                <th scope="col">{t.dirType}</th>
                <th scope="col">{t.dirDescription}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((o) => (
                <tr key={o.id} aria-selected={state.openId === o.id} data-disabled={o.enabled === false ? 'true' : undefined}>
                  <td>
                    <button type="button" className={styles.objButton} data-dir-object={o.id} onClick={() => act(o.kind === 'ou' ? { type: 'open-container', id: o.id } : { type: 'open-object', id: o.id })}>
                      {o.enabled === false && <span aria-hidden="true">⊘ </span>}
                      {o.name}
                    </button>
                  </td>
                  <td>{typeLabel(o)}</td>
                  <td>{o.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {(open || shareOpen) && (
          <div className={styles.props} role="dialog" aria-label={`${shareOpen ? REPORTS_SHARE.path : open?.name} ${t.dirProperties}`}>
            <p className={styles.propsTitle}>
              {shareOpen ? REPORTS_SHARE.path : open?.name} {t.dirProperties}
            </p>
            <div className={styles.tabs} role="tablist" aria-label={t.dirProperties}>
              {tabs.map((tab) => (
                <button key={tab} type="button" role="tab" aria-selected={state.tab === tab} className={styles.tab} data-dir-tab={tab} onClick={() => act({ type: 'tab', tab })}>
                  {TAB_LABEL[tab]}
                </button>
              ))}
            </div>
            <div role="tabpanel" className={styles.tabPanel}>
              {shareOpen ? <ShareTab tab={state.tab} onOpen={(id) => act({ type: 'open-object', id })} /> : open ? <ObjectTab o={open} tab={state.tab} onOpen={(id) => act({ type: 'open-object', id })} /> : null}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className={styles.field}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function ObjLink({ id, onOpen }: { id: string; onOpen: (id: string) => void }) {
  const o = dirObject(id);
  if (!o) return <code>{id}</code>;
  return (
    <button type="button" className={styles.objButton} data-dir-object={id} onClick={() => onOpen(id)}>
      {o.name}
    </button>
  );
}

function ObjectTab({ o, tab, onOpen }: { o: DirObject; tab: DirTab; onOpen: (id: string) => void }) {
  switch (tab) {
    case 'general':
      return (
        <dl className={styles.fields}>
          <Field label={t.dirName}>{o.name}</Field>
          <Field label={t.dirDescription}>{o.description}</Field>
          {o.kind === 'group' && (
            <>
              <Field label={t.dirGroupScope}>{o.groupScope}</Field>
              <Field label={t.dirGroupType}>
                <strong data-group-type={o.groupType}>{o.groupType}</strong>
              </Field>
            </>
          )}
          {o.kind === 'computer' && (
            <>
              <Field label={t.dirDnsName}>{`${o.name.toLowerCase()}.lab.example`}</Field>
              <Field label={t.dirRole}>
                <strong>{o.role}</strong>
              </Field>
            </>
          )}
          {o.kind === 'user' && <Field label={t.dirLogon}>{`${o.id}@lab.example`}</Field>}
          <Field label={t.dirLocation}>
            <code>{ouPath(o.id) ? `${ouPath(o.id)}/` : ''}</code>
            {dirObject(o.parent ?? '')?.name}
          </Field>
        </dl>
      );
    case 'member-of':
      return o.memberOf.length === 0 ? (
        <p className={styles.empty}>{t.dirNoGroups}</p>
      ) : (
        <table className={styles.list}>
          <thead>
            <tr>
              <th scope="col">{t.dirName}</th>
              <th scope="col">{t.dirType}</th>
            </tr>
          </thead>
          <tbody>
            {o.memberOf.map((g) => {
              const go = dirObject(g);
              return (
                <tr key={g}>
                  <td>
                    <ObjLink id={g} onOpen={onOpen} />
                  </td>
                  <td>{go ? typeLabel(go) : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      );
    case 'members': {
      const ms = membersOf(o.id);
      return ms.length === 0 ? (
        <p className={styles.empty}>{t.dirNoMembers}</p>
      ) : (
        <table className={styles.list}>
          <thead>
            <tr>
              <th scope="col">{t.dirName}</th>
              <th scope="col">{t.dirType}</th>
            </tr>
          </thead>
          <tbody>
            {ms.map((m) => (
              <tr key={m.id}>
                <td>
                  <ObjLink id={m.id} onOpen={onOpen} />
                </td>
                <td>{typeLabel(m)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      );
    }
    case 'account':
      return (
        <dl className={styles.fields}>
          <Field label={t.dirLogon}>{`${o.id}@lab.example`}</Field>
          <Field label={t.dirAccountOptions}>
            <label className={styles.check}>
              <input type="checkbox" checked={o.enabled === false} readOnly disabled /> {t.dirAccountDisabled}
            </label>
          </Field>
        </dl>
      );
    case 'security':
      return null;
  }
}

function ShareTab({ tab, onOpen }: { tab: DirTab; onOpen: (id: string) => void }) {
  if (tab === 'general')
    return (
      <dl className={styles.fields}>
        <Field label={t.dirSharePath}>
          <code>{REPORTS_SHARE.path}</code>
        </Field>
        <Field label={t.dirShareHost}>
          {REPORTS_SHARE.hostId} ({dirObject(REPORTS_SHARE.hostId)?.role})
        </Field>
        <Field label={t.dirShareDate}>{REPORTS_SHARE.date}</Field>
      </dl>
    );
  return (
    <>
      <table className={styles.list} data-share-acl="true">
        <thead>
          <tr>
            <th scope="col">{t.dirPrincipal}</th>
            <th scope="col">{t.dirRights}</th>
          </tr>
        </thead>
        <tbody>
          {REPORTS_SHARE.entries.map((e) => (
            <tr key={e.principal}>
              <td>{dirObject(e.principal) ? <ObjLink id={e.principal} onOpen={onOpen} /> : <code>{e.principal}</code>}</td>
              <td>{e.rights}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={styles.limitsTitle}>{t.dirLimits}</p>
      <ul className={styles.limits}>
        {REPORTS_SHARE.limits.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </>
  );
}

export { createDirectory };
