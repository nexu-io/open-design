import { stitchSources } from '@shared/stitch-sources';
import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import type { AssetItem, ProjectExportOptions, WorkflowJob } from '@shared/types';
import { api, JobCancelledError } from '../../api/client';
import { canvasKey, useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import type { StitchOptions } from '../../api/stitch-options';
import { exportStage, fetchBoundedDownloadBlob, MAX_IN_MEMORY_BLOB_BYTES } from './exportStageUtils';

export { exportStage, fetchBoundedDownloadBlob, MAX_IN_MEMORY_BLOB_BYTES };

function isCrossOriginHttpUrl(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  if (typeof window === 'undefined' || !window.location?.origin) return false;
  try {
    return new URL(url).origin !== window.location.origin;
  } catch {
    return false;
  }
}

function triggerAnchorDownload(href: string, filename: string, openInNewTab = false) {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  if (openInNewTab) link.target = '_blank';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

/**
 * Triggers a file download without navigating or unloading the Studio iframe (OPEND-8372).
 * - Same-origin URLs, `blob:`/`data:` URLs, and server-signed S3 attachment URLs
 *   (`attachmentReady: true`, carrying `ResponseContentDisposition: attachment`) download
 *   natively without buffering large MP4s in browser memory.
 * - Cross-origin HTTP(S) URLs without server attachment disposition (e.g. CDN-only template
 *   assets) fall back to Blob download (or `target="_blank"` if CORS disallows fetch).
 */
export function downloadExport(
  url: string,
  filename: string,
  options?: { attachmentReady?: boolean },
) {
  if (options?.attachmentReady || !isCrossOriginHttpUrl(url)) {
    triggerAnchorDownload(url, filename);
    return;
  }
  void fetchBoundedDownloadBlob(url)
    .then(blob => {
      const objectUrl = URL.createObjectURL(blob);
      triggerAnchorDownload(objectUrl, filename);
      setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    })
    .catch(() => {
      triggerAnchorDownload(url, filename, true);
    });
}

/**
 * Resolves a workspace-authenticated download URL via `api.resolveAssetDownloadUrl`
 * and initiates a safe, iframe-preserving download (OPEND-8372).
 */
export async function downloadProjectAsset(
  projectId: string | null | undefined,
  asset: Parameters<typeof api.resolveAssetDownloadUrl>[1],
  filename: string,
) {
  try {
    const resolved = await api.resolveAssetDownloadUrl(projectId, asset, filename);
    if (resolved.url) {
      downloadExport(resolved.url, filename, { attachmentReady: resolved.attachmentReady });
      return;
    }
  } catch {
    // Fall back to existing file URL via safe cross-origin Blob/new-tab handler.
  }
  const fallback = api.getAssetFileUrl(projectId, asset);
  if (fallback) downloadExport(fallback, filename);
}

export function ExportCancel({ job }: { job?: WorkflowJob }) {
  const cancel = useAppStore(s => s.cancelJob);
  const t = useI18n();
  if (!job || job.cancellable === false || (job.status !== 'running' && job.status !== 'queued')) return null;
  return <Button type="button" size="xs" variant="secondary" data-testid={`export-cancel-${job.id}`} onClick={() => void cancel(job.id)}>
    {t.exportTask.cancel}
  </Button>;
}

type VideoResult = { asset?: AssetItem; downloadName?: string; exportOptions?: StitchOptions };
type BundleResult = { downloadUrl?: string; filename?: string; exportOptions?: ProjectExportOptions };

export function ExportJobActions({ job }: { job: WorkflowJob }) {
  const { exportTask: copy, editorSave } = useI18n();
  const activeCanvas = useAppStore(s => s.activeCanvasId);
  const focus = useAppStore(s => s.requestFocusNode);
  const toast = useAppStore(s => s.pushToast);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const retry = job.status === 'error';
  const retryStitch = retry && job.kind === 'stitch';
  const canvas = useAppStore(s => retryStitch ? s.canvases[canvasKey(job.projectId, job.canvasId)] : undefined);
  const [original, setOriginal] = useState<{ id: string; options?: StitchOptions }>();
  const { id, projectId, canvasId, kind, nodeId } = job;
  useEffect(() => {
    if (!retryStitch) return;
    let current = true;
    void api.exportJobResult<VideoResult>({ id, projectId, canvasId, kind, nodeId }).then(({ result }) => {
      if (current) setOriginal({ id, options: result?.exportOptions });
    }, () => {
      // fail-open: allow a manual retry of a failed lookup
      if (current) setOriginal({ id });
    });
    return () => { current = false; };
  }, [id, projectId, canvasId, kind, nodeId, retryStitch]);
  if (!retry && job.status !== 'completed') return null;
  const saved = original?.id === job.id ? original.options : undefined;
  const plan = canvas && saved ? stitchSources(canvas, saved) : undefined;
  const blocked = retryStitch && (original?.id !== job.id || plan?.blocked);

  async function run() {
    if (locked.current || blocked) return;
    locked.current = true;
    setBusy(true);
    try {
      if (job.kind === 'export') {
        const { result } = await api.exportJobResult<BundleResult>(job);
        if (!result || (retry && !result.exportOptions)) throw new Error(copy.unavailable);
        const file = retry ? await api.exportProject(job.projectId, undefined, result.exportOptions) : result;
        if (!file.downloadUrl || !file.filename) throw new Error(copy.unavailable);
        downloadExport(file.downloadUrl, file.filename);
      } else {
        const result: VideoResult | undefined = saved && retryStitch
          ? { exportOptions: saved } : (await api.exportJobResult<VideoResult>(job)).result;
        if (!result || (retry && !result.exportOptions)) throw new Error(copy.unavailable);
        const options = result.exportOptions;
        if (retry && options) {
          const saves = useAppStore.getState().canvasSaves;
          const key = canvasKey(job.projectId, job.canvasId);
          await saves.flush(key);
          if (saves.hasUnsavedChanges(key)) throw new Error(editorSave.failed);
          const latest = await api.getCanvas(job.projectId, job.canvasId);
          if (stitchSources(latest, options).blocked) throw new Error(copy.noVisuals);
        }
        const video = retry ? await api.stitchCanvas(job.projectId, job.canvasId, options, undefined, useAppStore.getState().locale) : result;
        if (!video.asset) throw new Error(copy.unavailable);
        if (!retry || options?.downloadName || !job.nodeId) {
          const filename = options?.downloadName || result.downloadName || video.asset.name;
          await downloadProjectAsset(job.projectId, video.asset, filename);
        }
      }
    } catch (err) {
      if (!(err instanceof JobCancelledError)) toast(err instanceof Error ? err.message : copy.unavailable, 'error');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return <div className="otv-queue-actions">
    <Button size="xs" variant="secondary" disabled={busy || blocked} title={plan?.blocked ? copy.noVisuals : undefined} onClick={() => void run()} data-testid={`export-job-action-${job.id}`}>
      {retry ? copy.retry : job.kind === 'export' ? copy.bundle : copy.video}
    </Button>
    {!retry && job.nodeId && job.canvasId === activeCanvas && (
      <Button size="xs" variant="ghost" onClick={() => focus(job.nodeId!)}>{copy.locate}</Button>
    )}
  </div>;
}
