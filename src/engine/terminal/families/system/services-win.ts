/**
 * System family, Windows services and logs. PowerShell: Get-Service, Start-Service, Stop-Service,
 * Restart-Service, Set-Service (-StartupType, -Status), Get-WinEvent (-LogName, -MaxEvents,
 * -ProviderName), Get-EventLog (absent from PowerShell 7). cmd.exe (and PowerShell, as executables):
 * sc query / qc / config (start= needs the space) / start / stop, net start / stop, wevtutil qe / el.
 * Changing a service needs an elevated console (Start-Process -Verb RunAs, runas).
 */
import type { Run } from '../../exec.ts';
import type { CommandDef } from '../../profiles/profile.ts';
import type { PsObject } from '../../pwsh-objects.ts';
import { lookup } from '../../vfs.ts';
import { addWinEvent, findWinService, restartWinService, setWinService, startWinService, stopWinService, winServiceImage } from '../../world/services.ts';
import { startConditionFor } from '../../world/system.ts';
import type { EventLogEntry, WinService } from '../../world/types.ts';
import { bindLoose } from './procs-win.ts';
import { def, fail, isElevated, usDateTime, wildcard, hasWild } from './shared.ts';

const label = (s: WinService) => `'${s.displayName} (${s.name})'`;

function applySvc(run: Run, t: { services: Run['world']['services']; procs: Run['world']['procs']; service: WinService }, before: WinService): void {
  run.updateWorld((w) => ({ ...w, services: t.services, procs: t.procs }));
  if (before.status !== t.service.status || before.startType !== t.service.startType || before.pid !== t.service.pid) {
    run.emit({ type: 'service-changed', unit: t.service.name, active: t.service.status, enabled: t.service.startType });
  }
}

type StartResult = 'ok' | 'already' | 'disabled' | 'failed';

/** Start a service, honouring Disabled and the fixture's start conditions. */
function startSvc(run: Run, svc: WinService): StartResult {
  if (svc.status === 'Running') return 'already';
  if (svc.startType === 'Disabled') return 'disabled';
  const cond = startConditionFor(run.world.system, svc.name);
  if (cond && !lookup(run.vfs, cond.requiresPath)) {
    let services = addWinEvent(run.world, run.world.services, { log: 'System', level: 'Error', source: 'Service Control Manager', eventId: 7024, message: `The ${svc.displayName} service terminated with the following service-specific error: The system cannot find the path specified.` });
    services = addWinEvent(run.world, services, { log: 'Application', level: 'Error', source: svc.name, eventId: 1001, message: cond.message });
    run.updateWorld((w) => ({ ...w, services }));
    return 'failed';
  }
  const t = startWinService(run.world, svc.name);
  if (t) applySvc(run, t, svc);
  return 'ok';
}

function stopSvc(run: Run, svc: WinService): boolean {
  if (svc.status === 'Stopped') return false;
  const t = stopWinService(run.world, svc.name);
  if (t) applySvc(run, t, svc);
  return true;
}

// ───────────────────────────── PowerShell service cmdlets ─────────────────────────────

function serviceObject(s: WinService): PsObject {
  return { typeName: 'System.ServiceProcess.ServiceController', props: { Status: s.status, Name: s.name, DisplayName: s.displayName, StartType: s.startType } };
}

function serviceTable(objs: readonly PsObject[]): string {
  const rows = objs.map((o) => `${String(o.props['Status']).padEnd(8)} ${String(o.props['Name']).padEnd(18)} ${String(o.props['DisplayName'])}`);
  return `\nStatus   Name               DisplayName\n------   ----               -----------\n${rows.join('\n')}\n\n`;
}

