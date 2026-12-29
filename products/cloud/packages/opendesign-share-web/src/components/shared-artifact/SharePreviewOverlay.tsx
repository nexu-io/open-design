import { useI18n } from "@/lib/i18n-context";
import type { SharePreviewState } from "@/lib/share-preview-lifecycle";
import { Button } from "open-design-ui/button";
import { ShareCanvasSkeleton } from "./ShareLoading";
import styles from "./SharePreviewOverlay.module.css";

export function SharePreviewOverlay({
  state,
  onRetry,
}: { state: SharePreviewState; onRetry: () => void }) {
  const { t } = useI18n();
  if (state.phase === "ready") return null;
  // V0 stays visually continuous from metadata/binding reads through the
  // first iframe handshake. Keep the blocking layer and lifecycle intact.
  if (state.phase === "loading" && state.mode === "initial")
    return (
      <output
        className={styles.initial}
        data-share-preview={state.phase}
        aria-label={t("share.page.loading")}
        aria-live="polite"
        aria-busy="true"
      >
        <ShareCanvasSkeleton />
      </output>
    );
  const failed = state.phase === "error";
  const message = failed
    ? "share.preview.failed"
    : state.phase === "recovering"
      ? "share.preview.recovering"
      : state.mode === "manual"
        ? "share.preview.refreshing"
        : "share.preview.loading";
  return (
    <div
      className={styles.overlay}
      data-share-preview={state.phase}
      role={failed ? "alert" : "status"}
      aria-live={failed ? "assertive" : "polite"}
      aria-busy={!failed}
    >
      {!failed ? <span className={styles.spinner} aria-hidden="true" /> : null}
      <strong>{t(message)}</strong>
      <p>
        {t(
          failed
            ? state.failure === "timeout"
              ? "share.preview.timeout"
              : "share.preview.retryDescription"
            : state.phase === "recovering"
              ? "share.preview.automaticDescription"
              : "share.preview.loadingDescription",
        )}
      </p>
      {failed ? (
        <Button type="button" variant="plain" onClick={onRetry}>
          {t("share.update.retry")}
        </Button>
      ) : null}
    </div>
  );
}
