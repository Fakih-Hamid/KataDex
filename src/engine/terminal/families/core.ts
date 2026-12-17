/**
 * Family: core — owner: foundation (shell language).
 * Builtins tied to the interpreter itself: `true`, `false`, `export`, `unset`, `exit`/`logout` (also
 * leaving a remote host), `sleep` (long-running when ≥ 5 s, to practise Ctrl+C / Ctrl+Z / `&`),
 * `jobs`, `fg`, `bg`; cmd.exe `set` and `exit`; PowerShell `exit` and `Start-Sleep`.
 * Variables themselves (`NAME=value`, `$env:NAME = 'x'`, `$name = 'x'`) are handled by the interpreter.
 */
import type { Run } from '../exec.ts';
import { NO_PATHS, type CommandDef } from '../profiles/profile.ts';
import type { PosixFlavor } from '../profiles/posix.ts';
import type { Job } from '../world/types.ts';
import { exportVar, getVar } from '../world/env.ts';
import { resolveJobSpec, setJobState } from '../world/procs.ts';
import { disconnectRemote, isRemote } from '../world/remote.ts';
import { evalArith } from '../arith.ts';
import { bindParams } from './args.ts';
import type { CommandFamily, CommandTable } from './types.ts';

/** Seconds at or above which `sleep` keeps running until interrupted (simulated time does not pass). */
export const LONG_SLEEP_SECONDS = 5;

function simple(name: string, kind: CommandDef['meta']['kind'], run: CommandDef['run'], omitted: readonly string[] = []): CommandDef {
  return { meta: { name, kind, verification: 'partial-simulation', omitted }, pathArgs: NO_PATHS, run };
}

/** `exit`: leave a remote host (ssh) or end the local session. */
export function exitShell(run: Run, code: number): void {
  if (isRemote(run.world)) {
    const back = disconnectRemote({ vfs: run.vfs, cwd: run.cwd, prevCwd: run.prevCwd, world: run.world });
    if (!back) return;
    run.out(`logout\nConnection to ${back.host} closed.\n`);
    run.vfs = back.ctx.vfs;
    run.cwd = back.ctx.cwd;
    run.prevCwd = back.ctx.prevCwd;
    run.world = back.ctx.world;
    run.emit({ type: 'remote-session', host: back.host, action: 'closed' });
    run.status = code;
    return;
  }
  run.closed = true;
  run.status = code;
  hangUpJobs(run);
  run.emit({ type: 'session-closed' });
}

/**
 * Closing the terminal sends SIGHUP to the shell's jobs: they end, except those started with nohup
 * (Windows jobs of Start-Job end with their session too; Start-Process children are not jobs).
 */
function hangUpJobs(run: Run): void {
  const procs = run.world.procs;
  const hung = procs.jobs.filter((j) => (j.state === 'running' || j.state === 'stopped') && !j.nohup);
  if (hung.length === 0) return;
  const pids = new Set(hung.map((j) => j.pid));
  run.updateWorld((w) => ({
    ...w,
    procs: {
      ...w.procs,
      processes: w.procs.processes.filter((p) => !pids.has(p.pid)),
      jobs: w.procs.jobs.map((j) => (pids.has(j.pid) ? { ...j, state: 'terminated' as const, reported: true } : j)),
    },
  }));
}

export function jobLine(flavor: PosixFlavor, job: Job, marker: string, state: string): string {
  if (flavor.shell === 'zsh') return `[${job.id}]  ${marker} ${state.toLowerCase().padEnd(10)} ${job.command}`;
  return `[${job.id}]${marker}  ${state.padEnd(24)}${job.command}${state === 'Running' ? ' &' : ''}`;
}

function markers(jobs: readonly Job[]): Map<number, string> {
  const live = jobs.filter((j) => j.state === 'running' || j.state === 'stopped');
  const m = new Map<number, string>();
  live.forEach((j, i) => m.set(j.id, i === live.length - 1 ? '+' : i === live.length - 2 ? '-' : ' '));
  return m;
}

