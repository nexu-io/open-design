import { RemixIcon } from '../../icons/RemixIcons';
import { IconButton } from 'open-design-ui/icon-button';
import "../../../../packages/design-system/studio/audio-assets.css";
import { Button } from "open-design-ui/button";
import { AssetTileCaption, AssetUsedBadge } from "./AssetTileParts";
import { AudioAssetCover } from "./AudioAssetCover";
import { MediaDurationBadge } from "./MediaDurationBadge";
import { AssetQuickAdd } from "./AssetQuickAdd";
import { OverflowText } from "../ui/OverflowText";
import { Tooltip } from "../ui/Tooltip";
import { ItemLoadErrorBadge } from "../ui/ItemLoadErrorBadge";
import { triggerEditorAssetRetry } from "../EditorAssetLoadingOverlay";
import { useDockPanelVisible } from "../dock/Dock";
import { matchesFailedPreviewAsset } from "../../player/lib/previewAssetReadiness";
import { useMvpEditor } from "../../motion/StudioHost";
import { useI18n } from "../../i18n/I18n";
import { useState, useRef, useEffect, useCallback, useId } from "react";
import { InlineAssetRename } from "./InlineAssetRename";
import { ContextMenu } from "./AssetContextMenu";
import { filename, formatDuration, type CopyFeedback } from "./assetHelpers";
import { TIMELINE_ASSET_MIME } from "../../utils/timelineAssetDrop";
import { usePlayerStore } from "../../player/store/playerStore";
import { useAssetPreviewActions } from "./useAssetPreviewActions";
import { findClipForAsset, isPointerClick } from "../../utils/assetClickBehavior";
import { resolveMediaPreviewUrl } from "../../player/components/thumbnailUtils";
import { timelineClipFocusId } from "../../player/components/timelineNavigationIdentity";

import type { AssetUsage } from "./assetUsage";
import { useAudioAssetPreview } from "../../hooks/useAudioAssetPreview";
import { useNearViewport } from "../../hooks/useNearViewport";
import { thumbnailRevisionOf } from "../../player/store/thumbnailSlice";
import { useToast } from "../../hooks/useToast";
import { StudioToastViewport } from "../StudioToastViewport";
import { RiMoreLine, RiPauseFill, RiPlayFill } from "open-design-ui/icons";

