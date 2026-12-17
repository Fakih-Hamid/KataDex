/**
 * Windows 11 / PowerShell 7.4, en-US culture, Windows Terminal, 80×24, PSReadLine defaults.
 * Prompt is the default `PS <path>> `. Errors use the PowerShell 7 ConciseView (one line, no stack).
 *
 * Culture note: dates follow en-US (`6/15/2025`, `9:00 AM`). A machine set to another culture prints
 * `15/06/2025 09:00`; the surrounding lesson labels this output as a partial simulation.
 */
import type { Run } from '../exec.ts';
import { PWSH_LEX } from '../parser.ts';
import { compilePattern, countOccurrences } from '../pattern.ts';
import { familyPwsh } from '../families/index.ts';
import { enumerate, fromPs, toPs, type V } from '../families/text/psexpr.ts';
import { formatValues } from '../families/text/pwsh.ts';
import type { CommandMeta, ProfileMeta, SearchFileResult, WordToken } from '../types.ts';
import { parentPath, splitLines } from '../vfs.ts';
import { bindParams, driveOf, itemTable, notFound, sortedChildren, unknownDrive } from './pwsh-common.ts';
import { metaList, NO_PATHS, type CommandDef, type ProfileDef, type ResolvedCommand } from './profile.ts';

const COMMAND_HEADER =
  'CommandType     Name                                               Version    Source\n' +
  '-----------     ----                                               -------    ------\n';

function commandRow(kind: 'Alias' | 'Cmdlet' | 'Function', name: string, version: string, source: string): string {
  return `${kind.padEnd(15)} ${name.padEnd(50)} ${version.padEnd(10)} ${source}`;
}

// ───────────────────────────── Cmdlets ─────────────────────────────

const getLocation: CommandDef = {
  meta: {
    name: 'Get-Location',
    kind: 'cmdlet',
    verification: 'partial-simulation',
    aliases: ['pwd', 'gl'],
    omitted: ['-Stack and -PSProvider parameters'],
  },
  pathArgs: NO_PATHS,
  run(args, run) {
    const bound = bindParams('Get-Location', args, { named: [], positional: [], switches: [] }, run);
    if (!bound.ok) return;
    run.out(`\nPath\n----\n${run.cwd}\n\n`);
    run.emit({ type: 'location-shown', path: run.canonical(run.cwd) });
  },
};

const setLocation: CommandDef = {
  meta: {
    name: 'Set-Location',
    kind: 'cmdlet',
    verification: 'partial-simulation',
    aliases: ['cd', 'chdir', 'sl'],
    omitted: [
      'location stack navigation with - and + (reported as unsupported)',
      '-PassThru, -LiteralPath, provider paths other than the C: drive',
      'exact error text when the target is a file (not compared with a reference machine)',
    ],
  },
  pathArgs: (args) => args.filter((a) => a.quoted || !a.value.startsWith('-')),
  run(args, run) {
    const bound = bindParams('Set-Location', args, { named: ['Path', 'LiteralPath'], positional: ['Path'], switches: ['PassThru'] }, run);
    if (!bound.ok) return;
    const operand = bound.bound.values['Path'] ?? bound.bound.values['LiteralPath'];
    if (!operand) {
      run.changeDirectory(run.vfs.home);
      return;
    }
    if (!operand.quoted && (operand.value === '-' || operand.value === '+')) {
      run.unsupported('Set-Location - / + walk the location stack (PowerShell 6.2+). The stack is not simulated yet.', operand);
      return;
    }
    const resolved = run.resolve(operand);
    if (resolved === undefined) {
      unknownDrive('Set-Location', driveOf(operand), run);
      run.stay(operand.value, 'only drive C: exists in this fixture');
      return;
    }
    const found = run.lookupPath(resolved);
    if (!found || found.node.kind !== 'dir') {
      notFound('Set-Location', resolved, run);
      run.stay(operand.value, found ? `${resolved} is a file, not a directory` : `PowerShell looked for ${resolved} and found nothing`);
      return;
    }
    run.changeDirectory(resolved);
    if (bound.bound.switches.has('PassThru')) run.out(`\nPath\n----\n${run.cwd}\n\n`);
  },
};

