// @vitest-environment happy-dom
import { generate, root, container, created, props, openImageSettings, imageOptions, cloudState, cloudVideo } from './assetComposerTestSetup';
import { act, useState } from 'react';
import { expect, it, vi } from 'vitest';
import { AssetComposer, type AssetDraft } from './AssetComposer';
import type { Model } from '../../../shared/gateway';

it.each([
  { modelId: 'nano-banana-3-lite', label: 'Nano Banana 3 Lite', parameters: { aspect_ratio: '3:2', resolution: '1K' }, summary: ['3:2', '1K'] },
  { modelId: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare', parameters: { quality: 'low' }, summary: [] },
])('shows the output count and keeps quality inside the home $label panel', async ({ modelId, label, parameters, summary }) => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { buildOpenDesignPreviewModels } = await import('../../../shared/opendesign-preview-catalog');
  const preview = buildOpenDesignPreviewModels().find(candidate => candidate.modelId === modelId)!;
  const image: Model = { ...preview, source: 'live' };
  await act(async () => root.render(<AssetComposer {...props} composerLayout="dock"
    draft={{ modality: 'image', prompt: '', references: [], parameters }}
    studio={{
      destination: mediaEditorDestination('text-to-image', image.id),
      catalog: { catalog: cloudState([image]), failed: false, retry: vi.fn() },
      chooseModel: vi.fn(), remember: vi.fn(),
      homeMediaControls: { mode: 'Image generation', feature: 'All-in-one', scrollRef: { current: null } },
    }} />));
  const trigger = container.querySelector<HTMLButtonElement>('.om-image-settings-trigger')!;
  expect(trigger.querySelector('.om-sa-composer-top-pill-label')?.textContent).toBe(label);
  expect(trigger.textContent).not.toContain('·');
  const params = () => [...trigger.querySelectorAll('.om-home-media-params > span')].map(part => part.textContent);
  expect(params()).toEqual([...summary, 'x1']);
  await openImageSettings();
  if (parameters.quality) {
    const quality = imageOptions('Quality');
    expect(quality[0].getAttribute('aria-pressed')).toBe('true');
    await act(async () => quality[2].click());
    expect(quality[2].getAttribute('aria-pressed')).toBe('true');
  }
  await act(async () => imageOptions('Output count')[2].click());
  expect(params()).toEqual([...summary, 'x3']);
});

async function renderHomeVideo(scene: 'text-to-video' | 'image-to-video' | 'video-camera-control' | 'video-multi-shot', references: AssetDraft['references'] = []) {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { generationOptions } = await import('../../../shared/generation-options');
  const video: Model = {
    ...cloudVideo('doubao-seedance-2-5-260628'), maxInputImages: 2, label: 'Seedance 2.5',
    nativeOptions: { durations: [5, 10], resolutions: ['480p', '720p'], ratios: ['16:9', '9:16'], audio: { values: ['on', 'off'], default: 'on' } },
  };
  video.generationOptions = generationOptions(video);
  const studio = {
    destination: mediaEditorDestination(scene, video.id),
    catalog: { catalog: cloudState([video]), failed: false, retry: vi.fn() },
    chooseModel: vi.fn(), remember: vi.fn(),
    homeMediaControls: { mode: 'Video generation', feature: scene, scrollRef: { current: null } },
  };
  function Harness() {
    const [draft, setDraft] = useState<AssetDraft>({ modality: 'video', prompt: 'A mountain sunrise', references });
    return <AssetComposer {...props} composerLayout="dock" studio={studio} draft={draft} setDraft={setDraft} onUploadReference={vi.fn()} />;
  }
  generate.mockResolvedValue({ job: { id: 'home-video-job' } });
  await act(async () => root.render(<Harness />));
  return container.querySelector<HTMLButtonElement>('.om-dock-actions button')!;
}

