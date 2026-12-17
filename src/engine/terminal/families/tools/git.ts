/**
 * `git` (2.4x wording), the same program on every profile: status (-s, -b), add (paths, ., -A, -u, -f,
 * -p with a simplified hunk prompt), restore (--staged), reset <path>, rm (--cached), commit (-m, -a,
 * --amend, --no-edit, empty-message abort, nothing-to-commit), log (--oneline, -n, --graph, -p, --all),
 * diff (--staged/--cached, HEAD, refs, --name-only, --stat), branch (list, -a, -v, -d, -D), switch,
 * checkout (-b, -- path), merge (fast-forward or a clean merge commit), fetch, pull (--ff-only, --rebase,
 * --no-rebase), push (-u, --force, --force-with-lease, the real rejection hints), stash (push -m -u, list,
 * pop, apply, drop, clear), clone (https and scp-style URLs), init, remote -v, config user.*.
 *
 * Commit ids are SHA-256 based (see world/git.ts), not Git's SHA-1: commands that print them say so in a
 * simulator note. Network transfer progress lines (Enumerating objects…) are not printed.
 */
import type { Run } from '../../exec.ts';
import type { WordToken } from '../../types.ts';
import { isWithin, joinPath, lookup, mkdirRecursive, removeNode } from '../../vfs.ts';
import {
  aheadBehind,
  ancestors,
  applyHunks,
  blobId,
  commitIndex,
  commitsBetween,
  compareTrees,
  createBranch,
  diffHunks,
  fetchRemote,
  findRepo,
  findServer,
  gitStatus,
  headHash,
  headTree,
  hunkHeader,
  integrate,
  isMerged,
  lineCounts,
  makeCommit,
  normalizeUrl,
  remoteOf,
  replaceRepo,
  replaceServer,
  repoAbsolute,
  repoRelative,
  resolveRef,
  serverOf,
  shortHash,
  stagePaths,
  stashApply,
  stashSave,
  switchBranch,
  unstagePaths,
  upstreamOf,
  worktree,
  writeWorktree,
  type FileChange,
  type GitStatus,
} from '../../world/git.ts';
import { sha256 } from '../../sha256.ts';
import type { GitCommit, GitRemote, GitRepo, GitStashEntry, GitTree } from '../../world/types.ts';
import { def, emitFs, emitSnapshotDiff, gitDate, gitPath, plural, snapshot } from './shared.ts';

const HASH_NOTE = 'Commit ids here are SHA-256 based and differ from the SHA-1 ids real Git computes; they behave the same (stable, unique, abbreviable).';

const UNSIMULATED = new Set([
  'show', 'rebase', 'cherry-pick', 'revert', 'tag', 'blame', 'bisect', 'reflog', 'worktree', 'submodule', 'am', 'apply', 'clean', 'mv', 'grep', 'describe', 'shortlog', 'archive', 'gc', 'notes', 'range-diff', 'sparse-checkout', 'maintenance', 'request-pull', 'format-patch', 'ls-files', 'rev-parse', 'cat-file', 'switch-branch',
]);

// ───────────────────────────── Context ─────────────────────────────

interface Ctx {
  readonly run: Run;
  repo: GitRepo;
}

function fatal(run: Run, text: string, status = 128): void {
  run.err(`fatal: ${text}\n`);
  run.error('usage', `git: ${text}`);
  run.status = status;
}

function openRepo(run: Run): Ctx | undefined {
  const repo = findRepo(run.world.git, run.vfs, run.cwd);
  if (!repo) {
    fatal(run, 'not a git repository (or any of the parent directories): .git');
    return undefined;
  }
  return { run, repo };
}

function save(ctx: Ctx, action: string, ref?: string): void {
  ctx.run.updateWorld((w) => ({ ...w, git: replaceRepo(w.git, ctx.repo) }));
  ctx.run.emit({ type: 'git-changed', repo: ctx.repo.root, action, ...(ref !== undefined ? { ref } : {}) });
}

/** Write a new work tree and emit the file changes it caused. */
function setWorktree(ctx: Ctx, vfs: typeof ctx.run.vfs): void {
  const before = snapshot(ctx.run.vfs, ctx.repo.root);
  ctx.run.vfs = vfs;
  emitSnapshotDiff(ctx.run, before, snapshot(vfs, ctx.repo.root));
}

/** Repository-relative path of a pathspec typed by the learner, or undefined when it is outside the repo. */
function relOf(ctx: Ctx, typed: string): string | undefined {
  const abs = ctx.run.resolve(typed);
  if (abs === undefined) return undefined;
  if (!isWithin(ctx.run.vfs, abs, ctx.repo.root)) return undefined;
  return repoRelative(ctx.run.vfs, ctx.repo, abs);
}

/** Repository-relative path → as git shows it from the current folder (`../README.md`). */
function shown(ctx: Ctx, rel: string): string {
  const here = repoRelative(ctx.run.vfs, ctx.repo, ctx.run.cwd);
  if (here === '') return rel;
  const from = here.split('/');
  const to = rel.split('/');
  let i = 0;
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i += 1;
  return [...from.slice(i).map(() => '..'), ...to.slice(i)].join('/');
}

function wildcardToRegex(glob: string): RegExp {
  const re = glob.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${re}$`);
}

/** Expand pathspecs (git itself expands `*` when the shell did not): repository-relative results. */
function pathspecs(ctx: Ctx, specs: readonly string[]): { rels: string[]; bad: string[] } {
  const rels: string[] = [];
  const bad: string[] = [];
  const all = [...new Set([...Object.keys(worktree(ctx.run.vfs, ctx.repo)), ...Object.keys(ctx.repo.index)])];
  for (const spec of specs) {
    if (/[*?]/.test(spec)) {
      const here = repoRelative(ctx.run.vfs, ctx.repo, ctx.run.cwd);
      const re = wildcardToRegex(`${here === '' ? '' : `${here}/`}${spec.replace(/\\/g, '/')}`);
      const hits = all.filter((p) => re.test(p));
      if (hits.length === 0) bad.push(spec);
      rels.push(...hits);
      continue;
    }
    const rel = relOf(ctx, spec);
    if (rel === undefined) bad.push(spec);
    else rels.push(rel);
  }
  return { rels, bad };
}

function trackingLabel(repo: GitRepo): string | undefined {
  return upstreamOf(repo, repo.branch);
}

// ───────────────────────────── status ─────────────────────────────

const LABEL: Record<FileChange['kind'], string> = { added: 'new file:   ', modified: 'modified:   ', deleted: 'deleted:    ' };

/** Untracked paths rolled up to their topmost untracked folder, as git lists them. */
function untrackedDisplay(ctx: Ctx, untracked: readonly string[]): string[] {
  const tracked = Object.keys(ctx.repo.index);
  const out = new Set<string>();
  for (const p of untracked) {
    const segs = p.split('/');
    let shownPath = p;
    for (let i = 1; i < segs.length; i += 1) {
      const prefix = segs.slice(0, i).join('/');
      if (!tracked.some((t) => t.startsWith(`${prefix}/`))) {
        shownPath = `${prefix}/`;
        break;
      }
    }
    out.add(shownPath);
  }
  return [...out].sort();
}

function trackingLines(ctx: Ctx): string {
  const up = trackingLabel(ctx.repo);
  if (!up || ctx.repo.branch === null) return '';
  const ab = aheadBehind(ctx.repo, ctx.repo.branch, up);
  if (!ab) return `Your branch is based on '${up}', but the upstream is gone.\n  (use "git branch --unset-upstream" to fixup)\n`;
  if (ab.ahead === 0 && ab.behind === 0) return `Your branch is up to date with '${up}'.\n`;
  if (ab.behind === 0) return `Your branch is ahead of '${up}' by ${plural(ab.ahead, 'commit')}.\n  (use "git push" to publish your local commits)\n`;
  if (ab.ahead === 0) return `Your branch is behind '${up}' by ${plural(ab.behind, 'commit')}, and can be fast-forwarded.\n  (use "git pull" to update your local branch)\n`;
  return `Your branch and '${up}' have diverged,\nand have ${ab.ahead} and ${ab.behind} different commits each, respectively.\n  (use "git pull" if you want to integrate the remote branch with yours)\n`;
}

function headLine(repo: GitRepo): string {
  return repo.branch !== null ? `On branch ${repo.branch}\n` : `HEAD detached at ${shortHash(repo.detachedAt ?? '')}\n`;
}

function longStatus(ctx: Ctx, st: GitStatus): string {
  const noCommits = headHash(ctx.repo) === null;
  let out = headLine(ctx.repo);
  const track = trackingLines(ctx);
  if (track !== '') out += `${track}\n`;
  if (noCommits) out += '\nNo commits yet\n\n';
  if (st.staged.length > 0) {
    out += `Changes to be committed:\n  (use "git ${noCommits ? 'rm --cached' : 'restore --staged'} <file>..." to unstage)\n`;
    for (const c of st.staged) out += `\t${LABEL[c.kind]}${shown(ctx, c.path)}\n`;
    out += '\n';
  }
  if (st.unstaged.length > 0) {
    const del = st.unstaged.some((c) => c.kind === 'deleted');
    out += `Changes not staged for commit:\n  (use "git ${del ? 'add/rm' : 'add'} <file>..." to update what will be committed)\n  (use "git restore <file>..." to discard changes in working directory)\n`;
    for (const c of st.unstaged) out += `\t${LABEL[c.kind]}${shown(ctx, c.path)}\n`;
    out += '\n';
  }
  if (st.untracked.length > 0) {
    out += `Untracked files:\n  (use "git add <file>..." to include in what will be committed)\n`;
    for (const p of untrackedDisplay(ctx, st.untracked)) out += `\t${shown(ctx, p)}\n`;
    out += '\n';
  }
  if (st.staged.length > 0) return out;
  if (st.unstaged.length > 0) return `${out}no changes added to commit (use "git add" and/or "git commit -a")\n`;
  if (st.untracked.length > 0) return `${out}nothing added to commit but untracked files present (use "git add" to track)\n`;
  if (noCommits) return `${out}nothing to commit (create/copy files and use "git add" to track)\n`;
  return `${out}nothing to commit, working tree clean\n`;
}

function shortStatus(ctx: Ctx, st: GitStatus, branch: boolean): string {
  let out = '';
  if (branch) {
    if (headHash(ctx.repo) === null) out += `## No commits yet on ${ctx.repo.branch ?? 'main'}\n`;
    else if (ctx.repo.branch === null) out += '## HEAD (no branch)\n';
    else {
      const up = trackingLabel(ctx.repo);
      const ab = up ? aheadBehind(ctx.repo, ctx.repo.branch, up) : undefined;
      const tags = ab ? [ab.ahead > 0 ? `ahead ${ab.ahead}` : '', ab.behind > 0 ? `behind ${ab.behind}` : ''].filter((s) => s !== '') : [];
      out += `## ${ctx.repo.branch}${up ? `...${up}` : ''}${up && !ab ? ' [gone]' : tags.length > 0 ? ` [${tags.join(', ')}]` : ''}\n`;
    }
  }
  const code: Record<FileChange['kind'], string> = { added: 'A', modified: 'M', deleted: 'D' };
  const rows = new Map<string, [string, string]>();
  for (const c of st.staged) rows.set(c.path, [code[c.kind], ' ']);
  for (const c of st.unstaged) rows.set(c.path, [rows.get(c.path)?.[0] ?? ' ', code[c.kind]]);
  for (const p of [...rows.keys()].sort()) {
    const [x, y] = rows.get(p) ?? [' ', ' '];
    out += `${x}${y} ${shown(ctx, p)}\n`;
  }
  for (const p of untrackedDisplay(ctx, st.untracked)) out += `?? ${shown(ctx, p)}\n`;
  return out;
}

