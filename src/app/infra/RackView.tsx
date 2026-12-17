/**
 * Rack view: an original SVG front/rear elevation of the 12U rack plus a table
 * fallback with the same selection. Every drawn claim comes from the fixture;
 * a missing cabling label is flagged, never guessed.
 */
import { useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { DateOnly } from '@/engine/shared/types';
import type { Device, Fixture, InventoryView, Port } from '@/engine/infra';
import { t } from '@/content/ui/strings.en';
import { Button } from '../common/Button';
import { Disclosure } from '../common/Disclosure';
import { deviceClassLabel, emphasisLabel, heightOf, isHighlighted, unitRange, type Emphasis } from './model';
import styles from './infra.module.css';

export interface LabCtx {
  fixture: Fixture;
  date: DateOnly;
  inventory: InventoryView;
  selectedId: string | null;
  emphasisOf: (id: string) => Emphasis;
  select: (id: string) => void;
  nextTargetId: string | null;
  narrow: boolean;
}

// Geometry (SVG user units). One rack unit is U_H tall; unit u sits at yTop(u).
const U_H = 24;
const TOP = 18;
const RAIL_W = 28;
const FRAME_X = 32;
const BODY_X = FRAME_X + RAIL_W; // 60
const BODY_W = 264;
const FRAME_W = BODY_W + 2 * RAIL_W; // 320
const RIGHT_RAIL_X = BODY_X + BODY_W; // 324
const GUTTER_RIGHT = FRAME_X + FRAME_W + 4; // 356
const GUTTER_LEFT = FRAME_X - 4; // 28
const WS_X = BODY_X; // the workstation sits below the rack, outside the frame
const WS_W = 120;
const WS_H = 44;
const VIEW_W = FRAME_X + FRAME_W + 36; // 388: room for the right cable gutter

function yTop(unit: number, rackUnits: number): number {
  return TOP + (rackUnits - unit) * U_H;
}

function wsY(rackUnits: number, index: number): number {
  return TOP + rackUnits * U_H + 30 + index * (WS_H + 20);
}

interface Cable {
  key: string;
  kind: 'network' | 'power';
  a: Port;
  b: Port;
}

/** Each documented cable once (both ends record it). */
function cablesOf(fixture: Fixture): readonly Cable[] {
  const seen = new Set<string>();
  const out: Cable[] = [];
  const byKey = new Map(fixture.ports.map((p) => [`${p.deviceId}/${p.port}`, p] as const));
  for (const p of fixture.ports) {
    if (!p.linkTo) continue;
    const far = byKey.get(`${p.linkTo.deviceId}/${p.linkTo.port}`);
    if (!far) continue;
    const ends = [`${p.deviceId}/${p.port}`, `${far.deviceId}/${far.port}`].sort();
    const key = ends.join('↔');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, kind: p.kind, a: p, b: far });
  }
  return out;
}

function portsOf(fixture: Fixture, deviceId: string, kinds: readonly ('network' | 'power')[]): readonly Port[] {
  return fixture.ports.filter((p) => p.deviceId === deviceId && kinds.includes(p.kind));
}

export function cableLabel(c: Cable): string {
  return `${c.a.deviceId} ${c.a.port} ↔ ${c.b.deviceId} ${c.b.port}`;
}

