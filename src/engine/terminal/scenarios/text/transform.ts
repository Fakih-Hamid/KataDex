/** Text family scenarios, modules 10, 12, 13: replace, fields, cut, translate, sort, count unique, diff. */
import type { Scenario } from '../types.ts';
import { B, C, P, W, WIN, Z, absent, all, cmdRan, exact, fileHas, fileIs, goal, holds, lines, m, matches, ps, trap } from './build.ts';

const SITE_HTTP = '# site settings\nhome=http://lab.example/\ndocs=http://docs.lab.example/guide\napi=http://api.lab.example/v1\ntimeout=30\n';
const SITE_HTTPS = SITE_HTTP.replace(/http:/g, 'https:');
const REPLACE_PS = "Get-Content site.conf | ForEach-Object { $_ -replace 'http:', 'https:' }";
const REPLACE_PS_FROM_BAK = "Get-Content site.conf.bak | ForEach-Object { $_ -replace 'http:', 'https:' } | Set-Content site.conf";
const PRINTED_NOT_SAVED = m('replace-not-saved', 'The replaced text was printed, but site.conf itself did not change.', holds(all(['home=https://lab.example/'], 'printed')));

export const REPLACE: Scenario[] = [
  goal({
    id: 'term-12-replace-a',
    skill: 'text.replace',
    goal: 'In site.conf, change every http: to https: (edit the file).',
    checks: [fileIs('~/site.conf', SITE_HTTPS, 'site.conf uses https: everywhere')],
    mis: [
      PRINTED_NOT_SAVED,
      m('bsd-sed-i-suffix', "BSD sed takes the word after -i as the backup suffix; write -i '' (or -i.bak).", cmdRan('sed', { withFlag: '-i' }), Z),
    ],
    traps: [trap(P, ["sed 's/http:/https:/g' site.conf"], 'replace-not-saved'), trap(Z, ["sed -i 's/http:/https:/g' site.conf"], 'bsd-sed-i-suffix'), trap(W, [REPLACE_PS], 'replace-not-saved'), trap(C, [ps(REPLACE_PS)], 'replace-not-saved')],
    concept: 'Editing in place writes the result back into the same file.',
    partial: { bash: "sed -i edits in place (GNU); macOS needs -i ''.", zsh: "BSD sed needs an argument after -i: -i '' for no backup.", cmd: 'From cmd, ask PowerShell: -replace each line into a new file, then move it over site.conf.', pwsh: '-replace each line, Set-Content a new file, then Move-Item it over site.conf.' },
    worked: { bash: "sed -i 's/http:/https:/g' site.conf", zsh: "sed -i '' 's/http:/https:/g' site.conf", cmd: `${ps(`${REPLACE_PS} | Set-Content site.new`)}, then move /y site.new site.conf`, pwsh: `${REPLACE_PS} | Set-Content site.new; Move-Item site.new site.conf -Force` },
    solution: {
      bash: ["sed -i 's/http:/https:/g' site.conf"],
      zsh: ["sed -i '' 's/http:/https:/g' site.conf"],
      cmd: [ps(`${REPLACE_PS} | Set-Content site.new`), 'move /y site.new site.conf'],
      pwsh: [`${REPLACE_PS} | Set-Content site.new`, 'Move-Item site.new site.conf -Force'],
    },
    viewPath: '~/site.conf',
  }),
  goal({
    id: 'term-12-replace-b',
    skill: 'text.replace',
    goal: 'Change http: to https: in site.conf, keeping site.conf.bak.',
    checks: [fileIs('~/site.conf', SITE_HTTPS, 'site.conf uses https:'), fileIs('~/site.conf.bak', SITE_HTTP, 'site.conf.bak keeps the original')],
    mis: [
      m('no-backup', '-i alone edits in place without a copy; -i.bak keeps the original as site.conf.bak.', holds(absent('~/site.conf.bak', 'no backup')), P),
      m('no-backup', 'Nothing kept the original: copy site.conf to site.conf.bak first.', holds(absent('~/site.conf.bak', 'no backup')), WIN),
    ],
    traps: [trap(B, ["sed -i 's/http:/https:/g' site.conf"], 'no-backup'), trap(Z, ["sed -i '' 's/http:/https:/g' site.conf"], 'no-backup'), trap(W, [`${REPLACE_PS} | Set-Content site.new`, 'Move-Item site.new site.conf -Force'], 'no-backup')],
    concept: 'Keep a backup before editing a config file in place.',
    partial: { bash: 'sed -i.bak writes the backup for you (no space after -i).', cmd: 'copy the file first, then replace from the copy.', pwsh: 'Copy-Item first, then replace from the copy.' },
    worked: { bash: "sed -i.bak 's/http:/https:/g' site.conf", cmd: `copy site.conf site.conf.bak, then ${ps(REPLACE_PS_FROM_BAK)}`, pwsh: `Copy-Item site.conf site.conf.bak; ${REPLACE_PS_FROM_BAK}` },
    solution: { bash: ["sed -i.bak 's/http:/https:/g' site.conf"], cmd: ['copy site.conf site.conf.bak', ps(REPLACE_PS_FROM_BAK)], pwsh: ['Copy-Item site.conf site.conf.bak', REPLACE_PS_FROM_BAK] },
    viewPath: '~/site.conf',
  }),
  goal({
    id: 'term-12-replace-c',
    skill: 'text.replace',
    goal: 'Print site.conf with http: changed to https:, file untouched.',
    checks: [all(['home=https://lab.example/', 'api=https://api.lab.example/v1'], 'printed the replaced text'), fileIs('~/site.conf', SITE_HTTP, 'site.conf unchanged')],
    mis: [m('edited-file', 'That changed the file itself; the task was only to print the result.', holds(fileHas('~/site.conf', 'https:', 'file changed')), undefined, true)],
    traps: [trap(B, ["sed -i 's/http:/https:/g' site.conf"], 'edited-file'), trap(Z, ["sed -i '' 's/http:/https:/g' site.conf"], 'edited-file')],
    concept: 'Without in-place editing, the replacement only goes to the screen.',
    partial: { bash: 'sed without -i prints the result.', cmd: 'From cmd, ask PowerShell to -replace each line.', pwsh: "ForEach-Object { $_ -replace 'old', 'new' }" },
    worked: { bash: "sed 's/http:/https:/g' site.conf", cmd: ps(REPLACE_PS), pwsh: REPLACE_PS },
    solution: { bash: ["sed 's/http:/https:/g' site.conf"], cmd: [ps(REPLACE_PS)], pwsh: [REPLACE_PS] },
    viewPath: '~/site.conf',
  }),
];

