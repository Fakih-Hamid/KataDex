# Terminal command families: how to add commands and katas

This guide is for the engineers who each own one **command family** of the terminal track. The
foundation (shell language, world, registry, goal scenarios, kata UI) is shared. A family adds
commands, scenarios and content **without editing shared files**. `files` is the finished pilot:
copy its patterns.

| Family | Skills (prefix after `terminal.`) | Engine module | Scenarios | Content |
| --- | --- | --- | --- | --- |
| files (pilot, done) | `files.*` | `families/files.ts` + `families/files/` | `scenarios/files.ts` | `terminal-files.json` |
| text | `read.*` `text.*` `search.*` `data.*` `objects.*` `streams.*` | `families/text.ts` | `scenarios/text.ts` | `terminal-text.json` |
| shell | `help.*` `session.*` `history.*` `names.*` `find.*` `env.*` `script.*` | `families/shell.ts` | `scenarios/shell.ts` | `terminal-shell.json` |
| system | `perms.*` `proc.*` `service.*` `logs.*` `disk.*` `sys.*` | `families/system.ts` | `scenarios/system.ts` | `terminal-system.json` |
| network | `net.*` `http.*` `ssh.*` | `families/network.ts` | `scenarios/network.ts` | `terminal-network.json` |
| tools | `git.*` `pkg.*` `docker.*` `archive.*` `backup.*` | `families/tools.ts` | `scenarios/tools.ts` | `terminal-tools.json` |

Paths are relative to `src/engine/terminal/` (engine) and `src/content/skills/` (content).
`terminal.json` keeps the twelve practised fundamentals (navigation, `history.recall`, `read.file`,
three `search.*`). Their commands live in the profile files (`profiles/*.ts`), which belong to the
foundation, not to a family.

## 1. Ground rules

- The engine is pure TypeScript. No DOM, no `Date.now`, no `Math.random`: use `run.now`
  (fixture clock, `2025-06-15 09:00`) and seeded variants. Never execute learner input.
- Learner input is parsed, never evaluated. Anything not modelled must say so: call
  `run.unsupported(reason)` for a whole command or option, and `run.note(text)` for a partial
  simulation that still did something. Never print invented output silently.
- **Privacy fixtures only:** account `user`, host `lab`, domain `lab.example`, homes `/home/user`,
  `/Users/user`, `C:\Users\user`, documentation IP ranges (192.0.2.0/24, 198.51.100.0/24,
  203.0.113.0/24). No real names, emails, hostnames, keys or tokens. Fake key material must be
  obviously fake (for example `AAAAexampleKEY`). `npm run check:privacy` enforces this.
- Four profiles: `linux-bash` (GNU userland), `macos-zsh` (BSD userland), `windows-pwsh`
  (PowerShell 7.4), `windows-cmd`. Every message must use the real wording of that shell.
- The UI stays light: one-sentence feedback, details behind disclosures.

## 2. The family module and the registry

A family is a `CommandFamily` (`families/types.ts`):

```ts
export const textFamily: CommandFamily = {
  id: 'text',
  owner: 'text-family engineer',          // a role, never a person
  skills: ['read.', 'text.', 'search.', 'data.', 'objects.', 'streams.'],
  posix: (flavor) => ({ wc: wcCommand(flavor), sort: sortCommand(flavor) }),   // bash + zsh
  pwsh: () => ({ cmdlets: { 'measure-object': measureObject }, aliases: { measure: 'Measure-Object' },
                 help: { 'Measure-Object': { synopsis: '…', syntax: '…' } }, modules: { 'Measure-Object': 'Microsoft.PowerShell.Utility' } }),
  cmd: () => ({ sort: cmdSort }),          // keys in lower case
  checks: { sortedOutput: ({ state, events }, params) => … },     // custom goal checks
  truths: { lineCount: ({ state }, params) => … },                // custom question truths
};
```

The registry (`families/index.ts`) merges families in a fixed order, core → files → text → shell
→ system → network → tools. A family entry **replaces** a profile's built-in command of the same
name. Two families defining the same name is a collision, and `familyCollisions()` must stay
empty (a test checks it). `familyForSkill('terminal.git.commit')` maps a skill to its family.

The placeholder modules already exist and are registered. You only fill in your tables. For a
large family, split the dialects as the pilot does: `families/<family>/posix.ts`, `pwsh.ts`,
`cmd.ts`, `shared.ts`.

