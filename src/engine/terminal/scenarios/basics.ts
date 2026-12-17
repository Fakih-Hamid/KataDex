/**
 * Scenarios of the twelve practised fundamentals (navigation, listing, reading, history, search).
 * Owner: foundation. Kinds: reach-dir, identify-path, identify-entry, count, history-edit, read-file.
 */
import { SHELL_PROFILES } from '../../shared/types.ts';
import { hints, solution, type HomePath, type Scenario, type ScenarioBase } from './types.ts';

const ALL = SHELL_PROFILES;
const BASIC = 'home-basic';
const VARIANT = 'home-variant';

const PARENT_HINT = {
  conceptual: 'The folder that contains the current one is its parent. Every shell has a two-character name for it.',
  partial: `Use the change-directory command with \`..\` as its only argument.`,
  worked: { posix: 'cd ..', cmd: 'cd ..', pwsh: 'Set-Location ..' },
};

// ───────────────────────────── Module 02 · navigation ─────────────────────────────

const parentScenarios: Scenario[] = [
  {
    id: 'term-02-parent-a',
    kind: 'reach-dir',
    skillId: 'terminal.nav.parent',
    moduleId: '02',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~/Documents',
    target: '~',
    goal: 'You are in Documents. Go up one folder without the full path.',
    hints: hints(PARENT_HINT.conceptual, PARENT_HINT.partial, PARENT_HINT.worked),
    acceptedMethods: ['cd ..', 'Set-Location ..', 'absolute path of the parent'],
    solution: solution({ posix: ['cd ..'], cmd: ['cd ..'], pwsh: ['Set-Location ..'] }),
  },
  {
    id: 'term-02-parent-b',
    kind: 'reach-dir',
    skillId: 'terminal.nav.parent',
    moduleId: '02',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~/Photos',
    target: '~',
    goal: 'You are in Photos this time. Reach its parent folder.',
    hints: hints(PARENT_HINT.conceptual, PARENT_HINT.partial, PARENT_HINT.worked),
    solution: solution({ posix: ['cd ..'], cmd: ['cd ..'], pwsh: ['cd ..'] }),
  },
  {
    id: 'term-02-parent-c',
    kind: 'reach-dir',
    skillId: 'terminal.nav.parent',
    moduleId: '02',
    profiles: ALL,
    fixtureId: VARIANT,
    startCwd: '~/Reports',
    target: '~',
    goal: 'You are in Reports. Go up one level (mind the space after cd).',
    hints: hints(
      PARENT_HINT.conceptual,
      {
        posix: 'In bash and zsh the command name ends at the first space: `cd..` is one unknown word, `cd ..` is a command plus an argument.',
        cmd: 'cmd.exe tolerates `cd..` without a space, but `cd ..` works everywhere and is the form to learn.',
        pwsh: 'PowerShell reads `cd..` as one unknown command name. Put a space before the two dots.',
      },
      PARENT_HINT.worked,
    ),
    commonConfusion: {
      code: 'cd-dotdot-without-space',
      text: '`cd..` without a space is "command not found" in bash, zsh and PowerShell; only cmd.exe accepts it.',
    },
    solution: solution({ posix: ['cd ..'], cmd: ['cd..'], pwsh: ['sl ..'] }),
  },
];

const ENTER_HINT = {
  conceptual: 'To enter a folder that sits inside the current one, name it relative to where you are.',
  partial: 'Change directory to the folder name exactly as it is listed, no slash needed.',
};