const FIELD_1_9_PS = "Get-Content access.log | ForEach-Object { ($_ -split '\\s+')[0,8] -join ' ' }";
const FIELD_4_PS = "Get-Content app.log | ForEach-Object { ($_ -split '\\s+')[3] }";
const NAMES_PS = "Get-Content report.txt | Select-Object -Skip 1 | ForEach-Object { ($_ -split ' ')[0] }";

export const FIELD: Scenario[] = [
  goal({
    id: 'term-12-field-a',
    skill: 'text.field',
    goal: 'Print the IP (field 1) and status (field 9) of each access.log line.',
    checks: [lines('~/access.log', { fields: [1, 9] }, 'IP and status of every request')],
    mis: [
      m('awk-fields-comma', 'Without a comma, awk glues the fields together; print $1, $9 separates them with a space.', holds(all(['203.0.113.25200'], 'glued'))),
      m('index-from-zero', 'PowerShell arrays start at 0: field 1 is [0] and field 9 is [8].', cmdRan('ForEach-Object'), WIN),
    ],
    traps: [trap(P, ["awk '{print $1 $9}' access.log"], 'awk-fields-comma'), trap(W, ["Get-Content access.log | ForEach-Object { ($_ -split '\\s+')[1,9] -join ' ' }"], 'index-from-zero')],
    concept: 'Fields are the words of a line, split on runs of spaces.',
    partial: { bash: "awk '{print $1, $9}'", cmd: 'From cmd, ask PowerShell: -split each line, pick [0,8], -join with a space.', pwsh: "-split '\\s+' makes an array; [0,8] picks two items." },
    worked: { bash: "awk '{print $1, $9}' access.log", cmd: ps(FIELD_1_9_PS), pwsh: FIELD_1_9_PS },
    solution: { bash: ["awk '{print $1, $9}' access.log"], cmd: [ps(FIELD_1_9_PS)], pwsh: [FIELD_1_9_PS] },
    viewPath: '~/access.log',
  }),
  goal({
    id: 'term-12-field-b',
    skill: 'text.field',
    goal: 'Print only the host names (field 1) of report.txt, without the header.',
    checks: [lines('~/report.txt', { skip: 1, fields: [1] }, 'the host names')],
    mis: [m('kept-header', 'The header line came along; skip line 1 (NR>1).', holds(all(['host'], 'header printed')))],
    traps: [trap(P, ["awk '{print $1}' report.txt"], 'kept-header'), trap(W, ["Get-Content report.txt | ForEach-Object { ($_ -split ' ')[0] }"], 'kept-header')],
    concept: 'A condition before the action limits which lines are used.',
    partial: { bash: "awk 'NR>1 {print $1}'", cmd: 'From cmd, ask PowerShell: Select-Object -Skip 1, then split.', pwsh: 'Select-Object -Skip 1 drops the header.' },
    worked: { bash: "awk 'NR>1 {print $1}' report.txt", cmd: ps(NAMES_PS), pwsh: NAMES_PS },
    solution: { bash: ["awk 'NR>1 {print $1}' report.txt"], cmd: [ps(NAMES_PS)], pwsh: [NAMES_PS] },
    viewPath: '~/report.txt',
  }),
  goal({
    id: 'term-12-field-c',
    skill: 'text.field',
    goal: 'Print the 4th word of every line of app.log.',
    checks: [lines('~/app.log', { fields: [4] }, 'the 4th word of each line')],
    mis: [
      m('cut-single-spaces', 'cut counts every single space, so the double space after INFO makes an empty field; awk splits on runs of spaces.', cmdRan('cut'), P),
      m('split-single-space', "-split ' ' splits on each single space; '\\s+' treats a run of spaces as one separator.", cmdRan('ForEach-Object'), WIN),
    ],
    traps: [trap(P, ["cut -d' ' -f4 app.log"], 'cut-single-spaces'), trap(W, ["Get-Content app.log | ForEach-Object { ($_ -split ' ')[3] }"], 'split-single-space')],
    concept: 'Log columns are often padded with several spaces.',
    partial: { bash: "awk '{print $4}'", cmd: "From cmd, ask PowerShell with -split '\\s+'.", pwsh: "-split '\\s+' and [3]." },
    worked: { bash: "awk '{print $4}' app.log", cmd: ps(FIELD_4_PS), pwsh: FIELD_4_PS },
    solution: { bash: ["awk '{print $4}' app.log"], cmd: [ps(FIELD_4_PS)], pwsh: [FIELD_4_PS] },
    viewPath: '~/app.log',
  }),
];

