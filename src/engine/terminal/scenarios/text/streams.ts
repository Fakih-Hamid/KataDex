/** Text family scenarios, module 08: pipes, redirections, standard streams, tee, xargs, exit status, chains. */
import type { Scenario } from '../types.ts';
import { C, P, W, WIN, absent, all, chained, cmdRan, exact, exists, fileHas, fileIs, goal, holds, lacks, lines, m, matches, num, piped, ps, ran, redirected, stderrClean, trap } from './build.ts';

const SORTED_NAMES = 'alfa\nbravo\ncharlie\nkilo\nmike\nzulu\n';
const ERROR_LINES = [
  '2025-06-15 08:14:27 ERROR payment gateway timeout (order 1031)',
  '2025-06-15 08:19:10 ERROR could not send receipt to user@lab.example',
  '2025-06-15 08:24:22 ERROR database connection reset',
  '2025-06-15 08:29:05 ERROR payment gateway timeout (order 1038)',
];
const ERRORS_FILE = `${ERROR_LINES.join('\n')}\n`;
const UNIQ_NEEDS_SORT = m('uniq-needs-sort', 'uniq only merges neighbouring lines; sort first so equal lines sit together.', cmdRan('uniq'), P);
const OVERWROTE = (path: string) => m('overwrote-file', 'A single > replaced the whole file; >> appends to the end.', holds(lacks(path, path.endsWith('notes.txt') ? 'Meeting notes' : 'done', 'old content gone')), undefined, true);

export const PIPE: Scenario[] = [
  goal({
    id: 'term-08-pipe-a',
    skill: 'streams.pipe',
    goal: 'Use a pipe to count how many lines of app.log mention payment.',
    checks: [piped(), num(3, 'printed 3')],
    mis: [
      m('redirect-not-pipe', '> wrote into a file named after the command; | sends the output to the command.', { any: [holds(exists('~/wc', 'file wc')), holds(exists('~/Measure-Object', 'file Measure-Object'))] }),
      m('find-header-counted', 'find FILE prints a ---------- header (and a blank line) that the second find counts too.', holds(num(5, '5')), C),
    ],
    traps: [trap(P, ['grep payment app.log > wc -l'], 'redirect-not-pipe'), trap(W, ['Select-String -Path app.log -Pattern payment > Measure-Object'], 'redirect-not-pipe'), trap(C, ['find "payment" app.log | find /c /v ""'], 'find-header-counted')],
    concept: 'A pipe sends one command\'s output straight into the next command.',
    partial: { bash: 'grep … | wc -l', cmd: 'type the file | find /c "payment"', pwsh: 'Select-String … | Measure-Object' },
    worked: { bash: 'grep payment app.log | wc -l', cmd: 'type app.log | find /c "payment"', pwsh: 'Select-String -Path app.log -Pattern payment | Measure-Object' },
    solution: { bash: ['grep payment app.log | wc -l'], cmd: ['type app.log | find /c "payment"'], pwsh: ['Select-String -Path app.log -Pattern payment | Measure-Object'] },
    viewPath: '~/app.log',
  }),
  goal({
    id: 'term-08-pipe-b',
    skill: 'streams.pipe',
    goal: 'Show the first 3 names of names.txt in alphabetical order.',
    profiles: ['linux-bash', 'macos-zsh', 'windows-pwsh'],
    checks: [piped(), exact(['alfa', 'bravo', 'charlie'], 'alfa, bravo, charlie')],
    mis: [m('pipe-order', 'Order matters: the first 3 unsorted lines were taken; sort first, then keep 3.', holds(all(['zulu'], 'zulu')))],
    traps: [trap(P, ['head -n 3 names.txt | sort'], 'pipe-order'), trap(W, ['Get-Content names.txt | Select-Object -First 3 | Sort-Object'], 'pipe-order')],
    concept: 'Each stage of a pipeline works on what the previous stage produced.',
    partial: { bash: 'sort | head -n 3', cmd: 'sort names.txt, then read the top', pwsh: 'Sort-Object | Select-Object -First 3' },
    worked: { bash: 'sort names.txt | head -n 3', cmd: 'sort names.txt', pwsh: 'Get-Content names.txt | Sort-Object | Select-Object -First 3' },
    solution: { bash: ['sort names.txt | head -n 3'], pwsh: ['Get-Content names.txt | Sort-Object | Select-Object -First 3'] },
    viewPath: '~/names.txt',
  }),
  goal({
    id: 'term-08-pipe-c',
    skill: 'streams.pipe',
    goal: 'Use pipes to count how many different IPs appear in access.log.',
    checks: [num(7, 'printed 7')],
    mis: [UNIQ_NEEDS_SORT, m('get-unique-needs-sort', 'Get-Unique only drops neighbouring repeats; sort first (or use Sort-Object -Unique).', cmdRan('Get-Unique'), WIN)],
    traps: [trap(P, ["awk '{print $1}' access.log | uniq | wc -l"], 'uniq-needs-sort'), trap(W, ["Get-Content access.log | ForEach-Object { ($_ -split ' ')[0] } | Get-Unique | Measure-Object"], 'get-unique-needs-sort')],
    concept: 'Pipelines chain small steps: pick, deduplicate, count.',
    partial: { bash: "awk '{print $1}' | sort -u | wc -l", cmd: 'From cmd, ask PowerShell: split, Sort-Object -Unique, Measure-Object.', pwsh: 'split out the IP | Sort-Object -Unique | Measure-Object' },
    worked: { bash: "awk '{print $1}' access.log | sort -u | wc -l", cmd: ps("Get-Content access.log | ForEach-Object { ($_ -split ' ')[0] } | Sort-Object -Unique | Measure-Object"), pwsh: "Get-Content access.log | ForEach-Object { ($_ -split ' ')[0] } | Sort-Object -Unique | Measure-Object" },
    solution: {
      bash: ["awk '{print $1}' access.log | sort -u | wc -l"],
      cmd: [ps("Get-Content access.log | ForEach-Object { ($_ -split ' ')[0] } | Sort-Object -Unique | Measure-Object")],
      pwsh: ["Get-Content access.log | ForEach-Object { ($_ -split ' ')[0] } | Sort-Object -Unique | Measure-Object"],
    },
    viewPath: '~/access.log',
  }),
];

PIPE.push(
  goal({
    id: 'term-08-pipe-d',
    skill: 'streams.pipe',
    goal: 'Use a pipe to count the requests of access.log that got a 404.',
    checks: [piped(), num(4, 'printed 4')],
    mis: [
      m('redirect-not-pipe', '> wrote into a file named after the command; | sends the output to the command.', { any: [holds(exists('~/wc', 'file wc')), holds(exists('~/Measure-Object', 'file Measure-Object'))] }),
      m('find-header-counted', 'find FILE prints a ---------- header (and a blank line) that the second find counts too.', holds(num(6, '6')), C),
    ],
    traps: [trap(P, ["grep ' 404 ' access.log > wc -l"], 'redirect-not-pipe'), trap(W, ["Select-String -Path access.log -Pattern ' 404 ' > Measure-Object"], 'redirect-not-pipe'), trap(C, ['find " 404 " access.log | find /c /v ""'], 'find-header-counted')],
    concept: 'Filter first, then count what is left.',
    partial: { bash: "grep ' 404 ' … | wc -l", cmd: 'type the file | find /c " 404 "', pwsh: "Select-String -Pattern ' 404 ' | Measure-Object" },
    worked: { bash: "grep ' 404 ' access.log | wc -l", cmd: 'type access.log | find /c " 404 "', pwsh: "Select-String -Path access.log -Pattern ' 404 ' | Measure-Object" },
    solution: { bash: ["grep ' 404 ' access.log | wc -l"], cmd: ['type access.log | find /c " 404 "'], pwsh: ["Select-String -Path access.log -Pattern ' 404 ' | Measure-Object"] },
    viewPath: '~/access.log',
  }),
);

