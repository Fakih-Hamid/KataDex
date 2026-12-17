import { describe, expect, it } from 'vitest';
import { contactsAt, fingerKeyframes } from './fingers.ts';

describe('fingerKeyframes', () => {
  it('is deterministic and normalised to the 0..1 pad', () => {
    const a = fingerKeyframes({ kind: 'swipe', fingers: 3, direction: 'up' });
    const b = fingerKeyframes({ kind: 'swipe', fingers: 3, direction: 'up' });
    expect(a).toEqual(b);
    for (const k of a.keyframes) {
      expect(k.t).toBeGreaterThanOrEqual(0);
      expect(k.t).toBeLessThanOrEqual(1);
      for (const c of k.contacts) {
        expect(c.x).toBeGreaterThanOrEqual(0);
        expect(c.x).toBeLessThanOrEqual(1);
        expect(c.y).toBeGreaterThanOrEqual(0);
        expect(c.y).toBeLessThanOrEqual(1);
      }
    }
    expect(a.fingers).toBe(3);
    expect(a.direction).toBe('up');
    expect(a.motion).toBe('parallel');
    expect(a.pressureRequired).toBe(false);
    expect(a.start).toHaveLength(3);
  });

  it('swipe up moves contacts upward (y decreases) and lifts at the end', () => {
    const a = fingerKeyframes({ kind: 'swipe', fingers: 3, direction: 'up' });
    const mid = a.keyframes.find((k) => k.t === 0.5)!;
    const late = a.keyframes.find((k) => k.t === 0.9)!;
    expect(late.contacts[0]!.y).toBeLessThan(mid.contacts[0]!.y);
    expect(a.keyframes.at(-1)!.contacts).toHaveLength(0);
    expect(a.steps.map((s) => s.label)).toEqual(['Place 3 fingers on the pad', 'Swipe up', 'Finish the movement', 'Lift']);
  });

  it('pinch is opposing motion with two fingers; spread is the reverse', () => {
    const p = fingerKeyframes({ kind: 'pinch', fingers: 2 });
    expect(p.motion).toBe('opposing');
    const first = p.keyframes.find((k) => k.contacts.length === 2)!;
    const last = [...p.keyframes].reverse().find((k) => k.contacts.length === 2)!;
    const dist = (k: typeof first) => Math.hypot(k.contacts[0]!.x - k.contacts[1]!.x, k.contacts[0]!.y - k.contacts[1]!.y);
    expect(dist(last)).toBeLessThan(dist(first));
    const s = fingerKeyframes({ kind: 'spread', fingers: 2 });
    const sFirst = s.keyframes.find((k) => k.contacts.length === 2)!;
    const sLast = [...s.keyframes].reverse().find((k) => k.contacts.length === 2)!;
    expect(dist(sLast)).toBeGreaterThan(dist(sFirst));
  });

  it('taps have no travel; press and one-finger drag require pressure; double tap has two down phases', () => {
    const t = fingerKeyframes({ kind: 'tap', fingers: 2 });
    expect(t.motion).toBe('none');
    expect(t.pressureRequired).toBe(false);
    expect(fingerKeyframes({ kind: 'press', fingers: 1 }).pressureRequired).toBe(true);
    expect(fingerKeyframes({ kind: 'drag', fingers: 1, direction: 'right' }).pressureRequired).toBe(true);
    expect(fingerKeyframes({ kind: 'drag', fingers: 3, direction: 'right' }).pressureRequired).toBe(false);
    const d = fingerKeyframes({ kind: 'double-tap', fingers: 1 });
    expect(d.steps).toHaveLength(4);
  });

  it('contactsAt interpolates between keyframes', () => {
    const a = fingerKeyframes({ kind: 'scroll', fingers: 2, direction: 'down' });
    const c = contactsAt(a, 0.55);
    expect(c).toHaveLength(2);
    expect(contactsAt(a, 2)).toHaveLength(0);
  });
});
