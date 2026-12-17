/** Text family scenarios, module 04: pager, head, tail, follow, count. */
import type { Scenario } from '../types.ts';
import { B, C, P, W, WIN, Z, all, cmdRan, goal, holds, lines, m, num, paged, pagedTo, pagerSearched, ps, trap, whole } from './build.ts';

const LAST_APP_LINE_TIME = '08:29:42';

export const PAGER: Scenario[] = [
  goal({
    id: 'term-04-pager-a',
    skill: 'read.pager',
    goal: 'Open app.log in a pager, then quit it with q.',
    checks: [paged('read app.log one screen at a time')],
    mis: [m('dumped-whole-file', 'That printed the whole file at once; a pager shows one screen and waits for a key.', holds(whole('~/app.log')))],
    traps: [trap(P, ['cat app.log'], 'dumped-whole-file'), trap(C, ['type app.log'], 'dumped-whole-file'), trap(W, ['Get-Content app.log'], 'dumped-whole-file')],
    concept: 'A pager shows a long file one screen at a time and waits for your keys.',
    partial: { bash: 'less FILE opens the pager; q quits.', cmd: 'more FILE shows one screen at a time; q quits.', pwsh: 'Pipe the file into more; q quits.' },
    worked: { bash: 'less app.log, then q', cmd: 'more app.log, then q', pwsh: 'Get-Content app.log | more, then q' },
    solution: { bash: ['less app.log', 'q'], cmd: ['more app.log', 'q'], pwsh: ['Get-Content app.log | more', 'q'] },
    viewPath: '~/app.log',
  }),
  goal({
    id: 'term-04-pager-b',
    skill: 'read.pager',
    goal: 'Page through app.log until you see its last line.',
    checks: [pagedTo(LAST_APP_LINE_TIME, 'reached the last line in the pager')],
    mis: [
      m('dumped-whole-file', 'That printed the whole file at once; a pager shows one screen and waits for a key.', holds(whole('~/app.log'))),
      m('pager-quit-early', 'You left after the first screen; Space shows the next screen.', holds(paged())),
    ],
    traps: [trap(P, ['less app.log', 'q'], 'pager-quit-early'), trap(C, ['more app.log', 'q'], 'pager-quit-early'), trap(W, ['Get-Content app.log | more', 'q'], 'pager-quit-early')],
    concept: 'Space moves a pager forward one whole screen.',
    partial: 'Open the file in the pager, then press Space (type a space and Enter here).',
    worked: { bash: 'less app.log, Space, then q at (END)', cmd: 'more app.log, then Space', pwsh: 'Get-Content app.log | more, then Space' },
    solution: { bash: ['less app.log', ' ', 'q'], cmd: ['more app.log', ' '], pwsh: ['Get-Content app.log | more', ' '] },
    viewPath: '~/app.log',
  }),
  goal({
    id: 'term-04-pager-c',
    skill: 'read.pager',
    goal: 'Inside the pager, search app.log for the word timeout.',
    profiles: P,
    checks: [pagerSearched('timeout', 'searched for timeout inside the pager')],
    mis: [m('grep-not-pager', 'grep prints the matching lines; here the search happens inside the pager with /word.', cmdRan('grep'))],
    traps: [trap(P, ['grep timeout app.log'], 'grep-not-pager')],
    concept: 'less searches forward with / followed by the word.',
    partial: 'Open less, type /timeout and press Enter, then q.',
    worked: { bash: 'less app.log, /timeout, q', cmd: 'more has no search: use findstr', pwsh: 'more has no search: use Select-String' },
    solution: { bash: ['less app.log', '/timeout', 'q'] },
    viewPath: '~/app.log',
  }),
  goal({
    id: 'term-04-pager-d',
    skill: 'read.pager',
    goal: 'Read app.log in the pager, starting at line 21.',
    profiles: WIN,
    checks: [lines('~/app.log', { skip: 20 }, 'lines 21 to 40 shown, nothing before')],
    mis: [m('started-at-top', 'Without +20, more starts at the first line.', holds(all(['08:10:00 INFO  server started'], 'line 1 shown')))],
    traps: [trap(C, ['more app.log', 'q'], 'started-at-top'), trap(W, ['Get-Content app.log | more', 'q'], 'started-at-top')],
    concept: 'more +n skips the first n lines.',
    partial: 'Add +20 before the file name (or after more in a pipe).',
    worked: { bash: 'tail -n +21 app.log | less', cmd: 'more +20 app.log', pwsh: 'Get-Content app.log | more +20' },
    solution: { cmd: ['more +20 app.log'], pwsh: ['Get-Content app.log | more +20'] },
    viewPath: '~/app.log',
  }),
];

