/** Text family scenarios, modules 14, 15, 27: objects, JSON, CSV columns. */
import type { Scenario } from '../types.ts';
import { C, P, W, WIN, all, cmdRan, exact, fileIs, goal, holds, lines, m, matches, num, ps, trap } from './build.ts';

const REPORT = 'Get-Content report.json -Raw | ConvertFrom-Json | Select-Object -ExpandProperty items';
const TEXT_NO_COLUMNS = m('text-has-no-columns', 'Get-Content gives plain lines with no properties; Import-Csv turns each row into an object.', cmdRan('Get-Content'), WIN);
const COMPARED_AS_TEXT = m('compared-as-text', "CSV values are text, so '980' sorts and compares like a word; cast with [int].", cmdRan('Sort-Object'), WIN);

export const MEMBERS: Scenario[] = [
  goal({
    id: 'term-14-members-a',
    skill: 'objects.members',
    goal: 'Find out which columns (properties) the rows of users.csv have.',
    checks: [lines('~/users.csv', { head: 1 }, 'the header line', P), all(['NoteProperty', 'email', 'team'], 'the properties of a row', [], WIN)],
    mis: [m('head-default-ten', 'Without -n, head prints 10 lines; the column names are only line 1.', cmdRan('head', { withoutFlag: '-n' }), P), TEXT_NO_COLUMNS],
    traps: [trap(P, ['head users.csv'], 'head-default-ten'), trap(W, ['Get-Content users.csv | Get-Member'], 'text-has-no-columns')],
    concept: 'Know the shape of the data before you filter it.',
    partial: { bash: 'The first line of a CSV names its columns: head -n 1.', cmd: 'From cmd, ask PowerShell: Import-Csv | Get-Member.', pwsh: 'Import-Csv users.csv | Get-Member' },
    worked: { bash: 'head -n 1 users.csv', cmd: ps('Import-Csv users.csv | Get-Member'), pwsh: 'Import-Csv users.csv | Get-Member' },
    solution: { bash: ['head -n 1 users.csv'], cmd: [ps('Import-Csv users.csv | Get-Member')], pwsh: ['Import-Csv users.csv | Get-Member'] },
    viewPath: '~/users.csv',
  }),
  goal({
    id: 'term-14-members-b',
    skill: 'objects.members',
    goal: 'List the fields of one job inside report.json.',
    checks: [all(['"id"', '"ms"', '"status"'], 'the keys of a job', ['generated'], P), all(['NoteProperty', 'status', 'ms'], 'the properties of a job', ['Method', 'generated'], WIN)],
    mis: [
      m('members-of-wrapper', 'That lists the outer object (generated, items); look inside items.', holds(all(['items'], 'outer keys'))),
      m('listed-methods', 'That also lists methods; -MemberType NoteProperty keeps only the data fields.', holds(all(['Method'], 'methods listed')), WIN),
    ],
    traps: [trap(P, ["jq 'keys' report.json"], 'members-of-wrapper'), trap(W, ['Get-Content report.json -Raw | ConvertFrom-Json | Get-Member -MemberType NoteProperty'], 'members-of-wrapper'), trap(W, [`${REPORT} | Get-Member`], 'listed-methods')],
    concept: 'Nested data has one shape outside and another inside.',
    partial: { bash: "jq '.items[0] | keys'", cmd: 'From cmd, ask PowerShell: expand items, then Get-Member -MemberType NoteProperty.', pwsh: 'Expand items, then Get-Member -MemberType NoteProperty.' },
    worked: { bash: "jq '.items[0] | keys' report.json", cmd: ps(`${REPORT} | Get-Member -MemberType NoteProperty`), pwsh: `${REPORT} | Get-Member -MemberType NoteProperty` },
    solution: { bash: ["jq '.items[0] | keys' report.json"], cmd: [ps(`${REPORT} | Get-Member -MemberType NoteProperty`)], pwsh: [`${REPORT} | Get-Member -MemberType NoteProperty`] },
    viewPath: '~/report.json',
  }),
  goal({
    id: 'term-14-members-c',
    skill: 'objects.members',
    goal: 'Show only the properties of the lines of names.txt.',
    profiles: WIN,
    checks: [all(['Length', 'Property'], 'the Length property of a string', ['Method'])],
    mis: [m('listed-methods', 'That also lists methods; -MemberType Property keeps only the properties.', holds(all(['Method'], 'methods listed')))],
    traps: [trap(W, ['Get-Content names.txt | Get-Member'], 'listed-methods'), trap(C, [ps('Get-Content names.txt | Get-Member')], 'listed-methods')],
    concept: 'Each line of a text file is a string object with its own members.',
    partial: 'Get-Member -MemberType Property',
    worked: { bash: 'wc -c tells the length of a text', cmd: ps('Get-Content names.txt | Get-Member -MemberType Property'), pwsh: 'Get-Content names.txt | Get-Member -MemberType Property' },
    solution: { cmd: [ps('Get-Content names.txt | Get-Member -MemberType Property')], pwsh: ['Get-Content names.txt | Get-Member -MemberType Property'] },
    viewPath: '~/names.txt',
  }),
];

MEMBERS.push(
  goal({
    id: 'term-14-members-d',
    skill: 'objects.members',
    goal: 'List only the top-level keys of config.json, not their values.',
    profiles: P,
    checks: [all(['"db"', '"features"', '"version"'], 'the keys of config.json', ['db.lab.example'])],
    mis: [m('printed-values', "'.' prints the whole document; keys lists only the names.", holds(all(['db.lab.example'], 'values printed')))],
    traps: [trap(P, ["jq '.' config.json"], 'printed-values')],
    concept: 'The keys of a JSON object are its members.',
    partial: "jq 'keys'",
    worked: { bash: "jq 'keys' config.json", cmd: 'This task is for bash and zsh.', pwsh: 'This task is for bash and zsh.' },
    solution: { bash: ["jq 'keys' config.json"] },
    viewPath: '~/config.json',
  }),
);

const LOAD_PS = "Import-Csv report.txt -Delimiter ' ' | Where-Object { [int]$_.load -gt 100 }";
const ERROR_ROWS_PS = "Import-Csv report.txt -Delimiter ' ' | Where-Object status -eq 'ERROR'";
const FAILED_PS = "Import-Csv orders.csv | Where-Object status -eq 'failed'";

