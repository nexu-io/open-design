import type { Model } from '../../../shared/gateway';
import { generationOptions } from '../../../shared/generation-options';
import type { AssetDraft } from './AssetComposer';

// Capture explicit overrides at the editor boundary. Submission also fills in
// defaults (e.g. video duration and speech voice), which aren't user edits.
export function chosenParameterKeys(values: Record<string, unknown>, model: Model, defaults?: Record<string, unknown>) {
  const fields = (model.generationOptions ?? generationOptions(model))?.fields;
  return Object.keys(values).filter(key => {
    const fallback = defaults?.[key] ?? model.defaults?.[key] ?? fields?.find(field => field.key === key)?.default;
    return values[key] !== fallback;
  });
}

export function withCapabilityChoice(draft: AssetDraft, key: string, value: string, field?: 'relight' | 'videoChoices'): AssetDraft {
  return {
    ...draft,
    ...(field && { [field]: { ...draft[field], [key]: value } }),
    capabilityOptions: { ...draft.capabilityOptions, [key]: value },
  };
}
