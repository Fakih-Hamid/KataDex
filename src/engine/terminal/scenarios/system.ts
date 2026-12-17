/**
 * Scenarios of the system family — owner: system-family engineer.
 * Skills: perms.* (module 16), proc.* (module 17), service.*, logs.*, disk.*, sys.* (module 18).
 * Every scenario is a `goal`: checks over the final world (modes, owners, ACLs, processes, jobs, units,
 * disk usage) or a question whose answer is computed from world truth, one-sentence misconceptions for
 * the classic confusions (kill -9 first, chmod 777, enable without --now, the wrong unit, df vs du,
 * a deleted file still held open, sudo forgotten, display name vs service name…), deliberately wrong
 * attempts (`traps`) replayed by the solvability test, three hints and a reference solution per profile.
 * Prompt answers (sudo password, UAC confirmation, top's `q`) are extra solution steps.
 * Fixtures: system-perms, system-procs-linux, system-procs-mac, system-jobs, system-services,
 * system-services-mac, system-disk, system-info-linux (plus home-basic for Windows processes).
 */
import type { ShellProfileId } from '../../shared/types.ts';
import type { GoalCheck, GoalQuestion, GoalTrap, GoalView, HintTriple, Hints, MisconceptionRule, Scenario, Solution } from './types.ts';

const L: ShellProfileId = 'linux-bash';
const M: ShellProfileId = 'macos-zsh';
const C: ShellProfileId = 'windows-cmd';
const P: ShellProfileId = 'windows-pwsh';
const POSIX = [L, M] as const;
const WIN = [C, P] as const;
const EVERY = [L, M, C, P] as const;

type PerProfile<T> = Partial<Record<ShellProfileId, T>>;

interface SysGoal {
  readonly id: string;
  readonly skill: string;
  readonly fixture: string;
  readonly profiles: readonly ShellProfileId[];
  readonly goal: string;
  readonly checks: readonly GoalCheck[];
  readonly question?: GoalQuestion;
  readonly misconceptions: readonly MisconceptionRule[];
  readonly traps: readonly GoalTrap[];
  readonly view?: GoalView;
  readonly concept: string;
  readonly partial: string | PerProfile<string>;
  readonly solution: PerProfile<readonly string[]>;
  /** Worked hint per profile (default: the solution's command lines). */
  readonly worked?: PerProfile<string>;
  readonly start?: string;
}

const MODULE: Readonly<Record<string, string>> = { perms: '16', proc: '17', service: '18', logs: '18', disk: '18', sys: '18' };

/** Lines a learner types, without prompt answers (passwords, Y, q). */
function typedCommands(steps: readonly string[]): string {
  return steps.filter((s) => !['pw', 'Y', 'q'].includes(s)).join(', then ');
}

function goal(g: SysGoal): Scenario {
  const hints = {} as Record<ShellProfileId, HintTriple>;
  const first = g.profiles[0]!;
  for (const p of EVERY) {
    const use = g.profiles.includes(p) ? p : first;
    const partial = typeof g.partial === 'string' ? g.partial : g.partial[use] ?? Object.values(g.partial)[0] ?? g.concept;
    const worked = g.worked?.[use] ?? typedCommands(g.solution[use] ?? []);
    hints[p] = [g.concept, partial, worked];
  }
  const solution: Solution = Object.fromEntries(g.profiles.map((p) => [p, g.solution[p] ?? []]));
  const confusion = g.misconceptions[0];
  return {
    id: g.id,
    kind: 'goal',
    skillId: `terminal.${g.skill}`,
    moduleId: MODULE[g.skill.split('.')[0]!] ?? '18',
    profiles: g.profiles,
    fixtureId: g.fixture,
    startCwd: g.start ?? '~',
    goal: g.goal,
    hints: hints as Hints,
    solution,
    checks: g.checks,
    misconceptions: g.misconceptions,
    traps: g.traps,
    view: g.view ?? 'processes',
    chain: 'reset',
    ...(g.question ? { question: g.question } : {}),
    ...(confusion ? { commonConfusion: { code: confusion.code, text: confusion.text } } : {}),
  };
}

// ───────────────────────────── building blocks ─────────────────────────────

const custom = (check: string, label: string, params: Readonly<Record<string, unknown>> = {}): GoalCheck => ({ kind: 'custom', check: `system.${check}`, params, label });
const ran = (name: string | readonly string[], label: string): GoalCheck => ({ kind: 'commandRan', name, label });
const shows = (pattern: string, label: string): GoalCheck => ({ kind: 'outputMatches', pattern, label });
const literal = (value: string) => ({ kind: 'literal', value }) as const;
const truth = (name: string, params: Readonly<Record<string, unknown>> = {}) => ({ kind: 'custom', truth: `system.${name}`, params }) as const;

const SUDO_TEXT = 'This needs root: put sudo in front of the same command (or elevate the console on Windows).';
const forgotSudo: MisconceptionRule = { code: 'forgot-sudo', text: SUDO_TEXT, when: { errorCode: 'permission-denied' } };
const ELEVATE: PerProfile<string> = { [C]: 'runas /user:Administrator "cmd" opens an elevated console.', [P]: 'Start-Process pwsh -Verb RunAs opens an elevated PowerShell.' };
const UP_P = ['Start-Process pwsh -Verb RunAs', 'Y'];
const UP_C = ['runas /user:Administrator "cmd"', 'pw'];

// ───────────────────────────── perms.whoami ─────────────────────────────

const whoami: Scenario[] = [
  goal({
    id: 'term-16-whoami-a',
    skill: 'perms.whoami',
    fixture: 'system-perms',
    profiles: POSIX,
    goal: 'Find your numeric user id (uid).',
    checks: [ran('id', 'you asked for your ids')],
    question: { text: 'What is your uid?', answer: { type: 'number', truth: truth('uid') } },
    misconceptions: [{ code: 'whoami-name-only', text: 'whoami prints only your name; id shows the uid and every group.', when: { commandRan: 'whoami' } }],
    traps: [{ profiles: POSIX, steps: ['whoami'], misconception: 'whoami-name-only' }],
    concept: 'Your account has a name and a number; the system checks the number.',
    partial: 'One command prints the uid, the primary group and every group.',
    solution: { [L]: ['id'], [M]: ['id'] },
  }),
  goal({
    id: 'term-16-whoami-b',
    skill: 'perms.whoami',
    fixture: 'system-perms',
    profiles: POSIX,
    goal: 'Check which of your groups lets you use sudo.',
    checks: [ran(['id', 'groups'], 'you listed your groups')],
    question: { text: 'Which group grants sudo (sudo on Linux, admin on macOS)?', answer: { type: 'text', truth: truth('adminGroup') } },
    misconceptions: [{ code: 'whoami-name-only', text: 'whoami prints only your name; groups (or id) lists the groups.', when: { commandRan: 'whoami' } }],
    traps: [{ profiles: POSIX, steps: ['whoami'], misconception: 'whoami-name-only' }],
    concept: 'Administrator rights come from group membership.',
    partial: 'List your groups and look for sudo (Linux) or admin (macOS).',
    solution: { [L]: ['groups'], [M]: ['groups'] },
  }),
  goal({
    id: 'term-16-whoami-c',
    skill: 'perms.whoami',
    fixture: 'system-perms',
    profiles: WIN,
    goal: 'Find the integrity level this console runs at.',
    checks: [shows('Mandatory Level', 'the group list is on screen')],
    question: { text: 'Which integrity level does this console have?', answer: { type: 'choice', truth: truth('integrity'), decoys: ['High', 'System', 'Low'] } },
    misconceptions: [{ code: 'whoami-name-only', text: 'whoami alone prints only lab\\user; /groups lists groups and the integrity level.', when: { commandRan: 'whoami', withoutFlag: '/groups' } }],
    traps: [{ profiles: WIN, steps: ['whoami'], misconception: 'whoami-name-only' }],
    concept: 'Windows marks each console with an integrity level: Medium normally, High when elevated.',
    partial: 'whoami has a switch that lists your groups, including the Mandatory Label.',
    solution: { [C]: ['whoami /groups'], [P]: ['whoami /groups'] },
  }),
  goal({
    id: 'term-16-whoami-d',
    skill: 'perms.whoami',
    fixture: 'system-perms',
    profiles: WIN,
    goal: 'Elevate this console, then confirm it runs at the High level.',
    checks: [custom('elevated', 'the console is elevated'), shows('High Mandatory Level', 'whoami shows High')],
    misconceptions: [
      { code: 'uac-declined', text: 'Answering N to the UAC prompt cancels the elevation.', when: { errorCode: 'permission-denied' }, only: [P] },
      { code: 'whoami-before-elevation', text: 'The console is still Medium: elevate first, then check again.', when: { commandRan: 'whoami' } },
    ],
    traps: [
      { profiles: [P], steps: ['Start-Process pwsh -Verb RunAs', 'N'], misconception: 'uac-declined' },
      { profiles: [C], steps: ['whoami /groups'], misconception: 'whoami-before-elevation' },
    ],
    concept: 'Even an administrator account works at Medium level until it asks for elevation.',
    partial: ELEVATE,
    solution: { [P]: [...UP_P, 'whoami /groups'], [C]: [...UP_C, 'whoami /groups'] },
  }),
];

// ───────────────────────────── perms.sudo ─────────────────────────────

