import { DRAMA_AD_MODEL_PRESETS, workflowAppsApiPath } from '../../../shared/workflow-apps';
import type { DramaQuoteSpec } from './useDramaQuotes';

type Specs = readonly (DramaQuoteSpec | undefined)[];

// Keep page interactions synchronous and independent of bootstrap prices. Only
// requests present in this render can be priced, including repeated clips.
export const flashModel = 'doubao-seedance-2-6-flash-261215';
export const rates = new Map([
  ['seedream-5.0-flash', 0.04],
  ['ordinary', 0.04],
  ['single', 0.06],
  ['doubao-seedance-2-6-261215', 0.07],
  ['doubao-seedance-2-5-flash-261115', 0.05],
  ['magi-2', 0.11],
]);

export function useDramaQuotes(specs: Specs) {
  const keys = new Set(specs.map(spec => JSON.stringify(spec)));
  const price = (spec: DramaQuoteSpec | undefined) =>
    spec && keys.has(JSON.stringify(spec)) ? rates.get(spec.model) : undefined;
  const total = (items: Specs) => {
    let sum = 0;
    for (const item of items) {
      const usd = price(item);
      if (usd === undefined) return;
      sum += usd;
    }
    return Number(sum.toFixed(8));
  };
  return { loading: false, current: () => true, price, total };
}

export function withQuotes(url: string) { return videoCatalog(url, true); }

export function videoCatalog(url: string, includePhotoModel = false) {
  const base = { provider: 'opendesign', modality: 'video', mode: 'text-to-video', source: 'live', maxInputImages: 4 };
  if (url.includes('/models/status') || url.includes('/models/capabilities')) {
    return Response.json({
      providers: [{ id: 'opendesign', available: true, enabled: true, configured: true, credentialSource: 'environment', mediaEntitlement: 'included', plan: 'pro' }],
      agents: [], routes: {}, capabilities: [],
    });
  }
  if (url.includes('/models/catalog') || /\/models(?:\?|$)/.test(url)) {
    return Response.json({ mode: 'opendesign', models: [
      ...(includePhotoModel ? [{
        ...base, id: 'opendesign:seedream-5.0-flash', modelId: 'seedream-5.0-flash', label: 'Seedream',
        modality: 'image', mode: 'text-to-image', supportsImageReference: true,
      }] : []),
      { ...base, id: 'opendesign:magi-2', modelId: 'magi-2', label: 'Magi 2', nativeOptions: { durations: [4, 5] } },
      { ...base, id: 'opendesign:doubao-seedance-2-6-261215', modelId: 'doubao-seedance-2-6-261215', label: 'Seedance 2.6', nativeOptions: { durations: [4, 5, 6, 7, 8, 9, 10] } },
      { ...base, id: 'opendesign:frame', modelId: 'frame', label: 'Frame only', nativeOptions: { image_roles: ['first_frame'] } },
      { ...base, id: 'opendesign:single', modelId: 'single', label: 'One reference', maxInputImages: 1, nativeOptions: { image_roles: ['reference'] } },
      { ...base, id: 'opendesign:flash', modelId: 'doubao-seedance-2-5-flash-261115', label: 'Adaptive Flash', nativeOptions: { ratios: ['9:16', 'adaptive'], image_roles: ['reference'] } },
    ] });
  }
}

export function flashCatalog(url: string, hasPreset: boolean) {
  if (url === workflowAppsApiPath('/drama-ad/bootstrap')) {
    const otherRates = DRAMA_AD_MODEL_PRESETS.filter(preset => preset.modelId !== flashModel);
    const rate = { ...otherRates[0], id: 'workspace-flash', modelId: flashModel, shotUsd: 0.42 };
    return Response.json({ bootstrap: {
      userId: 'user-1', workspaceId: 'ws-1', modelPresets: hasPreset ? [...otherRates, rate] : otherRates,
    } });
  }
  if (url.includes('/models/catalog') || /\/models(?:\?|$)/.test(url)) {
    return Response.json({ mode: 'opendesign', models: [
      { id: 'opendesign:seedream-5.0-flash', provider: 'opendesign', modelId: 'seedream-5.0-flash',
        label: 'Seedream 5.0 Flash', modality: 'image', source: 'live', mode: 'text-to-image' },
      { id: 'opendesign:' + flashModel, provider: 'opendesign', modelId: flashModel, label: 'Seedance 2.6 Flash',
        modality: 'video', source: 'live', mode: 'text-to-video', nativeOptions: { durations: [9], image_roles: ['reference'] } },
    ] });
  }
  return videoCatalog(url);
}
