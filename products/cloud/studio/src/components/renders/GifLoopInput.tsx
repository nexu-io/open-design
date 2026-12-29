import { InputNumber } from "open-design-ui/input-number";
import { useI18n } from "../../i18n/I18n";
export function isInvalidGifLoop(format: string, value: string): boolean {
  return format === "gif" && !isValidGifLoop(value);
}

function isValidGifLoop(value: string): boolean {
  const count = Number(value);
  return value.trim() !== "" && Number.isInteger(count) && count >= 0 && count <= 65535;
}

export function GifLoopInput({
  format,
  value,
  disabled,
  invalid,
  onChange,
}: {
  format: string;
  value: string;
  disabled: boolean;
  invalid: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  if (format !== "gif") return null;
  const trimmed = value.trim();
  const parsed = trimmed === "" ? null : Number(trimmed);
  const numericValue = parsed !== null && Number.isFinite(parsed) ? parsed : null;
  return (
    <label className="flex flex-col gap-1 text-step-10 text-text-4">
      {t("GIF loop count (0 = forever, max 65535)")}{" "}
      <InputNumber
        controls={false}
        size="small"
        status={invalid ? "error" : "default"}
        step={1}
        precision={6}
        value={numericValue}
        disabled={disabled}
        aria-invalid={invalid}
        onChange={(event) => onChange(event.currentTarget.value)}
        onValueChange={(next) => {
          const serialized = next === null ? "" : String(next);
          if (serialized !== value) onChange(serialized);
        }}
        className="*:data-[slot=input-number-group]:h-auto *:data-[slot=input-number-group]:rounded-sm *:data-[slot=input-number-group]:border-border-input *:data-[slot=input-number-group]:bg-input *:data-[slot=input-number-group]:px-2 *:data-[slot=input-number-group]:py-1 *:data-[slot=input-number-group]:ring-0"
        inputClassName="text-text-1"
      />
    </label>
  );
}
