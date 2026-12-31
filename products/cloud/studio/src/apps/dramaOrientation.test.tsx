// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Model } from '../../../shared/gateway';
import {
  BUILTIN_WORKFLOW_APPS, DRAMA_AD_MODEL_PRESETS, workflowAppsApiPath, type WorkflowAppRunRecord,
} from '../../../shared/workflow-apps';
import { I18nProvider, translate } from '../i18n/I18n';
import type { LoadedGateway } from '../motion/gatewayCache';
import * as assets from '../motion/assetClient';
import * as media from '../motion/useMediaCatalog';
import * as gateway from '../motion/gatewayClient';
import { clearPrivateSwrCache, setPrivateSwrIdentity } from '../motion/swrCache';
import { WorkflowAppPage } from './WorkflowAppPage';
import {
  analyzeDraft, analyzeDraftsForVideoModel, draftRunItem, dramaVideoWarning, getRunStepLabel,
} from './dramaAdHelpers';
import { scriptImportErrorMessage } from './workflowAppErrors';
import { importScriptsLocally } from './workflowAppsClient';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const actor = { userId: 'test', workspaceId: 'test' };
const runsPath = workflowAppsApiPath('/drama-ad/runs');
const scenePath = workflowAppsApiPath('/drama-ad/scene');
const model = (id: string, ratios: string[]): Model => ({
  id: 'opendesign:' + id, modelId: id, label: id, provider: 'opendesign',
  modality: 'video', mode: 'text-to-video', source: 'live', maxInputImages: 3,
  nativeOptions: { image_roles: ['reference'], durations: { values: [4, 5] }, ratios },
});
const portrait = model('portrait', ['9:16']);
const landscape = model('landscape', ['16:9']);
const dual = model('magi-2', ['9:16', '16:9']);
const image: Model = {
  id: 'opendesign:seedream-5.0-flash', modelId: 'seedream-5.0-flash', label: 'Seedream',
  provider: 'opendesign', modality: 'image', mode: 'text-to-image', source: 'live', maxInputImages: 3,
  nativeOptions: { ratios: ['9:16', '16:9'] },
};
const sample = '(1) 5s\n店员：欢迎光临。';
let root: Root;
let container: HTMLDivElement;
const t = translate.bind(undefined, 'en');

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function button(label: string, scope: Element = container) {
  const match = Array.from(scope.querySelectorAll('button')).find(element => element.textContent?.includes(label));
  expect(match, label).toBeDefined();
  return match!;
}

async function start(
  models: Model[],
  runs: WorkflowAppRunRecord[] = [],
  scene?: (url: string, init: RequestInit) => Response | Promise<Response>,
) {
  const catalog: LoadedGateway = {
    mode: 'opendesign', models,
    status: { agents: [], capabilities: [], routes: {}, providers: [{
      id: 'opendesign', label: 'OpenDesign', configured: true, enabled: true, available: true,
      verification: 'verified', credentialSource: 'environment', mediaEntitlement: 'included', reason: '',
    }] },
  };
  vi.spyOn(media, 'useMediaCatalog').mockReturnValue({ catalog, settled: true, failed: false, retry: vi.fn() });
  vi.spyOn(gateway, 'loadGateway').mockResolvedValue(catalog);
  const submitted: unknown[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(scenePath) && scene) return scene(url, init ?? {});
    if (url === runsPath && init?.method === 'POST') {
      submitted.push(JSON.parse(String(init.body)));
      return Response.json({ runs: [], batchId: 'test' }, { status: 201 });
    }
    if (url === workflowAppsApiPath()) return Response.json({ apps: BUILTIN_WORKFLOW_APPS });
    if (url.startsWith(runsPath + '?')) return Response.json({ runs });
    if (url === workflowAppsApiPath('/drama-ad/bootstrap')) {
      return Response.json({ bootstrap: { ...actor, concurrencyLimit: 2, activeRuns: 0, todayCompleted: 0, modelPresets: DRAMA_AD_MODEL_PRESETS } });
    }
    return Response.json({}, { status: 404 });
  }));
  await act(async () => root.render(<I18nProvider initialLocale="en"><WorkflowAppPage slug="drama-ad" /></I18nProvider>));
  await act(async () => { await vi.dynamicImportSettled(); });
  return submitted;
}

