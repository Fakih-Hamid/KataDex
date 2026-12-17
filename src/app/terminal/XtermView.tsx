/**
 * Presentation + input layer for the simulated shell. The terminal buffer shows only the
 * prompt, the learner's input and native-style output. Teaching overlays live outside.
 * The line editor is handled here (insert, delete, arrows, history, Ctrl+C/Ctrl+L forwarding).
 * xterm.js is loaded lazily.
 */
import { useEffect, useRef, useState } from 'react';
import type { Terminal } from '@xterm/xterm';
import type { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { t } from '@/content/ui/strings.en';
import styles from './XtermView.module.css';

export interface TranscriptLine {
  kind: 'prompt' | 'input' | 'stdout' | 'stderr';
  text: string;
}

export interface XtermViewProps {
  /** Full transcript so far (prompt lines are the prompts of already-submitted commands). */
  lines: readonly TranscriptLine[];
  /** The active prompt rendered before the editable line. */
  prompt: string;
  /** Called when Enter is pressed with the full line. */
  onSubmit: (line: string) => void;
  /** Called on ↑ / ↓ with the current draft; returns the line to show. */
  onHistory?: (direction: 'up' | 'down', draft: string) => string | null;
  /** Called while typing in guided mode (never executes). */
  onDraftChange?: (draft: string) => void;
  /** Ctrl+C → interrupt (clears the draft, new prompt). */
  onInterrupt?: () => void;
  /** Ctrl+Z → suspend the foreground program (bash, zsh). */
  onSuspend?: () => void;
  /** Bumps when the scene resets so the view clears. */
  generation: number;
  /** Externally set draft (on-screen history buttons). */
  externalDraft?: { value: string; nonce: number };
  ariaLabel: string;
}

export function XtermView(props: XtermViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const draftRef = useRef('');
  const cursorRef = useRef(0);
  const renderedCount = useRef(0);
  const propsRef = useRef(props);
  propsRef.current = props;
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  // Repaint the editable line in place (prompt + draft, cursor at position).
  const paintLine = () => {
    const term = termRef.current;
    if (!term) return;
    const { prompt } = propsRef.current;
    term.write('\r\x1b[2K' + prompt + draftRef.current);
    const back = draftRef.current.length - cursorRef.current;
    if (back > 0) term.write(`\x1b[${back}D`);
  };

  const setDraft = (value: string, cursor = value.length) => {
    draftRef.current = value;
    cursorRef.current = Math.max(0, Math.min(cursor, value.length));
    paintLine();
    propsRef.current.onDraftChange?.(value);
  };

  useEffect(() => {
    let disposed = false;
    (async () => {
      let mods: [typeof import('@xterm/xterm'), typeof import('@xterm/addon-fit')];
      try {
        mods = await Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')]);
      } catch {
        if (!disposed) setFailed(true);
        return;
      }
      const [{ Terminal }, { FitAddon }] = mods;
      if (disposed || !hostRef.current) return;
      try {
        const term = new Terminal({
          cols: 80,
          rows: 16,
          convertEol: true,
          cursorBlink: false,
          cursorStyle: 'block',
          fontFamily: 'JetBrains Mono, SFMono-Regular, Menlo, Consolas, monospace',
          fontSize: 14,
          lineHeight: 1.25,
          scrollback: 500,
          allowProposedApi: false,
          theme: {
            background: '#05070d',
            foreground: '#e6edf3',
            cursor: '#22d3ee',
            selectionBackground: '#1a2340',
          },
        });
        const fit = new FitAddon();
        term.loadAddon(fit);
        term.open(hostRef.current);
        termRef.current = term;
        fitRef.current = fit;
        try {
          fit.fit();
        } catch {
          /* host not laid out yet */
        }
        term.onData((data) => {
          const p = propsRef.current;
          // Handle one key at a time; paste arrives as a chunk of printable text.
          if (data === '\r') {
            const line = draftRef.current;
            // Clear the live line: the submitted prompt + input come back from the transcript (single source of truth).
            term.write('\r\x1b[2K');
            draftRef.current = '';
            cursorRef.current = 0;
            p.onSubmit(line);
            return;
          }
          if (data === '\x7f' || data === '\b') {
            if (cursorRef.current > 0) {
              const d = draftRef.current;
              const c = cursorRef.current;
              setDraft(d.slice(0, c - 1) + d.slice(c), c - 1);
            }
            return;
          }
          if (data === '\x03') {
            // Ctrl+C: interrupt, draft discarded. The host appends `^C` to the transcript and a fresh prompt follows.
            term.write('\r\x1b[2K');
            draftRef.current = '';
            cursorRef.current = 0;
            p.onInterrupt?.();
            paintLine();
            return;
          }
          if (data === '\x1a') {
            p.onSuspend?.();
            return;
          }
          if (data === '\x1b[A' || data === '\x1b[B') {
            const line = p.onHistory?.(data === '\x1b[A' ? 'up' : 'down', draftRef.current);
            if (line !== null && line !== undefined) setDraft(line);
            return;
          }
          if (data === '\x1b[D') {
            if (cursorRef.current > 0) {
              cursorRef.current -= 1;
              paintLine();
            }
            return;
          }
          if (data === '\x1b[C') {
            if (cursorRef.current < draftRef.current.length) {
              cursorRef.current += 1;
              paintLine();
            }
            return;
          }
          if (data === '\x1b[H' || data === '\x01') {
            cursorRef.current = 0;
            paintLine();
            return;
          }
          if (data === '\x1b[F' || data === '\x05') {
            cursorRef.current = draftRef.current.length;
            paintLine();
            return;
          }
          if (data === '\x1b[3~') {
            const d = draftRef.current;
            const c = cursorRef.current;
            if (c < d.length) setDraft(d.slice(0, c) + d.slice(c + 1), c);
            return;
          }
          if (data === '\t') return; // completion not modelled; Tab keeps browser semantics outside
          if (data.startsWith('\x1b')) return; // other escape sequences ignored
          // Printable text (including pasted chunks): render as text, never interpret.
          const clean = data.replace(/[\r\n]/g, '');
          if (!clean) return;
          const d = draftRef.current;
          const c = cursorRef.current;
          setDraft(d.slice(0, c) + clean + d.slice(c), c + clean.length);
        });
        setReady(true);
      } catch {
        // jsdom or a renderer without canvas: the host offers the accessible transcript instead.
        if (!disposed) setFailed(true);
      }
    })();
    return () => {
      disposed = true;
      termRef.current?.dispose();
      termRef.current = null;
    };
  }, []);

  // Resize with the host.
  useEffect(() => {
    if (!ready || !hostRef.current) return;
    const ro = new ResizeObserver(() => {
      try {
        fitRef.current?.fit();
      } catch {
        /* ignore */
      }
    });
    ro.observe(hostRef.current);
    return () => ro.disconnect();
  }, [ready]);

  // Reset on generation change.
  useEffect(() => {
    if (!ready) return;
    termRef.current?.reset();
    renderedCount.current = 0;
    draftRef.current = '';
    cursorRef.current = 0;
  }, [props.generation, ready]);

  // Append newly added transcript lines, then repaint the active line.
  useEffect(() => {
    const term = termRef.current;
    if (!term || !ready) return;
    const { lines } = props;
    if (renderedCount.current > lines.length) {
      term.reset();
      renderedCount.current = 0;
    }
    for (let i = renderedCount.current; i < lines.length; i++) {
      const l = lines[i]!;
      if (l.kind === 'prompt') {
        // prompt + input are on the same row: the input line follows.
        const next = lines[i + 1];
        if (next && next.kind === 'input') {
          term.write(l.text + next.text + '\r\n');
          i += 1;
        } else {
          term.write(l.text + '\r\n');
        }
      } else if (l.kind === 'input') {
        term.write(l.text + '\r\n');
      } else {
        term.write(l.text.replace(/\n/g, '\r\n') + (l.text.endsWith('\n') ? '' : '\r\n'));
      }
    }
    renderedCount.current = lines.length;
    paintLine();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.lines, props.prompt, ready, props.generation]);

  // External draft (on-screen ↑ ↓ buttons).
  useEffect(() => {
    if (!ready || !props.externalDraft) return;
    setDraft(props.externalDraft.value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.externalDraft?.nonce, ready]);

  return (
    <div className={styles.wrap}>
      <div ref={hostRef} className={styles.host} role="group" aria-label={props.ariaLabel} onClick={() => termRef.current?.focus()} />
      {!ready && <div className={styles.loading}>{failed ? t.termRendererUnavailable : '…'}</div>}
    </div>
  );
}
