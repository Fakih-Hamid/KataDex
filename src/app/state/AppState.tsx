/**
 * App-wide state: preferences, pins, review records, and the two shell actions every
 * destination needs (open a reference, open a practice scene). Persistence goes through
 * the review storage adapter only.
 */
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DateOnly, DesktopProfileId, KeyboardLayoutId, ProfileId, ShellProfileId, SkillId } from '@/engine/shared/types';
import type { ReviewRecord } from '@/engine/review/types';
import { createStorage, type Preferences, type ReviewStorage } from '@/engine/review/storage';
import { recordAttempt as scheduleAttempt } from '@/engine/review/scheduler';
import type { AttemptReport, SceneRequest } from './contracts';

export interface Prefs {
  shellProfile: ShellProfileId;
  desktopProfile: DesktopProfileId;
  layout: KeyboardLayoutId;
  inputDevice: 'keyboard' | 'trackpad';
}

export interface ReferenceRequest {
  skillId: SkillId;
  profile?: ProfileId;
  nonce: number;
}

export interface AppState {
  today: DateOnly;
  prefs: Prefs;
  setPref: <K extends keyof Prefs>(key: K, value: Prefs[K]) => void;
  pinned: readonly SkillId[];
  togglePin: (skillId: SkillId) => void;
  records: readonly ReviewRecord[];
  /** Records an attempt into the review scheduler. Ignored for free practice. */
  recordAttempt: (report: AttemptReport, mode: 'guided' | 'independent' | 'free') => void;
  storagePersistent: boolean;
  resetAll: () => void;
  /** Reference drawer */
  reference: ReferenceRequest | null;
  openReference: (skillId: SkillId, profile?: ProfileId) => void;
  closeReference: () => void;
  /** Practice scene requested by search or review for a destination pane. */
  scene: SceneRequest | null;
  openScene: (req: Omit<SceneRequest, 'nonce'>) => void;
  clearScene: () => void;
}

const Ctx = createContext<AppState | null>(null);

function todayLocal(): DateOnly {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function AppStateProvider({ children, storage: injected }: { children: ReactNode; storage?: ReviewStorage }) {
  const storageRef = useRef<ReviewStorage | null>(null);
  if (!storageRef.current) storageRef.current = injected ?? createStorage();
  const storage = storageRef.current;

  const [today] = useState(todayLocal);
  const [prefsStored, setPrefsStored] = useState<Preferences>(() => storage.loadPreferences());
  const [uiPrefs, setUiPrefs] = useState<{ layout: KeyboardLayoutId; inputDevice: 'keyboard' | 'trackpad' }>({
    layout: 'us-qwerty',
    inputDevice: 'keyboard',
  });
  const [pinned, setPinned] = useState<SkillId[]>(() => storage.loadPinned());
  const [records, setRecords] = useState<ReviewRecord[]>(() => storage.loadRecords());
  const [reference, setReference] = useState<ReferenceRequest | null>(null);
  const [scene, setScene] = useState<SceneRequest | null>(null);
  const nonce = useRef(0);

  const prefs: Prefs = useMemo(
    () => ({
      shellProfile: prefsStored.primaryShellProfile ?? 'linux-bash',
      desktopProfile: prefsStored.primaryDesktopProfile ?? 'macos',
      layout: uiPrefs.layout,
      inputDevice: uiPrefs.inputDevice,
    }),
    [prefsStored, uiPrefs],
  );

  const setPref = useCallback<AppState['setPref']>(
    (key, value) => {
      if (key === 'shellProfile' || key === 'desktopProfile') {
        setPrefsStored((p) => {
          const next: Preferences = { ...p };
          if (key === 'shellProfile') next.primaryShellProfile = value as ShellProfileId;
          else next.primaryDesktopProfile = value as DesktopProfileId;
          storage.savePreferences(next);
          return next;
        });
      } else {
        setUiPrefs((u) => ({ ...u, [key]: value }));
      }
    },
    [storage],
  );

  const togglePin = useCallback(
    (skillId: SkillId) => {
      setPinned((p) => {
        const next = p.includes(skillId) ? p.filter((x) => x !== skillId) : [...p, skillId];
        storage.savePinned(next);
        return next;
      });
    },
    [storage],
  );

  const recordAttempt = useCallback<AppState['recordAttempt']>(
    (report, mode) => {
      if (mode === 'free') return;
      setRecords((rs) => {
        const idx = rs.findIndex(
          (r) => r.skillId === report.skillId && r.profile === report.profile && r.evidence === report.evidence,
        );
        const existing = idx >= 0 ? rs[idx]! : null;
        const input = {
          outcome: report.outcome,
          assisted: report.outcome === 'assisted',
          variantId: report.variantId,
          today,
          skillId: report.skillId,
          profile: report.profile,
          evidence: report.evidence,
          ...(report.misconception ? { misconception: report.misconception } : {}),
        };
        const updated = scheduleAttempt(existing, input);
        const next = idx >= 0 ? rs.map((r, i) => (i === idx ? updated : r)) : [...rs, updated];
        storage.saveRecords(next);
        return next;
      });
    },
    [storage, today],
  );

  const resetAll = useCallback(() => {
    storage.reset();
    setRecords([]);
    setPinned([]);
    setPrefsStored({});
  }, [storage]);

  const openReference = useCallback((skillId: SkillId, profile?: ProfileId) => {
    nonce.current += 1;
    setReference(profile ? { skillId, profile, nonce: nonce.current } : { skillId, nonce: nonce.current });
  }, []);
  const closeReference = useCallback(() => setReference(null), []);

  const openScene = useCallback((req: Omit<SceneRequest, 'nonce'>) => {
    nonce.current += 1;
    setScene({ ...req, nonce: nonce.current });
  }, []);
  const clearScene = useCallback(() => setScene(null), []);

  const value: AppState = useMemo(
    () => ({
      today,
      prefs,
      setPref,
      pinned,
      togglePin,
      records,
      recordAttempt,
      storagePersistent: storage.persistent,
      resetAll,
      reference,
      openReference,
      closeReference,
      scene,
      openScene,
      clearScene,
    }),
    [today, prefs, setPref, pinned, togglePin, records, recordAttempt, storage.persistent, resetAll, reference, openReference, closeReference, scene, openScene, clearScene],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppState(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppState must be used inside AppStateProvider');
  return v;
}
