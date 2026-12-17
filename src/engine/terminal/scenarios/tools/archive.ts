/**
 * Archive and backup scenarios (module 10): archive.tar-create, archive.tar-extract, archive.zip,
 * backup.sync. Confusions: the archive name must follow -f, packing node_modules, a second tar -c
 * overwriting the first archive, a tarbomb spilled into the current folder, extracting just to look,
 * -C needing an existing folder, Expand-Archive only reading .zip, zip without -r, Compress-Archive with
 * \* dropping the folder, no zip command on Windows, unzip overwriting files here, the rsync trailing
 * slash, robocopy without /E, --delete or /MIR without a dry run, a mirror run backwards.
 */
import type { Scenario } from '../types.ts';
import { ALL, CMD, POSIX, PWSH, WINDOWS, absent, confusion, confusionText, contains, custom, exists, goal, ran, trap, when } from './common.ts';

const tarFirst = { bash: 'tar -czf site-backup.tar.gz site/', cmd: 'tar -czf site-backup.tar.gz site', pwsh: 'tar -czf site-backup.tar.gz site' };

const tarCreate: Scenario[] = [
  goal({
    id: 'term-10-archive-tar-create-a',
    skill: 'archive.tar-create',
    module: '10',
    fixture: 'tools-archive',
    goal: 'Pack the site folder into site-backup.tar.gz.',
    checks: [custom('archiveHas', { path: '~/site-backup.tar.gz', entries: ['site/index.html', 'site/css/site.css'], format: 'tar.gz' }, 'site-backup.tar.gz holds site/')],
    misconceptions: [confusion('tar-f-order', 'The archive name comes right after f; tar -czf site/ … tried to write the archive into the folder.', when(ran({ program: 'tar', status: 'nonzero' }, '')))],
    traps: [trap(ALL, ['tar -czf site/ site-backup.tar.gz'], 'tar-f-order')],
    concept: 'c creates, z compresses with gzip, f names the archive; what to pack comes last.',
    partial: 'tar -czf, then the archive name, then the folder.',
    worked: tarFirst,
    solution: { bash: [tarFirst.bash], cmd: [tarFirst.cmd], pwsh: [tarFirst.pwsh] },
    confusion: confusionText('tar-f-order', 'Swapping the archive name and the folder after -f.'),
  }),
  goal({
    id: 'term-10-archive-tar-create-b',
    skill: 'archive.tar-create',
    module: '10',
    fixture: 'tools-archive',
    goal: 'Pack site into site.tar.gz, leaving out its node_modules folder.',
    checks: [custom('archiveHas', { path: '~/site.tar.gz', entries: ['site/index.html'], lacks: 'node_modules' }, 'site.tar.gz without node_modules')],
    misconceptions: [confusion('tar-no-exclude', 'node_modules went into the archive; --exclude=node_modules (before the folder) leaves it out.', when(custom('archiveHas', { path: '~/site.tar.gz', entries: ['site/node_modules'] }, '')))],
    traps: [trap(ALL, ['tar -czf site.tar.gz site'], 'tar-no-exclude')],
    concept: '--exclude=PATTERN skips matching files and folders anywhere in the tree.',
    partial: 'Put --exclude=node_modules before -czf.',
    worked: 'tar --exclude=node_modules -czf site.tar.gz site',
    solution: ['tar --exclude=node_modules -czf site.tar.gz site'],
  }),
  goal({
    id: 'term-10-archive-tar-create-c',
    skill: 'archive.tar-create',
    module: '10',
    fixture: 'tools-archive',
    goal: 'Make one archive, web.tar.gz, holding both site and docs.',
    checks: [custom('archiveHas', { path: '~/web.tar.gz', entries: ['site/index.html', 'docs/guide.md'] }, 'web.tar.gz holds site and docs')],
    misconceptions: [confusion('tar-overwrites', 'The second tar -c replaced the archive; list every folder in one command.', when(custom('archiveHas', { path: '~/web.tar.gz', entries: ['docs/guide.md'] }, '')))],
    traps: [trap(ALL, ['tar -czf web.tar.gz site', 'tar -czf web.tar.gz docs'], 'tar-overwrites')],
    concept: 'tar -c starts a new archive each time; give it all the paths at once.',
    partial: 'Name both folders after the archive.',
    worked: 'tar -czf web.tar.gz site docs',
    solution: ['tar -czf web.tar.gz site docs'],
  }),
];

