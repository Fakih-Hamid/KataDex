/**
 * Text editors: GNU nano 7.2 (bash, zsh) and Notepad (cmd.exe, PowerShell).
 *
 * nano takes over the terminal (full screen) until ^X; Notepad opens a window over it. Real Notepad
 * leaves the prompt usable while its window is open; here the window stays in front until it closes.
 *
 * Two ways to drive an open editor, both pure:
 * - the full-screen view edits the text (`editorSetText`), then sends the control keys as lines;
 * - lines typed at the simulator's input (accessible mode, reference solutions): `^O` Write Out,
 *   `^S` Save, `^X` Exit (nano), `^S` Save and `^W` / `Alt+F4` Close (Notepad), answers to the
 *   editor's questions (Enter keeps the file name, y / n), and any other line is added at the end of
 *   the text (as if the cursor had moved to the end first).
 *
 * Saving follows the permission model of the simulator: system files (/etc/hosts, C:\Windows…) need
 * sudo or an elevated prompt; nano then reports `[ Error writing … Permission denied ]`.
 */
import type { Run } from './exec.ts';
import type { EditorKind, EditorState, TerminalEvent, TerminalState, Vfs } from './types.ts';
import { baseName, isWithin, lookup, parentPath, putFile, resolvePath } from './vfs.ts';

export const NANO_VERSION = '7.2';

export const NANO_SHORTCUTS: readonly (readonly (readonly [string, string])[])[] = [
  [['^G', 'Help'], ['^O', 'Write Out'], ['^W', 'Where Is'], ['^K', 'Cut'], ['^T', 'Execute'], ['^C', 'Location']],
  [['^X', 'Exit'], ['^R', 'Read File'], ['^\\', 'Replace'], ['^U', 'Paste'], ['^J', 'Justify'], ['^/', 'Go To Line']],
];

