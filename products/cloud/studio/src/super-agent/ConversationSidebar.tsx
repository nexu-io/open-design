import { IconButton } from 'open-design-ui/icon-button';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Modal } from 'open-design-ui/modal';
import { Tooltip as TaskTooltip, TooltipContent, TooltipTrigger } from 'open-design-ui/tooltip';
import { type Ref, useCallback, useEffect, useRef, useState } from 'react';
import { describeExternalMcpOrigin } from '../../../shared/external-mcp-origin';
import { rankSearchResults } from '../../../shared/fuzzy-search';
import { superAgentIntentMeta } from '../../../shared/super-agent-shell';
import type {
  SuperAgentChatSummary,
  SuperAgentExternalTaskSummary,
} from '../../../shared/super-agent';
import { Menu, MenuItem, MenuSeparator } from '../components/ui/Menu';
import { Skeleton } from '../components/ui/Skeleton';
import { useTextOverflow } from '../components/ui/useTextOverflow';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { ExternalMcpBadge } from './ExternalMcpBadge';
import { trackV2ElementClicked } from '../motion/trackingV2';
import { sanitizeV2EntityId } from '../../../tracking/v2/contract';
import { RiCloseLine, RiEditLine, RiEyeOffLine, RiGamepadLine, RiLoader4Line, RiMore2Line, RiSearchLine, RiSettings3Line, RiSideBarLine, RiSparklingFill } from 'open-design-ui/icons';

export const TASK_STATUS_LABELS = {
  running: 'Working…',
  waiting: 'Approval needed',
  completed: 'Done',
  failed: 'Stopped',
  cancelled: 'Cancelled',
} as const;

type TranslateFn = ReturnType<typeof useI18n>['t'];

export function externalTaskTooltip(
  item: SuperAgentExternalTaskSummary,
  t: TranslateFn,
): { label: string; description: string } {
  const originInfo = describeExternalMcpOrigin(item.origin);
  return {
    label: item.origin && originInfo.isKnownMcp
      ? t('Created by external {client} via MCP', { client: originInfo.label })
      : t('Created by an external MCP client'),
    description: t('External task · Click to preview or take over'),
  };
}

export function conversationTaskTooltip(
  item: SuperAgentChatSummary,
  t: TranslateFn,
): { label: string; description?: string } {
  if (item.externalHandoff) {
    const originInfo = describeExternalMcpOrigin(item.externalHandoff.origin);
    return {
      label: t('Continued in OpenDesign Super Agent'),
      description: item.externalHandoff.origin && originInfo.isKnownMcp
        ? t('Originally created by external {client} via MCP', { client: originInfo.label })
        : t('Originally created by an external MCP client'),
    };
  }
  return {
    label: t('Created by OpenDesign Super Agent'),
  };
}

type TaskRowButtonProps = {
  item: SuperAgentChatSummary | SuperAgentExternalTaskSummary;
  resultRead?: boolean;
  'aria-current'?: 'page';
  onClick: () => void;
  onPointerEnter?: () => void;
  onFocus?: () => void;
};

export function TaskRowButton({ item, resultRead = true, ...props }: TaskRowButtonProps) {
  const { t } = useI18n();
  const { ref, overflowing } = useTextOverflow(item.title);
  const origin = 'studio' in item ? externalTaskTooltip(item, t) : conversationTaskTooltip(item, t);
  const showOrigin = Boolean(origin.description);

  return (
    <TaskTooltip disabled={!overflowing && !showOrigin}>
      <TooltipTrigger
        delay={220}
        render={<Button variant="plain" type="button" className="om-sa-chat-row-btn" {...props} />}
      >
        {'studio' in item
          ? <ExternalTaskRowContent item={item} titleRef={ref} />
          : <ConversationRowContent item={item} resultRead={resultRead} titleRef={ref} />}
      </TooltipTrigger>
      <TooltipContent placement="right" className="max-w-[min(300px,calc(100vw-16px))] whitespace-normal wrap-break-word rounded-md">
        {overflowing && item.title}
        {showOrigin && (
          <>
            <span className="block">{origin.label}</span>
            <span className="block font-normal">{origin.description}</span>
          </>
        )}
      </TooltipContent>
    </TaskTooltip>
  );
}