const tmpApp = { bash: '/tmp/app', cmd: 'C:\\Temp\\app', pwsh: 'C:\\Temp\\app' };
const tarExtract: Scenario[] = [
  goal({
    id: 'term-10-archive-tar-extract-a',
    skill: 'archive.tar-extract',
    module: '10',
    fixture: 'tools-archive',
    start: '~/Downloads',
    goal: 'Unpack app.tar.gz into /tmp/app (C:\\Temp\\app on Windows).',
    checks: [exists('/tmp/app/index.html', 'files in /tmp/app', 'file', POSIX), exists('C:\\Temp\\app\\index.html', 'files in C:\\Temp\\app', 'file', WINDOWS), absent('~/Downloads/index.html', 'Downloads left clean')],
    misconceptions: [confusion('tarbomb', 'This archive has no top folder, so its files spilled into Downloads and replaced README.md; list it first and extract with -C.', when(exists('~/Downloads/index.html', '')), { fatal: true })],
    traps: [trap(ALL, ['tar -xzf app.tar.gz'], 'tarbomb')],
    concept: 'Some archives hold loose files: look inside with -t, then extract into a folder of its own with -C.',
    partial: { bash: 'mkdir -p /tmp/app, then tar -xzf app.tar.gz -C /tmp/app.', cmd: 'mkdir C:\\Temp\\app, then tar -xzf app.tar.gz -C C:\\Temp\\app.', pwsh: 'mkdir C:\\Temp\\app, then tar -xzf app.tar.gz -C C:\\Temp\\app.' },
    worked: { bash: `tar -tzf app.tar.gz   then mkdir -p ${tmpApp.bash}   then tar -xzf app.tar.gz -C ${tmpApp.bash}`, cmd: `mkdir ${tmpApp.cmd}   then tar -xzf app.tar.gz -C ${tmpApp.cmd}`, pwsh: `mkdir ${tmpApp.pwsh}   then tar -xzf app.tar.gz -C ${tmpApp.pwsh}` },
    solution: { bash: ['tar -tzf app.tar.gz', `mkdir -p ${tmpApp.bash}`, `tar -xzf app.tar.gz -C ${tmpApp.bash}`], cmd: [`mkdir ${tmpApp.cmd}`, `tar -xzf app.tar.gz -C ${tmpApp.cmd}`], pwsh: [`mkdir ${tmpApp.pwsh}`, `tar -xzf app.tar.gz -C ${tmpApp.pwsh}`] },
    confusion: confusionText('tarbomb', 'Extracting an archive without a top folder into a busy folder (a tarbomb).'),
  }),
  goal({
    id: 'term-10-archive-tar-extract-b',
    skill: 'archive.tar-extract',
    module: '10',
    fixture: 'tools-archive',
    start: '~/Downloads',
    goal: 'Without extracting it, how many files does app.tar.gz contain?',
    checks: [ran({ program: 'tar', flag: '-t|--list', status: 'zero' }, 'archive listed'), absent('~/Downloads/index.html', 'nothing extracted')],
    question: { text: 'Number of files:', answer: { type: 'number', truth: { kind: 'custom', truth: 'tools.archiveFileCount', params: { path: '~/Downloads/app.tar.gz' } } } },
    misconceptions: [confusion('extract-to-look', 'Extracting just to look spilled the files into Downloads; tar -tzf lists the contents instead.', when(exists('~/Downloads/index.html', '')))],
    traps: [trap(ALL, ['tar -xzf app.tar.gz'], 'extract-to-look')],
    concept: 't lists an archive without writing anything.',
    partial: 'Replace x by t: tar -tzf.',
    worked: 'tar -tzf app.tar.gz',
    solution: ['tar -tzf app.tar.gz'],
  }),
  goal({
    id: 'term-10-archive-tar-extract-c',
    skill: 'archive.tar-extract',
    module: '10',
    fixture: 'tools-archive',
    goal: 'Restore site-old.tar.gz into a new folder named restore.',
    checks: [exists('~/restore/site/index.html', 'restore/site/index.html exists', 'file')],
    misconceptions: [
      confusion('C-needs-folder', '-C changes into a folder that must already exist; create restore first.', when(ran({ program: 'tar', status: 'nonzero' }, '')), { only: [...POSIX, ...CMD] }),
      confusion('expand-archive-zip-only', 'Expand-Archive reads only .zip files; tar -xzf handles .tar.gz on Windows too.', { commandRan: 'Expand-Archive' }, { only: PWSH }),
    ],
    traps: [trap([...POSIX, ...CMD], ['tar -xzf site-old.tar.gz -C restore'], 'C-needs-folder'), trap(PWSH, ['Expand-Archive site-old.tar.gz -DestinationPath restore'], 'expand-archive-zip-only')],
    concept: 'tar -x writes into the current folder, or into the existing folder given with -C.',
    partial: 'mkdir restore, then tar -xzf site-old.tar.gz -C restore.',
    worked: 'mkdir restore   then tar -xzf site-old.tar.gz -C restore',
    solution: ['mkdir restore', 'tar -xzf site-old.tar.gz -C restore'],
  }),
];

