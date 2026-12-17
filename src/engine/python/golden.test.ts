/**
 * Golden tests: what the lab prints must be what CPython 3.12 prints for the same program.
 * Expected values are written by hand and kept to cases whose CPython output is certain.
 */
import { describe, expect, it } from 'vitest';
import { runPython } from './run';

const L = (...lines: string[]) => lines.join('\n') + '\n';

const OUTPUT: readonly [string, string, string][] = [
  ['print basics', L('print("hello", 42, 3.5, True, None)'), 'hello 42 3.5 True None\n'],
  ['sep and end', L('print(1, 2, 3, sep="-", end="!")', 'print()'), '1-2-3!\n'],
  ['int arithmetic', L('print(7 // 2, -7 // 2, 7 % 3, -7 % 3, 2 ** 10, 7 / 2)'), '3 -4 1 2 1024 3.5\n'],
  ['big int', L('print(2 ** 100)'), '1267650600228229401496703205376\n'],
  ['float repr', L('print(0.1 + 0.2, 1 / 3, 10 / 2, 1e16, 1e-5, 2.5e-3, 123456789.0)'), '0.30000000000000004 0.3333333333333333 5.0 1e+16 1e-05 0.0025 123456789.0\n'],
  ['round half even', L('print(round(2.5), round(3.5), round(-0.5), round(2.675, 2), round(1234, -2))'), '2 4 0 2.67 1200\n'],
  ['bool arithmetic', L('print(True + True, True * 3, 1 == 1.0, 0.1 + 0.2 == 0.3)'), '2 3 True False\n'],
  ['chained comparison', L('x = 5', 'print(1 < x < 10, 1 < x > 6, x == 5 == 5.0)'), 'True False True\n'],
  ['and / or return operands', L('print(0 or "default", "a" and "b", None or 0, [] and 1)'), 'default b 0 []\n'],
  ['truthiness', L('print(bool(""), bool("0"), bool([]), bool([0]), bool(0.0), bool(None), bool({}))'), 'False True False True False False False\n'],
  ['str repr quotes', L('print(repr("it\'s"), repr(\'say "hi"\'), repr("a\\nb"), ["x", "y"])'), '"it\'s" \'say "hi"\' \'a\\nb\' [\'x\', \'y\']\n'],
  ['str methods', L('s = "  Hello, World  "', 'print(s.strip().lower(), s.strip().upper().replace("L", "_"), s.count("l"), s.strip().startswith("He"))'), 'hello, world HE__O, WOR_D 3 True\n'],
  ['split and join', L('print("a,b,,c".split(","), " a  b ".split(), "-".join(["x", "y", "z"]), "a b c".split(" ", 1))'), "['a', 'b', '', 'c'] ['a', 'b'] x-y-z ['a', 'b c']\n"],
  ['find and index', L('s = "banana"', 'print(s.find("an"), s.rfind("an"), s.find("x"), s.index("n"))'), '1 3 -1 2\n'],
  ['indexing and slicing', L('s = "python"', 'xs = [10, 20, 30, 40, 50]', 'print(s[0], s[-1], s[1:4], s[::-1], xs[1:-1], xs[::2], xs[-2:], xs[10:])'), 'p n yth nohtyp [20, 30, 40] [10, 30, 50] [40, 50] []\n'],
  ['f-string specs', L('x = 3.14159', 'n = 42', 'name = "tea"', 'print(f"{x:.2f}|{n:>5}|{n:<4}|{name:^7}|{n:05d}|{1234567:,}|{0.25:.0%}|{x:8.3f}|")'), '3.14|   42|42  |  tea  |00042|1,234,567|25%|   3.142|\n'],
  ['f-string debug and repr', L('name = "tea"', 'print(f"{name=}", f"{name!r}", f"{{braces}}", f"{3 + 4}")'), "name='tea' 'tea' {braces} 7\n"],
  ['format exact rounding', L('print(f"{2.675:.2f} {0.125:.2f} {0.375:.2f} {2.5:.0f} {1.5:.0f}")'), '2.67 0.12 0.38 2 2\n'],
  ['str.format', L('print("{} + {} = {}".format(1, 2, 3), "{0}{1}{0}".format("a", "b"), "{x:>4}".format(x=7))'), '1 + 2 = 3 aba    7\n'],
  ['list methods', L('xs = [3, 1, 2]', 'xs.append(5)', 'xs.insert(0, 9)', 'print(xs, xs.pop(), xs.index(1), xs.count(9))', 'xs.sort()', 'print(xs)', 'xs.reverse()', 'xs.remove(9)', 'print(xs, len(xs))'), '[9, 3, 1, 2] 5 2 1\n[1, 2, 3, 9]\n[3, 2, 1] 3\n'],
  ['sort returns None', L('xs = [2, 1]', 'print(xs.sort(), xs, sorted([3, 1, 2], reverse=True))'), 'None [1, 2] [3, 2, 1]\n'],
  ['sorted with key is stable', L('words = ["bb", "a", "ccc", "dd", "e"]', 'print(sorted(words, key=len))', 'print(sorted(words, key=len, reverse=True))'), "['a', 'e', 'bb', 'dd', 'ccc']\n['ccc', 'bb', 'dd', 'a', 'e']\n"],
  ['min max sum', L('xs = [4, -2, 7]', 'print(min(xs), max(xs), sum(xs), max("apple", "fig", key=len), min(3, 1, 2), abs(-4.5))'), '-2 7 9 apple 1 4.5\n'],
  ['enumerate and zip', L('for i, c in enumerate("ab", start=1):', '    print(i, c)', 'print(list(zip([1, 2, 3], "xy")))'), "1 a\n2 b\n[(1, 'x'), (2, 'y')]\n"],
  ['range', L('print(list(range(5)), list(range(2, 10, 3)), list(range(5, 0, -2)), range(3), len(range(0, 10, 3)))'), '[0, 1, 2, 3, 4] [2, 5, 8] [5, 3, 1] range(0, 3) 4\n'],
  ['tuples', L('t = (1,)', 'a, b = 1, 2', 'a, b = b, a', 'print(t, (), (1, 2) + (3,), a, b, type(t))'), "(1,) () (1, 2, 3) 2 1 <class 'tuple'>\n"],
  ['dicts', L('d = {"a": 1, "b": 2}', 'd["c"] = 3', 'd["a"] = 10', 'print(d, d.get("x"), d.get("x", 0), "a" in d, len(d))', 'print(list(d.keys()), list(d.values()), d.items())', 'print(d.pop("b"), d, d.setdefault("z", 26), d)'), "{'a': 10, 'b': 2, 'c': 3} None 0 True 3\n['a', 'b', 'c'] [10, 2, 3] dict_items([('a', 10), ('b', 2), ('c', 3)])\n2 {'a': 10, 'c': 3, 'z': 26} 26 {'a': 10, 'c': 3, 'z': 26}\n"],
  ['dict counting', L('counts = {}', 'for w in "a b a c a".split():', '    counts[w] = counts.get(w, 0) + 1', 'print(counts)'), "{'a': 3, 'b': 1, 'c': 1}\n"],
  ['comprehensions', L('xs = [1, 2, 3, 4, 5, 6]', 'print([x * x for x in xs if x % 2 == 0], {x: x * 10 for x in xs[:2]}, [(i, j) for i in range(2) for j in "ab"])', 'print(sum(x for x in xs))'), "[4, 16, 36] {1: 10, 2: 20} [(0, 'a'), (0, 'b'), (1, 'a'), (1, 'b')]\n21\n"],
  ['conditional expression and lambda', L('f = lambda x: x * 2', 'print(f(4), "even" if 4 % 2 == 0 else "odd", sorted([(2, "b"), (1, "z")], key=lambda p: p[1]))'), "8 even [(2, 'b'), (1, 'z')]\n"],
  ['functions and defaults', L('def greet(name, greeting="Hello"):', '    return f"{greeting}, {name}!"', 'print(greet("user"))', 'print(greet("guest", greeting="Hi"))'), 'Hello, user!\nHi, guest!\n'],
  ['shared mutable default', L('def add(x, items=[]):', '    items.append(x)', '    return items', 'print(add(1), add(2))'), '[1, 2] [1, 2]\n'],
  ['aliasing', L('a = [1, 2]', 'b = a', 'b.append(3)', 'c = a.copy()', 'c.append(4)', 'print(a, b, c, a is b, a is c, a == [1, 2, 3])'), '[1, 2, 3] [1, 2, 3] [1, 2, 3, 4] True False True\n'],
  ['augmented assignment on a list keeps the object', L('a = [1]', 'b = a', 'a += [2]', 'a = a + [3]', 'print(a, b)'), '[1, 2, 3] [1, 2]\n'],
  ['global and local', L('count = 1', 'def bump():', '    global count', '    count += 1', 'def shadow():', '    count = 100', '    return count', 'bump()', 'print(shadow(), count)'), '100 2\n'],
  ['recursion', L('def fact(n):', '    return 1 if n <= 1 else n * fact(n - 1)', 'print(fact(20))'), '2432902008176640000\n'],
  ['while break continue else', L('i = 0', 'while i < 10:', '    i += 1', '    if i % 2:', '        continue', '    if i > 6:', '        break', '    print(i)', 'else:', '    print("no break")', 'for x in []:', '    pass', 'else:', '    print("empty")'), '2\n4\n6\nempty\n'],
  ['try except else finally', L('try:', '    x = int("12")', 'except ValueError:', '    print("bad")', 'else:', '    print("ok", x)', 'finally:', '    print("done")'), 'ok 12\ndone\n'],
  ['exception message', L('try:', '    {}["k"]', 'except KeyError as e:', '    print("missing", e, repr(e))', 'try:', '    raise ValueError("custom")', 'except (TypeError, ValueError) as e:', '    print(type(e), e)'), "missing 'k' KeyError('k')\n<class 'ValueError'> custom\n"],
  ['types', L('print(type(1), type(1.0), type("1"), type(True), type(None), type([]), type({}), isinstance(True, int), isinstance(1, (str, float)))'), "<class 'int'> <class 'float'> <class 'str'> <class 'bool'> <class 'NoneType'> <class 'list'> <class 'dict'> True False\n"],
  ['conversions', L('print(int("42") + 1, int(" -7 "), int(3.9), float("2.5"), str(10) + "!", int("ff", 16), list("ab"))'), "43 -7 3 2.5 10! 255 ['a', 'b']\n"],
  ['nested lists repr', L('grid = [[0] * 2 for _ in range(2)]', 'grid[0][1] = 5', 'print(grid)', 'xs = [1]', 'xs.append(xs)', 'print(xs)'), '[[0, 5], [0, 0]]\n[1, [...]]\n'],
  ['__name__', L('if __name__ == "__main__":', '    print("main")'), 'main\n'],
  ['star args in calls', L('xs = [1, 2, 3]', 'print(*xs, sep=", ")'), '1, 2, 3\n'],
];

