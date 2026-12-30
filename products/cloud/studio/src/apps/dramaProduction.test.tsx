// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Model } from '../../../shared/gateway';
import {
  BUILTIN_WORKFLOW_APPS, DRAMA_AD_MODEL_PRESETS, workflowAppsApiPath, type WorkflowAppRunRecord,
} from '../../../shared/workflow-apps';
import { I18nProvider } from '../i18n/I18n';
import type { LoadedGateway } from '../motion/gatewayCache';
import { UnsentContent } from '../motion/unsentContent';
import * as assets from '../motion/assetClient';
import * as media from '../motion/useMediaCatalog';
import * as gateway from '../motion/gatewayClient';
import * as pricing from './dramaQuoteContext';
import { WorkflowAppPage } from './WorkflowAppPage';
import { analyzeDraft, draftRunItem } from './dramaAdHelpers';
import { shouldGenerateScene } from './dramaProduction';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const actor = { userId: 'test', workspaceId: 'test' };
const runsPath = workflowAppsApiPath('/drama-ad/runs');
const model = (id: string, ratios: string[]): Model => ({
  id: 'opendesign:' + id, modelId: id, label: id, provider: 'opendesign',
  modality: 'video', mode: 'text-to-video', source: 'live', maxInputImages: 3,
  nativeOptions: { image_roles: ['reference'], durations: { values: [4, 5] }, ratios },
});
const dual = model('magi-2', ['9:16', '16:9']);
const image: Model = {
  id: 'opendesign:seedream-5.0-flash', modelId: 'seedream-5.0-flash', label: 'Seedream',
  provider: 'opendesign', modality: 'image', mode: 'text-to-image', source: 'live', supportsImageReference: true, maxInputImages: 3,
  nativeOptions: { ratios: ['9:16', '16:9'] },
};
const sample = '(1) 5s\n店员：欢迎光临。';
let root: Root;
let container: HTMLDivElement;
const checks = new Set<() => boolean>();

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
  enabled = true,
  runs: WorkflowAppRunRecord[] = [],
  locale: 'en' | 'zh-CN' = 'en',
  videoModel: Model = dual,
  missingQuote?: 'image' | 'video',
  targets = enabled,
) {
  const catalog: LoadedGateway = {
    mode: 'opendesign', models: [image, videoModel],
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
    if (url.endsWith('/models/estimate-batch')) {
      const { items } = JSON.parse(String(init?.body));
      return Response.json({ estimates: items.map(({ id, nodeType }: { id: string; nodeType: string }) => {
        if (nodeType === missingQuote) return { id, error: 'estimate_unavailable' };
        return { id, costUsd: nodeType === 'image' ? 0.018 : 0.4, exact: false, waived: false, batchCount: 1 };
      }) });
    }
    if (url.startsWith(runsPath + '/') && init?.method === 'POST') {
      submitted.push({ url, ...JSON.parse(String(init.body)) });
      return Response.json({ run: runs[0] });
    }
    if (url === runsPath && init?.method === 'POST') {
      submitted.push(JSON.parse(String(init.body)));
      return Response.json({ runs: [{ ...example(), status: 'queued', currentStep: 'plan', state: { steps: [], traces: [] } }], batchId: 'test' }, { status: 201 });
    }
    if (url === workflowAppsApiPath()) return Response.json({ apps: BUILTIN_WORKFLOW_APPS });
    if (url.startsWith(runsPath + '?')) return Response.json({ runs });
    if (url === workflowAppsApiPath('/drama-ad/bootstrap')) {
      return Response.json({ bootstrap: { ...actor, dramaImageReview: enabled, dramaReferenceTargets: targets,
        concurrencyLimit: 2, activeRuns: 0, todayCompleted: 0, modelPresets: DRAMA_AD_MODEL_PRESETS } });
    }
    return Response.json({}, { status: 404 });
  }));
  await act(async () => root.render(
    <UnsentContent.Provider value={{ checks, request: vi.fn() }}>
      <I18nProvider initialLocale={locale}><WorkflowAppPage slug="drama-ad" /></I18nProvider>
    </UnsentContent.Provider>,
  ));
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


