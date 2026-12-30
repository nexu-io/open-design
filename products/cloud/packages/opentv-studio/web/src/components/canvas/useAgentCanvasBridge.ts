import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { inferAspectRatioFromDimensions } from '@shared/asset-drop';
import { computeQuickSpawnPosition } from '@shared/canvas-graph';
import { upgradeAgentLinks } from '@shared/agent-canvas-links';
import { workspaceMediaKey, type AgentCanvasMedia, type AgentMediaBatch, type AgentMediaFocus } from '@shared/agent-canvas-media';
import type { AssetItem, CanvasDocument, CanvasNode } from '@shared/types';
import { sanitizeCrossStudioFilename, workspaceLibraryAssetToAssetItem } from '@shared/workspace-assets';
import { api } from '@/api/client';
import { cloudScope } from '@/api/cloud';
import { canvasKey, useAppStore } from '@/store/useAppStore';
import { isArtifactPaneEmbed } from '@/utils/studioEmbed';
import { displayNodeLabel } from '@/utils/nodeVisuals';
import { postTvCanvasAttachNodes } from '../home/superAgentHandoff';

async function importMedia(projectId: string, item: AgentCanvasMedia, signal: AbortSignal): Promise<AssetItem> {
  if (item.assetId && item.versionId) {
    const asset = workspaceLibraryAssetToAssetItem({
      id: item.assetId, name: item.title, modality: item.type, currentVersionId: item.versionId,
      versions: [{ id: item.versionId, width: item.width, height: item.height, duration: item.duration, mimeType: item.mimeType }],
    });
    if (asset) return api.importWorkspaceAsset(projectId, asset);
  }
  const blob = await api.readAgentMedia(item.path, signal);
  signal.throwIfAborted();
  const mime = blob.type && blob.type !== 'application/octet-stream' ? blob.type : item.mimeType;
  if (!blob.size || blob.size > 500 * 1024 * 1024 || !mime?.startsWith(item.type + '/')) throw new Error('Invalid media');
  return api.uploadAsset(projectId, new File([blob], sanitizeCrossStudioFilename(item.title, mime, item.type), { type: mime }));
}

function imported(doc: CanvasDocument, key: string) {
  return doc.agentMedia?.find(record => record.key === key);
}

function insertResult(doc: CanvasDocument, item: AgentCanvasMedia, asset: AssetItem) {
  const state = useAppStore.getState();
  const inputs = item.inputs.flatMap(key => {
    const record = imported(doc, key);
    return record ? doc.nodes.filter(node => node.id === record.nodeId) : [];
  });
  const aspectRatio = item.type === 'audio' ? undefined
    : inferAspectRatioFromDimensions(asset.width ?? item.width, asset.height ?? item.height) ?? 'auto';
  const mode = item.type === 'audio'
    ? item.audioKind === 'music' ? 'text-to-music' : item.audioKind === 'sfx' ? 'text-to-sfx' : undefined
    : inputs.some(n => n.type === 'image')
    ? item.type === 'video' ? 'image-to-video' : item.type === 'image' ? 'image-to-image' : undefined
    : undefined;
  const node = state.addNode(item.type, {
    agentMediaKey: item.key,
    agentInputIds: inputs.map(n => n.id),
    position: item.position ?? (inputs[0] ? computeQuickSpawnPosition(doc.nodes, inputs[0], 'downstream', item.type, {}, aspectRatio) : undefined),
    data: {
      label: item.title, status: 'completed', outputAssets: [asset],
      ...(aspectRatio ? { aspectRatio } : {}), ...(mode ? { mode } : {}),
      ...(asset.durationSec ? { durationSec: asset.durationSec } : {}),
    },
  });
  if (!node) throw new Error('Could not insert canvas result');
  state.requestFocusNode(node.id);
}

export function canAutoAttach(node: CanvasNode | undefined): boolean {
  return Boolean(node && ['image', 'video', 'audio'].includes(node.type)
    && ['image', 'video', 'audio'].includes(node.data.outputAssets?.[0]?.kind ?? ''));
}

