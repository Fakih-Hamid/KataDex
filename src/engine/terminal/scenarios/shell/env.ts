/** env.show-var, env.set-var, env.list, env.path, env.persist, env.alias (module 09). */
import type { Scenario } from '../types.ts';
import { aliasAbsent, aliasDefined, BASH, CMD, goal, NOT_CMD, notPrinted, pathHas, pathLost, POSIX, printed, PWSH, rcMatches, WINDOWS } from './common.ts';

// ───────────────────────────── env.show-var ─────────────────────────────

const showVar: Scenario[] = [
  goal({
    id: 'term-09-show-var-a',
    skill: 'env.show-var',
    module: '09',
    fixture: 'shell-project',
    goal: 'Print your user name, read from the environment.',
    checks: [printed('^user$', 'your user name is printed')],
    misconceptions: [{ code: 'name-without-sigil', text: 'Without $ (or %…% in cmd.exe) the variable name is printed as plain text.', when: { check: printed('^(USER|USERNAME)$', 'the name itself printed') } }],
    traps: [
      { profiles: POSIX, steps: ['echo USER'], misconception: 'name-without-sigil' },
      { profiles: CMD, steps: ['echo USERNAME'], misconception: 'name-without-sigil' },
    ],
    concept: 'A variable holds a value; a special mark asks the shell to read it.',
    partial: { bash: 'Put $ before the variable name USER.', cmd: 'Wrap the variable name USERNAME in % signs.', pwsh: 'Environment variables are read as $env:NAME.' },
    worked: { bash: 'echo "$USER"', cmd: 'echo %USERNAME%', pwsh: '$env:USERNAME' },
    solution: { bash: ['echo "$USER"'], cmd: ['echo %USERNAME%'], pwsh: ['$env:USERNAME'] },
  }),
  goal({
    id: 'term-09-show-var-b',
    skill: 'env.show-var',
    module: '09',
    fixture: 'shell-project',
    goal: 'Print the path of your home folder from its environment variable.',
    checks: [printed(String.raw`^(/home/user|/Users/user|C:\\Users\\user)$`, 'the home path is printed')],
    misconceptions: [
      { code: 'single-quotes-no-expansion', text: 'Single quotes print $HOME as typed; use double quotes or none.', when: { check: printed(String.raw`\$HOME`, '$HOME printed') }, only: POSIX },
      { code: 'cmd-has-no-home', text: 'cmd.exe has no HOME variable: your home folder is %USERPROFILE%.', when: { check: printed('%HOME%', '%HOME% printed') }, only: CMD },
    ],
    traps: [
      { profiles: POSIX, steps: ["echo '$HOME'"], misconception: 'single-quotes-no-expansion' },
      { profiles: CMD, steps: ['echo %HOME%'], misconception: 'cmd-has-no-home' },
    ],
    concept: 'The home folder is stored in a variable: HOME on Unix, USERPROFILE on Windows.',
    partial: { bash: 'echo "$HOME"', cmd: 'echo %USERPROFILE%', pwsh: '$env:USERPROFILE' },
    worked: { bash: 'echo "$HOME"', cmd: 'echo %USERPROFILE%', pwsh: '$env:USERPROFILE' },
    solution: { bash: ['echo "$HOME"'], cmd: ['echo %USERPROFILE%'], pwsh: ['$env:USERPROFILE'] },
  }),
  goal({
    id: 'term-09-show-var-c',
    skill: 'env.show-var',
    module: '09',
    fixture: 'shell-project',
    goal: 'Show the value of PATH, the list of folders searched for programs.',
    checks: [printed(String.raw`(/usr/bin|C:\\Windows\\system32)`, 'the PATH folders are printed', undefined, true)],
    misconceptions: [{ code: 'variable-is-not-a-command', text: 'A bare variable name is run as a command; read its value with $PATH ($env:PATH).', when: { errorCode: 'command-not-found' } }],
    traps: [
      { profiles: BASH, steps: ['PATH'], misconception: 'variable-is-not-a-command' },
      { profiles: PWSH, steps: ['PATH'], misconception: 'variable-is-not-a-command' },
    ],
    concept: 'PATH is a variable like any other; print it to read it.',
    partial: { bash: 'echo "$PATH"', cmd: 'echo %PATH% (or the path command)', pwsh: '$env:PATH' },
    worked: { bash: 'echo "$PATH"', cmd: 'echo %PATH%', pwsh: '$env:PATH' },
    solution: { bash: ['echo "$PATH"'], cmd: ['echo %PATH%'], pwsh: ['$env:PATH'] },
  }),
];

