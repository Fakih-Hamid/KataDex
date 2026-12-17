import { describe, expect, it } from 'vitest';
import skills from '../../../content/skills/terminal-text.json';
import { startScenario } from '../grade.ts';
import { getScenario } from '../scenarios.ts';
import { TEXT_SCENARIOS } from '../scenarios/text.ts';
import { createSession, submit } from '../session.ts';
import type { ShellProfileId, TerminalEvent, TerminalState } from '../types.ts';
import { lookup } from '../vfs.ts';
import { familyCollisions, familyForSkill } from './index.ts';

const PROFILES: readonly ShellProfileId[] = ['linux-bash', 'macos-zsh', 'windows-cmd', 'windows-pwsh'];

function lab(profile: ShellProfileId): TerminalState {
  return createSession(profile, 'text-lab', { cwd: '~' });
}

interface Ran {
  state: TerminalState;
  /** stdout + stderr of the last line. */
  out: string;
  stdout: string;
  stderr: string;
  /** Events of the last line. */
  events: readonly TerminalEvent[];
}

function run(state: TerminalState, ...lines: string[]): Ran {
  let last: readonly TerminalEvent[] = [];
  for (const line of lines) {
    const r = submit(state, line);
    state = r.state;
    last = r.events;
  }
  const text = (stream?: 'stdout' | 'stderr') => last.map((e) => (e.type === 'output' && (!stream || e.stream === stream) ? e.text : '')).join('');
  return { state, out: text(), stdout: text('stdout'), stderr: text('stderr'), events: last };
}

const on = (profile: ShellProfileId, ...lines: string[]) => run(lab(profile), ...lines);
const content = (s: TerminalState, p: string) => {
  const n = lookup(s.vfs, p)?.node;
  return n?.kind === 'file' ? n.content : undefined;
};
const unsupported = (r: Ran) => r.events.some((e) => e.type === 'unsupported');
const statusLine = (profile: ShellProfileId, line: string) => run(lab(profile), line, profile === 'windows-cmd' ? 'echo %ERRORLEVEL%' : 'echo $?').out.trim();

