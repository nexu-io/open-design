import { getPrivateAccountLeaveEpoch, getPrivateSwrIdentity, isCurrentPrivateAccount, subscribePrivateStorageInvalidation, verifiedPrivateScope } from '../motion/swrCache';
import { isCurrentPrivateView, isVerifiedPrivateWorkspace, privateSessionEnabled, readPrivateView, subscribePrivateView } from '../motion/privateSession';
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { DesignComment, DesignEditorApp, DesignProjectDetail, DesignVersion } from '../../../shared/design-project';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { isDeferredP2Error } from '../motion/p2Deferred';
import { designClient } from './designClient';

export type DesignProjectState = {
  project: DesignProjectDetail | null;
  versions: DesignVersion[];
  currentVersionId: string | null;
  comments: DesignComment[];
  editors: DesignEditorApp[];
  loading: boolean;
  error: string | null;
  deferred: boolean;
  active: boolean;
  sameWorkspace: () => boolean;
  refresh: () => Promise<void>;
  setProject: (next: DesignProjectDetail) => void;
  setComments: (next: DesignComment[]) => void;
};

/** Reload the project, and so its signed preview address, well before the cloud's one-hour preview token ends. */
const PREVIEW_ADDRESS_REFRESH_MS = 30 * 60_000;

/**
 * Loads a Design Studio project and polls its lightweight state endpoint while visible
 * so external Agent writes via MCP automatically refresh the preview, files and comments.
 */

export function useDesignProject(projectId: string): DesignProjectState {
  const view = useSyncExternalStore(subscribePrivateView, readPrivateView);
  const { guest } = view;
  const epoch = useSyncExternalStore(subscribePrivateStorageInvalidation, getPrivateAccountLeaveEpoch);
  const origin = useRef({ view, epoch, scope: getPrivateSwrIdentity() });
  // The first project response can bind a cold tab. A later workspace cannot adopt its edits.
  if (epoch === origin.current.epoch) {
    if (origin.current.view.owner === undefined) origin.current.view = view;
    origin.current.scope ??= getPrivateSwrIdentity();
  }
  const sameWorkspace = useCallback(() => {
    const start = origin.current;
    const current = getPrivateAccountLeaveEpoch();
    if (readPrivateView().masked || !isCurrentPrivateView(start.view) || !isCurrentPrivateAccount(current)) return false;
    if (start.epoch === current) return true;
    return privateSessionEnabled() ? !!start.view.owner && isVerifiedPrivateWorkspace()
      : !!start.scope && start.scope === verifiedPrivateScope();
  }, []);
  const active = sameWorkspace();
  const [project, setProject] = useState<DesignProjectDetail | null>(null);
  const [versions, setVersions] = useState<DesignVersion[]>([]);
  const [comments, setComments] = useState<DesignComment[]>([]);
  const [editors, setEditors] = useState<DesignEditorApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deferred, setDeferred] = useState(false);
  const revRef = useRef<string | null>(null);
  const versionRef = useRef<string | null>(null);
  const commentsCountRef = useRef<number | null>(null);
  // When the project's preview address carries a signed token (cloud), when it was issued.
  const previewIssuedAtRef = useRef<number | null>(null);

  const applyProject = useCallback((next: DesignProjectDetail) => {
    // A save can finish decoding after logout, even with previously accepted headers.
    if (!sameWorkspace()) return;
    revRef.current = next.revision;
    versionRef.current = next.versionId;
    commentsCountRef.current = next.openComments;
    previewIssuedAtRef.current = next.previewBase ? Date.now() : null;
    setProject(next);
  }, [sameWorkspace]);

  const loadAll = useCallback(async (silent = false) => {
    if (!sameWorkspace()) return;
    if (!silent) setLoading(true);
    try {
      const [{ project: detail }, verRes, comRes] = await Promise.all([
        designClient.getProject(projectId),
        designClient.listVersions(projectId).catch(() => ({ versions: [] as DesignVersion[], currentVersionId: null })),
        designClient.listComments(projectId).catch(() => ({ comments: [] as DesignComment[] })),
      ]);
      if (!sameWorkspace()) return;
      setDeferred(false);
      applyProject(detail);
      setVersions(Array.isArray(verRes?.versions) ? verRes.versions : []);
      setComments(Array.isArray(comRes?.comments) ? comRes.comments : []);
      setError(null);
    } catch (err) {
      if (!sameWorkspace()) return;
      if (!silent) setProject(null);
      if (err instanceof Error && err.name === 'AbortError') return;
      const unavailable = isDeferredP2Error(err);
      setDeferred(unavailable);
      setError(unavailable ? null : err instanceof Error ? err.message : 'Failed to load design project');
    } finally {
      if (!silent && sameWorkspace()) setLoading(false);
    }
  }, [projectId, applyProject, sameWorkspace]);

  useLayoutEffect(() => {
    if (guest) { setProject(null); setLoading(false); return; }
    if (!active) return;
    void loadAll(revRef.current !== null);
    designClient.detectEditors().then(res => setEditors(res.editors)).catch(() => setEditors([]));
  }, [loadAll, guest, active]);

  useVisibilityPolling(
    async signal => {
      if (!sameWorkspace()) return;
      const state = await designClient.getState(projectId);
      if (signal.aborted) return;
      const previewExpiring = previewIssuedAtRef.current !== null && Date.now() - previewIssuedAtRef.current > PREVIEW_ADDRESS_REFRESH_MS;
      if (previewExpiring || state.revision !== revRef.current || state.versionId !== versionRef.current || state.openComments !== commentsCountRef.current) {
        await loadAll(true);
      }
    },
    { enabled: active && Boolean(projectId) && !deferred, intervalMs: 2500, immediate: false, resetKey: projectId },
  );

  return {
    project, versions, currentVersionId: project?.versionId ?? null, comments, editors, loading, error, deferred,
    active, sameWorkspace, refresh: () => loadAll(true),
    setProject: applyProject,
    setComments: next => { if (sameWorkspace()) setComments(next); },
  };
}
