import { Button } from "open-design-ui/button";
import { Slider } from "open-design-ui/slider";
import { useI18n } from "../../i18n/I18n";
/**
 * The Tone module: a multi-band EQ as one control surface over several nodes.
 *
 * Each band uses a centre-detent slider around 0 dB (cut left, boost right) on
 * the shared Open Design UI Slider primitive.
 */

import { useCallback, useEffect, useState } from "react";
import {
  audioEqSummary,
  HF_AUDIO_EQ_RANGE_DB,
  type HfAudioEqBand,
} from "@hyperframes/core/audio-fx-eq";
import { FX_FAMILY_TYPE, fxFamilyTint } from "./propertyPanelFxFamily.js";
import { RiCloseLine } from "open-design-ui/icons";

export interface FxEqModuleProps {
  eqId: string;
  bands: HfAudioEqBand[];
  open: boolean;
  disabled?: boolean;
  onToggleOpen(): void;
  /** Dragging: heard immediately, not persisted. */
  onPreview(bandName: string, gain: number): void;
  /** Release: the write that persists. */
  onCommit(bandName: string, gain: number): void;
  onRemove(): void;
}

/** Slider travel as a percentage from the left, with 0 dB at the centre. */
function offsetFor(gain: number): number {
  const clamped = Math.max(-HF_AUDIO_EQ_RANGE_DB, Math.min(HF_AUDIO_EQ_RANGE_DB, gain));
  return 50 + (clamped / (HF_AUDIO_EQ_RANGE_DB * 2)) * 100;
}

const shown = (gain: number): string => {
  const v = Number(gain.toFixed(1));
  return v > 0 ? `+${v}` : String(v);
};

function Fader({
  band,
  disabled,
  onPreview,
  onCommit,
}: {
  band: HfAudioEqBand;
  disabled?: boolean;
  onPreview(gain: number): void;
  onCommit(gain: number): void;
}) {
  /**
   * Held locally for the length of the gesture.
   *
   * The module is driven by the chain, and dragging only PREVIEWS — it does
   * not write — so a purely controlled input re-renders back to the old value
   * on the first move and the slider snaps out from under the pointer. Same
   * split the rack's other controls already make.
   */
  const { t } = useI18n();
  const [pending, setPending] = useState<number | null>(null);
  useEffect(() => {
    setPending(null);
  }, [band.gain]);

  const value = pending ?? band.gain;
  const pct = offsetFor(value);
  const moved = Math.abs(value) >= 0.05;
  const fillLeft = Math.min(50, pct);
  const fillWidth = Math.abs(pct - 50);

  return (
    <div className="hf-fx-eq-band flex min-w-0 items-center gap-2">
      <span className="hf-fx-eq-name w-12 shrink-0 truncate font-mono text-step-9 uppercase tracking-wide text-panel-text-2">
        {t(band.name)}
      </span>
      <div className="relative flex h-6 min-w-0 flex-1 items-center">
        <span className="pointer-events-none absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-panel-border-input" />
        <span className="pointer-events-none absolute left-1/2 top-1/2 h-2.5 w-px -translate-1/2 bg-panel-text-3" />
        <span
          className="pointer-events-none absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-panel-accent"
          style={{ left: `${fillLeft}%`, width: `${fillWidth}%` }}
        />
        <Slider
          className="hf-fx-eq-fader relative z-10 w-full min-w-0 data-disabled:cursor-not-allowed data-disabled:opacity-50"
          label={`${t(band.name)} ${shown(value)} dB`}
          min={-HF_AUDIO_EQ_RANGE_DB}
          max={HF_AUDIO_EQ_RANGE_DB}
          step={0.5}
          value={value}
          disabled={disabled}
          onPreview={(next) => {
            setPending(next);
            onPreview(next);
          }}
          onCommit={(next) => {
            setPending(next);
            onCommit(next);
          }}
        />
      </div>
      <span
        className={`hf-fx-eq-value w-8 shrink-0 text-right font-mono text-step-9 tabular-nums ${
          moved ? "text-accent-ink" : "text-panel-text-2"
        }`}
      >
        {moved ? shown(value) : "0"}
      </span>
    </div>
  );
}

export function FxEqModule({
  eqId,
  bands,
  open,
  disabled,
  onToggleOpen,
  onPreview,
  onCommit,
  onRemove,
}: FxEqModuleProps) {
  const { t } = useI18n();
  const preview = useCallback((name: string, gain: number) => onPreview(name, gain), [onPreview]);
  const commit = useCallback((name: string, gain: number) => onCommit(name, gain), [onCommit]);

  return (
    <div
      className="hf-fx-node hf-fx-eq-module rounded-[4px] border border-l-2 border-panel-border-input"
      data-fx-node="eq"
      data-fx-family="smart"
      // Scroll anchor for a revealed EQ-band automation lane.
      data-fx-eq={eqId}
      // Smart, with the carve and the leveller: three bands the author sets by
      // ear on a control surface, not three filters they configured.
      style={{ borderLeftColor: fxFamilyTint({ type: "eq", fromEq: "eq" }) }}
    >
      <div className="hf-fx-node-head flex items-center gap-1.5 px-1.5 py-1">
        <Button variant="plain"
          type="button"
          className={`hf-fx-node-name flex-1 text-left text-[11px] text-panel-text-0 ${FX_FAMILY_TYPE.smart}`}
          aria-expanded={open}
          onClick={onToggleOpen}
        >
          {t("Tone")}</Button>
        <span className="font-mono text-[9px] text-panel-text-2">{t("{count}-band", { count: bands.length })}</span>
        <Button variant="plain"
          type="button"
          className="hf-fx-remove px-1 text-[11px] text-panel-text-2 hover:text-danger-ink"
          aria-label={t("Remove Tone")}
          disabled={disabled}
          onClick={onRemove}
        >
          <RiCloseLine size={12} />
        </Button>
      </div>

      {open ? (
        <div className="hf-fx-eq-body px-2 pb-2">
          <div className="flex flex-col gap-1">
            {bands.map((band) => (
              <Fader
                key={band.name}
                band={band}
                disabled={disabled}
                onPreview={(g) => preview(band.name, g)}
                onCommit={(g) => commit(band.name, g)}
              />
            ))}
          </div>
          <div className="mt-1 flex justify-between font-mono text-step-9 tracking-wide text-panel-text-2">
            <span>{t("CUT")}</span>
            <span>{t("BOOST")}</span>
          </div>
        </div>
      ) : (
        // Closed, it reads like every other module: a sentence about the sound
        // rather than a list of values.
        <p className="hf-fx-eq-summary px-2 pb-1.5 text-[11px] text-panel-text-2">
          {audioEqSummary(bands)}
        </p>
      )}
    </div>
  );
}
