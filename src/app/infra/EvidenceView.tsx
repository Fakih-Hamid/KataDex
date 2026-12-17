/**
 * Evidence view: the register (fixture items + items added by the current
 * exercise variant) and the backup job report with its unknown facts listed
 * explicitly. Items are selectable and, inside a mission, attachable.
 */
import type { EvidenceItem } from '@/engine/infra';
import { EVIDENCE_REGISTER } from '@/engine/infra';
import { t } from '@/content/ui/strings.en';
import { Button } from '../common/Button';
import { Disclosure } from '../common/Disclosure';
import { GlossaryTerm } from './GlossaryTerm';
import { ObjButton, type LabCtx } from './RackView';
import { evidenceKindLabel, evidenceNatureLabel, isHighlighted, emphasisLabel } from './model';
import styles from './infra.module.css';

export function EvidenceView({
  ctx,
  evidence,
  attached,
  onToggleAttach,
  onGlossary,
  compact = false,
}: {
  ctx: LabCtx;
  evidence: readonly EvidenceItem[];
  attached?: readonly string[] | undefined;
  onToggleAttach?: ((id: string) => void) | undefined;
  onGlossary?: (() => void) | undefined;
  compact?: boolean;
}) {
  const registerIds = new Set(EVIDENCE_REGISTER.map((e) => e.id));
  return (
    <div className={styles.view}>
      {!compact && (
        <p className={styles.muted}>
          {t.infraEvidenceIntro}{' '}
          <GlossaryTerm id="snapshot-backup-restore" onSelect={ctx.select} onOpen={onGlossary}>
            {t.infraEvidenceGlossary}
          </GlossaryTerm>
        </p>
      )}
      <ul className={styles.evidenceList}>
        {evidence.map((e) => {
          const em = ctx.emphasisOf(e.id);
          const aboutSelected = ctx.selectedId !== null && e.subjectIds.includes(ctx.selectedId);
          const isAttached = attached?.includes(e.id) ?? false;
          const added = !registerIds.has(e.id) || e.source.doc === 'exercise-variant';
          return (
            <li key={e.id} className={styles.evidenceItem} data-emphasis={aboutSelected && em === 'normal' ? 'related' : em} data-highlighted={aboutSelected || isHighlighted(em) ? 'true' : 'false'}>
              <div className={styles.evidenceHead}>
                <button type="button" className={styles.obj} aria-pressed={em === 'selected'} onClick={() => ctx.select(e.id)}>
                  <code>{e.id}</code>
                  {emphasisLabel(em) && <span className={styles.objTag}>{emphasisLabel(em)}</span>}
                  {ctx.nextTargetId === e.id && <span className={styles.nextBadge}>▸ {t.infraNext}</span>}
                </button>
                <span className={styles.evidenceDate}>{e.date}</span>
                <span className={styles.badgeKind}>{evidenceKindLabel(e.kind)}</span>
                <span className={styles.badgeNature}>{evidenceNatureLabel(e.nature)}</span>
                {e.outcome && <span className={e.outcome === 'success' ? styles.badgeOk : styles.badgeFail}>{e.outcome === 'success' ? t.infraOutcomeSuccessRecord : t.infraOutcomeFailedRecord}</span>}
                {added && <span className={styles.badgeVariant}>{t.infraAddedByVariant}</span>}
                {aboutSelected && <span className={styles.objTag}>{t.infraAboutSelection}</span>}
              </div>
              <p className={styles.evidenceTitle}>{e.title}</p>
              <p className={styles.evidenceDetail}>{e.detail}</p>
              <p className={styles.muted}>
                {t.infraSubjects}:{' '}
                {e.subjectIds.map((s) => (
                  <ObjButton key={s} id={s} ctx={ctx} />
                ))}{' '}
                · <code>{e.source.doc}</code> {e.source.at}
              </p>
              {onToggleAttach && (
                <Button variant={isAttached ? 'primary' : 'secondary'} aria-pressed={isAttached} onClick={() => onToggleAttach(e.id)}>
                  {isAttached ? t.infraDetach : t.infraAttach}
                </Button>
              )}
            </li>
          );
        })}
      </ul>

      {!compact && (
        <section className={styles.block}>
          <h3 className={styles.h3}>{t.infraBackupReport}</h3>
          {ctx.fixture.backupReports.map((r) => (
            <div key={r.jobId} className={styles.report}>
              <p>
                <code>{r.jobId}</code> · <ObjButton id={r.guestId} ctx={ctx} /> · {r.date} · <span className={r.outcome === 'success' ? styles.badgeOk : styles.badgeFail}>{r.outcome === 'success' ? t.infraOutcomeSuccessRecord : t.infraOutcomeFailedRecord}</span> · <code>{r.source.doc}</code>
              </p>
              <dl className={styles.facts}>
                {Object.entries(r.stated).map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
              <Disclosure summary={`${t.infraUnknownFacts} (${r.unknown.length})`}>
                <ul className={styles.unknownList}>
                  {r.unknown.map((u) => (
                    <li key={u}>
                      <span className={styles.unknownTag}>{t.infraUnknown}</span> {u}
                    </li>
                  ))}
                </ul>
                <p className={styles.caution}>{t.infraBackupOutsideRack}</p>
              </Disclosure>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
