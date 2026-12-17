/**
 * Archives: tar (GNU tar 1.35 on Linux; bsdtar 3.x on macOS and as Windows' tar.exe) with -c -x -t -z
 * -j -v -f -C -a and --exclude; zip / unzip (Info-ZIP, -r, -q, -l, -d, -o, -n) on Linux and macOS;
 * Compress-Archive / Expand-Archive (Microsoft.PowerShell.Archive 1.2.5: -Path, -LiteralPath,
 * -DestinationPath, -Force, -Update) in PowerShell.
 *
 * Archives are structured VFS files (world/archive.ts): extraction restores the exact tree. Compression
 * ratios printed by zip are estimates.
 */
import type { Run } from '../../exec.ts';
import type { CommandDef } from '../../profiles/profile.ts';
import type { WordToken } from '../../types.ts';
import { lookup } from '../../vfs.ts';
import { collectEntries, extractArchive, formatFromName, readArchive, serializeArchive, type ArchiveData, type ArchiveEntry, type ArchiveFormat } from '../../world/archive.ts';
import type { CommandTable } from '../types.ts';
import { absJoin, def, emitFs, mkdirs, parentOf, readText, removeTree, snapshot, writeText } from './shared.ts';

function fail(run: Run, code: Parameters<Run['error']>[0], text: string, status: number): void {
  run.err(`${text}\n`);
  run.error(code, text.split('\n')[0] ?? text);
  run.status = status;
}

function globRe(pattern: string): RegExp {
  const src = pattern.replace(/\/+$/, '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]');
  return new RegExp(`^${src}$`);
}

/** GNU and bsdtar match --exclude patterns against any path component and the whole member name. */
function excluded(path: string, patterns: readonly RegExp[]): boolean {
  const parts = path.split('/');
  return patterns.some((re) => re.test(path) || parts.some((_, i) => re.test(parts.slice(i).join('/')) || re.test(parts[i] ?? '')));
}

function shown(e: ArchiveEntry): string {
  return e.kind === 'dir' ? `${e.path}/` : e.path;
}

function readArchiveAt(run: Run, abs: string): ArchiveData | undefined {
  const text = readText(run, abs);
  return text === undefined ? undefined : readArchive(text);
}

/** Write extracted entries, emitting fs-changed for what was created or replaced. */
function extractTo(run: Run, data: ArchiveData, dest: string): string[] {
  const before = snapshot(run.vfs, dest);
  const r = extractArchive(run.vfs, data, dest, run.now);
  run.vfs = r.vfs;
  const created = r.written.filter((p) => !before.has(p));
  const modified = r.written.filter((p) => before.has(p) && before.get(p) !== null);
  emitFs(run, { created, modified });
  return r.written;
}

function tarList(run: Run, data: ArchiveData, verbose: boolean, gnu: boolean): string {
  return data.entries
    .map((e) => {
      if (!verbose) return `${shown(e)}\n`;
      const size = e.content ? new TextEncoder().encode(e.content).length : 0;
      const mode = e.kind === 'dir' ? 'drwxr-xr-x' : '-rw-r--r--';
      const date = run.world.system.now.date;
      if (gnu) return `${mode} user/user ${String(size).padStart(9)} ${date} ${run.world.system.now.time.slice(0, 5)} ${shown(e)}\n`;
      return `${mode}  0 user   staff  ${String(size).padStart(8)} Jun 15 ${run.world.system.now.time.slice(0, 5)} ${shown(e)}\n`;
    })
    .join('');
}

// ───────────────────────────── tar ─────────────────────────────

