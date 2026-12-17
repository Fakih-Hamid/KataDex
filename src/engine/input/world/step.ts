/**
 * `stepWorld`: one entry point for keys, modifier release, gestures and clicks on simulated controls.
 * Returns the next world and an ordered semantic trace. Also: method tokens read from a trace.
 */
import type { DesktopProfileId, StepResult } from '../../shared/types.ts';
import { chordKey } from '../keyboard/bindings.ts';
import { editorCommand, filesCommand, fx, none, terminalCommand, browserCommand, type R } from './apps.ts';
import { contentOf, field, setContent } from './create.ts';
import { answerDialog, chooseMenuItem, stepKey, stepRelease } from './keys.ts';
import { stepGesture } from './pointer.ts';
import { activate, captureShot, insertText, launchApp, runCommand } from './system.ts';
import type { UiAction, World, WorldAction, WorldEvent } from './types.ts';

const u = (token: string): WorldEvent => ({ type: 'ui', token });

function stepUi(w: World, a: UiAction, profile: DesktopProfileId): R {
  const id = w.focusedWindowId;
  switch (a.type) {
    case 'setting': {
      const settings = { ...w.settings, [a.key]: a.value };
      return { w: { ...w, settings }, ev: [u(`setting.${a.key}`), fx('setting.changed', { detail: `${a.key}=${String(a.value)}` })] };
    }
    case 'find-toggle-replace': {
      const c = contentOf(w, id, 'editor');
      if (c === undefined || id === null) return none(w);
      const find = c.find ?? { query: field(c.lastQuery), replace: null, focus: 'query' as const, index: -1 };
      const next = { ...find, replace: find.replace === null ? field('') : null, focus: find.replace === null ? ('replace' as const) : ('query' as const) };
      return { w: setContent(w, id, { ...c, find: next }), ev: [u('find-toggle-replace'), fx(next.replace !== null ? 'replace.opened' : 'replace.closed', { windowId: id })] };
    }
    case 'replace-one':
    case 'replace-all': {
      if (id === null) return none(w);
      const r = editorCommand(w, id, a.type === 'replace-one' ? 'replace.one' : 'replace.all', profile);
      return { w: r?.w ?? w, ev: [u(a.type), ...(r?.ev ?? [])] };
    }
    case 'tab': {
      const act = activate(w, a.windowId).w;
      const c = act.apps[a.windowId];
      const r = c?.kind === 'terminal' ? terminalCommand(act, a.windowId, 'term.tab-goto', a.index + 1, profile) : browserCommand(act, a.windowId, 'browser.tab-goto', a.index + 1, profile);
      return { w: r?.w ?? act, ev: [u('tab'), ...(r?.ev ?? [])] };
    }
    case 'dialog-button':
      return { ...answerDialog(w, a.id, profile, u(`dialog.${a.id}`)) };
    case 'dialog-check': {
      const d = w.sys.dialog;
      if (d === null) return none(w);
      const controls = d.controls.map((c) => (c.id === a.id ? { ...c, checked: c.checked !== true } : c));
      const now = controls.find((c) => c.id === a.id)?.checked === true;
      return { w: { ...w, sys: { ...w.sys, dialog: { ...d, controls, focus: Math.max(0, d.controls.findIndex((c) => c.id === a.id)) } } }, ev: [u(`dialog-check.${a.id}`), fx('dialog.checked', { detail: `${a.id}=${String(now)}` })] };
    }
    case 'emoji': {
      const target = w.sys.emoji?.target ?? id;
      const r = insertText({ ...w, sys: { ...w.sys, emoji: null } }, target, a.char, profile);
      return { w: r.w, ev: [u('emoji'), fx('emoji.inserted', { detail: a.char }), ...r.ev] };
    }
    case 'launch': {
      const r = launchApp(w, a.app, profile);
      return { w: r.w, ev: [u('launch'), ...r.ev] };
    }
    case 'menu-item':
      return chooseMenuItem(w, a.menu, a.item, profile, u('menu-item'));
    case 'explorer-hidden-items': {
      if (id === null || profile !== 'windows11') return none(w);
      const r = filesCommand(w, id, 'files.hidden', profile);
      return { w: r?.w ?? w, ev: [u('explorer-hidden-items'), ...(r?.ev ?? [])] };
    }
    case 'tray-notifications': {
      const r = runCommand(w, 'notifications.toggle', undefined, profile);
      return { w: r?.w ?? w, ev: [u('tray-notifications'), ...(r?.ev ?? [])] };
    }
    case 'unlock':
      return { w: { ...w, sys: { ...w.sys, locked: false } }, ev: [u('unlock'), fx('screen.unlocked')] };
    case 'viewer-rotate': {
      const c = contentOf(w, id, 'viewer');
      if (c === undefined || id === null) return none(w);
      const rotation = (c.rotation + 90) % 360;
      return { w: setContent(w, id, { ...c, rotation }), ev: [u('viewer-rotate'), fx('image.rotated', { windowId: id, detail: String(rotation) })] };
    }
    case 'shot-mode': {
      if (w.sys.shot === null) return none(w);
      if (a.mode === 'full') return { w: { ...w, sys: { ...w.sys, shot: { ...w.sys.shot, mode: 'full' } } }, ev: [u('shot-mode.full')] };
      return { w: { ...w, sys: { ...w.sys, shot: { ...w.sys.shot, mode: a.mode } } }, ev: [u(`shot-mode.${a.mode}`)] };
    }
    case 'shot-capture': {
      const r = captureShot(w, profile);
      return { w: r.w, ev: [u('shot-capture'), ...r.ev] };
    }
    case 'dock': {
      const r = launchApp(w, a.app, profile);
      return { w: r.w, ev: [u('dock'), ...r.ev] };
    }
    case 'focus-window': {
      const r = activate({ ...w, overview: null }, a.windowId);
      return { w: r.w, ev: [u('focus-window'), ...r.ev] };
    }
    case 'close-overlay':
      return { w: { ...w, contextMenu: null, sys: { ...w.sys, menu: null, launcher: null, emoji: null, notifications: null, lookup: null, shot: null, switcher: null } }, ev: [u('close-overlay'), fx('overlay.closed')] };
  }
}

