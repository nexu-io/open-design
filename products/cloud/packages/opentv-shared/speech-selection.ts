import type { CanvasNodeData, ModelDescriptor, SpeechVoiceMetadata, SpeechVoiceOption } from './types.ts';

export type SpeechData = Pick<CanvasNodeData, 'model' | 'providerId' | 'mode' | 'audioTrackKind' | 'voiceId' |
  'speakerVoice' | 'voiceSource' | 'previousVoice' | 'takeHistory' | 'outputAssets'>;

export function voiceOptionId(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || undefined;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const id = typeof record.id === 'string' && record.id.trim()
    ? record.id.trim()
    : typeof record.voice_id === 'string' && record.voice_id.trim()
      ? record.voice_id.trim()
      : '';
  return id || undefined;
}

export function normalizeSpeechVoiceMetadata(value: unknown): SpeechVoiceMetadata | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const id = voiceOptionId(record);
  if (!id) return null;
  const name = typeof record.name === 'string' && record.name.trim() ? record.name.trim() : undefined;
  const language = typeof record.language === 'string' && record.language.trim() ? record.language.trim() : undefined;
  const gender = typeof record.gender === 'string' && record.gender.trim() ? record.gender.trim() : undefined;
  const style = typeof record.style === 'string' && record.style.trim() ? record.style.trim() : undefined;
  const previewUrl = typeof record.preview_url === 'string' && record.preview_url.trim()
    ? record.preview_url.trim()
    : typeof record.previewUrl === 'string' && record.previewUrl.trim()
      ? record.previewUrl.trim()
      : undefined;
  return {
    id,
    ...(name ? { name } : {}),
    ...(language ? { language } : {}),
    ...(gender ? { gender } : {}),
    ...(style ? { style } : {}),
    ...(previewUrl ? { preview_url: previewUrl } : {}),
  };
}

export function extractCatalogSpeechVoices(
  row: Record<string, unknown>,
  caps: Record<string, unknown>,
): { voices: SpeechVoiceOption[]; defaultVoice?: string } {
  const schema = row.input_schema as { properties?: { voice?: { enum?: unknown; default?: unknown } } } | undefined;
  const parameters = row.parameters as { voice?: { enum?: unknown; default?: unknown } } | undefined;
  const capGroup = caps.voices && typeof caps.voices === 'object' && !Array.isArray(caps.voices)
    ? (caps.voices as { values?: unknown; default?: unknown })
    : undefined;
  let voices: SpeechVoiceOption[] = [];
  // Prefer structured voice arrays (capabilities.voices / row.voices) ahead of bare enum IDs
  // so downstream API consumers and agents receive id/name/language/gender/style/preview_url.
  for (const values of [
    Array.isArray(caps.voices) ? caps.voices : capGroup?.values,
    row.voices,
    schema?.properties?.voice?.enum,
    parameters?.voice?.enum,
  ]) {
    if (!Array.isArray(values)) continue;
    const normalized: SpeechVoiceOption[] = [];
    const seen = new Set<string>();
    for (const value of values) {
      const meta = normalizeSpeechVoiceMetadata(value);
      if (meta) {
        if (seen.has(meta.id)) continue;
        seen.add(meta.id);
        normalized.push(meta);
        continue;
      }
      const id = voiceOptionId(value);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      normalized.push(id);
    }
    if (normalized.length) {
      voices = normalized;
      break;
    }
  }
  const voiceIds = voices
    .map(voiceOptionId)
    .filter((id): id is string => Boolean(id));
  // Keep defaultVoice precedence identical across cloud catalog and OpenDesign sidecar:
  // fresh input_schema default wins ahead of capabilities/row defaults, skipping empty or stale IDs.
  const defaultCandidates = [
    schema?.properties?.voice?.default,
    caps.default_voice,
    row.default_voice,
    capGroup?.default,
    parameters?.voice?.default,
  ];
  let defaultVoice: string | undefined;
  for (const candidate of defaultCandidates) {
    const trimmed = typeof candidate === 'string' ? candidate.trim() : '';
    if (trimmed && (!voiceIds.length || voiceIds.includes(trimmed))) {
      defaultVoice = trimmed;
      break;
    }
  }
  return { voices, ...(defaultVoice ? { defaultVoice } : {}) };
}

export function canUseBuiltInVoice(model?: ModelDescriptor) {
  const caps = model?.capabilities;
  return model?.providerKind === 'openai-compatible' && !caps?.voices?.length && !caps?.defaultVoice && !caps?.voiceRequired;
}

// Editing preserves existing IDs, including a voice whose catalog is unavailable.
// Only a new shot may inherit the declared default. Validate availability before running.
export function speechSelection(model: ModelDescriptor | undefined, data: SpeechData) {
  const speaker = data.speakerVoice?.trim();
  const id = data.voiceId?.trim();
  const requested = speaker || id;
  const conflict = speaker && id && speaker !== id;
  const hasNamedVoice = data.voiceSource === 'selected' || data.voiceSource === 'default' ||
    data.previousVoice || data.takeHistory?.some(take => take.voiceId);
  const hasVoiceover = (asset: { role?: string }) => !asset.role || asset.role === 'voiceover';
  const hasHistory = hasNamedVoice || data.voiceSource === 'unconfirmed' ||
    data.takeHistory?.some(take => !take.outputAssets?.length || take.outputAssets.some(hasVoiceover)) ||
    data.outputAssets?.some(hasVoiceover);
  const caps = model?.capabilities;
  const top = model as (ModelDescriptor & { voices?: SpeechVoiceOption[]; defaultVoice?: string }) | undefined;
  const rawVoices = caps?.voices?.length ? caps.voices : (Array.isArray(top?.voices) ? top.voices : []);
  const voiceList = rawVoices
    .map(voiceOptionId)
    .filter((voiceId): voiceId is string => Boolean(voiceId));
  const preferred = caps?.defaultVoice ?? (typeof top?.defaultVoice === 'string' ? top.defaultVoice : undefined);
  const voice = requested || (!hasHistory && preferred && (voiceList.length ? voiceList : [preferred]).includes(preferred.trim())
    ? preferred.trim() : undefined);
  const source = requested ? data.voiceSource === 'default' ? 'default' : 'selected' : voice ? 'default' : undefined;
  return { requested, conflict, hasNamedVoice, hasHistory, voice, source } as const;
}
