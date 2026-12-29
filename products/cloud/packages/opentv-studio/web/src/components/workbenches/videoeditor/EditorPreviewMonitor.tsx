import { cardOpacity, cardWindows, speakerAppearance } from './packagingPreview';
import { cardInk, subtitleInk } from '@shared/editor-subtitle';
import { useStore, type StoreApi } from 'zustand';
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import RiArrowLeftSLine from 'open-design-ui/icons/arrow-left-s-line';
import RiArrowRightSLine from 'open-design-ui/icons/arrow-right-s-line';
import RiAspectRatioLine from 'open-design-ui/icons/aspect-ratio-line';
import RiCollapseDiagonalLine from 'open-design-ui/icons/collapse-diagonal-line';
import RiExpandDiagonalLine from 'open-design-ui/icons/expand-diagonal-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiPauseLine from 'open-design-ui/icons/pause-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiSkipBackLine from 'open-design-ui/icons/skip-back-line';
import RiSkipForwardLine from 'open-design-ui/icons/skip-forward-line';
import RiVolumeMuteLine from 'open-design-ui/icons/volume-mute-line';
import RiVolumeUpLine from 'open-design-ui/icons/volume-up-line';
import { Button } from 'open-design-ui/button';
import type { EditorTimelineClip, EditorTimelineState } from '@shared/types';
import { isExternalAssetUrl } from '@shared/asset-urls';
import { isCloud } from '@/api/cloud';
import { api } from '@/api/client';
import { getSignedCacheVersion, subscribeSignedAssets } from '@/api/cloudAssetCache';
import { SafeZoneOverlay } from '@/components/common/SafeZoneOverlay';
import { useI18n } from '@/store/useI18n';
import {
  clampNum,
  computeActualContentEndSec,
  computeClipTargetTime,
  findActiveClipsAtTime,
  formatTimecode,
  getPreviewCssFilter,
  parseAspectNumeric,
  resolveEffectiveClipKeepAudio,
  resolveTimelineClipMediaCandidates,
} from './timelineUtils';

export interface EditorPreviewMonitorProps {
  timeline: EditorTimelineState;
  projectId: string | null;
  posterUrlByNodeId?: Readonly<Record<string, string>>;
  playhead: StoreApi<number>;
  playing: boolean;
  muted: boolean;
  isZh: boolean;
  onPlayingChange: (playing: boolean) => void;
  onToggleMute: () => void;
  onResolveClipSourceDuration?: (clipId: string, durationSec: number) => void;
  onSyncUpstream?: () => void;
}

// The timeline rounds to milliseconds. Even a small drag can cross a frame boundary.
const SEEK_EPSILON_SEC = 0.001;

function resolveMediaCandidates(
  projectId: string | null,
  clip: Pick<EditorTimelineClip, 'assetPath' | 'thumbnailUrl' | 'sourceProjectId'>,
): string[] {
  return resolveTimelineClipMediaCandidates(projectId, clip, (pid, ref) =>
    api.getAssetFileUrl(pid, ref),
  );
}

function resolveMediaSrc(projectId: string | null, clip: EditorTimelineClip): string {
  return resolveMediaCandidates(projectId, clip)[0] ?? '';
}

function getTransitionLayerStyle(
  transitionType: string,
  progress: number,
  isIncoming: boolean,
): React.CSSProperties {
  const p = clampNum(progress, 0, 1);
  if (transitionType === 'fade') {
    if (isIncoming) {
      return { opacity: p < 0.5 ? 0 : (p - 0.5) * 2 };
    }
    return { opacity: p < 0.5 ? 1 - p * 2 : 0 };
  }
  if (transitionType === 'dissolve') {
    return { opacity: isIncoming ? p : 1 - p };
  }
  if (transitionType === 'wipeleft') {
    if (!isIncoming) return { opacity: 1 };
    return { clipPath: `inset(0 ${(1 - p) * 100}% 0 0)` };
  }
  if (transitionType === 'wiperight') {
    if (!isIncoming) return { opacity: 1 };
    return { clipPath: `inset(0 0 0 ${(1 - p) * 100}%)` };
  }
  if (transitionType === 'slideleft') {
    if (isIncoming) {
      return { transform: `translateX(${(1 - p) * 100}%)` };
    }
    return { transform: `translateX(${-p * 100}%)` };
  }
  return {};
}

