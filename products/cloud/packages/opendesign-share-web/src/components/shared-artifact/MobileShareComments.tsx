import { useI18n } from "@/lib/i18n-context";
import { Button } from "open-design-ui/button";
import RiCloseLine from "open-design-ui/icons/close-line";
import { type ReactNode, useEffect, useRef } from "react";
import styles from "./MobileShareComments.module.css";
import { CommentIcon } from "./icons";

/**
 * Read-only presentation; transport and selection remain owned by the route.
 *
 * Intentionally keeps a non-modal bottom-sheet `<dialog open>` drawer rather
 * than a centered `open-design-ui/modal` overlay so the upper 38-60% of the
 * artifact canvas and its comment pins stay visible and interactive on mobile.
 */
export function MobileShareComments({
  open,
  count,
  detail,
  children,
  onOpen,
  onClose,
}: {
  open: boolean;
  count?: number;
  detail: boolean;
  children: ReactNode;
  onOpen: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const entry = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const closeCurrent = useRef(onClose);
  closeCurrent.current = onClose;
  useEffect(() => {
    if (!open) return;
    close.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      closeCurrent.current();
      entry.current?.focus();
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [open]);
  const title = t("share.page.commentsCount")
    .replace(/\s*\{count\}/, "")
    .trim();
  return (
    <>
      <Button
        ref={entry}
        type="button"
        variant="plain"
        className={styles.entry}
        data-share-mobile-entry=""
        aria-expanded={open}
        aria-controls="share-mobile-comments"
        onClick={onOpen}
      >
        <CommentIcon />
        {title}
        {count ? <span data-share-mobile-count="">{count}</span> : null}
      </Button>
      {open ? (
        <dialog
          open
          id="share-mobile-comments"
          aria-label={detail ? t("share.comment.details") : title}
          className={styles.sheet}
          data-share-mobile-sheet={
            detail ? "detail" : count === 0 ? "empty" : "list"
          }
        >
          <div className={styles.grab} />
          <header className={styles.header}>
            <span>
              <CommentIcon />
              {detail ? t("share.comment.details") : title}
              {!detail && count ? <small>{count}</small> : null}
            </span>
            <Button
              ref={close}
              type="button"
              variant="plain"
              className="inline-flex items-center justify-center"
              aria-label={t("share.page.collapseComments")}
              onClick={() => {
                onClose();
                entry.current?.focus();
              }}
            >
              <RiCloseLine size={18} aria-hidden="true" />
            </Button>
          </header>
          <div className={styles.body}>{children}</div>
          <p className={styles.note} data-share-mobile-instruction="">
            {t("share.mobile.readOnlyInstruction")}
          </p>
        </dialog>
      ) : null}
    </>
  );
}