const getChildItem: CommandDef = {
  meta: {
    name: 'Get-ChildItem',
    kind: 'cmdlet',
    verification: 'partial-simulation',
    aliases: ['ls', 'dir', 'gci'],
    omitted: [
      'en-US culture pinned for LastWriteTime; other cultures print 15/06/2025 09:00',
      'hidden items (-Force), -Recurse, -Filter, -Include, wildcards',
      'colour output of PSStyle.FileInfo',
      'Mode letters beyond d---- and -a--- (no hidden/system/readonly items in fixtures)',
    ],
  },
  pathArgs: (args) => args.filter((a) => a.quoted || !a.value.startsWith('-')),
  run(args, run) {
    const bound = bindParams(
      'Get-ChildItem',
      args,
      { named: ['Path', 'LiteralPath', 'Filter'], positional: ['Path'], switches: ['Name', 'Force', 'Recurse', 'Directory', 'File'] },
      run,
    );
    if (!bound.ok) return;
    for (const sw of ['Force', 'Recurse', 'Directory', 'File'] as const) {
      if (bound.bound.switches.has(sw)) {
        run.unsupported(`Get-ChildItem -${sw} is not simulated yet; plain Get-ChildItem and -Name are.`);
        return;
      }
    }
    if (bound.bound.values['Filter']) {
      run.unsupported('Get-ChildItem -Filter uses wildcards, which are not simulated yet.');
      return;
    }
    const operand = bound.bound.values['Path'] ?? bound.bound.values['LiteralPath'];
    if (operand && bound.bound.values['Path'] && /[*?[]/.test(operand.value)) {
      run.unsupported('Get-ChildItem with wildcards in -Path is not simulated yet; give a folder name.', operand);
      return;
    }
    const target = operand ? run.resolve(operand) : run.cwd;
    if (target === undefined) {
      unknownDrive('Get-ChildItem', operand ? driveOf(operand) : 'C', run);
      return;
    }
    const found = run.lookupPath(target);
    if (!found) {
      notFound('Get-ChildItem', target, run);
      return;
    }
    const nodes = found.node.kind === 'dir' ? sortedChildren(found.node) : [found.node];
    const directory = found.node.kind === 'dir' ? found.canonicalPath : parentPath(found.canonicalPath, 'windows');
    const names = nodes.map((n) => n.name);
    run.emit({ type: 'listing', dir: directory, entries: names });
    if (bound.bound.switches.has('Name')) {
      if (names.length > 0) run.out(names.join('\n') + '\n');
      return;
    }
    run.out(itemTable(directory, nodes, run));
  },
};

const getContent: CommandDef = {
  meta: {
    name: 'Get-Content',
    kind: 'cmdlet',
    verification: 'partial-simulation',
    aliases: ['cat', 'type', 'gc'],
    omitted: ['-TotalCount/-Tail/-Raw/-Encoding parameters', 'the interactive prompt for a missing -Path'],
  },
  pathArgs: (args) => args.filter((a) => a.quoted || !a.value.startsWith('-')),
  run(args, run) {
    const bound = bindParams('Get-Content', args, { named: ['Path', 'LiteralPath', 'TotalCount', 'Tail'], positional: ['Path'], switches: ['Raw'] }, run);
    if (!bound.ok) return;
    if (bound.bound.values['TotalCount'] || bound.bound.values['Tail'] || bound.bound.switches.has('Raw')) {
      run.unsupported('Get-Content -TotalCount / -Tail / -Raw are not simulated yet; plain Get-Content FILE is.');
      return;
    }
    const operand = bound.bound.values['Path'] ?? bound.bound.values['LiteralPath'];
    if (!operand) {
      run.unsupported(
        'Get-Content without a path asks interactively: "Supply values for the following parameters: Path[0]:". ' +
          'Interactive prompts are not simulated; give the file name.',
      );
      return;
    }
    const resolved = run.resolve(operand);
    if (resolved === undefined) {
      unknownDrive('Get-Content', driveOf(operand), run);
      return;
    }
    const found = run.lookupPath(resolved);
    if (!found) {
      notFound('Get-Content', resolved, run);
      return;
    }
    if (found.node.kind === 'dir') {
      run.err(`Get-Content: Access to the path '${found.canonicalPath}' is denied.\n`);
      run.error('is-a-directory', `Get-Content: ${operand.value} is a directory`);
      run.status = 1;
      return;
    }
    const lines = splitLines(found.node.content);
    if (lines.length > 0) run.out(lines.join('\n') + '\n');
    run.emit({ type: 'file-read', path: found.canonicalPath, lineCount: lines.length });
  },
};

const selectString: CommandDef = {
  meta: {
    name: 'Select-String',
    kind: 'cmdlet',
    verification: 'partial-simulation',
    aliases: ['sls'],
    omitted: [
      'pipeline input (Get-Content file | Select-String …)',
      '.NET regex beyond ^ $ . [ ] * and escaped literals',
      '-Context, -AllMatches, -NotMatch, -Quiet, -List, -Encoding',
      'PSStyle highlighting of the matched text',
      'MatchInfo properties (Matches, LineNumber) are shown only through the default text view',
    ],
  },
  pathArgs: (args) => {
    const paths: WordToken[] = [];
    let positional = 0;
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (!arg) break;
      if (!arg.quoted && /^-[A-Za-z]/.test(arg.value)) {
        const lower = arg.value.slice(1).toLowerCase();
        const next = args[i + 1];
        if ('path'.startsWith(lower) && lower.length >= 2 && next) {
          paths.push(next);
          i += 1;
        } else if ('pattern'.startsWith(lower) && lower.length >= 3 && next) {
          i += 1;
        }
        continue;
      }
      positional += 1;
      if (positional >= 2) paths.push(arg);
    }
    return paths;
  },
  run(args, run) {
    const bound = bindParams(
      'Select-String',
      args,
      {
        named: ['Pattern', 'Path', 'LiteralPath', 'Context', 'Encoding'],
        positional: ['Pattern', 'Path'],
        switches: ['CaseSensitive', 'SimpleMatch', 'AllMatches', 'NotMatch', 'Quiet', 'List'],
      },
      run,
    );
    if (!bound.ok) return;
    for (const sw of ['AllMatches', 'Quiet', 'List'] as const) {
      if (bound.bound.switches.has(sw)) {
        run.unsupported(`Select-String -${sw} is not simulated yet.`);
        return;
      }
    }
    if (bound.bound.values['Context'] || bound.bound.values['Encoding']) {
      run.unsupported('Select-String -Context / -Encoding are not simulated yet.');
      return;
    }
    const patternTok = bound.bound.values['Pattern'];
    if (!patternTok) {
      run.unsupported(
        'Select-String without -Pattern asks interactively ("Supply values for the following parameters: Pattern[0]:"). ' +
          'Interactive prompts are not simulated; give the pattern.',
      );
      return;
    }
    const pathTok = bound.bound.values['Path'] ?? bound.bound.values['LiteralPath'];
    if (!pathTok) {
      run.unsupported('Select-String without -Path reads pipeline input. Pipelines are not simulated yet; add the file name.');
      return;
    }
    const caseSensitive = bound.bound.switches.has('CaseSensitive');
    const invert = bound.bound.switches.has('NotMatch');
    const compiled = compilePattern(patternTok.value, bound.bound.switches.has('SimpleMatch') ? 'literal' : 'dotnet', !caseSensitive);
    if (!compiled.ok) {
      run.unsupported(compiled.reason, patternTok);
      return;
    }
    const resolved = run.resolve(pathTok);
    if (resolved === undefined) {
      unknownDrive('Select-String', driveOf(pathTok), run);
      return;
    }
    const found = run.lookupPath(resolved);
    if (!found) {
      notFound('Select-String', resolved, run);
      return;
    }
    if (found.node.kind === 'dir') {
      run.unsupported('Select-String on a directory searches nothing unless files are piped in. Give a file name.');
      return;
    }
    const lines = splitLines(found.node.content);
    const matchedLines: number[] = [];
    let occurrences = 0;
    const outLines: string[] = [];
    lines.forEach((line, index) => {
      const matches = compiled.regex.test(line);
      occurrences += countOccurrences(compiled.regex, line);
      if (matches !== invert) {
        matchedLines.push(index + 1);
        outLines.push(`${pathTok.value}:${index + 1}:${line}`);
      }
    });
    if (outLines.length > 0) run.out(`\n${outLines.join('\n')}\n\n`);
    const result: SearchFileResult = { path: found.canonicalPath, matchedLines, occurrences, totalLines: lines.length };
    run.emit({ type: 'search', pattern: patternTok.value, ignoreCase: !caseSensitive, invert, countOnly: false, files: [result] });
    if (matchedLines.length === 0) run.error('no-match', 'Select-String: no line matched');
  },
};

