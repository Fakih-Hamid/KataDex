/**
 * Fixture build tools and the programs they produce: fictional, fixed output, real exit statuses.
 *
 * - make (bash, zsh): reads ./Makefile, prints and runs the recipe of the first target; `cc -o app
 *   main.c` writes an executable `app`. "is up to date" when the target is newer than its sources.
 * - dotnet build / msbuild (PowerShell, cmd.exe): build the single project of the folder; the
 *   program lands in the project's OutDir (bin\Debug\net8.0\ by default).
 * - ./app, .\app.exe, app.exe: a program built here prints the text of its source's print call.
 *
 * A built program is a file that starts with a recognisable header (an ELF or MZ magic number and
 * "KataDex program") followed by what it prints. Nothing is compiled or executed for real.
 */
import type { Run } from '../../exec.ts';
import { NO_PATHS, type CommandDef } from '../../profiles/profile.ts';
import type { WordToken } from '../../types.ts';
import { baseName, joinPath, lookup, mkdirRecursive, parentPath, putFile, updateNode, withMeta } from '../../vfs.ts';
import { emitFs } from '../files/shared.ts';
import { isExecutable } from './shared.ts';

const ELF_HEADER = '\u007fELF\u0002\u0001\u0001 KataDex program\n';
const MZ_HEADER = 'MZ\u0090\u0000 KataDex program\n';

function def(name: string, run: CommandDef['run'], omitted: readonly string[]): CommandDef {
  return { meta: { name, kind: 'external', verification: 'partial-simulation', omitted }, pathArgs: NO_PATHS, run };
}

/** What a program built from `source` prints: its printf / puts / Console.WriteLine string. */
function programOutput(source: string): string {
  const m = /(?:printf|puts|Console\.WriteLine|Console\.Write)\s*\(\s*"((?:[^"\\]|\\.)*)"/.exec(source);
  if (!m) return '';
  const text = (m[1] ?? '').replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  const line = /^(puts|Console\.WriteLine)/.test(m[0]) ? `${text}\n` : text;
  return line;
}

function fileText(run: Run, abs: string): string | undefined {
  const node = lookup(run.vfs, abs)?.node;
  return node?.kind === 'file' ? node.content : undefined;
}

function mtimeOf(run: Run, abs: string): string {
  const node = lookup(run.vfs, abs)?.node;
  return node?.meta?.mtime ?? `${run.vfs.timestamp.date} ${run.vfs.timestamp.time}`;
}

/** Write a built program (executable on POSIX). */
function writeProgram(run: Run, abs: string, header: string, output: string): boolean {
  const existed = lookup(run.vfs, abs) !== undefined;
  const w = putFile(run.vfs, abs, header + output, { now: run.now });
  if (!w.ok) return false;
  run.vfs = w.vfs;
  if (run.vfs.style === 'posix') {
    const u = updateNode(run.vfs, abs, (n) => withMeta(n, { mode: 0o755 }));
    if (u.ok) run.vfs = u.vfs;
  }
  emitFs(run, existed ? { modified: [abs] } : { created: [abs] });
  return true;
}

// ───────────────────────────── make ─────────────────────────────

interface Rule {
  readonly target: string;
  readonly prereqs: readonly string[];
  readonly recipe: readonly string[];
}

