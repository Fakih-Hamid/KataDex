/**
 * Keyboard & trackpad destination. Context bar (device switch, target platform, layout, geometry),
 * the kata for the device, and a scene panel opened by search/review that never discards the
 * kata's state (the kata is hidden, not unmounted).
 */
import { useEffect, useMemo, useState } from 'react';
import { LAYOUTS, type GeometryId } from '@/engine/input';
import { DESKTOP_PROFILES, type DesktopProfileId, type KeyboardLayoutId } from '@/engine/shared/types';
import { profileLabel } from '@/engine/search/labels';
import { t } from '@/content/ui/strings.en';
import { href, navigate, type Route } from '../router';
import type { SceneRequest } from '../state/contracts';
import { useAppState } from '../state/AppState';
import { Button } from '../common/Button';
import { Disclosure } from '../common/Disclosure';
import { Select } from '../common/Select';
import { InputExercise } from './InputExercise';
import { KataFlow } from './KataFlow';
import { kataIdFromRoute } from './kata';
import { InputSettingsContext, type InputSettings } from './settings';
import { isDesktopProfile } from './shared';
import styles from './Input.module.css';

export type InputRoute = Extract<Route, { kind: 'input' }>;

const GEOMETRY_OPTIONS: readonly { value: GeometryId; label: string }[] = [
  { value: 'ansi', label: t.inGeometryAnsi },
  { value: 'iso', label: t.inGeometryIso },
  { value: 'jis', label: t.inGeometryJis },
];

export function InputPane({ route, active, scene }: { route: InputRoute; active: boolean; scene: SceneRequest | null }) {
  const app = useAppState();
  const profile: DesktopProfileId = route.profile ?? app.prefs.desktopProfile;
  const layout: KeyboardLayoutId = app.prefs.layout;
  const [geometryOverride, setGeometryOverride] = useState<GeometryId | undefined>(undefined);
  const [openScene, setOpenScene] = useState<SceneRequest | null>(null);

  // Keep preferences in step with the URL (the URL wins when it names a profile).
  useEffect(() => {
    if (route.profile !== undefined && route.profile !== app.prefs.desktopProfile) app.setPref('desktopProfile', route.profile);
  }, [route.profile, app]);
  useEffect(() => {
    if (route.device !== app.prefs.inputDevice) app.setPref('inputDevice', route.device);
  }, [route.device, app]);

  // A new scene request (by nonce) opens over the lesson.
  const nonce = scene?.nonce;
  useEffect(() => {
    if (scene !== null && (scene.engine === 'keyboard' || scene.engine === 'trackpad')) setOpenScene(scene);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce]);

  const settings: InputSettings = useMemo(() => (geometryOverride !== undefined ? { geometry: geometryOverride } : {}), [geometryOverride]);
  const kataIds = {
    keyboard: kataIdFromRoute(route.device === 'keyboard' ? route.lessonId : undefined, 'keyboard'),
    trackpad: kataIdFromRoute(route.device === 'trackpad' ? route.lessonId : undefined, 'trackpad'),
  };
  const pickKata = (device: InputRoute['device']) => (id: string) => navigate({ kind: 'input', device, profile, lessonId: id });

  const changeProfile = (p: DesktopProfileId) => {
    app.setPref('desktopProfile', p);
    navigate({ kind: 'input', device: route.device, profile: p, ...(route.lessonId ? { lessonId: route.lessonId } : {}) });
  };

  const closeScene = () => {
    setOpenScene(null);
    app.clearScene();
  };

  return (
    <div className={styles.pane} data-destination="input" data-active={active}>
      <div className={styles.contextBar}>
        <nav className={styles.deviceSwitch} aria-label={t.switchInputTrack}>
          {(['keyboard', 'trackpad'] as const).map((d) => (
            <a
              key={d}
              className={styles.deviceLink}
              href={href({ kind: 'input', device: d, profile })}
              aria-current={route.device === d ? 'page' : undefined}
              onClick={() => app.setPref('inputDevice', d)}
            >
              {d === 'keyboard' ? t.trackKeyboard : t.trackTrackpad}
            </a>
          ))}
        </nav>
        <Select<DesktopProfileId> label={t.desktopProfile} value={profile} options={DESKTOP_PROFILES.map((p) => ({ value: p, label: profileLabel(p) }))} onChange={changeProfile} />
        {route.device === 'keyboard' && (
          <div className={styles.kbSettings}>
          <Disclosure summary={t.inKeyboardSettings}>
            <Select<KeyboardLayoutId>
              label={t.layout}
              value={layout}
              options={(Object.keys(LAYOUTS) as KeyboardLayoutId[]).map((id) => ({ value: id, label: LAYOUTS[id].name }))}
              onChange={(l) => {
                app.setPref('layout', l);
                setGeometryOverride(undefined);
              }}
            />
            <Select<GeometryId> label={t.inGeometry} value={geometryOverride ?? LAYOUTS[layout].geometry} options={GEOMETRY_OPTIONS} onChange={setGeometryOverride} />
            <p className={styles.hint}>{t.inPlatformHint}</p>
          </Disclosure>
          </div>
        )}
      </div>

      <InputSettingsContext.Provider value={settings}>
        {openScene !== null && (
          <section className={styles.sceneBox} aria-label={t.inSceneTitle}>
            <div className={styles.lessonHead}>
              <h2 className={styles.lessonTitle}>{t.inSceneTitle}</h2>
              <Button variant="primary" onClick={closeScene}>
                {t.backToExercise}
              </Button>
            </div>
            <p className={styles.muted}>{t.inSceneFrom}</p>
            <InputExercise
              key={openScene.nonce}
              scenarioId={openScene.scenarioId}
              mode={openScene.mode}
              profile={isDesktopProfile(openScene.profile) ? openScene.profile : profile}
              onResult={(r) => app.recordAttempt(r, openScene.mode)}
              onAssisted={() => {}}
            />
          </section>
        )}

        <div hidden={openScene !== null}>
          <div hidden={route.device !== 'keyboard'}>
            <KataFlow track="keyboard" profile={profile} kataId={kataIds.keyboard} onPickKata={pickKata('keyboard')} />
          </div>
          <div hidden={route.device !== 'trackpad'}>
            <KataFlow track="trackpad" profile={profile} kataId={kataIds.trackpad} onPickKata={pickKata('trackpad')} />
          </div>
        </div>
      </InputSettingsContext.Provider>
    </div>
  );
}