function selectServices(run: Run, cmdlet: string, names: readonly string[], display: readonly string[]): WinService[] | undefined {
  const all = [...run.world.services.winServices].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  const piped = (run.inputObjects ?? []).filter((o) => o.typeName.includes('ServiceController')).map((o) => String(o.props['Name']));
  if (piped.length > 0) return all.filter((s) => piped.includes(s.name));
  if (names.length === 0 && display.length === 0) return all;
  const out: WinService[] = [];
  for (const n of names) {
    const re = wildcard(n);
    const hit = all.filter((s) => re.test(s.name));
    if (hit.length === 0 && !hasWild(n)) {
      fail(run, 'no-such-path', `${cmdlet}: Cannot find any service with service name '${n}'.`);
      continue;
    }
    out.push(...hit);
  }
  for (const n of display) {
    const re = wildcard(n);
    const hit = all.filter((s) => re.test(s.displayName));
    if (hit.length === 0 && !hasWild(n)) {
      fail(run, 'no-such-path', `${cmdlet}: Cannot find any service with display name '${n}'.`);
      continue;
    }
    out.push(...hit);
  }
  return out;
}

function getService(): CommandDef {
  return def('Get-Service', 'cmdlet', (args, run) => {
    const b = bindLoose('Get-Service', args, run, ['Name', 'DisplayName', 'Include', 'Exclude'], ['Name'], ['DependentServices', 'RequiredServices']);
    if (!b) return;
    if (b.switches.has('DependentServices') || b.switches.has('RequiredServices')) {
      run.unsupported('Get-Service -DependentServices / -RequiredServices are not simulated.');
      return;
    }
    const found = selectServices(run, 'Get-Service', b.values['Name'] ?? [], b.values['DisplayName'] ?? []);
    if (found && found.length > 0) run.outObjects(found.map(serviceObject), serviceTable);
  }, ['dependent and required services, -ComputerName', 'only Status, Name, DisplayName and StartType are modelled'], { aliases: ['gsv'] });
}

const CANNOT = (svc: WinService, verb: string, reason: string) => `Service ${label(svc)} cannot be ${verb} due to the following error: ${reason}`;

function denied(run: Run, cmdlet: string, svc: WinService, verb: string): void {
  fail(run, 'permission-denied', `${cmdlet}: ${CANNOT(svc, verb, `Cannot open '${svc.name}' service on computer '.'.`)}`);
  run.note('Changing a service needs an elevated console: Start-Process pwsh -Verb RunAs.');
}

function serviceAction(name: 'Start-Service' | 'Stop-Service' | 'Restart-Service', alias: string): CommandDef {
  return def(name, 'cmdlet', (args, run) => {
    const b = bindLoose(name, args, run, ['Name', 'DisplayName', 'InputObject'], ['Name'], ['Force', 'PassThru', 'NoWait']);
    if (!b) return;
    const found = selectServices(run, name, b.values['Name'] ?? [], b.values['DisplayName'] ?? []);
    if (!found) return;
    if (found.length === 0 && !b.values['Name'] && !b.values['DisplayName'] && (run.inputObjects ?? []).length === 0) {
      fail(run, 'usage', `${name}: Cannot process command because of one or more missing mandatory parameters: Name.`);
      return;
    }
    for (const svc of found) {
      if (b.switches.has('WhatIf')) {
        run.out(`What if: Performing the operation "${name}" on target "${svc.displayName} (${svc.name})".\n`);
        continue;
      }
      if (!isElevated(run)) {
        denied(run, name, svc, name === 'Start-Service' ? 'started' : 'stopped');
        continue;
      }
      if (name === 'Stop-Service' || name === 'Restart-Service') {
        if (name === 'Stop-Service') {
          stopSvc(run, svc);
          continue;
        }
      }
      if (name === 'Restart-Service') {
        if (svc.status === 'Running') {
          if (svc.startType === 'Disabled') {
            stopSvc(run, svc);
            fail(run, 'permission-denied', `${name}: ${CANNOT(svc, 'started', `Cannot start service '${svc.name}' on computer '.'.`)}`);
            continue;
          }
          const cond = startConditionFor(run.world.system, svc.name);
          if (!cond || lookup(run.vfs, cond.requiresPath)) {
            run.emit({ type: 'service-changed', unit: svc.name, active: 'Stopped', enabled: svc.startType });
            const t = restartWinService(run.world, svc.name);
            if (t) {
              run.updateWorld((w) => ({ ...w, services: t.services, procs: t.procs }));
              run.emit({ type: 'service-changed', unit: svc.name, active: t.service.status, enabled: t.service.startType });
            }
            continue;
          }
          stopSvc(run, svc);
        }
      }
      const current = findWinService(run.world.services, svc.name) ?? svc;
      const r = startSvc(run, current);
      if (r === 'disabled' || r === 'failed') fail(run, 'permission-denied', `${name}: ${CANNOT(svc, 'started', `Cannot start service '${svc.name}' on computer '.'.`)}`);
      if (r === 'disabled') run.note(`${svc.name} is Disabled: set a start type first (Set-Service -StartupType Manual or Automatic).`);
      if (r === 'failed') run.note('The service stopped at once: its reason is in the event log (Get-WinEvent -LogName System).');
      if (b.switches.has('PassThru')) run.outObjects([serviceObject(findWinService(run.world.services, svc.name) ?? svc)], serviceTable);
    }
  }, ['WARNING lines while a slow service is starting', 'dependent services (-Force)'], alias ? { aliases: [alias] } : {});
}