const enterScenarios: Scenario[] = [
  {
    id: 'term-02-enter-a',
    kind: 'reach-dir',
    skillId: 'terminal.nav.enter',
    moduleId: '02',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~',
    target: '~/Photos',
    goal: 'You are in your home folder. Enter Photos.',
    hints: hints(ENTER_HINT.conceptual, ENTER_HINT.partial, { posix: 'cd Photos', cmd: 'cd Photos', pwsh: 'Set-Location Photos' }),
    solution: solution({ posix: ['cd Photos'], cmd: ['cd Photos'], pwsh: ['Set-Location Photos'] }),
  },
  {
    id: 'term-02-enter-b',
    kind: 'reach-dir',
    skillId: 'terminal.nav.enter',
    moduleId: '02',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~',
    target: '~/Documents',
    goal: 'From your home folder, enter Documents.',
    hints: hints(ENTER_HINT.conceptual, ENTER_HINT.partial, { posix: 'cd Documents', cmd: 'cd Documents', pwsh: 'Set-Location Documents' }),
    solution: solution({ posix: ['cd Documents'], cmd: ['cd Documents'], pwsh: ['cd Documents'] }),
  },
  {
    id: 'term-02-enter-c',
    kind: 'reach-dir',
    skillId: 'terminal.nav.enter',
    moduleId: '02',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~',
    target: '~/Documents',
    goal: 'Enter Documents. Type the name exactly as the listing shows it.',
    hints: hints(
      'A folder name is matched letter by letter. `Document` is not `Documents`. A trailing slash is harmless.',
      ENTER_HINT.partial,
      { posix: 'cd Documents', cmd: 'cd Documents', pwsh: 'Set-Location Documents' },
    ),
    commonConfusion: {
      code: 'misspelled-folder-name',
      text: '`cd Document` fails: the shell looked for a folder literally named Document. `cd Documents/` works as well as `cd Documents`.',
    },
    solution: solution({ posix: ['cd Documents/'], cmd: ['cd Documents\\'], pwsh: ['Set-Location Documents\\'] }),
  },
];

const RELATIVE_HINT = {
  conceptual: 'Two sibling folders share a parent. You can go up and then down, or write both moves in one path.',
  partial: {
    posix: 'Either `cd ..` then `cd <name>`, or one path that starts with `..` and a slash.',
    cmd: 'Either `cd ..` then `cd <name>`, or one path that starts with `..` and a backslash.',
    pwsh: 'Either `Set-Location ..` then `Set-Location <name>`, or one path that starts with `..` and a backslash.',
  },
};

const relativeScenarios: Scenario[] = [
  {
    id: 'term-02-relative-a',
    kind: 'reach-dir',
    skillId: 'terminal.nav.relative-path',
    moduleId: '02',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~/Photos',
    target: '~/Documents',
    goal: 'You are in Photos. Reach its sibling folder Documents.',
    hints: hints(RELATIVE_HINT.conceptual, RELATIVE_HINT.partial, { posix: 'cd ../Documents', cmd: 'cd ..\\Documents', pwsh: 'Set-Location ..\\Documents' }),
    acceptedMethods: ['one relative path through the parent', 'two moves: parent, then sibling', 'absolute path'],
    solution: solution({ posix: ['cd ../Documents'], cmd: ['cd ..\\Documents'], pwsh: ['Set-Location ..\\Documents'] }),
  },
  {
    id: 'term-02-relative-b',
    kind: 'reach-dir',
    skillId: 'terminal.nav.relative-path',
    moduleId: '02',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~/Documents',
    target: '~/Photos',
    goal: 'You are in Documents. Reach Photos.',
    hints: hints(RELATIVE_HINT.conceptual, RELATIVE_HINT.partial, { posix: 'cd ../Photos', cmd: 'cd ..\\Photos', pwsh: 'Set-Location ..\\Photos' }),
    solution: solution({ posix: ['cd ..', 'cd Photos'], cmd: ['cd ..', 'cd Photos'], pwsh: ['cd ..', 'cd Photos'] }),
  },
  {
    id: 'term-02-relative-c',
    kind: 'reach-dir',
    skillId: 'terminal.nav.relative-path',
    moduleId: '02',
    profiles: ALL,
    fixtureId: VARIANT,
    startCwd: '~/Documents',
    target: '~/Reports',
    goal: 'You are in Documents. Reach Reports in a single command.',
    hints: hints(RELATIVE_HINT.conceptual, RELATIVE_HINT.partial, { posix: 'cd ../Reports', cmd: 'cd ..\\Reports', pwsh: 'Set-Location ..\\Reports' }),
    commonConfusion: {
      code: 'wrong-destination',
      text: '`cd Reports` from Documents fails: Reports is not inside Documents, it is next to it. Go through the parent.',
    },
    solution: solution({ posix: ['cd ../Reports'], cmd: ['cd ../Reports'], pwsh: ['Set-Location ../Reports'] }),
  },
];

const SPACE_HINT = {
  conceptual: 'A space normally separates arguments. To keep a space inside a name, protect it.',
  partial: {
    posix: 'Wrap the name in quotes, or put a backslash before the space.',
    cmd: 'Wrap the name in double quotes. cmd.exe `cd` also accepts the unquoted name, but quoting is the portable habit.',
    pwsh: 'Wrap the name in single or double quotes.',
  },
};