// ───────────────────────────── env.set-var ─────────────────────────────

const setVar: Scenario[] = [
  goal({
    id: 'term-09-set-var-a',
    skill: 'env.set-var',
    module: '09',
    fixture: 'shell-project',
    goal: 'Set API_URL to https://lab.example for the programs you start.',
    checks: [{ kind: 'envVar', name: 'API_URL', value: 'https://lab.example', exported: true, label: 'API_URL is in the environment' }],
    misconceptions: [{ code: 'set-without-export', text: 'Without export the variable stays inside this shell; programs you start do not see it.', when: { check: { kind: 'envVar', name: 'API_URL', label: 'API_URL is set' } }, only: POSIX }],
    traps: [{ profiles: POSIX, steps: ['API_URL=https://lab.example'], misconception: 'set-without-export' }],
    concept: 'Environment variables are passed down to the programs a shell starts.',
    partial: { bash: 'export NAME=value', cmd: 'set NAME=value (no spaces around =)', pwsh: "$env:NAME = 'value'" },
    worked: { bash: 'export API_URL=https://lab.example', cmd: 'set API_URL=https://lab.example', pwsh: "$env:API_URL = 'https://lab.example'" },
    solution: { bash: ['export API_URL=https://lab.example'], cmd: ['set API_URL=https://lab.example'], pwsh: ["$env:API_URL = 'https://lab.example'"] },
  }),
  goal({
    id: 'term-09-set-var-b',
    skill: 'env.set-var',
    module: '09',
    fixture: 'shell-project',
    goal: 'Set GREETING to hello world, space included.',
    checks: [{ kind: 'envVar', name: 'GREETING', value: 'hello world', label: 'GREETING is hello world' }],
    misconceptions: [
      { code: 'unquoted-value-splits', text: 'Unquoted, the space ends the value: GREETING got only hello.', when: { check: { kind: 'envVar', name: 'GREETING', value: 'hello', label: 'GREETING is hello' } }, only: POSIX },
      { code: 'cmd-spaces-around-equals', text: 'cmd.exe keeps spaces around = in the name and the value: write set GREETING=hello world.', when: { check: { kind: 'envVar', name: 'GREETING ', label: 'a variable named "GREETING " exists' } }, only: CMD },
    ],
    traps: [
      { profiles: POSIX, steps: ['export GREETING=hello world'], misconception: 'unquoted-value-splits' },
      { profiles: CMD, steps: ['set GREETING = hello world'], misconception: 'cmd-spaces-around-equals' },
    ],
    concept: 'A value with a space must be kept together.',
    partial: { bash: 'Quote the value.', cmd: 'cmd.exe takes everything after = literally; no spaces around =.', pwsh: 'Quote the value.' },
    worked: { bash: "export GREETING='hello world'", cmd: 'set GREETING=hello world', pwsh: "$env:GREETING = 'hello world'" },
    solution: { bash: ["export GREETING='hello world'"], cmd: ['set GREETING=hello world'], pwsh: ["$env:GREETING = 'hello world'"] },
  }),
  goal({
    id: 'term-09-set-var-c',
    skill: 'env.set-var',
    module: '09',
    fixture: 'shell-project',
    profiles: ['linux-bash', 'macos-zsh', 'windows-cmd'],
    goal: 'Set DEBUG to 1, print it, then remove it again.',
    checks: [printed('^1$', 'DEBUG was printed'), { kind: 'envVar', name: 'DEBUG', absent: true, label: 'DEBUG is gone' }],
    misconceptions: [{ code: 'unset-takes-a-name', text: 'unset takes the name (unset DEBUG), not $DEBUG, which is its value.', when: { check: { kind: 'envVar', name: 'DEBUG', label: 'DEBUG still set' } }, only: POSIX }],
    traps: [{ profiles: POSIX, steps: ['export DEBUG=1', 'echo $DEBUG', 'unset $DEBUG'], misconception: 'unset-takes-a-name' }],
    concept: 'A variable can be removed as easily as it is set.',
    partial: { bash: 'unset NAME removes it.', cmd: 'set NAME= (nothing after =) removes it.', pwsh: '$env:NAME = $null removes it.' },
    worked: { bash: 'unset DEBUG', cmd: 'set DEBUG=', pwsh: '$env:DEBUG = $null' },
    solution: { bash: ['export DEBUG=1', 'echo $DEBUG', 'unset DEBUG'], cmd: ['set DEBUG=1', 'echo %DEBUG%', 'set DEBUG='], pwsh: ["$env:DEBUG = '1'", '$env:DEBUG', '$env:DEBUG = $null'] },
  }),
];