export const HEAD: Scenario[] = [
  goal({
    id: 'term-04-head-a',
    skill: 'read.head',
    goal: 'Show only the first 5 lines of data.csv.',
    checks: [lines('~/data.csv', { head: 5 }, 'the first 5 lines of data.csv')],
    mis: [
      m('head-default-ten', 'Without -n, head prints 10 lines.', cmdRan('head', { withoutFlag: '-n' }), P),
      m('tail-not-head', '-Tail reads from the end; -TotalCount (or -Head) reads from the start.', cmdRan('Get-Content', { withFlag: '-Tail' }), WIN),
    ],
    traps: [trap(P, ['head data.csv'], 'head-default-ten'), trap(W, ['Get-Content data.csv -Tail 5'], 'tail-not-head'), trap(C, [ps('Get-Content data.csv -Tail 5')], 'tail-not-head')],
    concept: 'Reading only the start of a file is quick, even for huge files.',
    partial: { bash: 'head takes -n with the number of lines.', cmd: 'cmd has no head: ask PowerShell with Get-Content -TotalCount.', pwsh: 'Get-Content -TotalCount N stops after N lines.' },
    worked: { bash: 'head -n 5 data.csv', cmd: ps('Get-Content data.csv -TotalCount 5'), pwsh: 'Get-Content data.csv -TotalCount 5' },
    solution: { bash: ['head -n 5 data.csv'], cmd: [ps('Get-Content data.csv -TotalCount 5')], pwsh: ['Get-Content data.csv -TotalCount 5'] },
    viewPath: '~/data.csv',
  }),
  goal({
    id: 'term-04-head-b',
    skill: 'read.head',
    goal: 'Show the header and the first two people of users.csv (3 lines).',
    checks: [lines('~/users.csv', { head: 3 }, 'the first 3 lines of users.csv')],
    mis: [
      m('tail-not-head', 'tail reads the end of the file; head reads the start.', cmdRan('tail'), P),
      m('last-not-first', '-Last keeps the end; -First keeps the start.', cmdRan('Select-Object', { withFlag: '-Last' }), W),
    ],
    traps: [trap(P, ['tail -n 3 users.csv'], 'tail-not-head'), trap(W, ['Get-Content users.csv | Select-Object -Last 3'], 'last-not-first')],
    concept: 'The first lines of a CSV are its header and first rows.',
    partial: { bash: 'head -n 3', cmd: 'PowerShell from cmd: Get-Content -TotalCount 3.', pwsh: 'Select-Object -First 3 keeps the first three items.' },
    worked: { bash: 'head -n 3 users.csv', cmd: ps('Get-Content users.csv -TotalCount 3'), pwsh: 'Get-Content users.csv | Select-Object -First 3' },
    solution: { bash: ['head -n 3 users.csv'], cmd: [ps('Get-Content users.csv -TotalCount 3')], pwsh: ['Get-Content users.csv | Select-Object -First 3'] },
    viewPath: '~/users.csv',
  }),
  goal({
    id: 'term-04-head-c',
    skill: 'read.head',
    goal: 'Show only the header line of orders.csv.',
    checks: [lines('~/orders.csv', { head: 1 }, 'only the header line')],
    mis: [
      m('head-default-ten', 'Without -n, head prints 10 lines.', cmdRan('head', { withoutFlag: '-n' }), P),
      m('index-starts-at-zero', 'Select-Object -Index counts from 0, so -Index 1 is the second line.', cmdRan('Select-Object', { withFlag: '-Index' }), W),
    ],
    traps: [trap(P, ['head orders.csv'], 'head-default-ten'), trap(W, ['Get-Content orders.csv | Select-Object -Index 1'], 'index-starts-at-zero')],
    concept: 'One line from the top is the header of a CSV.',
    partial: { bash: 'head -n 1', cmd: 'PowerShell from cmd: Get-Content -TotalCount 1.', pwsh: 'Get-Content -TotalCount 1' },
    worked: { bash: 'head -n 1 orders.csv', cmd: ps('Get-Content orders.csv -TotalCount 1'), pwsh: 'Get-Content orders.csv -TotalCount 1' },
    solution: { bash: ['head -n 1 orders.csv'], cmd: [ps('Get-Content orders.csv -TotalCount 1')], pwsh: ['Get-Content orders.csv -TotalCount 1'] },
    viewPath: '~/orders.csv',
  }),
];

