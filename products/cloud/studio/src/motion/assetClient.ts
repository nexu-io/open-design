import { chatHeaders, type ChatSubmission } from '../../../shared/chat-submission';
import { captureChatSubmission, generationSubmission } from './chatOwner';
import { captureGenerationScope } from './generationOwner';
import type { MediaWorkbench } from '../../../shared/media-workbench';
import { assetRequestContext } from '../../../shared/asset-request-context';
import { gatewayRequest } from './gatewayClient';
import type { LibraryAsset } from '../../../shared/asset-library';
import type { GenerationJob } from '../../../shared/gateway';
import { MAX_ASSET_BYTES } from '../../../shared/asset-limits';
import type { AssetChatSummary } from './assetTasks';
import { AssetUploadError, uploadPollError, uploadResponseError } from './assetUploadError';
import { getCachedCloudDisklessMode, isKnownCloudGuest, resolvePendingCloudDisklessMode } from '../utils/cloudRuntime';
import {
  MULTIPART_DEFAULT_PART_BYTES,
  MULTIPART_STORAGE_PREFIX,
  MULTIPART_THRESHOLD_BYTES,
  UPLOAD_COMMIT_MAX_WAIT_MS,
  abortUploadTicket,
  clearSavedMultipartSession,
  confirmUploadTicket,
  inferUploadMimeType,
  pollUploadConfirmation,
  probeMultipartResumeSession,
  readSavedMultipartSession,
  requestUploadTicket,
  uploadMultipartPartsResumable,
  uploadSingleToTicket,
  writeSavedMultipartSession,
  type CloudFileUploadProgress,
  type ConfirmUploadPayload,
  type MultipartPartsPayload,
  type PresignedTicketPayload,
} from '../hooks/cloudDirectUpload';
import { isCurrentPrivateView, readPrivateView, subscribePrivateView } from './privateSession';
import {
  getPrivateAccountLeaveEpoch, getPrivateCacheEpoch, getPrivateStorageEpoch,
  isCurrentPrivateAccount, isCurrentPrivateStorageEpoch, subscribePrivateStorageInvalidation, waitForPrivateOwnerVerification,
} from './swrCache';
import { isClientCacheEnabled } from '../utils/clientCacheMode';
import {
  assetListCacheKey,
  getFreshCachedAssetList,
  invalidateAssetHistoryCache,
  invalidateAssetListCache,
  peekCachedAssetHistory,
  peekCachedAssetList,
  runCachedAssetHistory,
  runCachedAssetList,
  saveCachedAssetHistory,
  type AssetHistorySnapshot,
  type AssetListArgs,
  type AssetListResult,
} from './assetCache';

export type { AssetHistorySnapshot, AssetListArgs, AssetListResult } from './assetCache';
export {
  assetListCacheKey,
  invalidateAssetHistoryCache,
  invalidateAssetListCache,
  peekCachedAssetHistory,
  peekCachedAssetList,
  saveCachedAssetHistory,
} from './assetCache';

export async function listAssetsCached(
  args: AssetListArgs,
  options?: { force?: boolean },
): Promise<AssetListResult> {
  return runCachedAssetList(
    args,
    normalized => assetRequest<AssetListResult>({ action: 'list', ...normalized }),
    options,
  );
}

export function prefetchAssetList(args: AssetListArgs): void {
  if (!isClientCacheEnabled() || isKnownCloudGuest()) return;
  if (getFreshCachedAssetList(args)) return;
  void listAssetsCached(args).catch(() => {});
}

export function prefetchAssetHistory(): void {
  if (getCachedCloudDisklessMode()) return;
  runCachedAssetHistory(async (): Promise<AssetHistorySnapshot> => {
    const [jobResult, chatResult] = await Promise.allSettled([
      assetRequest<{ jobs: GenerationJob[] }>({ action: 'jobs' }),
      gatewayRequest<{ conversations: AssetChatSummary[] }>('assets/conversations'),
    ]);
    return {
      jobs: jobResult.status === 'fulfilled' && Array.isArray(jobResult.value.jobs)
        ? jobResult.value.jobs
        : [],
      conversations: chatResult.status === 'fulfilled' && Array.isArray(chatResult.value.conversations)
        ? chatResult.value.conversations
        : [],
    };
  });
}