function tarCommand(name: string, gnu: boolean, windows: boolean) {
  return def(name, 'external', ['permissions, owners and timestamps of members', 'links (stored as the file they point to)', 'append (-r) and update (-u)', 'compression is not real: sizes are estimates'], (args, run) => {
    const v = args.map((a) => a.value);
    let mode: 'c' | 'x' | 't' | null = null;
    let compress: 'z' | 'j' | null = null;
    let auto = false;
    let verbose = false;
    let file: string | undefined;
    let dir: string | undefined;
    const excludes: RegExp[] = [];
    const operands: string[] = [];
    const usageErr = (msg: string) => fail(run, 'usage', gnu ? `tar: ${msg}\nTry 'tar --help' or 'tar --usage' for more information.` : `tar: ${msg}\nUsage:\n  List:    tar -tf <archive-filename>\n  Extract: tar -xf <archive-filename>\n  Create:  tar -cf <archive-filename> [filenames...]\n  Help:    tar --help`, gnu ? 2 : 1);
    const takeCluster = (cluster: string, i: number): number | null => {
      for (let k = 0; k < cluster.length; k += 1) {
        const ch = cluster[k] ?? '';
        if ('cxt'.includes(ch)) {
          if (mode !== null && mode !== ch) {
            usageErr(gnu ? "You may not specify more than one '-Acdtrux', '--delete' or  '--test-label' option" : `Can't specify both -${mode} and -${ch}`);
            return null;
          }
          mode = ch as 'c';
        } else if (ch === 'z' || ch === 'j') compress = ch;
        else if (ch === 'a') auto = true;
        else if (ch === 'v') verbose = true;
        else if (ch === 'p' || ch === 'k' || ch === 'P') continue;
        else if (ch === 'f' || ch === 'C') {
          const rest = cluster.slice(k + 1);
          const value = rest !== '' ? rest : v[i + 1];
          if (value === undefined) {
            usageErr(gnu ? `option requires an argument -- '${ch}'` : `Option -${ch} requires an argument`);
            return null;
          }
          if (ch === 'f') file = value;
          else dir = value;
          return rest !== '' ? i : i + 1;
        } else {
          usageErr(gnu ? `invalid option -- '${ch}'` : `Option -${ch} is not supported`);
          return null;
        }
      }
      return i;
    };
    for (let i = 0; i < v.length; i += 1) {
      const a = v[i] ?? '';
      if (a.startsWith('--exclude=')) excludes.push(globRe(a.slice(10)));
      else if (a === '--exclude') excludes.push(globRe(v[++i] ?? ''));
      else if (a === '--gzip') compress = 'z';
      else if (a === '--create' || a === '--extract' || a === '--list') mode = a === '--create' ? 'c' : a === '--extract' ? 'x' : 't';
      else if (a === '--verbose') verbose = true;
      else if (a.startsWith('--file=')) file = a.slice(7);
      else if (a.startsWith('--directory=')) dir = a.slice(12);
      else if (a === '--directory') dir = v[++i];
      else if (a.startsWith('--')) {
        run.unsupported(`tar ${a} is not simulated; -c -x -t -z -j -a -v -f -C and --exclude are.`);
        return;
      } else if (a.startsWith('-') && a.length > 1) {
        const next = takeCluster(a.slice(1), i);
        if (next === null) return;
        i = next;
      } else if (i === 0 && /^[cxtzjvfaC]+$/.test(a)) {
        const next = takeCluster(a, i);
        if (next === null) return;
        i = next;
      } else operands.push(a);
    }
    if (mode === null) {
      usageErr(gnu ? "You must specify one of the '-Acdtrux', '--delete' or '--test-label' options" : 'Must specify one of -c, -r, -t, -u, -x');
      return;
    }
    if (file === undefined || file === '-') {
      run.unsupported('tar reading or writing standard input/output (no -f, or -f -) is not simulated; name the archive with -f.');
      return;
    }
    const archivePath = run.resolve(file);
    if (archivePath === undefined) return;
    let base = run.cwd;
    if (dir !== undefined) {
      const d = run.resolve(dir);
      const node = d === undefined ? undefined : lookup(run.vfs, d)?.node;
      if (d === undefined || node?.kind !== 'dir') {
        fail(run, 'no-such-path', gnu ? `tar: ${dir}: Cannot open: No such file or directory\ntar: Error is not recoverable: exiting now` : `tar: could not chdir to '${dir}'`, gnu ? 2 : 1);
        return;
      }
      base = d;
    }
    if (mode === 'c') {
      if (operands.length === 0) {
        fail(run, 'usage', gnu ? "tar: Cowardly refusing to create an empty archive\nTry 'tar --help' or 'tar --usage' for more information." : 'tar: no files or directories specified', gnu ? 2 : 1);
        return;
      }
      const target = lookup(run.vfs, archivePath)?.node;
      if (target?.kind === 'dir') {
        fail(run, 'is-a-directory', gnu ? `tar: ${file}: Cannot open: Is a directory\ntar: Error is not recoverable: exiting now` : `tar: Failed to open '${file}'`, gnu ? 2 : 1);
        return;
      }
      const { entries, missing } = collectEntries(run.vfs, base, operands);
      const kept = entries.filter((e) => !excluded(e.path, excludes) && absJoin(run.vfs, base, e.path) !== archivePath);
      const fmt: ArchiveFormat = auto && !gnu ? (formatFromName(file) ?? 'tar') : compress === 'z' ? 'tar.gz' : compress === 'j' ? 'tar.bz2' : auto ? (formatFromName(file) ?? 'tar') : 'tar';
      if (verbose) {
        const listing = kept.map((e) => (gnu ? `${shown(e)}\n` : `a ${e.path}\n`)).join('');
        if (gnu) run.out(listing);
        else run.err(listing);
      }
      const existed = lookup(run.vfs, archivePath) !== undefined;
      writeText(run, archivePath, serializeArchive({ format: fmt, entries: kept }));
      emitFs(run, existed ? { modified: [archivePath] } : { created: [archivePath] });
      if (missing.length > 0) {
        fail(
          run,
          'no-such-path',
          gnu ? `${missing.map((m) => `tar: ${m}: Cannot stat: No such file or directory`).join('\n')}\ntar: Exiting with failure status due to previous errors` : `${missing.map((m) => `tar: ${m}: Couldn't visit directory: No such file or directory`).join('\n')}\ntar: Error exit delayed from previous errors.`,
          gnu ? 2 : 1,
        );
      }
      if (windows && fmt === 'zip') run.note('tar.exe -a picked the zip format from the .zip name.');
      return;
    }
    const data = readArchiveAt(run, archivePath);
    if (lookup(run.vfs, archivePath) === undefined) {
      fail(run, 'no-such-path', gnu ? `tar: ${file}: Cannot open: No such file or directory\ntar: Error is not recoverable: exiting now` : `tar: Error opening archive: Failed to open '${file}'`, gnu ? 2 : 1);
      return;
    }
    if (!data) {
      fail(run, 'usage', gnu ? 'tar: This does not look like a tar archive\ntar: Exiting with failure status due to previous errors' : 'tar: Error opening archive: Unrecognized archive format', gnu ? 2 : 1);
      return;
    }
    if (data.format === 'zip' && gnu) {
      fail(run, 'usage', 'tar: This does not look like a tar archive\ntar: Skipping to next header\ntar: Exiting with failure status due to previous errors', 2);
      return;
    }
    const wanted = operands.length === 0 ? data : { ...data, entries: data.entries.filter((e) => operands.some((o) => e.path === o.replace(/\/+$/, '') || e.path.startsWith(`${o.replace(/\/+$/, '')}/`))) };
    const kept = { ...wanted, entries: wanted.entries.filter((e) => !excluded(e.path, excludes)) };
    if (mode === 't') {
      run.out(tarList(run, kept, verbose, gnu));
      return;
    }
    if (verbose) {
      const listing = kept.entries.map((e) => (gnu ? `${shown(e)}\n` : `x ${e.path}\n`)).join('');
      if (gnu) run.out(listing);
      else run.err(listing);
    }
    extractTo(run, kept, base);
  });
}

