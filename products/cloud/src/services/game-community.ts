import { searchCommunityFeed, CommunityFeedQueryError, type CommunityFeedItem, type CommunityFeedQuery } from '../../shared/game-community-feed.ts';
import { communityPage, type pageQuery } from './game-community-page.ts';
import { and, count, eq, inArray, sql } from 'drizzle-orm';
import {
  communityReactionIds, followsInput, isCommunityFeedUnavailable, loadCommunityFeed, shownTotals,
} from '../../gateway/game-community.ts';
import { CloudError } from '../contracts/errors.ts';
import type { Database, DbExecutor } from '../db/client.ts';
import { communityFollows, communityMarks } from '../db/schema/community.ts';

type Counts = { likes: number; reactions: Record<string, number> };
type MarkSnapshot = { recorded: Record<string, Counts>; liked: string[]; reactions: Record<string, string[]> };
type Feed = Awaited<ReturnType<typeof loadFeed>>;
const GUEST_MARKS_TTL_MS = 10_000;
const newCounts = (): Counts => ({ likes: 0, reactions: Object.create(null) });

async function loadFeed() {
  try { return await loadCommunityFeed(); }
  catch (error) {
    if (isCommunityFeedUnavailable(error)) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Community feed unavailable', { status: 503 });
    }
    throw error;
  }
}

export async function queryHostedCommunityFeed(query: CommunityFeedQuery) {
  const feed = await loadFeed();
  try {
    return searchCommunityFeed(query, feed.items as unknown as CommunityFeedItem[], feed.source);
  } catch (error) {
    if (error instanceof CommunityFeedQueryError) throw new CloudError(error.field === 'id' ? 'NOT_FOUND' : 'INVALID_ARGUMENT', error.message);
    throw error;
  }
}

function invalid(message: string) {
  return new CloudError('INVALID_ARGUMENT', message, { status: 400, applied: false });
}

/** Counts are derived from the same unique account marks that power each viewer's selection. */
export class GameCommunityService {
  private db: Database;
  private guestMarks?: { feed: Feed; expiresAt: number; result: Promise<MarkSnapshot> };
  constructor(db: Database) { this.db = db; }

  private async marks(db: DbExecutor, userId: string | null, ids: string[]): Promise<MarkSnapshot> {
    const rows = ids.length ? await db.select({
      itemId: communityMarks.itemId,
      mark: communityMarks.mark,
      count: count(),
      mine: userId ? sql<boolean>`bool_or(${communityMarks.userId} = ${userId}::uuid)` : sql<boolean>`false`,
    }).from(communityMarks).where(inArray(communityMarks.itemId, ids))
      .groupBy(communityMarks.itemId, communityMarks.mark) : [];

    const recorded: Record<string, Counts> = Object.create(null);
    const liked: string[] = [];
    const reactions: Record<string, string[]> = Object.create(null);
    for (const row of rows) {
      const totals = recorded[row.itemId] ??= newCounts();
      if (row.mark === 'like') {
        totals.likes = row.count;
        if (row.mine) liked.push(row.itemId);
      } else {
        totals.reactions[row.mark] = row.count;
        if (row.mine) (reactions[row.itemId] ??= []).push(row.mark);
      }
    }
    return { recorded, liked, reactions };
  }

  private feedMarks(feed: Feed, userId: string | null) {
    const cached = this.guestMarks;
    if (!userId && cached?.feed === feed && cached.expiresAt > Date.now()) return cached.result;

    const result = this.marks(this.db, userId, feed.items.map(item => item.id));
    if (userId) return result;

    // Concurrent visitors share one query. Only a successful guest result lives beyond that query.
    const entry = { feed, result, expiresAt: Infinity };
    this.guestMarks = entry;
    result.then(
      () => { entry.expiresAt = Date.now() + GUEST_MARKS_TTL_MS; },
      () => { if (this.guestMarks === entry) this.guestMarks = undefined; },
    );
    return result;
  }

  async follows(userId: string | null) {
    const row = userId ? await this.db.query.communityFollows.findFirst({ where: eq(communityFollows.userId, userId) }) : null;
    return row?.follows ?? { communities: [], topics: [] };
  }

  async setFollows(userId: string, value: unknown) {
    let follows;
    try { follows = followsInput(value); }
    catch { throw invalid('Invalid community or topic identifiers'); }
    await this.db.insert(communityFollows).values({ userId, follows })
      .onConflictDoUpdate({ target: communityFollows.userId, set: { follows } });
    return follows;
  }

  async snapshot(userId: string | null, query?: ReturnType<typeof pageQuery>) {
    const feed = await loadFeed();
    const page = query && await communityPage(feed.items as unknown as CommunityFeedItem[], query);
    if (page && !page.overview) return { source: feed.source, generatedAt: feed.generatedAt, ...page };
    const [{ recorded, liked, reactions }, follows] = await Promise.all([
      this.feedMarks(feed, userId), this.follows(userId),
    ]);
    if (page) return {
      source: feed.source, generatedAt: feed.generatedAt, ...page, recorded,
      viewer: { liked, reactions, follows }, authenticated: Boolean(userId),
    };
    const totals = Object.fromEntries(feed.items.map(item => [item.id, shownTotals(item, recorded[item.id])]));
    return { ...feed, totals, recorded, viewer: { liked, reactions, follows }, authenticated: Boolean(userId) };
  }

  async setMark(userId: string, itemId: string, action: 'like' | 'reactions', body: Record<string, unknown>) {
    const mark = action === 'like' ? 'like' : body.reaction;
    const on = action === 'like' ? body.liked : body.on;
    if (typeof on !== 'boolean' || typeof mark !== 'string' || (action === 'reactions' && !communityReactionIds.has(mark))) {
      throw invalid('Invalid community reaction');
    }
    const item = (await loadFeed()).items.find(entry => entry.id === itemId);
    if (!item) throw new CloudError('NOT_FOUND', 'Unknown community item', { status: 404 });
    const result = await this.db.transaction(async tx => {
      if (on) await tx.insert(communityMarks).values({ userId, itemId, mark }).onConflictDoNothing();
      else await tx.delete(communityMarks).where(and(
        eq(communityMarks.userId, userId), eq(communityMarks.itemId, itemId), eq(communityMarks.mark, mark),
      ));
      const { recorded, liked, reactions } = await this.marks(tx, userId, [itemId]);
      const counts = recorded[itemId] ?? newCounts();
      const shown = shownTotals(item, counts);
      return action === 'like'
        ? { itemId, liked: liked.includes(itemId), likes: shown.likes, recordedLikes: counts.likes }
        : { itemId, mine: reactions[itemId] ?? [], reactions: shown.reactions, recordedReactions: counts.reactions };
    });
    this.guestMarks = undefined;
    return result;
  }
}
