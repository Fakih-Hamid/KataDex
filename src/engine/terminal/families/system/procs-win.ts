/**
 * System family, Windows processes: Get-Process (-Name with wildcards, -Id), Stop-Process (-Id, -Name,
 * pipeline input, -Force, -WhatIf), Start-Process (-Verb RunAs elevation, -ArgumentList, -WindowStyle,
 * -PassThru, -Wait), PowerShell jobs (Start-Job, Get-Job, Receive-Job, Stop-Job, Remove-Job, Wait-Job),
 * tasklist (/fi, /v, /fo, /nh), taskkill (/pid, /im, /f, /t) and cmd.exe `start` (/b, /min, title).
 * Stop-Process and taskkill /f end a process at once (no clean-up, like KILL); taskkill without /f only
 * asks windowed programs to close.
 */
import type { Run } from '../../exec.ts';
import type { CommandDef } from '../../profiles/profile.ts';
import type { PsObject } from '../../pwsh-objects.ts';
import type { WordToken } from '../../types.ts';
import { lookup } from '../../vfs.ts';
import { addJob, descendantsOf, setJobState, spawnProcess } from '../../world/procs.ts';
import type { Job, Process } from '../../world/types.ts';
import { elevate } from './perms-win.ts';
import { cpuSeconds, def, fail, hasWild, isAdminAccount, isElevated, thousands, wildcard } from './shared.ts';

const WINDOWED = new Set(['explorer', 'notepad', 'code', 'mspaint', 'calc']);

function isWindowed(p: Process): boolean {
  return p.window ?? WINDOWED.has(p.name.toLowerCase());
}

function image(p: Process): string {
  return p.name === 'System' || p.name === 'System Idle Process' ? p.name : `${p.name}.exe`;
}

function sessionOf(p: Process): number {
  return p.user === 'user' ? 1 : 0;
}

function sortedByName(procs: readonly Process[]): Process[] {
  return [...procs].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.pid - b.pid);
}

/** Signal a Windows process as the console user (elevation may end other users' processes). */
function endProcess(run: Run, pid: number, graceful: boolean): 'ok' | 'denied' | 'missing' {
  const target = run.world.procs.processes.find((p) => p.pid === pid);
  if (!target) return 'missing';
  if (target.name === 'System' || (target.user !== run.world.identity.user && !isElevated(run))) {
    run.emit({ type: 'process-signal', pid, signal: graceful ? 'TERM' : 'KILL', outcome: 'not-permitted' });
    return 'denied';
  }
  const result = graceful && target.handlesTerm ? 'terminated' : 'killed';
  // Windows has no signals: a forced end leaves the program no chance to clean up (like KILL).
  const procs = run.world.procs;
  const jobState: Job['state'] = result === 'terminated' ? 'terminated' : 'killed';
  const afterJob = target.jobId !== undefined ? setJobState(procs, target.jobId, jobState) : procs;
  run.updateWorld((w) => ({ ...w, procs: { ...afterJob, processes: afterJob.processes.filter((p) => p.pid !== pid), foreground: afterJob.foreground === pid ? null : afterJob.foreground } }));
  run.emit({ type: 'process-signal', pid, signal: graceful ? 'TERM' : 'KILL', outcome: result });
  const svc = run.world.services.winServices.find((s) => s.pid === pid);
  if (svc) {
    run.updateWorld((w) => ({ ...w, services: { ...w.services, winServices: w.services.winServices.map((s) => (s.pid === pid ? { ...s, status: 'Stopped', pid: null } : s)) } }));
    run.emit({ type: 'service-changed', unit: svc.name, active: 'Stopped', enabled: svc.startType });
  }
  return 'ok';
}

// ───────────────────────────── Get-Process ─────────────────────────────

function processObject(p: Process): PsObject {
  const ws = p.rssKb * 1024;
  return {
    typeName: 'System.Diagnostics.Process',
    props: { NPM: Math.round(p.rssKb / 400) * 1024, PM: Math.round(ws * 0.6), WS: ws, CPU: cpuSeconds(p), Id: p.pid, SI: sessionOf(p), ProcessName: p.name },
  };
}

function processTable(objs: readonly PsObject[]): string {
  const rows = objs.map((o) => {
    const n = (k: string) => Number(o.props[k] ?? 0);
    return [String(Math.round(n('NPM') / 1024)), (n('PM') / 1048576).toFixed(2), (n('WS') / 1048576).toFixed(2), n('CPU').toFixed(2), String(n('Id')), String(n('SI')), String(o.props['ProcessName'] ?? '')];
  });
  const head = ' NPM(K)    PM(M)      WS(M)     CPU(s)      Id  SI ProcessName\n ------    -----      -----     ------      --  -- -----------\n';
  return `\n${head}${rows.map((r) => `${r[0]!.padStart(7)} ${r[1]!.padStart(8)} ${r[2]!.padStart(10)} ${r[3]!.padStart(10)} ${r[4]!.padStart(7)} ${r[5]!.padStart(3)} ${r[6]}`).join('\n')}\n\n`;
}

