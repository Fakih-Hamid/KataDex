/**
 * The answer field of the challenge strip: legacy answer kinds (identify-path, identify-entry, count,
 * read-file) and the `question` of goal scenarios (number, text, path, choice).
 */
import type { FormEvent } from 'react';
import { t } from '@/content/ui/strings.en';
import { homeRelative, type Scenario, type ShellProfileId, type TerminalEvent, type TerminalState } from '@/engine/terminal';
import { choiceOptions } from '@/engine/terminal';
import { Button } from '../common/Button';
import styles from './Terminal.module.css';

export function needsAnswer(scenario: Scenario): boolean {
  return scenario.kind === 'identify-path' || scenario.kind === 'identify-entry' || scenario.kind === 'count' || scenario.kind === 'read-file' || (scenario.kind === 'goal' && scenario.question !== undefined);
}

function Choices({ name, legend, options, answer, setAnswer, onSubmit }: { name: string; legend: string; options: readonly string[]; answer: string; setAnswer: (a: string) => void; onSubmit: () => void }) {
  return (
    <fieldset className={styles.answerBox}>
      <legend>{legend}</legend>
      <ul className={styles.radioList}>
        {options.map((c) => (
          <li key={c}>
            <label className={styles.radio}>
              <input type="radio" name={name} value={c} checked={answer === c} onChange={() => setAnswer(c)} />
              <code>{c}</code>
            </label>
          </li>
        ))}
      </ul>
      <Button variant="primary" onClick={onSubmit} disabled={answer === ''}>
        {t.termAnswerSubmit}
      </Button>
    </fieldset>
  );
}

function Field({ label, numeric, answer, setAnswer, onSubmit }: { label: string; numeric: boolean; answer: string; setAnswer: (a: string) => void; onSubmit: () => void }) {
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (answer.trim() !== '') onSubmit();
  };
  return (
    <form className={styles.answerBox} onSubmit={submit}>
      <label>
        {label}{' '}
        <input
          className={`${styles.answerInput} mono`}
          type={numeric ? 'number' : 'text'}
          inputMode={numeric ? 'numeric' : undefined}
          min={numeric ? 0 : undefined}
          step={numeric ? 1 : undefined}
          autoComplete="off"
          spellCheck={false}
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
          data-answer="field"
        />
      </label>
      <Button variant="primary" type="submit" disabled={answer.trim() === ''}>
        {t.termAnswerSubmit}
      </Button>
    </form>
  );
}

export function AnswerBox({
  scenario,
  profile,
  state,
  before,
  trace,
  answer,
  setAnswer,
  onSubmit,
}: {
  scenario: Scenario;
  profile: ShellProfileId;
  state: TerminalState;
  before: TerminalState;
  trace: readonly TerminalEvent[];
  answer: string;
  setAnswer: (a: string) => void;
  onSubmit: () => void;
}) {
  const name = `answer-${scenario.id}`;
  switch (scenario.kind) {
    case 'identify-path':
      return <Choices name={name} legend={t.termAnswerPath} options={scenario.choices.map((c) => homeRelative(profile, c))} answer={answer} setAnswer={setAnswer} onSubmit={onSubmit} />;
    case 'identify-entry': {
      const dir = homeRelative(profile, scenario.dir);
      const same = (a: string, b: string) => (state.vfs.caseSensitive ? a === b : a.toLowerCase() === b.toLowerCase());
      let printed: readonly string[] = [];
      for (const ev of trace) if (ev.type === 'listing' && same(ev.dir, dir)) printed = ev.entries.filter((e) => e !== '.' && e !== '..');
      const options = Array.from(new Set([...printed, ...scenario.decoys])).sort((a, b) => a.localeCompare(b));
      return <Choices name={name} legend={`${t.termAnswerEntry}: ${scenario.question}`} options={options} answer={answer} setAnswer={setAnswer} onSubmit={onSubmit} />;
    }
    case 'count':
      return <Field label={scenario.question} numeric answer={answer} setAnswer={setAnswer} onSubmit={onSubmit} />;
    case 'read-file':
      return <Field label={`${scenario.question} (${t.termAnswerLine})`} numeric={false} answer={answer} setAnswer={setAnswer} onSubmit={onSubmit} />;
    case 'goal': {
      const q = scenario.question;
      if (!q) return null;
      if (q.answer.type === 'choice') return <Choices name={name} legend={q.text} options={choiceOptions(scenario, before)} answer={answer} setAnswer={setAnswer} onSubmit={onSubmit} />;
      return <Field label={q.text} numeric={q.answer.type === 'number'} answer={answer} setAnswer={setAnswer} onSubmit={onSubmit} />;
    }
    default:
      return null;
  }
}
