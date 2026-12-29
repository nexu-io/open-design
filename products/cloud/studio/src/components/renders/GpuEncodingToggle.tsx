import { Checkbox } from "open-design-ui/checkbox";
import { useI18n } from "../../i18n/I18n";
export function GpuEncodingToggle({
  format,
  checked,
  disabled,
  onToggle,
}: {
  format: "mp4" | "webm" | "mov" | "gif";
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const { t } = useI18n();
  // GPU encoders exist for H.264/H.265 only, so only MP4 can use one.
  if (format !== "mp4") return null;
  return (
    <Checkbox
      checked={checked}
      disabled={disabled}
      onChange={onToggle}
      className="text-step-10 text-text-4"
    >
      <span>{t("Use GPU encoding")}</span>
    </Checkbox>
  );
}
