/** P08 · Read a traceback and fix it. */
import type { ChallengeSpec, ChallengeTemplate } from '../challenge';
import { L, q } from './p01';

const LAST_LINE: readonly Pick<ChallengeSpec, 'code' | 'traps'>[] = [
  {
    code: L('def average(values):', '    return sum(values) / len(values)', '', 'print(average([]))'),
    traps: [
      { label: 'IndexError: list index out of range', misconception: 'empty-means-index-error', text: 'Nothing is indexed here: dividing by len([]), which is 0, fails.' },
      { label: "TypeError: unsupported operand type(s) for /: 'int' and 'list'", misconception: 'guessed-type-error', text: 'sum([]) is 0, an int: the problem is the divisor, 0.' },
    ],
  },
  {
    code: L('stock = {"tea": 3}', 'item = "milk"', 'print(stock[item])'),
    traps: [
      { label: "NameError: name 'milk' is not defined", misconception: 'key-is-name', text: '"milk" is a str key, not a variable: a missing key raises KeyError.' },
      { label: 'IndexError: list index out of range', misconception: 'dict-is-list', text: 'A dict lookup with a missing key raises KeyError, not IndexError.' },
    ],
  },
  {
    code: L('items = ["tea", "jam"]', 'print("Items: " + len(items))'),
    traps: [
      { label: "TypeError: unsupported operand type(s) for +: 'int' and 'str'", misconception: 'operand-order', text: 'The str is on the left, so Python says it can only concatenate str.' },
      { label: 'SyntaxError: invalid syntax', misconception: 'syntax-vs-runtime', text: 'The code is valid Python: the error happens while it runs.' },
    ],
  },
];

