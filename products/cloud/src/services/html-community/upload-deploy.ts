import { randomUUID } from 'node:crypto';
import { readZipEntries, ZipError } from '../../../shared/browser-zip.ts';
import {
  treeShakeHtmlBundle,
  type HtmlBundleOptimizationSummary,
} from '../../../shared/html-bundle-treeshake.ts';
import {
  inferHtmlCategoryFromMetadata,
  type HtmlCommunityCategory,
  type HtmlCommunityItem,
  type HtmlCommunityModerationStatus,
  type HtmlCommunityStats,
  type HtmlCommunityVisibility,
} from '../../../shared/html-community.ts';
import { localizeBundlePaths } from './bundle-paths.ts';
import { normalizeHtmlCategory, normalizeHtmlTags } from './helpers.ts';
import { runHtmlSafetyChecks } from '../../../shared/html-community-safety.ts';
import { assertOwnerMayEdit, HtmlCommunityError } from './policy.ts';
import type {
  HtmlArtifactPublisherPort,
  HtmlCloudViewer,
  HtmlCommunityStorePort,
  HtmlPolicyPort,
} from './ports.ts';

export const MAX_UPLOAD_FILES = 1500;

export interface UploadAndDeployInput {
  title?: string;
  description?: string;
  category?: HtmlCommunityCategory;
  tags?: string[];
  visibility?: HtmlCommunityVisibility;
  publishToCommunity?: boolean;
  showShareShell?: boolean;
  allowRemix?: boolean;
  entryPath?: string;
  htmlContent?: string;
  files?: ReadonlyArray<{ path: string; contentBase64?: string; text?: string }>;
  zipBase64?: string;
  submissionId?: string;
}

export function safeHtmlSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || `html-${randomUUID().slice(0, 8)}`;
}

export function emptyHtmlStats(): HtmlCommunityStats {
  return { views: 0, plays: 0, likes: 0, remixes: 0, comments: 0, shares: 0, reactions: {} };
}

async function decodeUploadBundle(
  input: UploadAndDeployInput,
  maxBytes: number,
): Promise<Map<string, Uint8Array>> {
  const rawFiles = new Map<string, Uint8Array>();

  if (typeof input.htmlContent === 'string' && input.htmlContent.trim()) {
    const entry = input.entryPath?.trim() || 'index.html';
    rawFiles.set(entry, new TextEncoder().encode(input.htmlContent));
  } else if (typeof input.zipBase64 === 'string' && input.zipBase64.trim()) {
    const cleaned = input.zipBase64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
    const zipBytes = new Uint8Array(Buffer.from(cleaned, 'base64'));
    if (zipBytes.byteLength === 0 || zipBytes.byteLength > maxBytes * 2) {
      throw new HtmlCommunityError(413, 'PAYLOAD_TOO_LARGE', 'Uploaded ZIP archive exceeds allowed size limit.');
    }
    const extracted = await readZipEntries(zipBytes, {
      maxFiles: MAX_UPLOAD_FILES,
      maxExpandedBytes: maxBytes * 2,
    }).catch(error => {
      if (!(error instanceof ZipError)) throw error;
      throw new HtmlCommunityError(error.code === 'ZIP_TOO_LARGE' ? 413 : 400, error.code, error.message);
    });
    for (const [p, bytes] of extracted.entries()) rawFiles.set(p, bytes);
  } else if (Array.isArray(input.files) && input.files.length > 0) {
    if (input.files.length > MAX_UPLOAD_FILES) {
      throw new HtmlCommunityError(400, 'TOO_MANY_FILES', `HTML uploads support at most ${MAX_UPLOAD_FILES} files.`);
    }
    for (const file of input.files) {
      if (!file.path?.trim()) continue;
      const bytes = typeof file.contentBase64 === 'string'
        ? new Uint8Array(Buffer.from(file.contentBase64, 'base64'))
        : new TextEncoder().encode(file.text ?? '');
      rawFiles.set(file.path, bytes);
    }
  }

  if (rawFiles.size === 0) {
    throw new HtmlCommunityError(400, 'EMPTY_UPLOAD', 'Provide htmlContent, files, or zipBase64 to deploy.');
  }
  return rawFiles;
}

export function prepareHtmlUpload(
  rawFiles: ReadonlyMap<string, Uint8Array>,
  maxBytes: number,
  requestedEntry?: string,
) {
  const shaken = treeShakeHtmlBundle(rawFiles, { requestedEntry });

  if (shaken.optimization.keptBytes <= maxBytes) {
    shaken.optimization.keptBytes = localizeBundlePaths(shaken.files, maxBytes);
  }
  if (shaken.optimization.keptBytes > maxBytes) {
    const limitMb = Math.round(maxBytes / (1024 * 1024));
    throw new HtmlCommunityError(
      413,
      'BUNDLE_TOO_LARGE',
      `The optimized HTML bundle exceeds your ${limitMb} MiB limit. Reduce the file size and try again.`,
      { maxBundleBytes: maxBytes, keptBytes: shaken.optimization.keptBytes },
    );
  }

  const safetyFiles = [...shaken.files.entries()].map(([p, bytes]) => ({ path: p, bytes }));
  const { preflight } = runHtmlSafetyChecks({
    entryPath: shaken.entryPath,
    files: safetyFiles,
  });
  if (preflight.blockers?.length) {
    throw new HtmlCommunityError(
      400,
      'SAFETY_CHECK_FAILED',
      preflight.blockers?.[0] ?? 'HTML bundle failed security preflight checks.',
      { blockers: preflight.blockers ?? [], warnings: preflight.warnings },
    );
  }

  return { shaken, preflight };
}

