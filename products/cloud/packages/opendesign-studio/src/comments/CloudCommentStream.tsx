import { Textarea } from '../shims/components';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { CloudToolbarButton, CloudToolbarMenu, useCloudToolbar } from '../components/cloud/CloudToolbarButton';
import { RiArrowLeftDoubleLine, RiArrowRightDoubleLine, RiMessage3Line, RiArrowGoBackLine, RiCheckboxCircleLine, RiCloseLine, RiDeleteBinLine, RiPencilLine, RiMoreLine, RiSendPlaneLine } from 'open-design-ui/icons';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n';
import type { DesignCommentRecord } from '../providers/design-cloud-client';
import editorStyles from '../components/cloud/CloudEditor.module.css';
import {
  buildDesignCommentBatchHandoff,
  MAX_CLOUD_COMMENT_BATCH_IDS,
  type CloudCommentBatchSendHandler,
  type DesignCommentBatchHandoff,
} from './cloud-comment-handoff';
import { getCloudCommentStreamCopy } from './cloud-comments-copy';
import { CommentAvatar } from './CommentAvatar';
import { canEditComment, type CloudCommentController } from './useCloudComments';

const COMMENT_RAIL_LIMIT = 5;

type FilterTab = 'all' | 'open' | 'resolved';

function commentTime(createdAt: string, now: number, format: Intl.RelativeTimeFormat, justNow: string) {
  const elapsed = Math.max(0, now - Date.parse(createdAt));
  if (!Number.isFinite(elapsed)) return '';
  if (elapsed < 60_000) return justNow;
  if (elapsed < 3_600_000) return format.format(-Math.floor(elapsed / 60_000), 'minute');
  if (elapsed < 86_400_000) return format.format(-Math.floor(elapsed / 3_600_000), 'hour');
  return format.format(-Math.floor(elapsed / 86_400_000), 'day');
}

export interface CloudCommentStreamProps {
  comments: CloudCommentController;
  workspaceId: string;
  projectId: string;
  headRevision: string;
  canWrite: boolean;
  agentBusy?: boolean;
  showProjectComposer?: boolean;
  focusedCommentId?: string | null;
  canvasCommentHost?: HTMLElement | null;
  brokenAnchorIds?: ReadonlySet<string>;
  onFocusComment?: (commentId: string | null) => void;
  onLocateComment?: (row: DesignCommentRecord) => void;
  onSendBatchToAi?: CloudCommentBatchSendHandler;
}

