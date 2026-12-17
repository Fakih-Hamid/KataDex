/**
 * Services view: service → guests → host → datastore → storage device chains at
 * the scenario date, plus the reverse lookup (device → services with a component
 * on it). "Affected" is a dependency claim, not an outage.
 */
import { useState } from 'react';
import { t } from '@/content/ui/strings.en';
import { Select } from '../common/Select';
import { ObjButton, type LabCtx } from './RackView';
import styles from './infra.module.css';

export function ServicesView({ ctx }: { ctx: LabCtx }) {
  const { fixture, inventory } = ctx;
  const candidates = fixture.devices.filter((d) => d.class === 'server' || d.class === 'storage');
  const [picked, setPicked] = useState<string>(candidates[0]?.id ?? '');
  const selectedIsDevice = ctx.selectedId !== null && candidates.some((d) => d.id === ctx.selectedId);
  const deviceId = selectedIsDevice && ctx.selectedId ? ctx.selectedId : picked;

  const guestsOnDevice = (id: string): readonly string[] => {
    const dev = fixture.devices.find((d) => d.id === id);
    if (!dev) return [];
    if (dev.class === 'storage') {
      const dsIds = fixture.datastores.filter((ds) => ds.backedBy === id).map((ds) => ds.id);
      return inventory.placements.filter((p) => dsIds.includes(p.datastoreId)).map((p) => p.guestId);
    }
    return inventory.guestsOn(id).map((g) => g.id);
  };
  const affected = (() => {
    const gs = guestsOnDevice(deviceId);
    return fixture.services.filter((s) => s.guestIds.some((g) => gs.includes(g))).map((s) => ({ service: s, via: s.guestIds.filter((g) => gs.includes(g)) }));
  })();

  return (
    <div className={styles.view}>
      <p className={styles.muted}>
        {t.infraServicesIntro} <code>{inventory.inventory.id}</code> · {ctx.date}.
      </p>
      <ul className={styles.chains}>
        {fixture.services.map((s) => (
          <li key={s.id} className={styles.chain} data-emphasis={ctx.emphasisOf(s.id)}>
            <div className={styles.chainHead}>
              <ObjButton id={s.id} ctx={ctx}>
                <span> {s.name}</span>
              </ObjButton>
              <span className={styles.muted}>
                {t.infraOwner}: {s.owner} · <code>{s.source.doc}</code>
              </span>
            </div>
            <ol className={styles.chainSteps}>
              {s.guestIds.map((gid) => {
                const pl = inventory.placementOf(gid);
                const ds = pl ? fixture.datastores.find((d) => d.id === pl.datastoreId) : undefined;
                return (
                  <li key={gid}>
                    <span className={styles.chainKind}>{t.infraKindGuest}</span> <ObjButton id={gid} ctx={ctx} />
                    <span className={styles.arrow} aria-hidden="true">
                      →
                    </span>
                    <span className={styles.chainKind}>{t.infraKindHost}</span> {pl ? <ObjButton id={pl.hostId} ctx={ctx} /> : <em>{t.infraNoPlacement}</em>}
                    <span className={styles.arrow} aria-hidden="true">
                      →
                    </span>
                    <span className={styles.chainKind}>{t.infraKindDatastore}</span> {pl ? <ObjButton id={pl.datastoreId} ctx={ctx} /> : '—'}
                    <span className={styles.arrow} aria-hidden="true">
                      →
                    </span>
                    <span className={styles.chainKind}>{t.infraClassStorage}</span> {ds ? <ObjButton id={ds.backedBy} ctx={ctx} /> : '—'}
                  </li>
                );
              })}
            </ol>
            {fixture.appDependencies.filter((d) => s.guestIds.includes(d.fromId)).length > 0 && (
              <p className={styles.muted}>
                {t.infraDependsOn}{' '}
                {fixture.appDependencies
                  .filter((d) => s.guestIds.includes(d.fromId))
                  .map((d) => (
                    <span key={`${d.fromId}-${d.toId}`}>
                      <ObjButton id={d.toId} ctx={ctx} /> ({d.description}){' '}
                    </span>
                  ))}
              </p>
            )}
          </li>
        ))}
      </ul>

      <section className={styles.block}>
        <h3 className={styles.h3}>{t.infraReverseLookup}</h3>
        {!selectedIsDevice && <Select label={t.infraReverseDevice} value={picked} options={candidates.map((d) => ({ value: d.id, label: `${d.id} (${d.model})` }))} onChange={setPicked} />}
        {selectedIsDevice && (
          <p>
            {t.infraReverseFromSelection} <code>{deviceId}</code>.
          </p>
        )}
        <p className={styles.caution}>{t.infraAffectedCaution}</p>
        <ul className={styles.plainList}>
          {affected.map(({ service, via }) => (
            <li key={service.id}>
              <ObjButton id={service.id} ctx={ctx}>
                <span> {service.name}</span>
              </ObjButton>{' '}
              <span className={styles.muted}>
                {t.infraViaComponent} {via.join(', ')}
                {service.guestIds.some((g) => !via.includes(g)) ? ` · ${t.infraOtherComponentElsewhere}` : ''}
              </span>
            </li>
          ))}
          {affected.length === 0 && <li className={styles.muted}>{t.infraNoAffected}</li>}
        </ul>
      </section>
    </div>
  );
}
