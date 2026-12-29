import { NodeValidationError } from '../../../../packages/opentv-shared/node-validation.ts';
import type { CanvasNode } from '../../../../packages/opentv-shared/types.ts';
import type { ExecutionOptions } from './execution-guard.ts';

// Use the same provider for preflight and generation without mutating the stored node.
function hasPriorAtlasCloudTake(node: CanvasNode): boolean {
  if (node.data.providerId !== 'atlascloud') return false;
  if (node.data.model?.trim().startsWith('opendesign:')) return false;
  return Boolean(node.data.takeHistory?.some((take) => take.providerId === 'atlascloud'));
}

export function bindExecutionProvider(node: CanvasNode, options: ExecutionOptions) {
  const type = node.type;
  const isMedia = type === 'image' || type === 'video' || type === 'audio';
  let required = isMedia
    ? options.requiredProviderIds?.[type] ?? options.requiredProviderId
    : undefined;
  // Preserve explicit AtlasCloud BYOK billing boundary when a node already ran on AtlasCloud
  // so clearing the BYOK key blocks instead of silently switching to platform OpenDesign credits.
  if (!required && isMedia && hasPriorAtlasCloudTake(node)) {
    required = 'atlascloud';
  }
  const requiredProviderId = required === 'opendesign' ? 'opendesign-account' : required;
  if (requiredProviderId !== undefined && !requiredProviderId.trim()) {
    throw new NodeValidationError('An explicit provider ID cannot be empty.');
  }
  return {
    node: requiredProviderId ? { ...node, data: { ...node.data, providerId: requiredProviderId } } : node,
    requiredProviderId,
  };
}
