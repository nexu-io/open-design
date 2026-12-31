import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import type { SuperAgentArtifact, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { requestedProject } from '../motion/workspaceRouting';
import { parseProjectIdFromHash } from '../utils/projectRouting';
import { WORKSPACE_LOCATION_CHANGED, WORKSPACE_NAVIGATION_REJECTED, workspaceNavigationPending, writeWorkspaceHistory } from '../utils/workspaceHistory';
import { useI18n } from '../i18n/I18n';
import {
  SA_MOTION_TOOLBAR_EVENT,
  motionSnapshotToAttachment,
  type MotionBridgeIframeMessage,
  type MotionBridgeParentCommand,
  type MotionSelectionSnapshot,
  type MotionToolbarHost,
} from '../motion/superAgentMotionBridge';
import { uploadSuperAgentAnnotationImage } from './superAgentClient';

export type MotionProjectArtifactHandle = {
  captureFrame: () => Promise<void>;
  attachConsoleErrors: (sendImmediately?: boolean) => void;
  openFile: (filePath: string) => void;
};

type MotionProjectArtifactViewProps = {
  artifact: SuperAgentArtifact;
  chatId: string | null;
  reloadKey: number;
  collapseProjectListOnOpen?: boolean;
  generating?: boolean;
  requestedFile?: { path: string; seq: number } | null;
  onToolbarHostChange?: (host: MotionToolbarHost | null) => void;
  onSnapshotChange?: (snapshot: MotionSelectionSnapshot | null) => void;
  onAttachAnnotation?: (attachment: SuperAgentResourceAttachment, sendImmediately?: boolean) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
};

function currentHostMotionTheme(): 'light' | 'dark' {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.getAttribute('data-theme') === 'paper' ? 'light' : 'dark';
}

export const MotionProjectArtifactView = forwardRef<
  MotionProjectArtifactHandle,
  MotionProjectArtifactViewProps
>(function MotionProjectArtifactView(
  {
    artifact,
    chatId,
    reloadKey,
    collapseProjectListOnOpen = false,
    generating = false,
    requestedFile,
    onToolbarHostChange,
    onSnapshotChange,
    onAttachAnnotation,
    onNotify,
  },
  ref,
) {
  const { t } = useI18n();
  const projectId = artifact.projectId || '';
  // The view is keyed by project. Updating its session metadata after the
  // first turn must not navigate the live iframe and discard pending fields.
  const initialSessionId = useRef(artifact.sessionId).current;
  const initialProjectListCollapsed = useRef(collapseProjectListOnOpen).current;
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const readyRef = useRef(false);
  const queuedFileRef = useRef<string | null>(null);
  const latestSnapshotRef = useRef<MotionSelectionSnapshot | null>(null);
  const frameResolversRef = useRef(
    new Map<string, (res: { dataUrl: string | null; currentTime: number; compositionPath: string | null }) => void>(),
  );
  const bridgeTokenRef = useRef(`sa_motion_${Math.random().toString(36).slice(2, 12)}`);

  const onSnapshotChangeRef = useRef(onSnapshotChange);
  onSnapshotChangeRef.current = onSnapshotChange;
  const onAttachRef = useRef(onAttachAnnotation);
  onAttachRef.current = onAttachAnnotation;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const chatIdRef = useRef(chatId);
  chatIdRef.current = chatId;
  const generatingRef = useRef(generating);
  generatingRef.current = generating;
  const artifactRef = useRef(artifact);
  artifactRef.current = artifact;
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    const frame = iframeRef.current;
    if (!frame || !onToolbarHostChange) return;
    const handleToolbar = (event: Event) => {
      const host = (event as CustomEvent<MotionToolbarHost | null>).detail;
      if (host && [host.navigationSlot, host.shareSlot, host.menuSlot].some(slot => slot?.ownerDocument !== frame.contentDocument)) return;
      event.preventDefault();
      onToolbarHostChange(host);
    };
    frame.addEventListener(SA_MOTION_TOOLBAR_EVENT, handleToolbar);
    return () => {
      frame.removeEventListener(SA_MOTION_TOOLBAR_EVENT, handleToolbar);
      onToolbarHostChange(null);
    };
  }, [onToolbarHostChange, projectId, reloadKey]);

  const postCommand = useCallback((cmd: MotionBridgeParentCommand) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return false;
    try {
      win.postMessage(cmd, window.location.origin);
      return true;
    } catch {
      return false;
    }
  }, []);

  const syncThemeToIframe = useCallback(() => {
    postCommand({
      type: 'om:sa-motion-command',
      token: bridgeTokenRef.current,
      command: 'sync-theme',
      theme: currentHostMotionTheme(),
    });
  }, [postCommand]);

  const syncGeneratingToIframe = useCallback((nextGenerating: boolean) => {
    postCommand({
      type: 'om:sa-motion-command',
      token: bridgeTokenRef.current,
      command: 'sync-generating',
      generating: nextGenerating,
    });
  }, [postCommand]);

  const sendOpenFile = useCallback((filePath: string) => {
    if (!filePath.trim()) return;
    if (!readyRef.current) {
      queuedFileRef.current = filePath;
      return;
    }
    postCommand({
      type: 'om:sa-motion-command',
      token: bridgeTokenRef.current,
      command: 'open-file',
      filePath,
    });
  }, [postCommand]);

  useEffect(() => {
    readyRef.current = false;
    latestSnapshotRef.current = null;
    queuedFileRef.current = null;
  }, [projectId, reloadKey]);

  useEffect(() => {
    if (requestedFile?.path) {
      sendOpenFile(requestedFile.path);
    }
  }, [requestedFile?.path, requestedFile?.seq, sendOpenFile]);

  useEffect(() => {
    if (!readyRef.current) return;
    syncGeneratingToIframe(generating);
  }, [generating, syncGeneratingToIframe]);

  // Keep embedded Motion Studio theme synced with Super Agent host theme (paper -> light, default -> dark).
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => {
      syncThemeToIframe();
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => observer.disconnect();
  }, [syncThemeToIframe]);

  // Handle incoming bridge messages from embedded Motion Studio iframe.
  useEffect(() => {
    const uploadAndAttach = async ({
      snapshot,
      kind,
      comment,
      sendImmediately,
      frameDataUrl,
    }: {
      snapshot: MotionSelectionSnapshot;
      kind: 'selection' | 'frame' | 'console' | 'project';
      comment?: string;
      sendImmediately?: boolean;
      frameDataUrl?: string | null;
    }) => {
      let screenshotUrl: string | undefined;
      let screenshotPath: string | undefined;
      const cid = chatIdRef.current;
      const attach = onAttachRef.current;
      if (frameDataUrl && cid) {
        try {
          const uploaded = await uploadSuperAgentAnnotationImage(cid, frameDataUrl);
          if (chatIdRef.current !== cid) return;
          screenshotUrl = uploaded.screenshotUrl;
          screenshotPath = uploaded.screenshotPath;
        } catch {
          if (chatIdRef.current !== cid) return;
          // Graceful fallback: keep rich selection/time metadata even if screenshot upload fails.
        }
      }
      if (chatIdRef.current !== cid) return;
      const curArt = artifactRef.current;
      const att = motionSnapshotToAttachment({
        snapshot,
        artifactId: curArt.id,
        artifactTitle: curArt.title,
        kind,
        comment,
        screenshotUrl,
        screenshotPath,
      });
      attach?.(att, Boolean(sendImmediately));
    };

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const msg = event.data as MotionBridgeIframeMessage | undefined;
      if (!msg || typeof msg !== 'object' || msg.token !== bridgeTokenRef.current) return;

      if (msg.type === 'om:sa-motion-ready') {
        readyRef.current = true;
        syncThemeToIframe();
        syncGeneratingToIframe(generatingRef.current);
        if (queuedFileRef.current) {
          const pendingPath = queuedFileRef.current;
          queuedFileRef.current = null;
          sendOpenFile(pendingPath);
        }
        return;
      }

      if (msg.type === 'om:sa-motion-selection') {
        latestSnapshotRef.current = msg.snapshot;
        onSnapshotChangeRef.current?.(msg.snapshot);
        return;
      }

      if (msg.type === 'om:sa-motion-attach') {
        latestSnapshotRef.current = msg.snapshot;
        onSnapshotChangeRef.current?.(msg.snapshot);
        void uploadAndAttach({
          snapshot: msg.snapshot,
          kind: msg.kind,
          comment: msg.comment,
          sendImmediately: msg.sendImmediately,
          frameDataUrl: msg.frameDataUrl,
        });
        return;
      }

      if (msg.type === 'om:sa-motion-frame-result') {
        const resolver = frameResolversRef.current.get(msg.requestId);
        if (resolver) {
          frameResolversRef.current.delete(msg.requestId);
          resolver({
            dataUrl: msg.dataUrl,
            currentTime: msg.currentTime,
            compositionPath: msg.compositionPath,
          });
        }
      }
    };

    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      frameResolversRef.current.clear();
    };
  }, [syncThemeToIframe, sendOpenFile]);

  const attachConsoleErrors = useCallback((sendImmediately = false) => {
    postCommand({
      type: 'om:sa-motion-command',
      token: bridgeTokenRef.current,
      command: 'attach-selection',
      kind: 'console',
      ...(sendImmediately
        ? { comment: tRef.current('Fix these runtime console errors from the Motion preview.') }
        : {}),
      sendImmediately,
    });
  }, [postCommand]);

  const captureFrame = useCallback(async () => {
    const requestId = `mcap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const result = await new Promise<{ dataUrl: string | null; currentTime: number; compositionPath: string | null }>(resolve => {
      const timer = setTimeout(() => {
        frameResolversRef.current.delete(requestId);
        resolve({
          dataUrl: null,
          currentTime: latestSnapshotRef.current?.currentTime ?? 0,
          compositionPath: latestSnapshotRef.current?.activeCompPath ?? null,
        });
      }, 15_000);
      frameResolversRef.current.set(requestId, res => {
        clearTimeout(timer);
        resolve(res);
      });
      const sent = postCommand({
        type: 'om:sa-motion-command',
        token: bridgeTokenRef.current,
        command: 'capture-frame',
        requestId,
      });
      if (!sent) {
        clearTimeout(timer);
        frameResolversRef.current.delete(requestId);
        resolve({
          dataUrl: null,
          currentTime: latestSnapshotRef.current?.currentTime ?? 0,
          compositionPath: latestSnapshotRef.current?.activeCompPath ?? null,
        });
      }
    });

    if (!result.dataUrl) {
      onNotifyRef.current?.(tRef.current('Could not capture screenshot'), 'error');
      return;
    }

    let screenshotUrl: string | undefined;
    let screenshotPath: string | undefined;
    const cid = chatIdRef.current;
    const attach = onAttachRef.current;
    if (cid) {
      try {
        const uploaded = await uploadSuperAgentAnnotationImage(cid, result.dataUrl);
        if (chatIdRef.current !== cid) return;
        screenshotUrl = uploaded.screenshotUrl;
        screenshotPath = uploaded.screenshotPath;
      } catch {
        if (chatIdRef.current !== cid) return;
        // Proceed with frame metadata even if upload fails.
      }
    }
    if (chatIdRef.current !== cid) return;

    const curArt = artifactRef.current;
    const baseSnapshot: MotionSelectionSnapshot = latestSnapshotRef.current ?? {
      projectId,
      activeCompPath: result.compositionPath,
      editingFile: null,
      currentTime: result.currentTime,
      duration: 0,
      fps: 30,
      inPoint: null,
      outPoint: null,
      rangeSelection: null,
      domSelection: null,
      groupSelections: [],
      timelineClips: [],
      keyframeCount: 0,
      consoleErrors: [],
    };
    const att = motionSnapshotToAttachment({
      snapshot: {
        ...baseSnapshot,
        currentTime: result.currentTime,
        activeCompPath: result.compositionPath ?? baseSnapshot.activeCompPath,
      },
      artifactId: curArt.id,
      artifactTitle: curArt.title,
      kind: 'frame',
      screenshotUrl,
      screenshotPath,
    });
    attach?.(att, false);
  }, [postCommand, projectId]);

  useImperativeHandle(ref, () => ({
    captureFrame,
    attachConsoleErrors,
    openFile: sendOpenFile,
  }), [captureFrame, attachConsoleErrors, sendOpenFile]);

  // Studio replaces history as the playhead and selection change. Mirror only
  // the linked project, never a quick-open film or an editor behind Settings.
  useEffect(() => {
    const frame = iframeRef.current;
    if (!frame) return;
    // A router replace during a blocked navigation cancels its pending save.
    const linked = () => frame === iframeRef.current && !workspaceNavigationPending()
      && requestedProject(location.search, location.hash, location.pathname) === projectId;
    let deferredAt: string | undefined;
    let awaitingFrame = false;
    const sync = () => {
      if (awaitingFrame) return;
      if (workspaceNavigationPending()) {
        deferredAt = location.href;
        return;
      }
      deferredAt = undefined;
      if (!linked()) return;
      const hash = frame.contentWindow?.location.hash;
      if (hash && hash !== location.hash && parseProjectIdFromHash(hash) === projectId) {
        writeWorkspaceHistory(hash, true);
      }
    };
    const followLink = () => {
      const inner = frame.contentWindow;
      const hash = location.hash;
      if (!linked()) return;
      deferredAt = undefined;
      awaitingFrame = false;
      if (parseProjectIdFromHash(hash) !== projectId) return;
      if (!inner || parseProjectIdFromHash(inner.location.hash) !== projectId) {
        awaitingFrame = true;
        return;
      }
      if (inner.location.hash === hash) return;
      // Trigger Studio's in-place seek/selection handler without adding a history entry.
      const oldURL = inner.location.href;
      inner.history.replaceState(inner.history.state, '', hash);
      inner.dispatchEvent(new HashChangeEvent('hashchange', { oldURL, newURL: inner.location.href }));
    };
    const resume = () => {
      // The live frame holds the latest location, including changes during the save.
      if (deferredAt === location.href) sync();
    };
    window.addEventListener(WORKSPACE_NAVIGATION_REJECTED, resume);
    window.addEventListener(WORKSPACE_LOCATION_CHANGED, followLink);
    window.addEventListener('hashchange', followLink);
    const listen = () => {
      frame.contentWindow?.addEventListener(WORKSPACE_LOCATION_CHANGED, sync);
      frame.contentWindow?.addEventListener('hashchange', sync);
      if (awaitingFrame) followLink();
    };
    frame.addEventListener('load', listen);
    listen();
    return () => {
      window.removeEventListener(WORKSPACE_NAVIGATION_REJECTED, resume);
      window.removeEventListener(WORKSPACE_LOCATION_CHANGED, followLink);
      window.removeEventListener('hashchange', followLink);
      frame.removeEventListener('load', listen);
      frame.contentWindow?.removeEventListener(WORKSPACE_LOCATION_CHANGED, sync);
      frame.contentWindow?.removeEventListener('hashchange', sync);
    };
  }, [projectId, reloadKey]);

  // Capture the complete link only when opening or deliberately reloading.
  const iframeSrc = useMemo(() => {
    const sessionPart = initialSessionId ? `session=${encodeURIComponent(initialSessionId)}&` : '';
    const pid = encodeURIComponent(projectId);
    const token = encodeURIComponent(bridgeTokenRef.current);
    const projectList = initialProjectListCollapsed ? '&projectList=collapsed' : '';
    const hash = parseProjectIdFromHash(location.hash) === projectId ? location.hash : `#project/${pid}`;
    return `/?${sessionPart}project=${pid}&embed=1&hostChrome=1&superAgent=1&saBridge=${token}${projectList}${hash}`;
  }, [initialSessionId, initialProjectListCollapsed, projectId, reloadKey]);

  return (
    <div className="om-sa-iframe-stage om-sa-motion-editor-stage" data-viewport="desktop">
      <div className="om-sa-iframe-frame">
        <iframe
          ref={iframeRef}
          key={`${projectId}:${reloadKey}`}
          title={artifact.title}
          src={iframeSrc}
          onLoad={syncThemeToIframe}
        />
      </div>
    </div>
  );
});
