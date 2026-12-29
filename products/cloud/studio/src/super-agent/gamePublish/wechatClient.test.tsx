// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { I18nProvider } from '../../i18n/I18n';
import { WechatInlineControls, WechatProgress } from './WechatProgress';
import { gamePublishActions, gamePublishSessionFor, resetGamePublishStore } from './gamePublishStore';
import { wechatClient, type WechatPublishStatus } from './wechatClient';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => {
  setCachedCloudDisklessMode(null);
  resetGamePublishStore();
  vi.unstubAllGlobals();
});

it('sends the session to the state routes and surfaces cloud authorization errors', async () => {
  const request = vi.fn().mockResolvedValue(Response.json({ current: 'ip' }));
  vi.stubGlobal('fetch', request);
  await wechatClient.action('a/b', { action: 'confirm-upload', present: false });
  expect(request).toHaveBeenCalledWith('/motion-api/publish/wechat/state/a%2Fb/confirm-upload', expect.objectContaining({
    credentials: 'same-origin', method: 'POST', body: '{"present":false}',
  }));
  request.mockResolvedValue(Response.json({ code: 'FORBIDDEN', error: 'Workspace mismatch' }, { status: 403 }));
  await expect(wechatClient.state('game')).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'Workspace mismatch' });
});

it('shows encrypted storage in cloud mode and reconciles a missing version without submitting another upload', async () => {
  setCachedCloudDisklessMode(true);
  const status: WechatPublishStatus = { gameId: 'game', appid: 'wx1111111111111111', current: 'key',
    hasKey: false, steps: [{ key: 'key', status: 'todo', later: false }], preview: null };
  const request = vi.fn(async () => Response.json(status));
  vi.stubGlobal('fetch', request);
  gamePublishActions.open({ artifactId: 'game:g', chatId: null, gameId: 'game', gameTitle: 'Test Game' });
  const session = gamePublishSessionFor('game:g')!;
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<WechatInlineControls session={{ ...session, wechat: { status } }} />));
    expect(host.textContent).toContain('Your workspace stores the key encrypted.');
    expect(host.textContent).not.toContain('this computer');
    const unknown: WechatPublishStatus = { ...status, hasKey: true, current: 'upload',
      steps: [{ key: 'upload', status: 'unknown', later: false }],
      upload: { state: 'unknown', version: '1.2.3', at: 'now' } };
    await act(async () => root.render(<I18nProvider initialLocale="en">
      <WechatProgress session={{ ...session, wechat: { status: unknown } }} />
    </I18nProvider>));
    expect(host.textContent).toContain('1.2.3');
    const missing = [...host.querySelectorAll('button')].find(button => button.textContent === 'Version missing');
    expect(missing).toBeDefined();
    await act(async () => missing!.click());
    expect(request).toHaveBeenCalledWith('/motion-api/publish/wechat/state/game/confirm-upload', expect.objectContaining({ body: '{"present":false}' }));
    expect(request.mock.calls.flat().join(' ')).not.toContain('/game/upload');
  } finally { await act(async () => root.unmount()); }
});