export const REDIRECT: Scenario[] = [
  goal({
    id: 'term-08-redirect-a',
    skill: 'streams.redirect',
    goal: 'Save the ERROR lines of app.log into errors.txt.',
    checks: [fileIs('~/errors.txt', ERRORS_FILE, 'errors.txt holds the 4 ERROR lines')],
    mis: [m('printed-not-saved', 'The lines were printed on screen, but errors.txt was not written; add > errors.txt.', holds(all(['payment gateway timeout (order 1031)'], 'printed')))],
    traps: [trap(P, ['grep ERROR app.log'], 'printed-not-saved'), trap(C, ['findstr "ERROR" app.log'], 'printed-not-saved'), trap(W, ["Get-Content app.log | Where-Object { $_ -match 'ERROR' }"], 'printed-not-saved')],
    concept: '> sends what a command prints into a file instead of the screen.',
    partial: 'Filter the lines, then add > errors.txt.',
    worked: { bash: 'grep ERROR app.log > errors.txt', cmd: 'findstr "ERROR" app.log > errors.txt', pwsh: "Get-Content app.log | Where-Object { $_ -match 'ERROR' } > errors.txt" },
    solution: { bash: ['grep ERROR app.log > errors.txt'], cmd: ['findstr "ERROR" app.log > errors.txt'], pwsh: ["Get-Content app.log | Where-Object { $_ -match 'ERROR' } > errors.txt"] },
    view: 'tree',
  }),
  goal({
    id: 'term-08-redirect-b',
    skill: 'streams.redirect',
    goal: 'Save the sorted names of names.txt into a new file, sorted.txt.',
    checks: [fileIs('~/sorted.txt', SORTED_NAMES, 'sorted.txt holds the sorted names')],
    mis: [m('redirect-truncates-first', 'The > emptied names.txt before sort read it; send the output to a new file.', holds(fileIs('~/names.txt', '', 'emptied')), undefined, true)],
    traps: [trap(P, ['sort names.txt > names.txt'], 'redirect-truncates-first'), trap(C, ['sort names.txt > names.txt'], 'redirect-truncates-first')],
    concept: 'A redirection creates (or empties) its file before the command runs.',
    partial: 'sort, then > sorted.txt.',
    worked: { bash: 'sort names.txt > sorted.txt', cmd: 'sort names.txt > sorted.txt', pwsh: 'Get-Content names.txt | Sort-Object > sorted.txt' },
    solution: { bash: ['sort names.txt > sorted.txt'], cmd: ['sort names.txt > sorted.txt'], pwsh: ['Get-Content names.txt | Sort-Object > sorted.txt'] },
    view: 'tree',
  }),
  goal({
    id: 'term-08-redirect-c',
    skill: 'streams.redirect',
    goal: 'Save the list of files in src into listing.txt.',
    checks: [fileHas('~/listing.txt', 'app.js', 'listing.txt lists app.js')],
    mis: [m('pipe-not-redirect', '| sends output to a command; > sends it to a file.', { errorCode: 'command-not-found' })],
    traps: [trap(P, ['ls src | listing.txt'], 'pipe-not-redirect'), trap(C, ['dir src | listing.txt'], 'pipe-not-redirect'), trap(W, ['Get-ChildItem src | listing.txt'], 'pipe-not-redirect')],
    concept: 'Any command\'s output can be saved with >.',
    partial: 'List the folder, then > listing.txt.',
    worked: { bash: 'ls src > listing.txt', cmd: 'dir src > listing.txt', pwsh: 'Get-ChildItem src > listing.txt' },
    solution: { bash: ['ls src > listing.txt'], cmd: ['dir src > listing.txt'], pwsh: ['Get-ChildItem src > listing.txt'] },
    view: 'tree',
  }),
];

export const APPEND: Scenario[] = [
  goal({
    id: 'term-08-append-a',
    skill: 'streams.append',
    goal: "Add the line 'checked logs' to the end of notes.txt.",
    checks: [fileIs('~/notes.txt', 'Meeting notes\nchecked logs\n', 'notes.txt keeps its line and gains the new one')],
    mis: [OVERWROTE('~/notes.txt')],
    traps: [trap(P, ["echo 'checked logs' > notes.txt"], 'overwrote-file'), trap(C, ['echo checked logs> notes.txt'], 'overwrote-file'), trap(W, ["Write-Output 'checked logs' > notes.txt"], 'overwrote-file')],
    concept: '>> adds to the end of a file instead of replacing it.',
    partial: 'echo the text, then >> notes.txt.',
    worked: { bash: "echo 'checked logs' >> notes.txt", cmd: 'echo checked logs>> notes.txt', pwsh: "Write-Output 'checked logs' >> notes.txt" },
    solution: { bash: ["echo 'checked logs' >> notes.txt"], cmd: ['echo checked logs>> notes.txt'], pwsh: ["Write-Output 'checked logs' >> notes.txt"] },
    viewPath: '~/notes.txt',
  }),
  goal({
    id: 'term-08-append-b',
    skill: 'streams.append',
    goal: 'Append the WARN lines of app.log to notes.txt.',
    checks: [fileHas('~/notes.txt', 'Meeting notes', 'the old line is still there'), fileHas('~/notes.txt', 'disk usage at 81%', 'the WARN lines were added')],
    mis: [OVERWROTE('~/notes.txt')],
    traps: [trap(P, ['grep WARN app.log > notes.txt'], 'overwrote-file'), trap(C, ['findstr "WARN" app.log > notes.txt'], 'overwrote-file'), trap(W, ["Get-Content app.log | Where-Object { $_ -match 'WARN' } > notes.txt"], 'overwrote-file')],
    concept: 'Appending collects results from several commands in one file.',
    partial: 'Filter the WARN lines, then >> notes.txt.',
    worked: { bash: 'grep WARN app.log >> notes.txt', cmd: 'findstr "WARN" app.log >> notes.txt', pwsh: "Get-Content app.log | Where-Object { $_ -match 'WARN' } >> notes.txt" },
    solution: { bash: ['grep WARN app.log >> notes.txt'], cmd: ['findstr "WARN" app.log >> notes.txt'], pwsh: ["Get-Content app.log | Where-Object { $_ -match 'WARN' } >> notes.txt"] },
    viewPath: '~/notes.txt',
  }),
  goal({
    id: 'term-08-append-c',
    skill: 'streams.append',
    goal: "Write 'done' and then 'again' into run.log, so it ends with two lines.",
    checks: [fileIs('~/run.log', 'done\nagain\n', 'run.log holds done and again')],
    mis: [OVERWROTE('~/run.log')],
    traps: [trap(P, ['echo done > run.log', 'echo again > run.log'], 'overwrote-file'), trap(C, ['echo done> run.log', 'echo again> run.log'], 'overwrote-file'), trap(W, ['Write-Output done > run.log', 'Write-Output again > run.log'], 'overwrote-file')],
    concept: '>> creates the file when it is missing, then keeps adding.',
    partial: 'Use >> for both lines (or > for the first, >> for the second).',
    worked: { bash: 'echo done >> run.log, then echo again >> run.log', cmd: 'echo done>> run.log, then echo again>> run.log', pwsh: 'Write-Output done >> run.log, then Write-Output again >> run.log' },
    solution: { bash: ['echo done >> run.log', 'echo again >> run.log'], cmd: ['echo done>> run.log', 'echo again>> run.log'], pwsh: ['Write-Output done >> run.log', 'Write-Output again >> run.log'] },
    viewPath: '~/run.log',
  }),
];

