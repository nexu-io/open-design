import {
  buildCapabilityPrompt,
  cameraControlCapabilityControls,
  multiShotCapabilityControls,
  nativeAudioCapabilityControls,
  relightCapabilityControls,
} from '../../../shared/capability-registry';
import type { Modality } from '../../../shared/gateway';
import { imageFeaturePromptPrefix, relightControls } from '../../../shared/image-features';
import { videoFeaturePromptPrefix, videoFeatures } from '../../../shared/video-features';

function controlCombinations(controls: readonly { key: string; choices: readonly { value: string }[] }[]) {
  return controls.reduce<Record<string, string>[]>((combinations, { key, choices }) =>
    combinations.flatMap(previous => choices.map(({ value }) => ({ ...previous, [key]: value }))), [{}]);
}

function capabilityPromptPrefix(capabilityId: string, options: Record<string, string> = {}) {
  const sentinel = '__OPEN_DESIGN_PROMPT_SENTINEL__';
  const built = buildCapabilityPrompt(capabilityId, sentinel, options);
  const idx = built.lastIndexOf(sentinel);
  return idx >= 0 ? built.slice(0, idx) : '';
}

function dedupeLongestFirst(values: readonly string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((a, b) => b.length - a.length);
}

const prefixesByModality = {
  image: dedupeLongestFirst([
    capabilityPromptPrefix('remove-background'),
    imageFeaturePromptPrefix('remove-background'),
    capabilityPromptPrefix('image-blend'),
    imageFeaturePromptPrefix('image-blend'),
    // Saved generations from the retired scene still carry its fixed prompt prefix.
    'Keep the character from the reference images consistent: the same face, hairstyle, body shape, skin tone, outfit and distinguishing features. ',
    ...controlCombinations(relightCapabilityControls).map(choices => capabilityPromptPrefix('relight', choices)),
    ...controlCombinations(relightControls).map(choices => imageFeaturePromptPrefix('relight', choices)),
  ]),
  video: dedupeLongestFirst([
    ...Object.values(videoFeatures).flatMap(feature =>
      controlCombinations(feature.controls).map(choices => videoFeaturePromptPrefix(feature.id, choices))),
    ...controlCombinations(cameraControlCapabilityControls).map(choices => capabilityPromptPrefix('camera-control', choices)),
    ...controlCombinations(multiShotCapabilityControls).map(choices => capabilityPromptPrefix('multi-shot', choices)),
    ...controlCombinations(nativeAudioCapabilityControls).map(choices => capabilityPromptPrefix('native-audio', choices)),
  ]),
  audio: [],
};

const optionEntriesByModality: Record<Modality, readonly { prefix: string; options: Record<string, string> }[]> = {
  image: [
    ...controlCombinations(relightCapabilityControls).map(options => ({ prefix: capabilityPromptPrefix('relight', options), options })),
    ...controlCombinations(relightControls).map(options => ({ prefix: imageFeaturePromptPrefix('relight', options), options })),
  ]
    .filter(entry => Boolean(entry.prefix))
    .sort((a, b) => b.prefix.length - a.prefix.length),
  video: [
    ...controlCombinations(cameraControlCapabilityControls).map(options => ({ prefix: capabilityPromptPrefix('camera-control', options), options })),
    ...controlCombinations(multiShotCapabilityControls).map(options => ({ prefix: capabilityPromptPrefix('multi-shot', options), options })),
    ...controlCombinations(nativeAudioCapabilityControls).map(options => ({ prefix: capabilityPromptPrefix('native-audio', options), options })),
    ...Object.values(videoFeatures).flatMap(feature =>
      controlCombinations(feature.controls).map(options => ({ prefix: videoFeaturePromptPrefix(feature.id, options), options })),
    ),
  ]
    .filter(entry => Boolean(entry.prefix))
    .sort((a, b) => b.prefix.length - a.prefix.length),
  audio: [],
};

/** Recover preset control choices from an expanded model prompt when `capabilityOptions` was not stored. */
export function extractPresetOptionsFromPrompt(prompt: string, modality: Modality): Record<string, string> | undefined {
  const match = optionEntriesByModality[modality].find(
    entry => prompt.startsWith(entry.prefix) || prompt === entry.prefix.trimEnd(),
  );
  return match ? { ...match.options } : undefined;
}

/** History keeps the model prompt. Unwrap full known prefixes, including previously stacked ones. */
export function assetPromptForReuse(prompt: string, modality: Modality): string {
  const prefixes = prefixesByModality[modality];
  let text = prompt;
  for (;;) {
    const prefix = prefixes.find(value => text.startsWith(value) || text === value.trimEnd());
    if (!prefix) return text;
    text = text.slice(prefix.length).trimStart();
  }
}