const EMAILS_PS = 'Import-Csv users.csv | Select-Object -ExpandProperty email';
const NAME_TEAM_PS = 'Import-Csv users.csv | Select-Object name, team';
const FOUR_PS = 'Get-Content names.txt | ForEach-Object { $_.Substring(0, 4) }';

export const CUT: Scenario[] = [
  goal({
    id: 'term-12-cut-a',
    skill: 'text.cut',
    goal: 'Print the email addresses from users.csv (column 2).',
    checks: [all(['alfa@lab.example', 'foxtrot@lab.example'], 'every email, nothing else', ['alfa,', ',ops'])],
    mis: [
      m('cut-default-tab', 'Without -d, cut splits on tabs, so each whole line came back.', cmdRan('cut', { withoutFlag: '-d' }), P),
      m('text-has-no-columns', 'Get-Content gives plain lines with no columns; Import-Csv turns each row into an object with an email property.', cmdRan('Get-Content'), WIN),
    ],
    traps: [trap(P, ['cut -f2 users.csv'], 'cut-default-tab'), trap(W, ['Get-Content users.csv | Select-Object -Property email'], 'text-has-no-columns')],
    concept: 'A CSV column is a field between commas.',
    partial: { bash: 'cut -d, -f2', cmd: 'From cmd, ask PowerShell: Import-Csv, then -ExpandProperty email.', pwsh: 'Import-Csv, then Select-Object -ExpandProperty email.' },
    worked: { bash: 'cut -d, -f2 users.csv', cmd: ps(EMAILS_PS), pwsh: EMAILS_PS },
    solution: { bash: ['cut -d, -f2 users.csv'], cmd: [ps(EMAILS_PS)], pwsh: [EMAILS_PS] },
    viewPath: '~/users.csv',
  }),
  goal({
    id: 'term-12-cut-b',
    skill: 'text.cut',
    goal: 'Print the name and team columns (1 and 3) of users.csv.',
    checks: [all(['alfa,ops', 'foxtrot,dev'], 'name and team of each user', ['@'], P), matches('alfa\\s+ops', 'name and team of each user', WIN), all(['foxtrot'], 'no email column', ['@'], WIN)],
    mis: [m('picked-range', 'The email column came along; pick only columns 1 and 3 (a list, not a range).', holds(all(['@lab.example'], 'emails printed')))],
    traps: [trap(P, ['cut -d, -f1-3 users.csv'], 'picked-range'), trap(W, ['Import-Csv users.csv | Select-Object name, email, team'], 'picked-range')],
    concept: 'A comma list picks separate columns; a dash picks a range.',
    partial: { bash: 'cut -d, -f1,3', cmd: 'From cmd, ask PowerShell: Select-Object name, team.', pwsh: 'Select-Object name, team' },
    worked: { bash: 'cut -d, -f1,3 users.csv', cmd: ps(NAME_TEAM_PS), pwsh: NAME_TEAM_PS },
    solution: { bash: ['cut -d, -f1,3 users.csv'], cmd: [ps(NAME_TEAM_PS)], pwsh: [NAME_TEAM_PS] },
    viewPath: '~/users.csv',
  }),
  goal({
    id: 'term-12-cut-c',
    skill: 'text.cut',
    goal: 'Print the first 4 characters of each line of names.txt.',
    checks: [lines('~/names.txt', { chars: [1, 4] }, 'the first 4 characters of each name')],
    mis: [
      m('cut-one-char', '-c4 is only the 4th character; -c1-4 is the first four.', cmdRan('cut'), P),
      m('substring-from-zero', 'Substring counts from 0: Substring(0, 4) is the first four characters.', cmdRan('ForEach-Object'), WIN),
    ],
    traps: [trap(P, ['cut -c4 names.txt'], 'cut-one-char'), trap(W, ['Get-Content names.txt | ForEach-Object { $_.Substring(1, 4) }'], 'substring-from-zero')],
    concept: 'Character positions select part of every line.',
    partial: { bash: 'cut -c1-4', cmd: 'From cmd, ask PowerShell: .Substring(0, 4) on each line.', pwsh: '$_.Substring(0, 4)' },
    worked: { bash: 'cut -c1-4 names.txt', cmd: ps(FOUR_PS), pwsh: FOUR_PS },
    solution: { bash: ['cut -c1-4 names.txt'], cmd: [ps(FOUR_PS)], pwsh: [FOUR_PS] },
    viewPath: '~/names.txt',
  }),
];

