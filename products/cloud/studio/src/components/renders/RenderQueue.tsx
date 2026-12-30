import { Alert } from "open-design-ui/alert";
import { ErrorNotice } from "../ui/ErrorNotice";
import { useMvpEditor } from "../../motion/StudioHost";
import { useI18n, type Translate } from "../../i18n/I18n";
import { useAccountSummary } from "../../motion/AccountSettings";
import { useCloudDisklessMode } from "../../utils/cloudRuntime";
import {
  TEAM_INVITE_COOLDOWN_KEYS,
  dismissInvitePrompt,
  isInvitePromptDismissed,
  openTeamInvitePage,
  shouldShowSoloTeamInvitePrompt,
  subscribeInvitePromptDismissal,
  trackTeamInviteViewed,
} from "../../motion/teamInvite";
import { useV2RouteContext } from "../../router/V2RouteContext";
import { memo, useState, useRef, useEffect } from "react";
import { CANVAS_DIMENSIONS } from "@hyperframes/parsers";
import { RenderDurationNote } from "./RenderDurationNote";
import { RenderQueueItem } from "./RenderQueueItem";
import { FfmpegRequiredNotice } from "./FfmpegRequiredNotice";
import type { FfmpegStatus } from "./useFfmpegStatus";
import { Button } from "open-design-ui/button";
import { Select, type SelectOption } from "../ui/Select";
import { Tooltip } from "../ui/Tooltip";
import { Popover } from "../ui/Popover";
import type { RenderJob, ResolutionPreset } from "./useRenderQueue";
import { isPendingRender } from "./renderQueueState";
import {
  FORMAT_INFO,
  resolveRenderFps,
  getRenderFpsOptions,
  getPersistedRenderSettings,
  persistRenderSettings,
  getBrowserExportEnabled,
  setBrowserExportEnabled,
  resolveRenderFormat,
  startConfiguredRender,
  isRenderExportBlocked,
} from "./renderSettings";
import { GpuEncodingToggle } from "./GpuEncodingToggle";
import { BrowserExportToggle } from "./BrowserExportToggle";
import {
  ISOLATED_PREVIEW_EXPORT_REASON,
  isBrowserWebCodecsSupported,
  isPreviewExportBlockedByIsolation,
} from "../../render/browserExportPreflight";
import { isolatedPreviewOrigin } from "../../player/lib/previewLease";
import { useLivePreviewIframe } from "../../player/store/previewIframeStore";
import { GifLoopInput, isInvalidGifLoop } from "./GifLoopInput";
import { trackStudioEvent } from "../../utils/studioTelemetry";
import { clickMethod, trackStudioClick } from "../../motion/editorTracking";
import { trackV2ElementClicked } from "../../motion/trackingV2";
import { sanitizeSnakeEnum, sanitizeV2EntityId } from "../../../../tracking/v2/contract.ts";
import { useStudioShellContextOptional } from "../../contexts/StudioContext";
import { useMotionBridgeGenerating } from "../../motion/superAgentMotionBridge";
import { isFirstExportUpsellVisible } from "../../motion/monetization/FirstExportUpsellBar";
import { RiArrowDownSLine, RiCloseLine, RiFileVideoLine, RiFilmLine, RiQuestionLine, RiUserAddLine } from "open-design-ui/icons";

export interface CompositionDimensions {
  width: number;
  height: number;
}

export type StartRenderHandler = (
  format: "mp4" | "webm" | "mov" | "gif",
  quality: "draft" | "standard" | "high",
  resolution: ResolutionPreset | "auto",
  fps: 24 | 30 | 60,
  gpu?: boolean,
  gifLoop?: number,
  engine?: "server" | "browser",
) => void | Promise<void>;

