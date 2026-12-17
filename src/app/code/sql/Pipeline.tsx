/**
 * "How it ran": the stages of one statement as a strip of chips with row counts (FROM 40 → JOIN 38 → WHERE 12 …),
 * horizontal on desktop and vertical on a phone. Tapping a chip shows that intermediate table: WHERE strikes the
 * dropped rows, JOIN pads unmatched rows with NULL, GROUP BY bands rows per group with the aggregates beside it,
 * writes show a diff. The stage views read the engine's trace; nothing is recomputed here.
 */
import { Fragment } from 'react';
import type { GroupInfo, Stage, Truth } from '@/engine/sql';
import { sq } from '@/content/ui/strings.sql';
import { RelTable, ValueCell, type RowDeco } from './RelTable';
import s from './Sql.module.css';

const JOIN_LABEL: Record<Extract<Stage, { kind: 'join' }>['joinType'], string> = {
  inner: sq.stageJoin,
  left: sq.stageLeftJoin,
  right: sq.stageRightJoin,
  full: sq.stageFullJoin,
  cross: sq.stageCrossJoin,
};

export function stageLabel(st: Stage): string {
  switch (st.kind) {
    case 'with':
      return `${sq.stageWith} ${st.name}`;
    case 'from':
      return `${sq.stageFrom} ${st.table}${st.alias !== st.table ? ` ${st.alias}` : ''}`;
    case 'join':
      return `${JOIN_LABEL[st.joinType]} ${st.table}${st.alias !== st.table ? ` ${st.alias}` : ''}`;
    case 'where':
      return sq.stageWhere;
    case 'group':
      return st.keys.length === 0 ? sq.stageAggregate : sq.stageGroup;
    case 'having':
      return sq.stageHaving;
    case 'select':
      return sq.stageSelect;
    case 'distinct':
      return sq.stageDistinct;
    case 'compound':
      return st.op;
    case 'order':
      return sq.stageOrder;
    case 'limit':
      return sq.stageLimit;
    case 'subquery':
      return sq.stageSubquery;
    case 'write':
      return st.op === 'insert' ? sq.stageInsert : st.op === 'update' ? sq.stageUpdate : sq.stageDelete;
    case 'tx':
      return st.action === 'begin' ? sq.stageBegin : st.action === 'commit' ? sq.stageCommit : sq.stageRollback;
  }
}

function showsCount(st: Stage): boolean {
  return st.kind !== 'tx' || st.action !== 'begin';
}

export function PipelineStrip({ stages, selected, onSelect }: { stages: readonly Stage[]; selected: number | null; onSelect: (i: number | null) => void }) {
  return (
    <ol className={s.pipe} aria-label={sq.howItRan} data-testid="sql-pipeline">
      {stages.map((st, i) => (
        <li key={i} className={s.pipeItem}>
          <button
            type="button"
            className={s.stageBtn}
            aria-pressed={selected === i}
            data-stage={st.kind}
            data-warn={st.kind === 'write' && st.noWhere ? true : undefined}
            onClick={() => onSelect(selected === i ? null : i)}
          >
            {stageLabel(st)} {showsCount(st) && <b>{st.count}</b>}
          </button>
        </li>
      ))}
    </ol>
  );
}

function Mark({ v }: { v: Truth }) {
  const text = v === 1 ? 'T' : v === 0 ? 'F' : 'N';
  const title = v === 1 ? sq.verdictTrue : v === 0 ? sq.verdictFalse : sq.verdictNull;
  return (
    <span className={s.mark} data-v={v === null ? 'null' : String(v)} title={title}>
      {text}
    </span>
  );
}

const BANDS = [s.band0, s.band1, s.band2, s.band3];

function GroupView({ st }: { st: Extract<Stage, { kind: 'group' }> }) {
  // Rows in group order, each group a coloured band with its key and aggregates beside it.
  const order: { row: number; g: number; first: boolean; size: number }[] = [];
  st.groups.forEach((g, gi) => g.members.forEach((m, k) => order.push({ row: m, g: gi, first: k === 0, size: g.members.length })));
  const rows = order.map((o) => st.input.rows[o.row] ?? { tag: '?', values: [] });
  const info = (g: GroupInfo) => (
    <>
      <div>{g.label === 'all rows' ? sq.allRows : g.label}</div>
      {g.aggregates.map((a, i) => (
        <div key={i}>
          {a.label} = <ValueCell v={a.value} />
        </div>
      ))}
    </>
  );
  const deco = (i: number): RowDeco => {
    const o = order[i];
    if (o === undefined) return {};
    const g = st.groups[o.g];
    const cls = `${BANDS[o.g % BANDS.length] ?? ''} ${o.first && i > 0 ? s.bandEdge : ''}`;
    return o.first && g !== undefined ? { className: cls, extra: info(g), span: o.size } : { className: cls, span: 0 };
  };
  const empty = st.groups.filter((g) => g.members.length === 0);
  return (
    <>
      <p className={s.stageNote}>
        {st.input.rows.length} {sq.rows} → {st.count} {sq.groups}
        {st.keys.length > 0 && (
          <>
            {' '}
            (<code>{st.keys.join(', ')}</code>)
          </>
        )}
      </p>
      <RelTable label={sq.stageGroup} columns={st.input.columns.map((c) => c.name)} rows={rows} showTags deco={deco} extraHeader={sq.group} max={1000} testId="sql-stage-group" />
      {empty.map((g, i) => (
        <p key={i} className={s.stageNote}>
          {info(g)}
        </p>
      ))}
    </>
  );
}

