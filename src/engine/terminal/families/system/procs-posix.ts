/**
 * System family, POSIX processes: ps (plain, aux, -ef, -p, -u, -o, GNU --sort), pgrep / pkill (-l -a
 * -f -x -i -u -c, signals), kill (TERM, -9, -s, -l, %job), killall, top (one deterministic frame; `q`
 * quits and `k` kills, answered on the next line; GNU -b -n 1 and BSD -l 1 print once), htop (only when
 * installed), nohup (nohup.out, `&`, scripts). Signals go through `signalProcess`, so TERM lets a
 * program remove its lock file while KILL leaves it stale.
 */
import type { Run } from '../../exec.ts';
import { plainWord } from '../../parser.ts';
import type { CommandDef } from '../../profiles/profile.ts';
import type { WordToken } from '../../types.ts';
import { lookup, putFile } from '../../vfs.ts';
import { matchProcesses, parseSignal, processesByCpu, processesByMem, resolveJobSpec, signalProcess, type SignalName } from '../../world/procs.ts';
import type { Process, ServiceUnit } from '../../world/types.ts';
import { uptime } from '../../world/system.ts';
import { cpuSeconds, def, fail, gnu, gnuTime, procList, shortTime, siblingStages, vszKb, type Flavor } from './shared.ts';

// ───────────────────────────── signals ─────────────────────────────

const GNU_SIGNALS = ['HUP', 'INT', 'QUIT', 'ILL', 'TRAP', 'ABRT', 'BUS', 'FPE', 'KILL', 'USR1', 'SEGV', 'USR2', 'PIPE', 'ALRM', 'TERM', 'STKFLT', 'CHLD', 'CONT', 'STOP', 'TSTP', 'TTIN', 'TTOU', 'URG', 'XCPU', 'XFSZ', 'VTALRM', 'PROF', 'WINCH', 'IO', 'PWR', 'SYS'];
const BSD_SIGNALS = ['HUP', 'INT', 'QUIT', 'ILL', 'TRAP', 'ABRT', 'EMT', 'FPE', 'KILL', 'BUS', 'SEGV', 'SYS', 'PIPE', 'ALRM', 'TERM', 'URG', 'STOP', 'TSTP', 'CONT', 'CHLD', 'TTIN', 'TTOU', 'IO', 'XCPU', 'XFSZ', 'VTALRM', 'PROF', 'WINCH', 'INFO', 'USR1', 'USR2'];

function knownSignal(f: Flavor, text: string): string | undefined {
  const t = text.replace(/^-/, '').toUpperCase().replace(/^SIG/, '');
  const list = gnu(f) ? GNU_SIGNALS : BSD_SIGNALS;
  if (/^\d+$/.test(t)) return list[Number(t) - 1];
  return list.includes(t) ? t : undefined;
}

/** After a service's main process ends, its unit is no longer running. */
function unitAfterExit(run: Run, pid: number, signal: SignalName): void {
  const unit = run.world.services.units.find((u) => u.mainPid === pid);
  if (!unit) return;
  const next: ServiceUnit = signal === 'KILL' ? { ...unit, active: 'failed', sub: 'failed', mainPid: null } : { ...unit, active: 'inactive', sub: 'dead', mainPid: null };
  run.updateWorld((w) => ({
    ...w,
    services: { ...w.services, units: w.services.units.map((u) => (u.name === unit.name ? next : u)) },
    procs: { ...w.procs, processes: w.procs.processes.filter((p) => p.unit !== unit.name) },
  }));
  run.emit({ type: 'service-changed', unit: unit.name, active: next.active, enabled: next.enabled });
}

export type SignalOutcome = 'ok' | 'no-such-process' | 'not-permitted';

/** Deliver a signal as the effective user, apply the world change and emit its events. */
export function deliver(run: Run, pid: number, signal: SignalName): SignalOutcome {
  const result = signalProcess(run.world.procs, run.vfs, pid, signal, run.world.identity.user);
  if (result.outcome === 'no-such-process') return 'no-such-process';
  if (result.outcome === 'not-permitted') {
    run.emit({ type: 'process-signal', pid, signal, outcome: 'not-permitted' });
    return 'not-permitted';
  }
  run.updateWorld((w) => ({ ...w, procs: result.procs }));
  run.vfs = result.vfs;
  for (const e of result.events) run.emit(e);
  if (result.outcome === 'terminated' || result.outcome === 'killed') unitAfterExit(run, pid, signal);
  return 'ok';
}

// ───────────────────────────── kill / killall ─────────────────────────────