function gitStatusCmd(run: Run, args: readonly string[]): void {
  const ctx = openRepo(run);
  if (!ctx) return;
  let short = false;
  let branch = false;
  for (const a of args) {
    if (a === '-s' || a === '--short') short = true;
    else if (a === '-b' || a === '--branch') branch = true;
    else if (a === '-sb' || a === '-bs') short = branch = true;
    else if (a === '--long') short = false;
    else if (a.startsWith('-')) {
      run.unsupported(`git status ${a} is not simulated; -s, -b and -sb are.`);
      return;
    }
  }
  const st = gitStatus(ctx.repo, run.vfs);
  run.out(short ? shortStatus(ctx, st, branch) : longStatus(ctx, st));
}

// ───────────────────────────── add / restore / reset / rm ─────────────────────────────

function gitAdd(run: Run, args: readonly string[]): void {
  const ctx = openRepo(run);
  if (!ctx) return;
  let force = false;
  let patch = false;
  let all = false;
  let update = false;
  let dryRun = false;
  const specs: string[] = [];
  let ended = false;
  for (const a of args) {
    if (!ended && a === '--') ended = true;
    else if (!ended && (a === '-f' || a === '--force')) force = true;
    else if (!ended && (a === '-p' || a === '--patch')) patch = true;
    else if (!ended && (a === '-A' || a === '--all')) all = true;
    else if (!ended && (a === '-u' || a === '--update')) update = true;
    else if (!ended && (a === '-n' || a === '--dry-run')) dryRun = true;
    else if (!ended && a.startsWith('-') && a !== '-') {
      run.err(`error: unknown option \`${a.replace(/^-+/, '')}'\nusage: git add [<options>] [--] <pathspec>...\n`);
      run.error('invalid-option', `git add: unknown option ${a}`);
      run.status = 129;
      return;
    } else specs.push(a);
  }
  if (patch) return addPatch(ctx, specs);
  if (all && specs.length === 0) specs.push(repoAbsolute(run.vfs, ctx.repo, ''));
  if (update) {
    // Only tracked files: modifications and deletions, never new files.
    const st = gitStatus(ctx.repo, run.vfs);
    const rels = st.unstaged.map((c) => c.path);
    if (rels.length > 0) ctx.repo = stagePaths(ctx.repo, run.vfs, rels).repo;
    save(ctx, 'add');
    return;
  }
  if (specs.length === 0) {
    run.err('Nothing specified, nothing added.\nhint: Maybe you wanted to say \'git add .\'?\nhint: Disable this message with "git config advice.addEmptyPathspec false"\n');
    run.status = 0;
    return;
  }
  const { rels, bad } = pathspecs(ctx, specs);
  const known = [...new Set([...Object.keys(worktree(run.vfs, ctx.repo)), ...Object.keys(ctx.repo.index)])];
  const missing = bad[0] ?? specs.find((spec) => {
    if (/[*?]/.test(spec)) return false;
    const rel = relOf(ctx, spec);
    return rel !== undefined && rel !== '' && !known.some((p) => p === rel || p.startsWith(`${rel}/`));
  });
  if (missing !== undefined) {
    fatal(run, `pathspec '${missing}' did not match any files`);
    return;
  }
  const result = stagePaths(ctx.repo, run.vfs, rels.map((r) => (r === '' ? '.' : r)), { force });
  if (dryRun) {
    for (const p of result.staged) run.out(`add '${p}'\n`);
    return;
  }
  ctx.repo = result.repo;
  if (result.ignored.length > 0) {
    run.err(`The following paths are ignored by one of your .gitignore files:\n${result.ignored.map((p) => shown(ctx, p)).join('\n')}\nhint: Use -f if you really want to add them.\nhint: Disable this message with "git config advice.addIgnoredFile false"\n`);
    run.status = 1;
  }
  save(ctx, 'add');
}

/** `git add -p`: one question per hunk, `y`/`n`/`a`/`d`/`q` (split and edit are not simulated). */
function addPatch(ctx: Ctx, specs: readonly string[]): void {
  const run = ctx.run;
  const st = gitStatus(ctx.repo, run.vfs);
  let rels = st.unstaged.filter((c) => c.kind === 'modified').map((c) => c.path);
  if (specs.length > 0) {
    const { rels: wanted, bad } = pathspecs(ctx, specs);
    if (bad.length > 0) {
      fatal(run, `pathspec '${bad[0]}' did not match any files`);
      return;
    }
    rels = rels.filter((p) => wanted.some((w) => w === '' || p === w || p.startsWith(`${w}/`)));
    if (rels.length === 0) {
      const untracked = st.untracked.filter((p) => wanted.includes(p));
      if (untracked.length > 0) run.note('git add -p only offers changes to tracked files; a new file needs a plain git add first (or git add -N).');
    }
  }
  if (rels.length === 0) {
    run.out('No changes.\n');
    return;
  }
  run.note('git add -p is simulated with the y, n, a, d and q answers; s (split) and e (edit) are not.');
  const wt = worktree(run.vfs, ctx.repo);
  let quit = false;
  for (const rel of rels) {
    if (quit) break;
    const oldText = ctx.repo.index[rel] ?? '';
    const newText = wt[rel] ?? '';
    const hunks = diffHunks(oldText, newText);
    const chosen: number[] = [];
    let rest: 'yes' | 'no' | null = null;
    run.out(`diff --git a/${rel} b/${rel}\nindex ${blobId(oldText)}..${blobId(newText)} 100644\n--- a/${rel}\n+++ b/${rel}\n`);
    for (let k = 0; k < hunks.length; k += 1) {
      const h = hunks[k]!;
      if (rest === 'yes') {
        chosen.push(k);
        continue;
      }
      if (rest === 'no') continue;
      run.out(`${hunkHeader(h)}\n${h.lines.join('\n')}\n`);
      const options = hunks.length === 1 ? 'y,n,q,a,d,e,?' : k === 0 ? 'y,n,q,a,d,j,J,g,/,e,?' : k === hunks.length - 1 ? 'y,n,q,a,d,K,g,/,e,?' : 'y,n,q,a,d,K,j,J,g,/,e,?';
      let answered = false;
      while (!answered) {
        const answer = run.ask(`(${k + 1}/${hunks.length}) Stage this hunk [${options}]? `).trim().toLowerCase();
        answered = true;
        if (answer === 'y') chosen.push(k);
        else if (answer === 'n') void 0;
        else if (answer === 'a') {
          chosen.push(k);
          rest = 'yes';
        } else if (answer === 'd') rest = 'no';
        else if (answer === 'q') {
          quit = true;
          rest = 'no';
        } else if (answer === '?') {
          run.out('y - stage this hunk\nn - do not stage this hunk\nq - quit; do not stage this hunk or any of the remaining ones\na - stage this hunk and all later hunks in the file\nd - do not stage this hunk or any of the later hunks in the file\n');
          answered = false;
        } else {
          run.note(`The answer '${answer}' (split, edit, jump, search) is not simulated; answer y, n, a, d or q.`);
          answered = false;
        }
      }
      if (quit) break;
    }
    if (chosen.length > 0) ctx.repo = { ...ctx.repo, index: { ...ctx.repo.index, [rel]: applyHunks(oldText, newText, chosen) } };
  }
  save(ctx, 'add');
}

function gitRestore(run: Run, args: readonly string[]): void {
  const ctx = openRepo(run);
  if (!ctx) return;
  const staged = args.includes('--staged') || args.includes('-S');
  const worktreeToo = args.includes('--worktree') || args.includes('-W');
  const specs = args.filter((a) => !a.startsWith('-'));
  if (specs.length === 0) {
    fatal(run, 'you must specify path(s) to restore');
    return;
  }
  const { rels, bad } = pathspecs(ctx, specs);
  if (bad.length > 0) {
    run.err(`error: pathspec '${bad[0]}' did not match any file(s) known to git\n`);
    run.status = 1;
    return;
  }
  const head = headTree(ctx.repo);
  const expand = (src: GitTree) => rels.flatMap((r) => Object.keys({ ...src, ...ctx.repo.index }).filter((p) => r === '' || p === r || p.startsWith(`${r}/`)));
  if (staged) {
    ctx.repo = unstagePaths(ctx.repo, expand(head));
    save(ctx, 'restore-staged');
    if (!worktreeToo) return;
  }
  const paths = expand(ctx.repo.index);
  const wt = worktree(run.vfs, ctx.repo);
  const to: Record<string, string> = { ...wt };
  for (const p of paths) {
    const src = ctx.repo.index[p];
    if (src === undefined) continue;
    to[p] = src;
  }
  setWorktree(ctx, writeWorktree(run.vfs, ctx.repo, wt, to, run.now));
  save(ctx, 'restore');
}

