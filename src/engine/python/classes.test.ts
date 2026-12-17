/**
 * Classes and imports: output must match CPython 3.12 (random excepted: the lab's generator is
 * seeded and reproducible, not CPython's Mersenne Twister, so only its properties are checked).
 */
import { describe, expect, it } from 'vitest';
import { runPython } from './run';

const L = (...lines: string[]) => lines.join('\n') + '\n';

const out = (src: string) => {
  const r = runPython(src);
  expect(r.error?.traceback ?? null).toBeNull();
  expect(r.stop).toBeNull();
  return r.stdout;
};

const lastLine = (src: string) => runPython(src).error?.lastLine;

const ANIMALS = L(
  'class Animal:',
  '    kind = "animal"',
  '    def __init__(self, name):',
  '        self.name = name',
  '    def speak(self):',
  '        return f"{self.name} makes a sound"',
  '    def __str__(self):',
  '        return f"{type(self).__name__}({self.name})"',
  '',
  'class Dog(Animal):',
  '    def __init__(self, name, tricks=0):',
  '        super().__init__(name)',
  '        self.tricks = tricks',
  '    def speak(self):',
  '        return super().speak() + ": Woof"',
);

describe('classes', () => {
  it('runs __init__, methods, instance and class attributes', () => {
    const src = L(
      'class Counter:',
      '    step = 1',
      '    def __init__(self, start):',
      '        self.n = start',
      '    def bump(self):',
      '        self.n += self.step',
      '        return self.n',
      'c = Counter(5)',
      'c.bump()',
      'print(c.bump(), c.n, Counter.step, c.step)',
      'Counter.step = 10',
      'print(c.bump())',
    );
    expect(out(src)).toBe('7 7 1 1\n17\n');
  });

  it('supports single inheritance, super() and overriding', () => {
    const src = ANIMALS + L('d = Dog("Rex", 3)', 'print(d.speak())', 'print(d, d.kind, d.tricks)', 'print(isinstance(d, Dog), isinstance(d, Animal), isinstance(d, object), isinstance(Animal("x"), Dog))', 'print(issubclass(Dog, Animal), type(d) == Dog, type(d).__name__)');
    expect(out(src)).toBe('Rex makes a sound: Woof\nDog(Rex) animal 3\nTrue True True False\nTrue True Dog\n');
  });

  it('uses __str__, __repr__, __eq__, __len__, __lt__ and operator dunders', () => {
    const src = L(
      'class V:',
      '    def __init__(self, x, y):',
      '        self.x, self.y = x, y',
      '    def __repr__(self):',
      '        return f"V({self.x}, {self.y})"',
      '    def __eq__(self, other):',
      '        return self.x == other.x and self.y == other.y',
      '    def __add__(self, other):',
      '        return V(self.x + other.x, self.y + other.y)',
      '    def __lt__(self, other):',
      '        return self.x < other.x',
      '    def __len__(self):',
      '        return 2',
      'a = V(1, 2)',
      'print(a, [a], str(a), f"{a}", a + V(3, 4), a == V(1, 2), a != V(1, 2), len(a))',
      'print(sorted([V(3, 0), V(1, 0)]), V(0, 0) in [V(0, 0)])',
    );
    expect(out(src)).toBe('V(1, 2) [V(1, 2)] V(1, 2) V(1, 2) V(4, 6) True False 2\n[V(1, 0), V(3, 0)] True\n');
  });

  it('prints the default repr and binds methods', () => {
    const r = runPython(L('class P:', '    def hi(self):', '        return "hi"', 'p = P()', 'print(p)', 'm = p.hi', 'print(m())', 'print(P)'));
    expect(r.stdout).toMatch(/^<__main__\.P object at 0x[0-9a-f]+>\nhi\n<class '__main__\.P'>\n$/);
  });

  it('gives CPython errors for common class mistakes', () => {
    expect(lastLine(L('class P:', '    def __init__(self, name):', '        self.name = name', 'P()'))).toBe("TypeError: P.__init__() missing 1 required positional argument: 'name'");
    expect(lastLine(L('class P:', '    def hi():', '        return 1', 'P().hi()'))).toBe('TypeError: P.hi() takes 0 positional arguments but 1 was given');
    expect(lastLine(L('class P:', '    pass', 'P(1)'))).toBe('TypeError: P() takes no arguments');
    expect(lastLine(L('class P:', '    def __init__(self):', '        self.name = 1', 'print(P().nme)'))).toBe("AttributeError: 'P' object has no attribute 'nme'. Did you mean: 'name'?");
    expect(lastLine(L('class P:', '    pass', 'print(P.x)'))).toBe("AttributeError: type object 'P' has no attribute 'x'");
  });

  it('shows the method frame by its name in the traceback', () => {
    const r = runPython(L('class P:', '    def boom(self):', '        return 1 / 0', 'P().boom()'));
    expect(r.error?.frames).toEqual([
      { name: '<module>', line: 4 },
      { name: 'boom', line: 3 },
    ]);
  });

  it('supports getattr, setattr, hasattr and del', () => {
    const src = L('class B:', '    pass', 'b = B()', 'setattr(b, "x", 1)', 'b.y = 2', 'print(getattr(b, "x"), hasattr(b, "y"), getattr(b, "z", 0))', 'del b.y', 'print(hasattr(b, "y"))');
    expect(out(src)).toBe('1 True 0\nFalse\n');
  });

  it('lets a program define and catch its own exceptions', () => {
    const src = L('class InsufficientFunds(ValueError):', '    pass', 'try:', '    raise InsufficientFunds("too poor")', 'except ValueError as e:', '    print("caught", e, type(e).__name__, isinstance(e, InsufficientFunds))');
    expect(out(src)).toBe('caught too poor InsufficientFunds True\n');
    expect(lastLine(L('class Oops(Exception):', '    pass', 'raise Oops("bad")'))).toBe('Oops: bad');
  });

  it('draws classes and instances in the memory view', () => {
    const r = runPython(ANIMALS + L('d = Dog("Rex")'));
    const end = r.trace[r.trace.length - 1]!;
    const inst = end.heap.find((h) => h.type === 'instance');
    const dog = end.heap.find((h) => h.type === 'class' && h.name === 'Dog');
    expect(inst).toMatchObject({ type: 'instance', cls: 'Dog', attrs: [{ name: 'name', value: { k: 'prim', text: "'Rex'" } }, { name: 'tricks', value: { k: 'prim', text: '0' } }] });
    expect(dog).toMatchObject({ type: 'class', base: 'Animal', methods: ['__init__', 'speak'] });
    const animal = end.heap.find((h) => h.type === 'class' && h.name === 'Animal');
    expect(animal).toMatchObject({ attrs: [{ name: 'kind', value: { k: 'prim', text: "'animal'" } }] });
    expect(r.vars.d).toMatch(/^<__main__\.Dog object at 0x[0-9a-f]+>$/);
  });

  it('keeps final-variable reprs out of the trace and the output', () => {
    const r = runPython(L('class P:', '    def __repr__(self):', '        print("side effect")', '        return "P!"', 'p = P()'));
    expect(r.vars.p).toBe('P!');
    expect(r.stdout).toBe('');
    expect(r.trace[r.trace.length - 1]?.event).toBe('end');
  });
});

