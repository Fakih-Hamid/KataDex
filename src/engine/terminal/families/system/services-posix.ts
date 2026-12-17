/**
 * System family, POSIX services and logs. Linux: systemctl (status, start, stop, restart, reload, enable,
 * disable, --now, is-active, is-enabled, is-failed, list-units, --failed, list-unit-files, daemon-reload)
 * and journalctl (-u, -n, -f, -p, --since, --until, -b, -r, -o cat, --no-pager, -x, -e). macOS: launchctl
 * (print, kickstart [-k], enable, disable, list) and `log show` / `log stream` (--last, --start,
 * --predicate with process / eventMessage / messageType). Managing units needs root; a start can fail
 * on a fixture condition, which writes the reason to the journal.
 */
import type { Run } from '../../exec.ts';
import type { CommandDef } from '../../profiles/profile.ts';
import type { WordToken } from '../../types.ts';
import { lookup } from '../../vfs.ts';
import { failUnit, findUnit, formatJournalLine, restartUnit, setUnitEnabled, startUnit, stopUnit, unitName, type UnitTransition } from '../../world/services.ts';
import { startConditionFor } from '../../world/system.ts';
import type { JournalEntry, ServiceUnit } from '../../world/types.ts';
import { ago, def, fail, isRoot, nowStamp, parseStamp, stampMinutes, weekday, type Flavor } from './shared.ts';

// ───────────────────────────── shared ─────────────────────────────

/** systemd units are `*.service` (and friends); launchd jobs are reverse-DNS labels. */
const isSystemdUnit = (u: ServiceUnit) => /\.(service|socket|timer|target|mount)$/.test(u.name);
const isLaunchdJob = (u: ServiceUnit) => !isSystemdUnit(u) && /^[a-z0-9-]+\.[a-z0-9-]+\.[a-z0-9.-]+$/i.test(u.name);

function systemdUnit(run: Run, name: string): ServiceUnit | undefined {
  const u = findUnit(run.world.services, name);
  return u && isSystemdUnit(u) ? u : undefined;
}

/** Apply a unit transition (start, stop, restart, enable…) and report what changed. */
function apply(run: Run, t: UnitTransition, before: ServiceUnit): void {
  run.updateWorld((w) => ({ ...w, services: t.services, procs: t.procs }));
  if (before.active !== t.unit.active || before.mainPid !== t.unit.mainPid || before.enabled !== t.unit.enabled) {
    run.emit({ type: 'service-changed', unit: t.unit.name, active: t.unit.active, enabled: t.unit.enabled });
  }
}

/** Start, honouring the fixture's start conditions (a missing path makes the start fail). */
function startOrFail(run: Run, unit: ServiceUnit, restart: boolean): 'ok' | 'failed' {
  const cond = startConditionFor(run.world.system, unit.name);
  if (cond && !lookup(run.vfs, cond.requiresPath)) {
    if (restart && unit.active === 'active') {
      const stopped = stopUnit(run.world, unit.name);
      if (stopped) apply(run, stopped, unit);
    }
    const before = findUnit(run.world.services, unit.name) ?? unit;
    const ident = (unit.exec.split(' ')[0] ?? unit.exec).split('/').pop() ?? unit.name;
    const t = failUnit(run.world, unit.name, ident, cond.message);
    if (t) {
      run.updateWorld((w) => ({ ...w, services: t.services, procs: t.procs }));
      run.emit({ type: 'service-changed', unit: t.unit.name, active: 'failed', enabled: t.unit.enabled });
    }
    void before;
    return 'failed';
  }
  if (restart) {
    const before = unit;
    if (unit.active === 'active') run.emit({ type: 'service-changed', unit: unit.name, active: 'inactive', enabled: unit.enabled });
    const t = restartUnit(run.world, unit.name);
    if (t) {
      run.updateWorld((w) => ({ ...w, services: t.services, procs: t.procs }));
      run.emit({ type: 'service-changed', unit: t.unit.name, active: t.unit.active, enabled: t.unit.enabled });
      void before;
    }
    return 'ok';
  }
  const t = startUnit(run.world, unit.name);
  if (t) apply(run, t, unit);
  return 'ok';
}

function fullStamp(stamp: string): string {
  return `${weekday(stamp)} ${stamp} UTC`;
}

// ───────────────────────────── systemctl ─────────────────────────────

