import { useCallback, useRef, type MutableRefObject } from 'react';
import {
  NEW_VIEWER_TAB_ID,
  type SuperAgentArtifact,
  type SuperAgentChat,
} from '../../../shared/super-agent';
import { readStorage } from '../gameHostBoundary/storage';
import { isMediaArtifact, presentChatArtifacts } from './assetPresentation';
import {
  canAutoOpenVisualMedia,
  isPendingVisualMediaArtifact,
  isUncommittedMidTurnPilotMedia,
  isVisualMediaArtifact,
  resolveViewerMediaUrl,
  waitForMediaPreviewReady,
} from './imagePreviewReadiness';
import { isTvStudioArtifact } from '../../../shared/tv-studio-host';

function isStudioProjectArtifact(artifact: SuperAgentArtifact | undefined): boolean {
  return Boolean(
    artifact && (
      isTvStudioArtifact(artifact)
      || artifact.kind === 'game-project'
      || artifact.kind === 'design-project'
      || artifact.kind === 'motion-project'
    ),
  );
}

export function isStudioProjectViewerActive(
  viewerOpen: boolean,
  activeTabId: string,
  artifacts: readonly SuperAgentArtifact[],
  previewArtifacts: readonly SuperAgentArtifact[],
): boolean {
  if (!viewerOpen || activeTabId === NEW_VIEWER_TAB_ID) return false;
  const current = artifacts.find(item => item.id === activeTabId)
    ?? previewArtifacts.find(item => item.id === activeTabId);
  return isStudioProjectArtifact(current);
}

export function readRememberedViewerChoice(
  viewerChoices: ReadonlyMap<string, boolean>,
  key: string,
): boolean | undefined {
  let remembered = viewerChoices.get(key);
  if (remembered === undefined) {
    try {
      const saved = readStorage('session', key);
      if (saved !== null) remembered = saved === 'true';
    } catch {
      // fail-open: fall back to in-memory viewer choice when session storage is unavailable.
    }
  }
  return remembered;
}

function collectPendingVisualMediaIds(params: {
  chat: Pick<SuperAgentChat, 'state'>;
  artifacts: readonly SuperAgentArtifact[];
  mediaUrlById: Readonly<Record<string, string>>;
  presentedById: Readonly<Record<string, number>>;
  chatSwitched: boolean;
  prevPendingVisualSet: ReadonlySet<string>;
  newIdsSet: ReadonlySet<string>;
  prevMediaUrlById: Readonly<Record<string, string>>;
  prevPresentedById: Readonly<Record<string, number>>;
}): string[] {
  const {
    chat,
    artifacts,
    mediaUrlById,
    presentedById,
    chatSwitched,
    prevPendingVisualSet,
    newIdsSet,
    prevMediaUrlById,
    prevPresentedById,
  } = params;
  const isRunningTurn = chat.state === 'running' || chat.state === 'waiting';
  // Track only genuinely pending/mutated visual media (uncommitted mid-turn pilot outputs, newly
  // added/updated visual artifacts, or missing URLs) so plain text follow-ups on an existing
  // single-image chat never re-mark old committed images as pending and pop open the viewer.
  return artifacts
    .filter(item => {
      if (!isPendingVisualMediaArtifact(chat, item)) return false;
      const resolvedUrl = mediaUrlById[item.id];
      if (!resolvedUrl) return true;
      if (isUncommittedMidTurnPilotMedia(item, isRunningTurn)) return true;
      if (chatSwitched) return false;
      if (prevPendingVisualSet.has(item.id) || newIdsSet.has(item.id)) return true;
      if (prevMediaUrlById[item.id] !== resolvedUrl) return true;
      return (presentedById[item.id] ?? 0) > (prevPresentedById[item.id] ?? 0);
    })
    .map(item => item.id);
}

export type ArtifactSnapshotTrackingState = {
  chatId: string | null;
  activeId?: string;
  sig: string;
  artifactIds: string[];
  presentedById: Record<string, number>;
  buildPhaseById: Record<string, string>;
  mediaUrlById: Record<string, string>;
  pendingVisualIds: string[];
};

export const EMPTY_ARTIFACT_TRACKING_STATE: ArtifactSnapshotTrackingState = {
  chatId: null,
  sig: '',
  artifactIds: [],
  presentedById: {},
  buildPhaseById: {},
  mediaUrlById: {},
  pendingVisualIds: [],
};

