/**
 * NumberField: the inspector's metric control backed by `open-design-ui/input-number`.
 * Commits only on blur, Enter, or a settled step (KTD11), never per keystroke.
 * The unit is rendered via `suffix` beside the input; unparseable text shows an error
 * boundary (`aria-invalid="true"`) and commits nothing.
 */

import { InputNumber } from "open-design-ui/input-number";
import type { PreviewState } from "open-design-ui/button";
import { useEffect, useRef, useState } from "react";
import { cn } from "./cn";
import { fieldBase, fieldText } from "./Input";

export interface NumberFieldProps {
  /** Accessible name. The inspector's row label is the usual one. */
  label: string;
  /** The committed value. */
  value: number;
  /** Called when a commit boundary produces a value different from `value`. */
  onCommit: (next: number) => void;
  /** Called once per committed change, for design-input telemetry. */
  onTrack?: () => void;
  /** Rendered beside the number: "px", "%", "deg". Never part of the text. */
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  className?: string;
  "data-preview-state"?: PreviewState;
}

/** Count fractional decimal places so `InputNumber`'s `precision = 0` default never truncates decimals. */
function decimalPlaces(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const [mantissa, exponent = "0"] = String(value).split("e");
  return Math.max(0, (mantissa.split(".")[1]?.length ?? 0) - Number(exponent));
}

function clampToBounds(value: number, min?: number, max?: number): number {
  let next = value;
  if (min !== undefined && Number.isFinite(min)) next = Math.max(min, next);
  if (max !== undefined && Number.isFinite(max)) next = Math.min(max, next);
  return next;
}

const innerGroupReset = cn(
  "*:data-[slot=input-number-group]:h-full",
  "*:data-[slot=input-number-group]:w-full",
  "*:data-[slot=input-number-group]:rounded-none",
  "*:data-[slot=input-number-group]:border-0",
  "*:data-[slot=input-number-group]:bg-transparent",
  "*:data-[slot=input-number-group]:px-0",
  "*:data-[slot=input-number-group]:ring-0",
  "*:data-[slot=input-number-group]:[font:inherit]",
  "*:data-[slot=input-number-group]:text-inherit",
);

export function NumberField({
  label,
  value,
  onCommit,
  onTrack,
  unit,
  min,
  max,
  step,
  disabled,
  className,
  "data-preview-state": previewState,
}: NumberFieldProps) {
  const [draft, setDraft] = useState<number | null>(value);
  const [invalid, setInvalid] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // What was last handed to `onCommit`, which is not the same as `value`: a
  // blur can fire both Base UI's commit and ours in one turn, before the parent
  // has re-rendered with the new prop, and the second must be a no-op.
  const committedRef = useRef(value);
  // Preserve an active uncommitted draft or invalid state if `value` updates
  // externally while the user is editing (matching `Input`'s `dirtyRef` invariant).
  const dirtyRef = useRef(false);

  useEffect(() => {
    committedRef.current = value;
    if (dirtyRef.current) return;
    setDraft(value);
    setInvalid(false);
  }, [value]);

  const commit = (next: number | null) => {
    if (next === null || !Number.isFinite(next)) {
      setInvalid(true);
      return;
    }
    dirtyRef.current = false;
    setInvalid(false);
    if (next === committedRef.current) return;
    committedRef.current = next;
    onCommit(next);
    onTrack?.();
  };

  /** Enter commits what is on screen, which Base UI has not parsed for us yet. */
  const commitFromText = () => {
    const text = inputRef.current?.value.trim() ?? "";
    if (text === "") {
      commit(null);
      return;
    }
    const parsed = Number(text);
    if (!Number.isFinite(parsed)) {
      commit(null);
      return;
    }
    const clamped = clampToBounds(parsed, min, max);
    setDraft(clamped);
    if (inputRef.current && inputRef.current.value !== String(clamped)) {
      inputRef.current.value = String(clamped);
    }
    commit(clamped);
  };

  // Keep enough fraction digits that `InputNumber`'s `format.maximumFractionDigits`
  // never rounds typed decimals on blur even when `step` is an integer, while
  // omitting `minimumFractionDigits` so whole numbers still render without trailing zeros.
  const precision = Math.max(6, decimalPlaces(value));

  return (
    <InputNumber
      ref={inputRef}
      size="small"
      controls={false}
      status={invalid ? "error" : "default"}
      value={draft}
      min={min}
      max={max}
      step={step}
      precision={precision}
      disabled={disabled}
      aria-label={label}
      aria-invalid={invalid || undefined}
      data-preview-state={previewState}
      className={cn(
        fieldBase,
        "data-[status=error]:border-danger-ink",
        innerGroupReset,
        className,
      )}
      inputClassName={cn(fieldText, "tabular-nums")}
      suffix={
        unit ? (
          <span className="shrink-0 select-none text-step-10 text-text-4" aria-hidden="true">
            {unit}
          </span>
        ) : undefined
      }
      onInput={() => {
        dirtyRef.current = true;
      }}
      onValueChange={(next) => {
        dirtyRef.current = true;
        setDraft(next);
        if (next !== null) setInvalid(false);
      }}
      onValueCommitted={(next) => commit(next)}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        commitFromText();
      }}
      onBlur={() => {
        // Base UI's own blur handler returns without committing when the
        // text does not parse. That is the only case left for us: a valid
        // blur has already arrived through `onValueCommitted`.
        dirtyRef.current = false;
        const text = inputRef.current?.value.trim() ?? "";
        if (text === "" || !Number.isFinite(Number(text))) setInvalid(true);
      }}
    />
  );
}
