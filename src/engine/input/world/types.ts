/**
 * The simulated computer shared by the keyboard and trackpad tracks ("world").
 *
 * A world is the trackpad engine's `DesktopState` (windows, focus, overview, workspaces, pointer)
 * plus the contents of each window (editor document, terminal tabs, browser tabs, file manager),
 * system overlays (launcher, switcher, lock, screenshots, emoji picker, menus, dialogs…), the
 * pointing-device settings and one clipboard. Keys, gestures and clicks on simulated controls are
 * three input methods acting on the same pure state; every step returns an ordered semantic trace.
 * Nothing here touches the learner's real system: no DOM, no clock, no randomness.
 */
import type { DesktopProfileId } from '../../shared/types.ts';
import type { Chord, Modifier } from '../types.ts';
import type { EditorState, InputEvent } from '../keyboard/editor.ts';
import type { DesktopEvent, DesktopState, Point, Rect, AppKind, WindowLayout } from '../trackpad/desktop.ts';
import type { Gesture } from '../trackpad/gestures.ts';

/** A single-line or multi-line text field. Reuses the editor model (selection, undo, word moves). */
export type TextField = EditorState;

/* ------------------------------------------------------------------ app contents */

export interface FindState {
  readonly query: TextField;
  /** Present when the replace row is shown. */
  readonly replace: TextField | null;
  readonly focus: 'query' | 'replace' | 'doc';
  /** Index of the current match, -1 when none is current. */
  readonly index: number;
}

export interface EditorContent {
  readonly kind: 'editor';
  /** File name, or 'Untitled' for a new document. */
  readonly name: string;
  /** The document exists on disk (a first save asks for a name). */
  readonly hasFile: boolean;
  /** Text at the last save; the document is dirty when it differs. */
  readonly savedText: string;
  readonly doc: TextField;
  /** Rich-text document (keeps formatting on a normal paste). */
  readonly rich: boolean;
  /** Snippets pasted WITH their source formatting (a plain paste never adds one). */
  readonly marks: readonly string[];
  readonly find: FindState | null;
  /** Last find query, reused by "find next" after the bar is closed. */
  readonly lastQuery: string;
  /** First visible line (vertical scroll) and number of visible lines. */
  readonly scrollTop: number;
  readonly viewRows: number;
}

export type ShellFlavour = 'zsh' | 'bash' | 'pwsh';

/** A snapshot of a vim buffer (undo history). */
export interface VimSnapshot {
  readonly lines: readonly string[];
  readonly row: number;
  readonly col: number;
}

/** vim running in the terminal: the "survival" subset (modes, :w :q :q! :wq, u, /, dd, yy, p). */
export interface VimState extends VimSnapshot {
  readonly file: string;
  /** Buffer contents at the last write (the file on disk). */
  readonly saved: readonly string[];
  readonly mode: 'normal' | 'insert' | 'command' | 'search';
  /** Text typed after ':' or '/'. */
  readonly cmd: string;
  /** Operator waiting for its second key ('d', 'y', 'g', 'Z'). */
  readonly pending: string;
  readonly register: readonly string[] | null;
  readonly undo: readonly VimSnapshot[];
  readonly redo: readonly VimSnapshot[];
  /** Last message on the command line (written, E37…). */
  readonly message: string;
  readonly lastSearch: string;
  /** vim was opened by `git commit` to edit the commit message. */
  readonly commit: boolean;
  readonly writes: number;
  /** How vim ended (set when it exits): 'saved', 'discarded' or 'unchanged'. */
  readonly exit: string | null;
}

