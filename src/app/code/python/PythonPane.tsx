/**
 * Python lab pane (#/code/python). With a kata id it plays that kata; otherwise it is the free lab: write any
 * program of the teaching subset, run it and step through names and objects, with a link to the katas. Scenes
 * requested by search or review open over it. Nothing the learner types is stored.
 */
import { useEffect, useState } from 'react';
import { runPython, type RunResult } from '@/engine/python';
import { t } from '@/content/ui/strings.en';
import { tp } from '@/content/ui/strings.python';
import type { SceneRequest } from '@/app/state/contracts';
import { useAppState } from '@/app/state/AppState';
import { Button } from '@/app/common/Button';
import { Panel } from '@/app/common/Panel';
import { Select } from '@/app/common/Select';
import { href, navigate } from '@/app/router';
import { katasFor } from './kata';
import { Lab } from './Lab';
import { PythonExercise } from './PythonExercise';
import { PythonKata } from './PythonKata';
import s from './Python.module.css';

export const EXAMPLES: readonly { id: string; label: string; code: string }[] = [
  {
    id: 'alias',
    label: 'Two names, one list',
    code: 'a = [1, 2, 3]\nb = a\nb.append(4)\nc = a.copy()\nc.append(5)\nprint(a, b, c)\nprint(a is b, a is c)\n',
  },
  {
    id: 'calls',
    label: 'Function calls',
    code: 'def area(w, h):\n    return w * h\n\ndef describe(w, h):\n    a = area(w, h)\n    return f"{w} x {h} = {a}"\n\nprint(describe(3, 4))\n',
  },
  {
    id: 'count',
    label: 'Counting words',
    code: 'text = "tea jam tea pie tea jam"\ncounts = {}\nfor word in text.split():\n    counts[word] = counts.get(word, 0) + 1\nprint(counts)\n',
  },
  {
    id: 'traceback',
    label: 'A traceback',
    code: 'def average(xs):\n    return sum(xs) / len(xs)\n\nprint(average([4, 8]))\nprint(average([]))\n',
  },
];

function FreeLab() {
  const [example, setExample] = useState(EXAMPLES[0]?.id ?? 'alias');
  const starter = EXAMPLES.find((e) => e.id === example)?.code ?? '';
  const [code, setCode] = useState(starter);
  const [result, setResult] = useState<RunResult | null>(null);
  const first = katasFor()[0]?.id ?? 'P01';
  return (
    <section className={s.root} aria-label={tp.labTitle} data-testid="py-free-lab">
      <div className={s.head}>
        <h2 className={s.task}>{tp.labTitle}</h2>
        <div className={s.picker}>
          <Select<string>
            label={tp.examples}
            value={example}
            options={EXAMPLES.map((e) => ({ value: e.id, label: e.label }))}
            onChange={(id) => {
              setExample(id);
              setCode(EXAMPLES.find((e) => e.id === id)?.code ?? '');
              setResult(null);
            }}
            compact
          />
        </div>
        <a className={s.headLinks} href={href({ kind: 'code', lang: 'python', kata: first })} data-testid="py-play-katas">
          ▶ {tp.playKatas}
        </a>
      </div>
      <p className={s.muted}>{tp.limits}</p>
      <Lab
        code={code}
        onCode={setCode}
        result={result}
        onRun={() => setResult(runPython(code))}
        onReset={() => {
          setCode(starter);
          setResult(null);
        }}
      />
    </section>
  );
}

export function PythonPane({ kataId, active, scene }: { kataId: string | undefined; active: boolean; scene: SceneRequest | null }) {
  const { recordAttempt } = useAppState();
  const [overlay, setOverlay] = useState<SceneRequest | null>(null);
  useEffect(() => {
    if (scene && scene.engine === 'python') setOverlay(scene);
  }, [scene?.nonce, scene]);

  return (
    <div className={s.root} data-destination="code" aria-busy={!active ? undefined : false}>
      {overlay !== null && (
        <Panel
          tone="feedback"
          title={tp.practiceScene}
          actions={
            <Button variant="secondary" onClick={() => setOverlay(null)}>
              {t.backToExercise}
            </Button>
          }
        >
          <PythonExercise key={overlay.nonce} scenarioId={overlay.scenarioId} mode={overlay.mode} compact onResult={(report) => recordAttempt(report, overlay.mode)} onAssisted={() => undefined} />
        </Panel>
      )}
      {overlay === null &&
        (kataId !== undefined ? <PythonKata kataId={kataId} onPickKata={(id) => navigate({ kind: 'code', lang: 'python', kata: id })} /> : <FreeLab />)}
    </div>
  );
}
