import { describe, expect, it } from 'vitest';
import { createEditor, selectedText, stepEditor, wordLeft, wordRight, type EditorState } from './editor.ts';

const TEXT = 'The report is ready.';

function run(state: EditorState, actions: Parameters<typeof stepEditor>[1][], profile: Parameters<typeof stepEditor>[2]) {
  return actions.reduce((s, a) => stepEditor(s, a, profile).state, state);
}

describe('word boundaries', () => {
  it('macOS: backward from the end of "report" selects exactly "report"', () => {
    const s = stepEditor(createEditor(TEXT, 10), { type: 'extend', unit: 'word', dir: 'left' }, 'macos');
    expect(selectedText(s.state)).toBe('report');
    expect(s.state.anchor).toBe(10);
    expect(s.state.focus).toBe(4);
    expect(s.events).toContainEqual({ type: 'selection-changed', anchor: 10, focus: 4, selected: 'report' });
  });

  it('macOS: from after the period, backward selects "ready." (punctuation skipped as non-word)', () => {
    const s = stepEditor(createEditor(TEXT), { type: 'extend', unit: 'word', dir: 'left' }, 'macos');
    expect(selectedText(s.state)).toBe('ready.');
  });

  it('macOS: forward word move stops at the END of the word', () => {
    expect(wordRight(TEXT, 4, 'cocoa')).toBe(10);
    expect(wordRight(TEXT, 10, 'cocoa')).toBe(13); // " is" → end of "is"
  });

  it('Windows: backward from the end of "report" selects exactly "report"', () => {
    const s = stepEditor(createEditor(TEXT, 10), { type: 'extend', unit: 'word', dir: 'left' }, 'windows11');
    expect(selectedText(s.state)).toBe('report');
  });

  it('Windows: forward word selection includes the trailing space', () => {
    const s = stepEditor(createEditor(TEXT, 4), { type: 'extend', unit: 'word', dir: 'right' }, 'windows11');
    expect(selectedText(s.state)).toBe('report ');
  });

  it('Windows: punctuation run is its own word', () => {
    expect(wordLeft(TEXT, TEXT.length, 'win32')).toBe(TEXT.length - 1); // before "."
    expect(wordLeft(TEXT, TEXT.length - 1, 'win32')).toBe(14); // start of "ready"
  });

  it('punctuation adjacent: comma right after the word is not part of it', () => {
    const t = 'Save the draft, then publish.';
    for (const model of ['cocoa', 'win32', 'gtk', 'qt'] as const) {
      expect(wordLeft(t, 14, model)).toBe(9);
    }
  });

  it('word at start of line reaches 0', () => {
    expect(wordLeft('Backup finished', 6, 'cocoa')).toBe(0);
    expect(wordLeft('Backup finished', 6, 'win32')).toBe(0);
  });

  it('hyphen is a word break on every model; models differ in the number of presses', () => {
    const t = 'The well-known fix works.';
    const mac = run(createEditor(t, 14), [{ type: 'extend', unit: 'word', dir: 'left' }], 'macos');
    expect(selectedText(mac)).toBe('known');
    const mac2 = stepEditor(mac, { type: 'extend', unit: 'word', dir: 'left' }, 'macos').state;
    expect(selectedText(mac2)).toBe('well-known');
    const win2 = run(createEditor(t, 14), [{ type: 'extend', unit: 'word', dir: 'left' }, { type: 'extend', unit: 'word', dir: 'left' }], 'windows11');
    expect(selectedText(win2)).toBe('-known');
    const win3 = stepEditor(win2, { type: 'extend', unit: 'word', dir: 'left' }, 'windows11').state;
    expect(selectedText(win3)).toBe('well-known');
  });

  it('gnome follows the GTK model and kde the Qt model', () => {
    expect(wordRight(TEXT, 4, 'gtk')).toBe(10);
    expect(wordRight(TEXT, 4, 'qt')).toBe(11);
  });

  it('line and document units', () => {
    const t = 'one two\nthree four';
    const s = createEditor(t, 12);
    expect(stepEditor(s, { type: 'move', unit: 'line', dir: 'left' }, 'macos').state.focus).toBe(8);
    expect(stepEditor(s, { type: 'move', unit: 'line', dir: 'right' }, 'macos').state.focus).toBe(t.length);
    expect(stepEditor(s, { type: 'move', unit: 'document', dir: 'left' }, 'macos').state.focus).toBe(0);
    expect(selectedText(stepEditor(s, { type: 'extend', unit: 'document', dir: 'right' }, 'macos').state)).toBe('e four');
  });
});