const sudo: Scenario[] = [
  goal({
    id: 'term-16-sudo-a',
    skill: 'perms.sudo',
    fixture: 'system-services',
    profiles: [L, P, C],
    goal: 'Restart nginx (Spooler on Windows); it needs admin rights.',
    checks: [custom('restarted', 'nginx restarted', { unit: 'nginx' }), custom('restarted', 'Spooler restarted', { unit: 'Spooler' })].map((c, i) => ({ ...c, only: i === 0 ? [L] : [P, C] })),
    misconceptions: [forgotSudo],
    traps: [
      { profiles: [L], steps: ['systemctl restart nginx'], misconception: 'forgot-sudo' },
      { profiles: [P], steps: ["Restart-Service -Name 'Spooler'"], misconception: 'forgot-sudo' },
      { profiles: [C], steps: ['net stop Spooler'], misconception: 'forgot-sudo' },
    ],
    concept: 'Changing a system service needs root (Linux) or an elevated console (Windows).',
    partial: { [L]: 'sudo runs one command as root after asking your password.', ...ELEVATE },
    solution: { [L]: ['sudo systemctl restart nginx', 'pw'], [P]: [...UP_P, "Restart-Service -Name 'Spooler'"], [C]: [...UP_C, 'net stop Spooler && net start Spooler'] },
  }),
  goal({
    id: 'term-16-sudo-b',
    skill: 'perms.sudo',
    fixture: 'system-services-mac',
    profiles: [M],
    goal: 'Restart the system daemon com.example.agent; it needs root.',
    checks: [custom('restarted', 'com.example.agent restarted', { unit: 'com.example.agent' })],
    misconceptions: [forgotSudo],
    traps: [{ profiles: [M], steps: ['launchctl kickstart -k system/com.example.agent'], misconception: 'forgot-sudo' }],
    concept: 'System daemons belong to root.',
    partial: 'sudo runs one command as root after asking your password.',
    solution: { [M]: ['sudo launchctl kickstart -k system/com.example.agent', 'pw'] },
    view: 'services',
  }),
  goal({
    id: 'term-16-sudo-c',
    skill: 'perms.sudo',
    fixture: 'system-perms',
    profiles: POSIX,
    goal: 'site/index.html belongs to root: let its group write to it too.',
    checks: [{ kind: 'modeIs', path: '~/site/index.html', mode: '664', label: 'index.html is rw-rw-r--' }],
    misconceptions: [{ code: 'forgot-sudo', text: 'Only the owner or root may change a file\'s mode: use sudo.', when: { errorCode: 'permission-denied' } }],
    traps: [{ profiles: POSIX, steps: ['chmod g+w site/index.html'], misconception: 'forgot-sudo' }],
    concept: 'Only a file\'s owner (or root) may change its permissions.',
    partial: 'Run the chmod through sudo.',
    solution: { [L]: ['sudo chmod g+w site/index.html', 'pw'], [M]: ['sudo chmod g+w site/index.html', 'pw'] },
    view: 'tree',
  }),
  goal({
    id: 'term-16-sudo-d',
    skill: 'perms.sudo',
    fixture: 'system-perms',
    profiles: WIN,
    goal: 'Reports belongs to Administrators: give Users modify rights on it.',
    checks: [custom('aclHas', 'Users may modify Reports', { path: '~/Reports', principal: 'Users', rights: 'M' })],
    misconceptions: [{ code: 'forgot-elevation', text: 'Only the owner or an elevated administrator may change this ACL: elevate first.', when: { errorCode: 'permission-denied' } }],
    traps: [
      { profiles: [C], steps: ['icacls Reports /grant Users:(OI)(CI)M'], misconception: 'forgot-elevation' },
      { profiles: [P], steps: ["icacls .\\Reports /grant 'Users:(OI)(CI)M'"], misconception: 'forgot-elevation' },
    ],
    concept: 'Windows asks for elevation before changing what you do not own.',
    partial: ELEVATE,
    solution: { [C]: [...UP_C, 'icacls Reports /grant Users:(OI)(CI)M'], [P]: [...UP_P, "icacls .\\Reports /grant 'Users:(OI)(CI)M'"] },
    view: 'tree',
  }),
  ...(['linux', 'mac'] as const).map((os) =>
    goal({
      id: `term-16-sudo-e${os === 'mac' ? 'm' : ''}`,
      skill: 'perms.sudo',
      fixture: `system-procs-${os}`,
      profiles: [os === 'mac' ? M : L],
      goal: 'stuck-job (pid 3100) runs as root: stop it.',
      checks: [custom('pidAbsent', 'pid 3100 is gone', { pid: 3100 })],
      misconceptions: [{ code: 'forgot-sudo', text: 'You may only signal your own processes; root may signal any: use sudo.', when: { errorCode: 'permission-denied' } }],
      traps: [{ profiles: [os === 'mac' ? M : L], steps: ['kill 3100'], misconception: 'forgot-sudo' }],
      concept: 'A user may only signal processes it owns.',
      partial: 'Send the signal through sudo.',
      solution: { [os === 'mac' ? M : L]: ['sudo kill 3100', 'pw'] },
    }),
  ),
  goal({
    id: 'term-16-sudo-f',
    skill: 'perms.sudo',
    fixture: 'network-hosts',
    profiles: [M],
    goal: 'Add the line 203.0.113.50 newsrv to /etc/hosts with nano.',
    checks: [
      { kind: 'fileContains', path: '/etc/hosts', text: '203.0.113.50 newsrv', label: 'the new line is in /etc/hosts' },
      { kind: 'fileContains', path: '/etc/hosts', text: 'staging.lab.example', label: 'the existing lines are still there' },
    ],
    misconceptions: [{ code: 'forgot-sudo', text: '/etc/hosts belongs to root: nano can open it, but saving needs sudo nano.', when: { errorCode: 'permission-denied' } }],
    traps: [{ profiles: [M], steps: ['nano /etc/hosts', '203.0.113.50 newsrv', '^O', ''], misconception: 'forgot-sudo' }],
    concept: 'A system file is readable by everyone, writable only by root.',
    partial: 'sudo nano /etc/hosts, type the line, ^O then Enter to save, ^X to quit.',
    solution: { [M]: ['sudo nano /etc/hosts', 'pw', '203.0.113.50 newsrv', '^O', '', '^X'] },
    view: 'tree',
  }),
];

// ───────────────────────────── perms.view ─────────────────────────────

const view: Scenario[] = [
  goal({
    id: 'term-16-view-a',
    skill: 'perms.view',
    fixture: 'system-perms',
    profiles: POSIX,
    goal: 'Find out which user owns the files in site.',
    checks: [shows(' root ', 'the owner column is on screen')],
    question: { text: 'Which user owns site/index.html?', answer: { type: 'text', truth: literal('root') } },
    misconceptions: [{ code: 'ls-without-l', text: 'Plain ls prints names only; ls -l adds mode, owner and group.', when: { commandRan: 'ls', withoutFlag: '-l' } }],
    traps: [{ profiles: POSIX, steps: ['ls site'], misconception: 'ls-without-l' }],
    concept: 'The long listing shows mode, links, owner, group, size and date.',
    partial: 'Ask ls for the long format of the folder.',
    solution: { [L]: ['ls -l site'], [M]: ['ls -l site'] },
    view: 'tree',
  }),
  goal({
    id: 'term-16-view-b',
    skill: 'perms.view',
    fixture: 'system-perms',
    profiles: POSIX,
    goal: 'Read the permissions of secret.txt as an octal number.',
    checks: [ran(['stat', 'ls'], 'you read its metadata')],
    question: { text: 'What is the mode of secret.txt in octal (for example 755)?', answer: { type: 'number', truth: literal('644') } },
    misconceptions: [{ code: 'content-not-metadata', text: 'cat shows what is inside the file; permissions are metadata (ls -l, stat).', when: { commandRan: 'cat' } }],
    traps: [{ profiles: POSIX, steps: ['cat secret.txt'], misconception: 'content-not-metadata' }],
    concept: 'rw-r--r-- is 6, 4, 4: read 4, write 2, execute 1 for owner, group, others.',
    partial: { [L]: 'GNU stat prints the octal mode with -c %a.', [M]: 'BSD stat prints the octal mode with -f %Lp.' },
    solution: { [L]: ['stat -c %a secret.txt'], [M]: ['stat -f %Lp secret.txt'] },
    view: 'tree',
  }),
  goal({
    id: 'term-16-view-c',
    skill: 'perms.view',
    fixture: 'system-perms',
    profiles: WIN,
    goal: 'Find which group may only read and run files in Reports.',
    checks: [ran(['icacls', 'Get-Acl'], 'you read the ACL')],
    question: { text: 'Which group has read and execute (RX) on Reports?', answer: { type: 'choice', truth: literal('Users'), decoys: ['Administrators', 'SYSTEM', 'Everyone'] } },
    misconceptions: [{ code: 'listing-not-acl', text: 'dir lists the contents; the permissions are in the ACL (icacls or Get-Acl).', when: { commandRan: 'dir' } }],
    traps: [{ profiles: WIN, steps: ['dir Reports'], misconception: 'listing-not-acl' }],
    concept: 'Windows permissions are an access control list: one entry per account or group.',
    partial: 'icacls prints each entry as Account:(flags)(rights).',
    solution: { [C]: ['icacls Reports'], [P]: ['icacls .\\Reports'] },
    view: 'tree',
  }),
];

// ───────────────────────────── perms.chmod ─────────────────────────────

const chmod: Scenario[] = [
  goal({
    id: 'term-16-chmod-a',
    skill: 'perms.chmod',
    fixture: 'system-perms',
    profiles: POSIX,
    goal: 'Make deploy.sh runnable by you, without letting others change it.',
    checks: [custom('modeHas', 'you may run deploy.sh; others may not write it', { path: '~/deploy.sh', set: '100', clear: '022' })],
    misconceptions: [{ code: 'chmod-777', text: '777 lets every user change the script: add only the execute bit you need (u+x).', when: { check: { kind: 'modeIs', path: '~/deploy.sh', mode: '777', label: 'mode 777' } } }],
    traps: [{ profiles: POSIX, steps: ['chmod 777 deploy.sh'], misconception: 'chmod-777' }],
    concept: 'Add just the bit you need instead of opening everything.',
    partial: 'The symbolic form u+x adds execute for the owner only.',
    solution: { [L]: ['chmod u+x deploy.sh'], [M]: ['chmod u+x deploy.sh'] },
    view: 'tree',
  }),
  goal({
    id: 'term-16-chmod-b',
    skill: 'perms.chmod',
    fixture: 'system-perms',
    profiles: POSIX,
    goal: 'Make secret.txt readable and writable by you only.',
    checks: [{ kind: 'modeIs', path: '~/secret.txt', mode: '600', label: 'secret.txt is rw-------' }],
    misconceptions: [{ code: 'o-is-others', text: 'In chmod, o means others, not owner: the group can still read it.', when: { check: { kind: 'modeIs', path: '~/secret.txt', mode: '640', label: 'mode 640' } } }],
    traps: [{ profiles: POSIX, steps: ['chmod o-r secret.txt'], misconception: 'o-is-others' }],
    concept: 'u is the owner, g the group, o everybody else.',
    partial: 'Octal 600 is rw for the owner and nothing for anyone else.',
    solution: { [L]: ['chmod 600 secret.txt'], [M]: ['chmod 600 secret.txt'] },
    view: 'tree',
  }),
  goal({
    id: 'term-16-chmod-c',
    skill: 'perms.chmod',
    fixture: 'system-perms',
    profiles: POSIX,
    goal: 'upload is open to everyone (777): make it rwxr-xr-x.',
    checks: [{ kind: 'modeIs', path: '~/upload', mode: '755', label: 'upload is 755' }],
    misconceptions: [{ code: 'group-write-left', text: '775 still lets the whole group write; 755 keeps writing to the owner.', when: { check: { kind: 'modeIs', path: '~/upload', mode: '775', label: 'mode 775' } } }],
    traps: [{ profiles: POSIX, steps: ['chmod 775 upload'], misconception: 'group-write-left' }],
    concept: 'Each octal digit is owner, group, others: 7 = rwx, 5 = r-x.',
    partial: 'Set the octal mode 755.',
    solution: { [L]: ['chmod 755 upload'], [M]: ['chmod 755 upload'] },
    view: 'tree',
  }),
  goal({
    id: 'term-16-chmod-d',
    skill: 'perms.chmod',
    fixture: 'system-perms',
    profiles: WIN,
    goal: 'Let Users read and run everything in Shared, new files too.',
    checks: [custom('aclHas', 'Users have RX on Shared, inherited by files and folders', { path: '~/Shared', principal: 'Users', rights: 'RX', inherit: true })],
    misconceptions: [{ code: 'no-inheritance-flags', text: 'Without (OI)(CI) the entry covers the folder only, not the files inside.', when: { check: custom('aclHas', 'Users RX on the folder only', { path: '~/Shared', principal: 'Users', rights: 'RX' }) } }],
    traps: [
      { profiles: [C], steps: ['icacls Shared /grant Users:RX'], misconception: 'no-inheritance-flags' },
      { profiles: [P], steps: ["icacls .\\Shared /grant 'Users:RX'"], misconception: 'no-inheritance-flags' },
    ],
    concept: '(OI) passes an entry to files, (CI) to subfolders.',
    partial: 'Grant Users RX with the (OI)(CI) inheritance flags.',
    solution: { [C]: ['icacls Shared /grant Users:(OI)(CI)RX'], [P]: ["icacls .\\Shared /grant 'Users:(OI)(CI)RX'"] },
    view: 'tree',
  }),
  goal({
    id: 'term-16-chmod-e',
    skill: 'perms.chmod',
    fixture: 'system-perms',
    profiles: WIN,
    goal: 'Everyone has full control of Public: remove that entry.',
    checks: [custom('aclWithout', 'no entry for Everyone on Public', { path: '~/Public', principal: 'Everyone' })],
    misconceptions: [{ code: 'grant-adds', text: '/grant adds rights; it never takes away the existing Full control: use /remove.', when: { commandRan: 'icacls', withFlag: '/grant' } }],
    traps: [
      { profiles: [C], steps: ['icacls Public /grant Everyone:R'], misconception: 'grant-adds' },
      { profiles: [P], steps: ["icacls .\\Public /grant 'Everyone:R'"], misconception: 'grant-adds' },
    ],
    concept: 'Everyone:F is the Windows version of chmod 777.',
    partial: 'icacls /remove deletes an account\'s entries.',
    solution: { [C]: ['icacls Public /remove Everyone'], [P]: ['icacls .\\Public /remove Everyone'] },
    view: 'tree',
  }),
  goal({
    id: 'term-16-chmod-f',
    skill: 'perms.chmod',
    fixture: 'system-perms-shares',
    profiles: WIN,
    goal: 'Let Users read everything in Reports, new files included.',
    checks: [custom('aclHas', 'Users have RX on Reports, inherited by files and folders', { path: '~/Reports', principal: 'Users', rights: 'RX', inherit: true })],
    misconceptions: [{ code: 'no-inheritance-flags', text: 'Without (OI)(CI) the entry covers the folder only, not the files inside.', when: { check: custom('aclHas', 'Users RX on the folder only', { path: '~/Reports', principal: 'Users', rights: 'RX' }) } }],
    traps: [{ profiles: [C], steps: ['icacls Reports /grant Users:RX'], misconception: 'no-inheritance-flags' }],
    concept: '(OI) passes an entry to files, (CI) to subfolders.',
    partial: 'Grant Users RX with the (OI)(CI) inheritance flags.',
    solution: { [C]: ['icacls Reports /grant Users:(OI)(CI)RX'], [P]: ["icacls .\\Reports /grant 'Users:(OI)(CI)RX'"] },
    view: 'tree',
  }),
];

