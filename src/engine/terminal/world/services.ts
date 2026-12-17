/**
 * Services and logs: systemd-like units with a journal, Windows services with an event log.
 * Pure helpers: each transition returns the new slices plus the journal lines it wrote.
 * Starting a unit spawns its main process (procs slice); stopping sends it TERM.
 */
import type { EventLogEntry, ProcSlice, ServiceSlice, ServiceUnit, JournalEntry, WinService, World } from './types.ts';

export function unitName(name: string): string {
  return name.includes('.') ? name : `${name}.service`;
}

export function findUnit(services: ServiceSlice, name: string): ServiceUnit | undefined {
  const full = unitName(name);
  return services.units.find((u) => u.name === full);
}

export function findWinService(services: ServiceSlice, name: string): WinService | undefined {
  const lower = name.toLowerCase();
  return services.winServices.find((s) => s.name.toLowerCase() === lower || s.displayName.toLowerCase() === lower);
}

/** Journal lines for one unit, oldest first; `lines` keeps the last N (journalctl -n). */
export function journalFor(services: ServiceSlice, unit: string | null, opts: { lines?: number; priorityAtMost?: number } = {}): JournalEntry[] {
  const full = unit === null ? null : unitName(unit);
  let entries = services.journal.filter((e) => (full === null || e.unit === full) && (opts.priorityAtMost === undefined || e.priority <= opts.priorityAtMost));
  if (opts.lines !== undefined) entries = entries.slice(Math.max(0, entries.length - opts.lines));
  return entries;
}

/** `Jun 15 09:00:00 lab nginx[812]: message` (journalctl short format). */
export function formatJournalLine(e: JournalEntry): string {
  const [date = '', time = ''] = e.time.split(' ');
  const [, m = '1', d = '1'] = date.split('-');
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1] ?? 'Jan';
  return `${month} ${d.padStart(2, '0')} ${time} ${e.host} ${e.ident}${e.pid !== null ? `[${e.pid}]` : ''}: ${e.message}`;
}

function now(world: World): string {
  return `${world.system.now.date} ${world.system.now.time}`;
}

function systemdLine(world: World, unit: ServiceUnit, message: string): JournalEntry {
  return { time: now(world), host: world.identity.host, unit: unit.name, ident: 'systemd', pid: 1, priority: 6, message };
}

function replaceUnit(services: ServiceSlice, unit: ServiceUnit): ServiceSlice {
  return { ...services, units: services.units.map((u) => (u.name === unit.name ? unit : u)) };
}

export interface UnitTransition {
  readonly services: ServiceSlice;
  readonly procs: ProcSlice;
  readonly unit: ServiceUnit;
  readonly journal: readonly JournalEntry[];
}

/** systemctl start: spawns the main process and logs "Starting…" / "Started…". Already active: no change. */
export function startUnit(world: World, name: string): UnitTransition | undefined {
  const unit = findUnit(world.services, name);
  if (!unit) return undefined;
  if (unit.active === 'active') return { services: world.services, procs: world.procs, unit, journal: [] };
  const pid = world.procs.nextPid;
  const exe = unit.exec.split(' ')[0] ?? unit.exec;
  const procName = exe.split('/').pop() ?? exe;
  const procs: ProcSlice = {
    ...world.procs,
    nextPid: pid + 1,
    processes: [
      ...world.procs.processes,
      { pid, ppid: 1, user: 'root', name: procName, command: unit.exec, cpu: 0, mem: 0.2, rssKb: 4096, state: 'S', start: world.system.now.time.slice(0, 5), tty: '?', handlesTerm: true, unit: unit.name },
    ],
  };
  const next: ServiceUnit = { ...unit, active: 'active', sub: 'running', mainPid: pid, since: now(world) };
  const journal = [systemdLine(world, unit, `Starting ${unit.description}...`), systemdLine(world, unit, `Started ${unit.description}.`)];
  return { services: { ...replaceUnit(world.services, next), journal: [...world.services.journal, ...journal] }, procs, unit: next, journal };
}

