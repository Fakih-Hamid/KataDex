/**
 * Kata challenges for the Python lab. A template builds a seeded challenge; every expected result
 * is computed by running the reference solution on the engine (never typed by hand), and every
 * wrong answer the grader can name comes from running a "trap" program that holds the confusion.
 *
 * Kinds: `write` (complete the code), `fix` (repair the code; the traceback is shown) and
 * `predict` (choose the output before stepping through it).
 */
import type { AttemptOutcome } from '@/engine/shared/types';
import type { Expr, Stmt } from './ast';
import { parse } from './parser';
import { makeRng, type Rng } from './rng';
import { runPython } from './run';
import type { RunResult } from './trace';

export type ChallengeKind = 'write' | 'fix' | 'predict';

export type Feature =
  | 'for'
  | 'while'
  | 'if'
  | 'elif'
  | 'def'
  | 'return'
  | 'fstring'
  | 'listcomp'
  | 'dictcomp'
  | 'slice'
  | 'append'
  | 'get'
  | 'items'
  | 'split'
  | 'join'
  | 'sorted-key'
  | 'and'
  | 'or'
  | 'try'
  | 'swap';

export const FEATURE_LABEL: Readonly<Record<Feature, string>> = {
  for: 'a for loop',
  while: 'a while loop',
  if: 'an if',
  elif: 'elif',
  def: 'def',
  return: 'return',
  fstring: 'an f-string',
  listcomp: 'a list comprehension',
  dictcomp: 'a dict comprehension',
  slice: 'a slice',
  append: '.append()',
  get: '.get()',
  items: '.items()',
  split: '.split()',
  join: '.join()',
  'sorted-key': 'sorted(…, key=…)',
  and: 'and',
  or: 'or',
  try: 'try / except',
  swap: 'a, b = b, a',
};

/** A wrong program (or a wrong label) that holds one named confusion. */
export interface Trap {
  readonly code?: string;
  /** Explicit option text (predict) when no program can produce it. */
  readonly label?: string;
  readonly misconception: string;
  /** One friendly sentence naming the confusion. */
  readonly text: string;
}

export type Ask = 'output' | 'error' | 'error-line' | { readonly var: string };

export interface ChallengeSpec {
  readonly kind: ChallengeKind;
  /** One line, at most 80 characters. */
  readonly goal: string;
  /** The code shown: starter (write), buggy (fix) or the program (predict). */
  readonly code: string;
  /** Reference solution (write / fix). Predict uses `code`. */
  readonly solution?: string;
  /** What is compared (write / fix). Default: the printed output. */
  readonly check?: { readonly stdout?: boolean; readonly vars?: readonly string[] };
  /** Other values for names assigned at the top: the learner's code must work for each. */
  readonly vary?: readonly Readonly<Record<string, string>>[];
  readonly mustUse?: readonly Feature[];
  readonly mustNotUse?: readonly Feature[];
  /** Predict: what the options show. Default: the output. */
  readonly ask?: Ask;
  readonly traps: readonly Trap[];
  /** Three hint levels; the third nearly gives the answer. */
  readonly hints: readonly [string, string, string];
  /** Shown with the success flash: the idea in one sentence. */
  readonly why: string;
}

export interface ChallengeTemplate {
  readonly id: string;
  readonly module: string;
  readonly skillId: string;
  build(rng: Rng): ChallengeSpec;
}

export interface Outcome {
  readonly stdout: string;
  readonly vars: Readonly<Record<string, string>>;
  readonly error: string | null;
  readonly errorWhere: string | null;
  readonly stop: string | null;
}

export interface PredictOption {
  readonly id: string;
  readonly label: string;
  readonly correct: boolean;
  readonly misconception?: string;
  readonly text?: string;
}

export interface Challenge extends ChallengeSpec {
  /** Scenario-like id: `py-<template>-<seed>`. */
  readonly id: string;
  readonly templateId: string;
  readonly skillId: string;
  readonly module: string;
  readonly seed: number;
  readonly expected: Outcome;
  /** Predict only: shuffled options, exactly one correct. */
  readonly options: readonly PredictOption[];
  /** Outcomes of the trap programs (write / fix), same order as traps. */
  readonly trapOutcomes: readonly (Outcome | null)[];
}