// Keep the editor authoritative. Never replace its graph with a conversation snapshot.
export function useAgentCanvasBridge(canvas: CanvasDocument | undefined, attachFailed: string) {
  const projectId = canvas?.projectId;
  const canvasId = canvas?.id;
  const [enabled, setEnabled] = useState(false);
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const attachingNodes = useRef(new Set<string>());
  const needsLibraryReference = useRef(new Set<string>());
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const scope = cloudScope();
    if (!projectId || !canvasId || !scope?.id || !isArtifactPaneEmbed() || window.parent === window) return;
    const controller = new AbortController();
    const current = () => {
      if (controller.signal.aborted || scope !== cloudScope()) return;
      const doc = useAppStore.getState().getActiveCanvas();
      if (doc?.projectId === projectId && doc.id === canvasId) return doc;
    };
    const identity = { projectId, canvasId, workspaceId: scope.id };
    let queue = Promise.resolve();
    const failedKeys = new Set<string>();
    const announce = () => {
      const doc = current();
      if (!doc) return;
      const records = doc.agentMedia ?? [];
      window.parent.postMessage({
        type: 'opentv:agent-canvas-ready', ...identity,
        savedKeys: records.map(r => r.key),
        legacyKeys: records.filter(r => !r.linked).map(r => r.key),
      }, location.origin);
    };
    const receive = (event: MessageEvent<AgentMediaBatch | AgentMediaFocus | (typeof identity & { type: 'opentv:agent-canvas-probe' })>) => {
      if (event.origin !== location.origin || event.source !== window.parent || !current()) return;
      const data = event.data;
      if (data?.projectId !== projectId || data.canvasId !== canvasId || data.workspaceId !== scope.id) return;
      if (data.type === 'opentv:agent-canvas-probe') return announce();
      if (data.type === 'opentv:agent-focus' && typeof data.key === 'string' && Number.isSafeInteger(data.nonce)) {
        // A click can arrive while the matching output is still being imported.
        queue = queue.then(() => {
          const doc = current();
          if (!doc) return;
          const record = imported(doc, data.key);
          const node = record && doc.nodes.find(n => n.id === record.nodeId);
          if (node) useAppStore.getState().requestFocusNode(node.id);
          window.parent.postMessage({
            type: 'opentv:agent-focus-result', ...identity, nonce: data.nonce, found: Boolean(node),
          }, location.origin);
        });
        return;
      }
      if (data.type !== 'opentv:agent-media' || !Array.isArray(data.media)) return;
      needsLibraryReference.current = new Set(Array.isArray(data.needsLibraryReference) ? data.needsLibraryReference : []);
      setEnabled(true);
      queue = queue.then(async () => {
        const initial = current();
        if (!initial) return;
        const upgraded = upgradeAgentLinks(initial, data.legacyLinks);
        if (upgraded !== initial) {
          const state = useAppStore.getState();
          useAppStore.setState({ canvases: { ...state.canvases, [canvasKey(projectId, canvasId)]: upgraded } });
          void state.saveActiveCanvas();
        }
        let changed = false;
        for (const item of data.media) {
          const doc = current();
          if (!doc) return;
          if (!item?.key || !['image', 'video', 'audio'].includes(item.type) || !Array.isArray(item.inputs)
            || failedKeys.has(item.key) || imported(doc, item.key)) continue;
          // If a source failed, retry it before creating its dependent result.
          if (item.inputs.some(key => failedKeys.has(key))) {
            failedKeys.add(item.key);
            continue;
          }
          setWorking(true);
          try {
            const asset = await importMedia(projectId, item, controller.signal);
            const latest = current();
            if (!latest) return;
            if (!imported(latest, item.key)) {
              insertResult(latest, item, asset);
              window.parent.postMessage({ type: 'opentv:agent-media-added', ...identity, key: item.key }, location.origin);
              changed = true;
            }
          } catch {
            if (!current()) return;
            failedKeys.add(item.key);
            setFailed(true);
          }
        }
        if (current()) {
          setWorking(false);
          if (changed) void useAppStore.getState().refreshProjectAssets(projectId);
        }
      });
    };
    setFailed(false);
    setWorking(false);
    setEnabled(false);
    window.addEventListener('message', receive);
    announce();
    return () => {
      controller.abort();
      window.removeEventListener('message', receive);
    };
  }, [canvasId, projectId, attempt]);

  const attach = useCallback(async (nodes: CanvasNode[], automatic = false) => {
    if (!canvas || !projectId || !canvasId || !enabled) return;
    const selected = nodes.slice(0, 20).filter(node => !attachingNodes.current.has(node.id));
    if (!selected.length) return;
    selected.forEach(node => attachingNodes.current.add(node.id));
    const scope = cloudScope();
    const assets: { key: string; assetId?: string; versionId?: string; title: string; modality: string }[] = [];
    const other: CanvasNode[] = [];
    setAttaching(true);
    try {
      for (const node of selected) {
        const output = node.data.outputAssets?.[0];
        if (!output || !['image', 'video', 'audio'].includes(output.kind)) {
          other.push(node);
          continue;
        }
        // A file-only output (e.g. an unarchived render) has no library ID to
        // send back. On first attachment use the same flow as a manual node.
        const original = useAppStore.getState().getActiveCanvas()?.agentMedia?.find(
          ref => ref.nodeId === node.id && ref.relativePath === output.relativePath
            && !needsLibraryReference.current.has(ref.key),
        );
        const title = displayNodeLabel(node.data);
        if (original) {
          assets.push({ key: original.key, assetId: original.assetId, versionId: original.versionId, title, modality: output.kind });
        } else {
          const ref = await api.exportAssetToWorkspaceLibrary(projectId, {
            ...output, projectId, source: 'generated',
          });
          const state = useAppStore.getState();
          const doc = state.getActiveCanvas();
          if (scope !== cloudScope() || doc?.id !== canvasId || doc.projectId !== projectId) return;
          const key = workspaceMediaKey(ref.assetId, ref.versionId);
          // A later turn will include this attachment. Reuse its source node on re-import.
          const record = { key, nodeId: node.id, linked: true, relativePath: output.relativePath, assetId: ref.assetId, versionId: ref.versionId };
          useAppStore.setState({ canvases: { ...state.canvases, [canvasKey(projectId, canvasId)]: {
            ...doc, agentMedia: [...(doc.agentMedia ?? []), record], updatedAt: new Date().toISOString(),
          } } });
          void state.saveActiveCanvas();
          assets.push({ key, assetId: ref.assetId, versionId: ref.versionId, title, modality: output.kind });
        }
      }
      const active = useAppStore.getState().getActiveCanvas();
      if (scope !== cloudScope() || active?.projectId !== projectId || active.id !== canvasId) return;
      if (assets.length) window.parent.postMessage({
        type: 'opentv:agent-attach', projectId, canvasId, workspaceId: scope?.id, assets,
        ...(automatic ? { automatic: true } : {}),
      }, location.origin);
      if (other.length) postTvCanvasAttachNodes({ projectId, canvasId, nodes: other.map(n => ({
        id: n.id, type: n.type, label: displayNodeLabel(n.data), prompt: n.data.prompt, model: n.data.model, status: n.data.status,
      })) });
    } catch {
      if (cloudScope() === scope) useAppStore.getState().pushToast(attachFailed, 'error');
    } finally {
      selected.forEach(node => attachingNodes.current.delete(node.id));
      setAttaching(attachingNodes.current.size > 0);
    }
  }, [canvas, projectId, canvasId, enabled, attachFailed]);

  // Select/focus events also fire on import, drag, and host navigation. Only an
  // explicit click on a media node should edit the conversation draft.
  const onNodeClick = useCallback((event: MouseEvent, target: { id: string }) => {
    if (!enabled || event.button !== 0 || event.detail > 1 || event.defaultPrevented
      || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target instanceof Element && event.target.closest(
      'button, a, input, textarea, select, [contenteditable="true"], [role="button"]:not(.react-flow__node), [role="slider"], .react-flow__handle',
    )) return;
    const node = canvas?.nodes.find(n => n.id === target.id);
    if (node && canAutoAttach(node)) void attach([node], true);
  }, [enabled, canvas, attach]);

  return { enabled, working, failed, attaching, attach, onNodeClick, retry: () => setAttempt(n => n + 1) };
}