async function typeScript(
  text = sample, editor = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Script Intake"]')!,
) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(editor, text);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('submits two scripts with independent frame choices through the real intake panel', async () => {
  const requests = await start([dual]);
  expect(button('Portrait 9:16').getAttribute('aria-selected')).toBe('true');
  await act(async () => button('Landscape 16:9').click());
  await typeScript();
  await act(async () => button('New script').click());
  expect(button('Portrait 9:16').getAttribute('aria-selected')).toBe('true');
  await typeScript();
  expect(requests).toHaveLength(0);
  await act(async () => button('Generate turnarounds & queue').click());
  const confirmation = document.querySelector('[role="dialog"]')!;
  expect(confirmation.textContent).toContain('Estimate unavailable');
  expect(requests).toHaveLength(0);
  await act(async () => button('Generate turnarounds & queue', confirmation).click());
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    items: [
      { script: sample, videoModel: dual.modelId, aspectRatio: '16:9' },
      { script: sample, videoModel: dual.modelId },
    ],
  });
  expect((requests[0] as { items: unknown[] }).items[1]).not.toHaveProperty('aspectRatio');
});

it('rejects incompatible landscape orders before any paid step, including mixed batches', async () => {
  const requests = await start([portrait]);
  await typeScript();
  await act(async () => button('Landscape 16:9').click());
  expect(container.textContent).toContain('portrait cannot use a turnaround for landscape video.');
  expect(button('Generate turnarounds & queue').disabled).toBe(true);
  expect(requests).toHaveLength(0);
  const warning = dramaVideoWarning(landscape, [{ durationSec: 5 }], t, [portrait, dual], ['16:9', '9:16']);
  expect(warning).toContain('Compatible model: magi-2.');
  expect(warning).not.toContain('Compatible model: portrait.');
});

it('quotes smart timing against the selected frame, including a landscape-only short model', () => {
  const original = { id: 'one', script: '导购：拿起这杯新茶先闻一闻，再轻轻摇晃杯口，看茶叶在水里舒展开来的样子。', title: 'Tea', selected: true, aspectRatio: '16:9' as const };
  const base = analyzeDraft(original);
  const [draft] = analyzeDraftsForVideoModel([original], [base], landscape);
  const durations = draft.plan.shots.map(shot => shot.durationSec);
  expect(base.plan.shots.some(shot => shot.durationSec > 5)).toBe(true);
  expect(durations.length).toBeGreaterThan(1);
  expect(durations.every(value => [4, 5].includes(value))).toBe(true);
  expect(draftRunItem(draft, 'Tea', landscape.id)).toMatchObject({ aspectRatio: '16:9', adaptedDurationsSec: durations });
});

function landscapeDelivery(): WorkflowAppRunRecord {
  const now = new Date().toISOString();
  return {
    ...actor, runId: 'wide', batchId: 'test', appSlug: 'drama-ad', title: 'Landscape run',
    mode: 'auto', status: 'succeeded', currentStep: 'completed', input: {
      title: 'Landscape run', videoModel: 'landscape', aspectRatio: '16:9',
    },
    createdAt: now, updatedAt: now, createdAtMs: 0, updatedAtMs: 0, errorMessage: null, creditsCharged: 0,
    state: {
      steps: [], traces: [], outputs: {
        final: { slot: 'final', label: 'Final Video', kind: 'video', mimeType: 'video/mp4', url: '/wide.mp4' },
      },
      turnaround: { version: 1, prompt: 'turnaround', status: 'succeeded', url: '/cast.png' },
      shots: [{
        index: 1, slot: 'shot_01', version: 1, durationSec: 5, label: 'Clip 01', status: 'succeeded',
        visualPrompt: 'Kitchen', dialogue: 'Hello', url: '/wide-01.mp4',
      }],
    },
  };
}

