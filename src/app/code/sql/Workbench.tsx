/**
 * The SQL lab's tool, used by the kata, the free lab and single exercises: schema panel, query editor with line
 * numbers (Ctrl/⌘+Enter runs), result grid (+ the target when a challenge has one), the transaction badge and
 * the "How it ran" pipeline. Stateless about grading: the host owns the session and decides what a run means.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { TABLE_ORDER, type Relation, type RunOutput, type SqlSession, type StageKind, type StatementOutcome } from '@/engine/sql';
import { sq } from '@/content/ui/strings.sql';
import { Button } from '@/app/common/Button';
import { PipelineStrip, StageView } from './Pipeline';
import { RelTable } from './RelTable';
import s from './Sql.module.css';

export interface WorkbenchProps {
  readonly sql: string;
  readonly onSql: (v: string) => void;
  readonly onRun: () => void;
  readonly readOnly?: boolean;
  readonly output: RunOutput | null;
  readonly session: SqlSession;
  readonly target?: Relation | null;
  /** Stage kind to open after a run (e.g. the one a prediction asked about). */
  readonly focusStage?: StageKind | 'result' | null;
  readonly onReset?: () => void;
  readonly showSchema?: boolean;
  readonly runDisabled?: boolean;
}

function SchemaPanel({ session }: { session: SqlSession }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className={`${s.panel} ${s.schema}`} aria-label={sq.schema} data-testid="sql-schema">
      <div className={s.panelHead}>
        <h3 className={s.panelTitle}>{sq.schema}</h3>
      </div>
      <div className={s.panelBody}>
        <ul className={s.schemaList}>
          {TABLE_ORDER.map((name) => {
            const t = session.db.get(name);
            if (t === undefined) return null;
            const expanded = open === name;
            return (
              <li key={name}>
                <button type="button" className={s.tableBtn} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : name)} data-table={name}>
                  {name} <span className={s.count}>{t.rows.length}</span>
                </button>
                <ul className={s.colList} aria-label={name}>
                  {t.def.columns.map((c) => (
                    <li key={c.name}>
                      {c.name}
                      {c.pk === true && <span className={s.keyMark}>{sq.pk}</span>}
                      {c.ref !== undefined && (
                        <span className={s.fkMark}>
                          {sq.fkTo} {c.ref.table}.{c.ref.column}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
                {expanded && (
                  <div className={s.preview}>
                    <RelTable label={`${sq.previewOf} ${name}`} columns={t.def.columns.map((c) => c.name)} rows={t.rows.map((values) => ({ values }))} testId="sql-schema-preview" />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <p className={s.empty}>{sq.schemaHint}</p>
      </div>
    </section>
  );
}

function TxBadge({ session }: { session: SqlSession }) {
  const label = session.tx === 'open' ? sq.txOpen : session.tx === 'committed' ? sq.txCommitted : session.tx === 'rolled-back' ? sq.txRolledBack : sq.txAutocommit;
  return (
    <span className={s.badge} data-tx={session.tx} title={session.tx === 'open' ? sq.txOpenHint : undefined} data-testid="sql-tx-badge">
      {sq.tx}: {label}
    </span>
  );
}

function Editor({ sql, onSql, onRun, readOnly }: { sql: string; onSql: (v: string) => void; onRun: () => void; readOnly: boolean }) {
  const gutter = useRef<HTMLPreElement>(null);
  const lines = Math.max(sql.split('\n').length, 3);
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      onRun();
    }
  };
  return (
    <div className={s.editorWrap}>
      <pre className={s.gutter} ref={gutter} aria-hidden="true">
        {Array.from({ length: lines }, (_, i) => String(i + 1)).join('\n')}
      </pre>
      <textarea
        className={s.editor}
        value={sql}
        onChange={(e) => onSql(e.target.value)}
        onKeyDown={onKeyDown}
        onScroll={(e) => {
          if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
        }}
        readOnly={readOnly}
        aria-label={sq.editorLabel}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        rows={Math.min(Math.max(lines, 4), 14)}
        data-testid="sql-editor"
      />
    </div>
  );
}

function stmtLabel(o: StatementOutcome): string {
  return o.kind.toUpperCase();
}

function defaultStage(o: StatementOutcome | undefined, focus: StageKind | 'result' | null | undefined): number | null {
  if (o === undefined) return null;
  const find = (k: StageKind) => {
    for (let i = o.stages.length - 1; i >= 0; i--) if (o.stages[i]?.kind === k) return i;
    return -1;
  };
  if (focus !== undefined && focus !== null && focus !== 'result') {
    const i = find(focus);
    if (i >= 0) return i;
  }
  for (const k of ['write', 'tx'] as const) {
    const i = find(k);
    if (i >= 0) return i;
  }
  return null;
}

export function Workbench({ sql, onSql, onRun, readOnly = false, output, session, target = null, focusStage = null, onReset, showSchema = true, runDisabled = false }: WorkbenchProps) {
  const statements = output?.statements ?? [];
  const lastIdx = statements.length - 1;
  const [stmt, setStmt] = useState(lastIdx);
  const [stage, setStage] = useState<number | null>(null);

  // A new run shows its last statement; the stage view opens on the focus stage (or a write's diff).
  useEffect(() => {
    const idx = (output?.statements.length ?? 0) - 1;
    setStmt(idx);
    setStage(defaultStage(output?.statements[idx], focusStage));
  }, [output, focusStage]);

  const current = statements[stmt];
  const result = current?.result ?? null;
  const err = output?.error ?? null;
  const showErr = err !== null && (stmt === lastIdx || lastIdx < 0);
  const stageObj = current !== undefined && stage !== null ? current.stages[stage] : undefined;
  const targetRows = useMemo(() => target, [target]);

  return (
    <div className={s.bench} data-schema={showSchema} data-testid="sql-workbench">
      {showSchema && <SchemaPanel session={session} />}
      <div className={s.main}>
        <section className={s.panel} aria-label={sq.editor}>
          <div className={s.panelHead}>
            <h3 className={s.panelTitle}>
              {sq.editor}
              {readOnly && ` · ${sq.readOnly}`}
            </h3>
            <span className={s.spacer} />
            <TxBadge session={session} />
          </div>
          <Editor sql={sql} onSql={onSql} onRun={onRun} readOnly={readOnly} />
          {!readOnly && (
            <div className={s.editorBar}>
              <Button variant="primary" onClick={onRun} disabled={runDisabled} data-testid="sql-run">
                ▶ {sq.run}
              </Button>
              <span className={s.keys}>{sq.runKeys}</span>
              <span className={s.spacer} />
              {onReset !== undefined && (
                <Button variant="ghost" onClick={onReset} data-testid="sql-reset">
                  ↺ {sq.resetData}
                </Button>
              )}
            </div>
          )}
        </section>

        <div className={s.results} data-target={targetRows !== null}>
          <section className={s.panel} aria-label={sq.result} data-testid="sql-result">
            <div className={s.panelHead}>
              <h3 className={s.panelTitle}>{sq.result}</h3>
              {result !== null && (
                <span className={s.count} data-testid="sql-result-count">
                  {result.rows.length} {result.rows.length === 1 ? sq.row : sq.rows}
                </span>
              )}
              <span className={s.spacer} />
              {statements.length > 1 && (
                <div className={s.stmtTabs} role="group" aria-label={sq.statements}>
                  {statements.map((o, i) => (
                    <button key={i} type="button" className={s.stmtTab} aria-pressed={i === stmt} onClick={() => {
                      setStmt(i);
                      setStage(defaultStage(statements[i], null));
                    }}>
                      {i + 1} {stmtLabel(o)}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className={s.panelBody}>
              {showErr && err !== null && (
                <div className={s.error} role="alert" data-testid="sql-error">
                  <p className={s.errorMsg}>
                    {statements.length > 0 && `${sq.statement} ${String(err.statement + 1)}: `}
                    {err.message}
                  </p>
                  {err.hint !== null && <p className={s.errorHint}>{err.hint}</p>}
                </div>
              )}
              {output === null && <p className={s.empty}>{sq.noResult}</p>}
              {output !== null && statements.length === 0 && err === null && <p className={s.empty}>{sq.nothingToRun}</p>}
              {result !== null && <RelTable label={sq.result} columns={result.columns.map((c) => c.name)} rows={result.rows} testId="sql-result-table" />}
              {current !== undefined && result === null && (
                <p className={s.empty}>
                  {current.affected > 0 ? `${String(current.affected)} ${sq.rowsAffected}. ` : `${sq.ranOk} `}
                  {sq.noSelect}
                </p>
              )}
            </div>
          </section>
          {targetRows !== null && (
            <section className={s.panel} aria-label={sq.target} data-testid="sql-target">
              <div className={s.panelHead}>
                <h3 className={s.panelTitle}>{sq.target}</h3>
                <span className={s.count}>
                  {targetRows.rows.length} {targetRows.rows.length === 1 ? sq.row : sq.rows}
                </span>
              </div>
              <div className={s.panelBody}>
                <RelTable label={sq.target} columns={targetRows.columns.map((c) => c.name)} rows={targetRows.rows} />
              </div>
            </section>
          )}
        </div>

        {current !== undefined && current.stages.length > 0 && (
          <section className={s.panel} aria-label={sq.howItRan}>
            <div className={s.panelHead}>
              <h3 className={s.panelTitle}>{sq.howItRan}</h3>
              {stageObj === undefined && <span className={s.count}>{sq.pipelineHint}</span>}
            </div>
            <div className={s.panelBody}>
              <PipelineStrip stages={current.stages} selected={stage} onSelect={setStage} />
              {stageObj !== undefined && <StageView stage={stageObj} txOpen={session.tx === 'open'} />}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
