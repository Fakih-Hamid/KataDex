/**
 * PowerShell language layer at the prompt: what the core parser (commands, arguments, pipes,
 * redirections) does not cover.
 *
 * - Expressions in parentheses and subexpressions: `(Get-Date).AddDays(-30)`, `(Get-Content f) -replace 'a', 'b'`,
 *   `(… | Measure-Object -Sum).Sum / 1MB`, `"$($f.FullName).zip"`, `Compare-Object (Get-Content a) (Get-Content b)`.
 *   Each group runs first (a pipeline is captured as objects), then its value takes its place: as the head
 *   of a pipeline it is evaluated with `psexpr.ts` (members, methods, operators) and piped on; as an
 *   argument it is passed as a value (`WordToken.psValue`) with its string form.
 * - Assignments: `$x = …` (any expression or pipeline), `$x += …`, `$env:NAME = $null` (removes it).
 * - Statements: `foreach ($x in …) { … }`, `if (…) { … } elseif (…) { … } else { … }`, `while (…) { … }`
 *   (100 rounds at most), `function name { … }` (called with `$args` / `@args`).
 * - Automatic variables with values: `$PSVersionTable`.
 *
 * Lines without any of these go to the core parser unchanged (the same events and output as before).
 */
import type { Run } from '../../exec.ts';
import { runLineCore, runPipeline } from '../../interpreter.ts';
import { parseScript } from '../../parser.ts';
import type { ProfileDef } from '../../profiles/profile.ts';
import type { WordToken } from '../../types.ts';
import { splitLines } from '../../vfs.ts';
import { enumerate, evaluate, fromPs, isRich, parseBlock, PsRuntimeError, PsUnsupported, rich, stringForm, toPs, truthy, type EvalContext, type V } from '../text/psexpr.ts';
import { formatValues } from '../text/pwsh.ts';

/** Stops the current statement after an error was reported. */
class Stop extends Error {}

const LOOP_LIMIT = 100;

// ───────────────────────────── Scanning ─────────────────────────────

/** Index after the quoted string starting at `i` (PowerShell doubling and backtick escapes). */
function skipString(text: string, i: number): number {
  const q = text[i];
  let j = i + 1;
  while (j < text.length) {
    const c = text[j];
    if (q === '"' && c === '`') {
      j += 2;
      continue;
    }
    if (c === q) {
      if (text[j + 1] === q) {
        j += 2;
        continue;
      }
      return j + 1;
    }
    if (q === '"' && c === '$' && text[j + 1] === '(') {
      j = matchClose(text, j + 1);
      continue;
    }
    j += 1;
  }
  return j;
}

/** Index after the bracket that closes the one at `open` (quote-aware). */
function matchClose(text: string, open: number): number {
  const pairs: Record<string, string> = { '(': ')', '{': '}', '[': ']' };
  const stack: string[] = [];
  let i = open;
  while (i < text.length) {
    const c = text[i] ?? '';
    if (c === "'" || c === '"') {
      i = skipString(text, i);
      continue;
    }
    if (c === '`') {
      i += 2;
      continue;
    }
    if (pairs[c]) stack.push(pairs[c]);
    else if (c === stack[stack.length - 1]) {
      stack.pop();
      if (stack.length === 0) return i + 1;
    }
    i += 1;
  }
  return text.length;
}

/** Split at a top-level separator (outside quotes, brackets and blocks). */
function splitTopLevel(text: string, isSep: (c: string, i: number) => boolean): string[] {
  const out: string[] = [];
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i] ?? '';
    if (c === "'" || c === '"') {
      i = skipString(text, i);
      continue;
    }
    if (c === '`') {
      i += 2;
      continue;
    }
    if (c === '(' || c === '{' || c === '[') {
      i = matchClose(text, i);
      continue;
    }
    if (isSep(c, i)) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
    i += 1;
  }
  out.push(text.slice(start));
  return out;
}

/** Statements of a block: separated by `;` or new lines at the top level. */
function statementsOf(text: string): string[] {
  return splitTopLevel(text, (c) => c === ';' || c === '\n').map((s) => s.trim()).filter((s) => s !== '' && !s.startsWith('#'));
}

/** Pipeline elements (top-level `|`, not `||`). */
function pipelineSegments(text: string): string[] {
  return splitTopLevel(text, (c, i) => c === '|' && text[i + 1] !== '|' && text[i - 1] !== '|');
}

