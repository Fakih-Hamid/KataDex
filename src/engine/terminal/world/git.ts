/**
 * Git model: the working tree is the VFS folder, the index and commits are snapshots in the world.
 *
 * Commit hashes are deterministic: SHA-256 of a canonical text (parents, tree, message, date) cut to
 * 40 hex digits. They look and behave like ids (stable, unique, prefix-addressable) but are NOT the
 * SHA-1 object ids real Git would compute; commands that print them should say so once in a
 * simulator note. Merges are fast-forward only; a divergent pull is reported, never invented.
 */
import type { Vfs, VfsNode } from '../types.ts';
import { formatPath, isWithin, joinPath, lookup, mkdirRecursive, putFile, removeNode, segmentsOf, splitPath } from '../vfs.ts';
import { sha256 } from '../sha256.ts';
import type { GitCommit, GitRemote, GitRepo, GitSlice, GitTree } from './types.ts';

export function findRepo(git: GitSlice, vfs: Vfs, absPath: string): GitRepo | undefined {
  let best: GitRepo | undefined;
  for (const r of git.repos) if (isWithin(vfs, absPath, r.root) && (!best || r.root.length > best.root.length)) best = r;
  return best;
}

export function replaceRepo(git: GitSlice, repo: GitRepo): GitSlice {
  const exists = git.repos.some((r) => r.root === repo.root);
  return { ...git, repos: exists ? git.repos.map((r) => (r.root === repo.root ? repo : r)) : [...git.repos, repo] };
}

/** Repository-relative path (`/` separators) of an absolute path. */
export function repoRelative(vfs: Vfs, repo: GitRepo, absPath: string): string {
  const root = segmentsOf(repo.root, vfs.style);
  return segmentsOf(absPath, vfs.style).slice(root.length).join('/');
}

export function repoAbsolute(vfs: Vfs, repo: GitRepo, rel: string): string {
  return formatPath([...segmentsOf(repo.root, vfs.style), ...rel.split('/').filter((s) => s !== '')], vfs.style);
}

/** Snapshot of the working tree (files only, `.git` excluded, links skipped). */
export function worktree(vfs: Vfs, repo: GitRepo): GitTree {
  const found = lookup(vfs, repo.root);
  const out: Record<string, string> = {};
  if (!found || found.node.kind !== 'dir') return out;
  const walk = (node: VfsNode, prefix: string) => {
    if (node.kind === 'file') out[prefix] = node.content;
    else if (node.kind === 'dir') for (const c of node.children) if (!(prefix === '' && c.name === '.git')) walk(c, prefix === '' ? c.name : `${prefix}/${c.name}`);
  };
  walk(found.node, '');
  return out;
}

export function headHash(repo: GitRepo): string | null {
  if (repo.branch === null) return repo.detachedAt;
  return repo.branches[repo.branch] ?? null;
}

export function headTree(repo: GitRepo): GitTree {
  const h = headHash(repo);
  return h ? (repo.commits[h]?.tree ?? {}) : {};
}

export type ChangeKind = 'added' | 'modified' | 'deleted';
export interface FileChange {
  readonly path: string;
  readonly kind: ChangeKind;
}

export interface GitStatus {
  readonly staged: readonly FileChange[];
  readonly unstaged: readonly FileChange[];
  readonly untracked: readonly string[];
  readonly clean: boolean;
}

function compare(from: GitTree, to: GitTree): FileChange[] {
  const out: FileChange[] = [];
  const paths = new Set([...Object.keys(from), ...Object.keys(to)]);
  for (const p of [...paths].sort()) {
    if (!(p in from)) out.push({ path: p, kind: 'added' });
    else if (!(p in to)) out.push({ path: p, kind: 'deleted' });
    else if (from[p] !== to[p]) out.push({ path: p, kind: 'modified' });
  }
  return out;
}

export function gitStatus(repo: GitRepo, vfs: Vfs): GitStatus {
  const head = headTree(repo);
  const wt = worktree(vfs, repo);
  const staged = compare(head, repo.index);
  const unstagedAll = compare(repo.index, wt);
  const rules = ignoreRules(vfs, repo);
  // Untracked files matched by .gitignore are not reported (git status without --ignored).
  const untracked = unstagedAll.filter((c) => c.kind === 'added' && !isIgnored(rules, c.path)).map((c) => c.path);
  const unstaged = unstagedAll.filter((c) => c.kind !== 'added');
  return { staged, unstaged, untracked, clean: staged.length === 0 && unstaged.length === 0 && untracked.length === 0 };
}

/**
 * `git add <paths>`: copy worktree state of matching paths (files or folders, `.` for all) into the index.
 * Untracked files matched by `.gitignore` are skipped when a folder is named; naming one explicitly
 * reports it in `ignored` (git refuses it without `-f`).
 */
export function stagePaths(repo: GitRepo, vfs: Vfs, relPaths: readonly string[], opts: { force?: boolean } = {}): { repo: GitRepo; staged: string[]; unmatched: string[]; ignored: string[] } {
  const wt = worktree(vfs, repo);
  const rules = opts.force ? [] : ignoreRules(vfs, repo);
  const index: Record<string, string> = { ...repo.index };
  const staged: string[] = [];
  const unmatched: string[] = [];
  const ignored: string[] = [];
  for (const raw of relPaths) {
    const rel = raw === '.' ? '' : raw.replace(/\/$/, '');
    const under = (p: string) => rel === '' || p === rel || p.startsWith(`${rel}/`);
    const all = new Set([...Object.keys(wt).filter(under), ...Object.keys(index).filter(under)]);
    const candidates = new Set([...all].filter((p) => p in index || !isIgnored(rules, p)));
    if (candidates.size === 0) {
      if (all.size > 0) ignored.push(raw);
      else unmatched.push(raw);
      continue;
    }
    for (const p of candidates) {
      if (p in wt) {
        if (index[p] !== wt[p]) staged.push(p);
        index[p] = wt[p] ?? '';
      } else if (p in index) {
        delete index[p];
        staged.push(p);
      }
    }
  }
  return { repo: { ...repo, index }, staged, unmatched, ignored };
}

