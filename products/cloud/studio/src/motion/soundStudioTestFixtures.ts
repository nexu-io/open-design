import { vi } from 'vitest';
import type { LibraryAsset } from '../../../shared/asset-library';
import type { Model } from '../../../shared/gateway';
import { generationOptions } from '../../../shared/generation-options';
import { findMediaStudio } from '../../../shared/studio-catalog';
import type { useAssetBrowser } from './AssetBrowser';
import { studioDestination } from './creativeStudios';
import { type StudioCreation } from './CreativeWorkspace';
import { type SoundTabId } from './soundTabs';

export function withOptions(model: Model): Model {
  return { ...model, generationOptions: generationOptions(model) };
}

export const accountMusic: Model = withOptions({
  id: 'account:elevenlabs-music-v2',
  provider: 'account',
  modelId: 'elevenlabs-music-v2',
  label: 'ElevenLabs Music V2',
  modality: 'audio',
  mode: 'text-to-audio',
  source: 'live',
});

export const sunoMusic: Model = withOptions({
  id: 'atlascloud:suno/chirp-v4',
  provider: 'atlascloud',
  modelId: 'suno/chirp-v4',
  label: 'Suno v4',
  modality: 'audio',
  mode: 'text-to-audio',
  source: 'builtin',
});

export const falSfx: Model = withOptions({
  id: 'fal:fal-ai/elevenlabs/sound-effects/v2',
  provider: 'fal',
  modelId: 'fal-ai/elevenlabs/sound-effects/v2',
  label: 'ElevenLabs Sound Effects v2',
  modality: 'audio',
  mode: 'text-to-audio',
  source: 'builtin',
});

export const elevenSpeech: Model = withOptions({
  id: 'account:elevenlabs-v3',
  provider: 'account',
  modelId: 'elevenlabs-v3',
  label: 'ElevenLabs V3',
  modality: 'audio',
  mode: 'text-to-speech',
  source: 'live',
});

export const kokoroSpeech: Model = withOptions({
  id: 'fal:fal-ai/kokoro/american-english',
  provider: 'fal',
  modelId: 'fal-ai/kokoro/american-english',
  label: 'Kokoro',
  modality: 'audio',
  mode: 'text-to-speech',
  source: 'builtin',
});

export function makeAsset(id: string, overrides: Partial<LibraryAsset> = {}, versionOverrides: Partial<LibraryAsset['versions'][number]> = {}): LibraryAsset {
  return {
    id,
    name: `Track ${id}`,
    modality: 'audio',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    currentVersionId: 'v1',
    versions: [
      {
        id: 'v1',
        createdAt: 1700000000000,
        source: 'generated',
        filename: `${id}.mp3`,
        mimeType: 'audio/mpeg',
        bytes: 124_000,
        sha256: `sha-${id}`,
        duration: 18,
        prompt: 'Soft piano pads for a sunrise launch film',
        model: accountMusic.id,
        parameters: { duration: 30 },
        references: [],
        ...versionOverrides,
      },
    ],
    ...overrides,
  };
}

export function makeBrowser(assets: LibraryAsset[]): ReturnType<typeof useAssetBrowser> {
  return {
    kind: 'audio',
    audioKind: 'all',
    setAudioKind: undefined as unknown as ReturnType<typeof useAssetBrowser>['setAudioKind'],
    query: '',
    setQuery: vi.fn(),
    submitQuery: vi.fn(),
    source: 'all',
    setSource: vi.fn(),
    sort: 'newest',
    setSort: vi.fn(),
    data: { key: 'audio|all|all|newest|0', assets, total: assets.length, nextOffset: null },
    stale: false,
    loading: false,
    error: false,
    page: 0,
    setPage: vi.fn(),
    retry: vi.fn(),
  };
}

export function makeStudio(
  tabId: SoundTabId,
  modelId: string | null = null,
  availableProviders: string[] = ['account', 'atlascloud', 'fal'],
  models: Model[] = [accountMusic, sunoMusic, falSfx, elevenSpeech, kokoroSpeech],
): StudioCreation {
  const soundStudio = findMediaStudio('sound')!;
  const backingScene = tabId === 'speech' || tabId === 'voice-clone' || tabId === 'voice-changer' || tabId === 'dubbing' ? 'speech' : 'music';
  const destination = studioDestination(soundStudio, backingScene, modelId);
  return {
    destination,
    soundTab: tabId,
    draftKey: `sound/${tabId}`,
    selectSoundTab: vi.fn(),
    catalog: {
      catalog: {
        models,
        status: {
          providers: [
            { id: 'account', label: 'OpenDesign', available: availableProviders.includes('account'), configured: availableProviders.includes('account'), source: 'none', mode: 'account' },
            { id: 'atlascloud', label: 'AtlasCloud', available: availableProviders.includes('atlascloud'), configured: availableProviders.includes('atlascloud'), source: 'none', mode: 'api-key' },
            { id: 'fal', label: 'fal', available: availableProviders.includes('fal'), configured: availableProviders.includes('fal'), source: 'none', mode: 'api-key' },
          ],
          routes: { audio: accountMusic.id },
        },
      },
      failed: false,
      retry: vi.fn(),
    } as StudioCreation['catalog'],
    remember: vi.fn(),
    reuseInScene: vi.fn(),
    chooseModel: vi.fn(),
  };
}