const UPPER_PS = 'Get-Content names.txt | ForEach-Object { $_.ToUpper() }';
const SEMI_PS = "Get-Content users.csv | ForEach-Object { $_ -replace ',', ';' }";
const DIGITS_PS = "Get-Content counts.txt | ForEach-Object { $_ -replace '\\d', '' }";

export const TRANSLATE: Scenario[] = [
  goal({
    id: 'term-12-translate-a',
    skill: 'text.translate',
    goal: 'Print names.txt in upper case.',
    checks: [lines('~/names.txt', { upper: true }, 'every name in capitals')],
    mis: [
      m('tr-takes-no-file', 'tr reads only standard input: give it the file with < names.txt.', cmdRan('tr'), P),
      m('method-needs-parens', 'Without (), .ToUpper names the method instead of calling it.', cmdRan('ForEach-Object'), WIN),
    ],
    traps: [trap(P, ["tr '[:lower:]' '[:upper:]' names.txt"], 'tr-takes-no-file'), trap(W, ['Get-Content names.txt | ForEach-Object { $_.ToUpper }'], 'method-needs-parens')],
    concept: 'Translating characters maps each lower-case letter to its capital.',
    partial: { bash: "tr '[:lower:]' '[:upper:]' < file", cmd: 'From cmd, ask PowerShell: .ToUpper() on each line.', pwsh: '$_.ToUpper() on each line.' },
    worked: { bash: "tr '[:lower:]' '[:upper:]' < names.txt", cmd: ps(UPPER_PS), pwsh: UPPER_PS },
    solution: { bash: ["tr '[:lower:]' '[:upper:]' < names.txt"], cmd: [ps(UPPER_PS)], pwsh: [UPPER_PS] },
    viewPath: '~/names.txt',
  }),
  goal({
    id: 'term-12-translate-b',
    skill: 'text.translate',
    goal: 'Print users.csv with every comma turned into a semicolon.',
    checks: [lines('~/users.csv', { replace: [',', ';'] }, 'semicolons instead of commas')],
    mis: [
      m('sed-without-g', 'Without g, s/// changes only the first comma on each line; tr changes every one.', cmdRan('sed'), P),
      m('replace-is-regex', '-replace uses a regular expression, where . means any character.', cmdRan('ForEach-Object'), WIN),
    ],
    traps: [trap(P, ["sed 's/,/;/' users.csv"], 'sed-without-g'), trap(W, ["Get-Content users.csv | ForEach-Object { $_ -replace '.', ';' }"], 'replace-is-regex')],
    concept: 'One character can be swapped for another everywhere in a text.',
    partial: { bash: "tr ',' ';' < users.csv", cmd: "From cmd, ask PowerShell: -replace ',', ';'", pwsh: "-replace ',', ';'" },
    worked: { bash: "tr ',' ';' < users.csv", cmd: ps(SEMI_PS), pwsh: SEMI_PS },
    solution: { bash: ["tr ',' ';' < users.csv"], cmd: [ps(SEMI_PS)], pwsh: [SEMI_PS] },
    viewPath: '~/users.csv',
  }),
  goal({
    id: 'term-12-translate-c',
    skill: 'text.translate',
    goal: 'Print counts.txt with every digit deleted.',
    checks: [lines('~/counts.txt', { deleteDigits: true }, 'the lines without digits')],
    mis: [
      m('tr-delete-needs-d', 'To delete characters, tr needs -d and only one set.', cmdRan('tr', { withoutFlag: '-d' }), P),
      m('replace-method-literal', ".Replace() searches the literal text 0-9; -replace '\\d', '' uses a pattern.", cmdRan('ForEach-Object'), WIN),
    ],
    traps: [trap(P, ["tr '0-9' '' < counts.txt"], 'tr-delete-needs-d'), trap(W, ["Get-Content counts.txt | ForEach-Object { $_.Replace('0-9', '') }"], 'replace-method-literal')],
    concept: 'Deleting a set of characters is a translation to nothing.',
    partial: { bash: "tr -d '0-9'", cmd: "From cmd, ask PowerShell: -replace '\\d', ''", pwsh: "-replace '\\d', ''" },
    worked: { bash: "tr -d '0-9' < counts.txt", cmd: ps(DIGITS_PS), pwsh: DIGITS_PS },
    solution: { bash: ["tr -d '0-9' < counts.txt"], cmd: [ps(DIGITS_PS)], pwsh: [DIGITS_PS] },
    viewPath: '~/counts.txt',
  }),
];

