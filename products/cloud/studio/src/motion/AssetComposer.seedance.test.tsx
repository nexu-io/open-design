// @vitest-environment happy-dom
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Model } from '../../../shared/gateway';
import { AssetComposer } from './AssetComposer';
import { mediaEditorDestination } from './creativeStudios';
import { guestMediaCatalog } from './guestMediaCatalog';
import { withOpenDesignModels } from './imageMenuModels';
import { resolveStudioModelForHub } from './mediaHubTargets';
import { applyStudioUrlPrefill, readStudioUrlPrefill } from './studioUrlPrefill';

const { generate } = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock('./assetClient', () => ({ assetRequest: generate }));
vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ t: (text: string) => text, locale: 'en' }) }));
vi.mock('./WorkspaceFrame', () => ({ useWorkspaceChrome: () => ({}) }));

it('shows the same Seedance 2.6 guest model for a community remix and a vertical 10s landing link', async () => {
  const params = new URLSearchParams('model=opendesign:doubao-seedance-2-6-261215&ratio=9:16&duration=10');
  const modelId = params.get('model')!;
  const placeholder = withOpenDesignModels([], []).find(model => model.id === 'account:doubao-seedance-2-6-261215');
  expect(placeholder?.maxInputImages).toBe(30);
  expect(placeholder?.nativeOptions).toMatchObject({ max_input_videos: 10, max_input_audios: 10, max_total_inputs: 50 });
  const remix = resolveStudioModelForHub('seedance-2-6', guestMediaCatalog.models, guestMediaCatalog.status.providers);
  expect(remix?.id).toBe(modelId);
  const draft = applyStudioUrlPrefill('video', undefined, readStudioUrlPrefill(params, 'video')!, modelId);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<AssetComposer
      active draft={draft} setDraft={vi.fn()} agentReferences={[]} setAgentReferences={vi.fn()}
      jobs={[]} mode="direct" onMode={vi.fn()} taskIds={{}} selectingTask={false}
      history={{ tasks: [], loading: false, onRetry: vi.fn(), onSelect: vi.fn() }}
      onNew={vi.fn()} onChatChanged={vi.fn()} onChatStarted={vi.fn()} onCancel={vi.fn()}
      onView={vi.fn()} onReference={vi.fn()} onCreated={vi.fn()} onError={vi.fn()} onClose={vi.fn()}
      studio={{
        guestPreview: true, destination: mediaEditorDestination('text-to-video', modelId),
        catalog: { catalog: guestMediaCatalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
      }}
    />));
    expect(container.querySelector('button[aria-label="Generation model"]')?.textContent).toContain('Seedance 2.6');
    const strip = container.querySelector('button.om-video-param-strip')?.textContent;
    expect(strip).toContain('9:16');
    expect(strip).toContain('10s');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('keeps the selected Seedance 2.6 ratio visible and submitted for a pinned reference image', async () => {
  generate.mockReset();
  generate.mockResolvedValue({ job: { id: 'reference-job' } });
  const selected: Model = {
    id: 'opendesign:doubao-seedance-2-6-261215',
    provider: 'opendesign',
    modelId: 'doubao-seedance-2-6-261215',
    label: 'Seedance 2.6',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    maxInputImages: 30,
    nativeOptions: { ratios: ['16:9', '9:16', 'adaptive'], durations: [5, 10], resolutions: ['720p', '1080p'] },
  };
  const reference = { assetId: 'portrait', versionId: 'v1', role: 'reference' as const };
  const catalog = {
    catalog: { models: [selected], status: { providers: [{ id: 'opendesign', available: true }], routes: {} } },
    failed: false,
    retry: vi.fn(),
  };
  const container = document.createElement('div');
  document.body.append(container);
  setCachedCloudDisklessMode(true);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<AssetComposer
      active
      draft={{
        modality: 'video', model: selected.id, prompt: 'Walk forward', parameters: { ratio: '9:16' },
        references: [{ name: 'Portrait', reference }],
      }}
      setDraft={vi.fn()} agentReferences={[]} setAgentReferences={vi.fn()} jobs={[]} mode="direct" onMode={vi.fn()}
      taskIds={{}} selectingTask={false} history={{ tasks: [], loading: false, onRetry: vi.fn(), onSelect: vi.fn() }}
      onNew={vi.fn()} onChatChanged={vi.fn()} onChatStarted={vi.fn()} onCancel={vi.fn()}
      onView={vi.fn()} onReference={vi.fn()} onCreated={vi.fn()} onError={vi.fn()} onClose={vi.fn()}
      studio={{ catalog, chooseModel: vi.fn(), remember: vi.fn(), destination: mediaEditorDestination('text-to-video', selected.id) }}
    />));
    expect(container.querySelector('.om-video-param-strip')?.textContent).toContain('9:16');
    expect(container.textContent).not.toContain('Aspect ratio follows the first frame.');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
    expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      parameters: expect.objectContaining({ ratio: '9:16' }), references: [reference],
    }), 'cinema');
  } finally {
    setCachedCloudDisklessMode(null);
    await act(async () => root.unmount());
    container.remove();
  }
});

