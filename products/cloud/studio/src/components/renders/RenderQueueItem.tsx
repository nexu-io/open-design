import { useI18n } from "../../i18n/I18n";
import { buildProjectApiPath } from "../../utils/projectRouting";
import { clickMethod, trackStudioClick } from "../../motion/editorTracking";
import { memo, useCallback, useEffect, useId, useRef, useState } from "react";
import { RenderQueueInfo } from "./RenderQueueInfo";
import { RenderPreview } from "./RenderPreview";
import { RenderArchiveStatus } from "./RenderArchiveStatus";
import { Button } from "open-design-ui/button";
import { Tooltip } from "../ui/Tooltip";
import { ErrorNotice } from "../ui/ErrorNotice";
import { INVALID_PROJECT_MESSAGE } from "../../../../shared/render-failure.ts";
import { isInvalidProject } from "./renderQueueState";
import type { RenderJob } from "./useRenderQueue";
import { studioApiFetch, studioProjectUrl } from "../../utils/studioApiFetch";
import { redactDiagnostic } from "../../../../scripts/diagnostic-redaction.mjs";
import { useToast } from "../../hooks/useToast";
import { StudioToastViewport } from "../StudioToastViewport";
import { beginStudioIo } from "../../telemetry/ioRecovery";
import { useOptionalWorkspaceChrome } from "../../motion/WorkspaceChromeContext";
import { newCampaignEntryId } from "../../motion/campaignAttribution";
import { trackV2ElementClicked, trackV2ElementViewed } from "../../motion/trackingV2";
import { copyTextToClipboard } from "../../utils/clipboard";
import { normalizeHookId, sanitizeSnakeEnum, sanitizeV2EntityId } from "../../../../tracking/v2/contract.ts";
import { shouldStreamCloudExport } from '../../utils/exportDownload';
import { getCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { publicUrl } from '../../utils/publicBase';
import { RiCloseLine, RiDeleteBinLine, RiDownload2Line, RiLoader4Line, RiQuestionLine } from "open-design-ui/icons";

const EXPORT_UPSELL_DISMISSED_KEY = 'openmotion.export-upsell.dismissed';
function isExportUpsellDismissed(): boolean {
  try { return typeof localStorage !== 'undefined' && localStorage.getItem(EXPORT_UPSELL_DISMISSED_KEY) === '1'; }
  catch { return false; }
}
function dismissExportUpsell(): void {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(EXPORT_UPSELL_DISMISSED_KEY, '1'); }
  catch { /* ignore storage errors */ }
}

interface RenderQueueItemProps {
  job: RenderJob;
  projectId: string;
  onDelete: () => void;
  onCancel: () => void;
  onRecheck?: () => void;
  checking?: boolean;
  /** Closes the surrounding Export dialog when this row takes the user to another page. */
  onClose?: () => void;
}

type FileAccess = 'unchecked' | 'available' | 'unavailable' | 'unknown';
type CheckedFileAccess = Exclude<FileAccess, 'unchecked'>;

function fileCheckOutcome(status: CheckedFileAccess) {
  return status === 'available' ? 'success' : status === 'unavailable' ? 'failure' : 'unknown';
}

function exportDiagnostic(job: RenderJob, projectId: string): string {
  // Never copy the entire settings object: it may contain variables, source or
  // provider data. These existing scalar fields identify this export only.
  const settings = Object.fromEntries(['format', 'quality', 'fps', 'resolution', 'composition'].flatMap(key => {
    const value = job.settings?.[key] ?? job.settings?.[`render_${key}`];
    return ['string', 'number', 'boolean'].includes(typeof value) ? [[key, String(value).slice(0, 512)]] : [];
  }));
  return redactDiagnostic(JSON.stringify({
    projectId, taskId: job.id, nativeTaskId: job.nativeJobId, requestId: job.requestId, filename: job.filename,
    status: job.status, workerActive: job.workerActive, requestNotFound: job.requestNotFound, stage: job.stage, progress: job.progress,
    startedAt: new Date(job.createdAt).toISOString(),
    lastCheckedAt: job.lastCheckedAt === undefined ? undefined : new Date(job.lastCheckedAt).toISOString(),
    settings, ...(job.error ? { error: job.error.slice(0, 8192) } : {}),
  }, null, 2));
}

