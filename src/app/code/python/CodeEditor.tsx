/**
 * The Python code editor: a plain textarea with a line-number gutter. Tab inserts 4 spaces (Shift+Tab removes
 * up to 4), Enter keeps the indentation (plus 4 after a colon), Ctrl/Cmd+Enter runs, Esc then Tab leaves the
 * editor. The gutter shows the current step's line (▶) and the line that raised (✗, vermilion).
 */
import { useId, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { tp } from '@/content/ui/strings.python';
import s from './Python.module.css';

export interface CodeEditorProps {
  value: string;
  onChange?: (code: string) => void;
  onRun?: () => void;
  readOnly?: boolean;
  currentLine?: number | null;
  errorLine?: number | null;
  label?: string;
}

const INDENT = '    ';

export function CodeEditor({ value, onChange, onRun, readOnly = false, currentLine = null, errorLine = null, label = tp.editor }: CodeEditorProps) {
  const area = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLOListElement>(null);
  const escaped = useRef(false);
  const helpId = useId();
  const lines = Math.max(1, value.split('\n').length);

  const replace = (el: HTMLTextAreaElement, start: number, end: number, text: string, caret: number) => {
    const next = el.value.slice(0, start) + text + el.value.slice(end);
    onChange?.(next);
    // Restore the caret after React applies the new value.
    requestAnimationFrame(() => {
      if (area.current) area.current.selectionStart = area.current.selectionEnd = caret;
    });
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      onRun?.();
      return;
    }
    if (e.key === 'Escape') {
      escaped.current = true;
      return;
    }
    if (readOnly) return;
    if (e.key === 'Tab') {
      if (escaped.current) {
        escaped.current = false;
        return; // let focus move on
      }
      e.preventDefault();
      const { selectionStart: a, selectionEnd: b } = el;
      const lineStart = el.value.lastIndexOf('\n', a - 1) + 1;
      if (e.shiftKey) {
        const head = el.value.slice(lineStart, lineStart + 4);
        const n = head.length - head.trimStart().length;
        if (n > 0) replace(el, lineStart, lineStart + n, '', Math.max(lineStart, a - n));
        return;
      }
      replace(el, a, b, INDENT, a + INDENT.length);
      return;
    }
    escaped.current = false;
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      const { selectionStart: a, selectionEnd: b } = el;
      const lineStart = el.value.lastIndexOf('\n', a - 1) + 1;
      const before = el.value.slice(lineStart, a);
      let indent = /^[ ]*/.exec(before)?.[0] ?? '';
      if (/:\s*(#.*)?$/.test(before)) indent += INDENT;
      replace(el, a, b, `\n${indent}`, a + 1 + indent.length);
    }
  };

  return (
    <div className={s.editorWrap}>
      <ol className={s.gutter} ref={gutter} aria-hidden="true">
        {Array.from({ length: lines }, (_, i) => {
          const n = i + 1;
          const isErr = errorLine === n;
          const isCur = currentLine === n;
          return (
            <li key={n} className={s.gutterLine} data-current={isCur || undefined} data-error={isErr || undefined} data-testid={isCur ? 'py-current-line' : isErr ? 'py-error-line' : undefined}>
              <span className={s.arrow}>{isErr ? '✗' : isCur ? '▶' : ''}</span>
              {n}
            </li>
          );
        })}
      </ol>
      <textarea
        ref={area}
        className={s.editor}
        value={value}
        readOnly={readOnly}
        onChange={(e) => onChange?.(e.target.value)}
        onKeyDown={onKeyDown}
        onScroll={(e) => {
          if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
        }}
        rows={Math.min(16, Math.max(6, lines + 1))}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        wrap="off"
        aria-label={label}
        aria-describedby={helpId}
        data-testid="py-editor"
      />
      <span id={helpId} className="visually-hidden">
        {tp.editorHelp}
        {currentLine !== null ? ` ${tp.errorLine(currentLine)}: ${tp.event_line}.` : ''}
        {errorLine !== null ? ` ${tp.event_exception}: ${tp.errorLine(errorLine)}.` : ''}
      </span>
    </div>
  );
}
