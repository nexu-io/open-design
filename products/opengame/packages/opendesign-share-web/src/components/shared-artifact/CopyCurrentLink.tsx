import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n-context";
import { useShareAuthSession } from "@/lib/share-auth-client";
import { Input } from "open-design-ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "open-design-ui/popover";
import { useEffect, useRef, useState } from "react";
import cardShellStyles from "./CardShell.module.css";
import { CloseButton } from "./CloseButton";
import styles from "./CopyCurrentLink.module.css";
import { IconButton } from "./IconButton";
import { ShareIcon } from "./icons";

/** V5 only: copies the host page address, never creates or republishes a share. */
export function CopyCurrentLink({
  iconClassName,
  floating = false,
}: { iconClassName?: string; floating?: boolean }) {
  const { t } = useI18n();
  const session = useShareAuthSession();
  // Only a settled, explicitly anonymous server session warrants this hint.
  const showSignInHint =
    session.isSuccess &&
    !session.isFetching &&
    session.data.authenticated === false;
  const trigger = useRef<HTMLButtonElement>(null);
  const address = useRef<HTMLInputElement>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"idle" | "copying" | "copied" | "failed">(
    "idle",
  );

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      address.current?.focus();
      address.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (state !== "copied" && state !== "failed") return;
    if (open && document.activeElement === document.body) {
      copyButton.current?.focus();
    }
  }, [open, state]);

  useEffect(() => {
    if (!open) return;
    const close = () => {
      setOpen(false);
      setState("idle");
    };
    // Focus entering the opaque artifact frame blurs the host; dismiss cleanly.
    const frameFocus = () => {
      if (document.activeElement instanceof HTMLIFrameElement) close();
    };
    window.addEventListener("blur", frameFocus);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("blur", frameFocus);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  function closePopover() {
    setOpen(false);
    setState("idle");
    queueMicrotask(() => trigger.current?.focus());
  }

  async function copy() {
    if (pending.current) return;
    pending.current = true;
    setState("copying");
    try {
      await navigator.clipboard.writeText(window.location.href);
      setState("copied");
    } catch {
      setState("failed");
    } finally {
      pending.current = false;
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setState("idle");
      }}
    >
      <PopoverTrigger
        ref={trigger}
        render={
          <IconButton
            className={iconClassName}
            aria-label={t("share.page.share")}
            aria-haspopup="dialog"
          />
        }
      >
        <ShareIcon />
      </PopoverTrigger>
      <PopoverContent
        arrow={false}
        side="bottom"
        align="end"
        sideOffset={floating ? 8 : 14}
        alignOffset={floating ? 0 : -34}
        collisionPadding={12}
        aria-label={t("share.page.shareLink")}
        className={`${cardShellStyles.shell} ${styles.panel}`}
      >
        <div className={styles.heading}>
          <span>{t("share.page.shareLink")}</span>
          <CloseButton
            ariaLabel={t("share.page.closeShare")}
            color="var(--share-color-icon-faint)"
            onClick={closePopover}
          />
        </div>
        <Input
          ref={address}
          size="default"
          className={styles.address}
          aria-label={t("share.page.shareLink")}
          readOnly
          value={window.location.href}
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button
          ref={copyButton}
          type="button"
          variant="dark-pill"
          className={styles.button}
          disabled={state === "copying"}
          onClick={copy}
        >
          {t(
            state === "copying"
              ? "share.page.copyingLink"
              : "share.page.copyLink",
          )}
        </Button>
        {showSignInHint ? (
          <p className={styles.description}>
            {t("share.page.shareDescription")}
          </p>
        ) : null}
        <output className={styles.feedback}>
          {state === "copied"
            ? t("share.page.copiedLink")
            : state === "failed"
              ? t("share.page.copyFailed")
              : null}
        </output>
      </PopoverContent>
    </Popover>
  );
}
