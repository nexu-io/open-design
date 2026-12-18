import { Textarea } from '@open-design/components';
import { Button } from 'open-design-ui/button';
import { RiAddLine, RiArrowUpLine, RiCloseLine, RiDeleteBinLine, RiPencilLine, RiSparklingLine } from 'open-design-ui/icons';
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from 'open-design-ui/popover';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { hostedPreviewUrl } from '../platform/hosted-runtime';
import type { DesignCommentRecord } from '../providers/design-cloud-client';
import editorStyles from '../components/cloud/CloudEditor.module.css';
import {
  buildDesignCommentBatchHandoff,
  isCloudCommentStale,
  MAX_CLOUD_COMMENT_BATCH_IDS,
  readCloudCommentAnchorMeta,
  type CloudCommentBatchSendHandler,
  type DesignCommentBatchHandoff,
} from './cloud-comment-handoff';
import { getCloudCommentStreamCopy } from './cloud-comments-copy';
import type { CloudCommentController } from './useCloudComments';

type FilterTab = 'all' | 'open' | 'resolved';

export interface CloudCommentStreamProps {
  comments: CloudCommentController;
  workspaceId: string;
  projectId: string;
  headRevision: string;
  currentFilePath?: string;
  canLocateFile?: (path: string) => boolean;
  canWrite: boolean;
  agentBusy?: boolean;
  annotateMode?: boolean;
  focusedCommentId?: string | null;
  brokenAnchorIds?: ReadonlySet<string>;
  onFocusComment?: (commentId: string | null) => void;
  onLocateComment?: (row: DesignCommentRecord) => void;
  onSendBatchToAi?: CloudCommentBatchSendHandler;
  onStartAnnotate?: () => void;
  onClose?: () => void;
}

