// The hosted frame loads the app without the Next layout.
import 'open-design-ui/styles.css';
import { Maximize, Minimize, RefreshCw } from '../../shims/lucide-icons';
import { Button } from 'open-design-ui/button';
import {
  RiArrowDownSLine, RiArrowLeftLine, RiCameraLine, RiCheckLine, RiCodeLine, RiComputerLine,
  RiDownloadLine, RiEyeLine, RiFileCodeLine, RiFileTextLine, RiGroupLine, RiHistoryLine,
  RiImageLine, RiLayoutGridLine, RiLockLine, RiPencilLine, RiShareForwardLine,
  RiSidebarFoldLine, RiSidebarUnfoldLine, RiSmartphoneLine, RiTabletLine,
} from 'open-design-ui/icons';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type Ref } from 'react';
import { PresenceBar } from '../../collab/PresenceBar';
import { CloudProjectActions } from '../../collab/CloudProjectActions';
import { cloudProjectAccess, type CloudProjectContext } from '../../collab/cloud-project';
import { useI18n } from '../../i18n';
import { navigate } from '../../router';
import { CloudForkAction } from '../AppChromeHeader';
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

type StudioProps = Pick<CloudEditorProps, 'cloud' | 'state' | 'comments' | 'source' | 'onSourceChange' | 'onReload'> & {
  editorRef: Ref<HTMLElement>;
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
  filesView?: boolean;
  onFilesViewChange?: (open: boolean) => void;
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

function CloudVisibilityQuickToggle({
  cloud,
  compact: iconOnly,
}: {
  cloud: CloudProjectContext;
  compact: boolean;
}) {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN' || locale === 'zh-TW';
  const controls = useCloudToolbar();
  const MenuItem = controls?.MenuItem;
  const Tooltip = controls?.Tooltip;
  const { client, project, onVisibilityChange, workspaceType, workspaceReadOnly } = cloud;
  const [visibility, setVisibility] = useState<'private' | 'team'>(project.visibility);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setVisibility(project.visibility);
  }, [project.projectId, project.visibility]);

  if (workspaceType !== 'team') return null;

  const isTeam = visibility === 'team';
  const shortLabel = isTeam
    ? (isZh ? '团队' : 'Team')
    : (isZh ? '仅自己可见' : 'Private');
  const fullLabel = isZh ? `可见范围：${shortLabel}` : `Visibility: ${shortLabel}`;
  const Icon = isTeam ? RiGroupLine : RiLockLine;
  const canEdit = cloudProjectAccess(project).canChangeVisibility && !workspaceReadOnly && Boolean(MenuItem);

  const commit = async (next: 'private' | 'team') => {
    if (busy || visibility === next) return;
    setBusy(true);
    try {
      const updated = await client.updateProjectVisibility(project.projectId, next);
      setVisibility(updated.visibility);
      onVisibilityChange?.(updated);
      controls?.showToast(
        updated.visibility === 'team'
          ? (isZh ? '已设为团队可见' : 'Shared with team')
          : (isZh ? '已设为仅自己可见' : 'Set to private'),
        'info',
        'feedback',
      );
    } catch (cause) {
      controls?.showToast(cause instanceof Error ? cause.message : String(cause), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!canEdit || !MenuItem) {
    const readonlyTip = isZh
      ? (isTeam ? '团队成员均可查看 · 仅创建者可更改可见范围' : '仅项目创建者可见')
      : (isTeam ? 'Visible to team · Only the owner can change visibility' : 'Private to owner');
    const pill = (
      <span
        className={styles.visibilityReadonly}
        data-testid="project-visibility-control"
        data-visibility={isTeam ? 'team' : 'private'}
        data-readonly="true"
        aria-label={fullLabel}
      >
        <Icon size={13} aria-hidden="true" />
        {!iconOnly && <span>{shortLabel}</span>}
      </span>
    );
    return Tooltip ? <Tooltip label={readonlyTip} side="bottom">{pill}</Tooltip> : pill;
  }

  return (
    <CloudToolbarMenu
      label={fullLabel}
      className={styles.visibilityMenu}
      trigger={
        <Button
          size="xs"
          variant="ghost"
          className={styles.visibilityAction}
          data-testid="project-visibility-control"
          data-visibility={isTeam ? 'team' : 'private'}
          disabled={busy}
          aria-label={fullLabel}
        >
          <Icon size={13} aria-hidden="true" />
          {!iconOnly && <span>{shortLabel}</span>}
          {!iconOnly && <RiArrowDownSLine size={13} aria-hidden="true" className={styles.visibilityCaret} />}
        </Button>
      }
    >
      <MenuItem
        icon={<RiGroupLine size={14} />}
        disabled={busy}
        aria-current={isTeam ? true : undefined}
        onClick={() => { void commit('team'); }}
      >
        <span className={styles.visibilityMenuRow}>
          <span className={styles.visibilityMenuCopy}>
            <span className={styles.visibilityMenuTitle}>{isZh ? '团队可见' : 'Team'}</span>
            <span className={styles.visibilityMenuDesc}>
              {isZh ? '团队空间成员均可查看' : 'Everyone in this team workspace can view'}
            </span>
          </span>
          {isTeam && <RiCheckLine size={14} aria-hidden="true" className={styles.visibilityMenuCheck} />}
        </span>
      </MenuItem>
      <MenuItem
        icon={<RiLockLine size={14} />}
        disabled={busy}
        aria-current={!isTeam ? true : undefined}
        onClick={() => { void commit('private'); }}
      >
        <span className={styles.visibilityMenuRow}>
          <span className={styles.visibilityMenuCopy}>
            <span className={styles.visibilityMenuTitle}>{isZh ? '仅自己可见' : 'Private'}</span>
            <span className={styles.visibilityMenuDesc}>
              {isZh ? '仅项目创建者可查看与编辑' : 'Only the project owner can view and edit'}
            </span>
          </span>
          {!isTeam && <RiCheckLine size={14} aria-hidden="true" className={styles.visibilityMenuCheck} />}
        </span>
      </MenuItem>
    </CloudToolbarMenu>
  );
}

export function CloudStudio({
  editorRef, onFilesOpenChange, companion, embedded, browserFullscreen = false, onToggleBrowserFullscreen, theme, onToggleFullscreen, onReload, cloud, state, comments, source, onSourceChange, onSelectFile, manifest, path, panel, toggle,
  filesView = false, onFilesViewChange, viewport = 'desktop', onViewportChange, zoom = 100, onZoomChange, onCaptureScreenshot, screenshotDisabled = false,
  dirty, pending, revoked, historical, notices, children, exportMenu, versionMenu,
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

  const filesLabel = t('settings.skillsFiles');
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
  const compactHeader = embedded && headerWidth > 0 && headerWidth < 880;
  const tightHeader = embedded && headerWidth > 0 && headerWidth < 740;
  const ultraTightHeader = embedded && headerWidth > 0 && headerWidth < 700;
  const shareIconOnly = embedded && headerWidth > 0 && headerWidth < 600;
  const renderModeTab = (value: string, icon: ReactElement, label: string, testId?: string) => {
    const trigger = (
      <TabsTrigger value={value} icon={icon} data-testid={testId} aria-label={label}>
        {ultraTightHeader ? null : label}
      </TabsTrigger>
    );
    return Tooltip ? <Tooltip label={label} side="bottom" disabled={!ultraTightHeader}>{trigger}</Tooltip> : trigger;
  };
  return <section ref={editorRef} className={styles.editor} data-browser-fullscreen={browserFullscreen || undefined} data-embedded={embedded} data-theme={theme}>
    <header
      ref={headerRef}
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
          : <strong dir="auto" title={project.title}>{project.title}</strong>}
        {dirty && <span className={styles.dirty} title={t('sketch.tooltipDirty')} aria-label={t('sketch.tooltipDirty')} />}
      </div>
      <Tabs className={styles.modes} size="mini" variant="capsule" value={filesView ? 'files' : source ? 'source' : 'preview'}
        onValueChange={value => {
          closeDrawer();
          if (value === 'files') {
            onFilesViewChange?.(true);
            return;
          }
          onFilesViewChange?.(false);
          onSourceChange(value === 'source');
        }}>
        <TabsList aria-label={project.title}>
          {renderModeTab('preview', <RiEyeLine />, t('common.preview'))}
          {renderModeTab('source', <RiCodeLine />, t('fileViewer.source'))}
          {onFilesViewChange && renderModeTab('files', <RiLayoutGridLine />, designFilesTabLabel, 'cloud-mode-files')}
        </TabsList>
      </Tabs>
      <div className={styles.tools} onClick={closeDrawer}>
        {showPreviewTools && onViewportChange && MenuItem && (
          <CloudToolbarMenu
            label={viewportLabel}
            trigger={
              <Button
                size="xs"
                variant="ghost"
                icon={viewportIcon}
                aria-label={viewportLabel}
                data-testid="cloud-preview-viewport"
                data-viewport={viewport}
                disabled={revoked}
              />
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
          </CloudToolbarMenu>
        )}
        {showPreviewTools && onZoomChange && MenuItem && (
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
            {ZOOM_PRESETS.map(preset => (
              <MenuItem
                key={String(preset)}
                data-testid={`cloud-zoom-${preset}`}
                aria-current={zoom === preset ? true : undefined}
                onClick={() => onZoomChange(preset)}
              >
                {preset === 'fit' ? (isZh ? '自适应' : 'Fit') : `${preset}%`}
              </MenuItem>
            ))}
          </CloudToolbarMenu>
        )}
        {showPreviewTools && onCaptureScreenshot && (
          <CloudToolbarButton
            label={screenshotLabel}
            icon={<RiCameraLine />}
            data-testid="cloud-preview-screenshot"
            disabled={revoked || pending || screenshotDisabled || access.viewerOnly}
            onClick={onCaptureScreenshot}
          />
        )}
        {(showPreviewTools || browserFullscreen) && onToggleBrowserFullscreen && (
          <CloudToolbarButton
            label={browserFullscreen ? t('common.exitFullscreen') : t('common.fullscreen')}
            icon={browserFullscreen ? <Minimize /> : <Maximize />}
            data-testid="cloud-studio-fullscreen-toggle"
            aria-pressed={browserFullscreen}
            disabled={revoked && !browserFullscreen}
            onClick={onToggleBrowserFullscreen}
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
        <CloudToolbarMenu label={versionsLabel} className={styles.versionsMenu} trigger={
          <Button size="xs" variant="ghost" icon={<RiHistoryLine />} aria-label={versionsLabel} disabled={revoked} />
        }>
          <CloudVersionList {...versionMenu} headRevision={project.headRevision} disabled={pending || revoked}
            memberId={client.workspaceMemberId} authors={comments.comments} />
        </CloudToolbarMenu>
        {!revoked && project.visibility === 'team' && client.workspaceMemberId && (
          <PresenceBar selfMemberId={client.workspaceMemberId}
            members={(state.activeViewers ?? []).map(({ displayName, ...member }) => ({ ...member, name: displayName }))} />
        )}
        {!revoked && !archived && <CloudVisibilityQuickToggle cloud={cloud} compact={tightHeader} />}
        {!archived && !revoked && <CloudForkAction key={project.projectId} client={client}
          projectId={project.projectId} sourceVersionId={project.currentVersionId} canFork={access.canFork}
          canWrite={!access.viewerOnly} onForkSuccess={onForkSuccess} />}
        <div className={styles.actionPair}>
          <CloudExportMenu {...exportMenu} label={exportLabel} pending={pending || revoked} trigger={
            <Button size="sm" variant="secondary" className={styles.exportAction}
              icon={<RiDownloadLine />}
              aria-label={exportLabel} disabled={revoked}>
              {tightHeader ? null : exportLabel}
            </Button>
          } />
          {!archived && <CloudSharePanel key={project.projectId} cloud={cloud} revoked={revoked}
            tooltip={shareIconOnly ? share : undefined} trigger={
            <Button size="sm" variant={access.viewerOnly && access.canFork ? 'secondary' : 'primary'}
              icon={<RiShareForwardLine />} disabled={revoked} aria-label={share}>
              {shareIconOnly ? null : share}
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
        <strong>{filesLabel}</strong>
        <nav aria-label={filesLabel}>
          {manifest.map((file: { path: string; sizeBytes: number; contentType?: string }) => {
            const Icon = file.contentType?.startsWith('image/') ? RiImageLine
              : /\.(html?|css|js|json)$/i.test(file.path) ? RiFileCodeLine : RiFileTextLine;
            return <Button key={file.path} size="sm" variant="ghost" icon={<Icon />}
              aria-current={file.path === path ? 'page' : undefined} disabled={revoked || pending}
              title={file.path} onClick={() => { if (onSelectFile(file.path) !== false) closeDrawer(); }}>
              <bdi>{file.path}{archived && ` · ${file.sizeBytes} B · ${file.contentType || 'application/octet-stream'}`}</bdi>
            </Button>;
          })}
        </nav>
        {!companion && path && !historical && !revoked && !access.viewerOnly && <CloudPilotSlot />}
      </aside>
      {filesOpen && <div className={styles.scrim} onClick={closeDrawer} />}
      {children}
    </div>
  </section>;
}
