/**
 * Goal checks and question truths of the tools family, registered as `tools.<name>` (see
 * `scenarios/tools/*.ts`). They read the final world (repositories, servers, packages, containers,
 * archives) and the trace, never the literal command line.
 */
import { homeRelative } from '../../fixture-rules.ts';
import type { TerminalEvent, TerminalState } from '../../types.ts';
import { lookup } from '../../vfs.ts';
import { readArchive } from '../../world/archive.ts';
import { storedHostVfs } from '../../world/remote.ts';
import { aheadBehind, ancestors, diffHunks, findRepo, findServer, gitStatus, headHash, headTree, worktree } from '../../world/git.ts';
import type { GitRepo } from '../../world/types.ts';
import type { CustomCheck, CustomTruth, GoalContext } from '../types.ts';

type Params = Readonly<Record<string, unknown>>;

const str = (p: Params, k: string, d = ''): string => (typeof p[k] === 'string' ? (p[k] as string) : d);
const num = (p: Params, k: string, d = 0): number => (typeof p[k] === 'number' ? (p[k] as number) : d);
const bool = (p: Params, k: string, d: boolean): boolean => (typeof p[k] === 'boolean' ? (p[k] as boolean) : d);

export function absOf(state: TerminalState, path: string): string {
  return homeRelative(state.profile, path);
}

function repoOf(state: TerminalState, p: Params): GitRepo | undefined {
  return findRepo(state.world.git, state.vfs, absOf(state, str(p, 'repo', '~/app')));
}

/** Command events with the program name (case-insensitive on Windows, `.exe` ignored). */
export function commandsNamed(events: readonly TerminalEvent[], names: readonly string[]): Extract<TerminalEvent, { type: 'command' }>[] {
  const wanted = names.map((n) => n.toLowerCase());
  return events.filter((e): e is Extract<TerminalEvent, { type: 'command' }> => e.type === 'command' && (wanted.includes(e.name.toLowerCase().replace(/\.exe$/, '')) || wanted.includes(e.invokedAs.toLowerCase().replace(/\.exe$/, ''))));
}

/** Arguments after the program's leading options (`git --no-pager log` → `log …`). */
function subArgs(argv: readonly string[]): string[] {
  let i = 0;
  while (argv[i] === '--no-pager' || argv[i] === '-P') i += 1;
  return argv.slice(i);
}

function hasFlag(argv: readonly string[], flag: string): boolean {
  if (flag.startsWith('/')) return argv.some((a) => a.toLowerCase() === flag.toLowerCase());
  if (/^-[A-Za-z]$/.test(flag)) return argv.some((a) => a === flag || (/^-[A-Za-z]+$/.test(a) && a.includes(flag.slice(1))));
  return argv.some((a) => a === flag || a.startsWith(`${flag}=`));
}

/** `{ program, sub, flag, notFlag, target, status }`: a run of `<program> <sub>` matching the filters. */
export const ranTool: CustomCheck = ({ events }, p) => {
  const program = str(p, 'program', 'git');
  const sub = str(p, 'sub').split(' ').filter((s) => s !== '');
  const flags = Array.isArray(p['flags']) ? (p['flags'] as string[]) : str(p, 'flag') !== '' ? [str(p, 'flag')] : [];
  const notFlag = str(p, 'notFlag');
  const target = str(p, 'target');
  const status = str(p, 'status');
  return commandsNamed(events, program.split('|')).some((e) => {
    const argv = subArgs(e.argv);
    if (sub.length > 0 && sub.some((s, i) => argv[i] !== s)) return false;
    const rest = argv.slice(sub.length);
    if (flags.some((f) => !f.split('|').some((alt) => hasFlag(rest, alt)))) return false;
    if (notFlag !== '' && notFlag.split('|').some((alt) => hasFlag(rest, alt))) return false;
    if (target !== '' && !rest.includes(target)) return false;
    if (status === 'zero' && e.status !== 0) return false;
    if (status === 'nonzero' && e.status === 0) return false;
    return true;
  });
};

// ───────────────────────────── git ─────────────────────────────