const ERRORS: readonly [string, string, string, number][] = [
  ['str + int', L('print("a" + 1)'), 'TypeError: can only concatenate str (not "int") to str', 1],
  ['int + str', L('x = 1', 'print(x + "a")'), "TypeError: unsupported operand type(s) for +: 'int' and 'str'", 2],
  ['list + int', L('print([1] + 1)'), 'TypeError: can only concatenate list (not "int") to list', 1],
  ['str * str', L('print("a" * "b")'), "TypeError: can't multiply sequence by non-int of type 'str'", 1],
  ['len of int', L('len(5)'), "TypeError: object of type 'int' has no len()", 1],
  ['not callable', L('x = 5', 'x()'), "TypeError: 'int' object is not callable", 2],
  ['not subscriptable', L('x = None', 'x[0]'), "TypeError: 'NoneType' object is not subscriptable", 2],
  ['not iterable', L('for c in 5:', '    pass'), "TypeError: 'int' object is not iterable", 1],
  ['str item assignment', L('s = "abc"', 's[0] = "x"'), "TypeError: 'str' object does not support item assignment", 2],
  ['list index type', L('xs = [1]', 'xs["0"]'), 'TypeError: list indices must be integers or slices, not str', 2],
  ['comparison', L('print(1 < "2")'), "TypeError: '<' not supported between instances of 'int' and 'str'", 1],
  ['too many args', L('def f(a):', '    return a', 'f(1, 2)'), 'TypeError: f() takes 1 positional argument but 2 were given', 3],
  ['missing arg', L('def total(price, qty):', '    return price * qty', 'total(3)'), "TypeError: total() missing 1 required positional argument: 'qty'", 3],
  ['missing args', L('def f(a, b, c):', '    pass', 'f()'), "TypeError: f() missing 3 required positional arguments: 'a', 'b', and 'c'", 3],
  ['unexpected kwarg', L('def f(a):', '    pass', 'f(b=1)'), "TypeError: f() got an unexpected keyword argument 'b'", 3],
  ['unhashable', L('d = {[1]: 2}'), "TypeError: unhashable type: 'list'", 1],
  ['index error', L('xs = [1, 2]', 'print(xs[2])'), 'IndexError: list index out of range', 2],
  ['string index error', L('print("ab"[5])'), 'IndexError: string index out of range', 1],
  ['pop empty', L('[].pop()'), 'IndexError: pop from empty list', 1],
  ['key error', L('d = {"a": 1}', 'print(d["x"])'), "KeyError: 'x'", 2],
  ['key error int', L('d = {}', 'd[3]'), 'KeyError: 3', 2],
  ['zero division', L('print(10 / 0)'), 'ZeroDivisionError: division by zero', 1],
  ['int literal', L('int("abc")'), "ValueError: invalid literal for int() with base 10: 'abc'", 1],
  ['float literal', L('float("x1")'), "ValueError: could not convert string to float: 'x1'", 1],
  ['list.remove', L('[1].remove(2)'), 'ValueError: list.remove(x): x not in list', 1],
  ['list.index', L('[1].index(3)'), 'ValueError: 3 is not in list', 1],
  ['unpack', L('a, b = [1, 2, 3]'), 'ValueError: too many values to unpack (expected 2)', 1],
  ['name error', L('print(x)'), "NameError: name 'x' is not defined", 1],
  ['name error suggestion', L('print(pritn)'), "NameError: name 'pritn' is not defined. Did you mean: 'print'?", 1],
  ['name error suggests a variable', L('message = "hi"', 'print(mesage)'), "NameError: name 'mesage' is not defined. Did you mean: 'message'?", 2],
  ['unbound local', L('n = 1', 'def f():', '    print(n)', '    n = 2', 'f()'), "UnboundLocalError: cannot access local variable 'n' where it is not associated with a value", 3],
  ['attribute error', L('xs = []', 'xs.push(1)'), "AttributeError: 'list' object has no attribute 'push'", 2],
  ['attribute suggestion', L('"a".uper()'), "AttributeError: 'str' object has no attribute 'uper'. Did you mean: 'upper'?", 1],
  ['dict attribute', L('d = {}', 'd.append(1)'), "AttributeError: 'dict' object has no attribute 'append'", 2],
  ['raise', L('raise ValueError("bad value")'), 'ValueError: bad value', 1],
  ['assert', L('assert 1 == 2, "nope"'), 'AssertionError: nope', 1],
  ['error inside a function', L('def f(x):', '    return x[3]', '', 'f([1])'), 'IndexError: list index out of range', 2],
];