function gitReset(run: Run, args: readonly string[]): void {
  const ctx = openRepo(run);
  if (!ctx) return;
  if (args.some((a) => a === '--hard' || a === '--soft' || a === '--mixed' || a === '--keep' || a === '--merge')) {
    run.unsupported('git reset with a mode (--hard, --soft, --mixed) moves the branch and is not simulated; git reset <file> and git restore --staged <file> are.');
    return;
  }
  const specs = args.filter((a) => a !== '--' && a !== 'HEAD' && !a.startsWith('-'));
  const head = headTree(ctx.repo);
  const rels = specs.length === 0 ? Object.keys({ ...head, ...ctx.repo.index }) : pathspecs(ctx, specs).rels.flatMap((r) => Object.keys({ ...head, ...ctx.repo.index }).filter((p) => r === '' || p === r || p.startsWith(`${r}/`)));
  ctx.repo = unstagePaths(ctx.repo, rels);
  const st = gitStatus(ctx.repo, run.vfs);
  if (st.unstaged.length > 0) run.out(`Unstaged changes after reset:\n${st.unstaged.map((c) => `${c.kind === 'deleted' ? 'D' : 'M'}\t${shown(ctx, c.path)}`).join('\n')}\n`);
  save(ctx, 'reset');
}

function gitRm(run: Run, args: readonly string[]): void {
  const ctx = openRepo(run);
  if (!ctx) return;
  const cached = args.includes('--cached');
  const recursive = args.includes('-r');
  const specs = args.filter((a) => !a.startsWith('-'));
  if (specs.length === 0) {
    run.err('usage: git rm [-f | --force] [-n] [-r] [--cached] [--ignore-unmatch]\n');
    run.status = 129;
    return;
  }
  const { rels, bad } = pathspecs(ctx, specs);
  if (bad.length > 0) {
    fatal(run, `pathspec '${bad[0]}' did not match any files`);
    return;
  }
  const index: Record<string, string> = { ...ctx.repo.index };
  const removed: string[] = [];
  for (const r of rels) {
    const hits = Object.keys(index).filter((p) => p === r || p.startsWith(`${r}/`));
    if (hits.length === 0) {
      fatal(run, `pathspec '${shown(ctx, r)}' did not match any files`);
      return;
    }
    if (hits.some((p) => p !== r) && !recursive) {
      fatal(run, `not removing '${shown(ctx, r)}' recursively without -r`);
      return;
    }
    for (const p of hits) {
      delete index[p];
      removed.push(p);
    }
  }
  ctx.repo = { ...ctx.repo, index };
  for (const p of removed) run.out(`rm '${p}'\n`);
  if (!cached) {
    let vfs = run.vfs;
    const gone: string[] = [];
    for (const p of removed) {
      const abs = repoAbsolute(vfs, ctx.repo, p);
      const r = removeNode(vfs, abs);
      if (r.ok) {
        vfs = r.vfs;
        gone.push(abs);
      }
    }
    run.vfs = vfs;
    emitFs(run, { removed: gone });
  }
  save(ctx, 'rm');
}

// ───────────────────────────── commit ─────────────────────────────

function diffstatSummary(from: GitTree, to: GitTree): string {
  const changes = compareTrees(from, to);
  let ins = 0;
  let del = 0;
  for (const c of changes) {
    const n = lineCounts(from[c.path] ?? '', to[c.path] ?? '');
    ins += n.added;
    del += n.removed;
  }
  const parts = [` ${plural(changes.length, 'file')} changed`];
  if (ins > 0 || del === 0) parts.push(`${ins} insertion${ins === 1 ? '' : 's'}(+)`);
  if (del > 0 || ins === 0) parts.push(`${del} deletion${del === 1 ? '' : 's'}(-)`);
  return parts.join(', ');
}

function modeLines(from: GitTree, to: GitTree): string {
  return compareTrees(from, to)
    .filter((c) => c.kind !== 'modified')
    .map((c) => ` ${c.kind === 'added' ? 'create' : 'delete'} mode 100644 ${c.path}\n`)
    .join('');
}

/** ` src/app.ts | 2 +-` lines plus the summary, as merge and pull print them. */
function diffstat(from: GitTree, to: GitTree): string {
  const changes = compareTrees(from, to);
  if (changes.length === 0) return '';
  const width = Math.max(...changes.map((c) => c.path.length));
  const counts = changes.map((c) => lineCounts(from[c.path] ?? '', to[c.path] ?? ''));
  const numWidth = Math.max(...counts.map((n) => String(n.added + n.removed).length));
  const lines = changes.map((c, i) => {
    const n = counts[i]!;
    return ` ${c.path.padEnd(width)} | ${String(n.added + n.removed).padStart(numWidth)} ${'+'.repeat(n.added)}${'-'.repeat(n.removed)}`.trimEnd();
  });
  return `${lines.join('\n')}\n${diffstatSummary(from, to)}\n${modeLines(from, to)}`;
}

function gitCommit(run: Run, args: readonly string[]): void {
  const ctx = openRepo(run);
  if (!ctx) return;
  const messages: string[] = [];
  let all = false;
  let amend = false;
  let noEdit = false;
  let allowEmpty = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i] ?? '';
    if (a === '-m' || a === '--message') {
      const v = args[i + 1];
      if (v === undefined) {
        run.err("error: switch `m' requires a value\n");
        run.status = 129;
        return;
      }
      messages.push(v);
      i += 1;
    } else if (a.startsWith('--message=')) messages.push(a.slice(10));
    else if (/^-[a-zA-Z]+$/.test(a) && a.includes('m') && !a.startsWith('--')) {
      // Clustered flags such as -am "msg".
      for (const ch of a.slice(1)) {
        if (ch === 'a') all = true;
        else if (ch === 'm') {
          const v = args[i + 1];
          if (v === undefined) {
            run.err("error: switch `m' requires a value\n");
            run.status = 129;
            return;
          }
          messages.push(v);
          i += 1;
        } else {
          run.unsupported(`git commit -${ch} is not simulated.`);
          return;
        }
      }
    } else if (a === '-a' || a === '--all') all = true;
    else if (a === '--amend') amend = true;
    else if (a === '--no-edit') noEdit = true;
    else if (a === '--allow-empty') allowEmpty = true;
    else if (a.startsWith('-')) {
      run.unsupported(`git commit ${a} is not simulated; -m, -a, --amend and --no-edit are.`);
      return;
    } else {
      run.unsupported('git commit <paths> (committing only some files) is not simulated; stage them with git add, then git commit -m.');
      return;
    }
  }
  if (ctx.repo.branch === null) {
    run.unsupported('Committing on a detached HEAD is not simulated; switch to a branch first.');
    return;
  }
  const branch = ctx.repo.branch;
  const head = headHash(ctx.repo);
  const headCommit = head ? ctx.repo.commits[head] : undefined;
  if (messages.length === 0 && !(amend && noEdit)) {
    run.unsupported('git commit without -m opens an editor (vim, nano or Notepad), which the simulator does not run. Use git commit -m "message".');
    run.status = 1;
    return;
  }
  const message = amend && noEdit && messages.length === 0 ? (headCommit?.message ?? '') : messages.join('\n\n');
  if (message.trim() === '') {
    run.err('Aborting commit due to empty commit message.\n');
    run.error('usage', 'git commit: empty commit message');
    run.status = 1;
    return;
  }
  if (all) {
    const st = gitStatus(ctx.repo, run.vfs);
    const tracked = st.unstaged.map((c) => c.path);
    if (tracked.length > 0) ctx.repo = stagePaths(ctx.repo, run.vfs, tracked).repo;
  }
  const date = `${run.world.system.now.date} ${run.world.system.now.time}`;
  const author = `${ctx.repo.userName} <${ctx.repo.userEmail}>`;
  if (amend) {
    if (!headCommit) {
      fatal(run, 'You have nothing to amend.');
      return;
    }
    const parentTree = ctx.repo.commits[headCommit.parents[0] ?? '']?.tree ?? {};
    const c = makeCommit(headCommit.parents, ctx.repo.index, message, date, author);
    ctx.repo = { ...ctx.repo, commits: { ...ctx.repo.commits, [c.hash]: c }, branches: { ...ctx.repo.branches, [branch]: c.hash } };
    run.out(`[${ctx.repo.branch} ${shortHash(c.hash)}] ${message.split('\n')[0]}\n Date: ${gitDate(headCommit.date)}\n${diffstatSummary(parentTree, c.tree)}\n${modeLines(parentTree, c.tree)}`);
    run.note(HASH_NOTE);
    save(ctx, 'amend', branch);
    return;
  }
  const result = commitIndex(ctx.repo, message, date);
  if (!result.ok) {
    if (allowEmpty && head) {
      const c = makeCommit([head], ctx.repo.index, message, date, author);
      ctx.repo = { ...ctx.repo, commits: { ...ctx.repo.commits, [c.hash]: c }, branches: { ...ctx.repo.branches, [branch]: c.hash } };
      run.out(`[${ctx.repo.branch} ${shortHash(c.hash)}] ${message.split('\n')[0]}\n`);
      save(ctx, 'commit', branch);
      return;
    }
    run.out(longStatus(ctx, gitStatus(ctx.repo, run.vfs)));
    run.status = 1;
    return;
  }
  const parentTree = head ? (ctx.repo.commits[head]?.tree ?? {}) : {};
  ctx.repo = result.repo;
  const subject = message.split('\n')[0] ?? '';
  run.out(`[${ctx.repo.branch}${head ? '' : ' (root-commit)'} ${shortHash(result.commit.hash)}] ${subject}\n${diffstatSummary(parentTree, result.commit.tree)}\n${modeLines(parentTree, result.commit.tree)}`);
  run.note(HASH_NOTE);
  save(ctx, 'commit', branch);
}

// ───────────────────────────── log ─────────────────────────────