describe('imports', () => {
  it('imports math in every form', () => {
    const src = L(
      'import math',
      'import math as m',
      'from math import sqrt, floor as fl',
      'print(math.sqrt(16), m.pi, sqrt(2), fl(3.7), math.ceil(3.2), math.gcd(12, 18), math.isqrt(17), math.factorial(5))',
      'print(math.pow(2, 10), math.fabs(-3), math.inf, math.floor(-2.5), math.log(math.e), math.log10(1000), math.hypot(3, 4))',
    );
    expect(out(src)).toBe('4.0 3.141592653589793 1.4142135623730951 3 4 6 4 120\n1024.0 3.0 inf -3 1.0 3.0 5.0\n');
  });

  it('raises math errors like CPython', () => {
    expect(lastLine(L('import math', 'math.sqrt(-1)'))).toBe('ValueError: math domain error');
    expect(lastLine(L('import math', 'math.sqr(4)'))).toBe("AttributeError: module 'math' has no attribute 'sqr'. Did you mean: 'sqrt'?");
  });

  it('provides string constants', () => {
    expect(out(L('import string', 'print(string.ascii_lowercase[:5], string.digits, string.ascii_uppercase[-1], len(string.punctuation))'))).toBe('abcde 0123456789 Z 32\n');
  });

  it('provides Counter, defaultdict and deque', () => {
    const src = L(
      'from collections import Counter, defaultdict, deque',
      'c = Counter("abracadabra")',
      'print(c.most_common(2), c["a"], c["z"])',
      'print(Counter([1, 1, 2]))',
      'g = defaultdict(list)',
      'g["x"].append(1)',
      'g["x"].append(2)',
      'print(g["x"], dict(g), isinstance(g, dict))',
      'q = deque([1, 2, 3])',
      'q.appendleft(0)',
      'q.append(4)',
      'print(q.popleft(), q.pop(), q, len(q))',
    );
    expect(out(src)).toBe("[('a', 5), ('b', 2)] 5 0\nCounter({1: 2, 2: 1})\n[1, 2] {'x': [1, 2]} True\n0 4 deque([1, 2, 3]) 3\n");
  });

  it('provides itertools basics', () => {
    const src = L(
      'from itertools import permutations, combinations, product, chain, accumulate',
      'print(list(permutations("ab")), list(combinations([1, 2, 3], 2)))',
      'print(list(product([0, 1], repeat=2)), list(chain([1], (2, 3))), list(accumulate([1, 2, 3])))',
    );
    expect(out(src)).toBe("[('a', 'b'), ('b', 'a')] [(1, 2), (1, 3), (2, 3)]\n[(0, 0), (0, 1), (1, 0), (1, 1)] [1, 2, 3] [1, 3, 6]\n");
  });

  it('keeps random reproducible and in range', () => {
    const src = L('import random', 'random.seed(42)', 'xs = [random.randint(1, 6) for _ in range(20)]', 'print(xs)', 'ys = [1, 2, 3, 4]', 'random.shuffle(ys)', 'print(sorted(ys), random.choice("abc") in "abc", 0 <= random.random() < 1)');
    const a = out(src);
    expect(a).toBe(out(src));
    const first = a.split('\n')[0] ?? '';
    const nums = (JSON.parse(first) as number[]);
    expect(nums).toHaveLength(20);
    expect(nums.every((n) => n >= 1 && n <= 6)).toBe(true);
    expect(a.split('\n')[1]).toBe('[1, 2, 3, 4] True True');
    // Same seed, same draws; another seed, other draws.
    const draw = (seed: number) => out(L('import random', `random.seed(${String(seed)})`, 'print([random.randint(1, 100) for _ in range(5)])'));
    expect(draw(1)).toBe(draw(1));
    expect(draw(1)).not.toBe(draw(2));
  });

  it('raises ModuleNotFoundError and ImportError for unknown names', () => {
    const r = runPython(L('import numpy'));
    expect(r.error?.lastLine).toBe("ModuleNotFoundError: No module named 'numpy'");
    expect(r.error?.line).toBe(1);
    expect(lastLine(L('from math import tau, sqroot'))).toBe("ImportError: cannot import name 'sqroot' from 'math' (unknown location)");
    expect(lastLine(L('try:', '    import pandas as pd', 'except ImportError:', '    print("no pandas")'))).toBeUndefined();
    expect(runPython(L('try:', '    import pandas as pd', 'except ImportError:', '    print("no pandas")')).stdout).toBe('no pandas\n');
  });

  it('stops on standard modules the lab leaves out', () => {
    expect(runPython(L('import time')).stop).toEqual({ kind: 'unsupported', what: 'the time module', line: 1 });
    expect(runPython(L('from os import path')).stop?.what).toBe('the os module');
  });

  it('binds imports locally inside a function', () => {
    expect(out(L('def f():', '    import math', '    return math.floor(2.5)', 'print(f())'))).toBe('2\n');
  });
});
