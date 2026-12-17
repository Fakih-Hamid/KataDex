/**
 * Deterministic local search over the intent index.
 *
 * Ranking tiers (never crossed by boosts):
 *   exact (exact intent phrase / literal syntax / alias)  > prefix (partial or prefix tokens) > fuzzy (edit distance)
 * Within a tier: match quality (0–100), then +15 when the current profile applies,
 * +5 when the current destination matches, then skill id for a stable tie-break.
 *
 * An unknown query returns no results plus `suggestions` — the engine never substitutes
 * an unrelated skill for what the learner asked.
 */
import type { DestinationId, ProfileId, TrackId } from '../shared/types.ts';
import type { ReferenceAnswer } from '../../content/schema.ts';
import type { IndexEntry, IndexedPhrase, SearchIndex } from './index.ts';
import { damerauLevenshtein, fuzzyEquals, normalizeText, syntaxForm } from './normalize.ts';
import { canonicalTokens } from './synonyms.ts';
import { destinationOfProfile, destinationOfTrack, profileLabel } from './labels.ts';

export type MatchKind = 'exact-intent' | 'syntax' | 'alias' | 'prefix' | 'fuzzy';
export type QueryInterpretation = 'syntax' | 'intent';

export interface SearchResult {
  skillId: string;
  track: TrackId;
  title: string;
  score: number;
  matchKind: MatchKind;
  /** The content text that matched (an intent phrase, a syntax form, an alias). */
  matchedText: string;
  /** Profile chosen for display: the current one when it has an answer, else the first applicable. */
  profile: ProfileId | null;
  profileLabel: string;
  /** The reference answer for `profile`, ready to show in the result card. */
  answer: ReferenceAnswer | null;
  disambiguation?: string;
  applicableProfiles: readonly ProfileId[];
}

export interface SearchOptions {
  profile?: ProfileId;
  destination?: DestinationId;
  limit?: number;
}

export interface SearchResponse {
  results: SearchResult[];
  /** Nearby intents to offer when nothing matched (or to complement a thin result list). */
  suggestions: string[];
  interpretedAs: QueryInterpretation;
}

const TIER_EXACT = 300;
const TIER_PREFIX = 200;
const TIER_FUZZY = 100;
const PROFILE_BOOST = 15;
const DESTINATION_BOOST = 5;
const DEFAULT_LIMIT = 10;

interface Candidate {
  entry: IndexEntry;
  tier: number;
  quality: number;
  kind: MatchKind;
  matchedText: string;
  matchedProfile?: ProfileId;
}

const CMDLET = /^[A-Z][a-z]+-[A-Z][A-Za-z]*$/;

/** Does the raw query look like literal syntax rather than a sentence? */
export function looksLikeSyntax(query: string, index: SearchIndex): boolean {
  const q = syntaxForm(query);
  if (q.length === 0) return false;
  if (index.syntaxLower.has(q.toLowerCase())) return true;
  const first = q.split(' ')[0] ?? '';
  return (
    /(^|\s)-{1,2}[A-Za-z0-9]/.test(q) ||
    q.includes('..') ||
    /(^|\s)\/[A-Za-z0-9]/.test(q) ||
    /\S\+\S/.test(q) ||
    CMDLET.test(first) ||
    /[←→↑↓⌘⌥⇧⌃]/.test(q)
  );
}

function matchSyntax(entry: IndexEntry, q: string, ql: string): Candidate | null {
  let best: Candidate | null = null;
  const qTokens = ql.split(' ');
  const consider = (c: Candidate) => {
    if (!best || c.tier > best.tier || (c.tier === best.tier && c.quality > best.quality)) best = c;
    // Same strength: prefer the form that names a profile (an answer) over a bare syntax entry.
    else if (c.tier === best.tier && c.quality === best.quality && c.matchedProfile && !best.matchedProfile) best = c;
  };
  for (const s of entry.syntax) {
    const kind: MatchKind = s.kind === 'alias' ? 'alias' : 'syntax';
    const base = { entry, matchedText: s.original, ...(s.profile ? { matchedProfile: s.profile } : {}) };
    if (s.form === q) {
      consider({ ...base, tier: TIER_EXACT, quality: 100, kind });
      continue;
    }
    if (s.lower === ql) {
      consider({ ...base, tier: TIER_EXACT, quality: 95, kind });
      continue;
    }
    if (ql.length >= 3 && s.lower.startsWith(ql)) {
      consider({ ...base, tier: TIER_PREFIX, quality: 60 + 40 * (ql.length / s.lower.length), kind: 'prefix' });
      continue;
    }
    const sTokens = s.lower.split(' ');
    if (sTokens.length >= 2 && sTokens.every((t) => qTokens.includes(t))) {
      consider({ ...base, tier: TIER_PREFIX, quality: 70 * (sTokens.length / qTokens.length), kind: 'prefix' });
      continue;
    }
    if (ql.length >= 4 && fuzzyEquals(ql, s.lower)) {
      consider({ ...base, tier: TIER_FUZZY, quality: 50 + 10 * (1 - damerauLevenshtein(ql, s.lower) / ql.length), kind: 'fuzzy' });
    }
  }
  return best;
}