export function ConversationRowContent({ item, resultRead, titleRef }: {
  item: SuperAgentChatSummary;
  resultRead: boolean;
  titleRef?: Ref<HTMLSpanElement>;
}) {
  const { t } = useI18n();
  const intent = superAgentIntentMeta(item.intent, item);
  const state = item.state === 'idle' && item.messageCount > 0 && !resultRead ? 'completed' : item.state;
  const statusLabel = state === 'idle' ? undefined : t(TASK_STATUS_LABELS[state]);
  const labelledStatus = state === 'waiting' || state === 'failed' || state === 'cancelled';
  return (
    <>
      <span className="om-sa-chat-icon-wrap" aria-hidden="true">
        <span
          className="om-sa-chat-icon"
          data-tone={intent.tone}
          data-intent={item.intent ?? 'chat'}
        >
          <RemixIcon name={intent.icon} size={14} />
        </span>
      </span>
      <span ref={titleRef} className="om-sa-chat-title">{item.title}</span>
      {state !== 'idle' && (
        <span
          className={labelledStatus ? 'om-badge om-sa-chat-status-badge' : 'om-sa-chat-status'}
          data-state={state}
          role={labelledStatus ? undefined : 'img'}
          aria-label={labelledStatus ? undefined : statusLabel}
        >
          {labelledStatus ? (
            <span>{statusLabel}</span>
          ) : state === 'running' ? (
            <RiLoader4Line size={14} />
          ) : (
            <span className="om-sa-chat-dot" aria-hidden="true" />
          )}
        </span>
      )}
    </>
  );
}

