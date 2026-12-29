import { useEffect, useMemo, useState } from 'react';
import { isValidCommunityItem, sanitizeCommunityItem } from '../../../../shared/game-community-contract';
import type { CommunityFeedFilters, CommunityFeedItem } from '../../../../shared/game-community-feed';
import type { CommunityPage } from '../../../../shared/game-community-page';
import { gameFetch } from '../../gameHostBoundary/api';
import { COMMUNITY_FEED_ENDPOINT } from './gameCommunityServer';

function initial(page: CommunityPage) {
  const items = new Map<string, CommunityFeedItem>();
  const include = (item: CommunityFeedItem) => {
    if (isValidCommunityItem(item)) items.set(item.id, sanitizeCommunityItem(item));
  };
  page.items.forEach(include);
  for (const board of Object.values(page.overview!.boards)) {
    board.posts.forEach(include);
    board.topics.forEach(topic => include(topic.lead));
  }
  return { items, translations: page.translations, page };
}

function facets(page: CommunityPage) {
  const { index } = page.overview!;
  const counts = { all: index.length, earnings: 0, platform: 0, howto: 0, trend: 0 };
  for (const row of index) counts[row.type]++;
  function ranked<T extends string>(values: T[]) {
    const frequencies = new Map<T, number>();
    for (const id of values) frequencies.set(id, (frequencies.get(id) ?? 0) + 1);
    return [...frequencies].sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
  }
  return {
    counts, ids: index.map(row => row.id),
    regions: ranked(index.map(row => row.region)).map(([id]) => id),
    communities: ranked(index.map(row => row.gamePlatform)).filter(([id]) => id !== 'multi').map(([id, count]) => ({ id, count })),
  };
}

export function useCommunityPages(page: CommunityPage | undefined, locale: string, filters: CommunityFeedFilters,
  visible: number, openId: string | null, suppressed: boolean) {
  const first = useMemo(() => page?.overview ? initial(page) : undefined, [page]);
  const summary = useMemo(() => page?.overview ? facets(page) : undefined, [page]);
  const [loaded, setLoaded] = useState<typeof first>();
  const current = loaded?.page === page ? loaded : first;
  const [failure, setFailure] = useState<string>();
  const { type, region, gamePlatform, topicId } = filters;
  const matches = useMemo(() => page?.overview?.index.filter(row =>
    (type === 'all' || row.type === type) && (region === 'all' || row.region === region)
    && (gamePlatform === 'all' || row.gamePlatform === gamePlatform)
    && (topicId === 'all' || row.topicId === topicId)) ?? [], [page, type, region, gamePlatform, topicId]);
  const rows = matches.slice(0, visible);
  const targets = rows.map(row => row.id);
  const index = page?.overview?.index;
  if (openId && index) {
    const post = index.find(row => row.id === openId);
    if (post) {
      targets.unshift(openId);
      const others = index.filter(row => row !== post);
      const related = [...others.filter(row => post.topicId && row.topicId === post.topicId),
        ...others.filter(row => row.gamePlatform === post.gamePlatform)];
      targets.push(...new Set(related.slice(0, 5).map(row => row.id)));
    }
  }
  const missing = [...new Set(targets.filter(id => !current?.items.has(id)))].slice(0, 10);
  const params = new URLSearchParams({ locale, limit: '10' });
  for (const id of missing) params.append('id', id);
  const query = missing.length ? params.toString() : '';
  const failed = Boolean(query && failure === query);
  useEffect(() => {
    if (!current || !query || failed || suppressed) return;
    const owner = new AbortController();
    async function request(previous: NonNullable<typeof current>) {
      const response = await gameFetch(COMMUNITY_FEED_ENDPOINT + '?' + query, {
        signal: AbortSignal.any([owner.signal, AbortSignal.timeout(15000)]),
      });
      if (!response.ok) throw new Error('Community page unavailable');
      const data: CommunityPage = await response.json();
      const items = new Map(previous.items);
      for (const item of data.items) if (isValidCommunityItem(item)) items.set(item.id, sanitizeCommunityItem(item));
      if (new URLSearchParams(query).getAll('id').some(id => !items.has(id))) throw new Error('Community page changed');
      const pack = data.translations;
      const prior = previous.translations;
      const translations = pack && pack.locale === locale
        ? { ...pack, items: { ...(prior?.locale === locale ? prior.items : {}), ...pack.items } } : prior;
      if (!owner.signal.aborted) setLoaded({ ...previous, items, translations });
    }
    void request(current).catch(() => { if (!owner.signal.aborted) setFailure(query); });
    return () => owner.abort();
  }, [current, query, locale, failed, suppressed]);
  if (!current || !summary) return;
  return {
    ...summary, count: matches.length, failed, retry: () => setFailure(undefined),
    pending: Boolean(query && !failed), translations: current.translations,
    shown: rows.flatMap(row => current.items.get(row.id) ?? []),
    source: index!.flatMap(row => current.items.get(row.id) ?? []),
  };
}