const SYNTAX: readonly [string, string, string, number][] = [
  ['missing colon', L('if True', '    print(1)'), "SyntaxError: expected ':'", 1],
  ['missing colon after def', L('def f()', '    pass'), "SyntaxError: expected ':'", 1],
  ['= in condition', L('x = 1', 'if x = 1:', '    pass'), "SyntaxError: invalid syntax. Maybe you meant '==' or ':=' instead of '='?", 2],
  ['unterminated string', L('x = 1', 'print("hi)'), 'SyntaxError: unterminated string literal (detected at line 2)', 2],
  ['never closed', L('print((1, 2)', 'x = 3'), "SyntaxError: '(' was never closed", 1],
  ['unmatched', L('print(1))'), "SyntaxError: unmatched ')'", 1],
  ['missing indented block', L('for i in range(3):', 'print(i)'), "IndentationError: expected an indented block after 'for' statement on line 1", 2],
  ['missing block after def', L('def f():', 'return 1'), 'IndentationError: expected an indented block after function definition on line 1', 2],
  ['unexpected indent', L('x = 1', '    y = 2'), 'IndentationError: unexpected indent', 2],
  ['unindent mismatch', L('if True:', '        x = 1', '    y = 2'), 'IndentationError: unindent does not match any outer indentation level', 3],
  ['print statement', L('print "hello"'), "SyntaxError: Missing parentheses in call to 'print'. Did you mean print(...)?", 1],
  ['missing comma', L('xs = [1 2]'), 'SyntaxError: invalid syntax. Perhaps you forgot a comma?', 1],
  ['assign to literal', L('5 = x'), "SyntaxError: cannot assign to literal here. Maybe you meant '==' instead of '='?", 1],
  ['return outside function', L('return 5'), "SyntaxError: 'return' outside function", 1],
  ['break outside loop', L('break'), "SyntaxError: 'break' outside loop", 1],
  ['else without if', L('else:', '    pass'), 'SyntaxError: invalid syntax', 1],
];

