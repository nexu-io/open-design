import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { applyMediaSwap, autoLayoutStoryNodes } from '../../../../../../packages/opentv-shared/interactive-engine.ts';
import { createBlankStory } from '../../../../../../packages/opentv-shared/interactive-templates.ts';
import type { InteractiveStoryDocument as Story, StoryNode } from '../../../../../../packages/opentv-shared/interactive-types.ts';
import { STORY_STYLE_PRESETS } from '../../../../../../packages/opentv-shared/interactive-types.ts';
import type { canvasLinkSchema, importSchema } from './schema.ts';
import { name } from '../projects/common.ts';
import { fail } from './media.ts';

const source = z.object({
  id: name, type: z.string().optional(),
  data: z.object({
    nodeType: z.string().optional(), label: z.string().optional(), prompt: z.string().optional(),
    dialogueText: z.string().optional(), durationSec: z.number().positive().optional(),
    outputAssets: z.array(z.object({ id: name, kind: z.string() })).optional(),
  }),
});
type Source = z.infer<typeof source>;

export async function canvas(tx: PoolClient, ws: string, project: string, id?: string) {
  const { rows: [row] } = await tx.query(`SELECT canvas_id,graph,revision FROM tv_canvases
    WHERE workspace_id=$1 AND project_id=$2 AND ($3::text IS NULL OR canvas_id=$3)
    ORDER BY canvas_id LIMIT 1 FOR UPDATE`, [ws, project, id]);
  if (!row) fail(404, 'canvas_not_found');
  const nodes = z.array(source).parse(row.graph.nodes ?? []);
  return { id: String(row.canvas_id), revision: String(row.revision), nodes };
}

function media(source: Source, canvasId: string) {
  const output = source.data.outputAssets?.find(a => a.kind === 'video' || a.kind === 'image');
  return {
    sourceCanvasId: canvasId, sourceCanvasNodeId: source.id,
    kind: output?.kind === 'video' ? 'video' as const : output ? 'image' as const : 'placeholder' as const,
    assetPath: output?.id, durationMs: (source.data.durationSec ?? 8) * 1000,
  };
}

export async function importCanvas(tx: PoolClient, ws: string, projectId: string, options: z.infer<typeof importSchema>) {
  const from = await canvas(tx, ws, projectId, options.canvasId);
  const story = createBlankStory({ projectId, title: options.title, aspectRatio: options.aspectRatio, sourceCanvasId: from.id });
  const nodes = from.nodes.filter(n => ['script', 'video', 'image', 'editor', 'audio'].includes(n.type ?? n.data.nodeType ?? ''))
    .map((n, i, all): StoryNode => {
      const title = n.data.label || n.id;
      const nextNodeId = all[i + 1]?.id;
      return { id: n.id, title, code: String(i + 1), dialogue: n.data.dialogueText, visualPrompt: n.data.prompt,
        role: nextNodeId ? 'main' : 'ending', media: media(n, from.id), nextNodeId,
        ending: nextNodeId ? undefined : { id: n.id, title, kind: 'neutral' },
        choices: [], events: [], position: { x: 0, y: 0 } };
    });
  if (!nodes.length) fail(422, 'empty_canvas');
  story.startNodeId = nodes[0].id;
  story.nodes = autoLayoutStoryNodes(nodes, story.startNodeId);
  story.sourceKind = 'canvas';
  return story;
}

export function findNode(story: Story, id: string) {
  return story.nodes.find(n => n.id === id) ?? fail(404, 'node_not_found');
}

export function canvasNode(story: Story, node: StoryNode, type: 'video' | 'image' = 'video') {
  const style = STORY_STYLE_PRESETS.find(p => p.id === story.production?.stylePreset);
  const prompt = [story.production?.stylePrompt, style?.prompt, node.visualPrompt || node.summary || node.dialogue || node.title]
    .filter(Boolean).join('\n');
  return { id: randomUUID(), type, position: node.position, data: {
    label: node.title, resolution: '720p', prompt, dialogueText: node.dialogue,
    model: type === 'video' ? story.production?.videoModel : story.production?.imageModel,
    durationSec: Math.max(1, Math.round(node.media.durationMs / 1000)), aspectRatio: story.aspectRatio,
    generateAudio: story.production?.generateAudio,
  } };
}

export async function link(tx: PoolClient, ws: string, story: Story, options: z.infer<typeof canvasLinkSchema>) {
  const node = findNode(story, options.nodeId);
  const target = await canvas(tx, ws, story.projectId, options.canvasId ?? node.media.sourceCanvasId ?? story.sourceCanvasId);
  const existing = target.id === node.media.sourceCanvasId && target.nodes.find(n => n.id === node.media.sourceCanvasNodeId);
  const added = canvasNode(story, node, options.nodeType);
  if (!existing) {
    await tx.query(`UPDATE tv_canvases SET graph=jsonb_set(graph,'{nodes}',
      COALESCE(graph->'nodes','[]'::jsonb) || $4::jsonb)
      WHERE workspace_id=$1 AND project_id=$2 AND canvas_id=$3`, [ws, story.projectId, target.id, added]);
  }
  const canvasNodeId = existing ? existing.id : added.id;
  node.media.sourceCanvasId = target.id;
  node.media.sourceCanvasNodeId = canvasNodeId;
  story.sourceCanvasId ??= target.id;
  return { story, nodeId: node.id, canvasId: target.id, canvasNodeId, created: !existing };
}

export async function sync(tx: PoolClient, ws: string, story: Story, nodeId: string) {
  const node = findNode(story, nodeId);
  const { sourceCanvasId: canvasId, sourceCanvasNodeId: canvasNodeId } = node.media;
  if (!canvasId || !canvasNodeId) fail(400, 'unlinked_node');
  const from = await canvas(tx, ws, story.projectId, canvasId);
  const match = from.nodes.find(n => n.id === canvasNodeId);
  if (!match) fail(404, 'node_not_found');
  const output = media(match, canvasId);
  const binding = { nodeId, canvasNodeId, canvasId };
  if (!output.assetPath) return { story, ...binding, synced: false, reason: 'no_output_yet' };
  return { ...applyMediaSwap(story, nodeId, output), ...binding, synced: true, mediaKind: output.kind };
}