it('keeps the approved ratio when reopening a run and blocks retries on an incompatible model', async () => {
  const run = landscapeDelivery();
  const requests = await start([portrait, landscape], [run]);
  // A draft can have a different frame from a previously completed ad.
  await typeScript();
  await act(async () => {
    button('Landscape run', container.querySelector('#od-wa-queue')!).click();
    await vi.dynamicImportSettled();
  });
  const stage = container.querySelector('.od-wa-stage')!;
  expect(stage.getAttribute('data-ratio')).toBe('16:9');
  expect(stage.querySelector('video')?.getAttribute('src')).toBe('/wide.mp4');
  await act(async () => button('Original clips (1)').click());
  expect(button('Redo clip').disabled).toBe(true);
  expect(stage.textContent).toContain('portrait cannot use a turnaround for landscape video.');
  expect(stage.textContent).toContain('Compatible model: landscape.');
  expect(requests).toHaveLength(0);
});

const fiveOnly = { ...dual, nativeOptions: { ...dual.nativeOptions, durations: { values: [5] } } };

function tenSecondRun(status: 'succeeded' | 'failed' | 'pending', { fixed = true, dialogue = false } = {}): WorkflowAppRunRecord {
  const base = landscapeDelivery();
  const done = status === 'succeeded';
  return {
    ...base, status: done ? 'succeeded' : 'failed', currentStep: done ? 'completed' : 'shots',
    input: { ...base.input, ...(fixed && { targetDurationSec: 10, adaptedDurationsSec: [10] }) },
    state: {
      ...base.state, outputs: done ? base.state.outputs : {},
      plan: { title: '', visualStyle: '', characters: [], beats: [], srt: '', sourceTimeline: dialogue },
      shots: [{ ...base.state.shots![0], status, durationSec: 10, url: done ? '/wide-01.mp4' : undefined }],
    },
  };
}

it.each([
  { video: fiveOnly, warning: 'magi-2 cannot render 10s clips.' },
  { video: { ...dual, nativeOptions: { ratios: ['16:9', '9:16'] } }, warning: 'Choose a video model that supports a fixed duration.' },
])('blocks incompatible redo on fixed-duration deliveries with "$warning"', async ({ video, warning }) => {
  const run = tenSecondRun('succeeded');
  await start([video], [run]);
  await act(async () => button(run.title, container.querySelector('#od-wa-queue')!).click());
  await act(async () => button('Original clips (1)').click());
  expect(button('Redo clip').disabled).toBe(true);
  expect(container.querySelector('.od-wa-stage')?.textContent).toContain(warning);
  await act(async () => button('Redo clip').click());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(container.querySelector('.od-wa-stage video')?.getAttribute('src')).toBe('/wide.mp4');
});

it.each(['failed', 'pending'] as const)('blocks an incompatible fixed-duration %s batch before charging', async status => {
  const run = tenSecondRun(status);
  await start([fiveOnly], [run]);
  await act(async () => button(run.title, container.querySelector('#od-wa-queue')!).click());
  const stage = container.querySelector('.od-wa-stage')!;
  expect(stage.textContent).toContain('magi-2 cannot render 10s clips.');
  expect(button(status === 'failed' ? 'Retry failed with' : 'Continue with', stage).disabled).toBe(true);
  if (status === 'failed') expect(button('Retry · Billed again', stage).disabled).toBe(true);
});

it('allows the two-part dialogue retry but keeps the unsupported single retry disabled', async () => {
  const run = tenSecondRun('failed', { dialogue: true });
  await start([fiveOnly], [run]);
  await act(async () => button(run.title, container.querySelector('#od-wa-queue')!).click());
  const stage = container.querySelector('.od-wa-stage')!;
  expect(button('Split and retry with magi-2 (2 clips)', stage).disabled).toBe(false);
  expect(button('Retry · Billed again', stage).disabled).toBe(true);
  expect(stage.textContent).not.toContain('cannot render');
});

