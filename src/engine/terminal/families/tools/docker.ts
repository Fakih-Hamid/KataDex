/**
 * `docker` (Docker Engine 27 CLI wording), the same program on every profile: ps (-a, -q), logs (--tail,
 * -f, -t), exec (a command, `sh -c`, or `-it … sh` with a small in-container shell that ends with exit),
 * start / stop / restart, images, run (-d, --name, -p, -e, --rm), rm, pull, volume ls / rm, and
 * `docker compose` up (-d, --build) / ps / logs / down (-v) / stop / start from compose.yaml in the current
 * folder. The project name is the folder name; containers are named `<project>-<service>-1`.
 *
 * The in-container shell knows ls, cat, cd, pwd, echo (with > and >>), env, whoami, hostname, id,
 * nginx -t and exit; anything else answers "not found" as sh would. Timings in compose progress lines
 * are omitted.
 */
import type { Run } from '../../exec.ts';
import type { WordToken } from '../../types.ts';
import { addContainer, containerId, findContainer, findImage, parseComposeFile, pullImage, removeContainer, startOrder, volumesOf, withVolumes, type ComposeServiceFull, type Volume } from '../../world/containers.ts';
import type { Container, ContainerSlice } from '../../world/types.ts';
import { absJoin, def, readText } from './shared.ts';

type Ctr = Container & { readonly startedAt?: string; readonly finishedAt?: string };

function slice(run: Run): ContainerSlice {
  return run.world.containers;
}

function setSlice(run: Run, s: ContainerSlice): void {
  run.updateWorld((w) => ({ ...w, containers: s }));
}

function patch(run: Run, c: Container, p: Partial<Ctr>): void {
  setSlice(run, { ...slice(run), containers: slice(run).containers.map((x) => (x.id === c.id ? ({ ...x, ...p } as Container) : x)) });
}

function fail(run: Run, code: Parameters<Run['error']>[0], text: string, status = 1): void {
  run.err(`${text}\n`);
  run.error(code, text.split('\n')[0] ?? text);
  run.status = status;
}

function nowStamp(run: Run): string {
  return `${run.world.system.now.date} ${run.world.system.now.time}`;
}

/** Minutes since the epoch day for `YYYY-MM-DD HH:MM[:SS]` (pure arithmetic, no clock). */
function minutes(stamp: string): number {
  const [d = '', t = '00:00'] = stamp.split(' ');
  const [y = 2025, m = 1, day = 1] = d.split('-').map(Number);
  const [hh = 0, mm = 0] = t.split(':').map(Number);
  const a = Math.floor((14 - m) / 12);
  const yy = y + 4800 - a;
  const mo = m + 12 * a - 3;
  const jdn = day + Math.floor((153 * mo + 2) / 5) + 365 * yy + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) - 32045;
  return jdn * 1440 + hh * 60 + mm;
}

/** go-units HumanDuration, as docker prints it. */
function human(mins: number): string {
  if (mins < 1) return 'Less than a second';
  if (mins === 1) return 'About a minute';
  if (mins < 60) return `${mins} minutes`;
  const h = Math.round(mins / 60);
  if (h === 1) return 'About an hour';
  if (h < 48) return `${h} hours`;
  const d = Math.round(h / 24);
  if (d < 14) return `${d} days`;
  const w = Math.round(d / 7);
  if (d < 90) return `${w} weeks`;
  return `${Math.round(d / 30)} months`;
}

function since(run: Run, stamp: string): string {
  return human(Math.max(0, minutes(nowStamp(run)) - minutes(stamp)));
}

function statusText(run: Run, c: Ctr): string {
  if (c.status === 'running') return `Up ${since(run, c.startedAt ?? c.created)}`;
  if (c.status === 'exited') return `Exited (${c.exitCode ?? 0}) ${since(run, c.finishedAt ?? c.created)} ago`;
  if (c.status === 'paused') return `Up ${since(run, c.startedAt ?? c.created)} (Paused)`;
  return 'Created';
}

/** docker's tabwriter: columns padded to the widest cell plus three spaces. */
function columns(rows: readonly (readonly string[])[]): string {
  const widths = (rows[0] ?? []).map((_, i) => Math.max(...rows.map((r) => (r[i] ?? '').length)));
  return rows.map((r) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd((widths[i] ?? 0) + 3))).join('').trimEnd()).join('\n') + '\n';
}