export async function assetRequest<T>(
  { draftEpoch = getPrivateStorageEpoch(), [generationSubmission]: captured, ...args }: Record<string, unknown> & { draftEpoch?: number; [generationSubmission]?: ChatSubmission },
  context?: ChatSubmission | MediaWorkbench,
): Promise<T> {
  const workbench = typeof context === 'string' ? context : undefined;
  let submission = typeof context === 'object' ? context : captured;
  const action = typeof args.action === 'string' ? args.action : '';
  // A poll belongs to an already accepted drawing. Pause it while the editor is hidden.
  const drawingPoll = action === 'status' && submission;
  if (drawingPoll) await waitForPrivateOwnerVerification(draftEpoch);
  const isRead = action === 'list' || action === 'get' || action === 'jobs';
  if (!isRead) {
    if (!isCurrentPrivateStorageEpoch(draftEpoch)) throw new DOMException('The active workspace changed.', 'AbortError');
    invalidateAssetListCache();
    invalidateAssetHistoryCache();
  }
  const epoch = getPrivateCacheEpoch();
  const generation = action === 'generate' || action === 'resume' || action === 'retry_save';
  if (generation) submission ??= captureChatSubmission();
  const scope = generation || drawingPoll ? captureGenerationScope(submission) : undefined;
  const result = await gatewayRequest<T>('phase1/call', 'POST', {
    name: 'openmotion_assets_use', arguments: args, channel: 'gui', ...assetRequestContext(args, workbench),
  }, isRead ? { suppressAuthRecovery: true } : submission ? { submission, rejectRedirects: true } : undefined);
  if (scope) {
    if (!scope.hasLeft()) await waitForPrivateOwnerVerification(getPrivateStorageEpoch());
    if (!scope.isCurrent()) throw new DOMException('The active workspace changed.', 'AbortError');
  } else if (epoch !== getPrivateCacheEpoch() || (!isRead && !isCurrentPrivateStorageEpoch(draftEpoch))) {
    throw new DOMException('The active workspace changed.', 'AbortError');
  }
  return result;
}

type LibraryUploadOptions = {
  submission?: ChatSubmission;
  assetId?: string;
  parentVersionId?: string;
  modality?: 'video';
  signal?: AbortSignal;
  onProgress?: (update: CloudFileUploadProgress) => void;
  /** Optional same-origin staging for new, single-part assets when the direct PUT fails. */
  stageFallback?: (file: File, mimeType: string, signal: AbortSignal | undefined, ownerHeaders: Record<string, string>) => Promise<{ uploadId: string; requestId: string }>;
};

function libraryMultipartStorageKey(
  file: File,
  { assetId, parentVersionId, modality }: Pick<LibraryUploadOptions, 'assetId' | 'parentVersionId' | 'modality'>,
): string {
  return `${MULTIPART_STORAGE_PREFIX}library:${assetId ?? 'new'}:${parentVersionId ?? ''}:${modality ?? ''}:${file.name}:${file.size}:${file.lastModified}`;
}

function isConfirmedLibraryAsset(asset: LibraryAsset | undefined, modality?: 'video'): asset is LibraryAsset {
  return Boolean(asset?.id && asset.currentVersionId && Array.isArray(asset.versions)
    && (!modality || asset.modality === modality)
    && asset.versions.some(version => version?.id === asset.currentVersionId));
}

