import { describe, expect, it } from 'vitest';
import { TOOLS_SCENARIOS } from '../scenarios/tools.ts';
import { createSession, submit } from '../session.ts';
import type { ShellProfileId, TerminalEvent, TerminalState } from '../types.ts';
import { lookup } from '../vfs.ts';
import { readArchive } from '../world/archive.ts';
import { parseComposeFile, startOrder, volumesOf } from '../world/containers.ts';
import { applyHunks, diffHunks, findRepo, gitStatus, isIgnored, merge3, parseIgnore } from '../world/git.ts';
import { familyCollisions } from './index.ts';

const ALL: readonly ShellProfileId[] = ['linux-bash', 'macos-zsh', 'windows-pwsh', 'windows-cmd'];

function session(profile: ShellProfileId, fixture: string, cwd = '~'): TerminalState {
  return createSession(profile, fixture, { cwd });
}

/** Run lines; `out` is the text (stdout, stderr and questions) of the last line. */
function run(state: TerminalState, ...lines: string[]): { state: TerminalState; out: string; events: TerminalEvent[]; status: number } {
  let out = '';
  let status = 0;
  const events: TerminalEvent[] = [];
  for (const line of lines) {
    const r = submit(state, line);
    state = r.state;
    events.push(...r.events);
    out = r.events.map((e) => (e.type === 'output' ? e.text : e.type === 'question' ? e.text : '')).join('');
    const exit = r.events.find((e) => e.type === 'exit');
    status = exit?.type === 'exit' ? exit.status : status;
  }
  return { state, out, events, status };
}

const file = (s: TerminalState, p: string) => {
  const n = lookup(s.vfs, p)?.node;
  return n?.kind === 'file' ? n.content : undefined;
};