export function RackView({ ctx, filtersActive }: { ctx: LabCtx; filtersActive: boolean }) {
  const [side, setSide] = useState<'front' | 'rear'>('front');
  const [showNetwork, setShowNetwork] = useState(true);
  const [showPower, setShowPower] = useState(true);
  const [showList, setShowList] = useState(false);
  const [traced, setTraced] = useState<string | null>(null);
  const cables = useMemo(() => cablesOf(ctx.fixture), [ctx.fixture]);
  const listMode = ctx.narrow || showList;

  const controls = (
    <div className={styles.toolbar} role="group" aria-label={t.infraRackControls}>
      <div className={styles.segmented} role="radiogroup" aria-label={t.infraRackSide}>
        {(['front', 'rear'] as const).map((s) => (
          <button key={s} type="button" role="radio" aria-checked={side === s} className={styles.segment} onClick={() => setSide(s)}>
            {s === 'front' ? t.infraFrontView : t.infraRearView}
          </button>
        ))}
      </div>
      {side === 'rear' && (
        <span className={styles.checks}>
          <label>
            <input type="checkbox" checked={showNetwork} onChange={(e) => setShowNetwork(e.target.checked)} /> {t.infraCablesNetwork}
          </label>
          <label>
            <input type="checkbox" checked={showPower} onChange={(e) => setShowPower(e.target.checked)} /> {t.infraCablesPower}
          </label>
        </span>
      )}
      {!ctx.narrow && (
        <Button variant="ghost" aria-pressed={showList} onClick={() => setShowList((v) => !v)}>
          {showList ? t.infraShowAsDrawing : t.infraShowAsList}
        </Button>
      )}
    </div>
  );

  const kinds: ('network' | 'power')[] = [];
  if (showNetwork) kinds.push('network');
  if (showPower) kinds.push('power');
  const visibleCables = side === 'rear' ? cables.filter((c) => kinds.includes(c.kind)) : [];

  const drawing = <RackSvg ctx={ctx} side={side} kinds={kinds} cables={visibleCables} traced={traced} onTrace={setTraced} filtersActive={filtersActive} />;
  const list = side === 'front' ? <RackTable ctx={ctx} /> : <CableTable ctx={ctx} cables={visibleCables} traced={traced} onTrace={setTraced} />;

  return (
    <div className={styles.view}>
      {controls}
      <p className={styles.muted}>{t.infraRackIntro}</p>
      {listMode ? (
        <>
          {list}
          {ctx.narrow && <Disclosure summary={t.infraShowDrawing}>{drawing}</Disclosure>}
        </>
      ) : (
        drawing
      )}
      {side === 'rear' && <RearNotes ctx={ctx} traced={traced} cables={cables} />}
      <Disclosure summary={t.infraLegend}>
        <RackLegend ctx={ctx} side={side} />
      </Disclosure>
    </div>
  );
}

// ---------------------------------------------------------------------------
// SVG