describe('text family: registry and content', () => {
  it('has no command collisions and owns its skills', () => {
    expect(familyCollisions()).toEqual([]);
    expect(familyForSkill('terminal.text.sort')?.id).toBe('text');
    expect(familyForSkill('terminal.streams.pipe')?.id).toBe('text');
  });

  it('every text skill has at least three scenarios on each profile with an answer', () => {
    for (const skill of skills.skills) {
      for (const profile of PROFILES) {
        const n = TEXT_SCENARIOS.filter((s) => s.skillId === skill.id && s.profiles.includes(profile)).length;
        expect(n, `${skill.id} on ${profile}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('every answer marked partial-simulation runs in its scene (or the text lab) without a notice', () => {
    for (const skill of skills.skills) {
      for (const a of skill.answers) {
        if (a.verification !== 'partial-simulation') continue;
        const profile = a.profile as ShellProfileId;
        const scene = 'tryScene' in a && a.tryScene ? getScenario(a.tryScene.scenarioId) : undefined;
        const r = scene && scene.profiles.includes(profile) ? run(startScenario(scene, profile), a.answer) : on(profile, a.answer);
        expect(unsupported(r), `${skill.id}/${a.profile}: ${a.answer}`).toBe(false);
        expect(r.events.some((e) => e.type === 'error' && e.code === 'command-not-found'), `${skill.id}/${a.profile}`).toBe(false);
      }
    }
  });
});

describe('text family: GNU tools (bash)', () => {
  it('head, tail, tail -n +N and wc', () => {
    expect(on('linux-bash', 'head -n 2 names.txt').out).toBe('mike\nalfa\n');
    expect(on('linux-bash', 'tail -n 1 orders.csv').out).toBe('1038,hotel,15.00,paid\n');
    expect(on('linux-bash', 'tail -n +2 orders.csv').out.split('\n')[0]).toBe('1031,alfa,19.90,failed');
    expect(on('linux-bash', 'wc -l access.log').out).toBe('30 access.log\n');
    expect(on('linux-bash', 'wc app.log').out).toBe('  40  301 2238 app.log\n');
  });

  it('tail -f keeps running and shows new lines; -F survives rotation', () => {
    const f = on('linux-bash', 'tail -n 2 -f live.log');
    expect(f.out).toContain('ERROR worker crashed: out of memory');
    expect(f.events.some((e) => e.type === 'simulator-note')).toBe(true);
    const big = on('linux-bash', 'tail -F /var/log/nginx/error.log');
    expect(big.out).toContain("tail: '/var/log/nginx/error.log' has been replaced;  following new file");
    expect(big.out).toContain('upstream timed out');
    expect(on('linux-bash', 'tail -f /var/log/nginx/error.log').out).not.toContain('upstream timed out');
  });

  it('sort, uniq -c, cut, tr, column', () => {
    expect(on('linux-bash', 'sort -rn counts.txt').out).toBe('120 requests\n45 logins\n12 warnings\n7 timeouts\n3 errors\n');
    expect(on('linux-bash', 'sort -t, -k2,2nr sizes.csv').out).toBe('video.mp4,15360\nphotos.zip,2048\nbackup.tar,980\nreport.pdf,340\nnotes.txt,12\nname,size\n');
    expect(on('linux-bash', "awk '{print $1}' access.log | sort | uniq -c | sort -rn | head -n 2").out).toBe('      9 203.0.113.25\n      6 198.51.100.7\n');
    expect(on('linux-bash', 'cut -d, -f2 users.csv').out.split('\n').slice(0, 2)).toEqual(['email', 'alfa@lab.example']);
    expect(on('linux-bash', 'cut -c1-4 names.txt').out).toBe('mike\nalfa\nzulu\nchar\nbrav\nkilo\n');
    expect(on('linux-bash', "tr '[:lower:]' '[:upper:]' < names.txt").out).toBe('MIKE\nALFA\nZULU\nCHARLIE\nBRAVO\nKILO\n');
    expect(on('linux-bash', "tr -d '0-9' < counts.txt").out).toBe(' warnings\n errors\n requests\n logins\n timeouts\n');
    expect(on('linux-bash', 'column -t -s, orders.csv').out.split('\n')[1]).toBe('1031      alfa      19.90   failed');
  });

  it('sed s///g prints; sed -i.bak edits and keeps a backup', () => {
    expect(on('linux-bash', "sed 's/http:/https:/g' site.conf").out).toContain('home=https://lab.example/\n');
    const r = on('linux-bash', "sed -i.bak 's/http:/https:/g' site.conf");
    expect(content(r.state, '/home/user/site.conf')).toContain('docs=https://docs.lab.example/guide');
    expect(content(r.state, '/home/user/site.conf.bak')).toContain('docs=http://docs.lab.example/guide');
  });

  it('awk fields, conditions and sums', () => {
    expect(on('linux-bash', "awk '{print $1, $9}' access.log").out.split('\n')[0]).toBe('203.0.113.25 200');
    expect(on('linux-bash', "tail -n +2 sales.csv | awk -F, '{ s += $3 } END { print s }'").out).toBe('600\n');
    expect(on('linux-bash', "awk 'NR>1 && $3 > 100' report.txt").out).toBe('db-01 ERROR 240\nweb-02 OK 130\nqueue-01 ERROR 310\n');
  });

  it('grep: counts, invert, ERE, recursion, --include, statuses', () => {
    expect(on('linux-bash', 'grep -c ERROR app.log').out).toBe('4\n');
    expect(on('linux-bash', 'grep -vc DEBUG app.log').out).toBe('28\n');
    expect(on('linux-bash', "grep -En 'ERROR|WARN' app.log").out.split('\n')[0]).toBe('6:2025-06-15 08:12:36 WARN  slow query took 1830 ms (orders by customer)');
    expect(on('linux-bash', "grep -n 'ERROR|WARN' app.log").out).toBe('');
    expect(on('linux-bash', 'grep -rn TODO src/').out).toBe('src/README.md:2:TODO: document the modules.\nsrc/app.js:3:// TODO: read the port from config\nsrc/lib/api.js:2:  // TODO handle shutdown signals\n');
    expect(on('linux-bash', 'grep -rn --include="*.js" TODO src/').out).not.toContain('README');
    expect(on('linux-bash', 'grep ERROR nope.log').out).toBe('grep: nope.log: No such file or directory\n');
    expect(statusLine('linux-bash', 'grep ERROR nope.log')).toBe('2');
    expect(statusLine('linux-bash', 'grep -q CRITICAL app.log')).toBe('1');
  });

  it('diff normal, unified and -s', () => {
    expect(on('linux-bash', 'diff old.conf new.conf').out).toBe('2c2\n< port=8080\n---\n> port=9090\n5c5,6\n< log_level=info\n---\n> log_level=warn\n> cache=on\n');
    const u = on('linux-bash', 'diff -u old.conf new.conf').out;
    expect(u).toContain('@@ -1,5 +1,6 @@\n # app settings\n-port=8080\n+port=9090\n');
    expect(on('linux-bash', 'diff -s data.csv file.csv').out).toBe('Files data.csv and file.csv are identical\n');
  });

  it('jq filters, raw output and compile errors', () => {
    expect(on('linux-bash', "jq -r '.items[] | select(.status == \"failed\") | .id' report.json").out).toBe('job-102\njob-104\n');
    expect(on('linux-bash', "jq '.items[0].id' report.json").out).toBe('"job-101"\n');
    expect(on('linux-bash', "jq '.items | length' report.json").out).toBe('5\n');
    expect(on('linux-bash', "jq 'keys' config.json").out).toBe('[\n  "db",\n  "features",\n  "name",\n  "port",\n  "version"\n]\n');
    expect(on('linux-bash', "jq '.items[' report.json").out).toContain('jq: 1 compile error\n');
    expect(statusLine('linux-bash', "jq '.items[' report.json")).toBe('3');
  });

  it('tee -a, xargs -I and xargs -0', () => {
    const t = on('linux-bash', 'echo x | tee -a notes.txt');
    expect(t.out).toBe('x\n');
    expect(content(t.state, '/home/user/notes.txt')).toBe('Meeting notes\nx\n');
    const x = on('linux-bash', 'xargs -I{} cp {} tmp < backup.txt');
    expect(content(x.state, '/home/user/tmp/users.csv')).toContain('alfa@lab.example');
    const z = on('linux-bash', "tr '\\n' '\\0' < cleanup.txt | xargs -0 rm");
    expect(lookup(z.state.vfs, '/home/user/tmp/my notes.tmp')).toBeUndefined();
    expect(lookup(z.state.vfs, '/home/user/tmp/keep.txt')).toBeDefined();
    const split = on('linux-bash', 'cat cleanup.txt | xargs rm');
    expect(split.out).toContain("rm: cannot remove 'tmp/my': No such file or directory");
  });

  it('less and more page through a long file with keys', () => {
    const less = submit(lab('linux-bash'), 'less app.log');
    expect(less.events.some((e) => e.type === 'question')).toBe(true);
    const piped = on('linux-bash', 'cat names.txt | less');
    expect(piped.out).toBe('mike\nalfa\nzulu\ncharlie\nbravo\nkilo\n');
  });
});

describe('text family: BSD tools (zsh)', () => {
  it('wc and uniq -c use BSD padding', () => {
    expect(on('macos-zsh', 'wc app.log').out).toBe('      40     301    2238 app.log\n');
    expect(on('macos-zsh', 'wc -l access.log').out).toBe('      30 access.log\n');
    expect(on('macos-zsh', "awk '{print $3}' app.log | sort | uniq -c").out).toContain('   4 ERROR\n');
  });

  it("sed -i needs a suffix argument; grep has no -P; awk errors in BSD wording", () => {
    expect(on('macos-zsh', "sed -i 's/http:/https:/g' site.conf").out).toBe('sed: 1: "site.conf": unterminated substitute pattern\n');
    const ok = on('macos-zsh', "sed -i '' 's/http:/https:/g' site.conf");
    expect(content(ok.state, '/Users/user/site.conf')).toContain('home=https://lab.example/');
    expect(on('macos-zsh', 'grep -P x app.log').out.split('\n')[0]).toBe('grep: invalid option -- P');
    expect(on('macos-zsh', "awk '{print $1' app.log").out).toContain('awk: syntax error at source line 1');
  });

  it('tail -F follows system.log across rotation', () => {
    expect(on('macos-zsh', 'tail -F /var/log/system.log').out).toContain('Backup failed: destination disk not found');
  });
});

describe('text family: cmd.exe', () => {
  it('find needs a quoted string and prints file headers; /c counts', () => {
    expect(on('windows-cmd', 'find ERROR app.log').out).toBe('FIND: Parameter format not correct\n\n');
    expect(on('windows-cmd', 'find /c "ERROR" app.log').out).toBe('\n---------- APP.LOG: 4\n\n');
    expect(on('windows-cmd', 'type access.log | find /c " 404 "').out).toBe('4\n\n');
  });

  it('findstr: OR of words, /c: literals, /s /m recursion, /v /b', () => {
    expect(on('windows-cmd', 'findstr /n "ERROR WARN" app.log').out.split('\n')[0]).toBe('6:2025-06-15 08:12:36 WARN  slow query took 1830 ms (orders by customer)');
    expect(on('windows-cmd', 'findstr /n /c:"ERROR WARN" app.log').out).toBe('\n');
    expect(statusLine('windows-cmd', 'findstr /c:"ERROR WARN" app.log')).toBe('1');
    expect(on('windows-cmd', 'findstr /c:" 404 " /c:" 500 " access.log').out.split('\n').filter((l) => l !== '')).toHaveLength(8);
    expect(on('windows-cmd', 'findstr /s /m "TODO" *.*').out).toBe('src\\app.js\nsrc\\README.md\nsrc\\lib\\api.js\n\n');
    expect(on('windows-cmd', 'findstr /v /b "#" site.conf').out).not.toContain('# site settings');
  });

  it('fc compares, numbers lines and reports identical files', () => {
    const fc = on('windows-cmd', 'fc /n old.conf new.conf').out;
    expect(fc.startsWith('Comparing files old.conf and NEW.CONF\n***** old.conf\n    2:  port=8080\n')).toBe(true);
    expect(on('windows-cmd', 'fc data.csv file.csv').out).toBe('Comparing files data.csv and FILE.CSV\nFC: no differences encountered\n\n\n');
    expect(on('windows-cmd', 'fc old.conf nope.conf').out).toBe('FC: cannot open NOPE.CONF - No such file or folder\n\n\n');
    expect(on('windows-cmd', 'fc data.csv').out).toBe('FC: Insufficient number of file specifications\n\n');
  });

  it('sort /r, /+n and /o; more +n', () => {
    expect(on('windows-cmd', 'sort /r names.txt').out).toBe('zulu\nmike\nkilo\ncharlie\nbravo\nalfa\n\n');
    expect(on('windows-cmd', 'sort /+12 sizes.txt').out.split('\n')[0]).toBe('notes.txt      12');
    const o = on('windows-cmd', 'sort names.txt /o names.txt');
    expect(content(o.state, 'C:\\Users\\user\\names.txt')).toBe('alfa\nbravo\ncharlie\nkilo\nmike\nzulu\n');
    expect(on('windows-cmd', 'more +7 orders.csv').out).toBe('1037,golf,88.00,failed\n1038,hotel,15.00,paid\n\n');
  });

  it('powershell -Command runs the PowerShell text cmdlets', () => {
    expect(on('windows-cmd', 'powershell -NoProfile -Command "Get-Content data.csv -TotalCount 2"').out).toBe('id,city,temp_c\n1,Lisbon,24\n\n');
    const r = on('windows-cmd', 'powershell -NoProfile -Command "Get-Content cleanup.txt | ForEach-Object { Remove-Item $_ }"');
    expect(lookup(r.state.vfs, 'C:\\Users\\user\\tmp\\cache-1.tmp')).toBeUndefined();
  });
});

describe('text family: PowerShell 7.4', () => {
  it('Get-Content -TotalCount / -Tail / -Wait', () => {
    expect(on('windows-pwsh', 'Get-Content names.txt -TotalCount 2').out).toBe('mike\nalfa\n');
    expect(on('windows-pwsh', 'Get-Content orders.csv -Tail 1').out).toBe('1038,hotel,15.00,paid\n');
    const w = on('windows-pwsh', 'Get-Content live.log -Tail 2 -Wait');
    expect(w.out).toContain('ERROR worker crashed: out of memory');
    expect(w.out).not.toContain('worker started');
  });

  it('Select-String: MatchInfo lines, -NotMatch, -Quiet, missing paths', () => {
    expect(on('windows-pwsh', 'Select-String -Path app.log -Pattern ERROR').out.split('\n').slice(0, 2)).toEqual(['', 'app.log:9:2025-06-15 08:14:27 ERROR payment gateway timeout (order 1031)']);
    expect(on('windows-pwsh', 'Select-String -Path app.log -Pattern CRITICAL -Quiet').out).toBe('False\n');
    expect(on('windows-pwsh', 'Select-String -Path nope.log -Pattern ERROR').stderr).toBe("Select-String: Cannot find path 'C:\\Users\\user\\nope.log' because it does not exist.\n");
    expect(on('windows-pwsh', 'Select-String -Path nope.log, app.log -Pattern ERROR -ErrorAction SilentlyContinue').stderr).toBe('');
    expect(on('windows-pwsh', 'Get-ChildItem src -Recurse -File | Select-String -Pattern TODO').out).toContain('src\\lib\\api.js:2:  // TODO handle shutdown signals');
  });

  it('Measure-Object, Sort-Object, Group-Object, Select-Object', () => {
    expect(on('windows-pwsh', 'Get-Content names.txt | Measure-Object -Line').out).toBe('\nLines Words Characters Property\n----- ----- ---------- --------\n    6\n\n');
    expect(on('windows-pwsh', 'Import-Csv sales.csv | Measure-Object -Property amount -Sum').out).toContain('Sum               : 600\n');
    expect(on('windows-pwsh', "Get-Content counts.txt | Sort-Object { [int]($_ -split '\\s+')[0] } -Descending").out).toBe('120 requests\n45 logins\n12 warnings\n7 timeouts\n3 errors\n');
    expect(on('windows-pwsh', 'Import-Csv users.csv | Group-Object team -NoElement').out).toBe('\nCount Name\n----- ----\n    2 ops\n    3 dev\n    1 qa\n\n');
    expect(on('windows-pwsh', 'Import-Csv users.csv | Select-Object -ExpandProperty email').out.split('\n')[0]).toBe('alfa@lab.example');
  });

  it('Where-Object, ForEach-Object, Get-Member, Format-Table, ConvertFrom-Json', () => {
    expect(on('windows-pwsh', "Import-Csv orders.csv | Where-Object status -eq 'failed' | Select-Object -ExpandProperty order_id").out).toBe('1031\n1037\n');
    expect(on('windows-pwsh', "Get-Content access.log | ForEach-Object { ($_ -split '\\s+')[0,8] -join ' ' }").out.split('\n')[0]).toBe('203.0.113.25 200');
    expect(on('windows-pwsh', 'Get-Content names.txt | Get-Member -MemberType Property').out).toContain('Length Property   int Length {get;}');
    expect(on('windows-pwsh', 'Import-Csv orders.csv | Format-Table').out.split('\n').slice(1, 4)).toEqual(['order_id customer amount status', '-------- -------- ------ ------', '1031     alfa     19.90  failed']);
    expect(on('windows-pwsh', 'Get-Content config.json -Raw | ConvertFrom-Json').out).toContain('db       : @{host=db.lab.example; port=5432}\n');
  });

  it('fc is Format-Custom; fc.exe compares files', () => {
    expect(on('windows-pwsh', 'fc old.conf new.conf').out).toBe("Format-Custom: A positional parameter cannot be found that accepts argument 'new.conf'.\n");
    expect(on('windows-pwsh', 'fc.exe data.csv file.csv').out).toContain('FC: no differences encountered');
  });

  it('Tee-Object, Set-Content and process aliases', () => {
    const t = on('windows-pwsh', 'Get-Content names.txt | Sort-Object | Tee-Object -FilePath sorted.txt | Measure-Object');
    expect(t.out).toContain('Count             : 6');
    expect(content(t.state, 'C:\\Users\\user\\sorted.txt')).toBe('alfa\nbravo\ncharlie\nkilo\nmike\nzulu\n');
    const p = on('windows-pwsh', 'Get-Process | Sort-Object WorkingSet -Descending | Select-Object -First 1 Name, Id');
    expect(p.out).toContain('report-gen 2301');
    expect(on('windows-pwsh', 'Get-Process | Where-Object WorkingSet -gt 100MB').out).toContain(' NPM(K)    PM(M)      WS(M)     CPU(s)      Id  SI ProcessName');
  });

  it('parenthesized expressions run first and their value takes part in the expression', () => {
    const r = on('windows-pwsh', "(Get-Content site.conf) -replace 'http:', 'https:'");
    expect(unsupported(r)).toBe(false);
    expect(r.stdout).toContain('home=https://lab.example/\n');
  });
});