export function buildArtifactSnapshotTracking(params: {
  next: SuperAgentChat;
  artifacts: readonly SuperAgentArtifact[];
  replaced: ReadonlyMap<string, string>;
  activeId: string | undefined;
  prev: ArtifactSnapshotTrackingState;
  pendingPublicTrialIds: ReadonlyMap<string, SuperAgentArtifact>;
}): {
  tracking: ArtifactSnapshotTrackingState;
  prevPendingVisualSet: Set<string>;
  newIds: string[];
} {
  const { next, artifacts, replaced, activeId, prev, pendingPublicTrialIds } = params;
  const allIds = artifacts.map(item => item.id);
  const presentedById: Record<string, number> = {};
  const buildPhaseById: Record<string, string> = {};
  const mediaUrlById: Record<string, string> = {};
  for (const item of artifacts) {
    if (typeof item.presentedAt === 'number') presentedById[item.id] = item.presentedAt;
    if (item.buildPhase) buildPhaseById[item.id] = item.buildPhase;
    if (isVisualMediaArtifact(item)) {
      const resolvedUrl = resolveViewerMediaUrl(item);
      if (resolvedUrl) mediaUrlById[item.id] = resolvedUrl;
    }
  }
  const chatSwitched = prev.chatId !== next.id;
  const prevPendingVisualSet = chatSwitched
    ? new Set<string>()
    : new Set((prev.pendingVisualIds ?? []).map(id => replaced.get(id) ?? id));
  const newIds = chatSwitched
    ? []
    : allIds.filter(id => !prev.artifactIds.includes(id) && !pendingPublicTrialIds.has(id));
  const pendingVisualIds = collectPendingVisualMediaIds({
    chat: next,
    artifacts,
    mediaUrlById,
    presentedById,
    chatSwitched,
    prevPendingVisualSet,
    newIdsSet: new Set(newIds),
    prevMediaUrlById: prev.mediaUrlById,
    prevPresentedById: prev.presentedById,
  });
  const pendingVisualSet = new Set(pendingVisualIds);
  const sig = artifacts
    .map(item => {
      const mediaState = isVisualMediaArtifact(item)
        ? (pendingVisualSet.has(item.id)
          ? 'pending'
          : `${next.state === 'idle' ? 'idle' : 'busy'}:${mediaUrlById[item.id] ?? ''}`)
        : '';
      return `${item.id}:${item.revision ?? ''}:${item.buildPhase ?? ''}:${item.presentedAt ?? item.updatedAt}:${mediaState}`;
    })
    .join('|');
  return {
    tracking: {
      chatId: next.id,
      activeId,
      sig,
      artifactIds: allIds,
      presentedById,
      buildPhaseById,
      mediaUrlById,
      pendingVisualIds,
    },
    prevPendingVisualSet,
    newIds,
  };
}