/** A tmux pane, as a rectangle in a unit square (0..1). */
export interface TmuxPane {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface TmuxWindow {
  readonly name: string;
  readonly panes: readonly TmuxPane[];
  readonly active: number;
}

/** A tmux session attached in a terminal tab. */
export interface TmuxState {
  readonly session: string;
  readonly windows: readonly TmuxWindow[];
  readonly active: number;
  /** The prefix (Ctrl + B) was pressed: the next key is a tmux command. */
  readonly prefix: boolean;
  /** Copy mode with its scroll offset (lines above the bottom). */
  readonly copy: { readonly offset: number } | null;
  /** Farthest copy-mode scroll reached (lines). */
  readonly peak: number;
  readonly seq: number;
}

export interface TermTab {
  readonly id: string;
  readonly title: string;
  readonly line: TextField;
  readonly output: readonly string[];
  readonly history: readonly string[];
  /** Foreground program still running (Ctrl+C interrupts it). */
  readonly running: string | null;
  /** Reverse history search (Ctrl+R) in progress. */
  readonly search: { readonly query: string; readonly skip: number } | null;
  /** Shell has exited (Ctrl+D on an empty line, or `exit`). */
  readonly exited: boolean;
  /** Text selected in the output (copy source). */
  readonly selection: string | null;
  /** Consecutive Tab presses on the same word (bash lists candidates on the second). */
  readonly tabPresses: number;
  /** PowerShell Tab cycling state. */
  readonly cycle: { readonly base: string; readonly index: number } | null;
  /** History browsing index (↑/↓), -1 when editing a fresh line. */
  readonly historyIndex: number;
  /** Clear-screen count (Ctrl+L / `clear`). */
  readonly clears: number;
  /** vim running in this tab. */
  readonly vim: VimState | null;
  /** The last vim session after it exited (what was written, how it ended). */
  readonly lastVim: VimState | null;
  /** tmux attached in this tab. */
  readonly tmux: TmuxState | null;
}

export interface TerminalContent {
  readonly kind: 'terminal';
  readonly shell: ShellFlavour;
  readonly tabs: readonly TermTab[];
  readonly active: number;
  readonly find: { readonly query: TextField; readonly index: number } | null;
  readonly menubar: boolean;
  /** Files vim can open (name → text), e.g. on the server reached over ssh. */
  readonly files: Readonly<Record<string, string>>;
  /** Detached tmux sessions (still running on the machine). */
  readonly detached: readonly TmuxState[];
  /** Connected over ssh to the lab server (the prompt shows user@lab). */
  readonly remote: boolean;
}

/* ------------------------------------------------------------------ code editor */

export interface CodeFile {
  readonly name: string;
  readonly text: string;
}

export interface CodeRange {
  readonly anchor: number;
  readonly focus: number;
}

/** A diagnostic with a quick fix: on `line` (0-based) of `file`, replace `find` with `replace`. */
export interface CodeFix {
  readonly file: string;
  readonly line: number;
  readonly label: string;
  readonly find: string;
  readonly replace: string;
}

/**
 * A generic code editor (VS Code-like keyboard model, its own look). The active file's text lives in
 * `doc`; the other files keep theirs in `files`.
 */
export interface CodeContent {
  readonly kind: 'code';
  readonly files: readonly CodeFile[];
  /** Open editors (file names), in tab order. */
  readonly open: readonly string[];
  readonly active: number;
  readonly doc: TextField;
  /** Additional cursors/selections (multi-cursor); the primary one is `doc`. */
  readonly extra: readonly CodeRange[];
  /** Selections before each "expand selection", for "shrink". */
  readonly expand: readonly CodeRange[];
  readonly sidebar: 'explorer' | 'search' | null;
  /** Integrated terminal panel shown. */
  readonly panel: boolean;
  readonly focus: 'editor' | 'panel' | 'search';
  /** Editor groups side by side (split editor). */
  readonly groups: number;
  /** Quick Open / Command Palette. The query prefix picks the mode: '>' commands, '@' symbols, ':' line, none files. */
  readonly palette: { readonly query: TextField; readonly selected: number } | null;
  /** Search across files query (search view). */
  readonly search: TextField | null;
  readonly peek: { readonly name: string; readonly file: string; readonly line: number } | null;
  readonly rename: { readonly from: string; readonly field: TextField } | null;
  readonly fixes: readonly CodeFix[];
  readonly quickFix: { readonly selected: number } | null;
  /** Labels of quick fixes applied. */
  readonly applied: readonly string[];
}

export interface BrowserTab {
  readonly id: string;
  /** Visited URLs; `index` is the current one. */
  readonly history: readonly string[];
  readonly index: number;
  /** Number of loads of the current page (a reload increments it). */
  readonly loads: number;
  /** Hard reloads (cache bypassed) of the current page. */
  readonly hardLoads?: number;
}

export type DevToolsPanel = 'elements' | 'console' | 'network' | 'sources';

/** Chrome-style developer tools docked in the browser window. */
export interface DevToolsState {
  readonly panel: DevToolsPanel;
  /** "Select an element to inspect" picker armed. */
  readonly picker: boolean;
  /** Command menu (Run command) with its query. */
  readonly menu: { readonly query: TextField; readonly selected: number } | null;
  /** Device toolbar (responsive viewport) shown. */
  readonly device: boolean;
  readonly javascript: boolean;
  /** Keyboard focus is inside DevTools (not on the page). */
  readonly focused: boolean;
}

export interface BrowserContent {
  readonly kind: 'browser';
  readonly tabs: readonly BrowserTab[];
  readonly active: number;
  /** Recently closed tabs, most recent last. */
  readonly closed: readonly BrowserTab[];
  /** Address field when it has focus (selected text replaced by typing). */
  readonly address: TextField | null;
  readonly private: boolean;
  readonly devtools: DevToolsState | null;
}

export interface FileEntry {
  readonly name: string;
  readonly kind: 'folder' | 'file';
  readonly hidden?: boolean;
}

export interface FilesContent {
  readonly kind: 'files';
  readonly path: string;
  readonly tree: Readonly<Record<string, readonly FileEntry[]>>;
  readonly selected: string | null;
  /** Inline rename field (name stem selected). */
  readonly renaming: TextField | null;
  readonly showHidden: boolean;
  /** Files opened from this window (newest last). */
  readonly opened: readonly string[];
  readonly pane: 'list' | 'sidebar' | 'location';
}

export interface ViewerContent {
  readonly kind: 'viewer';
  readonly image: string;
  readonly rotation: number;
}

export interface SettingsContent {
  readonly kind: 'settings';
  readonly panel: 'trackpad' | 'mouse' | 'accessibility';
}

export interface NotesContent {
  readonly kind: 'notes';
}

export type AppContent = EditorContent | TerminalContent | BrowserContent | FilesContent | ViewerContent | SettingsContent | NotesContent | CodeContent;

/* ------------------------------------------------------------------ system overlays */

export interface MenuItem {
  readonly label: string;
  /** World command run when the item is chosen (undefined = harmless, closes the menu). */
  readonly command?: string;
  /** Accelerator letter (Windows window menu: M = Move). */
  readonly key?: string;
}

export interface MenuState {
  readonly kind: 'bar' | 'window' | 'context' | 'snap';
  readonly windowId: string | null;
  readonly menus: readonly { readonly title: string; readonly items: readonly MenuItem[] }[];
  readonly menu: number;
  readonly item: number;
}

export interface DialogControl {
  readonly id: string;
  readonly kind: 'checkbox' | 'button' | 'text';
  readonly label: string;
  readonly checked?: boolean;
  /** The default button (Enter activates it). */
  readonly primary?: boolean;
  /** Cancel button (Escape activates it). */
  readonly cancel?: boolean;
}

export interface DialogState {
  readonly id: string;
  readonly kind: 'form' | 'save' | 'unsaved';
  readonly title: string;
  readonly controls: readonly DialogControl[];
  readonly focus: number;
  readonly result: string | null;
  /** Save dialog: the name field. */
  readonly name: TextField | null;
  /** Window the dialog belongs to. */
  readonly windowId: string | null;
  /** What the dialog continues with once answered (quit, close). */
  readonly then?: string;
}

export interface Capture {
  readonly id: string;
  readonly kind: 'full' | 'region' | 'window';
  /** Where the image went: a file name in a folder, or the clipboard. */
  readonly file: string | null;
  readonly folder: string | null;
  readonly clipboard: boolean;
  readonly windowId: string | null;
}

export type LauncherKind = 'spotlight' | 'start' | 'search' | 'activities' | 'run' | 'app-grid' | 'krunner' | 'kickoff';

export interface SystemState {
  readonly locked: boolean;
  /** Windows moved aside by "show desktop" (toggling brings them back). */
  readonly desktopShown: boolean;
  readonly launcher: { readonly kind: LauncherKind; readonly query: TextField; readonly selected: number } | null;
  readonly switcher: { readonly kind: 'apps' | 'windows'; readonly order: readonly string[]; readonly index: number } | null;
  readonly overviewIndex: number;
  readonly notifications: 'notifications' | 'widgets' | null;
  readonly emoji: { readonly query: string; readonly selected: number; readonly target: string | null } | null;
  readonly shot: { readonly mode: 'region' | 'window' | 'full' | 'toolbar' | 'ui'; readonly to: 'file' | 'clipboard' } | null;
  readonly captures: readonly Capture[];
  /** System magnification level (1 = off). */
  readonly magnifier: number;
  readonly menu: MenuState | null;
  readonly moveMode: { readonly windowId: string; readonly from: Rect } | null;
  readonly dialog: DialogState | null;
  readonly lookup: { readonly word: string; readonly windowId: string } | null;
  /** Files placed on the desktop (screenshots). */
  readonly desktopFiles: readonly string[];
  /** A window-snap overlay (Windows Snap layouts) is open. */
  readonly snapLayouts: boolean;
}

/** Pointing-device and keyboard-navigation settings of the simulated computer. */
export interface PadSettings {
  readonly tapToClick: boolean;
  /** Tracking speed, 1 (slow) … 10 (fast). Scales pad slides to pointer travel. */
  readonly pointerSpeed: number;
  readonly naturalScrolling: boolean;
  /** macOS Accessibility > Pointer Control > Trackpad Options > Use trackpad for dragging: three-finger drag. */
  readonly threeFingerDrag: boolean;
  /** Momentum (inertial) scrolling. */
  readonly inertia: boolean;
  readonly missionControlFingers: 3 | 4;
  /** macOS Accessibility > Zoom: use scroll gesture with a modifier key (Control) to zoom. */
  readonly zoomWithModifier: boolean;
  /** macOS keyboard navigation (Tab reaches every control). */
  readonly keyboardNavigation: boolean;
}

export interface Clipboard {
  readonly text: string;
  /** Copied from a formatted source (web page, rich document). */
  readonly rich: boolean;
}

/** A button held down on the pointer: what the next moves drag. */
export interface PointerHold {
  readonly kind: 'item' | 'text' | 'title' | 'region' | 'none';
  readonly windowId: string | null;
  readonly start: Point;
  readonly itemId?: string;
  /** Text index where a text selection started. */
  readonly anchor?: number;
  readonly fromRect?: Rect;
  readonly moved: boolean;
}

/** What the pointer is over in an app view (text, link, word, tab), set by the UI's hover/press. */
export interface Aim {
  readonly windowId: string;
  readonly kind: 'text' | 'link' | 'word' | 'item';
  /** Text index (editor) for 'text' and 'word'. */
  readonly index?: number;
  /** Link URL, file name or word. */
  readonly label?: string;
}

export interface World extends DesktopState {
  readonly apps: Readonly<Record<string, AppContent>>;
  readonly sys: SystemState;
  readonly settings: PadSettings;
  readonly clipboard: Clipboard;
  readonly hold: PointerHold | null;
  readonly aim: Aim | null;
  /** Deterministic id counter for new windows and tabs. */
  readonly seq: number;
}

/* ------------------------------------------------------------------ actions */

/** Extra pointer gestures of the world (the trackpad engine's `Gesture` covers the rest). */
export type WorldGesture =
  | Gesture
  /** Primary click: a tap (needs Tap to click), a physical press, or a mouse button, with optional modifiers. */
  | { readonly type: 'click'; readonly via: 'tap' | 'press' | 'mouse'; readonly modifiers?: readonly Modifier[] }
  | { readonly type: 'doubleClick'; readonly via: 'tap' | 'press' | 'mouse' }
  | { readonly type: 'secondaryClick'; readonly via: 'two-finger-tap' | 'corner-press' | 'mouse-right' | 'control-click' | 'keyboard' }
  | { readonly type: 'middleClick'; readonly via: 'three-finger-tap' | 'wheel-press' | 'both-buttons' }
  | { readonly type: 'threeFingerTap' }
  | { readonly type: 'forceClick' }
  | { readonly type: 'smartZoom' }
  | { readonly type: 'rotate'; readonly degrees: number }
  /** Two-finger slide using the world's scroll-direction setting (optionally with a held key). */
  | { readonly type: 'slide2'; readonly dx: number; readonly dy: number; readonly modifiers?: readonly Modifier[] }
  /** A quick two-finger flick: with inertia the content keeps coasting. */
  | { readonly type: 'flick'; readonly dx: number; readonly dy: number }
  /** Two-finger horizontal swipe (browser back/forward on macOS). */
  | { readonly type: 'swipe2'; readonly direction: 'left' | 'right' }
  /** Two fingers from the right edge leftwards (macOS Notification Center). */
  | { readonly type: 'edgeSwipe' }
  /** Thumb and three fingers spread apart (macOS show desktop). */
  | { readonly type: 'thumbSpread' }
  | { readonly type: 'mouseWheel'; readonly dx: number; readonly dy: number; readonly modifiers?: readonly Modifier[] }
  /** Press and hold at the pointer; moves drag until `release`. */
  | { readonly type: 'hold' }
  | { readonly type: 'moveTo'; readonly x: number; readonly y: number }
  | { readonly type: 'release' }
  /** macOS three-finger drag: drag what is under the pointer to (x, y). */
  | { readonly type: 'threeFingerDrag'; readonly x: number; readonly y: number }
  /** Point at something inside an app view (null = the pointer left it). */
  | { readonly type: 'aim'; readonly target: Aim | null }
  /** Pointer travel from a pad slide of (dx, dy) in pad units (0..1), scaled by the tracking speed. */
  | { readonly type: 'padSlide'; readonly dx: number; readonly dy: number };

/** Clicks on simulated controls (buttons, toggles, menu items, tabs) inside the simulated apps. */
export type UiAction =
  | { readonly type: 'setting'; readonly key: keyof PadSettings; readonly value: boolean | number }
  | { readonly type: 'find-toggle-replace' }
  | { readonly type: 'replace-one' }
  | { readonly type: 'replace-all' }
  | { readonly type: 'tab'; readonly windowId: string; readonly index: number }
  | { readonly type: 'dialog-button'; readonly id: string }
  | { readonly type: 'dialog-check'; readonly id: string }
  | { readonly type: 'emoji'; readonly char: string }
  | { readonly type: 'launch'; readonly app: AppKind }
  | { readonly type: 'menu-item'; readonly menu: number; readonly item: number }
  | { readonly type: 'explorer-hidden-items' }
  | { readonly type: 'tray-notifications' }
  | { readonly type: 'unlock' }
  | { readonly type: 'viewer-rotate' }
  | { readonly type: 'shot-mode'; readonly mode: 'full' | 'region' | 'window' }
  | { readonly type: 'shot-capture' }
  | { readonly type: 'dock'; readonly app: AppKind }
  | { readonly type: 'focus-window'; readonly windowId: string }
  | { readonly type: 'close-overlay' };

export type WorldAction =
  | { readonly kind: 'key'; readonly chord: Chord }
  /** Every held modifier was released (commits the app switcher). */
  | { readonly kind: 'release' }
  | { readonly kind: 'gesture'; readonly gesture: WorldGesture }
  | { readonly kind: 'ui'; readonly ui: UiAction };

/* ------------------------------------------------------------------ events */

export type WorldEvent =
  | InputEvent
  | DesktopEvent
  /** A physical gesture was performed (method evidence for grading). */
  | { readonly type: 'gesture'; readonly token: string }
  /** A simulated control was clicked (method evidence for grading). */
  | { readonly type: 'ui'; readonly token: string }
  /** A semantic effect on the world: 'tab.reopened', 'window.minimized', 'term.interrupted'… */
  | { readonly type: 'effect'; readonly id: string; readonly detail?: string; readonly windowId?: string };

export interface WorldSpecWindow {
  readonly id: string;
  readonly app: AppKind;
  readonly title?: string;
  readonly rect: Rect;
  readonly items?: readonly string[];
  readonly contentHeight?: number;
  readonly contentWidth?: number;
  readonly columns?: boolean;
  readonly workspace?: number;
  readonly minimized?: boolean;
  readonly layout?: WindowLayout;
  /** Initial app zoom (1 = 100 %). */
  readonly zoom?: number;
  /** Initial scroll offset. */
  readonly scroll?: Point;
  readonly content?: AppContentSpec;
}

/** A tmux session in a spec: windows given by their pane split directions. */
export interface TmuxSpec {
  readonly session: string;
  /** One entry per window: the splits applied to its first pane ('h' = side by side, 'v' = stacked). */
  readonly windows?: readonly (readonly ('h' | 'v')[])[];
  readonly active?: number;
}

export interface TermTabSpec {
  readonly title?: string;
  readonly line?: string;
  readonly cursor?: number;
  readonly output?: readonly string[];
  readonly history?: readonly string[];
  readonly running?: string;
  readonly selection?: string;
  /** Start inside vim on this file. `saved` is the file on disk when it differs from `text`. */
  readonly vim?: { readonly file: string; readonly text: string; readonly saved?: string; readonly commit?: boolean; readonly row?: number; readonly col?: number; readonly mode?: 'normal' | 'insert' };
  readonly tmux?: TmuxSpec;
}

/** Compact authoring form of window contents (see `create.ts`). */
export type AppContentSpec =
  | { readonly kind: 'editor'; readonly name?: string; readonly text: string; readonly caret?: number; readonly anchor?: number; readonly saved?: boolean; readonly hasFile?: boolean; readonly rich?: boolean; readonly viewRows?: number; readonly redo?: readonly string[]; readonly undo?: readonly string[]; readonly find?: string; readonly scrollTop?: number }
  | { readonly kind: 'terminal'; readonly tabs: readonly TermTabSpec[]; readonly active?: number; readonly files?: Readonly<Record<string, string>>; readonly remote?: boolean; readonly detached?: readonly TmuxSpec[] }
  | { readonly kind: 'browser'; readonly tabs: readonly { readonly history: readonly string[]; readonly index?: number }[]; readonly active?: number; readonly closed?: readonly string[]; readonly private?: boolean; readonly devtools?: Partial<DevToolsState> }
  | { readonly kind: 'code'; readonly files: readonly CodeFile[]; readonly open?: readonly string[]; readonly active?: number; readonly caret?: number; readonly anchor?: number; readonly sidebar?: boolean; readonly panel?: boolean; readonly fixes?: readonly CodeFix[] }
  | { readonly kind: 'files'; readonly path: string; readonly tree: Readonly<Record<string, readonly FileEntry[]>>; readonly selected?: string; readonly showHidden?: boolean }
  | { readonly kind: 'viewer'; readonly image: string; readonly rotation?: number }
  | { readonly kind: 'settings'; readonly panel: SettingsContent['panel'] }
  | { readonly kind: 'notes' };

export interface WorldSpec {
  readonly windows: readonly WorldSpecWindow[];
  readonly workspaceCount?: number;
  /** Workspace shown at the start (default 0). */
  readonly workspace?: number;
  readonly focused?: string;
  readonly settings?: Partial<PadSettings>;
  readonly clipboard?: Partial<Clipboard>;
  readonly dialog?: Omit<DialogState, 'result' | 'focus' | 'name'> & { readonly focus?: number };
  readonly pointer?: Point;
  readonly desktopShown?: boolean;
  /** Initial system magnification (1 = off). */
  readonly magnifier?: number;
  readonly notifications?: 'notifications' | 'widgets';
}

export type { DesktopProfileId };
