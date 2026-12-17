/**
 * Frames | Objects, Python-Tutor style. Frames list names; a name holding a list, tuple, dict or function points
 * to an object box by its #id tag, so two names sharing one object show the same tag and the object lists both
 * names ("shared"). Lists are rows of indexed cells, tuples the same with dashed cells, dicts key/value tables;
 * an instance is a table of its attributes headed by its class, a class lists its methods and class attributes.
 * What changed since the previous step is marked (flash, or a static mark under prefers-reduced-motion).
 */
import { useState } from 'react';
import type { AttrSnap, FrameSnap, HeapSnap, TraceStep, ValueSnap } from '@/engine/python';
import { tp } from '@/content/ui/strings.python';
import s from './Python.module.css';

const key = (v: ValueSnap | undefined) => (v === undefined ? '' : v.k === 'ref' ? `#${String(v.id)}` : `${v.k}:${v.text}`);

function heapKey(h: HeapSnap | undefined): string {
  if (h === undefined) return '';
  switch (h.type) {
    case 'list':
    case 'tuple':
      return h.items.map(key).join(',');
    case 'dict':
      return h.entries.map((e) => `${key(e.key)}=${key(e.value)}`).join(',');
    case 'range':
      return h.text;
    case 'function':
      return h.signature;
    case 'class':
      return `${h.methods.join(',')}|${h.attrs.map((a) => `${a.name}=${key(a.value)}`).join(',')}`;
    case 'instance':
      return h.attrs.map((a) => `${a.name}=${key(a.value)}`).join(',');
  }
}

/** The type shown in an object's header: the class name for an instance, `Counter` / `deque` for collections. */
function heapTypeLabel(h: HeapSnap): string {
  if (h.type === 'instance') return h.cls;
  if ((h.type === 'list' || h.type === 'dict') && h.kind !== undefined) return h.kind;
  return h.type;
}