const ERRORS_TO_SCREEN = m('error-not-captured', 'The error message still went to the screen: > only captures standard output; add 2>&1 after > out.txt.', holds(lacks('~/out.txt', 'nope.log', 'no error in file')));

export const STDERR: Scenario[] = [
  goal({
    id: 'term-08-stderr-a',
    skill: 'streams.stderr',
    goal: 'Search ERROR in nope.log and app.log; save all of it in out.txt.',
    profiles: ['linux-bash', 'macos-zsh', 'windows-cmd'],
    checks: [fileHas('~/out.txt', 'nope.log', 'the error message is in out.txt'), fileHas('~/out.txt', 'database connection reset', 'the matches are in out.txt')],
    mis: [ERRORS_TO_SCREEN],
    traps: [trap(P, ['grep ERROR nope.log app.log 2>&1 > out.txt'], 'error-not-captured'), trap(C, ['findstr "ERROR" nope.log app.log > out.txt'], 'error-not-captured')],
    concept: 'Errors travel on their own stream (2); 2>&1 joins them to the output.',
    partial: 'Redirect stdout to the file first, then 2>&1.',
    worked: { bash: 'grep ERROR nope.log app.log > out.txt 2>&1', cmd: 'findstr "ERROR" nope.log app.log > out.txt 2>&1', pwsh: 'Select-String … 2> err.txt keeps errors apart' },
    solution: { bash: ['grep ERROR nope.log app.log > out.txt 2>&1'], cmd: ['findstr "ERROR" nope.log app.log > out.txt 2>&1'] },
    view: 'tree',
  }),
  goal({
    id: 'term-08-stderr-b',
    skill: 'streams.stderr',
    goal: 'Search ERROR in nope.log and app.log; hide the error messages.',
    checks: [all(['database connection reset'], 'the matches are shown'), stderrClean('no error message on screen')],
    mis: [m('hid-stdout', '> hid the matches and kept the errors; 2> sends only the errors away.', { check: { kind: 'outputMatches', pattern: 'nope\\.log', stream: 'stderr', label: 'error shown' } })],
    traps: [trap(P, ['grep ERROR nope.log app.log > /dev/null'], 'hid-stdout'), trap(C, ['findstr "ERROR" nope.log app.log > nul'], 'hid-stdout'), trap(W, ['Select-String -Path nope.log, app.log -Pattern ERROR > $null'], 'hid-stdout')],
    concept: 'The null device swallows whatever is sent to it.',
    partial: { bash: '2> /dev/null', cmd: '2> nul', pwsh: '2> $null' },
    worked: { bash: 'grep ERROR nope.log app.log 2> /dev/null', cmd: 'findstr "ERROR" nope.log app.log 2> nul', pwsh: 'Select-String -Path nope.log, app.log -Pattern ERROR 2> $null' },
    solution: { bash: ['grep ERROR nope.log app.log 2> /dev/null'], cmd: ['findstr "ERROR" nope.log app.log 2> nul'], pwsh: ['Select-String -Path nope.log, app.log -Pattern ERROR 2> $null'] },
    viewPath: '~/app.log',
  }),
  goal({
    id: 'term-08-stderr-c',
    skill: 'streams.stderr',
    goal: 'Search ERROR in nope.log and app.log; save only errors in errors.txt.',
    checks: [fileHas('~/errors.txt', 'nope.log', 'the error message is saved'), lacks('~/errors.txt', 'database', 'no matches in errors.txt')],
    mis: [m('stdout-not-stderr', '> saved the matches; 2> saves the error messages.', holds(fileHas('~/errors.txt', 'database', 'matches saved')))],
    traps: [trap(P, ['grep ERROR nope.log app.log > errors.txt'], 'stdout-not-stderr'), trap(C, ['findstr "ERROR" nope.log app.log > errors.txt'], 'stdout-not-stderr'), trap(W, ['Select-String -Path nope.log, app.log -Pattern ERROR > errors.txt'], 'stdout-not-stderr')],
    concept: 'Stream 2 carries the errors; 2> sends it to a file.',
    partial: 'Put 2> before the file name.',
    worked: { bash: 'grep ERROR nope.log app.log 2> errors.txt', cmd: 'findstr "ERROR" nope.log app.log 2> errors.txt', pwsh: 'Select-String -Path nope.log, app.log -Pattern ERROR 2> errors.txt' },
    solution: { bash: ['grep ERROR nope.log app.log 2> errors.txt'], cmd: ['findstr "ERROR" nope.log app.log 2> errors.txt'], pwsh: ['Select-String -Path nope.log, app.log -Pattern ERROR 2> errors.txt'] },
    view: 'tree',
  }),
];

STDERR.push(
  goal({
    id: 'term-08-stderr-d',
    skill: 'streams.stderr',
    goal: 'Count the lines of nope.log and app.log with no error on screen.',
    profiles: W,
    checks: [num(40, 'printed 40'), stderrClean('no error message on screen')],
    mis: [m('error-still-shown', 'The missing file still printed an error; -ErrorAction SilentlyContinue (or 2> $null) hides it.', { check: { kind: 'outputMatches', pattern: 'nope\\.log', stream: 'stderr', label: 'error shown' } })],
    traps: [trap(W, ['Get-Content nope.log, app.log | Measure-Object -Line'], 'error-still-shown'), trap(W, ['Get-Content nope.log, app.log -ErrorAction Continue | Measure-Object -Line'], 'error-still-shown')],
    concept: 'PowerShell cmdlets can be told what to do with their errors.',
    partial: 'Add -ErrorAction SilentlyContinue to Get-Content.',
    worked: { bash: 'cat nope.log app.log 2> /dev/null | wc -l', cmd: 'type nope.log app.log 2> nul', pwsh: 'Get-Content nope.log, app.log -ErrorAction SilentlyContinue | Measure-Object -Line' },
    solution: { pwsh: ['Get-Content nope.log, app.log -ErrorAction SilentlyContinue | Measure-Object -Line'] },
    viewPath: '~/app.log',
  }),
);

const LT_RESERVED = m('lt-reserved', 'PowerShell has no < input redirection; pipe the file in with Get-Content.', { errorCode: 'syntax-error' }, W);
const WRONG_DIRECTION = (file: string) => m('wrong-direction', `> writes into ${file} (and emptied it); < reads from it.`, holds(fileIs(`~/${file}`, '', 'emptied')), undefined, true);

