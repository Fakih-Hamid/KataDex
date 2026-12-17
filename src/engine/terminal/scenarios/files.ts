/**
 * Scenarios of the files family (pilot) — module 05. Three or more `goal` scenarios per files.* skill,
 * each with checks over the final tree, one-sentence misconceptions for the classic confusions
 * (mv silently overwriting, rmdir vs rm -r, cp without -r, unquoted spaces, reversed ln arguments),
 * deliberately wrong attempts (`traps`) replayed by the solvability test, hints and reference solutions
 * for every profile. Fixtures: files-start, files-lab, files-links.
 */
import type { ShellProfileId } from '../../shared/types.ts';
import { ALL_PROFILES, dialects, type Dialects, type GoalCheck, type GoalTrap, type HintTriple, type Hints, type MisconceptionRule, type Scenario, type Solution } from './types.ts';

const POSIX: readonly ShellProfileId[] = ['linux-bash', 'macos-zsh'];
const CMD: readonly ShellProfileId[] = ['windows-cmd'];
const PWSH: readonly ShellProfileId[] = ['windows-pwsh'];

interface FilesGoal {
  readonly id: string;
  readonly skill: string;
  readonly fixture: 'files-start' | 'files-lab' | 'files-links';
  readonly start?: string;
  readonly goal: string;
  readonly checks: readonly GoalCheck[];
  readonly misconceptions?: readonly MisconceptionRule[];
  readonly traps?: readonly GoalTrap[];
  readonly concept: string;
  readonly partial: string | Dialects<string>;
  readonly worked: Dialects<string>;
  readonly solution: Dialects<readonly string[]>;
  readonly profiles?: readonly ShellProfileId[];
  readonly confusion?: { readonly code: string; readonly text: string };
  readonly seed?: number;
}

function goal(g: FilesGoal): Scenario {
  const profiles = g.profiles ?? ALL_PROFILES;
  const partial = typeof g.partial === 'string' ? dialects({ bash: g.partial, cmd: g.partial, pwsh: g.partial }) : dialects(g.partial);
  const worked = dialects(g.worked);
  const hints = {} as Record<ShellProfileId, HintTriple>;
  for (const p of ALL_PROFILES) hints[p] = [g.concept, partial[p], worked[p]];
  const all = dialects(g.solution);
  const solution: Solution = Object.fromEntries(profiles.map((p) => [p, all[p]]));
  return {
    id: g.id,
    kind: 'goal',
    skillId: `terminal.files.${g.skill}`,
    moduleId: '05',
    profiles,
    fixtureId: g.fixture,
    startCwd: g.start ?? '~',
    goal: g.goal,
    hints: hints as Hints,
    solution,
    checks: g.checks,
    view: 'tree',
    chain: 'reset',
    ...(g.misconceptions ? { misconceptions: g.misconceptions } : {}),
    ...(g.traps ? { traps: g.traps } : {}),
    ...(g.confusion ? { commonConfusion: g.confusion } : {}),
    ...(g.seed !== undefined ? { seed: g.seed } : {}),
  };
}

const exists = (path: string, label: string, type?: 'file' | 'dir' | 'link'): GoalCheck => ({ kind: 'pathExists', path, label, ...(type ? { type } : {}) });
const absent = (path: string, label: string): GoalCheck => ({ kind: 'pathAbsent', path, label });
const asked: GoalCheck = { kind: 'eventSeen', type: 'question', label: 'the shell asked you first' };

// ───────────────────────────── files.make-dir ─────────────────────────────

const makeDir: Scenario[] = [
  goal({
    id: 'term-05-make-dir-a',
    skill: 'make-dir',
    fixture: 'files-start',
    goal: 'Create the nested folders project/src/utils in one command.',
    checks: [exists('~/project/src/utils', 'project/src/utils exists', 'dir')],
    misconceptions: [
      { code: 'mkdir-without-parents', text: 'Without -p, mkdir creates only the last folder and fails when its parents are missing.', when: { commandRan: 'mkdir', withoutFlag: '-p' }, only: POSIX },
    ],
    traps: [{ profiles: POSIX, steps: ['mkdir project/src/utils'], misconception: 'mkdir-without-parents' }],
    concept: 'A path of folders can be created in one go if the command is allowed to make the missing parents.',
    partial: { bash: 'mkdir needs the -p option to create parents.', cmd: 'cmd.exe mkdir (md) creates the missing parents by itself.', pwsh: 'New-Item -ItemType Directory creates the missing parents by itself.' },
    worked: { bash: 'mkdir -p project/src/utils', cmd: 'mkdir project\\src\\utils', pwsh: 'New-Item -ItemType Directory -Path project\\src\\utils -Force' },
    solution: { bash: ['mkdir -p project/src/utils'], cmd: ['mkdir project\\src\\utils'], pwsh: ['New-Item -ItemType Directory -Path project\\src\\utils -Force'] },
    confusion: { code: 'mkdir-without-parents', text: 'mkdir a/b/c fails in bash and zsh when a does not exist yet; -p creates every missing level.' },
  }),
  goal({
    id: 'term-05-make-dir-b',
    skill: 'make-dir',
    fixture: 'files-start',
    goal: 'Create a folder named drafts.',
    checks: [exists('~/drafts', 'drafts is a folder', 'dir')],
    misconceptions: [{ code: 'made-file-not-folder', text: 'That made an empty file named drafts, not a folder.', when: { check: exists('~/drafts', 'drafts is a file', 'file') }, fatal: true }],
    traps: [
      { profiles: POSIX, steps: ['touch drafts'], misconception: 'made-file-not-folder' },
      { profiles: PWSH, steps: ['New-Item drafts'], misconception: 'made-file-not-folder' },
      { profiles: CMD, steps: ['type nul > drafts'], misconception: 'made-file-not-folder' },
    ],
    concept: 'Folders and files are made by different commands.',
    partial: 'Use the make-directory command with the folder name.',
    worked: { bash: 'mkdir drafts', cmd: 'md drafts', pwsh: 'mkdir drafts' },
    solution: { bash: ['mkdir drafts'], cmd: ['md drafts'], pwsh: ['mkdir drafts'] },
  }),
  goal({
    id: 'term-05-make-dir-c',
    skill: 'make-dir',
    fixture: 'files-start',
    goal: 'Create one folder named My Projects (with a space).',
    checks: [exists('~/My Projects', 'My Projects is one folder', 'dir'), absent('~/My', 'no stray folder named My')],
    misconceptions: [{ code: 'unquoted-space-in-name', text: 'Without quotes the space split the name: you made a folder named My (and maybe Projects).', when: { check: exists('~/My', 'My exists') } }],
    traps: [
      { profiles: POSIX, steps: ['mkdir My Projects'], misconception: 'unquoted-space-in-name' },
      { profiles: CMD, steps: ['md My Projects'], misconception: 'unquoted-space-in-name' },
    ],
    concept: 'A space separates arguments unless the name is quoted.',
    partial: 'Put the whole name in quotes.',
    worked: { bash: "mkdir 'My Projects'", cmd: 'md "My Projects"', pwsh: "mkdir 'My Projects'" },
    solution: { bash: ["mkdir 'My Projects'"], cmd: ['md "My Projects"'], pwsh: ["mkdir 'My Projects'"] },
  }),
];