export const RenderQueueItem = memo(function RenderQueueItem({
  job,
  projectId,
  onDelete,
  onCancel,
  onRecheck,
  checking = false,
  onClose,
}: RenderQueueItemProps) {
  const { t } = useI18n();
  const chrome = useOptionalWorkspaceChrome();
  const [upsellDismissed, setUpsellDismissed] = useState(isExportUpsellDismissed);
  const upsellEntryIdRef = useRef<string>(newCampaignEntryId());
  const upsellTrackedRef = useRef(false);
  const [hovered, setHovered] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [fileAccess, setFileAccess] = useState<FileAccess>(job.fileAvailable === false ? 'unavailable' : 'unchecked');
  const [checkingFile, setCheckingFile] = useState(false);
  const [showDiagnostic, setShowDiagnostic] = useState(false);
  const fileRequest = useRef<AbortController | null>(null);
  const diagnosticId = useId();
  const toast = useToast();
  const diagnostic = exportDiagnostic(job, projectId);
  const failureMessage = isInvalidProject(job.errorCode) ? INVALID_PROJECT_MESSAGE : job.error;

  // Managed attempts retain task-bound URLs after refresh or restart. A name
  // alone could resolve to another export after its original record is deleted.
  const legacyFileSrc = buildProjectApiPath(projectId, `/renders/file/${encodeURIComponent(job.filename)}`);
  const fileSrc = job.localBlobUrl
    ? job.localBlobUrl
    : job.nativeJobId
      ? studioProjectUrl(`/api/render/${encodeURIComponent(job.nativeJobId)}/view`, projectId)
      : legacyFileSrc;
  const downloadSrc = job.localBlobUrl
    ? job.localBlobUrl
    : job.nativeJobId
      ? studioProjectUrl(`/api/render/${encodeURIComponent(job.nativeJobId)}/download`, projectId)
      : legacyFileSrc + "?download=1";

  useEffect(() => {
    setFileAccess(job.fileAvailable === false ? 'unavailable' : 'unchecked');
    setCheckingFile(false);
    return () => {
      fileRequest.current?.abort();
      fileRequest.current = null;
    };
  }, [fileSrc, job.fileAvailable]);

  const checkFile = useCallback(async (url = fileSrc): Promise<CheckedFileAccess> => {
    if (job.localBlobUrl) {
      setFileAccess('available');
      return 'available';
    }
    if (fileRequest.current) return 'unknown';
    const controller = new AbortController();
    fileRequest.current = controller;
    setCheckingFile(true);
    const deadline = setTimeout(() => controller.abort(), 10_000);
    try {
      // Keep HEAD on the same-origin render route. Following a redirect would
      // replay HEAD against an object URL signed only for GET.
      const response = await studioApiFetch(url, {
        method: 'HEAD', redirect: 'manual', cache: 'no-store', signal: controller.signal,
      });
      if (fileRequest.current !== controller) return 'unknown';
      // The render route only redirects after resolving the artifact. Browsers
      // expose a manual 302 as an opaque redirect with status 0.
      const available = response.ok || response.type === 'opaqueredirect' || response.status === 302;
      const status = available ? 'available' : [403, 404, 410].includes(response.status) ? 'unavailable' : 'unknown';
      setFileAccess(status);
      return status;
    } catch {
      if (fileRequest.current === controller) setFileAccess('unknown');
      return 'unknown';
    } finally {
      clearTimeout(deadline);
      if (fileRequest.current === controller) {
        fileRequest.current = null;
        setCheckingFile(false);
      }
    }
  }, [fileSrc, job.localBlobUrl]);

  const handleOpen = async () => {
    if (fileRequest.current) return;
    const finish = beginStudioIo('open_render');
    // Reserve the tab during the click so the file check does not turn the
    // eventual open into a browser-blocked asynchronous popup.
    let tab: Window | null;
    try {
      tab = window.open('', '_blank');
      if (tab) tab.opener = null;
    } catch {
      finish({ outcome: 'failure', file_status: 'unknown', delivery_status: 'popup_blocked' });
      toast.showToast('Could not open a new tab. Allow pop-ups or download this file.', 'error', 'feedback');
      return;
    }
    const fileStatus = await checkFile();
    if (fileStatus !== 'available') {
      tab?.close();
      finish({ outcome: fileCheckOutcome(fileStatus), file_status: fileStatus });
      return;
    }
    if (tab) {
      tab.location.href = publicUrl(fileSrc);
      finish({ outcome: 'success', file_status: fileStatus, delivery_status: 'opened' });
    } else {
      finish({ outcome: 'failure', file_status: fileStatus, delivery_status: 'popup_blocked' });
      toast.showToast('Could not open a new tab. Allow pop-ups or download this file.', 'error', 'feedback');
    }
  };

  const handleDownload = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (fileRequest.current) return;
    trackStudioClick("export_panel", "download_render", projectId, clickMethod(e));
    const jobFormat = typeof job.settings?.format === 'string'
      ? job.settings.format
      : typeof job.settings?.render_format === 'string'
        ? job.settings.render_format
        : undefined;
    trackV2ElementClicked(
      {
        page: 'studio',
        scene: 'video',
        area: 'render_queue',
        element: 'download_export',
        work_id: sanitizeV2EntityId(projectId),
        option_value: sanitizeSnakeEnum(jobFormat),
      },
      { studio: 'motion', workType: 'motion' },
    );
    const finish = beginStudioIo('download_render');
    const stream = !job.localBlobUrl && getCachedCloudDisklessMode() && shouldStreamCloudExport();
    const href = stream ? publicUrl(`${downloadSrc}${downloadSrc.includes('?') ? '&' : '?'}delivery=stream`) : downloadSrc;
    const fileStatus = await checkFile(stream ? href : fileSrc);
    if (fileStatus !== 'available') {
      finish({ outcome: fileCheckOutcome(fileStatus), file_status: fileStatus });
      if (stream) toast.showToast('Download failed. Please try again.', 'error', 'feedback');
      return;
    }
    try {
      const a = document.createElement("a");
      a.href = href;
      a.download = job.localBlobUrl || stream ? job.filename : "";
      a.click();
      // The browser does not report whether the user saved the file.
      finish({ outcome: 'unknown', file_status: 'available', delivery_status: 'browser_save_requested' });
    } catch {
      finish({ outcome: 'failure', file_status: 'available' });
      toast.showToast('Download failed. Please try again.', 'error', 'feedback');
    }
  };

  const handleRecheckFile = async () => {
    if (fileRequest.current) return;
    const finish = beginStudioIo('recheck_file');
    const fileStatus = await checkFile();
    finish({ outcome: fileCheckOutcome(fileStatus), file_status: fileStatus });
  };

  const copyDiagnostic = async () => {
    try {
      if (!(await copyTextToClipboard(diagnostic))) throw new Error('Clipboard copy failed');
      toast.showToast('Copied!', 'info', 'feedback');
    } catch {
      setShowDiagnostic(true);
      toast.showToast('Copy failed. Select the details to copy them.', 'error', 'feedback');
    }
  };

  const viewSrc = fileSrc;
  const isComplete = job.status === "complete";
  const isRendering = job.status === "rendering";
  const awaitingResult = job.status === 'unknown' || job.status === 'cancelling';
  const canAccessFile = isComplete && fileAccess !== 'unavailable' && fileAccess !== 'unknown' && !checkingFile;

  useEffect(() => {
    if (!isComplete || !canAccessFile || upsellDismissed || !chrome || upsellTrackedRef.current) return;
    if (typeof window === 'undefined') return;
    upsellTrackedRef.current = true;
    trackV2ElementViewed(
      {
        page: 'studio',
        scene: 'video',
        area: 'render_queue',
        element: 'banner',
        hook_id: normalizeHookId('export_done_upsell'),
        entry_id: upsellEntryIdRef.current,
        work_id: sanitizeV2EntityId(projectId),
      },
      { studio: 'motion', workType: 'motion' },
    );
    void import('../../motion/tracking').then(({ trackMotion }) => trackMotion('surface_view', {
      page_name: 'studio',
      area: 'entitlement_gate',
      element: 'banner',
      hook_id: 'export_done_upsell',
      entry_id: upsellEntryIdRef.current,
    }));
    trackV2ElementViewed(
      {
        page: 'studio',
        area: 'entitlement_gate',
        element: 'banner',
        hook_id: 'artifact_upgrade',
        entry_id: upsellEntryIdRef.current,
      },
      { studio: 'motion' },
    );
  }, [isComplete, canAccessFile, upsellDismissed, chrome]);

  return (
    <div
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => {
        setHovered(false);
        setVideoReady(false);
        setConfirmingDelete(false);
      }}
      className="px-3 py-2.5 border-b border-border last:border-0 transition-colors duration-150 hover:bg-hover/30"
    >
      <div className="flex flex-wrap items-center gap-2.5">
        {/* Thumbnail — static frame; swaps to live video on hover.
            A real button so keyboard users can open the render too. */}
        <Button variant="plain"
          type="button"
          onClick={canAccessFile ? () => void handleOpen() : undefined}
          disabled={!canAccessFile}
          aria-label={isComplete ? t("Open {value0} in a new tab", { value0: job.filename }) : undefined}
          className={[
            "w-20 h-[45px] rounded-md overflow-hidden bg-input shrink-0 relative",
            "outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-accent",
            canAccessFile ? "cursor-pointer" : "cursor-default",
          ].join(" ")}
        >
          {isComplete && fileAccess !== 'unavailable' && fileAccess !== 'unknown' && (
            <RenderPreview
              filename={job.filename}
              src={viewSrc}
              hovered={hovered}
              ready={videoReady}
              onReady={() => setVideoReady(true)}
            />
          )}
          {(awaitingResult || (isComplete && (fileAccess === 'unavailable' || fileAccess === 'unknown'))) && (
            <div className="w-full h-full flex items-center justify-center text-text-4">
              {job.status === 'cancelling' ? <RiLoader4Line size={18} /> : <RiQuestionLine size={18} />}
            </div>
          )}
          {isRendering && (
            <div className="w-full h-full flex items-center justify-center">
              <div className="w-2 h-2 rounded-full bg-accent animate-pulse motion-reduce:animate-none" />
            </div>
          )}
          {job.status === "failed" && (
            <div className="w-full h-full flex items-center justify-center">
              <div className="w-2 h-2 rounded-full bg-danger-ink" />
            </div>
          )}
          {job.status === "cancelled" && (
            <div className="w-full h-full flex items-center justify-center">
              <div className="w-2 h-2 rounded-full bg-text-5" />
            </div>
          )}
        </Button>

        <RenderQueueInfo job={job} />

        {/* Actions — always visible to prevent layout shifts */}
        <div className="flex items-center gap-1.5 shrink-0">
          {isRendering ? (
            <Button
              size="xs"
              variant="secondary"
              onClick={(e) => {
                e.stopPropagation();
                trackStudioClick("export_panel", "cancel_render", projectId, clickMethod(e));
                trackV2ElementClicked(
                  {
                    page: 'studio',
                    scene: 'video',
                    area: 'render_queue',
                    element: 'cancel_export',
                    work_id: sanitizeV2EntityId(projectId),
                  },
                  { studio: 'motion', workType: 'motion' },
                );
                onCancel();
              }}
            >
              {t("Cancel")}</Button>
          ) : awaitingResult ? (
            <>
              {onRecheck && <Button size="xs" variant="secondary" disabled={checking} onClick={onRecheck}>
                {t(checking ? 'Checking…' : 'Recheck')}
              </Button>}
              {job.status === 'unknown' && job.nativeJobId && !job.requestNotFound && (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={(e) => {
                    e.stopPropagation();
                    trackStudioClick("export_panel", "cancel_render", projectId, clickMethod(e));
                    trackV2ElementClicked(
                      {
                        page: 'studio',
                        scene: 'video',
                        area: 'render_queue',
                        element: 'cancel_export',
                        work_id: sanitizeV2EntityId(projectId),
                      },
                      { studio: 'motion', workType: 'motion' },
                    );
                    onCancel();
                  }}
                >
                  {t("Cancel")}
                </Button>
              )}
              {job.status === 'unknown' && job.requestNotFound && (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete();
                  }}
                >
                  {t("Remove")}
                </Button>
              )}
            </>
          ) : confirmingDelete ? (
            <>
              <Button
                size="xs"
                variant="danger"
                onClick={(e) => {
                  e.stopPropagation();
                  setConfirmingDelete(false);
                  trackStudioClick("export_panel", "delete_render", projectId, clickMethod(e));
                  onDelete();
                }}
              >
                {t("Delete?")}</Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={(e) => {
                  e.stopPropagation();
                  setConfirmingDelete(false);
                }}
              >
                {t("Keep")}</Button>
            </>
          ) : (
            <>
              {isComplete && (
                <Tooltip label={t(canAccessFile ? 'Download' : checkingFile ? 'Checking file…' : 'Recheck the file before downloading')}>
                  <Button
                    variant="ghost"
                    size="xs" className="size-ctl-sm"
                    onClick={(event) => void handleDownload(event)}
                    disabled={!canAccessFile}
                    aria-label={t("Download {value0}", { value0: job.filename })}
                    icon={
                      <RiDownload2Line size={14} />
                    }
                  />
                </Tooltip>
              )}
              <Tooltip label={t("Delete")}>
                <Button
                  variant="ghost"
                  size="xs" className="size-ctl-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmingDelete(true);
                  }}
                  aria-label={t("Delete {value0}", { value0: job.filename })}
                  icon={
                    <RiDeleteBinLine size={14} />
                  }
                />
              </Tooltip>
            </>
          )}
        </div>
      </div>
      {job.status === 'unknown' && <div className="mt-2">
        <p className="text-step-11 text-text-4">{t(job.requestNotFound
          ? (!job.nativeJobId
            ? 'No matching task was found. Copy diagnostics, then reload the editor before exporting again.'
            : 'No matching task was found. Copy diagnostics, remove this record, or start a new export.')
          : job.workerActive === false
            ? 'No active worker is attached. A new export keeps this unknown record.'
            : 'The export result is not confirmed. Recheck the original task.')}</p>
        <div className="flex flex-wrap gap-1.5 mt-1">
          {job.requestNotFound && !job.nativeJobId && <Button size="xs" variant="secondary" onClick={() => {
            const finish = beginStudioIo('reload_editor');
            finish({ outcome: 'unknown' });
            window.location.reload();
          }}>{t('Reload editor')}</Button>}
          <Button size="xs" variant="ghost" onClick={() => void copyDiagnostic()}>{t('Copy diagnostics')}</Button>
          <Button size="xs" variant="ghost" aria-expanded={showDiagnostic} aria-controls={diagnosticId} onClick={() => setShowDiagnostic(value => !value)}>{t(showDiagnostic ? 'Hide diagnostics' : 'Diagnostic information')}</Button>
        </div>
        {showDiagnostic && <pre id={diagnosticId} tabIndex={0} aria-label={t('Diagnostic information')} className="mt-1 p-2 rounded-md bg-input text-step-11 text-text-3 whitespace-pre-wrap break-all max-h-40 overflow-auto">{diagnostic}</pre>}
      </div>}
      {isComplete && !job.browserLocal && <RenderArchiveStatus
        jobId={job.nativeJobId ?? job.id}
        archive={job.archive}
        onError={message => toast.showToast(message, 'error', 'feedback')}
        onNavigate={onClose}
      />}
      {isComplete && (checkingFile || fileAccess === 'unavailable' || fileAccess === 'unknown') && <div className="mt-2 flex flex-wrap items-center gap-2">
        <p className="text-step-11 text-text-4">{t(checkingFile ? 'Checking file…' : fileAccess === 'unavailable' ? 'Export completed. The original file is currently unavailable; the record is kept.' : 'Export completed. File access could not be confirmed.')}</p>
        <Button size="xs" variant="secondary" disabled={checkingFile} onClick={() => void handleRecheckFile()}>{t(checkingFile ? 'Checking file…' : 'Recheck file')}</Button>
      </div>}
      {isComplete && canAccessFile && !upsellDismissed && chrome && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md bg-input px-2.5 py-1.5 text-step-11 text-text-4">
          <div className="flex flex-wrap items-center gap-2">
            <span>{t('Make it ready to publish:')}</span>
            <Button size="xs" variant="ghost" onClick={() => {
              const entryId = upsellEntryIdRef.current;
              upsellEntryIdRef.current = newCampaignEntryId();
              trackV2ElementClicked(
                {
                  page: 'studio',
                  scene: 'video',
                  area: 'render_queue',
                  element: 'export_upsell_cta',
                  option_value: 'audio',
                  hook_id: normalizeHookId('export_done_upsell'),
                  entry_id: entryId,
                  work_id: sanitizeV2EntityId(projectId),
                },
                { studio: 'motion', workType: 'motion' },
              );
              if (typeof window !== 'undefined') {
                void import('../../motion/tracking').then(({ trackMotion }) => trackMotion('ui_click', {
                  page_name: 'studio', area: 'entitlement_gate', element: 'open_assets',
                  hook_id: 'export_done_upsell', entry_id: entryId, modality: 'audio',
                }));
                trackV2ElementClicked(
                  { page: 'studio', area: 'entitlement_gate', element: 'cta_secondary', hook_id: 'artifact_upgrade', entry_id: entryId },
                  { studio: 'motion' },
                );
              }
              chrome.openAssets();
              onClose?.();
            }}>{t('AI voiceover / BGM')}</Button>
            <Button size="xs" variant="ghost" onClick={() => {
              const entryId = upsellEntryIdRef.current;
              upsellEntryIdRef.current = newCampaignEntryId();
              trackV2ElementClicked(
                {
                  page: 'studio',
                  scene: 'video',
                  area: 'render_queue',
                  element: 'export_upsell_cta',
                  option_value: 'image',
                  hook_id: normalizeHookId('export_done_upsell'),
                  entry_id: entryId,
                  work_id: sanitizeV2EntityId(projectId),
                },
                { studio: 'motion', workType: 'motion' },
              );
              if (typeof window !== 'undefined') {
                void import('../../motion/tracking').then(({ trackMotion }) => trackMotion('ui_click', {
                  page_name: 'studio', area: 'entitlement_gate', element: 'open_assets',
                  hook_id: 'export_done_upsell', entry_id: entryId, modality: 'image',
                }));
                trackV2ElementClicked(
                  { page: 'studio', area: 'entitlement_gate', element: 'cta_secondary', hook_id: 'artifact_upgrade', entry_id: entryId },
                  { studio: 'motion' },
                );
              }
              chrome.openAssets();
            }}>{t('AI cover / clips')}</Button>
          </div>
          <Button size="sm" variant="plain" aria-label={t('Dismiss')} onClick={() => {
            trackV2ElementClicked(
              { page: 'studio', area: 'entitlement_gate', element: 'dismiss', hook_id: 'artifact_upgrade', entry_id: upsellEntryIdRef.current },
              { studio: 'motion' },
            );
            dismissExportUpsell();
            setUpsellDismissed(true);
          }}><RiCloseLine size={14} /></Button>
        </div>
      )}
      {job.status === "failed" && failureMessage && <div className="mt-2"><ErrorNotice key={failureMessage} message={failureMessage} diagnostic={diagnostic} context="export" compact /></div>}
      <StudioToastViewport {...toast} />
    </div>
  );
});