// ───────────────────────────── env.list ─────────────────────────────

const ALL_VARS = String.raw`^(PATH|Path)[=\s]`;

const listVars: Scenario[] = [
  goal({
    id: 'term-09-list-a',
    skill: 'env.list',
    module: '09',
    fixture: 'shell-project',
    goal: 'List all the environment variables of this session.',
    checks: [printed(String.raw`^(HOME=|USERPROFILE[=\s])`, 'the home variable is in the list'), printed(ALL_VARS, 'PATH is in the list')],
    misconceptions: [{ code: 'env-is-unix', text: 'env and printenv are Unix commands; cmd.exe lists with set, PowerShell with Get-ChildItem Env:.', when: { errorCode: 'command-not-found' }, only: WINDOWS }],
    traps: [
      { profiles: CMD, steps: ['env'], misconception: 'env-is-unix' },
      { profiles: PWSH, steps: ['printenv'], misconception: 'env-is-unix' },
    ],
    concept: 'Every session carries a set of NAME=value pairs.',
    partial: { bash: 'env (or printenv) prints them all.', cmd: 'set with no argument prints them all.', pwsh: 'The Env: drive holds them: list it.' },
    worked: { bash: 'env', cmd: 'set', pwsh: 'Get-ChildItem Env:' },
    solution: { bash: ['env'], cmd: ['set'], pwsh: ['Get-ChildItem Env:'] },
  }),
  goal({
    id: 'term-09-list-b',
    skill: 'env.list',
    module: '09',
    fixture: 'shell-project',
    goal: 'List only the variables whose name starts with HOME.',
    checks: [printed(String.raw`^(HOME=|HOMEPATH)`, 'the HOME variables are listed'), notPrinted(ALL_VARS, 'PATH is not listed')],
    misconceptions: [{ code: 'listed-every-variable', text: 'That listed every variable; filter by name (grep ^HOME, set HOME, Env:HOME*).', when: { check: printed(ALL_VARS, 'PATH listed') } }],
    traps: [
      { profiles: BASH, steps: ['env'], misconception: 'listed-every-variable' },
      { profiles: CMD, steps: ['set'], misconception: 'listed-every-variable' },
      { profiles: PWSH, steps: ['Get-ChildItem Env:'], misconception: 'listed-every-variable' },
    ],
    concept: 'Filter the list by the beginning of the name.',
    partial: { bash: "Pipe env into grep '^HOME'.", cmd: 'set NAME lists the variables starting with NAME.', pwsh: 'Env:HOME* uses a wildcard on the Env: drive.' },
    worked: { bash: "env | grep '^HOME'", cmd: 'set HOME', pwsh: 'Get-ChildItem Env:HOME*' },
    solution: { bash: ["env | grep '^HOME'"], cmd: ['set HOME'], pwsh: ['Get-ChildItem Env:HOME*'] },
  }),
  goal({
    id: 'term-09-list-c',
    skill: 'env.list',
    module: '09',
    fixture: 'shell-project',
    goal: 'Show the variables whose value mentions user.',
    checks: [{ kind: 'usedPipe', label: 'the list went through a filter' }, printed(String.raw`(HOME=/(home|Users)/user|USERPROFILE.*user)`, 'the home variable is shown')],
    misconceptions: [{ code: 'env-is-not-a-file', text: 'env is a command, not a file: pipe its output into grep.', when: { errorCode: 'no-such-path' }, only: POSIX }],
    traps: [{ profiles: BASH, steps: ['grep user env'], misconception: 'env-is-not-a-file' }],
    concept: 'The list is text (or objects in PowerShell): filter it on the value.',
    partial: { bash: 'env | grep user', cmd: 'set | findstr user', pwsh: "Get-ChildItem Env: | Where-Object Value -like '*user*'" },
    worked: { bash: 'env | grep user', cmd: 'set | findstr user', pwsh: "Get-ChildItem Env: | Where-Object Value -like '*user*'" },
    solution: { bash: ['env | grep user'], cmd: ['set | findstr user'], pwsh: ["Get-ChildItem Env: | Where-Object Value -like '*user*'"] },
  }),
];