it('tags a single unroled uploaded reference as reference in Seedance 2.6 Reference mode', async () => {
  generate.mockReset();
  generate.mockResolvedValue({ job: { id: 'upload-reference-job' } });
  const selected: Model = {
    id: 'opendesign:doubao-seedance-2-6-261215',
    provider: 'opendesign',
    modelId: 'doubao-seedance-2-6-261215',
    label: 'Seedance 2.6',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    maxInputImages: 30,
    nativeOptions: { ratios: ['16:9', '9:16', 'adaptive'], durations: [5, 10], resolutions: ['720p', '1080p'] },
  };
  const catalog = {
    catalog: { models: [selected], status: { providers: [{ id: 'opendesign', available: true }], routes: {} } },
    failed: false,
    retry: vi.fn(),
  };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<AssetComposer
      active
      draft={{
        modality: 'video', model: selected.id, prompt: 'Walk forward', parameters: { ratio: '9:16' },
        references: [{ name: 'Dropped.png', reference: { assetId: 'dropped', versionId: 'v1' } }],
      }}
      setDraft={vi.fn()} agentReferences={[]} setAgentReferences={vi.fn()} jobs={[]} mode="direct" onMode={vi.fn()}
      taskIds={{}} selectingTask={false} history={{ tasks: [], loading: false, onRetry: vi.fn(), onSelect: vi.fn() }}
      onNew={vi.fn()} onChatChanged={vi.fn()} onChatStarted={vi.fn()} onCancel={vi.fn()}
      onView={vi.fn()} onReference={vi.fn()} onCreated={vi.fn()} onError={vi.fn()} onClose={vi.fn()}
      studio={{ catalog, chooseModel: vi.fn(), remember: vi.fn(), destination: mediaEditorDestination('text-to-video', selected.id) }}
    />));
    expect(container.querySelector('.om-video-param-strip')?.textContent).toContain('9:16');
    expect(container.textContent).not.toContain('Aspect ratio follows the first frame.');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
    expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      parameters: expect.objectContaining({ ratio: '9:16' }),
      references: [{ assetId: 'dropped', versionId: 'v1', role: 'reference' }],
    }));
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('submits displayed default video parameters without touching controls for happywan, Seedance 2.6, and Magi-2', async () => {
  const { generationOptions } = await import('../../../shared/generation-options');
  const makeModel = (modelId: string, label: string, nativeOptions: Record<string, unknown>): Model => {
    const base: Model = {
      id: `opendesign:${modelId}`,
      provider: 'opendesign',
      modelId,
      label,
      modality: 'video',
      mode: 'text-to-video',
      source: 'live',
      nativeOptions,
    };
    return { ...base, generationOptions: generationOptions(base) };
  };

  const cases = [
    {
      model: makeModel('happywan', 'HappyWan', {
        durations: [5, -1, 2, 3, 4, ...Array.from({ length: 40 }, (_, i) => i + 6)],
        resolutions: ['720p', '480p', '1080p'],
        ratios: ['16:9', '9:16', '1:1'],
      }),
      expected: { ratio: '16:9', resolution: '720p', duration: 5 },
    },
    {
      model: makeModel('doubao-seedance-2-6-261215', 'Seedance 2.6', {
        ratios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'],
        resolutions: ['720p', '1080p', '4K'],
        durations: { default: 5, values: Array.from({ length: 27 }, (_, i) => i + 4) },
        supports_auto_duration: false,
      }),
      expected: { ratio: '16:9', resolution: '720p', duration: 5, generate_audio: true },
    },
    {
      model: makeModel('magi-2', 'Magi-2', {
        ratios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
        resolutions: ['1080p'],
        durations: [5, 4, ...Array.from({ length: 25 }, (_, i) => i + 6)],
      }),
      expected: { ratio: '16:9', resolution: '1080p', duration: 5 },
    },
  ] as const;

  for (const { model, expected } of cases) {
    generate.mockReset();
    generate.mockResolvedValue({ job: { id: `job-${model.modelId}` } });
    const catalog = {
      catalog: { models: [model], status: { providers: [{ id: 'opendesign', available: true }], routes: { video: model.id } } },
      failed: false,
      retry: vi.fn(),
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => root.render(<AssetComposer
        active
        draft={{ modality: 'video', model: model.id, prompt: 'A sunset over coastal cliffs', references: [] }}
        setDraft={vi.fn()} agentReferences={[]} setAgentReferences={vi.fn()} jobs={[]} mode="direct" onMode={vi.fn()}
        taskIds={{}} selectingTask={false} history={{ tasks: [], loading: false, onRetry: vi.fn(), onSelect: vi.fn() }}
        onNew={vi.fn()} onChatChanged={vi.fn()} onChatStarted={vi.fn()} onCancel={vi.fn()}
        onView={vi.fn()} onReference={vi.fn()} onCreated={vi.fn()} onError={vi.fn()} onClose={vi.fn()}
        studio={{ catalog, chooseModel: vi.fn(), remember: vi.fn(), destination: mediaEditorDestination('text-to-video', model.id) }}
      />));
      const strip = container.querySelector('.om-video-param-strip')?.textContent ?? '';
      expect(strip).toContain(`${expected.duration}s`);
      expect(strip).toContain(expected.resolution);
      await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
      expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        model: model.id,
        parameters: expected,
      }));
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  }
});