export function AudioRow({
  projectId,
  asset,
  displayName,
  used,
  compact = false,
  cloudEditor = false,
  voiceover = false,
  coverDuration,
  optimizing = false,
  usages = [],
  onRevealUsage,
  meta,
  onCopy,
  copyFeedback,
  onDelete,
  onRename,
  onAddAssetToTimeline,
}: {
  projectId: string;
  asset: string;
  displayName?: string;
  used: boolean;
  compact?: boolean;
  cloudEditor?: boolean;
  voiceover?: boolean;
  coverDuration?: number;
  optimizing?: boolean;
  usages?: readonly AssetUsage[];
  onRevealUsage?: (usage: AssetUsage) => void;
  meta?: { description?: string; duration?: number };
  onCopy: (path: string) => void;
  copyFeedback: CopyFeedback;
  onDelete?: (path: string) => void;
  onRename?: (oldPath: string, newPath: string) => void;
  onAddAssetToTimeline?: (path: string) => unknown;
}) {
  const { t } = useI18n();
  const mvp = useMvpEditor();
  const panelVisible = useDockPanelVisible();
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [usageExpanded, setUsageExpanded] = useState(false);
  const usageListId = useId();
  useEffect(() => setUsageExpanded(false), [asset, projectId]);
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const visible = useNearViewport(element, panelVisible);
  const sessionEpoch = usePlayerStore(s => s.timelineSessionEpoch);
  const revision = usePlayerStore(s => thumbnailRevisionOf(s.thumbnailRevisions, asset));
  const { toasts, showToast, dismissToast } = useToast();
  const name = displayName ?? filename(asset);
  const sourceUrl = resolveMediaPreviewUrl(asset, projectId);
  const serveUrl = `${sourceUrl}${sourceUrl.includes("?") ? "&" : "?"}assetRevision=${revision}&session=${sessionEpoch}`;
  const { playing, pending, duration, error: audioError = false, toggle, stop, reload } = useAudioAssetPreview(serveUrl, visible, () => showToast(t("Preview failed to load")));
  useEffect(() => {
    if (!panelVisible) stop();
  }, [panelVisible, stop]);
  const previewAssetFailed = usePlayerStore((s) =>
    matchesFailedPreviewAsset(s.assetReadinessFailed, asset),
  );
  const previewAssetRetrying = usePlayerStore((s) => s.assetReadinessRetrying);
  const showAudioError = audioError || previewAssetFailed;
  const handleReloadAudio = useCallback(() => {
    reload?.();
    if (previewAssetFailed) void triggerEditorAssetRetry();
  }, [previewAssetFailed, reload]);
  const durationLabel = formatDuration(duration || meta?.duration || 0);
  const timeLabel = durationLabel || "—";
  const isCopied = copyFeedback?.path === asset && copyFeedback.ok;
  const copyFailed = copyFeedback?.path === asset && !copyFeedback.ok;

  useEffect(() => {
    if (isCopied) showToast(t("Copied"), "info");
    if (copyFailed) showToast(t("Copy failed"));
  }, [isCopied, copyFailed, showToast, t]);

  // CapCut-style click behavior: drag-threshold gate.
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const { setSelectedElementId, requestTimelineFocus, elements, setPreviewAsset, clearPreviewAsset } = useAssetPreviewActions();

  // Legacy: reveal an existing clip. MVP: always preview the source. Otherwise open
  // the preview overlay. Shared by pointer-up and keyboard activation so the
  // row does the same thing however it is operated.
  const activateRow = useCallback(() => {
    if (used && !mvp) {
      const clip = findClipForAsset(elements, asset);
      if (clip) {
        // Dismiss any open preview overlay (from another asset) — the reveal
        // must not leave a stale preview card floating over the canvas.
        clearPreviewAsset();
        const clipKey = clip.key ?? clip.id;
        setSelectedElementId(clipKey);
        // Scroll the timeline so the selected clip is actually visible.
        requestTimelineFocus(timelineClipFocusId(clipKey));
        return;
      }
    }
    // Not added → preview overlay (audio player)
    setPreviewAsset(asset, projectId, onAddAssetToTimeline ? () => onAddAssetToTimeline(asset) : undefined);
  }, [
    mvp,
    used,
    elements,
    asset,
    projectId,
    setSelectedElementId,
    requestTimelineFocus,
    setPreviewAsset,
    onAddAssetToTimeline,
    clearPreviewAsset,
  ]);

  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    pointerDownRef.current = { x: e.clientX, y: e.clientY };
  }, []);

  const handlePointerUp = useCallback(
    (e: React.PointerEvent) => {
      const origin = pointerDownRef.current;
      pointerDownRef.current = null;
      if (!origin) return;
      if (!isPointerClick(e.clientX - origin.x, e.clientY - origin.y)) return;
      activateRow();
    },
    [activateRow],
  );

  const errorBadge = showAudioError && (
    <ItemLoadErrorBadge
      inline
      compact
      reloading={previewAssetFailed && previewAssetRetrying}
      onReload={handleReloadAudio}
    />
  );
  const usageLabel = <span className={used ? "motion-audio-used" : "motion-audio-unused"}>{t(used ? "In use" : "Unused")}</span>;
  const editor = renaming && onRename && (
    <InlineAssetRename displayName={displayName} asset={asset} onRename={onRename} onDone={() => setRenaming(false)} />
  );
  const playButton = (
    <IconButton variant="plain"
      type="button"
      aria-label={playing || pending ? t("Pause preview of {name}", { name }) : t("Play preview of {name}", { name })}
      aria-pressed={playing || pending}
      aria-busy={pending || undefined}
      draggable={false}
      className={cloudEditor ? "motion-asset-listen" : "motion-audio-play-button"}
      onPointerDown={e => e.stopPropagation()}
      onPointerUp={e => e.stopPropagation()}
      onClick={e => { e.stopPropagation(); void toggle(); }}
      icon={<RemixIcon name={playing || pending ? "pause-fill" : "play-fill"} size={compact ? 14 : 16} />}
    />
  );
  const progress = optimizing && (
    <Tooltip label={t("Generating audio waveform in the background — ready to edit now")} wrap>
      <span
        data-asset-optimizing="true"
        role="status"
        className="inline-flex items-center gap-1 text-[9px] font-medium text-panel-text-3"
      >
        <span
          aria-hidden="true"
          className="inline-block w-2 h-2 rounded-full border border-border border-t-panel-text-2 animate-spin motion-reduce:animate-none"
        />
        {t("Optimizing")}
      </span>
    </Tooltip>
  );
  return (
    <>
      <div
        ref={setElement}
        data-playing={playing || undefined}
        draggable
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        role="button"
        tabIndex={0}
        aria-label={t("{name}: open, drag to timeline, right-click for actions", { name: name })}
        onKeyDown={(e) => {
          // Only when the row itself is focused — keydowns bubbling from the
          // inner controls (play button) must keep their native activation.
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            activateRow();
          }
        }}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "copy";
          e.dataTransfer.setData(TIMELINE_ASSET_MIME, JSON.stringify({ path: asset, duration: meta?.duration }));
          e.dataTransfer.setData("text/plain", asset);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setContextMenu({ x: e.clientX, y: e.clientY });
        }}
        className={cloudEditor ? "motion-asset-card cursor-pointer" : "motion-audio-row om-asset-action-row"}
        data-used={used || undefined}
        data-compact={compact || undefined}
        data-cloud-audio={cloudEditor || undefined}
      >
        {cloudEditor ? (
          <>
            <div className="motion-asset-thumbnail w-full aspect-video overflow-hidden relative"
              data-asset-type="audio" data-voiceover={voiceover || undefined}>
              {visible && !optimizing ? (
                <AudioAssetCover asset={asset} projectId={projectId} sessionEpoch={sessionEpoch} revision={revision} />
              ) : progress}
              {used && <AssetUsedBadge />}
              <MediaDurationBadge duration={duration || meta?.duration || coverDuration}
                className="motion-asset-duration absolute top-1 right-1" />
              {playButton}
              {onAddAssetToTimeline && <AssetQuickAdd asset={asset} onAdd={onAddAssetToTimeline} />}
            </div>
            <AssetTileCaption name={name} editor={editor} menuOpen={Boolean(contextMenu)} onMenu={setContextMenu}>
              {errorBadge}
            </AssetTileCaption>
          </>
        ) : (
          <>
            {playButton}
            <div className="motion-audio-content">
              <div className="motion-audio-heading">
                {compact && usageLabel}
                {editor || <OverflowText text={name} className="motion-audio-name" />}
                {onAddAssetToTimeline && <AssetQuickAdd compact asset={asset} onAdd={onAddAssetToTimeline} />}
                <IconButton variant="plain" type="button" className="motion-audio-menu-button" aria-label={t("Actions for {value0}", { value0: name })} title={t("Actions for {value0}", { value0: name })} aria-haspopup="menu" aria-expanded={Boolean(contextMenu)} onPointerDown={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); const rect = e.currentTarget.getBoundingClientRect(); setContextMenu({ x: rect.left, y: rect.bottom }); }} icon={<RemixIcon name="more-line" size={16} />} />
              </div>
              {(!compact || optimizing || showAudioError) && <div className="motion-audio-detail">
                <div className="motion-audio-usages">
                  {!compact && usageLabel}
                  {progress}
                  {!compact && usages.length > 1 && <Button variant="plain" type="button" className="motion-audio-usage-toggle" aria-expanded={usageExpanded} aria-controls={usageListId}
                    onPointerDown={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()}
                    onClick={e => { e.stopPropagation(); setUsageExpanded(value => !value); }}>{t("{count} uses", { count: usages.length })}</Button>}
                  {!compact && <span id={usageListId} className={usages.length > 1 ? "motion-audio-usage-list" : "contents"} hidden={usages.length > 1 && !usageExpanded}>
                  {(usages.length > 1 && !usageExpanded ? [] : usages).map((usage, index) => {
                    const start = formatDuration(usage.start) || "00:00", end = formatDuration(usage.end) || "00:00";
                    return <Button variant="plain" type="button" key={`${usage.clipId}-${index}`} className="motion-audio-usage-range"
                      aria-label={t("Locate {name} at {start}–{end} on the timeline", { name, start, end })}
                      onPointerDown={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()}
                      onClick={e => { e.stopPropagation(); stop(); onRevealUsage?.(usage); }}>
                      {start}–{end}
                    </Button>;
                  })}
                  </span>}
                </div>
                {errorBadge}
                {!showAudioError && !compact && !used && <span className="motion-audio-time">{timeLabel}</span>}
              </div>}
            </div>
          </>
        )}
      </div>
      <StudioToastViewport toasts={toasts} dismissToast={dismissToast} />
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          asset={asset}
          onClose={() => setContextMenu(null)}
          onCopy={onCopy}
          onDelete={onDelete}
          displayName={displayName}
          onRename={onRename}
          onStartRename={() => setRenaming(true)}
          onAddAtPlayhead={onAddAssetToTimeline}
          onPreview={path => setPreviewAsset(path, projectId)}
          downloadUrl={serveUrl}
        />
      )}
    </>
  );
}