export const FILTER: Scenario[] = [
  goal({
    id: 'term-14-filter-a',
    skill: 'objects.filter',
    goal: 'Show the rows of report.txt whose load (column 3) is above 100.',
    checks: [all(['db-01', 'web-02', 'queue-01'], 'the three busy hosts', ['web-01', 'cache-01', 'web-03', 'host status'])],
    mis: [
      m('header-compared-as-text', 'The header passed too: load is text, which compares after numbers; skip line 1 with NR>1.', holds(all(['host status load'], 'header')), P),
      m('compared-as-text', "CSV values are text, so '87' -gt 100 compares letters; cast with [int].", holds(all(['web-01'], 'all rows')), WIN),
    ],
    traps: [trap(P, ["awk '$3 > 100' report.txt"], 'header-compared-as-text'), trap(W, ["Import-Csv report.txt -Delimiter ' ' | Where-Object load -gt 100"], 'compared-as-text')],
    concept: 'A filter keeps the rows where a condition on a column is true.',
    partial: { bash: "awk 'NR>1 && $3 > 100'", cmd: 'From cmd, ask PowerShell: Import-Csv -Delimiter, then Where-Object with [int].', pwsh: "Where-Object { [int]$_.load -gt 100 }" },
    worked: { bash: "awk 'NR>1 && $3 > 100' report.txt", cmd: ps(LOAD_PS), pwsh: LOAD_PS },
    solution: { bash: ["awk 'NR>1 && $3 > 100' report.txt"], cmd: [ps(LOAD_PS)], pwsh: [LOAD_PS] },
    viewPath: '~/report.txt',
  }),
  goal({
    id: 'term-14-filter-b',
    skill: 'objects.filter',
    goal: 'Show only the ERROR rows of report.txt.',
    checks: [all(['db-01', 'queue-01'], 'the two ERROR rows', ['web-01', 'cache-01'])],
    mis: [
      m('assign-not-compare', 'In awk, = assigns (so every line passes); compare with ==.', cmdRan('awk'), P),
      m('find-needs-quotes', 'find needs the text in double quotes: find "ERROR" report.txt.', cmdRan('find'), C),
      m('equals-is-eq', 'PowerShell compares with -eq, not =.', cmdRan('Where-Object'), W),
    ],
    traps: [trap(P, ["awk '$2 = \"ERROR\"' report.txt"], 'assign-not-compare'), trap(C, ['find ERROR report.txt'], 'find-needs-quotes'), trap(W, ["Import-Csv report.txt -Delimiter ' ' | Where-Object status = 'ERROR'"], 'equals-is-eq')],
    concept: 'Filtering on a value keeps the matching rows.',
    partial: { bash: 'grep ERROR, or awk with $2 == "ERROR"', cmd: 'findstr "ERROR"', pwsh: "Where-Object status -eq 'ERROR'" },
    worked: { bash: 'grep ERROR report.txt', cmd: 'findstr "ERROR" report.txt', pwsh: ERROR_ROWS_PS },
    solution: { bash: ['grep ERROR report.txt'], cmd: ['findstr "ERROR" report.txt'], pwsh: [ERROR_ROWS_PS] },
    viewPath: '~/report.txt',
  }),
  goal({
    id: 'term-14-filter-c',
    skill: 'objects.filter',
    goal: 'Show the orders of orders.csv whose status is failed.',
    checks: [all(['1031', '1037'], 'the two failed orders', ['1032', '1033'])],
    mis: [m('awk-default-space', 'Without -F, awk splits on spaces, so a CSV line is one field; use -F,.', cmdRan('awk'), P), TEXT_NO_COLUMNS],
    traps: [trap(P, ["awk '$4 == \"failed\"' orders.csv"], 'awk-default-space'), trap(W, ["Get-Content orders.csv | Where-Object status -eq 'failed'"], 'text-has-no-columns')],
    concept: 'A CSV column needs the comma as the field separator.',
    partial: { bash: "awk -F, '$4 == \"failed\"'", cmd: 'findstr "failed"', pwsh: "Import-Csv, then Where-Object status -eq 'failed'" },
    worked: { bash: "awk -F, '$4 == \"failed\"' orders.csv", cmd: 'findstr "failed" orders.csv', pwsh: FAILED_PS },
    solution: { bash: ["awk -F, '$4 == \"failed\"' orders.csv"], cmd: ['findstr "failed" orders.csv'], pwsh: [FAILED_PS] },
    viewPath: '~/orders.csv',
  }),
];

const BIG3_PS = 'Import-Csv sizes.csv | Sort-Object { [int]$_.size } -Descending | Select-Object -First 3 name, size';
const FIRST2_PS = 'Import-Csv users.csv | Select-Object -First 2 name, email';
const IDS_PS = `${REPORT} | Select-Object -ExpandProperty id`;

