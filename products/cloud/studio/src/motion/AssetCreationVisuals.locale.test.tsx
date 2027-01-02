// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { setHostedSubscriptionAccount } from './accountOffer';
import { closeMonetizationGate, getMonetizationGateSnapshot } from './monetization/monetizationGateBus';
import { AssetGenerationCard } from './AssetCreationVisuals';
import { AssetGenerationPlaceholder } from './AssetGenerationPlaceholder';
import type { GenerationJob } from '../../../shared/gateway';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const job = (error: string) => ({ id: 'job', projectId: 'project', state: 'failed', modality: 'video', prompt: 'Steam over a mug', error, createdAt: 0, updatedAt: 0,
  model: { id: 'account:wan-2.7', provider: 'account', modelId: 'wan-2.7', label: 'wan-2.7', modality: 'video', source: 'live', mode: 'text-to-video' } }) as GenerationJob;

it('shows a known failure reason in the interface language and keeps other details unchanged', async () => {
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  const render = (error: string) => act(async () => root.render(<I18nProvider initialLocale="zh-CN"><AssetGenerationCard job={job(error)} onCancel={() => {}} onView={() => {}} /></I18nProvider>));
  const details = () => container.querySelector('.om-creation-job-error p')?.textContent;
  await render('OpenDesign rejected this request for the selected model. Choose another model or change the options, then try again.');
  expect(details()).toBe('OpenDesign 拒绝了当前模型的这次请求。请换一个模型或调整参数后重试。');
  await render('Your OpenDesign balance is too low for this request. Top up in OpenDesign Console, then try again.');
  expect(details()).toBe('OpenDesign 余额不足，请前往控制台充值后重试。');
  await render('Upstream media generation timed out; use resume to continue polling');
  expect(details()).toBe('媒体生成等待超时，请点击「查询原任务」继续获取结果。');
  await render('Media generation failed');
  expect(details()).toBe('媒体生成失败，请重试。');
  await render('Provider HTTP 500');
  expect(details()).toBe('Provider HTTP 500');
  await act(async () => root.unmount()); container.remove();
});

it('opens video balance recovery for the owner and retries the original job only after recovery', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  const retry = vi.fn();
  const video = job('Your OpenDesign balance is too low for this request. Top up or upgrade at https://example.test/account, then try again.');
  const failed: GenerationJob = {
    ...video,
    model: { ...video.model, provider: 'opendesign' },
    errorCode: 'insufficient_balance',
  };
  const render = async (role: 'owner' | 'editor') => {
    setHostedSubscriptionAccount({
      state: 'signed-in', plan: 'go',
      activeWorkspace: { id: 'team', name: 'Studio', role, workspaceType: 'team' },
    });
    await act(async () => root.render(<I18nProvider initialLocale="zh-CN">
      <AssetGenerationPlaceholder job={failed} variant="overlay" studioId="cinema" onCancel={() => {}}
        onView={() => {}} onRetryJob={retry} onReusePrompt={() => {}} />
    </I18nProvider>));
  };
  try {
    await render('owner');
    const topUp = [...container.querySelectorAll('button')].find(button => button.textContent === '去充值');
    expect(topUp).toBeDefined();
    expect(container.textContent).not.toContain('example.test');
    expect(container.textContent).toContain('重填提示词');
    expect(getMonetizationGateSnapshot()).toBeNull();
    await act(async () => topUp!.click());
    const gate = getMonetizationGateSnapshot();
    expect(gate).toMatchObject({
      kind: 'balance', reason: 'insufficient_balance', hookId: 'failure_card_topup',
      mediaFailure: true, studioId: 'cinema', modality: 'video',
    });
    expect(retry).not.toHaveBeenCalled();
    await gate?.onRecovered?.();
    expect(retry).toHaveBeenCalledExactlyOnceWith(failed);
    closeMonetizationGate();

    await render('editor');
    expect(container.textContent).toContain('请联系工作区所有者');
    expect(container.querySelector('[role="status"]')?.textContent).toBe('余额偏低 · 请联系工作区所有者充值');
    expect(container.textContent).not.toContain('example.test');
    expect([...container.querySelectorAll('button')].map(button => button.textContent)).toEqual(['重填提示词']);
  } finally {
    closeMonetizationGate();
    setHostedSubscriptionAccount(null);
    await act(async () => root.unmount());
  }
});

it.each([
  ['account', 'insufficient_balance', true],
  ['account', 'provider_error', false],
  ['fal', 'insufficient_balance', false],
] as const)('checks the provider and nested video error code for %s / %s', async (provider, code, showTopUp) => {
  const container = document.createElement('div');
  const root = createRoot(container);
  const video = job('Your OpenDesign balance is too low for this request.');
  const failed: GenerationJob = { ...video, model: { ...video.model, provider }, result: { error: { code } } };
  try {
    await act(async () => root.render(<I18nProvider initialLocale="en">
      <AssetGenerationPlaceholder job={failed} onCancel={() => {}} onView={() => {}} />
    </I18nProvider>));
    expect(container.textContent?.includes('Top up credits')).toBe(showTopUp);
  } finally {
    await act(async () => root.unmount());
  }
});

