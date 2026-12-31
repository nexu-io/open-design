import { randomUUID } from 'node:crypto';
import { HtmlCommunityError } from './policy.ts';
import { and, asc, desc, eq, gte, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  HTML_PROFILE_COVER_PRESETS,
  type HtmlCommunityItem,
  type HtmlCommunityModerationStatus,
  type HtmlCommunityStats,
  type HtmlCommunityVisibility,
  type HtmlProfileCoverPreset,
  type HtmlUserProfile,
} from '../../../shared/html-community.ts';
import { normalizeHtmlCategory } from './helpers.ts';
import type { Database, DbTransaction } from '../../db/client.ts';
import { asInsert, asUpdate } from '../../db/helpers.ts';
import {
  htmlCommunityComments,
  htmlCommunityDeployments,
  htmlCommunityModerationLog,
  htmlCommunityProfiles,
  htmlCommunityStats,
  htmlCommunitySubmissions,
} from '../../db/schema/html-community.ts';
import { users } from '../../db/schema/auth.ts';
import { gameWebPublications } from '../../db/schema/game-publications.ts';
import { htmlReviewCards } from '../../db/schema/html-review.ts';
import type { HtmlCommunityStorePort } from './ports.ts';

function emptyStats(): HtmlCommunityStats {
  return { views: 0, plays: 0, likes: 0, remixes: 0, comments: 0, shares: 0, reactions: {} };
}

function rowToItem(row: typeof htmlCommunitySubmissions.$inferSelect): HtmlCommunityItem {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    category: normalizeHtmlCategory(row.category),
    tags: Array.isArray(row.tags) ? row.tags : [],
    sourceKind: (row.sourceKind as HtmlCommunityItem['sourceKind']) || 'user-published',
    deploymentMode: (row.deploymentMode as HtmlCommunityItem['deploymentMode']) || 'cloud',
    shareUrl: row.shareUrl,
    previewUrl: row.previewUrl,
    coverUrl: row.coverUrl,
    sourceRepoUrl: row.sourceRepoUrl,
    sourceLicense: row.sourceLicense,
    authorId: row.authorId,
    authorName: row.authorName,
    authorHandle: row.authorHandle,
    authorAvatar: row.authorAvatar,
    visibility: (row.visibility as HtmlCommunityVisibility) || 'public',
    moderationStatus: (row.moderationStatus as HtmlCommunityModerationStatus) || 'pending',
    moderationReason: row.moderationReason,
    reviewedAt: row.reviewedAt ? row.reviewedAt.getTime() : null,
    editorialRank: row.editorialRank ?? null,
    showShareShell: Boolean(row.showShareShell),
    snapshotRevision: row.snapshotRevision ?? null,
    entryPath: row.entryPath ?? null,
    preflight: row.preflightJson ?? undefined,
    i18n: row.i18nJson ?? undefined,
    seoEnrichment: row.seoEnrichmentJson ?? undefined,
    allowRemix: row.allowRemix,
    remixOfId: row.remixOfId,
    qualityScore: row.qualityScore,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
    publishedAt: row.publishedAt.getTime(),
    stats: emptyStats(),
    webPublish: row.webPublishJson ?? undefined,
  };
}