export function ConversationActionMenu({ pinned, onTogglePin, onRename, onDelete }: {
  pinned?: boolean;
  onTogglePin: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  return (
    <Menu
      modal={false}
      side="bottom"
      align="end"
      aria-label={t('Conversation actions')}
      className="om-selection-panel om-menu-panel"
      trigger={
        <IconButton
          variant="plain"
          size="sm"
          className="om-sa-chat-more"
          aria-label={t('Conversation actions')}
          icon={<RemixIcon name="more-2-line" size={14} />}
        />
      }
    >
      <MenuItem onClick={onTogglePin}>
        <span className="om-menu-label">
          <RemixIcon name={pinned ? 'poker-diamonds-fill' : 'poker-diamonds-line'} size={15} />
          {t(pinned ? 'Unpin conversation' : 'Pin conversation')}
        </span>
      </MenuItem>
      <MenuItem onClick={onRename}>
        <span className="om-menu-label">
          <RemixIcon name="edit-line" size={15} />
          {t('Rename')}
        </span>
      </MenuItem>
      <MenuSeparator />
      <MenuItem onClick={onDelete}>
        <span className="om-menu-label om-sa-danger-label">
          <RemixIcon name="delete-bin-line" size={15} />
          {t('Delete conversation')}
        </span>
      </MenuItem>
    </Menu>
  );
}

export function ExternalTaskRowContent({ item, titleRef }: { item: SuperAgentExternalTaskSummary; titleRef: Ref<HTMLSpanElement> }) {
  const { t } = useI18n();
  const gameMeta = superAgentIntentMeta('game');
  return (
    <>
      <span className="om-sa-chat-icon-wrap" aria-hidden="true">
        <span className="om-sa-chat-icon" data-tone={gameMeta.tone} data-intent="game">
          <RemixIcon name={gameMeta.icon} size={14} />
        </span>
      </span>
      <span ref={titleRef} className="om-sa-chat-title">{item.title}</span>
      {item.status === 'building' ? (
        <span
          className="om-sa-chat-status"
          data-state="running"
          role="img"
          aria-label={t('Working…')}
        >
          <RiLoader4Line size={14} />
        </span>
      ) : (
        <span className="om-badge om-sa-chat-status-badge om-sa-external-mcp-pill" aria-hidden="true">
          <ExternalMcpBadge origin={item.origin} size="xs" />
          <span>MCP</span>
        </span>
      )}
    </>
  );
}

export function ConversationSidebar({
  conversations,
  externalTasks = [],
  taskResultRead,
  activeId,
  activeExternalGameId = null,
  loading,
  agentStatus,
  onSelect,
  onSelectExternalGame,
  onDismissExternalTask,
  onPrefetch,
  onCreate,
  onTogglePin,
  onRename,
  onDelete,
  onCollapse,
  onOpenAgentSettings,
}: {
  conversations: SuperAgentChatSummary[];
  externalTasks?: SuperAgentExternalTaskSummary[];
  taskResultRead: (item: SuperAgentChatSummary) => boolean;
  activeId: string | null;
  activeExternalGameId?: string | null;
  loading: boolean;
  agentStatus: { label: string; detail?: string; ready: boolean; count: number; loading?: boolean };
  onSelect: (id: string) => void;
  onSelectExternalGame?: (projectId: string) => void;
  onDismissExternalTask?: (studio: 'game', projectId: string) => Promise<void> | void;
  onPrefetch?: (id: string) => void;
  onCreate: () => void;
  onTogglePin: (id: string, pinned: boolean) => void;
  onRename: (id: string, title: string) => Promise<void> | void;
  onDelete: (id: string) => void;
  onCollapse: () => void;
  onOpenAgentSettings: () => void;
}) {
  const { t } = useI18n();
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [pendingDeleteItem, setPendingDeleteItem] = useState<SuperAgentChatSummary | null>(null);
  const cancelRenameRef = useRef(false);
  const chatListRef = useRef<HTMLDivElement>(null);
  const scrollTimerRef = useRef<number | null>(null);
  const [listScrolling, setListScrolling] = useState(false);
  const [listFadeBottom, setListFadeBottom] = useState(false);

  const syncListFade = useCallback(() => {
    const el = chatListRef.current;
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

  useEffect(() => {
    syncListFade();
    const el = chatListRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncListFade);
    ro.observe(el);
    return () => ro.disconnect();
  }, [conversations.length, loading, syncListFade]);

  useEffect(() => () => {
    if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
  }, []);

  const pinned = conversations.filter(item => item.pinned);
  const recentEntries = [
    ...conversations.filter(item => !item.pinned).map(chat => ({ kind: 'chat' as const, updatedAt: chat.updatedAt, chat })),
    ...externalTasks.map(task => ({ kind: 'external' as const, updatedAt: task.updatedAt, task })),
  ].sort((a, b) => b.updatedAt - a.updatedAt);

  const renderExternalRow = (item: SuperAgentExternalTaskSummary) => {
    const isActive = item.projectId === activeExternalGameId;
    return (
      <div key={item.id} className="om-sa-chat-row" data-external="true" data-active={isActive || undefined}>
        <TaskRowButton
          item={item}
          aria-current={isActive ? 'page' : undefined}
          onClick={() => onSelectExternalGame?.(item.projectId)}
        />
        {onDismissExternalTask && (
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
            <MenuItem onClick={() => void onDismissExternalTask(item.studio, item.projectId)}>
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

  const normalizedQuery = query.trim();
  const searchResults = rankSearchResults(conversations, normalizedQuery, item => ({
    id: item.id,
    title: item.title,
    subtitle: item.intent,
  })).map(r => r.item);

  const commitRename = async (id: string) => {
    const next = draftTitle.trim();
    setEditingId(null);
    if (next) await onRename(id, next);
  };

  const renderRow = (item: SuperAgentChatSummary) => {
    const isActive = item.id === activeId;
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
            autoFocus
            maxLength={100}
            className="h-auto min-w-0 flex-1 rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
            inputClassName="px-0"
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

    return (
      <div key={item.id} className="om-sa-chat-row" data-active={isActive || undefined}>
        <TaskRowButton
          item={item}
          resultRead={taskResultRead(item)}
          aria-current={isActive ? 'page' : undefined}
          onPointerEnter={() => onPrefetch?.(item.id)}
          onFocus={() => onPrefetch?.(item.id)}
          onClick={() => {
            const workId = sanitizeV2EntityId(item.id);
            trackV2ElementClicked({
              page: 'chat',
              area: 'sidebar',
              element: 'nav_item',
              ...(workId ? { work_id: workId } : {}),
              option_value: 'select_chat',
            }, { studio: 'super_agent' });
            onSelect(item.id);
          }}
        />
        <ConversationActionMenu
          pinned={item.pinned}
          onTogglePin={() => onTogglePin(item.id, !item.pinned)}
          onRename={() => { setDraftTitle(item.title); setEditingId(item.id); }}
          onDelete={() => setPendingDeleteItem(item)}
        />
      </div>
    );
  };

  return (
    <aside className="om-sa-sidebar" aria-label={t('Conversations')}>
      <div className="om-sa-sidebar-head">
        <Tooltip label={t('Back to home')} side="bottom">
          <Button
            variant="plain"
            type="button"
            className="om-sa-sidebar-brand"
            aria-label={`${t('Super Agent')} · ${t('Back to home')}`}
            onClick={() => {
              trackV2ElementClicked({ page: 'chat', area: 'sidebar', element: 'create', option_value: 'brand_home' }, { studio: 'super_agent' });
              onCreate();
            }}
          >
            <span className="om-creation-icon om-sa-brand-badge" data-tone="agent" aria-hidden="true">
              <RiSparklingFill size={14} />
            </span>
            <strong>{t('Super Agent')}</strong>
          </Button>
        </Tooltip>
        <div className="om-sa-sidebar-head-actions">
          <Tooltip label={t('Search conversations')}>
            <Button size="xs"
              variant="ghost"
              className="motion-icon-button"
              aria-label={t('Search conversations')}
              onClick={() => {
                setQuery('');
                setSearchOpen(true);
              }}
              icon={<RiSearchLine size={16} />}
            />
          </Tooltip>
          <Tooltip label={t('Collapse sidebar')}>
            <Button size="xs"
              variant="ghost"
              className="motion-icon-button"
              aria-label={t('Collapse sidebar')}
              onClick={onCollapse}
              icon={<RiSideBarLine size={16} />}
            />
          </Tooltip>
        </div>
      </div>

      <div className="om-sa-sidebar-new">
        <Button
          variant="plain"
          type="button"
          className="om-sa-new-chat-btn"
          onClick={() => {
            trackV2ElementClicked({ page: 'chat', area: 'sidebar', element: 'create', option_value: 'new_task' }, { studio: 'super_agent' });
            onCreate();
          }}
        >
          <span className="om-sa-chat-icon-wrap" aria-hidden="true">
            <RiEditLine size={14} />
          </span>
          <span>{t('New task')}</span>
        </Button>
      </div>

      <div
        ref={chatListRef}
        className="om-sa-chat-list"
        data-scrolling={listScrolling || undefined}
        data-fade-bottom={listFadeBottom || undefined}
        onScroll={handleListScroll}
        aria-busy={loading}
      >
        {pinned.length > 0 && (
          <section className="om-sa-chat-group" aria-label={t('Pinned', undefined, 'sidebar')}>
            <h2 className="om-sa-chat-group-title">{t('Pinned', undefined, 'sidebar')}</h2>
            {pinned.map(renderRow)}
          </section>
        )}

        <section className="om-sa-chat-group" aria-label={t('Tasks')}>
          <h2 className="om-sa-chat-group-title">{t('Tasks')}</h2>
          {loading && !conversations.length && !externalTasks.length ? (
            <div className="om-sa-chat-skeletons" aria-hidden="true">
              <Skeleton style={{ width: '88%', height: 32 }} />
              <Skeleton style={{ width: '74%', height: 32 }} />
              <Skeleton style={{ width: '80%', height: 32 }} />
            </div>
          ) : !conversations.length && !externalTasks.length ? (
            <p className="om-sa-chat-empty">
              {t('Your creative tasks will appear here.')}
            </p>
          ) : (
            recentEntries.map(entry => (entry.kind === 'chat' ? renderRow(entry.chat) : renderExternalRow(entry.task)))
          )}
        </section>
      </div>

      <Modal
        open={searchOpen}
        onOpenChange={setSearchOpen}
        size="lg"
        title={t('Search conversations')}
        labels={{ close: t('Close') }}
        footer={null}
      >
        <div onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation(); }}>
          <div className="om-sa-search-modal-head">
            <RiSearchLine size={16} />
            <Input
              autoFocus
              type="search"
              className="h-auto min-w-0 flex-1 rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
              inputClassName="px-0"
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder={t('Search conversations…')}
              aria-label={t('Search conversations')}
            />
            {query && (
              <Button
                size="xs"
                variant="ghost"
                className="motion-icon-button"
                aria-label={t('Clear')}
                onClick={() => setQuery('')}
                icon={<RiCloseLine size={14} />}
              />
            )}
          </div>

          <div className="om-sa-search-modal-list max-h-96">
            {!searchResults.length ? (
              <p className="om-sa-chat-empty">
                {t(normalizedQuery ? 'No matching conversations' : 'Start a new conversation to create sites, games, films, or media.')}
              </p>
            ) : (
              searchResults.map(item => {
                const isActive = item.id === activeId;
                return (
                  <Button
                    key={item.id}
                    variant="plain"
                    type="button"
                    className="om-sa-search-modal-item"
                    data-active={isActive || undefined}
                    onPointerEnter={() => onPrefetch?.(item.id)}
                    onFocus={() => onPrefetch?.(item.id)}
                    onClick={() => {
                      onSelect(item.id);
                      setSearchOpen(false);
                    }}
                  >
                    <ConversationRowContent item={item} resultRead={taskResultRead(item)} />
                  </Button>
                );
              })
            )}
          </div>
        </div>
      </Modal>

      <div className="om-sa-sidebar-foot">
        <Button
          variant="plain"
          type="button"
          className="om-nav-item om-sa-agent-status-btn"
          onClick={onOpenAgentSettings}
        >
          <span
            className="om-sa-status-dot"
            data-ready={agentStatus.ready || undefined}
            data-loading={agentStatus.loading || undefined}
            aria-hidden="true"
          />
          <span className="om-sa-agent-status-copy">
            {agentStatus.loading ? (
              <>
                <Skeleton style={{ width: 96, height: 12 }} />
                <Skeleton style={{ width: 124, height: 11, marginTop: 4 }} />
              </>
            ) : (
              <>
                <strong>{agentStatus.label}</strong>
                <small>{agentStatus.detail ?? t(agentStatus.ready ? 'Local Agent connected' : 'Configure Local Agent')}</small>
              </>
            )}
          </span>
          <RiSettings3Line size={14} />
        </Button>
      </div>
      {pendingDeleteItem && (
        <Modal
          open
          size="sm"
          title={t('Delete conversation')}
          confirmVariant="danger"
          labels={{ cancel: t('Cancel'), confirm: t('Delete'), close: t('Close') }}
          onOpenChange={open => { if (!open) setPendingDeleteItem(null); }}
          onConfirm={() => {
            const targetId = pendingDeleteItem.id;
            setPendingDeleteItem(null);
            onDelete(targetId);
            return false;
          }}
        >
          <p className="m-0 text-text-muted">
            {t('Delete "{title}"? This cannot be undone.', { title: pendingDeleteItem.title })}
          </p>
        </Modal>
      )}
    </aside>
  );
}