function AttrTable({ attrs, before, isNew, hot, onHot }: { attrs: readonly AttrSnap[]; before: readonly AttrSnap[]; isNew: boolean; hot: number | null; onHot: (id: number | null) => void }) {
  return (
    <table className={s.dict}>
      <tbody>
        {attrs.map((a) => {
          const was = before.find((b) => b.name === a.name);
          return (
            <tr key={a.name} data-changed={(!isNew && key(was?.value) !== key(a.value)) || undefined}>
              <td>{a.name}</td>
              <td>
                <Val v={a.value} hot={hot} onHot={onHot} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Val({ v, hot, onHot }: { v: ValueSnap; hot: number | null; onHot: (id: number | null) => void }) {
  if (v.k === 'ref') {
    return (
      <span
        className={s.ref}
        data-hot={hot === v.id || undefined}
        tabIndex={0}
        onMouseEnter={() => onHot(v.id)}
        onMouseLeave={() => onHot(null)}
        onFocus={() => onHot(v.id)}
        onBlur={() => onHot(null)}
        aria-label={tp.refTo(v.id)}
        data-testid="py-ref"
      >
        #{v.id}
      </span>
    );
  }
  return (
    <span className={s.prim} data-type={v.k === 'prim' ? v.type : 'other'}>
      {v.text}
    </span>
  );
}

function FrameBox({ f, prev, top, hot, onHot }: { f: FrameSnap; prev: FrameSnap | undefined; top: boolean; hot: number | null; onHot: (id: number | null) => void }) {
  const title = f.name === '<module>' ? tp.globalFrame : f.classBody ? `class ${f.name}` : `${f.name}()`;
  return (
    <section className={s.frame} data-top={top || undefined} aria-label={title} data-testid="py-frame">
      <h4 className={s.frameName}>{title}</h4>
      {f.vars.length === 0 && f.ret === undefined ? (
        <p className={`${s.none} ${s.vars}`}>{tp.noNames}</p>
      ) : (
        <dl className={s.vars}>
          {f.vars.map((v) => {
            const was = prev?.vars.find((x) => x.name === v.name)?.value;
            const changed = prev !== undefined && key(was) !== key(v.value);
            return (
              <div key={v.name} className={s.pair}>
                <dt data-changed={changed || undefined}>{v.name}</dt>
                <dd data-changed={changed || undefined}>
                  <Val v={v.value} hot={hot} onHot={onHot} />
                  {changed && <span className="visually-hidden"> ({tp.changed})</span>}
                </dd>
              </div>
            );
          })}
          {f.ret !== undefined && (
            <>
              <dt>{tp.returnValue}</dt>
              <dd>
                <Val v={f.ret} hot={hot} onHot={onHot} />
              </dd>
            </>
          )}
        </dl>
      )}
    </section>
  );
}

function ObjectBox({ h, prev, names, hot, onHot }: { h: HeapSnap; prev: HeapSnap | undefined; names: readonly string[]; hot: number | null; onHot: (id: number | null) => void }) {
  const isNew = prev === undefined;
  const changedWhole = !isNew && heapKey(prev) !== heapKey(h);
  const shared = names.length > 1;
  const body = (() => {
    switch (h.type) {
      case 'list':
      case 'tuple': {
        if (h.items.length === 0) return <span className={s.emptyCells}>{h.type === 'list' ? '[ ]' : '( )'} {tp.empty}</span>;
        const before = prev !== undefined && (prev.type === 'list' || prev.type === 'tuple') ? prev.items : [];
        return (
          <ol className={s.cells} aria-label={h.type}>
            {h.items.map((v, i) => (
              <li key={i} className={s.cell} data-changed={(!isNew && key(before[i]) !== key(v)) || undefined}>
                <span className={s.cellIdx}>{i}</span>
                <span className={s.cellVal}>
                  <Val v={v} hot={hot} onHot={onHot} />
                </span>
              </li>
            ))}
          </ol>
        );
      }
      case 'dict': {
        if (h.entries.length === 0) return <span className={s.emptyCells}>{'{ }'} {tp.empty}</span>;
        const before = prev !== undefined && prev.type === 'dict' ? prev.entries : [];
        return (
          <table className={s.dict}>
            <tbody>
              {h.entries.map((e) => {
                const was = before.find((b) => key(b.key) === key(e.key));
                return (
                  <tr key={key(e.key)} data-changed={(!isNew && key(was?.value) !== key(e.value)) || undefined}>
                    <td>
                      <Val v={e.key} hot={hot} onHot={onHot} />
                    </td>
                    <td>
                      <Val v={e.value} hot={hot} onHot={onHot} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        );
      }
      case 'range':
        return <span className={s.fn}>{h.text}</span>;
      case 'function':
        return <span className={s.fn}>def {h.signature}</span>;
      case 'class':
        return (
          <>
            <span className={s.fn}>
              class {h.name}
              {h.base !== null && `(${h.base})`}
            </span>
            {h.methods.length > 0 && <span className={s.fn}> {h.methods.map((m) => `${m}()`).join(' ')}</span>}
            {h.attrs.length > 0 && <AttrTable attrs={h.attrs} before={prev?.type === 'class' ? prev.attrs : []} isNew={isNew} hot={hot} onHot={onHot} />}
          </>
        );
      case 'instance':
        if (h.attrs.length === 0) return <span className={s.emptyCells}>{tp.noAttributes}</span>;
        return <AttrTable attrs={h.attrs} before={prev?.type === 'instance' ? prev.attrs : []} isNew={isNew} hot={hot} onHot={onHot} />;
    }
  })();
  return (
    <section
      className={s.obj}
      data-type={h.type}
      data-hot={hot === h.id || undefined}
      data-changed={(changedWhole && (h.type === 'range' || h.type === 'function')) || undefined}
      aria-label={tp.objectLabel(h.id, heapTypeLabel(h))}
      data-testid="py-object"
      data-object-type={h.type}
      onMouseEnter={() => onHot(h.id)}
      onMouseLeave={() => onHot(null)}
    >
      <header className={s.objHead}>
        <span className={s.objId}>#{h.id}</span>
        <span className={s.objType}>{heapTypeLabel(h)}</span>
        {names.length > 0 && (
          <span className={s.objNames} data-shared={shared || undefined}>
            ← {names.join(', ')}
            {shared && <span className={s.sharedTag}>{tp.shared}</span>}
          </span>
        )}
      </header>
      <div className={s.objBody}>{body}</div>
    </section>
  );
}

export function MemoryView({ step, prev }: { step: TraceStep; prev: TraceStep | null }) {
  const [hot, setHot] = useState<number | null>(null);
  // Which names point at each object (frame-qualified when not global).
  const names = new Map<number, string[]>();
  step.frames.forEach((f, fi) => {
    for (const v of f.vars) {
      if (v.value.k !== 'ref') continue;
      const label = fi === 0 ? v.name : `${f.name}.${v.name}`;
      const list = names.get(v.value.id) ?? [];
      list.push(label);
      names.set(v.value.id, list);
    }
  });
  const prevHeap = new Map((prev?.heap ?? []).map((h) => [h.id, h]));
  return (
    <div className={s.memory} data-testid="py-memory">
      <div className={s.memCol}>
        <h3 className={s.memTitle}>{tp.frames}</h3>
        {step.frames.map((f, i) => (
          <FrameBox key={`${String(i)}-${f.name}`} f={f} prev={prev?.frames[i]?.name === f.name ? prev.frames[i] : undefined} top={i === step.frames.length - 1} hot={hot} onHot={setHot} />
        ))}
      </div>
      <div className={s.memCol}>
        <h3 className={s.memTitle}>{tp.objects}</h3>
        {step.heap.length === 0 ? (
          <p className={s.none}>{tp.noObjects}</p>
        ) : (
          <div className={s.objects}>
            {step.heap.map((h) => (
              <ObjectBox key={h.id} h={h} prev={prev === null ? h : prevHeap.get(h.id)} names={names.get(h.id) ?? []} hot={hot} onHot={setHot} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
