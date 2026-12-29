import {
  canonicalizeVideoMode, getFrameReferenceConflictModel,
  openDesignModelSupportsRequest, pickPreferredOpenDesignModel,
} from '../../../../packages/opentv-shared/model-capabilities.ts';
import { isPortraitRestricted, preservesVideoSettings } from '../../../../packages/opentv-shared/portrait-policy.ts';
import type { ModelDescriptor } from '../../../../packages/opentv-shared/types.ts';
import type { NodeModelBindingInput } from './store.ts';

// Planning only: never change a priced run, a pinned choice or a provider.
// For an unknown future visual input, prefer an equally capable default without
// the known portrait restriction. We cannot infer a person's presence from the prompt.
export function graphVideoDefault(
  input: NodeModelBindingInput, models: ModelDescriptor[], preferred: ModelDescriptor, userDefaultId?: string,
): ModelDescriptor {
  if (input.nodeType !== 'video' || input.model?.trim() || preferred.id === userDefaultId) return preferred;
  // Legacy callers omit the image count. Only a known count (including zero) allows replanning.
  if (input.imageInputCount === undefined || !isPortraitRestricted(preferred)) return preferred;
  const mode = canonicalizeVideoMode(input.mode) ?? (input.hasLastFrame ? 'first-last-frame'
    : input.hasFirstFrame ? 'image-to-video' : input.hasReferenceImages ? 'reference-to-video' : undefined);
  if (mode !== 'image-to-video' && mode !== 'first-last-frame' && mode !== 'reference-to-video') return preferred;
  if (input.hasVideoInput || (input.hasLastFrame && mode !== 'first-last-frame')) return preferred;
  const imageCount = Math.max(input.imageInputCount, mode === 'first-last-frame' ? 2 : 1);
  const alternatives = models.filter(model => {
    if (!preservesVideoSettings(model, preferred, { ...input, mode }, imageCount) ||
        !openDesignModelSupportsRequest(model, 'video', { mode })) return false;
    if (input.hasReferenceImages && (input.hasFirstFrame || input.hasLastFrame) &&
        getFrameReferenceConflictModel(model.id, model)) return false;
    return true;
  });
  return pickPreferredOpenDesignModel('video', alternatives, { mode }) ?? preferred;
}
