import { createHash, timingSafeEqual } from 'node:crypto';
import { type HtmlCommunityItem, type HtmlCommunityModerationStatus } from '../../../shared/html-community.ts';
import { previewSettings, reviewSettings, type ReviewConfig, type ReviewResult } from './review-card.ts';
import { requireIndependentReviewer, reviewerAccounts } from './reviewer-accounts.ts';
import { createReviewerPreview } from './reviewer-preview.ts';
import { createCloudHtmlCatalog } from './curated-catalog.ts';
import {
  queuePendingReview,
  retainListingReview,
  readReviewSource,
  createHtmlCommunityPolicy,
  HtmlCommunityError,
  reviewedPreflight,
  snapshotTarget,
} from './policy.ts';
import { acceptsSeoDraft, currentSeoDraft, displayHtmlItem, seoVersion, stageSeoDraft } from './seo-review.ts';
import { warnSeo } from './seo-client.ts';
import { applySeoEnrichmentToItem, enrichHtmlSubmissionSeo, type HtmlSeoLlmConfig } from './seo-enrichment.ts';
import type {
  HtmlArtifactPublisherPort,
  HtmlCatalogPort,
  HtmlCommunityStorePort,
  HtmlModerationDecision,
  HtmlPolicyPort,
} from './ports.ts';

export abstract class HtmlModerationService {
  protected readonly enqueueReview?: typeof queuePendingReview;
  readonly isolatedPreview: ReturnType<typeof createReviewerPreview>;
  /** Set only when the Feishu review flow is configured as well. */
  readonly reviewerPreview: ReturnType<typeof createReviewerPreview>;
  protected readonly store: HtmlCommunityStorePort;
  protected readonly publisher: HtmlArtifactPublisherPort;
  protected readonly policy: HtmlPolicyPort;
  protected readonly catalog: HtmlCatalogPort;
  private readonly adminToken?: string;
  private readonly cardReviewers: Map<string, string>;
  protected readonly seoLlmConfig?: HtmlSeoLlmConfig;

  constructor(options: {
    store: HtmlCommunityStorePort;
    publisher: HtmlArtifactPublisherPort;
    policy?: HtmlPolicyPort;
    catalog?: HtmlCatalogPort;
    adminToken?: string;
    reviewConfig?: ReviewConfig;
    reviewLogger?: Parameters<typeof reviewSettings>[1];
    seoLlmConfig?: HtmlSeoLlmConfig;
  }) {
    this.store = options.store;
    const accounts = reviewerAccounts(options.reviewConfig?.HTML_COMMUNITY_REVIEWER_ACCOUNTS);
    this.cardReviewers = new Map(accounts.flatMap(row => row.openId ? [[row.openId, row.userId] as const] : []));
    const review = options.reviewConfig && reviewSettings(options.reviewConfig, options.reviewLogger);
    this.isolatedPreview = createReviewerPreview(this.store, options.reviewConfig && previewSettings(options.reviewConfig));
    this.reviewerPreview = review ? this.isolatedPreview : null;
    if (this.reviewerPreview) this.enqueueReview = queuePendingReview;
    this.publisher = options.publisher;
    this.policy = options.policy ?? createHtmlCommunityPolicy();
    this.catalog = options.catalog ?? createCloudHtmlCatalog();
    this.adminToken = options.adminToken?.trim() || undefined;
    this.seoLlmConfig = options.seoLlmConfig;
  }

  protected scheduleSeoEnrichment(item: HtmlCommunityItem, htmlSource?: string | null, screening = false): void {
    const task = this.runSeoEnrichment(item, htmlSource, screening ? 'screening' : 'automatic');
    if (!screening || !this.enqueueReview) {
      void task.catch(() => warnSeo('background'));
      return;
    }
    const version = seoVersion(item);
    let superseded = false;
    void task.then(result => { superseded = seoVersion(result) !== version; })
      .finally(() => this.store.finishReviewScreening(item.id, version, superseded))
      .catch(() => warnSeo('background'));
  }