const clearHost: CommandDef = {
  meta: { name: 'Clear-Host', kind: 'cmdlet', verification: 'partial-simulation', aliases: ['cls', 'clear'], omitted: [] },
  pathArgs: NO_PATHS,
  run(_args, run) {
    run.cleared = true;
    run.emit({ type: 'cleared' });
  },
};

const writeOutput: CommandDef = {
  meta: {
    name: 'Write-Output',
    kind: 'cmdlet',
    verification: 'partial-simulation',
    aliases: ['echo', 'write'],
    omitted: ['array and object output (each argument is printed on its own line, as PowerShell does for several strings)'],
  },
  pathArgs: NO_PATHS,
  run(args, run) {
    if (args.some((a) => !a.quoted && /^-[A-Za-z]/.test(a.value))) {
      const bound = bindParams('Write-Output', args.filter((a) => !a.quoted && /^-[A-Za-z]/.test(a.value)), { named: [], positional: [], switches: ['NoEnumerate'] }, run);
      if (!bound.ok) return;
    }
    const words = args.filter((a) => a.quoted || a.psValue !== undefined || !/^-[A-Za-z]/.test(a.value));
    if (words.some((w) => w.psValue !== undefined)) {
      // Values of expressions travel as objects (formatted at the end of the pipeline).
      const values = words.flatMap((w) => (w.psValue !== undefined ? enumerate(w.psValue as V) : [w.value]));
      run.outObjects(values.filter((v) => v !== null).map(toPs), (objs) => formatValues(objs.map(fromPs)));
      return;
    }
    if (words.length > 0) run.out(words.map((w) => w.value).join('\n') + '\n');
  },
};

