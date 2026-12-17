import { describe, expect, it } from 'vitest';
import { BASH_LEX, CMD_LEX, PWSH_LEX, ZSH_LEX, expandPercentVars, parseLine, tokenize } from './parser.ts';

function words(line: string, rules = BASH_LEX): string[] {
  const parsed = parseLine(line, rules);
  if (parsed.kind !== 'command') throw new Error(`expected a command, got ${parsed.kind}`);
  return [parsed.command.name.value, ...parsed.command.args.map((a) => a.value)];
}

describe('parser · words, quotes and spans', () => {
  it('splits on extra whitespace and records source spans', () => {
    const parsed = parseLine('  cd    Documents  ', BASH_LEX);
    expect(parsed.kind).toBe('command');
    if (parsed.kind !== 'command') return;
    expect(parsed.command.name).toMatchObject({ value: 'cd', raw: 'cd', span: { start: 2, end: 4 }, quoted: false });
    expect(parsed.command.args[0]).toMatchObject({ value: 'Documents', span: { start: 8, end: 17 } });
  });

  it('removes single and double quotes in bash/zsh and keeps spaces inside', () => {
    expect(words("cd 'My notes'")).toEqual(['cd', 'My notes']);
    expect(words('cd "My notes"', ZSH_LEX)).toEqual(['cd', 'My notes']);
    expect(words("grep -n 'ERROR' app.log")).toEqual(['grep', '-n', 'ERROR', 'app.log']);
    expect(words('cd My" "notes')).toEqual(['cd', 'My notes']);
    const parsed = parseLine("cd 'My notes'", BASH_LEX);
    if (parsed.kind === 'command') expect(parsed.command.args[0]).toMatchObject({ quoted: true, raw: "'My notes'", span: { start: 3, end: 13 } });
  });

  it('handles backslash escapes for spaces in bash/zsh', () => {
    expect(words('cd My\\ notes')).toEqual(['cd', 'My notes']);
    expect(words('cd My\\ notes', ZSH_LEX)).toEqual(['cd', 'My notes']);
    expect(words('echo "a\\"b"')).toEqual(['echo', 'a"b']);
  });

  it('flags an unquoted leading ~ for tilde expansion', () => {
    const parsed = parseLine('cd ~/Documents', BASH_LEX);
    if (parsed.kind === 'command') expect(parsed.command.args[0]?.tilde).toBe(true);
    const quoted = parseLine("cd '~/Documents'", BASH_LEX);
    if (quoted.kind === 'command') expect(quoted.command.args[0]?.tilde).toBe(false);
  });

  it('cmd.exe knows only double quotes and tolerates an unclosed one', () => {
    expect(words('cd "My notes"', CMD_LEX)).toEqual(['cd', 'My notes']);
    expect(words("cd 'My notes'", CMD_LEX)).toEqual(['cd', "'My", "notes'"]);
    expect(words('cd "My notes', CMD_LEX)).toEqual(['cd', 'My notes']);
  });

  it('PowerShell accepts single and double quotes and the backtick escape', () => {
    expect(words("Set-Location 'My notes'", PWSH_LEX)).toEqual(['Set-Location', 'My notes']);
    expect(words('Set-Location "My notes"', PWSH_LEX)).toEqual(['Set-Location', 'My notes']);
    expect(words('Set-Location My` notes', PWSH_LEX)).toEqual(['Set-Location', 'My notes']);
  });

  it('reports an unclosed quote as an unsupported continuation, not as fake shell output', () => {
    for (const rules of [BASH_LEX, ZSH_LEX, PWSH_LEX]) {
      const parsed = parseLine("cd 'My notes", rules);
      expect(parsed.kind).toBe('unsupported');
      if (parsed.kind === 'unsupported') {
        expect(parsed.reason).toMatch(/Unclosed quote/);
        expect(parsed.span).toEqual({ start: 3, end: 12 });
      }
    }
  });

  it('returns empty for blank lines', () => {
    expect(parseLine('', BASH_LEX)).toEqual({ kind: 'empty' });
    expect(parseLine('   \t ', CMD_LEX)).toEqual({ kind: 'empty' });
  });
});

