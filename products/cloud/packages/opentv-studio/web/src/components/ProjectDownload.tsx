import { ExportCancel, downloadExport, exportStage } from './common/ExportJobActions';
import { useState } from 'react';
import RiDownload2Line from 'open-design-ui/icons/download-2-line';
import { Button } from 'open-design-ui/button';
import type { MissingArchiveAsset, ProjectExportOptions } from '@shared/types';
import { MissingAssetsDialog } from './modals/MissingAssetsDialog';
import { api, ApiError, JobCancelledError } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { useI18n } from '../store/useI18n';
import { trackUiClick } from '../tracking/tracert';

export function ProjectDownload({ projectId, projectLabel, disabled, exportOptions }: {
  projectId: string;
  projectLabel?: string;
  disabled?: boolean;
  exportOptions?: ProjectExportOptions;
}) {
  const t = useI18n();
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [missing, setMissing] = useState<{ items: MissingArchiveAsset[]; options?: ProjectExportOptions } | null>(null);
  const [jobId, setJobId] = useState<string>();
  const locale = useAppStore(s => s.locale);
  const pushToast = useAppStore(s => s.pushToast);
  const job = useAppStore(s => s.jobs.find(j => j.projectId === projectId && j.kind === 'export' && !j.finishedAt && (!busy || j.id === jobId)));
  const label = locale === 'zh-CN' ? '下载项目包' : 'Download bundle';

  async function download(options = exportOptions) {
    if (disabled) {
      setMissing(null);
      setErrorMessage(null);
      pushToast(locale === 'zh-CN' ? '请等画布保存后再打包。' : 'Wait for the canvas to finish saving before exporting.', 'warning');
      return;
    }
    trackUiClick(projectLabel ? 'projects' : 'export_modal', 'download_bundle', {
      work_id: projectId,
    });
    setJobId(undefined);
    setErrorMessage(null);
    setBusy(true);
    try {
      const { downloadUrl, filename } = await api.exportProject(projectId, undefined, options, j => setJobId(j.id));
      setMissing(null);
      setErrorMessage(null);
      downloadExport(downloadUrl, filename);
      if (downloadUrl.startsWith('blob:')) {
        setTimeout(() => URL.revokeObjectURL(downloadUrl), 60_000);
      }
    } catch (error) {
      if (error instanceof JobCancelledError || (error instanceof Error && error.name === 'AbortError')) return;
      if (error instanceof ApiError && error.status === 409) {
        const body = error.body as { code?: string; missingAssets?: MissingArchiveAsset[] } | undefined;
        if (body?.code === 'missing_archive_assets' && body.missingAssets?.length) {
          setMissing({ items: body.missingAssets, options });
          return;
        }
      }
      setMissing(null);
      const message =
        error instanceof Error && error.message.trim()
          ? error.message
          : locale === 'zh-CN'
            ? '项目包导出失败，请稍后重试'
            : 'Export failed. Please try again.';
      setErrorMessage(message);
      pushToast(message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const progress = busy || job ? exportStage(job, t.exportTask) : undefined;
  const trigger = projectLabel ? (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      title={t.home.exportProject}
      aria-label={`${t.home.exportProject} ${projectLabel}`}
      disabled={disabled || busy || Boolean(job)}
      onClick={() => void download()}
      icon={progress ? <span>{progress}</span> : <RiDownload2Line size={13} aria-hidden="true" />}
    />
  ) : (
    <Button
      data-testid="export-bundle-download"
      type="button"
      variant="primary"
      size="sm"
      disabled={disabled || busy || Boolean(job)}
      onClick={() => void download()}
      icon={<RiDownload2Line size={14} aria-hidden="true" />}
    >
      <span>{progress ?? label}</span>
    </Button>
  );
  return (
    <>
      {trigger}
      <ExportCancel job={job} />
      {errorMessage && !projectLabel && (
        <span className="otv-export-error" role="alert" style={{ color: 'var(--od-color-danger, #dc2626)', fontSize: 'var(--od-text-xs)' }}>
          {errorMessage}
        </span>
      )}
      {missing && (
        <MissingAssetsDialog items={missing.items} busy={busy}
          onClose={() => setMissing(null)} onRetry={() => void download(missing.options)} />
      )}
    </>
  );
}
