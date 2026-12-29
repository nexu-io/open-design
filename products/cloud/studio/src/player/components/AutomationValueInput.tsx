import { Input } from "open-design-ui/input";
import { useI18n } from "../../i18n/I18n";
/**
 * Typing an exact value into a breakpoint.
 *
 * Dragging is how an envelope is shaped, but it cannot land on a number: -6.0 dB
 * is not a pixel you can find. This is the lane's keyboard route to one value,
 * kept in its own file so the lane component stays about the pointer.
 */

export interface AutomationValueInputProps {
  text: string;
  /** Left edge in the lane's own coordinates. */
  leftPx: number;
  label: string;
  onChange(text: string): void;
  /** Enter or blur: apply what was typed. */
  onCommit(): void;
  /** Escape: leave the point where it was. */
  onCancel(): void;
}

export function AutomationValueInput({
  text,
  leftPx,
  label,
  onChange,
  onCommit,
  onCancel,
}: AutomationValueInputProps) {
  const { t } = useI18n();
  return (
    <Input
      size="mini"
      // pointer-events-auto: the lane band around it takes none, so that clips
      // sharing the row do not cover each other's envelopes (see the lane).
      className="pointer-events-auto absolute top-px z-4 h-auto w-11 rounded-xs border-panel-border-input bg-panel-bg-2 ring-0 focus-within:ring-0"
      inputClassName="hf-automation-value px-1 font-mono text-step-9 text-panel-text-1"
      style={{ left: leftPx }}
      // The lane is a pointer surface, and the timeline above it owns single-key
      // shortcuts. Without stopping both, a press lands on the lane instead of
      // the field and a typed "5" scrubs the transport.
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") onCommit();
        if (e.key === "Escape") onCancel();
      }}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onCommit}
      value={text}
      aria-label={t("{label} value", { label: label })}
      autoFocus
    />
  );
}
