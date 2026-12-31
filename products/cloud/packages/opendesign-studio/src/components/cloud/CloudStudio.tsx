// The hosted frame loads the app without the Next layout.
import { CloudTooltip } from './CloudTooltip';
import 'open-design-ui/styles.css';
import { Maximize, Minimize, RefreshCw } from '../../shims/lucide-icons';
import { Button } from 'open-design-ui/button';
import {
  RiArrowDownSLine, RiCloseLine, RiMoreLine, RiArrowLeftLine, RiCameraLine, RiCodeLine, RiComputerLine,
  RiDownloadLine, RiEyeLine, RiFileCodeLine, RiFileTextLine, RiHistoryLine,
  RiImageLine, RiLayoutGridLine, RiPencilLine, RiShareForwardLine,
  RiSidebarFoldLine, RiSidebarUnfoldLine, RiSmartphoneLine, RiTabletLine,
} from 'open-design-ui/icons';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type Ref } from 'react';
import { PresenceBar } from '../../collab/PresenceBar';
import { CloudProjectActions } from '../../collab/CloudProjectActions';
import { cloudProjectAccess } from '../../collab/cloud-project';
import { useI18n } from '../../i18n';
import { navigate } from '../../router';
import { CloudForkAction } from '../AppChromeHeader';
import { workbenchHost } from '../../platform/hosted-runtime';
import type { CloudEditorProps } from '../FileViewer';
import { CloudSharePanel } from '../share/CloudSharePanel';
import { CloudPilotSlot } from './CloudPilot';
import { CloudToolbarButton, CloudToolbarMenu, useCloudToolbar } from './CloudToolbarButton';
import { CloudExportMenu, type CloudExportMenuProps } from './CloudExportMenu';
import { CloudVersionList, type CloudVersionListProps } from './CloudVersionList';
import { getCloudVisualEditCopy } from './visual-edit-copy';
import styles from './CloudEditor.module.css';

export type CloudPanel = 'inspect' | 'comments';
export type CloudViewportPreset = 'desktop' | 'tablet' | 'mobile';
export type CloudZoomPreset = 'fit' | 50 | 75 | 100 | 125 | 150;

const ZOOM_PRESETS: readonly CloudZoomPreset[] = ['fit', 50, 75, 100, 125, 150];

type StudioProps = Pick<CloudEditorProps, 'cloud' | 'state' | 'comments' | 'source' | 'onReload'> & {
  onSourceChange: (source: boolean) => boolean | void;
  editorRef: Ref<HTMLElement>;
  visualHistoryRef?: Ref<HTMLDivElement>;
  onFilesOpenChange: (open: boolean) => void;
  companion: boolean;
  embedded: boolean;
  browserFullscreen?: boolean;
  onToggleBrowserFullscreen?: () => void;
  theme?: 'dark' | 'light';
  onToggleFullscreen?: () => void;
  onSelectFile: (path: string) => void | boolean;
  manifest: CloudEditorProps['cloud']['project']['filesManifest'];
  path?: string;
  panel?: CloudPanel;
  renderDrawer?: (openFile: (path: string) => void) => ReactNode;
  filesView?: boolean;
  onFilesViewChange?: (open: boolean) => boolean | void;
  viewport?: CloudViewportPreset;
  onViewportChange?: (next: CloudViewportPreset) => void;
  zoom?: CloudZoomPreset;
  onZoomChange?: (next: CloudZoomPreset) => void;
  onCaptureScreenshot?: () => void;
  screenshotDisabled?: boolean;
  versionMenu: Pick<CloudVersionListProps, 'controller' | 'versionId' | 'onSelect'>;
  exportMenu: Pick<CloudExportMenuProps, 'items' | 'onOpenChange' | 'onExport'>;
  toggle: (panel: CloudPanel) => void;
  dirty: boolean;
  pending: boolean;
  revoked: boolean;
  historical: boolean;
  notices: ReactNode;
  children: ReactNode;
};

const compact = '(max-width: 900px)';