describe('editing, undo and redo', () => {
  it('typing replaces the selection and a burst is one undo entry', () => {
    let s = createEditor(TEXT, 10);
    s = stepEditor(s, { type: 'extend', unit: 'word', dir: 'left' }, 'macos').state;
    s = stepEditor(s, { type: 'type', text: 'f' }, 'macos').state;
    s = stepEditor(s, { type: 'type', text: 'ile' }, 'macos').state;
    expect(s.text).toBe('The file is ready.');
    expect(s.undo).toHaveLength(1);
    const u = stepEditor(s, { type: 'undo' }, 'macos');
    expect(u.state.text).toBe(TEXT);
    expect(u.events[0]).toEqual({ type: 'undo', restored: TEXT });
    expect(selectedText(u.state)).toBe('report'); // selection restored too
    const r = stepEditor(u.state, { type: 'redo' }, 'macos');
    expect(r.state.text).toBe('The file is ready.');
    expect(r.state.redo).toHaveLength(0);
  });

  it('each deletion is its own undo entry', () => {
    let s = createEditor('abc', 3);
    s = stepEditor(s, { type: 'backspace' }, 'windows11').state;
    s = stepEditor(s, { type: 'backspace' }, 'windows11').state;
    expect(s.text).toBe('a');
    expect(s.undo).toHaveLength(2);
    expect(stepEditor(s, { type: 'undo' }, 'windows11').state.text).toBe('ab');
  });

  it('a new edit clears the redo stack; undo/redo on empty stacks is a no-op', () => {
    let s = createEditor('x', 1);
    s = stepEditor(s, { type: 'type', text: 'y' }, 'gnome').state;
    s = stepEditor(s, { type: 'undo' }, 'gnome').state;
    expect(s.redo).toHaveLength(1);
    s = stepEditor(s, { type: 'type', text: 'z' }, 'gnome').state;
    expect(s.redo).toHaveLength(0);
    expect(stepEditor(s, { type: 'redo' }, 'gnome').events).toHaveLength(0);
    expect(stepEditor(createEditor('x'), { type: 'undo' }, 'gnome').events).toHaveLength(0);
  });

  it('cut/copy/paste use the internal clipboard only; selectAll selects everything', () => {
    let s = createEditor(TEXT, 10);
    s = stepEditor(s, { type: 'extend', unit: 'word', dir: 'left' }, 'kde').state;
    const c = stepEditor(s, { type: 'copy' }, 'kde');
    expect(c.state.clipboard).toBe('report');
    expect(c.events).toEqual([{ type: 'clipboard', op: 'copy' }]);
    const x = stepEditor(s, { type: 'cut' }, 'kde').state;
    expect(x.text).toBe('The  is ready.');
    const p = stepEditor(x, { type: 'paste' }, 'kde').state;
    expect(p.text).toBe(TEXT);
    const all = stepEditor(p, { type: 'selectAll' }, 'kde').state;
    expect(selectedText(all)).toBe(TEXT);
  });

  it('delete forward and backspace at the edges are no-ops', () => {
    expect(stepEditor(createEditor('ab', 0), { type: 'backspace' }, 'macos').events).toHaveLength(0);
    expect(stepEditor(createEditor('ab', 2), { type: 'delete' }, 'macos').events).toHaveLength(0);
    expect(stepEditor(createEditor('ab', 1), { type: 'delete' }, 'macos').state.text).toBe('a');
  });

  it('repeated actions keep changing the same state (char moves accumulate)', () => {
    let s = createEditor(TEXT, 10);
    for (let i = 0; i < 3; i++) s = stepEditor(s, { type: 'extend', unit: 'char', dir: 'left' }, 'macos').state;
    expect(selectedText(s)).toBe('ort');
  });
});
