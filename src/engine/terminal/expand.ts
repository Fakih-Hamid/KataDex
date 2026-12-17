/**
 * Word expansion at execution time, per dialect, in the order the shells apply it:
 *
 * - bash: brace → tilde → variable → word splitting (unquoted results only) → globbing → quote removal.
 *   A glob with no match stays literal.
 * - zsh: same, but unquoted variables are NOT split (SH_WORD_SPLIT is off) and a glob with no match is an
 *   error (`zsh: no matches found: *.xyz`) that stops the command. Globbing is case-sensitive (CASE_GLOB).
 * - PowerShell: `$name`, `$env:NAME` and automatic variables inside double quotes and bare; no splitting,
 *   no shell globbing (cmdlets interpret wildcards themselves, see `wildcard.ts`), `~` is left to the provider.
 * - cmd.exe: nothing here; `%NAME%` was expanded over the whole line before parsing.
 *
 * Globbing reads the VFS: sorted in byte order (C locale), dotfiles excluded unless the pattern starts
 * with a literal dot, `.` and `..` never match.
 */
import { evalArith } from './arith.ts';
import type { TerminalEvent, Vfs, WordPart, WordToken } from './types.ts';
import { formatPath, lookup, segmentsOf, sortCLocale, splitPath } from './vfs.ts';

export type Dialect = 'bash' | 'zsh' | 'pwsh' | 'cmd';

export interface ExpandContext {
  readonly dialect: Dialect;
  readonly vfs: Vfs;
  readonly cwd: string;
  /** Value of a variable reference as written (`HOME`, `?`, `env:Path`), undefined when unset. */
  readonly getVar: (name: string) => string | undefined;
  /** PowerShell: a variable that holds a value (evaluated expression, loop variable), with its string form. */
  readonly value?: (name: string) => { readonly value: unknown; readonly text: string } | undefined;
}

export type ExpandResult =
  | { readonly ok: true; readonly words: readonly WordToken[]; readonly events: readonly TerminalEvent[] }
  | { readonly ok: false; readonly message: string; readonly events: readonly TerminalEvent[] };

/** A character with its literal flag (true when quoted or escaped: never a wildcard). */
interface Ch {
  readonly c: string;
  readonly literal: boolean;
}

// ───────────────────────────── Brace expansion (bash, zsh) ─────────────────────────────

function braceAlternatives(text: string): string[] | undefined {
  // Find the first top-level {…} with a comma or a .. range.
  for (let open = text.indexOf('{'); open !== -1; open = text.indexOf('{', open + 1)) {
    let depth = 0;
    for (let j = open; j < text.length; j += 1) {
      if (text[j] === '{') depth += 1;
      else if (text[j] === '}') {
        depth -= 1;
        if (depth === 0) {
          const inner = text.slice(open + 1, j);
          const pre = text.slice(0, open);
          const post = text.slice(j + 1);
          const range = /^(-?\d+)\.\.(-?\d+)$/.exec(inner) ?? /^([A-Za-z])\.\.([A-Za-z])$/.exec(inner);
          let options: string[] | undefined;
          if (range) {
            const a = range[1] ?? '';
            const b = range[2] ?? '';
            const numeric = /\d/.test(a);
            const from = numeric ? Number(a) : a.charCodeAt(0);
            const to = numeric ? Number(b) : b.charCodeAt(0);
            const step = from <= to ? 1 : -1;
            options = [];
            for (let v = from; step > 0 ? v <= to : v >= to; v += step) options.push(numeric ? String(v) : String.fromCharCode(v));
            if (options.length > 1000) return undefined;
          } else {
            const parts: string[] = [];
            let d = 0;
            let cur = '';
            for (const ch of inner) {
              if (ch === '{') d += 1;
              if (ch === '}') d -= 1;
              if (ch === ',' && d === 0) {
                parts.push(cur);
                cur = '';
              } else cur += ch;
            }
            parts.push(cur);
            if (parts.length > 1) options = parts;
          }
          if (!options) break;
          return options.flatMap((o) => {
            const expanded = `${pre}${o}${post}`;
            return braceAlternatives(expanded) ?? [expanded];
          });
        }
      }
    }
  }
  return undefined;
}

/** Expand braces inside unquoted text parts. Returns several part lists, or the input unchanged. */
function braceExpand(parts: readonly WordPart[]): (readonly WordPart[])[] {
  const index = parts.findIndex((p) => p.kind === 'text' && p.quote === 'none' && /\{[^}]*(,|\.\.)[^}]*\}/.test(p.text));
  if (index === -1) return [parts];
  const part = parts[index] as Extract<WordPart, { kind: 'text' }>;
  const alts = braceAlternatives(part.text);
  if (!alts) return [parts];
  return alts.flatMap((alt) => braceExpand([...parts.slice(0, index), { ...part, text: alt }, ...parts.slice(index + 1)]));
}

// ───────────────────────────── Globbing ─────────────────────────────