export function CloudCommentStream({
  comments,
  workspaceId,
  projectId,
  headRevision,
  canWrite,
  agentBusy = false,
  showProjectComposer = false,
  focusedCommentId = null,
  canvasCommentHost,
  brokenAnchorIds,
  onFocusComment,
  onLocateComment,
  onSendBatchToAi,
}: CloudCommentStreamProps) {
  const { locale, t } = useI18n();
  const copy = getCloudCommentStreamCopy(locale);
  const toolbar = useCloudToolbar();
  const Tooltip = toolbar?.Tooltip;
  const MenuItem = toolbar?.MenuItem;
  const CommentTextarea = toolbar?.FieldTextarea ?? 'textarea';
  const timeFormat = useMemo(() => new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' }), [locale]);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const containerRef = useRef<HTMLDivElement>(null);
  const focusedCardRef = useRef<HTMLElement>(null);
  const prevFocusedRef = useRef<string | null>(null);

  const [collapsed, setCollapsed] = useState(false);
  const [filter, setFilter] = useState<FilterTab>('open');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [projectDraft, setProjectDraft] = useState('');
  const [editingId, setEditingId] = useState<string>();
  const [editOnCanvas, setEditOnCanvas] = useState(false);
  const [editDraft, setEditDraft] = useState('');
  const [sendingAi, setSendingAi] = useState(false);
  const [handoff, setHandoff] = useState<DesignCommentBatchHandoff | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [actionError, setActionError] = useState('');

  const rows = comments.comments;

  // Reset transient stream state when switching projects.
  useEffect(() => {
    setCollapsed(false);
    setProjectDraft('');
    setSelectedIds(new Set());
    setEditingId(undefined);
    setEditDraft('');
    setHandoff(null);
    setCopyState('idle');
    setActionError('');
  }, [projectId]);

  // Prune selections for comments that were deleted or resolved.
  useEffect(() => {
    if (!rows) return;
    const activeIds = new Set(rows.filter(r => r.status !== 'resolved').map(r => r.commentId));
    setSelectedIds(prev => {
      let changed = false;
      const next = new Set<string>();
      prev.forEach(id => {
        if (activeIds.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [rows]);

  const editingRow = rows?.find(r => r.commentId === editingId && r.status !== 'resolved');
  // A dismissed canvas draft must not move into the hidden sidebar and lock other pins.
  useEffect(() => {
    const canvasDismissed = editOnCanvas && focusedCommentId !== editingId;
    if (editingId !== undefined && (!canEditComment(editingRow) || canvasDismissed)) {
      setEditingId(undefined);
      setEditDraft('');
    }
  }, [editingId, editingRow, editOnCanvas, focusedCommentId]);

  // A pin may point to a comment hidden by the current filter.
  useEffect(() => {
    if (!rows) return;
    if (focusedCommentId === prevFocusedRef.current) return;
    prevFocusedRef.current = focusedCommentId;
    if (!focusedCommentId) return;
    const match = rows.find(r => r.commentId === focusedCommentId);
    if (match) {
      const tab = match.status === 'resolved' ? 'resolved' : 'open';
      setFilter(prev => prev === tab ? prev : 'all');
    }
  }, [focusedCommentId, rows]);

  useEffect(() => {
    focusedCardRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [focusedCommentId, filter]);

  const counts = useMemo(() => {
    const list = rows ?? [];
    const open = list.filter(r => r.status !== 'resolved').length;
    const resolved = list.length - open;
    return { all: list.length, open, resolved };
  }, [rows]);

  const visibleRows = useMemo(() => {
    const list = rows ?? [];
    if (filter === 'open') return list.filter(r => r.status !== 'resolved');
    if (filter === 'resolved') return list.filter(r => r.status === 'resolved');
    return list;
  }, [rows, filter]);

  function locateComment(row: DesignCommentRecord) {
    if (onLocateComment) onLocateComment(row);
    else onFocusComment?.(row.commentId);
  }

  const selectableOpenRows = useMemo(
    () => (rows ?? []).filter(r => r.status !== 'resolved'),
    [rows],
  );

  const selectableCapRows = useMemo(
    () => selectableOpenRows.slice(0, MAX_CLOUD_COMMENT_BATCH_IDS),
    [selectableOpenRows],
  );

  const allOpenSelected = selectableCapRows.length > 0
    && selectableCapRows.every(r => selectedIds.has(r.commentId));

  const canHandOff = canWrite && !agentBusy;

  function handleSelectFilter(nextFilter: FilterTab) {
    setFilter(nextFilter);
    if (focusedCommentId && rows) {
      const match = rows.find(r => r.commentId === focusedCommentId);
      if (match && ((nextFilter === 'open' && match.status === 'resolved') || (nextFilter === 'resolved' && match.status !== 'resolved'))) {
        onFocusComment?.(null);
      }
    }
  }

  function toggleSelected(commentId: string) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(commentId)) {
        next.delete(commentId);
      } else if (next.size < MAX_CLOUD_COMMENT_BATCH_IDS) {
        next.add(commentId);
      }
      return next;
    });
  }

  function toggleSelectAllOpen() {
    if (allOpenSelected) {
      setSelectedIds(new Set());
      return;
    }
    setSelectedIds(new Set(selectableCapRows.map(r => r.commentId)));
  }

  function cancelEdit() {
    setEditingId(undefined);
    setEditDraft('');
  }

  async function postProjectComment() {
    if (!projectDraft.trim() || comments.pending) return;
    const saved = await comments.mutate(undefined, 'save', projectDraft);
    if (saved) {
      setProjectDraft('');
      if (filter === 'resolved') handleSelectFilter('open');
    }
  }

  async function handleSaveEdit() {
    if (comments.pending || !canEditComment(editingRow) || !editDraft.trim()) return;
    setActionError('');
    const saved = await comments.mutate(editingRow!.commentId, 'save', editDraft);
    if (saved) cancelEdit();
  }

  async function handleSendSelectedToAi(ids = selectedIds) {
    if (!rows || ids.size === 0 || comments.pending || sendingAi || !canHandOff) return;
    const payload = buildDesignCommentBatchHandoff({
      workspaceId: comments.workspaceId ?? workspaceId,
      projectId,
      projectRevision: headRevision,
      comments: rows,
      selectedIds: ids,
      client: {
        buildCommentPreviewUrl: (pid, cid) =>
          comments.getPreviewUrl({ projectId: pid, commentId: cid }) ?? '',
      },
    });
    if (!payload) return;
    setSendingAi(true);
    setActionError('');
    setCopyState('idle');
    try {
      if (onSendBatchToAi) {
        const result = await onSendBatchToAi(payload);
        if (result?.handled) {
          setSelectedIds(new Set());
          setHandoff(null);
          return;
        }
      }
      // Only emit container-scoped DOM event when no React handler handled the handoff.
      const event = new CustomEvent('od:design-comment-batch-handoff', {
        bubbles: true,
        cancelable: true,
        detail: payload,
      });
      containerRef.current?.dispatchEvent(event);
      if (!event.defaultPrevented) {
        setHandoff(payload);
        setCollapsed(false);
      }
    } catch (cause) {
      setCollapsed(false);
      setActionError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSendingAi(false);
    }
  }

  async function handleCopyPrompt() {
    if (!handoff) return;
    try {
      await navigator.clipboard.writeText(handoff.prompt);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  }

  async function handleMarkHandoffPendingReview() {
    if (!handoff || comments.pending || !canHandOff) return;
    const updated = await comments.batchSetStatus(handoff.commentIds, 'pending_review');
    if (updated) {
      setSelectedIds(new Set());
      setHandoff(null);
    }
  }

  const manageableHandoffCount = useMemo(() => {
    if (!handoff || !rows) return 0;
    const manageable = new Set(rows.filter(r => r.canManage === true).map(r => r.commentId));
    return handoff.commentIds.filter(id => manageable.has(id)).length;
  }, [handoff, rows]);

  const resolvableIds = selectableOpenRows
    .filter(row => row.canManage && selectedIds.has(row.commentId))
    .map(row => row.commentId);
  const canResolveSelected = canWrite && !comments.pending && !agentBusy && !sendingAi
    && !editingId && resolvableIds.length > 0;

  async function handleResolveSelected() {
    if (!canResolveSelected) return;
    setActionError('');
    const updated = await comments.batchSetStatus(resolvableIds, 'resolved');
    if (updated) setHandoff(null);
  }

  function renderActions(row: DesignCommentRecord, canvas: boolean) {
    const editable = canEditComment(row);
    const editComment = () => {
      setEditOnCanvas(canvas);
      setEditingId(row.commentId);
      setEditDraft(row.body);
    };
    const reopenComment = () => void comments.mutate(row.commentId, 'reopen');
    const primaryAction = row.status === 'resolved'
      ? { icon: <RiArrowGoBackLine />, label: copy.reopen, onClick: reopenComment }
      : editable
        ? { icon: <RiPencilLine />, label: t('common.edit'), onClick: editComment }
        : null;
    const deleteComment = async () => {
      const deleted = await comments.mutate(row.commentId, 'delete');
      if (deleted && focusedCommentId === row.commentId) onFocusComment?.(null);
    };
    return (
      <div className={editorStyles.commentActions} onClick={event => event.stopPropagation()}>
        {editingId !== row.commentId && canWrite && row.status !== 'resolved' && (canvas || selectedIds.size === 0) && (
          <CloudToolbarButton label={copy.sendOne} icon={<RiSendPlaneLine />}
            disabled={sendingAi || comments.pending || !canHandOff}
            onClick={() => void handleSendSelectedToAi(new Set([row.commentId]))} />
        )}
        {row.canManage === true && !editingId && <>
          {!canvas && row.status !== 'resolved' && (
            <CloudToolbarButton icon={<RiCheckboxCircleLine />} label={copy.resolve}
              disabled={comments.pending}
              onClick={() => void comments.mutate(row.commentId, 'resolve')} />
          )}
          {!canvas && row.status === 'pending_review' && (
            <CloudToolbarButton icon={<RiArrowGoBackLine />} label={copy.reopen}
              disabled={comments.pending}
              onClick={reopenComment} />
          )}
          {MenuItem ? (
            <CloudToolbarMenu label={t('designs.menuMore')} trigger={
              <Button size="xs" variant="ghost" icon={<RiMoreLine />}
                disabled={comments.pending} aria-label={t('designs.menuMore')} />
            }>
              {primaryAction && (
                <MenuItem icon={primaryAction.icon} disabled={comments.pending} onClick={primaryAction.onClick}>
                  {primaryAction.label}
                </MenuItem>
              )}
              <MenuItem icon={<RiDeleteBinLine />} disabled={comments.pending} onClick={deleteComment}>
                {t('common.delete')}
              </MenuItem>
            </CloudToolbarMenu>
          ) : <>
            {primaryAction && <CloudToolbarButton {...primaryAction} disabled={comments.pending} />}
            <CloudToolbarButton icon={<RiDeleteBinLine />} label={t('common.delete')}
              disabled={comments.pending} onClick={deleteComment} />
          </>}
        </>}
      </div>
    );
  }

  // Keep one draft and one AI handoff path for the list and the anchored popover.
  const canvasRow = canvasCommentHost && rows?.find(row => row.commentId === focusedCommentId);
  const editingOnCanvas = editOnCanvas && canvasRow && canvasRow.commentId === editingId;
  const editForm = canEditComment(editingRow) && (
    <form
      className={editorStyles.commentComposer}
      onClick={event => event.stopPropagation()}
      onSubmit={event => {
        event.preventDefault();
        void handleSaveEdit();
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing || comments.pending) return;
        event.preventDefault();
        event.stopPropagation();
        cancelEdit();
      }}
    >
      <CommentTextarea
        autoFocus
        aria-label={t('common.edit')}
        rows={2}
        dir="auto"
        disabled={comments.pending}
        value={editDraft}
        onChange={event => setEditDraft(event.target.value)}
      />
      <div className={editorStyles.row}>
        <Button size="xs" variant="ghost" type="button" disabled={comments.pending} onClick={cancelEdit}>
          {copy.cancel}
        </Button>
        <Button size="xs" variant="primary" type="submit" disabled={comments.pending || !editDraft.trim()}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  );

  const list = (
    <div ref={containerRef} className={editorStyles.commentStream} data-testid="cloud-comment-stream">
      <div className={editorStyles.visualHeader}>
        <div className={editorStyles.commentHeading}>
          <RiMessage3Line size={16} aria-hidden="true" />
          <strong>{copy.title}</strong>
          <span>{counts.all}</span>
        </div>
        <CloudToolbarButton icon={<RiArrowRightDoubleLine />} label={copy.collapse}
          aria-expanded={true} onClick={() => setCollapsed(true)} />
      </div>

      {agentBusy && (
        <p className={editorStyles.notice} role="status">{copy.agentBusyNotice}</p>
      )}

      <Tabs className={editorStyles.commentFilterTabs} value={filter} variant="rounded" size="mini" onValueChange={value => {
        if (value === 'all' || value === 'open' || value === 'resolved') handleSelectFilter(value);
      }}>
        <TabsList aria-label={copy.title}>
          <TabsTrigger value="all">{copy.filterAll} ({counts.all})</TabsTrigger>
          <TabsTrigger value="open">{copy.filterOpen} ({counts.open})</TabsTrigger>
          <TabsTrigger value="resolved">{copy.filterResolved} ({counts.resolved})</TabsTrigger>
        </TabsList>
      </Tabs>

      {canWrite && selectableOpenRows.length > 0 && filter !== 'resolved' && (
        <div className={editorStyles.commentBatchHeader}>
          <Checkbox
            className={editorStyles.commentCheckLabel}
            indeterminate={selectedIds.size > 0 && !allOpenSelected}
            checked={allOpenSelected}
            disabled={agentBusy || comments.pending}
            onChange={toggleSelectAllOpen}
          >
            <span>{copy.selectAllOpen}</span>
          </Checkbox>
        </div>
      )}

      {!rows && (
        <p className={editorStyles.visualEmpty}>
          {comments.error ? (
            <Button size="xs" variant="ghost" type="button" onClick={() => void comments.refresh()}>{t('preview.retry')}</Button>
          ) : t('common.loading')}
        </p>
      )}

      {rows && visibleRows.length === 0 && (
        <p className={editorStyles.visualEmpty}>
          {rows.length === 0 ? t('chat.comments.emptySaved') : copy.emptyFilter}
        </p>
      )}

      <div className={editorStyles.commentList} data-selecting={canWrite && selectedIds.size > 0}>
        {visibleRows.map(row => {
          const brokenOnCanvas = Boolean(brokenAnchorIds?.has(row.commentId));
          const isEditing = editingRow?.commentId === row.commentId && canEditComment(row);
          const isFocused = focusedCommentId === row.commentId;
          const isChecked = selectedIds.has(row.commentId);
          const atCap = !isChecked && selectedIds.size >= MAX_CLOUD_COMMENT_BATCH_IDS;

          return (
            <article
              key={row.commentId}
              className={`${editorStyles.commentCard} ${isFocused ? editorStyles.commentCardFocused : ''}`}
              data-testid={`cloud-comment-card-${row.commentId}`}
              data-selected={canWrite && isChecked}
              ref={isFocused ? focusedCardRef : undefined}
              onClick={() => locateComment(row)}
            >
              <div className={editorStyles.commentCardTop}>
                <span className={editorStyles.commentIdentity}>
                  <CommentAvatar author={row} />
                  {canWrite && row.status !== 'resolved' && (
                    <Checkbox
                      aria-label={`${copy.sendToAi(1)}: ${row.body.slice(0, 32)}`}
                      checked={isChecked}
                      disabled={agentBusy || comments.pending || atCap}
                      onClick={e => e.stopPropagation()}
                      onChange={() => toggleSelected(row.commentId)}
                    />
                  )}
                </span>
                <span className={editorStyles.commentAuthor}>
                  <strong dir="auto" title={row.authorDisplayName}>{row.authorDisplayName}</strong>
                  <time dateTime={row.createdAt}>{commentTime(row.createdAt, now, timeFormat, copy.justNow)}</time>
                </span>
                {renderActions(row, false)}
              </div>
              <div className={editorStyles.commentBadges}>
                {row.status === 'pending_review' && (
                  <span className={editorStyles.badgeWarn} data-testid="comment-pending-review-badge">
                    {copy.pendingReview}
                  </span>
                )}
                {filter === 'all' && row.status === 'resolved' && (
                  <span className={editorStyles.badge}>{copy.resolved}</span>
                )}
              </div>

              {brokenOnCanvas && (
                <small className={editorStyles.commentStaleHint}>{copy.staleAnchorHint}</small>
              )}

              {isEditing && !editOnCanvas ? editForm : (
                <p
                  className={editorStyles.commentBody}
                  dir="auto"
                  role="button"
                  tabIndex={0}
                  aria-label={`${copy.locateOnCanvas} · ${row.body}`}
                  onKeyDown={event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      locateComment(row);
                    }
                  }}
                >{row.body}</p>
              )}
            </article>
          );
        })}
      </div>

      {handoff && canWrite && (
        <div className={editorStyles.handoffCard} role="status" data-testid="cloud-comment-handoff-card">
          <strong>{copy.handoffReadyTitle(handoff.commentIds.length)}</strong>
          {copyState === 'failed' && <>
            <span role="alert">{t('useEverywhere.copyFailed')}</span>
            <Textarea readOnly rows={3} aria-label={copy.copyPrompt} value={handoff.prompt}
              onFocus={event => event.currentTarget.select()} />
          </>}
          <div className={editorStyles.row}>
            <Button size="xs" variant="ghost" type="button" onClick={() => void handleCopyPrompt()}>
              {copyState === 'copied' ? copy.copiedPrompt : copy.copyPrompt}
            </Button>
            {manageableHandoffCount > 0 && (
              <Button size="xs" variant="primary"
                type="button"
                disabled={!canHandOff || comments.pending}
                onClick={() => void handleMarkHandoffPendingReview()}
              >
                {copy.markPendingReview}
              </Button>
            )}
            <Button size="xs" variant="ghost" type="button" onClick={() => setHandoff(null)}>
              {copy.cancel}
            </Button>
          </div>
        </div>
      )}

      {canWrite && filter !== 'resolved' && selectedIds.size > 0 && (
        <div className={editorStyles.visualFooter}>
          <span aria-live="polite">{copy.selectedCount(selectedIds.size)}</span>
          <CloudToolbarButton type="button" variant="secondary" label={copy.resolve} icon={<RiCheckboxCircleLine />}
            data-testid="cloud-comments-resolve-selected"
            disabled={!canResolveSelected}
            onClick={() => void handleResolveSelected()} />
          <Button size="xs" variant="primary" icon={<RiSendPlaneLine />}
            type="button"
            data-testid="cloud-comments-send-to-ai"
            disabled={sendingAi || Boolean(comments.pending) || !canHandOff}
            onClick={() => void handleSendSelectedToAi()}
          >
            {sendingAi ? copy.sendingToAi : copy.sendOne}
          </Button>
        </div>
      )}

      {showProjectComposer && comments.canComment && !editingId && (
        <form className={editorStyles.commentComposer} onSubmit={event => {
          event.preventDefault();
          void postProjectComment();
        }}>
          <CommentTextarea
            aria-label={copy.projectNote}
            placeholder={copy.commentPlaceholder}
            rows={2}
            dir="auto"
            value={projectDraft}
            disabled={comments.pending}
            onChange={event => setProjectDraft(event.target.value)}
          />
          <div className={editorStyles.row}>
            <Button type="submit" size="xs" variant="primary" disabled={!rows || comments.pending || !projectDraft.trim()}>
              {copy.submitComment}
            </Button>
          </div>
        </form>
      )}

      {(actionError || comments.error) && (
        <p role="alert" className={editorStyles.visualError}>
          {actionError || comments.error}
        </p>
      )}
    </div>
  );

  // Keep the list mounted so collapsing it preserves selections, drafts and scroll position.
  return (
    <>
      <aside className={editorStyles.panel} hidden={collapsed} aria-label={copy.title}>
        {list}
      </aside>
      {collapsed && (
        <aside className={editorStyles.commentRail} aria-label={copy.title} data-testid="cloud-comment-rail">
          <CloudToolbarButton icon={<RiArrowLeftDoubleLine />} label={copy.expand}
            aria-expanded={false} onClick={() => setCollapsed(false)} />
          {visibleRows.slice(0, COMMENT_RAIL_LIMIT).map(row => {
            const label = [row.authorDisplayName, row.body].filter(Boolean).join(' · ');
            const avatar = (
              <Button key={row.commentId} variant="plain" type="button" className={editorStyles.railAvatar}
                aria-label={label} aria-current={row.commentId === focusedCommentId}
                onClick={() => locateComment(row)}>
                <CommentAvatar author={row} size={28} />
              </Button>
            );
            return Tooltip ? (
              <Tooltip key={row.commentId} label={label} side="left" wrap>{avatar}</Tooltip>
            ) : avatar;
          })}
          {visibleRows.length > COMMENT_RAIL_LIMIT && (
            <Button type="button" variant="plain" className={editorStyles.railMore}
              aria-label={`${copy.expand} (+${visibleRows.length - COMMENT_RAIL_LIMIT})`}
              onClick={() => setCollapsed(false)}>
              +{visibleRows.length - COMMENT_RAIL_LIMIT}
            </Button>
          )}
        </aside>
      )}
      {canvasCommentHost && canvasRow && createPortal(
        <>
          <div className={editorStyles.canvasCommentHeader}>
            <CommentAvatar author={canvasRow} />
            <strong dir="auto" title={canvasRow.authorDisplayName}>{canvasRow.authorDisplayName}</strong>
            {renderActions(canvasRow, true)}
            <CloudToolbarButton label={t('common.close')} icon={<RiCloseLine />} onClick={() => onFocusComment?.(null)} />
          </div>
          {editingOnCanvas ? editForm : <p dir="auto" className={editorStyles.commentBody}>{canvasRow.body}</p>}
        </>,
        canvasCommentHost,
      )}
    </>
  );
}
