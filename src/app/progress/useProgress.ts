import { useMemo } from 'react';
import { allSkills } from '@/content/catalog';
import { summarize, type SkillMeta } from '@/engine/progress/gamification';
import { useAppState } from '../state/AppState';

const META: SkillMeta[] = allSkills.map((s) => ({
  id: s.id,
  track: s.track,
  fundamental: s.fundamental,
  profiles: s.answers.filter((a) => !a.unsupported).map((a) => a.profile),
}));

export function skillMeta(): readonly SkillMeta[] {
  return META;
}

export function useProgress() {
  const { records } = useAppState();
  return useMemo(() => summarize(records, META), [records]);
}
