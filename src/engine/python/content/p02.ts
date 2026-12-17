/** P02 · Text and f-strings. */
import type { ChallengeTemplate } from '../challenge';
import { L, q } from './p01';

const ITEMS = ['tea', 'cake', 'soup', 'rice', 'jam', 'bread'];
const WORDS = ['python', 'kitchen', 'garden', 'planet', 'window', 'market', 'silver'];
const NAMES = ['user', 'guest', 'admin', 'team'];

export const P02: readonly ChallengeTemplate[] = [
  {
    id: 'p02-fstring',
    module: 'P02',
    skillId: 'python.fstring.basic',
    build: (r) => {
      const name = r.pick(NAMES);
      const score = r.int(12, 99);
      return {
        kind: 'write',
        goal: `Print "${name} scored ${score} points" with an f-string`,
        code: L(`name = ${q(name)}`, `score = ${score}`, 'print(name, score)'),
        solution: L(`name = ${q(name)}`, `score = ${score}`, 'print(f"{name} scored {score} points")'),
        vary: [{ name: '"lab"', score: '7' }],
        mustUse: ['fstring'],
        traps: [
          { code: L(`name = ${q(name)}`, `score = ${score}`, 'print("{name} scored {score} points")'), misconception: 'missing-f-prefix', text: 'Without the f before the quote, the braces stay plain text.' },
          { code: L(`name = ${q(name)}`, `score = ${score}`, 'print(f"name scored score points")'), misconception: 'names-without-braces', text: 'Put each name inside { } so its value is inserted.' },
        ],
        hints: ['An f-string starts with f right before the quote.', 'Inside it, {name} is replaced by the value of name.', 'print(f"{name} scored {score} points")'],
        why: 'f"…{name}…" evaluates each {…} and inserts its text.',
      };
    },
  },
  {
    id: 'p02-format-spec',
    module: 'P02',
    skillId: 'python.fstring.format-spec',
    build: (r) => {
      const price = r.pick(['3.14159', '2.71828', '9.87654', '1.41421', '6.28318']);
      const digits = r.pick([1, 2, 3]);
      return {
        kind: 'predict',
        goal: `Predict: what does f"{price:.${digits}f}" show?`,
        code: L(`price = ${price}`, `print(f"{price:.${digits}f}")`),
        traps: [
          { code: L(`price = ${price}`, 'print(price)'), misconception: 'spec-ignored', text: 'The format spec changes the display: :.Nf keeps N decimals.' },
          { code: L(`price = ${price}`, `print(f"{price:.${digits}g}")`), misconception: 'precision-is-total-digits', text: `.${digits}f counts digits after the point, not digits in total.` },
          { code: L(`price = ${price}`, `print(f"{price:.${digits + 1}f}")`), misconception: 'precision-off-by-one', text: `.${digits}f keeps exactly ${digits} digit${digits === 1 ? '' : 's'} after the point.` },
        ],
        hints: ['After the colon comes the format spec.', '.Nf means: fixed point with N decimals, rounded.', `Keep ${digits} decimal${digits === 1 ? '' : 's'} and round the next digit.`],
        why: '{x:.2f} rounds x to two decimals for display; x itself is unchanged.',
      };
    },
  },
  {
    id: 'p02-align',
    module: 'P02',
    skillId: 'python.fstring.format-spec',
    build: (r) => {
      const item = r.pick(ITEMS);
      const price = r.pick(['2.5', '4.25', '12.0', '7.75', '0.9']);
      const shown = `${item.padEnd(8)}${Number(price).toFixed(2).padStart(6)}`;
      return {
        kind: 'write',
        goal: `Print "${shown}": name in 8 columns, price in 6 with 2 decimals`,
        code: L(`item = ${q(item)}`, `price = ${price}`, 'print(f"{item} {price}")'),
        solution: L(`item = ${q(item)}`, `price = ${price}`, 'print(f"{item:<8}{price:>6.2f}")'),
        vary: [{ item: '"pie"', price: '3.5' }],
        mustUse: ['fstring'],
        traps: [
          { code: L(`item = ${q(item)}`, `price = ${price}`, 'print(f"{item:<8}{price:>6}")'), misconception: 'width-without-precision', text: 'Width alone keeps all decimals: add .2f after the width.' },
          { code: L(`item = ${q(item)}`, `price = ${price}`, 'print(f"{item:>8}{price:>6.2f}")'), misconception: 'align-direction', text: '< aligns left, > aligns right: the name goes left.' },
        ],
        hints: ['A spec can hold an alignment, a width and a precision.', '{item:<8} pads to 8 on the right; {price:>6.2f} pads on the left.', 'print(f"{item:<8}{price:>6.2f}")'],
        why: 'Format specs line up columns: < or > for alignment, a width, then .2f.',
      };
    },
  },
  {
    id: 'p02-split-join',
    module: 'P02',
    skillId: 'python.str.split-join',
    build: (r) => {
      const [a, b, c] = r.sample(ITEMS, 3) as [string, string, string];
      return {
        kind: 'fix',
        goal: `Print "${a} | ${b} | ${c}": split the line on its commas`,
        code: L(`line = "${a},${b},${c}"`, 'parts = line.split()', 'print(" | ".join(parts))'),
        solution: L(`line = "${a},${b},${c}"`, 'parts = line.split(",")', 'print(" | ".join(parts))'),
        vary: [{ line: '"x,y"' }],
        traps: [
          { code: L(`line = "${a},${b},${c}"`, 'parts = line.split()', 'print(" | ".join(parts))'), misconception: 'split-default-whitespace', text: 'split() with no argument splits on spaces: pass "," to split on commas.' },
          { code: L(`line = "${a},${b},${c}"`, 'parts = line.split(",")', 'print(parts)'), misconception: 'print-list-not-joined', text: 'join() turns the list back into one text with " | " between items.' },
        ],
        hints: ['Run it: the line was not cut at all.', 'split() needs to know the separator.', 'parts = line.split(",")'],
        why: 'split(",") cuts text into a list; " | ".join(list) glues it back.',
      };
    },
  },
  {
    id: 'p02-index',
    module: 'P02',
    skillId: 'python.str.index-slice',
    build: (r) => {
      const w = r.pick(WORDS);
      return {
        kind: 'predict',
        goal: 'Predict: what do word[0], word[-1] and word[1:3] print?',
        code: L(`word = ${q(w)}`, 'print(word[0], word[-1], word[1:3])'),
        traps: [
          { code: L(`print(${q(w[1] ?? '')}, ${q(w[w.length - 1] ?? '')}, ${q(w.slice(1, 3))})`), misconception: 'index-starts-at-one', text: 'Indexes start at 0: word[0] is the first letter.' },
          { code: L(`print(${q(w[0] ?? '')}, ${q(w[w.length - 1] ?? '')}, ${q(w.slice(1, 4))})`), misconception: 'slice-stop-included', text: 'The stop of a slice is excluded: word[1:3] has two letters.' },
          { code: L(`print(${q(w[0] ?? '')}, ${q(w[w.length - 2] ?? '')}, ${q(w.slice(1, 3))})`), misconception: 'negative-index-off-by-one', text: 'word[-1] is the last letter, not the one before it.' },
        ],
        hints: ['Number the letters from 0.', 'Negative indexes count from the end: -1 is the last.', 'A slice [1:3] takes indexes 1 and 2.'],
        why: 'Indexes start at 0, -1 is the last item, and a slice stops before its stop.',
      };
    },
  },
  {
    id: 'p02-methods',
    module: 'P02',
    skillId: 'python.str.methods',
    build: (r) => {
      const w = r.pick(['  Hello  ', ' Tea Time ', '  Lab Day']);
      const method = r.pick(['upper', 'lower']);
      const clean = method === 'upper' ? w.trim().toUpperCase() : w.trim().toLowerCase();
      return {
        kind: 'predict',
        goal: 'Predict: what does the last line print?',
        code: L(`text = ${q(w)}`, `text.strip().${method}()`, 'print(f"[{text}]")'),
        traps: [
          { code: L(`print(${q(`[${clean}]`)})`), misconception: 'str-methods-mutate', text: `Strings never change in place: strip() and ${method}() return new text.` },
          { code: L(`print(${q(`[${w.trim()}]`)})`), misconception: 'only-first-method-kept', text: 'No method result was stored: text is still the original.' },
        ],
        hints: ['Is the result of line 2 stored anywhere?', 'str methods return a new string; the old one stays.', 'text = text.strip()… would keep the change.'],
        why: 'Strings are immutable: keep a method result with text = text.strip().',
      };
    },
  },
];