const zip: Scenario[] = [
  goal({
    id: 'term-10-archive-zip-a',
    skill: 'archive.zip',
    module: '10',
    fixture: 'tools-archive',
    goal: 'Zip the report folder, with everything inside it, into report.zip.',
    checks: [custom('archiveHas', { path: '~/report.zip', entries: ['report/summary.txt', 'report/data/q1.csv'], format: 'zip' }, 'report.zip holds report/')],
    misconceptions: [
      confusion('zip-needs-r', 'Without -r zip stores only the empty folder entry; zip -r recurses into it.', when(custom('archiveHas', { path: '~/report.zip', entries: ['report'] }, '')), { only: POSIX }),
      confusion('zip-star-drops-folder', '.\\report\\* zips the contents without the report folder itself; give -Path .\\report.', when(custom('archiveHas', { path: '~/report.zip', entries: ['summary.txt'] }, '')), { only: PWSH }),
      confusion('no-zip-on-windows', 'Windows has no zip command; tar -a -cf report.zip report makes a zip from cmd.', { commandRan: 'zip' }, { only: CMD }),
    ],
    traps: [trap(POSIX, ['zip report.zip report'], 'zip-needs-r'), trap(PWSH, ['Compress-Archive -Path .\\report\\* -DestinationPath report.zip'], 'zip-star-drops-folder'), trap(CMD, ['zip -r report.zip report'], 'no-zip-on-windows')],
    concept: 'A .zip opens on every system; each one has its own way to make it.',
    partial: { bash: 'zip -r report.zip report/', cmd: 'tar -a -cf report.zip report (bsdtar picks zip from the name).', pwsh: 'Compress-Archive -Path .\\report -DestinationPath report.zip' },
    worked: { bash: 'zip -r report.zip report/', cmd: 'tar -a -cf report.zip report', pwsh: 'Compress-Archive -Path .\\report -DestinationPath report.zip' },
    solution: { bash: ['zip -r report.zip report/'], cmd: ['tar -a -cf report.zip report'], pwsh: ['Compress-Archive -Path .\\report -DestinationPath report.zip'] },
    confusion: confusionText('zip-needs-r', 'zip without -r on a folder stores an empty folder.'),
  }),
  goal({
    id: 'term-10-archive-zip-b',
    skill: 'archive.zip',
    module: '10',
    fixture: 'tools-archive',
    goal: 'Without extracting it, how many files are in report-old.zip?',
    checks: [ran({ program: 'unzip|tar', flag: '-l|-t', status: 'zero' }, 'zip listed'), contains('~/report/summary.txt', 'revenue up', 'nothing overwritten')],
    question: { text: 'Number of files:', answer: { type: 'number', truth: { kind: 'custom', truth: 'tools.archiveFileCount', params: { path: '~/report-old.zip' } } } },
    misconceptions: [confusion('extract-to-look', 'Extracting just to look touched your files; unzip -l (or tar -tf) only lists.', any2())],
    traps: [trap(POSIX, ['unzip -o report-old.zip'], 'extract-to-look'), trap(WINDOWS, ['tar -xf report-old.zip'], 'extract-to-look')],
    concept: 'Listing an archive is safe; extracting writes files.',
    partial: { bash: 'unzip -l report-old.zip', cmd: 'tar -tf report-old.zip', pwsh: 'tar -tf report-old.zip' },
    worked: { bash: 'unzip -l report-old.zip', cmd: 'tar -tf report-old.zip', pwsh: 'tar -tf report-old.zip' },
    solution: { bash: ['unzip -l report-old.zip'], cmd: ['tar -tf report-old.zip'], pwsh: ['tar -tf report-old.zip'] },
  }),
  goal({
    id: 'term-10-archive-zip-c',
    skill: 'archive.zip',
    module: '10',
    fixture: 'tools-archive',
    goal: 'Extract report-old.zip into a folder named old.',
    checks: [exists('~/old/report/summary.txt', 'old/report/summary.txt exists', 'file'), contains('~/report/summary.txt', 'revenue up', 'report/ untouched')],
    misconceptions: [
      confusion('unzip-overwrites-here', 'Extracting here replaced report/summary.txt with the old draft; extract into its own folder.', any2(), { fatal: true }),
      confusion('expand-default-folder', 'Without -DestinationPath Expand-Archive made a folder named report-old; name the destination old.', when(exists('~/report-old', '')), { only: PWSH }),
    ],
    traps: [trap(POSIX, ['unzip -o report-old.zip'], 'unzip-overwrites-here'), trap(CMD, ['tar -xf report-old.zip'], 'unzip-overwrites-here'), trap(PWSH, ['Expand-Archive report-old.zip'], 'expand-default-folder')],
    concept: 'Choose the destination folder when you extract.',
    partial: { bash: 'unzip report-old.zip -d old', cmd: 'mkdir old, then tar -xf report-old.zip -C old', pwsh: 'Expand-Archive report-old.zip -DestinationPath old' },
    worked: { bash: 'unzip report-old.zip -d old', cmd: 'mkdir old   then tar -xf report-old.zip -C old', pwsh: 'Expand-Archive report-old.zip -DestinationPath old' },
    solution: { bash: ['unzip report-old.zip -d old'], cmd: ['mkdir old', 'tar -xf report-old.zip -C old'], pwsh: ['Expand-Archive report-old.zip -DestinationPath old'] },
  }),
];