export async function uploadLibraryAsset(file: File, { assetId, parentVersionId, modality, signal, onProgress, stageFallback, submission }: LibraryUploadOptions = {}) {
  if (file.size > MAX_ASSET_BYTES) throw new AssetUploadError('rejected', 'size');
  if (!file.size) throw new AssetUploadError('rejected', 'unreadable');
  if (file.type === 'image/svg+xml' || /\.svgz?$/i.test(file.name)) {
    throw new AssetUploadError('rejected', 'unsupported');
  }
  // The cloud API has no single-request library upload; it stores bytes through upload tickets.
  const view = readPrivateView();
  const owner = getPrivateAccountLeaveEpoch();
  if (await resolvePendingCloudDisklessMode()) {
    // Bind all phases, including resume probes and fallback tickets, to the selected file's owner.
    const current = () => isCurrentPrivateView(view) && isCurrentPrivateAccount(owner);
    if (!current()) throw new AssetUploadError('rejected');
    const controller = new AbortController();
    const cancelIfStale = () => {
      if (readPrivateView().masked || !current()) controller.abort();
    };
    const unsubscribeView = subscribePrivateView(cancelIfStale);
    const unsubscribeStorage = subscribePrivateStorageInvalidation(cancelIfStale);
    try {
      return await uploadCloudLibraryAsset(file, {
        assetId, parentVersionId, modality, onProgress, stageFallback, submission,
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
      }, current);
    } catch (error) {
      // Multipart helpers can turn an owner refusal into an ordinary transfer failure.
      // Keep the selection cancelled even if verification has already restored the same owner.
      if (controller.signal.aborted && current()) throw controller.signal.reason;
      throw error;
    } finally {
      unsubscribeView();
      unsubscribeStorage();
    }
  }
  const query = new URLSearchParams({ requestId: crypto.randomUUID() });
  if (assetId) query.set('assetId', assetId);
  if (parentVersionId) query.set('parentVersionId', parentVersionId);
  if (modality) query.set('modality', modality);
  try {
    const response = await fetch('/motion-api/assets/upload?' + query, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) }, body: file });
    if (response.status === 413) throw uploadResponseError(413);
    const data = await response.json();
    if (!response.ok) throw uploadResponseError(response.status, data);
    if (!isConfirmedLibraryAsset(data?.asset, modality)) throw new AssetUploadError('unknown');
    invalidateAssetListCache();
    return data.asset as LibraryAsset;
  } catch (error) {
    if (error instanceof AssetUploadError) throw error;
    throw new AssetUploadError('unknown');
  }
}

/** A ticket that never reached /confirm cannot commit, so every failure before it is a refusal. */
function ticketRefusal(status: number, data?: { error?: unknown }) {
  return uploadResponseError(status, { error: data?.error, applied: false });
}

function committedFailure(data: ConfirmUploadPayload) {
  return ticketRefusal(400, { error: data.result?.error || data.error });
}

/**
 * Cloud library upload: mint (or resume) a `library_asset` ticket, send the bytes straight to storage
 * (resumable S3 multipart from MULTIPART_THRESHOLD_BYTES), confirm, wait for the media worker to commit,
 * then read the committed asset back so callers get the same value as the local route.
 * A commit that is still pending when polling gives up stays `unknown`: the caller asks the
 * user to check the library later instead of uploading the same file again.
 */