function killCommand(f: Flavor): CommandDef {
  const bash = f.shell === 'bash';
  return def('kill', 'builtin', (args, run) => {
    let signal: string = 'TERM';
    const targets: WordToken[] = [];
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i]!;
      const v = a.value;
      if (targets.length === 0 && !a.quoted && v === '-l') {
        const n = args[i + 1]?.value;
        if (n !== undefined) {
          const name = knownSignal(f, n);
          run.out(`${/^\d+$/.test(n) ? name ?? '' : String((gnu(f) ? GNU_SIGNALS : BSD_SIGNALS).indexOf(n.toUpperCase().replace(/^SIG/, '')) + 1)}\n`);
          return;
        }
        if (bash) {
          const rows: string[] = [];
          const cells = GNU_SIGNALS.map((s, k) => `${String(k + 1).padStart(2)}) SIG${s}`);
          for (let r = 0; r < cells.length; r += 5) rows.push(cells.slice(r, r + 5).join('\t'));
          run.out(`${rows.join('\n')}\n`);
          run.note('The real list goes on with the real-time signals SIGRTMIN … SIGRTMAX (34–64).');
        } else run.out(`${BSD_SIGNALS.join(' ')}\n`);
        return;
      }
      if (targets.length === 0 && !a.quoted && v === '-s') {
        signal = args[i + 1]?.value ?? '';
        i += 1;
        const known = knownSignal(f, signal);
        if (!known) return badSignal(run, bash, signal);
        signal = known;
        continue;
      }
      if (targets.length === 0 && !a.quoted && /^-[A-Za-z0-9]+$/.test(v)) {
        const known = knownSignal(f, v);
        if (!known) return badSignal(run, bash, v.slice(1));
        signal = known;
        continue;
      }
      targets.push(a);
    }
    if (targets.length === 0) {
      if (bash) fail(run, 'usage', 'kill: usage: kill [-s sigspec | -n signum | -sigspec] pid | jobspec ... or kill -l [sigspec]', 2);
      else fail(run, 'usage', 'kill: not enough arguments');
      return;
    }
    const sig = parseSignal(signal, !gnu(f));
    if (!sig) {
      run.unsupported(`kill -${signal} is not simulated; TERM, KILL, INT, HUP, STOP, CONT and TSTP are.`);
      return;
    }
    for (const t of targets) {
      let pid: number;
      if (t.value.startsWith('%')) {
        const job = resolveJobSpec(run.world.procs, t.value);
        if (!job) {
          fail(run, 'no-such-process', bash ? `bash: kill: ${t.value}: no such job` : `kill: no such job: ${t.value.slice(1)}`);
          continue;
        }
        pid = job.pid;
      } else if (/^-?\d+$/.test(t.value)) pid = Number(t.value);
      else {
        fail(run, 'usage', bash ? `bash: kill: ${t.value}: arguments must be process or job IDs` : `kill: illegal pid: ${t.value}`);
        continue;
      }
      const outcome = deliver(run, pid, sig);
      if (outcome === 'no-such-process') fail(run, 'no-such-process', bash ? `bash: kill: (${pid}) - No such process` : `kill: kill ${pid} failed: no such process`);
      else if (outcome === 'not-permitted') fail(run, 'permission-denied', bash ? `bash: kill: (${pid}) - Operation not permitted` : `kill: kill ${pid} failed: operation not permitted`);
    }
  }, ['real-time signals and QUIT/USR1/USR2 delivery (listed by kill -l, not delivered)', 'process groups (negative pids)']);
}

function badSignal(run: Run, bash: boolean, text: string): void {
  if (bash) fail(run, 'usage', `bash: kill: ${text}: invalid signal specification`);
  else fail(run, 'usage', `kill: unknown signal: SIG${text.toUpperCase().replace(/^SIG/, '')}\nkill: type kill -l for a list of signals`);
}

function killallCommand(f: Flavor): CommandDef {
  return def('killall', 'external', (args, run) => {
    let signal: SignalName = 'TERM';
    const names: string[] = [];
    for (let i = 0; i < args.length; i += 1) {
      const v = args[i]!.value;
      if (v === '-s' || v === '--signal') {
        const s = parseSignal(args[i + 1]?.value ?? '', !gnu(f));
        if (!s) return fail(run, 'usage', `killall: unknown signal; killall -l lists signals.`);
        signal = s;
        i += 1;
      } else if (/^-[A-Z0-9]+$/i.test(v) && v !== '-v' && v !== '-i') {
        const s = parseSignal(v, !gnu(f));
        if (!s) return fail(run, 'usage', gnu(f) ? `killall: unknown signal; killall -l lists signals.` : `killall: unknown signal ${v.slice(1)}; valid signals:\n${BSD_SIGNALS.join(' ')}`);
        signal = s;
      } else if (!v.startsWith('-')) names.push(v);
    }
    if (names.length === 0) {
      fail(run, 'usage', gnu(f) ? 'Usage: killall [OPTION]... [--] NAME...\n       killall -l, --list\n       killall -V, --version' : 'usage: killall [-delmsvqz] [-help] [-I] [-u user] [-t tty] [-c cmd] [-SIGNAL] [cmd]...');
      return;
    }
    let anyMatch = false;
    for (const name of names) {
      const matches = run.world.procs.processes.filter((p) => p.name === name && (gnu(f) || p.user === run.world.identity.user || run.world.identity.user === 'root'));
      if (matches.length === 0) {
        if (gnu(f)) fail(run, 'no-such-process', `${name}: no process found`);
        continue;
      }
      anyMatch = true;
      for (const p of matches) {
        const outcome = deliver(run, p.pid, signal);
        if (outcome === 'not-permitted') fail(run, 'permission-denied', gnu(f) ? `${name}(${p.pid}): Operation not permitted` : `killall: kill ${p.pid}: Operation not permitted`);
      }
    }
    if (!anyMatch && !gnu(f)) fail(run, 'no-such-process', 'No matching processes belonging to you were found');
    if (!anyMatch) run.status = 1;
  }, ['-i interactive, -w wait, -o/-y age filters']);
}

// ───────────────────────────── pgrep / pkill ─────────────────────────────

