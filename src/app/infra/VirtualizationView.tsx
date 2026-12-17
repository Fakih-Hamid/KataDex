/**
 * Virtualisation view: hosts → guests at the scenario date, the shared datastore
 * on NAS-01, and the management edges (VC-01 → hosts) drawn with a different
 * line style than hosting. SVG with a nested-list fallback.
 */
import { useId } from 'react';
import { t } from '@/content/ui/strings.en';
import { Disclosure } from '../common/Disclosure';
import { GlossaryTerm } from './GlossaryTerm';
import { ObjButton, type LabCtx } from './RackView';
import { RELATION_STYLE, emphasisLabel, isHighlighted } from './model';
import styles from './infra.module.css';

const HOST_W = 230;
const HOST_H = 112;
const HOST_Y = 44;
const GAP = 40;
const VIEW_W = 20 + HOST_W * 2 + GAP + 20; // 540

export function VirtualizationView({ ctx, onGlossary }: { ctx: LabCtx; onGlossary?: (() => void) | undefined }) {
  const uid = useId().replace(/:/g, '');
  const { fixture, inventory } = ctx;
  const hosts = fixture.devices.filter((d) => d.class === 'server');
  const ds = fixture.datastores;
  const dsY = HOST_Y + HOST_H + 50;
  const nasY = dsY + 60;
  const viewH = nasY + 50;

  // Position of each guest chip, for management edges.
  const chipPos = new Map<string, { x: number; y: number; w: number }>();
  const hostX = (i: number): number => 20 + i * (HOST_W + GAP);
  hosts.forEach((h, i) => {
    inventory.guestsOn(h.id).forEach((g, j) => {
      const col = j % 2;
      const row = Math.floor(j / 2);
      chipPos.set(g.id, { x: hostX(i) + 12 + col * 106, y: HOST_Y + 34 + row * 26, w: 98 });
    });
  });

  const list = (
    <ul className={styles.layers}>
      {hosts.map((h) => (
        <li key={h.id} data-emphasis={ctx.emphasisOf(h.id)}>
          <ObjButton id={h.id} ctx={ctx}>
            <span>
              {' '}
              {h.os} · {t.infraManagedBy} {fixture.managementLinks.filter((m) => m.managedId === h.id).map((m) => m.managerId).join(', ') || '—'}
            </span>
          </ObjButton>
          <ul>
            {inventory.guestsOn(h.id).map((g) => {
              const pl = inventory.placementOf(g.id);
              return (
                <li key={g.id}>
                  <ObjButton id={g.id} ctx={ctx} /> <span className={styles.muted}>{g.os}</span> · {pl?.state === 'running' ? t.infraRunning : t.infraStopped} · {t.infraStoredOn} <ObjButton id={pl?.datastoreId ?? ''} ctx={ctx} />
                </li>
              );
            })}
            {inventory.guestsOn(h.id).length === 0 && <li className={styles.muted}>{t.infraNoGuests}</li>}
          </ul>
        </li>
      ))}
      {ds.map((d) => (
        <li key={d.id} data-emphasis={ctx.emphasisOf(d.id)}>
          <ObjButton id={d.id} ctx={ctx}>
            <span>
              {' '}
              {d.protocol} · {d.capacityGb} GB · {t.infraBackedBy}
            </span>
          </ObjButton>{' '}
          <ObjButton id={d.backedBy} ctx={ctx} />
        </li>
      ))}
    </ul>
  );

  const svg = (
    <svg className={styles.diagram} viewBox={`0 0 ${VIEW_W} ${viewH}`} role="group" aria-label={t.infraVirtDiagram}>
      <title>{t.infraVirtDiagram}</title>
      <defs>
        <marker id={`${uid}-arrow`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10 z" fill="var(--amber)" />
        </marker>
      </defs>
      <text x={20} y={HOST_Y - 22} className={styles.diagCaption}>
        {t.infraInventory} <tspan className={styles.mono}>{inventory.inventory.id}</tspan> · {ctx.date}
      </text>
      {/* Hosting edges: host → datastore (solid thin). */}
      {hosts.map((h, i) =>
        ds.map((d) => (
          <line key={`${h.id}-${d.id}`} x1={hostX(i) + HOST_W / 2} y1={HOST_Y + HOST_H} x2={VIEW_W / 2} y2={dsY} stroke={RELATION_STYLE.hosting.colour} strokeWidth={RELATION_STYLE.hosting.width} />
        )),
      )}
      {/* Datastore → storage device (hosting style). */}
      <line x1={VIEW_W / 2} y1={dsY + 34} x2={VIEW_W / 2} y2={nasY} stroke={RELATION_STYLE.hosting.colour} strokeWidth={RELATION_STYLE.hosting.width} />
      <text x={VIEW_W / 2 + 6} y={dsY + 50} className={styles.diagSmall}>
        {t.infraBackedBy}
      </text>
      {/* Management edges: manager chip → managed host (dash-dot, arrow). */}
      {fixture.managementLinks.map((m) => {
        const from = chipPos.get(m.managerId);
        const idx = hosts.findIndex((h) => h.id === m.managedId);
        if (!from || idx < 0) return null;
        const tx = hostX(idx) + HOST_W / 2 + (m.managerId.length % 2 ? 30 : -30);
        const ty = HOST_Y;
        const sx = from.x + from.w / 2;
        const sy = from.y;
        const cy = Math.min(sy, ty) - 36;
        return (
          <g key={`${m.managerId}-${m.managedId}`}>
            <path d={`M ${sx} ${sy} C ${sx} ${cy}, ${tx} ${cy}, ${tx} ${ty}`} fill="none" stroke={RELATION_STYLE.management.colour} strokeWidth={RELATION_STYLE.management.width} strokeDasharray={RELATION_STYLE.management.dash} markerEnd={`url(#${uid}-arrow)`} />
            <text x={(sx + tx) / 2} y={cy + 4} textAnchor="middle" className={styles.diagMgmt}>
              {t.infraManages}
            </text>
          </g>
        );
      })}
      {hosts.map((h, i) => {
        const e = ctx.emphasisOf(h.id);
        const x = hostX(i);
        return (
          <g key={h.id} role="button" tabIndex={0} aria-label={`${h.id}, ${h.os}`} aria-pressed={e === 'selected'} data-highlighted={isHighlighted(e) ? 'true' : 'false'} data-emphasis={e} className={styles.diagNode} onClick={() => ctx.select(h.id)} onKeyDown={(ev) => { if (ev.target === ev.currentTarget && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); ctx.select(h.id); } }}>
            <title>{`${h.id} — ${h.os}`}</title>
            <rect x={x} y={HOST_Y} width={HOST_W} height={HOST_H} rx="6" className={styles.diagBox} />
            <text x={x + 12} y={HOST_Y + 20} className={styles.devId}>
              {h.id}
            </text>
            <text x={x + 70} y={HOST_Y + 20} className={styles.diagSmall}>
              {h.os} · {t.infraKindHost}
            </text>
            {emphasisLabel(e) && (
              <text x={x + HOST_W - 8} y={HOST_Y + 20} textAnchor="end" className={styles.tagText}>
                {emphasisLabel(e)}
              </text>
            )}
            {ctx.nextTargetId === h.id && (
              <text x={x + HOST_W - 8} y={HOST_Y + HOST_H - 8} textAnchor="end" className={styles.nextText}>
                ▸ {t.infraNext}
              </text>
            )}
            {inventory.guestsOn(h.id).map((g) => {
              const p = chipPos.get(g.id);
              if (!p) return null;
              const ge = ctx.emphasisOf(g.id);
              return (
                <g key={g.id} role="button" tabIndex={0} aria-label={`${g.id}, ${g.os}, ${t.infraRunsOn} ${h.id}`} aria-pressed={ge === 'selected'} data-highlighted={isHighlighted(ge) ? 'true' : 'false'} data-emphasis={ge} className={styles.chip} onClick={(ev) => { ev.stopPropagation(); ctx.select(g.id); }} onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); ctx.select(g.id); } }}>
                  <title>{`${g.id} — ${g.os}`}</title>
                  <rect x={p.x} y={p.y} width={p.w} height="20" rx="3" />
                  <text x={p.x + 6} y={p.y + 14}>
                    {g.id}
                  </text>
                  <text x={p.x + p.w - 6} y={p.y + 14} textAnchor="end" className={styles.diagSmall}>
                    {g.os.startsWith('Windows') ? 'Win' : g.os.startsWith('Ubuntu') ? 'Ubuntu' : 'VCSA'}
                  </text>
                  {ctx.nextTargetId === g.id && (
                    <text x={p.x + p.w / 2} y={p.y - 3} textAnchor="middle" className={styles.nextText}>
                      ▸ {t.infraNext}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        );
      })}
      {ds.map((d) => {
        const e = ctx.emphasisOf(d.id);
        return (
          <g key={d.id} role="button" tabIndex={0} aria-label={`${d.id}, ${t.infraKindDatastore}, ${t.infraBackedBy} ${d.backedBy}`} aria-pressed={e === 'selected'} data-highlighted={isHighlighted(e) ? 'true' : 'false'} data-emphasis={e} className={styles.diagNode} onClick={() => ctx.select(d.id)} onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ctx.select(d.id); } }}>
            <title>{`${d.id} — ${d.protocol}, ${d.capacityGb} GB`}</title>
            <rect x={VIEW_W / 2 - 80} y={dsY} width="160" height="34" rx="6" className={styles.diagBox} />
            <text x={VIEW_W / 2 - 68} y={dsY + 21} className={styles.devId}>
              {d.id}
            </text>
            <text x={VIEW_W / 2 + 68} y={dsY + 21} textAnchor="end" className={styles.diagSmall}>
              {d.protocol} · {d.capacityGb} GB
            </text>
          </g>
        );
      })}
      {ds.map((d) => {
        const nas = fixture.devices.find((x) => x.id === d.backedBy);
        if (!nas) return null;
        const e = ctx.emphasisOf(nas.id);
        return (
          <g key={nas.id} role="button" tabIndex={0} aria-label={`${nas.id}, ${t.infraClassStorage}`} aria-pressed={e === 'selected'} data-highlighted={isHighlighted(e) ? 'true' : 'false'} data-emphasis={e} className={styles.diagNode} onClick={() => ctx.select(nas.id)} onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ctx.select(nas.id); } }}>
            <title>{`${nas.id} — ${nas.model}`}</title>
            <rect x={VIEW_W / 2 - 80} y={nasY} width="160" height="34" rx="6" className={styles.diagBox} />
            <text x={VIEW_W / 2 - 68} y={nasY + 21} className={styles.devId}>
              {nas.id}
            </text>
            <text x={VIEW_W / 2 + 68} y={nasY + 21} textAnchor="end" className={styles.diagSmall}>
              {t.infraClassStorage}
            </text>
          </g>
        );
      })}
    </svg>
  );

  return (
    <div className={styles.view}>
      <p className={styles.muted}>{t.infraVirtIntro}</p>
      {ctx.narrow ? (
        <>
          {list}
          <Disclosure summary={t.infraShowDrawing}>{svg}</Disclosure>
        </>
      ) : (
        <>
          {svg}
          <Disclosure summary={t.infraShowAsList}>{list}</Disclosure>
        </>
      )}
      <Disclosure summary={t.infraLegend}>
        <dl className={styles.legend} aria-label={t.infraLegend}>
          <div>
            <dt>
              <LineSample kind="hosting" /> {t.infraRelHosting}
            </dt>
            <dd>{t.infraLegendHosting}</dd>
          </div>
          <div>
            <dt>
              <LineSample kind="management" /> {t.infraRelManagement}
            </dt>
            <dd>{t.infraLegendManagement}</dd>
          </div>
        </dl>
      </Disclosure>
      <Disclosure summary={t.infraWhyNotHypervisor} onOpen={onGlossary}>
        <p>
          {t.infraWhyNotHypervisorText}{' '}
          <GlossaryTerm id="esxi" onSelect={ctx.select} onOpen={onGlossary} /> · <GlossaryTerm id="vcenter" onSelect={ctx.select} onOpen={onGlossary} /> · <GlossaryTerm id="hypervisor" onSelect={ctx.select} onOpen={onGlossary} />
        </p>
      </Disclosure>
    </div>
  );
}

export function LineSample({ kind }: { kind: keyof typeof RELATION_STYLE }) {
  const s = RELATION_STYLE[kind];
  return (
    <svg width="36" height="10" aria-hidden="true" className={styles.lineSample}>
      <line x1="1" y1="5" x2="35" y2="5" stroke={s.colour} strokeWidth={s.width} strokeDasharray={s.dash || undefined} />
    </svg>
  );
}
