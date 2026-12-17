/**
 * Public entry point: run a program, get its trace, output, error and final variables.
 * Display ids are renumbered in order of first appearance so learners see #1, #2, #3…
 */
import type { Module } from './ast';
import { LabStop, PyError } from './errors';
import { Interp, MAX_STEPS, MAX_TRACE } from './interp';
import { parse } from './parser';
import type { ErrorInfo, HeapSnap, RunResult, StopInfo, TraceStep, ValueSnap } from './trace';

export interface RunOptions {
  /** Record the step-by-step trace (default true). Grading runs can skip it. */
  trace?: boolean;
  maxSteps?: number;
  maxTrace?: number;
}

function sourceLine(src: string, line: number): string {
  return (src.replace(/\r\n?/g, '\n').split('\n')[line - 1] ?? '').trim();
}

function errorInfo(err: PyError, src: string): ErrorInfo {
  const lines = ['Traceback (most recent call last):'];
  const isSyntax = err.pyType === 'SyntaxError' || err.pyType === 'IndentationError';
  if (isSyntax) {
    lines.length = 0;
    lines.push(`  File "main.py", line ${String(err.line)}`);
    const text = sourceLine(src, err.line);
    if (text !== '') lines.push(`    ${text}`);
  } else {
    const frames = err.frames.length > 0 ? err.frames : [{ name: '<module>', line: err.line }];
    for (const f of frames) {
      lines.push(`  File "main.py", line ${String(f.line)}, in ${f.name}`);
      const text = sourceLine(src, f.line);
      if (text !== '') lines.push(`    ${text}`);
    }
  }
  const last = err.lastLine();
  lines.push(last);
  const frames = isSyntax ? [] : err.frames.length > 0 ? err.frames : [{ name: '<module>', line: err.line }];
  return { type: err.pyType, message: err.pyMessage, lastLine: last, line: err.line, traceback: lines.join('\n'), frames };
}

/** Renumbers heap ids by first appearance across the whole trace. */
function renumber(trace: TraceStep[]): TraceStep[] {
  const map = new Map<number, number>();
  const id = (raw: number) => {
    let d = map.get(raw);
    if (d === undefined) {
      d = map.size + 1;
      map.set(raw, d);
    }
    return d;
  };
  const v = (x: ValueSnap): ValueSnap => (x.k === 'ref' ? { k: 'ref', id: id(x.id) } : x);
  return trace.map((s) => {
    const frames = s.frames.map((f) => {
      const vars = f.vars.map((x) => ({ name: x.name, value: v(x.value) }));
      return f.ret !== undefined ? { ...f, vars, ret: v(f.ret) } : { ...f, vars };
    });
    const heap: HeapSnap[] = s.heap.map((h) => {
      const nid = id(h.id);
      switch (h.type) {
        case 'list':
        case 'tuple':
          return { ...h, id: nid, items: h.items.map(v) };
        case 'dict':
          return { ...h, id: nid, entries: h.entries.map((e) => ({ key: v(e.key), value: v(e.value) })) };
        case 'class':
        case 'instance':
          return { ...h, id: nid, attrs: h.attrs.map((a) => ({ name: a.name, value: v(a.value) })) };
        default:
          return { ...h, id: nid };
      }
    });
    return { ...s, frames, heap };
  });
}

export function runPython(src: string, opts: RunOptions = {}): RunResult {
  const it = new Interp({ trace: opts.trace ?? true, maxSteps: opts.maxSteps ?? MAX_STEPS, maxTrace: opts.maxTrace ?? MAX_TRACE });
  let mod: Module;
  try {
    mod = parse(src);
  } catch (e) {
    if (e instanceof PyError) return { ok: false, stdout: '', trace: [], truncated: false, error: errorInfo(e, src), stop: null, vars: {}, steps: 0 };
    if (e instanceof LabStop) return { ok: false, stdout: '', trace: [], truncated: false, error: null, stop: { kind: e.kind, what: e.what, line: e.line }, vars: {}, steps: 0 };
    return { ok: false, stdout: '', trace: [], truncated: false, error: null, stop: { kind: 'unsupported', what: 'this program', line: 0 }, vars: {}, steps: 0 };
  }

  let error: ErrorInfo | null = null;
  let stop: StopInfo | null = null;
  const trace = it.trace;
  try {
    it.execBlock(mod.body);
    if (opts.trace !== false) trace.push(it.snapshot('end', it.lastLine));
  } catch (e) {
    if (e instanceof PyError) {
      const c = it.capturedOf(e) ?? it.capture(e);
      error = errorInfo(e, src);
      if (c.snapshot) trace.push(c.snapshot);
    } else if (e instanceof LabStop) {
      stop = { kind: e.kind, what: e.what, line: e.line || it.lastLine };
      if (opts.trace !== false) trace.push(it.snapshot('end', stop.line));
    } else if (e instanceof RangeError) {
      // The host's own stack ran out: treat it like Python's recursion limit.
      stop = { kind: 'recursion', what: '', line: it.lastLine };
    } else {
      stop = { kind: 'unsupported', what: 'this program', line: it.lastLine };
    }
  }

  const vars: Record<string, string> = {};
  // A class's __repr__ may run program code here: it must not add trace steps after the end.
  it.quiet = true;
  const { out, steps } = it;
  for (const [name, v] of it.globals.vars) {
    if (name.startsWith('__')) continue;
    try {
      vars[name] = it.repr(v);
    } catch {
      vars[name] = '…';
    }
  }
  return { ok: error === null && stop === null, stdout: out, trace: renumber(trace), truncated: it.truncated, error, stop, vars, steps };
}