function selectProcesses(run: Run, cmdlet: string, names: readonly string[], ids: readonly number[]): Process[] | undefined {
  const all = run.world.procs.processes;
  if (ids.length > 0) {
    const out: Process[] = [];
    for (const id of ids) {
      const p = all.find((x) => x.pid === id);
      if (!p) {
        fail(run, 'no-such-process', `${cmdlet}: Cannot find a process with the process identifier ${id}.`);
        continue;
      }
      out.push(p);
    }
    return out;
  }
  if (names.length === 0) return sortedByName(all);
  const out: Process[] = [];
  for (const name of names) {
    const re = wildcard(name);
    const hit = all.filter((p) => re.test(p.name));
    if (hit.length === 0 && !hasWild(name)) fail(run, 'no-such-process', `${cmdlet}: Cannot find a process with the name "${name}". Verify the process name and call the cmdlet again.`);
    out.push(...hit);
  }
  return sortedByName(out);
}

function getProcess(): CommandDef {
  return def('Get-Process', 'cmdlet', (args, run) => {
    const bound = bindLoose('Get-Process', args, run, ['Name', 'Id'], ['Name'], ['IncludeUserName', 'Module', 'FileVersionInfo']);
    if (!bound) return;
    if (bound.switches.has('Module') || bound.switches.has('FileVersionInfo')) {
      run.unsupported('Get-Process -Module and -FileVersionInfo are not simulated.');
      return;
    }
    if (bound.switches.has('IncludeUserName') && !isElevated(run)) {
      fail(run, 'permission-denied', 'Get-Process: The \'IncludeUserName\' parameter requires elevated user rights. Try running the command again in a session that has been opened with elevated user rights (that is, Run as Administrator).');
      return;
    }
    const ids = (bound.values['Id'] ?? []).map(Number).filter((n) => !Number.isNaN(n));
    const procs = selectProcesses(run, 'Get-Process', bound.values['Name'] ?? [], ids);
    if (!procs || procs.length === 0) return;
    run.outObjects(procs.map(processObject), processTable);
  }, ['-Module, -FileVersionInfo, -ComputerName', 'NPM, PM and WS figures are fictional but stable', '-IncludeUserName needs elevation and then prints the default table']);
}

/** Parameter binding that accepts comma lists (`-Name a,b`, `-ArgumentList '-File', 'x'`). */
export function bindLoose(cmdlet: string, args: readonly WordToken[], run: Run, named: readonly string[], positional: readonly string[], switches: readonly string[]): { values: Record<string, string[]>; switches: Set<string> } | undefined {
  const values: Record<string, string[]> = {};
  const sw = new Set<string>();
  const free = [...positional];
  const all = [...named, ...switches, 'WhatIf', 'Confirm', 'ErrorAction', 'Verbose'];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!;
    if (!a.quoted && /^-[A-Za-z]/.test(a.value)) {
      const name = a.value.slice(1).replace(/:$/, '');
      const exact = all.find((c) => c.toLowerCase() === name.toLowerCase());
      const prefixed = all.filter((c) => c.toLowerCase().startsWith(name.toLowerCase()));
      const match = exact ?? (prefixed.length === 1 ? prefixed[0] : undefined);
      if (!match) {
        fail(run, 'unknown-parameter', prefixed.length > 1 ? `${cmdlet}: Parameter cannot be processed because the parameter name '${name}' is ambiguous.` : `${cmdlet}: A parameter cannot be found that matches parameter name '${name}'.`);
        return undefined;
      }
      if (switches.includes(match) || match === 'WhatIf' || match === 'Confirm' || match === 'Verbose') {
        sw.add(match);
        continue;
      }
      const list: string[] = [];
      while (i + 1 < args.length) {
        const next = args[i + 1]!;
        if (!next.quoted && /^-[A-Za-z]/.test(next.value) && list.length > 0) break;
        if (!next.quoted && /^-[A-Za-z]/.test(next.value) && !(match === 'ArgumentList')) break;
        i += 1;
        const pieces = next.value.split(',').map((s) => s.trim()).filter((s) => s !== '');
        list.push(...pieces);
        if (!next.value.endsWith(',')) break;
      }
      if (list.length === 0) {
        fail(run, 'unknown-parameter', `${cmdlet}: Missing an argument for parameter '${match}'. Specify a parameter of type 'System.String[]' and try again.`);
        return undefined;
      }
      values[match] = [...(values[match] ?? []), ...list];
      continue;
    }
    const slot = free.shift();
    if (!slot) {
      fail(run, 'too-many-arguments', `${cmdlet}: A positional parameter cannot be found that accepts argument '${a.value}'.`);
      return undefined;
    }
    const pieces = a.value.split(',').map((s) => s.trim()).filter((s) => s !== '');
    values[slot] = [...(values[slot] ?? []), ...pieces];
    while (a.value.endsWith(',') && i + 1 < args.length && !args[i + 1]!.value.startsWith('-')) {
      i += 1;
      values[slot]!.push(...args[i]!.value.split(',').map((s) => s.trim()).filter((s) => s !== ''));
      if (!args[i]!.value.endsWith(',')) break;
    }
  }
  return { values, switches: sw };
}

// ───────────────────────────── Stop-Process ─────────────────────────────