export interface PyGrade {
  readonly correct: boolean;
  readonly outcome: AttemptOutcome;
  readonly explanation: string;
  readonly misconception?: string;
}

// ---------------------------------------------------------------- outcomes

const normOut = (s: string) =>
  s
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .replace(/\n+$/, '');

export function outcomeOf(r: RunResult): Outcome {
  const where = r.error && r.error.frames.length > 0 ? r.error.frames[r.error.frames.length - 1]! : null;
  return {
    stdout: r.stdout,
    vars: r.vars,
    error: r.error ? r.error.lastLine : null,
    errorWhere: where ? `line ${String(where.line)}, in ${where.name}` : r.error ? `line ${String(r.error.line)}` : null,
    stop: r.stop ? r.stop.kind : null,
  };
}

function run(code: string): Outcome {
  return outcomeOf(runPython(code, { trace: false }));
}

export function labelOf(o: Outcome, ask: Ask = 'output'): string {
  if (ask === 'error') return o.error ?? '(no error)';
  if (ask === 'error-line') return o.errorWhere ?? '(no error)';
  if (typeof ask === 'object') return o.vars[ask.var] ?? '(not defined)';
  const parts: string[] = [];
  const out = normOut(o.stdout);
  if (out !== '') parts.push(out);
  if (o.error) parts.push(o.error);
  if (o.stop) parts.push(o.stop === 'steps' ? '(never stops)' : `(stopped: ${o.stop})`);
  return parts.length === 0 ? '(prints nothing)' : parts.join('\n');
}

function sameOutcome(a: Outcome, b: Outcome, spec: ChallengeSpec): boolean {
  if (a.error !== b.error || a.stop !== b.stop) return false;
  const wantStdout = spec.check?.stdout ?? spec.check?.vars === undefined;
  if (wantStdout && normOut(a.stdout) !== normOut(b.stdout)) return false;
  for (const v of spec.check?.vars ?? []) if (a.vars[v] !== b.vars[v]) return false;
  return true;
}

/** Replaces the first `name = …` line of each varied name. Null when a line is missing. */
export function substitute(code: string, setup: Readonly<Record<string, string>>): string | null {
  let out = code;
  for (const [name, value] of Object.entries(setup)) {
    const re = new RegExp(`^${name}\\s*=.*$`, 'm');
    if (!re.test(out)) return null;
    out = out.replace(re, `${name} = ${value}`);
  }
  return out;
}

// ---------------------------------------------------------------- features

