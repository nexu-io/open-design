import { useCallback, useRef, useState } from "react";
import { useI18n } from "../../i18n/I18n";
import { useToast } from "../../hooks/useToast";
import { StudioToastViewport } from "../StudioToastViewport";
import { Button } from "open-design-ui/button";
import { Modal } from "open-design-ui/modal";
import { Tooltip } from "../ui";
import { MediaPreviewPlayer } from "./MediaPreviewPlayer";
import { RiCloseLine, RiMusic2Line } from "open-design-ui/icons";

/** Independent media playback: never writes the composition's playhead or settings. */
export function AssetPreviewDialog({ url, kind, name, onClose, onAdd }: {
  url: string; kind: "video" | "audio" | "image"; name: string; onClose: () => void; onAdd?: () => unknown;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(true);
  const [adding, setAdding] = useState(false);
  const { toasts, showToast, dismissToast } = useToast();
  const busy = useRef(false);
  const closed = useRef(false);
  const dialogRef = useRef<HTMLElement | null>(null);
  const handleClose = () => {
    if (closed.current) return;
    closed.current = true;
    setOpen(false);
    onClose();
  };
  const syncDialogRef = useCallback((node: HTMLDivElement | null) => {
    if (node) {
      const dialog = node.closest<HTMLElement>('[role="dialog"]');
      dialogRef.current = dialog;
      dialog?.setAttribute("data-preview-kind", kind);
    } else if (dialogRef.current) {
      dialogRef.current.removeAttribute("data-preview-kind");
      dialogRef.current = null;
    }
  }, [kind]);
  const add = async () => {
    if (!onAdd || busy.current) return;
    busy.current = true;
    setAdding(true);
    try {
      if (await onAdd() === false) throw new Error("Add failed");
      handleClose();
    } catch {
      showToast("Failed to add media");
    } finally {
      busy.current = false;
      setAdding(false);
    }
  };
  const audioMode = kind === "audio";
  return <><Modal
    open={open}
    onOpenChange={next => { if (!next) handleClose(); }}
    title={t("Preview: {name}", { name })}
    labels={{ close: t("Dismiss") }}
    footer={null}
    className={`om-od-modal-shell ${audioMode ? "motion-asset-audio-preview h-[min(280px,85dvh)]! w-[min(640px,90vw)]!" : "h-[min(600px,85dvh)]! w-[min(800px,90vw)]!"}`}
  >
    <div
      ref={syncDialogRef}
      data-feedback-modal
      data-preview-kind={kind}
      className="flex size-full flex-col overflow-hidden rounded-xl border border-border bg-surface text-text-1 shadow-menu outline-none"
      onKeyDown={event => { if (event.key !== "Escape") event.stopPropagation(); }}
    >
      <div className={`${audioMode ? "motion-audio-preview-header " : ""}flex shrink-0 items-center justify-between gap-3 px-3 py-2`}>
        {audioMode && <span className="motion-audio-preview-icon" aria-hidden="true"><RiMusic2Line size={18} /></span>}
        <Tooltip label={name} wrap><h2 className={`${audioMode ? "flex-1 " : ""}m-0 min-w-0 truncate text-step-14 font-semibold`}>{name}</h2></Tooltip>
        <div className="flex shrink-0 items-center gap-2">
          {onAdd && <Button size="sm" type="button" variant="primary" loading={adding} onClick={add}>
            {t(adding ? "Adding…" : "Use")}
          </Button>}
          <Button variant="ghost" size="xs" className="shrink-0" aria-label={t("Close preview")} icon={<RiCloseLine size={16} />} onClick={handleClose} />
        </div>
      </div>
      <MediaPreviewPlayer key={`${kind}:${url}`} url={url} kind={kind} name={name} />
    </div>
  </Modal><StudioToastViewport toasts={toasts} dismissToast={dismissToast} /></>;
}