function example(): WorkflowAppRunRecord {
  const now = new Date().toISOString();
  return {
    ...actor, runId: 'pair', batchId: 'test', appSlug: 'drama-ad', title: 'Afternoon shift',
    mode: 'confirm_turnaround', status: 'awaiting_confirmation', currentStep: 'confirm_turnaround',
    input: { title: 'Afternoon shift', script: sample, videoModel: dual.modelId, imageModel: image.modelId,
      sceneReference: { assetId: 'room', versionId: 'r3' } },
    createdAt: now, updatedAt: now, createdAtMs: 0, updatedAtMs: 0, errorMessage: null, creditsCharged: 0,
    state: {
      steps: [], traces: [], outputs: {},
      turnaround: { version: 1, prompt: 'cast', status: 'succeeded', assetId: 'cast', versionId: 'c1', url: '/cast.png' },
      scene: { version: 3, prompt: 'room', status: 'succeeded', assetId: 'room', versionId: 'r3', url: '/room.png' },
      shots: [{ index: 1, slot: 'shot_01', version: 1, durationSec: 5, label: 'Clip 01', status: 'pending',
        visualPrompt: 'Shop', dialogue: 'Hello' }],
    },
  };
}

function dialog() { return document.querySelector('[role="dialog"]')!; }

function checkbox(label: string) {
  const control = Array.from(container.querySelectorAll<HTMLInputElement>('.od-wa-intake input[type="checkbox"]'))
    .find(input => input.closest('label')?.textContent?.includes(label));
  expect(control, label).toBeDefined();
  return control!;
}

it('keeps the queue and task beside intake with a single localized copy action', async () => {
  await start(true, [example()], 'zh-CN');
  expect(container.querySelector('.od-wa-topbar')!.textContent).not.toMatch(/生产队列|继续写脚本/);
  expect(container.querySelector('#od-wa-queue')?.getAttribute('aria-label')).toBe('生产队列');
  expect(container.querySelector('.od-wa-intake textarea')).not.toBeNull();
  const taskHeader = container.querySelector('.od-wa-stage .od-wa-pane-head')!;
  expect(button('复制任务', taskHeader).disabled).toBe(false);
  expect(taskHeader.textContent).not.toContain('复制到编辑区');
  expect(container.textContent).not.toMatch(/24h\s*(?:云端)?(?:生产|排产)?队列|排产队列/);
});

it('groups the two reference inputs before framing and timing and removes redundant intake controls', async () => {
  await start(true, [], 'zh-CN');
  const intake = container.querySelector('.od-wa-intake')!;
  expect(button('添加参考图', intake).closest('.od-wa-visual')).not.toBeNull();
  expect(button('上传商品参考图', intake).closest('.od-wa-product-photo')).not.toBeNull();
  const fields = ['.od-wa-visual', '.od-wa-product-photo', '.od-wa-frame', '.od-wa-duration'];
  const ordered = Array.from(intake.querySelectorAll(fields.join(', ')));
  expect(ordered.map(node => fields.find(selector => node.matches(selector)))).toEqual(fields);
  expect(intake.querySelector('.od-wa-scene, .od-wa-note-box')).toBeNull();
  expect(intake.textContent).not.toMatch(/执行方式|上传场景图|改编要求|视频底模/);
  expect(intake.textContent).toContain('视频模型');
  expect(intake.textContent).not.toContain('生成三视图时一并生成固定场景图');
  expect(intake.querySelector('.od-wa-scene-check')).toBeNull();
  expect(checkbox('免审图，直接生成视频').checked).toBe(false);
});

