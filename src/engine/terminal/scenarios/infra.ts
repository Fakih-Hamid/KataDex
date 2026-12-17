/**
 * Scenarios of the infrastructure lab's module I08 (Linux Server) — owner: infrastructure-track engineer.
 * They run in the real terminal simulator on the fixture `infra-web01` (host WEB-01: nginx active again
 * after two failed starts, a failed nightly backup, /var nearly full). Skills belong to the infra track
 * (`infra.linux.*`); the infra kata (src/app/infra) embeds the terminal to play them.
 * Ids keep the terminal form `term-<nn>-<slug>-<variant>` (18: the system commands they use);
 * `moduleId` is the curriculum module I08, so terminal katas never list them.
 */
import type { ShellProfileId } from '../../shared/types.ts';
import type { GoalCheck, GoalQuestion, GoalTrap, HintTriple, Hints, MisconceptionRule, Scenario } from './types.ts';

const L: ShellProfileId = 'linux-bash';
const EVERY: readonly ShellProfileId[] = ['linux-bash', 'macos-zsh', 'windows-cmd', 'windows-pwsh'];
const FIXTURE = 'infra-web01';

interface InfraGoal {
  readonly id: string;
  readonly skill: 'status-vs-history' | 'status-fields' | 'journal-errors' | 'disk-df-du';
  readonly goal: string;
  readonly checks: readonly GoalCheck[];
  readonly question: GoalQuestion;
  readonly misconceptions: readonly MisconceptionRule[];
  readonly traps: readonly GoalTrap[];
  readonly concept: string;
  readonly partial: string;
  readonly solution: readonly string[];
  readonly view: 'services' | 'logs' | 'tree';
}

function goal(g: InfraGoal): Scenario {
  const triple: HintTriple = [g.concept, g.partial, g.solution.join(', then ')];
  const hints = Object.fromEntries(EVERY.map((p) => [p, triple])) as unknown as Hints;
  const confusion = g.misconceptions[0];
  return {
    id: g.id,
    kind: 'goal',
    skillId: `infra.linux.${g.skill}`,
    moduleId: 'I08',
    profiles: [L],
    fixtureId: FIXTURE,
    startCwd: '~',
    goal: g.goal,
    hints,
    solution: { [L]: g.solution },
    checks: g.checks,
    question: g.question,
    misconceptions: g.misconceptions,
    traps: g.traps,
    view: g.view,
    chain: 'reset',
    ...(confusion ? { commonConfusion: { code: confusion.code, text: confusion.text } } : {}),
  };
}

const shows = (pattern: string, label: string): GoalCheck => ({ kind: 'outputMatches', pattern, label });
const ran = (name: string | readonly string[], label: string): GoalCheck => ({ kind: 'commandRan', name, label });
const literal = (value: string) => ({ kind: 'literal', value }) as const;
const choice = (text: string, truth: string, decoys: readonly string[]): GoalQuestion => ({ text, answer: { type: 'choice', truth: literal(truth), decoys } });

// ───────────────────────────── shared misconceptions ─────────────────────────────

const activeIsHistory = (answer: string): MisconceptionRule => ({
  code: 'status-is-history',
  text: '"active (running)" is the state now; the journal holds what happened before.',
  when: { answer },
});
const historyIsStatus = (answer: string): MisconceptionRule => ({
  code: 'history-is-status',
  text: 'Those failures are history: the Active line says nginx runs now.',
  when: { answer },
});
const enabledIsNotRunning: MisconceptionRule = {
  code: 'enabled-is-not-running',
  text: 'is-enabled tells whether it starts at boot, not whether it runs or ran.',
  when: { check: shows('^enabled$', 'only the boot setting was printed') },
};
const activeOnlyIsNotHistory: MisconceptionRule = {
  code: 'status-is-history',
  text: 'is-active prints the state now; read the journal for what happened before.',
  when: { check: shows('^active$', 'only the current state was printed') },
};
const journalUnitName: MisconceptionRule = {
  code: 'journal-unit-name',
  text: 'The unit is portal-backup (portal-backup.service), not the script name.',
  when: { check: shows('-- No entries --', 'no entries') },
};
const duIsNotDf: MisconceptionRule = {
  code: 'du-is-not-df',
  text: 'du adds up folders; df asks the filesystem how full it is.',
  when: { all: [{ commandRan: 'du' }, { check: { kind: 'notUsedFlag', command: 'df', flag: '-h', label: '' } }] },
};