const START_TYPES: Readonly<Record<string, WinService['startType']>> = { automatic: 'Automatic', manual: 'Manual', disabled: 'Disabled', automaticdelayedstart: 'Automatic' };

function setService(): CommandDef {
  return def('Set-Service', 'cmdlet', (args, run) => {
    const b = bindLoose('Set-Service', args, run, ['Name', 'InputObject', 'StartupType', 'Status', 'DisplayName', 'Description', 'Credential', 'SecurityDescriptorSddl'], ['Name'], ['PassThru', 'Force']);
    if (!b) return;
    const found = selectServices(run, 'Set-Service', b.values['Name'] ?? [], []);
    if (!found || found.length === 0) return;
    const typeText = b.values['StartupType']?.[0];
    const startType = typeText !== undefined ? START_TYPES[typeText.toLowerCase()] : undefined;
    if (typeText !== undefined && !startType) {
      fail(run, 'usage', `Set-Service: Cannot bind parameter 'StartupType'. Cannot convert value "${typeText}" to type "Microsoft.PowerShell.Commands.ServiceStartupType". Error: "Unable to match the identifier name ${typeText} to a valid enumerator name. Specify one of the following enumerator names and try again:\nAutomatic, Manual, Disabled, AutomaticDelayedStart, InvalidValue"`);
      return;
    }
    const status = b.values['Status']?.[0]?.toLowerCase();
    if (b.values['DisplayName'] || b.values['Description'] || b.values['Credential'] || b.values['SecurityDescriptorSddl']) {
      run.unsupported('Set-Service -DisplayName, -Description, -Credential and -SecurityDescriptorSddl are not simulated; -StartupType and -Status are.');
      return;
    }
    for (const svc of found) {
      if (b.switches.has('WhatIf')) {
        run.out(`What if: Performing the operation "Set-Service" on target "${svc.displayName} (${svc.name})".\n`);
        continue;
      }
      if (!isElevated(run)) {
        fail(run, 'permission-denied', `Set-Service: ${CANNOT(svc, 'configured', 'Access is denied.')}`);
        run.note('Changing a service needs an elevated console: Start-Process pwsh -Verb RunAs.');
        continue;
      }
      if (startType) {
        const services = setWinService(run.world.services, svc.name, { startType });
        if (services) {
          run.updateWorld((w) => ({ ...w, services }));
          if (startType !== svc.startType) run.emit({ type: 'service-changed', unit: svc.name, active: svc.status, enabled: startType });
        }
      }
      const current = findWinService(run.world.services, svc.name) ?? svc;
      if (status === 'running') {
        const r = startSvc(run, current);
        if (r === 'disabled' || r === 'failed') fail(run, 'permission-denied', `Set-Service: ${CANNOT(svc, 'started', `Cannot start service '${svc.name}' on computer '.'.`)}`);
      } else if (status === 'stopped') stopSvc(run, current);
      else if (status !== undefined) run.unsupported(`Set-Service -Status ${status} is not simulated; Running and Stopped are.`);
    }
  }, ['-DisplayName, -Description, -Credential, -SecurityDescriptorSddl', 'AutomaticDelayedStart is stored as Automatic']);
}

// ───────────────────────────── sc.exe ─────────────────────────────