// ───────────────────────────── env.path ─────────────────────────────

const pathLostRule = { code: 'path-replaced', text: 'PATH lost its system folders: keep the old value by adding $PATH (%PATH%) inside double quotes.', when: { check: pathLost } };

const pathScenarios: Scenario[] = [
  goal({
    id: 'term-09-path-a',
    skill: 'env.path',
    module: '09',
    fixture: 'shell-project',
    goal: 'Put the bin folder of your home at the front of PATH, then run hello.',
    checks: [pathHas('bin', 'bin is first on PATH', true), printed('^Hello from bin$', 'hello ran')],
    misconceptions: [pathLostRule],
    traps: [
      { profiles: POSIX, steps: ['export PATH=$HOME/bin'], misconception: 'path-replaced' },
      { profiles: CMD, steps: ['set PATH=%USERPROFILE%\\bin'], misconception: 'path-replaced' },
    ],
    concept: 'PATH is a list of folders separated by : (; on Windows), searched in order.',
    partial: { bash: 'Write the new folder, a colon, then the old $PATH.', cmd: 'Write the new folder, a semicolon, then the old %PATH%.', pwsh: 'Assign "$env:USERPROFILE\\bin;$env:PATH" to $env:PATH.' },
    worked: { bash: 'export PATH="$HOME/bin:$PATH"', cmd: 'set PATH=%USERPROFILE%\\bin;%PATH%', pwsh: '$env:PATH = "$env:USERPROFILE\\bin;$env:PATH"' },
    solution: { bash: ['export PATH="$HOME/bin:$PATH"', 'hello'], cmd: ['set PATH=%USERPROFILE%\\bin;%PATH%', 'hello'], pwsh: ['$env:PATH = "$env:USERPROFILE\\bin;$env:PATH"', 'hello'] },
  }),
  goal({
    id: 'term-09-path-b',
    skill: 'env.path',
    module: '09',
    fixture: 'shell-project',
    goal: 'Add ~/bin at the end of PATH, keeping the rest, then run hello.',
    checks: [pathHas('bin', 'bin is on PATH'), printed('^Hello from bin$', 'hello ran')],
    misconceptions: [pathLostRule],
    traps: [{ profiles: POSIX, steps: ["export PATH='$PATH:$HOME/bin'"], misconception: 'path-replaced' }],
    concept: 'Appending puts the new folder last: earlier folders still win.',
    partial: { bash: 'Old $PATH first, then a colon and the new folder, in double quotes.', cmd: 'Old %PATH% first, then a semicolon and the new folder.', pwsh: '"$env:PATH;$env:USERPROFILE\\bin"' },
    worked: { bash: 'export PATH="$PATH:$HOME/bin"', cmd: 'set PATH=%PATH%;%USERPROFILE%\\bin', pwsh: '$env:PATH = "$env:PATH;$env:USERPROFILE\\bin"' },
    solution: { bash: ['export PATH="$PATH:$HOME/bin"', 'hello'], cmd: ['set PATH=%PATH%;%USERPROFILE%\\bin', 'hello'], pwsh: ['$env:PATH = "$env:PATH;$env:USERPROFILE\\bin"', 'hello'] },
  }),
  goal({
    id: 'term-09-path-c',
    skill: 'env.path',
    module: '09',
    fixture: 'shell-project',
    goal: 'Make ~/bin/hello findable, then show the path the shell finds.',
    checks: [pathHas('bin', 'bin is on PATH'), printed(String.raw`user[/\\]bin[/\\]hello(\.cmd)?`, 'the path of hello is on screen', undefined, true)],
    misconceptions: [{ code: 'not-on-path-yet', text: 'hello is not on PATH yet, so the lookup cannot find it; add ~/bin to PATH first.', when: { any: [{ commandRan: 'which' }, { commandRan: 'Get-Command' }, { commandRan: 'where' }] } }],
    traps: [
      { profiles: POSIX, steps: ['which hello'], misconception: 'not-on-path-yet' },
      { profiles: PWSH, steps: ['Get-Command hello'], misconception: 'not-on-path-yet' },
    ],
    concept: 'A program is found by name only when its folder is on PATH.',
    partial: { bash: 'Extend PATH, then ask which.', cmd: 'Extend PATH, then ask where.', pwsh: 'Extend $env:PATH, then ask Get-Command.' },
    worked: { bash: 'export PATH="$HOME/bin:$PATH"; which hello', cmd: 'set PATH=%USERPROFILE%\\bin;%PATH% & where hello', pwsh: '$env:PATH = "$env:USERPROFILE\\bin;$env:PATH"; Get-Command hello' },
    solution: { bash: ['export PATH="$HOME/bin:$PATH"', 'which hello'], cmd: ['set PATH=%USERPROFILE%\\bin;%PATH%', 'where hello'], pwsh: ['$env:PATH = "$env:USERPROFILE\\bin;$env:PATH"', 'Get-Command hello'] },
  }),
  goal({
    id: 'term-09-path-d',
    skill: 'env.path',
    module: '09',
    fixture: 'shell-project',
    profiles: WINDOWS,
    goal: 'Add C:\\Tools at the end of PATH for this window only.',
    checks: [pathHas('C:\\Tools', 'C:\\Tools is on PATH'), pathHas('C:\\Windows\\system32', 'the system folders are still there')],
    misconceptions: [pathLostRule],
    traps: [{ profiles: CMD, steps: ['set PATH=C:\\Tools'], misconception: 'path-replaced' }],
    concept: 'On Windows the folders of PATH are separated by ;.',
    partial: { bash: 'This task is for Windows.', cmd: 'Old %PATH%, then ;C:\\Tools.', pwsh: "+= adds ';C:\\Tools' to the end of $env:PATH." },
    worked: { bash: 'This task is for Windows.', cmd: 'set PATH=%PATH%;C:\\Tools', pwsh: "$env:PATH += ';C:\\Tools'" },
    solution: { bash: [], cmd: ['set PATH=%PATH%;C:\\Tools'], pwsh: ["$env:PATH += ';C:\\Tools'"] },
  }),
];

