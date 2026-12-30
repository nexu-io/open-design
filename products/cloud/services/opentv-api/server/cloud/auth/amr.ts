import { mediaSubmissionFailure } from '../../../../../tracking/v2/media-failure.ts';
import { standaloneApiPrefix } from '../../../../../packages/opentv-shared/api-prefix.ts';
import { createHash } from 'node:crypto';
import type { WorkspaceActor } from '../../../../../packages/opentv-shared/cloud-contracts.ts';
import {
  extractErrorCodeFromJson,
  extractErrorCodeFromPartialJson,
  isConcurrencyLimitCode,
  isContentPolicyCode,
  mapStatusToFailureCode,
  type CloudMonitor,
} from '../metrics.ts';

const MAX_AMR_ERROR_SNIFF_BYTES = 4096;

async function readUpstreamErrorCode(response: Response): Promise<string | undefined> {
  let cloned: Response;
  try {
    cloned = response.clone();
  } catch {
    return undefined;
  }
  if (!cloned.body) return undefined;
  const reader = cloned.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < MAX_AMR_ERROR_SNIFF_BYTES) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      const remaining = MAX_AMR_ERROR_SNIFF_BYTES - total;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      total += slice.byteLength;
      if (value.byteLength >= remaining) break;
    }
  } catch {
    return undefined;
  } finally {
    // Never `await reader.cancel()` on a cloned tee branch: the WHATWG tee cancel promise only
    // settles once the sibling branch is also canceled/drained, which deadlocks when the caller
    // still needs the untouched original `response`. Cancel fire-and-forget so the tee stops
    // buffering chunks for the discarded branch, and swallow any rejection.
    void reader.cancel().catch(() => {});
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text.startsWith('{')) return mediaSubmissionFailure(text)?.failureCode;
  try {
    return extractErrorCodeFromJson(JSON.parse(text));
  } catch {
    // Bodies larger than the sniff cap are truncated, so fall back to recovering the leading code.
    return extractErrorCodeFromPartialJson(text);
  }
}

export const digest = (value: string) => createHash('sha256').update(value).digest('hex');

/**
 * Sniff actual binary magic bytes for media uploaded to AMR `/v1/media/uploads`.
 *
 * Some image providers (e.g. `opendesign:nano-banana-2`) return JPEG or WebP payloads
 * even when upstream callers or S3 metadata recorded `image/png`. AMR's upload commit
 * validates the declared `mime_type` against actual file headers and rejects mismatches
 * with HTTP 415 `unsupported_media_type` (OPEND-8414).
 */
