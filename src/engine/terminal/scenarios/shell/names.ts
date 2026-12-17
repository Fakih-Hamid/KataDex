/** names.quoting, names.glob, names.home, names.absolute-path, names.hidden-files (module 06). */
import type { Scenario } from '../types.ts';
import { BASH, CMD, customChoice, goal, notPrinted, POSIX, printed, PWSH, WINDOWS } from './common.ts';

// ───────────────────────────── names.quoting ─────────────────────────────

const quoting: Scenario[] = [
  goal({
    id: 'term-06-quoting-a',
    skill: 'names.quoting',
    module: '06',
    fixture: 'shell-project',
    goal: 'Print Hello and your user name, then the literal text costs $5.',
    checks: [printed(String.raw`Hello user\s+costs \$5`, 'the name is filled in and $5 stays literal')],
    misconceptions: [{ code: 'double-quotes-expand-dollar', text: 'Inside double quotes $5 is expanded (to nothing here); single quotes keep it literal.', when: { check: printed(String.raw`costs\s*$`, 'costs without $5') }, only: POSIX }],
    traps: [{ profiles: POSIX, steps: ['echo "Hello $USER costs $5"'], misconception: 'double-quotes-expand-dollar' }],
    concept: 'Double quotes expand variables; single quotes keep every character as typed.',
    partial: { bash: 'Put the part with $USER in double quotes and the part with $5 in single quotes.', cmd: 'cmd.exe expands %USERNAME% and leaves $5 alone.', pwsh: 'Use double quotes for "Hello $env:USERNAME" and single quotes for the $5 part.' },
    worked: { bash: `echo "Hello $USER" 'costs $5'`, cmd: 'echo Hello %USERNAME% costs $5', pwsh: `Write-Output "Hello $env:USERNAME" 'costs $5'` },
    solution: { bash: [`echo "Hello $USER" 'costs $5'`], cmd: ['echo Hello %USERNAME% costs $5'], pwsh: [`Write-Output "Hello $env:USERNAME" 'costs $5'`] },
  }),
  goal({
    id: 'term-06-quoting-b',
    skill: 'names.quoting',
    module: '06',
    fixture: 'shell-project',
    goal: 'Show plan.txt inside the folder My Files.',
    checks: [printed('^Ship on Friday\\.$', 'the plan is on screen')],
    misconceptions: [{ code: 'unquoted-space-splits', text: 'Without quotes the space splits My Files into two separate names.', when: { errorCode: 'no-such-path' } }],
    traps: [
      { profiles: POSIX, steps: ['cat My Files/plan.txt'], misconception: 'unquoted-space-splits' },
    ],
    concept: 'A space separates arguments unless the whole path is quoted.',
    partial: 'Wrap the whole path in quotes.',
    worked: { bash: 'cat "My Files/plan.txt"', cmd: 'type "My Files\\plan.txt"', pwsh: "Get-Content 'My Files\\plan.txt'" },
    solution: { bash: ['cat "My Files/plan.txt"'], cmd: ['type "My Files\\plan.txt"'], pwsh: ["Get-Content 'My Files\\plan.txt'"] },
  }),
  goal({
    id: 'term-06-quoting-c',
    skill: 'names.quoting',
    module: '06',
    fixture: 'shell-project',
    goal: 'Print the text Tom & Jerry with its ampersand.',
    checks: [printed('Tom & Jerry', 'Tom & Jerry is printed')],
    misconceptions: [{ code: 'ampersand-is-an-operator', text: 'An unquoted & is an operator for the shell, so Jerry ran as a separate command.', when: { errorCode: 'command-not-found' } }],
    traps: [
      { profiles: BASH, steps: ['echo Tom & Jerry'], misconception: 'ampersand-is-an-operator' },
      { profiles: CMD, steps: ['echo Tom & Jerry'], misconception: 'ampersand-is-an-operator' },
    ],
    concept: 'Characters such as & | < > mean something to the shell unless quoted.',
    partial: { bash: 'Single quotes keep & as plain text.', cmd: 'Quotes keep & as text (cmd.exe prints the quotes too); ^& escapes it without quotes.', pwsh: 'Quote the text.' },
    worked: { bash: "echo 'Tom & Jerry'", cmd: 'echo "Tom & Jerry"', pwsh: "Write-Output 'Tom & Jerry'" },
    solution: { bash: ["echo 'Tom & Jerry'"], cmd: ['echo "Tom & Jerry"'], pwsh: ["Write-Output 'Tom & Jerry'"] },
  }),
  goal({
    id: 'term-06-quoting-d',
    skill: 'names.quoting',
    module: '06',
    fixture: 'shell-project',
    profiles: CMD,
    goal: 'Print "Program Files" (with its quotes) followed by & more.',
    checks: [printed('^"Program Files" & more$', 'the whole line is printed')],
    misconceptions: [{ code: 'ampersand-is-an-operator', text: 'An unescaped & ends the echo and runs more as a second command; ^& prints it.', when: { check: printed('^"Program Files"\\s*$', 'the line stopped at &') } }],
    traps: [{ profiles: CMD, steps: ['echo "Program Files" & more'], misconception: 'ampersand-is-an-operator' }],
    concept: 'In cmd.exe, ^ makes the next special character plain text.',
    partial: 'Put ^ right before the &.',
    worked: { bash: 'This task is for cmd.exe.', cmd: 'echo "Program Files" ^& more', pwsh: 'This task is for cmd.exe.' },
    solution: { bash: [], cmd: ['echo "Program Files" ^& more'], pwsh: [] },
  }),
];