function stopProcess(): CommandDef {
  return def('Stop-Process', 'cmdlet', (args, run) => {
    const bound = bindLoose('Stop-Process', args, run, ['Id', 'Name', 'InputObject'], ['Id'], ['Force', 'PassThru']);
    if (!bound) return;
    let targets: Process[] | undefined;
    const piped = (run.inputObjects ?? []).filter((o) => o.typeName === 'System.Diagnostics.Process').map((o) => Number(o.props['Id']));
    if (piped.length > 0) targets = run.world.procs.processes.filter((p) => piped.includes(p.pid));
    else if (bound.values['Name']) targets = selectProcesses(run, 'Stop-Process', bound.values['Name'], []);
    else if (bound.values['Id']) targets = selectProcesses(run, 'Stop-Process', [], bound.values['Id'].map(Number));
    else {
      fail(run, 'usage', 'Stop-Process: Cannot bind parameter because parameter \'Id\' is missing. Specify -Id, -Name or pipe processes in.');
      return;
    }
    if (!targets) return;
    for (const p of targets) {
      if (bound.switches.has('WhatIf')) {
        run.out(`What if: Performing the operation "Stop-Process" on target "${p.name} (${p.pid})".\n`);
        continue;
      }
      const outcome = endProcess(run, p.pid, false);
      if (outcome === 'denied') fail(run, 'permission-denied', `Stop-Process: Cannot stop process "${p.name} (${p.pid})" because of the following error: Access is denied.`);
    }
  }, ['-Confirm prompts for processes of other users', 'Stop-Process always ends the process at once: unsaved work and lock files stay as they were'], { aliases: ['kill', 'spps'] });
}

// ───────────────────────────── Start-Process ─────────────────────────────

const PROGRAMS: Readonly<Record<string, string>> = {
  pwsh: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
  powershell: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  cmd: 'C:\\Windows\\system32\\cmd.exe',
  notepad: 'C:\\Windows\\system32\\notepad.exe',
  mspaint: 'C:\\Windows\\system32\\mspaint.exe',
  calc: 'C:\\Windows\\system32\\calc.exe',
  explorer: 'C:\\Windows\\explorer.exe',
};

export const UAC_PROMPT = 'User Account Control: Do you want to allow this app to make changes to your device? [Y] Yes  [N] No: ';

function startProcess(): CommandDef {
  return def('Start-Process', 'cmdlet', (args, run) => {
    const bound = bindLoose('Start-Process', args, run, ['FilePath', 'ArgumentList', 'Verb', 'WindowStyle', 'WorkingDirectory', 'RedirectStandardOutput', 'RedirectStandardError', 'Credential'], ['FilePath', 'ArgumentList'], ['Wait', 'PassThru', 'NoNewWindow', 'UseNewEnvironment', 'LoadUserProfile']);
    if (!bound) return;
    const file = bound.values['FilePath']?.[0];
    if (file === undefined) {
      fail(run, 'usage', "Start-Process: Cannot bind argument to parameter 'FilePath' because it is null.");
      return;
    }
    const program = file.replace(/\.exe$/i, '').split('\\').pop()?.toLowerCase() ?? file;
    const argList = bound.values['ArgumentList'] ?? [];
    const verb = bound.values['Verb']?.[0]?.toLowerCase();
    const local = !PROGRAMS[program] ? run.resolve(file) : undefined;
    const exists = PROGRAMS[program] !== undefined || (local !== undefined && lookup(run.vfs, local) !== undefined);
    if (!exists) {
      fail(run, 'no-such-path', 'Start-Process: This command cannot be run due to the error: The system cannot find the file specified.');
      return;
    }
    if (verb === 'runas') {
      if (isElevated(run)) {
        run.note('This console is already elevated; a real system still opens another elevated window.');
        return;
      }
      if (isAdminAccount(run)) {
        const yes = run.confirm(UAC_PROMPT, (a) => /^y(es)?$/i.test(a.trim()));
        if (!yes) {
          fail(run, 'permission-denied', 'Start-Process: This command cannot be run due to the error: The operation was canceled by the user.');
          return;
        }
      } else {
        run.ask('User Account Control: enter the password of an administrator account: ', { secret: true });
        run.note('Any password is accepted here: the simulator never checks or stores it.');
      }
      elevate(run);
      return;
    }
    if (verb !== undefined) {
      run.unsupported(`Start-Process -Verb ${bound.values['Verb']?.[0]} is not simulated; -Verb RunAs is.`);
      return;
    }
    // A script run by a new PowerShell or cmd process: it keeps running on its own (detached).
    const fileIdx = argList.findIndex((a) => /^-file$/i.test(a) || /^\/c$/i.test(a));
    const script = fileIdx >= 0 ? argList[fileIdx + 1] : undefined;
    if (script !== undefined) {
      const abs = run.resolve(script);
      if (abs === undefined || !lookup(run.vfs, abs)) {
        run.note(`The new ${program} window would print an error and close at once: ${script} does not exist.`);
        return;
      }
    }
    const name = program === 'powershell' ? 'powershell' : program;
    const command = `"${PROGRAMS[program] ?? local ?? file}"${argList.length > 0 ? ` ${argList.join(' ')}` : ''}`;
    if (bound.switches.has('Wait')) {
      run.keepRunning({ name, command });
      return;
    }
    const spawned = spawnProcess(run.world.procs, { name, command, user: run.world.identity.user, tty: 'console', start: run.world.system.now.time.slice(0, 5) });
    run.updateWorld((w) => ({ ...w, procs: { ...spawned.procs, processes: spawned.procs.processes.map((p) => (p.pid === spawned.process.pid ? { ...p, ppid: 1480 } : p)) } }));
    if (bound.switches.has('PassThru')) run.outObjects([processObject(spawned.process)], processTable);
  }, ['-Credential, -LoadUserProfile, -UseNewEnvironment', 'the started program does not open a window: it appears in the process list and keeps running', '-Verb RunAs switches this console to the elevated window'], { aliases: ['saps', 'start'] });
}

