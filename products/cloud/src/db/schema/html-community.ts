import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import type {
  HtmlCommunityItem,
  HtmlCommunityReactionId,
  HtmlCommunitySeoEnrichment,
  HtmlCommunityWebPublishRef,
  HtmlModerationPreflight,
  HtmlUserEngagementEvent,
  HtmlUserFollows,
} from '../../../shared/html-community.ts';

export const htmlCommunityDeployments = pgTable('html_community_deployments', {
  id: text('id').primaryKey(),
  authorId: text('author_id').notNull(),
  deployedAt: timestamp('deployed_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index('idx_html_community_deployments_author_time').on(table.authorId, table.deployedAt),
]);

export const htmlCommunitySubmissions = pgTable('html_community_submissions', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull(),
  authorId: text('author_id').notNull(),
  authorName: text('author_name').notNull(),
  authorHandle: text('author_handle'),
  authorAvatar: text('author_avatar'),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  category: varchar('category', { length: 32 }).notNull(),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  sourceKind: varchar('source_kind', { length: 32 }).notNull().default('user-published'),
  deploymentMode: varchar('deployment_mode', { length: 32 }).notNull().default('cloud'),
  shareUrl: text('share_url').notNull(),
  previewUrl: text('preview_url').notNull(),
  coverUrl: text('cover_url'),
  sourceRepoUrl: text('source_repo_url'),
  sourceLicense: text('source_license'),
  visibility: varchar('visibility', { length: 16 }).notNull().default('public'),
  moderationStatus: varchar('moderation_status', { length: 16 }).notNull().default('pending'),
  moderationReason: text('moderation_reason'),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  editorialRank: integer('editorial_rank'),
  showShareShell: boolean('show_share_shell').notNull().default(false),
  snapshotRevision: text('snapshot_revision'),
  contentFingerprint: text('content_fingerprint'),
  fileCount: integer('file_count').notNull().default(0),
  totalBytes: bigint('total_bytes', { mode: 'number' }).notNull().default(0),
  allowRemix: boolean('allow_remix').notNull().default(true),
  remixOfId: text('remix_of_id'),
  qualityScore: doublePrecision('quality_score').notNull().default(70),
  entryPath: text('entry_path'),
  webPublishJson: jsonb('web_publish_json').$type<HtmlCommunityWebPublishRef | null>(),
  preflightJson: jsonb('preflight_json').$type<HtmlModerationPreflight | null>(),
  seoEnrichmentJson: jsonb('seo_enrichment_json').$type<HtmlCommunitySeoEnrichment | null>(),
  i18nJson: jsonb('i18n_json').$type<HtmlCommunityItem['i18n'] | null>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('uq_html_community_submissions_slug').on(t.slug),
  index('idx_html_community_submissions_public_feed').on(t.visibility, t.moderationStatus, t.publishedAt),
  index('idx_html_community_submissions_author').on(t.authorId, t.updatedAt),
  index('idx_html_community_submissions_author_created').on(t.authorId, t.createdAt),
  index('idx_html_community_submissions_category').on(t.category, t.publishedAt),
]);

export const htmlCommunityStats = pgTable('html_community_stats', {
  itemId: text('item_id').primaryKey(),
  views: integer('views').notNull().default(0),
  plays: integer('plays').notNull().default(0),
  likes: integer('likes').notNull().default(0),
  remixes: integer('remixes').notNull().default(0),
  comments: integer('comments').notNull().default(0),
  shares: integer('shares').notNull().default(0),
  reactionsJson: jsonb('reactions_json').$type<Record<string, number>>().notNull().default({}),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const htmlCommunityComments = pgTable('html_community_comments', {
  id: text('id').primaryKey(),
  itemId: text('item_id').notNull(),
  parentId: text('parent_id'),
  authorId: text('author_id').notNull(),
  authorName: text('author_name').notNull(),
  body: text('body').notNull(),
  anchorX: doublePrecision('anchor_x'),
  anchorY: doublePrecision('anchor_y'),
  anchorLabel: text('anchor_label'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('idx_html_community_comments_item_created').on(t.itemId, t.createdAt),
]);

export const htmlCommunityProfiles = pgTable('html_community_profiles', {
  userId: text('user_id').primaryKey(),
  displayName: text('display_name').notNull(),
  handle: text('handle').notNull(),
  bio: text('bio').notNull().default(''),
  website: text('website'),
  avatarUrl: text('avatar_url'),
  coverUrl: text('cover_url'),
  coverPreset: varchar('cover_preset', { length: 32 }).notNull().default('aurora'),
  likedIds: jsonb('liked_ids').$type<string[]>().notNull().default([]),
  bookmarkedIds: jsonb('bookmarked_ids').$type<string[]>().notNull().default([]),
  notInterestedIds: jsonb('not_interested_ids').$type<string[]>().notNull().default([]),
  reactionsJson: jsonb('reactions_json').$type<Record<string, HtmlCommunityReactionId[]>>().notNull().default({}),
  followsJson: jsonb('follows_json').$type<HtmlUserFollows>().notNull().default({ categories: [], topics: [], authors: [] }),
  engagementsJson: jsonb('engagements_json').$type<HtmlUserEngagementEvent[]>().notNull().default([]),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const htmlCommunityModerationLog = pgTable('html_community_moderation_log', {
  id: uuid('id').defaultRandom().primaryKey(),
  itemId: text('item_id').notNull(),
  decision: varchar('decision', { length: 16 }).notNull(),
  reason: text('reason'),
  actorId: text('actor_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('idx_html_community_moderation_log_item').on(t.itemId, t.createdAt),
]);