export function featuresOf(code: string): Set<Feature> {
  const found = new Set<Feature>();
  let body: readonly Stmt[];
  try {
    body = parse(code).body;
  } catch {
    return found;
  }
  const expr = (e: Expr | null | undefined): void => {
    if (!e) return;
    switch (e.t) {
      case 'fstr':
        found.add('fstring');
        for (const p of e.parts) if (typeof p !== 'string') expr(p.expr);
        return;
      case 'bin':
        expr(e.l);
        expr(e.r);
        return;
      case 'unary':
        expr(e.e);
        return;
      case 'star':
        expr(e.e);
        return;
      case 'bool':
        found.add(e.op);
        e.values.forEach(expr);
        return;
      case 'cmp':
        expr(e.left);
        e.rights.forEach(expr);
        return;
      case 'call':
        if (e.fn.t === 'attr') {
          const n = e.fn.name;
          if (n === 'append' || n === 'get' || n === 'items' || n === 'split' || n === 'join') found.add(n);
          if (n === 'sort' && e.kwargs.some((k) => k.name === 'key')) found.add('sorted-key');
        }
        if (e.fn.t === 'name' && (e.fn.id === 'sorted' || e.fn.id === 'max' || e.fn.id === 'min') && e.kwargs.some((k) => k.name === 'key')) found.add('sorted-key');
        expr(e.fn);
        e.args.forEach(expr);
        e.kwargs.forEach((k) => expr(k.value));
        return;
      case 'attr':
        expr(e.obj);
        return;
      case 'sub':
        if (e.index.t === 'slice') found.add('slice');
        expr(e.obj);
        expr(e.index);
        return;
      case 'slice':
        expr(e.lower);
        expr(e.upper);
        expr(e.step);
        return;
      case 'list':
      case 'tuple':
        e.items.forEach(expr);
        return;
      case 'dict':
        e.keys.forEach(expr);
        e.values.forEach(expr);
        return;
      case 'listcomp':
        if (!e.gen) found.add('listcomp');
        expr(e.elt);
        e.gens.forEach((g) => {
          expr(g.iter);
          g.ifs.forEach(expr);
        });
        return;
      case 'dictcomp':
        found.add('dictcomp');
        expr(e.key);
        expr(e.value);
        e.gens.forEach((g) => {
          expr(g.iter);
          g.ifs.forEach(expr);
        });
        return;
      case 'ifexp':
        expr(e.test);
        expr(e.body);
        expr(e.orelse);
        return;
      case 'lambda':
        expr(e.body);
        return;
      default:
        return;
    }
  };
  const stmts = (list: readonly Stmt[]): void => {
    for (const s of list) {
      switch (s.t) {
        case 'expr':
          expr(s.e);
          break;
        case 'assign':
          if (s.targets.length === 1 && s.targets[0]?.t === 'tuple' && s.value.t === 'tuple') found.add('swap');
          s.targets.forEach(expr);
          expr(s.value);
          break;
        case 'aug':
          expr(s.target);
          expr(s.value);
          break;
        case 'if':
          found.add(s.elif ? 'elif' : 'if');
          expr(s.test);
          stmts(s.body);
          stmts(s.orelse);
          break;
        case 'while':
          found.add('while');
          expr(s.test);
          stmts(s.body);
          stmts(s.orelse);
          break;
        case 'for':
          found.add('for');
          expr(s.iter);
          stmts(s.body);
          stmts(s.orelse);
          break;
        case 'def':
          found.add('def');
          s.params.forEach((p) => expr(p.default));
          stmts(s.body);
          break;
        case 'return':
          found.add('return');
          expr(s.value);
          break;
        case 'try':
          found.add('try');
          stmts(s.body);
          s.handlers.forEach((h) => stmts(h.body));
          stmts(s.orelse);
          stmts(s.finalbody);
          break;
        case 'raise':
          expr(s.exc);
          break;
        case 'assert':
          expr(s.test);
          break;
        default:
          break;
      }
    }
  };
  stmts(body);
  if (found.has('elif')) found.add('if');
  return found;
}

// ---------------------------------------------------------------- build

export const VARIANT_LETTERS = ['a', 'b', 'c'] as const;

export function buildChallenge(t: ChallengeTemplate, seed: number): Challenge {
  const spec = t.build(makeRng(t.id, seed));
  const isPredict = spec.kind === 'predict';
  const reference = isPredict ? spec.code : (spec.solution ?? spec.code);
  const expected = run(reference);
  const trapOutcomes = spec.traps.map((tr) => (tr.code !== undefined ? run(tr.code) : null));
  let options: PredictOption[] = [];
  if (isPredict) {
    const ask = spec.ask ?? 'output';
    const correct = labelOf(expected, ask);
    const seen = new Set([correct]);
    const wrong: PredictOption[] = [];
    spec.traps.forEach((tr, i) => {
      const o = trapOutcomes[i];
      const label = tr.label ?? (o ? labelOf(o, ask) : null);
      if (label === null || seen.has(label)) return;
      seen.add(label);
      wrong.push({ id: '', label, correct: false, misconception: tr.misconception, text: tr.text });
    });
    const rng = makeRng(`${t.id}#options`, seed);
    options = rng.shuffle([{ id: '', label: correct, correct: true }, ...wrong.slice(0, 3)]).map((o, i) => ({ ...o, id: String.fromCharCode(97 + i) }));
  }
  return { ...spec, id: `py-${t.id}-${String(seed)}`, templateId: t.id, skillId: t.skillId, module: t.module, seed, expected, options, trapOutcomes };
}

// ---------------------------------------------------------------- grade