interface MatchOpts {
  long: boolean;
  full: boolean;
  exact: boolean;
  icase: boolean;
  count: boolean;
  newest: boolean;
  oldest: boolean;
  user: string | undefined;
  echo: boolean;
  signal: SignalName;
}

const GNU_PGREP_USAGE = '\nUsage:\n pgrep [options] <pattern>';
const BSD_PGREP_USAGE = 'usage: pgrep [-Lfilnoqvx] [-d delim] [-F pidfile] [-G gid]\n             [-P ppid] [-U uid] [-g pgrp] [-t tty] [-u euid] pattern ...';

function parseMatch(f: Flavor, util: 'pgrep' | 'pkill', args: readonly WordToken[], run: Run): { opts: MatchOpts; pattern: string } | undefined {
  const opts: MatchOpts = { long: false, full: false, exact: false, icase: false, count: false, newest: false, oldest: false, user: undefined, echo: false, signal: 'TERM' };
  let pattern: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!;
    const v = a.value;
    if (a.quoted || !v.startsWith('-') || pattern !== undefined) {
      if (pattern === undefined) pattern = v;
      continue;
    }
    if (v === '-u' || v === '-U') {
      opts.user = args[i + 1]?.value;
      i += 1;
      continue;
    }
    if (gnu(f) && v.startsWith('--signal')) {
      const s = parseSignal(v.includes('=') ? v.slice(9) : args[++i]?.value ?? '');
      if (!s) return void fail(run, 'usage', `${util}: Unknown signal "${v}".`, 2);
      opts.signal = s;
      continue;
    }
    if (util === 'pkill') {
      const s = parseSignal(v, !gnu(f));
      if (s && !/^-[lafxicnoe]+$/.test(v)) {
        opts.signal = s;
        continue;
      }
    }
    for (const c of v.slice(1)) {
      if (c === 'l' && (util === 'pgrep' || !gnu(f))) opts.long = true;
      else if (c === 'a' && util === 'pgrep') continue; // GNU: show the full command line; BSD: also match ancestors
      else if (c === 'f') opts.full = true;
      else if (c === 'x') opts.exact = true;
      else if (c === 'i') opts.icase = true;
      else if (c === 'c' && gnu(f)) opts.count = true;
      else if (c === 'n') opts.newest = true;
      else if (c === 'o') opts.oldest = true;
      else if (c === 'e' && util === 'pkill' && gnu(f)) opts.echo = true;
      else {
        if (gnu(f)) fail(run, 'invalid-option', `${util}: invalid option -- '${c}'${GNU_PGREP_USAGE.replace('pgrep', util)}`, 2);
        else fail(run, 'invalid-option', `${util}: illegal option -- ${c}\n${BSD_PGREP_USAGE.replace(/pgrep/g, util)}`, 2);
        return undefined;
      }
    }
  }
  if (pattern === undefined) {
    if (gnu(f)) fail(run, 'usage', `${util}: no matching criteria specified\nTry \`${util} --help' for more information.`, 2);
    else fail(run, 'usage', BSD_PGREP_USAGE.replace(/pgrep/g, util), 2);
    return undefined;
  }
  return { opts, pattern };
}

function matching(run: Run, opts: MatchOpts, pattern: string, util: string): Process[] | undefined {
  let re: RegExp;
  try {
    re = new RegExp(pattern, opts.icase ? 'i' : '');
  } catch {
    fail(run, 'usage', `${util}: invalid regular expression`, 2);
    return undefined;
  }
  let found = matchProcesses(run.world.procs, re, { fullCommand: opts.full, exact: opts.exact, ...(opts.user !== undefined ? { user: opts.user } : {}) });
  if (opts.newest && found.length > 0) found = [found[found.length - 1]!];
  if (opts.oldest && found.length > 0) found = [found[0]!];
  return found;
}

function pgrepCommand(f: Flavor): CommandDef {
  return def('pgrep', 'external', (args, run) => {
    const parsed = parseMatch(f, 'pgrep', args, run);
    if (!parsed) return;
    const { opts, pattern } = parsed;
    const fullDisplay = gnu(f) && args.some((a) => !a.quoted && /^-[a-z]*a/.test(a.value));
    const found = matching(run, opts, pattern, 'pgrep');
    if (!found) return;
    if (opts.count) run.out(`${found.length}\n`);
    else if (found.length > 0) {
      run.out(
        found
          .map((p) => (fullDisplay ? `${p.pid} ${p.command}` : opts.long ? `${p.pid} ${!gnu(f) && opts.full ? p.command : p.name}` : String(p.pid)))
          .join('\n') + '\n',
      );
    }
    if (found.length === 0) run.status = 1;
  }, ['-d delimiter, -P parent, -t tty, -g group filters', 'the pattern is matched with JavaScript regular expressions (ERE-like)']);
}

function pkillCommand(f: Flavor): CommandDef {
  return def('pkill', 'external', (args, run) => {
    const parsed = parseMatch(f, 'pkill', args, run);
    if (!parsed) return;
    const { opts, pattern } = parsed;
    const found = matching(run, opts, pattern, 'pkill');
    if (!found) return;
    if (found.length === 0) {
      run.status = 1;
      return;
    }
    for (const p of found) {
      const outcome = deliver(run, p.pid, opts.signal);
      if (outcome === 'not-permitted') {
        run.err(gnu(f) ? `pkill: killing pid ${p.pid} failed: Operation not permitted\n` : `pkill: signalling pid ${p.pid}: Operation not permitted\n`);
        run.error('permission-denied', `pkill: ${p.pid}: operation not permitted`);
      } else if (opts.echo && outcome === 'ok') run.out(`${p.name} killed (pid ${p.pid})\n`);
    }
    if (opts.long && !gnu(f)) run.out(found.map((p) => `${p.pid} ${p.name}`).join('\n') + '\n');
  }, ['-d, -P, -t, -g filters']);
}

