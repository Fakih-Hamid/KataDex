/**
 * Processes and jobs. Pure helpers over `ProcSlice` (and the VFS for lock files).
 *
 * Signals: TERM lets a process that `handlesTerm` clean up (its lock file disappears, a `cleanup`
 * event is produced); KILL ends it immediately and leaves its lock file behind (stale lock lesson);
 * STOP / CONT stop and resume; INT behaves like TERM for foreground programs. Processes owned by
 * another user cannot be signalled without privilege.
 */
import type { TerminalEvent, Vfs } from '../types.ts';
import { removeNode } from '../vfs.ts';
import type { Job, ProcSlice, Process } from './types.ts';

export type SignalName = 'TERM' | 'KILL' | 'INT' | 'HUP' | 'STOP' | 'CONT' | 'TSTP';

/** Signal numbers on Linux (x86_64). macOS differs for a few (STOP 17, CONT 19, TSTP 18). */
export const SIGNAL_NUMBERS: Readonly<Record<SignalName, number>> = { HUP: 1, INT: 2, KILL: 9, TERM: 15, CONT: 18, STOP: 19, TSTP: 20 };
export const SIGNAL_NUMBERS_MACOS: Readonly<Record<SignalName, number>> = { HUP: 1, INT: 2, KILL: 9, TERM: 15, CONT: 19, STOP: 17, TSTP: 18 };

/** Parse `-9`, `-KILL`, `-SIGKILL`, `-s KILL`, `KILL`, `9` into a signal name. */
export function parseSignal(text: string, macos = false): SignalName | undefined {
  const t = text.replace(/^-/, '').toUpperCase().replace(/^SIG/, '');
  const table = macos ? SIGNAL_NUMBERS_MACOS : SIGNAL_NUMBERS;
  if (/^\d+$/.test(t)) return (Object.keys(table) as SignalName[]).find((k) => table[k] === Number(t));
  return (Object.keys(table) as SignalName[]).includes(t as SignalName) ? (t as SignalName) : undefined;
}

export function findProcess(procs: ProcSlice, pid: number): Process | undefined {
  return procs.processes.find((p) => p.pid === pid);
}

/** Processes whose short name matches exactly (pgrep default) or whose command line contains `text` (pgrep -f). */
export function findByName(procs: ProcSlice, text: string, opts: { fullCommand?: boolean; ignoreCase?: boolean } = {}): Process[] {
  const norm = (s: string) => (opts.ignoreCase ? s.toLowerCase() : s);
  const needle = norm(text);
  return procs.processes.filter((p) => (opts.fullCommand ? norm(p.command).includes(needle) : norm(p.name).includes(needle)));
}

export interface SpawnSpec {
  readonly name: string;
  readonly command: string;
  readonly user: string;
  readonly tty?: string;
  readonly handlesTerm?: boolean;
  readonly lockFile?: string;
  readonly cpu?: number;
  readonly mem?: number;
  readonly start: string;
}

/** Add a process with the next pid. */
export function spawnProcess(procs: ProcSlice, spec: SpawnSpec): { procs: ProcSlice; process: Process } {
  const process: Process = {
    pid: procs.nextPid,
    ppid: procs.shellPid,
    user: spec.user,
    name: spec.name,
    command: spec.command,
    cpu: spec.cpu ?? 0,
    mem: spec.mem ?? 0.1,
    rssKb: 2048,
    state: 'S',
    start: spec.start,
    tty: spec.tty ?? 'pts/0',
    handlesTerm: spec.handlesTerm ?? true,
    ...(spec.lockFile !== undefined ? { lockFile: spec.lockFile } : {}),
  };
  return { procs: { ...procs, processes: [...procs.processes, process], nextPid: procs.nextPid + 1 }, process };
}

/** Register a job for a process (`&`, Ctrl+Z). Job ids start at 1 and reuse the lowest free number, as bash does. */
export function addJob(procs: ProcSlice, pid: number, command: string, state: Job['state'], nohup = false): { procs: ProcSlice; job: Job } {
  const used = new Set(procs.jobs.filter((j) => j.state === 'running' || j.state === 'stopped').map((j) => j.id));
  let id = 1;
  while (used.has(id)) id += 1;
  const job: Job = { id, pid, command, state, reported: false, nohup };
  const jobs = [...procs.jobs.filter((j) => j.id !== id), job];
  const processes = procs.processes.map((p) => (p.pid === pid ? { ...p, jobId: id } : p));
  return { procs: { ...procs, jobs, processes, lastBackgroundPid: state === 'running' ? pid : procs.lastBackgroundPid }, job };
}

export function jobById(procs: ProcSlice, id: number): Job | undefined {
  return procs.jobs.find((j) => j.id === id && (j.state === 'running' || j.state === 'stopped'));
}

/** `%1`, `%%`, `%+` (current job), `%-` (previous), `%sleep` (command prefix). */
export function resolveJobSpec(procs: ProcSlice, spec: string): Job | undefined {
  const live = procs.jobs.filter((j) => j.state === 'running' || j.state === 'stopped');
  if (spec === '%%' || spec === '%+' || spec === '%' || spec === '') return live[live.length - 1];
  if (spec === '%-') return live[live.length - 2];
  const m = /^%(\d+)$/.exec(spec);
  if (m) return jobById(procs, Number(m[1]));
  const prefix = spec.replace(/^%/, '');
  return live.find((j) => j.command.startsWith(prefix));
}

export function setJobState(procs: ProcSlice, id: number, state: Job['state']): ProcSlice {
  return { ...procs, jobs: procs.jobs.map((j) => (j.id === id ? { ...j, state, reported: false } : j)) };
}