function statusText(run: Run, u: ServiceUnit): string {
  const dot = u.active === 'active' ? '●' : u.active === 'failed' ? '×' : '○';
  const preset = u.unitFile.startsWith('/etc/') ? 'enabled' : 'enabled';
  const activeText =
    u.active === 'active' ? `active (running) since ${fullStamp(u.since)}; ${ago(run, u.since)}`
    : u.active === 'failed' ? `failed (Result: exit-code) since ${fullStamp(u.since)}; ${ago(run, u.since)}`
    : `inactive (dead)${u.since ? ` since ${fullStamp(u.since)}; ${ago(run, u.since)}` : ''}`;
  const lines = [`${dot} ${u.name} - ${u.description}`, `     Loaded: loaded (${u.unitFile}; ${u.enabled}; preset: ${preset})`, `     Active: ${activeText}`];
  if (u.active === 'active' && u.mainPid !== null) {
    const procs = run.world.procs.processes.filter((p) => p.pid === u.mainPid || p.unit === u.name || p.ppid === u.mainPid);
    const main = procs.find((p) => p.pid === u.mainPid);
    lines.push(`   Main PID: ${u.mainPid} (${main?.name ?? u.name.replace(/\.service$/, '')})`);
    lines.push(`      Tasks: ${Math.max(1, procs.length)} (limit: 9387)`);
    if (u.memoryMb !== undefined) lines.push(`     Memory: ${u.memoryMb}M`);
    lines.push(`     CGroup: /system.slice/${u.name}`);
    const shown = procs.length > 0 ? procs : [];
    shown.forEach((p, i) => lines.push(`             ${i === shown.length - 1 ? '└─' : '├─'}${p.pid} "${p.command}"`));
  } else if (u.active === 'failed') {
    lines.push(`    Process: ${failedPid(run, u)} ExecStart=${u.exec} (code=exited, status=1/FAILURE)`);
    lines.push(`   Main PID: ${failedPid(run, u)} (code=exited, status=1/FAILURE)`);
  }
  const journal = run.world.services.journal.filter((e) => e.unit === u.name).slice(-10);
  if (journal.length > 0) lines.push('', ...journal.map(formatJournalLine));
  return `${lines.join('\n')}\n`;
}

function failedPid(run: Run, u: ServiceUnit): number {
  const last = [...run.world.services.journal].reverse().find((e) => e.unit === u.name && e.ident !== 'systemd' && e.pid !== null);
  return last?.pid ?? 0;
}

const LEGEND = `\nLegend: LOAD   → Reflects whether the unit definition was properly loaded.\n        ACTIVE → The high-level unit activation state, i.e. generalization of SUB.\n        SUB    → The low-level unit activation state, values depend on unit type.\n`;

function listUnits(run: Run, failedOnly: boolean, all: boolean): void {
  const units = run.world.services.units.filter(isSystemdUnit).filter((u) => (failedOnly ? u.active === 'failed' : all || u.active !== 'inactive'));
  const rows = units.map((u) => [`${u.active === 'failed' ? '●' : ' '} ${u.name}`, 'loaded', u.active, u.sub, u.description]);
  const head = ['  UNIT', 'LOAD', 'ACTIVE', 'SUB', 'DESCRIPTION'];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
  const fmt = (r: readonly string[]) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(widths[i]!))).join(' ');
  const body = rows.length > 0 ? `${fmt(head)}\n${rows.map(fmt).join('\n')}\n` : `${fmt(head)}\n`;
  const tail = `${LEGEND}\n${rows.length} loaded units listed.${all ? '' : ' Pass --all to see loaded but inactive units, too.'}\nTo show all installed unit files use 'systemctl list-unit-files'.\n`;
  run.out(body + tail);
}

function listUnitFiles(run: Run): void {
  const units = run.world.services.units.filter(isSystemdUnit);
  const w = Math.max(9, ...units.map((u) => u.name.length));
  run.out(`${'UNIT FILE'.padEnd(w)} STATE    PRESET\n${units.map((u) => `${u.name.padEnd(w)} ${u.enabled.padEnd(8)} enabled`).join('\n')}\n\n${units.length} unit files listed.\n`);
}

const MANAGE = new Set(['start', 'stop', 'restart', 'reload', 'enable', 'disable', 'try-restart', 'reload-or-restart', 'daemon-reload']);

