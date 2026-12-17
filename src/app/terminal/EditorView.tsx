/**
 * The text editors of the simulated terminal: nano fills the terminal (as on a real terminal) and
 * Notepad opens as a window over it. The text is edited here; the editor keys (Ctrl+O, Ctrl+X,
 * Ctrl+S, closing the window, answers to the editor's questions) go to the engine as lines, after
 * the text has been handed over. Keys are read only while the editor has the focus.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { t } from '@/content/ui/strings.en';
import { NANO_SHORTCUTS, NANO_VERSION, editorTitle, lineCount, type EditorState } from '@/engine/terminal';
import styles from './Editor.module.css';

interface Props {
  readonly editor: EditorState;
  /** Hand the edited text to the engine (before a key). */
  readonly onText: (text: string) => void;
  /** An editor key or an answer, as a line (`^O`, `^X`, `^S`, `^W`, `y`, a file name…). */
  readonly onKey: (line: string) => void;
  /** Ctrl+C / Escape / Cancel at one of the editor's questions. */
  readonly onCancel: () => void;
}

export function EditorView(props: Props) {
  return props.editor.kind === 'nano' ? <Nano {...props} /> : <Notepad {...props} />;
}

function useBuffer(editor: EditorState) {
  const [text, setText] = useState(editor.text);
  // The engine changed the text (a write added the final newline, a line typed in plain mode).
  useEffect(() => setText(editor.text), [editor.text]);
  return [text, setText] as const;
}

function Nano({ editor, onText, onKey, onCancel }: Props) {
  const [text, setText] = useBuffer(editor);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const yesRef = useRef<HTMLButtonElement>(null);
  const hintId = useId();
  const modified = text !== editor.saved;

  const send = (line: string) => {
    onText(text);
    onKey(line);
  };

  useEffect(() => {
    if (editor.prompt === 'write-name') nameRef.current?.focus();
    else if (editor.prompt === 'save-modified') yesRef.current?.focus();
    else areaRef.current?.focus();
  }, [editor.prompt]);

  const onAreaKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!e.ctrlKey || e.altKey || e.metaKey) return;
    const k = e.key.toLowerCase();
    if (k === 'o' || k === 'x' || k === 's') {
      e.preventDefault();
      send(`^${k.toUpperCase()}`);
    }
  };

  const onPromptKey = (e: KeyboardEvent<HTMLElement>) => {
    const k = e.key.toLowerCase();
    if (e.key === 'Escape' || (e.ctrlKey && k === 'c')) {
      e.preventDefault();
      onCancel();
    } else if (editor.prompt === 'save-modified' && !e.ctrlKey && (k === 'y' || k === 'n')) {
      e.preventDefault();
      onKey(k);
    }
  };

  return (
    <div className={styles.nano} role="group" aria-label={`${t.edEditorLabel}: GNU nano ${NANO_VERSION}, ${editorTitle(editor)}`}>
      <div className={styles.nanoHeader} aria-hidden="true">
        <span>GNU nano {NANO_VERSION}</span>
        <span className={styles.nanoName}>{editor.name === '' ? t.edNewBuffer : editor.name}</span>
        <span>{modified ? t.edModified : ''}</span>
      </div>
      <p id={hintId} className="visually-hidden">
        {t.edNanoHint}
      </p>
      <textarea
        ref={areaRef}
        className={styles.nanoText}
        value={text}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        aria-label={`${editorTitle(editor)} — nano`}
        aria-describedby={hintId}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onAreaKey}
        readOnly={editor.prompt !== null}
      />
      <div className={styles.nanoStatus} onKeyDown={onPromptKey}>
        {editor.prompt === 'write-name' ? (
          <form
            className={styles.nanoPrompt}
            onSubmit={(e) => {
              e.preventDefault();
              const value = nameRef.current?.value ?? '';
              onKey(value === editor.name ? '' : value);
            }}
          >
            <label className={styles.nanoPromptLabel}>
              {t.edFileNameToWrite}{' '}
              <input ref={nameRef} className={styles.nanoInput} defaultValue={editor.name} spellCheck={false} autoComplete="off" />
            </label>
          </form>
        ) : editor.prompt === 'save-modified' ? (
          <div className={styles.nanoPrompt} role="alertdialog" aria-label={t.edSaveModified}>
            <span className={styles.nanoPromptLabel}>{t.edSaveModified}</span>
            <button ref={yesRef} type="button" className={styles.nanoKey} onClick={() => onKey('y')}>
              <kbd>Y</kbd> {t.edYes}
            </button>
            <button type="button" className={styles.nanoKey} onClick={() => onKey('n')}>
              <kbd>N</kbd> {t.edNo}
            </button>
            <button type="button" className={styles.nanoKey} onClick={onCancel}>
              <kbd>^C</kbd> {t.edCancel}
            </button>
          </div>
        ) : (
          <p className={styles.nanoMessage} role="status">
            {editor.message !== '' && <span className={styles.nanoMessageText}>{editor.message}</span>}
          </p>
        )}
      </div>
      <div className={styles.nanoShortcuts}>
        {NANO_SHORTCUTS.flat().map(([key, label]) =>
          key === '^O' || key === '^X' ? (
            <button key={key} type="button" className={styles.nanoKey} onClick={() => send(key)} disabled={editor.prompt !== null}>
              <kbd>{key}</kbd> {label}
            </button>
          ) : (
            <span key={key} className={styles.nanoShortcut} aria-hidden="true">
              <kbd>{key}</kbd> {label}
            </span>
          ),
        )}
      </div>
    </div>
  );
}