/** Query tokens too generic to establish a match on their own. */
const GENERIC_TOKENS: ReadonlySet<string> = new Set([
  'make', 'go', 'do', 'use', 'get', 'see', 'show', 'open', 'want', 'need', 'how', 'what', 'can', 'i', 'it', 'me', 'is',
  'faire', 'aller', 'voir', 'ouvrir', 'comment', 'je', 'veux', 'peux', 'quoi', 'ca', 'fait',
]);

interface TokenMatch {
  weight: number;
  kind: 'exact' | 'prefix' | 'fuzzy';
}

function matchToken(qt: string, phraseTokens: readonly string[]): TokenMatch | null {
  let best: TokenMatch | null = null;
  for (const pt of phraseTokens) {
    if (pt === qt) return { weight: 1, kind: 'exact' };
    if (qt.length >= 3 && pt.startsWith(qt)) {
      if (!best || best.weight < 0.8) best = { weight: 0.8, kind: 'prefix' };
      continue;
    }
    if (!qt.startsWith('__') && fuzzyEquals(qt, pt)) {
      if (!best) best = { weight: 0.6, kind: 'fuzzy' };
    }
  }
  return best;
}

function matchPhrase(entry: IndexEntry, p: IndexedPhrase, nq: string, qTokens: readonly string[]): Candidate | null {
  const kindForExact: MatchKind = p.kind === 'alias' ? 'alias' : p.kind === 'syntax' || p.kind === 'answer' ? 'syntax' : 'exact-intent';
  if (p.normalized === nq) return { entry, tier: TIER_EXACT, quality: 100, kind: kindForExact, matchedText: p.original };
  if (qTokens.length > 0 && p.tokens.length === qTokens.length && p.tokens.every((t, i) => t === qTokens[i])) {
    return { entry, tier: TIER_EXACT, quality: 98, kind: kindForExact, matchedText: p.original };
  }
  if (qTokens.length === 0 || p.tokens.length === 0) return null;

  let sum = 0;
  let matched = 0;
  let significant = 0;
  let anyFuzzy = false;
  let allExact = true;
  for (const qt of qTokens) {
    const m = matchToken(qt, p.tokens);
    if (!m) {
      allExact = false;
      continue;
    }
    matched += 1;
    if (!GENERIC_TOKENS.has(qt)) significant += 1;
    sum += m.weight;
    if (m.kind === 'fuzzy') anyFuzzy = true;
    if (m.kind !== 'exact') allExact = false;
  }
  // A match made only of generic verbs/pronouns ("make", "go", "open") says nothing: never substitute.
  if (significant === 0 && qTokens.some((t) => !GENERIC_TOKENS.has(t))) return null;
  const coverage = sum / qTokens.length;
  if (coverage < 0.5) return null;
  if (qTokens.length > 1 && sum < 1) return null;
  const phraseCoverage = matched / p.tokens.length;
  const quality = 70 * coverage + 30 * phraseCoverage;
  if (allExact && matched === qTokens.length) {
    return { entry, tier: TIER_EXACT, quality: Math.min(quality, 97), kind: kindForExact, matchedText: p.original };
  }
  return {
    entry,
    tier: anyFuzzy ? TIER_FUZZY : TIER_PREFIX,
    quality,
    kind: anyFuzzy ? 'fuzzy' : 'prefix',
    matchedText: p.original,
  };
}

function matchIntent(entry: IndexEntry, nq: string, qTokens: readonly string[]): Candidate | null {
  let best: Candidate | null = null;
  for (const p of entry.phrases) {
    const c = matchPhrase(entry, p, nq, qTokens);
    if (c && (!best || c.tier > best.tier || (c.tier === best.tier && c.quality > best.quality))) best = c;
  }
  return best;
}

function chooseProfile(entry: IndexEntry, opts: SearchOptions, matchedProfile?: ProfileId): ProfileId | null {
  if (opts.profile && entry.answeredProfiles.includes(opts.profile)) return opts.profile;
  if (matchedProfile) return matchedProfile;
  if (opts.destination) {
    const byDestination = entry.applicableProfiles.find((p) => destinationOfProfile(p) === opts.destination);
    if (byDestination) return byDestination;
  }
  return entry.applicableProfiles[0] ?? entry.answeredProfiles[0] ?? null;
}

