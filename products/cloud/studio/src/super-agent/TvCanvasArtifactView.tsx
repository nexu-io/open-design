import { Button } from 'open-design-ui/button';
import { toPublic } from '../../../shared/public-base';
import type { AgentCanvasMedia, AgentMediaBatch, AgentMediaFocus } from '../../../packages/opentv-shared/agent-canvas-media';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SuperAgentArtifact, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import {
  bindTvHostSync,
  formatTvCanvasNodesContext,
  parseTvCanvasArtifactUrl,
  parseTvCanvasAttachMessage,
  parseTvStudioArtifactUrl,
  parseTvSuperAgentLaunchMessage,
  postTvCanvasFocusNodes,
  postTvRefreshInteractive,
  readTvHostTheme,
  readValidTvWorkspaceId,
  toTvLocale,
  tvStudioEmbedPath,
} from '../../../shared/tv-studio-host';
import { useI18n } from '../i18n/I18n';
import { startHostedAuthRenewal } from '../gameHostBoundary/account';
import { useAccountSummary } from '../motion/AccountSettings';

export type PendingTvCanvasFocus = {
  projectId: string;
  canvasId: string;
  nodeIds: string[];
  nonce: number;
};

type TvCanvasArtifactViewProps = {
  active?: boolean;
  url: string;
  title: string;
  reloadKey: number;
  workspaceId?: string | null;
  artifact?: SuperAgentArtifact;
  onAttachTvContext?: (attachment: SuperAgentResourceAttachment) => void;
  onFocusComposer?: (prompt?: string) => void;
  agentMedia?: AgentCanvasMedia[];
  agentFocus?: Pick<AgentMediaFocus, 'key' | 'nonce'>;
  onAgentFocusResult?: (nonce: number, found: boolean) => void;
  onRetryCanvas?: () => void;
  onAgentAttach?: (items: { key: string; assetId?: string; versionId?: string; title: string; modality: string }[], automatic?: boolean) => void;
  pendingFocus?: PendingTvCanvasFocus | null;
  onConsumePendingFocus?: (nonce: number) => void;
};