export const TAIL: Scenario[] = [
  goal({
    id: 'term-04-tail-a',
    skill: 'read.tail',
    goal: 'Show the last 20 lines of app.log.',
    checks: [lines('~/app.log', { tail: 20 }, 'the last 20 lines of app.log')],
    mis: [
      m('tail-default-ten', 'Without -n, tail prints 10 lines.', cmdRan('tail', { withoutFlag: '-n' }), P),
      m('head-not-tail', '-TotalCount reads from the start; -Tail reads from the end.', cmdRan('Get-Content', { withFlag: '-TotalCount' }), WIN),
    ],
    traps: [trap(P, ['tail app.log'], 'tail-default-ten'), trap(W, ['Get-Content app.log -TotalCount 20'], 'head-not-tail'), trap(C, [ps('Get-Content app.log -TotalCount 20')], 'head-not-tail')],
    concept: 'The newest lines of a log are at its end.',
    partial: { bash: 'tail -n N prints the last N lines.', cmd: 'cmd has no tail: ask PowerShell with Get-Content -Tail.', pwsh: 'Get-Content -Tail N' },
    worked: { bash: 'tail -n 20 app.log', cmd: ps('Get-Content app.log -Tail 20'), pwsh: 'Get-Content app.log -Tail 20' },
    solution: { bash: ['tail -n 20 app.log'], cmd: [ps('Get-Content app.log -Tail 20')], pwsh: ['Get-Content app.log -Tail 20'] },
    viewPath: '~/app.log',
  }),
  goal({
    id: 'term-04-tail-b',
    skill: 'read.tail',
    goal: 'Show the last 3 requests of access.log.',
    checks: [lines('~/access.log', { tail: 3 }, 'the last 3 lines of access.log')],
    mis: [
      m('head-not-tail', 'head reads the start of the file; tail reads the end.', cmdRan('head'), P),
      m('first-not-last', '-First keeps the start; -Last keeps the end.', cmdRan('Select-Object', { withFlag: '-First' }), W),
    ],
    traps: [trap(P, ['head -n 3 access.log'], 'head-not-tail'), trap(W, ['Get-Content access.log | Select-Object -First 3'], 'first-not-last')],
    concept: 'New requests are appended at the end of an access log.',
    partial: { bash: 'tail -n 3', cmd: 'PowerShell from cmd: Get-Content -Tail 3.', pwsh: 'Select-Object -Last 3 keeps the last three items.' },
    worked: { bash: 'tail -n 3 access.log', cmd: ps('Get-Content access.log -Tail 3'), pwsh: 'Get-Content access.log | Select-Object -Last 3' },
    solution: { bash: ['tail -n 3 access.log'], cmd: [ps('Get-Content access.log -Tail 3')], pwsh: ['Get-Content access.log | Select-Object -Last 3'] },
    viewPath: '~/access.log',
  }),
  goal({
    id: 'term-04-tail-c',
    skill: 'read.tail',
    goal: 'Show the last 5 lines of the system log.',
    profiles: P,
    checks: [lines('/var/log/syslog', { tail: 5 }, 'the last 5 lines of /var/log/syslog', B), lines('/var/log/system.log', { tail: 5 }, 'the last 5 lines of /var/log/system.log', Z)],
    mis: [m('tail-default-ten', 'Without -n, tail prints 10 lines.', cmdRan('tail', { withoutFlag: '-n' }), P)],
    traps: [trap(B, ['tail /var/log/syslog'], 'tail-default-ten'), trap(Z, ['tail /var/log/system.log'], 'tail-default-ten')],
    concept: 'System logs live under /var/log and grow at the end.',
    partial: 'tail -n 5 with the absolute path: /var/log/syslog (Linux), /var/log/system.log (macOS).',
    worked: { bash: 'tail -n 5 /var/log/syslog', zsh: 'tail -n 5 /var/log/system.log', cmd: 'This task is for bash and zsh.', pwsh: 'This task is for bash and zsh.' },
    solution: { bash: ['tail -n 5 /var/log/syslog'], zsh: ['tail -n 5 /var/log/system.log'] },
  }),
];

