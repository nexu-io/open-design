import { computeNonOverlappingPosition, computeQuickSpawnPosition } from '../../../packages/opentv-shared/canvas-graph';
import type { CanvasEdge, CanvasNode } from '../../../packages/opentv-shared/types';
import type { AgentCanvasLayout } from '../../../shared/agent-canvas';
import { assetMediaUrl } from '../../../shared/asset-library';
import type { SuperAgentArtifact, SuperAgentChat, SuperAgentLiveMediaJob, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { canvasMediaType } from './artifactContentType';
import { canvasExportMap, mediaArtifactAttachment } from './assetPresentation';

export type CanvasMedia = {
  id: string;
  type: 'image' | 'video' | 'audio';
  title: string;
  artifact?: SuperAgentArtifact;
  resource?: SuperAgentResourceAttachment;
  job?: SuperAgentLiveMediaJob;
  createdAt: number;
};

function fileReference(a: SuperAgentArtifact): SuperAgentResourceAttachment | undefined {
  if (!a.filePath) return;
  return { kind: 'file', id: a.id, title: a.title, artifactId: a.id, filePath: a.filePath,
    rootKey: a.rootKey, mimeType: a.mimeType, previewUrl: a.previewUrl || a.url };
}

export function agentCanvasGraph(chat: SuperAgentChat, layout: AgentCanvasLayout) {
  const media = new Map<string, CanvasMedia>();
  const byAsset = new Map<string, string>();
  const byArtifact = new Map<string, string>();
  const jobs = chat.turnActivity?.liveMediaJobs ?? [];
  const assetKey = (id: string, version?: string) => JSON.stringify([id, version]);
  const exports = canvasExportMap(chat.artifacts);
  for (const original of chat.artifacts) {
    const a = exports.get(original.id) ?? original;
    const type = canvasMediaType(a);
    if (!type) continue;
    if (a.kind === 'motion-export' && a.exportAvailable === false && !a.versionId) continue;
    const key = a.assetId && assetKey(a.assetId, a.versionId);
    const id = (key && byAsset.get(key)) || a.id;
    byArtifact.set(original.id, id);
    byArtifact.set(a.id, id);
    if (key) byAsset.set(key, id);
    const resource: SuperAgentResourceAttachment | undefined = a.kind === 'motion-export' && a.assetId && a.versionId
      ? { kind: 'asset', id: a.assetId, versionId: a.versionId, modality: type, title: a.title,
          previewUrl: assetMediaUrl(a.assetId, a.versionId) }
      : mediaArtifactAttachment(a) ?? fileReference(a);
    media.set(id, { id, type, title: a.title, artifact: a, createdAt: a.createdAt,
      resource });
  }

  // Bind a result to the references in its own turn, never to whatever happens to be selected now.
  const turns: { time: number; text: string; sources: string[] }[] = [];
  const knownSources = new Map<string, string[]>();
  for (const message of chat.messages) {
    if (message.role === 'user') {
      const sources: string[] = [];
      for (const ref of message.attachments ?? []) {
        if (ref.kind !== 'asset' && ref.kind !== 'file') continue;
        const asset = ref.kind === 'asset' ? assetKey(ref.id, ref.versionId) : undefined;
        const existing = (ref.artifactId && byArtifact.get(ref.artifactId)) || (asset && byAsset.get(asset));
        if (existing) {
          sources.push(existing);
          continue;
        }
        const type = ref.modality ?? ref.mimeType?.split('/')[0];
        if (type !== 'image' && type !== 'video' && type !== 'audio') continue;
        const id = 'input:' + ref.kind + ':' + encodeURIComponent(ref.id) + ':' + encodeURIComponent(ref.versionId ?? '');
        if (!media.has(id)) media.set(id, { id, type, title: ref.title, resource: ref, createdAt: message.createdAt });
        sources.push(id);
      }
      turns.push({ time: message.createdAt, text: message.text, sources });
    } else if (turns.length) {
      for (const id of [message.toolEvent?.artifactId, ...(message.artifactIds ?? [])]) {
        const target = id && (byArtifact.get(id) ?? id);
        if (target && !knownSources.has(target)) knownSources.set(target, turns[turns.length - 1].sources);
      }
    }
  }
  for (const job of jobs) {
    if (job.modality === '3d' || job.superseded || job.state === 'completed'
      || (job.artifactId && byArtifact.has(job.artifactId))
      || (job.assetId && byAsset.has(assetKey(job.assetId, job.versionId)))
      || chat.artifacts.some(a => a.jobId === job.id)) continue;
    const id = job.artifactId || 'job:' + job.id;
    media.set(id, { id, type: job.modality, job, title: job.title, createdAt: job.startedAt });
  }

  const nodes: CanvasNode[] = [];
  const edges = new Map<string, CanvasEdge>();
  const connect = (source: string, target: string, manual: boolean) => {
    if (source === target || !media.has(source) || !media.has(target)) return;
    const id = encodeURIComponent(JSON.stringify([source, target]));
    if (!edges.has(id)) edges.set(id, { id, source, target, animated: manual });
  };
  const positions = new Map(layout.positions.map(({ id, x, y }) => [id, { x, y }]));
  const sorted = [...media.values()].sort((a, b) => a.createdAt - b.createdAt);
  for (const item of sorted) {
    const { id, type, job, artifact } = item;
    const turn = turns.findLast(t => t.time <= item.createdAt);
    const generation = artifact?.canvasGeneration;
    let sources = generation?.sourceIds.length
      ? generation.sourceIds.map(source => byArtifact.get(source) ?? source)
      : artifact || job ? knownSources.get(id) ?? turn?.sources ?? [] : [];
    // Older chats did not record tool inputs. Only infer a direct animation
    // follow-up if the preceding turn produced a single unambiguous image.
    if (artifact && !generation && type === 'video' && !sources.length && turn
      && /(?:这|它).{0,16}动起来|图生视频|animate (?:this|it)\b/i.test(turn.text)) {
      const previous = turns[turns.indexOf(turn) - 1];
      const images = previous && sorted.filter(m => m.artifact && m.type === 'image'
        && m.createdAt >= previous.time && m.createdAt < turn.time);
      if (images?.length === 1) sources = [images[0].id];
    }
    for (const source of sources) connect(source, id, false);
    const anchor = nodes.find(node => sources.includes(node.id));
    const preferred = { x: 64 + (nodes.length % 3) * 442, y: 60 + Math.floor(nodes.length / 3) * 352 };
    const position = positions.get(id) ?? (anchor
      ? computeQuickSpawnPosition(nodes, anchor, 'downstream', type)
      : computeNonOverlappingPosition(nodes, preferred, type));
    nodes.push({
      id, type, position, width: 364, height: type === 'audio' ? 148 : 266,
      data: { label: item.title, nodeType: type, status: job?.state === 'failed' ? 'error' : job ? 'running' : 'completed' },
    });
  }
  for (const edge of layout.edges) connect(edge.source, edge.target, true);
  return { media, nodes, byArtifact, edges: [...edges.values()] };
}
