// @vitest-environment jsdom
import { act, Activity, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AMR_VERIFIED_SPEECH_VOICES } from '../../../shared/amr-media-contract';
import type { LibraryAsset } from '../../../shared/asset-library';
import type { GenerationJob, Model } from '../../../shared/gateway';
import { defaultCapabilities } from '../../../shared/capability-registry';
import { findMediaStudio } from '../../../shared/studio-catalog';
import { I18nProvider, translate } from '../i18n/I18n';
import { languages } from '../i18n/messages';
import soundStudioUi from '../i18n/sound-studio-ui.json';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { resetAccountSummaryCacheForTest } from './AccountSettings';
import { subscribeEntitlementModal } from './entitlementModalBus';
import type { AssetDraft } from './AssetComposer';
import { studioDestination } from './creativeStudios';
import { CreativeWorkspace, type StudioCreation } from './CreativeWorkspace';
import { account, completeRedirect, loginRedirect, prepareRedirect } from '../../tests/guestLoginTestHarness';
import { clearGuestStudioAutoSubmit, clearPersistedStudioDraft, hasPendingGuestStudioAutoSubmit, readPersistedStudioDrafts } from './authRecoveryStore';
import { useMediaCatalog } from './useMediaCatalog';
import { preloadAssetsPageSubsurfaces } from './AssetsPage';
import { HomeSoundComposer } from './HomeSoundComposer';
import { withOptions, accountMusic, sunoMusic, falSfx, elevenSpeech, kokoroSpeech, makeAsset, makeBrowser, makeStudio } from './soundStudioTestFixtures';
import { guestMediaCatalog } from './guestMediaCatalog';
import { SoundSceneTabs } from './SoundSceneTabs';
import { SoundStudioWorkspace } from './SoundStudioWorkspace';
import {
  estimateSpeechSeconds,
  hasPromptTag,
  parseVoiceChoice,
  resolveSavedVoiceName,
  togglePromptTag,
  voiceCharacterDetail,
} from './soundPresets';
import { resolveVoicePreview } from './voicePreviews';
import { SOUND_TABS, classifyAudioTrackTab, isSfxModel } from './soundTabs';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!('ResizeObserver' in globalThis)) {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const assetRequestMock = vi.hoisted(() => vi.fn());
const chromeMocks = vi.hoisted(() => ({
  openModelSettings: vi.fn(),
  openProviderSettings: vi.fn(),
  openAccountSettings: vi.fn(),
  openSubscriptionSettings: vi.fn(),
}));

const startAccountLogin = vi.hoisted(() => vi.fn(async (_options: { entryId: string }) => undefined));
const soundLogin = {
  hookId: 'studio_generate', entryId: expect.any(String), studioId: 'sound', modality: 'audio', workType: 'none', onAuthCancel: expect.any(Function), onAuthSuccess: expect.any(Function),
};
vi.mock('./accountLogin', async importOriginal => ({
  ...await importOriginal<typeof import('./accountLogin')>(),
  startAccountLogin,
}));

vi.mock('./assetClient', () => ({
  assetRequest: assetRequestMock,
}));

vi.mock('./useMediaCatalog', () => ({ useMediaCatalog: vi.fn() }));

vi.mock('./WorkspaceFrame', () => ({
  useWorkspaceChrome: () => chromeMocks,
}));

describe('sound domain helpers', () => {
  it('toggles prompt tags idempotently across English and CJK', () => {
    expect(togglePromptTag('', 'soft piano')).toBe('soft piano');
    expect(togglePromptTag('warm intro', 'soft piano')).toBe('warm intro, soft piano');
    expect(hasPromptTag('warm intro, soft piano', 'soft piano')).toBe(true);
    expect(togglePromptTag('warm intro, soft piano', 'soft piano')).toBe('warm intro');
    expect(togglePromptTag('电影感', '轻柔钢琴', true)).toBe('电影感，轻柔钢琴');
    expect(togglePromptTag('电影感，轻柔钢琴', '轻柔钢琴', true)).toBe('电影感');
  });

  it.each([
    ['instrumental, no vocals', '. ', 'Soft piano.'],
    ['instrumental, no vocals', '?! ', 'Soft piano!'],
    ['instrumental, no vocals', '\n', 'Soft piano.\nKeep the beat.'],
    ['纯音乐、无人声', '。', '轻松背景。'],
    ['纯音乐、无人声', '！？', '轻松背景！'],
  ])('removes a leading tag and its separator from %s%s%s', (tag, separator, remainder) => {
    expect(togglePromptTag(tag + separator + remainder, tag)).toBe(remainder);
  });

  it('estimates speaking time for Latin and CJK text while accounting for speed', () => {
    expect(estimateSpeechSeconds('')).toBe(0);
    const normal = estimateSpeechSeconds('Build polished motion graphics quickly with OpenMotion Studio every day.');
    const fast = estimateSpeechSeconds('Build polished motion graphics quickly with OpenMotion Studio every day.', 2);
    expect(normal).toBeGreaterThan(fast);
    expect(estimateSpeechSeconds('欢迎使用开放设计工作室，现在即可快速生成专业旁白配音。')).toBeGreaterThanOrEqual(4);
  });

  it('parses gateway voices and resolves saved voice labels', () => {
    expect(parseVoiceChoice({ value: '21m00Tcm4TlvDq8ikWAM', label: 'Rachel · Female' })).toEqual({
      value: '21m00Tcm4TlvDq8ikWAM',
      name: 'Rachel',
      detail: 'Female',
      initials: 'RA',
    });
    expect(parseVoiceChoice({ value: 'af_heart', label: 'af_heart' })).toEqual({
      value: 'af_heart',
      name: 'Heart',
      detail: 'American · Female',
      initials: 'HE',
    });
    expect(resolveSavedVoiceName('21m00Tcm4TlvDq8ikWAM', elevenSpeech.id, [elevenSpeech])).toBe('Rachel');
    expect(resolveSavedVoiceName(undefined, elevenSpeech.id, [elevenSpeech], true)).toBe('Rachel');
    expect(resolveSavedVoiceName('af_heart', kokoroSpeech.id, [kokoroSpeech])).toBe('Heart');
    expect(resolveSavedVoiceName('custom_voice_99', elevenSpeech.id, [elevenSpeech])).toBe('custom_voice_99');
  });

  it('identifies dedicated SFX models and classifies audio tracks cleanly', () => {
    expect(isSfxModel(falSfx)).toBe(true);
    expect(isSfxModel(accountMusic)).toBe(false);
    expect(isSfxModel(sunoMusic)).toBe(false);
    const catalog = [accountMusic, sunoMusic, falSfx, elevenSpeech, kokoroSpeech];
    expect(classifyAudioTrackTab(accountMusic.id, catalog)).toBe('music');
    expect(classifyAudioTrackTab(falSfx.id, catalog)).toBe('sfx');
    expect(classifyAudioTrackTab(elevenSpeech.id, catalog)).toBe('speech');
    expect(classifyAudioTrackTab(undefined, catalog)).toBe('upload');
  });
});

describe('SoundSceneTabs', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it('renders all 7 peer tabs in one flat row with live and clickable muted Soon states', async () => {
    const onSelectTab = vi.fn();
    await act(async () => {
      root.render(
        <I18nProvider>
          <SoundSceneTabs activeTab="music" onSelectTab={onSelectTab} />
        </I18nProvider>,
      );
    });

    const buttons = [...host.querySelectorAll<HTMLButtonElement>('button[data-sound-tab]')];
    expect(buttons.map(b => b.dataset.soundTab)).toEqual([
      'music',
      'sfx',
      'speech',
      'voice-clone',
      'voice-changer',
      'dubbing',
      'stems',
    ]);
    expect(buttons.filter(b => b.dataset.status === 'live')).toHaveLength(3);
    expect(buttons.filter(b => b.dataset.status === 'soon')).toHaveLength(4);
    expect(buttons.every(b => !b.disabled)).toBe(true);

    const dubbingBtn = host.querySelector<HTMLButtonElement>('button[data-sound-tab="dubbing"]')!;
    await act(async () => { dubbingBtn.click(); });
    expect(onSelectTab).toHaveBeenCalledWith('dubbing');
  });
});

beforeAll(() => preloadAssetsPageSubsurfaces());