const SC_START: Readonly<Record<string, WinService['startType']>> = { auto: 'Automatic', 'delayed-auto': 'Automatic', demand: 'Manual', disabled: 'Disabled' };

function stateBlock(svc: WinService, state: string, extra: string[] = []): string {
  const code = { STOPPED: 1, START_PENDING: 2, STOP_PENDING: 3, RUNNING: 4 }[state] ?? 1;
  const caps = state === 'RUNNING' ? '(STOPPABLE, NOT_PAUSABLE, ACCEPTS_SHUTDOWN)' : '(NOT_STOPPABLE, NOT_PAUSABLE, IGNORES_SHUTDOWN)';
  const type = winServiceImage(svc.name) === 'svchost' ? '30  WIN32' : '110  WIN32_OWN_PROCESS  (interactive)';
  return [
    '',
    `SERVICE_NAME: ${svc.name}`,
    `        TYPE               : ${type}`,
    `        STATE              : ${code}  ${state}`,
    `                                ${caps}`,
    '        WIN32_EXIT_CODE    : 0  (0x0)',
    '        SERVICE_EXIT_CODE  : 0  (0x0)',
    '        CHECKPOINT         : 0x0',
    `        WAIT_HINT          : ${state.endsWith('PENDING') ? '0x7d0' : '0x0'}`,
    ...extra,
  ].join('\n') + '\n';
}

function scFail(run: Run, op: string, code: number, text: string, errCode: Parameters<Run['error']>[0] = 'usage'): void {
  run.out(`[SC] ${op} FAILED ${code}:\n\n${text}\n\n`);
  run.error(errCode, `[SC] ${op} FAILED ${code}: ${text}`);
  run.status = code;
}

const SC_CONFIG_HELP = `DESCRIPTION:\n        Modifies a service entry in the registry and Service Database.\nUSAGE:\n        sc <server> config [service name] <option1> <option2>...\n\nOPTIONS:\nNOTE: The option name includes the equal sign.\n      A space is required between the equal sign and the value.\n      To remove the dependency, use a single / as dependency value.\n type= <own|share|interact|kernel|filesys|rec|adapt|userown|usershare>\n start= <boot|system|auto|demand|disabled|delayed-auto>\n error= <normal|severe|critical|ignore>\n binPath= <BinaryPathName to the .exe file>\n DisplayName= <display name>\n`;

