import { useNavigate } from 'react-router';
import { buildWorkspacePath } from '@/router/paths';
import { connectedStitchHint, StitchNotice } from '../common/StitchNotice';
import { ExportCancel, downloadProjectAsset, exportStage } from '../common/ExportJobActions';
import { use, useEffect, useId, useRef, useState } from 'react';
import { BRAND } from '@shared/brand';
import RiArrowLeftSLine from 'open-design-ui/icons/arrow-left-s-line';
import RiArrowRightSLine from 'open-design-ui/icons/arrow-right-s-line';
import RiArrowRightUpLine from 'open-design-ui/icons/arrow-right-up-line';
import RiDownload2Line from 'open-design-ui/icons/download-2-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from 'open-design-ui/popover';
import { Modal } from 'open-design-ui/modal';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import type { AssetItem, AssetRef, ProjectArchiveMode } from '@shared/types';
import { PortalContainer } from '../../productRoot';
import { api } from '../../api/client';
import { isCloud } from '../../api/cloud';
import { canOpenExport, planLabel, useCanvasSaveStatus, useAppStore, type ExportModalTab } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { displayNodeLabel } from '../../utils/nodeVisuals';
import { isPaidMultimodalPlan } from '../../utils/monetization';
import { AttributedOutboundLink } from '../common/AttributedOutboundLink';
import { ProjectDownload } from '../ProjectDownload';
import { SelectDropdown } from '../common/SelectDropdown';
import { LazyStyle } from '../common/LazyStyle';
import exportModalCss from './export-modal.css?inline';
import {
  EXPORT_ASPECT_RATIOS,
  exportPlan,
  exportSizes,
  fileStem,
  resolveDefaultExportAspectRatio,
  sourceVideoVersions,
  type ExportAspectRatio,
} from './exportPlan';
import { createTrackingEntryId, trackUiClick } from '../../tracking/tracert';
import { useElementViewed } from '../../tracking/useElementViewed';

function time(seconds: number) {
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
}

function Preview({ asset, url, zh }: { asset: AssetRef; url: string; zh: boolean }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span>{zh ? '无法预览，请检查素材' : 'Preview unavailable. Check the source.'}</span>;
  return asset.kind === 'image'
    ? <img src={url} alt={asset.name} onError={() => setFailed(true)} />
    : <video src={url} aria-label={asset.name} controls playsInline preload="metadata" onError={() => setFailed(true)} />;
}

