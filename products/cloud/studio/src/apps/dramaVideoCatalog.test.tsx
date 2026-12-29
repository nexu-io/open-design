// @vitest-environment happy-dom
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { incompatibleDramaClip } from '../../../shared/drama-ad-video';
import type { Model } from '../../../shared/gateway';
import { I18nProvider } from '../i18n/I18n';
import type { LoadedGateway } from '../motion/gatewayCache';
import * as gateway from '../motion/gatewayClient';
import * as media from '../motion/useMediaCatalog';
import { dramaVideoWarning } from './dramaAdHelpers';
import { useDramaAdModels } from './useDramaAdModels';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function video(id: string, durations: number[]): Model {
  return {
    id: 'opendesign:' + id, provider: 'opendesign', modelId: id, label: id, source: 'live',
    mode: 'text-to-video', modality: 'video', maxInputImages: 3,
    nativeOptions: { durations: { values: durations }, image_roles: ['reference'], ratios: ['9:16'] },
  };
}

function catalog(...models: Model[]): LoadedGateway {
  return {
    mode: 'opendesign', models,
    status: {
      agents: [], capabilities: [], routes: {},
      providers: [{
        id: 'opendesign', label: 'OpenDesign', configured: true, enabled: true, available: true,
        verification: 'verified', credentialSource: 'environment', mediaEntitlement: 'included', reason: '',
      }],
    },
  };
}

const short = video('short', [4, 5]);
const alternative = video('other', [4, 5, 7, 9]);
const longer = video('short', [5, 4, 6, 7, 8, 9, 10]);
const shots = [{ durationSec: 9 }, { durationSec: 7 }];
let root: Root;
let snapshot: LoadedGateway;
let current: ReturnType<typeof useDramaAdModels>;

function Picker({ clips }: { clips: typeof shots }) {
  const models = useDramaAdModels(true, undefined, clips);
  useEffect(() => { current = models; }, [models]);
  return null;
}

async function show(clips = shots) {
  await act(async () => {
    root.render(<I18nProvider><Picker clips={clips} /></I18nProvider>);
  });
}

beforeEach(() => {
  root = createRoot(document.createElement('div'));
  snapshot = catalog(short, alternative);
  vi.spyOn(media, 'useMediaCatalog').mockImplementation(() => ({
    catalog: snapshot, settled: true, failed: false, retry: vi.fn(),
  }));
});

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
});

it('refreshes a rejected model once and keeps the manual choice while checking the whole script', async () => {
  let finish!: (value: LoadedGateway) => void;
  const load = vi.spyOn(gateway, 'loadGateway').mockReturnValue(new Promise(resolve => { finish = resolve; }));
  await show();
  expect(current.selectedVideoModel).toBe(alternative);
  expect(load).not.toHaveBeenCalled();
  await act(async () => current.setSelectedVideoModelId(short.id));
  expect(current.modelCheckWarning).toContain('Checking video model');
  expect(load).toHaveBeenCalledWith({ refresh: true });
  await show([...shots, { durationSec: 10 }]);
  await act(async () => finish(catalog(longer, alternative)));
  expect(current.modelCheckWarning).toBeUndefined();
  expect(current.selectedVideoModel).toBe(longer);
  expect(incompatibleDramaClip(current.selectedVideoModel, shots)).toBeUndefined();
  expect(load).toHaveBeenCalledTimes(1);
});

it('reports actual choices and suggests only a model covering every clip and the portrait frame', async () => {
  const nineOnly = video('partial', [9]);
  const otherRatio = { ...alternative, nativeOptions: { ratios: ['16:9'], durations: [7, 9] } };
  const load = vi.spyOn(gateway, 'loadGateway').mockResolvedValue(catalog(short, nineOnly, otherRatio, alternative));
  await show();
  await act(async () => current.setSelectedVideoModelId(short.id));
  await show([...shots]);
  expect(current.selectedVideoModel).toBe(short);
  const warning = dramaVideoWarning(short, shots,
    (key, values) => key.replace(/\{(\w+)\}/gu, (_, name) => String(values?.[name])), current.alternativeVideoModels);
  expect(warning).toContain('Supported clip lengths: 4, 5s.');
  expect(warning).toContain('Compatible model: other.');
  expect(load).toHaveBeenCalledTimes(1);
});

it('blocks an unavailable explicit selection instead of billing another model', async () => {
  vi.spyOn(gateway, 'loadGateway').mockResolvedValue(catalog(alternative));
  await show();
  await act(async () => current.setSelectedVideoModelId(short.id));
  expect(current.selectedVideoModel).toBeUndefined();
  expect(current.modelCheckWarning).toMatch(/unavailable/);
  await act(async () => current.setSelectedVideoModelId(alternative.id));
  expect(current.selectedVideoModel).toBe(alternative);
  expect(current.modelCheckWarning).toBeUndefined();
});

it('discards stale capability refreshes when the underlying account changes', async () => {
  let finish!: (value: LoadedGateway) => void;
  vi.spyOn(gateway, 'loadGateway').mockReturnValue(new Promise(resolve => { finish = resolve; }));
  await show();
  await act(async () => current.setSelectedVideoModelId(short.id));
  const otherWorkspace = video('short', [7, 9]);
  snapshot = catalog(otherWorkspace);
  await show();
  await act(async () => finish(catalog(longer)));
  expect(current.selectedVideoModel).toBe(otherWorkspace);
});

it('fails closed on a failed refresh and permits an independently compatible manual choice', async () => {
  vi.spyOn(gateway, 'loadGateway').mockRejectedValue(new Error('Unavailable'));
  await show();
  await act(async () => current.setSelectedVideoModelId(short.id));
  expect(current.modelCheckWarning).toMatch(/unavailable/);
  await act(async () => current.setSelectedVideoModelId(alternative.id));
  expect(current.modelCheckWarning).toBeUndefined();
});

it('never uses a public preview as proof of supported lengths for a restored account', async () => {
  snapshot = catalog({ ...short, source: 'builtin' });
  const refresh = vi.spyOn(gateway, 'loadGateway').mockResolvedValue(snapshot);
  await show();
  expect(refresh).toHaveBeenCalledWith({ refresh: true });
  expect(current.modelCheckWarning).toMatch(/unavailable/);
  snapshot = catalog(longer);
  await show();
  expect(current.modelCheckWarning).toBeUndefined();
  expect(current.selectedVideoModel).toBe(longer);
});
