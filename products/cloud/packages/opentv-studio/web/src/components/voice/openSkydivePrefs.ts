// Shared preference store and event bus keeping the OpenSkydive floating capsule
// and SettingsCenter -> OpenSkydive page continuously synchronized.

export type OpenSkydiveMode = 'drive' | 'guide' | 'dry-run';
export type OpenSkydiveSttEngine = 'duplex' | 'stream' | 'local' | 'browser';

export interface VisionModelOption {
  spec: string;
  label: string;
  vendor: 'provider' | 'builtin-local' | 'ollama' | 'amr';
  group: 'opendesign' | 'byok' | 'local-builtin' | 'local-ollama';
  groupLabel: string;
  providerId?: string;
  providerName?: string;
  model: string;
  available: boolean;
  installed?: boolean;
  running?: boolean;
  starting?: boolean;
  note?: string;
}

export interface OpenSkydivePrefs {
  visionModelSpec: string;
  customLocalUrl: string;
  mode: OpenSkydiveMode;
  sttEngine: OpenSkydiveSttEngine;
  ttsOn: boolean;
  screenControl: boolean;
  collapsed: boolean;
  hidden: boolean;
}

export const OPENSKYDIVE_PREFS_EVENT = 'otv:openskydive-prefs-changed';

const KEY_MODEL = 'otv_freefall_model';
const KEY_LOCAL_URL = 'otv_freefall_local_url';
const KEY_MODE = 'otv_openskydive_mode';
const KEY_STT = 'otv_openskydive_stt';
const KEY_TTS = 'otv_openskydive_tts';
const KEY_SCREEN_CONTROL = 'otv_openskydive_screen_control';
const KEY_COLLAPSED = 'otv_openskydive_collapsed';
const KEY_HIDDEN = 'otv_openskydive_hidden';

function readPrefItem(key: string): string | null {
  return voiceStorage().getItem(key);
}

function writePrefItem(key: string, value: string): void {
  voiceStorage().setItem(key, value);
}

export function readOpenSkydivePrefs(): OpenSkydivePrefs {
  try {
    const modeRaw = readPrefItem(KEY_MODE);
    const sttRaw = readPrefItem(KEY_STT);
    const ttsRaw = readPrefItem(KEY_TTS);
    const screenControlRaw = readPrefItem(KEY_SCREEN_CONTROL);
    const collapsedRaw = readPrefItem(KEY_COLLAPSED);
    return {
      visionModelSpec: readPrefItem(KEY_MODEL) || '',
      customLocalUrl:
        readPrefItem(KEY_LOCAL_URL) || 'http://127.0.0.1:11434/v1/chat/completions',
      mode: modeRaw === 'guide' || modeRaw === 'dry-run' ? modeRaw : 'drive',
      sttEngine:
        sttRaw === 'duplex' || sttRaw === 'local' || sttRaw === 'browser' ? sttRaw : 'stream',
      ttsOn: ttsRaw === null ? true : ttsRaw !== '0',
      screenControl: screenControlRaw === null ? true : screenControlRaw !== '0',
      // Default to compact floating orb at bottom-right so the top navigation bar is never obstructed.
      collapsed: collapsedRaw === null ? true : collapsedRaw === '1',
      hidden: readPrefItem(KEY_HIDDEN) === '1',
    };
  } catch {
    return {
      visionModelSpec: '',
      customLocalUrl: 'http://127.0.0.1:11434/v1/chat/completions',
      mode: 'drive',
      sttEngine: 'stream',
      ttsOn: true,
      screenControl: true,
      collapsed: true,
      hidden: false,
    };
  }
}

export function writeOpenSkydivePrefs(patch: Partial<OpenSkydivePrefs>): OpenSkydivePrefs {
  try {
    if (patch.visionModelSpec !== undefined) writePrefItem(KEY_MODEL, patch.visionModelSpec);
    if (patch.customLocalUrl !== undefined) writePrefItem(KEY_LOCAL_URL, patch.customLocalUrl);
    if (patch.mode !== undefined) writePrefItem(KEY_MODE, patch.mode);
    if (patch.sttEngine !== undefined) writePrefItem(KEY_STT, patch.sttEngine);
    if (patch.ttsOn !== undefined) writePrefItem(KEY_TTS, patch.ttsOn ? '1' : '0');
    if (patch.screenControl !== undefined) writePrefItem(KEY_SCREEN_CONTROL, patch.screenControl ? '1' : '0');
    if (patch.collapsed !== undefined) writePrefItem(KEY_COLLAPSED, patch.collapsed ? '1' : '0');
    if (patch.hidden !== undefined) writePrefItem(KEY_HIDDEN, patch.hidden ? '1' : '0');
  } catch {
    // fail-open: avoid echoing stale values over a session-only expansion.
    return readOpenSkydivePrefs();
  }
  const next = readOpenSkydivePrefs();
  window.dispatchEvent(new CustomEvent<OpenSkydivePrefs>(OPENSKYDIVE_PREFS_EVENT, { detail: next }));
  return next;
}

// Each foreground period owns its requests and timers. Closing the view also ends that period.
export function observeOpenSkydiveVisibility(onVisible: (signal: AbortSignal) => void): () => void {
  let controller: AbortController | undefined;
  const refresh = () => {
    controller?.abort();
    if (document.hidden) return;
    controller = new AbortController();
    onVisible(controller.signal);
  };
  refresh();
  document.addEventListener('visibilitychange', refresh);
  return () => {
    document.removeEventListener('visibilitychange', refresh);
    controller?.abort();
  };
}

export function subscribeOpenSkydivePrefs(cb: (prefs: OpenSkydivePrefs) => void): () => void {
  const onEvent = (e: Event) => {
    const detail = (e as CustomEvent<OpenSkydivePrefs>).detail;
    cb(detail ?? readOpenSkydivePrefs());
  };
  const onStorage = () => cb(readOpenSkydivePrefs());
  window.addEventListener(OPENSKYDIVE_PREFS_EVENT, onEvent);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(OPENSKYDIVE_PREFS_EVENT, onEvent);
    window.removeEventListener('storage', onStorage);
  };
}

export function formatShortVisionLabel(spec: string, models: VisionModelOption[]): string {
  const found = models.find((m) => m.spec === spec);
  if (found) return found.label;
  if (spec.startsWith('builtin-local:')) return 'Qwen2.5-VL-7B (本地)';
  if (spec.startsWith('provider:')) {
    const parts = spec.split(':');
    return parts[parts.length - 1] || spec;
  }
  return spec.split(':').pop() || spec;
}

// Keep the original unprefixed keys, including the pre-rename position.
export function voiceStorage() {
  return window.localStorage;
}