function rowToProfile(row: typeof htmlCommunityProfiles.$inferSelect): HtmlUserProfile {
  const preset = (HTML_PROFILE_COVER_PRESETS as readonly string[]).includes(row.coverPreset)
    ? (row.coverPreset as HtmlProfileCoverPreset)
    : 'aurora';
  const rawFollows = row.followsJson ?? { categories: [], topics: [], authors: [] };
  return {
    viewerId: row.userId,
    displayName: row.displayName,
    handle: row.handle,
    bio: row.bio,
    website: row.website,
    avatarUrl: row.avatarUrl,
    coverUrl: row.coverUrl,
    coverPreset: preset,
    follows: {
      categories: Array.isArray(rawFollows.categories) ? rawFollows.categories : [],
      topics: Array.isArray(rawFollows.topics) ? rawFollows.topics : [],
      authors: Array.isArray(rawFollows.authors) ? rawFollows.authors : [],
    },
    likedIds: Array.isArray(row.likedIds) ? row.likedIds : [],
    bookmarkedIds: Array.isArray(row.bookmarkedIds) ? row.bookmarkedIds : [],
    notInterestedIds: Array.isArray(row.notInterestedIds) ? row.notInterestedIds : [],
    reactions: row.reactionsJson && typeof row.reactionsJson === 'object' ? row.reactionsJson : {},
    engagements: Array.isArray(row.engagementsJson) ? row.engagementsJson : [],
    updatedAt: row.updatedAt.getTime(),
  };
}

function rowToStats(row: typeof htmlCommunityStats.$inferSelect): HtmlCommunityStats {
  return {
    views: row.views,
    plays: row.plays,
    likes: row.likes,
    remixes: row.remixes,
    comments: row.comments,
    shares: row.shares,
    reactions: row.reactionsJson && typeof row.reactionsJson === 'object' ? row.reactionsJson : {},
  };
}

type DbExecutor = Pick<Database, 'select' | 'insert' | 'update' | 'delete' | 'execute'> & {
  transaction?: Database['transaction'];
};