// ───────────────────────────── Jobs ─────────────────────────────

function pwshJobs(run: Run): Job[] {
  return [...run.world.procs.jobs].sort((a, b) => a.id - b.id);
}

function jobState(j: Job): string {
  return j.state === 'running' ? 'Running' : j.state === 'done' ? 'Completed' : j.state === 'killed' ? 'Stopped' : j.state === 'terminated' ? 'Failed' : 'Blocked';
}

function jobObject(j: Job): PsObject {
  return {
    typeName: 'System.Management.Automation.PSRemotingJob',
    props: { Id: j.id, Name: `Job${j.id}`, PSJobTypeName: 'BackgroundJob', State: jobState(j), HasMoreData: j.state === 'running' || !j.reported, Location: 'localhost', Command: j.command },
  };
}

export function jobTable(objs: readonly PsObject[]): string {
  const rows = objs.map((o) => [String(o.props['Id']), String(o.props['Name']), String(o.props['PSJobTypeName']), String(o.props['State']), o.props['HasMoreData'] ? 'True' : 'False', String(o.props['Location']), String(o.props['Command'])]);
  const w = [6, 15, 15, 13, 15, 20];
  return `\nId     Name            PSJobTypeName   State         HasMoreData     Location             Command\n--     ----            -------------   -----         -----------     --------             -------\n${rows.map((r) => r.map((c, i) => (i < 6 ? c.padEnd(w[i]!) : c)).join(' ')).join('\n')}\n\n`;
}

/** How a job body behaves without running it now: long (still running), failing, or quick. */
function classifyBody(run: Run, body: string): 'running' | 'failed' | 'quick' {
  const sleep = /(?:^|[;\s])(?:Start-Sleep|sleep)\s+(?:-Seconds\s+)?(\d+(?:\.\d+)?)/i.exec(body);
  if (sleep && Number(sleep[1]) >= 5) return 'running';
  const script = /(?:^|&\s*|\s)(\.?\.?[\\/][^\s]+\.ps1|[A-Za-z]:\\[^\s]+\.ps1)/i.exec(body);
  if (script) {
    const abs = run.resolve(script[1] ?? '');
    return abs !== undefined && lookup(run.vfs, abs) ? 'running' : 'failed';
  }
  return 'quick';
}

function startJob(): CommandDef {
  return def('Start-Job', 'cmdlet', (args, run) => {
    const block = args.find((a) => a.scriptBlock);
    const named = bindLoose('Start-Job', args.filter((a) => !a.scriptBlock), run, ['Name', 'FilePath', 'ArgumentList', 'ScriptBlock'], [], []);
    if (!named) return;
    let body = block?.value.trim();
    const filePath = named.values['FilePath']?.[0];
    if (body === undefined && filePath !== undefined) body = `& ${filePath}`;
    if (body === undefined) {
      fail(run, 'usage', "Start-Job: Cannot validate argument on parameter 'ScriptBlock'. The argument is null. Provide a valid value for the argument, and then try the command again.");
      return;
    }
    const kind = classifyBody(run, body);
    const spawned = spawnProcess(run.world.procs, { name: 'pwsh', command: `"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -s -NoLogo -NoProfile`, user: run.world.identity.user, tty: 'console', start: run.world.system.now.time.slice(0, 5) });
    let procs = spawned.procs;
    const added = addJob(procs, spawned.process.pid, body, kind === 'running' ? 'running' : kind === 'failed' ? 'terminated' : 'done');
    procs = added.procs;
    if (kind !== 'running') procs = { ...procs, processes: procs.processes.filter((p) => p.pid !== spawned.process.pid) };
    run.updateWorld((w) => ({ ...w, procs }));
    run.emit({ type: 'job-started', id: added.job.id, pid: spawned.process.pid, command: body, background: true });
    run.outObjects([{ ...jobObject(added.job), props: { ...jobObject(added.job).props, State: 'Running', HasMoreData: true } }], jobTable);
  }, ['jobs run nothing in the background: a quick script block runs when Receive-Job collects it, a long one stays Running', 'job ids count 1, 2, 3 (a real session counts 1, 3, 5 because of child jobs)', '-InitializationScript, -Credential, -RunAs32']);
}

