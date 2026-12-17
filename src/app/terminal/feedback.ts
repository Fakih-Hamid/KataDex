/**
 * Teaching feedback derived from the semantic event trace of one submitted line.
 * No command string is matched here: every sentence comes from an event.
 * `lines` and `errors` are short (one idea each); `details` holds the longer "Why?" explanations.
 */
import { baseName, parentPath, type ShellProfileId, type TerminalEvent, type TerminalState } from '@/engine/terminal';

export interface StepFeedback {
  /** Short sentences describing what the shell did. */
  readonly lines: readonly string[];
  /** Short, precise error explanations. */
  readonly errors: readonly string[];
  /** Longer explanations shown behind a disclosure. */
  readonly details: readonly string[];
  /** Simulator notices (`unsupported` events): the shell did not run this line. */
  readonly notices: readonly string[];
  readonly exitStatus: number | undefined;
  /** Set when a location command printed the working directory. */
  readonly printedLocation: string | undefined;
  /** Directory entries printed by a listing, as absolute paths. */
  readonly listed: readonly string[];
  /** Paths created on this step. */
  readonly created: readonly string[];
  readonly historyEdited: boolean;
  readonly cleared: boolean;
}

export const EMPTY_FEEDBACK: StepFeedback = {
  lines: [],
  errors: [],
  details: [],
  notices: [],
  exitStatus: undefined,
  printedLocation: undefined,
  listed: [],
  created: [],
  historyEdited: false,
  cleared: false,
};

export function shellName(profile: ShellProfileId): string {
  switch (profile) {
    case 'linux-bash':
      return 'bash';
    case 'macos-zsh':
      return 'zsh';
    case 'windows-cmd':
      return 'cmd.exe';
    case 'windows-pwsh':
      return 'PowerShell';
  }
}