/** Lines of a text as an editor counts them (a final newline does not start a new line). */
export function lineCount(text: string): number {
  if (text === '') return 0;
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** Whether the editor may write `abs` (root / administrator rights, home folder, write bits). */
/** Writes happen with administrator rights: under sudo, as root, or in an elevated Windows console. */
export function writesAsAdmin(run: Pick<Run, 'commandEnv' | 'world' | 'windows'>): boolean {
  if (run.commandEnv['SUDO_USER'] !== undefined) return true;
  const id = run.world.identity;
  return id.user === 'root' || id.uid === 0 || (run.windows && id.elevated);
}

export function editorMayWrite(vfs: Vfs, abs: string, privileged: boolean): boolean {
  if (privileged) return true;
  const node = lookup(vfs, abs)?.node;
  if (node?.kind === 'dir') return false;
  if (vfs.style === 'windows') {
    if (node?.meta?.attributes?.includes('R')) return false;
    if (isWithin(vfs, abs, vfs.home)) return true;
    return !/^[A-Za-z]:\\(Windows|Program Files|Program Files \(x86\)|ProgramData)(\\|$)/i.test(abs);
  }
  const mine = isWithin(vfs, abs, vfs.home) || abs === '/tmp' || abs.startsWith('/tmp/');
  if (!node) {
    const parent = lookup(vfs, parentPath(abs, 'posix'))?.node;
    return mine && parent?.kind === 'dir';
  }
  const mode = node.meta?.mode ?? 0o644;
  const owner = node.meta?.owner;
  if (mine && (owner === undefined || owner === 'user')) return (mode & 0o200) !== 0;
  return (mode & 0o002) !== 0;
}

/** Open an editor on `abs` (already resolved). Returns the state and the status message nano shows. */
export function openEditor(opts: { kind: EditorKind; vfs: Vfs; cwd: string; path: string; name: string; privileged: boolean }): EditorState {
  const { kind, vfs, path, name, privileged } = opts;
  const node = path === '' ? undefined : lookup(vfs, path)?.node;
  const text = node?.kind === 'file' ? node.content : '';
  let message = '';
  if (kind === 'nano') {
    if (path === '') message = '';
    else if (node?.kind === 'dir') message = `[ "${name}" is a directory ]`;
    else if (node?.kind === 'file') message = `[ Read ${plural(lineCount(text), 'line')}${editorMayWrite(vfs, path, privileged) ? '' : ' (Warning: No write permission)'} ]`;
    else if (lookup(vfs, parentPath(path, vfs.style))?.node.kind !== 'dir') message = `[ Directory '${parentPath(name, vfs.style) || parentPath(path, vfs.style)}' does not exist ]`;
    else message = '[ New File ]';
  }
  return { kind, path, name, cwd: opts.cwd, text, saved: text, privileged, prompt: null, exitAfterWrite: false, message };
}

/** The full-screen view edited the text. */
export function editorSetText(state: TerminalState, text: string): TerminalState {
  if (!state.editor || state.editor.text === text) return state;
  return { ...state, editor: { ...state.editor, text, message: state.editor.kind === 'nano' ? '' : state.editor.message } };
}

export function isModified(e: EditorState): boolean {
  return e.text !== e.saved;
}

/** Title shown by the editor: nano shows the name as typed, Notepad the file name. */
export function editorTitle(e: EditorState): string {
  if (e.kind === 'nano') return e.name === '' ? 'New Buffer' : e.name;
  return e.path === '' ? 'Untitled' : baseName(e.path, 'windows');
}

/** The question the editor is asking, as one line of text. */
export function editorQuestion(e: EditorState): string {
  if (e.prompt === 'write-name') return `File Name to Write: ${e.name}`;
  if (e.prompt === 'save-modified') return 'Save modified buffer?  Y Yes  N No  ^C Cancel';
  if (e.prompt === 'close-unsaved') return `Do you want to save changes to ${editorTitle(e)}?  Y Save  N Don't save  ^C Cancel`;
  return '';
}

export interface EditorStep {
  readonly editor: EditorState | null;
  readonly vfs: Vfs;
  readonly events: TerminalEvent[];
}

function appendLine(text: string, line: string): string {
  const base = text === '' || text.endsWith('\n') ? text : `${text}\n`;
  return `${base}${line}\n`;
}

function closed(e: EditorState, vfs: Vfs, events: TerminalEvent[]): EditorStep {
  events.push({ type: 'editor', editor: e.kind, action: 'closed', path: e.path });
  return { editor: null, vfs, events };
}

/** Write the buffer to `target` (nano: `name` typed at File Name to Write; '' keeps the current one). */
function writeOut(e: EditorState, vfs: Vfs, now: string, typedName: string): EditorStep {
  const events: TerminalEvent[] = [];
  const name = typedName === '' ? e.name : typedName;
  if (name === '') return { editor: { ...e, prompt: null, exitAfterWrite: false, message: '[ Cancelled ]' }, vfs, events };
  let path = e.path;
  if (typedName !== '' && typedName !== e.name) {
    const r = resolvePath(vfs, e.cwd, typedName.replace(/^~(?=$|[\\/])/, vfs.home));
    if (!r.ok) return { editor: { ...e, prompt: null, exitAfterWrite: false, message: `[ Error writing ${typedName}: No such file or directory ]` }, vfs, events };
    path = r.path;
  }
  const content = e.kind === 'nano' && e.text !== '' && !e.text.endsWith('\n') ? `${e.text}\n` : e.text;
  const denied = !editorMayWrite(vfs, path, e.privileged);
  const parentOk = lookup(vfs, parentPath(path, vfs.style))?.node.kind === 'dir';
  if (denied || !parentOk) {
    const message =
      e.kind === 'nano'
        ? `[ Error writing ${name}: ${parentOk ? 'Permission denied' : 'No such file or directory'} ]`
        : parentOk
          ? `Access is denied. You don't have permission to save ${path}: open Notepad from an elevated (administrator) prompt.`
          : `The path ${path} does not exist.`;
    events.push({ type: 'editor', editor: e.kind, action: 'save-failed', path, message });
    events.push({ type: 'error', code: parentOk ? 'permission-denied' : 'no-such-path', message: message.replace(/^\[ | \]$/g, '') });
    return { editor: { ...e, prompt: null, exitAfterWrite: false, message }, vfs, events };
  }
  const existed = lookup(vfs, path)?.node.kind === 'file';
  const w = putFile(vfs, path, content, { now });
  if (!w.ok) return { editor: { ...e, prompt: null, exitAfterWrite: false, message: `[ Error writing ${name} ]` }, vfs, events };
  events.push(existed ? { type: 'fs-changed', created: [], modified: [path] } : { type: 'fs-changed', created: [path] });
  const message = e.kind === 'nano' ? `[ Wrote ${plural(lineCount(content), 'line')} ]` : '';
  events.push({ type: 'editor', editor: e.kind, action: 'saved', path, message: message || `Saved ${path}` });
  const next: EditorState = { ...e, path, name, text: content, saved: content, prompt: null, exitAfterWrite: false, message };
  if (e.exitAfterWrite) return closed(next, w.vfs, events);
  return { editor: next, vfs: w.vfs, events };
}

/** One line typed while the editor is open (see the module comment for the key names). */
export function editorSubmit(e: EditorState, vfs: Vfs, now: string, line: string): EditorStep {
  const key = line.trim();
  const upper = key.toUpperCase();
  if (e.prompt === 'write-name') return writeOut(e, vfs, now, line.trim());
  if (e.prompt === 'save-modified' || e.prompt === 'close-unsaved') {
    if (/^(Y|YES|S|SAVE)$/.test(upper)) {
      if (e.kind === 'nano') return { editor: { ...e, prompt: 'write-name', exitAfterWrite: true, message: '' }, vfs, events: [] };
      return writeOut({ ...e, exitAfterWrite: true }, vfs, now, '');
    }
    if (/^(N|NO|DON'T SAVE|DONT SAVE)$/.test(upper)) return closed(e, vfs, []);
    return { editor: e, vfs, events: [] };
  }
  if (e.kind === 'nano') {
    if (upper === '^O') return { editor: { ...e, prompt: 'write-name', message: '' }, vfs, events: [] };
    if (upper === '^S') return e.name === '' ? { editor: { ...e, prompt: 'write-name', message: '' }, vfs, events: [] } : writeOut(e, vfs, now, '');
    if (upper === '^X') return isModified(e) ? { editor: { ...e, prompt: 'save-modified', message: '' }, vfs, events: [] } : closed(e, vfs, []);
  } else {
    if (upper === '^S') return writeOut(e, vfs, now, '');
    if (upper === '^W' || upper === 'ALT+F4') return isModified(e) ? { editor: { ...e, prompt: 'close-unsaved', message: '' }, vfs, events: [] } : closed(e, vfs, []);
  }
  return { editor: { ...e, text: appendLine(e.text, line), message: e.kind === 'nano' ? '' : e.message }, vfs, events: [] };
}

/** Ctrl+C: cancels the editor's question (nano prints `[ Cancelled ]`). */
export function editorCancel(e: EditorState): EditorState {
  if (e.prompt === null) return e;
  return { ...e, prompt: null, exitAfterWrite: false, message: e.kind === 'nano' ? '[ Cancelled ]' : '' };
}