function selectJobs(run: Run, cmdlet: string, bound: { values: Record<string, string[]> }): Job[] | undefined {
  const piped = (run.inputObjects ?? []).filter((o) => o.typeName.includes('Job')).map((o) => Number(o.props['Id']));
  const ids = piped.length > 0 ? piped : (bound.values['Id'] ?? []).map(Number);
  const names = bound.values['Name'] ?? [];
  const jobs = pwshJobs(run);
  if (ids.length === 0 && names.length === 0) return jobs;
  const out: Job[] = [];
  for (const id of ids) {
    const j = jobs.find((x) => x.id === id);
    if (!j) {
      fail(run, 'no-such-process', `${cmdlet}: The command cannot find a job with the job ID ${id}. Verify the value of the Id parameter and then try the command again.`);
      return undefined;
    }
    out.push(j);
  }
  for (const n of names) {
    const j = jobs.find((x) => `Job${x.id}`.toLowerCase() === n.toLowerCase());
    if (!j) {
      fail(run, 'no-such-process', `${cmdlet}: The command cannot find the job because the job name ${n} was not found. Verify the value of the Name parameter, and then try the command again.`);
      return undefined;
    }
    out.push(j);
  }
  return out;
}

function getJob(): CommandDef {
  return def('Get-Job', 'cmdlet', (args, run) => {
    const bound = bindLoose('Get-Job', args, run, ['Id', 'Name', 'State'], ['Id'], []);
    if (!bound) return;
    let jobs = selectJobs(run, 'Get-Job', bound);
    if (!jobs) return;
    const state = bound.values['State']?.[0];
    if (state) jobs = jobs.filter((j) => jobState(j).toLowerCase() === state.toLowerCase());
    if (jobs.length > 0) run.outObjects(jobs.map(jobObject), jobTable);
  }, ['-Command, -InstanceId, -After, -Before filters'], { aliases: ['gjb'] });
}

function updateJob(run: Run, id: number, patch: Partial<Job>): void {
  run.updateWorld((w) => ({ ...w, procs: { ...w.procs, jobs: w.procs.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) } }));
}

function receiveJob(): CommandDef {
  return def('Receive-Job', 'cmdlet', (args, run) => {
    const bound = bindLoose('Receive-Job', args, run, ['Id', 'Name', 'Job'], ['Job'], ['Keep', 'Wait', 'AutoRemoveJob']);
    if (!bound) return;
    if (bound.values['Job'] && !bound.values['Id']) {
      fail(run, 'usage', `Receive-Job: Cannot bind parameter 'Job'. Cannot convert the "${bound.values['Job'][0]}" value of type "System.String" to type "System.Management.Automation.Job". Use -Id ${bound.values['Job'][0]}.`);
      return;
    }
    const jobs = selectJobs(run, 'Receive-Job', bound);
    if (!jobs) return;
    for (const j of jobs) {
      if (j.state === 'running') {
        if (bound.switches.has('Wait')) {
          run.keepRunning({ name: 'pwsh', command: `Receive-Job -Id ${j.id} -Wait` });
          run.note('Simulated time does not pass, so the job never finishes: press Ctrl+C to stop waiting.');
          return;
        }
        run.note(`Job ${j.id} is still running: it has produced no output yet.`);
        continue;
      }
      if (j.state === 'terminated' && !j.reported) {
        const name = /(\.?\.?[\\/][^\s]+\.ps1|[A-Za-z]:\\[^\s]+\.ps1)/i.exec(j.command)?.[1] ?? j.command;
        run.err(`${name}: The term '${name}' is not recognized as a name of a cmdlet, function, script file, or executable program.\nCheck the spelling of the name, or if a path was included, verify that the path is correct and try again.\n`);
        run.error('command-not-found', `${name}: not recognized`);
      } else if (j.state === 'done' && !j.reported) run.execute(j.command);
      if (!bound.switches.has('Keep')) updateJob(run, j.id, { reported: true });
      if (bound.switches.has('AutoRemoveJob')) run.updateWorld((w) => ({ ...w, procs: { ...w.procs, jobs: w.procs.jobs.filter((x) => x.id !== j.id) } }));
    }
  }, ['quick jobs run their script block at the moment their output is received'], { aliases: ['rcjb'] });
}

function stopJob(): CommandDef {
  return def('Stop-Job', 'cmdlet', (args, run) => {
    const bound = bindLoose('Stop-Job', args, run, ['Id', 'Name'], ['Id'], ['PassThru']);
    if (!bound) return;
    const jobs = selectJobs(run, 'Stop-Job', bound);
    if (!jobs) return;
    for (const j of jobs) {
      if (j.state !== 'running') continue;
      run.updateWorld((w) => ({ ...w, procs: { ...setJobState(w.procs, j.id, 'killed'), processes: w.procs.processes.filter((p) => p.pid !== j.pid) } }));
      run.emit({ type: 'job-changed', id: j.id, pid: j.pid, state: 'killed' });
    }
  }, [], { aliases: ['spjb'] });
}

