import type {
  HtmlBundleOptimizationSummary,
  HtmlCommentAnchor,
  HtmlCommunityCategory,
  HtmlCommunityComment,
  HtmlCommunityFeedResponse,
  HtmlCommunityItem,
  HtmlCommunityReactionId,
  HtmlCommunitySortMode,
  HtmlCommunityVisibility,
  HtmlProfileCoverPreset,
  HtmlUserEngagementAction,
  HtmlUserFollows,
  HtmlUserProfile,
  HtmlUserProfileResponse,
} from '../../../../shared/html-community';
import type { WebPublicationRecord, WebPublishTargetKind } from '../../../../shared/web-publish';

import { localizeHtmlItemText } from '../../../../shared/localized-html-community';
import type { Translate } from '../../i18n/I18n';
import { apiUrl } from '../../../../shared/api-paths';
import { safeLocalStorage } from '../../utils/safeStorage';
import { diagnosticFetch } from '../diagnosticRequests';
import { studioApiFetch } from '../../utils/studioApiFetch';

const BASE = apiUrl('html-community');
const VISITOR_SEED_KEY = 'om.htmlCommunity.visitorSeed.v1';

function getHtmlVisitorSeed(): string {
  const storage = safeLocalStorage();
  if (!storage) return 'server';
  try {
    const existing = storage.getItem(VISITOR_SEED_KEY)?.trim();
    if (existing) return existing;
    const generated = `v-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    storage.setItem(VISITOR_SEED_KEY, generated);
    return generated;
  } catch {
    return 'session-default';
  }
}

export function createHtmlFeedSessionSeed(): string {
  const base = getHtmlVisitorSeed();
  if (typeof window === 'undefined') return base;
  return `${base}:s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export class HtmlCommunityApiError extends Error {
  status: number;
  code: string;
  settingsHandoff?: unknown;
  details?: Record<string, unknown>;
  constructor(
    message: string,
    status: number,
    code: string,
    settingsHandoff?: unknown,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.settingsHandoff = settingsHandoff;
    this.details = details;
  }
}

export function htmlPublicationError(error: unknown, t: Translate, fallback: string): string {
  if (!(error instanceof HtmlCommunityApiError)) return fallback;
  const limit = error.details?.limit;
  switch (error.code) {
    case 'SUBMISSION_CHANGED':
      return t('This work has changed. Refresh the page and check the latest version before submitting.');
    case 'PUBLIC_LINK_QUOTA_EXCEEDED':
      return t('You can have up to {limit} public links. Change an existing link to unlisted and try again.', {
        limit: typeof limit === 'number' ? limit : 30,
      });
    case 'DAILY_DEPLOY_QUOTA_EXCEEDED':
      return t('You can create up to {limit} works in 24 hours. Try again later.', {
        limit: typeof limit === 'number' ? limit : 10,
      });
    case 'BUNDLE_TOO_LARGE': {
      const bytes = error.details?.maxBundleBytes;
      if (typeof bytes === 'number' && bytes > 0) {
        return t('This bundle exceeds {size} MiB. Reduce the file size and try again.', { size: bytes / (1024 * 1024) });
      }
      return t('This bundle is too large. Reduce the file size and try again.');
    }
    case 'PAYLOAD_TOO_LARGE':
    case 'ZIP_TOO_LARGE':
      return t('This bundle is too large. Reduce the file size and try again.');
    default:
      return error.status === 413 ? t('This bundle is too large. Reduce the file size and try again.') : fallback;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await studioApiFetch(url, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });
  // fail-open: non-JSON error bodies fall back to HTTP status text below
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    const errObj = payload?.error;
    const errMessage = typeof errObj === 'string' ? errObj : errObj?.message;
    throw new HtmlCommunityApiError(
      errMessage || payload?.message || `Request failed (${res.status})`,
      res.status,
      (typeof errObj === 'object' && errObj?.code) || 'REQUEST_FAILED',
      typeof errObj === 'object' ? errObj?.settingsHandoff : undefined,
      typeof errObj === 'object' ? errObj?.details : undefined,
    );
  }
  return payload as T;
}

export const htmlCommunityClient = {
  fetchFeed(params: {
    sort?: HtmlCommunitySortMode;
    category?: HtmlCommunityCategory | 'all';
    topic?: string;
    authorId?: string;
    query?: string;
    limit?: number;
    cursor?: string | null;
    exclude?: readonly string[];
    seed?: string;
  } = {}): Promise<HtmlCommunityFeedResponse> {
    const query = new URLSearchParams();
    if (params.sort) query.set('sort', params.sort);
    if (params.category && params.category !== 'all') query.set('category', params.category);
    if (params.topic) query.set('topic', params.topic);
    if (params.authorId) query.set('author', params.authorId);
    if (params.query) query.set('q', params.query);
    if (params.limit) query.set('limit', String(params.limit));
    if (params.cursor) query.set('cursor', params.cursor);
    if (params.exclude?.length) query.set('exclude', params.exclude.join(','));
    query.set('seed', params.seed || getHtmlVisitorSeed());
    return requestJson<HtmlCommunityFeedResponse>(`${BASE}/feed?${query.toString()}`);
  },

  fetchItem(id: string): Promise<{
    item: HtmlCommunityItem;
    comments: HtmlCommunityComment[];
    related: HtmlCommunityItem[];
    viewer: { liked: boolean; bookmarked: boolean; reactions: HtmlCommunityReactionId[] };
  }> {
    return requestJson(`${BASE}/items/${encodeURIComponent(id)}`);
  },

  async uploadAndDeploy(body: {
    mode?: 'html' | 'files' | 'zip' | 'path' | 'project';
    htmlContent?: string;
    files?: Array<{ path: string; contentBase64: string }>;
    zipBase64?: string;
    project?: { targetKind: 'design' | 'game' | 'motion'; targetId: string };
    title?: string;
    description?: string;
    category?: HtmlCommunityCategory;
    tags?: string[];
    allowRemix?: boolean;
    submitToCommunity?: boolean;
    publishToCommunity?: boolean;
    showShareShell?: boolean;
    visibility?: HtmlCommunityVisibility;
    allowLocalFallback?: boolean;
    entryPath?: string;
    updateSubmissionId?: string;
    submissionId?: string;
  }): Promise<{
    item: HtmlCommunityItem;
    submission: HtmlCommunityItem;
    deployment: WebPublicationRecord | null;
    notice: string;
    optimization?: HtmlBundleOptimizationSummary;
  }> {
    if (body.allowLocalFallback) {
      throw new HtmlCommunityApiError('Use the draft preview before publishing.', 400, 'LOCAL_PREVIEW_ONLY');
    }
    const raw = await requestJson<{
      item?: HtmlCommunityItem;
      submission?: HtmlCommunityItem;
      deployment?: WebPublicationRecord | null;
      notice?: string;
      optimization?: HtmlBundleOptimizationSummary;
    }>(`${BASE}/upload-deploy`, {
      method: 'POST',
      body: JSON.stringify({
        ...body,
        submissionId: body.submissionId ?? body.updateSubmissionId,
        publishToCommunity: body.publishToCommunity ?? body.submitToCommunity,
      }),
    });
    const submission = raw.submission ?? raw.item!;
    return {
      item: submission,
      submission,
      deployment: raw.deployment ?? null,
      notice: raw.notice ?? '',
      optimization: raw.optimization,
    };
  },

  submitExisting(body: {
    visibility?: HtmlCommunityVisibility;
    snapshotRevision?: string;
    updatedAt?: number;
    submissionId?: string;
    targetKind?: WebPublishTargetKind;
    targetId?: string;
    filePath?: string;
    slug?: string;
    shareUrl?: string;
    title?: string;
    description?: string;
    category?: HtmlCommunityCategory;
    tags?: string[];
    showShareShell?: boolean;
    allowRemix?: boolean;
  }): Promise<{ submission: HtmlCommunityItem }> {
    return requestJson(`${BASE}/submissions`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  updateSettings(
    id: string,
    body: {
      title?: string;
      description?: string;
      visibility?: HtmlCommunityVisibility;
      showShareShell?: boolean;
      allowRemix?: boolean;
    },
  ): Promise<{ submission: HtmlCommunityItem }> {
    return requestJson(`${BASE}/submissions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },

  createAuthorPreview(id: string): Promise<{ url: string }> {
    return requestJson(`${BASE}/submissions/${encodeURIComponent(id)}/author-preview`, { method: 'POST' });
  },

  withdrawSubmission(id: string): Promise<{ submission: HtmlCommunityItem }> {
    return requestJson(`${BASE}/submissions/${encodeURIComponent(id)}/withdraw`, { method: 'POST' });
  },

  deleteSubmission(id: string, unpublish = false): Promise<{ deleted: boolean }> {
    return requestJson(`${BASE}/submissions/${encodeURIComponent(id)}${unpublish ? '?unpublish=1' : ''}`, {
      method: 'DELETE',
    });
  },

  interact(
    id: string,
    body: {
      action: HtmlUserEngagementAction;
      on?: boolean;
      reaction?: HtmlCommunityReactionId;
      dwellMs?: number;
    },
  ): Promise<{ item: HtmlCommunityItem; viewer: HtmlUserProfile }> {
    return requestJson(`${BASE}/items/${encodeURIComponent(id)}/interact`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  addComment(id: string, body: { body: string; parentId?: string | null; anchor?: HtmlCommentAnchor | null }): Promise<{
    comment: HtmlCommunityComment;
    comments: HtmlCommunityComment[];
  }> {
    return requestJson(`${BASE}/items/${encodeURIComponent(id)}/comments`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  updateFollows(body: {
    category?: HtmlCommunityCategory;
    topic?: string;
    authorId?: string;
    on?: boolean;
    resetRecommendations?: boolean;
  }): Promise<{ follows: HtmlUserFollows }> {
    return requestJson(`${BASE}/follows`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  },

  fetchProfile(): Promise<HtmlUserProfileResponse> {
    return requestJson(`${BASE}/profile`);
  },

  updateProfile(body: {
    displayName?: string;
    handle?: string;
    bio?: string;
    website?: string | null;
    avatarUrl?: string | null;
    coverUrl?: string | null;
    coverPreset?: HtmlProfileCoverPreset;
  }): Promise<{ profile: HtmlUserProfile }> {
    return requestJson(`${BASE}/profile`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  },

  uploadProfileMedia(body: {
    kind: 'avatar' | 'cover';
    dataBase64: string;
    mime: string;
  }): Promise<{ url: string; profile: HtmlUserProfile }> {
    return requestJson(`${BASE}/profile/media`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  fetchWorkspaceProjects(): Promise<{
    projects: Array<{ targetKind: 'design' | 'game' | 'motion'; targetId: string; title: string; updatedAt: number }>;
  }> {
    return requestJson(`${BASE}/workspace-projects`);
  },
};

/**
 * Opaque request, so only a network failure is visible. It has no timeout: while the answer is
 * pending the stage keeps its Retry and Open tab controls, because the frame may be an error page.
 */
export function isExternalDemoReachable(url: string, signal: AbortSignal): Promise<boolean> {
  return diagnosticFetch(url, { mode: 'no-cors', credentials: 'omit', signal }).then(
    () => true,
    () => {
      // fail-open: the rejection is the answer; the stage shows Retry and Open tab
      return false;
    },
  );
}

export function localizeHtmlItem(
  item: HtmlCommunityItem,
  locale: string,
): { title: string; description: string } {
  return localizeHtmlItemText(item, locale);
}
