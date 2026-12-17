/**
 * Inspector: card stack for the selected object — Role, Dependencies (grouped by
 * relation kind with the legend's line styles), Console (only when one exists),
 * Evidence (records whose subjects include the object).
 */
import type { EvidenceItem, RelationKind } from '@/engine/infra';
import { RELATION_KINDS, relatedTo } from '@/engine/infra';
import { t } from '@/content/ui/strings.en';
import { Button } from '../common/Button';
import { Icon } from './icons';
import { LineSample } from './VirtualizationView';
import { ObjButton, type LabCtx } from './RackView';
import { consoleFor, deviceClassLabel, evidenceAbout, evidenceKindLabel, evidenceNatureLabel, heightOf, objectKindLabel, relationLabel, unitRange, type ConsoleRef } from './model';
import styles from './infra.module.css';

export function Inspector({
  ctx,
  evidence,
  onOpenConsole,
  attached,
  onToggleAttach,
}: {
  ctx: LabCtx;
  evidence: readonly EvidenceItem[];
  onOpenConsole: (ref: ConsoleRef) => void;
  attached?: readonly string[] | undefined;
  onToggleAttach?: ((id: string) => void) | undefined;
}) {
  const id = ctx.selectedId;
  if (!id) {
    return (
      <div className={styles.inspector}>
        <div className={styles.card}>
          <h3 className={styles.cardHead}>
            <Icon name="info" /> {t.infraInspector}
          </h3>
          <p className={styles.muted}>{t.infraInspectorEmpty}</p>
        </div>
      </div>
    );
  }
  const { fixture } = ctx;
  const device = fixture.devices.find((d) => d.id === id);
  const guest = fixture.guests.find((g) => g.id === id);
  const ds = fixture.datastores.find((d) => d.id === id);
  const svc = fixture.services.find((s) => s.id === id);
  const seg = fixture.segments.find((s) => s.id === id);
  const ev = evidence.find((e) => e.id === id);
  const related = relatedTo(fixture, id, ctx.date);
  const console = consoleFor(fixture, id);
  const about = evidenceAbout(evidence, id);
  const source = device?.source ?? guest?.source ?? ds?.source ?? svc?.source ?? seg?.source ?? ev?.source;
  const placement = guest ? ctx.inventory.placementOf(guest.id) : undefined;

  return (
    <div className={styles.inspector}>
      <div className={styles.card}>
        <h3 className={styles.cardHead}>
          <Icon name="info" /> <code>{id}</code> <span className={styles.kindTag}>{objectKindLabel(fixture, evidence, id)}</span>
        </h3>
        <h4 className={styles.h4}>{t.infraRole}</h4>
        {device && (
          <>
            <p>{device.purpose}</p>
            <dl className={styles.facts}>
              <div>
                <dt>{t.infraColClass}</dt>
                <dd>{deviceClassLabel(device.class)}</dd>
              </div>
              <div>
                <dt>{t.infraColUnits}</dt>
                <dd>
                  {unitRange(device)}
                  {device.units ? ` · ${heightOf(device)}U` : ''}
                </dd>
              </div>
              <div>
                <dt>{t.infraModel}</dt>
                <dd>{device.model}</dd>
              </div>
              {device.os && (
                <div>
                  <dt>OS</dt>
                  <dd>{device.os}</dd>
                </div>
              )}
            </dl>
          </>
        )}
        {guest && (
          <>
            <p>{guest.purpose}</p>
            <dl className={styles.facts}>
              <div>
                <dt>OS</dt>
                <dd>{guest.os}</dd>
              </div>
              <div>
                <dt>{t.infraRoles}</dt>
                <dd>{guest.roles.join(', ')}</dd>
              </div>
              <div>
                <dt>{t.infraPlacement}</dt>
                <dd>
                  {placement ? (
                    <>
                      {t.infraRunsOn} <ObjButton id={placement.hostId} ctx={ctx} /> · {t.infraStoredOn} <ObjButton id={placement.datastoreId} ctx={ctx} /> · {placement.state === 'running' ? t.infraRunning : t.infraStopped}
                    </>
                  ) : (
                    t.infraNoPlacement
                  )}
                </dd>
              </div>
            </dl>
            <p className={styles.caution}>{t.infraGuestNoUnit}</p>
          </>
        )}
        {ds && (
          <dl className={styles.facts}>
            <div>
              <dt>{t.infraProtocol}</dt>
              <dd>{ds.protocol}</dd>
            </div>
            <div>
              <dt>{t.infraCapacity}</dt>
              <dd>{ds.capacityGb} GB</dd>
            </div>
            <div>
              <dt>{t.infraBackedBy}</dt>
              <dd>
                <ObjButton id={ds.backedBy} ctx={ctx} />
              </dd>
            </div>
          </dl>
        )}
        {svc && (
          <dl className={styles.facts}>
            <div>
              <dt>{t.infraKindService}</dt>
              <dd>{svc.name}</dd>
            </div>
            <div>
              <dt>{t.infraOwner}</dt>
              <dd>{svc.owner}</dd>
            </div>
          </dl>
        )}
        {seg && (
          <dl className={styles.facts}>
            <div>
              <dt>{t.infraColSegment}</dt>
              <dd>
                {seg.name} · VLAN {seg.vlan} · <code>{seg.cidr}</code>
              </dd>
            </div>
            <div>
              <dt>{t.infraColPurpose}</dt>
              <dd>{seg.purpose}</dd>
            </div>
          </dl>
        )}
        {ev && (
          <>
            <p>
              <strong>{ev.title}</strong>
            </p>
            <p>{ev.detail}</p>
            <dl className={styles.facts}>
              <div>
                <dt>{t.infraColKind}</dt>
                <dd>{evidenceKindLabel(ev.kind)}</dd>
              </div>
              <div>
                <dt>{t.infraNature}</dt>
                <dd>{evidenceNatureLabel(ev.nature)}</dd>
              </div>
              <div>
                <dt>{t.infraColDate}</dt>
                <dd>{ev.date}</dd>
              </div>
              <div>
                <dt>{t.infraSubjects}</dt>
                <dd>
                  {ev.subjectIds.map((s) => (
                    <ObjButton key={s} id={s} ctx={ctx} />
                  ))}
                </dd>
              </div>
            </dl>
            {onToggleAttach && (
              <Button variant={attached?.includes(ev.id) ? 'primary' : 'secondary'} aria-pressed={attached?.includes(ev.id) ?? false} onClick={() => onToggleAttach(ev.id)}>
                {attached?.includes(ev.id) ? t.infraDetach : t.infraAttach}
              </Button>
            )}
          </>
        )}
        {source && (
          <p className={styles.sourceLine}>
            {t.infraSource}: <code>{source.doc}</code> · {source.at}
          </p>
        )}
      </div>

      {!ev && (
        <div className={styles.card}>
          <h3 className={styles.cardHead}>
            <Icon name="link" /> {t.infraDependencies}
          </h3>
          <p className={styles.caution}>{t.infraClaimsSeparate}</p>
          {RELATION_KINDS.filter((k) => related.groups[k].length > 0).map((k: RelationKind) => (
            <div key={k} className={styles.relGroup}>
              <h4 className={styles.h4}>
                <LineSample kind={k} /> {relationLabel(k)}
              </h4>
              <ul className={styles.plainList}>
                {related.groups[k].map((r, i) => (
                  <li key={`${r.id}-${i}`}>
                    <span className={styles.muted}>{r.role}</span> <ObjButton id={r.id} ctx={ctx} />
                    {r.via && <span className={styles.muted}> · {r.via}</span>}
                    <span className={styles.sourceInline}>
                      {' '}
                      <code>{r.source.doc}</code>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {related.highlighted.length === 0 && <p className={styles.muted}>{t.infraNoDependencies}</p>}
        </div>
      )}

      {console && (
        <div className={styles.card}>
          <h3 className={styles.cardHead}>
            <Icon name="terminal" /> {t.infraConsole}
          </h3>
          <Button variant="primary" onClick={() => onOpenConsole(console)}>
            {t.infraOpenConsole}
          </Button>
          <p className={styles.muted}>{t.infraConsoleReadOnly}</p>
        </div>
      )}

      {!ev && (
        <div className={styles.card}>
          <h3 className={styles.cardHead}>
            <Icon name="file" /> {t.infraEvidence}
          </h3>
          {about.length === 0 && <p className={styles.muted}>{t.infraNoEvidenceFor}</p>}
          <ul className={styles.plainList}>
            {about.map((e) => (
              <li key={e.id}>
                <ObjButton id={e.id} ctx={ctx} /> {e.date} · {evidenceKindLabel(e.kind)}
                {onToggleAttach && (
                  <>
                    {' '}
                    <Button variant="ghost" aria-pressed={attached?.includes(e.id) ?? false} onClick={() => onToggleAttach(e.id)}>
                      {attached?.includes(e.id) ? t.infraDetach : t.infraAttach}
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
