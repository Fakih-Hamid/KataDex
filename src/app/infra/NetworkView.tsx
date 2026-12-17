/**
 * Network view: segments, switch ports with VLAN badges, the layered host
 * networking (vSwitch → port group → guest adapter) and the permitted flows,
 * kept apart because they are separate claims.
 */
import { t } from '@/content/ui/strings.en';
import { GlossaryTerm } from './GlossaryTerm';
import { ObjButton, type LabCtx } from './RackView';
import styles from './infra.module.css';

export function NetworkView({ ctx, onGlossary }: { ctx: LabCtx; onGlossary?: (() => void) | undefined }) {
  const { fixture } = ctx;
  const portByKey = new Map(fixture.ports.map((p) => [`${p.deviceId}/${p.port}`, p] as const));
  const hosts = fixture.devices.filter((d) => d.class === 'server');

  return (
    <div className={styles.view}>
      <section className={styles.block}>
        <h3 className={styles.h3}>
          <GlossaryTerm id="vlan" onSelect={ctx.select} onOpen={onGlossary}>
            {t.infraSegments}
          </GlossaryTerm>
        </h3>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t.infraColSegment}</th>
                <th scope="col">VLAN</th>
                <th scope="col">{t.infraColCidr}</th>
                <th scope="col">{t.infraColPurpose}</th>
                <th scope="col">{t.infraColMembers}</th>
                <th scope="col">{t.infraColSource}</th>
              </tr>
            </thead>
            <tbody>
              {fixture.segments.map((s) => (
                <tr key={s.id} data-emphasis={ctx.emphasisOf(s.id)}>
                  <th scope="row">
                    <ObjButton id={s.id} ctx={ctx}>
                      <span> {s.name}</span>
                    </ObjButton>
                  </th>
                  <td>
                    <span className={styles.vlan}>VLAN {s.vlan}</span>
                  </td>
                  <td>
                    <code>{s.cidr}</code>
                  </td>
                  <td>{s.purpose}</td>
                  <td>
                    {fixture.segmentMemberships
                      .filter((m) => m.segmentId === s.id)
                      .map((m) => (
                        <ObjButton key={m.memberId} id={m.memberId} ctx={ctx} />
                      ))}
                  </td>
                  <td>
                    <code>{s.source.doc}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={styles.muted}>{t.infraCidrNote}</p>
      </section>

      <section className={styles.block}>
        <h3 className={styles.h3}>
          <GlossaryTerm id="switch" onSelect={ctx.select} onOpen={onGlossary}>
            {t.infraSwitchPorts}
          </GlossaryTerm>
        </h3>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t.infraColSwitchPort}</th>
                <th scope="col">{t.infraColMode}</th>
                <th scope="col">VLANs</th>
                <th scope="col">{t.infraColCable}</th>
                <th scope="col">{t.infraColSource}</th>
              </tr>
            </thead>
            <tbody>
              {fixture.switchPorts.map((sp) => {
                const cable = portByKey.get(`${sp.deviceId}/${sp.port}`);
                return (
                  <tr key={`${sp.deviceId}/${sp.port}`}>
                    <th scope="row">
                      <ObjButton id={sp.deviceId} ctx={ctx} /> <code>{sp.port}</code>
                    </th>
                    <td>{sp.mode}</td>
                    <td>
                      {sp.vlans.map((v) => (
                        <span key={v} className={styles.vlan}>
                          VLAN {v}
                        </span>
                      ))}
                    </td>
                    <td>
                      {cable?.linkTo ? (
                        <>
                          <ObjButton id={cable.linkTo.deviceId} ctx={ctx} /> <code>{cable.linkTo.port}</code>
                          {cable.label === undefined && <strong className={styles.flag}> ⚑ {t.infraLabelMissing}</strong>}
                        </>
                      ) : (
                        <span className={styles.muted}>{t.infraNoCableRecorded}</span>
                      )}
                    </td>
                    <td>
                      <code>{sp.source.doc}</code>
                      {cable && (
                        <>
                          {' / '}
                          <code>{cable.source.doc}</code>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className={styles.muted}>{t.infraSwitchPortNote}</p>
      </section>

      <section className={styles.block}>
        <h3 className={styles.h3}>
          <GlossaryTerm id="port-group" onSelect={ctx.select} onOpen={onGlossary}>
            {t.infraHostNetworking}
          </GlossaryTerm>
        </h3>
        <p className={styles.muted}>{t.infraHostNetworkingIntro}</p>
        <ul className={styles.layers}>
          {hosts.map((h) => (
            <li key={h.id} data-emphasis={ctx.emphasisOf(h.id)}>
              <ObjButton id={h.id} ctx={ctx}>
                <span> {h.os}</span>
              </ObjButton>
              <ul>
                {fixture.virtualSwitches
                  .filter((v) => v.hostId === h.id)
                  .map((v) => (
                    <li key={v.id}>
                      <span className={styles.layerNode}>
                        <span className={styles.layerKind}>vSwitch</span> <code>{v.name}</code>
                        <span className={styles.muted}>
                          {' '}
                          · {t.infraUplinks}{' '}
                          {v.uplinks.map((u) => {
                            const p = portByKey.get(`${h.id}/${u}`);
                            return (
                              <span key={u}>
                                <code>{u}</code>
                                {p?.linkTo ? (
                                  <>
                                    {' → '}
                                    <ObjButton id={p.linkTo.deviceId} ctx={ctx} /> <code>{p.linkTo.port}</code>
                                  </>
                                ) : null}{' '}
                              </span>
                            );
                          })}
                        </span>
                      </span>
                      <ul>
                        {fixture.portGroups
                          .filter((pg) => pg.vswitchId === v.id)
                          .map((pg) => (
                            <li key={pg.id}>
                              <span className={styles.layerNode}>
                                <span className={styles.layerKind}>{t.infraPortGroup}</span> <code>{pg.name}</code> <span className={styles.vlan}>VLAN {pg.vlan}</span>{' '}
                                <ObjButton id={pg.segmentId} ctx={ctx} /> <span className={styles.muted}>{pg.usage === 'vmkernel' ? t.infraVmkernel : t.infraGuestTraffic}</span>
                              </span>
                              {fixture.guestAdapters.some((a) => a.portGroupId === pg.id) && (
                                <ul>
                                  {fixture.guestAdapters
                                    .filter((a) => a.portGroupId === pg.id)
                                    .map((a) => (
                                      <li key={`${a.guestId}/${a.adapter}`}>
                                        <span className={styles.layerNode}>
                                          <span className={styles.layerKind}>{t.infraAdapter}</span> <code>{a.adapter}</code> · <ObjButton id={a.guestId} ctx={ctx} />
                                        </span>
                                      </li>
                                    ))}
                                </ul>
                              )}
                            </li>
                          ))}
                      </ul>
                    </li>
                  ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.block}>
        <h3 className={styles.h3}>
          <GlossaryTerm id="gateway" onSelect={ctx.select} onOpen={onGlossary}>
            {t.infraPermittedFlows}
          </GlossaryTerm>
        </h3>
        <p className={styles.caution}>{t.infraReachabilityNote}</p>
        <ul className={styles.plainList}>
          {fixture.permittedFlows.map((f) => (
            <li key={`${f.fromSegment}-${f.toSegment}`}>
              <ObjButton id={f.fromSegment} ctx={ctx} /> → <ObjButton id={f.toSegment} ctx={ctx} /> : <strong>{f.protocol}</strong> <span className={styles.muted}>(<code>{f.source.doc}</code> {f.source.at})</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