// ───────────────────────────── infra.linux.status-vs-history ─────────────────────────────

const statusVsHistory: Scenario[] = [
  goal({
    id: 'term-18-infra-now-vs-history-a',
    skill: 'status-vs-history',
    goal: 'On WEB-01, check whether nginx is running right now.',
    checks: [shows('Active: active \\(running\\)', 'the current state is on screen')],
    question: choice('Is nginx running now?', 'Yes: active (running) since 07:42', ['No: it failed at 07:31', 'No: it failed at 07:36']),
    misconceptions: [historyIsStatus('No: it failed at 07:31'), historyIsStatus('No: it failed at 07:36'), enabledIsNotRunning],
    traps: [{ profiles: [L], steps: ['systemctl is-enabled nginx'], misconception: 'enabled-is-not-running' }],
    concept: 'systemctl status shows the state now on its Active line.',
    partial: 'systemctl status and the unit name; read the Active line.',
    solution: ['systemctl status nginx'],
    view: 'services',
  }),
  goal({
    id: 'term-18-infra-now-vs-history-b',
    skill: 'status-vs-history',
    goal: "Read nginx's journal: did it fail before today's start?",
    checks: [shows("nginx\\.service: Failed with result", 'the failures are on screen')],
    question: choice('Did nginx fail this morning?', 'Yes, twice, then it started at 07:42', ['No: it is active, so it never failed', 'Only once, at boot on 12 June']),
    misconceptions: [activeIsHistory('No: it is active, so it never failed'), activeOnlyIsNotHistory],
    traps: [{ profiles: [L], steps: ['systemctl is-active nginx'], misconception: 'status-is-history' }],
    concept: 'The journal keeps every start and failure of a unit.',
    partial: 'journalctl -u and the unit name.',
    solution: ['journalctl -u nginx'],
    view: 'logs',
  }),
  goal({
    id: 'term-18-infra-now-vs-history-c',
    skill: 'status-vs-history',
    goal: 'Find when nginx last started successfully on WEB-01.',
    checks: [shows('07:42:10', 'the last start is on screen')],
    question: choice('When did nginx last start?', '2025-06-15 07:42', ['2025-06-12 08:30', '2025-06-15 07:31']),
    misconceptions: [
      { code: 'first-start-is-current', text: '12 June is the boot start; nginx failed and started again on 15 June.', when: { answer: '2025-06-12 08:30' } },
      { code: 'failure-is-start', text: '07:31 is a failed start; the Active line gives the current one.', when: { answer: '2025-06-15 07:31' } },
      activeOnlyIsNotHistory,
    ],
    traps: [{ profiles: [L], steps: ['systemctl is-active nginx'], misconception: 'status-is-history' }],
    concept: 'The Active line says since when the unit runs.',
    partial: 'systemctl status nginx, then read "since …" on the Active line.',
    solution: ['systemctl status nginx'],
    view: 'services',
  }),
];

// ───────────────────────────── infra.linux.status-fields ─────────────────────────────

