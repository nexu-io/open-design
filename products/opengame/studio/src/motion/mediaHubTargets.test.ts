import { describe, expect, it } from 'vitest';
import type { Model, ProviderState } from '../../../shared/gateway';
import {
  findMediaShowcaseHubTarget,
  mediaShowcaseHubsForModality,
  resolveStudioModelForHub,
} from './mediaHubTargets';

function model(overrides: Partial<Model>): Model {
  return {
    id: 'account:test',
    provider: 'account',
    modelId: 'test',
    label: 'Test',
    modality: 'image',
    mode: 'text-to-image',
    source: 'catalog',
    ...overrides,
  };
}

describe('mediaHubTargets', () => {
  it('resolves explore image and video showcase hubs to their generator modalities', () => {
    expect(findMediaShowcaseHubTarget('nano-banana-3')).toMatchObject({ modality: 'image', sceneId: 'text-to-image' });
    expect(findMediaShowcaseHubTarget('gpt-image-2-6')).toMatchObject({ modality: 'image', sceneId: 'text-to-image' });
    expect(findMediaShowcaseHubTarget('happywan')).toMatchObject({ modality: 'video', sceneId: 'text-to-video' });
    expect(findMediaShowcaseHubTarget('seedance-2-5')).toMatchObject({ modality: 'video', sceneId: 'text-to-video' });
    expect(findMediaShowcaseHubTarget('gemini-4')).toMatchObject({ modality: 'video', sceneId: 'text-to-video' });
    expect(findMediaShowcaseHubTarget('seedance-2-6')).toMatchObject({ modality: 'video', sceneId: 'text-to-video' });
    expect(findMediaShowcaseHubTarget('fable-5-2')).toBeUndefined();
    expect(mediaShowcaseHubsForModality('image').map(item => item.id)).toEqual(['nano-banana-3', 'gpt-image-2-6']);
    expect(mediaShowcaseHubsForModality('video').map(item => item.id)).toEqual(['happywan', 'seedance-2-5', 'gemini-4', 'seedance-2-6']);
  });

  it('prefers runnable primary matches over unconfigured or family fallbacks', () => {
    const gptFlare = model({ id: 'account:gpt-image-2.6-flare', modelId: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare' });
    const nanoBanana2 = model({ id: 'atlascloud:google/nano-banana-2/text-to-image', provider: 'atlascloud', modelId: 'google/nano-banana-2/text-to-image', label: 'Nano Banana 2' });
    const nanoBanana3 = model({ id: 'opendesign:nano-banana-3', provider: 'opendesign', modelId: 'nano-banana-3', label: 'Nano Banana 3' });
    const seedance = model({ id: 'account:doubao-seedance-2-5-260628', modelId: 'doubao-seedance-2-5-260628', label: 'Seedance 2.5', modality: 'video', mode: 'text-to-video' });
    const wan27 = model({ id: 'account:wan-2.7', modelId: 'wan-2.7', label: 'Wan 2.7', modality: 'video', mode: 'text-to-video' });
    const happywan = model({ id: 'opendesign:happywan', provider: 'opendesign', modelId: 'happywan', label: 'Happywan', modality: 'video', mode: 'text-to-video' });

    const offlineProviders: ProviderState[] = [
      { id: 'account', label: 'OpenDesign', available: false },
      { id: 'atlascloud', label: 'AtlasCloud', available: false },
    ];
    const cloudProviders: ProviderState[] = [
      { id: 'opendesign', label: 'OpenDesign', available: true },
      { id: 'account', label: 'OpenDesign', available: true },
    ];

    expect(resolveStudioModelForHub('gpt-image-2-6', [gptFlare], offlineProviders)?.id).toBe(gptFlare.id);
    // Offline fallback selects Nano Banana 2 from catalog fallbacks when Nano Banana 3 is absent.
    expect(resolveStudioModelForHub('nano-banana-3', [gptFlare], offlineProviders, [nanoBanana2])?.id).toBe(nanoBanana2.id);
    // Live cloud with Nano Banana 3 prefers Nano Banana 3 over Nano Banana 2.
    expect(resolveStudioModelForHub('nano-banana-3', [gptFlare, nanoBanana3], cloudProviders, [nanoBanana2])?.id).toBe(nanoBanana3.id);

    // Offline fallback maps Happywan banner to Wan 2.7 when Happywan is not in the offline list.
    expect(resolveStudioModelForHub('happywan', [seedance, wan27], offlineProviders)?.id).toBe(wan27.id);
    // Live Happywan takes precedence over Wan 2.7.
    expect(resolveStudioModelForHub('happywan', [seedance, wan27, happywan], cloudProviders)?.id).toBe(happywan.id);
    expect(resolveStudioModelForHub('seedance-2-5', [wan27, seedance], cloudProviders)?.id).toBe(seedance.id);
    // The new campaign can precede rollout. Do not pin a 2.5 model as a 2.6 match.
    expect(resolveStudioModelForHub('seedance-2-6', [wan27, seedance], cloudProviders)).toBeUndefined();
    const seedance26 = model({ id: 'opendesign:doubao-seedance-2-6', provider: 'opendesign', modelId: 'doubao-seedance-2-6', label: 'Seedance 2.6', modality: 'video', mode: 'text-to-video' });
    expect(resolveStudioModelForHub('seedance-2-6', [seedance], cloudProviders, [seedance26])).toBe(seedance26);
    expect(resolveStudioModelForHub('seedance-2-6', [wan27, seedance, seedance26], cloudProviders)?.id).toBe(seedance26.id);
  });
});
