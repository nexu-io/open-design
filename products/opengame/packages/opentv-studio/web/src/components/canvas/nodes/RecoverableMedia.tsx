import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { isExternalAssetUrl, localAssetLocation } from '@shared/asset-urls';
import type { AssetRef, CanvasNodeData } from '@shared/types';
import { ThumbnailFallback } from '@/components/common/MediaThumbnail';
import { isCloud } from '@/api/cloud';
import { api } from '@/api/client';
import { getUploadPreviewUrl } from '@/utils/uploadPreviewCache';
import { useAppStore } from '@/store/useAppStore';
import {
  buildReadyPreviewCacheKey,
  consumeAutoRenewAttempt,
  forgetMediaPreviewReady,
  isMediaPreviewReady,
  markMediaPreviewReady,
  type AutoRenewTracker,
} from './mediaReadyCache';
import './recoverable-media.css';

export function useMediaPreviewUrl(projectId: string | null, id: string, data: CanvasNodeData) {
  const asset = data.outputAssets?.[0];
  const src = asset ? api.getAssetFileUrl(projectId, asset)
    : data.uploadState === 'uploading' ? getUploadPreviewUrl(id) ?? '' : '';
  return usePreviewRetry(src);
}

export function usePreviewRetry(src: string) {
  const [retry, setRetry] = useState(0);
  // Reusing the exact URL can attach a retry to the browser's still-pending request.
  const url = retry && src && !isExternalAssetUrl(src) ? src + '&retry=' + retry : src;
  return { url, retryPreview: () => setRetry(Date.now()) };
}

const messages = {
  checking: ['正在核对原文件…', 'Checking original file…'],
  missing: ['找不到原文件。可选择相同文件的副本恢复。', 'File missing. Locate an identical copy to restore it.'],
  'manual-restore': ['此磁盘无法安全地自动恢复。请将原文件手动放回项目中的以下位置，再点「重新加载」。', 'This drive cannot safely restore the file. Put the original back manually at this project path, then click Reload.'],
  'unverified-missing': ['没有原文件校验记录。请放回原路径后重试，或单独导入新素材。', 'No original checksum. Return the file to its original location or import a new asset.'],
  mismatch: ['内容与原文件不符。请放回原文件或单独导入。', 'Contents differ. Return the original file or import a new asset.'],
  wrong: ['所选文件与原版不符，未更改素材。', 'The selected file differs. Nothing was changed.'],
  changed: ['原记录已变更，请重新加载。', 'The original record changed. Reload to check again.'],
  timeout: ['加载超时，请重新加载。', 'Loading timed out. Please retry.'],
  failed: ['无法读取素材，请检查原文件后重试。', 'Cannot load this asset. Check the file and retry.'],
  restoring: ['正在校验并恢复原文件…', 'Verifying and restoring the original…'],
} as const;

type State = 'loading' | 'ready' | keyof typeof messages;

interface Props {
  projectId: string;
  canvasId: string;
  asset: AssetRef;
  previewKey: string;
  onReady: (key: string) => void;
  retryPreview: () => void;
  children: ReactNode;
}

