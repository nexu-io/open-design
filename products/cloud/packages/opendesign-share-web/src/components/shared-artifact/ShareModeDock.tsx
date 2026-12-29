import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n-context";
import { useId } from "react";
import styles from "./ShareModeDock.module.css";
import { BrowseIcon, CommentIcon } from "./icons";

/**
 * Viewer V1 mode dock: the single visible place a reader switches between
 * browsing the artifact and commenting on it.
 *
 * Presentation only. Both handlers are supplied by the route, which keeps the
 * sign-in, document readiness and send rules; this component decides nothing
 * about when commenting is allowed beyond drawing `commentDisabled`.
 */
export function ShareModeDock({
  commentMode,
  commentDisabled = false,
  commentHint,
  onBrowse,
  onComment,
}: {
  commentMode: boolean;
  commentDisabled?: boolean;
  commentHint?: string;
  onBrowse: () => void;
  onComment: () => void;
}) {
  const { t } = useI18n();
  const tooltipId = useId();
  return (
    <div className={styles.dock} data-share-mode-dock="">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={styles.segment}
        aria-pressed={!commentMode}
        onClick={onBrowse}
      >
        <BrowseIcon />
        {t("share.page.browse")}
      </Button>
      <span className={styles.commentSegment}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={styles.segment}
          aria-pressed={commentMode}
          disabled={commentDisabled}
          data-tooltip-trigger={commentHint ? "true" : undefined}
          aria-describedby={commentHint ? tooltipId : undefined}
          onClick={onComment}
        >
          <CommentIcon />
          {t("share.page.comments")}
        </Button>
        {commentHint ? (
          <span id={tooltipId} className={styles.tooltip} role="tooltip">
            {commentHint}
          </span>
        ) : null}
      </span>
    </div>
  );
}