  private async runSeoEnrichment(
    item: HtmlCommunityItem,
    htmlSource: string | null | undefined,
    trigger: 'automatic' | 'screening' | 'admin',
  ): Promise<HtmlCommunityItem> {
    const screening = trigger === 'screening';
    const manual = trigger === 'admin';
    const eligible = (row: HtmlCommunityItem) => screening
      ? row.visibility === 'public' && row.moderationStatus === 'pending' : acceptsSeoDraft(row);
    if (!eligible(item)) return item;
    const resolvedHtml = htmlSource || await readReviewSource(item, this.publisher);
    const current = await this.store.getSubmission(item.id);
    if (!current || current.id !== item.id) {
      throw new HtmlCommunityError(404, 'NOT_FOUND', 'Submission not found');
    }
    if (!eligible(current) || current.updatedAt !== item.updatedAt ||
        current.snapshotRevision !== item.snapshotRevision || current.moderationStatus !== item.moderationStatus) return current;
    const version = seoVersion(current);
    const hash = createHash('sha256').update(JSON.stringify([
      current.title, current.description, current.category, current.tags, resolvedHtml,
    ])).digest('hex');
    if (!manual && current.seoEnrichment?.contentHash === hash) return current;
    let denied = false;
    const result = await enrichHtmlSubmissionSeo(
      {
        title: current.title,
        description: current.description,
        category: current.category,
        tags: current.tags,
        authorName: current.authorName,
        htmlSource: resolvedHtml,
      },
      {
        ...this.seoLlmConfig,
        beforeRequest: async (retry) => {
          denied = true;
          if (!current.authorId || !await this.seoLlmConfig?.reserve?.(current.authorId, current.id, hash, retry || manual)) return false;
          const fresh = await this.store.getSubmission(current.id);
          denied = !fresh || fresh.id !== current.id || !eligible(fresh) ||
            seoVersion(fresh) !== version;
          return !denied;
        },
      },
    );
    if (denied) return current;
    if (current.seoEnrichment?.source === 'llm' && result.enrichment.source !== 'llm' &&
        this.seoLlmConfig?.enabled) return current;
    result.enrichment.contentHash = hash;
    const { moderationHint, source } = result.enrichment;
    if (screening && source === 'llm' && (moderationHint === 'review' || moderationHint === 'thin')) {
      return retainListingReview(this.store, current, moderationHint, this.enqueueReview);
    }
    if (screening && (result.enrichment.source !== 'llm' || result.enrichment.partial ||
        result.enrichment.moderationHint !== 'clean' || result.enrichment.failureReason)) return current;
    const approvedAt = screening ? Math.max(Date.now(), current.updatedAt + 1) : undefined;
    const target = approvedAt ? { ...current, moderationStatus: 'approved' as const, updatedAt: approvedAt } : current;
    const draft = stageSeoDraft(target, applySeoEnrichmentToItem(target, result).seoEnrichment!);
    const saved = await this.store.updateSeoDraft(current, draft, approvedAt);
    if (saved) return saved;
    const latest = await this.store.getSubmission(item.id);
    if (!latest || latest.id !== item.id) {
      throw new HtmlCommunityError(404, 'NOT_FOUND', 'Submission not found');
    }
    return latest;
  }

  async listSeoReviews(providedToken: string | undefined, offset = 0) {
    this.assertAdminToken(providedToken);
    const rows = await this.store.listSeoReviews(51, offset);
    const items = rows.slice(0, 50).flatMap(item => {
      const current = currentSeoDraft(item);
      if (current?.review.status !== 'pending') return [];
      const { version, digest, reasons } = current.review;
      const { seoTitle, seoDescription, seoOverview, suggestedTags, suggestedCategory, faqs, suggestedTranslations } = current.fields;
      return [{
        id: item.id, title: item.title, version, digest, reasons,
        draft: { seoTitle, seoDescription, seoOverview, suggestedCategory, suggestedTags, faqs, suggestedTranslations },
      }];
    });
    return { items, nextOffset: rows.length > 50 ? offset + 50 : null };
  }

  async reviewSeoDraft(input: {
    actorId: string; providedToken?: string; id: string; version: string; digest: string; decision: 'approved' | 'rejected';
  }) {
    this.assertAdminToken(input.providedToken);
    return this.store.withModerationTransaction(async store => {
      const item = await store.getSubmission(input.id);
      if (item) requireIndependentReviewer(item, input.actorId);
      const current = item && currentSeoDraft(item);
      const stale = () => new HtmlCommunityError(409, 'STALE_REVIEW', 'Refresh the review queue');
      if (!item || item.id !== input.id || !current || current.review.version !== input.version ||
          current.review.digest !== input.digest) throw stale();
      const withdrawal = input.decision === 'rejected' && current.review.status === 'approved';
      if (current.review.status !== 'pending' && !withdrawal) throw stale();
      const saved = await store.updateSeoDraft(item, {
        ...current.fields, review: { ...current.review, status: input.decision },
      });
      if (!saved) throw stale();
      await store.appendModerationLog({
        itemId: item.id, decision: input.decision, actorId: input.actorId, reason: 'SEO draft ' + input.digest,
      });
      return { id: item.id, decision: input.decision };
    });
  }