/** `git restore --staged <path>` / `git reset <path>`: the index entry goes back to HEAD. */
export function unstagePaths(repo: GitRepo, relPaths: readonly string[]): GitRepo {
  const head = headTree(repo);
  const index: Record<string, string> = { ...repo.index };
  for (const p of relPaths) {
    if (p in head) index[p] = head[p] ?? '';
    else delete index[p];
  }
  return { ...repo, index };
}

export function commitHash(parents: readonly string[], tree: GitTree, message: string, date: string): string {
  const text = `parents ${parents.join(' ')}\n${Object.keys(tree)
    .sort()
    .map((p) => `${p}\0${sha256(tree[p] ?? '')}`)
    .join('\n')}\ndate ${date}\n\n${message}`;
  return sha256(text).slice(0, 40);
}

export type CommitResult = { readonly ok: true; readonly repo: GitRepo; readonly commit: GitCommit } | { readonly ok: false; readonly reason: 'nothing-to-commit' | 'detached' };

/** `git commit -m`: requires staged changes. */
export function commitIndex(repo: GitRepo, message: string, date: string): CommitResult {
  const parent = headHash(repo);
  if (compare(headTree(repo), repo.index).length === 0) return { ok: false, reason: 'nothing-to-commit' };
  const parents = parent ? [parent] : [];
  const hash = commitHash(parents, repo.index, message, date);
  const commit: GitCommit = { hash, parents, message, author: `${repo.userName} <${repo.userEmail}>`, date, tree: { ...repo.index } };
  const commits = { ...repo.commits, [hash]: commit };
  if (repo.branch === null) return { ok: true, repo: { ...repo, commits, detachedAt: hash }, commit };
  return { ok: true, repo: { ...repo, commits, branches: { ...repo.branches, [repo.branch]: hash } }, commit };
}

/** First-parent history from a commit, newest first. */
export function history(commits: Readonly<Record<string, GitCommit>>, from: string | null, limit = 1000): GitCommit[] {
  const out: GitCommit[] = [];
  let cur = from;
  while (cur && out.length < limit) {
    const c = commits[cur];
    if (!c) break;
    out.push(c);
    cur = c.parents[0] ?? null;
  }
  return out;
}

export function isAncestor(commits: Readonly<Record<string, GitCommit>>, ancestor: string, of: string): boolean {
  return history(commits, of).some((c) => c.hash === ancestor);
}

/** Resolve `HEAD`, a branch, `origin/main`, a full or abbreviated hash (≥ 4 hex). */
export function resolveRef(repo: GitRepo, ref: string): string | null {
  if (ref === 'HEAD') return headHash(repo);
  if (repo.branches[ref]) return repo.branches[ref] ?? null;
  const slash = ref.indexOf('/');
  if (slash > 0) {
    const remote = repo.remotes.find((r) => r.name === ref.slice(0, slash));
    const hash = remote?.branches[ref.slice(slash + 1)];
    if (hash) return hash;
  }
  if (/^[0-9a-f]{4,40}$/.test(ref)) {
    const all = [...Object.keys(repo.commits), ...repo.remotes.flatMap((r) => Object.keys(r.commits))];
    const hits = [...new Set(all.filter((h) => h.startsWith(ref)))];
    if (hits.length === 1) return hits[0] ?? null;
  }
  return null;
}

/** Make the VFS working tree match `tree` (files outside the tree that git tracks are removed). */
export function writeWorktree(vfs: Vfs, repo: GitRepo, from: GitTree, to: GitTree, now?: string): Vfs {
  let out = vfs;
  for (const p of Object.keys(from)) {
    if (!(p in to)) {
      const r = removeNode(out, repoAbsolute(out, repo, p));
      if (r.ok) out = r.vfs;
    }
  }
  for (const [p, content] of Object.entries(to)) {
    if (from[p] === content && lookup(out, repoAbsolute(out, repo, p))) continue;
    const abs = repoAbsolute(out, repo, p);
    const dir = mkdirRecursive(out, formatPath(segmentsOf(abs, out.style).slice(0, -1), out.style));
    if ('error' in dir) continue;
    const w = putFile(dir.vfs, abs, content, now !== undefined ? { now } : {});
    if (w.ok) out = w.vfs;
  }
  return out;
}

export type SwitchResult = { readonly ok: true; readonly repo: GitRepo; readonly vfs: Vfs } | { readonly ok: false; readonly reason: 'unknown-branch' | 'exists' | 'dirty'; readonly paths?: readonly string[] };

export function createBranch(repo: GitRepo, name: string, at?: string): GitRepo | undefined {
  if (repo.branches[name]) return undefined;
  const hash = at ?? headHash(repo);
  if (!hash) return undefined;
  return { ...repo, branches: { ...repo.branches, [name]: hash } };
}