export function stepWorld(w: World, action: WorldAction, profile: DesktopProfileId): StepResult<World, WorldEvent> {
  let r: R;
  switch (action.kind) {
    case 'key':
      r = stepKey(w, action.chord, profile);
      break;
    case 'release':
      r = stepRelease(w);
      break;
    case 'gesture':
      r = stepGesture(w, action.gesture, profile);
      break;
    case 'ui':
      r = stepUi(w, action.ui, profile);
      break;
  }
  return { state: r.w, events: r.ev };
}

/**
 * Method tokens of a trace: `k:<command or editing action>` for keys, `g:<gesture>` for gestures,
 * `u:<control>` for simulated controls, `e:<effect>` for effects, `?<chord>` for unbound chords,
 * `!<reason>` for unsupported gestures.
 */
export function traceTokens(trace: readonly WorldEvent[]): readonly string[] {
  const out: string[] = [];
  for (const e of trace) {
    if (e.type === 'chord') out.push(`k:${e.action ?? 'type'}`);
    else if (e.type === 'gesture') out.push(`g:${e.token}`);
    else if (e.type === 'ui') out.push(`u:${e.token}`);
    else if (e.type === 'effect') out.push(`e:${e.id}`);
    else if (e.type === 'unbound') out.push(`?${chordKey(e.chord)}`);
    else if (e.type === 'unsupported') out.push(`!${e.reason}`);
  }
  return out;
}

/** Token pattern match: exact, or prefix when the pattern ends with '*'. */
export function tokenMatches(pattern: string, token: string): boolean {
  return pattern.endsWith('*') ? token.startsWith(pattern.slice(0, -1)) : pattern === token;
}