// ───────────────────────────── names.glob ─────────────────────────────

const glob: Scenario[] = [
  goal({
    id: 'term-06-glob-a',
    skill: 'names.glob',
    module: '06',
    fixture: 'shell-project',
    start: '~/project/logs',
    goal: 'List only the .log files of this folder.',
    checks: [printed(String.raw`2025-04-20\.log`, 'the .log files are listed'), notPrinted(String.raw`notes\.txt`, 'notes.txt is not listed')],
    misconceptions: [{ code: 'quoted-glob-is-literal', text: 'Quotes stop the shell from expanding *, so ls looks for a file literally named *.log.', when: { errorCode: 'no-such-path' }, only: POSIX }],
    traps: [{ profiles: POSIX, steps: ["ls -l '*.log'"], misconception: 'quoted-glob-is-literal' }],
    concept: '* matches any run of characters in a name.',
    partial: 'Give the listing command the pattern *.log.',
    worked: { bash: 'ls -l *.log', cmd: 'dir *.log', pwsh: 'Get-ChildItem *.log' },
    solution: { bash: ['ls -l *.log'], cmd: ['dir *.log'], pwsh: ['Get-ChildItem *.log'] },
  }),
  goal({
    id: 'term-06-glob-b',
    skill: 'names.glob',
    module: '06',
    fixture: 'shell-project',
    start: '~/project/logs',
    goal: 'List a1.log and a2.log with one pattern, but not a10.log.',
    checks: [printed(String.raw`\ba1\.log`, 'a1.log is listed'), notPrinted(String.raw`a10\.log`, 'a10.log is not listed')],
    misconceptions: [{ code: 'star-matches-many', text: '* matches any number of characters; ? matches exactly one.', when: { check: printed(String.raw`a10\.log`, 'a10.log listed') } }],
    traps: [
      { profiles: POSIX, steps: ['ls -l a*.log'], misconception: 'star-matches-many' },
      { profiles: CMD, steps: ['dir a*.log'], misconception: 'star-matches-many' },
      { profiles: PWSH, steps: ['Get-ChildItem a*.log'], misconception: 'star-matches-many' },
    ],
    concept: '? stands for exactly one character.',
    partial: 'Use a?.log as the pattern.',
    worked: { bash: 'ls -l a?.log', cmd: 'dir a?.log', pwsh: 'Get-ChildItem a?.log' },
    solution: { bash: ['ls -l a?.log'], cmd: ['dir a?.log'], pwsh: ['Get-ChildItem a?.log'] },
  }),
  goal({
    id: 'term-06-glob-c',
    skill: 'names.glob',
    module: '06',
    fixture: 'shell-project',
    start: '~/project/logs',
    goal: 'List the files whose names start with 2025.',
    checks: [printed(String.raw`2025-04-20\.log`, '2025-04-20.log is listed'), printed(String.raw`2025-06-01\.log`, '2025-06-01.log is listed')],
    misconceptions: [{ code: 'name-without-wildcard', text: 'Without *, the name must match exactly; 2025* means "starts with 2025".', when: { errorCode: 'no-such-path' } }],
    traps: [
      { profiles: POSIX, steps: ['ls -l 2025'], misconception: 'name-without-wildcard' },
      { profiles: CMD, steps: ['dir 2025'], misconception: 'name-without-wildcard' },
    ],
    concept: 'A pattern ending in * matches every name with that beginning.',
    partial: 'Add * after 2025.',
    worked: { bash: 'ls -l 2025*', cmd: 'dir /b 2025*', pwsh: 'Get-ChildItem 2025*' },
    solution: { bash: ['ls -l 2025*'], cmd: ['dir /b 2025*'], pwsh: ['Get-ChildItem 2025*'] },
  }),
];

