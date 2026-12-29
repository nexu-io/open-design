import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n-context";
import { hasShareCommentContent } from "@/lib/share-comment-content";
import { Button as OduiButton } from "open-design-ui/button";
import { Fragment, useId, useLayoutEffect, useRef } from "react";
import styles from "./CommentComposer.module.css";
import { SendArrowIcon, SendingArcIcon } from "./icons";

/** Semantic UI failures supplied by the caller, not transport error codes. */
export type CommentComposerError =
  | "sendFailed"
  | "rateLimited"
  | "bodyTooLarge"
  | "forbiddenOrigin"
  | "authUnavailable"
  | "stalePublication";

/** Presentation only; the caller owns authentication preflight and login continuation. */
export type CommentComposerAuthPresentation =
  | { state: "authenticated" }
  | { state: "needs-login"; onSignIn: () => void };

export interface CommentComposerProps {
  /** Caller owns the actual selected element/anchor; no page-level fallback. */
  hasSelectedElement: boolean;
  text: string;
  pending: boolean;
  error: CommentComposerError | null;
  onTextChange: (text: string) => void;
  onSend: () => void;
  /** Only offered after a trusted pinned-version POST rejection. */
  onReload?: () => void;
  /** Omit until the caller wants an auth presentation; never inferred from errors. */
  authPresentation?: CommentComposerAuthPresentation;
}

/** Controlled C3/C4/C6/AUTH1. Authentication, transport and draft reset belong to the caller. */
export function CommentComposer({
  hasSelectedElement,
  text,
  pending,
  error,
  onTextChange,
  onSend,
  onReload,
  authPresentation,
}: CommentComposerProps) {
  const { t } = useI18n();
  const errorId = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (!hasSelectedElement) return;
    // Focus after the floating card has committed its visible placement.
    const view = input.current?.ownerDocument.defaultView;
    if (!view) return;
    const focus = view.setTimeout(
      () => input.current?.focus({ preventScroll: true }),
      0,
    );
    return () => view.clearTimeout(focus);
  }, [hasSelectedElement]);
  const canSend =
    !pending && error !== "stalePublication" && hasShareCommentContent(text);
  if (!hasSelectedElement) return null;

  return (
    <Fragment>
      <form
        className={styles.composer}
        aria-busy={pending}
        onSubmit={(event) => {
          event.preventDefault();
          if (canSend) onSend();
        }}
      >
        <div className={styles.editor}>
          <textarea
            ref={input}
            className={styles.input}
            aria-label={t("share.comment.placeholder")}
            placeholder={t("share.comment.placeholder")}
            aria-describedby={error ? errorId : undefined}
            value={text}
            readOnly={pending}
            onChange={(event) => onTextChange(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (
                event.key !== "Enter" ||
                event.shiftKey ||
                event.altKey ||
                event.ctrlKey ||
                event.metaKey ||
                event.nativeEvent.isComposing ||
                event.nativeEvent.keyCode === 229
              )
                return;
              event.preventDefault();
              if (!event.repeat && canSend) onSend();
            }}
            rows={1}
          />
          <div className={styles.footer}>
            <OduiButton
              type="submit"
              variant="plain"
              className={styles.send}
              disabled={!canSend}
              data-pending={pending}
              aria-label={t("share.comment.send")}
            >
              {pending ? (
                <SendingArcIcon className={styles.spinner} />
              ) : (
                <SendArrowIcon />
              )}
            </OduiButton>
          </div>
        </div>
        {error ? (
          <p id={errorId} className={styles.error} role="alert">
            {t(
              error === "stalePublication"
                ? "share.update.reloadRequired"
                : error === "rateLimited"
                  ? "share.comment.rateLimited"
                  : error === "bodyTooLarge"
                    ? "share.comment.bodyTooLarge"
                    : error === "forbiddenOrigin"
                      ? "share.comment.forbiddenOrigin"
                      : error === "authUnavailable"
                        ? "share.comment.authUnavailable"
                        : "share.comment.sendFailed",
            )}
            {error === "stalePublication" && onReload ? (
              <Button type="button" size="sm" onClick={onReload}>
                {t("share.update.refresh")}
              </Button>
            ) : null}
          </p>
        ) : null}
        {authPresentation?.state === "needs-login" ? (
          <div className={styles.authPrompt}>
            <output className={styles.authText}>
              <span className={styles.authTitle}>
                {t("share.auth.signInRequired")}
              </span>
              <span className={styles.authDescription}>
                {t("share.auth.signInDescription")}
              </span>
            </output>
            <Button
              type="button"
              variant="dark-pill"
              size="sm"
              className={styles.authSignIn}
              disabled={pending}
              onClick={() => {
                if (!pending) authPresentation.onSignIn();
              }}
            >
              {t("share.auth.goToSignIn")}
            </Button>
          </div>
        ) : null}
      </form>
      {pending ? (
        <output className={styles.visuallyHidden} aria-live="polite">
          {t("share.comment.sending")}
        </output>
      ) : null}
    </Fragment>
  );
}