const gitChecks: Record<string, CustomCheck> = {
  /** `{ path, staged }`: the index differs from HEAD for the path (true) or not (false). */
  staged: ({ state }, p) => {
    const repo = repoOf(state, p);
    if (!repo) return false;
    const path = str(p, 'path');
    return (repo.index[path] !== headTree(repo)[path]) === bool(p, 'staged', true);
  },
  /** `{ path, text, absent }`: the staged version of the file contains (or lacks) the text. */
  indexText: ({ state }, p) => {
    const repo = repoOf(state, p);
    const content = repo?.index[str(p, 'path')];
    if (content === undefined) return bool(p, 'absent', false);
    return content.includes(str(p, 'text')) !== bool(p, 'absent', false);
  },
  /** `{ path, text, absent }`: the HEAD commit's version of the file contains (or lacks) the text; a missing file counts as lacking. */
  headText: ({ state }, p) => {
    const repo = repoOf(state, p);
    const content = repo ? headTree(repo)[str(p, 'path')] : undefined;
    if (content === undefined) return bool(p, 'absent', false);
    return content.includes(str(p, 'text')) !== bool(p, 'absent', false);
  },
  /** `{ message, changed }`: HEAD's message contains `message` and HEAD changed `changed` compared with its parent. */
  headCommit: ({ state }, p) => {
    const repo = repoOf(state, p);
    const head = repo ? headHash(repo) : null;
    const c = head && repo ? repo.commits[head] : undefined;
    if (!repo || !c) return false;
    if (str(p, 'message') !== '' && !c.message.includes(str(p, 'message'))) return false;
    const changed = str(p, 'changed');
    if (changed !== '') {
      const parent = repo.commits[c.parents[0] ?? '']?.tree ?? {};
      if (parent[changed] === c.tree[changed]) return false;
    }
    return true;
  },
  /** `{ count }`: HEAD has exactly this many commits more than at the start (counted on the first-parent chain from origin/main). */
  commitsAhead: ({ state }, p) => {
    const repo = repoOf(state, p);
    if (!repo || repo.branch === null) return false;
    const ab = aheadBehind(repo, repo.branch, str(p, 'upstream', `origin/${repo.branch}`));
    return ab?.ahead === num(p, 'count', 1);
  },
  /** The commit origin/<branch> pointed to (what was already shared) is still in HEAD's history. */
  sharedHistoryKept: ({ state }, p) => {
    const repo = repoOf(state, p);
    const head = repo ? headHash(repo) : null;
    const tracked = repo?.remotes.find((r) => r.name === 'origin')?.branches[str(p, 'branch', 'main')];
    return !!repo && !!head && !!tracked && ancestors(repo.commits, head).has(tracked);
  },
  /** `{ branch, exists }`. */
  branchExists: ({ state }, p) => {
    const repo = repoOf(state, p);
    return !!repo && (repo.branches[str(p, 'branch')] !== undefined) === bool(p, 'exists', true);
  },
  /** `{ branch, message }`: a commit with that message is reachable from the local branch. */
  branchContains: ({ state }, p) => {
    const repo = repoOf(state, p);
    const tip = repo?.branches[str(p, 'branch', 'main')];
    if (!repo || !tip) return false;
    return [...ancestors(repo.commits, tip)].some((h) => repo.commits[h]?.message.includes(str(p, 'message')));
  },
  /** `{ branch, upstream }`. */
  upstreamIs: ({ state }, p) => {
    const repo = repoOf(state, p);
    return repo?.upstream[str(p, 'branch')] === str(p, 'upstream');
  },
  /** `{ branch, message }`: the server's branch history contains a commit with that message. */
  serverHas: ({ state }, p) => {
    const repo = repoOf(state, p);
    const url = repo?.remotes.find((r) => r.name === 'origin')?.url ?? str(p, 'url');
    const server = findServer(state.world.git, url);
    const tip = server?.branches[str(p, 'branch', 'main')];
    if (!server || !tip) return false;
    return [...ancestors(server.commits, tip)].some((h) => server.commits[h]?.message.includes(str(p, 'message')));
  },
  /** The server's branch points at the local HEAD (pushed and up to date). */
  serverAtHead: ({ state }, p) => {
    const repo = repoOf(state, p);
    const url = repo?.remotes.find((r) => r.name === 'origin')?.url ?? '';
    const server = findServer(state.world.git, url);
    const head = repo ? headHash(repo) : null;
    return !!head && !!repo && server?.branches[str(p, 'branch', repo.branch ?? 'main')] === head;
  },
  /** HEAD contains the server's branch tip (everything published was integrated). */
  hasServerTip: ({ state }, p) => {
    const repo = repoOf(state, p);
    const url = repo?.remotes.find((r) => r.name === 'origin')?.url ?? '';
    const tip = findServer(state.world.git, url)?.branches[str(p, 'branch', 'main')];
    const head = repo ? headHash(repo) : null;
    return !!repo && !!head && !!tip && ancestors(repo.commits, head).has(tip);
  },
  /** HEAD is not a merge commit. */
  linearHead: ({ state }, p) => {
    const repo = repoOf(state, p);
    const head = repo ? headHash(repo) : null;
    return !!repo && !!head && (repo.commits[head]?.parents.length ?? 0) <= 1;
  },
  /** `{ count, message, path }`: stash size, newest entry's message, a file saved in the newest entry. */
  stash: ({ state }, p) => {
    const repo = repoOf(state, p);
    if (!repo) return false;
    if (typeof p['count'] === 'number' && repo.stash.length !== p['count']) return false;
    const top = repo.stash[0];
    if (str(p, 'message') !== '' && !top?.message.includes(str(p, 'message'))) return false;
    if (str(p, 'path') !== '' && top?.worktree[str(p, 'path')] === undefined) return false;
    return true;
  },
  /** Working tree free of tracked changes (untracked files allowed). */
  noTrackedChanges: ({ state }, p) => {
    const repo = repoOf(state, p);
    if (!repo) return false;
    const st = gitStatus(repo, state.vfs);
    return st.staged.length === 0 && st.unstaged.length === 0;
  },
  /** `{ path }`: a repository has its root exactly there. */
  repoAt: ({ state }, p) => {
    const abs = absOf(state, str(p, 'path'));
    const repo = findRepo(state.world.git, state.vfs, abs);
    return !!repo && repo.root.toLowerCase() === abs.toLowerCase();
  },
  /** `{ max, oneline }`: git log was limited to at most `max` commits (and printed one line each). */
  logLimited: ({ events }, p) =>
    commandsNamed(events, ['git']).some((e) => {
      const argv = subArgs(e.argv);
      if (argv[0] !== 'log') return false;
      const rest = argv.slice(1);
      let n = Infinity;
      rest.forEach((a, i) => {
        if (a === '-n' || a === '--max-count') n = Number(rest[i + 1]);
        else if (/^-n?\d+$/.test(a)) n = Number(a.replace(/^-n?/, ''));
        else if (a.startsWith('--max-count=')) n = Number(a.slice(12));
      });
      return n <= num(p, 'max', 20) && (!bool(p, 'oneline', false) || rest.includes('--oneline'));
    }),
};

