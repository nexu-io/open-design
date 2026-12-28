import { useI18n } from "@/lib/i18n-context";
import { useState } from "react";
import { CloseButton } from "./CloseButton";
import styles from "./OpenInAppBadge.module.css";

export type OpenInAppBadgeProps = {
  /** Trusted official website configuration; never derived from snapshot HTML. */
  websiteUrl: string;
};

/** #17 supersedes the historical app-launch/timed-fallback behavior. */
export function OpenInAppBadge({ websiteUrl }: OpenInAppBadgeProps) {
  const { t } = useI18n();
  const [beforeBrand = "", afterBrand] = t("share.badge.madeWith").split(
    "{brand}",
  );
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return (
    <aside className={styles.badge} data-share-badge="open-in-app">
      <span>{beforeBrand.trim()}</span>
      <a
        href={websiteUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={styles.open}
        aria-label={t("share.badge.openInApp")}
      >
        {t("share.badge.brand")}
      </a>
      {afterBrand?.trim() ? <span>{afterBrand.trim()}</span> : null}
      <CloseButton
        className={styles.close}
        ariaLabel={t("share.badge.close")}
        onClick={() => setDismissed(true)}
        width={24}
        height={28}
        radius="none"
        color="#aaaaaa"
        fontSize={11}
        focusOutlineColor="var(--color-primary)"
        focusOutlineOffset="3px"
      />
    </aside>
  );
}