export function RecoverableMedia({ projectId, canvasId, asset, previewKey, onReady, retryPreview, children }: Props) {
  const zh = useAppStore(s => s.locale === 'zh-CN');
  const refreshHealth = useAppStore(s => s.refreshCanvasMediaHealth);
  const refreshAssets = useAppStore(s => s.refreshProjectAssets);
  const resolvedImageUrl = asset.kind === 'image' ? api.getAssetFileUrl(projectId, asset) : '';
  const readyCacheKey = buildReadyPreviewCacheKey(previewKey, resolvedImageUrl, asset.kind);
  const [state, setState] = useState<State>(() => (isMediaPreviewReady(readyCacheKey) ? 'ready' : 'loading'));
  const refreshed = useRef<AutoRenewTracker | null>(null);
  const [candidate, setCandidate] = useState<File>();
  const [unverified, setUnverified] = useState(false);
  const preview = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const current = useRef<AbortController | null>(null);
  const location = localAssetLocation(asset);
  const local = !isExternalAssetUrl(asset.url) && !!location.relativePath &&
    (!location.sourceProjectId || location.sourceProjectId === projectId);

  useEffect(() => () => current.current?.abort(), []);
  useLayoutEffect(() => {
    if (state !== 'loading') return;
    const root = preview.current;
    if (!root) return;
    const img = root.querySelector<HTMLImageElement>('img');
    if (img && img.complete && img.naturalWidth > 0 && !img.dataset.posterFailed) {
      markMediaPreviewReady(readyCacheKey);
      setState('ready');
    }
  }, [state, readyCacheKey]);
  useEffect(() => {
    onReady(state === 'ready' ? previewKey : '');
    if (state !== 'loading') return;
    const isMediaAlreadyReady = () => {
      const root = preview.current;
      if (!root) return false;
      const img = root.querySelector<HTMLImageElement>('img');
      if (img && img.complete && img.naturalWidth > 0 && !img.dataset.posterFailed) return true;
      const video = root.querySelector<HTMLVideoElement>('video');
      if (video && video.readyState >= 1) return true;
      return false;
    };
    if (isMediaAlreadyReady()) {
      markMediaPreviewReady(readyCacheKey);
      setState('ready');
      return;
    }
    const timeoutMs = isCloud() || isExternalAssetUrl(asset.url) ? 45_000 : 15_000;
    let timer = 0;
    let videoGraceUsed = false;
    let waitingForVisibility = false;
    const arm = () => {
      window.clearTimeout(timer);
      if (typeof document !== 'undefined' && document.hidden) {
        // Browsers suspend <video preload="metadata"> in background tabs; do not
        // count hidden-tab suspension against the load timeout.
        waitingForVisibility = true;
        return;
      }
      waitingForVisibility = false;
      timer = window.setTimeout(() => {
        if (isMediaAlreadyReady()) {
          markMediaPreviewReady(readyCacheKey);
          setState('ready');
          return;
        }
        if (typeof document !== 'undefined' && document.hidden) {
          waitingForVisibility = true;
          return;
        }
        const video = preview.current?.querySelector<HTMLVideoElement>('video');
        // VideoFrame defers attaching `src` while offscreen or waiting in the
        // metadata concurrency queue; keep waiting instead of reporting timeout.
        if (video && !video.getAttribute('src')) {
          arm();
          return;
        }
        // Grant one extra window when a cloud video is actively streaming metadata from S3.
        if (
          video
          && !videoGraceUsed
          && !video.error
          && video.networkState === HTMLMediaElement.NETWORK_LOADING
        ) {
          videoGraceUsed = true;
          arm();
          return;
        }
        const thumb = preview.current?.querySelector<HTMLImageElement>('img[data-thumbnail]');
        // A queued encode says nothing about the original. Give an image its
        // own load budget, or check the video while keeping the play control.
        if (thumb && !fallback) {
          setFallback(true);
          if (thumb.dataset.thumbnail === 'video') void posterUnavailable();
        } else {
          setState('timeout');
        }
      }, timeoutMs);
    };
    const onVisibilityChange = () => {
      if (typeof document === 'undefined' || document.hidden) return;
      if (isMediaAlreadyReady()) {
        markMediaPreviewReady(readyCacheKey);
        setState('ready');
        return;
      }
      const video = preview.current?.querySelector<HTMLVideoElement>('video');
      if (
        video
        && video.readyState === 0
        && !video.error
        && video.getAttribute('src')
        && video.networkState === HTMLMediaElement.NETWORK_IDLE
      ) {
        video.load();
      }
      if (waitingForVisibility) arm();
    };
    arm();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [state, previewKey, readyCacheKey, onReady, fallback, asset.url]);

  async function posterUnavailable() {
    // A missing encoder must not block playback or hash every clip on pan.
    setState('ready');
    if (!local) return;
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    try {
      const exists = await api.assetFileExists(projectId, location.relativePath, signal);
      if (!signal.aborted && !exists) void check(false);
    } catch {
      // A failed HEAD is inconclusive. Playback errors still trigger recovery.
    }
  }

  async function check(retry: boolean, file?: File) {
    forgetMediaPreviewReady(readyCacheKey);
    if (isCloud() && !isExternalAssetUrl(asset.url)) {
      if (retry) {
        refreshed.current = null;
      } else {
        const decision = consumeAutoRenewAttempt(refreshed.current, asset.id);
        refreshed.current = decision.next;
        if (!decision.allowed) return setState('failed');
      }
      try {
        await api.renewMedia(location.sourceProjectId ?? projectId, location.relativePath);
        setState('loading');
        retryPreview();
      } catch {
        setState('failed');
      }
      return;
    }
    if (!local) {
      if (retry) {
        setFallback(false);
        retryPreview();
        setState('loading');
      } else {
        setState('failed');
      }
      return;
    }
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setCandidate(undefined);
    // A browser may report a network error when the server cancels an upload mid-transfer.
    if (file && asset.sizeBytes != null && file.size > asset.sizeBytes) return setState('wrong');
    setState(file ? 'restoring' : 'checking');
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(file ? 120_000 : 15_000)]);
      const result = await api.recoverAsset(projectId, { ...asset, relativePath: location.relativePath }, file, signal);
      if (controller.signal.aborted) return;
      if (result === 'ready' || result === 'unverified') {
        // A readable file can still fail to decode. Only a deliberate retry may remount it.
        if (!retry) return setState('failed');
        setFallback(false);
        retryPreview();
        setUnverified(result === 'unverified');
        setState('loading');
        void refreshHealth(projectId, canvasId);
        void refreshAssets(projectId);
      } else {
        setState(file && result === 'mismatch' ? 'wrong' : result);
      }
    } catch (error) {
      if (!controller.signal.aborted) setState(error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'failed');
    }
  }

  if (state === 'ready' || state === 'loading') {
    const loading = state === 'loading';
    return (
      <div
        ref={preview}
        className="otv-original-preview"
        inert={loading}
        onLoadCapture={event => {
          if (event.target instanceof HTMLImageElement && !event.target.dataset.posterFailed) {
            markMediaPreviewReady(readyCacheKey);
            setState('ready');
          }
        }}
        onLoadedMetadataCapture={() => setState('ready')}
        onErrorCapture={event => {
          const thumb = event.target instanceof HTMLImageElement && event.target.dataset.thumbnail;
          // Image thumbnails retry the original. Only its failure needs recovery.
          if (thumb) setFallback(true);
          if (thumb === 'video') void posterUnavailable();
          else if (!thumb) {
            forgetMediaPreviewReady(readyCacheKey);
            void check(false);
          }
        }}
      >
        <ThumbnailFallback.Provider value={fallback}>{children}</ThumbnailFallback.Provider>
        {loading && <span role="status">{zh ? '加载素材中…' : 'Loading asset…'}</span>}
        {!loading && unverified && (
          <small role="status">{zh ? '已读取原路径，旧素材内容无法核验' : 'Loaded from the original path. Contents unverified.'}</small>
        )}
      </div>
    );
  }
  const busy = state === 'checking' || state === 'restoring';
  return (
    <div className="otv-asset-recovery nodrag nopan" onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
      <span role="status">
        {candidate
          ? (zh ? `核验「${candidate.name}」，内容相同时恢复到项目原位置。` : `Restore “${candidate.name}” to the original location only if it matches.`)
          : messages[state][zh ? 0 : 1]}
        {state === 'manual-restore' && <><br />{location.relativePath}</>}
      </span>
      {candidate ? (
        <>
          <Button type="button" size="sm" variant="secondary" onClick={() => setCandidate(undefined)}>{zh ? '取消' : 'Cancel'}</Button>
          <Button type="button" size="sm" variant="primary" onClick={() => void check(true, candidate)}>
            {zh ? '核验并恢复' : 'Verify and restore'}
          </Button>
        </>
      ) : !busy && (
        <>
          <Button type="button" size="sm" variant="secondary" onClick={() => void check(true)}>
            {zh ? '重新加载' : 'Reload'}
          </Button>
          {(state === 'missing' || state === 'wrong') && (
            <>
              <input hidden type="file" ref={input} accept={asset.kind + '/*'} onChange={event => {
                setCandidate(event.target.files?.[0]);
                event.target.value = '';
              }} />
              <Button type="button" size="sm" variant="secondary" onClick={() => input.current?.click()}>
                {zh ? '选择原文件' : 'Locate original'}
              </Button>
            </>
          )}
        </>
      )}
    </div>
  );
}