export const STDIN: Scenario[] = [
  goal({
    id: 'term-08-stdin-a',
    skill: 'streams.stdin',
    goal: "Sort names.txt by feeding it to the sorting command's standard input.",
    checks: [lines('~/names.txt', { sort: {} }, 'the sorted names'), redirected('stdin', 'used < to feed the file', ['linux-bash', 'macos-zsh', 'windows-cmd']), piped('piped the file in', W)],
    mis: [LT_RESERVED, WRONG_DIRECTION('names.txt')],
    traps: [trap(W, ['Sort-Object < names.txt'], 'lt-reserved'), trap(P, ['sort > names.txt'], 'wrong-direction'), trap(C, ['sort > names.txt'], 'wrong-direction')],
    concept: '< connects a file to a command\'s standard input.',
    partial: { bash: 'sort < names.txt', cmd: 'sort < names.txt', pwsh: 'Get-Content names.txt | Sort-Object' },
    worked: { bash: 'sort < names.txt', cmd: 'sort < names.txt', pwsh: 'Get-Content names.txt | Sort-Object' },
    solution: { bash: ['sort < names.txt'], cmd: ['sort < names.txt'], pwsh: ['Get-Content names.txt | Sort-Object'] },
    viewPath: '~/names.txt',
  }),
  goal({
    id: 'term-08-stdin-b',
    skill: 'streams.stdin',
    goal: 'Count the lines of names.txt, printing only the number.',
    checks: [exact(['6'], 'just the number 6', { trim: true, only: ['linux-bash', 'macos-zsh', 'windows-cmd'] }), num(6, 'printed 6', W)],
    mis: [m('name-printed', 'With a file argument, the count comes with the file name; with < the command only sees the text.', { any: [cmdRan('wc'), cmdRan('find')] }, ['linux-bash', 'macos-zsh', 'windows-cmd']), LT_RESERVED],
    traps: [trap(P, ['wc -l names.txt'], 'name-printed'), trap(C, ['find /c /v "" names.txt'], 'name-printed'), trap(W, ['Measure-Object -Line < names.txt'], 'lt-reserved')],
    concept: 'A command reading standard input does not know the file name.',
    partial: { bash: 'wc -l < names.txt', cmd: 'find /c /v "" < names.txt', pwsh: 'Get-Content names.txt | Measure-Object -Line' },
    worked: { bash: 'wc -l < names.txt', cmd: 'find /c /v "" < names.txt', pwsh: 'Get-Content names.txt | Measure-Object -Line' },
    solution: { bash: ['wc -l < names.txt'], cmd: ['find /c /v "" < names.txt'], pwsh: ['Get-Content names.txt | Measure-Object -Line'] },
    viewPath: '~/names.txt',
  }),
  goal({
    id: 'term-08-stdin-c',
    skill: 'streams.stdin',
    goal: 'Show the dev team of users.csv, feeding the file on standard input.',
    checks: [all(['bravo', 'charlie', 'foxtrot'], 'the three dev users', ['alfa', 'name,'])],
    mis: [LT_RESERVED, WRONG_DIRECTION('users.csv')],
    traps: [trap(P, ['grep dev > users.csv'], 'wrong-direction'), trap(C, ['findstr "dev" > users.csv'], 'wrong-direction'), trap(W, ['Select-String dev < users.csv'], 'lt-reserved')],
    concept: 'Filters read standard input when no file is named.',
    partial: { bash: 'grep dev < users.csv', cmd: 'findstr "dev" < users.csv', pwsh: 'Get-Content users.csv | Select-String dev' },
    worked: { bash: 'grep dev < users.csv', cmd: 'findstr "dev" < users.csv', pwsh: 'Get-Content users.csv | Select-String dev' },
    solution: { bash: ['grep dev < users.csv'], cmd: ['findstr "dev" < users.csv'], pwsh: ['Get-Content users.csv | Select-String dev'] },
    viewPath: '~/users.csv',
  }),
];

const TEE_ERR_PS = 'Select-String -Path app.log -Pattern ERROR | Tee-Object -FilePath errors.txt';
const TEE_WARN_PS = 'Select-String -Path app.log -Pattern WARN | Tee-Object -FilePath notes.txt -Append';
const TEE_SORT_PS = 'Get-Content names.txt | Sort-Object | Tee-Object -FilePath sorted.txt | Measure-Object';

export const TEE: Scenario[] = [
  goal({
    id: 'term-08-tee-a',
    skill: 'streams.tee',
    goal: 'Show the ERROR lines of app.log and save them in errors.txt too.',
    checks: [all(['payment gateway timeout (order 1031)'], 'the lines on screen'), fileHas('~/errors.txt', 'database connection reset', 'the lines in errors.txt')],
    mis: [m('redirect-hides', '> saves to the file but shows nothing; tee does both.', holds(fileHas('~/errors.txt', 'database connection reset', 'saved')))],
    traps: [trap(P, ['grep ERROR app.log > errors.txt'], 'redirect-hides'), trap(C, ['findstr "ERROR" app.log > errors.txt'], 'redirect-hides'), trap(W, ['Select-String -Path app.log -Pattern ERROR > errors.txt'], 'redirect-hides')],
    concept: 'tee splits a stream: one copy to a file, one copy onward.',
    partial: { bash: '| tee FILE', cmd: 'From cmd, ask PowerShell: | Tee-Object FILE', pwsh: '| Tee-Object -FilePath FILE' },
    worked: { bash: 'grep ERROR app.log | tee errors.txt', cmd: ps(TEE_ERR_PS), pwsh: TEE_ERR_PS },
    solution: { bash: ['grep ERROR app.log | tee errors.txt'], cmd: [ps(TEE_ERR_PS)], pwsh: [TEE_ERR_PS] },
    view: 'tree',
  }),
  goal({
    id: 'term-08-tee-b',
    skill: 'streams.tee',
    goal: 'Show the WARN lines of app.log and append them to notes.txt too.',
    checks: [all(['disk usage at 81%'], 'the lines on screen'), fileHas('~/notes.txt', 'Meeting notes', 'notes.txt kept its line'), fileHas('~/notes.txt', 'disk usage at 81%', 'the lines were added')],
    mis: [m('tee-overwrites', 'Without -a (-Append), tee replaced notes.txt; -a adds to the end.', holds(lacks('~/notes.txt', 'Meeting notes', 'old line gone')), undefined, true)],
    traps: [trap(P, ['grep WARN app.log | tee notes.txt'], 'tee-overwrites'), trap(W, ['Select-String -Path app.log -Pattern WARN | Tee-Object -FilePath notes.txt'], 'tee-overwrites')],
    concept: 'tee can append like >>.',
    partial: { bash: 'tee -a', cmd: 'From cmd, ask PowerShell: Tee-Object -Append', pwsh: 'Tee-Object -Append' },
    worked: { bash: 'grep WARN app.log | tee -a notes.txt', cmd: ps(TEE_WARN_PS), pwsh: TEE_WARN_PS },
    solution: { bash: ['grep WARN app.log | tee -a notes.txt'], cmd: [ps(TEE_WARN_PS)], pwsh: [TEE_WARN_PS] },
    viewPath: '~/notes.txt',
  }),
  goal({
    id: 'term-08-tee-c',
    skill: 'streams.tee',
    goal: 'Save the sorted names in sorted.txt and count them on screen.',
    checks: [fileIs('~/sorted.txt', SORTED_NAMES, 'sorted.txt holds the sorted names'), num(6, 'printed 6')],
    mis: [m('redirect-ends-pipe', '> sent everything to sorted.txt, so nothing reached the counter; tee passes it on.', holds(num(0, '0')))],
    traps: [trap(P, ['sort names.txt > sorted.txt | wc -l'], 'redirect-ends-pipe'), trap(W, ['Get-Content names.txt | Sort-Object > sorted.txt | Measure-Object'], 'redirect-ends-pipe')],
    concept: 'tee sits in the middle of a pipeline and keeps the data flowing.',
    partial: { bash: 'sort | tee FILE | wc -l', cmd: 'From cmd, ask PowerShell: Tee-Object then Measure-Object.', pwsh: 'Sort-Object | Tee-Object -FilePath FILE | Measure-Object' },
    worked: { bash: 'sort names.txt | tee sorted.txt | wc -l', cmd: ps(TEE_SORT_PS), pwsh: TEE_SORT_PS },
    solution: { bash: ['sort names.txt | tee sorted.txt | wc -l'], cmd: [ps(TEE_SORT_PS)], pwsh: [TEE_SORT_PS] },
    view: 'tree',
  }),
];

