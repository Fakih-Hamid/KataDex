import { describe, expect, it } from 'vitest';
import { ALLOWED_RECORD_KEYS, STORAGE_KEYS, STORAGE_PREFIX, createStorage, type StorageBackend } from './storage.ts';
import { recordAttempt } from './scheduler.ts';
import { product } from '../../config/product.ts';

function memoryBackend(): StorageBackend & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const record = recordAttempt(null, {
  skillId: 'terminal.nav.parent',
  profile: 'linux-bash',
  evidence: 'simulated',
  outcome: 'success',
  assisted: false,
  variantId: 'term-02-parent-a',
  today: '2026-03-01',
});

describe('storage keys', () => {
  it('are prefixed with the product key and schema version', () => {
    expect(STORAGE_PREFIX).toBe(`${product.storageKeyPrefix}:v${product.storageSchemaVersion}:`);
    expect(Object.values(STORAGE_KEYS).every((k) => k.startsWith('katadex:v1:'))).toBe(true);
  });
});

describe('createStorage', () => {
  it('round-trips records, pinned ids, views and preferences', () => {
    const backend = memoryBackend();
    const s = createStorage(backend);
    expect(s.persistent).toBe(true);
    expect(s.saveRecords([record])).toBe(true);
    expect(s.loadRecords()).toEqual([record]);
    expect(s.savePinned(['terminal.nav.parent', 'keyboard.vim.undo'])).toBe(true);
    expect(s.loadPinned()).toEqual(['terminal.nav.parent', 'keyboard.vim.undo']);
    const view = { id: 'soc-basics-5min', tracks: ['soc' as const], profiles: ['soc-lab' as const], basicsOnly: true, pinnedOnly: false, mistakesOnly: false, budget: '5min' as const };
    expect(s.saveViews([view])).toBe(true);
    expect(s.loadViews()).toEqual([view]);
    expect(s.savePreferences({ primaryShellProfile: 'windows-pwsh', reducedMotion: true, lastDestination: 'terminal', lastRoute: '/terminal/skill/terminal.nav.parent' })).toBe(true);
    expect(s.loadPreferences().primaryShellProfile).toBe('windows-pwsh');
  });

  it('serialised records only contain allowed keys and no raw input', () => {
    const backend = memoryBackend();
    const s = createStorage(backend);
    s.saveRecords([record]);
    const raw = JSON.parse(backend.map.get(STORAGE_KEYS.records)!) as Record<string, unknown>[];
    for (const r of raw) {
      for (const key of Object.keys(r)) expect(ALLOWED_RECORD_KEYS).toContain(key);
    }
    const forbidden = ['query', 'typed', 'input', 'history', 'trace', 'device', 'answer', 'command'];
    const serialised = backend.map.get(STORAGE_KEYS.records)!.toLowerCase();
    for (const word of forbidden) expect(serialised.includes(`"${word}`), word).toBe(false);
    expect(ALLOWED_RECORD_KEYS).toEqual([
      'skillId', 'profile', 'evidence', 'step', 'due', 'last', 'lastOutcome', 'lastVariantId', 'misconception', 'state', 'independentSuccesses', 'demonstratedOn',
    ]);
  });

  it('rejects records or preferences that smuggle extra fields or free text', () => {
    const s = createStorage(memoryBackend());
    expect(s.saveRecords([{ ...record, typedText: 'cd ..' } as unknown as typeof record])).toBe(false);
    expect(s.savePreferences({ lastRoute: '/search?q=cd' })).toBe(false);
    expect(s.savePreferences({ lastRoute: '/terminal/skill/terminal.nav.parent' })).toBe(true);
    expect(s.savePinned(['Not A Public Id'])).toBe(false);
  });

  it('corrupt JSON or wrong shapes start fresh', () => {
    const backend = memoryBackend();
    backend.map.set(STORAGE_KEYS.records, '{not json');
    backend.map.set(STORAGE_KEYS.pinned, JSON.stringify({ a: 1 }));
    backend.map.set(STORAGE_KEYS.preferences, JSON.stringify({ primaryShellProfile: 'fish' }));
    const s = createStorage(backend);
    expect(s.loadRecords()).toEqual([]);
    expect(s.loadPinned()).toEqual([]);
    expect(s.loadPreferences()).toEqual({});
  });

  it('denied storage: a backend that throws falls back to memory', () => {
    const throwing: StorageBackend = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    const s = createStorage(throwing);
    expect(s.saveRecords([record])).toBe(true);
    expect(s.persistent).toBe(false);
    expect(s.loadRecords()).toEqual([record]);
    s.reset();
    expect(s.loadRecords()).toEqual([]);
  });

  it('no backend at all (null) works in memory', () => {
    const s = createStorage(null);
    expect(s.persistent).toBe(false);
    s.savePinned(['soc.concept.event-alert-case']);
    expect(s.loadPinned()).toEqual(['soc.concept.event-alert-case']);
  });

  it('auto-detection without localStorage in this environment falls back to memory', () => {
    const s = createStorage();
    expect(typeof s.persistent).toBe('boolean');
    expect(s.loadRecords()).toEqual([]);
  });

  it('reset removes every key', () => {
    const backend = memoryBackend();
    const s = createStorage(backend);
    s.saveRecords([record]);
    s.savePinned(['terminal.nav.parent']);
    s.reset();
    expect(backend.map.size).toBe(0);
  });
});