function scCommand(): CommandDef {
  return def('sc', 'external', (args, run) => {
    const verb = args[0]?.value.toLowerCase();
    const name = args[1]?.value;
    if (verb === undefined) {
      run.out('DESCRIPTION:\n        SC is a command line program used for communicating with the\n        Service Control Manager and services.\nUSAGE:\n        sc <server> [command] [service name] <option1> <option2>...\n\n        Commands: query, qc, start, stop, config, ...\n');
      return;
    }
    if (!['query', 'queryex', 'qc', 'config', 'start', 'stop'].includes(verb)) {
      run.unsupported(`sc ${args[0]!.value} is not simulated; query, queryex, qc, config, start and stop are.`);
      return;
    }
    if (name === undefined) {
      if (verb === 'query' || verb === 'queryex') {
        const running = run.world.services.winServices.filter((s) => s.status === 'Running');
        run.out(running.map((s) => stateBlock(s, 'RUNNING').replace(`SERVICE_NAME: ${s.name}\n`, `SERVICE_NAME: ${s.name}\nDISPLAY_NAME: ${s.displayName}\n`)).join(''));
        return;
      }
      run.out(verb === 'config' ? SC_CONFIG_HELP : `DESCRIPTION:\n        ${verb === 'qc' ? 'Queries the configuration information for a service.' : verb === 'start' ? 'Starts a service running.' : 'Sends a STOP control request to a service.'}\nUSAGE:\n        sc <server> ${verb} [service name]${verb === 'start' ? ' <arg1> <arg2> ...' : ''}\n`);
      return;
    }
    const svc = run.world.services.winServices.find((s) => s.name.toLowerCase() === name.toLowerCase());
    const opName = { query: 'EnumQueryServicesStatus:OpenService', queryex: 'EnumQueryServicesStatus:OpenService', qc: 'OpenService', config: 'OpenService', start: 'OpenService', stop: 'OpenService' }[verb]!;
    if (!svc) {
      scFail(run, opName, 1060, 'The specified service does not exist as an installed service.', 'no-such-path');
      return;
    }
    if (verb === 'query' || verb === 'queryex') {
      run.out(stateBlock(svc, svc.status === 'Running' ? 'RUNNING' : 'STOPPED', verb === 'queryex' ? [`        PID                : ${svc.pid ?? 0}`, '        FLAGS              :'] : []));
      return;
    }
    if (verb === 'qc') {
      const startCode = svc.startType === 'Automatic' ? '2   AUTO_START' : svc.startType === 'Manual' ? '3   DEMAND_START' : '4   DISABLED';
      const image = winServiceImage(svc.name);
      const bin = image === 'svchost' ? `C:\\Windows\\system32\\svchost.exe -k netsvcs -p` : `C:\\Windows\\System32\\${image}.exe`;
      run.out(`[SC] QueryServiceConfig SUCCESS\n\nSERVICE_NAME: ${svc.name}\n        TYPE               : ${image === 'svchost' ? '20  WIN32_SHARE_PROCESS' : '10  WIN32_OWN_PROCESS'}\n        START_TYPE         : ${startCode}\n        ERROR_CONTROL      : 1   NORMAL\n        BINARY_PATH_NAME   : ${bin}\n        LOAD_ORDER_GROUP   :\n        TAG                : 0\n        DISPLAY_NAME       : ${svc.displayName}\n        DEPENDENCIES       : RPCSS\n        SERVICE_START_NAME : LocalSystem\n`);
      return;
    }
    if (!isElevated(run)) {
      scFail(run, 'OpenService', 5, 'Access is denied.', 'permission-denied');
      run.note('Changing a service needs an elevated console (Run as administrator).');
      return;
    }
    if (verb === 'config') {
      const rest = args.slice(2).map((a) => a.value);
      const glued = rest.find((r) => /^start=\S+/i.test(r));
      if (glued || rest.length === 0) {
        run.out(SC_CONFIG_HELP);
        run.error('usage', glued ? `sc config: "${glued}" needs a space after the equals sign (start= auto).` : 'sc config: no option given');
        run.status = 1639;
        return;
      }
      const i = rest.findIndex((r) => r.toLowerCase() === 'start=');
      if (i < 0) {
        run.unsupported('sc config options other than start= are not simulated.');
        return;
      }
      const value = (rest[i + 1] ?? '').toLowerCase();
      const startType = SC_START[value];
      if (!startType) {
        run.out(SC_CONFIG_HELP);
        run.error('usage', `sc config: invalid start= value ${value}`);
        run.status = 1639;
        return;
      }
      const services = setWinService(run.world.services, svc.name, { startType });
      if (services) {
        run.updateWorld((w) => ({ ...w, services }));
        if (startType !== svc.startType) run.emit({ type: 'service-changed', unit: svc.name, active: svc.status, enabled: startType });
      }
      run.out('[SC] ChangeServiceConfig SUCCESS\n');
      return;
    }
    if (verb === 'start') {
      const r = startSvc(run, svc);
      if (r === 'already') return scFail(run, 'StartService', 1056, 'An instance of the service is already running.');
      if (r === 'disabled') return scFail(run, 'StartService', 1058, 'The service cannot be started, either because it is disabled or because it has no enabled devices associated with it.');
      if (r === 'failed') return scFail(run, 'StartService', 3, 'The system cannot find the path specified.', 'no-such-path');
      const now = findWinService(run.world.services, svc.name);
      run.out(stateBlock(svc, 'START_PENDING', [`        PID                : ${now?.pid ?? 0}`, '        FLAGS              :']));
      return;
    }
    if (svc.status !== 'Running') return scFail(run, 'ControlService', 1062, 'The service has not been started.');
    stopSvc(run, svc);
    run.out(stateBlock(svc, 'STOP_PENDING'));
  }, ['remote \\\\server targets, create/delete/description/failure and the other sc commands', 'sc query without a name lists only running services']);
}