export const SELECT: Scenario[] = [
  goal({
    id: 'term-14-select-a',
    skill: 'objects.select',
    goal: 'Show the 3 biggest files of sizes.csv (name and size), biggest first.',
    checks: [matches('video\\.mp4\\W+15360[\\s\\S]*photos\\.zip\\W+2048[\\s\\S]*backup\\.tar\\W+980', 'the 3 biggest, in order'), all(['backup.tar'], 'only three rows', ['report.pdf', 'notes.txt'])],
    mis: [m('sort-text-not-number', 'Without n, sort compares sizes as text, so 980 beats 15360.', cmdRan('sort', { withoutFlag: '-n' }), P), COMPARED_AS_TEXT],
    traps: [trap(P, ['tail -n +2 sizes.csv | sort -t, -k2,2r | head -n 3'], 'sort-text-not-number'), trap(W, ['Import-Csv sizes.csv | Sort-Object size -Descending | Select-Object -First 3'], 'compared-as-text')],
    concept: 'Sort by the column, then keep the first rows.',
    partial: { bash: 'Skip the header, sort -t, -k2,2nr, head -n 3.', cmd: 'From cmd, ask PowerShell: Sort-Object { [int]$_.size } -Descending | Select-Object -First 3.', pwsh: 'Sort-Object { [int]$_.size } -Descending, then Select-Object -First 3 name, size.' },
    worked: { bash: 'tail -n +2 sizes.csv | sort -t, -k2,2nr | head -n 3', cmd: ps(BIG3_PS), pwsh: BIG3_PS },
    solution: { bash: ['tail -n +2 sizes.csv | sort -t, -k2,2nr | head -n 3'], cmd: [ps(BIG3_PS)], pwsh: [BIG3_PS] },
    viewPath: '~/sizes.csv',
  }),
  goal({
    id: 'term-14-select-b',
    skill: 'objects.select',
    goal: 'Show the name and email of the first 2 users of users.csv.',
    checks: [all(['alfa', 'bravo@lab.example'], 'two users with name and email', ['charlie', 'ops'])],
    mis: [m('too-many-rows', 'That kept every row; keep only the first two.', holds(all(['charlie'], 'every row')))],
    traps: [trap(P, ['cut -d, -f1,2 users.csv'], 'too-many-rows'), trap(W, ['Import-Csv users.csv | Select-Object name, email'], 'too-many-rows')],
    concept: 'Selecting means picking rows (how many) and columns (which ones).',
    partial: { bash: 'head -n 3 (header + 2), then cut -d, -f1,2.', cmd: 'From cmd, ask PowerShell: Select-Object -First 2 name, email.', pwsh: 'Select-Object -First 2 name, email' },
    worked: { bash: 'head -n 3 users.csv | cut -d, -f1,2', cmd: ps(FIRST2_PS), pwsh: FIRST2_PS },
    solution: { bash: ['head -n 3 users.csv | cut -d, -f1,2'], cmd: [ps(FIRST2_PS)], pwsh: [FIRST2_PS] },
    viewPath: '~/users.csv',
  }),
  goal({
    id: 'term-14-select-c',
    skill: 'objects.select',
    goal: 'Print the bare ids of the jobs in report.json, one per line.',
    checks: [exact(['job-101', 'job-102', 'job-103', 'job-104', 'job-105'], 'five bare ids')],
    mis: [
      m('jq-quotes', 'Without -r, jq prints JSON strings with their quotes.', cmdRan('jq', { withoutFlag: '-r' }), P),
      m('property-vs-expand', 'Select-Object id keeps a table with an id column; -ExpandProperty id gives the bare values.', holds(all(['--'], 'table')), WIN),
    ],
    traps: [trap(P, ["jq '.items[].id' report.json"], 'jq-quotes'), trap(W, [`${REPORT} | Select-Object id`], 'property-vs-expand')],
    concept: 'Expanding a property gives its values instead of objects that hold it.',
    partial: { bash: "jq -r '.items[].id'", cmd: 'From cmd, ask PowerShell: -ExpandProperty items, then -ExpandProperty id.', pwsh: 'Select-Object -ExpandProperty id' },
    worked: { bash: "jq -r '.items[].id' report.json", cmd: ps(IDS_PS), pwsh: IDS_PS },
    solution: { bash: ["jq -r '.items[].id' report.json"], cmd: [ps(IDS_PS)], pwsh: [IDS_PS] },
    viewPath: '~/report.json',
  }),
];

export const FORMAT: Scenario[] = [
  goal({
    id: 'term-14-format-a',
    skill: 'objects.format',
    goal: 'Show users.csv as an aligned table.',
    checks: [matches('alfa\\s{2,}alfa@lab\\.example\\s{2,}ops', 'columns lined up')],
    mis: [m('column-needs-separator', 'Without -s, column splits on spaces; -s, splits on commas.', cmdRan('column'), P), TEXT_NO_COLUMNS],
    traps: [trap(P, ['column -t users.csv'], 'column-needs-separator'), trap(W, ['Get-Content users.csv | Format-Table'], 'text-has-no-columns')],
    concept: 'A table pads every column to the same width.',
    partial: { bash: 'column -t -s,', cmd: 'From cmd, ask PowerShell: Import-Csv | Format-Table.', pwsh: 'Import-Csv users.csv | Format-Table' },
    worked: { bash: 'column -t -s, users.csv', cmd: ps('Import-Csv users.csv | Format-Table'), pwsh: 'Import-Csv users.csv | Format-Table' },
    solution: { bash: ['column -t -s, users.csv'], cmd: [ps('Import-Csv users.csv | Format-Table')], pwsh: ['Import-Csv users.csv | Format-Table'] },
    viewPath: '~/users.csv',
  }),
  goal({
    id: 'term-14-format-b',
    skill: 'objects.format',
    goal: 'Show the name and team of each user of users.csv as a table.',
    checks: [matches('alfa\\s{2,}ops', 'name and team lined up'), all(['foxtrot'], 'no email column', ['@'])],
    mis: [m('all-columns', 'All columns came along; name the ones you want.', holds(all(['@lab.example'], 'emails')))],
    traps: [trap(P, ['column -t -s, users.csv'], 'all-columns'), trap(W, ['Import-Csv users.csv | Format-Table'], 'all-columns')],
    concept: 'Choose the columns, then format them.',
    partial: { bash: 'cut -d, -f1,3, then column -t -s,', cmd: 'From cmd, ask PowerShell: Format-Table name, team.', pwsh: 'Format-Table name, team' },
    worked: { bash: 'cut -d, -f1,3 users.csv | column -t -s,', cmd: ps('Import-Csv users.csv | Format-Table name, team'), pwsh: 'Import-Csv users.csv | Format-Table name, team' },
    solution: { bash: ['cut -d, -f1,3 users.csv | column -t -s,'], cmd: [ps('Import-Csv users.csv | Format-Table name, team')], pwsh: ['Import-Csv users.csv | Format-Table name, team'] },
    viewPath: '~/users.csv',
  }),
  goal({
    id: 'term-14-format-c',
    skill: 'objects.format',
    goal: 'Show the first order of orders.csv as a list, one property per line.',
    profiles: WIN,
    checks: [matches('order_id\\s+:\\s+1031', 'order_id : 1031 on its own line'), all(['1031'], 'only the first order', ['1032'])],
    mis: [m('table-not-list', 'Format-Table puts properties in columns; Format-List puts one property per line.', cmdRan('Format-Table'))],
    traps: [trap(W, ['Import-Csv orders.csv | Select-Object -First 1 | Format-Table'], 'table-not-list'), trap(C, [ps('Import-Csv orders.csv | Select-Object -First 1 | Format-Table')], 'table-not-list')],
    concept: 'A list view suits one object with many properties.',
    partial: 'Select-Object -First 1, then Format-List.',
    worked: { bash: 'head -n 2 orders.csv', cmd: ps('Import-Csv orders.csv | Select-Object -First 1 | Format-List'), pwsh: 'Import-Csv orders.csv | Select-Object -First 1 | Format-List' },
    solution: { cmd: [ps('Import-Csv orders.csv | Select-Object -First 1 | Format-List')], pwsh: ['Import-Csv orders.csv | Select-Object -First 1 | Format-List'] },
    viewPath: '~/orders.csv',
  }),
];

