// The hosted frame loads the app without the Next layout.
import 'open-design-ui/styles.css';
import { Ellipsis, Maximize, Minimize, NotebookPen, RefreshCw } from 'lucide-react';
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from 'open-design-ui';
import { Button } from 'open-design-ui/button';
import { Divider } from 'open-design-ui/divider';
import {
  RiArrowLeftLine, RiChatNewLine, RiCodeLine, RiDownloadLine, RiEyeLine,
  RiFileCodeLine, RiFileTextLine, RiHistoryLine, RiImageLine, RiPencilLine,
  RiShareLine, RiSidebarFoldLine, RiSidebarUnfoldLine,
} from 'open-design-ui/icons';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { PresenceBar } from '../../collab/PresenceBar';
import { CloudProjectActions } from '../../collab/CloudProjectActions';
import { cloudProjectAccess } from '../../collab/cloud-project';
import { getCloudCommentStreamCopy } from '../../comments/cloud-comments-copy';
import { useI18n } from '../../i18n';
import { navigate } from '../../router';
import { CloudForkAction } from '../AppChromeHeader';
import type { CloudEditorProps } from '../FileViewer';
import { CloudPilotSlot } from './CloudPilot';
import { getCloudVisualEditCopy } from './visual-edit-copy';
import styles from './CloudEditor.module.css';

export type CloudPanel = 'versions' | 'share' | 'export' | 'inspect' | 'comments' | 'notes';

type StudioProps = Pick<CloudEditorProps, 'cloud' | 'state' | 'comments' | 'source' | 'onSourceChange' | 'onReload'> & {
  onFilesOpenChange: (open: boolean) => void;
  companion: boolean;
  embedded: boolean;
  theme?: 'dark' | 'light';
  onToggleFullscreen?: () => void;
  onSelectFile: (path: string) => void | boolean;
  manifest: CloudEditorProps['cloud']['project']['filesManifest'];
  path?: string;
  panel?: CloudPanel;
  toggle: (panel: CloudPanel) => void;
  annotate: boolean;
  onAnnotate?: () => void;
  dirty: boolean;
  pending: boolean;
  revoked: boolean;
  historical: boolean;
  notices: ReactNode;
  children: ReactNode;
};

const compact = '(max-width: 900px)';