const CLEANUP_PS = 'Get-Content cleanup.txt | ForEach-Object { Remove-Item $_ }';
const DIRS_PS = 'Get-Content dirs.txt | ForEach-Object { New-Item -ItemType Directory $_ }';

export const XARGS: Scenario[] = [
  goal({
    id: 'term-08-xargs-a',
    skill: 'streams.xargs',
    goal: 'Delete the files listed in cleanup.txt. Keep tmp/keep.txt.',
    checks: [absent('~/tmp/cache-1.tmp', 'cache-1.tmp deleted'), absent('~/tmp/cache-2.tmp', 'cache-2.tmp deleted'), absent('~/tmp/my notes.tmp', 'my notes.tmp deleted'), exists('~/tmp/keep.txt', 'keep.txt kept')],
    mis: [m('xargs-splits-spaces', 'xargs splits on spaces, so my notes.tmp became two names; separate the names with NUL characters (-0).', holds(exists('~/tmp/my notes.tmp', 'still there')))],
    traps: [trap(P, ['cat cleanup.txt | xargs rm'], 'xargs-splits-spaces')],
    concept: 'xargs turns lines of input into arguments of another command.',
    partial: { bash: "tr '\\n' '\\0' makes NUL-separated names for xargs -0.", cmd: 'From cmd, ask PowerShell: ForEach-Object { Remove-Item $_ }.', pwsh: 'ForEach-Object runs a command once per line.' },
    worked: { bash: "tr '\\n' '\\0' < cleanup.txt | xargs -0 rm", cmd: ps(CLEANUP_PS), pwsh: CLEANUP_PS },
    solution: { bash: ["tr '\\n' '\\0' < cleanup.txt | xargs -0 rm"], cmd: [ps(CLEANUP_PS)], pwsh: [CLEANUP_PS] },
    view: 'tree',
  }),
  goal({
    id: 'term-08-xargs-b',
    skill: 'streams.xargs',
    goal: 'Count the lines of each file under src that contains TODO.',
    profiles: P,
    checks: [all(['src/app.js', 'src/lib/api.js', 'total'], 'a line count for each file')],
    mis: [m('counted-names', 'wc counted the lines of the list itself; xargs passes the names as arguments so wc opens each file.', { all: [cmdRan('grep'), cmdRan('wc')] }, P)],
    traps: [trap(P, ['grep -rl TODO src | wc -l'], 'counted-names')],
    concept: 'Some commands want file names as arguments, not text on standard input.',
    partial: 'grep -rl … | xargs wc -l',
    worked: { bash: 'grep -rl TODO src | xargs wc -l', cmd: 'This task is for bash and zsh.', pwsh: 'This task is for bash and zsh.' },
    solution: { bash: ['grep -rl TODO src | xargs wc -l'] },
    view: 'tree',
  }),
  goal({
    id: 'term-08-xargs-c',
    skill: 'streams.xargs',
    goal: 'Create the folders listed in dirs.txt.',
    checks: [exists('~/logs', 'logs exists', 'dir'), exists('~/reports', 'reports exists', 'dir'), exists('~/archive', 'archive exists', 'dir')],
    mis: [m('stdin-not-args', 'mkdir does not read names from standard input; xargs turns the lines into arguments.', cmdRan('mkdir'), P)],
    traps: [trap(P, ['mkdir < dirs.txt'], 'stdin-not-args')],
    concept: 'xargs builds one command line from many input lines.',
    partial: { bash: 'xargs mkdir < dirs.txt', cmd: 'From cmd, ask PowerShell: New-Item for each line.', pwsh: 'ForEach-Object { New-Item -ItemType Directory $_ }' },
    worked: { bash: 'xargs mkdir < dirs.txt', cmd: ps(DIRS_PS), pwsh: DIRS_PS },
    solution: { bash: ['xargs mkdir < dirs.txt'], cmd: [ps(DIRS_PS)], pwsh: [DIRS_PS] },
    view: 'tree',
  }),
];

XARGS.push(
  goal({
    id: 'term-08-xargs-d',
    skill: 'streams.xargs',
    goal: 'Copy every file listed in backup.txt into the tmp folder.',
    checks: [exists('~/tmp/site.conf', 'site.conf copied', 'file'), exists('~/tmp/users.csv', 'users.csv copied', 'file')],
    mis: [m('copied-the-list', 'That copied the list itself; each name in it must become an argument of the copy.', holds(exists('~/tmp/backup.txt', 'list copied')))],
    traps: [trap(P, ['cp backup.txt tmp'], 'copied-the-list'), trap(C, ['copy backup.txt tmp'], 'copied-the-list'), trap(W, ['Copy-Item backup.txt tmp'], 'copied-the-list')],
    concept: 'A list of names becomes one command per name.',
    partial: { bash: 'xargs -I{} cp {} tmp runs cp once per line, with {} replaced by the name.', cmd: 'From cmd, ask PowerShell: ForEach-Object { Copy-Item $_ tmp }.', pwsh: 'ForEach-Object { Copy-Item $_ tmp }' },
    worked: { bash: 'xargs -I{} cp {} tmp < backup.txt', cmd: ps('Get-Content backup.txt | ForEach-Object { Copy-Item $_ tmp }'), pwsh: 'Get-Content backup.txt | ForEach-Object { Copy-Item $_ tmp }' },
    solution: { bash: ['xargs -I{} cp {} tmp < backup.txt'], cmd: [ps('Get-Content backup.txt | ForEach-Object { Copy-Item $_ tmp }')], pwsh: ['Get-Content backup.txt | ForEach-Object { Copy-Item $_ tmp }'] },
    view: 'tree',
  }),
);

const STATUS_OF_LAST = m('status-of-last-command', 'The status belongs to the last command that ran; check it right after the search.', holds(exact(['0'], '0')), P);