// ───────────────────────────── net start / stop ─────────────────────────────

function netCommand(): CommandDef {
  return def('net', 'external', (args, run) => {
    const verb = args[0]?.value.toLowerCase();
    const rest = args.slice(1).map((a) => a.value).join(' ');
    const helpmsg = (n: number, text: string, code: Parameters<Run['error']>[0] = 'usage') => {
      run.out(`${text}\n\nMore help is available by typing NET HELPMSG ${n}.\n\n`);
      run.error(code, text);
      run.status = 2;
    };
    if (verb !== 'start' && verb !== 'stop') {
      if (verb === undefined) {
        run.out('The syntax of this command is:\n\nNET\n    [ ACCOUNTS | COMPUTER | CONFIG | CONTINUE | FILE | GROUP | HELP |\n      HELPMSG | LOCALGROUP | PAUSE | SESSION | SHARE | START |\n      STATISTICS | STOP | TIME | USE | USER | VIEW ]\n\n');
        run.status = 1;
        return;
      }
      run.unsupported(`net ${args[0]!.value} is not simulated; net start and net stop are.`);
      return;
    }
    if (rest === '') {
      if (verb === 'stop') {
        run.out('The syntax of this command is:\n\nNET STOP\nservice\n\n');
        run.status = 1;
        return;
      }
      const running = run.world.services.winServices.filter((s) => s.status === 'Running').map((s) => s.displayName).sort();
      run.out(`These Windows services are started:\n\n${running.map((n) => `   ${n}`).join('\n')}\n\nThe command completed successfully.\n\n`);
      return;
    }
    const svc = findWinService(run.world.services, rest.replace(/^"|"$/g, ''));
    if (!svc) return helpmsg(2185, 'The service name is invalid.', 'no-such-path');
    if (!isElevated(run)) {
      run.out('System error 5 has occurred.\n\nAccess is denied.\n\n');
      run.error('permission-denied', 'System error 5 has occurred. Access is denied.');
      run.status = 2;
      run.note('Changing a service needs an elevated console (Run as administrator).');
      return;
    }
    if (verb === 'stop') {
      if (svc.status !== 'Running') return helpmsg(3521, `The ${svc.displayName} service is not started.`);
      stopSvc(run, svc);
      run.out(`The ${svc.displayName} service is stopping.\nThe ${svc.displayName} service was stopped successfully.\n\n`);
      return;
    }
    const r = startSvc(run, svc);
    if (r === 'already') return helpmsg(2182, 'The requested service has already been started.');
    if (r === 'disabled') {
      run.out('System error 1058 has occurred.\n\nThe service cannot be started, either because it is disabled or because it has no enabled devices associated with it.\n\n');
      run.error('usage', 'System error 1058 has occurred.');
      run.status = 2;
      return;
    }
    if (r === 'failed') {
      run.out(`The ${svc.displayName} service is starting.\nThe ${svc.displayName} service could not be started.\n\nA service specific error occurred: 3.\n\nMore help is available by typing NET HELPMSG 3547.\n\n`);
      run.error('no-such-path', `The ${svc.displayName} service could not be started.`);
      run.status = 2;
      return;
    }
    run.out(`The ${svc.displayName} service is starting.\nThe ${svc.displayName} service was started successfully.\n\n`);
  }, ['net user, net use, net share and the other net commands']);
}

// ───────────────────────────── Event logs ─────────────────────────────

function eventsOf(run: Run, log: string): EventLogEntry[] {
  return run.world.services.eventLog.filter((e) => e.log.toLowerCase() === log.toLowerCase()).sort((a, b) => b.index - a.index);
}

function eventTable(objs: readonly PsObject[]): string {
  const blocks: string[] = [];
  let provider = '';
  let rows: string[] = [];
  const flush = () => {
    if (rows.length > 0) blocks.push(`\n   ProviderName: ${provider}\n\nTimeCreated                     Id LevelDisplayName Message\n-----------                     -- ---------------- -------\n${rows.join('\n')}\n`);
    rows = [];
  };
  for (const o of objs) {
    const p = String(o.props['ProviderName']);
    if (p !== provider) {
      flush();
      provider = p;
    }
    rows.push(`${String(o.props['TimeCreated']).padEnd(25)} ${String(o.props['Id']).padStart(8)} ${String(o.props['LevelDisplayName']).padEnd(16)} ${String(o.props['Message'])}`);
  }
  flush();
  return `${blocks.join('')}\n`;
}