/** systemctl stop: TERM to the main process, logs "Stopping…" / "Stopped…". */
export function stopUnit(world: World, name: string): UnitTransition | undefined {
  const unit = findUnit(world.services, name);
  if (!unit) return undefined;
  if (unit.active !== 'active') return { services: world.services, procs: world.procs, unit, journal: [] };
  const procs: ProcSlice = { ...world.procs, processes: world.procs.processes.filter((p) => p.pid !== unit.mainPid && p.unit !== unit.name) };
  const next: ServiceUnit = { ...unit, active: 'inactive', sub: 'dead', mainPid: null, since: now(world) };
  const journal = [systemdLine(world, unit, `Stopping ${unit.description}...`), systemdLine(world, unit, `${unit.name}: Deactivated successfully.`), systemdLine(world, unit, `Stopped ${unit.description}.`)];
  return { services: { ...replaceUnit(world.services, next), journal: [...world.services.journal, ...journal] }, procs, unit: next, journal };
}

/** systemctl restart: stop then start (a new main pid). Works from inactive or failed too. */
export function restartUnit(world: World, name: string): UnitTransition | undefined {
  const stopped = stopUnit(world, name);
  if (!stopped) return undefined;
  const mid: World = { ...world, services: stopped.services, procs: stopped.procs };
  const failedReset = stopped.unit.active === 'failed' ? { ...mid, services: replaceUnit(mid.services, { ...stopped.unit, active: 'inactive', sub: 'dead' }) } : mid;
  const started = startUnit(failedReset, name);
  if (!started) return undefined;
  return { ...started, journal: [...stopped.journal, ...started.journal] };
}

/** systemctl enable / disable: changes the boot-time state only (not the running state). */
export function setUnitEnabled(world: World, name: string, enabled: boolean): UnitTransition | undefined {
  const unit = findUnit(world.services, name);
  if (!unit) return undefined;
  const next: ServiceUnit = { ...unit, enabled: enabled ? 'enabled' : 'disabled' };
  return { services: replaceUnit(world.services, next), procs: world.procs, unit: next, journal: [] };
}

/** Windows service transitions (Start-Service, Stop-Service, Set-Service -StartupType, sc config). */
export function setWinService(services: ServiceSlice, name: string, change: Partial<Pick<WinService, 'status' | 'startType'>>): ServiceSlice | undefined {
  const svc = findWinService(services, name);
  if (!svc) return undefined;
  const next: WinService = { ...svc, ...change };
  return { ...services, winServices: services.winServices.map((s) => (s.name === svc.name ? next : s)) };
}

// ───────────────────────────── Extensions (system family) ─────────────────────────────

/** A start that fails: the unit ends `failed` and the journal records why (as systemd logs it). */
export function failUnit(world: World, name: string, ident: string, message: string): UnitTransition | undefined {
  const unit = findUnit(world.services, name);
  if (!unit) return undefined;
  const failedPid = world.procs.nextPid;
  const next: ServiceUnit = { ...unit, active: 'failed', sub: 'failed', mainPid: null, since: now(world) };
  const journal: JournalEntry[] = [
    systemdLine(world, unit, `Starting ${unit.description}...`),
    { time: now(world), host: world.identity.host, unit: unit.name, ident, pid: failedPid, priority: 3, message },
    { ...systemdLine(world, unit, `${unit.name}: Main process exited, code=exited, status=1/FAILURE`), priority: 3 },
    { ...systemdLine(world, unit, `${unit.name}: Failed with result 'exit-code'.`), priority: 4 },
    { ...systemdLine(world, unit, `Failed to start ${unit.description}.`), priority: 3 },
  ];
  const procs: ProcSlice = { ...world.procs, nextPid: failedPid + 1, processes: world.procs.processes.filter((p) => p.unit !== unit.name) };
  return { services: { ...replaceUnit(world.services, next), journal: [...world.services.journal, ...journal] }, procs, unit: next, journal };
}