function removeJob(): CommandDef {
  return def('Remove-Job', 'cmdlet', (args, run) => {
    const bound = bindLoose('Remove-Job', args, run, ['Id', 'Name', 'State'], ['Id'], ['Force']);
    if (!bound) return;
    const jobs = selectJobs(run, 'Remove-Job', bound);
    if (!jobs) return;
    for (const j of jobs) {
      if (j.state === 'running' && !bound.switches.has('Force')) {
        fail(run, 'usage', `Remove-Job: The command cannot remove the job with the job ID ${j.id} because the job is not finished. To remove the job, first stop the job, or use the Force parameter.`);
        continue;
      }
      run.updateWorld((w) => ({ ...w, procs: { ...w.procs, jobs: w.procs.jobs.filter((x) => x.id !== j.id), processes: w.procs.processes.filter((p) => p.pid !== j.pid || j.state !== 'running') } }));
    }
  }, [], { aliases: ['rjb'] });
}

function waitJob(): CommandDef {
  return def('Wait-Job', 'cmdlet', (args, run) => {
    const bound = bindLoose('Wait-Job', args, run, ['Id', 'Name', 'Timeout'], ['Id'], ['Any']);
    if (!bound) return;
    const jobs = selectJobs(run, 'Wait-Job', bound);
    if (!jobs) return;
    if (jobs.some((j) => j.state === 'running')) {
      run.keepRunning({ name: 'pwsh', command: 'Wait-Job' });
      run.note('Simulated time does not pass, so a running job never finishes: press Ctrl+C to stop waiting.');
      return;
    }
    if (jobs.length > 0) run.outObjects(jobs.map(jobObject), jobTable);
  }, [], { aliases: ['wjb'] });
}

// ───────────────────────────── tasklist / taskkill ─────────────────────────────

interface Filter {
  readonly key: string;
  readonly op: string;
  readonly value: string;
}

function parseFilter(text: string): Filter | undefined {
  const m = /^\s*(\w+)\s+(eq|ne|gt|lt|ge|le)\s+(.+?)\s*$/i.exec(text);
  return m ? { key: (m[1] ?? '').toLowerCase(), op: (m[2] ?? '').toLowerCase(), value: m[3] ?? '' } : undefined;
}

function filterMatch(p: Process, f: Filter, run: Run): boolean | undefined {
  const cmp = (a: number, b: number) => (f.op === 'eq' ? a === b : f.op === 'ne' ? a !== b : f.op === 'gt' ? a > b : f.op === 'lt' ? a < b : f.op === 'ge' ? a >= b : a <= b);
  switch (f.key) {
    case 'imagename': {
      const hit = wildcard(f.value).test(image(p));
      return f.op === 'ne' ? !hit : hit;
    }
    case 'pid':
      return cmp(p.pid, Number(f.value));
    case 'username': {
      const owner = p.user === 'user' ? `${run.world.identity.host}\\user` : `NT AUTHORITY\\${p.user}`;
      const hit = owner.toLowerCase() === f.value.toLowerCase() || p.user.toLowerCase() === f.value.toLowerCase();
      return f.op === 'ne' ? !hit : hit;
    }
    case 'memusage':
      return cmp(p.rssKb, Number(f.value));
    case 'status': {
      const status = p.state === 'T' ? 'not responding' : 'running';
      const hit = status === f.value.toLowerCase();
      return f.op === 'ne' ? !hit : hit;
    }
    case 'session':
      return cmp(sessionOf(p), Number(f.value));
    default:
      return undefined;
  }
}

