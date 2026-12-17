/**
 * Small curated bilingual synonym table. Both the index and the query are passed through
 * `canonicalTokens`, so "dossier", "folder" and "directory" all become the same token.
 * Multi-word phrases are folded before tokenization ("where am i", "je suis ou", "go up").
 * Deterministic and tiny on purpose: this is not a thesaurus.
 */
import { normalizeText, tokenize } from './normalize.ts';

/** canonical → surface forms (already normalised: lowercase, no accents). */
export const SYNONYM_GROUPS: Readonly<Record<string, readonly string[]>> = {
  folder: ['folder', 'folders', 'directory', 'directories', 'dir', 'dossier', 'dossiers', 'repertoire', 'repertoires'],
  goup: ['go up', 'move up', 'parent', 'remonter', 'remonte'],
  window: ['window', 'windows', 'fenetre', 'fenetres'],
  previous: ['previous', 'last', "d'avant", 'd avant', 'precedente', 'precedent', 'precedentes', 'precedents', 'prior', 'before'],
  whereami: ['where am i', 'where i am', 'je suis ou', 'ou suis je', 'ou je suis', 'current location', 'emplacement actuel'],
  select: ['select', 'selection', 'selecting', 'selectionner', 'selectionne', 'selectionnez'],
  all: ['all', 'every', 'toutes', 'tous', 'toute', 'tout'],
};

/** Words that carry no intent on their own; dropped before token overlap scoring. */
export const STOPWORDS: ReadonlySet<string> = new Set([
  // French
  'de', 'd', 'l', 'la', 'le', 'les', 'un', 'une', 'du', 'des', 'mon', 'ma', 'mes', 'ta', 'tes', 'sa', 'ses',
  'et', 'en', 'au', 'aux', 'ce', 'cet', 'cette', 'ces',
  // English
  'the', 'a', 'an', 'my', 'of', 'to', 'in', 'and', 'for', 'its', 'this', 'that',
]);

const phraseSubstitutions: ReadonlyArray<readonly [RegExp, string]> = (() => {
  const list: Array<[RegExp, string]> = [];
  for (const [canonical, forms] of Object.entries(SYNONYM_GROUPS)) {
    for (const form of forms) {
      if (form.includes(' ') || form.includes("'")) {
        const escaped = form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        list.push([new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, 'gu'), `$1 __${canonical} `]);
      }
    }
  }
  // Longer phrases first so "where am i" wins over a shorter overlapping form.
  return list.sort((a, b) => b[0].source.length - a[0].source.length);
})();

const wordSynonyms: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (const [canonical, forms] of Object.entries(SYNONYM_GROUPS)) {
    for (const form of forms) {
      if (!form.includes(' ') && !form.includes("'")) map.set(form, `__${canonical}`);
    }
  }
  return map;
})();

/** Fold multi-word synonyms in a normalised string into canonical pseudo-tokens. */
export function foldPhrases(normalized: string): string {
  let out = normalized;
  for (const [re, replacement] of phraseSubstitutions) out = out.replace(re, replacement);
  return out.replace(/\s+/g, ' ').trim();
}

/** Canonical token for one normalised word. */
export function canonicalToken(token: string): string {
  return wordSynonyms.get(token) ?? token;
}

/**
 * Normalise, fold phrases, tokenize, map synonyms, drop stopwords.
 * Returns the ordered list of canonical tokens (duplicates kept).
 */
export function canonicalTokens(text: string): string[] {
  const folded = foldPhrases(normalizeText(text));
  const out: string[] = [];
  for (const token of tokenize(folded)) {
    const lower = token.toLowerCase();
    if (STOPWORDS.has(lower)) continue;
    out.push(canonicalToken(lower));
  }
  return out;
}