TAIL.push(
  goal({
    id: 'term-04-tail-d',
    skill: 'read.tail',
    goal: 'Show the last 2 orders of orders.csv.',
    checks: [lines('~/orders.csv', { tail: 2 }, 'the last 2 lines of orders.csv')],
    mis: [
      m('head-not-tail', 'head reads the start of the file; tail reads the end.', cmdRan('head'), P),
      m('head-not-tail', '-TotalCount reads from the start; -Tail reads from the end.', cmdRan('Get-Content', { withFlag: '-TotalCount' }), WIN),
    ],
    traps: [trap(P, ['head -n 2 orders.csv'], 'head-not-tail'), trap(W, ['Get-Content orders.csv -TotalCount 2'], 'head-not-tail'), trap(C, [ps('Get-Content orders.csv -TotalCount 2')], 'head-not-tail')],
    concept: 'The newest rows of a growing file are at the bottom.',
    partial: { bash: 'tail -n 2', cmd: 'From cmd, ask PowerShell: Get-Content -Tail 2.', pwsh: 'Get-Content -Tail 2' },
    worked: { bash: 'tail -n 2 orders.csv', cmd: ps('Get-Content orders.csv -Tail 2'), pwsh: 'Get-Content orders.csv -Tail 2' },
    solution: { bash: ['tail -n 2 orders.csv'], cmd: [ps('Get-Content orders.csv -Tail 2')], pwsh: ['Get-Content orders.csv -Tail 2'] },
    viewPath: '~/orders.csv',
  }),
);

const NO_FOLLOW_TAIL = { all: [cmdRan('tail', { withoutFlag: '-f' }), cmdRan('tail', { withoutFlag: '-F' })] };

