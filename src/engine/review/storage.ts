/**
 * The only module that touches `localStorage`. Everything else receives plain data.
 *
 * Keys: `${product.storageKeyPrefix}:v${product.storageSchemaVersion}:<records|pinned|views|preferences>`.
 * Stored values are validated with Zod on load; corrupt data starts fresh. When storage is
 * unavailable or throws (private mode, denied storage), an in-memory map takes over silently
 * and `persistent` becomes false so the UI can explain that progress will not survive a reload.
 *
 * Never stored: queries, answers, typed text, histories, traces, device identifiers.
 */
import { z } from 'zod';
import { product } from '../../config/product.ts';
import { desktopProfileId, evidenceMode, profileId, publicId, shellProfileId, trackId } from '../../content/schema.ts';
import type { ReviewRecord } from './types.ts';

export interface StorageBackend {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Variant/scenario IDs are engine identifiers, never free text. */
const variantId = z.string().regex(/^[A-Za-z0-9._:-]{1,80}$/);
const misconceptionCode = z.string().regex(/^[a-z0-9-]{1,80}$/);

export const reviewRecordSchema = z.strictObject({
  skillId: publicId,
  profile: profileId,
  evidence: evidenceMode,
  step: z.number().int().min(0),
  due: dateOnly,
  last: dateOnly.nullable(),
  lastOutcome: z.enum(['success', 'assisted', 'missed']).nullable(),
  lastVariantId: variantId.nullable(),
  misconception: misconceptionCode.nullable(),
  state: z.enum(['introduced', 'guided', 'demonstrated', 'retained']),
  independentSuccesses: z.number().int().min(0),
  demonstratedOn: dateOnly.nullable(),
});

/** The complete list of keys a serialised record may contain. */
export const ALLOWED_RECORD_KEYS: readonly string[] = Object.keys(reviewRecordSchema.shape);

export const savedViewSchema = z.strictObject({
  /** Derived from the facets, not typed by the learner. */
  id: z.string().regex(/^[a-z0-9-]{1,80}$/),
  tracks: z.array(trackId),
  profiles: z.array(profileId),
  basicsOnly: z.boolean(),
  pinnedOnly: z.boolean(),
  mistakesOnly: z.boolean(),
  budget: z.enum(['one', '5min', '10min']),
});
export type SavedView = z.infer<typeof savedViewSchema>;

/** Route strings may only contain public catalog IDs: lowercase, digits, dots, dashes, slashes. */
export const publicRoute = z.string().max(200).regex(/^\/[a-z0-9/.-]*$/);

export const preferencesSchema = z.strictObject({
  primaryShellProfile: shellProfileId.optional(),
  primaryDesktopProfile: desktopProfileId.optional(),
  reducedMotion: z.boolean().optional(),
  lastDestination: z.enum(['terminal', 'input', 'infra', 'soc']).optional(),
  lastRoute: publicRoute.optional(),
});
export type Preferences = z.infer<typeof preferencesSchema>;

const recordsSchema = z.array(reviewRecordSchema);
const pinnedSchema = z.array(publicId);
const viewsSchema = z.array(savedViewSchema);

export const STORAGE_PREFIX = `${product.storageKeyPrefix}:v${product.storageSchemaVersion}:`;

export const STORAGE_KEYS = {
  records: `${STORAGE_PREFIX}records`,
  pinned: `${STORAGE_PREFIX}pinned`,
  views: `${STORAGE_PREFIX}views`,
  preferences: `${STORAGE_PREFIX}preferences`,
} as const;

export interface ReviewStorage {
  /** False when only the in-memory fallback is in use. */
  readonly persistent: boolean;
  readonly keys: typeof STORAGE_KEYS;
  loadRecords(): ReviewRecord[];
  /** Returns false (and writes nothing) when a record fails validation. */
  saveRecords(records: readonly ReviewRecord[]): boolean;
  loadPinned(): string[];
  savePinned(ids: readonly string[]): boolean;
  loadViews(): SavedView[];
  saveViews(views: readonly SavedView[]): boolean;
  loadPreferences(): Preferences;
  savePreferences(prefs: Preferences): boolean;
  /** Removes every KataDex key (current schema version). */
  reset(): void;
}

function detectBackend(): StorageBackend | null {
  try {
    const candidate = (globalThis as { localStorage?: StorageBackend }).localStorage;
    if (!candidate) return null;
    const probe = `${STORAGE_PREFIX}probe`;
    candidate.setItem(probe, '1');
    candidate.removeItem(probe);
    return candidate;
  } catch {
    return null;
  }
}

/**
 * Create the storage adapter. `backend` undefined → auto-detect `localStorage`;
 * `null` → in-memory only. A backend that throws is demoted to in-memory on first failure.
 */
export function createStorage(backend?: StorageBackend | null): ReviewStorage {
  let persistentBackend: StorageBackend | null = backend === undefined ? detectBackend() : backend;
  const memory = new Map<string, string>();

  const read = (key: string): string | null => {
    if (persistentBackend) {
      try {
        return persistentBackend.getItem(key);
      } catch {
        persistentBackend = null;
      }
    }
    return memory.get(key) ?? null;
  };
  const write = (key: string, value: string): void => {
    memory.set(key, value);
    if (persistentBackend) {
      try {
        persistentBackend.setItem(key, value);
      } catch {
        persistentBackend = null;
      }
    }
  };
  const remove = (key: string): void => {
    memory.delete(key);
    if (persistentBackend) {
      try {
        persistentBackend.removeItem(key);
      } catch {
        persistentBackend = null;
      }
    }
  };
  const load = <T>(key: string, schema: z.ZodType<T>, fallback: () => T): T => {
    const raw = read(key);
    if (raw === null) return fallback();
    try {
      const parsed = schema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : fallback();
    } catch {
      return fallback();
    }
  };
  const save = <T>(key: string, schema: z.ZodType<T>, value: T): boolean => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) return false;
    write(key, JSON.stringify(parsed.data));
    return true;
  };

  return {
    get persistent() {
      return persistentBackend !== null;
    },
    keys: STORAGE_KEYS,
    loadRecords: () => load(STORAGE_KEYS.records, recordsSchema, () => []),
    saveRecords: (records) => save(STORAGE_KEYS.records, recordsSchema, [...records]),
    loadPinned: () => load(STORAGE_KEYS.pinned, pinnedSchema, () => []),
    savePinned: (ids) => save(STORAGE_KEYS.pinned, pinnedSchema, [...ids]),
    loadViews: () => load(STORAGE_KEYS.views, viewsSchema, () => []),
    saveViews: (views) => save(STORAGE_KEYS.views, viewsSchema, [...views]),
    loadPreferences: () => load(STORAGE_KEYS.preferences, preferencesSchema, () => ({})),
    savePreferences: (prefs) => save(STORAGE_KEYS.preferences, preferencesSchema, prefs),
    reset: () => {
      for (const key of Object.values(STORAGE_KEYS)) remove(key);
    },
  };
}
