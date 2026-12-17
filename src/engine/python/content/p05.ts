/** P05 · Functions and the call stack. */
import type { ChallengeTemplate } from '../challenge';
import { L, q } from './p01';

export const P05: readonly ChallengeTemplate[] = [
  {
    id: 'p05-def',
    module: 'P05',
    skillId: 'python.function.def-return',
    build: (r) => {
      const [w1, h1, w2, h2] = [r.int(2, 9), r.int(2, 9), r.int(2, 9), r.int(2, 9)];
      const calls = [`print(area(${w1}, ${h1}))`, `print(area(${w2}, ${h2}))`];
      return {
        kind: 'write',
        goal: `Make area return w * h so it prints ${w1 * h1} then ${w2 * h2}`,
        code: L('def area(w, h):', '    pass  # return the area', '', ...calls),
        solution: L('def area(w, h):', '    return w * h', '', ...calls),
        mustUse: ['return'],
        traps: [
          { code: L('def area(w, h):', '    print(w * h)', '', ...calls), misconception: 'print-instead-of-return', text: 'print shows a value; return hands it back to the caller (so no None).' },
          { code: L('def area(w, h):', '    return w + h', '', ...calls), misconception: 'wrong-operation', text: 'The area is w * h, not w + h.' },
        ],
        hints: ['Replace pass with a return line.', 'return sends a value back to where the function was called.', 'return w * h'],
        why: 'Each call pushes a frame with w and h; return pops it and hands back the value.',
      };
    },
  },
  {
    id: 'p05-print-return',
    module: 'P05',
    skillId: 'python.function.print-vs-return',
    build: (r) => {
      const n = r.int(3, 12);
      return {
        kind: 'predict',
        goal: 'Predict: what does this program print?',
        code: L('def double(x):', '    print(x * 2)', '', `result = double(${n})`, 'print(result)'),
        traps: [
          { code: L(`print(${n * 2})`, `print(${n * 2})`), misconception: 'print-is-return', text: 'double prints but returns nothing, so result is None.' },
          { code: L('print(None)'), misconception: 'call-not-run', text: 'Calling double(…) runs its body, so its print happens first.' },
          { code: L(`print(${n * 2})`), misconception: 'result-not-printed', text: 'Two prints run: one inside double, one for result.' },
        ],
        hints: ['Two print calls will run.', 'A function without return gives back None.', `First ${n * 2} from inside double, then result.`],
        why: 'A function with no return statement returns None.',
      };
    },
  },
  {
    id: 'p05-default',
    module: 'P05',
    skillId: 'python.function.default-args',
    build: (r) => {
      const [a, b] = r.sample(['user', 'guest', 'team', 'lab'], 2) as [string, string];
      const word = r.pick(['Hi', 'Hey', 'Welcome']);
      return {
        kind: 'predict',
        goal: 'Predict: what do the two calls print?',
        code: L('def greet(name, greeting="Hello"):', '    return f"{greeting}, {name}!"', '', `print(greet(${q(a)}))`, `print(greet(${q(b)}, ${q(word)}))`),
        traps: [
          { code: L(`print("Hello, ${a}!")`, `print("Hello, ${b}!")`), misconception: 'default-always-used', text: 'A value you pass replaces the default.' },
          { code: L(`print("${word}, ${a}!")`, `print("${word}, ${b}!")`), misconception: 'default-changed-by-call', text: 'Each call starts again from the default; calls do not change it.' },
          { code: L(`print("Hello, ${a}!")`, `print("${b}, ${word}!")`), misconception: 'arguments-by-name', text: 'Arguments fill parameters in order: the second goes to greeting.' },
        ],
        hints: ['greeting has a default value.', 'The first call gives only name.', 'The second call gives greeting too, so it replaces the default.'],
        why: 'A default is used only when the call leaves that argument out.',
      };
    },
  },
  {
    id: 'p05-scope',
    module: 'P05',
    skillId: 'python.function.scope',
    build: (r) => {
      const c = r.int(1, 9);
      return {
        kind: 'predict',
        goal: 'Predict: what does print(count) show at the end?',
        code: L(`count = ${c}`, '', 'def bump():', '    count = 100', '    return count', '', 'bump()', 'print(count)'),
        traps: [
          { code: L('print(100)'), misconception: 'assignment-changes-global', text: 'Assigning inside a function makes a new local name; the global stays.' },
          { code: L('print(None)'), misconception: 'return-stored-automatically', text: 'The return value is thrown away: nothing stores it in count.' },
          { code: L(`print(${c + 1})`), misconception: 'function-increments', text: 'bump sets its own count to 100; it never adds to the global one.' },
        ],
        hints: ['Step through: watch the frames.', 'bump() gets its own frame with its own count.', 'The global frame keeps its count.'],
        why: 'A name assigned in a function is local to that call; the global one is untouched.',
      };
    },
  },
  {
    id: 'p05-args',
    module: 'P05',
    skillId: 'python.function.arguments',
    build: (r) => {
      const price = r.int(2, 9);
      const qty = r.int(2, 6);
      const def = ['def total(price, qty):', '    return price * qty', ''];
      return {
        kind: 'fix',
        goal: `Fix the call so it prints ${price * qty} (qty is ${qty})`,
        code: L(...def, `print(total(${price}))`),
        solution: L(...def, `print(total(${price}, ${qty}))`),
        traps: [
          { code: L(...def, `print(total(${price}, "${qty}"))`), misconception: 'quoted-number', text: 'A quoted number is text: pass the number itself.' },
          { code: L(...def, `print(total(${price}, ${qty}, 1))`), misconception: 'extra-argument', text: 'total takes exactly two arguments: price and qty.' },
        ],
        hints: ['Read the last line: which argument is missing?', 'total needs two values, in the order price, qty.', `print(total(${price}, ${qty}))`],
        why: 'Each parameter needs a value: arguments fill them in order.',
      };
    },
  },
];
