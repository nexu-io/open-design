import { isCloudFeatureEnabled } from '../utils/cloudFeatures';
import type { MentionMenuCategory } from './mentionCategories';
export { mapResourceTabToMentionCategory, type MentionMenuCategory } from './mentionCategories';
import { embeddedEditors } from '../gameHostBoundary/editor';
import { useStudioPortalContainer } from '../components/ui/PortalContainer';
import { Popover as BasePopover } from '@base-ui/react/popover';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import {
  forwardRef, useCallback, useEffect, useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { designRoutes } from '../../../shared/design-project';
import { isTvStudioArtifact, parseTvStudioArtifactUrl, readValidTvWorkspaceId } from '../../../shared/tv-studio-host';
import { fetchTvReferenceProjects } from './useComposerResources';
import { useAccountSummary } from '../motion/AccountSettings';
import {
  formatAttachmentBytes,
  type SuperAgentArtifact,
  type SuperAgentChatSummary,
  type SuperAgentResourceAttachment,
  type SuperAgentResourceCatalog,
} from '../../../shared/super-agent';
import { Skeleton } from '../components/ui/Skeleton';
import { designClient } from '../design/designClient';
import { ensureLocaleLoaded, translate, useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { listAssetsCached } from '../motion/assetClient';
import { assetAttachments, designTemplateToAttachment, loadCloudMotionTemplatesForMention, motionTemplateToAttachment } from './composerCatalog';
import { motionApi, type ProjectCatalog } from '../motion/useWorkspace';
import { getCachedCloudDisklessMode, isKnownCloudGuest, useCloudDisklessMode, useIsKnownCloudGuest } from '../utils/cloudRuntime';
import {
  ResourceThumbnail,
  resourceDisplaySubtitle,
  resourceDisplayTitle,
  resourceKey,
  resourceKindLabel,
} from './ResourcePickerDialog';
import { fetchSuperAgentWorkspaceFiles, fetchWorkspaceResources } from './superAgentClient';
import { isMediaArtifact, mediaArtifactAttachment } from './assetPresentation';
import type { ComposerSubmenuKind } from './useComposerResources';
import { ComposerSubmenu } from './ComposerSubmenu';
import { RiArrowLeftLine, RiArrowRightSLine, RiCheckLine, RiCloseLine, RiSearchLine } from 'open-design-ui/icons';

export type ComposerCommandId = 'compact' | 'export-logs' | 'feedback';

type AttachmentView = 'attachments' | 'workspace' | 'motion-attachments' | 'motion-workspace' | 'brand-kits';
export type ComposerMentionMenuSource = 'at' | 'plus' | 'slash' | 'design-attachments' | AttachmentView;

export function anchorsToAttachmentButton(source: ComposerMentionMenuSource) {
  return source === 'design-attachments' || source === 'motion-attachments'
    || source === 'motion-workspace' || source === 'brand-kits';
}

export type ComposerMentionMenuHandle = {
  move: (delta: -1 | 1) => void;
  confirm: () => boolean;
};

type MenuActionEntry = {
  entryType: 'action';
  id: 'upload-files' | 'upload-folder' | Exclude<AttachmentView, 'attachments' | 'motion-attachments'> | ComposerSubmenuKind;
  label: string;
  subtitle?: string;
  icon: string;
};

type MenuCommandEntry = {
  entryType: 'command';
  id: ComposerCommandId;
  label: string;
  description: string;
  icon: string;
};

type MenuResourceEntry = {
  entryType: 'item';
  id: string;
  item: SuperAgentResourceAttachment;
  score: number;
};

type MenuEntry = MenuActionEntry | MenuCommandEntry | MenuResourceEntry;

type MenuSection = {
  id: string;
  title: string;
  topScore: number;
  entries: MenuEntry[];
};

function artifactToMentionItem(artifact: SuperAgentArtifact): SuperAgentResourceAttachment | null {
  if (artifact.kind === 'workspace-file' && artifact.filePath) {
    return {
      id: artifact.id.startsWith('file:') ? artifact.id.slice('file:'.length) : artifact.id,
      kind: 'file',
      title: artifact.title,
      subtitle: artifact.subtitle || artifact.filePath,
      filePath: artifact.filePath,
      rootKey: artifact.rootKey,
      artifactId: artifact.id,
      sizeBytes: artifact.sizeBytes,
      mimeType: artifact.mimeType,
      previewUrl: artifact.url,
    };
  }
  if (isMediaArtifact(artifact.kind)) return mediaArtifactAttachment(artifact);
  if (artifact.kind === 'brand-kit' && artifact.kitId) {
    return {
      id: artifact.kitId,
      kind: 'brand-kit',
      title: artifact.title,
      subtitle: artifact.subtitle,
    };
  }
  if (artifact.kind === 'design-project' && artifact.projectId) {
    return {
      id: artifact.projectId,
      kind: 'design-project',
      title: artifact.title,
      subtitle: artifact.subtitle,
      scenario: artifact.scenario,
      previewUrl: artifact.url,
    };
  }
  if (artifact.kind === 'motion-project' && artifact.projectId) {
    return {
      id: artifact.projectId,
      kind: 'motion-project',
      title: artifact.title,
      subtitle: artifact.subtitle,
    };
  }
  if (artifact.kind === 'game-project' && artifact.projectId) {
    return {
      id: artifact.projectId,
      kind: 'game-project',
      title: artifact.title,
      subtitle: artifact.subtitle,
    };
  }
  if (isTvStudioArtifact(artifact) && isCloudFeatureEnabled('opentvCloud')) {
    const parsed = parseTvStudioArtifactUrl(artifact.url);
    if (parsed?.projectId) {
      return {
        id: parsed.projectId,
        kind: 'tv-project',
        title: artifact.title,
        subtitle: artifact.subtitle || 'Short Drama Studio',
      };
    }
  }
  return null;
}

function matchesSearchTerms(item: SuperAgentResourceAttachment, terms: string[], translatedTitle?: string): boolean {
  if (!terms.length) return true;
  const hay = [
    item.title,
    translatedTitle,
    item.subtitle,
    item.filePath,
    item.id,
    item.scenario,
    ...(item.tags ?? []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return terms.every(term => hay.includes(term));
}

function scoreMentionMatch(item: SuperAgentResourceAttachment, queryLower: string, terms: string[]): number {
  let score = 0;
  if (queryLower) {
    const titleLower = item.title.toLowerCase();
    const dotIdx = item.kind === 'file' ? titleLower.lastIndexOf('.') : -1;
    const stem = dotIdx > 0 ? titleLower.slice(0, dotIdx) : titleLower;
    if (titleLower === queryLower || stem === queryLower) {
      score = 1000;
    } else if (titleLower.startsWith(queryLower)) {
      score = 600;
    } else if (titleLower.includes(queryLower)) {
      score = 350;
    } else if (terms.length > 1 && terms.every(t => titleLower.includes(t))) {
      score = 280;
    } else if (item.filePath) {
      const pathLower = item.filePath.toLowerCase();
      const base = pathLower.slice(pathLower.lastIndexOf('/') + 1);
      if (base.startsWith(queryLower)) score = 300;
      else if (base.includes(queryLower)) score = 200;
      else if (pathLower.includes(queryLower)) score = 100;
    }
    if (score === 0 && terms.length > 0) {
      const meta = [item.filePath, item.subtitle, item.scenario, ...(item.tags ?? [])]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (terms.every(t => meta.includes(t))) score = 100;
    }
  }
  if (item.kind === 'file') score += 30;
  if (item.filePath) {
    score -= Math.min(80, item.filePath.length * 0.4);
  }
  return score;
}

function interleaveByKind(items: SuperAgentResourceAttachment[]): SuperAgentResourceAttachment[] {
  const buckets = new Map<SuperAgentResourceAttachment['kind'], SuperAgentResourceAttachment[]>();
  for (const item of items) {
    const list = buckets.get(item.kind);
    if (list) list.push(item);
    else buckets.set(item.kind, [item]);
  }
  if (buckets.size <= 1) return items;
  const queues = [...buckets.values()];
  const out: SuperAgentResourceAttachment[] = [];
  for (let idx = 0; out.length < items.length; idx += 1) {
    for (const queue of queues) {
      if (idx < queue.length) out.push(queue[idx]!);
    }
  }
  return out;
}

async function enrichCloudMentionCatalog(
  base: SuperAgentResourceCatalog | null,
  options: { category: MentionMenuCategory | 'motion-project'; query: string; locale: string; workspaceId?: string },
): Promise<SuperAgentResourceCatalog | null> {
  if (!getCachedCloudDisklessMode()) return base;
  const { category, query, locale, workspaceId } = options;
  const guest = isKnownCloudGuest();
  const opentvCloudEnabled = isCloudFeatureEnabled('opentvCloud');
  const wantAssets = !guest && (category === 'all' || category === 'asset');
  const wantTemplates = embeddedEditors && (category === 'all' || category === 'template');
  const wantProjects = embeddedEditors && !guest && (category === 'all' || category === 'projects');

  const [assetsRes, motionTemplatesRes, designTemplatesRes, designProjectsRes, motionProjectsRes, tvProjectsRes] = await Promise.allSettled([
    wantAssets
      ? listAssetsCached({ ...(query ? { query } : {}), limit: category === 'asset' ? 60 : 24 })
      : Promise.resolve(null),
    wantTemplates
      ? loadCloudMotionTemplatesForMention(locale, query)
      : Promise.resolve(null),
    wantTemplates
      ? designClient.listTemplates({ ...(query ? { q: query } : {}), limit: category === 'template' ? 60 : 24 })
      : Promise.resolve(null),
    wantProjects
      ? designClient.listProjects({ trashed: false })
      : Promise.resolve(null),
    wantProjects || (embeddedEditors && !guest && category === 'motion-project')
      ? motionApi<ProjectCatalog>('/projects', { suppressAuthRecovery: true })
      : Promise.resolve(null),
    opentvCloudEnabled && !guest && (category === 'all' || category === 'projects' || category === 'motion-project')
      ? fetchTvReferenceProjects(workspaceId)
      : Promise.resolve(null),
  ]);

  const merged: SuperAgentResourceAttachment[] = [];
  const seen = new Set<string>();
  const pushUnique = (item: SuperAgentResourceAttachment) => {
    const key = resourceKey(item);
    if (seen.has(key)) return;
    seen.add(key);
    merged.push(item);
  };

  for (const item of base?.items ?? []) pushUnique(item);

  if (designProjectsRes.status === 'fulfilled' && designProjectsRes.value?.projects) {
    for (const project of designProjectsRes.value.projects) {
      if (project.trashedAt) continue;
      pushUnique({
        id: project.id,
        kind: 'design-project',
        title: project.title,
        subtitle: project.scenario,
        scenario: project.scenario,
        previewUrl: project.previewBase ? `${project.previewBase}${project.entry}` : designRoutes.raw(project.id, project.entry),
      });
    }
  }

  if (motionProjectsRes.status === 'fulfilled' && Array.isArray(motionProjectsRes.value?.projects)) {
    for (const project of motionProjectsRes.value.projects) {
      if (project.trashedAt || !project.id) continue;
      pushUnique({
        id: project.id,
        kind: 'motion-project',
        title: project.title,
        subtitle: project.templateId ? `Template · ${project.templateId}` : 'Motion project',
      });
    }
  }

  if (tvProjectsRes.status === 'fulfilled' && Array.isArray(tvProjectsRes.value)) {
    tvProjectsRes.value.forEach(pushUnique);
  }

  if (assetsRes.status === 'fulfilled' && assetsRes.value?.assets) {
    assetAttachments(assetsRes.value.assets).forEach(pushUnique);
  }

  if (motionTemplatesRes.status === 'fulfilled' && motionTemplatesRes.value) {
    motionTemplatesRes.value.map(motionTemplateToAttachment).forEach(pushUnique);
  }

  if (designTemplatesRes.status === 'fulfilled' && designTemplatesRes.value?.items) {
    designTemplatesRes.value.items.map(designTemplateToAttachment).forEach(pushUnique);
  }

  const baseCounts = base?.counts ?? {
    assets: 0,
    brandKits: 0,
    officialBrandKits: 0,
    motionTemplates: 0,
    designTemplates: 0,
    skills: 0,
    designSkills: 0,
    designProjects: 0,
    motionProjects: 0,
    mediaProvidersAvailable: 0,
    workflows: 0,
    models: 0,
    games: 0,
  };
  return {
    generatedAt: base?.generatedAt ?? Date.now(),
    items: merged,
    counts: {
      ...baseCounts,
      assets: assetsRes.status === 'fulfilled' && assetsRes.value ? assetsRes.value.assets.length : baseCounts.assets,
      motionTemplates: motionTemplatesRes.status === 'fulfilled' && motionTemplatesRes.value ? motionTemplatesRes.value.length : baseCounts.motionTemplates,
      designTemplates: designTemplatesRes.status === 'fulfilled' && designTemplatesRes.value ? designTemplatesRes.value.items.length : baseCounts.designTemplates,
      designProjects: designProjectsRes.status === 'fulfilled' && designProjectsRes.value ? designProjectsRes.value.projects.length : baseCounts.designProjects,
      motionProjects:
        motionProjectsRes.status === 'fulfilled' && Array.isArray(motionProjectsRes.value?.projects)
          ? motionProjectsRes.value.projects.filter(project => !project.trashedAt && Boolean(project.id)).length
          : baseCounts.motionProjects,
    },
  };
}

type MentionMenuProps = {
  open: boolean;
  source: ComposerMentionMenuSource;
  toolbarAction?: 'brand-kit' | 'skills';
  assetsOnly?: boolean;
  anchorRef: React.RefObject<HTMLElement | null>;
  query: string;
  category?: MentionMenuCategory;
  currentChatId?: string | null;
  workingDir?: string;
  activeArtifacts?: SuperAgentArtifact[];
  conversations?: SuperAgentChatSummary[];
  selected: SuperAgentResourceAttachment[];
  onQueryChange: (query: string) => void;
  onCategoryChange?: (category: MentionMenuCategory) => void;
  onSelectItem: (item: SuperAgentResourceAttachment) => void;
  onUploadFiles: () => void;
  onUploadFolder: () => void;
  onAttachmentViewChange?: (view: AttachmentView) => void;
  onRunCommand?: (command: ComposerCommandId) => void;
  onClose: (refocusComposer?: boolean) => void;
};

export const ComposerMentionMenu = forwardRef<ComposerMentionMenuHandle, MentionMenuProps>(
  function ComposerMentionMenu(props, ref) {
    const { open, source, anchorRef, onClose } = props;
    return (
      <BasePopover.Root
        open={open}
        modal={false}
        onOpenChange={(nextOpen, details) => {
          if (nextOpen) return;
          const target = details.event?.target as HTMLElement | null;
          if (details.reason === 'outside-press' && target) {
            if (target.closest('[data-mention-trigger="plus"]')) {
              details.cancel();
              return;
            }
            if (source === 'at' && anchorRef.current?.contains(target)) {
              details.cancel();
              return;
            }
          }
          if (details.reason === 'focus-out') {
            const nextFocus =
              details.event && 'relatedTarget' in details.event
                ? (details.event.relatedTarget as HTMLElement | null)
                : null;
            if (nextFocus && anchorRef.current?.contains(nextFocus)) {
              details.cancel();
              return;
            }
          }
          onClose(details.reason === 'escape-key');
        }}
      >
        <MentionPanel {...props} ref={ref} />
      </BasePopover.Root>
    );
  },
);

type Flyout = { view: AttachmentView; focus: boolean };
// Leave room for a compact picker plus the gap and viewport margin.
const MIN_FLYOUT_SPACE = 240;

const MentionPanel = forwardRef<ComposerMentionMenuHandle, MentionMenuProps & {
  flyout?: { label: string; focus: boolean; back: () => void };
}>(function MentionPanelContent(props, ref) {
  const {
    open,
    source,
    toolbarAction,
    assetsOnly,
    anchorRef,
    query: searchQuery,
    category: requestedCategory = 'all',
    currentChatId,
    workingDir,
    activeArtifacts = [],
    conversations = [],
    selected,
    onQueryChange,
    onSelectItem,
    onUploadFiles,
    onUploadFolder,
    onAttachmentViewChange,
    onRunCommand,
    onClose,
    flyout,
  } = props;
  const [child, setChild] = useState<Flyout | null>(null);
  const optionId = useId();
  const { t, locale } = useI18n();
  const cloudDiskless = useCloudDisklessMode();
  const cloudGuest = useIsKnownCloudGuest();
  const { account } = useAccountSummary({ eager: false });
  const activeTvWorkspaceId = readValidTvWorkspaceId(
    account?.activeWorkspace?.externalWorkspaceId ?? account?.activeWorkspace?.id ?? null,
  );
  const portalContainer = useStudioPortalContainer();
  const isDesignMenu = source === 'design-attachments';
  const buttonAnchored = anchorsToAttachmentButton(source);
  const [submenu, setSubmenu] = useState<ComposerSubmenuKind | null>(null);
  const isAttachmentMenu = source === 'attachments' || source === 'motion-attachments' || isDesignMenu;
  // Searching the flyout must not reset the highlighted parent action.
  const query = isAttachmentMenu ? '' : searchQuery;
  const isMotionSearch = source === 'motion-workspace' || source === 'brand-kits';
  const showsSearch = source === 'plus' || source === 'workspace' || isMotionSearch;
  const category = source === 'motion-workspace' ? 'assets-projects' : source === 'brand-kits' ? 'brand-kit' : requestedCategory;
  const searchPlaceholder = source === 'motion-workspace'
    ? t('Search assets and projects…')
    : source === 'brand-kits' ? t('Search brand kits…') : t('Search files, chats, templates, skills, Brand Kits…');
  const browsesResources = open && !isAttachmentMenu && source !== 'slash';
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const scrollTimerRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const [catalog, setCatalog] = useState<SuperAgentResourceAttachment[]>([]);
  const [workspaceFiles, setWorkspaceFiles] = useState<SuperAgentResourceAttachment[]>([]);
  const [loadingResources, setLoadingResources] = useState(false);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [listScrolling, setListScrolling] = useState(false);
  const [listFadeBottom, setListFadeBottom] = useState(false);

  const syncListFade = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const hasMoreBelow = el.scrollHeight - el.clientHeight - el.scrollTop > 4;
    setListFadeBottom(prev => (prev === hasMoreBelow ? prev : hasMoreBelow));
  }, []);

  const handleListScroll = useCallback(() => {
    syncListFade();
    setListScrolling(true);
    if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = window.setTimeout(() => {
      scrollTimerRef.current = null;
      setListScrolling(false);
    }, 750);
  }, [syncListFade]);

  useEffect(() => () => {
    if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
  }, []);

  useEffect(() => {
    lastPointerRef.current = null;
    setChild(null);
  }, [open, source]);

  useEffect(() => {
    if (flyout?.focus === false) return;
    if (!open || (!showsSearch && !isAttachmentMenu)) return;
    const raf = window.requestAnimationFrame(() => {
      if (showsSearch) searchInputRef.current?.focus();
      else listRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, showsSearch, isAttachmentMenu, source, flyout?.focus]);

  useEffect(() => {
    if (!browsesResources || (category !== 'all' && category !== 'file')) {
      setLoadingFiles(false);
      return;
    }
    let cancelled = false;
    setLoadingFiles(true);
    const run = () => {
      fetchSuperAgentWorkspaceFiles({
        chatId: currentChatId,
        workingDir,
        query: query.trim() || undefined,
        limit: category === 'file' ? 80 : 32,
      })
        .then(items => {
          if (!cancelled) setWorkspaceFiles(items);
        })
        .catch(() => {
          if (!cancelled) setWorkspaceFiles([]);
        })
        .finally(() => {
          if (!cancelled) setLoadingFiles(false);
        });
    };
    const timer = query.trim() ? window.setTimeout(run, 90) : (run(), undefined);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [browsesResources, category, currentChatId, workingDir, query]);

  useEffect(() => {
    if (!browsesResources || category === 'file' || category === 'chat') {
      setLoadingResources(false);
      return;
    }
    let cancelled = false;
    setLoadingResources(true);
    const apiKind =
      category === 'template'
        ? 'templates'
        : category === 'brand-kit' || category === 'asset' || category === 'projects' || category === 'model'
          ? category
          : 'all';
    const searchQuery = query.trim();
    const run = () => {
      const kinds = category === 'assets-projects' ? ['asset', 'motion-project'] : [apiKind];
      const requests = kinds.map(kind => fetchWorkspaceResources({
        kind,
        query: searchQuery || undefined,
        limit: category === 'all' ? 160 : 120,
      }).catch(() => null).then(base => enrichCloudMentionCatalog(base, {
        category: category === 'assets-projects' ? (kind === 'asset' ? 'asset' : 'motion-project') : category,
        query: searchQuery,
        locale,
        workspaceId: activeTvWorkspaceId,
      })));
      void Promise.all([
        Promise.allSettled(requests),
        /\p{Script=Han}/u.test(searchQuery) ? ensureLocaleLoaded('zh-CN').catch(() => {}) : undefined,
      ])
        .then(([results]) => {
          if (cancelled) return;
          const items = results.flatMap(result => result.status === 'fulfilled' ? result.value?.items ?? [] : []);
          setCatalog(items);
        })
        .finally(() => {
          if (!cancelled) setLoadingResources(false);
        });
    };
    const timer = query.trim() ? window.setTimeout(run, 90) : (run(), undefined);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [browsesResources, category, locale, query, cloudDiskless, cloudGuest, activeTvWorkspaceId]);

  const selectedKeys = useMemo(() => new Set(selected.map(resourceKey)), [selected]);
  const queryLower = useMemo(() => query.trim().toLowerCase(), [query]);
  const terms = useMemo(
    () => (queryLower ? queryLower.split(/\s+/).filter(Boolean) : []),
    [queryLower],
  );

  const sections = useMemo<MenuSection[]>(() => {
    if (!open) return [];
    if (isDesignMenu) {
      const entries: MenuActionEntry[] = [
        { entryType: 'action', id: 'upload-files', label: t('Local upload'), icon: 'file-add-line' },
        { entryType: 'action', id: 'asset', label: t('From asset library'), icon: 'image-line' },
      ];
      if (!assetsOnly) {
        if (toolbarAction !== 'brand-kit') entries.push({ entryType: 'action', id: 'brand-kit', label: t('Brand Kit'), icon: 'palette-line' });
        entries.push({ entryType: 'action', id: 'projects', label: t('Reference other projects'), icon: 'folder-line' });
        if (toolbarAction !== 'skills') entries.push({ entryType: 'action', id: 'skills', label: t('Skills & Workflows'), icon: 'sparkling-line' });
        entries.push({ entryType: 'action', id: 'templates', label: t('Templates'), icon: 'layout-grid-line' });
      }
      return [{ id: 'design-attachments', title: '', topScore: -1, entries }];
    }
    if (isAttachmentMenu) {
      const entries: MenuActionEntry[] = [
        { entryType: 'action', id: 'upload-files', label: t('Upload files…'), icon: 'upload-2-line' },
        { entryType: 'action', id: 'upload-folder', label: t('Attach folder…'), icon: 'folder-add-line' },
        {
          entryType: 'action',
          id: source === 'motion-attachments' ? 'motion-workspace' : 'workspace',
          label: t('Select from workspace'),
          icon: 'folder-line',
        },
      ];
      if (source === 'motion-attachments') {
        entries.push({ entryType: 'action', id: 'brand-kits', label: t('Brand Kits'), icon: 'palette-line' });
      }
      return [{ id: 'add', title: '', topScore: -1, entries }];
    }
    const built: MenuSection[] = [];
    const perSectionCap = category === 'all' ? 6 : 80;
    const hasSearch = terms.length > 0;

    const toResourceSection = (
      id: string,
      title: string,
      prefix: string,
      items: SuperAgentResourceAttachment[],
      cap: number,
    ): MenuSection | null => {
      if (items.length === 0) return null;
      const scored: MenuResourceEntry[] = items.map(item => ({
        entryType: 'item',
        id: `${prefix}:${resourceKey(item)}`,
        item,
        score: hasSearch ? scoreMentionMatch(item, queryLower, terms) : 0,
      }));
      if (hasSearch) {
        scored.sort((a, b) => b.score - a.score);
      }
      const sliced = scored.slice(0, cap);
      const topScore = sliced[0]?.score ?? 0;
      return { id, title, topScore, entries: sliced };
    };

    let commandsSection: MenuSection | null = null;
    if (onRunCommand && (source === 'slash' || (source !== 'workspace' && category === 'all'))) {
      const commandDefs: Array<{
        id: ComposerCommandId;
        label: string;
        description: string;
        icon: string;
        keywords: string;
      }> = [
        {
          id: 'compact',
          label: t('Compact'),
          description: t('Compact older conversation history'),
          icon: 'refresh-line',
          keywords: 'compact compress history context summary 压缩 上下文 历史',
        },
        {
          id: 'export-logs',
          label: t('Export'),
          description: t('Download this session log as a ZIP archive'),
          icon: 'download-2-line',
          keywords: 'export log logs zip download archive diagnostic 导出 日志',
        },
        {
          id: 'feedback',
          label: t('Feedback'),
          description: t('Record feedback about this session'),
          icon: 'chat-1-line',
          keywords: 'feedback report bug issue comment 反馈 问题',
        },
      ];
      const commandEntries: MenuCommandEntry[] = [];
      for (const cmd of commandDefs) {
        const searchText = `${cmd.label} ${cmd.description} ${cmd.keywords}`.toLowerCase();
        if (!hasSearch || terms.every(term => searchText.includes(term))) {
          commandEntries.push({
            entryType: 'command',
            id: cmd.id,
            label: cmd.label,
            description: cmd.description,
            icon: cmd.icon,
          });
        }
      }
      if (commandEntries.length > 0) {
        commandsSection = { id: 'commands', title: t('Commands'), topScore: -1, entries: commandEntries };
      }
    }

    if (source === 'slash') {
      return commandsSection ? [commandsSection] : [];
    }

    let addSection: MenuSection | null = null;
    if (source !== 'workspace' && (category === 'all' || category === 'file')) {
      const actionEntries: MenuActionEntry[] = [];
      const uploadText = `${t('Upload files…')} upload file attach`.toLowerCase();
      const folderText = `${t('Attach folder…')} folder directory attach`.toLowerCase();
      if (!hasSearch || terms.every(term => uploadText.includes(term))) {
        actionEntries.push({
          entryType: 'action',
          id: 'upload-files',
          label: t('Upload files…'),
          subtitle: t('Markdown, code, JSON, PDF, images, or media'),
          icon: 'upload-2-line',
        });
      }
      if (!hasSearch || terms.every(term => folderText.includes(term))) {
        actionEntries.push({
          entryType: 'action',
          id: 'upload-folder',
          label: t('Attach folder…'),
          subtitle: t('Import all readable files from a local folder'),
          icon: 'folder-add-line',
        });
      }
      if (actionEntries.length > 0) {
        addSection = { id: 'add', title: t('Add'), topScore: -1, entries: actionEntries };
      }
    }

    const openTabKeys = new Set<string>();
    if (category === 'all' && activeArtifacts.length > 0) {
      const seenTabKeys = new Set<string>();
      const openTabItems = activeArtifacts
        .map(artifactToMentionItem)
        .filter((item): item is SuperAgentResourceAttachment => {
          if (!item || !matchesSearchTerms(item, terms)) return false;
          const key = resourceKey(item);
          if (seenTabKeys.has(key)) return false;
          seenTabKeys.add(key);
          return true;
        });
      const tabSec = toResourceSection('tabs', t('Open tabs'), 'tab', openTabItems, 6);
      if (tabSec) {
        for (const entry of tabSec.entries) {
          if (entry.entryType === 'item') openTabKeys.add(resourceKey(entry.item));
        }
        built.push(tabSec);
      }
    }

    if (category === 'all' || category === 'file') {
      const filteredFiles = workspaceFiles.filter(item => !openTabKeys.has(resourceKey(item)) && matchesSearchTerms(item, terms));
      const fileSec = toResourceSection('files', t('Files & folders'), 'file', filteredFiles, category === 'all' ? 8 : 80);
      if (fileSec) built.push(fileSec);
    }

    if (category === 'all' || category === 'chat') {
      const chatItems: SuperAgentResourceAttachment[] = conversations
        .filter(c => c.id !== currentChatId)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((c): SuperAgentResourceAttachment => ({
          id: c.id,
          chatId: c.id,
          kind: 'chat',
          title: c.title || t('New conversation'),
          subtitle: t('{count} messages', { count: c.messageCount }),
          updatedAt: c.updatedAt,
          tags: [c.intent || 'chat', c.engine],
        }))
        .filter(item => matchesSearchTerms(item, terms));
      const chatSec = toResourceSection('chats', t('Conversations'), 'chat', chatItems, category === 'all' ? 5 : 60);
      if (chatSec) built.push(chatSec);
    }

    const matchChineseTitles = /\p{Script=Han}/u.test(queryLower);
    const catalogItems = catalog.filter(item =>
      !openTabKeys.has(resourceKey(item))
      && matchesSearchTerms(
        item, terms, matchChineseTitles ? resourceDisplayTitle(item, title => translate('zh-CN', title)) : undefined,
      ),
    );

    if (category === 'all' || category === 'skills') {
      const skills = catalogItems.filter(item => item.kind === 'skill' || item.kind === 'design-skill' || item.kind === 'workflow');
      const sec = toResourceSection('skills', t('Skills & Workflows'), 'skill', skills, perSectionCap);
      if (sec) built.push(sec);
    }

    if (category === 'all' || category === 'brand-kit' || category === 'model') {
      const wantBrands = category === 'all' || category === 'brand-kit';
      const wantModels = category === 'all' || category === 'model';
      const brandsAndModels = catalogItems.filter(
        item => (wantBrands && item.kind === 'brand-kit') || (wantModels && item.kind === 'model'),
      );
      const sec = toResourceSection(
        'brand-models',
        category === 'model' ? t('Models') : category === 'brand-kit' ? t('Brand Kits') : t('Brand Kits & Models'),
        'bm',
        brandsAndModels,
        perSectionCap,
      );
      if (sec) built.push(sec);
    }

    if (category === 'all' || category === 'template') {
      const templates = catalogItems.filter(item => item.kind === 'design-template' || item.kind === 'motion-template');
      const sec = toResourceSection('templates', t('Templates'), 'tpl', templates, perSectionCap);
      if (sec) built.push(sec);
    }

    if (category === 'assets-projects') {
      const assets = toResourceSection(
        'assets', t('Assets'), 'asset', catalogItems.filter(item => item.kind === 'asset'), perSectionCap,
      );
      const projects = toResourceSection(
        'projects',
        t('Projects'),
        'project',
        catalogItems.filter(item => item.kind === 'motion-project' || item.kind === 'tv-project'),
        perSectionCap,
      );
      if (assets) built.push(assets);
      if (projects) built.push(projects);
    } else if (category === 'all' || category === 'asset' || category === 'projects') {
      const wantAssets = category === 'all' || category === 'asset';
      const wantProjects = category === 'all' || category === 'projects';
      const assetsAndProjects = catalogItems.filter(
        item =>
          (wantAssets && item.kind === 'asset')
          || (wantProjects
            && (item.kind === 'design-project' || item.kind === 'motion-project' || item.kind === 'game-project' || item.kind === 'tv-project')),
      );
      const sec = toResourceSection(
        'assets-projects',
        category === 'asset' ? t('Assets') : category === 'projects' ? t('Projects') : t('Assets & Projects'),
        'ap',
        !hasSearch && category === 'all' ? interleaveByKind(assetsAndProjects) : assetsAndProjects,
        perSectionCap,
      );
      if (sec) built.push(sec);
    }

    if ((category === 'all' || category === 'assets-projects') && hasSearch && built.length > 1) {
      built.sort((a, b) => b.topScore - a.topScore);
    }

    if (commandsSection) {
      built.unshift(commandsSection);
    }
    if (addSection) {
      built.unshift(addSection);
    }

    return built;
  }, [open, source, isDesignMenu, toolbarAction, assetsOnly, isAttachmentMenu, category, queryLower, terms, activeArtifacts, workspaceFiles, conversations, currentChatId, catalog, onRunCommand, t]);

  const flatEntries = useMemo(
    () => sections.flatMap(sec => sec.entries),
    [sections],
  );

  useEffect(() => {
    setActiveIndex(0);
    setSubmenu(null);
  }, [open, source, query, category]);

  useEffect(() => {
    if (flatEntries.length === 0) {
      if (activeIndex !== 0) setActiveIndex(0);
      return;
    }
    if (activeIndex >= flatEntries.length) {
      setActiveIndex(flatEntries.length - 1);
    }
  }, [flatEntries.length, activeIndex]);

  useEffect(() => {
    if (!open) return;
    const node = itemRefs.current[activeIndex];
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, [open, source, activeIndex]);

  useEffect(() => {
    if (!open) {
      setListScrolling(false);
      setListFadeBottom(false);
      return;
    }
    const raf = window.requestAnimationFrame(syncListFade);
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      return () => window.cancelAnimationFrame(raf);
    }
    const ro = new ResizeObserver(syncListFade);
    ro.observe(el);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [open, flatEntries.length, syncListFade]);

  const anyRefreshing =
    (category === 'file' && loadingFiles)
    || (category === 'all' && (loadingResources || loadingFiles))
    || (category !== 'all' && category !== 'file' && category !== 'chat' && loadingResources);
  const isLoading = flatEntries.length === 0 && anyRefreshing;

  const triggerEntry = useCallback(
    (entry: MenuEntry | undefined): boolean => {
      if (!entry) return false;
      if (entry.entryType === 'action') {
        if (entry.id === 'upload-files') onUploadFiles();
        else if (entry.id === 'upload-folder') onUploadFolder();
        else itemRefs.current[activeIndex]?.click();
        return true;
      }
      if (entry.entryType === 'command') {
        onRunCommand?.(entry.id);
        return true;
      }
      onSelectItem(entry.item);
      return true;
    },
    [onSelectItem, onUploadFiles, onUploadFolder, activeIndex, onRunCommand],
  );

  const confirmActive = useCallback((): boolean => {
    if (flatEntries.length > 0) {
      return triggerEntry(flatEntries[activeIndex]);
    }
    if (!anyRefreshing) {
      onClose(true);
      return true;
    }
    return false;
  }, [flatEntries, activeIndex, anyRefreshing, triggerEntry, onClose]);

  useImperativeHandle(
    ref,
    () => ({
      move(delta) {
        if (!flatEntries.length) return;
        setActiveIndex(prev => (prev + delta + flatEntries.length) % flatEntries.length);
      },
      confirm() {
        return confirmActive();
      },
    }),
    [flatEntries, confirmActive],
  );

  const handlePopupKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (flyout) {
        event.stopPropagation();
        if (event.key === 'Escape' || (event.key === 'ArrowLeft' && !(event.target instanceof HTMLInputElement))) {
          event.preventDefault();
          flyout.back();
          return;
        }
      } else if (isAttachmentMenu && event.key === 'ArrowRight') {
        const entry = flatEntries[activeIndex];
        if (entry?.entryType === 'action' && entry.id !== 'upload-files' && entry.id !== 'upload-folder') {
          event.preventDefault();
          confirmActive();
        }
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (submenu) setSubmenu(null);
        else onClose(true);
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        setChild(null);
        setSubmenu(null);
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (flatEntries.length) setActiveIndex(prev => (prev + 1) % flatEntries.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (flatEntries.length) setActiveIndex(prev => (prev - 1 + flatEntries.length) % flatEntries.length);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        const targetEl = event.target as HTMLElement | null;
        if (isAttachmentMenu || source === 'workspace' || isMotionSearch) {
          if (event.key === 'Tab' || targetEl?.closest('button')) return;
        }
        if (
          targetEl?.getAttribute('role') === 'tab'
          || targetEl?.closest('.om-sa-mention-search-clear, .om-sa-mention-menu-close')
        ) {
          return;
        }
        event.preventDefault();
        confirmActive();
      }
    },
    [flatEntries, activeIndex, confirmActive, isAttachmentMenu, isMotionSearch, source, onClose, flyout, submenu],
  );

  let runningFlatIndex = -1;

  return (
      <BasePopover.Portal container={portalContainer}>
        <BasePopover.Positioner
          anchor={flyout ? undefined : anchorRef}
          positionMethod="fixed"
          side={flyout ? 'right' : buttonAnchored ? 'bottom' : 'top'}
          align="start"
          sideOffset={flyout ? 12 : 8}
          alignOffset={flyout ? -7 : buttonAnchored
            ? ({ anchor }) => window.matchMedia('(max-width: 30rem)').matches ? -anchor.width : 0
            : 0}
          collisionPadding={12}
          collisionAvoidance={{ side: 'flip', align: 'shift', fallbackAxisSide: 'none' }}
          className="om-sa-mention-positioner"
        >
          <BasePopover.Popup
            ref={rootRef}
            initialFocus={false}
            finalFocus={false}
            aria-label={flyout?.label ?? t('Insert context or mention')}
            data-flyout={flyout ? true : undefined}
            className="hf-floating-motion om-sa-mention-menu"
            data-source={source === 'motion-attachments' ? 'attachments' : source}
            onKeyDown={handlePopupKeyDown}
          >
            {showsSearch && (
              <div className="om-sa-mention-menu-head">
                {!flyout && source !== 'plus' && (
                  <Button
                    variant="ghost"
                    size="xs"
                    className="om-sa-mention-menu-close"
                    aria-label={t('Back to attachment options')}
                    icon={<RiArrowLeftLine size={15} />}
                    onClick={() => onAttachmentViewChange?.(source === 'workspace' ? 'attachments' : 'motion-attachments')}
                  />
                )}
                <Input
                  ref={searchInputRef}
                  size="default"
                  type="text"
                  className="om-sa-mention-search flex-1"
                  prefix={<RiSearchLine size={14} className="text-text-muted" />}
                  suffix={query ? (
                    <Button
                      variant="ghost"
                      size="xxs"
                      className="om-sa-mention-search-clear"
                      aria-label={t('Clear search')}
                      icon={<RiCloseLine size={13} />}
                      onClick={() => onQueryChange('')}
                    />
                  ) : undefined}
                  value={query}
                  placeholder={searchPlaceholder}
                  aria-label={t('Search context to mention')}
                  onChange={event => onQueryChange(event.target.value)}
                />
                <Button
                  variant="ghost"
                  size="xs"
                  className="om-sa-mention-menu-close"
                  aria-label={t('Close menu')}
                  icon={<RiCloseLine size={15} />}
                  onClick={() => onClose(true)}
                />
              </div>
            )}

            <div
              ref={listRef}
              className="om-sa-mention-list"
              data-scrolling={listScrolling || undefined}
              data-fade-bottom={listFadeBottom || undefined}
              onScroll={handleListScroll}
              tabIndex={isAttachmentMenu ? 0 : undefined}
              role="listbox"
              aria-label={t('Mentionable items')}
              aria-activedescendant={flatEntries.length > 0 ? `${optionId}-${activeIndex}` : undefined}
            >
              {isLoading ? (
                <div className="om-sa-mention-loading">
                  <Skeleton style={{ width: '100%', height: 34 }} />
                  <Skeleton style={{ width: '100%', height: 34 }} />
                  <Skeleton style={{ width: '82%', height: 34 }} />
                </div>
              ) : sections.length === 0 ? (
                <div className="om-empty om-sa-mention-empty">
                  <p className="om-muted">{isMotionSearch ? t('No matching resources found') : t('No matching files, conversations, or resources.')}</p>
                </div>
              ) : (
                sections.map(section => (
                  <div key={section.id} className="om-sa-mention-section">
                    {section.title && <div className="om-sa-mention-section-label">{section.title}</div>}
                    {section.entries.map(entry => {
                      runningFlatIndex += 1;
                      const flatIdx = runningFlatIndex;
                      const isActive = flatIdx === activeIndex;

                      if (entry.entryType === 'action') {
                        const view = entry.id === 'upload-files' || entry.id === 'upload-folder' ? null : entry.id;
                        const row = (
                          <Button
                            key={entry.id}
                            id={`${optionId}-${flatIdx}`}
                            ref={el => {
                              itemRefs.current[flatIdx] = el;
                            }}
                            variant="plain"
                            type="button"
                            role="option"
                            tabIndex={isAttachmentMenu ? -1 : undefined}
                            aria-selected={isActive}
                            data-active={isActive || undefined}
                            className="om-sa-mention-row rounded-(--r3)"
                            onMouseDown={event => event.preventDefault()}
                            onPointerMove={event => {
                              const prev = lastPointerRef.current;
                              if (prev && prev.x === event.clientX && prev.y === event.clientY) return;
                              lastPointerRef.current = { x: event.clientX, y: event.clientY };
                              if (activeIndex !== flatIdx) setActiveIndex(flatIdx);
                            }}
                            onClick={view ? undefined : () => triggerEntry(entry)}
                          >
                            <span className="om-sa-mention-row-thumb" data-kind="action" aria-hidden="true">
                              <RemixIcon name={entry.icon} size={isDesignMenu ? 16 : 14} />
                            </span>
                            <span className="om-sa-mention-row-main">
                              <strong>{entry.label}</strong>
                              {entry.subtitle && <small>{entry.subtitle}</small>}
                            </span>
                            <span className="om-sa-mention-row-trailing" aria-hidden="true">
                              {entry.id !== 'upload-files' && entry.id !== 'upload-folder' && <RiArrowRightSLine size={16} />}
                              {!isAttachmentMenu && isActive && <kbd className="om-sa-mention-kbd">↵</kbd>}
                            </span>
                          </Button>
                        );
                        if (!view) return row;
                        if (view !== 'workspace' && view !== 'motion-workspace' && view !== 'brand-kits') {
                          const kind = view;
                          return (
                            <ComposerSubmenu
                              key={kind}
                              kind={kind}
                              label={entry.label}
                              trigger={row}
                              open={submenu === kind}
                              onOpenChange={next => setSubmenu(current => next ? kind : current === kind ? null : current)}
                              parentList={listRef}
                              selectedKeys={selectedKeys}
                              onSelect={onSelectItem}
                            />
                          );
                        }
                        const expanded = child?.view === view;
                        return (
                          <BasePopover.Root
                            key={view}
                            modal={false}
                            open={expanded}
                            onOpenChange={(next, details) => {
                              if (!next) {
                                setChild(prev => prev?.view === view ? null : prev);
                                return;
                              }
                              const hover = details.reason === 'trigger-hover';
                              const rect = rootRef.current?.getBoundingClientRect();
                              // Keep the drill-down on narrow screens where neither side fits.
                              if (rect && Math.max(rect.left, window.innerWidth - rect.right) < MIN_FLYOUT_SPACE) {
                                if (!hover) onAttachmentViewChange?.(view);
                                return;
                              }
                              setActiveIndex(flatIdx);
                              if (!expanded) onQueryChange('');
                              setChild({ view, focus: !hover });
                            }}
                          >
                            <BasePopover.Trigger
                              id={`${optionId}-${flatIdx}`}
                              render={row}
                              openOnHover
                              delay={90}
                              closeDelay={140}
                            />
                            {expanded && (
                              <MentionPanel
                                {...props}
                                source={view}
                                flyout={{
                                  label: entry.label,
                                  focus: child.focus,
                                  back: () => {
                                    setChild(null);
                                    listRef.current?.focus();
                                  },
                                }}
                              />
                            )}
                          </BasePopover.Root>
                        );
                      }

                      if (entry.entryType === 'command') {
                        return (
                          <Button
                            key={entry.id}
                            id={`${optionId}-${flatIdx}`}
                            ref={el => {
                              itemRefs.current[flatIdx] = el;
                            }}
                            variant="plain"
                            type="button"
                            role="option"
                            aria-selected={isActive}
                            data-active={isActive || undefined}
                            data-entry-type="command"
                            className="om-sa-mention-row rounded-(--r3)"
                            onMouseDown={event => event.preventDefault()}
                            onPointerMove={event => {
                              const prev = lastPointerRef.current;
                              if (prev && prev.x === event.clientX && prev.y === event.clientY) return;
                              lastPointerRef.current = { x: event.clientX, y: event.clientY };
                              if (activeIndex !== flatIdx) setActiveIndex(flatIdx);
                            }}
                            onClick={() => triggerEntry(entry)}
                          >
                            <span className="om-sa-mention-row-thumb" data-kind="command" aria-hidden="true">
                              <RemixIcon name={entry.icon} size={14} />
                            </span>
                            <span className="om-sa-mention-row-main om-sa-mention-row-command">
                              <strong>{entry.label}</strong>
                              <small className="om-sa-mention-cmd-desc">{entry.description}</small>
                            </span>
                          </Button>
                        );
                      }

                      const { item } = entry;
                      const isPicked = selectedKeys.has(resourceKey(item));
                      const sub =
                        item.kind === 'file' || item.kind === 'folder'
                          ? [
                              item.filePath && item.rootKey !== 'upload' ? item.filePath : item.subtitle,
                              item.kind === 'file' ? formatAttachmentBytes(item.sizeBytes) : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')
                          : resourceDisplaySubtitle(item, t);
                      const kindTag = category === 'all' ? t(resourceKindLabel(item.kind)) : '';

                      return (
                        <Button
                          key={entry.id}
                          id={`${optionId}-${flatIdx}`}
                          ref={el => {
                            itemRefs.current[flatIdx] = el;
                          }}
                          variant="plain"
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          data-active={isActive || undefined}
                          data-selected={isPicked || undefined}
                          className="om-sa-mention-row rounded-(--r3)"
                          onMouseDown={event => event.preventDefault()}
                          onPointerMove={event => {
                            const prev = lastPointerRef.current;
                            if (prev && prev.x === event.clientX && prev.y === event.clientY) return;
                            lastPointerRef.current = { x: event.clientX, y: event.clientY };
                            if (activeIndex !== flatIdx) setActiveIndex(flatIdx);
                          }}
                          onClick={() => triggerEntry(entry)}
                        >
                          <span className="om-sa-mention-row-thumb" data-kind={item.kind} aria-hidden="true">
                            <ResourceThumbnail item={item} iconSize={14} />
                          </span>
                          <span className="om-sa-mention-row-main">
                            <strong>{resourceDisplayTitle(item, t)}</strong>
                            {sub && <small>{sub}</small>}
                          </span>
                          {kindTag && <span className="om-sa-mention-row-kind">{kindTag}</span>}
                          <span className="om-sa-mention-row-trailing" aria-hidden="true">
                            {isPicked && <RiCheckLine size={14} />}
                            {isActive && <kbd className="om-sa-mention-kbd">↵</kbd>}
                          </span>
                        </Button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
  );
});