const SORTED_NAMES = 'alfa\nbravo\ncharlie\nkilo\nmike\nzulu\n';
const COUNTS_PS = "Get-Content counts.txt | Sort-Object { [int]($_ -split '\\s+')[0] } -Descending";

export const SORT: Scenario[] = [
  goal({
    id: 'term-13-sort-a',
    skill: 'text.sort',
    goal: 'Sort counts.txt from the biggest number to the smallest.',
    checks: [lines('~/counts.txt', { sort: { field: 1, numeric: true, desc: true } }, 'biggest number first')],
    mis: [
      m('sort-text-not-number', 'Without -n, sort compares text, so 7 comes after 45 and 120.', cmdRan('sort', { withoutFlag: '-n' }), P),
      m('sort-text-not-number', 'sort.exe compares text only, so 7 sorts above 45; ask PowerShell to sort numbers.', cmdRan('sort'), C),
      m('sort-text-not-number', 'Sort-Object compares the lines as text; sort on [int] of the first word.', cmdRan('Sort-Object'), W),
    ],
    traps: [trap(P, ['sort -r counts.txt'], 'sort-text-not-number'), trap(C, ['sort /r counts.txt'], 'sort-text-not-number'), trap(W, ['Get-Content counts.txt | Sort-Object -Descending'], 'sort-text-not-number')],
    concept: 'Numbers sort by value only when the tool is told they are numbers.',
    partial: { bash: 'sort -n compares numbers; -r reverses.', cmd: 'From cmd, ask PowerShell to sort by [int] of the first word.', pwsh: 'Sort-Object { [int]($_ -split ...)[0] } -Descending' },
    worked: { bash: 'sort -rn counts.txt', cmd: ps(COUNTS_PS), pwsh: COUNTS_PS },
    solution: { bash: ['sort -rn counts.txt'], cmd: [ps(COUNTS_PS)], pwsh: [COUNTS_PS] },
    viewPath: '~/counts.txt',
  }),
  goal({
    id: 'term-13-sort-b',
    skill: 'text.sort',
    goal: 'Sort names.txt alphabetically (a to z).',
    checks: [lines('~/names.txt', { sort: {} }, 'names from a to z')],
    mis: [
      m('reversed', '-r reverses the order: z comes first.', cmdRan('sort', { withFlag: '-r' }), P),
      m('reversed', '/r reverses the order: z comes first.', cmdRan('sort', { withFlag: '/r' }), C),
      m('reversed', '-Descending reverses the order: z comes first.', cmdRan('Sort-Object', { withFlag: '-Descending' }), W),
    ],
    traps: [trap(P, ['sort -r names.txt'], 'reversed'), trap(C, ['sort /r names.txt'], 'reversed'), trap(W, ['Get-Content names.txt | Sort-Object -Descending'], 'reversed')],
    concept: 'Sorting lines puts them in alphabetical order.',
    partial: { bash: 'sort FILE', cmd: 'sort FILE', pwsh: 'Get-Content FILE | Sort-Object' },
    worked: { bash: 'sort names.txt', cmd: 'sort names.txt', pwsh: 'Get-Content names.txt | Sort-Object' },
    solution: { bash: ['sort names.txt'], cmd: ['sort names.txt'], pwsh: ['Get-Content names.txt | Sort-Object'] },
    viewPath: '~/names.txt',
  }),
  goal({
    id: 'term-13-sort-c',
    skill: 'text.sort',
    goal: 'Sort names.txt and save the sorted list back into names.txt.',
    checks: [fileIs('~/names.txt', SORTED_NAMES, 'names.txt is sorted')],
    mis: [m('redirect-truncates-first', 'The > emptied names.txt before sort read it; write the result another way (sort -o).', holds(fileIs('~/names.txt', '', 'emptied')), undefined, true)],
    traps: [trap(P, ['sort names.txt > names.txt'], 'redirect-truncates-first'), trap(C, ['sort names.txt > names.txt'], 'redirect-truncates-first')],
    concept: 'A redirection opens (and empties) its file before the command starts.',
    partial: { bash: 'sort -o names.txt names.txt writes after reading.', cmd: 'sort /o names.txt names.txt writes after reading.', pwsh: 'Sort-Object collects everything first, then Set-Content writes.' },
    worked: { bash: 'sort -o names.txt names.txt', cmd: 'sort names.txt /o names.txt', pwsh: 'Get-Content names.txt | Sort-Object | Set-Content names.txt' },
    solution: { bash: ['sort -o names.txt names.txt'], cmd: ['sort names.txt /o names.txt'], pwsh: ['Get-Content names.txt | Sort-Object | Set-Content names.txt'] },
    viewPath: '~/names.txt',
  }),
];