export interface RenderQueueProps {
  jobs: RenderJob[];
  projectId: string;
  onDelete: (jobId: string) => void;
  onCancel?: (jobId: string) => void;
  onRecheck?: (jobId?: string) => void;
  checking?: boolean;
  onClearCompleted: () => void;
  onStartRender: StartRenderHandler;
  isRendering: boolean;
  emptyComposition?: boolean;
  /** False when the user selected a composition other than the one open in preview. */
  canBrowserExport?: boolean;
  /** History fetch failure (null when the last load succeeded). */
  loadError?: string | null;
  /** Retry a failed history load. */
  onRetryLoad?: () => void;
  /** Failure of a delete/cancel action, shown inline until dismissed. */
  actionError?: string | null;
  retryAt?: number;
  onDismissActionError?: () => void;
  /**
   * Authored dimensions of the active composition. Used to pick the
   * matching preset (landscape / portrait / square) when the user selects
   * a 1080p or 4K scale. `null` falls back to landscape (legacy default).
   */
  compositionDimensions?: CompositionDimensions | null;
  /**
   * Encoder availability, owned by useRenderQueue so the panel's Export button
   * and the header's agree. `null` means "no answer", not "missing".
   */
  ffmpeg: FfmpegStatus | null;
  ffmpegChecking: boolean;
  onRecheckFfmpeg: () => void;
  /** Closes the surrounding Export dialog when a row takes the user to another page. */
  onClose?: () => void;
}

// Orientation is derived from the composition's authored aspect ratio,
// not chosen by the user — picking "1080p portrait" for a landscape comp
// would just produce a wrong-aspect render.
type RenderScale = "auto" | "1080p" | "4k";

const SCALE_OPTION_ORDER: RenderScale[] = ["auto", "1080p", "4k"];

const SCALE_LABEL: Record<RenderScale, string> = {
  auto: "Auto",
  "1080p": "1080p",
  "4k": "4K",
};

type CompAspect = "landscape" | "portrait" | "square";

function compAspect(dims: CompositionDimensions | null | undefined): CompAspect {
  // Missing dims fall through to landscape (legacy default — "landscape" was
  // the first preset). Studio shows resolved dims inline, so the user can see
  // when this fallback is in effect.
  if (dims == null) return "landscape";
  if (dims.width === dims.height) return "square";
  return dims.height > dims.width ? "portrait" : "landscape";
}

function resolveResolution(
  scale: RenderScale,
  dims: CompositionDimensions | null | undefined,
): ResolutionPreset | "auto" {
  if (scale === "auto") return "auto";
  const aspect = compAspect(dims);
  if (scale === "1080p") return aspect;
  return aspect === "landscape"
    ? "landscape-4k"
    : aspect === "portrait"
      ? "portrait-4k"
      : "square-4k";
}

function resolvedDimensions(
  scale: RenderScale,
  dims: CompositionDimensions | null | undefined,
): CompositionDimensions | null {
  if (scale === "auto") return dims ?? null;
  const preset = resolveResolution(scale, dims);
  return preset === "auto" ? null : CANVAS_DIMENSIONS[preset];
}

// Mirrors the producer's resolveDeviceScaleFactor validation
// (renderOrchestrator.ts:608): the chosen preset must match the comp's aspect
// ratio exactly (cross-multiplied), can't downsample, and must be an integer
// scale factor. Without this guard the user can pick a preset that throws at
// render time — e.g. 1080p on a 1080×1080 square or 1080p on a 1280×720 comp
// (1.5× isn't integer).
function scaleApplies(scale: RenderScale, dims: CompositionDimensions | null | undefined): boolean {
  if (scale === "auto") return true;
  if (dims == null) return false;
  const preset = resolveResolution(scale, dims);
  if (preset === "auto") return true;
  const target = CANVAS_DIMENSIONS[preset];
  if (target.width * dims.height !== target.height * dims.width) return false;
  if (target.width < dims.width) return false;
  return Number.isInteger(target.width / dims.width);
}

function scaleOptionLabel(
  scale: RenderScale,
  dims: CompositionDimensions | null | undefined,
  t: Translate,
  mvp = false,
): string {
  const resolved = resolvedDimensions(scale, dims);
  if (mvp && scale === "auto" && resolved) return `${resolved.width}×${resolved.height}`;
  const base = resolved
    ? `${t(SCALE_LABEL[scale])} · ${resolved.width}×${resolved.height}`
    : t(SCALE_LABEL[scale]);
  return base;
}

/** Rich help keeps disclosure interactions while sharing the tooltip's appearance. */
function FormatInfoTooltip() {
  const { t } = useI18n();
  const description = (["mp4", "mov", "webm", "gif"] as const).map(format => {
    const name = format === "webm" ? "WebM" : format === "mov" ? "MOV · ProRes" : format.toUpperCase();
    return `${name} · ${t(FORMAT_INFO[format].desc)}`;
  }).join("\n\n");
  return <Popover openOnHover modal={false} container={null} side="top" initialFocus={false}
    aria-label={t("About video formats")}
    className="studio-tooltip rounded-md px-3 py-2 shadow-menu max-w-[min(300px,calc(100vw-16px))] whitespace-normal break-words"
    trigger={<Button variant="plain" type="button" aria-label={t("About video formats")}
      className="flex items-center justify-center p-0.5 -m-0.5 rounded-sm text-text-5 hover:text-text-3 transition-colors cursor-help outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-accent"><RiQuestionLine size={14} /></Button>}>
    <span className="block font-semibold">{t("About video formats")}</span>
    <span className="mt-1 block whitespace-pre-line font-normal leading-normal">{description}</span>
  </Popover>;
}