export const EXIT_STATUS: Scenario[] = [
  goal({
    id: 'term-08-exit-status-a',
    skill: 'streams.exit-status',
    goal: 'Check quietly if app.log contains CRITICAL, then show the result.',
    checks: [exact(['1'], 'printed status 1 (not found)', { only: ['linux-bash', 'macos-zsh', 'windows-cmd'] }), exact(['False'], 'printed False', { only: W })],
    mis: [STATUS_OF_LAST, m('no-output-is-not-false', 'With no match, Select-String prints nothing; -Quiet answers True or False.', cmdRan('Select-String', { withoutFlag: '-Quiet' }), W)],
    traps: [trap(P, ['grep -q CRITICAL app.log', 'echo checking', 'echo $?'], 'status-of-last-command'), trap(W, ['Select-String -Path app.log -Pattern CRITICAL'], 'no-output-is-not-false')],
    concept: 'Every command ends with a status: 0 means success, anything else a problem or "not found".',
    partial: { bash: 'grep -q, then echo $?', cmd: 'findstr, then echo %ERRORLEVEL%', pwsh: 'Select-String -Quiet prints True or False.' },
    worked: { bash: 'grep -q CRITICAL app.log, then echo $?', cmd: 'findstr "CRITICAL" app.log, then echo %ERRORLEVEL%', pwsh: 'Select-String -Path app.log -Pattern CRITICAL -Quiet' },
    solution: { bash: ['grep -q CRITICAL app.log', 'echo $?'], cmd: ['findstr "CRITICAL" app.log', 'echo %ERRORLEVEL%'], pwsh: ['Select-String -Path app.log -Pattern CRITICAL -Quiet'] },
    viewPath: '~/app.log',
  }),
  goal({
    id: 'term-08-exit-status-b',
    skill: 'streams.exit-status',
    goal: 'Search app.log for ERROR silently, then show the search status.',
    checks: [exact(['0'], 'printed status 0 (found)', { only: ['linux-bash', 'macos-zsh', 'windows-cmd'] }), exact(['True'], 'printed True', { only: W })],
    mis: [m('status-two-is-error', 'Status 2 means the search failed (the file is missing), not "no match" (1).', holds(exact(['2'], '2')), ['linux-bash', 'macos-zsh', 'windows-cmd'])],
    traps: [trap(P, ['grep -q ERROR nope.log', 'echo $?'], 'status-two-is-error'), trap(C, ['findstr "ERROR" nope.log', 'echo %ERRORLEVEL%'], 'status-two-is-error')],
    concept: '0 found, 1 not found, 2 trouble: grep and findstr use the same scale.',
    partial: { bash: 'grep -q ERROR app.log; echo $?', cmd: 'findstr "ERROR" app.log > nul, then echo %ERRORLEVEL%', pwsh: 'Select-String -Quiet' },
    worked: { bash: 'grep -q ERROR app.log, then echo $?', cmd: 'findstr "ERROR" app.log > nul, then echo %ERRORLEVEL%', pwsh: 'Select-String -Path app.log -Pattern ERROR -Quiet' },
    solution: { bash: ['grep -q ERROR app.log', 'echo $?'], cmd: ['findstr "ERROR" app.log > nul', 'echo %ERRORLEVEL%'], pwsh: ['Select-String -Path app.log -Pattern ERROR -Quiet'] },
    viewPath: '~/app.log',
  }),
  goal({
    id: 'term-08-exit-status-c',
    skill: 'streams.exit-status',
    goal: 'Try to show nope.log, then show whether that worked.',
    checks: [exact(['1'], 'printed status 1', { only: ['linux-bash', 'macos-zsh', 'windows-cmd'] }), exact(['False'], 'printed False', { only: W })],
    mis: [STATUS_OF_LAST],
    traps: [trap(P, ['cat nope.log', 'pwd', 'echo $?'], 'status-of-last-command')],
    concept: 'A failed command leaves a non-zero status for the next line to read.',
    partial: { bash: 'echo $? right after the command', cmd: 'echo %ERRORLEVEL% right after the command', pwsh: '$? is True or False for the last command.' },
    worked: { bash: 'cat nope.log, then echo $?', cmd: 'type nope.log, then echo %ERRORLEVEL%', pwsh: 'Get-Content nope.log, then $?' },
    solution: { bash: ['cat nope.log', 'echo $?'], cmd: ['type nope.log', 'echo %ERRORLEVEL%'], pwsh: ['Get-Content nope.log', '$?'] },
  }),
];

const AND_VS_OR = (op: '&&' | '||') => m('and-vs-or', '&& runs the next command only on success; || runs it when the first one failed.', holds(chained(op, op)));
const SORT_SHOW_PS = 'Get-Content names.txt | Sort-Object | Set-Content sorted.txt && Get-Content sorted.txt';

export const CHAIN: Scenario[] = [
  goal({
    id: 'term-08-chain-a',
    skill: 'streams.chain',
    goal: "In one line: show nope.log, or print 'missing' if that fails.",
    checks: [all(['missing'], "printed 'missing'"), chained('||', 'chained with ||')],
    mis: [AND_VS_OR('&&')],
    traps: [trap(P, ['cat nope.log && echo missing'], 'and-vs-or'), trap(C, ['type nope.log && echo missing'], 'and-vs-or'), trap(W, ['Get-Content nope.log && Write-Output missing'], 'and-vs-or')],
    concept: '|| is the "otherwise" between two commands.',
    partial: 'FIRST || SECOND runs SECOND only when FIRST fails.',
    worked: { bash: 'cat nope.log || echo missing', cmd: 'type nope.log || echo missing', pwsh: 'Get-Content nope.log || Write-Output missing' },
    solution: { bash: ['cat nope.log || echo missing'], cmd: ['type nope.log || echo missing'], pwsh: ['Get-Content nope.log || Write-Output missing'] },
  }),
  goal({
    id: 'term-08-chain-b',
    skill: 'streams.chain',
    goal: "In one line: print 'has errors' only if app.log contains ERROR.",
    profiles: ['linux-bash', 'macos-zsh', 'windows-cmd'],
    checks: [all(['has errors'], "printed 'has errors'", ['database']), chained('&&', 'chained with &&')],
    mis: [AND_VS_OR('||')],
    traps: [trap(P, ["grep -q ERROR app.log || echo 'has errors'"], 'and-vs-or'), trap(C, ['findstr "ERROR" app.log > nul || echo has errors'], 'and-vs-or')],
    concept: '&& is the "and then, if that worked" between two commands.',
    partial: 'A quiet search, then && and the message.',
    worked: { bash: "grep -q ERROR app.log && echo 'has errors'", cmd: 'findstr "ERROR" app.log > nul && echo has errors', pwsh: 'Select-String succeeds even with no match, so && cannot test it.' },
    solution: { bash: ["grep -q ERROR app.log && echo 'has errors'"], cmd: ['findstr "ERROR" app.log > nul && echo has errors'] },
    viewPath: '~/app.log',
  }),
  goal({
    id: 'term-08-chain-c',
    skill: 'streams.chain',
    goal: 'In one line: sort names.txt into sorted.txt, then show it if it worked.',
    checks: [fileIs('~/sorted.txt', SORTED_NAMES, 'sorted.txt holds the sorted names'), all(['alfa', 'zulu'], 'sorted.txt shown'), chained('&&', 'chained with &&')],
    mis: [AND_VS_OR('||')],
    traps: [trap(P, ['sort names.txt > sorted.txt || cat sorted.txt'], 'and-vs-or'), trap(C, ['sort names.txt > sorted.txt || type sorted.txt'], 'and-vs-or'), trap(W, ['Get-Content names.txt | Sort-Object | Set-Content sorted.txt || Get-Content sorted.txt'], 'and-vs-or')],
    concept: '&& makes the second step depend on the first.',
    partial: 'FIRST && SECOND',
    worked: { bash: 'sort names.txt > sorted.txt && cat sorted.txt', cmd: 'sort names.txt > sorted.txt && type sorted.txt', pwsh: SORT_SHOW_PS },
    solution: { bash: ['sort names.txt > sorted.txt && cat sorted.txt'], cmd: ['sort names.txt > sorted.txt && type sorted.txt'], pwsh: [SORT_SHOW_PS] },
    view: 'tree',
  }),
];