export async function executeUploadAndDeploy(deps: {
  store: HtmlCommunityStorePort;
  publisher: HtmlArtifactPublisherPort;
  policy: HtmlPolicyPort;
  checkUploadQuota: (visibility: HtmlCommunityVisibility, previous: HtmlCommunityVisibility | undefined) => Promise<void>;
  saveSubmission: (item: HtmlCommunityItem, previous: HtmlCommunityItem | null) => Promise<HtmlCommunityItem>;
}, viewer: HtmlCloudViewer, input: UploadAndDeployInput): Promise<{
  submission: HtmlCommunityItem;
  optimization: HtmlBundleOptimizationSummary;
}> {
  if (!viewer.signedIn || !viewer.userId) {
    throw new HtmlCommunityError(401, 'UNAUTHORIZED', 'Sign in to deploy HTML creations');
  }
  const existing = input.submissionId ? await deps.store.getSubmission(input.submissionId) : null;
  if (input.submissionId && !existing) {
    throw new HtmlCommunityError(404, 'NOT_FOUND', 'Submission not found');
  }
  if (existing && existing.authorId !== viewer.userId) {
    throw new HtmlCommunityError(403, 'FORBIDDEN', 'Only the owner can update this deployment');
  }
  assertOwnerMayEdit(existing?.moderationStatus);

  const visibility: HtmlCommunityVisibility =
    input.visibility ?? (input.publishToCommunity === false ? 'unlisted' : 'public');
  deps.policy.assertCanUseVisibility(viewer, visibility);
  // Avoid unnecessary storage work. The owner transaction rechecks both limits before saving.
  await deps.checkUploadQuota(visibility, existing?.visibility);

  const maxBytes = deps.policy.maxBundleBytesFor(viewer);
  const rawFiles = await decodeUploadBundle(input, maxBytes);
  const { shaken, preflight } = prepareHtmlUpload(rawFiles, maxBytes, input.entryPath);

  const now = Date.now();
  const id = existing?.id ?? `sub-${randomUUID().slice(0, 12)}`;
  const resolvedTitle = (input.title ?? existing?.title ?? 'Untitled HTML').trim().slice(0, 160) || 'Untitled HTML';
  const slug = existing?.slug ?? `${safeHtmlSlug(resolvedTitle)}-${id.slice(-6)}`;

  const published = await deps.publisher.publishBundle({
    slug,
    entryPath: shaken.entryPath,
    files: shaken.files,
  });

  const duplicate = await deps.store.hasDuplicateFingerprint(published.contentFingerprint, existing?.id);
  const finalPreflight = duplicate
    ? {
        ...preflight,
        warnings: [...preflight.warnings, 'Duplicate bundle detected; requires editorial review before public listing.'],
        autoScore: Math.max(30, preflight.autoScore - 25),
      }
    : preflight;

  const autoApproved =
    visibility === 'public'
    && !duplicate
    && deps.policy.shouldAutoApprove(finalPreflight.ok, finalPreflight.autoScore);
  const moderationStatus: HtmlCommunityModerationStatus =
    autoApproved ? 'approved' : visibility === 'public' || !finalPreflight.ok ? 'pending' : 'none';

  const savedProfile = await deps.store.getProfile(viewer.userId);
  const tags = normalizeHtmlTags(input.tags ?? existing?.tags ?? []);
  const category = input.category
    ? normalizeHtmlCategory(input.category)
    : existing?.category ?? inferHtmlCategoryFromMetadata({ title: resolvedTitle, description: input.description, tags });

  const item: HtmlCommunityItem = {
    id,
    slug,
    title: resolvedTitle,
    description: (input.description ?? existing?.description ?? '').trim(),
    category,
    tags,
    sourceKind: 'user-published',
    deploymentMode: 'cloud',
    shareUrl: published.shareUrl,
    previewUrl: published.previewUrl,
    coverUrl: existing?.coverUrl ?? null,
    authorId: viewer.userId,
    authorName: savedProfile?.displayName || viewer.displayName,
    authorHandle: savedProfile?.handle || viewer.handle,
    authorAvatar: savedProfile?.avatarUrl ?? viewer.avatarUrl ?? null,
    visibility,
    moderationStatus,
    moderationReason: null,
    reviewedAt: autoApproved ? now : null,
    editorialRank: existing?.editorialRank ?? null,
    showShareShell: input.showShareShell ?? existing?.showShareShell ?? false,
    snapshotRevision: published.snapshotRevision,
    entryPath: published.entryPath,
    preflight: finalPreflight,
    allowRemix: input.allowRemix ?? existing?.allowRemix ?? true,
    remixOfId: existing?.remixOfId ?? null,
    qualityScore: finalPreflight.autoScore,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    publishedAt: existing?.publishedAt ?? now,
    stats: (await deps.store.getStats(id)) ?? emptyHtmlStats(),
    webPublish: {
      targetKind: 'design',
      targetId: id,
      slug,
      status: 'published',
      totalBytes: published.totalBytes,
      fileCount: published.fileCount,
    },
  };
  const submission = await deps.saveSubmission(item, existing);
  return { submission, optimization: shaken.optimization };
}