const FAMILY = familyPwsh();

const HELP_PAGES: Readonly<Record<string, { synopsis: string; syntax: string }>> = {
  'Get-Location': {
    synopsis: 'Gets information about the current working location or a location stack.',
    syntax: 'Get-Location [-PSProvider <String[]>] [-PSDrive <String[]>] [<CommonParameters>]',
  },
  'Set-Location': {
    synopsis: 'Sets the current working location to a specified location.',
    syntax: 'Set-Location [[-Path] <String>] [-PassThru] [<CommonParameters>]',
  },
  'Get-ChildItem': {
    synopsis: 'Gets the items and child items in one or more specified locations.',
    syntax: 'Get-ChildItem [[-Path] <String[]>] [[-Filter] <String>] [-Recurse] [-Name] [-Force] [<CommonParameters>]',
  },
  'Get-Content': {
    synopsis: 'Gets the content of the item at the specified location.',
    syntax: 'Get-Content [-Path] <String[]> [-TotalCount <Int64>] [-Tail <Int32>] [-Raw] [<CommonParameters>]',
  },
  'Select-String': {
    synopsis: 'Finds text in strings and files.',
    syntax: 'Select-String [-Pattern] <String[]> [-Path] <String[]> [-CaseSensitive] [-SimpleMatch] [-NotMatch] [<CommonParameters>]',
  },
  'Clear-Host': { synopsis: 'Clears the display in the host program.', syntax: 'Clear-Host' },
  'Write-Output': { synopsis: 'Writes the specified objects to the pipeline.', syntax: 'Write-Output [-InputObject] <PSObject[]> [-NoEnumerate] [<CommonParameters>]' },
  'Get-History': { synopsis: 'Gets a list of the commands entered during the current session.', syntax: 'Get-History [[-Id] <Int64[]>] [[-Count] <Int32>] [<CommonParameters>]' },
  ...FAMILY.help,
};