it('submits home video parameters and audio settings through the asset generator', async () => {
  const send = await renderHomeVideo('text-to-video');
  const trigger = container.querySelector<HTMLButtonElement>('.om-image-settings-trigger')!;
  const params = () => [...trigger.querySelectorAll('.om-home-media-params > span')].map(part => part.textContent);
  expect(trigger.querySelector('.om-sa-composer-top-pill-label')?.textContent).toContain('Seedance 2.5');
  expect(trigger.textContent).not.toContain('·');
  expect(params()).toEqual(['16:9', '480p', '5s']);
  await openImageSettings();
  expect(document.querySelector('.om-home-media-settings')?.textContent).toContain('Video model');
  await act(async () => imageOptions('Generate audio').find(option => option.textContent === 'Off')!.click());
  await act(async () => imageOptions('Resolution').find(option => option.textContent === '720p')!.click());
  expect(params()).toEqual(['16:9', '720p', '5s']);
  await act(async () => send.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    action: 'generate', modality: 'video', capabilityId: 'text-to-video', prompt: 'A mountain sunrise',
    parameters: expect.objectContaining({ resolution: '720p', generate_audio: false }),
  }));
  expect(created).toHaveBeenCalledWith({ id: 'home-video-job' });
});

it('prefers a frame-pair model on home without replacing explicit picks or forcing an unavailable model', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const firstOnly = cloudVideo('doubao-seedance-2-5-260628');
  const both = { ...cloudVideo('doubao-seedance-2-6-261215'), maxInputImages: 2 };
  const placeholder = () => container.querySelector<HTMLTextAreaElement>('.om-media-prompt')!.placeholder;
  const render = async (models: Model[], model: string | null = null, references: AssetDraft['references'] = [], uploadingReferences = false) => {
    await act(async () => root.render(<AssetComposer {...props} composerLayout="dock"
      draft={{ modality: 'video', prompt: '', references }} onUploadReference={vi.fn()} uploadingReferences={uploadingReferences}
      studio={{
        destination: mediaEditorDestination('image-to-video', model),
        catalog: { catalog: cloudState(models), failed: false, retry: vi.fn() },
        chooseModel: vi.fn(), remember: vi.fn(),
        homeMediaControls: { mode: 'Video generation', feature: 'First & end frames', scrollRef: { current: null } },
      }} />));
    return [...container.querySelectorAll('.om-home-video-frames .om-sa-motion-media-add')].map(item => item.textContent);
  };
  const send = () => container.querySelector<HTMLButtonElement>('.om-dock-actions button')!;
  expect(await render([firstOnly, both])).toEqual(['First frame', 'End frame']);
  expect(send().disabled).toBe(true);
  expect(send().getAttribute('aria-description')).toBe('Please upload the first frame');
  expect(placeholder()).toBe('Add a first frame and an optional end frame, then describe how the scene changes.');
  expect(container.querySelector<HTMLButtonElement>('[aria-label="Swap first and end frames"]')?.disabled).toBe(true);
  await render([firstOnly, both], both.id, [], true);
  expect(send().hasAttribute('aria-description')).toBe(false);
  const first = { name: 'Start', reference: { assetId: 'a', versionId: 'v1', role: 'first_frame' as const } };
  const end = { name: 'End', reference: { assetId: 'b', versionId: 'v1', role: 'last_frame' as const } };
  await render([firstOnly, both], both.id, [end]);
  expect(container.textContent).not.toContain('Add a first frame to pair with the end frame.');
  expect(send().disabled).toBe(true);
  expect(send().getAttribute('aria-description')).toBe('Please upload the first frame');
  await render([firstOnly, both], both.id, [first]);
  expect(send().hasAttribute('aria-description')).toBe(false);
  expect(placeholder()).toBe('Describe how the camera or subject moves.');
  await render([firstOnly, both], both.id, [first, end]);
  expect(placeholder()).toBe('Describe the transition from the first frame to the end frame.');
  expect(await render([firstOnly, both], firstOnly.id)).toEqual(['First frame']);
  expect(send().getAttribute('aria-description')).toBe('Please upload the first frame');
  expect(placeholder()).toBe('Choose a first frame and describe the motion.');
  expect(await render([firstOnly])).toEqual(['First frame']);
});

it.each([
  ['video-camera-control', 'Camera settings'],
  ['video-multi-shot', 'Shot settings'],
] as const)('labels the %s settings trigger and popover consistently', async (scene, label) => {
  await renderHomeVideo(scene);
  const button = container.querySelector<HTMLButtonElement>('.om-relight-trigger')!;
  expect(button.textContent).toBe(label);
  await act(async () => button.click());
  expect(document.querySelector('.om-home-lighting')?.getAttribute('aria-label')).toBe(label);
});