export const FOLLOW: Scenario[] = [
  goal({
    id: 'term-04-follow-a',
    skill: 'read.follow',
    goal: 'Keep watching app.log so you see the new ERROR line when it arrives.',
    checks: [all(['order 1042'], 'the new ERROR line appeared')],
    mis: [
      m('no-follow-flag', 'Without -f, tail prints the end once and exits; -f keeps watching.', NO_FOLLOW_TAIL, P),
      m('no-wait', 'Without -Wait, Get-Content reads once and stops; -Wait keeps watching.', cmdRan('Get-Content', { withoutFlag: '-Wait' }), WIN),
    ],
    traps: [trap(P, ['tail app.log'], 'no-follow-flag'), trap(W, ['Get-Content app.log -Tail 5'], 'no-wait'), trap(C, [ps('Get-Content app.log -Tail 5')], 'no-wait')],
    concept: 'Following a file keeps the program open and prints lines as they are added; Ctrl+C stops it.',
    partial: { bash: 'tail -f follows a file.', cmd: 'From cmd, ask PowerShell: Get-Content -Wait.', pwsh: 'Get-Content -Tail 20 -Wait follows a file.' },
    worked: { bash: 'tail -f app.log', cmd: ps('Get-Content app.log -Tail 20 -Wait'), pwsh: 'Get-Content app.log -Tail 20 -Wait' },
    solution: { bash: ['tail -f app.log'], cmd: [ps('Get-Content app.log -Tail 20 -Wait')], pwsh: ['Get-Content app.log -Tail 20 -Wait'] },
    viewPath: '~/app.log',
  }),
  goal({
    id: 'term-04-follow-b',
    skill: 'read.follow',
    goal: 'Follow the main log by name, so rotation does not lose you.',
    profiles: P,
    checks: [all(['upstream timed out'], 'saw the line written after rotation', [], B), all(['Backup failed'], 'saw the line written after rotation', [], Z)],
    mis: [
      m('follow-descriptor', 'tail -f keeps reading the old, renamed file; -F reopens the name after rotation.', cmdRan('tail', { withFlag: '-f' }), P),
      m('no-follow-flag', 'Without -F, tail prints the end once and exits.', NO_FOLLOW_TAIL, P),
    ],
    traps: [trap(B, ['tail -f /var/log/nginx/error.log'], 'follow-descriptor'), trap(Z, ['tail -f /var/log/system.log'], 'follow-descriptor')],
    concept: 'Log rotation renames the file and starts a new one with the same name.',
    partial: 'tail -F follows the name: /var/log/nginx/error.log (Linux), /var/log/system.log (macOS).',
    worked: { bash: 'tail -F /var/log/nginx/error.log', zsh: 'tail -F /var/log/system.log', cmd: 'This task is for bash and zsh.', pwsh: 'This task is for bash and zsh.' },
    solution: { bash: ['tail -F /var/log/nginx/error.log'], zsh: ['tail -F /var/log/system.log'] },
  }),
  goal({
    id: 'term-04-follow-c',
    skill: 'read.follow',
    goal: 'Show the last 2 lines of live.log, then keep watching it.',
    checks: [all(['queue length 12', 'worker heartbeat', 'worker crashed'], 'last 2 lines, then the new ones', ['worker started'])],
    mis: [
      m('no-follow-flag', 'Without -f, tail prints the end once and exits; -f keeps watching.', NO_FOLLOW_TAIL, P),
      m('wait-reads-whole-file', 'Get-Content -Wait alone prints the whole file first; add -Tail 2.', { all: [cmdRan('Get-Content', { withFlag: '-Wait' }), cmdRan('Get-Content', { withoutFlag: '-Tail' })] }, WIN),
      m('no-wait', 'Without -Wait, Get-Content reads once and stops; -Wait keeps watching.', cmdRan('Get-Content', { withoutFlag: '-Wait' }), WIN),
    ],
    traps: [trap(P, ['tail -n 2 live.log'], 'no-follow-flag'), trap(W, ['Get-Content live.log -Wait'], 'wait-reads-whole-file')],
    concept: 'Following can start with a few recent lines instead of the whole file.',
    partial: { bash: 'Combine -n 2 and -f.', cmd: 'From cmd, ask PowerShell: Get-Content -Tail 2 -Wait.', pwsh: 'Combine -Tail 2 and -Wait.' },
    worked: { bash: 'tail -n 2 -f live.log', cmd: ps('Get-Content live.log -Tail 2 -Wait'), pwsh: 'Get-Content live.log -Tail 2 -Wait' },
    solution: { bash: ['tail -n 2 -f live.log'], cmd: [ps('Get-Content live.log -Tail 2 -Wait')], pwsh: ['Get-Content live.log -Tail 2 -Wait'] },
    viewPath: '~/live.log',
  }),
];

