import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { isSafeRelativeAssetPath } from '../../../../packages/opentv-shared/asset-urls.ts';
import { autoLayoutStoryNodes } from '../../../../packages/opentv-shared/interactive-engine.ts';
import { INTERACTIVE_SCHEMA_VERSION, type InteractiveStoryDocument, type StoryNode } from '../../../../packages/opentv-shared/interactive-types.ts';
import copy from './exporter-copy.json' with { type: 'json' };
import { storySchema } from './service.ts';

const identifier = z.string().min(1).max(256).refine(value => !['__proto__', 'constructor', 'prototype'].includes(value));
const binding = z.object({
  kind: z.string(), url: z.string().optional(), component: z.string().optional(),
  mediaIn: z.number().nonnegative().optional(), mediaOut: z.number().nonnegative().optional(),
  timing: z.object({ start: z.number(), end: z.number().optional() }).optional(),
  props: z.object({ text: z.string().optional() }).optional(), text: z.string().optional(),
});
const sourceNode = z.object({
  id: identifier, title: z.string().optional(), sheetKey: z.string().optional(), sheetPath: z.string().optional(),
  media: z.object({ url: z.string().optional() }).optional(),
});
const treeSchema = z.object({
  format: z.literal('kubeeIVTree'), schemaVersion: z.literal(1).optional(), version: z.literal(1).optional(),
  entryNodeId: identifier, title: z.string().optional(), synopsis: z.string().optional(),
  aspectRatio: z.enum(['16:9', '9:16']).optional(),
  nodes: z.union([z.record(identifier, sourceNode), z.array(sourceNode)]),
  edges: z.array(z.object({
    id: identifier.optional(), from: identifier, to: identifier, event: z.string().regex(/^(continue|choose\..+)$/),
    meta: z.object({ choiceLabel: z.string().optional() }).optional(),
  })),
  sheets: z.record(z.string(), z.object({
    duration: z.number().positive(), objectBindings: z.union([z.record(z.string(), binding), z.array(binding)]),
  })),
});

function invalid(message: string): never {
  throw Object.assign(new Error(message), { status: 400 });
}