// ───────────────────────────── files.new-file ─────────────────────────────

const newFile: Scenario[] = [
  goal({
    id: 'term-05-new-file-a',
    skill: 'new-file',
    fixture: 'files-start',
    goal: 'Create an empty file named todo.txt.',
    checks: [exists('~/todo.txt', 'todo.txt is a file', 'file'), { kind: 'fileEquals', path: '~/todo.txt', text: '', label: 'todo.txt is empty' }],
    misconceptions: [{ code: 'made-folder-not-file', text: 'mkdir made a folder named todo.txt; an empty file needs touch (New-Item, type nul >).', when: { check: exists('~/todo.txt', 'todo.txt is a folder', 'dir') }, fatal: true }],
    traps: [{ profiles: POSIX, steps: ['mkdir todo.txt'], misconception: 'made-folder-not-file' }],
    concept: 'An empty file is created by naming it to a command that creates files.',
    partial: { bash: 'touch creates an empty file when the name does not exist.', cmd: 'cmd.exe has no touch: redirect the output of type nul into the new name.', pwsh: 'New-Item creates a file by default (-ItemType File).' },
    worked: { bash: 'touch todo.txt', cmd: 'type nul > todo.txt', pwsh: 'New-Item -ItemType File -Path todo.txt' },
    solution: { bash: ['touch todo.txt'], cmd: ['type nul > todo.txt'], pwsh: ['New-Item -ItemType File -Path todo.txt'] },
  }),
  goal({
    id: 'term-05-new-file-b',
    skill: 'new-file',
    fixture: 'files-start',
    goal: 'Stay home and create an empty index.html inside web.',
    checks: [exists('~/web/index.html', 'web/index.html exists', 'file'), { kind: 'cwdIs', path: '~', label: 'still in your home folder' }],
    misconceptions: [{ code: 'file-in-wrong-folder', text: 'The file landed in the current folder: put the folder in front of the name (web/index.html).', when: { check: exists('~/index.html', 'index.html in home') } }],
    traps: [{ profiles: POSIX, steps: ['touch index.html'], misconception: 'file-in-wrong-folder' }],
    concept: 'A relative path can name a file inside a sub-folder without moving there.',
    partial: { bash: 'Give touch the path web/index.html.', cmd: 'Redirect type nul into web\\index.html.', pwsh: 'Give New-Item the path web\\index.html.' },
    worked: { bash: 'touch web/index.html', cmd: 'type nul > web\\index.html', pwsh: 'New-Item web\\index.html' },
    solution: { bash: ['touch web/index.html'], cmd: ['type nul > web\\index.html'], pwsh: ['New-Item web\\index.html'] },
  }),
  goal({
    id: 'term-05-new-file-c',
    skill: 'new-file',
    fixture: 'files-start',
    profiles: POSIX,
    goal: 'Update the modification time of report.txt, keeping its content.',
    checks: [{ kind: 'eventSeen', type: 'meta-changed', label: 'the timestamp changed' }, { kind: 'fileContains', path: '~/report.txt', text: 'Quarterly report', label: 'report.txt kept its content' }],
    misconceptions: [{ code: 'redirect-truncates', text: 'A > redirection empties the file before writing: report.txt lost its content; touch only updates the time.', when: { eventSeen: 'stream-redirected' }, fatal: true }],
    traps: [
      { profiles: ['linux-bash'], steps: ['> report.txt'], misconception: 'redirect-truncates' },
      { profiles: ['macos-zsh'], steps: ['echo > report.txt'], misconception: 'redirect-truncates' },
    ],
    concept: 'touch on an existing file only refreshes its modification time.',
    partial: 'Use touch with the existing name.',
    worked: { bash: 'touch report.txt', cmd: 'touch report.txt', pwsh: 'touch report.txt' },
    solution: { bash: ['touch report.txt'], cmd: [], pwsh: [] },
  }),
  goal({
    id: 'term-05-new-file-d',
    skill: 'new-file',
    fixture: 'files-start',
    start: '~/web',
    goal: 'You are in the empty web folder. Create an empty notes.txt here.',
    checks: [exists('~/web/notes.txt', 'web/notes.txt is a file', 'file'), { kind: 'fileEquals', path: '~/web/notes.txt', text: '', label: 'notes.txt is empty' }],
    misconceptions: [{ code: 'made-folder-not-file', text: 'mkdir made a folder named notes.txt; an empty file needs touch (New-Item, type nul >).', when: { check: exists('~/web/notes.txt', 'notes.txt is a folder', 'dir') }, fatal: true }],
    traps: [{ profiles: POSIX, steps: ['mkdir notes.txt'], misconception: 'made-folder-not-file' }],
    concept: 'An empty file is created by naming it to a command that creates files.',
    partial: { bash: 'touch creates an empty file when the name does not exist.', cmd: 'cmd.exe has no touch: redirect the output of type nul into the new name.', pwsh: 'New-Item creates a file (-ItemType File).' },
    worked: { bash: 'touch notes.txt', cmd: 'type nul > notes.txt', pwsh: 'New-Item -ItemType File -Path notes.txt' },
    solution: { bash: ['touch notes.txt'], cmd: ['type nul > notes.txt'], pwsh: ['New-Item -ItemType File -Path notes.txt'] },
  }),
];

// ───────────────────────────── files.copy ─────────────────────────────

const COPY_HINT = 'Copying leaves the original in place and creates a second file at the destination.';