const IPS_PS = "Get-Content access.log | ForEach-Object { ($_ -split ' ')[0] } | Group-Object -NoElement | Sort-Object Count -Descending";
const TEAMS_PS = 'Import-Csv users.csv | Select-Object -ExpandProperty team | Sort-Object -Unique';
const LEVELS_PS = "Get-Content app.log | ForEach-Object { ($_ -split '\\s+')[2] } | Group-Object -NoElement";
const UNIQ_NEEDS_SORT = m('uniq-needs-sort', 'uniq only merges neighbouring lines; sort first so equal lines sit together.', cmdRan('uniq'), P);
const GROUPED_LINES = m('grouped-whole-lines', 'Each whole line is unique; cut out the word you count before grouping.', cmdRan('Group-Object'), WIN);

export const COUNT_UNIQUE: Scenario[] = [
  goal({
    id: 'term-13-count-unique-a',
    skill: 'text.count-unique',
    goal: 'Show how many requests each IP made in access.log, busiest first.',
    checks: [matches('9 203\\.0\\.113\\.25\\s[\\s\\S]*6 198\\.51\\.100\\.7\\s[\\s\\S]*5 192\\.0\\.2\\.44', 'counts per IP, busiest first')],
    mis: [
      m('not-busiest-first', 'The counts are right but not ordered; sort -rn puts the busiest first.', holds(all(['9 203.0.113.25'], 'counted'))),
      UNIQ_NEEDS_SORT,
      GROUPED_LINES,
    ],
    traps: [
      trap(P, ["awk '{print $1}' access.log | uniq -c"], 'uniq-needs-sort'),
      trap(P, ["awk '{print $1}' access.log | sort | uniq -c"], 'not-busiest-first'),
      trap(W, ['Get-Content access.log | Group-Object -NoElement | Sort-Object Count -Descending'], 'grouped-whole-lines'),
    ],
    concept: 'Counting duplicates needs equal items next to each other, then a count per group.',
    partial: { bash: 'Cut the IP, sort, uniq -c, then sort -rn.', cmd: 'From cmd, ask PowerShell: split out the IP, Group-Object, Sort-Object Count -Descending.', pwsh: 'Split out the IP, Group-Object -NoElement, Sort-Object Count -Descending.' },
    worked: { bash: "awk '{print $1}' access.log | sort | uniq -c | sort -rn", cmd: ps(IPS_PS), pwsh: IPS_PS },
    solution: { bash: ["awk '{print $1}' access.log | sort | uniq -c | sort -rn"], cmd: [ps(IPS_PS)], pwsh: [IPS_PS] },
    viewPath: '~/access.log',
  }),
  goal({
    id: 'term-13-count-unique-b',
    skill: 'text.count-unique',
    goal: 'List each team of users.csv once, in alphabetical order (no header).',
    checks: [exact(['dev', 'ops', 'qa'], 'dev, ops and qa, once each')],
    mis: [UNIQ_NEEDS_SORT, m('get-unique-needs-sort', 'Get-Unique only drops neighbouring repeats; sort first (or use Sort-Object -Unique).', cmdRan('Get-Unique'), WIN)],
    traps: [trap(P, ['tail -n +2 users.csv | cut -d, -f3 | uniq'], 'uniq-needs-sort'), trap(W, ['Import-Csv users.csv | Select-Object -ExpandProperty team | Get-Unique'], 'get-unique-needs-sort')],
    concept: 'Unique values come from sorting, then dropping repeats.',
    partial: { bash: 'Skip the header, cut column 3, sort -u.', cmd: 'From cmd, ask PowerShell: Sort-Object -Unique.', pwsh: 'Select-Object -ExpandProperty team | Sort-Object -Unique' },
    worked: { bash: 'tail -n +2 users.csv | cut -d, -f3 | sort -u', cmd: ps(TEAMS_PS), pwsh: TEAMS_PS },
    solution: { bash: ['tail -n +2 users.csv | cut -d, -f3 | sort -u'], cmd: [ps(TEAMS_PS)], pwsh: [TEAMS_PS] },
    viewPath: '~/users.csv',
  }),
  goal({
    id: 'term-13-count-unique-c',
    skill: 'text.count-unique',
    goal: 'Count how many lines of app.log have each level.',
    checks: [all(['20 INFO', '12 DEBUG', '4 WARN', '4 ERROR'], 'one count per level')],
    mis: [UNIQ_NEEDS_SORT, GROUPED_LINES],
    traps: [trap(P, ["awk '{print $3}' app.log | uniq -c"], 'uniq-needs-sort'), trap(W, ['Get-Content app.log | Group-Object -NoElement'], 'grouped-whole-lines')],
    concept: 'Pick the column, group equal values, count each group.',
    partial: { bash: "awk '{print $3}' | sort | uniq -c", cmd: 'From cmd, ask PowerShell: split out word 3, Group-Object -NoElement.', pwsh: "ForEach-Object { ($_ -split '\\s+')[2] } | Group-Object -NoElement" },
    worked: { bash: "awk '{print $3}' app.log | sort | uniq -c", cmd: ps(LEVELS_PS), pwsh: LEVELS_PS },
    solution: { bash: ["awk '{print $3}' app.log | sort | uniq -c"], cmd: [ps(LEVELS_PS)], pwsh: [LEVELS_PS] },
    viewPath: '~/app.log',
  }),
];

