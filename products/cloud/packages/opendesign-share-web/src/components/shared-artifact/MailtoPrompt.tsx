import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useI18n } from "@/lib/i18n-context";
import type { ShareMailto } from "@/lib/share-mailto";
import { useRef, useState } from "react";

/** The frame can propose this dialog, but only a second explicit host click
 * can open an email app or copy. Neither action sends mail or changes preview. */
export function MailtoPrompt({
  value,
  onClose,
}: { value: ShareMailto; onClose: () => void }) {
  const { t } = useI18n();
  const pending = useRef(false);
  const [state, setState] = useState<"idle" | "copying" | "copied" | "failed">(
    "idle",
  );
  async function copy() {
    if (pending.current) return;
    pending.current = true;
    setState("copying");
    try {
      await navigator.clipboard.writeText(value.address);
      setState("copied");
    } catch {
      setState("failed");
    } finally {
      pending.current = false;
    }
  }
  return (
    <Modal
      open
      title={t("share.mailto.title")}
      description={t("share.mailto.description")}
      closeLabel={t("share.page.dismiss")}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <p className="break-all text-sm" data-share-mailto-address="">
        {value.address}
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <a
          className="inline-flex h-9 items-center rounded-full border border-border px-4 text-sm font-medium"
          href={value.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("share.mailto.open")}
        </a>
        <Button
          type="button"
          variant="dark-pill"
          data-modal-autofocus
          disabled={state === "copying"}
          onClick={copy}
        >
          {t(
            state === "copying"
              ? "share.page.copyingLink"
              : "share.mailto.copy",
          )}
        </Button>
      </div>
      <output className="mt-3 block text-sm" aria-live="polite">
        {state === "copied"
          ? t("share.page.copiedLink")
          : state === "failed"
            ? t("share.mailto.copyFailed")
            : null}
      </output>
    </Modal>
  );
}
