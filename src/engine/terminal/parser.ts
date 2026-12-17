/**
 * Tokeniser and parser for the supported grammar, per dialect (bash, zsh, PowerShell 7, cmd.exe).
 *
 *   line      := list? comment?
 *   list      := pipeline (listop pipeline)* listop?
 *   listop    := '&&' | '||' | ';' | '&'          (cmd: '&' sequences; PowerShell 7: '&' at the end = job)
 *   pipeline  := command ('|' command)*
 *   command   := assignment* word* (redirect | word)*
 *   redirect  := fd? ('>' | '>>' | '<') word | fd '>&' fd | '&>' word | '&>>' word | '*>' word (pwsh)
 *   word      := (bare | squote | dquote | escape | variable)+
 *
 * Words keep their structure (`WordToken.parts`: literal text with its quoting, variable references) so
 * that expansion happens at execution time against the live environment (`expand.ts`). cmd.exe's
 * `%NAME%` is expanded over the whole line before parsing, as cmd does (`expandPercentVars`).
 *
 * Honest boundary — reported as `unsupported` with the span and a precise reason, never executed:
 * command substitution `$( )` and backticks, arithmetic `$(( ))`, parameter-expansion operators
 * `${NAME:-x}`, here-documents `<<` and here-strings `<<<`, process substitution `<( )`, subshells and
 * grouping `( )` `{ }`, control structures typed on the command line, function definitions, line
 * continuation, PowerShell subexpressions `$( )`, expressions in parentheses, member access `$x.Name`,
 * arrays `@( )`, hashtables `@{ }`, the call operator `& cmd`.
 * A line the real shell would reject is a `syntax-error` carrying the shell's own message.
 */
import { arithTokens } from './arith.ts';
import type {
  Assignment,
  CommandAst,
  CommandList,
  LexRules,
  ListItem,
  ListOp,
  OpToken,
  ParseResult,
  Pipeline,
  Redirect,
  RedirectOp,
  SimpleCommand,
  Span,
  WordPart,
  WordToken,
} from './types.ts';

export const POSIX_LEX: Readonly<Omit<LexRules, 'shellName'>> = {
  singleQuotes: true,
  doubleQuotes: true,
  escapeChar: '\\',
  tilde: true,
  variableSyntax: 'dollar',
  globChars: '*?[',
  unclosedQuote: 'continuation',
};

export const BASH_LEX: LexRules = { ...POSIX_LEX, shellName: 'bash' };
export const ZSH_LEX: LexRules = { ...POSIX_LEX, shellName: 'zsh' };

export const CMD_LEX: LexRules = {
  singleQuotes: false,
  doubleQuotes: true,
  escapeChar: '^',
  tilde: false,
  variableSyntax: 'percent',
  globChars: '',
  unclosedQuote: 'tolerate',
  shellName: 'cmd',
};

export const PWSH_LEX: LexRules = {
  singleQuotes: true,
  doubleQuotes: true,
  escapeChar: '`',
  tilde: true,
  variableSyntax: 'dollar',
  globChars: '',
  unclosedQuote: 'continuation',
  shellName: 'pwsh',
};

/** A redirection operator as lexed (its target word is attached by the parser). */
export interface RedirToken {
  readonly kind: 'redir';
  readonly fd: number | 'all';
  readonly op: RedirectOp;
  readonly dupFd?: number;
  readonly text: string;
  readonly span: Span;
}

export type LexToken = WordToken | OpToken | RedirToken;

export type TokenizeResult =
  | { readonly kind: 'tokens'; readonly tokens: readonly LexToken[] }
  | { readonly kind: 'unsupported'; readonly reason: string; readonly span: Span }
  | { readonly kind: 'syntax-error'; readonly message: string; readonly span: Span };

class Unsupported {
  constructor(
    readonly reason: string,
    readonly span: Span,
  ) {}
}

class SyntaxError_ {
  constructor(
    readonly message: string,
    readonly span: Span,
  ) {}
}

function isSpace(ch: string): boolean {
  return ch === ' ' || ch === '\t';
}

const isPosix = (r: LexRules) => r.shellName === 'bash' || r.shellName === 'zsh';

/** PowerShell `ParserError` in the ConciseView layout. */
export function pwshParserError(line: string, at: number, message: string): string {
  const caret = `${' '.repeat(Math.max(0, at))}~`;
  return `ParserError: \nLine |\n   1 |  ${line}\n     |  ${caret}\n     | ${message}\n`;
}