// ───────────────────────────── perms.chown ─────────────────────────────

const chown: Scenario[] = [
  goal({
    id: 'term-16-chown-a',
    skill: 'perms.chown',
    fixture: 'system-perms',
    profiles: [L],
    goal: 'Give site and everything inside it to user user and group www-data.',
    checks: [custom('ownerTree', 'site is user:www-data all the way down', { path: '~/site', owner: 'user', group: 'www-data' })],
    misconceptions: [
      { code: 'forgot-sudo', text: 'Only root may give files away: use sudo.', when: { errorCode: 'permission-denied' } },
      { code: 'chown-without-r', text: 'Without -R only the folder itself changed, not the files inside.', when: { commandRan: 'chown', withoutFlag: '-R' } },
    ],
    traps: [
      { profiles: [L], steps: ['chown -R user:www-data site'], misconception: 'forgot-sudo' },
      { profiles: [L], steps: ['sudo chown user:www-data site', 'pw'], misconception: 'chown-without-r' },
    ],
    concept: 'chown sets owner:group; -R walks into the folder.',
    partial: 'Run chown -R through sudo.',
    solution: { [L]: ['sudo chown -R user:www-data site', 'pw'] },
    view: 'tree',
  }),
  goal({
    id: 'term-16-chown-b',
    skill: 'perms.chown',
    fixture: 'system-perms',
    profiles: [M],
    goal: 'Give project back to user user, group staff, all the way down.',
    checks: [custom('ownerTree', 'project is user:staff all the way down', { path: '~/project', owner: 'user', group: 'staff' })],
    misconceptions: [
      { code: 'forgot-sudo', text: 'Only root may take files from root: use sudo.', when: { errorCode: 'permission-denied' } },
      { code: 'chown-without-r', text: 'Without -R only the folder itself changed, not what is inside.', when: { commandRan: 'chown', withoutFlag: '-R' } },
    ],
    traps: [{ profiles: [M], steps: ['chown -R user:staff project'], misconception: 'forgot-sudo' }],
    concept: 'chown sets owner:group; -R walks into the folder.',
    partial: 'Run chown -R through sudo.',
    solution: { [M]: ['sudo chown -R user:staff project', 'pw'] },
    view: 'tree',
  }),
  goal({
    id: 'term-16-chown-c',
    skill: 'perms.chown',
    fixture: 'system-perms',
    profiles: WIN,
    goal: 'Reports belongs to Administrators: make it yours, files too.',
    checks: [custom('winOwnerIs', 'you own Reports', { path: '~/Reports', owner: 'user' })],
    misconceptions: [{ code: 'forgot-elevation', text: 'Taking ownership from Administrators needs an elevated console.', when: { errorCode: 'permission-denied' } }],
    traps: [
      { profiles: [C], steps: ['takeown /f Reports /r'], misconception: 'forgot-elevation' },
      { profiles: [P], steps: ['icacls .\\Reports /setowner user /t'], misconception: 'forgot-elevation' },
    ],
    concept: 'On Windows the owner may always change the ACL; taking ownership needs administrator rights.',
    partial: ELEVATE,
    solution: { [C]: [...UP_C, 'takeown /f Reports /r'], [P]: [...UP_P, 'icacls .\\Reports /setowner user /t'] },
    view: 'tree',
  }),
  goal({
    id: 'term-16-chown-d',
    skill: 'perms.chown',
    fixture: 'system-perms',
    profiles: POSIX,
    goal: 'Put notes.txt in the group docker (admin on macOS).',
    checks: [
      { kind: 'ownerIs', path: '~/notes.txt', owner: 'user', group: 'docker', label: 'notes.txt is user:docker', only: [L] },
      { kind: 'ownerIs', path: '~/notes.txt', owner: 'user', group: 'admin', label: 'notes.txt is user:admin', only: [M] },
    ],
    misconceptions: [{ code: 'chown-name-is-owner', text: 'A bare name after chown is the new owner; write :group to change only the group.', when: { commandRan: 'chown', withoutFlag: ':docker' }, only: [L] }, { code: 'chown-name-is-owner', text: 'A bare name after chown is the new owner; write :group to change only the group.', when: { commandRan: 'chown', withoutFlag: ':admin' }, only: [M] }],
    traps: [
      { profiles: [L], steps: ['chown docker notes.txt'], misconception: 'chown-name-is-owner' },
      { profiles: [M], steps: ['chown admin notes.txt'], misconception: 'chown-name-is-owner' },
    ],
    concept: 'chown takes owner:group; leave the owner out to change only the group.',
    partial: 'Start the argument with a colon.',
    solution: { [L]: ['chown :docker notes.txt'], [M]: ['chown :admin notes.txt'] },
    view: 'tree',
  }),
  goal({
    id: 'term-16-chown-e',
    skill: 'perms.chown',
    fixture: 'system-perms-shares',
    profiles: [L],
    goal: 'Give /srv/site and all its files to user and group www-data.',
    checks: [custom('ownerTree', '/srv/site is user:www-data all the way down', { path: '/srv/site', owner: 'user', group: 'www-data' })],
    misconceptions: [{ code: 'forgot-sudo', text: 'Only root may give files away: use sudo.', when: { errorCode: 'permission-denied' } }],
    traps: [{ profiles: [L], steps: ['chown -R user:www-data /srv/site'], misconception: 'forgot-sudo' }],
    concept: 'chown sets owner:group; -R walks into the folder.',
    partial: 'Run chown -R through sudo.',
    solution: { [L]: ['sudo chown -R user:www-data /srv/site', 'pw'] },
    view: 'tree',
  }),
];

// ───────────────────────────── perms.umask ─────────────────────────────

const umaskIs = (value: string): GoalCheck => custom('umaskIs', `umask is ${value}`, { value });
const umask: Scenario[] = [
  goal({
    id: 'term-16-umask-a',
    skill: 'perms.umask',
    fixture: 'system-perms',
    profiles: POSIX,
    goal: 'Set the umask so new files give no access to group or others.',
    checks: [umaskIs('077')],
    misconceptions: [{ code: 'umask-is-a-mask', text: 'umask lists the bits to remove, not the ones to keep: 700 would strip your own rights.', when: { check: umaskIs('700') } }],
    traps: [{ profiles: POSIX, steps: ['umask 700'], misconception: 'umask-is-a-mask' }],
    concept: 'New files start from 666 (folders 777) minus the umask bits.',
    partial: 'Mask every group and other bit: 0 for you, 7 for group, 7 for others.',
    solution: { [L]: ['umask 077'], [M]: ['umask 077'] },
    view: 'tree',
  }),
  goal({
    id: 'term-16-umask-b',
    skill: 'perms.umask',
    fixture: 'system-perms',
    profiles: POSIX,
    goal: 'Check the current umask and work out the mode of a new file.',
    checks: [ran('umask', 'you printed the umask')],
    question: { text: 'Which octal mode will a new file get?', answer: { type: 'choice', truth: literal('644'), decoys: ['022', '755', '666'] } },
    misconceptions: [{ code: 'chmod-not-default', text: 'chmod changes files that exist; defaults for new files come from umask.', when: { commandRan: 'chmod' } }],
    traps: [{ profiles: POSIX, steps: ['chmod 644 notes.txt'], misconception: 'chmod-not-default' }],
    concept: '666 minus 022 is 644: rw-r--r--.',
    partial: 'Print the umask, then subtract it from 666.',
    solution: { [L]: ['umask'], [M]: ['umask'] },
    view: 'tree',
  }),
  goal({
    id: 'term-16-umask-c',
    skill: 'perms.umask',
    fixture: 'system-perms',
    profiles: POSIX,
    goal: 'Set the umask so the group can read and enter; others get nothing.',
    checks: [umaskIs('027')],
    misconceptions: [{ code: 'umask-is-a-mask', text: 'umask lists the bits to remove: 750 is a mode, its mask is 027.', when: { check: umaskIs('750') } }],
    traps: [{ profiles: POSIX, steps: ['umask 750'], misconception: 'umask-is-a-mask' }],
    concept: 'Remove nothing for you, write for the group, everything for others.',
    partial: 'The mask digits are 0, 2 and 7.',
    solution: { [L]: ['umask 027'], [M]: ['umask 027'] },
    view: 'tree',
  }),
];

umask.push(
  goal({
    id: 'term-16-umask-d',
    skill: 'perms.umask',
    fixture: 'system-perms',
    profiles: WIN,
    goal: 'Show the entries new files in this folder will inherit.',
    checks: [shows('(\\(OI\\)\\(CI\\)|FullControl)', 'the inheritable entries are on screen')],
    misconceptions: [{ code: 'no-umask-on-windows', text: 'umask is a POSIX shell built-in; on Windows new files inherit the ACL of their folder.', when: { errorCode: 'command-not-found' } }],
    traps: [{ profiles: WIN, steps: ['umask'], misconception: 'no-umask-on-windows' }],
    concept: '(OI) entries pass to new files, (CI) entries to new folders.',
    partial: { [C]: 'icacls shows the folder\'s entries with (OI)(CI) flags.', [P]: 'Get-Acl | Format-List shows every Access entry.' },
    solution: { [C]: ['icacls .'], [P]: ['Get-Acl . | Format-List'] },
    view: 'tree',
  }),
);

// ───────────────────────────── proc.list ─────────────────────────────

const psOnlyTerminal = (name: string): MisconceptionRule => ({
  code: 'ps-shows-only-terminal',
  text: 'Plain ps lists only this terminal\'s processes; ps aux (or -ef) lists every process.',
  when: { all: [{ commandRan: 'ps' }, { check: custom('outputLacks', `${name} not printed`, { pattern: name }) }] },
});

const procsOs = (os: 'linux' | 'mac') => ({ fixture: `system-procs-${os}`, profile: os === 'mac' ? M : L, suffix: os === 'mac' ? 'm' : '' });

