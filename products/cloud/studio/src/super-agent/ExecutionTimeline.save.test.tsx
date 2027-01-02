// @vitest-environment happy-dom
// @vitest-environment-options {"url":"https://open-design.ai/studio"}
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { assetDownloadUrl } from '../../../shared/asset-library';
import { PILOT_SAVE_UNCONFIRMED_MESSAGE } from '../../../shared/pilot-errors';
import { renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import type { SuperAgentChat } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { ensureLocaleLoaded } from '../i18n/messages';
import { installPublicBaseRouting } from '../utils/publicBase';
import { ExecutionTimeline } from './ExecutionTimeline';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const timelineCallbacks = {
  onOpenArtifactId: () => {},
  onPreviewAttachment: () => {},
  onCopyText: () => {},
  onApprove: () => {},
};

it('keeps Continue on an unconfirmed save and hides the warning after a successful reload', async () => {
  await ensureLocaleLoaded('zh-CN');
  const chat: SuperAgentChat = {
    id: 'save-status', title: 'Test', engine: 'codex', model: 'default',
    reasoning: 'default', permissionMode: 'on-request', createdAt: 1, updatedAt: 2,
    messages: [], artifacts: [], approvals: [],
    state: 'failed',
    error: 'We couldn’t confirm that the changes from this turn were saved. Check the latest version of your project first.',
  };
  const onContinue = vi.fn();
  const container = document.createElement('div');
  const root = createRoot(container);
  const render = (snapshot: SuperAgentChat) => act(async () => root.render(
    <I18nProvider initialLocale="zh-CN">
      <ExecutionTimeline {...timelineCallbacks} chat={snapshot} busy={false} sending={false} onContinue={onContinue} />
    </I18nProvider>,
  ));
  try {
    await render(chat);
    const card = container.querySelector('.om-sa-error-card');
    expect(card?.querySelector('p')?.textContent).toBe('本轮改动尚未确认保存。请先检查项目中的最新版本。');
    card?.querySelector('button')?.click();
    expect(onContinue).toHaveBeenCalledOnce();
    await render({ ...chat, state: 'idle' });
    expect(container.querySelector('.om-sa-error-card')).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});

const output = (name: string, version: string) => ({
  id: 'pilot-asset:save-status:assets/' + name,
  kind: 'asset-image' as const,
  title: name,
  filePath: 'assets/' + name,
  url: '/cloud-api/super-agent/file-content?chatId=save-status&rootKey=workspace%3Asave-status&path=assets%2F' + name + '&raw=1&v=' + version,
  createdAt: 12, updatedAt: 15,
});

const failedChat: SuperAgentChat = {
  id: 'save-status', title: 'Test', engine: 'pilot', model: 'default',
  reasoning: 'default', permissionMode: 'on-request', createdAt: 1, updatedAt: 16,
  messages: [
    { id: 'first', role: 'user', text: 'Create', createdAt: 1, turnOutcome: 'completed' },
    { id: 'reply', role: 'assistant', text: 'Done', createdAt: 3, artifactIds: ['pilot-asset:save-status:assets/old.png'] },
    { id: 'second', role: 'user', text: 'Replace', createdAt: 10, turnOutcome: 'failed' },
  ],
  artifacts: [
    { ...output('old.png', 'settled-request'), createdAt: 2, assetId: 'old', versionId: 'v1' },
    output('missing.png', 'job-2'),
    output('saved.png', 'rev-42'),
    { ...output('music.mp3', 'settled-request'), kind: 'asset-audio', createdAt: 3 },
    { ...output('untouched.png', 'settled-older'), createdAt: 3, updatedAt: 4 },
  ],
  approvals: [], state: 'failed',
  error: PILOT_SAVE_UNCONFIRMED_MESSAGE,
};

it.each(['en', 'zh-CN'] as const)('separates unconfirmed overwrites and missing files from saved results on reload (%s)', async locale => {
  await ensureLocaleLoaded(locale);
  const container = document.createElement('div');
  const root = createRoot(container);
  const fetch = vi.fn(async (url: string) => new Response(null, {
    status: String(url).includes('missing.png') ? 404 : 200,
    headers: { 'Content-Type': String(url).includes('music.mp3') ? 'audio/mpeg' : 'image/png' },
  }));
  vi.stubGlobal('fetch', fetch);
  try {
    await act(async () => root.render(
      <I18nProvider initialLocale={locale}>
        <ExecutionTimeline {...timelineCallbacks} chat={JSON.parse(JSON.stringify(failedChat))} busy={false} sending={false} />
      </I18nProvider>,
    ));
    const cards = container.querySelectorAll('.om-sa-unconfirmed-result');
    expect(cards).toHaveLength(3);
    expect(cards[0].textContent).toContain(locale === 'en' ? 'Save not confirmed' : '保存未确认');
    expect(cards[0].textContent).toContain('old.png');
    expect(cards[0].querySelector('a')?.textContent).toBe(locale === 'en' ? 'Open previous version' : '打开上一版本');
    expect(cards[0].querySelector('a')?.href).toContain('/old/versions/v1/file');
    expect(cards[1].textContent).toContain(locale === 'en' ? 'File unavailable' : '文件不可用');
    expect(cards[1].querySelector('a, button')).toBeNull();
    expect(cards[2].textContent).toContain('music.mp3');
    expect(cards[2].querySelector('a')).toBeNull();
    expect(cards[2].textContent).not.toContain(locale === 'en' ? 'File unavailable' : '文件不可用');
    expect(container.querySelector('img[src*="saved.png"]')).toBeTruthy();
    expect(container.querySelector('img[src*="old.png"], img[src*="missing.png"]')).toBeNull();
  } finally {
    vi.unstubAllGlobals();
    await act(async () => root.unmount());
  }
});

async function previousVersionLink(downloadUrl: string, latestStatus = 200) {
  const container = document.createElement('div');
  const root = createRoot(container);
  const chat = {
    ...failedChat,
    artifacts: [{
      ...failedChat.artifacts[0],
      downloadUrl,
    }],
  };
  const fetch = vi.fn(async (url: string) => new Response(null, {
    status: String(url).includes('/versions/v2/file') ? latestStatus : 200,
    headers: { 'Content-Type': 'image/png' },
  }));
  vi.stubGlobal('fetch', fetch);
  const uninstall = installPublicBaseRouting();
  try {
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline {...timelineCallbacks} chat={chat} busy={false} sending={false} />
      </I18nProvider>,
    ));
    const card = container.querySelector('.om-sa-unconfirmed-result');
    expect(card).toBeTruthy();
    return { href: card?.querySelector('a')?.getAttribute('href'), fetch };
  } finally {
    uninstall();
    vi.unstubAllGlobals();
    await act(async () => root.unmount());
  }
}

