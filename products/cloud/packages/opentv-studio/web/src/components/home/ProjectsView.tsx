import { isCloud } from '@/api/cloud';
import { useEffect, useRef, useState } from 'react';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiClapperboardLine from 'open-design-ui/icons/clapperboard-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiFolderAddLine from 'open-design-ui/icons/folder-add-line';
import RiPencilLine from 'open-design-ui/icons/pencil-line';
import RiSearchLine from 'open-design-ui/icons/search-line';
import RiStackLine from 'open-design-ui/icons/stack-line';
import RiUpload2Line from 'open-design-ui/icons/upload-2-line';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { LazyStyle } from '../common/LazyStyle';
import projectsViewCss from './projects-view.css?inline';
import { Link, useNavigate } from 'react-router';
import { isZipArchiveFile, PROJECT_IMPORT_ACCEPT } from '@shared/asset-drop';
import type { ProjectMetadata } from '@shared/types';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { ModalDialog, ModalTitle } from '../modals/ModalDialog';
import { useProjectActions } from '../chrome/ProjectActions';
import { useTvProjects } from '../../store/useTvProjects';
import { ProjectDownload } from '../ProjectDownload';
import { buildWorkspacePath } from '../../router/paths';
import { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { trackUiClick } from '../../tracking/tracert';
import { ProjectCover, useProjectCovers } from './CardCover';

export function ProjectsView() {
  const t = useI18n();
  const navigate = useNavigate();
  const locale = useAppStore((s) => s.locale);
  const { busy, readOnly, handleQuickNew } = useProjectActions();
  const projects = useTvProjects();
  const projectsLoaded = useAppStore((s) => s.projectsLoaded);
  const updateProject = useAppStore((s) => s.updateProject);
  const deleteProject = useAppStore((s) => s.deleteProject);
  const importing = useAppStore(s => s.jobs.find(j => j.kind === 'import' && !j.finishedAt));
  const importProjectZip = useAppStore((s) => s.importProjectZip);
  const openModal = useAppStore((s) => s.openModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const isZh = locale === 'zh-CN';
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [isDragOver, setIsDragOver] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ProjectMetadata | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [renameTarget, setRenameTarget] = useState<ProjectMetadata | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renaming, setRenaming] = useState(false);
  const dragDepthRef = useRef(0);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isCloud()) {
      void useAppStore.getState().refreshProjects();
    }
  }, []);

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const ok = await deleteProject(deleteTarget.id);
      if (ok) setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleCommitRename = async () => {
    if (!renameTarget || renaming) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    if (trimmed === renameTarget.name) {
      setRenameTarget(null);
      return;
    }
    setRenaming(true);
    try {
      await updateProject(renameTarget.id, { name: trimmed });
      setRenameTarget(null);
    } finally {
      setRenaming(false);
    }
  };

  const handleImportZipFile = async (f: File) => {
    try {
      const imported = await importProjectZip(f);
      const cid =
        useAppStore.getState().activeCanvasId ??
        imported.activeCanvasId ??
        imported.canvases?.[0]?.id;
      void navigate(buildWorkspacePath(imported.id, 'canvas', cid));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Import failed', 'error');
    }
  };

  const covers = useProjectCovers(projects);
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', hour12: false });

  const counts = {
    all: projects.length,
    'short-drama': projects.filter((p) => p.kind === 'short-drama').length,
    'comic-drama': projects.filter((p) => p.kind === 'comic-drama').length,
    video: projects.filter((p) => p.kind === 'video').length,
  };

  const filtered = projects.filter((p) => {
    if (kindFilter !== 'all' && p.kind !== kindFilter) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return p.name.toLowerCase().includes(q) || p.rootDir.toLowerCase().includes(q);
  });

  return (
    <div
      className="otv-projects-drop-wrap"
      data-drag-over={isDragOver || undefined}
      style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-18)' }}
      data-testid="projects-view"
      onDragEnter={(e) => {
        if (!Array.from(e.dataTransfer?.types ?? []).includes('Files')) return;
        e.preventDefault();
        dragDepthRef.current += 1;
        setIsDragOver(true);
      }}
      onDragOver={(e) => {
        if (!Array.from(e.dataTransfer?.types ?? []).includes('Files')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        if (!isDragOver) setIsDragOver(true);
      }}
      onDragLeave={() => {
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setIsDragOver(false);
      }}
      onDrop={(e) => {
        const files = Array.from(e.dataTransfer?.files ?? []);
        dragDepthRef.current = 0;
        setIsDragOver(false);
        if (readOnly) return;
        if (files.length === 1 && isZipArchiveFile(files[0].name)) {
          e.preventDefault();
          e.stopPropagation();
          void handleImportZipFile(files[0]);
        }
      }}
    >
      {isDragOver && (
        <div className="otv-bundle-drop-overlay" aria-hidden="true">
          <div className="otv-bundle-drop-pill">
            <RiUpload2Line size={16} aria-hidden="true" />
            <span>{locale === 'zh-CN' ? '松开以导入 .opendesign-tv.zip 项目包' : 'Drop .opendesign-tv.zip bundle to import'}</span>
          </div>
        </div>
      )}
      <LazyStyle id="otv-projects-view" css={projectsViewCss} />
      <div className="otv-page-header">
        <h1 className="otv-page-title">{t.home.allProjects}</h1>

        <div className="otv-project-header-actions">
          {!isCloud() && <>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-description={t.home.linkFolder}
            icon={<RiFolderAddLine size={14} aria-hidden="true" />}
            onClick={() => {
              trackUiClick('project_import', 'link_folder', { page: 'projects' });
              openModal('link-folder');
            }}
          >
            <span>{t.home.projectActions.linkFolder}</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-description={importing ? undefined : t.home.projectActions.importHint}
            icon={<RiUpload2Line size={14} aria-hidden="true" />}
            disabled={!!importing}
            onClick={() => {
              trackUiClick('project_import', 'import_zip', { page: 'projects' });
              fileRef.current?.click();
            }}
          >
            <span>{importing ? `ZIP · ${importing.progress}%` : t.home.projectActions.importBundle}</span>
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept={PROJECT_IMPORT_ACCEPT}
            style={{ display: 'none' }}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.currentTarget.value = '';
              if (!f) return;
              await handleImportZipFile(f);
            }}
          />
          </>}
          <Button
            type="button"
            variant="primary"
            size="sm"
            data-testid="projects-new-btn"
            aria-description={t.app.newProject}
            icon={<RiAddLine size={14} aria-hidden="true" />}
            disabled={busy || readOnly}
            title={readOnly ? (isZh ? '当前工作区为只读状态，暂不支持新建项目' : 'This workspace is read-only') : undefined}
            onClick={() => {
              trackUiClick('project_create', 'create_blank', { page: 'projects', trigger: 'projects_new_btn' });
              void handleQuickNew();
            }}
          >
            <span>{t.home.projectActions.newProject}</span>
          </Button>
        </div>
      </div>

      <div className="otv-filter-bar">
        <Tabs
          variant="pill"
          size="sm"
          value={kindFilter}
          onValueChange={(value) => setKindFilter(String(value))}
          className="otv-od-tabs-scroll"
        >
          <TabsList aria-label={t.home.allProjects}>
            <TabsIndicator />
            {(
              [
                { id: 'all', label: t.assets.all, count: counts.all },
                { id: 'short-drama', label: t.home.shortDrama, count: counts['short-drama'] },
                { id: 'comic-drama', label: t.home.comicDrama, count: counts['comic-drama'] },
                { id: 'video', label: t.home.video, count: counts.video },
              ] as const
            ).map((tab) => (
              <TabsTrigger key={tab.id} value={tab.id}>
                <span>{tab.label}</span>
                <span className="otv-pill-count">{tab.count}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        <Input
          type="text"
          className="otv-projects-search"
          prefix={<RiSearchLine size={14} className="otv-subtle" aria-hidden="true" />}
          placeholder={t.home.searchProjects}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {!projectsLoaded && projects.length === 0 ? (
        <div className="otv-grid-3" aria-busy="true">
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="otv-project-skeleton">
              <div className="otv-project-skeleton-thumb" />
              <div className="otv-project-skeleton-line" style={{ width: '62%' }} />
              <div className="otv-project-skeleton-line" style={{ width: '38%', height: 10 }} />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="otv-card otv-card-pad" style={{ padding: 'var(--od-space-48)', alignItems: 'center', gap: 'var(--od-space-10)' }}>
          <RiClapperboardLine size={24} className="otv-subtle" />
          <p className="otv-muted" style={{ margin: 0 }}>
            {projects.length
              ? t.home.noMatches
              : isCloud()
                ? isZh
                  ? '还没有云端项目，点击右上角「新建项目」或前往首页开始创作。'
                  : 'No projects yet. Click "New Project" above or start from Home.'
                : t.home.noProjects}
          </p>
        </div>
      ) : (
        <div className="otv-grid-3">
          {filtered.map((p) => {
            const timestamp = dateFormat.format(new Date(p.updatedAt));
            const label = `${p.name} · ${timestamp}`;
            return (
              <article key={p.id} data-testid={`project-card-${p.id}`} className="otv-card otv-project-card">
                <Link
                  className="otv-project-open"
                  to={isCloud()
                    ? buildWorkspacePath(p.id, 'canvas')
                    : buildWorkspacePath(p.id, 'canvas', p.activeCanvasId ?? p.canvases?.[0]?.id)}
                  title={`${p.name}\n${p.rootDir}`}
                  aria-label={`${t.app.open} ${label}`}
                >
                  <div className="otv-media-stage">
                    <ProjectCover sources={covers.get(p.id)!} />
                    <span className="otv-media-badge">{p.aspectRatio}</span>
                  </div>
                  <div className="otv-asset-body">
                    <div className="otv-project-title">
                      <strong>{p.name}</strong>
                      {p.totalCostUsd > 0 && <span className="otv-project-cost">${p.totalCostUsd.toFixed(3)}</span>}
                    </div>
                    <div className="otv-project-meta">
                      <time dateTime={p.updatedAt} title={p.rootDir}>
                        {locale === 'zh-CN' ? '更新于' : 'Updated'} {timestamp}
                      </time>
                      {p.canvases?.length > 1 && (
                        <span><RiStackLine size={12} aria-hidden="true" /> {p.canvases.length} {locale === 'zh-CN' ? '个画布' : 'canvases'}</span>
                      )}
                    </div>
                  </div>
                </Link>
                {p.adaptationMeta?.sourceAnalysisId && (
                  <Link className="otv-project-meta" data-testid="project-adaptation-link"
                    to={'/remake?session=' + encodeURIComponent(p.adaptationMeta.sourceAnalysisId) +
                      (p.adaptationMeta.runId ? '&run=' + encodeURIComponent(p.adaptationMeta.runId) : '')}>
                    {locale === 'zh-CN' ? '改编自' : 'Adapted from '}{p.adaptationMeta.sourceTitle}
                  </Link>
                )}
                <div className="otv-project-actions">
                  <ProjectDownload projectId={p.id} projectLabel={label} />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-testid={`rename-project-btn-${p.id}`}
                    disabled={readOnly}
                    onClick={() => {
                      setRenameTarget(p);
                      setRenameDraft(p.name);
                    }}
                    title={readOnly ? (isZh ? '当前工作区为只读状态' : 'This workspace is read-only') : (isZh ? '重命名项目' : 'Rename project')}
                    aria-label={`${isZh ? '重命名' : 'Rename'} ${label}`}
                    icon={<RiPencilLine size={13} aria-hidden="true" />}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-testid={`delete-project-btn-${p.id}`}
                    disabled={readOnly}
                    onClick={() => setDeleteTarget(p)}
                    title={readOnly ? (isZh ? '当前工作区为只读状态' : 'This workspace is read-only') : t.app.delete}
                    aria-label={`${t.app.delete} ${label}`}
                    icon={<RiDeleteBinLine size={13} aria-hidden="true" />}
                  />
                </div>
              </article>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={isZh ? '删除项目？' : 'Delete project?'}
        description={
          deleteTarget
            ? isZh
              ? `确定删除「${deleteTarget.name}」吗？删除后画布与生成记录将无法恢复。`
              : `Delete "${deleteTarget.name}"? Its canvases and generated history cannot be recovered.`
            : ''
        }
        confirmLabel={t.app.delete}
        cancelLabel={t.app.cancel}
        closeLabel={t.app.close}
        confirmVariant="danger"
        loading={deleting}
        testId="delete-project-confirm"
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />

      {renameTarget && (
        <ModalDialog
          onDismiss={() => {
            if (!renaming) setRenameTarget(null);
          }}
          className="otv-modal otv-modal-sm"
          data-testid="rename-project-modal"
        >
          <div className="otv-modal-header">
            <ModalTitle className="otv-modal-title">
              {isZh ? '重命名项目' : 'Rename Project'}
            </ModalTitle>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={t.app.close}
              disabled={renaming}
              icon={<RiCloseLine size={16} aria-hidden="true" />}
              onClick={() => setRenameTarget(null)}
            />
          </div>
          <form
            className="otv-modal-body"
            style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-12)' }}
            onSubmit={(e) => {
              e.preventDefault();
              void handleCommitRename();
            }}
          >
            <Input
              type="text"
              autoFocus
              maxLength={120}
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              placeholder={isZh ? '输入新的项目名称' : 'Enter a new project name'}
              aria-label={isZh ? '项目名称' : 'Project name'}
              data-testid="rename-project-input"
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--od-space-8)' }}>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={renaming}
                onClick={() => setRenameTarget(null)}
              >
                {t.app.cancel}
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={renaming}
                disabled={renaming || !renameDraft.trim()}
                data-testid="rename-project-submit"
              >
                {t.app.confirm}
              </Button>
            </div>
          </form>
        </ModalDialog>
      )}
    </div>
  );
}