// ───────────────────────────── names.home ─────────────────────────────

const home: Scenario[] = [
  goal({
    id: 'term-06-home-a',
    skill: 'terminal.names.home',
    module: '06',
    fixture: 'shell-project',
    start: '~/project/logs',
    goal: 'Go to the Documents folder of your home folder in one command.',
    checks: [{ kind: 'cwdIs', path: '~/Documents', label: 'you are in ~/Documents' }],
    misconceptions: [{ code: 'relative-not-home', text: 'Documents alone is looked up in the current folder; start the path at your home folder.', when: { errorCode: 'no-such-path' } }],
    traps: [
      { profiles: POSIX, steps: ['cd Documents'], misconception: 'relative-not-home' },
      { profiles: CMD, steps: ['cd Documents'], misconception: 'relative-not-home' },
      { profiles: PWSH, steps: ['Set-Location Documents'], misconception: 'relative-not-home' },
    ],
    concept: 'Your home folder has a shorthand you can start any path with.',
    partial: { bash: '~ means your home folder.', cmd: '%USERPROFILE% holds your home folder; /d also switches drive.', pwsh: '~ means your home folder in PowerShell too.' },
    worked: { bash: 'cd ~/Documents', cmd: 'cd /d %USERPROFILE%\\Documents', pwsh: 'Set-Location ~\\Documents' },
    solution: { bash: ['cd ~/Documents'], cmd: ['cd /d %USERPROFILE%\\Documents'], pwsh: ['Set-Location ~\\Documents'] },
  }),
  goal({
    id: 'term-06-home-b',
    skill: 'terminal.names.home',
    module: '06',
    fixture: 'shell-project',
    start: '~/project/logs',
    goal: 'Without leaving this folder, show notes.txt from your home folder.',
    checks: [printed('^Remember to back up the project\\.$', 'the note is on screen')],
    misconceptions: [
      { code: 'tilde-in-quotes', text: 'Inside quotes ~ is not expanded; leave it outside the quotes.', when: { errorCode: 'no-such-path' }, only: POSIX },
      { code: 'cmd-has-no-tilde', text: 'cmd.exe does not know ~; use %USERPROFILE%.', when: { errorCode: 'no-such-path' }, only: CMD },
    ],
    traps: [
      { profiles: POSIX, steps: ['cat "~/notes.txt"'], misconception: 'tilde-in-quotes' },
      { profiles: CMD, steps: ['type ~\\notes.txt'], misconception: 'cmd-has-no-tilde' },
    ],
    concept: 'A path that starts at your home works from any folder.',
    partial: { bash: 'Start the path with ~/.', cmd: 'Start the path with %USERPROFILE%\\.', pwsh: 'Start the path with ~\\.' },
    worked: { bash: 'cat ~/notes.txt', cmd: 'type %USERPROFILE%\\notes.txt', pwsh: 'Get-Content ~\\notes.txt' },
    solution: { bash: ['cat ~/notes.txt'], cmd: ['type %USERPROFILE%\\notes.txt'], pwsh: ['Get-Content ~\\notes.txt'] },
  }),
  goal({
    id: 'term-06-home-c',
    skill: 'terminal.names.home',
    module: '06',
    fixture: 'shell-project',
    start: '~/project/logs',
    goal: 'Go back to your home folder with the shortest command you can.',
    checks: [{ kind: 'cwdIs', path: '~', label: 'you are home' }],
    misconceptions: [{ code: 'cmd-cd-only-prints', text: 'In cmd.exe, cd alone only prints the current folder; cd /d %USERPROFILE% goes home.', when: { commandRan: 'cd' }, only: CMD }],
    traps: [{ profiles: CMD, steps: ['cd'], misconception: 'cmd-cd-only-prints' }],
    concept: 'Unix shells go home on a bare cd; Windows shells need the home path.',
    partial: { bash: 'cd with no argument goes home.', cmd: 'Give cd /d the %USERPROFILE% path.', pwsh: 'cd ~ goes home.' },
    worked: { bash: 'cd', cmd: 'cd /d %USERPROFILE%', pwsh: 'cd ~' },
    solution: { bash: ['cd'], cmd: ['cd /d %USERPROFILE%'], pwsh: ['cd ~'] },
  }),
];