function noSuch(run: Run, ref: string): void {
  fail(run, 'no-such-path', `Error response from daemon: No such container: ${ref}`);
}

function daemonDown(run: Run): void {
  fail(
    run,
    'usage',
    run.windows
      ? 'error during connect: this error may indicate that the docker daemon is not running: Get "http://%2F%2F.%2Fpipe%2Fdocker_engine/v1.46/containers/json": open //./pipe/docker_engine: The system cannot find the file specified.'
      : 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?',
  );
}

// ───────────────────────────── in-container shell ─────────────────────────────

const BASE_DIRS = ['/bin', '/etc', '/home', '/root', '/tmp', '/usr', '/var'];

function dirsOf(c: Container): Set<string> {
  const out = new Set<string>(['/', ...BASE_DIRS]);
  for (const f of Object.keys(c.files)) {
    const parts = f.split('/').filter((s) => s !== '');
    for (let i = 1; i < parts.length; i += 1) out.add(`/${parts.slice(0, i).join('/')}`);
  }
  return out;
}

function normPath(cwd: string, p: string): string {
  const parts = (p.startsWith('/') ? p : `${cwd}/${p}`).split('/');
  const out: string[] = [];
  for (const s of parts) {
    if (s === '' || s === '.') continue;
    if (s === '..') out.pop();
    else out.push(s);
  }
  return `/${out.join('/')}`;
}

function isAlpine(c: Container): boolean {
  return /alpine|busybox/.test(c.image);
}

interface InnerState {
  cwd: string;
}

/** Split a line on `&&` and `;` (no quoting beyond simple single/double quotes). */
function splitWords(line: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) out.push(m[1] ?? m[2] ?? m[3] ?? '');
  return out;
}

function runInner(run: Run, ref: string, line: string, st: InnerState): number {
  let status = 0;
  for (const part of line.split(/&&|;/)) {
    const text = part.trim();
    if (text === '') continue;
    status = runInnerOne(run, ref, text, st);
    if (status !== 0 && line.includes('&&')) break;
  }
  return status;
}

function runInnerOne(run: Run, ref: string, text: string, st: InnerState): number {
  const c = findContainer(slice(run), ref);
  if (!c) return 1;
  const redirect = /^(.*?)\s*(>>?)\s*(\S+)$/.exec(text);
  const body = redirect ? (redirect[1] ?? '') : text;
  const words = splitWords(body);
  const name = words[0] ?? '';
  const args = words.slice(1);
  let out = '';
  let status = 0;
  const dirs = dirsOf(c);
  const shName = isAlpine(c) ? 'sh' : 'sh: 1';
  const err = (msg: string, code = 1) => {
    run.err(`${msg}\n`);
    status = code;
  };
  switch (name) {
    case 'pwd':
      out = `${st.cwd}\n`;
      break;
    case 'cd': {
      const target = normPath(st.cwd, args[0] ?? '/root');
      if (dirs.has(target)) st.cwd = target;
      else err(`${shName}: cd: can't cd to ${args[0] ?? ''}`, 2);
      break;
    }
    case 'echo':
      out = `${args.join(' ')}\n`;
      break;
    case 'cat':
      for (const a of args) {
        const p = normPath(st.cwd, a);
        const content = c.files[p];
        if (content !== undefined) out += content;
        else err(`cat: ${a}: ${dirs.has(p) ? 'Is a directory' : 'No such file or directory'}`);
      }
      break;
    case 'ls': {
      const paths = args.filter((a) => !a.startsWith('-'));
      const targets = paths.length === 0 ? [st.cwd] : paths.map((p) => normPath(st.cwd, p));
      for (const t of targets) {
        if (c.files[t] !== undefined) {
          out += `${t}\n`;
          continue;
        }
        if (!dirs.has(t)) {
          err(`ls: ${isAlpine(c) ? '' : 'cannot access '}${isAlpine(c) ? `${t}: No such file or directory` : `'${t}': No such file or directory`}`, isAlpine(c) ? 1 : 2);
          continue;
        }
        const prefix = t === '/' ? '/' : `${t}/`;
        const names = new Set<string>();
        for (const p of [...Object.keys(c.files), ...dirs]) if (p.startsWith(prefix) && p !== t) names.add(p.slice(prefix.length).split('/')[0] ?? '');
        names.delete('');
        if (targets.length > 1) out += `${t}:\n`;
        out += [...names].sort().join('\n') + (names.size > 0 ? '\n' : '');
      }
      break;
    }
    case 'env':
    case 'printenv':
      out = `PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\nHOSTNAME=${c.id.slice(0, 12)}\nHOME=/root\n`;
      break;
    case 'whoami':
      out = 'root\n';
      break;
    case 'id':
      out = 'uid=0(root) gid=0(root) groups=0(root)\n';
      break;
    case 'hostname':
      out = `${c.id.slice(0, 12)}\n`;
      break;
    case 'nginx':
      if (!/nginx/.test(c.image)) err(`${shName}: nginx: not found`, 127);
      else if (args[0] === '-t') run.err('nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful\n');
      else if (args[0] === '-v') run.err('nginx version: nginx/1.27.0\n');
      else run.note('Starting another nginx inside the container is not simulated.');
      break;
    default:
      err(isAlpine(c) ? `sh: ${name}: not found` : `sh: 1: ${name}: not found`, 127);
  }
  if (redirect && status === 0) {
    const p = normPath(st.cwd, redirect[3] ?? '');
    const parent = p.slice(0, p.lastIndexOf('/')) || '/';
    if (!dirs.has(parent)) {
      err(`${shName}: cannot create ${redirect[3]}: Directory nonexistent`, 2);
      return status;
    }
    const prev = redirect[2] === '>>' ? (c.files[p] ?? '') : '';
    patch(run, c, { files: { ...c.files, [p]: prev + out } });
    return status;
  }
  run.out(out);
  return status;
}