function joinPath(dir: string, name: string, style: 'posix' | 'windows'): string {
  const sep = style === 'windows' ? '\\' : '/';
  return dir.endsWith(sep) ? dir + name : dir + sep + name;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function describeStep(before: TerminalState, after: TerminalState, events: readonly TerminalEvent[], line: string | undefined): StepFeedback {
  const shell = shellName(after.profile);
  const style = after.vfs.style;
  const lines: string[] = [];
  const errors: string[] = [];
  const details: string[] = [];
  const notices: string[] = [];
  const listed: string[] = [];
  const created: string[] = [];
  let exitStatus: number | undefined;
  let printedLocation: string | undefined;
  let historyEdited = false;
  let cleared = false;
  let stdoutCount = 0;
  let stderrCount = 0;

  const errorEvents = events.filter((e): e is Extract<TerminalEvent, { type: 'error' }> => e.type === 'error');
  const unchanged = events.find((e): e is Extract<TerminalEvent, { type: 'cwd-unchanged' }> => e.type === 'cwd-unchanged');

  for (const ev of events) {
    switch (ev.type) {
      case 'output':
        if (ev.text.trim() !== '') {
          if (ev.stream === 'stdout') stdoutCount += 1;
          else stderrCount += 1;
        }
        break;
      case 'cwd-changed':
        lines.push('Nice, the marker moved. Nothing printed: silence is success.');
        details.push(`The prompt now shows ${ev.to} instead of ${ev.from}. Every folder stayed where it was; only your position changed.`);
        break;
      case 'cwd-unchanged': {
        const where = before.cwd;
        const err = errorEvents[0];
        if (err?.code === 'no-such-path') {
          errors.push(`${shell} looked for ${ev.attempted} inside ${where} and found nothing.`);
          lines.push('You have not moved.');
        } else if (err?.code === 'not-a-directory') {
          errors.push(`${ev.attempted} is a file, not a folder. You have not moved.`);
        } else if (err?.code === 'too-many-arguments') {
          errors.push(`${shell} split "${ev.attempted}" into several words. Quote names with spaces.`);
          lines.push('You have not moved.');
        } else if (err?.code === 'oldpwd-unset') {
          errors.push('No previous folder to go back to yet. You have not moved.');
        } else {
          errors.push(`No change: ${ev.reason}.`);
        }
        details.push(`A failed change leaves you exactly where you were: ${where}. The failed line stays in the history; ↑ brings it back to fix it.`);
        break;
      }
      case 'listing': {
        const names = ev.entries.filter((n) => n !== '.' && n !== '..');
        for (const n of names) listed.push(joinPath(ev.dir, n, style));
        lines.push(names.length === 0 ? `${baseName(ev.dir, style) || ev.dir} is empty: nothing printed.` : `${plural(names.length, 'entry', 'entries')} printed; the same rows are outlined in the tree.`);
        if (names.length > 0) details.push(`Listed from ${ev.dir}: ${names.join(', ')}. Only the names the shell actually printed are outlined.`);
        break;
      }
      case 'location-shown':
        printedLocation = ev.path;
        lines.push(`Your location, printed: ${ev.path}`);
        details.push(`The last component, ${baseName(ev.path, style) || ev.path}, is the folder you are in. It matches the breadcrumb above the tree.`);
        break;
      case 'file-read':
        lines.push(`${baseName(ev.path, style) || ev.path} printed in full (${plural(ev.lineCount, 'line', 'lines')}). The file is unchanged.`);
        break;
      case 'search': {
        for (const f of ev.files) {
          const n = f.matchedLines.length;
          const where = n > 0 ? `: line${n === 1 ? '' : 's'} ${f.matchedLines.join(', ')}` : '';
          lines.push(`${plural(n, 'matching line', 'matching lines')}${where}.`);
          details.push(
            `Pattern "${ev.pattern}", ${ev.ignoreCase ? 'ignoring case' : 'exact case'}${ev.invert ? ', inverted' : ''}, over ${f.totalLines} lines of ${baseName(f.path, style)}.` +
              (f.occurrences !== n && !ev.invert ? ` The text occurs ${f.occurrences} times in total: a line that contains it twice is still one line.` : ''),
          );
        }
        if (ev.countOnly) lines.push('Only the count was printed, not the lines.');
        break;
      }
      case 'fs-changed': {
        const names = (ps: readonly string[]) => ps.map((p) => baseName(p, style) || p).join(', ');
        if (ev.created.length > 0) {
          created.push(...ev.created);
          lines.push(`Created ${names(ev.created)}. The tree gained it.`);
          details.push(`New node${ev.created.length === 1 ? '' : 's'} inside ${ev.created[0] ? parentPath(ev.created[0], style) : after.cwd}.`);
        }
        if (ev.moved && ev.moved.length > 0) {
          created.push(...ev.moved.map((m) => m.to));
          lines.push(`Moved ${names(ev.moved.map((m) => m.from))}: nothing is left at the old place.`);
        }
        if (ev.removed && ev.removed.length > 0) lines.push(`Removed ${names(ev.removed)}. There is no Recycle Bin or Trash here.`);
        if (ev.modified && ev.modified.length > 0) lines.push(`Changed ${names(ev.modified)}: its old content is gone.`);
        break;
      }
      case 'question':
        lines.push('The shell is asking you first: answer on the next line.');
        break;
      case 'answered':
        lines.push(ev.accepted ? 'You answered yes.' : 'You answered no: nothing was changed.');
        break;
      case 'simulator-note':
        lines.push(ev.text);
        break;
      case 'job-started':
        if (ev.background) lines.push(`Started in the background as job ${ev.id} (PID ${ev.pid}). The prompt is free.`);
        else lines.push('The program is running in the foreground: the prompt comes back when it ends.');
        break;
      case 'process-signal':
        if (ev.outcome === 'terminated' || ev.outcome === 'killed') lines.push(`Process ${ev.pid} stopped (${ev.signal}).`);
        else if (ev.outcome === 'stopped') lines.push(`Process ${ev.pid} is suspended. fg or bg brings it back.`);
        break;
      case 'session-closed':
        lines.push('The shell ended.');
        break;
      case 'error':
        if (unchanged) break; // explained with the location
        switch (ev.code) {
          case 'command-not-found':
            errors.push(/\S\.\.(:|')/.test(ev.message) ? `${shell} read the dots as part of the name. Add a space before ..` : `${shell} knows no command with that name. Nothing ran.`);
            break;
          case 'no-such-path':
            errors.push(`${shell} found no such path from ${before.cwd}. Nothing changed.`);
            break;
          case 'is-a-directory':
            errors.push('That is a folder: it cannot be printed as text.');
            break;
          case 'already-exists':
            errors.push('Already exists; nothing created.');
            break;
          case 'invalid-option':
          case 'unknown-parameter':
            errors.push(`${shell} rejected an unknown option. Nothing ran.`);
            break;
          case 'syntax-error':
            errors.push(`${shell} could not parse the line.`);
            details.push(ev.message);
            break;
          case 'no-match':
            errors.push('No matching line. A valid result, not an error.');
            break;
          default:
            errors.push(ev.message);
        }
        break;
      case 'unsupported':
        notices.push(ev.reason);
        break;
      case 'cleared':
        cleared = true;
        lines.push('Screen cleared. History intact: ↑ still works.');
        break;
      case 'history-edit':
        historyEdited = true;
        lines.push('Recalled with ↑, edited, then submitted. That is history editing.');
        details.push(`Original: ${ev.original} — revised: ${ev.revised}. The shell only ever saw the revised line.`);
        break;
      case 'exit':
        exitStatus = ev.status;
        break;
      case 'prompt':
      case 'path-resolved':
        break;
    }
  }

  if (line !== undefined && line.trim() === '' && lines.length === 0 && errors.length === 0 && notices.length === 0) {
    lines.push('An empty line: just a new prompt.');
  }
  if (lines.length === 0 && errors.length === 0 && notices.length === 0 && (stdoutCount > 0 || stderrCount > 0)) {
    lines.push(stderrCount > 0 ? 'The command wrote to the error stream.' : 'The command printed its output.');
  }
  if (notices.length > 0 && lines.length === 0 && errors.length === 0) {
    lines.push(`Nothing ran: ${shell} never received this line.`);
  }

  return { lines, errors, details, notices, exitStatus, printedLocation, listed, created, historyEdited, cleared };
}

/** One sentence for the live region. */
export function announce(fb: StepFeedback): string {
  return [...fb.notices.map((n) => `Simulator notice: ${n}`), ...fb.errors, ...fb.lines].join(' ');
}
