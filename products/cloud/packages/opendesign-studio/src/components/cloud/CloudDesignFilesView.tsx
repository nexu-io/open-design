import { CloudTooltip } from './CloudTooltip';
import { useEffect, useMemo, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import {
  RiCloseLine, RiFolderOpenLine, RiArrowDownSLine,
  RiDeleteBinLine,
  RiDownloadLine,
  RiFileCodeLine,
  RiFileTextLine,
  RiImageLine,
} from 'open-design-ui/icons';
import { wrapMarkdownDocument } from '../../artifacts/markdown';
import { useI18n } from '../../i18n';
import type {
  DesignCloudClient,
  DesignManifestFile,
  DesignProjectDetail,
} from '../../providers/design-cloud-client';
import type { DesignCloudProjectController } from '../../providers/design-cloud-controller';
import { sanitizeExportBaseName } from '../../runtime/cloud-export';
import { buildStaticPreviewSrcDoc } from './preview-stylesheets';
import styles from './CloudEditor.module.css';

type FileCategory = 'all' | 'page' | 'doc' | 'image' | 'code';

const STATIC_THUMB_POLICY = "default-src 'none'; style-src 'unsafe-inline' blob:; img-src data: blob:; font-src data: blob:; base-uri 'none'";

export interface CloudDesignFilesViewProps {
  client: DesignCloudClient;
  controller: DesignCloudProjectController;
  project: DesignProjectDetail;
  manifest: readonly DesignManifestFile[];
  activePath?: string;
  versionId?: string;
  canExport: boolean;
  canDelete: boolean;
  busy?: boolean;
  drawer?: boolean;
  navigationDisabled?: boolean;
  beforeDelete?: () => boolean;
  onOpenFile: (path: string) => void;
  onDeleteFiles: (paths: string[]) => Promise<void>;
}

function classifyFile(file: DesignManifestFile): Exclude<FileCategory, 'all'> {
  if (/\.html?$/i.test(file.path)) return 'page';
  if (file.contentType?.startsWith('image/') || /\.(?:png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i.test(file.path)) {
    return 'image';
  }
  if (/\.(?:md|markdown|txt)$/i.test(file.path)) return 'doc';
  return 'code';
}

function formatBytes(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) return '0 B';
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatUpdatedAt(raw: string | undefined, locale: string): string {
  if (!raw) return '';
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return '';
  try {
    return new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleDateString();
  }
}

function fileExtension(filePath: string): string {
  const base = filePath.split('/').pop() ?? filePath;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toUpperCase().slice(0, 6) : 'FILE';
}

export async function buildSelectedFilesZipBlob(
  client: Pick<DesignCloudClient, 'readProjectFile'>,
  projectId: string,
  paths: readonly string[],
  versionId?: string,
): Promise<Blob> {
  const mod = await import('jszip');
  const JSZipCtor = mod.default ?? (mod as unknown as typeof import('jszip'));
  const zip = new JSZipCtor();
  await Promise.all(
    paths.map(async filePath => {
      const response = await client.readProjectFile(projectId, filePath, { versionId });
      const bytes = await response.arrayBuffer();
      const safeZipPath = filePath.replace(/^\/+/, '');
      zip.file(safeZipPath, bytes);
    }),
  );
  return zip.generateAsync({ type: 'blob' });
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function CloudDesignFilesView({
  client,
  controller,
  project,
  manifest,
  activePath,
  versionId,
  canExport,
  canDelete,
  busy = false, drawer = false, navigationDisabled, beforeDelete,
  onOpenFile,
  onDeleteFiles,
}: CloudDesignFilesViewProps) {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN' || locale === 'zh-TW';
  const copy = useMemo(() => (isZh ? {
    title: '设计文件',
    all: '全部',
    page: '页面',
    doc: '文档',
    image: '图片',
    code: '代码',
    entryBadge: '主文件',
    selectedZipLabel: (n: number) => `下载选中的 ${n} 个文件为 ZIP`,
    download: '下载',
    downloading: '打包中…',
    delete: '删除',
    deleting: '删除中…',
    cancelSelect: '取消选择',
    selectFile: (p: string) => `选择文件 ${p}`,
    openFile: (p: string) => `打开文件 ${p}`,
    confirmTitle: '删除选中的文件？',
    confirmBody: (n: number) => `将从当前项目中删除 ${n} 个文件并生成新版本，可从版本历史恢复。`,
    confirmSkipEntry: (entry: string) => `主入口文件 ${entry} 受保护，不会被删除。`,
    onlyEntryHint: '主入口文件不可删除',
    readOnlyDeleteHint: '只读模式或冻结空间不可删除文件',
    cancel: '取消',
    confirmDelete: '确认删除',
    empty: '暂无文件',
    zipFailed: '打包下载失败，请重试。',
    deleteFailed: '删除文件失败，请重试。',
  } : {
    title: 'Design Files',
    all: 'All',
    page: 'Pages',
    doc: 'Docs',
    image: 'Images',
    code: 'Code',
    entryBadge: 'Entry',
    selectedZipLabel: (n: number) => `Download ${n} selected file${n === 1 ? '' : 's'} as ZIP`,
    download: 'Download',
    downloading: 'Zipping…',
    delete: 'Delete',
    deleting: 'Deleting…',
    cancelSelect: 'Cancel selection',
    selectFile: (p: string) => `Select file ${p}`,
    openFile: (p: string) => `Open file ${p}`,
    confirmTitle: 'Delete selected files?',
    confirmBody: (n: number) => `Remove ${n} file${n === 1 ? '' : 's'} from this project in a new version. You can restore from version history.`,
    confirmSkipEntry: (entry: string) => `Entry file ${entry} is protected and will not be deleted.`,
    onlyEntryHint: 'Entry file cannot be deleted',
    readOnlyDeleteHint: 'Read-only or frozen workspaces cannot delete files',
    cancel: 'Cancel',
    confirmDelete: 'Delete',
    empty: 'No files yet',
    zipFailed: 'Failed to create ZIP archive. Please try again.',
    deleteFailed: 'Failed to delete files. Please try again.',
  }), [isZh]);

  const [category, setCategory] = useState<FileCategory>('all');
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const [actionBusy, setActionBusy] = useState<'zip' | 'delete' | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState('');

  // Prune selection when manifest changes (e.g. after delete or remote update).
  const manifestPaths = useMemo(() => new Set(manifest.map(item => item.path)), [manifest]);
  useEffect(() => {
    setSelectedPaths(prev => {
      let changed = false;
      const next = new Set<string>();
      prev.forEach(p => {
        if (manifestPaths.has(p)) next.add(p);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [manifestPaths]);

  // Lazily fetch miniature srcDoc markup for HTML/Markdown cards (bounded concurrency & clean abort).
  const previewablePaths = useMemo(
    () => drawer ? [] : manifest.filter(file => /\.(?:html?|md|markdown)$/i.test(file.path)).map(file => file.path),
    [manifest, drawer],
  );
  useEffect(() => {
    if (previewablePaths.length === 0) return;
    const abort = new AbortController();
    let cancelled = false;
    void (async () => {
      for (const filePath of previewablePaths) {
        if (cancelled) break;
        try {
          const text = await client.readProjectFileText(project.projectId, filePath, {
            versionId,
            signal: abort.signal,
          });
          if (cancelled) break;
          const isMd = /\.(?:md|markdown)$/i.test(filePath);
          const rawHtml = isMd ? wrapMarkdownDocument(text, filePath) : text;
          const srcDoc = buildStaticPreviewSrcDoc(rawHtml, STATIC_THUMB_POLICY);
          setThumbnails(prev => (prev[filePath] === srcDoc ? prev : { ...prev, [filePath]: srcDoc }));
        } catch {
          // Ignore individual card preview errors; card renders clean fallback badge.
        }
      }
    })();
    return () => {
      cancelled = true;
      abort.abort();
    };
  }, [client, project.projectId, project.headRevision, versionId, previewablePaths]);

  const counts = useMemo(() => {
    const out: Record<FileCategory, number> = { all: manifest.length, page: 0, doc: 0, image: 0, code: 0 };
    for (const file of manifest) {
      out[classifyFile(file)] += 1;
    }
    return out;
  }, [manifest]);

  const visibleFiles = useMemo(
    () => (category === 'all' ? manifest : manifest.filter(file => classifyFile(file) === category)),
    [manifest, category],
  );

  const selectedList = useMemo(
    () => manifest.map(f => f.path).filter(p => selectedPaths.has(p)),
    [manifest, selectedPaths],
  );
  const deletableList = useMemo(
    () => selectedList.filter(p => p !== project.entryPath && manifest.length > 1),
    [selectedList, project.entryPath, manifest.length],
  );
  const hasProtectedEntrySelected = selectedPaths.has(project.entryPath);
  const updatedLabel = useMemo(() => formatUpdatedAt(project.updatedAt, locale), [project.updatedAt, locale]);

  function togglePath(filePath: string) {
    setError('');
    setSelectedPaths(prev => {
      const next = new Set(prev);
      if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
  }

  function clearSelection() {
    setSelectedPaths(new Set());
    setConfirmOpen(false);
    setError('');
  }

  async function handleBatchDownload() {
    if (!canExport || selectedList.length === 0 || actionBusy || busy) return;
    setActionBusy('zip');
    setError('');
    try {
      const blob = await buildSelectedFilesZipBlob(client, project.projectId, selectedList, versionId);
      const safeTitle = sanitizeExportBaseName(project.title);
      triggerBlobDownload(blob, `${safeTitle}-selected.zip`);
    } catch {
      setError(copy.zipFailed);
    } finally {
      setActionBusy(null);
    }
  }

  async function handleConfirmDelete() {
    if (!canDelete || deletableList.length === 0 || actionBusy || busy) return;
    if (beforeDelete && !beforeDelete()) return;
    setActionBusy('delete');
    setError('');
    try {
      await onDeleteFiles(deletableList);
      setSelectedPaths(prev => {
        const next = new Set(prev);
        deletableList.forEach(p => next.delete(p));
        return next;
      });
      setConfirmOpen(false);
    } catch {
      setError(copy.deleteFailed);
    } finally {
      setActionBusy(null);
    }
  }

  const filterChips: Array<{ id: FileCategory; label: string; count: number }> = [
    { id: 'all', label: copy.all, count: counts.all },
    { id: 'page', label: copy.page, count: counts.page },
    { id: 'doc', label: copy.doc, count: counts.doc },
    { id: 'image', label: copy.image, count: counts.image },
    { id: 'code', label: copy.code, count: counts.code },
  ];

  const renderRow = (file: DesignManifestFile) => {
    const Icon = file.contentType?.startsWith('image/') ? RiImageLine
      : /\.(html?|css|js|json)$/i.test(file.path) ? RiFileCodeLine : RiFileTextLine;
    return (
      <div key={file.path} className={styles.fileRow} data-active={file.path === activePath}>
        <Checkbox aria-label={copy.selectFile(file.path)} checked={selectedPaths.has(file.path)}
          disabled={Boolean(actionBusy) || busy} onChange={() => togglePath(file.path)} />
        <CloudTooltip label={file.path}>
          <Button size="sm" variant="ghost" icon={<Icon />} disabled={navigationDisabled}
            aria-current={file.path === activePath ? 'page' : undefined} aria-label={copy.openFile(file.path)}
            onClick={() => onOpenFile(file.path)}>
            <bdi>{file.path.split('/').pop()}</bdi>
            {file.path === project.entryPath && <span className={styles.designFileEntryBadge}>{copy.entryBadge}</span>}
            {project.projectMode === 'archived' && <small>{file.sizeBytes} B · {file.contentType || 'application/octet-stream'}</small>}
          </Button>
        </CloudTooltip>
      </div>
    );
  };
  const folders = new Map<string, DesignManifestFile[]>([['', []]]);
  if (drawer) {
    for (const file of visibleFiles) {
      const folder = file.path.substring(0, file.path.lastIndexOf('/'));
      if (!folders.has(folder)) folders.set(folder, []);
      folders.get(folder)!.push(file);
    }
  }

  return (
    <div data-drawer={drawer} className={styles.designFilesView} data-testid="cloud-design-files-view">
      {!drawer && <div className={styles.designFilesHeader}>
        <div className={styles.designFilesFilters} role="group" aria-label={copy.title}>
          {filterChips.map(chip => (
            <Button
              key={chip.id}
              type="button"
              size="xs"
              variant={category === chip.id ? 'secondary' : 'ghost'}
              aria-pressed={category === chip.id}
              data-testid={`design-files-filter-${chip.id}`}
              onClick={() => setCategory(chip.id)}
            >
              {chip.label} {chip.count}
            </Button>
          ))}
        </div>
      </div>}

      {selectedList.length > 0 && (
        <div className={styles.designFilesBatchBar} role="region" aria-label={copy.selectedZipLabel(selectedList.length)} data-testid="cloud-design-files-batch-bar">
          <span className={styles.designFilesBatchLabel}>
            {drawer ? (isZh ? `已选 ${selectedList.length} 项` : `${selectedList.length} selected`) : copy.selectedZipLabel(selectedList.length)}
          </span>
          <div className={styles.designFilesBatchActions}>
            <Button
              type="button"
              size="xs"
              variant="primary"
              icon={<RiDownloadLine />}
              data-testid="cloud-design-files-batch-download"
              disabled={!canExport || Boolean(actionBusy) || busy}
              onClick={() => void handleBatchDownload()}
            >
              {actionBusy === 'zip' ? copy.downloading : drawer ? copy.download + ' ZIP' : copy.download}
            </Button>
            {canDelete ? (
              <CloudTooltip label={deletableList.length === 0 ? copy.onlyEntryHint : undefined}>
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  icon={<RiDeleteBinLine />}
                  data-tone={drawer ? 'danger' : undefined}
                  data-testid="cloud-design-files-batch-delete"
                  disabled={deletableList.length === 0 || Boolean(actionBusy) || busy}
                  onClick={() => setConfirmOpen(true)}
                >
                  {actionBusy === 'delete' ? copy.deleting : copy.delete}
                </Button>
              </CloudTooltip>
            ) : (
              <span className={styles.designFilesReadOnlyHint} data-testid="cloud-design-files-readonly-delete-hint">
                {copy.readOnlyDeleteHint}
              </span>
            )}
            <Button
              type="button"
              size="xs"
              variant="ghost"
              icon={drawer ? undefined : <RiCloseLine />}
              data-testid="cloud-design-files-batch-cancel"
              disabled={Boolean(actionBusy)}
              onClick={clearSelection}
            >
              {copy.cancelSelect}
            </Button>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className={styles.notice}>
          {error}
        </div>
      )}

      {visibleFiles.length === 0 ? (
        <p className={styles.designFilesEmpty}>{copy.empty}</p>
      ) : drawer ? (
        <div className={styles.fileTree}>
          {Array.from(folders, ([folder, files]) => folder ? (
            <details key={folder} open>
              <summary><RiArrowDownSLine size={14} /><RiFolderOpenLine size={16} /><bdi>{folder}</bdi></summary>
              {files.map(renderRow)}
            </details>
          ) : files.map(renderRow))}
        </div>
      ) : (
        <div className={styles.designFilesGrid} data-testid="cloud-design-files-grid">
          {visibleFiles.map(file => {
            const kind = classifyFile(file);
            const checked = selectedPaths.has(file.path);
            const isEntry = file.path === project.entryPath;
            const isActive = file.path === activePath;
            const thumbSrcDoc = thumbnails[file.path];
            const imageUrl = kind === 'image' ? controller.buildFileUrl(file.path, { versionId }) : null;
            const FallbackIcon = kind === 'image' ? RiImageLine : kind === 'page' || kind === 'code' ? RiFileCodeLine : RiFileTextLine;

            return (
              <article
                key={file.path}
                className={styles.designFileCard}
                data-testid="cloud-design-file-card"
                data-file-path={file.path}
                data-selected={checked ? 'true' : 'false'}
                data-active={isActive ? 'true' : 'false'}
              >
                <Checkbox
                  className={styles.designFileCheck}
                  aria-label={copy.selectFile(file.path)}
                  data-testid={`design-file-checkbox-${file.path}`}
                  checked={checked}
                  disabled={Boolean(actionBusy) || busy}
                  onClick={e => e.stopPropagation()}
                  onChange={() => togglePath(file.path)}
                />
                <Button
                  type="button"
                  variant="plain"
                  data-variant="plain"
                  className={styles.designFileOpen}
                  aria-label={copy.openFile(file.path)}
                  onClick={() => onOpenFile(file.path)}
                >
                  <div className={styles.designFileThumb}>
                    {thumbSrcDoc ? (
                      <iframe
                        className={styles.designFileThumbFrame}
                        title={file.path}
                        sandbox=""
                        srcDoc={thumbSrcDoc}
                        tabIndex={-1}
                        aria-hidden="true"
                      />
                    ) : imageUrl ? (
                      <img className={styles.designFileThumbImage} src={imageUrl} alt={file.path} loading="lazy" />
                    ) : (
                      <div className={styles.designFileThumbFallback}>
                        <FallbackIcon size={22} aria-hidden="true" />
                        <span>{fileExtension(file.path)}</span>
                      </div>
                    )}
                  </div>
                  <div className={styles.designFileMeta}>
                    <div className={styles.designFileNameRow}>
                      <CloudTooltip label={file.path}>
                        <bdi className={styles.designFileName}>{file.path}</bdi>
                      </CloudTooltip>
                      {isEntry && <span className={styles.designFileEntryBadge}>{copy.entryBadge}</span>}
                    </div>
                    <div className={styles.designFileSub}>
                      <span>{formatBytes(file.sizeBytes)}</span>
                      {updatedLabel && <span> · {updatedLabel}</span>}
                    </div>
                  </div>
                </Button>
              </article>
            );
          })}
        </div>
      )}

      {confirmOpen && (
        <div className={styles.designFilesDialogBackdrop} role="presentation" onClick={() => !actionBusy && setConfirmOpen(false)}>
          <div
            className={styles.designFilesDialog}
            role="dialog"
            aria-modal="true"
            aria-label={copy.confirmTitle}
            data-testid="cloud-design-files-delete-dialog"
            onClick={e => e.stopPropagation()}
          >
            <h3>{copy.confirmTitle}</h3>
            <p>{copy.confirmBody(deletableList.length)}</p>
            {hasProtectedEntrySelected && (
              <p className={styles.designFilesReadOnlyHint}>{copy.confirmSkipEntry(project.entryPath)}</p>
            )}
            <ul className={styles.designFilesDeleteList}>
              {deletableList.map(filePath => (
                <li key={filePath}><bdi>{filePath}</bdi></li>
              ))}
            </ul>
            <div className={styles.designFilesDialogActions}>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                data-testid="cloud-design-files-delete-cancel"
                disabled={Boolean(actionBusy)}
                onClick={() => setConfirmOpen(false)}
              >
                {copy.cancel}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="primary"
                data-testid="cloud-design-files-delete-confirm"
                disabled={Boolean(actionBusy) || deletableList.length === 0}
                onClick={() => void handleConfirmDelete()}
              >
                {actionBusy === 'delete' ? copy.deleting : copy.confirmDelete}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