export const EditorPreviewMonitor: React.FC<EditorPreviewMonitorProps> = ({
  timeline,
  projectId,
  posterUrlByNodeId,
  playhead,
  playing,
  muted,
  isZh,
  onPlayingChange,
  onToggleMute,
  onResolveClipSourceDuration,
  onSyncUpstream,
}) => {
  const { editorGuardrails } = useI18n();
  const stageShellRef = useRef<HTMLDivElement>(null);
  const activeVideoRef = useRef<HTMLVideoElement | null>(null);
  const outgoingVideoRef = useRef<HTMLVideoElement | null>(null);
  const audioRefsMap = useRef<Map<string, HTMLAudioElement>>(new Map());
  const playheadSec = useStore(playhead);
  const playingRef = useRef(playing);
  const autoplayMutedRef = useRef(false);
  const onPlayingRef = useRef(onPlayingChange);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showSafeZone, setShowSafeZone] = useState(false);
  const [mediaFailState, setMediaFailState] = useState<{ key: string; count: number }>({
    key: '',
    count: 0,
  });
  const [readyVideoKey, setReadyVideoKey] = useState('');
  const [retryNonce, setRetryNonce] = useState(0);
  const [renewingClipKey, setRenewingClipKey] = useState('');
  const autoRenewedRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const signedAssetVersion = useSyncExternalStore(
    subscribeSignedAssets,
    getSignedCacheVersion,
    getSignedCacheVersion,
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  playingRef.current = playing;
  onPlayingRef.current = onPlayingChange;

  const windows = useMemo(() => cardWindows(timeline), [timeline]);
  const { titleCard, endingCard } = timeline.packaging ?? {};
  const titleOpacity = cardOpacity(playheadSec, windows.title);
  const endingOpacity = cardOpacity(playheadSec, windows.ending, true);
  const actualEnd = useMemo(() => computeActualContentEndSec(timeline), [timeline]);
  const totalDuration = actualEnd > 0 ? actualEnd : 0;
  const snapshot = useMemo(
    () => findActiveClipsAtTime(timeline, playheadSec),
    [timeline, playheadSec],
  );

  const audioClips = useMemo(
    () => timeline.clips.filter((c) => c.track !== 'video'),
    [timeline.clips],
  );

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Real-time RAF playback clock
  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      const next = playhead.getState() + dt;
      if (next >= totalDuration) {
        playhead.setState(totalDuration);
        onPlayingRef.current(false);
        return;
      }
      playhead.setState(next);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playhead, playing, totalDuration]);

  // Sync active video element
  const activeClip = snapshot.video.activeClip;
  const outgoingClip = snapshot.video.outgoingClip;

  const activeCandidates = useMemo(
    () => (activeClip ? resolveMediaCandidates(projectId, activeClip) : []),
    [projectId, activeClip, signedAssetVersion],
  );
  const activeMediaKey = activeClip ? `${activeClip.id}:${activeCandidates.join('|')}` : '';
  const activeFailCount = mediaFailState.key === activeMediaKey ? mediaFailState.count : 0;
  const activeUrl = activeCandidates[activeFailCount] ?? '';
  const activeMediaExhausted = Boolean(
    activeClip && activeFailCount >= activeCandidates.length,
  );
  const activeRenewOwner = activeClip ? (activeClip.sourceProjectId || projectId || '') : '';
  const activeRenewKey =
    isCloud() && activeClip && activeRenewOwner && activeClip.assetPath && !isExternalAssetUrl(activeClip.assetPath)
      ? `${activeRenewOwner}:${activeClip.assetPath}`
      : '';
  const isRenewingActiveClip = Boolean(activeRenewKey && renewingClipKey === activeRenewKey);
  const activeVideoKey = activeClip && activeUrl ? `${activeClip.id}:${activeUrl}:${retryNonce}` : '';
  const activePosterUrl =
    activeClip?.kind === 'video' && activeClip.sourceNodeId
      ? posterUrlByNodeId?.[activeClip.sourceNodeId]
      : undefined;
  const activeVideoLoading = Boolean(
    activeClip?.kind === 'video' && activeUrl && !activeMediaExhausted && readyVideoKey !== activeVideoKey,
  );
  const outgoingUrl = useMemo(
    () => (outgoingClip ? resolveMediaSrc(projectId, outgoingClip) : ''),
    [projectId, outgoingClip, signedAssetVersion],
  );

  const renewClipMedia = useCallback(
    async (
      clip: Pick<EditorTimelineClip, 'assetPath' | 'sourceProjectId'>,
      manual: boolean,
      isActiveVisual: boolean,
    ) => {
      if (!isCloud()) return;
      const owner = clip.sourceProjectId || projectId;
      if (!owner || !clip.assetPath || isExternalAssetUrl(clip.assetPath)) return;
      const key = `${owner}:${clip.assetPath}`;
      if (!manual && autoRenewedRef.current.has(key)) return;
      autoRenewedRef.current.add(key);
      const urlBefore = isActiveVisual ? api.getAssetFileUrl(owner, clip.assetPath) : '';
      if (isActiveVisual && mountedRef.current) setRenewingClipKey(key);
      try {
        await api.renewMedia(owner, clip.assetPath);
        if (!mountedRef.current || !isActiveVisual) return;
        setMediaFailState({ key: '', count: 0 });
        // Only force a nonce remount when the resolved URL string stayed identical (e.g. CDN fallback);
        // when S3 returned a fresh presigned URL, the signed-cache tick already remounts via activeVideoKey.
        const urlAfter = api.getAssetFileUrl(owner, clip.assetPath);
        if (!urlAfter || urlAfter === urlBefore) {
          setReadyVideoKey('');
          setRetryNonce((n) => n + 1);
        }
      } catch {
        // Non-blocking: fall back to retry UI without disrupting timeline editing or other clips.
      } finally {
        if (isActiveVisual && mountedRef.current) {
          setRenewingClipKey((curr) => (curr === key ? '' : curr));
        }
      }
    },
    [projectId],
  );

  useEffect(() => {
    if (!activeClip || !activeMediaExhausted || !activeRenewKey) return;
    if (autoRenewedRef.current.has(activeRenewKey)) return;
    void renewClipMedia(activeClip, false, true);
  }, [activeClip, activeMediaExhausted, activeRenewKey, renewClipMedia]);

  // Recover background cloud audio clips whose cached presigned URL expired or was evicted
  // before `<audio>` could fire `onError`, without disturbing active video playback.
  useEffect(() => {
    if (!isCloud() || !projectId) return;
    for (const clip of audioClips) {
      const owner = clip.sourceProjectId || projectId;
      if (!owner || !clip.assetPath || isExternalAssetUrl(clip.assetPath)) continue;
      if (resolveMediaSrc(projectId, clip)) continue;
      const key = `${owner}:${clip.assetPath}`;
      if (autoRenewedRef.current.has(key)) continue;
      void renewClipMedia(clip, false, false);
    }
  }, [audioClips, projectId, signedAssetVersion, renewClipMedia]);

  const handleRetryPreview = useCallback(() => {
    setMediaFailState({ key: activeMediaKey, count: 0 });
    setReadyVideoKey('');
    if (activeClip && activeRenewKey) {
      void renewClipMedia(activeClip, true, true);
    } else {
      setRetryNonce((n) => n + 1);
    }
  }, [activeClip, activeMediaKey, activeRenewKey, renewClipMedia]);

  useEffect(() => {
    autoplayMutedRef.current = false;
  }, [activeUrl, muted]);

  const playVideoSafely = (el: HTMLVideoElement) => {
    const promise = el.play();
    if (promise && typeof promise.catch === 'function') {
      void promise.catch(() => {
        if (!el.muted) {
          autoplayMutedRef.current = true;
          el.muted = true;
          void el.play().catch(() => {});
        }
      });
    }
  };

  useEffect(() => {
    const el = activeVideoRef.current;
    if (!el || !activeClip || activeClip.kind !== 'video') return;
    const speed = clampNum(activeClip.speed ?? 1, 0.5, 2.0);
    const targetTime = computeClipTargetTime(activeClip, playheadSec, el.duration);
    el.playbackRate = speed;
    const effectiveKeepClipAudio = resolveEffectiveClipKeepAudio(activeClip, timeline);
    el.muted =
      muted ||
      autoplayMutedRef.current ||
      Boolean(activeClip.muted) ||
      activeClip.volume === 0 ||
      effectiveKeepClipAudio === false;
    el.volume = clampNum(activeClip.volume ?? 1, 0, 1);

    if (playing) {
      if (
        el.readyState >= 2 &&
        !el.seeking &&
        Math.abs(el.currentTime - targetTime) > 0.35
      ) {
        try {
          el.currentTime = targetTime;
        } catch {
          // Ignore seek errors before metadata loads
        }
      }
      if (el.paused && el.readyState >= 1) {
        playVideoSafely(el);
      }
    } else {
      if (!el.paused) el.pause();
      if (el.readyState < 1) return; // loadedmetadata applies the latest playhead.
      const seek = () => {
        if (Math.abs(el.currentTime - targetTime) <= SEEK_EPSILON_SEC) return;
        try {
          el.currentTime = targetTime;
        } catch {
          // Ignore seek errors if the media was unloaded.
        }
      };
      // Coalesce drags during decoding. Only the newest target should follow an in-flight seek.
      if (el.seeking) {
        el.addEventListener('seeked', seek, { once: true });
        return () => el.removeEventListener('seeked', seek);
      }
      seek();
    }
  }, [activeClip, activeUrl, playheadSec, playing, muted, timeline.keepClipAudio, timeline.packaging?.keepClipAudio]);

  // Sync outgoing transition video element
  useEffect(() => {
    const el = outgoingVideoRef.current;
    if (!el || !outgoingClip || outgoingClip.kind !== 'video') return;
    const speed = clampNum(outgoingClip.speed ?? 1, 0.5, 2.0);
    const targetTime = Math.max(
      0,
      (outgoingClip.trimStartSec ?? 0) +
        Math.max(0, outgoingClip.durationSec - 0.05) * speed,
    );
    el.muted = true;
    if (!el.paused) el.pause();
    if (Math.abs(el.currentTime - targetTime) > 0.1) {
      try {
        el.currentTime = targetTime;
      } catch {
        // Ignore seek errors
      }
    }
  }, [outgoingClip]);

  // Sync all audio tracks (VO, BGM, SFX)
  useEffect(() => {
    for (const clip of audioClips) {
      const el = audioRefsMap.current.get(clip.id);
      if (!el) continue;

      const isActive =
        !clip.muted &&
        !muted &&
        playheadSec >= clip.startSec &&
        playheadSec < clip.startSec + clip.durationSec;

      const speed = clampNum(clip.speed ?? 1, 0.5, 2.0);
      const targetTime = Math.max(
        0,
        (clip.trimStartSec ?? 0) + (playheadSec - clip.startSec) * speed,
      );

      el.muted = muted || Boolean(clip.muted);
      el.volume = clampNum(clip.volume ?? 1, 0, 1);
      el.playbackRate = speed;

      if (playing && isActive) {
        if (Math.abs(el.currentTime - targetTime) > 0.28) {
          try {
            el.currentTime = targetTime;
          } catch {
            // Ignore seek errors
          }
        }
        if (el.paused) {
          void el.play().catch(() => {});
        }
      } else {
        if (!el.paused) el.pause();
        if (isActive && Math.abs(el.currentTime - targetTime) > 0.08) {
          try {
            el.currentTime = targetTime;
          } catch {
            // Ignore seek errors
          }
        }
      }
    }
  }, [audioClips, playheadSec, playing, muted]);

  const toggleFullscreen = async () => {
    const target = stageShellRef.current;
    if (!target) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await target.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen denial
    }
  };

  const aspectNumeric = parseAspectNumeric(timeline.aspectRatio);

  const incomingTransStyle =
    outgoingClip && snapshot.video.transitionType !== 'none'
      ? getTransitionLayerStyle(
          snapshot.video.transitionType,
          snapshot.video.transitionProgress,
          true,
        )
      : {};

  const outgoingTransStyle =
    outgoingClip && snapshot.video.transitionType !== 'none'
      ? getTransitionLayerStyle(
          snapshot.video.transitionType,
          snapshot.video.transitionProgress,
          false,
        )
      : {};

  return (
    <div className="otv-ve-monitor" ref={stageShellRef}>
      <div className="otv-ve-stage-viewport">
        <div className="otv-ve-stage-bounds">
          <div
            className="otv-ve-stage-frame"
            style={{
              '--ve-aspect': String(aspectNumeric),
              '--card-white': subtitleInk.white,
              '--card-black': subtitleInk.black,
              '--card-guofeng': cardInk.guofeng,
              '--card-outline': cardInk.outline,
              '--card-subtitle': cardInk.subtitle,
              '--card-episode': cardInk.episode,
              '--card-badge': cardInk.badge,
            } as React.CSSProperties}
            data-aspect={timeline.aspectRatio}
          >
            {outgoingClip && outgoingUrl && (
              <div className="otv-ve-stage-layer" style={outgoingTransStyle}>
                {outgoingClip.kind === 'video' ? (
                  <video
                    ref={outgoingVideoRef}
                    src={outgoingUrl}
                    playsInline
                    muted
                    preload="auto"
                    style={{ filter: getPreviewCssFilter(outgoingClip) }}
                  />
                ) : (
                  <img
                    src={outgoingUrl}
                    alt={outgoingClip.label}
                    draggable={false}
                    style={{ filter: getPreviewCssFilter(outgoingClip) }}
                  />
                )}
              </div>
            )}

            {activeClip && activeUrl ? (
              <div className="otv-ve-stage-layer" style={incomingTransStyle}>
                {activeClip.kind === 'video' ? (
                  <>
                    <video
                      key={activeVideoKey}
                      ref={activeVideoRef}
                      src={activeUrl}
                      poster={activePosterUrl}
                      playsInline
                      preload="auto"
                      style={{ filter: getPreviewCssFilter(activeClip) }}
                      onLoadedMetadata={(e) => {
                        const el = e.currentTarget;
                        const targetTime = computeClipTargetTime(
                          activeClip,
                          playhead.getState(),
                          el.duration,
                        );
                        if (Math.abs(el.currentTime - targetTime) > SEEK_EPSILON_SEC) {
                          try {
                            el.currentTime = targetTime;
                          } catch {
                            // Ignore seek errors
                          }
                        } else if (!playingRef.current && el.readyState < 2 && targetTime === 0) {
                          // Nudge Chromium/Electron to paint frame 0 when paused at start
                          try {
                            el.currentTime = Math.min(0.001, Number.isFinite(el.duration) ? el.duration : 0.001);
                          } catch {
                            // Ignore seek errors
                          }
                        }
                        if (el.readyState >= 2) {
                          setReadyVideoKey(activeVideoKey);
                        }
                        if (Number.isFinite(el.duration) && el.duration > 0) {
                          onResolveClipSourceDuration?.(activeClip.id, el.duration);
                        }
                        if (playingRef.current && el.paused) {
                          playVideoSafely(el);
                        }
                      }}
                      onLoadedData={() => {
                        if (activeRenewKey) autoRenewedRef.current.delete(activeRenewKey);
                        setReadyVideoKey(activeVideoKey);
                      }}
                      onCanPlay={() => {
                        if (activeRenewKey) autoRenewedRef.current.delete(activeRenewKey);
                        setReadyVideoKey(activeVideoKey);
                      }}
                      onError={() => {
                        setMediaFailState((prev) => ({
                          key: activeMediaKey,
                          count: prev.key === activeMediaKey ? prev.count + 1 : 1,
                        }));
                      }}
                      onClick={() => onPlayingChange(!playing)}
                    />
                    {activeVideoLoading && (
                      <div className="otv-ve-stage-loading" role="status" aria-live="polite">
                        <RiLoader4Line size={16} className="otv-spin" aria-hidden="true" />
                        <span>{isZh ? '视频加载中…' : 'Loading video…'}</span>
                      </div>
                    )}
                  </>
                ) : (
                  <img
                    key={`${activeClip.id}:${activeUrl}:${retryNonce}`}
                    src={activeUrl}
                    alt={activeClip.label}
                    draggable={false}
                    style={{ filter: getPreviewCssFilter(activeClip) }}
                    onLoad={() => {
                      if (activeRenewKey) autoRenewedRef.current.delete(activeRenewKey);
                    }}
                    onError={() => {
                      setMediaFailState((prev) => ({
                        key: activeMediaKey,
                        count: prev.key === activeMediaKey ? prev.count + 1 : 1,
                      }));
                    }}
                    onClick={() => onPlayingChange(!playing)}
                  />
                )}
              </div>
            ) : isRenewingActiveClip ? (
              <div className="otv-ve-stage-empty" role="status" aria-live="polite">
                <RiLoader4Line size={24} className="otv-spin" aria-hidden="true" />
                <span>{isZh ? '正在刷新素材预览…' : 'Refreshing media preview…'}</span>
              </div>
            ) : (
              <div className="otv-ve-stage-empty">
                <RiFilmLine size={28} aria-hidden="true" />
                <span>
                  {activeMediaExhausted
                    ? isZh
                      ? `无法预览「${activeClip?.label}」，请检查素材文件是否存在或重试`
                      : `Cannot preview “${activeClip?.label}”. Check the source file or retry.`
                    : timeline.clips.some((c) => c.track === 'video')
                      ? isZh
                        ? '当前播放头位置无画面片段'
                        : 'No visual clip at current playhead'
                      : isZh
                        ? '从左侧画布素材或资产库添加视频/图片到时间线'
                        : 'Add video or image clips from the media bin'}
                </span>
                {activeMediaExhausted ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={handleRetryPreview}
                  >
                    <span>{isZh ? '重新加载预览' : 'Retry preview'}</span>
                  </Button>
                ) : (
                  !timeline.clips.some((c) => c.track === 'video') &&
                  onSyncUpstream && (
                    <Button
                      type="button"
                      variant="plain"
                      size="sm"
                      className="otv-ve-stage-sync-btn"
                      icon={<RiRefreshLine size={13} aria-hidden="true" />}
                      data-testid="ve-sync-upstream-btn"
                      onClick={onSyncUpstream}
                    >
                      <span>{editorGuardrails.syncUpstreamBtn}</span>
                    </Button>
                  )
                )}
              </div>
            )}

            {showSafeZone && <SafeZoneOverlay aspectNumeric={aspectNumeric} />}

            {activeClip && titleOpacity > 0 && titleCard?.title?.trim() && (
              <div className="otv-ve-card" data-style={titleCard.style} style={{ opacity: titleOpacity }}>
                {titleCard.episode?.trim() && <span className="otv-ve-episode">{titleCard.episode.trim()}</span>}
                {titleCard.title.trim()}
                {titleCard.subtitle?.trim() && <small>{titleCard.subtitle.trim()}</small>}
              </div>
            )}
            {activeClip && endingOpacity > 0 && endingCard?.text?.trim() && (
              <div className="otv-ve-card is-ending" data-style={endingCard.style} style={{ opacity: endingOpacity }}>
                {endingCard.text.trim()}
                {endingCard.subtitle?.trim() && <small>{endingCard.subtitle.trim()}</small>}
              </div>
            )}

            {snapshot.subtitles.length > 0 && (
              <div className="otv-ve-subtitle-overlay" aria-live="polite" style={{
                '--caption-white': subtitleInk.white,
                '--caption-black': subtitleInk.black,
                '--caption-classic-bar': subtitleInk.classicBar,
                '--caption-vivid-bar': subtitleInk.vividBar,
                '--caption-yellow': subtitleInk.yellow,
              } as React.CSSProperties}>
                {snapshot.subtitles.map((sub) => {
                  const { color, tag } = speakerAppearance(sub, timeline.packaging);
                  const styleKind = sub.style ?? timeline.defaultSubtitleStyle ?? 'classic';
                  return (
                    <div
                      key={sub.id}
                      style={{ color }}
                      className={`otv-ve-subtitle-cue style-${styleKind}`}
                    >
                      {tag && '\u3010' + tag + '\u3011'}{sub.text}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="otv-ve-stage-badge">
              <span>{timeline.aspectRatio}</span>
              <span>·</span>
              <span>{timeline.resolution}</span>
              <span>·</span>
              <span>{timeline.fps}fps</span>
            </div>
          </div>
        </div>
      </div>

      {/* Hidden synced audio track elements */}
      <div className="otv-ve-hidden-audio" aria-hidden="true">
        {audioClips.map((clip) => {
          const src = resolveMediaSrc(projectId, clip);
          if (!src) return null;
          const audioOwner = clip.sourceProjectId || projectId || '';
          const audioKey = audioOwner && clip.assetPath ? `${audioOwner}:${clip.assetPath}` : '';
          return (
            <audio
              key={`${clip.id}:${src}`}
              src={src}
              preload="auto"
              onLoadedMetadata={() => {
                if (audioKey) autoRenewedRef.current.delete(audioKey);
              }}
              onCanPlay={() => {
                if (audioKey) autoRenewedRef.current.delete(audioKey);
              }}
              onError={() => {
                void renewClipMedia(clip, false, false);
              }}
              ref={(node) => {
                if (node) audioRefsMap.current.set(clip.id, node);
                else audioRefsMap.current.delete(clip.id);
              }}
            />
          );
        })}
      </div>

      <div className="otv-ve-transport">
        <div className="otv-ve-transport-group">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label={isZh ? '跳到开头' : 'Jump to start'}
            title={isZh ? '跳到开头' : 'Jump to start'}
            icon={<RiSkipBackLine size={14} aria-hidden="true" />}
            onClick={() => {
              onPlayingChange(false);
              playhead.setState(0);
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label={isZh ? '后退 0.1 秒' : 'Step -0.1s'}
            title={isZh ? '后退 0.1 秒 (←)' : 'Step -0.1s (←)'}
            icon={<RiArrowLeftSLine size={14} aria-hidden="true" />}
            onClick={() => {
              onPlayingChange(false);
              playhead.setState(Math.max(0, Number((playheadSec - 0.1).toFixed(2))));
            }}
          />
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={totalDuration <= 0}
            aria-label={playing ? (isZh ? '暂停' : 'Pause') : (isZh ? '播放' : 'Play')}
            title={isZh ? '播放 / 暂停 (Space)' : 'Play / Pause (Space)'}
            icon={playing ? <RiPauseLine size={13} aria-hidden="true" /> : <RiPlayLine size={13} aria-hidden="true" />}
            onClick={() => {
              if (totalDuration <= 0) return;
              if (!playing && playheadSec >= totalDuration - 0.05) {
                playhead.setState(0);
              }
              onPlayingChange(!playing);
            }}
          >
            <span>{playing ? (isZh ? '暂停' : 'Pause') : (isZh ? '播放' : 'Play')}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label={isZh ? '前进 0.1 秒' : 'Step +0.1s'}
            title={isZh ? '前进 0.1 秒 (→)' : 'Step +0.1s (→)'}
            icon={<RiArrowRightSLine size={14} aria-hidden="true" />}
            onClick={() => {
              onPlayingChange(false);
              playhead.setState(Math.min(totalDuration, Number((playheadSec + 0.1).toFixed(2))));
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label={isZh ? '跳到结尾' : 'Jump to end'}
            title={isZh ? '跳到结尾' : 'Jump to end'}
            icon={<RiSkipForwardLine size={14} aria-hidden="true" />}
            onClick={() => {
              onPlayingChange(false);
              playhead.setState(totalDuration);
            }}
          />
        </div>

        <div className="otv-ve-timecode" title={isZh ? '当前时间 / 总时长' : 'Playhead / Duration'}>
          <span className="otv-ve-timecode-now">{formatTimecode(playheadSec, timeline.fps)}</span>
          <span className="otv-ve-timecode-sep">/</span>
          <span className="otv-ve-timecode-total">{formatTimecode(totalDuration, timeline.fps)}</span>
        </div>

        <div className="otv-ve-transport-group">
          <Button
            type="button"
            variant="ghost"
            className="otv-editor-toggle"
            aria-pressed={showSafeZone}
            data-active={showSafeZone}
            data-testid="ve-safe-zone-toggle"
            size="xs"
            aria-label={showSafeZone ? editorGuardrails.safeZoneHide : editorGuardrails.safeZoneShow}
            title={showSafeZone ? editorGuardrails.safeZoneHide : editorGuardrails.safeZoneShow}
            icon={<RiAspectRatioLine size={14} aria-hidden="true" />}
            onClick={() => setShowSafeZone((prev) => !prev)}
          />
          <Button
            type="button"
            variant="ghost"
            className="otv-editor-toggle"
            data-active={muted}
            size="xs"
            aria-label={muted ? (isZh ? '取消静音' : 'Unmute preview') : (isZh ? '预览静音' : 'Mute preview')}
            title={muted ? (isZh ? '取消静音' : 'Unmute preview') : (isZh ? '预览静音' : 'Mute preview')}
            icon={muted ? <RiVolumeMuteLine size={14} aria-hidden="true" /> : <RiVolumeUpLine size={14} aria-hidden="true" />}
            onClick={onToggleMute}
          />
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label={isFullscreen ? (isZh ? '退出全屏' : 'Exit fullscreen') : (isZh ? '全屏预览' : 'Fullscreen preview')}
            title={isFullscreen ? (isZh ? '退出全屏' : 'Exit fullscreen') : (isZh ? '全屏预览' : 'Fullscreen preview')}
            icon={isFullscreen ? <RiCollapseDiagonalLine size={14} aria-hidden="true" /> : <RiExpandDiagonalLine size={14} aria-hidden="true" />}
            onClick={() => void toggleFullscreen()}
          />
        </div>
      </div>
    </div>
  );
};