function decorations(repo: GitRepo, hash: string): string {
  const out: string[] = [];
  const head = headHash(repo);
  if (head === hash) out.push(repo.branch !== null ? `HEAD -> ${repo.branch}` : 'HEAD');
  for (const r of repo.remotes) for (const [b, tip] of Object.entries(r.branches).sort()) if (tip === hash) out.push(`${r.name}/${b}`);
  for (const [b, tip] of Object.entries(repo.branches).sort()) if (tip === hash && b !== repo.branch) out.push(b);
  return out.length > 0 ? ` (${out.join(', ')})` : '';
}

function allCommits(repo: GitRepo): Record<string, GitCommit> {
  const out: Record<string, GitCommit> = { ...repo.commits };
  for (const r of repo.remotes) Object.assign(out, r.commits);
  return out;
}

function patchText(from: GitTree, to: GitTree, paths?: readonly string[]): string {
  let out = '';
  for (const c of compareTrees(from, to)) {
    if (paths && paths.length > 0 && !paths.some((p) => p === '' || c.path === p || c.path.startsWith(`${p}/`))) continue;
    const a = from[c.path];
    const b = to[c.path];
    out += `diff --git a/${c.path} b/${c.path}\n`;
    if (c.kind === 'added') out += `new file mode 100644\nindex 0000000..${blobId(b)}\n--- /dev/null\n+++ b/${c.path}\n`;
    else if (c.kind === 'deleted') out += `deleted file mode 100644\nindex ${blobId(a)}..0000000\n--- a/${c.path}\n+++ /dev/null\n`;
    else out += `index ${blobId(a)}..${blobId(b)} 100644\n--- a/${c.path}\n+++ b/${c.path}\n`;
    for (const h of diffHunks(a ?? '', b ?? '')) out += `${hunkHeader(h)}\n${h.lines.join('\n')}\n`;
  }
  return out;
}

function gitLog(run: Run, args: readonly string[]): void {
  const ctx = openRepo(run);
  if (!ctx) return;
  let oneline = false;
  let graph = false;
  let patch = false;
  let all = false;
  let decorate = true;
  let max = Infinity;
  const refs: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i] ?? '';
    if (a === '--oneline') oneline = true;
    else if (a === '--graph') graph = true;
    else if (a === '-p' || a === '--patch' || a === '-u') patch = true;
    else if (a === '--all') all = true;
    else if (a === '--decorate') decorate = true;
    else if (a === '--no-decorate') decorate = false;
    else if (a === '-n' || a === '--max-count') {
      const v = Number(args[i + 1]);
      if (!Number.isInteger(v)) {
        fatal(run, `'${args[i + 1] ?? ''}': not an integer`);
        return;
      }
      max = v;
      i += 1;
    } else if (/^-n\d+$/.test(a)) max = Number(a.slice(2));
    else if (/^-\d+$/.test(a)) max = Number(a.slice(1));
    else if (a.startsWith('--max-count=')) max = Number(a.slice(12));
    else if (a === '--') break;
    else if (a.startsWith('-')) {
      run.unsupported(`git log ${a} is not simulated; --oneline, --graph, -n, -p and --all are.`);
      return;
    } else refs.push(a);
  }
  const commits = allCommits(ctx.repo);
  const starts: string[] = [];
  if (all) {
    starts.push(...Object.values(ctx.repo.branches));
    for (const r of ctx.repo.remotes) starts.push(...Object.values(r.branches));
  } else if (refs.length > 0) {
    for (const ref of refs) {
      const h = resolveRef(ctx.repo, ref);
      if (!h) {
        run.err(`fatal: ambiguous argument '${ref}': unknown revision or path not in the working tree.\nUse '--' to separate paths from revisions, like this:\n'git <command> [<revision>...] -- [<file>...]'\n`);
        run.status = 128;
        return;
      }
      starts.push(h);
    }
  } else {
    const h = headHash(ctx.repo);
    if (!h) {
      fatal(run, `your current branch '${ctx.repo.branch ?? 'main'}' does not have any commits yet`);
      return;
    }
    starts.push(h);
  }
  const reachable = new Set<string>();
  for (const s of starts) for (const h of ancestors(commits, s)) reachable.add(h);
  const list = [...reachable]
    .map((h) => commits[h]!)
    .sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : ancestors(commits, x.hash).has(y.hash) ? -1 : 1))
    .slice(0, max);
  const merges = list.some((c) => c.parents.length > 1);
  const prefix = graph ? '* ' : '';
  const pad = graph ? '| ' : '';
  let out = '';
  list.forEach((c, i) => {
    const deco = decorate ? decorations(ctx.repo, c.hash) : '';
    if (oneline) out += `${prefix}${shortHash(c.hash)}${deco} ${c.message.split('\n')[0]}\n`;
    else {
      if (i > 0) out += `${graph ? '|' : ''}\n`;
      out += `${prefix}commit ${c.hash}${deco}\n`;
      if (c.parents.length > 1) out += `${pad}Merge: ${c.parents.map(shortHash).join(' ')}\n`;
      out += `${pad}Author: ${c.author}\n${pad}Date:   ${gitDate(c.date)}\n${pad.trimEnd()}\n`;
      out += c.message.split('\n').map((l) => `${pad}    ${l}`.trimEnd()).join('\n') + '\n';
    }
    if (patch) {
      const parent = commits[c.parents[0] ?? '']?.tree ?? {};
      const text = patchText(parent, c.tree);
      if (text !== '') out += `\n${text}`;
    }
  });
  run.out(out);
  if (graph && merges) run.note('git log --graph: merge lines are drawn as a simple list here; real git draws the branch lines (|\\ and |/).');
  run.note(HASH_NOTE);
}

// ───────────────────────────── diff ─────────────────────────────

function gitDiff(run: Run, args: readonly string[]): void {
  const ctx = openRepo(run);
  if (!ctx) return;
  let staged = false;
  let nameOnly = false;
  let stat = false;
  const refs: string[] = [];
  const paths: string[] = [];
  let afterDash = false;
  for (const a of args) {
    if (afterDash) paths.push(a);
    else if (a === '--') afterDash = true;
    else if (a === '--staged' || a === '--cached') staged = true;
    else if (a === '--name-only') nameOnly = true;
    else if (a === '--stat') stat = true;
    else if (a.startsWith('-')) {
      run.unsupported(`git diff ${a} is not simulated; --staged, --cached, --name-only, --stat and refs are.`);
      return;
    } else if (a.includes('..')) refs.push(...a.split(/\.\.\.?/));
    else if (resolveRef(ctx.repo, a)) refs.push(a);
    else paths.push(a);
  }
  const { rels, bad } = pathspecs(ctx, paths);
  if (bad.length > 0) {
    run.err(`fatal: ambiguous argument '${bad[0]}': unknown revision or path not in the working tree.\nUse '--' to separate paths from revisions, like this:\n'git <command> [<revision>...] -- [<file>...]'\n`);
    run.status = 128;
    return;
  }
  const commits = allCommits(ctx.repo);
  const treeOf = (ref: string): GitTree => commits[resolveRef(ctx.repo, ref) ?? '']?.tree ?? {};
  const wt = worktree(run.vfs, ctx.repo);
  // Untracked files never appear in git diff; only tracked paths of the work tree count.
  const tracked = (tree: GitTree): GitTree => Object.fromEntries(Object.entries(wt).filter(([p]) => p in tree || p in ctx.repo.index));
  let from: GitTree;
  let to: GitTree;
  if (refs.length >= 2) {
    from = treeOf(refs[0]!);
    to = treeOf(refs[1]!);
  } else if (refs.length === 1) {
    from = treeOf(refs[0]!);
    to = staged ? ctx.repo.index : tracked(from);
  } else if (staged) {
    from = headTree(ctx.repo);
    to = ctx.repo.index;
  } else {
    from = ctx.repo.index;
    to = tracked(ctx.repo.index);
  }
  const keep = (p: string) => rels.length === 0 || rels.some((r) => r === '' || p === r || p.startsWith(`${r}/`));
  const changes = compareTrees(from, to).filter((c) => keep(c.path));
  if (nameOnly) {
    run.out(changes.map((c) => `${shown(ctx, c.path)}\n`).join(''));
    return;
  }
  if (stat) {
    const f: Record<string, string> = {};
    const t: Record<string, string> = {};
    for (const c of changes) {
      if (from[c.path] !== undefined) f[c.path] = from[c.path] ?? '';
      if (to[c.path] !== undefined) t[c.path] = to[c.path] ?? '';
    }
    run.out(diffstat(f, t).replace(/ (create|delete) mode .*\n/g, ''));
    return;
  }
  run.out(patchText(from, to, rels));
}

// ───────────────────────────── branch / switch / checkout / merge ─────────────────────────────