export const COUNT: Scenario[] = [
  goal({
    id: 'term-04-count-a',
    skill: 'text.count',
    goal: 'Count the lines in access.log.',
    checks: [num(30, 'printed the line count (30)')],
    mis: [
      m('wc-words', 'wc -w counts words; -l counts lines.', cmdRan('wc', { withFlag: '-w' }), P),
      m('find-empty-needs-v', 'find /c "" counts lines containing nothing, which is none; add /v to count every line.', cmdRan('find', { withoutFlag: '/v' }), C),
      m('measure-words', '-Word counts words; -Line counts lines.', cmdRan('Measure-Object', { withFlag: '-Word' }), W),
    ],
    traps: [trap(P, ['wc -w access.log'], 'wc-words'), trap(C, ['find /c "" access.log'], 'find-empty-needs-v'), trap(W, ['Get-Content access.log | Measure-Object -Word'], 'measure-words')],
    concept: 'Counting lines tells you how many records a log holds.',
    partial: { bash: 'wc -l counts lines.', cmd: 'find /c /v "" counts every line.', pwsh: 'Measure-Object -Line counts lines.' },
    worked: { bash: 'wc -l access.log', cmd: 'find /c /v "" access.log', pwsh: 'Get-Content access.log | Measure-Object -Line' },
    solution: { bash: ['wc -l access.log'], cmd: ['find /c /v "" access.log'], pwsh: ['Get-Content access.log | Measure-Object -Line'] },
    viewPath: '~/access.log',
  }),
  goal({
    id: 'term-04-count-b',
    skill: 'text.count',
    goal: 'Count how many lines of app.log contain ERROR.',
    checks: [num(4, 'printed the number of ERROR lines (4)')],
    mis: [m('counted-all-lines', 'That is the number of all lines; keep only the ERROR lines before counting.', holds(num(40, 'printed 40')))],
    traps: [trap(P, ['wc -l app.log'], 'counted-all-lines'), trap(C, ['find /c /v "" app.log'], 'counted-all-lines'), trap(W, ['Get-Content app.log | Measure-Object -Line'], 'counted-all-lines')],
    concept: 'Count only what matches: filter first, then count.',
    partial: { bash: 'grep -c counts matching lines.', cmd: 'find /c "ERROR" counts matching lines.', pwsh: 'Pipe Select-String into Measure-Object.' },
    worked: { bash: 'grep -c ERROR app.log', cmd: 'find /c "ERROR" app.log', pwsh: 'Select-String -Path app.log -Pattern ERROR | Measure-Object' },
    solution: { bash: ['grep -c ERROR app.log'], cmd: ['find /c "ERROR" app.log'], pwsh: ['Select-String -Path app.log -Pattern ERROR | Measure-Object'] },
    viewPath: '~/app.log',
  }),
  goal({
    id: 'term-04-count-c',
    skill: 'text.count',
    goal: 'Count the people in users.csv, without counting the header line.',
    checks: [num(6, 'printed the number of people (6)')],
    mis: [m('counted-header', 'The first line is the header, not a person; skip it before counting.', holds(num(7, 'printed 7')))],
    traps: [trap(P, ['wc -l users.csv'], 'counted-header'), trap(C, ['find /c /v "" users.csv'], 'counted-header'), trap(W, ['Get-Content users.csv | Measure-Object -Line'], 'counted-header')],
    concept: 'A CSV header is a line too: leave it out of the count.',
    partial: { bash: 'tail -n +2 drops the header; pipe it into wc -l.', cmd: 'Every person has an @ in the email: count those lines.', pwsh: 'Import-Csv makes one object per person; Measure-Object counts them.' },
    worked: { bash: 'tail -n +2 users.csv | wc -l', cmd: 'find /c "@" users.csv', pwsh: 'Import-Csv users.csv | Measure-Object' },
    solution: { bash: ['tail -n +2 users.csv | wc -l'], cmd: ['find /c "@" users.csv'], pwsh: ['Import-Csv users.csv | Measure-Object'] },
    viewPath: '~/users.csv',
  }),
];

