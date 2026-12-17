/**
 * env.* — environment variables, PATH, persistence and aliases.
 *
 * bash/zsh: `printenv [NAME…]`, `env` (list, `env NAME=v COMMAND`, `env -u NAME`), `set` (no arguments:
 * every shell variable; option forms are honest notices at the prompt, scripts handle them), `alias`
 * (list, define, show one), `unalias` (-a), `exec bash|zsh` (a fresh session: startup file replayed).
 * PowerShell: `Set-Alias`/`New-Alias` (-Name -Value), `Remove-Alias`, `Get-Alias` (with user aliases),
 * user-alias shims for the alias names the scenarios use, `setx`.
 * cmd.exe: `setx NAME value` (/M refused without elevation, 1024-character truncation warning),
 * `doskey` (macros `name=text` with $*, $1-$9, /macros, /history, `name=` deletes), macro shims.
 */
import type { Run } from '../../exec.ts';
import { NO_PATHS, type CommandDef } from '../../profiles/profile.ts';
import type { WordToken } from '../../types.ts';
import { newSessionEnv, persistUserVar, removeAlias, setAlias } from '../../world/env.ts';
import type { ShellOptions } from '../../world/types.ts';
import { bindParams } from '../args.ts';
import { cmdSlashHelp } from './help.ts';
import { pwshAliases } from './registry.ts';
import { effectiveHistory } from './shared.ts';

function def(name: string, kind: CommandDef['meta']['kind'], run: CommandDef['run'], omitted: readonly string[] = [], aliases?: readonly string[]): CommandDef {
  return { meta: { name, kind, verification: 'partial-simulation', omitted, ...(aliases ? { aliases } : {}) }, pathArgs: NO_PATHS, run };
}