describe('parser · coverage boundary', () => {
  it('parses pipes, redirections, chaining, background and assignments into a command list', () => {
    const list = (line: string, lex = BASH_LEX) => {
      const parsed = parseLine(line, lex);
      expect(parsed.kind, line).toBe('list');
      if (parsed.kind !== 'list') throw new Error(line);
      return parsed.list;
    };
    expect(list('ls | grep a').items[0]?.pipeline.commands.map((c) => c.name?.value)).toEqual(['ls', 'grep']);
    const redir = list('echo hi > out.txt 2>> err.log 2>&1').items[0]?.pipeline.commands[0];
    expect(redir?.redirects.map((r) => [r.fd, r.op, r.target?.value ?? r.dupFd])).toEqual([
      [1, '>', 'out.txt'],
      [2, '>>', 'err.log'],
      [2, '>&', 1],
    ]);
    expect(list('cat < in.txt').items[0]?.pipeline.commands[0]?.redirects[0]).toMatchObject({ fd: 0, op: '<' });
    expect(list('ls &> all.txt').items[0]?.pipeline.commands[0]?.redirects[0]).toMatchObject({ fd: 'all', op: '&>' });
    expect(list('cd .. && ls || pwd; echo x &').items.map((i) => i.op)).toEqual(['&&', '||', ';', '&']);
    const asg = list('LANG=C sort f').items[0]?.pipeline.commands[0];
    expect(asg?.assignments.map((a) => [a.name, a.value?.value])).toEqual([['LANG', 'C']]);
    expect(asg?.name?.value).toBe('sort');
    expect(list('X=1').items[0]?.pipeline.commands[0]?.name).toBeUndefined();
    const vars = parseLine('echo "$HOME" \'$HOME\' ${USER}', BASH_LEX);
    expect(vars.kind).toBe('command');
    if (vars.kind === 'command') {
      expect(vars.command.args[0]?.parts).toEqual([{ kind: 'var', name: 'HOME', quote: 'double', raw: '$HOME' }]);
      expect(vars.command.args[1]?.parts).toBeUndefined();
      expect(vars.command.args[1]?.value).toBe('$HOME');
      expect(vars.command.args[2]?.parts?.[0]).toMatchObject({ kind: 'var', name: 'USER' });
    }
    // cmd: `&` sequences, `;` is plain text; PowerShell `*>` and `2>$null`.
    expect(list('cd .. & dir', CMD_LEX).items.map((i) => i.op)).toEqual(['&', null]);
    expect(list('Get-ChildItem *> all.txt', PWSH_LEX).items[0]?.pipeline.commands[0]?.redirects[0]).toMatchObject({ fd: 'all' });
    expect(list('Get-Item x 2>$null', PWSH_LEX).items[0]?.pipeline.commands[0]?.redirects[0]).toMatchObject({ fd: 2, op: '>' });
  });

  it('reports constructs outside the grammar as unsupported with a span', () => {
    const cases: [string, RegExp, number][] = [
      ['echo $(pwd)', /Command substitution/, 5],
      ['echo `pwd`', /Command substitution/, 5],
      ['echo $((i++))', /arithmetic \(i\+\+\) is not simulated/, 5],
      ['cat <<EOF', /Here-documents/, 4],
      ['diff <(ls a) <(ls b)', /Process substitution/, 5],
      ['(cd /tmp; ls)', /Subshells/, 0],
      ['echo ${HOME:-x}', /Parameter expansion/, 5],
      ['for f in *; do echo $f; done', /control structures/, 0],
      ['ls \\', /trailing backslash/, 3],
    ];
    for (const [line, reason, start] of cases) {
      const parsed = parseLine(line, BASH_LEX);
      expect(parsed.kind, line).toBe('unsupported');
      if (parsed.kind === 'unsupported') {
        expect(parsed.reason, line).toMatch(reason);
        expect(parsed.span.start, line).toBe(start);
      }
    }
    expect(parseLine('echo $(Get-Location)', PWSH_LEX)).toMatchObject({ kind: 'unsupported' });
    expect(parseLine('@(1,2)', PWSH_LEX)).toMatchObject({ kind: 'unsupported' });
    expect(parseLine('if exist x echo y', CMD_LEX)).toMatchObject({ kind: 'unsupported' });
    const pwshIn = parseLine('Get-Content < in.txt', PWSH_LEX);
    expect(pwshIn.kind).toBe('syntax-error');
    if (pwshIn.kind === 'syntax-error') expect(pwshIn.message).toMatch(/The '<' operator is reserved for future use/);
  });

  it('cmd.exe expands %NAME% over the whole line before parsing; undefined names stay literal', () => {
    const env: Record<string, string> = { USERPROFILE: 'C:\\Users\\user' };
    const out = expandPercentVars('echo %USERPROFILE% %NOPE% 50%', (n) => env[n.toUpperCase()]);
    expect(out).toEqual({ line: 'echo C:\\Users\\user %NOPE% 50%', expanded: [{ name: 'USERPROFILE', value: 'C:\\Users\\user' }] });
    expect(expandPercentVars('echo %PATH:~0,5%', () => 'x')).toMatchObject({ unsupported: expect.stringMatching(/Substring/) });
  });

  it('quoted metacharacters are plain text', () => {
    expect(words("grep '^ERROR.*disque$' app.log")).toEqual(['grep', '^ERROR.*disque$', 'app.log']);
    expect(words("grep '[Ee]rror' app.log")).toEqual(['grep', '[Ee]rror', 'app.log']);
    expect(words('echo "a | b"')).toEqual(['echo', 'a | b']);
    expect(words('echo "$5 bill"', CMD_LEX)).toEqual(['echo', '$5 bill']);
  });

  it('distinguishes genuine shell syntax errors from unsupported syntax', () => {
    const bash = parseLine('| ls', BASH_LEX);
    expect(bash).toMatchObject({ kind: 'syntax-error', message: "bash: syntax error near unexpected token `|'\n" });
    const zsh = parseLine(')', ZSH_LEX);
    expect(zsh).toMatchObject({ kind: 'syntax-error', message: "zsh: parse error near `)'\n" });
    const cmd = parseLine('| dir', CMD_LEX);
    expect(cmd).toMatchObject({ kind: 'syntax-error', message: '| was unexpected at this time.\n' });
    const pwsh = parseLine('| Get-ChildItem', PWSH_LEX);
    expect(pwsh.kind).toBe('syntax-error');
    if (pwsh.kind === 'syntax-error') expect(pwsh.message).toMatch(/An empty pipe element is not allowed/);
  });

  it('tokenize keeps operator tokens with spans', () => {
    const lexed = tokenize('ls -1 | wc -l', BASH_LEX);
    expect(lexed.kind).toBe('tokens');
    if (lexed.kind === 'tokens') {
      expect(lexed.tokens.map((t) => (t.kind === 'op' ? `op:${t.op}` : t.kind === 'redir' ? `redir:${t.text}` : t.value))).toEqual(['ls', '-1', 'op:|', 'wc', '-l']);
      expect(lexed.tokens[2]?.span).toEqual({ start: 6, end: 7 });
    }
  });
});