it.each([
  { fixed: false, video: fiveOnly },
  { fixed: true, video: { ...dual, nativeOptions: { ...dual.nativeOptions, durations: { values: [10] } } } },
])('allows compatible free-form redo even when the quote is unavailable (fixed=$fixed)', async ({ fixed, video }) => {
  const run = tenSecondRun('succeeded', { fixed });
  await start([video], [run]);
  await act(async () => button(run.title, container.querySelector('#od-wa-queue')!).click());
  await act(async () => button('Original clips (1)').click());
  expect(button('Redo clip').disabled).toBe(false);
  await act(async () => button('Redo clip').click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Estimate unavailable');
});

it('localizes a cancelled step and never surfaces a parser exception in an upload toast', async () => {
  const zh = translate.bind(undefined, 'zh-CN');
  expect(getRunStepLabel({ status: 'cancelled', currentStep: 'cancelled' }, zh)).toBe('已取消');
  for (const [file, expected] of [
    [new File(['bad archive'], 'bad.docx'), '无法解析 DOCX'],
    [new File([], 'empty.txt'), '可读取的脚本内容'],
  ] as const) {
    const failure = await importScriptsLocally(file).catch(error => error);
    expect(failure).toBeInstanceOf(Error);
    const label = scriptImportErrorMessage(failure, file.name, zh);
    expect(label).toContain(file.name);
    expect(label).not.toContain(failure.message);
    expect(label).toContain(expected);
  }
});

async function openScene() {
  await act(async () => button('Generate scene image').click());
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog).toBeTruthy();
  return dialog;
}

const reference = { assetId: 'counter', versionId: 'still-v1' };
const sceneResult = { state: 'ready', jobId: 'job_1', reference, mimeType: 'image/png', sizeBytes: 128 };
const scenePreview = () => container.querySelector<HTMLImageElement>('[aria-label="Preview scene image"] img');

it('requires separate consent for a landscape scene, ties the result to the right draft and never queues a video on confirmation', async () => {
  let finish!: (response: Response) => void;
  const order = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>(resolve => { finish = resolve; }));
  const submitted = await start([image, dual], [], order);
  await typeScript();
  await act(async () => button('Landscape 16:9').click());
  const first = await openScene();
  expect(first.textContent).toContain('Seedream · 16:9');
  expect(first.textContent).toContain('Estimate unavailable');
  expect(first.textContent).not.toContain('$0.04');
  expect(first.textContent).toContain('One image is billed separately');
  await act(async () => button('Cancel', first).click());
  expect(order).not.toHaveBeenCalled();
  const dialog = await openScene();
  const description = 'Garden courtyard with a timber door on the left.';
  await typeScript(description, dialog.querySelector('textarea')!);
  expect(order).not.toHaveBeenCalled();
  await act(async () => button('Confirm and generate', dialog).click());
  expect(order).toHaveBeenCalledTimes(1);
  const [path, init] = order.mock.calls[0];
  expect(path).toBe(scenePath);
  expect(init.method).toBe('POST');
  expect(init.headers).toMatchObject({
    'x-studio-draft-user-id': actor.userId, 'x-studio-draft-workspace-id': actor.workspaceId,
  });
  expect(JSON.parse(String(init.body))).toMatchObject({
    script: '', description, imageModel: image.id, requestId: expect.any(String), aspectRatio: '16:9', confirmed: true,
  });
  expect(button('Generate turnarounds & queue').disabled).toBe(true);
  await act(async () => button('Portrait 9:16').click());
  expect(button('Landscape 16:9').getAttribute('aria-selected')).toBe('true');
  await act(async () => button('New script').click());
  await typeScript();
  await act(async () => finish(Response.json(sceneResult)));
  expect(scenePreview()).toBeNull();
  expect(submitted).toHaveLength(0);
  await act(async () => button('Script 1').click());
  expect(scenePreview()?.src).toContain('/counter/versions/still-v1/file');
  await act(async () => button('Generate turnarounds & queue').click());
  const confirmation = document.querySelector('[role="dialog"]')!;
  expect(confirmation.textContent).toContain('Estimate unavailable');
  expect(submitted).toHaveLength(0);
  await act(async () => button('Generate turnarounds & queue', confirmation).click());
  expect(submitted).toHaveLength(1);
  const { items } = submitted[0] as { items: unknown[] };
  expect(items[0]).toMatchObject({ aspectRatio: '16:9', sceneReference: reference });
  expect(items[1]).not.toHaveProperty('sceneReference');
  expect(order).toHaveBeenCalledTimes(1);
});

