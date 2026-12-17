/**
 * Folder synchronisation: rsync on Linux (3.2.7 wording) and macOS (2.6.9 wording) with -a -r -v -n -z
 * -h -P, --dry-run, --delete, --exclude and the trailing-slash rule, locally or to `user@lab.example:`
 * (the SSH hop is simulated); robocopy on Windows (both shells) with /E /S /MIR /PURGE /L /XD /XF /NFL
 * /NDL /NJH /NJS, its header, per-file lines, summary table and exit codes (0, 1, 2, 3, 8, 16).
 *
 * Only content is compared (no timestamps, permissions or checksums); byte counts and speeds are
 * deterministic estimates.
 */
import type { Run } from '../../exec.ts';
import type { Vfs, VfsNode } from '../../types.ts';
import { formatPath, lookup, mkdirRecursive, putFile, removeNode, segmentsOf } from '../../vfs.ts';
import { findRemoteHost, storedHostVfs, withHostVfs } from '../../world/remote.ts';
import type { CommandTable } from '../types.ts';
import { def, emitFs, longDate, thousands } from './shared.ts';

interface Item {
  readonly rel: string;
  readonly kind: 'file' | 'dir';
  readonly content?: string;
}

function bytes(s: string): number {
  return new TextEncoder().encode(s).length;
}

function walk(node: VfsNode, rel: string, out: Item[], skip: (rel: string, name: string) => boolean): void {
  if (node.kind !== 'dir') return;
  for (const c of [...node.children].sort((a, b) => a.name.localeCompare(b.name))) {
    const r = rel === '' ? c.name : `${rel}/${c.name}`;
    if (skip(r, c.name)) continue;
    if (c.kind === 'dir') {
      out.push({ rel: r, kind: 'dir' });
      walk(c, r, out, skip);
    } else if (c.kind === 'file') out.push({ rel: r, kind: 'file', content: c.content });
  }
}

function join(vfs: Vfs, base: string, rel: string): string {
  return formatPath([...segmentsOf(base, vfs.style), ...rel.split('/').filter((s) => s !== '')], vfs.style);
}