CHAIN.push(
  goal({
    id: 'term-08-chain-d',
    skill: 'streams.chain',
    goal: 'In one line: create the folder build, then enter it if that worked.',
    checks: [{ kind: 'cwdIs', path: '~/build', label: 'you are inside build' }, chained('&&', 'chained with &&')],
    mis: [AND_VS_OR('||')],
    traps: [trap(P, ['mkdir build || cd build'], 'and-vs-or'), trap(C, ['mkdir build || cd build'], 'and-vs-or'), trap(W, ['New-Item -ItemType Directory build || Set-Location build'], 'and-vs-or')],
    concept: '&& stops the line as soon as a step fails.',
    partial: 'FIRST && SECOND',
    worked: { bash: 'mkdir build && cd build', cmd: 'mkdir build && cd build', pwsh: 'New-Item -ItemType Directory build && Set-Location build' },
    solution: { bash: ['mkdir build && cd build'], cmd: ['mkdir build && cd build'], pwsh: ['New-Item -ItemType Directory build && Set-Location build'] },
    view: 'tree',
  }),
);

// Variants that use the exact lines of the reference answers (skill cards).
REDIRECT.push(
  goal({
    id: 'term-08-redirect-d',
    skill: 'streams.redirect',
    goal: 'Save the long listing of this folder into listing.txt.',
    profiles: P,
    checks: [fileHas('~/listing.txt', 'app.log', 'listing.txt lists app.log'), fileHas('~/listing.txt', 'rw-', 'with the permissions')],
    mis: [m('pipe-not-redirect', '| sends output to a command; > sends it to a file.', { errorCode: 'command-not-found' })],
    traps: [trap(P, ['ls -l | listing.txt'], 'pipe-not-redirect')],
    concept: '> creates the file (or empties it) and fills it with the output.',
    partial: 'ls -l, then > listing.txt.',
    worked: { bash: 'ls -l > listing.txt', cmd: 'dir > listing.txt', pwsh: 'Get-ChildItem > listing.txt' },
    solution: { bash: ['ls -l > listing.txt'] },
    view: 'tree',
  }),
);

APPEND.push(
  goal({
    id: 'term-08-append-d',
    skill: 'streams.append',
    goal: 'Add the current date and time to the end of run.log.',
    profiles: ['linux-bash', 'macos-zsh', 'windows-pwsh'],
    checks: [fileHas('~/run.log', '2025', 'run.log holds the date'), ran(['date', 'Get-Date'], 'the date command ran')],
    mis: [m('printed-not-saved', 'The date went to the screen; >> run.log adds it to the file.', { all: [{ any: [cmdRan('date'), cmdRan('Get-Date')] }, holds(absent('~/run.log', 'no run.log'))] })],
    traps: [trap(P, ['date'], 'printed-not-saved'), trap(W, ['Get-Date'], 'printed-not-saved')],
    concept: '>> adds what a command prints to the end of a file.',
    partial: { bash: 'date >> run.log', cmd: 'echo %DATE% %TIME%>> run.log', pwsh: 'Get-Date >> run.log' },
    worked: { bash: 'date >> run.log', cmd: 'echo %DATE% %TIME%>> run.log', pwsh: 'Get-Date >> run.log' },
    solution: { bash: ['date >> run.log'], pwsh: ['Get-Date >> run.log'] },
    viewPath: '~/run.log',
  }),
);

STDERR.push(
  goal({
    id: 'term-08-stderr-e',
    skill: 'streams.stderr',
    goal: 'List everything under C:\\ into found.txt, errors included.',
    profiles: W,
    checks: [fileHas('~/found.txt', 'Users', 'the listing is in found.txt'), redirected('stderr', 'the errors were redirected too')],
    mis: [m('errors-left-out', '> alone saves only the success stream; 2>&1 joins the errors to it first.', { all: [cmdRan('Get-ChildItem'), holds(exists('~/found.txt', 'found.txt'))] })],
    traps: [trap(W, ['Get-ChildItem C:\\ -Recurse > found.txt'], 'errors-left-out')],
    concept: 'PowerShell numbers its streams too: 2 is the error stream, 2>&1 merges it into the output.',
    partial: '2>&1, then > found.txt.',
    worked: { bash: 'This task is for PowerShell.', cmd: 'This task is for PowerShell.', pwsh: 'Get-ChildItem C:\\ -Recurse 2>&1 > found.txt' },
    solution: { pwsh: ['Get-ChildItem C:\\ -Recurse 2>&1 > found.txt'] },
    view: 'tree',
  }),
);

const DEPLOY_TEE_CMD = ps('.\\deploy.cmd | Tee-Object deploy.log');

TEE.push(
  goal({
    id: 'term-08-tee-d',
    skill: 'streams.tee',
    fixture: 'shell-build',
    start: '~/build',
    goal: 'Run the deploy script, showing its messages and saving deploy.log.',
    checks: [all(['Deployed 3 files.'], 'the messages on screen'), fileHas('~/build/deploy.log', 'Deployed 3 files.', 'the messages in deploy.log'), fileHas('~/build/deploy.log', 'warning: cache not warmed', 'the warning (stderr) is in deploy.log too', P)],
    mis: [m('stderr-skips-tee', 'The warning goes to stderr, which the pipe does not carry: add 2>&1 before |.', holds(lacks('~/build/deploy.log', 'warning', 'no warning in the log')), P)],
    traps: [trap(P, ['./deploy.sh | tee deploy.log'], 'stderr-skips-tee')],
    concept: 'tee keeps a copy of a long run while you watch it.',
    partial: { bash: '2>&1 | tee deploy.log', cmd: 'From cmd, ask PowerShell: | Tee-Object deploy.log', pwsh: '| Tee-Object -FilePath deploy.log' },
    worked: { bash: './deploy.sh 2>&1 | tee deploy.log', cmd: DEPLOY_TEE_CMD, pwsh: '.\\deploy.ps1 | Tee-Object -FilePath deploy.log' },
    solution: { bash: ['./deploy.sh 2>&1 | tee deploy.log'], cmd: [DEPLOY_TEE_CMD], pwsh: ['.\\deploy.ps1 | Tee-Object -FilePath deploy.log'] },
    view: 'tree',
  }),
);

CHAIN.push(
  goal({
    id: 'term-08-chain-e',
    skill: 'streams.chain',
    fixture: 'shell-build',
    start: '~/build',
    goal: 'In one line: build the program and, only if the build worked, run it.',
    checks: [all(['Hello from app 1.0'], 'the program ran'), chained('&&', 'chained with &&')],
    mis: [AND_VS_OR('||')],
    traps: [trap(P, ['make || ./app'], 'and-vs-or')],
    concept: '&& runs the program only when the build succeeded.',
    partial: { bash: 'make && ./app', cmd: 'msbuild && app.exe', pwsh: 'dotnet build && .\\app.exe' },
    worked: { bash: 'make && ./app || echo "build failed"', cmd: 'msbuild && app.exe', pwsh: 'dotnet build && .\\app.exe' },
    solution: { bash: ['make && ./app || echo "build failed"'], cmd: ['msbuild && app.exe'], pwsh: ['dotnet build && .\\app.exe'] },
    view: 'tree',
  }),
);