function gitBranch(run: Run, args: readonly string[]): void {
  const ctx = openRepo(run);
  if (!ctx) return;
  const flags = args.filter((a) => a.startsWith('-'));
  const names = args.filter((a) => !a.startsWith('-'));
  const del = flags.find((f) => f === '-d' || f === '-D' || f === '--delete');
  if (del) {
    const force = del === '-D' || flags.includes('--force') || flags.includes('-f');
    if (names.length === 0) {
      fatal(run, 'branch name required');
      return;
    }
    let status = 0;
    for (const name of names) {
      const tip = ctx.repo.branches[name];
      if (!tip) {
        run.err(`error: branch '${name}' not found.\n`);
        status = 1;
        continue;
      }
      if (name === ctx.repo.branch) {
        run.err(`error: Cannot delete branch '${name}' checked out at '${gitPath(run, ctx.repo.root)}'\n`);
        status = 1;
        continue;
      }
      if (!force && !isMerged(ctx.repo, name, headHash(ctx.repo))) {
        run.err(`error: the branch '${name}' is not fully merged.\nIf you are sure you want to delete it, run 'git branch -D ${name}'.\n`);
        run.error('usage', `git branch -d: ${name} is not fully merged`);
        status = 1;
        continue;
      }
      const branches = { ...ctx.repo.branches };
      delete branches[name];
      const upstream = { ...ctx.repo.upstream };
      delete upstream[name];
      ctx.repo = { ...ctx.repo, branches, upstream };
      run.out(`Deleted branch ${name} (was ${shortHash(tip)}).\n`);
      save(ctx, 'branch-deleted', name);
    }
    run.status = status;
    return;
  }
  if (flags.some((f) => f === '-m' || f === '-M' || f === '-c' || f === '-C' || f.startsWith('--set-upstream') || f === '-u')) {
    run.unsupported('Renaming, copying branches and setting upstreams with git branch are not simulated; git push -u sets an upstream.');
    return;
  }
  if (names.length > 0) {
    const [name, start] = names;
    if (!name) return;
    if (ctx.repo.branches[name]) {
      fatal(run, `a branch named '${name}' already exists`);
      return;
    }
    const at = start ? resolveRef(ctx.repo, start) : headHash(ctx.repo);
    if (!at) {
      fatal(run, start ? `not a valid object name: '${start}'` : `not a valid object name: '${ctx.repo.branch ?? 'HEAD'}'`);
      return;
    }
    const made = createBranch(ctx.repo, name, at);
    if (made) ctx.repo = made;
    save(ctx, 'branch-created', name);
    return;
  }
  const all = flags.includes('-a') || flags.includes('--all');
  const remotesOnly = flags.includes('-r') || flags.includes('--remotes');
  const verbose = flags.filter((f) => f === '-v' || f === '-vv' || f === '--verbose').length > 0;
  const lines: string[] = [];
  const local = Object.keys(ctx.repo.branches).sort();
  const remote = ctx.repo.remotes.flatMap((r) => Object.keys(r.branches).sort().map((b) => ({ name: `${r.name}/${b}`, tip: r.branches[b] ?? '' })));
  const width = Math.max(0, ...[...(remotesOnly ? [] : local), ...(all || remotesOnly ? remote.map((r) => (all ? `remotes/${r.name}` : r.name)) : [])].map((n) => n.length));
  const commits = allCommits(ctx.repo);
  const detail = (tip: string, branch?: string) => {
    if (!verbose) return '';
    const up = branch ? upstreamOf(ctx.repo, branch) : undefined;
    const ab = up && branch ? aheadBehind(ctx.repo, branch, up) : undefined;
    const track = flags.includes('-vv') && up ? `[${up}${ab && (ab.ahead || ab.behind) ? `: ${[ab.ahead ? `ahead ${ab.ahead}` : '', ab.behind ? `behind ${ab.behind}` : ''].filter((s) => s).join(', ')}` : ''}] ` : ab && (ab.ahead || ab.behind) ? `[${[ab.ahead ? `ahead ${ab.ahead}` : '', ab.behind ? `behind ${ab.behind}` : ''].filter((s) => s).join(', ')}] ` : '';
    return ` ${shortHash(tip)} ${track}${commits[tip]?.message.split('\n')[0] ?? ''}`;
  };
  if (!remotesOnly) {
    if (ctx.repo.branch === null) lines.push(`* (HEAD detached at ${shortHash(ctx.repo.detachedAt ?? '')})`);
    for (const b of local) lines.push(`${b === ctx.repo.branch ? '*' : ' '} ${verbose ? b.padEnd(width) : b}${detail(ctx.repo.branches[b] ?? '', b)}`);
  }
  if (all || remotesOnly) for (const r of remote) lines.push(`  ${verbose ? (all ? `remotes/${r.name}` : r.name).padEnd(width) : all ? `remotes/${r.name}` : r.name}${detail(r.tip)}`);
  if (lines.length > 0) run.out(`${lines.join('\n')}\n`);
}

function switchTo(ctx: Ctx, name: string, opts: { create: boolean; verb: 'switch' | 'checkout' }): void {
  const run = ctx.run;
  if (!opts.create && ctx.repo.branch === name) {
    run.err(`Already on '${name}'\n`);
    const track = trackingLines(ctx);
    if (track !== '') run.out(track);
    return;
  }
  let repo = ctx.repo;
  let tracked: string | undefined;
  if (!opts.create && !repo.branches[name]) {
    // DWIM: a branch that exists only on origin becomes a local tracking branch.
    const remote = repo.remotes.find((r) => r.branches[name]);
    if (remote) {
      const made = createBranch(repo, name, remote.branches[name]);
      if (made) repo = { ...made, upstream: { ...made.upstream, [name]: `${remote.name}/${name}` } };
      tracked = `${remote.name}/${name}`;
    } else {
      if (opts.verb === 'switch') fatal(run, `invalid reference: ${name}`);
      else {
        run.err(`error: pathspec '${name}' did not match any file(s) known to git\n`);
        run.status = 1;
      }
      return;
    }
  }
  if (opts.create && repo.branches[name]) {
    fatal(run, `a branch named '${name}' already exists`);
    return;
  }
  if (opts.create && headHash(repo) === null) {
    ctx.repo = { ...repo, branch: name };
    run.err(`Switched to a new branch '${name}'\n`);
    save(ctx, 'switch', name);
    return;
  }
  const r = switchBranch(repo, run.vfs, name, { create: opts.create });
  if (!r.ok) {
    if (r.reason === 'dirty') {
      run.err(`error: Your local changes to the following files would be overwritten by checkout:\n${(r.paths ?? []).map((p) => `\t${shown(ctx, p)}`).join('\n')}\nPlease commit your changes or stash them before you switch branches.\nAborting\n`);
      run.error('usage', 'git switch: local changes would be overwritten');
      run.status = 1;
    } else fatal(run, `invalid reference: ${name}`);
    return;
  }
  ctx.repo = r.repo;
  setWorktree(ctx, r.vfs);
  if (tracked) run.out(`branch '${name}' set up to track '${tracked}'.\n`);
  run.err(opts.create || tracked ? `Switched to a new branch '${name}'\n` : `Switched to branch '${name}'\n`);
  if (!opts.create) {
    const st = gitStatus(ctx.repo, run.vfs);
    const kept = [...st.staged, ...st.unstaged];
    if (kept.length > 0) run.out(kept.map((c) => `${c.kind === 'deleted' ? 'D' : c.kind === 'added' ? 'A' : 'M'}\t${shown(ctx, c.path)}`).join('\n') + '\n');
    const track = trackingLines(ctx);
    if (track !== '') run.out(track);
  }
  save(ctx, 'switch', name);
}

function gitSwitch(run: Run, args: readonly string[]): void {
  const ctx = openRepo(run);
  if (!ctx) return;
  const create = args.includes('-c') || args.includes('--create') || args.includes('-C');
  const names = args.filter((a) => !a.startsWith('-'));
  if (args.includes('-') ) {
    run.unsupported('git switch - (the previous branch) is not simulated; name the branch.');
    return;
  }
  if (names.length === 0) {
    fatal(run, 'missing branch or commit argument');
    return;
  }
  if (names.length > 1) {
    run.unsupported('git switch -c <branch> <start-point> is not simulated; switch to the start point first.');
    return;
  }
  switchTo(ctx, names[0]!, { create, verb: 'switch' });
}

function gitCheckout(run: Run, args: readonly string[]): void {
  const ctx = openRepo(run);
  if (!ctx) return;
  const dash = args.indexOf('--');
  if (dash >= 0) return gitRestore(run, args.slice(dash + 1));
  const create = args.includes('-b') || args.includes('-B');
  const names = args.filter((a) => !a.startsWith('-'));
  if (names.length === 0) {
    run.out(trackingLines(ctx));
    return;
  }
  const name = names[0]!;
  if (!create && !ctx.repo.branches[name] && !ctx.repo.remotes.some((r) => r.branches[name])) {
    // `git checkout file` restores the file from the index.
    const rel = relOf(ctx, name);
    if (rel !== undefined && (rel in ctx.repo.index || Object.keys(ctx.repo.index).some((p) => p.startsWith(`${rel}/`)))) {
      gitRestore(run, names);
      run.err(`Updated ${plural(names.length, 'path')} from the index\n`);
      return;
    }
    if (resolveRef(ctx.repo, name)) {
      run.unsupported('Checking out a commit (detached HEAD) is not simulated; switch to a branch.');
      return;
    }
  }
  switchTo(ctx, name, { create, verb: 'checkout' });
}

function gitMerge(run: Run, args: readonly string[]): void {
  const ctx = openRepo(run);
  if (!ctx) return;
  const names = args.filter((a) => !a.startsWith('-'));
  const flags = args.filter((a) => a.startsWith('-'));
  if (flags.some((f) => f !== '--ff-only' && f !== '--ff')) {
    run.unsupported(`git merge ${flags.join(' ')} is not simulated; plain git merge <branch> and --ff-only are.`);
    return;
  }
  const name = names[0];
  if (!name) {
    const up = trackingLabel(ctx.repo);
    if (!up) {
      fatal(run, 'No remote for the current branch.');
      return;
    }
    mergeRef(ctx, up, flags.includes('--ff-only') ? 'ff-only' : 'merge', `Merge remote-tracking branch '${up}'`);
    return;
  }
  if (!resolveRef(ctx.repo, name)) {
    run.err(`merge: ${name} - not something we can merge\n`);
    run.status = 1;
    return;
  }
  mergeRef(ctx, name, flags.includes('--ff-only') ? 'ff-only' : 'merge', `Merge branch '${name}'${ctx.repo.branch && ctx.repo.branch !== 'main' && ctx.repo.branch !== 'master' ? ` into ${ctx.repo.branch}` : ''}`);
}