const copy: Scenario[] = [
  goal({
    id: 'term-05-copy-a',
    skill: 'copy',
    fixture: 'files-lab',
    goal: 'Copy report.txt into backup. The original stays where it is.',
    checks: [exists('~/backup/report.txt', 'report.txt is in backup', 'file'), exists('~/report.txt', 'the original is still there')],
    misconceptions: [{ code: 'moved-instead-of-copied', text: 'That moved the file instead of copying it: the original is gone.', when: { check: absent('~/report.txt', 'original gone') }, fatal: true }],
    traps: [
      { profiles: POSIX, steps: ['mv report.txt backup/'], misconception: 'moved-instead-of-copied' },
      { profiles: PWSH, steps: ['Move-Item report.txt backup'], misconception: 'moved-instead-of-copied' },
      { profiles: CMD, steps: ['move report.txt backup'], misconception: 'moved-instead-of-copied' },
    ],
    concept: COPY_HINT,
    partial: 'Name the file first, then the destination folder.',
    worked: { bash: 'cp report.txt backup/', cmd: 'copy report.txt backup\\', pwsh: 'Copy-Item report.txt -Destination backup\\' },
    solution: { bash: ['cp report.txt backup/'], cmd: ['copy report.txt backup\\'], pwsh: ['Copy-Item report.txt -Destination backup\\'] },
  }),
  goal({
    id: 'term-05-copy-b',
    skill: 'copy',
    fixture: 'files-lab',
    goal: 'Make a copy of report.txt named report-2025.txt in the same folder.',
    checks: [{ kind: 'fileContains', path: '~/report-2025.txt', text: 'Quarterly report', label: 'report-2025.txt has the report' }, exists('~/report.txt', 'the original is still there')],
    misconceptions: [{ code: 'renamed-instead-of-copied', text: 'That renamed the file: a copy keeps the original too.', when: { check: absent('~/report.txt', 'original gone') }, fatal: true }],
    traps: [{ profiles: POSIX, steps: ['mv report.txt report-2025.txt'], misconception: 'renamed-instead-of-copied' }],
    concept: COPY_HINT,
    partial: 'When the destination is a new name, the copy gets that name.',
    worked: { bash: 'cp report.txt report-2025.txt', cmd: 'copy report.txt report-2025.txt', pwsh: 'Copy-Item report.txt report-2025.txt' },
    solution: { bash: ['cp report.txt report-2025.txt'], cmd: ['copy report.txt report-2025.txt'], pwsh: ['Copy-Item report.txt report-2025.txt'] },
  }),
  goal({
    id: 'term-05-copy-c',
    skill: 'copy',
    fixture: 'files-lab',
    goal: 'Copy notes.txt into backup, asking before replacing; keep the old one.',
    checks: [{ kind: 'fileEquals', path: '~/backup/notes.txt', text: 'Meeting notes (older backup)\n', label: 'the older backup is kept' }, asked],
    misconceptions: [
      { code: 'cp-overwrites-silently', text: 'cp replaced the existing file without asking: -i makes it ask first.', when: { check: { kind: 'fileEquals', path: '~/backup/notes.txt', text: 'Meeting notes\n', label: '' } }, fatal: true, only: POSIX },
      { code: 'cp-overwrites-silently', text: 'Copy-Item replaced the existing file without asking: -Confirm makes it ask first.', when: { check: { kind: 'fileEquals', path: '~/backup/notes.txt', text: 'Meeting notes\n', label: '' } }, fatal: true, only: PWSH },
      { code: 'cp-overwrites-silently', text: '/Y suppresses the overwrite question: without it, copy asks first.', when: { check: { kind: 'fileEquals', path: '~/backup/notes.txt', text: 'Meeting notes\n', label: '' } }, fatal: true, only: CMD },
    ],
    traps: [
      { profiles: POSIX, steps: ['cp notes.txt backup/'], misconception: 'cp-overwrites-silently' },
      { profiles: PWSH, steps: ['Copy-Item notes.txt backup\\'], misconception: 'cp-overwrites-silently' },
      { profiles: CMD, steps: ['copy /y notes.txt backup\\'], misconception: 'cp-overwrites-silently' },
    ],
    concept: 'A copy onto an existing name replaces it. An interactive option asks first.',
    partial: { bash: 'Add -i and answer n.', cmd: 'cmd.exe copy asks by default: answer No.', pwsh: 'Add -Confirm and answer N.' },
    worked: { bash: 'cp -i notes.txt backup/   then n', cmd: 'copy notes.txt backup\\   then No', pwsh: 'Copy-Item notes.txt backup\\ -Confirm   then N' },
    solution: { bash: ['cp -i notes.txt backup/', 'n'], cmd: ['copy notes.txt backup\\', 'n'], pwsh: ['Copy-Item notes.txt backup\\ -Confirm', 'n'] },
    confusion: { code: 'cp-overwrites-silently', text: 'cp and Copy-Item replace an existing destination without a word; -i / -Confirm ask first.' },
  }),
];

const SEEDED_NAMES = ['report.txt', 'notes.txt', 'draft.txt', 'temp.txt'] as const;
const SEEDED_DIRS = ['backup', 'archive', 'logs'] as const;

/** Seeded variant of "copy a file into a folder": deterministic choice of file and folder. */
export function seededFilesScenario(seed: number): Scenario {
  const file = SEEDED_NAMES[Math.abs(seed) % SEEDED_NAMES.length] ?? 'report.txt';
  const dir = SEEDED_DIRS[Math.abs(seed * 7) % SEEDED_DIRS.length] ?? 'backup';
  const posix = `cp ${file} ${dir}/`;
  return goal({
    id: `term-05-copy-s${seed}`,
    skill: 'copy',
    fixture: 'files-lab',
    goal: `Copy ${file} into the ${dir} folder, keeping the original.`,
    checks: [exists(`~/${dir}/${file}`, `${file} is in ${dir}`, 'file'), exists(`~/${file}`, 'the original is still there')],
    misconceptions: [{ code: 'moved-instead-of-copied', text: 'That moved the file instead of copying it: the original is gone.', when: { check: absent(`~/${file}`, '') }, fatal: true }],
    traps: [{ profiles: POSIX, steps: [`mv ${file} ${dir}/`], misconception: 'moved-instead-of-copied' }],
    concept: COPY_HINT,
    partial: 'Name the file first, then the destination folder.',
    worked: { bash: posix, cmd: `copy ${file} ${dir}\\`, pwsh: `Copy-Item ${file} -Destination ${dir}\\` },
    solution: { bash: [file === 'notes.txt' && dir === 'backup' ? `cp -f ${file} ${dir}/` : posix], cmd: [`copy /y ${file} ${dir}\\`], pwsh: [`Copy-Item ${file} -Destination ${dir}\\`] },
    seed,
  });
}