const GROUP_PREV = /[\s(,=|;!+*/%[{-]/;

/** Does a `(` at `i` start a value (a group), rather than a method's argument list? */
function isGroupStart(text: string, i: number): boolean {
  if (i === 0) return true;
  const prev = text[i - 1] ?? '';
  return GROUP_PREV.test(prev);
}

const KEYWORDS = /^(foreach|if|while|function|for|do|switch|try|trap|until|filter|workflow|class|enum)\b/i;
const ASSIGNMENT = /^\$((?:env:)?[A-Za-z_][\w]*)\s*(=|\+=|-=|\*=|\/=)(?!=)\s*([\s\S]*)$/i;
const MEMBER_AFTER_VAR = /\$(?:env:)?[A-Za-z_]\w*(?:\.[A-Za-z_]|\[)/;

/** True when the line uses something only this layer runs. */
function needsLayer(text: string): boolean {
  const t = text.trim();
  if (KEYWORDS.test(t) || ASSIGNMENT.test(t)) return true;
  if (/^\$psversiontable\b/i.test(t)) return true;
  let i = 0;
  while (i < t.length) {
    const c = t[i] ?? '';
    if (c === "'") {
      i = skipString(t, i);
      continue;
    }
    if (c === '"') {
      const end = skipString(t, i);
      if (t.slice(i, end).includes('$(')) return true;
      i = end;
      continue;
    }
    if (c === '`') {
      i += 2;
      continue;
    }
    if (c === '{') {
      i = matchClose(t, i);
      continue;
    }
    if (c === '(' && (isGroupStart(t, i) || t[i - 1] === '$')) return true;
    if (c === '$' && MEMBER_AFTER_VAR.test(t.slice(i)) && /^\$(?:env:)?[A-Za-z_]\w*(?:\.[A-Za-z_]|\[)/.test(t.slice(i))) return true;
    i += 1;
  }
  // An expression statement: `'text'`, `5 + 3`, `$env:PATH -split ';'` (a bare `$name` stays with the core).
  const head = pipelineSegments(t)[0]?.trim() ?? '';
  if (/^('|"|\d|\[|-\d)/.test(head)) return true;
  return /^\$/.test(head) && /\s(-[a-z]+|[+*/%-])\s/i.test(head);
}

/** Split `expr > file` / `expr 2>&1 >> file` into the expression and its redirections. */
function splitRedirect(text: string): { expr: string; redirect: string } {
  let i = 0;
  while (i < text.length) {
    const c = text[i] ?? '';
    if (c === "'" || c === '"') {
      i = skipString(text, i);
      continue;
    }
    if (c === '`') {
      i += 2;
      continue;
    }
    if (c === '(' || c === '{' || c === '[') {
      i = matchClose(text, i);
      continue;
    }
    if (c === '>') {
      const start = /[\d*]/.test(text[i - 1] ?? '') && /\s/.test(text[i - 2] ?? ' ') ? i - 1 : i;
      return { expr: text.slice(0, start).trim(), redirect: text.slice(start).trim() };
    }
    i += 1;
  }
  return { expr: text, redirect: '' };
}

// ───────────────────────────── Values ─────────────────────────────

interface Lang {
  readonly run: Run;
  readonly def: ProfileDef;
  counter: { n: number };
}

function hold(L: Lang, value: V): string {
  L.counter.n += 1;
  const name = `__kdx${L.counter.n}`;
  L.run.psValues.set(name, { value, text: stringForm(value) });
  return `$${name}`;
}

function psVersionTable(): V {
  const version = rich('System.Management.Automation.SemanticVersion', { Major: 7, Minor: 4, Patch: 6, PreReleaseLabel: null, BuildLabel: null }, ['Major', 'Minor', 'Patch', 'PreReleaseLabel', 'BuildLabel']);
  return rich(
    'System.Management.Automation.PSVersionHashTable',
    {
      PSVersion: version,
      PSEdition: 'Core',
      GitCommitId: '7.4.6',
      OS: 'Microsoft Windows 10.0.22631',
      Platform: 'Win32NT',
      PSCompatibleVersions: ['1.0', '2.0', '3.0', '4.0', '5.0', '5.1', '6.0', '7.0'],
      PSRemotingProtocolVersion: '2.3',
      SerializationVersion: '1.1.0.1',
      WSManStackVersion: '3.0',
    },
    ['PSVersion', 'PSEdition', 'GitCommitId', 'OS', 'Platform', 'PSCompatibleVersions', 'PSRemotingProtocolVersion', 'SerializationVersion', 'WSManStackVersion'],
  );
}

function evalContext(L: Lang): EvalContext {
  return {
    item: null,
    getVar: (name) => L.run.getVar(name),
    value: (name) => {
      const held = L.run.psValues.get(name);
      if (held) return held.value as V;
      if (name === 'psversiontable') return psVersionTable();
      return undefined;
    },
  };
}

function evalExpression(L: Lang, text: string): V {
  const stmts = parseBlock(text);
  const ctx = evalContext(L);
  const out: V[] = [];
  for (const s of stmts) out.push(...enumerate(evaluate(s, ctx)));
  if (stmts.length === 1) return evaluate(stmts[0]!, ctx);
  return out;
}

function single(values: readonly V[]): V {
  if (values.length === 0) return null;
  if (values.length === 1) return values[0] ?? null;
  return [...values];
}

/** Escape a value for a double-quoted PowerShell string. */
function escDq(s: string): string {
  return s.replace(/[`"$]/g, (c) => `\`${c}`);
}

/**
 * Replace every group `( … )`, `$( … )`, `@( … )` (and `$( … )` inside "…") by a placeholder variable
 * holding its value. Script blocks `{ … }` are left alone: the cmdlets evaluate them per object.
 */
function substituteGroups(L: Lang, text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i] ?? '';
    if (c === "'") {
      const end = skipString(text, i);
      out += text.slice(i, end);
      i = end;
      continue;
    }
    if (c === '"') {
      const end = skipString(text, i);
      out += substituteInString(L, text.slice(i, end));
      i = end;
      continue;
    }
    if (c === '`') {
      out += text.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (c === '{') {
      const end = matchClose(text, i);
      out += text.slice(i, end);
      i = end;
      continue;
    }
    if ((c === '$' || c === '@') && text[i + 1] === '(') {
      const end = matchClose(text, i + 1);
      const values = evalStatements(L, text.slice(i + 2, end - 1));
      out += hold(L, c === '@' ? [...values] : single(values));
      i = end;
      continue;
    }
    if (c === '(' && isGroupStart(text, i)) {
      const end = matchClose(text, i);
      out += hold(L, single(evalStatements(L, text.slice(i + 1, end - 1))));
      i = end;
      continue;
    }
    if (c === '(') {
      // A method's argument list: its own groups are values too.
      const end = matchClose(text, i);
      out += `(${substituteGroups(L, text.slice(i + 1, end - 1))})`;
      i = end;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

function substituteInString(L: Lang, quoted: string): string {
  if (!quoted.startsWith('"') || !quoted.includes('$(')) return quoted;
  let out = '';
  let i = 0;
  while (i < quoted.length) {
    const c = quoted[i] ?? '';
    if (c === '`') {
      out += quoted.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (c === '$' && quoted[i + 1] === '(') {
      const end = matchClose(quoted, i + 1);
      const values = evalStatements(L, quoted.slice(i + 2, end - 1));
      out += escDq(values.map(stringForm).join(' '));
      i = end;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/** In a command's arguments, `$x.Member`, `$x.Method(…)`, `$x[0]` are expressions: hold their value. */
function substituteMemberArgs(L: Lang, segment: string): string {
  let out = '';
  let i = 0;
  while (i < segment.length) {
    const c = segment[i] ?? '';
    if (c === "'" || c === '"') {
      const end = skipString(segment, i);
      out += segment.slice(i, end);
      i = end;
      continue;
    }
    if (c === '{') {
      const end = matchClose(segment, i);
      out += segment.slice(i, end);
      i = end;
      continue;
    }
    const m = c === '$' ? /^\$(?:env:)?[A-Za-z_]\w*/i.exec(segment.slice(i)) : null;
    if (m && /^(\.[A-Za-z_]|\[)/.test(segment.slice(i + m[0].length))) {
      let j = i + m[0].length;
      for (;;) {
        const rest = segment.slice(j);
        const mem = /^\.[A-Za-z_]\w*/.exec(rest);
        if (mem) {
          j += mem[0].length;
          if (segment[j] === '(') j = matchClose(segment, j);
          continue;
        }
        if (rest.startsWith('[')) {
          j = matchClose(segment, j);
          continue;
        }
        break;
      }
      out += hold(L, evalExpression(L, segment.slice(i, j)));
      i = j;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/** Is this pipeline element an expression (not a command)? */
function isExpressionHead(text: string): boolean {
  return /^(\$|\d|'|"|\[|@\(|-\d|\.\d)/.test(text.trim());
}

/** Output of a parsed command line, captured as values. */
function captureCommands(L: Lang, text: string, input?: readonly V[]): V[] {
  const parsed = parseScript(text, L.def.lex);
  if (parsed.kind === 'empty') return [];
  if (parsed.kind === 'unsupported') {
    L.run.events.push({ type: 'unsupported', reason: parsed.reason, span: parsed.span });
    throw new Stop();
  }
  if (parsed.kind === 'syntax-error') {
    L.run.err(parsed.message);
    L.run.error('syntax-error', parsed.message.trimEnd());
    L.run.status = 1;
    throw new Stop();
  }
  const out: V[] = [];
  for (const item of parsed.list.items) {
    const sink = L.run.newBuffer();
    if (sink.kind !== 'buffer') continue;
    runPipeline(L.run, L.def, item.pipeline, { capture: sink, ...(input ? { input: { text: null, objects: input.map(toPs) } } : {}) });
    const objects = L.run.objectBuffers[sink.id];
    if (objects && objects.length > 0) out.push(...objects.map(fromPs));
    const textOut = L.run.buffers[sink.id] ?? '';
    if (textOut !== '') out.push(...splitLines(textOut));
    if (L.run.closed) break;
  }
  return out;
}

/** Evaluate statements and return their output values (the inside of `( … )` / `$( … )`). */
function evalStatements(L: Lang, text: string): V[] {
  const out: V[] = [];
  for (const stmt of statementsOf(text)) out.push(...evalStatement(L, stmt));
  return out;
}

function evalStatement(L: Lang, raw: string): V[] {
  const text = raw.trim();
  if (KEYWORDS.test(text)) {
    L.run.unsupported(`Language statements (${text.split(/\s|\(/)[0] ?? ''} …) inside ( ) are not simulated; type them on their own line.`);
    throw new Stop();
  }
  if (ASSIGNMENT.test(text)) {
    assign(L, text);
    return [];
  }
  const replaced = substituteGroups(L, text);
  const segments = pipelineSegments(replaced);
  const head = segments[0]?.trim() ?? '';
  if (isExpressionHead(head)) {
    const value = evalExpression(L, head);
    const rest = segments.slice(1).join('|').trim();
    if (rest === '') return enumerate(value);
    return captureCommands(L, segments.slice(1).map((s) => substituteMemberArgs(L, s)).join('|'), enumerate(value));
  }
  return captureCommands(L, segments.map((s) => substituteMemberArgs(L, s)).join('|'));
}

// ───────────────────────────── Statements at the prompt ─────────────────────────────

function output(L: Lang, values: readonly V[]): void {
  const flat = values.filter((v) => v !== null);
  if (flat.length === 0) return;
  L.run.outObjects(flat.map(toPs), (objs) => formatValues(objs.map(fromPs)));
}

function assign(L: Lang, text: string): void {
  const m = ASSIGNMENT.exec(text);
  if (!m) return;
  const name = m[1] ?? '';
  const op = m[2] ?? '=';
  const rhs = (m[3] ?? '').trim();
  if (rhs === '') {
    L.run.err(`ParserError: \nLine |\n   1 |  ${text}\n     |  ${' '.repeat(text.length)}~\n     | You must provide a value expression following the '${op}' operator.\n`);
    L.run.error('syntax-error', `missing value after ${op}`);
    L.run.status = 1;
    throw new Stop();
  }
  let value = single(evalStatement(L, rhs));
  if (op !== '=') {
    const env = /^env:/i.test(name);
    const current: V = L.run.psValues.get(name.toLowerCase())?.value as V | undefined ?? (env ? (L.run.getVar(name) ?? null) : evalExpression(L, `$${name}`));
    const a = hold(L, current);
    const b = hold(L, value);
    value = evalExpression(L, `${a} ${op[0]} ${b}`);
  }
  if (/^env:/i.test(name)) {
    if (value === null || (typeof value === 'string' && value === '')) L.run.unsetVar(name);
    else L.run.setVar(name, stringForm(value));
  } else {
    L.run.setVar(name, value === null ? '' : stringForm(value));
    L.run.psValues.delete(name.toLowerCase());
    if (isRich(value) || Array.isArray(value)) L.run.psValues.set(name.toLowerCase(), { value, text: stringForm(value) });
  }
  L.run.status = 0;
}

/** `keyword (…) { … }`: the parenthesised part, the block and what follows. */
function headAndBlock(text: string, from: number): { head: string; block: string; rest: string } | null {
  const open = text.indexOf('(', from);
  if (open === -1) return null;
  const close = matchClose(text, open);
  const after = text.slice(close).trimStart();
  if (!after.startsWith('{')) return null;
  const offset = text.length - after.length;
  const end = matchClose(text, offset);
  return { head: text.slice(open + 1, close - 1), block: text.slice(offset + 1, end - 1), rest: text.slice(end).trim() };
}

function runBlock(L: Lang, block: string): void {
  for (const s of statementsOf(block)) {
    runStatement(L, s);
    if (L.run.closed) return;
  }
}

function syntaxError(L: Lang, message: string): never {
  L.run.err(`ParserError: ${message}\n`);
  L.run.error('syntax-error', message);
  L.run.status = 1;
  throw new Stop();
}

function runForeach(L: Lang, text: string): void {
  const parts = headAndBlock(text, 0);
  if (!parts) syntaxError(L, 'Missing statement body in foreach loop.');
  const m = /^\s*\$([A-Za-z_]\w*)\s+in\s+([\s\S]+)$/i.exec(parts.head);
  if (!m) syntaxError(L, "Missing 'in' after variable in foreach loop.");
  const name = (m[1] ?? '').toLowerCase();
  const items = evalStatement(L, m[2] ?? '').flatMap((v) => enumerate(v));
  const saved = L.run.psValues.get(name);
  for (const item of items) {
    L.run.psValues.set(name, { value: item, text: stringForm(item) });
    runBlock(L, parts.block);
    if (L.run.closed) return;
  }
  if (saved) L.run.psValues.set(name, saved);
  if (parts.rest !== '') runStatements(L, parts.rest.replace(/^;/, ''));
}

function condition(L: Lang, head: string): boolean {
  return truthy(single(evalStatement(L, head)));
}

function runIf(L: Lang, text: string): void {
  let rest = text;
  let done = false;
  let first = true;
  for (;;) {
    const kw = first ? /^if\b/i.exec(rest) : /^elseif\b/i.exec(rest);
    if (!kw) break;
    const parts = headAndBlock(rest, kw[0].length);
    if (!parts) syntaxError(L, `Missing statement block after ${first ? 'if' : 'elseif'} ( condition ).`);
    if (!done && condition(L, parts.head)) {
      runBlock(L, parts.block);
      done = true;
    }
    rest = parts.rest;
    first = false;
  }
  const otherwise = /^else\s*\{/i.exec(rest);
  if (otherwise) {
    const open = rest.indexOf('{');
    const end = matchClose(rest, open);
    if (!done) runBlock(L, rest.slice(open + 1, end - 1));
    rest = rest.slice(end).trim();
  }
  L.run.status = 0;
  if (rest !== '') runStatements(L, rest.replace(/^;/, ''));
}

function runWhile(L: Lang, text: string): void {
  const parts = headAndBlock(text, 0);
  if (!parts) syntaxError(L, 'Missing statement body in while loop.');
  let rounds = 0;
  while (condition(L, parts.head)) {
    rounds += 1;
    if (rounds > LOOP_LIMIT) {
      L.run.unsupported(`The loop was stopped after ${LOOP_LIMIT} rounds: a loop that does not end is not simulated (press Ctrl+C in a real shell).`);
      throw new Stop();
    }
    runBlock(L, parts.block);
  }
  if (parts.rest !== '') runStatements(L, parts.rest.replace(/^;/, ''));
}

function defineFunction(L: Lang, text: string): void {
  const m = /^function\s+([A-Za-z_][\w-]*)\s*/i.exec(text);
  if (!m) syntaxError(L, 'Function name missing.');
  const after = text.slice(m[0].length);
  if (after.startsWith('(')) {
    L.run.unsupported('Function parameters in parentheses (function f($a) { … }) are not simulated; use $args or @args in the body.');
    throw new Stop();
  }
  if (!after.startsWith('{')) syntaxError(L, `Missing function body in function declaration.`);
  const end = matchClose(after, 0);
  const body = after.slice(1, end - 1).trim();
  if (/\bparam\s*\(/i.test(body)) {
    L.run.unsupported('param( … ) blocks in functions typed at the prompt are not simulated; use $args or @args in the body.');
    throw new Stop();
  }
  const name = m[1] ?? '';
  const functions = { ...(L.run.env.functions ?? {}) };
  for (const k of Object.keys(functions)) if (k.toLowerCase() === name.toLowerCase()) delete functions[k];
  functions[name] = body;
  L.run.setEnv({ ...L.run.env, functions });
  L.run.emit({ type: 'env-changed', name: `function:${name}`, value: body, scope: 'pwsh' });
  L.run.status = 0;
  const rest = after.slice(end).trim();
  if (rest !== '') runStatements(L, rest.replace(/^;/, ''));
}

function runStatement(L: Lang, raw: string): void {
  const text = raw.trim();
  if (text === '') return;
  const kw = KEYWORDS.exec(text)?.[1]?.toLowerCase();
  if (kw) {
    if (kw === 'foreach' && /^foreach\s*\(/i.test(text)) return runForeach(L, text);
    if (kw === 'if') return runIf(L, text);
    if (kw === 'while') return runWhile(L, text);
    if (kw === 'function') return defineFunction(L, text);
    if (kw === 'foreach') {
      // `foreach` without ( is the ForEach-Object alias used as a command.
      runLineCore(L.run, L.def, substituteMemberArgs(L, substituteGroups(L, text)));
      return;
    }
    L.run.unsupported(`The ${kw} statement typed at the prompt is not simulated; foreach (…) { … }, if/elseif/else, while (…) { … } and function name { … } are.`);
    throw new Stop();
  }
  if (!needsLayer(text)) {
    runLineCore(L.run, L.def, text);
    return;
  }
  if (ASSIGNMENT.test(text)) {
    assign(L, text);
    return;
  }
  const replaced = substituteGroups(L, text);
  const segments = pipelineSegments(replaced);
  const head = segments[0]?.trim() ?? '';
  if (isExpressionHead(head)) {
    const rest = segments.slice(1).map((s) => substituteMemberArgs(L, s)).join('|').trim();
    if (rest === '') {
      const { expr, redirect } = splitRedirect(head);
      const value = evalExpression(L, expr);
      if (redirect !== '') {
        // The value goes through Write-Output so the core opens the redirections.
        runLineCore(L.run, L.def, `Write-Output ${hold(L, value)} ${redirect}`);
        return;
      }
      output(L, enumerate(value));
      L.run.status = 0;
      return;
    }
    const value = evalExpression(L, head);
    const parsed = parseScript(rest, L.def.lex);
    if (parsed.kind !== 'list' || parsed.list.items.length !== 1) {
      runLineCore(L.run, L.def, rest);
      return;
    }
    runPipeline(L.run, L.def, parsed.list.items[0]!.pipeline, { input: { text: null, objects: enumerate(value).map(toPs) } });
    return;
  }
  runLineCore(L.run, L.def, segments.map((s) => substituteMemberArgs(L, s)).join('|'));
}

function runStatements(L: Lang, text: string): void {
  for (const s of statementsOf(text)) {
    runStatement(L, s);
    if (L.run.closed) return;
  }
}

function guarded(run: Run, fn: () => void): void {
  try {
    fn();
  } catch (e) {
    if (e instanceof Stop) return;
    if (e instanceof PsUnsupported) {
      run.unsupported(e.message);
      return;
    }
    if (e instanceof PsRuntimeError) {
      if (e.message === 'redirect') {
        run.unsupported('A redirection after an expression is not simulated here: pipe it to Out-File or Set-Content instead.');
        return;
      }
      run.err(`InvalidOperation: ${e.message}\n`);
      run.error('usage', e.message);
      run.status = 1;
      return;
    }
    throw e;
  }
}

const counters = new WeakMap<Run, { n: number }>();

function lang(run: Run, def: ProfileDef): Lang {
  let counter = counters.get(run);
  if (!counter) {
    counter = { n: 0 };
    counters.set(run, counter);
  }
  return { run, def, counter };
}

/** Hook: run a typed PowerShell line when it needs the language layer. */
export function pwshStatementHook(run: Run, def: ProfileDef, line: string): boolean {
  const statements = statementsOf(line);
  if (!statements.some((s) => needsLayer(s) || KEYWORDS.test(s))) return false;
  const L = lang(run, def);
  guarded(run, () => runStatements(L, line));
  return true;
}

/** Hook: call a function defined at the prompt. `$args` is the argument list, `@args` splats it. */
export function pwshFunctionHook(run: Run, def: ProfileDef, body: string, args: readonly WordToken[]): void {
  const L = lang(run, def);
  const splat = args.map((a) => a.raw).join(' ');
  const values: V[] = args.map((a) => (a.psValue !== undefined ? (a.psValue as V) : a.value));
  const argsVar = hold(L, values);
  const text = body.replace(/@args\b/gi, splat).replace(/\$args\b/gi, argsVar);
  run.status = 0;
  guarded(run, () => runStatements(L, text));
}

