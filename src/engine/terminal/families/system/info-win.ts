/**
 * System family, Windows disk and system information. PowerShell: Get-PSDrive (-PSProvider, -Name),
 * Get-Volume (-DriveLetter), Get-CimInstance (Win32_OperatingSystem, Win32_LogicalDisk),
 * Get-ComputerInfo (-Property with wildcards). Both shells (executables): systeminfo,
 * fsutil volume diskfree. cmd.exe: ver. Figures come from the system slice and the session's files.
 */
import type { Run } from '../../exec.ts';
import type { CommandDef } from '../../profiles/profile.ts';
import type { PsObject } from '../../pwsh-objects.ts';
import { osFor } from '../../world/system.ts';
import type { FsUsage } from '../../world/system.ts';
import { bindLoose } from './procs-win.ts';
import { def, fail, fsUsage, isElevated, psList, thousands, usDateTime, wildcard } from './shared.ts';

function drives(run: Run): FsUsage[] {
  return fsUsage(run).filter((u) => u.fs.drive !== undefined);
}

function gb(kb: number, digits = 2): string {
  return (kb / 1048576).toFixed(digits);
}

function cwdRelative(run: Run, drive: string): string {
  const cwd = run.cwd ?? '';
  return cwd.toUpperCase().startsWith(`${drive.toUpperCase()}:\\`) ? cwd.slice(3) : '';
}

// ───────────────────────────── Get-PSDrive ─────────────────────────────

interface DriveRow {
  readonly Name: string;
  readonly Provider: string;
  readonly Root: string;
  readonly UsedKb?: number;
  readonly FreeKb?: number;
}

function getPSDrive(): CommandDef {
  return def('Get-PSDrive', 'cmdlet', (args, run) => {
    const b = bindLoose('Get-PSDrive', args, run, ['Name', 'PSProvider', 'Scope'], ['Name'], []);
    if (!b) return;
    const rows: DriveRow[] = [
      { Name: 'Alias', Provider: 'Alias', Root: '' },
      ...drives(run).map((u) => ({ Name: u.fs.drive!, Provider: 'FileSystem', Root: `${u.fs.drive}:\\`, UsedKb: u.usedKb, FreeKb: u.availKb })),
      { Name: 'Cert', Provider: 'Certificate', Root: '\\' },
      { Name: 'Env', Provider: 'Environment', Root: '' },
      { Name: 'Function', Provider: 'Function', Root: '' },
      { Name: 'HKCU', Provider: 'Registry', Root: 'HKEY_CURRENT_USER' },
      { Name: 'HKLM', Provider: 'Registry', Root: 'HKEY_LOCAL_MACHINE' },
      { Name: 'Temp', Provider: 'FileSystem', Root: `${run.vfs.home}\\AppData\\Local\\Temp\\` },
      { Name: 'Variable', Provider: 'Variable', Root: '' },
      { Name: 'WSMan', Provider: 'WSMan', Root: '' },
    ];
    let picked = rows;
    const provider = b.values['PSProvider']?.[0];
    if (provider !== undefined) {
      const known = ['alias', 'certificate', 'environment', 'filesystem', 'function', 'registry', 'variable', 'wsman'];
      if (!known.includes(provider.toLowerCase())) {
        fail(run, 'no-such-path', `Get-PSDrive: Cannot find a provider with the name '${provider}'.`);
        return;
      }
      picked = picked.filter((r) => r.Provider.toLowerCase() === provider.toLowerCase());
    }
    const names = b.values['Name'];
    if (names) {
      const out: DriveRow[] = [];
      for (const n of names) {
        const hit = picked.filter((r) => wildcard(n.replace(/:$/, '')).test(r.Name));
        if (hit.length === 0) fail(run, 'no-such-path', `Get-PSDrive: Cannot find drive. A drive with the name '${n}' does not exist.`);
        out.push(...hit);
      }
      picked = out;
    }
    if (picked.length === 0) return;
    run.outObjects(
      picked.map((r) => ({
        typeName: 'System.Management.Automation.PSDriveInfo',
        props: { Name: r.Name, 'Used (GB)': r.UsedKb !== undefined ? Number(gb(r.UsedKb)) : null, 'Free (GB)': r.FreeKb !== undefined ? Number(gb(r.FreeKb)) : null, Provider: r.Provider, Root: r.Root, CurrentLocation: r.UsedKb !== undefined ? cwdRelative(run, r.Name) : '' },
      })),
      (objs) => {
        const line = (o: PsObject) => {
          const used = o.props['Used (GB)'];
          const free = o.props['Free (GB)'];
          return `${String(o.props['Name']).padEnd(14)} ${(used === null ? '' : Number(used).toFixed(2)).padStart(9)} ${(free === null ? '' : Number(free).toFixed(2)).padStart(13)} ${String(o.props['Provider']).padEnd(13)} ${String(o.props['Root']).padEnd(50)} ${String(o.props['CurrentLocation']).padStart(15)}`.trimEnd();
        };
        return `\nName           Used (GB)     Free (GB) Provider      Root                                               CurrentLocation\n----           ---------     --------- --------      ----                                               ---------------\n${objs.map(line).join('\n')}\n\n`;
      },
    );
  }, ['-Scope, providers added by modules', 'the Temp drive shows no sizes'], { aliases: ['gdr'] });
}