Commands that are real on the system but not simulated yet already give an honest notice ("X is
a real command on this system, but the simulator does not cover it yet."). The lists are in
`families/known.ts`. When you implement a command, remove its name from that list.

## 3. Writing a command

A command is a `CommandDef` (`profiles/profile.ts`):

```ts
function rmdirCommand(flavor: PosixFlavor): CommandDef {
  return {
    meta: { name: 'rmdir', kind: 'external', verification: 'partial-simulation', omitted: ['--ignore-fail-on-non-empty'] },
    pathArgs: dashFreeArgs,                      // which arguments name paths (tree highlighting)
    run(args, run) {
      const parsed = parsePosix(args, { flags: 'pv', long: { parents: 'p', verbose: 'v' } });
      if (!parsed.ok) return reportPosixBadOption(flavor, 'rmdir', parsed, USAGE.rmdir, run);
      …
      if (node.children.length > 0) {
        fail(run, 'not-empty', `rmdir: failed to remove ${q(typed)}: Directory not empty`, `rmdir: ${typed}: Directory not empty`, flavor);
        return;
      }
      …
      emitFs(run, { removed });                  // semantic event for the UI and the grader
    },
  };
}
```

`meta.omitted` lists what the simulation leaves out. It appears in the profile info, so be honest.

### The `Run` context (`exec.ts`)

| Need | API |
| --- | --- |
| Print | `run.out(text)`, `run.err(text)`. Both follow redirections and pipes. `run.stdoutIsTerminal` is false inside a pipe or redirect (for example, `ls` then prints one name per line). |
| Read stdin | `run.stdin` (string or null), `run.inputLines()`. In PowerShell, `run.inputObjects` / `run.outObjects(objs)`. |
| Exit status | `run.status = n`. Use the real codes: GNU `rmdir` 1, BSD usage 64, bash syntax 2, cmd `%ERRORLEVEL%`. |
| Errors | `run.error(code, message)` emits a semantic `error` event (codes in `types.ts`: `no-such-path`, `not-empty`, `is-a-directory`, `omitted-directory`, `already-exists`, …). Always pair it with the printed text. |
| Paths | `run.resolve(token)` gives an absolute path. `run.find(token)` and `run.lookupPath(abs)` follow links. `entryAt` / `entryPath` (files/shared.ts) do not follow the final link. `run.canonical(abs)` gives the stored case. |
| Filesystem | `run.vfs = …` with the pure helpers in `vfs.ts` (`writeFile`, `mkdirRecursive`, `removeNode`, `makeLink`, `withMeta`, …), then `emitFs(run, { created, removed, modified, moved })`. |
| Questions | `run.confirm(text)` or `run.ask(text, { secret })`. See "Interactive prompts" below. |
| Environment | `run.getVar(name)`, `run.setVar(name, value, { exported })`, `run.unsetVar(name)`, `run.env`, `run.childEnv()`. |
| World | `run.world` (read) and `run.updateWorld((w) => ({ ...w, services: … }))` (write). |
| Long-running programs | `run.keepRunning({ name, command, handlesTerm, lockFile })`. The prompt stays hidden until Ctrl+C (`interrupt`) or Ctrl+Z (`suspend`, bash/zsh). Used by `sleep`, `tail -f`, `ping` without `-c`, `top`. |
| Honesty | `run.unsupported(reason, token?)` and `run.note(text)`. |
| Dialect | `run.dialect` (`bash`/`zsh`/`cmd`/`pwsh`), `run.windows`, `run.profile` (active; `linux-bash` while connected over ssh), `run.localProfile`. |

### Flags

- POSIX: `parsePosix(args, { flags: 'rRfiv', withValue: 'm', long: { recursive: 'r', force: 'f' } })`
  returns `{ flags: Set, order, values, operands }`, or `bad` for an unknown option. Report a
  bad option with `reportPosixBadOption` (GNU `invalid option -- 'x'` plus `Try '… --help'`, BSD
  `illegal option -- x` plus usage, status 64) and a missing operand with `reportPosixMissingOperand`.
- cmd: `parseCmdSwitches(args, ['S', 'Q', 'Y'])` (case-insensitive `/s`, `/S`, `/-Y`).
- PowerShell: `bindParams(args, specs)` from `profiles/pwsh-common.ts` (prefix matching,
  positional binding, switch parameters, the real error texts `A parameter cannot be found that
  matches parameter name 'X'.` and `A positional parameter cannot be found that accepts argument 'X'.`).
  `itemTable`, `itemRow`, `pwshMode` print `Get-ChildItem`-style tables.

### Error wording

Copy the exact text from the real tool, per userland:

| | GNU (bash) | BSD (zsh) | cmd.exe | PowerShell |
| --- | --- | --- | --- | --- |
| missing path | `rm: cannot remove 'x': No such file or directory` | `rm: x: No such file or directory` | `Could Not Find C:\…\x` | `Remove-Item: Cannot find path 'C:\…\x' because it does not exist.` |
| quoting | `'name'` (GNU quotes) | bare name | absolute path | absolute path in `'…'` |

Shell-level errors (redirection, unknown command, syntax) come from the interpreter, never from a
command.

### Events

Commands emit semantic events. The UI and the grader rely on these events and never parse the
printed text.

- Files: `fs-changed { created, removed?, modified?, moved? }`, `meta-changed`, `file-read`,
  `listing`, `path-resolved`, `cwd-changed` / `cwd-unchanged`, `location-shown`, `search`.
- Language (emitted by the interpreter): `command { name, invokedAs, argv, status }`, `pipeline`,
  `chain`, `stream-redirected`, `expansion`, `env-changed`, `exit`, `prompt`.
- Interaction: `question`, `answered { accepted, secret }`, `simulator-note`, `unsupported`, `error`.
- World: `job-started`, `job-changed`, `process-signal`, `cleanup`, `service-changed`,
  `remote-session`, `git-changed`, `package-changed`, `container-changed`, `privilege`,
  `session-closed`.

Emit the world event that matches every world change you make. The side panels and the goal
checks rely on it.

### Interactive prompts

`run.confirm('rm: remove regular file \'a\'? ')` prints the question and stops the command. The
session stores the pending line. The learner's next line is the answer, and the original line is
replayed from the same start state with the answers. Commands are deterministic, so the replay
reaches the same question and continues. Rules:

- Ask through `run.ask`/`run.confirm` only, and ask in the same order on every replay.
- Do not mutate world or VFS state before a question that depends on it, unless the replay
  reaches the same point anyway.
- Use `{ secret: true }` for passwords (sudo, ssh). The answer is never stored: the session keeps
  a placeholder (`SECRET_PLACEHOLDER`), and the replay sees that placeholder. So never branch on
  the value of a secret. No fixture contains a password.
- Ctrl+C at a question cancels the line (`^C`, status 130 on POSIX).

## 4. The shell language (shared, do not re-implement)

The interpreter (`parser.ts`, `expand.ts`, `interpreter.ts`) already handles the following for
every command:

- pipes `|`, with buffered stdin. In bash each pipeline stage runs in a subshell (a `cd` inside
  it is lost). In zsh the last stage runs in the current shell. In PowerShell objects flow
  between cmdlets.
- redirections `>`, `>>`, `<`, `2>`, `2>>`, `2>&1`, `>&2`, `&>`, `&>>`, `>|`, PowerShell `*>`, `*>>`,
  `2>$null`, and null devices `/dev/null`, `nul`, `$null`. The redirection opens before the
  command runs, so `sort f > f` empties `f`, as in a real shell. Redirection errors use each
  shell's wording.
- chaining `&&`, `||`, `;` (not in cmd), cmd `&`, and background `&` with job notices (`[1] 4242`,
  `[1]+  Done …`).
- variables `$X`, `${X}`, `$?`, `$$`, `$!`, `%X%` (cmd), `$env:X` / `$x` (pwsh), prefix and bare
  assignments, `export`, `unset`, `set`.
- quoting `'…'`, `"…"`, `\`. Tilde, brace `{a,b}` and `{1..3}`, and globs `* ? [ ]` in C-locale
  order with dotfiles excluded. bash keeps an unmatched glob literally. zsh reports
  `zsh: no matches found: PAT`. Word splitting applies in bash only.
- aliases (POSIX `alias`, and the aliases built into PowerShell).

### Language layers (`hooks.ts`, `families/shell/lang.ts`)

The core interpreter knows nothing about compound statements. `families/shell/lang.ts` registers
them through `registerLanguageHooks({ statement, pwshFunction })` (late binding in `hooks.ts`, so
`interpreter.ts` never imports a family). `runLine` offers each line to the `statement` hook first;
the hook returns `undefined` to let `runLineCore` handle a plain pipeline.

- POSIX (bash, zsh): `if/elif/else/fi`, `for NAME in …; do …; done`, `while/until … do … done`,
  `[ … ]` / `test`, and arithmetic `$((…))` (`arith.ts`: integers, variables, `+ - * / % **`,
  comparisons, `&& || !`, parentheses; `++`, `+=` and assignments give a notice). A loop stops
  after 100 rounds, and at once when its body printed an `unsupported` notice (the condition
  could never change).
- cmd.exe: `for %f in (…) do …`, `for /f "tokens=…" %a in (file) do …`, `if [not] exist|defined|errorlevel …`,
  `( … ) else ( … )`, the `^` escape. `%%f` typed at the prompt fails as in cmd
  (`%%f was unexpected at this time.`, status 255). `set /a` does 32-bit integer arithmetic
  (`+ - * / %`, parentheses, `=`, `+=`, `-=`, `*=`, `/=`, `%=`, several assignments separated by
  commas, variable names without `%`); at the prompt it echoes the last value without a line break
  (so `for /f … do @set /a total+=%a` prints the running totals glued together, as cmd does), inside
  a batch file it prints nothing. `Divide by zero error.` and `Missing operand.` as in cmd.
- PowerShell (`families/shell/pwsh-lang.ts`, `families/text/psexpr.ts`): `foreach`, `if/elseif/else`,
  `while`, `function name { … }` (with `$args`), `$(…)`, `( … ).Prop`, `$x += …`, doubles in .NET
  form (`4.100799560546875E-05`), `$PSVersionTable`, `Get-Date` members. PowerShell merges
  streams: `cmd 2>&1 > file` puts the errors in the file whatever the order.
- Shell options at the prompt (bash, zsh): `set -e`, `-u`, `-o pipefail` (and `+` forms, `set -o`
  listing) are stored in `world.env.options` and apply to later lines: `-u` reports
  `bash: X: unbound variable` / `zsh: X: parameter not set` without closing the shell, `-e` closes
  the session when a later command fails, `pipefail` gives a pipe the status of its last failing
  stage. `$?` inside one line is the status of the previous command of that line.
- PowerShell `param(...)` typed alone at the prompt gives a notice pointing to a `.ps1` file:
  the block is simulated as the first line of a script (`notepad NAME.ps1`, then
  `.\NAME.ps1 -Param value`, with `[Parameter(Mandatory)]`, types and defaults).
- Scripts the learner writes (nano, Notepad, `Set-Content`, `>`): the `scriptFile` language hook
  resolves a name no command table knows. bash/zsh run `./x.sh` or any path to an existing file
  (`Permission denied`, status 126, until `chmod +x`); PowerShell runs `.\x.ps1` (also `.cmd`/`.bat`);
  cmd.exe finds `x`, `x.cmd` or `x.bat` in the current folder first. A script started with `&` is a
  background job: the long-running step it reaches (`sleep`, a server) holds the job, not the prompt.
- Cross-dialect: `pwsh -File`, `powershell -ExecutionPolicy … -Command …` from cmd run a child
  PowerShell session on the same VFS (`text/cmd.ts`); `bash script.sh` / `./script.sh` run
  scripts line by line (`families/shell/script.ts`), never the learner's text as host code.

### Clock

The world has a fixed simulated clock (`world.system.now`, starting at `LAB_NOW`, Sunday 15 June 2025 09:00:00 UTC).
`session.ts` adds one second per completed line. `date`, `Get-Date`, `msbuild` "Build started",
`ls -l` times and `find -mtime` read it. Never call `Date.now()`.

### Editors (`editor.ts`, `families/shell/editors.ts`)

`nano FILE` (POSIX) and `notepad FILE` (Windows) set `state.editor` (`EditorState`). While it is
set the prompt is empty and `submit` routes each line to `editorSubmit` (line protocol):

| line | nano | Notepad |
| --- | --- | --- |
| `^O` | Write Out: asks `File Name to Write:` (next line: `''` keeps the name, else a new name) | — |
| `^S` | save (nano 7 binding) | save |
| `^X` | exit; when modified asks `Save modified buffer?` (`y`/`n`, then the name) | — |
| `^W` / `Alt+F4` | — | close; when modified asks `Do you want to save changes …?` (`y`/`n`) |
| other text | appended at the end of the buffer | appended at the end of the buffer |

The UI (`src/app/terminal/EditorView.tsx`) sends the whole buffer with `editorSetText` before a
key, so real typing anywhere in the text works. Ctrl+O / Ctrl+X / Ctrl+S are read only while
the editor textarea has the focus. Writing checks permissions (`editorMayWrite`): `/etc/hosts`
needs `sudo nano`, the Windows hosts file an elevated prompt. The same rule (`writesAsAdmin`:
under sudo, as root, or in an elevated console) guards every other writer: redirections `>`/`>>`
(`bash: /etc/hosts: Permission denied`, `zsh: permission denied: /etc/hosts`, cmd
`Access is denied.`, PowerShell `Out-File: Access to the path '…' is denied.`; the shell opens the
file, so `sudo echo x >> /etc/hosts` still fails), `tee` (`sudo tee -a /etc/hosts` works: sudo
hands its piped input to the command it runs), `sed -i`, `Set-Content`/`Add-Content`/`Out-File`; a refusal prints the real message
(`[ Error writing /etc/hosts: Permission denied ]`, `Access is denied.`) and emits an `error`
event. A missing Notepad file asks `Do you want to create a new file? (y/n)`. Saving emits
`fs-changed` and `editor` events (`opened`, `saved`, `save-failed`, `closed`).

### Programs from fixtures

- `families/shell/build.ts`: `make` (first target of `Makefile`, `cc` writes an ELF-header `app`,
  `make: 'app' is up to date.`), `./app`, `dotnet build|run|--version`, `msbuild`, `.\app.exe`.
  Fixture: `shell-build`.
- `families/tools/archive.ts`: `gzip`/`gunzip` (`-d -k -c -f -v -1..9`, `.gz` suffix rules,
  overwrite question), `Compress-Archive -Path *.log`.
- `find … -print0 | xargs -0 …`, `ps -eo …` / `ps -axo …` grouped flags.
- An activated venv prefixes the prompt with `(.venv) `. A umask other than 022 applies to the
  files and folders a line creates (nodes created with an explicit mode keep it).

### Still **unsupported**, with an honest notice

Command substitution `$(…)` and backticks in bash/zsh, here-documents `<<` / `<<<`, process
substitution `<( )`, subshells `( … )`, `{ …; }` grouping, POSIX functions, `case`, parameter
operators `${X:-y}`, `$'…'`, `$((i++))`-style assignments, line continuations, `|&`, PowerShell
`@(…)`, `@{…}`, `switch`, `try/catch`, the call operator `&`, .NET `[Type]::`, `--%`, and the
cmd substring forms `%X:~a,b%` / `%X:a=b%`, `set /a` bit/logical/shift operators and hex/octal
numbers, `set /p`, other `set` letters than `-e -u -o`. Learner text is never executed as host code.

## 5. World slices

`state.world` (`world/types.ts`) is created per profile from defaults (`world/defaults.ts`),
merged with the fixture's optional `world` overrides. All helpers are pure. They return new
slices and never mutate.

| Slice | Contents (defaults) | Helpers (`world/<slice>.ts`) |
| --- | --- | --- |
| `env` | variables (HOME, USER, PATH, PWD, SHELL / USERPROFILE, Path, …), aliases, PowerShell variables, rc file, Windows user-persisted vars | `getVar`, `setVar`, `exportVar`, `unsetVar`, `exportedVars`, `getPsVar`, `setPsVar`, `setAlias`, `persistUserVar`, `newSessionEnv`, `pathEntries` |
| `identity` | user `user` (Linux uid 1000 in `user adm sudo docker`, macOS 501 `staff admin`, Windows `LAB\user`), host `lab`, sudo policy | read directly; `privilege` event |
| `procs` | systemd/launchd, cron 540, sshd 612, nginx 812/813, shell 1500, `sync-agent` 2210, runaway `report-gen` 2301 (97.5% CPU, ignores TERM); jobs; foreground | `findProcess`, `findByName`, `spawnProcess`, `addJob`, `resolveJobSpec` (`%1`, `%+`, `%sleep`), `setJobState`, `signalProcess` (permission, graceful TERM with lock cleanup, KILL), `parseSignal`, `processesByCpu` |
| `services` | units nginx/ssh/cron active, `backup.service` failed, postgresql inactive; journal; Windows services Spooler, W32Time, wuauserv, sshd, BackupAgent; event log | `findUnit`, `startUnit`, `stopUnit`, `restartUnit`, `setUnitEnabled`, `journalFor`, `formatJournalLine`, `findWinService`, `setWinService` |
| `system` | filesystems (`/dev/sda2` ext4 `/`, tmpfs, `/boot/efi`, `C:` NTFS), memory 8 GB, OS (Ubuntu 24.04, macOS 14.5, Windows 11), clock | `filesystemUsage`, `filesystemFor`, `duKb`, `treeBytes` (real sizes from the VFS), `humanSize`, `uptime`, `osFor` |
| `net` | interfaces (192.0.2.10/24, 2001:db8::10/64), gateway 192.0.2.1, sockets 22/80/443/5432/53, DNS for `lab.example` (A, AAAA, MX, TXT, NS, CNAME `www`, PTR), hosts with fixed latencies (one offline host 198.51.100.99), HTTP endpoints (301 http→https, `/status` JSON, 302 `/old-page`, 403 `/admin`, `/files/tool.txt`), TLS certificate | `resolveHost` (hosts file, then DNS), `dnsQuery`, `reverseLookup`, `hostByAddress`, `pingLatency`, `isPortOpen`, `listeningSockets`, `httpRequest` (with `followRedirects`), `certificateFor`, `daysUntil` |
| `remote` | host `lab.example` (user `user`, host key `SHA256:AAAAexampleHOSTKEY…`), known hosts, nested-session stack | `findRemoteHost`, `connectRemote`, `disconnectRemote`, `remotePrompt`, `hostVfs`. While connected, the session runs `linux-bash` on the remote VFS. `exit` prints `logout` / `Connection to lab.example closed.` |
| `git` | servers (`https://git.lab.example/team/site.git`, 2 commits), local repos from fixture overrides | `findRepo`, `gitStatus`, `stagePaths`, `commitIndex` (hash = SHA-256 of content), `history`, `createBranch`, `switchBranch`, `push` (fast-forward only), `pull`, `stashPush/Pop`, `cloneRepo`, `lineDiff` |
| `packages` | catalog per manager (apt, brew, winget, pip, npm) with versions and dependencies, venvs | `findPackage`, `searchPackages`, `installPackage` (dependencies first), `removePackage`, `upgradable`, `upgradeAll`, `refreshIndex`, `createVenv`, `activateVenv` |
| `containers` | `web` (nginx:1.27, running, `0.0.0.0:8080->80/tcp`), `db` (postgres:16), `old-job` (exited); images; registry | `findContainer`, `findImage`, `setContainerStatus`, `addContainer`, `removeContainer`, `pullImage`, `parseCompose` |
| archives | stored as VFS files `KATADEX-ARCHIVE v1 <format>\n{json}`; checksums with the real SHA-256 (`sha256.ts`) | `serializeArchive`, `readArchive`, `isArchive`, `collectEntries`, `extractArchive`, `archiveSize`, `formatFromName` |

A fixture (`src/content/fixtures/terminal/<id>.json`, validated by Zod in `fixtures.ts`) can add
`absolute` system files, `links`, `meta` (octal `mode`, `owner`, `group`, `mtime`, Windows
`attributes`, `acl`, and `size`: the apparent size of a placeholder file, e.g. a 700 MB video, read
by `ls -l`, `find -size`, `du` and `Length`) and `world` overrides (shallow per slice), for example a
git repo under `~/site` or a stopped service. `world.procs.extra` adds processes to the profile's
default list instead of replacing it (with `nextPid` to keep new pids clear of them); a Windows
process with `window: true` has a top-level window, so `taskkill` without `/f` can close it.
Closing the session hangs up the running `&` jobs; a job started with `nohup` (`Job.nohup`) keeps
running. Named Docker volumes are `ContainerSlice.volumes`. New fixtures are discovered automatically.

## 6. Goal scenarios

Scenarios live in `scenarios/<family>.ts` (export `<FAMILY>_SCENARIOS`). `scenarios.ts` aggregates
them, so `SCENARIOS`, `getScenario` and `scenariosForSkill` see yours. Ids follow
`term-<module>-<slug>-<variant>` (`^term-\d{2}-[a-z-]+-[a-z0-9]+$`). Write **at least three
scenarios per skill**.

A goal scenario (`scenarios/goal-types.ts`) declares:

- `checks`: conditions on the **final state and trace**, each with a short checklist `label`.
  The kinds are `cwdIs`, `pathExists` (`type` file/dir/link), `pathAbsent`, `fileContains`,
  `fileEquals`, `linkTargets`, `modeIs`, `ownerIs`, `envVar`, `envPersisted`, `processAbsent`,
  `processRunning`, `serviceState`, `jobState`, `gitClean`, `gitCommitContains`, `gitBranch`,
  `remoteHasCommit`, `packageInstalled`, `containerState`, `archiveContains`, `outputMatches`,
  `lastStatus`, `usedRedirection`, `usedPipe`, `notUsedFlag`, `commandRan`, `eventSeen`, and
  `custom` (`<family>.<name>` from your family's `checks`). `only: [profiles]` restricts a check.
- `question` (optional): `{ text, answer: { type: number|text|path|choice, truth, decoys? }, at?: 'start'|'end' }`.
  The answer is always **computed** from a `truth` (`fileLineCount`, `fileLine`, `childCount`,
  `entryName`, `linkTarget`, `envValue`, `processPid`, `literal`, or `custom`). Choices are
  shuffled deterministically from the seed (`choiceOptions`).
- `misconceptions`: `{ code, text (one sentence), when, fatal?, only? }`. `when` is one of
  `commandRan` (with `withFlag` / `withoutFlag`), `errorCode`, `eventSeen`, `check`, `answer`, or
  an `all` / `any` combination. A misconception is shown only when the goal is missed or the
  answer is wrong. `fatal` means the attempt can no longer succeed (data lost). The objective then
  becomes `failed`, and the UI offers to restart the challenge.
- `traps`: deliberately wrong attempts `{ profiles, steps, misconception }`. The test suite replays
  each one, checks that the goal is missed, and checks that the given misconception is reported.
- `hints`: three levels (conceptual, partial, worked) for **every** profile, and `solution`: a
  reference solution per supported profile. Answers to prompts are extra steps (`['rm -i a', 'y']`).
- `view`: side panel (`tree`, `file` + `viewPath`, `processes`, `services`, `logs`, `git`, `network`,
  `containers`, `env`).
- `chain`: `'auto'` (default) or `'reset'` (see the kata flow).

Worked example (`scenarios/files.ts`):

```ts
goal({
  id: 'term-05-move-b',
  skill: 'move',
  fixture: 'files-lab',
  goal: 'archive already has an older draft.txt. Try to move your draft.txt into archive without replacing the archived version.',
  checks: [
    { kind: 'fileEquals', path: '~/archive/draft.txt', text: 'Draft v1 (archived)\n', label: 'archive/draft.txt is still v1' },
    { kind: 'commandRan', name: ['mv', 'move', 'Move-Item'], label: 'a move was attempted' },
  ],
  misconceptions: [
    { code: 'mv-overwrites-silently', text: 'mv replaced the archived file without a word: -i asks first, -n never replaces.',
      when: { check: { kind: 'fileEquals', path: '~/archive/draft.txt', text: 'Draft v2\n', label: '' } }, fatal: true, only: POSIX },
    …
  ],
  traps: [{ profiles: POSIX, steps: ['mv draft.txt archive/'], misconception: 'mv-overwrites-silently' }],
  concept: 'Moving onto an existing name replaces it silently in bash and zsh.',
  partial: { bash: 'mv -i asks before replacing; answer n.', cmd: 'cmd.exe move asks by default: answer No.', pwsh: 'Move-Item refuses to replace an existing file unless you add -Force.' },
  worked: { bash: 'mv -i draft.txt archive/   then n', cmd: 'move draft.txt archive\\   then No', pwsh: 'Move-Item draft.txt archive\\' },
  solution: { bash: ['mv -i draft.txt archive/', 'n'], cmd: ['move draft.txt archive\\', 'n'], pwsh: ['Move-Item draft.txt archive\\'] },
})
```

Grade the **state**, never the literal command. Any correct method passes. Use `commandRan`,
`usedPipe` or `notUsedFlag` only when the skill is the method itself (for example "use a
redirection").

Seeded variants: write a `seeded<Family>Scenario(seed)` that derives names or values from the seed
(see `seededFilesScenario`). Never use randomness.

## 7. Writing scenarios that chain well in a kata

The terminal pane plays **katas**: ordered challenges in one live session (`src/app/terminal/kata.ts`).

- A **lesson kata** is built from a lesson JSON. `problem` gives the context line, `decode` the
  token chip, `predict` a quick-fire challenge answered in the strip, `act` and `independent` the
  challenges, `explain` the "Why?" card, and `compare` the "Other shells" chip.
- A **module kata** is built for modules without a lesson: the module's scenarios are grouped by
  skill in content order, and the seed picks one variant per skill. "Again (new variants)" uses
  `seed + 1`.
- **Chaining rule.** The live session is kept when `scenario.chain !== 'reset'`, the scenario's
  fixture is the current session's fixture, and the current folder equals the scenario's
  `startCwd`. Otherwise the challenge starts on a fresh session, with the one-line notice "Fresh
  terminal for this challenge." Each challenge is graded on the events since it began.
- After the goal is met, a flash line appears and the next challenge follows after ~900 ms (or on
  Enter). With reduced motion there is no animation, but the kata still moves on.

Guidance:

1. **One-line goals.** The goal is the strip's task: one short sentence ("Go up one folder.",
   "Delete old.log."). Context goes into the challenge, not into a paragraph.
2. **Short labels.** A checklist label is a short state, not an instruction: "report.txt is in
   backup", "nothing left behind".
3. **Chain when you can.** Use a shared fixture and a `startCwd` that the previous challenge
   naturally leaves you in, and keep `chain` at `'auto'`.
4. **Reset quietly when you must.** Set `chain: 'reset'` when the challenge needs an untouched
   fixture, for example one that deletes or overwrites the files that other challenges check.
   All `files` scenarios do this, because each one checks exact fixture content.
5. **One-sentence misconceptions.** A misconception names the effect and the fix in one sentence.
   Mark it `fatal` only when data is really gone.
6. **Hints for every profile.** The third hint is the worked command. It marks the attempt as
   assisted.

## 8. Content wiring

Each skill in `terminal-<family>.json` lists:

- `reviewScenarios`: at least three `{ "engine": "terminal", "scenarioId": "term-…", "evidence": "simulated" }`,
  all for that skill (`npm run check:content` fails with only one or two). Reference-only skills have none.
- for each answer, `tryScene: { "engine": "terminal", "scenarioId": "…" }` pointing at a scenario
  available on **that** profile. The Dex "Try" button and the review session open it.
- for each answer, `verification`:
  - `partial-simulation` once your commands run the answer in the simulator.
  - `simulated-verified` only with a **reviewed reference transcript** from the real shell (today
    only `linux-bash` navigation). The content test enforces this.
  - `demonstration` when the answer is explained but not simulated. No terminal answer may stay
    `demonstration` unless it is listed with a reason in `DEMONSTRATION_EXEMPTIONS`
    (`src/engine/terminal/answers.test.ts`, empty today).
- `tryScene` must name a scenario where the answer, typed verbatim (plus `y` to its questions, or as
  a step of the scenario's solution), reaches the goal on that profile. `answers.test.ts` keeps the
  list of those answers (`VERBATIM`, 537 of 548) and replays each one; add yours there. The test
  fails when an answer without an `unsupported` note is missing from `VERBATIM`; the only other
  exemptions are the keystroke answers of `KEYSTROKE_ANSWERS` (`↑ then edit, then Enter`), whose
  tryScene solution must contain the `{ recall: 'up' }` step.
- `goal`: one plain imperative line, at most ~70 characters (the scenarios test fails above 80).
  Put file paths, dates and other detail the learner needs into the hints (`partial`) or the Why
  card, not into the goal.

## 9. Testing

- `families/<family>.test.ts`: exact wording per dialect, prompts and answers, events
  (`fs-changed`, world events), exit statuses. See `families/files.test.ts`.
- World helpers you add or extend: `world/world.test.ts`.
- Scenarios are covered automatically:
  - `scenarios.test.ts` runs every reference solution on every declared profile and expects
    `success`.
  - `goal.test.ts` replays every trap, checks that a goal is not met at the start, and checks that
    every `files.*` skill has at least three scenarios on each profile (copy that check for your
    family).
- `content.test.ts` validates every `terminal*.json`, its `tryScene` and its `reviewScenarios`.
- `answers.test.ts` replays every verbatim terminal answer in its `tryScene`; `features.test.ts`
  covers the language layers, editors, build tools, gzip, the clock and the umask.
- `e2e/destinations.spec.ts` plays katas in the browser: files (`mkdir -p` updates the tree, the
  next challenge starts), git (`git add .`, `git commit -m` change the Repositories panel) and nano
  (type, Ctrl+O, Enter, Ctrl+X writes `~/.ssh/config`).
- `golden.test.ts` must stay byte-identical. Never change a golden transcript to make a test pass.

Commands to run:

```
npx tsc -p tsconfig.json --noEmit
npx vitest run
npm run check:content
npm run check:privacy
npx vite build
npx playwright test e2e/destinations.spec.ts e2e/shell.spec.ts
```

## 10. Done checklist for a family

- [ ] Every command in the family's skill answers is implemented for every dialect where it
      exists, or gives an honest notice where it does not. Its name is removed from `families/known.ts`.
- [ ] Wording, exit statuses and prompts match the real GNU, BSD, cmd.exe and PowerShell 7.4
      tools, and `meta.omitted` is honest.
- [ ] World changes go through the pure helpers and emit their events.
- [ ] At least three goal scenarios per skill, playable on every profile with an answer. Each has
      hints and a solution per profile, misconceptions for the classic confusions, and traps.
- [ ] `reviewScenarios`, `tryScene` and `verification` are wired in `terminal-<family>.json`.
- [ ] Fixtures use only the privacy-safe names and documentation IP ranges.
- [ ] Family tests pass, and all checks above are green, including `familyCollisions()` and the
      unchanged golden transcript.

## 11. The pilot, for reference

`files` implements:

- bash/zsh: `mkdir` (`-p -v -m`), `touch` (`-c`; an existing file only gets `meta-changed`),
  `cp` (`-rRiInfvpa`, GNU `cp: -r not specified; omitting directory 'X'`, BSD
  `cp: X is a directory (not copied).`, prompts `cp: overwrite 'X'? ` / `overwrite X? (y/n [n]) `),
  `mv` (silent overwrite, `-i -n -f -v`), `rm` (`-rRfiIdv`, write-protected prompt, `/` and `.`
  guards), `rmdir` (`-p -v`), `ln -s` (`-f -n -v`; hard links are unsupported).
- PowerShell: `New-Item` (Directory, File, SymbolicLink, Junction; `-Force` replaces a link),
  `mkdir`, `Copy-Item` (without `-Recurse` it copies an empty folder, with a note), `Move-Item`
  (refuses to overwrite without `-Force`), `Rename-Item`, `Remove-Item` (wildcards, `-WhatIf`,
  `-Confirm`, and the "has children" confirmation), plus their built-in aliases.
- cmd: `mkdir`/`md`, `copy` (`/Y`; copying a folder copies its files), `xcopy` (`/E /S /I /Y /Q`),
  `move`, `ren`, `del`/`erase` (`/P`, folder prompt), `rd`/`rmdir` (`/S /Q`), `mklink` (`/D /J`;
  `/H` is unsupported).

There are 32 goal scenarios: three per skill, plus two seeded copy variants. The fixtures are
`files-start`, `files-lab` and `files-links`. Every `files.*` skill has review scenarios and try
scenes on all four profiles.