// ───────────────────────────── zip / unzip ─────────────────────────────

function ratio(content: string): string {
  const n = new TextEncoder().encode(content).length;
  if (n < 60) return 'stored 0%';
  return `deflated ${Math.min(80, 20 + Math.floor(n / 40))}%`;
}

function zipCommand() {
  return def('zip', 'external', ['real compression (ratios are estimates)', 'encryption (-e)', 'split archives'], (args, run) => {
    const v = args.map((a) => a.value);
    let recurse = false;
    let quiet = false;
    const excludes: RegExp[] = [];
    const ops: string[] = [];
    for (let i = 0; i < v.length; i += 1) {
      const a = v[i] ?? '';
      if (a === '-x') {
        while (v[i + 1] !== undefined && !(v[i + 1] ?? '').startsWith('-')) excludes.push(globRe(v[++i] ?? ''));
      } else if (/^-[rqv9]+$/.test(a)) {
        recurse ||= a.includes('r');
        quiet ||= a.includes('q');
      } else if (a.startsWith('-')) {
        run.unsupported(`zip ${a} is not simulated; -r, -q and -x are.`);
        return;
      } else ops.push(a);
    }
    const [zipName, ...files] = ops;
    if (zipName === undefined) {
      run.out('Copyright (c) 1990-2008 Info-ZIP - Type \'zip "-L"\' for software license.\nZip 3.0 (July 5th 2008). Usage:\nzip [-options] [-b path] [-t mmddyyyy] [-n suffixes] [zipfile list] [-xi list]\n');
      return;
    }
    const name = /\.[^/]+$/.test(zipName) ? zipName : `${zipName}.zip`;
    const abs = run.resolve(name);
    if (abs === undefined) return;
    const existing = readArchiveAt(run, abs);
    const entries: ArchiveEntry[] = existing ? [...existing.entries] : [];
    const missing: string[] = [];
    const added: ArchiveEntry[] = [];
    for (const f of files) {
      const r = collectEntries(run.vfs, run.cwd, [f]);
      if (r.missing.length > 0) {
        missing.push(f);
        continue;
      }
      const items = recurse ? r.entries : r.entries.slice(0, 1);
      for (const e of items) if (!excluded(e.path, excludes)) added.push(e);
    }
    for (const m of missing) run.err(`\tzip warning: name not matched: ${m}\n`);
    if (added.length === 0) {
      fail(run, 'no-such-path', `\nzip error: Nothing to do! (${name})`, 12);
      return;
    }
    for (const e of added) {
      const idx = entries.findIndex((x) => x.path === e.path);
      if (!quiet) run.out(`${idx >= 0 ? 'updating' : '  adding'}: ${shown(e)} (${e.kind === 'dir' ? 'stored 0%' : ratio(e.content ?? '')})\n`);
      if (idx >= 0) entries[idx] = e;
      else entries.push(e);
    }
    const existed = lookup(run.vfs, abs) !== undefined;
    writeText(run, abs, serializeArchive({ format: 'zip', entries }));
    emitFs(run, existed ? { modified: [abs] } : { created: [abs] });
    if (!recurse && added.some((e) => e.kind === 'dir')) run.note('Without -r, zip stores the folder entry only, not what is inside it.');
  });
}