// ───────────────────────────── files.copy-folder ─────────────────────────────

const recursiveMisconceptions: MisconceptionRule[] = [
  { code: 'cp-folder-without-r', text: 'cp skips folders unless you add -r (copy recursively).', when: { errorCode: 'omitted-directory' }, only: POSIX },
  {
    code: 'copy-item-without-recurse',
    text: 'Without -Recurse, Copy-Item copied only the empty folder, not what is inside.',
    when: { all: [{ commandRan: 'Copy-Item', withoutFlag: '-Recurse' }, { eventSeen: 'simulator-note' }] },
    only: PWSH,
  },
  { code: 'copy-folder-as-file', text: 'copy copies the files inside a folder, not the folder itself: use xcopy with /e /i for a whole tree.', when: { all: [{ commandRan: 'copy' }, { eventSeen: 'fs-changed' }] }, only: CMD },
];

const copyFolder: Scenario[] = [
  goal({
    id: 'term-05-copy-folder-a',
    skill: 'copy-folder',
    fixture: 'files-lab',
    goal: 'Copy the whole project folder to project-backup.',
    checks: [exists('~/project-backup/src/app.js', 'project-backup has src/app.js', 'file'), exists('~/project/README.md', 'the original project is intact')],
    misconceptions: recursiveMisconceptions,
    traps: [
      { profiles: POSIX, steps: ['cp project project-backup'], misconception: 'cp-folder-without-r' },
      { profiles: PWSH, steps: ['Copy-Item project project-backup'], misconception: 'copy-item-without-recurse' },
      { profiles: CMD, steps: ['copy project project-backup'], misconception: 'copy-folder-as-file' },
    ],
    concept: 'A folder copy must be recursive: it walks into every sub-folder.',
    partial: { bash: 'cp needs -r for folders.', zsh: 'cp needs -R (or -r) for folders.', cmd: 'Use xcopy with /e (sub-folders) and /i (the destination is a folder).', pwsh: 'Copy-Item needs -Recurse for the contents.' },
    worked: { bash: 'cp -r project project-backup', zsh: 'cp -R project project-backup', cmd: 'xcopy project project-backup /e /i', pwsh: 'Copy-Item project -Destination project-backup -Recurse' },
    solution: { bash: ['cp -r project project-backup'], zsh: ['cp -R project project-backup'], cmd: ['xcopy project project-backup /e /i'], pwsh: ['Copy-Item project -Destination project-backup -Recurse'] },
    confusion: { code: 'cp-folder-without-r', text: 'cp project dest prints "omitting directory" and copies nothing; Copy-Item without -Recurse copies an empty folder.' },
  }),
  goal({
    id: 'term-05-copy-folder-b',
    skill: 'copy-folder',
    fixture: 'files-lab',
    goal: 'Copy the project folder into the existing backup folder.',
    checks: [exists('~/backup/project/src/utils/format.js', 'backup/project has every file', 'file')],
    misconceptions: recursiveMisconceptions,
    traps: [{ profiles: POSIX, steps: ['cp project backup/'], misconception: 'cp-folder-without-r' }],
    concept: 'When the destination is an existing folder, the copy goes inside it under the same name.',
    partial: { bash: 'cp -r project backup/', cmd: 'xcopy needs the full destination: backup\\project with /e /i.', pwsh: 'Copy-Item project backup -Recurse' },
    worked: { bash: 'cp -r project backup/', zsh: 'cp -R project backup/', cmd: 'xcopy project backup\\project /e /i', pwsh: 'Copy-Item project backup -Recurse' },
    solution: { bash: ['cp -r project backup/'], zsh: ['cp -R project backup/'], cmd: ['xcopy project backup\\project /e /i'], pwsh: ['Copy-Item project backup -Recurse'] },
  }),
  goal({
    id: 'term-05-copy-folder-c',
    skill: 'copy-folder',
    fixture: 'files-lab',
    goal: 'Copy project/src to a new folder src-copy in your home.',
    checks: [exists('~/src-copy/app.js', 'src-copy/app.js', 'file'), exists('~/src-copy/utils/format.js', 'src-copy/utils/format.js', 'file')],
    misconceptions: recursiveMisconceptions,
    traps: [{ profiles: POSIX, steps: ['cp project/src src-copy'], misconception: 'cp-folder-without-r' }],
    concept: 'Any folder can be the source, including one inside another folder.',
    partial: 'Give the inner path as the source and the new name as the destination.',
    worked: { bash: 'cp -r project/src src-copy', zsh: 'cp -R project/src src-copy', cmd: 'xcopy project\\src src-copy /e /i', pwsh: 'Copy-Item project\\src src-copy -Recurse' },
    solution: { bash: ['cp -r project/src src-copy'], zsh: ['cp -R project/src src-copy'], cmd: ['xcopy project\\src src-copy /e /i'], pwsh: ['Copy-Item project\\src src-copy -Recurse'] },
  }),
];

// ───────────────────────────── files.move ─────────────────────────────