function getWinEvent(): CommandDef {
  return def('Get-WinEvent', 'cmdlet', (args, run) => {
    const b = bindLoose('Get-WinEvent', args, run, ['LogName', 'MaxEvents', 'ProviderName', 'FilterHashtable', 'FilterXPath', 'ListLog'], ['LogName'], ['Oldest']);
    if (!b) return;
    if (b.values['FilterHashtable'] || b.values['FilterXPath'] || b.values['ListLog']) {
      run.unsupported('Get-WinEvent -FilterHashtable, -FilterXPath and -ListLog are not simulated; -LogName, -ProviderName, -MaxEvents and -Oldest are.');
      return;
    }
    const logName = b.values['LogName']?.[0];
    const provider = b.values['ProviderName']?.[0];
    if (logName === undefined && provider === undefined) {
      run.unsupported('Get-WinEvent without -LogName reads every log; name one: Get-WinEvent -LogName System -MaxEvents 20.');
      return;
    }
    if (logName !== undefined && !['system', 'application', 'security'].includes(logName.toLowerCase())) {
      fail(run, 'no-such-path', `Get-WinEvent: There is not an event log on the localhost computer that matches "${logName}".`);
      return;
    }
    if (logName?.toLowerCase() === 'security' && !isElevated(run)) {
      fail(run, 'permission-denied', 'Get-WinEvent: Attempted to perform an unauthorized operation.');
      return;
    }
    let events = logName !== undefined ? eventsOf(run, logName) : [...run.world.services.eventLog].sort((a, b2) => b2.index - a.index);
    if (provider !== undefined) events = events.filter((e) => wildcard(provider).test(e.source));
    if (b.switches.has('Oldest')) events = [...events].reverse();
    const max = b.values['MaxEvents']?.[0];
    if (max !== undefined) events = events.slice(0, Number(max));
    if (events.length === 0) {
      fail(run, 'no-match', 'Get-WinEvent: No events were found that match the specified selection criteria.');
      return;
    }
    run.outObjects(
      events.map((e) => ({ typeName: 'System.Diagnostics.Eventing.Reader.EventLogRecord', props: { TimeCreated: usDateTime(e.time), Id: e.eventId, LevelDisplayName: e.level, Message: e.message, ProviderName: e.source, LogName: e.log } })),
      eventTable,
    );
  }, ['-FilterHashtable, -FilterXPath, -ListLog, remote computers', 'logs other than System, Application and Security']);
}

function getEventLog(): CommandDef {
  return def('Get-EventLog', 'cmdlet', (_args, run) => {
    fail(run, 'command-not-found', "Get-EventLog: The term 'Get-EventLog' is not recognized as a name of a cmdlet, function, script file, or executable program.\nCheck the spelling of the name, or if a path was included, verify that the path is correct and try again.");
    run.note('Get-EventLog exists only in Windows PowerShell 5.1; PowerShell 7 uses Get-WinEvent.');
  }, ['Get-EventLog is absent from PowerShell 7 (it ships with Windows PowerShell 5.1 only)']);
}