export function CloudStudio({
  editorRef, onFilesOpenChange, companion, embedded, browserFullscreen = false, onToggleBrowserFullscreen, theme, onToggleFullscreen, onReload, cloud, state, comments, source, onSourceChange, onSelectFile, manifest, path, panel, toggle,
  renderDrawer, filesView = false, onFilesViewChange, viewport = 'desktop', onViewportChange, zoom = 100, onZoomChange, onCaptureScreenshot, screenshotDisabled = false,
  dirty, pending, revoked, historical, notices, children, exportMenu, versionMenu, visualHistoryRef,
}: StudioProps) {
  const { t, locale } = useI18n();
  const controls = useCloudToolbar();
  const MenuItem = controls?.MenuItem;
  const Tooltip = controls?.Tooltip;
  const isZh = locale === 'zh-CN' || locale === 'zh-TW';
  const { project, client, onForkSuccess } = cloud;
  const access = cloudProjectAccess(project);
  const archived = project.projectMode === 'archived';
  const fileId = useId();
  const headerRef = useRef<HTMLElement | null>(null);
  const [headerWidth, setHeaderWidth] = useState(0);
  const [filesOpen, setFilesOpen] = useState(!embedded);
  // Restore compact tools before the first split-view paint, without waiting for ResizeObserver.
  useLayoutEffect(() => {
    if (!embedded) {
      setHeaderWidth(0);
      return;
    }
    const el = headerRef.current;
    if (!el) return;
    const measure = () => {
      const width = Math.round(el.getBoundingClientRect().width || el.clientWidth || 0);
      setHeaderWidth(prev => (prev === width ? prev : width));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [embedded, browserFullscreen]);
  useEffect(() => { onFilesOpenChange(embedded && filesOpen); }, [onFilesOpenChange, embedded, filesOpen]);
  useEffect(() => {
    if (embedded && panel) setFilesOpen(false);
  }, [embedded, panel]);
  useEffect(() => {
    if (embedded) { setFilesOpen(false); return; }
    setFilesOpen(true);
    const media = window.matchMedia?.(compact);
    if (!media) return;
    const sync = () => setFilesOpen(!media.matches);
    sync();
    media.addEventListener?.('change', sync);
    return () => media.removeEventListener?.('change', sync);
  }, [embedded]);
  function closeDrawer() {
    if (embedded || window.matchMedia?.(compact).matches) setFilesOpen(false);
  }

  const PanelPopover = controls?.PanelPopover;
  const merged = embedded && !!renderDrawer;
  const [moreOpen, setMoreOpen] = useState(false);
  const moreLabel = t('designs.menuMore');
  const filesLabel = merged ? (isZh ? '项目文件' : 'Project files') : t('settings.skillsFiles');
  const designFilesTabLabel = isZh ? '设计文件' : 'Design Files';
  const edit = getCloudVisualEditCopy(locale).title;
  const editReadOnlyLabel = isZh ? '只读模式：无法进行可视化手改' : 'Read-only: visual editing is disabled';
  const back = t('project.backToProjects');
  const versionsLabel = t('fileViewer.versions.title');
  const exportLabel = t('pluginsHome.facet.export');
  const share = t('common.share');
  const viewportLabel = isZh ? '视口切换' : 'Viewport';
  const zoomLabel = isZh ? '画布缩放' : 'Zoom';
  const zoomDisplay = zoom === 'fit' ? (isZh ? '自适应' : 'Fit') : `${zoom}%`;
  const screenshotLabel = access.viewerOnly
    ? (isZh ? '只读模式：仅项目编辑者可将截图发送给 AI' : 'Read-only: only project editors can send screenshots to chat')
    : (isZh ? '截图发送到对话输入框' : 'Send screenshot to chat');
  const viewportIcon = viewport === 'mobile'
    ? <RiSmartphoneLine />
    : viewport === 'tablet'
      ? <RiTabletLine />
      : <RiComputerLine />;
  const showPreviewTools = !source && !filesView && !archived && Boolean(path && /\.(?:html?|md|markdown)$/i.test(path));
  const showHistory = panel === 'inspect' && showPreviewTools && !historical && !revoked && !access.viewerOnly && !!visualHistoryRef;
  const dirtyIndicator = dirty && (
    <CloudTooltip label={t('sketch.tooltipDirty')}>
      <span className={styles.dirty} aria-label={t('sketch.tooltipDirty')} />
    </CloudTooltip>
  );
  // Reserve space for the divider and two icon buttons before collapsing labels.
  const availableWidth = headerWidth - (showHistory ? 76 : 0);
  const compactHeader = embedded && headerWidth > 0 && availableWidth < 880;
  const tightHeader = embedded && headerWidth > 0 && availableWidth < (merged ? 640 : 740);
  const ultraTightHeader = embedded && headerWidth > 0 && availableWidth < (merged ? 548 : 700);
  const iconOnlyViewport = embedded && showHistory && headerWidth > 0 && headerWidth < 536;
  const renderModeTab = (value: string, icon: ReactElement, label: string, testId?: string) => {
    const trigger = (
      <TabsTrigger value={value} icon={icon} data-testid={testId} aria-label={label}>
        {ultraTightHeader ? null : label}
      </TabsTrigger>
    );
    return Tooltip ? <Tooltip label={label} side="bottom" disabled={!ultraTightHeader}>{trigger}</Tooltip> : trigger;
  };
  const changeMode = (value: string) => {
    const currentMode = filesView ? 'files' : source ? 'source' : 'preview';
    closeDrawer();
    if (value === 'files') {
      if (onFilesViewChange?.(true) === false) return;
      if (value !== currentMode) {
        workbenchHost()?.track('element_clicked', {
          page: 'studio',
          area: 'design_editor',
          element: 'section_select',
          work_id: project.projectId,
          option_value: 'files',
        });
      }
      return;
    }
    if (onFilesViewChange?.(false) === false) return;
    if (onSourceChange(value === 'source') === false) return;
    if (value !== currentMode) {
      workbenchHost()?.track('element_clicked', {
        page: 'studio',
        area: 'design_editor',
        element: 'section_select',
        work_id: project.projectId,
        option_value: value === 'source' ? 'source' : 'preview',
      });
    }
  };
  const combinedView = merged && !!onZoomChange;
  const viewLabel = combinedView ? [viewportLabel, zoomLabel].join(' / ') : viewportLabel;
  const zoomItems = onZoomChange && MenuItem && ZOOM_PRESETS.map(preset => (
    <MenuItem
      key={String(preset)}
      data-testid={`cloud-zoom-${preset}`}
      aria-current={zoom === preset ? true : undefined}
      onClick={() => onZoomChange(preset)}
    >
      {preset === 'fit' ? (isZh ? '自适应' : 'Fit') : `${preset}%`}
    </MenuItem>
  ));
  const overflow = merged && !!PanelPopover;
  const versions = <CloudToolbarMenu label={versionsLabel} className={styles.versionsMenu} trigger={
    <Button size="xs" variant="ghost" icon={<RiHistoryLine />} aria-label={versionsLabel} disabled={revoked}>{overflow && versionsLabel}</Button>
  }>
    <CloudVersionList {...versionMenu} onSelect={row => { setMoreOpen(false); versionMenu.onSelect(row); }} headRevision={project.headRevision} disabled={pending || revoked}
      memberId={client.workspaceMemberId} authors={comments.comments} />
  </CloudToolbarMenu>;
  const fork = !archived && !revoked && <CloudForkAction showLabel={overflow} key={project.projectId} client={client}
    projectId={project.projectId} sourceVersionId={project.currentVersionId} canFork={access.canFork}
    canWrite={!access.viewerOnly} onForkSuccess={onForkSuccess} />;
  return <section ref={editorRef} className={styles.editor} data-browser-fullscreen={browserFullscreen || undefined} data-embedded={embedded} data-theme={theme}>
    <header
      ref={headerRef}
      data-studio-toolbar=""
      className={styles.header}
      data-compact={compactHeader ? 'true' : undefined}
      data-tight={tightHeader ? 'true' : undefined}
    >
      <div className={styles.identity}>
        {!companion && <CloudToolbarButton label={back} icon={<RiArrowLeftLine />}
          onClick={() => navigate({ kind: 'home', view: 'projects' })} />}
        <CloudToolbarButton label={filesLabel} icon={filesOpen ? <RiSidebarFoldLine /> : <RiSidebarUnfoldLine />}
          aria-expanded={filesOpen} aria-controls={fileId}
          onClick={() => {
            if (embedded && panel) toggle(panel);
            setFilesOpen(open => !open);
          }} />
        {embedded ? <CloudToolbarButton label={t('designFiles.refresh')} icon={<RefreshCw />}
          disabled={revoked || pending} onClick={onReload} />
          : <CloudTooltip label={project.title}><strong dir="auto">{project.title}</strong></CloudTooltip>}
        {!showHistory && dirtyIndicator}
      </div>
      <div className={styles.modes}>
        <Tabs size="mini" variant="capsule" value={filesView ? 'files' : source ? 'source' : 'preview'}
          onValueChange={changeMode}>
          <TabsList aria-label={project.title}>
            {renderModeTab('preview', <RiEyeLine />, t('common.preview'))}
            {renderModeTab('source', <RiCodeLine />, t('fileViewer.source'))}
            {onFilesViewChange && (!merged || filesView) && renderModeTab('files', <RiLayoutGridLine />, designFilesTabLabel, 'cloud-mode-files')}
          </TabsList>
        </Tabs>
        {showHistory && (
          <>
            <span className={styles.historyDivider}>{dirtyIndicator}</span>
            <div ref={visualHistoryRef} className={styles.historyTools} data-testid="cloud-visual-history" />
          </>
        )}
      </div>
      <div className={styles.tools} onClick={closeDrawer}>
        {showPreviewTools && onViewportChange && MenuItem && (
          <CloudToolbarMenu
            label={viewLabel}
            trigger={
              <Button
                size="xs"
                variant="ghost"
                icon={viewportIcon}
                className={combinedView ? styles.zoomTrigger : undefined}
                aria-label={viewLabel}
                data-testid="cloud-preview-viewport"
                data-viewport={viewport}
                disabled={revoked}
              >
                {combinedView && !iconOnlyViewport && <>{zoomDisplay}<RiArrowDownSLine size={14} /></>}
              </Button>
            }
          >
            {([
              ['desktop', isZh ? '桌面端' : 'Desktop', RiComputerLine],
              ['tablet', isZh ? '平板' : 'Tablet', RiTabletLine],
              ['mobile', isZh ? '移动端' : 'Mobile', RiSmartphoneLine],
            ] as const).map(([preset, presetLabel, Icon]) => (
              <MenuItem
                key={preset}
                icon={<Icon size={14} />}
                data-testid={`cloud-viewport-${preset}`}
                aria-current={viewport === preset ? true : undefined}
                onClick={() => onViewportChange(preset)}
              >
                {presetLabel}
              </MenuItem>
            ))}
            {combinedView && <><div className={styles.menuDivider} />{zoomItems}</>}
          </CloudToolbarMenu>
        )}
        {showPreviewTools && onZoomChange && MenuItem && !(merged && onViewportChange) && (
          <CloudToolbarMenu
            label={zoomLabel}
            trigger={
              <Button
                size="xs"
                variant="ghost"
                className={styles.zoomTrigger}
                aria-label={zoomLabel}
                data-testid="cloud-preview-zoom"
                data-zoom={String(zoom)}
                disabled={revoked}
              >
                {zoomDisplay}
              </Button>
            }
          >
            {zoomItems}
          </CloudToolbarMenu>
        )}
        {combinedView && showPreviewTools && <span role="separator" className={styles.toolDivider} />}
        {showPreviewTools && onCaptureScreenshot && (
          <CloudToolbarButton
            label={screenshotLabel}
            icon={<RiCameraLine />}
            data-testid="cloud-preview-screenshot"
            disabled={revoked || pending || screenshotDisabled || access.viewerOnly}
            onClick={onCaptureScreenshot}
          />
        )}
        {!companion && (showPreviewTools || browserFullscreen) && onToggleBrowserFullscreen && (
          <CloudToolbarButton
            label={browserFullscreen ? t('common.exitFullscreen') : t('common.fullscreen')}
            icon={browserFullscreen ? <Minimize /> : <Maximize />}
            data-testid="cloud-studio-fullscreen-toggle"
            aria-pressed={browserFullscreen}
            disabled={revoked && !browserFullscreen}
            onClick={() => {
              workbenchHost()?.track('element_clicked', {
                page: 'studio',
                area: 'design_studio',
                element: 'fullscreen_toggle',
                work_id: project.projectId,
                option_value: browserFullscreen ? 'off' : 'on',
              });
              onToggleBrowserFullscreen();
            }}
          />
        )}
        {!archived && !filesView && path && /\.html?$/i.test(path) && (
          <CloudToolbarButton
            label={access.viewerOnly ? editReadOnlyLabel : edit}
            icon={<RiPencilLine />}
            data-testid="cloud-visual-edit-toggle"
            disabled={revoked || access.viewerOnly}
            aria-pressed={panel === 'inspect' && !source}
            onClick={() => {
              onSourceChange(false);
              if (!source || panel !== 'inspect') toggle('inspect');
            }}
          />
        )}
        {!revoked && <CloudProjectActions {...cloud} header comments={comments}
          commentsOpen={panel === 'comments'} onOpenComments={() => toggle('comments')} />}
        {overflow ? (
          <PanelPopover label={moreLabel} tooltip={moreLabel} open={moreOpen} onOpenChange={setMoreOpen}
            keepMounted trigger={<Button size="xs" variant="ghost" icon={<RiMoreLine />} aria-label={moreLabel} data-testid="cloud-more" />}>
            <div className={styles.moreActions}>
              {versions}
              {fork}
            </div>
          </PanelPopover>
        ) : versions}
        {!revoked && project.visibility === 'team' && client.workspaceMemberId && (
          <PresenceBar selfMemberId={client.workspaceMemberId}
            members={(state.activeViewers ?? []).map(({ displayName, ...member }) => ({ ...member, name: displayName }))} />
        )}
        {!overflow && fork}
        <div className={styles.actionPair}>
          <CloudExportMenu {...exportMenu} label={exportLabel} pending={pending || revoked} trigger={
            <Button size="sm" variant="secondary" className={styles.exportAction}
              icon={<RiDownloadLine />}
              aria-label={exportLabel} disabled={revoked}>
              {tightHeader ? null : exportLabel}
            </Button>
          } />
          {!archived && <CloudSharePanel key={project.projectId} cloud={cloud} revoked={revoked}
            tooltip={tightHeader ? share : undefined} trigger={
            <Button size="sm" variant={access.viewerOnly && access.canFork ? 'secondary' : 'primary'}
              icon={<RiShareForwardLine />} disabled={revoked} aria-label={share}>
              {tightHeader ? null : share}
            </Button>
          } />}
        </div>
        {!embedded && onToggleFullscreen && <CloudToolbarButton label={t('common.exitFullscreen')}
          icon={<Minimize />} onClick={onToggleFullscreen} />}
      </div>
    </header>
    {notices}
    <div className={styles.body}>
      <aside id={fileId} hidden={!filesOpen} className={styles.files} aria-label={filesLabel}>
        {merged && !filesView ? filesOpen && <>
          <div className={styles.drawerHeader}>
            <strong>{filesLabel}</strong><span>{manifest.length}</span>
            <CloudToolbarButton label={designFilesTabLabel} icon={<RiLayoutGridLine />} onClick={() => changeMode('files')} />
            <CloudToolbarButton label={t('common.close')} icon={<RiCloseLine />} onClick={closeDrawer} />
          </div>
          {renderDrawer(next => { if (onSelectFile(next) !== false) closeDrawer(); })}
        </> : <>
        <strong>{filesLabel}</strong>
        <nav aria-label={filesLabel}>
          {manifest.map((file: { path: string; sizeBytes: number; contentType?: string }) => {
            const Icon = file.contentType?.startsWith('image/') ? RiImageLine
              : /\.(html?|css|js|json)$/i.test(file.path) ? RiFileCodeLine : RiFileTextLine;
            return (
              <CloudTooltip key={file.path} label={file.path}>
                <Button size="sm" variant="ghost" icon={<Icon />}
                  aria-current={file.path === path ? 'page' : undefined} disabled={revoked || pending}
                  onClick={() => { if (onSelectFile(file.path) !== false) closeDrawer(); }}>
                  <bdi>{file.path}{archived && ` · ${file.sizeBytes} B · ${file.contentType || 'application/octet-stream'}`}</bdi>
                </Button>
              </CloudTooltip>
            );
          })}
        </nav>
        </>}
        {!companion && path && !historical && !revoked && !access.viewerOnly && <CloudPilotSlot />}
      </aside>
      {filesOpen && <div className={styles.scrim} onClick={closeDrawer} />}
      {children}
    </div>
  </section>;
}
