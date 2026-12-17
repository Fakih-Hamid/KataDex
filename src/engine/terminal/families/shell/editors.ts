/**
 * Editor commands: nano (bash, zsh) and notepad / notepad.exe (cmd.exe, PowerShell). They open the
 * editor model of editor.ts; the session keeps it open until it closes.
 */
import { openEditor, writesAsAdmin } from '../../editor.ts';
import type { Run } from '../../exec.ts';
import type { CommandDef } from '../../profiles/profile.ts';
import { lookup } from '../../vfs.ts';

function def(name: string, run: CommandDef['run'], omitted: readonly string[]): CommandDef {
  return { meta: { name, kind: 'external', verification: 'partial-simulation', omitted }, pathArgs: (args) => args.filter((a) => a.quoted || !/^[-+/]/.test(a.value)), run };
}

function privileged(run: Run): boolean {
  return writesAsAdmin(run);
}

function nanoCommand(): CommandDef {
  return def('nano', (args, run) => {
    const files = args.filter((a) => a.quoted || !a.value.startsWith('-'));
    const option = args.find((a) => !a.quoted && a.value.startsWith('-'));
    if (option) {
      run.unsupported(`nano ${option.value} is not simulated; nano FILE opens the file.`, option);
      return;
    }
    if (files.length > 1) {
      run.unsupported('Several files at once (nano buffers) are not simulated; open one file.');
      return;
    }
    if (!run.stdoutIsTerminal) {
      run.err('Too many errors from stdin\n');
      run.status = 1;
      return;
    }
    const token = files[0];
    const path = token ? (run.resolve(token) ?? '') : '';
    run.editor = openEditor({ kind: 'nano', vfs: run.vfs, cwd: run.cwd, path, name: token?.value ?? '', privileged: privileged(run) });
    run.emit({ type: 'editor', editor: 'nano', action: 'opened', path });
    run.status = 0;
  }, ['the editor is GNU nano 7.2 with the keys ^O Write Out, ^S Save and ^X Exit; search, cut and paste, syntax colours and options are not simulated', 'lines typed at the simulator input are added at the end of the text']);
}

function notepadCommand(name: string): CommandDef {
  return def(name, (args, run) => {
    const files = args.filter((a) => a.quoted || !a.value.startsWith('/'));
    if (files.length > 1) {
      // Notepad takes the whole rest of the line as one file name.
      run.unsupported('Notepad opens one file; quote a name that contains spaces.');
      return;
    }
    const token = files[0];
    const path = token ? (run.resolve(token) ?? '') : '';
    if (token && path !== '') {
      const node = lookup(run.vfs, path)?.node;
      if (node?.kind === 'dir') {
        run.unsupported(`${token.value} is a folder: Notepad opens files.`, token);
        return;
      }
      if (!node && !run.confirm(`Cannot find the ${token.value} file.\n\nDo you want to create a new file? (y/n) `)) {
        run.status = 0;
        return;
      }
    }
    run.editor = openEditor({ kind: 'notepad', vfs: run.vfs, cwd: run.cwd, path, name: token?.value ?? '', privileged: privileged(run) });
    run.emit({ type: 'editor', editor: 'notepad', action: 'opened', path });
    run.status = 0;
  }, ['the Notepad window stays in front of the terminal until it closes (a real one leaves the prompt usable)', 'File > Save (Ctrl+S) and closing the window; menus other than File are not simulated', 'lines typed at the simulator input are added at the end of the text']);
}

export function editorsPosix(): Record<string, CommandDef> {
  return { nano: nanoCommand() };
}

export function editorsWindows(): Record<string, CommandDef> {
  return { notepad: notepadCommand('notepad'), 'notepad.exe': notepadCommand('notepad.exe') };
}