/** `git switch` / `git checkout <branch>`: refuses when local changes would be overwritten. */
export function switchBranch(repo: GitRepo, vfs: Vfs, name: string, opts: { create?: boolean } = {}): SwitchResult {
  let r = repo;
  if (opts.create) {
    const made = createBranch(repo, name);
    if (!made) return { ok: false, reason: 'exists' };
    r = made;
  }
  const target = r.branches[name];
  if (!target) return { ok: false, reason: 'unknown-branch' };
  const fromTree = headTree(r);
  const toTree = r.commits[target]?.tree ?? {};
  const status = gitStatus(r, vfs);
  const touched = [...status.staged, ...status.unstaged].map((c) => c.path).filter((p) => fromTree[p] !== toTree[p]);
  if (touched.length > 0) return { ok: false, reason: 'dirty', paths: touched };
  const nextVfs = writeWorktree(vfs, r, fromTree, toTree);
  // Keep uncommitted changes that do not conflict (index entries equal to HEAD move to the new tree).
  const index: Record<string, string> = { ...toTree };
  for (const c of status.staged) if (c.kind === 'deleted') delete index[c.path];
  else index[c.path] = r.index[c.path] ?? '';
  return { ok: true, repo: { ...r, branch: name, detachedAt: null, index }, vfs: nextVfs };
}

export function remoteOf(repo: GitRepo, name = 'origin'): GitRemote | undefined {
  return repo.remotes.find((r) => r.name === name);
}

export type PushResult =
  | { readonly ok: true; readonly repo: GitRepo; readonly from: string | null; readonly to: string; readonly created: boolean }
  | { readonly ok: false; readonly reason: 'no-remote' | 'no-commits' | 'rejected' | 'up-to-date' };

/** `git push origin <branch>`: fast-forward only; a remote that moved ahead is rejected (fetch first). */
export function push(repo: GitRepo, remoteName: string, branch: string, setUpstream = false): PushResult {
  const remote = remoteOf(repo, remoteName);
  if (!remote) return { ok: false, reason: 'no-remote' };
  const local = repo.branches[branch];
  if (!local) return { ok: false, reason: 'no-commits' };
  const theirs = remote.branches[branch] ?? null;
  if (theirs === local) return { ok: false, reason: 'up-to-date' };
  if (theirs && !isAncestor(repo.commits, theirs, local)) return { ok: false, reason: 'rejected' };
  const commits = { ...remote.commits };
  for (const c of history(repo.commits, local)) commits[c.hash] = c;
  const nextRemote: GitRemote = { ...remote, branches: { ...remote.branches, [branch]: local }, commits };
  const upstream = setUpstream ? { ...repo.upstream, [branch]: `${remoteName}/${branch}` } : repo.upstream;
  return { ok: true, repo: { ...repo, remotes: repo.remotes.map((r) => (r.name === remoteName ? nextRemote : r)), upstream }, from: theirs, to: local, created: theirs === null };
}

export type PullResult =
  | { readonly ok: true; readonly repo: GitRepo; readonly vfs: Vfs; readonly from: string | null; readonly to: string; readonly changed: readonly string[] }
  | { readonly ok: false; readonly reason: 'no-remote' | 'no-upstream' | 'up-to-date' | 'diverged' | 'dirty'; readonly paths?: readonly string[] };

/** `git pull` (fetch + fast-forward). Local commits not on the remote make it `diverged` (not merged here). */
export function pull(repo: GitRepo, vfs: Vfs, remoteName: string, branch: string): PullResult {
  const remote = remoteOf(repo, remoteName);
  if (!remote) return { ok: false, reason: 'no-remote' };
  const theirs = remote.branches[branch];
  if (!theirs) return { ok: false, reason: 'no-upstream' };
  const local = repo.branches[branch] ?? null;
  const commits = { ...repo.commits, ...remote.commits };
  if (local === theirs || (local && isAncestor(commits, theirs, local))) return { ok: false, reason: 'up-to-date' };
  if (local && !isAncestor(commits, local, theirs)) return { ok: false, reason: 'diverged' };
  const fromTree = local ? (commits[local]?.tree ?? {}) : {};
  const toTree = commits[theirs]?.tree ?? {};
  const changed = compare(fromTree, toTree).map((c) => c.path);
  const status = gitStatus(repo, vfs);
  const conflicts = [...status.staged, ...status.unstaged].map((c) => c.path).filter((p) => changed.includes(p));
  if (conflicts.length > 0) return { ok: false, reason: 'dirty', paths: conflicts };
  const nextVfs = repo.branch === branch ? writeWorktree(vfs, repo, fromTree, toTree) : vfs;
  const next: GitRepo = { ...repo, commits, branches: { ...repo.branches, [branch]: theirs }, index: repo.branch === branch ? { ...toTree } : repo.index };
  return { ok: true, repo: next, vfs: nextVfs, from: local, to: theirs, changed };
}

/** `git stash`: saves index and worktree changes, resets both to HEAD. */
export function stashPush(repo: GitRepo, vfs: Vfs, message: string): { repo: GitRepo; vfs: Vfs } | undefined {
  const status = gitStatus(repo, vfs);
  if (status.staged.length === 0 && status.unstaged.length === 0) return undefined;
  const wt = worktree(vfs, repo);
  const head = headTree(repo);
  const tracked: Record<string, string> = {};
  for (const [p, c] of Object.entries(wt)) if (p in repo.index || p in head) tracked[p] = c;
  const entry = { message, base: headHash(repo), index: { ...repo.index }, worktree: tracked };
  const nextVfs = writeWorktree(vfs, repo, tracked, head);
  return { repo: { ...repo, stash: [entry, ...repo.stash], index: { ...head } }, vfs: nextVfs };
}

