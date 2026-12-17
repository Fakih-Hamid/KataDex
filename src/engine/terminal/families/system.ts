/**
 * Family: system — owner: system-family engineer.
 * Skills: perms.*, proc.*, service.*, logs.*, disk.*, sys.* (permissions and ownership, processes and jobs,
 * services, logs, disk usage, system information).
 * Implementation per area in `system/`: perms-posix (whoami, id, groups, sudo, ls -l, stat, chmod, chown,
 * umask), perms-win (whoami, icacls, Get-Acl, takeown, runas), procs-posix (ps, pgrep, pkill, kill,
 * killall, top, htop, nohup), procs-win (Get-Process, Stop-Process, Start-Process, jobs, tasklist,
 * taskkill, start), services-posix (systemctl, journalctl, launchctl, log), services-win (Get-Service
 * and friends, sc, net, Get-WinEvent, wevtutil), info-posix (df, du, free, vm_stat, uptime, uname,
 * hostnamectl, sw_vers), info-win (Get-PSDrive, Get-Volume, Get-CimInstance, Get-ComputerInfo,
 * systeminfo, fsutil, ver). World slices: identity, procs, services, system (world/*.ts).
 * The core family provides jobs/fg/bg and the interpreter provides `&`, Ctrl+C and Ctrl+Z.
 * Goal checks and truths used by `scenarios/system.ts` are registered below.
 */
import type { TerminalEvent, TerminalState, Vfs, VfsNode } from '../types.ts';
import { lookup } from '../vfs.ts';
import { processesByCpu, processesByMem } from '../world/procs.ts';
import { extrasPath, filesystemUsageFull, humanSize, osFor, systemExtras, umaskOf, usageKb } from '../world/system.ts';
import { infoPosix } from './system/info-posix.ts';
import { infoWinCmd, infoWinPwsh } from './system/info-win.ts';
import { permsPosix } from './system/perms-posix.ts';
import { effectiveAcl, permsWinCmd, permsWinPwsh, principal, windowsOwner } from './system/perms-win.ts';
import { procsPosix } from './system/procs-posix.ts';
import { procsWinCmd, procsWinPwsh } from './system/procs-win.ts';
import { servicesPosix } from './system/services-posix.ts';
import { servicesWinCmd, servicesWinPwsh } from './system/services-win.ts';
import type { CommandFamily } from './types.ts';

const str = (v: unknown): string => (typeof v === 'string' ? v : String(v ?? ''));