// ───────────────────────────── Get-Volume ─────────────────────────────

function sizeText(kb: number): string {
  const bytes = kb * 1024;
  if (bytes >= 1024 ** 4) return `${(bytes / 1024 ** 4).toFixed(2)} TB`;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
}

function getVolume(): CommandDef {
  return def('Get-Volume', 'cmdlet', (args, run) => {
    const b = bindLoose('Get-Volume', args, run, ['DriveLetter', 'FileSystemLabel'], ['DriveLetter'], []);
    if (!b) return;
    let vols = drives(run);
    const letters = b.values['DriveLetter'];
    if (letters) {
      vols = vols.filter((u) => letters.some((l) => l.replace(/:$/, '').toUpperCase() === u.fs.drive));
      if (vols.length === 0) {
        fail(run, 'no-such-path', `Get-Volume: No MSFT_Volume objects found with property 'DriveLetter' equal to '${letters[0]}'.  Verify the value of the property and retry.`);
        return;
      }
    }
    run.outObjects(
      vols.map((u) => ({ typeName: 'Microsoft.Management.Infrastructure.CimInstance#ROOT/Microsoft/Windows/Storage/MSFT_Volume', props: { DriveLetter: u.fs.drive!, FriendlyName: u.fs.label ?? '', FileSystemType: u.fs.fstype, DriveType: 'Fixed', HealthStatus: 'Healthy', OperationalStatus: 'OK', SizeRemaining: u.availKb * 1024, Size: u.sizeKb * 1024 } })),
      (objs) =>
        `\nDriveLetter FriendlyName FileSystemType DriveType HealthStatus OperationalStatus SizeRemaining      Size\n----------- ------------ -------------- --------- ------------ ----------------- -------------      ----\n${objs
          .map((o) => `${String(o.props['DriveLetter']).padEnd(11)} ${String(o.props['FriendlyName']).padEnd(12)} ${String(o.props['FileSystemType']).padEnd(14)} ${String(o.props['DriveType']).padEnd(9)} ${String(o.props['HealthStatus']).padEnd(12)} ${String(o.props['OperationalStatus']).padEnd(17)} ${sizeText(Number(o.props['SizeRemaining']) / 1024).padStart(13)} ${sizeText(Number(o.props['Size']) / 1024).padStart(9)}`)
          .join('\n')}\n\n`,
    );
  }, ['recovery and EFI partitions without a drive letter', '-ObjectId, -Path, -Partition']);
}

// ───────────────────────────── fsutil ─────────────────────────────