/** `git stash pop`: re-applies the newest entry (index changes become worktree changes, as without --index). */
export function stashPop(repo: GitRepo, vfs: Vfs): { repo: GitRepo; vfs: Vfs } | undefined {
  const [top, ...rest] = repo.stash;
  if (!top) return undefined;
  const nextVfs = writeWorktree(vfs, repo, worktree(vfs, repo), { ...worktree(vfs, repo), ...top.worktree });
  return { repo: { ...repo, stash: rest }, vfs: nextVfs };
}

/** `git clone <url> [dir]`: new repo with origin, checked out on the remote's default branch. */
export function cloneRepo(servers: readonly GitRemote[], vfs: Vfs, url: string, destAbs: string, user: { name: string; email: string }): { repo: GitRepo; vfs: Vfs } | undefined {
  const server = servers.find((s) => s.url === url || s.url === url.replace(/\.git$/, '') || `${s.url}.git` === url);
  if (!server) return undefined;
  const branch = server.branches['main'] ? 'main' : (Object.keys(server.branches)[0] ?? 'main');
  const tip = server.branches[branch] ?? null;
  const tree = tip ? (server.commits[tip]?.tree ?? {}) : {};
  const made = mkdirRecursive(vfs, joinPath(destAbs, '.git', vfs.style));
  if ('error' in made) return undefined;
  const repo: GitRepo = {
    root: destAbs,
    branch,
    detachedAt: null,
    branches: tip ? { [branch]: tip } : {},
    commits: { ...server.commits },
    index: { ...tree },
    remotes: [{ name: 'origin', url: server.url, branches: { ...server.branches }, commits: { ...server.commits } }],
    upstream: { [branch]: `origin/${branch}` },
    stash: [],
    userName: user.name,
    userEmail: user.email,
  };
  return { repo, vfs: writeWorktree(made.vfs, repo, {}, tree) };
}

/** Repo root given home-relative in fixtures (`~/site`) → absolute for a VFS. */
export function repoRootFor(vfs: Vfs, homeRelative: string): string {
  if (!homeRelative.startsWith('~')) return formatPath(splitPath(homeRelative, vfs.style).segments, vfs.style);
  const rest = homeRelative.replace(/^~\/?/, '').split('/').filter((s) => s !== '');
  return formatPath([...segmentsOf(vfs.home, vfs.style), ...rest], vfs.style);
}

// ───────────────────────────── Line diff (shared with `diff`, `git diff`, `fc`, `Compare-Object`) ─────────────────────────────

export type DiffOp = { readonly op: 'same' | 'add' | 'del'; readonly line: string };

/** LCS line diff (inputs are small fixture files). */
export function lineDiff(a: readonly string[], b: readonly string[]): DiffOp[] {
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) dp[i]![j] = a[i] === b[j] ? (dp[i + 1]![j + 1] ?? 0) + 1 : Math.max(dp[i + 1]![j] ?? 0, dp[i]![j + 1] ?? 0);
  const out: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ op: 'same', line: a[i] ?? '' });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) {
      out.push({ op: 'del', line: a[i] ?? '' });
      i += 1;
    } else {
      out.push({ op: 'add', line: b[j] ?? '' });
      j += 1;
    }
  }
  while (i < n) out.push({ op: 'del', line: a[i++] ?? '' });
  while (j < m) out.push({ op: 'add', line: b[j++] ?? '' });
  return out;
}

// ───────────────────────────── .gitignore ─────────────────────────────

export interface IgnoreRule {
  readonly regex: RegExp;
  readonly negate: boolean;
  readonly dirOnly: boolean;
}

function globToRegex(glob: string): string {
  let re = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i] ?? '';
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i += 1;
        if (glob[i + 1] === '/') i += 1;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[\\^$.+(){}|[\]-]/g, '\\$&');
  }
  return re;
}

/** Parse `.gitignore` text: comments, blank lines, `!` negation, trailing `/` (folders), leading `/` (anchored), `*`, `**`, `?`. */
export function parseIgnore(text: string): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  for (const raw of text.split('\n')) {
    let line = raw.replace(/\r$/, '').replace(/(?<!\\)\s+$/, '');
    if (line === '' || line.startsWith('#')) continue;
    const negate = line.startsWith('!');
    if (negate) line = line.slice(1);
    const dirOnly = line.endsWith('/');
    if (dirOnly) line = line.slice(0, -1);
    const anchored = line.startsWith('/') || line.slice(0, -1).includes('/');
    line = line.replace(/^\//, '');
    const body = globToRegex(line);
    // A rule matches the path itself or any folder on its way (`node_modules/` ignores everything below).
    const regex = new RegExp(anchored ? `^${body}(/.*)?$` : `(^|/)${body}(/.*)?$`);
    rules.push({ regex, negate, dirOnly });
  }
  return rules;
}

/** True when a repository-relative file path is ignored (last matching rule wins). */
export function isIgnored(rules: readonly IgnoreRule[], relPath: string): boolean {
  let ignored = false;
  for (const r of rules) {
    const m = r.regex.exec(relPath);
    if (!m) continue;
    // A folder-only rule must match a folder on the way, not the file itself.
    if (r.dirOnly && (m[m.length - 1] === undefined || m[m.length - 1] === '')) continue;
    ignored = !r.negate;
  }
  return ignored;
}

/** Rules of the repository's top-level `.gitignore` (nested ignore files are not read). */
export function ignoreRules(vfs: Vfs, repo: GitRepo): IgnoreRule[] {
  const n = lookup(vfs, repoAbsolute(vfs, repo, '.gitignore'))?.node;
  return n?.kind === 'file' ? parseIgnore(n.content) : [];
}

