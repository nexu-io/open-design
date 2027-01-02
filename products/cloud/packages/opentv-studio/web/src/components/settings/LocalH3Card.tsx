import { BRAND } from '@shared/brand';
import { visibleInterval } from '@/utils/visibleInterval';
import { animateSpinner } from '@/utils/animateSpinner';
import { useCallback, useEffect, useRef, useState } from 'react';
import RiAlertLine from 'open-design-ui/icons/alert-line';
import RiArrowDownSLine from 'open-design-ui/icons/arrow-down-s-line';
import RiArrowUpSLine from 'open-design-ui/icons/arrow-up-s-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiCloudLine from 'open-design-ui/icons/cloud-line';
import RiCpuLine from 'open-design-ui/icons/cpu-line';
import RiHardDrive2Line from 'open-design-ui/icons/hard-drive-2-line';
import RiInformationLine from 'open-design-ui/icons/information-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import RiPlugLine from 'open-design-ui/icons/plug-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiSlideshow3Line from 'open-design-ui/icons/slideshow-3-line';
import RiTerminalBoxLine from 'open-design-ui/icons/terminal-box-line';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import type { LocalH3DoctorReport } from '@shared/types';
import { folder, getHost } from '../../host';
import { api } from '../../api/client';
import {
  formatLocalH3HardwareBadge,
  formatLocalH3NcnnGuidance,
  formatLocalH3Summary,
  getLocalH3EngineModeCopy,
  getLocalH3ExternalServerCopy,
  getLocalH3SystemRequirementsCopy,
} from '../../i18n/local-h3';
import { useAppStore } from '../../store/useAppStore';
import { formatUserError } from '../../utils/errorDisplay';
import { trackUiClick } from '../../tracking/tracert';
import { LocalH3EngineModePanel } from './LocalH3EngineModePanel';
import { LocalH3ExternalServerPanel, type ExternalHttpEngine } from './LocalH3ExternalServerPanel';

type LocalH3LaunchLogState = Awaited<ReturnType<typeof api.getLocalH3Logs>>;

