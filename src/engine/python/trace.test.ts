import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runPython } from './run';
import type { HeapSnap, TraceStep } from './trace';

const L = (...lines: string[]) => lines.join('\n') + '\n';

function varOf(step: TraceStep, name: string, frame = 0) {
  return step.frames[frame]?.vars.find((v) => v.name === name)?.value;
}

describe('trace', () => {
  it('records one step per executed line, then an end step', () => {
    const r = runPython(L('x = 1', 'y = x + 1', 'print(y)'));
    expect(r.trace.map((s) => [s.line, s.event])).toEqual([
      [1, 'line'],
      [2, 'line'],
      [3, 'line'],
      [3, 'end'],
    ]);
    // A step shows the state before its line runs.
    expect(varOf(r.trace[1]!, 'x')).toEqual({ k: 'prim', type: 'int', text: '1' });
    expect(varOf(r.trace[1]!, 'y')).toBeUndefined();
    expect(r.trace[3]!.stdoutLen).toBe(2);
    expect(r.vars).toEqual({ x: '1', y: '2' });
  });

  it('two names for one list point to the same object id', () => {
    const r = runPython(L('a = [1, 2]', 'b = a', 'b.append(3)', 'c = [1, 2, 3]'));
    const end = r.trace[r.trace.length - 1]!;
    const a = varOf(end, 'a');
    const b = varOf(end, 'b');
    const c = varOf(end, 'c');
    expect(a).toEqual({ k: 'ref', id: 1 });
    expect(b).toEqual(a);
    expect(c).toEqual({ k: 'ref', id: 2 });
    const list = end.heap.find((h) => h.id === 1) as Extract<HeapSnap, { type: 'list' | 'tuple' }>;
    expect(list.items.map((x) => (x.k === 'prim' ? x.text : '?'))).toEqual(['1', '2', '3']);
  });

  it('display ids follow first appearance (#1, #2…) even with temporary objects', () => {
    const r = runPython(L('tmp = [0] + [1]', 'xs = [9]'));
    const end = r.trace[r.trace.length - 1]!;
    expect(end.heap.map((h) => h.id)).toEqual([1, 2]);
  });

  it('function calls push a frame (call), return pops it with the value', () => {
    const r = runPython(L('def square(n):', '    return n * n', '', 'x = square(4)', 'print(x)'));
    const call = r.trace.find((s) => s.event === 'call')!;
    expect(call.line).toBe(1);
    expect(call.frames.map((f) => f.name)).toEqual(['<module>', 'square']);
    expect(varOf(call, 'n', 1)).toEqual({ k: 'prim', type: 'int', text: '4' });
    const ret = r.trace.find((s) => s.event === 'return')!;
    expect(ret.frames[1]?.ret).toEqual({ k: 'prim', type: 'int', text: '16' });
    const end = r.trace[r.trace.length - 1]!;
    expect(end.frames.map((f) => f.name)).toEqual(['<module>']);
    expect(end.heap.some((h) => h.type === 'function')).toBe(true);
  });

  it('an uncaught error ends with an exception step that keeps the failing frame', () => {
    const r = runPython(L('def f(xs):', '    return xs[5]', '', 'f([1, 2])'));
    const last = r.trace[r.trace.length - 1]!;
    expect(last.event).toBe('exception');
    expect(last.line).toBe(2);
    expect(last.frames.map((f) => f.name)).toEqual(['<module>', 'f']);
  });

  it('a for loop revisits its header line for every item and once more at the end', () => {
    const r = runPython(L('for i in range(2):', '    pass'));
    expect(r.trace.map((s) => s.line)).toEqual([1, 2, 1, 2, 1, 1]);
  });

  it('stops an infinite loop with the step budget', () => {
    const r = runPython(L('n = 0', 'while True:', '    n += 1'));
    expect(r.ok).toBe(false);
    expect(r.stop?.kind).toBe('steps');
    expect(r.truncated).toBe(true);
    expect(r.trace.length).toBeLessThanOrEqual(1002);
    expect(r.steps).toBeGreaterThan(20_000);
  });

  it('stops runaway values and work without hanging', () => {
    expect(runPython(L('s = "ab"', 'while True:', '    s = s + s')).stop?.kind).toBe('size');
    expect(runPython(L('x = 10 ** 10 ** 7')).stop?.kind).toBe('size');
    expect(runPython(L('xs = list(range(10 ** 7))')).stop?.kind).toMatch(/size|work/);
    expect(runPython(L('def f(n):', '    return f(n + 1)', 'f(0)')).error?.type).toBe('RecursionError');
  });

  it('explains what is outside the lab instead of crashing', () => {
    expect(runPython(L('import os')).stop).toEqual({ kind: 'unsupported', what: 'the os module', line: 1 });
    expect(runPython(L('class A(list):', '    pass')).stop?.what).toBe('subclassing built-in types like list');
    expect(runPython(L('s = {1, 2}')).stop?.what).toBe('sets');
    expect(runPython(L('x = input("age? ")')).stop?.kind).toBe('input');
    expect(runPython(L('open("f.txt")')).stop?.what).toBe('open()');
  });

  it('is deterministic', () => {
    const code = L('d = {}', 'for w in "b a b".split():', '    d[w] = d.get(w, 0) + 1', 'print(sorted(d.items()))');
    expect(JSON.stringify(runPython(code))).toBe(JSON.stringify(runPython(code)));
  });

  it('can skip the trace for grading runs', () => {
    const r = runPython(L('print(1)'), { trace: false });
    expect(r.trace).toHaveLength(0);
    expect(r.stdout).toBe('1\n');
  });
});

describe('security', () => {
  it('the engine never evaluates text as JavaScript', () => {
    const dir = __dirname;
    const files = [...readdirSync(dir), ...readdirSync(join(dir, 'content')).map((f) => join('content', f))].filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    for (const f of files) {
      const src = readFileSync(join(dir, f), 'utf8');
      expect(src, f).not.toMatch(/(?<![.\w])eval\(|new Function|Worker\(|importScripts|fetch\(|XMLHttpRequest|Math\.random|Date\.now/);
    }
  });
});
