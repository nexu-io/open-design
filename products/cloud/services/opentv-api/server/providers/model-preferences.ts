import { DEFAULT_MODEL_BY_MODALITY } from '../../../../packages/opentv-shared/model-defaults.ts';
import type { ModelModality, UserSettingsConfig } from '../../../../packages/opentv-shared/types.ts';

type Defaults = NonNullable<UserSettingsConfig['defaultModels']>;
const modalities = Object.keys(DEFAULT_MODEL_BY_MODALITY) as ModelModality[];

export function effectiveModelDefaults(saved?: Defaults, patch?: Defaults): Defaults {
  const result = { ...DEFAULT_MODEL_BY_MODALITY };
  for (const key of modalities) result[key] = patch?.[key] ?? saved?.[key] ?? result[key];
  return result;
}

// Older settings writes materialized every fallback, even for unrelated changes.
// Never infer a billing preference from a legacy value identical to a preset.
export function configuredModelDefaults(saved?: Defaults, explicit?: Defaults): Defaults {
  const result: Defaults = {};
  for (const key of modalities) {
    const id = saved?.[key];
    if (id && (id !== DEFAULT_MODEL_BY_MODALITY[key] || explicit?.[key] === id)) result[key] = id;
  }
  return result;
}

// Current pickers send only the selected modality. Older clients echoed all four.
export function recordModelChoices(saved: Defaults | undefined, explicit: Defaults | undefined, patch: Defaults) {
  const choices = configuredModelDefaults(saved, explicit);
  const single = modalities.filter(key => patch[key] != null).length === 1;
  for (const key of modalities) {
    const id = patch[key];
    if (id && (single || id !== (saved?.[key] ?? DEFAULT_MODEL_BY_MODALITY[key]))) choices[key] = id;
  }
  return choices;
}