function parseMakefile(text: string): Rule[] {
  const rules: Rule[] = [];
  let current: { target: string; prereqs: string[]; recipe: string[] } | null = null;
  for (const raw of text.split('\n')) {
    if (raw.startsWith('\t')) {
      if (current) current.recipe.push(raw.slice(1));
      continue;
    }
    const line = raw.replace(/#.*$/, '').trimEnd();
    const m = /^([A-Za-z0-9_./-]+)\s*:(?!=)\s*(.*)$/.exec(line);
    if (m) {
      current = { target: m[1] ?? '', prereqs: (m[2] ?? '').split(/\s+/).filter((p) => p !== ''), recipe: [] };
      rules.push(current);
    } else if (line.trim() !== '') current = null;
  }
  return rules.filter((r) => r.target !== '.PHONY');
}

function makeCommand(): CommandDef {
  return def('make', (args, run) => {
    const gnu = run.dialect === 'bash';
    const q = (s: string) => (gnu ? `'${s}'` : `\`${s}'`);
    const names = args.filter((a) => !a.value.startsWith('-')).map((a) => a.value);
    if (args.some((a) => a.value.startsWith('-'))) {
      run.unsupported('make options (-f, -C, -j, -n…) are not simulated; run make in the folder of the Makefile.');
      return;
    }
    const makefile = ['GNUmakefile', 'makefile', 'Makefile'].map((n) => run.resolve(n)).find((p) => p !== undefined && fileText(run, p) !== undefined);
    if (!makefile) {
      run.err(names.length > 0 ? `make: *** No rule to make target ${q(names[0] ?? '')}.  Stop.\n` : 'make: *** No targets specified and no makefile found.  Stop.\n');
      run.error('no-such-path', 'make: no makefile');
      run.status = 2;
      return;
    }
    const rules = parseMakefile(fileText(run, makefile) ?? '');
    const goal = names[0] ?? rules[0]?.target;
    const rule = rules.find((r) => r.target === goal);
    if (!rule || goal === undefined) {
      run.err(`make: *** No rule to make target ${q(goal ?? '')}.  Stop.\n`);
      run.error('no-such-path', `make: no rule for ${goal ?? ''}`);
      run.status = 2;
      return;
    }
    for (const p of rule.prereqs) {
      const abs = run.resolve(p);
      if (abs === undefined || !lookup(run.vfs, abs)) {
        run.err(`make: *** No rule to make target ${q(p)}, needed by ${q(rule.target)}.  Stop.\n`);
        run.error('no-such-path', `make: missing ${p}`);
        run.status = 2;
        return;
      }
    }
    const targetAbs = run.resolve(rule.target);
    const phony = rule.prereqs.length === 0 && rule.recipe.length > 0 && !/-o\s/.test(rule.recipe.join(' '));
    if (!phony && targetAbs !== undefined && lookup(run.vfs, targetAbs)) {
      const newest = rule.prereqs.map((p) => mtimeOf(run, run.resolve(p) ?? p)).sort().pop() ?? '';
      if (mtimeOf(run, targetAbs) >= newest) {
        run.out(`make: ${q(rule.target)} is up to date.\n`);
        run.status = 0;
        return;
      }
    }
    for (const line of rule.recipe) {
      const silent = line.startsWith('@');
      const cmd = line.replace(/^[@-]+/, '').trim();
      if (!silent) run.out(`${cmd}\n`);
      const cc = /^(cc|gcc|clang|c\+\+|g\+\+)\s+(.*)$/.exec(cmd);
      if (cc) {
        const words = (cc[2] ?? '').split(/\s+/);
        const o = words.indexOf('-o');
        const out = o >= 0 ? words[o + 1] : 'a.out';
        const sources = words.filter((w, i) => /\.(c|cc|cpp)$/.test(w) && i !== o + 1);
        const source = sources.map((s) => fileText(run, run.resolve(s) ?? s)).find((t) => t !== undefined);
        if (source === undefined) {
          run.err(`${cc[1] ?? 'cc'}: error: ${sources[0] ?? 'no input files'}: No such file or directory\nmake: *** [Makefile] Error 1\n`);
          run.status = 2;
          return;
        }
        const abs = run.resolve(out ?? 'a.out');
        if (abs === undefined || !writeProgram(run, abs, ELF_HEADER, programOutput(source))) {
          run.status = 2;
          return;
        }
        continue;
      }
      run.execute(cmd);
      if (run.status !== 0) {
        run.err(gnu ? `make: *** [Makefile:${rules.indexOf(rule) + 2}: ${rule.target}] Error ${run.status}\n` : `make: *** [${rule.target}] Error ${run.status}\n`);
        run.status = 2;
        return;
      }
    }
    run.status = 0;
  }, ['only the first target (or the one named) and its direct sources; variables, pattern rules and -j are not simulated', 'compiler lines (cc -o app main.c) produce a fictional program']);
}

/** `./app`: a program built here (or any executable file with the program header). */
function posixProgram(name: string): CommandDef {
  return def(name, (_args, run, invokedAs) => {
    const abs = run.resolve(invokedAs);
    const node = abs === undefined ? undefined : lookup(run.vfs, abs)?.node;
    const zsh = run.dialect === 'zsh';
    if (!node) {
      run.err(zsh ? `zsh: no such file or directory: ${invokedAs}\n` : `bash: ${invokedAs}: No such file or directory\n`);
      run.error('no-such-path', `${invokedAs}: no such file`);
      run.status = 127;
      return;
    }
    if (node.kind !== 'file' || !isExecutable(node)) {
      run.err(zsh ? `zsh: permission denied: ${invokedAs}\n` : `bash: ${invokedAs}: Permission denied\n`);
      run.error('permission-denied', `${invokedAs}: not executable`);
      run.status = 126;
      return;
    }
    if (!node.content.startsWith(ELF_HEADER)) {
      run.unsupported(`${invokedAs} is not a program the simulator can run.`);
      return;
    }
    run.out(node.content.slice(ELF_HEADER.length));
    run.status = 0;
  }, ['programs built in the lab print a fixed text']);
}

// ───────────────────────────── dotnet / msbuild ─────────────────────────────

interface Project {
  readonly abs: string;
  readonly name: string;
  readonly outDir: string;
  readonly source: string;
}

function findProject(run: Run, tool: string, explicit: WordToken | undefined): Project | string {
  const dirNode = lookup(run.vfs, run.cwd)?.node;
  let abs: string | undefined;
  if (explicit) {
    abs = run.resolve(explicit);
    if (abs === undefined || fileText(run, abs) === undefined) return `MSBUILD : error MSB1009: Project file does not exist.\nSwitch: ${explicit.value}\n`;
  } else {
    const projects = dirNode?.kind === 'dir' ? dirNode.children.filter((c) => c.kind === 'file' && /\.(csproj|sln|vbproj|fsproj)$/i.test(c.name)) : [];
    if (projects.length === 0) return `MSBUILD : error MSB1003: Specify a project or solution file. The current working directory does not contain a project or solution file.\n`;
    if (projects.length > 1) return `MSBUILD : error MSB1011: Specify which project or solution file to use because this folder contains more than one project or solution file.\n`;
    abs = joinPath(run.cwd, projects[0]?.name ?? '', 'windows');
  }
  const text = fileText(run, abs) ?? '';
  const dir = parentPath(abs, 'windows');
  const name = baseName(abs, 'windows').replace(/\.\w+$/, '');
  const outRaw = /<OutDir>([^<]*)<\/OutDir>/i.exec(text)?.[1]?.trim();
  const out = outRaw === undefined || outRaw === '' ? 'bin\\Debug\\net8.0' : outRaw.replace(/\$\(MSBuildProjectDirectory\)\\?/i, '').replace(/^\.\\?$/, '').replace(/\\$/, '');
  const outDir = out === '' ? dir : joinPath(dir, out, 'windows');
  const sourceNode = dirNode?.kind === 'dir' ? dirNode.children.find((c) => c.kind === 'file' && /\.(cs|vb|fs)$/i.test(c.name)) : undefined;
  void tool;
  return { abs, name, outDir, source: sourceNode?.kind === 'file' ? sourceNode.content : '' };
}

function buildProject(run: Run, p: Project): void {
  const made = mkdirRecursive(run.vfs, p.outDir);
  if (!('error' in made)) {
    run.vfs = made.vfs;
    if (made.created.length > 0) emitFs(run, { created: made.created });
  }
  writeProgram(run, joinPath(p.outDir, `${p.name}.dll`, 'windows'), MZ_HEADER, programOutput(p.source));
  writeProgram(run, joinPath(p.outDir, `${p.name}.exe`, 'windows'), MZ_HEADER, programOutput(p.source));
}

/** en-US date and time of the simulated clock (`6/15/2025 9:00:00 AM`). */
function usNow(run: Run): string {
  const [y, m, d] = run.world.system.now.date.split('-').map(Number);
  const [h = 0, mi = 0, se = 0] = run.world.system.now.time.split(':').map(Number);
  return `${m}/${d}/${y} ${h % 12 === 0 ? 12 : h % 12}:${String(mi).padStart(2, '0')}:${String(se).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

const BUILD_DONE = '\nBuild succeeded.\n    0 Warning(s)\n    0 Error(s)\n\nTime Elapsed 00:00:01.42\n';

function dotnetCommand(): CommandDef {
  return def('dotnet', (args, run) => {
    const sub = args[0]?.value.toLowerCase();
    if (sub === '--version') {
      run.out('8.0.404\n');
      return;
    }
    if (sub !== 'build' && sub !== 'run') {
      run.unsupported(sub === undefined ? 'dotnet without a command prints its help; dotnet build, dotnet run and dotnet --version are simulated.' : `dotnet ${sub} is not simulated; dotnet build, dotnet run and dotnet --version are.`);
      return;
    }
    const project = findProject(run, 'dotnet', args.slice(1).find((a) => !a.value.startsWith('-')));
    if (typeof project === 'string') {
      run.err(project);
      run.error('no-such-path', project.trim());
      run.status = 1;
      return;
    }
    buildProject(run, project);
    if (sub === 'build') {
      run.out(`MSBuild version 17.12.7 for .NET\n  Determining projects to restore...\n  All projects are up-to-date for restore.\n  ${project.name} -> ${joinPath(project.outDir, `${project.name}.dll`, 'windows')}\n${BUILD_DONE}`);
    } else run.out(programOutput(project.source));
    run.status = 0;
  }, ['only build, run and --version, on the single project of the folder; restore never downloads', 'the program prints the text of its Console.WriteLine call']);
}

function msbuildCommand(name: string): CommandDef {
  return def(name, (args, run) => {
    if (args.some((a) => /^[-/]/.test(a.value) && !/^[-/](t|target|p|property|v|verbosity|nologo|m)(:|$)/i.test(a.value))) {
      run.unsupported('These msbuild switches are not simulated; msbuild with or without a project file is.');
      return;
    }
    const project = findProject(run, 'msbuild', args.find((a) => !/^[-/]/.test(a.value)));
    if (typeof project === 'string') {
      run.out(`MSBuild version 17.12.7 for .NET Framework\n${project}`);
      run.error('no-such-path', project.trim());
      run.status = 1;
      return;
    }
    buildProject(run, project);
    const quiet = args.some((a) => /^[-/]nologo$/i.test(a.value));
    run.out(`${quiet ? '' : 'MSBuild version 17.12.7 for .NET Framework\n'}Build started ${usNow(run)}.\n\nProject "${project.abs}" on node 1 (default targets).\nCoreCompile:\n  ${project.name} -> ${joinPath(project.outDir, `${project.name}.exe`, 'windows')}\nDone Building Project "${project.abs}" (default targets).\n${BUILD_DONE}`);
    run.status = 0;
  }, ['the default targets of the single project of the folder', 'fixed timings']);
}

/** `.\app.exe` (PowerShell) / `app.exe`, `app` (cmd.exe): a program built here. */
function windowsProgram(name: string): CommandDef {
  return def(name, (_args, run, invokedAs) => {
    const typed = invokedAs.replace(/^\.[\\/]/, '');
    const file = /\.exe$/i.test(typed) ? typed : `${typed}.exe`;
    const explicit = /^\.[\\/]/.test(invokedAs);
    const abs = run.dialect === 'cmd' || explicit ? run.resolve(file) : undefined;
    const node = abs === undefined ? undefined : lookup(run.vfs, abs)?.node;
    if (!node || node.kind !== 'file') {
      if (run.dialect === 'cmd') {
        run.err(`'${invokedAs}' is not recognized as an internal or external command,\noperable program or batch file.\n`);
        run.status = 9009;
      } else {
        run.err(`${invokedAs}: The term '${invokedAs}' is not recognized as a name of a cmdlet, function, script file, or executable program.\nCheck the spelling of the name, or if a path was included, verify that the path is correct and try again.\n`);
        run.status = 1;
      }
      run.error('command-not-found', `${invokedAs}: not found`);
      return;
    }
    if (!node.content.startsWith(MZ_HEADER)) {
      run.unsupported(`${invokedAs} is not a program the simulator can run.`);
      return;
    }
    run.out(node.content.slice(MZ_HEADER.length));
    run.status = 0;
    if (run.dialect === 'pwsh') run.setEnv({ ...run.env, lastExitCode: 0 });
  }, ['programs built in the lab print a fixed text']);
}

export function buildPosix(): Record<string, CommandDef> {
  return { make: makeCommand(), './app': posixProgram('./app') };
}

export function buildPwsh(): Record<string, CommandDef> {
  return { dotnet: dotnetCommand(), 'dotnet.exe': dotnetCommand(), '.\\app.exe': windowsProgram('.\\app.exe'), './app.exe': windowsProgram('./app.exe'), '.\\app': windowsProgram('.\\app') };
}

export function buildCmd(): Record<string, CommandDef> {
  return { dotnet: dotnetCommand(), msbuild: msbuildCommand('msbuild'), 'msbuild.exe': msbuildCommand('msbuild.exe'), 'app.exe': windowsProgram('app.exe'), app: windowsProgram('app'), '.\\app.exe': windowsProgram('.\\app.exe') };
}