const statusFields: Scenario[] = [
  goal({
    id: 'term-18-infra-status-fields-a',
    skill: 'status-fields',
    goal: "Find nginx's main PID on WEB-01.",
    checks: [shows('Main PID', 'the status is on screen')],
    question: { text: 'What is the main PID of nginx?', answer: { type: 'number', truth: literal('812') } },
    misconceptions: [
      { code: 'worker-is-main', text: '813 is a worker; the Main PID line names the master process.', when: { answer: '813' } },
      enabledIsNotRunning,
    ],
    traps: [{ profiles: [L], steps: ['systemctl is-enabled nginx'], misconception: 'enabled-is-not-running' }],
    concept: 'systemctl status shows Loaded, Active and Main PID.',
    partial: 'systemctl status followed by the unit name.',
    solution: ['systemctl status nginx'],
    view: 'services',
  }),
  goal({
    id: 'term-18-infra-status-fields-b',
    skill: 'status-fields',
    goal: 'Check whether nginx starts at boot on WEB-01.',
    checks: [shows('(Loaded: loaded \\(.*nginx\\.service; enabled|^enabled$)', 'the boot setting is on screen')],
    question: choice('Does nginx start at boot?', 'Yes: enabled', ['No: disabled', 'Only while it is active']),
    misconceptions: [
      { code: 'active-is-not-enabled', text: 'Active is the state now; enabled on the Loaded line is the boot setting.', when: { answer: 'Only while it is active' } },
      { code: 'active-is-not-enabled', text: 'is-active says whether it runs now; is-enabled says whether it starts at boot.', when: { check: shows('^active$', 'only the current state was printed') } },
    ],
    traps: [{ profiles: [L], steps: ['systemctl is-active nginx'], misconception: 'active-is-not-enabled' }],
    concept: 'The Loaded line ends with the boot setting: enabled or disabled.',
    partial: 'systemctl is-enabled nginx, or the Loaded line of systemctl status.',
    solution: ['systemctl is-enabled nginx'],
    view: 'services',
  }),
  goal({
    id: 'term-18-infra-status-fields-c',
    skill: 'status-fields',
    goal: 'Find which unit on WEB-01 is in the failed state now.',
    checks: [shows('loaded units listed', 'the unit list is on screen')],
    question: choice('Which unit is failed now?', 'portal-backup.service', ['nginx.service', 'ssh.service']),
    misconceptions: [
      historyIsStatus('nginx.service'),
      { code: 'one-unit-not-all', text: 'One unit\'s status does not list the others: systemctl --failed does.', when: { check: shows('Main PID: 812', 'only nginx was checked') } },
    ],
    traps: [{ profiles: [L], steps: ['systemctl status nginx'], misconception: 'one-unit-not-all' }],
    concept: 'systemctl can list units by state.',
    partial: 'systemctl --failed lists the failed units.',
    solution: ['systemctl --failed'],
    view: 'services',
  }),
];

// ───────────────────────────── infra.linux.journal-errors ─────────────────────────────

const journalErrors: Scenario[] = [
  goal({
    id: 'term-18-infra-journal-cause-a',
    skill: 'journal-errors',
    goal: 'Find why the nightly portal backup failed on WEB-01.',
    checks: [shows('Cannot write: No space left on device', 'the error is on screen')],
    question: choice('Why did the backup fail?', 'No space left on device', ['Permission denied', 'Network unreachable']),
    misconceptions: [journalUnitName, { code: 'guessed-cause', text: 'Read the error line itself: tar says the device is full.', when: { answer: 'Permission denied' } }],
    traps: [{ profiles: [L], steps: ['journalctl -u portal-backup.sh'], misconception: 'journal-unit-name' }],
    concept: 'journalctl -u shows one unit\'s log lines, errors included.',
    partial: 'journalctl -u portal-backup (add -p err for errors only).',
    solution: ['journalctl -u portal-backup'],
    view: 'logs',
  }),
  goal({
    id: 'term-18-infra-journal-cause-b',
    skill: 'journal-errors',
    goal: 'Show only error-level messages from the WEB-01 journal.',
    checks: [shows('No space left on device', 'the error lines are on screen'), { kind: 'custom', check: 'system.outputLacks', params: { pattern: 'Accepted publickey' }, label: 'only errors are shown' }],
    question: choice('Which units logged errors?', 'portal-backup.service and nginx.service', ['ssh.service and cron.service', 'only nginx.service']),
    misconceptions: [{ code: 'tail-is-not-errors', text: 'The last lines are not the errors: filter by priority with -p err.', when: { commandRan: 'journalctl', withoutFlag: '-p' } }],
    traps: [{ profiles: [L], steps: ['journalctl -n 5'], misconception: 'tail-is-not-errors' }],
    concept: 'Every journal line has a priority, from emerg (0) to debug (7).',
    partial: 'journalctl -p err keeps err and worse.',
    solution: ['journalctl -p err'],
    view: 'logs',
  }),
  goal({
    id: 'term-18-infra-journal-cause-c',
    skill: 'journal-errors',
    goal: 'Find what stopped nginx from starting this morning.',
    checks: [shows('nginx\\[\\d+\\]: \\[emerg\\]', "nginx's own error is on screen")],
    question: choice('What stopped nginx?', 'It could not open its log: no space left', ['Port 80 was already in use', 'A syntax error in its configuration']),
    misconceptions: [activeOnlyIsNotHistory, { code: 'guessed-cause', text: 'Read the [emerg] line: nginx could not write its log file.', when: { answer: 'Port 80 was already in use' } }],
    traps: [{ profiles: [L], steps: ['systemctl is-active nginx'], misconception: 'status-is-history' }],
    concept: 'The program\'s own line in the journal says why it stopped.',
    partial: 'journalctl -u nginx -p err shows only its error lines.',
    solution: ['journalctl -u nginx -p err'],
    view: 'logs',
  }),
];

