/**
 * Goal checks of the shell family, usable as `{ kind: 'custom', check: 'shell.<name>' }` in scenarios.
 * They read only the final state and the events of the attempt (never the learner's text).
 */
import type { TerminalEvent, TerminalState } from '../../types.ts';
import { homeRelative } from '../../fixture-rules.ts';
import { lookup } from '../../vfs.ts';
import { isHidden } from './shared.ts';
import type { CustomCheck, CustomTruth } from '../types.ts';

const windows = (s: TerminalState) => s.profile.startsWith('windows');

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

/** Everything printed during the attempt (both streams unless `stream` says otherwise). */
function printed(events: readonly TerminalEvent[], stream?: string): string {
  return events
    .filter((e): e is Extract<TerminalEvent, { type: 'output' }> => e.type === 'output' && (stream === undefined || e.stream === stream))
    .map((e) => e.text)
    .join('');
}

function commands(events: readonly TerminalEvent[]): Extract<TerminalEvent, { type: 'command' }>[] {
  return events.filter((e): e is Extract<TerminalEvent, { type: 'command' }> => e.type === 'command');
}

/** Home-relative (`bin`, `~/bin`) or absolute path in the profile's style. */
function absPath(s: TerminalState, rel: string): string {
  const clean = rel.replace(/^~[\\/]?/, '');
  if (/^([A-Za-z]:\\|\/)/.test(clean)) return clean;
  return windows(s) ? `${s.vfs.home}\\${clean.replace(/\//g, '\\')}` : `${s.vfs.home}/${clean}`;
}

function fileText(s: TerminalState, path: string): string | undefined {
  const node = lookup(s.vfs, path)?.node;
  return node?.kind === 'file' ? node.content : undefined;
}

const POLICY_FILE_USER = (s: TerminalState) => `${s.vfs.home}\\Documents\\PowerShell\\powershell.config.json`;
const POLICY_FILE_MACHINE = 'C:\\Program Files\\PowerShell\\7\\powershell.config.json';

function policyIn(text: string | undefined): string {
  return /"Microsoft\.PowerShell:ExecutionPolicy"\s*:\s*"(\w+)"/.exec(text ?? '')?.[1] ?? 'Undefined';
}

/** Execution policy of one scope, or the effective one (`scope` omitted). */
export function policyOf(s: TerminalState, scope?: string): string {
  const process = s.world.env.psVars['__ExecutionPolicy_Process'] ?? 'Undefined';
  const user = policyIn(fileText(s, POLICY_FILE_USER(s)));
  const machine = policyIn(fileText(s, POLICY_FILE_MACHINE));
  if (scope === 'Process') return process;
  if (scope === 'CurrentUser') return user;
  if (scope === 'LocalMachine') return machine;
  return [process, user, machine].find((p) => p !== 'Undefined') ?? 'Restricted';
}