/** Message for an operator the shell rejects at this place. */
export function unexpectedToken(rules: LexRules, op: string, line = ''): string {
  switch (rules.shellName) {
    case 'bash':
      return `bash: syntax error near unexpected token \`${op}'\n`;
    case 'zsh':
      return `zsh: parse error near \`${op === 'newline' ? '\\n' : op}'\n`;
    case 'cmd':
      return op === 'newline' ? 'The syntax of the command is incorrect.\n' : `${op} was unexpected at this time.\n`;
    case 'pwsh':
      if (op === '|') return 'ParserError: \nLine |\n   1 |  |\n     |  ~\n     | An empty pipe element is not allowed.\n';
      if (op === 'newline') return pwshParserError(line, line.length, 'Missing file specification after redirection operator.');
      return `ParserError: \nLine |\n   1 |  ${op}\n     |  ~\n     | Unexpected token '${op}' in expression or statement.\n`;
  }
}

/** Operator recognised at position `i` (outside a word), with its kind. */
function operatorAt(line: string, i: number, rules: LexRules, atWordStart: boolean): { text: string; redir?: Omit<RedirToken, 'kind' | 'span' | 'text'> } | undefined {
  const rest = line.slice(i);
  const sh = rules.shellName;
  if (isPosix(rules)) {
    if (rest.startsWith('<<')) throw new Unsupported(rest.startsWith('<<<') ? 'Here-strings (<<<) are not simulated.' : 'Here-documents (<<) are not simulated: they need several lines of input.', { start: i, end: i + 3 });
    if (rest.startsWith('<(') || rest.startsWith('>(')) throw new Unsupported('Process substitution <( ) / >( ) is not simulated.', { start: i, end: i + 2 });
    if (rest.startsWith('&>>')) return { text: '&>>', redir: { fd: 'all', op: '&>>' } };
    if (rest.startsWith('&>')) return { text: '&>', redir: { fd: 'all', op: '&>' } };
    if (rest.startsWith('|&')) throw new Unsupported('|& (pipe stdout and stderr) is not simulated; write 2>&1 | instead.', { start: i, end: i + 2 });
    if (rest.startsWith(';;')) throw new Unsupported('case … ;; is not simulated on the command line.', { start: i, end: i + 2 });
  }
  if (sh === 'pwsh') {
    if (rest.startsWith('*>>')) return { text: '*>>', redir: { fd: 'all', op: '&>>' } };
    if (rest.startsWith('*>&1')) return { text: '*>&1', redir: { fd: 'all', op: '>&', dupFd: 1 } };
    if (rest.startsWith('*>')) return { text: '*>', redir: { fd: 'all', op: '&>' } };
    if (rest.startsWith('<')) throw new SyntaxError_(pwshParserError(line, i, "The '<' operator is reserved for future use."), { start: i, end: i + 1 });
  }
  if (atWordStart) {
    const fdMatch = /^(\d)(>>|>&(\d)|>|<)/.exec(rest);
    if (fdMatch && (sh !== 'cmd' || /^[12]$/.test(fdMatch[1] ?? ''))) {
      const fd = Number(fdMatch[1]);
      const text = fdMatch[0];
      if (fdMatch[3] !== undefined) return { text, redir: { fd, op: '>&', dupFd: Number(fdMatch[3]) } };
      const op = (fdMatch[2] ?? '>') as RedirectOp;
      return { text, redir: { fd, op } };
    }
  }
  if (rest.startsWith('>&') && /^>&\d/.test(rest) && sh !== 'pwsh') return { text: rest.slice(0, 3), redir: { fd: 1, op: '>&', dupFd: Number(rest[2]) } };
  if (rest.startsWith('>>')) return { text: '>>', redir: { fd: 1, op: '>>' } };
  if (rest.startsWith('>|') && isPosix(rules)) return { text: '>|', redir: { fd: 1, op: '>' } };
  if (rest.startsWith('>')) return { text: '>', redir: { fd: 1, op: '>' } };
  if (rest.startsWith('<')) return { text: '<', redir: { fd: 0, op: '<' } };
  for (const op of ['&&', '||', '|', ';', '&', '(', ')'] as const) {
    if (!rest.startsWith(op)) continue;
    if (op === ';' && sh === 'cmd') return undefined; // `;` is an ordinary character in cmd.exe
    // cmd.exe: parentheses only group at the start of a command (`echo (hi)` prints them); checked by the parser.
    if ((op === '(' || op === ')') && sh === 'cmd') return undefined;
    return { text: op };
  }
  return undefined;
}