const gitTruths: Record<string, CustomTruth> = {
  unstagedCount: ({ state }, p) => {
    const repo = repoOf(state, p);
    return repo ? gitStatus(repo, state.vfs).unstaged.length : 0;
  },
  stagedNames: ({ state }, p) => {
    const repo = repoOf(state, p);
    return repo ? gitStatus(repo, state.vfs).staged.map((c) => c.path).join(', ') : '';
  },
  aheadCount: ({ state }, p) => {
    const repo = repoOf(state, p);
    if (!repo || repo.branch === null) return 0;
    return aheadBehind(repo, repo.branch, `origin/${repo.branch}`)?.ahead ?? 0;
  },
  /** `{ n }`: message of the n-th commit before HEAD on the first-parent chain (0 = HEAD). */
  commitMessage: ({ state }, p) => {
    const repo = repoOf(state, p);
    let h = repo ? headHash(repo) : null;
    for (let i = 0; i < num(p, 'n', 0) && h; i += 1) h = repo?.commits[h]?.parents[0] ?? null;
    return h ? (repo?.commits[h]?.message.split('\n')[0] ?? '') : '';
  },
  /** `{ message }`: abbreviated id of the commit with that subject. */
  commitShort: ({ state }, p) => {
    const repo = repoOf(state, p);
    const c = Object.values(repo?.commits ?? {}).find((x) => x.message === str(p, 'message'));
    return c ? c.hash.slice(0, 7) : '';
  },
  /** `{ path }`: lines added by the unstaged change of a file. */
  addedLines: ({ state }, p) => {
    const repo = repoOf(state, p);
    if (!repo) return 0;
    const path = str(p, 'path');
    const wt = worktree(state.vfs, repo);
    return diffHunks(repo.index[path] ?? '', wt[path] ?? '').reduce((n, h) => n + h.lines.filter((l) => l.startsWith('+')).length, 0);
  },
};

// ───────────────────────────── archives (shared with other check groups) ─────────────────────────────

export function archiveAt(state: TerminalState, path: string) {
  const n = lookup(state.vfs, absOf(state, path))?.node;
  return n?.kind === 'file' ? readArchive(n.content) : undefined;
}

