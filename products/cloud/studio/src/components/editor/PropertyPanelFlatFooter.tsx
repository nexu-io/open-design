import { Button } from "open-design-ui/button";
import { useMvpEditor } from "../../motion/StudioHost";
import { getSuperAgentMotionEmbedConfig } from "../../motion/superAgentMotionBridge";
import { useI18n } from "../../i18n/I18n";
import { useTrackDesignInput } from "../../contexts/DesignPanelInputContext";
import { keyHint, useStudioKeys } from "../../player/components/studioShortcuts";
import { clickMethod, trackStudioClick } from "../../motion/editorTracking";
import { useStudioShellContextOptional } from "../../contexts/StudioContext";
import { RiCheckboxBlankCircleFill, RiSparklingLine, RiStopFill } from "open-design-ui/icons";

export function PropertyPanelFlatFooter({
  onAskAgent,
  recordingState,
  recordingDuration,
  onToggleRecording,
}: {
  onAskAgent?: () => void;
  recordingState?: "idle" | "recording" | "preview";
  recordingDuration?: number;
  onToggleRecording?: () => void;
}) {
  const { t } = useI18n();
  const mvp = useMvpEditor();
  const projectId = useStudioShellContextOptional()?.projectId;
  const track = useTrackDesignInput();
  const recording = recordingState === "recording";
  const recordKey = keyHint("record", useStudioKeys());
  const recordTitle = recording
    ? t("Stop recording {value0}s", { value0: (recordingDuration ?? 0).toFixed(1) })
    : t("Record gesture ({recordKey})", { recordKey: recordKey });

  const embeddedInSuperAgent = Boolean(getSuperAgentMotionEmbedConfig());
  if (mvp && !embeddedInSuperAgent) return null;

  return (
    // No border-t here: every possible element immediately above this footer
    // in the new fixed-headers + scrollable-open-section layout (a collapsed
    // FlatGroupHeader, or the open group's scrollable body wrapper) already
    // draws its own border-b in normal document flow — nothing here is
    // `position: sticky` anymore, so there's no rounding seam to seal (see
    // p11-scrollable-open-section-report.md).
    <div className="flex items-center justify-between bg-panel-bg px-4 py-[11px]">
      <Button variant="plain"
        type="button"
        data-flat-footer-ask="true"
        onClick={(event) => {
          track("button", "Ask agent");
          trackStudioClick("properties", "ask_agent_element", projectId, clickMethod(event));
          onAskAgent?.();
        }}
        disabled={!onAskAgent}
        className="flex items-center gap-[7px] text-[11px] font-medium text-panel-text-2 disabled:cursor-not-allowed"
      >
        <RiSparklingLine size={14} className="text-accent-ink" />
        {t("Ask agent about this element")}</Button>
      {!mvp && onToggleRecording && (
        <Button variant="plain"
          type="button"
          data-flat-footer-record="true"
          aria-label={recordTitle}
          title={recordTitle}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            track("button", "Gesture recording");
            onToggleRecording();
          }}
          className={recording ? "text-danger-ink animate-pulse" : "text-danger-ink"}
        >
          {recording ? <RiStopFill size={14} /> : <RiCheckboxBlankCircleFill size={14} />}
        </Button>
      )}
    </div>
  );
}
