/** P06 · Dictionaries. */
import type { ChallengeTemplate } from '../challenge';
import { L, q } from './p01';

const SENTENCES = ['red blue red green blue red', 'tea cake tea tea jam', 'up down up up left', 'cat dog cat bird dog cat'];

export const P06: readonly ChallengeTemplate[] = [
  {
    id: 'p06-lookup',
    module: 'P06',
    skillId: 'python.dict.lookup',
    build: (r) => {
      const tea = r.int(2, 5);
      const cake = r.int(3, 8);
      const juice = r.int(2, 6);
      const start = `prices = {"tea": ${tea}, "cake": ${cake}}`;
      return {
        kind: 'write',
        goal: `Add "juice" at ${juice}, then print the price of cake`,
        code: L(start, '# add juice, then print the price of cake'),
        solution: L(start, `prices["juice"] = ${juice}`, 'print(prices["cake"])'),
        check: { stdout: true, vars: ['prices'] },
        traps: [
          { code: L(start, `prices.append(${juice})`, 'print(prices["cake"])'), misconception: 'dict-append', text: 'Dicts have no append: store with prices["juice"] = value.' },
          { code: L(start, `prices["juice"] = ${juice}`, 'print(prices[1])'), misconception: 'dict-by-position', text: 'Dicts are looked up by key ("cake"), not by position.' },
          { code: L(start, `prices["juice"] = ${juice}`, 'print(prices)'), misconception: 'print-whole-dict', text: 'Print only the value: prices["cake"].' },
        ],
        hints: ['d[key] = value stores a value under a key.', 'd[key] reads it back.', `prices["juice"] = ${juice} then print(prices["cake"])`],
        why: 'A dict maps keys to values: d[key] = v stores, d[key] reads.',
      };
    },
  },
  {
    id: 'p06-update',
    module: 'P06',
    skillId: 'python.dict.lookup',
    build: (r) => {
      const [a, b, c] = [r.int(1, 4), r.int(5, 9), r.int(10, 19)];
      return {
        kind: 'predict',
        goal: 'Predict: what does print(d) show?',
        code: L(`d = {"a": ${a}, "b": ${b}}`, `d["a"] = ${c}`, `d["c"] = ${a + b}`, 'print(d)'),
        traps: [
          { code: L(`print({'b': ${b}, 'a': ${c}, 'c': ${a + b}})`), misconception: 'update-moves-key', text: 'Updating a key keeps its place; new keys go at the end.' },
          { code: L(`print({'a': ${a}, 'b': ${b}, 'c': ${a + b}})`), misconception: 'assignment-ignored', text: 'd["a"] = … replaces the old value of "a".' },
          { label: `{'a': ${a}, 'b': ${b}, 'a': ${c}, 'c': ${a + b}}`, misconception: 'duplicate-keys', text: 'A key appears once: assigning again replaces its value.' },
        ],
        hints: ['A key can appear only once.', 'Assigning to an existing key replaces its value in place.', 'New keys are added at the end.'],
        why: 'Keys are unique: assigning to an existing key replaces its value, in place.',
      };
    },
  },
  {
    id: 'p06-count',
    module: 'P06',
    skillId: 'python.dict.count',
    build: (r) => {
      const s = r.pick(SENTENCES);
      const head = [`words = ${q(s)}.split()`, 'counts = {}', 'for w in words:'];
      return {
        kind: 'fix',
        goal: 'Fix the counter so it prints how many times each word appears',
        code: L(...head, '    counts[w] = counts[w] + 1', 'print(counts)'),
        solution: L(...head, '    counts[w] = counts.get(w, 0) + 1', 'print(counts)'),
        vary: [{ words: '"x y x".split()' }],
        traps: [
          { code: L(...head, '    counts[w] = 1', 'print(counts)'), misconception: 'reset-each-time', text: 'counts[w] = 1 resets the count; add 1 to the previous value.' },
          { code: L(...head, '    counts[w] = counts.get(w) + 1', 'print(counts)'), misconception: 'get-without-default', text: 'get(w) gives None for a new word: give a default, get(w, 0).' },
        ],
        hints: ['Read the KeyError: the first word is not in counts yet.', 'counts.get(w, 0) gives 0 for a word not seen yet.', 'counts[w] = counts.get(w, 0) + 1'],
        why: 'counts.get(w, 0) + 1 starts new words at 1 and adds to known ones.',
      };
    },
  },
  {
    id: 'p06-items',
    module: 'P06',
    skillId: 'python.dict.items',
    build: (r) => {
      const [a, p, m] = [r.int(1, 9), r.int(1, 9), r.int(1, 9)];
      const start = `stock = {"apples": ${a}, "pears": ${p}, "plums": ${m}}`;
      return {
        kind: 'write',
        goal: 'Print each line as "apples: 3" by looping over stock.items()',
        code: L(start, 'for name in stock:', '    print(name)'),
        solution: L(start, 'for name, qty in stock.items():', '    print(f"{name}: {qty}")'),
        vary: [{ stock: '{"figs": 1}' }],
        mustUse: ['items'],
        traps: [
          { code: L(start, 'for name, qty in stock:', '    print(f"{name}: {qty}")'), misconception: 'unpack-keys', text: 'Looping over a dict gives keys only; .items() gives (key, value) pairs.' },
          { code: L(start, 'for name in stock.items():', '    print(name)'), misconception: 'pair-not-unpacked', text: 'Each item is a (key, value) tuple: unpack it into two names.' },
        ],
        hints: ['.items() gives (key, value) pairs.', 'Unpack each pair: for name, qty in stock.items():', 'print(f"{name}: {qty}") inside the loop.'],
        why: 'for key, value in d.items() walks the pairs in insertion order.',
      };
    },
  },
  {
    id: 'p06-get',
    module: 'P06',
    skillId: 'python.dict.missing-key',
    build: (r) => {
      const [x, y] = [r.int(2, 30), r.int(2, 30)];
      const dflt = r.pick([0, -1, 99]);
      return {
        kind: 'predict',
        goal: 'Predict: what do the two get() calls print for a missing key?',
        code: L(`stock = {"tea": ${x}, "jam": ${y}}`, `print(stock.get("pie"), stock.get("pie", ${dflt}))`),
        traps: [
          { code: L(`print({"tea": ${x}}["pie"])`), misconception: 'get-raises', text: 'get() never raises: it returns None, or your default.' },
          { code: L(`print(${dflt}, ${dflt})`), misconception: 'get-default-is-zero', text: 'Without a default, get() returns None.' },
          { code: L('print(None, None)'), misconception: 'default-ignored', text: 'The second argument of get() is returned when the key is missing.' },
        ],
        hints: ['"pie" is not a key.', 'd.get(key) returns None when the key is missing.', 'd.get(key, default) returns default instead.'],
        why: 'd[key] raises KeyError for a missing key; d.get(key, default) does not.',
      };
    },
  },
];
