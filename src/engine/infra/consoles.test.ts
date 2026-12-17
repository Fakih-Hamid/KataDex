import { describe, expect, it } from 'vitest';
import { EARLIER_SCENARIO_DATE, LAB_FIXTURE } from './fixture.ts';
import { breadcrumb, buildAllConsoles, buildEsxiHostConsole, buildLinuxSummaryConsole, buildServerManagerConsole, buildVcenterConsole, createConsole, stepConsole, visibleRows, SERVER_EVENTS, TEACHING_VIEW_LABEL, type ConsoleNode } from './consoles.ts';

const knownIds = new Set<string>([
  ...LAB_FIXTURE.devices.map((d) => d.id),
  ...LAB_FIXTURE.guests.map((g) => g.id),
  ...LAB_FIXTURE.datastores.map((d) => d.id),
  ...LAB_FIXTURE.portGroups.map((p) => p.id),
]);

function walk(nodes: readonly ConsoleNode[] | undefined, fn: (n: ConsoleNode) => void): void {
  for (const n of nodes ?? []) {
    fn(n);
    walk(n.children, fn);
  }
}

describe('consoles', () => {
  it('every console pins product, version, English UI, verification and the teaching label with sources', () => {
    for (const c of buildAllConsoles(LAB_FIXTURE)) {
      expect(c.version.length).toBeGreaterThan(0);
      expect(c.uiLanguage).toBe('English UI');
      expect(['demonstration', 'unverified']).toContain(c.verification);
      expect(c.label).toBe(TEACHING_VIEW_LABEL);
      expect(c.sources.length).toBeGreaterThan(0);
      for (const v of c.views) expect(['demonstration', 'unverified']).toContain(v.verification);
    }
  });

  it('reference only existing fixture IDs', () => {
    for (const c of buildAllConsoles(LAB_FIXTURE)) {
      for (const v of c.views) {
        walk(v.tree, (n) => {
          if (n.objectId) expect(knownIds.has(n.objectId), `${c.id}/${v.id}/${n.id}`).toBe(true);
        });
        for (const r of v.table?.rows ?? []) if (r.objectId) expect(knownIds.has(r.objectId), `${c.id}/${v.id}/${r.id}`).toBe(true);
      }
    }
    for (const e of SERVER_EVENTS) expect(knownIds.has(e.serverId)).toBe(true);
  });

  it('vCenter shows both hosts under LAB-DC and VC-01 as a guest of HV-02', () => {
    const vc = buildVcenterConsole(LAB_FIXTURE);
    const hc = vc.views.find((v) => v.id === 'hosts-and-clusters')!;
    const dc = hc.tree![0]!;
    expect(dc.label).toBe('LAB-DC');
    expect(dc.children!.map((h) => h.objectId)).toEqual(['HV-01', 'HV-02']);
    const hv02 = dc.children!.find((h) => h.objectId === 'HV-02')!;
    expect(hv02.children!.map((g) => g.objectId).sort()).toEqual(['DC-02', 'FILE-01', 'VC-01']);
    expect(hv02.details!['Managed by']).toBe('VC-01');
    const storage = vc.views.find((v) => v.id === 'storage')!;
    expect(storage.tree![0]!.children![0]!.objectId).toBe('DS-01');
  });

  it('a single ESXi host lists only its own guests, and the comparison changes with the date', () => {
    const hv01 = buildEsxiHostConsole(LAB_FIXTURE, 'HV-01');
    const rows = hv01.views[0]!.table!.rows.map((r) => r.objectId).sort();
    expect(rows).toEqual(['DC-01', 'WEB-01']);
    expect(hv01.views[0]!.note).toMatch(/2 of 5/);
    const march = buildEsxiHostConsole(LAB_FIXTURE, 'HV-01', EARLIER_SCENARIO_DATE);
    expect(march.views[0]!.table!.rows.map((r) => r.objectId).sort()).toEqual(['DC-01', 'FILE-01', 'WEB-01']);
    expect(() => buildEsxiHostConsole(LAB_FIXTURE, 'NAS-01')).toThrow();
  });

  it('Server Manager lists Windows guests with roles and binds events to a machine and time', () => {
    const sm = buildServerManagerConsole(LAB_FIXTURE);
    const servers = sm.views.find((v) => v.id === 'all-servers')!.table!;
    expect(servers.rows.map((r) => r.objectId).sort()).toEqual(['DC-01', 'DC-02', 'FILE-01']);
    expect(servers.rows.find((r) => r.objectId === 'DC-01')!.cells[1]).toBe('AD DS, DNS');
    const events = sm.views.find((v) => v.id === 'events')!.table!;
    const evt01 = events.rows.find((r) => r.id === 'evt:EVT-01')!;
    expect(evt01.objectId).toBe('FILE-01');
    expect(evt01.cells[4]).toBe('2025-06-14 02:41');
    // Events after the scenario date are not shown.
    expect(buildServerManagerConsole(LAB_FIXTURE, '2025-06-13').views[1]!.table!.rows.map((r) => r.id)).toEqual(['evt:EVT-02']);
  });

  it('Linux summary for WEB-01 separates current status from history', () => {
    const lx = buildLinuxSummaryConsole(LAB_FIXTURE);
    expect(lx.boundTo).toBe('WEB-01');
    expect(lx.verification).toBe('unverified');
    expect(lx.views.map((v) => v.id)).toEqual(['services', 'journal', 'disks']);
    // Status now: nginx is active even though the journal shows it failed twice the same morning.
    expect(lx.views[0]!.table!.rows.find((r) => r.cells[0] === 'nginx.service')?.cells[2]).toBe('active');
    expect(lx.views[1]!.table!.rows.some((r) => r.cells[1] === 'nginx.service' && r.cells[2] === 'err')).toBe(true);
    expect(lx.views[1]!.table!.rows.some((r) => r.cells[2] === 'err')).toBe(true);
    expect(() => buildLinuxSummaryConsole(LAB_FIXTURE, 'FILE-01')).toThrow();
  });

  it('navigation is stateful with breadcrumb, Back and a session filter', () => {
    const vc = buildVcenterConsole(LAB_FIXTURE);
    let state = createConsole(vc);
    expect(breadcrumb(vc, state)).toEqual([vc.product, 'Hosts and Clusters']);
    let r = stepConsole(vc, state, { type: 'select', nodeId: 'host:HV-02' });
    state = r.state;
    expect(r.events[0]).toMatchObject({ type: 'console.selected', objectId: 'HV-02' });
    r = stepConsole(vc, state, { type: 'select', nodeId: 'vm:FILE-01' });
    state = r.state;
    expect(breadcrumb(vc, state)).toEqual([vc.product, 'Hosts and Clusters', 'LAB-DC', 'hv-02.lab.example', 'FILE-01']);
    r = stepConsole(vc, state, { type: 'open-view', viewId: 'storage' });
    state = r.state;
    expect(state.viewId).toBe('storage');
    expect(state.selectedNodeId).toBeUndefined();
    r = stepConsole(vc, state, { type: 'back' });
    state = r.state;
    expect(state.viewId).toBe('hosts-and-clusters');
    expect(state.selectedNodeId).toBe('vm:FILE-01');
    r = stepConsole(vc, state, { type: 'back' });
    expect(r.state.selectedNodeId).toBe('host:HV-02');
    r = stepConsole(vc, r.state, { type: 'back' });
    r = stepConsole(vc, r.state, { type: 'back' });
    expect(r.events[0]!.type).toBe('console.noop');
    expect(stepConsole(vc, state, { type: 'select', nodeId: 'vm:NOPE' }).events[0]!.type).toBe('console.noop');

    const esxi = buildEsxiHostConsole(LAB_FIXTURE, 'HV-02');
    const s2 = stepConsole(esxi, createConsole(esxi), { type: 'filter', text: 'file' });
    expect(s2.events[0]).toMatchObject({ type: 'console.filtered', matchCount: 1 });
    expect(visibleRows(esxi, s2.state).map((r) => r.objectId)).toEqual(['FILE-01']);
    expect(JSON.stringify(s2.events)).not.toContain('"file"');
  });
});