it.each([
  ['insufficient_balance', 'Your OpenDesign balance is too low for this request. Top up in OpenDesign Console, then try again.', /余额不足/],
  ['quota_exceeded', 'You have used up your OpenDesign plan quota. Check your usage or upgrade your plan.', /套餐额度已用完/],
  ['billing_past_due', 'Your OpenDesign payment is overdue. Open billing to resolve it before generating again.', /账单已逾期/],
  ['rate_limited', 'Too many requests to OpenDesign. Wait for running tasks to finish, then try again.', /过于频繁/],
  ['upstream_timeout', 'The OpenDesign media request timed out.', /请求超时/],
] as const)('localizes the image failure copy for %s in Chinese without legacy inline failure gate buttons', async (errorCode, error, localized) => {
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  const failed: GenerationJob = { ...job(error), modality: 'image', errorCode };
  try {
    await act(async () => root.render(<I18nProvider initialLocale="zh-CN">
      <AssetGenerationPlaceholder job={failed} onCancel={() => {}} onView={() => {}} />
    </I18nProvider>));
    expect(container.querySelector('.om-placeholder-error')?.textContent).toMatch(localized);
    expect(container.querySelector('[data-monetization-gate]')).toBeNull();
  } finally {
    await act(async () => root.unmount()); container.remove();
  }
});

it('renders queued_busy with reassuring localized copy in both AssetGenerationCard and AssetGenerationPlaceholder', async () => {
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  const baseJob: GenerationJob = {
    id: 'job-busy',
    state: 'queued',
    phase: 'queued_busy',
    modality: 'image',
    prompt: 'Cyberpunk skyline',
    model: { id: 'account:seedream-5.0-flash', provider: 'account', modelId: 'seedream-5.0-flash', label: 'Seedream 5.0', modality: 'image', source: 'live', mode: 'text-to-image' },
    parameters: {},
    requestHash: '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    busyRequeueCount: 1,
    nextAttemptAt: Date.now() + 8_000,
    assets: [],
  };

  await act(async () => root.render(
    <I18nProvider initialLocale="zh-CN">
      <AssetGenerationCard job={baseJob} onCancel={() => {}} onView={() => {}} />
      <AssetGenerationPlaceholder job={baseJob} onCancel={() => {}} onView={() => {}} />
    </I18nProvider>,
  ));
  expect(container.querySelector('.om-creation-status')?.textContent).toBe('服务较忙，正在自动排队重试…');
  expect(container.querySelector('.om-placeholder-status-line')?.textContent).toBe('服务较忙，正在自动排队重试…');
  expect(container.querySelector('.om-placeholder-stage')?.getAttribute('data-phase')).toBe('queued_busy');

  const plainQueued: GenerationJob = { ...baseJob, phase: 'queued', busyRequeueCount: undefined, nextAttemptAt: undefined };
  await act(async () => root.render(
    <I18nProvider initialLocale="zh-CN">
      <AssetGenerationPlaceholder job={plainQueued} onCancel={() => {}} onView={() => {}} />
    </I18nProvider>,
  ));
  expect(container.querySelector('.om-placeholder-status-line')?.textContent).toBe('排队中');

  await act(async () => root.render(
    <I18nProvider key="en" initialLocale="en">
      <AssetGenerationPlaceholder job={baseJob} onCancel={() => {}} onView={() => {}} />
    </I18nProvider>,
  ));
  expect(container.querySelector('.om-placeholder-status-line')?.textContent).toBe('Service busy · retrying automatically…');

  const concurrencyQueued: GenerationJob = { ...baseJob, queueReason: 'concurrency_limit' };
  await act(async () => root.render(
    <I18nProvider key="zh-concurrency" initialLocale="zh-CN">
      <AssetGenerationCard job={concurrencyQueued} onCancel={() => {}} onView={() => {}} />
      <AssetGenerationPlaceholder job={concurrencyQueued} onCancel={() => {}} onView={() => {}} />
    </I18nProvider>,
  ));
  expect(container.querySelector('.om-creation-status')?.textContent).toBe('并发排队中，等待空闲槽位…');
  expect(container.querySelector('.om-placeholder-status-line')?.textContent).toBe('并发排队中，等待空闲槽位…');
  expect(container.querySelector('.om-placeholder-stage')?.getAttribute('data-phase')).toBe('queued_busy');

  await act(async () => root.unmount()); container.remove();
});
