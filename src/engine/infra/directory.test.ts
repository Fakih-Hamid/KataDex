import { describe, expect, it } from 'vitest';
import { DIRECTORY, REPORTS_SHARE, childrenOf, createDirectory, dirObject, effectiveAccess, membersOf, ouPath, stepDirectory, tabsFor, transitiveGroups } from './directory.ts';

describe('directory model (lab.example)', () => {
  it('uses fictional role accounts and documented containers only', () => {
    const users = DIRECTORY.filter((o) => o.kind === 'user').map((o) => o.id).sort();
    expect(users).toEqual(['admin-ops', 'helpdesk-01', 'svc-backup', 'svc-portal', 'temp-contractor', 'user']);
    expect(childrenOf('OU-DC').map((o) => o.id)).toEqual(['DC-01', 'DC-02']);
    expect(dirObject('FILE-01')?.role).toBe('Member server');
    expect(ouPath('user')).toBe('lab.example/Staff');
    for (const o of DIRECTORY) for (const g of o.memberOf) expect(dirObject(g)?.kind, `${o.id} → ${g}`).toBe('group');
  });

  it('effective access follows nesting; OUs and distribution groups grant nothing', () => {
    expect(effectiveAccess('user')).toMatchObject({ rights: 'Read', via: ['user', 'GG-Staff', 'DL-Reports-Read'], canSignIn: true });
    expect(effectiveAccess('helpdesk-01').rights).toBe('Read');
    expect(effectiveAccess('admin-ops')).toMatchObject({ rights: 'Modify', via: ['admin-ops', 'GG-Ops', 'DL-Reports-Modify'] });
    expect(effectiveAccess('svc-portal').rights).toBe('None');
    expect(effectiveAccess('All-Staff-Mail').rights).toBe('None');
    expect(REPORTS_SHARE.entries.some((e) => dirObject(e.principal)?.groupType === 'Distribution')).toBe(false);
    expect(transitiveGroups('user').map((g) => g.groupId)).toEqual(['GG-Staff', 'All-Staff-Mail', 'DL-Reports-Read']);
  });

  it('a disabled account keeps its groups but cannot sign in', () => {
    const a = effectiveAccess('temp-contractor');
    expect(a.rights).toBe('Read');
    expect(a.canSignIn).toBe(false);
    expect(membersOf('GG-Staff').map((o) => o.id)).toContain('temp-contractor');
  });

  it('console navigation is stateful with tabs and Back; invalid actions are no-ops', () => {
    let s = createDirectory();
    let r = stepDirectory(s, { type: 'open-container', id: 'OU-IT' });
    expect(r.events[0]).toMatchObject({ type: 'directory.container', id: 'OU-IT' });
    s = r.state;
    r = stepDirectory(s, { type: 'open-object', id: 'helpdesk-01' });
    s = r.state;
    expect(tabsFor(s.openId)).toEqual(['general', 'member-of', 'account']);
    r = stepDirectory(s, { type: 'tab', tab: 'members' });
    expect(r.state).toBe(s);
    expect(r.events[0]?.type).toBe('directory.noop');
    s = stepDirectory(s, { type: 'tab', tab: 'member-of' }).state;
    expect(s.tab).toBe('member-of');
    s = stepDirectory(s, { type: 'open-object', id: 'GG-Helpdesk' }).state;
    expect(s.containerId).toBe('OU-Groups');
    expect(tabsFor(s.openId)).toContain('members');
    s = stepDirectory(s, { type: 'back' }).state;
    expect(s.openId).toBe('helpdesk-01');
    expect(s.tab).toBe('member-of');
    s = stepDirectory(s, { type: 'open-share' }).state;
    expect(s.openId).toBe(REPORTS_SHARE.id);
    expect(s.tab).toBe('security');
    expect(stepDirectory(createDirectory(), { type: 'back' }).events[0]?.type).toBe('directory.noop');
  });
});
