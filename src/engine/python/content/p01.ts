/** P01 · Values, names and types. */
import type { ChallengeTemplate } from '../challenge';

export const L = (...lines: string[]) => lines.join('\n') + '\n';
export const q = (s: string) => JSON.stringify(s);

export const P01: readonly ChallengeTemplate[] = [
  {
    id: 'p01-rebind',
    module: 'P01',
    skillId: 'python.names.assign',
    build: (r) => {
      const a = r.int(2, 9);
      const d = r.int(2, 9);
      return {
        kind: 'predict',
        goal: 'Predict: what does print(a, b) show?',
        code: L(`a = ${a}`, 'b = a', `a = a + ${d}`, 'print(a, b)'),
        traps: [
          { code: L(`print(${a + d}, ${a + d})`), misconception: 'name-follows-name', text: 'b took the value a had then; rebinding a later does not move b.' },
          { code: L(`print(${a}, ${a})`), misconception: 'expression-not-stored', text: 'a = a + … computes a new value and binds a to it.' },
          { code: L(`print(${a}, ${a + d})`), misconception: 'swapped-names', text: 'Only a was rebound; b still holds the first value.' },
        ],
        hints: ['Follow each name line by line.', 'b = a binds b to the value a has right now.', `After line 3, a is ${a + d} and b is still ${a}.`],
        why: 'A name points to a value; rebinding one name never changes another.',
      };
    },
  },
  {
    id: 'p01-swap',
    module: 'P01',
    skillId: 'python.names.assign',
    build: (r) => {
      const [x, y] = r.sample([3, 4, 5, 6, 7, 8, 9, 12, 15], 2) as [number, number];
      return {
        kind: 'write',
        goal: `Swap the values so the program prints ${y} ${x}`,
        code: L(`a = ${x}`, `b = ${y}`, '# swap a and b here', 'print(a, b)'),
        solution: L(`a = ${x}`, `b = ${y}`, 'a, b = b, a', 'print(a, b)'),
        vary: [{ a: '1', b: '2' }],
        traps: [
          { code: L(`a = ${x}`, `b = ${y}`, 'a = b', 'b = a', 'print(a, b)'), misconception: 'swap-overwrites', text: 'a = b overwrote a before b could copy it: use a, b = b, a.' },
          { code: L(`a = ${x}`, `b = ${y}`, 'b = a', 'a = b', 'print(a, b)'), misconception: 'swap-overwrites', text: 'b = a overwrote b first: both names now hold one value.' },
        ],
        hints: ['Two plain assignments lose one value.', 'Python can assign two names at once from a tuple.', 'Write a, b = b, a on the empty line.'],
        why: 'a, b = b, a builds the pair (b, a) first, then unpacks it: nothing is lost.',
      };
    },
  },
  {
    id: 'p01-division',
    module: 'P01',
    skillId: 'python.numbers.division',
    build: (r) => {
      const d = r.pick([3, 4, 5]);
      const qn = r.int(2, 6);
      const rem = r.int(Math.ceil(d / 2), d - 1);
      const n = d * qn + rem;
      return {
        kind: 'predict',
        goal: `Predict: what does ${n} / ${d}, ${n} // ${d}, ${n} % ${d} print?`,
        code: L(`print(${n} / ${d}, ${n} // ${d}, ${n} % ${d})`),
        traps: [
          { code: L(`print(${n} // ${d}, ${n} // ${d}, ${n} % ${d})`), misconception: 'slash-is-integer', text: '/ always gives a float in Python 3, even with two ints.' },
          { code: L(`print(${n} / ${d}, round(${n} / ${d}), ${n} % ${d})`), misconception: 'floor-rounds', text: '// rounds down (floor); it does not round to the nearest.' },
          { code: L(`print(${n} / ${d}, ${n} // ${d}, ${n} // ${d})`), misconception: 'mod-is-quotient', text: '% gives the remainder, not the quotient.' },
        ],
        hints: ['Three operators, three different answers.', '/ is true division, // keeps the whole part, % keeps what is left.', `${n} = ${d} × ${qn} + ${rem}.`],
        why: '/ divides exactly, // floors, % is the remainder: n == d * (n // d) + n % d.',
      };
    },
  },
  {
    id: 'p01-type',
    module: 'P01',
    skillId: 'python.types.check',
    build: (r) => {
      const n = r.int(2, 9);
      const lits = [`"${n}"`, `${n}`, `${n}.0`, 'True'] as const;
      const types = ['str', 'int', 'float', 'bool'] as const;
      const i = r.int(0, 3);
      const texts: Record<string, string> = {
        str: 'Quotes make text: "7" is a str, even if it looks like a number.',
        int: 'A whole number without a point or quotes is an int.',
        float: 'A point makes a float: 7.0 is not an int.',
        bool: 'True and False are bool values, not text.',
      };
      return {
        kind: 'predict',
        goal: `Predict: what does type(value) print for value = ${lits[i] ?? ''}?`,
        code: L(`value = ${lits[i] ?? ''}`, 'print(type(value))'),
        traps: types
          .filter((_, j) => j !== i)
          .map((tn) => ({ code: L(`print(type(${lits[types.indexOf(tn)] ?? ''}))`), misconception: `confuses-${types[i] ?? ''}-with-${tn}`, text: texts[types[i] ?? 'str'] ?? '' })),
        hints: ['Look at how the value is written.', 'Quotes → str, a point → float, digits only → int.', 'type() prints <class \'…\'> with the type name.'],
        why: 'The way a literal is written decides its type; type() shows it.',
      };
    },
  },
  {
    id: 'p01-convert',
    module: 'P01',
    skillId: 'python.types.convert',
    build: (r) => {
      const qty = r.int(2, 5);
      const price = r.int(3, 9);
      return {
        kind: 'fix',
        goal: `Make total the number ${qty * price}: convert the text first`,
        code: L(`qty = "${qty}"`, `price = ${price}`, 'total = qty * price', 'print(total)'),
        solution: L(`qty = "${qty}"`, `price = ${price}`, 'total = int(qty) * price', 'print(total)'),
        check: { stdout: true, vars: ['total'] },
        vary: [{ qty: '"6"' }],
        traps: [
          { code: L(`qty = "${qty}"`, `price = ${price}`, 'total = qty * price', 'print(total)'), misconception: 'str-times-int-repeats', text: 'A str times an int repeats the text: convert with int() first.' },
          { code: L(`qty = "${qty}"`, `price = ${price}`, 'total = str(int(qty) * price)', 'print(total)'), misconception: 'still-text', text: 'total is text again: keep it a number.' },
        ],
        hints: ['Run it: the output repeats the digit.', 'qty holds text; int() turns text into a number.', 'total = int(qty) * price'],
        why: 'int("3") is the number 3: convert text before doing arithmetic.',
      };
    },
  },
  {
    id: 'p01-concat',
    module: 'P01',
    skillId: 'python.types.convert',
    build: (r) => {
      const age = r.int(19, 40);
      return {
        kind: 'fix',
        goal: `Fix the TypeError so the program prints ${age + 1}`,
        code: L(`age = "${age}"`, 'print(age + 1)'),
        solution: L(`age = "${age}"`, 'print(int(age) + 1)'),
        vary: [{ age: '"10"' }],
        traps: [
          { code: L(`age = "${age}"`, 'print(age + "1")'), misconception: 'concat-not-add', text: 'Text + text glues the digits; convert to int to add.' },
          { code: L(`age = "${age}"`, 'print(age, 1)'), misconception: 'print-two-values', text: 'That prints two values; add them as numbers instead.' },
        ],
        hints: ['Read the last line of the traceback.', 'age is a str; 1 is an int: Python will not mix them in +.', 'print(int(age) + 1)'],
        why: 'Python never converts silently: int(age) makes the + an addition.',
      };
    },
  },
];
