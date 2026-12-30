/**
 * Audio endpoint and wire-payload routing helpers for OpenDesignModelGateway (OPEND-7848).
 */
import { classifyAudioKind, isSfxModel, isSpeechModel } from '../../shared/audio-kind.ts';
import type { Model } from '../../shared/gateway.ts';
import { modelDefaults, musicWireParameters } from '../../shared/generation-options.ts';
import { GatewayError } from './model-gateway.ts';

export function buildAudioSubmitRequest(input: {
  modelId: string;
  prompt: string;
  model: Model;
  resolvedParameters: Record<string, unknown>;
}): { endpoint: '/audio/speech' | '/audio/sound-effects' | '/audio/music'; payload: Record<string, unknown> } {
  const { modelId, prompt, model, resolvedParameters } = input;
  const resolved = resolvedParameters;
  const isSpeech =
    isSpeechModel(model) ||
    classifyAudioKind(modelId, model.mode, undefined, model.label, model.audioKind) === 'speech';

  if (isSpeech) {
    // Speech needs a top-level voice before SDK preflight. Leave other defaults to the SDK.
    const { voice = modelDefaults(model).voice, ...speechOptions } = resolved;
    if (typeof voice !== 'string' || !voice.trim()) {
      throw new GatewayError('invalid_request', 'Choose a provider voice ID in parameters.voice', {
        status: 400,
      });
    }
    if (modelId === 'elevenlabs-v3' && typeof speechOptions.speed === 'number') {
      const settings = speechOptions.voice_settings ?? {};
      if (typeof settings !== 'object' || Array.isArray(settings)) {
        throw new GatewayError('invalid_request', 'voice_settings must be an object', { status: 400 });
      }
      speechOptions.voice_settings = { ...settings, speed: speechOptions.speed };
      delete speechOptions.speed;
    }
    return {
      endpoint: '/audio/speech',
      payload: {
        model: modelId,
        voice,
        parameters: { ...speechOptions, text: prompt },
      },
    };
  }

  if (isSfxModel(model)) {
    const { voice: _ignoredVoice, ...sfxOptions } = resolved;
    return {
      endpoint: '/audio/sound-effects',
      payload: {
        model: modelId,
        parameters: { ...sfxOptions, text: prompt },
      },
    };
  }

  return {
    endpoint: '/audio/music',
    payload: {
      model: modelId,
      parameters: { ...musicWireParameters(resolved), prompt },
    },
  };
}
