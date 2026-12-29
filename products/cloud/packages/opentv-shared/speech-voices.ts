import type { ModelDescriptor } from './types.ts';
import { canUseBuiltInVoice, speechSelection, type SpeechData } from './speech-selection.ts';

type ModelWithTopLevelVoices = ModelDescriptor & {
  voices?: string[];
  defaultVoice?: string;
};

function readModelVoices(model?: ModelDescriptor): string[] {
  const m = model as ModelWithTopLevelVoices | undefined;
  if (m?.capabilities?.voices?.length) return m.capabilities.voices;
  if (Array.isArray(m?.voices) && m.voices.length) return m.voices;
  return [];
}

function readModelDefaultVoice(model?: ModelDescriptor): string | undefined {
  const m = model as ModelWithTopLevelVoices | undefined;
  const fromCaps = m?.capabilities?.defaultVoice?.trim();
  if (fromCaps) return fromCaps;
  const fromTop = typeof m?.defaultVoice === 'string' ? m.defaultVoice.trim() : '';
  return fromTop || undefined;
}

export function getSpeechVoices(model?: ModelDescriptor): string[] {
  const direct = readModelVoices(model);
  if (direct.length) return direct;
  const def = readModelDefaultVoice(model);
  if (def) return [def];
  if (model?.providerKind === 'atlascloud' && model.id.startsWith('google/gemini-') && model.id.endsWith('-tts')) {
    return ['Zephyr', 'Puck', 'Kore', 'Fenrir', 'Aoede'];
  }
  return [];
}

export function resolveSpeechVoice(model?: ModelDescriptor, ...candidates: unknown[]): string | undefined {
  const requested = candidates.find((value): value is string => typeof value === 'string' && !!value.trim());
  const voice = requested?.trim() || readModelDefaultVoice(model);
  return voice && getSpeechVoices(model).includes(voice) ? voice : undefined;
}

export function speechVoiceState(model: ModelDescriptor | undefined, data: SpeechData) {
  const { requested, conflict, hasNamedVoice, hasHistory, source } = speechSelection(model, data);
  const voices = getSpeechVoices(model);
  const account = model?.providerKind === 'opendesign-account';
  const required = model?.capabilities?.voiceRequired;
  // A model with no voice parameter can record a voiceover without a voice ID on every take.
  const canUseBuiltIn = canUseBuiltInVoice(model);
  const builtIn = model && !voices.length && !required && !account &&
    (!hasNamedVoice || (canUseBuiltIn && data.voiceSource === 'built-in'));
  const acceptsVoiceId = model?.providerKind === 'atlascloud' && !!model.capabilities?.acceptsVoiceId;
  const needsConfirmation = Boolean(conflict || (!requested && hasHistory && !builtIn));
  const verified = needsConfirmation ? undefined : resolveSpeechVoice(model, requested);
  // An omitted enum (even with a default) cannot invalidate an explicit ID. Never carry
  // a different model's selection into an unlisted custom endpoint without confirmation.
  const prior = data.previousVoice;
  const inherited = prior && prior.voiceId === requested && (prior.model !== model?.id || prior.providerId !== model?.providerId);
  const unlisted = !verified && !needsConfirmation && !inherited && requested &&
    !readModelVoices(model).length && (account || acceptsVoiceId || (!required && model?.providerKind === 'openai-compatible'));
  const voice = verified || (unlisted ? requested : undefined);
  // A new account shot may have only a model ID while its individual schema is unavailable.
  // Defer to dispatch without choosing a voice, never bypass an existing shot's confirmation.
  const blocked = !voice && Boolean(requested || needsConfirmation || voices.length || required);
  const pendingVerification = account && !blocked && (Boolean(unlisted) || !voice);
  return { requested, voice, voices, source, blocked, needsConfirmation, pendingVerification, canUseBuiltIn, acceptsVoiceId } as const;
}

let elevenLabsVoicesCache: Map<string, readonly [string, 'f' | 'm' | 'n']> | undefined;

