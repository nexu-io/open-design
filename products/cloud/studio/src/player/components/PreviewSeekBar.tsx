import { Slider } from "open-design-ui/slider";
import { useI18n } from "../../i18n/I18n";
import { trackStudioClick } from "../../motion/editorTracking";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { formatTime } from "../lib/time";
import { liveTime, usePlayerStore } from "../store/playerStore";

export const PreviewSeekBar = memo(function PreviewSeekBar({
  duration,
  disabled,
  onSeek,
}: {
  duration: number;
  disabled: boolean;
  onSeek: (time: number) => void;
}) {
  const { t } = useI18n();
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const hostRef = useRef<HTMLDivElement>(null);
  const lastSeekRef = useRef<number | null>(null);
  const pointerActiveRef = useRef(false);
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const lastReactSyncRef = useRef(Date.now());
  const clampTime = useCallback(
    (time: number) =>
      Number.isFinite(duration) && duration > 0 && Number.isFinite(time)
        ? Math.max(0, Math.min(duration, time))
        : 0,
    [duration],
  );
  const liveTimeRef = useRef(clampTime(usePlayerStore.getState().currentTime));
  const [sliderValue, setSliderValue] = useState(() =>
    clampTime(usePlayerStore.getState().currentTime),
  );

  const writeAriaValueText = useCallback(
    (clamped: number) => {
      const input = hostRef.current?.querySelector<HTMLInputElement>('input[type="range"]');
      if (!input) return;
      const text = t("{value0} of {value1}", {
        value0: formatTime(clamped),
        value1: formatTime(duration),
      });
      if (input.getAttribute("aria-valuetext") !== text) {
        input.setAttribute("aria-valuetext", text);
      }
    },
    [duration, t],
  );

  const syncDomTime = useCallback(
    (time: number, allowReactSync = true) => {
      const host = hostRef.current;
      if (!host || host.querySelector("[data-dragging]")) return;
      const clamped = clampTime(time);
      liveTimeRef.current = clamped;
      const input = host.querySelector<HTMLInputElement>('input[type="range"]');
      if (input) {
        input.value = String(clamped);
        input.setAttribute("aria-valuenow", String(clamped));
      }
      writeAriaValueText(clamped);
      const progress = duration > 0 ? (clamped / duration) * 100 : 0;
      const indicator = host.querySelector<HTMLElement>(
        "[data-slider-control] > div > div:first-child",
      );
      if (indicator) indicator.style.width = `${progress}%`;
      const thumb = host.querySelector<HTMLElement>(
        "[data-slider-control] > div > div:last-child",
      );
      if (thumb) thumb.style.insetInlineStart = `${progress}%`;
      if (allowReactSync) {
        const now = Date.now();
        if (!isPlayingRef.current || now - lastReactSyncRef.current >= 200) {
          lastReactSyncRef.current = now;
          setSliderValue(clamped);
        }
      }
    },
    [clampTime, duration, writeAriaValueText],
  );

  useEffect(() => {
    const current = clampTime(usePlayerStore.getState().currentTime);
    lastReactSyncRef.current = Date.now();
    setSliderValue(current);
    syncDomTime(current, false);
    const unsubscribe = liveTime.subscribe((time) => syncDomTime(time, true));
    return () => {
      unsubscribe();
    };
  }, [clampTime, duration, isPlaying, syncDomTime]);

  const effectiveDuration = duration > 0 ? duration : 1;
  const isDisabled = disabled || duration <= 0;

  return (
    <div className="mt-1 flex h-7 items-center px-3">
      <div
        ref={hostRef}
        data-studio-control="seek-preview"
        className="w-full"
        onPointerDown={(event) => {
          if (!isDisabled && event.button === 0) pointerActiveRef.current = true;
        }}
        onPointerUp={() => {
          queueMicrotask(() => {
            pointerActiveRef.current = false;
          });
        }}
        onPointerCancel={() => {
          pointerActiveRef.current = false;
        }}
        onContextMenu={() => {
          pointerActiveRef.current = false;
        }}
        onKeyDownCapture={() => {
          pointerActiveRef.current = false;
        }}
        onFocus={() => {
          setSliderValue(clampTime(liveTimeRef.current));
        }}
      >
        <Slider
          label={t("Seek preview")}
          min={0}
          max={effectiveDuration}
          step={0.01}
          value={sliderValue}
          disabled={isDisabled}
          onPreview={(next) => {
            lastSeekRef.current = next;
            liveTimeRef.current = next;
            setSliderValue(next);
            writeAriaValueText(next);
            onSeek(next);
          }}
          onCommit={(next) => {
            const duplicate = lastSeekRef.current === next;
            lastSeekRef.current = null;
            liveTimeRef.current = next;
            setSliderValue(next);
            writeAriaValueText(next);
            if (!duplicate) onSeek(next);
            // One seek per press on the bar, not one per position it passes through.
            if (pointerActiveRef.current) {
              pointerActiveRef.current = false;
              trackStudioClick("preview", "seek", undefined, "pointer");
            }
          }}
          className="w-full data-disabled:cursor-default data-disabled:opacity-30"
        />
      </div>
    </div>
  );
});