/** report/summary.txt now holds the old draft from report-old.zip. */
function any2() {
  return when(contains('~/report/summary.txt', 'Draft summary', ''));
}

const sync: Scenario[] = [
  goal({
    id: 'term-10-backup-sync-a',
    skill: 'backup.sync',
    module: '10',
    fixture: 'tools-backup',
    goal: 'Copy what is inside site into backup/site, subfolders included.',
    checks: [exists('~/backup/site/index.html', 'backup/site/index.html', 'file'), exists('~/backup/site/css/site.css', 'subfolders copied', 'file'), absent('~/backup/site/site', 'no nested site folder')],
    misconceptions: [
      confusion('rsync-trailing-slash', 'Without a trailing slash rsync copies the folder itself, giving backup/site/site; write site/.', when(exists('~/backup/site/site', '')), { only: POSIX }),
      confusion('robocopy-needs-e', 'robocopy copies only the top folder\u2019s files unless you add /E for subfolders.', when(absent('~/backup/site/css', '')), { only: WINDOWS }),
    ],
    traps: [trap(POSIX, ['rsync -av site backup/site/'], 'rsync-trailing-slash'), trap(WINDOWS, ['robocopy site backup\\site'], 'robocopy-needs-e')],
    concept: 'A sync tool copies a tree and, on later runs, only what changed.',
    partial: { bash: 'rsync -av site/ backup/site/ (the slash after site means its contents).', cmd: 'robocopy site backup\\site /E', pwsh: 'robocopy site backup\\site /E' },
    worked: { bash: 'rsync -av site/ backup/site/', cmd: 'robocopy site backup\\site /E', pwsh: 'robocopy site backup\\site /E' },
    solution: { bash: ['rsync -av site/ backup/site/'], cmd: ['robocopy site backup\\site /E'], pwsh: ['robocopy site backup\\site /E'] },
    confusion: confusionText('rsync-trailing-slash', 'site and site/ mean different things to rsync.'),
  }),
  goal({
    id: 'term-10-backup-sync-b',
    skill: 'backup.sync',
    module: '10',
    fixture: 'tools-backup-mirror',
    goal: 'Mirror site into backup/site exactly, after a dry run.',
    checks: [absent('~/backup/site/old.html', 'stale page removed'), contains('~/backup/site/news.html', 'News', 'new page copied'), contains('~/site/news.html', 'News', 'source untouched'), custom('dryRunFirst', { program: 'rsync' }, 'dry run first', POSIX), custom('dryRunFirst', { program: 'robocopy' }, 'listed with /L first', WINDOWS)],
    misconceptions: [
      confusion('mirror-reversed', 'Source and destination were swapped: the mirror deleted news.html from site.', when(absent('~/site/news.html', '')), { fatal: true }),
      confusion('no-dry-run', '--delete and /MIR remove files; preview with --dry-run (rsync) or /L (robocopy) first.', { any: [{ commandRan: 'rsync', withFlag: '--delete' }, { commandRan: 'robocopy' }] }),
    ],
    traps: [trap(POSIX, ['rsync -av --delete site/ backup/site/'], 'no-dry-run'), trap(POSIX, ['rsync -av --delete backup/site/ site/'], 'mirror-reversed'), trap(WINDOWS, ['robocopy site backup\\site /MIR'], 'no-dry-run'), trap(WINDOWS, ['robocopy backup\\site site /MIR'], 'mirror-reversed')],
    concept: 'Mirroring deletes whatever the source lacks: preview it, and check which side is the source.',
    partial: { bash: 'rsync -av --delete --dry-run site/ backup/site/, then the same without --dry-run.', cmd: 'robocopy site backup\\site /MIR /L, then without /L.', pwsh: 'robocopy site backup\\site /MIR /L, then without /L.' },
    worked: { bash: 'rsync -av --delete --dry-run site/ backup/site/   then rsync -av --delete site/ backup/site/', cmd: 'robocopy site backup\\site /MIR /L   then robocopy site backup\\site /MIR', pwsh: 'robocopy site backup\\site /MIR /L   then robocopy site backup\\site /MIR' },
    solution: { bash: ['rsync -av --delete --dry-run site/ backup/site/', 'rsync -av --delete site/ backup/site/'], cmd: ['robocopy site backup\\site /MIR /L', 'robocopy site backup\\site /MIR'], pwsh: ['robocopy site backup\\site /MIR /L', 'robocopy site backup\\site /MIR'] },
    confusion: confusionText('no-dry-run', 'Running --delete or /MIR without a dry run first.'),
  }),
  goal({
    id: 'term-10-backup-sync-c',
    skill: 'backup.sync',
    module: '10',
    fixture: 'tools-backup',
    goal: 'Preview a sync of site to its backup target, changing nothing.',
    checks: [
      ran({ program: 'rsync', flag: '-n|--dry-run', target: 'user@lab.example:/srv/site/', status: 'zero' }, 'dry run to the server', POSIX),
      custom('remotePath', { path: '/srv/site/news.html', exists: false }, 'server unchanged', POSIX),
      ran({ program: 'robocopy', flag: '/L' }, 'listed with /L', WINDOWS),
      absent('~/backup/site', 'nothing copied', WINDOWS),
    ],
    misconceptions: [
      confusion('dry-run-first', 'That copied for real; --dry-run (-n) only shows what would change.', when(custom('remotePath', { path: '/srv/site/news.html' }, '')), { only: POSIX }),
      confusion('robocopy-l-lists', 'Without /L robocopy copies; /L lists what it would do.', when(exists('~/backup/site', '')), { only: WINDOWS }),
    ],
    traps: [trap(POSIX, ['rsync -av site/ user@lab.example:/srv/site/'], 'dry-run-first'), trap(WINDOWS, ['robocopy site backup\\site /E'], 'robocopy-l-lists')],
    concept: 'A dry run prints the plan of a sync without touching either side.',
    partial: { bash: 'rsync -av --dry-run site/ user@lab.example:/srv/site/', cmd: 'robocopy site backup\\site /E /L', pwsh: 'robocopy site backup\\site /E /L' },
    worked: { bash: 'rsync -av --dry-run site/ user@lab.example:/srv/site/', cmd: 'robocopy site backup\\site /E /L', pwsh: 'robocopy site backup\\site /E /L' },
    solution: { bash: ['rsync -av --dry-run site/ user@lab.example:/srv/site/'], cmd: ['robocopy site backup\\site /E /L'], pwsh: ['robocopy site backup\\site /E /L'] },
  }),
];

export const ARCHIVE_SCENARIOS: readonly Scenario[] = [...tarCreate, ...tarExtract, ...zip, ...sync];