function posixCore(flavor: PosixFlavor): CommandTable {
  const sh = flavor.shell;
  const table: Record<string, CommandDef> = {
    ':': simple(':', 'builtin', (_a, run) => void (run.status = 0)),
    true: simple('true', 'builtin', (_a, run) => void (run.status = 0)),
    false: simple('false', 'builtin', (_a, run) => void (run.status = 1)),
    export: simple('export', 'builtin', (args, run) => {
      if (args.length === 0 || (args.length === 1 && args[0]?.value === '-p')) {
        const names = Object.keys(run.env.vars).filter((k) => run.env.vars[k]?.exported).sort();
        run.out(names.map((n) => (sh === 'bash' ? `declare -x ${n}="${run.env.vars[n]?.value ?? ''}"` : `${n}=${run.env.vars[n]?.value ?? ''}`)).join('\n') + '\n');
        return;
      }
      for (const a of args) {
        const eq = a.value.indexOf('=');
        if (eq > 0) {
          const name = a.value.slice(0, eq);
          if (!/^[A-Za-z_]\w*$/.test(name)) {
            run.err(sh === 'bash' ? `bash: export: \`${a.value}': not a valid identifier\n` : `export: not valid in this context: ${name}\n`);
            run.status = 1;
            continue;
          }
          run.setVar(name, a.value.slice(eq + 1), { exported: true });
        } else if (/^[A-Za-z_]\w*$/.test(a.value)) {
          const current = getVar(run.env, a.value, false);
          if (current) {
            run.setEnv(exportVar(run.env, a.value, false));
            run.emit({ type: 'env-changed', name: a.value, value: current.value, scope: 'exported' });
          } else run.setVar(a.value, '', { exported: true });
        } else {
          run.err(sh === 'bash' ? `bash: export: \`${a.value}': not a valid identifier\n` : `export: not an identifier: ${a.value}\n`);
          run.status = 1;
        }
      }
    }, ['export -n, -f']),
    unset: simple('unset', 'builtin', (args, run) => {
      for (const a of args) if (!a.value.startsWith('-')) run.unsetVar(a.value);
    }),
    exit: simple('exit', 'builtin', (args, run) => exitShell(run, args[0] ? Number(args[0].value) || 0 : run.previousStatus)),
    logout: simple('logout', 'builtin', (_a, run) => exitShell(run, 0)),
    sleep: {
      meta: { name: 'sleep', kind: 'external', verification: 'partial-simulation', omitted: ['simulated time does not pass: short sleeps return at once, long ones run until Ctrl+C'] },
      pathArgs: NO_PATHS,
      run(args, run) {
        const first = args[0];
        const seconds = first ? Number.parseFloat(first.value) : Number.NaN;
        if (!first || Number.isNaN(seconds)) {
          run.err(flavor.userland === 'gnu' ? (first ? `sleep: invalid time interval '${first.value}'\nTry 'sleep --help' for more information.\n` : "sleep: missing operand\nTry 'sleep --help' for more information.\n") : 'usage: sleep number[unit]\n');
          run.status = 1;
          return;
        }
        if (seconds >= LONG_SLEEP_SECONDS) run.keepRunning({ name: 'sleep', command: `sleep ${first.value}` });
      },
    },
    jobs: simple('jobs', 'builtin', (args, run) => {
      if (args.some((a) => a.value.startsWith('-'))) {
        run.unsupported('jobs options (-l, -p, -r, -s) are not simulated; plain jobs is.');
        return;
      }
      const procs = run.world.procs;
      const mk = markers(procs.jobs);
      const lines = procs.jobs
        .filter((j) => j.state === 'running' || j.state === 'stopped')
        .map((j) => jobLine(flavor, j, mk.get(j.id) ?? ' ', j.state === 'running' ? 'Running' : 'Stopped'));
      if (lines.length > 0) run.out(lines.join('\n') + '\n');
    }),
    fg: simple('fg', 'builtin', (args, run) => {
      const spec = args[0]?.value ?? '%+';
      const job = resolveJobSpec(run.world.procs, spec);
      if (!job) {
        run.err(sh === 'bash' ? `bash: fg: ${args[0] ? `${spec}: no such job` : 'current: no such job'}\n` : `fg: ${args[0] ? `job not found: ${spec.replace(/^%/, '')}` : 'no current job'}\n`);
        run.error('no-such-process', `fg: no such job ${spec}`);
        run.status = 1;
        return;
      }
      run.out(sh === 'bash' ? `${job.command}\n` : `[${job.id}]  - ${job.state === 'stopped' ? 'continued' : 'running'}  ${job.command}\n`);
      run.updateWorld((w) => ({ ...w, procs: { ...setJobState(w.procs, job.id, 'running'), foreground: job.pid } }));
      run.emit({ type: 'job-changed', id: job.id, pid: job.pid, state: 'running' });
    }),
    bg: simple('bg', 'builtin', (args, run) => {
      const spec = args[0]?.value ?? '%+';
      const job = resolveJobSpec(run.world.procs, spec);
      if (!job) {
        run.err(sh === 'bash' ? `bash: bg: ${args[0] ? `${spec}: no such job` : 'current: no such job'}\n` : `bg: ${args[0] ? `job not found: ${spec.replace(/^%/, '')}` : 'no current job'}\n`);
        run.error('no-such-process', `bg: no such job ${spec}`);
        run.status = 1;
        return;
      }
      if (job.state === 'running') {
        run.err(sh === 'bash' ? `bash: bg: job ${job.id} already in background\n` : `bg: job already in background\n`);
        run.status = sh === 'bash' ? 0 : 1;
        return;
      }
      run.out(sh === 'bash' ? `[${job.id}]+ ${job.command} &\n` : `[${job.id}]  + continued  ${job.command}\n`);
      run.updateWorld((w) => ({ ...w, procs: { ...setJobState(w.procs, job.id, 'running'), lastBackgroundPid: job.pid } }));
      run.emit({ type: 'job-changed', id: job.id, pid: job.pid, state: 'running' });
    }),
  };
  return table;
}