const spaceScenarios: Scenario[] = [
  {
    id: 'term-02-space-a',
    kind: 'reach-dir',
    skillId: 'terminal.nav.space-in-name',
    moduleId: '02',
    profiles: ALL,
    fixtureId: VARIANT,
    startCwd: '~',
    target: '~/My notes',
    goal: 'Enter the folder called My notes (with a space).',
    hints: hints(SPACE_HINT.conceptual, SPACE_HINT.partial, { posix: "cd 'My notes'", cmd: 'cd "My notes"', pwsh: "Set-Location 'My notes'" }),
    acceptedMethods: ['quotes', 'backslash escape (bash, zsh)', 'unquoted name (cmd.exe only)'],
    solution: solution({ posix: ['cd My\\ notes'], cmd: ['cd "My notes"'], pwsh: ["Set-Location 'My notes'"] }),
  },
  {
    id: 'term-02-space-b',
    kind: 'reach-dir',
    skillId: 'terminal.nav.space-in-name',
    moduleId: '02',
    profiles: ALL,
    fixtureId: VARIANT,
    startCwd: '~/Documents',
    target: '~/My notes',
    goal: 'From Documents, reach its sibling folder My notes.',
    hints: hints(SPACE_HINT.conceptual, SPACE_HINT.partial, { posix: 'cd "../My notes"', cmd: 'cd "..\\My notes"', pwsh: 'Set-Location "..\\My notes"' }),
    solution: solution({ posix: ['cd "../My notes"'], cmd: ['cd ..\\My notes'], pwsh: ['cd "..\\My notes"'] }),
  },
  {
    id: 'term-02-space-c',
    kind: 'reach-dir',
    skillId: 'terminal.nav.space-in-name',
    moduleId: '02',
    profiles: ALL,
    fixtureId: VARIANT,
    startCwd: '~',
    target: '~/My notes',
    goal: 'Enter My notes: try it without quotes first, then do it right.',
    hints: hints(
      'Without quotes the shell sees two arguments: My and notes.',
      SPACE_HINT.partial,
      { posix: 'cd "My notes"', cmd: 'cd "My notes"', pwsh: 'cd "My notes"' },
    ),
    commonConfusion: {
      code: 'unquoted-space-in-name',
      text: 'bash: `cd My notes` → "too many arguments". PowerShell: a positional parameter cannot be found for "notes". cmd.exe joins the words and succeeds.',
    },
    solution: solution({ posix: ["cd 'My notes'"], cmd: ['cd My notes'], pwsh: ['Set-Location "My notes"'] }),
  },
];

const invalidScenarios: Scenario[] = [
  {
    id: 'term-02-invalid-a',
    kind: 'reach-dir',
    skillId: 'terminal.nav.enter',
    moduleId: '02',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~',
    target: '~/Photos',
    requireFailedAttemptFirst: true,
    goal: 'Try to enter Nope, read the error, then enter Photos.',
    hints: hints(
      'A failed change leaves you exactly where you were. The error says where the shell looked.',
      'After the error, the prompt still shows the same location. Now use the real name.',
      { posix: 'cd Nope   (error)   then   cd Photos', cmd: 'cd Nope   (error)   then   cd Photos', pwsh: 'Set-Location Nope   (error)   then   Set-Location Photos' },
    ),
    solution: solution({ posix: ['cd Nope', 'cd Photos'], cmd: ['cd Nope', 'cd Photos'], pwsh: ['Set-Location Nope', 'Set-Location Photos'] }),
  },
  {
    id: 'term-02-invalid-b',
    kind: 'reach-dir',
    skillId: 'terminal.nav.relative-path',
    moduleId: '02',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~/Documents',
    target: '~/Photos',
    requireFailedAttemptFirst: true,
    goal: 'From Documents, try cd Photos, read the error, then reach Photos.',
    hints: hints(
      'Photos is not inside Documents, so a bare name cannot find it. Go through the parent.',
      RELATIVE_HINT.partial,
      { posix: 'cd ../Photos', cmd: 'cd ..\\Photos', pwsh: 'Set-Location ..\\Photos' },
    ),
    solution: solution({ posix: ['cd Photos', 'cd ../Photos'], cmd: ['cd Photos', 'cd ..\\Photos'], pwsh: ['cd Photos', 'cd ..\\Photos'] }),
  },
];