/** Untracked files that `.gitignore` hides from `git status` (for `git status --ignored`). */
export function ignoredPaths(repo: GitRepo, vfs: Vfs): string[] {
  const rules = ignoreRules(vfs, repo);
  return Object.keys(worktree(vfs, repo))
    .filter((p) => !(p in repo.index) && isIgnored(rules, p))
    .sort();
}

// ───────────────────────────── Hunks (git diff, git add -p) ─────────────────────────────

export interface TextLines {
  readonly lines: readonly string[];
  /** The text ended with a newline. */
  readonly eol: boolean;
}

export function toLines(text: string): TextLines {
  if (text === '') return { lines: [], eol: true };
  const lines = text.split('\n');
  const eol = lines[lines.length - 1] === '';
  if (eol) lines.pop();
  return { lines, eol };
}

export interface Hunk {
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  /** Lines prefixed with ' ', '-' or '+'. A `\ No newline at end of file` marker follows a line when needed. */
  readonly lines: readonly string[];
  /** Index range of the diff operations covered (for applying a subset of hunks). */
  readonly ops: readonly [number, number];
}

/** Unified-diff hunks with `context` lines around each change, as `git diff` prints them. */
export function diffHunks(a: string, b: string, context = 3): Hunk[] {
  const A = toLines(a);
  const B = toLines(b);
  const ops = lineDiff(A.lines, B.lines);
  const changed = ops.map((o, i) => (o.op === 'same' ? -1 : i)).filter((i) => i >= 0);
  if (changed.length === 0) return [];
  // Group change indices whose gap of unchanged lines is at most 2 × context.
  const groups: [number, number][] = [];
  for (const i of changed) {
    const last = groups[groups.length - 1];
    if (last && i - last[1] - 1 <= 2 * context) last[1] = i;
    else groups.push([i, i]);
  }
  // Old/new line numbers at each op index.
  const oldAt: number[] = [];
  const newAt: number[] = [];
  let o = 0;
  let n = 0;
  for (const op of ops) {
    oldAt.push(o);
    newAt.push(n);
    if (op.op !== 'add') o += 1;
    if (op.op !== 'del') n += 1;
  }
  const lastOld = A.lines.length - 1;
  const lastNew = B.lines.length - 1;
  return groups.map(([first, last]) => {
    const start = Math.max(0, first - context);
    const end = Math.min(ops.length - 1, last + context);
    const lines: string[] = [];
    let oldLines = 0;
    let newLines = 0;
    for (let i = start; i <= end; i += 1) {
      const op = ops[i]!;
      const prefix = op.op === 'same' ? ' ' : op.op === 'del' ? '-' : '+';
      lines.push(`${prefix}${op.line}`);
      if (op.op !== 'add') oldLines += 1;
      if (op.op !== 'del') newLines += 1;
      const isLastOld = op.op !== 'add' && oldAt[i] === lastOld && !A.eol;
      const isLastNew = op.op !== 'del' && newAt[i] === lastNew && !B.eol;
      if (isLastOld || isLastNew) lines.push('\\ No newline at end of file');
    }
    const oldStart = oldLines === 0 ? oldAt[start]! : oldAt[start]! + 1;
    const newStart = newLines === 0 ? newAt[start]! : newAt[start]! + 1;
    return { oldStart, oldLines, newStart, newLines, lines, ops: [start, end] as const };
  });
}

export function hunkHeader(h: Hunk): string {
  const range = (start: number, count: number) => (count === 1 ? `${start}` : `${start},${count}`);
  return `@@ -${range(h.oldStart, h.oldLines)} +${range(h.newStart, h.newLines)} @@`;
}

/** Apply only the chosen hunks of the change a → b (git add -p): the result is a with those hunks of b. */
export function applyHunks(a: string, b: string, chosen: readonly number[]): string {
  const A = toLines(a);
  const B = toLines(b);
  const ops = lineDiff(A.lines, B.lines);
  const hunks = diffHunks(a, b);
  const pick = new Set<number>();
  hunks.forEach((h, k) => {
    if (!chosen.includes(k)) return;
    for (let i = h.ops[0]; i <= h.ops[1]; i += 1) pick.add(i);
  });
  const out: string[] = [];
  ops.forEach((op, i) => {
    if (op.op === 'same') out.push(op.line);
    else if (op.op === 'add' && pick.has(i)) out.push(op.line);
    else if (op.op === 'del' && !pick.has(i)) out.push(op.line);
  });
  const lastTouched = hunks.some((h, k) => chosen.includes(k) && h.ops[1] === ops.length - 1);
  const eol = lastTouched ? B.eol : A.eol;
  return out.length === 0 ? '' : `${out.join('\n')}${eol ? '\n' : ''}`;
}

/** Insertions and deletions between two texts (`--stat`, commit summaries). */
export function lineCounts(a: string, b: string): { added: number; removed: number } {
  const ops = lineDiff(toLines(a).lines, toLines(b).lines);
  return { added: ops.filter((o) => o.op === 'add').length, removed: ops.filter((o) => o.op === 'del').length };
}

// ───────────────────────────── Three-way merge (pull, stash pop, rebase) ─────────────────────────────

interface Block {
  readonly start: number;
  readonly end: number;
  readonly lines: readonly string[];
}

function blocks(base: readonly string[], other: readonly string[]): Block[] {
  const ops = lineDiff(base, other);
  const out: Block[] = [];
  let i = 0;
  let cur: { start: number; end: number; lines: string[] } | null = null;
  for (const op of ops) {
    if (op.op === 'same') {
      if (cur) out.push(cur);
      cur = null;
      i += 1;
      continue;
    }
    if (!cur) cur = { start: i, end: i, lines: [] };
    if (op.op === 'del') {
      i += 1;
      cur.end = i;
    } else cur.lines.push(op.line);
  }
  if (cur) out.push(cur);
  return out;
}