function systemctlCommand(): CommandDef {
  return def('systemctl', 'external', (args, run) => {
    let now = false;
    let all = false;
    let failedFlag = false;
    const words: string[] = [];
    for (const a of args) {
      const v = a.value;
      if (v === '--now') now = true;
      else if (v === '--all' || v === '-a') all = true;
      else if (v === '--failed' || v === '--state=failed') failedFlag = true;
      else if (v === '--no-pager' || v === '-l' || v === '--full' || v === '--quiet' || v === '-q' || v === '--no-legend' || v === '--type=service' || v === '-t' || v === 'service') {
        if (v === '--quiet' || v === '-q') all = all; // accepted
      } else if (v === '--user') {
        run.unsupported('systemctl --user (the per-user service manager) is not simulated; system units are.');
        return;
      } else if (v.startsWith('-')) {
        fail(run, 'invalid-option', `systemctl: unrecognized option '${v}'`);
        return;
      } else words.push(v);
    }
    const quiet = args.some((a) => a.value === '--quiet' || a.value === '-q');
    const verb = words[0] ?? 'list-units';
    const names = words.slice(1);
    if (verb === 'list-units' || (words.length === 0)) return listUnits(run, failedFlag, all);
    if (verb === 'list-unit-files') return listUnitFiles(run);
    if (verb === 'status') {
      if (names.length === 0) {
        run.unsupported('systemctl status without a unit (the whole-system tree) is not simulated; name a unit: systemctl status nginx.');
        return;
      }
      let status = 0;
      const blocks: string[] = [];
      for (const n of names) {
        const u = systemdUnit(run, n);
        if (!u) {
          run.err(`Unit ${unitName(n)} could not be found.\n`);
          run.error('no-such-path', `Unit ${unitName(n)} could not be found.`);
          status = 4;
          continue;
        }
        blocks.push(statusText(run, u));
        if (u.active !== 'active' && status === 0) status = 3;
      }
      if (blocks.length > 0) run.out(blocks.join('\n'));
      run.status = status;
      return;
    }
    if (verb === 'is-active' || verb === 'is-enabled' || verb === 'is-failed') {
      if (names.length === 0) {
        fail(run, 'usage', `Too few arguments.`);
        return;
      }
      let ok = false;
      let status = 0;
      for (const n of names) {
        const u = systemdUnit(run, n);
        if (verb === 'is-enabled') {
          if (!u) {
            fail(run, 'no-such-path', `Failed to get unit file state for ${unitName(n)}: No such file or directory`);
            status = 1;
            continue;
          }
          if (!quiet) run.out(`${u.enabled}\n`);
          if (u.enabled === 'enabled' || u.enabled === 'static') ok = true;
          else status = 1;
        } else {
          const state = u?.active ?? 'inactive';
          if (!quiet) run.out(`${state}\n`);
          const hit = verb === 'is-active' ? state === 'active' : state === 'failed';
          if (hit) ok = true;
          else status = verb === 'is-active' ? 3 : 1;
        }
      }
      run.status = ok && names.length === 1 ? 0 : status;
      return;
    }
    if (verb === 'cat' || verb === 'show' || verb === 'edit' || verb === 'mask' || verb === 'unmask' || verb === 'kill' || verb === 'reset-failed' || verb === 'set-property' || verb === 'isolate' || verb === 'reboot' || verb === 'poweroff') {
      run.unsupported(`systemctl ${verb} is not simulated; status, start, stop, restart, reload, enable, disable, is-active, is-enabled and list-units are.`);
      return;
    }
    if (!MANAGE.has(verb)) {
      fail(run, 'usage', `Unknown command verb '${verb}'.`);
      return;
    }
    const pastTense: Record<string, string> = { start: 'start', stop: 'stop', restart: 'restart', reload: 'reload', enable: 'enable', disable: 'disable', 'try-restart': 'try-restart', 'reload-or-restart': 'reload-or-restart' };
    if (!isRoot(run)) {
      const target = names[0] !== undefined ? unitName(names[0]) : '';
      if (verb === 'enable' || verb === 'disable' || verb === 'daemon-reload') fail(run, 'permission-denied', verb === 'daemon-reload' ? 'Failed to reload daemon: Interactive authentication required.' : `Failed to ${verb} unit: Interactive authentication required.`);
      else fail(run, 'permission-denied', `Failed to ${pastTense[verb]} ${target}: Interactive authentication required.\nSee system logs and 'systemctl status ${target}' for details.`);
      run.note('Managing services needs root: put sudo in front of the same command.');
      return;
    }
    if (verb === 'daemon-reload') return;
    if (names.length === 0) {
      fail(run, 'usage', `Too few arguments.`);
      return;
    }
    let status = 0;
    for (const n of names) {
      const unit = systemdUnit(run, n);
      const full = unitName(n);
      if (!unit) {
        if (verb === 'enable' || verb === 'disable') fail(run, 'no-such-path', `Failed to ${verb} unit: Unit file ${full} does not exist.`);
        else fail(run, 'no-such-path', `Failed to ${verb} ${full}: Unit ${full} ${verb === 'stop' ? 'not loaded' : 'not found'}.`, 5);
        status = verb === 'enable' || verb === 'disable' ? 1 : 5;
        continue;
      }
      if (verb === 'enable' || verb === 'disable') {
        const enable = verb === 'enable';
        const wants = `/etc/systemd/system/multi-user.target.wants/${unit.name}`;
        if (enable && unit.enabled !== 'enabled') run.out(`Created symlink ${wants} → ${unit.unitFile}.\n`);
        if (!enable && unit.enabled === 'enabled') run.out(`Removed "${wants}".\n`);
        const t = setUnitEnabled(run.world, unit.name, enable);
        if (t) apply(run, t, unit);
        if (now) {
          const current = findUnit(run.world.services, unit.name) ?? unit;
          if (enable) {
            if (startOrFail(run, current, false) === 'failed') {
              fail(run, 'usage', `Job for ${unit.name} failed because the control process exited with error code.\nSee "systemctl status ${unit.name}" and "journalctl -xeu ${unit.name}" for details.`);
              status = 1;
            }
          } else {
            const s = stopUnit(run.world, unit.name);
            if (s) apply(run, s, current);
          }
        }
        continue;
      }
      if (verb === 'stop') {
        const s = stopUnit(run.world, unit.name);
        if (s) apply(run, s, unit);
        continue;
      }
      if (verb === 'reload') {
        if (unit.active !== 'active') {
          fail(run, 'usage', `${unit.name} is not active, cannot reload.`);
          status = 1;
          continue;
        }
        const stamp = nowStamp(run);
        const line = (message: string): JournalEntry => ({ time: stamp, host: run.world.identity.host, unit: unit.name, ident: 'systemd', pid: 1, priority: 6, message });
        run.updateWorld((w) => ({ ...w, services: { ...w.services, journal: [...w.services.journal, line(`Reloading ${unit.description}...`), line(`Reloaded ${unit.description}.`)] } }));
        run.emit({ type: 'service-changed', unit: unit.name, active: 'active', enabled: unit.enabled });
        continue;
      }
      if (verb === 'try-restart' && unit.active !== 'active') continue;
      const restart = verb !== 'start';
      if (!restart && unit.active === 'active') continue;
      if (startOrFail(run, unit, restart) === 'failed') {
        fail(run, 'usage', `Job for ${unit.name} failed because the control process exited with error code.\nSee "systemctl status ${unit.name}" and "journalctl -xeu ${unit.name}" for details.`);
        status = 1;
      }
    }
    run.status = status;
  }, ['the pager (output is printed whole, as with --no-pager)', 'mask, edit, cat, show, kill, --user units', 'polkit password prompts: without sudo the request is refused as over SSH']);
}

