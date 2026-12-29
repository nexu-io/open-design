// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { reportGamePublishClick } from './gamePublishTracking';
import { useOpenDesignPublishSignIn } from './useOpenDesignPublishSignIn';

const mocks = vi.hoisted(() => ({
  viewed: vi.fn(),
  clicked: vi.fn(),
  request: vi.fn(async () => ({ state: 'authorizing' })),
}));

vi.mock('../../motion/trackingV2', () => ({
  trackV2ElementClicked: mocks.clicked,
  trackV2ElementViewed: mocks.viewed,
}));
vi.mock('../../motion/AccountSettings', () => ({
  useAccountSummary: () => ({ account: { state: 'signed-out' }, setAccount: vi.fn() }),
}));
vi.mock('../../motion/gatewayClient', () => ({ gatewayRequest: mocks.request }));
vi.mock('../../motion/tracking', () => ({ trackMotion: vi.fn() }));
vi.mock('../../i18n/I18n', () => ({ useI18n: () => ({ t: (text: string) => text }) }));
vi.mock('./gamePublishStore', () => ({ gamePublishActions: { publishLink: vi.fn() } }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it('records each publish platform action with its canonical option', () => {
  mocks.clicked.mockClear();
  reportGamePublishClick('choose_platform', 'douyin-minigame');
  reportGamePublishClick('download_package', 'wechat');
  reportGamePublishClick('open_platform_link', 'playable-ad');
  reportGamePublishClick('open_platform_link', undefined);
  expect(mocks.clicked.mock.calls.map(([props]) => props)).toEqual([
    { page: 'studio', area: 'game_publish', element: 'choose_platform', option_value: 'douyin_minigame' },
    { page: 'studio', area: 'game_publish', element: 'download_package', option_value: 'wechat' },
    { page: 'studio', area: 'game_publish', element: 'open_platform_link', option_value: 'playable_ad' },
  ]);
});

it('pairs a visible sign-in gate with the CTA and its login request', async () => {
  mocks.clicked.mockClear();
  mocks.viewed.mockClear();
  function Gate({ visible }: { visible: boolean }) {
    const { startSignIn } = useOpenDesignPublishSignIn('artifact-1', undefined, 'game_publish_panel_signin', visible);
    return <button onClick={() => void startSignIn()}>Sign in</button>;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    act(() => root.render(<Gate visible={false} />));
    expect(mocks.viewed).not.toHaveBeenCalled();
    act(() => root.render(<Gate visible />));
    act(() => root.render(<Gate visible />));
    expect(mocks.viewed).toHaveBeenCalledTimes(1);
    const view = mocks.viewed.mock.calls[0]![0];
    expect(view).toMatchObject({
      page: 'studio', area: 'entitlement_gate', element: 'gate', hook_id: 'other_hook', entry_id: expect.any(String),
    });
    await act(async () => container.querySelector('button')!.click());
    expect(mocks.clicked).toHaveBeenCalledExactlyOnceWith(
      { ...view, element: 'sign_in' }, { studio: 'game', workType: 'game' },
    );
    expect(mocks.request).toHaveBeenCalledWith('settings/account/login', 'POST', {
      hookId: 'game_publish_panel_signin', entryId: view.entry_id,
    });
  } finally {
    act(() => root.unmount());
  }
});
