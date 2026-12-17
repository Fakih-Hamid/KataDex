/** Text family scenarios, module 11: recursive, inverted and regular-expression searches. */
import type { Scenario } from '../types.ts';
import { B, C, P, W, Z, all, cmdRan, goal, holds, lines, m, num, trap } from './build.ts';

export const RECURSIVE: Scenario[] = [
  goal({
    id: 'term-11-recursive-a',
    skill: 'search.recursive',
    goal: 'Find every TODO under src, with file names and line numbers.',
    checks: [all(['app.js:3:', 'api.js:2:', 'README.md:2:'], 'every TODO with its file and line number')],
    mis: [
      m('grep-dir-without-r', 'Without -r, grep does not go into folders, so src/lib was skipped.', { all: [cmdRan('grep', { withoutFlag: '-r' }), cmdRan('grep', { withoutFlag: '-R' })] }, P),
      m('findstr-no-s', 'Without /s, findstr only searches one folder.', cmdRan('findstr', { withoutFlag: '/s' }), C),
      m('select-string-not-recursive', 'Select-String -Path src\\* reads only that folder; pipe Get-ChildItem -Recurse into it.', cmdRan('Select-String', { withFlag: '-Path' }), W),
    ],
    traps: [trap(P, ['grep -n TODO src/*'], 'grep-dir-without-r'), trap(C, ['findstr /n "TODO" src\\*.*'], 'findstr-no-s'), trap(W, ['Select-String -Path src\\* -Pattern TODO'], 'select-string-not-recursive')],
    concept: 'A recursive search also opens every subfolder.',
    partial: { bash: 'grep -r searches folders; -n adds line numbers.', cmd: 'findstr /s searches subfolders; /n adds line numbers.', pwsh: 'Get-ChildItem -Recurse -File lists the files; pipe them into Select-String.' },
    worked: { bash: 'grep -rn TODO src/', cmd: 'findstr /s /n "TODO" *.*', pwsh: 'Get-ChildItem src -Recurse -File | Select-String -Pattern TODO' },
    solution: { bash: ['grep -rn TODO src/'], cmd: ['findstr /s /n "TODO" *.*'], pwsh: ['Get-ChildItem src -Recurse -File | Select-String -Pattern TODO'] },
    view: 'tree',
  }),
  goal({
    id: 'term-11-recursive-b',
    skill: 'search.recursive',
    goal: 'List the names of the files under src that contain TODO.',
    checks: [all(['app.js', 'api.js', 'README.md'], 'each file name once, no lines', ['TODO'])],
    mis: [
      m('printed-lines-not-names', 'Without -l, grep prints every matching line; -l prints each file name once.', cmdRan('grep', { withoutFlag: '-l' }), P),
      m('printed-lines-not-names', 'Without /m, findstr prints every matching line; /m prints each file name once.', cmdRan('findstr', { withoutFlag: '/m' }), C),
      m('printed-lines-not-names', 'Select-String prints matching lines; keep only the Filename property.', cmdRan('Select-String'), W),
    ],
    traps: [trap(P, ['grep -rn TODO src/'], 'printed-lines-not-names'), trap(C, ['findstr /s /n "TODO" *.*'], 'printed-lines-not-names'), trap(W, ['Get-ChildItem src -Recurse -File | Select-String -Pattern TODO'], 'printed-lines-not-names')],
    concept: 'Sometimes you only need to know which files match.',
    partial: { bash: 'grep -rl', cmd: 'findstr /s /m', pwsh: 'Select-Object -ExpandProperty Filename after Select-String.' },
    worked: { bash: 'grep -rl TODO src/', cmd: 'findstr /s /m "TODO" *.*', pwsh: 'Get-ChildItem src -Recurse -File | Select-String -Pattern TODO -List | Select-Object -ExpandProperty Filename' },
    solution: { bash: ['grep -rl TODO src/'], cmd: ['findstr /s /m "TODO" *.*'], pwsh: ['Get-ChildItem src -Recurse -File | Select-String -Pattern TODO -List | Select-Object -ExpandProperty Filename'] },
    view: 'tree',
  }),
  goal({
    id: 'term-11-recursive-c',
    skill: 'search.recursive',
    goal: 'Search only the .js files under src for TODO (leave README.md out).',
    checks: [all(['app.js', 'api.js'], 'TODO lines from the .js files only', ['README'])],
    mis: [m('searched-every-file', 'That also searched README.md; limit the search to *.js files.', holds(all(['README'], 'README searched')))],
    traps: [trap(P, ['grep -rn TODO src/'], 'searched-every-file'), trap(C, ['findstr /s /n "TODO" *.*'], 'searched-every-file'), trap(W, ['Get-ChildItem src -Recurse -File | Select-String -Pattern TODO'], 'searched-every-file')],
    concept: 'A file-name pattern narrows a recursive search.',
    partial: { bash: 'grep --include="*.js" keeps only matching names.', cmd: 'Give findstr the pattern *.js instead of *.*.', pwsh: 'Get-ChildItem -Filter *.js' },
    worked: { bash: 'grep -rn --include="*.js" TODO src/', cmd: 'findstr /s /n "TODO" *.js', pwsh: 'Get-ChildItem src -Recurse -Filter *.js | Select-String -Pattern TODO' },
    solution: { bash: ['grep -rn --include="*.js" TODO src/'], cmd: ['findstr /s /n "TODO" *.js'], pwsh: ['Get-ChildItem src -Recurse -Filter *.js | Select-String -Pattern TODO'] },
    view: 'tree',
  }),
];

