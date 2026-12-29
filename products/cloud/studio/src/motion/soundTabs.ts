import { classifyAudioKind, isAudioKind, isModelAudioKind, isSfxModelText, type AudioKind } from '../../../shared/audio-kind';
import { defaultCapabilities, findCapability, type CapabilityDefinition } from '../../../shared/capability-registry';
import type { Model } from '../../../shared/gateway';
import { SOUND_TABS, type SoundTabDefinition } from './soundTabMeta';

export {
  SOUND_TABS,
  SOUND_TAB_GROUPS,
  findSoundTab,
  isExtendedSoundTab,
  type SoundLiveTabId,
  type SoundPipelineNode,
  type SoundSoonTabId,
  type SoundTabDefinition,
  type SoundTabGroupId,
  type SoundTabId,
} from './soundTabMeta';

/** Resolve live vs coming-soon Sound Studio tabs from runtime Unified Capability Center metadata. */
export function resolveSoundTabs(capabilities: readonly CapabilityDefinition[] = defaultCapabilities): readonly SoundTabDefinition[] {
  return SOUND_TABS.map(tab => {
    const cap = findCapability(tab.id, capabilities);
    if (!cap) return tab;
    const isLive = cap.status === 'live' && cap.channels.gui;
    if (isLive && tab.status !== 'live') return { ...tab, status: 'live' };
    if (!isLive && tab.status !== 'soon' && tab.id !== 'music' && tab.id !== 'sfx' && tab.id !== 'speech') {
      return { ...tab, status: 'soon' };
    }
    return tab;
  });
}

export function findResolvedSoundTab(
  id: string | null | undefined,
  capabilities: readonly CapabilityDefinition[] = defaultCapabilities,
): SoundTabDefinition | undefined {
  return id ? resolveSoundTabs(capabilities).find(tab => tab.id === id) : undefined;
}

/** Identify dedicated sound-effects / foley endpoints without misclassifying music generators. */
export function isSfxModel(model: Pick<Model, 'id' | 'modelId' | 'label' | 'audioKind'>): boolean {
  if (isModelAudioKind(model.audioKind)) return model.audioKind === 'sfx';
  return isSfxModelText(`${model.id} ${model.modelId} ${model.label}`);
}

/** Infer which live Sound Studio domain produced a saved audio asset version. */
export function classifyAudioTrackTab(
  modelId: string | undefined,
  models: readonly Model[] | undefined,
  source?: string,
  savedAudioKind?: AudioKind,
): AudioKind {
  if (source === 'upload') return 'upload';
  if (isAudioKind(savedAudioKind)) return savedAudioKind;
  if (!modelId) return 'upload';
  const matched = models?.find(model => model.id === modelId);
  if (matched) {
    return classifyAudioKind(matched.id, matched.mode, source, `${matched.modelId} ${matched.label}`, matched.audioKind);
  }
  return classifyAudioKind(modelId, undefined, source);
}