function mergeRef(ctx: Ctx, ref: string, mode: 'ff-only' | 'merge' | 'rebase', message: string): boolean {
  const run = ctx.run;
  const theirs = resolveRef(ctx.repo, ref);
  if (!theirs) return false;
  const repo = { ...ctx.repo, commits: allCommits(ctx.repo) };
  const fromTree = headTree(repo);
  const result = integrate(repo, run.vfs, theirs, mode, { date: `${run.world.system.now.date} ${run.world.system.now.time}`, mergeMessage: message });
  if (!result.ok) {
    if (result.reason === 'dirty') {
      if (mode === 'rebase') {
        run.err('error: cannot pull with rebase: You have unstaged changes.\nerror: Please commit or stash them.\n');
        run.status = 128;
      } else {
        run.out(`Updating ${shortHash(headHash(repo) ?? '')}..${shortHash(theirs)}\n`);
        run.err(`error: Your local changes to the following files would be overwritten by merge:\n${result.paths.map((p) => `\t${shown(ctx, p)}`).join('\n')}\nPlease commit your changes or stash them before you merge.\nAborting\n`);
        run.status = 1;
      }
      run.error('usage', 'git: local changes would be overwritten');
      return false;
    }
    if (result.reason === 'diverged') {
      fatal(run, 'Not possible to fast-forward, aborting.');
      return false;
    }
    if (result.reason === 'conflict') {
      run.err(result.paths.map((p) => `Auto-merging ${p}\nCONFLICT (content): Merge conflict in ${p}\n`).join(''));
      run.unsupported(`This ${mode === 'rebase' ? 'rebase' : 'merge'} has conflicts (${result.paths.join(', ')}); resolving conflicts is not simulated, so nothing was changed.`);
      run.status = 1;
      return false;
    }
    fatal(run, `${ref}: not something we can merge`);
    return false;
  }
  if (result.kind === 'up-to-date') {
    run.out(mode === 'rebase' ? `Current branch ${repo.branch ?? ''} is up to date.\n` : 'Already up to date.\n');
    return true;
  }
  ctx.repo = result.repo;
  setWorktree(ctx, result.vfs);
  const toTree = headTree(ctx.repo);
  if (result.kind === 'fast-forward') run.out(`Updating ${shortHash(result.from ?? '')}..${shortHash(result.to)}\nFast-forward\n${diffstat(fromTree, toTree)}`);
  else if (result.kind === 'merge') run.out(`Merge made by the 'ort' strategy.\n${diffstat(fromTree, toTree)}`);
  else run.out(`Successfully rebased and updated refs/heads/${ctx.repo.branch ?? ''}.\n`);
  save(ctx, result.kind, ctx.repo.branch ?? undefined);
  return true;
}

// ───────────────────────────── fetch / pull / push ─────────────────────────────

function fetchLines(run: Run, remote: GitRemote, updates: readonly { branch: string; from: string | null; to: string }[], remoteName: string): void {
  if (updates.length === 0) return;
  let out = `From ${remote.url.replace(/\.git$/, '')}\n`;
  for (const u of updates) {
    const ref = `${remoteName}/${u.branch}`;
    out += u.from === null ? ` * [new branch]      ${u.branch.padEnd(10)} -> ${ref}\n` : `   ${shortHash(u.from)}..${shortHash(u.to)}  ${u.branch.padEnd(10)} -> ${ref}\n`;
  }
  run.err(out);
}

function doFetch(ctx: Ctx, remoteName: string): boolean {
  const run = ctx.run;
  const tracking = remoteOf(ctx.repo, remoteName);
  if (!tracking) {
    run.err(`fatal: '${remoteName}' does not appear to be a git repository\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\n`);
    run.status = 128;
    return false;
  }
  const fetched = fetchRemote(run.world.git, ctx.repo, remoteName);
  if (!fetched) return false;
  ctx.repo = fetched.repo;
  fetchLines(run, tracking, fetched.updates, remoteName);
  if (fetched.updates.length > 0) save(ctx, 'fetch', remoteName);
  return true;
}

function gitFetch(run: Run, args: readonly string[]): void {
  const ctx = openRepo(run);
  if (!ctx) return;
  const names = args.filter((a) => !a.startsWith('-'));
  doFetch(ctx, names[0] ?? 'origin');
}

const DIVERGENT_HINT = `hint: You have divergent branches and need to specify how to reconcile them.
hint: You can do so by running one of the following commands sometime before
hint: your next pull:
hint:
hint:   git config pull.rebase false  # merge
hint:   git config pull.rebase true   # rebase
hint:   git config pull.ff only       # fast-forward only
hint:
hint: You can replace "git config" with "git config --global" to set a default
hint: preference for all repositories. You can also pass --rebase, --no-rebase,
hint: or --ff-only on the command line to override the configured default per
hint: invocation.
`;

function gitPull(run: Run, args: readonly string[]): void {
  const ctx = openRepo(run);
  if (!ctx) return;
  let mode: 'default' | 'ff-only' | 'merge' | 'rebase' = 'default';
  for (const a of args) {
    if (a === '--ff-only') mode = 'ff-only';
    else if (a === '--rebase' || a === '-r') mode = 'rebase';
    else if (a === '--no-rebase' || a === '--no-ff' || a === '--ff') mode = 'merge';
    else if (a.startsWith('-')) {
      run.unsupported(`git pull ${a} is not simulated; --ff-only, --rebase and --no-rebase are.`);
      return;
    }
  }
  const names = args.filter((a) => !a.startsWith('-'));
  const branch = ctx.repo.branch;
  if (branch === null) {
    run.unsupported('Pulling on a detached HEAD is not simulated.');
    return;
  }
  let remoteName = names[0];
  let remoteBranch = names[1];
  if (!remoteName) {
    const up = upstreamOf(ctx.repo, branch);
    if (!up) {
      run.err(`There is no tracking information for the current branch.\nPlease specify which branch you want to merge with.\nSee git-pull(1) for details.\n\n    git pull <remote> <branch>\n\nIf you wish to set tracking information for this branch you can do so with:\n\n    git branch --set-upstream-to=origin/<branch> ${branch}\n\n`);
      run.error('usage', 'git pull: no tracking information');
      run.status = 1;
      return;
    }
    remoteName = up.slice(0, up.indexOf('/'));
    remoteBranch = up.slice(up.indexOf('/') + 1);
  }
  if (!doFetch(ctx, remoteName)) return;
  const target = remoteBranch ?? branch;
  const ref = `${remoteName}/${target}`;
  const theirs = resolveRef(ctx.repo, ref);
  if (!theirs) {
    fatal(run, `couldn't find remote ref ${target}`, 1);
    return;
  }
  const local = headHash(ctx.repo);
  const commits = allCommits(ctx.repo);
  const diverged = local !== null && !ancestors(commits, theirs).has(local) && !ancestors(commits, local).has(theirs);
  if (diverged && mode === 'default') {
    run.err(`${DIVERGENT_HINT}fatal: Need to specify how to reconcile divergent branches.\n`);
    run.error('usage', 'git pull: divergent branches');
    run.status = 128;
    return;
  }
  const tracking = remoteOf(ctx.repo, remoteName);
  mergeRef(ctx, ref, mode === 'default' ? 'merge' : mode, `Merge branch '${target}' of ${(tracking?.url ?? '').replace(/\.git$/, '')}`);
}

function gitPush(run: Run, args: readonly string[]): void {
  const ctx = openRepo(run);
  if (!ctx) return;
  let setUpstream = false;
  let force = false;
  let lease = false;
  for (const a of args) {
    if (a === '-u' || a === '--set-upstream') setUpstream = true;
    else if (a === '-f' || a === '--force') force = true;
    else if (a === '--force-with-lease' || a.startsWith('--force-with-lease=')) lease = true;
    else if (a.startsWith('-')) {
      run.unsupported(`git push ${a} is not simulated; -u, --force and --force-with-lease are.`);
      return;
    }
  }
  const names = args.filter((a) => !a.startsWith('-'));
  const current = ctx.repo.branch;
  let remoteName = names[0];
  let src = names[1];
  if (src?.includes(':')) {
    run.unsupported('Refspecs with a colon (src:dst) are not simulated; push a branch by name.');
    return;
  }
  if (!src) {
    if (current === null) {
      fatal(run, 'You are not currently on a branch.');
      return;
    }
    const up = upstreamOf(ctx.repo, current);
    if (!up && !setUpstream) {
      if (ctx.repo.remotes.length === 0) {
        run.err('fatal: No configured push destination.\nEither specify the URL from the command-line or configure a remote repository using\n\n    git remote add <name> <url>\n\nand then push using the remote name\n\n    git push <name>\n\n');
        run.status = 128;
        return;
      }
      run.err(`fatal: The current branch ${current} has no upstream branch.\nTo push the current branch and set the remote as upstream, use\n\n    git push --set-upstream ${remoteName ?? 'origin'} ${current}\n\nTo have this happen automatically for branches without a tracking\nupstream, see 'push.autoSetupRemote' in 'git help config'.\n\n`);
      run.error('usage', 'git push: no upstream branch');
      run.status = 128;
      return;
    }
    src = current;
    remoteName = remoteName ?? (up ? up.slice(0, up.indexOf('/')) : 'origin');
  }
  remoteName = remoteName ?? 'origin';
  const tracking = remoteOf(ctx.repo, remoteName);
  if (!tracking) {
    run.err(`fatal: '${remoteName}' does not appear to be a git repository\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\n`);
    run.status = 128;
    return;
  }
  const url = tracking.url;
  const local = ctx.repo.branches[src];
  if (!local) {
    run.err(`error: src refspec ${src} does not match any\nerror: failed to push some refs to '${url}'\n`);
    run.error('usage', `git push: src refspec ${src} does not match any`);
    run.status = 1;
    return;
  }
  const server = serverOf(run.world.git, ctx.repo, remoteName) ?? tracking;
  const theirs = server.branches[src] ?? null;
  const pad = `${src} -> ${src}`;
  const setUp = () => {
    if (!setUpstream) return;
    ctx.repo = { ...ctx.repo, upstream: { ...ctx.repo.upstream, [src]: `${remoteName}/${src}` } };
    run.out(`branch '${src}' set up to track '${remoteName}/${src}'.\n`);
  };
  if (theirs === local) {
    run.err('Everything up-to-date\n');
    setUp();
    save(ctx, 'push', src);
    return;
  }
  const known = theirs === null || !!ctx.repo.commits[theirs];
  const fastForward = theirs === null || ancestors(ctx.repo.commits, local).has(theirs);
  const trackedTip = tracking.branches[src] ?? null;
  if (!fastForward && !force && !lease) {
    run.err(
      `To ${url}\n ! [rejected]        ${pad} (${known ? 'non-fast-forward' : 'fetch first'})\nerror: failed to push some refs to '${url}'\n` +
        (known
          ? "hint: Updates were rejected because the tip of your current branch is behind\nhint: its remote counterpart. If you want to integrate the remote changes,\nhint: use 'git pull' before pushing again.\nhint: See the 'Note about fast-forwards' in 'git push --help' for details.\n"
          : "hint: Updates were rejected because the remote contains work that you do not\nhint: have locally. This is usually caused by another repository pushing to\nhint: the same ref. If you want to integrate the remote changes, use\nhint: 'git pull' before pushing again.\nhint: See the 'Note about fast-forwards' in 'git push --help' for details.\n"),
    );
    run.error('usage', 'git push: rejected (remote has new commits)');
    run.status = 1;
    return;
  }
  if (!fastForward && lease && !force && trackedTip !== theirs) {
    run.err(`To ${url}\n ! [rejected]        ${pad} (stale info)\nerror: failed to push some refs to '${url}'\n`);
    run.error('usage', 'git push --force-with-lease: stale info');
    run.status = 1;
    return;
  }
  // Upload: the server gets the branch tip and every commit it needs.
  const commits: Record<string, GitCommit> = { ...server.commits };
  for (const h of ancestors(ctx.repo.commits, local)) {
    const c = ctx.repo.commits[h];
    if (c) commits[h] = c;
  }
  const nextServer: GitRemote = { ...server, branches: { ...server.branches, [src]: local }, commits };
  const realServer = findServer(run.world.git, url);
  if (realServer) run.updateWorld((w) => ({ ...w, git: replaceServer(w.git, nextServer) }));
  ctx.repo = { ...ctx.repo, remotes: ctx.repo.remotes.map((r) => (r.name === remoteName ? { ...r, branches: { ...r.branches, [src]: local }, commits: { ...r.commits, ...commits } } : r)) };
  let line: string;
  if (theirs === null) line = ` * [new branch]      ${pad}`;
  else if (!fastForward) line = ` + ${shortHash(theirs)}...${shortHash(local)} ${pad} (forced update)`;
  else line = `   ${shortHash(theirs)}..${shortHash(local)}  ${pad}`;
  run.err(`To ${url}\n${line}\n`);
  setUp();
  save(ctx, !fastForward ? 'force-push' : 'push', src);
}