// ───────────────────────────── ps ─────────────────────────────

function ttyName(f: Flavor, tty: string): string {
  if (gnu(f)) return tty;
  if (tty === '?') return '??';
  const m = /^pts\/(\d+)$/.exec(tty);
  return m ? `ttys${String(m[1]).padStart(3, '0')}` : tty;
}

function stat(p: Process): string {
  const leader = p.pid === 1 || p.ppid === 1 || p.ppid === 0 || p.tty.startsWith('pts');
  return `${p.state}${leader && p.state !== 'R' ? 's' : ''}`;
}

function bsdStart(start: string): string {
  const [h = 0, m = 0] = start.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')}${h >= 12 ? 'PM' : 'AM'}`;
}

function bsdTime(p: Process): string {
  const s = cpuSeconds(p);
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
}

/** The processes ps sees: the table plus ps itself and the other stages of its pipeline. */
function psView(run: Run, f: Flavor, argvText: string): Process[] {
  const user = run.world.identity.user;
  const now = run.world.system.now.time.slice(0, 5);
  const shellTty = run.world.procs.processes.find((p) => p.pid === run.world.procs.shellPid)?.tty ?? 'pts/0';
  const extra: Process[] = [];
  let pid = run.world.procs.nextPid;
  const self: Process = { pid, ppid: run.world.procs.shellPid, user, name: 'ps', command: `ps${argvText ? ` ${argvText}` : ''}`, cpu: 0, mem: 0.0, rssKb: 4096, state: 'R', start: now, tty: shellTty, handlesTerm: true };
  extra.push(self);
  for (const stage of siblingStages(run, 'ps')) {
    pid += 1;
    const name = stage.split(/\s+/)[0] ?? stage;
    extra.push({ pid, ppid: run.world.procs.shellPid, user, name, command: stage.replace(/(['"])(.*?)\1/g, '$2'), cpu: 0, mem: 0.0, rssKb: 2048, state: 'S', start: now, tty: shellTty, handlesTerm: true });
  }
  void f;
  return [...procList(run), ...extra];
}

type Field = 'pid' | 'ppid' | 'user' | 'comm' | 'args' | '%cpu' | '%mem' | 'stat' | 'tty' | 'time' | 'rss' | 'vsz' | 'start';

const FIELD_ALIASES: Readonly<Record<string, Field>> = {
  pid: 'pid', ppid: 'ppid', user: 'user', uname: 'user', comm: 'comm', ucomm: 'comm', args: 'args', command: 'args', cmd: 'args', '%cpu': '%cpu', pcpu: '%cpu', '%mem': '%mem', pmem: '%mem', stat: 'stat', state: 'stat', tty: 'tty', time: 'time', rss: 'rss', vsz: 'vsz', start: 'start', lstart: 'start',
};

function header(f: Flavor, field: Field): string {
  switch (field) {
    case 'pid': return 'PID';
    case 'ppid': return 'PPID';
    case 'user': return 'USER';
    case 'comm': return gnu(f) ? 'COMMAND' : 'COMM';
    case 'args': return gnu(f) ? 'COMMAND' : 'ARGS';
    case '%cpu': return '%CPU';
    case '%mem': return '%MEM';
    case 'stat': return gnu(f) ? 'STAT' : 'STAT';
    case 'tty': return gnu(f) ? 'TT' : 'TTY';
    case 'time': return 'TIME';
    case 'rss': return 'RSS';
    case 'vsz': return 'VSZ';
    case 'start': return 'STARTED';
  }
}

function cell(f: Flavor, p: Process, field: Field): string {
  switch (field) {
    case 'pid': return String(p.pid);
    case 'ppid': return String(p.ppid);
    case 'user': return p.user;
    case 'comm': return p.name;
    case 'args': return p.command;
    case '%cpu': return p.cpu.toFixed(1);
    case '%mem': return p.mem.toFixed(1);
    case 'stat': return stat(p);
    case 'tty': return ttyName(f, p.tty);
    case 'time': return gnu(f) ? gnuTime(p) : bsdTime(p);
    case 'rss': return String(p.rssKb);
    case 'vsz': return String(vszKb(p));
    case 'start': return gnu(f) ? p.start : bsdStart(p.start);
  }
}

const RIGHT: ReadonlySet<Field> = new Set(['pid', 'ppid', '%cpu', '%mem', 'rss', 'vsz', 'time']);

function renderFields(f: Flavor, rows: readonly Process[], fields: readonly Field[]): string {
  const table = [fields.map((x) => header(f, x)), ...rows.map((p) => fields.map((x) => cell(f, p, x)))];
  const widths = fields.map((_, i) => Math.max(...table.map((r) => (r[i] ?? '').length)));
  return table.map((r) => r.map((c, i) => (RIGHT.has(fields[i]!) ? c.padStart(widths[i] ?? 0) : i === r.length - 1 ? c : c.padEnd(widths[i] ?? 0))).join(' ').trimEnd()).join('\n') + '\n';
}

const BSD_PS_USAGE = 'usage: ps [-AaCcEefhjlMmrSTvwXx] [-O fmt | -o fmt] [-G gid[,gid...]]\n          [-g grp[,grp...]] [-u [uid,uid...]]\n          [-p pid[,pid...]] [-t tty[,tty...]] [-U user[,user...]]\n       ps [-L]';

function psCommand(f: Flavor): CommandDef {
  return def('ps', 'external', (typed, run) => {
    let args = typed;
    let mode: 'tty' | 'aux' | 'ef' = 'tty';
    let pids: number[] | null = null;
    let user: string | null = null;
    let fields: Field[] | null = null;
    let sort: { field: Field; desc: boolean } | null = null;
    // Grouped selection letters before -o: `-eo pid,comm` (GNU), `-axo pid,comm` (BSD).
    const expanded: string[] = [];
    for (const a of args) {
      const m = /^-([AaeEx]+)([oO])$/.exec(a.value);
      if (m && !a.quoted) {
        const sel = m[1] ?? '';
        if (/[Ae]/.test(sel)) expanded.push('-e');
        else if (sel.includes('a') && sel.includes('x')) expanded.push(gnu(f) ? '-e' : '-A');
        else if (sel.includes('x')) expanded.push('x');
        expanded.push(`-${m[2] ?? 'o'}`);
      } else expanded.push(a.value);
    }
    args = expanded.map((v) => plainWord(v));
    for (let i = 0; i < args.length; i += 1) {
      const v = args[i]!.value;
      if (/^a?u?x$|^aux$|^axu$|^uax$/.test(v) && !v.startsWith('-')) {
        mode = 'aux';
        continue;
      }
      if (v === '-ef' || v === '-e' || v === '-A' || v === '-eF' || v === '-ely' || (v === '-aux' && !gnu(f))) {
        mode = v === '-aux' ? 'aux' : 'ef';
        continue;
      }
      if (v === '-p' || v === '--pid' || v === 'p') {
        pids = (args[i + 1]?.value ?? '').split(',').map(Number).filter((n) => !Number.isNaN(n));
        i += 1;
        continue;
      }
      if (v === '-u' || v === '-U' || v === '--user') {
        user = args[i + 1]?.value ?? null;
        i += 1;
        continue;
      }
      if (v === '-o' || v === '-O' || v === 'o') {
        const list = (args[i + 1]?.value ?? '').split(',').map((s) => s.trim().toLowerCase().replace(/=.*$/, ''));
        const mapped = list.map((s) => FIELD_ALIASES[s]);
        if (mapped.some((m) => m === undefined)) {
          run.unsupported(`ps -o ${args[i + 1]?.value}: only pid, ppid, user, comm, args, %cpu, %mem, stat, tty, time, rss, vsz and start are simulated.`);
          return;
        }
        fields = mapped as Field[];
        i += 1;
        continue;
      }
      if (v.startsWith('--sort')) {
        if (!gnu(f)) {
          fail(run, 'invalid-option', `ps: illegal option -- -\n${BSD_PS_USAGE}`);
          return;
        }
        const spec = v.includes('=') ? v.slice(7) : args[++i]?.value ?? '';
        const desc = spec.startsWith('-');
        const field = FIELD_ALIASES[spec.replace(/^[-+]/, '').toLowerCase()];
        if (!field) {
          run.unsupported(`ps --sort ${spec}: sort keys other than pid, %cpu, %mem, rss, user and comm are not simulated.`);
          return;
        }
        sort = { field, desc };
        continue;
      }
      if (v === '-m' && !gnu(f)) {
        sort = { field: 'rss', desc: true };
        continue;
      }
      if (v === '-r' && !gnu(f)) {
        sort = { field: '%cpu', desc: true };
        continue;
      }
      if (gnu(f)) fail(run, 'invalid-option', `error: unsupported option (BSD syntax)\n\nUsage:\n ps [options]\n\n Try 'ps --help <simple|list|output|threads|misc|all>'\n  or 'ps --help <s|l|o|t|m|a>'\n for additional help text.\n\nFor more details see ps(1).`);
      else fail(run, 'invalid-option', `ps: illegal option -- ${v.replace(/^-/, '').slice(0, 1)}\n${BSD_PS_USAGE}`);
      return;
    }
    const argvText = args.map((a) => a.value).join(' ');
    let rows = psView(run, f, argvText);
    const shellTty = run.world.procs.processes.find((p) => p.pid === run.world.procs.shellPid)?.tty ?? 'pts/0';
    if (pids) rows = rows.filter((p) => pids?.includes(p.pid));
    else if (user) rows = rows.filter((p) => p.user === user);
    else if (mode === 'tty') rows = rows.filter((p) => p.tty === shellTty);
    if (sort) {
      const s = sort;
      const key = (p: Process): number | string => (s.field === '%cpu' ? p.cpu : s.field === '%mem' ? p.mem : s.field === 'rss' ? p.rssKb : s.field === 'pid' ? p.pid : s.field === 'user' ? p.user : p.name);
      rows = [...rows].sort((a, b) => {
        const ka = key(a);
        const kb = key(b);
        const c = typeof ka === 'number' && typeof kb === 'number' ? ka - kb : String(ka).localeCompare(String(kb));
        return s.desc ? -c || a.pid - b.pid : c || a.pid - b.pid;
      });
    }
    let text: string;
    if (fields) text = renderFields(f, rows, fields);
    else if (mode === 'aux') text = renderFields(f, rows, ['user', 'pid', '%cpu', '%mem', 'vsz', 'rss', 'tty', 'stat', 'start', 'time', 'args']).replace(/^USER( +)PID/, gnu(f) ? 'USER$1PID' : 'USER$1PID').replace(/STARTED/, gnu(f) ? 'START' : 'STARTED').replace(/^(.*?)TT( |$)/m, gnu(f) ? '$1TTY$2' : '$1TT$2');
    else if (mode === 'ef') {
      const efRows = rows.map((p) => [gnu(f) ? p.user : String(p.user === 'root' ? 0 : p.user === 'user' ? 501 : 70), String(p.pid), String(p.ppid), String(Math.min(99, Math.round(p.cpu))), gnu(f) ? p.start : bsdStart(p.start), ttyName(f, p.tty), gnu(f) ? gnuTime(p) : bsdTime(p), p.command]);
      const table = [['UID', 'PID', 'PPID', 'C', 'STIME', 'TTY', 'TIME', 'CMD'], ...efRows];
      const widths = table[0]!.map((_, i) => Math.max(...table.map((r) => (r[i] ?? '').length)));
      const right = gnu(f) ? [false, true, true, true, false, false, true, false] : [true, true, true, true, true, false, true, false];
      text = table.map((r) => r.map((c, i) => (i === r.length - 1 ? c : right[i] ? c.padStart(widths[i] ?? 0) : c.padEnd(widths[i] ?? 0))).join(' ').trimEnd()).join('\n') + '\n';
    } else {
      const table = [['PID', 'TTY', 'TIME', 'CMD'], ...rows.map((p) => [String(p.pid), ttyName(f, p.tty), gnu(f) ? gnuTime(p) : bsdTime(p), gnu(f) ? p.name : p.command])];
      const widths = [Math.max(gnu(f) ? 7 : 5, ...table.map((r) => r[0]!.length)), Math.max(8, ...table.map((r) => r[1]!.length)), Math.max(gnu(f) ? 8 : 10, ...table.map((r) => r[2]!.length))];
      text = table.map((r) => `${r[0]!.padStart(widths[0]!)} ${r[1]!.padEnd(widths[1]!)} ${r[2]!.padStart(widths[2]!)} ${r[3]}`).join('\n') + '\n';
    }
    // On a terminal, ps cuts long lines at the screen width (100 columns here; a pipe gets the full lines).
    if (run.stdoutIsTerminal && (mode === 'aux' || mode === 'ef')) text = text.split('\n').map((l) => l.slice(0, 100)).join('\n');
    run.out(text);
    if (pids && rows.length === 0) run.status = 1;
  }, ['threads (-L, -T), forest view (--forest, f), custom widths', 'VSZ, RSS and TIME are fictional but stable', 'the other stages of a pipeline appear as processes (so grep finds itself)']);
}

// ───────────────────────────── top / htop ─────────────────────────────

function topFrame(run: Run, f: Flavor, sortBy: 'cpu' | 'mem' | 'pid', limit: number, user: string | null): string {
  const sys = run.world.system;
  const procs = sortBy === 'mem' ? processesByMem(run.world.procs) : sortBy === 'pid' ? [...run.world.procs.processes].sort((a, b) => b.pid - a.pid) : processesByCpu(run.world.procs);
  const shown = procs.filter((p) => user === null || p.user === user).slice(0, limit);
  const running = run.world.procs.processes.filter((p) => p.state === 'R').length;
  const stopped = run.world.procs.processes.filter((p) => p.state === 'T').length;
  const total = run.world.procs.processes.length;
  const busy = Math.min(99.9, run.world.procs.processes.reduce((s, p) => s + p.cpu, 0) / sys.cpus);
  const mem = sys.memory;
  const mib = (kb: number) => (kb / 1024).toFixed(1);
  if (gnu(f)) {
    const up = uptime(sys);
    const upText = `${up.days > 0 ? `${up.days} day${up.days === 1 ? '' : 's'}, ` : ''}${up.hours > 0 ? `${String(up.hours).padStart(2)}:${String(up.minutes).padStart(2, '0')}` : `${up.minutes} min`}`;
    const lines = [
      `top - ${sys.now.time} up ${upText},  ${sys.users} user,  load average: ${sys.loadAverage.map((l) => l.toFixed(2)).join(', ')}`,
      `Tasks: ${String(total).padStart(3)} total, ${String(running).padStart(3)} running, ${String(total - running - stopped).padStart(3)} sleeping, ${String(stopped).padStart(3)} stopped,   0 zombie`,
      `%Cpu(s): ${busy.toFixed(1).padStart(4)} us,  0.8 sy,  0.0 ni, ${(99.2 - busy).toFixed(1).padStart(4)} id,  0.0 wa,  0.0 hi,  0.0 si,  0.0 st`,
      `MiB Mem : ${mib(mem.totalKb).padStart(8)} total, ${mib(mem.freeKb).padStart(8)} free, ${mib(mem.usedKb).padStart(8)} used, ${mib(mem.buffCacheKb).padStart(8)} buff/cache`,
      `MiB Swap: ${mib(mem.swapTotalKb).padStart(8)} total, ${mib(mem.swapTotalKb - mem.swapUsedKb).padStart(8)} free, ${mib(mem.swapUsedKb).padStart(8)} used. ${mib(mem.availableKb).padStart(8)} avail Mem`,
      '',
      `    PID USER      PR  NI    VIRT    RES    SHR S  %CPU  %MEM     TIME+ COMMAND`,
      ...shown.map((p) => `${String(p.pid).padStart(7)} ${p.user.slice(0, 8).padEnd(8)}  20   0 ${String(vszKb(p)).padStart(7)} ${String(p.rssKb).padStart(6)} ${String(Math.round(p.rssKb / 4)).padStart(6)} ${p.state} ${p.cpu.toFixed(1).padStart(5)} ${p.mem.toFixed(1).padStart(5)} ${topTime(p).padStart(9)} ${p.name}`),
    ];
    return lines.join('\n') + '\n';
  }
  const lines = [
    `Processes: ${total} total, ${running} running, ${total - running} sleeping, ${total * 4 + 37} threads`,
    `${sys.now.date.replace(/-/g, '/')} ${sys.now.time}`,
    `Load Avg: ${sys.loadAverage.map((l) => l.toFixed(2)).join(', ')}`,
    `CPU usage: ${busy.toFixed(2)}% user, 0.80% sys, ${(99.2 - busy).toFixed(2)}% idle`,
    `PhysMem: ${Math.round(mem.usedKb / 1024)}M used (${Math.round(mem.sharedKb / 1024)}M wired), ${Math.round(mem.freeKb / 1024)}M unused.`,
    '',
    `PID    COMMAND          %CPU  TIME     MEM    STATE`,
    ...shown.map((p) => `${String(p.pid).padEnd(6)} ${p.name.slice(0, 16).padEnd(16)} ${p.cpu.toFixed(1).padStart(5)} ${shortTime(p).padEnd(8)} ${`${Math.max(1, Math.round(p.rssKb / 1024))}M`.padEnd(6)} ${p.state === 'R' ? 'running' : p.state === 'T' ? 'stopped' : 'sleeping'}`),
  ];
  return lines.join('\n') + '\n';
}

function topTime(p: Process): string {
  const s = cpuSeconds(p);
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
}

/** Interactive loop: the frame, then keys answered on the next line (`q` quits, `k` kills). */
function interactiveTop(run: Run, f: Flavor, draw: () => string): void {
  run.out(draw());
  for (;;) {
    const key = run.ask('').trim();
    if (key === 'q' || key === 'Q') return;
    if ((key === 'k' || key === 'K') && gnu(f)) {
      const first = processesByCpu(run.world.procs)[0];
      const pidText = run.ask(`PID to signal/kill [default pid = ${first?.pid ?? ''}] `).trim();
      const pid = pidText === '' ? first?.pid ?? 0 : Number(pidText);
      const sigText = run.ask(`Send pid ${pid} signal [15/sigterm] `).trim();
      const sig = sigText === '' ? 'TERM' : parseSignal(sigText);
      if (!sig) run.note(`Signal ${sigText} is not simulated in top.`);
      else {
        const outcome = deliver(run, pid, sig);
        if (outcome !== 'ok') run.out(`Failed signal pid '${pid}' with ${sig === 'KILL' ? 9 : 15}: ${outcome === 'no-such-process' ? 'No such process' : 'Operation not permitted'}\n`);
      }
      run.out(draw());
      continue;
    }
    run.note(gnu(f) ? 'Only q (quit) and k (kill) are simulated in this top.' : 'Only q (quit) is simulated in this top.');
  }
}

function topCommand(f: Flavor, name = 'top'): CommandDef {
  return def(name, 'external', (args, run) => {
    let sortBy: 'cpu' | 'mem' | 'pid' = gnu(f) ? 'cpu' : 'pid';
    let batch = false;
    let limit = 12;
    let user: string | null = null;
    let sawCount = false;
    for (let i = 0; i < args.length; i += 1) {
      const v = args[i]!.value;
      if (v === '-o') {
        const key = (args[i + 1]?.value ?? '').toLowerCase();
        i += 1;
        if (gnu(f)) {
          if (key === '%mem' || key === '-%mem' || key === '+%mem') sortBy = 'mem';
          else if (key === '%cpu' || key === '-%cpu' || key === '+%cpu') sortBy = 'cpu';
          else if (key === 'pid') sortBy = 'pid';
          else {
            fail(run, 'usage', `top: unrecognized field name '${args[i]?.value ?? ''}'`);
            return;
          }
        } else if (key === 'mem') sortBy = 'mem';
        else if (key === 'cpu') sortBy = 'cpu';
        else if (key === 'pid') sortBy = 'pid';
        else {
          fail(run, 'usage', `invalid argument -o: ${args[i]?.value ?? ''}`);
          return;
        }
      } else if (gnu(f) && /^-b?n?\d*$/.test(v) && v !== '-') {
        if (v.includes('b')) batch = true;
        if (v.includes('n')) {
          sawCount = true;
          if (!/\d/.test(v)) i += 1;
        }
      } else if (!gnu(f) && v === '-l') {
        batch = true;
        i += 1;
      } else if (!gnu(f) && v === '-n') {
        limit = Number(args[i + 1]?.value ?? '12') || 12;
        i += 1;
      } else if (v === '-u' || v === '-U') {
        user = args[i + 1]?.value ?? null;
        i += 1;
      } else {
        fail(run, 'invalid-option', gnu(f) ? `top: unknown option '${v.replace(/^-/, '')}'\nUsage:\n  top -hv | -bcEeHiOSs1 -d secs -n max -u|U user -p pid(s) -o field -w [cols]` : `invalid option or syntax: ${v}\ntop usage: top\n\t[-a | -d | -e | -c <mode>]\n\t[-F | -f]\n\t[-h]\n\t[-i <interval>]\n\t[-l <samples>]\n\t[-ncols <columns>]\n\t[-o <key>] [-O <secondaryKey>]`);
        return;
      }
    }
    if (batch && gnu(f) && !sawCount) {
      run.unsupported('top -b without -n 1 would print a new frame every few seconds forever; use top -b -n 1.');
      return;
    }
    const draw = () => topFrame(run, f, sortBy, limit, user);
    if (batch) {
      run.out(draw());
      return;
    }
    interactiveTop(run, f, draw);
  }, ['the display does not refresh (simulated time does not pass)', gnu(f) ? 'interactive keys other than q and k' : 'interactive keys other than q', 'threads, PR/NI, SHR and macOS columns #TH #WQ #PORT PURG CMPRS are fictional or omitted']);
}

function htopCommand(f: Flavor): CommandDef {
  const top = topCommand(f, 'htop');
  return def('htop', 'external', (args, run, invokedAs) => {
    const installed = run.world.packages.catalog.some((p) => p.name === 'htop' && p.installed && p.manager === (gnu(f) ? 'apt' : 'brew'));
    if (!installed) {
      if (gnu(f)) fail(run, 'command-not-found', "Command 'htop' not found, but can be installed with:\n\nsudo apt install htop", 127);
      else fail(run, 'command-not-found', 'zsh: command not found: htop', 127);
      return;
    }
    run.note("htop's full-screen colour view is not simulated: the top view below shows the same numbers.");
    top.run(args.filter((a) => a.value !== '--tree'), run, invokedAs);
  }, ['the full-screen interface (meters, tree view, F-keys): a top frame is shown instead']);
}

// ───────────────────────────── nohup ─────────────────────────────

function nohupCommand(f: Flavor): CommandDef {
  return def('nohup', 'external', (args, run) => {
    const inner = args[0]?.value === '--' ? args.slice(1) : args;
    if (inner.length === 0) {
      if (gnu(f)) fail(run, 'usage', "nohup: missing operand\nTry 'nohup --help' for more information.", 125);
      else fail(run, 'usage', 'usage: nohup [--] utility [arguments]', 127);
      return;
    }
    const name = inner[0]!.value;
    const line = inner.map((a) => a.raw).join(' ');
    // Find the program first: a missing or non-executable script fails before any output is redirected.
    let script: string | null = null;
    if (name.includes('/')) {
      const abs = run.resolve(name);
      const node = abs === undefined ? undefined : lookup(run.vfs, abs)?.node;
      if (!node) {
        fail(run, 'no-such-path', gnu(f) ? `nohup: failed to run command '${name}': No such file or directory` : `nohup: ${name}: No such file or directory`, 127);
        return;
      }
      const mode = node.meta?.mode ?? (node.kind === 'dir' ? 0o755 : 0o644);
      if (node.kind === 'dir' || (mode & 0o100) === 0) {
        fail(run, 'permission-denied', gnu(f) ? `nohup: failed to run command '${name}': Permission denied` : `nohup: ${name}: Permission denied`, 126);
        return;
      }
      script = name.split('/').pop() ?? name;
    }
    let sink = null as ReturnType<Run['newBuffer']> | null;
    const savedOut = run.stdout;
    if (run.stdoutIsTerminal) {
      run.err(gnu(f) ? "nohup: ignoring input and appending output to 'nohup.out'\n" : 'appending output to nohup.out\n');
      sink = run.newBuffer();
      run.stdout = sink;
    } else if (gnu(f)) run.err('nohup: ignoring input\n');
    try {
      const seconds = name === 'sleep' ? Number.parseFloat(inner[1]?.value ?? '0') : 0;
      if (script !== null) run.keepRunning({ name: script, command: line, handlesTerm: true });
      else if (name === 'sleep' && seconds >= 5) run.keepRunning({ name: 'sleep', command: line });
      else run.execute(line);
    } finally {
      run.stdout = savedOut;
    }
    if (sink && sink.kind === 'buffer') {
      const abs = run.resolve('nohup.out');
      if (abs !== undefined) {
        const existed = lookup(run.vfs, abs) !== undefined;
        const r = putFile(run.vfs, abs, run.buffers[sink.id] ?? '', { append: true, now: run.now });
        if (r.ok) {
          run.vfs = r.vfs;
          run.emit({ type: 'fs-changed', created: existed ? [] : [abs], ...(existed ? { modified: [abs] } : {}) });
        }
      }
    }
  }, ['SIGHUP itself is not delivered (closing the simulated terminal ends the session)', 'scripts run by nohup keep running until stopped (their content is not executed)']);
}

export function procsPosix(f: Flavor): Record<string, CommandDef> {
  return {
    ps: psCommand(f),
    pgrep: pgrepCommand(f),
    pkill: pkillCommand(f),
    kill: killCommand(f),
    killall: killallCommand(f),
    top: topCommand(f),
    htop: htopCommand(f),
    nohup: nohupCommand(f),
  };
}
