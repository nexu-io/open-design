import { Checkbox } from "open-design-ui/checkbox";
import { Button } from "open-design-ui/button";
import { InputNumber } from "open-design-ui/input-number";
import { useI18n } from "../../i18n/I18n";
import { trackPreviewFeatureUsed } from "../../utils/previewFeatureUsage";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  RiFocusMode,
  RiGridFill,
  RiGridLine,
  RiRouteFill,
  RiRouteLine,
  RiRulerFill,
  RiRulerLine,
} from "open-design-ui/icons";
import { MagnetIcon } from "../../../../packages/design-system/react/MagnetIcon";
import { usePlayerStore } from "../../player/store/playerStore";
import { usePreviewOverlayContext } from "./PreviewOverlayProvider";
import { ownsPlainKeys } from "../../utils/typingTarget";
import { keyHint, matchesKey, useStudioKeys } from "../../player/components/studioShortcuts";

// fallow-ignore-next-line complexity
export const SnapToolbar = memo(function SnapToolbar() {
  const { t } = useI18n();
  const keys = useStudioKeys();
  const [gridPopoverOpen, setGridPopoverOpen] = useState(false);
  const { state, actions } = usePreviewOverlayContext();
  const { snapPrefs: prefs, rulerVisible, safeMarginsVisible } = state;
  // Motion-path "set destination" toggle — shown only when the selected element
  // can take a path; arms a single canvas click to place it (MotionPathOverlay).
  const motionPathCreateAvailable = usePlayerStore((s) => s.motionPathCreateAvailable);
  const motionPathArmed = usePlayerStore((s) => s.motionPathArmed);
  const setMotionPathArmed = usePlayerStore((s) => s.setMotionPathArmed);
  const popoverRef = useRef<HTMLDivElement>(null);
  const gridButtonRef = useRef<HTMLButtonElement>(null);
  const gridSpacingAtFocus = useRef<number | null>(null);
  const currentGridSpacing = useRef(prefs.gridSpacing);
  currentGridSpacing.current = prefs.gridSpacing;
  const settleGridSpacing = useCallback(() => {
    const previous = gridSpacingAtFocus.current;
    gridSpacingAtFocus.current = null;
    if (previous !== null && previous !== currentGridSpacing.current)
      trackPreviewFeatureUsed("grid_spacing", "field");
  }, []);
  useEffect(() => settleGridSpacing, [settleGridSpacing]);

  const updatePrefs = useCallback(
    (patch: Partial<typeof prefs>) => {
      actions.setSnapPrefs(patch);
    },
    [actions],
  );

  const toggleSnap = useCallback(() => {
    updatePrefs({ snapEnabled: !prefs.snapEnabled });
    trackPreviewFeatureUsed("snapping", "button");
  }, [prefs.snapEnabled, updatePrefs]);

  const toggleGrid = useCallback(() => {
    updatePrefs({ gridVisible: !prefs.gridVisible });
    trackPreviewFeatureUsed("grid", "button");
  }, [prefs.gridVisible, updatePrefs]);

  useEffect(() => {
    // fallow-ignore-next-line complexity
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (ownsPlainKeys(e.target)) return;
      if (e.target instanceof HTMLIFrameElement) return;
      if (matchesKey(e, "snap")) {
        e.preventDefault();
        updatePrefs({ snapEnabled: !prefs.snapEnabled });
        if (!e.repeat) trackPreviewFeatureUsed("snapping", "keyboard");
      }
      if (matchesKey(e, "grid")) {
        e.preventDefault();
        updatePrefs({ gridVisible: !prefs.gridVisible });
        if (!e.repeat) trackPreviewFeatureUsed("grid", "keyboard");
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [prefs.gridVisible, prefs.snapEnabled, updatePrefs]);

  useEffect(() => {
    if (!gridPopoverOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (popoverRef.current?.contains(target) || gridButtonRef.current?.contains(target)) return;
      settleGridSpacing();
      setGridPopoverOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [gridPopoverOpen, settleGridSpacing]);

  return (
    <div
      className="pointer-events-auto absolute top-2 right-2 z-50 flex items-center gap-1"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {motionPathCreateAvailable && (
        <Button variant="plain"
          type="button"
          className={`rounded-md p-1.5 transition-colors active:scale-[0.95] ${
            motionPathArmed
              ? "bg-studio-accent/20 text-accent-ink"
              : "bg-black/40 text-white/60 hover:bg-black/60 hover:text-white/80"
          }`}
          onClick={() => setMotionPathArmed(!motionPathArmed)}
          title={
            motionPathArmed ? t("Click the canvas to set the destination") : t("Set motion destination")
          }
          aria-label={t("Set motion destination")}
        >
          {motionPathArmed ? <RiRouteFill size={16} /> : <RiRouteLine size={16} />}
        </Button>
      )}
      {(
        [
          ["rulerVisible", "Ruler", RiRulerLine, RiRulerFill],
          ["safeMarginsVisible", "Safe margins", RiFocusMode, RiFocusMode],
        ] as const
      ).map(([key, label, LineIcon, FillIcon]) => {
        const visible = key === "rulerVisible" ? rulerVisible : safeMarginsVisible;
        const toggle = key === "rulerVisible" ? actions.toggleRulers : actions.toggleSafeMargins;
        const Icon = visible ? FillIcon : LineIcon;
        return (
          <Button variant="plain"
            key={key}
            type="button"
            className={`rounded-md p-1.5 transition-colors active:scale-[0.95] ${
              visible
                ? "bg-studio-accent/20 text-accent-ink"
                : "bg-black/40 text-white/60 hover:bg-black/60 hover:text-white/80"
            }`}
            onClick={() => {
              toggle();
              trackPreviewFeatureUsed(key === "rulerVisible" ? "ruler" : "safe_margins", "button");
            }}
            title={t("{label} {state}", { label: t(label), state: t(visible ? "on" : "off") })}
            aria-label={t("Toggle {value0}", { value0: t(label.toLowerCase()) })}
            aria-pressed={visible}
          >
            <Icon size={16} />
          </Button>
        );
      })}
      <Button variant="plain"
        type="button"
        className={`rounded-md p-1.5 transition-colors active:scale-[0.95] ${
          prefs.snapEnabled
            ? "bg-studio-accent/20 text-accent-ink"
            : "bg-black/40 text-white/60 hover:bg-black/60 hover:text-white/80"
        }`}
        onClick={toggleSnap}
        title={
          prefs.snapEnabled
            ? t("Snap enabled ({value0})", { value0: keyHint("snap", keys) })
            : t("Snap disabled ({value0})", { value0: keyHint("snap", keys) })
        }
        aria-label={t("Toggle snap")}
      >
        <MagnetIcon size={16} weight={prefs.snapEnabled ? "fill" : "regular"} />
      </Button>

      <div className="relative">
        <Button variant="plain"
          ref={gridButtonRef}
          type="button"
          className={`rounded-md p-1.5 transition-colors active:scale-[0.95] ${
            prefs.gridVisible
              ? "bg-studio-accent/20 text-accent-ink"
              : "bg-black/40 text-white/60 hover:bg-black/60 hover:text-white/80"
          }`}
          onClick={toggleGrid}
          onContextMenu={(e) => {
            e.preventDefault();
            if (gridPopoverOpen) settleGridSpacing();
            setGridPopoverOpen((v) => !v);
          }}
          title={
            prefs.gridVisible
              ? t("Grid visible ({value0}). Right-click for spacing options", { value0: keyHint("grid", keys) })
              : t("Grid hidden ({value0}). Right-click for spacing options", { value0: keyHint("grid", keys) })
          }
          aria-label={t("Toggle grid")}
        >
          {prefs.gridVisible ? <RiGridFill size={16} /> : <RiGridLine size={16} />}
        </Button>
        <Button variant="plain"
          type="button"
          className="absolute -right-0.5 -bottom-0.5 rounded-sm p-0.5 text-white/50 hover:text-white/90 bg-black/50"
          onClick={() => {
            if (gridPopoverOpen) settleGridSpacing();
            setGridPopoverOpen((v) => !v);
          }}
          title={t("Grid options")}
          aria-label={t("Grid options")}
          aria-expanded={gridPopoverOpen}
        >
          <svg width="7" height="7" viewBox="0 0 8 8" fill="currentColor" aria-hidden="true">
            <path d="M1 2.5l3 3 3-3z" />
          </svg>
        </Button>

        {gridPopoverOpen && (
          <div
            ref={popoverRef}
            className="motion-floating-panel absolute right-0 top-full mt-1 min-w-[180px] rounded-lg border border-border bg-raised p-3 text-text-0 shadow-xl"
          >
            <label className="mb-2 flex items-center justify-between gap-2 text-xs">
              <span>{t("Grid spacing")}</span>
              <InputNumber
                controls={false}
                size="mini"
                min={10}
                max={500}
                step={10}
                value={prefs.gridSpacing}
                aria-label={t("Grid spacing")}
                onFocus={() => {
                  gridSpacingAtFocus.current = prefs.gridSpacing;
                }}
                onBlur={settleGridSpacing}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                onValueChange={(val) => {
                  if (
                    val !== null &&
                    Number.isFinite(val) &&
                    val >= 10 &&
                    val <= 500 &&
                    val !== prefs.gridSpacing
                  ) {
                    updatePrefs({ gridSpacing: Math.round(val) });
                  }
                }}
                className="w-16 *:data-[slot=input-number-group]:h-auto *:data-[slot=input-number-group]:rounded-sm *:data-[slot=input-number-group]:border-border *:data-[slot=input-number-group]:bg-bg-0 *:data-[slot=input-number-group]:px-1.5 *:data-[slot=input-number-group]:py-0.5 *:data-[slot=input-number-group]:ring-0 *:data-[slot=input-number-group]:focus-within:border-studio-accent"
                inputClassName="text-right text-xs text-text-0 tabular-nums"
              />
            </label>
            <Checkbox
              checked={prefs.snapToGrid}
              onChange={() => {
                updatePrefs({ snapToGrid: !prefs.snapToGrid });
                trackPreviewFeatureUsed("snap_to_grid", "button");
              }}
              className="text-xs text-text-0"
            >
              <span>{t("Snap to grid")}</span>
            </Checkbox>
          </div>
        )}
      </div>
    </div>
  );
});