export function TvCanvasArtifactView({
  active = true,
  url,
  title,
  reloadKey,
  workspaceId,
  artifact,
  onAttachTvContext,
  onFocusComposer,
  agentMedia,
  agentFocus,
  onAgentFocusResult,
  onRetryCanvas,
  onAgentAttach,
  pendingFocus,
  onConsumePendingFocus,
}: TvCanvasArtifactViewProps) {
  const { locale, t } = useI18n();
  const { account } = useAccountSummary();
  const embedPath = useMemo(() => tvStudioEmbedPath(url), [url]);
  const urlWorkspaceId = useMemo(() => {
    if (!embedPath) return undefined;
    const withoutHash = embedPath.split('#')[0];
    const queryIndex = withoutHash.indexOf('?');
    if (queryIndex < 0) return undefined;
    return readValidTvWorkspaceId(new URLSearchParams(withoutHash.slice(queryIndex + 1)).get('workspaceId'));
  }, [embedPath]);
  const activeAccountWorkspaceId = readValidTvWorkspaceId(
    account?.activeWorkspace?.externalWorkspaceId ?? account?.activeWorkspace?.id ?? null,
  );
  const explicitPropWorkspaceId = readValidTvWorkspaceId(workspaceId);
  const explicitWorkspaceId = explicitPropWorkspaceId ?? urlWorkspaceId;
  const effectiveWorkspaceId = explicitWorkspaceId ?? activeAccountWorkspaceId;
  const effectiveWriteAccess =
    !explicitWorkspaceId || explicitWorkspaceId === activeAccountWorkspaceId
      ? (account?.activeWorkspace?.effectiveWriteAccess ?? null)
      : null;
  const frameRef = useRef<HTMLIFrameElement>(null);
  const loadedRef = useRef(false);
  const liveCanvasRef = useRef<{ projectId: string; canvasId: string } | null>(null);
  const lastUrlRef = useRef(url);
  const parsedTarget = useMemo(() => parseTvCanvasArtifactUrl(url), [url]);
  const parsedStudioTarget = useMemo(() => parseTvStudioArtifactUrl(url), [url]);
  const isInteractiveTarget = parsedStudioTarget?.kind === 'interactive';
  const interactiveRevisionToken = useMemo(() => {
    if (!isInteractiveTarget) return '';
    const revFromUrl = embedPath && embedPath.includes('?')
      ? new URLSearchParams(embedPath.slice(embedPath.indexOf('?') + 1)).get('rev') ?? ''
      : '';
    return `${artifact?.revision ?? ''}|${revFromUrl}|${artifact?.updatedAt ?? ''}`;
  }, [isInteractiveTarget, embedPath, artifact?.revision, artifact?.updatedAt]);
  const interactiveStableKey = useMemo(() => {
    if (!isInteractiveTarget || !parsedStudioTarget) return url;
    return [
      parsedStudioTarget.projectId,
      parsedStudioTarget.storyId ?? '',
      parsedStudioTarget.canvasId ?? '',
      parsedStudioTarget.mode ?? '',
      urlWorkspaceId ?? '',
    ].join(':');
  }, [isInteractiveTarget, parsedStudioTarget, url, urlWorkspaceId]);
  const lastInteractiveIdentityRef = useRef<string>(interactiveStableKey);
  const lastInteractiveRevisionRef = useRef<string>(interactiveRevisionToken);
  const latestInteractiveStateRef = useRef({ key: interactiveStableKey, rev: interactiveRevisionToken });
  latestInteractiveStateRef.current = { key: interactiveStableKey, rev: interactiveRevisionToken };
  const pendingInteractiveRefreshRef = useRef<{ projectId: string; storyId?: string; revision?: string } | null>(null);
  const tRef = useRef(t);
  tRef.current = t;
  const urlRef = useRef(url);
  urlRef.current = url;
  const titleRef = useRef(title);
  titleRef.current = title;
  const artifactRef = useRef(artifact);
  artifactRef.current = artifact;
  const onAttachTvContextRef = useRef(onAttachTvContext);
  onAttachTvContextRef.current = onAttachTvContext;
  const onFocusComposerRef = useRef(onFocusComposer);
  onFocusComposerRef.current = onFocusComposer;
  const [canvasStatus, setCanvasStatus] = useState<'loading' | 'slow' | 'ready'>('loading');
  const readyCanvas = useRef<string | null>(null);
  const savedMedia = useRef(new Set<string>());
  const savedAliases = useRef(new Map<string, string>());
  const legacyMedia = useRef(new Set<string>());
  const mediaRef = useRef(agentMedia);
  mediaRef.current = agentMedia;
  const attachMediaRef = useRef(onAgentAttach);
  attachMediaRef.current = onAgentAttach;
  const focusResultRef = useRef(onAgentFocusResult);
  focusResultRef.current = onAgentFocusResult;
  const projectId = parsedTarget?.projectId;
  const canvasId = parsedTarget?.canvasId;
  const sendMedia = useCallback(() => {
    if (!projectId || !canvasId || !effectiveWorkspaceId || readyCanvas.current !== canvasId || !mediaRef.current) return;
    // The editor records every imported key, including removed nodes. A restored
    // conversation may contain outputs that arrived while its canvas was closed.
    const saved = savedMedia.current;
    const aliases = new Map<string, string>();
    for (const { key, alternateKey } of mediaRef.current) {
      if (!saved.has(key) && alternateKey && saved.has(alternateKey)) aliases.set(key, alternateKey);
    }
    savedAliases.current = aliases;
    const resolved = (key: string) => aliases.get(key) ?? key;
    const media = mediaRef.current.filter(item => !saved.has(resolved(item.key)))
      .map(item => ({ ...item, inputs: item.inputs.map(resolved) }));
    const legacyLinks = mediaRef.current.flatMap(({ key, inputs }) =>
      legacyMedia.current.has(resolved(key)) && inputs.length ? [{ key: resolved(key), inputs: inputs.map(resolved) }] : []);
    const needsLibraryReference = mediaRef.current.filter(item => item.needsLibraryReference).map(item => resolved(item.key));
    frameRef.current?.contentWindow?.postMessage({
      type: 'opentv:agent-media', projectId, canvasId, workspaceId: effectiveWorkspaceId, media,
      ...(needsLibraryReference.length ? { needsLibraryReference } : {}),
      ...(legacyLinks.length ? { legacyLinks } : {}),
    } satisfies AgentMediaBatch, window.location.origin);
  }, [projectId, canvasId, effectiveWorkspaceId]);
  const mediaSignature = JSON.stringify(agentMedia?.map(item => [item.key, item.inputs, item.alternateKey, item.needsLibraryReference]));
  useEffect(() => { sendMedia(); }, [sendMedia, mediaSignature]);
  const focusKey = agentFocus?.key;
  const focusNonce = agentFocus?.nonce;
  useEffect(() => {
    if (!active || focusNonce === undefined || !projectId || !canvasId || !effectiveWorkspaceId
      || canvasStatus !== 'ready' || readyCanvas.current !== canvasId) return;
    if (!focusKey) return focusResultRef.current?.(focusNonce, false);
    frameRef.current?.contentWindow?.postMessage({
      type: 'opentv:agent-focus', projectId, canvasId, workspaceId: effectiveWorkspaceId,
      key: savedAliases.current.get(focusKey) ?? focusKey, nonce: focusNonce,
    } satisfies AgentMediaFocus, window.location.origin);
  }, [active, focusKey, focusNonce, projectId, canvasId, effectiveWorkspaceId, canvasStatus]);
  useEffect(() => {
    if (!projectId || !canvasId || !effectiveWorkspaceId || !mediaRef.current) return;
    setCanvasStatus('loading');
    const timeout = window.setTimeout(() => setCanvasStatus('slow'), 15000);
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frameRef.current?.contentWindow) return;
      const data = event.data;
      if (!data || data.projectId !== projectId || data.canvasId !== canvasId || data.workspaceId !== effectiveWorkspaceId) return;
      if (data.type === 'opentv:agent-canvas-ready') {
        window.clearTimeout(timeout);
        setCanvasStatus('ready');
        savedMedia.current = new Set(Array.isArray(data.savedKeys) ? data.savedKeys : []);
        legacyMedia.current = new Set(Array.isArray(data.legacyKeys) ? data.legacyKeys : []);
        readyCanvas.current = canvasId;
        sendMedia();
      }
      if (data.type === 'opentv:agent-media-added' && typeof data.key === 'string') {
        savedMedia.current.add(data.key);
        legacyMedia.current.delete(data.key);
      }
      if (data.type === 'opentv:agent-attach' && Array.isArray(data.assets) && data.assets.length <= 20) {
        if (data.automatic === true) attachMediaRef.current?.(data.assets, true);
        else attachMediaRef.current?.(data.assets);
      }
      if (data.type === 'opentv:agent-focus-result' && Number.isSafeInteger(data.nonce) && typeof data.found === 'boolean') {
        focusResultRef.current?.(data.nonce, data.found);
      }
    };
    window.addEventListener('message', receive);
    // A preserved editor may have already announced readiness before this host mounted.
    frameRef.current?.contentWindow?.postMessage({
      type: 'opentv:agent-canvas-probe', projectId, canvasId, workspaceId: effectiveWorkspaceId,
    }, window.location.origin);
    return () => {
      window.clearTimeout(timeout);
      readyCanvas.current = null;
      window.removeEventListener('message', receive);
    };
  }, [projectId, canvasId, effectiveWorkspaceId, sendMedia, reloadKey]);

  useEffect(() => {
    if (typeof window === 'undefined' || isInteractiveTarget) return;
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.source !== frameRef.current?.contentWindow) return;
      const payload = event.data as { type?: unknown; projectId?: unknown; canvasId?: unknown } | null;
      if (
        !payload
        || payload.type !== 'opentv:active-canvas'
        || typeof payload.projectId !== 'string'
        || typeof payload.canvasId !== 'string'
      ) {
        return;
      }
      const nextProjectId = payload.projectId.trim();
      const nextCanvasId = payload.canvasId.trim();
      if (!nextProjectId || !nextCanvasId) return;
      if (parsedTarget && parsedTarget.projectId !== nextProjectId) return;
      liveCanvasRef.current = { projectId: nextProjectId, canvasId: nextCanvasId };
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [parsedTarget, isInteractiveTarget]);

  const iframeSrc = useMemo(() => {
    if (lastUrlRef.current !== interactiveStableKey) {
      lastUrlRef.current = interactiveStableKey;
      liveCanvasRef.current = null;
    }
    if (!embedPath) return null;
    const [rawPathname, rawSearch = ''] = embedPath.split('#')[0].split('?');
    const liveCanvas = liveCanvasRef.current;
    const pathname = !isInteractiveTarget && parsedTarget && liveCanvas && liveCanvas.projectId === parsedTarget.projectId
      ? `/opentv-app/projects/${encodeURIComponent(parsedTarget.projectId)}/canvas/${encodeURIComponent(liveCanvas.canvasId)}`
      : rawPathname;
    const params = new URLSearchParams(rawSearch);
    if (isInteractiveTarget) {
      // Strip cache-busting rev param from iframe src so Turn 2+ story updates refresh in-place via postMessage.
      params.delete('rev');
    }
    params.set('cloud', '1');
    params.set('embed', 'studio');
    params.set('pane', '1');
    if (mediaRef.current) params.set('agentCanvas', '1');
    params.set('theme', readTvHostTheme());
    params.set('locale', toTvLocale(locale));
    if (explicitPropWorkspaceId) {
      params.set('workspaceId', explicitPropWorkspaceId);
    } else if (effectiveWorkspaceId && !urlWorkspaceId) {
      params.set('workspaceId', effectiveWorkspaceId);
    }
    return toPublic(`${pathname}?${params.toString()}`);
    // Keep initial theme/locale locked in src; runtime updates flow via postMessage.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initial mount URL only
  }, [interactiveStableKey, reloadKey]);

  useEffect(() => {
    loadedRef.current = false;
    lastInteractiveIdentityRef.current = latestInteractiveStateRef.current.key;
    lastInteractiveRevisionRef.current = latestInteractiveStateRef.current.rev;
    pendingInteractiveRefreshRef.current = null;
  }, [iframeSrc]);

  useEffect(() => {
    if (!isInteractiveTarget || !parsedStudioTarget || parsedStudioTarget.kind !== 'interactive') return;
    if (lastInteractiveIdentityRef.current !== interactiveStableKey) {
      lastInteractiveIdentityRef.current = interactiveStableKey;
      lastInteractiveRevisionRef.current = interactiveRevisionToken;
      pendingInteractiveRefreshRef.current = null;
      return;
    }
    if (!interactiveRevisionToken || lastInteractiveRevisionRef.current === interactiveRevisionToken) return;
    lastInteractiveRevisionRef.current = interactiveRevisionToken;
    const refreshPayload = {
      projectId: parsedStudioTarget.projectId,
      ...(parsedStudioTarget.storyId ? { storyId: parsedStudioTarget.storyId } : {}),
      ...(artifact?.revision ? { revision: artifact.revision } : {}),
    };
    if (!loadedRef.current) {
      pendingInteractiveRefreshRef.current = refreshPayload;
      return;
    }
    postTvRefreshInteractive(frameRef.current, refreshPayload);
  }, [isInteractiveTarget, parsedStudioTarget, interactiveStableKey, interactiveRevisionToken, artifact?.revision]);

  useEffect(
    () => bindTvHostSync(() => frameRef.current, locale, effectiveWorkspaceId, effectiveWriteAccess, { visible: active }),
    [active, url, iframeSrc, locale, effectiveWorkspaceId, effectiveWriteAccess, reloadKey],
  );

  // Handle auth renewal, node-to-composer attachment, and AI Chat focus requests from the embedded canvas.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const replyAck = (handoffId: string | undefined, ok: boolean, error?: string) => {
      if (!handoffId) return;
      frameRef.current?.contentWindow?.postMessage(
        {
          type: 'opentv:super-agent-ack',
          handoffId,
          ok,
          ...(error ? { error } : {}),
        },
        window.location.origin,
      );
    };

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.source !== frameRef.current?.contentWindow) return;
      const payload = event.data as { type?: unknown } | null;
      if (!payload || typeof payload !== 'object') return;

      if (payload.type === 'opentv:auth-required') {
        startHostedAuthRenewal({ entryType: 'tv' });
        return;
      }

      const attachMsg = parseTvCanvasAttachMessage(payload);
      if (attachMsg) {
        const summary = formatTvCanvasNodesContext(attachMsg.nodes, {
          multiTitle: tRef.current('{count} Canvas Nodes', { count: attachMsg.nodes.length }),
          header: tRef.current('Selected TV Canvas nodes:'),
        });
        const currentArtifact = artifactRef.current;
        const attachment: SuperAgentResourceAttachment = {
          id: `tv-nodes:${attachMsg.projectId ?? 'canvas'}:${attachMsg.nodes.map(n => n.id).join(',')}`,
          kind: 'browser-annotation',
          title: summary.title,
          subtitle: summary.subtitle,
          ...(currentArtifact?.id ? { artifactId: currentArtifact.id } : {}),
          annotation: {
            mode: 'select',
            pageUrl: urlRef.current,
            pageTitle: titleRef.current || undefined,
            comment: summary.comment,
            ...(currentArtifact?.id ? { artifactId: currentArtifact.id } : {}),
            ...(currentArtifact?.kind ? { artifactKind: currentArtifact.kind } : {}),
            ...(attachMsg.projectId ? { projectId: attachMsg.projectId } : {}),
          },
        };
        onAttachTvContextRef.current?.(attachment);
        onFocusComposerRef.current?.();
        replyAck(attachMsg.handoffId, true);
        return;
      }

      const launchMsg = parseTvSuperAgentLaunchMessage(payload);
      if (launchMsg) {
        onFocusComposerRef.current?.(launchMsg.prompt || undefined);
        replyAck(launchMsg.handoffId, true);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const flushPendingFocus = useCallback(() => {
    if (!pendingFocus || !loadedRef.current || !parsedTarget) return;
    if (
      pendingFocus.projectId !== parsedTarget.projectId
      || pendingFocus.canvasId !== parsedTarget.canvasId
    ) {
      return;
    }
    if (
      postTvCanvasFocusNodes(frameRef.current, {
        projectId: pendingFocus.projectId,
        canvasId: pendingFocus.canvasId,
        nodeIds: pendingFocus.nodeIds,
        force: true,
      })
    ) {
      onConsumePendingFocus?.(pendingFocus.nonce);
    }
  }, [onConsumePendingFocus, parsedTarget, pendingFocus]);

  useEffect(() => {
    flushPendingFocus();
  }, [flushPendingFocus]);

  if (!iframeSrc) return null;

  return (
    <div className="om-sa-iframe-stage" data-viewport="desktop">
      <div className="om-sa-iframe-frame">
        <iframe
          key={`${interactiveStableKey}:${reloadKey}`}
          ref={frameRef}
          src={iframeSrc}
          title={title || t('Short Drama Studio')}
          allow="clipboard-read; clipboard-write"
          onLoad={() => {
            loadedRef.current = true;
            flushPendingFocus();
            const pendingRefresh = pendingInteractiveRefreshRef.current;
            if (pendingRefresh) {
              pendingInteractiveRefreshRef.current = null;
              postTvRefreshInteractive(frameRef.current, pendingRefresh);
            }
          }}
        />
        {agentMedia && canvasStatus !== 'ready' && (
          <div role="status" className="om-agent-canvas-generating om-agent-canvas-loading">
            {t('Loading…')}
            {canvasStatus === 'slow' && onRetryCanvas && (
              <Button size="sm" onClick={onRetryCanvas}>{t('Retry')}</Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