it('opens the second confirmed save when a failed third save retains the first version ID', async () => {
  const { href } = await previousVersionLink(assetDownloadUrl('old', 'v2', 'old.png'));
  expect(href).toContain('/old/versions/v2/file');
});

const latestPath = '/motion-api/assets/old/versions/v2/file';
const publicPath = '/studio' + latestPath;

it.each([
  [latestPath, publicPath],
  [publicPath, publicPath],
  ['https://open-design.ai' + publicPath, 'https://open-design.ai' + publicPath],
  ['https://open-design.ai.example.org' + publicPath, '/studio/motion-api/assets/old/versions/v1/file'],
  ['/other' + publicPath, '/studio/motion-api/assets/old/versions/v1/file'],
])('only uses a local version file on the merged host (%s)', async (downloadUrl, expected) => {
  document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta({
    origin: 'https://open-design.ai', pagePrefix: '/studio', apiPrefix: '/studio', authPrefix: '/studio', assetPrefix: '/studio',
  }));
  resetPublicBaseCache();
  try {
    const { href, fetch } = await previousVersionLink(downloadUrl);
    expect(href).toBe(expected);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([expected]);
  } finally {
    document.head.querySelector('meta[name="od-public-base"]')?.remove();
    resetPublicBaseCache();
  }
});

it('does not offer the first save when the second returns 503', async () => {
  const { href, fetch } = await previousVersionLink(latestPath, 503);
  expect(fetch.mock.calls[0][0]).toBe(latestPath);
  expect(href).toBeUndefined();
});

it('replaces a warning on a late revision and leaves ordinary turns alone', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  const render = (chat: SuperAgentChat) => act(async () => root.render(
    <I18nProvider initialLocale="en">
      <ExecutionTimeline {...timelineCallbacks} chat={chat} busy={false} sending={false} />
    </I18nProvider>,
  ));
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
  try {
    const chat = { ...failedChat, artifacts: [output('late.png', 'settled-request')] };
    await render(chat);
    expect(container.textContent).toContain('Save not confirmed');
    await render({ ...chat, artifacts: [output('late.png', 'rev-123')] });
    expect(container.textContent).not.toContain('Save not confirmed');
    expect(container.querySelector('img[src*="rev-123"]')).toBeTruthy();
    await render({ ...chat, state: 'idle' });
    expect(container.querySelector('img[src*="settled-request"]')).toBeTruthy();
    await render({ ...chat, error: 'Other failure' });
    expect(container.querySelector('img[src*="settled-request"]')).toBeTruthy();
  } finally {
    vi.unstubAllGlobals();
    await act(async () => root.unmount());
  }
});
