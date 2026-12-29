export type AudioKind = 'music' | 'sfx' | 'speech' | 'upload';
export type ModelAudioKind = Exclude<AudioKind, 'upload'>;

export const AUDIO_KINDS: readonly AudioKind[] = ['music', 'sfx', 'speech', 'upload'];
export const MODEL_AUDIO_KINDS: readonly ModelAudioKind[] = ['music', 'sfx', 'speech'];

export function isAudioKind(value: unknown): value is AudioKind {
  return typeof value === 'string' && (AUDIO_KINDS as readonly string[]).includes(value);
}

export function isModelAudioKind(value: unknown): value is ModelAudioKind {
  return typeof value === 'string' && (MODEL_AUDIO_KINDS as readonly string[]).includes(value);
}

/** Identify dedicated sound-effects / foley endpoints without misclassifying music generators. */
export function isSfxModelText(text: string): boolean {
  return /sound[-_ ]?effects?|elevenlabs[-_ ]sound|\bsfx\b|foley|audio[-_ ]?effects?/i.test(text);
}

/** Shared speech model classifier honoring explicit mode first and falling back to audioKind when mode is absent. */
export function isSpeechModel(model: { mode?: string; audioKind?: ModelAudioKind }): boolean {
  if (model.mode === 'text-to-speech') return true;
  if (model.mode === 'text-to-audio') return false;
  return model.audioKind === 'speech';
}

/** Shared sound-effects model classifier used across capability matching, option schemas, routing and resume checks. */
export function isSfxModel(model: { modelId?: string; label?: string; audioKind?: ModelAudioKind }): boolean {
  if (isModelAudioKind(model.audioKind)) return model.audioKind === 'sfx';
  const combined = model.label ? `${model.modelId ?? ''} ${model.label}` : (model.modelId ?? '');
  return isSfxModelText(combined);
}

/** Shared audio domain classifier used by both server-side persistence/filtering and Sound Studio UI. */
export function classifyAudioKind(modelId?: string, mode?: string, source?: string, label?: string, audioKind?: AudioKind): AudioKind {
  if (source === 'upload' || !modelId) return 'upload';
  if (isAudioKind(audioKind)) return audioKind;
  if (mode === 'text-to-speech') return 'speech';
  const combined = label ? `${modelId} ${label}` : modelId;
  if (isSfxModelText(combined)) return 'sfx';
  // Music semantics win over broad voice/speech tokens when the catalog is unavailable.
  if (/music|song|melody|bgm|beat/i.test(combined)) return 'music';
  if (/tts|speech|kokoro|voice|elevenlabs-v3/i.test(modelId)) return 'speech';
  return 'music';
}

/** Derive a compact readable display title from long narration scripts or prompts. */
export function audioAssetTitle(prompt: string, maxChars = 32): string {
  const normalized = prompt.replace(/\s+/g, ' ').trim();
  if (!normalized) return 'Audio';
  if (normalized.length <= maxChars) return normalized;
  const slice = normalized.slice(0, maxChars);
  // Prefer ending on a sentence boundary when one occurs in the second half.
  const sentenceBreak = Math.max(
    slice.lastIndexOf('。'),
    slice.lastIndexOf('！'),
    slice.lastIndexOf('？'),
    slice.lastIndexOf('. '),
    slice.lastIndexOf('! '),
    slice.lastIndexOf('? '),
  );
  if (sentenceBreak >= Math.floor(maxChars * 0.45)) {
    return slice.slice(0, sentenceBreak + 1).trim();
  }
  // Avoid cutting an English word in half when spaces are present.
  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxChars * 0.6)) {
    return slice.slice(0, lastSpace).trim();
  }
  return slice.replace(/[，,、；;：:\-]+$/, '').trim() || slice.trim();
}