function tasklistCommand(): CommandDef {
  return def('tasklist', 'external', (args, run) => {
    const filters: Filter[] = [];
    let verbose = false;
    let format: 'table' | 'list' | 'csv' = 'table';
    let noHeader = false;
    for (let i = 0; i < args.length; i += 1) {
      const v = args[i]!.value.toLowerCase();
      if (v === '/fi') {
        const f = parseFilter(args[i + 1]?.value ?? '');
        i += 1;
        if (!f) {
          fail(run, 'usage', 'ERROR: The search filter cannot be recognized.');
          return;
        }
        filters.push(f);
      } else if (v === '/v') verbose = true;
      else if (v === '/nh') noHeader = true;
      else if (v === '/fo') {
        const fmt = (args[i + 1]?.value ?? '').toLowerCase();
        i += 1;
        if (fmt !== 'table' && fmt !== 'list' && fmt !== 'csv') {
          fail(run, 'usage', `ERROR: Invalid value '${args[i]?.value ?? ''}' for '/fo' option.\nType "TASKLIST /?" for usage.`);
          return;
        }
        format = fmt;
      } else if (v === '/svc' || v === '/m' || v === '/apps') {
        run.unsupported(`tasklist ${args[i]!.value} is not simulated; /fi, /v, /fo and /nh are.`);
        return;
      } else {
        fail(run, 'invalid-option', `ERROR: Invalid argument/option - '${args[i]!.value}'.\nType "TASKLIST /?" for usage.`);
        return;
      }
    }
    const procs = [...run.world.procs.processes].sort((a, b) => a.pid - b.pid);
    const rows: Process[] = [];
    for (const p of procs) {
      let keep = true;
      for (const f of filters) {
        const m = filterMatch(p, f, run);
        if (m === undefined) {
          fail(run, 'usage', 'ERROR: The search filter cannot be recognized.');
          return;
        }
        keep = keep && m;
      }
      if (keep) rows.push(p);
    }
    if (rows.length === 0) {
      run.out('INFO: No tasks are running which match the specified criteria.\n');
      return;
    }
    const mem = (p: Process) => `${thousands(p.rssKb)} K`;
    const cells = rows.map((p) => {
      const base = [image(p), String(p.pid), p.user === 'user' ? 'Console' : 'Services', String(sessionOf(p)), mem(p)];
      if (!verbose) return base;
      const s = Math.floor(cpuSeconds(p));
      return [...base, p.state === 'T' ? 'Not Responding' : p.user === 'user' ? 'Running' : 'Unknown', p.user === 'user' ? `${run.world.identity.host}\\user` : `NT AUTHORITY\\${p.user}`, `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`, isWindowed(p) ? p.name : 'N/A'];
    });
    const headers = verbose ? ['Image Name', 'PID', 'Session Name', 'Session#', 'Mem Usage', 'Status', 'User Name', 'CPU Time', 'Window Title'] : ['Image Name', 'PID', 'Session Name', 'Session#', 'Mem Usage'];
    if (format === 'csv') {
      const lines = [...(noHeader ? [] : [headers]), ...cells].map((r) => r.map((c) => `"${c}"`).join(','));
      run.out(`${lines.join('\n')}\n`);
      return;
    }
    if (format === 'list') {
      const w = Math.max(...headers.map((h) => h.length)) + 1;
      run.out(`\n${cells.map((r) => r.map((c, i) => `${`${headers[i]}:`.padEnd(w)} ${c}`).join('\n')).join('\n\n')}\n`);
      return;
    }
    const widths = verbose ? [25, 8, 16, 11, 12, 15, 50, 12, 72] : [25, 8, 16, 11, 12];
    const right = [false, true, false, true, true, false, false, true, false];
    const line = (r: readonly string[]) => r.map((c, i) => (right[i] ? c.padStart(widths[i]!) : c.slice(0, widths[i]).padEnd(widths[i]!))).join(' ').trimEnd();
    const head = noHeader ? '' : `${line(headers)}\n${widths.map((w) => '='.repeat(w)).join(' ')}\n`;
    run.out(`\n${head}${cells.map(line).join('\n')}\n`);
  }, ['/svc, /m, /apps, remote /s', 'memory figures are fictional but stable']);
}

function taskkillCommand(): CommandDef {
  return def('taskkill', 'external', (args, run) => {
    const pids: string[] = [];
    const images: string[] = [];
    let force = false;
    let tree = false;
    for (let i = 0; i < args.length; i += 1) {
      const v = args[i]!.value.toLowerCase();
      if (v === '/pid') {
        pids.push(args[i + 1]?.value ?? '');
        i += 1;
      } else if (v === '/im') {
        images.push(args[i + 1]?.value ?? '');
        i += 1;
      } else if (v === '/f') force = true;
      else if (v === '/t') tree = true;
      else if (v === '/fi') {
        run.unsupported('taskkill /fi is not simulated; /pid, /im, /f and /t are.');
        return;
      } else {
        fail(run, 'invalid-option', `ERROR: Invalid argument/option - '${args[i]!.value}'.\nType "TASKKILL /?" for usage.`);
        return;
      }
    }
    if (pids.length === 0 && images.length === 0) {
      fail(run, 'usage', 'ERROR: Invalid syntax. Neither /FI nor /PID nor /IM were specified.\nType "TASKKILL /?" for usage.');
      return;
    }
    let failed = false;
    const targets: { p: Process; byImage: boolean }[] = [];
    for (const pidText of pids) {
      const p = run.world.procs.processes.find((x) => String(x.pid) === pidText);
      if (!p) {
        run.err(`ERROR: The process "${pidText}" not found.\n`);
        run.error('no-such-process', `taskkill: ${pidText} not found`);
        failed = true;
        continue;
      }
      targets.push({ p, byImage: false });
    }
    for (const im of images) {
      const re = wildcard(im);
      const hit = [...run.world.procs.processes].sort((a, b) => a.pid - b.pid).filter((p) => re.test(image(p)));
      if (hit.length === 0) {
        run.err(`ERROR: The process "${im}" not found.\n`);
        run.error('no-such-process', `taskkill: ${im} not found`);
        failed = true;
      }
      for (const p of hit) targets.push({ p, byImage: true });
    }
    for (const { p, byImage } of targets) {
      const children = tree ? descendantsOf(run.world.procs, p.pid) : [];
      for (const c of children.reverse()) {
        const outcome = force ? endProcess(run, c.pid, false) : isWindowed(c) ? endProcess(run, c.pid, true) : 'denied';
        if (outcome === 'ok') run.out(`SUCCESS: The process with PID ${c.pid} (child process of PID ${c.ppid}) has been terminated.\n`);
      }
      if (!force && !isWindowed(p)) {
        run.err(`ERROR: The process with PID ${p.pid} could not be terminated.\nReason: This process can only be terminated forcefully (with /F option).\n`);
        run.error('permission-denied', `taskkill: ${p.pid} needs /F`);
        failed = true;
        continue;
      }
      const outcome = endProcess(run, p.pid, !force);
      if (outcome === 'denied') {
        run.err(`ERROR: The process with PID ${p.pid} could not be terminated.\nReason: Access is denied.\n`);
        run.error('permission-denied', `taskkill: ${p.pid} access denied`);
        failed = true;
        continue;
      }
      if (outcome !== 'ok') continue;
      if (!force) run.out(`SUCCESS: Sent termination signal to the process${byImage ? ` "${image(p)}"` : ''} with PID ${p.pid}.\n`);
      else run.out(byImage ? `SUCCESS: The process "${image(p)}" with PID ${p.pid} has been terminated.\n` : `SUCCESS: The process with PID ${p.pid} has been terminated.\n`);
    }
    run.status = failed ? (targets.length === 0 ? 128 : 1) : 0;
  }, ['/fi filters, remote /s /u /p', 'programs without a window only stop with /F']);
}

