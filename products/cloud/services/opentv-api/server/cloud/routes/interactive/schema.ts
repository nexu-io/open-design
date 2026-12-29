// The services Docker context excludes server/interactive. Keep this wire
// format aligned with service.ts without importing the desktop ProjectStore.
import { z } from 'zod';

export const storyIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{3,80}$/);
const aspectRatio = z.enum(['16:9', '9:16']);
const id = z.string().min(1).max(256).refine(value => !['__proto__', 'constructor', 'prototype'].includes(value));
const text = z.string().optional();
const title = z.string().trim().min(1).max(256).optional();
const value = z.union([z.number(), z.boolean()]);
const target = z.string().nullable();
const condition = z.object({
  mode: z.enum(['all', 'any']),
  clauses: z.array(z.object({ variableId: id, op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte']), value })),
}).optional();
const effects = z.array(z.object({
  variableId: id, op: z.enum(['set', 'add', 'sub', 'toggle']), value: value.optional(),
})).optional();
export const mediaSchema = z.object({
  kind: z.enum(['storyboard', 'video', 'image', 'placeholder']),
  assetPath: text, url: text, posterPath: text, posterUrl: text, audioPath: text, audioUrl: text,
  sourceCanvasNodeId: text, sourceCanvasId: text, sourceShotId: text,
  durationMs: z.number().positive(), trimStartMs: z.number().nonnegative().optional(),
  trimEndMs: z.number().nonnegative().optional(), placeholderConfirmed: z.boolean().optional(),
});
const branchModeSchema = z.enum(['drama_buttons', 'character_walk', 'prop_drag', 'scene_hotspots']);
const branchInteractionSchema = z.object({
  mode: branchModeSchema,
  promptText: text,
  actor: z.object({
    name: z.string(),
    avatarStyle: z.enum(['umbrella_traveler', 'cyber_agent', 'palace_empress', 'custom']).optional(),
    accentColor: text,
    startX: z.number(),
    startY: z.number(),
    speedPctPerSec: z.number().positive().optional(),
  }).optional(),
  zones: z.array(z.object({
    choiceId: id,
    xPct: z.number(),
    yPct: z.number(),
    radiusPct: z.number().optional(),
    icon: z.enum(['door', 'person', 'key', 'cup', 'weapon', 'signal', 'flag']).optional(),
    hint: text,
  })).optional(),
  dropTarget: z.object({
    xPct: z.number(),
    yPct: z.number(),
    label: text,
  }).optional(),
  confirmDwellMs: z.number().nonnegative().optional(),
  allowButtonFallback: z.boolean().optional(),
}).optional();
const castMemberSchema = z.object({
  id, name: z.string(), description: text, referenceAssetPath: text, referenceUrl: text,
});
const productionSchema = z.object({
  stylePreset: text, stylePrompt: text, imageModel: text, videoModel: text,
  defaultDurationSec: z.number().positive().max(60).optional(), generateAudio: z.boolean().optional(),
}).optional();
const generationMetaSchema = z.object({
  stage: z.enum(['draft', 'storyboard', 'video']),
  lastModelId: text, lastProviderId: text, usedParentLastFrame: z.boolean().optional(),
  updatedAt: z.string(),
}).optional();
const nodeSchema = z.object({
  id, code: z.string(), title: z.string(), role: z.enum(['main', 'branch', 'converge', 'ending']),
  summary: text, visualPrompt: text, speaker: text, dialogue: text, characterIds: z.array(z.string()).optional(),
  subtitles: z.array(z.object({
    id, startMs: z.number(), endMs: z.number(), speaker: text, text: z.string(),
  })).optional(),
  position: z.object({ x: z.number(), y: z.number() }),
  media: mediaSchema.extend({ previousMedia: mediaSchema.optional() }),
  generation: generationMetaSchema,
  nextNodeId: target.optional(),
  choices: z.array(z.object({
    id, label: z.string(), targetNodeId: target, condition, effects, lockedHint: text,
    lockedMode: z.enum(['disabled', 'hidden']).optional(), feedbackText: text, hotkey: text,
  })),
  choiceTrigger: z.object({
    mode: z.enum(['at_end', 'at_time']), triggerAtMs: z.number().optional(),
    countdownMs: z.number().nonnegative().optional(), timeoutChoiceId: text,
    timeoutTargetNodeId: target.optional(), pauseOnPrompt: z.boolean().optional(),
  }).optional(),
  branchInteraction: branchInteractionSchema,
  events: z.array(z.object({
    id, kind: z.enum(['variable_adjust', 'condition_route', 'hotspot', 'qte']),
    triggerAtMs: z.number(), endAtMs: z.number().optional(), pauseClip: z.boolean().optional(), label: text, effects,
    branches: z.array(z.object({
      id, label: text, condition, targetNodeId: target, effects, isFallback: z.boolean().optional(),
    })).optional(),
    hotspot: z.object({
      xPct: z.number(), yPct: z.number(), widthPct: z.number(), heightPct: z.number(),
      label: z.string(), targetNodeId: target.optional(), effects, feedbackText: text,
    }).optional(),
    qte: z.object({
      prompt: z.string(), key: z.string(), requiredTaps: z.number().int().positive(), windowMs: z.number().positive(),
      successTargetNodeId: target, failTargetNodeId: target, successEffects: effects, failEffects: effects,
      maxRetries: z.number().int().nonnegative().optional(),
    }).optional(),
  })),
  ending: z.object({
    id, title: z.string(), kind: z.enum(['good', 'bad', 'true', 'hidden', 'neutral']), summary: text,
  }).optional(),
}).refine(node => new Set(node.choices.map(choice => choice.id)).size === node.choices.length, 'Duplicate choice ID.');
export const storySchema = z.object({
  schemaVersion: z.number(), storyVersion: z.number().int().positive(), id: storyIdSchema, projectId: z.string(),
  sourceCanvasId: text, title: z.string(), description: text, aspectRatio, defaultBranchMode: branchModeSchema.optional(),
  coverAssetPath: text, coverUrl: text,
  startNodeId: z.string(), variables: z.array(z.object({
    id, name: z.string(), type: z.enum(['number', 'boolean']), initialValue: value,
    min: z.number().optional(), max: z.number().optional(), showInHud: z.boolean().optional(),
    hudLabel: text, description: text,
  })), cast: z.array(castMemberSchema).optional(), production: productionSchema,
  nodes: z.array(nodeSchema), sourceKind: z.enum(['template', 'canvas', 'script', 'blank', 'import']).optional(),
  templateId: text, revision: text, createdAt: z.string(), updatedAt: z.string(),
}).refine(story => new Set(story.nodes.map(node => node.id)).size === story.nodes.length);
export const createSchema = z.object({
  mode: z.enum(['template', 'blank', 'script']), templateId: id.optional(), title,
  aspectRatio: aspectRatio.optional(), scriptText: z.string().trim().min(1).optional(), sourceCanvasId: id.optional(),
  renderVideos: z.boolean().optional(),
});
export const importSchema = z.object({ canvasId: id.optional(), title, aspectRatio: aspectRatio.optional() });
export const importManifestSchema = z.object({
  manifest: z.unknown(),
  title,
  previewDurationCapMs: z.number().int().positive().max(3_600_000).optional(),
});
export const renderVideosSchema = z.object({
  nodeIds: z.array(id).min(1).optional(),
  force: z.boolean().optional(),
});
export const generateNodeSchema = z.object({
  nodeId: id,
  target: z.enum(['image', 'video']),
  prompt: text,
  model: text,
  providerId: text,
  durationSec: z.number().positive().max(60).optional(),
  generateAudio: z.boolean().optional(),
  inheritParentLastFrame: z.boolean().optional(),
  parentNodeId: id.optional(),
  useCastReferences: z.boolean().optional(),
});
export const batchGenerateSchema = z.object({
  target: z.enum(['image', 'video']),
  nodeIds: z.array(id).min(1).optional(),
  onlyMissing: z.boolean().optional(),
  model: text,
  providerId: text,
  durationSec: z.number().positive().max(60).optional(),
  generateAudio: z.boolean().optional(),
  inheritParentLastFrame: z.boolean().optional(),
  useCastReferences: z.boolean().optional(),
});
export const canvasLinkSchema = z.object({
  nodeId: id,
  canvasId: id.optional(),
  nodeType: z.enum(['image', 'video']).optional(),
});
export const canvasSyncSchema = z.object({
  nodeId: id,
});
const maxStatesBudget = z.number().int().positive().max(100000).optional();
export const validationSchema = z.object({ strictMedia: z.boolean().optional(), maxStatesBudget });
export const simulationSchema = z.object({
  startNodeId: id.optional(), initialVariables: z.record(id, value).optional(),
  steps: z.array(z.object({
    type: z.enum(['choose', 'timeout', 'clip_end', 'hotspot_click', 'qte_result']),
    choiceId: text, eventId: text, success: z.boolean().optional(), atMs: z.number().optional(),
  })).optional(), enumerateAll: z.boolean().optional(), maxStatesBudget,
});
export const exportSchema = z.object({ format: z.enum(['html', 'zip']), allowPlaceholders: z.boolean().optional() });