function webUrl(value?: string) {
  if (!value || !/^https:\/\//i.test(value) || !URL.canParse(value)) return;
  const url = new URL(value);
  if (!url.username && !url.password) return value;
}

function localCover(value?: string) {
  if (value && !isSafeRelativeAssetPath(value)) invalid('Invalid cover path.');
  return value;
}

export function importExternalStoryManifest(opts: {
  projectId: string; rawManifest: unknown; titleOverride?: string; coverAssetPath?: string;
  localCoverMap?: Record<string, string>; previewDurationCapMs?: number;
}): InteractiveStoryDocument {
  let raw = opts.rawManifest;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw.trim()); } catch { invalid('Invalid story JSON.'); }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid('Expected a story manifest.');
  const now = new Date().toISOString();
  const identity = {
    id: `story-${randomUUID()}`, projectId: opts.projectId, sourceKind: 'import' as const,
    createdAt: now, updatedAt: now, revision: undefined,
  };
  const title = opts.titleOverride?.trim();
  const cover = localCover(opts.coverAssetPath);
  if (!('format' in raw)) {
    const parsed = storySchema.safeParse({ ...raw, ...identity, sourceKind: undefined });
    if (!parsed.success || parsed.data.schemaVersion !== INTERACTIVE_SCHEMA_VERSION
      || !parsed.data.nodes.some(node => node.id === parsed.data.startNodeId)) invalid('Invalid OpenTV story.');
    return {
      ...parsed.data, ...identity, title: title || parsed.data.title,
      coverAssetPath: cover ?? parsed.data.coverAssetPath, coverUrl: cover ? undefined : parsed.data.coverUrl,
    };
  }
  const parsed = treeSchema.safeParse(raw);
  if (!parsed.success) invalid('Invalid or unsupported kubeeIVTree manifest.');
  const tree = parsed.data;
  const cap = opts.previewDurationCapMs;
  if (cap !== undefined && (!Number.isSafeInteger(cap) || cap <= 0)) invalid('Invalid preview duration.');
  const nodes = Object.values(tree.nodes).map((source, index): StoryNode => {
    const { id, sheetPath, sheetKey } = source;
    const key = sheetKey || sheetPath?.split('/').at(-1)?.replace(/\.json$/, '') || id;
    const sheet = tree.sheets[key] ?? tree.sheets[sheetPath ?? id] ?? tree.sheets[id];
    if (!sheet?.objectBindings) invalid(`Missing sheet for ${id}.`);
    const bindings = Object.values(sheet.objectBindings);
    const video = bindings.find(item => item.kind === 'video' && webUrl(item.url));
    if (!video) invalid(`Missing HTTP(S) video for ${id}.`);
    const fullMs = Math.round(sheet.duration * 1000);
    if (!Number.isSafeInteger(fullMs) || fullMs < 1) invalid(`Invalid duration for ${id}.`);
    const durationMs = Math.min(fullMs, cap ?? fullMs);
    const at = (seconds: number) => Math.max(0, Math.min(durationMs, Math.round(seconds * durationMs / sheet.duration)));
    const trim = (seconds?: number) => seconds === undefined ? undefined : Math.round(seconds * 1000);
    const poster = source.media?.url;
    const covers = opts.localCoverMap;
    const posterPath = localCover(covers && (poster && Object.hasOwn(covers, poster) ? covers[poster]
      : Object.hasOwn(covers, id) ? covers[id] : undefined));
    const subtitles = bindings.flatMap((item, number) => {
      const text = item.props?.text || item.text;
      if (item.kind !== 'subtitle' || !text || !item.timing) return [];
      const startMs = at(item.timing.start);
      const endMs = at(item.timing.end ?? sheet.duration);
      return startMs < endMs ? [{ id: `line-${number}`, text, startMs, endMs }] : [];
    }).sort((left, right) => left.startMs - right.startMs);
    const prompt = bindings.find(item => item.kind === 'qte' && item.component === 'choice' && item.timing);
    const triggerAtMs = at(prompt?.timing?.start ?? sheet.duration);
    return {
      id, title: source.title || id, code: String(index + 1).padStart(2, '0'), role: 'main',
      position: { x: 0, y: 0 }, subtitles, choices: [], events: [],
      media: {
        kind: 'video', url: video.url, posterPath, posterUrl: posterPath ? undefined : webUrl(poster),
        durationMs, trimStartMs: trim(video.mediaIn), trimEndMs: trim(video.mediaOut),
      },
      choiceTrigger: triggerAtMs < durationMs ? { mode: 'at_time', triggerAtMs, pauseOnPrompt: false } : { mode: 'at_end' },
    };
  });
  const byId = new Map(nodes.map(node => [node.id, node]));
  const entry = byId.get(tree.entryNodeId);
  if (!entry || byId.size !== nodes.length) invalid('Missing entry or duplicate story node.');
  for (const edge of tree.edges) {
    const node = byId.get(edge.from);
    const target = byId.get(edge.to);
    if (!node || !target) invalid('Unknown edge endpoint.');
    if (edge.event === 'continue') {
      if (node.nextNodeId) invalid('Duplicate continuation.');
      node.nextNodeId = edge.to;
    } else {
      const number = node.choices.length + 1;
      const baseId = edge.id ?? edge.event;
      const used = new Set(node.choices.map(choice => choice.id));
      let choiceId = baseId;
      let suffix = 2;
      while (used.has(choiceId)) {
        choiceId = `${baseId}-${suffix++}`;
      }
      node.choices.push({
        id: choiceId, label: edge.meta?.choiceLabel || target.title,
        targetNodeId: target.id, hotkey: number <= 4 ? String(number) : undefined,
      });
      target.role = 'branch';
    }
  }
  for (const node of nodes) {
    if (node.choices.length) continue;
    delete node.choiceTrigger;
    if (node.nextNodeId) continue;
    node.role = 'ending';
    node.ending = { id: node.id, title: node.title, kind: node.title.includes(copy.goodEndingMarker) ? 'good' : 'bad' };
  }
  return {
    ...identity, schemaVersion: INTERACTIVE_SCHEMA_VERSION, storyVersion: 1,
    title: title || tree.title || entry.title, description: tree.synopsis, aspectRatio: tree.aspectRatio ?? '16:9',
    coverAssetPath: cover ?? entry.media.posterPath, coverUrl: cover ? undefined : entry.media.posterUrl,
    startNodeId: entry.id, variables: [], nodes: autoLayoutStoryNodes(nodes, entry.id), defaultBranchMode: 'drama_buttons',
  };
}