const procList: Scenario[] = [
  ...(['linux', 'mac'] as const).map((os) => {
    const o = procsOs(os);
    return goal({
      id: `term-17-list-a${o.suffix}`,
      skill: 'proc.list',
      fixture: o.fixture,
      profiles: [o.profile],
      goal: 'Find the pid of the nginx master process.',
      checks: [ran('ps', 'you listed processes'), shows('nginx', 'nginx is on screen')],
      question: { text: 'What is the pid of the nginx master process?', answer: { type: 'number', truth: literal('812') } },
      misconceptions: [psOnlyTerminal('nginx')],
      traps: [{ profiles: [o.profile], steps: ['ps'], misconception: 'ps-shows-only-terminal' }],
      concept: 'Every running program is a process with a pid.',
      partial: 'List every process of every user, not just this terminal.',
      solution: { [o.profile]: ['ps aux'] },
    });
  }),
  ...(['linux', 'mac'] as const).map((os) => {
    const o = procsOs(os);
    return goal({
      id: `term-17-list-b${o.suffix}`,
      skill: 'proc.list',
      fixture: o.fixture,
      profiles: [o.profile],
      goal: 'Find which account runs the nginx worker process.',
      checks: [ran('ps', 'you listed processes'), shows('worker', 'the worker is on screen')],
      question: { text: 'Which user runs the nginx worker?', answer: { type: 'text', truth: truth('userOf', { pid: 813 }) } },
      misconceptions: [psOnlyTerminal('worker')],
      traps: [{ profiles: [o.profile], steps: ['ps'], misconception: 'ps-shows-only-terminal' }],
      concept: 'Services often drop root and run their workers as a dedicated account.',
      partial: 'The USER column of ps aux names the account.',
      solution: { [o.profile]: ['ps aux'] },
    });
  }),
  goal({
    id: 'term-17-list-c',
    skill: 'proc.list',
    fixture: 'home-basic',
    profiles: WIN,
    goal: 'Find the pid of report-gen.',
    checks: [shows('report-gen', 'report-gen is on screen')],
    question: { text: 'What is the pid of report-gen?', answer: { type: 'number', truth: literal('2301') } },
    misconceptions: [
      { code: 'process-name-without-exe', text: 'Get-Process names have no .exe: use -Name report-gen.', when: { errorCode: 'no-such-process' }, only: [P] },
      { code: 'imagename-needs-exe', text: 'tasklist filters on the image name, which ends in .exe.', when: { check: shows('No tasks are running', 'no task matched') }, only: [C] },
    ],
    traps: [
      { profiles: [P], steps: ['Get-Process -Name report-gen.exe'], misconception: 'process-name-without-exe' },
      { profiles: [C], steps: ['tasklist /fi "imagename eq report-gen"'], misconception: 'imagename-needs-exe' },
    ],
    concept: 'Windows lists processes by image name and PID.',
    partial: { [P]: 'Get-Process takes the name without .exe.', [C]: 'tasklist /fi "imagename eq NAME.exe" filters the list.' },
    solution: { [P]: ['Get-Process -Name report-gen'], [C]: ['tasklist /fi "imagename eq report-gen.exe"'] },
  }),
  goal({
    id: 'term-17-list-d',
    skill: 'proc.list',
    fixture: 'system-procs-win',
    profiles: WIN,
    goal: 'Find the pids of the nginx processes.',
    checks: [shows('3100', 'the first nginx pid is on screen'), shows('3104', 'the second nginx pid is on screen')],
    question: { text: 'What is the pid of the first nginx process?', answer: { type: 'number', truth: literal('3100') } },
    misconceptions: [
      { code: 'process-name-without-exe', text: 'Get-Process names have no .exe: use -Name nginx.', when: { errorCode: 'no-such-process' }, only: [P] },
      { code: 'imagename-needs-exe', text: 'tasklist filters on the image name, which ends in .exe.', when: { check: shows('No tasks are running', 'no task matched') }, only: [C] },
    ],
    traps: [
      { profiles: [P], steps: ['Get-Process -Name nginx.exe'], misconception: 'process-name-without-exe' },
      { profiles: [C], steps: ['tasklist /fi "imagename eq nginx"'], misconception: 'imagename-needs-exe' },
    ],
    concept: 'Windows lists processes by image name and PID.',
    partial: { [P]: 'Get-Process takes the name without .exe.', [C]: 'tasklist /fi "imagename eq NAME.exe" filters the list.' },
    solution: { [P]: ['Get-Process -Name nginx'], [C]: ['tasklist /fi "imagename eq nginx.exe"'] },
  }),
];

// ───────────────────────────── proc.top ─────────────────────────────

const procTop: Scenario[] = [
  ...(['linux', 'mac'] as const).map((os) => {
    const o = procsOs(os);
    return goal({
      id: `term-17-top-a${o.suffix}`,
      skill: 'proc.top',
      fixture: o.fixture,
      profiles: [o.profile],
      goal: 'Find the program using the most CPU right now, then quit the viewer.',
      checks: [ran('top', 'you opened top'), custom('promptFree', 'the prompt is back')],
      question: { text: 'Which program uses the most CPU?', answer: { type: 'text', truth: truth('topCpuName') } },
      misconceptions: [psOnlyTerminal('report-gen')],
      traps: [{ profiles: [o.profile], steps: ['ps'], misconception: 'ps-shows-only-terminal' }],
      concept: 'top shows a live table sorted by resource use.',
      partial: { [L]: 'top sorts by %CPU; press q to quit.', [M]: 'macOS top sorts by pid unless you pass -o cpu; press q to quit.' },
      solution: { [L]: ['top', 'q'], [M]: ['top -o cpu', 'q'] },
    });
  }),
  ...(['linux', 'mac'] as const).map((os) => {
    const o = procsOs(os);
    return goal({
      id: `term-17-top-b${o.suffix}`,
      skill: 'proc.top',
      fixture: o.fixture,
      profiles: [o.profile],
      goal: 'Find the program using the most memory, then quit the viewer.',
      checks: [{ kind: 'commandRan', name: 'top', status: 'zero', label: 'top ran' }, custom('promptFree', 'the prompt is back')],
      question: { text: 'Which program uses the most memory?', answer: { type: 'text', truth: truth('topMemName') } },
      misconceptions: [{ code: 'top-sort-key-differs', text: os === 'mac' ? 'macOS top sorts memory with -o mem; %MEM is the Linux spelling.' : 'Linux top sorts memory with -o %MEM; mem is the macOS spelling.', when: { errorCode: 'usage' } }],
      traps: [{ profiles: [o.profile], steps: [os === 'mac' ? 'top -o %MEM' : 'top -o mem'], misconception: 'top-sort-key-differs' }],
      concept: 'top can sort by another column.',
      partial: { [L]: 'Linux top: -o %MEM.', [M]: 'macOS top: -o mem.' },
      solution: { [L]: ['top -o %MEM', 'q'], [M]: ['top -o mem', 'q'] },
    });
  }),
  goal({
    id: 'term-17-top-c',
    skill: 'proc.top',
    fixture: 'home-basic',
    profiles: WIN,
    goal: 'Find the process that has used the most CPU time.',
    checks: [
      { ...shows('CPU Time', 'the CPU Time column is on screen'), only: [C] },
      { ...shows('CPU\\(s\\)', 'the CPU(s) column is on screen'), only: [P] },
    ],
    question: { text: 'Which process has used the most CPU time?', answer: { type: 'text', truth: truth('topCpuName') } },
    misconceptions: [
      { code: 'tasklist-no-cpu', text: 'Plain tasklist has no CPU column; tasklist /v adds CPU Time.', when: { commandRan: 'tasklist', withoutFlag: '/v' }, only: [C] },
      { code: 'service-not-process', text: 'Get-Service lists services, not CPU use; Get-Process has the CPU(s) column.', when: { commandRan: 'Get-Service' }, only: [P] },
    ],
    traps: [
      { profiles: [C], steps: ['tasklist'], misconception: 'tasklist-no-cpu' },
      { profiles: [P], steps: ['Get-Service'], misconception: 'service-not-process' },
    ],
    concept: 'Windows has no top in the console: take a snapshot with CPU figures.',
    partial: { [P]: 'Get-Process shows CPU(s), the seconds of CPU each process used.', [C]: 'tasklist /v adds the CPU Time column.' },
    solution: { [P]: ['Get-Process'], [C]: ['tasklist /v'] },
  }),
];

// ───────────────────────────── proc.kill ─────────────────────────────

const procKill: Scenario[] = [
  ...(['linux', 'mac'] as const).map((os) => {
    const o = procsOs(os);
    return goal({
      id: `term-17-kill-a${o.suffix}`,
      skill: 'proc.kill',
      fixture: o.fixture,
      profiles: [o.profile],
      goal: 'Stop the indexer (pid 3410) so that it cleans up its lock file.',
      checks: [custom('pidAbsent', 'indexer is gone', { pid: 3410 }), { kind: 'pathAbsent', path: '~/indexer.lock', label: 'indexer.lock was removed' }],
      misconceptions: [{ code: 'kill-9-first', text: 'kill -9 gives the program no chance to clean up: its lock file is now stale.', when: { check: custom('signalSent', 'KILL sent', { signal: 'KILL' }) }, fatal: true }],
      traps: [{ profiles: [o.profile], steps: ['kill -9 3410'], misconception: 'kill-9-first' }],
      concept: 'kill sends TERM by default: a polite request the program can clean up after.',
      partial: 'Send the default signal first; keep -9 for programs that ignore it.',
      solution: { [o.profile]: ['kill 3410'] },
      view: 'processes',
    });
  }),
  ...(['linux', 'mac'] as const).map((os) => {
    const o = procsOs(os);
    return goal({
      id: `term-17-kill-b${o.suffix}`,
      skill: 'proc.kill',
      fixture: o.fixture,
      profiles: [o.profile],
      goal: 'report-gen is hogging the CPU: end it.',
      checks: [custom('pidAbsent', 'report-gen is gone', { pid: 2301 })],
      misconceptions: [{ code: 'kill-needs-pid', text: 'kill takes a pid (or %job), not a name; pkill takes names.', when: { errorCode: 'usage' } }],
      traps: [{ profiles: [o.profile], steps: ['kill report-gen'], misconception: 'kill-needs-pid' }],
      concept: 'Find the pid first, then signal it.',
      partial: 'report-gen has pid 2301 (ps aux shows it).',
      solution: { [o.profile]: ['kill 2301'] },
    });
  }),
  goal({
    id: 'term-17-kill-c',
    skill: 'proc.kill',
    fixture: 'home-basic',
    profiles: WIN,
    goal: 'End report-gen (pid 2301).',
    checks: [custom('pidAbsent', 'report-gen is gone', { pid: 2301 })],
    misconceptions: [
      { code: 'taskkill-needs-f', text: 'A program without a window only stops with taskkill /f.', when: { errorCode: 'permission-denied' }, only: [C] },
      { code: 'name-is-not-id', text: '-Name expects a process name; a number goes to -Id.', when: { errorCode: 'no-such-process' }, only: [P] },
    ],
    traps: [
      { profiles: [C], steps: ['taskkill /pid 2301'], misconception: 'taskkill-needs-f' },
      { profiles: [P], steps: ['Stop-Process -Name 2301'], misconception: 'name-is-not-id' },
    ],
    concept: 'Windows ends a process by its PID or its image name.',
    partial: { [P]: 'Stop-Process -Id ends the process at once.', [C]: 'taskkill /pid N /f forces programs that have no window.' },
    solution: { [P]: ['Stop-Process -Id 2301'], [C]: ['taskkill /pid 2301 /f'] },
  }),
  ...(['linux', 'mac'] as const).map((os) => {
    const o = procsOs(os);
    return goal({
      id: `term-17-kill-d${o.suffix}`,
      skill: 'proc.kill',
      fixture: 'system-procs-hung',
      profiles: [o.profile],
      goal: 'backup-sync (pid 4242) hangs: ask it to stop.',
      checks: [custom('pidAbsent', 'backup-sync is gone', { pid: 4242 }), custom('signalSent', 'it got the polite TERM signal', { signal: 'TERM' })],
      misconceptions: [{ code: 'kill-9-first', text: 'kill -9 gives the program no chance to clean up; try the default signal first.', when: { check: custom('signalSent', 'KILL sent', { signal: 'KILL' }) }, fatal: true }],
      traps: [{ profiles: [o.profile], steps: ['kill -9 4242'], misconception: 'kill-9-first' }],
      concept: 'kill sends TERM by default: a polite request the program can clean up after.',
      partial: 'kill PID sends the default signal.',
      solution: { [o.profile]: ['kill 4242'] },
    });
  }),
  goal({
    id: 'term-17-kill-e',
    skill: 'proc.kill',
    fixture: 'system-procs-win',
    profiles: WIN,
    goal: 'Close Notepad (pid 4242) from the command line.',
    checks: [custom('pidAbsent', 'Notepad is gone', { pid: 4242 })],
    misconceptions: [{ code: 'name-is-not-id', text: '-Name expects a process name; a number goes to -Id.', when: { errorCode: 'no-such-process' }, only: [P] }],
    traps: [{ profiles: [P], steps: ['Stop-Process -Name 4242'], misconception: 'name-is-not-id' }],
    concept: 'Windows ends a process by its PID or its image name.',
    partial: { [P]: 'Stop-Process -Id PID.', [C]: 'taskkill /pid PID asks a program with a window to close.' },
    solution: { [P]: ['Stop-Process -Id 4242'], [C]: ['taskkill /pid 4242'] },
  }),
];

// ───────────────────────────── proc.by-name ─────────────────────────────