const bareCdScenarios: Scenario[] = [
  {
    id: 'term-02-bare-cd-a',
    kind: 'reach-dir',
    skillId: 'terminal.nav.bare-cd',
    moduleId: '02',
    profiles: ['linux-bash', 'macos-zsh', 'windows-pwsh'],
    fixtureId: BASIC,
    startCwd: '~/Photos',
    target: '~',
    goal: 'Return to your home folder with the shortest command you know.',
    hints: hints(
      'In bash, zsh and PowerShell 7 the change-directory command without any argument goes home.',
      'Type the command name alone and press Enter.',
      { posix: 'cd', cmd: '(cmd.exe: bare cd prints the location instead)', pwsh: 'Set-Location' },
    ),
    acceptedMethods: ['bare cd', 'cd ~', 'cd ..', 'absolute path of home'],
    solution: solution({ posix: ['cd'], cmd: ['cd ..'], pwsh: ['cd'] }),
  },
  {
    id: 'term-02-bare-cd-b',
    kind: 'identify-path',
    skillId: 'terminal.nav.bare-cd',
    moduleId: '02',
    profiles: ['windows-cmd'],
    fixtureId: BASIC,
    startCwd: '~/Documents',
    choices: ['~', '~/Documents', '~/Photos'],
    goal: 'In cmd.exe, type cd alone, then select the path it prints.',
    hints: hints(
      'cmd.exe has no separate "print working directory" command: bare cd plays that role.',
      'Type cd and press Enter. Read the single line it prints.',
      { posix: 'pwd', cmd: 'cd', pwsh: 'Get-Location' },
    ),
    solution: solution({ posix: ['pwd'], cmd: ['cd'], pwsh: ['Get-Location'] }),
  },
  {
    id: 'term-02-bare-cd-c',
    kind: 'identify-path',
    skillId: 'terminal.nav.bare-cd',
    moduleId: '02',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~/Documents',
    choices: ['~', '~/Documents', '~/Photos'],
    goal: 'Type cd with no argument, show where you are, then select that path.',
    hints: hints(
      'Same spelling, two behaviours: bash, zsh and PowerShell jump home; cmd.exe only prints the current path.',
      { posix: 'Type `cd`, then `pwd`, then pick the printed path.', cmd: 'Bare `cd` already prints the path: pick it.', pwsh: 'Type `cd`, then `Get-Location`, and pick the Path value.' },
      { posix: 'cd   then   pwd', cmd: 'cd', pwsh: 'cd   then   Get-Location' },
    ),
    commonConfusion: {
      code: 'bare-cd-assumed-universal',
      text: 'Expecting bare cd to go home in cmd.exe. It does not: it prints the current directory and stays.',
    },
    solution: solution({ posix: ['cd', 'pwd'], cmd: ['cd'], pwsh: ['cd', 'Get-Location'] }),
  },
];

const whereScenarios: Scenario[] = [
  {
    id: 'term-02-where-a',
    kind: 'identify-path',
    skillId: 'terminal.nav.where-am-i',
    moduleId: '02',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~/Documents',
    choices: ['~', '~/Documents', '~/Photos'],
    goal: 'Ask the shell where you are, then select the path it printed.',
    hints: hints(
      'Every shell can print the working directory. The answer is an absolute path from the root.',
      { posix: 'The command is three letters: print working directory.', cmd: 'Bare cd prints the current directory.', pwsh: 'Get-Location prints a small table whose Path column holds the answer (cd and pwd are aliases).' },
      { posix: 'pwd', cmd: 'cd', pwsh: 'Get-Location' },
    ),
    solution: solution({ posix: ['pwd'], cmd: ['cd'], pwsh: ['Get-Location'] }),
  },
  {
    id: 'term-02-where-b',
    kind: 'identify-path',
    skillId: 'terminal.nav.where-am-i',
    moduleId: '02',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~/Photos',
    choices: ['~', '~/Documents', '~/Photos'],
    goal: 'You were dropped somewhere. Print the location and select it.',
    hints: hints(
      'Read the last component of the printed path: that is the folder you are in.',
      { posix: 'pwd', cmd: 'cd with no argument', pwsh: 'Get-Location, or its alias pwd' },
      { posix: 'pwd', cmd: 'cd', pwsh: 'Get-Location' },
    ),
    solution: solution({ posix: ['pwd'], cmd: ['cd'], pwsh: ['pwd'] }),
  },
  {
    id: 'term-02-where-c',
    kind: 'identify-path',
    skillId: 'terminal.nav.where-am-i',
    moduleId: '02',
    profiles: ALL,
    fixtureId: VARIANT,
    startCwd: '~/My notes',
    choices: ['~', '~/My notes', '~/Documents', '~/Reports'],
    goal: 'Print where you are. The folder name has a space in it.',
    hints: hints(
      'A space inside a path is printed like any other character; only typing it needs quotes.',
      { posix: 'pwd', cmd: 'cd', pwsh: 'Get-Location' },
      { posix: 'pwd', cmd: 'cd', pwsh: 'gl' },
    ),
    solution: solution({ posix: ['pwd'], cmd: ['chdir'], pwsh: ['gl'] }),
  },
];

