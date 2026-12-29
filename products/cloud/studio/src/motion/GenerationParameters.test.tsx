// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { GenerationParameters, durationTicks, emptyParameters, parameterInputImageRatio, requestParameters, sanitizeParameterDraft, shotParameters } from './GenerationParameters';
import { generationOptions, resolveSpeechVoice, sanitizeSpeechVoiceParameters } from '../../../shared/generation-options';
import { SoundParameters } from './SoundParameters';
import type { Model } from '../../../shared/gateway';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { toastErrorMessage } from '../components/ui/toastErrorMessage';
import { languages, translate } from '../i18n/messages';
import { ResizablePane, readPaneWidth } from './ResizablePane';
import { BLACK_FRIDAY_STARTS_AT } from './campaignAttribution';
vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ t: (text: string) => text }) }));
const sentEvents = vi.hoisted(() => [] as Array<[string, Record<string, unknown>]>);
vi.mock('./tracking', () => ({ trackMotion: vi.fn(async (event: string, properties: Record<string, unknown>) => { sentEvents.push([event, properties]); return 'queued'; }) }));
const v2 = vi.hoisted(() => ({ viewed: vi.fn(() => 'queued'), clicked: vi.fn(() => 'queued') }));
vi.mock('./trackingV2', async importOriginal => ({
  ...(await importOriginal<typeof import('./trackingV2')>()),
  trackV2ElementViewed: v2.viewed,
  trackV2ElementClicked: v2.clicked,
}));
it('merges advanced JSON and explicit typed controls, preserving native booleans and numbers', () => {
  expect(requestParameters({ advanced: '{"duration":8,"generate_audio":false,"seed":42}', values: { duration: 5 } })).toEqual({ duration: 5, generate_audio: false, seed: 42 });
  expect(() => requestParameters({ advanced: '[]', values: {} })).toThrow();
  expect(() => requestParameters({ advanced: '{', values: {} })).toThrow();
});

