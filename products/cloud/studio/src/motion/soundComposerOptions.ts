import { isModelRunnableOnProvider } from '../../../shared/gateway';
import { findPreferredTemplateModel } from './creationModels';
import { supportsScene } from './creativeStudios';
import type { StudioCreation } from './CreativeWorkspace';
import { isSfxModel, type SoundLiveTabId, type SoundTabId } from './soundTabs';

export function resolveSoundModels(studio: StudioCreation, tabId: SoundLiveTabId, templateModelId?: string) {
  const gateway = studio.catalog.catalog;
  const scene = studio.destination.scene;
  const modelId = studio.destination.model;
  const allForScene = gateway?.models.filter(model => model.modality === 'audio' && supportsScene(model, scene)) ?? [];

  // Keep dedicated SFX endpoints out of Music and never silently fall back SFX to Music generators.
  const compatible = tabId === 'sfx'
    ? allForScene.filter(model => isSfxModel(model) || model.id === modelId)
    : tabId === 'music'
      ? allForScene.filter(model => !isSfxModel(model) || model.id === modelId)
      : allForScene;

  const providers = gateway?.status.providers ?? [];
  const available = compatible.filter(model => isModelRunnableOnProvider(model, providers));
  const preferred = modelId
    ? compatible.find(model => model.id === modelId)
    : findPreferredTemplateModel(available, templateModelId, scene, providers)
      ?? available.find(model => model.id === gateway?.status.routes.audio) ?? available[0]
      ?? findPreferredTemplateModel(compatible, templateModelId, scene, providers) ?? compatible[0];
  const selected = available.find(model => model.id === preferred?.id);
  const selectedProvider = selected ? gateway?.status.providers.find(provider => provider.id === selected.provider) : undefined;
  const preferredProvider = preferred ? gateway?.status.providers.find(provider => provider.id === preferred.provider) : undefined;
  return { gateway, compatible, available, preferred, selected, selectedProvider, preferredProvider };
}

export const INPUT_LABEL: Record<SoundTabId, string> = {
  music: 'Prompt',
  sfx: 'Sound cue',
  speech: 'Script',
  'voice-clone': 'Script',
  'voice-changer': 'Notes (optional)',
  dubbing: 'Notes (optional)',
  stems: 'Notes (optional)',
};

export const INPUT_PLACEHOLDER: Record<SoundTabId, string> = {
  music: 'Mood, instruments, tempo, or scene…',
  sfx: 'Whoosh, UI click, impact, or ambience…',
  speech: 'Write or paste narration…',
  'voice-clone': 'Write or paste the lines to speak in the cloned voice…',
  'voice-changer': 'Optional style or pacing notes…',
  dubbing: 'Optional glossary, speaker notes, or translation hints…',
  stems: 'Optional stem or denoise notes…',
};

export const SUBMIT_LABEL: Record<SoundTabId, string> = {
  music: 'Generate music',
  sfx: 'Generate sound effect',
  speech: 'Generate speech',
  'voice-clone': 'Generate cloned speech',
  'voice-changer': 'Convert voice',
  dubbing: 'Generate dubbed track',
  stems: 'Separate stems',
};