FOLLOW.push(
  goal({
    id: 'term-04-follow-d',
    skill: 'read.follow',
    goal: 'Watch live.log from its last 2 lines until the worker crashes.',
    checks: [all(['worker crashed: out of memory'], 'saw the crash line arrive', ['worker started'])],
    mis: [
      m('no-follow-flag', 'Without -f, tail prints the end once and exits; -f keeps watching.', NO_FOLLOW_TAIL, P),
      m('no-wait', 'Without -Wait, Get-Content reads once and stops; -Wait keeps watching.', cmdRan('Get-Content', { withoutFlag: '-Wait' }), WIN),
      m('too-much-history', 'The whole file came first; -n 2 (or -Tail 2) starts from the last two lines.', holds(all(['worker started'], 'old lines'))),
    ],
    traps: [trap(P, ['tail -n 2 live.log'], 'no-follow-flag'), trap(W, ['Get-Content live.log -Wait'], 'too-much-history'), trap(C, [ps('Get-Content live.log -Tail 2')], 'no-wait')],
    concept: 'Following starts from a few recent lines, then waits for new ones.',
    partial: { bash: 'tail -n 2 -f', cmd: 'From cmd, ask PowerShell: Get-Content -Tail 2 -Wait.', pwsh: 'Get-Content -Tail 2 -Wait' },
    worked: { bash: 'tail -n 2 -f live.log', cmd: ps('Get-Content live.log -Tail 2 -Wait'), pwsh: 'Get-Content live.log -Tail 2 -Wait' },
    solution: { bash: ['tail -n 2 -f live.log'], cmd: [ps('Get-Content live.log -Tail 2 -Wait')], pwsh: ['Get-Content live.log -Tail 2 -Wait'] },
    viewPath: '~/live.log',
  }),
);

PAGER.push(
  goal({
    id: 'term-04-pager-e',
    skill: 'read.pager',
    goal: 'Page through the system log with line numbers, then quit.',
    profiles: P,
    checks: [paged('read the system log in the pager')],
    mis: [m('dumped-whole-file', 'That printed the whole file at once; a pager shows one screen and waits for a key.', cmdRan('cat'))],
    traps: [trap(B, ['cat /var/log/syslog'], 'dumped-whole-file')],
    concept: 'A pager shows a long file one screen at a time.',
    partial: 'less -N adds line numbers; q quits.',
    worked: { bash: 'less -N /var/log/syslog', zsh: 'less -N /var/log/system.log', cmd: 'more /var/log/syslog', pwsh: 'Get-Content /var/log/syslog | more' },
    solution: { bash: ['less -N /var/log/syslog', 'q'], zsh: ['less -N /var/log/system.log', 'q'] },
  }),
);

TAIL.push(
  goal({
    id: 'term-04-tail-e',
    skill: 'read.tail',
    goal: 'Show the last 20 lines of the system log.',
    profiles: P,
    checks: [lines('/var/log/syslog', { tail: 20 }, 'the last 20 lines of /var/log/syslog', B), lines('/var/log/system.log', { tail: 20 }, 'the last 20 lines of /var/log/system.log', Z)],
    mis: [m('tail-default-ten', 'Without -n, tail prints 10 lines.', cmdRan('tail', { withoutFlag: '-n' }), P)],
    traps: [trap(B, ['tail /var/log/syslog'], 'tail-default-ten')],
    concept: 'tail shows the end of a file, where the newest log lines are.',
    partial: 'The system log is /var/log/syslog (Linux) or /var/log/system.log (macOS); tail -n N.',
    worked: { bash: 'tail -n 20 /var/log/syslog', zsh: 'tail -n 20 /var/log/system.log', cmd: 'more +20 log.txt', pwsh: 'Get-Content log.txt -Tail 20' },
    solution: { bash: ['tail -n 20 /var/log/syslog'], zsh: ['tail -n 20 /var/log/system.log'] },
  }),
);

export const READ_SCENARIOS: readonly Scenario[] = [...PAGER, ...HEAD, ...TAIL, ...FOLLOW, ...COUNT];