describe('SoundStudioWorkspace', () => {
  let host: HTMLDivElement;
  let root: Root;
  let playSpy: ReturnType<typeof vi.spyOn>;
  let pauseSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    assetRequestMock.mockReset();
    assetRequestMock.mockResolvedValue({
      job: {
        id: 'job-sound-1',
        state: 'running',
        modality: 'audio',
        prompt: 'Soft piano',
        model: { id: accountMusic.id, provider: 'account', label: 'ElevenLabs Music' },
        createdAt: Date.now(),
        updatedAt: Date.now(),
      } satisfies Partial<GenerationJob>,
    });
    playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    });
    pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('pause'));
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    setCloudFeatureOverridesForTest(null);
    setCachedCloudDisklessMode(null);
    playSpy.mockRestore();
    pauseSpy.mockRestore();
    vi.restoreAllMocks();
  });

  it.each([
    ['music', accountMusic, 'music', '30s', { duration: 30 }],
    ['sfx', falSfx, 'sound-effects', '5s', { duration_seconds: 5 }],
    ['speech', elevenSpeech, 'speech', 'George', { voice: 'JBFqnCBsd6RMkjVDRZzb' }],
  ] as const)('sends the selected %s parameters through the home audio composer', async (tab, model, capabilityId, option, expected) => {
    const studio = makeStudio(tab, model.id);
    studio.homeMediaControls = { mode: 'Audio generation', feature: tab, scrollRef: { current: null } };
    const onCreated = vi.fn();
    const onError = vi.fn();
    function Harness() {
      const [draft, setDraft] = useState<AssetDraft>({ prompt: 'Test prompt', modality: 'audio', references: [] });
      return <HomeSoundComposer studio={studio} active draft={draft} setDraft={setDraft}
        onCreated={onCreated} onError={onError} />;
    }
    await act(async () => root.render(<I18nProvider initialLocale="en"><Harness /></I18nProvider>));
    const trigger = host.querySelector<HTMLButtonElement>('.om-image-settings-trigger')!;
    await act(async () => trigger.click());
    const panel = document.querySelector('[data-home-sound-settings]')!;
    expect(panel.querySelector('.om-sound-prompt-tools')).toBeNull();
    const choice = [...panel.querySelectorAll<HTMLButtonElement>('.om-sound-pill, .om-sound-voice-select')]
      .find(button => button.textContent?.startsWith(option));
    await act(async () => choice!.click());
    expect(trigger.textContent).toContain(option);
    await act(async () => trigger.click());
    await act(async () => host.querySelector<HTMLButtonElement>('.om-dock-actions button')!.click());
    expect(onError).not.toHaveBeenCalled();
    expect(assetRequestMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'generate', modality: 'audio', capabilityId, model: model.id, mode: model.mode,
      prompt: 'Test prompt', parameters: expect.objectContaining(expected),
    }));
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'job-sound-1' }));
  });

  it('hydrates saved draft.parameters in HomeSoundComposer and delivers jobs when hidden inside React Activity', async () => {
    const studio = makeStudio('music', accountMusic.id);
    studio.draftKey = 'home-music/music';
    studio.homeMediaControls = { mode: 'Audio generation', feature: 'music', scrollRef: { current: null } };
    let resolveAudio!: (value: { job: GenerationJob }) => void;
    assetRequestMock.mockReturnValueOnce(new Promise(resolve => { resolveAudio = resolve; }));
    const onCreated = vi.fn();
    const onError = vi.fn();
    function Harness() {
      const [visible, setVisible] = useState(true);
      const [draft, setDraft] = useState<AssetDraft>({
        prompt: 'Warm piano',
        modality: 'audio',
        model: accountMusic.id,
        parameters: { duration: 30 },
        references: [],
      });
      return <>
        <button type="button" data-toggle-activity onClick={() => setVisible(v => !v)}>Toggle</button>
        <Activity mode={visible ? 'visible' : 'hidden'}>
          <HomeSoundComposer studio={studio} active={visible} draft={draft} setDraft={setDraft}
            onCreated={onCreated} onError={onError} />
        </Activity>
      </>;
    }
    await act(async () => root.render(<I18nProvider initialLocale="en"><Harness /></I18nProvider>));
    // Saved draft.parameters (duration: 30) must be hydrated immediately in the settings summary
    expect(host.querySelector<HTMLButtonElement>('.om-image-settings-trigger')?.textContent).toContain('30s');
    const submitBtn = host.querySelector<HTMLButtonElement>('.om-dock-actions button')!;
    await act(async () => submitBtn.click());
    expect(assetRequestMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'generate',
      modality: 'audio',
      model: accountMusic.id,
      parameters: expect.objectContaining({ duration: 30 }),
    }));
    // Hide inside <Activity mode="hidden"> while request is in flight
    await act(async () => host.querySelector<HTMLButtonElement>('[data-toggle-activity]')!.click());
    await act(async () => resolveAudio({
      job: {
        id: 'job-sound-activity',
        state: 'queued',
        modality: 'audio',
        prompt: 'Warm piano',
        model: { id: accountMusic.id, label: accountMusic.label, provider: accountMusic.provider },
        createdAt: 1,
        updatedAt: 1,
        phase: 'queued',
        assets: [],
        requestHash: 'h',
      } as unknown as GenerationJob,
    }));
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'job-sound-activity' }));
    // Show again: submitted prompt cleared; entering fresh text re-enables Send (not stuck busy)
    await act(async () => host.querySelector<HTMLButtonElement>('[data-toggle-activity]')!.click());
    const textarea = host.querySelector<HTMLTextAreaElement>('textarea:not([disabled])')!;
    expect(textarea.value).toBe('');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Gentle cello');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelector<HTMLButtonElement>('.om-dock-actions button')?.disabled).toBe(false);
  });

  async function renderSound(
    studio: StudioCreation,
    options: {
      active?: boolean;
      assets?: LibraryAsset[];
      jobs?: GenerationJob[];
      authRequired?: boolean;
      dataUndefined?: boolean;
      initialPrompt?: string;
      initialParameters?: Record<string, unknown>;
      locale?: 'en' | 'zh-CN';
      source?: 'all' | 'generated' | 'upload';
      query?: string;
      page?: number;
      onTrashAsset?: (id: string) => Promise<boolean>;
      onCancelJob?: (job: GenerationJob) => void;
      onNotify?: (msg: string) => void;
      onCreated?: (job: GenerationJob) => void;
    } = {},
  ) {
    let currentDraft: AssetDraft = {
      modality: 'audio',
      prompt: options.initialPrompt ?? '',
      ...(options.initialParameters ? { parameters: options.initialParameters } : {}),
      references: [],
    };
    let currentJobs: GenerationJob[] = options.jobs ?? [];
    let currentBrowser = {
      ...makeBrowser(options.assets ?? []),
      ...(options.authRequired !== undefined ? { authRequired: options.authRequired } : {}),
      ...(options.dataUndefined ? { data: undefined } : {}),
      ...(options.source !== undefined ? { source: options.source } : {}),
      ...(options.query !== undefined ? { query: options.query } : {}),
      ...(options.page !== undefined ? { page: options.page } : {}),
    };
    const setDraft = vi.fn((update: AssetDraft | ((prev: AssetDraft) => AssetDraft)) => {
      currentDraft = typeof update === 'function' ? update(currentDraft) : update;
      rerender();
    });
    const onTrashAsset = options.onTrashAsset ?? vi.fn(async () => true);
    const onCancelJob = options.onCancelJob ?? vi.fn();
    const onNotify = options.onNotify ?? vi.fn();
    const onCreated = options.onCreated ?? vi.fn();

    const renderTree = (activeFlag = options.active ?? true) => (
      <I18nProvider initialLocale={options.locale}>
        <SoundStudioWorkspace
          active={activeFlag}
          studio={studio}
          draft={currentDraft}
          setDraft={setDraft}
          browser={currentBrowser}
          jobs={currentJobs}
          uploading={false}
          updatingAssets={new Set()}
          mobileView="create"
          setMobileView={vi.fn()}
          onUploadClick={vi.fn()}
          onDropFiles={vi.fn()}
          onOpenAsset={vi.fn()}
          onTrashAsset={onTrashAsset}
          onCancelJob={onCancelJob}
          onRetrySave={vi.fn(async () => {})}
          onResumeJob={vi.fn(async () => {})}
          onViewJob={vi.fn()}
          onCreated={onCreated}
          onError={vi.fn()}
          onNotify={onNotify}
          onDownload={vi.fn()}
        />
      </I18nProvider>
    );

    const rerender = () => {
      root.render(renderTree());
    };

    await act(async () => {
      root.render(renderTree());
    });

    return {
      getDraft: () => currentDraft,
      browser: currentBrowser,
      onTrashAsset,
      onCancelJob,
      onNotify,
      onCreated,
      updateState: async (next: { assets?: LibraryAsset[]; jobs?: GenerationJob[]; query?: string; source?: string; page?: number }) => {
        if (next.query !== undefined) currentBrowser.query = next.query;
        if (next.source !== undefined) currentBrowser.source = next.source;
        if (next.page !== undefined) currentBrowser.page = next.page;
        if (next.assets !== undefined) {
          currentBrowser = {
            ...currentBrowser,
            data: { key: `audio|all|newest|${currentBrowser.page}`, assets: next.assets, total: next.assets.length, nextOffset: null },
          };
        }
        if (next.jobs !== undefined) currentJobs = next.jobs;
        await act(async () => {
          root.render(renderTree());
        });
      },
      setActive: async (next: boolean) => {
        await act(async () => {
          root.render(renderTree(next));
        });
      },
    };
  }

  it('keeps empty Music state lean with inline sample row, tags, duration presets and zero hero clutter', async () => {
    const studio = makeStudio('music');
    const { getDraft, onCreated } = await renderSound(studio, { assets: [] });

    // No noisy hero wall, no bottom billing/shortcut filler.
    expect(host.querySelector('.om-sound-hero-title')).toBeNull();
    expect(host.textContent).not.toContain('Press Ctrl+Enter');
    expect(host.textContent).not.toContain('Model usage is billed');

    // Core duration controls sit directly inside the left composer before Model picker.
    const thirtySec = [...host.querySelectorAll<HTMLButtonElement>('.om-sound-pill')].find(btn => btn.textContent === '30s')!;
    expect(thirtySec).toBeTruthy();
    await act(async () => { thirtySec.click(); });
    expect(thirtySec.getAttribute('aria-pressed')).toBe('true');

    // Toggle a mood tag into prompt.
    const pianoTag = [...host.querySelectorAll<HTMLButtonElement>('.om-sound-tag')].find(btn => btn.textContent?.includes('Soft piano'))!;
    await act(async () => { pianoTag.click(); });
    expect(getDraft().prompt).toBe('soft piano');

    // Submit with selected duration parameter.
    const submitBtn = host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
    expect(submitBtn.disabled).toBe(false);
    await act(async () => { submitBtn.click(); });

    expect(assetRequestMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'generate',
      modality: 'audio',
      prompt: 'soft piano',
      model: accountMusic.id,
      parameters: { duration: 30 },
    }));
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  it('routes Sound Effects strictly to SFX models with 2s/5s/10s + Loop and never falls back to music models', async () => {
    // Only OpenDesign + AtlasCloud configured (no fal): must NOT fall back to ElevenLabs Music or Suno v4!
    const unconfiguredSfx = makeStudio('sfx', null, ['account', 'atlascloud']);
    await renderSound(unconfiguredSfx, { assets: [] });

    expect(host.textContent).toContain('fal needs setup before generating.');
    expect(host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.disabled).toBe(true);
    // SFX duration pills are visible & explorable even before configuring fal.
    const pills = [...host.querySelectorAll<HTMLButtonElement>('.om-sound-pill')].map(b => b.textContent);
    expect(pills).toEqual(['Auto', '2s', '5s', '10s']);
    expect(host.querySelector('button[role="switch"][aria-label="Seamless loop"]')).not.toBeNull();

    // Now with fal configured: clicking an SFX starter loads cue + duration and submits cleanly.
    const configuredSfx = makeStudio('sfx', null, ['fal']);
    const { getDraft } = await renderSound(configuredSfx, { assets: [] });
    const useBtn = host.querySelector<HTMLButtonElement>('.om-sound-starter-row .om-sound-use-btn')!;
    await act(async () => { useBtn.click(); });
    expect(getDraft().prompt).toContain('Crisp glassy UI confirmation tap');

    const submitBtn = host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
    expect(submitBtn.disabled).toBe(false);
    await act(async () => { submitBtn.click(); });
    expect(assetRequestMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'generate',
      model: falSfx.id,
      parameters: expect.objectContaining({ duration_seconds: 2 }),
    }));
  });

  it('renders Text to Speech without duplicating voice cards on the right and adjusts duration by speed', async () => {
    const kokoroStudio = makeStudio('speech', kokoroSpeech.id);
    await renderSound(kokoroStudio, {
      assets: [],
      initialPrompt: 'With one workspace, your script, motion design and soundtrack stay in sync from draft to final cut.',
    });

    // Voice cards live solely in the left composer (never duplicated on the right).
    const rightStage = host.querySelector('.om-sound-stage')!;
    expect(rightStage.querySelectorAll('.om-sound-voice-card')).toHaveLength(0);
    expect(host.querySelectorAll('.om-sound-composer .om-sound-voice-card').length).toBeGreaterThanOrEqual(4);

    const estimateBefore = host.querySelector('.om-sound-estimate')!.textContent!;
    const speed12 = [...host.querySelectorAll<HTMLButtonElement>('.om-sound-pill')].find(btn => btn.textContent === '1.2x')!;
    await act(async () => { speed12.click(); });
    const estimateAfter = host.querySelector('.om-sound-estimate')!.textContent!;
    expect(Number(estimateAfter.replace(/\D/g, ''))).toBeLessThanOrEqual(Number(estimateBefore.replace(/\D/g, '')));
  });

  it('auditions Kokoro and ElevenLabs voices inline without generated assets or changing selection', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(new Uint8Array([0xff, 0xfb, 0x90, 0x00]), { status: 200, headers: { 'content-type': 'text/plain' } }),
    );
    const originalCreateObjectUrl = URL.createObjectURL;
    const originalRevokeObjectUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => `blob:test-${blob instanceof Blob ? blob.type : 'media'}`);
    URL.revokeObjectURL = vi.fn();

    try {
      const byteplusSpeech: Model = withOptions({
        id: 'account:byteplus-tts-2',
        provider: 'account',
        modelId: 'byteplus-tts-2',
        label: 'BytePlus Voice',
        modality: 'audio',
        mode: 'text-to-speech',
        source: 'live',
      });

      // 1. Kokoro voice cards balance female & male featured options without duplicating the model name badge.
      const kokoroStudio = makeStudio('speech', kokoroSpeech.id);
      await renderSound(kokoroStudio, { assets: [] });
      expect(host.querySelector('.om-sound-voice-model-badge')).toBeNull();
      const kokoroTexts = [...host.querySelectorAll('.om-sound-voice-card .om-sound-voice-select')].map(el => el.textContent ?? '');
      expect(kokoroTexts.some(text => text.includes('Female'))).toBe(true);
      expect(kokoroTexts.some(text => text.includes('Male'))).toBe(true);
      const previewAlloy = host.querySelector<HTMLButtonElement>('button[aria-label="Preview Alloy"]');
      expect(previewAlloy).not.toBeNull();
      const heartSelect = host.querySelector<HTMLButtonElement>('.om-sound-voice-card[data-selected="true"] .om-sound-voice-select')!;
      expect(heartSelect.textContent).toContain('Heart');
      await act(async () => { previewAlloy!.click(); });
      expect(host.querySelector('.om-sound-player-dock')).toBeNull();
      const kokoroAudio = host.querySelector<HTMLAudioElement>('.om-sound-voice-audio-host audio');
      expect(kokoroAudio?.getAttribute('src')).toBe('blob:test-audio/mp4');
      expect(host.querySelector('.om-sound-voice-card[data-selected="true"] .om-sound-voice-select')?.textContent).toContain('Heart');

      // 2. ElevenLabs voice cards expose all 6 official previews, cache repeat auditions, and keep the main Player Dock intact.
      const staleBackendEleven: Model = {
        ...elevenSpeech,
        generationOptions: {
          delivery: 'provider',
          fields: elevenSpeech.generationOptions!.fields.map(field => ({
            ...field,
            choices: field.choices?.map(({ value, label }) => ({ value, label })),
          })),
        },
      };
      const existingSpeechAsset = makeAsset('speech-keep-dock', { name: 'Existing VO' }, { model: staleBackendEleven.id, prompt: 'Keep dock open' });
      const elevenStudio = makeStudio('speech', staleBackendEleven.id, ['account'], [staleBackendEleven, byteplusSpeech, kokoroSpeech]);
      await renderSound(elevenStudio, { assets: [existingSpeechAsset] });
      expect(host.querySelector('.om-sound-voice-model-badge')).toBeNull();
      expect(host.querySelectorAll('.om-sound-voice-preview')).toHaveLength(6);
      // Start a library track so bottom Player Dock is visible, then audition a voice -> dock stays open!
      const rowPlay = host.querySelector<HTMLButtonElement>('.om-sound-track-row .om-sound-row-play')!;
      await act(async () => { rowPlay.click(); });
      expect(host.querySelector('.om-sound-player-dock')).not.toBeNull();
      const previewGeorge = host.querySelector<HTMLButtonElement>('button[aria-label="Preview George"]')!;
      await act(async () => { previewGeorge.click(); });
      expect(host.querySelector('.om-sound-player-dock')).not.toBeNull();
      expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('JBFqnCBsd6RMkjVDRZzb'), expect.anything());
      const georgeCallsBefore = fetchMock.mock.calls.filter(c => String(c[0]).includes('JBFqnCBsd6RMkjVDRZzb')).length;
      const elevenAudio = host.querySelector<HTMLAudioElement>('.om-sound-voice-audio-host audio');
      expect(elevenAudio?.getAttribute('src')).toBe('blob:test-audio/mpeg');
      // Switching to Rachel and back to George reuses the cached Blob URL without re-fetching George.
      const previewRachel = host.querySelector<HTMLButtonElement>('button[aria-label="Preview Rachel"]')!;
      await act(async () => { previewRachel.click(); });
      await act(async () => { previewGeorge.click(); });
      const georgeCallsAfter = fetchMock.mock.calls.filter(c => String(c[0]).includes('JBFqnCBsd6RMkjVDRZzb')).length;
      expect(georgeCallsAfter).toBe(georgeCallsBefore);
      // Selecting another voice never pops a redundant Reset icon in the Voice header.
      const georgeSelect = [...host.querySelectorAll<HTMLButtonElement>('.om-sound-voice-select')].find(b => b.textContent?.includes('George'))!;
      await act(async () => { georgeSelect.click(); });
      expect(host.querySelector('button[aria-label="Reset Speech voice"]')).toBeNull();

      // 3. BytePlus exposes its 10 Cloud API preset voices in the multi-column grid and plays Vivi's bundled audition sample inline.
      expect(resolveVoicePreview(byteplusSpeech, 'zh_female_vv_uranus_bigtts')?.blobSource).toBe(true);
      expect(resolveVoicePreview(byteplusSpeech, 'zh_female_unlisted_voice')).toBeUndefined();
      const byteplusStudio = makeStudio('speech', byteplusSpeech.id, ['account'], [byteplusSpeech]);
      await renderSound(byteplusStudio, { assets: [] });
      expect(host.querySelector('.om-sound-voice-grid')?.getAttribute('data-columns')).toBeNull();
      expect(host.querySelectorAll('.om-sound-voice-card').length).toBeGreaterThan(1);
      const previewVivi = host.querySelector<HTMLButtonElement>('button[aria-label="Preview Vivi"]');
      expect(previewVivi).not.toBeNull();
      await act(async () => { previewVivi!.click(); });
      const viviAudio = host.querySelector<HTMLAudioElement>('.om-sound-voice-audio-host audio');
      expect(viviAudio?.getAttribute('src')).toBe('blob:test-audio/mp4');

      // 4. Single-voice speech models still collapse the voice grid to a full-width single column.
      const singleVoiceByteplus: Model = {
        ...byteplusSpeech,
        generationOptions: {
          delivery: 'provider',
          fields: byteplusSpeech.generationOptions!.fields.map(field =>
            field.key === 'voice' ? { ...field, choices: field.choices?.slice(0, 1) } : field),
        },
      };
      const singleVoiceStudio = makeStudio('speech', singleVoiceByteplus.id, ['account'], [singleVoiceByteplus]);
      await renderSound(singleVoiceStudio, { assets: [] });
      expect(host.querySelector('.om-sound-voice-grid')?.getAttribute('data-columns')).toBe('1');
    } finally {
      fetchMock.mockRestore();
      URL.createObjectURL = originalCreateObjectUrl;
      URL.revokeObjectURL = originalRevokeObjectUrl;
    }
  });

  it.each([
    { tab: 'music', model: accountMusic, prompt: 'A 15-second electronic track', parameters: { duration: 15 } },
    { tab: 'speech', model: elevenSpeech, prompt: 'Welcome to OpenMotion', parameters: { voice: 'JBFqnCBsd6RMkjVDRZzb' } },
  ] as const)('recreates the selected audio version from details in the $tab composer', async ({ tab, model, prompt, parameters }) => {
    const studio = makeStudio('music', accountMusic.id);
    vi.mocked(useMediaCatalog).mockReturnValue(studio.catalog);
    const asset = makeAsset('recreate-detail', {}, { audioKind: tab, model: model.id, prompt, parameters, waveform: [0.5, 0.8] });
    asset.versions.push({ ...asset.versions[0], id: 'v2', audioKind: 'music', model: accountMusic.id, prompt: 'Current version', parameters: { duration: 60 } });
    asset.currentVersionId = 'v2';
    const createJob = assetRequestMock.getMockImplementation()!;
    assetRequestMock.mockImplementation(async input => {
      if (input.action === 'list') return { assets: [asset], total: 1, nextOffset: null };
      if (input.action === 'get') return { asset };
      if (input.action === 'jobs') return { jobs: [] };
      return createJob(input);
    });

    function Workspace() {
      const [destination, setDestination] = useState(studio.destination);
      const drafts = useRef(new Map<string, AssetDraft>());
      return <CreativeWorkspace active destination={destination} drafts={drafts} visit={0} hasProject={false} skill={null}
        onNavigate={setDestination} onOpenStudio={setDestination} onExplore={vi.fn()} onCollection={vi.fn()} />;
    }

    try {
      await act(async () => root.render(<I18nProvider><Workspace /></I18nProvider>));
      const openDetails = () => host.querySelector<HTMLButtonElement>('.om-sound-track-row button[aria-label="Asset details"]');
      await act(async () => vi.waitFor(() => expect(openDetails()).not.toBeNull()));
      const composer = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Asset prompt"]')!;
      const durationButton = (value: string) => [...host.querySelectorAll<HTMLButtonElement>('.om-sound-pill')].find(button => button.textContent === value);
      await act(async () => {
        const input = composer();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'Unrelated music draft');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        durationButton('30s')!.click();
      });
      expect(composer().value).toBe('Unrelated music draft');
      expect(durationButton('30s')?.getAttribute('aria-pressed')).toBe('true');

      await act(async () => openDetails()!.click());
      const detail = host.querySelector('.om-asset-workspace')!;
      expect(detail.querySelector('.om-asset-provenance p')?.textContent).toBe('Current version');
      await act(async () => [...detail.querySelectorAll<HTMLButtonElement>('.om-asset-version')].find(button => button.querySelector('strong')?.textContent === 'V1')!.click());
      expect(detail.querySelector('.om-asset-provenance p')?.textContent).toBe(prompt);
      await act(async () => [...detail.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Recreate')!.click());

      expect(host.querySelector('.om-asset-workspace')).toBeNull();
      expect(composer().value).toBe(prompt);
      if (tab === 'music') expect(durationButton('15s')?.getAttribute('aria-pressed')).toBe('true');
      const generate = host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
      expect(generate.textContent).toContain(tab === 'music' ? 'Generate music' : 'Generate speech');
      await act(async () => generate.click());
      expect(assetRequestMock).toHaveBeenCalledWith(expect.objectContaining({
        action: 'generate', prompt, model: model.id, parameters: expect.objectContaining(parameters),
      }));
    } finally {
      clearPersistedStudioDraft('sound/music');
      clearPersistedStudioDraft('sound/speech');
    }
  });

  it('filters audio tracks by domain, copies asset refs, reuses cross-tab settings, and hides empty starters when populated', async () => {
    const musicAsset = makeAsset('music-1', { name: 'Sunrise Score' }, { model: accountMusic.id, prompt: 'Warm piano sunrise' });
    const sfxAsset = makeAsset('sfx-1', { name: 'UI Click' }, { model: falSfx.id, prompt: 'Crisp glass tap', parameters: { duration_seconds: 2, loop: true } });
    const speechAsset = makeAsset('speech-1', { name: 'Launch VO' }, { model: elevenSpeech.id, prompt: 'Welcome to OpenMotion', parameters: { voice: '21m00Tcm4TlvDq8ikWAM' } });

    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

    const studio = makeStudio('music');
    const { onNotify, onTrashAsset, setActive } = await renderSound(studio, {
      assets: [musicAsset, sfxAsset, speechAsset],
    });

    // Populated workspace shows zero starter/inspiration sections and hides noisy V1 on single-version tracks.
    expect(host.querySelector('.om-sound-starters')).toBeNull();
    expect(host.querySelectorAll('.om-sound-track-row')).toHaveLength(3);
    expect(host.textContent).not.toContain('V1');
    // Meaningful acoustic badges appear (Voice name, Loop).
    expect(host.textContent).toContain('Rachel');
    expect(host.textContent).toContain('Loop');

    // Filter to Speech only.
    const speechFilter = [...host.querySelectorAll<HTMLButtonElement>('.om-sound-source-tabs button')].find(b => b.textContent === 'Speech')!;
    await act(async () => { speechFilter.click(); });
    expect(host.querySelectorAll('.om-sound-track-row')).toHaveLength(1);
    expect(host.querySelector('.om-sound-row-title')?.textContent).toBe('Launch VO');

    // Open overflow menu -> Copy pinned asset reference.
    const moreBtn = host.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!;
    await act(async () => { moreBtn.click(); });
    const copyItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el => el.textContent?.includes('Copy asset reference'))!;
    expect(copyItem).toBeTruthy();
    await act(async () => { copyItem.click(); });
    expect(writeText).toHaveBeenCalledWith('speech-1/v1');
    expect(onNotify).toHaveBeenCalledWith('Asset reference copied');

    // Reuse Speech track while in Music tab -> switches via selectSoundTab with prompt & parameters.
    const reuseBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Recreate"]')!;
    await act(async () => { reuseBtn.click(); });
    expect(studio.selectSoundTab).toHaveBeenCalledWith(
      'speech',
      expect.objectContaining({ prompt: 'Welcome to OpenMotion', model: elevenSpeech.id, parameters: { voice: '21m00Tcm4TlvDq8ikWAM' } }),
      elevenSpeech.id,
    );

    // Play track -> lean player dock opens with playback-only controls + voice/model subtitle,
    // supports click-to-locate, auto-pauses when workspace hides, and closes when track is trashed.
    const playBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Play Launch VO"]')!;
    await act(async () => { playBtn.click(); });
    const dock = host.querySelector('.om-sound-player-dock')!;
    expect(dock).not.toBeNull();
    expect(dock.querySelector('.om-sound-dock-subtitle')?.textContent).toContain('Rachel');
    expect(dock.querySelector('button[aria-label="Copy asset reference"]')).toBeNull();
    expect(dock.querySelector('button[aria-label="Asset details"]')).toBeNull();
    expect(dock.querySelector('button[aria-label="Reuse prompt"]')).toBeNull();
    expect(dock.querySelector('a[aria-label="Download"]')).toBeNull();
    expect(dock.querySelector('button[aria-label$="loop playback"]')).toBeNull();
    expect(dock.querySelector('button[aria-label="Playback speed"]')).not.toBeNull();
    expect(dock.querySelector('button[aria-label="Close player"]')).not.toBeNull();
    expect(playSpy).toHaveBeenCalled();

    // Row duration stays fixed to total duration while playing so the waveform column never shifts.
    expect(host.querySelector('.om-sound-row-duration')?.textContent).toBe('00:18');

    const locateBtn = dock.querySelector<HTMLButtonElement>('button[aria-label="Locate Launch VO"]')!;
    expect(locateBtn).not.toBeNull();
    await act(async () => { locateBtn.click(); });
    expect(host.querySelector('.om-sound-track-row[data-located="true"]')?.textContent).toContain('Launch VO');

    pauseSpy.mockClear();
    await setActive(false);
    expect(pauseSpy).toHaveBeenCalled();
    await setActive(true);

    // Open overflow menu -> Move to trash.
    await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click(); });
    const trashItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el => el.textContent?.includes('Move to trash'))!;
    expect(trashItem).toBeTruthy();
    await act(async () => { trashItem.click(); });
    expect(onTrashAsset).toHaveBeenCalledWith('speech-1');
    expect(host.querySelector('.om-sound-player-dock')).toBeNull();
  });

  it('promotes speech voice as a chip (even when legacy records omitted default voice) and omits raw byte noise in rows', async () => {
    const generatedSpeech = makeAsset(
      'speech-meta-1',
      { name: 'Today is a good day' },
      {
        source: 'generated',
        model: elevenSpeech.id,
        prompt: 'Today is a good day',
        bytes: 469_811,
        parameters: {},
      },
    );
    const uploadedAudio = makeAsset(
      'upload-meta-1',
      { name: 'soundtrack.m4a' },
      {
        source: 'upload',
        model: undefined,
        prompt: undefined,
        bytes: 469_811,
        parameters: undefined,
      },
    );

    const studio = makeStudio('speech', elevenSpeech.id);
    await renderSound(studio, { assets: [generatedSpeech, uploadedAudio] });

    const rows = [...host.querySelectorAll('.om-sound-track-row')];
    expect(rows).toHaveLength(2);
    const generatedRow = rows[0]!;
    const uploadedRow = rows[1]!;

    expect(generatedRow.querySelector('.om-sound-row-title')?.textContent).toBe('Today is a good day');
    // Voice chip resolves model default voice even for legacy empty-parameter records.
    expect(generatedRow.querySelector('.om-sound-voice-chip')?.textContent).toBe('Rachel');
    expect(generatedRow.querySelector('.om-sound-row-source')?.textContent).toBe('ElevenLabs V3');
    // Raw byte counts belong in details, not cluttered into list rows; day group avoids repeating date.
    const generatedDesc = generatedRow.querySelector('.om-sound-row-desc')?.textContent ?? '';
    const uploadedDesc = uploadedRow.querySelector('.om-sound-row-desc')?.textContent ?? '';
    expect(generatedDesc).not.toContain('KB');
    expect(generatedDesc).not.toContain('Today is a good day');
    expect(generatedDesc).toBe(uploadedDesc);
    // Mixed generated + uploaded tracks expose the Source filter and Upload type option.
    expect(host.querySelector('[aria-label="Source"]')).not.toBeNull();
    expect([...host.querySelectorAll('.om-sound-source-tabs button')].some(b => b.textContent === 'Local upload')).toBe(true);
  });

  it('renders an in-place generating waveform row, morphs seamlessly to the completed track with playhead, and resets incompatible filters', async () => {
    const now = Date.now();
    const runningJob: GenerationJob = {
      id: 'job-speech-live',
      state: 'running',
      modality: 'audio',
      prompt: 'Welcome to OpenMotion Studio.',
      model: { id: elevenSpeech.id, provider: 'account', label: elevenSpeech.label },
      parameters: { voice: '21m00Tcm4TlvDq8ikWAM' },
      createdAt: now,
      updatedAt: now,
    };
    assetRequestMock.mockResolvedValueOnce({ job: runningJob });

    const studio = makeStudio('speech', elevenSpeech.id);
    const { browser, onCancelJob, getDraft, updateState } = await renderSound(studio, {
      assets: [makeAsset('older-1', { name: 'Older score', createdAt: now - 86_400_000, updatedAt: now - 86_400_000 }, { createdAt: now - 86_400_000 })],
      initialPrompt: 'Welcome to OpenMotion Studio.',
      source: 'upload',
      query: 'stale',
      page: 1,
    });

    // Activate incompatible Music filter before submitting Speech.
    const musicFilter = [...host.querySelectorAll<HTMLButtonElement>('.om-sound-source-tabs button')].find(b => b.textContent === 'Music')!;
    await act(async () => { musicFilter.click(); });
    expect(musicFilter.getAttribute('aria-pressed')).toBe('true');

    // Submit Speech generation.
    const submitBtn = host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
    await act(async () => { submitBtn.click(); });

    // Incompatible filters/query/page auto-reset, and prompt stays intact for rapid re-rolls.
    const allFilter = [...host.querySelectorAll<HTMLButtonElement>('.om-sound-source-tabs button')].find(b => b.textContent === 'All')!;
    expect(allFilter.getAttribute('aria-pressed')).toBe('true');
    expect(browser.setSource).toHaveBeenCalledWith('all');
    expect(browser.setQuery).toHaveBeenCalledWith('');
    expect(browser.setPage).toHaveBeenCalledWith(0);
    expect(getDraft().prompt).toBe('Welcome to OpenMotion Studio.');

    // Parent pushes the accepted running job into the unified stream.
    await updateState({ jobs: [runningJob], query: '', source: 'all', page: 0 });
    const genRow = host.querySelector('.om-sound-generating-row')!;
    expect(genRow).not.toBeNull();
    expect(genRow.querySelector('.om-sound-row-spinner')).not.toBeNull();
    expect(genRow.querySelector('.om-sound-wave-generating')).not.toBeNull();
    expect(genRow.textContent).toContain('Rachel');
    expect(genRow.textContent).toContain('ElevenLabs V3');
    expect(host.querySelectorAll('.om-sound-day-group').length).toBeGreaterThanOrEqual(1);

    // Busy-requeued job shows reassuring status badge while keeping Cancel active, and concurrency-queued job shows slot-wait copy.
    const queuedBusyJob: GenerationJob = { ...runningJob, state: 'queued', phase: 'queued_busy', updatedAt: now + 500 };
    await updateState({ jobs: [queuedBusyJob] });
    const busyRow = host.querySelector('.om-sound-generating-row')!;
    expect(busyRow.querySelector('[role="status"]')?.textContent).toBe('Service busy · retrying automatically…');
    expect([...busyRow.querySelectorAll<HTMLButtonElement>('button')].some(b => b.textContent === 'Cancel')).toBe(true);

    const prevFetch = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-in', plan: 'pro', billingUnavailable: false })));
    try {
      const queuedConcurrencyJob: GenerationJob = { ...queuedBusyJob, queueReason: 'concurrency_limit', updatedAt: now + 600 };
      await updateState({ jobs: [queuedConcurrencyJob] });
      const concurrencyRow = host.querySelector('.om-sound-generating-row')!;
      expect(concurrencyRow.querySelector('[role="status"]')?.textContent).toBe('Queued · waiting for slot…');
      expect(host.querySelector('[data-testid="concurrency-queue-upgrade-bar"]')).toBeNull();
    } finally {
      globalThis.fetch = prevFetch;
    }

    // Restore running job and verify Cancel action calls onCancelJob.
    await updateState({ jobs: [runningJob] });
    const cancelBtn = [...host.querySelectorAll<HTMLButtonElement>('.om-sound-generating-row button')].find(b => b.textContent === 'Cancel')!;
    await act(async () => { cancelBtn.click(); });
    expect(onCancelJob).toHaveBeenCalledWith(runningJob);

    // Completion without a saved output still shows a saving row, with Cancel hidden.
    const completedJob: GenerationJob = {
      ...runningJob,
      state: 'completed',
      updatedAt: now + 2000,
      libraryAssets: [{ assetId: 'speech-new', versionId: 'v1' }],
    };
    await updateState({ jobs: [{ ...completedJob, libraryAssets: [] }] });
    expect(host.querySelector('.om-sound-generating-row')).not.toBeNull();
    expect([...host.querySelectorAll<HTMLButtonElement>('.om-sound-generating-row button')].some(b => b.textContent === 'Cancel')).toBe(false);
    await updateState({ jobs: [completedJob], query: 'missing', assets: [] });
    expect(host.querySelector('.om-sound-generating-row')).toBeNull();
    expect(host.textContent).toContain('No matching assets');

    // Library refreshes with saved track -> generating row disappears cleanly (0 duplicates) and playable row shows New badge.
    const newAsset = makeAsset(
      'speech-new',
      { name: 'Welcome to OpenMotion Studio', createdAt: now + 2000, updatedAt: now + 2000 },
      {
        createdAt: now + 2000,
        model: elevenSpeech.id,
        prompt: 'Welcome to OpenMotion Studio.',
        parameters: { voice: '21m00Tcm4TlvDq8ikWAM' },
      },
    );
    await updateState({ jobs: [completedJob], assets: [newAsset], query: '' });
    expect(host.querySelector('.om-sound-generating-row')).toBeNull();
    const rows = host.querySelectorAll('.om-sound-track-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.getAttribute('data-fresh')).toBe('true');
    expect(rows[0]!.textContent).toContain('New');

    // Playing the track renders the vertical playhead line inside its waveform.
    const playBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Play Welcome to OpenMotion Studio"]')!;
    await act(async () => { playBtn.click(); });
    expect(host.querySelector('.om-sound-waveform-btn[data-active="true"] rect.om-sound-playhead')).not.toBeNull();
  });

  it('transitions failed session jobs inline with guidance, expandable details, Recreate, and Delete while keeping old failed history out of the stream', async () => {
    const now = Date.now();
    const oldFailedJob: GenerationJob = {
      id: 'job-old-failed',
      state: 'failed',
      modality: 'audio',
      prompt: 'Old failed task from yesterday',
      error: 'Old timeout',
      model: { id: accountMusic.id, provider: 'account', label: accountMusic.label },
      createdAt: now - 86_400_000,
      updatedAt: now - 86_400_000,
    };
    const runningJob: GenerationJob = {
      id: 'job-live-fail',
      state: 'running',
      modality: 'audio',
      prompt: 'Dramatic thunder clap in canyon',
      model: { id: falSfx.id, provider: 'fal', label: falSfx.label },
      parameters: { duration_seconds: 5, loop: false },
      createdAt: now,
      updatedAt: now,
    };

    const studio = makeStudio('sfx', falSfx.id);
    const { updateState } = await renderSound(studio, {
      assets: [makeAsset('keep-1')],
      jobs: [oldFailedJob, runningJob],
    });

    // Old historical failure stays out of the live stream; active running job appears in-place.
    expect(host.querySelector('.om-sound-failed-row')).toBeNull();
    expect(host.querySelector('.om-sound-generating-row')).not.toBeNull();

    // Active job fails -> transitions smoothly in-place to compact failed row.
    const failedJob: GenerationJob = {
      ...runningJob,
      state: 'failed',
      error: 'Provider rate limit exceeded',
      updatedAt: now + 3000,
    };
    await updateState({ jobs: [oldFailedJob, failedJob], assets: [], query: 'unrelated' });
    expect(host.querySelector('.om-sound-failed-row')).toBeNull();
    expect(host.textContent).toContain('No matching assets');
    await updateState({ query: 'THUNDER' });

    expect(host.querySelector('.om-sound-generating-row')).toBeNull();
    const failedRow = host.querySelector('.om-sound-failed-row')!;
    expect(failedRow).not.toBeNull();
    expect(failedRow.querySelector('.om-sound-failed-pill')?.textContent).toContain('Failed');
    expect(failedRow.textContent).toContain('Try again, or adjust your prompt and settings.');
    expect(failedRow.textContent).toContain('Dramatic thunder clap in canyon');

    // Expand error details on demand.
    expect(failedRow.querySelector('.om-sound-failed-detail')).toBeNull();
    const infoBtn = failedRow.querySelector<HTMLButtonElement>('button[aria-label="Failure details"]')!;
    await act(async () => { infoBtn.click(); });
    expect(failedRow.querySelector('.om-sound-failed-detail')?.textContent).toContain('Provider rate limit exceeded');

    // Recreate reloads the failed prompt & model/params into the composer.
    const recreateBtn = failedRow.querySelector<HTMLButtonElement>('button[aria-label="Recreate"]')!;
    await act(async () => { recreateBtn.click(); });
    expect(studio.chooseModel).toHaveBeenCalledWith(falSfx.id);

    // Delete dismisses the failed row cleanly from the stream.
    const deleteBtn = [...failedRow.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('Delete'))!;
    await act(async () => { deleteBtn.click(); });
    expect(host.querySelector('.om-sound-failed-row')).toBeNull();
  });

  it('renders focused Input -> Output capability schematic on Soon tabs and pivots cleanly to active tabs', async () => {
    const soonTabs = SOUND_TABS.filter(tab => tab.status === 'soon');
    expect(soonTabs.map(t => t.id)).toEqual(['voice-clone', 'voice-changer', 'dubbing', 'stems']);

    for (const tab of soonTabs) {
      const studio = makeStudio(tab.id);
      await renderSound(studio, { assets: [makeAsset('a1')] });

      // No dead/disabled left composer form.
      expect(host.querySelector('.om-sound-composer')).toBeNull();
      // Narrow screens (<800px) must keep the stage visible on Soon tabs even when mobileView defaults to "create".
      const rootEl = host.querySelector<HTMLElement>('.om-sound-studio')!;
      expect(rootEl.dataset.soonTab).toBe('true');
      expect(rootEl.dataset.mobileView).toBe('library');
      // 3-node visual pipeline rendered cleanly.
      expect(host.querySelectorAll('.om-sound-pipeline-node')).toHaveLength(3);
      expect(host.querySelector('.om-sound-soon-title')?.textContent).toBe(tab.label);
      expect(host.querySelector<HTMLAnchorElement>('.om-sound-soon-footer .om-coming-soon-actions a')?.href).toBe('https://github.com/nexu-io/open-design');

      // Clicking pivot CTA routes to nearest live tab.
      const pivotBtn = host.querySelector<HTMLButtonElement>('.om-sound-soon-footer button')!;
      await act(async () => { pivotBtn.click(); });
      expect(studio.selectSoundTab).toHaveBeenCalledWith(tab.pivotTab);
    }

    const fs = await import('node:fs');
    const path = await import('node:path');
    const css = fs.readFileSync(path.resolve(__dirname, './soundStudio.css'), 'utf8');
    expect(css).toContain('.om-sound-studio[data-mobile-view="create"]:not([data-soon-tab="true"]) .om-sound-stage');
  });

  it('hides redundant Advanced JSON panels for built-in audio models and keeps Custom voice ID inline inside the Voice card', async () => {
    // 1. Built-in Music, SFX, and Speech models (including OpenDesign Cloud music) render zero Advanced/JSON sections.
    const cloudMusic: Model = withOptions({
      id: 'opendesign:elevenlabs-music-v2',
      provider: 'opendesign',
      modelId: 'elevenlabs-music-v2',
      label: 'ElevenLabs Music',
      modality: 'audio',
      mode: 'text-to-audio',
      source: 'builtin',
    });
    for (const [tab, modelId, extraModels] of [
      ['music', accountMusic.id, undefined],
      ['music', cloudMusic.id, [cloudMusic]],
      ['music', sunoMusic.id, undefined],
      ['sfx', falSfx.id, undefined],
      ['speech', kokoroSpeech.id, undefined],
      ['speech', elevenSpeech.id, undefined],
    ] as const) {
      const studio = makeStudio(tab, modelId, ['account', 'opendesign', 'atlascloud', 'fal'], extraModels ? [...extraModels] : undefined);
      await renderSound(studio, { assets: [] });
      expect(host.querySelector('.om-sound-advanced'), `${tab}:${modelId}`).toBeNull();
      expect(host.querySelector('textarea[aria-label="Model parameters"]'), `${tab}:${modelId}`).toBeNull();
    }

    // 2. OpenDesign Speech exposes Custom voice ID inline inside the Voice section (collapsed until expanded).
    const elevenStudio = makeStudio('speech', elevenSpeech.id);
    await renderSound(elevenStudio, { assets: [], initialPrompt: 'Custom voice check.' });
    expect(host.querySelector('input[aria-label="Custom voice ID"]')).toBeNull();
    const toggleCustom = host.querySelector<HTMLButtonElement>('.om-sound-custom-voice-toggle')!;
    expect(toggleCustom).not.toBeNull();
    await act(async () => { toggleCustom.click(); });

    const customInput = host.querySelector<HTMLInputElement>('input[aria-label="Custom voice ID"]')!;
    expect(customInput).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(customInput, 'custom_speaker_42');
      customInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.textContent).toContain('Custom voice');

    const submitBtn = host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
    await act(async () => { submitBtn.click(); });
    expect(assetRequestMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'generate',
      model: elevenSpeech.id,
      parameters: expect.objectContaining({ voice: 'custom_speaker_42' }),
    }));

    // Selecting a preset voice card collapses the custom voice box cleanly.
    const rachelCard = host.querySelector<HTMLButtonElement>('.om-sound-voice-select')!;
    await act(async () => { rachelCard.click(); });
    expect(host.querySelector('input[aria-label="Custom voice ID"]')).toBeNull();

    // 3. Unknown third-party BYOK model without structured fields retains the raw JSON fallback,
    // and editing or clearing raw JSON never leaves sticky values behind.
    const customByokSpeech: Model = {
      id: 'fal:custom/tts-v1',
      provider: 'fal',
      modelId: 'custom/tts-v1',
      label: 'Custom TTS',
      modality: 'audio',
      mode: 'text-to-speech',
      source: 'manual',
    };
    const byokStudio = makeStudio('speech', customByokSpeech.id, ['fal'], [customByokSpeech]);
    await renderSound(byokStudio, { assets: [], initialPrompt: 'Raw JSON test.' });
    expect(host.querySelector('.om-sound-advanced')).not.toBeNull();
    const jsonBox = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Model parameters"]')!;
    expect(jsonBox).not.toBeNull();

    const setTextarea = async (value: string) => {
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
        setter.call(jsonBox, value);
        jsonBox.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };

    await setTextarea('{"speed": 1.2}');
    await setTextarea('{"speed": 1.5}');
    assetRequestMock.mockClear();
    await act(async () => { host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click(); });
    expect(assetRequestMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'generate',
      model: customByokSpeech.id,
      parameters: { speed: 1.5 },
    }));

    await setTextarea('{}');
    assetRequestMock.mockClear();
    await act(async () => { host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click(); });
    expect(assetRequestMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'generate',
      model: customByokSpeech.id,
      parameters: {},
    }));
  });

  it('translates every speech control label and option in each locale', () => {
    const labels = defaultCapabilities.find(item => item.id === 'speech')!.input.controls!
      .flatMap(control => [control.label, ...control.choices.map(choice => choice.label)]);
    expect(labels).toContain('Delivery emotion');
    for (const [locale, entries] of Object.entries(soundStudioUi)) {
      for (const label of labels) expect(entries, `${locale}: ${label}`).toHaveProperty([label]);
    }
  });

  it('translates every built-in speech picker voice detail in each locale', () => {
    const kokoro = kokoroSpeech.generationOptions?.fields.find(field => field.key === 'voice');
    expect(kokoro?.choices?.length).toBeGreaterThan(0);
    const choices = [...Object.values(AMR_VERIFIED_SPEECH_VOICES).flat(), ...kokoro!.choices!];
    const details = new Set(choices.map(choice => {
      const { value, detail } = parseVoiceChoice(choice);
      return voiceCharacterDetail(value, detail);
    }));
    for (const [locale, entries] of Object.entries(soundStudioUi)) {
      for (const detail of details) expect(entries, `${locale}: ${detail}`).toHaveProperty([detail]);
    }
    expect([...details].map(detail => translate('zh-CN', detail))).toEqual(
      expect.arrayContaining(['中文女声', '中文男声', '英文女声', '英文男声']),
    );
  });

  it('localizes the built-in audio parameters and voice descriptions in Chinese', () => {
    const models = [...guestMediaCatalog.models.filter(model => model.modality === 'audio'), sunoMusic, falSfx, kokoroSpeech];
    const labels = new Set<string>();
    for (const model of models) {
      for (const field of model.generationOptions?.fields ?? []) {
        labels.add(field.label);
        for (const choice of field.choices ?? []) {
          if (field.key === 'voice') {
            const { value, detail } = parseVoiceChoice(choice);
            labels.add(detail);
            labels.add(voiceCharacterDetail(value, detail));
          } else {
            labels.add(choice.label);
          }
        }
      }
    }
    expect(labels).toContain('Prompt influence');
    expect(labels).toContain('English female');
    for (const label of labels) {
      if (label) expect(translate('zh-CN', label), label).toMatch(/[一-鿿]/);
    }
  });

  it('keeps Sound Studio translations complete across all supported locales without invalid terminology', () => {
    const baseKeys = Object.keys(soundStudioUi['zh-CN']).sort();
    for (const { locale } of languages) {
      if (locale === 'en') continue;
      const entries = soundStudioUi[locale as keyof typeof soundStudioUi];
      expect(Object.keys(entries).sort(), locale).toEqual(baseKeys);
      for (const [source, value] of Object.entries(entries)) {
        const samples = typeof value === 'string' ? [value] : Object.values(value);
        const expectedPlaceholders = [...source.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
        for (const text of samples) {
          expect(text.trim(), `${locale}: ${source}`).not.toBe('');
          const actualPlaceholders = [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
          expect(actualPlaceholders, `${locale}: ${source}`).toEqual(expectedPlaceholders);
          if (locale === 'zh-CN') expect(text, source).not.toContain('工程');
        }
      }
    }
    expect(translate('en', '{count} tracks', { count: 1 })).toBe('1 track');
    expect(translate('en', '{count} tracks', { count: 3 })).toBe('3 tracks');
    expect(translate('zh-CN', 'Sound effects')).toBe('音效与拟音');
    expect(translate('zh-CN', 'Voice cloning')).toBe('声音克隆');
    expect(translate('zh-CN', 'Voice changer')).toBe('变声');
    expect(translate('zh-CN', 'Dubbing')).toBe('翻译配音');
    expect(translate('zh-CN', 'Isolate & stems')).toBe('分离与降噪');
    expect(translate('zh-CN', 'New')).toBe('新');
    expect(translate('zh-CN', 'More actions')).toBe('更多操作');
  });

  it('hides redundant Source filter when only AI tracks exist, opens details from row info, and shows per-type starters on empty category tabs', async () => {
    const speechAsset = makeAsset('speech-only-1', { name: 'Launch VO' }, { model: elevenSpeech.id, prompt: 'Welcome to OpenMotion', parameters: {} });
    const studio = makeStudio('speech', elevenSpeech.id);
    const onOpenAsset = vi.fn();

    // Render directly with onOpenAsset spy to verify row-info click opens details cleanly.
    const browser = makeBrowser([speechAsset]);
    await act(async () => {
      root.render(
        <I18nProvider>
          <SoundStudioWorkspace
            active
            studio={studio}
            draft={{ modality: 'audio', prompt: '', references: [] }}
            setDraft={vi.fn()}
            browser={browser}
            jobs={[]}
            uploading={false}
            updatingAssets={new Set()}
            mobileView="library"
            setMobileView={vi.fn()}
            onUploadClick={vi.fn()}
            onDropFiles={vi.fn()}
            onOpenAsset={onOpenAsset}
            onTrashAsset={vi.fn(async () => true)}
            onCancelJob={vi.fn()}
            onRetrySave={vi.fn(async () => {})}
            onResumeJob={vi.fn(async () => {})}
            onViewJob={vi.fn()}
            onCreated={vi.fn()}
            onError={vi.fn()}
            onNotify={vi.fn()}
            onDownload={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    // Zero uploaded tracks -> hide redundant Source filter dropdown.
    expect(host.querySelector('[aria-label="Source"]')).toBeNull();

    // Clicking the track info block opens asset details directly.
    const infoBtn = host.querySelector<HTMLButtonElement>('.om-sound-row-info-btn')!;
    expect(infoBtn).not.toBeNull();
    await act(async () => { infoBtn.click(); });
    expect(onOpenAsset).toHaveBeenCalledWith(speechAsset);

    // Switching to an empty Music filter surfaces Music starters rather than a dead empty state,
    // and clicking Use forwards the prompt through selectSoundTab so draftKey switches preserve it.
    const musicFilter = [...host.querySelectorAll<HTMLButtonElement>('.om-sound-source-tabs button')].find(b => b.textContent === 'Music')!;
    await act(async () => { musicFilter.click(); });
    expect(host.querySelector('.om-sound-starters')).not.toBeNull();
    expect(host.querySelector('.om-sound-sample-row')).not.toBeNull();
    const musicUseBtn = host.querySelector<HTMLButtonElement>('.om-sound-sample-row .om-sound-use-btn')!;
    await act(async () => { musicUseBtn.click(); });
    expect(studio.selectSoundTab).toHaveBeenCalledWith(
      'music',
      expect.objectContaining({ modality: 'audio', prompt: expect.stringContaining('soft piano') }),
    );

    // Switching to an empty SFX filter from the Speech tab forwards both cue and SFX parameters to the SFX model.
    const sfxFilter = [...host.querySelectorAll<HTMLButtonElement>('.om-sound-source-tabs button')].find(b => b.textContent === 'Sound effects')!;
    await act(async () => { sfxFilter.click(); });
    const sfxUseBtn = host.querySelector<HTMLButtonElement>('.om-sound-starter-row .om-sound-use-btn')!;
    await act(async () => { sfxUseBtn.click(); });
    expect(studio.selectSoundTab).toHaveBeenCalledWith(
      'sfx',
      expect.objectContaining({
        modality: 'audio',
        prompt: expect.stringContaining('Crisp glassy UI confirmation tap'),
        model: falSfx.id,
        parameters: expect.objectContaining({ duration_seconds: 2 }),
      }),
      falSfx.id,
    );

    // Persisted audioKind overrides ID-only fallback even for opaque model IDs without catalog entries.
    expect(classifyAudioTrackTab('opendesign:acme/narrator-v2', undefined, 'generated', 'speech')).toBe('speech');
    expect(classifyAudioTrackTab('opendesign:acme/impact-v1', undefined, 'generated', 'sfx')).toBe('sfx');
  });

  it.each([
    ['music', accountMusic],
    ['sfx', falSfx],
    ['speech', elevenSpeech],
  ] as const)('shows the cloud subscription gate instead of setup for %s', async (tab, sourceModel) => {
    const id = 'opendesign:' + sourceModel.modelId;
    const studio = makeStudio(tab, id, []);
    const provider = { id: 'opendesign', label: 'OpenDesign', enabled: true, configured: true, available: false,
      credentialSource: 'environment' as const, verification: 'verified' as const, mediaEntitlement: 'not-included' as const, plan: 'free' };
    const cachedModel = { ...sourceModel, id, provider: provider.id };
    chromeMocks.openSubscriptionSettings.mockClear();
    for (const models of [[], [cachedModel]]) {
      studio.catalog.catalog = { mode: 'opendesign', models, status: { providers: [provider], routes: {}, capabilities: [], agents: [] } };
      await renderSound(studio, { assets: [], initialPrompt: 'A short audio clip' });
      expect(host.querySelector('[data-testid="sound-studio-free-gate"]')).toBeNull();
      expect(host.textContent).not.toMatch(/needs setup before generating|Configure a .*provider|This task’s model is unavailable/);
      if (models.length === 0) {
        expect(host.querySelector('button[aria-label="Generation model"]')).toBeNull();
      } else {
        expect(host.querySelector('button[aria-label="Generation model"]')).not.toBeNull();
      }
      expect(host.querySelector('.om-sound-param-card, .om-sound-advanced')).toBeNull();
      const submit = host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
      expect(submit.disabled).toBe(true);
      await act(async () => {
        submit.click();
        host.querySelector('textarea')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }));
      });
    }
    expect(assetRequestMock).not.toHaveBeenCalled();
  });

  it.each(['plus', 'local', 'guest'] as const)('keeps the Sound Studio model and its %s behavior', async plan => {
    const provider = {
      id: 'opendesign', label: 'OpenDesign', enabled: true,
      available: plan === 'plus', configured: plan !== 'local',
      credentialSource: plan === 'local' ? 'none' as const : 'environment' as const,
      verification: 'verified' as const, mediaEntitlement: plan === 'plus' ? 'included' as const : undefined,
    };
    const model = { ...accountMusic, id: 'opendesign:' + accountMusic.modelId, provider: provider.id };
    const studio = makeStudio('music', model.id, []);
    studio.guestPreview = plan === 'guest';
    studio.catalog.catalog = {
      mode: plan === 'local' ? undefined : 'opendesign',
      models: [model], status: { providers: [provider], routes: {}, capabilities: [], agents: [] },
    };
    await renderSound(studio, { assets: [], initialPrompt: 'A short audio clip' });

    expect(host.querySelector('[data-testid="sound-studio-free-gate"]')).toBeNull();
    expect(host.querySelector('button[aria-label="Generation model"]')).not.toBeNull();
    const submit = host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
    expect(submit.disabled).toBe(plan !== 'plus');
    if (plan === 'local') expect(host.textContent).toContain('OpenDesign needs setup before generating.');
    if (plan === 'plus') {
      expect(host.querySelector('.om-sound-param-card, .om-sound-advanced')).not.toBeNull();
      await act(async () => submit.click());
      expect(assetRequestMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'generate', model: model.id }));
    }
  });

  it('signs in directly from the SFX generate shortcut and keeps the cue for auto-submit', async () => {
    setCachedCloudDisklessMode(true);
    const studio = makeStudio('sfx', falSfx.id);
    studio.guestPreview = true;
    const modal = vi.fn();
    const unsubscribe = subscribeEntitlementModal(modal);
    const prompt = 'A crisp glass tap';
    startAccountLogin.mockClear();
    try {
      await renderSound(studio, { initialPrompt: prompt });
      await act(async () => {
        host.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }));
      });
      expect(startAccountLogin).toHaveBeenCalledExactlyOnceWith(soundLogin);
      expect(modal).not.toHaveBeenCalled();
      expect(assetRequestMock).not.toHaveBeenCalled();
      expect(readPersistedStudioDrafts()['sound/sfx']?.prompt).toBe(prompt);
      expect(hasPendingGuestStudioAutoSubmit('sound/sfx')).toBe(true);
    } finally {
      unsubscribe();
      clearGuestStudioAutoSubmit('sound/sfx');
      clearPersistedStudioDraft('sound/sfx');
      startAccountLogin.mockClear();
    }
  });

  it.each(['music', 'sfx', 'speech'] as const)('disables %s generation when a free account has no compatible models', async tab => {
    setCachedCloudDisklessMode(true);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ state: 'signed-in', plan: 'free' }));
    const modal = vi.fn();
    const unsubscribe = subscribeEntitlementModal(modal);
    const studio = makeStudio(tab, null, [], []);
    studio.catalog.catalog = {
      mode: 'opendesign',
      models: [],
      status: { routes: {}, capabilities: [], agents: [], providers: [{
        id: 'opendesign', label: 'OpenDesign', enabled: true, configured: true,
        credentialSource: 'environment', verification: 'verified', available: true,
      }] },
    };
    try {
      await renderSound(studio, { assets: [], initialPrompt: 'A short audio clip' });
      expect(host.textContent).toContain('No models available');
      const submit = host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
      expect(submit.disabled).toBe(true);
      await act(async () => {
        submit.click();
        host.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
      });
      expect(modal).not.toHaveBeenCalled();
      expect(assetRequestMock).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it('honors hosted audio entitlement ahead of the cached account summary and guest fallback', async () => {
    setCachedCloudDisklessMode(true);
    let signedIn = true;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(
      signedIn ? { state: 'signed-in', plan: 'free' } : { state: 'signed-out' },
    ));
    const modal = vi.fn();
    const unsubscribe = subscribeEntitlementModal(modal);
    const model = { ...accountMusic, id: 'opendesign:' + accountMusic.modelId, provider: 'opendesign' };
    const studio = makeStudio('music', model.id, []);
    const setCatalog = (mediaEntitlement: 'included' | 'not-included', failed = false) => {
      studio.catalog = { ...studio.catalog, failed, catalog: {
        mode: 'opendesign',
        models: [model],
        status: { routes: {}, capabilities: [], agents: [], providers: [{
          id: 'opendesign', label: 'OpenDesign', enabled: true, configured: true,
          credentialSource: 'environment', verification: 'verified',
          available: mediaEntitlement === 'included', mediaEntitlement,
        }] },
      } };
    };
    const options = { assets: [], initialPrompt: 'A short audio clip' };
    const submit = () => host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
    try {
      setCatalog('not-included');
      await renderSound(studio, options);
      expect(host.querySelector('[data-testid="sound-studio-free-gate"]')).toBeNull();
      expect(submit().disabled).toBe(true);
      await act(async () => {
        submit().click();
        host.querySelector('textarea')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }));
      });
      expect(modal).not.toHaveBeenCalled();
      expect(assetRequestMock).not.toHaveBeenCalled();

      setCatalog('not-included', true);
      await renderSound(studio, options);
      expect(host.textContent).toContain('Retry loading models');
      expect(host.querySelector('[data-testid="sound-studio-free-gate"]')).toBeNull();

      setCatalog('included');
      await renderSound(studio, options);
      expect(submit().disabled).toBe(false);
      await act(async () => submit().click());
      expect(assetRequestMock).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: 'generate', model: model.id }), 'sound');
      expect(modal).not.toHaveBeenCalled();

      signedIn = false;
      await act(async () => {
        resetAccountSummaryCacheForTest();
        window.dispatchEvent(new Event('motion:account-changed'));
      });
      setCatalog('not-included');
      await renderSound(studio, options);
      expect(host.textContent).toContain('Sign in with OpenDesign to continue.');
      expect(host.querySelector('[data-testid="sound-studio-free-gate"]')).toBeNull();
      expect(host.textContent).not.toContain('This task’s model is unavailable');
      const guideSignIn = host.querySelector<HTMLButtonElement>('[data-guest-model-guide="true"] button')!;
      await act(async () => guideSignIn.click());
      expect(modal).toHaveBeenCalledExactlyOnceWith({
        mode: 'guest',
        hookId: 'studio_generate',
        entryId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
      });
      expect(startAccountLogin).not.toHaveBeenCalled();

      modal.mockClear();
      await act(async () => submit().click());
      expect(startAccountLogin).toHaveBeenCalledExactlyOnceWith(soundLogin);
      expect(hasPendingGuestStudioAutoSubmit('sound/music')).toBe(true);
      expect(modal).not.toHaveBeenCalled();
      expect(assetRequestMock).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
      sessionStorage.clear();
      startAccountLogin.mockClear();
      await act(async () => resetAccountSummaryCacheForTest());
    }
  });

  it.each([false, true])('disarms on guest back-navigation and resumes only the confirmed sound model (changed: %s)', async changed => {
    setCachedCloudDisklessMode(true);
    resetAccountSummaryCacheForTest();
    setCloudAuthHint('guest');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(() => {}));
    const modal = vi.fn();
    const unsubscribe = subscribeEntitlementModal(modal);
    const prompt = 'Warm vinyl lo-fi loop';
    const studio = makeStudio('music', accountMusic.id);
    studio.guestPreview = false;
    startAccountLogin.mockClear();
    try {
      await renderSound(studio, { assets: [], initialPrompt: prompt });
      const submitButton = host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
      expect(submitButton.disabled).toBe(false);
      await act(async () => submitButton.click());
      expect(startAccountLogin).toHaveBeenCalledExactlyOnceWith(soundLogin);
      expect(submitButton.disabled).toBe(true);
      expect(modal).not.toHaveBeenCalled();
      expect(assetRequestMock).not.toHaveBeenCalled();
      expect(readPersistedStudioDrafts()['sound/music']?.prompt).toBe(prompt);
      expect(hasPendingGuestStudioAutoSubmit('sound/music')).toBe(true);

      // Simulating Browser Back as a fresh guest mount keeps the draft but disarms auto-submit so an unrelated sign-in does not generate.
      await act(async () => { root.unmount(); });
      root = createRoot(host);
      await renderSound(studio, { assets: [], initialPrompt: prompt });
      expect(hasPendingGuestStudioAutoSubmit('sound/music')).toBe(false);
      expect(readPersistedStudioDrafts()['sound/music']?.prompt).toBe(prompt);

      // Clicking Generate again and returning signed in after full unmount/remount auto-submits once.
      startAccountLogin.mockClear();
      await act(async () => host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
      expect(startAccountLogin).toHaveBeenCalledOnce();
      expect(hasPendingGuestStudioAutoSubmit('sound/music')).toBe(true);

      await act(async () => { root.unmount(); });
      root = createRoot(host);
      fetchSpy.mockImplementation(async () => Response.json({ ...account, state: 'signed-in', plan: 'plus' }));
      resetAccountSummaryCacheForTest();
      setCloudAuthHint('authenticated');
      prepareRedirect(startAccountLogin.mock.calls[0][0].entryId);
      await completeRedirect();
      const restoredPrompt = readPersistedStudioDrafts<AssetDraft>()['sound/music']?.prompt ?? '';
      await renderSound(changed ? makeStudio('music', sunoMusic.id) : studio, { assets: [], initialPrompt: restoredPrompt });
      if (changed) expect(assetRequestMock).not.toHaveBeenCalled();
      else expect(assetRequestMock).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        action: 'generate', modality: 'audio', prompt, model: accountMusic.id,
      }), 'sound');
      expect(hasPendingGuestStudioAutoSubmit('sound/music')).toBe(false);
    } finally {
      fetchSpy.mockRestore();
      unsubscribe();
      clearGuestStudioAutoSubmit('sound/music');
      clearPersistedStudioDraft('sound/music');
      startAccountLogin.mockClear();
      setCloudAuthHint(null);
      setCachedCloudDisklessMode(null);
      await act(async () => resetAccountSummaryCacheForTest());
    }
  });

  it('preserves a non-default speech voice when the model catalog arrives after mount during login auto-submit', async () => {
    setCachedCloudDisklessMode(true);
    resetAccountSummaryCacheForTest();
    setCloudAuthHint('authenticated');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ ...account, state: 'signed-in', plan: 'plus' }));
    const voiceField = elevenSpeech.generationOptions?.fields.find(field => field.key === 'voice');
    const nonDefaultVoice = voiceField?.choices?.find(choice => choice.value !== voiceField.default)?.value ?? voiceField?.choices?.[1]?.value;
    expect(nonDefaultVoice).toBeTruthy();
    const prompt = 'Welcome to OpenGame audio studio.';
    const { armGuestStudioAutoSubmit } = await import('./authRecoveryStore');
    const pendingStudio = { ...makeStudio('speech', elevenSpeech.id), catalog: { catalog: undefined, failed: false, retry: vi.fn() } };
    armGuestStudioAutoSubmit('sound/speech', elevenSpeech.id);
    await loginRedirect('sound/speech');
    try {
      const rendered = await renderSound(pendingStudio, {
        assets: [],
        initialPrompt: prompt,
        initialParameters: { voice: nonDefaultVoice },
      });
      expect(assetRequestMock).not.toHaveBeenCalled();

      const loadedStudio = makeStudio('speech', elevenSpeech.id);
      await act(async () => {
        root.render(
          <I18nProvider>
            <SoundStudioWorkspace
              active
              studio={loadedStudio}
              draft={rendered.getDraft()}
              setDraft={vi.fn()}
              browser={makeBrowser([])}
              jobs={[]}
              uploading={false}
              updatingAssets={new Set()}
              mobileView="create"
              setMobileView={vi.fn()}
              onUploadClick={vi.fn()}
              onDropFiles={vi.fn()}
              onOpenAsset={vi.fn()}
              onTrashAsset={vi.fn(async () => true)}
              onCancelJob={vi.fn()}
              onRetrySave={vi.fn(async () => {})}
              onResumeJob={vi.fn(async () => {})}
              onCreated={vi.fn()}
              onError={vi.fn()}
              onNotify={vi.fn()}
              onDownload={vi.fn()}
            />
          </I18nProvider>,
        );
      });
      expect(assetRequestMock).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        action: 'generate',
        modality: 'audio',
        prompt,
        model: elevenSpeech.id,
        parameters: expect.objectContaining({ voice: nonDefaultVoice }),
      }), 'sound');
      expect(hasPendingGuestStudioAutoSubmit('sound/speech')).toBe(false);
    } finally {
      fetchSpy.mockRestore();
      clearGuestStudioAutoSubmit('sound/speech');
      clearPersistedStudioDraft('sound/speech');
      setCloudAuthHint(null);
      setCachedCloudDisklessMode(null);
      await act(async () => resetAccountSummaryCacheForTest());
    }
  });

  it.each([true, false])('preserves the selected speech voice through guest sign-in when switching models (%s)', async (switchModels) => {
    const sarahVoice = elevenSpeech.generationOptions?.fields
      .find(field => field.key === 'voice')?.choices
      ?.find(choice => choice.label === 'Sarah') ?? { value: 'EXAVITQu4vr4xnSDxMaL', label: 'Sarah' };
    const secondSpeech: Model = {
      ...kokoroSpeech,
      id: 'account:byteplus-tts',
      provider: 'account',
      modelId: 'byteplus-tts',
      label: 'BytePlus Speech',
      generationOptions: {
        delivery: 'provider',
        fields: [{
          key: 'voice',
          label: 'Voice',
          kind: 'choice',
          default: 'byteplus_default',
          choices: [
            { value: 'byteplus_default', label: 'Default' },
            { value: 'byteplus_mindy', label: 'Mindy' },
          ],
        }],
      },
    };
    const draftKey = 'home-music/speech';
    const prompt = 'Welcome back to OpenDesign studio.';
    const makeHomeSpeechStudio = (selectedId: string, onChoose: (id: string | null) => void, guestPreview: boolean): StudioCreation => {
      const base = makeStudio('speech', selectedId);
      return {
        ...base,
        draftKey,
        guestPreview,
        chooseModel: onChoose,
        catalog: {
          ...base.catalog,
          catalog: {
            ...base.catalog.catalog!,
            models: [elevenSpeech, secondSpeech],
          },
        },
        homeMediaControls: { mode: 'Audio generation', feature: 'speech', scrollRef: { current: null } },
      };
    };

    setCachedCloudDisklessMode(true);
    resetAccountSummaryCacheForTest();
    setCloudAuthHint('guest');
    let fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ state: 'signed-out', authenticated: false }));
    try {
      function GuestHarness() {
        const [selectedModel, setSelectedModel] = useState<string>(elevenSpeech.id);
        const [draft, setDraft] = useState<AssetDraft>({
          prompt,
          modality: 'audio',
          model: elevenSpeech.id,
          references: [],
        });
        const studio = makeHomeSpeechStudio(selectedModel, next => { if (next) setSelectedModel(next); }, true);
        return <>
          <button type="button" data-select-eleven onClick={() => setSelectedModel(elevenSpeech.id)}>Eleven</button>
          <HomeSoundComposer studio={studio} active draft={draft} setDraft={setDraft}
            onCreated={vi.fn()} onError={vi.fn()} />
        </>;
      }
      await act(async () => root.render(<I18nProvider initialLocale="en"><GuestHarness /></I18nProvider>));

      // 1. Open settings on ElevenLabs and pick Sarah.
      const trigger = () => host.querySelector<HTMLButtonElement>('.om-image-settings-trigger')!;
      const selectVoice = async (label: string) => {
        if (!document.querySelector('[data-home-sound-settings]')) {
          await act(async () => trigger().click());
        }
        const panel = document.querySelector('[data-home-sound-settings]')!;
        const choice = [...panel.querySelectorAll<HTMLButtonElement>('.om-sound-pill, .om-sound-voice-select')]
          .find(button => button.textContent?.includes(label));
        expect(choice, `voice option ${label}`).toBeTruthy();
        await act(async () => choice!.click());
      };
      await selectVoice(sarahVoice.label);
      if (document.querySelector('[data-home-sound-settings]')) {
        await act(async () => trigger().click());
      }

      if (switchModels) {
        // 2. Switch to BytePlus, pick Mindy, then switch back to ElevenLabs.
        const pickModel = async (label: string) => {
          if (!document.querySelector('[data-home-sound-settings]')) {
            await act(async () => trigger().click());
          }
          const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="option"], button')]
            .find(el => el.textContent?.includes(label) && !el.closest('.om-dock-model-slot'));
          expect(item, `model option ${label}`).toBeTruthy();
          await act(async () => item!.click());
        };
        await pickModel('BytePlus Speech');
        await selectVoice('Mindy');
        await pickModel(elevenSpeech.label);
        if (document.querySelector('[data-home-sound-settings]')) {
          await act(async () => trigger().click());
        }
      }

      // 3. Submit as guest (persists draft and arms guest auto-submit).
      await act(async () => host.querySelector<HTMLButtonElement>('.om-dock-actions button')!.click());
      expect(assetRequestMock).not.toHaveBeenCalled();
      const persisted = readPersistedStudioDrafts<AssetDraft>()[draftKey];
      expect(persisted?.model).toBe(elevenSpeech.id);
      expect(persisted?.parameters?.voice).toBe(sarahVoice.value);

      // 4. Complete sign-in and remount hydrated HomeSoundComposer from persisted draft.
      await act(async () => root.unmount());
      root = createRoot(host);
      fetchSpy.mockRestore();
      fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ ...account, authenticated: true, state: 'signed-in', plan: 'plus' }));
      resetAccountSummaryCacheForTest();
      setCloudAuthHint('authenticated');
      await loginRedirect(draftKey);
      function SignedInHarness() {
        const [selectedModel, setSelectedModel] = useState<string>(persisted.model ?? elevenSpeech.id);
        const [draft, setDraft] = useState<AssetDraft>(persisted);
        const studio = makeHomeSpeechStudio(selectedModel, next => { if (next) setSelectedModel(next); }, false);
        return <HomeSoundComposer studio={studio} active draft={draft} setDraft={setDraft}
          onCreated={vi.fn()} onError={vi.fn()} />;
      }
      await act(async () => root.render(<I18nProvider initialLocale="en"><SignedInHarness /></I18nProvider>));
      expect(assetRequestMock).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        action: 'generate',
        modality: 'audio',
        prompt,
        model: elevenSpeech.id,
        parameters: expect.objectContaining({ voice: sarahVoice.value }),
      }), 'sound');
    } finally {
      fetchSpy.mockRestore();
      clearGuestStudioAutoSubmit(draftKey);
      clearPersistedStudioDraft(draftKey);
      setCloudAuthHint(null);
      setCachedCloudDisklessMode(null);
      await act(async () => resetAccountSummaryCacheForTest());
    }
  });

  it.each(['cloud-entitled', 'account-entitled', 'local-key', 'account-locked'] as const)(
    'honors the runnable model and shows at most one upgrade gate for %s with a Go account',
    async scenario => {
      setCachedCloudDisklessMode(true);
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ state: 'signed-in', plan: 'go' }));
      const modal = vi.fn();
      const unsubscribe = subscribeEntitlementModal(modal);
      const accountRoute = scenario.startsWith('account-');
      const providerId = accountRoute ? 'account' : 'opendesign';
      const model = { ...accountMusic, id: providerId + ':' + accountMusic.modelId, provider: providerId };
      const studio = makeStudio('music', model.id, []);
      studio.catalog.catalog = {
        mode: scenario === 'cloud-entitled' ? 'opendesign' : undefined,
        models: [model],
        status: { routes: {}, capabilities: [], agents: [], providers: [{
          id: providerId, label: 'OpenDesign', enabled: true, configured: true, available: true, verification: 'verified',
          credentialSource: scenario === 'cloud-entitled' ? 'environment' : accountRoute ? 'account' : 'stored',
          mediaEntitlement: scenario === 'local-key' ? undefined : 'not-included',
          entitledModelIds: scenario.endsWith('-entitled') ? [model.id] : undefined,
        }] },
      };
      try {
        await renderSound(studio, { assets: [], initialPrompt: 'A short audio clip' });
        expect(host.querySelector('.om-entitlement-gate')).toBeNull();
        const locked = scenario === 'account-locked';
        expect(host.querySelectorAll('[data-testid="sound-studio-free-gate"]')).toHaveLength(0);
        const submit = host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
        expect(submit.disabled).toBe(locked);
        await act(async () => submit.click());
        expect(modal).not.toHaveBeenCalled();
        if (locked) expect(assetRequestMock).not.toHaveBeenCalled();
        else expect(assetRequestMock).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: 'generate', model: model.id }), 'sound');
      } finally {
        unsubscribe();
        await act(async () => resetAccountSummaryCacheForTest());
      }
    },
  );

  it('shows Cloud upgrade guidance instead of legacy BYOK/fal setup when the unified gateway has zero models', async () => {
    const soundStudio = findMediaStudio('sound')!;
    const emptyCloudStudio: StudioCreation = {
      destination: studioDestination(soundStudio, 'music', null),
      soundTab: 'music',
      catalog: {
        catalog: {
          models: [],
          status: {
            consoleUrl: 'https://console.example.test',
            providers: [
              {
                id: 'opendesign',
                label: 'OpenDesign',
                enabled: true,
                configured: true,
                available: false,
                credentialSource: 'environment',
                verification: 'verified',
                reason: 'No media models are currently available for this OpenDesign workspace. Upgrade your plan or sync models.',
              },
            ],
            agents: [],
            routes: {},
            capabilities: [],
          },
          mode: 'opendesign',
        },
        failed: false,
        retry: vi.fn(),
      },
      chooseModel: vi.fn(),
      remember: vi.fn(),
    };

    chromeMocks.openSubscriptionSettings.mockClear();
    await renderSound(emptyCloudStudio, { assets: [] });

    const notice = host.querySelector('[data-empty-models="true"]');
    expect(notice).not.toBeNull();
    expect(host.textContent).not.toContain('Configure a sound-effects provider');
    expect(host.textContent).not.toContain('Configure a provider or sign in');
    const upgradeLink = notice?.querySelector<HTMLAnchorElement>('a');
    expect(upgradeLink?.textContent).toContain('Upgrade to Plus');
    const url = new URL(upgradeLink!.href);
    expect(url.origin + url.pathname).toBe('https://console.example.test/dashboard');
    expect(url.searchParams.get('od_entry_source')).toBe('openmotion_manage_subscription');
    const checkPlanBtn = [...notice!.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.trim() === 'Check account & plan')!;
    await act(async () => { checkPlanBtn.click(); });
    expect(chromeMocks.openSubscriptionSettings).toHaveBeenCalledTimes(1);
    expect(host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.disabled).toBe(true);
  });

  it('hides the Model gateway and Model providers setup actions in cloud empty states when modelProviders is disabled (OPEND-6658)', async () => {
    const soundStudio = findMediaStudio('sound')!;
    const emptyUnifiedStudio: StudioCreation = {
      destination: studioDestination(soundStudio, 'music', null),
      soundTab: 'music',
      catalog: {
        catalog: {
          models: [],
          status: {
            providers: [
              {
                id: 'opendesign',
                label: 'OpenDesign',
                enabled: true,
                configured: true,
                available: true,
                credentialSource: 'environment',
                verification: 'verified',
                mediaEntitlement: 'included',
              },
            ],
            agents: [],
            routes: {},
            capabilities: [],
          },
          mode: 'opendesign',
        },
        failed: false,
        retry: vi.fn(),
      },
      chooseModel: vi.fn(),
      remember: vi.fn(),
    };
    const buttonLabels = () => [...host.querySelectorAll('button')].map(button => button.textContent?.trim() ?? '');

    await renderSound(emptyUnifiedStudio, { assets: [] });
    expect(host.textContent).toContain('No models available');
    expect(buttonLabels()).toContain('Model settings');

    setCloudFeatureOverridesForTest({ modelProviders: false });
    await renderSound(emptyUnifiedStudio, { assets: [] });
    expect(host.textContent).toContain('No models available');
    expect(buttonLabels()).not.toContain('Model settings');
    expect(buttonLabels()).not.toContain('Model providers');

    // The BYOK setup notice keeps its guidance but drops the provider settings entry.
    await renderSound(makeStudio('music', null, [], []), { assets: [] });
    expect(host.textContent).toContain('Configure a provider or sign in to use media models.');
    expect(buttonLabels()).not.toContain('Model providers');
    expect(buttonLabels()).not.toContain('Model settings');
  });

  it('shows low-balance composer warning and failed-row Top up balance action without Check original task', async () => {
    const soundStudio = findMediaStudio('sound')!;
    const musicModel = {
      id: 'opendesign:elevenlabs-music-v2',
      provider: 'opendesign',
      modelId: 'elevenlabs-music-v2',
      label: 'Eleven Music v2',
      modality: 'audio' as const,
      mode: 'text-to-audio',
      source: 'live' as const,
    };
    const zeroBalanceStudio: StudioCreation = {
      destination: studioDestination(soundStudio, 'music', null),
      soundTab: 'music',
      catalog: {
        catalog: {
          models: [musicModel],
          status: {
            consoleUrl: 'https://console.example.test',
            providers: [
              {
                id: 'opendesign',
                label: 'OpenDesign',
                enabled: true,
                configured: true,
                available: true,
                credentialSource: 'environment',
                verification: 'verified',
                reason: 'Unified OpenDesign platform gateway',
                mediaEntitlement: 'included',
                plan: 'max',
                hasBalance: false,
              },
            ],
            agents: [],
            routes: { audio: musicModel.id },
            capabilities: [],
          },
          mode: 'opendesign',
        },
        failed: false,
        retry: vi.fn(),
      },
      chooseModel: vi.fn(),
      remember: vi.fn(),
    };
    const runningJob: GenerationJob = {
      id: 'job-sound-balance-1',
      state: 'running',
      phase: 'generating',
      modality: 'audio',
      prompt: 'Warm acoustic guitar loop',
      model: musicModel,
      parameters: {},
      requestHash: 'hash-1',
      remoteId: 'mit_sound_001',
      assets: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const failedBalanceJob: GenerationJob = {
      ...runningJob,
      state: 'failed',
      phase: 'failed',
      remoteTerminal: true,
      errorCode: 'insufficient_balance',
      error: 'Your OpenDesign balance is too low for this request. Top up in OpenDesign Console, then try again.',
      result: { error: { code: 'insufficient_balance', outcomeUnknown: false } },
      updatedAt: Date.now() + 2000,
    };

    chromeMocks.openSubscriptionSettings.mockClear();
    const { updateState } = await renderSound(zeroBalanceStudio, { assets: [], jobs: [runningJob] });
    await updateState({ jobs: [failedBalanceJob] });

    expect(host.querySelector('[data-balance-warning="true"]')).not.toBeNull();
    expect(host.textContent).not.toContain('Check original task');
    const failedRow = host.querySelector('.om-sound-failed-row')!;
    expect(failedRow).not.toBeNull();
    expect(failedRow.textContent).toContain('Your OpenDesign balance is too low');
    expect(failedRow.querySelector('[data-monetization-gate]')).toBeNull();
  });

  it.each([
    ['quota_exceeded', 'You have used up your OpenDesign plan quota.'],
    ['billing_past_due', 'Your OpenDesign payment is overdue.'],
    ['rate_limited', 'Too many requests to OpenDesign.'],
    ['upstream_timeout', 'The OpenDesign media request timed out.'],
  ] as const)('shows the audio failure without inline gate button for %s', async (code, message) => {
    const job: GenerationJob = {
      id: 'failed-audio', state: 'failed', phase: 'failed', modality: 'audio', prompt: 'Test music',
      model: { ...accountMusic, provider: 'opendesign' }, parameters: {}, requestHash: 'audio-error',
      assets: [], createdAt: Date.now(), updatedAt: Date.now(), errorCode: code, error: message,
    };
    const { updateState } = await renderSound(makeStudio('music'), {
      jobs: [{ ...job, state: 'running', phase: 'generating', errorCode: undefined, error: undefined }],
    });
    await updateState({ jobs: [job] });
    const row = host.querySelector('.om-sound-failed-row')!;
    expect(row.querySelector('.om-sound-row-title')?.textContent).toBe(message);
    expect(row.querySelector<HTMLButtonElement>('[data-monetization-gate]')).toBeNull();
  });

  it.each([
    ['insufficient_balance', 'Your OpenDesign balance is too low for this request. Top up in OpenDesign Console, then try again.', /余额不足/],
    ['quota_exceeded', 'You have used up your OpenDesign plan quota. Check your usage or upgrade your plan.', /套餐额度已用完/],
    ['billing_past_due', 'Your OpenDesign payment is overdue. Open billing to resolve it before generating again.', /账单已逾期/],
    ['rate_limited', 'Too many requests to OpenDesign. Wait for running tasks to finish, then try again.', /过于频繁/],
    ['upstream_timeout', 'The OpenDesign media request timed out.', /请求超时/],
  ] as const)('localizes the audio failure for %s in Chinese without inline gate buttons', async (errorCode, error, localized) => {
    const job: GenerationJob = {
      id: 'localized-audio-failure', state: 'running', phase: 'generating', modality: 'audio', prompt: 'Test music',
      model: { ...accountMusic, provider: 'opendesign' }, parameters: {}, requestHash: 'audio-error',
      assets: [], createdAt: Date.now(), updatedAt: Date.now(),
    };
    const { updateState } = await renderSound(makeStudio('music'), { jobs: [job], locale: 'zh-CN' });
    await updateState({ jobs: [{ ...job, state: 'failed', phase: 'failed', errorCode, error }] });
    const row = host.querySelector('.om-sound-failed-row');
    expect(row?.querySelector('.om-sound-row-title')?.textContent).toMatch(localized);
    expect(row?.querySelector('[data-monetization-gate]')).toBeNull();
  });

  it('hides Custom voice ID in Cloud P1 mode for speech models, sanitizes recreated custom voices, and restores when re-enabled', async () => {
    setCachedCloudDisklessMode(true);
    const cloudEleven: Model = withOptions({
      id: 'opendesign:elevenlabs-v3',
      provider: 'opendesign',
      modelId: 'elevenlabs-v3',
      label: 'Eleven v3',
      modality: 'audio',
      mode: 'text-to-speech',
      source: 'live',
    });
    const cloudByteplus: Model = withOptions({
      id: 'opendesign:byteplus-tts-2',
      provider: 'opendesign',
      modelId: 'byteplus-tts-2',
      label: 'BytePlus TTS 2.0',
      modality: 'audio',
      mode: 'text-to-speech',
      source: 'live',
    });
    const cloudSpeechStudio = (modelId: string): StudioCreation => ({
      destination: studioDestination(findMediaStudio('sound')!, 'speech', modelId),
      soundTab: 'speech',
      draftKey: `sound/speech/${modelId}`,
      selectSoundTab: vi.fn(),
      catalog: {
        catalog: {
          models: [cloudEleven, cloudByteplus],
          status: {
            providers: [
              { id: 'opendesign', label: 'OpenDesign', available: true, configured: true, enabled: true, source: 'none', mode: 'opendesign' },
            ],
            routes: { audio: cloudEleven.id },
          },
        },
        failed: false,
        retry: vi.fn(),
      } as StudioCreation['catalog'],
      remember: vi.fn(),
      reuseInScene: vi.fn(),
      chooseModel: vi.fn(),
    });

    // 1. Eleven v3 hides the Custom voice ID button/input in zh-CN while preserving preset voice selection.
    const legacyCustomTrack = makeAsset(
      'speech-custom-1',
      { name: 'Legacy custom VO' },
      { model: cloudEleven.id, prompt: 'Recreate me cleanly.', parameters: { voice: 'custom_speaker_42', speed: 1.1 } },
    );
    setCloudFeatureOverridesForTest({ customVoiceId: false });
    await renderSound(cloudSpeechStudio(cloudEleven.id), {
      assets: [legacyCustomTrack],
      initialPrompt: 'Cloud speech check.',
      initialParameters: { voice: 'custom_speaker_42' },
      locale: 'zh-CN',
    });
    expect(host.querySelector('.om-sound-custom-voice-toggle')).toBeNull();
    expect(host.querySelector('.om-sound-custom-voice-box')).toBeNull();
    expect(host.querySelector('input[aria-label="自定义音色 ID"]')).toBeNull();
    expect(host.textContent).not.toContain('自定义音色');

    // Stale custom voice falls back cleanly to the model default preset (Rachel) on display and submit.
    const voiceCards = [...host.querySelectorAll<HTMLButtonElement>('.om-sound-voice-select')];
    expect(voiceCards.length).toBeGreaterThanOrEqual(4);
    expect(voiceCards[0]?.getAttribute('aria-pressed')).toBe('true');

    await act(async () => { host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click(); });
    expect(assetRequestMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'generate',
      model: cloudEleven.id,
      parameters: expect.objectContaining({ voice: '21m00Tcm4TlvDq8ikWAM' }),
    }), 'sound');

    // 2. Recreating a historical custom-voice track keeps custom voice hidden and preserves other valid params (speed).
    assetRequestMock.mockClear();
    const recreateBtn = host.querySelector<HTMLButtonElement>(`.om-sound-track-row button[aria-label="${translate('zh-CN', 'Recreate')}"]`)!;
    await act(async () => { recreateBtn.click(); });
    expect(host.querySelector('.om-sound-custom-voice-toggle')).toBeNull();
    expect(host.querySelector('.om-sound-custom-voice-box')).toBeNull();
    await act(async () => { host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click(); });
    expect(assetRequestMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'generate',
      model: cloudEleven.id,
      prompt: 'Recreate me cleanly.',
      parameters: expect.objectContaining({ voice: '21m00Tcm4TlvDq8ikWAM', speed: 1.1 }),
    }), 'sound');

    // 3. BytePlus TTS 2.0 also hides Custom voice ID while keeping Vivi selectable.
    await renderSound(cloudSpeechStudio(cloudByteplus.id), { assets: [], initialPrompt: '你好世界', locale: 'zh-CN' });
    expect(host.querySelector('.om-sound-custom-voice-toggle')).toBeNull();
    expect(host.querySelector('.om-sound-custom-voice-box')).toBeNull();
    expect(host.textContent).toContain('Vivi');
    expect(host.textContent).toContain('中文男声');
    expect(host.textContent).toContain('英文男声');
    expect(host.textContent).not.toMatch(/(?:Chinese|English) (?:fe)?male/);

    // 4. Re-enabling the Cloud feature flag restores the inline Custom voice ID entry.
    setCloudFeatureOverridesForTest({ customVoiceId: true });
    await renderSound(cloudSpeechStudio(cloudEleven.id), { assets: [], initialPrompt: 'Restore check.', locale: 'en' });
    expect(host.querySelector('.om-sound-custom-voice-toggle')).not.toBeNull();
  });

  it('shows playable audio starters for signed-out cloud guests instead of a login wall, while gating upload', async () => {
    setCachedCloudDisklessMode(true);
    setCloudAuthHint('guest');
    const modals: Array<{ mode: string; hookId: string }> = [];
    const unsub = subscribeEntitlementModal(req => {
      if (req) modals.push({ mode: req.mode, hookId: req.hookId });
    });
    try {
      const guestStudio: StudioCreation = { ...makeStudio('music'), guestPreview: true };
      const { getDraft } = await renderSound(guestStudio, {
        assets: [],
        authRequired: true,
        dataUndefined: true,
      });

      // Right pane shows starter sample waveforms rather than the guest sign-in wall.
      expect(host.querySelector('.om-assets-guest-empty')).toBeNull();
      expect(host.querySelector('.om-sound-starters')).not.toBeNull();
      const useButtons = [...host.querySelectorAll<HTMLButtonElement>('.om-sound-use-btn')];
      expect(useButtons.length).toBeGreaterThanOrEqual(2);

      // Clicking Use fills the composer prompt without requiring sign-in.
      await act(async () => { useButtons[0].click(); });
      expect(getDraft().prompt.length).toBeGreaterThan(0);
      expect(modals).toHaveLength(0);

      // Clicking Upload triggers the guest sign-in modal.
      const uploadBtn = [...host.querySelectorAll<HTMLButtonElement>('.om-sound-toolbar button')]
        .find(btn => btn.textContent?.includes('Upload'))!;
      expect(uploadBtn).toBeTruthy();
      await act(async () => { uploadBtn.click(); });
      expect(modals).toContainEqual({ mode: 'guest', hookId: 'assets_empty' });
    } finally {
      unsub();
      setCloudAuthHint(null);
      setCachedCloudDisklessMode(null);
    }
  });
});