it('preserves frame roles when swapping the two uploaded home video frames', async () => {
  const send = await renderHomeVideo('image-to-video', [
    { name: 'Sunrise', reference: { assetId: 'a', versionId: 'v1', role: 'first_frame' } },
    { name: 'Summit', reference: { assetId: 'b', versionId: 'v2', role: 'last_frame' } },
  ]);
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Swap first and end frames"]')!.click());
  await act(async () => send.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    capabilityId: 'image-to-video',
    references: [{ assetId: 'b', versionId: 'v2', role: 'first_frame' }, { assetId: 'a', versionId: 'v1', role: 'last_frame' }],
  }));
});

it('applies the home multi-shot selection to the generated video request', async () => {
  const send = await renderHomeVideo('video-multi-shot');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-relight-trigger')!.click());
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Shot count"] button')]
    .find(button => button.textContent === '4 shots')!.click());
  await act(async () => send.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    capabilityId: 'multi-shot', prompt: expect.stringContaining('4-shot'), parameters: expect.objectContaining({ duration: 10 }),
  }));
});

it('submits a reference clip without converting it into a first frame or sending UI metadata', async () => {
  const send = await renderHomeVideo('text-to-video', [
    { reference: { assetId: 'clip', versionId: 'v1' }, name: 'ref.mp4', isVideo: true },
  ]);
  expect(container.querySelector('video')).not.toBeNull();
  expect(container.querySelector('.om-sa-motion-video-play')).not.toBeNull();
  expect(container.querySelector('.om-home-media-params')?.textContent).toContain('16:9');
  await openImageSettings();
  await act(async () => imageOptions('Aspect ratio').find(option => option.textContent === '9:16')!.click());
  await act(async () => send.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    modality: 'video', references: [{ assetId: 'clip', versionId: 'v1', role: 'reference' }],
    parameters: expect.objectContaining({ ratio: '9:16' }),
  }));
  expect(generate.mock.calls[0][0]).not.toHaveProperty('capabilityId');
});

it.each([
  { width: 1330, height: 890 },
  { width: 1440, height: 900 },
])('flips compact model settings above the bottom dock and allows selecting the second model and editing parameters at $width×$height', async ({ width, height }) => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { buildOpenDesignPreviewModels } = await import('../../../shared/opendesign-preview-catalog');
  const previews = buildOpenDesignPreviewModels().filter(candidate => candidate.modality === 'image').slice(0, 2);
  const models: Model[] = previews.map(candidate => ({ ...candidate, source: 'live' as const }));
  const chooseModel = vi.fn();

  const prevWidth = window.innerWidth;
  const prevHeight = window.innerHeight;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
  const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('om-dock-card') || this.classList.contains('om-image-settings-trigger')) {
      return new DOMRect(205, height - 180, 920, 156);
    }
    if (this.classList.contains('om-home-media-settings') || this.hasAttribute('data-side')) {
      return new DOMRect(205, 0, 640, 368);
    }
    return new DOMRect(0, 0, width, height);
  });

  try {
    function Harness() {
      const [modelId, setModelId] = useState<string | null>(models[0].id);
      const [draft, setDraft] = useState<AssetDraft>({ modality: 'image', prompt: 'Follow-up prompt', references: [], model: models[0].id });
      return <AssetComposer {...props} composerLayout="dock" draft={draft} setDraft={setDraft}
        studio={{
          destination: mediaEditorDestination('text-to-image', modelId),
          catalog: { catalog: cloudState(models), failed: false, retry: vi.fn() },
          chooseModel: next => { chooseModel(next); setModelId(next); },
          remember: vi.fn(),
          homeMediaControls: { mode: 'Image generation', feature: 'All-in-one', scrollRef: { current: null } },
        }} />;
    }
    await act(async () => root.render(<Harness />));
    await openImageSettings();
    await vi.waitFor(() => {
      const popup = document.querySelector<HTMLElement>('.om-home-media-settings');
      expect(popup).not.toBeNull();
      expect(popup?.getAttribute('data-side')).toBe('top');
    });
    const options = Array.from(document.querySelectorAll<HTMLButtonElement>('.om-home-media-settings [role="listbox"] [role="option"]'));
    expect(options.length).toBeGreaterThanOrEqual(2);
    await act(async () => options[1]!.click());
    expect(chooseModel).toHaveBeenCalledWith(models[1].id);
    const countOptions = imageOptions('Output count');
    expect(countOptions.length).toBeGreaterThanOrEqual(2);
    await act(async () => countOptions[1]!.click());
    expect(countOptions[1]!.getAttribute('aria-pressed')).toBe('true');
  } finally {
    rectSpy.mockRestore();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: prevWidth });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: prevHeight });
  }
});