const byName: Scenario[] = [
  ...(['linux', 'mac'] as const).map((os) => {
    const o = procsOs(os);
    return goal({
      id: `term-17-by-name-a${o.suffix}`,
      skill: 'proc.by-name',
      fixture: o.fixture,
      profiles: [o.profile],
      goal: 'Find the pid of the python training job (train.py) by name.',
      checks: [ran('pgrep', 'you searched by name'), shows('3301', 'the pid is on screen')],
      question: { text: 'What is the pid of the train.py job?', answer: { type: 'number', truth: literal('3301') } },
      misconceptions: [{ code: 'pgrep-matches-name', text: 'pgrep matches the process name (python3); -f matches the whole command line.', when: { all: [{ commandRan: 'pgrep', withoutFlag: '-f' }, { check: custom('outputLacks', 'no pid printed', { pattern: '3301' }) }] } }],
      traps: [{ profiles: [o.profile], steps: ['pgrep train'], misconception: 'pgrep-matches-name' }],
      concept: 'pgrep finds pids by name so you do not have to read the whole list.',
      partial: { [L]: 'GNU pgrep -a prints each pid with its full command line.', [M]: 'macOS pgrep -lf matches and prints the full command line.' },
      solution: { [L]: ['pgrep -a python'], [M]: ['pgrep -lf train'] },
    });
  }),
  ...(['linux', 'mac'] as const).map((os) => {
    const o = procsOs(os);
    return goal({
      id: `term-17-by-name-b${o.suffix}`,
      skill: 'proc.by-name',
      fixture: o.fixture,
      profiles: [o.profile],
      goal: 'Stop every python process at once.',
      checks: [{ kind: 'processAbsent', name: 'python3', label: 'no python3 process is left' }],
      misconceptions: [{ code: 'killall-exact-name', text: 'killall needs the exact name (python3); pkill matches part of it.', when: { errorCode: 'no-such-process' } }],
      traps: [{ profiles: [o.profile], steps: ['killall python'], misconception: 'killall-exact-name' }],
      concept: 'pkill signals every process whose name matches a pattern.',
      partial: 'pkill python matches python3 too.',
      solution: { [o.profile]: ['pkill python'] },
    });
  }),
  goal({
    id: 'term-17-by-name-c',
    skill: 'proc.by-name',
    fixture: 'home-basic',
    profiles: [P],
    goal: 'Preview stopping every report-gen process, without stopping it.',
    checks: [shows('What if: Performing the operation "Stop-Process"', 'the preview is on screen'), { kind: 'processRunning', name: 'report-gen', label: 'report-gen still runs' }],
    misconceptions: [{ code: 'whatif-forgotten', text: 'Without -WhatIf, Stop-Process really ends the processes.', when: { check: { kind: 'processAbsent', name: 'report-gen', label: 'report-gen stopped' } }, fatal: true }],
    traps: [{ profiles: [P], steps: ['Stop-Process -Name report-gen'], misconception: 'whatif-forgotten' }],
    concept: '-WhatIf shows what a cmdlet would do and changes nothing.',
    partial: 'Add -WhatIf to Stop-Process -Name.',
    solution: { [P]: ['Stop-Process -Name report-gen -WhatIf'] },
  }),
  goal({
    id: 'term-17-by-name-d',
    skill: 'proc.by-name',
    fixture: 'home-basic',
    profiles: [C],
    goal: 'Stop every report-gen.exe process by its image name.',
    checks: [{ kind: 'processAbsent', name: 'report-gen', label: 'report-gen is gone' }],
    misconceptions: [{ code: 'im-needs-exe', text: 'taskkill /im matches the image name, which ends in .exe.', when: { errorCode: 'no-such-process' } }],
    traps: [{ profiles: [C], steps: ['taskkill /im report-gen /f'], misconception: 'im-needs-exe' }],
    concept: 'taskkill /im ends every process with that image name.',
    partial: 'Name the image with .exe and add /f for a program without a window.',
    solution: { [C]: ['taskkill /im report-gen.exe /f'] },
  }),
  goal({
    id: 'term-17-by-name-e',
    skill: 'proc.by-name',
    fixture: 'system-procs-win',
    profiles: [P],
    goal: 'Preview stopping every python process, without stopping them.',
    checks: [shows('What if: Performing the operation "Stop-Process" on target "python', 'the preview is on screen'), { kind: 'processRunning', name: 'python', label: 'python still runs' }],
    misconceptions: [{ code: 'whatif-forgotten', text: 'Without -WhatIf, Stop-Process really ends the processes.', when: { check: { kind: 'processAbsent', name: 'python', label: 'python stopped' } }, fatal: true }],
    traps: [{ profiles: [P], steps: ['Stop-Process -Name python'], misconception: 'whatif-forgotten' }],
    concept: '-WhatIf shows what a cmdlet would do and changes nothing.',
    partial: 'Add -WhatIf to Stop-Process -Name.',
    solution: { [P]: ['Stop-Process -Name python -WhatIf'] },
  }),
  goal({
    id: 'term-17-by-name-f',
    skill: 'proc.by-name',
    fixture: 'system-procs-win',
    profiles: [C],
    goal: 'Close every python.exe window by its image name.',
    checks: [{ kind: 'processAbsent', name: 'python', label: 'no python process is left' }],
    misconceptions: [{ code: 'im-needs-exe', text: 'taskkill /im matches the image name, which ends in .exe.', when: { errorCode: 'no-such-process' } }],
    traps: [{ profiles: [C], steps: ['taskkill /im python'], misconception: 'im-needs-exe' }],
    concept: 'taskkill /im ends every process with that image name.',
    partial: 'Name the image with .exe.',
    solution: { [C]: ['taskkill /im python.exe'] },
  }),
];

// ───────────────────────────── proc.jobs ─────────────────────────────

const ranInForeground: MisconceptionRule = { code: 'ran-in-foreground', text: 'Without & the command holds the prompt until it ends.', when: { check: custom('foregroundBusy', 'the prompt is held') } };

const jobs: Scenario[] = [
  goal({
    id: 'term-17-jobs-a',
    skill: 'proc.jobs',
    fixture: 'system-jobs',
    profiles: POSIX,
    goal: 'Start sleep 300 in the background so the prompt stays free.',
    checks: [custom('anyJobRunning', 'a background job runs'), custom('promptFree', 'the prompt is free')],
    misconceptions: [ranInForeground],
    traps: [{ profiles: POSIX, steps: ['sleep 300'], misconception: 'ran-in-foreground' }],
    concept: 'A trailing & starts a command as a background job.',
    partial: 'End the line with &.',
    solution: { [L]: ['sleep 300 &'], [M]: ['sleep 300 &'] },
  }),
  ...(['linux', 'mac'] as const).map((os) => {
    const o = procsOs(os);
    return goal({
      id: `term-17-jobs-b${o.suffix}`,
      skill: 'proc.jobs',
      fixture: o.fixture,
      profiles: [o.profile],
      goal: 'A job (sleep 600) is stopped: let it keep running in the background.',
      checks: [{ kind: 'jobState', command: 'sleep 600', state: 'running', label: 'sleep 600 is running' }, custom('promptFree', 'the prompt is free')],
      misconceptions: [{ code: 'fg-holds-terminal', text: 'fg resumes the job in the foreground, holding the prompt; bg resumes it in the background.', when: { check: custom('foregroundBusy', 'the prompt is held') } }],
      traps: [{ profiles: [o.profile], steps: ['fg'], misconception: 'fg-holds-terminal' }],
      concept: 'Ctrl+Z stops a job; bg continues it in the background, fg in the foreground.',
      partial: 'jobs lists it; one command resumes it without taking the prompt.',
      solution: { [o.profile]: ['bg'] },
    });
  }),
  goal({
    id: 'term-17-jobs-c',
    skill: 'proc.jobs',
    fixture: 'system-jobs',
    profiles: [P],
    goal: 'Start build.ps1 as a background job, then list your jobs.',
    checks: [{ kind: 'jobState', command: '.\\build.ps1', state: 'running', label: 'the build job is running' }, ran('Get-Job', 'you listed the jobs')],
    misconceptions: [{ code: 'start-job-needs-braces', text: 'Start-Job takes a script block in braces: Start-Job { .\\build.ps1 }.', when: { errorCode: 'too-many-arguments' } }],
    traps: [{ profiles: [P], steps: ['Start-Job .\\build.ps1'], misconception: 'start-job-needs-braces' }],
    concept: 'PowerShell background work is a job: Start-Job, Get-Job, Receive-Job.',
    partial: 'Wrap the script call in { } after Start-Job.',
    solution: { [P]: ['Start-Job { .\\build.ps1 }', 'Get-Job'] },
  }),
  goal({
    id: 'term-17-jobs-d',
    skill: 'proc.jobs',
    fixture: 'system-jobs',
    profiles: [C],
    goal: 'Start build.cmd without blocking this console.',
    checks: [custom('commandRunning', 'build.cmd is running', { text: 'build.cmd' }), custom('promptFree', 'the prompt is free')],
    misconceptions: [{ code: 'start-quoted-title', text: 'start takes its first quoted argument as a window title: it opened an empty console.', when: { check: custom('spawnedCommandIs', 'an empty console started', { command: 'C:\\Windows\\system32\\cmd.exe' }) } }],
    traps: [{ profiles: [C], steps: ['start "build.cmd"'], misconception: 'start-quoted-title' }],
    concept: 'start launches a program without waiting; /b keeps it in this console.',
    partial: 'start /b runs the script in this window without waiting for it.',
    solution: { [C]: ['start /b build.cmd'] },
  }),
  goal({
    id: 'term-17-jobs-e',
    skill: 'proc.jobs',
    fixture: 'system-jobs',
    profiles: POSIX,
    goal: 'Start ./build.sh in the background so the prompt stays free.',
    checks: [custom('anyJobRunning', 'a background job runs'), custom('promptFree', 'the prompt is free')],
    misconceptions: [ranInForeground],
    traps: [{ profiles: POSIX, steps: ['./build.sh'], misconception: 'ran-in-foreground' }],
    concept: 'A trailing & starts a command as a background job.',
    partial: 'End the line with &.',
    solution: { [L]: ['./build.sh &'], [M]: ['./build.sh &'] },
  }),
];

// ───────────────────────────── proc.nohup ─────────────────────────────

const ampNotNohup: MisconceptionRule = {
  code: 'amp-is-not-nohup',
  text: 'A plain & job still gets the hang-up signal when the terminal closes; nohup protects it.',
  when: { all: [{ eventSeen: 'job-started' }, { check: { kind: 'jobState', command: 'nohup', state: 'absent', label: 'no nohup job' } }] },
};

const nohup: Scenario[] = [
  goal({
    id: 'term-17-nohup-a',
    skill: 'proc.nohup',
    fixture: 'system-jobs',
    profiles: POSIX,
    goal: 'Start backup.sh so it survives closing the terminal; log to backup.log.',
    checks: [{ kind: 'jobState', command: 'nohup ./backup.sh', state: 'running', label: 'backup.sh runs under nohup' }, { kind: 'pathExists', path: '~/backup.log', label: 'backup.log exists' }],
    misconceptions: [ampNotNohup],
    traps: [{ profiles: POSIX, steps: ['./backup.sh > backup.log 2>&1 &'], misconception: 'amp-is-not-nohup' }],
    concept: 'nohup makes a command ignore the hang-up signal sent when the terminal closes.',
    partial: 'nohup, the script, the redirection to backup.log, then &.',
    solution: { [L]: ['nohup ./backup.sh > backup.log 2>&1 &'], [M]: ['nohup ./backup.sh > backup.log 2>&1 &'] },
  }),
  goal({
    id: 'term-17-nohup-b',
    skill: 'proc.nohup',
    fixture: 'system-jobs',
    profiles: POSIX,
    goal: 'Start backup.sh with nohup in the background: where does output go?',
    checks: [{ kind: 'jobState', command: 'nohup ./backup.sh', state: 'running', label: 'backup.sh runs under nohup' }],
    question: { text: 'Which file receives the output?', answer: { type: 'text', truth: literal('nohup.out') } },
    misconceptions: [ampNotNohup],
    traps: [{ profiles: POSIX, steps: ['./backup.sh &'], misconception: 'amp-is-not-nohup' }],
    concept: 'Without a redirection, nohup appends the output to a file in the current folder.',
    partial: 'nohup tells you the file name when it starts.',
    solution: { [L]: ['nohup ./backup.sh &'], [M]: ['nohup ./backup.sh &'] },
  }),
  goal({
    id: 'term-17-nohup-c',
    skill: 'proc.nohup',
    fixture: 'system-jobs',
    profiles: [P],
    goal: 'Run backup.ps1 in a hidden PowerShell that outlives this window.',
    checks: [custom('commandRunning', 'backup.ps1 runs in its own process', { text: 'backup.ps1' })],
    misconceptions: [{ code: 'job-dies-with-session', text: 'A Start-Job job ends with this PowerShell session; Start-Process starts an independent process.', when: { check: { kind: 'jobState', command: '.\\backup.ps1', state: 'running', label: 'a session job' } } }],
    traps: [{ profiles: [P], steps: ['Start-Job { .\\backup.ps1 }'], misconception: 'job-dies-with-session' }],
    concept: 'Windows has no hang-up signal: a separate process simply keeps running.',
    partial: 'Start-Process pwsh with -ArgumentList -File and -WindowStyle Hidden.',
    solution: { [P]: ["Start-Process pwsh -ArgumentList '-File', 'backup.ps1' -WindowStyle Hidden"] },
  }),
  goal({
    id: 'term-17-nohup-d',
    skill: 'proc.nohup',
    fixture: 'system-jobs',
    profiles: [C],
    goal: 'Start backup.cmd in its own minimized window so it keeps running.',
    checks: [custom('commandRunning', 'backup.cmd runs in its own window', { text: 'backup.cmd' })],
    misconceptions: [{ code: 'start-quoted-title', text: 'start took "backup.cmd" as the window title; give an empty title first: start "" ….', when: { check: custom('spawnedCommandIs', 'an empty console started', { command: 'C:\\Windows\\system32\\cmd.exe' }) } }],
    traps: [{ profiles: [C], steps: ['start "backup.cmd"'], misconception: 'start-quoted-title' }],
    concept: 'start opens a new window that lives on its own.',
    partial: 'start "" /min backup.cmd: the empty quotes are the title.',
    solution: { [C]: ['start "" /min backup.cmd'] },
  }),
];

