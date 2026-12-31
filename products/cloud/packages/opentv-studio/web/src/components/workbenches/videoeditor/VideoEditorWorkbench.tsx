import { TimelineStitchNotice } from '../../common/StitchNotice';
import { timelineSources } from '@shared/stitch-sources';
import { ExportCancel, downloadExport, downloadProjectAsset, exportStage } from '../../common/ExportJobActions';
import { useI18n } from '../../../store/useI18n';
import { PortalContainer } from '@/productRoot';
import { BRAND } from '@shared/brand';
import { createStore } from 'zustand';
import { MediaThumbnail } from '@/components/common/MediaThumbnail';
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import RiAddLine from 'open-design-ui/icons/add-line';
import { EditorSaveStatus, useEditorSave } from './EditorSaveStatus';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiClosedCaptioningLine from 'open-design-ui/icons/closed-captioning-line';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiDownload2Line from 'open-design-ui/icons/download-2-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import RiMultiImageLine from 'open-design-ui/icons/multi-image-line';
import RiMusic2Line from 'open-design-ui/icons/music-2-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiStackLine from 'open-design-ui/icons/stack-line';
import RiTimelineView from 'open-design-ui/icons/timeline-view';
import RiUpload2Line from 'open-design-ui/icons/upload-2-line';
import { Button } from 'open-design-ui/button';
import { Tabs, TabsIndicator, TabsList, TabsPanel, TabsTrigger } from 'open-design-ui/tabs';
import type { AssetItem, AssetRef, CanvasNode, EditorTimelineClip, EditorTimelineState, EditorTrackKind } from '@shared/types';
import { isExpiringSignedAssetUrl } from '@shared/asset-urls';
import { api } from '@/api/client';
import { isCloud } from '@/api/cloud';
import { collectTimelineClipAssetGroups } from '@/api/cloudAssets';
import {
  PROACTIVE_REFRESH_LEAD_MS,
  computeNextSignedRefreshDelayMs,
  getSignedCacheVersion,
  signedEntryExpiresAtMs,
  subscribeSignedAssets,
} from '@/api/cloudAssetCache';
import { useWindowInsets } from '@/components/chrome/useWindowInsets';
import { useAppStore } from '@/store/useAppStore';
import { trackUiClick } from '@/tracking/tracert';
import { displayNodeLabel, openMediaLightbox } from '@/utils/nodeVisuals';
import { checkTimelineSources, missingClipMessage, timelineSourceKey, timelineStitchOptions } from './timelinePreflight';
import { EditorInspector } from './EditorInspector';
import { EditorPreviewMonitor } from './EditorPreviewMonitor';
import { EditorTimeline, type EditorSelection } from './EditorTimeline';
import { resolveCanvasTargetAspectRatio } from '@/components/canvas/canvasGuardrails';
import {
  buildInitialTimelineFromCanvas,
  clampNum,
  computeActualContentEndSec,
  computeExportSignature,
  createDurationReconciler,
  DEFAULT_AUDIO_DURATION_SEC,
  DEFAULT_IMAGE_DURATION_SEC,
  DEFAULT_VIDEO_DURATION_SEC,
  findSplittableClipAtTime,
  findUpstreamPosterAsset,
  importSubtitlesFromCanvas,
  MIN_CLIP_DURATION_SEC,
  matchesMediaTarget,
  reconcileSavedEditorTimeline,
  resolveAudioTrackKind,
  resolveMediaTrack,
  resolveReusableExportAsset,
  type MediaTarget,
  roundSec,
  sortNodesLeftToRight,
  splitClipAtTime,
  syncTimelineFromCanvas,
} from './timelineUtils';
import { LazyStyle } from '@/components/common/LazyStyle';
import videoEditorCss from './video-editor.css?inline';

export interface VideoEditorWorkbenchProps {
  nodeId?: string;
}

type MediaBinTab = 'canvas' | 'assets' | 'subtitles';

const ASPECT_OPTIONS: ReadonlyArray<EditorTimelineState['aspectRatio']> = [
  '16:9',
  '9:16',
  '1:1',
  '4:3',
];

const RESOLUTION_OPTIONS: ReadonlyArray<EditorTimelineState['resolution']> = ['720p', '1080p'];

function formatSrtTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hrs = Math.floor(totalMin / 60);
  return `${String(hrs).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function buildSrtContent(
  subtitles: ReadonlyArray<{ startSec: number; endSec: number; text: string }>,
): string {
  const sorted = [...subtitles]
    .filter((sub) => sub.text.trim().length > 0 && sub.endSec > sub.startSec)
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
  return sorted
    .map(
      (sub, idx) =>
        `${idx + 1}\n${formatSrtTime(sub.startSec)} --> ${formatSrtTime(sub.endSec)}\n${sub.text.trim()}`,
    )
    .join('\n\n')
    .concat(sorted.length ? '\n' : '');
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

function sanitizeDownloadFilename(label: string, fallback?: string): string {
  const cleaned = label
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  const base = cleaned || fallback?.trim() || `${BRAND.slug}-final.mp4`;
  return /\.mp4$/i.test(base) ? base : `${base}.mp4`;
}

export const VideoEditorWorkbench: React.FC<VideoEditorWorkbenchProps> = ({ nodeId }) => {
  const locale = useAppStore((s) => s.locale);
  const modal = useAppStore((s) => s.modal);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const projectAspectRatio = useAppStore((s) => s.getActiveProject()?.aspectRatio);
  const canvas = useAppStore((s) => s.getActiveCanvas());
  const projectAssets = useAppStore((s) => s.projectAssets);
  const { exportTask, editorGuardrails } = useI18n();
  const updateNode = useAppStore((s) => s.updateNode);
  const stitchCanvas = useAppStore((s) => s.stitchCanvas);
  const uploadAsset = useAppStore((s) => s.uploadAsset);
  const refreshProjectAssets = useAppStore((s) => s.refreshProjectAssets);
  const closeModal = useAppStore((s) => s.closeModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const isZh = locale === 'zh-CN';
  const windowInsets = useWindowInsets();
  const headerInsetStyle: React.CSSProperties | undefined = windowInsets
    ? {
        minHeight: windowInsets.minHeight,
        ...(windowInsets.paddingLeft ? { paddingLeft: windowInsets.paddingLeft + 8 } : {}),
        ...(windowInsets.paddingRight ? { paddingRight: windowInsets.paddingRight + 8 } : {}),
      }
    : undefined;
  const effectiveNodeId =
    nodeId || (modal?.kind === 'video-editor' ? modal.nodeId : '');

  const editorNode = useMemo(
    () => canvas?.nodes.find((n) => n.id === effectiveNodeId),
    [canvas?.nodes, effectiveNodeId],
  );

  const canvasTargetAspect = resolveCanvasTargetAspectRatio(canvas, projectAspectRatio);
  const [timeline, setTimeline] = useState<EditorTimelineState>(() => {
    if (editorNode?.data.editorTimeline) {
      return reconcileSavedEditorTimeline(editorNode.data.editorTimeline, editorNode, canvas);
    }
    if (modal?.kind === 'video-editor' && modal.nodeId === effectiveNodeId && modal.initialTimeline) {
      return reconcileSavedEditorTimeline(modal.initialTimeline, editorNode, canvas);
    }
    return buildInitialTimelineFromCanvas(
      effectiveNodeId,
      canvas,
      activeProjectId,
      canvasTargetAspect,
    );
  });
  const [durations] = useState(() => createDurationReconciler(timeline.clips));
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;

  const [pastHistory, setPastHistory] = useState<EditorTimelineState[]>([]);
  const [futureHistory, setFutureHistory] = useState<EditorTimelineState[]>([]);
  const [playhead] = useState(() => createStore<number>(() => 0));
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [selection, setSelection] = useState<EditorSelection>(() => {
    const firstVideo = timeline.clips.find((c) => c.track === 'video');
    const firstClip = firstVideo ?? timeline.clips[0];
    if (firstClip) return { kind: 'clip', id: firstClip.id };
    if (timeline.subtitles[0]) return { kind: 'subtitle', id: timeline.subtitles[0].id };
    return null;
  });
  const [timelineHeight, setTimelineHeight] = useState(296);
  const [mediaTab, setMediaTab] = useState<MediaBinTab>('canvas');
  const [mediaTarget, setMediaTarget] = useState<MediaTarget | null>(null);
  const save = useEditorSave(activeProjectId, canvas?.id, modal, closeModal);
  const { requestClose, showRecovery } = save;
  const [uploading, setUploading] = useState(false);
  const [checkingSources, setCheckingSources] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [jobId, setJobId] = useState<string>();
  const renderJob = useAppStore(s => s.jobs.find(j => j.projectId === activeProjectId && j.canvasId === canvas?.id &&
    j.kind === 'stitch' && j.nodeId === effectiveNodeId && !j.finishedAt &&
    (j.status === 'running' || j.status === 'queued') && (!submitting || j.id === jobId)));
  const rendering = submitting || Boolean(renderJob);
  const [latestRender, setLatestRender] = useState<AssetItem | null>(null);

  const [editorRoot, setEditorRoot] = useState<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastRenderedSignatureRef = useRef<string | null>(timeline.lastRenderedSignature ?? null);
  const signedAssetVersion = useSyncExternalStore(
    subscribeSignedAssets,
    getSignedCacheVersion,
    getSignedCacheVersion,
  );

  // Hydrate assets when opening
  useEffect(() => {
    if (activeProjectId) {
      void refreshProjectAssets(activeProjectId);
    }
  }, [activeProjectId, refreshProjectAssets]);

  // Metadata probes must not turn an unedited, audio-only preview into a saved timeline.
  const hasSavedTimeline = useRef(Boolean(editorNode?.data.editorTimeline));
  const persistTimelineToNode = useCallback(
    (next: EditorTimelineState) => {
      if (!effectiveNodeId) return;
      hasSavedTimeline.current = true;
      updateNode(effectiveNodeId, {
        editorTimeline: next, aspectRatio: next.aspectRatio, resolution: next.resolution, fps: next.fps,
      });
    },
    [effectiveNodeId, updateNode],
  );

  const sourceKey = useCallback((clip: EditorTimelineClip) =>
    timelineSourceKey(activeProjectId, clip), [activeProjectId]);

  const [missingSources, setMissingSources] = useState<ReadonlySet<string>>(() => new Set());
  const sourceSignature = useMemo(() => JSON.stringify([...new Set(timeline.clips.map(sourceKey))].sort()),
    [timeline.clips, sourceKey]);
  const sourceCheck = useRef<AbortController | null>(null);
  const checkSources = useCallback(async () => {
    sourceCheck.current?.abort();
    const controller = new AbortController();
    sourceCheck.current = controller;
    const { missing, affected } = await checkTimelineSources(activeProjectId, timelineRef.current, controller.signal);
    setMissingSources(missing);
    return affected;
  }, [activeProjectId]);

  const failedProactiveSignKeysRef = useRef<Set<string>>(new Set());

  // Check unique files on open and when sources change, not on every trim or drag.
  // Also pre-sign all timeline clips (including older takes and cross-project clips) so cloud
  // preview and timeline thumbnails never stall on unsigned or expired presigned URLs.
  useEffect(() => {
    failedProactiveSignKeysRef.current.clear();
    if (activeProjectId && timelineRef.current.clips.length > 0) {
      void api.refreshExpiringTimelineAssets(activeProjectId, timelineRef.current.clips, {
        failedKeys: failedProactiveSignKeysRef.current,
      }).catch(() => {
        // Non-blocking: individual clip preview auto-renewal still recovers on demand.
      });
    }
    void checkSources().catch(() => {
      // Export retries the check and reports connectivity errors.
    });
    return () => sourceCheck.current?.abort();
  }, [activeProjectId, checkSources, sourceSignature]);

  // Proactively refresh all timeline clip presigned URLs (active video, audio tracks, and
  // non-active timeline thumbnails) shortly before their 15-minute TTL expires so long editing
  // sessions never lose thumbnails or unmount audio tracks.
  useEffect(() => {
    if (!isCloud() || !activeProjectId || timelineRef.current.clips.length === 0) return;
    let cancelled = false;
    let timerId: number | undefined;
    // If a previously failed clip was later renewed manually (e.g. via "Retry preview"),
    // un-blacklist it so proactive refreshes keep it alive for the rest of the session.
    const nowMs = Date.now();
    for (const key of [...failedProactiveSignKeysRef.current]) {
      const sep = key.indexOf(':');
      if (sep <= 0) continue;
      const expiresAtMs = signedEntryExpiresAtMs(key.slice(0, sep), key.slice(sep + 1));
      if (expiresAtMs !== undefined && expiresAtMs > nowMs + PROACTIVE_REFRESH_LEAD_MS) {
        failedProactiveSignKeysRef.current.delete(key);
      }
    }
    const runRefreshAndReschedule = () => {
      void api.refreshExpiringTimelineAssets(activeProjectId, timelineRef.current.clips, {
        failedKeys: failedProactiveSignKeysRef.current,
      }).catch(() => {
        // Non-blocking: failed keys are recorded and retried on user action or source change.
      }).finally(() => {
        if (!cancelled) schedule();
      });
    };
    const schedule = () => {
      if (cancelled || (typeof document !== 'undefined' && document.hidden)) return;
      if (timerId !== undefined) {
        window.clearTimeout(timerId);
        timerId = undefined;
      }
      const groups = collectTimelineClipAssetGroups(activeProjectId, timelineRef.current.clips);
      const delayMs = computeNextSignedRefreshDelayMs(groups, {
        skipKeys: failedProactiveSignKeysRef.current,
      });
      if (delayMs === null) return;
      timerId = window.setTimeout(() => {
        timerId = undefined;
        if (cancelled || (typeof document !== 'undefined' && document.hidden)) return;
        runRefreshAndReschedule();
      }, Math.max(5_000, Math.min(delayMs, 2_147_483_647)));
    };
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        if (timerId !== undefined) {
          window.clearTimeout(timerId);
          timerId = undefined;
        }
        return;
      }
      const groups = collectTimelineClipAssetGroups(activeProjectId, timelineRef.current.clips);
      const delayMs = computeNextSignedRefreshDelayMs(groups, {
        skipKeys: failedProactiveSignKeysRef.current,
      });
      if (delayMs === 0) {
        runRefreshAndReschedule();
      } else {
        schedule();
      }
    };
    schedule();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [activeProjectId, sourceSignature, signedAssetVersion]);

  const missingClipIds = useMemo(() => new Set(timeline.clips
    .filter(clip => missingSources.has(sourceKey(clip))).map(clip => clip.id)),
  [timeline.clips, missingSources, sourceKey]);

  // Match the original candidates again after awaiting probes. Preview metadata can
  // arrive in between, and a user may trim, replace or remove a clip.
  useEffect(() => {
    if (!activeProjectId) return;
    const candidates = timelineRef.current.clips.filter(
      c => (c.kind === 'video' || c.kind === 'audio') && c.assetPath && c.sourceDurationSec === undefined,
    );
    if (!candidates.length) return;
    const initial = new Map(candidates.map(clip => [clip.id, sourceKey(clip)]));
    let cancelled = false;
    void (async () => {
      const probedDurations = new Map<string, number>();
      for (const clip of candidates) {
        if (cancelled) return;
        const key = sourceKey(clip);
        if (probedDurations.has(key)) continue;
        try {
          const probe = await api.probeMedia(clip.sourceProjectId || activeProjectId, clip.assetPath);
          if (probe.durationSec > 0) probedDurations.set(key, roundSec(probe.durationSec));
        } catch {
          // Leave unknown durations eligible for another probe on reopen.
        }
      }
      if (cancelled || !probedDurations.size) return;
      const latest = timelineRef.current;
      const clips = durations.reconcile(latest.clips, clip => {
        const key = sourceKey(clip);
        return initial.get(clip.id) === key ? probedDurations.get(key) : undefined;
      });
      const next = { ...latest, clips };
      timelineRef.current = next;
      setTimeline(next);
      if (hasSavedTimeline.current) persistTimelineToNode(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [activeProjectId, durations, persistTimelineToNode, sourceKey]);

  useEffect(() => {
    if (!hasSavedTimeline.current && !timelineSources(timeline).blocked) persistTimelineToNode(timeline);
  }, [persistTimelineToNode, timeline]);

  const handleChangeTimeline = useCallback(
    (next: EditorTimelineState, recordHistory = true) => {
      const prevTimeline = timelineRef.current;
      durations.recordEdits(prevTimeline.clips, next.clips);
      if (recordHistory) {
        setPastHistory((prev) => [...prev.slice(-39), prevTimeline]);
        setFutureHistory([]);
      }
      timelineRef.current = next;
      setTimeline(next);
      persistTimelineToNode(next);
    },
    [durations, persistTimelineToNode],
  );

  const handleCommitSnapshot = useCallback(
    (snapshotBeforeDrag: EditorTimelineState, latestTimeline?: EditorTimelineState) => {
      const finalTimeline = latestTimeline ?? timelineRef.current;
      timelineRef.current = finalTimeline;
      setTimeline(finalTimeline);
      setPastHistory((prev) => [...prev.slice(-39), snapshotBeforeDrag]);
      setFutureHistory([]);
      persistTimelineToNode(finalTimeline);
    },
    [persistTimelineToNode],
  );

  const handleUndo = useCallback(() => {
    const previous = pastHistory.at(-1);
    if (!previous) return;
    const current = timelineRef.current;
    setPastHistory(prev => prev.slice(0, -1));
    setFutureHistory(fut => [current, ...fut.slice(0, 39)]);
    timelineRef.current = previous;
    setTimeline(previous);
    persistTimelineToNode(previous);
  }, [pastHistory, persistTimelineToNode]);

  const handleRedo = useCallback(() => {
    const next = futureHistory[0];
    if (!next) return;
    const current = timelineRef.current;
    setFutureHistory(prev => prev.slice(1));
    setPastHistory(past => [...past.slice(-39), current]);
    timelineRef.current = next;
    setTimeline(next);
    persistTimelineToNode(next);
  }, [futureHistory, persistTimelineToNode]);

  const handleResolveClipSourceDuration = useCallback(
    (clipId: string, durationSec: number) => {
      if (!Number.isFinite(durationSec) || durationSec <= 0) return;
      const rounded = roundSec(durationSec);
      const latest = timelineRef.current;
      const target = latest.clips.find((c) => c.id === clipId);
      if (!target || target.kind !== 'video' || target.sourceDurationSec !== undefined) return;
      const key = sourceKey(target);
      const nextClips = durations.reconcile(latest.clips, c =>
        c.kind === 'video' && c.sourceDurationSec === undefined &&
        (c.id === clipId || (target.assetPath && sourceKey(c) === key))
          ? rounded
          : undefined,
      );
      const nextTimeline = { ...latest, clips: nextClips };
      timelineRef.current = nextTimeline;
      setTimeline(nextTimeline);
      if (hasSavedTimeline.current) persistTimelineToNode(nextTimeline);
    },
    [durations, persistTimelineToNode, sourceKey],
  );

  const handleStartTimelineResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const startY = e.clientY;
      const startHeight = timelineHeight;
      const onMove = (ev: PointerEvent) => {
        const delta = startY - ev.clientY;
        const maxAllowed = Math.min(520, Math.max(260, window.innerHeight - 240));
        setTimelineHeight(clampNum(Math.round(startHeight + delta), 220, maxAllowed));
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [timelineHeight],
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showRecovery) return;
      // Focus may still be on the trigger while the portaled menu is opening.
      if (editorRoot?.querySelector('.otv-select-trigger[aria-expanded="true"], [aria-haspopup="dialog"][aria-expanded="true"]')) return;
      if (e.composedPath().some(el => el instanceof Element && el.matches('[role="menu"], [role="listbox"]'))) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        requestClose();
        return;
      }

      if (isEditableTarget(e.target)) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        e.stopPropagation();
        const total = computeActualContentEndSec(timelineRef.current);
        if (total <= 0) return;
        if (!playing && playhead.getState() >= total - 0.05) {
          playhead.setState(0);
        }
        setPlaying((p) => !p);
        return;
      }

      if (e.key.toLowerCase() === 's' && !e.metaKey && !e.ctrlKey) {
        const current = timelineRef.current;
        const playheadSec = playhead.getState();
        const target = findSplittableClipAtTime(
          current.clips,
          playheadSec,
          selection?.kind === 'clip' ? selection.id : null,
        );
        if (target) {
          e.preventDefault();
          const prevIds = new Set(current.clips.map((c) => c.id));
          const nextClips = splitClipAtTime(current.clips, target.id, playheadSec);
          if (nextClips !== current.clips) {
            handleChangeTimeline({ ...current, clips: nextClips }, true);
            const rightClip = nextClips.find((c) => !prevIds.has(c.id));
            if (rightClip) {
              setSelection({ kind: 'clip', id: rightClip.id });
            }
          }
        }
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.stopPropagation();
        if (!selection || document.querySelector('.otv-lightbox-backdrop, .otv-lightbox-shell')) return;
        e.preventDefault();
        if (selection.kind === 'clip') {
          handleChangeTimeline(
            { ...timeline, clips: timeline.clips.filter((c) => c.id !== selection.id) },
            true,
          );
        } else {
          handleChangeTimeline(
            {
              ...timeline,
              subtitles: timeline.subtitles.filter((s) => s.id !== selection.id),
            },
            true,
          );
        }
        setSelection(null);
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPlaying(false);
        playhead.setState((t) => Math.max(0, Number((t - 0.1).toFixed(2))));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPlaying(false);
        const total = computeActualContentEndSec(timelineRef.current);
        playhead.setState((t) => Math.min(total, Number((t + 0.1).toFixed(2))));
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    editorRoot,
    requestClose,
    showRecovery,
    handleChangeTimeline,
    handleRedo,
    handleUndo,
    playing,
    playhead,
    selection,
    timeline,
  ]);

  // Collect canvas media sources (wired first, then all canvas media nodes)
  const canvasMedia = useMemo(() => {
    const nodes = canvas?.nodes ?? [];
    const upstreamIds = new Set(
      (canvas?.edges ?? [])
        .filter((e) => e.target === effectiveNodeId)
        .map((e) => e.source),
    );
    const items: Array<{
      node: CanvasNode;
      asset: AssetRef;
      connected: boolean;
      trackHint: EditorTrackKind;
    }> = [];

    const ordered = sortNodesLeftToRight(
      nodes.filter((n) => n.id !== effectiveNodeId && (n.data.outputAssets?.length ?? 0) > 0),
    );
    ordered.sort((a, b) => {
      const aUp = upstreamIds.has(a.id) ? 0 : 1;
      const bUp = upstreamIds.has(b.id) ? 0 : 1;
      return aUp - bUp;
    });

    for (const node of ordered) {
      for (const asset of node.data.outputAssets ?? []) {
        if (asset.kind !== 'video' && asset.kind !== 'image' && asset.kind !== 'audio') {
          continue;
        }
        const trackHint: EditorTrackKind =
          asset.kind === 'audio' ? resolveAudioTrackKind(node, asset) : 'video';
        items.push({
          node,
          asset,
          connected: upstreamIds.has(node.id),
          trackHint,
        });
      }
    }
    return items;
  }, [canvas?.edges, canvas?.nodes, effectiveNodeId]);

  const posterUrlByNodeId = useMemo<Record<string, string>>(() => {
    if (!canvas || !activeProjectId) return {};
    const out: Record<string, string> = {};
    for (const node of canvas.nodes) {
      if (node.type !== 'video') continue;
      const poster = findUpstreamPosterAsset(canvas, node.id);
      if (!poster) continue;
      const url = api.getAssetFileUrl(activeProjectId, poster);
      if (url) out[node.id] = url;
    }
    return out;
  }, [canvas, activeProjectId, signedAssetVersion]);

  const canvasMediaEntries = useMemo(
    () => canvasMedia.filter(({ asset }) => matchesMediaTarget(asset.kind, mediaTarget)),
    [canvasMedia, mediaTarget],
  );
  const libraryMediaAssets = useMemo(() => {
    if (!activeProjectId) return [];
    return (projectAssets[activeProjectId] ?? []).filter(
      (a) => matchesMediaTarget(a.kind, mediaTarget),
    );
  }, [activeProjectId, projectAssets, mediaTarget]);

  // Add asset to timeline with real media probing
  const addAssetToTimeline = async (
    asset: AssetRef,
    opts?: { label?: string; sourceNodeId?: string; trackHint?: EditorTrackKind; fallbackDuration?: number },
  ) => {
    if (!matchesMediaTarget(asset.kind, mediaTarget)) {
      pushToast(isZh ? '请选择与目标轨道匹配的素材' : 'Choose media that matches this track', 'error');
      return;
    }
    let probedDuration = asset.durationSec && asset.durationSec > 0 ? asset.durationSec : undefined;
    if (activeProjectId && asset.relativePath && (asset.kind === 'video' || asset.kind === 'audio')) {
      try {
        const probe = await api.probeMedia(asset.sourceProjectId || activeProjectId, asset.relativePath);
        if (probe.durationSec > 0) {
          probedDuration = probe.durationSec;
        }
      } catch {
        // Fallback cleanly to stored/default duration
      }
    }

    const kind: EditorTimelineClip['kind'] =
      asset.kind === 'audio' ? 'audio' : asset.kind === 'image' ? 'image' : 'video';

    const track = resolveMediaTrack(asset, mediaTarget, opts?.trackHint);

    const defaultDur =
      kind === 'image'
        ? DEFAULT_IMAGE_DURATION_SEC
        : kind === 'audio'
          ? DEFAULT_AUDIO_DURATION_SEC
          : DEFAULT_VIDEO_DURATION_SEC;

    const durationSec = roundSec(
      Math.max(MIN_CLIP_DURATION_SEC, probedDuration ?? (opts?.fallbackDuration && opts.fallbackDuration > 0 ? opts.fallbackDuration : defaultDur)),
    );

    const currentTimeline = timelineRef.current;
    const sameTrackClips = currentTimeline.clips.filter((c) =>
      track === 'video'
        ? c.track === 'video'
        : track === 'audio-vo'
          ? c.track === 'audio-vo'
          : c.track === 'audio-bgm' || c.track === 'audio-sfx',
    );
    const trackEnd = sameTrackClips.reduce(
      (max, c) => Math.max(max, c.startSec + c.durationSec),
      0,
    );

    const rawThumbUrl = activeProjectId ? api.getAssetFileUrl(activeProjectId, asset) : asset.url;
    const thumbUrl = rawThumbUrl && !isExpiringSignedAssetUrl(rawThumbUrl) ? rawThumbUrl : undefined;
    const newClip: EditorTimelineClip = {
      id: `clip-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      label: opts?.label || asset.name || 'Clip',
      track,
      assetPath: asset.relativePath,
      kind,
      startSec: roundSec(trackEnd),
      durationSec,
      ...(kind !== 'image' && probedDuration ? { sourceDurationSec: roundSec(probedDuration) } : {}),
      trimStartSec: 0,
      trimEndSec: durationSec,
      speed: 1,
      volume: track === 'audio-bgm' ? 0.25 : track === 'audio-sfx' ? 0.8 : 1,
      muted: false,
      brightness: 0,
      contrast: 1,
      saturation: 1,
      filterPreset: 'none',
      transitionIn: 'none',
      transitionDurationSec: 0.5,
      ...(opts?.sourceNodeId ? { sourceNodeId: opts.sourceNodeId } : {}),
      ...(asset.sourceProjectId ? { sourceProjectId: asset.sourceProjectId } : {}),
      ...(thumbUrl ? { thumbnailUrl: thumbUrl } : {}),
    };

    const latestTimeline = timelineRef.current;
    handleChangeTimeline({ ...latestTimeline, clips: [...latestTimeline.clips, newClip] }, true);
    setSelection({ kind: 'clip', id: newClip.id });
    setMediaTarget((current) => current === mediaTarget ? null : current);
    pushToast(
      isZh ? `已添加「${newClip.label}」到时间线` : `Added "${newClip.label}" to timeline`,
      'success',
    );
  };

  const handleUploadLocalFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || !activeProjectId) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        const uploaded = await uploadAsset(activeProjectId, file);
        await addAssetToTimeline(uploaded, { label: uploaded.name });
      }
      await refreshProjectAssets(activeProjectId);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Upload failed', 'error');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAddSubtitle = () => {
    setPlaying(false);
    setMediaTarget(null);
    const startSec = roundSec(playhead.getState());
    const created = {
      id: `sub-${Date.now().toString(36)}`,
      startSec,
      endSec: roundSec(startSec + 2.5),
      text: '',
    };
    handleChangeTimeline({
      ...timeline,
      burnSubtitles: true,
      subtitles: [...timeline.subtitles, created],
    });
    setSelection({ kind: 'subtitle', id: created.id });
  };

  const handleSyncUpstreamMedia = useCallback(() => {
    const result = syncTimelineFromCanvas(
      timelineRef.current,
      effectiveNodeId,
      canvas,
      activeProjectId,
      canvasTargetAspect,
    );
    if (result.status === 'upstream-unfinished') {
      pushToast(editorGuardrails.syncUnfinishedToast(result.missingCount), 'warning');
      return;
    }
    if (result.status === 'empty') {
      pushToast(editorGuardrails.syncEmptyToast, 'info');
      return;
    }
    setPlaying(false);
    playhead.setState(0);
    handleChangeTimeline(result.timeline, true);
    const firstVisual =
      result.timeline.clips.find((c) => c.track === 'video') ?? result.timeline.clips[0];
    setSelection(firstVisual ? { kind: 'clip', id: firstVisual.id } : null);
    pushToast(editorGuardrails.syncedToast(result.visualCount, result.audioCount), 'success');
  }, [
    activeProjectId,
    canvas,
    canvasTargetAspect,
    editorGuardrails,
    effectiveNodeId,
    handleChangeTimeline,
    playhead,
    pushToast,
  ]);

  const handleImportScriptSubtitles = () => {
    const imported = importSubtitlesFromCanvas(canvas);
    if (imported.length === 0) {
      pushToast(
        isZh ? '画布中未找到带台词的脚本分镜节点' : 'No script shots with dialogue found on canvas',
        'info',
      );
      return;
    }
    const existingKeys = new Set(
      timeline.subtitles.map((s) => `${s.startSec.toFixed(1)}:${s.text.trim()}`),
    );
    const additions = imported.filter(
      (s) => !existingKeys.has(`${s.startSec.toFixed(1)}:${s.text.trim()}`),
    );
    if (additions.length === 0) {
      pushToast(isZh ? '脚本台词已全部在字幕轨中' : 'All script dialogues already imported', 'info');
      return;
    }
    handleChangeTimeline(
      {
        ...timeline,
        burnSubtitles: true,
        subtitles: [...timeline.subtitles, ...additions],
      },
      true,
    );
    pushToast(
      isZh ? `已从脚本导入 ${additions.length} 条字幕` : `Imported ${additions.length} subtitle cues`,
      'success',
    );
  };

  const latestAssetRef: AssetRef | undefined =
    latestRender ??
    editorNode?.data.outputAssets?.[0] ??
    (timeline.lastRenderedAssetPath
      ? {
          id: 'latest-render',
          relativePath: timeline.lastRenderedAssetPath,
          kind: 'video',
          name: `${editorNode?.data.label || 'final'}.mp4`,
          createdAt: '',
        }
      : undefined);

  const latestDownloadUrl =
    latestAssetRef && activeProjectId
      ? api.getAssetFileUrl(activeProjectId, latestAssetRef)
      : '';

  const nodeTitle = (editorNode && displayNodeLabel(editorNode.data)) || (isZh ? '多轨剪辑器' : 'Video Editor');

  const { clips: videoClips, blocked: noVisuals } = timelineSources(timeline);
  const handleRenderExport = async () => {
    if (noVisuals) return;

    const currentSignature = computeExportSignature(timeline);
    trackUiClick('video_editor', 'render_export', {
      clip_count: videoClips.length,
      has_subtitles: timeline.burnSubtitles !== false && timeline.subtitles.length > 0,
      ...(activeProjectId ? { work_id: activeProjectId } : {}),
    });
    setPlaying(false);
    setCheckingSources(true);

    // Fast-path: if timeline signature matches the last persisted render, verify the
    // previous export with a single HEAD request and reuse it without re-stitching.
    const reusableAsset = resolveReusableExportAsset(timeline, currentSignature, latestRender, editorNode, nodeTitle);
    let workingTimeline = timeline;
    if (reusableAsset && activeProjectId) {
      let reusableCheck: 'exists' | 'missing' | 'transient_error' = 'transient_error';
      try {
        reusableCheck = (await api.assetFileExists(activeProjectId, reusableAsset.relativePath, AbortSignal.timeout(15_000)))
          ? 'exists'
          : 'missing';
      } catch {
        reusableCheck = 'transient_error';
      }
      const targetAfterReuseCheck = useAppStore.getState();
      if (targetAfterReuseCheck.activeProjectId !== activeProjectId || targetAfterReuseCheck.activeCanvasId !== canvas?.id) {
        setCheckingSources(false);
        return;
      }
      const stillMatchesAfterHead = computeExportSignature(timelineRef.current) === currentSignature;
      if (reusableCheck === 'exists' && stillMatchesAfterHead) {
        setCheckingSources(false);
        const filename = sanitizeDownloadFilename(nodeTitle, reusableAsset.name);
        void downloadProjectAsset(activeProjectId, reusableAsset, filename);
        pushToast(exportTask.reusedDownload, 'success');
        return;
      }
      if (reusableCheck === 'missing' && stillMatchesAfterHead) {
        // Previous final asset explicitly returned 403/404: clear stale render pointer and re-stitch.
        const cleared: EditorTimelineState = {
          ...timelineRef.current,
          lastRenderedAssetPath: undefined,
          lastRenderedSignature: undefined,
        };
        workingTimeline = cleared;
        lastRenderedSignatureRef.current = null;
        setLatestRender(null);
        timelineRef.current = cleared;
        setTimeline(cleared);
        persistTimelineToNode(cleared);
      } else {
        // Timeline changed during HEAD check or HEAD hit a transient error: re-stitch current timeline without clearing valid pointers.
        workingTimeline = timelineRef.current;
      }
    }
    const exportSignature = computeExportSignature(workingTimeline);

    let affected: EditorTimelineClip[];
    try {
      const checked = await checkTimelineSources(activeProjectId, workingTimeline, AbortSignal.timeout(60_000));
      affected = checked.affected;
      setMissingSources(checked.missing);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        pushToast(isZh ? '无法检查素材文件，请重试' : 'Could not check source files. Please retry.', 'error');
      }
      return;
    } finally {
      setCheckingSources(false);
    }
    const target = useAppStore.getState();
    if (target.activeProjectId !== activeProjectId || target.activeCanvasId !== canvas?.id) return;
    if (affected.length) {
      const first = affected[0];
      setSelection({ kind: 'clip', id: first.id });
      playhead.setState(first.startSec);
      pushToast(missingClipMessage(affected, workingTimeline.fps, isZh), 'error');
      return;
    }

    setJobId(undefined);
    setSubmitting(true);
    try {
      const asset = await stitchCanvas({
        ...timelineStitchOptions(effectiveNodeId, workingTimeline),
        silentToast: true, downloadName: sanitizeDownloadFilename(nodeTitle),
      }, j => setJobId(j.id));

      if (asset) {
        // Persist render pointer/signature even when background export completes after closing the modal,
        // only when the node's timeline has not diverged from the exported signature.
        const current = useAppStore.getState();
        if (current.activeProjectId === activeProjectId && current.activeCanvasId === canvas?.id) {
          if (current.modal === modal) {
            const unchanged = computeExportSignature(timelineRef.current) === exportSignature;
            setLatestRender(asset);
            if (unchanged) {
              lastRenderedSignatureRef.current = exportSignature;
              const updatedTimeline: EditorTimelineState = {
                ...timelineRef.current,
                lastRenderedAssetPath: asset.relativePath,
                lastRenderedSignature: exportSignature,
              };
              timelineRef.current = updatedTimeline;
              setTimeline(updatedTimeline);
              persistTimelineToNode(updatedTimeline);
            }
          } else if (effectiveNodeId) {
            const currentNode = current.getActiveCanvas()?.nodes.find(n => n.id === effectiveNodeId);
            const savedTimeline = currentNode?.data.editorTimeline ?? workingTimeline;
            if (computeExportSignature(savedTimeline) === exportSignature) {
              current.updateNode(effectiveNodeId, {
                editorTimeline: {
                  ...savedTimeline,
                  lastRenderedAssetPath: asset.relativePath,
                  lastRenderedSignature: exportSignature,
                },
              });
            }
          }
        }

        if (activeProjectId) {
          const filename = sanitizeDownloadFilename(nodeTitle, asset.name);
          void downloadProjectAsset(activeProjectId, asset, filename);
          pushToast(
            isZh ? '成片导出完成，已开始下载' : 'Video exported — download started',
            'success',
          );
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      ref={setEditorRoot}
      className="otv-ve-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? '多轨剪辑工作台' : 'Video Editor Workbench'}
      data-testid="video-editor-workbench"
    >
      <LazyStyle id="video-editor" css={videoEditorCss} />
      {/* Top Workbench Header */}
      <header
        className="otv-ve-header"
        style={headerInsetStyle}
        data-window-inset={Boolean(windowInsets?.paddingLeft || windowInsets?.paddingRight) || undefined}
      >
        <div className="otv-ve-header-left">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            icon={<RiCloseLine size={15} aria-hidden="true" />}
            onClick={requestClose}
            data-testid="close-video-editor-btn"
          >
            <span>{rendering || checkingSources ? exportTask.background : isZh ? '剪辑工作台' : 'Video Editor'}</span>
          </Button>

          <span className="otv-ve-header-sep" aria-hidden="true" />

          <div className="otv-ve-node-badge">
            <RiTimelineView size={14} aria-hidden="true" />
            <span>{nodeTitle}</span>
          </div>
        </div>

        <div className="otv-ve-header-center">
          <div className="otv-ve-seg-group" role="group" aria-label={isZh ? '画面比例' : 'Aspect Ratio'}>
            {ASPECT_OPTIONS.map((ar) => (
              <Button
                key={ar}
                type="button"
                size="xs"
                variant="ghost"
                className="otv-editor-toggle"
                aria-pressed={timeline.aspectRatio === ar}
                onClick={() =>
                  handleChangeTimeline({ ...timeline, aspectRatio: ar }, true)
                }
              >
                {ar}
              </Button>
            ))}
          </div>

          <div className="otv-ve-seg-group" role="group" aria-label={isZh ? '分辨率' : 'Resolution'}>
            {RESOLUTION_OPTIONS.map((res) => (
              <Button
                key={res}
                type="button"
                size="xs"
                variant="ghost"
                className="otv-editor-toggle"
                aria-pressed={timeline.resolution === res}
                onClick={() =>
                  handleChangeTimeline({ ...timeline, resolution: res }, true)
                }
              >
                {res.toUpperCase()}
              </Button>
            ))}
          </div>
        </div>

        <div className="otv-ve-header-right">
          <PortalContainer value={editorRoot ?? undefined}>
            <EditorSaveStatus save={save} />
          </PortalContainer>

          {latestDownloadUrl && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={<RiPlayLine size={13} aria-hidden="true" />}
              onClick={() =>
                openMediaLightbox({
                  kind: 'video', reviewCaptions: true,
                  url: latestDownloadUrl,
                  title: nodeTitle,
                  subtitle: `${timeline.aspectRatio} · ${timeline.resolution.toUpperCase()}`,
                })
              }
            >
              <span>{isZh ? '预览成片' : 'Preview Cut'}</span>
            </Button>
          )}

          <ExportCancel job={renderJob} />
          <Button
            type="button"
            variant="primary"
            size="sm"
            loading={checkingSources || rendering}
            disabled={checkingSources || rendering || noVisuals}
            title={noVisuals ? exportTask.timeline : undefined}
            icon={rendering ? undefined : <RiDownload2Line size={14} aria-hidden="true" />}
            onClick={() => void handleRenderExport()}
            data-testid="render-export-btn"
          >
            <span>
              {rendering
                ? exportStage(renderJob, exportTask)
                : isZh
                  ? '下载成片'
                  : 'Download Video'}
            </span>
          </Button>
        </div>
      </header>

      {/* Main Studio Workspace: Media Bin | Preview Monitor | Inspector */}
      <div className="otv-ve-main">
        {/* Left Media Bin Panel */}
        <aside className="otv-ve-bin" aria-label={isZh ? '素材与字幕库' : 'Media Bin'}>
          <Tabs
            variant="line"
            size="sm"
            value={mediaTab}
            onValueChange={(v) => {
              setMediaTab(v as MediaBinTab);
              if (v === 'subtitles') setMediaTarget(null);
            }}
            className="otv-ve-bin-tabs"
          >
            <TabsList className="otv-ve-bin-tablist">
              <TabsIndicator />
              <TabsTrigger value="canvas" icon={<RiStackLine size={13} aria-hidden="true" />}>
                {isZh ? '画布素材' : 'Canvas'}
              </TabsTrigger>
              <TabsTrigger value="assets" icon={<RiMultiImageLine size={13} aria-hidden="true" />}>
                {isZh ? '资产库' : 'Assets'}
              </TabsTrigger>
              <TabsTrigger value="subtitles" icon={<RiClosedCaptioningLine size={13} aria-hidden="true" />}>
                {isZh ? '字幕' : 'Subtitles'}
              </TabsTrigger>
            </TabsList>
            {mediaTarget && (
              <div className="otv-ve-media-target">
                <span role="status">
                  {isZh ? '添加到 ' : 'Add to '}
                  {mediaTarget === 'video'
                    ? (isZh ? 'V1 视频轨' : 'V1 Video')
                    : mediaTarget === 'audio-vo'
                      ? (isZh ? 'A1 配音轨' : 'A1 Voiceover')
                      : (isZh ? 'A2 配乐/音效轨' : 'A2 Music/SFX')}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-label={isZh ? '取消指定轨道' : 'Clear target track'}
                  icon={<RiCloseLine size={14} aria-hidden="true" />}
                  onClick={() => setMediaTarget(null)}
                />
              </div>
            )}

            <TabsPanel value="canvas" className="otv-ve-bin-panel">
              <div className="otv-ve-bin-actions">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  icon={<RiRefreshLine size={13} aria-hidden="true" />}
                  className="otv-ve-full-btn"
                  data-testid="ve-bin-sync-upstream-btn"
                  onClick={handleSyncUpstreamMedia}
                >
                  <span>{editorGuardrails.syncUpstreamBtn}</span>
                </Button>
              </div>
              <div className="otv-ve-bin-scroll">
                {noVisuals && <TimelineStitchNotice editorId={effectiveNodeId} onClose={requestClose} />}
                {canvasMediaEntries.length === 0 ? (
                  <div className="otv-ve-bin-empty">
                    <RiStackLine size={22} aria-hidden="true" />
                    <span>
                      {mediaTarget
                        ? (isZh ? '画布中暂无匹配素材，可前往资产库上传' : 'No matching media. Upload in Assets.')
                        : (isZh ? '画布中暂无已生成的视频、图片或音频节点' : 'No generated video, image, or audio nodes on canvas yet')}
                    </span>
                  </div>
                ) : (
                  <div className="otv-ve-media-list">
                    {canvasMediaEntries.map((item) => {
                      const thumbUrl = activeProjectId
                        ? api.getAssetFileUrl(activeProjectId, item.asset)
                        : '';
                      const videoPosterUrl =
                        item.asset.kind === 'video' ? posterUrlByNodeId[item.node.id] : undefined;
                      const isVisual = item.asset.kind !== 'audio';
                      return (
                        <div key={`${item.node.id}-${item.asset.id}`} className="otv-ve-media-card">
                          <div className="otv-ve-media-thumb">
                            {item.asset.kind === 'image' && thumbUrl ? (
                              <MediaThumbnail src={thumbUrl} alt={item.node.data.label} />
                            ) : item.asset.kind === 'video' && videoPosterUrl ? (
                              <MediaThumbnail src={videoPosterUrl} alt={item.node.data.label} />
                            ) : item.asset.kind === 'video' && thumbUrl ? (
                              <MediaThumbnail src={thumbUrl} kind="video" />
                            ) : item.asset.kind === 'audio' ? (
                              <RiMusic2Line size={18} aria-hidden="true" />
                            ) : (
                              <RiImageLine size={18} aria-hidden="true" />
                            )}
                          </div>
                          <div className="otv-ve-media-meta">
                            <div className="otv-ve-media-name-row">
                              <span className="otv-ve-media-name" title={item.node.data.label}>
                                {item.node.data.label}
                              </span>
                              {item.connected && (
                                <span className="otv-ve-pill-badge is-brand">
                                  {isZh ? '已连线' : 'Wired'}
                                </span>
                              )}
                            </div>
                            <span className="otv-ve-media-sub">
                              {isVisual
                                ? item.asset.kind === 'video'
                                  ? isZh
                                    ? '视频'
                                    : 'Video'
                                  : isZh
                                    ? '图片'
                                    : 'Image'
                                : item.trackHint === 'audio-bgm'
                                  ? 'BGM'
                                  : item.trackHint === 'audio-sfx'
                                    ? 'SFX'
                                    : isZh
                                      ? '配音'
                                      : 'Voice'}
                              {item.asset.durationSec ? ` · ${item.asset.durationSec.toFixed(1)}s` : ''}
                            </span>
                          </div>
                          <Button
                            type="button"
                            variant="secondary"
                            size="xs"
                            icon={<RiAddLine size={12} aria-hidden="true" />}
                            onClick={() =>
                              void addAssetToTimeline(item.asset, {
                                label: item.node.data.label,
                                sourceNodeId: item.node.id,
                                trackHint: item.trackHint,
                                fallbackDuration: item.node.data.durationSec,
                              })
                            }
                          >
                            {isZh ? '加入' : 'Add'}
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </TabsPanel>

            <TabsPanel value="assets" className="otv-ve-bin-panel">
              <div className="otv-ve-bin-actions">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept={!mediaTarget ? 'video/*,audio/*,image/*' : mediaTarget === 'video' ? 'video/*,image/*' : 'audio/*'}
                  className="otv-ve-hidden-input"
                  onChange={(e) => void handleUploadLocalFiles(e.target.files)}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={uploading}
                  disabled={!activeProjectId}
                  icon={<RiUpload2Line size={13} aria-hidden="true" />}
                  className="otv-ve-full-btn"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <span>
                    {uploading
                      ? isZh
                        ? '正在上传并探测时长…'
                        : 'Uploading…'
                      : isZh
                        ? '上传本地素材'
                        : 'Upload Media'}
                  </span>
                </Button>
              </div>

              <div className="otv-ve-bin-scroll">
                {libraryMediaAssets.length === 0 ? (
                  <div className="otv-ve-bin-empty">
                    <RiMultiImageLine size={22} aria-hidden="true" />
                    <span>
                      {isZh
                        ? '暂无匹配素材，点击上方按钮上传'
                        : 'No matching media. Upload above.'}
                    </span>
                  </div>
                ) : (
                  <div className="otv-ve-media-list">
                    {libraryMediaAssets.map((asset) => {
                      const thumbUrl = activeProjectId
                        ? api.getAssetFileUrl(activeProjectId, asset)
                        : '';
                      return (
                        <div key={asset.id} className="otv-ve-media-card">
                          <div className="otv-ve-media-thumb">
                            {asset.kind === 'image' && thumbUrl ? (
                              <MediaThumbnail src={thumbUrl} alt={asset.name} />
                            ) : asset.kind === 'video' && thumbUrl ? (
                              <MediaThumbnail src={thumbUrl} kind="video" />
                            ) : asset.kind === 'audio' ? (
                              <RiMusic2Line size={18} aria-hidden="true" />
                            ) : (
                              <RiFilmLine size={18} aria-hidden="true" />
                            )}
                          </div>
                          <div className="otv-ve-media-meta">
                            <span className="otv-ve-media-name" title={asset.name}>
                              {asset.name}
                            </span>
                            <span className="otv-ve-media-sub">
                              {asset.kind === 'video'
                                ? isZh
                                  ? '视频'
                                  : 'Video'
                                : asset.kind === 'image'
                                  ? isZh
                                    ? '图片'
                                    : 'Image'
                                  : isZh
                                    ? '音频'
                                    : 'Audio'}
                              {asset.durationSec ? ` · ${asset.durationSec.toFixed(1)}s` : ''}
                            </span>
                          </div>
                          <Button
                            type="button"
                            variant="secondary"
                            size="xs"
                            icon={<RiAddLine size={12} aria-hidden="true" />}
                            onClick={() => void addAssetToTimeline(asset, { label: asset.name })}
                          >
                            {isZh ? '加入' : 'Add'}
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </TabsPanel>

            <TabsPanel value="subtitles" className="otv-ve-bin-panel">
              <div className="otv-ve-bin-actions otv-ve-bin-actions-row">
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  icon={<RiAddLine size={12} aria-hidden="true" />}
                  onClick={handleAddSubtitle}
                >
                  {isZh ? '添加字幕' : '+ Subtitle'}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  icon={<RiClosedCaptioningLine size={12} aria-hidden="true" />}
                  onClick={handleImportScriptSubtitles}
                >
                  {isZh ? '导入脚本' : 'From Script'}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  data-testid="workbench-export-srt"
                  disabled={timeline.subtitles.length === 0}
                  icon={<RiDownload2Line size={12} aria-hidden="true" />}
                  onClick={() => {
                    const srt = buildSrtContent(timeline.subtitles);
                    if (!srt.trim()) {
                      pushToast(
                        isZh ? '暂无可导出的字幕内容' : 'No subtitle cues to export',
                        'warning',
                      );
                      return;
                    }
                    const blob = new Blob([srt], { type: 'application/x-subrip;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const safeStem =
                      (nodeTitle || 'subtitles')
                        .replace(/[\r\n\t/\\:*?"<>|]+/g, ' ')
                        .trim()
                        .slice(0, 64) || 'subtitles';
                    downloadExport(url, `${safeStem}.srt`);
                    setTimeout(() => URL.revokeObjectURL(url), 60_000);
                    pushToast(
                      isZh ? 'SRT 字幕文件已导出' : 'Exported .srt subtitle file',
                      'success',
                    );
                  }}
                >
                  {isZh ? '导出 SRT' : 'Export SRT'}
                </Button>
              </div>

              <div className="otv-ve-bin-scroll">
                {timeline.subtitles.length === 0 ? (
                  <div className="otv-ve-bin-empty">
                    <RiClosedCaptioningLine size={22} aria-hidden="true" />
                    <span>
                      {isZh
                        ? '暂无字幕，点击上方按钮添加或从脚本节点导入台词'
                        : 'No subtitles yet — add one or import from script shots'}
                    </span>
                  </div>
                ) : (
                  <div className="otv-ve-sub-list">
                    {[...timeline.subtitles]
                      .sort((a, b) => a.startSec - b.startSec)
                      .map((sub) => {
                        const isSel =
                          selection?.kind === 'subtitle' && selection.id === sub.id;
                        return (
                          <div
                            key={sub.id}
                            role="button"
                            tabIndex={0}
                            className={`otv-ve-sub-cue-card ${isSel ? 'is-selected' : ''}`}
                            onClick={() => {
                              setPlaying(false);
                              playhead.setState(sub.startSec);
                              setSelection({ kind: 'subtitle', id: sub.id });
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                playhead.setState(sub.startSec);
                                setSelection({ kind: 'subtitle', id: sub.id });
                              }
                            }}
                          >
                            <div className="otv-ve-sub-cue-head">
                              <span className="otv-ve-sub-cue-time">
                                {sub.startSec.toFixed(1)}s – {sub.endSec.toFixed(1)}s
                              </span>
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                aria-label={isZh ? '删除字幕' : 'Delete subtitle'}
                                icon={<RiDeleteBinLine size={12} aria-hidden="true" />}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleChangeTimeline(
                                    {
                                      ...timeline,
                                      subtitles: timeline.subtitles.filter((s) => s.id !== sub.id),
                                    },
                                    true,
                                  );
                                  if (isSel) setSelection(null);
                                }}
                              />
                            </div>
                            <p className="otv-ve-sub-cue-text">{sub.text.trim() || (isZh ? '空字幕' : 'Empty subtitle')}</p>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
            </TabsPanel>
          </Tabs>
        </aside>

        {/* Center Preview Monitor */}
        <main className="otv-ve-center">
          <EditorPreviewMonitor
            timeline={timeline}
            projectId={activeProjectId}
            posterUrlByNodeId={posterUrlByNodeId}
            playhead={playhead}
            playing={playing}
            muted={muted}
            isZh={isZh}
            onPlayingChange={setPlaying}
            onToggleMute={() => setMuted((m) => !m)}
            onResolveClipSourceDuration={handleResolveClipSourceDuration}
            onSyncUpstream={handleSyncUpstreamMedia}
          />
        </main>

        {/* Right Property Inspector */}
        <aside className="otv-ve-right" aria-label={isZh ? '属性检查器' : 'Inspector'}>
          <PortalContainer value={editorRoot ?? undefined}>
            <EditorInspector
              title={nodeTitle}
              onSeek={seconds => { setPlaying(false); playhead.setState(seconds); }}
              timeline={timeline}
              selection={selection}
              playhead={playhead}
              isZh={isZh}
              onChangeTimeline={handleChangeTimeline}
              onApplyStyleToAll={style => {
                const next = { ...timeline, defaultSubtitleStyle: style,
                  subtitles: timeline.subtitles.map(cue => ({ ...cue, style })) };
                handleChangeTimeline(next);
              }}
              onSelect={setSelection}
            />
          </PortalContainer>
        </aside>
      </div>

      {/* Bottom Multitrack Timeline */}
      <section
        className="otv-ve-bottom"
        style={{ height: timelineHeight }}
        aria-label={isZh ? '多轨时间线' : 'Multitrack Timeline'}
      >
        <div
          className="otv-ve-resize-handle"
          role="separator"
          aria-orientation="horizontal"
          aria-label={isZh ? '调整时间线区域高度' : 'Resize timeline height'}
          onPointerDown={handleStartTimelineResize}
        />
        <EditorTimeline
          missingClipIds={missingClipIds}
          timeline={timeline}
          playhead={playhead}
          selection={selection}
          canUndo={pastHistory.length > 0}
          canRedo={futureHistory.length > 0}
          isZh={isZh}
          onSelect={setSelection}
          onChangeTimeline={handleChangeTimeline}
          onCommitSnapshot={handleCommitSnapshot}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onAddSubtitle={handleAddSubtitle}
          onRequestAddMedia={(track) => {
            setMediaTarget(track);
            const hasCanvasMedia = canvasMedia.some(({ asset }) => matchesMediaTarget(asset.kind, track));
            setMediaTab(mediaTab === 'assets' || !hasCanvasMedia ? 'assets' : 'canvas');
          }}
        />
      </section>
    </div>
  );
};