function hasWildcard(chars: readonly Ch[]): boolean {
  return chars.some((x, i) => !x.literal && (x.c === '*' || x.c === '?' || (x.c === '[' && chars.slice(i + 1).some((y) => !y.literal && y.c === ']'))));
}

function segmentRegex(chars: readonly Ch[]): RegExp {
  let re = '';
  for (let i = 0; i < chars.length; i += 1) {
    const x = chars[i]!;
    if (x.literal) {
      re += x.c.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
      continue;
    }
    if (x.c === '*') re += '.*';
    else if (x.c === '?') re += '.';
    else if (x.c === '[') {
      const close = chars.findIndex((y, j) => j > i + 1 && !y.literal && y.c === ']');
      if (close === -1) {
        re += '\\[';
        continue;
      }
      let body = chars
        .slice(i + 1, close)
        .map((y) => y.c)
        .join('');
      let negate = false;
      if (body.startsWith('!') || body.startsWith('^')) {
        negate = true;
        body = body.slice(1);
      }
      re += `[${negate ? '^' : ''}${body.replace(/[\\\]]/g, '\\$&')}]`;
      i = close;
    } else re += x.c.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** Match a glob (as characters with literal flags) against the VFS. Returns the paths as typed (relative stays relative). */
/** Value of a variable part; `((expr))` is an arithmetic expansion. */
function varText(ctx: ExpandContext, name: string): string {
  if (name.startsWith('((') && name.endsWith('))')) {
    const v = evalArith(name.slice(2, -2), (n) => ctx.getVar(n));
    return v === undefined ? '' : String(v);
  }
  return ctx.getVar(name) ?? '';
}

export function globMatch(vfs: Vfs, cwd: string, chars: readonly Ch[]): string[] {
  const text = chars.map((x) => x.c).join('');
  const absolute = text.startsWith('/');
  // Split into segments on unquoted and quoted slashes alike.
  const segments: Ch[][] = [[]];
  for (const x of chars) {
    if (x.c === '/') {
      if ((segments[segments.length - 1] ?? []).length > 0) segments.push([]);
      continue;
    }
    segments[segments.length - 1]!.push(x);
  }
  const segs = segments.filter((s) => s.length > 0);
  let current: { abs: string; shown: string }[] = [{ abs: absolute ? formatPath([], vfs.style) : cwd, shown: absolute ? '/' : '' }];
  for (let si = 0; si < segs.length; si += 1) {
    const seg = segs[si]!;
    const last = si === segs.length - 1;
    const next: { abs: string; shown: string }[] = [];
    const segText = seg.map((x) => x.c).join('');
    for (const base of current) {
      const join = (name: string) => ({
        abs: formatPath([...segmentsOf(base.abs, vfs.style), name], vfs.style),
        shown: base.shown === '' ? name : base.shown.endsWith('/') ? `${base.shown}${name}` : `${base.shown}/${name}`,
      });
      if (!hasWildcard(seg)) {
        const cand = join(segText);
        const found = lookup(vfs, cand.abs);
        if (found && (last || found.node.kind === 'dir')) next.push(cand);
        continue;
      }
      const dir = lookup(vfs, base.abs);
      if (!dir || dir.node.kind !== 'dir') continue;
      const re = segmentRegex(seg);
      const dotAllowed = seg[0]?.c === '.' ;
      for (const child of dir.node.children) {
        if (child.name === '.' || child.name === '..') continue;
        if (child.name.startsWith('.') && !dotAllowed) continue;
        if (!re.test(child.name)) continue;
        const cand = join(child.name);
        if (!last) {
          const target = lookup(vfs, cand.abs);
          if (!target || target.node.kind !== 'dir') continue;
        }
        next.push(cand);
      }
    }
    current = next;
    if (current.length === 0) break;
  }
  const trailingSlash = text.endsWith('/') && text.length > 1;
  return sortCLocale(current.map((c) => (trailingSlash ? `${c.shown}/` : c.shown)));
}

// ───────────────────────────── Variables ─────────────────────────────

interface Field {
  chars: Ch[];
  /** At least one quoted part contributed (keeps an empty word alive). */
  quoted: boolean;
}

function wordFields(parts: readonly WordPart[], ctx: ExpandContext, events: TerminalEvent[]): Field[] {
  const fields: Field[] = [{ chars: [], quoted: false }];
  const cur = () => fields[fields.length - 1]!;
  for (const p of parts) {
    if (p.kind === 'text') {
      for (const c of p.text) cur().chars.push({ c, literal: p.quote !== 'none' });
      if (p.quote !== 'none') cur().quoted = true;
      continue;
    }
    const value = varText(ctx, p.name);
    events.push({ type: 'expansion', kind: 'variable', source: p.raw, result: [value] });
    if (p.quote === 'double') cur().quoted = true;
    const split = ctx.dialect === 'bash' && p.quote === 'none';
    if (!split) {
      for (const c of value) cur().chars.push({ c, literal: true });
      continue;
    }
    // bash word splitting on IFS whitespace.
    const pieces = value.split(/[ \t\n]+/);
    pieces.forEach((piece, i) => {
      if (i > 0) fields.push({ chars: [], quoted: false });
      for (const c of piece) cur().chars.push({ c, literal: true });
    });
  }
  return fields;
}

function tokenFrom(original: WordToken, value: string, tilde: boolean): WordToken {
  return { kind: 'word', value, raw: original.raw, span: original.span, quoted: original.quoted, tilde };
}

/** Expand every word of a command (name and arguments) for the dialect. */
export function expandWords(words: readonly WordToken[], ctx: ExpandContext): ExpandResult {
  const events: TerminalEvent[] = [];
  const out: WordToken[] = [];
  const posix = ctx.dialect === 'bash' || ctx.dialect === 'zsh';
  for (const word of words) {
    if (word.scriptBlock || ctx.dialect === 'cmd' || word.psValue !== undefined) {
      out.push(word);
      continue;
    }
    // PowerShell: `$x` alone passes the value itself (an object, an array), not its string form.
    const only = word.parts?.length === 1 ? word.parts[0] : undefined;
    const held = ctx.dialect === 'pwsh' && only?.kind === 'var' && only.quote === 'none' ? ctx.value?.(only.name.toLowerCase()) : undefined;
    if (held) {
      out.push({ ...tokenFrom(word, held.text, false), psValue: held.value });
      continue;
    }
    let parts: readonly WordPart[] = word.parts ?? [{ kind: 'text', text: word.value, quote: word.quoted ? 'single' : 'none' }];
    // Tilde (POSIX): a leading unquoted ~ becomes the home directory.
    let tildeFlag = word.tilde;
    if (posix && word.tilde) {
      const first = parts[0];
      if (first && first.kind === 'text' && first.quote === 'none' && first.text.startsWith('~')) {
        const home = ctx.getVar('HOME') ?? ctx.vfs.home;
        parts = [{ kind: 'text', text: home, quote: 'single' }, { ...first, text: first.text.slice(1) }, ...parts.slice(1)];
        events.push({ type: 'expansion', kind: 'tilde', source: '~', result: [home] });
        tildeFlag = false;
      }
    }
    const alternatives = posix ? braceExpand(parts) : [parts];
    if (alternatives.length > 1) {
      events.push({ type: 'expansion', kind: 'brace', source: word.raw, result: alternatives.map((a) => a.map((p) => (p.kind === 'text' ? p.text : p.raw)).join('')) });
    }
    for (const alt of alternatives) {
      const fields = wordFields(alt, ctx, events);
      for (const field of fields) {
        const value = field.chars.map((x) => x.c).join('');
        if (value === '' && !field.quoted && word.parts?.some((p) => p.kind === 'var')) continue; // empty unquoted expansion vanishes
        if (posix && hasWildcard(field.chars)) {
          const matches = globMatch(ctx.vfs, ctx.cwd, field.chars);
          events.push({ type: 'expansion', kind: 'glob', source: value, result: matches });
          if (matches.length === 0) {
            if (ctx.dialect === 'zsh') return { ok: false, message: `zsh: no matches found: ${value}\n`, events };
            out.push(tokenFrom(word, value, false));
            continue;
          }
          for (const m of matches) out.push(tokenFrom(word, m, false));
          continue;
        }
        out.push(tokenFrom(word, value, tildeFlag));
      }
    }
  }
  return { ok: true, words: out, events };
}

/** Expand a single word into one string (assignment values: no splitting, no globbing). */
export function expandToString(word: WordToken, ctx: ExpandContext): string {
  let parts: readonly WordPart[] = word.parts ?? [{ kind: 'text', text: word.value, quote: 'single' }];
  if ((ctx.dialect === 'bash' || ctx.dialect === 'zsh') && word.tilde) {
    const first = parts[0];
    if (first && first.kind === 'text' && first.text.startsWith('~')) parts = [{ ...first, text: (ctx.getVar('HOME') ?? ctx.vfs.home) + first.text.slice(1) }, ...parts.slice(1)];
  }
  return parts.map((p) => (p.kind === 'text' ? p.text : varText(ctx, p.name))).join('');
}

/** True when the word contains a variable reference. */
export function hasVariable(word: WordToken): boolean {
  return word.parts?.some((p) => p.kind === 'var') ?? false;
}

/** Characters of a plain pattern string where every char is a potential wildcard (for cmdlet/cmd wildcards). */
export function patternChars(text: string): Ch[] {
  return [...text].map((c) => ({ c, literal: false }));
}

/** Split an absolute or relative path string into the directory part and the name part. */
export function splitDirName(text: string, style: Vfs['style']): { dir: string; name: string } {
  const sp = splitPath(text, style);
  const name = sp.segments[sp.segments.length - 1] ?? '';
  const sepIndex = Math.max(text.lastIndexOf('/'), style === 'windows' ? text.lastIndexOf('\\') : -1);
  return { dir: sepIndex === -1 ? '' : text.slice(0, sepIndex + 1), name };
}