// ───────────────────────────── infra.linux.disk-df-du ─────────────────────────────

const diskDfDu: Scenario[] = [
  goal({
    id: 'term-18-infra-df-du-a',
    skill: 'disk-df-du',
    goal: 'Find which filesystem on WEB-01 is nearly full.',
    checks: [ran('df', 'you asked the filesystems')],
    question: choice('Which filesystem is nearly full?', '/var', ['/', '/run']),
    misconceptions: [duIsNotDf],
    traps: [{ profiles: [L], steps: ['du -sh /var/log'], misconception: 'du-is-not-df' }],
    concept: 'df reports each filesystem: size, used, available, use%.',
    partial: 'df -h prints human-readable sizes.',
    solution: ['df -h'],
    view: 'tree',
  }),
  goal({
    id: 'term-18-infra-df-du-b',
    skill: 'disk-df-du',
    goal: 'Find which folder takes most of the space in /var.',
    checks: [ran('du', 'you measured the folders')],
    question: choice('Which folder uses the most space?', '/var/backups', ['/var/log', '/var/lib']),
    misconceptions: [{ code: 'df-is-not-du', text: 'df gives one total per filesystem; du splits it per folder.', when: { all: [{ commandRan: 'df' }, { check: { kind: 'notUsedFlag', command: 'du', flag: '-h', label: '' } }] } }],
    traps: [{ profiles: [L], steps: ['df -h /var'], misconception: 'df-is-not-du' }],
    concept: 'du adds up the space used under each folder.',
    partial: 'du -h -d 1 /var lists each folder one level down.',
    solution: ['du -h -d 1 /var'],
    view: 'tree',
  }),
  goal({
    id: 'term-18-infra-df-du-c',
    skill: 'disk-df-du',
    goal: 'Find how much space is still free on /var.',
    checks: [ran('df', 'you asked the filesystem')],
    question: choice('How much is free on /var?', '422M', ['8.9G', '14G']),
    misconceptions: [
      duIsNotDf,
      { code: 'du-is-not-df', text: '8.9G is what du counted under /var; free space comes from df.', when: { answer: '8.9G' } },
      { code: 'wrong-filesystem', text: '14G is free on /, a different filesystem.', when: { answer: '14G' } },
    ],
    traps: [{ profiles: [L], steps: ['du -sh /var'], misconception: 'du-is-not-df' }],
    concept: 'df -h shows Avail for the filesystem that holds a path.',
    partial: 'df -h /var.',
    solution: ['df -h /var'],
    view: 'tree',
  }),
];

export const INFRA_SCENARIOS: readonly Scenario[] = [...statusVsHistory, ...statusFields, ...journalErrors, ...diskDfDu];
