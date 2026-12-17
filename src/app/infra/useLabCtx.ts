import { useCallback, useMemo, useState } from 'react';
import type { DateOnly } from '@/engine/shared/types';
import { objectsAt, relatedTo, type Fixture } from '@/engine/infra';
import type { LabCtx } from './RackView';
import type { Emphasis } from './model';

/** A local lab context (selection + emphasis) for one exercise or kata challenge. */
export function useLabCtx(fixture: Fixture, date: DateOnly, narrow = true): LabCtx {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const inventory = useMemo(() => objectsAt(fixture, date), [fixture, date]);
  const highlighted = useMemo(() => new Set(selectedId ? relatedTo(fixture, selectedId, date).highlighted : []), [fixture, selectedId, date]);
  const emphasisOf = useCallback(
    (id: string): Emphasis => {
      if (id === selectedId) return 'selected';
      if (highlighted.has(id)) return 'related';
      return selectedId ? 'dim' : 'normal';
    },
    [selectedId, highlighted],
  );
  const select = useCallback((id: string) => setSelectedId(id), []);
  return { fixture, date, inventory, selectedId, emphasisOf, select, nextTargetId: null, narrow };
}