describe('tools family registry', () => {
  it('adds no command collisions', () => {
    expect(familyCollisions()).toEqual([]);
  });

  it('has at least three goal scenarios per skill on every profile that the skill covers', () => {
    const skills = new Set(TOOLS_SCENARIOS.map((s) => s.skillId));
    expect(skills.size).toBe(22);
    for (const skill of skills) {
      for (const p of ALL) {
        const n = TOOLS_SCENARIOS.filter((s) => s.skillId === skill && s.profiles.includes(p)).length;
        expect(n, `${skill} on ${p}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('gives every scenario a trap', () => {
    for (const s of TOOLS_SCENARIOS) expect(s.kind === 'goal' && (s.traps?.length ?? 0) > 0, s.id).toBe(true);
  });
});

describe('git', () => {
  it.each(ALL)('prints status in long and short forms on %s', (p) => {
    const s = session(p, 'tools-git', '~/app');
    const long = run(s, 'git status');
    expect(long.out).toContain("On branch main\nYour branch is up to date with 'origin/main'.");
    expect(long.out).toContain('Changes to be committed:');
    expect(long.out).toContain('\tmodified:   src/app.ts');
    expect(long.out).toContain('Untracked files:');
    expect(run(s, 'git status -sb').out.trimEnd() + '\n').toBe('## main...origin/main\n M src/app.ts\nM  src/login.ts\n?? .env\n?? notes.md\n');
  });

  it('honours .gitignore in status and add', () => {
    const r = run(session('linux-bash', 'tools-git', '~/app'), 'echo .env >> .gitignore', 'git add .', 'git status -s');
    expect(r.out).not.toContain('.env');
    expect(r.out).toContain('A  notes.md');
  });

  it('stages one hunk with add -p', () => {
    const r = run(session('macos-zsh', 'tools-git', '~/app'), 'git add -p src/app.ts', 'n', 'y', 'git status -s');
    expect(r.out).toContain('MM src/app.ts');
  });

  it('commits staged work, aborts on an empty message, reports nothing to commit', () => {
    const s = session('linux-bash', 'tools-git', '~/app');
    const c = run(s, 'git commit -m "Fix login redirect"');
    expect(c.out).toMatch(/^\[main [0-9a-f]{7}\] Fix login redirect\n 1 file changed, 1 insertion\(\+\), 1 deletion\(-\)\n/);
    expect(c.events.some((e) => e.type === 'git-changed')).toBe(true);
    expect(run(s, 'git commit -m ""').out).toContain('Aborting commit due to empty commit message.');
    const edit = run(session('linux-bash', 'tools-git-edit', '~/app'), 'git commit -m "x"');
    expect(edit.out).toContain('no changes added to commit');
    expect(edit.status).toBe(1);
  });

  it('rejects a push when origin moved on, with the real hint', () => {
    const r = run(session('windows-cmd', 'tools-git-diverged', '~/app'), 'git push');
    expect(r.out).toContain(' ! [rejected]        main -> main (fetch first)');
    expect(r.out).toContain("hint: 'git pull' before pushing again.");
    expect(r.status).toBe(1);
  });

  it('explains divergent branches on pull and rebases with --rebase', () => {
    const s = session('windows-pwsh', 'tools-git-diverged', '~/app');
    expect(run(s, 'git pull').out).toContain('fatal: Need to specify how to reconcile divergent branches.');
    const r = run(s, 'git pull --rebase', 'git log --oneline -n 2');
    expect(r.out).toMatch(/Add contact page\n[0-9a-f]{7} (\(origin\/main\) )?Explain how to install\n/);
  });

  it('stash leaves untracked files without -u and keeps them with -u', () => {
    const plain = run(session('linux-bash', 'tools-git-wip', '~/app'), 'git stash', 'git status -s');
    expect(plain.out).toBe('?? notes.md\n');
    const u = run(session('linux-bash', 'tools-git-wip', '~/app'), 'git stash -u', 'git stash list');
    expect(u.out).toMatch(/^stash@\{0\}: WIP on main: /);
    expect(file(u.state, '/home/user/app/notes.md')).toBeUndefined();
  });

  it('clones https and scp-style URLs into the VFS', () => {
    const s = run(session('macos-zsh', 'tools-clone'), 'git clone git@lab.example:team/app.git webapp');
    expect(s.out).toContain("Cloning into 'webapp'...");
    expect(findRepo(s.state.world.git, s.state.vfs, '/Users/user/webapp')).toBeDefined();
    expect(run(session('linux-bash', 'tools-clone'), 'git clone https://lab.example/nope.git').out).toContain("fatal: repository 'https://lab.example/nope.git/' not found");
  });
});

describe('git world helpers', () => {
  it('parses ignore rules and diff hunks', () => {
    const rules = parseIgnore('node_modules/\n*.log\n!keep.log\n');
    expect(isIgnored(rules, 'debug.log')).toBe(true);
    expect(isIgnored(rules, 'keep.log')).toBe(false);
    const a = 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n';
    const b = 'A\nb\nc\nd\ne\nf\ng\nh\ni\nJ\n';
    const hunks = diffHunks(a, b, 1);
    expect(hunks.length).toBe(2);
    expect(applyHunks(a, b, [1])).toBe('a\nb\nc\nd\ne\nf\ng\nh\ni\nJ\n');
    expect(merge3('x\na\nb\ny\n', 'X\na\nb\ny\n', 'x\na\nb\nY\n')).toMatchObject({ ok: true, text: 'X\na\nb\nY\n' });
    expect(merge3('x\ny\n', 'X\ny\n', 'x\nY\n').ok).toBe(false);
  });

  it('reports unstaged and staged changes', () => {
    const s = session('linux-bash', 'tools-git', '~/app');
    const repo = findRepo(s.world.git, s.vfs, '/home/user/app')!;
    const st = gitStatus(repo, s.vfs);
    expect(st.staged.map((c) => c.path)).toEqual(['src/login.ts']);
    expect(st.unstaged.map((c) => c.path)).toEqual(['src/app.ts']);
  });
});

describe('package managers', () => {
  it('apt needs root, then installs with dependencies', () => {
    const s = session('linux-bash', 'tools-pkg');
    const denied = run(s, 'apt install jq');
    expect(denied.out).toContain('are you root?');
    expect(denied.status).toBe(100);
    const ok = run(s, 'sudo apt install -y jq');
    expect(ok.out).toContain('The following NEW packages will be installed:\n  jq libjq1\n');
    expect(ok.events.filter((e) => e.type === 'package-changed').length).toBe(2);
  });

  it('apt upgrade sees nothing until apt update', () => {
    const s = session('linux-bash', 'tools-pkg');
    expect(run(s, 'sudo apt upgrade -y').out).toContain('0 upgraded, 0 newly installed');
    expect(run(s, 'sudo apt update').out).toContain("2 packages can be upgraded. Run 'apt list --upgradable' to see them.");
  });

  it('brew refuses root and does not exist on Linux', () => {
    expect(run(session('macos-zsh', 'tools-pkg'), 'sudo brew install jq').out).toContain('Running Homebrew as root is extremely dangerous');
    expect(run(session('linux-bash', 'tools-pkg'), 'brew install jq').out).toBe('bash: brew: command not found\n');
    expect(run(session('macos-zsh', 'tools-pkg'), 'apt install jq').out).toBe('zsh: command not found: apt\n');
  });

  it.each(['windows-pwsh', 'windows-cmd'] as const)('winget wants an exact id on %s', (p) => {
    const s = session(p, 'tools-pkg');
    expect(run(s, 'winget install python').out).toContain('Multiple packages found matching input criteria. Please refine the input.');
    expect(run(s, 'winget install --id jq -e').out).toContain('No package found matching input criteria.');
    expect(run(s, 'winget install --id jqlang.jq -e').out).toContain('Found jq [jqlang.jq] Version 1.7.1');
    expect(run(s, 'winget upgrade').out).toContain('2 upgrades available.');
  });

  it('pip is externally managed outside a venv on Linux and macOS, venv pip works', () => {
    const lin = session('linux-bash', 'tools-py', '~/proj');
    expect(run(lin, 'pip3 install rich').out).toContain('error: externally-managed-environment');
    expect(run(lin, 'sudo pip install rich').out).toContain('error: externally-managed-environment');
    const r = run(lin, 'python3 -m venv .venv', '.venv/bin/pip install -r requirements.txt');
    expect(r.out).toContain('Successfully installed idna-3.7 requests-2.32.3 rich-13.7.1 urllib3-2.2.2');
    expect(run(r.state, '.venv/bin/pip freeze').out).toBe('idna==3.7\nrequests==2.32.3\nrich==13.7.1\nurllib3==2.2.2\n');
  });

  it('venv activation scripts switch pip on Windows', () => {
    const cmd = run(session('windows-cmd', 'tools-py-venv', '~/proj'), '.venv\\Scripts\\activate.bat', 'echo %VIRTUAL_ENV%');
    expect(cmd.out).toContain('C:\\Users\\user\\proj\\.venv');
    const ps = run(session('windows-pwsh', 'tools-py-venv', '~/proj'), '.\\.venv\\Scripts\\Activate.ps1', 'py -m pip list');
    expect(ps.out).toContain('requests 2.32.3');
    const global = run(session('windows-pwsh', 'tools-py-venv', '~/proj'), 'pip install rich');
    expect(global.out).toContain('Defaulting to user installation because normal site-packages is not writeable');
  });

  it('npm ci needs a lock in sync, npm install -D writes devDependencies', () => {
    const drift = run(session('linux-bash', 'tools-node-drift', '~/web'), 'npm ci');
    expect(drift.out).toContain('npm error Missing: dayjs@^1.11.11 from lock file');
    const ci = run(session('macos-zsh', 'tools-node', '~/web'), 'npm ci');
    expect(ci.out).toContain('added 2 packages, and audited 3 packages');
    const dev = run(session('windows-cmd', 'tools-node', '~/web'), 'npm install -D typescript');
    expect(file(dev.state, 'C:\\Users\\user\\web\\package.json')).toContain('"devDependencies": {\n    "typescript": "^5.5.3"');
  });
});

describe('docker', () => {
  it.each(ALL)('ps hides stopped containers unless -a on %s', (p) => {
    const s = session(p, 'tools-docker');
    expect(run(s, 'docker ps').out).not.toContain('old-job');
    const all = run(s, 'docker ps -a').out;
    expect(all.split('\n')[0]).toBe('CONTAINER ID   IMAGE              COMMAND                  CREATED        STATUS                      PORTS                  NAMES');
    expect(all).toContain('Exited (137) 16 hours ago');
  });

  it('logs --tail, wrong names, exec with a nested shell and exit', () => {
    const s = session('linux-bash', 'tools-docker');
    expect(run(s, 'docker logs --tail 1 web').out).toContain('"GET /admin HTTP/1.1" 403');
    expect(run(s, 'docker logs nope').out).toBe('Error response from daemon: No such container: nope\n');
    const r = run(s, 'docker exec -it web sh', 'cat /etc/nginx/conf.d/default.conf', 'exit');
    expect(r.out).toBe('');
    expect(r.events.some((e) => e.type === 'question' && e.text === '# ')).toBe(true);
    expect(run(s, 'docker exec web "ls /usr"').out).toContain('OCI runtime exec failed');
    expect(run(s, 'docker exec -it db bash', 'whoami', 'exit').events.some((e) => e.type === 'question' && e.text.startsWith('root@7c6d5e4f3a2b:/# '))).toBe(true);
  });

  it('compose up -d, ps, down keeps volumes, down -v removes them', () => {
    const s = session('windows-pwsh', 'tools-docker-shop', '~/shop');
    const up = run(s, 'docker compose up -d');
    expect(up.out).toContain(' \u2714 Container shop-web-1   Started');
    expect(run(up.state, 'docker compose ps').out).toContain('shop-web-1   nginx:1.27');
    const down = run(up.state, 'docker compose down');
    expect(volumesOf(down.state.world.containers).map((v) => v.name)).toEqual(['shop_db-data']);
    const downV = run(up.state, 'docker compose down -v');
    expect(volumesOf(downV.state.world.containers)).toEqual([]);
    expect(run(session('linux-bash', 'tools-docker-stack'), 'docker compose ps').out).toBe('no configuration file provided: not found\n');
  });

  it('reads the compose subset', () => {
    const f = parseComposeFile('services:\n  web:\n    image: nginx\n    depends_on:\n      - db\n  db:\n    image: postgres\n    volumes:\n      - data:/var/lib\nvolumes:\n  data:\n');
    expect(startOrder(f.services).map((x) => x.name)).toEqual(['db', 'web']);
    expect(f.volumes).toEqual(['data']);
  });
});

describe('archives', () => {
  it('GNU tar: wrong -f order, exclude, list', () => {
    const s = session('linux-bash', 'tools-archive');
    const bad = run(s, 'tar -czf site/ site-backup.tar.gz');
    expect(bad.out).toBe('tar: site/: Cannot open: Is a directory\ntar: Error is not recoverable: exiting now\n');
    expect(bad.status).toBe(2);
    const ok = run(s, 'tar --exclude=node_modules -czf site.tar.gz site', 'tar -tzf site.tar.gz');
    expect(ok.out).toBe('site/\nsite/css/\nsite/css/site.css\nsite/index.html\n');
  });

  it('bsdtar (macOS, Windows tar.exe): verbose on stderr, -a zip, -C must exist', () => {
    expect(run(session('macos-zsh', 'tools-archive'), 'tar -czvf s.tar.gz docs').out).toBe('a docs\na docs/guide.md\n');
    const z = run(session('windows-cmd', 'tools-archive'), 'tar -a -cf report.zip report');
    expect(readArchive(file(z.state, 'C:\\Users\\user\\report.zip') ?? '')?.format).toBe('zip');
    expect(run(session('windows-pwsh', 'tools-archive'), 'tar -xzf site-old.tar.gz -C restore').out).toBe("tar: could not chdir to 'restore'\n");
  });

  it('zip -r, unzip -l and the overwrite prompt', () => {
    const s = session('linux-bash', 'tools-archive');
    expect(run(s, 'zip -r report.zip report/').out).toContain('  adding: report/summary.txt');
    expect(run(s, 'unzip -l report-old.zip').out).toContain('       68                     4 files');
    expect(run(s, 'unzip report-old.zip').out).toContain('replace report/summary.txt? [y]es, [n]o, [A]ll, [N]one, [r]ename: ');
  });

  it('Compress-Archive and Expand-Archive', () => {
    const s = session('windows-pwsh', 'tools-archive');
    const c = run(s, 'Compress-Archive -Path .\\report -DestinationPath report.zip');
    expect(readArchive(file(c.state, 'C:\\Users\\user\\report.zip') ?? '')?.entries.map((e) => e.path)).toContain('report/data/q1.csv');
    expect(run(c.state, 'Compress-Archive -Path .\\report -DestinationPath report.zip').out).toContain('already exists. Use the -Update parameter');
    expect(run(s, 'Expand-Archive site-old.tar.gz').out).toContain('.gz is not a supported archive file format. .zip is the only supported archive file format.');
    const e = run(s, 'Expand-Archive report-old.zip');
    expect(file(e.state, 'C:\\Users\\user\\report-old\\report\\summary.txt')).toContain('Draft summary');
  });
});

describe('backups', () => {
  it('rsync trailing slash, dry run and --delete', () => {
    const s = session('linux-bash', 'tools-backup');
    expect(file(run(s, 'rsync -av site backup/site/').state, '/home/user/backup/site/site/index.html')).toBeDefined();
    expect(file(run(s, 'rsync -av site/ backup/site/').state, '/home/user/backup/site/index.html')).toBeDefined();
    const dry = run(s, 'rsync -av --dry-run site/ user@lab.example:/srv/site/');
    expect(dry.out).toMatch(/speedup is [0-9.]+ \(DRY RUN\)\n$/);
    const mac = run(session('macos-zsh', 'tools-backup-mirror'), 'rsync -av --delete site/ backup/site/');
    expect(mac.out.startsWith('building file list ... done\ndeleting old.html\n')).toBe(true);
    expect(file(mac.state, '/Users/user/backup/site/old.html')).toBeUndefined();
  });

  it.each(['windows-cmd', 'windows-pwsh'] as const)('robocopy /L lists, /MIR mirrors, exit codes on %s', (p) => {
    const s = session(p, 'tools-backup-mirror');
    const l = run(s, 'robocopy site backup\\site /MIR /L');
    expect(l.out).toContain('*EXTRA File');
    expect(file(l.state, 'C:\\Users\\user\\backup\\site\\old.html')).toBeDefined();
    const m = run(s, 'robocopy site backup\\site /MIR');
    expect(file(m.state, 'C:\\Users\\user\\backup\\site\\old.html')).toBeUndefined();
    expect(m.out).toContain('   Files :         3         2         1         0         0         1');
  });
});