/** Jobs that finished since the last prompt and still need their "Done" line. */
export function unreportedJobs(procs: ProcSlice): Job[] {
  return procs.jobs.filter((j) => !j.reported && (j.state === 'done' || j.state === 'terminated' || j.state === 'killed'));
}

export function markReported(procs: ProcSlice): ProcSlice {
  return {
    ...procs,
    jobs: procs.jobs.filter((j) => j.state === 'running' || j.state === 'stopped').map((j) => j),
  };
}

export interface SignalResult {
  readonly procs: ProcSlice;
  readonly vfs: Vfs;
  readonly events: TerminalEvent[];
  readonly outcome: Extract<TerminalEvent, { type: 'process-signal' }>['outcome'];
}

/**
 * Deliver a signal. `asUser` is the sender (root may signal anyone).
 * TERM/INT/HUP: graceful when `handlesTerm` (lock file removed, `cleanup` event); otherwise like KILL.
 */
export function signalProcess(procs: ProcSlice, vfs: Vfs, pid: number, signal: SignalName, asUser: string): SignalResult {
  const target = findProcess(procs, pid);
  if (!target) {
    return { procs, vfs, events: [{ type: 'process-signal', pid, signal, outcome: 'no-such-process' }], outcome: 'no-such-process' };
  }
  if (asUser !== 'root' && target.user !== asUser) {
    return { procs, vfs, events: [{ type: 'process-signal', pid, signal, outcome: 'not-permitted' }], outcome: 'not-permitted' };
  }
  const events: TerminalEvent[] = [];
  const jobState = (state: Job['state']) => (target.jobId !== undefined ? setJobState(procs, target.jobId, state) : procs);
  if (signal === 'STOP' || signal === 'TSTP') {
    const next = jobState('stopped');
    events.push({ type: 'process-signal', pid, signal, outcome: 'stopped' });
    if (target.jobId !== undefined) events.push({ type: 'job-changed', id: target.jobId, pid, state: 'stopped' });
    return { procs: { ...next, processes: next.processes.map((p) => (p.pid === pid ? { ...p, state: 'T' } : p)) }, vfs, events, outcome: 'stopped' };
  }
  if (signal === 'CONT') {
    const next = jobState('running');
    events.push({ type: 'process-signal', pid, signal, outcome: 'continued' });
    if (target.jobId !== undefined) events.push({ type: 'job-changed', id: target.jobId, pid, state: 'running' });
    return { procs: { ...next, processes: next.processes.map((p) => (p.pid === pid ? { ...p, state: 'S' } : p)) }, vfs, events, outcome: 'continued' };
  }
  const graceful = signal !== 'KILL' && target.handlesTerm;
  let nextVfs = vfs;
  if (graceful && target.lockFile) {
    const removed = removeNode(vfs, target.lockFile);
    if (removed.ok) {
      nextVfs = removed.vfs;
      events.push({ type: 'cleanup', pid, removed: [target.lockFile] });
    }
  }
  const outcome = graceful ? 'terminated' : 'killed';
  events.push({ type: 'process-signal', pid, signal, outcome });
  const finalJob: Job['state'] = graceful ? 'terminated' : 'killed';
  const afterJob = jobState(finalJob);
  if (target.jobId !== undefined) events.push({ type: 'job-changed', id: target.jobId, pid, state: finalJob });
  const next: ProcSlice = {
    ...afterJob,
    processes: afterJob.processes.filter((p) => p.pid !== pid),
    foreground: afterJob.foreground === pid ? null : afterJob.foreground,
  };
  return { procs: next, vfs: nextVfs, events, outcome };
}

/** End a process normally (exit 0): used when a background command finishes. */
export function finishProcess(procs: ProcSlice, pid: number): ProcSlice {
  const target = findProcess(procs, pid);
  const jobs = target?.jobId !== undefined ? procs.jobs.map((j) => (j.id === target.jobId ? { ...j, state: 'done' as const, reported: false } : j)) : procs.jobs;
  return { ...procs, jobs, processes: procs.processes.filter((p) => p.pid !== pid), foreground: procs.foreground === pid ? null : procs.foreground };
}

/** `ps aux`-style sort: by pid. */
export function processesByPid(procs: ProcSlice): Process[] {
  return [...procs.processes].sort((a, b) => a.pid - b.pid);
}

/** Top consumers first (top, Get-Process | Sort-Object CPU -Descending). */
export function processesByCpu(procs: ProcSlice): Process[] {
  return [...procs.processes].sort((a, b) => b.cpu - a.cpu || a.pid - b.pid);
}

// ───────────────────────────── Extensions (system family) ─────────────────────────────

/** Direct and indirect children of a process (taskkill /t, killing a process group). */
export function descendantsOf(procs: ProcSlice, pid: number): Process[] {
  const out: Process[] = [];
  const walk = (parent: number) => {
    for (const p of procs.processes) {
      if (p.ppid === parent && p.pid !== parent && !out.includes(p)) {
        out.push(p);
        walk(p.pid);
      }
    }
  };
  walk(pid);
  return out;
}

/** Processes by memory use, largest first (top -o %MEM, Sort-Object WS). */
export function processesByMem(procs: ProcSlice): Process[] {
  return [...procs.processes].sort((a, b) => b.mem - a.mem || a.pid - b.pid);
}

/** Processes whose name or full command line matches a regular expression (pgrep / pkill). */
export function matchProcesses(procs: ProcSlice, pattern: RegExp, opts: { fullCommand?: boolean; exact?: boolean; user?: string } = {}): Process[] {
  return processesByPid(procs).filter((p) => {
    if (opts.user !== undefined && p.user !== opts.user) return false;
    const subject = opts.fullCommand ? p.command : p.name;
    if (opts.exact) {
      const m = subject.match(pattern);
      return m !== null && m[0] === subject;
    }
    return pattern.test(subject);
  });
}