function RackSvg({
  ctx,
  side,
  kinds,
  cables,
  traced,
  onTrace,
  filtersActive,
}: {
  ctx: LabCtx;
  side: 'front' | 'rear';
  kinds: readonly ('network' | 'power')[];
  cables: readonly Cable[];
  traced: string | null;
  onTrace: (key: string | null) => void;
  filtersActive: boolean;
}) {
  const uid = useId().replace(/:/g, '');
  const { fixture } = ctx;
  const units = fixture.rackUnits;
  const outsideCount = fixture.devices.filter((d) => d.units === null).length;
  const viewH = outsideCount > 0 ? wsY(units, outsideCount - 1) + WS_H + 10 : TOP + units * U_H + 16;
  const racked = fixture.devices.filter((d) => d.units !== null);
  const outside = fixture.devices.filter((d) => d.units === null);
  const occupied = new Set<number>();
  for (const d of racked) if (d.units) for (let u = d.units[1]; u <= d.units[0]; u += 1) occupied.add(u);
  const blanks = Array.from({ length: units }, (_, i) => i + 1).filter((u) => !occupied.has(u));

  // Stub positions for the rear view, by "device/port".
  const stubAt = new Map<string, { x: number; y: number; edgeY: number }>();
  const placeStubs = (d: Device, x0: number, y0: number, h: number): void => {
    const ports = portsOf(fixture, d.id, kinds);
    ports.forEach((p, i) => {
      stubAt.set(`${p.deviceId}/${p.port}`, { x: x0 + 64 + i * 21 + 3, y: y0 + h - 7, edgeY: y0 + h - 1 });
    });
  };
  if (side === 'rear') {
    for (const d of racked) if (d.units) placeStubs(d, BODY_X, yTop(d.units[0], units), heightOf(d) * U_H);
    outside.forEach((d, i) => placeStubs(d, WS_X, wsY(units, i), WS_H));
  }

  const selectedCables = new Set<string>();
  for (const c of cables) {
    if (traced === c.key || c.a.deviceId === ctx.selectedId || c.b.deviceId === ctx.selectedId) selectedCables.add(c.key);
  }
  const anyFocus = traced !== null || ctx.selectedId !== null;

  return (
    <svg
      className={styles.rackSvg}
      viewBox={`0 0 ${VIEW_W} ${viewH}`}
      role="group"
      aria-label={side === 'front' ? t.infraRackSvgFront : t.infraRackSvgRear}
      data-side={side}
    >
      <title>{side === 'front' ? t.infraRackSvgFront : t.infraRackSvgRear}</title>
      <defs>
        <linearGradient id={`${uid}-rail`} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#1b2238" />
          <stop offset="0.5" stopColor="#2a3452" />
          <stop offset="1" stopColor="#161c2f" />
        </linearGradient>
        <linearGradient id={`${uid}-plate`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#2a3350" />
          <stop offset="1" stopColor="#1a2238" />
        </linearGradient>
        <linearGradient id={`${uid}-plate-rear`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#1f2740" />
          <stop offset="1" stopColor="#141a2c" />
        </linearGradient>
        <pattern id={`${uid}-slots`} width="6" height="4" patternUnits="userSpaceOnUse">
          <rect width="6" height="4" fill="#0c1020" />
          <rect y="1.5" width="6" height="1" fill="#3a4568" />
        </pattern>
        <pattern id={`${uid}-mesh`} width="5" height="5" patternUnits="userSpaceOnUse">
          <rect width="5" height="5" fill="#0c1020" />
          <path d="M0 5 L5 0 M-1 1 L1 -1 M4 6 L6 4" stroke="#3a4568" strokeWidth="0.8" />
        </pattern>
        <pattern id={`${uid}-grille`} width="4" height="6" patternUnits="userSpaceOnUse">
          <rect width="4" height="6" fill="#0c1020" />
          <rect x="1.5" width="1" height="6" fill="#3a4568" />
        </pattern>
        <pattern id={`${uid}-blank`} width="8" height="8" patternUnits="userSpaceOnUse">
          <rect width="8" height="8" fill="#0b0f1d" />
          <path d="M0 8 L8 0" stroke="#273050" strokeWidth="1" />
        </pattern>
        <filter id={`${uid}-led`} x="-100%" y="-100%" width="300%" height="300%">
          <feGaussianBlur stdDeviation="1.2" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* Frame and rails */}
      <rect x={FRAME_X - 6} y={TOP - 12} width={FRAME_W + 12} height={units * U_H + 24} rx="6" fill="#0a0e1b" stroke="#2b3760" />
      <rect x={FRAME_X} y={TOP - 6} width={RAIL_W} height={units * U_H + 12} fill={`url(#${uid}-rail)`} />
      <rect x={RIGHT_RAIL_X} y={TOP - 6} width={RAIL_W} height={units * U_H + 12} fill={`url(#${uid}-rail)`} />
      <rect x={BODY_X} y={TOP - 6} width={BODY_W} height={units * U_H + 12} fill="#060912" />
      {Array.from({ length: units }, (_, i) => i + 1).map((u) => {
        const y = yTop(u, units);
        const label = `U${String(u).padStart(2, '0')}`;
        return (
          <g key={u} aria-hidden="true">
            <text x={FRAME_X + RAIL_W / 2} y={y + U_H / 2 + 3} textAnchor="middle" className={styles.unitNo}>
              {label}
            </text>
            <text x={RIGHT_RAIL_X + RAIL_W / 2} y={y + U_H / 2 + 3} textAnchor="middle" className={styles.unitNo}>
              {label}
            </text>
            <circle cx={FRAME_X + 5} cy={y + 5} r="1.6" fill="#0a0e1b" />
            <circle cx={FRAME_X + 5} cy={y + U_H - 5} r="1.6" fill="#0a0e1b" />
            <circle cx={RIGHT_RAIL_X + RAIL_W - 5} cy={y + 5} r="1.6" fill="#0a0e1b" />
            <circle cx={RIGHT_RAIL_X + RAIL_W - 5} cy={y + U_H - 5} r="1.6" fill="#0a0e1b" />
          </g>
        );
      })}

      {/* Reserved units */}
      {blanks.map((u) => {
        const y = yTop(u, units);
        return (
          <g key={`blank-${u}`} role="img" aria-label={`U${String(u).padStart(2, '0')}: ${t.infraReserved}`}>
            <title>{`U${String(u).padStart(2, '0')} — ${t.infraReserved}`}</title>
            <rect x={BODY_X + 2} y={y + 2} width={BODY_W - 4} height={U_H - 4} fill={`url(#${uid}-blank)`} stroke="#273050" strokeDasharray="3 2" />
            <text x={BODY_X + BODY_W / 2} y={y + U_H / 2 + 3} textAnchor="middle" className={styles.blankText}>
              {t.infraReserved}
            </text>
          </g>
        );
      })}

      {/* Devices */}
      {racked.map((d) =>
        d.units ? (
          <DeviceGlyph key={d.id} d={d} x={BODY_X} y={yTop(d.units[0], units)} w={BODY_W} h={heightOf(d) * U_H} ctx={ctx} side={side} uid={uid} kinds={kinds} filtersActive={filtersActive} />
        ) : null,
      )}
      {outside.map((d, i) => (
        <g key={d.id}>
          <text x={WS_X} y={wsY(units, i) - 7} className={styles.outsideText}>
            {t.infraOutsideRack}
          </text>
          <DeviceGlyph d={d} x={WS_X} y={wsY(units, i)} w={WS_W} h={WS_H} ctx={ctx} side={side} uid={uid} kinds={kinds} filtersActive={filtersActive} compact />
        </g>
      ))}

      {/* Cables (rear) */}
      {side === 'rear' && (
        <g className={styles.cables}>
          {cables.map((c, i) => {
            const a = stubAt.get(`${c.a.deviceId}/${c.a.port}`);
            const b = stubAt.get(`${c.b.deviceId}/${c.b.port}`);
            if (!a || !b) return null;
            const laneIdx = cables.filter((x, j) => j < i && x.kind === c.kind).length;
            const gx = c.kind === 'power' ? GUTTER_LEFT - laneIdx * 4 : GUTTER_RIGHT + laneIdx * 3;
            const dPath = `M ${a.x} ${a.y} V ${a.edgeY + 2} H ${gx} V ${b.edgeY + 2} H ${b.x} V ${b.y}`;
            const hi = selectedCables.has(c.key);
            const label = `${c.kind === 'power' ? t.infraCablesPower : t.infraCablesNetwork}: ${cableLabel(c)}`;
            return (
              <path
                key={c.key}
                d={dPath}
                className={`${styles.cable} ${c.kind === 'power' ? styles.cablePower : styles.cableNet} ${hi ? styles.cableHi : anyFocus ? styles.cableDim : ''}`}
                role="button"
                tabIndex={0}
                aria-label={label}
                aria-pressed={traced === c.key}
                onClick={() => onTrace(traced === c.key ? null : c.key)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onTrace(traced === c.key ? null : c.key);
                  }
                }}
              >
                <title>{label}</title>
              </path>
            );
          })}
        </g>
      )}
    </svg>
  );
}

