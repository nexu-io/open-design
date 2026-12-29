import { readFile } from 'node:fs/promises';
import { communityHotPosts, communityHotTopics, type CommunityFeedItem } from '../../shared/game-community-feed.ts';
import { communityPackLocales, type CommunityLocalePack, type CommunityPage } from '../../shared/game-community-page.ts';
import { CloudError } from '../contracts/errors.ts';

const locales = new Set<string>(communityPackLocales);
const maxEntries = 4;
const maxBytes = 1024 * 1024;
const maxPackBytes = 512 * 1024;
const ttlMs = 5 * 60_000;

type CachedPack = { pack: CommunityLocalePack; bytes: number; expires: number };

// Charge UTF-8 bytes before parsing. Pending reads are bounded by the locale allowlist
// and remain coalesced even when another completed read evicts an older pack.
export function createCommunityPackReader(read: (locale: string) => Promise<Buffer>) {
  const cache = new Map<string, CachedPack>();
  const pending = new Map<string, Promise<CommunityLocalePack | undefined>>();
  let bytes = 0;

  async function load(locale: string) {
    const body = await read(locale);
    if (body.length > maxPackBytes) return;
    const pack = JSON.parse(body.toString('utf8')) as CommunityLocalePack;
    if (pack?.locale !== locale || !pack.items || !pack.topics) return;
    while (cache.size >= maxEntries || bytes + body.length > maxBytes) {
      const [oldest, entry] = cache.entries().next().value!;
      cache.delete(oldest);
      bytes -= entry.bytes;
    }
    cache.set(locale, { pack, bytes: body.length, expires: Date.now() + ttlMs });
    bytes += body.length;
    return pack;
  }

  return (locale: string) => {
    if (!locales.has(locale)) return;
    const entry = cache.get(locale);
    if (entry) {
      cache.delete(locale);
      if (entry.expires > Date.now()) {
        cache.set(locale, entry);
        return entry.pack;
      }
      bytes -= entry.bytes;
    }
    const current = pending.get(locale);
    if (current) return current;
    const task = load(locale).finally(() => pending.delete(locale));
    pending.set(locale, task);
    return task;
  };
}

const readPack = createCommunityPackReader(locale =>
  readFile(new URL('../../studio/src/motion/game/community-feed-locales/' + locale + '.json', import.meta.url)));

async function translations(locale: string, ids: Set<string>) {
  try {
    const pack = await readPack(locale);
    if (!pack) return;
    const { topics, items } = pack;
    return { locale, topics, items: Object.fromEntries([...ids].filter(id => Object.hasOwn(items, id)).map(id => [id, items[id]])) };
  } catch {
    // fail-open: Missing or invalid translations leave the bilingual feed available.
    return undefined;
  }
}

export function pageQuery(params: URLSearchParams) {
  if (!params.has('limit') && !params.has('offset') && !params.has('id')) return;
  const limit = Number(params.get('limit') ?? 10);
  const offset = Number(params.get('offset') ?? 0);
  const ids = params.getAll('id');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 30 || !Number.isSafeInteger(offset)
    || offset < 0 || ids.length > 30 || ids.some(id => !id)) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid community page', { status: 400 });
  }
  return { limit, offset, ids: new Set(ids), locale: params.get('locale') ?? 'en' };
}

export async function communityPage(all: CommunityFeedItem[], query: NonNullable<ReturnType<typeof pageQuery>>): Promise<CommunityPage> {
  const { limit, offset, ids, locale } = query;
  const list = ids.size ? all.filter(item => ids.has(item.id)) : all;
  const items = list.slice(offset, offset + limit);
  const selected = new Set(items.map(item => item.id));
  const board = (days: number) => {
    const posts = communityHotPosts(all, undefined, days);
    const topics = communityHotTopics(all, undefined, days);
    for (const post of posts) selected.add(post.id);
    for (const topic of topics) selected.add(topic.lead.id);
    return { posts, topics };
  };
  // The small ordered index preserves global filters, unread marks and deep links
  // without shipping the bodies (or translations) of offscreen posts.
  const overview = !offset && !ids.size ? {
    index: all.map(({ id, type, region, gamePlatform, topicId }) => ({ id, type, region, gamePlatform, topicId })),
    boards: { 7: board(7), 30: board(30) },
  } : undefined;
  return {
    items, overview, translations: await translations(locale, selected),
    nextOffset: offset + limit < list.length ? offset + limit : null,
  };
}