export function contextOf(ctx: GoalContext): GoalContext {
  return ctx;
}

// ───────────────────────────── packages ─────────────────────────────

function pkgOf(state: TerminalState, p: Params) {
  const name = str(p, 'name').toLowerCase();
  return state.world.packages.catalog.find((x) => x.manager === str(p, 'manager') && (x.name.toLowerCase() === name || x.id?.toLowerCase() === name));
}

function venvList(state: TerminalState, venv: string) {
  const abs = absOf(state, venv).toLowerCase();
  const key = Object.keys(state.world.packages.venvs).find((k) => absOf(state, k).toLowerCase() === abs);
  return key === undefined ? undefined : state.world.packages.venvs[key];
}

const pkgChecks: Record<string, CustomCheck> = {
  /** `{ manager, name }`: installed at its newest version. */
  pkgLatest: ({ state }, p) => {
    const x = pkgOf(state, p);
    return !!x && x.installed && (x.latest === undefined || x.latest === x.version);
  },
  /** `{ manager, name }`: installed and still at the old version. */
  pkgOld: ({ state }, p) => {
    const x = pkgOf(state, p);
    return !!x && x.installed && x.latest !== undefined && x.latest !== x.version;
  },
  /** `{ manager }`: every installed package of the manager is at its newest version. */
  allLatest: ({ state }, p) => state.world.packages.catalog.filter((x) => x.manager === str(p, 'manager') && x.installed).every((x) => x.latest === undefined || x.latest === x.version),
  /** `{ manager }`: the package index was refreshed. */
  indexFresh: ({ state }, p) => (state.world.packages.indexFresh[str(p, 'manager') as 'apt'] === true) === bool(p, 'fresh', true),
  /** `{ venv, name, has }`: the venv exists and has (or lacks) the pip package. */
  venvHas: ({ state }, p) => {
    const list = venvList(state, str(p, 'venv', '~/proj/.venv'));
    if (!list) return false;
    return list.some((x) => x.name.toLowerCase() === str(p, 'name').toLowerCase() && x.installed) === bool(p, 'has', true);
  },
  /** `{ name, installed }`: the pip package is (not) installed outside any venv. */
  globalPip: ({ state }, p) => (state.world.packages.catalog.find((x) => x.manager === 'pip' && x.name.toLowerCase() === str(p, 'name').toLowerCase())?.installed ?? false) === bool(p, 'installed', true),
  /** `{ dir, name, field, present }`: package.json lists the dependency in that field. */
  npmDep: ({ state }, p) => {
    const n = lookup(state.vfs, absOf(state, `${str(p, 'dir', '~/web')}/package.json`))?.node;
    if (n?.kind !== 'file') return false;
    try {
      const json = JSON.parse(n.content) as Record<string, Record<string, string> | undefined>;
      return (json[str(p, 'field', 'dependencies')]?.[str(p, 'name')] !== undefined) === bool(p, 'present', true);
    } catch {
      return false;
    }
  },
};

const MANAGER: Record<string, string> = { 'linux-bash': 'apt', 'macos-zsh': 'brew', 'windows-cmd': 'winget', 'windows-pwsh': 'winget' };

const pkgTruths: Record<string, CustomTruth> = {
  /** Installed packages of the profile's system manager with a newer version. */
  upgradableCount: ({ state }) => state.world.packages.catalog.filter((x) => x.manager === MANAGER[state.profile] && x.installed && x.latest !== undefined && x.latest !== x.version).length,
  /** `{ manager }`: names of installed packages with a newer version, comma-separated. */
  upgradableNames: ({ state }, p) =>
    state.world.packages.catalog
      .filter((x) => x.manager === str(p, 'manager') && x.installed && x.latest !== undefined && x.latest !== x.version)
      .map((x) => x.name)
      .join(', '),
};

// ───────────────────────────── docker ─────────────────────────────

function ctr(state: TerminalState, ref: string) {
  return state.world.containers.containers.find((c) => c.name === ref || (ref.length >= 3 && c.id.startsWith(ref)));
}

