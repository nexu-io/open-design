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

import { apiUrl } from '../../../../shared/api-paths';
import { safeLocalStorage } from '../../utils/safeStorage';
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
    throw new HtmlCommunityApiError(
      errObj?.message || payload?.message || `Request failed (${res.status})`,
      res.status,
      errObj?.code || 'REQUEST_FAILED',
      errObj?.settingsHandoff,
      errObj?.details,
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

export function localizeHtmlItem(
  item: HtmlCommunityItem,
  locale: string,
): { title: string; description: string } {
  const translated = item.i18n?.[locale as keyof NonNullable<HtmlCommunityItem['i18n']>];
  if (translated) {
    return {
      title: translated.title || item.title,
      description: translated.description || item.description,
    };
  }
  return { title: item.title, description: item.description };
}