const listScenarios: Scenario[] = [
  {
    id: 'term-02-list-a',
    kind: 'identify-entry',
    skillId: 'terminal.nav.list',
    moduleId: '02',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~',
    dir: '~',
    pick: 'last',
    question: 'Which entry is listed last?',
    decoys: ['Downloads', 'Pictures'],
    goal: 'List your home folder, then pick the last entry shown.',
    hints: hints(
      'Listing shows the names inside the current folder in a fixed order.',
      { posix: 'ls lists names; ls -1 puts one per line.', cmd: 'dir prints a table with <DIR> markers.', pwsh: 'Get-ChildItem prints a table; the Name column is the entry.' },
      { posix: 'ls', cmd: 'dir', pwsh: 'Get-ChildItem' },
    ),
    solution: solution({ posix: ['ls -1'], cmd: ['dir'], pwsh: ['Get-ChildItem'] }),
  },
  {
    id: 'term-02-list-b',
    kind: 'identify-entry',
    skillId: 'terminal.nav.list',
    moduleId: '02',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~/Documents',
    dir: '~/Documents',
    pick: 'only-file',
    question: 'Which entry is a file?',
    decoys: ['notes.md', 'Photos'],
    goal: 'List the contents of Documents and identify the file it contains.',
    hints: hints(
      'A listing can contain files and folders. Folders are marked in dir and Get-ChildItem; in ls you tell by the name here.',
      { posix: 'ls', cmd: 'dir shows <DIR> for folders; a size for files.', pwsh: 'Get-ChildItem shows d---- for folders and a Length for files.' },
      { posix: 'ls', cmd: 'dir', pwsh: 'Get-ChildItem' },
    ),
    solution: solution({ posix: ['ls'], cmd: ['dir'], pwsh: ['dir'] }),
  },
  {
    id: 'term-02-list-c',
    kind: 'identify-entry',
    skillId: 'terminal.nav.list',
    moduleId: '02',
    profiles: ALL,
    fixtureId: VARIANT,
    startCwd: '~',
    dir: '~',
    pick: 'with-space',
    question: 'Which entry has a space in its name?',
    decoys: ['Mynotes', 'My-notes'],
    goal: 'List your home folder and find the entry whose name contains a space.',
    hints: hints(
      'Names are printed verbatim, spaces included. Spot the one that is two words.',
      { posix: 'ls -1 makes it easier: one name per line.', cmd: 'dir', pwsh: 'Get-ChildItem -Name lists names only.' },
      { posix: 'ls -1', cmd: 'dir', pwsh: 'Get-ChildItem -Name' },
    ),
    solution: solution({ posix: ['ls'], cmd: ['dir /B'], pwsh: ['gci -Name'] }),
  },
];

// ───────────────────────────── Module 03 · history ─────────────────────────────

const RECALL_HINT = {
  conceptual: 'The shell keeps the lines you submitted. The up arrow brings the previous one back so you can edit it.',
  partial: 'Press ↑ once, move to the end of the line, fix the argument, press Enter. ↓ brings back what you were typing.',
};