const getHelp: CommandDef = {
  meta: {
    name: 'Get-Help',
    kind: 'cmdlet',
    verification: 'demonstration',
    aliases: ['help', 'man'],
    omitted: ['full help content (DESCRIPTION, PARAMETERS, EXAMPLES, -Online)', 'the Update-Help notice on a machine without local help'],
  },
  pathArgs: NO_PATHS,
  run(args, run) {
    const bound = bindParams('Get-Help', args, { named: ['Name'], positional: ['Name'], switches: ['Online', 'Full', 'Detailed', 'Examples'] }, run);
    if (!bound.ok) return;
    const nameTok = bound.bound.values['Name'];
    if (!nameTok) {
      run.out('\nTOPIC\n    Windows PowerShell Help System\n\nSHORT DESCRIPTION\n    Displays help about PowerShell cmdlets and concepts.\n\nSYNTAX\n    Get-Help <CmdletName>\n\n');
      return;
    }
    const resolved = windowsPwsh.resolveCommand(nameTok, []);
    const canonical = resolved?.canonicalName;
    const page = canonical ? HELP_PAGES[canonical] : undefined;
    if (!canonical || !page) {
      run.err(`Get-Help: Get-Help could not find ${nameTok.value} in a help file in this session.\n`);
      run.status = 1;
      return;
    }
    run.out(`\nNAME\n    ${canonical}\n\nSYNOPSIS\n    ${page.synopsis}\n\n\nSYNTAX\n    ${page.syntax}\n\n\nREMARKS\n    To see the examples, type: "Get-Help ${canonical} -Examples".\n\n`);
  },
};

const getCommand: CommandDef = {
  meta: {
    name: 'Get-Command',
    kind: 'cmdlet',
    verification: 'demonstration',
    aliases: ['gcm'],
    omitted: ['listing all commands (needs a name)', 'applications and scripts on PATH'],
  },
  pathArgs: NO_PATHS,
  run(args, run) {
    const bound = bindParams('Get-Command', args, { named: ['Name'], positional: ['Name'], switches: [] }, run);
    if (!bound.ok) return;
    const nameTok = bound.bound.values['Name'];
    if (!nameTok) {
      run.unsupported('Get-Command without a name lists every command on the machine; not simulated. Give a name.');
      return;
    }
    const resolved = windowsPwsh.resolveCommand(nameTok, []);
    if (!resolved) {
      run.err(
        `Get-Command: The term '${nameTok.value}' is not recognized as a name of a cmdlet, function, script file, or executable program.\n` +
          'Check the spelling of the name, or if a path was included, verify that the path is correct and try again.\n',
      );
      run.error('command-not-found', `Get-Command: ${nameTok.value} not found`);
      run.status = 1;
      return;
    }
    const canonical = resolved.canonicalName;
    const typedLower = nameTok.value.toLowerCase();
    const isAlias = typedLower !== canonical.toLowerCase();
    const row = isAlias
      ? commandRow('Alias', `${ALIAS_DISPLAY[typedLower] ?? nameTok.value} -> ${canonical}`, '', '')
      : resolved.def.meta.kind === 'builtin'
        ? commandRow('Function', canonical, '', '')
        : commandRow('Cmdlet', canonical, '7.0.0.0', SOURCE_MODULE[canonical] ?? 'Microsoft.PowerShell.Management');
    run.out(`\n${COMMAND_HEADER}${row.trimEnd()}\n\n`);
  },
};