/** Line-based three-way merge. Changes that touch the same or adjacent base lines conflict (no markers are written). */
export function merge3(base: string, ours: string, theirs: string): { ok: true; text: string } | { ok: false } {
  if (ours === theirs) return { ok: true, text: ours };
  if (base === ours) return { ok: true, text: theirs };
  if (base === theirs) return { ok: true, text: ours };
  const B = toLines(base);
  const mine = blocks(B.lines, toLines(ours).lines);
  const yours = blocks(B.lines, toLines(theirs).lines);
  for (const x of mine) {
    for (const y of yours) {
      const overlap = x.start <= y.end && y.start <= x.end;
      if (overlap && !(x.start === y.start && x.end === y.end && x.lines.join('\n') === y.lines.join('\n'))) return { ok: false };
    }
  }
  const all = [...mine, ...yours.filter((y) => !mine.some((x) => x.start === y.start && x.end === y.end))].sort((p, q) => p.start - q.start);
  const out: string[] = [];
  let i = 0;
  for (const blk of all) {
    out.push(...B.lines.slice(i, blk.start), ...blk.lines);
    i = blk.end;
  }
  out.push(...B.lines.slice(i));
  const eol = toLines(ours).eol && toLines(theirs).eol;
  return { ok: true, text: out.length === 0 ? '' : `${out.join('\n')}${eol ? '\n' : ''}` };
}

/** Merge two trees against their base. Returns the conflicting paths when a file changed on both sides incompatibly. */
export function mergeTrees(base: GitTree, ours: GitTree, theirs: GitTree): { ok: true; tree: GitTree } | { ok: false; conflicts: string[] } {
  const out: Record<string, string> = {};
  const conflicts: string[] = [];
  for (const p of [...new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)])].sort()) {
    const b = base[p];
    const o = ours[p];
    const t = theirs[p];
    if (o === t) {
      if (o !== undefined) out[p] = o;
    } else if (o === b) {
      if (t !== undefined) out[p] = t;
    } else if (t === b) {
      if (o !== undefined) out[p] = o;
    } else if (o !== undefined && t !== undefined) {
      const m = merge3(b ?? '', o, t);
      if (m.ok) out[p] = m.text;
      else conflicts.push(p);
    } else conflicts.push(p);
  }
  return conflicts.length > 0 ? { ok: false, conflicts } : { ok: true, tree: out };
}

/** Nearest common ancestor (first-parent walks are enough for the fixtures). */
export function mergeBase(commits: Readonly<Record<string, GitCommit>>, a: string, b: string): string | null {
  const seen = new Set<string>();
  const stack = [a];
  while (stack.length > 0) {
    const h = stack.pop()!;
    if (seen.has(h)) continue;
    seen.add(h);
    for (const p of commits[h]?.parents ?? []) stack.push(p);
  }
  const queue = [b];
  const visited = new Set<string>();
  while (queue.length > 0) {
    const h = queue.shift()!;
    if (visited.has(h)) continue;
    visited.add(h);
    if (seen.has(h)) return h;
    for (const p of commits[h]?.parents ?? []) queue.push(p);
  }
  return null;
}

/** Every ancestor of `tip` (all parents), tip included. */
export function ancestors(commits: Readonly<Record<string, GitCommit>>, tip: string | null): Set<string> {
  const out = new Set<string>();
  const stack = tip ? [tip] : [];
  while (stack.length > 0) {
    const h = stack.pop()!;
    if (out.has(h) || !commits[h]) continue;
    out.add(h);
    for (const p of commits[h]?.parents ?? []) stack.push(p);
  }
  return out;
}

/** Commits reachable from `tip` but not from `base` (ahead counts, rebase, push). Newest first. */
export function commitsBetween(commits: Readonly<Record<string, GitCommit>>, base: string | null, tip: string | null): GitCommit[] {
  const exclude = ancestors(commits, base);
  return [...ancestors(commits, tip)]
    .filter((h) => !exclude.has(h))
    .map((h) => commits[h]!)
    .sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : x.hash < y.hash ? 1 : -1));
}

// ───────────────────────────── Remotes: tracking refs vs the server ─────────────────────────────

