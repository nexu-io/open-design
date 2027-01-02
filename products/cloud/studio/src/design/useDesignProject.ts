import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { DesignComment, DesignEditorApp, DesignProjectDetail, DesignVersion } from '../../../shared/design-project';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { isDeferredP2Error } from '../motion/p2Deferred';
import { isCurrentPrivateView, isVerifiedPrivateWorkspace, privateSessionEnabled, readPrivateView, subscribePrivateView } from '../motion/privateSession';
import { getPrivateAccountLeaveEpoch, getPrivateStorageEpoch, getPrivateSwrIdentity, getPrivateUserLeaveEpoch, isCurrentPrivateStorageEpoch, isVerifyingPrivateOwner, subscribePrivateStorageInvalidation, subscribePrivateSwrIdentity, verifiedPrivateScope } from '../motion/swrCache';
import { isKnownCloudGuest, useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { DesignApiError, designClient } from './designClient';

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
  /** Another workspace is open. Account checks and sign-in have their own covers. */
  elsewhere: boolean;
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
  const guest = useIsKnownCloudGuest() || view.guest;
  const epoch = useSyncExternalStore(subscribePrivateStorageInvalidation, getPrivateAccountLeaveEpoch);
  const checking = useSyncExternalStore(subscribePrivateSwrIdentity, isVerifyingPrivateOwner);
  const scope = useSyncExternalStore(subscribePrivateSwrIdentity, getPrivateSwrIdentity);
  // A new editor can mount under a cover while the view still carries the previous label.
  const visibleView = checking || view.masked ? undefined : view;
  const origin = useRef({ view: visibleView, epoch, scope, userEpoch: getPrivateUserLeaveEpoch() });
  // Allow a cold tab to bind once. After leaving, only a verified return can resume this project.
  if (epoch === origin.current.epoch) {
    if (origin.current.view?.owner === undefined) origin.current.view = visibleView;
    origin.current.scope ??= scope;
  }
  const sameWorkspace = useCallback(() => {
    const start = origin.current;
    if (!start.view || readPrivateView().masked || !isCurrentPrivateView(start.view)) return false;
    if (start.userEpoch !== getPrivateUserLeaveEpoch() || isKnownCloudGuest()
      || !isCurrentPrivateStorageEpoch(getPrivateStorageEpoch())) return false;
    if (start.epoch === getPrivateAccountLeaveEpoch()) return !start.scope || start.scope === getPrivateSwrIdentity();
    return !!start.scope && start.scope === verifiedPrivateScope()
      && (!privateSessionEnabled() || (!!start.view.owner && isVerifiedPrivateWorkspace()));
  }, []);
  const active = !guest && !checking && sameWorkspace();
  const elsewhere = !active && !guest && !checking && !view.masked;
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
  const refreshFailedRef = useRef(false);

  const applyProject = useCallback((next: DesignProjectDetail) => {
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
      refreshFailedRef.current = false;
    } catch (err) {
      if (!sameWorkspace()) return;
      // Unsaved edits live in the editor. Keep it through a temporary failure and let polling try again.
      if (err instanceof DesignApiError && (err.status === 403 || err.status === 404)) setProject(null);
      else refreshFailedRef.current = revRef.current !== null;
      if (err instanceof Error && err.name === 'AbortError') return;
      const unavailable = revRef.current === null && isDeferredP2Error(err);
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
      if (refreshFailedRef.current || previewExpiring || state.revision !== revRef.current || state.versionId !== versionRef.current || state.openComments !== commentsCountRef.current) {
        await loadAll(true);
      }
    },
    { enabled: active && Boolean(projectId) && !deferred, intervalMs: 2500, immediate: false, resetKey: projectId },
  );

  return {
    project, versions, currentVersionId: project?.versionId ?? null, comments, editors, loading, error, deferred,
    active, elsewhere, sameWorkspace, refresh: () => loadAll(true),
    setProject: applyProject,
    setComments: next => { if (sameWorkspace()) setComments(next); },
  };
}
