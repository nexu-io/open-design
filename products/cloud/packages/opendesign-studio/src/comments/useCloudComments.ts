import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DesignCloudClient,
  DesignCommentRecord,
} from '../providers/design-cloud-client';
import type { PreviewComment, PreviewCommentTarget } from '../types';
import {
  MAX_CLOUD_COMMENT_BATCH_IDS,
  resolveCloudCommentPreviewUrl,
} from './cloud-comment-handoff';

export interface CloudCommentScope {
  client: Pick<DesignCloudClient, 'listComments' | 'createComment' | 'updateComment' | 'deleteComment'> & {
    workspaceId?: string;
    batchUpdateCommentsStatus?: DesignCloudClient['batchUpdateCommentsStatus'];
    buildCommentPreviewUrl?: DesignCloudClient['buildCommentPreviewUrl'];
  };
  projectId: string;
  canComment: boolean;
  authorityKey?: string;
  /** Remote poll revision signal; changes trigger a silent comment list refresh. */
  syncRevision?: string | null;
  /** Remote poll open-comment count; changes trigger a silent comment list refresh. */
  openCommentCount?: number;
  /** When true (e.g. active team review panel), periodically sync comments while visible. */
  liveSync?: boolean;
  liveSyncIntervalMs?: number;
}

export interface CloudCommentSaveOptions {
  previewDataUrl?: string;
  anchorExtra?: Record<string, unknown>;
}

export type CloudCommentMutationAction =
  | 'save'
  | 'resolve'
  | 'reopen'
  | 'delete';

// Older servers and saved projects can still return pending_review.
function normalizeComment(row: DesignCommentRecord): DesignCommentRecord {
  return row.status === 'pending_review' ? { ...row, status: 'open' } : row;
}

type SignedPreview = PreviewComment & {
  cloudCanManage: boolean;
  hasPreview?: boolean;
  previewUrl?: string;
  isStale?: boolean;
  sourceRevision?: string | null;
};

/** Author-only comment body edit permission (falls back to `canManage` for legacy/test mocks). */
export function canEditComment(row?: Pick<DesignCommentRecord, 'canEdit' | 'canManage'>): boolean {
  if (!row) return false;
  return row.canEdit !== undefined ? row.canEdit === true : row.canManage === true;
}

// Project-level notes have no anchor. Only valid preview targets can become pins.
export function signedPreview(row: DesignCommentRecord, conversationId: string): SignedPreview | null {
  if (!row.anchor || typeof row.anchor !== 'object') return null;
  const { elementId, selector, label, text, htmlHint, position, slideIndex } = row.anchor;
  if (!row.filePath || typeof elementId !== 'string' || typeof selector !== 'string'
    || typeof label !== 'string' || typeof text !== 'string' || typeof htmlHint !== 'string'
    || !position || typeof position !== 'object' || !('x' in position) || !('y' in position)
    || !('width' in position) || !('height' in position)) return null;
  const { x, y, width, height } = position;
  if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number'
    || ![x, y, width, height].every(Number.isFinite)) return null;
  return {
    id: row.commentId, projectId: row.projectId, conversationId, filePath: row.filePath,
    elementId, selector, label, text, htmlHint, position: { x, y, width, height },
    ...(typeof slideIndex === 'number' && { slideIndex }),
    authorDisplayName: row.authorDisplayName, authorMemberId: row.authorMemberId,
    cloudCanManage: row.canManage === true, note: row.body,
    status: row.status === 'resolved' ? 'resolved' : 'open',
    createdAt: Date.parse(row.createdAt) || 0, updatedAt: Date.parse(row.updatedAt) || 0,
    ...(row.hasPreview !== undefined && { hasPreview: row.hasPreview }),
    ...(row.previewUrl !== undefined && { previewUrl: row.previewUrl }),
    ...(row.isStale !== undefined && { isStale: row.isStale }),
    ...(row.sourceRevision !== undefined && { sourceRevision: row.sourceRevision }),
  };
}

