import { useEffect, useState } from "react";
import { Button } from "open-design-ui/button";
import { RiAlertLine, RiCheckboxCircleLine, RiFilmLine } from "open-design-ui/icons";
import { useI18n } from "../../i18n/I18n";
import { useCloudDisklessMode } from "../../utils/cloudRuntime";
import { useOptionalWorkspaceChrome } from "../../motion/WorkspaceChromeContext";
import { readRenderArchive, type RenderArchive } from "./renderQueueState";

/**
 * Matches the ~63-minute background exponential backoff window (8 attempts from 30s to 32m) with margin, so Studio
 * does not show a premature manual retry while the worker is still automatically retrying.
 */
const STALE_SAVE_MS = 70 * 60_000;
/** Event name notifying the render list's single merged refresh timer that a manual archive retry started. */
export const RENDER_ARCHIVE_UPDATED_EVENT = "om:render-archive-updated";

/**
 * Whether a finished cloud export was saved to Assets (OPEND-6767). The server saves every completed export; this row
 * displays the status pushed from the render list (which runs a single merged refresh timer for pending rows) and lets
 * the user retry a failed save or save an older export.
 */
export function RenderArchiveStatus({ jobId, archive, onError, onNavigate }: {
  jobId: string;
  /** Undefined when not reported yet; null when the server reported the video was never saved. */
  archive?: RenderArchive | null;
  onError: (message: string) => void;
  /** Called after View in Assets navigates, so a surrounding dialog does not cover the Assets page. */
  onNavigate?: () => void;
}) {
  const { t } = useI18n();
  const cloud = useCloudDisklessMode();
  const chrome = useOptionalWorkspaceChrome();
  const [current, setCurrent] = useState(archive ?? undefined);
  const [checked, setChecked] = useState(archive !== undefined);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (archive !== undefined) {
      setCurrent(archive ?? undefined);
      setChecked(true);
    }
  }, [archive]);

  if (!cloud || !checked) return null;

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/motion-api/exports/${encodeURIComponent(jobId)}/archive`, {
        method: "POST",
        credentials: "same-origin",
      });
      const body = await res.json().catch(() => ({})) as { archive?: unknown };
      const next = res.ok ? readRenderArchive(body.archive) : undefined;
      if (!next) throw new Error("save failed");
      setCurrent(next);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(RENDER_ARCHIVE_UPDATED_EVENT, { detail: { jobId, archive: next } }));
      }
    } catch {
      onError("Could not save to Assets. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const tooLarge = current?.state === "failed" && current.errorCode === "ASSET_TOO_LARGE";
  // Assets storage refused the save under its limit (OPEND-6960). The server stops retrying, and Try again saves the
  // same version once the limit changes. The exported video stays downloadable either way.
  const storageLimit = current?.state === "failed" && current.errorCode === "LIBRARY_STORAGE_LIMIT";
  const stale = (current?.state === "queued" || current?.state === "running") && Date.now() - current.updatedAt > STALE_SAVE_MS;
  const canSave = !current || (current.state === "failed" && !tooLarge) || stale;
  const message = !current
    ? "Not saved to Assets"
    : current.state === "completed"
      ? "Saved to Assets"
      : current.state === "failed"
        ? tooLarge
          ? "Too large to save to Assets"
          : storageLimit ? "Over the Assets storage limit, not saved" : "Could not save to Assets"
        : "Saving to Assets…";

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-step-11 text-text-4">
      {current?.state === "completed" ? <RiCheckboxCircleLine size={14} /> : current?.state === "failed" ? <RiAlertLine size={14} /> : <RiFilmLine size={14} />}
      <span>{t(message)}</span>
      {current?.state === "completed" && chrome && (
        <Button size="xs" variant="ghost" onClick={() => {
          if (current.assetId && chrome.openAsset) chrome.openAsset(current.assetId, current.versionId ?? null);
          else chrome.openAssets();
          onNavigate?.();
        }}>{t("View in Assets")}</Button>
      )}
      {canSave && (
        <Button size="xs" variant="secondary" disabled={saving} onClick={() => void save()}>
          {t(saving ? "Saving…" : current ? "Try again" : "Save to Assets")}
        </Button>
      )}
    </div>
  );
}
