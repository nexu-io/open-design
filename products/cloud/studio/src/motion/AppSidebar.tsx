import { workspaceSearchTargets } from './workspaceSearchTargets';
import { SectionErrorBoundary } from '../components/SectionErrorBoundary';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { RiCodeBoxFill, RiCodeBoxLine } from 'open-design-ui/icons';
import { Input } from 'open-design-ui/input';
import { memo, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useEffectiveStudioContext } from './useEffectiveStudioContext';
import { createPortal } from 'react-dom';
import type { Modality } from '../../../shared/gateway';
import type { ScenarioId } from '../../../shared/scenarios';
import { creativeStudios, type CreativeStudio, type ExploreCommunity, type MediaStudio, type TechniqueStudio } from '../../../shared/studio-catalog';
import type { SuperAgentChatSummary, SuperAgentExternalTaskSummary } from '../../../shared/super-agent';
import { BrandLogo } from '../../../packages/design-system/react/BrandLogo';
import { HappyWanMark, NanoBananaMark } from '../../../packages/design-system/react/ExternalProductMarks';
import { Menu, MenuItem, MenuSeparator } from '../components/ui/Menu';
import { Skeleton } from '../components/ui/Skeleton';
import { Tooltip } from '../components/ui/Tooltip';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { htmlCommunityAvailable } from '../utils/htmlCommunityAvailable';
import { ensureActiveLocaleNamespaces, useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { preloadWorkspacePage } from '../router/lazyPages';
import { prefetchStudioTarget } from '../router/routePrefetch';
import { useOptionalAgentTasks } from '../super-agent/AgentTasksContext';
import { ConversationRowContent, conversationTaskTooltip, ExternalTaskRowContent, externalTaskTooltip } from '../super-agent/ConversationSidebar';
import { getDesktopBridge, isDesktopApp, openExternalUrl, useDesktopChrome } from '../utils/platformHost';
import { lazyWithChunkReload } from '../utils/chunkReload';
import { ApplicationAccountMenu } from './ApplicationChrome';
import { SettingsDialog } from './settingsPrimitives';
import { HelpMenu, TopBarGitHubLink, TopBarRouterLink } from './AppsCornerEntries';
import { SidebarUpgradeCard } from './SidebarUpgradeCard';
import { PricingEntry } from './PricingEntry';
import { AudioNavMenu, ImageMegaMenu, VideoMegaMenu } from './workspaceFeatureImports';
import { BetaBadge } from './BetaBadge';
import { SidebarOdiNav } from './personal-agent/SidebarOdiNav';
import {
  mediaLabels,
  mediaNavDestination,
  sceneDestination,
  scenesForStudio,
  studioIconTone,
  type StudioDestination,
} from './studioDestinations';
import { destinationTarget, reportCreativeClick, type CreativePage } from './exploreTracking';
import { EXTERNAL_PRODUCT_LINKS, externalProductHref } from './externalProductLinks';
import { useNavigationViews } from './navigationTracking';
import { trackV2ElementClicked } from './trackingV2';
import { mapCreativePageToV2Page } from '../router/routeRegistry';
import { useV2RouteContext } from '../router/V2RouteContext';
import { sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';
import { McpClientAvatar } from './McpClientAvatar';
import { mcpClients, supportsLocalConnection, type McpClient } from './mcpClients';
import type { SoundTabId } from './soundTabs';
import { SuperAgentNavMenu } from './SuperAgentNavMenu';
import { useMediaCatalog } from './useMediaCatalog';
import { useWorkspaceChrome } from './WorkspaceChromeContext';
import type { DesignSceneTarget, SettingsSection, SuperAgentRouteMode } from './workspacePageRouting';
import { WorkspaceSearchTrigger } from './WorkspaceSearchTrigger';
import type { WorkspaceSearchProps } from './WorkspaceSearch';
import {
  buildWorkspaceStudioEntries,
  cachedMenuLoader,
  SIDEBAR_MODALITY_ICONS,
  SIDEBAR_STUDIO_LABELS,
  SIDEBAR_STUDIO_ORDER,
  WORKSPACE_SIDEBAR_MEDIA_ORDER,
  WORKSPACE_STUDIO_ICONS,
} from './sidebarCatalogOrder';
import { FlyoutErrorBoundary, FlyoutReadyFocus } from './sidebarFlyoutGuards';
import { SidebarAnimatedIcon } from './SidebarAnimatedIcon';
import { useSidebarActivePill } from './useSidebarActivePill';
import './appSidebar.css';
import './sidebarFlyout.css';
import './appSidebarMotion.css';
import { RiArrowDownSLine, RiArrowRightSLine, RiArrowRightUpLine, RiCheckboxBlankLine, RiCloseLine, RiDeleteBinLine, RiEditLine, RiEyeOffLine, RiGamepadLine, RiMore2Line, RiPokerDiamondsFill, RiPokerDiamondsLine, RiSideBarLine, RiStackLine, RiSubtractLine } from 'open-design-ui/icons';

type SidebarFlyoutId = 'agent' | 'image' | 'video' | 'audio' | 'studios' | 'mcp';

const loadImageMegaMenu = cachedMenuLoader(() => import('./ImageMegaMenu').then(module => ({ default: module.ImageMegaMenu })));
const loadVideoMegaMenu = cachedMenuLoader(() => import('./VideoMegaMenu').then(module => ({ default: module.VideoMegaMenu })));
const loadAudioNavMenuModule = cachedMenuLoader(() => import('./AudioNavMenu').then(module => ({ default: module.AudioNavMenu })));
const loadAudioNavMenu = () => {
  // Keep locale hydration outside the cached JS module promise so transient
  // network failures can retry on subsequent hovers or opens.
  const localePromise = ensureActiveLocaleNamespaces(['assets']).catch(() => {});
  return Promise.all([loadAudioNavMenuModule(), localePromise]).then(([module]) => module);
};
const LazyImageMegaMenu = lazyWithChunkReload(loadImageMegaMenu);
const LazyVideoMegaMenu = lazyWithChunkReload(loadVideoMegaMenu);
const LazyAudioNavMenu = lazyWithChunkReload(loadAudioNavMenu);

function preloadSidebarFlyoutMenu(id: SidebarFlyoutId): void {
  if (id === 'image') void loadImageMegaMenu().catch(() => {});
  else if (id === 'video') void loadVideoMegaMenu().catch(() => {});
  else if (id === 'audio') void loadAudioNavMenu().catch(() => {});
}

/** Preload lazy sidebar flyout menus (used by tests alongside `preloadAllWorkspaceSurfaces`). */
export function preloadSidebarFlyoutMenus(): Promise<unknown[]> {
  return Promise.all([loadImageMegaMenu(), loadVideoMegaMenu(), loadAudioNavMenu()]);
}

const FLYOUT_GUTTER_PX = 8;
const FLYOUT_OPEN_DELAY_MS = 75;
const FLYOUT_CLOSE_DELAY_MS = 150;
const FLYOUT_MIN_HEIGHT_PX = 416;

const STUDIOS_EXPANDED_STORAGE_KEY = 'openmotion.app-sidebar.studios-expanded';

function readStudiosExpanded(): boolean {
  try {
    const raw = localStorage.getItem(STUDIOS_EXPANDED_STORAGE_KEY);
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
  } catch { /* Ignore unavailable storage. */ }
  return false;
}

function saveStudiosExpanded(expanded: boolean) {
  try {
    localStorage.setItem(STUDIOS_EXPANDED_STORAGE_KEY, expanded ? '1' : '0');
  } catch { /* Ignore unavailable storage. */ }
}

const SidebarTasksSection = memo(function SidebarTasksSection({
  conversations,
  externalTasks,
  loading,
  activeTaskId,
  activeGameId,
  onSelectChat,
  onSelectExternalGame,
  onNewTask,
  onNotify,
  onPointerEnter,
  renameTask,
  togglePinTask,
  removeTask,
  dismissExternalTask,
  prefetchTask,
  taskResultRead,
}: {
  conversations: SuperAgentChatSummary[];
  externalTasks: SuperAgentExternalTaskSummary[];
  loading: boolean;
  activeTaskId: string | null;
  activeGameId: string | null;
  onSelectChat: (chatId: string) => void;
  onSelectExternalGame?: (gameId: string) => void;
  onNewTask: () => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onPointerEnter: () => void;
  renameTask?: (id: string, title: string) => Promise<unknown>;
  togglePinTask?: (id: string, pinned: boolean) => Promise<unknown>;
  removeTask?: (id: string) => Promise<void>;
  dismissExternalTask?: (studio: 'game', projectId: string) => Promise<void>;
  prefetchTask?: (id: string) => void;
  taskResultRead?: (item: SuperAgentChatSummary) => boolean;
}) {
  const { t } = useI18n();
  const routeCtx = useV2RouteContext({ page: 'home' });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [pendingDeleteTask, setPendingDeleteTask] = useState<{ id: string; title: string } | null>(null);
  const [deletingTask, setDeletingTask] = useState(false);
  const cancelRenameRef = useRef(false);

  const commitRename = async (id: string) => {
    const next = draftTitle.trim();
    setEditingId(null);
    if (!next || !renameTask) return;
    try {
      await renameTask(id, next);
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Could not rename conversation'), 'error');
    }
  };

  const handleTogglePin = async (id: string, pinned: boolean) => {
    if (!togglePinTask) return;
    try {
      await togglePinTask(id, pinned);
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Could not update conversation'), 'error');
    }
  };

  const handleDeleteTask = async (id: string) => {
    if (!removeTask) return;
    try {
      await removeTask(id);
      if (activeTaskId === id) {
        onNewTask();
      }
      onNotify?.(t('Conversation deleted'), 'info');
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Could not delete conversation'), 'error');
    }
  };

  const handleDismissExternal = async (item: SuperAgentExternalTaskSummary) => {
    if (!dismissExternalTask) return;
    try {
      await dismissExternalTask(item.studio, item.projectId);
      onNotify?.(t('Hidden from Tasks. Still available in Library.'), 'info');
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Could not hide external game'), 'error');
    }
  };

  const { pinned, recentEntries } = useMemo(() => {
    const pinnedChats = conversations.filter(item => item.pinned);
    const mergedRecent = [
      ...conversations.filter(item => !item.pinned).map(chat => ({ kind: 'chat' as const, updatedAt: chat.updatedAt, chat })),
      ...externalTasks.map(task => ({ kind: 'external' as const, updatedAt: task.updatedAt, task })),
    ].sort((a, b) => b.updatedAt - a.updatedAt);
    return { pinned: pinnedChats, recentEntries: mergedRecent };
  }, [conversations, externalTasks]);

  const renderExternalRow = (item: SuperAgentExternalTaskSummary) => {
    const isActive = item.studio === 'game' && item.projectId === activeGameId;
    const tip = externalTaskTooltip(item, t);
    return (
      <div key={item.id} className="om-sa-chat-row" data-external="true" data-active={isActive || undefined}>
        <Tooltip label={tip.label} description={tip.description} side="right" delay={220}>
          <Button
            variant="plain"
            type="button"
            className="om-sa-chat-row-btn"
            aria-current={isActive ? 'page' : undefined}
            onClick={() => {
              trackV2ElementClicked(
                {
                  page: routeCtx.page,
                  ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
                  area: 'workspace_rail',
                  element: 'select_task',
                  option_value: 'external_game',
                  work_id: sanitizeV2EntityId(item.projectId),
                },
                { studio: 'game', workType: 'game' },
              );
              onSelectExternalGame?.(item.projectId);
            }}
          >
            <ExternalTaskRowContent item={item} />
          </Button>
        </Tooltip>
        {dismissExternalTask && (
          <Menu
            modal={false}
            side="bottom"
            align="end"
            aria-label={t('External game actions')}
            className="om-selection-panel om-menu-panel"
            trigger={
              <Button
                variant="plain"
                size="sm"
                className="om-sa-chat-more"
                aria-label={t('External game actions')}
              >
                <RiMore2Line size={14} />
              </Button>
            }
          >
            <MenuItem onClick={() => onSelectExternalGame?.(item.projectId)}>
              <span className="om-menu-label">
                <RiGamepadLine size={15} />
                {t('Open preview')}
              </span>
            </MenuItem>
            <MenuSeparator />
            <MenuItem onClick={() => void handleDismissExternal(item)}>
              <span className="om-menu-label">
                <RiEyeOffLine size={15} />
                {t('Hide from Tasks')}
              </span>
            </MenuItem>
          </Menu>
        )}
      </div>
    );
  };

  const renderTaskRow = (item: SuperAgentChatSummary) => {
    const isActive = item.id === activeTaskId;
    const isEditing = editingId === item.id;

    if (isEditing) {
      return (
        <form
          key={item.id}
          className="om-sa-chat-rename"
          onSubmit={event => {
            event.preventDefault();
            void commitRename(item.id);
          }}
        >
          <Input
            className="h-auto rounded-none border-0 bg-transparent shadow-none ring-0 focus-within:ring-0"
            inputClassName="px-0"
            autoFocus
            maxLength={100}
            value={draftTitle}
            aria-label={t('Conversation name')}
            onFocus={event => event.currentTarget.select()}
            onChange={event => setDraftTitle(event.target.value)}
            onBlur={() => {
              if (cancelRenameRef.current) {
                cancelRenameRef.current = false;
                return;
              }
              if (editingId === item.id) void commitRename(item.id);
            }}
            onKeyDown={event => {
              if (event.key === 'Escape') {
                event.preventDefault();
                cancelRenameRef.current = true;
                setEditingId(null);
              }
            }}
          />
        </form>
      );
    }

    const tip = conversationTaskTooltip(item, t);
    return (
      <div key={item.id} className="om-sa-chat-row" data-active={isActive || undefined}>
        <Tooltip label={tip.label} description={tip.description} side="right" delay={220}>
          <Button
            variant="plain"
            type="button"
            className="om-sa-chat-row-btn"
            aria-current={isActive ? 'page' : undefined}
            onPointerEnter={() => prefetchTask?.(item.id)}
            onFocus={() => prefetchTask?.(item.id)}
            onClick={() => {
              trackV2ElementClicked(
                {
                  page: routeCtx.page,
                  ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
                  area: 'workspace_rail',
                  element: 'select_task',
                  option_value: 'chat',
                },
                { studio: 'super_agent' },
              );
              onSelectChat(item.id);
            }}
          >
            <ConversationRowContent
              item={item}
              resultRead={taskResultRead ? taskResultRead(item) : true}
            />
          </Button>
        </Tooltip>
        <Menu
          modal={false}
          side="bottom"
          align="end"
          aria-label={t('Conversation actions')}
          className="om-selection-panel om-menu-panel"
          trigger={
            <Button
              variant="plain"
              size="sm"
              className="om-sa-chat-more"
              aria-label={t('Conversation actions')}
            >
              <RiMore2Line size={14} />
            </Button>
          }
        >
          <MenuItem onClick={() => void handleTogglePin(item.id, !item.pinned)}>
            <span className="om-menu-label">
              {item.pinned ? <RiPokerDiamondsFill size={15} /> : <RiPokerDiamondsLine size={15} />}
              {t(item.pinned ? 'Unpin conversation' : 'Pin conversation')}
            </span>
          </MenuItem>
          <MenuItem
            onClick={() => {
              setDraftTitle(item.title);
              setEditingId(item.id);
            }}
          >
            <span className="om-menu-label">
              <RiEditLine size={15} />
              {t('Rename')}
            </span>
          </MenuItem>
          <MenuSeparator />
          <MenuItem onClick={() => setPendingDeleteTask({ id: item.id, title: item.title })}>
            <span className="om-menu-label om-sa-danger-label">
              <RiDeleteBinLine size={15} />
              {t('Delete conversation')}
            </span>
          </MenuItem>
        </Menu>
      </div>
    );
  };

  return (
    <div className="om-app-sidebar-tasks" aria-busy={loading} onPointerEnter={onPointerEnter}>
      {pinned.length > 0 && (
        <section className="om-sa-chat-group" aria-label={t('Pinned', undefined, 'sidebar')}>
          <h2 className="om-sa-chat-group-title">{t('Pinned', undefined, 'sidebar')}</h2>
          {pinned.map(renderTaskRow)}
        </section>
      )}

      <section className="om-sa-chat-group" aria-label={t('Tasks')}>
        <h2 className="om-sa-chat-group-title om-app-sidebar-task-title">{t('Tasks')}</h2>
        {loading && !conversations.length && !externalTasks.length ? (
          <div className="om-sa-chat-skeletons" aria-hidden="true">
            {['76%', '62%', '84%', '54%', '70%', '66%'].map((width, index) => (
              <div key={index} className="om-sa-chat-skeleton-row">
                <Skeleton className="om-sa-chat-skeleton-icon" />
                <Skeleton className="om-sa-chat-skeleton-label" style={{ width }} />
              </div>
            ))}
          </div>
        ) : !conversations.length && !externalTasks.length ? (
          <p className="om-sa-chat-empty">
            {t('Your creative tasks will appear here.')}
          </p>
        ) : (
          recentEntries.map(entry => (entry.kind === 'chat' ? renderTaskRow(entry.chat) : renderExternalRow(entry.task)))
        )}
      </section>
      {pendingDeleteTask && (
        <SettingsDialog
          onClose={() => { if (!deletingTask) setPendingDeleteTask(null); }}
          title={t('Delete conversation')}
        >
          <div className="om-asset-action-dialog">
            <p className="om-muted">
              {t('Delete "{title}"? This cannot be undone.', { title: pendingDeleteTask.title })}
            </p>
            <div className="om-asset-action-dialog-foot">
              <Button size="sm" type="button" variant="ghost" disabled={deletingTask} onClick={() => setPendingDeleteTask(null)}>
                {t('Cancel')}
              </Button>
              <Button size="sm"
                type="button"
                variant="danger"
                loading={deletingTask}
                onClick={async () => {
                  const target = pendingDeleteTask;
                  setDeletingTask(true);
                  try {
                    await handleDeleteTask(target.id);
                    setPendingDeleteTask(null);
                  } finally {
                    setDeletingTask(false);
                  }
                }}
              >
                {t('Delete')}
              </Button>
            </div>
          </div>
        </SettingsDialog>
      )}
    </div>
  );
});

export type AppNavigationProps = {
  currentPage: 'explore' | 'html-community' | 'profile' | 'mcp' | 'plugins' | 'agent' | null;
  activeChatId: string | null;
  activeGameId?: string | null;
  destination: StudioDestination | null;
  soundTab?: SoundTabId | null;
  specialty: TechniqueStudio | null;
  motionActive: boolean;
  designActive?: boolean;
  onOpenShortDrama?: () => void;
  cinemaActive?: boolean;
  shortDramaActive?: boolean;
  scenarioActive?: ScenarioId | 'hub' | null;
  settings: SettingsSection | null;
  odiActive?: boolean;
  trackingPage: CreativePage;
  onNewTask: () => void;
  onOpenOdi?: () => void;
  onOpenAgentStart?: (mode: SuperAgentRouteMode | null) => void;
  onSelectChat: (chatId: string) => void;
  onOpenPage: (page: 'explore' | 'inspiration' | 'html-community' | 'profile' | 'mcp' | 'plugins' | 'agent', client?: McpClient) => void;
  onNavigate: (destination: StudioDestination | null) => void;
  onNavigateSound?: (destination: StudioDestination, soundTab?: SoundTabId | null) => void;
  onChooseStudio: (studio: CreativeStudio, kind?: Modality) => void;
  onOpenScenario?: (id: ScenarioId, runId?: string) => void;
  onOpenScenarioHub?: () => void;
  openSettings: (section: SettingsSection) => void;
  openAsset: (assetId: string, version: string) => void;
  onCommunity: (community: ExploreCommunity) => void;
  onSkill: (id: string) => void;
  onOpenDesignScene?: (scene: DesignSceneTarget) => void;
  onOpenDesignProject?: (id: string, scenario?: DesignSceneTarget) => void;
  onOpenMotionProject?: (id: string) => void;
  onOpenGame?: (gameId: string) => void;
  onOpenModelHub?: (id: string) => void;
  onOpenBrandKit?: (kitId?: string | null) => void;
  onOpenMcp?: () => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void; loginBonus?: ReactNode;
};

export function DesktopWindowControls({ floating = false }: { floating?: boolean } = {}) {
  const { t } = useI18n();
  const desktopChrome = useDesktopChrome();
  const desktopBridge = getDesktopBridge();
  const showCustomControls = Boolean(desktopChrome?.customWindowControls && desktopBridge);
  const needsTitlebarStrip = floating && Boolean(desktopChrome && (showCustomControls || desktopChrome.insetRight > 0));
  if (!showCustomControls && !needsTitlebarStrip) return null;

  const controls = showCustomControls && desktopBridge ? (
    <div className="om-desktop-window-controls" role="group" aria-label={t('Window controls')}>
      <Button
        variant="plain"
        type="button"
        className="om-nav-item"
        aria-label={t('Minimize window')}
        onClick={() => void desktopBridge.windowMinimize()}
      >
        <RiSubtractLine size={14} />
      </Button>
      <Button
        variant="plain"
        type="button"
        className="om-nav-item"
        aria-label={t(desktopChrome!.maximized ? 'Restore window' : 'Maximize window')}
        onClick={() => void desktopBridge.windowToggleMaximize()}
      >
        <RiCheckboxBlankLine size={12} />
      </Button>
      <Button
        variant="plain"
        type="button"
        className="om-nav-item om-desktop-window-close"
        aria-label={t('Close window')}
        onClick={() => void desktopBridge.windowClose()}
      >
        <RiCloseLine size={14} />
      </Button>
    </div>
  ) : null;

  return floating ? (
    <div className="om-app-floating-window-controls" data-desktop-titlebar-strip="true">
      {controls}
    </div>
  ) : controls;
}

function SidebarHoverIcon({ name, filled = false }: { name: string; filled?: boolean }) {
  return (
    <span className="om-app-sidebar-item-icon" data-filled={filled || undefined} aria-hidden="true">
      <SidebarAnimatedIcon name={name} size={18} />
    </span>
  );
}

export function AppSidebar({
  searchNavigation,
  currentPage,
  activeChatId,
  activeGameId = null,
  destination,
  soundTab,
  specialty,
  motionActive,
  designActive,
  cinemaActive,
  shortDramaActive,
  scenarioActive,
  settings,
  odiActive = false,
  trackingPage,
  onOpenShortDrama,
  onNewTask, loginBonus,
  onOpenOdi,
  onOpenAgentStart,
  onSelectChat,
  onOpenPage,
  onNavigate,
  onNavigateSound,
  onChooseStudio,
  onOpenScenario,
  onOpenScenarioHub,
  openSettings,
  openAsset,
  onCommunity,
  onSkill,
  onOpenDesignScene,
  onOpenDesignProject,
  onOpenMotionProject,
  onOpenGame,
  onOpenBrandKit,
  onOpenMcp,
  onNotify,
  onCollapse,
  onAfterNavigate,
  onPricingCheckout,
  inDrawer = false,
  showHelp = false,
  workspaceOnly = false,
  showFooterAccount = false,
  visible = true,
}: AppNavigationProps & {
  searchNavigation?: Partial<WorkspaceSearchProps>;
  onCollapse: () => void;
  onAfterNavigate?: () => void;
  onPricingCheckout?: (entryId: string) => void;
  inDrawer?: boolean;
  showHelp?: boolean;
  workspaceOnly?: boolean;
  showFooterAccount?: boolean;
  /** False while the docked sidebar is collapsed: it stays mounted (inert, zero width) but nothing in it is shown. */
  visible?: boolean;
}) {
  const { t, locale } = useI18n();
  const gamesEnabled = useCloudFeatureEnabled('gameStudio');
  const openAdsEnabled = useCloudFeatureEnabled('openAds');
  const designEnabled = useCloudFeatureEnabled('designStudio');
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  const { openAssets, assetsOpen } = useWorkspaceChrome();
  const agentTasks = useOptionalAgentTasks();

  const [studiosExpanded, setStudiosExpanded] = useState(readStudiosExpanded);
  const [openFlyout, setOpenFlyout] = useState<SidebarFlyoutId | null>(null);
  const openFlyoutRef = useRef<SidebarFlyoutId | null>(null);
  openFlyoutRef.current = openFlyout;
  const [flyoutCoords, setFlyoutCoords] = useState<{
    left: number;
    top: number;
    maxWidth: number;
    maxHeight: number;
  } | null>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const flyoutRef = useRef<HTMLDivElement>(null);
  const activeAnchorRef = useRef<HTMLElement | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const catalog = useMediaCatalog(
    openFlyout === 'image' || openFlyout === 'video' || openFlyout === 'audio',
    openFlyout === 'image' || openFlyout === 'video',
  );

  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollTimerRef = useRef<number | null>(null);
  const activeTriggerRef = useRef<HTMLButtonElement | null>(null);
  const openedByKeyboardRef = useRef(false);
  const [scrolling, setScrolling] = useState(false);
  const [fadeBottom, setFadeBottom] = useState(false);

  const clearFlyoutTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const computeFlyoutCoords = useCallback((anchorEl?: HTMLElement | null) => {
    const sidebarEl = sidebarRef.current;
    if (!sidebarEl || sidebarEl.closest('[aria-hidden="true"]')) return null;
    const sidebarRect = sidebarEl.getBoundingClientRect();
    const left = Math.round(sidebarRect.right) || 240;
    const baseTop = Math.round(sidebarRect.top) + (workspaceOnly && !inDrawer ? 12 : 48);
    const rowBottom = anchorEl ? Math.round(anchorEl.getBoundingClientRect().bottom) : baseTop;
    const maxTop = Math.max(baseTop, window.innerHeight - FLYOUT_MIN_HEIGHT_PX - 12);
    const top = rowBottom > baseTop + FLYOUT_MIN_HEIGHT_PX
      ? Math.min(Math.max(baseTop, rowBottom - FLYOUT_MIN_HEIGHT_PX + 24), maxTop)
      : baseTop;
    return {
      left,
      top,
      maxWidth: Math.max(280, window.innerWidth - left - FLYOUT_GUTTER_PX - 12),
      maxHeight: Math.max(240, window.innerHeight - top - 12),
    };
  }, [workspaceOnly, inDrawer]);

  const closeFlyoutNow = useCallback(() => {
    clearFlyoutTimers();
    activeAnchorRef.current = null;
    activeTriggerRef.current = null;
    openedByKeyboardRef.current = false;
    setOpenFlyout(null);
  }, [clearFlyoutTimers]);

  const openFlyoutNow = useCallback((id: SidebarFlyoutId, anchorEl?: HTMLElement | null) => {
    if (inDrawer) return;
    if (id !== 'studios') prefetchStudioTarget(id);
    activeAnchorRef.current = anchorEl ?? null;
    const coords = computeFlyoutCoords(anchorEl);
    if (coords) setFlyoutCoords(coords);
    setOpenFlyout(id);
  }, [inDrawer, computeFlyoutCoords]);

  const scheduleOpenFlyout = useCallback((id: SidebarFlyoutId, anchorEl?: HTMLElement | null) => {
    if (inDrawer) return;
    clearFlyoutTimers();
    if (openFlyoutRef.current === id) return;
    activeTriggerRef.current = null;
    openedByKeyboardRef.current = false;
    if (id !== 'studios') prefetchStudioTarget(id);
    preloadSidebarFlyoutMenu(id);
    if (openFlyoutRef.current !== null) {
      // Instant switch while a flyout is already open — zero flicker, zero unmount/remount stutter.
      openFlyoutNow(id, anchorEl);
      return;
    }
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null;
      openFlyoutNow(id, anchorEl);
    }, FLYOUT_OPEN_DELAY_MS);
  }, [inDrawer, clearFlyoutTimers, openFlyoutNow]);

  const scheduleCloseFlyout = useCallback((delay = FLYOUT_CLOSE_DELAY_MS) => {
    clearFlyoutTimers();
    if (openFlyoutRef.current === null) return;
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      activeAnchorRef.current = null;
      activeTriggerRef.current = null;
      openedByKeyboardRef.current = false;
      setOpenFlyout(null);
    }, delay);
  }, [clearFlyoutTimers]);

  const toggleFlyoutClick = useCallback((
    id: SidebarFlyoutId,
    anchorEl?: HTMLElement | null,
    triggerEl?: HTMLButtonElement | null,
    viaKeyboard = false,
  ) => {
    clearFlyoutTimers();
    if (openFlyoutRef.current === id) {
      activeAnchorRef.current = null;
      openedByKeyboardRef.current = false;
      setOpenFlyout(null);
      return;
    }
    activeTriggerRef.current = triggerEl ?? null;
    openedByKeyboardRef.current = viaKeyboard;
    preloadSidebarFlyoutMenu(id);
    openFlyoutNow(id, anchorEl);
  }, [clearFlyoutTimers, openFlyoutNow]);

  const conversations = agentTasks?.conversations ?? [];
  const externalTasks = agentTasks?.externalTasks ?? [];
  const tasksLoading = agentTasks?.loading ?? false;
  const activeExternalMirrorId = activeGameId && externalTasks.some(item => item.projectId === activeGameId)
    ? activeGameId
    : null;
  const activeChatIntent = currentPage === 'agent' && activeChatId
    ? conversations.find(item => item.id === activeChatId)?.intent ?? null
    : null;
  const activeStudioContext = useEffectiveStudioContext({
    currentPage,
    activeChatId,
    specialty,
    motionActive,
    designActive,
    cinemaActive,
    shortDramaActive,
    scenarioActive,
    destination,
    soundTab,
    activeChatIntent,
  });

  const syncScrollFade = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const hasMore = el.scrollHeight - el.clientHeight - el.scrollTop > 4;
    setFadeBottom(prev => (prev === hasMore ? prev : hasMore));
  }, []);

  const activePill = useSidebarActivePill({
    sidebarRef,
    scrollRef,
    visible,
  });

  const handleScroll = useCallback(() => {
    syncScrollFade();
    closeFlyoutNow();
    activePill.syncOnScroll();
    setScrolling(true);
    if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = window.setTimeout(() => {
      scrollTimerRef.current = null;
      setScrolling(false);
    }, 750);
  }, [syncScrollFade, closeFlyoutNow, activePill]);

  useEffect(() => {
    syncScrollFade();
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncScrollFade);
    observer.observe(el);
    return () => observer.disconnect();
  }, [conversations.length, externalTasks.length, studiosExpanded, tasksLoading, syncScrollFade]);

  useEffect(() => () => {
    clearFlyoutTimers();
    if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
  }, [clearFlyoutTimers]);

  useEffect(() => {
    if (!openFlyout) return;
    if (openedByKeyboardRef.current) {
      const host = flyoutRef.current;
      const focusable = host?.querySelector<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ) ?? host?.querySelector<HTMLElement>('[role="dialog"]');
      focusable?.focus();
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        const trigger = activeTriggerRef.current;
        const shouldRestore = openedByKeyboardRef.current || Boolean(flyoutRef.current?.contains(document.activeElement));
        closeFlyoutNow();
        if (shouldRestore) trigger?.focus();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (sidebarRef.current?.contains(target) || flyoutRef.current?.contains(target)) return;
      closeFlyoutNow();
    };
    const onResize = () => {
      const coords = computeFlyoutCoords(activeAnchorRef.current);
      if (coords) setFlyoutCoords(coords);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('resize', onResize);
    };
  }, [openFlyout, closeFlyoutNow, computeFlyoutCoords]);

  const toggleStudios = () => {
    closeFlyoutNow();
    setStudiosExpanded(prev => {
      const next = !prev;
      saveStudiosExpanded(next);
      return next;
    });
  };

  const navigateAndClose = (action: () => void) => {
    closeFlyoutNow();
    action();
    onAfterNavigate?.();
  };

  const mediaStudios = creativeStudios.filter((studio): studio is MediaStudio => studio.surface === 'media');
  const orderedStudios = SIDEBAR_STUDIO_ORDER
    .filter(id => (gamesEnabled || id !== 'game') && (openAdsEnabled || id !== 'ads') && (designEnabled || id !== 'design') && (opentvCloudEnabled || id !== 'tv'))
    .map(id => creativeStudios.find(studio => studio.id === id))
    .filter((studio): studio is CreativeStudio => Boolean(studio));

  const activateModality = (kind: Modality, position?: number) => {
    const studio = mediaStudios.find(item => item.primaryModality === kind);
    if (!studio) return;
    reportCreativeClick(trackingPage, 'creative_nav', 'nav_media', { navTarget: kind, inOverflow: false }, undefined, { rail: routeCtx, position });
    navigateAndClose(() => {
      if (kind === 'audio') {
        onChooseStudio(studio, kind);
        return;
      }
      if (workspaceOnly) {
        onNavigate({ ...mediaNavDestination(kind, destination), workspaceRail: true });
        return;
      }
      const scenes = scenesForStudio(studio);
      const sameModality = destination?.studio.id === studio.id && destination.scene.modality === kind;
      const scene = sameModality ? destination.scene : scenes.find(item => item.modality === kind) ?? scenes[0];
      const model = sameModality ? destination.model : null;
      onNavigate(sceneDestination(scene, null, model));
    });
  };

  const isModalityActive = (kind: Modality) => {
    if (kind === 'audio') {
      return destination?.scene.modality === 'audio';
    }
    const studio = mediaStudios.find(item => item.primaryModality === kind);
    return Boolean(studio && destination?.landing && destination.studio.id === studio.id);
  };

  const isStudioActive = (studio: CreativeStudio) => {
    if (studio.surface === 'editor') return motionActive;
    if (studio.id === 'design' && designActive) return true;
    if ((studio.id === 'cinema' && cinemaActive) || (studio.id === 'tv' && shortDramaActive)) return true;
    if (studio.id === 'ads' && Boolean(scenarioActive) && !designActive && !motionActive) return true;
    if (studio.id === 'game' && activeExternalMirrorId) return false;
    return (studio.id === destination?.studio.id && !destination?.landing && !destination?.mediaTab) || studio.id === specialty?.id;
  };

  const workspacePrimaryStudios = (['ads', 'tv', 'motion', 'design', 'game'] as const)
    .filter(id => (gamesEnabled || id !== 'game') && (openAdsEnabled || id !== 'ads') && (designEnabled || id !== 'design') && (opentvCloudEnabled || id !== 'tv'))
    .map(id => creativeStudios.find(studio => studio.id === id))
    .filter((studio): studio is CreativeStudio => Boolean(studio));

  const sidebarStudioLabel = (studio: CreativeStudio) =>
    t(SIDEBAR_STUDIO_LABELS[studio.id] ?? studio.title, undefined, 'sidebar');

  const isNewTaskActive = currentPage === 'agent' && !activeChatId && !settings && !assetsOpen && !designActive && !motionActive && specialty?.id !== 'game' && specialty?.id !== 'tv' && specialty?.id !== 'ads' && !scenarioActive;
  const isExploreActive = currentPage === 'explore' && !settings && !assetsOpen;
  const isCommunityActive = currentPage === 'html-community' && !settings && !assetsOpen;
  const createLabel = t('Create', undefined, 'sidebar');
  const createMenuLabel = `${createLabel} · ${t('Features')}`;
  const createButtonContent = (
    <>
      <SidebarHoverIcon name="sparkling-square-line" />
      <span className="om-app-sidebar-item-label">{createLabel}</span>
    </>
  );
  const openContextNewTask = () => {
    // Left-rail "Create" always opens neutral general Super Agent so users are never trapped
    // inside a vertical studio (e.g. Game Studio) after opening a studio-intent conversation.
    onNewTask();
  };
  const isWorkspaceStudioActive = (studio: CreativeStudio) => {
    if (isNewTaskActive || activeChatId || assetsOpen || settings || currentPage === 'mcp' || currentPage === 'plugins') return false;
    if (studio.id === 'game') return activeStudioContext === 'game' || Boolean(activeGameId && specialty?.id === 'game');
    if (studio.id === 'ads' || studio.id === 'motion' || studio.id === 'design') return activeStudioContext === studio.id;
    if (studio.id === 'tv') return activeStudioContext === 'tv' || specialty?.id === 'tv' || Boolean(shortDramaActive);
    return isStudioActive(studio);
  };

  const taskActionsRef = useRef({ onSelectChat, onOpenGame, openContextNewTask, onNotify, onAfterNavigate, closeFlyoutNow });
  taskActionsRef.current = { onSelectChat, onOpenGame, openContextNewTask, onNotify, onAfterNavigate, closeFlyoutNow };
  const handleSelectTask = useCallback((chatId: string) => {
    const actions = taskActionsRef.current;
    actions.closeFlyoutNow();
    actions.onSelectChat(chatId);
    actions.onAfterNavigate?.();
  }, []);
  const handleSelectExternalGame = useCallback((gameId: string) => {
    const actions = taskActionsRef.current;
    actions.closeFlyoutNow();
    actions.onOpenGame?.(gameId);
    actions.onAfterNavigate?.();
  }, []);
  const handleNewTaskFromList = useCallback(() => taskActionsRef.current.openContextNewTask(), []);
  const handleNotifyFromList = useCallback((message: string, tone?: 'info' | 'error') => {
    taskActionsRef.current.onNotify?.(message, tone);
  }, []);
  const handleTasksPointerEnter = useCallback(() => scheduleCloseFlyout(70), [scheduleCloseFlyout]);

  const modalityIcons = SIDEBAR_MODALITY_ICONS;

  const routeCtx = useV2RouteContext({ page: mapCreativePageToV2Page(trackingPage) });
  const navView = useNavigationViews(routeCtx, 'workspace_rail', visible);
  // Reserve distinct impression positions after the existing studios, even when the drawer list is folded.
  const workspaceStudioEntries = buildWorkspaceStudioEntries(
    workspacePrimaryStudios,
    Boolean(onOpenShortDrama) && !workspacePrimaryStudios.some(studio => studio.id === 'tv'),
  );
  const shortDramaWorkspacePosition = workspaceStudioEntries.findIndex(entry => entry.kind === 'short-drama') + 1;
  const shortDramaPosition = workspaceOnly
    ? (shortDramaWorkspacePosition || workspacePrimaryStudios.length + 1)
    : orderedStudios.length + 1;
  const shortDramaEntry = onOpenShortDrama && (
    <Button
      key="short-drama"
      variant="plain"
      type="button"
      className="om-app-sidebar-item"
      ref={navView('nav_studio', shortDramaPosition, 'short_drama')}
      data-studio="short-drama"
      data-badge={workspaceOnly ? 'NEW' : undefined}
      data-active={shortDramaActive || undefined}
      aria-current={shortDramaActive ? 'page' : undefined}
      onPointerEnter={() => scheduleCloseFlyout(70)}
      onClick={() => {
        reportCreativeClick(trackingPage, 'creative_nav', 'nav_studio',
          { navTarget: 'short-drama', studio: 'short-drama', inOverflow: false },
          undefined, { rail: routeCtx, position: shortDramaPosition });
        navigateAndClose(onOpenShortDrama);
      }}
    >
      <SidebarHoverIcon name="drama-slate-line" filled={shortDramaActive} />
      <span className="om-app-sidebar-item-label">{t('Film & Drama', undefined, 'sidebar')}</span>
    </Button>
  );

  const onBrandClick = () => {
    if (!routeCtx.suppressed) trackV2ElementClicked({
      page: routeCtx.page, scene: routeCtx.scene, area: 'workspace_rail', element: 'brand_logo', nav_target: 'home',
    });
    navigateAndClose(openContextNewTask);
  };
  const renderFlyoutContent = (id: SidebarFlyoutId) => {
    if (id === 'agent') {
      return (
        <SuperAgentNavMenu
          title={createLabel}
          onSelect={mode => {
            trackV2ElementClicked(
              {
                page: routeCtx.page,
                ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
                area: 'workspace_rail',
                element: 'nav_item',
                option_value: sanitizeSnakeEnum(mode),
              },
              { studio: 'super_agent' },
            );
            navigateAndClose(() => (onOpenAgentStart ? onOpenAgentStart(mode) : onNewTask()));
          }}
        />
      );
    }
    if (id === 'image' || id === 'video') {
      const selectScene = (next: StudioDestination) => {
        reportCreativeClick(trackingPage, 'creative_nav', 'select_scene', { navTarget: id, inOverflow: false, ...destinationTarget(next) });
        navigateAndClose(() => onNavigate(next));
      };
      return (
        <FlyoutErrorBoundary key={id}>
          <Suspense fallback={null}>
            {id === 'image'
              ? <LazyImageMegaMenu catalog={catalog.catalog} destination={destination} onNavigate={selectScene} />
              : <LazyVideoMegaMenu catalog={catalog.catalog} destination={destination} onNavigate={selectScene} />}
            <FlyoutReadyFocus hostRef={flyoutRef} keyboardRef={openedByKeyboardRef} />
          </Suspense>
        </FlyoutErrorBoundary>
      );
    }
    if (id === 'audio') {
      return (
        <FlyoutErrorBoundary key="audio">
          <Suspense fallback={null}>
            <LazyAudioNavMenu
              destination={destination}
              activeSoundTab={soundTab}
              catalog={catalog.catalog}
              failed={catalog.failed}
              onSelect={(next, nextSoundTab, source) => {
                reportCreativeClick(trackingPage, 'creative_nav', source === 'model' ? 'select_model' : 'select_scene', {
                  navTarget: 'audio',
                  inOverflow: false,
                  ...destinationTarget(next),
                });
                navigateAndClose(() => (onNavigateSound ? onNavigateSound(next, nextSoundTab) : onNavigate(next)));
              }}
            />
            <FlyoutReadyFocus hostRef={flyoutRef} keyboardRef={openedByKeyboardRef} />
          </Suspense>
        </FlyoutErrorBoundary>
      );
    }
    if (id === 'studios') {
      return (
        <div className="om-sidebar-studios-panel">
          <h2>{t('Studios')}</h2>
          <div className="om-sidebar-studios-grid">
            {orderedStudios.map((studio, index) => {
              const active = isStudioActive(studio);
              const badge = 'navBadge' in studio && studio.navBadge !== 'Coming soon' ? studio.navBadge : undefined;
              const preloadTarget = studio.surface === 'techniques' ? 'skills' : studio.id;
              return (
                <div key={studio.id} className="om-sidebar-studios-entry">
                  <Button
                    variant="plain"
                    type="button"
                    ref={navView('nav_studio', index + 1, studio.id)}
                    className="om-nav-item om-sidebar-studio-card"
                    aria-current={active ? 'page' : undefined}
                    onPointerEnter={() => prefetchStudioTarget(preloadTarget)}
                    onFocus={() => prefetchStudioTarget(preloadTarget)}
                    onClick={() => {
                      reportCreativeClick(trackingPage, 'creative_nav', 'nav_studio', { navTarget: studio.id, studio: studio.id, inOverflow: false }, undefined, { rail: routeCtx, position: index + 1 });
                      navigateAndClose(() => onChooseStudio(studio));
                    }}
                  >
                    <span className="om-studio-heading-icon" data-tone={studioIconTone(studio)} aria-hidden="true">
                      <RemixIcon name={studio.icon} size={16} />
                    </span>
                    <span className="om-sidebar-studio-name">{sidebarStudioLabel(studio)}</span>
                    {badge && (
                      <span className="om-badge om-app-sidebar-badge" data-nav-badge={badge} lang="en">
                        {badge}
                      </span>
                    )}
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      );
    }
    if (id === 'mcp') {
      return (
        <>
          <h2 lang="en">Generate with Open Design MCP</h2>
          <div className="om-mcp-client-grid">
            {mcpClients.filter(supportsLocalConnection).map(client => (
              <Button
                variant="plain"
                className="om-nav-item"
                key={client.id}
                onClick={() => {
                  reportCreativeClick(trackingPage, 'creative_nav', 'select_client', { navTarget: 'mcp', inOverflow: false, client: client.id });
                  navigateAndClose(() => onOpenPage('mcp', client.id));
                }}
              >
                <McpClientAvatar client={client} />
                <span>{t(client.name)}</span>
              </Button>
            ))}
          </div>
        </>
      );
    }
    return null;
  };

  const flyoutMeta: Record<SidebarFlyoutId, { label: string; className: string }> = {
    agent: { label: createMenuLabel, className: 'om-creative-menu om-creative-mega om-creative-menu-agent' },
    image: { label: `${t(mediaLabels.image)} · ${t('Scenes')}`, className: 'om-creative-menu om-creative-mega om-creative-menu-image' },
    video: { label: `${t(mediaLabels.video)} · ${t('Scenes')}`, className: 'om-creative-menu om-creative-mega om-creative-menu-video' },
    audio: { label: `${t(mediaLabels.audio)} · ${t('Scenes')}`, className: 'om-creative-menu om-creative-mega om-creative-menu-audio' },
    studios: { label: t('Studios'), className: 'om-sidebar-studios-flyout' },
    mcp: { label: 'Generate with Open Design MCP', className: 'om-creative-client-menu' },
  };

  const studioItemProps = (studio: CreativeStudio, position: number, active: boolean) => {
    const preloadTarget = studio.surface === 'techniques' ? 'skills' : studio.id;
    return {
      ref: navView('nav_studio', position, studio.id),
      'data-active': active || undefined,
      'aria-current': active ? 'page' as const : undefined,
      onPointerEnter: () => {
        scheduleCloseFlyout(70);
        prefetchStudioTarget(preloadTarget);
      },
      onFocus: () => prefetchStudioTarget(preloadTarget),
      onClick: () => {
        reportCreativeClick(trackingPage, 'creative_nav', 'nav_studio', { navTarget: studio.id, studio: studio.id, inOverflow: false }, undefined, { rail: routeCtx, position });
        navigateAndClose(() => onChooseStudio(studio));
      },
    };
  };

  const flyoutPortal = !inDrawer && openFlyout && flyoutCoords && typeof document !== 'undefined'
    ? createPortal(
        <div
          ref={flyoutRef}
          className="om-sidebar-flyout-host"
          style={{
            left: flyoutCoords.left,
            top: flyoutCoords.top,
          }}
          onPointerEnter={clearFlyoutTimers}
          onPointerLeave={() => scheduleCloseFlyout()}
        >
          <div
            id={`om-sidebar-flyout-${openFlyout}`}
            role="dialog"
            tabIndex={-1}
            aria-label={flyoutMeta[openFlyout].label}
            className={`om-selection-panel om-sidebar-flyout-panel ${flyoutMeta[openFlyout].className}`}
            data-flyout-id={openFlyout}
            style={{
              maxWidth: flyoutCoords.maxWidth,
              maxHeight: flyoutCoords.maxHeight,
            }}
          >
            <Suspense fallback={<Skeleton className="om-creative-model-skeleton" />}>{renderFlyoutContent(openFlyout)}</Suspense>
          </div>
        </div>,
        document.body,
      )
    : null;

  const renderMcpNavButton = (className: string, closeFlyoutOnEnter = false) => (
    <Button
      variant="plain"
      type="button"
      className={className}
      ref={navView('nav_mcp')}
      data-active={currentPage === 'mcp' || settings === 'mcp' || undefined}
      aria-current={currentPage === 'mcp' || settings === 'mcp' ? 'page' : undefined}
      onPointerEnter={() => { if (closeFlyoutOnEnter) scheduleCloseFlyout(70); prefetchStudioTarget('mcp'); }}
      onFocus={() => prefetchStudioTarget('mcp')}
      onClick={() => {
        reportCreativeClick(trackingPage, 'creative_nav', 'nav_mcp', { navTarget: 'mcp', inOverflow: false }, undefined, { rail: routeCtx });
        navigateAndClose(() => onOpenPage('mcp'));
      }}
    >
      <SidebarHoverIcon name="plug-line" filled={currentPage === 'mcp' || settings === 'mcp'} />
      <span className="om-app-sidebar-item-label">MCP</span>
    </Button>
  );

  return (
    <aside
      ref={sidebarRef}
      className="om-app-sidebar"
      data-workspace-only={workspaceOnly || undefined}
      aria-label={t('Application navigation')}
      onPointerLeave={() => scheduleCloseFlyout()}
    >
      <div ref={activePill.pillRef} className="om-app-sidebar-active-pill" aria-hidden="true" />
      <div className={workspaceOnly ? "om-app-sidebar-head om-app-sidebar-head-workspace" : "om-app-sidebar-head"} onPointerEnter={() => scheduleCloseFlyout(70)}>
        <Button variant="plain" type="button" className="om-app-brand" ref={navView('brand_logo')} onClick={onBrandClick} aria-label={`OpenDesign · ${t('Create', undefined, 'sidebar')}`}>
          <BrandLogo variant="editor" compact={!workspaceOnly} />
          {!workspaceOnly && <BetaBadge />}
        </Button>
        <div className="om-app-sidebar-head-actions">
          <WorkspaceSearchTrigger
            sidebar={{ visible, onOpen: closeFlyoutNow, onAfterNavigate }}
            {...workspaceSearchTargets({
              onSkill, destination, openAssets, openSettings, openAsset, onNavigate, onChooseStudio,
              onCommunity, onNewTask, onSelectChat, onOpenDesignScene, onOpenDesignProject,
              onOpenMotionProject, onOpenGame, onOpenBrandKit, onOpenMcp, onOpenScenario, onOpenScenarioHub, onNotify,
            })}
            {...searchNavigation}
          />
          <Tooltip label={t('Collapse sidebar')} side="bottom">
            <Button
              variant="ghost"
              type="button"
              className="motion-icon-button"
              aria-label={t('Collapse sidebar')}
              onClick={() => {
                trackV2ElementClicked(
                  {
                    page: routeCtx.page,
                    ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
                    area: 'workspace_rail',
                    element: 'toggle_sidebar',
                    option_value: 'collapse',
                  },
                  { studio: routeCtx.studio },
                );
                closeFlyoutNow();
                onCollapse();
              }}
              icon={<RiSideBarLine size={16} />}
            />
          </Tooltip>
        </div>
      </div>

      <div className="om-app-sidebar-primary">
        {workspaceOnly ? (
          <Button
            variant="plain"
            type="button"
            ref={navView('new_task')}
            className="om-app-sidebar-item om-app-sidebar-new-task"
            data-active={isNewTaskActive || undefined}
            aria-current={isNewTaskActive ? 'page' : undefined}
            onPointerEnter={() => prefetchStudioTarget('agent')}
            onFocus={() => prefetchStudioTarget('agent')}
            onClick={() => {
              trackV2ElementClicked(
                {
                  page: routeCtx.page,
                  ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
                  area: 'workspace_rail',
                  element: 'new_task',
                },
                { studio: 'super_agent' },
              );
              navigateAndClose(openContextNewTask);
            }}
          >
            {createButtonContent}
          </Button>
        ) : (
          <div
            className="om-app-sidebar-split om-app-sidebar-new-task-wrap"
            data-active={isNewTaskActive || undefined}
            data-open={openFlyout === 'agent' || undefined}
            onPointerEnter={event => scheduleOpenFlyout('agent', event.currentTarget)}
          >
            <Button
              variant="plain"
              type="button"
              ref={navView('new_task')}
              className="om-app-sidebar-item om-app-sidebar-new-task om-app-sidebar-split-main"
              data-active={isNewTaskActive || undefined}
              aria-current={isNewTaskActive ? 'page' : undefined}
              onPointerEnter={() => prefetchStudioTarget('agent')}
              onFocus={() => prefetchStudioTarget('agent')}
              onClick={() => {
                trackV2ElementClicked(
                  {
                    page: routeCtx.page,
                    ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
                    area: 'workspace_rail',
                    element: 'new_task',
                  },
                  { studio: 'super_agent' },
                );
                navigateAndClose(onNewTask);
              }}
            >
              {createButtonContent}
            </Button>
            {!inDrawer && (
              <Button
                variant="plain"
                type="button"
                className="om-app-sidebar-split-trigger"
                aria-label={createMenuLabel}
                aria-expanded={openFlyout === 'agent'}
                aria-controls={openFlyout === 'agent' ? 'om-sidebar-flyout-agent' : undefined}
                onClick={event => toggleFlyoutClick('agent', event.currentTarget.parentElement, event.currentTarget, event.detail === 0)}
              >
                <RiArrowRightSLine size={14} />
              </Button>
            )}
          </div>
        )}
        <SidebarOdiNav
          odiActive={odiActive} conversations={conversations} onOpenOdi={onOpenOdi}
          openSettings={openSettings} navigateAndClose={navigateAndClose} scheduleCloseFlyout={scheduleCloseFlyout}
        />
      </div>

      <div
        ref={scrollRef}
        className="om-app-sidebar-scroll"
        data-scrolling={scrolling || undefined}
        data-fade-bottom={fadeBottom || undefined}
        onScroll={handleScroll}
      >
        <nav className="om-app-sidebar-nav" aria-label={t('Creative studio')}>
          <div className="om-app-sidebar-section" onPointerEnter={() => scheduleCloseFlyout(70)}>
            <Button
              variant="plain"
              type="button"
              className="om-app-sidebar-item"
              ref={navView('nav_explore')}
              data-active={isExploreActive || undefined}
              aria-current={isExploreActive ? 'page' : undefined}
              onPointerEnter={() => {
                preloadWorkspacePage('explore');
                prefetchStudioTarget('explore');
              }}
              onFocus={() => {
                preloadWorkspacePage('explore');
                prefetchStudioTarget('explore');
              }}
              onClick={() => {
                reportCreativeClick(trackingPage, 'creative_nav', 'nav_explore', { navTarget: 'explore', inOverflow: false }, undefined, { rail: routeCtx });
                navigateAndClose(() => onOpenPage(workspaceOnly ? 'inspiration' : 'explore'));
              }}
            >
              <SidebarHoverIcon name="global-line" filled={isExploreActive} />
              <span className="om-app-sidebar-item-label">{workspaceOnly ? t('Explore inspiration') : t('Explore')}</span>
            </Button>

            {htmlCommunityAvailable() && (
              <Button
                variant="plain"
                type="button"
                className="om-app-sidebar-item"
                ref={navView('nav_item', undefined, 'html_community')}
                data-active={isCommunityActive || undefined}
                aria-current={isCommunityActive ? 'page' : undefined}
                onPointerEnter={() => preloadWorkspacePage('htmlCommunity')}
                onFocus={() => preloadWorkspacePage('htmlCommunity')}
                onClick={() => {
                  trackV2ElementClicked({
                    page: routeCtx.page,
                    ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
                    area: 'workspace_rail',
                    element: 'nav_item',
                    nav_target: 'html_community',
                  });
                  navigateAndClose(() => onOpenPage('html-community'));
                }}
              >
                <span className="om-app-sidebar-item-icon om-app-sidebar-hover-icon" data-filled={isCommunityActive || undefined} aria-hidden="true">
                  <RiCodeBoxLine size={18} data-variant="line" />
                  <RiCodeBoxFill size={18} data-variant="fill" />
                </span>
                <span className="om-app-sidebar-item-label">{t('HTML Community')}</span>
              </Button>
            )}

            <Button
              variant="plain"
              type="button"
              className="om-app-sidebar-item"
              ref={navView('nav_item')}
              data-active={assetsOpen || settings === 'brand-kit' || undefined}
              aria-current={assetsOpen || settings === 'brand-kit' ? 'page' : undefined}
              onPointerEnter={() => {
                prefetchStudioTarget('assets');
                preloadWorkspacePage('brandKit');
              }}
              onFocus={() => {
                prefetchStudioTarget('assets');
                preloadWorkspacePage('brandKit');
              }}
              onClick={() => {
                trackV2ElementClicked({
                  page: routeCtx.page,
                  ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
                  area: 'workspace_rail',
                  element: 'nav_item',
                  nav_target: 'home',
                  option_value: 'library',
                });
                navigateAndClose(openAssets);
              }}
            >
              <SidebarHoverIcon name="folder-open-line" filled={assetsOpen || settings === 'brand-kit'} />
              <span className="om-app-sidebar-item-label">{t('Library')}</span>
            </Button>
            {workspaceOnly && renderMcpNavButton('om-app-sidebar-item', true)}
          </div>

          {workspaceOnly && (
            <div className="om-app-sidebar-section" role="group" aria-label={t('Studios')}>
              <h2 className="om-app-sidebar-section-title">{t('Studios')}</h2>
              {workspaceStudioEntries.map((entry, index) => {
                if (entry.kind === 'short-drama') return shortDramaEntry;
                const { studio } = entry;
                const active = isWorkspaceStudioActive(studio);
                return (
                  <Button
                    key={studio.id}
                    variant="plain"
                    type="button"
                    className="om-app-sidebar-item"
                    data-studio={studio.id}
                    data-badge={studio.id === 'tv' ? 'NEW' : undefined}
                    {...studioItemProps(studio, index + 1, active)}
                  >
                    <SidebarHoverIcon name={WORKSPACE_STUDIO_ICONS[studio.id] ?? studio.icon} filled={active} />
                    <span className="om-app-sidebar-item-label">{sidebarStudioLabel(studio)}</span>
                  </Button>
                );
              })}
            </div>
          )}

          {workspaceOnly && (
            <div className="om-app-sidebar-section" role="group" aria-label={t('Generate', undefined, 'sidebar')}>
              <h2 className="om-app-sidebar-section-title">{t('Generate', undefined, 'sidebar')}</h2>
              {WORKSPACE_SIDEBAR_MEDIA_ORDER.map((kind, index) => {
                const active = isModalityActive(kind);
                const product = kind === 'audio' ? undefined : EXTERNAL_PRODUCT_LINKS.find(link => link.id === (kind === 'image' ? 'nano3' : 'happywan'));
                return (
                  <Button
                    key={kind}
                    variant="plain"
                    type="button"
                    className="om-app-sidebar-item"
                    ref={navView('nav_media', index + 1)}
                    data-modality={kind}
                    data-active={active || undefined}
                    aria-current={active ? 'page' : undefined}
                    onPointerEnter={() => {
                      scheduleCloseFlyout(70);
                      prefetchStudioTarget(kind);
                    }}
                    onFocus={() => prefetchStudioTarget(kind)}
                    onClick={() => activateModality(kind, index + 1)}
                  >
                    <SidebarHoverIcon name={modalityIcons[kind]} filled={active} />
                    <span className="om-app-sidebar-item-label">{t(mediaLabels[kind])}</span>
                    {product && (
                      <span className="om-app-sidebar-model-slot" aria-hidden="true">
                        <span className="om-badge om-app-sidebar-model">
                          {product.id === 'nano3' ? <NanoBananaMark monochrome /> : <HappyWanMark monochrome />}
                          {product.label}
                        </span>
                      </span>
                    )}
                  </Button>
                );
              })}
            </div>
          )}

          {!workspaceOnly && (
            <>
              <div className="om-app-sidebar-section" role="group" aria-label={t('Assets')}>
            <h2 className="om-app-sidebar-section-title">{t('Assets')}</h2>
            {(['image', 'video', 'audio'] as const).map((kind, index) => {
              const active = isModalityActive(kind);
              const label = t(mediaLabels[kind]);
              const menuLabel = `${label} · ${t('Scenes')}`;
              const expanded = !inDrawer && openFlyout === kind;
              return (
                <div
                  key={kind}
                  className="om-app-sidebar-split"
                  data-active={active || undefined}
                  data-open={expanded || undefined}
                  onPointerEnter={event => scheduleOpenFlyout(kind, event.currentTarget)}
                >
                  <Button
                    variant="plain"
                    type="button"
                    className="om-app-sidebar-item om-app-sidebar-split-main"
                    data-active={active || undefined}
                    aria-current={active ? 'page' : undefined}
                    onPointerEnter={() => prefetchStudioTarget(kind)}
                    onFocus={() => prefetchStudioTarget(kind)}
                    ref={navView('nav_media', index + 1)}
                    onClick={() => activateModality(kind, index + 1)}
                  >
                    <span className="om-app-sidebar-item-icon" aria-hidden="true">
                      <RemixIcon name={modalityIcons[kind]} size={16} />
                    </span>
                    <span className="om-app-sidebar-item-label">{label}</span>
                  </Button>
                  {!inDrawer && (
                    <Button
                      variant="plain"
                      type="button"
                      className="om-app-sidebar-split-trigger"
                      aria-label={menuLabel}
                      aria-expanded={expanded}
                      aria-controls={expanded ? `om-sidebar-flyout-${kind}` : undefined}
                      onFocus={() => preloadSidebarFlyoutMenu(kind)}
                      onClick={event => toggleFlyoutClick(kind, event.currentTarget.parentElement, event.currentTarget, event.detail === 0)}
                    >
                      <RiArrowRightSLine size={14} />
                    </Button>
                  )}
                </div>
              );
            })}
          </div>

          <div className="om-app-sidebar-section" role="group" aria-label={t('Workspace')}>
            <h2 className="om-app-sidebar-section-title">{t('Workspace')}</h2>
            {studiosExpanded || inDrawer ? (
              <Button
                variant="plain"
                type="button"
                className="om-app-sidebar-item"
                aria-expanded={studiosExpanded}
                onPointerEnter={() => scheduleCloseFlyout(70)}
                onClick={toggleStudios}
              >
                <span className="om-app-sidebar-item-icon" aria-hidden="true">
                  <RiStackLine size={16} />
                </span>
                <span className="om-app-sidebar-item-label">{t('Studios')}</span>
                <RiArrowDownSLine size={14} className="om-app-sidebar-chevron" data-expanded={studiosExpanded || undefined} />
              </Button>
            ) : (
              <div
                className="om-app-sidebar-split"
                data-open={openFlyout === 'studios' || undefined}
                onPointerEnter={event => scheduleOpenFlyout('studios', event.currentTarget)}
              >
                <Button
                  variant="plain"
                  type="button"
                  className="om-app-sidebar-item om-app-sidebar-split-main"
                  aria-expanded={false}
                  onClick={toggleStudios}
                >
                  <span className="om-app-sidebar-item-icon" aria-hidden="true">
                    <RiStackLine size={16} />
                  </span>
                  <span className="om-app-sidebar-item-label">{t('Studios')}</span>
                </Button>
                <Button
                  variant="plain"
                  type="button"
                  className="om-app-sidebar-split-trigger"
                  aria-label={`${t('Studios')} · ${t('More Studio')}`}
                  aria-expanded={openFlyout === 'studios'}
                  aria-controls={openFlyout === 'studios' ? 'om-sidebar-flyout-studios' : undefined}
                  onClick={event => toggleFlyoutClick('studios', event.currentTarget.parentElement, event.currentTarget, event.detail === 0)}
                >
                  <RiArrowRightSLine size={14} />
                </Button>
              </div>
            )}

            {studiosExpanded && (
              <div className="om-app-sidebar-sublist">
                {orderedStudios.map((studio, index) => {
                  const active = isStudioActive(studio);
                  const badge = 'navBadge' in studio && studio.navBadge !== 'Coming soon' ? studio.navBadge : undefined;
                  return (
                    <div key={studio.id} className="om-app-sidebar-subitem-wrap">
                      <Button
                        variant="plain"
                        type="button"
                        className="om-app-sidebar-item om-app-sidebar-subitem"
                        {...studioItemProps(studio, index + 1, active)}
                      >
                        <span className="om-app-sidebar-item-icon" aria-hidden="true">
                          <RemixIcon name={studio.icon} size={15} />
                        </span>
                        <span className="om-app-sidebar-item-label">{sidebarStudioLabel(studio)}</span>
                        {badge && (
                          <span className="om-badge om-app-sidebar-badge" data-nav-badge={badge} lang="en">
                            {badge}
                          </span>
                        )}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}

            {!orderedStudios.some(studio => studio.id === 'tv') && shortDramaEntry}

            <div
              className="om-app-sidebar-split"
              data-active={currentPage === 'mcp' || undefined}
              data-open={openFlyout === 'mcp' || undefined}
              onPointerEnter={event => scheduleOpenFlyout('mcp', event.currentTarget)}
            >
              {renderMcpNavButton('om-app-sidebar-item om-app-sidebar-split-main')}
              {!inDrawer && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-app-sidebar-split-trigger"
                  aria-label="Generate with Open Design MCP"
                  aria-expanded={openFlyout === 'mcp'}
                  aria-controls={openFlyout === 'mcp' ? 'om-sidebar-flyout-mcp' : undefined}
                  onClick={event => toggleFlyoutClick('mcp', event.currentTarget.parentElement, event.currentTarget, event.detail === 0)}
                >
                  <RiArrowRightSLine size={14} />
                </Button>
              )}
            </div>
            {EXTERNAL_PRODUCT_LINKS.map((link, index) => {
              const href = externalProductHref(link, locale);
              const hint = t('Open {value0} in a new tab', { value0: link.label });
              const hintId = `om-app-sidebar-external-hint-${link.id}-${inDrawer ? 'drawer' : 'rail'}`;
              const position = index + 1;
              const reportExternalClick = () => {
                reportCreativeClick(
                  trackingPage,
                  'creative_nav',
                  'open_external',
                  { navTarget: link.id, position, inOverflow: inDrawer },
                  undefined,
                  { v2Only: true, rail: routeCtx, position },
                );
              };
              return (
                <a
                  key={link.id}
                  className="om-app-sidebar-item om-app-sidebar-external"
                  ref={navView('open_external', position)}
                  data-external-product={link.id}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={hint}
                  aria-label={link.label}
                  aria-describedby={hintId}
                  onClick={event => {
                    reportExternalClick();
                    if (isDesktopApp()) {
                      event.preventDefault();
                      void openExternalUrl(href);
                    }
                    onAfterNavigate?.();
                  }}
                  onAuxClick={event => {
                    if (event.button !== 1) return;
                    reportExternalClick();
                    if (isDesktopApp()) {
                      event.preventDefault();
                      void openExternalUrl(href);
                    }
                  }}
                >
                  <span className="om-app-sidebar-item-icon" aria-hidden="true">
                    {link.id === 'nano3' ? <NanoBananaMark width={16} height={16} /> : <HappyWanMark width={16} height={16} />}
                  </span>
                  <span className="om-app-sidebar-item-label" lang="en">{link.label}</span>
                  <span className="om-app-sidebar-external-arrow" aria-hidden="true">
                    <RiArrowRightUpLine size={12} />
                  </span>
                  <span className="sr-only" id={hintId}>{hint}</span>
                </a>
              );
            })}
          </div>
            </>
          )}
        </nav>

        <SectionErrorBoundary section="sidebar-tasks" resetKey={currentPage}>
          <SidebarTasksSection
            conversations={conversations}
            externalTasks={externalTasks}
            loading={tasksLoading}
            activeTaskId={currentPage === 'agent' ? activeChatId : null}
            activeGameId={activeExternalMirrorId}
            onSelectChat={handleSelectTask}
            onSelectExternalGame={handleSelectExternalGame}
            onNewTask={handleNewTaskFromList}
            onNotify={handleNotifyFromList}
            onPointerEnter={handleTasksPointerEnter}
            renameTask={agentTasks?.rename}
            togglePinTask={agentTasks?.togglePin}
            removeTask={agentTasks?.remove}
            dismissExternalTask={agentTasks?.dismissExternalTask}
            prefetchTask={agentTasks?.prefetch}
            taskResultRead={agentTasks?.taskResultRead}
          />
        </SectionErrorBoundary>
      </div>

      {!inDrawer && loginBonus && <div className="om-app-sidebar-bonus" onPointerEnter={() => scheduleCloseFlyout(70)}>{loginBonus}</div>}
      <div
        className="om-app-sidebar-upgrade"
        data-monetization-safe-zone="sidebar"
        onPointerEnter={() => scheduleCloseFlyout(70)}
      >
        <SidebarUpgradeCard trackingPage={trackingPage} visible={visible} onCheckout={onPricingCheckout} />
      </div>
      {(showFooterAccount || showHelp) && (
        <div className="om-app-sidebar-foot" onPointerEnter={() => scheduleCloseFlyout(70)}>
          {showFooterAccount && (
            <div className="om-app-sidebar-foot-account">
              <ApplicationAccountMenu
                variant="sidebar"
                settings={settings}
                openSettings={section => navigateAndClose(() => openSettings(section))}
                trackingPage={trackingPage}
              />
            </div>
          )}
          {showHelp && <HelpMenu inDrawer />}
        </div>
      )}
      {flyoutPortal}
    </aside>
  );
}

export function AppCollapsedTopBar({
  mediaTabs,
  onNewTask,
  triggerHost,
  underTopNav = false,
  sidebarCollapsed = true,
  variant = 'bar',
  overDarkHero = false,
  onExpand,
  currentPage,
  activeChatId,
  specialty,
  motionActive,
  designActive,
  cinemaActive,
  shortDramaActive,
  scenarioActive,
  soundTab,
  destination,
  openSettings,
  settings,
  trackingPage,
  pageTitle,
}: Pick<
  AppNavigationProps,
  | 'currentPage'
  | 'activeChatId'
  | 'specialty'
  | 'motionActive'
  | 'designActive'
  | 'cinemaActive'
  | 'shortDramaActive'
  | 'scenarioActive'
  | 'soundTab'
  | 'onNewTask'
  | 'onSelectChat'
  | 'onNavigate'
  | 'onChooseStudio'
  | 'onOpenScenario'
  | 'onOpenScenarioHub'
  | 'openSettings'
  | 'openAsset'
  | 'onCommunity'
  | 'onSkill'
  | 'onOpenDesignScene'
  | 'onOpenDesignProject'
  | 'onOpenMotionProject'
  | 'onOpenGame'
  | 'onOpenBrandKit'
  | 'onOpenMcp'
  | 'onNotify'
  | 'destination'
  | 'settings'
  | 'trackingPage'
> & {
  mediaTabs?: ReactNode;
  triggerHost?: HTMLSpanElement | null;
  underTopNav?: boolean;
  sidebarCollapsed?: boolean;
  variant?: 'bar' | 'overlay';
  overDarkHero?: boolean;
  onExpand: () => void;
  /** Pass null to omit both the title and the fallback brand next to the toggle. */
  pageTitle?: string | null;
}) {
  const { t } = useI18n();
  const routeCtx = useV2RouteContext({ page: mapCreativePageToV2Page(trackingPage) });
  const navView = useNavigationViews(routeCtx, 'header');
  const onBrandClick = () => {
    if (!routeCtx.suppressed) trackV2ElementClicked({
      page: routeCtx.page, scene: routeCtx.scene, area: 'header', element: 'brand_logo', nav_target: 'home',
    });
    onNewTask();
  };
  const agentTasks = useOptionalAgentTasks();
  const isOverlay = variant === 'overlay';
  const showPageIdentity = !isOverlay && pageTitle !== null;
  const activeChatIntent = currentPage === 'agent' && activeChatId
    ? agentTasks?.conversations.find(item => item.id === activeChatId)?.intent ?? null
    : null;
  const activeStudioContext = useEffectiveStudioContext({
    currentPage,
    activeChatId,
    specialty,
    motionActive,
    designActive,
    cinemaActive,
    shortDramaActive,
    scenarioActive,
    destination,
    soundTab,
    activeChatIntent,
  });
  const studioTitles: Record<string, string> = {
    game: 'Game Studio', motion: 'Motion Studio', design: 'Design Studio', tv: 'Short Drama Studio', ads: 'Marketing Studio',
  };
  const effectiveTitle = pageTitle ?? (underTopNav
    ? t((activeStudioContext && studioTitles[activeStudioContext]) || 'Workspace')
    : undefined);

  const expandButton = (
    <Tooltip label={t('Open sidebar')} side="bottom">
      <Button size="xs"
        variant="ghost"
        type="button"
        className="motion-icon-button"
        aria-label={t('Open sidebar')}
        onClick={() => {
          trackV2ElementClicked(
            {
              page: routeCtx.page,
              ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
              area: 'workspace_rail',
              element: 'toggle_sidebar',
              option_value: 'expand',
            },
            { studio: routeCtx.studio },
          );
          onExpand();
        }}
        icon={<RiSideBarLine size={16} />}
      />
    </Tooltip>
  );
  if (triggerHost && sidebarCollapsed) return createPortal(expandButton, triggerHost);

  return (
    <header
      className="om-app-collapsed-bar"
      data-variant={variant}
      data-under-top-nav={underTopNav || undefined}
      data-over-dark-hero={overDarkHero || undefined}
      data-sidebar-collapsed={sidebarCollapsed || undefined}
    >
      <div className="om-app-collapsed-bar-left">
        {sidebarCollapsed && (
          <div className={isOverlay ? 'om-app-overlay-cluster' : 'om-app-collapsed-actions'}>
            {expandButton}
          </div>
        )}
        {showPageIdentity && sidebarCollapsed && <span className="om-app-collapsed-divider" aria-hidden="true" />}
        {showPageIdentity && (effectiveTitle ? (
          <span className="om-app-collapsed-title">{effectiveTitle}</span>
        ) : sidebarCollapsed ? (
          <Button variant="plain" type="button" className="om-app-brand" ref={navView('brand_logo')} onClick={onBrandClick} aria-label={`OpenDesign · ${t('Create', undefined, 'sidebar')}`}>
            <BrandLogo variant="editor" compact />
            <BetaBadge />
          </Button>
        ) : null)}
      </div>

      {mediaTabs}
      {!underTopNav && (
        <div className="om-app-collapsed-bar-right">
          <div className={isOverlay ? 'om-app-overlay-cluster' : 'om-app-collapsed-actions'}>
            {sidebarCollapsed && (
              <div className="om-app-header-links">
                <TopBarRouterLink trackingPage={trackingPage} />
                <TopBarGitHubLink trackingPage={trackingPage} />
                <PricingEntry trackingPage={trackingPage} layout="header" />
              </div>
            )}
            {sidebarCollapsed && (
              <ApplicationAccountMenu
                variant="header"
                settings={settings}
                openSettings={openSettings}
                trackingPage={trackingPage}
              />
            )}
          </div>
          <DesktopWindowControls />
        </div>
      )}
    </header>
  );
}