export const checks: Readonly<Record<string, CustomCheck>> = {
  /** Output of the attempt matches `pattern` (regex source, flag `i` optional, both streams by default). */
  printed: ({ events }, p) => new RegExp(str(p['pattern']), p['i'] === true ? 'im' : 'm').test(printed(events, typeof p['stream'] === 'string' ? p['stream'] : undefined)),
  /** Nothing printed during the attempt matches `pattern`. */
  notPrinted: ({ events }, p) => !new RegExp(str(p['pattern']), p['i'] === true ? 'im' : 'm').test(printed(events)),
  /** No user alias or doskey macro named `name` exists. */
  /** The session's shell options (`set -e`, `-u`, `-o pipefail`) named in `names` are all on. */
  optionsSet: ({ state }, p) => {
    const names = Array.isArray(p['names']) ? (p['names'] as unknown[]).map((n) => str(n)) : [];
    const options = (state.world.env.options ?? {}) as Readonly<Record<string, boolean | undefined>>;
    return names.every((n) => options[n] === true);
  },
  aliasAbsent: (ctx, p) => !checks['aliasDefined']!(ctx, { name: p['name'] }),
  /** A user alias (POSIX alias, Set-Alias, a PowerShell function) or doskey macro named `name` exists, optionally containing `contains`. */
  aliasDefined: ({ state }, p) => {
    const name = str(p['name']);
    const key = state.profile === 'windows-cmd' ? `doskey:${name.toLowerCase()}` : name;
    // A PowerShell function stands in for an alias that needs parameters (`function ll { Get-ChildItem -Force @args }`).
    const functions = state.profile === 'windows-pwsh' ? Object.entries(state.world.env.functions ?? {}) : [];
    const found = [...Object.entries(state.world.env.aliases), ...functions].find(([k]) => (windows(state) ? k.toLowerCase() === key.toLowerCase() : k === key));
    if (!found) return false;
    const contains = typeof p['contains'] === 'string' ? p['contains'] : undefined;
    return contains === undefined || found[1].toLowerCase().includes(contains.toLowerCase());
  },
  /** PATH contains the folder (home-relative); `first: true` requires it at the front. */
  pathHas: ({ state }, p) => {
    const key = Object.keys(state.world.env.vars).find((k) => (windows(state) ? k.toLowerCase() === 'path' : k === 'PATH'));
    const value = key ? (state.world.env.vars[key]?.value ?? '') : '';
    const want = absPath(state, str(p['dir']));
    const parts = value.split(windows(state) ? ';' : ':').map((x) => x.replace(/[\\/]$/, ''));
    const same = (a: string) => (windows(state) ? a.toLowerCase() === want.toLowerCase() : a === want);
    return p['first'] === true ? same(parts[0] ?? '') : parts.some(same);
  },
  /** PATH lost the system folder (/usr/bin, /bin or C:\\Windows\\system32): it was replaced instead of extended. */
  pathLost: ({ state }) => {
    const key = Object.keys(state.world.env.vars).find((k) => (windows(state) ? k.toLowerCase() === 'path' : k === 'PATH'));
    const parts = (key ? (state.world.env.vars[key]?.value ?? '') : '').split(windows(state) ? ';' : ':').map((x) => x.replace(/[\\/]$/, '').toLowerCase());
    return windows(state) ? !parts.includes('c:\\windows\\system32') : !parts.includes('/usr/bin') && !parts.includes('/bin');
  },
  /** A history expansion or recall command ran (`!!`, `!n`, `!prefix`, Invoke-History, r). */
  usedHistory: ({ events }) => events.some((e) => e.type === 'history-expansion') || commands(events).some((c) => /^(invoke-history|r|ihy)$/i.test(c.invokedAs)),
  /** The startup file (rc file or $PROFILE) matches `pattern`. */
  rcMatches: ({ state }, p) => {
    const rc = state.world.env.rcFile;
    return rc !== null && new RegExp(str(p['pattern']), 'm').test(fileText(state, rc) ?? '');
  },
  /** The effective execution policy (or the policy of `scope`) is one of `allowed`. */
  policyIs: ({ state }, p) => {
    const allowed = Array.isArray(p['allowed']) ? (p['allowed'] as unknown[]).map(String) : [str(p['allowed'])];
    return allowed.includes(policyOf(state, typeof p['scope'] === 'string' ? p['scope'] : undefined));
  },
  /** The local session was closed with exit/logout. */
  closed: ({ state }) => state.closed,
  /** A command named `name` (as typed or canonical, any case) ran at least `min` times. */
  ranTimes: ({ events }, p) => {
    const names = (Array.isArray(p['name']) ? (p['name'] as unknown[]).map(String) : [str(p['name'])]).map((n) => n.toLowerCase());
    const min = typeof p['min'] === 'number' ? p['min'] : 1;
    return commands(events).filter((c) => names.includes(c.name.toLowerCase()) || names.includes(c.invokedAs.toLowerCase())).length >= min;
  },
};

export const truths: Readonly<Record<string, CustomTruth>> = {
  /** The effective PowerShell execution policy at the time the truth is computed. */
  policy: ({ state }) => policyOf(state),
  /** Hidden entries directly in `path` (dot names on POSIX, the Hidden attribute on Windows). */
  hiddenCount: ({ state }, p) => {
    const node = lookup(state.vfs, homeRelative(state.profile, str(p['path'], '~')))?.node;
    if (node?.kind !== 'dir') return 0;
    return [...node.children.values()].filter((c) => isHidden(state.vfs, c)).length;
  },
};