// ───────────────────────────── docker subcommands ─────────────────────────────

function psRows(run: Run, list: readonly Container[]): string[][] {
  return [['CONTAINER ID', 'IMAGE', 'COMMAND', 'CREATED', 'STATUS', 'PORTS', 'NAMES'], ...list.map((c) => [c.id.slice(0, 12), c.image, c.command, `${since(run, c.created)} ago`, statusText(run, c as Ctr), c.status === 'running' ? c.ports.join(', ') : '', c.name])];
}

function logsOf(c: Container, opts: { tail: number | null; timestamps: boolean }): string[] {
  let lines = [...c.logs];
  if (opts.tail !== null) lines = opts.tail === 0 ? [] : lines.slice(-opts.tail);
  return opts.timestamps ? lines.map((l) => `${c.created.replace(' ', 'T')}.000000000Z ${l}`) : lines;
}

function startC(run: Run, c: Container): void {
  if (c.status !== 'running') patch(run, c, { status: 'running', exitCode: null, startedAt: nowStamp(run) });
  run.emit({ type: 'container-changed', name: c.name, status: 'running' });
}

function stopC(run: Run, c: Container): void {
  if (c.status === 'running' || c.status === 'paused') patch(run, c, { status: 'exited', exitCode: /postgres|nginx/.test(c.image) ? 0 : 137, finishedAt: nowStamp(run) });
  run.emit({ type: 'container-changed', name: c.name, status: 'exited' });
}

function parseLogs(run: Run, args: readonly string[]): { ref: string | undefined; tail: number | null; follow: boolean; timestamps: boolean; bad?: string } {
  let tail: number | null = null;
  let follow = false;
  let timestamps = false;
  let ref: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i] ?? '';
    if (a === '-f' || a === '--follow') follow = true;
    else if (a === '-t' || a === '--timestamps') timestamps = true;
    else if (a === '-n' || a === '--tail') {
      const v = args[++i] ?? '';
      tail = v === 'all' ? null : Number(v);
      if (Number.isNaN(tail)) return { ref, tail: null, follow, timestamps, bad: v };
    } else if (a.startsWith('--tail=')) tail = Number(a.slice(7));
    else if (/^-n\d+$/.test(a)) tail = Number(a.slice(2));
    else if (/^-[ft]+$/.test(a)) {
      follow ||= a.includes('f');
      timestamps ||= a.includes('t');
    } else if (!a.startsWith('-')) ref ??= a;
  }
  void run;
  return { ref, tail, follow, timestamps };
}