// ───────────────────────────── env.persist ─────────────────────────────

const PS_PERSIST = `echo '$env:EDITOR = "notepad"' >> $PROFILE`;

const persist: Scenario[] = [
  goal({
    id: 'term-09-persist-a',
    skill: 'env.persist',
    module: '09',
    fixture: 'shell-project',
    goal: 'Make EDITOR=vim (notepad on Windows) stick for new sessions.',
    checks: [
      { kind: 'envPersisted', name: 'EDITOR', where: 'rc', label: 'the startup file sets EDITOR', only: NOT_CMD },
      { kind: 'envPersisted', name: 'EDITOR', where: 'user', label: 'EDITOR is saved for your account', only: CMD },
    ],
    misconceptions: [
      { code: 'session-only', text: 'That lasts only for this session; a line in the startup file (or setx) is read by every new one.', when: { check: { kind: 'envVar', name: 'EDITOR', value: 'vim', label: 'EDITOR is vim now' } }, only: POSIX },
      { code: 'session-only', text: 'That lasts only for this session; a line in the startup file (or setx) is read by every new one.', when: { check: { kind: 'envVar', name: 'EDITOR', value: 'notepad', label: 'EDITOR is notepad now' } }, only: WINDOWS },
    ],
    traps: [
      { profiles: POSIX, steps: ['export EDITOR=vim'], misconception: 'session-only' },
      { profiles: CMD, steps: ['set EDITOR=notepad'], misconception: 'session-only' },
      { profiles: PWSH, steps: ["$env:EDITOR = 'notepad'"], misconception: 'session-only' },
    ],
    concept: 'A new session starts from scratch, then reads a startup file (or the saved user environment on Windows).',
    partial: { bash: "Append the export line to ~/.bashrc with >>.", zsh: 'Append the export line to ~/.zshrc with >>.', cmd: 'setx saves a variable for your account.', pwsh: 'Append the assignment to $PROFILE with >>.' },
    worked: { bash: "echo 'export EDITOR=vim' >> ~/.bashrc", zsh: "echo 'export EDITOR=vim' >> ~/.zshrc", cmd: 'setx EDITOR notepad', pwsh: PS_PERSIST },
    solution: { bash: ["echo 'export EDITOR=vim' >> ~/.bashrc"], zsh: ["echo 'export EDITOR=vim' >> ~/.zshrc"], cmd: ['setx EDITOR notepad'], pwsh: [PS_PERSIST] },
  }),
  goal({
    id: 'term-09-persist-b',
    skill: 'env.persist',
    module: '09',
    fixture: 'shell-project',
    profiles: NOT_CMD,
    goal: 'Make the shortcut ll permanent, so it exists in every new session.',
    checks: [rcMatches(String.raw`^\s*(alias ll=|Set-Alias ll )`, 'the startup file defines ll')],
    misconceptions: [{ code: 'alias-session-only', text: 'An alias typed at the prompt lasts only for this session; write it into the startup file.', when: { check: aliasDefined('ll', 'll is defined now') } }],
    traps: [
      { profiles: POSIX, steps: ["alias ll='ls -la'"], misconception: 'alias-session-only' },
      { profiles: PWSH, steps: ['Set-Alias ll Get-ChildItem'], misconception: 'alias-session-only' },
    ],
    concept: 'Aliases live in the session; the startup file recreates them each time.',
    partial: { bash: "Append alias ll='ls -la' to ~/.bashrc.", zsh: "Append alias ll='ls -la' to ~/.zshrc.", cmd: 'doskey macros need an AutoRun entry: not practised here.', pwsh: 'Append Set-Alias ll Get-ChildItem to $PROFILE.' },
    worked: { bash: `echo "alias ll='ls -la'" >> ~/.bashrc`, zsh: `echo "alias ll='ls -la'" >> ~/.zshrc`, cmd: 'doskey ll=dir /a $*', pwsh: "echo 'Set-Alias ll Get-ChildItem' >> $PROFILE" },
    solution: { bash: [`echo "alias ll='ls -la'" >> ~/.bashrc`], zsh: [`echo "alias ll='ls -la'" >> ~/.zshrc`], cmd: [], pwsh: ["echo 'Set-Alias ll Get-ChildItem' >> $PROFILE"] },
  }),
  goal({
    id: 'term-09-persist-c',
    skill: 'env.persist',
    module: '09',
    fixture: 'shell-project',
    goal: 'Make EDITOR=vim (notepad on Windows) stick, and set it now too.',
    checks: [
      { kind: 'envPersisted', name: 'EDITOR', where: 'rc', label: 'the startup file sets EDITOR', only: NOT_CMD },
      { kind: 'envPersisted', name: 'EDITOR', where: 'user', label: 'EDITOR is saved for your account', only: CMD },
      { kind: 'envVar', name: 'EDITOR', value: 'vim', label: 'EDITOR is vim in this session', only: POSIX },
      { kind: 'envVar', name: 'EDITOR', value: 'notepad', label: 'EDITOR is notepad in this session', only: WINDOWS },
    ],
    misconceptions: [
      { code: 'rc-read-at-start', text: 'The startup file is read when a session starts; source it (. $PROFILE) to load it now.', when: { check: { kind: 'envPersisted', name: 'EDITOR', where: 'rc', label: 'saved in the rc file' } }, only: NOT_CMD },
      { code: 'setx-not-current', text: 'setx saves for new windows only; this window still needs set EDITOR=notepad.', when: { check: { kind: 'envPersisted', name: 'EDITOR', where: 'user', label: 'saved with setx' } }, only: CMD },
    ],
    traps: [
      { profiles: BASH, steps: ["echo 'export EDITOR=vim' >> ~/.bashrc"], misconception: 'rc-read-at-start' },
      { profiles: ['macos-zsh'], steps: ["echo 'export EDITOR=vim' >> ~/.zshrc"], misconception: 'rc-read-at-start' },
      { profiles: CMD, steps: ['setx EDITOR notepad'], misconception: 'setx-not-current' },
    ],
    concept: 'Saving a setting and loading it in the current session are two steps.',
    partial: { bash: 'Append to ~/.bashrc, then source ~/.bashrc.', zsh: 'Append to ~/.zshrc, then source ~/.zshrc.', cmd: 'setx for later windows, set for this one.', pwsh: 'Append to $PROFILE, then dot-source it: . $PROFILE' },
    worked: { bash: "echo 'export EDITOR=vim' >> ~/.bashrc && source ~/.bashrc", zsh: "echo 'export EDITOR=vim' >> ~/.zshrc && source ~/.zshrc", cmd: 'setx EDITOR notepad & set EDITOR=notepad', pwsh: `${PS_PERSIST}; . $PROFILE` },
    solution: {
      bash: ["echo 'export EDITOR=vim' >> ~/.bashrc && source ~/.bashrc"],
      zsh: ["echo 'export EDITOR=vim' >> ~/.zshrc && source ~/.zshrc"],
      cmd: ['setx EDITOR notepad', 'set EDITOR=notepad'],
      pwsh: [PS_PERSIST, '. $PROFILE'],
    },
  }),
  goal({
    id: 'term-09-persist-d',
    skill: 'env.persist',
    module: '09',
    fixture: 'shell-project',
    profiles: PWSH,
    goal: 'In Notepad, add $env:EDITOR = "notepad" to your PowerShell profile.',
    checks: [{ kind: 'envPersisted', name: 'EDITOR', where: 'rc', label: 'the profile sets EDITOR' }],
    misconceptions: [{ code: 'session-only', text: 'That lasts only for this session; a line in $PROFILE is read by every new one.', when: { check: { kind: 'envVar', name: 'EDITOR', value: 'notepad', label: 'EDITOR is notepad now' } } }],
    traps: [{ profiles: PWSH, steps: ["$env:EDITOR = 'notepad'"], misconception: 'session-only' }],
    concept: '$PROFILE is a script PowerShell runs at the start of every session.',
    partial: 'notepad $PROFILE (say yes to create it), type the line, Ctrl+S, close.',
    worked: { bash: 'This task is for PowerShell.', cmd: 'This task is for PowerShell.', pwsh: 'notepad $PROFILE' },
    solution: { bash: [], cmd: [], pwsh: ['notepad $PROFILE', 'y', '$env:EDITOR = "notepad"', '^S', '^W'] },
  }),
];

