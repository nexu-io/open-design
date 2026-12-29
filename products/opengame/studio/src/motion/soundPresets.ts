import type { Model } from '../../../shared/gateway';
import { defaultSpeechVoiceId, generationOptions, knownSpeechVoiceName } from '../../../shared/generation-options';
import { openDesignModelLabel } from '../../../shared/opendesign-models';
import { modelFamilyLabel } from './imageMenuModels';
import { sceneExamples } from './sceneShowcase';

export interface SoundTag {
  id: string;
  label: string;
  /** Concise phrase appended to the prompt when selected. */
  phrase: string;
}

export interface SoundMusicRecipe {
  id: string;
  title: string;
  prompt: string;
  audio?: string;
  waveform?: readonly number[];
  durationSeconds?: number;
}

export interface SoundSfxStarter {
  id: string;
  title: string;
  prompt: string;
  durationSeconds: number;
  loop?: boolean;
}

export interface SoundSpeechScript {
  id: string;
  title: string;
  script: string;
}

export interface ParsedVoiceOption {
  value: string;
  name: string;
  detail: string;
  initials: string;
}

const welcomeExample = sceneExamples.music[0];

export const SOUND_MUSIC_TAGS: readonly SoundTag[] = [
  { id: 'soft-piano', label: 'Soft piano', phrase: 'soft piano' },
  { id: 'ambient', label: 'Ambient', phrase: 'cinematic ambient pads' },
  { id: 'minimal-synth', label: 'Minimal synth', phrase: 'minimal airy synths' },
  { id: 'upbeat', label: 'Upbeat', phrase: 'upbeat modern rhythm' },
  { id: 'acoustic', label: 'Acoustic', phrase: 'warm acoustic guitar' },
  { id: 'instrumental', label: 'Instrumental', phrase: 'instrumental, no vocals' },
];

export const SOUND_SFX_TAGS: readonly SoundTag[] = [
  { id: 'whoosh', label: 'Whoosh', phrase: 'smooth cinematic air whoosh' },
  { id: 'ui-click', label: 'UI click', phrase: 'crisp tactile glass UI click' },
  { id: 'impact', label: 'Impact', phrase: 'deep sub-bass logo impact' },
  { id: 'riser', label: 'Riser', phrase: 'building tension riser swell' },
  { id: 'foley', label: 'Foley', phrase: 'natural close-mic foley' },
  { id: 'ambience', label: 'Ambience', phrase: 'subtle stereo room ambience' },
];

export const SOUND_MUSIC_RECIPES: readonly SoundMusicRecipe[] = [
  {
    id: 'ambient-sunrise',
    title: 'OpenMotion welcome soundtrack',
    prompt: welcomeExample.prompt,
    audio: welcomeExample.audio,
    waveform: welcomeExample.waveform,
    durationSeconds: 37,
  },
  {
    id: 'product-launch',
    title: 'Product launch pulse',
    prompt: 'Sleek electronic track with pulsing analog bass, crisp percussion and a confident drop, instrumental.',
  },
  {
    id: 'cinematic-trailer',
    title: 'Cinematic trailer rise',
    prompt: 'Slow-building orchestral hybrid score with warm cello ostinatos, airy brass swells and a clean resolving chord.',
  },
  {
    id: 'podcast-intro',
    title: 'Minimal studio intro',
    prompt: 'Warm lo-fi electric piano chords with gentle brushed drums and relaxed pacing, instrumental.',
  },
];