function execCmd(run: Run, args: readonly string[]): void {
  let i = 0;
  let interactive = false;
  let tty = false;
  for (; i < args.length; i += 1) {
    const a = args[i] ?? '';
    if (!a.startsWith('-')) break;
    if (a === '-u' || a === '--user' || a === '-w' || a === '--workdir' || a === '-e' || a === '--env') {
      i += 1;
      continue;
    }
    if (/^-[it]+$/.test(a)) {
      interactive ||= a.includes('i');
      tty ||= a.includes('t');
    } else if (a === '--interactive') interactive = true;
    else if (a === '--tty') tty = true;
    else if (a === '-d' || a === '--detach') continue;
    else {
      fail(run, 'invalid-option', `unknown flag: ${a}\nSee 'docker exec --help'.`, 125);
      return;
    }
  }
  const ref = args[i];
  const cmd = args.slice(i + 1);
  if (ref === undefined || cmd.length === 0) {
    fail(run, 'usage', `"docker exec" requires at least 2 arguments.\nSee 'docker exec --help'.\n\nUsage:  docker exec [OPTIONS] CONTAINER COMMAND [ARG...]\n\nExecute a command in a running container`, 1);
    return;
  }
  const c = findContainer(slice(run), ref);
  if (!c) {
    noSuch(run, ref);
    return;
  }
  if (c.status !== 'running') {
    fail(run, 'usage', `Error response from daemon: container ${c.id} is not running`);
    return;
  }
  const prog = cmd[0] ?? '';
  if (/\s/.test(prog)) {
    fail(run, 'command-not-found', `OCI runtime exec failed: exec failed: unable to start container process: exec: "${prog}": stat ${prog}: no such file or directory: unknown`, 127);
    return;
  }
  const shells = ['sh', '/bin/sh', 'bash', '/bin/bash', 'ash'];
  if (shells.includes(prog)) {
    if (prog.includes('bash') && isAlpine(c)) {
      fail(run, 'command-not-found', `OCI runtime exec failed: exec failed: unable to start container process: exec: "${prog}": executable file not found in $PATH: unknown`, 126);
      return;
    }
    if (cmd[1] === '-c') {
      run.status = runInner(run, ref, cmd[2] ?? '', { cwd: '/' });
      return;
    }
    if (!interactive) {
      run.note('Without -i the shell gets no input and exits at once; use docker exec -it.');
      return;
    }
    if (!tty) run.note('Without -t there is no prompt; docker exec -it gives a usual interactive shell.');
    const st: InnerState = { cwd: '/' };
    const bash = prog.includes('bash');
    run.note(`You are inside the container ${c.name} as root; type exit to come back.`);
    for (;;) {
      const prompt = !tty ? '' : bash ? `root@${c.id.slice(0, 12)}:${st.cwd === '/root' ? '~' : st.cwd}# ` : isAlpine(c) ? `${st.cwd} # ` : '# ';
      const line = run.ask(prompt).trim();
      if (line === 'exit' || line.startsWith('exit ')) break;
      if (line === '') continue;
      runInner(run, ref, line, st);
    }
    return;
  }
  run.status = runInner(run, ref, cmd.map((w) => (/\s/.test(w) ? `"${w}"` : w)).join(' '), { cwd: '/' });
}

function runCmd(run: Run, args: readonly string[]): void {
  let detach = false;
  let name: string | undefined;
  const ports: string[] = [];
  let i = 0;
  for (; i < args.length; i += 1) {
    const a = args[i] ?? '';
    if (!a.startsWith('-')) break;
    if (a === '-d' || a === '--detach') detach = true;
    else if (a === '--name') name = args[++i];
    else if (a === '-p' || a === '--publish') ports.push(args[++i] ?? '');
    else if (a === '-e' || a === '--env' || a === '-v' || a === '--volume' || a === '-w') i += 1;
    else if (a === '--rm' || /^-[it]+$/.test(a) || /^-[dit]+$/.test(a)) detach ||= a.includes('d') && a !== '--rm';
    else {
      fail(run, 'invalid-option', `unknown flag: ${a}\nSee 'docker run --help'.`, 125);
      return;
    }
  }
  const image = args[i];
  if (image === undefined) {
    fail(run, 'usage', `docker: 'docker run' requires at least 1 argument\n\nUsage:  docker run [OPTIONS] IMAGE [COMMAND] [ARG...]\n\nSee 'docker run --help' for more information`, 125);
    return;
  }
  const ref = image.includes(':') ? image : `${image}:latest`;
  if (!findImage(slice(run), ref)) {
    run.err(`Unable to find image '${ref}' locally\n`);
    const pulled = pullImage(slice(run), ref);
    if (!pulled) {
      fail(run, 'no-such-path', `docker: Error response from daemon: pull access denied for ${image.split(':')[0]}, repository does not exist or may require 'docker login': denied: requested access to the resource is denied.\nSee 'docker run --help'.`, 125);
      return;
    }
    run.err(`${ref.split(':')[1]}: Pulling from library/${ref.split(':')[0]}\nDigest: sha256:${pulled.image.id.padEnd(64, '0')}\nStatus: Downloaded newer image for ${ref}\n`);
    setSlice(run, pulled.slice);
  }
  const cname = name ?? `${ref.split(':')[0]?.replace(/[^a-z0-9]/g, '')}_${containerId(ref, nowStamp(run)).slice(0, 6)}`;
  const existing = findContainer(slice(run), cname);
  if (existing && existing.name === cname) {
    fail(run, 'usage', `docker: Error response from daemon: Conflict. The container name "/${cname}" is already in use by container "${existing.id}". You have to remove (or rename) that container to be able to reuse that name.\nSee 'docker run --help'.`, 125);
    return;
  }
  const added = addContainer(slice(run), {
    name: cname,
    image: ref.replace(/:latest$/, ''),
    command: '"/docker-entrypoint.…"',
    status: 'running',
    exitCode: null,
    created: nowStamp(run),
    ports: ports.map((p) => (/^\d+:\d+$/.test(p) ? `0.0.0.0:${p.split(':')[0]}->${p.split(':')[1]}/tcp` : p)),
    logs: [],
    files: {},
  });
  setSlice(run, added.slice);
  run.emit({ type: 'container-changed', name: cname, status: 'running' });
  if (detach) {
    run.out(`${added.container.id}\n`);
    return;
  }
  run.keepRunning({ name: 'docker', command: `docker run ${args.join(' ')}` });
}

