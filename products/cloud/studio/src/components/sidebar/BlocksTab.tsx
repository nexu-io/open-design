import { Button } from "open-design-ui/button";
import { MediaDurationBadge } from "./MediaDurationBadge";
import { useMvpEditor } from "../../motion/StudioHost";
import { useI18n } from "../../i18n/I18n";
// fallow-ignore-file code-duplication
import { memo, useState, useCallback, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { SearchInput } from "../ui/SearchInput";
import { Tooltip } from "../ui/Tooltip";
import { FilterChip } from "../ui/FilterChip";
import { PromptPreviewModal } from "./PromptPreviewModal";
import { useAssetPreviewStore } from "../../utils/assetPreviewStore";
import { useBlockCatalog } from "../../hooks/useBlockCatalog";
import {
  BLOCK_CATEGORIES,
  getCategoryColors,
  type BlockCategory,
} from "../../utils/blockCategories";
import { usePlayerStore } from "../../player";
import { formatTime } from "../../player/lib/time";
import { useStudioShellContext } from "../../contexts/StudioContext";
import { TIMELINE_BLOCK_MIME } from "../../utils/timelineAssetDrop";
import { clickMethod, clickOption, searchStarted, trackStudioClick } from "../../motion/editorTracking";
import blurInPosterUrl from "./blur-in-preview.svg?url";
import { RiAddLine, RiFileCopyLine } from "open-design-ui/icons";
export interface BlockPreviewInfo {
  videoUrl?: string;
  posterUrl?: string;
  onVideoError?: (url: string) => void;
  onPosterError?: (url: string) => void;
  title: string;
}

interface BlocksTabProps {
  onAddBlock?: (blockName: string) => unknown;
  onPreviewBlock?: (preview: BlockPreviewInfo | null) => void;
}

// fallow-ignore-next-line complexity
export const BlocksTab = memo(function BlocksTab({ onAddBlock, onPreviewBlock }: BlocksTabProps) {
  const { t } = useI18n();
  const mvp = useMvpEditor();
  const { loading, error, search, setSearch, category, setCategory, filteredBlocks } =
    useBlockCatalog();
  const [promptModal, setPromptModal] = useState<{ title: string; prompt: string } | null>(null);
  const chooseCategory = (next: typeof category) => {
    if (next !== category) trackStudioClick("catalog", "catalog_filter", undefined, undefined, clickOption(next ?? "all"));
    setCategory(next);
  };

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center text-neutral-600 text-xs">
        {t("Loading blocks…")}</div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-1 items-center justify-center text-danger-ink text-xs px-4 text-center">
        {t(error)}
      </div>
    );
  }

  return (
    <div data-motion-catalog className="flex flex-col flex-1 min-h-0">
      {/* Search */}
      <div className="px-3 pt-2 pb-1 shrink-0">
        <SearchInput
          value={search}
          onChange={(e) => {
            if (searchStarted(search, e.target.value)) trackStudioClick("catalog", "catalog_search");
            setSearch(e.target.value);
          }}
          placeholder={t("Search by name, category, or tag…")}
          aria-label={t("Search blocks")}
        />
      </div>

      {/* Category pills */}
      <div className="px-3 pt-1 pb-2 shrink-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="flex gap-1.5">
          <CategoryPill label={t("All")} active={category === null} onClick={() => chooseCategory(null)} />
          {BLOCK_CATEGORIES.map((cat) => (
            <CategoryPill
              key={cat.id}
              label={t(cat.label)}
              active={category === cat.id}
              onClick={() => chooseCategory(category === cat.id ? null : cat.id)}
            />
          ))}
        </div>
      </div>

      {/* Block grid */}
      <div className="flex-1 overflow-y-auto min-h-0 px-2 pb-2 motion-sidebar-scroll">
        {category === "vfx" && (
          <div className="mb-2 px-2 py-1.5 rounded-md bg-purple-500/10 border border-purple-500/20 text-[9px] text-text-2 leading-relaxed">
            {t("VFX blocks use WebGL via HTML-in-Canvas. Enable")}{" "}
            <span className="font-mono text-text-0">chrome://flags/#html-in-canvas</span> {t("for preview.")}</div>
        )}
        {filteredBlocks.length === 0 ? (
          <div className="flex items-center justify-center h-32 text-neutral-600 text-xs">
            {t("No blocks match your search")}</div>
        ) : (
          <div className="hf-media-card-grid">
            {filteredBlocks.map((block) => {
              const dur = "duration" in block ? (block.duration as number) : undefined;
              return (
                <BlockCard
                  key={block.name}
                  name={block.name}
                  title={block.title}
                  description={block.description}
                  blockType={block.type}
                  duration={dur}
                  category={block.category}
                  tags={block.tags}
                  posterUrl={block.name === "blur-in" ? blurInPosterUrl : block.preview?.poster}
                  videoUrl={block.preview?.video}
                  onPreview={onPreviewBlock}
                  onShowPrompt={mvp ? undefined : setPromptModal}
                  onAdd={
                    onAddBlock && (mvp || block.category === "vfx" ||
                    block.category === "social" ||
                    block.category === "scenes")
                      ? () => onAddBlock?.(block.name)
                      : undefined
                  }
                />
              );
            })}
          </div>
        )}
      </div>
      {promptModal &&
        createPortal(
          <PromptPreviewModal
            title={promptModal.title}
            prompt={promptModal.prompt}
            onClose={() => setPromptModal(null)}
          />,
          document.body,
        )}
    </div>
  );
});