export const P08: readonly ChallengeTemplate[] = [
  {
    id: 'p08-last-line',
    module: 'P08',
    skillId: 'python.traceback.last-line',
    build: (r) => {
      const p = r.pick(LAST_LINE);
      return {
        kind: 'predict',
        goal: 'Predict: which line does the traceback end with?',
        code: p.code,
        ask: 'error',
        traps: p.traps,
        hints: ['Read the code as Python would, line by line.', 'Which operation cannot work with these values?', 'The last line is: ErrorType: what went wrong.'],
        why: 'The last traceback line names the error type and the reason: read it first.',
      };
    },
  },
  {
    id: 'p08-which-line',
    module: 'P08',
    skillId: 'python.traceback.last-line',
    build: (r) => {
      const a = r.pick([12, 30, 45]);
      const b = r.pick([20, 8, 16]);
      return {
        kind: 'predict',
        goal: 'Predict: where does the traceback say it failed?',
        code: L('def unit_price(total, count):', '    return total / count', '', `prices = [${a}, ${b}]`, `counts = [${r.pick([2, 3, 5])}, 0]`, 'for i in range(2):', '    print(unit_price(prices[i], counts[i]))'),
        ask: 'error-line',
        traps: [
          { label: 'line 7, in <module>', misconception: 'first-file-line', text: 'The last File line is where it failed; the lines above it are the callers.' },
          { label: 'line 5, in <module>', misconception: 'blames-the-data', text: 'counts holds the 0, but nothing fails until it is used to divide.' },
          { label: 'line 6, in <module>', misconception: 'blames-the-loop', text: 'The loop runs fine; the division inside unit_price fails.' },
        ],
        hints: ['A traceback lists calls from the outside in.', 'The last "File … line N" entry is the line that raised.', 'Look for the division by count.'],
        why: 'Read a traceback bottom-up: the last File line is where it broke.',
      };
    },
  },
  {
    id: 'p08-name-error',
    module: 'P08',
    skillId: 'python.error.name-error',
    build: (r) => {
      const [name, typo, value] = r.pick([
        ['message', 'mesage', '"ready"'],
        ['total', 'totl', '42'],
        ['count', 'cuont', '7'],
        ['colour', 'color', '"red"'],
      ] as const);
      return {
        kind: 'fix',
        goal: 'Fix the NameError so the program prints the value',
        code: L(`${name} = ${value}`, `print(${typo})`),
        solution: L(`${name} = ${value}`, `print(${name})`),
        vary: [{ [name]: '"x"' }],
        traps: [{ code: L(`${name} = ${value}`, `print(${q(typo)})`), misconception: 'quote-the-name', text: 'Quotes print the text itself; use the variable name, spelled right.' }],
        hints: ['Read the last line of the traceback.', 'NameError means: this name was never assigned.', `Python even suggests it: use ${name}.`],
        why: 'NameError means a name was never assigned: usually a typo. "Did you mean" helps.',
      };
    },
  },
  {
    id: 'p08-type-error',
    module: 'P08',
    skillId: 'python.error.type-error',
    build: (r) => {
      const age = r.int(19, 60);
      return {
        kind: 'fix',
        goal: `Fix the TypeError so it prints "Next year: ${age + 1}"`,
        code: L(`age = ${age}`, 'print("Next year: " + age + 1)'),
        solution: L(`age = ${age}`, 'print("Next year: " + str(age + 1))'),
        vary: [{ age: '9' }],
        traps: [
          { code: L(`age = ${age}`, 'print("Next year: " + str(age) + str(1))'), misconception: 'concat-digits', text: 'Add the numbers first, then convert: str(age + 1).' },
          { code: L(`age = ${age}`, 'print("Next year: " + str(age))'), misconception: 'forgot-plus-one', text: 'Keep the + 1: next year is age + 1.' },
        ],
        hints: ['Read the last line: str and int do not mix in +.', 'Compute age + 1 first, then turn it into text.', 'print("Next year: " + str(age + 1)) or an f-string.'],
        why: 'Python never mixes str and int in +: convert with str() or use an f-string.',
      };
    },
  },
  {
    id: 'p08-index-error',
    module: 'P08',
    skillId: 'python.error.index-error',
    build: (r) => {
      const items = r.sample(['tea', 'jam', 'pie', 'fig', 'oat'], 3);
      const head = `queue = [${items.map(q).join(', ')}]`;
      return {
        kind: 'fix',
        goal: 'Fix the loop so it prints all three items, in order',
        code: L(head, 'for i in range(1, len(queue) + 1):', '    print(queue[i])'),
        solution: L(head, 'for i in range(len(queue)):', '    print(queue[i])'),
        vary: [{ queue: '["x", "y"]' }],
        traps: [
          { code: L(head, 'for i in range(1, len(queue)):', '    print(queue[i])'), misconception: 'skips-first', text: 'Indexes start at 0: range(len(queue)) visits every item.' },
          { code: L(head, 'for i in range(len(queue) + 1):', '    print(queue[i])'), misconception: 'one-past-end', text: 'range(len(queue)) already stops at the last index.' },
        ],
        hints: ['The traceback points at queue[i]: which i is too big?', 'Valid indexes are 0 to len(queue) - 1.', 'for i in range(len(queue)):  (or simply: for item in queue:)'],
        why: 'range(len(xs)) gives exactly the valid indexes 0 … len - 1.',
      };
    },
  },
  {
    id: 'p08-key-error',
    module: 'P08',
    skillId: 'python.error.key-error',
    build: (r) => {
      const [t, m] = [r.int(1, 9), r.int(1, 9)];
      const head = [`stock = {"tea": ${t}, "milk": ${m}}`, `item = ${q(r.pick(['coffee', 'juice', 'sugar']))}`];
      return {
        kind: 'fix',
        goal: 'Fix it: print the count, or 0 when the item is missing',
        code: L(...head, 'print(stock[item])'),
        solution: L(...head, 'print(stock.get(item, 0))'),
        vary: [{ item: '"tea"' }, { item: '"jam"' }],
        traps: [
          { code: L(...head, 'print(stock.get(item))'), misconception: 'get-without-default', text: 'get(item) gives None when missing: pass the default, get(item, 0).' },
          { code: L(...head, 'print(0)'), misconception: 'hard-coded-zero', text: 'Print the real count when the item exists: stock.get(item, 0).' },
        ],
        hints: ["KeyError: '…' names the missing key.", 'd.get(key, default) returns default for a missing key.', 'print(stock.get(item, 0))'],
        why: 'd.get(key, default) handles a missing key without a KeyError.',
      };
    },
  },
];