// ───────────────────────────── service.status ─────────────────────────────

const isEnabledNotRunning: MisconceptionRule = { code: 'enabled-is-not-running', text: 'is-enabled says whether it starts at boot, not whether it runs now.', when: { check: shows('^(enabled|disabled)$', 'only the boot setting was printed') } };

const status: Scenario[] = [
  goal({
    id: 'term-18-status-a',
    skill: 'service.status',
    fixture: 'system-services',
    profiles: [L],
    goal: 'Check whether nginx is running and find its main pid.',
    checks: [shows('Main PID', 'the status is on screen')],
    question: { text: 'What is the main pid of nginx?', answer: { type: 'number', truth: literal('812') } },
    misconceptions: [isEnabledNotRunning],
    traps: [{ profiles: [L], steps: ['systemctl is-enabled nginx'], misconception: 'enabled-is-not-running' }],
    concept: 'systemctl status shows the state, the main pid and the last log lines.',
    partial: 'systemctl status followed by the unit name.',
    solution: { [L]: ['systemctl status nginx'] },
    view: 'services',
  }),
  goal({
    id: 'term-18-status-b',
    skill: 'service.status',
    fixture: 'system-services',
    profiles: [L],
    goal: 'List the units that have failed.',
    checks: [shows('loaded units listed', 'the unit list is on screen')],
    question: { text: 'Which unit has failed?', answer: { type: 'choice', truth: literal('backup.service'), decoys: ['nginx.service', 'ssh.service', 'postgresql.service'] } },
    misconceptions: [isEnabledNotRunning],
    traps: [{ profiles: [L], steps: ['systemctl is-enabled backup'], misconception: 'enabled-is-not-running' }],
    concept: 'systemctl can filter the units by state.',
    partial: 'systemctl list-units --failed (or systemctl --failed).',
    solution: { [L]: ['systemctl --failed'] },
    view: 'services',
  }),
  goal({
    id: 'term-18-status-c',
    skill: 'service.status',
    fixture: 'system-services-mac',
    profiles: [M],
    goal: 'Check whether com.example.agent is running, and find its pid.',
    checks: [shows('state = ', 'the job details are on screen')],
    question: { text: 'What is the pid of com.example.agent?', answer: { type: 'number', truth: literal('902') } },
    misconceptions: [{ code: 'launchd-domain-prefix', text: 'launchctl print needs the domain before the label: system/com.example.agent.', when: { errorCode: 'usage' } }],
    traps: [{ profiles: [M], steps: ['launchctl print com.example.agent'], misconception: 'launchd-domain-prefix' }],
    concept: 'macOS services are launchd jobs, named by domain and label.',
    partial: 'launchctl print system/LABEL shows its state and pid.',
    solution: { [M]: ['launchctl print system/com.example.agent'] },
    view: 'services',
  }),
  goal({
    id: 'term-18-status-d',
    skill: 'service.status',
    fixture: 'system-services',
    profiles: WIN,
    goal: 'Check the state of the Print Spooler service (service name Spooler).',
    checks: [shows('Spooler', 'the service is on screen')],
    question: { text: 'Is the Print Spooler running or stopped?', answer: { type: 'choice', truth: literal('Running'), decoys: ['Stopped', 'Paused'] } },
    misconceptions: [{ code: 'display-name-vs-name', text: '"Print Spooler" is the display name; the service name is Spooler.', when: { errorCode: 'no-such-path' } }],
    traps: [
      { profiles: [P], steps: ["Get-Service -Name 'Print Spooler'"], misconception: 'display-name-vs-name' },
      { profiles: [C], steps: ['sc query "Print Spooler"'], misconception: 'display-name-vs-name' },
    ],
    concept: 'Each Windows service has a short name and a display name.',
    partial: { [P]: "Get-Service -Name 'Spooler'.", [C]: 'sc query Spooler (STATE 4 RUNNING).' },
    solution: { [P]: ["Get-Service -Name 'Spooler'"], [C]: ['sc query Spooler'] },
    view: 'services',
  }),
];

// ───────────────────────────── service.restart ─────────────────────────────

const restart: Scenario[] = [
  goal({
    id: 'term-18-restart-a',
    skill: 'service.restart',
    fixture: 'system-services',
    profiles: [L],
    goal: 'You changed nginx\'s configuration: restart nginx.',
    checks: [custom('restarted', 'nginx restarted', { unit: 'nginx' })],
    misconceptions: [forgotSudo, { code: 'restarted-wrong-unit', text: 'That restarted another service; nginx still runs the old configuration.', when: { check: custom('otherServiceChanged', 'another unit changed', { unit: 'nginx' }) } }],
    traps: [
      { profiles: [L], steps: ['systemctl restart nginx'], misconception: 'forgot-sudo' },
      { profiles: [L], steps: ['sudo systemctl restart ssh', 'pw'], misconception: 'restarted-wrong-unit' },
    ],
    concept: 'A restart stops the service and starts it again with a new main pid.',
    partial: 'sudo systemctl restart and the unit name.',
    solution: { [L]: ['sudo systemctl restart nginx', 'pw'] },
    view: 'services',
  }),
  goal({
    id: 'term-18-restart-b',
    skill: 'service.restart',
    fixture: 'system-services-mac',
    profiles: [M],
    goal: 'Restart the running daemon com.example.agent.',
    checks: [custom('restarted', 'com.example.agent restarted', { unit: 'com.example.agent' })],
    misconceptions: [forgotSudo, { code: 'kickstart-without-k', text: 'kickstart alone leaves a running job alone; -k kills it first, which makes it a restart.', when: { commandRan: 'launchctl', withoutFlag: '-k' } }],
    traps: [
      { profiles: [M], steps: ['launchctl kickstart -k system/com.example.agent'], misconception: 'forgot-sudo' },
      { profiles: [M], steps: ['sudo launchctl kickstart system/com.example.agent', 'pw'], misconception: 'kickstart-without-k' },
    ],
    concept: 'launchctl kickstart starts a job; with -k it restarts a running one.',
    partial: 'sudo launchctl kickstart -k system/LABEL.',
    solution: { [M]: ['sudo launchctl kickstart -k system/com.example.agent', 'pw'] },
    view: 'services',
  }),
  goal({
    id: 'term-18-restart-c',
    skill: 'service.restart',
    fixture: 'system-services',
    profiles: WIN,
    goal: 'Restart the Print Spooler service.',
    checks: [custom('restarted', 'Spooler restarted', { unit: 'Spooler' })],
    misconceptions: [{ code: 'forgot-elevation', text: 'Restarting a service needs an elevated console.', when: { errorCode: 'permission-denied' } }],
    traps: [
      { profiles: [P], steps: ["Restart-Service -Name 'Spooler'"], misconception: 'forgot-elevation' },
      { profiles: [C], steps: ['net stop Spooler'], misconception: 'forgot-elevation' },
    ],
    concept: 'Stop and start again, from an elevated console.',
    partial: ELEVATE,
    solution: { [P]: [...UP_P, "Restart-Service -Name 'Spooler'"], [C]: [...UP_C, 'net stop Spooler && net start Spooler'] },
    view: 'services',
  }),
  goal({
    id: 'term-18-restart-d',
    skill: 'service.restart',
    fixture: 'system-services',
    profiles: [L],
    goal: 'Create /mnt/backup/home, then restart backup.service.',
    checks: [{ kind: 'serviceState', unit: 'backup', active: 'active', label: 'backup.service is active' }],
    misconceptions: [{ code: 'restart-before-fix', text: 'Restarting without fixing the cause fails the same way: create the folder first.', when: { check: custom('startFailed', 'the start failed again') } }],
    traps: [{ profiles: [L], steps: ['sudo systemctl restart backup', 'pw'], misconception: 'restart-before-fix' }],
    concept: 'Read why a service failed, fix the cause, then restart.',
    partial: 'sudo mkdir -p /mnt/backup/home, then sudo systemctl restart backup.',
    solution: { [L]: ['sudo mkdir -p /mnt/backup/home', 'pw', 'sudo systemctl restart backup'] },
    view: 'services',
  }),
];

// ───────────────────────────── service.enable ─────────────────────────────

const enable: Scenario[] = [
  goal({
    id: 'term-18-enable-a',
    skill: 'service.enable',
    fixture: 'system-services',
    profiles: [L],
    goal: 'Make postgresql start at boot, and start it now too.',
    checks: [{ kind: 'serviceState', unit: 'postgresql', enabled: 'enabled', label: 'postgresql starts at boot' }, { kind: 'serviceState', unit: 'postgresql', active: 'active', label: 'postgresql runs now' }],
    misconceptions: [{ code: 'enable-does-not-start', text: 'enable only sets boot behaviour; add --now (or run start) to start it today.', when: { check: { kind: 'serviceState', unit: 'postgresql', enabled: 'enabled', active: 'inactive', label: 'enabled but stopped' } } }, forgotSudo],
    traps: [{ profiles: [L], steps: ['sudo systemctl enable postgresql', 'pw'], misconception: 'enable-does-not-start' }],
    concept: 'Enabled (at boot) and active (now) are two separate states.',
    partial: 'systemctl enable --now does both.',
    solution: { [L]: ['sudo systemctl enable --now postgresql', 'pw'] },
    view: 'services',
  }),
  goal({
    id: 'term-18-enable-b',
    skill: 'service.enable',
    fixture: 'system-services-mac',
    profiles: [M],
    goal: 'Enable com.example.agent for the next boots.',
    checks: [{ kind: 'serviceState', unit: 'com.example.agent', enabled: 'enabled', label: 'com.example.agent is enabled' }],
    misconceptions: [{ code: 'launchd-domain-prefix', text: 'launchctl needs the domain before the label: system/com.example.agent.', when: { errorCode: 'usage' } }, forgotSudo],
    traps: [{ profiles: [M], steps: ['sudo launchctl enable com.example.agent', 'pw'], misconception: 'launchd-domain-prefix' }],
    concept: 'launchctl enable sets whether launchd may load the job; it does not start it.',
    partial: 'sudo launchctl enable system/LABEL.',
    solution: { [M]: ['sudo launchctl enable system/com.example.agent', 'pw'] },
    view: 'services',
  }),
  goal({
    id: 'term-18-enable-c',
    skill: 'service.enable',
    fixture: 'system-services',
    profiles: [P],
    goal: 'Make the Windows Time service (W32Time) start automatically at boot.',
    checks: [{ kind: 'serviceState', unit: 'W32Time', enabled: 'Automatic', label: 'W32Time starts automatically' }],
    misconceptions: [{ code: 'forgot-elevation', text: 'Changing a start type needs an elevated console.', when: { errorCode: 'permission-denied' } }],
    traps: [{ profiles: [P], steps: ["Set-Service -Name 'W32Time' -StartupType Automatic"], misconception: 'forgot-elevation' }],
    concept: 'The start type (Automatic, Manual, Disabled) decides what happens at boot.',
    partial: 'Elevate, then Set-Service -StartupType Automatic.',
    solution: { [P]: [...UP_P, "Set-Service -Name 'W32Time' -StartupType Automatic"] },
    view: 'services',
  }),
  goal({
    id: 'term-18-enable-d',
    skill: 'service.enable',
    fixture: 'system-services',
    profiles: [C],
    goal: 'Make the Windows Time service (W32Time) start automatically at boot.',
    checks: [{ kind: 'serviceState', unit: 'W32Time', enabled: 'Automatic', label: 'W32Time starts automatically' }],
    misconceptions: [{ code: 'sc-space-after-equals', text: 'sc needs a space after the equals sign: start= auto.', when: { errorCode: 'usage' } }, { code: 'forgot-elevation', text: 'Changing a start type needs an elevated console.', when: { errorCode: 'permission-denied' } }],
    traps: [
      { profiles: [C], steps: [...UP_C, 'sc config W32Time start=auto'], misconception: 'sc-space-after-equals' },
      { profiles: [C], steps: ['sc config W32Time start= auto'], misconception: 'forgot-elevation' },
    ],
    concept: 'sc config changes the start type; its options keep the equals sign on the name.',
    partial: 'Elevate, then sc config W32Time start= auto.',
    solution: { [C]: [...UP_C, 'sc config W32Time start= auto'] },
    view: 'services',
  }),
  goal({
    id: 'term-18-enable-e',
    skill: 'service.enable',
    fixture: 'system-services-manual',
    profiles: [L],
    goal: 'nginx runs but will not start at boot: fix that.',
    checks: [{ kind: 'serviceState', unit: 'nginx', enabled: 'enabled', label: 'nginx starts at boot' }, { kind: 'serviceState', unit: 'nginx', active: 'active', label: 'nginx runs now' }],
    misconceptions: [forgotSudo],
    traps: [{ profiles: [L], steps: ['systemctl enable --now nginx'], misconception: 'forgot-sudo' }],
    concept: 'Enabled (at boot) and active (now) are two separate states.',
    partial: 'systemctl enable --now does both, through sudo.',
    solution: { [L]: ['sudo systemctl enable --now nginx', 'pw'] },
    view: 'services',
  }),
  goal({
    id: 'term-18-enable-f',
    skill: 'service.enable',
    fixture: 'system-services-manual',
    profiles: WIN,
    goal: 'Make the Print Spooler (Spooler) start automatically at boot.',
    checks: [{ kind: 'serviceState', unit: 'Spooler', enabled: 'Automatic', label: 'Spooler starts automatically' }],
    misconceptions: [{ code: 'forgot-elevation', text: 'Changing a start type needs an elevated console.', when: { errorCode: 'permission-denied' } }],
    traps: [
      { profiles: [P], steps: ["Set-Service -Name 'Spooler' -StartupType Automatic"], misconception: 'forgot-elevation' },
      { profiles: [C], steps: ['sc config Spooler start= auto'], misconception: 'forgot-elevation' },
    ],
    concept: 'The start type (Automatic, Manual, Disabled) decides what happens at boot.',
    partial: { ...ELEVATE },
    solution: { [P]: [...UP_P, "Set-Service -Name 'Spooler' -StartupType Automatic"], [C]: [...UP_C, 'sc config Spooler start= auto'] },
    view: 'services',
  }),
];