/**
 * cmd.exe `set /a`: 32-bit integer arithmetic with + - * / % and parentheses, variable names without
 * %…%, assignments `=`, `+=`, `-=`, `*=`, `/=`, `%=`, several separated by commas. At the prompt the
 * value of the last expression is echoed without a line break (a batch file prints nothing).
 */
function setArithmetic(raw: string, run: Run): void {
  const text = raw.trim().replace(/^"(.*)"$/, '$1');
  let last = 0;
  const toInt = (n: number) => (Math.trunc(n) | 0);
  for (const part of text.split(',')) {
    const m = /^\s*([A-Za-z_][\w.]*)\s*([-+*/%]?)=\s*(.*)$/.exec(part);
    const expr = (m ? m[3] : part) ?? '';
    if (/[&|^<>~!]/.test(expr)) {
      run.unsupported('set /a with bit, logical or shift operators is not simulated; + - * / % and parentheses are.');
      return;
    }
    const value = expr.trim() === '' ? undefined : evalArith(expr, (name) => {
      const v = run.getVar(name);
      return v === undefined || !/^\s*-?\d+\s*$/.test(v) ? '0' : v;
    });
    if (value === undefined || !Number.isFinite(value)) {
      const zero = /\/\s*0\b|%\s*0\b/.test(expr);
      run.err(zero ? 'Divide by zero error.\n' : 'Missing operand.\n');
      run.error('usage', zero ? 'set /a: divide by zero' : 'set /a: missing operand');
      run.status = zero ? 1073750993 : 1073750988;
      return;
    }
    let result = toInt(value);
    if (m) {
      const name = m[1] ?? '';
      const op = m[2] ?? '';
      const before = Number(run.getVar(name) ?? '0') || 0;
      result = op === '' ? result : toInt(op === '+' ? before + result : op === '-' ? before - result : op === '*' ? before * result : op === '/' ? (result === 0 ? NaN : before / result) : result === 0 ? NaN : before % result);
      if (!Number.isFinite(result)) {
        run.err('Divide by zero error.\n');
        run.error('usage', 'set /a: divide by zero');
        run.status = 1073750993;
        return;
      }
      run.setVar(name, String(result));
    }
    last = result;
  }
  if (run.scriptDepth === 0) run.out(String(last));
  run.status = 0;
}