// ───────────────────────────── compose ─────────────────────────────

const COMPOSE_FILES = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'];

function composeProject(run: Run): { project: string; services: ComposeServiceFull[]; volumes: readonly string[]; dir: string } | undefined {
  for (const f of COMPOSE_FILES) {
    const text = readText(run, absJoin(run.vfs, run.cwd, f));
    if (text !== undefined) {
      const parsed = parseComposeFile(text);
      const base = run.cwd.split(/[\\/]/).filter((s) => s !== '').pop() ?? 'project';
      return { project: base.toLowerCase().replace(/[^a-z0-9_-]/g, ''), services: startOrder(parsed.services), volumes: parsed.volumes, dir: run.cwd };
    }
  }
  return undefined;
}

function progress(run: Run, lines: readonly [string, string][]): void {
  if (lines.length === 0) return;
  const w = Math.max(...lines.map(([n]) => n.length));
  run.err(`[+] Running ${lines.length}/${lines.length}\n${lines.map(([n, s]) => ` ✔ ${n.padEnd(w)}  ${s}`).join('\n')}\n`);
}

function defaultLogs(image: string): string[] {
  if (/nginx/.test(image)) return ['/docker-entrypoint.sh: Configuration complete; ready for start up'];
  if (/postgres/.test(image)) return ['PostgreSQL init process complete; ready for start up.', 'LOG:  database system is ready to accept connections'];
  if (/redis/.test(image)) return ['Ready to accept connections tcp'];
  return ['Listening on http://0.0.0.0:8000'];
}