export function LocalH3Card() {
  const locale = useAppStore((s) => s.locale);
  const providers = useAppStore((s) => s.providers);
  const refreshProviders = useAppStore((s) => s.refreshProviders);
  const refreshModels = useAppStore((s) => s.refreshModels);
  const pushToast = useAppStore((s) => s.pushToast);

  const isZh = locale === 'zh-CN';
  const summaryLocale = isZh ? 'zh-CN' : 'en-US';
  const requirementsCopy = getLocalH3SystemRequirementsCopy(locale);
  const engineCopy = getLocalH3EngineModeCopy(locale);
  const externalCopy = getLocalH3ExternalServerCopy(locale);

  const [report, setReport] = useState<LocalH3DoctorReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [starting, setStarting] = useState(false);
  const [launchState, setLaunchState] = useState<LocalH3LaunchLogState | null>(null);
  const [showLogs, setShowLogs] = useState(false);
  const [showRequirements, setShowRequirements] = useState(true);
  const [selectedReqPlatform, setSelectedReqPlatform] = useState<'darwin' | 'win32' | 'linux' | null>(null);
  const [engineModeOverride, setEngineModeOverride] = useState<'standard' | 'h3-ncnn' | null>(null);
  const [ncnnRoughMode, setNcnnRoughMode] = useState<0 | 2>(2);
  const [useCnMirror, setUseCnMirror] = useState(isZh);
  const [modelFolder, setModelFolder] = useState<string>();
  const chooseFolder = async () => {
    const picked = await getHost().invoke<string | null>(folder, 'selectFolder');
    if (!picked.ok) pushToast(isZh ? '无法选择文件夹' : 'Could not select folder', 'error');
    else if (picked.data) setModelFolder(picked.data);
  };
  const cancel = async () => {
    try {
      await api.cancelLocalH3();
      await loadLaunchLogs();
    } catch {
      pushToast(isZh ? '取消安装失败' : 'Could not cancel setup', 'error');
    }
  };
  const pollCountRef = useRef(0);
  const wasLaunchingRef = useRef(false);
  const logPreRef = useRef<HTMLPreElement | null>(null);

  const loadStatus = useCallback(async (refresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const next = await api.getLocalH3Status(refresh);
      setReport(next);
    } catch (err) {
      setError(formatUserError(err instanceof Error ? err.message : String(err), useAppStore.getState().locale));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadLaunchLogs = useCallback(async () => {
    try {
      const next = await api.getLocalH3Logs();
      setLaunchState(next);
      if (next.running) {
        setShowLogs(true);
      }
      if (wasLaunchingRef.current && !next.running) {
        // Setup just finished installing/starting — re-probe live services & refresh models immediately
        await loadStatus(true);
        await Promise.all([refreshProviders(), refreshModels()]);
      }
      wasLaunchingRef.current = next.running;
    } catch {
      // ignore transient poll failures
    }
  }, [loadStatus, refreshModels, refreshProviders]);

  useEffect(() => {
    void loadStatus(false);
    void loadLaunchLogs();
  }, [loadLaunchLogs, loadStatus]);

  useEffect(() => {
    if (showLogs && logPreRef.current) {
      logPreRef.current.scrollTop = logPreRef.current.scrollHeight;
    }
  }, [showLogs, launchState?.lines]);

  useEffect(() => {
    if (!launchState?.running) return;
    pollCountRef.current = 0;
    return visibleInterval(() => {
      pollCountRef.current += 1;
      void loadLaunchLogs();
      if (pollCountRef.current % 3 === 0) {
        void loadStatus(true);
      }
    }, 2000, null);
  }, [launchState?.running, loadLaunchLogs, loadStatus]);

  const localProvider = providers.find((p) => p.kind === 'local-video' && p.enabled);
  const runningService = report?.services.find((s) => s.running);
  const h3cService = report?.services.find((s) => s.engine === 'h3c');
  const h3NcnnService = report?.services.find((s) => s.engine === 'h3-ncnn');
  const isNcnnDefault = report?.recommendedEngine === 'h3-ncnn';
  const activeMode: 'standard' | 'h3-ncnn' = engineModeOverride ?? (isNcnnDefault ? 'h3-ncnn' : 'standard');
  const isNcnnSelected = activeMode === 'h3-ncnn';
  const isRunning = Boolean(report?.activeEndpoint || runningService);
  const isLaunching = Boolean(starting || launchState?.running);
  const manualStart = !isNcnnSelected && report?.recommendedEngine === 'freevideo' &&
    (report.hardware.platform !== 'win32' || report.hardware.arch !== 'x64');
  const isReadyRunning = isRunning && !isLaunching && (!isNcnnSelected || Boolean(h3NcnnService?.running));
  const setupEnabled = useAppStore(s => s.runtimeConfig.killSwitches?.localH3Install !== false);
  const canStart = setupEnabled && (Boolean(report?.canRunLocally) || isNcnnSelected) && !manualStart && !isReadyRunning;
  const activeWeightService = isNcnnSelected ? h3NcnnService : h3cService;
  const canInstallWeights = canStart && (report?.recommendedEngine === 'h3c' || isNcnnSelected);
  const isEngineReadyMissingWeights = Boolean(
    canInstallWeights && !isLaunching && activeWeightService?.installed && !activeWeightService.weightsReady,
  );
  const isLowDiskForWeights = Boolean(
    canInstallWeights && !isLaunching &&
    ((!modelFolder && activeWeightService?.lowDisk) || launchState?.failureReason === 'disk'),
  );
  const showNcnnGuidance = Boolean(
    isNcnnSelected && !isLaunching && !h3NcnnService?.running,
  );
  const ncnnGuidance = formatLocalH3NcnnGuidance(summaryLocale, {
    isLowDisk: isLowDiskForWeights,
    installed: Boolean(h3NcnnService?.installed),
  });
  const launchFailed = Boolean(
    !isLaunching && !isRunning && launchState?.failureReason !== 'cancelled' && launchState?.exitCode !== null && launchState?.exitCode !== undefined && launchState.exitCode !== 0,
  );
  const issue = isLowDiskForWeights ? (isZh ? '磁盘空间不足' : 'Low disk space') : undefined;
  const activeEngine = isNcnnSelected && h3NcnnService?.running ? 'h3-ncnn' : (report?.activeEngine ?? runningService?.engine);
  const activeEndpoint = isNcnnSelected && h3NcnnService?.endpoint ? h3NcnnService.endpoint : (report?.activeEndpoint ?? runningService?.endpoint);

  const handleConnect = async () => {
    if (!activeEndpoint && !activeEngine) return;
    trackUiClick('settings_local_h3', 'connect_local_h3', {
      option_value: activeEngine ?? 'local',
    });
    setConnecting(true);
    try {
      const res = await api.connectLocalH3({
        baseUrl: activeEndpoint,
        engine: activeEngine,
        ...(activeEngine === 'h3-ncnn' ? { roughMode: ncnnRoughMode } : {}),
      });
      setReport(res.report);
      await Promise.all([refreshProviders(), refreshModels()]);
      pushToast(
        isZh
          ? `已接入本地 MiniMax H3 (${activeEngine ?? 'local'})`
          : `Connected local MiniMax H3 (${activeEngine ?? 'local'})`,
        'success',
      );
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : isZh ? '接入本地服务失败' : 'Failed to connect local service',
        'error',
      );
    } finally {
      setConnecting(false);
    }
  };

  const handleExternalConnect = async (input: {
    baseUrl: string;
    engine: ExternalHttpEngine;
    apiKey?: string;
  }): Promise<boolean> => {
    trackUiClick('settings_local_h3', 'connect_local_h3', {
      option_value: input.engine,
    });
    setConnecting(true);
    try {
      const res = await api.connectLocalH3({
        baseUrl: input.baseUrl,
        engine: input.engine,
        ...(input.apiKey ? { apiKey: input.apiKey } : {}),
        verify: true,
      });
      setReport(res.report);
      await Promise.all([refreshProviders(), refreshModels()]);
      pushToast(`${externalCopy.connectedToast} (${input.engine})`, 'success');
      return true;
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : externalCopy.connectFailedToast,
        'error',
      );
      return false;
    } finally {
      setConnecting(false);
    }
  };

  const handleStop = async () => {
    try {
      await api.stopLocalH3();
      await Promise.all([loadStatus(true), loadLaunchLogs()]);
    } catch (err) {
      pushToast(formatUserError(String(err), locale), 'error');
    }
  };

  const handleStartScript = async () => {
    setStarting(true);
    try {
      const engineParam = isNcnnSelected
        ? 'h3-ncnn'
        : report?.recommendedEngine === 'comfyui' ||
            report?.recommendedEngine === 'freevideo' ||
            report?.recommendedEngine === 'h3c'
          ? report.recommendedEngine
          : 'auto';
      trackUiClick('settings_local_h3', 'start_local_h3', {
        option_value: engineParam,
      });
      const res = await api.startLocalH3({
        mirror: useCnMirror ? 'cn' : 'default',
        engine: engineParam,
        ...((engineParam === 'h3c' || engineParam === 'h3-ncnn') && modelFolder ? { modelFolder } : {}),
        ...(engineParam === 'h3-ncnn' ? { roughMode: ncnnRoughMode } : {}),
      });
      setShowLogs(true);
      wasLaunchingRef.current = true;
      await loadLaunchLogs();
      pushToast(
        res.alreadyRunning
          ? isZh
            ? '本地 MiniMax H3 正在后台下载/启动中，下方可实时查看进度'
            : 'Local MiniMax H3 is already installing/starting in background.'
          : isZh
            ? '已开始后台安装/启动本地 MiniMax H3，下方将实时刷新进度与日志'
            : 'Started local MiniMax H3 in background; live progress is shown below.',
        'info',
      );
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : isZh ? '启动失败' : 'Failed to start H3',
        'error',
      );
    } finally {
      setStarting(false);
    }
  };

  return (
    <div
      className="otv-card otv-card-pad"
      style={{ background: 'var(--otv-surface-2)', gap: 'var(--od-space-12)' }}
      data-testid="local-h3-card"
    >
      {/* Header Row */}
      <div className="otv-form-row" style={{ flexWrap: 'wrap', gap: 'var(--od-space-10)', alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 280px', minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-8)', flexWrap: 'wrap' }}>
            <RiSlideshow3Line size={15} className="otv-accent-text" />
            <strong style={{ fontSize: 'var(--od-text-base, var(--otv-body-size))' }}>
              {isZh ? '本地免费部署 MiniMax H3' : 'Local MiniMax H3 (Free)'}
            </strong>
            {report && (
              <span
                className={`otv-badge ${
                  isLaunching
                    ? 'otv-badge-warning'
                    : isReadyRunning
                      ? 'otv-badge-success'
                      : isLowDiskForWeights || (isEngineReadyMissingWeights && !launchFailed)
                        ? 'otv-badge-warning'
                        : launchFailed
                          ? 'otv-badge-danger'
                          : report.canRunLocally
                            ? 'otv-badge-cyan'
                            : 'otv-badge-gold'
                }`}
              >
                {isLaunching
                  ? isZh
                    ? `安装 / 启动中${launchState?.progressPercent !== undefined ? ` · ${launchState.progressPercent}%` : '...'}`
                    : `Installing / Starting${launchState?.progressPercent !== undefined ? ` · ${launchState.progressPercent}%` : '...'}`
                  : isReadyRunning
                    ? isZh
                      ? `运行中 · ${activeEngine}`
                      : `Running · ${activeEngine}`
                    : issue ?? (launchFailed
                      ? isZh
                        ? `启动异常 (code ${launchState?.exitCode})`
                        : `Launch failed (${launchState?.exitCode})`
                      : isEngineReadyMissingWeights
                        ? isNcnnSelected
                          ? engineCopy.portableMissingWeightsBadge
                          : isZh
                            ? '引擎已编译 · 缺模型权重'
                            : 'Engine Ready · Weights Missing'
                        : isNcnnSelected
                          ? engineCopy.lowVramReadyBadge
                          : report.canRunLocally
                            ? isZh
                              ? '硬件达标 · 未启动'
                              : 'Ready · Stopped'
                            : isZh
                              ? '推荐使用云端'
                              : 'Cloud Recommended')}
              </span>
            )}
            {localProvider && isReadyRunning && (
              <span className="otv-badge otv-badge-success">
                {isZh ? `已接入 ${BRAND.displayName}` : 'Connected'}
              </span>
            )}
          </div>
          <div
            className="otv-muted"
            data-testid="local-h3-summary"
            style={{ fontSize: 'var(--od-text-sm)', marginTop: 'var(--od-space-3, var(--otv-compact-gap))', overflowWrap: 'anywhere' }}
          >
            {loading && !report
              ? isZh
                ? '正在检测本机显卡、内存与本地推理服务...'
                : 'Probing local GPU, memory, and inference services...'
              : error
                ? error
                : isReadyRunning && localProvider
                  ? isZh
                    ? `本地 MiniMax H3 推理引擎与完整权重已就绪并接入 ${BRAND.displayName}，可直接回画布免费生成视频。`
                    : `Local MiniMax H3 engine and full weights are ready and connected to ${BRAND.displayName} — generate locally at $0.`
                  : report
                    ? formatLocalH3Summary(report, summaryLocale)
                    : null}
          </div>
        </div>

        {/* Action Buttons */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-8)', flexWrap: 'wrap' }}>
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={loading}
            icon={<RiRefreshLine size={13} aria-hidden="true" />}
            onClick={() => {
              void loadStatus(true);
              void loadLaunchLogs();
            }}
            data-testid="local-h3-rescan-btn"
          >
            <span>{isZh ? '重新检测' : 'Re-scan'}</span>
          </Button>

          {launchState?.managed && (
            <Button type="button" variant="secondary" size="md" onClick={() => void handleStop()}>
              {isZh ? '停止本地 H3' : 'Stop local H3'}
            </Button>
          )}

          {setupEnabled && report && isReadyRunning && (
            <Button
              type="button"
              variant={localProvider ? 'secondary' : 'primary'}
              size="md"
              disabled={connecting}
              icon={
                localProvider ? (
                  <RiCheckLine size={13} aria-hidden="true" />
                ) : (
                  <RiPlugLine size={13} aria-hidden="true" />
                )
              }
              onClick={() => void handleConnect()}
              data-testid="local-h3-connect-btn"
            >
              <span>
                {connecting
                  ? isZh
                    ? '同步中...'
                    : 'Syncing...'
                  : localProvider
                    ? isZh
                      ? '已就绪 · 刷新模型'
                      : 'Ready · Refresh'
                    : isZh
                      ? '一键接入本地服务'
                      : 'Connect Local Service'}
              </span>
            </Button>
          )}

          {manualStart && !isRunning && (
            <span className="otv-muted">{isZh ? '请先打开 FreeVideo 或 ComfyUI，再重新扫描。' : 'Start FreeVideo or ComfyUI, then rescan.'}</span>
          )}
          {canStart && (
            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={isLaunching}
              icon={
                isLaunching ? (
                  <RiLoader4Line ref={animateSpinner} size={13} className="otv-spin" aria-hidden="true" />
                ) : (
                  <RiPlayLine size={13} aria-hidden="true" />
                )
              }
              onClick={() => void handleStartScript()}
              data-testid="local-h3-start-btn"
            >
              <span>
                {isLaunching
                  ? isZh
                    ? `后台安装 / 启动中${launchState?.progressPercent !== undefined ? ` (${launchState.progressPercent}%)` : '...'}`
                    : `Starting${launchState?.progressPercent !== undefined ? ` (${launchState.progressPercent}%)` : '...'}`
                  : launchFailed
                    ? isZh
                      ? '重试一键启动'
                      : 'Retry Launch'
                    : isEngineReadyMissingWeights && !isLowDiskForWeights
                      ? isZh
                        ? '下载权重并启用'
                        : 'Download Weights'
                      : isNcnnSelected
                        ? engineCopy.oneClickDownloadCta
                        : isZh
                          ? '启动本地 H3'
                          : 'Launch Local H3'}
              </span>
            </Button>
          )}
        </div>
      </div>

      {/* Hardware & Runtime Badges */}
      {report && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-8)', flexWrap: 'wrap' }}>
          <span className="otv-badge" data-testid="local-h3-gpu-badge">
            <RiCpuLine size={11} />
            <span>{formatLocalH3HardwareBadge(report.hardware, summaryLocale)}</span>
          </span>
          <span className="otv-badge">
            <RiHardDrive2Line size={11} />
            <span>
              {isZh
                ? `可用磁盘 ${report.hardware.freeDiskGb} GB`
                : `Free SSD ${report.hardware.freeDiskGb} GB`}
            </span>
          </span>
          {activeEndpoint && (
            <span className="otv-badge otv-badge-cyan" style={{ fontFamily: 'var(--otv-font-mono)' }}>
              {activeEndpoint}
            </span>
          )}
        </div>
      )}

      {/* Inference Engine Mode Switcher & Low-VRAM Selling Point */}
      {report && (
        <LocalH3EngineModePanel
          report={report}
          engineCopy={engineCopy}
          isNcnnDefault={isNcnnDefault}
          isNcnnSelected={isNcnnSelected}
          ncnnRoughMode={ncnnRoughMode}
          onSelectMode={setEngineModeOverride}
          onSelectRoughMode={setNcnnRoughMode}
        />
      )}

      {/* Quick-connect existing BYO local / LAN HTTP server (Tela / SGLang / ComfyUI) */}
      {report && (
        <LocalH3ExternalServerPanel
          copy={externalCopy}
          initialUrl={
            localProvider?.baseUrl && /^https?:\/\//i.test(localProvider.baseUrl)
              ? localProvider.baseUrl
              : report.services.find((s) => s.engine === 'tela' && s.running)?.endpoint
          }
          connecting={connecting}
          onConnect={handleExternalConnect}
        />
      )}

      {report && (issue || isEngineReadyMissingWeights || showNcnnGuidance) && (
        <div
          data-testid="local-h3-guidance"
          role="status"
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 'var(--od-space-8)',
            padding: 'var(--od-space-10) var(--od-space-12)',
            borderRadius: 'var(--otv-radius-sm)',
            background: 'var(--otv-inset)',
            border: '1px solid var(--otv-border-subtle)',
            fontSize: 'var(--od-text-sm)',
            lineHeight: 1.5,
          }}
        >
          <RiAlertLine
            size={15}
            style={{ marginTop: 'var(--od-space-2)', flexShrink: 0, color: 'var(--otv-warning)' }}
            aria-hidden="true"
          />
          <div className="otv-muted" style={{ minWidth: 0, flex: 1, overflowWrap: 'anywhere' }}>
            {isNcnnSelected ? (
              ncnnGuidance
            ) : isLowDiskForWeights ? (
              isZh
                ? 'FL2VA 权重约 135 GB。请预留 140 GB（含缓存），或选择外接盘上的模型文件夹。'
                : 'Allow 140 GB including cached files for FL2VA, or choose a model folder on an external drive.'
            ) : isZh ? (
              <>
                <code>h3.c</code> 原生 Metal 推理引擎已编译就绪，尚缺 <code>MiniMax-H3</code> 模型权重（约 135 GB）。点击上方「下载权重并启用」即可自动断点续传下载。
              </>
            ) : (
              <>
                Native Metal <code>h3.c</code> binary is compiled and ready; waiting for <code>MiniMax-H3</code> weights (~135 GB). Click Download Weights above to fetch with resume support.
              </>
            )}
          </div>
        </div>
      )}

      {/* Hardware insufficient friendly inline fallback note (no modal / no nag) */}
      {report && !report.canRunLocally && !isNcnnSelected && report.recommendationCode !== 'apple_h3c_os_unsupported' && (
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 'var(--od-space-8)',
            padding: 'var(--od-space-10) var(--od-space-12)',
            borderRadius: 'var(--otv-radius-sm)',
            background: 'var(--otv-inset)',
            fontSize: 'var(--od-text-sm)',
          }}
        >
          <RiCloudLine size={15} style={{ marginTop: 'var(--od-space-2)', flexShrink: 0 }} className="otv-accent-text" />
          <div className="otv-muted">
            {isZh ? (
              <>
                本机暂未达到本地运行门槛（建议 <strong>NVIDIA &gt;= 8GB 显存 Compute 8.0+</strong> 或{' '}
                <strong>Apple Silicon &gt;= 24GB 统一内存</strong>）。你可以直接使用云端{' '}
                <code>minimax/h3-developer</code>（约 <strong>$0.015/s</strong>），无需本地部署。
              </>
            ) : (
              <>
                This machine is below the recommended local threshold (<strong>NVIDIA &gt;= 8GB VRAM SM 8.0+</strong>{' '}
                or <strong>Apple Silicon &gt;= 24GB unified RAM</strong>). You can seamlessly use cloud{' '}
                <code>minimax/h3-developer</code> (<strong>$0.015/s</strong>) with zero local setup.
              </>
            )}
          </div>
        </div>
      )}

      {/* Live background launch progress & terminal tail */}
      {launchState && (launchState.running || launchState.lines.length > 0) && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--od-space-6)',
            padding: 'var(--od-space-10) var(--od-space-12)',
            borderRadius: 'var(--otv-radius-sm)',
            background: 'var(--otv-inset)',
            fontSize: 'var(--od-text-xs)',
          }}
        >
          <div className="otv-form-row" style={{ gap: 'var(--od-space-8)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-6)', minWidth: 0 }}>
              {launchState.running ? (
                <RiLoader4Line ref={animateSpinner} size={12} className="otv-spin otv-accent-text" />
              ) : (
                <RiTerminalBoxLine size={12} className="otv-subtle" />
              )}
              <span style={{ fontWeight: 600 }}>
                {launchState.running
                  ? isZh
                    ? `后台正在安装 / 启动本地 H3${launchState.progressPercent !== undefined ? `（${launchState.progressPercent}%）` : '…'}`
                    : `Installing / starting local H3 in background${launchState.progressPercent !== undefined ? ` (${launchState.progressPercent}%)` : '...'}`
                  : isZh
                    ? '最近一次后台启动日志'
                    : 'Latest background launch log'}
              </span>
              {launchState.running && launchState.progressDetail && (
                <span className="otv-subtle" style={{ fontFamily: 'var(--otv-font-mono)', fontSize: 'var(--od-text-xs)' }}>
                  {launchState.progressDetail}
                </span>
              )}
            </div>
            {launchState.cancellable && (
              <Button type="button" variant="secondary" size="sm" data-testid="local-h3-cancel-btn"
                onClick={() => void cancel()}>
                {launchState.progressDetail === 'Waiting for FreeVideo'
                  ? (isZh ? '停止等待' : 'Stop waiting')
                  : (isZh ? '取消安装' : 'Cancel setup')}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setShowLogs((v) => !v)}
            >
              <span>{showLogs ? (isZh ? '收起日志' : 'Hide log') : isZh ? '展开日志' : 'Show log'}</span>
              {showLogs ? <RiArrowUpSLine size={12} aria-hidden="true" /> : <RiArrowDownSLine size={12} aria-hidden="true" />}
            </Button>
          </div>
          {launchState.running && launchState.progressPercent !== undefined && (
            <div
              style={{
                height: 4,
                borderRadius: 'var(--r5)',
                background: 'var(--otv-border-subtle)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${launchState.progressPercent}%`,
                  height: '100%',
                  background: 'var(--otv-accent)',
                  transition: 'width 300ms ease',
                }}
              />
            </div>
          )}
          {showLogs && launchState.lines.length > 0 && (
            <pre
              ref={logPreRef}
              className="otv-code-block"
              style={{
                margin: 0,
                maxHeight: 160,
                overflowY: 'auto',
                fontSize: 'var(--od-text-xs)',
                lineHeight: 1.45,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-all',
              }}
            >
              {launchState.lines.slice(-12).join('\n')}
            </pre>
          )}
        </div>
      )}

      {canStart && (
        <div className="otv-form-row" style={{ flexWrap: 'wrap' }}>
          {canInstallWeights && getHost().available(folder) && (
            <>
              <Button type="button" variant="secondary" size="sm" disabled={isLaunching}
                data-testid="local-h3-folder" onClick={() => void chooseFolder()}>
                {isZh ? '选择模型文件夹' : 'Choose model folder'}
              </Button>
              {modelFolder && <span className="otv-muted" style={{ overflowWrap: 'anywhere' }}>{modelFolder}</span>}
            </>
          )}
          <Checkbox
            className="otv-muted"
            checked={useCnMirror}
            disabled={isLaunching}
            onChange={(e) => setUseCnMirror(e.target.checked)}
            data-testid="local-h3-cn-mirror-toggle"
          >
            {isZh ? '国内镜像' : 'China mirror'}
          </Checkbox>
        </div>
      )}

      {/* Multi-language official & bundled engine system requirements */}
      {(() => {
        const detectedPlatform = report?.hardware.platform ?? 'darwin';
        const activePlatform = selectedReqPlatform ?? detectedPlatform;
        const activeSpec =
          requirementsCopy.platforms.find((p) => p.platform === activePlatform) ??
          requirementsCopy.platforms[0];
        return (
          <div className="otv-h3-reqs" data-testid="local-h3-requirements">
            <div className="otv-h3-reqs-header">
              <span className="otv-h3-reqs-title">
                <RiInformationLine size={13} aria-hidden="true" />
                <span>{requirementsCopy.title}</span>
              </span>
              <div className="otv-h3-reqs-controls">
                {showRequirements && (
                  <Tabs
                    variant="text"
                    size="mini"
                    value={activeSpec.platform}
                    onValueChange={(value) =>
                      setSelectedReqPlatform(value as 'darwin' | 'win32' | 'linux')
                    }
                  >
                    <TabsList className="otv-h3-reqs-tabs" aria-label={requirementsCopy.title}>
                      {requirementsCopy.platforms.map((item) => {
                        const isCurrent = report?.hardware.platform === item.platform;
                        return (
                          <TabsTrigger
                            key={item.platform}
                            value={item.platform}
                            data-testid={`local-h3-reqs-tab-${item.platform}`}
                            className="otv-h3-reqs-tab"
                          >
                            {isCurrent && <span className="otv-h3-reqs-dot" aria-hidden="true" />}
                            <span>{item.tabLabel}</span>
                          </TabsTrigger>
                        );
                      })}
                    </TabsList>
                  </Tabs>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-testid="local-h3-requirements-toggle"
                  aria-expanded={showRequirements}
                  onClick={() => setShowRequirements((prev) => !prev)}
                >
                  <span>{showRequirements ? requirementsCopy.collapseLabel : requirementsCopy.expandLabel}</span>
                  {showRequirements ? (
                    <RiArrowUpSLine size={12} aria-hidden="true" />
                  ) : (
                    <RiArrowDownSLine size={12} aria-hidden="true" />
                  )}
                </Button>
              </div>
            </div>

            {showRequirements && (
              <>
                <div className="otv-h3-reqs-table-wrap" data-platform={activeSpec.platform}>
                  <table className="otv-h3-reqs-table">
                    <thead>
                      <tr>
                        <th scope="col">{requirementsCopy.columns.item}</th>
                        <th scope="col">{requirementsCopy.columns.minimum}</th>
                        <th scope="col">{requirementsCopy.columns.recommended}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeSpec.rows.map((row) => (
                        <tr key={row.key}>
                          <th scope="row">{row.label}</th>
                          {row.recommended !== undefined ? (
                            <>
                              <td>{row.minimum}</td>
                              <td>{row.recommended}</td>
                            </>
                          ) : (
                            <td colSpan={2}>{row.minimum}</td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="otv-h3-reqs-cloud-note">
                  <RiCloudLine size={13} aria-hidden="true" style={{ flexShrink: 0, marginTop: 'var(--od-space-2)' }} />
                  <span>{requirementsCopy.cloudNote}</span>
                </div>
              </>
            )}
          </div>
        );
      })()}
    </div>
  );
}