// ───────────────────────────── logs.journal ─────────────────────────────

const journal: Scenario[] = [
  goal({
    id: 'term-18-journal-a',
    skill: 'logs.journal',
    fixture: 'system-services',
    profiles: [L],
    goal: 'Read backup.service\'s log and find the folder it could not create.',
    checks: [shows('mkdir', 'the failure is on screen')],
    question: { text: 'Which folder is missing?', answer: { type: 'text', truth: literal('/mnt/backup/home') } },
    misconceptions: [{ code: 'journal-unit-name', text: 'The unit is backup (backup.service), not the script name: -u backup.', when: { check: shows('-- No entries --', 'no entries') } }],
    traps: [{ profiles: [L], steps: ['journalctl -u backup.sh'], misconception: 'journal-unit-name' }],
    concept: 'journalctl -u shows one unit\'s log lines.',
    partial: 'journalctl -u and the unit name.',
    solution: { [L]: ['journalctl -u backup'] },
    view: 'logs',
  }),
  goal({
    id: 'term-18-journal-b',
    skill: 'logs.journal',
    fixture: 'system-services',
    profiles: [L],
    goal: 'Show only error-level messages from the whole journal.',
    checks: [shows('rsync', 'the error lines are on screen'), custom('outputLacks', 'only errors are shown', { pattern: 'Accepted' })],
    question: { text: 'Which unit logged the errors?', answer: { type: 'choice', truth: literal('backup.service'), decoys: ['nginx.service', 'ssh.service', 'cron.service'] } },
    misconceptions: [{ code: 'tail-is-not-errors', text: 'The last lines are not the errors: filter by priority with -p err.', when: { commandRan: 'journalctl', withoutFlag: '-p' } }],
    traps: [{ profiles: [L], steps: ['journalctl -n 5'], misconception: 'tail-is-not-errors' }],
    concept: 'Every journal line has a priority, from emerg (0) to debug (7).',
    partial: 'journalctl -p err keeps err and worse.',
    solution: { [L]: ['journalctl -p err'] },
    view: 'logs',
  }),
  goal({
    id: 'term-18-journal-c',
    skill: 'logs.journal',
    fixture: 'system-services-mac',
    profiles: [M],
    goal: 'Show the last hour of sshd messages from the unified log.',
    checks: [shows('Invalid user', 'the sshd messages are on screen')],
    question: { text: 'From which address did the invalid user try to log in?', answer: { type: 'text', truth: literal('203.0.113.7') } },
    misconceptions: [{ code: 'journalctl-on-mac', text: 'journalctl is Linux; macOS keeps its logs in the unified log (log show).', when: { errorCode: 'command-not-found' } }],
    traps: [{ profiles: [M], steps: ['journalctl -u sshd'], misconception: 'journalctl-on-mac' }],
    concept: 'log show filters the unified log by time and predicate.',
    partial: "log show --last 1h --predicate 'process == \"sshd\"'.",
    solution: { [M]: ["log show --last 1h --predicate 'process == \"sshd\"'"] },
    view: 'logs',
  }),
  goal({
    id: 'term-18-journal-d',
    skill: 'logs.journal',
    fixture: 'system-services',
    profiles: [P],
    goal: 'Read the five newest events of the System log.',
    checks: [shows('ProviderName', 'the events are on screen')],
    question: { text: 'Which service entered the running state?', answer: { type: 'choice', truth: literal('Print Spooler'), decoys: ['Windows Time', 'Windows Update', 'OpenSSH SSH Server'] } },
    misconceptions: [{ code: 'get-eventlog-ps7', text: 'Get-EventLog exists only in Windows PowerShell 5.1; PowerShell 7 uses Get-WinEvent.', when: { errorCode: 'command-not-found' } }],
    traps: [{ profiles: [P], steps: ['Get-EventLog -LogName System -Newest 5'], misconception: 'get-eventlog-ps7' }],
    concept: 'Windows logs are event logs: System, Application, Security.',
    partial: 'Get-WinEvent -LogName System -MaxEvents 5.',
    solution: { [P]: ['Get-WinEvent -LogName System -MaxEvents 5'] },
    view: 'logs',
  }),
  goal({
    id: 'term-18-journal-e',
    skill: 'logs.journal',
    fixture: 'system-services',
    profiles: [C],
    goal: 'Read the newest Application events as text.',
    checks: [shows('Event\\[0\\]', 'the events are on screen as text')],
    question: { text: 'Which source logged the Application error?', answer: { type: 'choice', truth: literal('BackupAgent'), decoys: ['Service Control Manager', 'Time-Service', 'Spooler'] } },
    misconceptions: [{ code: 'wevtutil-xml-default', text: 'wevtutil prints XML unless you ask for /f:text.', when: { commandRan: 'wevtutil', withoutFlag: '/f:text' } }],
    traps: [{ profiles: [C], steps: ['wevtutil qe Application /c:5'], misconception: 'wevtutil-xml-default' }],
    concept: 'wevtutil qe queries a log; /rd:true puts the newest first.',
    partial: 'wevtutil qe Application /c:5 /rd:true /f:text.',
    solution: { [C]: ['wevtutil qe Application /c:5 /rd:true /f:text'] },
    view: 'logs',
  }),
  goal({
    id: 'term-18-journal-f',
    skill: 'logs.journal',
    fixture: 'system-services',
    profiles: [L],
    goal: "Follow nginx's log live, starting from its last 50 lines.",
    checks: [shows('upstream response time', 'the latest nginx lines are on screen'), custom('outputLacks', 'only nginx lines are shown', { pattern: 'backup' }), custom('foregroundBusy', 'the log is being followed')],
    misconceptions: [{ code: 'journal-unit-name', text: '-u takes the unit name (nginx); without it you read the whole system log.', when: { check: shows('backup.service', 'other units shown') } }],
    traps: [{ profiles: [L], steps: ['journalctl -n 50 -f'], misconception: 'journal-unit-name' }],
    concept: '-f keeps the log open and prints new lines as they arrive; Ctrl+C stops.',
    partial: 'journalctl -u UNIT -n 50 -f.',
    solution: { [L]: ['journalctl -u nginx -n 50 -f'] },
  }),
];

// ───────────────────────────── disk.free ─────────────────────────────

const diskFree: Scenario[] = [
  goal({
    id: 'term-18-disk-free-a',
    skill: 'disk.free',
    fixture: 'system-disk',
    profiles: POSIX,
    goal: 'Find how full the main disk is.',
    checks: [ran('df', 'you asked the filesystem')],
    question: { text: 'What percentage of / is used?', answer: { type: 'number', truth: truth('rootUsePercent') } },
    misconceptions: [{ code: 'du-is-not-df', text: 'du adds up files; df asks the filesystem how full the whole disk is.', when: { commandRan: 'du' } }],
    traps: [{ profiles: POSIX, steps: ['du -sh .'], misconception: 'du-is-not-df' }],
    concept: 'df reports each filesystem: size, used, available and use percentage.',
    partial: 'df -h / prints human-readable sizes for the root filesystem.',
    solution: { [L]: ['df -h /'], [M]: ['df -h /'] },
    view: 'tree',
  }),
  goal({
    id: 'term-18-disk-free-b',
    skill: 'disk.free',
    fixture: 'system-disk',
    profiles: POSIX,
    goal: 'Delete logs/app.log (3 GB) and make sure the space comes back.',
    checks: [{ kind: 'pathAbsent', path: '~/logs/app.log', label: 'app.log is deleted' }, custom('rootUseBelow', 'the disk is below 87% full', { percent: 87 })],
    misconceptions: [{ code: 'deleted-but-held', text: 'A deleted file keeps its space while a process holds it open: stop or restart that process.', when: { check: custom('deletedButHeld', 'the file is still held open') } }],
    traps: [{ profiles: POSIX, steps: ['rm logs/app.log'], misconception: 'deleted-but-held' }],
    concept: 'Space is freed when the last process closes the deleted file.',
    partial: 'After rm, end the process that holds the file (kill 2210), then check df again.',
    solution: { [L]: ['rm logs/app.log', 'kill 2210'], [M]: ['rm logs/app.log', 'kill 2210'] },
    view: 'tree',
  }),
  goal({
    id: 'term-18-disk-free-c',
    skill: 'disk.free',
    fixture: 'system-disk',
    profiles: WIN,
    goal: 'Find how much free space is left on C:.',
    checks: [{ kind: 'commandRan', name: ['Get-PSDrive', 'Get-Volume', 'fsutil'], status: 'zero', label: 'you asked the volume' }],
    question: { text: 'About how much space is free on C:?', answer: { type: 'choice', truth: truth('rootFreeApprox'), decoys: ['about 158 GB', 'about 238 GB', 'about 24 GB'] } },
    misconceptions: [{ code: 'wrong-drive', text: 'This machine has a single drive, C:.', when: { errorCode: 'no-such-path' } }],
    traps: [
      { profiles: [P], steps: ['Get-Volume -DriveLetter D'], misconception: 'wrong-drive' },
      { profiles: [C], steps: ['fsutil volume diskfree D:'], misconception: 'wrong-drive' },
    ],
    concept: 'Windows reports free space per drive letter.',
    partial: { [P]: 'Get-PSDrive -PSProvider FileSystem shows Used and Free in GB.', [C]: 'fsutil volume diskfree C: prints the free bytes.' },
    solution: { [P]: ['Get-PSDrive -PSProvider FileSystem'], [C]: ['fsutil volume diskfree C:'] },
    view: 'tree',
  }),
];