describe('golden: output matches CPython 3.12', () => {
  for (const [name, code, out] of OUTPUT) {
    it(name, () => {
      const r = runPython(code);
      expect(r.error?.traceback ?? null).toBeNull();
      expect(r.stop).toBeNull();
      expect(r.stdout).toBe(out);
    });
  }
});

describe('golden: runtime errors match the last traceback line', () => {
  for (const [name, code, last, line] of ERRORS) {
    it(name, () => {
      const r = runPython(code);
      expect(r.ok).toBe(false);
      expect(r.error?.lastLine).toBe(last);
      expect(r.error?.line).toBe(line);
      expect(r.error?.traceback.startsWith('Traceback (most recent call last):')).toBe(true);
      expect(r.error?.traceback.endsWith(last)).toBe(true);
    });
  }
});

describe('golden: syntax errors', () => {
  for (const [name, code, last, line] of SYNTAX) {
    it(name, () => {
      const r = runPython(code);
      expect(r.error?.lastLine).toBe(last);
      expect(r.error?.line).toBe(line);
      expect(r.trace).toHaveLength(0);
    });
  }
});

describe('traceback text', () => {
  it('lists the frames outermost first with their source lines', () => {
    const r = runPython(L('def unit(total, count):', '    return total / count', '', 'print(unit(6, 0))'));
    expect(r.error?.traceback).toBe(
      ['Traceback (most recent call last):', '  File "main.py", line 4, in <module>', '    print(unit(6, 0))', '  File "main.py", line 2, in unit', '    return total / count', 'ZeroDivisionError: division by zero'].join('\n'),
    );
    expect(r.error?.frames).toEqual([
      { name: '<module>', line: 4 },
      { name: 'unit', line: 2 },
    ]);
  });
});