const move: Scenario[] = [
  goal({
    id: 'term-05-move-a',
    skill: 'move',
    fixture: 'files-lab',
    goal: 'Move report.txt into the archive folder.',
    checks: [exists('~/archive/report.txt', 'report.txt is in archive', 'file'), absent('~/report.txt', 'nothing left behind')],
    misconceptions: [{ code: 'copied-instead-of-moved', text: 'That made a copy: a move leaves nothing behind.', when: { all: [{ check: exists('~/archive/report.txt', '') }, { check: exists('~/report.txt', '') }] } }],
    traps: [{ profiles: POSIX, steps: ['cp report.txt archive/'], misconception: 'copied-instead-of-moved' }],
    concept: 'Moving changes where a file lives; nothing stays at the old place.',
    partial: 'Name the file, then the destination folder.',
    worked: { bash: 'mv report.txt archive/', cmd: 'move report.txt archive\\', pwsh: 'Move-Item report.txt -Destination archive\\' },
    solution: { bash: ['mv report.txt archive/'], cmd: ['move report.txt archive\\'], pwsh: ['Move-Item report.txt -Destination archive\\'] },
  }),
  goal({
    id: 'term-05-move-b',
    skill: 'move',
    fixture: 'files-lab',
    goal: 'Move draft.txt into archive without replacing the one already there.',
    checks: [
      { kind: 'fileEquals', path: '~/archive/draft.txt', text: 'Draft v1 (archived)\n', label: 'archive/draft.txt is still v1' },
      { kind: 'commandRan', name: ['mv', 'move', 'Move-Item'], label: 'a move was attempted' },
    ],
    misconceptions: [
      { code: 'mv-overwrites-silently', text: 'mv replaced the archived file without a word: -i asks first, -n never replaces.', when: { check: { kind: 'fileEquals', path: '~/archive/draft.txt', text: 'Draft v2\n', label: '' } }, fatal: true, only: POSIX },
      { code: 'mv-overwrites-silently', text: '-Force told Move-Item to replace the archived file.', when: { check: { kind: 'fileEquals', path: '~/archive/draft.txt', text: 'Draft v2\n', label: '' } }, fatal: true, only: PWSH },
      { code: 'mv-overwrites-silently', text: '/Y suppresses the overwrite question: without it, move asks first.', when: { check: { kind: 'fileEquals', path: '~/archive/draft.txt', text: 'Draft v2\n', label: '' } }, fatal: true, only: CMD },
    ],
    traps: [
      { profiles: POSIX, steps: ['mv draft.txt archive/'], misconception: 'mv-overwrites-silently' },
      { profiles: PWSH, steps: ['Move-Item draft.txt archive\\ -Force'], misconception: 'mv-overwrites-silently' },
      { profiles: CMD, steps: ['move /y draft.txt archive\\'], misconception: 'mv-overwrites-silently' },
    ],
    concept: 'Moving onto an existing name replaces it silently in bash and zsh.',
    partial: { bash: 'mv -i asks before replacing; answer n.', cmd: 'cmd.exe move asks by default: answer No.', pwsh: 'Move-Item refuses to replace an existing file unless you add -Force.' },
    worked: { bash: 'mv -i draft.txt archive/   then n', cmd: 'move draft.txt archive\\   then No', pwsh: 'Move-Item draft.txt archive\\' },
    solution: { bash: ['mv -i draft.txt archive/', 'n'], cmd: ['move draft.txt archive\\', 'n'], pwsh: ['Move-Item draft.txt archive\\'] },
    confusion: { code: 'mv-overwrites-silently', text: 'mv onto an existing file replaces it with no question; -i asks, -n refuses.' },
  }),
  goal({
    id: 'term-05-move-c',
    skill: 'move',
    fixture: 'files-lab',
    goal: 'Move every .log file into the logs folder with a single command.',
    checks: [exists('~/logs/server.log', 'server.log in logs', 'file'), exists('~/logs/worker.log', 'worker.log in logs', 'file'), absent('~/server.log', 'no .log left in home')],
    misconceptions: [{ code: 'copied-instead-of-moved', text: 'That made copies: a move leaves nothing behind.', when: { all: [{ check: exists('~/logs/server.log', '') }, { check: exists('~/server.log', '') }] } }],
    traps: [{ profiles: POSIX, steps: ['cp *.log logs/'], misconception: 'copied-instead-of-moved' }],
    concept: 'A wildcard such as *.log names every matching file at once.',
    partial: 'Use *.log as the source and logs as the destination.',
    worked: { bash: 'mv *.log logs/', cmd: 'move *.log logs', pwsh: 'Move-Item *.log logs' },
    solution: { bash: ['mv *.log logs/'], cmd: ['move *.log logs'], pwsh: ['Move-Item *.log logs'] },
  }),
];

// ───────────────────────────── files.rename ─────────────────────────────

const rename: Scenario[] = [
  goal({
    id: 'term-05-rename-a',
    skill: 'rename',
    fixture: 'files-lab',
    goal: 'Rename draft.txt to final.txt.',
    checks: [exists('~/final.txt', 'final.txt exists', 'file'), absent('~/draft.txt', 'draft.txt is gone')],
    misconceptions: [{ code: 'copied-instead-of-renamed', text: 'That made a second file: renaming keeps one file under a new name.', when: { all: [{ check: exists('~/final.txt', '') }, { check: exists('~/draft.txt', '') }] } }],
    traps: [{ profiles: POSIX, steps: ['cp draft.txt final.txt'], misconception: 'copied-instead-of-renamed' }],
    concept: 'Renaming is a move within the same folder.',
    partial: { bash: 'mv old new renames.', cmd: 'ren old new renames.', pwsh: 'Rename-Item old -NewName new.' },
    worked: { bash: 'mv draft.txt final.txt', cmd: 'ren draft.txt final.txt', pwsh: 'Rename-Item draft.txt -NewName final.txt' },
    solution: { bash: ['mv draft.txt final.txt'], cmd: ['ren draft.txt final.txt'], pwsh: ['Rename-Item draft.txt -NewName final.txt'] },
  }),
  goal({
    id: 'term-05-rename-b',
    skill: 'rename',
    fixture: 'files-lab',
    goal: 'Rename the folder photos-2024 to photos-archive.',
    checks: [exists('~/photos-archive/beach.jpg', 'photos-archive has beach.jpg', 'file'), absent('~/photos-2024', 'photos-2024 is gone')],
    concept: 'Folders are renamed with the same command as files.',
    partial: 'Old name first, new name second.',
    worked: { bash: 'mv photos-2024 photos-archive', cmd: 'ren photos-2024 photos-archive', pwsh: 'Rename-Item photos-2024 photos-archive' },
    solution: { bash: ['mv photos-2024 photos-archive'], cmd: ['ren photos-2024 photos-archive'], pwsh: ['Rename-Item photos-2024 photos-archive'] },
  }),
  goal({
    id: 'term-05-rename-c',
    skill: 'rename',
    fixture: 'files-lab',
    goal: 'Rename notes.txt to meeting notes.txt (with a space).',
    checks: [exists('~/meeting notes.txt', '"meeting notes.txt" exists', 'file'), absent('~/notes.txt', 'notes.txt is gone')],
    misconceptions: [
      {
        code: 'unquoted-space-in-name',
        text: 'Without quotes the space split the new name into two arguments.',
        when: { any: [{ errorCode: 'not-a-directory' }, { errorCode: 'syntax-error' }, { errorCode: 'too-many-arguments' }] },
      },
    ],
    traps: [
      { profiles: POSIX, steps: ['mv notes.txt meeting notes.txt'], misconception: 'unquoted-space-in-name' },
      { profiles: CMD, steps: ['ren notes.txt meeting notes.txt'], misconception: 'unquoted-space-in-name' },
      { profiles: PWSH, steps: ['Rename-Item notes.txt meeting notes.txt'], misconception: 'unquoted-space-in-name' },
    ],
    concept: 'A name with a space must be quoted to stay one argument.',
    partial: 'Quote the new name.',
    worked: { bash: "mv notes.txt 'meeting notes.txt'", cmd: 'ren notes.txt "meeting notes.txt"', pwsh: "Rename-Item notes.txt 'meeting notes.txt'" },
    solution: { bash: ["mv notes.txt 'meeting notes.txt'"], cmd: ['ren notes.txt "meeting notes.txt"'], pwsh: ["Rename-Item notes.txt 'meeting notes.txt'"] },
  }),
];

