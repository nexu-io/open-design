import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n-context";
import { CanvasPill } from "./CanvasPill";
import styles from "./ShareUpdatePill.module.css";

export type ShareUpdatePhase = "available" | "loading" | "success" | "error";

export function ShareUpdatePill({
  phase,
  onRefresh,
}: { phase: ShareUpdatePhase; onRefresh: () => void }) {
  const { t } = useI18n();
  if (phase === "success")
    return (
      <CanvasPill
        className={styles.pill}
        data-share-update-pill="success"
        aria-live="polite"
        aria-atomic="true"
      >
        {t("share.update.refreshSuccess")}
      </CanvasPill>
    );
  // Board V6/V6-LOADING/V6-ERR: the label stays put ("文件或评论有更新" /
  // "刷新失败，请重试") and only the action slot changes — a disabled "刷新
  // 中…" status while loading, otherwise a clickable "刷新"/"重试" button.
  return (
    <CanvasPill
      className={styles.pill}
      data-share-update-pill={phase}
      aria-live="polite"
    >
      <span role={phase === "error" ? "alert" : undefined}>
        {phase === "error"
          ? t("share.update.refreshFailed")
          : t("share.update.deployed")}
      </span>
      <Button
        type="button"
        variant="text-link"
        className={styles.action}
        disabled={phase === "loading"}
        onClick={onRefresh}
      >
        {phase === "loading"
          ? t("share.update.refreshing")
          : phase === "error"
            ? t("share.update.retry")
            : t("share.update.viewLatest")}
      </Button>
    </CanvasPill>
  );
}