// ───────────────────────────── cmd.exe start ─────────────────────────────

function startCmd(): CommandDef {
  return def('start', 'internal', (args, run) => {
    let title: string | null = null;
    let background = false;
    let wait = false;
    const rest: WordToken[] = [];
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i]!;
      if (rest.length === 0 && a.quoted && title === null && i === 0) {
        title = a.value;
        continue;
      }
      const v = a.value.toLowerCase();
      if (rest.length === 0 && !a.quoted && v.startsWith('/')) {
        if (v === '/b') background = true;
        else if (v === '/wait') wait = true;
        else if (v === '/d') i += 1;
        else if (!['/min', '/max', '/low', '/normal', '/high', '/realtime', '/abovenormal', '/belownormal', '/i', '/separate', '/shared'].includes(v)) {
          fail(run, 'invalid-option', `The system cannot accept the START command parameter ${a.value.slice(1).toUpperCase()}.`);
          return;
        }
        continue;
      }
      rest.push(a);
    }
    const now = run.world.system.now.time.slice(0, 5);
    if (rest.length === 0) {
      const spawned = spawnProcess(run.world.procs, { name: 'cmd', command: 'C:\\Windows\\system32\\cmd.exe', user: run.world.identity.user, tty: 'console', start: now });
      run.updateWorld((w) => ({ ...w, procs: spawned.procs }));
      run.note(title !== null ? `start took "${title}" as the window title and opened an empty Command Prompt window: put "" first when the program path is quoted (start "" "${title}").` : 'start opened a new Command Prompt window.');
      return;
    }
    const prog = rest[0]!.value;
    const lower = prog.toLowerCase().replace(/\.exe$/, '');
    const abs = run.resolve(prog);
    const isFile = abs !== undefined && lookup(run.vfs, abs)?.node.kind === 'file';
    if (!isFile && !PROGRAMS[lower]) {
      fail(run, 'no-such-path', `The system cannot find the file ${prog}.`);
      return;
    }
    const script = /\.(cmd|bat)$/i.test(prog);
    const name = script ? 'cmd' : lower;
    const command = script ? `C:\\Windows\\system32\\cmd.exe /c ${prog}${rest.length > 1 ? ` ${rest.slice(1).map((a) => a.raw).join(' ')}` : ''}` : `${PROGRAMS[lower] ?? abs ?? prog}`;
    if (wait) {
      run.keepRunning({ name, command });
      return;
    }
    const spawned = spawnProcess(run.world.procs, { name, command, user: run.world.identity.user, tty: 'console', start: now });
    run.updateWorld((w) => ({ ...w, procs: spawned.procs }));
    if (background) run.note(`start /b runs ${prog} in this console with no job control: there is no jobs or fg; Ctrl+Break or taskkill stops it.`);
  }, ['/node, /affinity', 'new windows are not drawn: the program appears in tasklist and keeps running'], { pathArgs: (a) => a.filter((t) => !t.value.startsWith('/') && !t.quoted).slice(0, 1) });
}

export function procsWinCmd(): Record<string, CommandDef> {
  return { tasklist: tasklistCommand(), taskkill: taskkillCommand(), start: startCmd() };
}

export function procsWinPwsh(): { cmdlets: Record<string, CommandDef>; aliases: Record<string, string> } {
  return {
    cmdlets: {
      'get-process': getProcess(),
      'stop-process': stopProcess(),
      'start-process': startProcess(),
      'start-job': startJob(),
      'get-job': getJob(),
      'receive-job': receiveJob(),
      'stop-job': stopJob(),
      'remove-job': removeJob(),
      'wait-job': waitJob(),
      tasklist: tasklistCommand(),
      taskkill: taskkillCommand(),
    },
    aliases: { gps: 'Get-Process', ps: 'Get-Process', kill: 'Stop-Process', spps: 'Stop-Process', saps: 'Start-Process', start: 'Start-Process', sajb: 'Start-Job', gjb: 'Get-Job', rcjb: 'Receive-Job', spjb: 'Stop-Job', rjb: 'Remove-Job', wjb: 'Wait-Job' },
  };
}