function getElevenLabsPresetVoices() {
  if (!elevenLabsVoicesCache) {
    elevenLabsVoicesCache = new Map<string, readonly [string, 'f' | 'm' | 'n']>([
      ['21m00Tcm4TlvDq8ikWAM', ['Rachel', 'f']],
      ['pFZP5JQG7iQjIQuC4Bku', ['Lily', 'f']],
      ['EXAVITQu4vr4xnSDxMaL', ['Sarah', 'f']],
      ['9BWtsMINqrJLrRacOk9x', ['Aria', 'f']],
      ['FGY2WhTYpPnrIDTdsKH5', ['Laura', 'f']],
      ['XB0fDUnXU5powFXDhCwa', ['Charlotte', 'f']],
      ['cgSgspJ2msm6clMCkdW9', ['Jessica', 'f']],
      ['XrExE9yKIg1WjnnlVkGX', ['Matilda', 'f']],
      ['AZnzlk1XvdvUeBnXmlld', ['Domi', 'f']],
      ['MF3mGyEYCl7XYWbV9V6O', ['Elli', 'f']],
      ['SAz9YHcvj6GT2YYXdXww', ['River', 'n']],
      ['ErXwobaYiN019PkySvjV', ['Antoni', 'm']],
      ['pNInz6obpgDQGcFmaJgB', ['Adam', 'm']],
      ['TxGEqnHWrfWFTfGW9XjX', ['Josh', 'm']],
      ['VR6AewLTigWG4xSOukaG', ['Arnold', 'm']],
      ['yoZ06aMxZJJ28mfd3POQ', ['Sam', 'm']],
      ['onwK4e9ZLuTAKqWW03F9', ['Daniel', 'm']],
      ['JBFqnCBsd6RMkjVDRZzb', ['George', 'm']],
      ['N2lVS1w4EtoT3dr4eOWO', ['Callum', 'm']],
      ['iP95p4xoKVk53GoZ742B', ['Chris', 'm']],
      ['nPczCjzI2devNBz1zQrb', ['Brian', 'm']],
      ['cjVigY5qzO86Huf0OWal', ['Eric', 'm']],
      ['bIHbv24MWmeRgasZH58o', ['Will', 'm']],
      ['IKne3meq5aSn9XLyUdCD', ['Charlie', 'm']],
      ['TX3LPaxmHKxFdv7VOQHJ', ['Liam', 'm']],
      ['pqHfZKP75CvOlQylNhV4', ['Bill', 'm']],
    ]);
  }
  return elevenLabsVoicesCache;
}

export function speechVoiceLabel(id: string, isZh: boolean): string {
  const trimmed = id.trim();
  const eleven = getElevenLabsPresetVoices().get(trimmed);
  if (eleven) {
    if (!isZh) return eleven[0];
    const role = eleven[1] === 'f' ? '女声' : eleven[1] === 'm' ? '男声' : '中性';
    return `${eleven[0]} (${role})`;
  }
  const parts = /^(zh|en)_(female|male)_(.+)_uranus_bigtts$/.exec(trimmed);
  if (!parts) return trimmed.length > 16 ? `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}` : trimmed;
  const [, language, gender, name] = parts;
  return isZh
    ? `${language === 'zh' ? '中文' : '英语'}${gender === 'female' ? '女声' : '男声'} · ${name}`
    : `${language.toUpperCase()} ${gender} · ${name}`;
}

// Model-specific IDs from the AMR media SDK speech registry. Labels are for display only.
interface SpeechVoice {
  value: string;
  label: string;
  gender: 'female' | 'male';
}

const bytePlus: SpeechVoice[] = [
  { value: 'zh_female_vv_uranus_bigtts', label: 'Vivi', gender: 'female' },
  { value: 'zh_male_m191_uranus_bigtts', label: 'Kian', gender: 'male' },
  { value: 'zh_female_xiaohe_uranus_bigtts', label: 'Mindy', gender: 'female' },
  { value: 'zh_female_xiaoxue_uranus_bigtts', label: 'Lyla', gender: 'female' },
  { value: 'zh_female_liuchangnv_uranus_bigtts', label: 'Pearl', gender: 'female' },
  { value: 'zh_female_tianmeitaozi_uranus_bigtts', label: 'Freya', gender: 'female' },
  { value: 'zh_female_yuanqi_uranus_bigtts', label: 'Daisy', gender: 'female' },
];
const elevenLabs: SpeechVoice[] = [
  { value: '21m00Tcm4TlvDq8ikWAM', label: 'Rachel', gender: 'female' },
  { value: 'JBFqnCBsd6RMkjVDRZzb', label: 'George', gender: 'male' },
  { value: 'EXAVITQu4vr4xnSDxMaL', label: 'Sarah', gender: 'female' },
  { value: 'pNInz6obpgDQGcFmaJgB', label: 'Adam', gender: 'male' },
  { value: 'nPczCjzI2devNBz1zQrb', label: 'Brian', gender: 'male' },
];
const gemini: SpeechVoice[] = [
  { value: 'Zephyr', label: 'Zephyr', gender: 'female' },
  { value: 'Puck', label: 'Puck', gender: 'male' },
  { value: 'Kore', label: 'Kore', gender: 'female' },
  { value: 'Fenrir', label: 'Fenrir', gender: 'male' },
  { value: 'Aoede', label: 'Aoede', gender: 'female' },
];

