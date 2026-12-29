import { useI18n } from "@/lib/i18n-context";
import { CanvasPill } from "./CanvasPill";
import { CloseButton } from "./CloseButton";
import styles from "./ShareModeHint.module.css";

/**
 * Board C1 nudge pill, shown while comment mode is active and nothing is
 * selected yet. Purely presentational: the caller owns commentMode/selection
 * state, and dismissing this only hides the pill for the caller's current
 * comment-mode entry, not any selection/authentication behavior.
 */
export function ShareModeHint({ onDismiss }: { onDismiss: () => void }) {
  const { t } = useI18n();
  return (
    <CanvasPill className={styles.hint} data-share-mode-hint="">
      {t("share.comment.selectHint")}
      <CloseButton
        onClick={onDismiss}
        ariaLabel={t("share.page.dismiss")}
        width={22}
        height={22}
        color="#929292"
        fontSize={11}
      />
    </CanvasPill>
  );
}
