import { CURATED_MODELS } from '../../../../../packages/opentv-shared/model-presets.ts';

declare const __OPENTV_MOUNTED__: boolean;

// A mounted store starts empty until the shell supplies its catalog. Keep
// standalone presets in the lazy views that use them for pricing and usage.
export const initialModels = typeof __OPENTV_MOUNTED__ !== 'undefined' && __OPENTV_MOUNTED__ ? [] : CURATED_MODELS;
