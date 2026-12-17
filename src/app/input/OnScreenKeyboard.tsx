/**
 * SVG on-screen keyboard rendered from a physical geometry and a logical layout.
 * Every key is a focusable button; modifiers latch (aria-pressed); legends follow the latched
 * Shift/AltGr; highlighted keys show the next expected chord (guided mode) or a located symbol.
 * It emits physical codes only — the exercise turns them into chords.
 */
import { useId, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  GEOMETRIES,
  LAYOUTS,
  activeModifiers,
  isDeadKey,
  isModifierCode,
  modifierKeyLabel,
  modifierOfCode,
  type GeometryId,
  type KeyGeometry,
  type ModifierState,
} from '@/engine/input';
import type { DesktopProfileId, KeyboardLayoutId } from '@/engine/shared/types';
import { t } from '@/content/ui/strings.en';
import styles from './Keyboard.module.css';

export const KEY_UNIT = 48;
const GAP = 5;

export interface OnScreenKeyboardProps {
  geometry: GeometryId;
  layout: KeyboardLayoutId;
  profile: DesktopProfileId;
  mods: ModifierState;
  /** AltGr latched (layout-level modifier, non-macOS layouts with AltGr). */
  altGr: boolean;
  /** Codes of the next expected chord (guided mode). */
  highlight: ReadonlySet<string>;
  /** Codes of a symbol the learner asked to locate. */
  locate: ReadonlySet<string>;
  onKey: (code: string) => void;
}

interface Legend {
  readonly base: string;
  readonly shift: string;
  readonly altgr?: string;
  readonly letter: boolean;
  readonly dead: boolean;
}

function strip(label: string): string {
  return isDeadKey(label) ? label.slice(1) : label;
}

function legendFor(code: string, layout: KeyboardLayoutId, profile: DesktopProfileId): Legend | string {
  const l = LAYOUTS[layout].keys[code];
  if (l === undefined || code === 'Space') return modifierKeyLabel(code, profile);
  const base = strip(l[0]);
  const shift = strip(l[1]);
  const letter = /^\p{L}$/u.test(base) && shift === base.toUpperCase() && base !== shift;
  const dead = isDeadKey(l[0]) || isDeadKey(l[1]) || (l[2] !== undefined && isDeadKey(l[2]));
  return l[2] !== undefined ? { base, shift, altgr: strip(l[2]), letter, dead } : { base, shift, letter, dead };
}

export function OnScreenKeyboard({ geometry, layout, profile, mods, altGr, highlight, locate, onKey }: OnScreenKeyboardProps) {
  const uid = useId().replace(/:/g, '');
  const geo = GEOMETRIES[geometry];
  const active = activeModifiers(mods, profile);
  const shifted = active.includes('shift');
  const vbW = geo.width * KEY_UNIT;
  const vbH = geo.height * KEY_UNIT;

  const isPressed = (k: KeyGeometry): boolean => {
    if (!isModifierCode(k.code)) return false;
    if (k.code === 'AltRight' && altGr) return true;
    return mods.held.includes(k.code) || mods.latched.includes(modifierOfCode(k.code));
  };

  const activate = (code: string) => onKey(code);
  const onKeyDown = (e: ReactKeyboardEvent<SVGGElement>, code: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      activate(code);
    }
  };

  const level: 'base' | 'shift' | 'altgr' = altGr ? 'altgr' : shifted ? 'shift' : 'base';

  return (
    <svg
      className={styles.keyboard}
      viewBox={`0 0 ${vbW} ${vbH}`}
      width="100%"
      role="group"
      aria-label={`${t.inOnScreenKeyboard} — ${LAYOUTS[layout].name}`}
      data-level={level}
    >
      <defs>
        <linearGradient id={`${uid}-cap`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className={styles.capTop} />
          <stop offset="1" className={styles.capBottom} />
        </linearGradient>
        <linearGradient id={`${uid}-capPressed`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className={styles.capPressedTop} />
          <stop offset="1" className={styles.capPressedBottom} />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width={vbW} height={vbH} rx="14" className={styles.deck} />
      {geo.rows.map((row, ri) =>
        row.map((k) => {
          const x = k.x * KEY_UNIT + GAP / 2;
          const y = k.y * KEY_UNIT + GAP / 2;
          const w = k.w * KEY_UNIT - GAP;
          const h = k.h * KEY_UNIT - GAP;
          const pressed = isPressed(k);
          const legend = legendFor(k.code, layout, profile);
          const isMod = isModifierCode(k.code) || k.code === 'CapsLock';
          const hl = highlight.has(k.code) ? 'next' : locate.has(k.code) ? 'locate' : undefined;
          let aria: string;
          if (typeof legend === 'string') aria = isMod ? `${legend} key` : legend;
          else if (legend.letter) aria = legend.shift;
          else aria = `${legend.base} (Shift: ${legend.shift}${legend.altgr !== undefined ? `, AltGr: ${legend.altgr}` : ''})${legend.dead ? `, ${t.inDeadKey}` : ''}`;
          return (
            <g
              key={`${ri}-${k.code}`}
              role="button"
              tabIndex={0}
              aria-label={aria}
              aria-pressed={isMod ? pressed : undefined}
              className={`${styles.key} ${pressed ? styles.pressed : ''} ${hl === 'next' ? styles.next : ''} ${hl === 'locate' ? styles.locate : ''}`}
              data-kind={k.kind}
              onClick={() => activate(k.code)}
              onKeyDown={(e) => onKeyDown(e, k.code)}
              transform={pressed ? `translate(0 2)` : undefined}
            >
              <rect x={x} y={y + 3} width={w} height={h} rx="7" className={styles.keyShadow} />
              <rect x={x} y={y} width={w} height={h} rx="7" className={styles.cap} fill={`url(#${pressed ? `${uid}-capPressed` : `${uid}-cap`})`} />
              <rect x={x + 3} y={y + 2} width={w - 6} height={Math.max(2, h * 0.18)} rx="4" className={styles.capShine} />
              {typeof legend === 'string' ? (
                <text x={x + w / 2} y={y + h / 2 + 4} textAnchor="middle" className={`${styles.legend} ${styles.legendWord}`} style={{ fontSize: legend.length > 6 ? 9.5 : legend.length > 3 ? 11 : 14 }}>
                  {legend}
                </text>
              ) : legend.letter ? (
                <text x={x + 10} y={y + h / 2 + 6} className={`${styles.legend} ${styles.legendLetter}`}>
                  {legend.shift}
                </text>
              ) : (
                <>
                  <text x={x + 8} y={y + h - 9} className={`${styles.legend} ${styles.legendBase}`}>
                    {legend.base}
                  </text>
                  <text x={x + 8} y={y + 16} className={`${styles.legend} ${styles.legendShift}`}>
                    {legend.shift}
                  </text>
                  {legend.altgr !== undefined && (
                    <text x={x + w - 8} y={y + h - 9} textAnchor="end" className={`${styles.legend} ${styles.legendAltGr}`}>
                      {legend.altgr}
                    </text>
                  )}
                  {legend.dead && <circle cx={x + w - 9} cy={y + 10} r="2.5" className={styles.deadDot} />}
                </>
              )}
              {hl === 'next' && <rect x={x - 1} y={y - 1} width={w + 2} height={h + 2} rx="8" className={styles.nextRing} />}
              {hl === 'locate' && <rect x={x - 1} y={y - 1} width={w + 2} height={h + 2} rx="8" className={styles.locateRing} />}
            </g>
          );
        }),
      )}
    </svg>
  );
}