const getAlias: CommandDef = {
  meta: {
    name: 'Get-Alias',
    kind: 'cmdlet',
    verification: 'demonstration',
    aliases: ['gal'],
    omitted: ['the complete alias list of a real session (only simulated aliases are listed)', '-Definition parameter'],
  },
  pathArgs: NO_PATHS,
  run(args, run) {
    const bound = bindParams('Get-Alias', args, { named: ['Name', 'Definition'], positional: ['Name'], switches: [] }, run);
    if (!bound.ok) return;
    const definition = bound.bound.values['Definition'];
    const nameTok = bound.bound.values['Name'];
    let rows: string[];
    if (definition) {
      rows = Object.entries(ALIASES)
        .filter(([, target]) => target.toLowerCase() === definition.value.toLowerCase())
        .map(([alias, target]) => commandRow('Alias', `${ALIAS_DISPLAY[alias] ?? alias} -> ${target}`, '', ''));
    } else if (nameTok) {
      const target = ALIASES[nameTok.value.toLowerCase()];
      if (!target) {
        run.err(`Get-Alias: This command cannot find a matching alias because an alias with the name '${nameTok.value}' does not exist.\n`);
        run.status = 1;
        return;
      }
      rows = [commandRow('Alias', `${ALIAS_DISPLAY[nameTok.value.toLowerCase()] ?? nameTok.value} -> ${target}`, '', '')];
    } else {
      rows = Object.entries(ALIASES).map(([alias, target]) => commandRow('Alias', `${ALIAS_DISPLAY[alias] ?? alias} -> ${target}`, '', ''));
    }
    if (rows.length === 0) return;
    run.out(`\n${COMMAND_HEADER}${rows.map((r) => r.trimEnd()).join('\n')}\n\n`);
  },
};

const getHistory: CommandDef = {
  meta: {
    name: 'Get-History',
    kind: 'cmdlet',
    verification: 'demonstration',
    aliases: ['h', 'history', 'ghy'],
    omitted: ['real Duration values (a fixed 0.000 is shown)', 'PSReadLine history file and duplicate handling', '-Count/-Id'],
  },
  pathArgs: NO_PATHS,
  run(args, run) {
    const bound = bindParams('Get-History', args, { named: ['Count', 'Id'], positional: [], switches: [] }, run);
    if (!bound.ok) return;
    // The running command is added to the history after it completes, so it is not listed yet.
    const previous = run.history.slice(0, -1);
    if (previous.length === 0) return;
    const rows = previous.map((cmd, i) => `${String(i + 1).padStart(4)} ${'0.000'.padStart(12)} ${cmd}`);
    run.out(`\n  Id     Duration CommandLine\n  --     -------- -----------\n${rows.join('\n')}\n\n`);
  },
};

const CMDLETS: Readonly<Record<string, CommandDef>> = {
  'get-location': getLocation,
  'set-location': setLocation,
  'get-childitem': getChildItem,
  'get-content': getContent,
  'select-string': selectString,
  'clear-host': clearHost,
  'write-output': writeOutput,
  'get-help': getHelp,
  'get-command': getCommand,
  'get-alias': getAlias,
  'get-history': getHistory,
  ...FAMILY.cmdlets,
};