function zipListing(run: Run, name: string, data: ArchiveData): string {
  const stamp = `${run.world.system.now.date.slice(5, 7)}-${run.world.system.now.date.slice(8, 10)}-${run.world.system.now.date.slice(0, 4)} ${run.world.system.now.time.slice(0, 5)}`;
  const size = (e: ArchiveEntry) => (e.content ? new TextEncoder().encode(e.content).length : 0);
  const total = data.entries.reduce((s, e) => s + size(e), 0);
  const rows = data.entries.map((e) => `${String(size(e)).padStart(9)}  ${stamp}   ${shown(e)}`).join('\n');
  return `Archive:  ${name}\n  Length      Date    Time    Name\n---------  ---------- -----   ----\n${rows}\n---------                     -------\n${String(total).padStart(9)}                     ${data.entries.length} file${data.entries.length === 1 ? '' : 's'}\n`;
}

function unzipCommand() {
  return def('unzip', 'external', ['passwords', 'file modes and timestamps', 'rename (r) at the overwrite prompt'], (args, run) => {
    const v = args.map((a) => a.value);
    let list = false;
    let overwrite: 'ask' | 'all' | 'never' = 'ask';
    let quiet = false;
    let dest: string | undefined;
    const ops: string[] = [];
    for (let i = 0; i < v.length; i += 1) {
      const a = v[i] ?? '';
      if (a === '-d') dest = v[++i];
      else if (/^-[lonq]+$/.test(a)) {
        list ||= a.includes('l');
        if (a.includes('o')) overwrite = 'all';
        if (a.includes('n')) overwrite = 'never';
        quiet ||= a.includes('q');
      } else if (a.startsWith('-')) {
        run.unsupported(`unzip ${a} is not simulated; -l, -d, -o, -n and -q are.`);
        return;
      } else ops.push(a);
    }
    const name = ops[0];
    if (name === undefined) {
      run.out('UnZip 6.00 of 20 April 2009, by Info-ZIP.\nUsage: unzip [-Z] [-opts[modifiers]] file[.zip] [list] [-x xlist] [-d exdir]\n');
      return;
    }
    const abs = run.resolve(name);
    const data = abs === undefined ? undefined : readArchiveAt(run, abs);
    if (abs === undefined || lookup(run.vfs, abs) === undefined) {
      fail(run, 'no-such-path', `unzip:  cannot find or open ${name}, ${name}.zip or ${name}.ZIP.`, 9);
      return;
    }
    if (!data || data.format !== 'zip') {
      fail(run, 'usage', `Archive:  ${name}\n  End-of-central-directory signature not found.  Either this file is not\n  a zipfile, or it constitutes one disk of a multi-part archive.`, 9);
      return;
    }
    if (list) {
      run.out(zipListing(run, name, data));
      return;
    }
    let base = run.cwd;
    if (dest !== undefined) {
      const d = run.resolve(dest);
      if (d === undefined) return;
      const created = mkdirs(run, d);
      emitFs(run, { created });
      base = d;
    }
    if (!quiet) run.out(`Archive:  ${name}\n`);
    const kept: ArchiveEntry[] = [];
    let all = overwrite === 'all';
    let none = overwrite === 'never';
    for (const e of data.entries) {
      const target = absJoin(run.vfs, base, e.path);
      const exists = lookup(run.vfs, target)?.node.kind === 'file';
      if (e.kind === 'file' && exists && !all) {
        if (none) continue;
        const answer = run.ask(`replace ${e.path}? [y]es, [n]o, [A]ll, [N]one, [r]ename: `).trim();
        if (answer === 'A') all = true;
        else if (answer === 'N') {
          none = true;
          continue;
        } else if (!/^y/i.test(answer)) continue;
      }
      kept.push(e);
      const shownPath = dest !== undefined ? `${dest.replace(/\/+$/, '')}/` : '';
      if (!quiet) run.out(e.kind === 'dir' ? `   creating: ${shownPath}${shown(e)}\n` : `  inflating: ${shownPath}${e.path}\n`);
    }
    extractTo(run, { ...data, entries: kept }, base);
  });
}