function composeCmd(run: Run, args: readonly string[]): void {
  let i = 0;
  while (args[i] === '-f' || args[i] === '--file' || args[i] === '-p' || args[i] === '--project-name') i += 2;
  const sub = args[i];
  const rest = args.slice(i + 1);
  if (sub === undefined) {
    run.out('Usage:  docker compose [OPTIONS] COMMAND\n\nDefine and run multi-container applications with Docker\n\nCommands:\n  down        Stop and remove containers, networks\n  logs        View output from containers\n  ps          List containers\n  up          Create and start containers\n');
    return;
  }
  if (sub === 'version') {
    run.out('Docker Compose version v2.29.1\n');
    return;
  }
  const proj = composeProject(run);
  if (!proj) {
    fail(run, 'no-such-path', 'no configuration file provided: not found');
    return;
  }
  const cname = (s: string) => `${proj.project}-${s}-1`;
  const mine = () => slice(run).containers.filter((c) => c.project === proj.project);
  const wanted: string[] = [];
  for (let k = 0; k < rest.length; k += 1) {
    const a = rest[k] ?? '';
    if (a === '--tail' || a === '-n' || a === '--timeout' || a === '-t' && sub !== 'logs') k += 1;
    else if (!a.startsWith('-')) wanted.push(a);
  }
  const pick = (list: readonly ComposeServiceFull[]) => (wanted.length === 0 ? list : list.filter((s) => wanted.includes(s.name)));
  for (const w of wanted) {
    if (['up', 'logs', 'stop', 'start', 'restart'].includes(sub) && !proj.services.some((s) => s.name === w)) {
      fail(run, 'usage', `no such service: ${w}`);
      return;
    }
  }
  switch (sub) {
    case 'up': {
      const detach = rest.includes('-d') || rest.includes('--detach');
      if (rest.includes('--build')) run.note('Image builds are not simulated: services with build: get an image named after the project and service.');
      const lines: [string, string][] = [];
      if (mine().length === 0) lines.push([`Network ${proj.project}_default`, 'Created']);
      let vols = volumesOf(slice(run));
      for (const v of proj.volumes) {
        const vn = `${proj.project}_${v}`;
        if (!vols.some((x) => x.name === vn)) {
          vols = [...vols, { name: vn, driver: 'local', project: proj.project }];
          lines.push([`Volume "${vn}"`, 'Created']);
        }
      }
      setSlice(run, withVolumes(slice(run), vols));
      for (const s of pick(proj.services)) {
        const n = cname(s.name);
        const c = findContainer(slice(run), n);
        if (c && c.name === n && c.status === 'running') {
          lines.push([`Container ${n}`, 'Running']);
          continue;
        }
        if (c && c.name === n) {
          startC(run, c);
          lines.push([`Container ${n}`, 'Started']);
          continue;
        }
        const image = s.image !== '' ? s.image : `${proj.project}-${s.name}`;
        const added = addContainer(slice(run), {
          name: n,
          image,
          command: s.command ? `"${s.command.length > 20 ? `${s.command.slice(0, 19)}…` : s.command}"` : /postgres/.test(image) ? '"docker-entrypoint.s…"' : /nginx/.test(image) ? '"/docker-entrypoint.…"' : '"python app.py"',
          status: 'running',
          exitCode: null,
          created: nowStamp(run),
          ports: s.ports.map((p) => (/^\d+:\d+$/.test(p) ? `0.0.0.0:${p.split(':')[0]}->${p.split(':')[1]}/tcp` : `${p}/tcp`)),
          logs: defaultLogs(image),
          files: /nginx/.test(image) ? { '/etc/nginx/conf.d/default.conf': 'server {\n    listen 80;\n    root /usr/share/nginx/html;\n}\n', '/usr/share/nginx/html/index.html': '<h1>Shop</h1>\n' } : {},
          project: proj.project,
        });
        setSlice(run, added.slice);
        run.emit({ type: 'container-changed', name: n, status: 'running' });
        lines.push([`Container ${n}`, 'Started']);
      }
      progress(run, lines);
      if (!detach) {
        const names = pick(proj.services).map((s) => cname(s.name));
        run.out(`Attaching to ${names.join(', ')}\n`);
        const w = Math.max(...names.map((n) => n.length));
        for (const n of names) for (const l of findContainer(slice(run), n)?.logs ?? []) run.out(`${n.padEnd(w)}  | ${l}\n`);
        run.keepRunning({ name: 'docker', command: 'docker compose up' });
      }
      return;
    }
    case 'down': {
      const lines: [string, string][] = [];
      const list = [...mine()].reverse();
      for (const c of list) {
        setSlice(run, removeContainer(slice(run), c.id) ?? slice(run));
        run.emit({ type: 'container-changed', name: c.name, status: 'removed' });
        lines.push([`Container ${c.name}`, 'Removed']);
      }
      if (list.length > 0) lines.push([`Network ${proj.project}_default`, 'Removed']);
      if (rest.includes('-v') || rest.includes('--volumes')) {
        const gone = volumesOf(slice(run)).filter((v) => proj.volumes.some((x) => `${proj.project}_${x}` === v.name));
        setSlice(run, withVolumes(slice(run), volumesOf(slice(run)).filter((v) => !gone.includes(v))));
        for (const v of gone) lines.push([`Volume ${v.name}`, 'Removed']);
      }
      progress(run, lines);
      return;
    }
    case 'ps': {
      const all = rest.includes('-a') || rest.includes('--all');
      const list = mine().filter((c) => all || c.status === 'running');
      const svc = (c: Container) => c.name.slice(proj.project.length + 1).replace(/-1$/, '');
      run.out(columns([['NAME', 'IMAGE', 'COMMAND', 'SERVICE', 'CREATED', 'STATUS', 'PORTS'], ...list.map((c) => [c.name, c.image, c.command, svc(c), `${since(run, c.created)} ago`, statusText(run, c as Ctr), c.status === 'running' ? c.ports.join(', ') : ''])]));
      return;
    }
    case 'logs': {
      const o = parseLogs(run, rest);
      const names = pick(proj.services).map((s) => cname(s.name)).filter((n) => findContainer(slice(run), n)?.name === n);
      const w = Math.max(0, ...names.map((n) => n.length));
      for (const n of names) {
        const c = findContainer(slice(run), n);
        if (c) for (const l of logsOf(c, o)) run.out(`${n.padEnd(w)}  | ${l}\n`);
      }
      if (o.follow) run.keepRunning({ name: 'docker', command: 'docker compose logs -f' });
      return;
    }
    case 'stop':
    case 'start':
    case 'restart': {
      const lines: [string, string][] = [];
      for (const s of pick(proj.services)) {
        const c = findContainer(slice(run), cname(s.name));
        if (!c || c.name !== cname(s.name)) continue;
        if (sub === 'stop') stopC(run, c);
        else startC(run, c);
        lines.push([`Container ${c.name}`, sub === 'stop' ? 'Stopped' : sub === 'start' ? 'Started' : 'Restarted']);
      }
      progress(run, lines);
      return;
    }
    default:
      run.unsupported(`docker compose ${sub} is not simulated; up, down, ps, logs, stop, start and restart are.`);
  }
}