const recallScenarios: Scenario[] = [
  {
    id: 'term-03-recall-a',
    kind: 'history-edit',
    skillId: 'terminal.history.recall',
    moduleId: '03',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~',
    target: '~/Photos',
    goal: 'Type cd Photo, press Enter, then ↑: fix it to Photos and press Enter.',
    hints: hints(RECALL_HINT.conceptual, RECALL_HINT.partial, { posix: 'cd Photo  →  ↑  →  cd Photos', cmd: 'cd Photo  →  ↑  →  cd Photos', pwsh: 'cd Photo  →  ↑  →  cd Photos' }),
    solution: solution({ posix: ['cd Photo', { recall: 'up' }, 'cd Photos'], cmd: ['cd Photo', { recall: 'up' }, 'cd Photos'], pwsh: ['cd Photo', { recall: 'up' }, 'cd Photos'] }),
  },
  {
    id: 'term-03-recall-b',
    kind: 'history-edit',
    skillId: 'terminal.history.recall',
    moduleId: '03',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~/Documents',
    target: '~/Photos',
    goal: 'Mistype a cd, recall it with ↑, and fix it so you land in Photos.',
    hints: hints(RECALL_HINT.conceptual, RECALL_HINT.partial, { posix: 'cd ../Photo  →  ↑  →  cd ../Photos', cmd: 'cd ..\\Photo  →  ↑  →  cd ..\\Photos', pwsh: 'cd ..\\Photo  →  ↑  →  cd ..\\Photos' }),
    solution: solution({ posix: ['cd ../Photo', { recall: 'up' }, 'cd ../Photos'], cmd: ['cd ..\\Photo', { recall: 'up' }, 'cd ..\\Photos'], pwsh: ['cd ..\\Photo', { recall: 'up' }, 'cd ..\\Photos'] }),
  },
  {
    id: 'term-03-recall-c',
    kind: 'history-edit',
    skillId: 'terminal.history.recall',
    moduleId: '03',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~',
    target: '~/Photos',
    goal: 'Enter Documents, then recall that line with ↑ and reach Photos.',
    hints: hints(
      'Recalled lines can be edited freely: replace the argument, not just a letter.',
      'After `cd Documents` you are inside Documents, so the edited path must go through the parent.',
      { posix: 'cd Documents  →  ↑  →  cd ../Photos', cmd: 'cd Documents  →  ↑  →  cd ..\\Photos', pwsh: 'cd Documents  →  ↑  →  cd ..\\Photos' },
    ),
    commonConfusion: {
      code: 'retyped-instead-of-recalled',
      text: 'Typing the corrected command from scratch reaches the folder but does not practise recall.',
    },
    solution: solution({ posix: ['cd Documents', { recall: 'up' }, 'cd ../Photos'], cmd: ['cd Documents', { recall: 'up' }, 'cd ..\\Photos'], pwsh: ['cd Documents', { recall: 'up' }, 'cd ..\\Photos'] }),
  },
];

// ───────────────────────────── Module 04 · read a file ─────────────────────────────

const READ_HINT = {
  conceptual: 'Printing a file shows its lines in order without changing it.',
  partial: { posix: 'cat FILE prints the whole file.', cmd: 'type FILE prints the whole file.', pwsh: 'Get-Content FILE prints the whole file (cat and type are aliases).' },
};

const readScenarios: Scenario[] = [
  {
    id: 'term-04-read-a',
    kind: 'read-file',
    skillId: 'terminal.read.file',
    moduleId: '04',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~/Documents',
    file: '~/Documents/notes.txt',
    pick: 'first-line',
    question: 'What is the first line of notes.txt?',
    goal: 'Print notes.txt and report its first line.',
    hints: hints(READ_HINT.conceptual, READ_HINT.partial, { posix: 'cat notes.txt', cmd: 'type notes.txt', pwsh: 'Get-Content notes.txt' }),
    solution: solution({ posix: ['cat notes.txt'], cmd: ['type notes.txt'], pwsh: ['Get-Content notes.txt'] }),
  },
  {
    id: 'term-04-read-b',
    kind: 'read-file',
    skillId: 'terminal.read.file',
    moduleId: '04',
    profiles: ALL,
    fixtureId: BASIC,
    startCwd: '~',
    file: '~/Documents/notes.txt',
    pick: 'last-line',
    question: 'What is the last line of notes.txt?',
    goal: 'From home, print Documents/notes.txt and report its last line.',
    hints: hints(
      'A file can be named by a relative path from where you stand.',
      { posix: 'cat Documents/notes.txt', cmd: 'type Documents\\notes.txt', pwsh: 'Get-Content Documents\\notes.txt' },
      { posix: 'cat Documents/notes.txt', cmd: 'type Documents\\notes.txt', pwsh: 'Get-Content Documents\\notes.txt' },
    ),
    solution: solution({ posix: ['cat Documents/notes.txt'], cmd: ['type Documents\\notes.txt'], pwsh: ['cat Documents\\notes.txt'] }),
  },
  {
    id: 'term-04-read-c',
    kind: 'read-file',
    skillId: 'terminal.read.file',
    moduleId: '04',
    profiles: ALL,
    fixtureId: VARIANT,
    startCwd: '~/Reports',
    file: '~/Reports/app.log',
    pick: 'last-line',
    question: 'What is the last line of app.log?',
    goal: 'Print app.log and report its last line exactly as written.',
    hints: hints(READ_HINT.conceptual, READ_HINT.partial, { posix: 'cat app.log', cmd: 'type app.log', pwsh: 'Get-Content app.log' }),
    solution: solution({ posix: ['cat app.log'], cmd: ['type app.log'], pwsh: ['gc app.log'] }),
  },
];