async function uploadCloudLibraryAsset(
  file: File,
  { assetId, parentVersionId, modality, signal, onProgress, stageFallback, submission }: LibraryUploadOptions,
  current: () => boolean,
): Promise<LibraryAsset> {
  if (signal?.aborted) throw new AssetUploadError('rejected');
  const ownerHeaders = await chatHeaders(submission);
  if (!current() || signal?.aborted) throw new AssetUploadError('rejected');
  const mimeType = inferUploadMimeType(file);
  const multipart = file.size >= MULTIPART_THRESHOLD_BYTES;
  const storageKey = libraryMultipartStorageKey(file, { assetId, parentVersionId, modality });
  const storageEpoch = getPrivateStorageEpoch();
  const currentStorageOwner = () => isCurrentPrivateStorageEpoch(storageEpoch);
  const clearResume = () => { if (currentStorageOwner()) clearSavedMultipartSession(storageKey); };

  let requestId: string = crypto.randomUUID();
  let uploadId: string | undefined;
  let multipartTicket = false;
  let multipartPartSize = MULTIPART_DEFAULT_PART_BYTES;
  let multipartTotalParts = Math.max(1, Math.ceil(file.size / multipartPartSize));
  let resumedSessionParts: MultipartPartsPayload | undefined;
  let ticketData: PresignedTicketPayload = {};

  if (multipart) {
    const saved = currentStorageOwner() ? readSavedMultipartSession(storageKey) : null;
    if (saved) {
      const probe = await probeMultipartResumeSession(saved.uploadId, signal, ownerHeaders);
      if (!current() || signal?.aborted) throw new AssetUploadError('rejected');
      if (probe.status === 'aborted') throw new DOMException('Upload cancelled', 'AbortError');
      if (probe.status === 'resumable') {
        resumedSessionParts = probe.payload;
        uploadId = saved.uploadId;
        if (saved.requestId) requestId = saved.requestId;
        multipartPartSize = probe.payload.partSize ?? saved.partSize;
        multipartTotalParts = probe.payload.totalParts ?? saved.totalParts;
        multipartTicket = true;
      } else if (probe.status === 'invalid') {
        clearResume();
      }
    }
  }

  if (!uploadId) {
    let ticket: Awaited<ReturnType<typeof requestUploadTicket>>;
    try {
      ticket = await requestUploadTicket(
        {
          purpose: 'library_asset',
          filename: file.name,
          mimeType,
          sizeBytes: file.size,
          requestId,
          ...(assetId ? { targetAssetId: assetId } : {}),
          ...(modality ? { expectedModality: modality } : {}),
          ...(multipart ? { multipart: true, partSize: MULTIPART_DEFAULT_PART_BYTES } : {}),
        },
        signal, ownerHeaders,
      );
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      throw new AssetUploadError('rejected');
    }
    if (signal?.aborted) throw new AssetUploadError('rejected');
    if (!ticket.ok) throw ticketRefusal(ticket.status, ticket.data);
    ticketData = ticket.data;
    uploadId = ticketData.uploadId ?? ticketData.ticketId;
    if (ticketData.mode === 'multipart' && uploadId && ticketData.partSize && ticketData.totalParts) {
      multipartTicket = true;
      multipartPartSize = ticketData.partSize;
      multipartTotalParts = ticketData.totalParts;
      if (currentStorageOwner()) {
        writeSavedMultipartSession(storageKey, {
          uploadId,
          requestId,
          partSize: multipartPartSize,
          totalParts: multipartTotalParts,
          expiresAt: ticketData.expiresAt ?? new Date(Date.now() + 900_000).toISOString(),
        });
      }
    } else if (!uploadId || !ticketData.uploadUrl) {
      throw new AssetUploadError('rejected');
    }
  }

  const transfer = multipartTicket
    ? await uploadMultipartPartsResumable({
        ownerHeaders,
        uploadId,
        file,
        partSize: multipartPartSize,
        totalParts: multipartTotalParts,
        initialPartsPayload: resumedSessionParts,
        onProgress,
        signal,
      })
    : await uploadSingleToTicket({ ticket: ticketData, file, mimeType, onProgress, signal });
  if (!transfer.ok) {
    if (!multipartTicket || signal?.aborted || transfer.category === 'too_large') {
      if (multipartTicket) clearResume();
      if (current()) abortUploadTicket(uploadId);
    }
    if (!stageFallback || multipartTicket || assetId || parentVersionId || modality || signal?.aborted ||
        !currentStorageOwner() || transfer.category === 'too_large') {
      throw new AssetUploadError('rejected', transfer.category === 'too_large' ? 'size' : undefined);
    }
    // The failed ticket was aborted before confirm. Only confirm the replacement
    // ticket, using the same worker validation and commit path as direct uploads.
    const staged = await stageFallback(file, mimeType, signal, ownerHeaders);
    uploadId = staged.uploadId;
    requestId = staged.requestId;
    if (!uploadId || !requestId || signal?.aborted || !currentStorageOwner()) {
      if (uploadId && currentStorageOwner()) abortUploadTicket(uploadId);
      throw new AssetUploadError('rejected');
    }
  }
  // The storage PUT can finish after cancellation. Never confirm it under a replacement owner.
  if (signal?.aborted || !current()) throw new AssetUploadError('rejected');
  if (multipartTicket) clearResume();

  const confirmBody = { name: file.name, requestId, ...(parentVersionId ? { parentVersionId } : {}) };
  const deadline = Date.now() + UPLOAD_COMMIT_MAX_WAIT_MS;
  let committed: ConfirmUploadPayload;
  try {
    const confirm = await confirmUploadTicket(uploadId, confirmBody, signal, ownerHeaders);
    if (!confirm.ok) {
      // A concurrent confirmation may have committed and cleaned up the staging object.
      if (confirm.status === 400 && confirm.data.error === 'Staged upload object was not found in storage') {
        throw new AssetUploadError('unknown');
      }
      throw uploadResponseError(confirm.status, confirm.data);
    }
    if (confirm.data.state === 'failed') throw committedFailure(confirm.data);
    if (confirm.data.state === 'committed') committed = confirm.data;
    else {
      const poll = await pollUploadConfirmation({ ownerHeaders, uploadId, body: confirmBody, deadline, signal });
      if (poll.state === 'failed') throw committedFailure(poll.data);
      if (poll.state === 'error') throw uploadPollError(poll.status, poll.data);
      if (poll.state !== 'committed') throw new AssetUploadError('unknown');
      committed = poll.data;
    }
  } catch (error) {
    if (error instanceof AssetUploadError || error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new AssetUploadError('unknown');
  }

  invalidateAssetListCache();
  const committedAssetId = committed.result?.assetId, versionId = committed.result?.versionId;
  if (!committedAssetId || !versionId) throw new AssetUploadError('unknown');
  try {
    const { asset } = await assetRequest<{ asset: LibraryAsset }>({ action: 'get', assetId: committedAssetId, versionId });
    if (!isConfirmedLibraryAsset(asset, modality)) throw new AssetUploadError('unknown');
    return asset;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new AssetUploadError('unknown');
  }
}

function inferAssetNameFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const tail = parsed.pathname.split('/').filter(Boolean).pop();
    if (tail) return decodeURIComponent(tail).slice(0, 120);
  } catch {
    // fail-open: invalid URL strings fall back to the default asset name.
  }
  return 'Imported asset';
}