export function speechVoices(model = ''): SpeechVoice[] {
  const id = model.replace(/^opendesign:/, '');
  if (id === 'byteplus-tts-2') return bytePlus;
  if (id === 'elevenlabs-v3') return elevenLabs;
  if (/gemini.*tts/i.test(id)) return gemini;
  return [];
}

const presets = [...bytePlus, ...elevenLabs, ...gemini];

export function voiceLabel(value?: string): string | undefined {
  return presets.find(v => v.value === value)?.label ?? value;
}

// Keep custom IDs, but don't forward a known preset from another model after a switch.
export function compatibleVoice(model: string, voice?: string): string | undefined {
  const value = voice?.trim();
  const choices = speechVoices(model);
  if (!choices.length) return value || undefined;
  const preset = presets.find(v => v.value === value);
  if (preset && !choices.includes(preset)) return undefined;
  return value || undefined;
}

interface Speaker {
  name: string;
  voiceStyle?: string;
  visualPrompt?: string;
  voiceId?: string;
}

export function castVoices(model: string, speakers: Speaker[]): Map<string, string> {
  const options = speechVoices(model);
  const result = new Map<string, string>();
  if (!options.length) return result;
  for (const speaker of speakers) {
    const name = speaker.name.trim();
    if (result.has(name)) continue;
    const hint = [speaker.voiceStyle, speaker.visualPrompt].join(' ');
    const match = hint.match(/女声|女性|男声|男性|\b(female|male|woman|man|girl|boy)\b/i)?.[0];
    const gender = match && (/女|female|woman|girl/i.test(match) ? 'female' : 'male');
    const preferred = gender ? options.filter(v => v.gender === gender) : options;
    const used = [...result.values()];
    const fallback = preferred.find(v => !used.includes(v.value)) ?? preferred[result.size % preferred.length];
    result.set(name, compatibleVoice(model, speaker.voiceId) ?? fallback.value);
  }
  return result;
}

/** Semantic voice aliases accepted in canvas nodes and reconciled dynamically against live AMR catalogs. */
export const SEMANTIC_VOICE_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  narrator_elder: ['elder', 'old', 'story', 'narrator', 'shushu', 'laoren', 'zh_male', 'male'],
  male_deep: ['deep', 'low', 'villain', 'boss', 'bass', 'haishen', 'zh_male', 'male'],
  male_warm: ['warm', 'calm', 'gentle', 'zh_male', 'male'],
  female_young: ['girl', 'young', 'vv', 'zh_female', 'female'],
  female_warm: ['warm', 'soft', 'gentle', 'zh_female', 'female'],
  narrator_en: ['en_male', 'en_female', 'narrator', 'en', 'adam', 'josh', 'rachel'],
  male_en: ['en_male', 'adam', 'josh', 'antoni', 'male'],
  female_en: ['en_female', 'rachel', 'bella', 'elli', 'female'],
};

interface SpeechVoiceTraits {
  language?: string;
  gender?: 'female' | 'male';
}

function inferSpeechVoiceTraits(voiceId: string): SpeechVoiceTraits {
  const trimmed = voiceId.trim();
  if (!trimmed) return {};
  const langMatch = /^(zh|en|ja|ko)[_-]/i.exec(trimmed);
  const language = langMatch?.[1]?.toLowerCase();
  const tokenGenderMatch = /(?:^|[_-])(female|male)(?:[_-]|$)/i.exec(trimmed);
  if (tokenGenderMatch) {
    return {
      ...(language ? { language } : {}),
      gender: tokenGenderMatch[1].toLowerCase() === 'female' ? 'female' : 'male',
    };
  }
  const eleven = getElevenLabsPresetVoices().get(trimmed);
  if (eleven) {
    return {
      ...(language ? { language } : {}),
      ...(eleven[1] === 'f' ? { gender: 'female' } : eleven[1] === 'm' ? { gender: 'male' } : {}),
    };
  }
  const preset = presets.find(p => p.value === trimmed || p.label.toLowerCase() === trimmed.toLowerCase());
  if (preset) {
    return {
      ...(language ? { language } : {}),
      gender: preset.gender,
    };
  }
  return language ? { language } : {};
}

