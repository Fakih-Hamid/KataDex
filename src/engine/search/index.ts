/**
 * Build the in-memory intent index from skills. Deterministic: same skills → same index.
 * Nothing is persisted and no query is ever recorded.
 */
import type { ProfileId, TrackId } from '../shared/types.ts';
import type { ReferenceAnswer, Skill } from '../../content/schema.ts';
import { normalizeText, syntaxForm } from './normalize.ts';
import { canonicalTokens } from './synonyms.ts';
import { profileRank } from './labels.ts';

export type PhraseKind = 'intent-en' | 'intent-fr' | 'title' | 'formal' | 'alias' | 'syntax' | 'answer';

export interface IndexedPhrase {
  /** Original text as written in content (shown as `matchedText`). */
  original: string;
  /** Accent-insensitive lowercase form. */
  normalized: string;
  /** Canonical tokens (synonyms folded, stopwords dropped). */
  tokens: readonly string[];
  kind: PhraseKind;
}

export interface IndexedSyntax {
  original: string;
  /** Case and punctuation preserved, whitespace collapsed, chords compacted. */
  form: string;
  lower: string;
  kind: 'syntax' | 'alias' | 'answer';
  /** Set when the form comes from one profile's answer. */
  profile?: ProfileId;
}

export interface IndexEntry {
  skill: Skill;
  skillId: string;
  track: TrackId;
  /** Profiles with a real answer (answers marked `unsupported` are excluded). */
  applicableProfiles: readonly ProfileId[];
  /** Every profile that has any answer, including explicit `unsupported`. */
  answeredProfiles: readonly ProfileId[];
  phrases: readonly IndexedPhrase[];
  syntax: readonly IndexedSyntax[];
  /** Union of all phrase tokens, for quick overlap checks. */
  tokenSet: ReadonlySet<string>;
  tokenList: readonly string[];
}

export interface SearchIndex {
  entries: readonly IndexEntry[];
  /** All canonical tokens, sorted. */
  vocabulary: readonly string[];
  /** All syntax forms, deduplicated and sorted. */
  syntaxForms: readonly string[];
  /** Lowercase syntax forms for quick "is this literal syntax?" checks. */
  syntaxLower: ReadonlySet<string>;
}

function phrase(original: string, kind: PhraseKind): IndexedPhrase {
  return { original, normalized: normalizeText(original), tokens: canonicalTokens(original), kind };
}

function answerForms(answer: ReferenceAnswer): string[] {
  if (answer.unsupported) return [];
  return [answer.answer];
}

export function buildEntry(skill: Skill): IndexEntry {
  const phrases: IndexedPhrase[] = [];
  const syntax: IndexedSyntax[] = [];

  phrases.push(phrase(skill.title, 'title'));
  if (skill.formalTerm) phrases.push(phrase(skill.formalTerm, 'formal'));
  for (const s of skill.intents.en) phrases.push(phrase(s, 'intent-en'));
  for (const s of skill.intents.fr) phrases.push(phrase(s, 'intent-fr'));
  for (const s of skill.intents.aliases) {
    phrases.push(phrase(s, 'alias'));
    syntax.push({ original: s, form: syntaxForm(s), lower: syntaxForm(s).toLowerCase(), kind: 'alias' });
  }
  for (const s of skill.intents.syntax) {
    phrases.push(phrase(s, 'syntax'));
    syntax.push({ original: s, form: syntaxForm(s), lower: syntaxForm(s).toLowerCase(), kind: 'syntax' });
  }
  for (const answer of skill.answers) {
    for (const a of answerForms(answer)) {
      syntax.push({ original: a, form: syntaxForm(a), lower: syntaxForm(a).toLowerCase(), kind: 'answer', profile: answer.profile });
      phrases.push(phrase(a, 'answer'));
    }
  }

  const applicable = new Set<ProfileId>();
  const answered = new Set<ProfileId>();
  for (const answer of skill.answers) {
    answered.add(answer.profile);
    if (!answer.unsupported) applicable.add(answer.profile);
  }
  const byRank = (a: ProfileId, b: ProfileId) => profileRank(a) - profileRank(b);

  const tokenSet = new Set<string>();
  for (const p of phrases) for (const t of p.tokens) tokenSet.add(t);

  return {
    skill,
    skillId: skill.id,
    track: skill.track,
    applicableProfiles: [...applicable].sort(byRank),
    answeredProfiles: [...answered].sort(byRank),
    phrases,
    syntax,
    tokenSet,
    tokenList: [...tokenSet].sort(),
  };
}

export function buildIndex(skills: readonly Skill[]): SearchIndex {
  const entries = [...skills].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map(buildEntry);
  const vocabulary = new Set<string>();
  const forms = new Set<string>();
  const lower = new Set<string>();
  for (const e of entries) {
    for (const t of e.tokenList) vocabulary.add(t);
    for (const s of e.syntax) {
      forms.add(s.form);
      lower.add(s.lower);
    }
  }
  return {
    entries,
    vocabulary: [...vocabulary].sort(),
    syntaxForms: [...forms].sort(),
    syntaxLower: lower,
  };
}
