import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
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
  const [draft, setDraft] = useState('');
  const [sendingAi, setSendingAi] = useState(false);
  const [handoff, setHandoff] = useState<DesignCommentBatchHandoff | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [expandedPreview, setExpandedPreview] = useState<{ url: string; label: string; failed?: boolean } | null>(null);
  const [failedPreviews, setFailedPreviews] = useState<Set<string>>(() => new Set());
  const [actionError, setActionError] = useState('');

  const rows = comments.comments;

  // Reset transient stream state when switching projects.
  useEffect(() => {
    setSelectedIds(new Set());
    setEditingId(undefined);
    setDraft('');
    setHandoff(null);
    setCopiedPrompt(false);
    setExpandedPreview(null);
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
      setDraft('');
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

  const canCompose = editingId === undefined ? comments.canComment : editingRow?.canManage === true;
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

  async function handleSendSelectedToAi() {
    if (!rows || selectedIds.size === 0 || sendingAi || !canHandOff) return;
    const payload = buildDesignCommentBatchHandoff({
      workspaceId: comments.workspaceId ?? workspaceId,
      projectId,
      projectRevision: headRevision,
      comments: rows,
      selectedIds,
      client: {
        buildCommentPreviewUrl: (pid, cid) =>
          comments.getPreviewUrl({ projectId: pid, commentId: cid }) ?? '',
      },
    });
    if (!payload) return;
    setSendingAi(true);
    setActionError('');
    setCopiedPrompt(false);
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
      setCopiedPrompt(true);
    } catch {
      setCopiedPrompt(false);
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
            <button type="button" onClick={onStartAnnotate}>
              + {copy.annotate}
            </button>
          )}
          {onClose && (
            <button type="button" onClick={onClose}>
              {t('common.close')}
            </button>
          )}
        </div>
      </div>

      {agentBusy && (
        <p className={editorStyles.notice} role="status">{copy.agentBusyNotice}</p>
      )}

      <div className={editorStyles.row} role="tablist" aria-label={copy.title}>
        {([
          ['open', `${copy.filterOpen} (${counts.open})`],
          ['resolved', `${copy.filterResolved} (${counts.resolved})`],
          ['all', `${copy.filterAll} (${counts.all})`],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={filter === key}
            onClick={() => handleSelectFilter(key)}
          >
            {label}
          </button>
        ))}
      </div>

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
            <button type="button" onClick={() => void comments.refresh()}>{t('preview.retry')}</button>
          ) : t('common.loading')}
        </p>
      )}

      {rows && visibleRows.length === 0 && (
        <p className={editorStyles.visualEmpty}>
          {rows.length === 0 ? t('chat.comments.emptySaved') : copy.emptyFilter}
        </p>
      )}

      {expandedPreview && (
        <div className={editorStyles.commentPreviewModal} role="region" aria-label={expandedPreview.label}>
          <div className={editorStyles.visualHeader}>
            <small>{expandedPreview.label}</small>
            <button type="button" onClick={() => setExpandedPreview(null)}>
              {copy.closePreview}
            </button>
          </div>
          {expandedPreview.failed ? (
            <small className={editorStyles.commentStaleHint}>{copy.previewUnavailable}</small>
          ) : (
            <img
              src={expandedPreview.url}
              alt={expandedPreview.label}
              onError={() => setExpandedPreview(prev => (prev ? { ...prev, failed: true } : null))}
            />
          )}
        </div>
      )}

      <div className={editorStyles.commentList}>
        {visibleRows.map(row => {
          const meta = readCloudCommentAnchorMeta(row);
          const staleByRev = isCloudCommentStale(row, headRevision);
          const brokenOnCanvas = Boolean(brokenAnchorIds?.has(row.commentId));
          const isStale = staleByRev || brokenOnCanvas;
          const previewUrl = comments.getPreviewUrl(row);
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
                    title={copy.staleAnchorHint}
                  >
                    {copy.staleBadge}
                  </span>
                )}
              </div>

              <div className={editorStyles.commentMeta}>
                <span>{row.filePath ? <bdi>{row.filePath}</bdi> : copy.projectNote}</span>
                {meta.label && <span className={editorStyles.commentAnchorTag}>{meta.label}</span>}
                {canLocate && (
                  <button
                    type="button"
                    className={editorStyles.commentTinyBtn}
                    onClick={e => {
                      e.stopPropagation();
                      onLocateComment?.(row);
                    }}
                  >
                    {copy.locateOnCanvas}
                  </button>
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
                  <button
                    type="button"
                    className={editorStyles.commentThumbBtn}
                    onClick={e => {
                      e.stopPropagation();
                      setExpandedPreview({ url: previewUrl, label: meta.label || row.filePath || copy.previewAlt });
                    }}
                  >
                    <img
                      src={previewUrl}
                      alt={copy.previewAlt}
                      loading="lazy"
                      onError={() => {
                        setFailedPreviews(prev => new Set(prev).add(row.commentId));
                      }}
                    />
                  </button>
                )
              )}

              {row.canManage === true && !editingId && (
                <div className={editorStyles.row}>
                  <button
                    type="button"
                    disabled={comments.pending || Boolean(draft)}
                    onClick={e => {
                      e.stopPropagation();
                      setEditingId(row.commentId);
                      setDraft(row.body);
                    }}
                  >
                    {t('common.edit')}
                  </button>
                  {row.status !== 'resolved' && (
                    <button
                      type="button"
                      disabled={comments.pending}
                      onClick={e => {
                        e.stopPropagation();
                        void comments.mutate(row.commentId, 'resolve');
                      }}
                    >
                      {copy.resolve}
                    </button>
                  )}
                  {row.status !== 'open' && (
                    <button
                      type="button"
                      disabled={comments.pending}
                      onClick={e => {
                        e.stopPropagation();
                        void comments.mutate(row.commentId, 'reopen');
                      }}
                    >
                      {copy.reopen}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={comments.pending}
                    onClick={e => {
                      e.stopPropagation();
                      void comments.mutate(row.commentId, 'delete');
                    }}
                  >
                    {t('common.delete')}
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>

      {handoff && (
        <div className={editorStyles.handoffCard} role="status" data-testid="cloud-comment-handoff-card">
          <strong>{copy.handoffReadyTitle(handoff.commentIds.length)}</strong>
          <pre className={editorStyles.handoffPrompt}>{handoff.prompt}</pre>
          <div className={editorStyles.row}>
            <button type="button" onClick={() => void handleCopyPrompt()}>
              {copiedPrompt ? copy.copiedPrompt : copy.copyPrompt}
            </button>
            {manageableHandoffCount > 0 && (
              <button
                type="button"
                className={editorStyles.primary}
                disabled={!canHandOff || comments.pending}
                onClick={() => void handleMarkHandoffPendingReview()}
              >
                {copy.markPendingReview}
              </button>
            )}
            <button type="button" onClick={() => setHandoff(null)}>
              {copy.cancel}
            </button>
          </div>
        </div>
      )}

      {canWrite && selectableOpenRows.length > 0 && (
        <div className={editorStyles.visualFooter}>
          <button
            type="button"
            className={editorStyles.primary}
            data-testid="cloud-comments-send-to-ai"
            disabled={selectedIds.size === 0 || sendingAi || Boolean(comments.pending) || !canHandOff}
            onClick={() => void handleSendSelectedToAi()}
          >
            {sendingAi ? copy.sendingToAi : copy.sendToAi(selectedIds.size)}
          </button>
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
          <textarea
            aria-label={t('chat.tabComments')}
            placeholder={copy.commentPlaceholder}
            rows={2}
            dir="auto"
            disabled={comments.pending}
            value={draft}
            onChange={event => setDraft(event.target.value)}
          />
          <div className={editorStyles.row}>
            <button type="submit" disabled={comments.pending || !draft.trim()}>
              {t('common.save')}
            </button>
            {editingId && (
              <button
                type="button"
                disabled={comments.pending}
                onClick={() => {
                  setEditingId(undefined);
                  setDraft('');
                }}
              >
                {copy.cancel}
              </button>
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