function wevtutilCommand(): CommandDef {
  return def('wevtutil', 'external', (args, run) => {
    const verb = args[0]?.value.toLowerCase();
    if (verb === 'el' || verb === 'enum-logs') {
      run.out('Application\nSecurity\nSetup\nSystem\n');
      run.note('A real system lists several hundred logs; only these are simulated.');
      return;
    }
    if (verb !== 'qe' && verb !== 'query-events') {
      if (verb === undefined) fail(run, 'usage', 'Windows Events Command Line Utility.\n\nEnables you to retrieve information about event logs and publishers, install\nand uninstall event manifests, run queries, and export, archive and clear logs.\n\nUsage:\n\nYou can use either the short (for example, ep /uni) or long (for example,\nenum-publishers /unicode) version of the command and option names.\n', 1);
      else run.unsupported(`wevtutil ${args[0]!.value} is not simulated; qe and el are.`);
      return;
    }
    const log = args[1]?.value;
    if (log === undefined) {
      fail(run, 'usage', 'The parameter is incorrect.', 87);
      return;
    }
    if (!['system', 'application', 'security'].includes(log.toLowerCase())) {
      fail(run, 'no-such-path', `Failed to read events. The specified channel could not be found.`, 15007);
      return;
    }
    if (log.toLowerCase() === 'security' && !isElevated(run)) {
      fail(run, 'permission-denied', 'Failed to read events. Access is denied.', 5);
      return;
    }
    let count: number | undefined;
    let newestFirst = false;
    let text = false;
    for (const a of args.slice(2)) {
      const m = /^\/(\w+)(?::(.*))?$/.exec(a.value);
      if (!m) {
        fail(run, 'usage', 'The parameter is incorrect.', 87);
        return;
      }
      const opt = m[1]!.toLowerCase();
      const val = (m[2] ?? '').toLowerCase();
      if (opt === 'c' || opt === 'count') count = Number(val);
      else if (opt === 'rd' || opt === 'reversedirection') newestFirst = val === 'true';
      else if (opt === 'f' || opt === 'format') {
        if (val !== 'text' && val !== 'xml' && val !== 'renderedxml') {
          fail(run, 'usage', 'The parameter is incorrect.', 87);
          return;
        }
        text = val === 'text';
      } else if (opt === 'q' || opt === 'query') {
        run.unsupported('wevtutil qe /q: XPath queries are not simulated; /c, /rd and /f are.');
        return;
      } else {
        fail(run, 'usage', `Option ${m[1]} is not valid. The parameter is incorrect.`, 87);
        return;
      }
    }
    let events = eventsOf(run, log).reverse();
    if (newestFirst) events = events.reverse();
    if (count !== undefined) events = events.slice(0, count);
    const iso = (t: string) => `${t.replace(' ', 'T')}.0000000Z`;
    if (!text) {
      run.out(events.map((e) => `<Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'><System><Provider Name='${e.source}'/><EventID>${e.eventId}</EventID><Level>${e.level === 'Error' ? 2 : e.level === 'Warning' ? 3 : 4}</Level><TimeCreated SystemTime='${iso(e.time)}'/><EventRecordID>${e.index}</EventRecordID><Channel>${e.log}</Channel><Computer>${run.world.identity.host}</Computer></System><EventData><Data>${e.message}</Data></EventData></Event>`).join('\n') + (events.length > 0 ? '\n' : ''));
      return;
    }
    run.out(
      events
        .map((e, i) => `Event[${i}]:\n  Log Name: ${e.log}\n  Source: ${e.source}\n  Date: ${iso(e.time)}\n  Event ID: ${e.eventId}\n  Task: N/A\n  Level: ${e.level}\n  Opcode: N/A\n  Keyword: Classic\n  User: N/A\n  User Name: N/A\n  Computer: ${run.world.identity.host}\n  Description: \n${e.message}\n`)
        .join('\n') + (events.length > 0 ? '\n' : ''),
    );
  }, ['XPath queries (/q), exported logs, publishers and the other wevtutil commands']);
}

export function servicesWinCmd(): Record<string, CommandDef> {
  return { sc: scCommand(), net: netCommand(), wevtutil: wevtutilCommand() };
}

export function servicesWinPwsh(): { cmdlets: Record<string, CommandDef>; aliases: Record<string, string> } {
  return {
    cmdlets: {
      'get-service': getService(),
      'start-service': serviceAction('Start-Service', 'sasv'),
      'stop-service': serviceAction('Stop-Service', 'spsv'),
      'restart-service': serviceAction('Restart-Service', ''),
      'set-service': setService(),
      'get-winevent': getWinEvent(),
      'get-eventlog': getEventLog(),
      net: netCommand(),
      wevtutil: wevtutilCommand(),
      'sc.exe': scCommand(),
    },
    aliases: { gsv: 'Get-Service', sasv: 'Start-Service', spsv: 'Stop-Service' },
  };
}
