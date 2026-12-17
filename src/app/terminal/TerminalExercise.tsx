/**
 * One playable terminal scene (ExerciseProps), hosted by "Try it here", the Dex and the review
 * session: the kata strip with a single challenge above the live terminal. "New challenge" swaps to
 * another variant of the same skill on the same profile.
 */
import { useMemo, useState } from 'react';
import { t } from '@/content/ui/strings.en';
import { SHELL_PROFILES } from '@/engine/shared/types';
import { getScenario, scenariosForSkill, type ShellProfileId } from '@/engine/terminal';
import { profileLabel } from '@/engine/search/labels';
import type { ExerciseProps } from '../state/contracts';
import { useAppState } from '../state/AppState';
import { Panel } from '../common/Panel';
import { KataPlayer } from './KataPlayer';
import { singleKata } from './kata';

export interface TerminalExerciseProps extends ExerciseProps {
  /** Plain terminal view: hides the side panel and the pop-ins. */
  plain?: boolean;
}

function isShellProfile(p: string | undefined): p is ShellProfileId {
  return !!p && (SHELL_PROFILES as readonly string[]).includes(p);
}

export function TerminalExercise(props: TerminalExerciseProps) {
  const app = useAppState();
  // "New challenge" swaps the scenario locally; a new scenarioId from the host wins again.
  const [override, setOverride] = useState<{ base: string; id: string; n: number } | null>(null);
  const scenarioId = override && override.base === props.scenarioId ? override.id : props.scenarioId;
  const scenario = getScenario(scenarioId);
  const requested = isShellProfile(props.profile) ? props.profile : app.prefs.shellProfile;
  const profile: ShellProfileId = scenario && !scenario.profiles.includes(requested) ? (scenario.profiles[0] ?? 'linux-bash') : requested;
  const kata = useMemo(() => (scenario ? singleKata(scenario, profile) : null), [scenario, profile]);
  if (!scenario || !kata) {
    return (
      <Panel tone="warning" title={t.simulatorNotice}>
        <p>
          {t.termUnknownScenario} <code>{scenarioId}</code>
        </p>
      </Panel>
    );
  }
  const siblings = scenariosForSkill(scenario.skillId, profile);
  const again =
    siblings.length > 1
      ? () => {
          const i = siblings.findIndex((s) => s.id === scenario.id);
          const pick = siblings[(i + 1) % siblings.length]!;
          setOverride((o) => ({ base: props.scenarioId, id: pick.id, n: (o?.n ?? 0) + 1 }));
        }
      : undefined;
  return (
    <KataPlayer
      key={`${scenario.id}|${profile}|${props.resetNonce ?? 0}|${override?.n ?? 0}`}
      kata={kata}
      profile={profile}
      mode={props.mode}
      onResult={props.onResult}
      onAssisted={props.onAssisted}
      compact={props.compact ?? false}
      plain={props.plain ?? false}
      fallbackNote={profile !== requested ? `${t.termScenarioNotOnProfile} ${profileLabel(profile)}.` : null}
      onAgain={again}
    />
  );
}