it('expands one script directly below its title without changing which scripts are in the batch', async () => {
  await start();
  const intake = container.querySelector('.od-wa-intake')!;
  const titles = () => Array.from(intake.querySelectorAll<HTMLButtonElement>('.od-wa-draft-select'));
  const checks = () => Array.from(intake.querySelectorAll<HTMLInputElement>('.od-wa-draft-row input[type="checkbox"]'));
  const select = (index: number) => act(async () => titles()[index].click());
  const expectOpen = (index: number, text: string) => {
    const rows = titles().map(title => title.closest('.od-wa-draft-row')!);
    expect(rows).toHaveLength(3);
    titles().forEach((title, i) => expect(title.getAttribute('aria-expanded')).toBe(String(i === index)));
    expect(intake.querySelectorAll('.od-wa-editor')).toHaveLength(1);
    const editor = intake.querySelector('.od-wa-editor')!;
    expect(rows[index].nextElementSibling).toBe(editor);
    if (index < 2) expect(editor.nextElementSibling).toBe(rows[index + 1]);
    expect(editor.querySelector<HTMLTextAreaElement>('textarea[aria-label="Script Intake"]')!.value).toBe(text);
  };

  expect(titles()).toHaveLength(0);
  expect(intake.querySelector('.od-wa-editor-head input[type="checkbox"]')).not.toBeNull();
  await typeScript(sample);
  await act(async () => button('New script', intake).click());
  await typeScript('店员：您需要什么？');
  await act(async () => button('New script', intake).click());
  await typeScript('店员：下次再见。');
  expectOpen(2, '店员：下次再见。');

  await select(1);
  expectOpen(1, '店员：您需要什么？');
  await typeScript('店员：需要帮忙吗？');
  expect(checks().map(input => input.checked)).toEqual([true, true, true]);
  await act(async () => checks()[0].click());
  expectOpen(1, '店员：需要帮忙吗？');
  expect(checks().map(input => input.checked)).toEqual([false, true, true]);
  await select(0);
  expectOpen(0, sample);
  await select(0);
  expect(intake.querySelector('.od-wa-editor')).toBeNull();
  expect(titles().map(title => title.getAttribute('aria-expanded'))).toEqual(['false', 'false', 'false']);
  await select(0);
  expectOpen(0, sample);
  await select(1);
  expectOpen(1, '店员：需要帮忙吗？');
  expect(checks().map(input => input.checked)).toEqual([false, true, true]);
});

it('only submits automatic video generation after opting out of review and confirming the full charge', async () => {
  vi.useFakeTimers();
  vi.spyOn(pricing, 'useDramaQuoteOwner').mockReturnValue({ workspaceId: 'external', scope: 'owner' });
  const requests = await start();
  await typeScript();
  expect(container.querySelector('.od-wa-est-usd')?.textContent).toBe('Estimating…');
  await act(async () => { await vi.advanceTimersByTimeAsync(350); });
  const skip = checkbox('Skip image review and generate video directly');
  const estimate = () => container.querySelector('.od-wa-intake .od-wa-est-usd')?.textContent;
  expect(skip.checked).toBe(false);
  expect(estimate()).toBe('$0.036');
  await act(async () => skip.click());
  expect(estimate()).toBe('$0.436');
  await act(async () => button('Queue for automatic production').click());
  expect(dialog().textContent).toContain('$0.436');
  expect(dialog().textContent).toContain('Character turnaround × 1 · Scene image × 1');
  expect(dialog().textContent).toContain('This includes automatic video generation without image review.');
  await act(async () => button('Cancel', dialog()).click());
  expect(requests).toEqual([]);

  await act(async () => skip.click());
  expect(estimate()).toBe('$0.036');
  expect(button('Queue cast and scenes').disabled).toBe(false);
  await act(async () => skip.click());
  await act(async () => button('Queue for automatic production').click());
  expect(requests).toEqual([]);
  await act(async () => button('Queue for automatic production', dialog()).click());
  expect(requests).toMatchObject([{ mode: 'auto', items: [{ script: sample, generateScene: true }] }]);
});