export function detectMediaMimeType(bytes: Uint8Array, fallback?: string): string {
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.byteLength >= 8
    && bytes[0] === 0x89
    && bytes[1] === 0x50
    && bytes[2] === 0x4e
    && bytes[3] === 0x47
    && bytes[4] === 0x0d
    && bytes[5] === 0x0a
    && bytes[6] === 0x1a
    && bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    bytes.byteLength >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (
    bytes.byteLength >= 6
    && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
    && (bytes[4] === 0x37 || bytes[4] === 0x39)
    && bytes[5] === 0x61
  ) {
    return 'image/gif';
  }
  if (
    bytes.byteLength >= 12
    && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70
  ) {
    // ISO Base Media File Format (`ftyp`): distinguish QuickTime, audio M4A/M4B, and AVIF/HEIC images from MP4 video.
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (brand === 'qt  ') {
      return 'video/quicktime';
    }
    if (brand === 'M4A ' || brand === 'M4B ') {
      return 'audio/mp4';
    }
    if (brand === 'avif' || brand === 'avis') {
      return 'image/avif';
    }
    if (
      brand === 'heic'
      || brand === 'heix'
      || brand === 'hevc'
      || brand === 'hevx'
      || brand === 'mif1'
      || brand === 'msf1'
    ) {
      return 'image/heic';
    }
    const normalizedFallback = fallback?.split(';')[0]?.trim().toLowerCase();
    if (normalizedFallback === 'audio/mp4' || normalizedFallback === 'audio/x-m4a') {
      return 'audio/mp4';
    }
    return 'video/mp4';
  }
  if (
    bytes.byteLength >= 4
    && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46
  ) {
    return 'model/gltf-binary';
  }
  if (
    bytes.byteLength >= 4
    && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3
  ) {
    return 'video/webm';
  }
  if (
    bytes.byteLength >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45
  ) {
    return 'audio/wav';
  }
  if (
    bytes.byteLength >= 4
    && bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53
  ) {
    return 'audio/ogg';
  }
  if (
    bytes.byteLength >= 4
    && bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43
  ) {
    return 'audio/flac';
  }
  if (
    (bytes.byteLength >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33)
    || (bytes.byteLength >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
  ) {
    return 'audio/mpeg';
  }
  const normalized = fallback?.split(';')[0]?.trim().toLowerCase();
  return normalized || 'application/octet-stream';
}
export type Attribution = Pick<WorkspaceActor, 'workspaceId' | 'memberId' | 'role'>;
export type AmrMediaModality = 'video' | 'image' | 'audio' | 'text';
export interface AmrSubmitContext {
  readonly jobId?: string;
  readonly attempt?: number;
  readonly defer429Log?: boolean;
}
export class TransientAmrError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'TransientAmrError';
    this.status = status;
  }
}
const videoPath = standaloneApiPrefix + '/v1/media/videos/tasks';
const imageGenPath = standaloneApiPrefix + '/v1/media/images/generations';
const imageEditPath = standaloneApiPrefix + '/v1/media/images/edits';
const imageTaskPath = standaloneApiPrefix + '/v1/media/images/tasks';
const mediaUploadsPath = standaloneApiPrefix + '/v1/media/uploads';
const audioSpeechPath = standaloneApiPrefix + '/v1/media/audio/speech';
const audioMusicPath = standaloneApiPrefix + '/v1/media/audio/music';
const audioSoundEffectsPath = standaloneApiPrefix + '/v1/media/audio/sound-effects';
const audioTaskPath = standaloneApiPrefix + '/v1/media/audio/tasks';
export const chatTimeoutMs = 120_000;
const chatCompletionsPath = '/v1/chat/completions';

export function isImageEdit(body: string) {
  try {
    const images = JSON.parse(body)?.images;
    return Array.isArray(images) && images.length > 0;
  } catch {
    return false;
  }
}

