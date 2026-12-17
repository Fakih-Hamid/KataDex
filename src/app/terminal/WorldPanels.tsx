/**
 * Side panels for goal scenarios that are not about folders: processes, services, logs, git,
 * network, containers and environment. Plain accessible tables that read `state.world`; they show
 * the machine as it is now, so they never reveal more than the shell itself could print.
 */
import type { ReactNode } from 'react';
import { t } from '@/content/ui/strings.en';
import { world, type TerminalState } from '@/engine/terminal';
import styles from './Terminal.module.css';

export type WorldView = 'processes' | 'services' | 'logs' | 'git' | 'network' | 'containers' | 'env';

function Table({ caption, head, rows, empty }: { caption: string; head: readonly string[]; rows: readonly (readonly ReactNode[])[]; empty?: string }) {
  return (
    <div className={styles.worldWrap}>
      <table className={styles.worldTable}>
        <caption className={styles.worldCaption}>{caption}</caption>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={head.length} className={styles.quiet}>
                {empty ?? t.termWorldEmpty}
              </td>
            </tr>
          ) : (
            rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j}>{c}</td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

const mono = (s: string | number) => <code>{s}</code>;

export function WorldPanel({ state, view }: { state: TerminalState; view: WorldView }) {
  const w = state.world;
  const windows = state.vfs.style === 'windows';
  switch (view) {
    case 'processes': {
      const jobs = w.procs.jobs.filter((j) => j.state === 'running' || j.state === 'stopped');
      return (
        <>
          <Table
            caption={t.termViewProcesses}
            head={['PID', t.termColUser, 'CPU %', t.termColCommand]}
            rows={[...w.procs.processes].sort((a, b) => a.pid - b.pid).map((p) => [mono(p.pid), p.user, p.cpu.toFixed(1), mono(p.command)])}
          />
          {jobs.length > 0 && <Table caption={t.termViewJobs} head={['#', t.termColState, t.termColCommand]} rows={jobs.map((j) => [mono(`[${j.id}]`), j.state, mono(j.command)])} />}
        </>
      );
    }
    case 'services':
      return windows ? (
        <Table caption={t.termViewServices} head={[t.termColName, t.termColStatus, t.termColStart]} rows={w.services.winServices.map((s) => [mono(s.name), s.status, s.startType])} />
      ) : (
        <Table caption={t.termViewServices} head={[t.termColName, t.termColActive, t.termColEnabled]} rows={w.services.units.map((u) => [mono(u.name), u.active, u.enabled])} />
      );
    case 'logs':
      return windows ? (
        <Table caption={t.termViewLogs} head={[t.termColTime, t.termColSource, t.termColMessage]} rows={w.services.eventLog.slice(-8).map((e) => [e.time, e.source, e.message])} />
      ) : (
        <Table caption={t.termViewLogs} head={[t.termColTime, t.termColUnit, t.termColMessage]} rows={w.services.journal.slice(-8).map((e) => [e.time, e.unit, e.message])} />
      );
    case 'git':
      return (
        <Table
          caption={t.termViewGit}
          head={[t.termColRepo, t.termColBranch, t.termColStatus]}
          rows={w.git.repos.map((r) => {
            const st = world.git.gitStatus(r, state.vfs);
            const summary = st.clean ? t.termGitClean : `${st.staged.length} ${t.termGitStaged}, ${st.unstaged.length} ${t.termGitChanged}, ${st.untracked.length} ${t.termGitUntracked}`;
            return [mono(r.root), r.branch ?? t.termGitDetached, summary];
          })}
        />
      );
    case 'network':
      return (
        <>
          <Table
            caption={t.termViewNetwork}
            head={[t.termColInterface, t.termColAddress, t.termColState]}
            rows={w.net.interfaces.map((i) => [mono(i.alias ?? i.name), mono(i.ipv4.map((a) => `${a.address}/${a.prefix}`).join(', ') || '—'), i.up ? 'up' : 'down'])}
          />
          <Table
            caption={t.termViewListening}
            head={[t.termColProto, t.termColPort, t.termColProcess]}
            rows={w.net.sockets.filter((s) => s.state === 'LISTEN').map((s) => [s.proto, mono(s.localPort), s.process ?? '—'])}
          />
        </>
      );
    case 'containers':
      return (
        <Table
          caption={t.termViewContainers}
          head={[t.termColName, t.termColImage, t.termColStatus]}
          rows={w.containers.containers.map((c) => [mono(c.name), mono(c.image), c.status === 'exited' ? `exited (${c.exitCode ?? 0})` : c.status])}
        />
      );
    case 'env': {
      const vars = Object.entries(w.env.vars)
        .filter(([, v]) => v.exported)
        .sort(([a], [b]) => a.localeCompare(b));
      return <Table caption={t.termViewEnv} head={[t.termColName, t.termColValue]} rows={vars.map(([k, v]) => [mono(k), mono(v.value)])} />;
    }
  }
}