it.each(['image', 'video'] as const)('requires a quote for the adjusted batch stage when %s pricing fails', async missing => {
  vi.useFakeTimers();
  vi.spyOn(pricing, 'useDramaQuoteOwner').mockReturnValue({ workspaceId: 'external', scope: 'owner' });
  const requests = await start(true, [], 'en', dual, missing);
  const adjusted = '李明：我和老周好久没见过面了，你什么时候有时间，我请你们去看电影吧！';
  await typeScript(adjusted);
  await act(async () => button('New script').click());
  await typeScript(sample);
  await act(async () => { await vi.advanceTimersByTimeAsync(350); });
  expect(container.textContent).toContain('Adjusted for magi-2');
  const skip = checkbox('Skip image review and generate video directly');
  await act(async () => skip.click());
  expect(button('Queue for automatic production').disabled).toBe(true);
  await act(async () => skip.click());
  const queue = button('Queue cast and scenes');
  expect(queue.disabled).toBe(missing === 'image');
  await act(async () => queue.click());
  expect(requests).toEqual([]);
  if (missing === 'image') return;
  expect(dialog().textContent).toContain('Adjusted for magi-2');
  expect(dialog().textContent).toContain('Images now (4) · $0.072');
  expect(dialog().textContent).toContain('No video estimate for magi-2.');
  await act(async () => button('Queue cast and scenes', dialog()).click());
  expect(requests).toMatchObject([{ mode: 'confirm_turnaround', items: [
    { script: adjusted, adaptedDurationsSec: [5] }, { script: sample },
  ] }]);
});

async function setDuration() {
  await act(async () => button('Auto match').click());
  const duration = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
    .find(item => item.textContent === '45s');
  await act(async () => duration!.click());
}

it('protects a frame or duration choice on exit without warning for the default blank draft', async () => {
  await start();
  const unsent = () => [...checks].some(check => check());
  expect(unsent()).toBe(false);
  await act(async () => button('Landscape 16:9').click());
  expect(unsent()).toBe(true);
  await act(async () => button('Portrait 9:16').click());
  expect(unsent()).toBe(false);
  await setDuration();
  expect(unsent()).toBe(true);
});

it('keeps empty scripts with just a chosen frame or duration when another script is queued', async () => {
  const requests = await start();
  await act(async () => button('Landscape 16:9').click());
  await act(async () => button('New script').click());
  await setDuration();
  await act(async () => button('New script').click());
  await typeScript();
  await act(async () => button('Queue cast and scenes').click());
  await act(async () => button('Queue cast and scenes', dialog()).click());
  expect(requests).toMatchObject([{ items: [{ script: sample }] }]);
  const drafts = container.querySelectorAll<HTMLButtonElement>('.od-wa-draft-select');
  expect(drafts).toHaveLength(3);
  await act(async () => drafts[0].click());
  expect(button('Landscape 16:9').getAttribute('aria-selected')).toBe('true');
  await act(async () => drafts[1].click());
  expect(container.querySelector('.od-wa-duration')?.textContent).toContain('45s');
});

it.each([
  ['missing', 'Replace or remove the flagged references.'],
  ['untagged', 'Choose a use for each reference image.'],
  ['duration', 'This model cannot match the target duration.'],
])('identifies a %s issue on a collapsed draft without changing selection', async (issue, warning) => {
  const run = example();
  const reference = { assetId: 'style', versionId: 'v1' };
  const requests = await openReview({ ...run, input: { ...run.input, sceneReference: undefined,
    ...(issue === 'duration' ? { targetDurationSec: 62 } : { visualReferences: [reference] }) } });
  vi.spyOn(assets, 'assetRequest').mockResolvedValue({ asset: {
    id: reference.assetId, modality: 'image', trashedAt: issue === 'missing' ? 1 : undefined,
    versions: [{ id: reference.versionId, bytes: 20, mimeType: 'image/jpeg' }],
  } });
  await act(async () => button('Copy task', container.querySelector('.od-wa-stage')!).click());
  await act(async () => button('New script').click());
  const row = button('Afternoon shift copy', container.querySelector('.od-wa-intake')!);
  expect(row.getAttribute('aria-expanded')).toBe('false');
  expect(row.getAttribute('aria-description')).toContain(warning);
  // Disclosure and warning icons, plus a thumbnail indicator only for usable images.
  expect(row.querySelectorAll('svg')).toHaveLength(issue === 'untagged' ? 3 : 2);
  expect(requests).toHaveLength(0);
});

