/** P04 · Decisions. */
import type { ChallengeTemplate } from '../challenge';
import { L } from './p01';

export const P04: readonly ChallengeTemplate[] = [
  {
    id: 'p04-branch',
    module: 'P04',
    skillId: 'python.if.elif-else',
    build: (r) => {
      const temp = r.int(26, 35);
      const body = ['if temp > 25:', '    print("hot")', 'elif temp > 15:', '    print("mild")', 'else:', '    print("cold")'];
      return {
        kind: 'predict',
        goal: `Predict: what does this print when temp is ${temp}?`,
        code: L(`temp = ${temp}`, ...body),
        traps: [
          { code: L('print("hot")', 'print("mild")'), misconception: 'all-true-branches-run', text: 'Only the first true branch runs; the elif is skipped after a match.' },
          { code: L('print("mild")'), misconception: 'last-match-wins', text: 'Tests run top to bottom and the first true one wins.' },
          { code: L('print("hot")', 'print("cold")'), misconception: 'else-always-runs', text: 'else runs only when every test above it was False.' },
        ],
        hints: ['Check the tests from the top.', `Is ${temp} > 25?`, 'The first true branch runs, then the whole chain is done.'],
        why: 'if / elif / else picks exactly one branch: the first whose test is True.',
      };
    },
  },
  {
    id: 'p04-grade',
    module: 'P04',
    skillId: 'python.if.elif-else',
    build: (r) => {
      const score = r.pick([95, 72, 31]);
      return {
        kind: 'write',
        goal: 'Print "top" for 90+, "pass" for 50+, else "retry" (use elif/else)',
        code: L(`score = ${score}`, 'if score >= 50:', '    print("pass")'),
        solution: L(`score = ${score}`, 'if score >= 90:', '    print("top")', 'elif score >= 50:', '    print("pass")', 'else:', '    print("retry")'),
        vary: [{ score: '95' }, { score: '72' }, { score: '31' }, { score: '90' }, { score: '50' }],
        mustUse: ['elif'],
        traps: [
          { code: L(`score = ${score}`, 'if score >= 50:', '    print("pass")', 'elif score >= 90:', '    print("top")', 'else:', '    print("retry")'), misconception: 'wrong-test-order', text: 'Test the highest bar first: 95 already passes score >= 50.' },
        ],
        hints: ['Three outcomes need if, elif and else.', 'Put the strictest test (>= 90) first.', 'if score >= 90: … elif score >= 50: … else: …'],
        why: 'Order matters: the first true test wins, so the strictest one goes first.',
      };
    },
  },
  {
    id: 'p04-truthy',
    module: 'P04',
    skillId: 'python.bool.truthiness',
    build: (r) => {
      const pool: [string, boolean][] = [
        ['[]', false],
        ['[0]', true],
        ['""', false],
        ['"0"', true],
        ['0', false],
        ['" "', true],
        ['{}', false],
        ['0.0', false],
        ['"False"', true],
        ['None', false],
      ];
      const falsy = r.pick(pool.filter(([, v]) => !v));
      const truthy = r.pick(pool.filter(([, v]) => v));
      const third = r.pick(pool.filter((p) => p !== falsy && p !== truthy));
      const picks = r.shuffle([falsy, truthy, third]);
      const exprs = picks.map(([lit]) => `bool(${lit})`).join(', ');
      const looksZero = (lit: string) => /^"?(0|False| )"?$/.test(lit) || lit === '[0]';
      return {
        kind: 'predict',
        goal: `Predict: what does print(${exprs}) show?`,
        code: L(`print(${exprs})`),
        traps: [
          { code: L(`print(${picks.map(([lit, v]) => (looksZero(lit) ? 'False' : v ? 'True' : 'False')).join(', ')})`), misconception: 'zero-looking-is-false', text: 'Only empty or zero values are False: "0", " " and [0] are not empty.' },
          { code: L(`print(${picks.map(() => 'True').join(', ')})`), misconception: 'everything-is-true', text: 'Empty containers, 0, 0.0 and None are False.' },
          { code: L(`print(${picks.map(([, v]) => (v ? 'False' : 'True')).join(', ')})`), misconception: 'truthiness-inverted', text: 'Something non-empty is True; empty or zero is False.' },
        ],
        hints: ['Ask: is it empty, zero or None?', 'Text with any character, even "0", is not empty.', 'A list holding 0 still holds one item.'],
        why: 'Empty, zero and None are falsy; everything else is truthy, "0" included.',
      };
    },
  },
  {
    id: 'p04-is',
    module: 'P04',
    skillId: 'python.compare.eq-vs-is',
    build: (r) => {
      const [x, y] = r.sample([1, 2, 3, 4, 5, 6, 7], 2) as [number, number];
      return {
        kind: 'predict',
        goal: 'Predict: what does print(a == b, a is b, a is c) show?',
        code: L(`a = [${x}, ${y}]`, `b = [${x}, ${y}]`, 'c = a', 'print(a == b, a is b, a is c)'),
        traps: [
          { code: L('print(True, True, True)'), misconception: 'is-means-equal', text: 'is asks "same object?", == asks "same value?": a and b are two lists.' },
          { code: L('print(False, False, True)'), misconception: 'eq-compares-identity', text: '== compares the contents: equal items make equal lists.' },
          { code: L('print(True, False, False)'), misconception: 'alias-is-copy', text: 'c = a makes c the same object, so a is c is True.' },
        ],
        hints: ['Count the list objects: two literals make two lists.', '== compares values; is compares identity (#id).', 'c = a adds a name, not a list.'],
        why: 'Use == to compare values; keep is for identity checks like x is None.',
      };
    },
  },
  {
    id: 'p04-and-or',
    module: 'P04',
    skillId: 'python.bool.and-or',
    build: (r) => {
      const age = r.pick([20, 15, 33]);
      const member = r.pick(['True', 'False']);
      return {
        kind: 'write',
        goal: 'Print "ok" only if age is 18 or more and member is True, else "no"',
        code: L(`age = ${age}`, `member = ${member}`, 'if age >= 18:', '    print("ok")', 'else:', '    print("no")'),
        solution: L(`age = ${age}`, `member = ${member}`, 'if age >= 18 and member:', '    print("ok")', 'else:', '    print("no")'),
        vary: [
          { age: '20', member: 'True' },
          { age: '20', member: 'False' },
          { age: '15', member: 'True' },
          { age: '18', member: 'True' },
        ],
        mustUse: ['and'],
        traps: [
          { code: L(`age = ${age}`, `member = ${member}`, 'if age >= 18 or member:', '    print("ok")', 'else:', '    print("no")'), misconception: 'or-instead-of-and', text: 'or needs one true test; both conditions must hold, so use and.' },
        ],
        hints: ['Both conditions must be true at once.', 'and is True only when both sides are True.', 'if age >= 18 and member:'],
        why: 'and needs both tests True; or needs at least one.',
      };
    },
  },
];