it('polls pending scenes using the original receipt and stops as soon as the image is available', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const scene = vi.fn((_url: string, init: RequestInit) => Response.json(
    init.method === 'POST' ? { state: 'pending', jobId: sceneResult.jobId } : sceneResult,
  ));
  const submitted = await start([image, dual], [], scene);
  await typeScript();
  const dialog = await openScene();
  await act(async () => button('Confirm and generate', dialog).click());
  expect(container.textContent).toContain('Generating scene image...');
  expect(scene).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(scene.mock.calls.map(([url, init]) => [url, init.method ?? 'GET'])).toEqual([
    [scenePath, 'POST'], [scenePath + '/job_1', 'GET'],
  ]);
  expect(scenePreview()?.src).toContain('/counter/versions/still-v1/file');
  expect(submitted).toHaveLength(0);
});

it('releases pending scene work when leaving the account and requires fresh consent after returning', async () => {
  setPrivateSwrIdentity(actor);
  try {
    const scene = vi.fn((_url: string, _init: RequestInit) => Response.json({ state: 'pending', jobId: 'job_1' }));
    const submitted = await start([image, dual], [], scene);
    await typeScript();
    const first = await openScene();
    await act(async () => button('Confirm and generate', first).click());
    expect(container.textContent).toContain('Generating scene image...');
    const signal = scene.mock.calls[0][1].signal;
    await act(async () => clearPrivateSwrCache());
    expect(container.textContent).toContain('Replace or remove the flagged scene image.');
    await act(async () => { setPrivateSwrIdentity(actor); });
    const second = await openScene();
    expect(scene).toHaveBeenCalledTimes(1);
    await act(async () => button('Confirm and generate', second).click());
    expect(scene).toHaveBeenCalledTimes(2);
    expect(signal?.aborted).toBe(true);
    expect(scene.mock.calls[1][1].signal?.aborted).toBe(false);
    expect(submitted).toHaveLength(0);
  } finally {
    await act(async () => clearPrivateSwrCache());
  }
});

it('pauses hidden scene polling and restores the original draft when the tab returns', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  const setHidden = (value: boolean) => {
    hidden = value;
    container.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  };
  const scene = vi.fn((_url: string, init: RequestInit) => Response.json(
    init.method === 'POST' ? { state: 'pending', jobId: sceneResult.jobId } : sceneResult,
  ));
  await start([image, dual], [], scene);
  await typeScript();
  const dialog = await openScene();
  await act(async () => button('Confirm and generate', dialog).click());
  await act(async () => button('New script').click());
  await act(async () => setHidden(true));
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(scene).toHaveBeenCalledTimes(1);
  await act(async () => setHidden(false));
  expect(scene.mock.calls.map(([url]) => url)).toEqual([scenePath, scenePath + '/job_1']);
  expect(scenePreview()).toBeNull();
  await act(async () => button('Script 1').click());
  expect(scenePreview()?.src).toContain('/counter/versions/still-v1/file');
});

it('recovers a lost scene POST response by request ID even when the first lookup is inconclusive', async () => {
  let lookups = 0;
  const scene = vi.fn((_url: string, init: RequestInit) => {
    if (init.method === 'POST') throw new TypeError('Connection lost after acceptance');
    return Response.json(++lookups === 1 ? { state: 'unknown', jobId: '' } : sceneResult);
  });
  const submitted = await start([image, dual], [], scene);
  await typeScript();
  const dialog = await openScene();
  await act(async () => button('Confirm and generate', dialog).click());
  const { requestId } = JSON.parse(String(scene.mock.calls[0][1].body));
  expect(requestId).toBeTruthy();
  await act(async () => button('Check status').click());
  expect(button('Generate turnarounds & queue').disabled).toBe(true);
  await act(async () => button('Check status').click());
  const lookup = scenePath + '/requests/' + requestId;
  expect(scene.mock.calls.map(([url, init]) => [url, init.method ?? 'GET'])).toEqual([
    [scenePath, 'POST'], [lookup, 'GET'], [lookup, 'GET'],
  ]);
  expect(scenePreview()?.src).toContain('/counter/versions/still-v1/file');
  expect(submitted).toHaveLength(0);
});