FORMAT.push(
  goal({
    id: 'term-14-format-d',
    skill: 'objects.format',
    goal: 'Show orders.csv as an aligned table.',
    checks: [matches('1031\\s{2,}alfa\\s{2,}19\\.90', 'columns lined up')],
    mis: [m('column-needs-separator', 'Without -s, column splits on spaces; -s, splits on commas.', cmdRan('column'), P), TEXT_NO_COLUMNS],
    traps: [trap(P, ['column -t orders.csv'], 'column-needs-separator'), trap(W, ['Get-Content orders.csv | Format-Table'], 'text-has-no-columns')],
    concept: 'Aligned columns make numbers easy to compare.',
    partial: { bash: 'column -t -s,', cmd: 'From cmd, ask PowerShell: Import-Csv | Format-Table.', pwsh: 'Import-Csv orders.csv | Format-Table' },
    worked: { bash: 'column -t -s, orders.csv', cmd: ps('Import-Csv orders.csv | Format-Table'), pwsh: 'Import-Csv orders.csv | Format-Table' },
    solution: { bash: ['column -t -s, orders.csv'], cmd: [ps('Import-Csv orders.csv | Format-Table')], pwsh: ['Import-Csv orders.csv | Format-Table'] },
    viewPath: '~/orders.csv',
  }),
);

const FAILED_IDS_PS = `${REPORT} | Where-Object status -eq 'failed' | Select-Object -ExpandProperty id`;
const DB_HOST_PS = 'Get-Content config.json -Raw | ConvertFrom-Json | Select-Object -ExpandProperty db | Select-Object -ExpandProperty host';

export const JSON_SCENARIOS: Scenario[] = [
  goal({
    id: 'term-15-json-a',
    skill: 'data.json',
    goal: 'Print the ids of the failed jobs in report.json, without quotes.',
    checks: [exact(['job-102', 'job-104'], 'job-102 and job-104')],
    mis: [
      m('jq-quotes', 'Without -r, jq prints JSON strings with their quotes.', cmdRan('jq', { withoutFlag: '-r' }), P),
      m('filter-the-wrapper', 'The jobs are inside items: expand items first, then filter.', cmdRan('Where-Object'), WIN),
    ],
    traps: [trap(P, ["jq '.items[] | select(.status == \"failed\") | .id' report.json"], 'jq-quotes'), trap(W, ["Get-Content report.json -Raw | ConvertFrom-Json | Where-Object status -eq 'failed'"], 'filter-the-wrapper')],
    concept: 'JSON is a tree: walk to the list, filter it, then pick a field.',
    partial: { bash: "jq -r '.items[] | select(.status == \"failed\") | .id'", cmd: 'From cmd, ask PowerShell: ConvertFrom-Json, expand items, Where-Object, expand id.', pwsh: 'ConvertFrom-Json, -ExpandProperty items, Where-Object status -eq failed, -ExpandProperty id.' },
    worked: { bash: "jq -r '.items[] | select(.status == \"failed\") | .id' report.json", cmd: ps(FAILED_IDS_PS), pwsh: FAILED_IDS_PS },
    solution: { bash: ["jq -r '.items[] | select(.status == \"failed\") | .id' report.json"], cmd: [ps(FAILED_IDS_PS)], pwsh: [FAILED_IDS_PS] },
    viewPath: '~/report.json',
  }),
  goal({
    id: 'term-15-json-b',
    skill: 'data.json',
    goal: 'Print the database host from config.json.',
    checks: [exact(['db.lab.example'], 'db.lab.example')],
    mis: [m('missing-level', 'host sits inside db: the path is .db.host.', holds(exact(['null'], 'null')), P), m('missing-level', 'host sits inside db: expand db first.', cmdRan('Select-Object'), WIN)],
    traps: [trap(P, ["jq -r '.host' config.json"], 'missing-level'), trap(W, ['Get-Content config.json -Raw | ConvertFrom-Json | Select-Object -ExpandProperty host'], 'missing-level')],
    concept: 'Nested keys are reached level by level.',
    partial: { bash: "jq -r '.db.host'", cmd: 'From cmd, ask PowerShell: expand db, then host.', pwsh: '-ExpandProperty db, then -ExpandProperty host.' },
    worked: { bash: "jq -r '.db.host' config.json", cmd: ps(DB_HOST_PS), pwsh: DB_HOST_PS },
    solution: { bash: ["jq -r '.db.host' config.json"], cmd: [ps(DB_HOST_PS)], pwsh: [DB_HOST_PS] },
    viewPath: '~/config.json',
  }),
  goal({
    id: 'term-15-json-c',
    skill: 'data.json',
    goal: 'Count the jobs in report.json.',
    checks: [num(5, 'printed 5')],
    mis: [m('counted-wrapper', 'That counted the outer object; count the items list.', { any: [holds(num(2, '2')), holds(num(1, '1'))] })],
    traps: [trap(P, ["jq 'length' report.json"], 'counted-wrapper'), trap(W, ['Get-Content report.json -Raw | ConvertFrom-Json | Measure-Object'], 'counted-wrapper')],
    concept: 'Counting a JSON list means walking to it first.',
    partial: { bash: "jq '.items | length'", cmd: 'From cmd, ask PowerShell: expand items, then Measure-Object.', pwsh: '-ExpandProperty items, then Measure-Object.' },
    worked: { bash: "jq '.items | length' report.json", cmd: ps(`${REPORT} | Measure-Object`), pwsh: `${REPORT} | Measure-Object` },
    solution: { bash: ["jq '.items | length' report.json"], cmd: [ps(`${REPORT} | Measure-Object`)], pwsh: [`${REPORT} | Measure-Object`] },
    viewPath: '~/report.json',
  }),
];

const PEOPLE = 'alfa,alfa@lab.example,ops\nbravo,bravo@lab.example,dev\ncharlie,charlie@lab.example,dev\ndelta,delta@lab.example,qa\necho,echo@lab.example,ops\nfoxtrot,foxtrot@lab.example,dev\n';

