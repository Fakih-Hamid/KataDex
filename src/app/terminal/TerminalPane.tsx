/**
 * Terminal destination pane: a slim context bar (shell profile, kata picker, plain view, free
 * practice) above the kata player, where the terminal is the hero. Practice scenes requested by
 * search or review open over the kata without discarding it.
 */
import { useEffect, useMemo, useState } from 'react';
import { t } from '@/content/ui/strings.en';
import { SHELL_PROFILES } from '@/engine/shared/types';
import type { ShellProfileId } from '@/engine/terminal';
import { profileLabel } from '@/engine/search/labels';
import { Button } from '../common/Button';
import { Panel } from '../common/Panel';
import { Select } from '../common/Select';
import { navigate, type Route } from '../router';
import { useAppState } from '../state/AppState';
import type { SceneRequest } from '../state/contracts';
import { KataPlayer } from './KataPlayer';
import { kataById, katasFor } from './kata';
import { TerminalExercise } from './TerminalExercise';
import styles from './Terminal.module.css';

export const DEFAULT_LESSON_ID = 'terminal-02-navigate';
export const DEFAULT_KATA_ID = DEFAULT_LESSON_ID;

function isShellProfile(p: string | undefined): p is ShellProfileId {
  return !!p && (SHELL_PROFILES as readonly string[]).includes(p);
}

export function TerminalPane({ route, active, scene }: { route: Extract<Route, { kind: 'terminal' }>; active: boolean; scene: SceneRequest | null }) {
  const app = useAppState();
  const profile: ShellProfileId = route.profile ?? app.prefs.shellProfile;
  const katas = useMemo(() => katasFor(profile), [profile]);
  const kataId = route.lessonId && katas.some((k) => k.id === route.lessonId) ? route.lessonId : katas.some((k) => k.id === DEFAULT_KATA_ID) ? DEFAULT_KATA_ID : (katas[0]?.id ?? DEFAULT_KATA_ID);

  const [plain, setPlain] = useState(false);
  const [free, setFree] = useState(false);
  const [seeds, setSeeds] = useState<Record<string, number>>({});
  const seed = seeds[kataId] ?? 0;
  const kata = useMemo(() => kataById(kataId, profile, seed), [kataId, profile, seed]);
  const [switchNote, setSwitchNote] = useState<ShellProfileId | null>(null);
  const [overlay, setOverlay] = useState<SceneRequest | null>(null);

  useEffect(() => {
    if (scene && scene.engine === 'terminal') setOverlay(scene);
  }, [scene?.nonce, scene]);

  const changeProfile = (p: ShellProfileId) => {
    if (p === profile) return;
    app.setPref('shellProfile', p);
    setSwitchNote(p);
    navigate({ kind: 'terminal', profile: p, lessonId: kataId });
  };
  const changeKata = (id: string) => navigate({ kind: 'terminal', profile, lessonId: id });
  const position = katas.findIndex((k) => k.id === kataId);
  const nextKata = katas[position + 1];
  const mode = free ? 'free' : 'independent';

  return (
    <div data-active={active ? 'true' : undefined}>
      <div className={styles.contextBar}>
        <Select<ShellProfileId> label={t.shellProfile} value={profile} options={SHELL_PROFILES.map((p) => ({ value: p, label: profileLabel(p) }))} onChange={changeProfile} compact />
        <Select<string> label={t.termKata} value={kataId} options={katas.map((k) => ({ value: k.id, label: k.title }))} onChange={changeKata} compact />
        <span className={styles.contextSpacer} />
        <button type="button" className={styles.toggle} aria-pressed={plain} onClick={() => setPlain((v) => !v)}>
          {t.termPlainView}
        </button>
        <button type="button" className={styles.toggle} aria-pressed={free} onClick={() => setFree((v) => !v)}>
          {t.termFreePractice}
        </button>
      </div>
      {free && <p className={styles.quiet}>{t.termFreePracticeOn}</p>}
      {switchNote && (
        <p className={styles.switchLine} role="status">
          <strong>
            {t.termProfileSwitched} {profileLabel(switchNote)}.
          </strong>{' '}
          {t.termProfileSwitchedNote}{' '}
          <Button variant="ghost" onClick={() => setSwitchNote(null)}>
            {t.close}
          </Button>
        </p>
      )}

      {overlay && (
        <Panel
          tone="paper"
          className={styles.scenePanel ?? ''}
          title={t.termSceneTitle}
          actions={
            <Button
              variant="primary"
              onClick={() => {
                setOverlay(null);
                app.clearScene();
              }}
            >
              {t.backToExercise}
            </Button>
          }
        >
          <p className={styles.quiet}>{t.termSceneFrom}</p>
          <TerminalExercise
            key={overlay.nonce}
            scenarioId={overlay.scenarioId}
            mode={overlay.mode}
            profile={isShellProfile(overlay.profile) ? overlay.profile : profile}
            plain={plain}
            onResult={(r) => app.recordAttempt(r, overlay.mode)}
            onAssisted={() => undefined}
          />
        </Panel>
      )}

      <div hidden={overlay !== null}>
        {kata ? (
          <KataPlayer
            key={`${kata.id}|${profile}|${seed}`}
            kata={kata}
            profile={profile}
            mode={mode}
            plain={plain}
            onResult={(r) => app.recordAttempt(r, mode)}
            onAssisted={() => undefined}
            onAgain={() => setSeeds((s) => ({ ...s, [kataId]: seed + 1 }))}
            onNextKata={nextKata ? () => changeKata(nextKata.id) : undefined}
          />
        ) : (
          <Panel tone="warning" title={t.simulatorNotice}>
            <p>{t.noResults}</p>
          </Panel>
        )}
      </div>
    </div>
  );
}