/** Quote a value the way the shell would print it back (`'…'` when it holds special characters). */
function shellQuote(value: string): string {
  if (/^[\w@%+=:,./-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function quoteArg(value: string): string {
  return /^[\w@%+=:,./~-]+$/.test(value) ? value : `'${value.replace(/'/g, "'\\''")}'`;
}

// ───────────────────────────── POSIX ─────────────────────────────

function printenv(): CommandDef {
  return def('printenv', 'external', (args, run) => {
    const env = run.childEnv();
    const names = args.filter((a) => a.quoted || !a.value.startsWith('-'));
    if (args.some((a) => !a.quoted && a.value.startsWith('-') && a.value !== '-0')) {
      const bad = args.find((a) => !a.quoted && a.value.startsWith('-'))?.value ?? '';
      run.err(run.dialect === 'bash' ? `printenv: invalid option -- '${bad.slice(1, 2)}'\nTry 'printenv --help' for more information.\n` : `printenv: illegal option -- ${bad.slice(1, 2)}\nusage: printenv [name]\n`);
      run.error('invalid-option', `printenv: ${bad}`);
      run.status = run.dialect === 'bash' ? 2 : 1;
      return;
    }
    if (names.length === 0) {
      run.out(Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
      return;
    }
    let status = 0;
    for (const n of names) {
      const v = env[n.value];
      if (v === undefined) status = 1;
      else run.out(`${v}\n`);
    }
    run.status = status;
  }, ['the order of variables (here: the order they were defined)']);
}

function envCommand(): CommandDef {
  return def('env', 'external', (args, run) => {
    let env = run.childEnv();
    let i = 0;
    const prefixes: string[] = [];
    for (; i < args.length; i += 1) {
      const a = args[i]!;
      if (!a.quoted && (a.value === '-i' || a.value === '--ignore-environment' || a.value === '-')) {
        if (i + 1 < args.length) {
          run.unsupported('env -i COMMAND (running a command with an empty environment) is not simulated; env -i alone prints nothing.');
          return;
        }
        env = {};
        continue;
      }
      if (!a.quoted && (a.value === '-u' || a.value.startsWith('--unset='))) {
        const name = a.value === '-u' ? args[(i += 1)]?.value : a.value.slice('--unset='.length);
        if (name !== undefined) {
          const copy = { ...env };
          delete copy[name];
          env = copy;
        }
        continue;
      }
      if (!a.quoted && a.value.startsWith('-')) {
        run.err(run.dialect === 'bash' ? `env: invalid option -- '${a.value.slice(1, 2)}'\nTry 'env --help' for more information.\n` : `env: illegal option -- ${a.value.slice(1, 2)}\nusage: env [-0iv] [-P utilpath] [-S string] [-u name]\n           [name=value ...] [utility [argument ...]]\n`);
        run.error('invalid-option', `env: ${a.value}`);
        run.status = 125;
        return;
      }
      const eq = a.value.indexOf('=');
      if (eq > 0) {
        env = { ...env, [a.value.slice(0, eq)]: a.value.slice(eq + 1) };
        prefixes.push(`${a.value.slice(0, eq)}=${quoteArg(a.value.slice(eq + 1))}`);
        continue;
      }
      break;
    }
    const rest = args.slice(i);
    if (rest.length === 0) {
      const lines = Object.entries(env).map(([k, v]) => `${k}=${v}`);
      if (lines.length > 0) run.out(lines.join('\n') + '\n');
      return;
    }
    const name = rest[0]!.value;
    // env runs a program found on PATH: builtins and aliases are not available to it.
    if (/^(cd|alias|export|unset|source|history|type|set|exit)$/.test(name)) {
      run.err(run.dialect === 'bash' ? `env: '${name}': No such file or directory\n` : `env: ${name}: No such file or directory\n`);
      run.error('no-such-path', `env: ${name}: not a program`);
      run.status = 127;
      return;
    }
    run.execute([...prefixes, ...rest.map((w) => quoteArg(w.value))].join(' '));
  }, ['env -i COMMAND, -S, -C', 'a variable that holds the name of a missing program']);
}

const OPTION_LETTERS: Readonly<Record<string, keyof ShellOptions>> = { e: 'errexit', u: 'nounset' };
const OPTION_NAMES: Readonly<Record<string, keyof ShellOptions>> = { errexit: 'errexit', nounset: 'nounset', pipefail: 'pipefail' };

/** `set -e`, `set -u`, `set -o pipefail` (and `+` to turn off), `set -o` to list. Other options get a notice. */
function setShellOptions(words: readonly string[], run: Run): void {
  const next: { -readonly [K in keyof ShellOptions]: ShellOptions[K] } = { ...(run.env.options ?? {}) };
  const bash = run.dialect === 'bash';
  if (words.length === 1 && (words[0] === '-o' || words[0] === '+o')) {
    const on = (k: keyof ShellOptions) => next[k] === true;
    if (words[0] === '+o') run.out(['errexit', 'nounset', 'pipefail'].map((n) => `set ${on(n as keyof ShellOptions) ? '-' : '+'}o ${n}`).join('\n') + '\n');
    else run.out(['errexit', 'nounset', 'pipefail'].map((n) => (bash ? `${n.padEnd(15)}\t${on(n as keyof ShellOptions) ? 'on' : 'off'}` : `${n.padEnd(22)}${on(n as keyof ShellOptions) ? 'on' : 'off'}`)).join('\n') + '\n');
    run.note('Only errexit, nounset and pipefail are simulated; a real shell lists every option.');
    return;
  }
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i] ?? '';
    const on = w.startsWith('-');
    if (w === '--' || w === '-') break;
    const letters = w.slice(1);
    for (let j = 0; j < letters.length; j += 1) {
      const ch = letters[j]!;
      if (ch === 'o') {
        const name = words[(i += 1)];
        const key = name === undefined ? undefined : OPTION_NAMES[name];
        if (!key) {
          if (name !== undefined && /^[a-z]+$/.test(name)) {
            run.unsupported(`The shell option ${name} is not simulated; set -e, -u and -o pipefail are.`);
          } else {
            run.err(bash ? `bash: set: ${name ?? ''}: invalid option name\n` : `set: no such option: ${name ?? ''}\n`);
            run.error('invalid-option', `set -o ${name ?? ''}`);
            run.status = 1;
          }
          return;
        }
        next[key] = on;
        continue;
      }
      const key = OPTION_LETTERS[ch];
      if (!key) {
        run.unsupported(`set ${on ? '-' : '+'}${ch} is not simulated; set -e, -u and -o pipefail are.`);
        return;
      }
      next[key] = on;
    }
  }
  run.setEnv({ ...run.env, options: next });
  run.status = 0;
}

function posixSet(): CommandDef {
  return def('set', 'builtin', (args, run) => {
    if (args.length === 0) {
      const names = Object.keys(run.env.vars).sort();
      run.out(names.map((n) => `${n}=${shellQuote(run.env.vars[n]?.value ?? '')}`).join('\n') + '\n');
      return;
    }
    const first = args[0]!.value;
    if (/^[-+]/.test(first)) {
      setShellOptions(args.map((a) => a.value), run);
      return;
    }
    run.unsupported('set with words (replacing the positional parameters $1, $2, …) is not simulated at the prompt.');
  }, ['options other than -e, -u and -o pipefail', 'set WORDS (positional parameters) at the prompt', 'functions in the listing']);
}

function aliasCommand(): CommandDef {
  return def('alias', 'builtin', (args, run) => {
    const zsh = run.dialect === 'zsh';
    const show = (name: string, value: string) => (zsh ? `${name}=${shellQuote(value)}` : `alias ${name}='${value.replace(/'/g, "'\\''")}'`);
    const words = args.filter((a) => a.quoted || a.value !== '-p');
    if (words.length === 0) {
      const names = Object.keys(run.env.aliases).sort();
      if (names.length > 0) run.out(names.map((n) => show(n, run.env.aliases[n] ?? '')).join('\n') + '\n');
      return;
    }
    let status = 0;
    for (const w of words) {
      const eq = w.value.indexOf('=');
      if (eq === -1) {
        const value = run.env.aliases[w.value];
        if (value === undefined) {
          run.err(zsh ? `zsh: no such alias ${w.value}\n` : `bash: alias: ${w.value}: not found\n`);
          run.error('no-such-path', `alias: ${w.value}: not found`);
          status = 1;
        } else run.out(`${show(w.value, value)}\n`);
        continue;
      }
      const name = w.value.slice(0, eq);
      if (name === '' || /[\s/$`'"=]/.test(name)) {
        run.err(zsh ? `zsh: bad assignment\n` : `bash: alias: \`${name}': invalid alias name\n`);
        run.error('usage', `alias: invalid name ${name}`);
        status = 1;
        continue;
      }
      run.setEnv(setAlias(run.env, name, w.value.slice(eq + 1)));
      run.emit({ type: 'env-changed', name: `alias:${name}`, value: w.value.slice(eq + 1), scope: 'shell' });
    }
    run.status = status;
  }, ['global (-g) and suffix (-s) aliases of zsh']);
}

function unaliasCommand(): CommandDef {
  return def('unalias', 'builtin', (args, run) => {
    const zsh = run.dialect === 'zsh';
    if (args.length === 0) {
      run.err(zsh ? 'unalias: not enough arguments\n' : 'unalias: usage: unalias [-a] name [name ...]\n');
      run.status = zsh ? 1 : 2;
      return;
    }
    if (args[0] && !args[0].quoted && args[0].value === '-a') {
      for (const n of Object.keys(run.env.aliases)) run.setEnv(removeAlias(run.env, n));
      return;
    }
    let status = 0;
    for (const a of args) {
      if (run.env.aliases[a.value] === undefined) {
        run.err(zsh ? `unalias: no such hash table element: ${a.value}\n` : `bash: unalias: ${a.value}: not found\n`);
        status = 1;
        continue;
      }
      run.setEnv(removeAlias(run.env, a.value));
      run.emit({ type: 'env-changed', name: `alias:${a.value}`, value: null, scope: 'shell' });
    }
    run.status = status;
  });
}

/** `exec bash` / `exec zsh` / `exec pwsh`: replace the shell by a fresh one, which reads its startup file. */
export function freshSession(run: Run, sourceRc: (rc: string) => void): void {
  run.setEnv(newSessionEnv(run.profile, run.env));
  run.emit({ type: 'env-changed', name: 'session', value: 'new', scope: 'shell' });
  const rc = run.env.rcFile;
  if (rc && run.node(rc)) sourceRc(rc);
}

// ───────────────────────────── PowerShell aliases ─────────────────────────────

const PWSH_ALIAS_DISPLAY_HEADER = '\nCommandType     Name                                               Version    Source\n-----------     ----                                               -------    ------\n';

function aliasRow(name: string, target: string): string {
  return `${'Alias'.padEnd(15)} ${`${name} -> ${target}`.padEnd(50)}`.trimEnd();
}

function setAliasCmd(name: 'Set-Alias' | 'New-Alias'): CommandDef {
  return def(name, 'cmdlet', (args, run) => {
    const bound = bindParams(name, args, { named: ['Name', 'Value', 'Description', 'Option', 'Scope'], positional: ['Name', 'Value'], switches: ['Force', 'PassThru'] }, run);
    if (!bound.ok) return;
    const n = bound.bound.values['Name']?.value;
    const v = bound.bound.values['Value']?.value;
    if (!n || v === undefined) {
      run.err(`${name}: Cannot process command because of one or more missing mandatory parameters: ${!n ? 'Name' : 'Value'}.\n`);
      run.error('usage', `${name}: missing parameter`);
      run.status = 1;
      return;
    }
    const builtin = pwshAliases()[n.toLowerCase()];
    if (builtin !== undefined && !bound.bound.switches.has('Force') && ['cd', 'dir', 'ls', 'cp', 'mv', 'rm', 'cat', 'echo', 'type', 'pwd', 'gci', 'gc', 'sl', 'gl', 'r', 'h', 'history', 'man', 'help', 'gcm', 'where', '?', '%'].includes(n.toLowerCase())) {
      run.err(`${name}: Alias is not writeable because alias ${n} is read-only or constant and cannot be written to.\n`);
      run.error('permission-denied', `${name}: ${n} is read-only`);
      run.status = 1;
      return;
    }
    const existing = Object.keys(run.env.aliases).find((k) => k.toLowerCase() === n.toLowerCase());
    if (name === 'New-Alias' && (existing !== undefined || builtin !== undefined) && !bound.bound.switches.has('Force')) {
      run.err(`New-Alias: The alias is not allowed, because an alias with the name '${n}' already exists.\n`);
      run.error('already-exists', `New-Alias: ${n} exists`);
      run.status = 1;
      return;
    }
    let env = run.env;
    if (existing) env = removeAlias(env, existing);
    run.setEnv(setAlias(env, n, v));
    run.emit({ type: 'env-changed', name: `alias:${n}`, value: v, scope: 'pwsh' });
  }, ['-Option ReadOnly/Constant/AllScope', '-Scope (aliases live in the session scope)'], name === 'Set-Alias' ? ['sal'] : ['nal']);
}

function removeAliasCmd(): CommandDef {
  return def('Remove-Alias', 'cmdlet', (args, run) => {
    const bound = bindParams('Remove-Alias', args, { named: ['Name', 'Scope'], positional: ['Name'], switches: ['Force'] }, run);
    if (!bound.ok) return;
    const n = bound.bound.values['Name']?.value ?? '';
    const existing = Object.keys(run.env.aliases).find((k) => k.toLowerCase() === n.toLowerCase());
    if (!existing) {
      run.err(`Remove-Alias: No alias named '${n}' was found in the session state.\n`);
      run.error('no-such-path', `Remove-Alias: ${n}`);
      run.status = 1;
      return;
    }
    run.setEnv(removeAlias(run.env, existing));
    run.emit({ type: 'env-changed', name: `alias:${existing}`, value: null, scope: 'pwsh' });
  }, ['removing the built-in aliases']);
}

function getAliasCmd(): CommandDef {
  return def('Get-Alias', 'cmdlet', (args, run) => {
    const bound = bindParams('Get-Alias', args, { named: ['Name', 'Definition'], positional: ['Name'], switches: [] }, run);
    if (!bound.ok) return;
    const all = { ...pwshAliases() } as Record<string, string>;
    for (const [k, v] of Object.entries(run.env.aliases)) all[k.toLowerCase()] = v;
    const display: Record<string, string> = {};
    for (const k of Object.keys(run.env.aliases)) display[k.toLowerCase()] = k;
    const nameTok = bound.bound.values['Name'];
    const defTok = bound.bound.values['Definition'];
    let rows = Object.entries(all);
    if (nameTok) {
      const pattern = nameTok.value.toLowerCase();
      const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
      rows = rows.filter(([a]) => re.test(a));
      if (rows.length === 0 && !/[*?]/.test(pattern)) {
        run.err(`Get-Alias: This command cannot find a matching alias because an alias with the name '${nameTok.value}' does not exist.\n`);
        run.error('no-such-path', `Get-Alias: ${nameTok.value}`);
        run.status = 1;
        return;
      }
    }
    if (defTok) rows = rows.filter(([, t]) => t.toLowerCase() === defTok.value.toLowerCase());
    rows.sort(([a], [b]) => (a < b ? -1 : 1));
    if (rows.length === 0) return;
    run.out(`${PWSH_ALIAS_DISPLAY_HEADER}${rows.map(([a, t]) => aliasRow(display[a] ?? a, t)).join('\n')}\n\n`);
  }, ['the complete alias list of a real session (only simulated aliases are listed)'], ['gal']);
}

/** The text PowerShell prints for a name it cannot resolve. */
export function pwshNotRecognized(name: string): string {
  return `${name}: The term '${name}' is not recognized as a name of a cmdlet, function, script file, or executable program.\nCheck the spelling of the name, or if a path was included, verify that the path is correct and try again.\n`;
}

/** User alias names the scenarios teach (PowerShell resolves only registered names; see the report). */
export const USER_ALIAS_NAMES = ['ll', 'la', 'np', 'gs', 'ep'] as const;

function pwshAliasShim(name: string): CommandDef {
  return def(name, 'alias', (args, run, invokedAs) => {
    const key = Object.keys(run.env.aliases).find((k) => k.toLowerCase() === invokedAs.toLowerCase());
    const target = key ? run.env.aliases[key] : undefined;
    if (target === undefined) {
      run.err(pwshNotRecognized(invokedAs));
      run.error('command-not-found', `${invokedAs}: not recognized`);
      run.status = 1;
      return;
    }
    // An alias names one command; parameters inside its value are part of the name and fail.
    if (!/^[\w.:\\/-]+$/.test(target)) {
      run.err(pwshNotRecognized(target));
      run.error('command-not-found', `${target}: not recognized`);
      run.status = 1;
      return;
    }
    run.execute([quotePs(target), ...args.map((a) => (a.quoted ? quotePs(a.value) : a.value))].join(' '));
  }, ['user aliases resolve for the names ll, la, np, gs and ep only (see the family notes)']);
}

function quotePs(value: string): string {
  return /^[\w.:\\/-]+$/.test(value) ? value : `'${value.replace(/'/g, "''")}'`;
}

// ───────────────────────────── setx ─────────────────────────────

function setxCommand(): CommandDef {
  return def('setx', 'external', (args, run) => {
    if (cmdSlashHelp(run, 'setx', args)) return;
    const machine = args.some((a) => !a.quoted && /^\/m$/i.test(a.value));
    const words = args.filter((a) => a.quoted || !/^\/m$/i.test(a.value));
    if (words.some((a) => !a.quoted && /^\/[a-z]$/i.test(a.value))) {
      run.unsupported('setx /S /U /P (remote systems) and /K /F (registry and file sources) are not simulated.');
      return;
    }
    if (words.length !== 2) {
      run.err(words.length < 2 ? 'ERROR: Invalid syntax.\nType "SETX /?" for usage.\n' : `ERROR: Invalid syntax. Default option is not allowed more than '2' time(s).\nType "SETX /?" for usage.\n`);
      run.error('usage', 'setx: invalid syntax');
      run.status = 1;
      return;
    }
    const [nameTok, valueTok] = words as [WordToken, WordToken];
    if (machine && !run.world.identity.elevated) {
      run.err('ERROR: Access to the registry path is denied.\n');
      run.error('permission-denied', 'setx /M: access denied');
      run.status = 1;
      return;
    }
    let value = valueTok.value;
    if (value.length > 1024) {
      run.out('\nWARNING: The data being saved is truncated to 1024 characters.\n');
      value = value.slice(0, 1024);
    }
    run.setEnv(persistUserVar(run.env, nameTok.value, value));
    run.emit({ type: 'env-changed', name: nameTok.value, value, scope: 'user' });
    run.out('\nSUCCESS: Specified value was saved.\n');
  }, ['/M writes the machine environment (simulated only as a refusal without elevation)', 'remote systems /S /U /P', 'broadcasting WM_SETTINGCHANGE (here: only new sessions see the value, like real consoles)']);
}

// ───────────────────────────── doskey ─────────────────────────────

const MACRO_PREFIX = 'doskey:';

function doskeyCommand(): CommandDef {
  return def('doskey', 'external', (args, run) => {
    if (cmdSlashHelp(run, 'doskey', args)) return;
    const first = args[0];
    if (!first) return;
    const flag = !first.quoted && first.value.startsWith('/') ? first.value.toLowerCase() : null;
    if (flag === '/history' || flag === '/h') {
      const lines = effectiveHistory(run.history, 'cmd');
      run.out(lines.join('\n') + '\n');
      return;
    }
    if (flag === '/macros' || flag === '/m' || flag === '/macros:all') {
      const macros = Object.entries(run.env.aliases).filter(([k]) => k.startsWith(MACRO_PREFIX));
      if (macros.length > 0) run.out(macros.map(([k, v]) => `${k.slice(MACRO_PREFIX.length)}=${v}`).join('\n') + '\n');
      return;
    }
    if (flag !== null) {
      run.unsupported(`doskey ${first.value} is not simulated; doskey name=text, /macros and /history are.`);
      return;
    }
    const text = args.map((a) => a.raw).join(' ');
    const eq = text.indexOf('=');
    if (eq <= 0) {
      run.err('Invalid macro definition.\n');
      run.error('usage', 'doskey: invalid macro definition');
      run.status = 1;
      return;
    }
    const name = text.slice(0, eq).trim().toLowerCase();
    const body = text.slice(eq + 1).trim();
    if (body === '') run.setEnv(removeAlias(run.env, MACRO_PREFIX + name));
    else run.setEnv(setAlias(run.env, MACRO_PREFIX + name, body));
    run.emit({ type: 'env-changed', name: `alias:${name}`, value: body === '' ? null : body, scope: 'shell' });
  }, ['/listsize, /reinstall, /exename and macro files (/macrofile)', 'macros apply only to names typed first on the line']);
}

export function macroOf(run: Run, name: string): string | undefined {
  return run.env.aliases[MACRO_PREFIX + name.toLowerCase()];
}

function cmdMacroShim(name: string): CommandDef {
  return def(name, 'external', (args, run, invokedAs) => {
    const body = macroOf(run, invokedAs);
    if (body === undefined) {
      run.err(`'${invokedAs}' is not recognized as an internal or external command,\noperable program or batch file.\n`);
      run.error('command-not-found', `${invokedAs}: not recognized`);
      run.status = 9009;
      return;
    }
    const all = args.map((a) => a.raw).join(' ');
    const line = body
      .replace(/\$\*/g, all)
      .replace(/\$([1-9])/g, (_m, d: string) => args[Number(d) - 1]?.raw ?? '')
      .replace(/\$T/gi, '&')
      .replace(/\$G/gi, '>')
      .replace(/\$L/gi, '<')
      .replace(/\$B/gi, '|')
      .replace(/\$\$/g, '$')
      .trim();
    run.execute(line);
  }, ['macros resolve for the names ll, la, np, gs and ep only (see the family notes)']);
}

// ───────────────────────────── Tables ─────────────────────────────

export function envPosix(): Record<string, CommandDef> {
  return { printenv: printenv(), env: envCommand(), set: posixSet(), alias: aliasCommand(), unalias: unaliasCommand() };
}

export function envPwsh(): { cmdlets: Record<string, CommandDef>; aliases: Record<string, string> } {
  const cmdlets: Record<string, CommandDef> = {
    'set-alias': setAliasCmd('Set-Alias'),
    'new-alias': setAliasCmd('New-Alias'),
    'remove-alias': removeAliasCmd(),
    'get-alias': getAliasCmd(),
    setx: setxCommand(),
    'setx.exe': setxCommand(),
  };
  for (const n of USER_ALIAS_NAMES) cmdlets[n] = pwshAliasShim(n);
  return { cmdlets, aliases: { sal: 'Set-Alias', nal: 'New-Alias', gal: 'Get-Alias' } };
}

export function envCmd(): Record<string, CommandDef> {
  const t: Record<string, CommandDef> = { setx: setxCommand(), doskey: doskeyCommand() };
  for (const n of USER_ALIAS_NAMES) t[n] = cmdMacroShim(n);
  return t;
}