export const SKIP_HEADER: Scenario[] = [
  goal({
    id: 'term-27-skip-header-a',
    skill: 'data.skip-header',
    goal: 'Show users.csv without its header line.',
    checks: [lines('~/users.csv', { skip: 1 }, 'every row except the header')],
    mis: [
      m('plus-means-from-line', 'tail -n 2 prints the last two lines; tail -n +2 starts at line 2.', cmdRan('tail'), P),
      m('skip-counts-lines', '-Skip 1 drops one line (the header); -Skip 2 also drops the first person.', cmdRan('Select-Object', { withFlag: '-Skip' }), W),
      m('started-at-top', 'more starts at line 1; more +1 skips the header.', holds(all(['name,email,team'], 'header'))),
    ],
    traps: [trap(P, ['tail -n 2 users.csv'], 'plus-means-from-line'), trap(W, ['Get-Content users.csv | Select-Object -Skip 2'], 'skip-counts-lines'), trap(C, ['more users.csv'], 'started-at-top')],
    concept: 'Data starts on line 2 when line 1 is a header.',
    partial: { bash: 'tail -n +2 starts at line 2.', cmd: 'more +1 skips one line.', pwsh: 'Select-Object -Skip 1' },
    worked: { bash: 'tail -n +2 users.csv', cmd: 'more +1 users.csv', pwsh: 'Get-Content users.csv | Select-Object -Skip 1' },
    solution: { bash: ['tail -n +2 users.csv'], cmd: ['more +1 users.csv'], pwsh: ['Get-Content users.csv | Select-Object -Skip 1'] },
    viewPath: '~/users.csv',
  }),
  goal({
    id: 'term-27-skip-header-b',
    skill: 'data.skip-header',
    goal: 'Show orders.csv without its header line.',
    checks: [lines('~/orders.csv', { skip: 1 }, 'every order, no header')],
    mis: [
      m('skipped-too-many', 'NR>2 skips two lines; the header is only line 1, so use NR>1.', cmdRan('awk'), P),
      m('tail-keeps-end', '-Tail 1 keeps only the last line; Select-Object -Skip 1 drops just the first.', cmdRan('Get-Content', { withFlag: '-Tail' }), W),
      m('skipped-too-many', 'more +n skips n lines: +1 skips only the header.', cmdRan('more'), C),
    ],
    traps: [trap(P, ["awk 'NR>2' orders.csv"], 'skipped-too-many'), trap(W, ['Get-Content orders.csv -Tail 1'], 'tail-keeps-end'), trap(C, ['more +2 orders.csv'], 'skipped-too-many')],
    concept: 'Skip exactly the header: one line.',
    partial: { bash: "awk 'NR>1' or sed 1d", cmd: 'more +1', pwsh: 'Select-Object -Skip 1' },
    worked: { bash: 'sed 1d orders.csv', cmd: 'more +1 orders.csv', pwsh: 'Get-Content orders.csv | Select-Object -Skip 1' },
    solution: { bash: ['sed 1d orders.csv'], cmd: ['more +1 orders.csv'], pwsh: ['Get-Content orders.csv | Select-Object -Skip 1'] },
    viewPath: '~/orders.csv',
  }),
  goal({
    id: 'term-27-skip-header-c',
    skill: 'data.skip-header',
    goal: 'Save users.csv without its header into people.txt.',
    checks: [fileIs('~/people.txt', PEOPLE, 'people.txt holds the rows without the header')],
    mis: [m('printed-not-saved', 'The rows were printed, but people.txt was not written; redirect with > people.txt.', holds(all(['alfa,alfa@lab.example,ops'], 'printed')))],
    traps: [trap(P, ['tail -n +2 users.csv'], 'printed-not-saved'), trap(W, ['Get-Content users.csv | Select-Object -Skip 1'], 'printed-not-saved'), trap(C, ['more +1 users.csv'], 'printed-not-saved')],
    concept: 'Skip the header, then send the rest into a file.',
    partial: 'Skip the first line, then redirect the output with > people.txt.',
    worked: { bash: 'tail -n +2 users.csv > people.txt', cmd: 'more +1 users.csv > people.txt', pwsh: 'Get-Content users.csv | Select-Object -Skip 1 | Set-Content people.txt' },
    solution: { bash: ['tail -n +2 users.csv > people.txt'], cmd: ['more +1 users.csv > people.txt'], pwsh: ['Get-Content users.csv | Select-Object -Skip 1 | Set-Content people.txt'] },
    view: 'tree',
  }),
];

const SIZES_PS = 'Import-Csv sizes.csv | Sort-Object { [int]$_.size } -Descending';
const TEAM_SORT_PS = 'Import-Csv users.csv | Sort-Object team';
const SIZES_TXT_PS = "Get-Content sizes.txt | Sort-Object { [int]($_ -split '\\s+')[1] } -Descending";