it('uses the FLUX Schnell bounds in the quick output count', async () => {
  const flux: Model = {
    id: 'fal:fal-ai/flux/schnell', provider: 'fal', modelId: 'fal-ai/flux/schnell',
    label: 'FLUX Schnell', modality: 'image', mode: 'text-to-image', source: 'builtin',
  };
  const model = { ...flux, generationOptions: generationOptions(flux) };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(
      <GenerationParameters model={model} draft={emptyParameters} onChange={vi.fn()} />,
    ));
    const trigger = [...container.querySelectorAll('button')].find(button => button.textContent === '×1')!;
    await act(async () => trigger.click());
    const count = document.querySelector<HTMLInputElement>('input[aria-label="Output count"]');
    const hiddenNumber = count?.closest('label')?.querySelector<HTMLInputElement>('input[type="number"]');
    expect(count).not.toBeNull();
    expect(hiddenNumber?.min).toBe('1');
    expect(hiddenNumber?.max).toBe('4');
    expect(hiddenNumber?.step).toBe('1');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

const firstFrameModel: Model = { id: 'opendesign:wan-2.7', provider: 'opendesign', modelId: 'wan-2.7', label: 'Wan', modality: 'video', mode: 'text-to-video', source: 'live', maxInputImages: 1, defaults: { ratio: '16:9' } };
it('preserves inactive quick values but rejects explicit JSON ratio even if a quick override would hide it', () => {
  const draft = { advanced: '{"seed":7}', values: { ratio: '9:16' } };
  expect(requestParameters(draft, firstFrameModel, true)).toEqual({ seed: 7 });
  expect(draft.values.ratio).toBe('9:16');
  expect(requestParameters(draft, firstFrameModel, false)).toEqual({ seed: 7, ratio: '9:16' });
  expect(() => requestParameters({ advanced: '{"ratio":"16:9"}', values: { ratio: 'adaptive' } }, firstFrameModel, true)).toThrow('First-frame video follows the input image ratio.');
  expect(requestParameters({ advanced: '{"ratio":"adaptive"}', values: { ratio: '9:16' } }, firstFrameModel, true)).toEqual({ ratio: 'adaptive' });
  expect(requestParameters(draft, { ...firstFrameModel, modality: 'image' }, true)).toEqual({ seed: 7, ratio: '9:16' });
  expect(requestParameters(draft, { ...firstFrameModel, provider: 'atlascloud' }, true)).toEqual({ seed: 7, ratio: '9:16' });
});
it('keeps first-frame guidance visible for provider-native inputs and while editing invalid JSON', () => {
  expect(parameterInputImageRatio(firstFrameModel, { advanced: '{"images":[{"role":"first_frame","url":"https://example.test/a.png"}]}', values: {} }, false)).toBe(true);
  expect(parameterInputImageRatio(firstFrameModel, { advanced: '{', values: {} }, true)).toBe(true);
  expect(parameterInputImageRatio(firstFrameModel, { advanced: '{}', values: {} }, false)).toBe(false);
});
it('keeps the first-frame conflict actionable through Toast sanitization and localization', () => {
  const message = 'First-frame video follows the input image ratio. Remove parameters.ratio or set it to "adaptive".';
  expect(toastErrorMessage(message)).toBe(message);
  for (const { locale } of languages) {
    const localized = translate(locale, message);
    expect(localized).toContain('ratio');
    expect(localized).toContain('adaptive');
    if (locale !== 'en') expect(localized).not.toBe(message);
  }
});
it('resizes with keyboard, bounds the pane, remembers width and resets on double click', async () => {
  localStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const container = document.createElement('div'); document.body.append(container);
  Object.defineProperty(container, 'clientWidth', { value: 1400 });
  const root = createRoot(container);
  const render = () => root.render(<ResizablePane className="test-pane" storageKey="test-width" initial={460} min={340} max={800} edge="left" label="Resize creator"><div>Content</div></ResizablePane>);
  try {
    await act(async () => render());
    const separator = container.querySelector('[role="separator"]')!;
    await act(async () => separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(container.querySelector<HTMLElement>('.test-pane')!.style.width).toBe('476px');
    expect(localStorage.getItem('test-width')).toBe('476');
    await act(async () => separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
    expect(container.querySelector<HTMLElement>('.test-pane')!.style.width).toBe('800px');
    await act(async () => separator.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(localStorage.getItem('test-width')).toBe('460');
    localStorage.setItem('test-width', 'Infinity'); expect(readPaneWidth('test-width', 460, 340, 800)).toBe(460);
  } finally { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); }
});

it('builds clean duration ticks and applies shotPreferences to bounded number duration fields', () => {
  expect(durationTicks(4, 30)).toEqual([4, 10, 15, 20, 30]);
  expect(durationTicks(2, 15)).toEqual([2, 5, 10, 15]);
  const base: Model = {
    id: 'account:doubao-seedance-2-5-260628', provider: 'account', modelId: 'doubao-seedance-2-5-260628',
    label: 'doubao-seedance-2-5-260628', modality: 'video', mode: 'text-to-video', source: 'live',
    nativeOptions: {
      durations: { values: [5, 4, ...Array.from({ length: 25 }, (_, i) => i + 6)], default: 5 },
      ratios: { values: ['16:9', '9:16'], default: '16:9' },
    },
  };
  const seedance: Model = { ...base, generationOptions: generationOptions(base) };
  expect(shotParameters(seedance, { aspect: '9:16', duration: 15 })).toEqual({
    values: { ratio: '9:16', duration: 15 },
    advanced: '{}',
  });
  expect(shotParameters(seedance, { aspect: '9:16', duration: 99 })).toEqual({
    values: { ratio: '9:16' },
    advanced: '{}',
  });
  expect(shotParameters(seedance, { duration: 10 })).toEqual({
    values: { duration: 10 },
    advanced: '{}',
  });
});

it('prefixes non-numeric parameter summary choices with their field label while keeping ratios and resolutions compact', async () => {
  const gptImageBase: Model = {
    id: 'opendesign:gpt-image-2.6-flare',
    provider: 'opendesign',
    modelId: 'gpt-image-2.6-flare',
    label: 'GPT Image 2.6 Flare',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
    nativeOptions: { quality: { values: ['low', 'medium', 'high'], default: 'low' } },
  };
  const gptImage: Model = { ...gptImageBase, generationOptions: generationOptions(gptImageBase) };
  const nanoBase: Model = {
    id: 'opendesign:nano-banana-2',
    provider: 'opendesign',
    modelId: 'nano-banana-2',
    label: 'Nano Banana 2',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
    nativeOptions: {
      profiles: {
        generations: {
          profiles: [{ aspect_ratio: '1:1', resolution: '1K' }, { aspect_ratio: '16:9', resolution: '2K' }],
          default: { aspect_ratio: '1:1', resolution: '1K' },
        },
      },
    },
  };
  const nano: Model = { ...nanoBase, generationOptions: generationOptions(nanoBase) };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(
      <GenerationParameters model={gptImage} draft={emptyParameters} appearance="boxed" onChange={vi.fn()} />,
    ));
    expect(container.querySelector('.om-generation-summary')?.textContent).toBe('Quality low');
    expect(gptImage.generationOptions?.fields.find(f => f.key === 'quality')?.choices?.map(c => c.value)).toEqual(['low', 'medium', 'high']);

    // Fields with a concrete default omit the dead "Model default" option; fields without a default keep it.
    await act(async () => container.querySelector<HTMLButtonElement>('.om-generation-summary')!.click());
    const optionsFor = async (fieldLabel: string) => {
      const trigger = document.querySelector<HTMLButtonElement>(`.om-generation-popover [aria-label="${fieldLabel}"]`)!;
      await act(async () => trigger.click());
      const listbox = document.getElementById(trigger.getAttribute('aria-controls')!)!;
      return [...listbox.querySelectorAll('[role="option"]')].map(option => option.textContent);
    };
    expect(await optionsFor('Quality')).toEqual(['low', 'medium', 'high']);
    expect(await optionsFor('Background')).toEqual(['Model default', 'Transparent']);
    await act(async () => container.querySelector<HTMLButtonElement>('.om-generation-summary')!.click());

    await act(async () => root.render(
      <GenerationParameters model={gptImage} draft={{ values: { quality: 'high', background: 'transparent' }, advanced: '{}' }} appearance="boxed" onChange={vi.fn()} />,
    ));
    expect(container.querySelector('.om-generation-summary')?.textContent).toBe('Quality high · Background Transparent');

    await act(async () => root.render(
      <GenerationParameters model={nano} draft={{ values: { aspect_ratio: '16:9', resolution: '2K' }, advanced: '{}' }} appearance="boxed" onChange={vi.fn()} />,
    ));
    expect(container.querySelector('.om-generation-summary')?.textContent).toBe('16:9 · 2K');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('centralizes speech voice fallback and parameter sanitization across models and Cloud P1 gating', async () => {
  const elevenBase: Model = {
    id: 'opendesign:elevenlabs-v3',
    provider: 'opendesign',
    modelId: 'elevenlabs-v3',
    label: 'Eleven v3',
    modality: 'audio',
    mode: 'text-to-speech',
    source: 'live',
  };
  const eleven: Model = { ...elevenBase, generationOptions: generationOptions(elevenBase) };
  const elevenCustomDefault: Model = { ...eleven, defaults: { voice: 'legacy_default_voice' } };
  const kokoroBase: Model = {
    id: 'fal:fal-ai/kokoro/american-english',
    provider: 'fal',
    modelId: 'fal-ai/kokoro/american-english',
    label: 'Kokoro',
    modality: 'audio',
    mode: 'text-to-speech',
    source: 'builtin',
  };
  const kokoro: Model = { ...kokoroBase, generationOptions: generationOptions(kokoroBase) };
  const mockSpeechBase: Model = {
    id: 'opendesign:mock-speech-1',
    provider: 'opendesign',
    modelId: 'mock-speech-1',
    label: 'Mock Speech 1',
    modality: 'audio',
    mode: 'text-to-speech',
    source: 'live',
  };
  const mockSpeech: Model = { ...mockSpeechBase, generationOptions: generationOptions(mockSpeechBase) };

  // When custom voice IDs are disallowed, unrecognized voices fall back to the canonical preset default.
  expect(resolveSpeechVoice(eleven, 'custom_speaker_42', false)).toBe('21m00Tcm4TlvDq8ikWAM');
  expect(resolveSpeechVoice(elevenCustomDefault, undefined, false)).toBe('21m00Tcm4TlvDq8ikWAM');
  expect(resolveSpeechVoice(eleven, 'JBFqnCBsd6RMkjVDRZzb', false)).toBe('JBFqnCBsd6RMkjVDRZzb');
  expect(sanitizeSpeechVoiceParameters(eleven, { voice: 'custom_speaker_42', speed: 1.1 }, false)).toEqual({ speed: 1.1 });
  expect(sanitizeSpeechVoiceParameters(eleven, { voice: 'JBFqnCBsd6RMkjVDRZzb', speed: 1.1 }, false)).toEqual({ voice: 'JBFqnCBsd6RMkjVDRZzb', speed: 1.1 });

  // When custom voices are allowed, only models with allowCustom accept arbitrary IDs; free-text models keep their ID.
  expect(resolveSpeechVoice(eleven, 'custom_speaker_42', true)).toBe('custom_speaker_42');
  expect(resolveSpeechVoice(kokoro, 'custom_speaker_42', true)).toBe('af_heart');
  expect(resolveSpeechVoice(mockSpeech, 'default', false)).toBe('default');
  expect(sanitizeSpeechVoiceParameters(mockSpeech, { voice: 'default' }, false)).toEqual({ voice: 'default' });

  // GenerationParameters allows custom voice IDs on Cloud by default and falls back when customVoiceId is disabled.
  setCachedCloudDisklessMode(true);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(
      <GenerationParameters
        model={eleven}
        draft={{ values: {}, advanced: '{"voice":"custom_speaker_42"}' }}
        appearance="boxed"
        onChange={vi.fn()}
      />,
    ));
    expect(container.querySelector('.om-generation-summary')?.textContent).toContain('custom_speaker_42');

    setCloudFeatureOverridesForTest({ customVoiceId: false });
    await act(async () => root.render(
      <GenerationParameters
        model={eleven}
        draft={{ values: {}, advanced: '{"voice":"custom_speaker_42"}' }}
        appearance="boxed"
        onChange={vi.fn()}
      />,
    ));
    expect(container.querySelector('.om-generation-summary')?.textContent).toContain('Rachel');
    expect(container.querySelector('.om-generation-summary')?.textContent).not.toContain('custom_speaker_42');
  } finally {
    await act(async () => root.unmount());
    container.remove();
    setCloudFeatureOverridesForTest(null);
    setCachedCloudDisklessMode(null);
  }
});

it('renders a required Voice ID input in SoundParameters for compatible custom audio models', async () => {
  const base: Model = {
    id: 'custom-tts:tts-1',
    provider: 'custom-tts',
    modelId: 'tts-1',
    label: 'Custom TTS',
    modality: 'audio',
    mode: 'text-to-speech',
    source: 'custom',
  };
  const model: Model = { ...base, generationOptions: generationOptions(base) };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(
      <SoundParameters tabId="speech" model={model} draft={emptyParameters} onChange={vi.fn()} />,
    ));
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Voice ID"]');
    expect(input).not.toBeNull();
    expect(input?.placeholder).toBe('Enter voice ID');
    expect(container.textContent).toContain('Voice ID *');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

const gptImage2ProfiledModel: Model = (() => {
  const base: Model = {
    id: 'account:gpt-image-2',
    provider: 'account',
    modelId: 'gpt-image-2',
    label: 'GPT Image 2',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
    nativeOptions: {
      profiles: {
        generations: {
          profiles: [
            { aspect_ratio: '16:9', resolution: '2k' },
            { aspect_ratio: '1:1', resolution: '1k' },
            { aspect_ratio: '1:1', resolution: '2k' },
          ],
          default: { aspect_ratio: '16:9', resolution: '2k' },
        },
      },
    },
  };
  return { ...base, generationOptions: generationOptions(base) };
})();

it('shows a single duration directly while keeping multiple additional settings under More', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const render = async (modelId: string) => {
    const model: Model = {
      id: 'opendesign:' + modelId, modelId, provider: 'opendesign', label: modelId,
      modality: 'audio', mode: 'text-to-audio', source: 'live',
    };
    await act(async () => root.render(<GenerationParameters layout="image-dock" model={model}
      draft={emptyParameters} onChange={vi.fn()} batchCount={1} onBatchCountChange={vi.fn()}
      renderImagePicker={settings => settings.panel} />));
  };
  try {
    await render('elevenlabs-music-v2');
    expect(container.querySelector('[aria-label="Output count"]')).not.toBeNull();
    expect(container.querySelector('#generation-music_length_ms')).not.toBeNull();
    expect(container.querySelector('.om-image-settings-more')).toBeNull();
    await render('elevenlabs-sound-v3');
    expect(container.querySelector('.om-image-settings-more #generation-duration_seconds')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('edits ratio, compatible resolution and count in the same image settings panel', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  function Harness() {
    const [draft, setDraft] = useState(emptyParameters);
    const [count, setCount] = useState(1);
    return <GenerationParameters layout="image-dock" model={gptImage2ProfiledModel} draft={draft} onChange={setDraft}
      batchCount={count} onBatchCountChange={setCount} />;
  }
  try {
    await act(async () => root.render(<Harness />));
    const trigger = container.querySelector<HTMLButtonElement>('.om-image-settings-trigger')!;
    expect(trigger.getAttribute('aria-label')).toBe('Generation settings, 16:9, 2K, x1');
    await act(async () => trigger.click());
    const panel = document.querySelector('.om-image-settings-popover')!;
    const options = (name: string) => [
      ...panel.querySelectorAll<HTMLButtonElement>(`[role="group"][aria-label="${name}"] button, [role="listbox"][aria-label="${name}"] [role="option"]`),
    ];
    const pick = async (name: string, text: string) =>
      act(async () => options(name).find(button => button.textContent === text)!.click());
    for (const name of ['Aspect ratio', 'Resolution', 'Output count']) {
      const section = panel.querySelector(`[aria-label="${name}"]`)!.closest('.om-image-setting')!;
      expect(section.querySelector('.om-image-setting-head')?.textContent).toBe(name);
    }
    expect(options('Resolution').map(button => button.textContent)).toEqual(['2K']);
    await pick('Aspect ratio', '1:1');
    await pick('Resolution', '1K');
    await pick('Output count', '3');
    expect(document.querySelector('.om-image-settings-popover')).toBe(panel);
    expect(trigger.getAttribute('aria-label')).toBe('Generation settings, 1:1, 1K, x3');
    await pick('Aspect ratio', '16:9');
    expect(trigger.getAttribute('aria-label')).toBe('Generation settings, 16:9, 2K, x3');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

const seedanceQuickPickerModel: Model = (() => {
  const base: Model = {
    id: 'account:doubao-seedance-2-5-260628',
    provider: 'account',
    modelId: 'doubao-seedance-2-5-260628',
    label: 'Seedance 2.5',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    maxInputImages: 1,
    nativeOptions: {
      resolutions: { values: ['720p', '1080p', '2k'], default: '720p' },
      ratios: { values: ['16:9', '9:16'], default: '16:9' },
      durations: { values: [4, 5, 6], default: 5 },
      generateAudio: { default: true },
    },
  };
  return { ...base, generationOptions: generationOptions(base) };
})();

it('re-triggers locked resolution from an already-selected Select option and cleanly dismisses both Select and settings popover', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onChange = vi.fn();
  const onLocked = vi.fn();
  try {
    await act(async () => root.render(
      <GenerationParameters
        model={gptImage2ProfiledModel}
        draft={emptyParameters}
        appearance="boxed"
        isLockedResolution={value => value === '2k'}
        onLockedResolutionClick={onLocked}
        onChange={onChange}
      />,
    ));
    expect(container.querySelector('.om-generation-summary')?.textContent).toBe('16:9 · 2K');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-generation-summary')!.click());
    expect(document.querySelector('.om-generation-popover')).not.toBeNull();
    const resTrigger = document.querySelector<HTMLButtonElement>('.om-generation-popover [aria-label="Resolution"]')!;
    await act(async () => resTrigger.click());
    const lockedOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(el => el.textContent === '2K · Pro')!;
    expect(lockedOption).toBeTruthy();
    await act(async () => lockedOption.click());

    expect(onLocked).toHaveBeenCalledExactlyOnceWith('2k', '2K');
    expect(onChange).not.toHaveBeenCalled();
    expect(document.querySelector('.om-generation-popover')).toBeNull();
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(document.body.style.overflow).not.toBe('hidden');
    expect(document.documentElement.style.overflow).not.toBe('hidden');
    expect(container.hasAttribute('inert')).toBe(false);
    expect(container.getAttribute('aria-hidden')).not.toBe('true');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('auto-closes video resolution/ratio quick pickers, supports direct switching, and keeps Reset and Duration open', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onChange = vi.fn();
  const onLocked = vi.fn();
  try {
    await act(async () => root.render(
      <GenerationParameters
        model={seedanceQuickPickerModel}
        draft={{ values: { ratio: '9:16' }, advanced: '{}' }}
        isLockedResolution={value => value === '2k'}
        onLockedResolutionClick={onLocked}
        onChange={onChange}
      />,
    ));
    const ratioTrigger = container.querySelector<HTMLButtonElement>('button[aria-label="Aspect ratio"]')!;
    const videoResTrigger = container.querySelector<HTMLButtonElement>('button[aria-label="Resolution"]')!;
    const durationTrigger = container.querySelector<HTMLButtonElement>('button[aria-label="Duration"]')!;

    // Reset inside a quick picker clears the override without closing the popover.
    await act(async () => ratioTrigger.click());
    expect(document.querySelector('.om-ratio-popover')).not.toBeNull();
    const resetRatio = [...document.querySelectorAll<HTMLButtonElement>('.om-ratio-popover button')].find(el => el.textContent === 'Reset')!;
    await act(async () => resetRatio.click());
    expect(onChange).toHaveBeenLastCalledWith({ values: {}, advanced: '{}' });
    expect(document.querySelector('.om-ratio-popover')).not.toBeNull();

    // Switching directly from ratio popover to resolution popover leaves only the resolution popover mounted.
    await act(async () => videoResTrigger.click());
    expect(document.querySelector('.om-ratio-popover')).toBeNull();
    expect(document.querySelector('.om-choice-popover')).not.toBeNull();

    // Picking an unlocked resolution commits and auto-closes.
    const pill1080 = [...document.querySelectorAll<HTMLButtonElement>('.om-choice-popover [role="option"]')].find(el => el.textContent?.trim() === '1080p')!;
    await act(async () => pill1080.click());
    expect(onChange).toHaveBeenLastCalledWith({ values: { ratio: '9:16', resolution: '1080p' }, advanced: '{}' });
    expect(document.querySelector('.om-choice-popover')).toBeNull();

    // Picking a locked resolution triggers the gate and closes the quick picker.
    await act(async () => videoResTrigger.click());
    const pill2k = [...document.querySelectorAll<HTMLButtonElement>('.om-choice-popover [role="option"]')].find(el => el.textContent?.includes('2K'))!;
    await act(async () => pill2k.click());
    expect(onLocked).toHaveBeenCalledExactlyOnceWith('2k', '2K');
    expect(document.querySelector('.om-choice-popover')).toBeNull();

    // Picking an aspect ratio tile commits and auto-closes.
    await act(async () => ratioTrigger.click());
    const landscapeTile = [...document.querySelectorAll<HTMLButtonElement>('.om-ratio-popover .om-option-tile')].find(el => el.textContent?.includes('16:9'))!;
    await act(async () => landscapeTile.click());
    expect(onChange).toHaveBeenLastCalledWith({ values: { ratio: '16:9' }, advanced: '{}' });
    expect(document.querySelector('.om-ratio-popover')).toBeNull();

    // DurationControl commit keeps its quick picker open for iterative adjustment.
    await act(async () => durationTrigger.click());
    expect(document.querySelector('.om-duration-popover')).not.toBeNull();
    const dur6 = [...document.querySelectorAll<HTMLButtonElement>('.om-duration-popover .om-option-pill')].find(el => el.textContent?.trim() === '6s')!;
    await act(async () => dur6.click());
    expect(onChange).toHaveBeenLastCalledWith({ values: { ratio: '9:16', duration: 6 }, advanced: '{}' });
    expect(document.querySelector('.om-duration-popover')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('clears stale popover state when a quick picker field disappears and later returns', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onChange = vi.fn();
  try {
    await act(async () => root.render(
      <GenerationParameters model={seedanceQuickPickerModel} draft={emptyParameters} onChange={onChange} />,
    ));
    const ratioTrigger = container.querySelector<HTMLButtonElement>('button[aria-label="Aspect ratio"]')!;
    await act(async () => ratioTrigger.click());
    expect(document.querySelector('.om-ratio-popover')).not.toBeNull();
    await act(async () => root.render(
      <GenerationParameters model={seedanceQuickPickerModel} draft={emptyParameters} hasInputImage onChange={onChange} />,
    ));
    expect(document.querySelector('.om-ratio-popover')).toBeNull();
    await act(async () => root.render(
      <GenerationParameters model={seedanceQuickPickerModel} draft={emptyParameters} hasInputImage={false} onChange={onChange} />,
    ));
    expect(document.querySelector('.om-ratio-popover')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('passes the Year-End resolution hint entry from its exposure through its click to the resolution gate (v1 and v2)', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(BLACK_FRIDAY_STARTS_AT + 60_000);
  sentEvents.length = 0;
  v2.viewed.mockClear();
  v2.clicked.mockClear();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onLocked = vi.fn();
  try {
    await act(async () => root.render(
      <GenerationParameters model={gptImage2ProfiledModel} draft={emptyParameters} appearance="boxed"
        isLockedResolution={value => value === '2k'} onLockedResolutionClick={onLocked} onChange={vi.fn()} />,
    ));
    await act(async () => container.querySelector<HTMLButtonElement>('.om-generation-summary')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('.om-generation-popover [aria-label="Resolution"]')!.click());
    const hint = document.querySelector<HTMLButtonElement>('.om-resolution-yearend-hint');
    expect(hint).not.toBeNull();
    await vi.waitFor(() => expect(sentEvents.some(([event, props]) => event === 'surface_view' && props.touchpoint_id === 'ye_08')).toBe(true));
    const view = sentEvents.find(([event, props]) => event === 'surface_view' && props.touchpoint_id === 'ye_08')![1];
    expect(view).toMatchObject({ area: 'generation_params', element: 'upgrade', hook_id: 'studio_res_gate', plan_tier_target: 'pro', campaign_id: 'year_end_2026', entry_id: expect.any(String) });
    expect(v2.viewed).toHaveBeenCalledWith(
      { page: 'studio', area: 'asset_create', element: 'upgrade', hook_id: 'plan_tier_gate', entry_id: view.entry_id },
      { viewKey: view.entry_id },
    );
    await act(async () => hint!.click());
    await vi.waitFor(() => expect(sentEvents.some(([event, props]) => event === 'ui_click' && props.touchpoint_id === 'ye_08')).toBe(true));
    const click = sentEvents.find(([event, props]) => event === 'ui_click' && props.touchpoint_id === 'ye_08')![1];
    expect(click).toMatchObject({ area: 'generation_params', element: 'open_upgrade', entry_id: view.entry_id });
    expect(v2.clicked).toHaveBeenCalledWith({ page: 'studio', area: 'asset_create', element: 'upgrade', hook_id: 'plan_tier_gate', entry_id: view.entry_id }, {});
    // The gate it opens (touchpoint 11) reports its view and Pricing click under the same entry.
    expect(onLocked).toHaveBeenCalledExactlyOnceWith('2k', '2K', view.entry_id);
    // The click closes the popover and then rotates the entry: the closing hint does not report the new entry.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    expect(sentEvents.filter(([event, props]) => event === 'surface_view' && props.touchpoint_id === 'ye_08')).toHaveLength(1);
    expect(v2.viewed.mock.calls.filter(([props]) => (props as { area?: string }).area === 'asset_create')).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
  }
});

it('submits displayed default video parameters for happywan, Seedance 2.6, and Magi-2 while preserving overrides and auto duration', () => {
  const happywanBase: Model = {
    id: 'opendesign:happywan',
    provider: 'opendesign',
    modelId: 'happywan',
    label: 'HappyWan',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    nativeOptions: {
      durations: [5, -1, 2, 3, 4, ...Array.from({ length: 40 }, (_, i) => i + 6)],
      resolutions: ['720p', '480p', '1080p'],
      ratios: ['16:9', '9:16', '1:1'],
    },
  };
  const happywan: Model = { ...happywanBase, generationOptions: generationOptions(happywanBase) };
  expect(requestParameters(emptyParameters, happywan, false)).toEqual({
    ratio: '16:9',
    resolution: '720p',
    duration: 5,
  });

  // Envelope with sentinel default (-1) or null default still resolves and submits the displayed positive default.
  const happywanEnvelopeBase: Model = {
    ...happywanBase,
    nativeOptions: {
      supports_auto_duration: true,
      durations: { values: [5, -1, 2, 3, 4, 6, 7, 8, 9, 10], default: -1 },
      resolutions: { values: ['720p', '480p', '1080p'], default: null },
      ratios: { values: ['16:9', '9:16'], default: null },
    },
  };
  const happywanEnvelope: Model = { ...happywanEnvelopeBase, generationOptions: generationOptions(happywanEnvelopeBase) };
  expect(requestParameters(emptyParameters, happywanEnvelope, false)).toEqual({
    ratio: '16:9',
    resolution: '720p',
    duration: 5,
  });

  // Seedance 2.6 submits displayed 720p, 16:9, 5s, and audio toggle default when untouched; first-frame omits ratio.
  const seedance26Base: Model = {
    id: 'opendesign:doubao-seedance-2-6-261215',
    provider: 'opendesign',
    modelId: 'doubao-seedance-2-6-261215',
    label: 'Seedance 2.6',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    maxInputImages: 30,
    nativeOptions: {
      ratios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'],
      resolutions: ['720p', '1080p', '4K'],
      durations: { values: Array.from({ length: 27 }, (_, i) => i + 4), default: 5 },
      supports_auto_duration: false,
    },
  };
  const seedance26: Model = { ...seedance26Base, generationOptions: generationOptions(seedance26Base) };
  expect(requestParameters(emptyParameters, seedance26, false)).toEqual({
    ratio: '16:9',
    resolution: '720p',
    duration: 5,
    generate_audio: true,
  });
  expect(requestParameters(emptyParameters, seedance26, [{ role: 'first_frame' }])).toEqual({
    resolution: '720p',
    duration: 5,
    generate_audio: true,
  });

  // Magi-2 submits displayed 5s, 1080p, 16:9 without injecting generate_audio (always-on audio).
  const magi2Base: Model = {
    id: 'opendesign:magi-2',
    provider: 'opendesign',
    modelId: 'magi-2',
    label: 'Magi-2',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    nativeOptions: {
      ratios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
      resolutions: ['1080p'],
      durations: [5, 4, ...Array.from({ length: 25 }, (_, i) => i + 6)],
    },
  };
  const magi2: Model = { ...magi2Base, generationOptions: generationOptions(magi2Base) };
  expect(requestParameters(emptyParameters, magi2, false)).toEqual({
    ratio: '16:9',
    resolution: '1080p',
    duration: 5,
  });

  // User manual overrides and advanced JSON overrides win over displayed defaults.
  expect(requestParameters({ values: { duration: 10, resolution: '1080p' }, advanced: '{"ratio":"9:16","seed":42}' }, seedance26, false)).toEqual({
    ratio: '9:16',
    resolution: '1080p',
    duration: 10,
    generate_audio: true,
    seed: 42,
  });

  // Saved valid model.defaults are preserved rather than overwritten by field.default.
  const happywanSaved: Model = { ...happywan, defaults: { duration: 8, resolution: '1080p' } };
  expect(requestParameters(emptyParameters, happywanSaved, false)).toEqual({
    ratio: '16:9',
    resolution: '1080p',
    duration: 8,
  });

  // Explicit auto duration (-1) with a reference video is preserved when supports_auto_duration is true.
  const autoJsonDraft = { values: {}, advanced: '{"duration":-1,"videos":[{"asset_id":"vid_ref_1"}]}' };
  expect(requestParameters(autoJsonDraft, happywanEnvelope, false)).toEqual({
    duration: -1,
    videos: [{ asset_id: 'vid_ref_1' }],
    ratio: '16:9',
    resolution: '720p',
  });
  const autoValueDraft = sanitizeParameterDraft({ values: { duration: -1 }, advanced: '{"videos":[{"asset_id":"vid_ref_1"}]}' }, happywanEnvelope, false);
  expect(autoValueDraft.values.duration).toBe(-1);
  expect(requestParameters(autoValueDraft, happywanEnvelope, false)).toEqual({
    duration: -1,
    videos: [{ asset_id: 'vid_ref_1' }],
    ratio: '16:9',
    resolution: '720p',
  });

  // Non-allowlisted models declaring first_frame_requires_adaptive_ratio suppress fixed default ratio on first_frame,
  // while keeping ratio for text-to-video and reference images.
  const flaggedBase: Model = {
    id: 'opendesign:doubao-seedance-2-6-flash-261215',
    provider: 'opendesign',
    modelId: 'doubao-seedance-2-6-flash-261215',
    label: 'Seedance 2.6 Flash',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    maxInputImages: 10,
    nativeOptions: {
      first_frame_requires_adaptive_ratio: true,
      ratios: ['16:9', '9:16', 'adaptive'],
      resolutions: ['720p', '1080p'],
      durations: [5, 10],
    },
  };
  const flagged: Model = { ...flaggedBase, generationOptions: generationOptions(flaggedBase) };
  expect(requestParameters(emptyParameters, flagged, [{ role: 'first_frame' }])).toEqual({
    resolution: '720p',
    duration: 5,
  });
  expect(requestParameters(emptyParameters, flagged, false)).toEqual({
    ratio: '16:9',
    resolution: '720p',
    duration: 5,
  });
  expect(requestParameters(emptyParameters, flagged, [{ role: 'reference' }])).toEqual({
    ratio: '16:9',
    resolution: '720p',
    duration: 5,
  });
});