export function useCloudComments(scope: CloudCommentScope | undefined, conversationId = '') {
  const client = scope?.client;
  const projectId = scope?.projectId;
  const canComment = scope?.canComment === true;
  const authorityKey = scope?.authorityKey;
  const syncRevision = scope?.syncRevision ?? null;
  const openCommentCount = scope?.openCommentCount;
  const liveSync = scope?.liveSync === true;
  const liveSyncIntervalMs = scope?.liveSyncIntervalMs ?? 5000;
  const identity = useMemo(() => ({ client, projectId, authorityKey }), [client, projectId, authorityKey]);
  const [state, setState] = useState<{
    identity: typeof identity;
    comments?: DesignCommentRecord[];
    error?: string;
    pending?: boolean;
  }>({ identity });
  const current = state.identity === identity ? state : undefined;
  const comments = current?.comments;
  const latestRef = useRef({ identity, comments, canComment });
  latestRef.current = { identity, comments, canComment };

  const sequence = useRef(0);
  const busy = useRef(false);
  const refresh = useCallback(async () => {
    if (!client || !projectId || busy.current) return;
    const request = ++sequence.current;
    try {
      const rows = await client.listComments(projectId);
      if (request === sequence.current) setState({ identity, comments: rows.map(normalizeComment) });
    } catch (cause) {
      if (request === sequence.current) {
        setState(previous => ({
          ...(previous.identity === identity && previous),
          identity, error: cause instanceof Error ? cause.message : String(cause),
        }));
      }
    }
  }, [client, projectId, identity]);

  useEffect(() => {
    busy.current = false;
    void refresh();
    if (!client) return;
    const onUpdated = (event: Event) => {
      if ((event as CustomEvent).detail?.projectId === projectId) void refresh();
    };
    window.addEventListener('od:comments-updated', onUpdated);
    window.addEventListener('focus', refresh);
    return () => {
      ++sequence.current;
      window.removeEventListener('od:comments-updated', onUpdated);
      window.removeEventListener('focus', refresh);
    };
  }, [refresh, client, projectId]);

  // Refresh comment stream automatically when remote project poll reports a new revision
  // or a different openCommentCount, without resetting local composer drafts.
  const lastSyncRef = useRef<{ identity: typeof identity; revision: string | null; count: number | undefined } | null>(null);
  useEffect(() => {
    const prev = lastSyncRef.current;
    lastSyncRef.current = { identity, revision: syncRevision, count: openCommentCount };
    if (!client || !projectId) return;
    if (!prev || prev.identity !== identity) return;
    if (prev.revision !== syncRevision || prev.count !== openCommentCount) {
      void refresh();
    }
  }, [client, projectId, identity, syncRevision, openCommentCount, refresh]);

  // Keep open team review panels synced even when edits/status changes leave openCommentCount equal.
  const prevLiveSyncRef = useRef<{ identity: typeof identity; active: boolean } | null>(null);
  useEffect(() => {
    const prev = prevLiveSyncRef.current;
    prevLiveSyncRef.current = { identity, active: liveSync };
    if (!client || !projectId || !liveSync) return;
    if (prev && prev.identity === identity && !prev.active) {
      void refresh();
    }
    const tick = () => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        void refresh();
      }
    };
    const timer = setInterval(tick, liveSyncIntervalMs);
    return () => clearInterval(timer);
  }, [client, projectId, identity, liveSync, liveSyncIntervalMs, refresh]);

  const previews = useMemo(() => comments?.flatMap(row => {
    const pin = signedPreview(row, conversationId);
    return pin ? [pin] : [];
  }) ?? [], [comments, conversationId]);

  async function mutate(
    id: string | undefined,
    action: CloudCommentMutationAction,
    note = '',
    target?: PreviewCommentTarget,
    options?: CloudCommentSaveOptions,
  ) {
    const snap = latestRef.current;
    const activeClient = snap.identity.client;
    const activeProjectId = snap.identity.projectId;
    const activeComments = snap.comments;
    if (!activeClient || !activeProjectId || !activeComments || busy.current) return null;
    const row = activeComments.find(item => item.commentId === id);
    if (id === undefined) {
      if (!snap.canComment || action !== 'save') return null;
    } else if (action === 'save' ? !canEditComment(row) : row?.canManage !== true) {
      return null;
    }
    const body = note.trim();
    if (action === 'save' && !body) return null;
    const activeIdentity = snap.identity;
    const request = ++sequence.current;
    busy.current = true;
    setState(prev => ({
      ...(prev.identity === activeIdentity ? prev : { identity: activeIdentity, comments: activeComments }),
      pending: true,
      error: undefined,
    }));
    try {
      let saved: DesignCommentRecord;
      if (!row) {
        const anchor = target ? { ...target, ...(options?.anchorExtra ?? {}) } : undefined;
        saved = await activeClient.createComment(activeProjectId, {
          body,
          ...(target && { filePath: target.filePath, anchor }),
          ...(options?.previewDataUrl && { previewDataUrl: options.previewDataUrl }),
        });
      } else if (action === 'delete') {
        await activeClient.deleteComment(activeProjectId, row.commentId);
        saved = row;
      } else if (action === 'resolve' || action === 'reopen') {
        saved = await activeClient.updateComment(activeProjectId, row.commentId, {
          status: action === 'resolve' ? 'resolved' : 'open',
        });
      } else {
        saved = await activeClient.updateComment(activeProjectId, row.commentId, { body });
      }
      if (request !== sequence.current) return null;
      saved = normalizeComment(saved);
      setState(prev => {
        const base = prev.identity === activeIdentity && prev.comments ? prev.comments : activeComments;
        const next = !row
          ? [...base, saved]
          : action === 'delete'
            ? base.filter(item => item.commentId !== row.commentId)
            : base.map(item => item.commentId === row.commentId ? saved : item);
        return { identity: activeIdentity, comments: next };
      });
      return saved;
    } catch (cause) {
      if (request === sequence.current) {
        setState(prev => ({
          identity: activeIdentity,
          comments: prev.identity === activeIdentity ? prev.comments : activeComments,
          error: cause instanceof Error ? cause.message : String(cause),
        }));
      }
      return null;
    } finally {
      if (request === sequence.current) busy.current = false;
    }
  }

  async function batchSetStatus(
    commentIds: string[],
    status: PreviewComment['status'],
  ): Promise<DesignCommentRecord[] | null> {
    const snap = latestRef.current;
    const activeClient = snap.identity.client;
    const activeProjectId = snap.identity.projectId;
    const activeComments = snap.comments;
    if (!activeClient || !activeProjectId || !activeComments || busy.current) return null;

    const manageableIds = new Set(
      activeComments.filter(row => row.canManage === true).map(row => row.commentId),
    );
    const uniqueIds = [...new Set(commentIds.filter(id => manageableIds.has(id)))]
      .slice(0, MAX_CLOUD_COMMENT_BATCH_IDS);
    if (uniqueIds.length === 0) return null;

    const activeIdentity = snap.identity;
    const request = ++sequence.current;
    busy.current = true;
    setState(prev => ({
      ...(prev.identity === activeIdentity ? prev : { identity: activeIdentity, comments: activeComments }),
      pending: true,
      error: undefined,
    }));
    let fallbackPartialUpdate = false;
    try {
      let updatedRows: DesignCommentRecord[];
      if (typeof activeClient.batchUpdateCommentsStatus === 'function') {
        const res = await activeClient.batchUpdateCommentsStatus(activeProjectId, { commentIds: uniqueIds, status });
        updatedRows = Array.isArray(res?.comments) ? res.comments : [];
      } else {
        updatedRows = [];
        for (const id of uniqueIds) {
          const updated = await activeClient.updateComment(activeProjectId, id, { status });
          updatedRows.push(updated);
          fallbackPartialUpdate = true;
        }
      }
      if (request !== sequence.current) return null;
      updatedRows = updatedRows.map(normalizeComment);
      const byId = new Map(updatedRows.map(item => [item.commentId, item]));
      setState(prev => {
        const base = prev.identity === activeIdentity && prev.comments ? prev.comments : activeComments;
        return {
          identity: activeIdentity,
          comments: base.map(item => byId.get(item.commentId) ?? item),
        };
      });
      return updatedRows;
    } catch (cause) {
      if (request === sequence.current) {
        setState(prev => ({
          identity: activeIdentity,
          comments: prev.identity === activeIdentity ? prev.comments : activeComments,
          error: cause instanceof Error ? cause.message : String(cause),
        }));
      }
      if (fallbackPartialUpdate && request === sequence.current) {
        busy.current = false;
        void refresh();
      }
      return null;
    } finally {
      if (request === sequence.current) busy.current = false;
    }
  }

  async function save(
    target: PreviewCommentTarget,
    body: string,
    _attach: boolean,
    images?: File[],
    id?: string,
    options?: CloudCommentSaveOptions,
  ) {
    // Only explicit `options.previewDataUrl` is uploaded by the cloud comment DTO.
    // Reject raw File attachments rather than silently dropping them.
    if (images?.length && !options?.previewDataUrl) return null;
    const saved = await mutate(id, 'save', body, target, options);
    return saved && signedPreview(saved, conversationId);
  }

  const getPreviewUrl = useCallback(
    (row: Pick<DesignCommentRecord, 'projectId' | 'commentId' | 'previewUrl'>) =>
      resolveCloudCommentPreviewUrl(
        row,
        typeof client?.buildCommentPreviewUrl === 'function'
          ? { buildCommentPreviewUrl: (pid, cid) => client.buildCommentPreviewUrl!(pid, cid) }
          : undefined,
      ),
    [client],
  );

  return {
    comments,
    previews,
    refresh,
    canComment,
    mutate,
    batchSetStatus,
    save,
    getPreviewUrl,
    workspaceId: client?.workspaceId,
    projectId,
    remove: async (id: string) => !!await mutate(id, 'delete'),
    pending: current?.pending,
    error: current?.error,
  };
}

export type CloudCommentController = ReturnType<typeof useCloudComments>;
