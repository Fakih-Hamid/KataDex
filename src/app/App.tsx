import { useEffect, useMemo, useRef } from 'react';
import { product } from '@/config/product';
import { t } from '@/content/ui/strings.en';
import type { DestinationId, ProfileId } from '@/engine/shared/types';
import { Header } from './shell/Header';
import { SearchField } from './search/SearchField';
import { ReferenceDrawer } from './reference/ReferenceDrawer';
import { ReviewView } from './review/ReviewView';
import { EssentialsView } from './views/EssentialsView';
import { MapView } from './views/MapView';
import { ProgressView } from './progress/ProgressView';
import { MissionView } from './mission/MissionView';
import { DexView } from './dex/DexView';
import { HomeView } from './home/HomeView';
import { ProgressChip } from './progress/ProgressChip';
import { CelebrationToast } from './progress/CelebrationToast';
import { AppStateProvider, useAppState } from './state/AppState';
import { destinationOfRoute, navigate, useRoute, type Route } from './router';
import { CodePane, InfraPane, InputPane, SocPane, TerminalPane, registerExercises } from './shell/panes';
import { Button } from './common/Button';
import styles from './shell/Layout.module.css';

registerExercises();

export function App() {
  return (
    <AppStateProvider>
      <Shell />
    </AppStateProvider>
  );
}

function Shell() {
  const route = useRoute();
  const app = useAppState();
  const dest = destinationOfRoute(route);

  // Remember the last route per destination so switching destinations resumes where you were.
  const lastRoutes = useRef<Partial<Record<DestinationId, Route>>>({});
  if (dest) lastRoutes.current[dest] = route;

  useEffect(() => {
    document.title = dest ? `${product.name} · ${destLabel(dest)}` : product.name;
  }, [dest]);

  const currentProfile: ProfileId = useMemo(() => {
    switch (dest) {
      case 'terminal':
        return (route.kind === 'terminal' && route.profile) || app.prefs.shellProfile;
      case 'input':
        return (route.kind === 'input' && route.profile) || app.prefs.desktopProfile;
      case 'code':
        return route.kind === 'code' && route.lang === 'sql' ? 'sql-lab' : 'python-lab';
      case 'infra':
        return 'infra-lab';
      case 'soc':
        return 'soc-lab';
      default:
        return app.prefs.shellProfile;
    }
  }, [dest, route, app.prefs.shellProfile, app.prefs.desktopProfile]);

  const terminalRoute = (lastRoutes.current.terminal ?? { kind: 'terminal' }) as Extract<Route, { kind: 'terminal' }>;
  const inputRoute = (lastRoutes.current.input ?? { kind: 'input', device: app.prefs.inputDevice }) as Extract<Route, { kind: 'input' }>;
  const codeRoute = (lastRoutes.current.code ?? { kind: 'code' }) as Extract<Route, { kind: 'code' }>;
  const infraRoute = (lastRoutes.current.infra ?? { kind: 'infra' }) as Extract<Route, { kind: 'infra' }>;
  const socRoute = (lastRoutes.current.soc ?? { kind: 'soc' }) as Extract<Route, { kind: 'soc' }>;

  const sceneFor = (d: DestinationId) => (app.scene && destinationOfTrack(app.scene.engine) === d ? app.scene : null);

  const referenceOpen = app.reference ?? (route.kind === 'skill' ? { skillId: route.skillId, profile: route.profile as ProfileId | undefined, nonce: 0 } : null);

  return (
    <div className={styles.app} data-destination={dest ?? undefined}>
      <Header
        current={dest}
        inputDevice={app.prefs.inputDevice}
        search={<SearchField profile={currentProfile} destination={dest} />}
        extra={<ProgressChip />}
      />
      <main id="workspace" className={styles.main} tabIndex={-1}>
        {/* Destination panes stay mounted so unfinished exercises survive switching. */}
        <section className={styles.pane} hidden={dest !== 'terminal'} aria-label={t.destTerminal}>
          <TerminalPane route={terminalRoute} active={dest === 'terminal'} scene={sceneFor('terminal')} />
        </section>
        <section className={styles.pane} hidden={dest !== 'input'} aria-label={t.destInput}>
          <InputPane route={inputRoute} active={dest === 'input'} scene={sceneFor('input')} />
        </section>
        <section className={styles.pane} hidden={dest !== 'code'} aria-label={t.destCode}>
          <CodePane route={codeRoute} active={dest === 'code'} scene={sceneFor('code')} />
        </section>
        <section className={styles.pane} hidden={dest !== 'infra'} aria-label={t.destInfra}>
          <InfraPane route={infraRoute} active={dest === 'infra'} scene={sceneFor('infra')} />
        </section>
        <section className={styles.pane} hidden={dest !== 'soc'} aria-label={t.destSoc}>
          <SocPane route={socRoute} active={dest === 'soc'} scene={sceneFor('soc')} />
        </section>

        {route.kind === 'review' && <ReviewView />}
        {route.kind === 'essentials' && <EssentialsView />}
        {route.kind === 'map' && <MapView />}
        {route.kind === 'progress' && <ProgressView />}
        {route.kind === 'mission' && <MissionView />}
        {route.kind === 'dex' && <DexView route={route} />}
        {route.kind === 'home' && <HomeView />}
        {route.kind === 'notfound' && (
          <div>
            <h1>{t.noResults}</h1>
            <p className="mono">{route.path}</p>
            <Button onClick={() => navigate({ kind: 'terminal' })}>{t.destTerminal}</Button>
          </div>
        )}
      </main>
      <footer className={styles.footer}>
        <span>
          {product.name} — {product.tagline}
        </span>
        <span>{app.storagePersistent ? t.storageNote : t.storageUnavailable}</span>
        <button
          type="button"
          className={styles.footerBtn}
          onClick={() => {
            if (window.confirm(t.resetProgressConfirm)) app.resetAll();
          }}
        >
          {t.resetProgress}
        </button>
      </footer>

      <CelebrationToast />
      {referenceOpen && (
        <ReferenceDrawer
          skillId={referenceOpen.skillId}
          {...(referenceOpen.profile ? { profile: referenceOpen.profile } : {})}
          onClose={() => {
            app.closeReference();
            if (route.kind === 'skill') window.history.back();
          }}
        />
      )}
    </div>
  );
}

function destinationOfTrack(track: string): DestinationId {
  if (track === 'keyboard' || track === 'trackpad') return 'input';
  if (track === 'python' || track === 'sql') return 'code';
  return track as DestinationId;
}

function destLabel(d: DestinationId): string {
  switch (d) {
    case 'terminal':
      return t.destTerminal;
    case 'input':
      return t.destInput;
    case 'code':
      return t.destCode;
    case 'infra':
      return t.destInfra;
    case 'soc':
      return t.destSoc;
  }
}