/** Comparable form of a remote URL: `https://lab.example/team/app.git`, `git@lab.example:team/app.git` → `lab.example/team/app`. */
export function normalizeUrl(url: string): string {
  return url
    .trim()
    .replace(/^[a-z+]+:\/\//i, '')
    .replace(/^[^@/]+@/, '')
    .replace(/^([^/:]+):(?!\d)/, '$1/')
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
    .toLowerCase();
}

export function findServer(git: GitSlice, url: string): GitRemote | undefined {
  const key = normalizeUrl(url);
  return git.servers.find((s) => normalizeUrl(s.url) === key);
}

/**
 * The real state of a remote (the server the URL points to). `repo.remotes` holds the remote-tracking
 * refs, i.e. what the last fetch saw; without a matching server the tracking refs stand in for it.
 */
export function serverOf(git: GitSlice, repo: GitRepo, remoteName = 'origin'): GitRemote | undefined {
  const tracking = remoteOf(repo, remoteName);
  if (!tracking) return undefined;
  return findServer(git, tracking.url) ?? tracking;
}

export function replaceServer(git: GitSlice, server: GitRemote): GitSlice {
  const key = normalizeUrl(server.url);
  const exists = git.servers.some((s) => normalizeUrl(s.url) === key);
  return { ...git, servers: exists ? git.servers.map((s) => (normalizeUrl(s.url) === key ? { ...server, url: s.url } : s)) : [...git.servers, server] };
}

export interface FetchUpdate {
  readonly branch: string;
  readonly from: string | null;
  readonly to: string;
}

/** `git fetch`: copy the server's branches and commits into the tracking refs and the object store. */
export function fetchRemote(git: GitSlice, repo: GitRepo, remoteName = 'origin'): { repo: GitRepo; updates: FetchUpdate[] } | undefined {
  const tracking = remoteOf(repo, remoteName);
  const server = serverOf(git, repo, remoteName);
  if (!tracking || !server) return undefined;
  const updates: FetchUpdate[] = [];
  for (const [b, tip] of Object.entries(server.branches).sort(([x], [y]) => (x < y ? -1 : 1))) {
    const before = tracking.branches[b] ?? null;
    if (before !== tip) updates.push({ branch: b, from: before, to: tip });
  }
  const nextTracking: GitRemote = { ...tracking, branches: { ...server.branches }, commits: { ...tracking.commits, ...server.commits } };
  const next: GitRepo = { ...repo, commits: { ...repo.commits, ...server.commits }, remotes: repo.remotes.map((r) => (r.name === remoteName ? nextTracking : r)) };
  return { repo: next, updates };
}

/** Ahead / behind counts of a branch against its remote-tracking ref. */
export function aheadBehind(repo: GitRepo, branch: string, upstream: string): { ahead: number; behind: number } | undefined {
  const local = repo.branches[branch] ?? null;
  const theirs = resolveRef(repo, upstream);
  if (!theirs) return undefined;
  const commits = { ...repo.commits, ...repo.remotes.reduce<Record<string, GitCommit>>((acc, r) => ({ ...acc, ...r.commits }), {}) };
  return { ahead: commitsBetween(commits, theirs, local).length, behind: commitsBetween(commits, local, theirs).length };
}

/** Upstream ref of a branch (`origin/main`), if configured. */
export function upstreamOf(repo: GitRepo, branch: string | null): string | undefined {
  return branch === null ? undefined : repo.upstream[branch];
}

// ───────────────────────────── Stash with untracked files ─────────────────────────────

/**
 * `git stash push [-u]`: saves tracked changes (and untracked files with `includeUntracked`), then resets
 * the index and work tree to HEAD. Untracked files stay in place without `-u`, which is the classic trap.
 * The entry's `worktree` holds every saved file; untracked ones are not in `index`.
 */
export function stashSave(repo: GitRepo, vfs: Vfs, message: string, opts: { includeUntracked?: boolean } = {}): { repo: GitRepo; vfs: Vfs; untracked: string[] } | undefined {
  const status = gitStatus(repo, vfs);
  const untracked = opts.includeUntracked ? status.untracked : [];
  if (status.staged.length === 0 && status.unstaged.length === 0 && untracked.length === 0) return undefined;
  const wt = worktree(vfs, repo);
  const head = headTree(repo);
  const saved: Record<string, string> = {};
  for (const [p, c] of Object.entries(wt)) if (p in repo.index || p in head || untracked.includes(p)) saved[p] = c;
  const entry = { message, base: headHash(repo), index: { ...repo.index }, worktree: saved };
  let nextVfs = writeWorktree(vfs, repo, saved, head);
  for (const p of untracked) {
    const r = removeNode(nextVfs, repoAbsolute(nextVfs, repo, p));
    if (r.ok) nextVfs = r.vfs;
  }
  return { repo: { ...repo, stash: [entry, ...repo.stash], index: { ...head } }, vfs: nextVfs, untracked: [...untracked] };
}

export type StashApplyResult =
  | { readonly ok: true; readonly repo: GitRepo; readonly vfs: Vfs }
  | { readonly ok: false; readonly reason: 'no-stash' | 'conflict' | 'untracked-exists'; readonly paths: readonly string[] };

/** `git stash apply|pop [n]`: re-apply an entry onto the work tree (index changes come back unstaged, new files staged). */
export function stashApply(repo: GitRepo, vfs: Vfs, n = 0, drop = false): StashApplyResult {
  const entry = repo.stash[n];
  if (!entry) return { ok: false, reason: 'no-stash', paths: [] };
  const wt = worktree(vfs, repo);
  const base = entry.base ? (repo.commits[entry.base]?.tree ?? {}) : {};
  const status = gitStatus(repo, vfs);
  const dirty = new Set([...status.staged, ...status.unstaged].map((c) => c.path));
  const untrackedSaved = Object.keys(entry.worktree).filter((p) => !(p in entry.index) && !(p in base));
  const clash = untrackedSaved.filter((p) => p in wt);
  if (clash.length > 0) return { ok: false, reason: 'untracked-exists', paths: clash };
  const changed = Object.keys({ ...entry.worktree, ...base }).filter((p) => entry.worktree[p] !== base[p]);
  const overwritten = changed.filter((p) => dirty.has(p));
  if (overwritten.length > 0) return { ok: false, reason: 'conflict', paths: overwritten };
  const next: Record<string, string> = { ...wt };
  const conflicts: string[] = [];
  for (const p of changed) {
    const mine = entry.worktree[p];
    const current = wt[p];
    if (mine === undefined) {
      delete next[p];
      continue;
    }
    if (current === undefined || current === base[p]) next[p] = mine;
    else {
      const m = merge3(base[p] ?? '', current, mine);
      if (m.ok) next[p] = m.text;
      else conflicts.push(p);
    }
  }
  if (conflicts.length > 0) return { ok: false, reason: 'conflict', paths: conflicts };
  const nextVfs = writeWorktree(vfs, repo, wt, next);
  const index: Record<string, string> = { ...repo.index };
  for (const p of Object.keys(entry.index)) if (!(p in base) && entry.index[p] !== undefined) index[p] = entry.index[p] ?? '';
  const stash = drop ? repo.stash.filter((_, i) => i !== n) : repo.stash;
  return { ok: true, repo: { ...repo, index, stash }, vfs: nextVfs };
}

// ───────────────────────────── Merge and rebase onto a fetched branch ─────────────────────────────

/** Create a commit object (used by merges and rebases). */
export function makeCommit(parents: readonly string[], tree: GitTree, message: string, date: string, author: string): GitCommit {
  return { hash: commitHash(parents, tree, message, date), parents, message, author, date, tree: { ...tree } };
}

export type IntegrateResult =
  | { readonly ok: true; readonly repo: GitRepo; readonly vfs: Vfs; readonly kind: 'fast-forward' | 'merge' | 'rebase' | 'up-to-date'; readonly from: string | null; readonly to: string; readonly changed: readonly string[] }
  | { readonly ok: false; readonly reason: 'dirty' | 'conflict' | 'diverged' | 'unknown'; readonly paths: readonly string[] };

/**
 * Integrate `theirs` into the current branch: fast-forward when possible; otherwise a merge commit
 * (`mode: 'merge'`) or a rebase of the local commits on top (`mode: 'rebase'`), refused on conflicts
 * (conflict resolution is not simulated). `mode: 'ff-only'` refuses divergent histories.
 */
export function integrate(repo: GitRepo, vfs: Vfs, theirs: string, mode: 'ff-only' | 'merge' | 'rebase', opts: { date: string; mergeMessage: string }): IntegrateResult {
  if (repo.branch === null) return { ok: false, reason: 'unknown', paths: [] };
  const local = headHash(repo);
  const commits = repo.commits;
  if (!commits[theirs]) return { ok: false, reason: 'unknown', paths: [] };
  if (local === theirs || (local && ancestors(commits, local).has(theirs))) return { ok: true, repo, vfs, kind: 'up-to-date', from: local, to: local ?? theirs, changed: [] };
  const fromTree = headTree(repo);
  const status = gitStatus(repo, vfs);
  const dirty = [...status.staged, ...status.unstaged].map((c) => c.path);
  const ff = local === null || ancestors(commits, theirs).has(local);
  const finish = (tip: string, tree: GitTree, kind: 'fast-forward' | 'merge' | 'rebase', extra: Record<string, GitCommit> = {}): IntegrateResult => {
    const changed = compare(fromTree, tree).map((c) => c.path);
    const blocked = dirty.filter((p) => changed.includes(p));
    if (blocked.length > 0) return { ok: false, reason: 'dirty', paths: blocked };
    if (kind === 'rebase' && dirty.length > 0) return { ok: false, reason: 'dirty', paths: dirty };
    const nextVfs = writeWorktree(vfs, repo, fromTree, tree);
    const index: Record<string, string> = { ...tree };
    for (const c of status.staged) if (c.kind === 'deleted') delete index[c.path];
    else index[c.path] = repo.index[c.path] ?? '';
    const branches = { ...repo.branches, [repo.branch ?? '']: tip };
    return { ok: true, repo: { ...repo, commits: { ...commits, ...extra }, branches, index }, vfs: nextVfs, kind, from: local, to: tip, changed };
  };
  if (ff) return finish(theirs, commits[theirs]?.tree ?? {}, 'fast-forward');
  if (mode === 'ff-only') return { ok: false, reason: 'diverged', paths: [] };
  const base = mergeBase(commits, local, theirs);
  const baseTree = base ? (commits[base]?.tree ?? {}) : {};
  const author = `${repo.userName} <${repo.userEmail}>`;
  if (mode === 'merge') {
    const merged = mergeTrees(baseTree, fromTree, commits[theirs]?.tree ?? {});
    if (!merged.ok) return { ok: false, reason: 'conflict', paths: merged.conflicts };
    const c = makeCommit([local, theirs], merged.tree, opts.mergeMessage, opts.date, author);
    return finish(c.hash, merged.tree, 'merge', { [c.hash]: c });
  }
  // Rebase: replay local commits (oldest first) on top of theirs.
  const mine = commitsBetween(commits, theirs, local).reverse();
  let tip = theirs;
  let tree: GitTree = commits[theirs]?.tree ?? {};
  const extra: Record<string, GitCommit> = {};
  for (const c of mine) {
    const parentTree = commits[c.parents[0] ?? '']?.tree ?? {};
    const merged = mergeTrees(parentTree, tree, c.tree);
    if (!merged.ok) return { ok: false, reason: 'conflict', paths: merged.conflicts };
    const next = makeCommit([tip], merged.tree, c.message, c.date, c.author);
    extra[next.hash] = next;
    tip = next.hash;
    tree = merged.tree;
  }
  return finish(tip, tree, 'rebase', extra);
}

/** Branches whose tip is reachable from `into` (safe to delete with `git branch -d`). */
export function isMerged(repo: GitRepo, branch: string, into: string | null): boolean {
  const tip = repo.branches[branch];
  if (!tip || !into) return false;
  return ancestors(repo.commits, into).has(tip);
}

/** Abbreviated object name as git prints it (7 hex digits). */
export function shortHash(hash: string): string {
  return hash.slice(0, 7);
}

/** Fake blob id for `git diff` index lines (SHA-256 based, like commit ids here). */
export function blobId(content: string | undefined): string {
  return content === undefined ? '0000000' : sha256(`blob ${content}`).slice(0, 7);
}

export { compare as compareTrees };