export async function importLibraryAssetFromUrl({
  url,
  name,
}: {
  url: string;
  name?: string;
}): Promise<{ assetId?: string; jobId?: string; state?: string }> {
  const trimmedUrl = url.trim();
  const resolvedName = (name?.trim() || inferAssetNameFromUrl(trimmedUrl)).slice(0, 120);
  const payload = await gatewayRequest<{ assetId?: string; jobId?: string; state?: string }>(
    'assets/import-url',
    'POST',
    {
      url: trimmedUrl,
      name: resolvedName,
      requestId: crypto.randomUUID(),
    },
    { submission: captureChatSubmission(), rejectRedirects: true },
  );
  invalidateAssetListCache();
  return payload;
}

export async function deleteLibraryAsset(
  assetId: string,
  options?: { permanent?: boolean },
): Promise<void> {
  const epoch = getPrivateCacheEpoch();
  const query = options?.permanent ? '?permanent=true' : '';
  try {
    await gatewayRequest<void>(
      `assets/${encodeURIComponent(assetId)}${query}`,
      'DELETE',
    );
  } catch (error) {
    if (epoch !== getPrivateCacheEpoch()) throw new DOMException('The active workspace changed.', 'AbortError');
    throw error;
  }
  if (epoch !== getPrivateCacheEpoch()) throw new DOMException('The active workspace changed.', 'AbortError');
  invalidateAssetListCache();
  invalidateAssetHistoryCache();
}

export async function deleteLibraryAssetVersion(assetId: string, versionId: string): Promise<void> {
  await gatewayRequest<void>(
    `assets/${encodeURIComponent(assetId)}/versions/${encodeURIComponent(versionId)}`,
    'DELETE',
  );
  invalidateAssetListCache();
}

export async function updateLibraryAssetVisibility(
  assetId: string,
  visibility: 'private' | 'team',
): Promise<{ asset: LibraryAsset }> {
  const result = await gatewayRequest<{ asset: LibraryAsset }>(
    `assets/${encodeURIComponent(assetId)}/visibility`,
    'PATCH',
    { visibility },
  );
  invalidateAssetListCache();
  return result;
}
