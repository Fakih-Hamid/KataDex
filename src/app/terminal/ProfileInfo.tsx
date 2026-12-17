/** "About this profile": the pinned reference environment, command verification badges, omissions. */
import { t } from '@/content/ui/strings.en';
import { PROFILE_METADATA, type ShellProfileId } from '@/engine/terminal';
import { Disclosure } from '../common/Disclosure';
import { VerificationBadge } from '../common/VerificationBadge';
import styles from './Terminal.module.css';

export function ProfileInfo({ profile }: { profile: ShellProfileId }) {
  const m = PROFILE_METADATA[profile];
  return (
    <Disclosure summary={t.termAboutProfile}>
      <dl className={styles.metaList}>
        <div>
          <dt>{t.termMetaOs}</dt>
          <dd>{m.os}</dd>
        </div>
        <div>
          <dt>{t.termMetaShell}</dt>
          <dd>
            {m.shell} {m.shellVersion}
          </dd>
        </div>
        <div>
          <dt>{t.termMetaHost}</dt>
          <dd>{m.terminalHost}</dd>
        </div>
        <div>
          <dt>{t.termMetaEditor}</dt>
          <dd>{m.lineEditor}</dd>
        </div>
        <div>
          <dt>{t.termMetaLocale}</dt>
          <dd>
            {m.locale}, {m.encoding}
          </dd>
        </div>
        <div>
          <dt>{t.termMetaSize}</dt>
          <dd>
            {m.width}×{m.height}
          </dd>
        </div>
        <div>
          <dt>{t.termMetaPrompt}</dt>
          <dd className="mono">{m.promptDefinition}</dd>
        </div>
        <div>
          <dt>{t.termMetaHome}</dt>
          <dd className="mono">{m.home}</dd>
        </div>
        <div>
          <dt>{t.termMetaCase}</dt>
          <dd>{m.caseRule === 'sensitive' ? t.termMetaCaseSensitive : t.termMetaCaseInsensitive}</dd>
        </div>
      </dl>
      <h4 className={styles.metaH}>{t.termMetaCommands}</h4>
      <ul className={styles.cmdList}>
        {m.commands.map((c) => (
          <li key={c.name} className={styles.cmdRow}>
            <code>{c.name}</code>
            <span className={styles.cmdKind}>{c.kind}</span>
            <VerificationBadge status={c.verification} />
            {c.aliases && c.aliases.length > 0 && <span className={styles.cmdAliases}>aliases: {c.aliases.join(', ')}</span>}
            {c.omitted.length > 0 && (
              <Disclosure summary={t.termMetaOmitted}>
                <ul className={styles.omitted}>
                  {c.omitted.map((o, i) => (
                    <li key={i}>{o}</li>
                  ))}
                </ul>
              </Disclosure>
            )}
          </li>
        ))}
      </ul>
      <Disclosure summary={`${t.termMetaOmitted} (${t.profile.toLowerCase()})`}>
        <ul className={styles.omitted}>
          {m.omitted.map((o, i) => (
            <li key={i}>{o}</li>
          ))}
        </ul>
      </Disclosure>
    </Disclosure>
  );
}
