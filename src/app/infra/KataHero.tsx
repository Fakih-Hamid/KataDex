/**
 * The simulated screen of one infrastructure kata challenge: a lab view with its inspector, a
 * read-only console, the directory console, or the WEB-01 terminal. Full width; the strip above
 * carries the task and the answers.
 */
import { useMemo, useState } from 'react';
import type { DateOnly } from '@/engine/shared/types';
import { createConsole, createDirectory, fixtureVariant, formatLongDate, stepDirectory, type ConsoleState, type DirectoryState, type KataHero as Hero } from '@/engine/infra';
import { getScenario } from '@/engine/terminal/scenarios';
import { t } from '@/content/ui/strings.en';
import type { PracticeMode } from '@/engine/shared/types';
import type { AttemptReport } from '../state/contracts';
import { KataPlayer } from '../terminal/KataPlayer';
import { singleKata } from '../terminal/kata';
import { Select } from '../common/Select';
import { RackView } from './RackView';
import { NetworkView } from './NetworkView';
import { VirtualizationView } from './VirtualizationView';
import { ServicesView } from './ServicesView';
import { EvidenceView } from './EvidenceView';
import { Inspector } from './Inspector';
import { ConsolePanel } from './ConsolePanel';
import { DirectoryConsole } from './DirectoryConsole';
import { useLabCtx } from './useLabCtx';
import { buildConsole, viewLabel, type InfraView } from './model';
import styles from './InfraKata.module.css';

const ANSWER_REF: Readonly<Record<string, string>> = {
  'infra.linux.status-vs-history': 'terminal.service.status',
  'infra.linux.status-fields': 'terminal.service.status',
  'infra.linux.journal-errors': 'terminal.logs.journal',
};

function terminalRef(skillId: string, scenarioId: string): string | undefined {
  if (skillId === 'infra.linux.disk-df-du') return scenarioId.endsWith('-b') ? 'terminal.disk.usage' : 'terminal.disk.free';
  return ANSWER_REF[skillId];
}

export function KataHero({
  hero,
  skillId,
  mode,
  onTerminalResult,
  onAssisted,
}: {
  hero: Hero;
  skillId: string;
  mode: PracticeMode;
  onTerminalResult: (r: AttemptReport) => void;
  onAssisted: () => void;
}) {
  switch (hero.kind) {
    case 'lab':
      return <LabHero hero={hero} onAssisted={onAssisted} />;
    case 'console':
      return <ConsoleHero kind={hero.console} date={hero.date} />;
    case 'directory':
      return <DirectoryHero start={hero.start} />;
    case 'terminal':
      return <TerminalHero scenarioId={hero.scenarioId} skillId={skillId} mode={mode} onResult={onTerminalResult} onAssisted={onAssisted} />;
  }
}

const VIEW_OF: Readonly<Record<string, InfraView>> = { rack: 'rack', network: 'network', virtualisation: 'virtualization', services: 'services', evidence: 'evidence' };

function LabHero({ hero, onAssisted }: { hero: Extract<Hero, { kind: 'lab' }>; onAssisted: () => void }) {
  const fixture = useMemo(() => fixtureVariant(hero.fixtureSeed), [hero.fixtureSeed]);
  const [date, setDate] = useState<DateOnly>(hero.date);
  const ctx = useLabCtx(fixture, date, false);
  const evidence = hero.evidence ?? fixture.evidence;
  const view = VIEW_OF[hero.view] ?? 'rack';
  const panel = (() => {
    switch (view) {
      case 'rack':
        return <RackView ctx={ctx} filtersActive={false} />;
      case 'network':
        return <NetworkView ctx={ctx} onGlossary={onAssisted} />;
      case 'virtualization':
        return <VirtualizationView ctx={ctx} onGlossary={onAssisted} />;
      case 'services':
        return <ServicesView ctx={ctx} />;
      default:
        return <EvidenceView ctx={ctx} evidence={evidence} onGlossary={onAssisted} />;
    }
  })();
  return (
    <div className={styles.lab} data-hero="lab" data-view={view}>
      <div className={styles.labBar}>
        <span className={styles.labView}>{viewLabel(view)}</span>
        {hero.dates && hero.dates.length > 1 ? (
          <Select compact label={t.infraKataDate} value={date} options={hero.dates.map((d) => ({ value: d, label: formatLongDate(d) }))} onChange={setDate} />
        ) : (
          <span className={styles.labDate}>
            {t.infraKataDate}: {formatLongDate(date)}
          </span>
        )}
      </div>
      <div className={styles.labBody}>
        <div className={styles.labView2}>{panel}</div>
        <aside className={styles.labInspector} aria-label={t.infraInspector}>
          <Inspector ctx={ctx} evidence={evidence} onOpenConsole={() => undefined} />
        </aside>
      </div>
    </div>
  );
}

function ConsoleHero({ kind, date }: { kind: 'vcenter' | 'server-manager' | 'name-services'; date: DateOnly }) {
  const model = useMemo(() => buildConsole({ kind }, fixtureVariant(0), date), [kind, date]);
  const [state, setState] = useState<ConsoleState>(() => createConsole(model));
  return (
    <div data-hero="console" data-console={kind}>
      <ConsolePanel model={model} state={state} onState={setState} />
    </div>
  );
}

function DirectoryHero({ start }: { start: 'domain' | 'share' }) {
  const [state, setState] = useState<DirectoryState>(() => (start === 'share' ? stepDirectory(createDirectory(), { type: 'open-share' }).state : createDirectory()));
  return (
    <div data-hero="directory">
      <DirectoryConsole state={state} onState={setState} />
    </div>
  );
}

function TerminalHero({ scenarioId, skillId, mode, onResult, onAssisted }: { scenarioId: string; skillId: string; mode: PracticeMode; onResult: (r: AttemptReport) => void; onAssisted: () => void }) {
  const kata = useMemo(() => {
    const sc = getScenario(scenarioId);
    if (!sc) return null;
    const k = singleKata(sc, 'linux-bash');
    const ref = terminalRef(skillId, scenarioId);
    return { ...k, challenges: k.challenges.map((c) => ({ ...c, compare: false, ...(ref ? { answerRef: ref } : {}) })) };
  }, [scenarioId, skillId]);
  if (!kata) return <p>{t.infraUnknownScenario} <code>{scenarioId}</code></p>;
  return (
    <div data-hero="terminal">
      <KataPlayer
        kata={kata}
        profile="linux-bash"
        mode={mode}
        compact
        onAssisted={onAssisted}
        onResult={(r) => onResult({ ...r, skillId, track: 'infra', profile: 'infra-lab', evidence: 'simulated' })}
      />
    </div>
  );
}
