/**
 * The Python lab tool: code editor, Run / step controls, Frames | Objects, output console and the traceback card.
 * It draws a RunResult computed by the caller (runPython never executes JavaScript: it walks the program's tree).
 * After a run the view sits on the last step; ◀ ▶ and the slider walk back through the trace.
 */
import { useEffect, useState, type ReactNode } from 'react';
import type { RunResult } from '@/engine/python';
import { tp } from '@/content/ui/strings.python';
import { Button } from '@/app/common/Button';
import { CodeEditor } from './CodeEditor';
import { MemoryView } from './MemoryView';
import s from './Python.module.css';

export function friendlyError(type: string): string {
  return tp.explain[type] ?? tp.explainOther;
}

export function stopText(r: RunResult): string | null {
  if (r.stop === null) return null;
  if (r.stop.kind === 'unsupported') return `${tp.unsupported(r.stop.what)} (${tp.errorLine(r.stop.line)})`;
  return tp.stop[r.stop.kind] ?? tp.stop.work ?? '';
}

export function TracebackCard({ r }: { r: RunResult }) {
  const e = r.error;
  if (e === null) {
    const text = stopText(r);
    return text === null ? null : (
      <p className={s.stop} role="status" data-testid="py-stop">
        {text}
      </p>
    );
  }
  return (
    <section className={s.tb} aria-label={tp.traceback} data-testid="py-traceback">
      <p className={s.tbLast}>
        <span className={s.tbWhere}>{tp.errorLine(e.line)}</span>
        {e.lastLine}
      </p>
      <p className={s.tbExplain}>{friendlyError(e.type)}</p>
      <details>
        <summary>{tp.fullTraceback}</summary>
        <pre>{e.traceback}</pre>
      </details>
    </section>
  );
}

export interface LabProps {
  code: string;
  onCode?: (code: string) => void;
  readOnly?: boolean;
  result: RunResult | null;
  /** Absent: no Run button (a prediction runs once answered). */
  onRun?: () => void;
  runLabel?: string;
  onReset?: () => void;
  /** Shown in the memory panel before any run. */
  emptyNote?: string;
  /** Extra controls next to Run. */
  extra?: ReactNode;
}

export function Lab({ code, onCode, readOnly = false, result, onRun, runLabel = tp.run, onReset, emptyNote = tp.notRunYet, extra }: LabProps) {
  const trace = result?.trace ?? [];
  const last = Math.max(0, trace.length - 1);
  const [step, setStep] = useState(last);
  useEffect(() => setStep(Math.max(0, (result?.trace.length ?? 1) - 1)), [result]);

  const cur = trace[Math.min(step, last)] ?? null;
  const prev = step > 0 ? (trace[step - 1] ?? null) : null;
  const atEnd = trace.length === 0 || step >= last;
  const stdout = result === null ? '' : atEnd ? result.stdout : result.stdout.slice(0, cur?.stdoutLen ?? 0);
  const errorLine = result?.error !== null && result?.error !== undefined && atEnd ? result.error.line : null;
  const currentLine = cur !== null && !(atEnd && errorLine !== null) ? cur.line : null;

  return (
    <div className={s.lab} data-testid="py-lab">
      <div className={s.col}>
        <section className={s.panel} aria-label={tp.editor}>
          <CodeEditor value={code} readOnly={readOnly} {...(onCode !== undefined ? { onChange: onCode } : {})} {...(onRun !== undefined ? { onRun } : {})} currentLine={currentLine} errorLine={errorLine} />
          {(onRun !== undefined || onReset !== undefined || extra !== undefined) && (
            <div className={s.controls}>
              {onRun !== undefined && (
                <Button variant="primary" onClick={onRun} data-testid="py-run">
                  {runLabel}
                </Button>
              )}
              {extra}
              {onReset !== undefined && (
                <Button variant="ghost" onClick={onReset} title={tp.resetHelp}>
                  {tp.reset}
                </Button>
              )}
              <span className={s.spacer} />
              {onRun !== undefined && <span className={s.keys}>Ctrl/⌘+Enter</span>}
            </div>
          )}
          {trace.length > 0 && (
            <div className={s.stepper} role="group" aria-label={tp.stepSlider}>
              <Button onClick={() => setStep((i) => Math.max(0, i - 1))} disabled={step <= 0} aria-label={tp.stepBackLabel} data-testid="py-step-back">
                {tp.stepBack}
              </Button>
              <Button onClick={() => setStep((i) => Math.min(last, i + 1))} disabled={step >= last} aria-label={tp.stepNextLabel} data-testid="py-step-next">
                {tp.stepNext}
              </Button>
              <input
                className={s.slider}
                type="range"
                min={0}
                max={last}
                value={Math.min(step, last)}
                onChange={(e) => setStep(Number(e.target.value))}
                aria-label={tp.stepSlider}
                aria-valuetext={tp.stepOf(step + 1, trace.length)}
              />
              <span className={s.stepText} data-testid="py-step-text">
                {tp.stepOf(Math.min(step, last) + 1, trace.length)}
              </span>
              {cur !== null && (
                <span className={s.eventTag} data-event={cur.event}>
                  {tp[`event_${cur.event}`]}
                </span>
              )}
            </div>
          )}
          {result?.truncated === true && <p className={`${s.muted} ${s.stepper}`}>{tp.truncated}</p>}
        </section>

        <section className={s.panel} aria-label={tp.output}>
          <header className={s.panelHead}>
            <h3 className={s.panelTitle}>{tp.output}</h3>
          </header>
          <pre className={s.console} data-empty={stdout === '' || undefined} data-testid="py-output" aria-live="polite">
            {stdout === '' ? tp.noOutput : stdout}
          </pre>
        </section>
        {result !== null && atEnd && <TracebackCard r={result} />}
      </div>

      <section className={s.panel} aria-label={`${tp.frames} | ${tp.objects}`}>
        <header className={s.panelHead}>
          <h3 className={s.panelTitle}>
            {tp.frames} | {tp.objects}
          </h3>
        </header>
        <div className={s.panelBody}>{cur !== null ? <MemoryView step={cur} prev={prev} /> : <p className={s.none}>{emptyNote}</p>}</div>
      </section>
    </div>
  );
}