/** A scenario path (`~/x`, `~/a/b`) in the profile's notation. */
function scenePath(vfs: Vfs, path: string): string {
  return extrasPath(vfs, vfs.style === 'windows' ? path.replace(/\//g, '\\') : path);
}

const unitKey = (u: string) => u.toLowerCase().replace(/\.service$/, '');

type ServiceEvent = Extract<TerminalEvent, { type: 'service-changed' }>;
const serviceEvents = (events: readonly TerminalEvent[]): ServiceEvent[] => events.filter((e): e is ServiceEvent => e.type === 'service-changed');
const isUp = (s: string) => s === 'active' || s === 'Running';
const isDown = (s: string) => s === 'inactive' || s === 'Stopped' || s === 'failed';

/** The unit went down and came back up during the attempt (a restart, not a reload). */
function restarted(events: readonly TerminalEvent[], unit: string): boolean {
  const mine = serviceEvents(events).filter((e) => unitKey(e.unit) === unitKey(unit));
  const down = mine.findIndex((e) => isDown(e.active));
  return down >= 0 && mine.slice(down + 1).some((e) => isUp(e.active));
}

function aclOf(state: TerminalState, path: string) {
  return effectiveAcl({ vfs: state.vfs }, scenePath(state.vfs, path));
}

function fsRoot(state: TerminalState) {
  const alive = (pid: number) => state.world.procs.processes.some((p) => p.pid === pid);
  const all = filesystemUsageFull(state.world.system, state.vfs, alive);
  return state.vfs.style === 'windows' ? all.find((u) => u.fs.drive === 'C') : all.find((u) => u.fs.mount === '/');
}

export const systemFamily: CommandFamily = {
  id: 'system',
  owner: 'system-family engineer',
  skills: ['perms.', 'proc.', 'service.', 'logs.', 'disk.', 'sys.'],
  posix: (f) => ({ ...permsPosix(f), ...procsPosix(f), ...servicesPosix(f), ...infoPosix(f) }),
  pwsh: () => {
    const procs = procsWinPwsh();
    const services = servicesWinPwsh();
    const info = infoWinPwsh();
    return {
      cmdlets: { ...permsWinPwsh(), ...procs.cmdlets, ...services.cmdlets, ...info.cmdlets },
      aliases: { ...procs.aliases, ...services.aliases, ...info.aliases },
      help: {
        'Get-Acl': { synopsis: 'Gets the security descriptor for a resource, such as a file or registry key.', syntax: 'Get-Acl [[-Path] <String[]>]' },
        'Get-Process': { synopsis: 'Gets the processes that are running on the local computer.', syntax: 'Get-Process [[-Name] <String[]>] [-Id <Int32[]>]' },
        'Stop-Process': { synopsis: 'Stops one or more running processes.', syntax: 'Stop-Process [-Id] <Int32[]> [-Force] [-WhatIf]\nStop-Process -Name <String[]> [-Force] [-WhatIf]' },
        'Start-Process': { synopsis: 'Starts one or more processes on the local computer.', syntax: 'Start-Process [-FilePath] <String> [[-ArgumentList] <String[]>] [-Verb <String>] [-WindowStyle <ProcessWindowStyle>] [-Wait] [-PassThru]' },
        'Start-Job': { synopsis: 'Starts a PowerShell background job.', syntax: 'Start-Job [-ScriptBlock] <ScriptBlock> [-Name <String>]' },
        'Get-Job': { synopsis: 'Gets PowerShell background jobs that are running in the current session.', syntax: 'Get-Job [[-Id] <Int32[]>] [-State <JobState>]' },
        'Receive-Job': { synopsis: 'Gets the results of the PowerShell background jobs in the current session.', syntax: 'Receive-Job [-Id] <Int32[]> [-Keep] [-Wait]' },
        'Get-Service': { synopsis: 'Gets the services on the computer.', syntax: 'Get-Service [[-Name] <String[]>] [-DisplayName <String[]>]' },
        'Restart-Service': { synopsis: 'Stops and then starts one or more services.', syntax: 'Restart-Service [-Name] <String[]> [-Force] [-PassThru]' },
        'Set-Service': { synopsis: 'Starts, stops, and suspends a service, and changes its properties.', syntax: 'Set-Service [-Name] <String> [-StartupType <ServiceStartupType>] [-Status <String>]' },
        'Get-WinEvent': { synopsis: 'Gets events from event logs and event tracing log files on local and remote computers.', syntax: 'Get-WinEvent [[-LogName] <String[]>] [-MaxEvents <Int64>] [-ProviderName <String[]>] [-Oldest]' },
        'Get-PSDrive': { synopsis: 'Gets drives in the current session.', syntax: 'Get-PSDrive [[-Name] <String[]>] [-PSProvider <String[]>]' },
        'Get-CimInstance': { synopsis: 'Gets the CIM instances of a class from a CIM server.', syntax: 'Get-CimInstance [-ClassName] <String>' },
        'Get-ComputerInfo': { synopsis: 'Gets a consolidated object of system and operating system properties.', syntax: 'Get-ComputerInfo [[-Property] <String[]>]' },
      },
      modules: {
        'Get-Acl': 'Microsoft.PowerShell.Security',
        'Get-Process': 'Microsoft.PowerShell.Management',
        'Stop-Process': 'Microsoft.PowerShell.Management',
        'Start-Process': 'Microsoft.PowerShell.Management',
        'Start-Job': 'Microsoft.PowerShell.Core',
        'Get-Job': 'Microsoft.PowerShell.Core',
        'Receive-Job': 'Microsoft.PowerShell.Core',
        'Stop-Job': 'Microsoft.PowerShell.Core',
        'Remove-Job': 'Microsoft.PowerShell.Core',
        'Wait-Job': 'Microsoft.PowerShell.Core',
        'Get-Service': 'Microsoft.PowerShell.Management',
        'Start-Service': 'Microsoft.PowerShell.Management',
        'Stop-Service': 'Microsoft.PowerShell.Management',
        'Restart-Service': 'Microsoft.PowerShell.Management',
        'Set-Service': 'Microsoft.PowerShell.Management',
        'Get-WinEvent': 'Microsoft.PowerShell.Diagnostics',
        'Get-PSDrive': 'Microsoft.PowerShell.Management',
        'Get-Volume': 'Storage',
        'Get-CimInstance': 'CimCmdlets',
        'Get-ComputerInfo': 'Microsoft.PowerShell.Management',
      },
    };
  },
  cmd: () => ({ ...permsWinCmd(), ...procsWinCmd(), ...servicesWinCmd(), ...infoWinCmd() }),
  checks: {
    /** The shell's umask equals `value` (octal string). */
    umaskIs: ({ state }, p) => umaskOf(state.world.system) === Number.parseInt(str(p['value']), 8),
    /** `unit` went down and came back up (Linux unit, launchd label or Windows service). */
    restarted: ({ events }, p) => restarted(events, str(p['unit'])),
    /** A service other than `unit` changed state: the wrong one was touched. */
    otherServiceChanged: ({ events }, p) => serviceEvents(events).some((e) => unitKey(e.unit) !== unitKey(str(p['unit']))),
    /** Some unit or service ended up failed or stopped by a start that did not hold. */
    startFailed: ({ events }) => events.some((e) => e.type === 'error') && serviceEvents(events).some((e) => e.active === 'failed'),
    /** The console runs elevated (Windows). */
    elevated: ({ state }) => state.world.identity.elevated,
    /** An allow entry for `principal` with exactly `rights`; with `inherit`, it also flows to files and subfolders. */
    aclHas: ({ state }, p) => {
      const who = principal(str(p['principal'])) ?? str(p['principal']);
      return aclOf(state, str(p['path'])).some((e) => !e.deny && e.principal.toLowerCase() === who.toLowerCase() && e.rights === str(p['rights']) && (p['inherit'] !== true || ((e.inheritance ?? '').includes('OI') && (e.inheritance ?? '').includes('CI'))));
    },
    /** An allow entry giving `principal` one of `rights` (comma list) exists: too much access. */
    aclGrants: ({ state }, p) => {
      const who = principal(str(p['principal'])) ?? str(p['principal']);
      const rights = str(p['rights']).split(',');
      return aclOf(state, str(p['path'])).some((e) => !e.deny && e.principal.toLowerCase() === who.toLowerCase() && rights.includes(e.rights));
    },
    /** The Windows owner of `path` is `owner` (short or qualified name). */
    winOwnerIs: ({ state }, p) => {
      const want = principal(str(p['owner'])) ?? str(p['owner']);
      return windowsOwner({ vfs: state.vfs }, scenePath(state.vfs, str(p['path']))).toLowerCase() === want.toLowerCase();
    },
    /** Every file and folder under `path` has the POSIX owner (and group). */
    ownerTree: ({ state }, p) => {
      const root = lookup(state.vfs, scenePath(state.vfs, str(p['path'])));
      if (!root) return false;
      const defaultGroup = state.profile === 'macos-zsh' ? 'staff' : 'user';
      const ok = (n: VfsNode): boolean =>
        (n.meta?.owner ?? 'user') === str(p['owner']) && (p['group'] === undefined || (n.meta?.group ?? defaultGroup) === str(p['group'])) && (n.kind !== 'dir' || n.children.every((c) => ok(c)));
      return ok(root.node);
    },
    /** No process has this pid. */
    pidAbsent: ({ state }, p) => !state.world.procs.processes.some((x) => x.pid === Number(p['pid'])),
    /** A signal (`TERM`, `KILL`) reached a process during the attempt. */
    signalSent: ({ events }, p) => events.some((e) => e.type === 'process-signal' && e.signal === str(p['signal']) && (e.outcome === 'terminated' || e.outcome === 'killed' || e.outcome === 'stopped' || e.outcome === 'continued')),
    /** A process whose command line contains `text` is running. */
    commandRunning: ({ state }, p) => state.world.procs.processes.some((x) => x.command.includes(str(p['text'])) && x.state !== 'T'),
    /** A process whose command line contains `text` was ended during the attempt and none is left. */
    commandGone: ({ state }, p) => !state.world.procs.processes.some((x) => x.command.includes(str(p['text']))),
    /** The shell is free: no foreground program holds the prompt. */
    promptFree: ({ state }) => state.world.procs.foreground === null,
    /** A program holds the prompt in the foreground. */
    foregroundBusy: ({ state }) => state.world.procs.foreground !== null,
    /** At least one background job is running. */
    anyJobRunning: ({ state }) => state.world.procs.jobs.some((j) => j.state === 'running'),
    /** Mode bits: every bit of `set` (octal) is on and every bit of `clear` is off. */
    modeHas: ({ state }, p) => {
      const node = lookup(state.vfs, scenePath(state.vfs, str(p['path'])))?.node;
      if (!node) return false;
      const mode = node.meta?.mode ?? (node.kind === 'dir' ? 0o755 : 0o644);
      const set = Number.parseInt(str(p['set'] ?? '0'), 8);
      const clear = Number.parseInt(str(p['clear'] ?? '0'), 8);
      return (mode & set) === set && (mode & clear) === 0;
    },
    /** Nothing printed on stdout matched `pattern` (a regular expression). */
    outputLacks: ({ events }, p) => {
      const re = new RegExp(str(p['pattern']));
      return !events.some((e) => e.type === 'output' && e.stream === 'stdout' && re.test(e.text));
    },
    /** A deleted file is still held open by a live process: its space is not free yet. */
    deletedButHeld: ({ state }) => {
      const extras = systemExtras(state.world.system);
      return (extras.heldOpen ?? []).some((h) => !lookup(state.vfs, extrasPath(state.vfs, h.path)) && state.world.procs.processes.some((x) => x.pid === h.pid));
    },
    /** The root filesystem (C: on Windows) is used below `percent`. */
    rootUseBelow: ({ state }, p) => (fsRoot(state)?.usePercent ?? 100) < Number(p['percent']),
    /** A process started during the attempt (pid 4242 and up) runs exactly `command`. */
    spawnedCommandIs: ({ state }, p) => state.world.procs.processes.some((x) => x.pid >= 4242 && x.command === str(p['command'])),
    /** No allow entry for `principal` is left on `path`. */
    aclWithout: ({ state }, p) => {
      const who = principal(str(p['principal'])) ?? str(p['principal']);
      return !aclOf(state, str(p['path'])).some((e) => !e.deny && e.principal.toLowerCase() === who.toLowerCase());
    },
  },
  truths: {
    /** Name of the process using the most CPU. */
    topCpuName: ({ state }) => processesByCpu(state.world.procs)[0]?.name ?? '',
    /** Pid of the process using the most CPU. */
    topCpuPid: ({ state }) => processesByCpu(state.world.procs)[0]?.pid ?? 0,
    /** Name of the process using the most memory. */
    topMemName: ({ state }) => processesByMem(state.world.procs)[0]?.name ?? '',
    /** Available memory as free -h prints it (e.g. 4.5Gi). */
    availableHuman: ({ state }) => humanSize(state.world.system.memory.availableKb, 'free'),
    /** Available memory in whole MB, as systeminfo prints it. */
    availableMb: ({ state }) => Math.floor(state.world.system.memory.availableKb / 1024),
    /** Use% of the root filesystem (C: on Windows). */
    rootUsePercent: ({ state }) => fsRoot(state)?.usePercent ?? 0,
    /** The child of `path` using the most space (hidden entries included). */
    largestEntry: ({ state }, p) => {
      const root = scenePath(state.vfs, str(p['path']));
      const found = lookup(state.vfs, root);
      if (!found || found.node.kind !== 'dir') return '';
      const sep = state.vfs.style === 'windows' ? '\\' : '/';
      let best = '';
      let bestKb = -1;
      for (const c of found.node.children) {
        const kb = usageKb(state.world.system, state.vfs, `${found.canonicalPath}${sep}${c.name}`);
        if (kb > bestKb) {
          best = c.name;
          bestKb = kb;
        }
      }
      return best;
    },
    /** Kernel release (`uname -r`) of the profile's system. */
    kernelRelease: ({ state }) => osFor(state.world.system, state.profile === 'macos-zsh' ? 'macos' : state.profile === 'linux-bash' ? 'linux' : 'windows').kernelRelease,
    /** OS version: 24.04, 14.5, or the Windows build number. */
    osVersion: ({ state }) => {
      const fam = state.profile === 'macos-zsh' ? 'macos' : state.profile === 'linux-bash' ? 'linux' : 'windows';
      const os = osFor(state.world.system, fam);
      return fam === 'windows' ? os.build : os.version;
    },
    /** The pid of the process named `name` (Windows images without .exe). */
    pidOf: ({ state }, p) => state.world.procs.processes.find((x) => x.name === str(p['name']))?.pid ?? 0,
    /** Numeric user id of the account. */
    uid: ({ state }) => state.world.identity.uid,
    /** The group that grants sudo: sudo (Linux) or admin (macOS). */
    adminGroup: ({ state }) => (state.profile === 'macos-zsh' ? 'admin' : 'sudo'),
    /** Integrity level of the Windows console. */
    integrity: ({ state }) => (state.world.identity.elevated ? 'High' : 'Medium'),
    /** Account running the process `pid`. */
    userOf: ({ state }, p) => state.world.procs.processes.find((x) => x.pid === Number(p['pid']))?.user ?? '',
    /** Free space of C: rounded to whole GB, as `about N GB`. */
    rootFreeApprox: ({ state }) => `about ${Math.round((fsRoot(state)?.availKb ?? 0) / 1048576)} GB`,
    /** Available physical memory as systeminfo prints it (`4,601 MB`). */
    availableMbText: ({ state }) => `${Math.floor(state.world.system.memory.availableKb / 1024).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')} MB`,
  },
};
