import { OPENTV_API_PREFIX, OPENTV_WORKSPACE_HEADER } from '../../../packages/opentv-contracts';
import { isAgentMediaPath, workspaceMediaKey, type AgentCanvasMedia } from '../../../packages/opentv-shared/agent-canvas-media';
import { parseAgentCanvas, type AgentCanvasEditor, type AgentCanvasLayout } from '../../../shared/agent-canvas';
import { apiPath, fromPublic } from '../../../shared/public-base';
import type { SuperAgentChat, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { SUPER_AGENT_API } from '../../../shared/super-agent-shell';
import { resolveMotionExportPlayUrl } from './motionExportUrls';
import { gameFetch } from '../gameHostBoundary/api';
import { agentCanvasGraph } from './agentCanvasGraph';
import { canvasMimeType } from './artifactContentType';
import { localCanvas } from './canvasSession';
import { superAgentCacheOwner } from './superAgentClient';

const opening = new Map<string, Promise<AgentCanvasEditor>>();

export function openCanvasEditor(
  owner: string, chat: Pick<SuperAgentChat, 'id' | 'title'>, workspaceId: string,
  layout: AgentCanvasLayout, save: (layout: AgentCanvasLayout) => Promise<void>,
) {
  const key = JSON.stringify([owner, chat.id, workspaceId]);
  const pending = opening.get(key);
  if (pending) return pending;
  const create = async () => {
    if (owner !== superAgentCacheOwner()) throw new Error('Account changed');
    const stored = localCanvas(owner, chat.id)?.editor;
    if (stored?.workspaceId === workspaceId) {
      await save({ ...layout, editor: stored });
      return stored;
    }
    const response = await gameFetch(apiPath(OPENTV_API_PREFIX + '/projects'), {
      method: 'POST', credentials: 'include',
      headers: { [OPENTV_WORKSPACE_HEADER]: workspaceId, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: chat.title.trim().slice(0, 256) || 'Canvas', kind: 'custom', aspectRatio: '16:9', creationSource: 'home' }),
    });
    if (!response.ok) throw new Error('Failed to create canvas project');
    const { project, canvas } = await response.json();
    const next = parseAgentCanvas({ ...layout, editor: { projectId: project?.id, canvasId: canvas?.id, workspaceId } });
    if (owner !== superAgentCacheOwner()) throw new Error('Account changed');
    // A failed chat update must never cause a second project to be provisioned.
    localCanvas(owner, chat.id, next);
    await save(next);
    return next.editor!;
  };
  const open = async () => navigator.locks ? navigator.locks.request('agent-canvas:' + key, create) : create();
  const request = open().finally(() => opening.delete(key));
  opening.set(key, request);
  return request;
}

export function editorMedia(chat: SuperAgentChat, layout: AgentCanvasLayout) {
  const graph = agentCanvasGraph(chat, layout);
  const references = new Map<string, SuperAgentResourceAttachment>();
  const keys = new Map<string, string>();
  const media: AgentCanvasMedia[] = [];
  for (const { id } of graph.nodes) {
    const item = graph.media.get(id)!;
    if (item.job) continue;
    const { resource, artifact } = item;
    const assetId = artifact?.assetId ?? (resource?.kind === 'asset' ? resource.id : undefined);
    const versionId = artifact?.versionId ?? resource?.versionId;
    const fileKey = artifact?.canvasGeneration ? JSON.stringify(['file', id, artifact.canvasGeneration.id])
      : JSON.stringify(['file', id]);
    const assetKey = assetId && workspaceMediaKey(assetId, versionId);
    // A render's job identity survives the library archive arriving later.
    const key = artifact?.kind === 'motion-export' ? fileKey : assetKey || fileKey;
    const alternateKey = assetKey ? (key === fileKey ? assetKey : fileKey) : undefined;
    keys.set(id, key);
    if (resource) references.set(key, resource);
    if (resource && alternateKey) references.set(alternateKey, resource);
    // Attachments resolve references to existing nodes, never create a result by themselves.
    if (!artifact) continue;
    const path = [
      resource?.kind === 'file' && resource.rootKey === 'upload' ? SUPER_AGENT_API + '/uploads/' + encodeURIComponent(resource.id) : undefined,
      artifact?.kind === 'motion-export' ? resolveMotionExportPlayUrl(artifact, true) : undefined,
      artifact?.url, artifact?.downloadUrl, resource?.previewUrl, artifact?.previewUrl,
    ].map(raw => raw ? fromPublic(raw) : undefined).find(isAgentMediaPath);
    const position = layout.positions.find(pos => pos.id === id);
    media.push({
      key, type: item.type, title: item.title, assetId, versionId,
      path,
      mimeType: canvasMimeType(artifact) ?? resource?.mimeType,
      audioKind: artifact.audioKind ?? (artifact.capabilityId === 'music' ? 'music'
        : artifact.capabilityId === 'sound-effects' ? 'sfx' : undefined),
      width: artifact?.width, height: artifact?.height, duration: artifact?.durationSec,
      position: position && { x: position.x, y: position.y },
      alternateKey,
      needsLibraryReference: !(assetId && versionId)
        && !(resource?.kind === 'file' && (resource.rootKey === 'upload' || resource.rootKey?.startsWith('game:'))),
      inputs: [],
    });
  }
  // Resolve after indexing all results, including out-of-order completions.
  const results = new Map(media.map(item => [item.key, item]));
  for (const edge of graph.edges) {
    const source = keys.get(edge.source);
    const target = results.get(keys.get(edge.target) ?? '');
    if (target && source) target.inputs.push(source);
  }
  // A result may have the same timestamp as its source, or reuse an earlier output path.
  const ordered: AgentCanvasMedia[] = [];
  const seen = new Set<string>();
  function visit(item: AgentCanvasMedia) {
    if (seen.has(item.key)) return;
    seen.add(item.key);
    for (const key of item.inputs) {
      const source = results.get(key);
      if (source) visit(source);
    }
    ordered.push(item);
  }
  media.forEach(visit);
  const keyForArtifact = (id: string) => keys.get(graph.byArtifact.get(id) ?? id);
  return { media: ordered, references, keyForArtifact, pending: [...graph.media.values()].some(item => item.job && item.job.state !== 'failed') };
}
