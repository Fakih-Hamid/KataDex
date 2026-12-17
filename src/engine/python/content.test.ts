import { describe, expect, it } from 'vitest';
import { skillsFile } from '../../content/schema.ts';
import skillsJson from '../../content/skills/python.json';
import { manifest, skillsForModule } from '../../content/manifest/index.ts';
import { PY_MODULES, PY_TEMPLATES, challengeForScenario, listScenarioIds, parseScenarioId, primaryTemplate } from './katas';
import { runPython } from './run';

const parsed = skillsFile.parse(skillsJson);

/**
 * Each answer replayed on the engine: `before + answer + after` must print `out`.
 * `wrap` prints every answer line (for answers that are expressions).
 */
const REPLAYS: Readonly<Record<string, { before?: string; after?: string; wrap?: boolean; out: string }>> = {
  'python.names.assign': { before: 'a, b = 1, 2\n', after: '\nprint(total, a, b)', out: '0 2 1\n' },
  'python.numbers.division': { before: 'n, d = 7, 2\n', after: '\nprint(q, r)', out: '3 1\n' },
  'python.types.check': { before: 'value = 7\n', after: '\nprint(type(value), isinstance(value, int))', out: "<class 'int'> True\n" },
  'python.types.convert': { before: 'text = "42"\n', after: '\nprint(n + 1, label + "!")', out: '43 42!\n' },
  'python.fstring.basic': { before: 'name, score = "user", 7\n', wrap: true, out: 'user scored 7 points\n' },
  'python.fstring.format-spec': { before: 'price, item = 3.14159, "tea"\n', wrap: true, out: '3.14\ntea       3.14\n' },
  'python.str.split-join': { before: 'line = "a,b,c"\n', after: '\nprint(parts, " | ".join(parts))', out: "['a', 'b', 'c'] a | b | c\n" },
  'python.str.index-slice': { before: 'word = "python"\n', wrap: true, out: 'p\nn\nyt\n' },
  'python.str.methods': { before: 'text = "  Hi There "\n', after: '\nprint(f"[{text}]")', out: '[hi there]\n' },
  'python.list.append': { before: 'squares = []\nn = 3\n', after: '\nprint(squares)', out: '[9]\n' },
  'python.loop.for': { before: 'prices = [1, 2, 3]\ntotal = 0\n', after: '\nprint(total)', out: '6\n' },
  'python.loop.range': { after: '\n    print(i, end=" ")\nprint()', out: '1 2 3 4 5 6 7 8 9 10 \n' },
  'python.list.index': { before: 'fruits = ["fig", "lime", "kiwi"]\n', wrap: true, out: 'fig\nkiwi\n' },
  'python.list.alias': { before: 'a = [1]\n', after: '\nb.append(2)\nprint(a, c, a is b, a is c)', out: '[1, 2] [1] True False\n' },
  'python.loop.while': { before: 'count = 3\n', after: '\nprint(count)', out: '0\n' },
  'python.if.elif-else': { before: 'score = 72\n', after: '\nprint(grade)', out: 'pass\n' },
  'python.bool.truthiness': { before: 'items = [0]\n', out: 'not empty\n' },
  'python.compare.eq-vs-is': { before: 'a = [1]\nb = [1]\nx = None\n', after: '\nprint(a == b, a is b, x is None)', out: 'True False True\n' },
  'python.bool.and-or': { before: 'age, member = 20, True\n', after: '\n    print("ok")', out: 'ok\n' },
  'python.function.def-return': { after: '\nprint(area(3, 4))', out: '12\n' },
  'python.function.print-vs-return': { before: 'def double(x):\n    ', after: '\nprint(double(4))', out: '8\n' },
  'python.function.default-args': { after: '\n    return f"{greeting}, {name}!"\nprint(greet("user"), greet("lab", "Hi"))', out: 'Hello, user! Hi, lab!\n' },
  'python.function.scope': { before: 'count = 1\n', after: '\nbump()\nprint(count)', out: '1\n' },
  'python.function.arguments': { before: 'def total(price, qty):\n    return price * qty\nprice, qty = 3, 4\n', after: '\nprint(total(price, qty), total(qty=4, price=3))', out: '12 12\n' },
  'python.dict.lookup': { before: 'prices = {"cake": 5}\n', after: '\nprint(prices)', out: "{'cake': 5, 'juice': 4}\n" },
  'python.dict.count': { before: 'counts = {}\nfor w in "a b a".split():\n    ', after: '\nprint(counts)', out: "{'a': 2, 'b': 1}\n" },
  'python.dict.items': { before: 'stock = {"figs": 2}\n', after: '\n    print(name, qty)', out: 'figs 2\n' },
  'python.dict.missing-key': { before: 'stock = {"tea": 1}\nitem = "jam"\n', after: '\n    print("yes")\nprint(stock.get(item, 0))', out: '0\n' },
  'python.comprehension.list': { before: 'nums = [1, 2, 3, 4]\n', wrap: true, out: '[20, 40]\n' },
  'python.slice.step': { before: 's = "abcde"\n', wrap: true, out: 'ace\nedcba\nbcd\n' },
  'python.sort.key': { before: 'words = ["bb", "a", "ccc"]\n', wrap: true, out: "['ccc', 'bb', 'a']\n" },
  'python.sort.sorted-vs-sort': { before: 'scores = [3, 1, 2]\n', after: '\nprint(ranked, scores)', out: '[1, 2, 3] [1, 2, 3]\n' },
  'python.comprehension.dict': { before: 'names = ["tea", "jam"]\n', wrap: true, out: "{'tea': 3, 'jam': 3}\n" },
  'python.error.name-error': { before: 'message = "ready"\n', out: 'ready\n' },
  'python.error.type-error': { before: 'age = 24\n', wrap: true, out: 'Next year: 25\n' },
  'python.error.index-error': { before: 'queue = ["a", "b"]\n', out: 'a\nb\n' },
  'python.error.key-error': { before: 'stock = {"tea": 2}\nitem = "colour"\n', wrap: true, out: '0\n' },
};

