/**
 * SQL lab pane (#/code/sql). With a kata id it plays that kata; otherwise it is the free lab: the whole help-desk
 * database to query, with a link to the katas. Scenes requested by search or review open over it. The lab's
 * session lives in memory only.
 */
import { useEffect, useState } from 'react';
import { createSession, runSql, type RunOutput } from '@/engine/sql';
import { t } from '@/content/ui/strings.en';
import { sq } from '@/content/ui/strings.sql';
import type { SceneRequest } from '@/app/state/contracts';
import { useAppState } from '@/app/state/AppState';
import { Button } from '@/app/common/Button';
import { Panel } from '@/app/common/Panel';
import { href, navigate } from '@/app/router';
import { katasFor } from './kata';
import { SqlExercise } from './SqlExercise';
import { SqlKata } from './SqlKata';
import { Workbench } from './Workbench';
import s from './Sql.module.css';

const FREE_STARTER = "SELECT status, COUNT(*) AS tickets\nFROM tickets\nGROUP BY status\nORDER BY tickets DESC;";

function FreeLab() {
  const [session, setSession] = useState(() => createSession());
  const [sql, setSql] = useState(FREE_STARTER);
  const [output, setOutput] = useState<RunOutput | null>(null);
  const first = katasFor()[0]?.id ?? 'Q01';
  return (
    <section className={s.root} aria-label={sq.freeLabTitle} data-testid="sql-free-lab">
      <div className={s.head}>
        <h2 className={s.task}>{sq.freeLabTitle}</h2>
        <a className={s.headLinks} href={href({ kind: 'code', lang: 'sql', kata: first })} data-testid="sql-play-katas">
          ▶ {sq.playKatas}
        </a>
      </div>
      <p className={s.muted}>{sq.labNote}</p>
      <Workbench
        sql={sql}
        onSql={setSql}
        onRun={() => {
          const out = runSql(session, sql);
          setSession(out.session);
          setOutput(out);
        }}
        output={output}
        session={session}
        onReset={() => {
          setSession(createSession());
          setOutput(null);
        }}
      />
    </section>
  );
}

export function SqlPane({ kataId, active, scene }: { kataId: string | undefined; active: boolean; scene: SceneRequest | null }) {
  const { recordAttempt } = useAppState();
  const [overlay, setOverlay] = useState<SceneRequest | null>(null);
  useEffect(() => {
    if (scene && scene.engine === 'sql') setOverlay(scene);
  }, [scene?.nonce, scene]);

  return (
    <div className={s.root} data-destination="code" aria-busy={!active ? undefined : false}>
      {overlay !== null && (
        <Panel
          tone="feedback"
          title={sq.practiceScene}
          actions={
            <Button variant="secondary" onClick={() => setOverlay(null)}>
              {t.backToExercise}
            </Button>
          }
        >
          <SqlExercise key={overlay.nonce} scenarioId={overlay.scenarioId} mode={overlay.mode} compact onResult={(report) => recordAttempt(report, overlay.mode)} onAssisted={() => undefined} />
        </Panel>
      )}
      {overlay === null &&
        (kataId !== undefined ? <SqlKata kataId={kataId} onPickKata={(id) => navigate({ kind: 'code', lang: 'sql', kata: id })} /> : <FreeLab />)}
    </div>
  );
}