// ───────────────────────────── files.delete ─────────────────────────────

const del: Scenario[] = [
  goal({
    id: 'term-05-delete-a',
    skill: 'delete',
    fixture: 'files-lab',
    goal: 'Delete old.log.',
    checks: [absent('~/old.log', 'old.log is gone'), exists('~/report.txt', 'other files are untouched')],
    misconceptions: [{ code: 'rmdir-on-file', text: 'rmdir removes empty folders, not files: use rm.', when: { commandRan: 'rmdir' }, only: POSIX }],
    traps: [{ profiles: POSIX, steps: ['rmdir old.log'], misconception: 'rmdir-on-file' }],
    concept: 'Deleting from the terminal is permanent: there is no Recycle Bin or Trash.',
    partial: { bash: 'rm followed by the file name.', cmd: 'del followed by the file name.', pwsh: 'Remove-Item followed by the file name.' },
    worked: { bash: 'rm old.log', cmd: 'del old.log', pwsh: 'Remove-Item old.log' },
    solution: { bash: ['rm old.log'], cmd: ['del old.log'], pwsh: ['Remove-Item old.log'] },
  }),
  goal({
    id: 'term-05-delete-b',
    skill: 'delete',
    fixture: 'files-lab',
    goal: 'Delete temp.txt, but have the shell ask first (answer yes).',
    checks: [absent('~/temp.txt', 'temp.txt is gone'), asked],
    misconceptions: [{ code: 'deleted-without-confirmation', text: 'It is gone, but nothing asked you first: -i (del /p, -Confirm) makes the shell ask.', when: { all: [{ check: absent('~/temp.txt', '') }] }, fatal: true }],
    traps: [{ profiles: POSIX, steps: ['rm temp.txt'], misconception: 'deleted-without-confirmation' }],
    concept: 'An interactive option turns a silent delete into a question.',
    partial: { bash: 'rm -i asks before each file.', cmd: 'del /p asks before each file.', pwsh: 'Remove-Item -Confirm asks before acting.' },
    worked: { bash: 'rm -i temp.txt   then y', cmd: 'del /p temp.txt   then y', pwsh: 'Remove-Item temp.txt -Confirm   then Y' },
    solution: { bash: ['rm -i temp.txt', 'y'], cmd: ['del /p temp.txt', 'y'], pwsh: ['Remove-Item temp.txt -Confirm', 'y'] },
  }),
  goal({
    id: 'term-05-delete-c',
    skill: 'delete',
    fixture: 'files-lab',
    goal: 'Delete both .tmp files with one wildcard, and nothing else.',
    checks: [absent('~/cache1.tmp', 'cache1.tmp is gone'), absent('~/cache2.tmp', 'cache2.tmp is gone'), exists('~/report.txt', 'report.txt is untouched'), exists('~/temp.txt', 'temp.txt is untouched')],
    misconceptions: [{ code: 'wildcard-too-broad', text: 'The pattern matched more than the .tmp files: other files are gone.', when: { check: absent('~/report.txt', '') }, fatal: true }],
    traps: [{ profiles: ['linux-bash'], steps: ['rm *'], misconception: 'wildcard-too-broad' }],
    concept: 'A wildcard selects names by pattern: *.tmp means "anything ending in .tmp".',
    partial: 'Put *.tmp after the delete command.',
    worked: { bash: 'rm *.tmp', cmd: 'del *.tmp', pwsh: 'Remove-Item *.tmp' },
    solution: { bash: ['rm *.tmp'], cmd: ['del *.tmp'], pwsh: ['Remove-Item *.tmp'] },
  }),
];

// ───────────────────────────── files.delete-folder ─────────────────────────────