interface WordBuilder {
  parts: WordPart[];
  value: string;
  quoted: boolean;
  textBuf: string;
  textQuote: 'none' | 'single' | 'double';
}

function flush(b: WordBuilder): void {
  if (b.textBuf !== '') {
    const last = b.parts[b.parts.length - 1];
    if (last && last.kind === 'text' && last.quote === b.textQuote) b.parts[b.parts.length - 1] = { ...last, text: last.text + b.textBuf };
    else b.parts.push({ kind: 'text', text: b.textBuf, quote: b.textQuote });
  }
  b.textBuf = '';
}

function addText(b: WordBuilder, text: string, quote: 'none' | 'single' | 'double'): void {
  if (text === '') return;
  if (quote !== b.textQuote) flush(b);
  b.textQuote = quote;
  b.textBuf += text;
  b.value += text;
}

/**
 * Read a variable reference starting at `line[i] === '$'`. Returns the part and the index after it,
 * or undefined when the `$` is literal. Throws `Unsupported` for constructs out of coverage.
 */
function readVariable(line: string, i: number, rules: LexRules, quote: 'none' | 'double'): { part: WordPart; end: number } | undefined {
  const next = line[i + 1] ?? '';
  const pwsh = rules.shellName === 'pwsh';
  if (next === '(') {
    if (!pwsh && line[i + 2] === '(') {
      // $(( expression )): kept as a variable-like part, evaluated at expansion time (arith.ts).
      let depth = 0;
      let close = -1;
      for (let k = i + 3; k < line.length; k += 1) {
        const c = line[k];
        if (c === '(') depth += 1;
        else if (c === ')') {
          if (depth === 0) {
            if (line[k + 1] === ')') close = k;
            break;
          }
          depth -= 1;
        }
      }
      if (close === -1) throw new Unsupported('Unclosed $(( — the shell would wait for more input. Close it with )).', { start: i, end: line.length });
      const expr = line.slice(i + 3, close);
      if (!arithTokens(expr)) {
        throw new Unsupported(`This arithmetic (${expr.trim()}) is not simulated: numbers, variables, + - * / % **, comparisons and parentheses are; ++, += and = are not.`, { start: i, end: close + 2 });
      }
      return { part: { kind: 'var', name: `((${expr}))`, quote, raw: line.slice(i, close + 2) }, end: close + 2 };
    }
    throw new Unsupported(pwsh ? 'Subexpressions $( ) are not simulated. Run the inner command on its own line first.' : 'Command substitution $( ) is not simulated. Run the inner command on its own line first.', { start: i, end: Math.min(line.length, i + 2) });
  }
  if (next === '{') {
    const close = line.indexOf('}', i + 2);
    if (close === -1) throw new Unsupported('Unclosed ${ — the shell would wait for more input. Close the brace.', { start: i, end: line.length });
    const inner = line.slice(i + 2, close);
    const raw = line.slice(i, close + 1);
    if (pwsh ? /^(?:env:)?[A-Za-z_][\w:]*$/.test(inner) : /^(?:[A-Za-z_]\w*|[?#$!@*0-9-])$/.test(inner)) {
      return { part: { kind: 'var', name: inner, quote, raw }, end: close + 1 };
    }
    throw new Unsupported(`Parameter expansion operators such as ${raw} are not simulated; plain \${NAME} is.`, { start: i, end: close + 1 });
  }
  if (!pwsh && (next === "'" || next === '"') && quote === 'none') {
    throw new Unsupported(next === "'" ? "ANSI-C quoting $'…' is not simulated." : 'Locale quoting $"…" is not simulated.', { start: i, end: i + 2 });
  }
  if (pwsh) {
    const m = /^\$((?:env|global|script|local|private):[A-Za-z_][\w]*|[A-Za-z_]\w*|[?$^_])/.exec(line.slice(i));
    if (!m) return undefined;
    const end = i + m[0].length;
    if (quote === 'none' && line[end] === '.' && /[A-Za-z]/.test(line[end + 1] ?? '')) {
      throw new Unsupported(`Member access on a variable (${line.slice(i, end + 1)}…) is not simulated; use the variable alone.`, { start: i, end: end + 1 });
    }
    if (quote === 'none' && line[end] === '[') throw new Unsupported('Indexing a variable ($x[0]) is not simulated.', { start: i, end: end + 1 });
    return { part: { kind: 'var', name: m[1] ?? '', quote, raw: m[0] }, end };
  }
  const m = /^\$([A-Za-z_]\w*|[?#$!@*0-9-])/.exec(line.slice(i));
  if (!m) return undefined;
  return { part: { kind: 'var', name: m[1] ?? '', quote, raw: m[0] }, end: i + m[0].length };
}

function unclosedQuote(rules: LexRules, quote: string, span: Span): Unsupported {
  const prompt = rules.shellName === 'pwsh' ? '>>' : rules.shellName === 'zsh' ? (quote === "'" ? 'quote>' : 'dquote>') : '>';
  return new Unsupported(
    `Unclosed quote ${quote}: ${rules.shellName} would show a continuation prompt (${prompt}) and wait for the ` +
      'closing quote. Multi-line input is not simulated; close the quote and press Enter again.',
    span,
  );
}

/** Read one word starting at `start`. Returns the token and the index after it. */
function readWord(line: string, start: number, rules: LexRules): { token: WordToken; end: number } {
  const n = line.length;
  const b: WordBuilder = { parts: [], value: '', quoted: false, textBuf: '', textQuote: 'none' };
  let i = start;
  let tilde = false;
  let first = true;
  const pwsh = rules.shellName === 'pwsh';
  const posix = isPosix(rules);
  // PowerShell script block: a balanced { … } is one word.
  if (pwsh && line[i] === '{') {
    let depth = 0;
    let j = i;
    for (; j < n; j += 1) {
      if (line[j] === '{') depth += 1;
      else if (line[j] === '}') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    if (depth !== 0) throw new Unsupported('Unclosed script block {: PowerShell would wait for the closing brace.', { start: i, end: n });
    const raw = line.slice(i, j + 1);
    return { token: { kind: 'word', value: line.slice(i + 1, j).trim(), raw, span: { start: i, end: j + 1 }, quoted: true, tilde: false, scriptBlock: true }, end: j + 1 };
  }
  while (i < n) {
    const c = line[i] ?? '';
    if (isSpace(c)) break;
    if (operatorAt(line, i, rules, false)) break;
    if (c === "'" && rules.singleQuotes) {
      let j = i + 1;
      let text = '';
      let closed = false;
      while (j < n) {
        if (line[j] === "'") {
          if (pwsh && line[j + 1] === "'") {
            text += "'";
            j += 2;
            continue;
          }
          closed = true;
          break;
        }
        text += line[j];
        j += 1;
      }
      if (!closed) throw unclosedQuote(rules, "'", { start: i, end: n });
      addText(b, text, 'single');
      if (text === '') flush(b);
      b.quoted = true;
      i = j + 1;
      first = false;
      continue;
    }
    if (c === '"' && rules.doubleQuotes) {
      let j = i + 1;
      let closed = false;
      b.quoted = true;
      while (j < n) {
        const d = line[j] ?? '';
        if (d === '"') {
          if (pwsh && line[j + 1] === '"') {
            addText(b, '"', 'double');
            j += 2;
            continue;
          }
          closed = true;
          break;
        }
        if (rules.escapeChar && d === rules.escapeChar && j + 1 < n && rules.shellName !== 'cmd') {
          const next = line[j + 1] ?? '';
          if (rules.escapeChar === '\\' && !'"\\$`'.includes(next)) {
            addText(b, d, 'double');
            j += 1;
            continue;
          }
          const mapped = pwsh ? ({ n: '\n', t: '\t', '0': '\0', a: '\u0007' } as Record<string, string>)[next] ?? next : next;
          addText(b, mapped, 'single');
          j += 2;
          continue;
        }
        if (d === '$' && rules.variableSyntax === 'dollar') {
          const v = readVariable(line, j, rules, 'double');
          if (v) {
            flush(b);
            b.parts.push(v.part);
            b.value += v.part.kind === 'var' ? v.part.raw : '';
            j = v.end;
            continue;
          }
        }
        if (d === '`' && posix) throw new Unsupported('Command substitution with backticks is not simulated.', { start: j, end: j + 1 });
        addText(b, d, 'double');
        j += 1;
      }
      if (!closed) {
        if (rules.unclosedQuote === 'tolerate') {
          // cmd.exe: an unmatched quote runs to the end of the line.
          i = n;
          break;
        }
        throw unclosedQuote(rules, '"', { start: i, end: n });
      }
      if (b.textBuf === '' && b.parts.length === 0) b.parts.push({ kind: 'text', text: '', quote: 'double' });
      i = j + 1;
      first = false;
      continue;
    }
    if (rules.escapeChar && c === rules.escapeChar) {
      if (i + 1 >= n) {
        if (posix) throw new Unsupported('A trailing backslash continues the line: multi-line input is not simulated.', { start: i, end: n });
        if (rules.shellName === 'cmd') throw new Unsupported('A trailing ^ continues the line in cmd.exe: multi-line input is not simulated.', { start: i, end: n });
        throw new Unsupported('A trailing backtick continues the line in PowerShell: multi-line input is not simulated.', { start: i, end: n });
      }
      addText(b, line[i + 1] ?? '', 'single');
      i += 2;
      first = false;
      continue;
    }
    if (first && c === '~' && rules.tilde) {
      const next = line[i + 1];
      const sep = pwsh ? '/\\' : '/';
      if (next === undefined || isSpace(next) || sep.includes(next)) tilde = true;
    }
    if (c === '$' && rules.variableSyntax === 'dollar') {
      const v = readVariable(line, i, rules, 'none');
      if (v) {
        flush(b);
        b.parts.push(v.part);
        b.value += v.part.kind === 'var' ? v.part.raw : '';
        i = v.end;
        first = false;
        continue;
      }
    }
    if (c === '`' && posix) throw new Unsupported('Command substitution with backticks is not simulated.', { start: i, end: i + 1 });
    if (pwsh && c === '@' && first && (line[i + 1] === '(' || line[i + 1] === '{')) {
      throw new Unsupported(line[i + 1] === '(' ? 'Array subexpressions @( ) are not simulated.' : 'Hashtables @{ } are not simulated.', { start: i, end: i + 2 });
    }
    if (pwsh && c === '{') throw new Unsupported('Script blocks inside a word are not simulated.', { start: i, end: i + 1 });
    if (pwsh && first && c === '-' && line.startsWith('--%', i)) throw new Unsupported('The stop-parsing token --% is not simulated.', { start: i, end: i + 3 });
    addText(b, c, 'none');
    i += 1;
    first = false;
  }
  flush(b);
  const raw = line.slice(start, i);
  const hasStructure = b.parts.some((p) => p.kind === 'var') || (isPosix(rules) && b.parts.some((p) => p.kind === 'text' && p.quote === 'none' && /[*?[{]/.test(p.text)));
  const token: WordToken = {
    kind: 'word',
    value: b.parts.map((p) => (p.kind === 'text' ? p.text : p.raw)).join(''),
    raw,
    span: { start, end: i },
    quoted: b.quoted,
    tilde,
    ...(hasStructure || b.parts.length > 1 ? { parts: b.parts } : {}),
  };
  return { token, end: i };
}

/** Split a line into word, operator and redirection tokens following the profile's rules. */
export function tokenize(line: string, rules: LexRules): TokenizeResult {
  try {
    return { kind: 'tokens', tokens: lex(line, rules) };
  } catch (e) {
    if (e instanceof Unsupported) return { kind: 'unsupported', reason: e.reason, span: e.span };
    if (e instanceof SyntaxError_) return { kind: 'syntax-error', message: e.message, span: e.span };
    throw e;
  }
}

function lex(line: string, rules: LexRules): LexToken[] {
  const tokens: LexToken[] = [];
  let i = 0;
  const n = line.length;
  while (i < n) {
    const ch = line[i] ?? '';
    if (isSpace(ch)) {
      i += 1;
      continue;
    }
    // Comments: bash and PowerShell (zsh needs INTERACTIVE_COMMENTS, off by default; cmd has none).
    if (ch === '#' && (rules.shellName === 'bash' || rules.shellName === 'pwsh')) break;
    const op = operatorAt(line, i, rules, true);
    if (op) {
      const span = { start: i, end: i + op.text.length };
      if (op.redir) tokens.push({ kind: 'redir', ...op.redir, text: op.text, span });
      else tokens.push({ kind: 'op', op: op.text, span });
      i += op.text.length;
      continue;
    }
    const { token, end } = readWord(line, i, rules);
    tokens.push(token);
    i = end;
  }
  return tokens;
}

const CONTROL_WORDS = new Set(['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'until', 'do', 'done', 'case', 'esac', 'select', 'function', '[[', ']]']);
const PWSH_CONTROL = new Set(['if', 'else', 'elseif', 'foreach', 'for', 'while', 'do', 'switch', 'function', 'filter', 'try', 'catch', 'finally', 'param', 'begin', 'process', 'end', 'class', 'trap']);
const CMD_CONTROL = new Set(['if', 'for', 'goto', 'call', 'setlocal', 'endlocal', 'shift']);

function assignmentOf(token: WordToken, rules: LexRules): { name: string; value: WordToken } | undefined {
  if (!isPosix(rules)) return undefined;
  const firstPart = token.parts?.[0];
  const text = firstPart ? (firstPart.kind === 'text' && firstPart.quote === 'none' ? firstPart.text : '') : token.quoted ? '' : token.value;
  const m = /^([A-Za-z_]\w*)=/.exec(text);
  if (!m) return undefined;
  const name = m[1] ?? '';
  const restText = text.slice(m[0].length);
  const restParts: WordPart[] = token.parts ? [...(restText !== '' ? [{ kind: 'text' as const, text: restText, quote: 'none' as const }] : []), ...token.parts.slice(1)] : restText !== '' ? [{ kind: 'text', text: restText, quote: 'none' }] : [];
  const offset = token.span.start + m[0].length;
  const value: WordToken = {
    kind: 'word',
    value: restParts.map((p) => (p.kind === 'text' ? p.text : p.raw)).join(''),
    raw: token.raw.slice(m[0].length),
    span: { start: offset, end: token.span.end },
    quoted: token.quoted,
    tilde: restText.startsWith('~'),
    ...(restParts.length > 0 ? { parts: restParts } : {}),
  };
  return { name, value };
}

interface CommandBuilder {
  words: WordToken[];
  redirects: Redirect[];
  assignments: Assignment[];
  start: number;
  end: number;
}

function emptyBuilder(at: number): CommandBuilder {
  return { words: [], redirects: [], assignments: [], start: at, end: at };
}

function finishCommand(b: CommandBuilder, line: string, rules: LexRules): SimpleCommand {
  const [name, ...args] = b.words;
  // argText: raw text after the name, with redirections cut out (cmd.exe keeps spaces, e.g. `echo hi > f`).
  let argText = '';
  if (name) {
    let cursor = name.span.end;
    const cuts = [...b.redirects].sort((x, y) => x.span.start - y.span.start);
    for (const r of cuts) {
      if (r.span.start < cursor) continue;
      argText += line.slice(cursor, r.span.start);
      cursor = r.target ? r.target.span.end : r.span.end;
    }
    argText += line.slice(cursor, b.end);
  }
  void rules;
  return {
    assignments: b.assignments,
    ...(name ? { name } : {}),
    args,
    redirects: b.redirects,
    raw: line.slice(b.start, b.end).trim(),
    argText,
    span: { start: b.start, end: b.end },
  };
}

/** Parse a submitted line into a command list or a diagnostic. */
export function parseScript(line: string, rules: LexRules): { kind: 'empty' } | { kind: 'list'; list: CommandList } | Extract<ParseResult, { kind: 'syntax-error' | 'unsupported' }> {
  const lexed = tokenize(line, rules);
  if (lexed.kind !== 'tokens') return lexed;
  const tokens = lexed.tokens;
  if (tokens.length === 0) return { kind: 'empty' };
  const items: ListItem[] = [];
  let pipeline: SimpleCommand[] = [];
  let pipelineStart = tokens[0]?.span.start ?? 0;
  let cmd = emptyBuilder(pipelineStart);
  let pendingRedirect: RedirToken | null = null;
  let lastOp: OpToken | null = null;
  const pwsh = rules.shellName === 'pwsh';

  const cmdEmpty = () => cmd.words.length === 0 && cmd.redirects.length === 0 && cmd.assignments.length === 0;
  const syntax = (op: string, span: Span) => ({ kind: 'syntax-error' as const, message: unexpectedToken(rules, op, line), span });

  for (let t = 0; t < tokens.length; t += 1) {
    const tok = tokens[t]!;
    if (pendingRedirect && tok.kind !== 'word') {
      return syntax(tok.kind === 'op' ? tok.op : tok.text, tok.span);
    }
    if (tok.kind === 'word') {
      if (pendingRedirect) {
        const r = pendingRedirect;
        cmd.redirects.push({ fd: r.fd, op: r.op, target: tok, text: r.text, span: { start: r.span.start, end: tok.span.end } });
        cmd.end = tok.span.end;
        pendingRedirect = null;
        continue;
      }
      if (cmd.words.length === 0) {
        // Prefix assignments (POSIX) before the command name.
        const asg = assignmentOf(tok, rules);
        if (asg) {
          const nextTok = tokens[t + 1];
          if (nextTok?.kind === 'op' && nextTok.op === '(' && nextTok.span.start === tok.span.end) {
            return { kind: 'unsupported', reason: 'Array assignment NAME=( … ) is not simulated.', span: { start: tok.span.start, end: nextTok.span.end } };
          }
          cmd.assignments.push({ name: asg.name, value: asg.value, span: tok.span });
          cmd.end = tok.span.end;
          continue;
        }
        const lower = tok.value.toLowerCase();
        if (!tok.quoted && isPosix(rules) && (CONTROL_WORDS.has(tok.value) || tok.value === '{' || tok.value === '}')) {
          return {
            kind: 'unsupported',
            reason: tok.value === '{' || tok.value === '}' ? 'Command grouping { …; } is not simulated.' : `Shell control structures (${tok.value} …) typed on the command line are not simulated.`,
            span: tok.span,
          };
        }
        if (!tok.quoted && pwsh && PWSH_CONTROL.has(lower) && !tok.parts) {
          const reason =
            lower === 'param' || lower.startsWith('param(')
              ? 'A param( … ) block declares the parameters of a script: it is simulated as the first line of a .ps1 file (write one with notepad NAME.ps1, then run .\\NAME.ps1 -Param value), not typed alone at the prompt.'
              : `PowerShell language statements (${tok.value} …) are not simulated on the command line.`;
          return { kind: 'unsupported', reason, span: tok.span };
        }
        if (!tok.quoted && rules.shellName === 'cmd' && tok.value.startsWith('(')) {
          return { kind: 'unsupported', reason: 'Grouping with ( … ) is not simulated in cmd.exe.', span: tok.span };
        }
        if (!tok.quoted && rules.shellName === 'cmd' && CMD_CONTROL.has(lower)) {
          return { kind: 'unsupported', reason: `Batch statements (${tok.value.toUpperCase()} …) are not simulated on the command line.`, span: tok.span };
        }
        if (pwsh && /^\[[A-Za-z.]+\]/.test(tok.value) && !tok.quoted) {
          return { kind: 'unsupported', reason: `.NET type expressions (${tok.value.split('::')[0] ?? tok.value}::…) are not simulated by the core shell.`, span: tok.span };
        }
      }
      if (cmd.words.length === 0 && cmd.assignments.length === 0 && cmd.redirects.length === 0) cmd.start = tok.span.start;
      cmd.words.push(tok);
      cmd.end = tok.span.end;
      continue;
    }
    if (tok.kind === 'redir') {
      if (cmdEmpty()) cmd.start = tok.span.start;
      if (tok.op === '>&') {
        cmd.redirects.push({ fd: tok.fd, op: '>&', target: null, dupFd: tok.dupFd ?? 1, text: tok.text, span: tok.span });
        cmd.end = tok.span.end;
      } else pendingRedirect = tok;
      continue;
    }
    // Operators
    const op = tok.op;
    if (op === '(') {
      if (pwsh) return { kind: 'unsupported', reason: 'Expressions in parentheses ( … ) are not simulated.', span: tok.span };
      if (rules.shellName === 'cmd') return { kind: 'unsupported', reason: 'Grouping with ( … ) is not simulated in cmd.exe.', span: tok.span };
      if (cmd.words.length === 1 && tok.span.start === cmd.words[0]?.span.end) {
        return { kind: 'unsupported', reason: 'Function definitions name() { … } are not simulated.', span: tok.span };
      }
      if (cmd.words.length > 0) return syntax('(', tok.span);
      return { kind: 'unsupported', reason: 'Subshells ( … ) are not simulated.', span: tok.span };
    }
    if (op === ')') return syntax(')', tok.span);
    if (op === '&' && pwsh && cmdEmpty() && pipeline.length === 0) {
      return { kind: 'unsupported', reason: 'The call operator & is not simulated. Type the command name directly.', span: tok.span };
    }
    if (op === '|') {
      if (cmdEmpty()) return syntax('|', tok.span);
      pipeline.push(finishCommand(cmd, line, rules));
      cmd = emptyBuilder(tok.span.end);
      lastOp = tok;
      continue;
    }
    // List operators: && || ; &
    if (cmdEmpty()) {
      if (pipeline.length > 0) return syntax(op, tok.span); // `ls | && x`
      return syntax(op, tok.span); // leading or doubled operator
    }
    pipeline.push(finishCommand(cmd, line, rules));
    items.push({ pipeline: { commands: pipeline, span: { start: pipelineStart, end: cmd.end } }, op: op as ListOp });
    pipeline = [];
    const nextTok = tokens[t + 1];
    pipelineStart = nextTok?.span.start ?? tok.span.end;
    cmd = emptyBuilder(pipelineStart);
    lastOp = tok;
  }
  if (pendingRedirect) {
    return { kind: 'syntax-error', message: unexpectedToken(rules, 'newline', line), span: pendingRedirect.span };
  }
  if (!cmdEmpty()) {
    pipeline.push(finishCommand(cmd, line, rules));
    items.push({ pipeline: { commands: pipeline, span: { start: pipelineStart, end: cmd.end } } as Pipeline, op: null });
  } else if (pipeline.length > 0 || (lastOp && (lastOp.op === '&&' || lastOp.op === '||'))) {
    const opText = lastOp?.op ?? '|';
    if (rules.shellName === 'cmd') return syntax('newline', lastOp?.span ?? { start: line.length, end: line.length });
    return {
      kind: 'unsupported',
      reason: `The line ends with ${opText}: ${rules.shellName} would wait for the rest of the command on a new line. Multi-line input is not simulated.`,
      span: lastOp?.span ?? { start: line.length, end: line.length },
    };
  }
  if (items.length === 0) return { kind: 'empty' };
  return { kind: 'list', list: { items, raw: line } };
}

/**
 * Parse a line. A single simple command without redirections, assignments or operators keeps the
 * historical `command` shape; everything else is a `list`.
 */
export function parseLine(line: string, rules: LexRules): ParseResult {
  const parsed = parseScript(line, rules);
  if (parsed.kind !== 'list') return parsed;
  const items = parsed.list.items;
  const only = items[0];
  if (items.length === 1 && only && (only.op === null || only.op === ';') && only.pipeline.commands.length === 1) {
    const c = only.pipeline.commands[0];
    if (c && c.name && c.redirects.length === 0 && c.assignments.length === 0) {
      const command: CommandAst = { name: c.name, args: c.args, raw: line };
      return { kind: 'command', command };
    }
  }
  return parsed;
}

/** Build a synthetic word token covering several tokens (cmd `cd My notes`). */
export function joinWords(words: readonly WordToken[], separator = ' '): WordToken | undefined {
  const first = words[0];
  const last = words[words.length - 1];
  if (!first || !last) return undefined;
  return {
    kind: 'word',
    value: words.map((w) => w.value).join(separator),
    raw: words.map((w) => w.raw).join(separator),
    span: { start: first.span.start, end: last.span.end },
    quoted: words.some((w) => w.quoted),
    tilde: first.tilde,
  };
}

/** A plain word token (no parts) with the given value, e.g. for synthetic arguments. */
export function plainWord(value: string, span: Span = { start: 0, end: 0 }, quoted = false): WordToken {
  return { kind: 'word', value, raw: value, span, quoted, tilde: false };
}

/**
 * cmd.exe percent expansion over the whole line, before parsing (as cmd does): `%NAME%` becomes the
 * variable's value when defined; undefined names stay literal in an interactive console.
 * `lookup` returns undefined for an undefined name. `%NAME:~a,b%` and `%NAME:x=y%` are reported.
 */
export function expandPercentVars(
  line: string,
  lookup: (name: string) => string | undefined,
): { line: string; expanded: { name: string; value: string }[] } | { unsupported: string; span: Span } {
  let out = '';
  const expanded: { name: string; value: string }[] = [];
  let i = 0;
  while (i < line.length) {
    const c = line[i] ?? '';
    if (c !== '%') {
      out += c;
      i += 1;
      continue;
    }
    const close = line.indexOf('%', i + 1);
    if (close === -1) {
      out += line.slice(i);
      break;
    }
    const name = line.slice(i + 1, close);
    if (name.includes(':') && /^[^%\s]+:[~].*|^[^%\s]+:.*=.*$/.test(name)) {
      return { unsupported: `Substring and substitution forms (%${name}%) are not simulated; plain %NAME% is.`, span: { start: i, end: close + 1 } };
    }
    const value = name === '' || /\s/.test(name) ? undefined : lookup(name);
    if (value === undefined) {
      out += line.slice(i, close);
      i = close;
      continue;
    }
    out += value;
    expanded.push({ name, value });
    i = close + 1;
  }
  return { line: out, expanded };
}
