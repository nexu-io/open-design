import type { CanvasNodeData, ModelDescriptor, NodeType } from './types.ts';

export function atlasUpscalerId(type: NodeType, data: Pick<CanvasNodeData, 'model' | 'providerId' | 'mode'>) {
  if (type !== 'image' && type !== 'video') return;
  if (data.providerId && data.providerId !== 'atlascloud') return;
  const canonical = `atlascloud/${type}-upscaler`;
  const id = data.model?.trim();
  if (id) return [canonical, `upscale-${type}`, `${type}-upscaler`].includes(id.toLowerCase()) ? canonical : undefined;
  if (['upscale', `${type}-upscale`, `${type}_upscale`].includes(data.mode?.trim().toLowerCase() ?? '')) return canonical;
}

export function atlasUpscaler(model?: ModelDescriptor) {
  return model?.providerKind === 'atlascloud' &&
    (model.id === 'atlascloud/image-upscaler' || model.id === 'atlascloud/video-upscaler') ? model : undefined;
}