// ───────────────────────────── names.absolute-path ─────────────────────────────

const FULL_HOME = String.raw`(/home/user|/Users/user|C:\\Users\\user)`;

const absolutePath: Scenario[] = [
  goal({
    id: 'term-06-absolute-path-a',
    skill: 'names.absolute-path',
    module: '06',
    fixture: 'shell-project',
    goal: 'Print the full absolute path of notes.txt in this folder.',
    checks: [printed(String.raw`^${FULL_HOME}[/\\]notes\.txt$`, 'the full path is on screen')],
    misconceptions: [{ code: 'pwd-is-the-folder', text: 'pwd prints the folder, not the file; realpath gives the full path of the file itself.', when: { commandRan: 'pwd' }, only: POSIX }],
    traps: [{ profiles: BASH, steps: ['pwd'], misconception: 'pwd-is-the-folder' }],
    concept: 'An absolute path starts at the root of the drive and works from anywhere.',
    partial: { bash: 'realpath turns a relative name into a full path.', cmd: 'dir /s /b prints full paths.', pwsh: 'Resolve-Path turns a relative name into a full path.' },
    worked: { bash: 'realpath notes.txt', cmd: 'dir /b /s notes.txt', pwsh: 'Resolve-Path notes.txt' },
    solution: { bash: ['realpath notes.txt'], cmd: ['dir /b /s notes.txt'], pwsh: ['Resolve-Path notes.txt'] },
  }),
  goal({
    id: 'term-06-absolute-path-b',
    skill: 'names.absolute-path',
    module: '06',
    fixture: 'shell-project',
    goal: 'Print the full path of README.md inside project, without going there.',
    checks: [printed(String.raw`^${FULL_HOME}[/\\]project[/\\]README\.md$`, 'the full path is on screen')],
    misconceptions: [{ code: 'ls-prints-as-typed', text: 'ls prints the path as you typed it; realpath turns it into a full path from /.', when: { commandRan: 'ls' }, only: POSIX }],
    traps: [{ profiles: POSIX, steps: ['ls project/README.md'], misconception: 'ls-prints-as-typed' }],
    concept: 'A relative path is read from the current folder; the full path does not depend on it.',
    partial: { bash: 'Give realpath the relative path.', cmd: 'dir /b /s prints the full path of each match.', pwsh: 'Give Resolve-Path the relative path.' },
    worked: { bash: 'realpath project/README.md', cmd: 'dir /b /s project\\README.md', pwsh: 'Resolve-Path project\\README.md' },
    solution: { bash: ['realpath project/README.md'], cmd: ['dir /b /s project\\README.md'], pwsh: ['Resolve-Path project\\README.md'] },
  }),
  goal({
    id: 'term-06-absolute-path-c',
    skill: 'names.absolute-path',
    module: '06',
    fixture: 'shell-project',
    start: '~/project/media',
    goal: 'From inside media, print the full path of its sibling folder logs.',
    checks: [printed(String.raw`^${FULL_HOME}[/\\]project[/\\]logs$`, 'the full path of logs is on screen')],
    misconceptions: [{ code: 'sibling-needs-dotdot', text: 'logs is not inside media: go up one level first, as in ../logs.', when: { check: printed(String.raw`media[/\\]logs`, 'media/logs printed') } }],
    traps: [{ profiles: BASH, steps: ['realpath logs'], misconception: 'sibling-needs-dotdot' }],
    concept: '.. is the parent folder; ../logs is a sibling.',
    partial: 'Start the path with .. to reach the parent folder.',
    worked: { bash: 'realpath ../logs', cmd: 'cd ..\\logs & cd', pwsh: 'Resolve-Path ..\\logs' },
    solution: { bash: ['realpath ../logs'], cmd: ['cd ..\\logs', 'cd'], pwsh: ['Resolve-Path ..\\logs'] },
  }),
];

// ───────────────────────────── names.hidden-files ─────────────────────────────

const plainListing = {
  any: [
    { commandRan: 'ls', withoutFlag: '-a' },
    { commandRan: 'Get-ChildItem', withoutFlag: '-Force' },
    { commandRan: 'dir', withoutFlag: '/a' },
  ],
} as const;