// ───────────────────────────── Compress-Archive / Expand-Archive ─────────────────────────────

interface PsArgs {
  readonly named: Record<string, string>;
  readonly switches: Set<string>;
  readonly positional: string[];
  readonly bad?: string;
}

function psArgs(args: readonly WordToken[], params: readonly string[], switches: readonly string[]): PsArgs {
  const named: Record<string, string> = {};
  const sw = new Set<string>();
  const positional: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!;
    if (!a.quoted && /^-[A-Za-z]/.test(a.value)) {
      const raw = a.value.slice(1).replace(/:$/, '').toLowerCase();
      const p = params.find((x) => x.toLowerCase() === raw) ?? params.find((x) => x.toLowerCase().startsWith(raw));
      const s = switches.find((x) => x.toLowerCase() === raw) ?? switches.find((x) => x.toLowerCase().startsWith(raw));
      if (p) named[p] = args[++i]?.value ?? '';
      else if (s) sw.add(s);
      else return { named, switches: sw, positional, bad: a.value.slice(1) };
    } else positional.push(a.value);
  }
  return { named, switches: sw, positional };
}

function psError(run: Run, cmdlet: string, text: string, code: Parameters<Run['error']>[0] = 'usage'): void {
  run.err(`${cmdlet}: ${text}\n`);
  run.error(code, text);
  run.status = 1;
}

function leaf(p: string): string {
  return p.split(/[\\/]/).filter((s) => s !== '').pop() ?? p;
}

const TWO_GB = 'Compress-Archive is limited to files under 2 GB (a .NET limitation); tar.exe or 7-Zip handle larger ones.';

