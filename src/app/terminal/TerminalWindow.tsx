/**
 * A realistic terminal window frame (title bar, plain-circle traffic lights) around the xterm view,
 * with learning controls outside the buffer: on-screen Enter / ↑ / ↓ / Ctrl+C, Undo, Reset, and an
 * accessible transcript-and-input mode driven by the same engine.
 */
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { t } from '@/content/ui/strings.en';
import { PROFILE_METADATA, isBusy, renderPrompt, type ShellProfileId } from '@/engine/terminal';
import { profileLabel } from '@/engine/search/labels';
import { Button } from '../common/Button';
import { EditorView } from './EditorView';
import { XtermView } from './XtermView';
import { settledTranscript, type SessionModel } from './useTerminalSession';
import styles from './Terminal.module.css';

export function TerminalWindow({
  session,
  profile,
  onDraftChange,
  compact = false,
  prominentHistoryKeys = false,
}: {
  session: SessionModel;
  profile: ShellProfileId;
  /** Guided mode: the draft is previewed in the tree while typing. */
  onDraftChange?: ((draft: string) => void) | undefined;
  compact?: boolean;
  /** history-edit scenarios: make ↑ ↓ the first keys on screen. */
  prominentHistoryKeys?: boolean;
}) {
  const [accessible, setAccessible] = useState(false);
  const [externalDraft, setExternalDraft] = useState<{ value: string; nonce: number }>({ value: '', nonce: 0 });
  const draftRef = useRef('');
  const [plainDraft, setPlainDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const transcriptId = useId();
  const meta = PROFILE_METADATA[profile];
  const lines = settledTranscript(session.state);
  const prompt = isBusy(session.state) ? '' : renderPrompt(session.state);

  const pushDraft = (value: string) => {
    draftRef.current = value;
    setPlainDraft(value);
    onDraftChange?.(value);
    setExternalDraft((d) => ({ value, nonce: d.nonce + 1 }));
  };

  const submitLine = (line: string) => {
    session.submit(line);
    draftRef.current = '';
    setPlainDraft('');
    onDraftChange?.('');
    setExternalDraft((d) => ({ value: '', nonce: d.nonce + 1 }));
  };

  const recall = (direction: 'up' | 'down') => {
    const line = direction === 'up' ? session.historyUp(draftRef.current) : session.historyDown();
    pushDraft(line);
    if (accessible) inputRef.current?.focus();
  };

  const posix = profile === 'linux-bash' || profile === 'macos-zsh';
  const busy = isBusy(session.state);
  const editor = session.state.editor;
  const closed = session.state.closed;
  const suspend = () => {
    session.suspend();
  };

  const interrupt = () => {
    session.interrupt();
    draftRef.current = '';
    setPlainDraft('');
    onDraftChange?.('');
    setExternalDraft((d) => ({ value: '', nonce: d.nonce + 1 }));
  };

  const onPlainKey = (e: KeyboardEvent<HTMLInputElement>) => {
    // Keys are read only while this field is focused. Tab keeps its browser meaning.
    if (e.key === 'Enter') {
      e.preventDefault();
      submitLine(plainDraft);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      recall('up');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      recall('down');
    } else if (e.key === 'Escape' || (e.key === 'c' && e.ctrlKey)) {
      e.preventDefault();
      interrupt();
    } else if (e.key === 'z' && e.ctrlKey) {
      e.preventDefault();
      suspend();
    }
  };

  const historyKeys = (
    <>
      <Button variant={prominentHistoryKeys ? 'primary' : 'secondary'} onClick={() => recall('up')} aria-label={t.historyUp}>
        <kbd aria-hidden="true">↑</kbd>
        {prominentHistoryKeys && <span>{t.historyUp}</span>}
      </Button>
      <Button variant={prominentHistoryKeys ? 'primary' : 'secondary'} onClick={() => recall('down')} aria-label={t.historyDown}>
        <kbd aria-hidden="true">↓</kbd>
        {prominentHistoryKeys && <span>{t.historyDown}</span>}
      </Button>
    </>
  );

  return (
    <div className={`${styles.windowWrap} ${compact ? styles.windowCompact : ''}`}>
      <div className={styles.window} data-profile={profile}>
        <div className={styles.titleBar}>
          <span className={styles.lights} aria-hidden="true">
            <span className={styles.light} />
            <span className={styles.light} />
            <span className={styles.light} />
          </span>
          <span className={styles.windowTitle}>
            {profileLabel(profile)} — {t.termWindowTitle}: {meta.shell} {meta.shellVersion}
          </span>
          <span className={styles.windowSize} aria-hidden="true">
            {meta.width}×{meta.height}
          </span>
        </div>
        <div className={styles.screen}>
        {editor && <EditorView editor={editor} onText={session.editorText} onKey={(line) => session.submit(line)} onCancel={() => session.interrupt()} />}
        {accessible ? (
          <div className={styles.plainTerminal} hidden={editor?.kind === 'nano'}>
            <p className={styles.plainIntro}>{t.termAccessibleIntro}</p>
            <div id={transcriptId} role="region" aria-label={t.transcriptLabel} className={styles.plainTranscript} tabIndex={0}>
              {lines.length === 0 ? (
                <p className={styles.plainEmpty}>{t.termTranscriptEmpty}</p>
              ) : (
                <pre className={styles.plainPre}>
                  {lines.map((l, i) => {
                    const next = lines[i + 1];
                    if (l.kind === 'prompt' && next && next.kind === 'input') return null;
                    const prev = lines[i - 1];
                    const text = l.kind === 'input' && prev && prev.kind === 'prompt' ? prev.text + l.text : l.text;
                    return (
                      <span key={i} data-kind={l.kind} className={l.kind === 'stderr' ? styles.plainStderr : undefined}>
                        {text}
                        {'\n'}
                      </span>
                    );
                  })}
                </pre>
              )}
            </div>
            <div className={styles.plainLine}>
              <span className={`${styles.plainPrompt} mono`} aria-label={t.termPromptLabel}>
                {prompt}
              </span>
              <label className="visually-hidden" htmlFor={`${transcriptId}-input`}>
                {t.inputLabel}
              </label>
              <input
                id={`${transcriptId}-input`}
                ref={inputRef}
                className={`${styles.plainInput} mono`}
                type="text"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                value={plainDraft}
                onChange={(e) => {
                  draftRef.current = e.target.value;
                  setPlainDraft(e.target.value);
                  onDraftChange?.(e.target.value);
                }}
                onKeyDown={onPlainKey}
                aria-describedby={transcriptId}
              />
              <Button variant="primary" onClick={() => submitLine(plainDraft)}>
                {t.termSubmitCommand}
              </Button>
            </div>
          </div>
        ) : (
          <XtermView
            lines={lines}
            prompt={prompt}
            onSubmit={(line) => submitLine(line)}
            onHistory={(direction, draft) => {
              draftRef.current = draft;
              const line = direction === 'up' ? session.historyUp(draft) : session.historyDown();
              draftRef.current = line;
              onDraftChange?.(line);
              return line;
            }}
            onDraftChange={(d) => {
              draftRef.current = d;
              onDraftChange?.(d);
            }}
            onInterrupt={() => {
              session.interrupt();
              draftRef.current = '';
              onDraftChange?.('');
            }}
            onSuspend={suspend}
            generation={session.generation}
            externalDraft={externalDraft}
            ariaLabel={`${t.termTerminalLabel} — ${profileLabel(profile)}`}
          />
        )}
        </div>
        {closed && (
          <p className={styles.closedBar} role="status">
            <span>{t.termSessionClosed}</span>
            <Button variant="primary" onClick={session.reset}>
              {t.termNewTerminal}
            </Button>
          </p>
        )}
      </div>

      <div className={styles.controls} role="group" aria-label={t.termOnScreenKeys}>
        {!editor && prominentHistoryKeys && historyKeys}
        {!editor && (
          <Button variant="primary" onClick={() => submitLine(draftRef.current)} aria-label={t.enterKey}>
            <kbd aria-hidden="true">⏎</kbd> {t.enterKey}
          </Button>
        )}
        {!editor && !prominentHistoryKeys && historyKeys}
        {!editor && (
          <Button onClick={interrupt} aria-label={t.termCtrlC}>
            <kbd aria-hidden="true">^C</kbd>
          </Button>
        )}
        {posix && busy && (
          <Button onClick={suspend} aria-label={t.termCtrlZ}>
            <kbd aria-hidden="true">^Z</kbd>
          </Button>
        )}
        <span className={styles.controlsGap} />
        <Button variant="ghost" onClick={session.undo} disabled={!session.canUndo}>
          {t.termUndoCommand}
        </Button>
        <Button variant="ghost" onClick={session.reset}>
          {t.termResetExercise}
        </Button>
        <button
          type="button"
          className={`${styles.a11yToggle} ${accessible ? styles.a11yToggleOn : ''}`}
          aria-pressed={accessible}
          onClick={() => setAccessible((v) => !v)}
        >
          {accessible ? t.termAccessibleModeOff : t.termAccessibleMode}
        </button>
      </div>
    </div>
  );
}