it('bounds polling after a timeout and switches from request ID to job ID without paying again', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  const scene = vi.fn((url: string, init: RequestInit) => {
    if (init.method === 'POST') return new Response(null, { status: 408 });
    return Response.json(url.includes('/requests/') ? { state: 'pending', jobId: sceneResult.jobId } : sceneResult);
  });
  await start([image, dual], [], scene);
  await typeScript();
  const dialog = await openScene();
  await act(async () => button('Confirm and generate', dialog).click());
  await act(async () => button('Check status').click());
  vi.setSystemTime(Date.now() + 5 * 60_000);
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(scene).toHaveBeenCalledTimes(2);
  await act(async () => button('Check status').click());
  expect(scene.mock.calls[2][0]).toBe(scenePath + '/job_1');
  expect(scenePreview()?.src).toContain('/counter/versions/still-v1/file');
  expect(scene.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1);
});

it('uses only the existing receipt to recover an unconfirmed scene and infers the setting from the original text', async () => {
  const scene = vi.fn((_url: string, init: RequestInit) => Response.json(
    init.method === 'POST' ? { state: 'unknown', jobId: sceneResult.jobId } : sceneResult,
  ));
  const submitted = await start([image, dual], [], scene);
  await typeScript();
  const dialog = await openScene();
  await act(async () => button('Confirm and generate', dialog).click());
  expect(scene).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(scene.mock.calls[0][1].body))).toMatchObject({
    script: sample, description: '', aspectRatio: '9:16', confirmed: true,
  });
  expect(button('Generate turnarounds & queue').disabled).toBe(true);
  expect(container.textContent).toContain('Result unconfirmed');
  await act(async () => button('Check status').click());
  expect(scene.mock.calls.map(([url, init]) => [url, init.method ?? 'GET'])).toEqual([
    [scenePath, 'POST'], [scenePath + '/job_1', 'GET'],
  ]);
  expect(scenePreview()?.src).toContain('/counter/versions/still-v1/file');
  expect(submitted).toHaveLength(0);
  expect(button('Generate turnarounds & queue').disabled).toBe(false);
});

it('uploads a versioned scene without generating an image, rejects unsupported files and keeps product references separate', async () => {
  const scene = vi.fn(() => Response.json(sceneResult));
  const upload = vi.spyOn(assets, 'uploadLibraryAsset').mockResolvedValue({
    id: 'room', name: 'room', modality: 'image', currentVersionId: 'v2', createdAt: 0, updatedAt: 0,
    versions: [{
      id: 'v2', createdAt: 0, source: 'upload', filename: 'room.png',
      mimeType: 'image/png', bytes: 32, sha256: '', references: [],
    }],
  });
  const submitted = await start([image, dual], [], scene);
  await typeScript();
  const choose = async (file: File) => {
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Upload scene image"]')!;
    const files = new DataTransfer();
    files.items.add(file);
    await act(async () => {
      input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  await choose(new File(['wrong type'], 'room.gif', { type: 'image/gif' }));
  expect(upload).not.toHaveBeenCalled();
  expect(button('Generate turnarounds & queue').disabled).toBe(true);
  await choose(new File(['image'], 'room.png', { type: 'image/png' }));
  expect(upload).toHaveBeenCalledTimes(1);
  expect(scenePreview()?.src).toContain('/room/versions/v2/file');
  expect(container.querySelector('[aria-label="Preview product photo"]')).toBeNull();
  await act(async () => button('Generate turnarounds & queue').click());
  const confirmation = document.querySelector('[role="dialog"]')!;
  expect(confirmation.textContent).toContain('Estimate unavailable');
  expect(submitted).toHaveLength(0);
  await act(async () => button('Generate turnarounds & queue', confirmation).click());
  expect(submitted).toHaveLength(1);
  const { items } = submitted[0] as { items: unknown[] };
  expect(items[0]).toMatchObject({ sceneReference: { assetId: 'room', versionId: 'v2' } });
  expect(items[0]).not.toHaveProperty('productReference');
  expect(scene).not.toHaveBeenCalled();
});

it('disables paid scene generation when the model cannot accept both the cast and a fixed scene', async () => {
  const scene = vi.fn(() => Response.json(sceneResult));
  await start([image, { ...dual, maxInputImages: 1 }], [], scene);
  await typeScript();
  const dialog = await openScene();
  expect(button('Confirm and generate', dialog).disabled).toBe(true);
  expect(dialog.textContent).toContain('supports all reference images');
  expect(scene).not.toHaveBeenCalled();
});