function Notepad({ editor, onText, onKey, onCancel }: Props) {
  const [text, setText] = useBuffer(editor);
  const [menu, setMenu] = useState(false);
  const [dismissed, setDismissed] = useState('');
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const hintId = useId();
  const modified = text !== editor.saved;
  const title = editorTitle(editor);

  const send = (line: string) => {
    setMenu(false);
    onText(text);
    onKey(line);
  };

  useEffect(() => {
    if (editor.prompt === 'close-unsaved') saveRef.current?.focus();
    else areaRef.current?.focus();
  }, [editor.prompt]);

  const onAreaKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      send('^S');
    }
  };

  const alert = editor.message !== '' && editor.message !== dismissed ? editor.message : '';

  return (
    <div className={styles.notepadLayer}>
      <div className={styles.notepad} role="dialog" aria-label={`${title} - Notepad`} aria-describedby={hintId}>
        <div className={styles.notepadTitle}>
          <span className={styles.notepadName}>
            {modified ? '*' : ''}
            {title} - Notepad
          </span>
          <button type="button" className={styles.notepadClose} aria-label={t.edCloseNotepad} onClick={() => send('^W')}>
            ×
          </button>
        </div>
        <div className={styles.notepadMenu}>
          <div className={styles.notepadMenuItem}>
            <button type="button" className={styles.notepadMenuButton} aria-expanded={menu} aria-haspopup="menu" onClick={() => setMenu((v) => !v)}>
              {t.edFile}
            </button>
            {menu && (
              <div className={styles.notepadDropdown} role="menu">
                <button type="button" role="menuitem" className={styles.notepadDropItem} onClick={() => send('^S')}>
                  <span>{t.edSave}</span>
                  <span className={styles.notepadAccel}>Ctrl+S</span>
                </button>
                <button type="button" role="menuitem" className={styles.notepadDropItem} onClick={() => send('^W')}>
                  <span>{t.edExit}</span>
                </button>
              </div>
            )}
          </div>
          <span className={styles.notepadMenuText} aria-hidden="true">
            {t.edEdit}
          </span>
          <span className={styles.notepadMenuText} aria-hidden="true">
            {t.edView}
          </span>
        </div>
        <p id={hintId} className="visually-hidden">
          {t.edNotepadHint}
        </p>
        <textarea
          ref={areaRef}
          className={styles.notepadText}
          value={text}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          aria-label={`${title} - Notepad`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onAreaKey}
          readOnly={editor.prompt !== null}
        />
        <div className={styles.notepadStatus} aria-hidden="true">
          <span>
            {lineCount(text)} {t.edLines}
          </span>
          <span>Windows (CRLF)</span>
          <span>UTF-8</span>
        </div>
        {alert !== '' && (
          <div className={styles.notepadAlert} role="alert">
            <p>{alert}</p>
            <button type="button" className={styles.notepadButton} onClick={() => setDismissed(alert)}>
              {t.edOk}
            </button>
          </div>
        )}
        {editor.prompt === 'close-unsaved' && (
          <div
            className={styles.notepadAlert}
            role="alertdialog"
            aria-label={`${t.edSaveChanges} ${title}?`}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onCancel();
              }
            }}
          >
            <p>
              {t.edSaveChanges} {title}?
            </p>
            <div className={styles.notepadButtons}>
              <button ref={saveRef} type="button" className={styles.notepadButton} onClick={() => onKey('y')}>
                {t.edSave}
              </button>
              <button type="button" className={styles.notepadButton} onClick={() => onKey('n')}>
                {t.edDontSave}
              </button>
              <button type="button" className={styles.notepadButton} onClick={onCancel}>
                {t.edCancel}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