function voiceMatchesHint(voiceId: string, hint: string): boolean {
  const lowerVoice = voiceId.toLowerCase();
  const lowerHint = hint.toLowerCase();
  if (lowerHint === 'male' || lowerHint === 'female') {
    return inferSpeechVoiceTraits(voiceId).gender === lowerHint;
  }
  if (lowerHint === 'zh_male' || lowerHint === 'zh_female' || lowerHint === 'en_male' || lowerHint === 'en_female') {
    const [lang, gender] = lowerHint.split('_');
    const traits = inferSpeechVoiceTraits(voiceId);
    return traits.language === lang && traits.gender === gender;
  }
  if (lowerHint === 'en' || lowerHint === 'zh') {
    return inferSpeechVoiceTraits(voiceId).language === lowerHint;
  }
  const eleven = getElevenLabsPresetVoices().get(voiceId);
  if (eleven && eleven[0].toLowerCase() === lowerHint) return true;
  return lowerVoice.includes(lowerHint);
}

/**
 * Reconciles a requested TTS voice ID against a live model's authorized voice catalog.
 * Exact hits pass through unchanged; stale IDs, semantic aliases, and cross-provider presets
 * are mapped to the closest live voice, strictly prioritizing language over gender so retired
 * or omitted Chinese voices never fall back to foreign-language voices when native voices exist.
 */
export function reconcileSpeechVoiceForCatalog(
  requestedVoice: unknown,
  catalogVoices: readonly string[],
  defaultVoice?: string,
  preferredLanguage?: string,
): string | undefined {
  if (!catalogVoices.length) return undefined;
  const requested = typeof requestedVoice === 'string' ? requestedVoice.trim() : '';
  if (requested && catalogVoices.includes(requested)) return requested;

  const normalizedPreferredLang = preferredLanguage?.trim().toLowerCase() || undefined;

  if (requested) {
    const requestedLower = requested.toLowerCase();
    const semanticHints = SEMANTIC_VOICE_KEYWORDS[requestedLower];
    if (semanticHints) {
      const explicitAliasLang = requestedLower.endsWith('_en') ? 'en' : undefined;
      const semanticTargetLang = explicitAliasLang ?? normalizedPreferredLang;
      if (semanticTargetLang) {
        const langVoices = catalogVoices.filter(voice => inferSpeechVoiceTraits(voice).language === semanticTargetLang);
        if (langVoices.length > 0) {
          for (const hint of semanticHints) {
            const matched = langVoices.find(voice => voiceMatchesHint(voice, hint));
            if (matched) return matched;
          }
          return langVoices[0];
        }
        const untaggedVoices = catalogVoices.filter(voice => !inferSpeechVoiceTraits(voice).language);
        if (untaggedVoices.length > 0) {
          for (const hint of semanticHints) {
            const matched = untaggedVoices.find(voice => voiceMatchesHint(voice, hint));
            if (matched) return matched;
          }
        }
      }
      for (const hint of semanticHints) {
        const matched = catalogVoices.find(voice => voiceMatchesHint(voice, hint));
        if (matched) return matched;
      }
    }

    const wanted = inferSpeechVoiceTraits(requested);
    const targetLang = wanted.language ?? normalizedPreferredLang;
    if (targetLang && wanted.gender) {
      const exactBoth = catalogVoices.find(voice => {
        const traits = inferSpeechVoiceTraits(voice);
        return traits.language === targetLang && traits.gender === wanted.gender;
      });
      if (exactBoth) return exactBoth;
    }
    // Prioritize matching spoken language ahead of gender-only cross-language fallback.
    if (targetLang) {
      const byLang = catalogVoices.find(voice => inferSpeechVoiceTraits(voice).language === targetLang);
      if (byLang) return byLang;
    }
    if (wanted.gender) {
      const byGender = catalogVoices.find(voice => inferSpeechVoiceTraits(voice).gender === wanted.gender);
      if (byGender) return byGender;
    }
  }

  const trimmedDefault = defaultVoice?.trim();
  if (normalizedPreferredLang) {
    if (trimmedDefault && catalogVoices.includes(trimmedDefault)) {
      const defLang = inferSpeechVoiceTraits(trimmedDefault).language;
      if (!defLang || defLang === normalizedPreferredLang) return trimmedDefault;
    }
    const byPreferredLang = catalogVoices.find(voice => inferSpeechVoiceTraits(voice).language === normalizedPreferredLang);
    if (byPreferredLang) return byPreferredLang;
  }

  if (trimmedDefault && catalogVoices.includes(trimmedDefault)) return trimmedDefault;
  return catalogVoices[0];
}