const deleteFolder: Scenario[] = [
  goal({
    id: 'term-05-delete-folder-a',
    skill: 'delete-folder',
    fixture: 'files-lab',
    goal: 'Delete the build folder and everything in it.',
    checks: [absent('~/build', 'build is gone')],
    misconceptions: [
      { code: 'rmdir-on-non-empty', text: 'rmdir (rd) only removes empty folders: a folder with contents needs rm -r (rd /s).', when: { errorCode: 'not-empty' } },
      { code: 'rm-folder-without-r', text: 'rm refuses folders unless you add -r (recursive).', when: { errorCode: 'is-a-directory' } },
    ],
    traps: [
      { profiles: POSIX, steps: ['rmdir build'], misconception: 'rmdir-on-non-empty' },
      { profiles: ['linux-bash'], steps: ['rm build'], misconception: 'rm-folder-without-r' },
      { profiles: CMD, steps: ['rd build'], misconception: 'rmdir-on-non-empty' },
    ],
    concept: 'Removing a folder with contents is recursive: everything inside goes too.',
    partial: { bash: 'rm needs -r for a folder.', cmd: 'rd needs /s for a folder with contents (it asks to confirm).', pwsh: 'Remove-Item needs -Recurse for a folder with contents.' },
    worked: { bash: 'rm -r build', cmd: 'rd /s build   then y', pwsh: 'Remove-Item build -Recurse' },
    solution: { bash: ['rm -r build'], cmd: ['rd /s build', 'y'], pwsh: ['Remove-Item build -Recurse'] },
    confusion: { code: 'rmdir-on-non-empty', text: 'rmdir build says "Directory not empty": it only removes empty folders. rm -r removes a folder and its contents.' },
  }),
  goal({
    id: 'term-05-delete-folder-b',
    skill: 'delete-folder',
    fixture: 'files-lab',
    goal: 'Delete build and its contents, asking first (answer yes).',
    checks: [absent('~/build', 'build is gone'), asked],
    misconceptions: [{ code: 'deleted-without-confirmation', text: 'It is gone, but nothing asked first: rm -rI (rd /s, -Confirm) asks once before a recursive delete.', when: { check: absent('~/build', '') }, fatal: true }],
    traps: [{ profiles: POSIX, steps: ['rm -rf build'], misconception: 'deleted-without-confirmation' }],
    concept: 'A recursive delete can ask once before it starts.',
    partial: { bash: 'rm -rI asks once for the whole folder.', cmd: 'rd /s asks "Are you sure (Y/N)?".', pwsh: 'Add -Confirm to Remove-Item -Recurse.' },
    worked: { bash: 'rm -rI build   then y', cmd: 'rd /s build   then y', pwsh: 'Remove-Item build -Recurse -Confirm   then Y' },
    solution: { bash: ['rm -rI build', 'y'], cmd: ['rd /s build', 'y'], pwsh: ['Remove-Item build -Recurse -Confirm', 'y'] },
  }),
  goal({
    id: 'term-05-delete-folder-c',
    skill: 'delete-folder',
    fixture: 'files-lab',
    goal: 'Delete project/dist but keep the rest of the project.',
    checks: [absent('~/project/dist', 'project/dist is gone'), exists('~/project/README.md', 'the rest of project is kept')],
    misconceptions: [{ code: 'deleted-parent-folder', text: 'You removed the whole project: name the inner folder, project/dist.', when: { check: absent('~/project', '') }, fatal: true }],
    traps: [{ profiles: POSIX, steps: ['rm -r project'], misconception: 'deleted-parent-folder' }],
    concept: 'A path can point at a folder inside another one.',
    partial: { bash: 'rm -r with the path project/dist.', cmd: 'rd /s /q with the path project\\dist.', pwsh: 'Remove-Item -Recurse with the path project\\dist.' },
    worked: { bash: 'rm -r project/dist', cmd: 'rd /s /q project\\dist', pwsh: 'Remove-Item project\\dist -Recurse' },
    solution: { bash: ['rm -r project/dist'], cmd: ['rd /s /q project\\dist'], pwsh: ['Remove-Item project\\dist -Recurse'] },
  }),
  goal({
    id: 'term-05-delete-folder-e',
    skill: 'delete-folder',
    fixture: 'files-lab',
    profiles: PWSH,
    goal: 'Preview what deleting build would remove, without deleting it.',
    checks: [{ kind: 'outputMatches', pattern: String.raw`What if: Performing the operation "Remove Directory" on target ".*build"`, label: 'the preview is on screen' }, exists('~/build', 'build is still there', 'dir')],
    misconceptions: [{ code: 'deleted-instead-of-preview', text: 'Without -WhatIf, Remove-Item deletes at once; -WhatIf only shows what would happen.', when: { check: absent('~/build', 'build is gone') }, fatal: true }],
    traps: [{ profiles: PWSH, steps: ['Remove-Item build -Recurse'], misconception: 'deleted-instead-of-preview' }],
    concept: '-WhatIf runs a PowerShell command in preview mode: it says what it would do and changes nothing.',
    partial: 'Add -WhatIf to the delete command.',
    worked: { bash: 'rm -ri build', cmd: 'rd /s build', pwsh: 'Remove-Item build -Recurse -WhatIf' },
    solution: { bash: [], cmd: [], pwsh: ['Remove-Item build -Recurse -WhatIf'] },
  }),
];

// ───────────────────────────── files.remove-empty-dir ─────────────────────────────

const removeEmpty: Scenario[] = [
  goal({
    id: 'term-05-remove-empty-dir-a',
    skill: 'remove-empty-dir',
    fixture: 'files-lab',
    goal: 'Remove the empty folder old-folder.',
    checks: [absent('~/old-folder', 'old-folder is gone')],
    misconceptions: [{ code: 'rm-folder-without-r', text: 'rm without -r refuses folders; rmdir removes an empty one.', when: { errorCode: 'is-a-directory' }, only: POSIX }],
    traps: [{ profiles: POSIX, steps: ['rm old-folder'], misconception: 'rm-folder-without-r' }],
    concept: 'An empty folder has its own remove command, which refuses folders that still hold something.',
    partial: { bash: 'rmdir with the folder name.', cmd: 'rd with the folder name.', pwsh: 'Remove-Item with the folder name.' },
    worked: { bash: 'rmdir old-folder', cmd: 'rd old-folder', pwsh: 'Remove-Item old-folder' },
    solution: { bash: ['rmdir old-folder'], cmd: ['rd old-folder'], pwsh: ['Remove-Item old-folder'] },
  }),
  goal({
    id: 'term-05-remove-empty-dir-b',
    skill: 'remove-empty-dir',
    fixture: 'files-lab',
    start: '~/Documents',
    goal: 'You are in Documents. Remove the empty folder ~/tmp-empty.',
    checks: [absent('~/tmp-empty', 'tmp-empty is gone')],
    misconceptions: [{ code: 'wrong-start-point', text: 'tmp-empty is not inside Documents: go through the parent (../tmp-empty).', when: { errorCode: 'no-such-path' } }],
    traps: [{ profiles: POSIX, steps: ['rmdir tmp-empty'], misconception: 'wrong-start-point' }],
    concept: 'A relative path starting with .. reaches a folder next to the current one.',
    partial: { bash: 'rmdir ../tmp-empty', cmd: 'rd ..\\tmp-empty', pwsh: 'Remove-Item ..\\tmp-empty' },
    worked: { bash: 'rmdir ../tmp-empty', cmd: 'rd ..\\tmp-empty', pwsh: 'Remove-Item ..\\tmp-empty' },
    solution: { bash: ['rmdir ../tmp-empty'], cmd: ['rd ..\\tmp-empty'], pwsh: ['Remove-Item ..\\tmp-empty'] },
  }),
  goal({
    id: 'term-05-remove-empty-dir-c',
    skill: 'remove-empty-dir',
    fixture: 'files-lab',
    profiles: ['linux-bash', 'macos-zsh', 'windows-cmd'],
    goal: 'Remove the empty folder logs-old with the empty-only command.',
    checks: [absent('~/logs-old', 'logs-old is gone'), { kind: 'commandRan', name: ['rmdir', 'rd'], label: 'used rmdir (rd)' }],
    misconceptions: [{ code: 'recursive-delete-for-empty-folder', text: 'rm -r works too, but it deletes contents without a second thought; rmdir is the safe tool for empty folders.', when: { commandRan: 'rm', withFlag: '-r' } }],
    traps: [{ profiles: POSIX, steps: ['rm -r logs-old'], misconception: 'recursive-delete-for-empty-folder' }],
    concept: 'rmdir only succeeds on empty folders, which makes it a safe habit.',
    partial: { bash: 'rmdir logs-old', cmd: 'rd logs-old', pwsh: 'rd logs-old' },
    worked: { bash: 'rmdir logs-old', cmd: 'rd logs-old', pwsh: 'rd logs-old' },
    solution: { bash: ['rmdir logs-old'], cmd: ['rd logs-old'], pwsh: [] },
  }),
];

