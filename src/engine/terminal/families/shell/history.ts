/**
 * history.* — the commands typed before, and running one again.
 *
 * bash: `history [n]`, `history -c` (refused: it would rewrite the session). zsh: `history` (= `fc -l`:
 * the last 16 events, `history -n` the last n, `history n` from event n on). `!!`, `!n`, `!-n`, `!prefix`
 * (also inside `sudo !!`) are expanded by the session before parsing (history-expand.ts).
 * PowerShell: `Get-History` (-Count, -Id), `Invoke-History` / `r` (prints the line, then runs it).
 * cmd.exe: `doskey /history` (also macros: see env.ts).
 */
import type { Run } from '../../exec.ts';
import { NO_PATHS, type CommandDef } from '../../profiles/profile.ts';
import { bindParams } from '../args.ts';
import { effectiveHistory } from './shared.ts';

function def(name: string, kind: CommandDef['meta']['kind'], run: CommandDef['run'], omitted: readonly string[] = [], aliases?: readonly string[]): CommandDef {
  return { meta: { name, kind, verification: 'partial-simulation', omitted, ...(aliases ? { aliases } : {}) }, pathArgs: NO_PATHS, run };
}

/** Earlier entries, expanded as the shell stored them (the running line excluded). */
function earlier(run: Run): string[] {
  return effectiveHistory(run.history.slice(0, -1), run.dialect);
}

function posixHistory(): CommandDef {
  return def('history', 'builtin', (args, run) => {
    const zsh = run.dialect === 'zsh';
    const all = effectiveHistory(run.history, run.dialect);
    // zsh's history (fc -l) lists events before the running line; bash includes it.
    const list = zsh ? all.slice(0, -1) : all;
    const numbered = list.map((cmd, i) => ({ n: i + 1, cmd }));
    const arg = args[0];
    let shown = numbered;
    if (arg && !arg.quoted && arg.value === '-c') {
      run.unsupported('history -c clears the history list; the simulator keeps the session history so the exercise can be checked.');
      return;
    }
    if (arg && args.length > 1) {
      run.err(zsh ? 'history: too many arguments\n' : 'bash: history: too many arguments\n');
      run.status = 1;
      return;
    }
    if (arg) {
      const v = arg.value;
      if (zsh) {
        if (/^-\d+$/.test(v)) shown = numbered.slice(-Number(v.slice(1)));
        else if (/^\d+$/.test(v)) {
          const from = Number(v);
          if (from > numbered.length) {
            run.err(`history: event not found: ${v}\n`);
            run.error('no-such-path', `history: event not found: ${v}`);
            run.status = 1;
            return;
          }
          shown = numbered.filter((e) => e.n >= from);
        } else {
          run.err(`history: event not found: ${v}\n`);
          run.status = 1;
          return;
        }
      } else if (/^\d+$/.test(v)) shown = Number(v) === 0 ? [] : numbered.slice(-Number(v));
      else if (/^-/.test(v)) {
        run.err(`bash: history: ${v}: invalid option\nhistory: usage: history [-c] [-d offset] [n] or history -anrw [filename] or history -ps arg [arg...]\n`);
        run.error('invalid-option', `history: invalid option ${v}`);
        run.status = 2;
        return;
      } else {
        run.err(`bash: history: ${v}: numeric argument required\n`);
        run.status = 1;
        return;
      }
    } else if (zsh) shown = numbered.slice(-16);
    if (shown.length > 0) run.out(shown.map((e) => `${String(e.n).padStart(5)}  ${e.cmd}`).join('\n') + '\n');
  }, ['the history file (~/.bash_history, ~/.zsh_history) and HISTSIZE', 'history -d, -a, -r, -w', 'timestamps (HISTTIMEFORMAT, history -E)']);
}

/** Fallback `sudo` (only registered when the system family has none). */
export function fallbackSudo(): CommandDef {
  return def('sudo', 'external', (args, run) => {
    const id = run.world.identity;
    if (args.length === 0) {
      run.err('usage: sudo -h | -K | -k | -V\nusage: sudo -v [-ABkNnS] [-g group] [-h host] [-p prompt] [-u user]\nusage: sudo [-ABbEHkNnPS] [-C num] [-D directory] [-g group] [-h host] [-p\n            prompt] [-R directory] [-T timeout] [-u user] [VAR=value] [-i | -s]\n            [command [arg ...]]\n');
      run.error('usage', 'sudo: missing command');
      run.status = 1;
      return;
    }
    if (args[0] && !args[0].quoted && args[0].value.startsWith('-')) {
      run.unsupported(`sudo ${args[0].value} is not simulated; sudo COMMAND is.`);
      return;
    }
    if (!id.sudoAllowed) {
      run.err(`${id.user} is not in the sudoers file.\n`);
      run.error('permission-denied', 'sudo: not in sudoers');
      run.status = 1;
      return;
    }
    // History expansion (`sudo !!`) already happened in the session, before the line was parsed.
    const line = args.map((a) => (a.quoted ? `'${a.value}'` : a.value)).join(' ');
    if (!id.sudoCached) {
      run.ask(run.dialect === 'zsh' ? 'Password:' : `[sudo] password for ${id.user}: `, { secret: true });
      run.updateWorld((w) => ({ ...w, identity: { ...w.identity, sudoCached: true } }));
    }
    run.emit({ type: 'privilege', action: 'sudo', user: 'root' });
    run.updateWorld((w) => ({ ...w, identity: { ...w.identity, user: 'root' } }));
    try {
      run.execute(line);
    } finally {
      run.updateWorld((w) => ({ ...w, identity: { ...id, sudoCached: true } }));
    }
  }, ['options (-u, -i, -s, -k)', 'the sudoers policy beyond "allowed or not"']);
}