export const DIFF: Scenario[] = [
  goal({
    id: 'term-10-diff-a',
    skill: 'text.diff',
    goal: 'Compare old.conf with new.conf and show the lines that changed.',
    checks: [all(['port=8080', 'port=9090', 'cache=on'], 'the changed lines of both files')],
    mis: [
      m('diff-needs-two', 'diff compares two files: name the old one, then the new one.', cmdRan('diff'), P),
      m('fc-is-format-custom', 'In PowerShell, fc means Format-Custom; call fc.exe to compare files.', cmdRan('Format-Custom'), W),
    ],
    traps: [trap(P, ['diff old.conf'], 'diff-needs-two'), trap(W, ['fc old.conf new.conf'], 'fc-is-format-custom')],
    concept: 'A diff lists what was removed and what was added between two versions.',
    partial: { bash: 'diff OLD NEW', cmd: 'fc OLD NEW', pwsh: 'fc.exe OLD NEW (plain fc is Format-Custom)' },
    worked: { bash: 'diff old.conf new.conf', cmd: 'fc old.conf new.conf', pwsh: 'fc.exe old.conf new.conf' },
    solution: { bash: ['diff old.conf new.conf'], cmd: ['fc old.conf new.conf'], pwsh: ['fc.exe old.conf new.conf'] },
    viewPath: '~/new.conf',
  }),
  goal({
    id: 'term-10-diff-b',
    skill: 'text.diff',
    goal: 'Show the differences of old.conf and new.conf in unified format.',
    profiles: P,
    checks: [all(['-port=8080', '+port=9090', '@@'], 'unified diff with - and + lines')],
    mis: [m('normal-not-unified', 'Plain diff uses < and >; -u prints the unified - and + format.', cmdRan('diff', { withoutFlag: '-u' }), P)],
    traps: [trap(P, ['diff old.conf new.conf'], 'normal-not-unified')],
    concept: 'The unified format is what code reviews and patches use.',
    partial: 'diff -u OLD NEW',
    worked: { bash: 'diff -u old.conf new.conf', cmd: 'fc has no unified format.', pwsh: 'fc.exe has no unified format.' },
    solution: { bash: ['diff -u old.conf new.conf'] },
    viewPath: '~/new.conf',
  }),
  goal({
    id: 'term-10-diff-c',
    skill: 'text.diff',
    goal: 'Compare old.conf with new.conf, with line numbers.',
    profiles: WIN,
    checks: [all(['2:  port=8080', '2:  port=9090'], 'numbered differences')],
    mis: [m('fc-no-numbers', 'Without /n, fc shows the lines but not their numbers.', cmdRan('fc', { withoutFlag: '/n' }), C), m('fc-no-numbers', 'Without /n, fc.exe shows the lines but not their numbers.', cmdRan('fc.exe', { withoutFlag: '/n' }), W)],
    traps: [trap(C, ['fc old.conf new.conf'], 'fc-no-numbers'), trap(W, ['fc.exe old.conf new.conf'], 'fc-no-numbers')],
    concept: 'Line numbers tell you where to look in each file.',
    partial: 'Add /n to fc.',
    worked: { bash: 'diff old.conf new.conf (2c2 gives the numbers)', cmd: 'fc /n old.conf new.conf', pwsh: 'fc.exe /n old.conf new.conf' },
    solution: { cmd: ['fc /n old.conf new.conf'], pwsh: ['fc.exe /n old.conf new.conf'] },
    viewPath: '~/new.conf',
  }),
];

