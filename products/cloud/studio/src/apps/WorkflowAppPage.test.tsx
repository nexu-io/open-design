// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commerceSampleScript, commerceSchedule } from '../../../shared/drama-ad-template';
import {
  BUILTIN_WORKFLOW_APPS,
  DRAMA_AD_MODEL_PRESETS,
  MAX_BATCH_ITEMS,
  workflowAppsApiPath,
  workflowAssetContentPath,
  type WorkflowAppRunRecord,
} from '../../../shared/workflow-apps';
import { I18nProvider, translate, type Locale } from '../i18n/I18n';
import * as assetClient from '../motion/assetClient';
import { invalidateGatewayCache } from '../motion/gatewayClient';
import { dispatchPrivateAccountChanged } from '../motion/swrCache';
import * as chunkLoadRecovery from '../utils/chunkLoadRecovery';
import { makeSampleRun } from './workflowAppRun.fixture';
import { WorkflowAppPage } from './WorkflowAppPage';
import { buildExportTreePreview } from './dramaAdHelpers';
import { flashCatalog, flashModel, rates, videoCatalog, withQuotes } from './workflowAppQuotes.fixture';

vi.mock('./useDramaQuotes', async () => ({ useDramaQuotes: (await import('./workflowAppQuotes.fixture')).useDramaQuotes }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  rates.delete(flashModel);
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  invalidateGatewayCache();
  vi.restoreAllMocks();
});

const dramaRunsPath = workflowAppsApiPath('/drama-ad/runs');
const confirmPath = `${dramaRunsPath}/run_test_001/confirm`;
const queue = () => container.querySelector('section[aria-label="Production Queue"]');
const stage = () => container.querySelector('section[aria-label="Stage & Delivery"]');

// Vitest omits CSS imports. Exercise the layout rules on the rendered workbench.
function applyWorkbenchStyles() {
  const style = document.createElement('style');
  style.textContent = ['workflowApps.css', 'workflowAppsStage.css']
    .map((file) => readFileSync(path.resolve(__dirname, file), 'utf8')).join('\n');
  container.append(style);
}

async function enterDialogue(editor: HTMLTextAreaElement, dialogue: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(editor, dialogue);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function button(text: string, scope: Element = container) {
  const match = Array.from(scope.querySelectorAll('button')).find((b) => b.textContent?.includes(text));
  expect(match, text).toBeDefined();
  return match!;
}

function toggleAutoVideo(intake: Element, enabled: boolean) {
  const checkbox = intake.querySelector<HTMLInputElement>('.od-wa-skip-review input[type="checkbox"]')!;
  expect(checkbox.checked).toBe(!enabled);
  checkbox.click();
}

function withFinalVideo(run: WorkflowAppRunRecord): WorkflowAppRunRecord {
  const url = workflowAssetContentPath(run.runId, 'final');
  return {
    ...run,
    status: 'succeeded',
    currentStep: 'completed',
    state: {
      ...run.state,
      outputs: {
        ...run.state.outputs,
        final: { slot: 'final', label: 'Final Video', kind: 'video', mimeType: 'video/mp4', url },
      },
    },
  };
}

async function renderWorkbench(
  initialRuns: WorkflowAppRunRecord[] = [],
  intercept?: (url: string) => Promise<Response> | Response | undefined,
  locale?: Locale,
) {
  const server = { runs: initialRuns, userId: 'user-1', workspaceId: 'ws-1' };
  const requests = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const response = intercept?.(url);
    if (response) return response;
    const method = (init?.method ?? 'GET').toUpperCase();

    if (url === workflowAppsApiPath() && method === 'GET') {
      return Response.json({ apps: BUILTIN_WORKFLOW_APPS });
    }
    if (url === workflowAppsApiPath('/drama-ad/bootstrap') && method === 'GET') {
      return Response.json({
        bootstrap: {
          workspaceId: server.workspaceId,
          userId: server.userId,
          role: 'owner',
          concurrencyLimit: 3,
          activeRuns: server.runs.filter((run) => run.status === 'running').length,
          todayCompleted: 4,
          modelPresets: DRAMA_AD_MODEL_PRESETS,
        },
      });
    }
    if (url.startsWith(`${dramaRunsPath}?`) && method === 'GET') {
      return Response.json({ runs: server.runs });
    }
    if (url === dramaRunsPath && method === 'POST') {
      const createdRun = makeSampleRun();
      server.runs.unshift(createdRun);
      return Response.json({ batchId: createdRun.batchId, runs: [createdRun] }, { status: 201 });
    }
    if (url === confirmPath && method === 'POST') {
      const run = makeSampleRun({ status: 'running', currentStep: 'shots' });
      server.runs = server.runs.map((r) => (r.runId === run.runId ? run : r));
      return Response.json({ run });
    }
    return Response.json({ error: `Unexpected ${method} ${url}` }, { status: 404 });
  });
  vi.stubGlobal('fetch', requests);
  await act(async () => {
    root.render(
      <I18nProvider initialLocale={locale}>
        <WorkflowAppPage slug="drama-ad" />
      </I18nProvider>,
    );
  });
  await act(async () => { await vi.dynamicImportSettled(); });
  return { requests, server };
}

function expectOwnedPost(
  requests: Awaited<ReturnType<typeof renderWorkbench>>['requests'],
  path: string,
  userId = 'user-1',
  workspaceId = 'ws-1',
) {
  const posts = requests.mock.calls.filter(([, init]) => init?.method === 'POST');
  expect(posts.map(([url]) => url)).toEqual([path]);
  expect(posts[0][1]?.headers).toMatchObject({
    'x-studio-draft-state': 'owned',
    'x-studio-draft-user-id': userId,
    'x-studio-draft-workspace-id': workspaceId,
  });
  return posts[0][1];
}

function chargeDialog() {
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
  expect(dialog?.textContent).toContain('Billed again');
  return dialog!;
}

async function confirmCharge(price: string) {
  const dialog = chargeDialog();
  expect(dialog.textContent).toContain(price);
  await act(async () => button('Reroll', dialog).click());
}