/** True while a command runs as root (inside sudo). */
export function runningAsRoot(run: Run): boolean {
  return run.world.identity.user === 'root';
}

// ───────────────────────────── PowerShell ─────────────────────────────

function getHistory(): CommandDef {
  return def('Get-History', 'cmdlet', (args, run) => {
    const bound = bindParams('Get-History', args, { named: ['Id', 'Count'], positional: ['Id', 'Count'], switches: [] }, run);
    if (!bound.ok) return;
    const previous = earlier(run).map((cmd, i) => ({ id: i + 1, cmd }));
    let shown = previous;
    const id = bound.bound.values['Id'];
    const count = bound.bound.values['Count'];
    if (id) {
      shown = previous.filter((e) => e.id === Number(id.value));
      if (shown.length === 0) {
        run.err(`Get-History: Cannot locate history for Id ${id.value}.\n`);
        run.error('no-such-path', `Get-History: no entry ${id.value}`);
        run.status = 1;
        return;
      }
    }
    if (count) {
      const n = Number(count.value);
      if (!Number.isInteger(n) || n < 0) {
        run.err(`Get-History: Cannot validate argument on parameter 'Count'. The ${count.value} argument is less than the minimum allowed range of 0. Supply an argument that is greater than or equal to 0 and then try the command again.\n`);
        run.status = 1;
        return;
      }
      shown = shown.slice(-n);
    }
    if (shown.length === 0) return;
    run.outObjects(
      shown.map((e) => ({ typeName: 'Microsoft.PowerShell.Commands.HistoryInfo', props: { Id: e.id, Duration: '0.000', CommandLine: e.cmd } })),
      () => `\n  Id     Duration CommandLine\n  --     -------- -----------\n${shown.map((e) => `${String(e.id).padStart(4)} ${'0.000'.padStart(12)} ${e.cmd}`).join('\n')}\n\n`,
    );
  }, ['real Duration values (a fixed 0.000 is shown)', 'the PSReadLine history file of earlier sessions (Get-History covers this session only)'], ['h', 'history', 'ghy']);
}

function invokeHistory(): CommandDef {
  return def('Invoke-History', 'cmdlet', (args, run, invokedAs) => {
    const bound = bindParams('Invoke-History', args, { named: ['Id'], positional: ['Id'], switches: ['WhatIf', 'Confirm'] }, run);
    if (!bound.ok) return;
    const prior = earlier(run);
    const id = bound.bound.values['Id'];
    let line: string | undefined;
    if (!id) line = prior[prior.length - 1];
    else if (/^\d+$/.test(id.value)) line = prior[Number(id.value) - 1];
    else line = [...prior].reverse().find((l) => l.toLowerCase().startsWith(id.value.toLowerCase()));
    if (line === undefined) {
      run.err(id ? `Invoke-History: Cannot locate history for Id ${id.value}.\n` : 'Invoke-History: Cannot locate the most recent history.\n');
      run.error('no-such-path', `${invokedAs}: no history entry`);
      run.status = 1;
      return;
    }
    if (/^\s*(r|ihy|invoke-history)\b/i.test(line)) {
      run.err('Invoke-History: The command line contains Invoke-History and cannot be invoked recursively.\n');
      run.status = 1;
      return;
    }
    run.out(`${line}\n`);
    run.execute(line);
  }, ['-WhatIf and -Confirm'], ['r', 'ihy']);
}

export function historyPosix(): Record<string, CommandDef> {
  // `!!`, `!n`, `!prefix` are expanded by the session before parsing (history-expand.ts).
  return { history: posixHistory() };
}

export function historyPwsh(): { cmdlets: Record<string, CommandDef>; aliases: Record<string, string> } {
  return { cmdlets: { 'get-history': getHistory(), 'invoke-history': invokeHistory() }, aliases: { r: 'Invoke-History', ihy: 'Invoke-History' } };
}