function createStoreOnExecutor(exec: DbExecutor, inTransaction: boolean): HtmlCommunityStorePort {
  const store: HtmlCommunityStorePort = {
    async listPublicSubmissions(limit = 500) {
      const safeLimit = Math.min(2000, Math.max(1, limit));
      const rows = await exec
        .select()
        .from(htmlCommunitySubmissions)
        .where(and(
          eq(htmlCommunitySubmissions.visibility, 'public'),
          inArray(htmlCommunitySubmissions.moderationStatus, ['approved', 'featured']),
        ))
        .orderBy(desc(htmlCommunitySubmissions.publishedAt))
        .limit(safeLimit);
      return rows.map(rowToItem);
    },

    async listAuthorSubmissions(authorId, limit = 200) {
      const safeLimit = Math.min(1000, Math.max(1, limit));
      const rows = await exec
        .select()
        .from(htmlCommunitySubmissions)
        .where(eq(htmlCommunitySubmissions.authorId, authorId))
        .orderBy(desc(htmlCommunitySubmissions.updatedAt))
        .limit(safeLimit);
      return rows.map(rowToItem);
    },

    async findPublicationOwner(slug) {
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(slug)) return null;
      // Submissions belong to the account ID when there is one, as in resolveHtmlCloudViewer.
      const [row] = await exec
        .select({ owner: sql<string>`coalesce(${users.appUserId}, ${users.id}::text)` })
        .from(gameWebPublications)
        .innerJoin(users, eq(users.id, gameWebPublications.ownerId))
        .where(and(eq(gameWebPublications.slug, slug), eq(gameWebPublications.status, 'published')));
      return row?.owner ?? null;
    },

    async getSubmissionsByIds(ids) {
      const uniqueIds = [...new Set(ids.filter(Boolean))];
      if (uniqueIds.length === 0) return [];
      const rows = await exec
        .select()
        .from(htmlCommunitySubmissions)
        .where(inArray(htmlCommunitySubmissions.id, uniqueIds));
      return rows.map(rowToItem);
    },

    async listModerationQueue(options) {
      const limit = Math.min(500, Math.max(1, options?.limit ?? 100));
      const whereClause = options?.status
        ? eq(htmlCommunitySubmissions.moderationStatus, options.status)
        : inArray(htmlCommunitySubmissions.moderationStatus, ['pending', 'approved', 'featured', 'rejected', 'taken_down']);
      const rows = await exec
        .select()
        .from(htmlCommunitySubmissions)
        .where(whereClause)
        .orderBy(desc(htmlCommunitySubmissions.updatedAt))
        .limit(limit);
      return rows.map(rowToItem);
    },

    async countPendingModeration() {
      const [row] = await exec
        .select({ count: sql<number>`count(*)::int` })
        .from(htmlCommunitySubmissions)
        .where(and(
          eq(htmlCommunitySubmissions.visibility, 'public'),
          eq(htmlCommunitySubmissions.moderationStatus, 'pending'),
        ));
      return Number(row?.count ?? 0);
    },

    async recordDeployment(authorId) {
      await exec.insert(htmlCommunityDeployments).values({ id: randomUUID(), authorId });
    },

    async countAuthorDailyDeploys(authorId, sinceMs) {
      const [row] = await exec
        .select({ count: sql<number>`count(*)::int` })
        .from(htmlCommunityDeployments)
        .where(and(
          eq(htmlCommunityDeployments.authorId, authorId),
          gte(htmlCommunityDeployments.deployedAt, new Date(sinceMs)),
        ));
      return Number(row?.count ?? 0);
    },

    async countAuthorPublicLinks(authorId) {
      const [row] = await exec
        .select({ count: sql<number>`count(*)::int` })
        .from(htmlCommunitySubmissions)
        .where(and(
          eq(htmlCommunitySubmissions.authorId, authorId),
          eq(htmlCommunitySubmissions.visibility, 'public'),
          ne(htmlCommunitySubmissions.moderationStatus, 'taken_down'),
        ));
      return Number(row?.count ?? 0);
    },

    async withFingerprintLock(fingerprint, fn) {
      if (!inTransaction) throw new Error('Publication requires a transaction');
      // Use the two-key namespace so content locks are independent of author locks.
      await exec.execute(sql`SELECT pg_advisory_xact_lock(hashtext('html_community_content'), hashtext(${fingerprint}))`);
      return fn();
    },

    async hasDuplicateFingerprint(fingerprint, excludeId) {
      const conditions = [eq(htmlCommunitySubmissions.contentFingerprint, fingerprint)];
      if (excludeId) conditions.push(ne(htmlCommunitySubmissions.id, excludeId));
      const [row] = await exec
        .select({ id: htmlCommunitySubmissions.id })
        .from(htmlCommunitySubmissions)
        .where(and(...conditions))
        .limit(1);
      return Boolean(row);
    },

    async getSubmission(idOrSlug) {
      const [byId] = await exec
        .select()
        .from(htmlCommunitySubmissions)
        .where(eq(htmlCommunitySubmissions.id, idOrSlug))
        .limit(1);
      if (byId) return rowToItem(byId);
      const [bySlug] = await exec
        .select()
        .from(htmlCommunitySubmissions)
        .where(eq(htmlCommunitySubmissions.slug, idOrSlug))
        .limit(1);
      return bySlug ? rowToItem(bySlug) : null;
    },

    async listSeoReviews(limit, offset) {
      const table = htmlCommunitySubmissions;
      const rows = await exec.select().from(table)
        .where(and(
          eq(table.visibility, 'public'),
          inArray(table.moderationStatus, ['approved', 'featured']),
          sql`${table.seoEnrichmentJson}->'review'->>'status' = 'pending'`,
        ))
        .orderBy(asc(table.updatedAt), asc(table.id)).limit(limit).offset(offset);
      return rows.map(rowToItem);
    },

    async updateSeoDraft(expected, draft, approvedAt) {
      const table = htmlCommunitySubmissions;
      const [row] = await exec.update(table)
        .set(asUpdate(table, {
          seoEnrichmentJson: draft,
          ...(approvedAt ? { moderationStatus: 'approved', reviewedAt: new Date(approvedAt), updatedAt: new Date(approvedAt) } : {}),
        }))
        .where(and(
          eq(table.id, expected.id),
          expected.seoEnrichment ? eq(table.seoEnrichmentJson, expected.seoEnrichment) : isNull(table.seoEnrichmentJson),
          eq(table.updatedAt, new Date(expected.updatedAt)),
          sql`${table.snapshotRevision} is not distinct from ${expected.snapshotRevision ?? null}`,
          eq(table.visibility, expected.visibility),
          eq(table.moderationStatus, expected.moderationStatus),
        ))
        .returning();
      return row ? rowToItem(row) : null;
    },

    async upsertSubmission({ expected, ...item }, actor = 'owner') {
      const payload = {
        id: item.id,
        slug: item.slug,
        authorId: item.authorId,
        authorName: item.authorName,
        authorHandle: item.authorHandle ?? null,
        authorAvatar: item.authorAvatar ?? null,
        title: item.title,
        description: item.description,
        category: item.category,
        tags: item.tags,
        sourceKind: item.sourceKind,
        deploymentMode: item.deploymentMode,
        shareUrl: item.shareUrl,
        previewUrl: item.previewUrl,
        coverUrl: item.coverUrl ?? null,
        sourceRepoUrl: item.sourceRepoUrl ?? null,
        sourceLicense: item.sourceLicense ?? null,
        visibility: item.visibility,
        moderationStatus: item.moderationStatus,
        moderationReason: item.moderationReason ?? null,
        reviewedAt: item.reviewedAt ? new Date(item.reviewedAt) : null,
        editorialRank: item.editorialRank ?? null,
        showShareShell: Boolean(item.showShareShell),
        snapshotRevision: item.snapshotRevision ?? null,
        contentFingerprint: item.snapshotRevision ?? null,
        fileCount: item.webPublish?.fileCount ?? item.preflight?.fileCount ?? 0,
        totalBytes: item.webPublish?.totalBytes ?? item.preflight?.totalBytes ?? 0,
        allowRemix: item.allowRemix,
        remixOfId: item.remixOfId ?? null,
        qualityScore: item.qualityScore,
        entryPath: item.entryPath ?? null,
        webPublishJson: item.webPublish ?? null,
        preflightJson: item.preflight ?? null,
        i18nJson: item.i18n ?? null,
        createdAt: new Date(item.createdAt),
        updatedAt: new Date(item.updatedAt),
        publishedAt: new Date(item.publishedAt),
      };
      const table = htmlCommunitySubmissions;
      // PostgreSQL rechecks the condition under the row lock after any competing write.
      const review = {
        moderationStatus: payload.moderationStatus,
        moderationReason: payload.moderationReason,
        reviewedAt: payload.reviewedAt,
        editorialRank: payload.editorialRank,
        preflightJson: payload.preflightJson,
        updatedAt: payload.updatedAt,
      };
      if (!expected && actor === 'moderator') throw new HtmlCommunityError(409, 'SUBMISSION_CHANGED', 'Refresh the submission before review.');
      const changes = asUpdate(table, actor === 'moderator' ? review : {
        ...review,
        title: payload.title, description: payload.description, category: payload.category, tags: payload.tags,
        shareUrl: payload.shareUrl, previewUrl: payload.previewUrl, coverUrl: payload.coverUrl,
        sourceRepoUrl: payload.sourceRepoUrl, sourceLicense: payload.sourceLicense,
        visibility: payload.visibility, showShareShell: payload.showShareShell,
        snapshotRevision: payload.snapshotRevision, contentFingerprint: payload.contentFingerprint,
        fileCount: payload.fileCount, totalBytes: payload.totalBytes, allowRemix: payload.allowRemix,
        qualityScore: payload.qualityScore, entryPath: payload.entryPath, webPublishJson: payload.webPublishJson,
        seoEnrichmentJson: null, i18nJson: payload.i18nJson ?? table.i18nJson, publishedAt: payload.publishedAt,
      });
      const version = expected ?? item;
      const matches = and(
        eq(table.id, version.id), eq(table.updatedAt, new Date(version.updatedAt)),
        eq(table.visibility, version.visibility), eq(table.moderationStatus, version.moderationStatus),
        sql`${table.snapshotRevision} is not distinct from ${version.snapshotRevision ?? null}`,
        actor === 'owner' ? ne(table.moderationStatus, 'taken_down') : undefined,
      );
      const saved = expected
        ? await exec.update(table).set(changes).where(matches).returning()
        : await exec.insert(table).values(asInsert(table, payload))
          .onConflictDoUpdate({ target: table.id, set: changes, setWhere: matches }).returning();
      if (saved[0]) return rowToItem(saved[0]);
      if (actor === 'owner') {
        const [current] = await exec.select({ status: table.moderationStatus }).from(table).where(eq(table.id, item.id));
        if (current?.status === 'taken_down') throw new HtmlCommunityError(410, 'PUBLICATION_TAKEN_DOWN', 'Publication unavailable.');
      }
      throw new HtmlCommunityError(409, 'SUBMISSION_CHANGED', 'The submission changed. Refresh and try again.');
    },

    async enqueueReviewCard(submissionId, version, screening) {
      await exec.insert(htmlReviewCards).values(asInsert(htmlReviewCards, {
        submissionId, version,
        // Recover a screening job if the API process exits before its finalizer.
        ...(screening ? { status: 'screening', nextAttemptAt: sql`now() + interval '10 minutes'` } : {}),
      })).onConflictDoNothing({ target: [htmlReviewCards.submissionId, htmlReviewCards.version] });
    },

    async finishReviewScreening(submissionId, version, superseded) {
      await exec.update(htmlReviewCards).set(asUpdate(htmlReviewCards, {
        status: superseded ? 'closed' : 'ready', screeningHint: superseded ? null : 'incomplete', nextAttemptAt: sql`now()`,
      }))
        .where(and(eq(htmlReviewCards.submissionId, submissionId), eq(htmlReviewCards.version, version),
          eq(htmlReviewCards.status, 'screening')));
    },

    async deleteSubmission(id) {
      const perform = async (tx: DbExecutor): Promise<boolean> => {
        await tx.delete(htmlCommunityComments).where(eq(htmlCommunityComments.itemId, id));
        await tx.delete(htmlCommunityStats).where(eq(htmlCommunityStats.itemId, id));
        const deleted = await tx
          .delete(htmlCommunitySubmissions)
          .where(and(eq(htmlCommunitySubmissions.id, id), ne(htmlCommunitySubmissions.moderationStatus, 'taken_down')))
          .returning({ id: htmlCommunitySubmissions.id });
        if (!deleted.length) throw new HtmlCommunityError(410, 'PUBLICATION_TAKEN_DOWN', 'Publication unavailable.');
        return true;
      };
      if (!inTransaction && exec.transaction) {
        return exec.transaction(async (tx) => perform(tx as unknown as DbExecutor));
      }
      return perform(exec);
    },

    async getStatsByIds(itemIds) {
      const uniqueIds = [...new Set(itemIds.filter(Boolean))];
      const map = new Map<string, HtmlCommunityStats>();
      if (uniqueIds.length === 0) return map;
      const rows = await exec
        .select()
        .from(htmlCommunityStats)
        .where(inArray(htmlCommunityStats.itemId, uniqueIds));
      for (const row of rows) map.set(row.itemId, rowToStats(row));
      return map;
    },

    async getStats(itemId) {
      const [row] = await exec
        .select()
        .from(htmlCommunityStats)
        .where(eq(htmlCommunityStats.itemId, itemId))
        .limit(1);
      return row ? rowToStats(row) : null;
    },

    async incrementStats(itemId, delta) {
      const dv = Math.trunc(delta.views ?? 0);
      const dp = Math.trunc(delta.plays ?? 0);
      const dl = Math.trunc(delta.likes ?? 0);
      const dr = Math.trunc(delta.remixes ?? 0);
      const dc = Math.trunc(delta.comments ?? 0);
      const ds = Math.trunc(delta.shares ?? 0);
      const initialReactions: Record<string, number> =
        delta.reactionDelta && delta.reactionDelta.delta > 0
          ? { [delta.reactionDelta.id]: Math.trunc(delta.reactionDelta.delta) }
          : {};
      const reactionKey = delta.reactionDelta?.id;
      const reactionStep = delta.reactionDelta ? Math.trunc(delta.reactionDelta.delta) : 0;

      const nextReactionsSql = reactionKey && reactionStep !== 0
        ? sql`jsonb_set(
            ${htmlCommunityStats.reactionsJson},
            ARRAY[${reactionKey}],
            to_jsonb(GREATEST(0, COALESCE((${htmlCommunityStats.reactionsJson} ->> ${reactionKey})::int, 0) + ${reactionStep})),
            true
          )`
        : htmlCommunityStats.reactionsJson;

      const [updated] = await exec
        .insert(htmlCommunityStats)
        .values(asInsert(htmlCommunityStats, {
          itemId,
          views: Math.max(0, dv),
          plays: Math.max(0, dp),
          likes: Math.max(0, dl),
          remixes: Math.max(0, dr),
          comments: Math.max(0, dc),
          shares: Math.max(0, ds),
          reactionsJson: initialReactions,
          updatedAt: new Date(),
        }))
        .onConflictDoUpdate({
          target: htmlCommunityStats.itemId,
          set: asUpdate(htmlCommunityStats, {
            views: sql`GREATEST(0, ${htmlCommunityStats.views} + ${dv})`,
            plays: sql`GREATEST(0, ${htmlCommunityStats.plays} + ${dp})`,
            likes: sql`GREATEST(0, ${htmlCommunityStats.likes} + ${dl})`,
            remixes: sql`GREATEST(0, ${htmlCommunityStats.remixes} + ${dr})`,
            comments: sql`GREATEST(0, ${htmlCommunityStats.comments} + ${dc})`,
            shares: sql`GREATEST(0, ${htmlCommunityStats.shares} + ${ds})`,
            reactionsJson: nextReactionsSql,
            updatedAt: sql`now()`,
          }),
        })
        .returning();
      return updated ? rowToStats(updated) : emptyStats();
    },

    async listComments(itemId) {
      const rows = await exec
        .select()
        .from(htmlCommunityComments)
        .where(eq(htmlCommunityComments.itemId, itemId))
        .orderBy(asc(htmlCommunityComments.createdAt))
        .limit(500);
      return rows.map((row) => ({
        id: row.id,
        itemId: row.itemId,
        parentId: row.parentId,
        authorId: row.authorId,
        authorName: row.authorName,
        body: row.body,
        anchor:
          typeof row.anchorX === 'number' && typeof row.anchorY === 'number'
            ? { x: row.anchorX, y: row.anchorY, ...(row.anchorLabel ? { label: row.anchorLabel } : {}) }
            : null,
        createdAt: row.createdAt.getTime(),
      }));
    },

    async insertComment(comment) {
      await exec.insert(htmlCommunityComments).values(asInsert(htmlCommunityComments, {
        id: comment.id,
        itemId: comment.itemId,
        parentId: comment.parentId ?? null,
        authorId: comment.authorId,
        authorName: comment.authorName,
        body: comment.body,
        anchorX: comment.anchor?.x ?? null,
        anchorY: comment.anchor?.y ?? null,
        anchorLabel: comment.anchor?.label ?? null,
        createdAt: new Date(comment.createdAt),
      }));
      return comment;
    },

    async getProfile(userId) {
      const [row] = await exec
        .select()
        .from(htmlCommunityProfiles)
        .where(eq(htmlCommunityProfiles.userId, userId))
        .limit(1);
      return row ? rowToProfile(row) : null;
    },

    async saveProfile(profile) {
      const attempt = async (db: DbExecutor, handle: string) => {
        const payload = {
          userId: profile.viewerId,
          displayName: profile.displayName,
          handle,
          bio: profile.bio,
          website: profile.website ?? null,
          avatarUrl: profile.avatarUrl ?? null,
          coverUrl: profile.coverUrl ?? null,
          coverPreset: profile.coverPreset ?? 'aurora',
          likedIds: profile.likedIds,
          bookmarkedIds: profile.bookmarkedIds,
          notInterestedIds: profile.notInterestedIds,
          reactionsJson: profile.reactions,
          followsJson: profile.follows,
          engagementsJson: profile.engagements.slice(-200),
          updatedAt: new Date(profile.updatedAt),
        };
        await db
          .insert(htmlCommunityProfiles)
          .values(asInsert(htmlCommunityProfiles, payload))
          .onConflictDoUpdate({
            target: htmlCommunityProfiles.userId,
            set: asUpdate(htmlCommunityProfiles, {
              displayName: payload.displayName,
              handle: payload.handle,
              bio: payload.bio,
              website: payload.website,
              avatarUrl: payload.avatarUrl,
              coverUrl: payload.coverUrl,
              coverPreset: payload.coverPreset,
              likedIds: payload.likedIds,
              bookmarkedIds: payload.bookmarkedIds,
              notInterestedIds: payload.notInterestedIds,
              reactionsJson: payload.reactionsJson,
              followsJson: payload.followsJson,
              engagementsJson: payload.engagementsJson,
              updatedAt: payload.updatedAt,
            }),
          });
        return { ...profile, handle };
      };

      try {
        // Keep the parent transaction usable if the preferred handle is already taken.
        if (inTransaction && exec.transaction) {
          return await exec.transaction(tx => attempt(tx as unknown as DbExecutor, profile.handle));
        }
        return await attempt(exec, profile.handle);
      } catch (err) {
        const code = (err as { code?: string; cause?: { code?: string } })?.code
          ?? (err as { cause?: { code?: string } })?.cause?.code;
        if (code === '23505') {
          const suffix = profile.viewerId.replace(/[^a-z0-9]/gi, '').slice(-5) || 'user';
          const fallbackHandle = `${profile.handle.slice(0, 25)}-${suffix}`;
          try {
            return await attempt(exec, fallbackHandle);
          } catch (retryError) {
            const failure = retryError as { code?: string; cause?: { code?: string } };
            if ((failure.code ?? failure.cause?.code) === '23505') {
              throw new HtmlCommunityError(409, 'HANDLE_TAKEN', 'That handle is already in use. Choose another handle.');
            }
            throw retryError;
          }
        }
        throw err;
      }
    },

    async withUserLock<T>(userId: string, fn: (scopedStore: HtmlCommunityStorePort) => Promise<T>): Promise<T> {
      if (inTransaction || !exec.transaction) return fn(store);
      return exec.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`html_community_user:${userId}`}))`);
        return fn(createStoreOnExecutor(tx as unknown as DbExecutor, true));
      });
    },

    async withModerationTransaction(fn) {
      if (inTransaction) return fn(store);
      if (!exec.transaction) throw new Error('Moderation requires a transaction');
      return exec.transaction(tx => fn(createTransactionalHtmlCommunityStore(tx)));
    },

    async appendModerationLog(entry) {
      await exec.insert(htmlCommunityModerationLog).values(asInsert(htmlCommunityModerationLog, {
        itemId: entry.itemId,
        decision: entry.decision,
        reason: entry.reason,
        actorId: entry.actorId,
      }));
    },
  };
  return store;
}

export function createPgHtmlCommunityStore(db: Database): HtmlCommunityStorePort {
  return createStoreOnExecutor(db, false);
}

export function createTransactionalHtmlCommunityStore(tx: DbTransaction): HtmlCommunityStorePort {
  return createStoreOnExecutor(tx as DbExecutor, true);
}