describe('WorkflowAppPage (Feed Drama Ad Workbench)', () => {
  it.each([
    ['zh-CN', '已取消', '2 段视频 · 共 13 秒', 'Magi 2 · 1080P 旗舰'],
    ['en', 'Cancelled', 'Clips: 2 · 13s', 'Magi 2 · 1080P Flagship'],
  ] as const)('localizes the cancelled queue subtitle and badge in %s', async (locale, status, clips, model) => {
    const run = makeSampleRun({ status: 'cancelled', currentStep: 'cancelled' });
    const saved = { ...run, input: { ...run.input, modelPresetId: 'magi2' } };
    await renderWorkbench([saved], undefined, locale);
    const card = button(run.title, container.querySelector('#od-wa-queue')!);
    expect(card.querySelector('.od-wa-tag')?.textContent).toBe(status);
    expect(card.querySelector('.od-wa-q-meta')?.textContent).toBe([status, clips, model].join(' · '));
    await act(async () => {
      card.click();
      await vi.dynamicImportSettled();
    });
    const stageText = container.querySelector('.od-wa-stage')?.textContent;
    expect(stageText).toContain(status);
    expect(stageText).not.toContain('cancelled');
    expect(stageText).toContain(translate(locale, 'Clip {index}', { index: '01' }));
    expect(stageText).toContain(translate(locale, 'Turnaround') + ' V1');
  });

  it.each([
    ['zh-CN', 'corrupted.docx', 'invalid', '无法解析 DOCX 文件“corrupted.docx”，请检查文件是否损坏后重试。'],
    ['zh-CN', 'empty.txt', '', '未在“empty.txt”中找到可读取的脚本内容。'],
    ['en', 'corrupted.docx', 'invalid', 'Could not parse DOCX "corrupted.docx". Check that the file is valid and try again.'],
    ['en', 'empty.txt', '', 'No readable script text found in "empty.txt".'],
  ] as const)('shows the %s import error toast for %s', async (locale, name, contents, message) => {
    await renderWorkbench([], undefined, locale);
    await chooseFile(new File([contents], name), 'input[accept*=".docx"]');
    expect(document.body.textContent).toContain(message);
    expect(document.body.textContent).not.toMatch(/invalid archive header|word\/document\.xml/);
  });

  it('localizes conflicts from the cancel endpoint without leaking server diagnostics', async () => {
    const run = makeSampleRun();
    await renderWorkbench([run], url => url === `${dramaRunsPath}/${run.runId}/cancel`
      ? Response.json({ code: 'VERSION_CONFLICT', error: 'Run abc is already cancelled' }, { status: 409 })
      : undefined, 'zh-CN');
    expect(container.querySelector('.od-wa-stage .od-wa-tabs-list')).toBeNull();
    await act(async () => button('取消任务').click());
    expect(document.body.textContent).toContain('任务已变更，请刷新队列查看最新状态。');
    expect(document.body.textContent).not.toContain('already cancelled');
  });

  it('shows all three panels from the empty state through submission and review', async () => {
    const { requests } = await renderWorkbench([], withQuotes);
    const intake = container.querySelector('section[aria-label="Script Intake"]')!;
    const editor = intake.querySelector('textarea')!;
    const submit = button('Generate turnarounds & queue');
    expect(intake.querySelectorAll('[aria-label^="Select script "]')).toHaveLength(1);
    expect(intake.textContent).not.toContain('4 samples');
    expect(editor.value).toBe('');
    expect(submit.disabled).toBe(true);
    const panels = container.querySelectorAll<HTMLElement>('main.od-wa-workbench > section');
    expect(panels).toHaveLength(3);
    expect(panels[0]).toBe(intake);
    expect(panels[1]).toBe(queue());
    expect(panels[2]).toBe(stage());
    expect(queue()!.querySelector('.od-wa-q-card')).toBeNull();
    expect(stage()?.textContent).toContain('Add scripts to the production queue');
    expect(container.querySelector('.od-wa-topbar')?.textContent).not.toMatch(/Production Queue|Continue writing/);
    expect(stage()?.querySelector('button[aria-label="Close"]')).toBeNull();

    const dialogue = 'Girl: Test\nAlien: Ready';
    await enterDialogue(editor, dialogue);
    expect(intake.textContent).toContain('$0.04');
    expect(submit.disabled).toBe(false);
    await act(async () => submit.click());
    const request = requests.mock.calls.find(([url, init]) => url === dramaRunsPath && init?.method === 'POST');
    expect(JSON.parse(String(request?.[1]?.body)).items).toMatchObject([{ script: dialogue }]);
    expect(queue()?.textContent).toContain('Approve all');
    expect(queue()?.querySelector('.od-wa-q-card-active')?.textContent).toContain('Alien & Crispy Yam Chips');
    expect(stage()?.textContent).toContain('Alien & Crispy Yam Chips');
    expect(stage()?.querySelector('button[aria-label="Close"]')).toBeNull();
    expect(editor.value).toBe(dialogue);
    const nextScript = 'Girl: Writing the next script';
    await enterDialogue(editor, nextScript);
    requests.mockClear();
    await act(async () => button('Confirm & render', stage()!).click());
    expectOwnedPost(requests, confirmPath);
    expect(intake.querySelector('textarea')?.value).toBe(nextScript);
    expect(queue()?.querySelector('.od-wa-q-card-active')?.textContent).toContain('Alien & Crispy Yam Chips');
    expect(stage()?.querySelector('.od-wa-shots-grid')).not.toBeNull();
    for (const panel of panels) expect(panel.isConnected).toBe(true);
  });

  it('adds a submission to the queue without replacing the video being reviewed', async () => {
    const history = withFinalVideo(makeSampleRun({ runId: 'earlier', title: 'Earlier result' }));
    await renderWorkbench([history], withQuotes);
    const player = stage()!.querySelector('video')!;
    expect(player.getAttribute('src')).toBe(workflowAssetContentPath(history.runId, 'final'));
    const editor = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Script Intake"]')!;
    await enterDialogue(editor, 'Girl: Test\nAlien: Ready');
    await act(async () => button('Generate turnarounds & queue').click());
    expect(queue()!.querySelectorAll('.od-wa-q-card')).toHaveLength(2);
    expect(queue()!.querySelector('.od-wa-q-card-active')?.textContent).toContain(history.title);
    expect(stage()!.querySelector('video')).toBe(player);
    await act(async () => button('Alien & Crispy Yam Chips', queue()!).click());
    expect(stage()?.querySelector('.od-wa-render-button')).not.toBeNull();
    expect(editor.value).toBe('Girl: Test\nAlien: Ready');
  });

  it('defaults to valid script timing even with dense dialogue and sends an explicit opt-out', async () => {
    const { requests } = await renderWorkbench([], withQuotes);
    const intake = container.querySelector('section[aria-label="Script Intake"]')!;
    const editor = intake.querySelector('textarea')!;
    const script = [
      '（1）12S', '画面：站台', '店主：' + '甲'.repeat(62) + '。',
      '（2）15S', '旅客：' + '乙'.repeat(75) + '。',
      '（3）6秒', '旁白：' + '丙'.repeat(35) + '。',
    ].join('\n');
    await enterDialogue(editor, script);
    const summary = intake.querySelector('.od-wa-editor-foot')!;
    expect(editor.getAttribute('aria-describedby')).toBe(summary.id);
    const timing = summary.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(timing.checked).toBe(true);
    expect(summary.textContent).toContain('Clips: 5 · 33s');
    expect(summary.textContent).toContain('Script timing: 12s + 15s + 6s');
    expect(summary.textContent).not.toContain('recommended');
    expect(summary.textContent).toContain('Dialogue may sound rushed. Uncheck “Use original timing” to adjust timing automatically.');
    expect(button('Generate turnarounds & queue', intake).disabled).toBe(false);
    await act(async () => timing.click());
    expect(timing.checked).toBe(false);
    expect(summary.textContent).toContain('≈ Clips: 5 · 33s');
    expect(summary.textContent).toContain('Script timing: 12s + 15s + 6s → 12s + 14s + 7s');
    expect(summary.querySelector('.od-wa-script-warning')).toBeNull();
    expect(intake.textContent).toContain('Est. video: $0.35 · Total: $0.39');
    await act(async () => button('Generate turnarounds & queue', intake).click());
    const request = requests.mock.calls.find(([url, init]) => url === dramaRunsPath && init?.method === 'POST');
    expect(JSON.parse(String(request?.[1]?.body)).items).toMatchObject([{ script, timingMode: 'smart' }]);
  });

  it('keeps original timing per script and rechecks model compatibility when it changes', async () => {
    const { requests } = await renderWorkbench([], withQuotes);
    const intake = container.querySelector('section[aria-label="Script Intake"]')!;
    const editor = intake.querySelector('textarea')!;
    const timing = () => intake.querySelector<HTMLInputElement>('.od-wa-editor-foot input[type="checkbox"]');
    const submit = button('Generate turnarounds & queue', intake);
    await enterDialogue(editor, '（1）2秒\n售票员：你好。');
    expect(timing()).toBeNull();
    const script = '（1）8秒\n售票员：你好。';
    await enterDialogue(editor, script);
    expect(timing()!.checked).toBe(true);
    expect(intake.textContent).toContain('Seedance 2.6');
    await selectVideo('Magi 2');
    expect(intake.textContent).toContain('Magi 2 cannot render 8s clips.');
    expect(submit.disabled).toBe(true);
    await act(async () => timing()!.click());
    expect(intake.textContent).toContain('Original 8s → recommended 4s');
    expect(submit.disabled).toBe(false);
    await act(async () => timing()!.click());
    expect(submit.disabled).toBe(true);
    await selectVideo('Seedance 2.6');
    expect(submit.disabled).toBe(false);
    await act(async () => button('New script', intake).click());
    await enterDialogue(editor, '旅客：再见。');
    expect(timing()).toBeNull();
    await act(async () => submit.click());
    const request = requests.mock.calls.find(([url, init]) => url === dramaRunsPath && init?.method === 'POST');
    const { items } = JSON.parse(String(request?.[1]?.body));
    expect(items[0]).toMatchObject({ script, timingMode: 'original' });
    expect(items[1]).toMatchObject({ script: '旅客：再见。', timingMode: 'smart' });
  });

  it('estimates untimed Chinese dialogue from speech rather than forcing a minimum ad length', async () => {
    await renderWorkbench();
    const intake = container.querySelector('section[aria-label="Script Intake"]')!;
    const dialogue = [31, 31, 38, 37, 18, 17].map((length, i) =>
      (i % 2 ? '店主：' : '旅客：') + '甲'.repeat(length) + '。',
    );
    await enterDialogue(intake.querySelector('textarea')!, dialogue.join('\n'));
    const summary = intake.querySelector('.od-wa-editor-foot')!;
    expect(summary.textContent).toContain('≈ Clips: 4 · 33s');
    expect(summary.textContent).not.toContain('Use original timing');
  });

  it('previews script sections, speaker turns and timed clips, and reprices selected scripts on edit', async () => {
    await renderWorkbench([], withQuotes);
    const intake = container.querySelector('section[aria-label="Script Intake"]')!;
    const editor = intake.querySelector('textarea')!;
    const summary = () => intake.querySelector('.od-wa-editor-foot')?.textContent;
    const estimate = () => intake.querySelector('.od-wa-pane-foot')?.textContent;
    await selectVideo('Seedance 2.6');
    await enterDialogue(editor, '（1）12S\n画面：站台\n店主：上车了吗？\n（2）15S\n旅客：到了。\n（3）6秒\n旁白：下一站。');
    expect(summary()).toContain('The AI director identifies the cast during storyboarding.');
    expect(summary()).not.toMatch(/店主|旅客|旁白|画面/);
    expect(summary()).toContain('Estimated dialogue turns: 3');
    expect(summary()).toContain('Clips: 5 · 33s');
    expect(estimate()).toContain('Est. video: $0.35 · Total: $0.39');
    await act(async () => intake.querySelector<HTMLInputElement>('.od-wa-editor-foot input[type="checkbox"]')!.click());
    expect(summary()).toContain('Script timing: 12s + 15s + 6s → 4s + 4s + 4s');
    expect(summary()).toContain('Original 33s → recommended 12s · Clips 3');
    expect(summary()).not.toMatch(/店主|旅客|旁白|画面/);
    expect(estimate()).toContain('Est. per clip: $0.07');
    expect(estimate()).toContain('Est. video: $0.21 · Total: $0.25');

    await act(async () => button('New script', intake).click());
    await enterDialogue(editor, 'An open-ended description with no speaker cues.');
    expect(summary()).toContain('The director will plan the clips and timing.');
    expect(summary()).not.toMatch(/dialogue turns/i);
    expect(estimate()).toContain('No video estimate for Seedance 2.6.');
    expect(estimate()).not.toContain('Total:');
    expect(intake.querySelector('.od-wa-est-usd')?.textContent).toBe('$0.08');

    await enterDialogue(editor, '（1）4秒\n售票员：这段台词在指定的时间以内很难以自然语速完整地读完。');
    expect(summary()).toContain('Clips: 1 · 4s');
    expect(summary()).toContain('Dialogue may sound rushed.');
    expect(estimate()).toContain('Est. video: $0.28 · Total: $0.36');
    await enterDialogue(editor, '（1）2秒\n售票员：下一站。');
    expect(summary()).toContain('≈ Clips: 1 · 4s');
    expect(summary()).toContain('Some timing marks could not be used.');
    expect(summary()).not.toContain('Use original timing');
    await enterDialogue(editor, '（1）90秒\n售票员：下一站。');
    expect(summary()).toContain('≈ Clips: 1 · 4s');
    expect(summary()).toContain('Some timing marks could not be used.');
    expect(summary()).not.toContain('Too many clips.');
    await enterDialogue(editor, '（1）6秒\n售票员：下一站。');
    expect(summary()).toContain('Clips: 1 · 6s');
    expect(summary()).not.toContain('recommended');
    await act(async () => toggleAutoVideo(intake, true));
    expect(estimate()).toContain('$0.36');
    await act(async () => intake.querySelector<HTMLElement>('[aria-label="Select script Script 1"]')!.click());
    expect(estimate()).toContain('$0.11');
  });

  it('distinguishes unusable timing marks from dialogue that still exceeds the clip budget', async () => {
    await renderWorkbench();
    const intake = container.querySelector('section[aria-label="Script Intake"]')!;
    const editor = intake.querySelector('textarea')!;
    const summary = () => intake.querySelector('.od-wa-editor-foot')?.textContent;
    await enterDialogue(editor, '(1) 5s\nA: Hi!\nSome text with no speaker cue.');
    expect(summary()).toContain('Some timing marks could not be used.');
    expect(summary()).toContain('The director will plan the clips and timing.');
    expect(summary()).not.toContain('recommended');
    await enterDialogue(editor, '（1）15秒\n售票员：' + '下一站。'.repeat(100));
    expect(summary()).toContain('Clips: 2 · 15s');
    expect(summary()).toContain('Dialogue may sound rushed.');
    await act(async () => intake.querySelector<HTMLInputElement>('.od-wa-editor-foot input[type="checkbox"]')!.click());
    expect(summary()).toContain('Too many clips.');
    expect(summary()).toContain('Dialogue may sound rushed. Split the script or shorten the lines.');
    expect(summary()).toContain('Clips: 6 · 60s');
    expect(summary()).not.toContain('recommended');
  });

  it('uses the saved shots and run model at review, and never counts pending clips as rendering', async () => {
    const run = makeSampleRun();
    const saved = { ...run, input: { ...run.input, videoModel: 'magi-2' } };
    await renderWorkbench([saved], withQuotes);
    expect(queue()?.textContent).toContain('Clips: 2 · 13s');
    expect(button('Confirm & render', stage()!).textContent).toContain('Clips: 2 · 13s · Est. $0.22');
    await act(async () => button('Shots', stage()!).click());
    expect(stage()?.textContent).toContain('Clips: 2 · 13s');
    const plannedShots = stage()!.querySelectorAll('.od-wa-planned-shot');
    expect(plannedShots).toHaveLength(2);
    for (const shot of plannedShots) {
      expect(shot.textContent).not.toMatch(/rendering|Queued|Reroll/);
      expect(shot.querySelector('button')).toBeNull();
    }
    expect(stage()?.querySelector('.od-wa-shot-progress')).toBeNull();
    expect(stage()?.querySelector('.od-wa-shots-progress')).toBeNull();
    expect(buildExportTreePreview(saved, ['raw_clips'], key => key)).toContain('01.mp4 .. 02.mp4');
  });

  it('keeps an oversized import editable and blocks submission until the selection fits', async () => {
    await renderWorkbench();
    const intake = container.querySelector('section[aria-label="Script Intake"]')!;
    const input = intake.querySelector<HTMLInputElement>('input[type="file"]')!;
    const files = new DataTransfer();
    const scripts = Array.from({ length: MAX_BATCH_ITEMS + 1 }, (_, i) => `脚本${i + 1}：故事${i + 1}\n店主：早上好。`);
    files.items.add(new File([scripts.join('\n')], 'stories.txt'));
    await act(async () => {
      input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const submit = button('Generate turnarounds & queue', intake);
    expect(submit.disabled).toBe(true);
    expect(intake.textContent).toContain(`Select up to ${MAX_BATCH_ITEMS} scripts per batch.`);
    await act(async () => intake.querySelector<HTMLElement>('[aria-label^="Select script "]')!.click());
    expect(submit.disabled).toBe(false);
    expect(intake.textContent).not.toContain('scripts per batch.');
  });

  it('imports one file as separately editable scripts and submits them in document order', async () => {
    const { requests } = await renderWorkbench([], withQuotes);
    const intake = container.querySelector('section[aria-label="Script Intake"]')!;
    const input = intake.querySelector<HTMLInputElement>('input[type="file"]')!;
    const files = new DataTransfer();
    files.items.add(new File(['脚本1：早餐铺\n店主：开门了。\n脚本2：花店\n店主：花到了。'], 'shops.txt'));
    await act(async () => {
      input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(intake.querySelectorAll('[aria-label^="Select script "][aria-checked="true"]')).toHaveLength(2);
    const editor = intake.querySelector('textarea')!;
    expect(editor.value).toBe('店主：开门了。');
    await act(async () => button('花店', intake).click());
    expect(editor.value).toBe('店主：花到了。');
    await enterDialogue(editor, '店主：鲜花到了。');
    await act(async () => button('早餐铺', intake).click());
    expect(editor.value).toBe('店主：开门了。');

    await act(async () => button('Generate turnarounds & queue', intake).click());
    const request = requests.mock.calls.find(([url, init]) => url === dramaRunsPath && init?.method === 'POST');
    expect(JSON.parse(String(request?.[1]?.body)).items).toMatchObject([
      { title: '早餐铺', script: '店主：开门了。' },
      { title: '花店', script: '店主：鲜花到了。' },
    ]);
  });

  it('reserves the action directly below the sheet when a manually opened run reaches review', async () => {
    const queued = makeSampleRun({ status: 'queued', currentStep: 'plan' });
    const { server, requests } = await renderWorkbench([queued]);
    await act(async () => button(queued.title, queue()!).click());
    expect(stage()?.querySelector('.od-wa-render-button')).toBeNull();
    server.runs = [makeSampleRun()];
    await act(async () => queue()!.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]')!.click());
    applyWorkbenchStyles();
    const card = stage()!.querySelector('.od-wa-cinema-card')!;
    const preview = card.querySelector('.od-wa-cinema-viewport')!;
    const confirm = button('Confirm & render', stage()!);
    expect(preview.nextElementSibling).toBe(confirm);
    expect(stage()!.querySelectorAll('.od-wa-render-button')).toHaveLength(1);
    expect(confirm.textContent).toContain('Clips: 2 · 13s');
    expect(getComputedStyle(card).maxHeight).toBe('100%');
    expect(getComputedStyle(card).gridTemplateRows).toBe('auto minmax(0, 1fr) auto');
    expect(getComputedStyle(preview).minHeight).toBe('0');
    await act(async () => confirm.click());
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Estimate unavailable');
    expect(requests.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    await act(async () => button('Confirm and generate', dialog).click());
    expectOwnedPost(requests, confirmPath);
    expect(stage()?.querySelector('.od-wa-render-button')).toBeNull();
  });

  it('shows the planned cast only for the selected run after a queue refresh', async () => {
    const queued = makeSampleRun({ status: 'queued', currentStep: 'plan' });
    const previous = makeSampleRun({ runId: 'previous', title: 'Earlier run' });
    const characters = [{ name: '小雨', appearance: '短发', wardrobe: '蓝色外套' }];
    const plan = { title: queued.title, visualStyle: 'Film', characters, beats: [], srt: '' };
    const { server } = await renderWorkbench([queued, previous]);
    server.runs = [makeSampleRun({ state: { ...queued.state, plan } }), previous];
    await act(async () => queue()!.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]')!.click());
    expect(button('Confirm & render', stage()!).textContent).toContain('Clips: 2 · 13s');
    expect(stage()?.textContent).toContain('Cast: 小雨');
    await act(async () => button(previous.title, queue()!).click());
    expect(stage()?.textContent).not.toMatch(/Cast:|小雨/);
  });

  it('keeps the selected result and script in place while other jobs finish or the queue refreshes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const mine = makeSampleRun({ status: 'running', currentStep: 'shots' });
    const teammate = { ...mine, runId: 'team', userId: 'user-2', title: 'Team result' };
    const noVideo = { ...mine, runId: 'no-video' };
    const history = withFinalVideo({ ...mine, runId: 'history', title: 'Earlier result' });
    const { server, requests } = await renderWorkbench([history, teammate, noVideo, mine]);
    const poll = async () => {
      requests.mockClear();
      await act(async () => { await vi.advanceTimersByTimeAsync(2200); });
      expect(requests).toHaveBeenCalledWith(expect.stringContaining(`${dramaRunsPath}?`), expect.anything());
      expect(requests).not.toHaveBeenCalledWith(workflowAppsApiPath('/drama-ad/bootstrap'), expect.anything());
    };
    const editor = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Script Intake"]')!;
    const draft = 'Host: Keep this draft while other runs finish.';
    await enterDialogue(editor, draft);
    const currentVideo = () => stage()?.querySelector('video')?.getAttribute('src');
    const historyUrl = workflowAssetContentPath(history.runId, 'final');
    expect(currentVideo()).toBe(historyUrl);

    server.runs = [history, withFinalVideo(teammate), { ...noVideo, status: 'succeeded' }, mine];
    await poll();
    expect(currentVideo()).toBe(historyUrl);

    server.runs = [withFinalVideo(mine), history, withFinalVideo(teammate)];
    await poll();
    expect(currentVideo()).toBe(historyUrl);
    expect(queue()?.querySelector('.od-wa-q-card-active')?.textContent).toContain(history.title);
    await act(async () => button(mine.title, queue()!).click());
    expect(currentVideo()).toBe(workflowAssetContentPath(mine.runId, 'final'));
    expect(stage()?.querySelector('button[aria-label="Close"]')).toBeNull();
    expect(editor.value).toBe(draft);

    await act(async () => button(history.title, queue()!).click());
    await act(async () => queue()!.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]')!.click());
    expect(currentVideo()).toBe(historyUrl);
    expect(container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Script Intake"]')?.value).toBe(draft);
  });

  it.each([
    { grantOnly: false, ordinary: false, expected: 'seedream-5.0-flash' },
    { grantOnly: true, ordinary: true, expected: 'ordinary' },
    { grantOnly: true, ordinary: false, expected: null },
  ])('checks workflow image funding with grantOnly=$grantOnly and ordinary=$ordinary', async ({ grantOnly, ordinary, expected }) => {
    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window);
    const { requests } = await renderWorkbench([], url => {
      if (grantOnly && (url.includes('/models/status') || url.includes('/models/capabilities'))) {
        return Response.json({
          providers: [{
            id: 'opendesign', available: true, enabled: true, configured: true, credentialSource: 'environment',
            plan: 'pro', mediaEntitlement: 'not-included', signupGrantState: 'active',
            entitledModelIds: ['opendesign:seedream-5.0-flash', 'opendesign:ordinary', 'opendesign:magi-2'],
            signupGrantOnlyModelIds: ['opendesign:seedream-5.0-flash'],
          }],
          agents: [], routes: {}, capabilities: [],
        });
      }
      if (url.includes('/models/catalog') || /\/models(?:\?|$)/.test(url)) {
        return Response.json({ mode: 'opendesign', models: [
          { id: 'opendesign:seedream-5.0-flash', provider: 'opendesign', modelId: 'seedream-5.0-flash',
            label: 'Seedream 5.0 Flash', modality: 'image', source: 'live', mode: 'text-to-image' },
          ...(ordinary ? [{
            id: 'opendesign:ordinary', provider: 'opendesign', modelId: 'ordinary',
            label: 'Ordinary Image', modality: 'image', source: 'live', mode: 'text-to-image',
          }] : []),
          { id: 'opendesign:magi-2', provider: 'opendesign', modelId: 'magi-2',
            label: 'Magi 2', modality: 'video', source: 'live', mode: 'text-to-video' },
        ] });
      }
      return videoCatalog(url);
    });

    expect(container.textContent).toContain('Turnaround image model');
    expect(container.textContent).toContain(ordinary ? 'Ordinary Image' : 'Seedream 5.0 Flash');
    expect(container.textContent).toContain('Magi 2');

    const editor = container.querySelector<HTMLTextAreaElement>('section[aria-label="Script Intake"] textarea')!;
    await enterDialogue(editor, makeSampleRun().input.script!);
    const submitButton = button('Generate turnarounds & queue');
    expect(submitButton.disabled).toBe(false);
    await act(async () => submitButton.click());

    if (!expected) {
      expect(open).toHaveBeenCalled();
      expect(requests.mock.calls.some(([url, init]) => url === dramaRunsPath && init?.method === 'POST')).toBe(false);
      return;
    }
    const post = expectOwnedPost(requests, dramaRunsPath);
    expect(JSON.parse(String(post?.body))).toMatchObject({ imageModel: expected, videoModel: 'magi-2' });
  });

  function productAsset(id = 'v1') {
    return {
      id: 'product', name: 'product', modality: 'image' as const, currentVersionId: id, createdAt: 0, updatedAt: 0,
      versions: [{
        id, createdAt: 0, source: 'upload' as const, filename: 'product.png',
        mimeType: 'image/png', bytes: 32, sha256: '', references: [],
      }],
    };
  }

  async function chooseFile(file: File, selector = '.od-wa-product-photo input[accept*="image/jpeg"]') {
    const input = container.querySelector<HTMLInputElement>(selector)!;
    const files = new DataTransfer();
    files.items.add(file);
    await act(async () => {
      input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  it('lets the intake grow above the estimate and opens both model menus outside the photo draft scroller', async () => {
    vi.spyOn(assetClient, 'uploadLibraryAsset').mockResolvedValue(productAsset());
    await renderWorkbench([], withQuotes);
    await chooseFile(new File(['脚本1：早餐铺\n店主：开门了。\n脚本2：花店\n店主：花到了。'], 'shops.txt'), 'input[accept*=".docx"]');
    await chooseFile(new File(['image'], 'product_pouch.png', { type: 'image/png' }));
    applyWorkbenchStyles();
    const intake = container.querySelector('.od-wa-intake')!;
    const scroll = intake.querySelector('.od-wa-pane-scroll')!;
    expect(scroll.querySelector('.od-wa-product-thumb')).toBeTruthy();
    expect(scroll.nextElementSibling).toBe(intake.querySelector('.od-wa-pane-foot'));
    expect(getComputedStyle(intake).height).not.toContain('640px');
    expect(getComputedStyle(intake).minHeight).toBe('0');
    expect(getComputedStyle(scroll).minHeight).toBe('0');
    expect(getComputedStyle(scroll).overflowY).toBe('auto');

    const triggers = scroll.querySelectorAll<HTMLButtonElement>('button[aria-label="Generation model"]');
    expect(triggers).toHaveLength(2);
    for (const [index, label] of ['Seedream', 'Seedance 2.6'].entries()) {
      const trigger = triggers[index];
      await act(async () => trigger.click());
      const list = document.querySelector('[role="listbox"][aria-label="Generation model"]')!;
      expect(intake.contains(list)).toBe(false);
      await act(async () => button(label, list).click());
      expect(trigger.textContent).toContain(label);
      expect(list.isConnected).toBe(false);
    }
  });

  it('keeps an in-flight product photo on the first imported script even after switching drafts', async () => {
    let finish!: (asset: ReturnType<typeof productAsset>) => void;
    vi.spyOn(assetClient, 'uploadLibraryAsset').mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const { requests } = await renderWorkbench([], withQuotes);
    await chooseFile(new File(['image'], 'bun.jpg', { type: 'image/jpeg' }));
    await chooseFile(new File(['脚本1：早餐铺\n店主：开门了。\n脚本2：花店\n店主：花到了。'], 'shops.txt'), 'input[accept*=".docx"]');
    const submit = button('Generate turnarounds & queue');
    expect(submit.disabled).toBe(true);
    await act(async () => button('花店').click());
    await act(async () => finish(productAsset()));
    expect(container.querySelector('[aria-label="Preview product photo"]')).toBeNull();
    await act(async () => button('早餐铺').click());
    expect(container.querySelector('[aria-label="Preview product photo"] img')?.getAttribute('src')).toContain('/product/versions/v1/file');
    expect(submit.disabled).toBe(false);
    await act(async () => submit.click());
    const request = requests.mock.calls.find(([url, init]) => url === dramaRunsPath && init?.method === 'POST');
    const { items } = JSON.parse(String(request?.[1]?.body));
    expect(items[0].productReference).toEqual({ assetId: 'product', versionId: 'v1' });
    expect(items[1]).not.toHaveProperty('productReference');
  });

  it('blocks rejected or failed photos, ignores replaced uploads and lets users remove the reference', async () => {
    let finish!: (asset: ReturnType<typeof productAsset>) => void;
    const upload = vi.spyOn(assetClient, 'uploadLibraryAsset')
      .mockRejectedValueOnce(new Error('Upload failed'))
      .mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValue(productAsset('v2'));
    await renderWorkbench([], withQuotes);
    await enterDialogue(container.querySelector('textarea')!, '店主：开门了。');
    const submit = button('Generate turnarounds & queue');
    await chooseFile(new File(['gif'], 'product.gif', { type: 'image/gif' }));
    expect(submit.disabled).toBe(true);
    await chooseFile(new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'huge.jpg', { type: 'image/jpeg' }));
    expect(upload).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Choose one JPG, PNG or WebP image up to 10 MB.');
    const file = new File(['image'], 'product.webp', { type: 'image/webp' });
    await chooseFile(file);
    expect(container.textContent).toContain('Could not upload product.webp');
    expect(upload.mock.calls[0][1]?.stageFallback).toBeTypeOf('function');
    expect(submit.disabled).toBe(true);
    await chooseFile(file);
    await chooseFile(new File(['new'], 'new.png', { type: 'image/png' }));
    expect(upload.mock.calls[1][1]?.signal?.aborted).toBe(true);
    await act(async () => finish(productAsset()));
    expect(container.querySelector('[aria-label="Preview product photo"] img')?.getAttribute('src')).toContain('/product/versions/v2/file');
    expect(submit.disabled).toBe(false);
    await selectVideo('One reference');
    expect(submit.disabled).toBe(true);
    expect(container.textContent).toContain('Choose a video model that accepts both the cast and product photos.');
    await selectVideo('Seedance 2.6');
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Remove product photo"]')!.click());
    expect(container.querySelector('[aria-label="Preview product photo"]')).toBeNull();
    expect(submit.disabled).toBe(false);
  });

  it('accepts one video reference for the template cast sheet while keeping the photo for turnaround generation', async () => {
    vi.spyOn(assetClient, 'uploadLibraryAsset').mockResolvedValue(productAsset());
    const { requests } = await renderWorkbench([], withQuotes);
    const editor = container.querySelector('textarea')!;
    await enterDialogue(editor, commerceSampleScript);
    await chooseFile(new File(['image'], 'product.png', { type: 'image/png' }));
    await selectVideo('One reference');
    const submit = button('Generate turnarounds & queue');
    const { shots } = commerceSchedule(commerceSampleScript)!.timeline;
    const seconds = shots.reduce((sum, shot) => sum + shot.durationSec, 0);
    expect(container.textContent).toContain(`≈ Clips: ${shots.length} · ${seconds}s`);
    expect(submit.disabled).toBe(false);
    await enterDialogue(editor, 'Shopkeeper: Hello there.');
    expect(submit.disabled).toBe(true);
    expect(container.textContent).toContain('Choose a video model that accepts both the cast and product photos.');
    await enterDialogue(editor, '（1）8秒\n店主：早上好，开门了。');
    expect(submit.disabled).toBe(false);
    await act(async () => submit.click());
    const request = requests.mock.calls.find(([url, init]) => url === dramaRunsPath && init?.method === 'POST');
    const { items } = JSON.parse(String(request?.[1]?.body));
    expect(items[0]).toMatchObject({
      productReference: { assetId: 'product', versionId: 'v1' }, videoModel: 'single', timingMode: 'original',
    });
  });

  it('requires a compatible image model for a selected script with a product photo', async () => {
    vi.spyOn(assetClient, 'uploadLibraryAsset').mockResolvedValue(productAsset());
    await renderWorkbench([], videoCatalog);
    await enterDialogue(container.querySelector('textarea')!, '店主：早上好。');
    await chooseFile(new File(['image'], 'product.png', { type: 'image/png' }));
    const submit = button('Generate turnarounds & queue');
    expect(submit.disabled).toBe(true);
    expect(container.textContent).toContain('Choose a turnaround model that supports product photos.');
    await act(async () => button('New script').click());
    await enterDialogue(container.querySelector('textarea')!, '店主：再见。');
    await act(async () => container.querySelector<HTMLElement>('[aria-label="Select script Script 1"]')!.click());
    expect(submit.disabled).toBe(false);
  });

  async function selectVideo(label: string) {
    const pickers = container.querySelectorAll<HTMLButtonElement>('button[aria-label="Generation model"]');
    await act(async () => pickers[pickers.length - 1].click());
    await act(async () => button(label, document.querySelector('[role="listbox"][aria-label="Generation model"]')!).click());
  }

  it('quotes shorter clips after a manual model change and waits for approval before sending the original script', async () => {
    const { requests } = await renderWorkbench([], withQuotes);
    const script = [
      '年夜饭桌上，朋友聚会2女1男，3人一起举杯：新年快乐！',
      '短发妹妹说：春晚播完了，咱们看会儿短剧啊，最近仙侠剧特别火！',
      '长发姐姐说：别提了，我入坑了好几部短剧都断更了，等更新太煎熬。', '男生说：是啊，看不到大结局可太难受了！',
      '短发妹妹说：好多热门短剧都是从小说改编的，想看大结局直接找原著就行！',
    ].join('\n');
    await enterDialogue(container.querySelector('textarea')!, script);
    const preview = container.querySelector('.od-wa-editor-foot')!;
    expect(preview.textContent).not.toMatch(/年夜饭桌上|短发妹妹|齐声|男生/);
    expect(container.textContent).not.toContain('Adjusted for');
    await selectVideo('Magi 2');
    expect(preview.textContent).toContain('Estimated dialogue turns: 5');
    expect(container.textContent).toContain('Adjusted for Magi 2 · Clips: 2 · 18s → Clips: 4 · 18s');
    const submit = button('Generate turnarounds & queue');
    await act(async () => submit.click());
    const dialog = () => document.querySelector('[role="dialog"]')!;
    expect(dialog().textContent).toContain('Est. video: $0.44 · Total: $0.48');
    await act(async () => button('Cancel', dialog()).click());
    expect(requests.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    await act(async () => submit.click());
    await act(async () => button('Generate turnarounds & queue', dialog()).click());
    const post = expectOwnedPost(requests, dramaRunsPath);
    expect(JSON.parse(String(post?.body)).items).toMatchObject([{
      script, timingMode: 'smart', videoModel: 'magi-2', adaptedDurationsSec: [4, 5, 4, 5],
    }]);
  });

  const fiveScenes = Array.from({ length: 5 }, (_, i) => `第${i + 1}段 9秒\n店主：今天的煎锅怎么用？`).join('\n');

  it('quotes the cast independently and never submits the preset of a different Flash model', async () => {
    const { requests } = await renderWorkbench([], url => flashCatalog(url, false));
    const intake = container.querySelector('section[aria-label="Script Intake"]')!;
    const editor = intake.querySelector('textarea')!;
    const now = () => intake.querySelector('.od-wa-est-usd')?.textContent;
    await enterDialogue(editor, fiveScenes);
    expect(intake.textContent).toContain('Clips: 5 · 45s');
    expect(now()).toBe('$0.04');
    expect(intake.querySelector('.od-wa-est-sub')?.textContent).toContain('Seedance 2.6 Flash');
    await act(async () => button('New script', intake).click());
    await enterDialogue(editor, fiveScenes);
    expect(now()).toBe('$0.08');
    await act(async () => toggleAutoVideo(intake, true));
    expect(now()).not.toContain('$');
    expect(intake.querySelector('.od-wa-est-sub')?.textContent).toContain('$0.08');
    await act(async () => toggleAutoVideo(intake, false));
    await act(async () => button('Generate turnarounds & queue', intake).click());
    const request = requests.mock.calls.find(([url, init]) => url === dramaRunsPath && init?.method === 'POST');
    const body = JSON.parse(String(request?.[1]?.body));
    for (const payload of [body, ...body.items]) {
      expect(payload.videoModel).toBe(flashModel);
      expect(payload.modelPresetId).toBeUndefined();
    }
  });

  it('quotes five clips independently of the saved Flash preset and keeps the exact preset on submission', async () => {
    rates.set(flashModel, 0.09);
    const { requests } = await renderWorkbench([], url => flashCatalog(url, true));
    const intake = container.querySelector('section[aria-label="Script Intake"]')!;
    await enterDialogue(intake.querySelector('textarea')!, fiveScenes);
    expect(intake.textContent).toContain('Est. video: $0.45 · Total: $0.49');
    await act(async () => toggleAutoVideo(intake, true));
    expect(intake.querySelector('.od-wa-est-usd')?.textContent).toBe('$0.49');
    await act(async () => button('Queue for automatic production', intake).click());
    const request = requests.mock.calls.find(([url, init]) => url === dramaRunsPath && init?.method === 'POST');
    const body = JSON.parse(String(request?.[1]?.body));
    expect(body.modelPresetId).toBe('workspace-flash');
    expect(body.items[0].modelPresetId).toBe('workspace-flash');
  });

  it.each([true, false])('uses the saved Flash model for approval, with a separate cast reroll estimate (quoted=%s)', async quoted => {
    const base = makeSampleRun();
    const run = { ...base, input: { ...base.input, modelPresetId: 'seedance25_flash', videoModel: 'opendesign:' + flashModel } };
    if (quoted) rates.set(flashModel, 0.09);
    await renderWorkbench([run], url => flashCatalog(url, !quoted));
    expect(button('Confirm & render', stage()!).textContent).toContain(quoted ? 'Est. $0.18' : 'Estimate unavailable');
    expect(stage()?.textContent).toContain('Refine & Reroll TurnaroundEst. $0.04');
  });

  it('selects a compatible model for the entire batch and keeps an explicit choice while preventing invalid submissions', async () => {
    const { requests } = await renderWorkbench([], withQuotes);
    const intake = container.querySelector('section[aria-label="Script Intake"]')!;
    const editor = intake.querySelector('textarea')!;
    const submit = button('Generate turnarounds & queue', intake);
    await enterDialogue(editor, '（1）6秒\n店主：早上好。');
    await act(async () => button('New script', intake).click());
    await enterDialogue(editor, '店主：再见。');
    expect(intake.textContent).toContain('Seedance 2.6');
    expect(submit.disabled).toBe(false);

    await selectVideo('Magi 2');
    expect(intake.querySelector('[role="alert"]')?.textContent).toContain('Magi 2 cannot render 6s clips.');
    expect(submit.disabled).toBe(true);
    await act(async () => submit.click());
    expect(requests.mock.calls.some(([url, init]) => url === dramaRunsPath && init?.method === 'POST')).toBe(false);
    await act(async () => intake.querySelector<HTMLElement>('[aria-label="Select script Script 1"]')!.click());
    expect(intake.querySelector('[role="alert"]')).toBeNull();
    expect(submit.disabled).toBe(false);
    const pickers = intake.querySelectorAll<HTMLButtonElement>('button[aria-label="Generation model"]');
    await act(async () => pickers[pickers.length - 1].click());
    const list = document.querySelector('[role="listbox"][aria-label="Generation model"]')!;
    expect(list.textContent).not.toContain('Frame only');
    expect(list.textContent).not.toContain('Adaptive Flash');
    await act(async () => button('Seedance 2.6', list).click());
    expect(submit.disabled).toBe(false);
    await act(async () => submit.click());
    const request = requests.mock.calls.find(([url, init]) => url === dramaRunsPath && init?.method === 'POST');
    expect(JSON.parse(String(request?.[1]?.body)).videoModel).toBe('doubao-seedance-2-6-261215');
  });

  it('keeps adaptive presets out of the price list while the live catalogue is unavailable', async () => {
    await renderWorkbench();
    await act(async () => {
      button('Compare pricing').click();
      await vi.dynamicImportSettled();
    });
    const dialog = document.querySelector('[aria-label="Compare pricing"]')!;
    expect(dialog.textContent).toContain('Magi 2');
    expect(dialog.textContent).toContain('Seedance 2.6');
    expect(dialog.textContent).not.toContain('Seedance 2.5 Flash');
    expect(dialog.querySelector('tbody')?.textContent).not.toContain('$');
  });

  it('blocks paid submission when the whole catalogue follows the landscape input', async () => {
    const { requests } = await renderWorkbench([], (url) => {
      if (!url.includes('/models/catalog') && !/\/models(?:\?|$)/.test(url)) return videoCatalog(url);
      return Response.json({ mode: 'opendesign', models: [
        { id: 'opendesign:flash', provider: 'opendesign', modelId: 'doubao-seedance-2-5-flash-261115',
          label: 'Adaptive Flash', modality: 'video', source: 'live', mode: 'text-to-video',
          nativeOptions: { ratios: ['9:16', 'adaptive'], image_roles: ['reference'] } },
      ] });
    });
    await enterDialogue(container.querySelector('textarea')!, '店主：开门了。');
    const submit = button('Generate turnarounds & queue');
    expect(container.textContent).toContain('Adaptive Flash cannot use a turnaround for portrait video.');
    expect(submit.disabled).toBe(true);
    await act(async () => submit.click());
    expect(requests.mock.calls.some(([url, init]) => url === dramaRunsPath && init?.method === 'POST')).toBe(false);
  });

  function interruptedVideo(status: 'failed' | 'pending'): WorkflowAppRunRecord {
    const run = makeSampleRun({ status: 'failed', currentStep: 'shots', mode: 'auto', errorMessage: 'Interrupted' });
    return {
      ...run,
      input: { ...run.input, videoModel: 'magi-2' },
      state: {
        ...run.state,
        plan: { title: run.title, sourceTimeline: true, visualStyle: 'Film', characters: [], beats: [], srt: '' },
        shots: [
          { ...run.state.shots![0], status: 'succeeded', mediaJobId: 'existing' },
          { ...run.state.shots![1], durationSec: 6, status, mediaJobId: status === 'failed' ? 'original' : undefined },
        ],
      },
    };
  }

  it('lets the user cancel a cast reroll without submitting a paid request', async () => {
    const run = makeSampleRun();
    const { requests } = await renderWorkbench([run], url => flashCatalog(url, true));
    await act(async () => button(run.title, queue()!).click());
    await act(async () => button('Reroll', stage()!).click());
    expect(chargeDialog().textContent).toContain('Est. $0.04');
    await act(async () => button('Cancel', chargeDialog()).click());
    expect(requests.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('quotes a new turnaround plus only the auto clips that will be submitted, using the saved model', async () => {
    const base = interruptedVideo('pending');
    const pending = { ...base.state.shots![1], durationSec: 5 };
    const run: WorkflowAppRunRecord = {
      ...base, currentStep: 'turnaround',
      state: {
        ...base.state,
        turnaround: { ...base.state.turnaround!, status: 'failed' },
        shots: [
          base.state.shots![0], pending, { ...pending, index: 3, stage: 'recovery_only' },
          { ...pending, index: 4, mediaJobId: 'submitted' },
        ],
      },
    };
    const { requests } = await renderWorkbench([run], withQuotes);
    await act(async () => button(run.title, queue()!).click());
    expect(stage()?.querySelector('.od-wa-cinema-card')).not.toBeNull();
    await act(async () => button('Reroll', stage()!).click());
    expect(chargeDialog().textContent).toContain('Continue with Magi 2 (1)');
    expect(chargeDialog().textContent).toContain('Est. $0.15');
    await act(async () => button('Cancel', chargeDialog()).click());
    expect(requests.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('confirms the individual clip and price and posts only once after cancellation and reopening', async () => {
    const run = interruptedVideo('failed');
    const path = `${dramaRunsPath}/${run.runId}/shots/2/reroll`;
    const { requests } = await renderWorkbench([run], url =>
      url === path ? Response.json({ run: { ...run, status: 'queued' } }) : videoCatalog(url));
    await act(async () => button(run.title, queue()!).click());
    expect(stage()?.querySelector('.od-wa-shots-grid')).not.toBeNull();
    const retry = button('Retry · Billed again', stage()!);
    await act(async () => retry.click());
    expect(chargeDialog().textContent).toContain('Check clips 02 · Seedance 2.6 × 1');
    await act(async () => button('Cancel', chargeDialog()).click());
    await act(async () => retry.click());
    expect(requests.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    await confirmCharge('Est. $0.07');
    const post = expectOwnedPost(requests, path);
    expect(JSON.parse(String(post?.body))).toEqual({ videoModel: 'doubao-seedance-2-6-261215' });
  });

  it('resumes only the unsubmitted clips after switching model on an interrupted automatic run', async () => {
    const run = interruptedVideo('pending');
    const path = `${dramaRunsPath}/${run.runId}/shots/2/reroll`;
    const { requests } = await renderWorkbench([run], (url) =>
      url === path ? Response.json({ run: { ...run, status: 'queued' } }) : videoCatalog(url));
    await act(async () => button(run.title, queue()!).click());
    expect(button('Continue with Seedance 2.6 (1)', stage()!).disabled).toBe(false);
    await selectVideo('Magi 2');
    expect(stage()?.textContent).toContain('Script Intake → Video model engine');
    expect(button('Continue with Magi 2 (1)', stage()!).disabled).toBe(true);
    expect(stage()?.textContent).not.toContain('Check and recover original jobs');
    await selectVideo('Seedance 2.6');
    const resume = button('Continue with Seedance 2.6 (1)', stage()!);
    expect(resume.textContent).toContain('Est. $0.07');
    await act(async () => resume.click());
    expect(requests.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    await confirmCharge('Est. $0.07');
    const post = expectOwnedPost(requests, path);
    expect(JSON.parse(String(post?.body))).toEqual({ retryAllFailed: true, videoModel: 'doubao-seedance-2-6-261215' });
  });

  it('keeps authored scenes intact and never offers a paid split or recovery for an invalid render', async () => {
    const base = interruptedVideo('failed');
    const run: WorkflowAppRunRecord = {
      ...base,
      input: {
        ...base.input, videoModel: 'doubao-seedance-2-6-261215', productReference: { assetId: 'product', versionId: 'v1' },
      },
      state: {
        ...base.state,
        plan: { ...base.state.plan, templateId: 'commerce-dialogue/yam-v1' },
        shots: [base.state.shots[0], { ...base.state.shots[1], durationSec: 9, stage: 'invalid_output' }],
      },
    };
    const { requests } = await renderWorkbench([run], videoCatalog);
    await act(async () => button(run.title, queue()!).click());
    await selectVideo('Magi 2');
    const panel = stage()!;
    expect(panel.textContent).not.toContain('Split and retry');
    expect(panel.textContent).not.toContain('Check and recover original jobs');
    expect(panel.textContent).toContain('Magi 2 cannot render 9s clips.');
    const retry = button('Retry failed with Magi 2 (1)', panel);
    expect(retry.disabled).toBe(true);
    await act(async () => retry.click());
    expect(requests.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    await selectVideo('Seedance 2.6');
    expect(button('Retry all failed (1)', panel).disabled).toBe(false);
    await selectVideo('One reference');
    expect(button('Retry failed with One reference (1)', panel).disabled).toBe(false);
  });

  it('quotes and retries split clips in one guarded batch without changing the original shot index', async () => {
    const base = interruptedVideo('failed');
    const run: WorkflowAppRunRecord = {
      ...base,
      input: { ...base.input, videoModel: 'doubao-seedance-2-6-261215' },
      state: { ...base.state, shots: [
        base.state.shots![0],
        ...[8, 10, 8, 10].map((durationSec, i) => ({
          ...base.state.shots![1], index: i + 2, slot: `shot_0${i + 2}`, durationSec, mediaJobId: `failed${i + 2}`,
        })),
      ] },
    };
    const path = `${dramaRunsPath}/${run.runId}/shots/2/reroll`;
    const { requests } = await renderWorkbench([run], (url) =>
      url === path ? Response.json({ run: { ...run, status: 'queued' } }) : videoCatalog(url));
    await act(async () => button(run.title, queue()!).click());
    await selectVideo('Seedance 2.6');
    expect(button('Retry all failed (4)', stage()!).textContent).toContain('Est. $0.28');
    await selectVideo('Magi 2');
    expect(stage()?.querySelector('.od-wa-shots-progress')).not.toBeNull();
    expect(stage()?.textContent).toContain('Total duration stays the same.');
    expect(stage()?.textContent).not.toContain('cannot render');
    expect(button('Split and retry with Magi 2 (8 clips)', stage()!).textContent).toContain('Billed again · Est. $0.88');
    expect(stage()?.querySelector('.od-wa-shots-grid')).not.toBeNull();
    expect(button('Retry · Billed again', stage()!).disabled).toBe(true);
    const retry = button('Split and retry with Magi 2 (8 clips)', stage()!);
    expect(retry.disabled).toBe(false);
    await act(async () => retry.click());
    expect(requests.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    expect(chargeDialog().textContent).toContain('Check clips 02, 03, 04, 05 · Magi 2 × 8');
    await confirmCharge('Est. $0.88');
    const post = expectOwnedPost(requests, path);
    expect(JSON.parse(String(post?.body))).toEqual({
      videoModel: 'magi-2', retryAllFailed: true,
      expectedFailedClips: ['2:1:failed2', '3:1:failed3', '4:1:failed4', '5:1:failed5'],
      retrySplits: [
        { index: 2, firstSec: 4 }, { index: 3, firstSec: 5 },
        { index: 4, firstSec: 4 }, { index: 5, firstSec: 5 },
      ],
    });
  });

  it('keeps split retries unavailable while another clip is rendering', async () => {
    const base = interruptedVideo('failed');
    const run: WorkflowAppRunRecord = {
      ...base, status: 'running',
      state: { ...base.state, shots: [
        { ...base.state.shots![0], status: 'running', progress: 60 },
        { ...base.state.shots![1], durationSec: 8 },
      ] },
    };
    const { requests } = await renderWorkbench([run], videoCatalog);
    await act(async () => button(run.title, queue()!).click());
    await selectVideo('Magi 2');
    expect(stage()?.textContent).not.toContain('Split and retry');
    expect(button('Retry all failed (1)', stage()!).disabled).toBe(true);
    expect(requests.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('checks the original failed jobs without a generation payload, independently of the current model', async () => {
    const run = interruptedVideo('failed');
    const path = `${dramaRunsPath}/${run.runId}/recover-clips`;
    const { requests } = await renderWorkbench([run], (url) =>
      url === path ? Response.json({ run: { ...run, status: 'queued' } }) : videoCatalog(url));
    await act(async () => button(run.title, queue()!).click());
    await selectVideo('Magi 2');
    expect(stage()?.textContent).not.toContain('Continue with');
    const retry = button('Retry all failed', stage()!);
    expect(retry.textContent).toContain('Billed again');
    expect(retry.disabled).toBe(true);
    await act(async () => button('Check and recover original jobs', stage()!).click());
    const post = expectOwnedPost(requests, path);
    expect(post?.body).toBeUndefined();
    expect(stage()?.textContent).not.toContain('Check and recover original jobs');
  });

  it('identifies unconfirmed clips in delivery and opens individual recovery without submitting anything', async () => {
    const base = interruptedVideo('failed');
    const run: WorkflowAppRunRecord = {
      ...base,
      state: { ...base.state, shots: [
        base.state.shots![0],
        { ...base.state.shots![1], stage: 'request_state_unknown' },
      ] },
    };
    const { requests } = await renderWorkbench([run], videoCatalog);
    await act(async () => button(run.title, queue()!).click());
    expect(queue()?.textContent).toContain('Awaiting confirmation');
    expect(stage()?.querySelector('.od-wa-shots-progress')).not.toBeNull();
    expect(stage()?.textContent).toContain('Check clips 02');
    expect(stage()?.textContent).toContain('1/2 clips ready');
    expect(stage()?.textContent).toContain('Completed clips are kept');
    expect(stage()?.textContent).toContain('A new attempt may incur another charge');
    expect(button('Check and recover original jobs', stage()!).disabled).toBe(false);
    expect(stage()?.textContent).toContain('Billed again');
    expect(stage()?.querySelector('.od-wa-shots-grid')).not.toBeNull();
    expect(button('Retry · Billed again', stage()!).textContent).toContain('Est. $');
    expect(requests.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('never counts an AMR receipt under reconciliation as a rendering clip or offers another payment', async () => {
    const base = interruptedVideo('failed');
    const run: WorkflowAppRunRecord = {
      ...base, status: 'running', errorMessage: null,
      state: { ...base.state, shots: [
        base.state.shots![0],
        { ...base.state.shots![1], status: 'running', stage: 'awaiting_confirmation', progress: 80 },
      ] },
    };
    await renderWorkbench([run], videoCatalog);
    await act(async () => button(run.title, queue()!).click());
    expect(queue()?.textContent).toContain('Awaiting confirmation');
    expect(stage()?.textContent).toContain('Awaiting confirmation (1)');
    expect(stage()?.textContent).toContain('Checking the original job without resubmitting');
    expect(stage()?.textContent).toContain('50%');
    expect(stage()?.textContent).not.toContain('80%');
    expect(stage()?.textContent).not.toContain('1 rendering');
    expect(stage()?.textContent).not.toContain('Billed again');
  });

  it('distinguishes querying the original job from clips held without a submission', async () => {
    const base = interruptedVideo('pending');
    const run: WorkflowAppRunRecord = {
      ...base, status: 'running', errorMessage: null,
      state: { ...base.state, shots: [
        { ...base.state.shots![0], status: 'pending', stage: 'checking_original' },
        { ...base.state.shots![1], stage: 'recovery_only' },
      ] },
    };
    const { requests } = await renderWorkbench([run], videoCatalog);
    await act(async () => button(run.title, queue()!).click());
    expect(stage()?.textContent).toContain('Checking the original job without resubmitting');
    expect(stage()?.textContent).toContain('Not submitted');
    expect(stage()?.textContent).not.toContain('Queued for submission...');
    expect(requests.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  for (const paid of [false, true]) {
    it(`offers early ${paid ? 'explicit retry' : 'original job recovery'} without disturbing a rendering clip`, async () => {
      const base = interruptedVideo('failed');
      const run: WorkflowAppRunRecord = {
        ...base, status: 'running', errorMessage: null,
        input: { ...base.input, videoModel: 'doubao-seedance-2-6-261215' },
        state: { ...base.state, shots: [
          { ...base.state.shots![0], status: 'running', progress: 80 },
          { ...base.state.shots![1], version: 3 },
        ] },
      };
      const path = `${dramaRunsPath}/${run.runId}/${paid ? 'shots/2/reroll' : 'recover-clips'}`;
      const { requests } = await renderWorkbench([run], (url) =>
        url === path ? Response.json({ run: { ...run, status: 'queued' } }) : videoCatalog(url));
      await act(async () => button(run.title, queue()!).click());
      await selectVideo('Seedance 2.6');
      const recover = button('Check and recover original jobs', stage()!);
      const retry = button('Retry all failed (1)', stage()!);
      expect(retry.textContent).toContain('Billed again');
      expect(retry.textContent).toContain('Est. $0.07');
      expect(retry.disabled || recover.disabled).toBe(false);
      expect(stage()?.textContent).toContain('80%');
      await act(async () => (paid ? retry : recover).click());
      if (paid) await confirmCharge('Est. $0.07');
      const posts = requests.mock.calls.filter(([, init]) => init?.method === 'POST');
      expect(posts.map(([url]) => url)).toEqual([path]);
      if (paid) {
        expect(JSON.parse(String(posts[0][1]?.body))).toEqual({
          videoModel: 'doubao-seedance-2-6-261215', retryAllFailed: true, expectedFailedClips: ['2:3:original'],
        });
      } else expect(posts[0][1]?.body).toBeUndefined();
    });
  }

  it('renders real per-shot stage, percentage, and blended top progress bar for running clips', async () => {
    const runningRun = makeSampleRun({
      status: 'running',
      currentStep: 'shots',
      state: {
        ...makeSampleRun().state,
        shots: [
          {
            index: 1,
            slot: 'shot_01',
            label: 'Clip 01',
            version: 1,
            durationSec: 5,
            dialogue: 'Line 1',
            visualPrompt: 'Prompt 1',
            status: 'succeeded',
            progress: 100,
            stage: 'completed',
            url: workflowAssetContentPath('s1', 'v1'),
          },
          {
            index: 2,
            slot: 'shot_02',
            label: 'Clip 02',
            version: 1,
            durationSec: 5,
            dialogue: 'Line 2',
            visualPrompt: 'Prompt 2',
            status: 'running',
            progress: 62,
            stage: 'generating',
          },
          {
            index: 3,
            slot: 'shot_03',
            label: 'Clip 03',
            version: 1,
            durationSec: 5,
            dialogue: 'Line 3',
            visualPrompt: 'Prompt 3',
            status: 'running',
            progress: 25,
            stage: 'submitted',
          },
        ],
      },
    });
    await renderWorkbench([runningRun]);

    await act(async () => button('Alien & Crispy Yam Chips', queue()!).click());
    expect(stage()?.querySelector('.od-wa-shots-grid')).not.toBeNull();

    const stageText = stage()!.textContent ?? '';
    expect(stageText).toContain('Rendering video...');
    expect(stageText).toContain('62%');
    expect(stageText).toContain('Waiting for cloud GPU...');
    expect(stageText).toContain('25%');
    // Blended aggregate: round((100 + 62 + 25) / 3) = 62%
    const summaryPct = stage()!.querySelector('.od-wa-shots-progress-head .od-wa-mono')?.textContent;
    expect(summaryPct).toBe('62%');
    const shotFills = Array.from(stage()!.querySelectorAll<HTMLElement>('.od-wa-shot-progress .od-wa-q-bar-fill'));
    expect(shotFills.map((el) => el.style.width)).toEqual(['62%', '25%']);
    // Completed clip 1 renders an inline video preview right in the shot card
    const shotVideo = stage()!.querySelector<HTMLVideoElement>('.od-wa-shot-preview video');
    expect(shotVideo?.getAttribute('src')).toBe(workflowAssetContentPath('s1', 'v1'));

    expect(stage()?.querySelector('[role="tablist"]')).toBeNull();
    expect(stage()!.querySelector('.od-wa-cinema-viewport img')).toBeNull();
  });

  it('auto-clears the 401 login banner and reloads bootstrap + runs after silent sign-in', async () => {
    let authenticated = false;
    const sampleRun = makeSampleRun();
    const bootstrapPath = workflowAppsApiPath('/drama-ad/bootstrap');
    const requests = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url === workflowAppsApiPath() && method === 'GET') {
        return Response.json({ apps: BUILTIN_WORKFLOW_APPS });
      }
      if (url === bootstrapPath && method === 'GET') {
        if (!authenticated) {
          return Response.json({ code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 });
        }
        return Response.json({
          bootstrap: {
            workspaceId: 'ws-1',
            userId: 'user-1',
            role: 'owner',
            concurrencyLimit: 4,
            activeRuns: 0,
            todayCompleted: 2,
            modelPresets: DRAMA_AD_MODEL_PRESETS,
          },
        });
      }
      if (url.startsWith(`${dramaRunsPath}?`) && method === 'GET') {
        if (!authenticated) {
          return Response.json({ code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 });
        }
        return Response.json({ runs: [sampleRun] });
      }
      return Response.json({}, { status: 200 });
    });
    vi.stubGlobal('fetch', requests);

    await act(async () => {
      root.render(
        <I18nProvider>
          <WorkflowAppPage slug="drama-ad" />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    expect(container.querySelector('.od-wa-notice-auth')?.textContent).toContain('Sign in to OpenDesign');

    authenticated = true;
    requests.mockClear();
    await act(async () => {
      dispatchPrivateAccountChanged(false);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(container.querySelector('.od-wa-notice-auth')).toBeNull();
    expect(requests).toHaveBeenCalledWith(bootstrapPath, expect.anything());
    expect(requests).toHaveBeenCalledWith(expect.stringContaining(`${dramaRunsPath}?`), expect.anything());
    expect(container.querySelector('.od-wa-slot-pill')?.textContent).toContain('0/4');
    expect(queue()?.textContent).toContain('Alien & Crispy Yam Chips');
  });

  it.each(['apps', 'bootstrap'])('ignores a late guest %s 401 after the signed-in queue loads', async endpoint => {
    const target = endpoint === 'apps' ? workflowAppsApiPath() : workflowAppsApiPath('/drama-ad/bootstrap');
    let signedIn = false;
    let finish!: (response: Response) => void;
    const stale = new Promise<Response>(resolve => { finish = resolve; });
    const unauthorized = () => Response.json({ error: 'Sign in required' }, { status: 401 });
    const run = makeSampleRun();
    await renderWorkbench([run], url => {
      if (signedIn || !url.startsWith(workflowAppsApiPath())) return;
      return url === target ? stale : unauthorized();
    });
    expect(container.querySelector('.od-wa-notice-auth')).toBeTruthy();
    signedIn = true;
    await act(async () => { dispatchPrivateAccountChanged(false); });
    expect(queue()?.textContent).toContain(run.title);
    expect(container.querySelector('.od-wa-notice-auth')).toBeNull();
    await act(async () => finish(unauthorized()));
    expect(container.querySelector('.od-wa-notice-auth')).toBeNull();
    expect(queue()?.textContent).toContain(run.title);
  });

  it('populates pricing comparison rows from live catalog, labels close as Close, and uses layout-agnostic queue empty copy', async () => {
    await renderWorkbench([], url => {
      if (url.includes('/models/catalog') || /\/models(?:\?|$)/.test(url)) {
        return Response.json({ mode: 'opendesign', models: [
          { id: 'opendesign:seedream-5.0-flash', provider: 'opendesign', modelId: 'seedream-5.0-flash',
            label: 'Seedream', modality: 'image', source: 'live', mode: 'text-to-image' },
          { id: 'opendesign:magi-2', provider: 'opendesign', modelId: 'magi-2', label: 'Magi 2 Live', nativeOptions: { durations: [4, 5] }, modality: 'video', source: 'live', mode: 'text-to-video', recommendedCapabilities: ['high_quality'] },
          { id: 'opendesign:flash', provider: 'opendesign', modelId: 'doubao-seedance-2-5-flash-261115', label: 'Seedance 2.5 Flash', modality: 'video', source: 'live', mode: 'text-to-video', nativeOptions: { durations: [5, 10], first_frame_requires_adaptive_ratio: false } },
          { id: 'opendesign:wan-2.7', provider: 'opendesign', modelId: 'wan-2.7', label: 'Wan 2.7 Live', modality: 'video', source: 'live', mode: 'text-to-video', description: 'Balanced cinematic motion', nativeOptions: { first_frame_requires_adaptive_ratio: false } },
        ] });
      }
      return videoCatalog(url);
    });

    const emptyText = queue()?.textContent ?? '';
    expect(emptyText).toContain('Add or import scripts in Script Intake, then send them to the production queue.');
    expect(emptyText).not.toContain('on the left');

    await act(async () => {
      button('Compare pricing').click();
      await vi.dynamicImportSettled();
    });
    const dialog = document.querySelector('[aria-label="Compare pricing"]')!;
    expect(dialog).toBeTruthy();
    expect(dialog.textContent).toContain('Magi 2 Live');
    expect(dialog.textContent).toContain('Wan 2.7 Live');
    expect(dialog.textContent).toContain('Balanced cinematic motion');
    const row = (label: string) => Array.from(dialog.querySelectorAll<HTMLTableRowElement>('tbody tr'))
      .find(tr => tr.textContent?.includes(label))!;
    const prices = (label: string) => Array.from(row(label).cells).slice(1).map(cell => cell.textContent);
    expect(dialog.textContent).toContain('Example near 30s');
    expect(row('Seedance 2.5 Flash').textContent).toContain('Clips: 3 · 30s');
    expect(prices('Seedance 2.5 Flash')).toEqual(['$0.05', '$0.19']);
    expect(row('Magi 2 Live').textContent).toContain('Clips: 6 · 30s');
    expect(prices('Magi 2 Live')).toEqual(['$0.11', '$0.70']);
    expect(prices('Wan 2.7 Live')).toEqual(['—', 'Estimate unavailable']);
    const footerBtn = dialog.querySelector('.od-wa-modal-ft button')!;
    expect(footerBtn.textContent?.trim()).toBe('Close');
  });

  async function submitWithoutEstimate() {
    const submit = 'Generate turnarounds & queue';
    await act(async () => button(submit).click());
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Estimate unavailable');
    await act(async () => button(submit, dialog).click());
  }

  it.each(['userId', 'workspaceId'])('keeps the draft and blocks submission if bootstrap lacks %s', async missing => {
    const { requests } = await renderWorkbench([], url =>
      url === workflowAppsApiPath('/drama-ad/bootstrap')
        ? Response.json({ bootstrap: {
            userId: 'user-1', workspaceId: 'ws-1', modelPresets: DRAMA_AD_MODEL_PRESETS, [missing]: undefined,
          } })
        : undefined);
    const editor = container.querySelector<HTMLTextAreaElement>('section[aria-label="Script Intake"] textarea')!;
    const script = 'Host: Save this until my workspace is verified.';
    await enterDialogue(editor, script);
    await submitWithoutEstimate();
    expect(requests.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    expect(document.body.textContent).toContain('Could not verify the account and workspace. Please try again.');
    expect(editor.value).toBe(script);
    expect(queue()!.querySelector('.od-wa-q-card')).toBeNull();
  });

  const accountConflict = {
    code: 'DRAFT_OWNER_MISMATCH',
    error: 'The signed-in account changed.',
    current: { user: 'user-2', workspace: 'ws-1', label: 'bob@example.com' },
    message: 'Account switched to bob@example.com. Refresh the page before submitting; your scripts have been kept.',
  };
  const workspaceConflict = {
    code: 'DRAFT_WORKSPACE_MISMATCH',
    error: 'Your workspace changed.',
    current: { user: 'user-1', workspace: 'ws-2', label: 'alice@example.com' },
    message: 'Your workspace changed. Refresh the page before submitting; your scripts have been kept.',
  };

  it.each([accountConflict, workspaceConflict])(
    'keeps the script and never retries a batch on 409 $code (OPEND-9002)',
    async ({ code, current, error, message }) => {
      const { requests } = await renderWorkbench([], url =>
        url === dramaRunsPath ? Response.json({ code, current, error }, { status: 409 }) : undefined);
      const editor = container.querySelector<HTMLTextAreaElement>('section[aria-label="Script Intake"] textarea')!;
      const dialogue = 'Host: Do not lose this script on account switch.';
      await enterDialogue(editor, dialogue);
      await submitWithoutEstimate();

      expectOwnedPost(requests, dramaRunsPath);
      expect(editor.value).toBe(dialogue);
      expect(queue()!.querySelector('.od-wa-q-card')).toBeNull();
      expect(document.body.textContent).toContain(message);
    },
  );

  it('pins a draft to its author across a cross-tab account switch until cleared (OPEND-9002)', async () => {
    const { requests, server } = await renderWorkbench();
    const editor = container.querySelector<HTMLTextAreaElement>('section[aria-label="Script Intake"] textarea')!;
    await enterDialogue(editor, 'Host: Authored while signed in as user-1.');
    server.userId = 'user-2';
    await act(async () => dispatchPrivateAccountChanged(false, true));
    expect(requests.mock.calls.filter(([url]) => url === workflowAppsApiPath('/drama-ad/bootstrap')).length)
      .toBeGreaterThanOrEqual(2);
    await submitWithoutEstimate();
    expectOwnedPost(requests, dramaRunsPath);

    await enterDialogue(editor, '');
    await enterDialogue(editor, 'Host: Brand-new script under user-2.');
    requests.mockClear();
    await submitWithoutEstimate();
    expectOwnedPost(requests, dramaRunsPath, 'user-2');
  });

  it.each([accountConflict, workspaceConflict])(
    'keeps the original session when it changes during paid retry confirmation and never retries on $code',
    async ({ code, current, error, message }) => {
      const run = interruptedVideo('failed');
      const path = `${dramaRunsPath}/${run.runId}/shots/2/reroll`;
      const { requests, server } = await renderWorkbench([run], url =>
        url === path ? Response.json({ code, current, error }, { status: 409 }) : videoCatalog(url));
      await act(async () => button(run.title, queue()!).click());
      await act(async () => button('Retry · Billed again', stage()!).click());
      expect(chargeDialog().textContent).toContain('Check clips 02 · Seedance 2.6 × 1');

      server.userId = current.user;
      server.workspaceId = current.workspace;
      requests.mockClear();
      await act(async () => dispatchPrivateAccountChanged(false, true));
      expect(requests).toHaveBeenCalledWith(workflowAppsApiPath('/drama-ad/bootstrap'), expect.anything());
      expect(requests.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      await act(async () => button('Retry · Billed again', stage()!).click());
      await confirmCharge('Est. $0.07');
      const post = expectOwnedPost(requests, path);
      expect(JSON.parse(String(post?.body))).toEqual({ videoModel: 'doubao-seedance-2-6-261215' });
      expect(document.body.textContent).toContain(message);
    },
  );

  it('discards the stale quote and requires a new cast confirmation under the original owner after a cross-tab sign-in', async () => {
    const run = makeSampleRun();
    const path = `${dramaRunsPath}/${run.runId}/reroll-cast`;
    const { code, error, current, message } = accountConflict;
    const { requests, server } = await renderWorkbench([run], url =>
      url === path ? Response.json({ code, current, error }, { status: 409 }) : videoCatalog(url, true));
    await act(async () => button(run.title, queue()!).click());
    await act(async () => button('Reroll', stage()!).click());
    server.userId = current.user;
    await act(async () => dispatchPrivateAccountChanged(false, true));
    expect(requests.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => button('Reroll', stage()!).click());
    await confirmCharge('Est. $0.04');
    expectOwnedPost(requests, path);
    expect(document.body.textContent).toContain(message);
  });

  it('preserves the stage workspace for a free re-stitch and does not queue new clips on conflict', async () => {
    const sample = makeSampleRun();
    const run = withFinalVideo({
      ...sample,
      state: { ...sample.state, shots: sample.state.shots!.map(shot => ({ ...shot, status: 'succeeded' })) },
    });
    const path = `${dramaRunsPath}/${run.runId}/retry-stitch`;
    const { code, error, current, message } = workspaceConflict;
    const { requests, server } = await renderWorkbench([run], url =>
      url === path ? Response.json({ code, current, error }, { status: 409 }) : undefined);
    await act(async () => button(run.title, queue()!).click());
    server.workspaceId = current.workspace;
    await act(async () => dispatchPrivateAccountChanged(false, true));
    await act(async () => button('Original clips (2)', stage()!).click());
    await act(async () => button('Re-stitch (free)', stage()!).click());
    const post = expectOwnedPost(requests, path);
    expect(JSON.parse(String(post?.body))).toEqual({});
    expect(document.body.textContent).toContain(message);
  });

  it('reserves --stage-inset clearance on .od-wa-page so floating collapsed/top-right Studio bars never overlap the workbench topbar', () => {
    const css = readFileSync(path.resolve(__dirname, 'workflowApps.css'), 'utf8');
    expect(css).toMatch(/\.od-wa-page\s*\{[^}]*box-sizing:\s*border-box;[^}]*padding-block-start:\s*var\(--stage-inset,\s*0px\);/);
  });

  it('renders the sign-in notice immediately and skips doomed 401 workspace fetches for a known cloud guest, then reloads on sign-in', async () => {
    const runtimeMeta = document.createElement('meta');
    runtimeMeta.name = 'openmotion-runtime';
    runtimeMeta.content = 'cloud-diskless';
    const authMeta = document.createElement('meta');
    authMeta.name = 'openmotion-auth';
    authMeta.content = 'guest';
    document.head.append(runtimeMeta, authMeta);
    const listeners = vi.spyOn(window, 'addEventListener');
    try {
      const sampleRun = makeSampleRun();
      const { requests } = await renderWorkbench([sampleRun]);
      const workflowCallsBeforeSignIn = requests.mock.calls.filter(([url]) =>
        String(url).startsWith(workflowAppsApiPath()),
      );
      expect(workflowCallsBeforeSignIn).toHaveLength(0);
      expect(container.querySelector('.od-wa-notice-auth')?.textContent).toContain('Sign in to OpenDesign');

      // Happy DOM does not implement window.focus(). Exercise the actual focus handlers.
      const focus = listeners.mock.calls.filter(([name]) => name === 'focus');
      expect(focus.length).toBeGreaterThan(0);
      await act(async () => {
        for (const [, listener] of focus) {
          if (typeof listener === 'function') listener(new Event('focus'));
          else listener.handleEvent(new Event('focus'));
        }
      });
      expect(
        requests.mock.calls.filter(([url]) => String(url).startsWith(workflowAppsApiPath())),
      ).toHaveLength(0);

      authMeta.content = 'authenticated';
      await act(async () => {
        dispatchPrivateAccountChanged(false);
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
      expect(container.querySelector('.od-wa-notice-auth')).toBeNull();
      expect(requests).toHaveBeenCalledWith(workflowAppsApiPath('/drama-ad/bootstrap'), expect.anything());
      expect(requests).toHaveBeenCalledWith(expect.stringContaining(`${dramaRunsPath}?`), expect.anything());
    } finally {
      runtimeMeta.remove();
      authMeta.remove();
    }
  });

  it('uses warmModule for Slots hover/focus prefetch so failed background downloads keep unsaved scripts intact', async () => {
    await renderWorkbench();
    const editor = container.querySelector<HTMLTextAreaElement>('section[aria-label="Script Intake"] textarea')!;
    await enterDialogue(editor, 'My unsaved script');

    vi.useFakeTimers();
    const reload = vi.fn();
    const events = new EventTarget();
    const storage = { getItem: () => null, setItem: vi.fn() };
    const dispose = chunkLoadRecovery.bindVitePreloadErrorReload(events, { storage, reload });
    const warm = chunkLoadRecovery.warmModule;
    const failedImport = vi.fn(async () => {
      const payload = new TypeError('Failed to fetch dynamically imported module');
      events.dispatchEvent(Object.assign(new Event('vite:preloadError'), { payload }));
      throw payload;
    });
    vi.spyOn(chunkLoadRecovery, 'warmModule').mockImplementation(() => warm(failedImport));

    try {
      expect(queue()).toBeTruthy();
      expect(stage()).toBeTruthy();
      const slotsBtn = button('Slots');

      await act(async () => {
        slotsBtn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        slotsBtn.focus();
        await vi.runAllTimersAsync();
      });

      expect(failedImport).toHaveBeenCalledTimes(2);
      expect(reload).not.toHaveBeenCalled();
      expect(editor.isConnected).toBe(true);
      expect(editor.value).toBe('My unsaved script');
    } finally {
      dispose();
    }
  });
});