  async enrichSubmissionSeo(options: {
    itemId: string;
    providedToken?: string;
    htmlSource?: string | null;
    refresh?: boolean;
  }): Promise<{ submission: HtmlCommunityItem }> {
    this.assertAdminToken(options.providedToken);
    const existing = await this.store.getSubmission(options.itemId);
    if (!existing) {
      throw new HtmlCommunityError(404, 'NOT_FOUND', 'Submission not found');
    }
    const submission = await this.runSeoEnrichment(existing, options.htmlSource, options.refresh ? 'admin' : 'automatic');
    return { submission };
  }

  assertAdminToken(providedToken: string | undefined): void {
    if (!this.adminToken) throw new HtmlCommunityError(403, 'MODERATION_NOT_CONFIGURED', 'Moderation token is not configured');
    const actual = Buffer.from(providedToken?.trim() ?? '');
    const expected = Buffer.from(this.adminToken);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      throw new HtmlCommunityError(403, 'FORBIDDEN', 'Invalid moderation token');
    }
  }

  async listModerationQueue(options: { providedToken?: string; status?: HtmlCommunityModerationStatus; limit?: number }): Promise<{ items: HtmlCommunityItem[]; pendingCount: number }> {
    this.assertAdminToken(options.providedToken);
    const [items, pendingCount] = await Promise.all([
      this.store.listModerationQueue({ status: options.status, limit: options.limit }),
      this.store.countPendingModeration(),
    ]);
    return { items, pendingCount };
  }

  async moderateSubmission(input: {
    actorId: string; itemId: string; decision: HtmlModerationDecision;
    reason?: string | null; editorialRank?: number | null; providedToken?: string;
  }): Promise<{ submission: HtmlCommunityItem }> {
    this.assertAdminToken(input.providedToken);
    const updated = await this.store.withModerationTransaction(async store => {
      const existing = await store.getSubmission(input.itemId);
      if (!existing) throw new HtmlCommunityError(404, 'NOT_FOUND', 'Submission not found');
      requireIndependentReviewer(existing, input.actorId);
      return this.writeModeration(store, existing, input);
    });
    this.afterModeration(updated);
    return { submission: displayHtmlItem(updated) };
  }

  async moderateReviewCard(store: HtmlCommunityStorePort, input: {
    submissionId: string; version: string; actorId: string; decision: 'approved' | 'rejected' | 'taken_down';
    approvedSnapshot?: ReviewResult['approvedSnapshot'];
  }) {
    const item = await store.getSubmission(input.submissionId);
    if (!item || item.id !== input.submissionId || item.visibility !== 'public') return null;
    const snapshot = input.approvedSnapshot;
    if (snapshot) {
      // SEO updates change seoVersion, but leave the approved files intact.
      if (input.decision !== 'taken_down' || !acceptsSeoDraft(item) ||
          snapshot.target !== snapshotTarget(item)) return null;
    } else if (item.moderationStatus !== 'pending' || seoVersion(item) !== input.version) return null;
    requireIndependentReviewer(item, this.cardReviewers.get(input.actorId));
    try {
      return await this.writeModeration(store, item, input);
    } catch (error) {
      // Let an approved-card conflict roll back the receipt so a retry checks the target again.
      if (!snapshot && error instanceof HtmlCommunityError && error.code === 'SUBMISSION_CHANGED') return null;
      throw error;
    }
  }

  afterModeration(updated: HtmlCommunityItem) {
    if (acceptsSeoDraft(updated)) this.scheduleSeoEnrichment({ ...updated, seoEnrichment: undefined });
  }

  private async writeModeration(store: HtmlCommunityStorePort, existing: HtmlCommunityItem, input: {
    actorId: string; decision: HtmlModerationDecision; reason?: string | null; editorialRank?: number | null;
  }) {
    const now = Math.max(Date.now(), existing.updatedAt + 1);
    const updated: HtmlCommunityItem = {
      ...existing,
      moderationStatus: input.decision,
      preflight: reviewedPreflight(existing, input.decision),
      moderationReason: input.reason?.trim().slice(0, 500) || null,
      reviewedAt: now,
      editorialRank: input.editorialRank !== undefined ? input.editorialRank : existing.editorialRank,
      updatedAt: now,
    };
    await store.upsertSubmission({ ...updated, expected: existing }, 'moderator');
    await store.appendModerationLog({ itemId: existing.id, decision: input.decision, reason: updated.moderationReason ?? null, actorId: input.actorId });
    return updated;
  }
}