export function amr(
  env: NodeJS.ProcessEnv,
  request = fetch,
  monitor?: Pick<CloudMonitor, 'recordMultimodal'> & Partial<Pick<CloudMonitor, 'logMultimodalFailure'>>,
) {
  const base = new URL(env.AMR_API_INTERNAL_URL ?? '');
  const linkBase = env.AMR_LINK_INTERNAL_URL ? new URL(env.AMR_LINK_INTERNAL_URL) : base;
  const token = env.AMR_INTERNAL_TOKEN;
  if (
    !['https:', 'http:'].includes(base.protocol)
    || base.href !== base.origin + '/'
    || !['https:', 'http:'].includes(linkBase.protocol)
    || linkBase.href !== linkBase.origin + '/'
    || !token?.trim()
  ) {
    throw new Error('Invalid AMR configuration');
  }

  function video(
    actor: Attribution,
    path: string,
    key?: string,
    body?: string,
    origin: URL = base,
    timeoutMs = 30_000,
    includeRole = true,
  ) {
    return request(new URL(path, origin), {
      method: body ? 'POST' : 'GET', body, redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'x-internal-token': token!,
        'x-workspace-team-id': actor.workspaceId,
        'x-workspace-member-id': actor.memberId,
        ...(includeRole && { 'x-workspace-role': actor.role }),
        ...(key && { 'Idempotency-Key': key }),
        ...(body && { 'Content-Type': 'application/json' }),
      },
    });
  }

  function parseWorkspace(data: any, expectedWorkspaceId?: string): WorkspaceActor | null {
    const ws = data?.workspace;
    if (!ws || typeof ws.workspaceId !== 'string' || !ws.workspaceId.trim()) return null;
    if (expectedWorkspaceId && ws.workspaceId !== expectedWorkspaceId) return null;
    if (![data.appUserId, ws.workspaceMemberId, ws.role].every(v => typeof v === 'string' && v.trim()) ||
        !['active', 'billing_past_due', 'locked'].includes(ws.lifecycleState)) return null;
    return {
      workspaceId: ws.workspaceId,
      workspaceType: ws.workspaceType === 'team' ? 'team' : 'personal',
      appUserId: data.appUserId,
      memberId: ws.workspaceMemberId,
      role: ws.role,
      writable: ws.lifecycleState !== 'locked' && ws.effectiveWriteAccess === 'writable',
    };
  }

  async function fetchIdentity(authUserId: string, workspaceId?: string) {
    if (!/^[\w-]+$/.test(authUserId)) return null;
    if (workspaceId !== undefined && !/^[\w-]+$/.test(workspaceId)) return null;
    const url = new URL(standaloneApiPrefix + '/internal/identity/' + authUserId, base);
    if (workspaceId) url.searchParams.set('workspaceId', workspaceId);
    let response: Response;
    try {
      response = await request(url, {
        headers: { 'x-internal-token': token! }, redirect: 'error', signal: AbortSignal.timeout(8000),
      });
    } catch (err) {
      throw new TransientAmrError(err instanceof Error ? err.message : 'AMR identity request failed');
    }
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 429 || response.status >= 500) {
        throw new TransientAmrError(`AMR identity transient HTTP ${response.status}`, response.status);
      }
      return null;
    }
    const data = await response.json();
    if (data?.active !== true || data.status !== 'active' || data.accessRevokedAt != null ||
        data.authUserId !== authUserId || typeof data.appUserId !== 'string' || !data.appUserId.trim()) {
      return null;
    }
    return data;
  }

  return {
    async identity(authUserId: string, workspaceId?: string): Promise<{ appUserId: string; actor: WorkspaceActor | null } | null> {
      const data = await fetchIdentity(authUserId, workspaceId);
      if (!data) return null;
      return { appUserId: data.appUserId, actor: parseWorkspace(data, workspaceId) };
    },
    async membership(authUserId: string, workspaceId: string): Promise<WorkspaceActor | null> {
      const data = await fetchIdentity(authUserId, workspaceId);
      return data ? parseWorkspace(data, workspaceId) : null;
    },
    async submit(
      actor: Attribution,
      key: string,
      body: string,
      modality: AmrMediaModality = 'video',
      context?: AmrSubmitContext,
    ) {
      let targetPath = videoPath;
      let targetOrigin = base;
      let timeoutMs = 90_000;
      let includeRole = true;
      if (modality === 'image') {
        targetPath = isImageEdit(body) ? imageEditPath : imageGenPath;
        timeoutMs = 120_000;
      } else if (modality === 'text') {
        targetPath = chatCompletionsPath;
        targetOrigin = linkBase;
        timeoutMs = chatTimeoutMs;
        includeRole = false;
      } else if (modality === 'audio') {
        targetPath = audioSpeechPath;
        timeoutMs = 120_000;
        try {
          const parsed = JSON.parse(body) as Record<string, unknown>;
          const params = parsed.parameters && typeof parsed.parameters === 'object'
            ? (parsed.parameters as Record<string, unknown>)
            : undefined;
          const modelStr = typeof parsed.model === 'string' ? parsed.model : '';
          if (!parsed.voice && params) {
            if (/sfx|sound[-_]?effect/i.test(modelStr) || (typeof params.text === 'string' && typeof params.prompt !== 'string')) {
              targetPath = audioSoundEffectsPath;
            } else if (typeof params.prompt === 'string') {
              targetPath = audioMusicPath;
            }
          }
        } catch {
          // default speech
        }
      }
      try {
        const response = await video(actor, targetPath, key, body, targetOrigin, timeoutMs, includeRole);
        if (!response.ok) {
          const rawCode = await readUpstreamErrorCode(response);
          const failureCode = mapStatusToFailureCode(response.status, rawCode);
          monitor?.recordMultimodal({
            modality,
            outcome: 'error',
            failureCode,
          });
          if (!(response.status === 429 && context?.defer429Log)) {
            monitor?.logMultimodalFailure?.({
              event: 'multimodal_upstream_failure',
              modality,
              failureCode,
              upstreamErrorCode: rawCode,
              httpStatus: response.status,
              jobId: context?.jobId,
              attempt: context?.attempt ?? 1,
              workspaceId: actor.workspaceId,
              phase: 'submit',
            });
          }
          return response;
        }
        const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
        const isBinaryAudio =
          modality === 'audio' && (contentType.startsWith('audio/') || contentType.includes('octet-stream'));
        if (isBinaryAudio) {
          monitor?.recordMultimodal({ modality, outcome: 'ok', failureCode: 'none' });
          return response;
        }
        let validPayload = false;
        let inlineContentPolicy = false;
        let inlineConcurrencyLimit = false;
        let inlineErrorCode: string | undefined;
        let submission: ReturnType<typeof mediaSubmissionFailure>;
        try {
          const parsed = (await response.clone().json()) as Record<string, unknown> | null;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const parsedStatus = typeof parsed.status === 'string' ? parsed.status.trim().toLowerCase() : '';
            if (parsedStatus === 'failed') {
              inlineErrorCode = extractErrorCodeFromJson(parsed);
              submission = mediaSubmissionFailure(inlineErrorCode);
            }
            if (parsedStatus === 'failed' && isContentPolicyCode(inlineErrorCode)) {
              inlineContentPolicy = true;
            } else if (parsedStatus === 'failed' && isConcurrencyLimitCode(inlineErrorCode)) {
              inlineConcurrencyLimit = true;
            } else if (submission) {
              // A failed submission can still include the original task ID.
              validPayload = false;
            } else if (modality === 'text') {
              const firstChoice = Array.isArray(parsed.choices)
                ? (parsed.choices[0] as { message?: { content?: unknown } } | undefined)
                : undefined;
              const content = firstChoice?.message?.content;
              validPayload = typeof content === 'string' || Array.isArray(content);
            } else {
              const taskId = typeof parsed.task_id === 'string' ? parsed.task_id.trim() : '';
              const hasTaskId = taskId.length > 0 && taskId !== '.' && taskId !== '..';
              const items = Array.isArray(parsed.assets)
                ? parsed.assets
                : Array.isArray(parsed.data)
                  ? parsed.data
                  : [];
              const firstAsset = items[0] as { url?: unknown; b64_json?: unknown } | undefined;
              const hasConsumableAsset = Boolean(
                firstAsset &&
                  typeof firstAsset === 'object' &&
                  ((typeof firstAsset.url === 'string' && firstAsset.url.trim().length > 0) ||
                    (typeof firstAsset.b64_json === 'string' && firstAsset.b64_json.trim().length > 0)),
              );
              validPayload = hasTaskId || hasConsumableAsset;
            }
          }
        } catch {
          validPayload = false;
        }
        const payloadFailureCode = validPayload
          ? 'none'
          : inlineContentPolicy
            ? 'content_policy'
            : inlineConcurrencyLimit
              ? 'concurrency_limit_exceeded'
              : submission?.failureCode ?? 'upstream_error';
        monitor?.recordMultimodal({
          modality,
          outcome: validPayload ? 'ok' : 'error',
          failureCode: payloadFailureCode,
        });
        if (!validPayload) {
          monitor?.logMultimodalFailure?.({
            event: 'multimodal_upstream_failure',
            modality,
            failureCode: payloadFailureCode,
            upstreamErrorCode: inlineErrorCode ?? 'invalid_upstream_payload',
            httpStatus: response.status,
            jobId: context?.jobId,
            attempt: context?.attempt ?? 1,
            workspaceId: actor.workspaceId,
            phase: 'submit',
          });
        }
        return response;
      } catch (error) {
        const isTimeout = error instanceof Error && error.name === 'TimeoutError';
        const failureCode = isTimeout ? 'timeout' : 'upstream_error';
        monitor?.recordMultimodal({
          modality,
          outcome: 'error',
          failureCode,
        });
        monitor?.logMultimodalFailure?.({
          event: 'multimodal_upstream_failure',
          modality,
          failureCode,
          upstreamErrorCode: isTimeout ? 'upstream_timeout' : 'upstream_request_failed',
          jobId: context?.jobId,
          attempt: context?.attempt ?? 1,
          workspaceId: actor.workspaceId,
          phase: 'submit',
        });
        throw error;
      }
    },
    async uploadMedia(
      actor: Attribution,
      bytes: Uint8Array,
      mimeType: string,
      idempotencySeed: string,
    ): Promise<string> {
      const effectiveMimeType = detectMediaMimeType(bytes, mimeType);
      const initKey = digest(JSON.stringify(['amr-upload-init', idempotencySeed]));
      const commitKey = digest(JSON.stringify(['amr-upload-commit', idempotencySeed]));
      const createRes = await video(
        actor,
        mediaUploadsPath,
        initKey,
        JSON.stringify({ size_bytes: bytes.byteLength, mime_type: effectiveMimeType }),
        base,
        30_000,
      );
      if (!createRes.ok) {
        const errText = await createRes.text().catch(() => '');
        if (createRes.status === 429 || createRes.status >= 500) {
          throw new TransientAmrError(`AMR media upload init transient HTTP ${createRes.status}`, createRes.status);
        }
        throw new Error(`AMR media upload init failed (HTTP ${createRes.status}): ${errText.slice(0, 200)}`);
      }
      const created = (await createRes.json()) as { asset_id?: string; upload_url?: string };
      if (!created.asset_id || !created.upload_url) {
        throw new Error('AMR media upload init returned invalid payload');
      }
      const putRes = await request(created.upload_url, {
        method: 'PUT',
        headers: { 'Content-Type': effectiveMimeType, 'Content-Length': String(bytes.byteLength) },
        body: bytes as unknown as BodyInit,
        signal: AbortSignal.timeout(60_000),
      });
      if (!putRes.ok) {
        await putRes.body?.cancel();
        if (putRes.status === 429 || putRes.status >= 500) {
          throw new TransientAmrError(`AMR media upload PUT transient HTTP ${putRes.status}`, putRes.status);
        }
        throw new Error(`AMR media upload PUT failed (HTTP ${putRes.status})`);
      }
      const commitRes = await video(
        actor,
        `${mediaUploadsPath}/${encodeURIComponent(created.asset_id)}/commit`,
        commitKey,
        '{}',
        base,
        30_000,
      );
      if (!commitRes.ok) {
        const errText = await commitRes.text().catch(() => '');
        if (commitRes.status === 429 || commitRes.status >= 500) {
          throw new TransientAmrError(`AMR media upload commit transient HTTP ${commitRes.status}`, commitRes.status);
        }
        throw new Error(`AMR media upload commit failed (HTTP ${commitRes.status}): ${errText.slice(0, 200)}`);
      }
      return created.asset_id;
    },
    receipt(actor: Attribution, key: string, fingerprint: string, modality: AmrMediaModality = 'video') {
      if (!/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error('Invalid fingerprint');
      if (modality === 'text') throw new Error('Synchronous chat completions have no media task endpoint');
      const basePath = modality === 'image' ? imageTaskPath : modality === 'audio' ? audioTaskPath : videoPath;
      return video(actor, basePath + '?fingerprint=' + fingerprint, key);
    },
    inspect(actor: Attribution, taskId: string, modality: AmrMediaModality = 'video') {
      if (modality === 'text') throw new Error('Synchronous chat completions have no media task endpoint');
      const basePath = modality === 'image' ? imageTaskPath : modality === 'audio' ? audioTaskPath : videoPath;
      return video(actor, basePath + '/' + encodeURIComponent(taskId));
    },
    async pilot(actor: WorkspaceActor) {
      const secret = env.OPENTV_PILOT_SERVICE_TOKEN;
      if (!secret || secret.length < 32 || secret === token || secret === env.OPENDESIGN_PILOT_SERVICE_TOKEN) {
        throw new Error('Dedicated Pilot credential required');
      }
      const response = await request(new URL(standaloneApiPrefix + '/internal/pilot/authorizations', base), {
        method: 'POST', signal: AbortSignal.timeout(5000), redirect: 'error',
        headers: { 'x-opentv-pilot-service-token': secret, 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor: actor.appUserId, workspace: actor.workspaceId }),
      });
      if (!response.ok) throw new Error('Pilot authorization rejected');
      const grant = await response.json();
      if (!grant.id?.startsWith('otv_') || grant.actor !== actor.appUserId || grant.workspace !== actor.workspaceId) {
        throw new Error('Invalid Pilot issuer or scope');
      }
      return grant;
    },
  };
}
export type Amr = ReturnType<typeof amr>;