export function CloudCommentStream({
  comments,
  workspaceId,
  projectId,
  headRevision,
  currentFilePath,
  canLocateFile,
  canWrite,
  agentBusy = false,
  annotateMode = false,
  focusedCommentId = null,
  brokenAnchorIds,
  onFocusComment,
  onLocateComment,
  onSendBatchToAi,
  onStartAnnotate,
  onClose,
}: CloudCommentStreamProps) {
  const { locale, t } = useI18n();
  const copy = getCloudCommentStreamCopy(locale);
  const containerRef = useRef<HTMLDivElement>(null);
  const prevFocusedRef = useRef<string | null>(null);

  const [filter, setFilter] = useState<FilterTab>('open');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [editingId, setEditingId] = useState<string>();
  const [generalDraft, setGeneralDraft] = useState('');
  const [editDraft, setEditDraft] = useState('');
  const draft = editingId === undefined ? generalDraft : editDraft;
  const setDraft = editingId === undefined ? setGeneralDraft : setEditDraft;
  const [sendingAi, setSendingAi] = useState(false);
  const [handoff, setHandoff] = useState<DesignCommentBatchHandoff | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [failedPreviews, setFailedPreviews] = useState<Set<string>>(() => new Set());
  const [actionError, setActionError] = useState('');

  const rows = comments.comments;

  // Reset transient stream state when switching projects.
  useEffect(() => {
    setSelectedIds(new Set());
    setEditingId(undefined);
    setGeneralDraft('');
    setEditDraft('');
    setHandoff(null);
    setCopyState('idle');
    setFailedPreviews(new Set());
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

  const editingRow = rows?.find(r => r.commentId === editingId);
  // Recover cleanly if the comment being edited was removed or lost canManage on refresh.
  useEffect(() => {
    if (editingId !== undefined && (!editingRow || editingRow.canManage !== true)) {
      setEditingId(undefined);
      setEditDraft('');
    }
  }, [editingId, editingRow]);

  // Switch filter to All ONLY when focusedCommentId transitions to a newly clicked resolved comment.
  useEffect(() => {
    if (!rows) return;
    if (focusedCommentId === prevFocusedRef.current) return;
    prevFocusedRef.current = focusedCommentId;
    if (!focusedCommentId) return;
    const match = rows.find(r => r.commentId === focusedCommentId);
    if (match && match.status === 'resolved') {
      setFilter(prev => (prev === 'open' ? 'all' : prev));
    }
  }, [focusedCommentId, rows]);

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

  const canCompose = editingId === undefined ? !annotateMode && comments.canComment : editingRow?.canManage === true;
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

  async function handleSubmitNote() {
    if (!canCompose || !draft.trim()) return;
    setActionError('');
    const saved = await comments.mutate(editingId, 'save', draft);
    if (saved) {
      setEditingId(undefined);
      setDraft('');
    }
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
        if (result?.markPendingReview) {
          const updated = await comments.batchSetStatus(payload.commentIds, 'pending_review');
          if (updated) {
            setSelectedIds(new Set());
            setHandoff(null);
          } else {
            // Preserve selection + show fallback handoff card so user can retry marking pending_review.
            setHandoff(payload);
          }
          return;
        }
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
      }
    } catch (cause) {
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

  return (
    <div ref={containerRef} className={editorStyles.commentStream} data-testid="cloud-comment-stream">
      <div className={editorStyles.visualHeader}>
        <strong>{copy.title} ({counts.all})</strong>
        <div className={editorStyles.row}>
          {onStartAnnotate && comments.canComment && (
            <Button size="xs" variant="ghost" icon={<RiAddLine />} aria-label={copy.annotate}
              title={copy.annotate} onClick={onStartAnnotate} />
          )}
          {onClose && (
            <Button size="xs" variant="ghost" icon={<RiCloseLine />} aria-label={t('common.close')}
              title={t('common.close')} onClick={onClose} />
          )}
        </div>
      </div>

      {agentBusy && (
        <p className={editorStyles.notice} role="status">{copy.agentBusyNotice}</p>
      )}

      <Tabs value={filter} variant="line" size="mini" onValueChange={value => {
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
          <label className={editorStyles.commentCheckLabel}>
            <input
              type="checkbox"
              checked={allOpenSelected}
              disabled={agentBusy || comments.pending}
              onChange={toggleSelectAllOpen}
            />
            <span>{copy.selectAllOpen}</span>
          </label>
          {selectedIds.size > 0 && (
            <small>{copy.selectedCount(selectedIds.size)}</small>
          )}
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

      <div className={editorStyles.commentList}>
        {visibleRows.map(row => {
          const meta = readCloudCommentAnchorMeta(row);
          const staleByRev = isCloudCommentStale(row, headRevision);
          const brokenOnCanvas = Boolean(brokenAnchorIds?.has(row.commentId));
          const isStale = staleByRev || brokenOnCanvas;
          const path = comments.getPreviewUrl(row);
          const previewUrl = path && hostedPreviewUrl(path);
          const hasVisualPreview = Boolean(previewUrl && (row.hasPreview || meta.position || meta.region || meta.hasMarks));
          const previewFailed = failedPreviews.has(row.commentId);
          const canLocate = Boolean(
            onLocateComment
            && meta.selector
            && meta.selector !== 'body'
            && !meta.region
            && !meta.hasMarks
            && !brokenOnCanvas
            && (!currentFilePath || row.filePath === currentFilePath || (row.filePath && canLocateFile?.(row.filePath))),
          );
          const isFocused = focusedCommentId === row.commentId;
          const isChecked = selectedIds.has(row.commentId);
          const atCap = !isChecked && selectedIds.size >= MAX_CLOUD_COMMENT_BATCH_IDS;

          return (
            <article
              key={row.commentId}
              className={`${editorStyles.commentCard} ${isFocused ? editorStyles.commentCardFocused : ''}`}
              data-testid={`cloud-comment-card-${row.commentId}`}
              onClick={() => onFocusComment?.(row.commentId)}
            >
              <div className={editorStyles.commentCardTop}>
                {canWrite && row.status !== 'resolved' && (
                  <input
                    type="checkbox"
                    aria-label={`${copy.sendToAi(1)}: ${row.body.slice(0, 32)}`}
                    checked={isChecked}
                    disabled={agentBusy || comments.pending || atCap}
                    onClick={e => e.stopPropagation()}
                    onChange={() => toggleSelected(row.commentId)}
                  />
                )}
                <strong dir="auto">{row.authorDisplayName}</strong>
                {row.status === 'pending_review' && (
                  <span className={editorStyles.badgeWarn} data-testid="comment-pending-review-badge">
                    {copy.pendingReview}
                  </span>
                )}
                {row.status === 'resolved' && (
                  <span className={editorStyles.badge}>{copy.resolved}</span>
                )}
                {isStale && (
                  <span
                    className={editorStyles.badgeStale}
                    data-testid="comment-stale-badge"
                    title={brokenOnCanvas ? copy.staleAnchorHint : copy.staleBadge}
                  >
                    {copy.staleBadge}
                  </span>
                )}
              </div>

              <div className={editorStyles.commentMeta}>
                <span>{row.filePath ? <bdi>{row.filePath}</bdi> : copy.projectNote}</span>
                {meta.label && <span className={editorStyles.commentAnchorTag}>{meta.label}</span>}
                {canLocate && (
                  <Button size="xs" variant="ghost"
                    type="button"
                    className={editorStyles.commentTinyBtn}
                    onClick={e => {
                      e.stopPropagation();
                      onLocateComment?.(row);
                    }}
                  >
                    {copy.locateOnCanvas}
                  </Button>
                )}
              </div>

              {brokenOnCanvas && (
                <small className={editorStyles.commentStaleHint}>{copy.staleAnchorHint}</small>
              )}

              <p className={editorStyles.commentBody} dir="auto">{row.body}</p>

              {hasVisualPreview && previewUrl && (
                previewFailed ? (
                  <small className={editorStyles.commentMeta}>{copy.previewUnavailable}</small>
                ) : (
                  <Popover>
                    <PopoverTrigger render={<Button variant="plain" className={editorStyles.commentThumbBtn} />}
                      onClick={event => event.stopPropagation()}>
                      <img src={previewUrl} alt={copy.previewAlt} loading="lazy"
                        onError={() => setFailedPreviews(prev => new Set(prev).add(row.commentId))} />
                    </PopoverTrigger>
                    <PopoverContent container={containerRef} placement="left" className={editorStyles.commentPreviewModal}
                      collisionPadding={{ top: 64, right: 12, bottom: 12, left: 12 }}
                      aria-label={copy.previewAlt} onClick={event => event.stopPropagation()}>
                      <div className={editorStyles.visualHeader}>
                        <bdi>{meta.label || row.filePath || copy.previewAlt}</bdi>
                        <PopoverClose render={<Button size="xs" variant="ghost" icon={<RiCloseLine />}
                          aria-label={copy.closePreview} />} />
                      </div>
                      <img src={previewUrl} alt={copy.previewAlt}
                        onError={() => setFailedPreviews(prev => new Set(prev).add(row.commentId))} />
                    </PopoverContent>
                  </Popover>
                )
              )}

              <div className={editorStyles.row}>
                {canWrite && row.status !== 'resolved' && selectedIds.size === 0 && (
                  <Button size="xs" variant="secondary" icon={<RiSparklingLine />}
                    disabled={sendingAi || comments.pending || !canHandOff}
                    onClick={event => {
                      event.stopPropagation();
                      void handleSendSelectedToAi(new Set([row.commentId]));
                    }}>
                    {copy.sendOne}
                  </Button>
                )}
                {row.canManage === true && !editingId && <>
                  <Button size="xs" variant="ghost" icon={<RiPencilLine />} title={t('common.edit')} aria-label={t('common.edit')}
                    type="button"
                    disabled={comments.pending || (!annotateMode && Boolean(generalDraft))}
                    onClick={e => {
                      e.stopPropagation();
                      setEditingId(row.commentId);
                      setEditDraft(row.body);
                    }}
                  />
                  {row.status !== 'resolved' && (
                    <Button size="xs" variant="ghost"
                      type="button"
                      disabled={comments.pending}
                      onClick={e => {
                        e.stopPropagation();
                        void comments.mutate(row.commentId, 'resolve');
                      }}
                    >
                      {copy.resolve}
                    </Button>
                  )}
                  {row.status !== 'open' && (
                    <Button size="xs" variant="ghost"
                      type="button"
                      disabled={comments.pending}
                      onClick={e => {
                        e.stopPropagation();
                        void comments.mutate(row.commentId, 'reopen');
                      }}
                    >
                      {copy.reopen}
                    </Button>
                  )}
                  <Button size="xs" variant="ghost" icon={<RiDeleteBinLine />} title={t('common.delete')} aria-label={t('common.delete')}
                    type="button"
                    disabled={comments.pending}
                    onClick={e => {
                      e.stopPropagation();
                      void comments.mutate(row.commentId, 'delete');
                    }}
                  />
                </>}
              </div>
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

      {canWrite && selectedIds.size > 0 && (
        <div className={editorStyles.visualFooter}>
          <Button size="xs" variant="primary"
            type="button"
            data-testid="cloud-comments-send-to-ai"
            disabled={sendingAi || Boolean(comments.pending) || !canHandOff}
            onClick={() => void handleSendSelectedToAi()}
          >
            {sendingAi ? copy.sendingToAi : copy.sendToAi(selectedIds.size)}
          </Button>
        </div>
      )}

      {rows && canCompose && (
        <form
          className={editorStyles.commentComposer}
          onSubmit={event => {
            event.preventDefault();
            void handleSubmitNote();
          }}
        >
          <Textarea
            aria-label={t('chat.tabComments')}
            placeholder={copy.commentPlaceholder}
            rows={2}
            dir="auto"
            disabled={comments.pending}
            value={draft}
            onChange={event => setDraft(event.target.value)}
          />
          <div className={editorStyles.row}>
            <Button size="xs" variant="primary" type="submit" disabled={comments.pending || !draft.trim()}
              icon={<RiArrowUpLine />} title={t('common.save')} aria-label={t('common.save')} />
            {editingId && (
              <Button size="xs" variant="ghost"
                type="button"
                disabled={comments.pending}
                onClick={() => {
                  setEditingId(undefined);
                  setDraft('');
                }}
              >
                {copy.cancel}
              </Button>
            )}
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
}