// ───────────────────────────── stash ─────────────────────────────

function stashId(entry: GitStashEntry): string {
  return sha256(`stash ${entry.message}\n${JSON.stringify(entry.worktree)}\n${entry.base ?? ''}`).slice(0, 40);
}

function stashIndex(arg: string | undefined): number | undefined {
  if (arg === undefined) return 0;
  const m = /^(?:stash@\{(\d+)\}|(\d+))$/.exec(arg);
  if (!m) return undefined;
  return Number(m[1] ?? m[2]);
}

function gitStash(run: Run, args: readonly string[]): void {
  const ctx = openRepo(run);
  if (!ctx) return;
  const sub = args[0] && !args[0].startsWith('-') ? args[0] : 'push';
  const rest = args[0] && !args[0].startsWith('-') ? args.slice(1) : args;
  switch (sub) {
    case 'push':
    case 'save': {
      let message: string | undefined;
      let untracked = false;
      for (let i = 0; i < rest.length; i += 1) {
        const a = rest[i] ?? '';
        if (a === '-m' || a === '--message') {
          message = rest[i + 1];
          i += 1;
        } else if (a === '-u' || a === '--include-untracked') untracked = true;
        else if (a === '-a' || a === '--all') untracked = true;
        else if (sub === 'save' && !a.startsWith('-')) {
          message = rest.slice(i).join(' ');
          break;
        } else if (a.startsWith('-')) {
          run.unsupported(`git stash ${a} is not simulated; -m, -u and --include-untracked are.`);
          return;
        } else {
          run.unsupported('git stash push <pathspec> (stashing only some files) is not simulated.');
          return;
        }
      }
      const head = headHash(ctx.repo);
      if (!head) {
        run.err("You do not have the initial commit yet\n");
        run.status = 1;
        return;
      }
      const subject = ctx.repo.commits[head]?.message.split('\n')[0] ?? '';
      const label = message !== undefined ? `On ${ctx.repo.branch ?? '(no branch)'}: ${message}` : `WIP on ${ctx.repo.branch ?? '(no branch)'}: ${shortHash(head)} ${subject}`;
      const saved = stashSave(ctx.repo, run.vfs, label, { includeUntracked: untracked });
      if (!saved) {
        run.out('No local changes to save\n');
        return;
      }
      ctx.repo = saved.repo;
      setWorktree(ctx, saved.vfs);
      run.out(`Saved working directory and index state ${label}\n`);
      save(ctx, 'stash');
      return;
    }
    case 'list': {
      run.out(ctx.repo.stash.map((s, i) => `stash@{${i}}: ${s.message}\n`).join(''));
      return;
    }
    case 'pop':
    case 'apply': {
      const n = stashIndex(rest.find((a) => !a.startsWith('-')));
      if (n === undefined || (ctx.repo.stash.length > 0 && !ctx.repo.stash[n])) {
        run.err(`error: ${rest[0] ?? ''} is not a valid reference\n`);
        run.status = 1;
        return;
      }
      if (ctx.repo.stash.length === 0) {
        run.err('No stash entries found.\n');
        run.status = 1;
        return;
      }
      const entry = ctx.repo.stash[n]!;
      const r = stashApply(ctx.repo, run.vfs, n, sub === 'pop');
      if (!r.ok) {
        if (r.reason === 'untracked-exists') run.err(`${r.paths.map((p) => `${shown(ctx, p)} already exists, no checkout`).join('\n')}\nerror: could not restore untracked files from stash\n`);
        else run.err(`error: Your local changes to the following files would be overwritten by merge:\n${r.paths.map((p) => `\t${shown(ctx, p)}`).join('\n')}\nPlease commit your changes or stash them before you merge.\nAborting\n`);
        if (sub === 'pop') run.out('The stash entry is kept in case you need it again.\n');
        run.status = 1;
        return;
      }
      ctx.repo = r.repo;
      setWorktree(ctx, r.vfs);
      run.out(longStatus(ctx, gitStatus(ctx.repo, run.vfs)));
      if (sub === 'pop') run.out(`Dropped refs/stash@{${n}} (${stashId(entry)})\n`);
      save(ctx, sub === 'pop' ? 'stash-pop' : 'stash-apply');
      return;
    }
    case 'drop': {
      const n = stashIndex(rest[0]);
      if (ctx.repo.stash.length === 0) {
        run.err('No stash entries found.\n');
        run.status = 1;
        return;
      }
      if (n === undefined || !ctx.repo.stash[n]) {
        run.err(`error: ${rest[0] ?? ''} is not a valid reference\n`);
        run.status = 1;
        return;
      }
      const entry = ctx.repo.stash[n]!;
      ctx.repo = { ...ctx.repo, stash: ctx.repo.stash.filter((_, i) => i !== n) };
      run.out(`Dropped refs/stash@{${n}} (${stashId(entry)})\n`);
      save(ctx, 'stash-drop');
      return;
    }
    case 'clear':
      ctx.repo = { ...ctx.repo, stash: [] };
      save(ctx, 'stash-clear');
      return;
    case 'show': {
      const n = stashIndex(rest.find((a) => !a.startsWith('-')));
      const entry = n === undefined ? undefined : ctx.repo.stash[n];
      if (!entry) {
        run.err('No stash entries found.\n');
        run.status = 1;
        return;
      }
      const base = entry.base ? (ctx.repo.commits[entry.base]?.tree ?? {}) : {};
      const tracked = Object.fromEntries(Object.entries(entry.worktree).filter(([p]) => p in entry.index || p in base));
      run.out(rest.includes('-p') ? patchText(base, tracked) : diffstat(base, tracked).replace(/ (create|delete) mode .*\n/g, ''));
      return;
    }
    default:
      run.err(`error: unknown subcommand: \`${sub}'\nusage: git stash list [<log-options>]\n   or: git stash show [-u | --include-untracked | --only-untracked] [<diff-options>] [<stash>]\n   or: git stash drop [-q | --quiet] [<stash>]\n   or: git stash pop [--index] [-q | --quiet] [<stash>]\n   or: git stash apply [--index] [-q | --quiet] [<stash>]\n   or: git stash push [-p | --patch] [-S | --staged] [-k | --[no-]keep-index] [-q | --quiet]\n`);
      run.status = 129;
  }
}

// ───────────────────────────── clone / init / remote / config ─────────────────────────────