function cmdCore(): CommandTable {
  const set: CommandDef = {
    meta: { name: 'set', kind: 'internal', verification: 'partial-simulation', omitted: ['/A bit, logical and shift operators, hex and octal numbers', '/P prompts'] },
    pathArgs: NO_PATHS,
    run(args, run) {
      const text = args.map((a) => a.raw).join(' ').trim();
      if (/^\/a\b/i.test(text)) {
        setArithmetic(text.replace(/^\/a\s*/i, ''), run);
        return;
      }
      if (/^\/p\b/i.test(text)) {
        run.unsupported('set /P (read a value typed by the user) is not simulated.');
        return;
      }
      const all = Object.entries(run.env.vars).sort(([a], [b]) => a.toUpperCase().localeCompare(b.toUpperCase()));
      if (text === '') {
        run.out(all.map(([k, v]) => `${k}=${v.value}`).join('\n') + '\n');
        return;
      }
      const unquoted = text.startsWith('"') && text.endsWith('"') ? text.slice(1, -1) : text;
      const eq = unquoted.indexOf('=');
      if (eq === -1) {
        const prefix = unquoted.toUpperCase();
        const matches = all.filter(([k]) => k.toUpperCase().startsWith(prefix));
        if (matches.length === 0) {
          run.err(`Environment variable ${unquoted} not defined\n`);
          run.status = 1;
          return;
        }
        run.out(matches.map(([k, v]) => `${k}=${v.value}`).join('\n') + '\n');
        return;
      }
      const name = unquoted.slice(0, eq);
      const value = unquoted.slice(eq + 1);
      if (name === '') {
        run.err('The syntax of the command is incorrect.\n');
        run.status = 1;
        return;
      }
      if (value === '') run.unsetVar(name);
      else run.setVar(name, value);
    },
  };
  return {
    set,
    exit: simple('exit', 'internal', (args, run) => exitShell(run, args[0] && !/^\/b$/i.test(args[0].value) ? Number(args[0].value) || 0 : 0)),
  };
}

function pwshCore(): CommandTable {
  const startSleep: CommandDef = {
    meta: { name: 'Start-Sleep', kind: 'cmdlet', verification: 'partial-simulation', aliases: ['sleep'], omitted: ['simulated time does not pass'] },
    pathArgs: NO_PATHS,
    run(args, run) {
      const bound = bindParams('Start-Sleep', args, { named: ['Seconds', 'Milliseconds'], positional: ['Seconds'], switches: [] }, run);
      if (!bound.ok) return;
      const s = Number.parseFloat(bound.bound.values['Seconds']?.value ?? '0') + Number.parseFloat(bound.bound.values['Milliseconds']?.value ?? '0') / 1000;
      if (s >= LONG_SLEEP_SECONDS) run.keepRunning({ name: 'pwsh', command: `Start-Sleep ${s}` });
    },
  };
  return {
    exit: simple('exit', 'builtin', (args, run) => exitShell(run, args[0] ? Number(args[0].value) || 0 : 0)),
    'start-sleep': startSleep,
  };
}

export const coreFamily: CommandFamily = {
  id: 'core',
  owner: 'foundation',
  skills: [],
  posix: posixCore,
  pwsh: () => ({ cmdlets: pwshCore(), aliases: { sleep: 'Start-Sleep' }, help: { 'Start-Sleep': { synopsis: 'Suspends the activity in a script or session for the specified period of time.', syntax: 'Start-Sleep [-Seconds] <Double> [<CommonParameters>]' } }, modules: { 'Start-Sleep': 'Microsoft.PowerShell.Utility' } }),
  cmd: cmdCore,
};