export function CloudStudio({
  onFilesOpenChange, companion, embedded, theme, onToggleFullscreen, onReload, cloud, state, comments, source, onSourceChange, onSelectFile, manifest, path, panel, toggle,
  annotate, onAnnotate, dirty, pending, revoked, historical, notices, children,
}: StudioProps) {
  const { t, locale } = useI18n();
  const { project, client, onForkSuccess } = cloud;
  const access = cloudProjectAccess(project);
  const archived = project.projectMode === 'archived';
  const fileId = useId();
  const [filesOpen, setFilesOpen] = useState(!embedded);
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
  const edit = getCloudVisualEditCopy(locale).title;
  const mark = getCloudCommentStreamCopy(locale).annotate;
  const back = t('project.backToProjects');
  const share = t('common.share');
  return <section className={styles.editor} data-embedded={embedded} data-theme={theme}>
    <header className={styles.header}>
      <div className={styles.identity}>
        {!companion && <Button size="xs" variant="ghost" icon={<RiArrowLeftLine />} title={back} aria-label={back}
          onClick={() => navigate({ kind: 'home', view: 'projects' })} />}
        <Button size="xs" variant="ghost" icon={filesOpen ? <RiSidebarFoldLine /> : <RiSidebarUnfoldLine />}
          aria-expanded={filesOpen} aria-controls={fileId} aria-label={filesLabel} title={filesLabel}
          onClick={() => {
            if (embedded && panel) toggle(panel);
            setFilesOpen(open => !open);
          }} />
        {embedded ? <Button size="xs" variant="ghost" icon={<RefreshCw />} aria-label={t('designFiles.refresh')}
          title={t('designFiles.refresh')} disabled={revoked || pending} onClick={onReload} />
          : <strong dir="auto" title={project.title}>{project.title}</strong>}
        {dirty && <span className={styles.dirty} title={t('sketch.tooltipDirty')} aria-label={t('sketch.tooltipDirty')} />}
      </div>
      <Tabs className={styles.modes} size="small" variant="capsule" value={source ? 'source' : 'preview'}
        onValueChange={value => { closeDrawer(); onSourceChange(value === 'source'); }}>
        <TabsList aria-label={project.title}>
          <TabsTrigger value="preview" icon={<RiEyeLine />}>{t('common.preview')}</TabsTrigger>
          <TabsTrigger value="source" icon={<RiCodeLine />}>{t('fileViewer.source')}</TabsTrigger>
        </TabsList>
      </Tabs>
      <div className={styles.tools} onClick={closeDrawer}>
        {!archived && path && /\.html?$/i.test(path) && <>
          <Button size="xs" variant="ghost" icon={<RiPencilLine />} title={edit} aria-label={edit}
            aria-pressed={panel === 'inspect' && !source}
            onClick={() => {
              onSourceChange(false);
              if (!source || panel !== 'inspect') toggle('inspect');
            }} />
          {onAnnotate && <Button size="xs" variant="ghost" icon={<RiChatNewLine />} title={mark} aria-label={mark}
            data-testid="cloud-annotate-toggle" aria-pressed={annotate} onClick={onAnnotate} />}
          <Divider orientation="vertical" />
        </>}
        {!revoked && <CloudProjectActions {...cloud} header comments={comments}
          commentsOpen={panel === 'comments'} onOpenComments={() => toggle('comments')} />}
        {!archived && path && /\.html?$/i.test(path) && (
          <Button size="xs" variant="ghost" icon={<NotebookPen size={15} />}
            title={t('fileViewer.speakerNotes')} aria-label={t('fileViewer.speakerNotes')}
            data-testid="cloud-speaker-notes-toggle"
            disabled={revoked} aria-pressed={panel === 'notes'} onClick={() => toggle('notes')} />
        )}
        {([
          ['versions', t('fileViewer.versions.title'), RiHistoryLine],
          ['export', t('pluginsHome.facet.export'), RiDownloadLine],
        ] as const).map(([key, label, Icon]) => (
          <Button key={key} size="xs" variant="ghost" icon={<Icon />} title={label} aria-label={label}
            disabled={revoked} aria-pressed={panel === key} onClick={() => toggle(key)} />
        ))}
        {!revoked && project.visibility === 'team' && client.workspaceMemberId && (
          <PresenceBar selfMemberId={client.workspaceMemberId}
            members={(state.activeViewers ?? []).map(({ displayName, ...member }) => ({ ...member, name: displayName }))} />
        )}
        {!archived && !revoked && <CloudForkAction key={project.projectId} client={client}
          projectId={project.projectId} sourceVersionId={project.currentVersionId} canFork={access.canFork}
          canWrite={!access.viewerOnly} onForkSuccess={onForkSuccess} />}
        {!archived && <Button size="sm" variant={access.viewerOnly && access.canFork ? 'secondary' : 'primary'}
          icon={<RiShareLine />} disabled={revoked} aria-pressed={panel === 'share'}
          onClick={() => toggle('share')}>{share}</Button>}
        {embedded && <Dropdown>
          <DropdownTrigger aria-label={t('designs.menuMore')}><Ellipsis size={16} /></DropdownTrigger>
          <DropdownContent>
            <DropdownItem icon={<Maximize />} onClick={onToggleFullscreen}>{t('common.fullscreen')}</DropdownItem>
          </DropdownContent>
        </Dropdown>}
        {!embedded && onToggleFullscreen && <Button size="xs" variant="ghost" icon={<Minimize />}
          aria-label={t('common.exitFullscreen')} title={t('common.exitFullscreen')} onClick={onToggleFullscreen} />}
      </div>
    </header>
    {notices}
    <div className={styles.body}>
      <aside id={fileId} hidden={!filesOpen} className={styles.files} aria-label={filesLabel}>
        <strong>{filesLabel}</strong>
        <nav aria-label={filesLabel}>
          {manifest.map(file => {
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
