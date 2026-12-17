/**
 * Session-only mission state: attached evidence, conclusion, free text, worksheet,
 * grading. Nothing here is persisted; the shell receives only the AttemptReport.
 */
import { useCallback, useMemo, useState } from 'react';
import { gradeMission, missionFromSeed, type Conclusion, type Mission, type MissionAnswer, type MissionGrade, type Worksheet } from '@/engine/infra';

export type MissionMode = 'guided' | 'independent';

export interface MissionDraft {
  attached: readonly string[];
  conclusion: Conclusion | null;
  limitation: string;
  nextAction: string;
  worksheet: Worksheet;
  oral: string;
  rubricChecks: readonly string[];
}

export function emptyDraft(mission: Mission, mode: MissionMode): MissionDraft {
  const guided = mode === 'guided';
  return {
    attached: [],
    conclusion: null,
    limitation: '',
    nextAction: '',
    worksheet: {
      scope: guided ? `${mission.scope.serviceId} · ${mission.scope.guestId} · ${mission.scope.assessmentDate} · ${mission.scope.periodDays} days` : '',
      criterion: guided ? mission.criterion : '',
      evidence: '',
      observation: '',
      limitation: '',
      impact: '',
      nextVerification: '',
      owner: '',
    },
    oral: '',
    rubricChecks: [],
  };
}

export function answerOf(draft: MissionDraft): MissionAnswer | null {
  if (!draft.conclusion) return null;
  const a: MissionAnswer = { attachedEvidence: draft.attached, conclusion: draft.conclusion, worksheet: draft.worksheet };
  if (draft.limitation.trim()) a.limitation = draft.limitation;
  if (draft.nextAction.trim()) a.nextAction = draft.nextAction;
  return a;
}

export interface MissionSession {
  seed: number;
  mission: Mission;
  mode: MissionMode;
  setMode: (m: MissionMode) => void;
  draft: MissionDraft;
  update: (patch: Partial<MissionDraft>) => void;
  toggleAttach: (id: string) => void;
  assisted: boolean;
  markAssisted: () => void;
  modelShown: boolean;
  showModel: () => void;
  grade: MissionGrade | null;
  submit: () => MissionGrade | null;
  newVariant: () => void;
  reset: () => void;
  /** Mission chosen by id (from a scene request); null means seed-based. */
  load: (mission: Mission) => void;
}

export function useMission(initial: Mission, initialMode: MissionMode = 'guided'): MissionSession {
  const [mission, setMission] = useState<Mission>(initial);
  const [mode, setModeState] = useState<MissionMode>(initialMode);
  const [draft, setDraft] = useState<MissionDraft>(() => emptyDraft(initial, initialMode));
  const [assisted, setAssisted] = useState(false);
  const [modelShown, setModelShown] = useState(false);
  const [grade, setGrade] = useState<MissionGrade | null>(null);

  const update = useCallback((patch: Partial<MissionDraft>) => setDraft((d) => ({ ...d, ...patch })), []);
  const toggleAttach = useCallback((id: string) => {
    setDraft((d) => ({ ...d, attached: d.attached.includes(id) ? d.attached.filter((x) => x !== id) : [...d.attached, id] }));
  }, []);
  const markAssisted = useCallback(() => setAssisted(true), []);
  const showModel = useCallback(() => {
    setAssisted(true);
    setModelShown(true);
  }, []);
  const submit = useCallback((): MissionGrade | null => {
    const a = answerOf(draft);
    if (!a) return null;
    const g = gradeMission(mission, a, { assisted });
    setGrade(g);
    return g;
  }, [draft, mission, assisted]);

  const start = useCallback((m: Mission, md: MissionMode) => {
    setMission(m);
    setDraft(emptyDraft(m, md));
    setAssisted(false);
    setModelShown(false);
    setGrade(null);
  }, []);
  const setMode = useCallback(
    (m: MissionMode) => {
      setModeState(m);
      if (!grade) {
        // Switching to independent must not keep anything pre-filled; switching to guided keeps the learner's text.
        if (m === 'independent') setDraft((d) => ({ ...d, worksheet: { ...d.worksheet, scope: d.worksheet.scope === emptyDraft(mission, 'guided').worksheet.scope ? '' : d.worksheet.scope, criterion: d.worksheet.criterion === mission.criterion ? '' : d.worksheet.criterion } }));
      }
    },
    [grade, mission],
  );
  const newVariant = useCallback(() => start(missionFromSeed(mission.variantSeed + 1), mode), [mission.variantSeed, mode, start]);
  const reset = useCallback(() => start(mission, mode), [mission, mode, start]);
  const load = useCallback((m: Mission) => start(m, mode), [mode, start]);

  return useMemo(
    () => ({ seed: mission.variantSeed, mission, mode, setMode, draft, update, toggleAttach, assisted, markAssisted, modelShown, showModel, grade, submit, newVariant, reset, load }),
    [mission, mode, setMode, draft, update, toggleAttach, assisted, markAssisted, modelShown, showModel, grade, submit, newVariant, reset, load],
  );
}