DIFF.push(
  goal({
    id: 'term-10-diff-d',
    skill: 'text.diff',
    goal: 'Check whether data.csv and file.csv are identical.',
    checks: [all(['Files data.csv and file.csv are identical'], 'diff said they are identical', [], P), all(['FC: no differences encountered'], 'fc said there are no differences', [], WIN)],
    mis: [
      m('silent-diff', 'No output already means "no differences"; -s says it out loud.', cmdRan('diff', { withoutFlag: '-s' }), P),
      m('fc-needs-two', 'fc compares two files: name both.', cmdRan('fc'), C),
      m('fc-is-format-custom', 'In PowerShell, fc means Format-Custom; call fc.exe to compare files.', cmdRan('Format-Custom'), W),
    ],
    traps: [trap(P, ['diff data.csv file.csv'], 'silent-diff'), trap(C, ['fc data.csv'], 'fc-needs-two'), trap(W, ['fc data.csv file.csv'], 'fc-is-format-custom')],
    concept: 'Comparing two copies tells you whether they drifted apart.',
    partial: { bash: 'diff -s reports identical files.', cmd: 'fc FILE1 FILE2', pwsh: 'fc.exe FILE1 FILE2' },
    worked: { bash: 'diff -s data.csv file.csv', cmd: 'fc data.csv file.csv', pwsh: 'fc.exe data.csv file.csv' },
    solution: { bash: ['diff -s data.csv file.csv'], cmd: ['fc data.csv file.csv'], pwsh: ['fc.exe data.csv file.csv'] },
    viewPath: '~/file.csv',
  }),
);

FIELD.push(
  goal({
    id: 'term-12-field-d',
    skill: 'text.field',
    goal: 'Print the IP (the first word) of each line of access.log.',
    profiles: W,
    checks: [lines('~/access.log', { fields: [1] }, 'the first word of each line')],
    mis: [m('index-starts-at-zero', 'Arrays count from 0: [1] is the second word, [0] the first.', holds(all(['- '], 'second word')), W)],
    concept: 'Split each line into words and keep one of them.',
    partial: "ForEach-Object { ($_ -split '\\s+')[0] }",
    worked: { bash: "awk '{print $1}' access.log", cmd: 'for /f "tokens=1" %a in (access.log) do @echo %a', pwsh: "Get-Content access.log | ForEach-Object { ($_ -split '\\s+')[0] }" },
    solution: { pwsh: ["Get-Content access.log | ForEach-Object { ($_ -split '\\s+')[0] }"] },
    viewPath: '~/access.log',
  }),
);

SORT.push(
  goal({
    id: 'term-13-sort-d',
    skill: 'text.sort',
    goal: 'Sort names.txt in reverse order (z to a).',
    profiles: C,
    checks: [lines('~/names.txt', { sort: { desc: true } }, 'names from z to a')],
    mis: [m('not-reversed', 'sort alone goes from a to z; /r reverses it.', cmdRan('sort', { withoutFlag: '/r' }), C)],
    traps: [trap(C, ['sort names.txt'], 'not-reversed')],
    concept: 'sort can reverse its order.',
    partial: 'sort /r FILE',
    worked: { bash: 'sort -r names.txt', cmd: 'sort /r names.txt', pwsh: 'Get-Content names.txt | Sort-Object -Descending' },
    solution: { cmd: ['sort /r names.txt'] },
    viewPath: '~/names.txt',
  }),
);

export const TRANSFORM_SCENARIOS: readonly Scenario[] = [...REPLACE, ...FIELD, ...CUT, ...TRANSLATE, ...SORT, ...COUNT_UNIQUE, ...DIFF];