const FORGOT_INVERT = [
  m('forgot-invert', 'That kept the matching lines instead of removing them; -v inverts the match.', cmdRan('grep', { withoutFlag: '-v' }), P),
  m('forgot-invert', 'That kept the matching lines instead of removing them; /v inverts the match.', cmdRan('findstr', { withoutFlag: '/v' }), C),
  m('forgot-invert', 'That kept the matching lines instead of removing them; -NotMatch inverts the match.', cmdRan('Select-String', { withoutFlag: '-NotMatch' }), W),
];

export const INVERT: Scenario[] = [
  goal({
    id: 'term-11-invert-a',
    skill: 'search.invert',
    goal: 'Show app.log without its DEBUG lines.',
    checks: [lines('~/app.log', { grep: 'DEBUG', invert: true, suffix: true }, 'every line except DEBUG')],
    mis: FORGOT_INVERT,
    traps: [trap(P, ['grep DEBUG app.log'], 'forgot-invert'), trap(C, ['findstr "DEBUG" app.log'], 'forgot-invert'), trap(W, ['Select-String -Path app.log -Pattern DEBUG'], 'forgot-invert')],
    concept: 'An inverted search keeps the lines that do not match.',
    partial: { bash: 'grep -v', cmd: 'findstr /v', pwsh: 'Select-String -NotMatch' },
    worked: { bash: 'grep -v DEBUG app.log', cmd: 'findstr /v "DEBUG" app.log', pwsh: 'Select-String -Path app.log -Pattern DEBUG -NotMatch' },
    solution: { bash: ['grep -v DEBUG app.log'], cmd: ['findstr /v "DEBUG" app.log'], pwsh: ['Select-String -Path app.log -Pattern DEBUG -NotMatch'] },
    viewPath: '~/app.log',
  }),
  goal({
    id: 'term-11-invert-b',
    skill: 'search.invert',
    goal: 'Count the lines of app.log that are not DEBUG.',
    checks: [num(28, 'printed 28')],
    mis: [m('counted-matches', 'That counted the DEBUG lines; invert the match first.', holds(num(12, 'printed 12')))],
    traps: [trap(P, ['grep -c DEBUG app.log'], 'counted-matches'), trap(C, ['find /c "DEBUG" app.log'], 'counted-matches'), trap(W, ['Select-String -Path app.log -Pattern DEBUG | Measure-Object'], 'counted-matches')],
    concept: 'Invert and count combine: count the lines that do not match.',
    partial: { bash: 'grep -vc', cmd: 'find /v /c', pwsh: 'Select-String -NotMatch, then Measure-Object.' },
    worked: { bash: 'grep -vc DEBUG app.log', cmd: 'find /v /c "DEBUG" app.log', pwsh: 'Select-String -Path app.log -Pattern DEBUG -NotMatch | Measure-Object' },
    solution: { bash: ['grep -vc DEBUG app.log'], cmd: ['find /v /c "DEBUG" app.log'], pwsh: ['Select-String -Path app.log -Pattern DEBUG -NotMatch | Measure-Object'] },
    viewPath: '~/app.log',
  }),
  goal({
    id: 'term-11-invert-c',
    skill: 'search.invert',
    goal: 'Show site.conf without its comment lines (they start with #).',
    checks: [lines('~/site.conf', { grep: '^#', invert: true, suffix: true }, 'every line except comments')],
    mis: [
      m('hash-starts-comment', "Unquoted, # starts a shell comment, so grep never saw it; quote it: '^#'.", { all: [cmdRan('grep'), { errorCode: 'usage' }] }, B),
      ...FORGOT_INVERT,
    ],
    traps: [trap(B, ['grep -v # site.conf'], 'hash-starts-comment'), trap(Z, ["grep '^#' site.conf"], 'forgot-invert'), trap(C, ['findstr /b "#" site.conf'], 'forgot-invert'), trap(W, ["Select-String -Path site.conf -Pattern '^#'"], 'forgot-invert')],
    concept: 'Config files mark comments with a leading #; invert a search anchored at the start of the line.',
    partial: { bash: "grep -v '^#' (quote the pattern).", cmd: 'findstr /v /b "#": /b matches at the beginning of a line.', pwsh: "Select-String -Pattern '^#' -NotMatch" },
    worked: { bash: "grep -v '^#' site.conf", cmd: 'findstr /v /b "#" site.conf', pwsh: "Select-String -Path site.conf -Pattern '^#' -NotMatch" },
    solution: { bash: ["grep -v '^#' site.conf"], cmd: ['findstr /v /b "#" site.conf'], pwsh: ["Select-String -Path site.conf -Pattern '^#' -NotMatch"] },
    viewPath: '~/site.conf',
  }),
];