function compressArchive(): CommandDef {
  return def('Compress-Archive', 'cmdlet', ['-CompressionLevel (accepted, no effect)', 'pipeline input', 'files over 2 GB (the real cmdlet fails on them)'], (args, run) => {
    const a = psArgs(args, ['Path', 'LiteralPath', 'DestinationPath', 'CompressionLevel'], ['Force', 'Update', 'PassThru', 'WhatIf', 'Confirm']);
    if (a.bad !== undefined) {
      psError(run, 'Compress-Archive', `A parameter cannot be found that matches parameter name '${a.bad}'.`, 'unknown-parameter');
      return;
    }
    const paths = (a.named['Path'] ?? a.named['LiteralPath'] ?? a.positional[0] ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
    const dest = a.named['DestinationPath'] ?? (a.named['Path'] !== undefined || a.named['LiteralPath'] !== undefined ? a.positional[0] : a.positional[1]);
    if (paths.length === 0 || dest === undefined) {
      psError(run, 'Compress-Archive', "Cannot process command because of one or more missing mandatory parameters: Path DestinationPath.");
      return;
    }
    const destName = /\.[^\\/]+$/.test(dest) ? dest : `${dest}.zip`;
    if (!/\.zip$/i.test(destName)) {
      psError(run, 'Compress-Archive', `${destName.slice(destName.lastIndexOf('.'))} is not a supported archive file format. .zip is the only supported archive file format.`);
      return;
    }
    const abs = run.resolve(destName);
    if (abs === undefined) return;
    const existing = readArchiveAt(run, abs);
    if (lookup(run.vfs, abs) !== undefined && !a.switches.has('Force') && !a.switches.has('Update')) {
      psError(run, 'Compress-Archive', `The archive file ${abs} already exists. Use the -Update parameter to update the existing archive file or use the -Force parameter to overwrite the existing archive file.`, 'already-exists');
      return;
    }
    const entries: ArchiveEntry[] = a.switches.has('Update') && existing ? [...existing.entries] : [];
    // Wildcards in the last part of -Path name every matching item (`*.log`, `logs\*.txt`).
    const expandedPaths: string[] = [];
    for (const p of paths) {
      const m = /^(.*[\\/])?([^\\/]*[*?][^\\/]*)$/.exec(p);
      if (!m || p.endsWith('\\*') || p.endsWith('/*') || a.named['LiteralPath'] !== undefined) {
        expandedPaths.push(p);
        continue;
      }
      const dirPart = m[1] ?? '';
      const dirAbs = run.resolve(dirPart === '' ? '.' : dirPart);
      const dirNode = dirAbs === undefined ? undefined : lookup(run.vfs, dirAbs)?.node;
      const re = new RegExp(`^${(m[2] ?? '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
      const hits = dirNode?.kind === 'dir' ? dirNode.children.filter((c) => re.test(c.name)).map((c) => `${dirPart}${c.name}`) : [];
      if (hits.length === 0) {
        psError(run, 'Compress-Archive', `The path '${p}' either does not exist or is not a valid file system path.`, 'no-such-path');
        return;
      }
      expandedPaths.push(...hits);
    }
    for (const p of expandedPaths) {
      const star = /[\\/]\*$/.test(p);
      const folder = star ? p.replace(/[\\/]\*$/, '') : p;
      const src = run.resolve(folder);
      const node = src === undefined ? undefined : lookup(run.vfs, src)?.node;
      if (src === undefined || !node) {
        psError(run, 'Compress-Archive', `The path '${p}' either does not exist or is not a valid file system path.`, 'no-such-path');
        return;
      }
      const base = star ? src : parentOf(run, src);
      const names = star && node.kind === 'dir' ? node.children.map((c) => c.name) : [leaf(src)];
      const got = collectEntries(run.vfs, base, names).entries;
      for (const e of got) {
        const i = entries.findIndex((x) => x.path === e.path);
        if (i >= 0) entries[i] = e;
        else entries.push(e);
      }
    }
    const existed = lookup(run.vfs, abs) !== undefined;
    writeText(run, abs, serializeArchive({ format: 'zip', entries }));
    emitFs(run, existed ? { modified: [abs] } : { created: [abs] });
    run.note(TWO_GB);
  });
}

function expandArchive(): CommandDef {
  return def('Expand-Archive', 'cmdlet', ['pipeline input', 'archives over 2 GB'], (args, run) => {
    const a = psArgs(args, ['Path', 'LiteralPath', 'DestinationPath'], ['Force', 'PassThru', 'WhatIf', 'Confirm']);
    if (a.bad !== undefined) {
      psError(run, 'Expand-Archive', `A parameter cannot be found that matches parameter name '${a.bad}'.`, 'unknown-parameter');
      return;
    }
    const path = a.named['Path'] ?? a.named['LiteralPath'] ?? a.positional[0];
    const destArg = a.named['DestinationPath'] ?? (a.named['Path'] !== undefined || a.named['LiteralPath'] !== undefined ? a.positional[0] : a.positional[1]);
    if (path === undefined) {
      psError(run, 'Expand-Archive', 'Cannot process command because of one or more missing mandatory parameters: Path.');
      return;
    }
    const abs = run.resolve(path);
    if (abs === undefined || lookup(run.vfs, abs) === undefined) {
      psError(run, 'Expand-Archive', `The path '${path}' either does not exist or is not a valid file system path.`, 'no-such-path');
      return;
    }
    const ext = /\.([^.\\/]+)$/.exec(path)?.[0] ?? '';
    if (ext.toLowerCase() !== '.zip') {
      psError(run, 'Expand-Archive', `${ext === '' ? path : ext} is not a supported archive file format. .zip is the only supported archive file format.`);
      return;
    }
    const data = readArchiveAt(run, abs);
    if (!data || data.format !== 'zip') {
      psError(run, 'Expand-Archive', `Exception calling ".ctor" with "3" argument(s): "End of Central Directory record could not be found."`);
      return;
    }
    const dest = destArg !== undefined ? run.resolve(destArg) : absJoin(run.vfs, run.cwd, leaf(path).replace(/\.zip$/i, ''));
    if (dest === undefined) return;
    if (!a.switches.has('Force')) {
      const clash = data.entries.find((e) => e.kind === 'file' && lookup(run.vfs, absJoin(run.vfs, dest, e.path)) !== undefined);
      if (clash) {
        const p = absJoin(run.vfs, dest, clash.path);
        psError(run, 'Expand-Archive', `Failed to create file '${p}' while expanding the archive file '${abs}' contents as the file '${p}' already exists. Use the -Force parameter if you want to overwrite the existing directory '${dest}' contents when expanding the archive file.`, 'already-exists');
        return;
      }
    }
    emitFs(run, { created: mkdirs(run, dest) });
    extractTo(run, data, dest);
  });
}

// ───────────────────────────── gzip / gunzip ─────────────────────────────

/** A .gz file of the simulator: a header the commands recognise, then the original bytes. */
const GZ_HEADER = '\u001f\u008b\u0008 KataDex gzip stream\n';

export function isGzip(content: string): boolean {
  return content.startsWith(GZ_HEADER);
}

function gzipCommand(name: 'gzip' | 'gunzip', gnu: boolean) {
  return def(name, 'external', ['the compressed bytes: a .gz file keeps the original text behind a header, ratios are estimates', '-r, -l, -t and -N'], (args, run) => {
    let decompress = name === 'gunzip';
    let keep = false;
    let toStdout = false;
    let force = false;
    let verbose = false;
    const files: WordToken[] = [];
    let options = true;
    for (const a of args) {
      const v = a.value;
      if (options && v === '--') {
        options = false;
        continue;
      }
      if (options && !a.quoted && /^--[a-z-]+$/.test(v)) {
        const long: Record<string, () => void> = { '--decompress': () => (decompress = true), '--uncompress': () => (decompress = true), '--keep': () => (keep = true), '--stdout': () => (toStdout = true), '--to-stdout': () => (toStdout = true), '--force': () => (force = true), '--verbose': () => (verbose = true) };
        const fn = long[v];
        if (!fn) {
          run.unsupported(`${name} ${v} is not simulated; -d, -k, -c, -f, -v and -1…-9 are.`, a);
          return;
        }
        fn();
        continue;
      }
      if (options && !a.quoted && /^-[a-zA-Z0-9]+$/.test(v)) {
        for (const c of v.slice(1)) {
          if (c === 'd') decompress = true;
          else if (c === 'k') keep = true;
          else if (c === 'c') toStdout = true;
          else if (c === 'f') force = true;
          else if (c === 'v') verbose = true;
          else if (/[1-9]/.test(c)) continue;
          else {
            run.unsupported(`${name} -${c} is not simulated; -d, -k, -c, -f, -v and -1…-9 are.`, a);
            return;
          }
        }
        continue;
      }
      files.push(a);
    }
    if (files.length === 0) {
      if (!decompress && run.stdoutIsTerminal && !force) {
        fail(run, 'usage', `gzip: compressed data not written to a terminal. Use -f to force compression.\nFor help, type: gzip -h`, 1);
        return;
      }
      run.unsupported(`${name} reading standard input is not simulated; name the files.`);
      return;
    }
    let status = 0;
    const created: string[] = [];
    const deleted: string[] = [];
    for (const f of files) {
      const abs = run.resolve(f);
      const node = abs === undefined ? undefined : lookup(run.vfs, abs)?.node;
      const shownName = f.value;
      if (abs === undefined || !node) {
        run.err(`gzip: ${shownName}: No such file or directory\n`);
        run.error('no-such-path', `gzip: ${shownName}: no such file`);
        status = 1;
        continue;
      }
      if (node.kind === 'dir') {
        run.err(gnu ? `gzip: ${shownName} is a directory -- ignored\n` : `gzip: ${shownName} is a directory -- ignored\n`);
        status = Math.max(status, 2);
        continue;
      }
      if (node.kind !== 'file') continue;
      if (!decompress) {
        if (/\.(gz|tgz|z)$/i.test(shownName)) {
          run.err(`gzip: ${shownName} already has .gz suffix -- unchanged\n`);
          status = Math.max(status, 2);
          continue;
        }
        const packed = GZ_HEADER + node.content;
        if (toStdout) {
          run.out(packed);
          continue;
        }
        const target = `${abs}.gz`;
        if (lookup(run.vfs, target) && !force) {
          if (!run.confirm(`gzip: ${shownName}.gz already exists; do you wish to overwrite (y or n)? `)) {
            run.err('\tnot overwritten\n');
            status = Math.max(status, 2);
            continue;
          }
        }
        writeText(run, target, packed);
        created.push(target);
        if (verbose) run.err(`${shownName}:\t${node.content.length === 0 ? '0.0' : Math.min(95, 40 + (node.content.length % 50)).toFixed(1)}% -- ${keep ? 'created' : 'replaced with'} ${shownName}.gz\n`);
      } else {
        if (!/\.(gz|tgz)$/i.test(shownName)) {
          run.err(`gzip: ${shownName}: unknown suffix -- ignored\n`);
          status = Math.max(status, 2);
          continue;
        }
        if (!isGzip(node.content)) {
          run.err(`gzip: ${shownName}: not in gzip format\n`);
          status = 1;
          continue;
        }
        const original = node.content.slice(GZ_HEADER.length);
        if (toStdout) {
          run.out(original);
          continue;
        }
        const target = abs.replace(/\.gz$/i, '').replace(/\.tgz$/i, '.tar');
        if (lookup(run.vfs, target) && !force) {
          if (!run.confirm(`gzip: ${target.split(/[\\/]/).pop() ?? target} already exists; do you wish to overwrite (y or n)? `)) {
            run.err('\tnot overwritten\n');
            status = Math.max(status, 2);
            continue;
          }
        }
        writeText(run, target, original);
        created.push(target);
        if (verbose) run.err(`${shownName}:\t 50.0% -- ${keep ? 'created' : 'replaced with'} ${target.split('/').pop() ?? target}\n`);
      }
      if (!keep) {
        const r = removeTree(run, abs);
        if (r.length > 0) deleted.push(abs);
      }
    }
    if (created.length + deleted.length > 0) emitFs(run, { created, ...(deleted.length > 0 ? { removed: deleted } : {}) });
    run.status = status;
  });
}

// ───────────────────────────── tables ─────────────────────────────

export function archivePosix(gnu: boolean): CommandTable {
  return { tar: tarCommand('tar', gnu, false), zip: zipCommand(), unzip: unzipCommand(), gzip: gzipCommand('gzip', gnu), gunzip: gzipCommand('gunzip', gnu) };
}

export function archiveCmd(): CommandTable {
  return { tar: tarCommand('tar', false, true), 'tar.exe': tarCommand('tar', false, true) };
}

export function archivePwsh(): CommandTable {
  return { tar: tarCommand('tar', false, true), 'tar.exe': tarCommand('tar', false, true), 'compress-archive': compressArchive(), 'expand-archive': expandArchive() };
}