function WhereView({ st }: { st: Extract<Stage, { kind: 'where' }> }) {
  const unknown = st.verdicts.filter((v) => v === null).length;
  const deco = (i: number): RowDeco => {
    const v = st.verdicts[i] ?? null;
    const extra = (
      <>
        {st.parts.length > 0 ? (
          st.parts.map((p, k) => (
            <Fragment key={k}>
              {k > 0 && <span className={s.muted}> {st.joiner} </span>}
              <Mark v={p.values[i] ?? null} />
            </Fragment>
          ))
        ) : (
          <Mark v={v} />
        )}
        {v === 1 ? sq.kept : v === null ? sq.unknown : sq.dropped}
      </>
    );
    return { state: v === 1 ? 'kept' : 'dropped', extra };
  };
  return (
    <>
      <p className={s.stageNote}>
        <code>{st.cond}</code>: {st.count} {sq.kept}, {st.input.rows.length - st.count} {sq.dropped}
        {unknown > 0 && ` (${String(unknown)} ${sq.unknown})`}
      </p>
      {st.parts.length > 0 && (
        <p className={s.legend}>
          {st.parts.map((p, k) => (
            <span key={k}>
              {k + 1}. <code>{p.text}</code>
            </span>
          ))}
        </p>
      )}
      <RelTable label={sq.stageWhere} columns={st.input.columns.map((c) => c.name)} rows={st.input.rows} showTags deco={deco} extraHeader={sq.test} testId="sql-stage-where" />
    </>
  );
}

function JoinView({ st }: { st: Extract<Stage, { kind: 'join' }> }) {
  const unmatched = st.matched.filter((m) => !m).length;
  const deco = (i: number): RowDeco => (st.matched[i] === false ? { state: 'unmatched', extra: sq.noMatchPadded } : { extra: sq.pairsWith });
  return (
    <>
      <p className={s.stageNote}>
        {st.on !== null ? <code>ON {st.on}</code> : <code>{sq.stageCrossJoin}</code>}: {st.count} {sq.rows}
        {st.joinType !== 'inner' && st.joinType !== 'cross' && unmatched > 0 && ` (${String(st.count - unmatched)} ${sq.pairsWith} + ${String(unmatched)} ${sq.noMatch})`}
      </p>
      <RelTable
        label={stageLabel(st)}
        columns={st.out.columns.map((c) => (c.table !== null ? `${c.table}.${c.name}` : c.name))}
        rows={st.out.rows}
        showTags
        deco={deco}
        extraHeader=" "
        split={{ at: st.leftWidth, left: `◀ ${String(st.leftCount)} ${sq.rows}`, right: `${st.alias} · ${String(st.rightCount)} ${sq.rows} ▶` }}
        testId="sql-stage-join"
      />
    </>
  );
}

function CompoundView({ st }: { st: Extract<Stage, { kind: 'compound' }> }) {
  const rightCount = st.input.rows.length - st.leftCount;
  const setOp = st.op === 'INTERSECT' || st.op === 'EXCEPT';
  // A dropped row is a duplicate when an earlier row with the same values was kept.
  const keptKeys = new Set<string>();
  const why = st.input.rows.map((r, i) => {
    const k = JSON.stringify(r.values);
    if (st.kept[i] === true) {
      keptKeys.add(k);
      return null;
    }
    if (setOp && i >= st.leftCount) return sq.comparedOnly;
    if (keptKeys.has(k) || !setOp) return sq.duplicate;
    return st.op === 'INTERSECT' ? sq.notInRight : sq.alsoInRight;
  });
  const deco = (i: number): RowDeco => {
    const side = i < st.leftCount ? `◀ ${sq.leftQuery}` : `${sq.rightQuery} ▶`;
    const w = why[i] ?? null;
    return w === null ? { state: 'kept', extra: side } : { state: 'dropped', extra: `${side}: ${w}` };
  };
  return (
    <>
      <p className={s.stageNote}>
        <code>{st.op}</code>: {st.leftCount} + {rightCount} {sq.rows} → {st.count}
      </p>
      <RelTable label={st.op} columns={st.input.columns.map((c) => c.name)} rows={st.input.rows} deco={deco} extraHeader=" " testId="sql-stage-compound" />
    </>
  );
}

