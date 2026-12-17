/** P03 · Lists and loops. */
import type { ChallengeTemplate } from '../challenge';
import { L } from './p01';

const FRUITS = ['apple', 'pear', 'plum', 'fig', 'kiwi', 'lime', 'date'];
const pyList = (xs: readonly (number | string)[]) => `[${xs.map((x) => (typeof x === 'string' ? `'${x}'` : String(x))).join(', ')}]`;

export const P03: readonly ChallengeTemplate[] = [
  {
    id: 'p03-append',
    module: 'P03',
    skillId: 'python.list.append',
    build: (r) => {
      const k = r.int(4, 6);
      const squares = Array.from({ length: k - 1 }, (_, i) => (i + 1) * (i + 1));
      const start = ['squares = []', `for n in range(1, ${k}):`];
      return {
        kind: 'write',
        goal: `Make squares end as ${pyList(squares)}`,
        code: L(...start, '    pass  # add n * n to squares', 'print(squares)'),
        solution: L(...start, '    squares.append(n * n)', 'print(squares)'),
        check: { vars: ['squares'] },
        mustUse: ['append'],
        traps: [
          { code: L(...start, '    squares = squares.append(n * n)', 'print(squares)'), misconception: 'append-returns-none', text: 'append() changes the list and returns None: do not assign its result.' },
          { code: L(...start, '    squares = [n * n]', 'print(squares)'), misconception: 'reassign-instead-of-append', text: 'squares = [...] replaces the list each time; append adds to it.' },
          { code: L(...start, '    squares.append(n)', 'print(squares)'), misconception: 'appended-wrong-value', text: 'Append n * n, the square, not n itself.' },
        ],
        hints: ['Replace pass with a line that grows the list.', 'list.append(x) adds x at the end of the same list.', 'squares.append(n * n)'],
        why: 'append() grows the same list object: step through and watch #1 gain a cell.',
      };
    },
  },
  {
    id: 'p03-for',
    module: 'P03',
    skillId: 'python.loop.for',
    build: (r) => {
      const xs = r.sample([2, 3, 4, 5, 6, 7, 8, 9], 3);
      const sum = xs.reduce((a, b) => a + b, 0);
      const partial = xs.map((_, i) => xs.slice(0, i + 1).reduce((a, b) => a + b, 0));
      return {
        kind: 'predict',
        goal: 'Predict: what does this loop print?',
        code: L('total = 0', `for x in ${pyList(xs)}:`, '    total = total + x', 'print(total)'),
        traps: [
          { code: L(`print(${String(xs[xs.length - 1])})`), misconception: 'loop-keeps-last', text: 'total = total + x adds each x; it does not keep only the last.' },
          { code: L(...partial.map((p) => `print(${String(p)})`)), misconception: 'print-inside-loop', text: 'print is not indented, so it runs once, after the loop.' },
          { code: L(`print(${String(sum - (xs[0] ?? 0))})`), misconception: 'loop-skips-first', text: 'for x in a list visits every item, the first one included.' },
        ],
        hints: ['Follow total through each pass.', 'The indented line runs once per item; print runs after.', `0 + ${xs.join(' + ')}`],
        why: 'The loop body runs once per item; print, outside the block, runs once.',
      };
    },
  },
  {
    id: 'p03-range',
    module: 'P03',
    skillId: 'python.loop.range',
    build: (r) => {
      const start = r.int(1, 3);
      const step = r.pick([1, 2, 3]);
      const stop = start + step * r.int(3, 4);
      const args = step === 1 ? `${start}, ${stop}` : `${start}, ${stop}, ${step}`;
      const vals = (s: number, e: number, st: number) => {
        const out: number[] = [];
        for (let i = s; i < e; i += st) out.push(i);
        return out;
      };
      return {
        kind: 'predict',
        goal: `Predict: what does list(range(${args})) print?`,
        code: L(`print(list(range(${args})))`),
        traps: [
          { code: L(`print(${pyList(vals(start, stop + 1, step))})`), misconception: 'range-includes-stop', text: 'range stops before the stop value: it is never included.' },
          { code: L(`print(${pyList(vals(0, stop, step))})`), misconception: 'range-starts-at-zero', text: 'With a start argument, range begins there, not at 0.' },
          { code: L(`print(${pyList(vals(start, stop, 1))})`), misconception: 'step-ignored', text: 'The third argument is the step between values.' },
        ],
        hints: ['range(start, stop, step).', 'It begins at start and stops before stop.', `Count from ${start} by ${step} while below ${stop}.`],
        why: 'range(start, stop, step) counts from start, by step, stopping before stop.',
      };
    },
  },
  {
    id: 'p03-index',
    module: 'P03',
    skillId: 'python.list.index',
    build: (r) => {
      const names = r.sample(FRUITS, 3);
      const list = `fruits = ${pyList(names)}`;
      return {
        kind: 'fix',
        goal: `Fix the IndexError so it prints the last fruit (${names[2] ?? ''})`,
        code: L(list, 'last = fruits[3]', 'print(last)'),
        solution: L(list, 'last = fruits[-1]', 'print(last)'),
        vary: [{ fruits: pyList(['a', 'b', 'c', 'd']) }],
        traps: [
          { code: L(list, 'last = fruits[len(fruits)]', 'print(last)'), misconception: 'index-equals-length', text: 'With 3 items the indexes are 0, 1, 2: the length is one past the end.' },
          { code: L(list, 'last = fruits[2]', 'print(last)'), misconception: 'hard-coded-index', text: 'fruits[2] only works for 3 items: fruits[-1] is always the last.' },
        ],
        hints: ['Count the indexes from 0.', 'The last valid index is len(fruits) - 1.', 'fruits[-1] is the last item, whatever the length.'],
        why: 'Valid indexes go from 0 to len - 1; -1 always names the last item.',
      };
    },
  },
  {
    id: 'p03-alias',
    module: 'P03',
    skillId: 'python.list.alias',
    build: (r) => {
      const [x, y, z] = r.sample([1, 2, 3, 4, 5, 6, 7, 8, 9], 3) as [number, number, number];
      return {
        kind: 'predict',
        goal: 'Predict: what does print(a) show after b.append(…)?',
        code: L(`a = [${x}, ${y}]`, 'b = a', `b.append(${z})`, 'print(a)'),
        traps: [
          { code: L(`print([${x}, ${y}])`), misconception: 'assignment-copies-list', text: 'b = a does not copy: both names point to one list (same #id).' },
          { code: L(`print([${z}])`), misconception: 'append-replaces', text: 'append adds at the end; it does not replace the list.' },
          { code: L('print(None)'), misconception: 'append-returns-list', text: 'append changes the list; a still names that list.' },
        ],
        hints: ['How many list objects are created here?', 'b = a makes b point to the same list as a.', 'Changing the list through b is visible through a.'],
        why: 'b = a shares one list: a change through b shows through a. Use a.copy() for two lists.',
      };
    },
  },
  {
    id: 'p03-while',
    module: 'P03',
    skillId: 'python.loop.while',
    build: (r) => {
      const n = r.int(3, 5);
      const lines = Array.from({ length: n }, (_, i) => String(n - i));
      return {
        kind: 'fix',
        goal: `Fix the loop so it prints ${lines.join(', ')}, then Go!`,
        code: L(`count = ${n}`, 'while count > 0:', '    print(count)', 'print("Go!")'),
        solution: L(`count = ${n}`, 'while count > 0:', '    print(count)', '    count = count - 1', 'print("Go!")'),
        vary: [{ count: '2' }],
        traps: [
          { code: L(`count = ${n}`, 'while count > 0:', '    print(count)', '    count = count + 1', 'print("Go!")'), misconception: 'loop-moves-away', text: 'count must move toward the stop: subtract 1, do not add.' },
          { code: L(`count = ${n}`, 'while count > 0:', '    print(count)', 'count = count - 1', 'print("Go!")'), misconception: 'update-outside-loop', text: 'Indent the update so it runs inside the loop, every pass.' },
        ],
        hints: ['Run it: the lab stops a loop that never ends.', 'The condition count > 0 must become False one day.', 'Add an indented count = count - 1 after print(count).'],
        why: 'A while loop needs a change inside it that makes the condition False.',
      };
    },
  },
];