function bytesLine(label: string, bytes: number): string {
  const gbText = `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return `${label.padEnd(32)}: ${thousands(bytes).padStart(16)} (${gbText.padStart(8)})`;
}

function fsutilCommand(): CommandDef {
  return def('fsutil', 'external', (args, run) => {
    const area = args[0]?.value.toLowerCase();
    const verb = args[1]?.value.toLowerCase();
    if (area !== 'volume' || verb !== 'diskfree') {
      if (area === undefined) {
        run.out('---- Commands Supported ----\n\n8dot3name         8dot3name management\nbehavior          Control file system behavior\nfile              File specific commands\nfsInfo            File system information\nvolume            Volume management\n');
        return;
      }
      run.unsupported(`fsutil ${args.map((a) => a.value).join(' ')} is not simulated; fsutil volume diskfree C: is.`);
      return;
    }
    const target = args[2]?.value;
    if (target === undefined) {
      fail(run, 'usage', 'Usage : fsutil volume diskfree <volume pathname>\n   Eg : fsutil volume diskfree C:', 1);
      return;
    }
    const letter = target.replace(/[:\\]+$/, '').toUpperCase();
    const vol = drives(run).find((u) => u.fs.drive === letter);
    if (!vol) {
      fail(run, 'no-such-path', 'Error:  The system cannot find the path specified.', 3);
      return;
    }
    const free = vol.availKb * 1024;
    const total = vol.sizeKb * 1024;
    const reserved = 1312456704;
    run.out([bytesLine('Total free bytes', free), bytesLine('Total bytes', total), bytesLine('Total quota free bytes', free), bytesLine('Unused Reserved bytes', reserved - 77889536), bytesLine('Total Reserved bytes', reserved)].join('\n') + '\n');
    if (!isElevated(run)) return;
  }, ['the other fsutil commands', 'reserved-storage figures are fictional']);
}

// ───────────────────────────── systeminfo / ver / Get-CimInstance / Get-ComputerInfo ─────────────────────────────

function memMb(kb: number): string {
  return `${thousands(Math.floor(kb / 1024))} MB`;
}

function bootStamp(run: Run): string {
  return `${run.world.system.bootTime.date} ${run.world.system.bootTime.time}`;
}

function systeminfoCommand(): CommandDef {
  return def('systeminfo', 'external', (args, run) => {
    if (args.length > 0) {
      const v = args[0]!.value.toLowerCase();
      if (v === '/fo' || v === '/s' || v === '/u' || v === '/p' || v === '/nh') {
        run.unsupported(`systeminfo ${args[0]!.value} is not simulated; run systeminfo alone.`);
        return;
      }
      fail(run, 'invalid-option', `ERROR: Invalid argument/option - '${args[0]!.value}'.\nType "SYSTEMINFO /?" for usage.`);
      return;
    }
    const os = osFor(run.world.system, 'windows');
    const m = run.world.system.memory;
    const sys = run.world.system;
    const boot = usDateTime(bootStamp(run)).replace(' ', ', ');
    const rows: [string, string][] = [
      ['Host Name', run.world.identity.host.toUpperCase()],
      ['OS Name', os.prettyName],
      ['OS Version', `${os.kernelRelease} N/A Build ${os.build}`],
      ['OS Manufacturer', 'Microsoft Corporation'],
      ['OS Configuration', 'Standalone Workstation'],
      ['OS Build Type', 'Multiprocessor Free'],
      ['Registered Owner', 'user'],
      ['Registered Organization', 'N/A'],
      ['Original Install Date', '6/1/2025, 10:00:00 AM'],
      ['System Boot Time', boot],
      ['System Manufacturer', 'Example'],
      ['System Model', 'Example Lab VM'],
      ['System Type', 'x64-based PC'],
      ['Processor(s)', `1 Processor(s) Installed.\n${' '.repeat(31)}[01]: ${sys.cpuModel}`],
      ['Windows Directory', 'C:\\Windows'],
      ['System Directory', 'C:\\Windows\\system32'],
      ['System Locale', 'en-us;English (United States)'],
      ['Input Locale', 'en-us;English (United States)'],
      ['Time Zone', '(UTC) Coordinated Universal Time'],
      ['Total Physical Memory', memMb(m.totalKb)],
      ['Available Physical Memory', memMb(m.availableKb)],
      ['Virtual Memory: Max Size', memMb(m.totalKb + m.swapTotalKb)],
      ['Virtual Memory: Available', memMb(m.availableKb + m.swapTotalKb - m.swapUsedKb)],
      ['Virtual Memory: In Use', memMb(m.totalKb + m.swapTotalKb - (m.availableKb + m.swapTotalKb - m.swapUsedKb))],
      ['Page File Location(s)', 'C:\\pagefile.sys'],
      ['Domain', 'WORKGROUP'],
      ['Logon Server', `\\\\${run.world.identity.host.toUpperCase()}`],
      ['Hotfix(s)', 'N/A'],
    ];
    run.out(`\n${rows.map(([k, v]) => `${`${k}:`.padEnd(31)}${v}`).join('\n')}\n`);
  }, ['Product ID, BIOS, network card and Hyper-V lines', 'remote /s and /fo csv|list|table formats', 'the "Loading…" progress lines']);
}

function verCommand(): CommandDef {
  return def('ver', 'internal', (_args, run) => {
    const os = osFor(run.world.system, 'windows');
    run.out(`\nMicrosoft Windows [Version ${os.kernelRelease}.3880]\n`);
  }, ['the revision number (.3880) is fictional']);
}

function osObject(run: Run): PsObject {
  const os = osFor(run.world.system, 'windows');
  const m = run.world.system.memory;
  return {
    typeName: 'Microsoft.Management.Infrastructure.CimInstance#root/cimv2/Win32_OperatingSystem',
    props: {
      SystemDirectory: 'C:\\Windows\\system32',
      Organization: '',
      BuildNumber: os.build,
      RegisteredUser: 'user',
      SerialNumber: '00000-00000-00000-AAOEM',
      Version: os.kernelRelease,
      Caption: os.prettyName,
      OSArchitecture: '64-bit',
      CSName: run.world.identity.host.toUpperCase(),
      FreePhysicalMemory: m.availableKb,
      TotalVisibleMemorySize: m.totalKb,
      FreeVirtualMemory: m.availableKb + m.swapTotalKb - m.swapUsedKb,
      TotalVirtualMemorySize: m.totalKb + m.swapTotalKb,
      LastBootUpTime: usDateTime(bootStamp(run)),
      NumberOfProcesses: run.world.procs.processes.length,
    },
  };
}

function osTable(objs: readonly PsObject[]): string {
  const rows = objs.map((o) => `${String(o.props['SystemDirectory']).padEnd(19)} ${String(o.props['Organization']).padEnd(12)} ${String(o.props['BuildNumber']).padEnd(11)} ${String(o.props['RegisteredUser']).padEnd(14)} ${String(o.props['SerialNumber']).padEnd(23)} ${String(o.props['Version'])}`);
  return `\nSystemDirectory     Organization BuildNumber RegisteredUser SerialNumber            Version\n---------------     ------------ ----------- -------------- ------------            -------\n${rows.join('\n')}\n\n`;
}

function getCimInstance(): CommandDef {
  return def('Get-CimInstance', 'cmdlet', (args, run) => {
    const b = bindLoose('Get-CimInstance', args, run, ['ClassName', 'Filter', 'Query', 'Namespace', 'Property', 'ComputerName'], ['ClassName'], []);
    if (!b) return;
    const cls = b.values['ClassName']?.[0];
    if (cls === undefined) {
      run.unsupported('Get-CimInstance -Query is not simulated; name a class: Get-CimInstance Win32_OperatingSystem.');
      return;
    }
    const lower = cls.toLowerCase();
    if (lower === 'win32_operatingsystem' || lower === 'cim_operatingsystem') {
      run.outObjects([osObject(run)], osTable);
      return;
    }
    if (lower === 'win32_logicaldisk') {
      run.outObjects(
        drives(run).map((u) => ({ typeName: 'Microsoft.Management.Infrastructure.CimInstance#root/cimv2/Win32_LogicalDisk', props: { DeviceID: `${u.fs.drive}:`, DriveType: 3, ProviderName: '', VolumeName: u.fs.label ?? '', Size: u.sizeKb * 1024, FreeSpace: u.availKb * 1024 } })),
        (objs) => `\nDeviceID DriveType ProviderName VolumeName Size         FreeSpace\n-------- --------- ------------ ---------- ----         ---------\n${objs.map((o) => `${String(o.props['DeviceID']).padEnd(8)} ${String(o.props['DriveType']).padEnd(9)} ${''.padEnd(12)} ${String(o.props['VolumeName']).padEnd(10)} ${String(o.props['Size']).padEnd(12)} ${String(o.props['FreeSpace'])}`).join('\n')}\n\n`,
      );
      return;
    }
    if (/^(win32|cim)_/.test(lower)) {
      run.unsupported(`Get-CimInstance ${cls} is not simulated; Win32_OperatingSystem and Win32_LogicalDisk are.`);
      return;
    }
    fail(run, 'no-such-path', `Get-CimInstance: Invalid class `, 1);
  }, ['classes other than Win32_OperatingSystem and Win32_LogicalDisk', '-Filter, -Query, remote sessions'], { aliases: ['gcim'] });
}

function computerInfo(run: Run): [string, string][] {
  const os = osFor(run.world.system, 'windows');
  const m = run.world.system.memory;
  return [
    ['WindowsBuildLabEx', `${os.build}.1.amd64fre.ni_release.220506-1250`],
    ['WindowsCurrentVersion', '6.3'],
    ['WindowsEditionId', 'Professional'],
    ['WindowsProductName', 'Windows 10 Pro'],
    ['WindowsVersion', '2009'],
    ['BiosBIOSVersion', '{EXAMPLE - 1}'],
    ['BiosSMBIOSBIOSVersion', '1.0'],
    ['BiosVersion', 'EXAMPLE - 1'],
    ['CsName', run.world.identity.host.toUpperCase()],
    ['CsTotalPhysicalMemory', String(m.totalKb * 1024)],
    ['OsName', os.prettyName],
    ['OsVersion', os.kernelRelease],
    ['OsBuildNumber', os.build],
    ['OsDisplayVersion', os.version],
    ['OsServicePackMajorVersion', '0'],
    ['OsServicePackMinorVersion', '0'],
    ['OsFreePhysicalMemory', String(m.availableKb)],
    ['OsLastBootUpTime', usDateTime(bootStamp(run))],
    ['OsArchitecture', '64-bit'],
  ];
}

function getComputerInfo(): CommandDef {
  return def('Get-ComputerInfo', 'cmdlet', (args, run) => {
    const b = bindLoose('Get-ComputerInfo', args, run, ['Property'], ['Property'], []);
    if (!b) return;
    let rows = computerInfo(run);
    const props = b.values['Property'];
    if (props) rows = rows.filter(([k]) => props.some((p) => wildcard(p).test(k)));
    else run.note('A real Get-ComputerInfo prints about 190 properties; this list keeps the main ones.');
    if (rows.length === 0) return;
    run.out(`\n${psList(rows)}\n\n`);
  }, ['most of the ~190 properties', 'WindowsProductName really says "Windows 10 Pro" on Windows 11 (a known quirk): OsName is the reliable one'], { aliases: ['gin'] });
}

export function infoWinCmd(): Record<string, CommandDef> {
  return { systeminfo: systeminfoCommand(), fsutil: fsutilCommand(), ver: verCommand() };
}

export function infoWinPwsh(): { cmdlets: Record<string, CommandDef>; aliases: Record<string, string> } {
  return {
    cmdlets: {
      'get-psdrive': getPSDrive(),
      'get-volume': getVolume(),
      'get-ciminstance': getCimInstance(),
      'get-computerinfo': getComputerInfo(),
      systeminfo: systeminfoCommand(),
      fsutil: fsutilCommand(),
    },
    aliases: { gdr: 'Get-PSDrive', gcim: 'Get-CimInstance', gin: 'Get-ComputerInfo' },
  };
}
