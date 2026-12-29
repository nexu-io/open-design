import { getAllowedDurations, getAllowedResolutions, isModelAvailable } from './model-capabilities.ts';
import { findCuratedModel } from './model-presets.ts';
import { validateCanvasNodeInputs } from './node-validation.ts';
import type { CanvasDocument, CanvasNode, ModelDescriptor } from './types.ts';

export interface RunChoice {
  model?: string;
  mode?: string;
  durationSec?: number;
  resolution?: string;
}
export interface RunRow {
  id: string;
  label: string;
  state: 'reuse' | 'run' | 'blocked';
  reason?: 'spec' | 'reference';
  current?: string;
  choices: RunChoice[];
}
export interface RunReview {
  signature: string;
  rows: RunRow[];
}
export interface RunConfirmation {
  signature: string;
  // The client can only choose indices from the server's current list.
  selections: Record<string, number>;
}

export function reviewModel(node: CanvasNode, models: readonly ModelDescriptor[]) {
  const id = node.data.model;
  if (!id) return;
  const preset = findCuratedModel(id);
  const matches = (m: ModelDescriptor) => m.modality === node.type &&
    (!node.data.providerId || node.data.providerId === m.providerId);
  return models.find(m => matches(m) && (m.id === id || m.aliases?.includes(id))) ??
    (preset && matches(preset) ? preset : undefined);
}

export function videoChoices(data: CanvasNode['data'], model?: ModelDescriptor): RunChoice[] {
  const caps = model?.capabilities;
  if (!caps || data.mode === 'upscale') return [];
  const { durationSec, resolution } = data;
  const durations = caps.durations?.length ? getAllowedDurations(model) : [];
  const resolutions = caps.resolutions?.length ? getAllowedResolutions('video', model) : [];
  const badTime = durationSec !== undefined && durations.length > 0 && !durations.includes(durationSec);
  const badSize = resolution && resolutions.length && !resolutions.some(r => r.toLowerCase() === resolution.toLowerCase());
  if (!badTime && !badSize) return [];
  return (badTime ? durations : [durationSec]).flatMap(time =>
    (badSize ? resolutions : [resolution]).map(size => ({
      ...(time !== undefined ? { durationSec: time } : {}),
      ...(size ? { resolution: size } : {}),
    })));
}

export function reviewRow(canvas: CanvasDocument, node: CanvasNode, models: readonly ModelDescriptor[], targets: Set<string>): RunRow {
  const row: RunRow = { id: node.id, label: node.data.label || (typeof node.data.title === 'string' && node.data.title) || node.id, state: 'run', choices: [] };
  const model = reviewModel(node, models);
  // A single account video already has a confirmation for its resolved gateway defaults.
  const singleAccountVideo = targets.size === 1 && model?.providerKind === 'opendesign-account';
  const choices = node.type === 'video' && !singleAccountVideo ? videoChoices(node.data, model) : [];
  if (choices.length) {
    const { durationSec, resolution } = node.data;
    const current = [durationSec === undefined ? '' : durationSec + 's', resolution].filter(Boolean).join(' · ');
    return { ...row, state: 'blocked', reason: 'spec', current, choices };
  }
  if (node.type === 'image' && validateCanvasNodeInputs(canvas, node, {
    models, plannedUpstreamNodeIds: targets,
  })?.code === 'image_reference_model_conflict') {
    const provider = node.data.providerId || model?.providerId;
    const editors = models.filter(m => m.modality === 'image' && m.providerId === provider &&
      isModelAvailable(m) && m.supportedModes?.includes('image-to-image'));
    return { ...row, state: 'blocked', reason: 'reference', current: node.data.model,
      choices: editors.map(m => ({ model: m.id, mode: 'image-to-image' })) };
  }
  return row;
}
