import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DesignCloudClient, DesignCommentRecord } from '../providers/design-cloud-client';
import type { PreviewComment, PreviewCommentTarget } from '../types';

export interface CloudCommentScope {
  client: Pick<DesignCloudClient, 'listComments' | 'createComment' | 'updateComment' | 'deleteComment'>;
  projectId: string;
  canComment: boolean;
  authorityKey?: string;
}

type SignedPreview = PreviewComment & { cloudCanManage: boolean };

// Project-level notes have no anchor. Only valid preview targets can become pins.
export function signedPreview(row: DesignCommentRecord, conversationId: string): SignedPreview | null {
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
  }, [refresh]);

  const previews = useMemo(() => comments?.flatMap(row => {
    const pin = signedPreview(row, conversationId);
    return pin ? [pin] : [];
  }) ?? [], [comments, conversationId]);

  async function mutate(id: string | undefined, action: 'save' | 'resolve' | 'delete', note = '', target?: PreviewCommentTarget) {
    if (!client || !projectId || !comments || busy.current) return null;
    const row = comments.find(item => item.commentId === id);
    if (id === undefined ? !canComment || action !== 'save' : row?.canManage !== true) return null;
    const body = note.trim();
    if (action === 'save' && !body) return null;
    const request = ++sequence.current;
    busy.current = true;
    setState({ identity, comments, pending: true });
    try {
      let saved: DesignCommentRecord;
      let next: DesignCommentRecord[];
      if (!row) {
        saved = await client.createComment(projectId, {
          body, ...(target && { filePath: target.filePath, anchor: { ...target } }),
        });
        next = [...comments, saved];
      } else if (action === 'delete') {
        await client.deleteComment(projectId, row.commentId);
        saved = row;
        next = comments.filter(item => item.commentId !== row.commentId);
      } else {
        saved = await client.updateComment(projectId, row.commentId, action === 'resolve' ? { status: 'resolved' } : { body });
        next = comments.map(item => item.commentId === row.commentId ? saved : item);
      }
      if (request !== sequence.current) return null;
      setState({ identity, comments: next });
      return saved;
    } catch (cause) {
      if (request === sequence.current) setState({ identity, comments, error: cause instanceof Error ? cause.message : String(cause) });
      return null;
    } finally {
      if (request === sequence.current) busy.current = false;
    }
  }

  async function save(target: PreviewCommentTarget, body: string, _attach: boolean, images?: File[], id?: string) {
    // The cloud DTO has no image field. Keep the draft instead of losing attachments.
    if (images?.length) return null;
    const saved = await mutate(id, 'save', body, target);
    return saved && signedPreview(saved, conversationId);
  }

  return {
    comments, previews, refresh, canComment, mutate, save,
    remove: async (id: string) => !!await mutate(id, 'delete'),
    pending: current?.pending, error: current?.error,
  };
}

export type CloudCommentController = ReturnType<typeof useCloudComments>;