// ───────────────────────────── Module 11 · grep slice ─────────────────────────────

const SEARCH_HINT = {
  conceptual: 'A text search keeps only the lines that contain the pattern. Line numbers tell you where they were.',
  partial: {
    posix: 'grep -n PATTERN FILE prints matching lines with their numbers. Quote the pattern.',
    cmd: 'findstr /N "STRING" FILE prints matching lines with their numbers (case-sensitive by default).',
    pwsh: 'Select-String -Pattern PATTERN -Path FILE prints file:line:text. It ignores case unless -CaseSensitive.',
  },
};

function literalScenario(id: string, file: HomePath, literal: string, expectedHintLine: string, extra: Partial<Pick<ScenarioBase, 'commonConfusion'>> = {}): Scenario {
  const fileName = file.split('/').pop() ?? file;
  return {
    id,
    kind: 'count',
    skillId: 'terminal.search.literal',
    moduleId: '11',
    profiles: ALL,
    fixtureId: VARIANT,
    startCwd: '~/Reports',
    file,
    literal,
    ignoreCase: false,
    measure: 'first-match-line',
    question: `On which line does ${literal} first appear (exact case)?`,
    goal: `Find ${literal} (exact case) in ${fileName}: on which line is the first one?`,
    hints: hints(SEARCH_HINT.conceptual, SEARCH_HINT.partial, {
      posix: `grep -n '${literal}' ${fileName}   → first line shown: ${expectedHintLine}`,
      cmd: `findstr /N "${literal}" ${fileName}   → first line shown: ${expectedHintLine}`,
      pwsh: `Select-String -CaseSensitive -Pattern '${literal}' -Path ${fileName}   → first line shown: ${expectedHintLine}`,
    }),
    solution: solution({
      posix: [`grep -n '${literal}' ${fileName}`],
      cmd: [`findstr /N "${literal}" ${fileName}`],
      pwsh: [`Select-String -CaseSensitive -Pattern '${literal}' -Path ${fileName}`],
    }),
    ...extra,
  };
}

const COUNT_HINT = {
  conceptual: 'Counting matching lines is not counting occurrences: a line with the word twice still counts once.',
  partial: {
    posix: 'grep -c PATTERN FILE prints the number of matching lines directly.',
    cmd: 'findstr has no count switch: run findstr /N and count the printed lines.',
    pwsh: 'Run Select-String and count the printed lines. Without -CaseSensitive it also matches other cases.',
  },
};

function countScenario(
  id: string,
  skillId: 'terminal.search.count' | 'terminal.search.ignore-case',
  file: HomePath,
  literal: string,
  ignoreCase: boolean,
  extra: Partial<Pick<ScenarioBase, 'commonConfusion' | 'seed' | 'goal'>> = {},
): Scenario {
  const fileName = file.split('/').pop() ?? file;
  const caseText = ignoreCase ? 'ignoring case' : 'with the exact case';
  const goalCase = ignoreCase ? ', any case' : ' (exact case)';
  const posixFlags = ignoreCase ? '-ic' : '-c';
  const cmdFlags = ignoreCase ? '/N /I' : '/N';
  const pwshFlags = ignoreCase ? '' : '-CaseSensitive ';
  return {
    id,
    kind: 'count',
    skillId,
    moduleId: '11',
    profiles: ALL,
    fixtureId: VARIANT,
    startCwd: '~/Reports',
    file,
    literal,
    ignoreCase,
    measure: 'matching-lines',
    question: `How many lines of ${fileName} contain ${literal} (${caseText})?`,
    goal: extra.goal ?? `Count the lines of ${fileName} that contain ${literal}${goalCase}.`,
    hints: hints(
      ignoreCase ? 'Ignoring case means ERROR, Error and error all match. Count lines, not words.' : COUNT_HINT.conceptual,
      COUNT_HINT.partial,
      {
        posix: `grep ${posixFlags} '${literal}' ${fileName}`,
        cmd: `findstr ${cmdFlags} "${literal}" ${fileName}   then count the lines`,
        pwsh: `Select-String ${pwshFlags}-Pattern '${literal}' -Path ${fileName}   then count the lines`,
      },
    ),
    acceptedMethods: ['grep -c', 'grep -n and count the lines', 'Select-String and count the lines', 'findstr /N and count the lines'],
    solution: solution({
      posix: [`grep ${posixFlags} '${literal}' ${fileName}`],
      cmd: [`findstr ${cmdFlags} "${literal}" ${fileName}`],
      pwsh: [`Select-String ${pwshFlags}-Pattern '${literal}' -Path ${fileName}`],
    }),
    ...(extra.commonConfusion ? { commonConfusion: extra.commonConfusion } : {}),
    ...(extra.seed !== undefined ? { seed: extra.seed } : {}),
  };
}