export function selectSnapshotAutoPresentation(params: {
  next: SuperAgentChat;
  artifacts: readonly SuperAgentArtifact[];
  activeId: string | undefined;
  prev: ArtifactSnapshotTrackingState;
  presentedById: Readonly<Record<string, number>>;
  newIds: readonly string[];
  prevPendingVisualSet: ReadonlySet<string>;
  playingWhileWaiting: boolean;
  blockActiveAutoOpen: boolean;
  isStudioProjectViewerOpen: boolean;
  userDismissedViewer: boolean;
  pendingPublicTrialIds: ReadonlyMap<string, SuperAgentArtifact>;
  isPreviewTabActive: boolean;
}): {
  activeRePresented: boolean;
  presentTargetId: string | undefined;
  presentTargetArtifact: SuperAgentArtifact | undefined;
  shouldPresent: boolean;
  shouldVerifyVisualAutoOpen: boolean;
} {
  const {
    next,
    artifacts,
    activeId,
    prev,
    presentedById,
    newIds,
    prevPendingVisualSet,
    playingWhileWaiting,
    blockActiveAutoOpen,
    isStudioProjectViewerOpen,
    userDismissedViewer,
    pendingPublicTrialIds,
    isPreviewTabActive,
  } = params;
  const activePresentedAt = activeId ? presentedById[activeId] : undefined;
  const prevActivePresentedAt = activeId ? (prev.presentedById[activeId] ?? 0) : 0;
  const activeRePresented = activePresentedAt !== undefined && activePresentedAt > prevActivePresentedAt;
  const activeChanged = Boolean(activeId && activeId !== prev.activeId);
  const activeArtifact = artifacts.find(item => item.id === activeId);
  const prevBuildPhase = activeId ? prev.buildPhaseById[activeId] : undefined;
  const activeBecamePlayable = Boolean(
    activeArtifact?.kind === 'game-project'
    && prevBuildPhase === 'building'
    && (activeArtifact.buildPhase === 'playable_preview' || activeArtifact.buildPhase === 'ready')
    && !isPreviewTabActive,
  );
  const hasNonMediaProject = artifacts.some(
    item => !isMediaArtifact(item.kind) && item.kind !== 'workspace-file',
  );
  const activeVisualMediaBecameReady = Boolean(
    activeId
    && prevPendingVisualSet.has(activeId)
    && canAutoOpenVisualMedia(next, activeArtifact),
  );
  const activeVisualMediaPresented = Boolean(
    !hasNonMediaProject
    && !userDismissedViewer
    && isVisualMediaArtifact(activeArtifact)
    && activeArtifact
    && canAutoOpenVisualMedia(next, activeArtifact)
    && !pendingPublicTrialIds.has(activeArtifact.id)
    && (activeVisualMediaBecameReady || activeRePresented || activeChanged || (activeId ? newIds.includes(activeId) : false)),
  );
  const shouldPresentActive = Boolean(
    !playingWhileWaiting
    && activeArtifact
    && !blockActiveAutoOpen
    && !pendingPublicTrialIds.has(activeArtifact.id)
    && activeArtifact.kind !== 'workspace-file'
    && (
      (!isMediaArtifact(activeArtifact.kind) && (
        activeRePresented
        || activeChanged
        || activeBecamePlayable
        || (activeId ? newIds.includes(activeId) : false)
      ))
      || (activeVisualMediaPresented && !isStudioProjectViewerOpen)
    ),
  );
  const allIds = artifacts.map(item => item.id);
  const candidateVisualIds = [
    ...newIds,
    ...allIds.filter(id => prevPendingVisualSet.has(id) && !newIds.includes(id)),
  ];
  const newestVisualMediaId = !shouldPresentActive && !playingWhileWaiting && !isStudioProjectViewerOpen && !hasNonMediaProject && !userDismissedViewer
    ? [...candidateVisualIds].reverse().find(id => {
        const candidate = artifacts.find(item => item.id === id);
        return isVisualMediaArtifact(candidate)
          && canAutoOpenVisualMedia(next, candidate)
          && Boolean(candidate && !pendingPublicTrialIds.has(candidate.id));
      })
    : undefined;
  const presentTargetId = shouldPresentActive ? activeId : newestVisualMediaId;
  const presentTargetArtifact = presentTargetId
    ? artifacts.find(item => item.id === presentTargetId)
    : undefined;
  const shouldPresent = Boolean(presentTargetId && presentTargetArtifact);
  const shouldVerifyVisualAutoOpen = Boolean(
    shouldPresent
    && presentTargetArtifact
    && isVisualMediaArtifact(presentTargetArtifact)
    && !hasNonMediaProject,
  );
  return {
    activeRePresented,
    presentTargetId,
    presentTargetArtifact,
    shouldPresent,
    shouldVerifyVisualAutoOpen,
  };
}

/**
 * Coordinates deferred, readiness-verified auto-opening of standalone visual media artifacts
 * (`asset-image` / `asset-video`) in the right-hand Artifact Viewer (OPEND-8538, OPEND-8621).
 */