it.each([true, false])('protects ordered image assignments when server support is %s', async targets => {
  const requests = await start(true, [], 'en', dual, undefined, targets);
  const fileAsset = (id: string) => ({
    id, name: id, modality: 'image' as const, currentVersionId: 'v1', createdAt: 0, updatedAt: 0,
    versions: [{ id: 'v1', createdAt: 0, source: 'upload' as const, filename: id, mimeType: 'image/png',
      bytes: 32, sha256: '', references: [] }],
  });
  let release!: (asset: ReturnType<typeof fileAsset>) => void;
  vi.spyOn(assets, 'uploadLibraryAsset')
    .mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
    .mockResolvedValueOnce(fileAsset('look'));
  await typeScript();
  await typeScript('Use Image 1 for the shop and Image 2 for lighting.', container.querySelector('.od-wa-visual textarea')!);
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Reference images"]')!;
  const files = new DataTransfer();
  for (const id of ['shop', 'look']) files.items.add(new File(['img'], id + '.png', { type: 'image/png' }));
  await act(async () => {
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(button('Queue cast and scenes').disabled).toBe(true);
  await act(async () => release(fileAsset('shop')));
  expect(button('Queue cast and scenes').disabled).toBe(true);
  if (!targets) {
    expect(container.textContent).toContain('This server does not support the new production settings yet.');
    expect(requests).toHaveLength(0);
    return;
  }
  expect(container.textContent).toContain('Choose a use for each reference image.');
  for (const label of ['Scene image', 'Character / style']) {
    await act(async () => button('Choose use').click());
    const choice = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
      .find(option => option.textContent === label);
    await act(async () => choice!.click());
  }
  expect(button('Queue cast and scenes').disabled).toBe(false);
  await act(async () => button('Queue cast and scenes').click());
  expect(requests).toHaveLength(0);
  expect(dialog().textContent).toContain('Images now (2)');
  await act(async () => button('Queue cast and scenes', dialog()).click());
  expect(requests).toMatchObject([{ mode: 'confirm_turnaround', items: [{
    script: sample, generateScene: true, visualRequirements: 'Use Image 1 for the shop and Image 2 for lighting.',
    visualReferences: [{ assetId: 'shop', versionId: 'v1' }, { assetId: 'look', versionId: 'v1' }],
    visualReferenceTargets: ['scene', 'turnaround'],
  }] }]);
  expect(container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Script Intake"]')!.value).toBe('');
  expect(container.querySelectorAll('.od-wa-ref-item')).toHaveLength(2);
  expect(container.querySelector('.od-wa-q-list')?.textContent).toContain('Afternoon shift');
});

it('preserves a pinned scene and reserves the product slot before adding another billable image', () => {
  const draft = analyzeDraft({ id: 'shop', title: 'Morning', script: sample, selected: true });
  const photo = { status: 'ready' as const, name: 'shop.png', mimeType: 'image/png', sizeBytes: 32,
    reference: { assetId: 'shop', versionId: 'v1' } };
  const pinned = { ...draft, scenePhoto: photo };
  const generateScene = shouldGenerateScene(pinned, image, dual);
  expect(generateScene).toBe(false);
  const item = draftRunItem({ ...pinned, generateScene }, 'Morning');
  expect(item.sceneReference).toEqual(photo.reference);
  expect(item).not.toHaveProperty('generateScene');
  const withProduct = { ...draft, templateId: undefined, productPhoto: photo };
  expect(shouldGenerateScene(withProduct, image, { ...dual, maxInputImages: 2 })).toBe(false);
  expect(shouldGenerateScene(withProduct, image, dual)).toBe(true);
});

it('only quotes and requests a turnaround when the video model accepts a single reference', async () => {
  vi.useFakeTimers();
  vi.spyOn(pricing, 'useDramaQuoteOwner').mockReturnValue({ workspaceId: 'external', scope: 'owner' });
  const requests = await start(true, [], 'en', { ...dual, maxInputImages: 1 });
  await typeScript();
  expect(container.querySelector('.od-wa-est-usd')?.textContent).toBe('Estimating…');
  await act(async () => { await vi.advanceTimersByTimeAsync(350); });
  expect(container.querySelector('.od-wa-intake .od-wa-est-usd')?.textContent).toBe('$0.018');
  expect(container.querySelector('.od-wa-intake')?.textContent).toContain('Total: $0.418');
  const submit = button('Generate turnarounds & queue');
  expect(submit.disabled).toBe(false);
  await act(async () => submit.click());
  expect(requests).toEqual([]);
  expect(dialog().textContent).toContain('$0.018');
  await act(async () => button('Generate turnarounds & queue', dialog()).click());
  expect(requests).toMatchObject([{ mode: 'confirm_turnaround', items: [{ script: sample }] }]);
  expect(requests[0]).not.toHaveProperty('items.0.generateScene');
  expect(requests[0]).not.toHaveProperty('items.0.sceneReference');
});

it('never sends production-only options to a server that predates image review', async () => {
  const requests = await start(false);
  await typeScript();
  await typeScript('A quiet store', container.querySelector('.od-wa-visual textarea')!);
  expect(button('Generate turnarounds & queue').disabled).toBe(true);
  expect(container.textContent).toContain('This server does not support');
  expect(requests).toEqual([]);
});

async function openReview(run = example()) {
  const requests = await start(true, [run]);
  await act(async () => button(run.title, container.querySelector('#od-wa-queue')!).click());
  return requests;
}

function expectReviewStage() {
  const stage = container.querySelector('.od-wa-stage')!;
  expect(stage.querySelector('.od-wa-pane-title-text')?.textContent).toBe('Review before rendering');
  expect(stage.querySelectorAll('.od-wa-review .od-wa-review-image')).toHaveLength(2);
  expect(stage.querySelector('.od-wa-review .od-wa-render-button')).not.toBeNull();
  expect(stage.querySelector('[role="tablist"], .od-wa-tabs-list, .od-wa-cinema-viewport, .od-wa-dl-row, video')).toBeNull();
  expect(stage.textContent).not.toMatch(/Final Video|Clean Cut|Rough Cut|Editor Handoff Downloads/);
}

it('shows planning, review, clip progress and delivery as a run advances without a manual tab change', async () => {
  const review = example();
  const runs: WorkflowAppRunRecord[] = [{ ...review, status: 'queued', currentStep: 'plan',
    state: { steps: [], traces: [], outputs: {} } }];
  const requests = await start(true, runs);
  await act(async () => button(review.title, container.querySelector('#od-wa-queue')!).click());
  const refresh = () => act(async () => container.querySelector<HTMLButtonElement>('#od-wa-queue button[aria-label="Refresh"]')!.click());
  expect(container.querySelector('.od-wa-stage .od-wa-render-button')).toBeNull();
  runs[0] = review;
  await refresh();
  expectReviewStage();
  await act(async () => button('Shots', container.querySelector('.od-wa-stage')!).click());
  expect(container.querySelector('.od-wa-planned-shot')?.textContent).toContain('Hello');
  runs[0] = { ...review, status: 'running', currentStep: 'shots', state: { ...review.state,
    shots: [{ ...review.state.shots![0], status: 'running', progress: 42 }],
  } };
  await refresh();
  expect(container.querySelector('.od-wa-stage .od-wa-shots-progress')?.textContent).toContain('42%');
  expect(container.querySelector('.od-wa-stage .od-wa-shot-line')?.textContent).toContain('Hello');
  expect(container.querySelector('.od-wa-stage .od-wa-render-button, .od-wa-stage video')).toBeNull();
  runs[0] = { ...review, status: 'succeeded', currentStep: 'completed', state: { ...review.state, outputs: {
    final: { slot: 'final', label: 'Final', kind: 'video', mimeType: 'video/mp4', url: '/finished.mp4' },
  } } };
  await refresh();
  expect(container.querySelector('.od-wa-stage .od-wa-review')).toBeNull();
  expect(container.querySelector('.od-wa-stage video')?.getAttribute('src')).toBe('/finished.mp4');
  expect(requests).toEqual([]);
});

it('waits for both previews and explicit video consent, then pins both versions', async () => {
  const requests = await openReview();
  expectReviewStage();
  const previews = Array.from(container.querySelectorAll('.od-wa-review-viewport img'));
  expect(previews).toHaveLength(2);
  await act(async () => previews[0].dispatchEvent(new Event('load')));
  expect(button('Confirm & render').disabled).toBe(true);
  await act(async () => previews[1].dispatchEvent(new Event('load')));
  expect(button('Confirm & render').disabled).toBe(false);
  await act(async () => button('Confirm & render').click());
  expect(requests).toEqual([]);
  await act(async () => button('Confirm and generate', dialog()).click());
  expect(requests).toEqual([{ url: runsPath + '/pair/confirm', reviewVersions: { turnaround: 1, scene: 3 } }]);
});

it('charges only after confirming a targeted scene adjustment', async () => {
  const requests = await openReview();
  const scene = container.querySelector('.od-wa-review-image[aria-label="Scene image"]')!;
  await act(async () => button('Adjust or regenerate', scene).click());
  expect(button('Adjust current', dialog()).getAttribute('aria-selected')).toBe('true');
  expect(button('Confirm and generate', dialog()).disabled).toBe(true);
  await typeScript('   ', dialog().querySelector('textarea')!);
  expect(button('Confirm and generate', dialog()).disabled).toBe(true);
  await typeScript('Keep the people unchanged. Move the counter.', dialog().querySelector('textarea')!);
  expect(requests).toEqual([]);
  const confirm = button('Confirm and generate', dialog());
  await act(async () => { confirm.click(); confirm.click(); });
  expect(requests).toEqual([{ url: runsPath + '/pair/review-image', target: 'scene', action: 'regenerate',
    mode: 'adjust', confirmed: true, version: 3, references: [], feedback: 'Keep the people unchanged. Move the counter.' }]);
});

async function uploadReviewPhoto() {
  vi.spyOn(assets, 'uploadLibraryAsset').mockResolvedValue({
    id: 'replacement', name: 'set', modality: 'image', currentVersionId: 'r7', createdAt: 0, updatedAt: 0,
    versions: [{ id: 'r7', createdAt: 0, source: 'upload', filename: 'set.jpg', mimeType: 'image/jpeg',
      bytes: 100, sha256: '', references: [] }],
  });
  const input = dialog().querySelector<HTMLInputElement>('input[type="file"]')!;
  const files = new DataTransfer();
  files.items.add(new File(['test'], 'set.jpg', { type: 'image/jpeg' }));
  await act(async () => {
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

it('uses only the references and instructions visible in the selected mode', async () => {
  const requests = await openReview();
  const select = (label: string) => act(async () => button(label, dialog()).click());
  await act(async () => button('Adjust or regenerate').click());
  await typeScript('Change the jacket.', dialog().querySelector('textarea')!);
  await select('From references');
  const confirm = () => button('Confirm and generate', dialog());
  expect(confirm().disabled).toBe(true);
  await typeScript('Use the style of image 1.', dialog().querySelector('textarea')!);
  expect(confirm().disabled).toBe(true);
  await uploadReviewPhoto();
  expect(confirm().disabled).toBe(false);
  await select('Regenerate image');
  expect(dialog().querySelector('input[type="file"]')).toBeNull();
  expect(dialog().querySelector('textarea')!.value).toBe('');
  expect(confirm().disabled).toBe(false);
  await select('Adjust current');
  expect(dialog().querySelector('textarea')!.value).toBe('Change the jacket.');
  expect(dialog().querySelector('img')).toBeNull();
  await select('From references');
  expect(requests).toEqual([]);
  await select('Confirm and generate');
  expect(requests).toEqual([{ url: runsPath + '/pair/review-image', target: 'turnaround', action: 'regenerate',
    mode: 'reference', confirmed: true, version: 1, feedback: 'Use the style of image 1.',
    references: [{ assetId: 'replacement', versionId: 'r7' }] }]);
});

it('requires explicit regeneration on a failed image and never attempts to adjust a missing source', async () => {
  const run = example();
  const requests = await openReview({ ...run, status: 'failed', currentStep: 'turnaround', mode: 'auto',
    state: { ...run.state, scene: { version: 3, status: 'failed', prompt: 'room' } } });
  await act(async () => button('Adjust or regenerate').click());
  expect(button('Regenerate image', dialog()).getAttribute('aria-selected')).toBe('true');
  await act(async () => button('Adjust current', dialog()).click());
  expect(button('Adjust current', dialog()).getAttribute('aria-selected')).toBe('false');
  expect(dialog().textContent).toContain('No current image to adjust.');
  await typeScript('Ink wash', dialog().querySelector('textarea')!);
  expect(requests).toEqual([]);
  await act(async () => button('Confirm and generate', dialog()).click());
  expect(requests).toEqual([{ url: runsPath + '/pair/review-image', target: 'scene', action: 'regenerate',
    mode: 'regenerate', confirmed: true, version: 3, feedback: 'Ink wash', references: [] }]);
});

it('blocks unsupported reference counts before charging and checks only the active mode', async () => {
  const run = example();
  const requests = await openReview({ ...run, input: { ...run.input,
    productReference: { assetId: 'product', versionId: 'v1' },
    visualReferences: ['a', 'b', 'c'].map(assetId => ({ assetId, versionId: 'v1' })),
  } });
  await act(async () => button('Adjust or regenerate').click());
  await typeScript('Change the coat.', dialog().querySelector('textarea')!);
  expect(button('Confirm and generate', dialog()).disabled).toBe(false);
  await act(async () => button('Regenerate image', dialog()).click());
  expect(dialog().querySelector('[role="alert"]')?.textContent).toContain('cannot use these references');
  expect(button('Confirm and generate', dialog()).disabled).toBe(true);
  expect(requests).toEqual([]);
});

it('allows free replacement of a failed scene without reordering the cast or submitting video', async () => {
  const run = example();
  const requests = await openReview({ ...run, status: 'failed', currentStep: 'turnaround', mode: 'auto',
    state: { ...run.state, scene: { version: 3, status: 'failed', prompt: 'room' } } });
  expect(container.querySelectorAll('.od-wa-review-tools')).toHaveLength(1);
  const scene = container.querySelector('.od-wa-review-image[aria-label="Scene image"]')!;
  await act(async () => button('Replace image', scene).click());
  expect(dialog().textContent).toContain('No generation charge');
  const confirm = button('Replace image', dialog());
  expect(confirm.disabled).toBe(true);
  await uploadReviewPhoto();
  expect(requests).toEqual([]);
  await act(async () => confirm.click());
  expect(requests).toEqual([{ url: runsPath + '/pair/review-image', target: 'scene', action: 'replace',
    version: 3, replacement: { assetId: 'replacement', versionId: 'r7' } }]);
});

it('copies a task into an independent draft without hiding the queue or changing the reviewed task', async () => {
  const run = example();
  const requests = await openReview({ ...run, input: { ...run.input, sceneReference: undefined,
    visualRequirements: 'Soft window light', targetDurationSec: 5, aspectRatio: '16:9' } });
  await typeScript('Keep my draft');
  const stage = container.querySelector('.od-wa-stage')!;
  expect(stage.querySelector('.od-wa-pane-head button[aria-label="Close"]')).toBeNull();
  await act(async () => button('Copy task', stage).click());
  expect(container.querySelector('#od-wa-queue .od-wa-q-card-active .od-wa-q-title')?.textContent).toBe(run.title);
  expectReviewStage();
  const script = () => container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Script Intake"]')!.value;
  expect(script()).toBe(sample);
  expect(container.querySelector<HTMLTextAreaElement>('.od-wa-visual textarea')!.value).toBe('Soft window light');
  expect(button('Landscape 16:9').getAttribute('aria-selected')).toBe('true');
  await typeScript('Edit the copy');
  await act(async () => button('Script and generation settings', container.querySelector('.od-wa-stage')!).click());
  expect(container.querySelector('.od-wa-stage .od-wa-delivery-info p')?.textContent).toBe(sample);
  const intake = container.querySelector('.od-wa-intake')!;
  await act(async () => button('Script 1', intake).click());
  expect(script()).toBe('Keep my draft');
  await act(async () => button('Afternoon shift copy', intake).click());
  expect(script()).toBe('Edit the copy');
  expect(requests).toEqual([]);
});