const APP_LOG = '~/Reports/app.log';
const SYNC_LOG = '~/Reports/sync.log';

const searchScenarios: Scenario[] = [
  literalScenario('term-11-literal-a', APP_LOG, 'ERROR', '2:ERROR lecture'),
  literalScenario('term-11-literal-b', APP_LOG, 'WARN', '3:WARN délai'),
  literalScenario('term-11-literal-c', SYNC_LOG, 'retry', '2:timeout: retry 1, retry 2', {
    commonConfusion: { code: 'counted-lines-not-line-number', text: 'The question asks for a line number, not how many lines matched.' },
  }),
  countScenario('term-11-count-a', 'terminal.search.count', APP_LOG, 'ERROR', false, {
    commonConfusion: {
      code: 'counted-occurrences-not-lines',
      text: 'Line 4 contains ERROR twice but is one line. The count of matching lines is 2, not 3.',
    },
  }),
  countScenario('term-11-count-b', 'terminal.search.count', APP_LOG, 'INFO', false),
  countScenario('term-11-count-c', 'terminal.search.count', SYNC_LOG, 'retry', false, {
    commonConfusion: { code: 'counted-occurrences-not-lines', text: 'retry appears twice on a single line: one matching line.' },
  }),
  countScenario('term-11-count-d', 'terminal.search.count', SYNC_LOG, 'ERROR', false, {
    goal: 'Count the lines of sync.log that contain ERROR (exact case).',
    commonConfusion: {
      code: 'missing-input-file',
      text: 'No matching line prints nothing (grep exits 1). A missing file prints an error (grep exits 2). They are different outcomes.',
    },
  }),
  countScenario('term-11-icase-a', 'terminal.search.ignore-case', APP_LOG, 'ERROR', true, {
    commonConfusion: { code: 'ignored-case-variant', text: 'Without -i the lowercase line "error réseau" is not counted: 2 instead of 3.' },
  }),
  countScenario('term-11-icase-b', 'terminal.search.ignore-case', SYNC_LOG, 'timeout', true),
  countScenario('term-11-icase-c', 'terminal.search.ignore-case', APP_LOG, 'info', true, {
    commonConfusion: { code: 'ignored-case-variant', text: 'The file spells it INFO; a case-sensitive search for info finds nothing.' },
  }),
];

/** Deterministic template variants for independent transfer (module 11). */
const COUNT_TEMPLATE: readonly { file: HomePath; literal: string; ignoreCase: boolean }[] = [
  { file: SYNC_LOG, literal: 'peer', ignoreCase: false },
  { file: APP_LOG, literal: 'disque', ignoreCase: true },
  { file: SYNC_LOG, literal: 'TIMEOUT', ignoreCase: false },
  { file: APP_LOG, literal: 'fin', ignoreCase: false },
];

export function seededCountScenario(seed: number): Scenario {
  const entry = COUNT_TEMPLATE[Math.abs(seed) % COUNT_TEMPLATE.length] ?? COUNT_TEMPLATE[0]!;
  return countScenario(`term-11-count-s${seed}`, entry.ignoreCase ? 'terminal.search.ignore-case' : 'terminal.search.count', entry.file, entry.literal, entry.ignoreCase, { seed });
}

const seededScenarios: Scenario[] = [1, 2, 3].map(seededCountScenario);


export const BASIC_SCENARIOS: readonly Scenario[] = [
  ...parentScenarios,
  ...enterScenarios,
  ...relativeScenarios,
  ...spaceScenarios,
  ...invalidScenarios,
  ...bareCdScenarios,
  ...whereScenarios,
  ...listScenarios,
  ...recallScenarios,
  ...readScenarios,
  ...searchScenarios,
  ...seededScenarios,
];