export const SOUND_SFX_STARTERS: readonly SoundSfxStarter[] = [
  {
    id: 'ui-confirm',
    title: 'Glass UI confirm',
    prompt: 'Crisp glassy UI confirmation tap with a soft harmonic shimmer and clean decay.',
    durationSeconds: 2,
  },
  {
    id: 'cinema-whoosh',
    title: 'Cinema transition whoosh',
    prompt: 'Fast smooth stereo air whoosh for a motion-graphics scene transition, clean high end.',
    durationSeconds: 3,
  },
  {
    id: 'logo-impact',
    title: 'Logo sub-bass hit',
    prompt: 'Tight cinematic sub-bass impact with subtle metallic sheen for a brand logo reveal.',
    durationSeconds: 2,
  },
  {
    id: 'tension-riser',
    title: 'Tension riser',
    prompt: 'Gradual synth and percussive tension riser building smoothly to a sharp cut.',
    durationSeconds: 5,
  },
  {
    id: 'studio-rain',
    title: 'Rain on studio window',
    prompt: 'Soft steady rainfall against glass with warm distant room ambience, seamless background texture.',
    durationSeconds: 10,
    loop: true,
  },
];

export const SOUND_SPEECH_SCRIPTS: readonly SoundSpeechScript[] = [
  {
    id: 'launch-opener',
    title: 'Launch opener',
    script: sceneExamples.speech[0].prompt,
  },
  {
    id: 'product-walkthrough',
    title: 'Product demo',
    script: 'With one workspace, your script, motion design and soundtrack stay in sync from the very first draft to the final cut.',
  },
  {
    id: 'short-hook',
    title: 'Short hook',
    script: 'Here is how a simple screen recording turns into a studio-grade launch film in under two minutes.',
  },
];

export const DURATION_PRESETS = [15, 30, 60] as const;
export const SFX_DURATION_PRESETS = [2, 5, 10] as const;
export const SPEED_PRESETS = [0.8, 1, 1.2] as const;

const tagBoundary = /[,，、;；.!?。！？\n]/.source;
const leadingTagSeparator = new RegExp(`^[ \\t]*${tagBoundary}+[ \\t]*`);

