/** P07 · Comprehensions, slicing and sorting. */
import type { ChallengeTemplate } from '../challenge';
import { L, q } from './p01';

const WORDSETS = [
  ['fig', 'banana', 'kiwi', 'apricot'],
  ['sun', 'planet', 'moon', 'comet'],
  ['red', 'yellow', 'blue', 'green'],
  ['oak', 'birch', 'willow', 'pine'],
];

export const P07: readonly ChallengeTemplate[] = [
  {
    id: 'p07-listcomp',
    module: 'P07',
    skillId: 'python.comprehension.list',
    build: (r) => {
      const nums = r.sample([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5).sort((a, b) => a - b);
      const k = r.pick([10, 3, 100]);
      const head = `nums = [${nums.join(', ')}]`;
      return {
        kind: 'write',
        goal: 'Rewrite evens as one list comprehension (same output)',
        code: L(head, 'evens = []', 'for n in nums:', '    if n % 2 == 0:', `        evens.append(n * ${k})`, 'print(evens)'),
        solution: L(head, `evens = [n * ${k} for n in nums if n % 2 == 0]`, 'print(evens)'),
        vary: [{ nums: '[2, 3, 4]' }],
        mustUse: ['listcomp'],
        mustNotUse: ['append'],
        traps: [
          { code: L(head, `evens = [n * ${k} for n in nums]`, 'print(evens)'), misconception: 'comprehension-missing-filter', text: 'Add the filter at the end: … for n in nums if n % 2 == 0.' },
          { code: L(head, 'evens = [n for n in nums if n % 2 == 0]', 'print(evens)'), misconception: 'comprehension-missing-transform', text: `The expression before for is what goes in: n * ${k}.` },
        ],
        hints: ['[expression for n in nums if condition]', `The expression is n * ${k}; the condition is n % 2 == 0.`, `evens = [n * ${k} for n in nums if n % 2 == 0]`],
        why: '[expr for x in xs if test] builds the list in one expression.',
      };
    },
  },
  {
    id: 'p07-slice',
    module: 'P07',
    skillId: 'python.slice.step',
    build: (r) => {
      const w = r.pick(['abcdefg', 'python', 'kitchen', 'planets', 'garden']);
      const every2 = [...w].filter((_, i) => i % 2 === 0).join('');
      const rev = [...w].reverse().join('');
      const mid = w.slice(1, -1);
      return {
        kind: 'predict',
        goal: 'Predict: what do [::2], [::-1] and [1:-1] give?',
        code: L(`s = ${q(w)}`, 'print(s[::2], s[::-1], s[1:-1])'),
        traps: [
          { code: L(`print(${q([...w].filter((_, i) => i % 2 === 1).join(''))}, ${q(rev)}, ${q(mid)})`), misconception: 'step-starts-at-second', text: 's[::2] starts at index 0 and takes every second item.' },
          { code: L(`print(${q(every2)}, ${q(w)}, ${q(mid)})`), misconception: 'negative-step-ignored', text: 'A step of -1 walks backwards: s[::-1] is reversed.' },
          { code: L(`print(${q(every2)}, ${q(rev)}, ${q(w.slice(1))})`), misconception: 'negative-stop-included', text: 's[1:-1] stops before the last item: both ends are cut.' },
        ],
        hints: ['[start:stop:step], with blanks meaning "from the edge".', 'A negative step walks from the end.', '-1 as stop means "before the last item".'],
        why: 'start:stop:step: stop is excluded, a negative step walks backwards.',
      };
    },
  },
  {
    id: 'p07-sort-key',
    module: 'P07',
    skillId: 'python.sort.key',
    build: (r) => {
      const words = r.shuffle(r.pick(WORDSETS));
      const head = `words = [${words.map(q).join(', ')}]`;
      return {
        kind: 'write',
        goal: 'Print the words sorted by length, longest first',
        code: L(head, 'print(sorted(words))'),
        solution: L(head, 'print(sorted(words, key=len, reverse=True))'),
        vary: [{ words: '["aa", "b", "ccc"]' }],
        mustUse: ['sorted-key'],
        traps: [
          { code: L(head, 'print(sorted(words, reverse=True))'), misconception: 'reverse-without-key', text: 'Without key=len, sorted compares the text alphabetically.' },
          { code: L(head, 'print(sorted(words, key=len))'), misconception: 'forgot-reverse', text: 'key=len sorts shortest first: add reverse=True.' },
        ],
        hints: ['sorted() takes a key: a function applied to each item.', 'key=len compares lengths; reverse=True puts the biggest first.', 'sorted(words, key=len, reverse=True)'],
        why: 'key= chooses what to compare; reverse=True flips the order.',
      };
    },
  },
  {
    id: 'p07-sort-none',
    module: 'P07',
    skillId: 'python.sort.sorted-vs-sort',
    build: (r) => {
      const xs = r.sample([12, 7, 30, 18, 5, 21, 9], 4);
      const head = `scores = [${xs.join(', ')}]`;
      return {
        kind: 'fix',
        goal: 'Fix it so ranked holds the scores sorted from low to high',
        code: L(head, 'ranked = scores.sort()', 'print(ranked)'),
        solution: L(head, 'ranked = sorted(scores)', 'print(ranked)'),
        check: { stdout: true, vars: ['ranked'] },
        vary: [{ scores: '[3, 1, 2]' }],
        traps: [
          { code: L(head, 'ranked = scores.sort()', 'print(ranked)'), misconception: 'sort-returns-none', text: 'list.sort() sorts in place and returns None; sorted() returns a new list.' },
          { code: L(head, 'ranked = sorted(scores, reverse=True)', 'print(ranked)'), misconception: 'wrong-direction', text: 'Low to high is the default order: no reverse needed.' },
        ],
        hints: ['Run it: ranked is None.', 'scores.sort() changes scores and returns None.', 'ranked = sorted(scores)'],
        why: 'sorted(xs) returns a new list; xs.sort() sorts xs itself and returns None.',
      };
    },
  },
  {
    id: 'p07-dictcomp',
    module: 'P07',
    skillId: 'python.comprehension.dict',
    build: (r) => {
      const words = r.sample(['tea', 'cake', 'jam', 'bread', 'pie', 'soup'], 3);
      const asDict = `{${words.map((w) => `'${w}': ${String(w.length)}`).join(', ')}}`;
      return {
        kind: 'predict',
        goal: 'Predict: what does this dict comprehension build?',
        code: L(`names = [${words.map(q).join(', ')}]`, 'lengths = {n: len(n) for n in names}', 'print(lengths)'),
        traps: [
          { code: L(`print([${words.map((w) => `('${w}', ${String(w.length)})`).join(', ')}])`), misconception: 'dict-vs-list-comp', text: 'Braces with key: value make a dict, not a list of pairs.' },
          { code: L(`print({${words.map((w) => `${String(w.length)}: '${w}'`).join(', ')}})`), misconception: 'key-value-swapped', text: 'The part before the colon is the key: here the name.' },
          { label: `{'names': ${String(words.length)}}`, misconception: 'comprehension-runs-once', text: 'The comprehension runs once per name in the list.' },
        ],
        hints: ['{key: value for item in items}', 'The key is n, the value is len(n).', `Expected keys: ${words.join(', ')}.`],
        why: `{k: v for x in xs} builds a dict in one expression: here ${asDict}.`,
      };
    },
  },
];
