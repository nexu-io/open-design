// Shared bilingual game catalog search document builder and fuzzy/relaxed matcher.
// Erasable TypeScript only (Node --experimental-strip-types compatible, zero Node/Studio deps).

import {
  normalizeSearchText,
  parseSearchQuery,
  rankSearchResults,
  scoreSearchDocument,
  type SearchDocumentInput,
} from './fuzzy-search.ts';
import { SEARCH_STOPWORDS_EN } from './search-synonyms.ts';
import type { GameCard } from './game-contract.ts';
import { buildGameSearchDoc } from './game-gallery.ts';

const RELAXED_GENERIC_TOKENS = new Set<string>([
  ...SEARCH_STOPWORDS_EN,
  'game',
  'games',
  'html',
  'html5',
  'playable',
]);

/**
 * Build a multilingual SearchDocumentInput for any GameCard (built-in template or community showcase).
 * Reuses `buildGameSearchDoc` from `shared/game-gallery.ts` (including taxonomy terms and all i18n
 * titles/descriptions) and includes external author attribution for community showcase search.
 */
export function buildGameCatalogSearchDocument(
  game: GameCard,
  locale = '',
  translate?: (label: string) => string,
): SearchDocumentInput {
  const base = buildGameSearchDoc(game, locale, translate);
  return game.external?.author
    ? { ...base, author: game.external.author }
    : base;
}

function charBigrams(text: string): Set<string> {
  const compact = text.replace(/\s+/g, '');
  if (!compact) return new Set();
  if (compact.length === 1) return new Set([compact]);
  const out = new Set<string>();
  for (let i = 0; i < compact.length - 1; i++) out.add(compact.slice(i, i + 2));
  return out;
}

/**
 * Relaxed similarity scorer used only when strict `rankSearchResults` returns 0.
 * Finds games sharing partial sub-terms, individual CJK characters, or character bigrams
 * so users and agents searching non-1:1 phrasing still discover closely related playable games.
 */
export function relaxedGameSimilarity(doc: SearchDocumentInput, query: string): number {
  // Chinese game suffixes can be attached to a topic without a word boundary.
  const normalized = normalizeSearchText(query).replace(/小?游戏/g, ' ').trim();
  if (!normalized) return 0;

  const haystack = normalizeSearchText([
    doc.title ?? '',
    doc.subtitle ?? '',
    doc.description ?? '',
    ...(doc.tags ?? []),
    ...(doc.aliases ?? []),
    doc.author ?? '',
  ].join(' '));
  if (!haystack) return 0;
  const compactHay = haystack.replace(/\s+/g, '');

  let score = 0;
  const parsed = parseSearchQuery(normalized);

  // 1. Any individual non-generic concept group (or its synonym/related variants) matching on its own.
  if (parsed.groups.length > 1) {
    for (const group of parsed.groups) {
      if (RELAXED_GENERIC_TOKENS.has(group.raw)) continue;
      const singleScore = scoreSearchDocument(doc, group.raw);
      if (singleScore > 0) score += singleScore * 0.6;
    }
  }

  // 2. Partial CJK character & bigram overlap.
  const cjkChars: string[] = [...new Set(normalized.match(/[\u4e00-\u9fff]/g) ?? [])];
  if (cjkChars.length > 0) {
    let charHits = 0;
    for (const ch of cjkChars) {
      if (compactHay.includes(ch)) charHits++;
    }
    if (charHits > 0) score += (charHits / cjkChars.length) * 1.4;

    const qBigrams = charBigrams(cjkChars.join(''));
    let bigramHits = 0;
    for (const bg of qBigrams) {
      if (compactHay.includes(bg)) bigramHits++;
    }
    if (bigramHits > 0) score += bigramHits * 1.2;
  }

  // 3. Relaxed ASCII word / prefix overlap (>= 3 chars on token boundaries, skipping generic stopwords).
  const hayTokens: string[] = haystack.match(/[a-z0-9]{3,}/g) ?? [];
  const asciiTokens: string[] = (normalized.match(/[a-z0-9]{3,}/g) ?? [])
    .filter(tok => !RELAXED_GENERIC_TOKENS.has(tok));
  for (const tok of asciiTokens) {
    if (hayTokens.some(ht => ht === tok)) {
      score += 0.9;
    } else if (tok.length >= 4 && hayTokens.some(ht => ht.startsWith(tok.slice(0, 4)) || (ht.length >= 4 && tok.startsWith(ht)))) {
      score += 0.45;
    }
  }

  return score;
}

export function rankRelaxedGameMatches<T>(
  items: readonly T[],
  query: string,
  toDoc: (item: T) => SearchDocumentInput,
  options: { minScore?: number; limit?: number } = {},
): T[] {
  const minScore = options.minScore ?? 0.45;
  const ranked = items
    .map((item, index) => ({ item, score: relaxedGameSimilarity(toDoc(item), query), index }))
    .filter(entry => entry.score >= minScore)
    .sort((a, b) => (b.score - a.score) || (a.index - b.index));
  const limited = typeof options.limit === 'number' ? ranked.slice(0, options.limit) : ranked;
  return limited.map(entry => entry.item);
}

/**
 * Search a game catalog using strict bilingual fuzzy ranking first, falling back to relaxed
 * partial-term / CJK similarity only for non-identifier queries that yield zero strict hits.
 */
export function searchGameCatalog<T extends GameCard>(
  games: readonly T[],
  query?: string,
  options: {
    locale?: string;
    toDoc?: (game: T) => SearchDocumentInput;
    relaxedMinScore?: number;
    relaxedLimit?: number;
  } = {},
): { matches: T[]; relaxed: boolean } {
  const needle = query?.trim() ?? '';
  if (!needle) {
    return { matches: [...games], relaxed: false };
  }
  const toDoc = options.toDoc ?? ((game: T) => buildGameCatalogSearchDocument(game, options.locale ?? ''));
  const primary = rankSearchResults(games, needle, toDoc).map(entry => entry.item);
  if (primary.length > 0) {
    return { matches: primary, relaxed: false };
  }
  const parsed = parseSearchQuery(needle);
  if (parsed.isIdentifier) {
    return { matches: [], relaxed: false };
  }
  const relaxed = rankRelaxedGameMatches(games, needle, toDoc, {
    minScore: options.relaxedMinScore ?? 0.9,
    limit: options.relaxedLimit,
  });
  return { matches: relaxed, relaxed: relaxed.length > 0 };
}
