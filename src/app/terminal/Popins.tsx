/**
 * Pop-in explanations of the kata flow, never steps: the token chip (what each word of a command
 * means), the "Why?" card and the "Other shells" chip. All three stay closed until asked, except the
 * token chip, which opens by itself the first time a command name is used in a kata, after an error,
 * and when a lesson decoded the command for the challenge.
 */
import { useMemo } from 'react';
import { t } from '@/content/ui/strings.en';
import { skillById, skillsOfTrack } from '@/content/catalog';
import { SHELL_PROFILES } from '@/engine/shared/types';
import type { ShellProfileId } from '@/engine/terminal';
import { profileLabel } from '@/engine/search/labels';
import styles from './Terminal.module.css';

type TokenRole = 'command' | 'option' | 'pattern' | 'path';

/** Split on spaces outside quotes. */
export function splitWords(line: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let quote: string | null = null;
  for (const ch of line) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
    } else if (/\s/.test(ch)) {
      if (cur) parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) parts.push(cur);
  return parts;
}

function role(token: string, index: number): TokenRole {
  if (index === 0) return 'command';
  if (/^['"]/.test(token)) return 'pattern';
  if (/^-/.test(token) || /^\/[A-Za-z?]{1,2}$/.test(token)) return 'option';
  return 'path';
}

const ROLE_LABEL: Record<TokenRole, string> = {
  command: t.termTokenCommand,
  option: t.termTokenOption,
  pattern: t.termTokenPattern,
  path: t.termTokenPath,
};

/** Token → meaning from every terminal reference answer of the profile (first one wins). */
function meaningIndex(profile: ShellProfileId): Map<string, string> {
  const map = new Map<string, string>();
  for (const skill of skillsOfTrack('terminal')) {
    for (const a of skill.answers) {
      if (a.profile !== profile) continue;
      for (const tok of a.tokens ?? []) {
        const key = profile.startsWith('windows') ? tok.token.toLowerCase() : tok.token;
        if (!map.has(key)) map.set(key, tok.meaning);
      }
    }
  }
  return map;
}

const INDEX_CACHE = new Map<ShellProfileId, Map<string, string>>();
function meanings(profile: ShellProfileId): Map<string, string> {
  let m = INDEX_CACHE.get(profile);
  if (!m) {
    m = meaningIndex(profile);
    INDEX_CACHE.set(profile, m);
  }
  return m;
}

/** The command name a line starts with (lower-cased on Windows), for "first use" detection. */
export function commandNameOf(line: string, profile: ShellProfileId): string | null {
  const first = splitWords(line.trim())[0];
  if (!first) return null;
  return profile.startsWith('windows') ? first.toLowerCase() : first;
}

export function TokenChip({ line, profile, open, onToggle }: { line: string; profile: ShellProfileId; open: boolean; onToggle: () => void }) {
  const words = useMemo(() => splitWords(line), [line]);
  const index = meanings(profile);
  const key = (w: string) => (profile.startsWith('windows') ? w.toLowerCase() : w);
  return (
    <div className={styles.chipWrap}>
      <button type="button" className={styles.chip} aria-expanded={open} onClick={onToggle} data-chip="tokens">
        <span className={styles.chipLabel}>{t.termChipTokens}</span> <code>{line}</code>
      </button>
      {open && (
        <dl className={styles.tokenCard} aria-label={t.termReadCommand}>
          {words.map((w, i) => {
            const r = role(w, i);
            return (
              <div key={i}>
                <dt>
                  <code>{w}</code> <span className={styles.tokenRole}>{ROLE_LABEL[r]}</span>
                </dt>
                <dd>{index.get(key(w)) ?? ''}</dd>
              </div>
            );
          })}
        </dl>
      )}
    </div>
  );
}

export interface WhyContent {
  readonly title?: string;
  readonly text?: string;
  readonly idea?: string;
  readonly mistake?: string;
  readonly details: readonly string[];
}

export function whyFor(answerRef: string | undefined, profile: ShellProfileId, lesson: { title: string; text: string } | undefined, details: readonly string[]): WhyContent | null {
  const skill = answerRef ? skillById(answerRef) : undefined;
  const answer = skill?.answers.find((a) => a.profile === profile);
  const content: WhyContent = {
    ...(lesson ? { title: lesson.title, text: lesson.text } : {}),
    ...(answer?.why?.idea ? { idea: answer.why.idea } : {}),
    ...(answer?.why?.mistake ? { mistake: answer.why.mistake } : {}),
    details,
  };
  return content.text || content.idea || content.mistake || details.length > 0 ? content : null;
}

export function WhyCard({ why }: { why: WhyContent }) {
  return (
    <div className={styles.popCard} data-card="why">
      {why.title && <p className={styles.popTitle}>{why.title}</p>}
      {why.text && <p>{why.text}</p>}
      {why.idea && <p>{why.idea}</p>}
      {why.mistake && (
        <p>
          <strong>{t.termWhyMistake}</strong> {why.mistake}
        </p>
      )}
      {why.details.map((d, i) => (
        <p key={i} className={styles.quiet}>
          {d}
        </p>
      ))}
    </div>
  );
}

export function OtherShellsCard({ answerRef, profile }: { answerRef: string; profile: ShellProfileId }) {
  const skill = skillById(answerRef);
  if (!skill) return null;
  const rows = SHELL_PROFILES.filter((p) => p !== profile).map((p) => ({ p, a: skill.answers.find((x) => x.profile === p) }));
  return (
    <div className={styles.popCard} data-card="other-shells">
      <table className={styles.worldTable}>
        <caption className={styles.worldCaption}>{skill.title}</caption>
        <tbody>
          {rows.map(({ p, a }) => (
            <tr key={p}>
              <th scope="row">{profileLabel(p)}</th>
              <td>{a ? a.unsupported ? <em>{t.refUnsupported}</em> : <code>{a.answer}</code> : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Whether the skill has an answer on another profile (the chip is offered only then). */
export function hasOtherShells(answerRef: string | undefined): boolean {
  const skill = answerRef ? skillById(answerRef) : undefined;
  return !!skill && skill.answers.length > 1;
}