// ───────────────────────────── files.symlink ─────────────────────────────

const SITE = { bash: '/home/user/projects/site', zsh: '/Users/user/projects/site', win: 'C:\\Users\\user\\projects\\site' };

const symlink: Scenario[] = [
  goal({
    id: 'term-05-symlink-a',
    skill: 'symlink',
    fixture: 'files-lab',
    goal: 'Create a symbolic link named current that points to projects/site.',
    checks: [exists('~/current', 'current is a link', 'link'), { kind: 'linkTargets', path: '~/current', target: '~/projects/site', label: 'current points to projects/site' }],
    misconceptions: [{ code: 'copied-instead-of-linked', text: 'cp made an independent copy; ln -s makes a pointer to the original folder.', when: { commandRan: 'cp' }, only: POSIX }],
    traps: [{ profiles: POSIX, steps: ['cp -r projects/site current'], misconception: 'copied-instead-of-linked' }],
    concept: 'A symbolic link is a small entry that points to another path.',
    partial: { bash: 'ln -s TARGET LINKNAME (target first).', cmd: 'mklink /d LINKNAME TARGET (link name first).', pwsh: 'New-Item -ItemType SymbolicLink -Path LINKNAME -Target TARGET.' },
    worked: { bash: `ln -s ${SITE.bash} current`, zsh: `ln -s ${SITE.zsh} current`, cmd: `mklink /d current ${SITE.win}`, pwsh: `New-Item -ItemType SymbolicLink -Path current -Target ${SITE.win}` },
    solution: { bash: [`ln -s ${SITE.bash} current`], zsh: [`ln -s ${SITE.zsh} current`], cmd: [`mklink /d current ${SITE.win}`], pwsh: [`New-Item -ItemType SymbolicLink -Path current -Target ${SITE.win}`] },
  }),
  goal({
    id: 'term-05-symlink-b',
    skill: 'symlink',
    fixture: 'files-lab',
    goal: 'Create a link named site-link to projects/site.',
    checks: [exists('~/site-link', 'site-link is a link', 'link'), { kind: 'linkTargets', path: '~/site-link', target: '~/projects/site', label: 'site-link points to projects/site' }],
    misconceptions: [
      { code: 'ln-arguments-reversed', text: 'The arguments were reversed: ln -s takes the target first, then the name of the new link.', when: { check: exists('~/projects/site/site-link', '') }, only: POSIX },
      { code: 'mklink-arguments-reversed', text: 'mklink takes the new link name first, then the target: the opposite of ln -s.', when: { errorCode: 'already-exists' }, only: CMD },
    ],
    traps: [
      { profiles: POSIX, steps: ['ln -s site-link projects/site'], misconception: 'ln-arguments-reversed' },
      { profiles: CMD, steps: [`mklink /d ${SITE.win} site-link`], misconception: 'mklink-arguments-reversed' },
    ],
    concept: 'The two names play different roles: what the link points to, and what the link is called.',
    partial: { bash: 'ln -s: target first, link name second.', cmd: 'mklink: link name first, target second.', pwsh: 'Named parameters: -Path is the link, -Target what it points to.' },
    worked: { bash: 'ln -s projects/site site-link', cmd: `mklink /d site-link ${SITE.win}`, pwsh: `New-Item -ItemType SymbolicLink -Path site-link -Target ${SITE.win}` },
    solution: { bash: ['ln -s projects/site site-link'], cmd: [`mklink /d site-link ${SITE.win}`], pwsh: [`New-Item -ItemType SymbolicLink -Path site-link -Target ${SITE.win}`] },
    confusion: { code: 'ln-arguments-reversed', text: 'ln -s and mklink take their two names in opposite orders.' },
  }),
  goal({
    id: 'term-05-symlink-c',
    skill: 'symlink',
    fixture: 'files-links',
    goal: 'Make the link current point to projects/site instead.',
    checks: [{ kind: 'linkTargets', path: '~/current', target: '~/projects/site', label: 'current points to projects/site' }, exists('~/projects/old-site/index.html', 'old-site is untouched')],
    misconceptions: [
      { code: 'ln-followed-existing-link', text: 'ln followed the existing link into old-site and made the new link inside it: add -n (with -f) to replace the link itself.', when: { check: exists('~/projects/old-site/site', '') }, only: POSIX },
      { code: 'link-exists', text: 'A link named current already exists: replace it (-f / -Force) or remove it first.', when: { errorCode: 'already-exists' } },
    ],
    traps: [
      { profiles: POSIX, steps: ['ln -sf projects/site current'], misconception: 'ln-followed-existing-link' },
      { profiles: PWSH, steps: [`New-Item -ItemType SymbolicLink -Path current -Target ${SITE.win}`], misconception: 'link-exists' },
    ],
    concept: 'Replacing a link means removing the old pointer, not writing into the folder it points to.',
    partial: { bash: 'ln -sfn replaces the link itself (-n: do not follow it).', cmd: 'Remove the old link with rmdir, then mklink /d again.', pwsh: 'New-Item -ItemType SymbolicLink with -Force replaces the link.' },
    worked: { bash: 'ln -sfn projects/site current', cmd: `rmdir current   then   mklink /d current ${SITE.win}`, pwsh: `New-Item -ItemType SymbolicLink -Path current -Target ${SITE.win} -Force` },
    solution: { bash: ['ln -sfn projects/site current'], cmd: ['rmdir current', `mklink /d current ${SITE.win}`], pwsh: [`New-Item -ItemType SymbolicLink -Path current -Target ${SITE.win} -Force`] },
  }),
];

export const FILES_SCENARIOS: readonly Scenario[] = [
  ...makeDir,
  ...newFile,
  ...copy,
  seededFilesScenario(1),
  seededFilesScenario(2),
  ...copyFolder,
  ...move,
  ...rename,
  ...del,
  ...deleteFolder,
  ...removeEmpty,
  ...symlink,
];

/** Unused helper kept for symmetry with other families' scenario files. */
export const FILES_PROFILES_BY_DIALECT: Readonly<Record<string, readonly ShellProfileId[]>> = { posix: POSIX, cmd: CMD, pwsh: PWSH };