PIPE.push(
  goal({
    id: 'term-08-pipe-e',
    skill: 'streams.pipe',
    goal: 'Show only the nginx lines of the process list.',
    profiles: P,
    checks: [piped(), all(['nginx: master process'], 'the nginx processes', ['cron'])],
    concept: 'A pipe hands one command\'s output to a filter.',
    partial: 'ps aux lists every process; grep keeps the matching lines.',
    worked: { bash: 'ps aux | grep nginx', cmd: 'tasklist | find "nginx"', pwsh: 'Get-Process | Where-Object Name -like "*nginx*"' },
    solution: { bash: ['ps aux | grep nginx'] },
    view: 'processes',
  }),
  goal({
    id: 'term-08-pipe-f',
    skill: 'streams.pipe',
    goal: 'List the processes, the busiest CPU user first.',
    profiles: W,
    checks: [piped(), matches(String.raw`report-gen[\s\S]*explorer[\s\S]*sync-agent`, 'sorted by CPU, highest first')],
    mis: [m('sort-ascending', 'Sort-Object sorts from small to big; add -Descending for the busiest first.', cmdRan('Sort-Object', { withoutFlag: '-Descending' }), W)],
    traps: [trap(W, ['Get-Process | Sort-Object CPU'], 'sort-ascending')],
    concept: 'Each stage of a pipeline works on what the previous stage produced.',
    partial: 'Pipe Get-Process into Sort-Object CPU -Descending.',
    worked: { bash: 'ps aux --sort=-%cpu', cmd: 'tasklist', pwsh: 'Get-Process | Sort-Object CPU -Descending' },
    solution: { pwsh: ['Get-Process | Sort-Object CPU -Descending'] },
    view: 'processes',
  }),
  goal({
    id: 'term-08-pipe-g',
    skill: 'streams.pipe',
    goal: "Show only Notepad's line of the task list.",
    profiles: C,
    fixture: 'system-procs-win',
    checks: [piped(), all(['notepad.exe'], 'the Notepad line', ['explorer.exe'])],
    concept: 'A pipe hands one command\'s output to a filter.',
    partial: 'tasklist | find "TEXT" keeps the matching lines.',
    worked: { bash: 'ps aux | grep notepad', cmd: 'tasklist | find "notepad"', pwsh: 'Get-Process notepad' },
    solution: { cmd: ['tasklist | find "notepad"'] },
    view: 'processes',
  }),
);

REDIRECT.push(
  goal({
    id: 'term-08-redirect-e',
    skill: 'streams.redirect',
    goal: 'Save the listing of your home folder into listing.txt.',
    profiles: WIN,
    checks: [fileHas('~/listing.txt', 'names.txt', 'listing.txt lists names.txt')],
    mis: [m('pipe-not-redirect', '| sends output to a command; > sends it to a file.', { errorCode: 'command-not-found' })],
    traps: [trap(C, ['dir | listing.txt'], 'pipe-not-redirect')],
    concept: '> sends what a command prints into a file instead of the screen.',
    partial: 'Add > listing.txt after the listing command.',
    worked: { bash: 'ls > listing.txt', cmd: 'dir > listing.txt', pwsh: 'Get-ChildItem > listing.txt' },
    solution: { cmd: ['dir > listing.txt'], pwsh: ['Get-ChildItem > listing.txt'] },
  }),
);

APPEND.push(
  goal({
    id: 'term-08-append-e',
    skill: 'streams.append',
    goal: "Add today's date to the end of run.log.",
    profiles: C,
    checks: [fileHas('~/run.log', '06/15/2025', 'run.log holds the date')],
    mis: [m('date-is-a-command', 'date alone asks for a new date; %DATE% is the variable that holds today.', { eventSeen: 'question' }, C)],
    concept: '>> adds to the end of a file instead of replacing it.',
    partial: 'echo %DATE% prints today; >> run.log appends it.',
    worked: { bash: 'date >> run.log', cmd: 'echo %DATE% >> run.log', pwsh: 'Get-Date >> run.log' },
    solution: { cmd: ['echo %DATE% >> run.log'] },
  }),
);

STDERR.push(
  goal({
    id: 'term-08-stderr-f',
    skill: 'streams.stderr',
    goal: 'Find app.conf anywhere; save the results and errors in found.txt.',
    profiles: P,
    fixture: 'text-find-root',
    checks: [fileHas('~/found.txt', '/opt/app/app.conf', 'the match is in found.txt'), fileHas('~/found.txt', 'Permission denied', 'the errors are in found.txt')],
    mis: [m('error-not-captured', 'The errors still went to the screen: add 2>&1 after > found.txt.', holds(lacks('~/found.txt', 'Permission denied', 'no error in file')))],
    traps: [trap(P, ['find / -name app.conf > found.txt'], 'error-not-captured')],
    concept: '2>&1 sends the error stream where the output already goes.',
    partial: 'find / -name NAME > FILE 2>&1',
    worked: { bash: 'find / -name app.conf > found.txt 2>&1', cmd: 'dir /s app.conf > found.txt 2>&1', pwsh: 'Get-ChildItem / -Recurse -Filter app.conf *> found.txt' },
    solution: { bash: ['find / -name app.conf > found.txt 2>&1'] },
  }),
  goal({
    id: 'term-08-stderr-g',
    skill: 'streams.stderr',
    goal: 'List C:\\missing, saving the output and the error in out.txt.',
    profiles: C,
    checks: [fileHas('~/out.txt', 'File Not Found', 'the error is in out.txt'), fileHas('~/out.txt', 'Directory of', 'the output is in out.txt')],
    mis: [m('error-not-captured', 'File Not Found still went to the screen: add 2>&1 after > out.txt.', holds(lacks('~/out.txt', 'File Not Found', 'no error in file')))],
    traps: [trap(C, ['dir C:\\missing > out.txt'], 'error-not-captured')],
    concept: '2>&1 sends the error stream where the output already goes.',
    partial: 'dir PATH > FILE 2>&1',
    worked: { bash: 'ls /missing > out.txt 2>&1', cmd: 'dir C:\\missing > out.txt 2>&1', pwsh: 'Get-ChildItem C:\\missing *> out.txt' },
    solution: { cmd: ['dir C:\\missing > out.txt 2>&1'] },
  }),
);

EXIT_STATUS.push(
  goal({
    id: 'term-08-exit-status-d',
    skill: 'streams.exit-status',
    goal: 'Ping 192.0.2.99 once, then show the exit code ping left.',
    profiles: W,
    checks: [ran('ping', 'ping ran'), exact(['1'], 'printed exit code 1')],
    mis: [m('question-mark-is-boolean', '$? is only True or False; $LASTEXITCODE holds the number a program returned.', cmdRan('$?'), W)],
    concept: 'A program leaves an exit code: 0 for success, another number for failure.',
    partial: 'ping -n 1 sends one ping; $LASTEXITCODE shows its exit code.',
    worked: { bash: 'ping -c 1 192.0.2.99; echo $?', cmd: 'ping -n 1 192.0.2.99 & echo %ERRORLEVEL%', pwsh: '$LASTEXITCODE' },
    solution: { pwsh: ['ping -n 1 192.0.2.99', '$LASTEXITCODE'] },
  }),
);

export const STREAM_SCENARIOS: readonly Scenario[] = [...PIPE, ...REDIRECT, ...APPEND, ...STDERR, ...STDIN, ...TEE, ...XARGS, ...EXIT_STATUS, ...CHAIN];