const dockerChecks: Record<string, CustomCheck> = {
  /** `{ name }`: no container with that name. */
  containerAbsent: ({ state }, p) => ctr(state, str(p, 'name')) === undefined,
  /** `{ name, exists }`: a named volume (extra `volumes` key of the containers slice). */
  volumeExists: ({ state }, p) => {
    const vols = (state.world.containers as { volumes?: readonly { name: string }[] }).volumes ?? [];
    return vols.some((v) => v.name === str(p, 'name')) === bool(p, 'exists', true);
  },
  /** The terminal is free (no program left running in the foreground). */
  noForeground: ({ state }) => state.world.procs.foreground === null,
  /** `{ name, path, text }`: a file inside the container contains the text. */
  containerFile: ({ state }, p) => ctr(state, str(p, 'name'))?.files[str(p, 'path')]?.includes(str(p, 'text')) ?? false,
  /** `{ container }`: its logs were printed, by docker logs <name|id> or docker compose logs [service]. */
  logsShown: ({ state, events }, p) => {
    const want = str(p, 'container');
    const id = ctr(state, want)?.id ?? '';
    return commandsNamed(events, ['docker']).some((e) => {
      if (e.status !== 0) return false;
      const a = e.argv;
      if (a[0] === 'logs') return a.slice(1).some((x) => x === want || (x.length >= 3 && /^[0-9a-f]+$/.test(x) && id.startsWith(x)));
      if (a[0] === 'compose' && a.includes('logs')) {
        const svc = a.slice(a.indexOf('logs') + 1).filter((x, i, arr) => !x.startsWith('-') && arr[i - 1] !== '--tail' && arr[i - 1] !== '-n');
        return svc.length === 0 || svc.some((s) => want.endsWith(`-${s}-1`));
      }
      return false;
    });
  },
};

const dockerTruths: Record<string, CustomTruth> = {
  /** `{ name }`: the host port of the container's first published port. */
  hostPort: ({ state }, p) => /:(\d+)->/.exec(ctr(state, str(p, 'name'))?.ports[0] ?? '')?.[1] ?? '',
  /** `{ name }`: the HTTP status in the container's last access-log line. */
  lastLogStatus: ({ state }, p) => {
    const logs = ctr(state, str(p, 'name'))?.logs ?? [];
    return /" (\d{3}) /.exec(logs[logs.length - 1] ?? '')?.[1] ?? '';
  },
};

// ───────────────────────────── archives and backups ─────────────────────────────

const archiveChecks: Record<string, CustomCheck> = {
  /** `{ path, entries, lacks, format }`: the archive exists, holds every entry, no member path containing `lacks`. */
  archiveHas: ({ state }, p) => {
    const data = archiveAt(state, str(p, 'path'));
    if (!data) return false;
    if (str(p, 'format') !== '' && data.format !== str(p, 'format')) return false;
    const entries = Array.isArray(p['entries']) ? (p['entries'] as string[]) : [];
    if (!entries.every((e) => data.entries.some((x) => x.path === e))) return false;
    const lacks = str(p, 'lacks');
    return lacks === '' || !data.entries.some((x) => x.path.split('/').includes(lacks));
  },
  /** `{ program }`: a dry run (rsync -n/--dry-run, robocopy /L) succeeded before any real run of the program. */
  dryRunFirst: ({ events }, p) => {
    const program = str(p, 'program', 'rsync');
    const runs = commandsNamed(events, [program]);
    const isDry = (argv: readonly string[]) => argv.some((a) => a === '--dry-run' || /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a) || a.toLowerCase() === '/l');
    const firstReal = runs.findIndex((e) => !isDry(e.argv));
    const firstDry = runs.findIndex((e) => isDry(e.argv) && e.status < 8);
    return firstDry !== -1 && (firstReal === -1 || firstDry < firstReal);
  },
  /** `{ host, path, exists }`: a path on a remote host's file system. */
  remotePath: ({ state }, p) => {
    const vfs = storedHostVfs(state.world, state.vfs, str(p, 'host', 'lab.example'), { date: state.world.system.now.date, time: state.world.system.now.time.slice(0, 5) });
    return (vfs !== undefined && lookup(vfs, str(p, 'path')) !== undefined) === bool(p, 'exists', true);
  },
};

const archiveTruths: Record<string, CustomTruth> = {
  /** `{ path }`: number of files (not folders) in the archive. */
  archiveFileCount: ({ state }, p) => archiveAt(state, str(p, 'path'))?.entries.filter((e) => e.kind === 'file').length ?? 0,
};

export const ARCHIVE_CHECKS = archiveChecks;
export const ARCHIVE_TRUTHS = archiveTruths;
export const DOCKER_CHECKS = dockerChecks;
export const DOCKER_TRUTHS = dockerTruths;
export const PKG_CHECKS = pkgChecks;
export const PKG_TRUTHS = pkgTruths;
export const GIT_CHECKS = gitChecks;
export const GIT_TRUTHS = gitTruths;