const FORMAT_OPTIONS: SelectOption[] = [
  { value: "mp4", label: "MP4" },
  { value: "mov", label: "MOV (ProRes)" },
  { value: "webm", label: "WebM" },
  { value: "gif", label: "GIF" },
];

const QUALITY_OPTIONS: SelectOption[] = [
  { value: "draft", label: "Draft" },
  { value: "standard", label: "Standard" },
  { value: "high", label: "High Quality" },
];

function FormatExportButton({
  onStartRender,
  isRendering,
  separateExport = false,
  emptyComposition = false,
  canBrowserExport = true,
  compositionDimensions,
  lastRenderDurationMs,
  ffmpeg,
  ffmpegChecking,
  onRecheckFfmpeg,
}: {
  onStartRender: StartRenderHandler;
  isRendering: boolean;
  separateExport?: boolean;
  emptyComposition?: boolean;
  canBrowserExport?: boolean;
  compositionDimensions?: CompositionDimensions | null;
  lastRenderDurationMs?: number;
  ffmpeg: FfmpegStatus | null;
  ffmpegChecking: boolean;
  onRecheckFfmpeg: () => void;
}) {
  const { t } = useI18n();
  const persisted = getPersistedRenderSettings();
  const mvp = useMvpEditor();
  const agentGenerating = useMotionBridgeGenerating();
  const projectId = useStudioShellContextOptional()?.projectId;
  const previewIframe = useLivePreviewIframe();
  const [format, setFormat] = useState<"mp4" | "webm" | "mov" | "gif">(persisted.format);
  const [quality, setQuality] = useState<"draft" | "standard" | "high">(persisted.quality);
  const [resolution, setResolution] = useState<RenderScale>("auto");
  const autoDims = resolvedDimensions("auto", compositionDimensions);
  const scaleOptions = SCALE_OPTION_ORDER.filter((value) => {
    if (value === "auto" || !autoDims) return true;
    const dims = resolvedDimensions(value, compositionDimensions);
    return !dims || dims.width !== autoDims.width || dims.height !== autoDims.height;
  });
  const effectiveResolution =
    scaleOptions.includes(resolution) && scaleApplies(resolution, compositionDimensions)
      ? resolution
      : "auto";
  const [requestedFps, setFps] = useState<24 | 30 | 60>(persisted.fps);
  const fps = resolveRenderFps(format, requestedFps);
  const [gpu, setGpu] = useState(persisted.gpu);
  const [browserExport, setBrowserExport] = useState(getBrowserExportEnabled);
  const webCodecsSupported = isBrowserWebCodecsSupported();
  const previewIsolationBlocked = isPreviewExportBlockedByIsolation(previewIframe, isolatedPreviewOrigin());
  const browserExportSupported = webCodecsSupported && !previewIsolationBlocked && canBrowserExport;
  const browserExportUnsupportedReason = !webCodecsSupported
    ? "WebCodecs VideoEncoder is unavailable in this browser."
    : previewIsolationBlocked
      ? ISOLATED_PREVIEW_EXPORT_REASON
      : !canBrowserExport
        ? "Browser export only applies to the currently open composition."
        : undefined;
  const usingBrowserExport =
    browserExport && browserExportSupported && (format === "mp4" || format === "webm");
  const [gifLoop, setGifLoop] = useState("0");
  const loopCount = mvp ? 0 : Number(gifLoop);
  const invalidGifLoop = !mvp && isInvalidGifLoop(format, gifLoop);

  // Only a definite "not installed" blocks Export. A null status means the
  // probe gave no answer, and refusing to export on no answer would break
  // setups that are perfectly fine. Holding the narrowed value rather than a
  // boolean keeps the notice from re-testing what this line already decided.
  const missingFfmpeg = !usingBrowserExport && ffmpeg && !ffmpeg.ok ? ffmpeg : null;
  const exportBlocked = agentGenerating || emptyComposition || isRenderExportBlocked(isRendering, missingFfmpeg !== null, invalidGifLoop);

  // MOV (ProRes) is a fixed-quality codec — quality selector has no effect.
  const showQuality = format !== "mov";

  return (
    <div className="flex flex-col gap-3">
      {missingFfmpeg && !missingFfmpeg.runtime && (
        <FfmpegRequiredNotice
          projectId={projectId}
          status={missingFfmpeg}
          checking={ffmpegChecking}
          onRecheck={onRecheckFfmpeg}
        />
      )}
      <div className="om-handoff-summary"><RiFileVideoLine size={20} /><div className="min-w-0"><span className="text-step-12 font-medium">{format.toUpperCase()}</span><p className="text-step-11 text-text-3">{scaleOptionLabel(effectiveResolution, compositionDimensions, t, mvp)} · {fps} fps</p></div></div>
      <details open={!mvp || undefined}><summary className="om-disclosure-summary">{t("Export settings")}<RiArrowDownSLine size={14} /></summary>
      <div className="grid grid-cols-2 gap-2 py-2">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-1">
            <span className="text-step-10 text-text-4">{t("Format")}</span>
            <FormatInfoTooltip />
          </div>
          <Select
            label={t("Format")}
            value={format}
            options={mvp ? FORMAT_OPTIONS.map(option => option.value === "mov" ? { ...option, label: "MOV" } : option) : FORMAT_OPTIONS}
            disabled={isRendering}
            onCommit={(next) => {
              const v = resolveRenderFormat(next);
              setFormat(v);
              persistRenderSettings(v, quality, resolveRenderFps(v, requestedFps));
            }}
          />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-step-10 text-text-4">{t("Resolution")}</span>
          <Select
            label={t("Resolution")}
            value={effectiveResolution}
            options={scaleOptions.map((value) => ({
              value,
              label: scaleOptionLabel(value, compositionDimensions, t, mvp),
              disabled: !scaleApplies(value, compositionDimensions),
            }))}
            disabled={isRendering}
            onCommit={(next) => setResolution(next as RenderScale)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-step-10 text-text-4">{t("Frame rate")}</span>
          <Select
            label={t("Frame rate")}
            value={String(fps)}
            options={getRenderFpsOptions(format)}
            disabled={isRendering}
            onCommit={(next) => {
              const v = Number(next) as 24 | 30 | 60;
              setFps(v);
              persistRenderSettings(format, quality, v);
            }}
          />
        </div>
        {showQuality && (
          <div className="flex flex-col gap-1">
            <span className="text-step-10 text-text-4">{t("Quality")}</span>
            <Select
              label={t("Quality")}
              value={quality}
              options={QUALITY_OPTIONS.map(option => ({ ...option, label: t(option.label) }))}
              disabled={isRendering}
              onCommit={(next) => {
                const v = next as "draft" | "standard" | "high";
                setQuality(v);
                persistRenderSettings(format, v, fps);
              }}
            />
          </div>
        )}
      </div>
      {!mvp && <GifLoopInput
        format={format}
        value={gifLoop}
        disabled={isRendering}
        invalid={invalidGifLoop}
        onChange={setGifLoop}
      />}
      {!mvp && (
        <GpuEncodingToggle
          format={format}
          checked={gpu}
          disabled={isRendering}
          onToggle={() => {
            setGpu(!gpu);
            persistRenderSettings(format, quality, fps, !gpu);
          }}
        />
      )}
      <BrowserExportToggle
        format={format}
        checked={browserExport}
        disabled={isRendering}
        supported={browserExportSupported}
        unsupportedReason={browserExportUnsupportedReason}
        onToggle={(next) => {
          setBrowserExport(next);
          setBrowserExportEnabled(next);
        }}
      />
      </details>
      <Button
        variant="primary"
        size="sm"
        data-testid="renders-export"
        loading={isRendering}
        disabled={exportBlocked}
        title={
          agentGenerating
            ? t("Generating video — export unlocks once the first version is ready")
            : missingFfmpeg
              ? t("Install FFmpeg to export. See the note above.")
              : undefined
        }
        onClick={(event) => {
          // loading already disables the button; this guard also stops a
          // double-click in the same frame from enqueueing two renders.
          if (exportBlocked) return;
          trackStudioClick("export_panel", "start_export", projectId, clickMethod(event));
          trackV2ElementClicked(
            {
              page: 'studio',
              scene: 'video',
              area: 'render_queue',
              element: 'export_start',
              work_id: sanitizeV2EntityId(projectId),
              option_value: sanitizeSnakeEnum(format),
            },
            { studio: 'motion', workType: 'motion' },
          );
          const outputResolution = resolveResolution(effectiveResolution, compositionDimensions);
          trackStudioEvent("render_start", { format, quality, resolution: outputResolution, fps });
          void startConfiguredRender(onStartRender, {
            format,
            quality,
            resolution: outputResolution,
            fps,
            gpu: mvp ? false : gpu,
            gifLoop: loopCount,
            engine: usingBrowserExport ? "browser" : undefined,
          });
        }}
        // Width only. A type size or a weight here would win the merge against
        // the size recipe and leave this Export a step away from the header's
        // (AE3), which is exactly what it used to do.
        className="w-full"
      >
        {isRendering ? t("Rendering…") : t(separateExport ? "Export current version as a new task" : "Export")}
      </Button>
      {emptyComposition && <p className="text-step-10 text-text-5 text-center">{t("No content to export. Add media first.")}</p>}
      {!mvp && <RenderDurationNote durationMs={lastRenderDurationMs} isRendering={isRendering} />}
    </div>
  );
}

export const RenderQueue = memo(function RenderQueue({
  jobs,
  projectId,
  onDelete,
  onCancel,
  onRecheck,
  checking,
  onClearCompleted,
  onStartRender,
  isRendering,
  emptyComposition = false,
  canBrowserExport = true,
  loadError,
  onRetryLoad,
  actionError,
  retryAt,
  onDismissActionError,
  compositionDimensions,
  ffmpeg,
  ffmpegChecking,
  onRecheckFfmpeg,
  onClose,
}: RenderQueueProps) {
  const { t } = useI18n();
  const cloudMode = useCloudDisklessMode();
  const { account } = useAccountSummary({ eager: false, enabled: false });
  const routeCtx = useV2RouteContext({ page: 'studio' });
  const renderStudio = routeCtx.studio && routeCtx.studio !== 'none' ? routeCtx.studio : 'motion';
  const [inviteDismissed, setInviteDismissed] = useState(() =>
    isInvitePromptDismissed(TEAM_INVITE_COOLDOWN_KEYS.exportBanner),
  );
  useEffect(() => {
    const sync = () => setInviteDismissed(isInvitePromptDismissed(TEAM_INVITE_COOLDOWN_KEYS.exportBanner));
    return subscribeInvitePromptDismissal(sync);
  }, []);
  const listRef = useRef<HTMLDivElement>(null);

  const mvp = useMvpEditor();
  const sortedJobs = [...jobs].sort((a, b) => b.createdAt - a.createdAt);
  const newestJobId = sortedJobs[0]?.id;

  // Reveal the newest job when it changes, without jumping on older history loads.
  // Runs in an effect to avoid side effects during the render phase.
  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [newestJobId]);

  const completedCount = jobs.filter((j) => !isPendingRender(j)).length;
  const commercialUpsellActive = isFirstExportUpsellVisible(account);
  const showExportInvite =
    cloudMode
    && completedCount > 0
    && !inviteDismissed
    && !commercialUpsellActive
    && shouldShowSoloTeamInvitePrompt(account);
  useEffect(() => {
    if (!showExportInvite || routeCtx.suppressed) return;
    trackTeamInviteViewed({
      page: routeCtx.page,
      ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
      area: 'render_queue',
      workId: projectId,
      viewKey: `render_queue_invite:${projectId ?? 'none'}`,
      ctx: { studio: renderStudio },
    });
  }, [showExportInvite, routeCtx.suppressed, routeCtx.page, routeCtx.scene, projectId, renderStudio]);
  const lastRenderDurationMs = sortedJobs
    .find((j) => j.status === "complete" && j.durationMs !== undefined)?.durationMs;

  return (
    <div className={mvp ? "flex min-h-0 flex-col" : "flex flex-col h-full"}>
      <div className={`px-3 pb-3 border-b border-border shrink-0 ${mvp ? "pt-1" : "pt-3"}`}>
        <FormatExportButton
          emptyComposition={emptyComposition}
          canBrowserExport={canBrowserExport}
          onStartRender={onStartRender}
          isRendering={isRendering}
          separateExport={!isRendering && jobs.some(job => job.status === "unknown")}
          compositionDimensions={compositionDimensions}
          lastRenderDurationMs={lastRenderDurationMs}
          ffmpeg={ffmpeg}
          ffmpegChecking={ffmpegChecking}
          onRecheckFfmpeg={onRecheckFfmpeg}
        />
      </div>

      {actionError && (retryAt ? (
        <Alert variant="warning" role="alert" closable onClose={onDismissActionError} closeLabel={t("Dismiss error")}>
          {t(actionError, { time: new Date(retryAt).toLocaleTimeString() })}
        </Alert>
      ) : <ErrorNotice key={actionError} message={actionError} context="export"
        action={onRecheck ? { label: "Recheck", run: onRecheck, busy: checking } : undefined}
        onDismiss={onDismissActionError} />)}

      {/* Job list */}
      {/* MVP history fits its content up to the count header and about 3.5 standard rows. */}
      <div ref={listRef} className={mvp ? "min-h-0 max-h-[259px] overflow-y-auto" : "flex-1 overflow-y-auto"}>
        {loadError && jobs.length === 0 ? (
          <ErrorNotice key={loadError} message={loadError}
            action={onRetryLoad ? { label: 'Retry', run: onRetryLoad } : undefined} />
        ) : jobs.length === 0 ? (
          <div className={`flex flex-col items-center justify-center px-4 gap-2 ${mvp ? "py-6" : "h-full"}`}>
            <RiFilmLine size={24} className="text-text-5" />
            <p className="text-step-10 text-text-5 text-center">{t("No renders yet")}</p>
          </div>
        ) : (
          <div>
            {completedCount > 0 && (
              <div className="flex items-center justify-between px-3 py-1.5">
                <span className="text-step-10 text-text-4">
                  {mvp ? `${t("Export")} ${jobs.length}` : t("{count} renders", { count: jobs.length })}
                </span>
                {/* "Hide", not "Clear": files stay on disk (delete is per-row
                    and confirmed); hidden rows don't resurrect on reload. */}
                {!mvp && <Tooltip label={t("Hide finished renders from this list (files stay on disk)")}>
                  <Button size="xs" variant="ghost" onClick={onClearCompleted}>
                    {t("Hide finished")}</Button>
                </Tooltip>}
              </div>
            )}
            {showExportInvite && (
              <div
                data-testid="export-invite-teammates-banner"
                className="mx-3 mb-2 flex items-center gap-2.5 rounded-lg border border-border bg-bg-2 px-2.5 py-2 text-step-11 text-text-2"
              >
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <RiUserAddLine size={14} className="shrink-0 text-text-3" />
                  <span className="truncate">
                    {t('Sharing with teammates? Invite them to collaborate')}
                  </span>
                </span>
                <Tooltip label={t('Invite teammates', undefined, 'publish popover')} side="top">
                  <Button
                    size="xs"
                    variant="plain"
                    className="om-collab-invite-btn"
                    aria-label={t('Invite teammates', undefined, 'publish popover')}
                    onClick={() => {
                      openTeamInvitePage(account, {
                        page: routeCtx.page,
                        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
                        area: 'render_queue',
                        optionValue: 'invite_teammates_export',
                        source: 'render_queue',
                        workId: projectId,
                        ctx: { studio: renderStudio },
                      });
                    }}
                  >
                    <RiUserAddLine size={13} />
                    <span>{t('Invite')}</span>
                  </Button>
                </Tooltip>
                <Button
                  size="xs" className="ml-auto size-ctl-sm shrink-0"
                  variant="ghost"
                  aria-label={t('Close')}
                  icon={<RiCloseLine size={13} />}
                  onClick={() => {
                    trackV2ElementClicked(
                      {
                        page: routeCtx.page,
                        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
                        area: 'render_queue',
                        element: 'dismiss',
                        option_value: 'invite_teammates_export',
                        ...(projectId ? { work_id: projectId } : {}),
                      },
                      { studio: renderStudio },
                    );
                    dismissInvitePrompt(TEAM_INVITE_COOLDOWN_KEYS.exportBanner, 14);
                    setInviteDismissed(true);
                  }}
                />
              </div>
            )}
            {sortedJobs.map((job) => (
              <RenderQueueItem
                key={job.id}
                job={job}
                projectId={projectId}
                onDelete={() => onDelete(job.id)}
                onCancel={() => onCancel?.(job.id)}
                onRecheck={onRecheck ? () => onRecheck(job.id) : undefined}
                checking={checking}
                onClose={onClose}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
});