function toResult(c: Candidate, opts: SearchOptions): SearchResult {
  const { entry } = c;
  let score = c.tier + c.quality;
  if (opts.profile && entry.applicableProfiles.includes(opts.profile)) score += PROFILE_BOOST;
  if (opts.destination && destinationOfTrack(entry.track) === opts.destination) score += DESTINATION_BOOST;
  const profile = chooseProfile(entry, opts, c.matchedProfile);
  const answer = profile ? (entry.skill.answers.find((a) => a.profile === profile) ?? null) : null;
  const result: SearchResult = {
    skillId: entry.skillId,
    track: entry.track,
    title: entry.skill.title,
    score: Math.round(score * 100) / 100,
    matchKind: c.kind,
    matchedText: c.matchedText,
    profile,
    profileLabel: profile ? profileLabel(profile) : '',
    answer,
    applicableProfiles: entry.applicableProfiles,
  };
  if (entry.skill.disambiguation) result.disambiguation = entry.skill.disambiguation;
  return result;
}

function byScoreThenId(a: SearchResult, b: SearchResult): number {
  if (b.score !== a.score) return b.score - a.score;
  return a.skillId < b.skillId ? -1 : a.skillId > b.skillId ? 1 : 0;
}

/** Nearby intents for an unknown query; falls back to fundamentals. Deterministic. */
export function suggestions(index: SearchIndex, query: string, interpretedAs: QueryInterpretation, limit = 5): string[] {
  const scored: Array<{ text: string; score: number }> = [];
  if (interpretedAs === 'syntax') {
    const ql = syntaxForm(query).toLowerCase();
    for (const form of index.syntaxForms) {
      const fl = form.toLowerCase();
      const d = damerauLevenshtein(ql, fl);
      const sharedPrefix = ql.length >= 3 && fl.startsWith(ql.slice(0, 3));
      if (d <= 3 || sharedPrefix) scored.push({ text: form, score: -d });
    }
  } else {
    const qTokens = canonicalTokens(query);
    for (const entry of index.entries) {
      for (const p of entry.phrases) {
        if (p.kind !== 'intent-en' && p.kind !== 'intent-fr') continue;
        let s = 0;
        for (const qt of qTokens) {
          for (const pt of p.tokens) {
            if (pt === qt) s += 1;
            else if (qt.length >= 2 && (pt.startsWith(qt) || qt.startsWith(pt))) s += 0.5;
            else if (qt.length >= 4 && Math.abs(qt.length - pt.length) <= 2 && damerauLevenshtein(qt, pt) <= 2) s += 0.4;
          }
        }
        if (s > 0) scored.push({ text: p.original, score: s });
      }
    }
  }
  scored.sort((a, b) => b.score - a.score || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
  const out: string[] = [];
  for (const s of scored) {
    if (!out.includes(s.text)) out.push(s.text);
    if (out.length >= limit) return out;
  }
  // Fallback: the first English intent of fundamentals, then of any skill.
  const pool = [...index.entries.filter((e) => e.skill.fundamental), ...index.entries.filter((e) => !e.skill.fundamental)];
  for (const e of pool) {
    const first = e.skill.intents.en[0];
    if (first && !out.includes(first)) out.push(first);
    if (out.length >= limit) break;
  }
  return out;
}

export function search(index: SearchIndex, query: string, opts: SearchOptions = {}): SearchResponse {
  const limit = opts.limit ?? DEFAULT_LIMIT;
  const trimmed = query.trim();
  if (trimmed.length === 0) return { results: [], suggestions: [], interpretedAs: 'intent' };

  const syntaxLike = looksLikeSyntax(trimmed, index);
  let interpretedAs: QueryInterpretation = syntaxLike ? 'syntax' : 'intent';
  let candidates: Candidate[] = [];

  if (syntaxLike) {
    const q = syntaxForm(trimmed);
    const ql = q.toLowerCase();
    for (const entry of index.entries) {
      const c = matchSyntax(entry, q, ql);
      if (c) candidates.push(c);
    }
  }
  // A plain word can be both a command name and an everyday request ("copy" is cmd.exe's copy and
  // also "copy text"). For plain words, match intents too and let the profile decide the ranking.
  const plainWords = /^[\p{L}\s'’-]+$/u.test(trimmed);
  if (candidates.length === 0 || plainWords) {
    const nq = normalizeText(trimmed);
    const qTokens = canonicalTokens(trimmed);
    const hadSyntax = candidates.length > 0;
    const byEntry = new Map(candidates.map((c) => [c.entry.skillId, c] as const));
    for (const entry of index.entries) {
      const c = matchIntent(entry, nq, qTokens);
      if (!c) continue;
      const prev = byEntry.get(entry.skillId);
      if (!prev || c.tier > prev.tier || (c.tier === prev.tier && c.quality > prev.quality)) byEntry.set(entry.skillId, c);
    }
    candidates = [...byEntry.values()];
    if (!hadSyntax && candidates.length > 0) interpretedAs = 'intent';
  }

  const results = candidates.map((c) => toResult(c, opts)).sort(byScoreThenId).slice(0, limit);
  return {
    results,
    suggestions: results.length === 0 ? suggestions(index, trimmed, interpretedAs) : [],
    interpretedAs,
  };
}

export { profileLabel } from './labels.ts';
export { buildIndex } from './index.ts';
export type { SearchIndex } from './index.ts';
