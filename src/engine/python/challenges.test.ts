import { describe, expect, it } from 'vitest';
import { buildChallenge, featuresOf, gradeCode, gradePredict, labelOf, substitute } from './challenge';
import { PY_MODULES, PY_TEMPLATES, challengeForScenario, kataChallenges, listScenarioIds, parseScenarioId, templatesForModule } from './katas';

const SEEDS = [0, 1, 2, 3, 7, 11];

describe('python challenge templates', () => {
  it('cover every module P01–P08 with 5 to 7 challenges each', () => {
    for (const m of PY_MODULES) {
      const n = templatesForModule(m).length;
      expect(n, m).toBeGreaterThanOrEqual(5);
      expect(n, m).toBeLessThanOrEqual(7);
    }
    const ids = PY_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('mix the three kinds inside each module', () => {
    for (const m of PY_MODULES) {
      const kinds = new Set(kataChallenges(m, 0).map((c) => c.kind));
      expect(kinds.has('predict'), m).toBe(true);
      expect(kinds.has('write') || kinds.has('fix'), m).toBe(true);
    }
  });

  for (const t of PY_TEMPLATES) {
    describe(t.id, () => {
      for (const seed of SEEDS) {
        it(`seed ${String(seed)}: one-line goal, three hints, a sound answer key`, () => {
          const c = buildChallenge(t, seed);
          expect(c.goal.length, c.goal).toBeLessThanOrEqual(80);
          expect(c.goal).not.toContain('\n');
          expect(c.hints).toHaveLength(3);
          expect(c.traps.length).toBeGreaterThan(0);
          expect(c.code.endsWith('\n')).toBe(true);
          if (c.kind === 'predict') {
            expect(c.options.length, JSON.stringify(c.options)).toBeGreaterThanOrEqual(3);
            expect(c.options.filter((o) => o.correct)).toHaveLength(1);
            expect(new Set(c.options.map((o) => o.label)).size).toBe(c.options.length);
            const right = c.options.find((o) => o.correct)!;
            expect(right.label).toBe(labelOf(c.expected, c.ask));
            expect(gradePredict(c, right.id, false).correct).toBe(true);
            for (const o of c.options.filter((x) => !x.correct)) {
              const g = gradePredict(c, o.id, false);
              expect(g.correct).toBe(false);
              expect(g.misconception, o.label).toBeDefined();
            }
          } else {
            const solution = c.solution!;
            expect(c.expected.error, solution).toBeNull();
            expect(c.expected.stop).toBeNull();
            const good = gradeCode(c, solution, false);
            expect(good.correct, `${good.explanation}\n${solution}`).toBe(true);
            expect(good.outcome).toBe('success');
            expect(gradeCode(c, solution, true).outcome).toBe('assisted');
            const starter = gradeCode(c, c.code, false);
            expect(starter.correct, `starter passes:\n${c.code}`).toBe(false);
            for (const f of c.mustUse ?? []) expect(featuresOf(solution).has(f), f).toBe(true);
            for (const tr of c.traps) {
              if (tr.code === undefined) continue;
              const g = gradeCode(c, tr.code, false);
              expect(g.correct, `trap passes: ${tr.misconception}`).toBe(false);
              expect(g.misconception, `${tr.misconception}: ${g.explanation}`).toBe(tr.misconception);
            }
            for (const setup of c.vary ?? []) expect(substitute(solution, setup), JSON.stringify(setup)).not.toBeNull();
          }
        });
      }
    });
  }

  it('seeds give different variants', () => {
    const changed = PY_TEMPLATES.filter((t) => {
      const a = buildChallenge(t, 0);
      return [1, 2, 3, 4].some((s) => {
        const b = buildChallenge(t, s);
        return b.code !== a.code || b.goal !== a.goal;
      });
    });
    expect(changed.length).toBe(PY_TEMPLATES.length);
  });

  it('builds are deterministic', () => {
    for (const t of PY_TEMPLATES) expect(JSON.stringify(buildChallenge(t, 5))).toBe(JSON.stringify(buildChallenge(t, 5)));
  });

  it('scenario ids round-trip and start with "py"', () => {
    const ids = listScenarioIds();
    expect(ids.length).toBe(PY_TEMPLATES.length * 3);
    for (const id of ids) {
      expect(id.startsWith('py-')).toBe(true);
      expect(parseScenarioId(id)).not.toBeNull();
      expect(challengeForScenario(id)).not.toBeNull();
    }
    expect(parseScenarioId('py-nope-a')).toBeNull();
    expect(parseScenarioId('sql-q01-a')).toBeNull();
  });

  it('a hard-coded answer fails a challenge that varies its inputs', () => {
    const c = challengeForScenario('py-p04-grade-a')!;
    const hard = `score = ${String(c.code.match(/score = (\d+)/)?.[1] ?? 0)}\nif score >= 90:\n    print("top")\nelif score >= 50:\n    print("${c.expected.stdout.trim()}")\nelse:\n    print("${c.expected.stdout.trim()}")\n`;
    const g = gradeCode(c, hard, false);
    expect(g.correct).toBe(false);
  });

  it('names the missing construct when the output is right but the method is not', () => {
    const c = challengeForScenario('py-p03-append-a')!;
    const literal = `squares = ${c.expected.vars['squares'] ?? '[]'}\nprint(squares)\n`;
    const g = gradeCode(c, literal, false);
    expect(g.correct).toBe(false);
    expect(g.misconception).toBe('missing-construct');
    expect(g.explanation).toContain('.append()');
  });
});