function DeviceGlyph({
  d,
  x,
  y,
  w,
  h,
  ctx,
  side,
  uid,
  kinds,
  filtersActive,
  compact = false,
}: {
  d: Device;
  x: number;
  y: number;
  w: number;
  h: number;
  ctx: LabCtx;
  side: 'front' | 'rear';
  uid: string;
  kinds: readonly ('network' | 'power')[];
  filtersActive: boolean;
  compact?: boolean;
}) {
  const emph = ctx.emphasisOf(d.id);
  const tag = emphasisLabel(emph);
  const guests = d.class === 'server' ? ctx.inventory.guestsOn(d.id) : [];
  const datastores = d.class === 'storage' ? ctx.fixture.datastores.filter((ds) => ds.backedBy === d.id) : [];
  const label = `${d.id}, ${deviceClassLabel(d.class)}, ${unitRange(d)}${d.units ? `, ${heightOf(d)}U` : ''}${guests.length ? `, ${t.infraHosts} ${guests.map((g) => g.id).join(', ')}` : ''}`;
  const onKey = (e: KeyboardEvent<SVGGElement>): void => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      ctx.select(d.id);
    }
  };
  const fp = d.faceplate;
  const isNext = ctx.nextTargetId === d.id;
  const children: ReactNode[] = [];

  if (side === 'front' && !compact) {
    // Front ports (patch panel, switch, gateway): two rows of small sockets.
    if (fp.frontPorts > 0) {
      const perRow = Math.min(12, fp.frontPorts);
      for (let i = 0; i < fp.frontPorts; i += 1) {
        const row = Math.floor(i / perRow);
        const col = i % perRow;
        children.push(<rect key={`p${i}`} x={x + 70 + col * 7} y={y + 4 + row * 8} width="5" height="6" rx="0.6" fill="#05070d" stroke="#3a4568" strokeWidth="0.6" />);
      }
    }
    // Drive bays.
    if (fp.bays > 0) {
      const perRow = fp.bays > 8 ? 6 : 8;
      const bw = fp.bays > 8 ? 16 : 11;
      for (let i = 0; i < fp.bays; i += 1) {
        const row = Math.floor(i / perRow);
        const col = i % perRow;
        const bx = x + 96 + col * (bw + 2);
        const by = y + 8 + row * 12;
        children.push(
          <g key={`b${i}`}>
            <rect x={bx} y={by} width={bw} height="8" rx="1" fill="#0b0f1d" stroke="#3a4568" strokeWidth="0.6" />
            <rect x={bx + 1.5} y={by + 5} width={bw - 3} height="1" fill="#273050" />
          </g>,
        );
      }
    }
    // Vents as a patterned strip.
    if (fp.vents !== 'none') {
      children.push(<rect key="vent" x={x + w - 28} y={y + 5} width="22" height={h - 10} rx="1" fill={`url(#${uid}-${fp.vents})`} stroke="#273050" strokeWidth="0.6" />);
    }
    // Status LEDs: small glowing dots; the legend below explains them. No state is claimed.
    const ledY = h > U_H ? y + h - 10 : y + 19;
    const ledX0 = fp.frontPorts > 0 ? x + 160 : x + 96;
    const step = fp.leds > 12 ? 2.8 : 5;
    for (let i = 0; i < fp.leds; i += 1) {
      children.push(<circle key={`l${i}`} cx={ledX0 + i * step} cy={ledY} r={fp.leds > 12 ? 1 : 1.5} className={i % 7 === 3 ? styles.ledAmber : styles.ledGreen} filter={`url(#${uid}-led)`} />);
    }
  }

  if (side === 'front' && compact) {
    // Workstation: one bay, one LED, a slot vent.
    children.push(<rect key="wb" x={x + w - 40} y={y + 8} width="14" height="8" rx="1" fill="#0b0f1d" stroke="#3a4568" strokeWidth="0.6" />);
    children.push(<circle key="wl" cx={x + w - 33} cy={y + h - 10} r="1.5" className={styles.ledGreen} filter={`url(#${uid}-led)`} />);
    if (fp.vents !== 'none') children.push(<rect key="wv" x={x + w - 20} y={y + 6} width="14" height={h - 12} rx="1" fill={`url(#${uid}-${fp.vents})`} stroke="#273050" strokeWidth="0.6" />);
  }

  if (side === 'rear') {
    const ports = portsOf(ctx.fixture, d.id, kinds);
    ports.forEach((p, i) => {
      const sx = x + 64 + i * 21;
      const missing = p.linkTo !== undefined && p.label === undefined;
      const undocumented = p.linkTo === undefined;
      children.push(
        <g key={`s${p.port}`} aria-hidden="true">
          <text x={sx + 3} y={y + h - 13} textAnchor="middle" className={styles.stubText}>
            {p.port}
          </text>
          <rect x={sx} y={y + h - 10} width="6" height="6" rx="0.8" fill={undocumented ? 'none' : p.kind === 'power' ? '#fbbf24' : '#7dd3fc'} stroke={p.kind === 'power' ? '#fbbf24' : '#7dd3fc'} strokeWidth="0.8" strokeDasharray={undocumented ? '1.5 1' : undefined} />
          {missing && (
            <text x={sx + 8} y={y + h - 4} className={styles.flagText}>
              ⚑ {t.infraLabelMissing}
            </text>
          )}
          {undocumented && (
            <text x={sx + 8} y={y + h - 4} className={styles.flagText}>
              ?
            </text>
          )}
        </g>,
      );
    });
    if (fp.psuCount > 0) {
      children.push(
        <text key="psu" x={x + w - 6} y={y + 10} textAnchor="end" className={styles.smallText}>
          {fp.psuCount === 1 ? t.infraPsuSingle : `${fp.psuCount} PSU`}
        </text>,
      );
    }
  }

  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={emph === 'selected'}
      data-highlighted={isHighlighted(emph) ? 'true' : 'false'}
      data-emphasis={emph}
      data-device={d.id}
      className={`${styles.dev} ${filtersActive && emph === 'dim' ? styles.devFiltered : ''}`}
      onClick={(e) => {
        if (e.target === e.currentTarget || !(e.target as Element).closest('[data-guest]')) ctx.select(d.id);
      }}
      onKeyDown={onKey}
    >
      <title>{label}</title>
      <rect x={x + 2} y={y + 2} width={w - 4} height={h - 4} rx="2" fill={`url(#${uid}-plate${side === 'rear' ? '-rear' : ''})`} className={styles.plate} />
      <rect x={x + 2} y={y + 2} width={w - 4} height="1" fill="rgba(255,255,255,0.08)" />
      <text x={x + 8} y={y + 15} className={styles.devId}>
        {d.id}
      </text>
      {h > U_H && !compact && (
        <text x={x + 8} y={y + 26} className={styles.smallText}>
          {d.model}
        </text>
      )}
      {compact && (
        <text x={x + 8} y={y + 26} className={styles.smallText}>
          {deviceClassLabel(d.class)}
        </text>
      )}
      {side === 'rear' && h === U_H && (
        <text x={x + 36} y={y + 15} className={styles.smallText}>
          {t.infraRear}
        </text>
      )}
      {children}
      {/* Guests at the scenario date, as selectable chips inside the host faceplate. */}
      {side === 'front' &&
        guests.map((g, i) => {
          const gw = g.id.length * 6 + 8;
          const gx = x + 8 + guests.slice(0, i).reduce((acc, p) => acc + p.id.length * 6 + 12, 0);
          const ge = ctx.emphasisOf(g.id);
          return (
            <g
              key={g.id}
              role="button"
              tabIndex={0}
              data-guest={g.id}
              aria-label={`${g.id}, ${t.infraKindGuest}, ${t.infraRunsOn} ${d.id}`}
              aria-pressed={ge === 'selected'}
              data-highlighted={isHighlighted(ge) ? 'true' : 'false'}
              data-emphasis={ge}
              className={styles.chip}
              onClick={(e) => {
                e.stopPropagation();
                ctx.select(g.id);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  ctx.select(g.id);
                }
              }}
            >
              <title>{`${g.id} — ${g.os}`}</title>
              <rect x={gx} y={y + h - 17} width={gw} height="12" rx="2" />
              <text x={gx + 4} y={y + h - 8}>
                {g.id}
              </text>
              {ctx.nextTargetId === g.id && (
                <text x={gx + gw + 3} y={y + h - 8} className={styles.nextText}>
                  ▸ {t.infraNext}
                </text>
              )}
            </g>
          );
        })}
      {side === 'front' &&
        datastores.map((ds) => {
          const de = ctx.emphasisOf(ds.id);
          return (
            <g
              key={ds.id}
              role="button"
              tabIndex={0}
              data-guest={ds.id}
              aria-label={`${ds.id}, ${t.infraKindDatastore}, ${t.infraBackedBy} ${d.id}`}
              aria-pressed={de === 'selected'}
              data-highlighted={isHighlighted(de) ? 'true' : 'false'}
              data-emphasis={de}
              className={styles.chip}
              onClick={(e) => {
                e.stopPropagation();
                ctx.select(ds.id);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  ctx.select(ds.id);
                }
              }}
            >
              <title>{`${ds.id} — ${ds.protocol}, ${ds.capacityGb} GB`}</title>
              <rect x={x + 8} y={y + h - 17} width={ds.id.length * 6 + 8} height="12" rx="2" />
              <text x={x + 12} y={y + h - 8}>
                {ds.id}
              </text>
            </g>
          );
        })}
      {tag && (
        <text x={x + w - 32} y={y + 9} textAnchor="end" className={styles.tagText}>
          {tag}
        </text>
      )}
      {isNext && (
        <g aria-hidden="true">
          <rect x={x + w - 60} y={y + h - 14} width="52" height="11" rx="2" className={styles.nextBox} />
          <text x={x + w - 34} y={y + h - 6} textAnchor="middle" className={styles.nextText}>
            ▸ {t.infraNext}
          </text>
        </g>
      )}
    </g>
  );
}