export const SORT_COLUMN: Scenario[] = [
  goal({
    id: 'term-27-sort-column-a',
    skill: 'data.sort-column',
    goal: 'Sort sizes.csv by size (column 2), biggest first, no header.',
    profiles: ['linux-bash', 'macos-zsh', 'windows-pwsh'],
    checks: [lines('~/sizes.csv', { skip: 1, sort: { field: 2, numeric: true, desc: true }, sep: ',' }, 'biggest first', P), matches('video\\.mp4\\s+15360[\\s\\S]*photos\\.zip\\s+2048[\\s\\S]*backup\\.tar\\s+980[\\s\\S]*report\\.pdf\\s+340[\\s\\S]*notes\\.txt\\s+12', 'biggest first', W)],
    mis: [m('sort-text-not-number', 'Without n, sort compares sizes as text, so 980 beats 15360.', cmdRan('sort', { withoutFlag: '-n' }), P), COMPARED_AS_TEXT],
    traps: [trap(P, ['tail -n +2 sizes.csv | sort -t, -k2 -r'], 'sort-text-not-number'), trap(W, ['Import-Csv sizes.csv | Sort-Object size -Descending'], 'compared-as-text')],
    concept: 'Sort on one column, as numbers, in reverse.',
    partial: { bash: '-t, sets the separator; -k2,2nr sorts column 2 numerically, reversed.', cmd: 'sort.exe sorts from a character position: see sizes.txt.', pwsh: 'Sort-Object { [int]$_.size } -Descending' },
    worked: { bash: 'tail -n +2 sizes.csv | sort -t, -k2,2nr', cmd: 'sort /r /+12 sizes.txt', pwsh: SIZES_PS },
    solution: { bash: ['tail -n +2 sizes.csv | sort -t, -k2,2nr'], pwsh: [SIZES_PS] },
    viewPath: '~/sizes.csv',
  }),
  goal({
    id: 'term-27-sort-column-b',
    skill: 'data.sort-column',
    goal: 'Sort the users of users.csv by team (column 3), without the header.',
    profiles: ['linux-bash', 'macos-zsh', 'windows-pwsh'],
    checks: [exact(['bravo,bravo@lab.example,dev', 'charlie,charlie@lab.example,dev', 'foxtrot,foxtrot@lab.example,dev', 'alfa,alfa@lab.example,ops', 'echo,echo@lab.example,ops', 'delta,delta@lab.example,qa'], 'grouped by team', { only: P }), matches('bravo[\\s\\S]*charlie[\\s\\S]*foxtrot[\\s\\S]*alfa[\\s\\S]*echo[\\s\\S]*delta', 'grouped by team', W)],
    mis: [m('sort-needs-separator', 'Without -t, sort splits on spaces, so column 3 does not exist here; use -t,.', cmdRan('sort', { withoutFlag: '-t' }), P), m('sort-needs-property', 'Without a property, Sort-Object sorts whole rows; name the column: Sort-Object team.', cmdRan('Sort-Object'), W)],
    traps: [trap(P, ['tail -n +2 users.csv | sort -k3'], 'sort-needs-separator'), trap(W, ['Import-Csv users.csv | Sort-Object'], 'sort-needs-property')],
    concept: 'A sort key names the column to compare.',
    partial: { bash: 'sort -t, -k3', cmd: 'sort.exe has no columns for CSV files.', pwsh: 'Sort-Object team' },
    worked: { bash: 'tail -n +2 users.csv | sort -t, -k3', cmd: 'sort.exe has no columns for CSV files.', pwsh: TEAM_SORT_PS },
    solution: { bash: ['tail -n +2 users.csv | sort -t, -k3'], pwsh: [TEAM_SORT_PS] },
    viewPath: '~/users.csv',
  }),
  goal({
    id: 'term-27-sort-column-c',
    skill: 'data.sort-column',
    goal: 'Sort sizes.txt by its size column, biggest first.',
    checks: [lines('~/sizes.txt', { sort: { field: 2, numeric: true, desc: true } }, 'biggest first')],
    mis: [
      m('sort-whole-line', 'Without -k2, sort compares whole lines, which start with the name.', cmdRan('sort', { withoutFlag: '-k' }), P),
      m('sort-whole-line', 'Without /+12, sort compares from the first character (the name); /+12 starts at the size column.', cmdRan('sort'), C),
      COMPARED_AS_TEXT,
    ],
    traps: [trap(P, ['sort -r sizes.txt'], 'sort-whole-line'), trap(C, ['sort /r sizes.txt'], 'sort-whole-line'), trap(W, ['Get-Content sizes.txt | Sort-Object -Descending'], 'compared-as-text')],
    concept: 'Fixed-width files keep each column at the same character position.',
    partial: { bash: 'sort -k2,2nr (columns split on spaces)', cmd: 'sort /r /+12 starts comparing at character 12.', pwsh: "Sort-Object { [int]($_ -split '\\s+')[1] } -Descending" },
    worked: { bash: 'sort -k2,2nr sizes.txt', cmd: 'sort /r /+12 sizes.txt', pwsh: SIZES_TXT_PS },
    solution: { bash: ['sort -k2,2nr sizes.txt'], cmd: ['sort /r /+12 sizes.txt'], pwsh: [SIZES_TXT_PS] },
    viewPath: '~/sizes.txt',
  }),
];

const SIZES_TXT_ASC_PS = "Get-Content sizes.txt | Sort-Object { [int]($_ -split '\\s+')[1] }";
const BIG_TXT = 'video.mp4   15360\nphotos.zip   2048\nbackup.tar    980\nreport.pdf    340\nnotes.txt      12\n';
SORT_COLUMN.push(
  goal({
    id: 'term-27-sort-column-d',
    skill: 'data.sort-column',
    goal: 'Sort sizes.txt by its size column, smallest first.',
    checks: [lines('~/sizes.txt', { sort: { field: 2, numeric: true } }, 'smallest first')],
    mis: [
      m('sort-whole-line', 'Without -k2, sort compares whole lines, which start with the name.', cmdRan('sort', { withoutFlag: '-k' }), P),
      m('sort-whole-line', 'Without /+12, sort compares from the first character (the name); /+12 starts at the size column.', cmdRan('sort'), C),
      COMPARED_AS_TEXT,
    ],
    traps: [trap(P, ['sort sizes.txt'], 'sort-whole-line'), trap(C, ['sort sizes.txt'], 'sort-whole-line'), trap(W, ['Get-Content sizes.txt | Sort-Object'], 'compared-as-text')],
    concept: 'Sort on the column that holds the value, not on the whole line.',
    partial: { bash: 'sort -k2,2n', cmd: 'sort /+12 starts comparing at character 12.', pwsh: "Sort-Object { [int]($_ -split '\\s+')[1] }" },
    worked: { bash: 'sort -k2,2n sizes.txt', cmd: 'sort /+12 sizes.txt', pwsh: SIZES_TXT_ASC_PS },
    solution: { bash: ['sort -k2,2n sizes.txt'], cmd: ['sort /+12 sizes.txt'], pwsh: [SIZES_TXT_ASC_PS] },
    viewPath: '~/sizes.txt',
  }),
  goal({
    id: 'term-27-sort-column-e',
    skill: 'data.sort-column',
    goal: 'Save sizes.txt sorted by size, biggest first, into big.txt.',
    checks: [fileIs('~/big.txt', BIG_TXT, 'big.txt holds the rows, biggest first')],
    mis: [
      m('sort-whole-line', 'Without -k2, sort compares whole lines, which start with the name.', cmdRan('sort', { withoutFlag: '-k' }), P),
      m('sort-whole-line', 'Without /+12, sort compares from the first character (the name); /+12 starts at the size column.', cmdRan('sort'), C),
      COMPARED_AS_TEXT,
    ],
    traps: [trap(P, ['sort -r sizes.txt > big.txt'], 'sort-whole-line'), trap(C, ['sort /r sizes.txt /o big.txt'], 'sort-whole-line'), trap(W, ['Get-Content sizes.txt | Sort-Object -Descending | Set-Content big.txt'], 'compared-as-text')],
    concept: 'Sort on the size column, then write the result to a file.',
    partial: { bash: 'sort -k2,2nr, then > big.txt', cmd: 'sort /r /+12 … /o big.txt', pwsh: 'Sort-Object on [int] of the size, -Descending, then Set-Content.' },
    worked: { bash: 'sort -k2,2nr sizes.txt > big.txt', cmd: 'sort /r /+12 sizes.txt /o big.txt', pwsh: `${SIZES_TXT_PS} | Set-Content big.txt` },
    solution: { bash: ['sort -k2,2nr sizes.txt > big.txt'], cmd: ['sort /r /+12 sizes.txt /o big.txt'], pwsh: [`${SIZES_TXT_PS} | Set-Content big.txt`] },
    view: 'tree',
  }),
);