/** Alias → canonical cmdlet name (lower-case keys). Only aliases present on a clean PowerShell 7 on Windows. */
export const ALIASES: Readonly<Record<string, string>> = {
  cd: 'Set-Location',
  chdir: 'Set-Location',
  sl: 'Set-Location',
  pwd: 'Get-Location',
  gl: 'Get-Location',
  ls: 'Get-ChildItem',
  dir: 'Get-ChildItem',
  gci: 'Get-ChildItem',
  cat: 'Get-Content',
  type: 'Get-Content',
  gc: 'Get-Content',
  sls: 'Select-String',
  cls: 'Clear-Host',
  clear: 'Clear-Host',
  echo: 'Write-Output',
  write: 'Write-Output',
  help: 'Get-Help',
  man: 'Get-Help',
  gcm: 'Get-Command',
  gal: 'Get-Alias',
  h: 'Get-History',
  history: 'Get-History',
  ghy: 'Get-History',
  ...FAMILY.aliases,
};

const ALIAS_DISPLAY: Readonly<Record<string, string>> = Object.fromEntries(Object.keys(ALIASES).map((a) => [a, a]));

const SOURCE_MODULE: Readonly<Record<string, string>> = {
  'Get-Location': 'Microsoft.PowerShell.Management',
  'Set-Location': 'Microsoft.PowerShell.Management',
  'Get-ChildItem': 'Microsoft.PowerShell.Management',
  'Get-Content': 'Microsoft.PowerShell.Management',
  'Select-String': 'Microsoft.PowerShell.Utility',
  'Write-Output': 'Microsoft.PowerShell.Utility',
  'Get-Alias': 'Microsoft.PowerShell.Utility',
  'Get-Command': 'Microsoft.PowerShell.Core',
  'Get-Help': 'Microsoft.PowerShell.Core',
  'Get-History': 'Microsoft.PowerShell.Core',
  'Clear-Host': 'Microsoft.PowerShell.Core',
  ...FAMILY.modules,
};

export const WINDOWS_PWSH_META: ProfileMeta = {
  id: 'windows-pwsh',
  os: 'Windows 11 23H2',
  shell: 'PowerShell',
  shellVersion: '7.4',
  terminalHost: 'Windows Terminal, plain text, no colour (PSStyle output rendering off)',
  lineEditor: 'PSReadLine 2.3, Windows edit mode, default bindings',
  locale: 'en-US',
  encoding: 'UTF-8',
  width: 80,
  height: 24,
  promptDefinition: 'default prompt function: "PS " + current path + "> "',
  home: 'C:\\Users\\user',
  caseRule: 'insensitive',
  pathStyle: 'windows',
  commands: metaList(CMDLETS),
  omitted: [
    'subexpressions, expressions in parentheses, arrays, hashtables, member access and language statements (reported as unsupported)',
    'ConciseView error output is one line; the real console colours it red',
    'tab completion, PSReadLine prediction and Ctrl-C handling (owned by the UI layer)',
    'other drives than C:, provider paths (HKLM:, Env:)',
  ],
};

export const windowsPwsh: ProfileDef = {
  meta: WINDOWS_PWSH_META,
  lex: PWSH_LEX,
  tildeExpansion: true,
  blankLineBeforePrompt: false,
  prompt: (cwd) => `PS ${cwd}> `,
  resolveCommand(name, args): ResolvedCommand | undefined {
    const lower = name.value.toLowerCase();
    const aliasTarget = ALIASES[lower];
    const key = aliasTarget ? aliasTarget.toLowerCase() : lower;
    const def = CMDLETS[key];
    if (!def) return undefined;
    return { def, args, canonicalName: def.meta.name };
  },
  unknownCommand(name: string, run: Run) {
    run.err(
      `${name}: The term '${name}' is not recognized as a name of a cmdlet, function, script file, or executable program.\n` +
        'Check the spelling of the name, or if a path was included, verify that the path is correct and try again.\n',
    );
    run.error('command-not-found', `${name}: not recognized`);
    run.status = 1;
  },
};

export const PWSH_CMDLET_META: readonly CommandMeta[] = metaList(CMDLETS);