function firstLine(s: string): string {
  const out = normOut(s);
  return out.length > 60 ? `${out.slice(0, 57)}…` : out;
}

/** Grades a predict choice. */
export function gradePredict(c: Challenge, optionId: string, assisted: boolean): PyGrade {
  const o = c.options.find((x) => x.id === optionId);
  if (!o) return { correct: false, outcome: 'missed', explanation: 'Pick one of the options.' };
  if (o.correct) return { correct: true, outcome: assisted ? 'assisted' : 'success', explanation: c.why };
  const g: PyGrade = { correct: false, outcome: 'missed', explanation: o.text ?? 'Not this one: step through to see why.' };
  return o.misconception !== undefined ? { ...g, misconception: o.misconception } : g;
}

/** Grades learner code for a write / fix challenge. `first` is the run already shown to the learner. */
export function gradeCode(c: Challenge, code: string, assisted: boolean, first?: RunResult): PyGrade {
  const r = first ?? runPython(code, { trace: false });
  const got = outcomeOf(r);
  const miss = (explanation: string, misconception?: string): PyGrade => (misconception !== undefined ? { correct: false, outcome: 'missed', explanation, misconception } : { correct: false, outcome: 'missed', explanation });

  const named = (o: Outcome): PyGrade | null => {
    for (let i = 0; i < c.traps.length; i++) {
      const t = c.traps[i]!;
      const to = c.trapOutcomes[i];
      if (to && sameOutcome(o, to, c)) return miss(t.text, t.misconception);
    }
    return null;
  };

  if (!sameOutcome(got, c.expected, c)) {
    const trap = named(got);
    if (trap) return trap;
    if (r.error) {
      const syntax = r.error.type === 'SyntaxError' || r.error.type === 'IndentationError';
      return miss(`${r.error.lastLine} (line ${String(r.error.line)})`, syntax ? 'syntax-error' : 'runtime-error');
    }
    if (r.stop) return miss(r.stop.kind === 'steps' ? 'The program never stopped: something in the loop must change.' : 'The lab stopped this program.', r.stop.kind === 'steps' ? 'infinite-loop' : 'lab-stop');
    const vars = c.check?.vars ?? [];
    const wrongVar = vars.find((v) => got.vars[v] !== c.expected.vars[v]);
    if (wrongVar !== undefined) {
      const have = got.vars[wrongVar];
      return miss(have === undefined ? `${wrongVar} is not defined at the end.` : `Not yet: ${wrongVar} ends as ${have}, expected ${c.expected.vars[wrongVar] ?? '?'}.`, 'wrong-result');
    }
    return miss(`Not yet: expected ${firstLine(c.expected.stdout) || '(nothing)'}, got ${firstLine(got.stdout) || '(nothing)'}.`, 'wrong-result');
  }

  for (const setup of c.vary ?? []) {
    const learner = substitute(code, setup);
    const reference = substitute(c.solution ?? c.code, setup);
    const name = Object.keys(setup)[0] ?? 'value';
    if (learner === null || reference === null) return miss(`Keep the line that sets ${name}: the check changes it.`, 'removed-input');
    const a = run(learner);
    const b = run(reference);
    if (!sameOutcome(a, b, c)) {
      for (const t of c.traps) {
        const tc = t.code !== undefined ? substitute(t.code, setup) : null;
        if (tc !== null && sameOutcome(a, run(tc), c)) return miss(t.text, t.misconception);
      }
      const what = Object.entries(setup)
        .map(([k, v]) => `${k} = ${v}`)
        .join(', ');
      return miss(`Works here, but not when ${what}: make it work for any value.`, 'not-general');
    }
  }

  const feats = featuresOf(code);
  const missing = (c.mustUse ?? []).find((f) => !feats.has(f));
  if (missing !== undefined) return miss(`Right result: now do it with ${FEATURE_LABEL[missing]}.`, 'missing-construct');
  const banned = (c.mustNotUse ?? []).find((f) => feats.has(f));
  if (banned !== undefined) return miss(`Right result: now do it without ${FEATURE_LABEL[banned]}.`, 'missing-construct');
  return { correct: true, outcome: assisted ? 'assisted' : 'success', explanation: c.why };
}
