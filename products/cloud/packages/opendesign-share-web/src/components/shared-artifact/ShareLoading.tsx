import { ResponsiveShareShell } from "@/components/shared-artifact/ResponsiveShareShell";
import { useI18n } from "@/lib/i18n-context";
import styles from "./ShareLoading.module.css";
import { CommentIcon } from "./icons";

/** Presentation only: never publishes snapshot content or starts reads. */
export function ShareCommentsLoading() {
  const { t } = useI18n();
  return (
    <div
      className={styles.comments}
      data-share-loading="comments"
      aria-busy="true"
      aria-label={t("share.page.loading")}
    >
      <div
        className={styles.commentCard}
        data-share-skeleton=""
        aria-hidden="true"
      />
      <div
        className={styles.commentCard}
        data-share-skeleton=""
        aria-hidden="true"
      />
    </div>
  );
}

/**
 * Viewer V0 canvas skeleton: short title bar, mid bar, thin long bar and a
 * large content block on the canvas grey. Shared by the whole-page loading
 * state and ArtifactFrame's pre-load overlay (OPEND-3542), so both match.
 */
export function ShareCanvasSkeleton() {
  return (
    <div
      className={styles.canvas}
      data-share-loading-canvas=""
      aria-hidden="true"
    >
      <div className={styles.bar} data-share-skeleton="" />
      <div className={styles.bar} data-share-skeleton="" />
      <div className={styles.bar} data-share-skeleton="" />
      <div className={styles.bar} data-share-skeleton="" />
    </div>
  );
}

export function ShareLoading() {
  const { t } = useI18n();
  return (
    <main
      className={styles.page}
      data-share-loading="page"
      aria-busy="true"
      aria-label={t("share.page.loading")}
    >
      <ResponsiveShareShell
        desktopControls={
          <>
            <header className={styles.header}>
              <CommentIcon className={styles.headerIcon} />
              {t("share.page.comments")}
            </header>
            <ShareCommentsLoading />
          </>
        }
      >
        <ShareCanvasSkeleton />
      </ResponsiveShareShell>
    </main>
  );
}