const UNQUOTED_PIPE = m('unquoted-pipe', 'Unquoted, | became a pipe to another command; quote the pattern.', { errorCode: 'command-not-found' });

export const REGEX: Scenario[] = [
  goal({
    id: 'term-11-regex-a',
    skill: 'search.regex',
    goal: 'Show the ERROR and WARN lines of app.log with line numbers.',
    checks: [lines('~/app.log', { grep: 'ERROR|WARN', numbered: true }, 'ERROR and WARN lines, numbered')],
    mis: [
      m('bre-alternation', 'Basic grep treats | as a normal character; -E turns on alternatives like ERROR|WARN.', cmdRan('grep', { withoutFlag: '-E' }), P),
      UNQUOTED_PIPE,
      m('findstr-c-literal', '/C: searches the whole text literally; without /C:, findstr treats spaces as OR.', { errorCode: 'no-match' }, C),
    ],
    traps: [trap(P, ["grep -n 'ERROR|WARN' app.log"], 'bre-alternation'), trap(W, ['Select-String -Path app.log -Pattern ERROR|WARN'], 'unquoted-pipe'), trap(C, ['findstr /n /c:"ERROR WARN" app.log'], 'findstr-c-literal')],
    concept: 'A regular expression can match one word or another in a single search.',
    partial: { bash: "grep -E 'A|B' (extended regex); -n numbers the lines.", cmd: 'findstr "A B" matches A or B; /n numbers the lines.', pwsh: "Select-String -Pattern 'A|B' (quoted)." },
    worked: { bash: "grep -En 'ERROR|WARN' app.log", cmd: 'findstr /n "ERROR WARN" app.log', pwsh: "Select-String -Path app.log -Pattern 'ERROR|WARN'" },
    solution: { bash: ["grep -En 'ERROR|WARN' app.log"], cmd: ['findstr /n "ERROR WARN" app.log'], pwsh: ["Select-String -Path app.log -Pattern 'ERROR|WARN'"] },
    viewPath: '~/app.log',
  }),
  goal({
    id: 'term-11-regex-b',
    skill: 'search.regex',
    goal: 'Show only the access.log lines whose status code is 404 or 500.',
    checks: [lines('~/access.log', { grep: ' (404|500) ', suffix: true }, 'the 404 and 500 requests')],
    mis: [UNQUOTED_PIPE],
    traps: [trap(P, ['grep -E 404|500 access.log'], 'unquoted-pipe'), trap(W, ['Select-String -Path access.log -Pattern 404|500'], 'unquoted-pipe'), trap(C, ['findstr 404|500 access.log'], 'unquoted-pipe')],
    concept: 'Spaces around the code keep it from matching inside other numbers.',
    partial: { bash: "grep -E ' (404|500) '", cmd: 'Two /C:" 404 " /C:" 500 " strings: a line matching either is shown.', pwsh: "Select-String -Pattern ' (404|500) '" },
    worked: { bash: "grep -E ' (404|500) ' access.log", cmd: 'findstr /c:" 404 " /c:" 500 " access.log', pwsh: "Select-String -Path access.log -Pattern ' (404|500) '" },
    solution: { bash: ["grep -E ' (404|500) ' access.log"], cmd: ['findstr /c:" 404 " /c:" 500 " access.log'], pwsh: ["Select-String -Path access.log -Pattern ' (404|500) '"] },
    viewPath: '~/access.log',
  }),
  goal({
    id: 'term-11-regex-c',
    skill: 'search.regex',
    goal: 'Show the rows of report.txt whose last column is a three-digit number.',
    checks: [lines('~/report.txt', { grep: ' [0-9]{3}$', suffix: true }, 'the rows ending in three digits')],
    mis: [
      m('bre-braces', 'In basic grep, { } are plain characters; use -E for {3}.', cmdRan('grep', { withoutFlag: '-E' }), P),
      m('simple-match', '-SimpleMatch turns the regex off: the pattern is searched as plain text.', cmdRan('Select-String', { withFlag: '-SimpleMatch' }), W),
      m('findstr-no-braces', 'findstr has no {3}; repeat the class instead: [0-9][0-9][0-9].', cmdRan('findstr'), C),
    ],
    traps: [trap(P, ["grep ' [0-9]{3}$' report.txt"], 'bre-braces'), trap(W, ["Select-String -Path report.txt -Pattern ' [0-9]{3}$' -SimpleMatch"], 'simple-match'), trap(C, ['findstr /r /c:" [0-9]{3}$" report.txt'], 'findstr-no-braces')],
    concept: 'A character class with a count matches a fixed number of digits; $ anchors at the end of the line.',
    partial: { bash: "grep -E ' [0-9]{3}$'", cmd: 'findstr /r /c:" [0-9][0-9][0-9]$"', pwsh: "Select-String -Pattern ' \\d{3}$'" },
    worked: { bash: "grep -E ' [0-9]{3}$' report.txt", cmd: 'findstr /r /c:" [0-9][0-9][0-9]$" report.txt', pwsh: "Select-String -Path report.txt -Pattern ' \\d{3}$'" },
    solution: { bash: ["grep -E ' [0-9]{3}$' report.txt"], cmd: ['findstr /r /c:" [0-9][0-9][0-9]$" report.txt'], pwsh: ["Select-String -Path report.txt -Pattern ' \\d{3}$'"] },
    viewPath: '~/report.txt',
  }),
];

export const SEARCH_SCENARIOS: readonly Scenario[] = [...RECURSIVE, ...INVERT, ...REGEX];