function globRe(p: string): RegExp {
  return new RegExp(`^${p.replace(/\/+$/, '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
}

// ───────────────────────────── rsync ─────────────────────────────

interface Endpoint {
  readonly host: string | null;
  readonly path: string;
  readonly trailing: boolean;
  readonly raw: string;
}

function parseEndpoint(run: Run, raw: string): Endpoint | { error: string } {
  const m = /^(?:([^@/:]+)@)?([A-Za-z0-9.-]+):(.*)$/.exec(raw);
  if (m) {
    const host = m[2] ?? '';
    const def0 = findRemoteHost(run.world.remote, host);
    if (!def0) return { error: host };
    const home = `/home/${def0.user}`;
    const p = m[3] ?? '';
    const abs = p === '' || p === '~' ? home : p.startsWith('/') ? p : p.startsWith('~/') ? `${home}/${p.slice(2)}` : `${home}/${p}`;
    return { host: def0.name, path: abs.replace(/\/+$/, '') || '/', trailing: p.endsWith('/') || p === '', raw };
  }
  const abs = run.resolve(raw);
  return { host: null, path: abs ?? raw, trailing: /[\\/]$/.test(raw) || raw === '.' || raw.endsWith('/.'), raw };
}

function stamp(run: Run) {
  return { date: run.world.system.now.date, time: run.world.system.now.time.slice(0, 5) };
}

function vfsOf(run: Run, host: string | null): Vfs | undefined {
  return host === null ? run.vfs : storedHostVfs(run.world, run.vfs, host, stamp(run));
}

function setVfsOf(run: Run, host: string | null, vfs: Vfs): void {
  if (host === null) {
    run.vfs = vfs;
    return;
  }
  const ctx = withHostVfs({ vfs: run.vfs, cwd: run.cwd, prevCwd: null, world: run.world }, host, vfs);
  run.updateWorld(() => ctx.world);
}

function rsyncCommand(modern: boolean) {
  return def('rsync', 'external', ['timestamps, permissions and checksums (files are compared by content)', 'partial transfers and --progress bars', 'daemon mode (rsync://)', 'byte counts and speeds are estimates'], (args, run) => {
    const v = args.map((a) => a.value);
    let recursive = false;
    let verbose = false;
    let dry = false;
    let del = false;
    const excludes: RegExp[] = [];
    const ops: string[] = [];
    for (let i = 0; i < v.length; i += 1) {
      const a = v[i] ?? '';
      if (a === '--dry-run') dry = true;
      else if (a === '--delete' || a === '--delete-after' || a === '--delete-before') del = true;
      else if (a === '--archive' || a === '--recursive') recursive = true;
      else if (a === '--verbose') verbose = true;
      else if (a.startsWith('--exclude=')) excludes.push(globRe(a.slice(10)));
      else if (a === '--exclude') excludes.push(globRe(v[++i] ?? ''));
      else if (a === '-e' || a === '--rsh') i += 1;
      else if (a === '--progress' || a === '--human-readable' || a === '--compress' || a === '--partial' || a === '--stats') continue;
      else if (/^-[avnrzhPlptgoD]+$/.test(a)) {
        recursive ||= a.includes('a') || a.includes('r');
        verbose ||= a.includes('v');
        dry ||= a.includes('n');
      } else if (a.startsWith('-')) {
        run.unsupported(`rsync ${a} is not simulated; -a -r -v -n -z -h -P, --dry-run, --delete and --exclude are.`);
        return;
      } else ops.push(a);
    }
    const trailer = modern ? '[sender=3.2.7]' : '[sender=2.6.9]';
    if (ops.length < 2) {
      if (ops.length === 1) {
        run.unsupported('rsync with a single path lists files like ls -l; only copying (source and destination) is simulated.');
        return;
      }
      run.out(modern ? 'rsync  version 3.2.7  protocol version 31\nUsage: rsync [OPTION]... SRC [SRC]... DEST\n' : 'rsync  version 2.6.9  protocol version 29\nUsage: rsync [OPTION]... SRC [SRC]... DEST\n');
      run.status = 1;
      return;
    }
    const eps = ops.map((o) => parseEndpoint(run, o));
    for (const e of eps) {
      if ('error' in e) {
        run.err(`ssh: Could not resolve hostname ${e.error}: ${modern ? 'Name or service not known' : 'nodename nor servname provided, or not known'}\nrsync: connection unexpectedly closed (0 bytes received so far) [sender]\nrsync error: unexplained error (code 255) at io.c(231) ${trailer}\n`);
        run.error('no-such-path', `ssh: Could not resolve hostname ${e.error}`);
        run.status = 255;
        return;
      }
    }
    const endpoints = eps as Endpoint[];
    const dest = endpoints[endpoints.length - 1]!;
    const srcs = endpoints.slice(0, -1);
    if (srcs.some((s) => s.host !== null) && dest.host !== null) {
      run.err('The source and destination cannot both be remote.\nrsync error: syntax or usage error (code 1) at main.c(1428) [Receiver=3.2.7]\n');
      run.error('usage', 'The source and destination cannot both be remote.');
      run.status = 1;
      return;
    }
    if (dest.host !== null || srcs.some((s) => s.host !== null)) run.note('The SSH hop to lab.example is simulated: no password or key is asked.');
    let destVfs = vfsOf(run, dest.host);
    if (!destVfs) return;
    const lines: string[] = [];
    const deletions: string[] = [];
    let changedBytes = 0;
    let totalBytes = 0;
    let items = 0;
    const createdLocal: string[] = [];
    const modifiedLocal: string[] = [];
    const removedLocal: string[] = [];
    const destNode = lookup(destVfs, dest.path)?.node;
    if (!destNode) {
      const parent = formatPath(segmentsOf(dest.path, destVfs.style).slice(0, -1), destVfs.style);
      if (lookup(destVfs, parent)?.node.kind !== 'dir') {
        run.err(`${modern ? 'sending incremental file list\n' : 'building file list ... done\n'}rsync: ${modern ? '[Receiver] ' : ''}mkdir "${dest.path}" failed: No such file or directory (2)\nrsync error: error in file IO (code 11) at main.c(${modern ? '789' : '576'}) ${modern ? '[Receiver=3.2.7]' : ''}\n`);
        run.error('no-such-path', `mkdir "${dest.path}" failed: No such file or directory`);
        run.status = 11;
        return;
      }
    }
    let missing = false;
    for (const src of srcs) {
      const srcVfs = vfsOf(run, src.host);
      const node = srcVfs ? lookup(srcVfs, src.path)?.node : undefined;
      if (!srcVfs || !node) {
        run.err(`rsync: ${modern ? '[sender] ' : ''}link_stat "${src.path}" failed: No such file or directory (2)\n`);
        missing = true;
        continue;
      }
      const name = [...segmentsOf(src.path, srcVfs.style)].pop() ?? '';
      const skip = (rel: string, leaf: string) => excludes.some((re) => re.test(leaf) || re.test(rel));
      const list: Item[] = [];
      let root: string;
      if (node.kind === 'file') {
        list.push({ rel: name, kind: 'file', content: node.content });
        root = dest.path;
      } else if (!recursive) {
        lines.push(`skipping directory ${src.trailing ? '.' : name}`);
        continue;
      } else if (src.trailing) {
        list.push({ rel: '', kind: 'dir' });
        walk(node, '', list, skip);
        root = dest.path;
      } else {
        list.push({ rel: name, kind: 'dir' });
        walk(node, name, list, skip);
        root = dest.path;
      }
      if (!lookup(destVfs, dest.path)) {
        lines.push(`created directory ${dest.raw.replace(/^[^:]*:/, '').replace(/\/+$/, '') || dest.path}`);
        if (!dry) {
          const r = mkdirRecursive(destVfs, dest.path);
          if (!('error' in r)) {
            destVfs = r.vfs;
            if (dest.host === null) createdLocal.push(...r.created);
          }
        }
      }
      if (del && node.kind === 'dir') {
        const target = src.trailing ? root : join(destVfs, root, name);
        const tnode = lookup(destVfs, target)?.node;
        if (tnode?.kind === 'dir') {
          const have: Item[] = [];
          walk(tnode, '', have, () => false);
          const wanted = new Set(list.map((x) => (src.trailing ? x.rel : x.rel.slice(name.length + 1))));
          const extra = have.filter((x) => !wanted.has(x.rel) && !excludes.some((re) => re.test(x.rel.split('/').pop() ?? '') || re.test(x.rel)));
          const top = extra.filter((x) => !extra.some((y) => y.kind === 'dir' && x.rel.startsWith(`${y.rel}/`)));
          for (const x of [...extra].reverse()) deletions.push(`deleting ${x.rel}${x.kind === 'dir' ? '/' : ''}`);
          if (!dry) {
            for (const x of top) {
              const p = join(destVfs, target, x.rel);
              const r = removeNode(destVfs, p);
              if (r.ok) {
                destVfs = r.vfs;
                if (dest.host === null) removedLocal.push(p);
              }
            }
          }
        }
      }
      for (const it of list) {
        const p = it.rel === '' ? root : join(destVfs, root, it.rel);
        const existing = lookup(destVfs, p)?.node;
        if (it.kind === 'dir') {
          if (!existing || it.rel === '') {
            lines.push(it.rel === '' ? './' : `${it.rel}/`);
            if (!existing && !dry) {
              const r = mkdirRecursive(destVfs, p);
              if (!('error' in r)) {
                destVfs = r.vfs;
                if (dest.host === null) createdLocal.push(...r.created);
              }
            }
          }
          continue;
        }
        const content = it.content ?? '';
        totalBytes += bytes(content);
        items += 1;
        if (existing?.kind === 'file' && existing.content === content) continue;
        lines.push(it.rel);
        changedBytes += bytes(content);
        if (!dry) {
          const w = putFile(destVfs, p, content, { now: run.now });
          if (w.ok) {
            destVfs = w.vfs;
            if (dest.host === null) (existing ? modifiedLocal : createdLocal).push(p);
          }
        }
      }
    }
    if (!dry) setVfsOf(run, dest.host, destVfs);
    emitFs(run, { created: createdLocal, removed: removedLocal, modified: modifiedLocal });
    // "./" alone (nothing else changed) is not printed by rsync.
    const body = lines.filter((l, _i, arr) => !(l === './' && arr.length === 1 && deletions.length === 0));
    const n = (x: number) => (modern ? thousands(x) : String(x));
    const sent = changedBytes + 40 * items + 60;
    const received = 20 + 12 * items;
    const speed = ((sent + received) * 2).toFixed(2);
    const speedup = (totalBytes / Math.max(1, sent + received)).toFixed(2);
    if (verbose) {
      run.out(`${modern ? 'sending incremental file list' : 'building file list ... done'}\n${[...deletions, ...body].map((l) => `${l}\n`).join('')}\nsent ${n(sent)} bytes  received ${n(received)} bytes  ${modern ? thousands(Number(speed.split('.')[0])) + '.' + speed.split('.')[1] : speed} bytes/sec\ntotal size is ${n(totalBytes)}  speedup is ${speedup}${dry ? ' (DRY RUN)' : ''}\n`);
    } else {
      for (const l of body.filter((x) => x.startsWith('skipping') || x.startsWith('created'))) run.out(`${l}\n`);
    }
    if (dry) run.note('Dry run: nothing was copied or deleted.');
    if (missing) {
      run.err(`rsync error: some files/attrs were not transferred (see previous errors) (code 23) at main.c(1338) ${trailer}\n`);
      run.error('no-such-path', 'rsync: link_stat failed: No such file or directory');
      run.status = 23;
    }
  });
}

// ───────────────────────────── robocopy ─────────────────────────────

function kb(n: number): string {
  if (n < 1024) return String(n);
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} k`;
  return `${(n / 1024 / 1024).toFixed(2)} m`;
}

function robocopyCommand() {
  return def('robocopy', 'external', ['timestamps and attributes (files are compared by content: changed files show as Newer)', 'retries (/R /W), multithreading (/MT), logging (/LOG)', 'other drives than C:'], (args, run) => {
    const v = args.map((a) => a.value);
    const opts = new Set<string>();
    const xd: string[] = [];
    const xf: string[] = [];
    const pos: string[] = [];
    let list: 'xd' | 'xf' | null = null;
    for (const a of v) {
      if (/^\/[A-Za-z]/.test(a)) {
        const o = a.slice(1).toUpperCase();
        list = o === 'XD' ? 'xd' : o === 'XF' ? 'xf' : null;
        opts.add(o.replace(/:.*$/, ''));
        continue;
      }
      if (list === 'xd') xd.push(a);
      else if (list === 'xf') xf.push(a);
      else pos.push(a);
    }
    const header = (src: string, dst: string, files: string) =>
      opts.has('NJH')
        ? ''
        : `\n-------------------------------------------------------------------------------\n   ROBOCOPY     ::     Robust File Copy for Windows                              \n-------------------------------------------------------------------------------\n\n  Started : ${longDate(run.world.system.now.date, run.world.system.now.time)}\n   Source : ${src}\n     Dest : ${dst}\n\n    Files : ${files}\n\n  Options : ${files} ${[...opts].filter((o) => !['XD', 'XF'].includes(o)).map((o) => `/${o}`).join(' ')} /DCOPY:DA /COPY:DAT /R:1000000 /W:30 \n\n------------------------------------------------------------------------------\n\n`;
    if (pos.length < 2) {
      run.out(`${header('', '', '*.*')}No Destination Directory Specified.\n\n       Simple Usage :: ROBOCOPY source destination /MIR\n\n             source :: Source Directory (drive:\\path or \\\\server\\share\\path).\n        destination :: Destination Dir  (drive:\\path or \\\\server\\share\\path).\n               /MIR :: Mirror a complete directory tree.\n`);
      run.error('usage', 'No Destination Directory Specified.');
      run.status = 16;
      return;
    }
    const [srcRaw = '', dstRaw = '', ...patterns] = pos;
    const files = patterns.length > 0 ? patterns.join(' ') : '*.*';
    const src = run.resolve(srcRaw);
    const dst = run.resolve(dstRaw);
    const slash = (p: string) => (p.endsWith('\\') ? p : `${p}\\`);
    const when = `${run.world.system.now.date.replace(/-/g, '/')} ${run.world.system.now.time}`;
    if (dst === undefined) {
      run.out(`${header(src ? slash(src) : srcRaw, dstRaw, files)}${when} ERROR 3 (0x00000003) Accessing Destination Directory ${slash(dstRaw)}\nThe system cannot find the path specified.\n`);
      run.note('Only the C: drive exists in the simulator.');
      run.error('no-such-path', `Accessing Destination Directory ${dstRaw}`);
      run.status = 16;
      return;
    }
    const srcNode = src === undefined ? undefined : lookup(run.vfs, src)?.node;
    if (src === undefined || srcNode?.kind !== 'dir') {
      run.out(`${header(src ? slash(src) : srcRaw, slash(dst), files)}${when} ERROR 2 (0x00000002) Accessing Source Directory ${src ? slash(src) : srcRaw}\nThe system cannot find the file specified.\n`);
      run.error('no-such-path', `Accessing Source Directory ${srcRaw}`);
      run.status = 16;
      return;
    }
    const mirror = opts.has('MIR');
    const recursive = mirror || opts.has('E') || opts.has('S');
    const purge = mirror || opts.has('PURGE');
    const listOnly = opts.has('L');
    const fileRes = patterns.length > 0 ? patterns.map(globRe) : [globRe('*')];
    const xdRes = xd.map(globRe);
    const xfRes = xf.map(globRe);
    const want: Item[] = [];
    walk(srcNode, '', want, (rel, name) => {
      const isDir = lookup(run.vfs, join(run.vfs, src, rel))?.node.kind === 'dir';
      if (isDir) return !recursive || xdRes.some((re) => re.test(name));
      return !fileRes.some((re) => re.test(name)) || xfRes.some((re) => re.test(name));
    });
    const dstNode = lookup(run.vfs, dst)?.node;
    const have: Item[] = [];
    if (dstNode?.kind === 'dir') walk(dstNode, '', have, (rel) => !recursive && rel.includes('/'));
    const wantSet = new Set(want.map((x) => x.rel.toLowerCase()));
    const extras = have.filter((x) => !wantSet.has(x.rel.toLowerCase()) && !(x.kind === 'dir' && xdRes.some((re) => re.test(x.rel.split('/').pop() ?? ''))));
    const out: string[] = [];
    const dirs = ['', ...want.filter((x) => x.kind === 'dir').map((x) => x.rel)];
    let copied = 0;
    let skipped = 0;
    let copiedBytes = 0;
    let totalBytes = 0;
    let newDirs = 0;
    const created: string[] = [];
    const modified: string[] = [];
    const removed: string[] = [];
    let vfs = run.vfs;
    for (const d of dirs) {
      const dpath = d === '' ? dst : join(vfs, dst, d);
      const exists = lookup(run.vfs, dpath)?.node.kind === 'dir';
      const inDir = want.filter((x) => x.kind === 'file' && (x.rel.includes('/') ? x.rel.slice(0, x.rel.lastIndexOf('/')) : '') === d);
      const srcPath = d === '' ? src : join(vfs, src, d);
      if (!opts.has('NDL')) out.push(`\t  ${exists ? '        ' : 'New Dir '}  ${String(inDir.length).padStart(8)}\t${slash(srcPath)}`);
      if (!exists) {
        newDirs += 1;
        if (!listOnly) {
          const r = mkdirRecursive(vfs, dpath);
          if (!('error' in r)) {
            vfs = r.vfs;
            created.push(...r.created);
          }
        }
      }
      if (purge || !listOnly) {
        for (const x of extras.filter((e) => (e.rel.includes('/') ? e.rel.slice(0, e.rel.lastIndexOf('/')) : '') === d)) {
          if (!opts.has('NFL')) out.push(`\t*EXTRA ${x.kind === 'dir' ? 'Dir ' : 'File'} \t\t${String(x.kind === 'file' ? bytes(x.content ?? '') : '').padStart(8)}\t${x.rel.split('/').pop()}`);
        }
      }
      for (const f of inDir) {
        const content = f.content ?? '';
        const target = join(vfs, dst, f.rel);
        const cur = lookup(run.vfs, target)?.node;
        totalBytes += bytes(content);
        if (cur?.kind === 'file' && cur.content === content) {
          skipped += 1;
          continue;
        }
        copied += 1;
        copiedBytes += bytes(content);
        if (!opts.has('NFL')) out.push(`\t    ${cur ? 'Newer   ' : 'New File'}  \t\t${String(bytes(content)).padStart(8)}\t${f.rel.split('/').pop()}`);
        if (!listOnly) {
          const w = putFile(vfs, target, content, { now: run.now });
          if (w.ok) {
            vfs = w.vfs;
            (cur ? modified : created).push(target);
          }
        }
      }
    }
    if (purge && !listOnly) {
      const top = extras.filter((x) => !extras.some((y) => y.kind === 'dir' && x.rel.toLowerCase().startsWith(`${y.rel.toLowerCase()}/`)));
      for (const x of top) {
        const p = join(vfs, dst, x.rel);
        const r = removeNode(vfs, p);
        if (r.ok) {
          vfs = r.vfs;
          removed.push(p);
        }
      }
    }
    run.vfs = vfs;
    emitFs(run, { created, modified, removed });
    const extraFiles = extras.filter((x) => x.kind === 'file').length;
    const extraDirs = extras.filter((x) => x.kind === 'dir').length;
    const row = (label: string, cells: readonly (string | number)[]) => `${label.trim().padStart(8)} : ${cells.map((c) => String(c).padStart(9)).join(' ')}`;
    const summary = opts.has('NJS')
      ? ''
      : `\n------------------------------------------------------------------------------\n\n               Total    Copied   Skipped  Mismatch    FAILED    Extras\n${row('  Dirs', [dirs.length, newDirs, dirs.length - newDirs, 0, 0, extraDirs])}\n${row(' Files', [copied + skipped, copied, skipped, 0, 0, extraFiles])}\n${row(' Bytes', [kb(totalBytes), kb(copiedBytes), kb(totalBytes - copiedBytes), 0, 0, kb(extras.reduce((s, x) => s + bytes(x.content ?? ''), 0))])}\n${row(' Times', ['0:00:00', '0:00:00', '', '', '0:00:00', '0:00:00'])}\n   Ended : ${longDate(run.world.system.now.date, run.world.system.now.time)}\n\n`;
    run.out(`${header(slash(src), slash(dst), files)}${out.map((l) => `${l}\n`).join('')}${summary}`);
    if (listOnly) run.note('/L only lists what robocopy would do: nothing was copied or deleted.');
    if (mirror && extras.length > 0 && !listOnly) run.note('/MIR deleted the extra files and folders in the destination.');
    run.status = (copied + newDirs > 0 ? 1 : 0) + (extras.length > 0 ? 2 : 0);
  });
}

export function backupPosix(gnu: boolean): CommandTable {
  return { rsync: rsyncCommand(gnu) };
}

export function backupWindows(): CommandTable {
  return { robocopy: robocopyCommand(), 'robocopy.exe': robocopyCommand() };
}