export function useVisualMediaAutoPreview(deps: {
  latestSnapshot: MutableRefObject<SuperAgentChat | null>;
  routedChatIdRef: MutableRefObject<string | null>;
  viewerOpenRef: MutableRefObject<boolean>;
  activeTabIdRef: MutableRefObject<string>;
  previewArtifactsRef: MutableRefObject<SuperAgentArtifact[]>;
  viewerChoices: MutableRefObject<Map<string, boolean>>;
  getViewerChoiceKey: (chatId: string) => string;
  filterAvailableArtifacts: (artifacts: SuperAgentArtifact[]) => SuperAgentArtifact[];
  onOpenReadyArtifact: (artifactId: string) => void;
}) {
  const {
    latestSnapshot,
    routedChatIdRef,
    viewerOpenRef,
    activeTabIdRef,
    previewArtifactsRef,
    viewerChoices,
    getViewerChoiceKey,
    filterAvailableArtifacts,
    onOpenReadyArtifact,
  } = deps;
  const probeRef = useRef<{
    seq: number;
    abort: AbortController;
    chatId: string;
    artifactId: string;
    url: string;
  } | null>(null);
  const seqRef = useRef(0);
  const lastOpenedKeyRef = useRef<string | null>(null);

  const cancelProbe = useCallback(() => {
    const activeProbe = probeRef.current;
    if (!activeProbe) return;
    probeRef.current = null;
    activeProbe.abort.abort();
  }, []);

  const resetVisualAutoPreview = useCallback(() => {
    cancelProbe();
    lastOpenedKeyRef.current = null;
  }, [cancelProbe]);

  const scheduleAutoOpen = useCallback((
    targetChatId: string,
    targetArtifact: SuperAgentArtifact & { kind: 'asset-image' | 'asset-video' },
  ) => {
    const mediaUrl = resolveViewerMediaUrl(targetArtifact);
    if (!mediaUrl) return;
    const visualKey = `${targetChatId}:${targetArtifact.id}:${mediaUrl}`;
    if (
      viewerOpenRef.current
      && activeTabIdRef.current === targetArtifact.id
      && lastOpenedKeyRef.current === visualKey
    ) {
      return;
    }
    const existingProbe = probeRef.current;
    if (
      existingProbe
      && existingProbe.chatId === targetChatId
      && existingProbe.artifactId === targetArtifact.id
      && existingProbe.url === mediaUrl
    ) {
      return;
    }
    cancelProbe();
    const abort = new AbortController();
    const seq = ++seqRef.current;
    const activeTabAtSchedule = activeTabIdRef.current;
    probeRef.current = { seq, abort, chatId: targetChatId, artifactId: targetArtifact.id, url: mediaUrl };
    void waitForMediaPreviewReady(mediaUrl, targetArtifact.kind, { signal: abort.signal })
      .then(ready => {
        if (!ready || abort.signal.aborted || probeRef.current?.seq !== seq) return;
        probeRef.current = null;
        const currentChat = latestSnapshot.current;
        if (!currentChat || currentChat.id !== targetChatId || currentChat.state !== 'idle') return;
        if (routedChatIdRef.current && routedChatIdRef.current !== targetChatId) return;
        if (viewerOpenRef.current && activeTabIdRef.current !== activeTabAtSchedule) return;
        if (readRememberedViewerChoice(viewerChoices.current, getViewerChoiceKey(targetChatId)) === false) return;

        const { artifacts, replaced } = presentChatArtifacts(filterAvailableArtifacts(currentChat.artifacts), currentChat.messages);
        const hasNonMediaProject = artifacts.some(
          item => !isMediaArtifact(item.kind) && item.kind !== 'workspace-file',
        );
        if (hasNonMediaProject) return;
        if (isStudioProjectViewerActive(viewerOpenRef.current, activeTabIdRef.current, artifacts, previewArtifactsRef.current)) {
          return;
        }

        const resolvedId = replaced.get(targetArtifact.id) ?? targetArtifact.id;
        const resolvedArtifact = artifacts.find(item => item.id === resolvedId);
        if (!resolvedArtifact || !canAutoOpenVisualMedia(currentChat, resolvedArtifact)) return;

        const resolvedUrl = resolveViewerMediaUrl(resolvedArtifact) ?? mediaUrl;
        lastOpenedKeyRef.current = `${targetChatId}:${resolvedId}:${resolvedUrl}`;
        onOpenReadyArtifact(resolvedId);
      })
      .finally(() => {
        if (probeRef.current?.seq === seq) {
          probeRef.current = null;
        }
      });
  }, [
    activeTabIdRef,
    cancelProbe,
    filterAvailableArtifacts,
    getViewerChoiceKey,
    latestSnapshot,
    onOpenReadyArtifact,
    previewArtifactsRef,
    routedChatIdRef,
    viewerChoices,
    viewerOpenRef,
  ]);

  return {
    cancelVisualAutoPreview: cancelProbe,
    resetVisualAutoPreview,
    scheduleVisualAutoOpen: scheduleAutoOpen,
  };
}