const SUM_SALES_PS = 'Import-Csv sales.csv | Measure-Object -Property amount -Sum';
const SUM_ORDERS_PS = 'Import-Csv orders.csv | Measure-Object -Property amount -Sum';
const SUM_LOAD_PS = "Import-Csv report.txt -Delimiter ' ' | Measure-Object -Property load -Sum";

export const SUM_COLUMN: Scenario[] = [
  goal({
    id: 'term-27-sum-column-a',
    skill: 'data.sum-column',
    goal: 'Add up the amount column (column 3) of sales.csv.',
    checks: [num(600, 'printed the total (600)')],
    mis: [m('awk-default-space', 'Without -F, awk splits on spaces, so $3 is empty in a CSV; use -F,.', cmdRan('awk', { withoutFlag: '-F' }), P), m('measure-needs-sum', 'Without -Sum, Measure-Object only counts the rows.', cmdRan('Measure-Object', { withoutFlag: '-Sum' }), WIN)],
    traps: [trap(P, ["tail -n +2 sales.csv | awk '{ s += $3 } END { print s }'"], 'awk-default-space'), trap(W, ['Import-Csv sales.csv | Measure-Object -Property amount'], 'measure-needs-sum')],
    concept: 'A running total adds each row to a sum, printed at the end.',
    partial: { bash: "awk -F, '{ s += $3 } END { print s }'", cmd: 'From cmd, ask PowerShell: Measure-Object -Property amount -Sum.', pwsh: 'Measure-Object -Property amount -Sum' },
    worked: { bash: "tail -n +2 sales.csv | awk -F, '{ s += $3 } END { print s }'", cmd: ps(SUM_SALES_PS), pwsh: SUM_SALES_PS },
    solution: { bash: ["tail -n +2 sales.csv | awk -F, '{ s += $3 } END { print s }'"], cmd: [ps(SUM_SALES_PS)], pwsh: [SUM_SALES_PS] },
    viewPath: '~/sales.csv',
  }),
  goal({
    id: 'term-27-sum-column-b',
    skill: 'data.sum-column',
    goal: 'Add up the amounts (column 3) of all orders in orders.csv.',
    checks: [num('853.05', 'printed the total (853.05)')],
    mis: [m('wrong-column', 'Column 4 is the status; the amount is column 3.', holds(num(0, '0')), P), m('measure-needs-sum', 'Without -Sum, Measure-Object only counts the rows.', cmdRan('Measure-Object', { withoutFlag: '-Sum' }), WIN)],
    traps: [trap(P, ["tail -n +2 orders.csv | awk -F, '{ s += $4 } END { print s }'"], 'wrong-column'), trap(W, ['Import-Csv orders.csv | Measure-Object -Property amount'], 'measure-needs-sum')],
    concept: 'Decimal amounts add up like whole numbers.',
    partial: { bash: "awk -F, '{ s += $3 } END { print s }'", cmd: 'From cmd, ask PowerShell: Measure-Object -Property amount -Sum.', pwsh: 'Measure-Object -Property amount -Sum' },
    worked: { bash: "tail -n +2 orders.csv | awk -F, '{ s += $3 } END { print s }'", cmd: ps(SUM_ORDERS_PS), pwsh: SUM_ORDERS_PS },
    solution: { bash: ["tail -n +2 orders.csv | awk -F, '{ s += $3 } END { print s }'"], cmd: [ps(SUM_ORDERS_PS)], pwsh: [SUM_ORDERS_PS] },
    viewPath: '~/orders.csv',
  }),
  goal({
    id: 'term-27-sum-column-c',
    skill: 'data.sum-column',
    goal: 'Add up the load column (column 3) of report.txt.',
    checks: [num(911, 'printed the total (911)')],
    mis: [m('assigned-not-added', 's = $3 keeps only the last value; s += $3 adds each one.', cmdRan('awk'), P), m('csv-delimiter', "report.txt uses spaces, not commas: add -Delimiter ' '.", cmdRan('Import-Csv', { withoutFlag: '-Delimiter' }), WIN)],
    traps: [trap(P, ["awk 'NR>1 { s = $3 } END { print s }' report.txt"], 'assigned-not-added'), trap(W, ['Import-Csv report.txt | Measure-Object -Property load -Sum'], 'csv-delimiter')],
    concept: 'awk splits on spaces by default; other tools need to be told.',
    partial: { bash: "awk 'NR>1 { s += $3 } END { print s }'", cmd: "From cmd, ask PowerShell: Import-Csv -Delimiter ' ', then Measure-Object -Sum.", pwsh: "Import-Csv -Delimiter ' ', then Measure-Object -Property load -Sum." },
    worked: { bash: "awk 'NR>1 { s += $3 } END { print s }' report.txt", cmd: ps(SUM_LOAD_PS), pwsh: SUM_LOAD_PS },
    solution: { bash: ["awk 'NR>1 { s += $3 } END { print s }' report.txt"], cmd: [ps(SUM_LOAD_PS)], pwsh: [SUM_LOAD_PS] },
    viewPath: '~/report.txt',
  }),
];

// Variants that use the exact lines of the reference answers (skill cards).
SELECT.push(
  goal({
    id: 'term-14-select-d',
    skill: 'objects.select',
    goal: 'Show the top 5 processes by memory, with PID, name and share.',
    profiles: P,
    checks: [matches('PID\\s+(COMMAND|COMM|UCOMM)\\s+%MEM', 'just the three columns'), matches('%MEM\\n\\s*\\d+\\s+report-gen\\s', 'report-gen (the biggest) comes first')],
    mis: [m('all-columns', 'ps aux prints every column; -o picks the ones you want.', cmdRan('ps', { withoutFlag: '-o' }), P)],
    traps: [trap(P, ['ps aux | head -n 6'], 'all-columns')],
    concept: 'Ask the command for only the columns you need, sorted the way you need.',
    partial: { bash: 'ps -eo pid,comm,%mem --sort=-%mem', zsh: 'ps -axo pid,comm,%mem -m', cmd: 'This task is for bash and zsh.', pwsh: 'This task is for bash and zsh.' },
    worked: { bash: 'ps -eo pid,comm,%mem --sort=-%mem | head -n 6', zsh: 'ps -axo pid,comm,%mem -m | head -n 6', cmd: 'This task is for bash and zsh.', pwsh: 'This task is for bash and zsh.' },
    solution: { bash: ['ps -eo pid,comm,%mem --sort=-%mem | head -n 6'], zsh: ['ps -axo pid,comm,%mem -m | head -n 6'] },
    view: 'processes',
  }),
);

