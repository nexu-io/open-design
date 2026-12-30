import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { designRoutes, findDesignScenario } from '../../../shared/design-project';
import {
  formatAttachmentBytes,
  resourceAttachmentKey,
  type SuperAgentResourceAttachment,
  type SuperAgentResourceCatalog,
  type SuperAgentResourceKind,
} from '../../../shared/super-agent';
import { Skeleton } from '../components/ui/Skeleton';
import { useI18n } from '../i18n/I18n';
import type { Translate } from '../i18n/manifest';
import { RemixIcon } from '../icons/RemixIcons';
import { genreLabels } from '../motion/game/gameCardMeta';
import { fetchWorkspaceResources, uploadSuperAgentFile } from './superAgentClient';
import { trackV2ElementClicked } from '../motion/trackingV2';
import { sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../tracking/v2/contract';
import { RiCheckLine, RiErrorWarningLine, RiFolderOpenLine, RiLoader4Line, RiSearchLine, RiUpload2Line } from 'open-design-ui/icons';
import { curatedSkillCoverUrl } from './skillCoverArt';

export type ResourceCategoryTab =
  | 'all'
  | 'asset'
  | 'brand-kit'
  | 'motion-template'
  | 'design-template'
  | 'skills'
  | 'projects'
  | 'workflow'
  | 'model';

const CATEGORY_TABS: { id: ResourceCategoryTab; label: string; icon: string }[] = [
  { id: 'all', label: 'All resources', icon: 'apps-2-line' },
  { id: 'asset', label: 'Assets', icon: 'folder-open-line' },
  { id: 'brand-kit', label: 'Brand Kits', icon: 'palette-line' },
  { id: 'motion-template', label: 'Motion templates', icon: 'movie-line' },
  { id: 'design-template', label: 'Design templates', icon: 'layout-line' },
  { id: 'skills', label: 'Skill library', icon: 'sparkling-line' },
  { id: 'projects', label: 'Projects', icon: 'stack-line' },
  { id: 'workflow', label: 'Workflows', icon: 'route-line' },
  { id: 'model', label: 'Models', icon: 'robot-line' },
];

export function resourceKey(item: Pick<SuperAgentResourceAttachment, 'kind' | 'id' | 'versionId'>): string {
  return resourceAttachmentKey(item);
}

export function fileAttachmentIcon(filePath?: string, mimeType?: string): string {
  const lower = (filePath || '').toLowerCase();
  if (/\.mdx?$/.test(lower)) return 'markdown-line';
  if (/\.json$/.test(lower)) return 'braces-line';
  if (/\.(?:ts|tsx|js|jsx|mjs|cjs|html?|css|scss|py|go|rs|sh|ya?ml|xml)$/.test(lower)) return 'file-code-line';
  if ((mimeType || '').startsWith('image/') || /\.(?:png|jpe?g|webp|gif|avif|svg)$/.test(lower)) return 'file-image-line';
  if (/\.(?:txt|csv|log|pdf)$/.test(lower) || (mimeType || '').startsWith('text/')) return 'file-text-line';
  return 'file-line';
}

const NON_IMAGE_URL_RE = /\.(?:x?html?|htm)(?:$|[?#])/i;

export function resourceImagePreviewUrl(
  item: Pick<SuperAgentResourceAttachment, 'kind' | 'modality' | 'mimeType' | 'previewUrl' | 'swatches' | 'annotation'> & { id?: string },
): string | null {
  const annotation = item.annotation;
  if (item.kind === 'browser-annotation' && annotation?.mode === 'design-comment'
    && annotation.projectId && annotation.commentId
    && annotation.screenshotSource !== 'saved-design-comment') {
    return designRoutes.commentPreview(annotation.projectId, annotation.commentId);
  }
  if (item.id && (item.kind === 'design-skill' || item.kind === 'workflow' || item.kind === 'skill')) {
    const curated = curatedSkillCoverUrl(item.id, item.kind);
    if (curated) return curated;
  }
  const raw = item.previewUrl?.trim();
  if (!raw || NON_IMAGE_URL_RE.test(raw) || /^data:text\/html\b/i.test(raw)) {
    return null;
  }
  switch (item.kind) {
    case 'motion-template':
    case 'social-template':
    case 'game-project':
    case 'design-skill':
    case 'skill':
    case 'workflow':
    case 'browser-annotation':
      return raw;
    case 'asset':
      return item.modality === 'image' ? raw : null;
    case 'file':
      return item.mimeType?.startsWith('image/') ? raw : null;
    case 'brand-kit':
      return item.swatches?.length ? null : raw;
    default:
      return null;
  }
}

export function ResourceThumbImage({
  src,
  className,
  fallback,
}: {
  src: string | null | undefined;
  className?: string;
  fallback: ReactNode;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return <>{fallback}</>;
  }

  return (
    <img
      className={className}
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}

export function ResourceThumbnail({ item, iconSize }: { item: SuperAgentResourceAttachment; iconSize: number }) {
  const fallback = item.swatches?.length ? (
    <span className="om-sa-resource-swatches">
      {item.swatches.slice(0, 4).map((swatch, index) => (
        <span key={index} style={{ background: swatch }} />
      ))}
    </span>
  ) : (
    <RemixIcon name={resourceIcon(item)} size={iconSize} />
  );
  return <ResourceThumbImage src={resourceImagePreviewUrl(item)} fallback={fallback} />;
}

export function resourceIcon(
  item: Pick<SuperAgentResourceAttachment, 'kind' | 'modality' | 'annotation' | 'filePath' | 'mimeType' | 'title' | 'scenario'>,
): string {
  if (item.kind === 'browser-annotation') {
    if (item.annotation?.mode === 'screenshot') return 'camera-line';
    if (item.annotation?.mode === 'console') return 'terminal-box-fill';
    if (item.annotation?.mode === 'motion-selection') return 'movie-line';
    if (item.annotation?.mode === 'design-comment') return 'chat-1-line';
    if (item.annotation?.mode === 'code-selection') return 'code-s-slash-line';
    return 'focus-3-line';
  }
  if (item.kind === 'file') return fileAttachmentIcon(item.filePath || item.title, item.mimeType);
  if (item.kind === 'folder') return 'folder-line';
  if (item.kind === 'chat') return 'chat-1-line';
  if (item.kind === 'asset' || item.kind === 'model') {
    if (item.modality === 'video') return 'movie-line';
    if (item.modality === 'audio') return 'music-2-line';
    if (item.modality === '3d') return 'stack-line';
    return item.kind === 'model' ? 'robot-line' : 'image-line';
  }
  if (item.kind === 'brand-kit') return 'palette-line';
  if (item.kind === 'motion-template' || item.kind === 'social-template') return 'film-line';
  if (item.kind === 'design-template' || item.kind === 'design-project') {
    return findDesignScenario(item.scenario)?.icon ?? (item.kind === 'design-template' ? 'layout-line' : 'code-s-slash-line');
  }
  if (item.kind === 'skill' || item.kind === 'design-skill') return 'sparkling-line';
  if (item.kind === 'motion-project' || item.kind === 'tv-project') return 'clapperboard-line';
  if (item.kind === 'game-project') return 'gamepad-line';
  if (item.kind === 'workflow') return 'route-line';
  return 'code-s-slash-line';
}

export function resourceKindLabel(kind: SuperAgentResourceKind): string {
  switch (kind) {
    case 'asset': return 'Asset';
    case 'file': return 'File';
    case 'folder': return 'Folder';
    case 'chat': return 'Conversation';
    case 'brand-kit': return 'Brand Kit';
    case 'motion-template': return 'Motion template';
    case 'social-template': return 'Social template';
    case 'design-template': return 'Design template';
    case 'skill': return 'Creative skill';
    case 'design-skill': return 'Design skill';
    case 'design-project': return 'Design project';
    case 'motion-project': return 'Motion project';
    case 'tv-project': return 'Short Drama project';
    case 'workflow': return 'Workflow';
    case 'model': return 'Model';
    case 'game-project': return 'Game project';
    case 'browser-annotation': return 'Browser annotation';
    default: return 'Resource';
  }
}

export function resourceDisplayTitle({ kind, title }: SuperAgentResourceAttachment, t: Translate): string {
  return kind === 'skill' || kind === 'design-skill' || kind === 'workflow' ? t(title) : title;
}

export function resourceDisplaySubtitle({ kind, subtitle, scenario, modality, sizeBytes }: SuperAgentResourceAttachment, t: Translate): string | undefined {
  if (kind === 'file') {
    const size = formatAttachmentBytes(sizeBytes);
    const cleanSub = subtitle === 'Uploaded file' ? t('Uploaded file') : subtitle;
    return [cleanSub, size].filter(Boolean).join(' · ') || undefined;
  }
  if (kind === 'folder' || kind === 'chat') return subtitle ? t(subtitle) : undefined;
  if (!subtitle) return undefined;
  if (kind === 'model' || kind === 'browser-annotation' || kind === 'motion-template' || kind === 'social-template') return subtitle;
  if (kind === 'asset') {
    if (subtitle === 'upload') return t('Local upload');
    if (subtitle === 'generated') return t('AI generated');
    if (subtitle !== modality) return subtitle;
    return t(modality === 'image' ? 'Image' : modality === 'video' ? 'Video' : modality === '3d' ? '3D' : 'Audio');
  }

  const scenarioLabel = findDesignScenario(scenario)?.label;
  return subtitle.split(' · ').map(part => {
    if (scenarioLabel && part === scenario) return t(scenarioLabel);
    const genreKey = part.toLowerCase();
    if (kind === 'game-project' && Object.hasOwn(genreLabels, genreKey)) {
      return t(genreLabels[genreKey as keyof typeof genreLabels]);
    }
    return t(part);
  }).join(' · ');
}

/**
 * Resource picker panel with its own upload queue.
 *
 * Note: the Studio composer does not mount this panel; it uploads through
 * `ConversationStream.handleFilesUpload`, which also keeps a batch's successful files when a later file fails.
 * The panel is retained for reuse and keeps the same partial-success retention so a future mount inherits it.
 */
export function ResourcePickerPanel({
  open,
  chatId,
  initialCategory = 'all',
  selected,
  onToggle,
  onClear,
  onAddItems,
  onUploaded,
  onError,
}: {
  open: boolean;
  chatId?: string;
  initialCategory?: ResourceCategoryTab;
  selected: SuperAgentResourceAttachment[];
  onToggle: (item: SuperAgentResourceAttachment) => void;
  onClear: () => void;
  onAddItems: (items: SuperAgentResourceAttachment[]) => void;
  onUploaded?: () => void;
  onError: (message: string) => void;
}) {
  const { t, locale } = useI18n();
  const [category, setCategory] = useState<ResourceCategoryTab>(initialCategory);
  const [query, setQuery] = useState('');
  const [committedQuery, setCommittedQuery] = useState('');
  const [catalog, setCatalog] = useState<SuperAgentResourceCatalog | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    setCategory(initialCategory);
  }, [open, initialCategory]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    setLoadFailed(false);
    const timer = setTimeout(() => {
      void fetchWorkspaceResources({ kind: category, query: committedQuery, limit: 200, locale, signal: controller.signal })
        .then(result => {
          if (!cancelled) setCatalog(result);
        })
        .catch(() => {
          if (!cancelled && !controller.signal.aborted) setLoadFailed(true);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, committedQuery ? 160 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, category, committedQuery, retryToken, locale]);

  const selectedKeys = new Set(selected.map(resourceKey));

  const uploadSessionRef = useRef(0);
  const uploadSeqRef = useRef(0);
  const activeUploadIdRef = useRef<number | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);

  const prevChatIdRef = useRef(chatId);
  useEffect(() => {
    if (!open) {
      uploadSessionRef.current += 1;
      uploadAbortRef.current?.abort();
      uploadAbortRef.current = null;
      activeUploadIdRef.current = null;
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }, [open]);

  useEffect(() => {
    if (prevChatIdRef.current === chatId) return;
    prevChatIdRef.current = chatId;
    uploadSessionRef.current += 1;
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    activeUploadIdRef.current = null;
    setUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, [chatId]);

  useEffect(() => () => {
    uploadSessionRef.current += 1;
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    activeUploadIdRef.current = null;
  }, []);

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files?.length || activeUploadIdRef.current !== null) return;
    const sessionAtStart = uploadSessionRef.current;
    const uploadId = ++uploadSeqRef.current;
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    activeUploadIdRef.current = uploadId;
    setUploading(true);
    try {
      const added: SuperAgentResourceAttachment[] = [];
      const failed: string[] = [];
      for (const file of Array.from(files)) {
        if (uploadSessionRef.current !== sessionAtStart) break;
        try {
          const uploaded = await uploadSuperAgentFile(file, undefined, { chatId, signal: controller.signal });
          if (uploadSessionRef.current !== sessionAtStart) break;
          added.push(uploaded);
        } catch (error) {
          if (uploadSessionRef.current !== sessionAtStart) break;
          failed.push(error instanceof Error && error.message ? error.message : t('Could not upload file'));
        }
      }
      if (uploadSessionRef.current !== sessionAtStart) return;
      if (added.length > 0) {
        onAddItems(added);
        setRetryToken(value => value + 1);
        onUploaded?.();
      }
      if (failed.length > 0) {
        onError(failed[0]!);
      }
    } finally {
      if (uploadAbortRef.current === controller) uploadAbortRef.current = null;
      if (activeUploadIdRef.current === uploadId) {
        activeUploadIdRef.current = null;
        setUploading(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    }
  };

  return (
    <div className="om-sa-resource-popover-body" onKeyDown={event => event.stopPropagation()}>
      <div className="om-sa-resource-popover-toolbar">
        <label className="om-sa-resource-search">
          {loading ? <RiLoader4Line size={14} /> : <RiSearchLine size={14} />}
          <Input
            type="search"
            className="h-auto min-w-0 flex-1 rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
            inputClassName="px-0"
            value={query}
            onCompositionStart={() => { composingRef.current = true; }}
            onCompositionEnd={event => {
              const next = event.currentTarget.value;
              composingRef.current = false;
              setQuery(next);
              setCommittedQuery(next);
            }}
            onChange={event => {
              const next = event.target.value;
              setQuery(next);
              if (!composingRef.current && !(event.nativeEvent as InputEvent).isComposing) {
                setCommittedQuery(next);
              }
            }}
            placeholder={t('Search assets, Brand Kits, templates, skills…')}
            aria-label={t('Search workspace resources')}
          />
        </label>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={event => void handleUploadFiles(event.target.files)}
        />
        <Button
          variant="plain"
          type="button"
          className="om-sa-resource-upload-btn"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
        >
          {uploading ? <RiLoader4Line size={14} /> : <RiUpload2Line size={14} />}
          <span>{t(uploading ? 'Uploading…' : 'Upload')}</span>
        </Button>
      </div>

      <div className="om-sa-resource-tabs" role="tablist" aria-label={t('Resource categories')}>
        {CATEGORY_TABS.map(tab => (
          <Button
            key={tab.id}
            variant="plain"
            type="button"
            role="tab"
            aria-selected={category === tab.id}
            className="om-sa-resource-tab"
            onClick={() => {
              trackV2ElementClicked({
                page: 'chat',
                area: 'modal',
                element: 'filter',
                option_value: sanitizeSnakeEnum(tab.id) ?? 'all',
              }, { studio: 'super_agent' });
              setCategory(tab.id);
            }}
          >
            <RemixIcon name={tab.icon} size={13} />
            <span>{t(tab.label)}</span>
          </Button>
        ))}
      </div>

      <div className="om-sa-resource-popover-list" aria-busy={loading}>
        {loading && !catalog ? (
          Array.from({ length: 5 }, (_, index) => (
            <div key={index} className="om-sa-resource-skeleton">
              <Skeleton style={{ width: '100%', height: 42 }} />
            </div>
          ))
        ) : loadFailed ? (
          <div className="om-empty om-sa-resource-empty">
            <RiErrorWarningLine size={20} />
            <p>{t('Could not load workspace resources')}</p>
            <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => setRetryToken(value => value + 1)}>
              {t('Retry')}
            </Button>
          </div>
        ) : !catalog?.items.length ? (
          <div className="om-empty om-sa-resource-empty">
            <RiFolderOpenLine size={20} />
            <p>{t('No matching resources found')}</p>
          </div>
        ) : (
          catalog.items.map(item => {
            const isSelected = selectedKeys.has(resourceKey(item));
            const subtitle = resourceDisplaySubtitle(item, t);
            return (
              <Button
                key={resourceKey(item)}
                variant="plain"
                type="button"
                className="om-sa-resource-row"
                data-selected={isSelected || undefined}
                aria-pressed={isSelected}
                onClick={() => {
                  const workId = sanitizeV2EntityId(item.id);
                  trackV2ElementClicked({
                    page: 'chat',
                    area: 'modal',
                    element: 'use_template',
                    ...(workId ? { work_id: workId } : {}),
                    option_value: sanitizeSnakeEnum(item.kind) ?? 'other',
                  }, { studio: 'super_agent' });
                  onToggle(item);
                }}
              >
                <div className="om-sa-resource-thumb" aria-hidden="true">
                  <ResourceThumbnail item={item} iconSize={15} />
                </div>
                <div className="om-sa-resource-meta">
                  <strong>{resourceDisplayTitle(item, t)}</strong>
                  <small>{t(resourceKindLabel(item.kind))}{subtitle ? ` · ${subtitle}` : ''}</small>
                </div>
                <span className="om-sa-resource-check" aria-hidden="true">
                  {isSelected && <RiCheckLine size={14} />}
                </span>
              </Button>
            );
          })
        )}
      </div>

      <footer className="om-sa-resource-popover-foot">
        <span className="om-muted">
          {catalog ? t('{count} matching', { count: catalog.items.length }) : ''}
          {selected.length > 0 ? ` · ${t('{count} selected', { count: selected.length })}` : ''}
        </span>
        {selected.length > 0 && (
          <Button variant="plain" type="button" className="om-sa-chip-clear" onClick={onClear}>
            {t('Clear')}
          </Button>
        )}
      </footer>
    </div>
  );
}