// ───────────────────────────── disk.usage ─────────────────────────────

const starSkipsHidden: MisconceptionRule = { code: 'star-skips-hidden', text: 'The * glob skips hidden folders such as .cache: list the folder itself with -d 1.', when: { all: [{ commandRan: 'du' }, { check: custom('outputLacks', '.cache not printed', { pattern: '\\.cache' }) }] } };

const diskUsage: Scenario[] = [
  goal({
    id: 'term-18-disk-usage-a',
    skill: 'disk.usage',
    fixture: 'system-disk',
    profiles: POSIX,
    goal: 'Find which entry of your home takes the most space.',
    checks: [shows('\\.cache', 'hidden folders were measured too')],
    question: { text: 'Which entry is the biggest?', answer: { type: 'text', truth: truth('largestEntry', { path: '~' }) } },
    misconceptions: [starSkipsHidden],
    traps: [{ profiles: POSIX, steps: ['du -sh *'], misconception: 'star-skips-hidden' }],
    concept: 'du adds up the space used under each folder.',
    partial: 'du -h -d 1 lists every folder one level down, hidden ones included.',
    solution: { [L]: ['du -h -d 1'], [M]: ['du -h -d 1'] },
    view: 'tree',
  }),
  goal({
    id: 'term-18-disk-usage-b',
    skill: 'disk.usage',
    fixture: 'system-disk',
    profiles: POSIX,
    goal: 'Compare the total size of media, Downloads and projects.',
    checks: [ran('du', 'you measured the folders')],
    question: { text: 'Which of the three uses the most space?', answer: { type: 'choice', truth: literal('media'), decoys: ['Downloads', 'projects'] } },
    misconceptions: [{ code: 'ls-size-of-folder', text: 'ls -l shows a folder\'s own entry (4096 bytes), not what is inside: use du.', when: { commandRan: 'ls' } }],
    traps: [{ profiles: POSIX, steps: ['ls -l media'], misconception: 'ls-size-of-folder' }],
    concept: 'du -s prints one total per folder.',
    partial: 'du -sh followed by the three folder names.',
    solution: { [L]: ['du -sh media Downloads projects'], [M]: ['du -sh media Downloads projects'] },
    view: 'tree',
  }),
  goal({
    id: 'term-18-disk-usage-c',
    skill: 'disk.usage',
    fixture: 'system-disk',
    profiles: POSIX,
    goal: 'Show the size of each folder directly inside your home.',
    checks: [shows('\\.cache', 'hidden folders are listed'), shows('media', 'media is listed')],
    misconceptions: [{ code: 'gnu-option-on-bsd', text: 'macOS du has no --max-depth; -d 1 works on both systems.', when: { errorCode: 'invalid-option' } }, starSkipsHidden],
    traps: [
      { profiles: [M], steps: ['du -h --max-depth=1'], misconception: 'gnu-option-on-bsd' },
      { profiles: [L], steps: ['du -sh *'], misconception: 'star-skips-hidden' },
    ],
    concept: 'A depth limit keeps du\'s listing short.',
    partial: 'du -h -d 1.',
    solution: { [L]: ['du -h -d 1'], [M]: ['du -h -d 1'] },
    view: 'tree',
  }),
  goal({
    id: 'term-18-disk-usage-d',
    skill: 'disk.usage',
    fixture: 'system-disk',
    profiles: WIN,
    goal: 'Measure the total size of everything under logs, subfolders included.',
    checks: [shows('(43 bytes|4\\.100799560546875E-05)', 'the total of logs is on screen')],
    misconceptions: [{ code: 'dir-without-s', text: 'Without /s, dir counts only the files directly in logs, not those in logs\\old.', when: { check: shows('27 bytes\\s*\\n\\s*\\d+ Dir', 'only the top level') } }],
    traps: [{ profiles: [C], steps: ['dir logs'], misconception: 'dir-without-s' }],
    concept: 'Windows adds up file sizes: dir /s prints a grand total, Measure-Object -Sum adds the Length of every file.',
    partial: { [C]: 'dir /s walks every subfolder and ends with a total.', [P]: 'Get-ChildItem -Recurse -File | Measure-Object -Property Length -Sum' },
    solution: { [C]: ['dir logs /s'], [P]: ['(Get-ChildItem .\\logs -Recurse -File | Measure-Object -Property Length -Sum).Sum / 1MB'] },
    view: 'tree',
  }),
];

// ───────────────────────────── sys.memory ─────────────────────────────

const memory: Scenario[] = [
  goal({
    id: 'term-18-memory-a',
    skill: 'sys.memory',
    fixture: 'system-jobs',
    profiles: [L],
    goal: 'Find how much memory new programs can still use.',
    checks: [ran('free', 'you read the memory table')],
    question: { text: 'How much memory is available?', answer: { type: 'choice', truth: truth('availableHuman'), decoys: ['1.9Gi', '7.8Gi', '3.0Gi'] } },
    misconceptions: [{ code: 'macos-command-on-linux', text: 'vm_stat is macOS; on Linux free -h shows memory.', when: { errorCode: 'command-not-found' } }],
    traps: [{ profiles: [L], steps: ['vm_stat'], misconception: 'macos-command-on-linux' }],
    concept: 'Linux uses spare memory as cache: "available" counts what it can give back, "free" does not.',
    partial: 'free -h, then read the available column.',
    solution: { [L]: ['free -h'] },
  }),
  goal({
    id: 'term-18-memory-b',
    skill: 'sys.memory',
    fixture: 'system-jobs',
    profiles: POSIX,
    goal: 'Read the system load averages.',
    checks: [ran('uptime', 'you read the load')],
    question: { text: 'What is the 1-minute load average?', answer: { type: 'number', truth: literal('1.08') } },
    misconceptions: [{ code: 'ps-is-not-load', text: 'ps lists processes; the load averages are on the uptime line (and top).', when: { commandRan: 'ps' } }],
    traps: [{ profiles: POSIX, steps: ['ps'], misconception: 'ps-is-not-load' }],
    concept: 'Load is the average number of runnable processes over 1, 5 and 15 minutes.',
    partial: 'uptime prints them at the end of its line.',
    solution: { [L]: ['uptime'], [M]: ['uptime'] },
  }),
  goal({
    id: 'term-18-memory-c',
    skill: 'sys.memory',
    fixture: 'system-jobs',
    profiles: [M],
    goal: 'Check memory pages and how long the Mac has been up.',
    checks: [ran('vm_stat', 'you read the memory pages'), ran('uptime', 'you read the uptime')],
    question: { text: 'How long has the machine been up?', answer: { type: 'choice', truth: literal('3 days'), decoys: ['30 minutes', '3 hours', '12 days'] } },
    misconceptions: [{ code: 'linux-command-on-mac', text: 'free is Linux; macOS shows memory pages with vm_stat.', when: { errorCode: 'command-not-found' } }],
    traps: [{ profiles: [M], steps: ['free -h'], misconception: 'linux-command-on-mac' }],
    concept: 'macOS counts memory in pages; uptime tells how long since boot.',
    partial: 'vm_stat; uptime.',
    solution: { [M]: ['vm_stat; uptime'] },
  }),
  goal({
    id: 'term-18-memory-d',
    skill: 'sys.memory',
    fixture: 'system-jobs',
    profiles: WIN,
    goal: 'Find how much physical memory is available.',
    checks: [ran(['systeminfo', 'Get-CimInstance'], 'you read the system figures')],
    question: { text: 'How much physical memory is available?', answer: { type: 'choice', truth: truth('availableMbText'), decoys: ['7,975 MB', '1,845 MB', '3,374 MB'] } },
    misconceptions: [{ code: 'tasklist-is-per-process', text: 'tasklist shows memory per process, not what the machine has left.', when: { commandRan: 'tasklist' } }],
    traps: [{ profiles: WIN, steps: ['tasklist'], misconception: 'tasklist-is-per-process' }],
    concept: 'Windows reports total and available physical memory for the whole machine.',
    partial: 'systeminfo lists Available Physical Memory.',
    solution: { [C]: ['systeminfo'], [P]: ['systeminfo'] },
  }),
];

// ───────────────────────────── sys.info ─────────────────────────────

const info: Scenario[] = [
  goal({
    id: 'term-18-info-a',
    skill: 'sys.info',
    fixture: 'system-info-linux',
    profiles: [L],
    goal: 'Find which Ubuntu release this machine runs.',
    checks: [shows('VERSION_ID', 'the release file is on screen')],
    question: { text: 'Which Ubuntu version is it?', answer: { type: 'text', truth: truth('osVersion') } },
    misconceptions: [{ code: 'uname-is-kernel', text: 'uname reports the kernel; the distribution version is in /etc/os-release.', when: { commandRan: 'uname' } }],
    traps: [{ profiles: [L], steps: ['uname -a'], misconception: 'uname-is-kernel' }],
    concept: 'The kernel and the distribution have different version numbers.',
    partial: 'Read /etc/os-release.',
    solution: { [L]: ['cat /etc/os-release'] },
    view: 'tree',
  }),
  goal({
    id: 'term-18-info-b',
    skill: 'sys.info',
    fixture: 'system-jobs',
    profiles: POSIX,
    goal: 'Find the kernel release.',
    checks: [{ ...shows('6\\.8\\.0-41', 'the release is on screen'), only: [L] }, { ...shows('23\\.5\\.0', 'the release is on screen'), only: [M] }],
    question: { text: 'What is the kernel release?', answer: { type: 'text', truth: truth('kernelRelease') } },
    misconceptions: [{ code: 'uname-without-r', text: 'uname alone prints only the kernel name; -r prints its release.', when: { all: [{ commandRan: 'uname', withoutFlag: '-r' }, { commandRan: 'uname', withoutFlag: '-a' }] } }],
    traps: [{ profiles: POSIX, steps: ['uname'], misconception: 'uname-without-r' }],
    concept: 'uname reports facts about the running kernel.',
    partial: 'uname -r.',
    solution: { [L]: ['uname -r'], [M]: ['uname -r'] },
    view: 'tree',
  }),
  goal({
    id: 'term-18-info-c',
    skill: 'sys.info',
    fixture: 'system-jobs',
    profiles: [M],
    goal: 'Find which macOS version this Mac runs.',
    checks: [ran('sw_vers', 'you asked macOS')],
    question: { text: 'Which macOS version is it?', answer: { type: 'text', truth: truth('osVersion') } },
    misconceptions: [{ code: 'os-release-linux-only', text: '/etc/os-release is a Linux file; macOS answers with sw_vers.', when: { errorCode: 'no-such-path' } }],
    traps: [{ profiles: [M], steps: ['cat /etc/os-release'], misconception: 'os-release-linux-only' }],
    concept: 'Each system has its own command for its version.',
    partial: 'sw_vers prints the product version.',
    solution: { [M]: ['sw_vers'] },
    view: 'tree',
  }),
  goal({
    id: 'term-18-info-d',
    skill: 'sys.info',
    fixture: 'system-jobs',
    profiles: WIN,
    goal: 'Find the Windows build number.',
    checks: [shows('22631', 'the version is on screen')],
    question: { text: 'What is the build number?', answer: { type: 'text', truth: truth('osVersion') } },
    misconceptions: [{ code: 'uname-on-windows', text: 'uname is a Unix command; Windows answers with ver or Get-ComputerInfo.', when: { errorCode: 'command-not-found' } }],
    traps: [{ profiles: WIN, steps: ['uname -r'], misconception: 'uname-on-windows' }],
    concept: 'The build number is the third part of 10.0.BUILD.',
    partial: { [C]: 'ver prints Microsoft Windows [Version 10.0.BUILD…].', [P]: "Get-ComputerInfo -Property '*version' lists OsVersion." },
    solution: { [C]: ['ver'], [P]: ["Get-ComputerInfo -Property '*version'"] },
    view: 'tree',
  }),
];

export const SYSTEM_SCENARIOS: readonly Scenario[] = [
  ...whoami,
  ...sudo,
  ...view,
  ...chmod,
  ...chown,
  ...umask,
  ...procList,
  ...procTop,
  ...procKill,
  ...byName,
  ...jobs,
  ...nohup,
  ...status,
  ...restart,
  ...enable,
  ...journal,
  ...diskFree,
  ...diskUsage,
  ...memory,
  ...info,
];