// ───────────────────────────── journalctl ─────────────────────────────

const PRIORITIES = ['emerg', 'alert', 'crit', 'err', 'warning', 'notice', 'info', 'debug'];

function parsePriority(text: string): number | undefined {
  const t = text.toLowerCase().split('..').pop() ?? '';
  if (/^[0-7]$/.test(t)) return Number(t);
  const i = PRIORITIES.indexOf(t === 'error' ? 'err' : t === 'warn' ? 'warning' : t);
  return i >= 0 ? i : undefined;
}

/** `--since` values: `YYYY-MM-DD [HH:MM[:SS]]`, `HH:MM`, today, yesterday, `N hour(s)|min ago`, `-1h`. */
function parseWhen(run: Run, text: string): string | undefined {
  const t = text.trim().toLowerCase();
  const today = run.world.system.now.date;
  const minus = (mins: number) => {
    const base = stampMinutes(nowStamp(run)) - mins;
    const d = new Date(base * 60000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00`;
  };
  if (t === 'today') return `${today} 00:00:00`;
  if (t === 'yesterday') return `${minus(1440).slice(0, 10)} 00:00:00`;
  if (t === 'now') return nowStamp(run);
  const rel = /^-?(\d+)\s*(h|hour|hours|m|min|minute|minutes|d|day|days)(\s+ago)?$/.exec(t);
  if (rel) {
    const n = Number(rel[1]);
    const unit = rel[2]!.startsWith('h') ? 60 : rel[2]!.startsWith('d') ? 1440 : 1;
    return minus(n * unit);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return `${t} 00:00:00`;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(t)) return `${t}:00`;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(t)) return t;
  if (/^\d{2}:\d{2}(:\d{2})?$/.test(t)) return `${today} ${t.length === 5 ? `${t}:00` : t}`;
  return undefined;
}

function journalctlCommand(): CommandDef {
  return def('journalctl', 'external', (args, run) => {
    const units: string[] = [];
    let lines: number | undefined;
    let follow = false;
    let prio: number | undefined;
    let since: string | undefined;
    let until: string | undefined;
    let boot = false;
    let reverse = false;
    let output = 'short';
    let explain = false;
    const take = (i: number, a: WordToken): [string | undefined, number] => {
      const eq = a.value.indexOf('=');
      if (a.value.startsWith('--') && eq > 0) return [a.value.slice(eq + 1), i];
      if (/^-[unpo]./.test(a.value) && !a.value.startsWith('--')) return [a.value.slice(2), i];
      return [args[i + 1]?.value, i + 1];
    };
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i]!;
      const v = a.value;
      const opt = v.split('=')[0]!;
      if (opt === '-u' || opt === '--unit' || /^-u./.test(v)) {
        const [val, j] = take(i, a);
        i = j;
        if (!val) return fail(run, 'usage', "journalctl: option requires an argument -- 'u'");
        units.push(unitName(val));
      } else if (opt === '-n' || opt === '--lines' || /^-n\d+$/.test(v)) {
        const next = args[i + 1]?.value;
        if (/^-n\d+$/.test(v)) lines = Number(v.slice(2));
        else if (v.includes('=')) lines = Number(v.split('=')[1]);
        else if (next !== undefined && /^\d+$/.test(next)) {
          lines = Number(next);
          i += 1;
        } else lines = 10;
      } else if (v === '-f' || v === '--follow') follow = true;
      else if (opt === '-p' || opt === '--priority' || /^-p./.test(v)) {
        const [val, j] = take(i, a);
        i = j;
        const p = parsePriority(val ?? '');
        if (p === undefined) return fail(run, 'usage', `Failed to parse priority value: ${val ?? ''}`);
        prio = p;
      } else if (opt === '--since' || opt === '-S' || opt === '--until' || opt === '-U') {
        const [val, j] = take(i, a);
        i = j;
        const when = parseWhen(run, val ?? '');
        if (when === undefined) return fail(run, 'usage', `Failed to parse timestamp: ${val ?? ''}`);
        if (opt === '--since' || opt === '-S') since = when;
        else until = when;
      } else if (v === '-b' || v === '--boot' || v === '-b0' || v === '-b' + '0') {
        const next = args[i + 1]?.value;
        if (next !== undefined && /^-?\d+$/.test(next)) {
          i += 1;
          if (next !== '0') return run.unsupported('Earlier boots (journalctl -b -1) are not simulated: only the current boot is kept.');
        }
        boot = true;
      } else if (v === '-r' || v === '--reverse') reverse = true;
      else if (v === '-x' || v === '--catalog') explain = true;
      else if (v === '-e' || v === '--pager-end') lines = lines ?? 1000;
      else if (v === '-xe' || v === '-ex') {
        explain = true;
        lines = lines ?? 1000;
      } else if (v === '-xeu' || v === '-eu') {
        explain = true;
        lines = lines ?? 1000;
        const val = args[i + 1]?.value;
        i += 1;
        if (val) units.push(unitName(val));
      } else if (opt === '-o' || opt === '--output' || /^-o./.test(v)) {
        const [val, j] = take(i, a);
        i = j;
        if (val !== 'short' && val !== 'cat' && val !== 'short-iso') return run.unsupported(`journalctl -o ${val ?? ''}: only short, short-iso and cat are simulated.`);
        output = val;
      } else if (v === '--no-pager' || v === '-q' || v === '--quiet' || v === '--no-hostname') continue;
      else if (v === '--disk-usage') {
        run.out('Archived and active journals take up 24.0M in the file system.\n');
        return;
      } else if (v === '-k' || v === '--dmesg' || v === '--list-boots' || v === '--vacuum-size' || v.startsWith('--vacuum') || v === '-g' || v.startsWith('--grep')) {
        run.unsupported(`journalctl ${v} is not simulated; -u, -n, -f, -p, --since, --until, -b, -r and -o cat are.`);
        return;
      } else if (v.startsWith('-')) {
        return fail(run, 'invalid-option', `journalctl: unrecognized option '${v}'`);
      } else if (/^_SYSTEMD_UNIT=/.test(v)) units.push(v.split('=')[1] ?? '');
      else return fail(run, 'usage', `Failed to add match '${v}': Invalid argument`);
    }
    void explain;
    let entries = run.world.services.journal.filter((e) => units.length === 0 || units.includes(e.unit));
    if (prio !== undefined) entries = entries.filter((e) => e.priority <= prio!);
    const bootStamp = `${run.world.system.bootTime.date} ${run.world.system.bootTime.time}`;
    if (boot) entries = entries.filter((e) => e.time >= bootStamp);
    if (since !== undefined) entries = entries.filter((e) => e.time >= since!);
    if (until !== undefined) entries = entries.filter((e) => e.time <= until!);
    const count = lines ?? (follow ? 10 : undefined);
    if (count !== undefined) entries = entries.slice(Math.max(0, entries.length - count));
    if (reverse) entries = [...entries].reverse();
    const render = (e: JournalEntry) => (output === 'cat' ? e.message : output === 'short-iso' ? formatJournalLine(e).replace(/^\w{3} \d{2} \d{2}:\d{2}:\d{2}/, `${e.time.replace(' ', 'T')}+00:00`) : formatJournalLine(e));
    if (entries.length === 0) run.out('-- No entries --\n');
    else run.out(`${entries.map(render).join('\n')}\n`);
    if (follow) run.keepRunning({ name: 'journalctl', command: `journalctl ${args.map((a) => a.raw).join(' ')}` });
  }, ['the pager (output is printed whole)', 'kernel messages (-k), --grep, earlier boots, JSON output', '-f waits for new lines: simulated time does not pass, so none arrive; Ctrl+C stops it']);
}

// ───────────────────────────── launchctl (macOS) ─────────────────────────────

interface Target {
  readonly domain: string;
  readonly label: string;
}

function parseTarget(text: string | undefined): Target | undefined {
  if (!text) return undefined;
  const m = /^(system|gui\/\d+|user\/\d+)\/(.+)$/.exec(text);
  return m ? { domain: m[1]!, label: m[2]! } : undefined;
}

function domainOf(u: ServiceUnit): string {
  return u.unitFile.includes('/LaunchAgents/') ? 'gui/501' : 'system';
}

function launchdJob(run: Run, t: Target): ServiceUnit | undefined {
  const u = run.world.services.units.find((x) => x.name === t.label && isLaunchdJob(x));
  return u && domainOf(u) === t.domain ? u : undefined;
}

function launchctlCommand(): CommandDef {
  return def('launchctl', 'external', (args, run) => {
    const verb = args[0]?.value;
    const rest = args.slice(1).map((a) => a.value);
    if (verb === undefined || verb === 'help') {
      run.out('Usage: launchctl <subcommand> ... | help [subcommand]\nSubcommands: print, list, kickstart, enable, disable, bootstrap, bootout, blame, ...\n');
      run.note('Only print, list, kickstart, enable and disable are simulated.');
      return;
    }
    if (verb === 'list') {
      const jobs = run.world.services.units.filter(isLaunchdJob).filter((u) => (isRoot(run) ? domainOf(u) === 'system' : domainOf(u) !== 'system'));
      const label = rest[0];
      if (label !== undefined) {
        const u = jobs.find((j) => j.name === label);
        if (!u) return fail(run, 'no-such-path', 'Could not find service "' + label + '" in domain for port', 113);
        run.out(`{\n\t"LimitLoadToSessionType" = "${domainOf(u) === 'system' ? 'System' : 'Aqua'}";\n\t"Label" = "${u.name}";\n\t"OnDemand" = false;\n\t"LastExitStatus" = ${u.active === 'failed' ? 256 : 0};\n${u.mainPid !== null ? `\t"PID" = ${u.mainPid};\n` : ''}\t"Program" = "${u.exec.split(' ')[0]}";\n};\n`);
        return;
      }
      run.out(`PID\tStatus\tLabel\n${jobs.map((u) => `${u.mainPid ?? '-'}\t${u.active === 'failed' ? 1 : 0}\t${u.name}`).join('\n')}\n`);
      run.note(isRoot(run) ? 'launchctl list as root shows system daemons only.' : 'Without sudo, launchctl list shows your own agents (gui domain); system daemons need sudo.');
      return;
    }
    if (verb === 'load' || verb === 'unload' || verb === 'start' || verb === 'stop') {
      run.unsupported(`launchctl ${verb} is the legacy syntax and is not simulated; use print, kickstart, enable or disable with a domain/label target.`);
      return;
    }
    if (verb === 'bootstrap' || verb === 'bootout' || verb === 'blame' || verb === 'kill' || verb === 'print-disabled') {
      run.unsupported(`launchctl ${verb} is not simulated; print, list, kickstart, enable and disable are.`);
      return;
    }
    if (verb !== 'print' && verb !== 'kickstart' && verb !== 'enable' && verb !== 'disable') {
      fail(run, 'usage', `Unrecognized subcommand: ${verb}\nUsage: launchctl <subcommand> ... | help [subcommand]`, 1);
      return;
    }
    const flags = rest.filter((r) => r.startsWith('-'));
    const targetText = rest.find((r) => !r.startsWith('-'));
    const target = parseTarget(targetText);
    if (!target) {
      if (targetText !== undefined && /^[a-z0-9-]+\.[a-z0-9.-]+$/i.test(targetText)) fail(run, 'usage', `Unrecognized target specifier. Use a domain prefix such as system/${targetText} or gui/501/${targetText}.`, 1);
      else fail(run, 'usage', `Usage: launchctl ${verb} ${verb === 'kickstart' ? '[-k] [-p] ' : ''}<service-target>`, 64);
      return;
    }
    const job = launchdJob(run, target);
    const needRoot = target.domain === 'system' && verb !== 'print';
    if (needRoot && !isRoot(run)) {
      fail(run, 'permission-denied', verb === 'kickstart' ? `Could not kickstart service "${target.label}": 1: Operation not permitted` : `Could not ${verb} service: 1: Operation not permitted`, verb === 'kickstart' ? 1 : 1);
      run.note('Changing a system daemon needs root: put sudo in front of the same command.');
      return;
    }
    if (!job) {
      fail(run, 'no-such-path', `Could not find service "${target.label}" in domain for ${target.domain === 'system' ? 'system' : 'user gui: 501'}`, 113);
      return;
    }
    if (verb === 'print') {
      const state = job.active === 'active' ? 'running' : 'not running';
      const lines = [
        `${target.domain}/${job.name} = {`,
        `\tactive count = ${job.active === 'active' ? 1 : 0}`,
        `\tpath = ${job.unitFile}`,
        `\ttype = ${target.domain === 'system' ? 'LaunchDaemon' : 'LaunchAgent'}`,
        `\tstate = ${state}`,
        '',
        `\tprogram = ${job.exec.split(' ')[0]}`,
        `\targuments = {`,
        ...job.exec.split(' ').map((p) => `\t\t${p}`),
        `\t}`,
        '',
        `\tdomain = ${target.domain}`,
        ...(job.mainPid !== null ? [`\tpid = ${job.mainPid}`] : []),
        `\tlast exit code = ${job.active === 'failed' ? '1' : '(never exited)'}`,
        `\tenabled = ${job.enabled === 'enabled' ? 'true' : 'false'}`,
        '}',
      ];
      run.out(`${lines.join('\n')}\n`);
      return;
    }
    if (verb === 'enable' || verb === 'disable') {
      const t = setUnitEnabled(run.world, job.name, verb === 'enable');
      if (t) apply(run, t, job);
      return;
    }
    // kickstart: start if not running; -k kills a running instance first (a restart).
    const kill = flags.some((f) => f.includes('k'));
    if (job.enabled !== 'enabled' && job.active !== 'active') {
      fail(run, 'usage', `Could not kickstart service "${job.name}": 119: Service is disabled`, 119);
      return;
    }
    if (job.active === 'active' && !kill) return;
    const result = startOrFail(run, job, job.active === 'active');
    if (result === 'failed') fail(run, 'usage', `The service ${job.name} exited with an error; see log show --predicate 'process == "${(job.exec.split(' ')[0] ?? '').split('/').pop()}"'.`);
    const after = findUnit(run.world.services, job.name);
    if (flags.some((f) => f.includes('p')) && after?.mainPid !== null && after?.mainPid !== undefined) run.out(`${after.mainPid}\n`);
  }, ['bootstrap/bootout, legacy load/unload, blame, print-disabled', 'output of print is shortened to its main fields']);
}

// ───────────────────────────── log (macOS unified log) ─────────────────────────────

interface Predicate {
  readonly test: (e: JournalEntry) => boolean;
  readonly text: string;
}

function parsePredicate(text: string): Predicate | undefined {
  const clauses = text.split(/\s+(?:AND|&&)\s+/i);
  const tests: ((e: JournalEntry) => boolean)[] = [];
  for (const c of clauses) {
    const m = /^\s*(process|eventMessage|messageType|senderImagePath|subsystem)\s*(==|CONTAINS\[c\]|CONTAINS|BEGINSWITH)\s*"?([^"]*)"?\s*$/i.exec(c);
    if (!m) return undefined;
    const field = m[1]!.toLowerCase();
    const op = m[2]!.toLowerCase();
    const value = m[3]!;
    const cmp = (s: string) => (op === '==' ? s === value : op.startsWith('contains[c]') ? s.toLowerCase().includes(value.toLowerCase()) : op === 'contains' ? s.includes(value) : s.startsWith(value));
    if (field === 'process') tests.push((e) => cmp(e.ident));
    else if (field === 'eventmessage') tests.push((e) => cmp(e.message));
    else if (field === 'messagetype') tests.push((e) => cmp(e.priority <= 3 ? 'error' : e.priority === 4 ? 'fault' : 'default'));
    else return undefined;
  }
  return { test: (e) => tests.every((t) => t(e)), text };
}

function logCommand(): CommandDef {
  return def('log', 'external', (args, run) => {
    const verb = args[0]?.value;
    if (verb !== 'show' && verb !== 'stream') {
      if (verb === undefined) fail(run, 'usage', 'usage:\n    log <command>\n\nglobal options:\n    -?, --help\n    -q, --quiet\n    -v, --verbose\n\ncommands:\n    collect         gather system logs into a log archive\n    config          view/change logging system settings\n    erase           delete system logging data\n    show            view/search system logs\n    stream          watch live system logs\n    stats           show system logging statistics', 64);
      else run.unsupported(`log ${verb} is not simulated; log show and log stream are.`);
      return;
    }
    let predicate: Predicate | undefined;
    let since: string | undefined;
    let style = 'default';
    let errorsOnly = false;
    for (let i = 1; i < args.length; i += 1) {
      const v = args[i]!.value;
      if (v === '--predicate') {
        const text = args[i + 1]?.value ?? '';
        i += 1;
        predicate = parsePredicate(text);
        if (!predicate) {
          run.unsupported(`log --predicate ${text}: only process, eventMessage and messageType comparisons (==, CONTAINS, BEGINSWITH, joined by AND) are simulated.`);
          return;
        }
      } else if (v === '--last' && verb === 'show') {
        const text = args[i + 1]?.value ?? '';
        i += 1;
        const m = /^(\d+)([smhd])$/.exec(text);
        if (!m) return fail(run, 'usage', `log: Invalid value for --last: ${text}`, 64);
        const mins = Number(m[1]) * (m[2] === 'd' ? 1440 : m[2] === 'h' ? 60 : m[2] === 'm' ? 1 : 1 / 60);
        since = parseWhen(run, `${Math.max(1, Math.round(mins))} min ago`);
      } else if (v === '--start' && verb === 'show') {
        since = parseWhen(run, args[i + 1]?.value ?? '');
        i += 1;
        if (since === undefined) return fail(run, 'usage', `log: Invalid value for --start: ${args[i]?.value ?? ''}`, 64);
      } else if (v === '--style') {
        style = args[i + 1]?.value ?? 'default';
        i += 1;
      } else if (v === '--info' || v === '--debug' || v === '--no-pager') continue;
      else if (v === '--level' && verb === 'stream') i += 1;
      else if (v === '--process') {
        const name = args[i + 1]?.value ?? '';
        i += 1;
        predicate = { test: (e) => e.ident === name, text: `process == "${name}"` };
      } else if (v === '--type' && args[i + 1]?.value === 'error') {
        errorsOnly = true;
        i += 1;
      } else return fail(run, 'invalid-option', `log: unknown option: ${v.replace(/^-+/, '')}`, 64);
    }
    if (verb === 'stream') {
      if (predicate) run.out(`Filtering the log data using "${predicate.text}"\n`);
      run.out('Timestamp                       Thread     Type        Activity             PID    TTL  \n');
      run.keepRunning({ name: 'log', command: `log ${args.map((a) => a.raw).join(' ')}` });
      return;
    }
    let entries = run.world.services.journal.filter((e) => (predicate ? predicate.test(e) : true) && (!errorsOnly || e.priority <= 3));
    if (since !== undefined) entries = entries.filter((e) => e.time >= since!);
    const kind = (e: JournalEntry) => (e.priority <= 3 ? 'Error' : 'Default');
    const lines: string[] = [];
    if (predicate) lines.push(`Filtering the log data using "${predicate.text}"`);
    lines.push('Skipping info and debug messages, pass --info and/or --debug to include.');
    if (style === 'compact') {
      lines.push('Timestamp               Ty Process[PID:TID]');
      for (const e of entries) lines.push(`${e.time}.000 ${kind(e) === 'Error' ? 'E ' : 'Df'} ${e.ident}[${e.pid ?? 0}:${(e.pid ?? 0) + 101}] ${e.message}`);
    } else if (style === 'syslog') {
      lines.push('Timestamp                       (process)[PID]');
      for (const e of entries) lines.push(`${e.time}.000000+0000  localhost ${e.ident}[${e.pid ?? 0}]: ${e.message}`);
    } else {
      lines.push('Timestamp                       Thread     Type        Activity             PID    TTL  ');
      for (const e of entries) {
        const p = parseStamp(e.time);
        void p;
        lines.push(`${e.time}.000000+0000 0x${((e.pid ?? 1) * 7).toString(16).padEnd(8)} ${kind(e).padEnd(11)} 0x0                  ${String(e.pid ?? 0).padEnd(6)} 0    ${e.ident}: ${e.message}`);
      }
    }
    lines.push('--------------------------------------------------------------------------------------------------------------------');
    const errors = entries.filter((e) => e.priority <= 3).length;
    lines.push(`Log      - Default: ${String(entries.length - errors).padStart(10)}, Info: ${'0'.padStart(16)}, Debug: ${'0'.padStart(12)}, Error: ${String(errors).padStart(10)}, Fault: ${'0'.padStart(10)}`);
    lines.push(`Activity - Create: ${'0'.padStart(11)}, Transition: ${'0'.padStart(10)}, Actions: ${'0'.padStart(10)}`);
    run.out(`${lines.join('\n')}\n`);
  }, ['the unified log holds the same fictional entries as the Linux journal', 'subsystem and category predicates, --archive, log collect / config / erase', 'log stream waits for new lines: none arrive; Ctrl+C stops it']);
}

export function servicesPosix(f: Flavor): Record<string, CommandDef> {
  if (f.userland === 'gnu') return { systemctl: systemctlCommand(), journalctl: journalctlCommand() };
  return { launchctl: launchctlCommand(), log: logCommand() };
}
