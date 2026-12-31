import { useCallback, useRef, useState } from 'react';
import { scenarioDeliveryIssues } from '../../../shared/scenario-delivery';
import type { ScenarioBundleReceipt, ScenarioCommand, ScenarioRun } from '../../../shared/scenario-runs';
import type { ScenarioDefinition } from '../../../shared/scenarios';
import type { useToast } from '../hooks/useToast';
import { useI18n } from '../i18n/I18n';
import {
  handleAdsMonetizationError,
  resolveScenarioMonetizationStudioId,
  type ScenarioMonetizationStudioId,
} from './adsMonetization';
import { reportAdsClick } from './adsTracking';
import { requestBundleDownloadLink, ScenarioApiError, verifyBundleDownloadLink } from './scenarioClient';
import { isScenarioConflictError } from './steps/stepUtils';

export type ScenarioBundleExportState = {
  status: 'idle' | 'packing' | 'downloading' | 'ready' | 'expired' | 'error';
  runId: string | null;
  bundle: ScenarioBundleReceipt | null;
  signedDownloadUrl: string | null;
  expiresAt: number | null;
  error: string | null;
};

const IDLE_EXPORT_STATE: ScenarioBundleExportState = {
  status: 'idle',
  runId: null,
  bundle: null,
  signedDownloadUrl: null,
  expiresAt: null,
  error: null,
};