// ---------------------------------------------------------------------------
// Fallbacks and notes

function ObjButton({ id, ctx, children }: { id: string; ctx: LabCtx; children?: ReactNode }) {
  const e = ctx.emphasisOf(id);
  return (
    <button type="button" className={styles.obj} aria-pressed={e === 'selected'} data-highlighted={isHighlighted(e) ? 'true' : 'false'} data-emphasis={e} onClick={() => ctx.select(id)}>
      <code>{id}</code>
      {children}
      {emphasisLabel(e) && <span className={styles.objTag}>{emphasisLabel(e)}</span>}
      {ctx.nextTargetId === id && <span className={styles.nextBadge}>▸ {t.infraNext}</span>}
    </button>
  );
}

export function RackTable({ ctx }: { ctx: LabCtx }) {
  const { fixture } = ctx;
  const rows: ReactNode[] = [];
  const racked = [...fixture.devices.filter((d) => d.units !== null)].sort((a, b) => (b.units?.[0] ?? 0) - (a.units?.[0] ?? 0));
  const occupied = new Set<number>();
  for (const d of racked) if (d.units) for (let u = d.units[1]; u <= d.units[0]; u += 1) occupied.add(u);
  for (let u = fixture.rackUnits; u >= 1; u -= 1) {
    const d = racked.find((x) => x.units && x.units[0] === u);
    if (d) {
      const guests = d.class === 'server' ? ctx.inventory.guestsOn(d.id) : [];
      const ds = d.class === 'storage' ? fixture.datastores.filter((x) => x.backedBy === d.id) : [];
      rows.push(
        <tr key={d.id} data-emphasis={ctx.emphasisOf(d.id)}>
          <th scope="row">
            <code>{unitRange(d)}</code>
          </th>
          <td>
            <ObjButton id={d.id} ctx={ctx} />
          </td>
          <td>{deviceClassLabel(d.class)}</td>
          <td>{heightOf(d)}U</td>
          <td>
            {guests.map((g) => (
              <ObjButton key={g.id} id={g.id} ctx={ctx} />
            ))}
            {ds.map((x) => (
              <ObjButton key={x.id} id={x.id} ctx={ctx} />
            ))}
            {guests.length === 0 && ds.length === 0 && <span className={styles.muted}>—</span>}
          </td>
        </tr>,
      );
    } else if (!occupied.has(u)) {
      rows.push(
        <tr key={`u${u}`}>
          <th scope="row">
            <code>U{String(u).padStart(2, '0')}</code>
          </th>
          <td colSpan={4} className={styles.muted}>
            {t.infraReserved}
          </td>
        </tr>,
      );
    }
  }
  for (const d of fixture.devices.filter((x) => x.units === null)) {
    rows.push(
      <tr key={d.id} data-emphasis={ctx.emphasisOf(d.id)}>
        <th scope="row">{t.infraOutsideRack}</th>
        <td>
          <ObjButton id={d.id} ctx={ctx} />
        </td>
        <td>{deviceClassLabel(d.class)}</td>
        <td>—</td>
        <td>
          <span className={styles.muted}>{d.purpose}</span>
        </td>
      </tr>,
    );
  }
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <caption className="visually-hidden">{t.infraRackTableCaption}</caption>
        <thead>
          <tr>
            <th scope="col">{t.infraColUnits}</th>
            <th scope="col">{t.infraColDevice}</th>
            <th scope="col">{t.infraColClass}</th>
            <th scope="col">{t.infraColHeight}</th>
            <th scope="col">
              {t.infraColGuests} ({ctx.date})
            </th>
          </tr>
        </thead>
        <tbody>{rows}</tbody>
      </table>
    </div>
  );
}