describe('python skills content', () => {
  it('validates, uses the python-lab profile and real documentation sources', () => {
    expect(parsed.track).toBe('python');
    expect(parsed.skills.length).toBeGreaterThanOrEqual(32);
    for (const s of parsed.skills) {
      expect(s.id.startsWith('python.')).toBe(true);
      expect(s.intents.en.length, s.id).toBeGreaterThanOrEqual(4);
      expect(s.intents.fr.length, s.id).toBeGreaterThanOrEqual(2);
      expect(s.answers).toHaveLength(1);
      const a = s.answers[0]!;
      expect(a.profile).toBe('python-lab');
      expect(a.verification).toBe('partial-simulation');
      expect(a.sources.length).toBeGreaterThan(0);
      for (const src of a.sources) expect(src.url.startsWith('https://docs.python.org/3/'), src.url).toBe(true);
      expect(a.tryScene?.engine).toBe('python');
    }
  });

  it('every template belongs to a skill of the file, in the same module', () => {
    const ids = new Map(parsed.skills.map((s) => [s.id, s]));
    for (const t of PY_TEMPLATES) {
      const s = ids.get(t.skillId);
      expect(s, t.skillId).toBeDefined();
      expect(s?.moduleIds).toContain(t.module);
    }
  });

  it('try scenes and review scenarios exist, train the skill, and name a misconception', () => {
    const known = new Set(listScenarioIds());
    for (const s of parsed.skills) {
      const tryId = s.answers[0]!.tryScene!.scenarioId;
      expect(known.has(tryId), tryId).toBe(true);
      expect(parseScenarioId(tryId)?.template).toBe(primaryTemplate(s.id));
      expect(s.reviewScenarios.length).toBeGreaterThanOrEqual(3);
      for (const rs of s.reviewScenarios) {
        expect(rs.engine).toBe('python');
        expect(rs.scenarioId.startsWith('py')).toBe(true);
        expect(known.has(rs.scenarioId), rs.scenarioId).toBe(true);
        const c = challengeForScenario(rs.scenarioId)!;
        expect(c.skillId).toBe(s.id);
        expect(c.traps.some((tr) => tr.misconception.length > 0)).toBe(true);
      }
    }
  });

  it('every module P01–P08 is reached through skill moduleIds', () => {
    for (const m of PY_MODULES) expect(skillsForModule(m, parsed.skills).length, m).toBeGreaterThanOrEqual(4);
    for (const m of manifest.modules.filter((x) => x.track === 'python')) {
      expect(m.skillIds).toEqual([]);
      expect(m.scenarioIds).toEqual([]);
    }
  });

  it('replays every answer on the engine', () => {
    for (const s of parsed.skills) {
      const answer = s.answers[0]!.answer;
      if (s.id === 'python.traceback.last-line') {
        const r = runPython('print(1 / 0)\n');
        expect(answer.startsWith(r.error!.lastLine)).toBe(true);
        continue;
      }
      const rp = REPLAYS[s.id];
      expect(rp, `no replay for ${s.id}`).toBeDefined();
      if (!rp) continue;
      const body = rp.wrap ? answer.split('\n').map((l) => `print(${l})`).join('\n') : answer;
      const r = runPython(`${rp.before ?? ''}${body}${rp.after ?? ''}\n`);
      expect(r.error?.traceback ?? r.stop?.kind ?? null, s.id).toBeNull();
      expect(r.stdout, s.id).toBe(rp.out);
    }
  });
});