export function useScenarioBundleExport({
  run,
  scenario,
  studioId,
  locale,
  mutate,
  toast,
}: {
  run: ScenarioRun | null;
  scenario: ScenarioDefinition;
  studioId?: ScenarioMonetizationStudioId;
  locale: string;
  mutate: <T>(key: string, command: ScenarioCommand, args: Record<string, unknown>) => Promise<T>;
  toast: ReturnType<typeof useToast>;
}) {
  const { t } = useI18n();
  const resolvedStudioId = studioId ?? resolveScenarioMonetizationStudioId(scenario.id);
  const [exportingBundle, setExportingBundle] = useState(false);
  const [exportReport, setExportReport] = useState<{ runId: string; bundle: ScenarioBundleReceipt } | null>(null);
  const [exportState, setExportState] = useState<ScenarioBundleExportState>(IDLE_EXPORT_STATE);
  const retryExportRef = useRef<
    ((options?: {
      poolItemIds?: string[];
      stepIds?: string[];
      activeOnly?: boolean;
      includeStandaloneHtml?: boolean;
      includeMotionSource?: boolean;
    }) => Promise<ScenarioBundleReceipt | null>) | null
  >(null);

  const triggerBrowserDownload = useCallback((href: string, filename: string) => {
    const link = document.createElement('a');
    link.href = href;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }, []);

  const runExportBundle = useCallback(
    async (
      options: {
        poolItemIds?: string[];
        stepIds?: string[];
        activeOnly?: boolean;
        includeStandaloneHtml?: boolean;
        includeMotionSource?: boolean;
      } | undefined,
      isRetry: boolean,
    ): Promise<ScenarioBundleReceipt | null> => {
      if (exportingBundle || !run) return null;
      if (!isRetry) {
        reportAdsClick('ads_workbench', 'download_package', { sceneId: scenario.id, filterValue: 'zip' });
      }
      setExportingBundle(true);
      setExportState({
        status: 'packing',
        runId: run.id,
        bundle: null,
        signedDownloadUrl: null,
        expiresAt: null,
        error: null,
      });
      try {
        const res = await mutate<{ bundle: ScenarioBundleReceipt }>(
          `export-bundle:${Date.now()}`,
          'export',
          {
            locale,
            activeOnly: options?.activeOnly ?? false,
            includeStandaloneHtml: options?.includeStandaloneHtml ?? true,
            includeMotionSource: options?.includeMotionSource ?? false,
            ...(options?.poolItemIds?.length ? { poolItemIds: options.poolItemIds } : {}),
            ...(!options?.poolItemIds?.length && options?.stepIds?.length ? { stepIds: options.stepIds } : {}),
          },
        );
        const computedIssues = res.bundle.issues ?? scenarioDeliveryIssues(run, scenario);
        const bundle: ScenarioBundleReceipt = {
          ...res.bundle,
          runId: res.bundle.runId ?? run.id,
          partial: res.bundle.partial ?? Boolean(options?.poolItemIds?.length || options?.stepIds?.length || computedIssues.length),
          issues: computedIssues,
          missingCount: res.bundle.missingCount ?? computedIssues.length,
        };
        let signedDownloadUrl = bundle.signedDownloadUrl ?? null;
        let expiresAt = typeof bundle.downloadExpiresAt === 'number' ? bundle.downloadExpiresAt : null;
        if (!signedDownloadUrl || (expiresAt !== null && expiresAt <= Date.now() + 5000)) {
          const minted = await requestBundleDownloadLink(bundle.bundleId, run.id);
          signedDownloadUrl = minted.signedDownloadUrl;
          expiresAt = minted.expiresAt;
        }
        setExportReport({ runId: run.id, bundle });
        setExportState({
          status: 'downloading',
          runId: run.id,
          bundle,
          signedDownloadUrl,
          expiresAt,
          error: null,
        });
        triggerBrowserDownload(signedDownloadUrl, bundle.filename);
        setExportState({
          status: 'ready',
          runId: run.id,
          bundle,
          signedDownloadUrl,
          expiresAt,
          error: null,
        });
        toast.showToast(
          bundle.partial ? t('Partial materials exported. Review missing and failed outputs.') : t('Export ready'),
          'info',
          'feedback',
          bundle.partial
            ? {
                key: `download-${bundle.bundleId}`,
                label: t('Download'),
                onClick: () => {
                  reportAdsClick('ads_workbench', 'download_package', { sceneId: scenario.id, filterValue: 'zip' });
                  triggerBrowserDownload(signedDownloadUrl, bundle.filename);
                },
              }
            : undefined,
        );
        return bundle;
      } catch (err) {
        const message = err instanceof Error ? err.message : t('Could not build export ZIP');
        setExportState({
          status: 'error',
          runId: run.id,
          bundle: null,
          signedDownloadUrl: null,
          expiresAt: null,
          error: message,
        });
        if (!isScenarioConflictError(err)) {
          if (!handleAdsMonetizationError(err, { sceneId: scenario.id, studioId: resolvedStudioId, modality: 'all', onRetry: () => retryExportRef.current?.(options) })) {
            toast.showToast(message, 'error', 'feedback');
          }
        }
        return null;
      } finally {
        setExportingBundle(false);
      }
    },
    [exportingBundle, locale, mutate, resolvedStudioId, run, scenario, t, toast, triggerBrowserDownload],
  );
  retryExportRef.current = options => runExportBundle(options, true);

  const handleExportBundle = useCallback(
    (options?: {
      poolItemIds?: string[];
      stepIds?: string[];
      activeOnly?: boolean;
      includeStandaloneHtml?: boolean;
      includeMotionSource?: boolean;
    }) => runExportBundle(options, false),
    [runExportBundle],
  );

  const handleDownloadCurrentBundle = useCallback(async () => {
    if (!run || !exportState.bundle || exportState.runId !== run.id) {
      await handleExportBundle();
      return;
    }
    const now = Date.now();
    let isExpired = exportState.expiresAt !== null && exportState.expiresAt <= now + 5000;
    if (!isExpired && exportState.signedDownloadUrl) {
      try {
        const status = await verifyBundleDownloadLink(exportState.signedDownloadUrl);
        if (status === 'expired') isExpired = true;
      } catch (err) {
        if (err instanceof ScenarioApiError) {
          setExportState(prev => ({ ...prev, status: 'error', error: err.message }));
          toast.showToast(err.message, 'error', 'feedback');
          return;
        }
      }
    }
    if (!isExpired && exportState.signedDownloadUrl) {
      reportAdsClick('ads_workbench', 'download_package', { sceneId: scenario.id, filterValue: 'zip' });
      setExportState(prev => ({ ...prev, status: 'downloading', error: null }));
      triggerBrowserDownload(exportState.signedDownloadUrl, exportState.bundle.filename);
      setExportState(prev => ({ ...prev, status: 'ready' }));
      return;
    }
    reportAdsClick('ads_workbench', 'download_package', { sceneId: scenario.id, filterValue: 'zip' });
    setExportState(prev => ({ ...prev, status: 'expired', error: null }));
    try {
      const minted = await requestBundleDownloadLink(exportState.bundle.bundleId, run.id);
      setExportState(prev => ({
        ...prev,
        status: 'downloading',
        signedDownloadUrl: minted.signedDownloadUrl,
        expiresAt: minted.expiresAt,
        error: null,
      }));
      triggerBrowserDownload(minted.signedDownloadUrl, minted.filename || exportState.bundle.filename);
      setExportState(prev => ({ ...prev, status: 'ready' }));
    } catch (err) {
      const message = err instanceof Error ? err.message : t('Could not refresh download link');
      setExportState(prev => ({ ...prev, status: 'error', error: message }));
      toast.showToast(message, 'error', 'feedback');
    }
  }, [exportState, handleExportBundle, run, scenario.id, t, toast, triggerBrowserDownload]);

  const scopedExportState = exportState.runId && run && exportState.runId === run.id ? exportState : null;

  return {
    exportingBundle,
    exportReport,
    scopedExportState,
    handleExportBundle,
    handleDownloadCurrentBundle,
  };
}