/** Executable image of a Windows service (svchost-hosted services share `svchost`). */
export function winServiceImage(name: string): string {
  const map: Readonly<Record<string, string>> = { spooler: 'spoolsv', sshd: 'sshd', backupagent: 'BackupAgent' };
  return map[name.toLowerCase()] ?? 'svchost';
}

export interface WinTransition {
  readonly services: ServiceSlice;
  readonly procs: ProcSlice;
  readonly service: WinService;
}

function nowOf(world: World): string {
  return `${world.system.now.date} ${world.system.now.time}`;
}

function scmEvent(world: World, services: ServiceSlice, svc: WinService, state: 'running' | 'stopped'): ServiceSlice {
  const index = Math.max(0, ...services.eventLog.map((e) => e.index)) + 1;
  return {
    ...services,
    eventLog: [...services.eventLog, { index, time: nowOf(world), log: 'System', level: 'Information', source: 'Service Control Manager', eventId: 7036, message: `The ${svc.displayName} service entered the ${state} state.` }],
  };
}

/** Start a Windows service: a new process (pid from the process table) and an SCM 7036 event. */
export function startWinService(world: World, name: string): WinTransition | undefined {
  const svc = findWinService(world.services, name);
  if (!svc) return undefined;
  if (svc.status === 'Running') return { services: world.services, procs: world.procs, service: svc };
  const pid = world.procs.nextPid;
  const image = winServiceImage(svc.name);
  const procs: ProcSlice = {
    ...world.procs,
    nextPid: pid + 1,
    processes: [
      ...world.procs.processes,
      { pid, ppid: 700, user: 'SYSTEM', name: image, command: image === 'svchost' ? `C:\\Windows\\system32\\svchost.exe -k netsvcs -p -s ${svc.name}` : `C:\\Windows\\System32\\${image}.exe`, cpu: 0, mem: 0.2, rssKb: 8192, state: 'S', start: world.system.now.time.slice(0, 5), tty: 'Services', handlesTerm: true, unit: svc.name },
    ],
  };
  const service: WinService = { ...svc, status: 'Running', pid };
  const replaced: ServiceSlice = { ...world.services, winServices: world.services.winServices.map((s) => (s.name === svc.name ? service : s)) };
  return { services: scmEvent(world, replaced, service, 'running'), procs, service };
}

/** Stop a Windows service: its own process ends (a shared svchost stays while another service uses it). */
export function stopWinService(world: World, name: string): WinTransition | undefined {
  const svc = findWinService(world.services, name);
  if (!svc) return undefined;
  if (svc.status === 'Stopped') return { services: world.services, procs: world.procs, service: svc };
  const shared = svc.pid !== null && world.services.winServices.some((s) => s.name !== svc.name && s.pid === svc.pid && s.status === 'Running');
  const procs: ProcSlice = shared ? world.procs : { ...world.procs, processes: world.procs.processes.filter((p) => p.pid !== svc.pid) };
  const service: WinService = { ...svc, status: 'Stopped', pid: null };
  const replaced: ServiceSlice = { ...world.services, winServices: world.services.winServices.map((s) => (s.name === svc.name ? service : s)) };
  return { services: scmEvent(world, replaced, service, 'stopped'), procs, service };
}

/** Restart-Service / net stop + net start: stop, then start with a new pid. */
export function restartWinService(world: World, name: string): WinTransition | undefined {
  const stopped = stopWinService(world, name);
  if (!stopped) return undefined;
  return startWinService({ ...world, services: stopped.services, procs: stopped.procs }, name);
}

/** Append an Application/System event (a service that failed to start, for instance). */
export function addWinEvent(world: World, services: ServiceSlice, entry: Omit<EventLogEntry, 'index' | 'time'>): ServiceSlice {
  const index = Math.max(0, ...services.eventLog.map((e) => e.index)) + 1;
  return { ...services, eventLog: [...services.eventLog, { ...entry, index, time: nowOf(world) }] };
}