function CableTable({ ctx, cables, traced, onTrace }: { ctx: LabCtx; cables: readonly Cable[]; traced: string | null; onTrace: (k: string | null) => void }) {
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <caption className="visually-hidden">{t.infraCableTableCaption}</caption>
        <thead>
          <tr>
            <th scope="col">{t.infraColKind}</th>
            <th scope="col">{t.infraColFrom}</th>
            <th scope="col">{t.infraColTo}</th>
            <th scope="col">{t.infraColLabel}</th>
            <th scope="col">{t.infraColSource}</th>
            <th scope="col">
              <span className="visually-hidden">{t.infraTrace}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {cables.map((c) => (
            <tr key={c.key} data-emphasis={traced === c.key ? 'selected' : 'normal'}>
              <td>{c.kind === 'power' ? t.infraCablesPower : t.infraCablesNetwork}</td>
              <td>
                <ObjButton id={c.a.deviceId} ctx={ctx} /> <code>{c.a.port}</code>
              </td>
              <td>
                <ObjButton id={c.b.deviceId} ctx={ctx} /> <code>{c.b.port}</code>
              </td>
              <td>{c.a.label ?? <strong className={styles.flag}>⚑ {t.infraLabelMissing}</strong>}</td>
              <td>
                <code>{c.a.source.doc}</code> · {c.a.source.at}
              </td>
              <td>
                <Button variant="ghost" aria-pressed={traced === c.key} onClick={() => onTrace(traced === c.key ? null : c.key)}>
                  {t.infraTrace}
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RearNotes({ ctx, traced, cables }: { ctx: LabCtx; traced: string | null; cables: readonly Cable[] }) {
  const tracedCable = cables.find((c) => c.key === traced);
  const missing = ctx.fixture.ports.filter((p) => p.linkTo && p.label === undefined);
  const undocumented = ctx.fixture.ports.filter((p) => !p.linkTo);
  const ups = ctx.fixture.upsLoad;
  return (
    <div className={styles.notes}>
      {tracedCable && (
        <p className={styles.traced} role="status">
          <strong>{t.infraTracedCable}</strong> {cableLabel(tracedCable)} · {tracedCable.kind === 'power' ? t.infraCablesPower : t.infraCablesNetwork} ·{' '}
          {tracedCable.a.label ? `${t.infraColLabel}: "${tracedCable.a.label}"` : <strong className={styles.flag}>⚑ {t.infraLabelMissing}</strong>} · <code>{tracedCable.a.source.doc}</code> {tracedCable.a.source.at}
        </p>
      )}
      {missing.length > 0 && (
        <p>
          <strong className={styles.flag}>⚑ {t.infraLabelMissing}:</strong> {missing.map((p) => `${p.deviceId} ${p.port} → ${p.linkTo?.deviceId} ${p.linkTo?.port}`).join('; ')}. {t.infraLabelMissingNote}
        </p>
      )}
      <p>
        <strong>{t.infraUpsLegend}</strong> {ups.deviceId}: {ups.capacityVa} VA · {t.infraUpsLoad} {ups.loadPercent}% · {t.infraUpsRuntime} {ups.runtimeMinutesAtLoad} min. {t.infraUpsOnePath}
      </p>
      {undocumented.length > 0 && (
        <Disclosure summary={`? ${t.infraFarEndUnknown} (${undocumented.length})`}>
          <ul className={styles.plainList}>
            {undocumented.map((p) => (
              <li key={`${p.deviceId}/${p.port}`}>
                <code>
                  {p.deviceId} {p.port}
                </code>{' '}
                — {p.note ?? ''}
              </li>
            ))}
          </ul>
          <p className={styles.muted}>
            <code>{ups.source.doc}</code> {ups.source.at}
          </p>
        </Disclosure>
      )}
    </div>
  );
}

function RackLegend({ ctx, side }: { ctx: LabCtx; side: 'front' | 'rear' }) {
  return (
    <dl className={styles.legend} aria-label={t.infraLegend}>
      {side === 'front' ? (
        <>
          <div>
            <dt>
              <span className={styles.legendLed} aria-hidden="true" /> LED
            </dt>
            <dd>{t.infraLegendLed}</dd>
          </div>
          <div>
            <dt>
              <span className={styles.legendBay} aria-hidden="true" /> {t.infraLegendBayTerm}
            </dt>
            <dd>{t.infraLegendBay}</dd>
          </div>
          <div>
            <dt>
              <span className={styles.legendVent} aria-hidden="true" /> {t.infraLegendVentTerm}
            </dt>
            <dd>{t.infraLegendVent}</dd>
          </div>
          <div>
            <dt>{t.infraLegendChipTerm}</dt>
            <dd>
              {t.infraLegendChip} ({ctx.date})
            </dd>
          </div>
        </>
      ) : (
        <>
          <div>
            <dt>
              <span className={`${styles.legendLine} ${styles.legendNet}`} aria-hidden="true" /> {t.infraCablesNetwork}
            </dt>
            <dd>{t.infraLegendNet}</dd>
          </div>
          <div>
            <dt>
              <span className={`${styles.legendLine} ${styles.legendPower}`} aria-hidden="true" /> {t.infraCablesPower}
            </dt>
            <dd>{t.infraLegendPower}</dd>
          </div>
          <div>
            <dt>⚑</dt>
            <dd>{t.infraLegendFlag}</dd>
          </div>
        </>
      )}
      <div>
        <dt>{t.infraTagSelected} / {t.infraTagRelated}</dt>
        <dd>{t.infraLegendEmphasis}</dd>
      </div>
    </dl>
  );
}

export { ObjButton };