function WriteView({ st, txOpen }: { st: Extract<Stage, { kind: 'write' }>; txOpen: boolean }) {
  const word = st.op === 'insert' ? sq.added : st.op === 'update' ? sq.changed : sq.deleted;
  return (
    <>
      <p className={s.stageNote}>
        <code>{st.table}</code>: {st.count} {st.count === 1 ? sq.row : sq.rows} {word}
      </p>
      {st.noWhere && (
        <p className={s.nudge} role="note" data-testid="sql-nowhere-nudge">
          {sq.noWhereNudge} {txOpen && sq.noWhereUndo}
        </p>
      )}
      <RelTable
        label={stageLabel(st)}
        columns={st.columns}
        rows={st.diff}
        deco={(i) => {
          const d = st.diff[i];
          if (d === undefined) return {};
          return d.status === 'changed' && d.before !== undefined ? { before: d.before } : { state: d.status === 'added' ? 'added' : 'deleted' };
        }}
        testId="sql-stage-write"
      />
    </>
  );
}

export function StageView({ stage, txOpen }: { stage: Stage; txOpen: boolean }) {
  const cols = (r: { columns: readonly { name: string }[] }) => r.columns.map((c) => c.name);
  let body;
  switch (stage.kind) {
    case 'with':
    case 'from':
    case 'select':
      body = <RelTable label={stageLabel(stage)} columns={cols(stage.out)} rows={stage.out.rows} showTags={stage.kind !== 'select'} />;
      break;
    case 'subquery':
      body = (
        <>
          <p className={s.stageNote}>
            <code>{stage.text}</code>
          </p>
          <p className={s.stageNote}>{stage.correlated ? `${sq.ranPerRow} ${String(stage.runs)} ${sq.times}.` : sq.ranOnce}</p>
          <RelTable label={sq.stageSubquery} columns={cols(stage.out)} rows={stage.out.rows} />
        </>
      );
      break;
    case 'join':
      body = <JoinView st={stage} />;
      break;
    case 'where':
      body = <WhereView st={stage} />;
      break;
    case 'group':
      body = <GroupView st={stage} />;
      break;
    case 'having':
      body = (
        <>
          <p className={s.stageNote}>
            <code>{stage.cond}</code>: {stage.count} / {stage.groups.length} {sq.groups} {sq.kept}
          </p>
          <RelTable
            label={sq.stageHaving}
            columns={[sq.group, ...(stage.groups[0]?.aggregates.map((a) => a.label) ?? [])]}
            rows={stage.groups.map((g) => ({ values: [g.label, ...g.aggregates.map((a) => a.value)] }))}
            deco={(i) => ({ state: stage.verdicts[i] === 1 ? 'kept' : 'dropped', extra: <Mark v={stage.verdicts[i] ?? null} /> })}
            extraHeader={sq.test}
          />
        </>
      );
      break;
    case 'distinct':
      body = <RelTable label={sq.stageDistinct} columns={cols(stage.input)} rows={stage.input.rows} deco={(i) => (stage.kept[i] === true ? { state: 'kept' } : { state: 'dropped', extra: sq.duplicate })} extraHeader=" " />;
      break;
    case 'compound':
      body = <CompoundView st={stage} />;
      break;
    case 'order':
      body = (
        <>
          <p className={s.stageNote}>
            <code>ORDER BY {stage.keys.join(', ')}</code>
          </p>
          <RelTable label={sq.stageOrder} columns={cols(stage.out)} rows={stage.out.rows} keyColumns={stage.keyColumns} />
        </>
      );
      break;
    case 'limit':
      body = <RelTable label={sq.stageLimit} columns={cols(stage.input)} rows={stage.input.rows} deco={(i) => (i >= stage.start && i < stage.end ? { state: 'kept', extra: sq.inLimit } : { state: 'dropped', extra: sq.outLimit })} extraHeader=" " />;
      break;
    case 'write':
      body = <WriteView st={stage} txOpen={txOpen} />;
      break;
    case 'tx':
      body = (
        <p className={s.stageNote}>
          {stage.action === 'begin' ? sq.beginNote : stage.action === 'commit' ? sq.commitNote : `${sq.rollbackNote} ${String(stage.restored)} ${sq.restored}.`}
        </p>
      );
      break;
  }
  return (
    <div className={s.stageView} data-testid="sql-stage-view" data-stage={stage.kind}>
      {body}
    </div>
  );
}

