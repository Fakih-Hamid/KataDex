import { useMemo } from 'react';
import { useAppState } from '../state/AppState';
import { buildJourney, viewJourney, type JourneyView } from './journey';

/** The journey for the learner's current profiles, with progress derived from review records. */
export function useJourney(): JourneyView {
  const app = useAppState();
  const worlds = useMemo(
    () => buildJourney({ shellProfile: app.prefs.shellProfile, desktopProfile: app.prefs.desktopProfile }),
    [app.prefs.shellProfile, app.prefs.desktopProfile],
  );
  return useMemo(() => viewJourney(worlds, app.records), [worlds, app.records]);
}