export function dockerCommand() {
  return def(
    'docker',
    'external',
    ['image builds (docker build, compose --build)', 'networks and port reachability', 'the in-container shell knows only a few commands', 'live log streaming (-f prints the existing lines, then the command keeps running)'],
    (args: readonly WordToken[], run: Run) => {
      const v = args.map((a) => a.value);
      const sub = v[0];
      const rest = v.slice(1);
      if (sub === undefined) {
        run.out('Usage:  docker [OPTIONS] COMMAND\n\nA self-sufficient runtime for containers\n\nCommon Commands:\n  run         Create and run a new container from an image\n  exec        Execute a command in a running container\n  ps          List containers\n  images      List images\n  logs        Fetch the logs of a container\n  start       Start one or more stopped containers\n  stop        Stop one or more running containers\n  compose     Docker Compose\n');
        return;
      }
      if (sub === '--version' || sub === '-v') {
        run.out('Docker version 27.1.1, build 6312585\n');
        return;
      }
      if (!slice(run).daemonRunning) {
        daemonDown(run);
        return;
      }
      switch (sub) {
        case 'ps':
        case 'container': {
          if (sub === 'container' && rest[0] !== 'ls' && rest[0] !== 'list') break;
          const flags = sub === 'container' ? rest.slice(1) : rest;
          const all = flags.some((f) => f === '-a' || f === '--all' || /^-[aq]+$/.test(f) && f.includes('a'));
          const quiet = flags.some((f) => f === '-q' || f === '--quiet' || /^-[aq]+$/.test(f) && f.includes('q'));
          const list = slice(run).containers.filter((c) => all || c.status === 'running');
          if (quiet) run.out(list.map((c) => `${c.id.slice(0, 12)}\n`).join(''));
          else run.out(columns(psRows(run, list)));
          return;
        }
        case 'logs': {
          const o = parseLogs(run, rest);
          if (o.bad !== undefined) {
            fail(run, 'invalid-option', `invalid value for tail: "${o.bad}"`);
            return;
          }
          if (o.ref === undefined) {
            fail(run, 'usage', `"docker logs" requires exactly 1 argument.\nSee 'docker logs --help'.\n\nUsage:  docker logs [OPTIONS] CONTAINER\n\nFetch the logs of a container`);
            return;
          }
          const c = findContainer(slice(run), o.ref);
          if (!c) {
            noSuch(run, o.ref);
            return;
          }
          for (const l of logsOf(c, o)) run.out(`${l}\n`);
          if (o.follow && c.status === 'running') run.keepRunning({ name: 'docker', command: `docker logs -f ${o.ref}` });
          return;
        }
        case 'exec':
          execCmd(run, rest);
          return;
        case 'start':
        case 'stop':
        case 'restart':
        case 'kill': {
          const refs = rest.filter((a) => !a.startsWith('-'));
          if (refs.length === 0) {
            fail(run, 'usage', `"docker ${sub}" requires at least 1 argument.\nSee 'docker ${sub} --help'.`);
            return;
          }
          const missing: string[] = [];
          for (const r of refs) {
            const c = findContainer(slice(run), r);
            if (!c) {
              missing.push(r);
              continue;
            }
            if (sub === 'start') startC(run, c);
            else if (sub === 'stop' || sub === 'kill') stopC(run, c);
            else {
              stopC(run, c);
              startC(run, findContainer(slice(run), c.id) ?? c);
            }
            run.out(`${r}\n`);
          }
          if (missing.length > 0) fail(run, 'no-such-path', `${missing.map((m) => `Error response from daemon: No such container: ${m}`).join('\n')}${sub === 'start' ? `\nError: failed to start containers: ${missing.join(', ')}` : ''}`);
          return;
        }
        case 'rm': {
          const force = rest.includes('-f') || rest.includes('--force');
          for (const r of rest.filter((a) => !a.startsWith('-'))) {
            const c = findContainer(slice(run), r);
            if (!c) {
              noSuch(run, r);
              continue;
            }
            if (c.status === 'running' && !force) {
              fail(run, 'usage', `Error response from daemon: cannot remove container "/${c.name}": container is running: stop the container before removing or force remove`);
              continue;
            }
            setSlice(run, removeContainer(slice(run), c.id) ?? slice(run));
            run.emit({ type: 'container-changed', name: c.name, status: 'removed' });
            run.out(`${r}\n`);
          }
          return;
        }
        case 'images':
        case 'image': {
          if (sub === 'image' && rest[0] !== 'ls') break;
          run.out(columns([['REPOSITORY', 'TAG', 'IMAGE ID', 'CREATED', 'SIZE'], ...slice(run).images.map((im) => [im.repository, im.tag, im.id, `${since(run, `${im.created} 00:00`)} ago`, `${im.sizeMb}MB`])]));
          return;
        }
        case 'pull': {
          const ref = rest[0] ?? '';
          const full = ref.includes(':') ? ref : `${ref}:latest`;
          const pulled = pullImage(slice(run), full);
          if (!pulled) {
            fail(run, 'no-such-path', `Error response from daemon: pull access denied for ${ref.split(':')[0]}, repository does not exist or may require 'docker login': denied: requested access to the resource is denied`);
            return;
          }
          setSlice(run, pulled.slice);
          run.out(`${full.split(':')[1]}: Pulling from library/${full.split(':')[0]}\nDigest: sha256:${pulled.image.id.padEnd(64, '0')}\nStatus: Downloaded newer image for ${full}\ndocker.io/library/${full}\n`);
          return;
        }
        case 'run':
          runCmd(run, rest);
          return;
        case 'volume': {
          const vols = volumesOf(slice(run));
          if (rest[0] === 'ls' || rest[0] === 'list') {
            run.out(columns([['DRIVER', 'VOLUME NAME'], ...vols.map((x) => [x.driver, x.name])]));
            return;
          }
          if (rest[0] === 'rm') {
            for (const n of rest.slice(1).filter((a) => !a.startsWith('-'))) {
              const used = slice(run).containers.some((c) => c.project !== undefined && n.startsWith(`${c.project}_`));
              if (!vols.some((x: Volume) => x.name === n)) {
                fail(run, 'no-such-path', `Error response from daemon: get ${n}: no such volume`);
                continue;
              }
              if (used) {
                fail(run, 'usage', `Error response from daemon: remove ${n}: volume is in use`);
                continue;
              }
              setSlice(run, withVolumes(slice(run), vols.filter((x) => x.name !== n)));
              run.out(`${n}\n`);
            }
            return;
          }
          break;
        }
        case 'compose':
          composeCmd(run, rest);
          return;
        default:
          break;
      }
      const known = ['build', 'push', 'login', 'inspect', 'network', 'cp', 'stats', 'top', 'system', 'tag', 'save', 'load', 'image', 'container', 'volume'];
      if (known.includes(sub)) {
        run.unsupported(`docker ${sub}${rest[0] ? ` ${rest[0]}` : ''} is real but not simulated; ps, logs, exec, start, stop, restart, rm, images, pull, run, volume ls/rm and compose are.`);
        return;
      }
      fail(run, 'usage', `docker: unknown command: docker ${sub}\n\nRun 'docker --help' for more information`);
    },
  );
}