// ───────────────────────────── env.alias ─────────────────────────────

const LISTING = [printed(String.raw`\.env\b`, 'the listing with hidden entries is on screen', POSIX), printed(String.raw`README\.md`, 'the listing is on screen', PWSH), printed(String.raw`desktop\.ini`, 'the listing with hidden entries is on screen', CMD)];

const aliasScenarios: Scenario[] = [
  goal({
    id: 'term-09-alias-a',
    skill: 'env.alias',
    module: '09',
    fixture: 'shell-project',
    start: '~/project',
    goal: 'Create a shortcut named ll for a detailed listing, then use it.',
    checks: [aliasDefined('ll', 'll is defined'), ...LISTING],
    misconceptions: [
      { code: 'alias-no-spaces', text: 'alias takes name=value with no spaces around =.', when: { commandRan: 'alias' }, only: POSIX },
      { code: 'ps-alias-one-command', text: 'A PowerShell alias names one command without parameters; use a function for options.', when: { commandRan: 'Set-Alias' }, only: PWSH },
    ],
    traps: [
      { profiles: BASH, steps: ["alias ll = 'ls -la .'"], misconception: 'alias-no-spaces' },
      { profiles: PWSH, steps: ['Set-Alias ll "Get-ChildItem -Force"', 'll'], misconception: 'ps-alias-one-command' },
    ],
    concept: 'An alias is a short name that stands for a longer command.',
    partial: { bash: "alias ll='ls -la .'", cmd: 'doskey ll=dir /a $*', pwsh: 'A function can carry parameters: function ll { … @args }' },
    worked: { bash: "alias ll='ls -la .'", cmd: 'doskey ll=dir /a $*', pwsh: 'function ll { Get-ChildItem -Force @args }' },
    solution: { bash: ["alias ll='ls -la .'", 'll'], cmd: ['doskey ll=dir /a $*', 'll'], pwsh: ['function ll { Get-ChildItem -Force @args }', 'll'] },
  }),
  goal({
    id: 'term-09-alias-b',
    skill: 'env.alias',
    module: '09',
    fixture: 'shell-project',
    goal: 'Create the shortcut la for a listing with hidden entries; list yours.',
    checks: [
      aliasDefined('la', 'la is defined'),
      printed("^(alias )?la='ls -A'$", 'la is in the alias list', POSIX),
      printed(String.raw`Alias\s+la -> Get-ChildItem`, 'la is in the alias list', PWSH),
      printed(String.raw`^la=dir /a \$\*$`, 'la is in the macro list', CMD),
    ],
    misconceptions: [{ code: 'set-is-not-a-shortcut', text: 'set makes a variable; doskey makes a command shortcut.', when: { check: { kind: 'envVar', name: 'la', label: 'a variable la exists' } }, only: CMD }],
    traps: [{ profiles: CMD, steps: ['set la=dir /a', 'doskey /macros'], misconception: 'set-is-not-a-shortcut' }],
    concept: 'The shell can list the shortcuts it knows.',
    partial: { bash: 'alias with no argument lists them.', cmd: 'doskey /macros lists them.', pwsh: 'Get-Alias NAME shows one.' },
    worked: { bash: "alias la='ls -A'; alias", cmd: 'doskey la=dir /a $* & doskey /macros', pwsh: 'Set-Alias la Get-ChildItem; Get-Alias la' },
    solution: { bash: ["alias la='ls -A'", 'alias'], cmd: ['doskey la=dir /a $*', 'doskey /macros'], pwsh: ['Set-Alias la Get-ChildItem', 'Get-Alias la'] },
  }),
  goal({
    id: 'term-09-alias-c',
    skill: 'env.alias',
    module: '09',
    fixture: 'shell-project',
    start: '~/project',
    goal: 'Define ll, use it once, then remove it.',
    checks: [...LISTING, aliasAbsent('ll', 'll is no longer defined')],
    misconceptions: [{ code: 'shortcut-still-defined', text: 'The shortcut is still defined: unalias ll (Remove-Alias ll, doskey ll=) removes it.', when: { check: aliasDefined('ll', 'll still defined') } }],
    traps: [
      { profiles: BASH, steps: ["alias ll='ls -la .'", 'll', 'unset ll'], misconception: 'shortcut-still-defined' },
      { profiles: CMD, steps: ['doskey ll=dir /a $*', 'll', 'set ll='], misconception: 'shortcut-still-defined' },
    ],
    concept: 'Shortcuts can be removed as well as created.',
    partial: { bash: 'unalias NAME removes an alias (unset is for variables).', cmd: 'doskey NAME= with nothing after = removes a macro.', pwsh: 'Remove-Alias NAME removes an alias.' },
    worked: { bash: 'unalias ll', cmd: 'doskey ll=', pwsh: 'Remove-Alias ll' },
    solution: { bash: ["alias ll='ls -la .'", 'll', 'unalias ll'], cmd: ['doskey ll=dir /a $*', 'll', 'doskey ll='], pwsh: ['Set-Alias ll Get-ChildItem', 'll', 'Remove-Alias ll'] },
  }),
  goal({
    id: 'term-09-alias-d',
    skill: 'env.alias',
    module: '09',
    fixture: 'shell-project',
    start: '~/project',
    profiles: POSIX,
    goal: "Make ll a shortcut for 'ls -la'.",
    checks: [aliasDefined('ll', 'll stands for ls -la', 'ls -la')],
    misconceptions: [{ code: 'alias-no-spaces', text: 'alias takes name=value with no spaces around =.', when: { commandRan: 'alias' } }],
    traps: [{ profiles: BASH, steps: ["alias ll = 'ls -la'"], misconception: 'alias-no-spaces' }],
    concept: 'An alias is a short name that stands for a longer command.',
    partial: "alias NAME='COMMAND', with no spaces around =.",
    worked: { bash: "alias ll='ls -la'", cmd: 'doskey ll=dir /a $*', pwsh: 'function ll { Get-ChildItem -Force @args }' },
    solution: { bash: ["alias ll='ls -la'"], cmd: [], pwsh: [] },
  }),
];

export const ENV_SCENARIOS: readonly Scenario[] = [...showVar, ...setVar, ...listVars, ...pathScenarios, ...persist, ...aliasScenarios];
