import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DesignCloudClient,
  DesignCommentRecord,
  DesignCommentStatus,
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
}

export interface CloudCommentSaveOptions {
  previewDataUrl?: string;
  anchorExtra?: Record<string, unknown>;
}

export type CloudCommentMutationAction =
  | 'save'
  | 'resolve'
  | 'reopen'
  | 'pending_review'
  | 'delete';

type SignedPreview = PreviewComment & {
  cloudCanManage: boolean;
  hasPreview?: boolean;
  previewUrl?: string;
  isStale?: boolean;
  sourceRevision?: string | null;
};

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
    status: row.status === 'pending_review' ? 'needs_review' : row.status,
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
      if (request === sequence.current) setState({ identity, comments: rows });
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
    window.addEventListener('focus', refresh);
    return () => {
      ++sequence.current;
      window.removeEventListener('focus', refresh);
    };
  }, [refresh, client]);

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
    if (id === undefined ? !snap.canComment || action !== 'save' : row?.canManage !== true) return null;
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
      } else if (action === 'resolve' || action === 'reopen' || action === 'pending_review') {
        const nextStatus: DesignCommentStatus =
          action === 'resolve' ? 'resolved' : action === 'reopen' ? 'open' : 'pending_review';
        saved = await activeClient.updateComment(activeProjectId, row.commentId, { status: nextStatus });
      } else {
        saved = await activeClient.updateComment(activeProjectId, row.commentId, { body });
      }
      if (request !== sequence.current) return null;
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
    status: DesignCommentStatus,
    options?: { onlyOpen: boolean },
  ): Promise<DesignCommentRecord[] | null> {
    const snap = latestRef.current;
    const activeClient = snap.identity.client;
    const activeProjectId = snap.identity.projectId;
    const activeComments = snap.comments;
    if (!activeClient || !activeProjectId || !activeComments || busy.current) return null;

    const manageableIds = new Set(
      activeComments.filter(row => row.canManage === true).map(row => row.commentId),
    );
    let uniqueIds = [...new Set(commentIds.filter(id => manageableIds.has(id)))]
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
      // A collaborator may have resolved the annotation while Pilot was running.
      // Refresh under the existing mutation guard and preserve manual status changes.
      let fresh: DesignCommentRecord[] | undefined;
      if (options?.onlyOpen) {
        fresh = await activeClient.listComments(activeProjectId);
        if (request !== sequence.current || latestRef.current.identity !== activeIdentity) return null;
        const open = new Set(fresh.filter(row => row.status === 'open' && row.canManage).map(row => row.commentId));
        uniqueIds = uniqueIds.filter(id => open.has(id));
        if (!uniqueIds.length) {
          setState({ identity: activeIdentity, comments: fresh });
          return [];
        }
      }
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
      const byId = new Map(updatedRows.map(item => [item.commentId, item]));
      setState(prev => {
        const base = prev.identity === activeIdentity && prev.comments ? prev.comments : activeComments;
        return {
          identity: activeIdentity,
          comments: (fresh ?? base).map(item => byId.get(item.commentId) ?? item),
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