const JOB_IDS_PS = '(Get-Content report.json -Raw | ConvertFrom-Json).items.id';

JSON_SCENARIOS.push(
  goal({
    id: 'term-15-json-d',
    skill: 'data.json',
    goal: 'From cmd.exe, print the id of every job in report.json, one per line.',
    profiles: C,
    checks: [exact(['job-101', 'job-102', 'job-103', 'job-104', 'job-105'], 'the five ids')],
    mis: [m('no-json-in-cmd', 'findstr sees text lines, not JSON; ask PowerShell to parse it.', cmdRan('findstr'), C)],
    traps: [trap(C, ['findstr "id" report.json'], 'no-json-in-cmd')],
    concept: 'ConvertFrom-Json turns the text into objects, so .items.id reaches every id.',
    partial: 'From cmd, ask PowerShell: (… | ConvertFrom-Json).items.id',
    worked: { bash: 'This task is for cmd.exe.', cmd: ps(JOB_IDS_PS), pwsh: JOB_IDS_PS },
    solution: { cmd: [ps(JOB_IDS_PS)] },
    viewPath: '~/report.json',
  }),
);

MEMBERS.push(
  goal({
    id: 'term-14-members-e',
    skill: 'objects.members',
    goal: 'List only the properties of the objects Get-Process returns.',
    profiles: W,
    checks: [all(['ProcessName', 'Property'], 'the properties of a process', ['Method'])],
    mis: [m('listed-methods', 'That also lists methods; -MemberType Property keeps only the properties.', holds(all(['Method'], 'methods listed')))],
    traps: [trap(W, ['Get-Process | Get-Member'], 'listed-methods')],
    concept: 'Get-Member shows what an object holds and can do.',
    partial: 'Pipe into Get-Member -MemberType Property.',
    worked: { bash: 'ps aux | head -n 1', cmd: 'tasklist /fo csv', pwsh: 'Get-Process | Get-Member -MemberType Property' },
    solution: { pwsh: ['Get-Process | Get-Member -MemberType Property'] },
    view: 'processes',
  }),
);

FILTER.push(
  goal({
    id: 'term-14-filter-d',
    skill: 'objects.filter',
    goal: 'List the processes using more than 100 MB of memory.',
    profiles: W,
    checks: [all(['report-gen', 'explorer'], 'the two big processes', ['sync-agent', 'svchost'])],
    mis: [m('size-unit', 'Without MB the number counts bytes: 100 means 100 bytes.', holds(all(['sync-agent'], 'small processes kept')))],
    traps: [trap(W, ['Get-Process | Where-Object WorkingSet -gt 100'], 'size-unit')],
    concept: 'Where-Object keeps the objects whose property passes a test.',
    partial: 'Where-Object WorkingSet -gt 100MB',
    worked: { bash: "ps aux | awk '$6 > 102400'", cmd: 'tasklist /fi "memusage gt 102400"', pwsh: 'Get-Process | Where-Object WorkingSet -gt 100MB' },
    solution: { pwsh: ['Get-Process | Where-Object WorkingSet -gt 100MB'] },
    view: 'processes',
  }),
);

SELECT.push(
  goal({
    id: 'term-14-select-e',
    skill: 'objects.select',
    goal: 'Show the name, Id and memory of the 5 biggest processes.',
    profiles: W,
    checks: [all(['report-gen', 'explorer', 'svchost', 'WorkingSet'], 'the 5 biggest processes', ['spoolsv'])],
    mis: [m('select-before-sort', 'Selecting first keeps 5 random rows; sort by WorkingSet first.', holds(all(['spoolsv'], 'small process kept')))],
    traps: [trap(W, ['Get-Process | Select-Object -First 5 Name, Id, WorkingSet'], 'select-before-sort')],
    concept: 'Sort, then keep the first rows and only the columns you need.',
    partial: 'Sort-Object WorkingSet -Descending | Select-Object -First 5 Name, Id, WorkingSet',
    worked: { bash: 'ps aux --sort=-rss | head -n 6', cmd: 'tasklist', pwsh: 'Get-Process | Sort-Object WorkingSet -Descending | Select-Object -First 5 Name, Id, WorkingSet' },
    solution: { pwsh: ['Get-Process | Sort-Object WorkingSet -Descending | Select-Object -First 5 Name, Id, WorkingSet'] },
    view: 'processes',
  }),
);

FORMAT.push(
  goal({
    id: 'term-14-format-e',
    skill: 'objects.format',
    goal: 'Show the name and status of each service as a table.',
    profiles: W,
    checks: [all(['Spooler', 'Running'], 'names and statuses', ['Print Spooler']), matches(String.raw`^Name\s+Status\s*$`, 'shown as a table')],
    mis: [m('format-list', 'Format-List prints one block per object; Format-Table lines them up.', cmdRan('Format-List'), W)],
    traps: [trap(W, ['Get-Service | Format-List Name, Status'], 'format-list')],
    concept: 'Format-Table picks the columns of the table.',
    partial: 'Format-Table Name, Status -AutoSize',
    worked: { bash: 'systemctl list-units --type=service', cmd: 'sc query', pwsh: 'Get-Service | Format-Table Name, Status -AutoSize' },
    solution: { pwsh: ['Get-Service | Format-Table Name, Status -AutoSize'] },
    view: 'services',
  }),
);

SUM_COLUMN.push(
  goal({
    id: 'term-27-sum-column-d',
    skill: 'data.sum-column',
    goal: 'Add up the amount column of sales.csv into the variable total.',
    profiles: C,
    checks: [{ kind: 'envVar', name: 'total', value: '600', label: 'total is 600' }],
    concept: 'for /f reads a file line by line; set /a adds numbers.',
    partial: 'for /f "skip=1 tokens=3 delims=," reads column 3; set /a total+=%a adds it.',
    worked: { bash: "awk -F, 'NR>1 { s += $3 } END { print s }' sales.csv", cmd: 'for /f "skip=1 tokens=3 delims=," %a in (sales.csv) do @set /a total+=%a', pwsh: 'Import-Csv sales.csv | Measure-Object -Property amount -Sum' },
    solution: { cmd: ['for /f "skip=1 tokens=3 delims=," %a in (sales.csv) do @set /a total+=%a'] },
    viewPath: '~/sales.csv',
  }),
);

export const DATA_SCENARIOS: readonly Scenario[] = [...MEMBERS, ...FILTER, ...SELECT, ...FORMAT, ...JSON_SCENARIOS, ...SKIP_HEADER, ...SORT_COLUMN, ...SUM_COLUMN];
