import { Button } from "open-design-ui/button";
import { Slider } from "open-design-ui/slider";
import { useMvpEditor } from "../../motion/StudioHost";
import { RiVolumeDownLine, RiVolumeMuteLine, RiVolumeUpLine } from "open-design-ui/icons";
import { useI18n } from "../../i18n/I18n";
import { memo, useRef, useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { trackStudioEvent } from "../../utils/studioTelemetry";

interface VolumeControlProps {
  audioMuted: boolean;
  audioVolume: number;
  disabled: boolean;
  setAudioMuted: (muted: boolean) => void;
  setAudioVolume: (volume: number) => void;
}

interface SliderGestureSnapshot {
  audioMuted: boolean;
  audioVolume: number;
  previewed: boolean;
  mutedChanged: boolean;
  aborting: boolean;
  restored: boolean;
}

function VolumeIcon({ muted, volume }: { muted: boolean; volume: number }) {
  const mvp = useMvpEditor();
  const silent = muted || volume === 0;
  return (
    silent ? <RiVolumeMuteLine size={16} /> : mvp || volume >= 0.5 ? <RiVolumeUpLine size={16} /> : <RiVolumeDownLine size={16} />
  );
}

export const VolumeControl = memo(function VolumeControl({
  audioMuted,
  audioVolume,
  disabled,
  setAudioMuted,
  setAudioVolume,
}: VolumeControlProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const lastPreviewRef = useRef<number | null>(null);
  const gestureRef = useRef<SliderGestureSnapshot | null>(null);
  // Show effective output while retaining the saved level for unmute.
  const percentage = audioMuted ? 0 : Math.round(audioVolume * 100);
  const silent = audioMuted || audioVolume === 0;
  const muteLabel = t(silent ? "Unmute audio" : "Mute audio");
  const applyVolume = (next: number) => {
    const volume = next / 100;
    setAudioVolume(volume);
    if (audioMuted && volume > 0) {
      if (gestureRef.current) gestureRef.current.mutedChanged = true;
      setAudioMuted(false);
    }
  };
  const restoreAbortedGesture = (gesture: SliderGestureSnapshot) => {
    lastPreviewRef.current = null;
    if (gesture.restored) return;
    gesture.restored = true;
    if (!gesture.previewed) return;
    if (gesture.mutedChanged || audioMuted !== gesture.audioMuted) {
      setAudioMuted(gesture.audioMuted);
    }
    setAudioVolume(gesture.audioVolume);
  };
  const finishAbortEvent = () => {
    const gesture = gestureRef.current;
    if (!gesture?.aborting) return;
    if (gesture.restored) {
      gestureRef.current = null;
    } else {
      gesture.aborting = false;
    }
  };

  return <Popover.Root open={open} onOpenChange={(next, details) => {
    // Clicking toggles mute; hover and keyboard focus expose the volume slider.
    if (details.reason === "trigger-press") { details.cancel(); return; }
    if (!next) {
      lastPreviewRef.current = null;
      gestureRef.current = null;
    }
    setOpen(next);
  }}>
    <Popover.Trigger openOnHover delay={150} closeDelay={250}
      onFocus={() => setOpen(true)}
      onClick={() => {
        trackStudioEvent("playback", { action: "mute_toggle", muted: !silent });
        if (silent && audioVolume === 0) setAudioVolume(1);
        setAudioMuted(!silent);
      }}
      data-studio-control="mute" disabled={disabled} aria-pressed={silent}
      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors disabled:pointer-events-none disabled:opacity-30 ${
        silent ? "text-accent-ink" : "text-neutral-500 hover:text-neutral-200"
      }`}
      render={<Button variant="plain" aria-label={muteLabel}><VolumeIcon muted={audioMuted} volume={audioVolume} /></Button>}
    />
    <Popover.Portal container={typeof document !== "undefined" ? document.fullscreenElement as HTMLElement ?? undefined : undefined}>
      <Popover.Positioner side="top" align="center" sideOffset={6} collisionPadding={8} className="z-150">
        <Popover.Popup initialFocus={false} finalFocus={false} aria-label={t("Preview volume")}
          className="hf-floating-motion flex items-center gap-2 rounded-lg bg-surface px-3 py-2 text-text-1 shadow-menu outline-none">
          <div
            className="contents"
            onPointerDownCapture={(event) => {
              if (disabled) return;
              if (!(event.target instanceof Element) || !event.target.closest("[data-slider-control]")) return;
              // Secondary-button presses (e.g. right-click abort) must not overwrite
              // the slider's drag-start snapshot before contextmenu runs.
              if (event.button !== 0) {
                event.stopPropagation();
                return;
              }
              if (!gestureRef.current || !gestureRef.current.previewed) {
                gestureRef.current = {
                  audioMuted,
                  audioVolume,
                  previewed: false,
                  mutedChanged: false,
                  aborting: false,
                  restored: false,
                };
              }
            }}
            onKeyDownCapture={(event) => {
              if (event.key === "Escape" && gestureRef.current) {
                gestureRef.current.aborting = true;
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") finishAbortEvent();
            }}
            onContextMenuCapture={() => {
              if (gestureRef.current) gestureRef.current.aborting = true;
            }}
            onContextMenu={finishAbortEvent}
          >
            <Slider
              label={t("Preview volume")}
              min={0}
              max={100}
              step={1}
              value={percentage}
              disabled={disabled}
              onPreview={(next) => {
                const gesture = gestureRef.current;
                if (gesture?.aborting) {
                  restoreAbortedGesture(gesture);
                  return;
                }
                if (gesture) gesture.previewed = true;
                lastPreviewRef.current = next;
                applyVolume(next);
              }}
              onCommit={(next) => {
                const gesture = gestureRef.current;
                if (gesture?.aborting) {
                  restoreAbortedGesture(gesture);
                  return;
                }
                const duplicate = lastPreviewRef.current === next;
                lastPreviewRef.current = null;
                gestureRef.current = null;
                if (!duplicate) applyVolume(next);
              }}
              onTrack={() => {
                lastPreviewRef.current = null;
                gestureRef.current = null;
              }}
              className="w-24 data-disabled:cursor-not-allowed data-disabled:opacity-30"
            />
          </div>
          <span className="min-w-8 text-right font-mono text-step-11 tabular-nums">{percentage}%</span>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
});