function CategoryPill({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return <FilterChip active={active} onClick={onClick}>{label}</FilterChip>;
}

interface CompositionContext {
  currentTime: number;
  activeCompPath: string | null;
  elements: Array<{
    id: string;
    start: number;
    duration: number;
    track: number;
    label?: string;
    compositionSrc?: string;
  }>;
  compositionDimensions?: { width: number; height: number };
}

function formatCompositionContext(ctx: CompositionContext): string {
  const lines: string[] = [
    `Playback time: ${formatTime(ctx.currentTime)}`,
    `Active composition: ${ctx.activeCompPath || "index.html"}`,
  ];
  if (ctx.compositionDimensions) {
    lines.push(
      `Dimensions: ${ctx.compositionDimensions.width}x${ctx.compositionDimensions.height}`,
    );
  }
  const visibleNow = ctx.elements.filter(
    (el) => ctx.currentTime >= el.start && ctx.currentTime < el.start + el.duration,
  );
  if (visibleNow.length > 0) {
    lines.push(
      "",
      `Elements visible at ${formatTime(ctx.currentTime)}:`,
      ...visibleNow.map(
        (el) =>
          `- ${el.label || el.id} (track ${el.track}, ${formatTime(el.start)} to ${formatTime(el.start + el.duration)}${el.compositionSrc ? `, src: ${el.compositionSrc}` : ""})`,
      ),
    );
  }
  const maxZ = ctx.elements.length > 0 ? Math.max(...ctx.elements.map((_, i) => i + 1)) : 0;
  lines.push("", `Highest track index: ${maxZ}`);
  return lines.join("\n");
}

function buildAgentPrompt(
  title: string,
  name: string,
  description: string,
  category: BlockCategory,
  blockType: string,
  context: CompositionContext,
): string {
  const isComponent = blockType === "hyperframes:component";
  const kind = isComponent ? "component" : "block";
  const compositionInfo = formatCompositionContext(context);

  const categoryPrompts: Record<string, string> = {
    captions: [
      `Using /hyperframes, add the "${title}" caption style (registry: ${name}) to my composition.`,
      `${description}`,
      `Transcribe the audio with /media-use, then wire the transcript into this caption component. Match the font colors and animation timing to my composition's design tokens. Place it as an overlay above the main content with the highest z-index.`,
    ].join("\n\n"),
    vfx: [
      `Using /hyperframes, add the "${title}" VFX (registry: ${name}) as a full-screen overlay on my composition.`,
      `${description}`,
      `This is a WebGL effect that requires chrome://flags/#html-in-canvas. Layer it on top of all content, adjust the shader uniforms and color palette to complement my scene, and set the duration to match the composition length.`,
    ].join("\n\n"),
    transitions: [
      `Using /hyperframes, add the "${title}" transition (registry: ${name}) between my scenes.`,
      `${description}`,
      `Place this transition at the cut point between the current scene and the next. Set the duration to 0.5 to 1s, position it at the scene boundary on the timeline, and make sure the z-index is above both scenes. Adjust colors to match my palette.`,
    ].join("\n\n"),
    effects: [
      `Using /hyperframes, add the "${title}" effect (registry: ${name}) as an overlay on my composition.`,
      `${description}`,
      `Layer this on top of the current content. Adjust the opacity, colors, and animation timing to enhance the scene without overwhelming the main content.`,
    ].join("\n\n"),
    social: [
      `Using /hyperframes, add the "${title}" template (registry: ${name}) to my composition.`,
      `${description}`,
      `Replace the placeholder text, handle, and avatar with my actual content. Match the typography and colors to my brand. Adjust timing so the elements animate in sync with the voiceover.`,
    ].join("\n\n"),
    data: [
      `Using /hyperframes, add the "${title}" visualization (registry: ${name}) to my composition.`,
      `${description}`,
      `Replace the placeholder data with my actual values and labels. Adjust the color scale, animation stagger timing, and typography to match my composition's design system. Size it to fit the current viewport.`,
    ].join("\n\n"),
    scenes: [
      `Using /hyperframes, add the "${title}" scene (registry: ${name}) to my composition.`,
      `${description}`,
      `Replace all placeholder text, images, and content with my actual material. Match fonts, colors, and layout to my existing design tokens. Set the timeline position and duration to fit the narrative flow.`,
    ].join("\n\n"),
  };

  const instruction =
    categoryPrompts[category] ??
    [
      `Using /hyperframes, add the "${title}" ${kind} (registry: ${name}) to my composition.`,
      `${description}`,
      `Customize it to match my composition's design and timeline.`,
    ].join("\n\n");

  return [instruction, "", "## Current composition state", "", compositionInfo].join("\n");
}

function BlockCard({
  name,
  title,
  description,
  blockType,
  duration,
  category,
  tags,
  posterUrl,
  videoUrl,
  onAdd,
  onShowPrompt,
  onPreview,
}: {
  name: string;
  title: string;
  description: string;
  blockType: string;
  duration?: number;
  category: BlockCategory;
  tags?: string[];
  posterUrl?: string;
  videoUrl?: string;
  onAdd?: () => unknown;
  onShowPrompt?: (info: { title: string; prompt: string }) => void;
  onPreview?: (preview: BlockPreviewInfo | null) => void;
}) {
  const { t } = useI18n();
  const [hovered, setHovered] = useState(false);
  const mvp = useMvpEditor();
  const preview = () => {
    if (mvp && (videoUrl || posterUrl)) useAssetPreviewStore.getState().setCatalogPreview({ videoUrl, posterUrl, title, onAdd });
  };
  const [failedPoster, setFailedPoster] = useState<string>();
  const [failedVideo, setFailedVideo] = useState<string>();
  const addBusy = useRef(false);
  const [addState, setAddState] = useState<"idle" | "adding" | "added" | "failed">("idle");
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const colors = getCategoryColors(category);
  const needsWebGL = tags?.includes("html-in-canvas") || tags?.includes("webgl");
  const poster = posterUrl !== failedPoster ? posterUrl : undefined;
  const video = videoUrl !== failedVideo ? videoUrl : undefined;

  const handleEnter = useCallback(() => {
    hoverTimer.current = setTimeout(() => setHovered(true), 300);
  }, []);

  useEffect(() => {
    if (mvp || !hovered || (!video && !poster) || !onPreview) return;
    onPreview({
      videoUrl: video,
      posterUrl: poster,
      onVideoError: setFailedVideo,
      onPosterError: setFailedPoster,
      title,
    });
    return () => onPreview(null);
  }, [mvp, hovered, onPreview, video, poster, title]);

  const handleLeave = useCallback(() => {
    if (hoverTimer.current) {
      clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
    setHovered(false);
  }, []);

  useEffect(() => {
    return () => {
      if (hoverTimer.current) clearTimeout(hoverTimer.current);
    };
  }, []);

  const handleAdd = useCallback(
    async (e: React.MouseEvent) => {
      e.stopPropagation();
      if (addBusy.current || addState === "added" || !onAdd) return;
      addBusy.current = true;
      setAddState("adding");
      try {
        // Confirm only what actually happened — no optimistic "Added!".
        if (await onAdd() === false) throw new Error("Add failed");
        setAddState("added");
        setTimeout(() => setAddState("idle"), 1500);
      } catch {
        setAddState("failed");
      }
      addBusy.current = false;

    },
    [onAdd, addState],
  );

  const { activeCompPath, compositionDimensions, projectId } = useStudioShellContext();

  const handleShowPrompt = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      trackStudioClick("catalog", "ask_agent_catalog_item", projectId, clickMethod(e));
      const state = usePlayerStore.getState();
      const context: CompositionContext = {
        currentTime: state.currentTime,
        activeCompPath,
        elements: state.elements.map((el) => ({
          id: el.id,
          start: el.start,
          duration: el.duration,
          track: el.track,
          label: el.label,
          compositionSrc: el.compositionSrc,
        })),
        compositionDimensions: compositionDimensions ?? undefined,
      };
      const prompt = buildAgentPrompt(title, name, description, category, blockType, context);
      onShowPrompt?.({ title, prompt });
    },
    [
      title,
      name,
      description,
      category,
      blockType,
      activeCompPath,
      compositionDimensions,
      onShowPrompt,
      projectId,
    ],
  );

  return (
    <div
      className="group/card rounded-md overflow-hidden cursor-pointer transition-colors bg-neutral-900 hover:bg-neutral-800"
      role={mvp ? "button" : undefined}
      tabIndex={mvp ? 0 : undefined}
      aria-label={mvp ? t("Preview: {name}", { name: title }) : undefined}
      onClick={preview}
      onKeyDown={event => {
        if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          preview();
        }
      }}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "copy";
        e.dataTransfer.setData(TIMELINE_BLOCK_MIME, JSON.stringify({ name }));
        e.dataTransfer.setData("text/plain", name);
        handleLeave(); // cancel the hover-preview timer so it doesn't fire mid-drag
      }}
      onPointerEnter={handleEnter}
      onPointerLeave={handleLeave}
    >
      <div className="aspect-video w-full overflow-hidden relative">
        {video && (hovered || !poster) ? (
          <video
            draggable={false}
            src={video}
            autoPlay={hovered}
            preload="metadata"
            onError={() => setFailedVideo(video)}
            muted
            loop
            playsInline
            className="w-full h-full object-cover"
          />
        ) : poster ? (
          <img draggable={false} src={poster} alt={title} loading="lazy" onError={() => setFailedPoster(poster)} className="w-full h-full object-cover" />
        ) : (
          <div className="motion-composition-placeholder absolute inset-0 flex items-center justify-center" data-testid="catalog-cover-placeholder" aria-hidden="true">
            <span className="motion-composition-placeholder-mark" />
          </div>
        )}

        {/* Action overlay — also revealed when a button inside receives focus */}
        {!mvp && (onAdd || onShowPrompt) && <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/60 opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100 transition-opacity">
          {onAdd && (
            <Tooltip label={t("Add")} description={t("Add to composition at current time")}>
              <Button variant="plain"
                type="button"
                onClick={handleAdd}
                className={`flex items-center gap-1 px-3 py-1.5 rounded-md text-[10px] font-semibold transition-colors active:scale-[0.97] ${
                  addState === "failed"
                    ? "bg-danger text-on-danger"
                    : "bg-white text-black hover:bg-white/85"
                }`}
              >
                <RiAddLine size={14} />
                {addState === "adding"
                  ? t("Adding…")
                  : addState === "added"
                    ? t("Added!")
                    : addState === "failed"
                      ? t("Failed")
                      : t("Add")}
              </Button>
            </Tooltip>
          )}
          {onShowPrompt && <Tooltip label={t("Ask agent")} description={t("Generate a prompt to paste into your AI agent")}>
            <Button variant="plain"
              type="button"
              onClick={handleShowPrompt}
              className={`flex items-center gap-1.5 px-3 ${onAdd ? "py-1" : "py-1.5"} rounded-md transition-colors active:scale-[0.97] ${
                onAdd
                  ? "bg-white/15 text-white/90 hover:bg-white/25 text-[9px]"
                  : "bg-text-0 text-bg-0 hover:bg-text-2 text-[10px] font-semibold"
              }`}
            >
              <RiFileCopyLine size={14} />
              {t("Ask agent")}</Button>
          </Tooltip>}
        </div>}

        {mvp && onAdd && <div className={`absolute bottom-1.5 right-1.5 transition-opacity group-hover/card:opacity-100 group-hover/card:pointer-events-auto group-focus-within/card:opacity-100 group-focus-within/card:pointer-events-auto [@media(hover:none)]:opacity-100 [@media(hover:none)]:pointer-events-auto ${addState === "idle" ? "opacity-0 pointer-events-none" : "opacity-100"}`}>
          <Button type="button" size="xs" className="border-0 bg-surface shadow-none" onClick={handleAdd} loading={addState === "adding"} disabled={addState === "added"}>
            {t(addState === "adding" ? "Adding…" : addState === "added" ? "Added!" : addState === "failed" ? "Failed" : "Use")}
          </Button>
        </div>}

        {/* Badges */}
        <div className="absolute top-1 right-1 flex items-center gap-0.5 pointer-events-none">
          {needsWebGL && (
            <span className="px-1 py-px rounded-sm text-[7px] font-semibold text-purple-300 bg-purple-900/70">
              WebGL
            </span>
          )}
          <MediaDurationBadge duration={duration} />
        </div>
      </div>

      {/* Info */}
      <div className="px-1.5 py-1.5">
        <div className="text-[10px] font-medium text-neutral-200 truncate leading-tight">
          {title}
        </div>
        <div className="flex items-center gap-1 mt-0.5">
          <span className={`text-[8px] ${colors.text}`}>
            {t(BLOCK_CATEGORIES.find((c) => c.id === category)?.label ?? category)}
          </span>
        </div>
      </div>
    </div>
  );
}