/** Match the whole tag, including punctuation inside a translated phrase. */
function findPromptTag(prompt: string, tagText: string) {
  const tag = tagText.trim();
  if (!tag) return null;
  const literal = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|${tagBoundary})([ \\t]*)${literal}(?=[ \\t]*(?:$|${tagBoundary}))`, 'i').exec(prompt);
}

export function hasPromptTag(prompt: string, tagText: string): boolean {
  return Boolean(findPromptTag(prompt, tagText));
}

export function togglePromptTag(prompt: string, tagText: string, cjkSeparator = false): string {
  const cleanTag = tagText.trim();
  if (!cleanTag) return prompt;
  const match = findPromptTag(prompt, cleanTag);
  if (match) {
    const after = prompt.slice(match.index + match[0].length);
    if (!match[1]) return after.replace(leadingTagSeparator, '');
    const before = prompt.slice(0, match.index);
    if (/^[,，、]$/.test(match[1])) return before + after;
    const nextTag = after.match(/^[ \t]*[,，、][ \t]*/);
    return before + match[1] + (nextTag ? match[2] + after.slice(nextTag[0].length) : after);
  }
  const trimmed = prompt.trimEnd();
  if (!trimmed) return cleanTag;
  const hasTrailingPunctuation = /[,.!?;，。！？；、]$/.test(trimmed);
  return trimmed + (hasTrailingPunctuation ? ' ' : cjkSeparator ? '，' : ', ') + cleanTag;
}

/** Estimate natural narration length in seconds for mixed CJK and Latin scripts, adjusted for speech speed. */
export function estimateSpeechSeconds(text: string, speed = 1): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const cjkChars = (trimmed.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) ?? []).length;
  const latinWords = trimmed
    .replace(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
  const effectiveSpeed = Number.isFinite(speed) && speed > 0 ? Math.max(0.25, Math.min(4, speed)) : 1;
  const seconds = (cjkChars / 4.2 + latinWords / 2.5) / effectiveSpeed;
  return Math.max(1, Math.round(seconds));
}

/** Authentic timbre descriptors for built-in ElevenLabs premade voices. */
const BUILTIN_VOICE_CHARACTER: Record<string, string> = {
  '21m00Tcm4TlvDq8ikWAM': 'Female · Calm',
  'JBFqnCBsd6RMkjVDRZzb': 'Male · Warm',
  'EXAVITQu4vr4xnSDxMaL': 'Female · Soft',
  'pNInz6obpgDQGcFmaJgB': 'Male · Deep',
  'nPczCjzI2devNBz1zQrb': 'Male · Resonant',
  'pFZP5JQG7iQjIQuC4Bku': 'Female · Velvety',
};

/** Enrich terse gender-only labels with concise timbre character when known. */
export function voiceCharacterDetail(voiceId: string, fallbackDetail: string): string {
  return Object.hasOwn(BUILTIN_VOICE_CHARACTER, voiceId) ? BUILTIN_VOICE_CHARACTER[voiceId] : fallbackDetail;
}

/** Parse gateway voice choices like "Rachel · Female" or "af_heart" into structured card data. */
export function parseVoiceChoice(choice: { value: string | number; label: string }): ParsedVoiceOption {
  const value = String(choice.value);
  const raw = choice.label.trim();
  if (raw.includes('·')) {
    const [namePart, ...rest] = raw.split('·');
    const name = namePart.trim();
    const detail = rest.join('·').trim();
    return { value, name, detail, initials: name.slice(0, 2).toUpperCase() };
  }
  const kokoro = raw.match(/^([ab])([fm])_(.+)$/i);
  if (kokoro) {
    const gender = kokoro[2].toLowerCase() === 'f' ? 'Female' : 'Male';
    const region = kokoro[1].toLowerCase() === 'b' ? 'British' : 'American';
    const name = kokoro[3].charAt(0).toUpperCase() + kokoro[3].slice(1);
    return { value, name, detail: `${region} · ${gender}`, initials: name.slice(0, 2).toUpperCase() };
  }
  return { value, name: raw || value, detail: '', initials: (raw || value).slice(0, 2).toUpperCase() };
}

/** Resolve a unified, human-readable model display name across composer, list, dock and details. */
export function resolveAudioModelLabel(
  modelId: string | undefined,
  models: readonly Model[] | undefined,
): string | undefined {
  if (!modelId) return undefined;
  const matched = models?.find(model => model.id === modelId);
  if (matched) return modelFamilyLabel(matched);
  const bare = modelId.includes(':') ? modelId.slice(modelId.indexOf(':') + 1) : modelId;
  return openDesignModelLabel(bare) ?? bare;
}

/** Resolve a readable voice display name from a saved asset version's parameters and model catalogue. */
export function resolveSavedVoiceName(
  voiceValue: unknown,
  modelId: string | undefined,
  models: readonly Model[] | undefined,
  useModelDefault = false,
): string | undefined {
  const matched = modelId ? models?.find(model => model.id === modelId) : undefined;
  const fields = matched ? (matched.generationOptions ?? generationOptions(matched))?.fields ?? [] : [];
  const voiceField = fields.find(field => field.key === 'voice');
  const explicitValue = typeof voiceValue === 'string' && voiceValue.trim() ? voiceValue.trim() : undefined;
  const effectiveValue = explicitValue
    ?? (useModelDefault
      ? (typeof matched?.defaults?.voice === 'string' && matched.defaults.voice.trim()
        ? matched.defaults.voice.trim()
        : typeof voiceField?.default === 'string' && voiceField.default.trim()
          ? voiceField.default.trim()
          : defaultSpeechVoiceId(modelId))
      : undefined);
  if (!effectiveValue) return undefined;
  const choice = voiceField?.choices?.find(item => String(item.value) === effectiveValue);
  if (choice) return parseVoiceChoice(choice).name;
  const known = knownSpeechVoiceName(effectiveValue);
  if (known) return known;
  // Preserve explicit custom provider voice IDs concisely instead of dropping them silently.
  if (explicitValue) return explicitValue.length > 16 ? `${explicitValue.slice(0, 14)}…` : explicitValue;
  return undefined;
}

export { deterministicWaveform, resampleWaveform } from './waveform';