export function ExportModal({ initialTab = 'video' }: { initialTab?: ExportModalTab }) {
  const t = useI18n();
  const navigate = useNavigate();
  const portalContainer = use(PortalContainer);
  const exportEnabled = useAppStore(canOpenExport);
  const filenameRef = useRef<HTMLInputElement>(null);
  const zh = useAppStore(s => s.locale === 'zh-CN');
  const project = useAppStore(s => s.getActiveProject());
  const canvas = useAppStore(s => s.getActiveCanvas());
  const projectAssets = useAppStore(s => s.projectAssets);
  const refreshProjectAssets = useAppStore(s => s.refreshProjectAssets);
  const plan = useAppStore(planLabel);
  const stitchCanvas = useAppStore(s => s.stitchCanvas);
  const saveStatus = useCanvasSaveStatus();
  const projectSync = useAppStore(s => s.syncState);
  const sync = saveStatus === 'synced' ? projectSync : saveStatus;
  const close = useAppStore(s => s.closeModal);
  const [tab, setTab] = useState<ExportModalTab>(initialTab);
  const lastSyncedTabRef = useRef<ExportModalTab>(initialTab);
  const [name, setName] = useState(() => fileStem(project?.name ?? '').slice(0, 76));
  const [destination, setDestination] = useState('local');
  const [manualRatio, setManualRatio] = useState<ExportAspectRatio | null>(null);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [jobId, setJobId] = useState<string>();
  const job = useAppStore(s => s.jobs.find(j => j.id === jobId));
  const [failed, setFailed] = useState(false);
  const [result, setResult] = useState<AssetItem>();
  const bundleJob = useAppStore(s => s.jobs.find(j => j.projectId === project?.id && j.kind === 'export' && !j.finishedAt));
  const [bundleMode, setBundleMode] = useState<ProjectArchiveMode>('full');
  const [includeSessions, setIncludeSessions] = useState(false);
  const chatHintId = useId();
  const modeGroup = useId();
  const chatLabel = zh ? '分享 Agent 对话记录' : 'Share Agent chat history';
  const [upgradeDismissed, setUpgradeDismissed] = useState(() => {
    try {
      return localStorage.getItem('opentv.firstExportUpgradeDismissed') === '1';
    } catch {
      return false;
    }
  });
  const [upgradeEntryId, setUpgradeEntryId] = useState<string>(() => createTrackingEntryId());
  const [modalViewKey] = useState<string>(() => `export_modal:${initialTab}:${createTrackingEntryId()}`);
  const [upgradeViewKey] = useState<string>(() => `export_upgrade:${upgradeEntryId}`);
  const showFirstExportUpgrade =
    useAppStore(s => s.runtimeConfig.featureFlags.pricingPageEnabled) && Boolean(result) && !upgradeDismissed && !isPaidMultimodalPlan(plan);
  useElementViewed(Boolean(project), modalViewKey, 'export_modal', 'modal', {
    option_value: initialTab,
    ...(project?.id ? { work_id: project.id } : {}),
  });
  useElementViewed(Boolean(project) && showFirstExportUpgrade, upgradeViewKey, 'export_modal', 'upgrade_banner', {
    hook_id: 'export_first_upgrade',
    entry_id: upgradeEntryId,
    ...(project?.id ? { work_id: project.id } : {}),
  });
  const dismissFirstExportUpgrade = () => {
    trackUiClick('export_modal', 'dismiss_upgrade', {
      hook_id: 'export_first_upgrade',
      entry_id: upgradeEntryId,
      ...(project?.id ? { work_id: project.id } : {}),
    });
    setUpgradeDismissed(true);
    try {
      localStorage.setItem('opentv.firstExportUpgradeDismissed', '1');
    } catch {
      // ignore storage errors
    }
  };
  const closeWithTracking = () => {
    trackUiClick('export_modal', 'dismiss', {
      option_value: tab,
      ...(project?.id ? { work_id: project.id } : {}),
    });
    close();
  };

  useEffect(() => {
    if (busy || initialTab === lastSyncedTabRef.current) return;
    lastSyncedTabRef.current = initialTab;
    setTab(initialTab);
  }, [initialTab, busy]);

  useEffect(() => {
    if (project?.id) {
      void refreshProjectAssets(project.id);
    }
  }, [project?.id, refreshProjectAssets]);

  useEffect(() => {
    if (!exportEnabled && !busy && !result) close();
  }, [exportEnabled, busy, result, close]);

  const focusedOnOpenRef = useRef(false);
  useEffect(() => {
    if (focusedOnOpenRef.current || !project || !exportEnabled) return;
    focusedOnOpenRef.current = true;
    if (filenameRef.current && !filenameRef.current.disabled) {
      filenameRef.current.focus();
    }
  }, [project, exportEnabled]);

  if (!project || (!exportEnabled && !busy && !result)) return null;
  const local = destination === 'local';
  const { sources, stills, duration, missingNodes, editors, audioCount, blocked: noSources } =
    exportPlan(canvas?.nodes ?? [], canvas, local ? undefined : destination);
  const current = Math.min(index, Math.max(0, sources.length - 1));
  const preview = result ?? sources[current];
  const audioLabel = audioCount
    ? (zh ? `混入 ${audioCount} 条音轨` : `${audioCount} audio track${audioCount === 1 ? '' : 's'}`)
    : stills ? (zh ? '无声' : 'Silent') : (zh ? '保留原声' : 'Source audio');
  const defaultRatio = resolveDefaultExportAspectRatio(canvas?.nodes ?? [], project.aspectRatio, sources);
  const ratio = manualRatio ?? defaultRatio;
  const editor = editors.find(n => n.id === destination);
  const editorLabel = editor ? displayNodeLabel(editor.data) : '';
  const stem = fileStem(name);
  const file = stem ? stem + '.mp4' : '';
  const blocked = !canvas || noSources || sync !== 'synced' || (local ? !file : !editor);
  const url = (asset: AssetRef) => api.getAssetFileUrl(project.id, asset);
  const allAssets = projectAssets[project.id] ?? [];
  const videos = allAssets.filter(a => a.kind === 'video')
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
  const finished = videos.filter(a => a.category === 'final' || a.role === 'final');
  const originals = videos.filter(a => a.category !== 'final' && a.role !== 'final');
  const groups = [
    finished.map(asset => ({ asset, download: asset.name, version: undefined })),
    sourceVideoVersions(originals),
  ];
  const canvasCount = project.canvases?.length ?? (canvas ? 1 : 0);
  const bundleStem = fileStem(project.name) || project.id;
  const bundleFilename = `${bundleStem}.opendesign-tv.zip`;

  const handleExport = async () => {
    if (busy || blocked) return;
    trackUiClick('export_modal', 'start_stitch', {
      option_value: destination === 'local' ? 'local' : 'editor_node',
      work_id: project.id,
    });
    let submittedId: string | undefined;
    setJobId(undefined);
    setBusy(true);
    setFailed(false);
    try {
      // Keep server-generated unique paths. The editable name belongs to the download only.
      const asset = await stitchCanvas({
        downloadName: local ? file : undefined, aspectRatio: ratio, clipPaths: sources.map(a => a.relativePath), nodeId: editor?.id,
        // Rendering to an editor still uses the size and frame rate shown in this dialog.
        ...(editor ? { resolution: ratio === '16:9' ? '720p' : '1080p', fps: 24 } : {}),
      }, submitted => { submittedId = submitted.id; setJobId(submitted.id); });
      if (!asset) {
        setFailed(!useAppStore.getState().jobs.some(j => j.id === submittedId && j.status === 'cancelled'));
        return;
      }
      setResult(asset);
      if (local) {
        void downloadProjectAsset(project.id, asset, file);
      }
    } finally {
      setBusy(false);
    }
  };

  const specs = [
    duration ? (zh ? '约 ' : '~') + time(Math.round(duration)) : null,
    !local && 'MP4', '24 fps', audioLabel,
  ].filter(Boolean).join(' · ');
  const action = local ? (zh ? '导出到本地' : 'Export locally') : (zh ? '更新画布节点' : 'Update canvas node');
  const modalTitle =
    tab === 'video' && result ? (zh ? '成片已导出' : 'Export complete') : t.modals.exportTitle;

  const destinationPicker = (editors.length > 0 || !local) && (
    <div className="otv-export-row">
      <span>{zh ? '导出位置' : 'Destination'}</span>
      <SelectDropdown size="md" value={destination} disabled={busy} onValueChange={setDestination}
        ariaLabel={zh ? '导出位置' : 'Destination'} testId="export-destination" options={[
          { value: 'local', label: zh ? '本地下载' : 'Local download' },
          ...editors.map(n => ({ value: n.id, label: (zh ? '画布 · ' : 'Canvas · ') + displayNodeLabel(n.data) })),
        ]} />
    </div>
  );

  const dismissDialog = () => {
    if (result) close();
    else closeWithTracking();
  };

  return (
    <>
      <LazyStyle id="export-modal" css={exportModalCss} />
      <Modal
        open
        title={<span id="export-title">{modalTitle}</span>}
        labels={{ close: t.app.close }}
        footer={null}
        className="otv-od-modal-flex otv-export"
        onOpenChange={(open) => {
          if (!open) dismissDialog();
        }}
      >
        <div
          className="otv-export-shell"
          data-testid="export-modal"
          onKeyDown={(event) => {
            if (event.key !== 'Escape') event.stopPropagation();
          }}
        >
        <div className="otv-modal-body">
          <div className="otv-export-tabs">
            <Tabs
              variant="pill"
              size="sm"
              value={tab}
              onValueChange={(value) => {
                if (busy) return;
                if (value === 'video' || value === 'bundle') setTab(value);
              }}
            >
              <TabsList aria-label={t.modals.exportTitle}>
                <TabsIndicator />
                <TabsTrigger
                  value="video"
                  disabled={busy}
                  data-testid="export-tab-video"
                >
                  {t.workspace.exportSettings}
                </TabsTrigger>
                <TabsTrigger
                  value="bundle"
                  disabled={busy}
                  data-testid="export-tab-bundle"
                >
                  {t.workspace.shareBundle}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

          {tab === 'video' ? (
            <>
              {preview ? (
                <div className="otv-export-layout">
                  <div className="otv-export-view">
                    <div className="otv-export-preview">
                      <Preview key={preview.relativePath} asset={preview} url={url(preview)} zh={zh} />
                    </div>
                    {!result && sources.length > 0 && (
                      <div className="otv-export-strip">
                        <Button type="button" variant="ghost" size="xs" aria-label={zh ? '上一镜' : 'Previous shot'}
                          disabled={current <= 0} icon={<RiArrowLeftSLine size={14} aria-hidden="true" />} onClick={() => setIndex(current - 1)} />
                        <span aria-live="polite">{zh ? '素材预览' : 'Source preview'} · {current + 1} / {sources.length}</span>
                        <Button type="button" variant="ghost" size="xs" aria-label={zh ? '下一镜' : 'Next shot'}
                          disabled={current + 1 >= sources.length} icon={<RiArrowRightSLine size={14} aria-hidden="true" />} onClick={() => setIndex(current + 1)} />
                      </div>
                    )}
                  </div>
                  <div className="otv-export-fields">
                    {result ? (
                      <>
                        <strong>{local ? file : result.name}</strong>
                        <span role="status">{local
                          ? (zh ? '已请求下载' : 'Download requested')
                          : (zh ? `已更新画布节点「${editorLabel}」` : `Updated canvas node “${editorLabel}”`)}</span>
                        <span className="otv-muted">MP4 · {result.width} × {result.height} · 24 fps</span>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          icon={<RiDownload2Line size={14} aria-hidden="true" />}
                          data-testid="export-download"
                          onClick={() => void downloadProjectAsset(project.id, result, local ? file : result.name)}
                        >
                          {local
                            ? (zh ? '重新下载' : 'Download again')
                            : (zh ? '下载 MP4' : 'Download MP4')}
                        </Button>
                        {showFirstExportUpgrade && (
                          <div
                            className="otv-card otv-card-pad"
                            style={{
                              marginTop: 'var(--od-space-10)',
                              background: 'var(--otv-grad-banner)',
                              borderColor: 'var(--otv-accent)',
                              gap: 'var(--od-space-8)',
                            }}
                            data-testid="export-first-upgrade-card"
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
                              <RiSparkling2Line size={14} style={{ color: 'var(--otv-cyan)', flexShrink: 0 }} aria-hidden="true" />
                              <strong style={{ fontSize: 'var(--od-text-sm)' }}>
                                {zh ? '本地导出免费' : 'Local export is free'}
                              </strong>
                            </div>
                            <span className="otv-muted" style={{ fontSize: 'var(--od-text-xs)' }}>
                              {zh
                                ? 'Plus 支持免密钥生成图片、视频和音频，可同时运行更多任务。'
                                : 'Plus lets you generate images, video and audio without API keys and run more tasks at once.'}
                            </span>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--od-space-6)' }}>
                              <AttributedOutboundLink
                                targetKind="billing_plan"
                                hookId="export_first_upgrade"
                                entryId={upgradeEntryId}
                                onEntryIdRotated={setUpgradeEntryId}
                                workId={project.id}
                                area="export_modal"
                                element="export_first_upgrade"
                                recommendedPlan="plus"
                                variant="primary"
                                size="sm"
                                icon={<RiArrowRightUpLine size={12} aria-hidden="true" />}
                              >
                                <span>{zh ? '升级 Plus' : 'Upgrade to Plus'}</span>
                              </AttributedOutboundLink>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={dismissFirstExportUpgrade}
                              >
                                <span>{zh ? '不再提示' : 'Dismiss'}</span>
                              </Button>
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        {destinationPicker}
                        {local ? (
                          <label className="otv-export-row">
                            <span>{zh ? '文件名' : 'File name'}</span>
                            <Input
                              size="default"
                              className="otv-export-name-input"
                              value={name}
                              maxLength={76}
                              disabled={busy}
                              ref={filenameRef}
                              data-testid="export-filename"
                              aria-invalid={!file}
                              suffix={<span className="otv-export-ext" aria-hidden="true">.mp4</span>}
                              onChange={e => setName(e.target.value)}
                              onBlur={() => setName(stem)}
                            />
                          </label>
                        ) : <span className="otv-muted">{zh ? '将更新所选节点，原文件保留在项目中。' : 'Updates the selected node and keeps the original file in the project.'}</span>}
                        <div className="otv-export-row">
                          <span>{zh ? '分辨率' : 'Resolution'}</span>
                          <SelectDropdown
                            size="md"
                            value={ratio}
                            disabled={busy}
                            onValueChange={(value) => {
                              if (value in exportSizes) {
                                setManualRatio(value as ExportAspectRatio);
                              }
                            }}
                            ariaLabel={zh ? '分辨率' : 'Resolution'}
                            testId="export-resolution"
                            options={EXPORT_ASPECT_RATIOS.map((ar) => ({
                              value: ar,
                              label: `${exportSizes[ar]} · ${ar}`,
                            }))}
                          />
                        </div>
                        <div className="otv-export-specs">{specs}</div>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <div className="otv-export-no-media" role="status">
                  <RiFilmLine size={24} aria-hidden="true" />
                  {local ? t.exportTask.emptyCanvas : connectedStitchHint(t.exportTask, sources.length, missingNodes.length)}
                  {destinationPicker}
                </div>
              )}
              {!result && !busy && missingNodes.length > 0 && (
                <StitchNotice nodes={missingNodes} hint={preview && noSources ? t.exportTask.incomplete : undefined}
                  label={local && !noSources ? t.exportTask.skipUnfinished : undefined}
                  onLocate={id => {
                    closeWithTracking();
                    const state = useAppStore.getState();
                    state.requestFocusNode(id);
                    if (state.viewMode !== 'canvas') void navigate(buildWorkspacePath(project.id, 'canvas', canvas?.id));
                  }} />
              )}
              {!result && <div className="otv-export-notice" role="status">
                {sync === 'error'
                  ? isCloud()
                    ? (zh ? '画布保存失败，请检查网络连接后重试。' : 'Save failed. Check your network connection and retry.')
                    : (zh ? '画布保存失败，请检查本地服务。' : 'Save failed. Check the local service.')
                  : sync === 'syncing' ? (zh ? '正在保存画布…' : 'Saving canvas…')
                  : !sources.length ? null
                  : failed
                    ? isCloud()
                      ? (zh ? '云端成片合成失败，请检查素材或稍后重试。' : 'Cloud export failed. Check your media assets and retry.')
                      : (zh ? '导出失败，请检查素材和本地服务后重试。' : 'Export failed. Check your files and local service, then retry.')
                  : local && !file ? (zh ? '请输入文件名。' : 'Enter a file name.')
                  : stills ? (zh ? '将图片合成为视频，每张显示 3 秒。' : 'Each image appears for 3 seconds in the video.')
                  : null}
              </div>}
            </>
          ) : (
            <div className="otv-export-bundle" data-testid="export-bundle-panel">
              <div>
                <div className="otv-export-bundle-head">
                  <strong className="otv-export-bundle-name" title={project.name}>{project.name}</strong>
                  <span>· {zh ? `全部 ${canvasCount} 张画布` : canvasCount === 1 ? '1 canvas' : `All ${canvasCount} canvases`}</span>
                  <Popover>
                    <PopoverTrigger render={
                      <Button type="button" variant="plain" className="otv-export-link" data-testid="export-import-help">
                        {zh ? '如何导入？' : 'How to import'}
                      </Button>
                    } />
                    <PopoverContent container={portalContainer} positionerClassName="otv-od-positioner"
                      className="otv-export-help" placement="bottom-end" arrow={false}>
                      <PopoverTitle>{zh ? '导入项目包' : 'Import a bundle'}</PopoverTitle>
                      <PopoverDescription>
                        {zh ? `将项目包拖入 ${BRAND.displayName} 窗口，即可继续编辑。`
                          : `Drag the bundle into ${BRAND.displayName} to continue editing.`}
                      </PopoverDescription>
                    </PopoverContent>
                  </Popover>
                </div>
                <p className="otv-export-bundle-note">
                  {zh ? '包含提示词和项目配置，自动移除本机路径。'
                    : 'Includes prompts and project settings. Local paths are automatically stripped.'}
                </p>
              </div>

              <div className="otv-export-bundle-options">
                <div
                  className="otv-export-bundle-modes"
                  role="radiogroup"
                  aria-label={zh ? '打包范围' : 'Bundle contents'}
                >
                  {(
                    [
                      {
                        id: 'full' as const,
                        title: zh ? '完整项目包' : 'Full project',
                        desc: zh ? '保留全部素材和历史版本' : 'All media and previous takes',
                      },
                      {
                        id: 'lightweight' as const,
                        title: zh ? '轻量分享包' : 'Lightweight share',
                        desc: zh
                          ? '仅保留画布引用的素材，不含历史版本'
                          : 'Referenced media only, without previous takes',
                      },
                    ] as const
                  ).map(opt => (
                    <label key={opt.id} className="otv-export-bundle-mode">
                      <input type="radio" name={modeGroup} value={opt.id}
                        data-testid={`export-bundle-mode-${opt.id}`}
                        checked={bundleMode === opt.id} onChange={() => setBundleMode(opt.id)} />
                      <strong>{opt.title}</strong>
                      <span>{opt.desc}</span>
                    </label>
                  ))}
                </div>

                <div className="otv-export-bundle-switch-row">
                  <div className="otv-export-bundle-switch-copy">
                    <strong>{chatLabel}</strong>
                    <span id={chatHintId} role="status">
                      {includeSessions && (zh ? '接收方可查看项目中的对话内容' : 'Recipients can read conversations in this project.')}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="plain"
                    role="switch"
                    aria-checked={includeSessions}
                    aria-describedby={chatHintId}
                    aria-label={chatLabel}
                    data-testid="export-bundle-include-sessions"
                    className="otv-export-switch"
                    onClick={() => setIncludeSessions((prev) => !prev)}
                  >
                    <span className="otv-export-switch-thumb" />
                  </Button>
                </div>
              </div>

              {sync !== 'synced' && (
                <div className="otv-export-notice" role="status">
                  {sync === 'error'
                    ? isCloud()
                      ? (zh ? '画布保存失败，请检查网络连接后重试。' : 'Save failed. Check your network connection and retry.')
                      : (zh ? '画布保存失败，请检查本地服务。' : 'Save failed. Check the local service.')
                    : (zh ? '正在保存画布…' : 'Saving canvas…')}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="otv-modal-footer">
          {tab === 'video' ? (
            <>
              {result ? (
                <span className="otv-muted">
                  {[
                    result.durationSec ? time(Math.round(result.durationSec)) : null,
                    result.sizeBytes ? `${(result.sizeBytes / 1048576).toFixed(1)} MB` : null,
                  ].filter(Boolean).join(' · ')}
                </span>
              ) : videos.length > 0 && (
                <Popover>
                  <PopoverTrigger render={
                    <Button type="button" variant="plain" className="otv-export-link" disabled={busy}
                      data-testid="export-project-videos">
                      {zh ? '查看项目视频' : 'View project videos'} <RiArrowRightSLine size={14} aria-hidden="true" />
                    </Button>
                  } />
                  <PopoverContent container={portalContainer} positionerClassName="otv-od-positioner"
                    className="otv-export-files" placement="top-start" arrow={false}>
                    <PopoverTitle>{zh ? '项目视频' : 'Project videos'}</PopoverTitle>
                    {groups.map((group, i) => group.length > 0 && (
                      <div key={i}>
                        <strong>{i ? (zh ? '视频素材' : 'Source videos') : (zh ? '历史成片' : 'Previous exports')}</strong>
                        {group.map(({ asset, version, download }) => {
                          const badge = version ? `${t.review.version} ${version}` : '';
                          const title = [asset.name, badge].filter(Boolean).join(' · ');
                          return (
                            <div className="otv-form-row" key={asset.id}>
                              <span className="otv-tab-label" title={title}>{asset.name}</span>
                              {badge && <span className="otv-export-version">{badge}</span>}
                              <a
                                href={url(asset)}
                                download={download}
                                aria-label={`${t.review.download} ${title}`}
                                onClick={event => {
                                  event.preventDefault();
                                  void downloadProjectAsset(project.id, asset, download);
                                }}
                              >{t.review.download}</a>
                            </div>
                          );
                        })}
                      </div>
                    ))}
                  </PopoverContent>
                </Popover>
              )}
              {result ? (
                <Button type="button" variant="primary" size="sm" onClick={close}>{zh ? '完成' : 'Done'}</Button>
              ) : (
                <>
                  <Button type="button" variant="secondary" size="sm" onClick={closeWithTracking}>
                    {busy ? t.exportTask.background : sources.length ? t.app.cancel : (zh ? '返回画布' : 'Back to canvas')}
                  </Button>
                  {busy && <ExportCancel job={job} />}
                  <Button type="button" variant="primary" size="sm" data-testid="export-confirm"
                    disabled={busy || blocked} loading={busy} onClick={handleExport}>
                    {busy ? exportStage(job, t.exportTask) : failed ? (zh ? '重试' : 'Retry') : action}
                  </Button>
                </>
              )}
            </>
          ) : (
            <>
              <span className="otv-muted otv-export-bundle-filename" title={bundleFilename}>
                {bundleFilename}
              </span>
              <Button type="button" variant="secondary" size="sm" onClick={closeWithTracking}>
                {bundleJob ? t.exportTask.background : t.app.cancel}
              </Button>
              <ProjectDownload
                projectId={project.id}
                disabled={sync !== 'synced'}
                exportOptions={{ mode: bundleMode, includeSessions }}
              />
            </>
          )}
        </div>
        </div>
      </Modal>
    </>
  );
}