function gitClone(run: Run, args: readonly string[]): void {
  const flags = args.filter((a) => a.startsWith('-'));
  if (flags.length > 0) {
    run.unsupported(`git clone ${flags.join(' ')} is not simulated; git clone <url> [<folder>] is.`);
    return;
  }
  const [url, dirArg] = args;
  if (!url) {
    run.err('fatal: You must specify a repository to clone.\n\nusage: git clone [<options>] [--] <repo> [<dir>]\n');
    run.status = 129;
    return;
  }
  const name = dirArg ?? (normalizeUrl(url).split('/').pop() ?? 'repo');
  const dest = run.resolve(name);
  if (dest === undefined) {
    fatal(run, `could not create work tree dir '${name}': No such file or directory`);
    return;
  }
  const existing = lookup(run.vfs, dest)?.node;
  if (existing && (existing.kind !== 'dir' || existing.children.length > 0)) {
    fatal(run, `destination path '${name}' already exists and is not an empty directory.`);
    return;
  }
  const scp = /^[^@/]+@[^:]+:/.test(url) || url.startsWith('ssh://');
  const host = normalizeUrl(url).split('/')[0] ?? '';
  run.err(`Cloning into '${name}'...\n`);
  const server = findServer(run.world.git, url);
  if (!server) {
    if (!/(^|\.)lab\.example$/.test(host)) {
      if (scp) run.err(`ssh: Could not resolve hostname ${host}: Name or service not known\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\n`);
      else run.err(`fatal: unable to access '${url.replace(/\/?$/, '/')}': Could not resolve host: ${host}\n`);
    } else if (scp) run.err('ERROR: Repository not found.\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\n');
    else run.err(`fatal: repository '${url.replace(/\/?$/, '/')}' not found\n`);
    run.error('no-such-path', `git clone: repository ${url} not found`);
    run.status = 128;
    return;
  }
  const branch = server.branches['main'] ? 'main' : (Object.keys(server.branches)[0] ?? 'main');
  const tip = server.branches[branch] ?? null;
  const tree = tip ? (server.commits[tip]?.tree ?? {}) : {};
  const made = mkdirRecursive(run.vfs, joinPath(dest, '.git', run.vfs.style));
  if ('error' in made) {
    fatal(run, `could not create work tree dir '${name}'`);
    return;
  }
  const identity = run.world.git.repos[0];
  const repo: GitRepo = {
    root: run.canonical(dest),
    branch,
    detachedAt: null,
    branches: tip ? { [branch]: tip } : {},
    commits: { ...server.commits },
    index: { ...tree },
    remotes: [{ name: 'origin', url, branches: { ...server.branches }, commits: { ...server.commits } }],
    upstream: tip ? { [branch]: `origin/${branch}` } : {},
    stash: [],
    userName: identity?.userName ?? run.world.identity.user,
    userEmail: identity?.userEmail ?? `${run.world.identity.user}@lab.example`,
  };
  const before = snapshot(run.vfs, dest);
  run.vfs = writeWorktree(made.vfs, repo, {}, tree, run.now);
  emitSnapshotDiff(run, before, snapshot(run.vfs, dest));
  if (!tip) run.err('warning: You appear to have cloned an empty repository.\n');
  if (scp) run.note('The lab already trusts lab.example and has your SSH key registered, so no host-key or passphrase question is asked.');
  run.updateWorld((w) => ({ ...w, git: replaceRepo(w.git, repo) }));
  run.emit({ type: 'git-changed', repo: repo.root, action: 'clone', ref: branch });
}

function gitInit(run: Run, args: readonly string[]): void {
  const names = args.filter((a) => !a.startsWith('-'));
  if (args.some((a) => a.startsWith('-') && a !== '-q' && a !== '--quiet')) {
    run.unsupported('git init options (--bare, -b, --template) are not simulated; plain git init [folder] is.');
    return;
  }
  const dir = names[0] ? run.resolve(names[0]) : run.cwd;
  if (dir === undefined) return;
  const gitDir = joinPath(dir, '.git', run.vfs.style);
  const existing = run.world.git.repos.find((r) => run.canonical(r.root) === run.canonical(dir));
  if (existing) {
    run.out(`Reinitialized existing Git repository in ${gitPath(run, run.canonical(gitDir))}/\n`);
    return;
  }
  const made = mkdirRecursive(run.vfs, gitDir);
  if ('error' in made) return;
  run.vfs = made.vfs;
  emitFs(run, { created: made.created });
  const identity = run.world.git.repos[0];
  const repo: GitRepo = {
    root: run.canonical(dir),
    branch: 'main',
    detachedAt: null,
    branches: {},
    commits: {},
    index: {},
    remotes: [],
    upstream: {},
    stash: [],
    userName: identity?.userName ?? run.world.identity.user,
    userEmail: identity?.userEmail ?? `${run.world.identity.user}@lab.example`,
  };
  run.updateWorld((w) => ({ ...w, git: replaceRepo(w.git, repo) }));
  run.emit({ type: 'git-changed', repo: repo.root, action: 'init', ref: 'main' });
  run.out(`Initialized empty Git repository in ${gitPath(run, run.canonical(gitDir))}/\n`);
  run.note('The lab sets init.defaultBranch=main, so git does not print its hint about the default branch name.');
}

function gitRemote(run: Run, args: readonly string[]): void {
  const ctx = openRepo(run);
  if (!ctx) return;
  if (args.length === 0) {
    run.out(ctx.repo.remotes.map((r) => `${r.name}\n`).join(''));
    return;
  }
  if (args[0] === '-v' || args[0] === '--verbose') {
    run.out(ctx.repo.remotes.map((r) => `${r.name}\t${r.url} (fetch)\n${r.name}\t${r.url} (push)\n`).join(''));
    return;
  }
  if (args[0] === 'add' && args[1] && args[2]) {
    if (remoteOf(ctx.repo, args[1])) {
      run.err(`error: remote ${args[1]} already exists.\n`);
      run.status = 3;
      return;
    }
    const server = findServer(run.world.git, args[2]);
    ctx.repo = { ...ctx.repo, remotes: [...ctx.repo.remotes, { name: args[1], url: args[2], branches: {}, commits: {} }] };
    if (!server) run.note('No repository answers at that URL in the lab; fetch and push to it will fail.');
    save(ctx, 'remote-add', args[1]);
    return;
  }
  run.unsupported('Only git remote, git remote -v and git remote add <name> <url> are simulated.');
}

function gitConfig(run: Run, args: readonly string[]): void {
  const keys = args.filter((a) => !a.startsWith('--'));
  const [key, value] = keys;
  const repo = findRepo(run.world.git, run.vfs, run.cwd);
  if (key === 'user.name' || key === 'user.email') {
    if (!repo) {
      if (value === undefined) run.out(key === 'user.name' ? `${run.world.identity.user}\n` : `${run.world.identity.user}@lab.example\n`);
      else run.note('Outside a repository the setting would go to ~/.gitconfig; the simulator keeps identities per repository.');
      return;
    }
    if (value === undefined) {
      run.out(`${key === 'user.name' ? repo.userName : repo.userEmail}\n`);
      return;
    }
    const ctx: Ctx = { run, repo: key === 'user.name' ? { ...repo, userName: value } : { ...repo, userEmail: value } };
    save(ctx, 'config');
    return;
  }
  run.unsupported('git config is simulated for user.name and user.email only.');
}

// ───────────────────────────── Dispatcher ─────────────────────────────

const USAGE = `usage: git [-v | --version] [-h | --help] [-C <path>] [-c <name>=<value>]
           [--exec-path[=<path>]] [--html-path] [--man-path] [--info-path]
           [-p | --paginate | -P | --no-pager] [--no-replace-objects] [--no-lazy-fetch]
           [--no-optional-locks] [--no-advice] [--bare] [--git-dir=<path>]
           [--work-tree=<path>] [--namespace=<name>] [--config-env=<name>=<envvar>]
           <command> [<args>]
`;

const SUBCOMMANDS: Readonly<Record<string, (run: Run, args: readonly string[]) => void>> = {
  status: gitStatusCmd,
  add: gitAdd,
  restore: gitRestore,
  reset: gitReset,
  rm: gitRm,
  commit: gitCommit,
  log: gitLog,
  diff: gitDiff,
  branch: gitBranch,
  switch: gitSwitch,
  checkout: gitCheckout,
  merge: gitMerge,
  fetch: gitFetch,
  pull: gitPull,
  push: gitPush,
  stash: gitStash,
  clone: gitClone,
  init: gitInit,
  remote: gitRemote,
  config: gitConfig,
};

function versionFor(run: Run): string {
  if (run.dialect === 'cmd' || run.dialect === 'pwsh') return 'git version 2.45.2.windows.1';
  if (run.dialect === 'zsh') return 'git version 2.45.2';
  return 'git version 2.43.0';
}

export function gitCommand() {
  return def(
    'git',
    'external',
    [
      'commit ids are SHA-256 based, not SHA-1',
      'no pager: long output is printed at once',
      'network progress lines (Enumerating objects, Receiving objects)',
      'merge and rebase conflicts (reported, nothing is changed)',
      'git add -p split (s) and edit (e)',
      'the editor opened by git commit without -m',
      'nested .gitignore files and global excludes',
    ],
    (args: readonly WordToken[], run: Run) => {
      const values = args.map((a) => a.value);
      let i = 0;
      while (values[i] === '--no-pager' || values[i] === '-P') i += 1;
      const sub = values[i];
      const rest = values.slice(i + 1);
      if (sub === undefined) {
        run.out(`${USAGE}\nThese are common Git commands used in various situations:\n\nstart a working area (see also: git help tutorial)\n   clone     Clone a repository into a new directory\n   init      Create an empty Git repository or reinitialize an existing one\n\nwork on the current change (see also: git help everyday)\n   add       Add file contents to the index\n   restore   Restore working tree files\n   rm        Remove files from the working tree and from the index\n\nexamine the history and state (see also: git help revisions)\n   diff      Show changes between commits, commit and working tree, etc\n   log       Show commit logs\n   status    Show the working tree status\n\ngrow, mark and tweak your common history\n   branch    List, create, or delete branches\n   commit    Record changes to the repository\n   merge     Join two or more development histories together\n   switch    Switch branches\n\ncollaborate (see also: git help workflows)\n   fetch     Download objects and refs from another repository\n   pull      Fetch from and integrate with another repository or a local branch\n   push      Update remote refs along with associated objects\n`);
        run.status = 1;
        return;
      }
      if (sub === '--version' || sub === '-v' || sub === 'version') {
        run.out(`${versionFor(run)}\n`);
        return;
      }
      if (sub === '--help' || sub === '-h' || sub === 'help' || rest.includes('--help')) {
        run.unsupported('git help opens the manual page (or a browser on Windows); it is not simulated. git <command> -h style usage is printed on errors.');
        return;
      }
      if (sub.startsWith('-')) {
        run.unsupported(`The global option ${sub} is not simulated; run git from inside the repository folder.`);
        return;
      }
      const handler = SUBCOMMANDS[sub];
      if (handler) {
        handler(run, rest);
        return;
      }
      if (UNSIMULATED.has(sub)) {
        run.unsupported(`git ${sub} is a real git command, but the simulator does not cover it yet.`);
        return;
      }
      run.err(`git: '${sub}' is not a git command. See 'git --help'.\n`);
      run.error('command-not-found', `git: '${sub}' is not a git command`);
      run.status = 1;
    },
    true,
  );
}

/** Commits on the server branch that the repository's HEAD does not contain (custom checks). */
export function missingFromHead(repo: GitRepo, serverTip: string | null): GitCommit[] {
  return commitsBetween({ ...repo.commits }, headHash(repo), serverTip);
}

