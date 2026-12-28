import { assessPortraitInput, portraitModelPolicy } from '../../../../packages/opentv-shared/portrait-policy.ts';
import type { CanvasDocument, CanvasNode, ModelDescriptor } from '../../../../packages/opentv-shared/types.ts';

function portraitContract(model: ModelDescriptor) {
  const portraitPolicy = portraitModelPolicy(model);
  return portraitPolicy ? { portraitPolicy } : {};
}

/** Advisory only. Never persist a read-time assessment as proof of provider approval. */
export function portraitChecks(canvas: CanvasDocument, nodeId?: string) {
  const checks = canvas.nodes.flatMap(node => {
    if (node.type !== 'video' || (nodeId && nodeId !== node.id)) return [];
    const check = assessPortraitInput(canvas, node);
    return check ? [{ nodeId: node.id, ...check }] : [];
  });
  return checks.length ? { portraitChecks: checks } : {};
}

export function summarizeNode(node: CanvasNode): Record<string, unknown> {
  return {
    id: node.id,
    type: node.type,
    label: node.data.label,
    status: node.data.status,
    model: node.data.model,
    providerId: node.data.providerId,
    mode: node.data.mode,
    prompt: node.data.prompt?.slice(0, 240),
    outputCount: node.data.outputAssets?.length ?? 0,
    outputs: node.data.outputAssets?.map((a) => ({
      id: a.id, relativePath: a.relativePath, kind: a.kind,
      ...(a.imageOrigin ? { imageOrigin: a.imageOrigin, createdAt: a.createdAt } : {}),
    })),
  };
}

export function nativeModelSummary(m: ModelDescriptor) {
  return {
    id: m.id,
    displayName: m.displayName,
    modality: m.modality,
    providerId: m.providerId,
    available: true,
    costTier: m.costTier,
    priceLabel: m.priceLabel,
    categories: m.categories,
    ...(m.modality === 'video' || m.modality === 'image' ? {
      supportedModes: m.supportedModes,
      maxInputImages: m.capabilities?.maxInputImages,
      supportsReferenceImages: m.supportsReferenceImages,
    } : {}),
    ...(m.modality === 'video' ? {
      durations: m.capabilities?.durations,
      supportsAudioOutput: m.supportsAudioOutput,
      supportsFirstLastFrame: m.supportsFirstLastFrame,
      ...portraitContract(m),
    } : {}),
    ...(m.capabilities?.voices?.length || m.capabilities?.defaultVoice || m.capabilities?.voiceRequired ? { capabilities: m.capabilities } : {}),
  };
}
