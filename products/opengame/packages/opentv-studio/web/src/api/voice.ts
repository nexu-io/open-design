import { apiFetch, apiUrl } from './transport';
import type { FreefallModelOption } from '../components/voice/freefallClient';

export interface VoiceStatus {
  amphionLiveReady?: boolean;
  amphionLiveWsUrl?: string;
  streamingAsrReady?: boolean;
  streamingAsrWsUrl?: string;
  sensevoiceReady?: boolean;
  whisperReady: boolean;
  transcriptionConfigured?: boolean;
  livekitEouReady?: boolean;
  dexterReady?: boolean;
  localSttName?: string;
  localMlxReady?: boolean;
  localMlxModel?: string;
  amrReady?: boolean;
  model?: string;
  visionModels?: FreefallModelOption[];
  defaultVisionModel?: string;
}

export function getVoiceStatus(locale: string, signal: AbortSignal, speechOnly = false, duplex = false): Promise<VoiceStatus | null> {
  const path = `/voice-companion/status?locale=${encodeURIComponent(locale)}${speechOnly ? '&speech=1' : ''}${duplex ? '&duplex=1' : ''}`;
  const request = async () => {
    if (speechOnly) {
      const response = await apiFetch(path, {
        method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
      if (response.status !== 404 && response.status !== 405) return response;
    }
    return apiFetch(path, { signal, cache: 'no-store' });
  };
  return request()
    .then(r => r.ok ? r.json() : null)
    .catch(() => null); // fail-open: Keep text controls available when speech is offline.
}

export function transcribeVoice(wav: Blob | ArrayBuffer) {
  return apiFetch('/voice-companion/transcribe', {
    method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav,
  });
}

export function amphionWorkerUrl() {
  return apiUrl('/voice-companion/amphion-worker.js?duplex=1');
}

export interface LegacyVoiceService {
  id: string;
  name: string;
  url: string;
  online: boolean;
  enabled: boolean;
  pending: boolean;
}

export async function updateLegacyVoice(action: 'check' | 'enable' | 'disable', id?: string): Promise<LegacyVoiceService[]> {
  const response = await apiFetch('/voice-companion/legacy-services', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, id }),
  });
  if (!response.ok) throw new Error('Local voice service check failed');
  return response.json();
}