const hidden: Scenario[] = [
  goal({
    id: 'term-06-hidden-files-a',
    skill: 'names.hidden-files',
    module: '06',
    fixture: 'shell-project',
    start: '~/project',
    goal: 'List everything in this folder, hidden entries included.',
    checks: [printed(String.raw`\.env\b`, '.env is listed', POSIX), printed(String.raw`desktop\.ini`, 'desktop.ini is listed', WINDOWS)],
    misconceptions: [{ code: 'plain-listing-hides', text: 'A plain listing skips hidden entries; ask for them (ls -a, Get-ChildItem -Force, dir /a).', when: plainListing }],
    traps: [
      { profiles: PWSH, steps: ['Get-ChildItem'], misconception: 'plain-listing-hides' },
      { profiles: CMD, steps: ['dir'], misconception: 'plain-listing-hides' },
    ],
    concept: 'Unix hides names that start with a dot; Windows hides files with the Hidden attribute.',
    partial: { bash: 'ls -a shows dot entries.', cmd: 'dir /a shows every attribute.', pwsh: 'Get-ChildItem -Force shows hidden items.' },
    worked: { bash: 'ls -a', cmd: 'dir /a', pwsh: 'Get-ChildItem -Force' },
    solution: { bash: ['ls -a'], cmd: ['dir /a'], pwsh: ['Get-ChildItem -Force'] },
  }),
  goal({
    id: 'term-06-hidden-files-b',
    skill: 'names.hidden-files',
    module: '06',
    fixture: 'shell-project',
    start: '~/project',
    goal: 'Count the hidden entries in this folder.',
    checks: [printed(String.raw`\.gitignore`, 'the dot entries are listed', POSIX), printed(String.raw`desktop\.ini`, 'the hidden entries are listed', WINDOWS)],
    question: customChoice('How many hidden entries does this folder hold (not counting . and ..)?', 'hiddenCount', { path: '~/project' }, ['0', '5']),
    misconceptions: [
      { code: 'plain-listing-hides', text: 'A plain listing skips hidden entries; ask for them (ls -a, Get-ChildItem -Force, dir /a).', when: plainListing },
      { code: 'none-are-hidden', text: 'Nothing looked hidden because the listing skipped them; list with -a (-Force, /a).', when: { answer: '0' } },
    ],
    traps: [
      { profiles: CMD, steps: ['dir'], misconception: 'plain-listing-hides' },
      { profiles: PWSH, steps: ['Get-ChildItem'], misconception: 'plain-listing-hides' },
    ],
    concept: 'Hidden entries only show up when you ask for them.',
    partial: { bash: 'ls -a, then count the names that start with a dot.', cmd: 'dir /ah lists only hidden entries.', pwsh: 'Get-ChildItem -Hidden lists only hidden entries.' },
    worked: { bash: 'ls -a', cmd: 'dir /ah', pwsh: 'Get-ChildItem -Hidden' },
    solution: { bash: ['ls -a'], cmd: ['dir /ah'], pwsh: ['Get-ChildItem -Hidden'] },
  }),
  goal({
    id: 'term-06-hidden-files-c',
    skill: 'names.hidden-files',
    module: '06',
    fixture: 'shell-project',
    start: '~/project',
    goal: 'List only the hidden entries of this folder, nothing else.',
    checks: [
      printed(String.raw`\.env\b`, '.env is listed', POSIX),
      printed(String.raw`desktop\.ini`, 'desktop.ini is listed', WINDOWS),
      notPrinted(String.raw`README\.md`, 'README.md is not listed'),
    ],
    misconceptions: [{ code: 'listed-everything', text: 'That listed every entry, not only the hidden ones: filter on hidden (ls -d .*, dir /ah, Get-ChildItem -Hidden).', when: { check: printed(String.raw`README\.md`, 'README listed') } }],
    traps: [
      { profiles: POSIX, steps: ['ls -a'], misconception: 'listed-everything' },
      { profiles: CMD, steps: ['dir /a'], misconception: 'listed-everything' },
      { profiles: PWSH, steps: ['Get-ChildItem -Force'], misconception: 'listed-everything' },
    ],
    concept: 'You can select entries by their hidden mark instead of listing them all.',
    partial: { bash: 'The pattern .* matches names that start with a dot; -d keeps folders from being opened.', cmd: '/ah keeps only entries with the Hidden attribute.', pwsh: '-Hidden keeps only hidden items.' },
    worked: { bash: 'ls -ld .*', cmd: 'dir /ah', pwsh: 'Get-ChildItem -Hidden' },
    solution: { bash: ['ls -ld .*'], cmd: ['dir /ah'], pwsh: ['Get-ChildItem -Hidden'] },
  }),
];

export const NAMES_SCENARIOS: readonly Scenario[] = [...quoting, ...glob, ...home, ...absolutePath, ...hidden];
